/**
 * Physically inspired atmospheric optics for solar rendering:
 * - Kasten & Young (1989) optical air mass with observer altitude pressure scaling
 * - Beer-Lambert Rayleigh + Mie aerosol + Ozone Chappuis band spectral extinction
 * - Correlated Color Temperature (CCT in Kelvin) estimation
 * - Perceptual brightness compression & limb-darkening coefficients
 * - Differential atmospheric refraction flattening near horizon
 */

const DEG2RAD = Math.PI / 180;

export interface RGB {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface SolarAppearance {
  /** Effective optical air mass (1.0 at zenith sea-level, ~38 at horizon) */
  airMass: number;
  /** Physical spectral transmittance in R/G/B (0..1) */
  transmittance: { r: number; g: number; b: number };
  /** True physical relative irradiance (0..1, includes 1/R^2 Earth-Sun distance) */
  physicalLuminance: number;
  /** Perceptually compressed display brightness (0..1) */
  visualBrightness: number;
  /** Correlated color temperature of the sunlight in Kelvin (~1550K..5750K) */
  cctKelvin: number;
  /** Dominant solar disc photosphere color (0..255) */
  discColor: RGB;
  /** Center hot-core color (shifts toward incandescent white at high altitude) */
  coreColor: RGB;
  /** Outer limb color (warmer due to wavelength-dependent limb darkening) */
  limbColor: RGB;
  /** Atmospheric corona / scattering halo color */
  glowColor: RGB;
  /** Vertical flattening ratio (1.0 high in sky, ~0.82 right at horizon) */
  verticalSquash: number;
  /** Relative glow / glare strength (0..1) */
  glareStrength: number;
  /** Relative diffraction starburst strength (0..1) */
  starburstStrength: number;
  /** Whether the sun disc is at least partially above the geometric horizon */
  isAboveHorizon: boolean;
  /** Fraction of the solar disc above the horizon (0..1) */
  visibleFraction: number;
}

export interface AtmosphereParams {
  /** Observer elevation in meters (higher altitude = thinner air = clearer/bluer sun) */
  observerElevationM?: number;
  /** Atmospheric turbidity / aerosol factor: 0.6 (pristine alpine) .. 1.0 (clear) .. 2.2 (hazy) */
  turbidity?: number;
  /** Earth-Sun distance in AU (for 1/R^2 irradiance scaling) */
  distanceAU?: number;
  /** Apparent solar diameter in degrees */
  apparentDiameterDeg?: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Kasten & Young (1989) relative optical air mass, scaled by barometric pressure ratio.
 */
export function computeAirMass(elevationDeg: number, observerElevationM = 0): number {
  const h = Math.max(-0.85, elevationDeg);
  const sinH = Math.sin(Math.max(0, h) * DEG2RAD);
  const denom = sinH + 0.50572 * Math.pow(Math.max(0.2, h + 6.07995), -1.6364);
  const baseAM = Math.min(42, 1 / Math.max(0.023, denom));
  const pressureRatio = Math.exp(-Math.max(0, observerElevationM) / 8434.5);
  return baseAM * pressureRatio;
}

/**
 * Compute realistic solar color, temperature, luminance, glow, and limb flattening
 * from apparent solar elevation and atmospheric conditions.
 */
export function computeSolarAppearance(
  elevationDeg: number,
  params: AtmosphereParams = {},
): SolarAppearance {
  const observerElevationM = params.observerElevationM ?? 0;
  const turbidity = params.turbidity ?? 1.0;
  const distanceAU = params.distanceAU ?? 1.0;
  const halfDiam = (params.apparentDiameterDeg ?? 0.533) * 0.5;

  // Fraction of disc above horizon (accounting for solar semi-diameter)
  const visibleFraction = clamp((elevationDeg + halfDiam) / (2 * halfDiam), 0, 1);
  const isAboveHorizon = elevationDeg > -halfDiam;

  const airMass = computeAirMass(elevationDeg, observerElevationM);

  // Spectral optical depths at AM=1 (wavelengths: R=650nm, G=550nm, B=450nm)
  // Rayleigh (~lambda^-4.08) + Mie aerosol (~lambda^-1.3) + Ozone Chappuis absorption
  const tauRayleighR = 0.049;
  const tauRayleighG = 0.098;
  const tauRayleighB = 0.228;

  const beta = 0.048 * turbidity;
  const tauMieR = beta * 1.75; // (0.65)^-1.3
  const tauMieG = beta * 2.18; // (0.55)^-1.3
  const tauMieB = beta * 2.82; // (0.45)^-1.3

  const tauOzoneR = 0.016;
  const tauOzoneG = 0.036; // Chappuis band absorbs green-yellow -> richer sunset reds
  const tauOzoneB = 0.002;

  const tauR = tauRayleighR + tauMieR + tauOzoneR;
  const tauG = tauRayleighG + tauMieG + tauOzoneG;
  const tauB = tauRayleighB + tauMieB + tauOzoneB;

  // Extra-atmospheric solar spectrum in sRGB D65 (5778K slightly warm white)
  const solar0R = 1.0;
  const solar0G = 0.965;
  const solar0B = 0.915;

  const invDistSq = 1 / (distanceAU * distanceAU);
  const tR = Math.exp(-tauR * airMass);
  const tG = Math.exp(-tauG * airMass);
  const tB = Math.exp(-tauB * airMass);

  // Spectral radiance arriving at camera (linear)
  const linR = solar0R * tR * invDistSq;
  const linG = solar0G * tG * invDistSq;
  const linB = solar0B * tB * invDistSq;

  // Physical relative luminance (normalized so zenith clear-sky ≈ 1.0)
  const zenithNorm = 0.2126 * Math.exp(-tauR) + 0.7152 * 0.965 * Math.exp(-tauG) + 0.0722 * 0.915 * Math.exp(-tauB);
  const rawLuminance = (0.2126 * linR + 0.7152 * linG + 0.0722 * linB) / Math.max(0.01, zenithNorm);
  const physicalLuminance = clamp(rawLuminance * (isAboveHorizon ? Math.pow(visibleFraction, 0.45) : 0.02), 0, 1.08);

  // Normalized linear chromaticity -> sRGB gamma
  const maxC = Math.max(linR, linG, linB, 1e-6);
  const nR = linR / maxC;
  const nG = linG / maxC;
  const nB = linB / maxC;

  const toSRGB = (c: number) => Math.round(clamp(Math.pow(clamp(c, 0, 1), 1 / 2.2), 0, 1) * 255);

  const discColor: RGB = {
    r: toSRGB(nR),
    g: toSRGB(nG),
    b: toSRGB(nB),
  };

  // Estimate Correlated Color Temperature (Kelvin) from linear B/R ratio
  // Physically calibrated: zenith ~5650K, 30° ~4900K, 15° ~4050K, 5° ~2650K, 1° ~1850K, 0° ~1600K
  const brRatio = clamp(nB / Math.max(nR, 1e-5), 0.0005, 1.0);
  const cctKelvin = Math.round(clamp(1520 + 4250 * Math.pow(brRatio, 0.56), 1500, 5850));

  // Perceptual tone-mapped brightness for display:
  // horizon suns visibly dim & fiery amber-crimson; mid-altitude warm golden; zenith blazing white
  const compressed = Math.pow(clamp(physicalLuminance, 0.005, 1.05), 0.52);
  const visualBrightness = clamp(0.16 + 0.84 * compressed, 0.16, 1.0);

  // Overexposure / hot-core whiteness factor:
  // Preserves warm golden-ivory tint even at 25-40 deg, only clipping to pure incandescent white at high altitude!
  const coreWhiteMix = clamp(Math.pow(Math.max(0, physicalLuminance - 0.18) / 0.82, 0.85) * 0.88, 0.02, 0.9);
  const coreColor: RGB = {
    r: Math.round(lerp(discColor.r, 255, coreWhiteMix)),
    g: Math.round(lerp(discColor.g, 253, coreWhiteMix * 0.92)),
    b: Math.round(lerp(discColor.b, 244, coreWhiteMix * 0.82)),
  };

  // Limb darkening shifts outer edge warmer/redder (Eddington photosphere physics)
  const limbColor: RGB = {
    r: toSRGB(nR * 0.74),
    g: toSRGB(nG * 0.56),
    b: toSRGB(nB * 0.38),
  };

  // Atmospheric corona / forward Mie scatter halo carries warmer scattering hue
  const glowColor: RGB = {
    r: toSRGB(nR),
    g: toSRGB(Math.pow(nG, 1.18)),
    b: toSRGB(Math.pow(nB, 1.38)),
  };

  // Differential atmospheric refraction flattening near horizon (< 6 deg)
  let verticalSquash = 1.0;
  if (elevationDeg < 6) {
    const t = clamp((6 - Math.max(-0.5, elevationDeg)) / 6.5, 0, 1);
    verticalSquash = 1.0 - 0.16 * t * t * t;
  }

  // Glare and lens starburst scale strongly with physical luminance
  const glareStrength = clamp(0.18 + 0.82 * Math.pow(physicalLuminance, 0.45), 0.12, 1.0);
  const starburstStrength = clamp(Math.pow(Math.max(0, physicalLuminance - 0.12) / 0.88, 1.25), 0, 1.0);

  return {
    airMass,
    transmittance: { r: tR, g: tG, b: tB },
    physicalLuminance,
    visualBrightness,
    cctKelvin,
    discColor,
    coreColor,
    limbColor,
    glowColor,
    verticalSquash,
    glareStrength,
    starburstStrength,
    isAboveHorizon,
    visibleFraction,
  };
}

export function rgbCss(c: RGB, alpha = 1): string {
  if (alpha >= 0.999) return `rgb(${c.r}, ${c.g}, ${c.b})`;
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha.toFixed(4)})`;
}
