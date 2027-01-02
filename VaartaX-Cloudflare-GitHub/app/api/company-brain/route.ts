import { and, desc, eq, inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import {
  companyBrainAuditEvents, companyBrainChunks, companyBrainDevices,
  companyBrainDocumentMeetings, companyBrainDocumentUsers, companyBrainDocuments,
  passportOrganizationMembers, passports,
} from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { getRuntimeEnv } from "@/lib/runtime-env";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

async function hashValue(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("");
}

export async function GET() {
  try {
    const actor = await requireActor();
    const db = getDb();
    const memberships = await db.select({
      id: passportOrganizationMembers.organizationId,
      role: passportOrganizationMembers.role,
    }).from(passportOrganizationMembers).where(and(
      eq(passportOrganizationMembers.email, actor.email),
      eq(passportOrganizationMembers.status, "active"),
    ));
    const orgIds = memberships.map(row => row.id);
    const adminOrgIds = memberships.filter(row => ["admin", "issuer"].includes(row.role)).map(row => row.id);
    const selectDoc = {
      id: companyBrainDocuments.id,
      ownerEmail: companyBrainDocuments.ownerEmail,
      organizationId: companyBrainDocuments.organizationId,
      visibility: companyBrainDocuments.visibility,
      fileName: companyBrainDocuments.fileName,
      contentType: companyBrainDocuments.contentType,
      status: companyBrainDocuments.status,
      createdAt: companyBrainDocuments.createdAt,
    };
    const [owned, shared, adminDocs, grants] = await Promise.all([
      db.select(selectDoc).from(companyBrainDocuments)
        .where(eq(companyBrainDocuments.ownerEmail, actor.email))
        .orderBy(desc(companyBrainDocuments.createdAt)).limit(300),
      db.select(selectDoc).from(companyBrainDocuments)
        .innerJoin(companyBrainDocumentUsers, eq(companyBrainDocumentUsers.documentId, companyBrainDocuments.id))
        .where(and(eq(companyBrainDocumentUsers.userEmail, actor.email), eq(companyBrainDocumentUsers.canView, true)))
        .orderBy(desc(companyBrainDocuments.createdAt)).limit(300),
      adminOrgIds.length ? db.select(selectDoc).from(companyBrainDocuments)
        .where(inArray(companyBrainDocuments.organizationId, adminOrgIds))
        .orderBy(desc(companyBrainDocuments.createdAt)).limit(500) : Promise.resolve([]),
      db.select({
        documentId: companyBrainDocumentUsers.documentId,
        canView: companyBrainDocumentUsers.canView,
        canDownload: companyBrainDocumentUsers.canDownload,
        deviceId: companyBrainDocumentUsers.deviceId,
      }).from(companyBrainDocumentUsers).where(eq(companyBrainDocumentUsers.userEmail, actor.email)),
    ]);
    const grantMap = new Map(grants.map(row => [row.documentId, row]));
    const unique = new Map([...owned, ...shared, ...adminDocs].map(row => [row.id, row]));
    const documents = [...unique.values()]
      .filter(row => !row.organizationId || orgIds.includes(row.organizationId))
      .map(({ ownerEmail, ...row }) => ({
        ...row,
        isOwner: ownerEmail === actor.email,
        isAdmin: Boolean(row.organizationId && adminOrgIds.includes(row.organizationId)),
        canDownload: Boolean(grantMap.get(row.id)?.canDownload),
        assignedDeviceId: grantMap.get(row.id)?.deviceId ?? null,
      }));
    return Response.json({ documents });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Brain file storage is unavailable." }, { status: 503 });
    const db = getDb();
    const memberships = await db.select({ id: passportOrganizationMembers.organizationId })
      .from(passportOrganizationMembers).where(and(
        eq(passportOrganizationMembers.email, actor.email),
        eq(passportOrganizationMembers.status, "active"),
      ));
    const orgIds = memberships.map(row => row.id);
    const form = await request.formData();
    const organizationId = String(form.get("organizationId") ?? "").trim() || null;
    if (organizationId && !orgIds.includes(organizationId)) {
      return Response.json({ error: "Choose an organisation you currently belong to." }, { status: 403 });
    }
    const visibility = String(form.get("visibility") ?? "private");
    if (!["private", "selected_people"].includes(visibility)) {
      return Response.json({ error: "Visibility must be Private to me or Selected people." }, { status: 400 });
    }
    if (visibility === "selected_people" && !organizationId) {
      return Response.json({ error: "Choose an organisation before sharing with people." }, { status: 400 });
    }

    const selectedEmails = String(form.get("userEmails") ?? "").split(",")
      .map(value => value.trim().toLowerCase()).filter(Boolean).slice(0, 100);
    const selectedPassportCodes = String(form.get("passportCodes") ?? "").split(",")
      .map(value => value.trim().toUpperCase()).filter(Boolean).slice(0, 100);
    let file = form.get("file");
    const linkUrl = String(form.get("linkUrl") ?? "").trim();
    if (linkUrl) {
      let parsed: URL;
      try { parsed = new URL(linkUrl); } catch { return Response.json({ error: "Enter a valid link." }, { status: 400 }); }
      if (!["https:", "http:"].includes(parsed.protocol)) return Response.json({ error: "Only HTTP and HTTPS links can be saved." }, { status: 400 });
      const name = (parsed.hostname + parsed.pathname).replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 100) || "saved-link";
      file = new File([linkUrl], name + ".url.txt", { type: "text/uri-list" });
    }
    if (!(file instanceof File)) return Response.json({ error: "Choose a file or enter a link." }, { status: 400 });
    if (!file.size || file.size > MAX_DOCUMENT_BYTES) return Response.json({ error: "Files must be between 1 byte and 25 MB." }, { status: 413 });

    const resolvedEmails = new Set(selectedEmails);
    if (selectedPassportCodes.length) {
      const passportRows = await db.select({ email: passports.email, passportCode: passports.passportCode })
        .from(passports).where(inArray(passports.passportCode, selectedPassportCodes));
      for (const row of passportRows) resolvedEmails.add(row.email.toLowerCase());
      if (passportRows.length !== new Set(selectedPassportCodes).size) {
        return Response.json({ error: "One or more Passport IDs could not be found." }, { status: 404 });
      }
    }
    if (visibility === "selected_people" && !resolvedEmails.size) {
      return Response.json({ error: "Select at least one person by Passport ID." }, { status: 400 });
    }
    if (visibility === "selected_people") {
      const activeMembers = await db.select({ email: passportOrganizationMembers.email })
        .from(passportOrganizationMembers).where(and(
          eq(passportOrganizationMembers.organizationId, organizationId!),
          eq(passportOrganizationMembers.status, "active"),
        ));
      const allowed = new Set(activeMembers.map(row => row.email.toLowerCase()));
      for (const email of resolvedEmails) {
        if (email === actor.email.toLowerCase() || !allowed.has(email)) {
          return Response.json({ error: "Selected people must be other active members of the chosen organisation." }, { status: 403 });
        }
      }
    }

    const contentType = file.type.toLowerCase().split(";", 1)[0] || "application/octet-stream";
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const extractedText = await extractDocumentText(file, contentType, extension);
    const id = crypto.randomUUID();
    const namespace = (await hashValue(actor.email.toLowerCase())).slice(0, 32);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-140) || `file-${id}`;
    const objectKey = `company-brain/${organizationId ?? "personal"}/${namespace}/${id}/${safeName}`;
    await BUCKET.put(objectKey, file.stream(), {
      httpMetadata: { contentType },
      customMetadata: { documentId: id, ownerEmailHash: namespace, organizationId: organizationId ?? "" },
    });
    try {
      await db.insert(companyBrainDocuments).values({
        id, ownerEmail: actor.email, organizationId, visibility,
        downloadEnabled: false, deviceBindingMode: "managed",
        fileName: file.name.slice(0, 180), contentType, objectKey,
        extractedText: extractedText.slice(0, 500_000),
        status: extractedText ? "indexed" : "stored",
      });
      if (visibility === "selected_people") {
        await db.insert(companyBrainDocumentUsers).values([...resolvedEmails].map(email => ({
          id: crypto.randomUUID(), documentId: id, userEmail: email,
          grantedByEmail: actor.email, canView: true, canDownload: false, deviceId: null,
        })));
      }
      if (extractedText) {
        const chunks = chunkDocument(extractedText);
        if (chunks.length) await db.insert(companyBrainChunks).values(chunks.map((content, chunkIndex) => ({
          id: crypto.randomUUID(), documentId: id, ownerEmail: actor.email, chunkIndex, content,
        })));
      }
      await db.insert(companyBrainAuditEvents).values({
        id: crypto.randomUUID(), organizationId, documentId: id, actorEmail: actor.email,
        action: "document_uploaded", details: JSON.stringify({ visibility, contentType, size: file.size }),
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      await BUCKET.delete(objectKey).catch(() => undefined);
      throw error;
    }
    return Response.json({
      document: { id, fileName: file.name, contentType, status: extractedText ? "indexed" : "stored", organizationId, visibility },
    }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const id = url.searchParams.get("id")?.trim();
    const action = url.searchParams.get("action") ?? "delete";
    if (!id) return Response.json({ error: "Document ID is required." }, { status: 400 });
    const db = getDb();
    const [document] = await db.select().from(companyBrainDocuments)
      .where(eq(companyBrainDocuments.id, id)).limit(1);
    if (!document) return Response.json({ error: "Document not found." }, { status: 404 });
    const memberships = await db.select({
      id: passportOrganizationMembers.organizationId,
      role: passportOrganizationMembers.role,
    }).from(passportOrganizationMembers).where(and(
      eq(passportOrganizationMembers.email, actor.email),
      eq(passportOrganizationMembers.status, "active"),
    ));
    const orgMembership = memberships.find(row => row.id === document.organizationId);
    const isAdmin = Boolean(orgMembership && ["admin", "issuer"].includes(orgMembership.role));
    const [grant] = await db.select().from(companyBrainDocumentUsers).where(and(
      eq(companyBrainDocumentUsers.documentId, id),
      eq(companyBrainDocumentUsers.userEmail, actor.email),
      eq(companyBrainDocumentUsers.canView, true),
    )).limit(1);
    const isActiveOrgMember = Boolean(orgMembership);
    const canView = document.organizationId
      ? isActiveOrgMember && (document.ownerEmail === actor.email || isAdmin || Boolean(grant))
      : document.ownerEmail === actor.email || Boolean(grant);
    if (!canView) return Response.json({ error: "You do not have access to this Brain item or your organisation membership is inactive." }, { status: 403 });

    if (action === "download") {
      if (!isAdmin) {
        if (!grant?.canDownload || !grant.deviceId) {
          return Response.json({ error: "Your organisation administrator has not enabled downloads for you on an enrolled device." }, { status: 403 });
        }
        const deviceId = request.headers.get("x-vaartax-device-id") ?? "";
        const timestamp = request.headers.get("x-vaartax-device-timestamp") ?? "";
        const nonce = request.headers.get("x-vaartax-device-nonce") ?? "";
        const signature = request.headers.get("x-vaartax-device-signature") ?? "";
        if (!deviceId || deviceId !== grant.deviceId || !timestamp || !nonce || nonce.length > 100 || !signature) {
          return Response.json({ error: "This download is restricted to the organisation-enrolled device assigned to you." }, { status: 403 });
        }
        const signedAt = Number(timestamp);
        if (!Number.isFinite(signedAt) || Math.abs(Date.now() - signedAt) > 60_000) {
          return Response.json({ error: "The device authorisation has expired. Retry the download." }, { status: 403 });
        }
        const [device] = await db.select().from(companyBrainDevices).where(and(
          eq(companyBrainDevices.id, deviceId),
          eq(companyBrainDevices.organizationId, document.organizationId ?? ""),
          eq(companyBrainDevices.userEmail, actor.email),
          eq(companyBrainDevices.status, "active"),
        )).limit(1);
        if (!device?.publicKey) return Response.json({ error: "This device is not authorised or has been revoked." }, { status: 403 });
        let signatureBytes: Uint8Array;
        let publicKeyJwk: JsonWebKey;
        try {
          const base64 = signature.replace(/-/g, "+").replace(/_/g, "/");
          const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
          signatureBytes = Uint8Array.from(binary, char => char.charCodeAt(0));
          publicKeyJwk = JSON.parse(device.publicKey) as JsonWebKey;
        } catch {
          return Response.json({ error: "Invalid device signature." }, { status: 403 });
        }
        const publicKey = await crypto.subtle.importKey("jwk", publicKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
        const payload = deviceId + "|" + id + "|" + timestamp + "|" + nonce;
        const validSignature = await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" }, publicKey, signatureBytes, new TextEncoder().encode(payload),
        );
        if (!validSignature) return Response.json({ error: "The enrolled device could not be verified." }, { status: 403 });
        await db.update(companyBrainDevices).set({ lastSeenAt: new Date().toISOString() }).where(eq(companyBrainDevices.id, device.id));
      }
      const { BUCKET } = getRuntimeEnv();
      const object = await BUCKET?.get(document.objectKey);
      if (!object) return Response.json({ error: "Original file is unavailable." }, { status: 404 });
      await db.insert(companyBrainAuditEvents).values({
        id: crypto.randomUUID(), organizationId: document.organizationId, documentId: id,
        actorEmail: actor.email, action: "document_downloaded",
        details: JSON.stringify({ adminDownload: isAdmin, deviceId: grant?.deviceId ?? null }),
        createdAt: new Date().toISOString(),
      });
      return new Response(object.body, {
        headers: {
          "content-type": document.contentType,
          "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(document.fileName),
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }

    if (document.ownerEmail !== actor.email && !isAdmin) {
      return Response.json({ error: "Only the owner or organisation administrator can delete this item." }, { status: 403 });
    }
    const { BUCKET } = getRuntimeEnv();
    if (BUCKET) await BUCKET.delete(document.objectKey);
    await db.delete(companyBrainChunks).where(eq(companyBrainChunks.documentId, id));
    await db.delete(companyBrainDocumentUsers).where(eq(companyBrainDocumentUsers.documentId, id));
    await db.delete(companyBrainDocumentMeetings).where(eq(companyBrainDocumentMeetings.documentId, id));
    await db.insert(companyBrainAuditEvents).values({
      id: crypto.randomUUID(), organizationId: document.organizationId, documentId: id,
      actorEmail: actor.email, action: "document_deleted", details: "{}",
      createdAt: new Date().toISOString(),
    });
    await db.delete(companyBrainDocuments).where(eq(companyBrainDocuments.id, id));
    return Response.json({ deleted: true, id });
  } catch (error) {
    return routeError(error);
  }
}


async function extractDocumentText(file: File, contentType: string, extension: string) {
  const textLike = contentType.startsWith("text/") ||
    ["txt", "md", "markdown", "csv", "json", "xml", "html", "htm", "log"].includes(extension);
  if (textLike) return (await file.text()).replace(/\u0000/g, "").trim();
  if (["docx", "pptx", "xlsx"].includes(extension)) {
    try { return await extractOfficeZip(await file.arrayBuffer(), extension); } catch { return ""; }
  }
  if (extension === "pdf" || contentType === "application/pdf") {
    try { return await extractPdfText(await file.arrayBuffer()); } catch { return ""; }
  }
  return "";
}

async function inflateBytes(bytes: Uint8Array, format: string) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream(format as CompressionFormat));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > 5 * 1024 * 1024) {
      await reader.cancel();
      throw new Error("Document extraction limit exceeded");
    }
    chunks.push(part.value);
  }
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.byteLength; }
  return output;
}

async function extractOfficeZip(buffer: ArrayBuffer, extension: string) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return "";
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map<string,string>();
  for (let index = 0; index < count && offset + 46 < bytes.length; index++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.slice(offset + 46, offset + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.slice(dataStart, dataStart + compressedSize);
    if (method === 0) entries.set(name, decoder.decode(compressed));
    else if (method === 8) {
      try { entries.set(name, decoder.decode(await inflateBytes(compressed, "deflate-raw"))); } catch {}
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  let xml = "";
  if (extension === "docx") xml = entries.get("word/document.xml") ?? "";
  if (extension === "pptx") {
    xml = [...entries.entries()].filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort(([a],[b]) => a.localeCompare(b, undefined, {numeric:true})).map(([,value]) => value).join("\n");
  }
  if (extension === "xlsx") {
    const shared = entries.get("xl/sharedStrings.xml") ?? "";
    const sheets = [...entries.entries()].filter(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .sort(([a],[b]) => a.localeCompare(b, undefined, {numeric:true})).map(([,value]) => value).join("\n");
    xml = shared + "\n" + sheets;
  }
  return xml.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, " ").trim().slice(0, 500_000);
}

async function extractPdfText(buffer: ArrayBuffer) {
  const decoder = new TextDecoder("latin1");
  const raw = decoder.decode(buffer);
  const streams: string[] = [raw];
  const streamPattern = /\/FlateDecode[\s\S]{0,160}?stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(raw))) {
    const start = match.index + match[0].indexOf(match[1]);
    const bytes = new Uint8Array(buffer.slice(start, start + match[1].length));
    try { streams.push(decoder.decode(await inflateBytes(bytes, "deflate"))); } catch {}
  }
  const output: string[] = [];
  for (const stream of streams) {
    const textOps = /\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:[^\]]|\\])*)\]\s*TJ/g;
    let item: RegExpExecArray | null;
    while ((item = textOps.exec(stream))) {
      const value = item[1] ?? item[2] ?? "";
      output.push(value.replace(/\\([()\\])/g, "$1").replace(/\\n/g, " ").replace(/\\r/g, " "));
    }
  }
  return output.join(" ").replace(/\s+/g, " ").trim().slice(0, 500_000);
}

function chunkDocument(value: string) {
  const text = value.replace(/\r/g, "").trim();
  const chunks: string[] = [];
  const size = 1800;
  const overlap = 220;
  let start = 0;
  while (start < text.length && chunks.length < 1200) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const boundary = Math.max(text.lastIndexOf("\n", end), text.lastIndexOf(". ", end), text.lastIndexOf(" ", end - 100));
      if (boundary > start + Math.floor(size * 0.55)) end = boundary + 1;
    }
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}
