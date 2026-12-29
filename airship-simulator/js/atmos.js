// Atmosphere, sun and daylight. Pure functions, no rendering.
import { WORLD } from './config.js';

export const G = 9.80665;
export const R_AIR = 287.05;
export const R_H2 = 4124.2;
export const R_HE = 2077.1;
export const GAMMA_H2 = 1.405;

// ISA pressure at altitude, with the actual temperature for density (same as electric-airship/model.atm)
export function pressure(hMsl) {
  return 101325.0 * Math.pow(1 - 2.25577e-5 * hMsl, 5.25588);
}

// Air temperature: a daily cycle at the valley floor plus a standard lapse rate.
// Alpine valley: cool 13 C at dawn, 27 C mid-afternoon (Ontario late June).
// Jungle: 22.5 C at dawn, 31.5 C mid-afternoon.
export function surfaceTempC(hourOfDay) {
  const t = (hourOfDay - 15) / 24 * 2 * Math.PI;
  return WORLD.tempMean + WORLD.tempAmp * Math.cos(t);
}

export function airTempK(hMsl, hourOfDay, fieldH = WORLD.fieldHeight) {
  return surfaceTempC(hourOfDay) + 273.15 - 0.0065 * (hMsl - fieldH);
}

export function airDensity(hMsl, Tk) {
  return pressure(hMsl) / (R_AIR * Tk);
}

// Sun position. Returns elevation and azimuth (deg, azimuth from north, clockwise).
export function sunPosition(hourOfDay, latDeg, dayOfYear) {
  const decl = 23.44 * Math.sin((2 * Math.PI / 365) * (dayOfYear - 81));
  const ha = (hourOfDay - 12) * 15; // solar time
  const d2r = Math.PI / 180;
  const lat = latDeg * d2r, dec = decl * d2r, h = ha * d2r;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
  const el = Math.asin(sinEl);
  const cosAz = (Math.sin(dec) - Math.sin(el) * Math.sin(lat)) / (Math.cos(el) * Math.cos(lat));
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (ha > 0) az = 2 * Math.PI - az;
  return { elevation: el / d2r, azimuth: az / d2r };
}

// Unit vector toward the sun in world axes (x east, y up, z south)
export function sunVector(elDeg, azDeg) {
  const e = elDeg * Math.PI / 180, a = azDeg * Math.PI / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
}

// Clear-sky beam and diffuse irradiance, W/m2 (same Meinel-type model as electric-airship/hybrid.clear_sky)
export function clearSky(elDeg) {
  if (elDeg <= 0) return { dni: 0, dhi: elDeg > -6 ? 8 * (1 + elDeg / 6) : 0 };
  const am = 1 / Math.sin(elDeg * Math.PI / 180);
  const dni = 1353 * Math.pow(0.7, Math.pow(am, 0.678));
  return { dni, dhi: 0.10 * dni + 15 };
}
