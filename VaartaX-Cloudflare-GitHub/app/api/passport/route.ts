import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  passportAuditEvents, passportCertifications, passportOrganizationLinks,
  passportOrganizationMembers, passportOrganizations, passportRecords, passports,
} from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireActor();
    const db = getDb();
    const [passport] = await db.select().from(passports).where(eq(passports.email, actor.email)).limit(1);
    const organizations = await db.select({
      id: passportOrganizations.id, name: passportOrganizations.name, type: passportOrganizations.type,
      role: passportOrganizationMembers.role, status: passportOrganizationMembers.status,
    }).from(passportOrganizationMembers)
      .innerJoin(passportOrganizations, eq(passportOrganizationMembers.organizationId, passportOrganizations.id))
      .where(eq(passportOrganizationMembers.email, actor.email))
      .orderBy(desc(passportOrganizations.createdAt));
    if (!passport) return Response.json({ passport: null, organizations, records: [], certifications: [] });
    const [records, certifications] = await Promise.all([
      db.select({
        id: passportRecords.id, organizationId: passportRecords.organizationId, organizationName: passportOrganizations.name,
        recordType: passportRecords.recordType, title: passportRecords.title, description: passportRecords.description,
        startDate: passportRecords.startDate, endDate: passportRecords.endDate, status: passportRecords.status,
        issuedByEmail: passportRecords.issuedByEmail, createdAt: passportRecords.createdAt,
      }).from(passportRecords)
        .innerJoin(passportOrganizations, eq(passportRecords.organizationId, passportOrganizations.id))
        .where(eq(passportRecords.passportId, passport.id)).orderBy(desc(passportRecords.createdAt)),
      db.select().from(passportCertifications).where(eq(passportCertifications.passportId, passport.id)).orderBy(desc(passportCertifications.createdAt)),
    ]);
    return Response.json({ passport, organizations, records, certifications });
  } catch (error) { return routeError(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const body = await request.json() as Record<string, unknown>;
    const db = getDb();
    const now = new Date().toISOString();
    const action = String(body.action ?? "");

    if (action === "create_organization") {
      const name = String(body.name ?? "").trim().slice(0, 160);
      const type = String(body.type ?? "");
      if (name.length < 2 || !["employer", "education", "professional"].includes(type)) {
        return Response.json({ error: "Enter an organisation name and select its type." }, { status: 400 });
      }
      const id = crypto.randomUUID();
      await db.insert(passportOrganizations).values({ id, name, type, createdByEmail: actor.email, createdAt: now, updatedAt: now });
      await db.insert(passportOrganizationMembers).values({ id: crypto.randomUUID(), organizationId: id, email: actor.email, role: "admin", status: "active", createdAt: now });
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), organizationId: id, actorEmail: actor.email, action: "organisation_workspace_created", details: JSON.stringify({ name, type }), createdAt: now });
      return Response.json({ organization: { id, name, type, role: "admin", status: "active" } }, { status: 201 });
    }

    if (action === "create_passport") {
      const organizationId = String(body.organizationId ?? "");
      const [membership] = await db.select().from(passportOrganizationMembers).where(and(
        eq(passportOrganizationMembers.organizationId, organizationId),
        eq(passportOrganizationMembers.email, actor.email),
        eq(passportOrganizationMembers.status, "active"),
      )).limit(1);
      if (!membership || membership.role !== "admin") return Response.json({ error: "Only an organisation administrator can create a Passport ID." }, { status: 403 });
      const [existing] = await db.select().from(passports).where(eq(passports.email, actor.email)).limit(1);
      if (existing) return Response.json({ error: "A Passport already exists for this account. It cannot be duplicated." }, { status: 409 });
      const passportId = crypto.randomUUID();
      const passportCode = "VTX-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
      await db.insert(passports).values({
        id: passportId, passportCode, email: actor.email, displayName: actor.displayName,
        createdByOrganizationId: organizationId, createdByEmail: actor.email, createdAt: now, updatedAt: now,
      });
      await db.insert(passportOrganizationLinks).values({
        id: crypto.randomUUID(), passportId, organizationId, relationshipType: "issuer", status: "active",
        linkedByEmail: actor.email, createdAt: now,
      });
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId, organizationId, actorEmail: actor.email, action: "passport_created_by_organisation", details: "{}", createdAt: now });
      return Response.json({ passport: { id: passportId, passportCode, email: actor.email, displayName: actor.displayName, createdByOrganizationId: organizationId, createdByEmail: actor.email, createdAt: now, updatedAt: now } }, { status: 201 });
    }

    if (action === "add_organisation_record") {
      const organizationId = String(body.organizationId ?? "");
      const passportId = String(body.passportId ?? "");
      const recordType = String(body.recordType ?? "");
      const title = String(body.title ?? "").trim().slice(0, 180);
      const description = String(body.description ?? "").trim().slice(0, 2000);
      if (!["employment", "education", "membership"].includes(recordType) || title.length < 2) return Response.json({ error: "Choose a valid record type and enter a title." }, { status: 400 });
      const [membership] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, organizationId), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active"))).limit(1);
      const [passport] = await db.select().from(passports).where(eq(passports.id, passportId)).limit(1);
      if (!membership || !passport) return Response.json({ error: "Organisation membership or Passport not found." }, { status: 404 });
      const [link] = await db.select().from(passportOrganizationLinks).where(and(eq(passportOrganizationLinks.passportId, passportId), eq(passportOrganizationLinks.organizationId, organizationId))).limit(1);
      if (!link) return Response.json({ error: "This Passport has not been linked to your organisation." }, { status: 403 });
      const id = crypto.randomUUID();
      await db.insert(passportRecords).values({
        id, passportId, organizationId, recordType, title, description,
        startDate: String(body.startDate ?? "").slice(0, 10) || null,
        endDate: String(body.endDate ?? "").slice(0, 10) || null,
        status: "recorded", issuedByEmail: actor.email, createdAt: now, updatedAt: now,
      });
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId, organizationId, actorEmail: actor.email, action: "organisation_record_added", targetId: id, details: JSON.stringify({ recordType, title }), createdAt: now });
      return Response.json({ id }, { status: 201 });
    }

    if (action === "add_certification") {
      const [passport] = await db.select().from(passports).where(eq(passports.email, actor.email)).limit(1);
      if (!passport) return Response.json({ error: "An organisation must create your Passport ID before you can add certifications." }, { status: 409 });
      const name = String(body.name ?? "").trim().slice(0, 180);
      if (name.length < 2) return Response.json({ error: "Enter a certification name." }, { status: 400 });
      const id = crypto.randomUUID();
      await db.insert(passportCertifications).values({
        id, passportId: passport.id, ownerEmail: actor.email, name,
        issuer: String(body.issuer ?? "").trim().slice(0, 180),
        issueDate: String(body.issueDate ?? "").slice(0, 10) || null,
        expiryDate: String(body.expiryDate ?? "").slice(0, 10) || null,
        credentialUrl: String(body.credentialUrl ?? "").trim().slice(0, 500),
        notes: String(body.notes ?? "").trim().slice(0, 1000), createdAt: now, updatedAt: now,
      });
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId: passport.id, actorEmail: actor.email, action: "self_declared_certification_added", targetId: id, details: JSON.stringify({ name }), createdAt: now });
      return Response.json({ id }, { status: 201 });
    }

    return Response.json({ error: "Unsupported Passport action." }, { status: 400 });
  } catch (error) { return routeError(error); }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requireActor();
    const body = await request.json() as Record<string, unknown>;
    const id = String(body.id ?? "");
    const name = String(body.name ?? "").trim().slice(0, 180);
    if (!id || name.length < 2) return Response.json({ error: "Certification and name are required." }, { status: 400 });
    const db = getDb();
    const [row] = await db.select().from(passportCertifications).where(and(eq(passportCertifications.id, id), eq(passportCertifications.ownerEmail, actor.email))).limit(1);
    if (!row) return Response.json({ error: "Certification not found." }, { status: 404 });
    await db.update(passportCertifications).set({
      name, issuer: String(body.issuer ?? "").trim().slice(0, 180),
      issueDate: String(body.issueDate ?? "").slice(0, 10) || null,
      expiryDate: String(body.expiryDate ?? "").slice(0, 10) || null,
      credentialUrl: String(body.credentialUrl ?? "").trim().slice(0, 500),
      notes: String(body.notes ?? "").trim().slice(0, 1000), updatedAt: new Date().toISOString(),
    }).where(and(eq(passportCertifications.id, id), eq(passportCertifications.ownerEmail, actor.email)));
    await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId: row.passportId, actorEmail: actor.email, action: "self_declared_certification_updated", targetId: id, details: JSON.stringify({ name }), createdAt: new Date().toISOString() });
    return Response.json({ updated: true });
  } catch (error) { return routeError(error); }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireActor();
    const id = new URL(request.url).searchParams.get("id") ?? "";
    const db = getDb();
    const [row] = await db.select().from(passportCertifications).where(and(eq(passportCertifications.id, id), eq(passportCertifications.ownerEmail, actor.email))).limit(1);
    if (!row) return Response.json({ error: "Certification not found." }, { status: 404 });
    await db.delete(passportCertifications).where(and(eq(passportCertifications.id, id), eq(passportCertifications.ownerEmail, actor.email)));
    await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId: row.passportId, actorEmail: actor.email, action: "self_declared_certification_deleted", targetId: id, details: JSON.stringify({ name: row.name }), createdAt: new Date().toISOString() });
    return Response.json({ deleted: true });
  } catch (error) { return routeError(error); }
}
