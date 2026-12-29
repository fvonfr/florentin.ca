import * as THREE from '../lib/three.module.min.js';
import { SHIPS, WORLD, PLACE, PLACES } from './config.js';
import { Terrain, MAST, FIELD, AIR_START } from './terrain.js';
import { WindField } from './wind.js';
import { Airship } from './physics.js';
import { sunPosition, sunVector, clearSky } from './atmos.js';
import { World } from './scene.js';
import { Valley } from './valley.js';
import { spotList } from './spots.js';
import { Post } from './post.js';
import { LAUT } from './terrain.js';
import { ShipModel } from './shipmodel.js';
import { SoundEngine } from './audio.js';
import { Music } from './music.js';
import { Controls, KEYMAP } from './controls.js';
import { HUD } from './hud.js';
import { setupTouch, TOUCH_HELP } from './touch.js';

const $ = (id) => document.getElementById(id);
const DEFAULTS = { place: 'lauterbrunnen', hour: 7.5, rate: 1, wind: 10, windFrom: 250, gust: 1, clouds: 0.3, quality: 'high', heaviness: 2, reflections: 'on', music: 'on', musicVol: 50 };
const isTouch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
let settings = { ...DEFAULTS, quality: isTouch ? 'phone' : DEFAULTS.quality };
try { Object.assign(settings, JSON.parse(localStorage.getItem('airshipSim.settings') || '{}')); } catch (e) { /* storage unavailable */ }
settings.place = PLACE;
const save = () => { try { localStorage.setItem('airshipSim.settings', JSON.stringify(settings)); } catch (e) { /* ignore */ } };

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
function progress(text, f) { $('loadText').textContent = text; $('loadBar').style.width = `${Math.round(f * 100)}%`; }

for (const a of document.querySelectorAll('#placePick a')) {
  a.classList.toggle('on', a.dataset.p === PLACE);
  a.onclick = () => {
    if (a.dataset.p === PLACE) return;
    settings.place = a.dataset.p; save();
    const u = new URL(location.href); u.searchParams.set('place', a.dataset.p); location.replace(u.toString());
  };
}

async function boot() {
  progress({ jungle: 'Shaping the plateau, the gorge and its waterfalls', lauterbrunnen: 'Shaping the Lauterbrunnen valley from real elevation data' }[PLACE] || 'Shaping the valley, river and mountains', 0.05); await frame();
  const terrain = new Terrain();
  progress('Working out how the wind flows over the hills', 0.4); await frame();
  const wind = new WindField(terrain);
  wind.setWind(settings.wind, settings.windFrom, settings.gust);
  progress('Lighting the scene', 0.65); await frame();

  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.5;
  const world = new World(renderer, terrain);
  world.setReflections(settings.reflections !== 'off');
  world.setQuality(settings.quality);
  world.setCloudCover(settings.clouds);
  if (LAUT) { progress('Building Lauterbrunnen: river, chalets, railways', 0.8); await frame(); world.valley = new Valley(world, terrain); }
  progress('Inflating the envelope', 0.85); await frame();

  const def = SHIPS.blimp1;
  const ship = new Airship(def, terrain, wind);
  const model = new ShipModel(def);
  world.scene.add(model.root);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 120000);
  const post = new Post(renderer, world.scene, camera);
  post.configure(settings.quality);
  const sound = new SoundEngine();
  const music = new Music();
  music.setOn(settings.music !== 'off'); music.setVolume(settings.musicVol / 100);
  const controls = new Controls();
  const hud = new HUD();

  // ------------------------------------------------------------ sim state
  let simTime = 0, paused = false, hour0 = settings.hour;
  const envAt = (hour, x, y, z) => {
    const s = sunPosition(hour, WORLD.latitude, WORLD.dayOfYear);
    const cs = clearSky(s.elevation);
    const vec = sunVector(s.elevation, s.azimuth);
    const shade = (1 - 0.85 * world.clouds.shadowAt(x, y, z, vec)) * (0.12 + 0.88 * terrain.sunlit(x, y + 6, z, vec));
    return { hour, sunEl: s.elevation, sunAz: s.azimuth, sunVec: vec, dni: cs.dni, dhi: cs.dhi, shade };
  };
  function restart(mode, spot) {
    hour0 = settings.hour; simTime = 0;
    const wfrom = settings.windFrom;
    const e = envAt(hour0, MAST.x, 310, MAST.z);
    if (spot) {
      // one of the starting viewpoints: in the air, facing the thing to see
      ship.reset({ mode: 'air', hour: hour0, x: spot.x, z: spot.z, agl: spot.agl, heading: spot.heading, speedKmh: spot.kmh ?? 8, heaviness: 0, mast: MAST, env: envAt(hour0, spot.x, 900, spot.z) });
      controls.throttle = spot.throttle ?? 0.12; controls.tilt = 0; controls.pedalLevel = 0;
      if (spot.onStart) spot.onStart();
      cam.smoothPos = null;
      hud.toast(spot.text);
      return;
    }
    if (mode === 'air') {
      const A = AIR_START;
      ship.reset({ mode: 'air', hour: hour0, x: A.x, z: A.z, agl: A.agl, heading: A.heading, speedKmh: 15, heaviness: settings.heaviness, mast: MAST, env: e });
      controls.throttle = 0.25;
    } else {
      ship.reset({ mode: 'mast', hour: hour0, heading: wfrom, heaviness: settings.heaviness, mast: MAST, env: e });
      controls.throttle = 0;
      // let it settle on the mast
      const c = controls.frame(0);
      for (let i = 0; i < 240; i++) ship.step(1 / 120, { ...c, throttle: 0 }, e);
    }
    controls.tilt = 0; controls.pedalLevel = 0;
    hud.toast(mode === 'air' ? AIR_START.text : `On the mast at the field. ${ship.useful.toFixed(0)} kg of useful load aboard to weigh off ${settings.heaviness} kg heavy.`);
  }
  restart('mast');

  // ------------------------------------------------------------ camera
  const views = ['chase', 'cockpit', 'ground', 'cinematic'];
  const photo = { on: false, yaw: 210, pitch: 10, dist: 60, fov: 50, save: false };
  const cine = { yaw: 0, smooth: null };
  let view = 'chase';
  const cam = { yaw: 200, pitch: 12, dist: 48, lookYaw: 0, lookPitch: -8, fov: 72, smoothPos: null };
  const ptrs = new Map();
  let pinchD = 0;
  canvas.addEventListener('pointerdown', (e) => { ptrs.set(e.pointerId, [e.clientX, e.clientY]); canvas.setPointerCapture(e.pointerId); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinchD = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
  const ptrUp = (e) => { ptrs.delete(e.pointerId); };
  canvas.addEventListener('pointerup', ptrUp); canvas.addEventListener('pointercancel', ptrUp);
  canvas.addEventListener('pointermove', (e) => {
    const prev = ptrs.get(e.pointerId);
    if (!prev) return;
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinchD > 0) zoom(pinchD / d);
      pinchD = d;
      return;
    }
    const dx = e.clientX - prev[0], dy = e.clientY - prev[1];
    if (photo.on) { photo.yaw -= dx * 0.3; photo.pitch = Math.max(-15, Math.min(88, photo.pitch + dy * 0.25)); return; }
    if (view === 'cockpit') { cam.lookYaw -= dx * 0.25; cam.lookPitch = Math.max(-80, Math.min(80, cam.lookPitch - dy * 0.25)); }
    else { cam.yaw -= dx * 0.3; cam.pitch = Math.max(-20, Math.min(85, cam.pitch + dy * 0.25)); }
  });
  const zoom = (f) => {
    if (photo.on) { photo.dist = Math.max(8, Math.min(600, photo.dist * f)); $('p_dist').value = photo.dist; $('po_dist').textContent = `${Math.round(photo.dist)} m`; return; }
    if (view === 'chase') cam.dist = Math.max(10, Math.min(400, cam.dist * f));
    else cam.fov = Math.max(15, Math.min(90, cam.fov * f));
  };
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });

  const tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3();
  const groundEye = new THREE.Vector3(FIELD.x + 95, terrain.height(FIELD.x + 95, FIELD.z - 80) + 1.7, FIELD.z - 80);
  function updateCamera(dt) {
    const p = ship.pos;
    const q = new THREE.Quaternion(ship.q[1], ship.q[2], ship.q[3], ship.q[0]);
    if (photo.on || view === 'cinematic') {
      // photo mode: an orbit you set; cinematic: a slow drift around the ship
      let yaw, pit, dist, fov;
      if (photo.on) { yaw = photo.yaw; pit = photo.pitch; dist = photo.dist; fov = photo.fov; }
      else { cine.yaw += dt * 2.2; yaw = 200 + cine.yaw; pit = 9 + 5 * Math.sin(cine.yaw * 0.021); dist = 95 + 35 * Math.sin(cine.yaw * 0.013); fov = 42; }
      const yr = yaw * Math.PI / 180, pr = pit * Math.PI / 180;
      const target = new THREE.Vector3(p[0], p[1] - 1.5, p[2]);
      const want = target.clone().add(new THREE.Vector3(Math.sin(yr) * Math.cos(pr), Math.sin(pr), -Math.cos(yr) * Math.cos(pr)).multiplyScalar(dist));
      if (!cine.smooth || photo.on) cine.smooth = want.clone();
      cine.smooth.lerp(want, 1 - Math.exp(-dt * 1.5));
      const gy = terrain.surface(cine.smooth.x, cine.smooth.z) + 2;
      if (cine.smooth.y < gy) cine.smooth.y = gy;
      camera.position.copy(cine.smooth);
      camera.lookAt(target);
      camera.fov = fov; camera.near = 0.3;
    } else if (view === 'cockpit') {
      const g = def.gondolaPos;
      const head = new THREE.Vector3(g[0] - 0.13 + ship.pilotShift * def.pilotShiftMax, g[1] + 0.68, 0).applyQuaternion(q).add(new THREE.Vector3(...p));
      camera.position.copy(head);
      camera.quaternion.copy(q)
        .multiply(tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (-90 + cam.lookYaw) * Math.PI / 180))
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), cam.lookPitch * Math.PI / 180));
      camera.fov = cam.fov; camera.near = 0.05;
    } else if (view === 'chase') {
      const hdg = Math.atan2(...(() => { const f = new THREE.Vector3(1, 0, 0).applyQuaternion(q); return [f.x, -f.z]; })());
      const yaw = hdg + (cam.yaw) * Math.PI / 180, pit = cam.pitch * Math.PI / 180;
      const target = new THREE.Vector3(p[0], p[1] - 1.5, p[2]);
      const off = new THREE.Vector3(Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)).multiplyScalar(cam.dist);
      const want = target.clone().add(off);
      if (!cam.smoothPos) cam.smoothPos = want.clone();
      cam.smoothPos.lerp(want, 1 - Math.exp(-dt * 2.6));
      const gy = terrain.surface(cam.smoothPos.x, cam.smoothPos.z) + 2;
      if (cam.smoothPos.y < gy) cam.smoothPos.y = gy;
      camera.position.copy(cam.smoothPos);
      camera.lookAt(target);
      camera.fov = 55; camera.near = 0.3;
    } else {
      camera.position.copy(groundEye);
      const target = new THREE.Vector3(p[0], p[1] - 1.5, p[2]);
      camera.lookAt(target);
      const d = groundEye.distanceTo(target);
      camera.fov = Math.max(3, Math.min(60, 2 * Math.atan(16 / d) * 180 / Math.PI));
      camera.near = 0.5;
    }
    camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------ UI wiring
  controls.on('release', () => { if (ship.moored) ship.release(); });
  controls.on('camera', () => { view = views[(views.indexOf(view) + 1) % views.length]; cam.smoothPos = null; cine.smooth = null; hud.toast({ chase: 'Chase view', cockpit: 'Cockpit view', ground: 'Ground observer at the field', cinematic: 'Cinematic camera' }[view]); });
  controls.on('mute', () => { sound.setMuted(!sound.muted); hud.toast(sound.muted ? 'Sound off' : 'Sound on'); });
  controls.on('help', () => $('help').classList.toggle('show'));
  const dash = document.querySelector('.dash');
  let hudState = 0;
  const cycleHud = () => {
    hudState = (hudState + 1) % 3;
    if (isTouch) { document.body.classList.toggle('clean', hudState === 2); if (hudState === 2) hud.toast('Instruments hidden. Tap the screen with three fingers, or Menu, to bring them back.'); }
    else { dash.classList.toggle('hide', hudState >= 1); document.body.classList.toggle('clean', hudState === 2); }
    $('b_hud').textContent = hudState === 2 ? 'Show instruments' : 'Hide instruments';
  };
  controls.on('instruments', () => { if (isTouch && hudState === 0) { dash.classList.toggle('showTouch'); document.body.classList.toggle('gauges'); } else cycleHud(); });
  canvas.addEventListener('touchstart', (e) => { if (e.touches.length === 3 && hudState === 2) { hudState = 1; cycleHud(); } });
  const setPhoto = (on) => {
    photo.on = on; paused = on || $('menu').classList.contains('show');
    document.body.classList.toggle('photo', on);
    if (on) {
      const f = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(ship.q[1], ship.q[2], ship.q[3], ship.q[0]));
      photo.yaw = Math.atan2(f.x, -f.z) * 180 / Math.PI + (view === 'chase' ? cam.yaw : 200);
      photo.pitch = 10; photo.fov = Number($('p_fov').value); photo.dist = Number($('p_dist').value);
      $('po_fov').textContent = `${photo.fov}°`; $('po_dist').textContent = `${photo.dist} m`;
    } else cine.smooth = null;
  };
  controls.on('photo', () => setPhoto(!photo.on));
  $('p_fov').addEventListener('input', () => { photo.fov = Number($('p_fov').value); $('po_fov').textContent = `${photo.fov}°`; });
  $('p_dist').addEventListener('input', () => { photo.dist = Number($('p_dist').value); $('po_dist').textContent = `${photo.dist} m`; });
  $('p_exit').onclick = () => setPhoto(false);
  $('p_save').onclick = () => { photo.save = true; };
  controls.on('gamepad', () => hud.toast('Gamepad connected: right stick flies, left stick is throttle, triggers tilt the props.'));
  const drawTouch = isTouch ? setupTouch(controls, { gauges: () => dash.classList.toggle('showTouch'), toast: (t) => hud.toast(t) }) : null;
  controls.on('pedal', () => {
    const lv = controls.pedalLevel, pb = $('t_pedal');
    if (pb) pb.textContent = lv ? `Pedal ${[0, 75, 100, 150][lv]}` : 'Pedal';
    hud.toast(['Stopped pedalling', 'Pedalling easy, 75 W', 'Pedalling steady, 100 W', 'Pedalling hard, 150 W (tiring)'][lv]);
  });
  controls.on('menu', () => toggleMenu());

  const helpRows = isTouch ? TOUCH_HELP : KEYMAP;
  if (isTouch) $('moored').textContent = 'Moored to the mast. Tap Release to fly.';
  if (isTouch) {
    $('helpTitle').textContent = 'Touch controls';
    $('helpNote').textContent = 'Start: you are on the mast, weighed off a little heavy. Push the throttle slider up to about 50 %, slide the tilt up a little, tap Release, and climb away into the wind with small stick inputs. To lose height, hold Vent or tilt the props down; to gain it, hold Ballast or tilt them up. Bluetooth gamepads work too. Settings are under Menu.';
  }
  $('helpClose').onclick = () => $('help').classList.remove('show');
  $('help').addEventListener('click', (e) => { if (e.target.id === 'help') $('help').classList.remove('show'); });
  $('helpList').innerHTML = helpRows.map(([title, rows]) => `<section><h3>${title}</h3>${rows.map(([k, t]) => `<p><kbd>${k}</kbd><span>${t}</span></p>`).join('')}</section>`).join('');

  const PRESETS = {
    misty: { hour: 6.75, clouds: 0.25, wind: 4, gust: 0.5 },
    clear: { hour: 14.5, clouds: 0.12, wind: 9, gust: 1 },
    golden: { hour: 19.25, clouds: 0.3, wind: 6, gust: 0.5 },
    night: { hour: 23, clouds: 0.1, wind: 3, gust: 0.5 },
  };
  $('s_preset').value = 'custom';
  $('s_preset').addEventListener('input', () => {
    const P = PRESETS[$('s_preset').value];
    world.preset = $('s_preset').value;
    if (!P) return;
    for (const [k, v] of Object.entries(P)) { settings[k] = v; $('s_' + k).value = v; $('s_' + k).dispatchEvent(new Event('show')); applySettings(k); }
    save();
  });
  const fields = ['place', 'hour', 'rate', 'wind', 'windFrom', 'gust', 'clouds', 'quality', 'reflections', 'heaviness', 'music', 'musicVol'];
  const labels = {
    place: (v) => (v === PLACE ? '' : 'reloads'),
    hour: (v) => { const h = Math.floor(v), m = Math.round((v - h) * 60); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; },
    rate: (v) => `${v}×`, wind: (v) => `${v} km/h`, windFrom: (v) => `${v}° (${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(v / 45) % 8]})`,
    gust: (v) => ['calm', 'light', 'normal', 'gusty', 'rough'][Math.round(v * 2)] || v, clouds: (v) => `${Math.round(v * 100)} %`, quality: (v) => v, reflections: (v) => v, heaviness: (v) => `${v} kg heavy`,
    music: (v) => v, musicVol: (v) => `${v} %`,
  };
  for (const f of fields) {
    const el = $('s_' + f);
    el.value = settings[f];
    const out = $('o_' + f);
    const show = () => { if (out) out.textContent = labels[f](el.type === 'range' ? Number(el.value) : el.value); };
    show();
    el.addEventListener('show', show);
    el.addEventListener('input', () => {
      settings[f] = el.type === 'range' ? Number(el.value) : (f === 'rate' ? Number(el.value) : el.value);
      show(); save(); applySettings(f);
    });
  }
  function applySettings(f) {
    if (f === 'place' && settings.place !== PLACE && PLACES[settings.place]) {
      $('o_place').textContent = 'loading…'; save();
      const u = new URL(location.href); u.searchParams.set('place', settings.place);
      location.replace(u.toString());
      return;
    }
    if (f === 'wind' || f === 'windFrom' || f === 'gust') wind.setWind(settings.wind, settings.windFrom, settings.gust);
    if (f === 'clouds') world.setCloudCover(settings.clouds);
    if (f === 'reflections') world.setReflections(settings.reflections !== 'off');
    if (f === 'quality') { world.setQuality(settings.quality); post.configure(settings.quality); resize(); }
    if (f === 'hour') { hour0 = settings.hour - simTime / 3600; }
    if (f === 'music') music.setOn(settings.music !== 'off');
    if (f === 'musicVol') { music.setVolume(settings.musicVol / 100); }
    if (['hour', 'clouds', 'wind', 'gust'].includes(f) && document.activeElement && document.activeElement.id === 's_' + f) { $('s_preset').value = 'custom'; world.preset = 'custom'; }
  }
  function toggleMenu(force) {
    const open = force ?? !$('menu').classList.contains('show');
    $('menu').classList.toggle('show', open);
    paused = open || photo.on;
  }
  $('b_resume').onclick = () => toggleMenu(false);
  $('b_mast').onclick = () => { restart('mast'); toggleMenu(false); };
  $('b_air').onclick = () => { restart('air'); toggleMenu(false); };
  // starting viewpoints (Lauterbrunnen)
  const spots = world.valley ? spotList(world, terrain) : [];
  if (spots.length) {
    const fill = (sel) => { sel.innerHTML = ''; for (const [i, sp] of spots.entries()) { const o = document.createElement('option'); o.value = i; o.textContent = sp.label; sel.appendChild(o); } };
    fill($('s_spot')); fill($('startSpot'));
    const mastOpt = document.createElement('option'); mastOpt.value = -1; mastOpt.textContent = 'On the mast at the field'; $('startSpot').prepend(mastOpt); $('startSpot').value = -1;
    $('spotRow').hidden = false; $('startAt').hidden = false;
    $('b_spot').onclick = () => { restart('air', spots[+$('s_spot').value]); toggleMenu(false); };
  }
  $('b_mute').onclick = () => { sound.setMuted(!sound.muted); $('b_mute').textContent = sound.muted ? 'Sound on' : 'Sound off'; };
  $('b_keys').onclick = () => $('help').classList.add('show');
  $('b_photo').onclick = () => { toggleMenu(false); setPhoto(true); };
  $('b_hud').onclick = () => { if (hudState === 2) { hudState = 1; } else hudState = 1; cycleHud(); toggleMenu(false); };
  $('menuBtn').onclick = () => toggleMenu();

  function resize() {
    const w = innerWidth, h = innerHeight;
    const pr = Math.min(devicePixelRatio, { high: 2, medium: 1.5, low: 1, phone: 1.35 }[settings.quality] || 1);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    post.setSize(w, h, pr);
  }
  addEventListener('resize', resize); resize();

  progress('Ready', 1);
  $('loading').classList.add('ready');
  const startBtn = $('start');
  startBtn.disabled = false; startBtn.textContent = 'Fly';
  await new Promise((r) => startBtn.addEventListener('click', r, { once: true }));
  if (spots.length && +$('startSpot').value >= 0) restart('air', spots[+$('startSpot').value]);
  sound.start();
  music.start();
  $('loading').remove();
  $('help').classList.add('show');
  setTimeout(() => $('help').classList.remove('show'), 14000);

  // handle for testing from the browser console
  window.__sim = {
    sound,
    music,
    ship, settings, world, cam, terrain,
    view: (v) => { view = v; cam.smoothPos = null; },
    spots, spot: (i) => restart('air', spots[i]),
    place: (x, z, agl, heading, kmh = 15) => { cam.smoothPos = null; const e = envAt(hour0, x, 400, z); ship.reset({ mode: 'air', hour: hour0 + simTime / 3600, x, z, agl, heading, speedKmh: kmh, heaviness: 0, mast: MAST, env: e }); },
    hour: (h) => { settings.hour = h; hour0 = h - simTime / 3600; },
    stats: { js: 0, render: 0 },
  };

  // ------------------------------------------------------------ main loop
  const STEP = 1 / 120;
  let acc = 0, last = performance.now(), st = ship.state, env = envAt(hour0, ...ship.pos);
  const diag = {};
  let cowT = 1;
  const msgs = {
    released: ['Released from the mast. You are flying.', ''],
    pressureHeight: ['Pressure height: the gas is full and the automatic valve is venting hydrogen.', 'warn'],
    soft: ['Envelope going soft: the ballonet is at its limit. Climb, or descend more slowly.', 'warn'],
    tree: ['Branches! The envelope is in the trees.', 'bad'],
    envelope: ['The envelope is scraping the ground.', 'bad'],
    prop: ['Prop strike!', 'bad'],
    water: ['In the water.', 'bad'],
    battery: ['Battery empty: only the sun and your legs now.', 'warn'],
  };
  function loop(now) {
    const tJs = performance.now();
    const dtR = Math.min(0.1, (now - last) / 1000); last = now;
    const c = controls.frame(dtR);
    if (!paused) {
      acc += dtR * settings.rate;
      let n = 0;
      while (acc >= STEP && n < 40) {
        const hour = hour0 + simTime / 3600;
        if (n % 12 === 0) {
          env = envAt(hour, ship.pos[0], ship.pos[1], ship.pos[2]);
          wind.sunFactor = Math.max(0, Math.min(1, (env.sunEl - 15) / 35)) * (1 - 0.6 * settings.clouds);
        }
        env.hour = hour;
        st = ship.step(STEP, c, env);
        simTime += STEP; acc -= STEP; n++;
      }
      if (n >= 40) acc = 0;
      for (const ev of ship.events) {
        if (ev.type === 'touchdown') {
          const vs = Math.abs(ev.vs);
          hud.toast(vs > 1.5 ? `Hard touchdown, ${vs.toFixed(1)} m/s` : `Touchdown, ${vs.toFixed(1)} m/s`, vs > 1.5 ? 'bad' : '');
          sound.thump(Math.min(1, 0.2 + vs * 0.4));
        } else if (msgs[ev.type]) hud.toast(...msgs[ev.type]);
      }
      ship.events.length = 0;
    }
    // wind diagnostics for sound and the windsock
    const p = ship.pos;
    wind.at(p[0], p[1], p[2], simTime, diag);
    st.windSigma = diag.sigma;
    st.sunEl = env.sunEl;
    const hour = hour0 + simTime / 3600;
    const sun = { vec: env.sunVec, elevation: env.sunEl };
    const wC = wind.dir.map((d) => d * wind.Ubl);
    world.hour = hour;
    world.waterWind = [wind.dir[0], wind.dir[1], wind.Uref * 0.75];
    world.update(dtR, simTime, sun, new THREE.Vector3(p[0], p[1], p[2]), wC);
    // windsock
    const sp = world.props.sockPos, wv = wind.at(sp[0], sp[1], sp[2], simTime);
    const wsp = Math.hypot(wv[0], wv[2]);
    world.props.sockPivot.rotation.y = Math.atan2(-wv[2], wv[0]);
    world.props.sockPivot.rotation.z = -(Math.PI / 2) * (1 - Math.min(1, wsp / 7)) * 0.85;
    model.update(ship, st, dtR);
    updateCamera(dtR);
    sound.update(dtR, st, view);
    if (world.valley && !paused && (cowT -= dtR) < 0) {
      cowT = 0.25 + Math.random() * 1.6;
      const cn = world.valley.cowsNear(camera.position.x, camera.position.z, 260);
      const agl = camera.position.y - terrain.height(camera.position.x, camera.position.z);
      if (cn.n && agl < 200) sound.bell(0.05 * Math.min(1, cn.n / 6) * (1 - Math.max(cn.d, agl) / 280), Math.random() * 1.4 - 0.7);
    }
    if (world.falls) sound.setRoar(world.falls.roarAt(camera.position.x, camera.position.y, camera.position.z) * (view === 'cockpit' ? 0.8 : 1));
    hud.update(dtR, st, ship, { hour, sunEl: env.sunEl, rate: settings.rate, paused });
    if (drawTouch) drawTouch();
    const tR = performance.now();
    world.camPos = camera.position;
    const tP = performance.now(); world.preRender(camera); window.__sim.stats.pre = 0.9 * (window.__sim.stats.pre || 0) + 0.1 * (performance.now() - tP);
    world.renderReflection(camera);
    post.render(world.sunVec, world.sun.color);
    if (photo.save) {
      photo.save = false;
      canvas.toBlob((b) => {
        if (!b) return;
        const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `airship-${PLACE}-${Date.now()}.png`;
        document.body.appendChild(a); a.click(); a.remove();
        hud.toast('Picture saved');
      });
    }
    const tE = performance.now();
    window.__sim.stats.js = 0.9 * window.__sim.stats.js + 0.1 * (tR - tJs);
    window.__sim.stats.render = 0.9 * window.__sim.stats.render + 0.1 * (tE - tR);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

boot().catch((e) => {
  console.error(e);
  const t = document.getElementById('loadText');
  if (t) t.textContent = 'Something went wrong while starting: ' + e.message + '. This simulator needs WebGL; try another browser.';
});
