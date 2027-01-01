"use client";

import { FormEvent, PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent, ReactNode, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from "@google/genai";
import VaartaXBrand from "./vaartax-brand";
import { LIVE_TRANSLATION_LANGUAGES, LIVE_TRANSLATION_MODEL, type LiveTranslationLanguageCode } from "@/lib/live-translation";
import {
  ArrowLeft, Bot, CalendarDays, Camera, CameraOff, CheckSquare2, Copy,
  Gavel, LoaderCircle, Mic, MicOff, PhoneOff, Plus, Radio, Send, ShieldCheck, Sparkles,
  UserRound, Users, Video, Volume2, Circle, Square, MonitorUp,
  MessageCircle, PenLine, Trash2, X,
  SlidersHorizontal, UserCog, Languages, PanelRightClose, PanelRightOpen,
  Search, BarChart3, Sun, Moon, Hand, Coffee, Gamepad2, LogOut,
  WifiOff, RefreshCw, ZoomIn, ZoomOut, Maximize2, Award, Check, Clock3, Home, ArrowRight,
} from "lucide-react";

type Meeting = { id: string; title: string; roomCode: string; status: string; scheduledAt: string | null; startedAt: string | null; endedAt: string | null };
type Participant = {
  id: string;
  displayName: string;
  joinedAt: string;
  translationConsent: boolean;
  micOn: boolean;
  cameraOn: boolean;
  handRaised: boolean;
  away: boolean;
  isHost: boolean;
  isOutcomeManager: boolean;
  admissionStatus?: "pending" | "admitted";
};
type Segment = { id: string; participantId: string; speakerName: string; content: string; createdAt: string };
type RoomTask = { id: string; title: string; assignee: string; assigneeEmail: string | null; deadline: string | null; status: string; emailStatus: string; createdByName: string; createdAt: string };
type RoomDecision = { id: string; title: string; decisionOwner: string; createdByName: string; sourceTimestamp?: string | null; createdAt: string };
type Signal = { id: string; fromParticipantId: string; toParticipantId: string; signalType: "offer" | "answer" | "candidate" | "host_mute" | "host_camera_off" | "host_unmute_request" | "host_camera_on_request" | "host_removed" | "screen_share_started" | "screen_share_stopped"; payload: string; createdAt: string };
type LiveMessage = { id: string; participantId: string; senderName: string; content: string; createdAt: string };
type EntryMediaSetting = "participant" | "off" | "request_on";
type EntryPolicy = { microphone: EntryMediaSetting; camera: EntryMediaSetting };
type WhiteboardStroke = { id: string; color: string; width: number; points: Array<{ x: number; y: number }> };
type RoomData = { meeting: Meeting; participants: Participant[]; waitingParticipants: Participant[]; admissionStatus: "pending" | "admitted" | "removed" | null; entryPolicy: EntryPolicy; transcript: Segment[]; tasks: RoomTask[]; decisions: RoomDecision[]; signals: Signal[]; liveChat: LiveMessage[]; whiteboard: { active: boolean; strokes: WhiteboardStroke[]; updatedByName: string | null }; canUseAi: boolean; canHost: boolean; outcomeManagerId: string | null; outcomeManagerRequired: boolean; canManageOutcomes: boolean; viewer: { displayName: string; email: string } | null; serverTime: string };
type Tab = "transcript" | "tasks" | "decisions" | "chat" | "ai";
type SpeechResultEvent = { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> };
type SpeechErrorEvent = { error: string };
type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((event: SpeechResultEvent) => void) | null; onend: (() => void) | null; onerror: ((event: SpeechErrorEvent) => void) | null;
  start(): void; stop(): void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type TranslationStatus = "idle" | "connecting" | "live" | "needs-key" | "error";
const POLL_PREFIX = "__VTX_POLL__";
const POLL_VOTE_PREFIX = "__VTX_POLL_VOTE__";
type PollMessage = { message: LiveMessage; data: { id: string; question: string; options: string[] } };
type PollVote = { pollId: string; option: number; participantId: string };

// Explicit mic constraints instead of a bare `audio: true`. This matters
// most for built-in laptop mics (no headset): echoCancellation stops your
// own speaker output from feeding back in, noiseSuppression cuts room/fan
// noise, and autoGainControl boosts a quiet, far-from-the-mic voice up to
// a usable level — headset mics are close-range and already clean, so this
// mainly helps the no-headphone case the user is asking about.
const micAudioConstraints: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
};

const rtcConfig: RTCConfiguration = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

// The current live transcript UI is English-first. A stable en-IN locale is
// considerably more reliable for Indian English than silently rotating the
// recognizer through unrelated languages after ordinary pauses.
const DEFAULT_SPEECH_LANGUAGE = "en-IN";

async function safeJson<T>(response: Response): Promise<T> {
  const raw = await response.text();
  if (!raw) {
    throw new Error(
      response.ok
        ? "The server returned an empty response. This usually means the Cloudflare Worker restarted or hit its time limit — please try again in a moment."
        : `Server error (${response.status}). The Worker returned no details — check your Cloudflare Worker logs (wrangler tail) for the real cause.`,
    );
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (response.status === 413) throw new Error("This recording was too large for a single upload. VaartaX now saves live recordings in smaller parts; refresh the page before recording again.");
    throw new Error(`Server returned an unexpected response (${response.status}). Check Cloudflare Worker logs for the underlying error.`);
  }
}

export default function MeetingRoom({ token, signedInViewer }: { token: string; signedInViewer: { displayName: string; email: string } | null }) {
  const [room, setRoom] = useState<RoomData | null>(null);
  const [displayName, setDisplayName] = useState(signedInViewer?.displayName ?? "");
  const [joined, setJoined] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "chat" ? "chat" : "transcript");
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [transcriptSearch, setTranscriptSearch] = useState("");
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [remoteScreenStreams, setRemoteScreenStreams] = useState<Record<string, MediaStream>>({});
  const [pinnedTile, setPinnedTile] = useState<string | null>(null);
  const [waitingForAdmission, setWaitingForAdmission] = useState(false);
  const [notice, setNotice] = useState("");
  const [currentParticipantId, setCurrentParticipantId] = useState("");
  const [aiAutomation, setAiAutomation] = useState<"idle" | "analyzing" | "active" | "needs-key">("idle");
  const [now, setNow] = useState(0);
  const [recording, setRecording] = useState(false);
  const [recordingSaving, setRecordingSaving] = useState(false);
  const [recordingUploadProgress, setRecordingUploadProgress] = useState(0);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [screenSharing, setScreenSharing] = useState(false);
  const [chatMessage, setChatMessage] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("recordingRequest") === "1" ? "Hi, could the host please share the recording of this meeting?" : "");
  const [hostControlsOpen, setHostControlsOpen] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [mediaRequest, setMediaRequest] = useState<"mic" | "camera" | null>(null);
  const [joining, setJoining] = useState(false);
  const [endDialogOpen, setEndDialogOpen] = useState(false);
  const [activeSpeakerId, setActiveSpeakerId] = useState<string | null>(null);
  const [connectionIssue, setConnectionIssue] = useState<string | null>(() => typeof navigator !== "undefined" && !navigator.onLine ? "Your device is offline." : null);
  const [retryingConnection, setRetryingConnection] = useState(false);
  const [entryPolicy, setEntryPolicy] = useState<EntryPolicy>({ microphone: "participant", camera: "participant" });
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    if (typeof window === "undefined") return "dark";
    const saved = window.localStorage.getItem("vaartax-theme");
    return saved === "light" || saved === "dark" ? saved : window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  });
  const [translationOpen, setTranslationOpen] = useState(false);
  const [translationEnabled, setTranslationEnabled] = useState(false);
  const [translationStatus, setTranslationStatus] = useState<TranslationStatus>("idle");
  const [targetLanguage, setTargetLanguage] = useState<LiveTranslationLanguageCode>("en");
  const [translationInputText, setTranslationInputText] = useState("");
  const [translationOutputText, setTranslationOutputText] = useState("");
  const [livePanelOpen, setLivePanelOpen] = useState(true);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordingSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem("vaartax-theme", next);
  };

  const participantId = useRef("");
  const participantSecret = useRef("");
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const localScreenVideo = useRef<HTMLVideoElement | null>(null);
  const localStream = useRef<MediaStream | null>(null);
  const peers = useRef(new Map<string, RTCPeerConnection>());
  const departureSent = useRef(false);

  // Single source of truth for releasing the mic/camera. Stopping tracks
  // alone isn't always enough to clear the browser's recording indicator —
  // detaching every <video> element's srcObject and stopping any track
  // still referenced by a peer connection sender closes every remaining
  // handle to the physical device.
  const stopAllLocalMedia = () => {
    localStream.current?.getTracks().forEach((track) => track.stop());
    localStream.current = null;
    if (localVideo.current) localVideo.current.srcObject = null;
    if (localScreenVideo.current) localScreenVideo.current.srcObject = null;
    peers.current.forEach((peer) => { peer.getSenders().forEach((sender) => sender.track?.stop()); });
  };
  const offerSent = useRef(new Set<string>());
  const candidateQueue = useRef(new Map<string, RTCIceCandidateInit[]>());
  const processedSignals = useRef(new Set<string>());
  const signalSince = useRef("1970-01-01T00:00:00.000Z");
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  // Web Speech Recognition may own a separate microphone capture from the
  // WebRTC track. Keep a synchronous privacy gate so muting disables both
  // paths before React state or a network update has time to settle.
  const micOnRef = useRef(true);
  const cameraOnRef = useRef(true);
  const elapsedStart = useRef(0);
  const autoScheduledCount = useRef(0);
  const autoProcessedCount = useRef(0);
  const aiCooldownUntil = useRef(0);
  const autoTimer = useRef<number | null>(null);
  const autoRunning = useRef(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const recordingChunks = useRef<Blob[]>([]);
  const recordingStopResolve = useRef<(() => void) | null>(null);
  const screenTrack = useRef<MediaStreamTrack | null>(null);
  const screenStream = useRef<MediaStream | null>(null);
  const screenSenders = useRef(new Map<string, RTCRtpSender>());
  const remoteScreenIds = useRef(new Map<string, string>());
  const remoteMediaTracks = useRef(new Map<string, Map<string, MediaStreamTrack>>());
  const connectingSoundTimer = useRef<number | null>(null);
  const connectingStartedAt = useRef(0);
  const failedRoomPolls = useRef(0);
  const automaticAway = useRef(false);
  const endedSoundPlayed = useRef(false);
  const translationSession = useRef<Session | null>(null);
  const translationGeneration = useRef(0);
  const translationInputContext = useRef<AudioContext | null>(null);
  const translationProcessor = useRef<ScriptProcessorNode | null>(null);
  const translationSilentGain = useRef<GainNode | null>(null);
  const translationInputSources = useRef<MediaStreamAudioSourceNode[]>([]);
  const translationPcmBuffer = useRef<number[]>([]);
  const translationOutputContext = useRef<AudioContext | null>(null);
  const translationPlaybackTime = useRef(0);
  const translationPlaybackSources = useRef(new Set<AudioBufferSourceNode>());

  const endpoint = `/api/rooms/${encodeURIComponent(token)}`;

  useEffect(() => {
    const offline = () => setConnectionIssue("Your internet connection was lost. VaartaX will reconnect automatically when it returns.");
    const online = () => setConnectionIssue(null);
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => { window.removeEventListener("offline", offline); window.removeEventListener("online", online); };
  }, []);

  useEffect(() => {
    const notifyDeparture = () => {
      if (!joined || !participantId.current || departureSent.current) return;
      departureSent.current = true;
      const payload = JSON.stringify({
        action: "leave",
        participantId: participantId.current,
        participantSecret: participantSecret.current,
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(endpoint, new Blob([payload], { type: "application/json" }));
      } else {
        void fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: payload, keepalive: true });
      }
    };
    window.addEventListener("pagehide", notifyDeparture);
    window.addEventListener("beforeunload", notifyDeparture);
    return () => {
      window.removeEventListener("pagehide", notifyDeparture);
      window.removeEventListener("beforeunload", notifyDeparture);
    };
  }, [endpoint, joined]);

  const playTone = async (frequencies: number[], duration = 0.42) => {
    const AudioContextClass = window.AudioContext;
    if (!AudioContextClass) return;
    // The connecting tone is speaker output only. Never disable the outgoing
    // microphone track while playing it; doing so can race with the user's
    // pre-join mute choice and leave the room in a false muted state.
    const context = new AudioContextClass({ latencyHint: "interactive" });
    try {
      if (context.state === "suspended") await context.resume();
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
      gain.connect(context.destination);
      frequencies.forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        oscillator.start(context.currentTime + index * 0.11);
        oscillator.stop(context.currentTime + duration);
      });
      await new Promise((resolve) => window.setTimeout(resolve, duration * 1000 + 40));
    } catch { /* Audio feedback is optional when a browser blocks playback. */ }
    finally {
      await context.close().catch(() => undefined);
    }
  };

  const startConnectingSound = () => {
    if (connectingSoundTimer.current) window.clearInterval(connectingSoundTimer.current);
    connectingStartedAt.current = performance.now();
    void playTone([392, 494, 587, 659], 0.92);
    connectingSoundTimer.current = window.setInterval(() => void playTone([392, 494, 587, 659], 0.92), 1450);
  };

  const stopConnectingSound = () => {
    if (connectingSoundTimer.current) window.clearInterval(connectingSoundTimer.current);
    connectingSoundTimer.current = null;
  };

  const playMeetingEndedSound = async () => {
    if (endedSoundPlayed.current) return;
    endedSoundPlayed.current = true;
    stopConnectingSound();
    await playTone([523, 392, 262], 0.5);
  };

  const stopTranslationPlayback = () => {
    translationPlaybackSources.current.forEach((source) => { try { source.stop(); } catch { /* already stopped */ } });
    translationPlaybackSources.current.clear();
    translationPlaybackTime.current = translationOutputContext.current?.currentTime ?? 0;
  };

  const playTranslatedAudio = (base64: string) => {
  const context = translationOutputContext.current;
  if (!context || !base64) return;

  if (context.state === "suspended") void context.resume();

  // Never let old translated audio build up. Keep this tight — anything
  // more than ~0.4s behind is already perceptible as lag and erodes trust
  // in "live" translation, so trim aggressively rather than letting a
  // backlog grow.
  if (translationPlaybackTime.current - context.currentTime > 0.45) {
    stopTranslationPlayback();
  }

  const bytes = base64ToBytes(base64);
  if (bytes.byteLength < 2) return;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frameCount = Math.floor(bytes.byteLength / 2);
  const audioBuffer = context.createBuffer(1, frameCount, 24_000);
  const channel = audioBuffer.getChannelData(0);

  for (let index = 0; index < frameCount; index += 1) {
    channel[index] = view.getInt16(index * 2, true) / 32768;
  }

  const source = context.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(context.destination);

  const startsAt = Math.max(
    context.currentTime + 0.02,
    translationPlaybackTime.current,
  );

  translationPlaybackTime.current = startsAt + audioBuffer.duration;
  translationPlaybackSources.current.add(source);
  source.onended = () => translationPlaybackSources.current.delete(source);
  source.start(startsAt);
};
  const handleLiveTranslationMessage = (message: LiveServerMessage) => {
    const content = message.serverContent;
    if (!content) return;
    if (content.interrupted) stopTranslationPlayback();
    if (content.inputTranscription?.text) setTranslationInputText(content.inputTranscription.text.trim());
    if (content.outputTranscription?.text) setTranslationOutputText(content.outputTranscription.text.trim());
    for (const part of content.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) playTranslatedAudio(part.inlineData.data);
    }
  };

  const releaseTranslationResources = () => {
    try { translationSession.current?.sendRealtimeInput({ audioStreamEnd: true }); } catch { /* session already closed */ }
    try { translationSession.current?.close(); } catch { /* session already closed */ }
    translationSession.current = null;
    translationInputSources.current.forEach((source) => source.disconnect());
    translationInputSources.current = [];
    if (translationProcessor.current) translationProcessor.current.onaudioprocess = null;
    translationProcessor.current?.disconnect();
    translationSilentGain.current?.disconnect();
    translationProcessor.current = null;
    translationSilentGain.current = null;
    translationPcmBuffer.current = [];
    void translationInputContext.current?.close();
    translationInputContext.current = null;
    stopTranslationPlayback();
    void translationOutputContext.current?.close();
    translationOutputContext.current = null;
  };

  const sendTranslationSamples = (samples: Float32Array) => {
    const session = translationSession.current;
    if (!session) return;
    const pending = translationPcmBuffer.current;
    for (const sample of samples) pending.push(sample);
    while (pending.length >= 800) {
      const chunk = pending.splice(0, 800);
      try {
        session.sendRealtimeInput({ audio: { data: pcm16ToBase64(chunk), mimeType: "audio/pcm;rate=16000" } });
      } catch {
        setTranslationStatus("error");
      }
    }
  };

  const attachTranslationSources = () => {
    const context = translationInputContext.current;
    if (!context || !translationSession.current) return;
    translationInputSources.current.forEach((source) => source.disconnect());
    translationInputSources.current = [];
    if (!translationProcessor.current) {
      const processor = context.createScriptProcessor(2048, 1, 1);
      const silentGain = context.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain).connect(context.destination);
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        sendTranslationSamples(downsampleAudio(input, context.sampleRate, 16_000));
      };
      translationProcessor.current = processor;
      translationSilentGain.current = silentGain;
    }
    for (const stream of Object.values(remoteStreams)) {
      if (!stream.getAudioTracks().length) continue;
      const source = context.createMediaStreamSource(stream);
      source.connect(translationProcessor.current);
      translationInputSources.current.push(source);
    }
  };

  const stopLiveTranslation = () => {
    translationGeneration.current += 1;
    releaseTranslationResources();
    setTranslationEnabled(false);
    setTranslationStatus("idle");
    setTranslationInputText("");
    setTranslationOutputText("");
    setNotice("Live voice translation stopped. Original meeting audio restored.");
  };

  const startLiveTranslation = async (language: LiveTranslationLanguageCode = targetLanguage) => {
    const generation = translationGeneration.current + 1;
    translationGeneration.current = generation;
    releaseTranslationResources();
    setTranslationEnabled(true);
    setTranslationStatus("connecting");
    setTranslationInputText("");
    setTranslationOutputText("");
    translationInputContext.current = new AudioContext({ latencyHint: "interactive" });
    translationOutputContext.current = new AudioContext({ latencyHint: "interactive" });
    void translationInputContext.current.resume();
    void translationOutputContext.current.resume();
    try {
      const response = await fetch(`${endpoint}/translation-token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ participantId: participantId.current, participantSecret: participantSecret.current, targetLanguage: language }),
      });
      const body = await safeJson<{ token?: string; model?: string; code?: string; error?: string }>(response);
      if (!response.ok || !body.token) {
        if (body.code === "AI_NOT_CONFIGURED") {
          releaseTranslationResources();
          setTranslationEnabled(false);
          setTranslationStatus("needs-key");
          setNotice(body.error ?? "Live translation needs the Gemini API key");
          return;
        }
        throw new Error(body.error ?? "Live translation could not start");
      }
      const ai = new GoogleGenAI({ apiKey: body.token, httpOptions: { apiVersion: "v1alpha" } });
      const session = await ai.live.connect({
        model: body.model ?? LIVE_TRANSLATION_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: { targetLanguageCode: language, echoTargetLanguage: false },
        },
        callbacks: {
          onopen: () => { if (translationGeneration.current === generation) setTranslationStatus("live"); },
          onmessage: (message) => { if (translationGeneration.current === generation) handleLiveTranslationMessage(message); },
          onerror: () => {
            if (translationGeneration.current === generation) {
              setTranslationStatus("error");
              setTranslationEnabled(false);
              setNotice("Live translation lost its connection. Original audio remains available for speakers who did not opt in.");
            }
          },
          onclose: () => { if (translationGeneration.current === generation) { setTranslationEnabled(false); setTranslationStatus((current) => current === "needs-key" ? current : "error"); } },
        },
      });
      if (translationGeneration.current !== generation) { session.close(); return; }
      translationSession.current = session;
      attachTranslationSources();
      setTranslationStatus("live");
      setNotice(`Live translation is listening in ${languageName(language)}.`);
    } catch (cause) {
      if (translationGeneration.current !== generation) return;
      releaseTranslationResources();
      setTranslationEnabled(false);
      setTranslationStatus("error");
      setNotice(cause instanceof Error ? cause.message : "Live translation could not start");
    }
  };

  useEffect(() => {
    return () => {
      // Final safety net: whenever this component stops being mounted for
      // ANY reason — leaving, the meeting ending, or a client-side route
      // change away from the room — release the camera/mic hardware.
      // Relying only on the explicit leave/hangup handlers left a gap
      // where a getUserMedia stream could survive navigation (e.g.
      // clicking "Back to VaartaX" from the ended screen) until a full
      // page reload, leaving the browser's recording indicator stuck on.
      localStream.current?.getTracks().forEach((track) => track.stop());
      recognition.current?.stop();
      recorder.current?.stop();
      peers.current.forEach((peer) => peer.close());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const deviceCheckStarted = useRef(false);
  useEffect(() => {
    if (joined || deviceCheckStarted.current) return;
    deviceCheckStarted.current = true;
    void startMedia();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined]);

  const fetchRoom = async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    const body = await safeJson<RoomData & { error?: string }>(response);
    if (!response.ok) throw new Error(body.error ?? "Meeting room unavailable");
    failedRoomPolls.current = 0;
    setConnectionIssue(null);
    setRoom(body);
    setNow(Date.parse(body.serverTime));
    if (!displayName && body.viewer?.displayName) setDisplayName(body.viewer.displayName);
    return body;
  };

  useEffect(() => {
    const peerMap = peers.current;
    const playbackSources = translationPlaybackSources.current;
    const id = window.setTimeout(() => {
      fetchRoom().catch((cause) => {
        const message = cause instanceof Error ? cause.message : "Meeting room unavailable";
        setError(message);
        if (!navigator.onLine || cause instanceof TypeError || /server|network|fetch|empty response|unavailable/i.test(message)) setConnectionIssue(navigator.onLine ? "VaartaX could not reach the meeting service." : "Your device is offline.");
      }).finally(() => setLoading(false));
    }, 0);
    return () => {
      window.clearTimeout(id);
      if (autoTimer.current) window.clearTimeout(autoTimer.current);
      recognition.current?.stop();
      recorder.current?.stop();
      screenStream.current?.getTracks().forEach((track) => track.stop());
      screenTrack.current = null;
      screenStream.current = null;
      if (connectingSoundTimer.current) window.clearInterval(connectingSoundTimer.current);
      translationGeneration.current += 1;
      translationSession.current?.close();
      translationInputSources.current.forEach((source) => source.disconnect());
      translationProcessor.current?.disconnect();
      translationSilentGain.current?.disconnect();
      void translationInputContext.current?.close();
      playbackSources.forEach((source) => { try { source.stop(); } catch { /* already stopped */ } });
      void translationOutputContext.current?.close();
      localStream.current?.getTracks().forEach((track) => track.stop());
      peerMap.forEach((peer) => peer.close());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!room?.meeting.scheduledAt || room.meeting.status !== "scheduled") return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [room?.meeting.scheduledAt, room?.meeting.status]);

  const post = async <T,>(payload: Record<string, unknown>): Promise<T> => {
    const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload, participantSecret: participantSecret.current || undefined }) });
    const body = await safeJson<T & { error?: string }>(response);
    if (!response.ok) throw new Error(body.error ?? "Room action failed");
    return body;
  };

  // Teams-style automatic presence. Switching tabs/windows marks a
  // participant away after a short grace period; prolonged inactivity does
  // the same. Returning or interacting restores availability immediately.
  useEffect(() => {
    if (!joined || !participantId.current) return;
    let awayTimer: number | null = null;
    let lastActivityAt = Date.now();
    let lastPointerUpdate = 0;
    const publish = (away: boolean) => {
      if (automaticAway.current === away) return;
      automaticAway.current = away;
      setRoom((current) => current ? { ...current, participants: current.participants.map((person) => person.id === participantId.current ? { ...person, away } : person) } : current);
      void post({ action: "set_away", participantId: participantId.current, away }).catch(() => undefined);
    };
    const cancelAwayTimer = () => { if (awayTimer) window.clearTimeout(awayTimer); awayTimer = null; };
    const scheduleAway = (delay = 15_000) => {
      cancelAwayTimer();
      awayTimer = window.setTimeout(() => publish(true), delay);
    };
    const active = () => {
      lastActivityAt = Date.now();
      if (!document.hidden && document.hasFocus()) { cancelAwayTimer(); publish(false); }
    };
    const pointerActivity = () => {
      const nowTime = Date.now();
      if (nowTime - lastPointerUpdate < 1500) return;
      lastPointerUpdate = nowTime; active();
    };
    const visibility = () => document.hidden ? scheduleAway(15_000) : active();
    const blur = () => scheduleAway(30_000);
    const idleCheck = window.setInterval(() => { if (!document.hidden && Date.now() - lastActivityAt >= 5 * 60_000) publish(true); }, 15_000);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", active);
    window.addEventListener("keydown", active);
    window.addEventListener("pointerdown", active);
    window.addEventListener("pointermove", pointerActivity);
    active();
    return () => {
      cancelAwayTimer(); window.clearInterval(idleCheck);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", blur); window.removeEventListener("focus", active);
      window.removeEventListener("keydown", active); window.removeEventListener("pointerdown", active); window.removeEventListener("pointermove", pointerActivity);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined]);

  const sendSignal = (toParticipantId: string, signalType: Signal["signalType"], value: unknown) => {
    void post({ action: "signal", participantId: participantId.current, toParticipantId, signalType, payload: JSON.stringify(value) }).catch(() => undefined);
  };

  const removeRemoteScreen = (peerId: string) => {
    remoteScreenIds.current.delete(peerId);
    setRemoteScreenStreams((current) => {
      if (!current[peerId]) return current;
      const next = { ...current };
      delete next[peerId];
      return next;
    });
    setPinnedTile((current) => current === `screen-${peerId}` ? null : current);
  };

  const refreshRemoteCameraStream = (peerId: string) => {
    const screenTrackId = remoteScreenIds.current.get(peerId);
    const tracks = Array.from(remoteMediaTracks.current.get(peerId)?.values() ?? []).filter(
      (track) => track.readyState !== "ended" && track.id !== screenTrackId,
    );
    setRemoteStreams((current) => {
      if (!tracks.length) {
        if (!current[peerId]) return current;
        const next = { ...current };
        delete next[peerId];
        return next;
      }
      return { ...current, [peerId]: new MediaStream(tracks) };
    });
  };

  const showRemoteScreen = (peerId: string, track: MediaStreamTrack) => {
    if (track.kind !== "video" || track.readyState === "ended") return;
    setRemoteScreenStreams((current) => ({ ...current, [peerId]: new MediaStream([track]) }));
    setPinnedTile(`screen-${peerId}`);
  };

  const ensurePeer = (peerId: string) => {
    const existing = peers.current.get(peerId);
    if (existing) return existing;
    const peer = new RTCPeerConnection(rtcConfig);
    localStream.current?.getTracks().forEach((track) => peer.addTrack(track, localStream.current!));
    if (screenTrack.current && screenStream.current) {
      const sender = peer.addTrack(screenTrack.current, screenStream.current);
      screenSenders.current.set(peerId, sender);
      sendSignal(peerId, "screen_share_started", { trackId: screenTrack.current.id });
    }
    peer.onicecandidate = (event) => { if (event.candidate) sendSignal(peerId, "candidate", event.candidate.toJSON()); };
    peer.ontrack = (event) => {
      const track = event.track;
      let tracks = remoteMediaTracks.current.get(peerId);
      if (!tracks) {
        tracks = new Map();
        remoteMediaTracks.current.set(peerId, tracks);
      }
      tracks.set(track.id, track);

      if (remoteScreenIds.current.get(peerId) === track.id) showRemoteScreen(peerId, track);
      refreshRemoteCameraStream(peerId);

      track.onended = () => {
        remoteMediaTracks.current.get(peerId)?.delete(track.id);
        if (remoteScreenIds.current.get(peerId) === track.id) removeRemoteScreen(peerId);
        refreshRemoteCameraStream(peerId);
      };
    };
    peer.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(peer.connectionState)) {
        remoteMediaTracks.current.delete(peerId);
        removeRemoteScreen(peerId);
        setRemoteStreams((current) => { const next = { ...current }; delete next[peerId]; return next; });
      }
    };
    peers.current.set(peerId, peer);
    return peer;
  };

  const flushCandidates = async (peerId: string, peer: RTCPeerConnection) => {
    const queued = candidateQueue.current.get(peerId) ?? [];
    for (const candidate of queued) await peer.addIceCandidate(candidate).catch(() => undefined);
    candidateQueue.current.delete(peerId);
  };

  const handleSignal = async (signal: Signal) => {
    if (processedSignals.current.has(signal.id)) return;
    processedSignals.current.add(signal.id);
    if (signal.signalType === "host_mute") {
      micOnRef.current = false;
      localStream.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
      recognition.current?.stop();
      setListening(false);
      setInterim("");
      setMicOn(false); setNotice("The host muted your microphone.");
      void post({ action: "media_state", participantId: participantId.current, micOn: false, cameraOn });
      return;
    }
    if (signal.signalType === "host_camera_off") {
      localStream.current?.getVideoTracks().forEach((track) => { track.enabled = false; });
      setCameraOn(false); setNotice("The host switched off your camera.");
      void post({ action: "media_state", participantId: participantId.current, micOn, cameraOn: false });
      return;
    }
    if (signal.signalType === "host_unmute_request") {
      setMediaRequest("mic"); setNotice("The host asked you to unmute. You remain in control of your microphone.");
      return;
    }
    if (signal.signalType === "host_camera_on_request") {
      setMediaRequest("camera"); setNotice("The host asked you to switch on your camera. You remain in control of camera access.");
      return;
    }
    if (signal.signalType === "host_removed") {
      await stopScreenShare(false);
      stopLiveTranslation();
      recognition.current?.stop();
      recorder.current?.stop();
      stopAllLocalMedia();
      peers.current.forEach((peer) => peer.close());
      peers.current.clear();
      setNotice("The host removed you from this meeting.");
      window.setTimeout(() => window.location.replace("/"), 500);
      return;
    }
        if (signal.signalType === "screen_share_started") {
          const data = JSON.parse(signal.payload) as { trackId?: string };
          if (data.trackId) {
            remoteScreenIds.current.set(signal.fromParticipantId, data.trackId);
            const track = remoteMediaTracks.current.get(signal.fromParticipantId)?.get(data.trackId);
            if (track) showRemoteScreen(signal.fromParticipantId, track);
            refreshRemoteCameraStream(signal.fromParticipantId);
          }
          return;
        }
        if (signal.signalType === "screen_share_stopped") {
          removeRemoteScreen(signal.fromParticipantId);
          refreshRemoteCameraStream(signal.fromParticipantId);
          return;
        }
    const peer = ensurePeer(signal.fromParticipantId);
    const payload = JSON.parse(signal.payload) as RTCSessionDescriptionInit | RTCIceCandidateInit;
    if (signal.signalType === "offer") {
      await peer.setRemoteDescription(payload as RTCSessionDescriptionInit);
      await flushCandidates(signal.fromParticipantId, peer);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      sendSignal(signal.fromParticipantId, "answer", answer);
    } else if (signal.signalType === "answer") {
      if (peer.signalingState === "have-local-offer") await peer.setRemoteDescription(payload as RTCSessionDescriptionInit);
      await flushCandidates(signal.fromParticipantId, peer);
    } else if (peer.remoteDescription) {
      await peer.addIceCandidate(payload as RTCIceCandidateInit).catch(() => undefined);
    } else {
      const queued = candidateQueue.current.get(signal.fromParticipantId) ?? [];
      queued.push(payload as RTCIceCandidateInit);
      candidateQueue.current.set(signal.fromParticipantId, queued);
    }
  };

  const offerTo = async (peerId: string, force = false) => {
    if (!force && offerSent.current.has(peerId)) return;
    offerSent.current.add(peerId);
    const peer = ensurePeer(peerId);
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    sendSignal(peerId, "offer", offer);
  };

  const runAiAutomation = async () => {
    if (Date.now() < aiCooldownUntil.current) {
      autoTimer.current = window.setTimeout(() => void runAiAutomation(), aiCooldownUntil.current - Date.now() + 100);
      return;
    }
    if (autoRunning.current) {
      autoTimer.current = window.setTimeout(() => void runAiAutomation(), 900);
      return;
    }
    const targetCount = autoScheduledCount.current;
    autoRunning.current = true;
    setAiAutomation("analyzing");
    try {
      const response = await fetch(`${endpoint}/auto-extract`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ extractionMode: "semantic_commitments", inferWithoutKeyword: true, rewriteAsAction: true }),
      });
      const body = await safeJson<{ createdTasks?: RoomTask[]; createdDecisions?: RoomDecision[]; processedCount?: number; error?: string; code?: string }>(response);
      if (!response.ok) {
        if (body.code === "AI_NOT_CONFIGURED") {
          setAiAutomation("needs-key");
          setNotice("AI task and decision extraction is not configured. Check the Cloudflare Workers AI binding.");
          return;
        }
        if (body.code === "AI_RATE_LIMITED") {
          // Back off briefly when the self-hosted gateway is at capacity.
          aiCooldownUntil.current = Date.now() + 45_000;
          setAiAutomation("idle");
          setNotice("Cloudflare Workers AI is busy; task and decision detection will retry automatically in about a minute.");
          return;
        }
        throw new Error(body.error ?? "AI automation failed");
      }
      autoProcessedCount.current = Math.max(autoProcessedCount.current, body.processedCount ?? targetCount);
      const newTasks = body.createdTasks ?? [];
      const newDecisions = body.createdDecisions ?? [];
      setRoom((current) => current ? {
        ...current,
        tasks: mergeById(current.tasks, newTasks),
        decisions: mergeById(current.decisions, newDecisions),
      } : current);
      setAiAutomation("active");
      if (newTasks.length || newDecisions.length) {
        const emailed = newTasks.filter((task) => task.emailStatus === "sent").length;
        setNotice(`AI captured ${newTasks.length} task${newTasks.length === 1 ? "" : "s"} and ${newDecisions.length} decision${newDecisions.length === 1 ? "" : "s"}${emailed ? `; ${emailed} task email${emailed === 1 ? "" : "s"} sent` : ""}.`);
      }
    } catch (cause) {
      // Keep the transcript batch pending. The polling loop will retry it;
      // only a successful server response may advance autoProcessedCount.
      aiCooldownUntil.current = Date.now() + 8_000;
      setAiAutomation("idle");
      setNotice(cause instanceof Error ? `Outcome extraction failed; retrying: ${cause.message}` : "Outcome extraction failed; retrying automatically.");
    } finally {
      autoRunning.current = false;
      if (autoScheduledCount.current > autoProcessedCount.current) {
        autoTimer.current = window.setTimeout(() => void runAiAutomation(), 900);
      }
    }
  };

  const scheduleAiAutomation = (nextRoom: RoomData) => {
    const segmentCount = nextRoom.transcript.length;
    if (!nextRoom.canHost || !nextRoom.canUseAi || segmentCount === 0) return;
    if (segmentCount <= autoScheduledCount.current && segmentCount <= autoProcessedCount.current) return;
    autoScheduledCount.current = Math.max(autoScheduledCount.current, segmentCount);
    if (autoTimer.current) window.clearTimeout(autoTimer.current);
    // Batch nearby lines so normal speech does not create simultaneous,
    // Avoid overlapping Cloudflare Workers AI extraction requests.
    autoTimer.current = window.setTimeout(() => void runAiAutomation(), 2_500);
  };

  useEffect(() => {
    if (!joined) return;
    let cancelled = false;
    let tick = 0;
    const poll = async () => {
      try {
        const url = `${endpoint}?participantId=${encodeURIComponent(participantId.current)}&participantSecret=${encodeURIComponent(participantSecret.current)}&signalSince=${encodeURIComponent(signalSince.current)}`;
        const response = await fetch(url, { cache: "no-store" });
        const body = await safeJson<RoomData>(response);
        if (!response.ok || cancelled) return;
        failedRoomPolls.current = 0;
        setConnectionIssue(null);
        for (const signal of body.signals) await handleSignal(signal);
        if (body.signals.length) signalSince.current = body.signals[body.signals.length - 1].createdAt;
        if (body.admissionStatus === "removed") {
          stopAllLocalMedia();
          peers.current.forEach((peer) => peer.close());
          peers.current.clear();
          setNotice("The host removed you from this meeting.");
          window.setTimeout(() => window.location.replace("/"), 500);
          return;
        }
        if (body.admissionStatus === "pending") { setRoom(body); setWaitingForAdmission(true); return; }
        if (waitingForAdmission && body.admissionStatus === "admitted") { setWaitingForAdmission(false); setNotice("The host admitted you to the meeting."); window.setTimeout(() => startListening(), 250); }
        if (body.meeting.status === "ended") {
          await stopScreenShare(false);
          recognition.current?.stop();
          localStream.current?.getTracks().forEach((track) => track.stop());
          peers.current.forEach((peer) => peer.close());
          peers.current.clear();
          setRemoteScreenStreams({});
          setPinnedTile(null);
          stopLiveTranslation();
          void playMeetingEndedSound();
          setRoom(body);
          setJoined(false);
          setNotice("");
          return;
        }
        setRoom(body);
        scheduleAiAutomation(body);
        for (const person of body.participants) {
          if (person.id !== participantId.current && participantId.current.localeCompare(person.id) < 0) await offerTo(person.id);
        }
        tick += 1;
        if (tick % 4 === 0) void post({ action: "heartbeat", participantId: participantId.current, displayName, micOn: micOnRef.current, cameraOn: cameraOnRef.current });
      } catch {
        failedRoomPolls.current += 1;
        if (failedRoomPolls.current >= 3) setConnectionIssue(navigator.onLine ? "The meeting service is temporarily unreachable. Your call will retry automatically." : "Your internet connection was lost.");
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 1600);
    return () => { cancelled = true; window.clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, micOn, cameraOn]);

  useEffect(() => {
    if (!joined || !localVideo.current || !localStream.current) return;
    localVideo.current.srcObject = localStream.current;
    void localVideo.current.play().catch(() => undefined);
  }, [joined, cameraOn, pinnedTile, screenSharing, remoteScreenStreams]);

  // Detect real speech energy from each live audio track. A manual pin still
  // wins; this signal only controls the automatic meeting stage.
  const audioPresenceKey = room?.participants.map((person) => `${person.id}:${Number(person.micOn)}:${Number(person.away)}`).join("|") ?? "";
  useEffect(() => {
    if (!joined || !room) return;
    const AudioContextClass = window.AudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass({ latencyHint: "interactive" });
    const meters: Array<{ id: string; analyser: AnalyserNode; data: Uint8Array<ArrayBuffer> }> = [];
    const attach = (id: string, stream: MediaStream | null) => {
      if (!stream?.getAudioTracks().some((track) => track.readyState === "live")) return;
      try {
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        meters.push({ id, analyser, data: new Uint8Array(analyser.fftSize) });
      } catch { /* A browser can reject a track while it is being replaced. */ }
    };
    attach(currentParticipantId, localStream.current);
    Object.entries(remoteStreams).forEach(([id, stream]) => attach(id, stream));
    let lastVoiceAt = 0;
    let lastSpeaker: string | null = null;
    const sample = () => {
      let loudest: { id: string; level: number } | null = null;
      for (const meter of meters) {
        const person = room.participants.find((candidate) => candidate.id === meter.id);
        if (!person?.micOn || person.away) continue;
        meter.analyser.getByteTimeDomainData(meter.data);
        let energy = 0;
        for (const value of meter.data) { const normalized = (value - 128) / 128; energy += normalized * normalized; }
        const level = Math.sqrt(energy / meter.data.length);
        if (!loudest || level > loudest.level) loudest = { id: meter.id, level };
      }
      if (loudest && loudest.level > 0.035) {
        lastSpeaker = loudest.id;
        lastVoiceAt = performance.now();
        setActiveSpeakerId(loudest.id);
      } else if (performance.now() - lastVoiceAt > 1500 && lastSpeaker) {
        lastSpeaker = null;
        setActiveSpeakerId(null);
      }
    };
    void context.resume().catch(() => undefined);
    const timer = window.setInterval(sample, 180);
    return () => { window.clearInterval(timer); void context.close().catch(() => undefined); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, currentParticipantId, remoteStreams, audioPresenceKey]);

  useEffect(() => {
    if (!screenSharing || !localScreenVideo.current || !screenStream.current) return;
    localScreenVideo.current.srcObject = screenStream.current;
    void localScreenVideo.current.play().catch(() => undefined);
  }, [screenSharing, pinnedTile]);

  const translationSourceKey = Object.entries(remoteStreams).map(([id, stream]) => `${id}:${stream.id}`).sort().join("|");
  useEffect(() => {
    if (translationEnabled && translationSession.current) attachTranslationSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translationEnabled, translationSourceKey]);

  const startMedia = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: micAudioConstraints });
      localStream.current = stream;
      if (localVideo.current) localVideo.current.srcObject = stream;
      for (const peer of peers.current.values()) {
        for (const track of stream.getTracks()) {
          const sender = peer.getSenders().find((candidate) => candidate.track?.kind === track.kind);
          if (sender) await sender.replaceTrack(track);
          else peer.addTrack(track, stream);
        }
      }
      const desiredMicOn = micOnRef.current;
      const desiredCameraOn = cameraOnRef.current;
      stream.getAudioTracks().forEach((track) => { track.enabled = desiredMicOn; });
      stream.getVideoTracks().forEach((track) => { track.enabled = desiredCameraOn; });
      setCameraOn(desiredCameraOn);
      setMicOn(desiredMicOn);
    } catch {
      micOnRef.current = false;
      cameraOnRef.current = false;
      setCameraOn(false); setMicOn(false); setNotice("Joined without camera or microphone. You can still use the live record.");
    }
  };

  const join = async (event: FormEvent) => {
    event.preventDefault();
    const name = displayName.trim();
    if (!name) return;
    setError(""); setJoining(true); endedSoundPlayed.current = false; startConnectingSound();
    try {
      const id = newParticipantId();
      participantId.current = id;
      participantSecret.current = newParticipantSecret();
      departureSent.current = false;
      setCurrentParticipantId(id);
      // The pre-join device-check screen already acquired the stream and
      // reflects the participant's chosen mic/camera state — don't
      // re-request it here, since that would silently reset both back on.
      if (!localStream.current) await startMedia();
      if (room?.canHost) await post({ action: "set_entry_policy", entryPolicy });
      const joinResult = await post<{ admissionStatus: "pending" | "admitted"; micOn: boolean; cameraOn: boolean; requestMicOn: boolean; requestCameraOn: boolean }>({ action: "join", participantId: id, displayName: name, translationConsent: false, micOn: localStream.current?.getAudioTracks().some((track) => track.enabled) ?? false, cameraOn: localStream.current?.getVideoTracks().some((track) => track.enabled) ?? false });
      localStream.current?.getAudioTracks().forEach((track) => { track.enabled = joinResult.micOn; });
      localStream.current?.getVideoTracks().forEach((track) => { track.enabled = joinResult.cameraOn; });
      setMicOn(joinResult.micOn);
      micOnRef.current = joinResult.micOn;
      setCameraOn(joinResult.cameraOn);
      if (joinResult.requestMicOn && !joinResult.micOn) setMediaRequest("mic");
      else if (joinResult.requestCameraOn && !joinResult.cameraOn) setMediaRequest("camera");
      setWaitingForAdmission(joinResult.admissionStatus === "pending");
      elapsedStart.current = Date.now();
      const remaining = Math.max(0, 3900 - (performance.now() - connectingStartedAt.current));
      if (remaining) await new Promise((resolve) => window.setTimeout(resolve, remaining));
      stopConnectingSound(); setJoined(true);
      if (joinResult.admissionStatus === "admitted") window.setTimeout(() => startListening(), 250);
    } catch (cause) { stopConnectingSound(); setError(cause instanceof Error ? cause.message : "Could not join meeting"); }
    finally { setJoining(false); }
  };

  const toggleCamera = async () => {
    const tracks = localStream.current?.getVideoTracks() ?? [];
    if (!tracks.length) { await startMedia(); return; }
    const next = !cameraOn;
    cameraOnRef.current = next;
    tracks.forEach((track) => { track.enabled = next; });
    setCameraOn(next);
    void post({ action: "media_state", participantId: participantId.current, micOn: micOnRef.current, cameraOn: next });
  };
  const toggleMic = async () => {
    const tracks = localStream.current?.getAudioTracks() ?? [];
    if (!tracks.length) { await startMedia(); return; }
    const next = !micOn;
    micOnRef.current = next;
    tracks.forEach((track) => { track.enabled = next; });
    if (!next) {
      recognition.current?.stop();
      setListening(false);
      setInterim("");
    }
    setMicOn(next);
    void post({ action: "media_state", participantId: participantId.current, micOn: next, cameraOn: cameraOnRef.current });
  };

  const acceptUnmuteRequest = async () => {
    let tracks = localStream.current?.getAudioTracks() ?? [];
    try {
      if (!tracks.length) {
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: micAudioConstraints, video: false });
        tracks = audioStream.getAudioTracks();
        if (!localStream.current) localStream.current = new MediaStream();
        tracks.forEach((track) => localStream.current!.addTrack(track));
        for (const peer of peers.current.values()) {
          const sender = peer.getSenders().find((candidate) => candidate.track?.kind === "audio");
          if (sender) await sender.replaceTrack(tracks[0]); else peer.addTrack(tracks[0], localStream.current);
        }
      } else tracks.forEach((track) => { track.enabled = true; });
      micOnRef.current = true;
      setMicOn(true); setMediaRequest(null); setNotice("Microphone unmuted with your permission.");
      void post({ action: "media_state", participantId: participantId.current, micOn: true, cameraOn });
    } catch { setNotice("Microphone permission was not granted. You remain muted."); }
  };

  const acceptCameraRequest = async () => {
    let tracks = localStream.current?.getVideoTracks() ?? [];
    try {
      if (!tracks.length) {
        const videoStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        tracks = videoStream.getVideoTracks();
        if (!localStream.current) localStream.current = new MediaStream();
        tracks.forEach((track) => localStream.current!.addTrack(track));
        for (const peer of peers.current.values()) {
          const screenSenderSet = new Set(screenSenders.current.values());
          const sender = peer.getSenders().find((candidate) => candidate.track?.kind === "video" && !screenSenderSet.has(candidate));
          if (sender) await sender.replaceTrack(tracks[0]); else peer.addTrack(tracks[0], localStream.current);
        }
      } else tracks.forEach((track) => { track.enabled = true; });
      if (localVideo.current && localStream.current) localVideo.current.srcObject = localStream.current;
      setCameraOn(true); setMediaRequest(null); setNotice("Camera switched on with your permission.");
      void post({ action: "media_state", participantId: participantId.current, micOn, cameraOn: true });
    } catch { setNotice("Camera permission was not granted. Your camera remains off."); }
  };
  const stopScreenShare = async (showNotice = true) => {
    const activeStream = screenStream.current;

    // Clear refs first so stopping a track cannot recursively run this function.
    screenTrack.current = null;
    screenStream.current = null;
    setScreenSharing(false);
    setPinnedTile((current) => current === "local-screen" ? null : current);

    activeStream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });

    for (const [peerId, peer] of peers.current) {
      const sender = screenSenders.current.get(peerId);
      if (sender) {
        try { peer.removeTrack(sender); } catch { /* sender already removed */ }
      }
      screenSenders.current.delete(peerId);
      sendSignal(peerId, "screen_share_stopped", {});
      await offerTo(peerId, true).catch(() => undefined);
    }

    if (participantId.current) {
      await post({ action: "screen_share_release", participantId: participantId.current }).catch(() => undefined);
    }

    if (showNotice) setNotice("Screen sharing stopped. Your camera remains visible.");
  };

  const toggleScreenShare = async () => {
    if (screenSharing || screenStream.current) {
      await stopScreenShare();
      return;
    }

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 } },
        audio: false,
      });
      const track = display.getVideoTracks()[0];
      if (!track) {
        display.getTracks().forEach((item) => item.stop());
        return;
      }

      track.contentHint = "detail";
      const claim = await post<{ ok: boolean; sharerName?: string }>({ action: "screen_share_claim", participantId: participantId.current }).catch((cause: unknown) => {
        display.getTracks().forEach((item) => item.stop());
        throw cause;
      });
      if (!claim.ok) {
        display.getTracks().forEach((item) => item.stop());
        setNotice(claim.sharerName ? `${claim.sharerName} is already sharing. Only one screen can be shared at a time.` : "Another participant is already sharing a screen.");
        return;
      }
      screenTrack.current = track;
      screenStream.current = display;
      if (localScreenVideo.current) localScreenVideo.current.srcObject = display;

      for (const [peerId, peer] of peers.current) {
        const oldSender = screenSenders.current.get(peerId);
        if (oldSender) {
          try { peer.removeTrack(oldSender); } catch { /* already removed */ }
        }
        const sender = peer.addTrack(track, display);
        screenSenders.current.set(peerId, sender);
          sendSignal(peerId, "screen_share_started", { trackId: track.id });
        await offerTo(peerId, true);
      }

      track.onended = () => {
        if (screenTrack.current === track) void stopScreenShare();
      };
      setScreenSharing(true);
      setPinnedTile("local-screen");
      setNotice("Your screen is now visible to everyone in the meeting.");
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "Screen sharing was cancelled or unavailable.");
    }
  };
  const elapsed = () => { const seconds = Math.floor((Date.now() - elapsedStart.current) / 1000); return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`; };

  const postTranscriptSegment = async (text: string, attempt = 1): Promise<void> => {
    if (!micOnRef.current) return;
    try {
      const result = await post<{ segment: Segment }>({ action: "transcript", participantId: participantId.current, content: text });
      // Display the final line immediately instead of waiting for the next
      // room poll. The poll still reconciles data for every participant.
      setRoom((current) => current ? { ...current, transcript: mergeById(current.transcript, [result.segment]) } : current);
    } catch (cause) {
      if (attempt >= 3) {
        setNotice(`Couldn't save a transcript line after retrying: "${text.slice(0, 60)}${text.length > 60 ? "…" : ""}"`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      return postTranscriptSegment(text, attempt + 1);
    }
  };

  const startListening = () => {
    if (!micOnRef.current || !joined || waitingForAdmission) return;
    if (recognition.current) return;
    const speechWindow = window as typeof window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) { setNotice("Live speech recognition is not supported in this browser. Use the transcript text box instead."); return; }
    const service = new Recognition();
    service.continuous = true; service.interimResults = true;
    service.lang = DEFAULT_SPEECH_LANGUAGE;
    const restart = () => {
      if (!micOnRef.current || !joined || waitingForAdmission) return;
      try { service.start(); recognition.current = service; setListening(true); } catch { /* browser is already restarting it */ }
    };
    service.onresult = (event) => {
      if (!micOnRef.current) { setInterim(""); return; }
      let draft = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const text = event.results[index][0].transcript.trim();
        if (event.results[index].isFinal && text) void postTranscriptSegment(text);
        else draft += `${text} `;
      }
      setInterim(draft.trim());
    };
    service.onend = () => {
      recognition.current = null;
      setListening(false);
      setInterim("");
      // Restart immediately (no artificial delay) so a mid-sentence pause
      // in the browser's recognizer never becomes a real gap in capture.
      if (joined && !waitingForAdmission && micOnRef.current) window.setTimeout(restart, 150);
    };
    service.onerror = (event) => {
      recognition.current = null;
      setListening(false);
      setInterim("");
      // "no-speech" and "aborted" are expected during normal pauses/restarts
      // and are not real failures — restart silently with no user-facing
      // interruption. Only surface a notice for errors that actually stop
      // capture (permission denied, no mic, network down).
      const benign = event.error === "no-speech" || event.error === "aborted";
      if (benign) {
        if (joined && !waitingForAdmission && micOnRef.current) window.setTimeout(restart, 150);
        return;
      }
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setNotice("Microphone access is blocked, so live transcription can't run. Allow microphone access for this site and try again.");
        return;
      }
      setNotice("Live transcription is reconnecting.");
      if (joined && !waitingForAdmission && micOnRef.current) window.setTimeout(restart, 250);
    };
    recognition.current = service; service.start(); setListening(true); setNotice("Live transcript is listening on this device.");
  };
  useEffect(() => {
  if (!joined) return;
  if (!micOn) return;
  if (listening) return;
  if (recognition.current) return;

  const timer = window.setTimeout(() => {
    if (!recognition.current && micOnRef.current) startListening();
  }, 500);

  return () => window.clearTimeout(timer);
}, [joined, micOn, listening]);
  const stopListening = () => { recognition.current?.stop(); setListening(false); setInterim(""); };

  const sendChatContent = async (content: string) => {
    const result = await post<{ message: LiveMessage }>({ action: "chat", participantId: participantId.current, content });
    setRoom((current) => current ? { ...current, liveChat: mergeById(current.liveChat, [result.message]) } : current);
  };
  const sendChat = async (event: FormEvent) => {
    event.preventDefault();
    const content = chatMessage.trim();
    if (!content) return;
    setChatMessage("");
    await sendChatContent(content);
  };

  const toggleWhiteboard = async () => {
    const active = !room?.whiteboard.active;
    await post({ action: "whiteboard_toggle", participantId: participantId.current, active });
    setRoom((current) => current ? { ...current, whiteboard: { ...current.whiteboard, active, updatedByName: displayName } } : current);
    setNotice(active ? "Shared whiteboard opened for everyone." : "Shared whiteboard closed for everyone.");
  };

  const addWhiteboardStroke = async (stroke: WhiteboardStroke) => {
    setRoom((current) => current ? { ...current, whiteboard: { ...current.whiteboard, active: true, strokes: [...current.whiteboard.strokes, stroke], updatedByName: displayName } } : current);
    await post({ action: "whiteboard_stroke", participantId: participantId.current, stroke });
  };

  const clearWhiteboard = async () => {
    await post({ action: "whiteboard_clear", participantId: participantId.current });
    setRoom((current) => current ? { ...current, whiteboard: { ...current.whiteboard, strokes: [], updatedByName: displayName } } : current);
  };

  const copyLink = async () => { await navigator.clipboard?.writeText(window.location.href); setNotice("Invite link copied"); };
  const stopRecordingAndSave = () => {
    const activeRecorder = recorder.current;
    if (!activeRecorder || activeRecorder.state === "inactive") return Promise.resolve();
    setRecordingSaving(true);
    setNotice("Saving the meeting recording…");
    return new Promise<void>((resolve) => {
      recordingStopResolve.current = resolve;
      activeRecorder.stop();
    });
  };
  const leave = async () => {
    departureSent.current = true;
    await stopScreenShare(false);
    if (joined && participantId.current) await post({ action: "leave", participantId: participantId.current }).catch(() => undefined);
    stopLiveTranslation();
    await stopRecordingAndSave();
    recognition.current?.stop();
    localStream.current?.getTracks().forEach((track) => track.stop());
    peers.current.forEach((peer) => peer.close());
    peers.current.clear();
    await playMeetingEndedSound();
    window.location.href = "/";
  };
  const endForEveryone = async () => {
    departureSent.current = true;
    await stopScreenShare(false);
    await post({ action: "end", participantId: participantId.current });
    stopLiveTranslation();
    await stopRecordingAndSave();
    recognition.current?.stop();
    localStream.current?.getTracks().forEach((track) => track.stop());
    peers.current.forEach((peer) => peer.close());
    peers.current.clear();
    setRemoteScreenStreams({});
    setPinnedTile(null);
    await playMeetingEndedSound();
    setJoined(false);
    setNotice("");
    setRoom((current) => current ? { ...current, meeting: { ...current.meeting, status: "ended", endedAt: new Date().toISOString() } } : current);
  };
  const toggleRecording = async () => {
    if (recording) { await stopRecordingAndSave(); return; }
    if (recordingSaving) return;
    if (!localStream.current || !window.MediaRecorder) { setNotice("Recording is unavailable until your camera or microphone is enabled."); return; }
    recordingChunks.current = [];
    const mediaRecorder = new MediaRecorder(localStream.current, { mimeType: MediaRecorder.isTypeSupported("video/webm") ? "video/webm" : undefined });
    mediaRecorder.ondataavailable = (event) => { if (event.data.size) recordingChunks.current.push(event.data); };
    mediaRecorder.onerror = () => { setRecording(false); setRecordingSaving(false); setNotice("The browser could not continue recording."); recordingStopResolve.current?.(); recordingStopResolve.current = null; };
    mediaRecorder.onstop = async () => {
      setRecording(false);
      const blob = new Blob(recordingChunks.current, { type: mediaRecorder.mimeType || "video/webm" });
      try {
        if (!blob.size) throw new Error("The browser produced an empty recording");
        const fileName = `vaartax-${room?.meeting.roomCode ?? "meeting"}-${Date.now()}.webm`;
        await uploadLiveRecordingInParts(blob, fileName);
        setNotice("Recording saved. You can play it from the Meetings page.");
      } catch (cause) { setNotice(cause instanceof Error ? cause.message : "Recording could not be saved"); }
      finally { setRecordingSaving(false); setRecordingUploadProgress(0); recorder.current = null; recordingChunks.current = []; recordingStopResolve.current?.(); recordingStopResolve.current = null; }
    };
    recorder.current = mediaRecorder; mediaRecorder.start(1000); setRecordingSeconds(0); setRecordingUploadProgress(0); setRecording(true); setNotice("Recording started. The red timer confirms it is active.");
  };

  const uploadLiveRecordingInParts = async (blob: Blob, fileName: string) => {
    const startResponse = await fetch("/api/recordings/multipart", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start", meetingId: room?.meeting.id, fileName, contentType: blob.type || "video/webm", sizeBytes: blob.size, platform: "VaartaX live room" }),
    });
    const started = await safeJson<{ recordingId?: string; uploadId?: string; partSize?: number; error?: string }>(startResponse);
    if (!startResponse.ok || !started.recordingId || !started.uploadId) throw new Error(started.error ?? "Recording upload could not be started");
    const partSize = started.partSize ?? 6 * 1024 * 1024;
    const parts: Array<{ partNumber: number; etag: string }> = [];
    try {
      const totalParts = Math.ceil(blob.size / partSize);
      for (let index = 0; index < totalParts; index += 1) {
        const partNumber = index + 1;
        const response = await fetch("/api/recordings/multipart", {
          method: "PUT",
          headers: {
            "content-type": "application/octet-stream",
            "x-recording-id": started.recordingId,
            "x-upload-id": started.uploadId,
            "x-part-number": String(partNumber),
          },
          body: blob.slice(index * partSize, Math.min(blob.size, (index + 1) * partSize)),
        });
        const part = await safeJson<{ partNumber?: number; etag?: string; error?: string }>(response);
        if (!response.ok || !part.partNumber || !part.etag) throw new Error(part.error ?? `Recording part ${partNumber} could not be saved`);
        parts.push({ partNumber: part.partNumber, etag: part.etag });
        setRecordingUploadProgress(Math.round((partNumber / totalParts) * 95));
      }
      const finishResponse = await fetch("/api/recordings/multipart", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "finish", recordingId: started.recordingId, uploadId: started.uploadId, parts }),
      });
      const finished = await safeJson<{ error?: string }>(finishResponse);
      if (!finishResponse.ok) throw new Error(finished.error ?? "Recording upload could not be completed");
      setRecordingUploadProgress(100);
    } catch (cause) {
      void fetch("/api/recordings/multipart", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "abort", recordingId: started.recordingId, uploadId: started.uploadId }),
      });
      throw cause;
    }
  };

  const cancelScheduled = async () => {
    if (!window.confirm("Cancel this scheduled meeting before it starts? The room will close for everyone.")) return;
    await post({ action: "cancel_scheduled" });
    await fetchRoom();
    await playMeetingEndedSound(); setNotice("Scheduled meeting cancelled.");
  };

  const hostMediaControl = async (target: string, command: "mute" | "camera_off" | "request_unmute" | "request_camera_on") => {
    const result = await post<{ affected: number }>({ action: "host_media_control", participantId: participantId.current, target, command });
    const label = command === "mute" ? "muted" : command === "camera_off" ? "camera switched off for" : command === "request_camera_on" ? "asked to switch cameras on" : "asked to unmute";
    setNotice(`${result.affected} participant${result.affected === 1 ? "" : "s"} ${label}.`);
  };

  const toggleRaisedHand = async () => {
    const next = !(room?.participants.find((person) => person.id === currentParticipantId)?.handRaised ?? false);
    setRoom((current) => current ? { ...current, participants: current.participants.map((person) => person.id === currentParticipantId ? { ...person, handRaised: next } : person) } : current);
    await post({ action: "set_hand_raised", participantId: participantId.current, raised: next });
    setNotice(next ? "Your hand is raised. The host has been notified." : "You lowered your hand.");
  };

  const allowParticipantToTalk = async (targetParticipantId: string) => {
    await post({ action: "host_allow_talk", participantId: participantId.current, targetParticipantId });
    setRoom((current) => current ? { ...current, participants: current.participants.map((person) => person.id === targetParticipantId ? { ...person, handRaised: false } : person) } : current);
    setNotice("The participant was invited to unmute and speak.");
  };

  const removeParticipant = async (targetParticipantId: string) => {
    const person = room?.participants.find((participant) => participant.id === targetParticipantId);
    if (!person || !window.confirm(`Remove ${person.displayName} from this meeting?`)) return;
    await post({ action: "remove_participant", participantId: participantId.current, targetParticipantId });
    setRoom((current) => current ? { ...current, participants: current.participants.filter((participant) => participant.id !== targetParticipantId), outcomeManagerId: current.outcomeManagerId === targetParticipantId ? null : current.outcomeManagerId, outcomeManagerRequired: current.outcomeManagerId === targetParticipantId || current.outcomeManagerRequired } : current);
    setNotice(`${person.displayName} was removed from the meeting.`);
  };

  const assignOutcomeManager = async (targetParticipantId: string) => {
    const person = room?.participants.find((participant) => participant.id === targetParticipantId);
    if (!person || person.isHost || person.isOutcomeManager) return;
    const result = await post<{ outcomeManagerId: string; displayName: string }>({ action: "assign_outcome_manager", participantId: participantId.current, targetParticipantId });
    setRoom((current) => current ? { ...current, outcomeManagerId: result.outcomeManagerId, outcomeManagerRequired: false, participants: current.participants.map((participant) => ({ ...participant, isOutcomeManager: participant.id === result.outcomeManagerId })) } : current);
    setNotice(`${result.displayName} is now the Outcome Manager.`);
  };

  const retryRoomConnection = async () => {
    setRetryingConnection(true);
    try {
      failedRoomPolls.current = 0;
      if (joined) setConnectionIssue(null);
      else await fetchRoom();
    } catch (cause) {
      setConnectionIssue(cause instanceof Error ? cause.message : "VaartaX is still unable to reconnect.");
    } finally { setRetryingConnection(false); }
  };

  if (connectionIssue) return <IssueRecoveryExperience name={displayName || "Guest"} message={connectionIssue} retrying={retryingConnection} onRetry={retryRoomConnection} />;
  if (loading) return <SecureConnectingScreen name={displayName || "Guest"} message="Opening the secure meeting space" />;
  if (!room) return <main className="room-loading error"><ShieldCheck size={32} /><h1>Meeting unavailable</h1><p>{error || "This invite link is invalid."}</p><Link className="btn btn-primary" href="/">Back to VaartaX</Link></main>;

  const waitingForScheduledTime = room.meeting.status === "scheduled" && room.meeting.scheduledAt && new Date(room.meeting.scheduledAt).getTime() > now;
  if (room.meeting.status === "ended") return <PostMeetingExperience room={room} participantName={displayName} onTaskResponse={async (taskId, response) => {
    const result = await post<{ task: RoomTask }>({ action: "post_meeting_task_response", participantId: participantId.current, taskId, response });
    setRoom((current) => current ? { ...current, tasks: current.tasks.map((task) => task.id === result.task.id ? result.task : task) } : current);
  }} />;
  if (!joined && joining) return <SecureConnectingScreen name={displayName || "Guest"} message="Camera, audio and collaboration are connecting" />;
  if (!joined && waitingForScheduledTime) return <main className="join-shell"><div className="join-glow" /><VaartaXBrand priority /><section className="join-card countdown-card"><span className="status scheduled"><i /> scheduled</span><div className="join-icon"><CalendarDays size={27} /></div><h1>{room.meeting.title}</h1><p>{formatDateTime(room.meeting.scheduledAt!)}</p><strong className="countdown">{countdown(new Date(room.meeting.scheduledAt!).getTime() - now)}</strong><p>This secure room will open automatically at the scheduled time.</p>{room.canHost ? <button className="btn btn-danger-outline full" onClick={() => void cancelScheduled()}><PhoneOff size={16} /> Cancel scheduled meeting</button> : null}</section></main>;

  if (!joined) return <main className="join-shell">
    <div className="join-glow" /><VaartaXBrand priority />
    <button className="theme-toggle join-theme-toggle" onClick={toggleTheme} aria-label={`Use ${theme === "dark" ? "light" : "dark"} mode`}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</button>
    <section className="join-card">
      <span className={`status ${room.meeting.status}`}><i /> {room.meeting.status}</span>
      <div className="device-preview"><video ref={localVideo} autoPlay muted playsInline />{!cameraOn ? <div className="camera-placeholder"><span>{initials(displayName || "You")}</span><CameraOff size={22} /></div> : null}<div className="device-preview-controls"><button type="button" className={micOn ? "" : "off"} onClick={() => void toggleMic()} aria-label={micOn ? "Turn microphone off before joining" : "Turn microphone on before joining"}>{micOn ? <Mic size={18} /> : <MicOff size={18} />}</button><button type="button" className={cameraOn ? "" : "off"} onClick={() => void toggleCamera()} aria-label={cameraOn ? "Turn camera off before joining" : "Turn camera on before joining"}>{cameraOn ? <Camera size={18} /> : <CameraOff size={18} />}</button></div></div>
      <h1>{room.meeting.title}</h1><p><CalendarDays size={15} /> {room.meeting.scheduledAt ? formatDateTime(room.meeting.scheduledAt) : "Instant meeting"}</p><code>{room.meeting.roomCode}</code>
      <form onSubmit={join}>
        <label>Your display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} placeholder="Enter your real name" autoFocus /></label>
        {room.canHost ? <EntryPolicyEditor value={entryPolicy} onChange={setEntryPolicy} /> : null}
        {error ? <p className="form-error">{error}</p> : null}
        <button className="btn btn-primary full" disabled={joining}>{joining ? <LoaderCircle className="spin" size={17} /> : <Video size={17} />} {joining ? "Connecting securely…" : "Join secure meeting"}</button>
      </form>
      <small><ShieldCheck size={14} /> Your camera and microphone choice carries into the room. Live translation can be enabled inside the meeting.</small>
    </section>
  </main>;

  if (joined && waitingForAdmission) return <main className="join-shell"><div className="join-glow" /><VaartaXBrand priority /><section className="join-card waiting-admission"><LoaderCircle className="spin" size={28} /><h1>Waiting for host approval</h1><p>{displayName}, the host must admit you before your camera, microphone, screen, chat, or transcript connects.</p>{mediaRequest ? <div className="waiting-media-request">{mediaRequest === "mic" ? <Mic size={18} /> : <Camera size={18} />}<div><strong>{mediaRequest === "mic" ? "Host requested microphone on" : "Host requested camera on"}</strong><small>Approve this setting before entering the room.</small></div><button className="btn btn-primary compact" onClick={() => void (mediaRequest === "mic" ? acceptUnmuteRequest() : acceptCameraRequest())}>Approve</button><button className="vx-icon" onClick={() => setMediaRequest(null)} aria-label="Decline host request"><X size={16} /></button></div> : null}<button className="btn btn-danger-outline full" onClick={() => void leave()}><PhoneOff size={16} /> Leave waiting room</button></section></main>;

  const others = room.participants.filter((person) => person.id !== currentParticipantId);
  // For the small-tile strip only: camera-on participants first, then by
  // join order, capped to 10 so the strip never grows unbounded.
  const visibleOthers = [...others]
    .sort((a, b) => (Number(b.cameraOn) - Number(a.cameraOn)) || (Date.parse(a.joinedAt) - Date.parse(b.joinedAt)))
    .slice(0, 10);
  const firstRemoteShareId = Object.keys(remoteScreenStreams)[0] ?? null;
  const hasAnyShare = screenSharing || Boolean(firstRemoteShareId);
  const selfParticipant = room.participants.find((person) => person.id === currentParticipantId);
  const eligibleParticipants = room.participants.filter((person) => !person.away);
  const automaticFocusTile = activeSpeakerId && eligibleParticipants.some((person) => person.id === activeSpeakerId)
    ? activeSpeakerId === currentParticipantId ? "local-camera" : activeSpeakerId
    : eligibleParticipants.find((person) => person.cameraOn)?.id === currentParticipantId
      ? "local-camera"
      : eligibleParticipants.find((person) => person.cameraOn)?.id ?? (selfParticipant && !selfParticipant.away ? "local-camera" : others.find((person) => !person.away)?.id ?? "local-camera");
  const focusTile = screenSharing ? "local-screen" : firstRemoteShareId ? `screen-${firstRemoteShareId}` : pinnedTile ?? automaticFocusTile;
  const focusRemotePerson = focusTile && !focusTile.startsWith("screen-")
    ? others.find((person) => person.id === focusTile) ?? null
    : null;
  const focusRemoteScreenId = focusTile?.startsWith("screen-") ? focusTile.slice(7) : null;
  const hasPinnedFocus = Boolean(
    focusTile === "local-camera" ||
    (focusTile === "local-screen" && screenSharing) ||
    (focusRemotePerson && remoteStreams[focusRemotePerson.id]) ||
    (focusRemoteScreenId && remoteScreenStreams[focusRemoteScreenId])
  );
  const translationSpeakerCount = others.filter((person) => remoteStreams[person.id]?.getAudioTracks().length).length;
  const handRaised = room.participants.find((person) => person.id === currentParticipantId)?.handRaised ?? false;
  const away = selfParticipant?.away ?? false;
  const raisedHands = room.participants.filter((person) => person.id !== currentParticipantId && person.handRaised);
  const awayParticipants = room.participants.filter((person) => person.id !== currentParticipantId && person.away);
  return <main className="meeting-shell">
    <header className="meeting-header"><div><button className="vx-icon" onClick={() => void leave()} aria-label="Leave to dashboard"><ArrowLeft size={19} /></button><div><span><i /> LIVE</span><strong>{room.meeting.title}</strong></div></div><div><code>{room.meeting.roomCode}</code><button className="theme-toggle" onClick={toggleTheme} aria-label={`Use ${theme === "dark" ? "light" : "dark"} mode`}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button><button className="btn btn-glass compact" onClick={copyLink}><Copy size={15} /> Invite</button>{room.canHost ? <button className={`btn btn-glass compact host-control-trigger ${hostControlsOpen ? "active" : ""}`} onClick={() => setHostControlsOpen((value) => !value)}><SlidersHorizontal size={15} /> Host controls</button> : null}<button
  className={`participant-count ${participantsOpen ? "active" : ""}`}
  onClick={() => setParticipantsOpen((value) => !value)}
  aria-label="Show participants"
  aria-expanded={participantsOpen}
>
  <Users size={16} /> {room.participants.length}{room.canHost && awayParticipants.length ? <i className="away-count">{awayParticipants.length} away</i> : null}
</button></div></header>
    {room.canHost && hostControlsOpen ? <HostMediaControls participants={room.participants} waitingParticipants={room.waitingParticipants ?? []} onAdmit={async (id) => { await post({ action: "admit_participant", participantId: participantId.current, targetParticipantId: id }); setNotice("Participant admitted."); }} currentParticipantId={currentParticipantId} micOn={micOn} cameraOn={cameraOn} onToggleMyMic={toggleMic} onToggleMyCamera={toggleCamera} onControl={hostMediaControl} onRemove={removeParticipant} onClose={() => setHostControlsOpen(false)} /> : null}
    {participantsOpen ? (
  <ParticipantDrawer
    participants={room.participants}
    currentParticipantId={currentParticipantId}
    canHost={room.canHost}
    onAllowTalk={allowParticipantToTalk}
    onAssignOutcomeManager={assignOutcomeManager}
    onClose={() => setParticipantsOpen(false)}
  />
) : null}
    {room.canHost && raisedHands.length ? <section className="raised-hands-alert"><header><Hand size={17} /><strong>{raisedHands.length} raised hand{raisedHands.length === 1 ? "" : "s"}</strong></header>{raisedHands.map((person) => <button key={person.id} onClick={() => void allowParticipantToTalk(person.id)}><span>{initials(person.displayName)}</span><strong>{person.displayName}</strong><em>Allow to speak</em></button>)}</section> : null}
    {room.canHost && room.outcomeManagerRequired ? <button className="outcome-manager-required" onClick={() => setParticipantsOpen(true)}><Award size={17} /><span><strong>Outcome Manager left</strong><small>Choose a replacement from Participants.</small></span></button> : null}
    {translationOpen ? <LiveTranslationPopover enabled={translationEnabled} status={translationStatus} language={targetLanguage} speakerCount={translationSpeakerCount} onLanguage={(language) => { setTargetLanguage(language); if (translationEnabled) void startLiveTranslation(language); }} onToggle={() => translationEnabled ? stopLiveTranslation() : void startLiveTranslation()} onClose={() => setTranslationOpen(false)} /> : null}
    {mediaRequest ? <div className="media-request">{mediaRequest === "mic" ? <Mic size={19} /> : <Camera size={19} />}<div><strong>{mediaRequest === "mic" ? "The host asked you to unmute" : "The host asked you to switch on your camera"}</strong><small>{mediaRequest === "mic" ? "Your microphone stays off until you approve." : "Your camera stays off until you approve."}</small></div><button className="btn btn-primary compact" onClick={() => void (mediaRequest === "mic" ? acceptUnmuteRequest() : acceptCameraRequest())}>{mediaRequest === "mic" ? "Unmute" : "Camera on"}</button><button className="vx-icon" onClick={() => setMediaRequest(null)} aria-label="Decline media request"><X size={17} /></button></div> : null}
    <div className={`meeting-body ${livePanelOpen ? "" : "panel-collapsed"}`}>
      <section className="video-stage">
        <div className={`meeting-media-layout ${hasPinnedFocus ? "focus-mode" : hasAnyShare ? "focus-mode share-mode" : ""}`}>
          {hasPinnedFocus ? (
            <>
              <ResizablePinnedStage>
                {focusTile === "local-screen" && screenSharing ? (
                  <div className="video-tile shared-content main-focus"><video ref={localScreenVideo} autoPlay muted playsInline /><span>{displayName}&apos;s screen</span><button className={`pin-tile ${pinnedTile ? "active" : ""}`} onClick={() => setPinnedTile(pinnedTile ? null : "local-screen")}>{pinnedTile ? "Unpin" : "Pin"}</button></div>
                ) : focusRemoteScreenId && remoteScreenStreams[focusRemoteScreenId] ? (
                  <RemoteVideo stream={remoteScreenStreams[focusRemoteScreenId]} name={`${room.participants.find((p) => p.id === focusRemoteScreenId)?.displayName ?? "Participant"}'s screen`} muted={false} translating={false} isScreen pinned={Boolean(pinnedTile)} onPin={() => setPinnedTile(pinnedTile ? null : `screen-${focusRemoteScreenId}`)} />
                ) : focusTile === "local-camera" ? (
                  <div className={`video-tile local main-focus ${activeSpeakerId === currentParticipantId ? "active-speaker" : ""}`}><video ref={localVideo} autoPlay muted playsInline /><span>{displayName} · You {away ? "Away" : micOn ? "🎙" : "Muted"}</span><button className={`pin-tile ${pinnedTile ? "active" : ""}`} onClick={() => setPinnedTile(pinnedTile ? null : "local-camera")}>{pinnedTile ? "Unpin" : "Pin"}</button>{!cameraOn ? <div className="camera-placeholder"><span>{initials(displayName)}</span><CameraOff size={20} /></div> : null}</div>
                ) : focusRemotePerson && remoteStreams[focusRemotePerson.id] ? (
                  <RemoteVideo stream={remoteStreams[focusRemotePerson.id]} name={`${focusRemotePerson.displayName} · ${focusRemotePerson.away ? "Away" : focusRemotePerson.micOn ? "Mic on" : "Muted"}`} muted={translationEnabled} translating={translationEnabled} pinned={Boolean(pinnedTile)} active={activeSpeakerId === focusRemotePerson.id} onPin={() => setPinnedTile(pinnedTile ? null : focusRemotePerson.id)} />
                ) : null}
              </ResizablePinnedStage>
              <div className="participant-strip">
                {focusTile !== "local-camera" ? <div className={`video-tile local ${activeSpeakerId === currentParticipantId ? "active-speaker" : ""}`}><video ref={localVideo} autoPlay muted playsInline /><span>{displayName} · You {away ? "Away" : micOn ? "🎙" : "Muted"}</span><button className="pin-tile" onClick={() => setPinnedTile("local-camera")}>Pin</button>{!cameraOn ? <div className="camera-placeholder"><span>{initials(displayName)}</span><CameraOff size={20} /></div> : null}</div> : null}
                {visibleOthers.filter((person) => person.id !== focusTile).map((person) => remoteStreams[person.id] ? <RemoteVideo key={person.id} stream={remoteStreams[person.id]} name={`${person.displayName} · ${person.away ? "Away" : person.micOn ? "Mic on" : "Muted"}`} muted={translationEnabled} translating={translationEnabled} active={activeSpeakerId === person.id} onPin={() => setPinnedTile(person.id)} /> : <ParticipantVideoPlaceholder key={person.id} name={`${person.displayName} · ${person.away ? "Away" : person.micOn ? "Mic on" : "Muted"}`} />)}
              </div>
            </>
          ) : hasAnyShare ? (
            <>
              <div className="shared-stage">
                {screenSharing ? <div className="video-tile shared-content main-focus"><video ref={localScreenVideo} autoPlay muted playsInline /><span>{displayName}&apos;s screen</span><button className="pin-tile" onClick={() => setPinnedTile("local-screen")}>Pin</button></div> : null}
                {!screenSharing ? Object.entries(remoteScreenStreams).slice(0, 1).map(([id, stream]) => <RemoteVideo key={`screen-${id}`} stream={stream} name={`${room.participants.find((p) => p.id === id)?.displayName ?? "Participant"}'s screen`} muted={false} translating={false} isScreen onPin={() => setPinnedTile(`screen-${id}`)} />) : null}
              </div>
              <div className="participant-strip">
                <div className="video-tile local"><video ref={localVideo} autoPlay muted playsInline /><span>{displayName} · You {micOn ? "🎙" : "Muted"}</span><button className="pin-tile" onClick={() => setPinnedTile("local-camera")}>Pin</button>{!cameraOn ? <div className="camera-placeholder"><span>{initials(displayName)}</span><CameraOff size={20} /></div> : null}</div>
                {visibleOthers.map((person) => remoteStreams[person.id] ? <RemoteVideo key={person.id} stream={remoteStreams[person.id]} name={`${person.displayName} · ${person.micOn ? "Mic on" : "Muted"}`} muted={translationEnabled} translating={translationEnabled} onPin={() => setPinnedTile(person.id)} /> : <ParticipantVideoPlaceholder key={person.id} name={`${person.displayName} · ${person.micOn ? "Mic on" : "Muted"}`} />)}
              </div>
            </>
          ) : (
            <div className={`video-grid ${others.length ? "has-remotes" : ""}`}>
              <div className="video-tile local"><video ref={localVideo} autoPlay muted playsInline /><span>{displayName} · You {micOn ? "🎙" : "Muted"}</span><button className="pin-tile" onClick={() => setPinnedTile("local-camera")}>Pin</button>{!cameraOn ? <div className="camera-placeholder"><span>{initials(displayName)}</span><CameraOff size={20} /></div> : null}</div>
              {others.map((person) => remoteStreams[person.id] ? <RemoteVideo key={person.id} stream={remoteStreams[person.id]} name={`${person.displayName} · ${person.micOn ? "Mic on" : "Muted"}`} muted={translationEnabled} translating={translationEnabled} onPin={() => setPinnedTile(person.id)} /> : <ParticipantVideoPlaceholder key={person.id} name={`${person.displayName} · ${person.micOn ? "Mic on" : "Muted"}`} />)}
              {!others.length ? <div className="waiting-tile"><Users size={28} /><strong>Waiting for others</strong><p>Copy the secure invite link to bring participants into this room.</p><button className="btn btn-glass" onClick={copyLink}><Copy size={15} /> Copy invite link</button></div> : null}
            </div>
          )}
        </div>
        {room.whiteboard.active ? <SharedWhiteboard strokes={room.whiteboard.strokes} updatedBy={room.whiteboard.updatedByName} onStroke={addWhiteboardStroke} onClear={clearWhiteboard} onClose={toggleWhiteboard} /> : null}
        {translationEnabled ? <div className={`translation-caption ${translationStatus}`}><span><Languages size={14} /> {languageName(targetLanguage)} interpretation</span><strong>{translationOutputText || (translationSpeakerCount ? "Listening for speech…" : "Waiting for an opted-in speaker…")}</strong>{translationInputText ? <small>Original: {translationInputText}</small> : null}</div> : null}
        {notice ? <div className="room-notice"><Sparkles size={15} /> {notice}</div> : null}
        {recording || recordingSaving ? <div className={`recording-status-pill ${recordingSaving ? "saving" : "active"}`}><i />{recordingSaving ? `Saving recording… ${recordingUploadProgress}%` : `REC ${formatRecordingDuration(recordingSeconds)}`}</div> : null}
        <div className="call-controls"><button className={micOn ? "" : "off"} onClick={toggleMic} aria-label="Toggle microphone">{micOn ? <Mic size={20} /> : <MicOff size={20} />}</button><button className={cameraOn ? "" : "off"} onClick={toggleCamera} aria-label="Toggle camera">{cameraOn ? <Camera size={20} /> : <CameraOff size={20} />}</button><div className="secondary-call-controls" aria-label="Additional meeting controls"><button className={handRaised ? "hand-raised" : ""} onClick={() => void toggleRaisedHand()} aria-label={handRaised ? "Lower hand" : "Raise hand"} title={handRaised ? "Lower hand" : "Raise hand"}><Hand size={20} /></button><button className={screenSharing ? "sharing" : ""} onClick={() => void toggleScreenShare()} aria-label={screenSharing ? "Stop sharing screen" : "Share screen"}><MonitorUp size={20} /></button><button className={room.whiteboard.active ? "whiteboarding" : ""} onClick={() => void toggleWhiteboard()} aria-label={room.whiteboard.active ? "Close shared whiteboard" : "Open shared whiteboard"}><PenLine size={20} /></button><button className={translationEnabled ? "translating" : ""} onClick={() => setTranslationOpen((value) => !value)} aria-label="Open live voice translation"><Languages size={20} /></button>{room.canHost ? <button className={recording ? "recording" : ""} onClick={toggleRecording} aria-label={recording ? "Stop host recording" : "Start host recording"}>{recording ? <Square size={18} /> : <Circle size={20} />}</button> : null}</div><button className="hangup" onClick={() => setEndDialogOpen(true)} aria-label={room.canHost ? "Open end meeting options" : "Leave meeting"}><PhoneOff size={20} /></button></div>
        <button
          className={`live-panel-toggle ${livePanelOpen ? "is-open" : ""}`}
          onClick={() => setLivePanelOpen((value) => !value)}
          aria-label={livePanelOpen ? "Hide transcript, decisions, chat and AI panel" : "Show transcript, decisions, chat and AI panel"}
          aria-expanded={livePanelOpen}
        >
          {livePanelOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
        </button>
      </section>
      {livePanelOpen ? (
        <aside className="live-panel">
          <nav>{(["transcript", "tasks", "decisions", "chat", "ai"] as Tab[]).map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item === "transcript" ? <Volume2 size={17} /> : item === "tasks" ? <CheckSquare2 size={17} /> : item === "decisions" ? <Gavel size={17} /> : item === "chat" ? <MessageCircle size={17} /> : <Bot size={17} />}<span>{item}</span>{item === "tasks" && room.tasks.length ? <i>{room.tasks.length}</i> : null}{item === "decisions" && room.decisions.length ? <i>{room.decisions.length}</i> : null}{item === "chat" && room.liveChat.length ? <i>{room.liveChat.length}</i> : null}</button>)}</nav>
          {tab === "transcript" ? <TranscriptPanel transcript={room.transcript} interim={interim} listening={listening} automation={aiAutomation} search={transcriptSearch} setSearch={setTranscriptSearch} /> : null}
          {tab === "tasks" ? <TaskPanel tasks={room.tasks} canCreate={room.canManageOutcomes} onCreate={async (payload) => { const result = await post<{ task: RoomTask }>({ action: "task", participantId: participantId.current, ...payload }); setRoom((current) => current ? { ...current, tasks: [...current.tasks, result.task] } : current); setNotice("Task created successfully"); }} /> : null}
          {tab === "decisions" ? <DecisionPanel decisions={room.decisions} canCreate={room.canManageOutcomes} onCreate={async (payload) => { const result = await post<{ decision: RoomDecision }>({ action: "decision", participantId: participantId.current, sourceTimestamp: elapsed(), ...payload }); setRoom((current) => current ? { ...current, decisions: [...current.decisions, result.decision] } : current); setNotice("Decision recorded"); }} /> : null}
          {tab === "chat" ? <LiveChatPanel messages={room.liveChat} currentParticipantId={currentParticipantId} value={chatMessage} setValue={setChatMessage} onSend={sendChat} onSendContent={sendChatContent} /> : null}
          {tab === "ai" ? <AiPanel enabled={room.canUseAi} endpoint={`${endpoint}/ai`} /> : null}
        </aside>
      ) : null}
    </div>
    {endDialogOpen ? <EndCallDialog canHost={room.canHost} onCancel={() => setEndDialogOpen(false)} onLeave={async () => { setEndDialogOpen(false); await leave(); }} onEnd={async () => { setEndDialogOpen(false); await endForEveryone(); }} /> : null}
  </main>;
}

function SecureConnectingScreen({ name, message }: { name: string; message: string }) {
  return <main className="secure-connecting"><div className="secure-connecting-glow" /><section><VaartaXBrand priority /><div className="secure-connecting-mark"><ShieldCheck size={24} /><i /></div><h1>Getting things ready, {name}</h1><p>{message}</p><div className="secure-progress"><i /></div><small>This normally takes only a moment.</small></section></main>;
}

function IssueRecoveryExperience({ name, message, retrying, onRetry }: { name: string; message: string; retrying: boolean; onRetry: () => Promise<void> }) {
  const [position, setPosition] = useState(50);
  const [target, setTarget] = useState(78);
  const [score, setScore] = useState(0);
  const move = (amount: number) => setPosition((current) => {
    const next = Math.min(94, Math.max(6, current + amount));
    if (Math.abs(next - target) < 8) {
      setScore((value) => value + 1);
      setTarget(10 + Math.round(Math.random() * 80));
    }
    return next;
  });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key.toLowerCase() === "a") move(-7);
      if (event.key === "ArrowRight" || event.key.toLowerCase() === "d") move(7);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  return <main className="connecting-experience issue-recovery"><div className="connecting-aurora" /><section><VaartaXBrand priority /><div className="connecting-title"><WifiOff size={22} /><span><strong>We hit a connection problem, {name}</strong><small>{message}</small></span></div><div className="focus-dash" aria-label="Interactive recovery game"><div className="focus-dash-track"><i className="focus-target" style={{ left: `${target}%` }} /><button className="focus-player" style={{ left: `${position}%` }} aria-label="Focus runner"><Gamepad2 size={18} /></button></div><div className="focus-dash-meta"><span>Collect insights while VaartaX retries</span><strong>{score} collected</strong></div><div className="focus-dash-controls"><button onClick={() => move(-7)} aria-label="Move left">←</button><small>Use A/D or arrow keys</small><button onClick={() => move(7)} aria-label="Move right">→</button></div></div><button className="btn btn-primary recovery-retry" onClick={() => void onRetry()} disabled={retrying}>{retrying ? <RefreshCw className="spin" size={16} /> : <RefreshCw size={16} />} {retrying ? "Checking connection…" : "Try again now"}</button></section></main>;
}

function EndCallDialog({ canHost, onCancel, onLeave, onEnd }: { canHost: boolean; onCancel: () => void; onLeave: () => Promise<void>; onEnd: () => Promise<void> }) {
  return <div className="call-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}><section className="call-dialog" role="dialog" aria-modal="true" aria-labelledby="end-call-title"><span className="call-dialog-icon"><PhoneOff size={24} /></span><h2 id="end-call-title">{canHost ? "End or leave this meeting?" : "Leave this meeting?"}</h2><p>{canHost ? "You can close the room for everyone, or leave while the meeting continues." : "Your camera and microphone will be disconnected immediately."}</p><div>{canHost ? <button className="btn end-everyone" onClick={() => void onEnd()}><PhoneOff size={16} /> End for everyone</button> : null}<button className="btn btn-glass" onClick={() => void onLeave()}><LogOut size={16} /> Leave meeting</button><button className="btn dialog-cancel" onClick={onCancel}>Stay in meeting</button></div></section></div>;
}

function EntryPolicyEditor({ value, onChange }: { value: EntryPolicy; onChange: (value: EntryPolicy) => void }) {
  const options: Array<[EntryMediaSetting, string]> = [["participant", "Participant choice"], ["off", "Compulsorily off"], ["request_on", "Request on"]];
  return <fieldset className="entry-policy"><legend><UserCog size={15} /> Host controls before entry</legend><p>Choose the rule applied to every participant who joins.</p><label>Microphone<select value={value.microphone} onChange={(event) => onChange({ ...value, microphone: event.target.value as EntryMediaSetting })}>{options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><label>Camera<select value={value.camera} onChange={(event) => onChange({ ...value, camera: event.target.value as EntryMediaSetting })}>{options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><small>For privacy, “Request on” shows a mandatory approval prompt; a browser cannot silently activate another person&apos;s mic or camera.</small></fieldset>;
}

function ResizablePinnedStage({ children }: { children: ReactNode }) {
  // One scale value keeps the stage at a professional 16:9 ratio. Independent
  // width/height dragging previously stretched faces and made the room look
  // unlike established meeting products.
  const [size, setSize] = useState(92);
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{ x: number; y: number; size: number; direction: string } | null>(null);
  const touchPoints = useRef(new Map<number, { x: number; y: number }>());
  const pinchStart = useRef<{ distance: number; zoom: number } | null>(null);
  const changeZoom = (next: number) => setZoom(Math.min(4, Math.max(1, next)));
  const begin = (direction: string) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, size, direction };
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = drag.current; const parent = event.currentTarget.parentElement?.parentElement;
    if (!start || !parent) return;
    const bounds = parent.getBoundingClientRect();
    const changes: number[] = [];
    if (start.direction.includes("e")) changes.push((event.clientX - start.x) / Math.max(1, bounds.width) * 100);
    if (start.direction.includes("w")) changes.push((start.x - event.clientX) / Math.max(1, bounds.width) * 100);
    if (start.direction.includes("s")) changes.push((event.clientY - start.y) / Math.max(1, bounds.height) * 100);
    if (start.direction.includes("n")) changes.push((start.y - event.clientY) / Math.max(1, bounds.height) * 100);
    const delta = changes.reduce((total, value) => total + value, 0) / Math.max(1, changes.length);
    setSize(Math.min(100, Math.max(42, start.size + delta)));
  };
  const end = (event: ReactPointerEvent<HTMLButtonElement>) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); drag.current = null; };
  const pinchDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.current.size === 2) {
      const [a, b] = [...touchPoints.current.values()];
      pinchStart.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), zoom };
    }
  };
  const pinchMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!touchPoints.current.has(event.pointerId)) return;
    touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.current.size !== 2 || !pinchStart.current) return;
    const [a, b] = [...touchPoints.current.values()];
    changeZoom(pinchStart.current.zoom * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinchStart.current.distance));
  };
  const pinchEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    touchPoints.current.delete(event.pointerId); pinchStart.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const wheelZoom = (event: ReactWheelEvent<HTMLDivElement>) => { event.preventDefault(); changeZoom(zoom + (event.deltaY < 0 ? .2 : -.2)); };
  return <div className="focus-stage resizable-pinned" style={{ width: `${size}%` }} aria-label="Resizable 16:9 and zoomable meeting view" onWheel={wheelZoom} onPointerDown={pinchDown} onPointerMove={pinchMove} onPointerUp={pinchEnd} onPointerCancel={pinchEnd}><div className="zoom-layer" style={{ transform: `scale(${zoom})` }}>{children}</div><div className="meeting-zoom-controls"><button type="button" onClick={() => changeZoom(zoom - .25)} disabled={zoom <= 1} aria-label="Zoom out"><ZoomOut size={17} /></button><button type="button" onClick={() => changeZoom(zoom + .25)} disabled={zoom >= 4} aria-label="Zoom in"><ZoomIn size={17} /></button><button type="button" onClick={() => setZoom(1)} disabled={zoom === 1} aria-label="Reset zoom"><Maximize2 size={16} /></button></div>{["n", "ne", "e", "se", "s", "sw", "w", "nw"].map((direction) => <button type="button" key={direction} className={`resize-handle resize-${direction}`} onPointerDown={begin(direction)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} aria-label={`Resize view from ${direction}`} />)}</div>;
}

function parsePollMessage(message: LiveMessage): PollMessage | null {
  if (!message.content.startsWith(POLL_PREFIX)) return null;
  try { const data = JSON.parse(message.content.slice(POLL_PREFIX.length)) as PollMessage["data"]; return data.id && data.question && Array.isArray(data.options) && data.options.length >= 2 ? { message, data } : null; } catch { return null; }
}
function parsePollVote(message: LiveMessage): PollVote | null {
  if (!message.content.startsWith(POLL_VOTE_PREFIX)) return null;
  try { const data = JSON.parse(message.content.slice(POLL_VOTE_PREFIX.length)) as { pollId: string; option: number }; return data.pollId && Number.isInteger(data.option) ? { ...data, participantId: message.participantId } : null; } catch { return null; }
}
function PollCard({ poll, votes, currentParticipantId, onVote }: { poll: PollMessage; votes: PollVote[]; currentParticipantId: string; onVote: (option: number) => Promise<void> }) {
  const latestVotes = new Map<string, number>(); votes.forEach((vote) => latestVotes.set(vote.participantId, vote.option));
  const selected = latestVotes.get(currentParticipantId); const total = latestVotes.size;
  return <article className="chat-poll"><div className="poll-heading"><span><BarChart3 size={14} /></span><div><strong>{poll.data.question}</strong><small>{poll.message.senderName} · {total} vote{total === 1 ? "" : "s"}</small></div></div><div className="poll-options">{poll.data.options.map((option, index) => { const count = [...latestVotes.values()].filter((value) => value === index).length; const percentage = total ? Math.round(count / total * 100) : 0; return <button key={index} className={selected === index ? "selected" : ""} onClick={() => void onVote(index)}><span style={{ width: `${percentage}%` }} /><strong>{option}</strong><em>{percentage}%</em></button>; })}</div></article>;
}

function TranscriptPanel({ transcript, interim, listening, automation, search, setSearch }: { transcript: Segment[]; interim: string; listening: boolean; automation: "idle" | "analyzing" | "active" | "needs-key"; search: string; setSearch: (value: string) => void }) {
  const [highlightedId, setHighlightedId] = useState("");
  const jumpHandled = useRef("");
  const automationLabel = automation === "analyzing" ? "AI analyzing" : automation === "active" ? "AI watching" : automation === "needs-key" ? "AI key needed" : listening ? "Listening" : "Paused";
  const needle = normalize(search);
  const filtered = needle ? transcript.filter((segment) => normalize(`${segment.speakerName} ${segment.content}`).includes(needle)) : transcript;
  useEffect(() => {
    const target = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("at") : null;
    const targetTime = target ? Date.parse(target) : Number.NaN;
    if (!transcript.length || Number.isNaN(targetTime) || jumpHandled.current === target) return;
    const closest = transcript.reduce((best, segment) => Math.abs(Date.parse(segment.createdAt) - targetTime) < Math.abs(Date.parse(best.createdAt) - targetTime) ? segment : best);
    setHighlightedId(closest.id);
    jumpHandled.current = target ?? "";
    window.requestAnimationFrame(() => document.getElementById(`transcript-${closest.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, [transcript]);
  return <section className="panel-content transcript-panel"><header><div><h2>Live transcript</h2><p>{listening ? "Listening and extracting outcomes" : "Participant-contributed record"}</p></div><span className={listening || automation === "active" || automation === "analyzing" ? "listening" : ""}><i /> {automationLabel}</span></header><label className="transcript-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search transcript" aria-label="Search transcript" />{search ? <button onClick={() => setSearch("")} aria-label="Clear transcript search"><X size={14} /></button> : null}</label><div className="transcript-feed">{filtered.length ? filtered.map((segment) => <article id={`transcript-${segment.id}`} className={highlightedId === segment.id ? "source-highlight" : ""} key={segment.id}><span>{initials(segment.speakerName)}</span><div><p><strong>{segment.speakerName}</strong><time>{formatTime(segment.createdAt)}</time></p><div>{segment.content}</div></div></article>) : transcript.length ? <EmptyLive icon={Search} title="No transcript matches" text="Try another speaker name or phrase." /> : <EmptyLive icon={Radio} title="Transcript is empty" text="Start live speech capture. AI will create clear tasks and record confirmed decisions automatically." />}{interim && !search ? (
  <article className="interim">
    <span>…</span>
    <div>
      <p><strong>Listening</strong></p>
      <div>Transcribing and converting to English…</div>
    </div>
  </article>
) : null}</div></section>;
}

function TaskPanel({ tasks, canCreate, onCreate }: { tasks: RoomTask[]; canCreate: boolean; onCreate: (payload: Record<string, string>) => Promise<void> }) {
  const [title, setTitle] = useState(""); const [assignee, setAssignee] = useState(""); const [assigneeEmail, setAssigneeEmail] = useState(""); const [deadline, setDeadline] = useState(""); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const submit = async (event: FormEvent) => { event.preventDefault(); setSaving(true); setError(""); try { await onCreate({ title, assignee, assigneeEmail, deadline }); setTitle(""); setAssignee(""); setAssigneeEmail(""); setDeadline(""); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create task"); } finally { setSaving(false); } };
  return <section className="panel-content"><header><div><h2>Live tasks</h2><p>Review AI suggestions and manage accountable action items</p></div></header>{canCreate ? <form className="live-form" onSubmit={submit}><label>Action item<input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What needs to happen?" required /></label><div className="split-fields"><label>Assignee<input value={assignee} onChange={(event) => setAssignee(event.target.value)} placeholder="Real name" required /></label><label>Deadline<input value={deadline} onChange={(event) => setDeadline(event.target.value)} placeholder="Friday, 5 PM" /></label></div><label>Assignee email <small>optional</small><input type="email" value={assigneeEmail} onChange={(event) => setAssigneeEmail(event.target.value)} placeholder="name@company.com" /></label>{error ? <p className="form-error">{error}</p> : null}<button className="btn btn-primary full" disabled={saving}>{saving ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />} Create task{assigneeEmail ? " & send email" : ""}</button></form> : <div className="outcome-manager-readonly"><Award size={16} /><span><strong>Task creation is restricted</strong><small>The host can appoint you as Outcome Manager.</small></span></div>}<div className="live-list">{tasks.length ? tasks.map((task) => <article key={task.id}><span className="live-check"><CheckSquare2 size={16} /></span><div><strong>{task.title}{task.createdByName === "VaartaX AI" ? <em className="ai-created"><Sparkles size={10} /> AI created</em> : null}</strong><p>{task.assignee}{task.deadline ? ` · ${task.deadline}` : ""}</p><small className={`email-state ${task.emailStatus}`}>{task.emailStatus === "sent" ? "Email sent automatically" : task.assigneeEmail ? "Email waiting for provider setup" : "Saved; no verified assignee email"}</small></div></article>) : <EmptyLive icon={CheckSquare2} title="No live tasks" text="AI will add explicit commitments automatically, or you can create one manually." />}</div></section>;
}

function DecisionPanel({ decisions, canCreate, onCreate }: { decisions: RoomDecision[]; canCreate: boolean; onCreate: (payload: Record<string, string>) => Promise<void> }) {
  const [title, setTitle] = useState(""); const [owner, setOwner] = useState(""); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const submit = async (event: FormEvent) => { event.preventDefault(); setSaving(true); setError(""); try { await onCreate({ title, decisionOwner: owner }); setTitle(""); setOwner(""); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not record decision"); } finally { setSaving(false); } };
  return <section className="panel-content"><header><div><h2>Live decisions</h2><p>{canCreate ? "You can review and record meeting outcomes" : "The host or Outcome Manager records meeting outcomes"}</p></div></header>{canCreate ? <form className="live-form" onSubmit={submit}><label>Decision<textarea value={title} onChange={(event) => setTitle(event.target.value)} placeholder="The team agreed to…" required /></label><label>Decision owner <small>optional</small><input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="Defaults to creator" /></label>{error ? <p className="form-error">{error}</p> : null}<button className="btn btn-primary full" disabled={saving}>{saving ? <LoaderCircle className="spin" size={16} /> : <Gavel size={16} />} Record decision</button></form> : <div className="outcome-manager-readonly"><Award size={16} /><span><strong>View-only outcomes</strong><small>The host can appoint you as Outcome Manager.</small></span></div>}<div className="live-list decisions">{decisions.length ? decisions.map((decision) => <article key={decision.id}><span className="decision-live-icon"><Gavel size={16} /></span><div><strong>{decision.title}{decision.createdByName === "VaartaX AI" ? <em className="ai-created"><Sparkles size={10} /> AI recorded</em> : null}</strong><p>Decision owner: {decision.decisionOwner}</p></div></article>) : <EmptyLive icon={Gavel} title="No decisions yet" text="AI will record a decision when the transcript contains clear agreement." />}</div></section>;
}

function AiPanel({ enabled, endpoint }: { enabled: boolean; endpoint: string }) {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState("");
  const [documents, setDocuments] = useState<Array<{id:string;fileName:string;status:string}>>([]);
  const [uploading, setUploading] = useState(false);
  const [documentError, setDocumentError] = useState("");
  const [documentNotice, setDocumentNotice] = useState("");

  const loadDocuments = async () => {
    const response = await fetch("/api/company-brain/documents", { cache: "no-store" });
    const body = await safeJson<{documents?: Array<{id:string;fileName:string;status:string}>;error?:string}>(response);
    if (!response.ok) throw new Error(body.error ?? "Could not load Company Brain documents");
    setDocuments(body.documents ?? []);
  };

  useEffect(() => {
    let active = true;
    if (!enabled) { setHistoryLoading(false); return; }
    void (async () => {
      try {
        await loadDocuments();
        const response = await fetch(endpoint, { cache: "no-store" });
        const body = await safeJson<{ messages?: Array<{ role: string; content: string }> ; error?: string }>(response);
        if (!response.ok) throw new Error(body.error ?? "Could not load private copilot history");
        if (active) setMessages((body.messages ?? []).filter((item) => item.role === "user" || item.role === "assistant").map((item) => ({ role: item.role as "user" | "assistant", text: item.content })));
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load copilot history");
      } finally { if (active) setHistoryLoading(false); }
    })();
    return () => { active = false; };
  }, [enabled, endpoint]);

  const uploadDocument = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const file = (form.elements.namedItem("companyDocument") as HTMLInputElement | null)?.files?.[0];
    if (!file) return;
    setUploading(true); setDocumentError(""); setDocumentNotice("");
    try {
      const data = new FormData(); data.append("file", file);
      const response = await fetch("/api/company-brain/documents", { method: "POST", body: data });
      const body = await safeJson<{document?:{fileName:string};error?:string}>(response);
      if (!response.ok) throw new Error(body.error ?? "Could not upload document");
      await loadDocuments();
      form.reset();
      setDocumentNotice("Document indexed successfully. You can now ask the copilot about it.");
    } catch (cause) {
      setDocumentError(cause instanceof Error ? cause.message : "Document upload failed");
    } finally { setUploading(false); }
  };

  const deleteDocument = async (id: string) => {
    setDocumentError(""); setDocumentNotice("");
    try {
      const response = await fetch("/api/company-brain/documents?id=" + encodeURIComponent(id), { method: "DELETE" });
      const body = await safeJson<{error?:string}>(response);
      if (!response.ok) throw new Error(body.error ?? "Could not remove document");
      setDocuments((current) => current.filter((item) => item.id !== id));
      setDocumentNotice("Document removed from Company Brain.");
    } catch (cause) {
      setDocumentError(cause instanceof Error ? cause.message : "Document removal failed");
    }
  };

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    if (!question.trim() || !enabled || loading) return;
    const value = question.trim();
    setQuestion("");
    setMessages((current) => [...current, { role: "user", text: value }]);
    setLoading(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: value }) });
      const body = await safeJson<{ answer?: string; error?: string }>(response);
      if (!response.ok) throw new Error(body.error ?? "Copilot unavailable");
      setMessages((current) => [...current, { role: "assistant", text: body.answer ?? "I could not generate an answer." }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Copilot unavailable");
    } finally { setLoading(false); }
  };

  return <section className="panel-content ai-panel">
    <header><div><h2>Private meeting copilot</h2><p>Personal answers grounded in meeting activity and your company knowledge</p></div><span className="ai-badge"><Sparkles size={13} /> AI</span></header>
    {!enabled ? <EmptyLive icon={ShieldCheck} title="Sign in to use your private copilot" text="Your copilot conversation is private to your signed-in account. Other participants cannot see your questions or answers." /> : <>
      <div className="chat-feed">
        {historyLoading ? <article className="assistant"><span><Bot size={15} /></span><p><LoaderCircle className="spin" size={15} /> Loading your private history…</p></article> : null}
        {messages.length ? messages.map((message, index) => <article className={message.role} key={`${message.role}-${index}`}><span>{message.role === "assistant" ? <Bot size={15} /> : <UserRound size={15} />}</span><p>{message.text}</p></article>) : !historyLoading ? <div className="ai-welcome"><span><Bot size={25} /></span><h3>Your meeting copilot</h3><p>Ask what was decided, what you own, or what your company documents say about a topic.</p></div> : null}
        {loading ? <article className="assistant"><span><Bot size={15} /></span><p><LoaderCircle className="spin" size={15} /> Checking the meeting record and Company Brain…</p></article> : null}
      </div>
      {error ? <p className="form-error ai-error">{error}</p> : null}
      <form className="live-composer" onSubmit={ask}><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask your private copilot…" maxLength={800} /><button disabled={loading || !question.trim()} aria-label="Ask copilot"><Send size={17} /></button></form>
      <section className="company-brain-connect">
        <header><div><h3>Company Brain</h3><p>Add documents the copilot can search. No external account connection is needed.</p></div></header>
        <form className="live-form" onSubmit={uploadDocument}>
          <label>Upload a knowledge file<input name="companyDocument" type="file" accept=".txt,.md,.markdown,.csv,.json,text/plain,text/markdown,text/csv,application/json" required /></label>
          <small>TXT, Markdown, CSV or JSON · maximum 8 MB. PDF and Word extraction are not enabled yet.</small>
          <button className="btn btn-primary full" disabled={uploading}>{uploading ? <LoaderCircle className="spin" size={16}/> : <Plus size={16}/>} Add to Company Brain</button>
        </form>
        {documentError ? <p className="form-error">{documentError}</p> : null}
        {documentNotice ? <p className="ai-privacy-note">{documentNotice}</p> : null}
        <div className="live-list">{documents.length ? documents.map((document) => <article key={document.id}><span className="live-check"><CheckSquare2 size={16}/></span><div><strong>{document.fileName}</strong><small>Indexed for your copilot</small></div><button className="vx-icon" type="button" onClick={() => void deleteDocument(document.id)} aria-label="Remove document"><Trash2 size={15}/></button></article>) : <EmptyLive icon={Bot} title="No company sources yet" text="Upload a supported file here, then ask the copilot about its contents."/>}</div>
      </section>
      <p className="ai-privacy-note">Private to your account · Your company sources are not shared with other organisations.</p>
    </>}
  </section>;
}

function LiveChatPanel({ messages, currentParticipantId, value, setValue, onSend, onSendContent }: { messages: LiveMessage[]; currentParticipantId: string; value: string; setValue: (value: string) => void; onSend: (event: FormEvent) => void; onSendContent: (content: string) => Promise<void> }) {
  const [pollOpen, setPollOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const polls = messages.map(parsePollMessage).filter((poll): poll is PollMessage => Boolean(poll));
  const votes = messages.map(parsePollVote).filter((vote): vote is PollVote => Boolean(vote));
  const regularMessages = messages.filter((message) => !message.content.startsWith(POLL_PREFIX) && !message.content.startsWith(POLL_VOTE_PREFIX));
  const createPoll = async (event: FormEvent) => {
    event.preventDefault();
    const cleanOptions = options.map((option) => option.trim()).filter(Boolean);
    if (!question.trim() || cleanOptions.length < 2) return;
    await onSendContent(`${POLL_PREFIX}${JSON.stringify({ id: crypto.randomUUID(), question: question.trim(), options: cleanOptions.slice(0, 6) })}`);
    setQuestion(""); setOptions(["", ""]); setPollOpen(false);
  };
  return <section className="panel-content"><header><div><h2>Meeting chat</h2><p>Messages and polls are visible to everyone</p></div><button className={`poll-trigger ${pollOpen ? "active" : ""}`} onClick={() => setPollOpen((open) => !open)}><BarChart3 size={14} /> Poll</button></header>{pollOpen ? <form className="poll-builder" onSubmit={createPoll}><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a question" maxLength={180} required />{options.map((option, index) => <input key={index} value={option} onChange={(event) => setOptions((current) => current.map((item, optionIndex) => optionIndex === index ? event.target.value : item))} placeholder={`Option ${index + 1}`} maxLength={100} required={index < 2} />)}<div><button type="button" onClick={() => setOptions((current) => current.length < 6 ? [...current, ""] : current)} disabled={options.length >= 6}><Plus size={13} /> Add option</button><button className="btn btn-primary compact">Create poll</button></div></form> : null}<div className="room-chat-feed">{polls.map((poll) => <PollCard key={poll.message.id} poll={poll} votes={votes.filter((vote) => vote.pollId === poll.data.id)} currentParticipantId={currentParticipantId} onVote={(option) => onSendContent(`${POLL_VOTE_PREFIX}${JSON.stringify({ pollId: poll.data.id, option })}`)} />)}{regularMessages.length ? regularMessages.map((message) => <article className={message.participantId === currentParticipantId ? "mine" : ""} key={message.id}><div><strong>{message.participantId === currentParticipantId ? "You" : message.senderName}</strong><time>{formatTime(message.createdAt)}</time></div><p>{message.content}</p></article>) : !polls.length ? <EmptyLive icon={MessageCircle} title="No messages yet" text="Start a live conversation or create a poll for everyone." /> : null}</div><form className="live-composer" onSubmit={onSend}><input value={value} onChange={(event) => setValue(event.target.value)} maxLength={1000} placeholder="Message everyone…" /><button aria-label="Send chat message"><Send size={17} /></button></form></section>;
}

function LiveTranslationPopover({ enabled, status, language, speakerCount, onLanguage, onToggle, onClose }: {
  enabled: boolean;
  status: TranslationStatus;
  language: LiveTranslationLanguageCode;
  speakerCount: number;
  onLanguage: (language: LiveTranslationLanguageCode) => void;
  onToggle: () => void;
  onClose: () => void;
}) {
  const statusLabel = status === "connecting" ? "Connecting" : status === "live" ? "Live" : status === "needs-key" ? "Gemini key needed" : status === "error" ? "Unavailable" : "Off";
  return <section className="translation-popover" aria-label="Live voice translation settings">
    <header><div><Languages size={19} /><span><strong>Live voice translation</strong><small>English is the default listening language</small></span></div><button className="vx-icon" onClick={onClose} aria-label="Close translation settings"><X size={17} /></button></header>
    <div className="translation-settings">
      <label><span>Listen in</span><select value={language} onChange={(event) => onLanguage(event.target.value as LiveTranslationLanguageCode)}>{LIVE_TRANSLATION_LANGUAGES.map(([code, label]) => <option value={code} key={code}>{label}</option>)}</select></label>
      <div className={`translation-state ${status}`}><span><i /> {statusLabel}</span><small>{enabled ? speakerCount ? `${speakerCount} opted-in speaker${speakerCount === 1 ? "" : "s"} connected` : "Waiting for an opted-in speaker" : `${LIVE_TRANSLATION_LANGUAGES.length} supported languages available`}</small></div>
      <button className={`translation-toggle ${enabled ? "enabled" : ""}`} onClick={onToggle} disabled={status === "connecting"}><span><strong>{enabled ? "Stop translation" : "Start live translation"}</strong><small>{enabled ? `Listening in ${languageName(language)}` : "Translate other speakers for me"}</small></span><i /></button>
      <div className="translation-disclosure"><ShieldCheck size={16} /><p><strong>Consent-based voice preservation</strong>Only participants who opt in are sent to Gemini. The preview aims to preserve the speaker&apos;s voice, but voice identity may sometimes shift.</p></div>
    </div>
  </section>;
}
function ParticipantDrawer({
  participants,
  currentParticipantId,
  canHost,
  onAllowTalk,
  onAssignOutcomeManager,
  onClose,
}: {
  participants: Participant[];
  currentParticipantId: string;
  canHost: boolean;
  onAllowTalk: (id: string) => Promise<void>;
  onAssignOutcomeManager: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <section className="participants-drawer">
      <header>
        <div>
          <Users size={19} />
          <span>
            <strong>Participants</strong>
            <small>{participants.length} in this meeting</small>
          </span>
        </div>
        <button className="vx-icon" onClick={onClose}><X size={17} /></button>
      </header>

      <div className="participants-drawer-list">
        {[...participants]
          .sort((a, b) => Number(b.handRaised) - Number(a.handRaised) || Number(b.isHost) - Number(a.isHost))
          .map((person) => (
            <article key={person.id}>
              <span className="profile-initials">{initials(person.displayName)}</span>
              <div>
                <strong>
                  {person.displayName}
                  {person.isHost ? <em className="participant-role host-role">Host</em> : null}
                  {person.isOutcomeManager ? <em className="participant-role outcome-role"><Award size={11} /> Outcome Manager</em> : null}
                  {person.id === currentParticipantId ? " (You)" : ""}
                  {person.handRaised ? <em className="raised-hand-label"><Hand size={12} /> Hand raised</em> : null}
                  {person.away ? <em className="away-label"><Coffee size={12} /> Away</em> : null}
                </strong>
                <small>
                  {person.away ? "Not currently at the meeting" : `${person.micOn ? "Mic on" : "Muted"} · ${person.cameraOn ? "Camera on" : "Camera off"}`}
                </small>
              </div>
              {canHost && person.handRaised ? <button className="allow-talk" onClick={() => void onAllowTalk(person.id)}><Hand size={14} /> Allow to speak</button> : null}
              {canHost && !person.isHost ? <button className={`assign-outcome-manager ${person.isOutcomeManager ? "active" : ""}`} onClick={() => void onAssignOutcomeManager(person.id)} disabled={person.isOutcomeManager}><Award size={14} /> {person.isOutcomeManager ? "Current manager" : "Make manager"}</button> : null}
            </article>
          ))}
      </div>
    </section>
  );
}

function PostMeetingExperience({ room, participantName, onTaskResponse }: { room: RoomData; participantName: string; onTaskResponse: (taskId: string, response: "accepted" | "review") => Promise<void> }) {
  const [step, setStep] = useState<"tasks" | "decisions">("tasks");
  const [busyTaskId, setBusyTaskId] = useState("");
  const [error, setError] = useState("");
  const viewerEmail = room.viewer?.email.trim().toLocaleLowerCase() ?? "";
  const viewerNames = [participantName, room.viewer?.displayName ?? ""].map(normalize).filter(Boolean);
  const assignedTasks = room.tasks.filter((task) => {
    if (task.status === "dismissed" || task.status === "suggested") return false;
    if (task.assigneeEmail && viewerEmail) return task.assigneeEmail.trim().toLocaleLowerCase() === viewerEmail;
    return viewerNames.includes(normalize(task.assignee));
  });
  const pendingTasks = assignedTasks.filter((task) => task.status === "pending_acceptance");
  const respond = async (taskId: string, response: "accepted" | "review") => {
    setBusyTaskId(taskId); setError("");
    try { await onTaskResponse(taskId, response); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Your response could not be saved"); }
    finally { setBusyTaskId(""); }
  };

  return <main className="post-meeting-shell">
    <div className="post-meeting-glow" />
    <header><VaartaXBrand priority /><span><Check size={16} /> Meeting completed</span></header>
    <section className="post-meeting-card">
      <div className="post-meeting-progress" aria-label="Post-meeting review progress">
        <span className={step === "tasks" ? "active" : "complete"}><i>{step === "tasks" ? "1" : <Check size={13} />}</i> Your tasks</span>
        <b />
        <span className={step === "decisions" ? "active" : ""}><i>2</i> Decisions</span>
      </div>
      {step === "tasks" ? <>
        <div className="post-meeting-heading"><span><CheckSquare2 size={22} /></span><div><small>{room.meeting.title}</small><h1>Your assigned tasks</h1><p>Accept each task or request a review before continuing.</p></div></div>
        <div className="post-task-list">{assignedTasks.length ? assignedTasks.map((task) => <article key={task.id}>
          <div><strong>{task.title}</strong><p><Clock3 size={14} /> {formatPostMeetingDeadline(task.deadline)}</p><small>Assigned by {task.createdByName || "meeting Outcome Manager"}</small></div>
          {task.status === "pending_acceptance" ? <div><button className="accept" disabled={busyTaskId === task.id} onClick={() => void respond(task.id, "accepted")}><Check size={15} /> Accept</button><button disabled={busyTaskId === task.id} onClick={() => void respond(task.id, "review")}><RefreshCw size={15} /> Request review</button></div> : <em className={`post-task-status ${task.status}`}>{task.status === "accepted" ? "Accepted" : task.status === "changes_requested" ? "Review requested" : task.status.replaceAll("_", " ")}</em>}
        </article>) : <div className="post-meeting-empty"><CheckSquare2 size={25} /><strong>No tasks assigned to you</strong><p>You can continue to review the meeting decisions.</p></div>}</div>
        {error ? <p className="post-meeting-error">{error}</p> : null}
        <footer><span>{pendingTasks.length ? `${pendingTasks.length} task response${pendingTasks.length === 1 ? "" : "s"} remaining` : "Your task review is complete"}</span><button className="btn btn-primary" disabled={pendingTasks.length > 0 || Boolean(busyTaskId)} onClick={() => setStep("decisions")}>Continue to decisions <ArrowRight size={16} /></button></footer>
      </> : <>
        <div className="post-meeting-heading"><span><Gavel size={22} /></span><div><small>{room.meeting.title}</small><h1>Meeting decisions</h1><p>All confirmed decisions recorded during this meeting.</p></div></div>
        <div className="post-decision-list">{room.decisions.length ? room.decisions.map((decision) => <article key={decision.id}><span><Gavel size={17} /></span><div><strong>{decision.title}</strong><p><UserRound size={14} /> Finalized by {decision.decisionOwner || decision.createdByName || "Meeting participants"}</p><small><Clock3 size={13} /> {formatDecisionMoment(decision)}</small></div></article>) : <div className="post-meeting-empty"><Gavel size={25} /><strong>No confirmed decisions</strong><p>No decisions were finalized during this meeting.</p></div>}</div>
        <footer><button className="btn btn-glass" onClick={() => setStep("tasks")}>Back to tasks</button><Link className="btn btn-primary" href="/"><Home size={16} /> Go to home</Link></footer>
      </>}
    </section>
  </main>;
}

function formatDecisionMoment(decision: RoomDecision) {
  if (decision.sourceTimestamp && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(decision.sourceTimestamp)) return `Meeting timestamp ${decision.sourceTimestamp}`;
  return `Recorded ${formatDateTime(decision.createdAt)}`;
}

function formatPostMeetingDeadline(deadline: string | null) {
  if (!deadline) return "No deadline assigned";
  const parsed = toUtcDate(deadline);
  return Number.isNaN(parsed.getTime()) ? deadline : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

function HostMediaControls({ participants, waitingParticipants, onAdmit, currentParticipantId, micOn, cameraOn, onToggleMyMic, onToggleMyCamera, onControl, onRemove, onClose }: { participants: Participant[]; waitingParticipants: Participant[]; onAdmit: (id: string) => Promise<void>; currentParticipantId: string; micOn: boolean; cameraOn: boolean; onToggleMyMic: () => Promise<void>; onToggleMyCamera: () => Promise<void>; onControl: (target: string, command: "mute" | "camera_off" | "request_unmute" | "request_camera_on") => Promise<void>; onRemove: (id: string) => Promise<void>; onClose: () => void }) {
  const others = participants.filter((person) => person.id !== currentParticipantId).sort((a, b) => Number(b.handRaised) - Number(a.handRaised));
  return <section className="host-controls-popover"><header><div><UserCog size={19} /><span><strong>Host media controls</strong><small>Manage active participants</small></span></div><button className="vx-icon" onClick={onClose} aria-label="Close host controls"><X size={17} /></button></header>{waitingParticipants.length ? <div className="waiting-participant-list"><strong>Waiting for admission</strong><div className="waiting-bulk-controls"><button onClick={() => void Promise.all(waitingParticipants.map((person) => onControl(person.id, "mute")))}><MicOff size={13} /> Mute all before admitting</button><button onClick={() => void Promise.all(waitingParticipants.map((person) => onControl(person.id, "camera_off")))}><CameraOff size={13} /> Cameras off before admitting</button></div>{waitingParticipants.map((person) => <article key={person.id}><span className="profile-initials">{initials(person.displayName)}</span><div><strong>{person.displayName}</strong><small>Waiting room · {person.micOn ? "Mic on" : "Muted"} · {person.cameraOn ? "Camera on" : "Camera off"}</small></div><div className="waiting-actions"><button className="media-icon" onClick={() => void onControl(person.id, person.micOn ? "mute" : "request_unmute")} aria-label={person.micOn ? `Mute ${person.displayName}` : `Ask ${person.displayName} to unmute`}>{person.micOn ? <Mic size={14} /> : <MicOff size={14} />}</button><button className="media-icon" onClick={() => void onControl(person.id, person.cameraOn ? "camera_off" : "request_camera_on")} aria-label={person.cameraOn ? `Switch off ${person.displayName}'s camera` : `Ask ${person.displayName} to switch on camera`}>{person.cameraOn ? <Camera size={14} /> : <CameraOff size={14} />}</button><button className="btn btn-primary compact" onClick={() => void onAdmit(person.id)}>Admit</button></div></article>)}</div> : null}<div className="host-own-controls"><span><strong>My microphone and camera</strong><small>Control your own devices separately</small></span><button className={`media-chip ${micOn ? "on" : "off"}`} onClick={() => void onToggleMyMic()}>{micOn ? <Mic size={14} /> : <MicOff size={14} />}{micOn ? "Mute me" : "Unmute me"}</button><button className={`media-chip ${cameraOn ? "on" : "off"}`} onClick={() => void onToggleMyCamera()}>{cameraOn ? <Camera size={14} /> : <CameraOff size={14} />}{cameraOn ? "Camera off" : "Camera on"}</button></div>{others.length ? <><div className="host-all-controls"><button onClick={() => void onControl("all", "mute")}><MicOff size={15} /> Mute everyone</button><button onClick={() => void onControl("all", "request_unmute")}><Mic size={15} /> Ask all to unmute</button><button onClick={() => void onControl("all", "camera_off")}><CameraOff size={15} /> Cameras off</button><button onClick={() => void onControl("all", "request_camera_on")}><Camera size={15} /> Ask cameras on</button></div><div className="host-participant-list">{others.map((person) => <article key={person.id}><span className="profile-initials">{initials(person.displayName)}</span><div><strong>{person.displayName}</strong><small>{person.micOn ? "Mic on" : "Muted"} · {person.cameraOn ? "Camera on" : "Camera off"}</small></div><button className="media-icon" onClick={() => void onControl(person.id, person.micOn ? "mute" : "request_unmute")} aria-label={person.micOn ? `Mute ${person.displayName}` : `Ask ${person.displayName} to unmute`}>{person.micOn ? <Mic size={15} /> : <MicOff size={15} />}</button><button className="media-icon" onClick={() => void onControl(person.id, person.cameraOn ? "camera_off" : "request_camera_on")} aria-label={person.cameraOn ? `Switch off ${person.displayName}'s camera` : `Ask ${person.displayName} to switch on camera`}>{person.cameraOn ? <Camera size={15} /> : <CameraOff size={15} />}</button><button className="media-icon remove-participant" onClick={() => void onRemove(person.id)} aria-label={`Remove ${person.displayName}`}><Trash2 size={15} /></button></article>)}</div></> : <div className="host-controls-empty"><Users size={22} /><p>Participant controls will appear when someone joins.</p></div>}<footer>VaartaX can mute or switch off cameras immediately. Browsers require each participant to approve turning a microphone or camera back on, so those controls send a compulsory prompt before entry or during the meeting.</footer></section>;
}

function SharedWhiteboard({ strokes, updatedBy, onStroke, onClear, onClose }: { strokes: WhiteboardStroke[]; updatedBy: string | null; onStroke: (stroke: WhiteboardStroke) => Promise<void>; onClear: () => Promise<void>; onClose: () => Promise<void> }) {
  const [draft, setDraft] = useState<Array<{ x: number; y: number }>>([]);
  const [color, setColor] = useState("#8b5cf6");
  const board = useRef<SVGSVGElement | null>(null);
  const point = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = board.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    return { x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) };
  };
  const begin = (event: ReactPointerEvent<SVGSVGElement>) => { event.currentTarget.setPointerCapture(event.pointerId); setDraft([point(event)]); };
  const move = (event: ReactPointerEvent<SVGSVGElement>) => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) return; setDraft((current) => [...current, point(event)].slice(-500)); };
  const finish = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDraft((current) => { if (current.length > 1) void onStroke({ id: newParticipantId(), color, width: 4, points: current }); return []; });
  };
  const polyline = (points: Array<{ x: number; y: number }>) => points.map((item) => `${item.x * 1000},${item.y * 600}`).join(" ");
  return <section className="shared-whiteboard" aria-label="Shared meeting whiteboard"><header><div><PenLine size={18} /><span><strong>Shared whiteboard</strong><small>{updatedBy ? `${updatedBy} is collaborating` : "Visible to everyone"}</small></span></div><div className="board-tools">{["#8b5cf6", "#ef4444", "#22c55e", "#2563eb", "#111827"].map((option) => <button key={option} className={color === option ? "active" : ""} style={{ background: option }} onClick={() => setColor(option)} aria-label={`Use ${option}`} />)}<button className="board-icon" onClick={() => void onClear()} aria-label="Clear whiteboard"><Trash2 size={16} /></button><button className="board-icon" onClick={() => void onClose()} aria-label="Close whiteboard for everyone"><X size={17} /></button></div></header><svg ref={board} viewBox="0 0 1000 600" preserveAspectRatio="none" onPointerDown={begin} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}>{strokes.map((stroke) => <polyline key={stroke.id} points={polyline(stroke.points)} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}{draft.length > 1 ? <polyline points={polyline(draft)} fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /> : null}</svg></section>;
}

function RemoteVideo({ stream, name, muted = false, translating = false, pinned = false, active = false, onPin, isScreen = false }: { stream: MediaStream; name: string; muted?: boolean; translating?: boolean; pinned?: boolean; active?: boolean; onPin?: () => void; isScreen?: boolean }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.srcObject = stream;
    void ref.current.play().catch(() => undefined);
    return () => { if (ref.current) ref.current.srcObject = null; };
  }, [stream]);
  return <div className={`video-tile ${isScreen ? "shared-content" : ""} ${pinned ? "main-focus pinned" : ""} ${active ? "active-speaker" : ""}`}><video ref={ref} autoPlay playsInline muted={muted} /><span>{name}{translating ? " · Translating voice" : ""}</span>{onPin ? <button className={`pin-tile ${pinned ? "active" : ""}`} onClick={onPin}>{pinned ? "Unpin" : "Pin"}</button> : null}</div>;
}
function ParticipantVideoPlaceholder({ name }: { name: string }) { return <div className="video-tile participant-placeholder"><div className="camera-placeholder"><span>{initials(name)}</span><CameraOff size={20} /></div><span>{name} · Camera off or connecting</span></div>; }
function EmptyLive({ icon: Icon, title, text }: { icon: typeof Radio; title: string; text: string }) { return <div className="empty-live"><Icon size={23} /><strong>{title}</strong><p>{text}</p></div>; }
function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "VX"; }
function normalize(value: string) { return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
function toUtcDate(value: string) {
  // D1/SQLite's CURRENT_TIMESTAMP produces "YYYY-MM-DD HH:MM:SS" — UTC time
  // with no timezone marker. Without a marker, JS parses it as *local* time,
  // silently shifting every timestamp by the viewer's UTC offset. Normalize
  // to an explicit UTC ISO string before parsing.
  const isSqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value);
  return new Date(isSqliteUtc ? `${value.replace(" ", "T")}Z` : value);
}
function formatDateTime(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(toUtcDate(value)); }
function formatTime(value: string) { return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(toUtcDate(value)); }
function formatRecordingDuration(seconds: number) { const hours = Math.floor(seconds / 3600); const minutes = Math.floor((seconds % 3600) / 60); const remaining = seconds % 60; return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`; }
function languageName(code: LiveTranslationLanguageCode) { return LIVE_TRANSLATION_LANGUAGES.find(([value]) => value === code)?.[1] ?? "English"; }
function base64ToBytes(value: string) { const binary = atob(value); const bytes = new Uint8Array(binary.length); for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index); return bytes; }
function pcm16ToBase64(samples: number[]) { const buffer = new ArrayBuffer(samples.length * 2); const view = new DataView(buffer); samples.forEach((sample, index) => view.setInt16(index * 2, Math.max(-32768, Math.min(32767, Math.round(sample * (sample < 0 ? 32768 : 32767)))), true)); const bytes = new Uint8Array(buffer); let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary); }
function downsampleAudio(input: Float32Array, sourceRate: number, targetRate: number) {
  if (sourceRate <= targetRate) return new Float32Array(input);
  const ratio = sourceRate / targetRate;
  const output = new Float32Array(Math.max(1, Math.round(input.length / ratio)));
  for (let outputIndex = 0; outputIndex < output.length; outputIndex += 1) {
    const start = Math.floor(outputIndex * ratio);
    const end = Math.min(input.length, Math.floor((outputIndex + 1) * ratio));
    let total = 0;
    for (let inputIndex = start; inputIndex < end; inputIndex += 1) total += input[inputIndex];
    output[outputIndex] = total / Math.max(1, end - start);
  }
  return output;
}
function countdown(milliseconds: number) { const seconds = Math.max(0, Math.ceil(milliseconds / 1000)); const hours = Math.floor(seconds / 3600); const minutes = Math.floor((seconds % 3600) / 60); return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`; }
function newParticipantId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `p_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function newParticipantSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}
function mergeById<T extends { id: string }>(current: T[], incoming: T[]) {
  const known = new Set(current.map((item) => item.id));
  return [...current, ...incoming.filter((item) => !known.has(item.id))];
}
