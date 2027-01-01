import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import type { CivicMessagePhoto, P2pSignalRecord } from '../types/civic';

const REGISTRY_ID = 'main';
const CHUNK_SIZE = 16 * 1024; // 16 KB chunks over WebRTC DataChannel
export const MAX_P2P_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB max direct transfer
const READY_STALE_MS = 45_000;
const READY_HEARTBEAT_MS = 15_000;

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export interface ReceivedDirectPhoto {
  id: string;
  senderCitizenDocId: string;
  senderUsername: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  objectUrl: string; // In-memory Blob URL — NEVER stored on server
  receivedAtIso: string;
  isMine: boolean;
}

export type DirectLinkState =
  | 'off'
  | 'waiting_peer'
  | 'connecting'
  | 'connected'
  | 'failed';

interface PhotoHeaderPacket {
  type: 'photo_start';
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  totalChunks: number;
}

interface PhotoDonePacket {
  type: 'photo_end';
  id: string;
}

function makeSignalId(threadId: string, kind: string, senderCz: string, suffix = ''): string {
  const safeThread = threadId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
  const safeSender = senderCz.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30);
  const base = `${safeThread}_${kind}_${safeSender}${suffix ? `_${suffix}` : ''}`;
  return base.slice(0, 120);
}

interface DirectChatMessagePacket {
  type: 'chat_msg';
  id: string;
  text?: string;
  photoInfo?: CivicMessagePhoto;
  createdAtIso: string;
}

interface DirectTypingPacket {
  type: 'chat_typing';
  typing: boolean;
}

interface DirectReactPacket {
  type: 'chat_react';
  msgId: string;
  emoji: string | null;
}

interface DirectKeySharePacket {
  type: 'chat_key_share';
  keyId: string;
  threadId: string;
  scope: 'cz' | 'device';
  rawKeyB64: string;
  createdAtIso: string;
  isSplitKey?: boolean;
  ownerCzDocId?: string;
}

interface DirectKeyAckPacket {
  type: 'chat_key_ack';
  keyId: string;
  threadId: string;
  deviceId?: string;
}

export interface DirectIncomingMessage {
  id: string;
  senderCitizenDocId: string;
  senderUsername: string;
  text?: string;
  photoInfo?: CivicMessagePhoto;
  createdAtIso: string;
}

export interface DirectIncomingKeyShare {
  keyId: string;
  threadId: string;
  scope: 'cz' | 'device';
  rawKeyB64: string;
  createdAtIso: string;
  isSplitKey?: boolean;
  ownerCzDocId?: string;
  senderCitizenDocId: string;
}

export interface DirectPhotoSessionCallbacks {
  onStateChange: (state: DirectLinkState, detail?: string) => void;
  onPeerReadyChange: (ready: boolean) => void;
  onTransferProgress: (info: { direction: 'send' | 'receive'; fileName: string; pct: number } | null) => void;
  onPhotoReceived: (photo: ReceivedDirectPhoto) => void;
  onDirectMessageReceived?: (msg: DirectIncomingMessage) => void;
  onDirectTypingChange?: (typing: boolean) => void;
  onDirectReactionReceived?: (info: { msgId: string; emoji: string | null; senderCitizenDocId: string }) => void;
  onDirectKeyReceived?: (info: DirectIncomingKeyShare) => void;
  onDirectKeyAcked?: (info: { keyId: string; threadId: string; deviceId?: string; senderCitizenDocId: string }) => void;
  onError: (message: string) => void;
}

const createdSignalPaths = new Set<string>();

/**
 * Safely creates or updates a `p2pSignals` doc while preserving its immutable `createdAt`.
 * New docs MUST use `setDoc` first (calling `updateDoc` on a missing doc causes Firestore
 * rules to reject with `permission-denied` when evaluating `existing().participants`).
 */
async function upsertP2pSignalDoc(
  ref: ReturnType<typeof doc>,
  fields: Record<string, unknown>
): Promise<void> {
  const path = ref.path;
  if (createdSignalPaths.has(path)) {
    try {
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
      return;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'not-found' || code === 'permission-denied') {
        createdSignalPaths.delete(path);
        await setDoc(ref, {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdSignalPaths.add(path);
        return;
      }
      throw err;
    }
  }

  try {
    await setDoc(ref, {
      ...fields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    createdSignalPaths.add(path);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'permission-denied' || code === 'already-exists') {
      // Stale doc already exists from a previous session — update it without altering createdAt
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
      createdSignalPaths.add(path);
      return;
    }
    throw err;
  }
}

/**
 * Direct browser-to-browser WebRTC DataChannel photo transfer session.
 * Firestore (`p2pSignals`) is used strictly for ephemeral SDP/ICE/ready signaling
 * — zero image bytes or base64 data ever touch the server.
 */
export class DirectPhotoSession {
  private threadId: string;
  private myCz: string;
  private myName: string;
  private peerCz: string;
  private peerName: string;
  private callbacks: DirectPhotoSessionCallbacks;

  private active = false;
  private isOfferer: boolean;
  private peerReady = false;
  private sessionId: string;
  private peerSessionId: string | null = null;
  private sessionStartedAtMs = Date.now();
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private unsubSignals: (() => void) | null = null;
  private heartbeatTimer: number | null = null;
  private connectWatchdogTimer: number | null = null;
  private disconnectGraceTimer: number | null = null;
  private ownedSignalIds = new Set<string>();
  private processedSignalVersions = new Map<string, string>();
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];
  private offerSent = false;
  private answerSent = false;
  private retryCount = 0;
  private signalListenRetryTimer: number | null = null;
  private signalListenAttempts = 0;
  private incomingHeader: PhotoHeaderPacket | null = null;
  private incomingChunks: ArrayBuffer[] = [];
  private incomingBytes = 0;

  constructor(opts: {
    threadId: string;
    myCz: string;
    myName: string;
    peerCz: string;
    peerName: string;
    callbacks: DirectPhotoSessionCallbacks;
  }) {
    this.threadId = opts.threadId;
    this.myCz = opts.myCz.trim().toUpperCase();
    this.myName = opts.myName;
    this.peerCz = opts.peerCz.trim().toUpperCase();
    this.peerName = opts.peerName;
    this.callbacks = opts.callbacks;
    this.isOfferer = this.myCz < this.peerCz;
    this.sessionId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }

  private get participants(): string[] {
    return [this.myCz, this.peerCz].sort();
  }

  private async writeSignal(kind: P2pSignalRecord['kind'], payload: string, suffix = '') {
    const id = makeSignalId(this.threadId, kind, this.myCz, suffix);
    this.ownedSignalIds.add(id);
    const ref = doc(db, 'registries', REGISTRY_ID, 'p2pSignals', id);
    await upsertP2pSignalDoc(ref, {
      threadId: this.threadId,
      participants: this.participants,
      senderCitizenDocId: this.myCz,
      recipientCitizenDocId: this.peerCz,
      kind,
      payload: payload.slice(0, 8000),
      updatedAtIso: new Date().toISOString(),
    });
  }

  private makeReadyPayload(): string {
    return JSON.stringify({
      open: true,
      photoReady: true,
      name: this.myName,
      sessionId: this.sessionId,
    });
  }

  private clearWatchdog() {
    if (this.connectWatchdogTimer !== null) {
      window.clearTimeout(this.connectWatchdogTimer);
      this.connectWatchdogTimer = null;
    }
  }

  private clearDisconnectGrace() {
    if (this.disconnectGraceTimer !== null) {
      window.clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
  }

  private scheduleConnectWatchdog() {
    this.clearWatchdog();
    if (!this.active || !this.peerReady || this.isConnected) return;
    this.connectWatchdogTimer = window.setTimeout(() => {
      if (!this.active || !this.peerReady || this.isConnected) return;
      if (this.retryCount >= 3) {
        this.callbacks.onStateChange(
          'failed',
          'Direct peer link timed out. Both networks may block direct P2P — click Retry to try again.'
        );
        return;
      }
      this.retryCount += 1;
      void this.performReconnect();
    }, 10_000);
  }

  private async performReconnect() {
    if (!this.active) return;
    this.sessionId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.sessionStartedAtMs = Date.now();
    this.resetPeerConnection();
    this.callbacks.onStateChange('connecting', `Retrying direct link (${this.retryCount}/3)...`);
    try {
      await this.writeSignal('ready', this.makeReadyPayload());
    } catch {
      // non-fatal
    }
    if (this.peerReady && this.isOfferer && !this.offerSent && this.active) {
      void this.initiateOffer();
    } else if (this.peerReady) {
      this.scheduleConnectWatchdog();
    }
  }

  retry() {
    if (!this.active) return;
    this.retryCount = 0;
    this.processedSignalVersions.clear();
    void this.performReconnect();
  }

  async start(): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.sessionStartedAtMs = Date.now();
    this.retryCount = 0;
    this.callbacks.onStateChange('waiting_peer', 'Waiting for peer to open this chat and turn on P2P...');

    let readyOk = false;
    let lastReadyErr: unknown = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (!this.active) return;
      try {
        await this.writeSignal('ready', this.makeReadyPayload());
        readyOk = true;
        break;
      } catch (err) {
        lastReadyErr = err;
        const code = (err as { code?: string })?.code;
        if (code === 'permission-denied' && attempt < 3) {
          await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
          continue;
        }
        break;
      }
    }
    if (!readyOk) {
      const code = (lastReadyErr as { code?: string })?.code;
      this.callbacks.onStateChange(
        'failed',
        code ? `Could not announce ready status (${code}).` : 'Could not announce ready status.'
      );
      this.callbacks.onError('Could not start direct transfer signaling.');
      this.active = false;
      return;
    }

    this.heartbeatTimer = window.setInterval(() => {
      if (!this.active) return;
      void this.writeSignal('ready', this.makeReadyPayload()).catch(() => {
        // non-fatal
      });
    }, READY_HEARTBEAT_MS);

    this.attachSignalListener();
  }

  private attachSignalListener(): void {
    if (!this.active) return;
    this.unsubSignals?.();
    this.unsubSignals = null;
    const q = query(
      collection(db, 'registries', REGISTRY_ID, 'p2pSignals'),
      where('participants', 'array-contains', this.myCz)
    );

    this.unsubSignals = onSnapshot(
      q,
      (snap) => {
        this.signalListenAttempts = 0;
        if (!this.active) return;
        const now = Date.now();
        let foundFreshPeerReady = false;
        let detectedPeerSessionId: string | null = null;
        let latestReadyTs = -1;

        const pendingOffers: P2pSignalRecord[] = [];
        const pendingAnswers: P2pSignalRecord[] = [];
        const pendingIce: P2pSignalRecord[] = [];

        // First pass: discover latest peer ready + sessionId and group handshake signals
        for (const docSnap of snap.docs) {
          const data = docSnap.data() as P2pSignalRecord;
          if (data.threadId !== this.threadId) continue;
          const sender = (data.senderCitizenDocId || '').trim().toUpperCase();
          if (sender !== this.peerCz) continue;
          const ts = Date.parse(data.updatedAtIso || '');

          if (data.kind === 'ready') {
            if (Number.isFinite(ts) && now - ts < READY_STALE_MS) {
              let isPhotoReady = true;
              let sid: string | null = null;
              try {
                const parsed = JSON.parse(data.payload || '{}') as {
                  photoReady?: boolean;
                  sessionId?: string;
                };
                // Ignore open-only presence signals so WebRTC link waits until both turn on P2P
                if (parsed.photoReady === false) isPhotoReady = false;
                if (typeof parsed.sessionId === 'string' && parsed.sessionId.trim()) {
                  sid = parsed.sessionId.trim();
                }
              } catch {
                // legacy plain ready packet counts as photo-ready
              }
              if (isPhotoReady) {
                foundFreshPeerReady = true;
                if (ts >= latestReadyTs) {
                  latestReadyTs = ts;
                  detectedPeerSessionId = sid;
                }
              }
            }
            continue;
          }

          if (data.kind === 'bye') {
            const prev = this.processedSignalVersions.get(docSnap.id);
            if (prev === data.updatedAtIso) continue;
            this.processedSignalVersions.set(docSnap.id, data.updatedAtIso);
            if (Number.isFinite(ts) && ts >= this.sessionStartedAtMs - 5_000) {
              this.peerSessionId = null;
              this.resetPeerConnection();
            }
            continue;
          }

          const prevVer = this.processedSignalVersions.get(docSnap.id);
          if (prevVer === data.updatedAtIso) continue;

          // Ignore leftover signals from dead/prior sessions before we started
          if (Number.isFinite(ts) && ts < this.sessionStartedAtMs - 15_000) {
            this.processedSignalVersions.set(docSnap.id, data.updatedAtIso);
            continue;
          }

          const recordWithId = { ...data, id: docSnap.id };
          if (data.kind === 'offer') pendingOffers.push(recordWithId);
          else if (data.kind === 'answer') pendingAnswers.push(recordWithId);
          else if (data.kind === 'ice') pendingIce.push(recordWithId);
        }

        // If peer restarted with a new sessionId, reset our local connection cleanly
        if (
          detectedPeerSessionId &&
          this.peerSessionId &&
          detectedPeerSessionId !== this.peerSessionId
        ) {
          this.peerSessionId = detectedPeerSessionId;
          this.resetPeerConnection();
        } else if (detectedPeerSessionId) {
          this.peerSessionId = detectedPeerSessionId;
        }

        if (foundFreshPeerReady !== this.peerReady) {
          this.peerReady = foundFreshPeerReady;
          this.callbacks.onPeerReadyChange(foundFreshPeerReady);
          if (!foundFreshPeerReady) {
            this.peerSessionId = null;
            this.clearWatchdog();
            this.clearDisconnectGrace();
            this.resetPeerConnection();
            this.callbacks.onStateChange(
              'waiting_peer',
              `Waiting for ${this.peerName} to open this chat and turn on P2P...`
            );
          }
        }

        if (!foundFreshPeerReady) return;

        // If we are offerer and haven't sent an offer yet, initiate first
        if (this.isOfferer && !this.offerSent && this.active) {
          void this.initiateOffer();
        } else if (!this.isOfferer && !this.isConnected && !this.answerSent) {
          this.callbacks.onStateChange('connecting', 'Connecting directly to peer...');
          this.scheduleConnectWatchdog();
        }

        const matchesSession = (rawPayload: string, kind: 'offer' | 'answer' | 'ice'): boolean => {
          try {
            const parsed = JSON.parse(rawPayload) as { sessionId?: string; targetSessionId?: string };
            if (this.peerSessionId && parsed.sessionId && parsed.sessionId !== this.peerSessionId) {
              return false;
            }
            if (
              (kind === 'answer' || kind === 'ice') &&
              parsed.targetSessionId &&
              parsed.targetSessionId !== this.sessionId
            ) {
              return false;
            }
          } catch {
            // allow legacy format
          }
          return true;
        };

        // Process offers (answerer) before ICE
        if (!this.isOfferer) {
          for (const rec of pendingOffers) {
            if (!rec.id) continue;
            this.processedSignalVersions.set(rec.id, rec.updatedAtIso);
            if (!matchesSession(rec.payload, 'offer')) continue;
            void this.handleIncomingOffer(rec.payload);
          }
        } else {
          for (const rec of pendingAnswers) {
            if (!rec.id) continue;
            this.processedSignalVersions.set(rec.id, rec.updatedAtIso);
            if (!matchesSession(rec.payload, 'answer')) continue;
            void this.handleIncomingAnswer(rec.payload);
          }
        }

        for (const rec of pendingIce) {
          if (!rec.id) continue;
          this.processedSignalVersions.set(rec.id, rec.updatedAtIso);
          if (!matchesSession(rec.payload, 'ice')) continue;
          void this.handleIncomingIce(rec.payload);
        }
      },
      (err) => {
        if (!this.active) return;
        const code = (err as { code?: string })?.code;
        if (code === 'permission-denied' && this.signalListenAttempts < 8) {
          this.signalListenAttempts += 1;
          if (this.signalListenRetryTimer !== null) {
            window.clearTimeout(this.signalListenRetryTimer);
          }
          this.signalListenRetryTimer = window.setTimeout(() => {
            this.signalListenRetryTimer = null;
            this.attachSignalListener();
          }, Math.min(1000 * this.signalListenAttempts, 4000));
          return;
        }
        this.clearWatchdog();
        this.callbacks.onStateChange('failed', 'Signaling channel disconnected.');
      }
    );
  }

  private ensurePeerConnection(): RTCPeerConnection {
    if (this.pc) return this.pc;
    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.pc = pc;

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.active) {
        const rand = Math.random().toString(36).slice(2, 7);
        void this.writeSignal(
          'ice',
          JSON.stringify({
            candidate: ev.candidate.toJSON(),
            sessionId: this.sessionId,
            targetSessionId: this.peerSessionId || undefined,
          }),
          rand
        ).catch(() => {
          // ignore
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (!this.active) return;
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        this.clearDisconnectGrace();
        if (this.dc?.readyState === 'open') {
          this.clearWatchdog();
          this.retryCount = 0;
          this.callbacks.onStateChange(
            'connected',
            'Direct P2P link open · Photos & direct messages skip the server'
          );
        }
      } else if (st === 'disconnected') {
        this.clearDisconnectGrace();
        this.disconnectGraceTimer = window.setTimeout(() => {
          if (!this.active || !this.pc) return;
          if (this.pc.iceConnectionState === 'disconnected' || this.pc.iceConnectionState === 'failed') {
            this.callbacks.onStateChange('connecting', 'Reconnecting direct peer link...');
            this.scheduleConnectWatchdog();
          }
        }, 2_500);
      } else if (st === 'failed') {
        this.clearDisconnectGrace();
        if (this.peerReady && this.retryCount < 3) {
          this.retryCount += 1;
          window.setTimeout(() => {
            if (this.active && this.peerReady && !this.isConnected) {
              void this.performReconnect();
            }
          }, 1_200);
        } else {
          this.clearWatchdog();
          this.callbacks.onStateChange(
            'failed',
            'Direct peer link blocked or dropped. Check network and retry.'
          );
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (!this.active) return;
      if (pc.connectionState === 'connected') {
        this.clearDisconnectGrace();
        if (this.dc?.readyState === 'open') {
          this.clearWatchdog();
          this.retryCount = 0;
          this.callbacks.onStateChange(
            'connected',
            'Direct P2P link open · Photos & direct messages skip the server'
          );
        }
      } else if (pc.connectionState === 'failed') {
        this.clearDisconnectGrace();
        if (this.peerReady && this.retryCount < 3) {
          this.retryCount += 1;
          window.setTimeout(() => {
            if (this.active && this.peerReady && !this.isConnected) {
              void this.performReconnect();
            }
          }, 1_200);
        } else {
          this.clearWatchdog();
          this.callbacks.onStateChange(
            'failed',
            'Direct peer link blocked or dropped. Check network and retry.'
          );
        }
      }
    };

    pc.ondatachannel = (ev) => {
      this.bindDataChannel(ev.channel);
    };

    return pc;
  }

  private bindDataChannel(channel: RTCDataChannel) {
    this.dc = channel;
    channel.binaryType = 'arraybuffer';

    channel.onopen = () => {
      if (!this.active) return;
      this.clearWatchdog();
      this.clearDisconnectGrace();
      this.retryCount = 0;
      this.callbacks.onStateChange(
        'connected',
        'Direct P2P link open · Photos & direct messages skip the server'
      );
    };

    channel.onclose = () => {
      if (!this.active) return;
      this.callbacks.onStateChange(
        this.peerReady ? 'connecting' : 'waiting_peer',
        this.peerReady
          ? 'Direct link closed — reconnecting...'
          : `Waiting for ${this.peerName} to turn on P2P...`
      );
      if (this.peerReady) this.scheduleConnectWatchdog();
    };

    channel.onerror = () => {
      if (!this.active) return;
      this.callbacks.onStateChange('failed', 'Direct data channel error.');
    };

    channel.onmessage = (ev) => {
      this.handleDataMessage(ev.data);
    };
  }

  private async initiateOffer() {
    if (this.offerSent || !this.active) return;
    this.offerSent = true;
    this.callbacks.onStateChange('connecting', 'Establishing direct link...');
    this.scheduleConnectWatchdog();
    try {
      const pc = this.ensurePeerConnection();
      const channel = pc.createDataChannel('civic-direct-photo', { ordered: true });
      this.bindDataChannel(channel);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.writeSignal(
        'offer',
        JSON.stringify({
          sdp: offer,
          sessionId: this.sessionId,
          targetSessionId: this.peerSessionId || undefined,
        })
      );
    } catch {
      this.offerSent = false;
      this.callbacks.onStateChange('failed', 'Could not create direct connection offer.');
    }
  }

  private async handleIncomingOffer(rawPayload: string) {
    if (!this.active) return;
    try {
      const parsed = JSON.parse(rawPayload) as
        | { sdp: RTCSessionDescriptionInit; sessionId?: string }
        | RTCSessionDescriptionInit;
      const offer = 'sdp' in parsed && typeof parsed.sdp === 'object' ? parsed.sdp : (parsed as RTCSessionDescriptionInit);
      const senderSid = 'sessionId' in parsed && typeof parsed.sessionId === 'string' ? parsed.sessionId : undefined;
      // If we already answered a different offer, reset cleanly to accept the new one
      if (this.answerSent) {
        this.resetPeerConnection();
      }
      this.answerSent = true;
      if (senderSid) this.peerSessionId = senderSid;
      this.callbacks.onStateChange('connecting', 'Establishing direct link...');
      this.scheduleConnectWatchdog();
      const pc = this.ensurePeerConnection();
      await pc.setRemoteDescription(new RTCSessionDescription(offer));

      for (const c of this.pendingRemoteCandidates) {
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      this.pendingRemoteCandidates = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.writeSignal(
        'answer',
        JSON.stringify({
          sdp: answer,
          sessionId: this.sessionId,
          targetSessionId: this.peerSessionId || undefined,
        })
      );
    } catch {
      this.answerSent = false;
      this.callbacks.onStateChange('failed', 'Could not accept direct connection.');
    }
  }

  private async handleIncomingAnswer(rawPayload: string) {
    if (!this.pc) return;
    try {
      const parsed = JSON.parse(rawPayload) as
        | { sdp: RTCSessionDescriptionInit }
        | RTCSessionDescriptionInit;
      const answer = 'sdp' in parsed && typeof parsed.sdp === 'object' ? parsed.sdp : (parsed as RTCSessionDescriptionInit);
      if (this.pc.signalingState === 'have-local-offer') {
        await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
        for (const c of this.pendingRemoteCandidates) {
          await this.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        this.pendingRemoteCandidates = [];
      }
    } catch {
      // ignore duplicate/stale answer
    }
  }

  private async handleIncomingIce(rawPayload: string) {
    try {
      const parsed = JSON.parse(rawPayload) as
        | { candidate: RTCIceCandidateInit }
        | RTCIceCandidateInit;
      const cand = 'candidate' in parsed && typeof parsed.candidate === 'object'
        ? parsed.candidate
        : (parsed as RTCIceCandidateInit);
      if (!this.pc || !this.pc.remoteDescription) {
        this.pendingRemoteCandidates.push(cand);
        return;
      }
      await this.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    } catch {
      // ignore malformed candidate
    }
  }

  private handleDataMessage(data: unknown) {
    if (typeof data === 'string') {
      try {
        const packet = JSON.parse(data) as
          | PhotoHeaderPacket
          | PhotoDonePacket
          | DirectChatMessagePacket
          | DirectTypingPacket
          | DirectReactPacket
          | DirectKeySharePacket
          | DirectKeyAckPacket;
        if (packet.type === 'photo_start') {
          if (!packet.mimeType.startsWith('image/') || packet.sizeBytes > MAX_P2P_PHOTO_BYTES) {
            this.callbacks.onError('Rejected unsupported or oversized photo transfer.');
            return;
          }
          this.incomingHeader = packet;
          this.incomingChunks = [];
          this.incomingBytes = 0;
          this.callbacks.onTransferProgress({
            direction: 'receive',
            fileName: packet.fileName,
            pct: 0,
          });
        } else if (packet.type === 'photo_end' && this.incomingHeader) {
          const blob = new Blob(this.incomingChunks, { type: this.incomingHeader.mimeType });
          const objectUrl = URL.createObjectURL(blob);
          this.callbacks.onPhotoReceived({
            id: this.incomingHeader.id,
            senderCitizenDocId: this.peerCz,
            senderUsername: this.peerName,
            fileName: this.incomingHeader.fileName,
            mimeType: this.incomingHeader.mimeType,
            sizeBytes: blob.size,
            objectUrl,
            receivedAtIso: new Date().toISOString(),
            isMine: false,
          });
          this.incomingHeader = null;
          this.incomingChunks = [];
          this.incomingBytes = 0;
          this.callbacks.onTransferProgress(null);
        } else if (packet.type === 'chat_msg') {
          if (!packet.id || (!packet.text && !packet.photoInfo)) return;
          if (
            typeof packet.text === 'string' &&
            /data:(image|video|audio|application\/octet-stream)\//i.test(packet.text)
          ) {
            return;
          }
          this.callbacks.onDirectMessageReceived?.({
            id: String(packet.id).slice(0, 80),
            senderCitizenDocId: this.peerCz,
            senderUsername: this.peerName,
            text: typeof packet.text === 'string' ? packet.text.slice(0, 1500) : undefined,
            photoInfo: packet.photoInfo,
            createdAtIso: packet.createdAtIso || new Date().toISOString(),
          });
          this.callbacks.onDirectTypingChange?.(false);
        } else if (packet.type === 'chat_typing') {
          this.callbacks.onDirectTypingChange?.(Boolean(packet.typing));
        } else if (packet.type === 'chat_react') {
          if (!packet.msgId) return;
          this.callbacks.onDirectReactionReceived?.({
            msgId: String(packet.msgId).slice(0, 80),
            emoji: typeof packet.emoji === 'string' ? packet.emoji.slice(0, 16) : null,
            senderCitizenDocId: this.peerCz,
          });
        } else if (packet.type === 'chat_key_share') {
          if (!packet.keyId || !packet.rawKeyB64 || !packet.threadId) return;
          if (packet.scope !== 'cz' && packet.scope !== 'device') return;
          this.callbacks.onDirectKeyReceived?.({
            keyId: String(packet.keyId).slice(0, 40),
            threadId: String(packet.threadId).slice(0, 90),
            scope: packet.scope,
            rawKeyB64: String(packet.rawKeyB64).slice(0, 128),
            createdAtIso: packet.createdAtIso || new Date().toISOString(),
            isSplitKey: Boolean(packet.isSplitKey),
            ownerCzDocId: packet.ownerCzDocId ? String(packet.ownerCzDocId).slice(0, 40) : this.peerCz,
            senderCitizenDocId: this.peerCz,
          });
        } else if (packet.type === 'chat_key_ack') {
          if (!packet.keyId || !packet.threadId) return;
          this.callbacks.onDirectKeyAcked?.({
            keyId: String(packet.keyId).slice(0, 40),
            threadId: String(packet.threadId).slice(0, 90),
            deviceId: packet.deviceId ? String(packet.deviceId).slice(0, 64) : undefined,
            senderCitizenDocId: this.peerCz,
          });
        }
      } catch {
        // ignore invalid control packet
      }
      return;
    }

    if (data instanceof ArrayBuffer && this.incomingHeader) {
      this.incomingChunks.push(data);
      this.incomingBytes += data.byteLength;
      const pct = Math.min(
        100,
        Math.round((this.incomingBytes / Math.max(1, this.incomingHeader.sizeBytes)) * 100)
      );
      this.callbacks.onTransferProgress({
        direction: 'receive',
        fileName: this.incomingHeader.fileName,
        pct,
      });
    }
  }

  get isConnected(): boolean {
    return Boolean(this.dc && this.dc.readyState === 'open');
  }

  sendDirectMessage(opts: {
    id: string;
    text?: string;
    photoInfo?: CivicMessagePhoto;
    createdAtIso: string;
  }): boolean {
    if (!this.dc || this.dc.readyState !== 'open') return false;
    const packet: DirectChatMessagePacket = {
      type: 'chat_msg',
      id: opts.id,
      text: opts.text,
      photoInfo: opts.photoInfo,
      createdAtIso: opts.createdAtIso,
    };
    try {
      this.dc.send(JSON.stringify(packet));
      return true;
    } catch {
      return false;
    }
  }

  sendDirectTyping(typing: boolean): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const packet: DirectTypingPacket = { type: 'chat_typing', typing };
    try {
      this.dc.send(JSON.stringify(packet));
    } catch {
      // ignore
    }
  }

  sendDirectReaction(msgId: string, emoji: string | null): boolean {
    if (!this.dc || this.dc.readyState !== 'open') return false;
    const packet: DirectReactPacket = { type: 'chat_react', msgId, emoji };
    try {
      this.dc.send(JSON.stringify(packet));
      return true;
    } catch {
      return false;
    }
  }

  sendDirectChatKey(opts: {
    keyId: string;
    threadId: string;
    scope: 'cz' | 'device';
    rawKeyB64: string;
    createdAtIso: string;
    isSplitKey?: boolean;
    ownerCzDocId?: string;
  }): boolean {
    if (!this.dc || this.dc.readyState !== 'open') return false;
    const packet: DirectKeySharePacket = {
      type: 'chat_key_share',
      keyId: opts.keyId,
      threadId: opts.threadId,
      scope: opts.scope,
      rawKeyB64: opts.rawKeyB64,
      createdAtIso: opts.createdAtIso,
      ...(opts.isSplitKey ? { isSplitKey: true } : {}),
      ...(opts.ownerCzDocId ? { ownerCzDocId: opts.ownerCzDocId } : {}),
    };
    try {
      this.dc.send(JSON.stringify(packet));
      return true;
    } catch {
      return false;
    }
  }

  sendDirectChatKeyAck(opts: { keyId: string; threadId: string; deviceId?: string }): boolean {
    if (!this.dc || this.dc.readyState !== 'open') return false;
    const packet: DirectKeyAckPacket = {
      type: 'chat_key_ack',
      keyId: opts.keyId,
      threadId: opts.threadId,
      ...(opts.deviceId ? { deviceId: opts.deviceId } : {}),
    };
    try {
      this.dc.send(JSON.stringify(packet));
      return true;
    } catch {
      return false;
    }
  }

  async sendPhoto(file: File): Promise<ReceivedDirectPhoto | null> {
    if (!this.dc || this.dc.readyState !== 'open') {
      this.callbacks.onError('Both users must have this chat open and Ready before sending a photo.');
      return null;
    }
    if (!file.type.startsWith('image/')) {
      this.callbacks.onError('Only image files can be sent via direct photo transfer.');
      return null;
    }
    if (file.size > MAX_P2P_PHOTO_BYTES) {
      this.callbacks.onError('Direct photos must be 5 MB or smaller.');
      return null;
    }

    const buffer = await file.arrayBuffer();
    const totalChunks = Math.ceil(buffer.byteLength / CHUNK_SIZE);
    const id = `p2p_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const header: PhotoHeaderPacket = {
      type: 'photo_start',
      id,
      fileName: file.name.slice(0, 80) || 'photo.jpg',
      mimeType: file.type,
      sizeBytes: buffer.byteLength,
      totalChunks,
    };

    try {
      this.dc.send(JSON.stringify(header));
      for (let i = 0; i < totalChunks; i += 1) {
        if (!this.dc || this.dc.readyState !== 'open') {
          throw new Error('Direct link closed mid-transfer.');
        }
        // Backpressure check so large images never overflow the DataChannel buffer
        while (this.dc.bufferedAmount > 512 * 1024) {
          await new Promise((r) => window.setTimeout(r, 25));
        }
        const start = i * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, buffer.byteLength);
        this.dc.send(buffer.slice(start, end));
        const pct = Math.round(((i + 1) / totalChunks) * 100);
        this.callbacks.onTransferProgress({
          direction: 'send',
          fileName: header.fileName,
          pct,
        });
      }
      const done: PhotoDonePacket = { type: 'photo_end', id };
      this.dc.send(JSON.stringify(done));
      this.callbacks.onTransferProgress(null);

      const localUrl = URL.createObjectURL(file);
      return {
        id,
        senderCitizenDocId: this.myCz,
        senderUsername: this.myName,
        fileName: header.fileName,
        mimeType: header.mimeType,
        sizeBytes: file.size,
        objectUrl: localUrl,
        receivedAtIso: new Date().toISOString(),
        isMine: true,
      };
    } catch {
      this.callbacks.onTransferProgress(null);
      this.callbacks.onError('Photo transfer interrupted — peer disconnected.');
      return null;
    }
  }

  private resetPeerConnection() {
    this.clearWatchdog();
    this.clearDisconnectGrace();
    this.offerSent = false;
    this.answerSent = false;
    this.pendingRemoteCandidates = [];
    this.incomingHeader = null;
    this.incomingChunks = [];
    this.incomingBytes = 0;
    try {
      this.dc?.close();
    } catch {
      // ignore
    }
    this.dc = null;
    try {
      this.pc?.close();
    } catch {
      // ignore
    }
    this.pc = null;
  }

  async stop(): Promise<void> {
    if (!this.active) return;
    this.active = false;
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.signalListenRetryTimer !== null) {
      window.clearTimeout(this.signalListenRetryTimer);
      this.signalListenRetryTimer = null;
    }
    this.unsubSignals?.();
    this.unsubSignals = null;
    this.resetPeerConnection();

    // Clean up our ephemeral signaling docs immediately
    const ids = Array.from(this.ownedSignalIds);
    this.ownedSignalIds.clear();
    for (const id of ids) {
      const sigRef = doc(db, 'registries', REGISTRY_ID, 'p2pSignals', id);
      createdSignalPaths.delete(sigRef.path);
      void deleteDoc(sigRef).catch(() => {
        // ignore
      });
    }
    this.callbacks.onPeerReadyChange(false);
    this.callbacks.onTransferProgress(null);
    this.callbacks.onStateChange('off');
  }
}

const OPEN_HEARTBEAT_MS = 20_000;
const OPEN_STALE_MS = 50_000;

/**
 * Lightweight ephemeral DM open-presence tracker using `p2pSignals` (`kind: 'ready'`
 * with `photoReady: false`). Detects when both citizens have the same DM open
 * so Device Encryption+ keys can be created and enabled automatically.
 */
export class ChatOpenPresence {
  private threadId: string;
  private myCz: string;
  private peerCz: string;
  private onPeerOpenChange: (open: boolean) => void;
  private active = false;
  private peerOpen = false;
  private unsub: (() => void) | null = null;
  private heartbeatTimer: number | null = null;
  private retryTimer: number | null = null;
  private listenAttempts = 0;
  private signalDocId: string;

  constructor(opts: {
    threadId: string;
    myCz: string;
    peerCz: string;
    onPeerOpenChange: (open: boolean) => void;
  }) {
    this.threadId = opts.threadId;
    this.myCz = opts.myCz.trim().toUpperCase();
    this.peerCz = opts.peerCz.trim().toUpperCase();
    this.onPeerOpenChange = opts.onPeerOpenChange;
    this.signalDocId = makeSignalId(this.threadId, 'ready', this.myCz, 'open');
  }

  private get participants(): string[] {
    return [this.myCz, this.peerCz].sort();
  }

  private async writeOpenHeartbeat(): Promise<void> {
    const ref = doc(db, 'registries', REGISTRY_ID, 'p2pSignals', this.signalDocId);
    await upsertP2pSignalDoc(ref, {
      threadId: this.threadId,
      participants: this.participants,
      senderCitizenDocId: this.myCz,
      recipientCitizenDocId: this.peerCz,
      kind: 'ready',
      payload: JSON.stringify({ chatOpen: true, photoReady: false }),
      updatedAtIso: new Date().toISOString(),
    });
  }

  private attachListener(): void {
    if (!this.active) return;
    this.unsub?.();
    this.unsub = null;

    const q = query(
      collection(db, 'registries', REGISTRY_ID, 'p2pSignals'),
      where('participants', 'array-contains', this.myCz)
    );

    this.unsub = onSnapshot(
      q,
      (snap) => {
        this.listenAttempts = 0;
        if (!this.active) return;
        const now = Date.now();
        let found = false;

        for (const docSnap of snap.docs) {
          const data = docSnap.data() as P2pSignalRecord;
          if (data.threadId !== this.threadId) continue;
          const sender = (data.senderCitizenDocId || '').trim().toUpperCase();
          if (sender !== this.peerCz) continue;
          if (data.kind !== 'ready') continue;
          const ts = Date.parse(data.updatedAtIso || '');
          if (Number.isFinite(ts) && now - ts < OPEN_STALE_MS) {
            found = true;
            break;
          }
        }

        if (found !== this.peerOpen) {
          this.peerOpen = found;
          this.onPeerOpenChange(found);
        }
      },
      () => {
        if (!this.active || this.listenAttempts >= 10) return;
        this.listenAttempts += 1;
        if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = null;
          this.attachListener();
        }, Math.min(900 * this.listenAttempts, 4_000));
      }
    );
  }

  start(): void {
    if (this.active) return;
    this.active = true;

    void this.writeOpenHeartbeat().catch(() => {
      // non-fatal; retry on heartbeat
    });

    this.heartbeatTimer = window.setInterval(() => {
      if (!this.active) return;
      void this.writeOpenHeartbeat().catch(() => {
        // non-fatal
      });
    }, OPEN_HEARTBEAT_MS);

    this.attachListener();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.unsub?.();
    this.unsub = null;
    const sigRef = doc(db, 'registries', REGISTRY_ID, 'p2pSignals', this.signalDocId);
    createdSignalPaths.delete(sigRef.path);
    void deleteDoc(sigRef).catch(() => {
      // ignore
    });
    if (this.peerOpen) {
      this.peerOpen = false;
      this.onPeerOpenChange(false);
    }
  }
}

export interface LiveTypingUser {
  czDocId: string;
  name: string;
  updatedAtMs: number;
}

export interface LiveWaitingP2pPeer {
  peerCz: string;
  peerName: string;
  updatedAtMs: number;
}

export interface LiveChatSignalsSnapshot {
  waitingP2pByThread: Record<string, LiveWaitingP2pPeer>;
  typingByThread: Record<string, LiveTypingUser[]>;
}

const TYPING_STALE_MS = 8_000;

/**
 * Single shared Firestore listener for ephemeral `p2pSignals` involving `myCz`.
 * Surfaces:
 * 1) Which DM peers currently have P2P enabled and are waiting for us (`waitingP2pByThread`).
 * 2) Who is actively typing in any DM or Group thread (`typingByThread`).
 */
export function subscribeLiveChatSignals(
  myCzRaw: string,
  onChange: (snap: LiveChatSignalsSnapshot) => void
): () => void {
  const myCz = myCzRaw.trim().toUpperCase();
  if (!myCz) return () => {};

  let lastDocs: P2pSignalRecord[] = [];

  const emit = () => {
    const now = Date.now();
    const waitingP2pByThread: Record<string, LiveWaitingP2pPeer> = {};
    const typingByThread: Record<string, LiveTypingUser[]> = {};

    for (const data of lastDocs) {
      const sender = (data.senderCitizenDocId || '').trim().toUpperCase();
      if (!sender || sender === myCz) continue;
      const ts = Date.parse(data.updatedAtIso || '');
      if (!Number.isFinite(ts)) continue;

      if (data.kind === 'ready' && now - ts < READY_STALE_MS) {
        let isPhotoReady = true;
        let peerName = sender;
        try {
          const parsed = JSON.parse(data.payload || '{}') as {
            photoReady?: boolean;
            name?: string;
          };
          if (parsed.photoReady === false) isPhotoReady = false;
          if (typeof parsed.name === 'string' && parsed.name.trim()) {
            peerName = parsed.name.trim();
          }
        } catch {
          // legacy plain ready counts as waiting
        }
        if (isPhotoReady) {
          waitingP2pByThread[data.threadId] = {
            peerCz: sender,
            peerName,
            updatedAtMs: ts,
          };
        }
      } else if (data.kind === 'typing' && now - ts < TYPING_STALE_MS) {
        let typing = false;
        let name = sender;
        try {
          const parsed = JSON.parse(data.payload || '{}') as {
            typing?: boolean;
            name?: string;
          };
          typing = Boolean(parsed.typing);
          if (typeof parsed.name === 'string' && parsed.name.trim()) {
            name = parsed.name.trim();
          }
        } catch {
          typing = false;
        }
        if (typing) {
          const existing = typingByThread[data.threadId] || [];
          if (!existing.some((u) => u.czDocId === sender)) {
            existing.push({ czDocId: sender, name, updatedAtMs: ts });
          }
          typingByThread[data.threadId] = existing;
        }
      }
    }

    onChange({ waitingP2pByThread, typingByThread });
  };

  let stopped = false;
  let unsub: (() => void) | null = null;
  let retryTimer: number | null = null;
  let attempts = 0;

  const attach = () => {
    if (stopped) return;
    unsub?.();
    unsub = null;

    const q = query(
      collection(db, 'registries', REGISTRY_ID, 'p2pSignals'),
      where('participants', 'array-contains', myCz)
    );

    unsub = onSnapshot(
      q,
      (snap) => {
        attempts = 0;
        lastDocs = snap.docs.map((d) => ({
          ...(d.data() as P2pSignalRecord),
          id: d.id,
        }));
        emit();
      },
      (err) => {
        if (stopped) return;
        console.warn('Live chat signals listener error:', (err as { code?: string })?.code || err);
        if (attempts >= 12) return;
        attempts += 1;
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          attach();
        }, Math.min(900 * attempts, 4_000));
      }
    );
  };

  attach();

  // Periodically expire stale typing/ready indicators without extra Firestore reads
  const pruneTimer = window.setInterval(emit, 3_500);

  return () => {
    stopped = true;
    window.clearInterval(pruneTimer);
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    unsub?.();
    unsub = null;
  };
}

/**
 * Writes an ephemeral typing indicator (`kind: 'typing'`) for a DM or Group chat.
 * Callers throttle calls (>= 3s) so we never write on every keystroke.
 */
export async function writeTypingSignal(opts: {
  threadId: string;
  participants: string[];
  myCz: string;
  myName: string;
  recipientId: string;
  typing: boolean;
}): Promise<boolean> {
  const myCz = opts.myCz.trim().toUpperCase();
  const id = makeSignalId(opts.threadId, 'typing', myCz);
  const ref = doc(db, 'registries', REGISTRY_ID, 'p2pSignals', id);
  if (!opts.typing) {
    createdSignalPaths.delete(ref.path);
    try {
      await deleteDoc(ref);
    } catch {
      // ignore
    }
    return true;
  }
  const participants = Array.from(
    new Set(opts.participants.map((p) => p.trim().toUpperCase()).filter(Boolean))
  )
    .sort()
    .slice(0, 30);
  if (participants.length < 2) return false;
  const payloadFields = {
    threadId: opts.threadId.slice(0, 90),
    participants,
    senderCitizenDocId: myCz,
    recipientCitizenDocId: opts.recipientId.slice(0, 40),
    kind: 'typing' as const,
    payload: JSON.stringify({ typing: true, name: opts.myName.slice(0, 60) }),
    updatedAtIso: new Date().toISOString(),
  };
  try {
    await upsertP2pSignalDoc(ref, payloadFields);
    return true;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    // If a group's participant list changed since the last typing signal, recreate the doc cleanly
    if (code === 'permission-denied') {
      try {
        createdSignalPaths.delete(ref.path);
        await deleteDoc(ref).catch(() => {});
        await setDoc(ref, {
          ...payloadFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdSignalPaths.add(ref.path);
        return true;
      } catch (retryErr) {
        console.warn('Could not write typing signal:', (retryErr as { code?: string })?.code || retryErr);
        return false;
      }
    }
    console.warn('Could not write typing signal:', code || err);
    return false;
  }
}

export async function clearTypingSignal(threadId: string, myCz: string): Promise<void> {
  const id = makeSignalId(threadId, 'typing', myCz.trim().toUpperCase());
  const ref = doc(db, 'registries', REGISTRY_ID, 'p2pSignals', id);
  createdSignalPaths.delete(ref.path);
  try {
    await deleteDoc(ref);
  } catch {
    // ignore
  }
}


