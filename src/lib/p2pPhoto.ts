import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import type { P2pSignalRecord } from '../types/civic';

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

export interface DirectPhotoSessionCallbacks {
  onStateChange: (state: DirectLinkState, detail?: string) => void;
  onPeerReadyChange: (ready: boolean) => void;
  onTransferProgress: (info: { direction: 'send' | 'receive'; fileName: string; pct: number } | null) => void;
  onPhotoReceived: (photo: ReceivedDirectPhoto) => void;
  onError: (message: string) => void;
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
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private unsubSignals: (() => void) | null = null;
  private heartbeatTimer: number | null = null;
  private ownedSignalIds = new Set<string>();
  private processedSignalVersions = new Map<string, string>();
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];
  private offerSent = false;
  private answerSent = false;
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
  }

  private get participants(): string[] {
    return [this.myCz, this.peerCz].sort();
  }

  private async writeSignal(kind: P2pSignalRecord['kind'], payload: string, suffix = '') {
    const id = makeSignalId(this.threadId, kind, this.myCz, suffix);
    this.ownedSignalIds.add(id);
    const ref = doc(db, 'registries', REGISTRY_ID, 'p2pSignals', id);
    await setDoc(ref, {
      threadId: this.threadId,
      participants: this.participants,
      senderCitizenDocId: this.myCz,
      recipientCitizenDocId: this.peerCz,
      kind,
      payload: payload.slice(0, 8000),
      updatedAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  async start(): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.callbacks.onStateChange('waiting_peer', 'Waiting for peer to open this chat and turn on Ready...');

    try {
      await this.writeSignal('ready', JSON.stringify({ open: true, photoReady: true, name: this.myName }));
    } catch {
      this.callbacks.onStateChange('failed', 'Could not announce ready status.');
      this.callbacks.onError('Could not start direct transfer signaling.');
      this.active = false;
      return;
    }

    this.heartbeatTimer = window.setInterval(() => {
      if (!this.active) return;
      void this.writeSignal('ready', JSON.stringify({ open: true, photoReady: true, name: this.myName })).catch(() => {
        // non-fatal
      });
    }, READY_HEARTBEAT_MS);

    const q = query(
      collection(db, 'registries', REGISTRY_ID, 'p2pSignals'),
      where('participants', 'array-contains', this.myCz)
    );

    this.unsubSignals = onSnapshot(
      q,
      (snap) => {
        if (!this.active) return;
        const now = Date.now();
        let foundFreshPeerReady = false;

        for (const docSnap of snap.docs) {
          const data = docSnap.data() as P2pSignalRecord;
          if (data.threadId !== this.threadId) continue;
          const sender = (data.senderCitizenDocId || '').trim().toUpperCase();
          if (sender !== this.peerCz) continue;

          if (data.kind === 'ready') {
            const ts = Date.parse(data.updatedAtIso || '');
            if (Number.isFinite(ts) && now - ts < READY_STALE_MS) {
              try {
                const parsed = JSON.parse(data.payload || '{}') as { photoReady?: boolean };
                // Ignore open-only presence signals so WebRTC photo link waits until both toggle Ready
                if (parsed.photoReady === false) continue;
              } catch {
                // legacy plain ready packet counts as photo-ready
              }
              foundFreshPeerReady = true;
            }
            continue;
          }

          if (data.kind === 'bye') {
            const prev = this.processedSignalVersions.get(docSnap.id);
            if (prev === data.updatedAtIso) continue;
            this.processedSignalVersions.set(docSnap.id, data.updatedAtIso);
            this.resetPeerConnection();
            continue;
          }

          const prevVer = this.processedSignalVersions.get(docSnap.id);
          if (prevVer === data.updatedAtIso) continue;
          this.processedSignalVersions.set(docSnap.id, data.updatedAtIso);

          if (data.kind === 'offer' && !this.isOfferer) {
            void this.handleIncomingOffer(data.payload);
          } else if (data.kind === 'answer' && this.isOfferer) {
            void this.handleIncomingAnswer(data.payload);
          } else if (data.kind === 'ice') {
            void this.handleIncomingIce(data.payload);
          }
        }

        if (foundFreshPeerReady !== this.peerReady) {
          this.peerReady = foundFreshPeerReady;
          this.callbacks.onPeerReadyChange(foundFreshPeerReady);
          if (!foundFreshPeerReady) {
            this.resetPeerConnection();
            this.callbacks.onStateChange(
              'waiting_peer',
              `Waiting for ${this.peerName} to open this chat and turn on Ready...`
            );
          }
        }

        if (foundFreshPeerReady && this.isOfferer && !this.offerSent && this.active) {
          void this.initiateOffer();
        } else if (foundFreshPeerReady && !this.isOfferer && (!this.dc || this.dc.readyState !== 'open')) {
          this.callbacks.onStateChange('connecting', 'Connecting directly to peer...');
        }
      },
      () => {
        if (this.active) {
          this.callbacks.onStateChange('failed', 'Signaling channel disconnected.');
        }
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
        void this.writeSignal('ice', JSON.stringify(ev.candidate.toJSON()), rand).catch(() => {
          // ignore
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (!this.active) return;
      if (pc.connectionState === 'connected') {
        if (this.dc?.readyState === 'open') {
          this.callbacks.onStateChange('connected', 'Direct P2P link open · Photos never touch the server');
        }
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        this.callbacks.onStateChange(
          'failed',
          'Direct peer link blocked or dropped. Check network and retry.'
        );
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
      this.callbacks.onStateChange('connected', 'Direct P2P link open · Photos never touch the server');
    };

    channel.onclose = () => {
      if (!this.active) return;
      this.callbacks.onStateChange(
        this.peerReady ? 'connecting' : 'waiting_peer',
        this.peerReady
          ? 'Direct link closed — reconnecting...'
          : `Waiting for ${this.peerName} to turn on Ready...`
      );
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
    try {
      const pc = this.ensurePeerConnection();
      const channel = pc.createDataChannel('civic-direct-photo', { ordered: true });
      this.bindDataChannel(channel);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.writeSignal('offer', JSON.stringify(offer));
    } catch {
      this.offerSent = false;
      this.callbacks.onStateChange('failed', 'Could not create direct connection offer.');
    }
  }

  private async handleIncomingOffer(rawPayload: string) {
    if (this.answerSent || !this.active) return;
    this.answerSent = true;
    this.callbacks.onStateChange('connecting', 'Establishing direct link...');
    try {
      const offer = JSON.parse(rawPayload) as RTCSessionDescriptionInit;
      const pc = this.ensurePeerConnection();
      await pc.setRemoteDescription(new RTCSessionDescription(offer));

      for (const c of this.pendingRemoteCandidates) {
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      this.pendingRemoteCandidates = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.writeSignal('answer', JSON.stringify(answer));
    } catch {
      this.answerSent = false;
      this.callbacks.onStateChange('failed', 'Could not accept direct connection.');
    }
  }

  private async handleIncomingAnswer(rawPayload: string) {
    if (!this.pc) return;
    try {
      const answer = JSON.parse(rawPayload) as RTCSessionDescriptionInit;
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
      const cand = JSON.parse(rawPayload) as RTCIceCandidateInit;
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
        const packet = JSON.parse(data) as PhotoHeaderPacket | PhotoDonePacket;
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
    this.unsubSignals?.();
    this.unsubSignals = null;
    this.resetPeerConnection();

    // Clean up our ephemeral signaling docs immediately
    const ids = Array.from(this.ownedSignalIds);
    this.ownedSignalIds.clear();
    for (const id of ids) {
      void deleteDoc(doc(db, 'registries', REGISTRY_ID, 'p2pSignals', id)).catch(() => {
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
    await setDoc(ref, {
      threadId: this.threadId,
      participants: this.participants,
      senderCitizenDocId: this.myCz,
      recipientCitizenDocId: this.peerCz,
      kind: 'ready',
      payload: JSON.stringify({ chatOpen: true, photoReady: false }),
      updatedAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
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

    const q = query(
      collection(db, 'registries', REGISTRY_ID, 'p2pSignals'),
      where('participants', 'array-contains', this.myCz)
    );

    this.unsub = onSnapshot(
      q,
      (snap) => {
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
        // non-fatal
      }
    );
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.unsub?.();
    this.unsub = null;
    void deleteDoc(doc(db, 'registries', REGISTRY_ID, 'p2pSignals', this.signalDocId)).catch(() => {
      // ignore
    });
    if (this.peerOpen) {
      this.peerOpen = false;
      this.onPeerOpenChange(false);
    }
  }
}

