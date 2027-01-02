import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, liveChatMessages, meetingSignals, meetings, participants, tasks, transcriptSegments, whiteboardStates } from "@/db/schema";
import { getActor } from "@/lib/actor";
import { sendTaskEmail } from "@/lib/email";
import { translateTranscriptToEnglish } from "@/lib/openai";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const meeting = await findMeeting(token);
    if (!meeting) return Response.json({ error: "This meeting link is invalid or no longer active" }, { status: 404 });

    const db = getDb();
    const url = new URL(request.url);
    const participantId = safeId(url.searchParams.get("participantId"));
    const participantSecret = safeSecret(url.searchParams.get("participantSecret"));
    const signalParticipant = participantId && participantSecret
      ? (await db.select({ sessionSecretHash: participants.sessionSecretHash }).from(participants).where(and(eq(participants.id, participantId), eq(participants.meetingId, meeting.id))).limit(1))[0]
      : null;
    const canReceiveSignals = Boolean(signalParticipant && await secretMatches(participantSecret, signalParticipant.sessionSecretHash));
    const signalSince = url.searchParams.get("signalSince") ?? "1970-01-01T00:00:00.000Z";
    const activeSince = new Date(Date.now() - 35_000).toISOString();
    const entryPolicy = await latestEntryPolicy(meeting.id);

    const [
      participantRows,
      transcriptRows,
      taskRows,
      decisionRows,
      signalRows,
      handSignalRows,
      presenceSignalRows,
      outcomeManagerSignalRows,
      chatRows,
      whiteboardRow,
      actor,
    ] = await Promise.all([
      db
        .select({
          id: participants.id,
          displayName: participants.displayName,
          email: participants.email,
          joinedAt: participants.joinedAt,
          translationConsent: participants.translationConsent,
          micOn: participants.micOn,
          cameraOn: participants.cameraOn,
          admissionStatus: participants.admissionStatus,
        })
        .from(participants)
        .where(and(eq(participants.meetingId, meeting.id), gt(participants.lastSeenAt, activeSince)))
        .orderBy(asc(participants.joinedAt)),
      db.select().from(transcriptSegments).where(eq(transcriptSegments.meetingId, meeting.id)).orderBy(asc(transcriptSegments.createdAt)).limit(300),
      db.select().from(tasks).where(eq(tasks.meetingId, meeting.id)).orderBy(asc(tasks.createdAt)).limit(150),
      db.select().from(decisions).where(eq(decisions.meetingId, meeting.id)).orderBy(asc(decisions.createdAt)).limit(150),
      canReceiveSignals
        ? db.select().from(meetingSignals).where(and(eq(meetingSignals.meetingId, meeting.id), eq(meetingSignals.toParticipantId, participantId), gt(meetingSignals.createdAt, signalSince))).orderBy(asc(meetingSignals.createdAt)).limit(200)
        : Promise.resolve([]),
      db.select({ fromParticipantId: meetingSignals.fromParticipantId, signalType: meetingSignals.signalType }).from(meetingSignals).where(and(eq(meetingSignals.meetingId, meeting.id), inArray(meetingSignals.signalType, ["raise_hand", "lower_hand"]))).orderBy(desc(meetingSignals.createdAt)).limit(500),
      db.select({ fromParticipantId: meetingSignals.fromParticipantId, signalType: meetingSignals.signalType }).from(meetingSignals).where(and(eq(meetingSignals.meetingId, meeting.id), inArray(meetingSignals.signalType, ["participant_away", "participant_back"]))).orderBy(desc(meetingSignals.createdAt)).limit(500),
      db.select({ payload: meetingSignals.payload, signalType: meetingSignals.signalType }).from(meetingSignals).where(and(eq(meetingSignals.meetingId, meeting.id), eq(meetingSignals.toParticipantId, "room_outcome_manager"))).orderBy(desc(meetingSignals.createdAt)).limit(1),
      db.select().from(liveChatMessages).where(eq(liveChatMessages.meetingId, meeting.id)).orderBy(asc(liveChatMessages.createdAt)).limit(250),
      db.select().from(whiteboardStates).where(eq(whiteboardStates.meetingId, meeting.id)).limit(1),
      getActor(),
    ]);

    const raisedHands = new Map<string, boolean>();
    handSignalRows.reverse().forEach((signal) => raisedHands.set(signal.fromParticipantId, signal.signalType === "raise_hand"));
    const awayParticipants = new Map<string, boolean>();
    presenceSignalRows.reverse().forEach((signal) => awayParticipants.set(signal.fromParticipantId, signal.signalType === "participant_away"));
    const assignedOutcomeManagerId = outcomeManagerSignalRows[0]?.signalType === "outcome_manager_assigned"
      ? parseOutcomeManagerId(outcomeManagerSignalRows[0]?.payload)
      : null;
    const outcomeManagerId = assignedOutcomeManagerId && participantRows.some((row) => row.id === assignedOutcomeManagerId && row.admissionStatus === "admitted") ? assignedOutcomeManagerId : null;

    return Response.json({
      meeting: publicMeeting(meeting),
      participants: participantRows.filter((row) => row.admissionStatus === "admitted").map(({ email, admissionStatus, ...participant }) => ({
        ...participant,
        admissionStatus,
        isHost: email === meeting.ownerEmail,
        isOutcomeManager: participant.id === outcomeManagerId,
        handRaised: raisedHands.get(participant.id) === true,
        away: awayParticipants.get(participant.id) === true,
      })),
      waitingParticipants: actor?.email === meeting.ownerEmail
        ? participantRows.filter((row) => row.admissionStatus === "pending").map(({ email, ...participant }) => ({ ...participant, isHost: email === meeting.ownerEmail, isOutcomeManager: false, handRaised: false, away: false }))
        : [],
      admissionStatus: participantId ? participantRows.find((row) => row.id === participantId)?.admissionStatus ?? null : null,
      entryPolicy,
      transcript: transcriptRows,
      tasks: taskRows.map(({ ownerEmail, ...task }) => { void ownerEmail; return task; }),
      decisions: decisionRows.map(({ ownerEmail, ...decision }) => { void ownerEmail; return decision; }),
      signals: signalRows,
      liveChat: chatRows,
      whiteboard: whiteboardRow[0] ? { active: whiteboardRow[0].active, strokes: parseStrokes(whiteboardRow[0].strokesJson), updatedByName: whiteboardRow[0].updatedByName } : { active: false, strokes: [], updatedByName: null },
      canUseAi: Boolean(actor),
      canHost: actor?.email === meeting.ownerEmail,
      outcomeManagerId,
      outcomeManagerRequired: outcomeManagerSignalRows[0]?.signalType === "outcome_manager_cleared" || Boolean(assignedOutcomeManagerId && !outcomeManagerId),
      canManageOutcomes: actor?.email === meeting.ownerEmail || (canReceiveSignals && participantId === outcomeManagerId),
      viewer: actor ? { displayName: actor.displayName, email: actor.email } : null,
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const meeting = await findMeeting(token);
    if (!meeting) return Response.json({ error: "This meeting link is invalid or no longer active" }, { status: 404 });

    if (Number(request.headers.get("content-length") ?? 0) > 128 * 1024) return Response.json({ error: "Room request is too large" }, { status: 413 });
    const payload = (await request.json()) as Record<string, unknown>;
    const action = typeof payload.action === "string" ? payload.action : "";
    const db = getDb();
    const now = new Date().toISOString();

    if (action === "set_entry_policy") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can set entry controls" }, { status: 403 });
      const entryPolicy = sanitizeEntryPolicy(payload.entryPolicy);
      await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: "meeting_host", toParticipantId: "room_entry_policy", signalType: "host_entry_policy", payload: JSON.stringify(entryPolicy), createdAt: now });
      return Response.json({ ok: true, entryPolicy });
    }

    if (action === "cancel_scheduled") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can cancel this meeting" }, { status: 403 });
      if (meeting.status !== "scheduled" || !meeting.scheduledAt || new Date(meeting.scheduledAt).getTime() <= Date.now()) return Response.json({ error: "Only a future scheduled meeting can be cancelled" }, { status: 409 });
      await db.update(meetings).set({ status: "ended", endedAt: now, updatedAt: now }).where(eq(meetings.id, meeting.id));
      return Response.json({ ok: true, endedAt: now });
    }

    if (action === "join") {
      const participantId = safeId(payload.participantId);
      const participantSecret = safeSecret(payload.participantSecret);
      const displayName = clean(payload.displayName, 60);
      if (!participantId || !participantSecret || !displayName) return Response.json({ error: "A valid name and secure session are required to join" }, { status: 400 });
      if (meeting.status === "ended") return Response.json({ error: "This meeting has ended" }, { status: 410 });
      if (meeting.status === "scheduled" && meeting.scheduledAt && new Date(meeting.scheduledAt).getTime() > Date.now()) return Response.json({ error: "This meeting has not started yet" }, { status: 423 });
      const actor = await getActor();
      const entryPolicy = await latestEntryPolicy(meeting.id);
      const requestedMicOn = payload.micOn !== false;
      const requestedCameraOn = payload.cameraOn !== false;
      const effectiveMicOn = actor?.email === meeting.ownerEmail ? requestedMicOn : entryPolicy.microphone === "off" ? false : requestedMicOn;
      const effectiveCameraOn = actor?.email === meeting.ownerEmail ? requestedCameraOn : entryPolicy.camera === "off" ? false : requestedCameraOn;
      const inserted = await db.insert(participants).values({
        id: participantId,
        meetingId: meeting.id,
        displayName,
        email: actor?.email ?? null,
        sessionSecretHash: await hashSecret(participantSecret),
        translationConsent: false,
        micOn: effectiveMicOn,
        cameraOn: effectiveCameraOn,
        admissionStatus: actor?.email === meeting.ownerEmail ? "admitted" : "pending",
        lastSeenAt: now,
      }).onConflictDoNothing().returning({ id: participants.id });
      if (!inserted.length) return Response.json({ error: "Secure participant session could not be created; please try joining again" }, { status: 409 });
      if (meeting.status === "scheduled") {
        await db.update(meetings).set({ status: "live", startedAt: now, updatedAt: now }).where(eq(meetings.id, meeting.id));
      }
      return Response.json({ ok: true, admissionStatus: actor?.email === meeting.ownerEmail ? "admitted" : "pending", micOn: effectiveMicOn, cameraOn: effectiveCameraOn, requestMicOn: actor?.email !== meeting.ownerEmail && entryPolicy.microphone === "request_on", requestCameraOn: actor?.email !== meeting.ownerEmail && entryPolicy.camera === "request_on" });
    }

    const participantId = safeId(payload.participantId);
    const participantSecret = safeSecret(payload.participantSecret);
    const participant = participantId
      ? (await db.select().from(participants).where(and(eq(participants.id, participantId), eq(participants.meetingId, meeting.id))).limit(1))[0]
      : null;
    if (!participant || !participantSecret || !(await secretMatches(participantSecret, participant.sessionSecretHash))) return Response.json({ error: "Join the room before contributing" }, { status: 403 });

    if (action === "post_meeting_task_response") {
      if (meeting.status !== "ended") return Response.json({ error: "Post-meeting task review opens after the meeting ends" }, { status: 409 });
      const taskId = safeId(payload.taskId);
      const response = clean(payload.response, 30);
      const [task] = taskId ? await db.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.meetingId, meeting.id))).limit(1) : [];
      if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
      if (!taskBelongsToParticipant(task, participant)) return Response.json({ error: "You can respond only to tasks assigned to you" }, { status: 403 });
      if (response !== "accepted" && response !== "review") return Response.json({ error: "Choose Accept or Request review" }, { status: 400 });
      const [updated] = await db.update(tasks).set({ status: response === "accepted" ? "accepted" : "changes_requested", updatedAt: now }).where(eq(tasks.id, task.id)).returning();
      const { ownerEmail, ...publicTask } = updated;
      void ownerEmail;
      return Response.json({ task: publicTask });
    }

    if (meeting.status === "ended") return Response.json({ error: "This meeting has ended" }, { status: 410 });

    if (action === "admit_participant") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can admit participants" }, { status: 403 });
      const targetId = safeId(payload.targetParticipantId);
      if (!targetId) return Response.json({ error: "A valid participant is required" }, { status: 400 });
      await db.update(participants).set({ admissionStatus: "admitted", lastSeenAt: now }).where(and(eq(participants.id, targetId), eq(participants.meetingId, meeting.id)));
      return Response.json({ ok: true });
    }

    if (participant.admissionStatus !== "admitted" && action !== "heartbeat" && action !== "leave") {
      return Response.json({ error: "Waiting for the host to admit you" }, { status: 423 });
    }

    if (action === "heartbeat") {
      const displayName = clean(payload.displayName, 60) || participant.displayName;
      await db.update(participants).set({ displayName, micOn: payload.micOn !== false, cameraOn: payload.cameraOn !== false, lastSeenAt: now }).where(and(eq(participants.id, participant.id), eq(participants.meetingId, meeting.id)));
      return Response.json({ ok: true });
    }

    if (action === "assign_outcome_manager") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can assign the Outcome Manager" }, { status: 403 });
      const targetId = safeId(payload.targetParticipantId);
      if (!targetId || targetId === participant.id) return Response.json({ error: "Choose another active participant" }, { status: 400 });
      const [target] = await db.select({ id: participants.id, displayName: participants.displayName, email: participants.email }).from(participants).where(and(eq(participants.id, targetId), eq(participants.meetingId, meeting.id), eq(participants.admissionStatus, "admitted"))).limit(1);
      if (!target || target.email === meeting.ownerEmail) return Response.json({ error: "Choose an active participant other than the host" }, { status: 400 });
      await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: "room_outcome_manager", signalType: "outcome_manager_assigned", payload: JSON.stringify({ participantId: target.id, displayName: target.displayName, email: target.email }), createdAt: now });
      return Response.json({ ok: true, outcomeManagerId: target.id, displayName: target.displayName });
    }

    if (action === "leave") {
      const currentClaim = await latestScreenShareClaim(meeting.id);
      if (currentClaim?.signalType === "screen_share_claim" && currentClaim.fromParticipantId === participant.id) {
        await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: "room_screen_share", signalType: "screen_share_release", payload: "{}", createdAt: now });
      }
      if (await latestOutcomeManagerId(meeting.id) === participant.id) {
        await clearOutcomeManager(meeting.id, participant.id, now);
      }
      await db.delete(participants).where(and(eq(participants.id, participant.id), eq(participants.meetingId, meeting.id)));
      return Response.json({ ok: true });
    }

    if (action === "end") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can end this meeting" }, { status: 403 });
      await db.update(meetings).set({ status: "ended", endedAt: now, updatedAt: now }).where(eq(meetings.id, meeting.id));
      return Response.json({ ok: true, endedAt: now });
    }

    if (action === "screen_share_claim") {
      const currentClaim = await latestScreenShareClaim(meeting.id);
      if (currentClaim?.signalType === "screen_share_claim" && currentClaim.fromParticipantId !== participant.id) {
        const activeSince = new Date(Date.now() - 35_000).toISOString();
        const [activeSharer] = await db.select({ displayName: participants.displayName }).from(participants).where(and(eq(participants.id, currentClaim.fromParticipantId), eq(participants.meetingId, meeting.id), eq(participants.admissionStatus, "admitted"), gt(participants.lastSeenAt, activeSince))).limit(1);
        if (activeSharer) return Response.json({ error: `${activeSharer.displayName} is already sharing. Only one screen can be shared at a time.`, sharerName: activeSharer.displayName }, { status: 409 });
      }
      await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: "room_screen_share", signalType: "screen_share_claim", payload: "{}", createdAt: now });
      return Response.json({ ok: true });
    }

    if (action === "screen_share_release") {
      const currentClaim = await latestScreenShareClaim(meeting.id);
      if (currentClaim?.signalType === "screen_share_claim" && currentClaim.fromParticipantId === participant.id) {
        await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: "room_screen_share", signalType: "screen_share_release", payload: "{}", createdAt: now });
      }
      return Response.json({ ok: true });
    }

    if (action === "signal") {
      const toParticipantId = safeId(payload.toParticipantId);
      const signalType = typeof payload.signalType === "string" && ["offer", "answer", "candidate", "screen_share_started", "screen_share_stopped"].includes(payload.signalType) ? payload.signalType : "";
      const signalPayload = typeof payload.payload === "string" ? payload.payload.slice(0, 80_000) : "";
      if (!toParticipantId || !signalType || !signalPayload) return Response.json({ error: "Invalid meeting signal" }, { status: 400 });
      if (signalType === "screen_share_started") {
        const currentClaim = await latestScreenShareClaim(meeting.id);
        if (currentClaim?.signalType !== "screen_share_claim" || currentClaim.fromParticipantId !== participant.id) return Response.json({ error: "Another participant owns the active screen share" }, { status: 409 });
      }
      await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId, signalType, payload: signalPayload, createdAt: now });
      return Response.json({ ok: true });
    }

    if (action === "media_state") {
      await db.update(participants).set({ micOn: payload.micOn !== false, cameraOn: payload.cameraOn !== false, lastSeenAt: now }).where(and(eq(participants.id, participant.id), eq(participants.meetingId, meeting.id)));
      return Response.json({ ok: true });
    }

    if (action === "set_hand_raised") {
      const raised = payload.raised === true;
      await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: "room_hands", signalType: raised ? "raise_hand" : "lower_hand", payload: "{}", createdAt: now });
      return Response.json({ ok: true, raised });
    }

    if (action === "set_away") {
      const away = payload.away === true;
      await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: "room_presence", signalType: away ? "participant_away" : "participant_back", payload: "{}", createdAt: now });
      return Response.json({ ok: true, away });
    }

    if (action === "host_allow_talk") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can allow a participant to speak" }, { status: 403 });
      const targetId = safeId(payload.targetParticipantId);
      if (!targetId || targetId === participant.id) return Response.json({ error: "Choose a participant who raised a hand" }, { status: 400 });
      const [target] = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.id, targetId), eq(participants.meetingId, meeting.id), eq(participants.admissionStatus, "admitted"))).limit(1);
      if (!target) return Response.json({ error: "Participant is no longer active" }, { status: 404 });
      await db.insert(meetingSignals).values([
        { id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: targetId, toParticipantId: "room_hands", signalType: "lower_hand", payload: "{}", createdAt: now },
        { id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: targetId, signalType: "host_unmute_request", payload: "{}", createdAt: new Date(Date.now() + 1).toISOString() },
      ]);
      return Response.json({ ok: true });
    }

    if (action === "host_media_control") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can control participant media" }, { status: 403 });
      const command = typeof payload.command === "string" && ["mute", "camera_off", "request_unmute", "request_camera_on"].includes(payload.command) ? payload.command : "";
      const target = payload.target === "all" ? "all" : safeId(payload.target);
      if (!command || !target) return Response.json({ error: "Invalid host media control" }, { status: 400 });
      const activeSince = new Date(Date.now() - 35_000).toISOString();
      const activeParticipants = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.meetingId, meeting.id), gt(participants.lastSeenAt, activeSince)));
      const targetIds = activeParticipants.map((row) => row.id).filter((id) => id !== participant.id && (target === "all" || id === target));
      if (!targetIds.length) return Response.json({ error: "No active participant matched this control" }, { status: 404 });
      const signalType = command === "mute" ? "host_mute" : command === "camera_off" ? "host_camera_off" : command === "request_camera_on" ? "host_camera_on_request" : "host_unmute_request";
      await db.insert(meetingSignals).values(targetIds.map((toParticipantId, index) => ({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId, signalType, payload: "{}", createdAt: new Date(Date.now() + index).toISOString() })));
      if (command === "mute" || command === "camera_off") {
        await Promise.all(targetIds.map((id) => db.update(participants).set(command === "mute" ? { micOn: false } : { cameraOn: false }).where(eq(participants.id, id))));
      }
      return Response.json({ ok: true, affected: targetIds.length });
    }

    if (action === "remove_participant") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail) return Response.json({ error: "Only the host can remove participants" }, { status: 403 });
      const targetId = safeId(payload.targetParticipantId);
      if (!targetId || targetId === participant.id) return Response.json({ error: "Choose another active participant" }, { status: 400 });
      const [target] = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.id, targetId), eq(participants.meetingId, meeting.id))).limit(1);
      if (!target) return Response.json({ error: "Participant is no longer in this meeting" }, { status: 404 });
      await db.update(participants).set({ admissionStatus: "removed", micOn: false, cameraOn: false, lastSeenAt: now }).where(and(eq(participants.id, targetId), eq(participants.meetingId, meeting.id)));
      if (await latestOutcomeManagerId(meeting.id) === targetId) await clearOutcomeManager(meeting.id, participant.id, now);
      await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: participant.id, toParticipantId: targetId, signalType: "host_removed", payload: "{}", createdAt: now });
      const currentClaim = await latestScreenShareClaim(meeting.id);
      if (currentClaim?.signalType === "screen_share_claim" && currentClaim.fromParticipantId === targetId) {
        await db.insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId: meeting.id, fromParticipantId: targetId, toParticipantId: "room_screen_share", signalType: "screen_share_release", payload: "{}", createdAt: new Date(Date.now() + 1).toISOString() });
      }
      return Response.json({ ok: true });
    }

    if (action === "transcript") {
      // The server is the final privacy boundary. A delayed browser speech
      // event must never create a transcript after the participant muted.
      if (!participant.micOn || participant.admissionStatus !== "admitted") {
        return Response.json({ error: "Unmute before contributing to the transcript" }, { status: 409 });
      }
      const rawContent = clean(payload.content, 2_000);
      if (!rawContent) return Response.json({ error: "Transcript text is required" }, { status: 400 });
      // A transcript is an evidence record, not an AI-generated summary.
      // Never pass live speech through a generative model before persistence:
      // it can paraphrase, hallucinate, or insert assistant-like wording.
      // Keep the exact browser-recognized human speech here. Translation is
      // displayed separately by the live-translation feature.
      const content = rawContent;
      if (!content) return Response.json({ error: "No clear speech was detected" }, { status: 422 });
      const [segment] = await db.insert(transcriptSegments).values({
        id: crypto.randomUUID(), meetingId: meeting.id, participantId: participant.id, speakerName: participant.displayName, content,
      }).returning();
      return Response.json({ segment }, { status: 201 });
    }

    if (action === "task") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail && await latestOutcomeManagerId(meeting.id) !== participant.id) return Response.json({ error: "Only the host or current Outcome Manager can create meeting tasks" }, { status: 403 });
      const title = clean(payload.title, 300);
      const assignee = clean(payload.assignee, 80);
      const assigneeEmail = clean(payload.assigneeEmail, 180).toLowerCase() || null;
      const deadline = clean(payload.deadline, 80) || null;
      if (!title || !assignee) return Response.json({ error: "Task and assignee are required" }, { status: 400 });
      if (assigneeEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(assigneeEmail)) return Response.json({ error: "Enter a valid assignee email" }, { status: 400 });
      const taskId = crypto.randomUUID();
      const [task] = await db.insert(tasks).values({
        id: taskId,
        meetingId: meeting.id,
        ownerEmail: meeting.ownerEmail,
        title,
        assignee,
        assigneeEmail,
        deadline,
        priority: payload.priority === "urgent" ? "urgent" : "normal",
        status: "pending_acceptance",
        createdByName: participant.displayName,
        sourceTimestamp: clean(payload.sourceTimestamp, 16) || null,
        emailStatus: assigneeEmail ? "pending" : "not_requested",
      }).returning();

      let emailStatus = task.emailStatus;
      if (assigneeEmail) {
        emailStatus = await sendTaskEmail({ to: assigneeEmail, assignee, task: title, deadline, meetingTitle: meeting.title, createdBy: participant.displayName });
        await db.update(tasks).set({ emailStatus, updatedAt: now }).where(eq(tasks.id, taskId));
      }
      return Response.json({ task: { ...task, emailStatus } }, { status: 201 });
    }

    if (action === "decision") {
      const actor = await getActor();
      if (actor?.email !== meeting.ownerEmail && await latestOutcomeManagerId(meeting.id) !== participant.id) return Response.json({ error: "Only the host or current Outcome Manager can record decisions" }, { status: 403 });
      const title = clean(payload.title, 400);
      const decisionOwner = clean(payload.decisionOwner, 80) || participant.displayName;
      if (!title) return Response.json({ error: "Decision text is required" }, { status: 400 });
      const [decision] = await db.insert(decisions).values({
        id: crypto.randomUUID(), meetingId: meeting.id, ownerEmail: meeting.ownerEmail, title, decisionOwner, createdByName: participant.displayName, sourceTimestamp: clean(payload.sourceTimestamp, 16) || null,
      }).returning();
      return Response.json({ decision }, { status: 201 });
    }

    if (action === "chat") {
      const content = clean(payload.content, 1_000);
      if (!content) return Response.json({ error: "Message text is required" }, { status: 400 });
      const [message] = await db.insert(liveChatMessages).values({
        id: crypto.randomUUID(), meetingId: meeting.id, participantId: participant.id,
        senderName: participant.displayName, content,
      }).returning();
      return Response.json({ message }, { status: 201 });
    }

    if (action === "whiteboard_toggle") {
      const active = payload.active === true;
      await db.insert(whiteboardStates).values({ meetingId: meeting.id, active, updatedByName: participant.displayName, updatedAt: now })
        .onConflictDoUpdate({ target: whiteboardStates.meetingId, set: { active, updatedByName: participant.displayName, updatedAt: now } });
      return Response.json({ ok: true, active });
    }

    if (action === "whiteboard_stroke") {
      const stroke = sanitizeStroke(payload.stroke);
      if (!stroke) return Response.json({ error: "Invalid whiteboard stroke" }, { status: 400 });
      const [existing] = await db.select().from(whiteboardStates).where(eq(whiteboardStates.meetingId, meeting.id)).limit(1);
      const strokes = existing ? parseStrokes(existing.strokesJson) : [];
      strokes.push(stroke);
      const next = strokes.slice(-400);
      await db.insert(whiteboardStates).values({ meetingId: meeting.id, active: true, strokesJson: JSON.stringify(next), updatedByName: participant.displayName, updatedAt: now })
        .onConflictDoUpdate({ target: whiteboardStates.meetingId, set: { active: true, strokesJson: JSON.stringify(next), updatedByName: participant.displayName, updatedAt: now } });
      return Response.json({ ok: true, stroke });
    }

    if (action === "whiteboard_clear") {
      await db.insert(whiteboardStates).values({ meetingId: meeting.id, active: true, strokesJson: "[]", updatedByName: participant.displayName, updatedAt: now })
        .onConflictDoUpdate({ target: whiteboardStates.meetingId, set: { active: true, strokesJson: "[]", updatedByName: participant.displayName, updatedAt: now } });
      return Response.json({ ok: true });
    }

    return Response.json({ error: "Unsupported room action" }, { status: 400 });
  } catch (error) {
    return routeError(error);
  }
}

async function findMeeting(token: string) {
  const safeToken = token.trim().slice(0, 80);
  if (!/^[A-Za-z0-9_-]{24,80}$/.test(safeToken)) return null;
  return (await getDb().select().from(meetings).where(eq(meetings.inviteToken, safeToken)).limit(1))[0] ?? null;
}

async function latestScreenShareClaim(meetingId: string) {
  return (await getDb().select({ signalType: meetingSignals.signalType, fromParticipantId: meetingSignals.fromParticipantId }).from(meetingSignals).where(and(eq(meetingSignals.meetingId, meetingId), inArray(meetingSignals.signalType, ["screen_share_claim", "screen_share_release"]))).orderBy(desc(meetingSignals.createdAt)).limit(1))[0] ?? null;
}

async function latestOutcomeManagerId(meetingId: string) {
  const [row] = await getDb().select({ signalType: meetingSignals.signalType, payload: meetingSignals.payload }).from(meetingSignals).where(and(eq(meetingSignals.meetingId, meetingId), eq(meetingSignals.toParticipantId, "room_outcome_manager"))).orderBy(desc(meetingSignals.createdAt)).limit(1);
  return row?.signalType === "outcome_manager_assigned" ? parseOutcomeManagerId(row.payload) : null;
}

async function clearOutcomeManager(meetingId: string, fromParticipantId: string, createdAt: string) {
  await getDb().insert(meetingSignals).values({ id: crypto.randomUUID(), meetingId, fromParticipantId, toParticipantId: "room_outcome_manager", signalType: "outcome_manager_cleared", payload: "{}", createdAt });
}

function parseOutcomeManagerId(payload: string | undefined) {
  try { return safeId((JSON.parse(payload ?? "{}") as { participantId?: unknown }).participantId) || null; } catch { return null; }
}

type EntryMediaSetting = "participant" | "off" | "request_on";
type EntryPolicy = { microphone: EntryMediaSetting; camera: EntryMediaSetting };

async function latestEntryPolicy(meetingId: string): Promise<EntryPolicy> {
  const [row] = await getDb().select({ payload: meetingSignals.payload }).from(meetingSignals).where(and(eq(meetingSignals.meetingId, meetingId), eq(meetingSignals.signalType, "host_entry_policy"))).orderBy(desc(meetingSignals.createdAt)).limit(1);
  if (!row) return { microphone: "participant", camera: "participant" };
  try { return sanitizeEntryPolicy(JSON.parse(row.payload)); } catch { return { microphone: "participant", camera: "participant" }; }
}

function sanitizeEntryPolicy(value: unknown): EntryPolicy {
  const input = value as Partial<EntryPolicy> | null;
  const allowed: EntryMediaSetting[] = ["participant", "off", "request_on"];
  return { microphone: allowed.includes(input?.microphone as EntryMediaSetting) ? input!.microphone! : "participant", camera: allowed.includes(input?.camera as EntryMediaSetting) ? input!.camera! : "participant" };
}

function publicMeeting(meeting: typeof meetings.$inferSelect) {
  return {
    id: meeting.id,
    title: meeting.title,
    roomCode: meeting.roomCode,
    status: meeting.status,
    scheduledAt: meeting.scheduledAt,
    startedAt: meeting.startedAt,
    endedAt: meeting.endedAt,
  };
}

function taskBelongsToParticipant(task: typeof tasks.$inferSelect, participant: typeof participants.$inferSelect) {
  if (task.assigneeEmail && participant.email) return task.assigneeEmail.toLowerCase() === participant.email.toLowerCase();
  return normalizeIdentity(task.assignee) === normalizeIdentity(participant.displayName);
}

function normalizeIdentity(value: string) { return value.trim().toLocaleLowerCase().replace(/\s+/g, " "); }

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function safeId(value: unknown) {
  const id = typeof value === "string" ? value.slice(0, 80) : "";
  return /^[A-Za-z0-9_-]{8,80}$/.test(id) ? id : "";
}

function safeSecret(value: unknown) {
  const secret = typeof value === "string" ? value : "";
  return /^[A-Fa-f0-9]{64}$/.test(secret) ? secret.toLowerCase() : "";
}

async function hashSecret(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function secretMatches(secret: string, expectedHash: string) {
  const actual = await hashSecret(secret);
  if (!expectedHash || actual.length !== expectedHash.length) return false;
  let mismatch = 0;
  for (let index = 0; index < actual.length; index += 1) mismatch |= actual.charCodeAt(index) ^ expectedHash.charCodeAt(index);
  return mismatch === 0;
}

type WhiteboardStroke = { id: string; color: string; width: number; points: Array<{ x: number; y: number }> };

function parseStrokes(value: string): WhiteboardStroke[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.slice(-400) : [];
  } catch {
    return [];
  }
}

function sanitizeStroke(value: unknown): WhiteboardStroke | null {
  const row = value as Partial<WhiteboardStroke> | null;
  if (!row || !Array.isArray(row.points) || row.points.length < 2 || row.points.length > 500) return null;
  const colors = ["#8b5cf6", "#ef4444", "#22c55e", "#2563eb", "#111827"];
  const points = row.points.map((point) => ({ x: Number(point.x), y: Number(point.y) })).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1);
  if (points.length < 2) return null;
  return { id: safeId(row.id) || crypto.randomUUID(), color: colors.includes(row.color ?? "") ? row.color! : colors[0], width: Math.min(12, Math.max(1, Number(row.width) || 3)), points };
}
