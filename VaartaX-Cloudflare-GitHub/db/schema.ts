import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  email: text("email").primaryKey(),
  displayName: text("display_name").notNull(),
  accountType: text("account_type").notNull().default("individual"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const authCodes = sqliteTable(
  "auth_codes",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    displayName: text("display_name"),
    mode: text("mode").notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    attempts: integer("attempts").notNull().default(0),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("auth_codes_email_created_idx").on(table.email, table.createdAt)],
);

export const authSessions = sqliteTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("auth_sessions_token_hash_idx").on(table.tokenHash),
    index("auth_sessions_email_idx").on(table.email),
  ],
);

export const meetings = sqliteTable(
  "meetings",
  {
    id: text("id").primaryKey(),
    ownerEmail: text("owner_email").notNull(),
    title: text("title").notNull(),
    scheduledAt: text("scheduled_at"),
    startedAt: text("started_at"),
    endedAt: text("ended_at"),
    status: text("status").notNull().default("scheduled"),
    inviteToken: text("invite_token").notNull(),
    roomCode: text("room_code").notNull(),
    transcriptStatus: text("transcript_status").notNull().default("ready"),
    aiProcessedSegmentCount: integer("ai_processed_segment_count").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("meetings_owner_created_idx").on(table.ownerEmail, table.createdAt),
    uniqueIndex("meetings_invite_token_idx").on(table.inviteToken),
  ],
);

export const meetingInvites = sqliteTable(
  "meeting_invites",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    email: text("email").notNull(),
    role: text("role").notNull().default("participant"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("meeting_invites_meeting_email_idx").on(table.meetingId, table.email),
    index("meeting_invites_email_idx").on(table.email),
  ],
);

export const participants = sqliteTable(
  "participants",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    displayName: text("display_name").notNull(),
    email: text("email"),
    sessionSecretHash: text("session_secret_hash").notNull().default(""),
    translationConsent: integer("translation_consent", { mode: "boolean" }).notNull().default(false),
    micOn: integer("mic_on", { mode: "boolean" }).notNull().default(true),
    cameraOn: integer("camera_on", { mode: "boolean" }).notNull().default(true),
    admissionStatus: text("admission_status").notNull().default("pending"),
    joinedAt: text("joined_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    lastSeenAt: text("last_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("participants_meeting_seen_idx").on(table.meetingId, table.lastSeenAt)],
);

export const transcriptSegments = sqliteTable(
  "transcript_segments",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    participantId: text("participant_id").notNull(),
    speakerName: text("speaker_name").notNull(),
    content: text("content").notNull(),
    isFinal: integer("is_final", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("transcript_meeting_created_idx").on(table.meetingId, table.createdAt)],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    ownerEmail: text("owner_email").notNull(),
    title: text("title").notNull(),
    assignee: text("assignee").notNull(),
    assigneeEmail: text("assignee_email"),
    deadline: text("deadline"),
    priority: text("priority").notNull().default("normal"),
    status: text("status").notNull().default("open"),
    createdByName: text("created_by_name").notNull(),
    sourceTimestamp: text("source_timestamp"),
    emailStatus: text("email_status").notNull().default("not_requested"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("tasks_owner_status_idx").on(table.ownerEmail, table.status),
    index("tasks_meeting_idx").on(table.meetingId),
  ],
);

export const decisions = sqliteTable(
  "decisions",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    ownerEmail: text("owner_email").notNull(),
    title: text("title").notNull(),
    decisionOwner: text("decision_owner").notNull(),
    createdByName: text("created_by_name").notNull().default("Manual"),
    sourceTimestamp: text("source_timestamp"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("decisions_owner_created_idx").on(table.ownerEmail, table.createdAt),
    index("decisions_meeting_created_idx").on(table.meetingId, table.createdAt),
  ],
);

export const meetingSignals = sqliteTable(
  "meeting_signals",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    fromParticipantId: text("from_participant_id").notNull(),
    toParticipantId: text("to_participant_id").notNull(),
    signalType: text("signal_type").notNull(),
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("signals_recipient_created_idx").on(table.meetingId, table.toParticipantId, table.createdAt)],
);

export const meetingChat = sqliteTable(
  "meeting_chat",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    ownerEmail: text("owner_email").notNull(),
    role: text("role").notNull(),
    content: text("content").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("meeting_chat_created_idx").on(table.meetingId, table.createdAt)],
);

export const liveChatMessages = sqliteTable(
  "live_chat_messages",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    participantId: text("participant_id").notNull(),
    senderName: text("sender_name").notNull(),
    content: text("content").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("live_chat_meeting_created_idx").on(table.meetingId, table.createdAt)],
);

export const whiteboardStates = sqliteTable("whiteboard_states", {
  meetingId: text("meeting_id").primaryKey(),
  active: integer("active", { mode: "boolean" }).notNull().default(false),
  strokesJson: text("strokes_json").notNull().default("[]"),
  updatedByName: text("updated_by_name"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const recordings = sqliteTable(
  "recordings",
  {
    id: text("id").primaryKey(),
    meetingId: text("meeting_id"),
    ownerEmail: text("owner_email").notNull(),
    objectKey: text("object_key").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    status: text("status").notNull().default("queued"),
    platform: text("platform").notNull().default("other"),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("recordings_owner_created_idx").on(table.ownerEmail, table.createdAt)],
);


export const passwordResets = sqliteTable(
  "password_resets",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("password_resets_token_hash_idx").on(table.tokenHash),
    index("password_resets_email_created_idx").on(table.email, table.createdAt),
  ],
);

export const authCredentials = sqliteTable("auth_credentials", {
  email: text("email").primaryKey(),
  passwordHash: text("password_hash").notNull(),
  recoveryCodeHash: text("recovery_code_hash").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});


/**
 * Company Brain source documents. Content is indexed for retrieval while the
 * original file is retained in R2. Access is tenant-scoped by ownerEmail;
 * meeting participants only receive documents belonging to the meeting owner.
 */
export const companyBrainDocuments = sqliteTable(
  "company_brain_documents",
  {
    id: text("id").primaryKey(),
    ownerEmail: text("owner_email").notNull(),
    organizationId: text("organization_id"),
    visibility: text("visibility").notNull().default("private"),
    status: text("status").notNull().default("indexed"),
    downloadEnabled: integer("download_enabled", { mode: "boolean" }).notNull().default(false),
    deviceBindingMode: text("device_binding_mode").notNull().default("none"),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    objectKey: text("object_key").notNull(),
    extractedText: text("extracted_text").notNull().default(""),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("company_brain_owner_created_idx").on(table.ownerEmail, table.createdAt),
  ],
);

export const companyBrainChunks = sqliteTable(
  "company_brain_chunks",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id").notNull(),
    ownerEmail: text("owner_email").notNull(),
    chunkIndex: integer("chunk_index").notNull(),
    content: text("content").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("company_brain_chunks_owner_idx").on(table.ownerEmail, table.documentId),
    uniqueIndex("company_brain_chunks_document_index_idx").on(table.documentId, table.chunkIndex),
  ],
);




export const companyBrainDocumentUsers = sqliteTable("company_brain_document_users", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull(),
  userEmail: text("user_email").notNull(),
  grantedByEmail: text("granted_by_email").notNull(),
  canView: integer("can_view", { mode: "boolean" }).notNull().default(true),
  canDownload: integer("can_download", { mode: "boolean" }).notNull().default(false),
  deviceId: text("device_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("brain_document_user_unique_idx").on(table.documentId, table.userEmail),
  index("brain_document_user_email_idx").on(table.userEmail, table.documentId),
]);

export const companyBrainDocumentMeetings = sqliteTable("company_brain_document_meetings", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull(),
  meetingId: text("meeting_id").notNull(),
  grantedByEmail: text("granted_by_email").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("brain_document_meeting_unique_idx").on(table.documentId, table.meetingId),
  index("brain_document_meeting_meeting_idx").on(table.meetingId, table.documentId),
]);

export const companyBrainDevices = sqliteTable("company_brain_devices", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  deviceName: text("device_name").notNull(),
  userEmail: text("user_email").notNull(),
  deviceIdHash: text("device_id_hash").notNull(),
  publicKey: text("public_key").notNull().default(""),
  enrolledByEmail: text("enrolled_by_email").notNull(),
  status: text("status").notNull().default("active"),
  lastSeenAt: text("last_seen_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("brain_device_org_hash_unique_idx").on(table.organizationId, table.deviceIdHash),
  index("brain_device_org_status_idx").on(table.organizationId, table.status),
]);

export const companyBrainAuditEvents = sqliteTable("company_brain_audit_events", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id"),
  documentId: text("document_id"),
  actorEmail: text("actor_email").notNull(),
  action: text("action").notNull(),
  deviceId: text("device_id"),
  details: text("details").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("brain_audit_org_created_idx").on(table.organizationId, table.createdAt),
  index("brain_audit_document_created_idx").on(table.documentId, table.createdAt),
]);

/** Semantic vectors for transcript context retrieval. Original transcript remains in transcript_segments. */
export const meetingTranscriptEmbeddings = sqliteTable(
  "meeting_transcript_embeddings",
  {
    segmentId: text("segment_id").primaryKey(),
    meetingId: text("meeting_id").notNull(),
    ownerEmail: text("owner_email").notNull(),
    speakerName: text("speaker_name").notNull(),
    content: text("content").notNull(),
    embeddingJson: text("embedding_json").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("meeting_embeddings_meeting_idx").on(table.meetingId, table.createdAt),
    index("meeting_embeddings_owner_idx").on(table.ownerEmail, table.meetingId),
  ],
);


/**
 * VaartaX Passport: organisation-originated identity and source-attributed records.
 * VaartaX stores attribution and access controls; it does not independently verify
 * the factual accuracy of organisation-issued records.
 */
export const passportOrganizations = sqliteTable("passport_organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type").notNull(),
  description: text("description").notNull().default(""),
  officialEmail: text("official_email").notNull().default(""),
  website: text("website").notNull().default(""),
  contactName: text("contact_name").notNull().default(""),
  status: text("status").notNull().default("active"),
  publicCode: text("public_code").notNull(),
  createdByEmail: text("created_by_email").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("passport_org_creator_idx").on(table.createdByEmail, table.createdAt),
  uniqueIndex("passport_org_public_code_idx").on(table.publicCode),
]);

export const passportRequests = sqliteTable("passport_requests", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  requesterEmail: text("requester_email").notNull(),
  requesterName: text("requester_name").notNull(),
  existingPassportId: text("existing_passport_id"),
  message: text("message").notNull().default(""),
  status: text("status").notNull().default("pending"),
  reviewedByEmail: text("reviewed_by_email"),
  reviewedAt: text("reviewed_at"),
  invitationTokenHash: text("invitation_token_hash"),
  invitationExpiresAt: text("invitation_expires_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("passport_requests_org_status_idx").on(table.organizationId, table.status, table.createdAt),
  index("passport_requests_requester_idx").on(table.requesterEmail, table.createdAt),
  index("passport_requests_pending_idx").on(table.organizationId, table.requesterEmail, table.status),
]);

export const passportOrganizationMembers = sqliteTable("passport_organization_members", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  email: text("email").notNull(),
  role: text("role").notNull().default("admin"),
  status: text("status").notNull().default("active"),
  organizationUsername: text("organization_username").notNull().default(""),
  endedAt: text("ended_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("passport_org_member_unique_idx").on(table.organizationId, table.email),
  index("passport_org_member_email_idx").on(table.email, table.status),
]);

export const passports = sqliteTable("passports", {
  id: text("id").primaryKey(),
  passportCode: text("passport_code").notNull(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  createdByOrganizationId: text("created_by_organization_id").notNull(),
  createdByEmail: text("created_by_email").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("passports_code_unique_idx").on(table.passportCode),
  uniqueIndex("passports_email_unique_idx").on(table.email),
  index("passports_creator_org_idx").on(table.createdByOrganizationId, table.createdAt),
]);

export const passportOrganizationLinks = sqliteTable("passport_organization_links", {
  id: text("id").primaryKey(),
  passportId: text("passport_id").notNull(),
  organizationId: text("organization_id").notNull(),
  relationshipType: text("relationship_type").notNull(),
  status: text("status").notNull().default("active"),
  linkedByEmail: text("linked_by_email").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("passport_org_link_unique_idx").on(table.passportId, table.organizationId),
  index("passport_org_link_org_idx").on(table.organizationId, table.createdAt),
]);

export const passportRecords = sqliteTable("passport_records", {
  id: text("id").primaryKey(),
  passportId: text("passport_id").notNull(),
  organizationId: text("organization_id").notNull(),
  recordType: text("record_type").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  startDate: text("start_date"),
  endDate: text("end_date"),
  status: text("status").notNull().default("recorded"),
  issuedByEmail: text("issued_by_email").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("passport_records_subject_idx").on(table.passportId, table.createdAt),
  index("passport_records_issuer_idx").on(table.organizationId, table.createdAt),
]);

export const passportCertifications = sqliteTable("passport_certifications", {
  id: text("id").primaryKey(),
  passportId: text("passport_id").notNull(),
  ownerEmail: text("owner_email").notNull(),
  name: text("name").notNull(),
  issuer: text("issuer").notNull().default(""),
  issueDate: text("issue_date"),
  expiryDate: text("expiry_date"),
  credentialUrl: text("credential_url").notNull().default(""),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("passport_certs_subject_idx").on(table.passportId, table.createdAt),
  index("passport_certs_owner_idx").on(table.ownerEmail, table.createdAt),
]);

export const passportAuditEvents = sqliteTable("passport_audit_events", {
  id: text("id").primaryKey(),
  passportId: text("passport_id"),
  organizationId: text("organization_id"),
  actorEmail: text("actor_email").notNull(),
  action: text("action").notNull(),
  targetId: text("target_id"),
  details: text("details").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("passport_audit_subject_idx").on(table.passportId, table.createdAt),
  index("passport_audit_org_idx").on(table.organizationId, table.createdAt),
]);
