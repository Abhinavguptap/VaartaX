import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { companyBrainAuditEvents, companyBrainChunks, companyBrainDevices, companyBrainDocumentMeetings, companyBrainDocumentUsers, companyBrainDocuments, meetingInvites, participants, passportOrganizationMembers, meetings } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { getRuntimeEnv } from "@/lib/runtime-env";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

export async function GET() {
  try {
    const actor = await requireActor();
    const db = getDb();
    const orgRows = await db.select({ id: passportOrganizationMembers.organizationId })
      .from(passportOrganizationMembers)
      .where(and(eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active")));
    const orgIds = orgRows.map(row => row.id);
    const baseSelect = {
      id: companyBrainDocuments.id, ownerEmail: companyBrainDocuments.ownerEmail,
      organizationId: companyBrainDocuments.organizationId, visibility: companyBrainDocuments.visibility,
      downloadEnabled: companyBrainDocuments.downloadEnabled, deviceBindingMode: companyBrainDocuments.deviceBindingMode,
      fileName: companyBrainDocuments.fileName, contentType: companyBrainDocuments.contentType,
      status: companyBrainDocuments.status, createdAt: companyBrainDocuments.createdAt,
    };
    const own = await db.select(baseSelect).from(companyBrainDocuments)
      .where(eq(companyBrainDocuments.ownerEmail, actor.email)).orderBy(desc(companyBrainDocuments.createdAt)).limit(100);
    const org = orgIds.length ? await db.select(baseSelect).from(companyBrainDocuments)
      .where(and(inArray(companyBrainDocuments.organizationId, orgIds), eq(companyBrainDocuments.visibility, "workspace")))
      .orderBy(desc(companyBrainDocuments.createdAt)).limit(300) : [];
    const meetingInvitesRows = await db.select({ meetingId: meetingInvites.meetingId }).from(meetingInvites).where(eq(meetingInvites.email, actor.email));
    const participantRows = await db.select({ meetingId: participants.meetingId }).from(participants).where(eq(participants.email, actor.email));
    const meetingIds = [...new Set([...meetingInvitesRows, ...participantRows].map(row => row.meetingId))];
    const meetingGrants = await db.select({ documentId: companyBrainDocumentMeetings.documentId })
      .from(companyBrainDocumentMeetings).where(meetingIds.length ? inArray(companyBrainDocumentMeetings.meetingId, meetingIds) : eq(companyBrainDocumentMeetings.meetingId, "__none__"));
    const meetingGrantIds = meetingGrants.map(row => row.documentId);
    const meetingDocs = meetingGrantIds.length ? await db.select(baseSelect).from(companyBrainDocuments)
      .where(inArray(companyBrainDocuments.id, meetingGrantIds)).limit(200) : [];
    const grants = await db.select({ documentId: companyBrainDocumentUsers.documentId })
      .from(companyBrainDocumentUsers).where(eq(companyBrainDocumentUsers.userEmail, actor.email));
    const grantIds = grants.map(row => row.documentId);
    const selected = grantIds.length ? await db.select(baseSelect).from(companyBrainDocuments)
      .where(inArray(companyBrainDocuments.id, grantIds)).limit(200) : [];
    const unique = new Map([...own, ...org, ...selected, ...meetingDocs].map(row => [row.id, row]));
    return Response.json({ documents: [...unique.values()].map(({ ownerEmail, ...row }) => ({ ...row, isOwner: ownerEmail === actor.email })) });
  } catch (error) { return routeError(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Company Brain storage is unavailable" }, { status: 503 });
    const db = getDb();
    const organisations = await db.select({ id: passportOrganizationMembers.organizationId, role: passportOrganizationMembers.role })
      .from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active")));
    const orgIds = organisations.map(row => row.id);
    const form = await request.formData();
    const requestedOrgId = String(form.get("organizationId") ?? "");
    const organizationId = requestedOrgId || (orgIds.length === 1 ? orgIds[0] : "");
    const requestedVisibility = String(form.get("visibility") ?? "private");
    const visibility = ["private", "workspace", "selected_people", "selected_meetings"].includes(requestedVisibility) ? requestedVisibility : "private";
    if (organizationId && !orgIds.includes(organizationId)) return Response.json({ error: "You are not an active member of this organisation." }, { status: 403 });
    if (visibility !== "private" && !organizationId) return Response.json({ error: "Select the organisation this Brain document belongs to." }, { status: 400 });
    const isOrgAdmin = organisations.some(row => row.id === organizationId && ["admin", "issuer"].includes(row.role));
    if (visibility !== "private" && !isOrgAdmin) return Response.json({ error: "Only an organisation administrator or authorised issuer can publish shared Brain documents." }, { status: 403 });
    const downloadEnabled = isOrgAdmin && form.get("downloadEnabled") === "true";
    const deviceBindingMode = downloadEnabled && form.get("deviceBindingMode") === "managed" ? "managed" : "none";
    const selectedUserEmails = visibility === "selected_people" ? String(form.get("userEmails") ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean).slice(0, 100) : [];
    const selectedMeetingIds = visibility === "selected_meetings" ? String(form.get("meetingIds") ?? "").split(",").map(v => v.trim()).filter(Boolean).slice(0, 100) : [];
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Choose a document to upload" }, { status: 400 });
    if (!file.size || file.size > MAX_DOCUMENT_BYTES) return Response.json({ error: "Documents must be between 1 byte and 5 MB" }, { status: 413 });
    const contentType = file.type.toLowerCase().split(";", 1)[0] || "text/plain";
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const supportedExtension = ["txt", "md", "markdown", "csv", "json"].includes(extension);
    if (!ALLOWED_TYPES.has(contentType) && !supportedExtension) {
      return Response.json({ error: "Supported formats are TXT, Markdown, CSV and JSON" }, { status: 415 });
    }
    const extractedText = (await file.text()).replace(/\u0000/g, "").trim();
    if (!extractedText) return Response.json({ error: "The document contains no readable text" }, { status: 400 });
    const id = crypto.randomUUID();
    const namespace = await ownerNamespace(actor.email);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || `document-${id}.txt`;
    const objectKey = `company-brain/${namespace}/${id}/${safeName}`;
    await BUCKET.put(objectKey, file.stream(), {
      httpMetadata: { contentType },
      customMetadata: { documentId: id, ownerEmailHash: namespace },
    });
    const [document] = await db.insert(companyBrainDocuments).values({
      id,
      ownerEmail: actor.email,
      organizationId: visibility === "private" ? null : organizationId,
      visibility, downloadEnabled, deviceBindingMode,
      fileName: file.name.slice(0, 180),
      contentType,
      objectKey,
      extractedText: extractedText.slice(0, 500_000),
      status: "indexed",
    }).returning({
      id: companyBrainDocuments.id,
      fileName: companyBrainDocuments.fileName,
      contentType: companyBrainDocuments.contentType,
      status: companyBrainDocuments.status,
      createdAt: companyBrainDocuments.createdAt,
    });
    if (visibility === "selected_people") {
      if (!selectedUserEmails.length) return Response.json({ error: "Choose at least one user for selected-people access." }, { status: 400 });
      const existingUsers = await db.select({ email: passportOrganizationMembers.email }).from(passportOrganizationMembers)
        .where(and(eq(passportOrganizationMembers.organizationId, organizationId), eq(passportOrganizationMembers.status, "active")));
      const activeEmails = new Set(existingUsers.map(row => row.email.toLowerCase()));
      for (const email of selectedUserEmails) {
        if (!activeEmails.has(email)) return Response.json({ error: "Selected users must be active members of this organisation." }, { status: 403 });
      }
      await db.insert(companyBrainDocumentUsers).values(selectedUserEmails.map(email => ({ id: crypto.randomUUID(), documentId: id, userEmail: email, grantedByEmail: actor.email })));
    }
    if (visibility === "selected_meetings") {
      if (!selectedMeetingIds.length) return Response.json({ error: "Choose at least one meeting." }, { status: 400 });
      const allowedMeetings = await db.select({ id: meetings.id }).from(meetings)
        .leftJoin(meetingInvites, eq(meetingInvites.meetingId, meetings.id))
        .leftJoin(participants, eq(participants.meetingId, meetings.id))
        .where(and(inArray(meetings.id, selectedMeetingIds), inArray(meetings.ownerEmail, [actor.email, ...orgIds])));
      const validMeetingIds = new Set(allowedMeetings.map(row => row.id));
      if (selectedMeetingIds.some(meetingId => !validMeetingIds.has(meetingId))) return Response.json({ error: "Selected meetings must belong to your account or organisation." }, { status: 403 });
      await db.insert(companyBrainDocumentMeetings).values(selectedMeetingIds.map(meetingId => ({ id: crypto.randomUUID(), documentId: id, meetingId, grantedByEmail: actor.email })));
    }
    await db.insert(companyBrainAuditEvents).values({ id: crypto.randomUUID(), organizationId: organizationId || null, documentId: id, actorEmail: actor.email, action: "document_uploaded", details: JSON.stringify({ visibility, downloadEnabled, deviceBindingMode }), createdAt: new Date().toISOString() });
    const chunks = chunkDocument(extractedText);
    if (chunks.length) await db.insert(companyBrainChunks).values(chunks.map((content, chunkIndex) => ({
      id: crypto.randomUUID(),
      documentId: id,
      ownerEmail: actor.email,
      chunkIndex,
      content,
    })));
    return Response.json({ document }, { status: 201 });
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
    if (!id) return Response.json({ error: "Document id is required" }, { status: 400 });
    const db = getDb();
    const [document] = await db.select().from(companyBrainDocuments).where(eq(companyBrainDocuments.id, id)).limit(1);
    if (!document) return Response.json({ error: "Document not found" }, { status: 404 });
    const organizations = await db.select({ id: passportOrganizationMembers.organizationId, role: passportOrganizationMembers.role })
      .from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active")));
    const orgMembership = organizations.find(row => row.id === document.organizationId);
    const isAdmin = Boolean(orgMembership && ["admin", "issuer"].includes(orgMembership.role));
    const [userGrant] = await db.select({ id: companyBrainDocumentUsers.id }).from(companyBrainDocumentUsers)
      .where(and(eq(companyBrainDocumentUsers.documentId, id), eq(companyBrainDocumentUsers.userEmail, actor.email))).limit(1);
    const canAccess = document.ownerEmail === actor.email || (document.visibility === "workspace" && Boolean(orgMembership)) || Boolean(userGrant);
    const [ownerUser] = await db.select({ accountType: users.accountType }).from(users).where(eq(users.email, document.ownerEmail)).limit(1);
    if (action === "download") {
      if (!canAccess || !document.downloadEnabled) return Response.json({ error: "Download is not enabled for this account." }, { status: 403 });
      const fingerprint = request.headers.get("x-vaartax-device-id") ?? "";
      if (document.deviceBindingMode === "managed") {
        if (!fingerprint) return Response.json({ error: "This document can only be downloaded on an enrolled organisation device." }, { status: 403 });
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
        const deviceIdHash = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("");
        const [device] = await db.select().from(companyBrainDevices).where(and(eq(companyBrainDevices.organizationId, document.organizationId ?? ""), eq(companyBrainDevices.deviceIdHash, deviceIdHash), eq(companyBrainDevices.status, "active"))).limit(1);
        if (!device) return Response.json({ error: "This device is not enrolled or has been revoked by your organisation." }, { status: 403 });
        await db.update(companyBrainDevices).set({ lastSeenAt: new Date().toISOString() }).where(eq(companyBrainDevices.id, device.id));
      }
      const { BUCKET } = getRuntimeEnv();
      const object = await BUCKET?.get(document.objectKey);
      if (!object) return Response.json({ error: "Document file not found." }, { status: 404 });
      await db.insert(companyBrainAuditEvents).values({ id: crypto.randomUUID(), organizationId: document.organizationId, documentId: id, actorEmail: actor.email, action: "document_downloaded", details: JSON.stringify({ deviceBound: document.deviceBindingMode === "managed" }), createdAt: new Date().toISOString() });
      return new Response(object.body, { headers: { "content-type": document.contentType, "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(document.fileName), "cache-control": "private, no-store" } });
    }
    if (!canAccess || (document.ownerEmail !== actor.email && !isAdmin)) return Response.json({ error: "Only the owner or organisation administrator can delete this document." }, { status: 403 });
    if (document.ownerEmail !== actor.email && (!orgMembership || !["admin", "issuer"].includes(orgMembership.role))) return Response.json({ error: "Organisation issuer access required." }, { status: 403 });
    const { BUCKET } = getRuntimeEnv();
    if (BUCKET) await BUCKET.delete(document.objectKey);
    await db.delete(companyBrainChunks).where(eq(companyBrainChunks.documentId, id));
    await db.delete(companyBrainDocumentUsers).where(eq(companyBrainDocumentUsers.documentId, id));
    await db.delete(companyBrainDocumentMeetings).where(eq(companyBrainDocumentMeetings.documentId, id));
    await db.insert(companyBrainAuditEvents).values({ id: crypto.randomUUID(), organizationId: document.organizationId, documentId: id, actorEmail: actor.email, action: "document_deleted", details: "{}", createdAt: new Date().toISOString() });
    await db.delete(companyBrainDocuments).where(eq(companyBrainDocuments.id, id));
    return Response.json({ deleted: true, id });
  } catch (error) {
    return routeError(error);
  }
}

async function ownerNamespace(email: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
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
