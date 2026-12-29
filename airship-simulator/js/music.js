// Background music: two takes of "Cloudborne Caravan" played in turn, forever.
// Each take builds to an ending, so instead of `loop` the next take fades in
// over the last few seconds of the current one. Plain <audio> elements stream
// the MP3s, so nothing is decoded up front. Browsers only allow sound after a
// click or tap, so start() is called from the Fly button.

const TRACKS = ['music/cloudborne-caravan.mp3', 'music/cloudborne-caravan_alt.mp3'];
const FADE = 4; // seconds of crossfade between takes

export class Music {
  constructor() {
    this.on = true;
    this.volume = 0.5;
    this.started = false;
    this.cur = 0; // index of the take now playing
    this.players = TRACKS.map((src) => {
      const a = new Audio();
      a.preload = 'none';
      a.src = src;
      a.volume = 0;
      return a;
    });
    this.fade = [0, 0]; // per-player fade multiplier 0..1
    this.target = [0, 0];
    this._tick = this._tick.bind(this);
    document.addEventListener('visibilitychange', () => this._sync());
  }

  // Called from a user gesture.
  start() {
    if (this.started) return;
    this.started = true;
    this.players[0].preload = 'auto';
    this._sync();
    this._last = performance.now();
    // A timer, not animation frames, so fades keep time when frames are slow.
    setInterval(this._tick, 100);
  }

  setOn(on) { this.on = on; this._sync(); }
  setVolume(v) { this.volume = Math.max(0, Math.min(1, v)); this._apply(); }

  _audible() { return this.started && this.on && document.visibilityState !== 'hidden'; }

  _sync() {
    if (!this.started) return;
    const p = this.players[this.cur];
    if (this._audible()) {
      this.target[this.cur] = 1;
      if (p.paused) p.play().catch(() => { /* blocked until the next gesture */ });
    } else {
      // Pause right away; resume from the same spot.
      for (const [i, a] of this.players.entries()) { if (!a.paused) a.pause(); this.fade[i] = 0; this.target[i] = 0; }
      this._apply();
    }
  }

  _apply() {
    for (const [i, a] of this.players.entries()) a.volume = Math.max(0, Math.min(1, this.fade[i] * this.volume));
  }

  _tick() {
    const now = performance.now();
    const dt = Math.min(0.5, (now - this._last) / 1000); this._last = now;
    if (this._audible()) {
      const p = this.players[this.cur];
      const left = (p.duration || Infinity) - p.currentTime;
      // Near the end of this take, bring in the other one.
      if (left < FADE || p.ended) {
        const nxt = 1 - this.cur, q = this.players[nxt];
        q.currentTime = 0; q.preload = 'auto';
        q.play().catch(() => {});
        this.target[this.cur] = 0; this.target[nxt] = 1;
        this.cur = nxt;
      }
      // Warm up the next take a minute ahead so the switch doesn't stall.
      if (left < 60) this.players[1 - this.cur].preload = 'auto';
    }
    for (let i = 0; i < 2; i++) {
      const step = dt / FADE;
      this.fade[i] += Math.max(-step, Math.min(step, this.target[i] - this.fade[i]));
      if (this.fade[i] <= 0 && this.target[i] === 0 && !this.players[i].paused && i !== this.cur) this.players[i].pause();
    }
    this._apply();
  }
}
