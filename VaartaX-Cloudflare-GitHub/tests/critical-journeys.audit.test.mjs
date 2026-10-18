// Route-level audit fixtures: no external email, AI, browser, or Cloudflare calls.
// Run with Node 24+: node --experimental-vm-modules --test tests/critical-journeys.audit.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..');
const names=['authCodes','authSessions','users','meetings','participants','tasks','decisions','transcriptSegments','meetingSignals','liveChatMessages','whiteboardStates'];
function fixture(){
 const rows=Object.fromEntries(names.map(n=>[n,[]]));
 const schema=Object.fromEntries(names.map(n=>[n,new Proxy({tableName:n},{get(t,k){return k==='tableName'?n:{table:n,key:k};}})]));
 const f={rows,actor:null,env:{},emailMode:'ok',aiMode:'ok',emailCode:null,calls:[]};
 const eq=(field,value)=>row=>row[field.key]===value;
 const op={eq,isNull:field=>row=>row[field.key]==null,and:(...p)=>r=>p.every(fn=>fn(r)),or:(...p)=>r=>p.some(fn=>fn(r)),gt:(k,v)=>r=>r[k.key]>v,inArray:(k,v)=>r=>v.includes(r[k.key]),asc:k=>({key:k.key,dir:1}),desc:k=>({key:k.key,dir:-1}),count:()=>({count:true})};
 function project(row,shape){return shape?Object.fromEntries(Object.entries(shape).map(([k,v])=>[k,row[v.key]])):{...row};}
 const db={select(shape){let table,predicate=()=>true,orders=[];const q={from(t){table=t.tableName;return q},where(p){predicate=p;return q},orderBy(...o){orders=o;return q},async limit(n){return q.result().slice(0,n)},result(){const found=rows[table].filter(predicate);for(const o of orders)found.sort((a,b)=>String(a[o.key]).localeCompare(String(b[o.key]))*o.dir);if(shape&&Object.values(shape).some(v=>v.count))return [{segmentCount:found.length}];return found.map(r=>project(r,shape));},then(resolve,reject){return Promise.resolve(q.result()).then(resolve,reject)}};return q},
 insert(t){return {values(value){let inserted;const run=()=>{if(!inserted){inserted={createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),attempts:0,usedAt:null,...value};rows[t.tableName].push(inserted);}return inserted};const q={onConflictDoNothing(){return q},async returning(shape){return [project(run(),shape)]},then(resolve,reject){return Promise.resolve(run()).then(resolve,reject)}};return q}}},
 delete(t){return {async where(p){rows[t.tableName]=rows[t.tableName].filter(r=>!p(r))}}},
 update(t){return {set(value){return {where(p){const changed=rows[t.tableName].filter(p);changed.forEach(r=>Object.assign(r,value));const q={async returning(){return changed.map(r=>({...r}))},then(resolve,reject){return Promise.resolve(changed).then(resolve,reject)}};return q}}}}}};
 class UnauthorizedError extends Error{status=401;constructor(){super('Sign in to continue')}}
 const fakeConsole={error(){},warn(){},log(){}};
 const context=vm.createContext({Request,Response,URL,File,FormData,TextEncoder,TextDecoder,crypto:webcrypto,btoa,atob,Date,JSON,console:fakeConsole,process:{env:{NODE_ENV:'production'}},__VAARTAX_RUNTIME_ENV__:f.env,
 fetch:async(url,options)=>{f.calls.push(String(url));if(String(url)==='https://api.resend.com/emails'){if(f.emailMode==='throw')throw Error('Fixture network failure');const b=JSON.parse(options.body);f.emailCode=b.subject.match(/^\d{6}/)?.[0]||f.emailCode;return new Response('{}',{status:f.emailMode==='reject'?403:200});}if(String(url)==='https://fixture.local/api/chat'){return Response.json({message:{content:f.aiMode==='extract'?JSON.stringify({tasks:[{title:'Send report',assignee:'Abhinav',assigneeEmail:'owner@example.test',deadline:null,confidence:0.95,evidence:'Abhinav will send report'}],decisions:[]}):'Abhinav will send report'}});}throw Error('Unexpected external request blocked');}});
 const cache=new Map();
 const synthetic=(exports)=>new vm.SyntheticModule(Object.keys(exports),function(){for(const [k,v]of Object.entries(exports))this.setExport(k,v)},{context});
 async function load(relative){const filename=path.resolve(root,relative);if(cache.has(filename))return cache.get(filename);const m=new vm.SourceTextModule(stripTypeScriptTypes(fs.readFileSync(filename,'utf8')),{context,identifier:filename});cache.set(filename,m);await m.link(async(spec,parent)=>{if(spec==='drizzle-orm')return synthetic(op);if(spec==='@/db')return synthetic({getDb:()=>db});if(spec==='@/db/schema')return synthetic(schema);if(spec==='@/lib/actor'||(spec==='./actor'&&parent.identifier.endsWith('/lib/route-response.ts')))return synthetic({getActor:async()=>f.actor,requireActor:async()=>{if(!f.actor)throw new UnauthorizedError();return f.actor},UnauthorizedError});if(spec==='next/headers')return synthetic({cookies:async()=>({get(){}})});const relativePath=spec.startsWith('@/')?spec.slice(2):path.relative(root,path.resolve(path.dirname(parent.identifier),spec));return load(relativePath+(relativePath.endsWith('.ts')?'':'.ts'));});await m.evaluate();return m;}
 f.route=async p=>(await load(p)).namespace;
 f.request=body=>new Request('https://fixture.local/api/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 f.roomContext={params:Promise.resolve({token:'valid_invite_token_1234567890'})};
 f.meeting=()=>{const m={id:'meeting_123',inviteToken:'valid_invite_token_1234567890',ownerEmail:'owner@example.test',title:'Fixture meeting',status:'live',aiProcessedSegmentCount:0};rows.meetings.push(m);return m;};
 f.gateway=()=>Object.assign(f.env,{LOCAL_AI_BASE_URL:'https://fixture.local',LOCAL_AI_TOKEN:'fixture-only-not-a-real-token'});
 f.email=()=>Object.assign(f.env,{RESEND_API_KEY:'fixture-only-not-a-real-key',EMAIL_FROM:'Fixture <sender@example.test>'});
 return f;
}
test('sign-up: code request and verification create a secure session with stubbed delivery',async()=>{const f=fixture();f.email();const request=await f.route('app/api/auth/request-code/route.ts');assert.equal((await request.POST(f.request({mode:'signup',email:'owner@example.test',displayName:'Abhinav'}))).status,200);assert.match(f.emailCode,/^\d{6}$/);const verify=await f.route('app/api/auth/verify/route.ts');const response=await verify.POST(f.request({mode:'signup',email:'owner@example.test',code:f.emailCode}));assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Lax/);assert.equal(f.rows.authSessions.length,1);});
test('sign-in configuration failure returns 503 and removes the unused challenge',async()=>{const f=fixture();const route=await f.route('app/api/auth/request-code/route.ts');const r=await route.POST(f.request({mode:'signup',email:'owner@example.test',displayName:'Abhinav'}));assert.equal(r.status,503);assert.equal(f.rows.authCodes.length,0);assert.equal(f.calls.length,0);});
test('reproduces delivery-network failure: 500, retained challenge, then retry 429',async()=>{const f=fixture();f.email();f.emailMode='throw';const route=await f.route('app/api/auth/request-code/route.ts');const body={mode:'signup',email:'owner@example.test',displayName:'Abhinav'};assert.equal((await route.POST(f.request(body))).status,500);assert.equal(f.rows.authCodes.length,1);assert.equal((await route.POST(f.request(body))).status,429);});
test('join: guest waits for admission and cannot contribute transcript',async()=>{const f=fixture();f.meeting();const room=await f.route('app/api/rooms/[token]/route.ts');const credentials={participantId:'guest_123',participantSecret:'a'.repeat(64)};const r=await room.POST(f.request({action:'join',...credentials,displayName:'Guest',micOn:true,cameraOn:false}),f.roomContext);assert.equal(r.status,200);assert.equal((await r.json()).admissionStatus,'pending');const t=await room.POST(f.request({action:'transcript',...credentials,content:'Abhinav will send report'}),f.roomContext);assert.equal(t.status,423);assert.equal(f.rows.transcriptSegments.length,0);});
test('join: missing secure participant secret is rejected',async()=>{const f=fixture();f.meeting();const room=await f.route('app/api/rooms/[token]/route.ts');assert.equal((await room.POST(f.request({action:'join',participantId:'guest_123',displayName:'Guest'}),f.roomContext)).status,400);});
test('host transcript-to-task works at route boundary with stubbed AI and storage',async()=>{const f=fixture();f.meeting();f.actor={email:'owner@example.test',displayName:'Abhinav'};f.gateway();const credentials={participantId:'owner_123',participantSecret:'a'.repeat(64)};const room=await f.route('app/api/rooms/[token]/route.ts');const join=await room.POST(f.request({action:'join',...credentials,displayName:'Abhinav',micOn:true,cameraOn:false}),f.roomContext);assert.equal(join.status,200);assert.equal((await join.json()).admissionStatus,'admitted');const transcript=await room.POST(f.request({action:'transcript',...credentials,content:'Abhinav will send report'}),f.roomContext);assert.equal(transcript.status,201);assert.equal(f.rows.transcriptSegments.length,1);f.aiMode='extract';const extraction=await f.route('app/api/rooms/[token]/auto-extract/route.ts');const result=await extraction.POST(f.request({}),f.roomContext);assert.equal(result.status,200);const data=await result.json();assert.equal(data.createdTasks.length,1);assert.equal(data.createdTasks[0].assignee,'Abhinav');assert.equal(data.createdTasks[0].status,'pending_acceptance');assert.equal(f.rows.meetings[0].aiProcessedSegmentCount,1);});
test('reproduces missing-gateway transcript failure: recognised line is not persisted',async()=>{const f=fixture();f.meeting();f.actor={email:'owner@example.test',displayName:'Abhinav'};const credentials={participantId:'owner_123',participantSecret:'a'.repeat(64)};const room=await f.route('app/api/rooms/[token]/route.ts');await room.POST(f.request({action:'join',...credentials,displayName:'Abhinav',micOn:true}),f.roomContext);assert.equal((await room.POST(f.request({action:'transcript',...credentials,content:'Abhinav will send report'}),f.roomContext)).status,500);assert.equal(f.rows.transcriptSegments.length,0);});
test('Gemini configuration alone does not enable extraction in the current adapter',async()=>{const f=fixture();Object.assign(f.env,{GEMINI_API_KEY:'fixture-only-not-a-real-key',GEMINI_MODEL:'fixture-model'});const ai=await f.route('lib/openai.ts');await assert.rejects(ai.extractMeetingUpdates({title:'Fixture',transcript:[{speakerName:'Abhinav',content:'I will send report'}],participants:[],existingTasks:[],existingDecisions:[]}),/Configure LOCAL_AI_BASE_URL/);assert.equal(f.calls.length,0);});
test('reproduces extraction 429 with no retry timer when the transcript count is unchanged',async()=>{
 const source=fs.readFileSync(path.join(root,'app/meeting-room.tsx'),'utf8');
 const start=source.indexOf('  const runAiAutomation = async () => {');
 const end=source.indexOf('\n  useEffect(() => {',start);
 assert.ok(start>=0&&end>start,'automation handlers found');
 const timers=[];const notices=[];
 const c=vm.createContext({Date,Error,Math,Response,endpoint:'/api/rooms/fixture',aiCooldownUntil:{current:0},autoRunning:{current:false},autoScheduledCount:{current:1},autoProcessedCount:{current:0},autoTimer:{current:null},setAiAutomation(){},setNotice:m=>notices.push(m),window:{setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length},clearTimeout(){}},fetch:async()=>Response.json({code:'AI_RATE_LIMITED'},{status:429}),safeJson:r=>r.json()});
 vm.runInContext(stripTypeScriptTypes(source.slice(start,end)+'\nglobalThis.auditRun=runAiAutomation;globalThis.auditSchedule=scheduleAiAutomation;'),c);
 await c.auditRun();
 assert.equal(c.autoProcessedCount.current,1);
 assert.equal(timers.length,0,'the failed count is marked processed and finally does not schedule a retry');
 c.auditSchedule({canUseAi:true,transcript:[{}]});
 assert.equal(timers.length,0,'the same count does not schedule a retry on the next poll');
 assert.ok(notices.some(m=>m.includes('retry automatically')));
});
