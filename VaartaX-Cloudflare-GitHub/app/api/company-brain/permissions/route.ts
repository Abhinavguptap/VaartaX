import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  companyBrainAuditEvents, companyBrainDevices, companyBrainDocumentUsers,
  companyBrainDocuments, passportOrganizationMembers,
} from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";

async function requireAdmin(email: string, organizationId: string) {
  const [membership] = await getDb().select().from(passportOrganizationMembers).where(and(
    eq(passportOrganizationMembers.organizationId, organizationId),
    eq(passportOrganizationMembers.email, email),
    eq(passportOrganizationMembers.status, "active"),
  )).limit(1);
  return membership && ["admin", "issuer"].includes(membership.role) ? membership : null;
}

export async function GET(request: Request) {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const organizationId = url.searchParams.get("organizationId") ?? "";
    const memberEmail = (url.searchParams.get("memberEmail") ?? "").toLowerCase();
    if (!organizationId || !memberEmail) return Response.json({ error: "Organisation and member are required." }, { status: 400 });
    if (!await requireAdmin(actor.email, organizationId)) return Response.json({ error: "Organisation administrator access required." }, { status: 403 });
    const db = getDb();
    const [member] = await db.select({
      email: passportOrganizationMembers.email,
      organizationUsername: passportOrganizationMembers.organizationUsername,
    }).from(passportOrganizationMembers).where(and(
      eq(passportOrganizationMembers.organizationId, organizationId),
      eq(passportOrganizationMembers.email, memberEmail),
      eq(passportOrganizationMembers.status, "active"),
    )).limit(1);
    if (!member) return Response.json({ error: "Active organisation member not found." }, { status: 404 });
    const [documents, grants, devices] = await Promise.all([
      db.select({
        id: companyBrainDocuments.id,
        fileName: companyBrainDocuments.fileName,
        contentType: companyBrainDocuments.contentType,
        visibility: companyBrainDocuments.visibility,
        status: companyBrainDocuments.status,
        ownerEmail: companyBrainDocuments.ownerEmail,
        createdAt: companyBrainDocuments.createdAt,
      }).from(companyBrainDocuments).where(eq(companyBrainDocuments.organizationId, organizationId))
        .orderBy(desc(companyBrainDocuments.createdAt)).limit(500),
      db.select().from(companyBrainDocumentUsers).where(eq(companyBrainDocumentUsers.userEmail, memberEmail)),
      db.select({
        id: companyBrainDevices.id, deviceName: companyBrainDevices.deviceName,
        status: companyBrainDevices.status, lastSeenAt: companyBrainDevices.lastSeenAt,
      }).from(companyBrainDevices).where(and(
        eq(companyBrainDevices.organizationId, organizationId),
        eq(companyBrainDevices.userEmail, memberEmail),
      )).orderBy(desc(companyBrainDevices.createdAt)),
    ]);
    return Response.json({ member, documents, grants, devices });
  } catch (error) { return routeError(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const body = await request.json() as Record<string, unknown>;
    const organizationId = String(body.organizationId ?? "");
    const memberEmail = String(body.memberEmail ?? "").trim().toLowerCase();
    const documentId = String(body.documentId ?? "");
    const canView = body.canView === true;
    const canDownload = body.canDownload === true;
    const deviceId = String(body.deviceId ?? "") || null;
    if (!organizationId || !memberEmail || !documentId) return Response.json({ error: "Organisation, member and document are required." }, { status: 400 });
    if (!await requireAdmin(actor.email, organizationId)) return Response.json({ error: "Organisation administrator access required." }, { status: 403 });
    const db = getDb();
    const [member] = await db.select({ email: passportOrganizationMembers.email }).from(passportOrganizationMembers).where(and(
      eq(passportOrganizationMembers.organizationId, organizationId),
      eq(passportOrganizationMembers.email, memberEmail),
      eq(passportOrganizationMembers.status, "active"),
    )).limit(1);
    const [document] = await db.select({ id: companyBrainDocuments.id }).from(companyBrainDocuments).where(and(
      eq(companyBrainDocuments.id, documentId),
      eq(companyBrainDocuments.organizationId, organizationId),
    )).limit(1);
    if (!member || !document) return Response.json({ error: "The member or organisation document was not found." }, { status: 404 });
    if (canDownload && !canView) return Response.json({ error: "Download permission requires view permission." }, { status: 400 });
    if (canDownload) {
      if (!deviceId) return Response.json({ error: "Select an enrolled device before enabling downloads." }, { status: 400 });
      const [device] = await db.select({ id: companyBrainDevices.id }).from(companyBrainDevices).where(and(
        eq(companyBrainDevices.id, deviceId),
        eq(companyBrainDevices.organizationId, organizationId),
        eq(companyBrainDevices.userEmail, memberEmail),
        eq(companyBrainDevices.status, "active"),
      )).limit(1);
      if (!device) return Response.json({ error: "The selected device is not active and enrolled for this member." }, { status: 400 });
    }
    const [existing] = await db.select({ id: companyBrainDocumentUsers.id }).from(companyBrainDocumentUsers).where(and(
      eq(companyBrainDocumentUsers.documentId, documentId),
      eq(companyBrainDocumentUsers.userEmail, memberEmail),
    )).limit(1);
    if (!canView) {
      if (existing) await db.delete(companyBrainDocumentUsers).where(eq(companyBrainDocumentUsers.id, existing.id));
    } else if (existing) {
      await db.update(companyBrainDocumentUsers).set({
        canView: true, canDownload, deviceId: canDownload ? deviceId : null, grantedByEmail: actor.email,
      }).where(eq(companyBrainDocumentUsers.id, existing.id));
    } else {
      await db.insert(companyBrainDocumentUsers).values({
        id: crypto.randomUUID(), documentId, userEmail: memberEmail,
        grantedByEmail: actor.email, canView: true, canDownload, deviceId: canDownload ? deviceId : null,
      });
    }
    await db.insert(companyBrainAuditEvents).values({
      id: crypto.randomUUID(), organizationId, documentId, actorEmail: actor.email,
      action: canView ? "brain_user_permission_updated" : "brain_user_permission_revoked",
      details: JSON.stringify({ memberEmail, canView, canDownload, deviceId: canDownload ? deviceId : null }),
      createdAt: new Date().toISOString(),
    });
    return Response.json({ ok: true, canView, canDownload, deviceId: canDownload ? deviceId : null });
  } catch (error) { return routeError(error); }
}
