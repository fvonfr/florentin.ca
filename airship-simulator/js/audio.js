// Synthesised sound: wind on the envelope and around the gondola, the two electric props
// (blade-pass hum, motor whine and air noise, all following each throttle and rpm), the gas
// valve, the water ballast, wheel rumble, branches and the occasional bird near the trees.
export class SoundEngine {
  constructor() { this.ctx = null; this.muted = false; }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = 0.7;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp); comp.connect(ctx.destination);
    // noise buffers
    const len = ctx.sampleRate * 3;
    const white = ctx.createBuffer(1, len, ctx.sampleRate), brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = white.getChannelData(0), b = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { w[i] = Math.random() * 2 - 1; last = (last + 0.02 * w[i]) / 1.02; b[i] = last * 3.5; }
    const src = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * 2); return s; };

    // wind: broadband rush + low buffet
    this.windBand = ctx.createBiquadFilter(); this.windBand.type = 'bandpass'; this.windBand.Q.value = 0.6; this.windBand.frequency.value = 500;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    src(white).connect(this.windBand); this.windBand.connect(this.windGain); this.windGain.connect(this.master);
    this.buffetLP = ctx.createBiquadFilter(); this.buffetLP.type = 'lowpass'; this.buffetLP.frequency.value = 120;
    this.buffetGain = ctx.createGain(); this.buffetGain.gain.value = 0;
    src(brown).connect(this.buffetLP); this.buffetLP.connect(this.buffetGain); this.buffetGain.connect(this.master);
    // a soft whistle in the rigging at higher speeds
    this.whistle = ctx.createBiquadFilter(); this.whistle.type = 'bandpass'; this.whistle.Q.value = 18; this.whistle.frequency.value = 1400;
    this.whistleGain = ctx.createGain(); this.whistleGain.gain.value = 0;
    src(white).connect(this.whistle); this.whistle.connect(this.whistleGain); this.whistleGain.connect(this.master);

    // props
    this.props = [0, 1].map((i) => {
      const pan = ctx.createStereoPanner(); pan.pan.value = i ? 0.55 : -0.55; pan.connect(this.master);
      const g = ctx.createGain(); g.gain.value = 0; g.connect(pan);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.7; lp.connect(g);
      const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 40;
      const humG = ctx.createGain(); humG.gain.value = 0.35; hum.connect(humG); humG.connect(lp);
      const h2 = ctx.createOscillator(); h2.type = 'triangle'; h2.frequency.value = 80;
      const h2G = ctx.createGain(); h2G.gain.value = 0.25; h2.connect(h2G); h2G.connect(lp);
      // blade "chop": amplitude modulation of noise at blade-pass frequency
      const chopN = src(white); const chopF = ctx.createBiquadFilter(); chopF.type = 'bandpass'; chopF.frequency.value = 700; chopF.Q.value = 0.8;
      const chopG = ctx.createGain(); chopG.gain.value = 0.0;
      const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 40;
      const lfoG = ctx.createGain(); lfoG.gain.value = 0.0; lfo.connect(lfoG); lfoG.connect(chopG.gain);
      chopN.connect(chopF); chopF.connect(chopG); chopG.connect(g);
      // motor whine (electrical frequency ~ 7 pole pairs x rev/s)
      const whine = ctx.createOscillator(); whine.type = 'sine'; whine.frequency.value = 300;
      const whineG = ctx.createGain(); whineG.gain.value = 0; whine.connect(whineG); whineG.connect(pan);
      const whine2 = ctx.createOscillator(); whine2.type = 'square'; whine2.frequency.value = 600;
      const w2G = ctx.createGain(); w2G.gain.value = 0; whine2.connect(w2G); w2G.connect(pan);
      [hum, h2, lfo, whine, whine2].forEach((o) => o.start());
      return { pan, g, lp, hum, h2, chopG, lfo, lfoG, chopF, whine, whineG, whine2, w2G };
    });

    // valve hiss, water dump, ground rumble, branches
    const mkNoise = (type, f, q, buf = white) => {
      const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0; src(buf).connect(fl); fl.connect(g); g.connect(this.master);
      return g;
    };
    this.valve = mkNoise('highpass', 2500, 0.7);
    this.water = mkNoise('bandpass', 380, 1.2, brown);
    this.rumble = mkNoise('lowpass', 90, 0.8, brown);
    this.branches = mkNoise('bandpass', 2200, 0.5);
    // waterfall roar: deep rumble plus a hiss of spray
    this.roarLo = mkNoise('lowpass', 700, 0.5, brown);
    this.roarHi = mkNoise('bandpass', 1600, 0.4);
    this.birdTimer = 2;
  }

  // loudness of nearby waterfalls, 0..1
  setRoar(v) {
    if (!this.ctx || this.ctx.state !== 'running' || !Number.isFinite(v)) return;
    const t = this.ctx.currentTime;
    this.roarLo.gain.setTargetAtTime(0.55 * v, t, 0.3);
    this.roarHi.gain.setTargetAtTime(0.12 * v * v, t, 0.3);
  }

  setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05); }

  update(dt, st, view) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime, k = 0.08;
    const cockpit = view === 'cockpit';
    const near = cockpit ? 1 : view === 'chase' ? 0.55 : 0.25;
    const rel = st.relWind ? Math.hypot(st.relWind[0], st.relWind[1], st.relWind[2]) : 0;
    const gust = Math.min(1, (st.windSigma || 0) / 2);
    // wind
    const wv = Math.min(1, rel / 9);
    this.windGain.gain.setTargetAtTime((0.015 + 0.42 * wv * wv) * near, t, k);
    this.windBand.frequency.setTargetAtTime(280 + 1100 * wv, t, k);
    this.buffetGain.gain.setTargetAtTime((0.06 * wv + 0.18 * gust * wv) * near, t, 0.15);
    this.whistleGain.gain.setTargetAtTime(Math.max(0, wv - 0.55) * 0.05 * near, t, k);
    this.whistle.frequency.setTargetAtTime(1100 + 900 * wv, t, k);
    // props
    for (let i = 0; i < 2; i++) {
      const p = this.props[i], ps = st.props ? st.props[i] : null;
      const rpm = ps ? Math.abs(ps.rpm) : 0;
      const load = ps ? Math.min(1, ps.elecW / 900) : 0;
      const bpf = Math.max(1, rpm / 60 * 2);
      const on = rpm > 30 ? 1 : 0;
      const vol = on * (0.05 + 0.5 * Math.pow(load, 0.6)) * (cockpit ? 0.9 : near * 1.1);
      p.g.gain.setTargetAtTime(vol, t, 0.06);
      p.hum.frequency.setTargetAtTime(bpf, t, 0.05);
      p.h2.frequency.setTargetAtTime(bpf * 2, t, 0.05);
      p.lfo.frequency.setTargetAtTime(bpf, t, 0.05);
      p.lfoG.gain.setTargetAtTime(0.5 * on * (0.3 + load), t, 0.06);
      p.chopF.frequency.setTargetAtTime(400 + bpf * 9, t, 0.05);
      p.lp.frequency.setTargetAtTime(300 + bpf * 12, t, 0.05);
      const ef = rpm / 60 * 7;
      p.whine.frequency.setTargetAtTime(Math.max(20, ef), t, 0.05);
      p.whine2.frequency.setTargetAtTime(Math.max(40, ef * 2), t, 0.05);
      p.whineG.gain.setTargetAtTime(on * (0.012 + 0.03 * load) * (cockpit ? 1 : near * 0.6), t, 0.06);
      p.w2G.gain.setTargetAtTime(on * 0.004 * load * (cockpit ? 1 : 0.4), t, 0.06);
      p.pan.pan.setTargetAtTime(cockpit ? (i ? 0.7 : -0.7) : (i ? 0.35 : -0.35), t, 0.1);
    }
    this.valve.gain.setTargetAtTime(st.venting ? 0.12 * (cockpit ? 1 : near) : 0, t, 0.05);
    this.water.gain.setTargetAtTime(st.dumping ? 0.25 * near : 0, t, 0.08);
    const rolling = st.onGround ? Math.min(1, st.groundSpeed / 3) : 0;
    this.rumble.gain.setTargetAtTime(rolling * 0.35 * near, t, 0.08);
    const ck = st.contactKinds || {};
    this.branches.gain.setTargetAtTime(Math.min(0.3, (ck.tree || 0) / 3000) * near, t, 0.05);
    // birds near trees and low over fields in daylight
    this.birdTimer -= dt;
    if (this.birdTimer < 0) {
      this.birdTimer = 3 + Math.random() * 9;
      if (st.agl < 120 && st.sunEl > 2) this.chirp(Math.max(0.02, 0.09 * (1 - st.agl / 120)) * near);
    }
  }

  chirp(vol) {
    const ctx = this.ctx, t = ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 4), f0 = 2600 + Math.random() * 1800;
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      const s = t + i * (0.09 + Math.random() * 0.05);
      o.frequency.setValueAtTime(f0, s); o.frequency.exponentialRampToValueAtTime(f0 * (1.25 + Math.random() * 0.4), s + 0.06);
      g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(vol, s + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.08);
      const pan = ctx.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8;
      o.connect(g); g.connect(pan); pan.connect(this.master);
      o.start(s); o.stop(s + 0.1);
    }
  }

  // a cowbell: a few inharmonic partials with a quick decay
  bell(vol, pan) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, t = ctx.currentTime, f0 = 520 + Math.random() * 380;
    const p = ctx.createStereoPanner(); p.pan.value = pan; p.connect(this.master);
    for (const [m, a] of [[1, 1], [2.4, 0.5], [3.9, 0.3], [5.6, 0.15]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f0 * m;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * a, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5 / Math.sqrt(m));
      o.connect(g); g.connect(p); o.start(t); o.stop(t + 0.6);
    }
  }

  thump(vol) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.32);
  }
}
