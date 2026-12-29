// Instrument panel overlay.
const $ = (id) => document.getElementById(id);
const fmt = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const pad2 = (n) => String(n).padStart(2, '0');

export class HUD {
  constructor() {
    this.el = {};
    for (const id of ['ias', 'gs', 'alt', 'agl', 'vario', 'varioBar', 'hdg', 'att', 'windArrow', 'windTxt', 'heavy', 'heavyBar', 'sh', 'fill', 'fillBar',
      'ballonet', 'ballast', 'vented', 'soc', 'socBar', 'solar', 'pedal', 'stam', 'motors', 'net', 'thrL', 'thrR', 'tilt', 'elev', 'rud', 'trim', 'blt', 'shift',
      'clock', 'simInfo', 'toasts', 'compass', 'moored', 'm_hdg', 'm_ias', 'm_agl', 'm_vs', 'm_heavy', 'm_soc'])
      this.el[id] = $(id);
    this.t = 0;
    this.compassCtx = this.el.compass.getContext('2d');
  }

  toast(text, kind = '') {
    const d = document.createElement('div');
    d.className = 'toast ' + kind; d.textContent = text;
    this.el.toasts.appendChild(d);
    setTimeout(() => d.classList.add('fade'), 4200);
    setTimeout(() => d.remove(), 5200);
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
  }

  update(dt, st, ship, extra) {
    this.t += dt;
    this._compass(st.heading);
    if (this.t < 0.08) return;
    this.t = 0;
    const e = this.el;
    e.ias.textContent = fmt(Math.max(0, st.airspeedFwd * 3.6), 1);
    e.gs.textContent = fmt(st.groundSpeed * 3.6, 1);
    e.alt.textContent = fmt(st.alt + (ship.def.gondolaPos[1] - ship.def.wheelBelowGondola), 0);
    e.agl.textContent = fmt(Math.max(0, st.agl), st.agl < 20 ? 1 : 0);
    e.vario.textContent = (st.vario >= 0 ? '+' : '') + fmt(st.vario, 2);
    const vb = Math.max(-1, Math.min(1, st.vario / 3));
    e.varioBar.style.transform = `scaleY(${Math.abs(vb)})`; e.varioBar.style.transformOrigin = vb >= 0 ? 'bottom' : 'top';
    e.varioBar.style.top = vb >= 0 ? '0' : '50%'; e.varioBar.style.bottom = vb >= 0 ? '50%' : '0';
    e.varioBar.className = 'vbar ' + (vb >= 0 ? 'up' : 'down');
    e.hdg.textContent = pad2(Math.round(st.heading) % 360).padStart(3, '0') + '°';
    e.att.textContent = `pitch ${fmt(st.pitch, 0)}°  roll ${fmt(st.roll, 0)}°`;
    // wind relative to the nose: arrow points where the wind blows to
    const relFrom = ((st.windFrom - st.heading) + 360) % 360;
    e.windArrow.style.transform = `rotate(${relFrom + 180}deg)`;
    e.windTxt.textContent = `${fmt(st.windSpeed * 3.6, 0)} km/h from ${fmt(st.windFrom, 0)}°`;
    // lift
    const hv = st.heaviness;
    e.heavy.textContent = (hv >= 0 ? '' : '') + fmt(Math.abs(hv), 1) + (hv >= 0 ? ' kg heavy' : ' kg light');
    e.heavy.className = 'big ' + (hv > 4 ? 'warn' : hv < -4 ? 'warn' : '');
    const hb = Math.max(-1, Math.min(1, hv / 10));
    e.heavyBar.style.left = hb < 0 ? `${50 + hb * 50}%` : '50%'; e.heavyBar.style.width = `${Math.abs(hb) * 50}%`;
    e.sh.textContent = (st.superheat >= 0 ? '+' : '') + fmt(st.superheat, 1) + ' K';
    e.fill.textContent = fmt(st.gasFill * 100, 1) + ' %';
    e.fillBar.style.width = `${Math.min(100, st.gasFill * 100)}%`;
    e.fillBar.className = 'fill ' + (st.gasFill > 0.985 ? 'hot' : '');
    e.ballonet.textContent = fmt(st.ballonetFrac * 100, 0) + ' %' + (st.soft > 0.02 ? '  SOFT' : '');
    e.ballonet.className = st.soft > 0.02 ? 'warn' : '';
    e.ballast.textContent = fmt(ship.ballast, 1) + ' kg';
    e.vented.textContent = fmt((ship.ventedKg + ship.ventedAutoKg) * 1000, 0) + ' g';
    // power
    e.soc.textContent = fmt(st.socFrac * 100, 0) + ' %';
    e.socBar.style.width = `${st.socFrac * 100}%`;
    e.socBar.className = 'fill ' + (st.socFrac < 0.15 ? 'hot' : 'ok');
    e.solar.textContent = fmt(st.solarW, 0) + ' W' + (st.curtailW > 5 ? ' (full)' : '');
    e.pedal.textContent = st.crankW ? `${fmt(st.pedalW, 0)} W (${st.crankW} W at the crank)` : 'not pedalling';
    e.stam.style.width = `${ship.stamina * 100}%`;
    e.motors.textContent = fmt(st.motorW, 0) + ' W';
    e.net.textContent = (st.netW >= 0 ? '+' : '') + fmt(st.netW, 0) + ' W';
    e.net.className = st.netW >= 0 ? 'pos' : 'neg';
    const thr = (el, v) => { el.style.height = `${Math.abs(v) * 100}%`; el.className = 'tbar ' + (v < 0 ? 'rev' : ''); };
    thr(e.thrL, ship.thr[0]); thr(e.thrR, ship.thr[1]);
    e.tilt.textContent = fmt(ship.tilt, 0) + '°';
    e.elev.style.left = `${50 + ship.elev / ship.def.fins.maxDeflect * 45}%`;
    e.rud.style.left = `${50 + ship.rud / ship.def.fins.maxDeflect * 45}%`;
    e.trim.style.left = `${50 + ship.elevTrim * 45}%`;
    e.blt.style.left = `${50 + (ship.ballonetSplit - 0.5) / 0.4 * 45}%`;
    e.shift.style.left = `${50 + ship.pilotShift * 45}%`;
    // clock
    const hr = extra.hour, hh = Math.floor(hr), mm = Math.floor((hr - hh) * 60);
    e.clock.textContent = `${pad2(hh)}:${pad2(mm)}`;
    e.simInfo.textContent = `${fmt(st.Ta, 0)} °C · sun ${fmt(extra.sunEl, 0)}° · ${extra.rate}× time${extra.paused ? ' · paused' : ''}`;
    e.moored.style.display = ship.moored ? 'block' : 'none';
    if (e.m_ias) {
      e.m_hdg.textContent = String(Math.round(st.heading) % 360).padStart(3, '0') + '°';
      e.m_ias.textContent = fmt(Math.max(0, st.airspeedFwd * 3.6), 0);
      e.m_agl.textContent = fmt(Math.max(0, st.agl), 0);
      e.m_vs.textContent = (st.vario >= 0 ? '+' : '') + fmt(st.vario, 1);
      e.m_heavy.textContent = fmt(hv, 1);
      e.m_soc.textContent = fmt(st.socFrac * 100, 0);
    }
  }

  _compass(hdg) {
    const c = this.compassCtx, W = c.canvas.width, H = c.canvas.height;
    c.clearRect(0, 0, W, H);
    const pxPerDeg = W / 90;
    c.fillStyle = 'rgba(255,255,255,0.9)'; c.strokeStyle = 'rgba(255,255,255,0.7)';
    c.font = '600 22px Inter, system-ui, sans-serif'; c.textAlign = 'center';
    for (let d = Math.floor(hdg - 50); d <= hdg + 50; d++) {
      if (d % 5) continue;
      const x = W / 2 + (d - hdg) * pxPerDeg;
      const dd = ((d % 360) + 360) % 360;
      const major = dd % 30 === 0;
      c.lineWidth = major ? 3 : 1.5;
      c.beginPath(); c.moveTo(x, H); c.lineTo(x, H - (major ? 18 : 9)); c.stroke();
      if (major) {
        const lab = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[dd] ?? String(dd / 10);
        c.fillText(lab, x, H - 24);
      }
    }
    c.fillStyle = '#ffb347';
    c.beginPath(); c.moveTo(W / 2 - 8, 0); c.lineTo(W / 2 + 8, 0); c.lineTo(W / 2, 12); c.fill();
  }
}
