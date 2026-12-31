/**
 * NREL Solar Position Algorithm (SPA)
 * Ported from https://github.com/s-bear/sun-position (Samuel Bear Powell, 2016)
 * Based on Reda & Andreas (2004), "Solar position algorithm for solar radiation applications",
 * Solar Energy 76(5): 577-589.
 *
 * Includes three precision fixes over the legacy version:
 * 1. Nutation longitude/obliquity terms are in 0.0001 arcseconds (divide by 36e6 without RAD2DEG).
 * 2. Topocentric parallax uses radians for latitude in u/x/y ellipsoid terms.
 * 3. Atmospheric refraction is smoothly guarded below the sunset threshold (-0.5667 deg)
 *    to avoid the tan() singularity near -5.11 deg.
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

type PeriodicTerm = readonly [number, number, number];

// Earth Heliocentric Longitude coefficients (L0..L5)
const EHL: readonly (readonly PeriodicTerm[])[] = [
  // L0
  [
    [175347046, 0.0, 0.0], [3341656, 4.6692568, 6283.07585], [34894, 4.6261, 12566.1517],
    [3497, 2.7441, 5753.3849], [3418, 2.8289, 3.5231], [3136, 3.6277, 77713.7715],
    [2676, 4.4181, 7860.4194], [2343, 6.1352, 3930.2097], [1324, 0.7425, 11506.7698],
    [1273, 2.0371, 529.691], [1199, 1.1096, 1577.3435], [990, 5.233, 5884.927],
    [902, 2.045, 26.298], [857, 3.508, 398.149], [780, 1.179, 5223.694],
    [753, 2.533, 5507.553], [505, 4.583, 18849.228], [492, 4.205, 775.523],
    [357, 2.92, 0.067], [317, 5.849, 11790.629], [284, 1.899, 796.298],
    [271, 0.315, 10977.079], [243, 0.345, 5486.778], [206, 4.806, 2544.314],
    [205, 1.869, 5573.143], [202, 2.4458, 6069.777], [156, 0.833, 213.299],
    [132, 3.411, 2942.463], [126, 1.083, 20.775], [115, 0.645, 0.98],
    [103, 0.636, 4694.003], [102, 0.976, 15720.839], [102, 4.267, 7.114],
    [99, 6.21, 2146.17], [98, 0.68, 155.42], [86, 5.98, 161000.69],
    [85, 1.3, 6275.96], [85, 3.67, 71430.7], [80, 1.81, 17260.15],
    [79, 3.04, 12036.46], [71, 1.76, 5088.63], [74, 3.5, 3154.69],
    [74, 4.68, 801.82], [70, 0.83, 9437.76], [62, 3.98, 8827.39],
    [61, 1.82, 7084.9], [57, 2.78, 6286.6], [56, 4.39, 14143.5],
    [56, 3.47, 6279.55], [52, 0.19, 12139.55], [52, 1.33, 1748.02],
    [51, 0.28, 5856.48], [49, 0.49, 1194.45], [41, 5.37, 8429.24],
    [41, 2.4, 19651.05], [39, 6.17, 10447.39], [37, 6.04, 10213.29],
    [37, 2.57, 1059.38], [36, 1.71, 2352.87], [36, 1.78, 6812.77],
    [33, 0.59, 17789.85], [30, 0.44, 83996.85], [30, 2.74, 1349.87],
    [25, 3.16, 4690.48],
  ],
  // L1
  [
    [628331966747, 0.0, 0.0], [206059, 2.678235, 6283.07585], [4303, 2.6351, 12566.1517],
    [425, 1.59, 3.523], [119, 5.796, 26.298], [109, 2.966, 1577.344],
    [93, 2.59, 18849.23], [72, 1.14, 529.69], [68, 1.87, 398.15],
    [67, 4.41, 5507.55], [59, 2.89, 5223.69], [56, 2.17, 155.42],
    [45, 0.4, 796.3], [36, 0.47, 775.52], [29, 2.65, 7.11],
    [21, 5.34, 0.98], [19, 1.85, 5486.78], [19, 4.97, 213.3],
    [17, 2.99, 6275.96], [16, 0.03, 2544.31], [16, 1.43, 2146.17],
    [15, 1.21, 10977.08], [12, 2.83, 1748.02], [12, 3.26, 5088.63],
    [12, 5.27, 1194.45], [12, 2.08, 4694], [11, 0.77, 553.57],
    [10, 1.3, 3286.6], [10, 4.24, 1349.87], [9, 2.7, 242.73],
    [9, 5.64, 951.72], [8, 5.3, 2352.87], [6, 2.65, 9437.76],
    [6, 4.67, 4690.48],
  ],
  // L2
  [
    [52919, 0.0, 0.0], [8720, 1.0721, 6283.0758], [309, 0.867, 12566.152],
    [27, 0.05, 3.52], [16, 5.19, 26.3], [16, 3.68, 155.42],
    [10, 0.76, 18849.23], [9, 2.06, 77713.77], [7, 0.83, 775.52],
    [5, 4.66, 1577.34], [4, 1.03, 7.11], [4, 3.44, 5573.14],
    [3, 5.14, 796.3], [3, 6.05, 5507.55], [3, 1.19, 242.73],
    [3, 6.12, 529.69], [3, 0.31, 398.15], [3, 2.28, 553.57],
    [2, 4.38, 5223.69], [2, 3.75, 0.98],
  ],
  // L3
  [
    [289, 5.844, 6283.076], [35, 0.0, 0.0], [17, 5.49, 12566.15],
    [3, 5.2, 155.42], [1, 4.72, 3.52], [1, 5.3, 18849.23],
    [1, 5.97, 242.73],
  ],
  // L4
  [[114, 3.142, 0.0], [8, 4.13, 6283.08], [1, 3.84, 12566.15]],
  // L5
  [[1, 3.14, 0.0]],
];

// Earth Heliocentric Latitude coefficients (B0, B1)
const EHB: readonly (readonly PeriodicTerm[])[] = [
  [
    [280, 3.199, 84334.662], [102, 5.422, 5507.553], [80, 3.88, 5223.69],
    [44, 3.7, 2352.87], [32, 4.0, 1577.34],
  ],
  [[9, 3.9, 5507.55], [6, 1.73, 5223.69]],
];

// Earth Heliocentric Radius coefficients (R0..R4)
const EHR: readonly (readonly PeriodicTerm[])[] = [
  // R0
  [
    [100013989, 0.0, 0.0], [1670700, 3.0984635, 6283.07585], [13956, 3.05525, 12566.1517],
    [3084, 5.1985, 77713.7715], [1628, 1.1739, 5753.3849], [1576, 2.8469, 7860.4194],
    [925, 5.453, 11506.77], [542, 4.564, 3930.21], [472, 3.661, 5884.927],
    [346, 0.964, 5507.553], [329, 5.9, 5223.694], [307, 0.299, 5573.143],
    [243, 4.273, 11790.629], [212, 5.847, 1577.344], [186, 5.022, 10977.079],
    [175, 3.012, 18849.228], [110, 5.055, 5486.778], [98, 0.89, 6069.78],
    [86, 5.69, 15720.84], [86, 1.27, 161000.69], [85, 0.27, 17260.15],
    [63, 0.92, 529.69], [57, 2.01, 83996.85], [56, 5.24, 71430.7],
    [49, 3.25, 2544.31], [47, 2.58, 775.52], [45, 5.54, 9437.76],
    [43, 6.01, 6275.96], [39, 5.36, 4694], [38, 2.39, 8827.39],
    [37, 0.83, 19651.05], [37, 4.9, 12139.55], [36, 1.67, 12036.46],
    [35, 1.84, 2942.46], [33, 0.24, 7084.9], [32, 0.18, 5088.63],
    [32, 1.78, 398.15], [28, 1.21, 6286.6], [28, 1.9, 6279.55],
    [26, 4.59, 10447.39],
  ],
  // R1
  [
    [103019, 1.10749, 6283.07585], [1721, 1.0644, 12566.1517], [702, 3.142, 0.0],
    [32, 1.02, 18849.23], [31, 2.84, 5507.55], [25, 1.32, 5223.69],
    [18, 1.42, 1577.34], [10, 5.91, 10977.08], [9, 1.42, 6275.96],
    [9, 0.27, 5486.78],
  ],
  // R2
  [
    [4359, 5.7846, 6283.0758], [124, 5.579, 12566.152], [12, 3.14, 0.0],
    [9, 3.63, 77713.77], [6, 1.87, 5573.14], [3, 5.47, 18849],
  ],
  // R3
  [[145, 4.273, 6283.076], [7, 3.92, 12566.15]],
  // R4
  [[4, 2.56, 6283.08]],
];

// Nutation Longitude and Obliquity coefficients
const NLOY: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 0, 0, 1], [-2, 0, 0, 2, 2], [0, 0, 0, 2, 2], [0, 0, 0, 0, 2],
  [0, 1, 0, 0, 0], [0, 0, 1, 0, 0], [-2, 1, 0, 2, 2], [0, 0, 0, 2, 1],
  [0, 0, 1, 2, 2], [-2, -1, 0, 2, 2], [-2, 0, 1, 0, 0], [-2, 0, 0, 2, 1],
  [0, 0, -1, 2, 2], [2, 0, 0, 0, 0], [0, 0, 1, 0, 1], [2, 0, -1, 2, 2],
  [0, 0, -1, 0, 1], [0, 0, 1, 2, 1], [-2, 0, 2, 0, 0], [0, 0, -2, 2, 1],
  [2, 0, 0, 2, 2], [0, 0, 2, 2, 2], [0, 0, 2, 0, 0], [-2, 0, 1, 2, 2],
  [0, 0, 0, 2, 0], [-2, 0, 0, 2, 0], [0, 0, -1, 2, 1], [0, 2, 0, 0, 0],
  [2, 0, -1, 0, 1], [-2, 2, 0, 2, 2], [0, 1, 0, 0, 1], [-2, 0, 1, 0, 1],
  [0, -1, 0, 0, 1], [0, 0, 2, -2, 0], [2, 0, -1, 2, 1], [2, 0, 1, 2, 2],
  [0, 1, 0, 2, 2], [-2, 1, 1, 0, 0], [0, -1, 0, 2, 2], [2, 0, 0, 2, 1],
  [2, 0, 1, 0, 0], [-2, 0, 2, 2, 2], [-2, 0, 1, 2, 1], [2, 0, -2, 0, 1],
  [2, 0, 0, 0, 1], [0, -1, 1, 0, 0], [-2, -1, 0, 2, 1], [-2, 0, 0, 0, 1],
  [0, 0, 2, 2, 1], [-2, 0, 2, 0, 1], [-2, 1, 0, 2, 1], [0, 0, 1, -2, 0],
  [-1, 0, 1, 0, 0], [-2, 1, 0, 0, 0], [1, 0, 0, 0, 0], [0, 0, 1, 2, 0],
  [0, 0, -2, 2, 2], [-1, -1, 1, 0, 0], [0, 1, 1, 0, 0], [0, -1, 1, 2, 2],
  [2, -1, -1, 2, 2], [0, 0, 3, 2, 2], [2, -1, 0, 2, 2],
];

const NLOab: readonly (readonly [number, number])[] = [
  [-171996, -174.2], [-13187, -1.6], [-2274, -0.2], [2062, 0.2],
  [1426, -3.4], [712, 0.1], [-517, 1.2], [-386, -0.4],
  [-301, 0], [217, -0.5], [-158, 0], [129, 0.1],
  [123, 0], [63, 0], [63, 0.1], [-59, 0],
  [-58, -0.1], [-51, 0], [48, 0], [46, 0],
  [-38, 0], [-31, 0], [29, 0], [29, 0],
  [26, 0], [-22, 0], [21, 0], [17, -0.1],
  [16, 0], [-16, 0.1], [-15, 0], [-13, 0],
  [-12, 0], [11, 0], [-10, 0], [-8, 0],
  [7, 0], [-7, 0], [-7, 0], [-7, 0],
  [6, 0], [6, 0], [6, 0], [-6, 0],
  [-6, 0], [5, 0], [-5, 0], [-5, 0],
  [-5, 0], [4, 0], [4, 0], [4, 0],
  [-4, 0], [-4, 0], [-4, 0], [3, 0],
  [-3, 0], [-3, 0], [-3, 0], [-3, 0],
  [-3, 0], [-3, 0], [-3, 0],
];

const NLOcd: readonly (readonly [number, number])[] = [
  [92025, 8.9], [5736, -3.1], [977, -0.5], [-895, 0.5],
  [54, -0.1], [-7, 0], [224, -0.6], [200, 0],
  [129, -0.1], [-95, 0.3], [0, 0], [-70, 0],
  [-53, 0], [0, 0], [-33, 0], [26, 0],
  [32, 0], [27, 0], [0, 0], [-24, 0],
  [16, 0], [13, 0], [0, 0], [-12, 0],
  [0, 0], [0, 0], [-10, 0], [0, 0],
  [-8, 0], [7, 0], [9, 0], [7, 0],
  [6, 0], [0, 0], [5, 0], [3, 0],
  [-3, 0], [0, 0], [3, 0], [3, 0],
  [0, 0], [-3, 0], [-3, 0], [3, 0],
  [3, 0], [0, 0], [3, 0], [3, 0],
  [3, 0],
];

function mod360(x: number): number {
  return ((x % 360) + 360) % 360;
}

function polyval(coeffsDesc: readonly number[], x: number): number {
  let acc = 0;
  for (let i = 0; i < coeffsDesc.length; i++) {
    acc = acc * x + coeffsDesc[i];
  }
  return acc;
}

function sumPeriodicSeries(series: readonly (readonly PeriodicTerm[])[], jme: number): number {
  let acc = 0;
  for (let i = series.length - 1; i >= 0; i--) {
    let s = 0;
    const terms = series[i];
    for (let j = 0; j < terms.length; j++) {
      const [a, b, c] = terms[j];
      s += a * Math.cos(b + c * jme);
    }
    acc = acc * jme + s;
  }
  return acc / 1e8;
}

/** Calculate Julian Day from a JS Date (interpreted in UTC) */
export function julianDayFromUTC(date: Date): number {
  let yr = date.getUTCFullYear();
  let mo = date.getUTCMonth() + 1;
  const dy =
    date.getUTCDate() +
    date.getUTCHours() / 24 +
    date.getUTCMinutes() / 1440 +
    date.getUTCSeconds() / 86400 +
    date.getUTCMilliseconds() / 86400000;

  if (mo <= 2) {
    mo += 12;
    yr -= 1;
  }
  const a = Math.floor(yr / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (yr + 4716)) + Math.floor(30.6001 * (mo + 1)) + dy + b - 1524.5;
}

export interface SunPositionResult {
  /** Topocentric apparent azimuth in degrees, clockwise from North (0=N, 90=E, 180=S, 270=W) */
  azimuth: number;
  /** Topocentric apparent zenith angle in degrees (0=zenith, 90=horizon) */
  zenith: number;
  /** Topocentric apparent elevation/altitude in degrees (90 - zenith) */
  elevation: number;
  /** Unrefracted geometric elevation in degrees */
  trueElevation: number;
  /** Topocentric right ascension in degrees */
  ra: number;
  /** Topocentric declination in degrees */
  dec: number;
  /** Topocentric hour angle in degrees */
  hourAngle: number;
  /** Earth-Sun distance in Astronomical Units */
  distanceAU: number;
  /** Apparent solar angular diameter in degrees (~0.524 to 0.542 deg) */
  apparentDiameterDeg: number;
  /** Julian Day */
  julianDay: number;
}

export interface SunPositionOptions {
  elevation?: number; // observer elevation in meters
  temperature?: number; // Celsius, default 14.6
  pressure?: number; // millibar/hPa, default 1013.25
  deltaT?: number; // TT - UT1 in seconds, default 69.2 (current epoch)
}

const SOLAR_RADIUS_AU = 0.00465047; // 695,700 km / 149,597,870.7 km

export function computeSunPosition(
  dateUTC: Date,
  latitude: number,
  longitude: number,
  opts: SunPositionOptions = {},
): SunPositionResult {
  const observerElevation = opts.elevation ?? 0;
  const temperature = opts.temperature ?? 14.6;
  const pressure = opts.pressure ?? 1013.25 * Math.exp(-observerElevation / 8434.5);
  const deltaT = opts.deltaT ?? 69.2;

  const jd = julianDayFromUTC(dateUTC);
  const jde = jd + deltaT / 86400;
  const jce = (jde - 2451545.0) / 36525.0;
  const jme = jce / 10.0;

  // Earth heliocentric L, B, R
  const L = mod360(sumPeriodicSeries(EHL, jme) * RAD2DEG);
  const B = sumPeriodicSeries(EHB, jme) * RAD2DEG;
  const R = sumPeriodicSeries(EHR, jme);

  // Nutation & true obliquity
  const x0 = polyval([1 / 189474, -0.0019142, 445267.11148, 297.85036], jce) * DEG2RAD;
  const x1 = polyval([-1 / 3e5, -0.0001603, 35999.05034, 357.52772], jce) * DEG2RAD;
  const x2 = polyval([1 / 56250, 0.0086972, 477198.867398, 134.96298], jce) * DEG2RAD;
  const x3 = polyval([1 / 327270, -0.0036825, 483202.017538, 93.27191], jce) * DEG2RAD;
  const x4 = polyval([1 / 45e4, 0.0020708, -1934.136261, 125.04452], jce) * DEG2RAD;

  let dp = 0;
  for (let i = 0; i < NLOab.length; i++) {
    const y = NLOY[i];
    const [a, b] = NLOab[i];
    const arg = x0 * y[0] + x1 * y[1] + x2 * y[2] + x3 * y[3] + x4 * y[4];
    dp += (a + b * jce) * Math.sin(arg);
  }
  // NREL SPA coefficients a,b,c,d are in 0.0001 arcseconds; dividing by 36,000,000 yields degrees
  const deltaPsi = dp / 36e6;

  let de = 0;
  for (let i = 0; i < NLOcd.length; i++) {
    const y = NLOY[i];
    const [c, d] = NLOcd[i];
    const arg = x0 * y[0] + x1 * y[1] + x2 * y[2] + x3 * y[3] + x4 * y[4];
    de += (c + d * jce) * Math.cos(arg);
  }
  const deltaEpsilon = de / 36e6;

  const uObl = jme / 10;
  const e0Arcsec = polyval(
    [2.45, 5.79, 27.87, 7.12, -39.05, -249.67, -51.38, 1999.25, -1.55, -4680.93, 84381.448],
    uObl,
  );
  const epsilon = e0Arcsec / 3600 + deltaEpsilon;

  // Geocentric sun longitude & latitude + aberration
  const theta = L + 180;
  const beta = -B;
  const aberration = -20.4898 / (3600 * R);
  const lambda = theta + deltaPsi + aberration;

  // Geocentric RA and Dec
  const lRad = lambda * DEG2RAD;
  const eRad = epsilon * DEG2RAD;
  const bRad = beta * DEG2RAD;

  const alpha = mod360(
    Math.atan2(Math.sin(lRad) * Math.cos(eRad) - Math.tan(bRad) * Math.sin(eRad), Math.cos(lRad)) *
      RAD2DEG,
  );
  const delta =
    Math.asin(Math.sin(bRad) * Math.cos(eRad) + Math.cos(bRad) * Math.sin(eRad) * Math.sin(lRad)) *
    RAD2DEG;

  // Apparent Greenwich sidereal time
  const jc = (jd - 2451545.0) / 36525.0;
  const v0 = mod360(
    280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * jc * jc - (jc * jc * jc) / 38710000,
  );
  const v = v0 + deltaPsi * Math.cos(eRad);

  // Topocentric parallax (using radians for latitude!)
  const phiRad = latitude * DEG2RAD;
  const xi = (8.794 / (3600 * R)) * DEG2RAD;
  const uEllip = Math.atan(0.99664719 * Math.tan(phiRad));
  const xEllip = Math.cos(uEllip) + (observerElevation * Math.cos(phiRad)) / 6378140;
  const yEllip = 0.99664719 * Math.sin(uEllip) + (observerElevation * Math.sin(phiRad)) / 6378140;

  const H = v + longitude - alpha;
  const Hr = H * DEG2RAD;
  const dr = delta * DEG2RAD;

  const dar = Math.atan2(-xEllip * Math.sin(xi) * Math.sin(Hr), Math.cos(dr) - xEllip * Math.sin(xi) * Math.cos(Hr));
  const deltaAlpha = dar * RAD2DEG;

  const alphaPrime = mod360(alpha + deltaAlpha);
  const deltaPrime =
    Math.atan2(
      (Math.sin(dr) - yEllip * Math.sin(xi)) * Math.cos(dar),
      Math.cos(dr) - xEllip * Math.sin(xi) * Math.cos(Hr),
    ) * RAD2DEG;
  const HPrime = H - deltaAlpha;

  // Topocentric azimuth & zenith
  const drPrime = deltaPrime * DEG2RAD;
  const HrPrime = HPrime * DEG2RAD;

  const sinE0 = Math.max(
    -1,
    Math.min(1, Math.sin(phiRad) * Math.sin(drPrime) + Math.cos(phiRad) * Math.cos(drPrime) * Math.cos(HrPrime)),
  );
  const trueElevation = Math.asin(sinE0) * RAD2DEG;

  // Atmospheric refraction (NREL SPA: apply above -0.5667 deg, smooth taper below to -2 deg)
  let deltaE = 0;
  if (trueElevation > -2.0) {
    const eClamp = Math.max(trueElevation, -0.5667);
    const refr =
      (pressure / 1010.0) *
      (283.0 / (273.0 + temperature)) *
      (1.02 / (60.0 * Math.tan((eClamp + 10.3 / (eClamp + 5.11)) * DEG2RAD)));
    if (trueElevation >= -0.5667) {
      deltaE = refr;
    } else {
      // Smoothly attenuate refraction below sunrise/sunset to avoid jump
      const t = (trueElevation + 2.0) / 1.4333;
      deltaE = refr * t * t;
    }
  }

  const elevation = trueElevation + deltaE;
  const zenith = 90 - elevation;

  const gamma = mod360(
    Math.atan2(Math.sin(HrPrime), Math.cos(HrPrime) * Math.sin(phiRad) - Math.tan(drPrime) * Math.cos(phiRad)) *
      RAD2DEG,
  );
  const azimuth = mod360(gamma + 180);

  const apparentDiameterDeg = 2 * Math.asin(SOLAR_RADIUS_AU / R) * RAD2DEG;

  return {
    azimuth,
    zenith,
    elevation,
    trueElevation,
    ra: alphaPrime,
    dec: deltaPrime,
    hourAngle: ((HPrime % 360) + 540) % 360 - 180,
    distanceAU: R,
    apparentDiameterDeg,
    julianDay: jd,
  };
}

/** Estimate standard (non-DST) timezone offset in minutes from longitude */
export function estimateTimezoneOffsetMinutes(longitude: number): number {
  return Math.round(longitude / 15) * 60;
}

/** Build a UTC Date representing a specific wall-clock local date & time in a fixed UTC offset (minutes) */
export function localPartsToUTCDate(
  year: number,
  month: number, // 1..12
  day: number, // 1..31
  hour: number, // 0..23
  minute: number, // 0..59
  second: number, // 0..59
  tzOffsetMinutes: number,
): Date {
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - tzOffsetMinutes * 60000;
  return new Date(utcMs);
}

export interface AnalemmaSample {
  index: number;
  dateUTC: Date;
  localDateLabel: string; // e.g., "06-21"
  localFullDateLabel: string; // e.g., "2026-06-21"
  dayOffset: number;
  /** Exact calendar day-of-year (0..365) in local fixed timezone */
  dayOfYear: number;
  isSelectedDate: boolean;
  seasonKey?: 'vernal' | 'summer' | 'autumn' | 'winter';
  sun: SunPositionResult;
}

const YEAR_DAYS = 365;

function formatLocalDate(
  dateUTC: Date,
  tzOffsetMinutes: number,
): { short: string; full: string; month: number; day: number; dayOfYear: number } {
  const shifted = new Date(dateUTC.getTime() + tzOffsetMinutes * 60000);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth() + 1;
  const d = shifted.getUTCDate();
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const jan1 = Date.UTC(y, 0, 1);
  const cur = Date.UTC(y, m - 1, d);
  const dayOfYear = Math.max(0, Math.min(365, Math.round((cur - jan1) / 86400000)));
  return { short: `${mm}-${dd}`, full: `${y}-${mm}-${dd}`, month: m, day: d, dayOfYear };
}

/**
 * Generate evenly spaced analemma solar positions across a full year
 * at the EXACT same fixed-offset mean clock time (integer calendar day offsets!).
 */
export function generateAnalemmaSamples(params: {
  baseDateUTC: Date;
  tzOffsetMinutes: number;
  latitude: number;
  longitude: number;
  elevation: number;
  sampleCount: number;
}): AnalemmaSample[] {
  const { baseDateUTC, tzOffsetMinutes, latitude, longitude, elevation, sampleCount } = params;
  const count = Math.max(12, Math.min(365, Math.round(sampleCount)));
  const stepDays = YEAR_DAYS / count;
  const halfBefore = Math.floor(count / 2);

  const usedOffsets = new Set<number>();
  const offsets: number[] = [];
  for (let i = 0; i < count; i++) {
    const k = i - halfBefore;
    // CRITICAL: Must be an integer number of days so wall-clock HH:MM:SS stays fixed!
    let dayInt = k === 0 ? 0 : Math.round(k * stepDays);
    while (usedOffsets.has(dayInt)) dayInt++;
    usedOffsets.add(dayInt);
    offsets.push(dayInt);
  }
  offsets.sort((a, b) => a - b);

  const samples: AnalemmaSample[] = [];
  for (let i = 0; i < offsets.length; i++) {
    const dayOffset = offsets[i];
    const dateUTC = new Date(baseDateUTC.getTime() + dayOffset * 86400000);
    const sun = computeSunPosition(dateUTC, latitude, longitude, { elevation });
    const fmt = formatLocalDate(dateUTC, tzOffsetMinutes);

    samples.push({
      index: i,
      dateUTC,
      localDateLabel: fmt.short,
      localFullDateLabel: fmt.full,
      dayOffset,
      dayOfYear: fmt.dayOfYear,
      isSelectedDate: dayOffset === 0,
      sun,
    });
  }

  // Tag approximate solstices & equinoxes (closest sample by declination / calendar)
  tagSeasonalMarkers(samples, tzOffsetMinutes);
  return samples;
}

function tagSeasonalMarkers(samples: AnalemmaSample[], tzOffsetMinutes: number): void {
  if (samples.length < 8) return;
  let maxDecIdx = 0;
  let minDecIdx = 0;
  let springIdx = -1;
  let autumnIdx = -1;
  let bestSpringErr = Infinity;
  let bestAutumnErr = Infinity;

  for (let i = 0; i < samples.length; i++) {
    const dec = samples[i].sun.dec;
    if (dec > samples[maxDecIdx].sun.dec) maxDecIdx = i;
    if (dec < samples[minDecIdx].sun.dec) minDecIdx = i;

    const shifted = new Date(samples[i].dateUTC.getTime() + tzOffsetMinutes * 60000);
    const month = shifted.getUTCMonth() + 1;
    const absDec = Math.abs(dec);
    if (month >= 2 && month <= 4 && absDec < bestSpringErr) {
      bestSpringErr = absDec;
      springIdx = i;
    }
    if (month >= 8 && month <= 10 && absDec < bestAutumnErr) {
      bestAutumnErr = absDec;
      autumnIdx = i;
    }
  }

  samples[maxDecIdx].seasonKey = 'summer';
  samples[minDecIdx].seasonKey = 'winter';
  if (springIdx >= 0 && springIdx !== maxDecIdx && springIdx !== minDecIdx) {
    samples[springIdx].seasonKey = 'vernal';
  }
  if (autumnIdx >= 0 && autumnIdx !== maxDecIdx && autumnIdx !== minDecIdx) {
    samples[autumnIdx].seasonKey = 'autumn';
  }
}

/** Generate high-resolution daily curve (366 integer days) for smooth figure-8 trajectory rendering */
export function generateAnalemmaCurve(params: {
  baseDateUTC: Date;
  latitude: number;
  longitude: number;
  elevation: number;
}): SunPositionResult[] {
  const { baseDateUTC, latitude, longitude, elevation } = params;
  const pts: SunPositionResult[] = [];
  for (let day = -182; day <= 183; day++) {
    const d = new Date(baseDateUTC.getTime() + day * 86400000);
    pts.push(computeSunPosition(d, latitude, longitude, { elevation }));
  }
  return pts;
}

/**
 * Compute smoothly interpolated analemma solar position at a continuous day-of-year (0..365)
 * while keeping the EXACT same mean wall-clock time (no diurnal 24h spin!).
 */
export function computeContinuousAnalemmaSun(params: {
  year: number;
  hour: number;
  minute: number;
  second: number;
  tzOffsetMinutes: number;
  dayOfYear: number;
  latitude: number;
  longitude: number;
  elevation: number;
}): {
  sun: SunPositionResult;
  localDateLabel: string;
  localFullDateLabel: string;
  trail: SunPositionResult[];
} {
  const { year, hour, minute, second, tzOffsetMinutes, latitude, longitude, elevation } = params;
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const yearDays = isLeap ? 366 : 365;
  const wrappedDay = ((params.dayOfYear % yearDays) + yearDays) % yearDays;
  const d0 = Math.floor(wrappedDay);
  const frac = wrappedDay - d0;

  const jan1UTC = localPartsToUTCDate(year, 1, 1, hour, minute, second, tzOffsetMinutes);
  const date0 = new Date(jan1UTC.getTime() + d0 * 86400000);
  const date1 = new Date(jan1UTC.getTime() + (d0 + 1) * 86400000);

  const s0 = computeSunPosition(date0, latitude, longitude, { elevation });
  const s1 = computeSunPosition(date1, latitude, longitude, { elevation });

  // Wrap-safe azimuth interpolation across 0°/360°
  let dAz = s1.azimuth - s0.azimuth;
  if (dAz > 180) dAz -= 360;
  if (dAz < -180) dAz += 360;
  const azimuth = mod360(s0.azimuth + dAz * frac);
  const elevationDeg = s0.elevation + (s1.elevation - s0.elevation) * frac;
  const trueElevation = s0.trueElevation + (s1.trueElevation - s0.trueElevation) * frac;
  const distanceAU = s0.distanceAU + (s1.distanceAU - s0.distanceAU) * frac;
  const apparentDiameterDeg =
    s0.apparentDiameterDeg + (s1.apparentDiameterDeg - s0.apparentDiameterDeg) * frac;

  const sun: SunPositionResult = {
    azimuth,
    zenith: 90 - elevationDeg,
    elevation: elevationDeg,
    trueElevation,
    ra: s0.ra + (s1.ra - s0.ra) * frac,
    dec: s0.dec + (s1.dec - s0.dec) * frac,
    hourAngle: s0.hourAngle + (s1.hourAngle - s0.hourAngle) * frac,
    distanceAU,
    apparentDiameterDeg,
    julianDay: s0.julianDay + frac,
  };

  // Build smooth integer-day comet trail (last 34 days along the analemma at fixed clock time)
  const trail: SunPositionResult[] = [];
  for (let back = 34; back >= 2; back -= 2) {
    const td = new Date(jan1UTC.getTime() + (d0 - back) * 86400000);
    trail.push(computeSunPosition(td, latitude, longitude, { elevation }));
  }
  trail.push(sun);

  const fmt = formatLocalDate(date0, tzOffsetMinutes);
  return {
    sun,
    localDateLabel: fmt.short,
    localFullDateLabel: fmt.full,
    trail,
  };
}
