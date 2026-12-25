class SoundEffects {
  private ctx: AudioContext | null = null;
  public muted = false;

  private getContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== "undefined") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = "sine",
    volume = 0.12,
    delay = 0
  ) {
    const ctx = this.getContext();
    if (!ctx) return;

    const startTime = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration);
  }

  public select() {
    this.playTone(580, 0.07, "triangle", 0.1);
  }

  public match(combo = 1) {
    const base = 523.25 * Math.pow(1.06, Math.min(combo - 1, 8));
    this.playTone(base, 0.11, "triangle", 0.14, 0);
    this.playTone(base * 1.25, 0.14, "triangle", 0.14, 0.06);
    if (combo >= 2) {
      this.playTone(base * 1.5, 0.18, "sine", 0.15, 0.12);
    }
  }

  public opponentMatch() {
    this.playTone(340, 0.09, "sine", 0.07, 0);
    this.playTone(430, 0.1, "sine", 0.07, 0.05);
  }

  public error() {
    this.playTone(210, 0.12, "sawtooth", 0.09, 0);
    this.playTone(165, 0.15, "sawtooth", 0.09, 0.07);
  }

  public shuffle() {
    this.playTone(360, 0.08, "sine", 0.1, 0);
    this.playTone(480, 0.08, "sine", 0.1, 0.06);
    this.playTone(620, 0.12, "sine", 0.1, 0.12);
  }

  public tick() {
    this.playTone(660, 0.09, "sine", 0.11);
  }

  public invite() {
    this.playTone(587.33, 0.12, "triangle", 0.14, 0);
    this.playTone(880.0, 0.18, "triangle", 0.14, 0.09);
  }

  public victory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, 0.22, "triangle", 0.14, idx * 0.1);
    });
  }

  public defeat() {
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((n, idx) => {
      this.playTone(n, 0.24, "sawtooth", 0.08, idx * 0.12);
    });
  }
}

export const sfx = new SoundEffects();
