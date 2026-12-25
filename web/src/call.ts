/** One direct connection to another participant. Only for seeing and hearing each other: nothing here is recorded. */
export type Signal = { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null; screen?: string | null; reset?: true };

const LIVE_HEIGHT = 360;

export class PeerLink {
  readonly pc: RTCPeerConnection;
  private makingOffer = false;
  private ignoring = false;
  private screenId: string | null = null;
  private readonly streams = new Map<string, MediaStream>();
  private screenSender: RTCRtpSender | null = null;
  camera: MediaStream | null = null;
  screen: MediaStream | null = null;
  state: RTCPeerConnectionState = 'new';
  /** When this link was last working, or was made. */
  since = Date.now();
  private readonly polite: boolean;
  private readonly send: (s: Signal) => void;
  private readonly onChange: () => void;

  constructor(ice: RTCIceServer[], polite: boolean, local: MediaStream, send: (s: Signal) => void, onChange: () => void) {
    this.polite = polite;
    this.send = send;
    this.onChange = onChange;
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ice }));
    pc.onnegotiationneeded = async () => {
      // Only one side opens. If both do, Chrome sometimes undoes its own offer and then never looks for a route.
      if (polite && !pc.remoteDescription) return;
      try {
        this.makingOffer = true;
        await pc.setLocalDescription();
        send({ description: pc.localDescription! });
      } catch (e) {
        if (pc.signalingState !== 'closed') console.warn('negotiation', e);
      } finally {
        this.makingOffer = false;
      }
    };
    pc.onicecandidate = (e) => send({ candidate: e.candidate?.toJSON() ?? null });
    pc.onconnectionstatechange = () => {
      if (this.state === 'connected') this.since = Date.now();
      this.state = pc.connectionState;
      if (this.state === 'failed') pc.restartIce();
      onChange();
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (!stream) return;
      this.streams.set(stream.id, stream);
      stream.onremovetrack = () => {
        if (!stream.getTracks().length) this.streams.delete(stream.id);
        this.sort();
      };
      this.sort();
    };
    this.setCamera(local);
  }

  private sort() {
    this.screen = (this.screenId && this.streams.get(this.screenId)) || null;
    this.camera = [...this.streams.values()].find((s) => s.id !== this.screenId) ?? null;
    this.onChange();
  }

  setCamera(local: MediaStream) {
    const senders = this.pc.getSenders().filter((s) => s !== this.screenSender);
    for (const track of local.getTracks()) {
      const existing = senders.find((s) => s.track?.kind === track.kind);
      if (existing) void existing.replaceTrack(track).then(() => this.limit(existing));
      else void this.limit(this.pc.addTrack(track, local));
    }
  }

  setScreen(stream: MediaStream | null) {
    if (this.screenSender) {
      this.pc.removeTrack(this.screenSender);
      this.screenSender = null;
    }
    this.send({ screen: stream?.id ?? null });
    const track = stream?.getVideoTracks()[0];
    if (stream && track) this.screenSender = this.pc.addTrack(track, stream);
  }

  /** The call takes a small copy, leaving the connection free to upload the full-size one. */
  private async limit(sender: RTCRtpSender) {
    if (sender.track?.kind !== 'video') return;
    const params = sender.getParameters();
    const enc = params.encodings?.[0];
    if (!enc) return;
    enc.maxBitrate = 600_000;
    enc.maxFramerate = 24;
    enc.scaleResolutionDownBy = Math.max(1, (sender.track.getSettings().height ?? LIVE_HEIGHT) / LIVE_HEIGHT);
    await sender.setParameters(params).catch(() => {});
  }

  async receive(s: Signal) {
    const { pc } = this;
    if (s.screen !== undefined) {
      this.screenId = s.screen;
      this.sort();
    }
    if (s.description) {
      const clash = s.description.type === 'offer' && (this.makingOffer || pc.signalingState !== 'stable');
      this.ignoring = !this.polite && clash;
      if (this.ignoring) return;
      await pc.setRemoteDescription(s.description);
      if (s.description.type === 'offer') {
        await pc.setLocalDescription();
        this.send({ description: pc.localDescription! });
      }
      for (const sender of pc.getSenders()) if (sender !== this.screenSender) void this.limit(sender);
    } else if (s.candidate) {
      try {
        await pc.addIceCandidate(s.candidate);
      } catch (e) {
        if (!this.ignoring) console.warn('candidate', e);
      }
    }
  }

  close() {
    this.pc.onconnectionstatechange = null;
    this.pc.close();
  }
}
