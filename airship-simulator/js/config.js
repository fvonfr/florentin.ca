// Ship definitions for the simulator.
//
// The single-seat blimp below is "config C" from the single-seat electric airship
// study (electric-airship/hybrid.py, hybrid_results.json, Dec 25 2026):
// 0.5 kWh LFP battery, six flexible panels (3.85 m2), pedal generator, hydrogen.
// Every number is tagged:
//   STUDY  taken from the study's model or results
//   PUB    published figure quoted in the study
//   EST    simulator estimate (not in the study); the comment says why
//
// To add another airship later, add another object to SHIPS with the same fields.

export const SHIPS = {
  blimp1: {
    name: 'Single-seat solar hydrogen blimp (config C)',
    gas: 'H2',
    purity: 0.98,                 // STUDY diy10k.lift_h2 purity
    volume: 209.10,               // m3 envelope, STUDY hybrid_results C.V_H2
    length: 16.976,               // m, STUDY C.L (prolate spheroid, fineness 3.5)
    diameter: 4.850,              // m, STUDY C.D
    fineness: 3.5,                // STUDY model.P.FR
    takeoffGasFraction: 0.940,    // STUDY model.takeoff_gas_fraction(): full at 300 m AGL climb + 10 K superheat
    ballonetMaxFraction: 0.20,    // EST: largest ballonet volume / envelope (study sizes ballonet cloth at 15 % of area)

    // Mass items, kg (STUDY hybrid_results C.items). Positions (x fwd, y up, z right; m from
    // envelope centroid) are EST, chosen so the ship trims level with the pilot centred.
    masses: [
      { id: 'envelope',     m: 33.99, shell: true },
      { id: 'ballonetCloth',m: 2.52,  at: [0, -1.4, 0] },
      { id: 'fins',         m: 3.38,  at: [-6.1, 0, 0] },
      { id: 'suspension',   m: 8.18,  at: [0, -2.1, 0] },
      { id: 'solar',        m: 14.21, at: [0, 2.35, 0] },
      { id: 'gondola',      m: 18.0,  gondola: true },
      { id: 'propulsion',   m: 8.0,   gondola: true },
      { id: 'wiring',       m: 2.5,   gondola: true },
      { id: 'battery',      m: 4.58,  gondola: true },
      { id: 'pedalGen',     m: 4.0,   gondola: true },
      { id: 'avionics',     m: 3.0,   gondola: true },
      { id: 'gasMgmt',      m: 3.0,   at: [0, -2.2, 0] },
      { id: 'safety',       m: 4.0,   gondola: true },
      { id: 'growthEnv',    m: 5.47,  shell: true },   // half of the 10.94 kg growth margin on the envelope
      { id: 'growthGond',   m: 5.47,  gondola: true }, // the other half on the gondola
      { id: 'useful',       m: 5.0,   gondola: true }, // STUDY useful load; the sim adjusts it to weigh off
    ],
    pilotMass: 66.0,              // STUDY
    waterBallast: 10.0,           // kg, STUDY
    ballastDumpRate: 1.0,         // kg/s, EST (25 mm dump hose)
    gondolaPos: [0.15, -4.0, 0],  // m, EST: 1.6 m below envelope, slightly forward to balance the fins
    wheelBelowGondola: 1.15,      // m from gondola reference to bottom of the wheel, EST
    pilotShiftMax: 0.35,          // m fore/aft the pilot can lean or slide the seat, EST
    ballonets: { fore: [3.6, -1.2, 0], aft: [-3.6, -1.2, 0] }, // EST: two ballonets (study: 2 blowers, 2 air valves)

    // Aerodynamics
    cdv: 0.060,                   // STUDY model.P.cdv, total drag on Vol^(2/3) (White Dwarf calibration)
    hullLinearCN: 0.45,           // EST: hull viscous normal force per rad on Vol^(2/3); with fins gives the study's 0.65/rad
    hullLinearX: -4.2,            // m, EST: where that force acts (spread over the aft body slices)
    munkFactor: 0.50,             // EST: share of the potential-flow Munk moment left after aft-body separation (0.4-0.7);
                                  //      chosen so the ship is mildly unstable in yaw but the rudder can hold ~20 deg of sideslip
    crossflowCd: 0.33,            // EST: matches the study's cross-flow term 0.6 alpha^2 (model.hull_lift)
    fins: {
      area: 1.055,                // m2 each, STUDY fin_area_k 0.12 * Vol^(2/3) / 4
      x: -6.1, radius: 2.30,      // EST: centroid of a 1.2 m fin on the hull at 0.36 L aft
      clAlpha: 4.0,               // per rad on each fin's area, EST: low-AR fin (~2.5) x hull-fin interference (~1.6, slender-body theory)
      flapTau: 0.50,              // EST: 35-40 % chord control surface effectiveness
      maxDeflect: 30,             // deg, EST
      servoRate: 70,              // deg/s, EST (cable-driven surfaces)
    },
    gondolaCdA: 0.55,             // m2, EST (pilot, frame, wheel), lateral/vertical only; axial is inside cdv

    // Propulsion: two tilting props on outriggers
    props: {
      n: 2, diameter: 1.0,        // STUDY hybrid_params prop_d 1.0
      y: -3.75, z: 1.30,          // EST outrigger position relative to centroid; x = gondola x
      etaMotor: 0.82,             // STUDY model.P.eta_motor
      propFig: 0.80,              // STUDY model.P.prop_fig (in flight)
      staticFoM: 0.65,            // STUDY static_thrust_per_motor
      maxElecW: 900,              // W per motor, EST: 0.5 kWh LFP pack limits current (~3.6C burst for both)
      reverseFrac: 0.4,           // EST: reverse limited to 40 % power
      tiltMin: -90, tiltMax: 90, tiltRate: 30, // deg, deg/s EST
      rpmAtMax: 2600,             // EST, 1.0 m two-blade prop
    },
    power: {
      batteryWh: 500,             // STUDY
      usable: 0.85,               // STUDY model.P.usable
      maxChargeW: 500,            // EST 1C
      maxDischargeW: 1850,        // EST
      hotelW: 25,                 // STUDY model.P.hotel_w
      solarArea: 3.85,            // STUDY: 6 x SunPower E-Flex 100 (0.641 m2 each)
      solarWPerM2: 156.0,         // PUB 100 W / 0.641 m2 at STC
      solarDerate: 0.79249,       // STUDY hybrid.DERATE (hot cells, MPPT, wiring)
      panelArc: 40,               // deg either side of top dead centre, STUDY panel_irradiance
      pedalEta: 0.765,            // STUDY hybrid.PEDAL_ETA (generator x controller)
      pedalLevels: [0, 75, 100, 150], // W at the crank, STUDY PEDAL_CRANK
    },
    gasValveRate: 0.22,           // m3/s of gas through the manual valve, EST (100 mm valve)
    superheatNoon: 10.0,          // K, STUDY SUPERHEAT_ALLOW (sizing allowance for a sunny day)
    superheatTau: 900,            // s at rest, EST
  },
};

// Places you can fly. The page reads the choice from ?place= or the saved settings at load,
// and the menu reloads the page to switch.
export const PLACES = {
  alpine: { label: 'Alpine river valley', size: 16000, latitude: 45.3, dayOfYear: 172, tempMean: 20, tempAmp: 7 },
  jungle: { label: 'Jungle falls', size: 8000, latitude: 5.5, dayOfYear: 172, tempMean: 27, tempAmp: 4.5 },
  // real terrain (EU-DEM via AWS Terrain Tiles); the valley floor is near 800 m
  lauterbrunnen: { label: 'Lauterbrunnen, Switzerland', size: 16000, latitude: 46.58, dayOfYear: 172, tempMean: 14, tempAmp: 6, waterLevel: 557.5, fieldHeight: 795 },
};
function pickPlace() {
  try {
    const u = new URLSearchParams(location.search).get('place');
    if (u && PLACES[u]) return u;
    const s = JSON.parse(localStorage.getItem('airshipSim.settings') || '{}');
    if (PLACES[s.place]) return s.place;
  } catch (e) { /* no browser storage */ }
  return 'lauterbrunnen';                 // the flagship place on this branch
}
export const PLACE = typeof window !== 'undefined' ? pickPlace() : (globalThis.AIRSHIP_PLACE || 'alpine');

export const WORLD = {
  size: 16000,          // m, playable square
  grid: 1024,           // heightmap cells per side
  waterLevel: 298.0,    // m MSL, the lowest water (river, lake, lagoon)
  fieldHeight: 302.0,   // m MSL, the takeoff field
  latitude: 45.3,       // deg N (Ontario-like)
  dayOfYear: 172,       // June 21
  tempMean: 20, tempAmp: 7,
  ...PLACES[PLACE],
};

// smaller textures for phones and the Low setting (chosen at load; read from the saved settings)
export const LOWRES = (() => {
  if (typeof window === 'undefined') return false;
  try {
    const s = JSON.parse(localStorage.getItem('airshipSim.settings') || '{}');
    const touch = matchMedia('(pointer: coarse)').matches;
    const q = s.quality || (touch ? 'phone' : 'high');
    return q === 'phone' || q === 'low';
  } catch (e) { return false; }
})();
