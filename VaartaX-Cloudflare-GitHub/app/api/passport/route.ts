import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  passportAuditEvents, passportCertifications, passportOrganizationLinks,
  passportOrganizationMembers, passportOrganizations, passportRecords, passportRequests, passports,
} from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";
import { authSessions } from "@/db/schema";

export const dynamic = "force-dynamic";

async function getOrganisationMemberships(db: ReturnType<typeof getDb>, email: string) {
  return db.select({
    id: passportOrganizations.id, name: passportOrganizations.name, type: passportOrganizations.type,
    description: passportOrganizations.description, officialEmail: passportOrganizations.officialEmail,
    website: passportOrganizations.website, contactName: passportOrganizations.contactName,
    organisationStatus: passportOrganizations.status, publicCode: passportOrganizations.publicCode, role: passportOrganizationMembers.role,
    status: passportOrganizationMembers.status,
  }).from(passportOrganizationMembers)
    .innerJoin(passportOrganizations, eq(passportOrganizationMembers.organizationId, passportOrganizations.id))
    .where(and(eq(passportOrganizationMembers.email, email), eq(passportOrganizationMembers.status, "active")))
    .orderBy(desc(passportOrganizations.createdAt));
}

export async function GET() {
  try {
    const actor = await requireActor();
    const db = getDb();
    const [passport] = await db.select().from(passports).where(eq(passports.email, actor.email)).limit(1);
    const organizations = await getOrganisationMemberships(db, actor.email);
    const organisationIds = organizations.map((org) => org.id);
    const [requests, myRequests] = await Promise.all([
      organisationIds.length ? db.select({
        id: passportRequests.id, organizationId: passportRequests.organizationId,
        requesterEmail: passportRequests.requesterEmail, requesterName: passportRequests.requesterName,
        existingPassportId: passportRequests.existingPassportId, message: passportRequests.message,
        status: passportRequests.status, createdAt: passportRequests.createdAt,
      }).from(passportRequests).where(inArray(passportRequests.organizationId, organisationIds)).orderBy(desc(passportRequests.createdAt)) : Promise.resolve([]),
      db.select({
        id: passportRequests.id, organizationId: passportRequests.organizationId,
        organizationName: passportOrganizations.name, organizationCode: passportOrganizations.publicCode,
        status: passportRequests.status, message: passportRequests.message, createdAt: passportRequests.createdAt,
      }).from(passportRequests).innerJoin(passportOrganizations, eq(passportRequests.organizationId, passportOrganizations.id))
        .where(eq(passportRequests.requesterEmail, actor.email)).orderBy(desc(passportRequests.createdAt)),
    ]);
    const members = organisationIds.length ? await db.select({
      id: passportOrganizationMembers.id, organizationId: passportOrganizationMembers.organizationId,
      email: passportOrganizationMembers.email, organizationUsername: passportOrganizationMembers.organizationUsername,
      memberStatus: passportOrganizationMembers.status, joinedAt: passportOrganizationMembers.createdAt,
      endedAt: passportOrganizationMembers.endedAt,
      passportId: passports.id, passportCode: passports.passportCode, displayName: passports.displayName,
      employmentStartDate: passportRecords.startDate, employmentEndDate: passportRecords.endDate,
    }).from(passportOrganizationMembers).leftJoin(passports, eq(passportOrganizationMembers.email, passports.email))
      .leftJoin(passportRecords, and(eq(passportRecords.passportId, passports.id), eq(passportRecords.organizationId, passportOrganizationMembers.organizationId), eq(passportRecords.recordType, "employment")))
      .where(inArray(passportOrganizationMembers.organizationId, organisationIds)).orderBy(desc(passportRecords.createdAt), desc(passportOrganizationMembers.createdAt)) : [];
    // Organisation administrators manage the workspace but are not employee/member Passport records.
    const people = members.filter((member) => member.email.toLowerCase() !== actor.email.toLowerCase());
    if (!passport) return Response.json({ passport: null, organizations, members: people, records: [], certifications: [], requests, myRequests });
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
    return Response.json({ passport, organizations, members: people, records, certifications, requests, myRequests });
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
      if (name.length < 2 || !["employer", "education", "ngo", "professional"].includes(type)) {
        return Response.json({ error: "Enter an organisation name and select its type." }, { status: 400 });
      }
      const id = crypto.randomUUID();
      const publicCode = "VTX-ORG-" + Array.from(crypto.getRandomValues(new Uint8Array(5)), (v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
      await db.insert(passportOrganizations).values({ id, name, type, publicCode, createdByEmail: actor.email, createdAt: now, updatedAt: now });
      await db.insert(passportOrganizationMembers).values({ id: crypto.randomUUID(), organizationId: id, email: actor.email, role: "admin", status: "active", createdAt: now });
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), organizationId: id, actorEmail: actor.email, action: "organisation_workspace_created", details: JSON.stringify({ name, type }), createdAt: now });
      return Response.json({ organization: { id, name, type, publicCode, role: "admin", status: "active" } }, { status: 201 });
    }

    if (action === "request_passport") {
      const publicCode = String(body.organizationCode ?? "").trim().toUpperCase();
      const message = String(body.message ?? "").trim().slice(0, 500);
      if (!publicCode) return Response.json({ error: "Enter the organisation's Passport organisation ID." }, { status: 400 });
      const [organization] = await db.select().from(passportOrganizations).where(eq(passportOrganizations.publicCode, publicCode)).limit(1);
      if (!organization) return Response.json({ error: "No organisation was found with that ID." }, { status: 404 });
      const [membership] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, organization.id), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active"))).limit(1);
      if (membership) return Response.json({ error: "You are already associated with this organisation." }, { status: 409 });
      if (organization.createdByEmail.toLowerCase() === actor.email.toLowerCase()) return Response.json({ error: "The organisation administrator cannot approve their own Passport request. Use a separate individual account." }, { status: 403 });
      const [pending] = await db.select().from(passportRequests).where(and(eq(passportRequests.organizationId, organization.id), eq(passportRequests.requesterEmail, actor.email), eq(passportRequests.status, "pending"))).limit(1);
      if (pending) return Response.json({ error: "Your request is already pending with this organisation." }, { status: 409 });
      const [existingPassport] = await db.select().from(passports).where(eq(passports.email, actor.email)).limit(1);
      const id = crypto.randomUUID();
      await db.insert(passportRequests).values({
        id, organizationId: organization.id, requesterEmail: actor.email, requesterName: actor.displayName,
        existingPassportId: existingPassport?.id ?? null, message, status: "pending", createdAt: now,
      });
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId: existingPassport?.id ?? null, organizationId: organization.id, actorEmail: actor.email, action: "passport_membership_requested", targetId: id, details: "{}", createdAt: now });
      return Response.json({ requestId: id, status: "pending", organizationName: organization.name }, { status: 201 });
    }

    if (action === "review_request") {
      const requestId = String(body.requestId ?? "");
      const decision = String(body.decision ?? "");
      if (!["approve", "reject"].includes(decision)) return Response.json({ error: "Choose approve or reject." }, { status: 400 });
      const [membership] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, String(body.organizationId ?? "")), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active"))).limit(1);
      if (!membership || !["admin", "issuer"].includes(membership.role)) return Response.json({ error: "Only an organisation administrator or authorised issuer can review requests." }, { status: 403 });
      const [joinRequest] = await db.select().from(passportRequests).where(and(eq(passportRequests.id, requestId), eq(passportRequests.organizationId, membership.organizationId), eq(passportRequests.status, "pending"))).limit(1);
      if (!joinRequest) return Response.json({ error: "Pending request not found." }, { status: 404 });
      let passportId = joinRequest.existingPassportId;
      if (decision === "approve") {
        if (!passportId) {
          const [existing] = await db.select().from(passports).where(eq(passports.email, joinRequest.requesterEmail)).limit(1);
          passportId = existing?.id ?? null;
          if (!passportId) {
            passportId = crypto.randomUUID();
            const passportCode = "VTX-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
            await db.insert(passports).values({
              id: passportId, passportCode, email: joinRequest.requesterEmail, displayName: joinRequest.requesterName,
              createdByOrganizationId: membership.organizationId, createdByEmail: actor.email, createdAt: now, updatedAt: now,
            });
          }
        }
        const [existingLink] = await db.select().from(passportOrganizationLinks).where(and(eq(passportOrganizationLinks.passportId, passportId), eq(passportOrganizationLinks.organizationId, membership.organizationId))).limit(1);
        if (!existingLink) await db.insert(passportOrganizationLinks).values({
          id: crypto.randomUUID(), passportId, organizationId: membership.organizationId, relationshipType: "member",
          status: "active", linkedByEmail: actor.email, createdAt: now,
        });
        else await db.update(passportOrganizationLinks).set({ status: "active" }).where(eq(passportOrganizationLinks.id, existingLink.id));
        const [existingMember] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, membership.organizationId), eq(passportOrganizationMembers.email, joinRequest.requesterEmail))).limit(1);
        const organisationMemberId = "VTX-MEM-" + Array.from(crypto.getRandomValues(new Uint8Array(5)), (value) => value.toString(16).padStart(2, "0")).join("").toUpperCase();
        if (!existingMember) await db.insert(passportOrganizationMembers).values({
          id: crypto.randomUUID(), organizationId: membership.organizationId, email: joinRequest.requesterEmail,
          role: "member", status: "active", organizationUsername: organisationMemberId, endedAt: null, createdAt: now,
        });
        else await db.update(passportOrganizationMembers).set({
          status: "active", endedAt: null,
          organizationUsername: existingMember.organizationUsername || organisationMemberId,
        }).where(eq(passportOrganizationMembers.id, existingMember.id));
        await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId, organizationId: membership.organizationId, actorEmail: actor.email, action: "passport_request_approved_and_identity_issued_or_linked", targetId: requestId, details: "{}", createdAt: now });
      }
      await db.update(passportRequests).set({ status: decision === "approve" ? "approved" : "rejected", reviewedByEmail: actor.email, reviewedAt: now }).where(eq(passportRequests.id, requestId));
      return Response.json({ status: decision === "approve" ? "approved" : "rejected", passportId });
    }

    if (action === "set_member_status") {
      const organizationId = String(body.organizationId ?? "");
      const memberId = String(body.memberId ?? "");
      const status = String(body.status ?? "");
      if (!["active", "inactive"].includes(status)) return Response.json({ error: "Choose active or inactive access." }, { status: 400 });
      const [admin] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, organizationId), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.role, "admin"), eq(passportOrganizationMembers.status, "active"))).limit(1);
      if (!admin) return Response.json({ error: "Only an active organisation administrator can manage member access." }, { status: 403 });
      const [member] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.id, memberId), eq(passportOrganizationMembers.organizationId, organizationId))).limit(1);
      if (!member || member.role === "admin") return Response.json({ error: "This member cannot be changed here." }, { status: 404 });
      await db.update(passportOrganizationMembers).set({ status, endedAt: status === "inactive" ? now : null }).where(eq(passportOrganizationMembers.id, memberId));
      if (status === "inactive") {
        await db.update(authSessions).set({ expiresAt: now }).where(eq(authSessions.email, member.email));
      }
      const [passportRow] = await db.select({ id: passports.id }).from(passports).where(eq(passports.email, member.email)).limit(1);
      if (passportRow) await db.update(passportOrganizationLinks).set({ status }).where(and(eq(passportOrganizationLinks.organizationId, organizationId), eq(passportOrganizationLinks.passportId, passportRow.id)));
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), organizationId, actorEmail: actor.email, action: status === "active" ? "organisation_member_reactivated" : "organisation_member_deactivated", targetId: memberId, details: JSON.stringify({ memberEmail: member.email }), createdAt: now });
      return Response.json({ ok: true, status });
    }

    if (action === "close_organization") {
      const organizationId = String(body.organizationId ?? "");
      const [membership] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, organizationId), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.role, "admin"), eq(passportOrganizationMembers.status, "active"))).limit(1);
      if (!membership) return Response.json({ error: "Only an active organisation administrator can close this workspace." }, { status: 403 });
      await db.update(passportOrganizations).set({ status: "closed", updatedAt: new Date().toISOString() }).where(eq(passportOrganizations.id, organizationId));
      await db.update(passportOrganizationMembers).set({ status: "inactive" }).where(eq(passportOrganizationMembers.organizationId, organizationId));
      await db.update(passportOrganizationLinks).set({ status: "inactive" }).where(eq(passportOrganizationLinks.organizationId, organizationId));
      await db.update(passportRequests).set({ status: "cancelled", invitationTokenHash: null, invitationExpiresAt: null }).where(and(eq(passportRequests.organizationId, organizationId), inArray(passportRequests.status, ["pending", "approved"])));
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), organizationId, actorEmail: actor.email, action: "organisation_workspace_closed", targetId: organizationId, details: "Workspace closed by administrator; identity records retained for audit and integrity.", createdAt: new Date().toISOString() });
      return Response.json({ ok: true, status: "closed" });
    }

    if (action === "lookup_passport") {
      const passportCode = String(body.passportCode ?? "").trim().toUpperCase();
      const organizationId = String(body.organizationId ?? "");
      const [membership] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, organizationId), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active"))).limit(1);
      if (!membership || !["admin", "issuer"].includes(membership.role)) return Response.json({ error: "Organisation access required." }, { status: 403 });
      const [passport] = await db.select().from(passports).where(eq(passports.passportCode, passportCode)).limit(1);
      if (!passport) return Response.json({ error: "No Passport was found with that ID." }, { status: 404 });
      const [link] = await db.select().from(passportOrganizationLinks).where(and(eq(passportOrganizationLinks.passportId, passport.id), eq(passportOrganizationLinks.organizationId, organizationId), eq(passportOrganizationLinks.status, "active"))).limit(1);
      if (!link) return Response.json({ error: "This person is not an approved member of your organisation. Ask them to submit a membership request using your organisation ID." }, { status: 403 });
      const [records, certifications] = await Promise.all([
        db.select({
          id: passportRecords.id, organizationId: passportRecords.organizationId,
          organizationName: passportOrganizations.name, recordType: passportRecords.recordType,
          title: passportRecords.title, description: passportRecords.description,
          startDate: passportRecords.startDate, endDate: passportRecords.endDate,
          status: passportRecords.status, issuedByEmail: passportRecords.issuedByEmail,
          createdAt: passportRecords.createdAt,
        }).from(passportRecords)
          .innerJoin(passportOrganizations, eq(passportRecords.organizationId, passportOrganizations.id))
          .where(eq(passportRecords.passportId, passport.id)).orderBy(desc(passportRecords.createdAt)),
        db.select({
          id: passportCertifications.id, name: passportCertifications.name, issuer: passportCertifications.issuer,
          issueDate: passportCertifications.issueDate, expiryDate: passportCertifications.expiryDate,
          credentialUrl: passportCertifications.credentialUrl, notes: passportCertifications.notes,
          createdAt: passportCertifications.createdAt,
        }).from(passportCertifications).where(eq(passportCertifications.passportId, passport.id)).orderBy(desc(passportCertifications.createdAt)),
      ]);
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), passportId: passport.id, organizationId, actorEmail: actor.email, action: "organisation_viewed_member_passport_after_membership_approval", details: JSON.stringify({ recordsVisible: records.length, certificationsVisible: certifications.length }), createdAt: now });
      return Response.json({ passport: { id: passport.id, passportCode: passport.passportCode, displayName: passport.displayName, email: passport.email, createdAt: passport.createdAt }, records, certifications });
    }

    if (action === "add_organisation_record") {
      const organizationId = String(body.organizationId ?? "");
      const passportId = String(body.passportId ?? "");
      const recordType = String(body.recordType ?? "");
      const title = String(body.title ?? "").trim().slice(0, 180);
      const description = String(body.description ?? "").trim().slice(0, 2000);
      if (!["employment", "education", "membership"].includes(recordType) || title.length < 2) return Response.json({ error: "Choose a valid record type and enter a title." }, { status: 400 });
      const [membership] = await db.select().from(passportOrganizationMembers).where(and(eq(passportOrganizationMembers.organizationId, organizationId), eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active"))).limit(1);
      const [link] = await db.select().from(passportOrganizationLinks).where(and(eq(passportOrganizationLinks.passportId, passportId), eq(passportOrganizationLinks.organizationId, organizationId), eq(passportOrganizationLinks.status, "active"))).limit(1);
      if (!membership || !["admin", "issuer"].includes(membership.role) || !link) return Response.json({ error: "Only an authorised organisation issuer can add records to an approved member." }, { status: 403 });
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
      if (!passport) return Response.json({ error: "An organisation must approve your Passport request before you can add certifications." }, { status: 409 });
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
