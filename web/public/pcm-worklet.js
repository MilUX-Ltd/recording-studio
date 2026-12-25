// Runs on the audio thread. Hands over raw samples in half-second blocks.
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(Math.round(sampleRate / 2));
    this.fill = 0;
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      const rest = this.block.slice(0, this.fill);
      this.port.postMessage({ samples: rest, last: true }, [rest.buffer]);
    };
  }
  process(inputs) {
    if (this.stopped) return false;
    const channels = inputs[0];
    const frames = channels[0] ? channels[0].length : 128;
    for (let i = 0; i < frames; i++) {
      // Silence is written when no input arrives, so time never skips.
      let v = 0;
      for (const c of channels) v += c[i];
      this.block[this.fill++] = channels.length > 1 ? v / channels.length : v;
      if (this.fill === this.block.length) {
        const full = this.block;
        this.block = new Float32Array(full.length);
        this.fill = 0;
        this.port.postMessage({ samples: full, last: false }, [full.buffer]);
      }
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
