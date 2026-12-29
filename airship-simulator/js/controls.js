// Keyboard controls. Flight surfaces ramp in and spring back so a tap gives a small input
// and holding gives full deflection, like moving a real wheel or bar.
export const KEYMAP = [
  ['Flying', [
    ['↑ / ↓', 'Elevator: nose down / nose up (springs back)'],
    ['← / →', 'Rudder: nose left / right (springs back)'],
    ['I / K', 'Elevator trim: nose down / nose up'],
  ]],
  ['Power', [
    ['W / S', 'Both throttles up / down (below zero is reverse)'],
    ['Z', 'Throttles to idle'],
    ['Q / E', 'Split throttle to swing the nose left / right'],
    ['R / F', 'Tilt the props up / down (vectored thrust)'],
    ['T', 'Props back to level'],
    ['P', 'Pedal effort: off, 75, 100, 150 W'],
  ]],
  ['Lift and trim', [
    ['V (hold)', 'Vent hydrogen through the valve'],
    ['B (hold)', 'Dump water ballast'],
    ['[ / ]', 'Move ballonet air aft / forward (nose up / down)'],
    [', / .', 'Lean or slide seat aft / forward'],
    ['H', 'Release from the mooring mast'],
  ]],
  ['View and sim', [
    ['C', 'Camera: chase, cockpit, ground observer, slow cinematic orbit'],
    ['O', 'Photo mode: pause, move the camera, change the field of view'],
    ['Mouse drag / wheel', 'Look around / zoom'],
    ['Esc', 'Pause and settings'],
    ['F1 or ?', 'Show or hide these keys'],
    ['M', 'Sound on or off'],
    ['U', 'Instruments: all, top bar only, none'],
  ]],
];

export class Controls {
  constructor() {
    this.down = new Set();
    this.virtual = new Set();          // held on-screen buttons, as key codes
    this.stick = { x: 0, y: 0, active: false }; // on-screen flight stick
    this.gamepad = null;
    this.padPrev = [];
    this.throttle = 0; this.diff = 0; this.tilt = 0;
    this.elevator = 0; this.rudder = 0; this.pedalLevel = 0;
    this.handlers = {};
    const block = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'F1', 'Slash', 'Quote', 'Semicolon']);
    addEventListener('keydown', (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (block.has(e.code)) e.preventDefault();
      if (!this.down.has(e.code)) this._press(e.code, e);
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }
  on(name, fn) { this.handlers[name] = fn; }
  press(code) { this._press(code); }
  _emit(n) { this.handlers[n] && this.handlers[n](); }
  _press(code, e) {
    switch (code) {
      case 'KeyP': this.pedalLevel = (this.pedalLevel + 1) % 4; this._emit('pedal'); break;
      case 'KeyH': this._emit('release'); break;
      case 'KeyC': this._emit('camera'); break;
      case 'KeyM': this._emit('mute'); break;
      case 'KeyU': this._emit('instruments'); break;
      case 'KeyO': this._emit('photo'); break;
      case 'Escape': this._emit('menu'); break;
      case 'F1': case 'Slash': this._emit('help'); break;
      case 'KeyT': this.tilt = 0; break;
      case 'KeyZ': this.throttle = 0; break;
    }
  }
  // returns the control frame for the flight model
  frame(dt) {
    const d = this.down, v = this.virtual;
    const pad = this._pad();
    const h = (c) => d.has(c) || v.has(c) || pad.held.has(c);
    const ramp = (cur, tgt, up, back) => {
      const r = (Math.abs(tgt) > Math.abs(cur) && Math.sign(tgt) === Math.sign(cur || tgt)) ? up : back;
      return cur + Math.max(-r * dt, Math.min(r * dt, tgt - cur));
    };
    const elevT = (h('ArrowDown') ? 1 : 0) - (h('ArrowUp') ? 1 : 0);
    const rudT = (h('ArrowRight') ? 1 : 0) - (h('ArrowLeft') ? 1 : 0);
    const diffT = (h('KeyE') ? 1 : 0) - (h('KeyQ') ? 1 : 0);
    const st = this.stick;
    if (st.active || pad.axes) {
      // analogue stick (on screen or gamepad): follow it with a short servo lag
      const ex = st.active ? -st.y : pad.elev, rx = st.active ? st.x : pad.rud;
      this.elevator = ramp(this.elevator, ex, 4, 4);
      this.rudder = ramp(this.rudder, rx, 4, 4);
    } else {
      this.elevator = ramp(this.elevator, elevT, 1.6, 3.0);
      this.rudder = ramp(this.rudder, rudT, 1.6, 3.0);
    }
    this.diff = ramp(this.diff, pad.axes && Math.abs(pad.diff) > 0.1 ? pad.diff : diffT, 2.0, 3.0);
    if (pad.axes) {
      this.throttle = Math.max(-1, Math.min(1, this.throttle + pad.thr * 0.5 * dt));
      this.tilt = Math.max(-90, Math.min(90, this.tilt + pad.tilt * 45 * dt));
    }
    if (h('KeyW')) this.throttle = Math.min(1, this.throttle + 0.35 * dt);
    if (h('KeyS')) this.throttle = Math.max(-1, this.throttle - 0.35 * dt);
    if (h('KeyR')) this.tilt = Math.min(90, this.tilt + 35 * dt);
    if (h('KeyF')) this.tilt = Math.max(-90, this.tilt - 35 * dt);
    return {
      throttle: this.throttle, diff: this.diff, tilt: this.tilt,
      elevator: this.elevator, rudder: this.rudder,
      trimRate: (h('KeyK') ? 1 : 0) - (h('KeyI') ? 1 : 0),
      vent: h('KeyV'), dump: h('KeyB'),
      ballonetRate: (h('BracketRight') ? 1 : 0) - (h('BracketLeft') ? 1 : 0),
      shiftRate: (h('Period') ? 1 : 0) - (h('Comma') ? 1 : 0),
      pedalLevel: this.pedalLevel,
    };
  }

  // Bluetooth or USB gamepad, standard layout. Right stick: elevator and rudder.
  // Left stick: throttle (up/down) and split (left/right). Triggers: tilt down / up.
  // A release, B vent (hold), X ballast (hold), Y camera, Start menu, Back pedals,
  // D-pad up/down trim, left/right ballonet trim.
  _pad() {
    const out = { axes: false, held: new Set(), elev: 0, rud: 0, thr: 0, diff: 0, tilt: 0 };
    let pads = [];
    try { pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; } catch (e) { pads = []; }
    const g = pads[0];
    if (!g) { this.gamepad = null; return out; }
    if (!this.gamepad) this._emit('gamepad');
    this.gamepad = g.id;
    const dz = (x) => (Math.abs(x) < 0.12 ? 0 : (x - Math.sign(x) * 0.12) / 0.88);
    const ax = (i) => dz(g.axes[i] || 0);
    const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed);
    const bv = (i) => (g.buttons[i] ? g.buttons[i].value : 0);
    out.rud = ax(2); out.elev = ax(3); // stick back (positive) = nose up
    out.thr = -ax(1); out.diff = ax(0);
    out.tilt = bv(7) - bv(6);
    out.axes = Math.abs(out.rud) + Math.abs(out.elev) + Math.abs(out.thr) + Math.abs(out.diff) + Math.abs(out.tilt) > 0 || this._padActive;
    if (out.axes) this._padActive = true;
    if (b(1)) out.held.add('KeyV');
    if (b(2)) out.held.add('KeyB');
    if (b(12)) out.held.add('KeyI');
    if (b(13)) out.held.add('KeyK');
    if (b(14)) out.held.add('BracketLeft');
    if (b(15)) out.held.add('BracketRight');
    const taps = { 0: 'KeyH', 3: 'KeyC', 9: 'Escape', 8: 'KeyP', 10: 'KeyT', 11: 'KeyZ' };
    for (const [i, code] of Object.entries(taps)) {
      const now = b(+i);
      if (now && !this.padPrev[i]) this._press(code);
      this.padPrev[i] = now;
    }
    return out;
  }
}
