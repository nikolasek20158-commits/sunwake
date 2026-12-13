// All sounds are synthesized with the Web Audio API (no sound files needed).

export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = localStorage.getItem('sw_sound') !== 'off';
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.55 : 0;
    this.master.connect(ctx.destination);
    // engine: two detuned oscillators through a soft clipper and a low-pass filter
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth'; this.o1.frequency.value = 50;
    this.o2 = ctx.createOscillator(); this.o2.type = 'square'; this.o2.frequency.value = 25.3;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i / 128) - 1; curve[i] = Math.tanh(x * 2.2); }
    shaper.curve = curve;
    this.filter = ctx.createBiquadFilter(); this.filter.type = 'lowpass'; this.filter.frequency.value = 400; this.filter.Q.value = 3;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    const g2 = ctx.createGain(); g2.gain.value = 0.6;
    this.o1.connect(shaper); this.o2.connect(g2); g2.connect(shaper);
    shaper.connect(this.filter); this.filter.connect(this.engGain); this.engGain.connect(this.master);
    this.o1.start(); this.o2.start();
    // water rush: looping filtered noise
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const ns = ctx.createBufferSource(); ns.buffer = this.noiseBuf; ns.loop = true;
    this.wFilter = ctx.createBiquadFilter(); this.wFilter.type = 'bandpass'; this.wFilter.frequency.value = 700; this.wFilter.Q.value = 0.7;
    this.wGain = ctx.createGain(); this.wGain.gain.value = 0;
    ns.connect(this.wFilter); this.wFilter.connect(this.wGain); this.wGain.connect(this.master);
    ns.start();
    // nitro hiss
    const ns2 = ctx.createBufferSource(); ns2.buffer = this.noiseBuf; ns2.loop = true; ns2.playbackRate.value = 1.7;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
    this.bGain = ctx.createGain(); this.bGain.gain.value = 0;
    ns2.connect(hp); hp.connect(this.bGain); this.bGain.connect(this.master);
    ns2.start();
  }

  setEnabled(on) {
    this.enabled = on;
    localStorage.setItem('sw_sound', on ? 'on' : 'off');
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.05);
  }

  engine(active, rpm, throttle, boost, wet, speed) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 34 + rpm * 92 + throttle * 8;
    this.o1.frequency.setTargetAtTime(f, t, 0.06);
    this.o2.frequency.setTargetAtTime(f * 0.503, t, 0.06);
    this.filter.frequency.setTargetAtTime(280 + rpm * 1500 + throttle * 500, t, 0.08);
    this.engGain.gain.setTargetAtTime(active ? 0.045 + Math.abs(throttle) * 0.06 + rpm * 0.035 : 0, t, 0.12);
    this.wGain.gain.setTargetAtTime(active ? wet * Math.min(1, speed / 28) * 0.2 : 0, t, 0.15);
    this.wFilter.frequency.setTargetAtTime(500 + speed * 25, t, 0.2);
    this.bGain.gain.setTargetAtTime(active && boost ? 0.07 : 0, t, 0.08);
  }

  tone(freq, dur, type = 'sine', vol = 0.25, when = 0, slide = 0) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  noise(dur, freq, vol = 0.3, type = 'lowpass') {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  /**
   * The yacht's horn: a deep two-tone ship's horn that sounds for as long as it is held, with an echo
   * rolling back off the water. vol 0..1 (quieter for far-away boats). Returns { setVol, stop }.
   */
  hornStart(vol = 1) {
    if (!this.ctx) return null;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!this.hornBus) {
      // shared: a compressor keeps the big horn loud without crackling, plus a soft echo
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.25;
      comp.connect(this.master);
      const delay = ctx.createDelay(1.5); delay.delayTime.value = 0.46;
      const fb = ctx.createGain(); fb.gain.value = 0.3;
      const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 650;
      const wet = ctx.createGain(); wet.gain.value = 0.42;
      delay.connect(damp); damp.connect(fb); fb.connect(delay); damp.connect(wet); wet.connect(comp);
      this.hornBus = comp;
      this.hornEcho = delay;
    }
    // body of the horn: shaped like brass, with the low "hull" resonance boosted
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(512);
    for (let i = 0; i < 512; i++) { const x = (i / 256) - 1; curve[i] = Math.tanh(x * 1.8); }
    shaper.curve = curve;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1250; lp.Q.value = 0.7;
    const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 230; body.Q.value = 1.1; body.gain.value = 7;
    const bell = ctx.createBiquadFilter(); bell.type = 'peaking'; bell.frequency.value = 560; bell.Q.value = 2; bell.gain.value = 4;
    const env = ctx.createGain(); env.gain.value = 0;
    const out = ctx.createGain(); out.gain.value = vol;
    shaper.connect(lp); lp.connect(body); body.connect(bell); bell.connect(env); env.connect(out);
    out.connect(this.hornBus); out.connect(this.hornEcho);
    // two deep tones about a fifth apart (like a big ship's whistle), each a pair of slightly detuned saws
    const oscs = [];
    for (const [f, g] of [[87, 0.34], [87.4, 0.26], [130.8, 0.26], [131.4, 0.2], [43.6, 0.22]]) {
      const o = ctx.createOscillator();
      o.type = f < 60 ? 'triangle' : 'sawtooth';
      o.frequency.setValueAtTime(f * 0.91, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.22); // horns start a little flat and swell up
      const og = ctx.createGain(); og.gain.value = g;
      o.connect(og); og.connect(shaper);
      o.start(t);
      oscs.push(o);
    }
    // a breath of air through the trumpet
    const air = ctx.createBufferSource(); air.buffer = this.noiseBuf; air.loop = true;
    const af = ctx.createBiquadFilter(); af.type = 'bandpass'; af.frequency.value = 480; af.Q.value = 1.4;
    const ag = ctx.createGain(); ag.gain.value = 0.05;
    air.connect(af); af.connect(ag); ag.connect(env);
    air.start(t, Math.random());
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(1.15, t + 0.09);
    env.gain.exponentialRampToValueAtTime(0.9, t + 0.4);
    let stopped = false;
    return {
      setVol: (v) => { if (!stopped) out.gain.setTargetAtTime(v, ctx.currentTime, 0.1); },
      stop: () => {
        if (stopped) return;
        stopped = true;
        const n = ctx.currentTime;
        env.gain.cancelScheduledValues(n);
        env.gain.setValueAtTime(env.gain.value, n);
        env.gain.setTargetAtTime(0.0001, n, 0.12);
        for (const o of oscs) o.frequency.setTargetAtTime(o.frequency.value * 0.96, n, 0.2); // sags as the air runs out
        for (const o of oscs) o.stop(n + 0.9);
        air.stop(n + 0.9);
        setTimeout(() => out.disconnect(), 1200);
      },
    };
  }

  play(name, v = 1) {
    switch (name) {
      case 'click': this.tone(1300, 0.05, 'square', 0.05); break;
      case 'beep': this.tone(560, 0.2, 'sine', 0.3); break;
      case 'go': this.tone(1120, 0.55, 'sine', 0.32); this.tone(560, 0.55, 'triangle', 0.15); break;
      case 'gate': this.tone(880, 0.12, 'triangle', 0.14); this.tone(1320, 0.18, 'triangle', 0.12, 0.06); break;
      case 'coin': this.tone(988, 0.08, 'square', 0.09); this.tone(1319, 0.22, 'square', 0.09, 0.07); break;
      case 'cash': [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.16, i * 0.07)); break;
      case 'lap': this.tone(660, 0.15, 'triangle', 0.2); this.tone(990, 0.3, 'triangle', 0.2, 0.12); break;
      case 'finish': [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.4, 'triangle', 0.18, i * 0.09)); break;
      case 'splash': this.noise(0.6 * v + 0.2, 900, 0.25 * Math.min(1, v)); break;
      case 'hit': this.noise(0.25, 350, 0.35 * Math.min(1, v)); this.tone(90, 0.2, 'sine', 0.3 * Math.min(1, v), 0, 0.5); break;
      case 'boost': this.tone(220, 0.5, 'sawtooth', 0.06, 0, 2.2); break;
      case 'invite': this.tone(880, 0.12, 'sine', 0.2); this.tone(1175, 0.2, 'sine', 0.2, 0.12); break;
      case 'error': this.tone(220, 0.25, 'square', 0.08, 0, 0.7); break;
      default: break;
    }
  }
}
