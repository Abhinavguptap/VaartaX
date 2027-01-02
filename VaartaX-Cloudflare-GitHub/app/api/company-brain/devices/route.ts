import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { companyBrainDevices, companyBrainAuditEvents, passportOrganizationMembers } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireActor();
    const db = getDb();
    const orgRows = await db.select({ id: passportOrganizationMembers.organizationId, role: passportOrganizationMembers.role })
      .from(passportOrganizationMembers)
      .where(and(eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active")));
    const managed = orgRows.filter(row => row.role === "admin" || row.role === "issuer");
    if (!managed.length) return Response.json({ devices: [] });
    const ids = managed.map(row => row.id);
    const rows = await db.select({ id: companyBrainDevices.id, organizationId: companyBrainDevices.organizationId, deviceName: companyBrainDevices.deviceName, status: companyBrainDevices.status, lastSeenAt: companyBrainDevices.lastSeenAt, createdAt: companyBrainDevices.createdAt })
      .from(companyBrainDevices).where(inArray(companyBrainDevices.organizationId, ids)).orderBy(desc(companyBrainDevices.createdAt)).limit(200);
    return Response.json({ devices: rows });
  } catch (error) { return routeError(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const body = await request.json() as Record<string, unknown>;
    const organizationId = String(body.organizationId ?? "");
    const deviceName = String(body.deviceName ?? "").trim().slice(0, 100);
    const deviceFingerprint = String(body.deviceId ?? "").trim();
    if (!organizationId || deviceName.length < 2 || deviceFingerprint.length < 20 || deviceFingerprint.length > 256) return Response.json({ error: "Organisation, device name and a valid device enrollment token are required." }, { status: 400 });
    const db = getDb();
    const [admin] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, organizationId), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active"))).limit(1);
    if (!admin || !["admin", "issuer"].includes(admin.role)) return Response.json({ error: "Only an active organisation administrator or issuer can enroll devices." }, { status: 403 });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceFingerprint));
    const deviceIdHash = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("");
    const id = crypto.randomUUID();
    const [existing] = await db.select({ id: companyBrainDevices.id }).from(companyBrainDevices).where(and(eq(companyBrainDevices.organizationId, organizationId), eq(companyBrainDevices.deviceIdHash, deviceIdHash))).limit(1);
    if (existing) return Response.json({ error: "This device is already enrolled for this organisation." }, { status: 409 });
    await db.insert(companyBrainDevices).values({ id, organizationId, deviceName, deviceIdHash, enrolledByEmail: actor.email, status: "active", lastSeenAt: new Date().toISOString() });
    await db.insert(companyBrainAuditEvents).values({ id: crypto.randomUUID(), organizationId, actorEmail: actor.email, action: "managed_device_enrolled", deviceId: id, details: JSON.stringify({ deviceName }), createdAt: new Date().toISOString() });
    return Response.json({ device: { id, deviceName, status: "active" } }, { status: 201 });
  } catch (error) { return routeError(error); }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requireActor();
    const body = await request.json() as Record<string, unknown>;
    const id = String(body.deviceId ?? "");
    const status = String(body.status ?? "");
    if (!id || !["active", "revoked"].includes(status)) return Response.json({ error: "Valid device and status are required." }, { status: 400 });
    const db = getDb();
    const [device] = await db.select().from(companyBrainDevices).where(eq(companyBrainDevices.id, id)).limit(1);
    if (!device) return Response.json({ error: "Device not found." }, { status: 404 });
    const [admin] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, device.organizationId), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active"))).limit(1);
    if (!admin || !["admin", "issuer"].includes(admin.role)) return Response.json({ error: "Organisation administrator access required." }, { status: 403 });
    await db.update(companyBrainDevices).set({ status }).where(eq(companyBrainDevices.id, id));
    await db.insert(companyBrainAuditEvents).values({ id: crypto.randomUUID(), organizationId: device.organizationId, actorEmail: actor.email, action: status === "revoked" ? "managed_device_revoked" : "managed_device_reactivated", deviceId: id, details: "{}", createdAt: new Date().toISOString() });
    return Response.json({ ok: true, status });
  } catch (error) { return routeError(error); }
}
