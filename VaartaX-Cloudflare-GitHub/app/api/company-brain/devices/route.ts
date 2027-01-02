import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { companyBrainDevices, companyBrainAuditEvents, passportOrganizationMembers } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";

async function hashValue(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("");
}

async function requireOrgAdmin(email: string, organizationId: string) {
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
    const organizationId = new URL(request.url).searchParams.get("organizationId") ?? "";
    if (!organizationId) return Response.json({ devices: [] });
    const admin = await requireOrgAdmin(actor.email, organizationId);
    if (!admin) return Response.json({ error: "Organisation administrator access required." }, { status: 403 });
    const rows = await getDb().select({
      id: companyBrainDevices.id,
      organizationId: companyBrainDevices.organizationId,
      userEmail: companyBrainDevices.userEmail,
      deviceName: companyBrainDevices.deviceName,
      status: companyBrainDevices.status,
      lastSeenAt: companyBrainDevices.lastSeenAt,
      createdAt: companyBrainDevices.createdAt,
    }).from(companyBrainDevices).where(eq(companyBrainDevices.organizationId, organizationId))
      .orderBy(desc(companyBrainDevices.createdAt)).limit(300);
    return Response.json({ devices: rows });
  } catch (error) { return routeError(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const body = await request.json() as Record<string, unknown>;
    const organizationId = String(body.organizationId ?? "");
    const userEmail = String(body.userEmail ?? "").trim().toLowerCase();
    const deviceName = String(body.deviceName ?? "").trim().slice(0, 100);
    const publicKeyJwk = body.publicKeyJwk as Record<string, unknown> | undefined;
    if (!organizationId || !userEmail || deviceName.length < 2 || publicKeyJwk?.kty !== "EC" || publicKeyJwk?.crv !== "P-256" || typeof publicKeyJwk.x !== "string" || typeof publicKeyJwk.y !== "string") {
      return Response.json({ error: "Organisation, member, device name and a valid P-256 public key are required." }, { status: 400 });
    }
    const admin = await requireOrgAdmin(actor.email, organizationId);
    if (!admin) return Response.json({ error: "Only an active organisation administrator or issuer can enroll devices." }, { status: 403 });
    const [member] = await getDb().select({ email: passportOrganizationMembers.email }).from(passportOrganizationMembers).where(and(
      eq(passportOrganizationMembers.organizationId, organizationId),
      eq(passportOrganizationMembers.email, userEmail),
      eq(passportOrganizationMembers.status, "active"),
    )).limit(1);
    if (!member) return Response.json({ error: "The selected person is not an active organisation member." }, { status: 404 });

    const publicKey = JSON.stringify(publicKeyJwk);
    const deviceIdHash = await hashValue(publicKey);
    const id = crypto.randomUUID();
    const db = getDb();
    await db.insert(companyBrainDevices).values({
      id, organizationId, userEmail, deviceName, deviceIdHash,
      publicKey, enrolledByEmail: actor.email, status: "active", lastSeenAt: null,
    });
    await db.insert(companyBrainAuditEvents).values({
      id: crypto.randomUUID(), organizationId, actorEmail: actor.email,
      action: "managed_device_enrolled_for_member", deviceId: id,
      details: JSON.stringify({ userEmail, deviceName }), createdAt: new Date().toISOString(),
    });
    return Response.json({
      device: { id, organizationId, userEmail, deviceName, status: "active" },
      instruction: "The device's non-exportable private key is stored in this browser profile. Revoke the device here to block future downloads.",
    }, { status: 201 });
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
    const admin = await requireOrgAdmin(actor.email, device.organizationId);
    if (!admin) return Response.json({ error: "Organisation administrator access required." }, { status: 403 });
    await db.update(companyBrainDevices).set({ status }).where(eq(companyBrainDevices.id, id));
    await db.insert(companyBrainAuditEvents).values({
      id: crypto.randomUUID(), organizationId: device.organizationId, actorEmail: actor.email,
      action: status === "revoked" ? "managed_device_revoked" : "managed_device_reactivated",
      deviceId: id, details: JSON.stringify({ userEmail: device.userEmail }), createdAt: new Date().toISOString(),
    });
    return Response.json({ ok: true, status });
  } catch (error) { return routeError(error); }
}
