/**
 * Physically Inspired Analemma Renderer (Canvas 2D)
 *
 * Supports two seamless modes:
 * 1. Sky Simulation Mode: Photographic twilight/daylight sky dome + mountain horizon silhouette,
 *    Solar Filter dark-field mode, or Astronomical graticule mode.
 * 2. Photo / Live Photo Compositing Mode: Renders the uploaded photo or Live Photo video frame
 *    with optically anchored screen/lighten solar discs, atmospheric color temperature & brightness
 *    variation, diffraction starbursts, and smart foreground sky occlusion.
 */

import {
  computeSolarAppearance,
  rgbCss,
  type RGB,
  type SolarAppearance,
} from '../astronomy/atmosphere';
import {
  buildCameraBasis,
  projectAzAlt,
  screenToAzAlt,
  type CameraBasis,
  type CameraParams,
} from '../astronomy/camera';
import type { AnalemmaSample, SunPositionResult } from '../astronomy/spa';
import {
  sampleSkyOcclusion,
  type DetectedSun,
  type SkyOcclusionMask,
} from '../photo/sunDetector';
import { TRANSLATIONS, type Locale } from '../i18n/i18n';

export type SkyTheme = 'photographic' | 'solar-filter' | 'astronomical';

export type PlaybackDisplayMode = 'static' | 'single' | 'cumulative';

export interface AnimatedSunState {
  sun: SunPositionResult;
  localDateLabel: string;
  localFullDateLabel: string;
  /** Progress along the year (0..1, Jan 1 -> Dec 31) */
  yearProgress: number;
  /** Trail of recent daily positions behind the moving sun */
  trail?: SunPositionResult[];
}

export interface PhotoBackdropState {
  source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement;
  width: number;
  height: number;
  detectedSun: DetectedSun;
  skyMask: SkyOcclusionMask | null;
  enableOcclusion: boolean;
  /** Hide the original sun marker reticle (e.g., during export) */
  hideReticle?: boolean;
  /** Keep original photo sun untouched at the capture date instead of over-drawing */
  preserveOriginalSun?: boolean;
}

export interface SkyBackgroundPlate {
  id: string;
  image: HTMLImageElement;
  skyMask: SkyOcclusionMask | null;
  /** Approximate vertical fraction (0..1 from top) where horizon lies in the plate */
  horizonFrac: number;
}

export interface RenderOptions {
  samples: AnalemmaSample[];
  denseCurve: SunPositionResult[];
  camera: CameraParams;
  observerElevationM: number;
  turbidity: number;
  /** Multiplier for apparent solar disc diameter (1.0 = exact true angular diameter) */
  sunScale: number;
  /** Overall glow / bloom intensity multiplier (0.2..2.0) */
  glowIntensity: number;
  skyTheme: SkyTheme;
  /** Optional scenic landscape photo plate for Sky Simulation Mode */
  skyBackground?: SkyBackgroundPlate | null;
  showCurve: boolean;
  showGrid: boolean;
  showLabels: boolean;
  showBelowHorizon: boolean;
  /** Index of sample currently highlighted (hover or animation cursor) */
  activeSampleIndex: number | null;
  /** Optional photo backdrop for Photo / Live Photo compositing mode */
  photoBackdrop: PhotoBackdropState | null;
  /** Annual motion playback mode */
  playbackMode?: PlaybackDisplayMode;
  /** Current animated sun along the timeline (active when playbackMode !== 'static') */
  animatedSun?: AnimatedSunState | null;
  /** UI/Canvas display locale */
  locale?: Locale;
  /** Optional metadata watermark drawn during PNG export */
  watermarkText?: string;
}

export interface RenderedSunHit {
  sample: AnalemmaSample;
  appearance: SolarAppearance;
  x: number;
  y: number;
  radius: number;
  occlusion: number;
}

export interface PhotoRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderResult {
  hits: RenderedSunHit[];
  photoRect: PhotoRect | null;
  aboveHorizonCount: number;
  minCCT: number;
  maxCCT: number;
  minBrightness: number;
  maxBrightness: number;
}

const DEG2RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function blendRGB(a: RGB, b: RGB, t: number): RGB {
  return {
    r: Math.round(lerp(a.r, b.r, t)),
    g: Math.round(lerp(a.g, b.g, t)),
    b: Math.round(lerp(a.b, b.b, t)),
  };
}

/** Reusable offscreen layer for Photoshop-style 'lighten' glow stacking (prevents milky fog buildup!) */
let glowLayerCanvas: HTMLCanvasElement | null = null;
function getGlowLayerCanvas(w: number, h: number): HTMLCanvasElement {
  if (!glowLayerCanvas) {
    glowLayerCanvas = document.createElement('canvas');
  }
  const cw = Math.max(1, Math.round(w));
  const ch = Math.max(1, Math.round(h));
  if (glowLayerCanvas.width !== cw || glowLayerCanvas.height !== ch) {
    glowLayerCanvas.width = cw;
    glowLayerCanvas.height = ch;
  }
  return glowLayerCanvas;
}

/** Pre-rendered subtle photosphere surface granulation tile for realistic solar texture */
let photosphereCanvas: HTMLCanvasElement | null = null;
function getPhotosphereTexture(): HTMLCanvasElement {
  if (photosphereCanvas) return photosphereCanvas;
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  // Deterministic pseudo-random subtle solar granulation cells
  let seed = 133742;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;
  const maxR = size * 0.48;

  for (let i = 0; i < 160; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = Math.sqrt(rand()) * maxR;
    const gx = cx + Math.cos(angle) * dist;
    const gy = cy + Math.sin(angle) * dist;
    const gr = 1.6 + rand() * 3.8;
    const bright = rand() > 0.45;
    const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    if (bright) {
      grad.addColorStop(0, 'rgba(255, 250, 230, 0.22)');
      grad.addColorStop(1, 'rgba(255, 240, 200, 0)');
    } else {
      grad.addColorStop(0, 'rgba(120, 42, 8, 0.18)');
      grad.addColorStop(1, 'rgba(120, 42, 8, 0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, Math.PI * 2);
    ctx.fill();
  }

  photosphereCanvas = c;
  return c;
}

/** Compute centered aspect-fit rectangle for photo inside canvas */
export function computePhotoRect(
  canvasW: number,
  canvasH: number,
  photoW: number,
  photoH: number,
): PhotoRect {
  const scale = Math.min(canvasW / photoW, canvasH / photoH);
  const w = photoW * scale;
  const h = photoH * scale;
  return {
    x: (canvasW - w) * 0.5,
    y: (canvasH - h) * 0.5,
    w,
    h,
  };
}

/** Compute projected horizon polyline points across the viewport */
function computeHorizonPolyline(
  basis: CameraBasis,
  viewW: number,
  viewH: number,
  camAz: number,
): Array<{ x: number; y: number; az: number }> {
  const pts: Array<{ x: number; y: number; az: number }> = [];
  const step = 2.0;
  for (let dAz = -95; dAz <= 95; dAz += step) {
    const az = ((camAz + dAz) % 360 + 360) % 360;
    const p = projectAzAlt(az, 0, basis, viewW, viewH);
    if (p.inFront && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      pts.push({ x: p.x, y: p.y, az });
    }
  }
  pts.sort((a, b) => a.x - b.x);
  return pts;
}

/** Compute deterministic distant mountain ridge height (in degrees above horizon) for photographic mode */
function mountainElevationDeg(azDeg: number): number {
  const a = azDeg * DEG2RAD;
  const ridge1 = Math.sin(a * 5.0 + 0.8) * 0.65 + Math.sin(a * 13.0 - 1.4) * 0.35;
  const ridge2 = Math.cos(a * 23.0 + 2.1) * 0.22 + Math.sin(a * 41.0) * 0.09;
  return Math.max(0.12, 0.85 + ridge1 * 0.55 + ridge2 * 0.45);
}

/** Draw realistic twilight/daylight sky dome in Sky Simulation mode */
function drawSkyDome(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  basis: CameraBasis,
  cam: CameraParams,
  representativeSun: SunPositionResult | null,
  skyTheme: SkyTheme,
): void {
  if (skyTheme === 'solar-filter') {
    const g = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    g.addColorStop(0, '#0c0f16');
    g.addColorStop(0.65, '#07090e');
    g.addColorStop(1, '#040508');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  const sunAlt = representativeSun ? representativeSun.elevation : 25;
  // Determine sky mood based on representative solar altitude:
  // Deep night/twilight (< 2°), golden hour (2°..14°), clear deep blue daylight (> 14°)
  const dayT = clamp((sunAlt - 2) / 28, 0, 1);
  const goldenT = clamp(1 - Math.abs(sunAlt - 5) / 14, 0, 1) * clamp((sunAlt + 6) / 7, 0, 1);

  let zenithCol: RGB;
  let midSkyCol: RGB;
  let horizonCol: RGB;

  if (skyTheme === 'astronomical') {
    zenithCol = { r: 6, g: 12, b: 28 };
    midSkyCol = { r: 12, g: 24, b: 48 };
    horizonCol = blendRGB({ r: 22, g: 38, b: 64 }, { r: 58, g: 44, b: 48 }, goldenT * 0.5);
  } else {
    // Photographic deep-exposure sky (like a real multi-exposure analemma sky background —
    // slightly underexposed dark cobalt/twilight so glowing suns pop with huge contrast!)
    zenithCol = blendRGB({ r: 6, g: 11, b: 26 }, { r: 11, g: 28, b: 62 }, dayT);
    midSkyCol = blendRGB({ r: 14, g: 22, b: 46 }, { r: 24, g: 56, b: 102 }, dayT);
    horizonCol = blendRGB(
      blendRGB({ r: 24, g: 34, b: 58 }, { r: 66, g: 104, b: 148 }, dayT),
      { r: 158, g: 82, b: 48 },
      goldenT * 0.78,
    );
  }

  // Project zenith & horizon vertical coordinates to orient sky gradient with actual horizon!
  const horizonCenter = projectAzAlt(cam.azimuth, 0, basis, w, h);
  const horizonY = horizonCenter.inFront ? clamp(horizonCenter.y, -h * 0.5, h * 1.6) : h * 1.15;
  const topY = Math.min(0, horizonY - h * 1.1);

  const grad = ctx.createLinearGradient(0, topY, 0, Math.max(h, horizonY + 40));
  const hStop = clamp((horizonY - topY) / Math.max(1, Math.max(h, horizonY + 40) - topY), 0.15, 0.98);
  grad.addColorStop(0, rgbCss(zenithCol));
  grad.addColorStop(Math.max(0.05, hStop * 0.55), rgbCss(midSkyCol));
  grad.addColorStop(hStop, rgbCss(horizonCol));
  grad.addColorStop(Math.min(1, hStop + 0.04), '#090c14');
  grad.addColorStop(1, '#05070c');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle directional atmospheric twilight glow near the sun's azimuth along the horizon
  if (representativeSun && skyTheme === 'photographic' && sunAlt > -10 && sunAlt < 38) {
    const sunHoriz = projectAzAlt(representativeSun.azimuth, Math.max(0, sunAlt * 0.25), basis, w, h);
    if (sunHoriz.inFront) {
      const glowRadius = Math.max(w, h) * 0.62;
      const warmAlpha = clamp(0.12 + goldenT * 0.34, 0.08, 0.44);
      const glowGrad = ctx.createRadialGradient(
        sunHoriz.x,
        sunHoriz.y,
        10,
        sunHoriz.x,
        sunHoriz.y,
        glowRadius,
      );
      const warmTint = blendRGB({ r: 120, g: 165, b: 225 }, { r: 245, g: 132, b: 64 }, goldenT);
      glowGrad.addColorStop(0, rgbCss(warmTint, warmAlpha));
      glowGrad.addColorStop(0.45, rgbCss(warmTint, warmAlpha * 0.32));
      glowGrad.addColorStop(1, rgbCss(warmTint, 0));
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = glowGrad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  // Subtle starfield in twilight / low-sun / astronomical themes
  const starVisibility =
    skyTheme === 'astronomical' ? 0.55 : clamp((14 - sunAlt) / 18, 0.08, 0.72);
  if (starVisibility > 0.06) {
    ctx.save();
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 140; i++) {
      const az = rand() * 360;
      const alt = Math.asin(0.08 + rand() * 0.92) * (180 / Math.PI);
      const p = projectAzAlt(az, alt, basis, w, h);
      if (!p.inFront || !p.inFrame) continue;
      const size = 0.6 + rand() * 1.15;
      const altFade = clamp((alt - 3) / 18, 0, 1);
      const alpha = (0.15 + rand() * 0.55) * starVisibility * altFade;
      ctx.fillStyle = `rgba(220, 232, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

/** Draw coordinate grid (altitude circles & azimuth meridians) */
function drawSkyGrid(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  basis: CameraBasis,
  cam: CameraParams,
  isDarkFilter: boolean,
): void {
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = isDarkFilter ? 'rgba(148, 163, 184, 0.14)' : 'rgba(186, 214, 255, 0.16)';
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = isDarkFilter ? 'rgba(148, 163, 184, 0.5)' : 'rgba(205, 224, 255, 0.55)';

  // Altitude circles: -30, -15, 15, 30, 45, 60, 75
  for (const alt of [-30, -15, 15, 30, 45, 60, 75]) {
    ctx.beginPath();
    let started = false;
    for (let dAz = -95; dAz <= 95; dAz += 3) {
      const az = ((cam.azimuth + dAz) % 360 + 360) % 360;
      const p = projectAzAlt(az, alt, basis, w, h);
      if (p.inFront) {
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      } else {
        started = false;
      }
    }
    ctx.stroke();

    // Altitude label near center azimuth
    const lp = projectAzAlt(cam.azimuth, alt, basis, w, h);
    if (lp.inFront && lp.x > 30 && lp.x < w - 45 && lp.y > 24 && lp.y < h - 24) {
      ctx.fillText(`${alt > 0 ? '+' : ''}${alt}°`, lp.x + 6, lp.y - 4);
    }
  }

  // Azimuth meridians every 15 deg
  for (let az = 0; az < 360; az += 15) {
    ctx.beginPath();
    let started = false;
    for (let alt = -30; alt <= 85; alt += 3) {
      const p = projectAzAlt(az, alt, basis, w, h);
      if (p.inFront) {
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      } else {
        started = false;
      }
    }
    ctx.stroke();
  }

  ctx.restore();
}

/** Draw horizon line, cardinal directions, and distant landscape silhouette in Sky Simulation mode */
function drawHorizonAndGround(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  basis: CameraBasis,
  cam: CameraParams,
  skyTheme: SkyTheme,
  cardinalsMap: Record<number, string>,
): void {
  const horizonPts = computeHorizonPolyline(basis, w, h, cam.azimuth);
  if (horizonPts.length < 2) return;

  ctx.save();

  // Fill below-horizon ground silhouette
  if (skyTheme === 'photographic') {
    // Distant mountain range silhouette along the true horizon
    const mountainPts: Array<{ x: number; y: number }> = [];
    for (let dAz = -95; dAz <= 95; dAz += 1.2) {
      const az = ((cam.azimuth + dAz) % 360 + 360) % 360;
      const mAlt = mountainElevationDeg(az);
      const p = projectAzAlt(az, mAlt, basis, w, h);
      if (p.inFront && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        mountainPts.push({ x: p.x, y: p.y });
      }
    }
    mountainPts.sort((a, b) => a.x - b.x);

    if (mountainPts.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(mountainPts[0].x - 100, h + 100);
      ctx.lineTo(mountainPts[0].x - 100, mountainPts[0].y);
      for (const p of mountainPts) ctx.lineTo(p.x, p.y);
      ctx.lineTo(mountainPts[mountainPts.length - 1].x + 100, mountainPts[mountainPts.length - 1].y);
      ctx.lineTo(mountainPts[mountainPts.length - 1].x + 100, h + 100);
      ctx.closePath();

      const minY = Math.min(...mountainPts.map((p) => p.y));
      const g = ctx.createLinearGradient(0, minY, 0, Math.max(h, minY + 120));
      g.addColorStop(0, '#131926');
      g.addColorStop(0.25, '#0b0f18');
      g.addColorStop(1, '#05070c');
      ctx.fillStyle = g;
      ctx.fill();
    }
  } else {
    // Subtle translucent ground plane below horizon
    ctx.beginPath();
    ctx.moveTo(horizonPts[0].x - 100, h + 100);
    ctx.lineTo(horizonPts[0].x - 100, horizonPts[0].y);
    for (const p of horizonPts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(horizonPts[horizonPts.length - 1].x + 100, horizonPts[horizonPts.length - 1].y);
    ctx.lineTo(horizonPts[horizonPts.length - 1].x + 100, h + 100);
    ctx.closePath();
    ctx.fillStyle = 'rgba(4, 7, 13, 0.72)';
    ctx.fill();
  }

  // Crisp horizon line
  ctx.beginPath();
  for (let i = 0; i < horizonPts.length; i++) {
    if (i === 0) ctx.moveTo(horizonPts[i].x, horizonPts[i].y);
    else ctx.lineTo(horizonPts[i].x, horizonPts[i].y);
  }
  ctx.strokeStyle =
    skyTheme === 'photographic' ? 'rgba(255, 224, 185, 0.24)' : 'rgba(148, 197, 255, 0.36)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Cardinal & intercardinal compass labels along horizon
  const cardinals: Array<[number, string]> = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => [
    az,
    cardinalsMap[az] ?? String(az),
  ]);

  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  for (const [az, label] of cardinals) {
    const p = projectAzAlt(az, 0, basis, w, h);
    if (!p.inFront || p.x < 24 || p.x > w - 24 || p.y < 20 || p.y > h - 10) continue;

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 4);
    ctx.lineTo(p.x, p.y + 4);
    ctx.stroke();

    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.fillText(label, p.x, Math.min(h - 8, p.y + 18));
  }

  ctx.restore();
}

/** Clip canvas context to the above-horizon sky region */
function applyAboveHorizonClip(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  basis: CameraBasis,
  cam: CameraParams,
): boolean {
  const horizonPts = computeHorizonPolyline(basis, w, h, cam.azimuth);
  if (horizonPts.length < 2) {
    // Check center of screen to know if we're completely above or below horizon
    const centerAlt = screenToAzAlt(w * 0.5, h * 0.5, basis, w, h).elevation;
    return centerAlt > -1;
  }

  ctx.beginPath();
  ctx.moveTo(horizonPts[0].x - 200, -200);
  ctx.lineTo(horizonPts[horizonPts.length - 1].x + 200, -200);
  ctx.lineTo(horizonPts[horizonPts.length - 1].x + 200, horizonPts[horizonPts.length - 1].y);
  for (let i = horizonPts.length - 1; i >= 0; i--) {
    ctx.lineTo(horizonPts[i].x, horizonPts[i].y);
  }
  ctx.lineTo(horizonPts[0].x - 200, horizonPts[0].y);
  ctx.closePath();
  ctx.clip();
  return true;
}

interface SunDrawParams {
  glowIntensity: number;
  exposureGain: number;
  photoMode: boolean;
  photoGlowTint?: RGB;
  occlusion: number;
  rollRad: number;
  isHighlighted: boolean;
}

/**
 * Pass 1: Draw a Sun's optical atmospheric aureole, tight lens halation, and ultra-delicate
 * hairline aperture rays onto the offscreen glow layer using 'lighten' (max) blending.
 * Using 'lighten' replicates real astrophotography stacking: clustered Summer Solstice suns
 * never stack into a washed-out milky white fog bank!
 */
function drawSunGlowPass(
  gctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radiusPx: number,
  appearance: SolarAppearance,
  opts: SunDrawParams,
): void {
  const { glowIntensity, exposureGain, photoMode, photoGlowTint, occlusion, rollRad, isHighlighted } = opts;
  if (occlusion <= 0.02) return;

  const r = Math.max(2.0, radiusPx);
  const bright = clamp(appearance.visualBrightness * exposureGain, 0.14, 1.3);
  const glare = clamp(appearance.glareStrength * glowIntensity * Math.pow(exposureGain, 0.45), 0.1, 1.65);

  const glowCol = photoGlowTint ? blendRGB(appearance.glowColor, photoGlowTint, 0.2) : appearance.glowColor;
  const discCol = appearance.discColor;
  const coreCol = appearance.coreColor;

  // Scale brightness cleanly by occlusion on black offscreen buffer
  const scaleRGB = (c: RGB, mult: number): RGB => ({
    r: Math.round(clamp(c.r * mult, 0, 255)),
    g: Math.round(clamp(c.g * mult, 0, 255)),
    b: Math.round(clamp(c.b * mult, 0, 255)),
  });

  gctx.save();
  gctx.translate(x, y);
  gctx.globalCompositeOperation = 'lighten';

  // 1. Delicate atmospheric Mie scattering aureole (steep inverse-power falloff — clean, never foggy)
  const aureoleR = r * (2.8 + 3.8 * glare) * (isHighlighted ? 1.15 : 1.0);
  const aureolePeak = clamp((0.14 + 0.28 * bright) * glare * (photoMode ? 0.85 : 0.92), 0.05, 0.52) * occlusion;
  const aCol = scaleRGB(glowCol, aureolePeak);
  const aureoleGrad = gctx.createRadialGradient(0, 0, r * 0.7, 0, 0, aureoleR);
  aureoleGrad.addColorStop(0, rgbCss(aCol, 1));
  aureoleGrad.addColorStop(0.18, rgbCss(scaleRGB(glowCol, aureolePeak * 0.48), 1));
  aureoleGrad.addColorStop(0.42, rgbCss(scaleRGB(glowCol, aureolePeak * 0.16), 1));
  aureoleGrad.addColorStop(0.72, rgbCss(scaleRGB(glowCol, aureolePeak * 0.035), 1));
  aureoleGrad.addColorStop(1, 'rgb(0, 0, 0)');
  gctx.fillStyle = aureoleGrad;
  gctx.beginPath();
  gctx.arc(0, 0, aureoleR, 0, Math.PI * 2);
  gctx.fill();

  // 2. Tight optical lens halation hugging the photosphere rim (1.0r -> 2.1r)
  const halationR = r * (1.45 + 1.05 * glare);
  const halPeak = clamp((0.35 + 0.55 * bright) * Math.min(1.2, glowIntensity), 0.16, 0.92) * occlusion;
  const halGrad = gctx.createRadialGradient(0, 0, r * 0.78, 0, 0, halationR);
  halGrad.addColorStop(0, rgbCss(scaleRGB(coreCol, halPeak), 1));
  halGrad.addColorStop(0.28, rgbCss(scaleRGB(discCol, halPeak * 0.58), 1));
  halGrad.addColorStop(0.62, rgbCss(scaleRGB(glowCol, halPeak * 0.18), 1));
  halGrad.addColorStop(1, 'rgb(0, 0, 0)');
  gctx.fillStyle = halGrad;
  gctx.beginPath();
  gctx.arc(0, 0, halationR, 0, Math.PI * 2);
  gctx.fill();

  // 3. Hairline optical aperture diffraction rays (razor-thin, subtle, high-altitude only — NO chunky star petals!)
  const starStr = clamp(
    appearance.starburstStrength * Math.pow(exposureGain, 0.65) * Math.max(0, glowIntensity - 0.35),
    0,
    1.0,
  );
  if (starStr > 0.12 && r >= 3.2) {
    const rayPairs = 5; // 10-point stopped-down aperture star (like 5- or 10-blade lens)
    const rayLen = r * (2.2 + 2.8 * starStr);
    const rayPeak = clamp(starStr * (photoMode ? 0.24 : 0.28), 0.04, 0.34) * occlusion;

    gctx.save();
    gctx.rotate(rollRad + 0.31);
    gctx.lineCap = 'round';
    for (let k = 0; k < rayPairs; k++) {
      gctx.rotate(Math.PI / rayPairs);
      // Slight natural length variation between alternating aperture blades
      const len = k % 2 === 0 ? rayLen : rayLen * 0.76;
      const sg = gctx.createLinearGradient(-len, 0, len, 0);
      sg.addColorStop(0, 'rgb(0, 0, 0)');
      sg.addColorStop(0.32, rgbCss(scaleRGB(glowCol, rayPeak * 0.22), 1));
      sg.addColorStop(0.5, rgbCss(scaleRGB(coreCol, rayPeak), 1));
      sg.addColorStop(0.68, rgbCss(scaleRGB(glowCol, rayPeak * 0.22), 1));
      sg.addColorStop(1, 'rgb(0, 0, 0)');

      gctx.strokeStyle = sg;
      gctx.lineWidth = Math.max(0.55, Math.min(1.15, r * 0.075));
      gctx.beginPath();
      gctx.moveTo(-len, 0);
      gctx.lineTo(len, 0);
      gctx.stroke();
    }
    gctx.restore();
  }

  gctx.restore();
}

/**
 * Pass 2: Draw a crisp, physically authentic Solar Photosphere Orb with Eddington quadratic
 * limb darkening, sharp seeing-limited edge, differential horizon flattening, and subtle
 * photosphere micro-granulation.
 */
function drawSunDiscPass(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radiusPx: number,
  appearance: SolarAppearance,
  opts: SunDrawParams,
): void {
  const { exposureGain, occlusion, rollRad } = opts;
  if (occlusion <= 0.02) return;

  const r = Math.max(2.0, radiusPx);
  const bright = clamp(appearance.visualBrightness * exposureGain, 0.14, 1.3);
  const phys = clamp(appearance.physicalLuminance * exposureGain, 0.01, 1.35);

  const discCol = appearance.discColor;
  const coreCol = appearance.coreColor;
  const limbCol = appearance.limbColor;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rollRad);
  ctx.scale(1, appearance.verticalSquash);

  // Crisp photographic disc opacity (dim ember horizon sun slightly softer, midday crisp solid orb)
  const discAlpha = clamp(0.76 + 0.24 * bright, 0.72, 1.0) * occlusion;
  ctx.globalAlpha = discAlpha;

  // Physical Eddington quadratic limb darkening I(mu) = 1 - u*(1 - sqrt(1 - rho^2)):
  // High-altitude bright suns saturate most of the disc toward hot white-ivory with a thin warm rim;
  // mid/low suns reveal clear continuous darkening & reddening across the sphere right to a sharp edge!
  const clipLevel = clamp(Math.pow(phys, 0.78), 0.03, 0.88);
  const edgeCol = blendRGB(limbCol, discCol, clamp(clipLevel * 0.58, 0, 0.62));
  const rimCol = blendRGB(limbCol, edgeCol, 0.35);

  // Sharp photosphere limb (atmospheric seeing blur is only ~4-6% of radius!)
  const discGrad = ctx.createRadialGradient(-r * 0.04, -r * 0.04, 0, 0, 0, r * 1.04);
  discGrad.addColorStop(0.0, rgbCss(coreCol, 1));
  discGrad.addColorStop(clamp(0.28 + clipLevel * 0.36, 0.28, 0.64), rgbCss(blendRGB(coreCol, discCol, 0.28), 1));
  discGrad.addColorStop(clamp(0.68 + clipLevel * 0.14, 0.68, 0.82), rgbCss(discCol, 1));
  discGrad.addColorStop(0.91, rgbCss(edgeCol, 0.98));
  discGrad.addColorStop(0.965, rgbCss(rimCol, 0.78));
  discGrad.addColorStop(1.0, rgbCss(rimCol, 0));

  ctx.fillStyle = discGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.04, 0, Math.PI * 2);
  ctx.fill();

  // Subtle photosphere surface granulation on non-clipped / larger discs
  if (r >= 5.5) {
    const grainAlpha = clamp((1.0 - clipLevel * 0.82) * 0.2, 0.03, 0.2) * occlusion;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalAlpha = grainAlpha;
    ctx.drawImage(getPhotosphereTexture(), -r, -r, r * 2, r * 2);
    ctx.restore();
  }

  // Incandescent specular hot-center for high-altitude bright suns
  if (phys > 0.32) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const hotR = r * (0.45 + 0.42 * clamp(phys, 0, 1));
    const hotAlpha = clamp((phys - 0.3) * 0.78, 0, 0.82) * occlusion;
    const hotGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, hotR);
    hotGrad.addColorStop(0, `rgba(255, 255, 253, ${hotAlpha.toFixed(3)})`);
    hotGrad.addColorStop(0.65, `rgba(255, 252, 242, ${(hotAlpha * 0.38).toFixed(3)})`);
    hotGrad.addColorStop(1, 'rgba(255, 250, 232, 0)');
    ctx.fillStyle = hotGrad;
    ctx.beginPath();
    ctx.arc(0, 0, hotR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

/** Draw scenic landscape background plate with horizon-aligned cover framing & dynamic solar atmosphere */
function drawScenicBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  plate: SkyBackgroundPlate,
  basis: CameraBasis,
  cam: CameraParams,
  representativeSun: SunPositionResult | null,
): PhotoRect {
  const img = plate.image;
  const imgW = img.naturalWidth || img.width || 1600;
  const imgH = img.naturalHeight || img.height || 900;

  // Optical lens zoom on scenic landscape plate (base plate ≈ 24mm wide-angle):
  // stays full-cover at wide angles (<=24mm) and magnifies naturally at 35mm / 50mm / 85mm+
  const lensMagnification =
    cam.focalLength35mm > 24 ? Math.min(3.4, Math.pow(cam.focalLength35mm / 24, 0.78)) : 1.0;
  const baseScale = Math.max(w / imgW, h / imgH) * 1.08 * lensMagnification;
  const drawW = imgW * baseScale;
  const drawH = imgH * baseScale;

  // Align plate horizon gently toward camera's projected horizon Y
  const horizonCenter = projectAzAlt(cam.azimuth, 0, basis, w, h);
  const targetHorizonY = horizonCenter.inFront ? clamp(horizonCenter.y, h * 0.56, h * 0.88) : h * 0.74;
  const idealDrawY = targetHorizonY - drawH * plate.horizonFrac;
  const drawY = clamp(idealDrawY, h - drawH, 0);
  const drawX = (w - drawW) * 0.5;

  ctx.drawImage(img, drawX, drawY, drawW, drawH);

  // Subtle exposure/mood grading so the sky reacts dynamically to solar altitude
  const sunAlt = representativeSun ? representativeSun.elevation : 25;
  const goldenT = clamp(1 - Math.abs(sunAlt - 5) / 14, 0, 1) * clamp((sunAlt + 6) / 7, 0, 1);
  const nightDarken = clamp((4 - sunAlt) / 16, 0, 0.52);

  if (nightDarken > 0.02) {
    ctx.fillStyle = `rgba(4, 8, 20, ${nightDarken.toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
  }

  // Subtle directional atmospheric solar glow over the sky near the sun's azimuth
  if (representativeSun && sunAlt > -8) {
    const sunProj = projectAzAlt(
      representativeSun.azimuth,
      Math.max(1, sunAlt * 0.45),
      basis,
      w,
      h,
    );
    if (sunProj.inFront) {
      const glowR = Math.max(w, h) * 0.58;
      const tint = blendRGB({ r: 120, g: 168, b: 235 }, { r: 245, g: 132, b: 62 }, goldenT);
      const alpha = clamp(0.1 + goldenT * 0.28, 0.06, 0.36);
      const g = ctx.createRadialGradient(sunProj.x, sunProj.y, 12, sunProj.x, sunProj.y, glowR);
      g.addColorStop(0, rgbCss(tint, alpha));
      g.addColorStop(0.45, rgbCss(tint, alpha * 0.28));
      g.addColorStop(1, rgbCss(tint, 0));
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  return { x: drawX, y: drawY, w: drawW, h: drawH };
}

/** Main render entry point */
export function renderAnalemma(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  options: RenderOptions,
): RenderResult {
  const {
    samples,
    denseCurve,
    camera,
    observerElevationM,
    turbidity,
    sunScale,
    glowIntensity,
    skyTheme,
    skyBackground = null,
    showCurve,
    showGrid,
    showLabels,
    showBelowHorizon,
    activeSampleIndex,
    photoBackdrop,
    playbackMode = 'static',
    animatedSun = null,
    locale = 'zh',
    watermarkText,
  } = options;
  const t = TRANSLATIONS[locale];

  ctx.save();
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);

  let viewX = 0;
  let viewY = 0;
  let viewW = canvasWidth;
  let viewH = canvasHeight;
  let photoRect: PhotoRect | null = null;

  if (photoBackdrop) {
    // Dark cinema letterbox backdrop
    ctx.fillStyle = '#07090e';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    photoRect = computePhotoRect(canvasWidth, canvasHeight, photoBackdrop.width, photoBackdrop.height);
    viewX = photoRect.x;
    viewY = photoRect.y;
    viewW = photoRect.w;
    viewH = photoRect.h;

    ctx.drawImage(photoBackdrop.source, viewX, viewY, viewW, viewH);
  }

  const basis = buildCameraBasis(camera, viewW, viewH);
  const selectedSample = samples.find((s) => s.isSelectedDate) ?? samples[0] ?? null;
  const isAnimated = playbackMode !== 'static' && animatedSun !== null;
  const skyRepSun = isAnimated ? animatedSun!.sun : (selectedSample?.sun ?? null);

  // Translate into viewport coordinate space (matches photoRect in photo mode, or full canvas in sky mode)
  ctx.save();
  ctx.translate(viewX, viewY);
  ctx.beginPath();
  ctx.rect(0, 0, viewW, viewH);
  ctx.clip();

  let scenicPlateRect: PhotoRect | null = null;
  if (!photoBackdrop) {
    if (skyBackground && skyTheme === 'photographic') {
      scenicPlateRect = drawScenicBackground(ctx, viewW, viewH, skyBackground, basis, camera, skyRepSun);
      if (showGrid) {
        drawSkyGrid(ctx, viewW, viewH, basis, camera, false);
      }
      // Draw subtle compass ticks along horizon without painting over the scenic landscape
      const horizonPts = computeHorizonPolyline(basis, viewW, viewH, camera.azimuth);
      if (horizonPts.length >= 2) {
        ctx.save();
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        const cardinals: Array<[number, string]> = [0, 90, 180, 270].map((az) => [
          az,
          t.cardinals[az] ?? String(az),
        ]);
        for (const [az, label] of cardinals) {
          const p = projectAzAlt(az, 0, basis, viewW, viewH);
          if (!p.inFront || p.x < 24 || p.x > viewW - 24 || p.y < 20 || p.y > viewH - 12) continue;
          ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
          ctx.shadowColor = 'rgba(0,0,0,0.85)';
          ctx.shadowBlur = 4;
          ctx.fillText(label, p.x, Math.min(viewH - 12, p.y + 18));
        }
        ctx.restore();
      }
    } else {
      drawSkyDome(ctx, viewW, viewH, basis, camera, skyRepSun, skyTheme);
      if (showGrid || skyTheme === 'astronomical') {
        drawSkyGrid(ctx, viewW, viewH, basis, camera, skyTheme === 'solar-filter');
      }
      drawHorizonAndGround(ctx, viewW, viewH, basis, camera, skyTheme, t.cardinals);
    }
  } else if (showGrid) {
    drawSkyGrid(ctx, viewW, viewH, basis, camera, false);
  }

  // Optional smooth figure-8 trajectory curve
  if (showCurve && denseCurve.length > 1) {
    ctx.save();
    ctx.beginPath();
    let started = false;
    let prevX = 0;
    let prevY = 0;
    const maxJump = Math.max(viewW, viewH) * 0.65;
    for (const pt of denseCurve) {
      if (!showBelowHorizon && pt.elevation < -0.5) {
        started = false;
        continue;
      }
      const proj = projectAzAlt(pt.azimuth, pt.elevation, basis, viewW, viewH);
      if (proj.inFront && proj.zCam > 0.12 && Number.isFinite(proj.x) && Number.isFinite(proj.y)) {
        if (!started || Math.hypot(proj.x - prevX, proj.y - prevY) > maxJump) {
          ctx.moveTo(proj.x, proj.y);
          started = true;
        } else {
          ctx.lineTo(proj.x, proj.y);
        }
        prevX = proj.x;
        prevY = proj.y;
      } else {
        started = false;
      }
    }
    ctx.strokeStyle = photoBackdrop
      ? 'rgba(255, 232, 195, 0.24)'
      : 'rgba(255, 224, 178, 0.24)';
    ctx.lineWidth = photoBackdrop ? 1.1 : 1.25;
    ctx.setLineDash([4, 5]);
    ctx.stroke();
    ctx.restore();
  }

  // Exposure anchor for photo mode: normalize against the real photo's sun luminance
  let anchorLuminance = 1.0;
  if (photoBackdrop && selectedSample) {
    const anchorApp = computeSolarAppearance(selectedSample.sun.elevation, {
      observerElevationM,
      turbidity,
      distanceAU: selectedSample.sun.distanceAU,
      apparentDiameterDeg: selectedSample.sun.apparentDiameterDeg,
    });
    anchorLuminance = Math.max(0.22, anchorApp.physicalLuminance);
  }

  // Precompute projected points + appearance
  interface PreparedSun {
    sample: AnalemmaSample;
    appearance: SolarAppearance;
    x: number;
    y: number;
    radius: number;
    occlusion: number;
  }

  const prepared: PreparedSun[] = [];
  let aboveHorizonCount = 0;
  let minCCT = Infinity;
  let maxCCT = -Infinity;
  let minBrightness = Infinity;
  let maxBrightness = -Infinity;

  for (const sample of samples) {
    const appearance = computeSolarAppearance(sample.sun.elevation, {
      observerElevationM,
      turbidity,
      distanceAU: sample.sun.distanceAU,
      apparentDiameterDeg: sample.sun.apparentDiameterDeg,
    });

    if (appearance.isAboveHorizon) {
      aboveHorizonCount++;
      minCCT = Math.min(minCCT, appearance.cctKelvin);
      maxCCT = Math.max(maxCCT, appearance.cctKelvin);
      minBrightness = Math.min(minBrightness, appearance.visualBrightness);
      maxBrightness = Math.max(maxBrightness, appearance.visualBrightness);
    }

    const proj = projectAzAlt(sample.sun.azimuth, sample.sun.elevation, basis, viewW, viewH);
    if (!proj.inFront || !proj.inFrame) continue;

    // Exact apparent angular radius projected to pixels * user sunScale
    const trueAngularRadiusRad = (sample.sun.apparentDiameterDeg * 0.5) * DEG2RAD;
    let radius = proj.pxPerRad * trueAngularRadiusRad * sunScale;

    // In photo mode, softly harmonize disc size with camera lens bloom if true size is tiny
    if (photoBackdrop && sunScale <= 1.05) {
      radius = Math.max(radius, 3.2);
    }

    let occlusion = 1.0;
    if (photoBackdrop && photoBackdrop.enableOcclusion && photoBackdrop.skyMask) {
      // Convert viewport coordinates back to original photo pixel space for mask sampling
      const photoX = (proj.x / viewW) * photoBackdrop.width;
      const photoY = (proj.y / viewH) * photoBackdrop.height;
      // 5-point kernel around disc for smooth partial occlusion behind skylines/mountains
      const off = Math.max(2, (radius / viewW) * photoBackdrop.width * 0.7);
      const s0 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX, photoY, photoBackdrop.width, photoBackdrop.height);
      const s1 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX - off, photoY, photoBackdrop.width, photoBackdrop.height);
      const s2 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX + off, photoY, photoBackdrop.width, photoBackdrop.height);
      const s3 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX, photoY - off, photoBackdrop.width, photoBackdrop.height);
      const s4 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX, photoY + off, photoBackdrop.width, photoBackdrop.height);
      occlusion = s0 * 0.4 + (s1 + s2 + s3 + s4) * 0.15;
    } else if (!photoBackdrop && skyBackground && skyBackground.skyMask && scenicPlateRect && sample.sun.elevation < 14) {
      // Only occlude low-elevation suns near the real horizon behind scenic mountain ridges / trees
      const imgW = skyBackground.image.naturalWidth || skyBackground.image.width;
      const imgH = skyBackground.image.naturalHeight || skyBackground.image.height;
      const plateX = ((proj.x - scenicPlateRect.x) / scenicPlateRect.w) * imgW;
      const plateY = ((proj.y - scenicPlateRect.y) / scenicPlateRect.h) * imgH;
      const maskVal = sampleSkyOcclusion(skyBackground.skyMask, plateX, plateY, imgW, imgH);
      const fade = clamp((14 - sample.sun.elevation) / 5, 0, 1);
      occlusion = lerp(1.0, maskVal, fade);
    }

    prepared.push({
      sample,
      appearance,
      x: proj.x,
      y: proj.y,
      radius,
      occlusion,
    });
  }

  // Sort back-to-front by brightness so blazing high-altitude suns layer naturally on top
  const drawOrder = [...prepared].sort(
    (a, b) => a.appearance.physicalLuminance - b.appearance.physicalLuminance,
  );

  // Draw below-horizon ghost markers first (if enabled)
  if (showBelowHorizon) {
    ctx.save();
    for (const item of drawOrder) {
      if (item.appearance.isAboveHorizon) continue;
      const isHighlighted = activeSampleIndex === item.sample.index;
      ctx.strokeStyle = isHighlighted
        ? 'rgba(251, 146, 60, 0.75)'
        : 'rgba(148, 163, 184, 0.34)';
      ctx.lineWidth = isHighlighted ? 1.6 : 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.arc(item.x, item.y, Math.max(3, item.radius * 0.78), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Draw above-horizon realistic suns (clipped to sky above horizon in Sky Simulation mode)
  ctx.save();
  let skyVisible = true;
  if (!photoBackdrop) {
    skyVisible = applyAboveHorizonClip(ctx, viewW, viewH, basis, camera);
  }

  const rollRad = camera.roll * DEG2RAD;
  const exposureGain = photoBackdrop
    ? clamp(Math.pow(1.0 / anchorLuminance, 0.35), 0.75, 1.35)
    : 1.0;

  if (skyVisible) {
    // Collect active suns to render via Two-Pass Photorealistic Optical Pipeline:
    // Pass 1: Lighten-stack all optical halos/rays onto offscreen glowLayer -> single 'screen' composite onto sky
    // Pass 2: Draw crisp Eddington limb-darkened solar photosphere discs directly on top
    const renderQueue: Array<{
      x: number;
      y: number;
      radius: number;
      appearance: SolarAppearance;
      params: SunDrawParams;
    }> = [];

    if (playbackMode === 'static' || !animatedSun) {
      for (const item of drawOrder) {
        if (!item.appearance.isAboveHorizon) continue;
        // In photo mode, preserve the real photographed sun on the capture date so we don't double-stamp it!
        if (photoBackdrop && photoBackdrop.preserveOriginalSun !== false && item.sample.isSelectedDate) {
          continue;
        }
        renderQueue.push({
          x: item.x,
          y: item.y,
          radius: item.radius,
          appearance: item.appearance,
          params: {
            glowIntensity,
            exposureGain,
            photoMode: Boolean(photoBackdrop),
            photoGlowTint: photoBackdrop?.detectedSun.sampledGlowColor,
            occlusion: item.occlusion,
            rollRad,
            isHighlighted: activeSampleIndex === item.sample.index,
          },
        });
      }
    } else {
      // Animated playback modes: 'single' or 'cumulative'
      if (playbackMode === 'cumulative') {
        const curDay = animatedSun.yearProgress * 365;
        for (const item of drawOrder) {
          if (!item.appearance.isAboveHorizon) continue;
          if (photoBackdrop && photoBackdrop.preserveOriginalSun !== false && item.sample.isSelectedDate) {
            continue;
          }
          if (item.sample.dayOfYear > curDay) continue;
          renderQueue.push({
            x: item.x,
            y: item.y,
            radius: item.radius,
            appearance: item.appearance,
            params: {
              glowIntensity: glowIntensity * 0.85,
              exposureGain,
              photoMode: Boolean(photoBackdrop),
              photoGlowTint: photoBackdrop?.detectedSun.sampledGlowColor,
              occlusion: item.occlusion * 0.88,
              rollRad,
              isHighlighted: activeSampleIndex === item.sample.index,
            },
          });
        }
      }

      // Draw soft glowing motion trail behind the moving sun
      if (animatedSun.trail && animatedSun.trail.length > 1) {
        const maxJump = Math.max(viewW, viewH) * 0.5;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (let i = 1; i < animatedSun.trail.length; i++) {
          const prev = animatedSun.trail[i - 1];
          const cur = animatedSun.trail[i];
          if (prev.elevation < -0.5 && cur.elevation < -0.5) continue;
          const p0 = projectAzAlt(prev.azimuth, prev.elevation, basis, viewW, viewH);
          const p1 = projectAzAlt(cur.azimuth, cur.elevation, basis, viewW, viewH);
          if (!p0.inFront || !p1.inFront || p0.zCam <= 0.12 || p1.zCam <= 0.12) continue;
          if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > maxJump) continue;
          const frac = i / animatedSun.trail.length;
          const tApp = computeSolarAppearance(cur.elevation, {
            observerElevationM,
            turbidity,
            distanceAU: cur.distanceAU,
            apparentDiameterDeg: cur.apparentDiameterDeg,
          });
          ctx.strokeStyle = rgbCss(tApp.glowColor, frac * frac * 0.62);
          ctx.lineWidth = 1.4 + frac * 3.4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Queue the active moving predicted sun
      const animApp = computeSolarAppearance(animatedSun.sun.elevation, {
        observerElevationM,
        turbidity,
        distanceAU: animatedSun.sun.distanceAU,
        apparentDiameterDeg: animatedSun.sun.apparentDiameterDeg,
      });
      const animProj = projectAzAlt(
        animatedSun.sun.azimuth,
        animatedSun.sun.elevation,
        basis,
        viewW,
        viewH,
      );
      if (animProj.inFront && animProj.inFrame && animApp.isAboveHorizon) {
        const trueR = (animatedSun.sun.apparentDiameterDeg * 0.5) * DEG2RAD;
        let animRadius = animProj.pxPerRad * trueR * sunScale * 1.15;
        if (photoBackdrop && sunScale <= 1.05) {
          animRadius = Math.max(animRadius, 3.8);
        }

        let animOcclusion = 1.0;
        if (photoBackdrop && photoBackdrop.enableOcclusion && photoBackdrop.skyMask) {
          const photoX = (animProj.x / viewW) * photoBackdrop.width;
          const photoY = (animProj.y / viewH) * photoBackdrop.height;
          const off = Math.max(2, (animRadius / viewW) * photoBackdrop.width * 0.7);
          const s0 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX, photoY, photoBackdrop.width, photoBackdrop.height);
          const s1 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX - off, photoY, photoBackdrop.width, photoBackdrop.height);
          const s2 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX + off, photoY, photoBackdrop.width, photoBackdrop.height);
          const s3 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX, photoY - off, photoBackdrop.width, photoBackdrop.height);
          const s4 = sampleSkyOcclusion(photoBackdrop.skyMask, photoX, photoY + off, photoBackdrop.width, photoBackdrop.height);
          animOcclusion = s0 * 0.4 + (s1 + s2 + s3 + s4) * 0.15;
        } else if (!photoBackdrop && skyBackground && skyBackground.skyMask && scenicPlateRect && animatedSun.sun.elevation < 14) {
          const imgW = skyBackground.image.naturalWidth || skyBackground.image.width;
          const imgH = skyBackground.image.naturalHeight || skyBackground.image.height;
          const plateX = ((animProj.x - scenicPlateRect.x) / scenicPlateRect.w) * imgW;
          const plateY = ((animProj.y - scenicPlateRect.y) / scenicPlateRect.h) * imgH;
          const maskVal = sampleSkyOcclusion(skyBackground.skyMask, plateX, plateY, imgW, imgH);
          const fade = clamp((14 - animatedSun.sun.elevation) / 5, 0, 1);
          animOcclusion = lerp(1.0, maskVal, fade);
        }

        renderQueue.push({
          x: animProj.x,
          y: animProj.y,
          radius: animRadius,
          appearance: animApp,
          params: {
            glowIntensity: glowIntensity * 1.12,
            exposureGain,
            photoMode: Boolean(photoBackdrop),
            photoGlowTint: photoBackdrop?.detectedSun.sampledGlowColor,
            occlusion: animOcclusion,
            rollRad,
            isHighlighted: true,
          },
        });
      }
    }

    if (renderQueue.length > 0) {
      // Pass 1: Lighten-stack all solar halos & hairline rays onto black offscreen layer
      const glowCanvas = getGlowLayerCanvas(viewW, viewH);
      const gctx = glowCanvas.getContext('2d')!;
      gctx.globalCompositeOperation = 'source-over';
      gctx.fillStyle = '#000000';
      gctx.fillRect(0, 0, glowCanvas.width, glowCanvas.height);

      for (const s of renderQueue) {
        drawSunGlowPass(gctx, s.x, s.y, s.radius, s.appearance, s.params);
      }

      // Composite combined non-accumulating glow layer onto sky/photo once with 'screen'
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(glowCanvas, 0, 0, viewW, viewH);
      ctx.restore();

      // Pass 2: Draw crisp spherical photosphere orbs on top
      for (const s of renderQueue) {
        drawSunDiscPass(ctx, s.x, s.y, s.radius, s.appearance, s.params);
      }
    }
  }
  ctx.restore();

  // Draw floating date tag next to moving sun during playback (even if below horizon as ghost marker)
  if (isAnimated && animatedSun) {
    const animApp = computeSolarAppearance(animatedSun.sun.elevation, {
      observerElevationM,
      turbidity,
      distanceAU: animatedSun.sun.distanceAU,
      apparentDiameterDeg: animatedSun.sun.apparentDiameterDeg,
    });
    const animProj = projectAzAlt(
      animatedSun.sun.azimuth,
      animatedSun.sun.elevation,
      basis,
      viewW,
      viewH,
    );
    if (animProj.inFront && animProj.inFrame) {
      ctx.save();
      if (!animApp.isAboveHorizon) {
        // Subtle dashed ghost ring below horizon so user never loses track of winter sun
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.72)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(animProj.x, animProj.y, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const tag = animApp.isAboveHorizon
        ? `${animatedSun.localDateLabel} · ${animApp.cctKelvin}K`
        : `${animatedSun.localDateLabel} · ${t.belowHorizonShort}`;
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(tag).width;
      const lx = clamp(animProj.x + 16, 10, viewW - tw - 18);
      const ly = clamp(animProj.y - 12, 22, viewH - 12);
      ctx.fillStyle = 'rgba(8, 12, 22, 0.8)';
      ctx.beginPath();
      ctx.roundRect(lx - 6, ly - 12, tw + 12, 18, 5);
      ctx.fill();
      ctx.strokeStyle = rgbCss(animApp.discColor, 0.65);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(tag, lx, ly);
      ctx.restore();
    }
  }

  // Draw subtle indicator ring on selected date & active hovered sample, plus seasonal labels
  for (const item of prepared) {
    const isHovered = activeSampleIndex === item.sample.index;
    const isSelected = item.sample.isSelectedDate;

    if (isHovered || (isSelected && showLabels)) {
      ctx.save();
      const ringR = Math.max(item.radius * 1.48 + 4, 11);
      ctx.strokeStyle = isHovered
        ? 'rgba(255, 255, 255, 0.92)'
        : 'rgba(125, 211, 252, 0.82)';
      ctx.lineWidth = isHovered ? 1.8 : 1.4;
      if (!isHovered) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(item.x, item.y, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (showLabels && item.sample.seasonKey && (item.appearance.isAboveHorizon || showBelowHorizon)) {
      ctx.save();
      const label = `${t.seasons[item.sample.seasonKey]} ${item.sample.localDateLabel}`;
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const tw = ctx.measureText(label).width;
      const offsetX = item.x + item.radius + 10 + tw > viewW - 8 ? -(item.radius + 10 + tw) : item.radius + 10;
      const lx = item.x + offsetX;
      const ly = item.y + 4;

      ctx.fillStyle = 'rgba(7, 10, 18, 0.68)';
      ctx.beginPath();
      ctx.roundRect(lx - 5, ly - 11, tw + 10, 16, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      ctx.fillStyle = 'rgba(241, 245, 249, 0.92)';
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
  }

  // In photo mode, draw draggable sun anchor crosshair (hidden on export)
  if (photoBackdrop && !photoBackdrop.hideReticle) {
    const sx = (photoBackdrop.detectedSun.x / photoBackdrop.width) * viewW;
    const sy = (photoBackdrop.detectedSun.y / photoBackdrop.height) * viewH;
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
    ctx.lineWidth = 1.5;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 4;

    ctx.beginPath();
    ctx.arc(sx, sy, 14, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(sx - 22, sy);
    ctx.lineTo(sx - 8, sy);
    ctx.moveTo(sx + 8, sy);
    ctx.lineTo(sx + 22, sy);
    ctx.moveTo(sx, sy - 22);
    ctx.lineTo(sx, sy - 8);
    ctx.moveTo(sx, sy + 8);
    ctx.lineTo(sx, sy + 22);
    ctx.stroke();

    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const tag = t.reticleLabel;
    const tw = ctx.measureText(tag).width;
    const tx = clamp(sx - tw * 0.5, 8, viewW - tw - 12);
    const ty = sy + 32 > viewH - 12 ? sy - 22 : sy + 30;
    ctx.fillStyle = 'rgba(8, 15, 28, 0.78)';
    ctx.beginPath();
    ctx.roundRect(tx - 6, ty - 12, tw + 12, 18, 5);
    ctx.fill();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(tag, tx, ty);
    ctx.restore();
  }

  ctx.restore(); // end viewport transform

  // Export watermark if requested
  if (watermarkText) {
    ctx.save();
    ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, sans-serif';
    const tw = ctx.measureText(watermarkText).width;
    const padX = 14;
    const boxW = tw + padX * 2;
    const bx = canvasWidth - boxW - 18;
    const by = canvasHeight - 40;
    ctx.fillStyle = 'rgba(6, 9, 16, 0.72)';
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, 26, 6);
    ctx.fill();
    ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
    ctx.fillText(watermarkText, bx + padX, by + 17);
    ctx.restore();
  }

  ctx.restore();

  // Convert hit coordinates back to full canvas coordinates
  const hits: RenderedSunHit[] = prepared.map((p) => ({
    sample: p.sample,
    appearance: p.appearance,
    x: p.x + viewX,
    y: p.y + viewY,
    radius: p.radius,
    occlusion: p.occlusion,
  }));

  return {
    hits,
    photoRect,
    aboveHorizonCount,
    minCCT: Number.isFinite(minCCT) ? minCCT : 0,
    maxCCT: Number.isFinite(maxCCT) ? maxCCT : 0,
    minBrightness: Number.isFinite(minBrightness) ? minBrightness : 0,
    maxBrightness: Number.isFinite(maxBrightness) ? maxBrightness : 0,
  };
}
