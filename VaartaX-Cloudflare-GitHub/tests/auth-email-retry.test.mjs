// Actual request-code handler, isolated from production D1 and email delivery.
// Run: node --experimental-vm-modules --test tests/auth-email-retry.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const source=readFileSync(new URL('../app/api/auth/request-code/route.ts',import.meta.url),'utf8');
async function fixture({mode='login',delivery='sent',previous=[],cleanupFails=false}={}){
 const codes=previous.map(r=>({...r}));const sent=[];
 const users=mode==='login'?[{email:'founder@example.test'}]:[];
 const table=name=>new Proxy({name},{get:(t,k)=>k==='name'?name:String(k)});
 const authCodes=table('codes'),userTable=table('users');
 const db={
  select(){
   return {from(t){
    return {where(condition){
     return {orderBy(){return this},async limit(n){
      return (t===authCodes?codes:users).filter(condition).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))).slice(0,n);
     }};
    }};
   }};
  },
  insert(){return {async values(v){codes.push({...v,createdAt:new Date().toISOString()})}}},
  delete(){return {async where(condition){if(cleanupFails)throw Error('fixture cleanup unavailable');for(let i=codes.length-1;i>=0;i--)if(condition(codes[i]))codes.splice(i,1)}}},
 };
 let outcome=delivery;
 const hash=async value=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))).toString('hex');
 const modules={
  'drizzle-orm':{desc:x=>x,eq:(key,value)=>row=>row[key]===value},
  '@/db':{getDb:()=>db},
  '@/db/schema':{authCodes,users:userTable},
  '@/app/auth':{sha256:hash},
  '@/lib/email':{sendAuthCode:async input=>{sent.push(input);if(outcome==='throw')throw Error('fixture network unavailable');return outcome}},
  '@/lib/route-response':{routeError:()=>Response.json({error:'Request failed'},{status:500})},
 };
 const context=vm.createContext({Response,Request,crypto,Date,Uint32Array});
 const route=new vm.SourceTextModule(stripTypeScriptTypes(source),{context});
 await route.link(spec=>{const exports=modules[spec];if(!exports)throw Error('Unexpected dependency '+spec);return new vm.SyntheticModule(Object.keys(exports),function(){for(const [key,value]of Object.entries(exports))this.setExport(key,value)},{context})});
 await route.evaluate();
 return {codes,sent,hash,setDelivery:v=>{outcome=v},async request(overrides={}){return route.namespace.POST(new Request('https://fixture.test/api/auth/request-code',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'founder@example.test',displayName:'Founder',mode,...overrides})}))}};
}

for(const mode of ['login','signup']){
 for(const delivery of ['throw','failed','not_configured']){
  test(`${mode}: ${delivery} removes unsent code and permits immediate retry`,async()=>{
   const f=await fixture({mode,delivery});
   const failure=await f.request();assert.equal(failure.status,503);
   const body=await failure.json();assert.ok(body.error);assert.equal(body.ok,undefined);
   assert.equal(f.codes.length,0,'unsent challenge must not survive');
   f.setDelivery('sent');assert.equal((await f.request()).status,200);
   assert.equal(f.sent.length,2);assert.equal(f.codes.length,1);
  });
 }
 test(`${mode}: success retains hashed challenge, expiry and resend cooldown`,async()=>{
  const f=await fixture({mode});assert.equal((await f.request()).status,200);
  assert.equal(f.codes.length,1);assert.match(f.sent[0].code,/^\d{6}$/);
  assert.equal(f.codes[0].codeHash,await f.hash('founder@example.test:'+f.sent[0].code));
  assert.equal(Object.values(f.codes[0]).includes(f.sent[0].code),false,'no plaintext code in challenge');
  const remaining=Date.parse(f.codes[0].expiresAt)-Date.now();assert.ok(remaining>590000&&remaining<=600000);
  assert.equal((await f.request()).status,429);assert.equal(f.sent.length,1);
 });
}

test('failed delivery cleanup preserves unrelated and older challenges',async()=>{
 const previous=[{id:'older',email:'founder@example.test',createdAt:new Date(Date.now()-120000).toISOString()},{id:'unrelated',email:'other@example.test',createdAt:new Date().toISOString()}];
 const f=await fixture({delivery:'throw',previous});assert.equal((await f.request()).status,503);
 assert.deepEqual(f.codes.map(c=>c.id).sort(),['older','unrelated']);
});

test('cleanup failure does not report success',async()=>{
 const f=await fixture({delivery:'failed',cleanupFails:true});assert.equal((await f.request()).status,500);
});

test('invalid mode, email and signup name remain rejected before delivery',async()=>{
 for(const overrides of [{mode:'invalid'},{email:'invalid'},{mode:'signup',displayName:'x'}]){
  const f=await fixture();assert.equal((await f.request(overrides)).status,400);assert.equal(f.sent.length,0);assert.equal(f.codes.length,0);
 }
});

test('account existence checks remain enforced',async()=>{
 const missing=await fixture({mode:'signup'});assert.equal((await missing.request({mode:'login'})).status,404);
 const exists=await fixture();assert.equal((await exists.request({mode:'signup'})).status,409);
 assert.equal(missing.sent.length+exists.sent.length,0);
});
