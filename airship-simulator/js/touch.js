// On-screen controls for phones and tablets (landscape). They drive the same Controls
// object as the keyboard: sliders set throttle and tilt, the stick moves elevator and
// rudder, and the buttons press or hold the same keys.
const $ = (id) => document.getElementById(id);

export const TOUCH_HELP = [
  ['Flying', [
    ['Right stick', 'Elevator and rudder: push up for nose down, pull down for nose up, sideways to turn'],
    ['Throttle slider', 'Both props; below the middle line is reverse'],
    ['Tilt slider', 'Tilt the props up or down for vectored thrust'],
    ['◀ ▶', 'Hold to split the throttles and swing the nose at low speed'],
  ]],
  ['Lift and the rest', [
    ['Release', 'Let go of the mooring mast'],
    ['Vent / Ballast', 'Hold to vent hydrogen or dump water'],
    ['Pedal', 'Pedal effort: off, 75, 100, 150 W'],
    ['Trim', 'Elevator trim, ballonet air, seat, level props, idle, sound'],
    ['View', 'Chase, cockpit, ground observer'],
    ['Drag, pinch', 'Drag the scene to look around, pinch to zoom'],
    ['Gauges', 'Full instrument panel'],
  ]],
];

export function setupTouch(controls, hooks) {
  document.body.classList.add('touch');

  // hold buttons and tap buttons
  for (const el of document.querySelectorAll('[data-hold]')) {
    const code = el.dataset.hold;
    const on = (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (_) { /* synthetic event */ } controls.virtual.add(code); el.classList.add('on'); };
    const off = () => { controls.virtual.delete(code); el.classList.remove('on'); };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('lostpointercapture', off);
  }
  for (const el of document.querySelectorAll('[data-tap]')) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.classList.add('on'); });
    const up = () => el.classList.remove('on');
    el.addEventListener('pointerup', (e) => { up(); controls.press(el.dataset.tap); });
    el.addEventListener('pointercancel', up);
  }

  // vertical sliders
  const slider = (el, get, set, min, max, snap) => {
    const thumb = el.querySelector('.thumb'), fill = el.querySelector('.sfill');
    const zeroAt = (0 - min) / (max - min);
    const move = (e) => {
      const r = el.getBoundingClientRect();
      let f = 1 - (e.clientY - r.top - 18) / (r.height - 36);
      f = Math.max(0, Math.min(1, f));
      let v = min + f * (max - min);
      if (Math.abs(v) < snap) v = 0;
      set(v);
    };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ } el.classList.add('on'); move(e); });
    el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) move(e); });
    el.addEventListener('pointerup', () => el.classList.remove('on'));
    return () => {
      const f = (get() - min) / (max - min);
      thumb.style.bottom = `calc(${f * 100}% - ${f * 36}px)`;
      const a = Math.min(f, zeroAt), b = Math.max(f, zeroAt);
      fill.style.bottom = `calc(${a * 100}% - ${a * 36}px + 18px)`;
      fill.style.height = `calc(${(b - a) * 100}% - ${(b - a) * 36}px)`;
      fill.classList.toggle('neg', get() < 0);
    };
  };
  const drawThr = slider($('thrSlider'), () => controls.throttle, (v) => { controls.throttle = v; }, -1, 1, 0.05);
  const drawTilt = slider($('tiltSlider'), () => controls.tilt, (v) => { controls.tilt = v; }, -90, 90, 4);
  const thrVal = $('thrVal'), tiltVal = $('tiltVal');

  // flight stick
  const stick = $('stick'), knob = stick.querySelector('.knob');
  const sMove = (e) => {
    const r = stick.getBoundingClientRect();
    const R = r.width / 2;
    let x = (e.clientX - r.left - R) / (R * 0.8), y = (e.clientY - r.top - R) / (R * 0.8);
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    controls.stick.x = x; controls.stick.y = y; controls.stick.active = true;
  };
  stick.addEventListener('pointerdown', (e) => { e.preventDefault(); try { stick.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ } sMove(e); });
  stick.addEventListener('pointermove', (e) => { if (stick.hasPointerCapture(e.pointerId)) sMove(e); });
  const sEnd = () => { controls.stick.active = false; controls.stick.x = 0; controls.stick.y = 0; };
  stick.addEventListener('pointerup', sEnd);
  stick.addEventListener('pointercancel', sEnd);

  // drawers
  $('t_trim').addEventListener('click', () => $('trimDrawer').classList.toggle('show'));
  $('t_gauges').addEventListener('click', () => { hooks.gauges(); document.body.classList.toggle('gauges'); });
  $('t_full').addEventListener('click', () => {
    const d = document.documentElement;
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else (d.requestFullscreen || d.webkitRequestFullscreen).call(d).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => hooks.toast('This app does not allow full screen here.'));
    } catch (e) { hooks.toast('This app does not allow full screen here.'); }
  });
  $('rotateGo').addEventListener('click', () => document.body.classList.add('portraitOk'));

  return function draw() {
    drawThr(); drawTilt();
    thrVal.textContent = `${Math.round(controls.throttle * 100)} %`;
    tiltVal.textContent = `${Math.round(controls.tilt)}°`;
    const s = controls.stick;
    const k = stick.clientWidth * 0.4;
    knob.style.transform = `translate(${s.x * k}px, ${s.y * k}px)`;
  };
}
