// Starting viewpoints in Lauterbrunnen: each puts the airship in the air, slow, facing something
// worth seeing. Positions come from the loaded data, so they sit where the falls, stations,
// trains and cows really are.

import { D } from './lauterbrunnen.js';

const hdg = (fx, fz, tx, tz) => ((Math.atan2(tx - fx, -(tz - fz)) * 180 / Math.PI) + 360) % 360;   // compass heading from one point to another

export function spotList(world, T) {
  const V = world.valley, out = [];
  const st = Object.fromEntries(D.osm.stations.map((s) => [s.n, s]));
  // keep the start clear of trees: try points around the wanted one, nearest first
  const clear = (x, z, agl) => {
    for (let r = 0; r <= 120; r += 20) for (let a = 0; a < (r ? 8 : 1); a++) {
      const px = x + r * Math.cos(a * Math.PI / 4), pz = z + r * Math.sin(a * Math.PI / 4);
      const g = T.height(px, pz);
      if (!T.treesNear(px, pz, 22).some((t) => t.y + t.h + 6 > g + agl)) return [px, pz];
    }
    return [x, z];
  };
  const add = (label, x, z, agl, tx, tz, text, extra = {}) => {
    const alt = T.height(x, z) + agl;
    [x, z] = clear(x, z, agl);
    out.push({ label, x, z, agl: alt - T.height(x, z), heading: hdg(x, z, tx, tz), text, ...extra });
  };

  // the village, looking up the valley to Staubbach and the Jungfrau
  add('Above Lauterbrunnen village', -430, -3100, 240, -800, 0, 'Over Lauterbrunnen, looking up the valley to Staubbach Falls and the Jungfrau.');
  // Staubbach: off the fall, level with its middle
  const sb = D.falls.find((f) => f.name === 'Staubbach Falls' && f.top - f.bottom > 150) || D.falls[0];
  if (sb) {
    const mx = sb.x + sb.dir[0] * 40, mz = sb.z + sb.dir[1] * 40;
    const ox = mx + 210, oz = mz + 40, mid = (sb.top + sb.bottom) / 2;
    add('Beside Staubbach Falls', ox, oz, mid - T.height(ox, oz), mx, mz, `Beside Staubbach Falls: ${Math.round(sb.top - sb.bottom)} m of water falling free off the cliff.`);
    const tx = sb.x - sb.dir[0] * 160, tz = sb.z - sb.dir[1] * 160;
    add('Above the top of Staubbach', tx, tz, 70, sb.x + sb.dir[0] * 600, sb.z + sb.dir[1] * 600, 'Above the lip of Staubbach Falls, looking down into the valley.');
  }
  // trains: hover beside Lauterbrunnen station as the train from Interlaken comes in
  const ls = st['Lauterbrunnen'];
  if (ls && V.trains.length) {
    const bob = V.trains.find((t) => t.name === 'BOB');
    add('Lauterbrunnen station, a train arriving', ls.x + 90, ls.z - 120, 45, ls.x - 20, ls.z + 40, 'Beside Lauterbrunnen station. The train from Interlaken is about to arrive.', {
      onStart: () => { if (bob) { const run = bob.path.len / bob.speed; bob.phase = bob.dwell + run - 45; } },
    });
    const wab = V.trains.find((t) => t.name === 'WAB');
    if (wab) {
      // the most open stretch of the line, out of the tunnels, between a fifth and four fifths of the way up
      const P = wab.path.P, n = P.length;
      let bi = Math.floor(n * 0.45), bs = 1e9;
      for (let i = Math.floor(n * 0.2); i < n * 0.8; i += 4) {
        const p = P[i];
        if (Math.abs(p[1] - 0.25 - T.height(p[0], p[2])) > 2) continue;
        const sc = T.treesNear(p[0], p[2], 45).length;
        if (sc < bs) { bs = sc; bi = i; }
      }
      const p = P[bi], f = wab.path.S[bi] / wab.path.len;
      const a = P[Math.max(0, bi - 3)], b = P[Math.min(n - 1, bi + 3)], dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz) || 1;
      add('Wengernalp railway, climbing to Wengen', p[0] - dz / L * 90, p[2] + dx / L * 90, 40, p[0], p[2], 'Beside the rack railway up to Wengen. A train is climbing toward you.', {
        onStart: () => { const run = wab.path.len / wab.speed; wab.phase = wab.dwell + run * f - 35; },
      });
    }
  }
  // cows: the largest herd near Wengen
  if (V.cowList && V.cowList.length) {
    // the herd near Wengen with the most open ground around it
    const w = st['Wengen'] || { x: 450, z: -3000 };
    let best = null;
    for (const c of V.cowList) {
      const d = Math.hypot(c.x - w.x, c.z - w.z);
      if (d > 3500 || !(c.x > D.DEMO.x0 + 150 && c.x < D.DEMO.x1 - 150 && c.z > D.DEMO.z0 + 150 && c.z < D.DEMO.z1 - 150)) continue;
      const score = d + 400 * T.treesNear(c.x, c.z, 50).length;
      if (!best || score < best.d) best = { c, d: score };
    }
    if (best) {
      const c = best.c;
      add('Pasture with grazing cows', c.x + 45, c.z + 30, 22, c.x, c.z, 'Low over a pasture with grazing cows. Listen for the bells.');
    }
  }
  // Mürren and the cliff railway
  const mu = st['Mürren'];
  if (mu) {
    const ox = mu.x + 650, oz = mu.z - 300, alt = T.height(mu.x, mu.z) + 60;
    add('Mürren on the cliff edge', ox, oz, alt - T.height(ox, oz), mu.x, mu.z, 'Off the cliff edge at Mürren, 800 m above the valley floor.');
  }
  // panorama
  add('High over the valley, Jungfrau panorama', -600, -4600, 900, 300, 4000, 'High over the valley: the Jungfrau, Mönch and Eiger ahead.');
  return out;
}
