/**
 * Automatic Sun Detection & Smart Sky/Foreground Occlusion Masking for Uploaded Photos
 */

import type { RGB } from '../astronomy/atmosphere';

export interface DetectedSun {
  /** Sun center X in full photo pixel coordinates */
  x: number;
  /** Sun center Y in full photo pixel coordinates */
  y: number;
  /** Confidence score (0..1) */
  confidence: number;
  /** Estimated apparent sun core + inner bloom radius in photo pixels */
  coreRadiusPx: number;
  /** Estimated atmospheric glow radius in photo pixels */
  haloRadiusPx: number;
  /** Average color just outside the blown-out solar core (captures photo WB & haze) */
  sampledGlowColor: RGB;
  /** Average sky luminance around the sun (0..1) */
  ambientSkyLuminance: number;
}

export interface SkyOcclusionMask {
  width: number;
  height: number;
  /** Per-pixel sky visibility weight: 1.0 = open sky, 0.0 = foreground obstacle (buildings/mountains/trees) */
  data: Float32Array;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sampleRingMean(
  luma: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
): number {
  let sum = 0;
  let count = 0;
  const x0 = Math.max(0, Math.floor(cx - rOuter));
  const x1 = Math.min(w - 1, Math.ceil(cx + rOuter));
  const y0 = Math.max(0, Math.floor(cy - rOuter));
  const y1 = Math.min(h - 1, Math.ceil(cy + rOuter));
  const rInSq = rInner * rInner;
  const rOutSq = rOuter * rOuter;

  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rInSq && d2 <= rOutSq) {
        sum += luma[row + x];
        count++;
      }
    }
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Automatically locate the Sun in an uploaded photo using luminance peak clustering,
 * compactness analysis, and concentric radial aureole falloff scoring.
 */
export function detectSunInImage(
  source: HTMLImageElement | HTMLCanvasElement,
  fullWidth: number,
  fullHeight: number,
): DetectedSun {
  const maxDim = 480;
  const scale = Math.min(1, maxDim / Math.max(fullWidth, fullHeight));
  const w = Math.max(32, Math.round(fullWidth * scale));
  const h = Math.max(32, Math.round(fullHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h).data;

  const n = w * h;
  const luma = new Float32Array(n);
  const hist = new Uint32Array(256);

  for (let i = 0; i < n; i++) {
    const r = imgData[i * 4];
    const g = imgData[i * 4 + 1];
    const b = imgData[i * 4 + 2];
    // Solar brightness emphasizes peak channel + perceptual luminance
    const l = 0.25 * Math.max(r, g, b) + 0.75 * (0.2126 * r + 0.7152 * g + 0.0722 * b);
    luma[i] = l;
    hist[Math.min(255, l | 0)]++;
  }

  // Find adaptive 99.4th percentile threshold
  let acc = 0;
  const target = Math.floor(n * 0.994);
  let p994 = 240;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) {
      p994 = v;
      break;
    }
  }
  const threshold = Math.max(190, Math.min(251, p994));

  // Connected-component labeling for bright blobs
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);

  interface Blob {
    cx: number;
    cy: number;
    area: number;
    maxLuma: number;
    meanLuma: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    score: number;
  }

  const blobs: Blob[] = [];

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (visited[idx] || luma[idx] < threshold) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = idx;
      visited[idx] = 1;

      let area = 0;
      let sumW = 0;
      let sumX = 0;
      let sumY = 0;
      let sumL = 0;
      let maxL = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur / w) | 0;
        const lv = luma[cur];
        const weight = Math.pow(Math.max(1, lv - threshold + 8), 3);

        area++;
        sumW += weight;
        sumX += cx * weight;
        sumY += cy * weight;
        sumL += lv;
        if (lv > maxL) maxL = lv;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        // 4-connected neighbors
        if (cx > 0 && !visited[cur - 1] && luma[cur - 1] >= threshold) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx + 1 < w && !visited[cur + 1] && luma[cur + 1] >= threshold) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > 0 && !visited[cur - w] && luma[cur - w] >= threshold) {
          visited[cur - w] = 1;
          queue[tail++] = cur - w;
        }
        if (cy + 1 < h && !visited[cur + w] && luma[cur + w] >= threshold) {
          visited[cur + w] = 1;
          queue[tail++] = cur + w;
        }
      }

      if (area < 3) continue;
      // Ignore massive flat overexposed sky strips (> 16% of image)
      if (area > n * 0.16) continue;

      const cx = sumX / sumW;
      const cy = sumY / sumW;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const radius = Math.max(2.5, Math.sqrt(area / Math.PI));

      // Circularity / compactness (sun disc + bloom is compact, not a wide cloud strip)
      const aspect = Math.min(bw, bh) / Math.max(bw, bh);
      const fill = area / (bw * bh);
      const compactness = Math.pow(aspect, 0.7) * Math.min(1, fill * 1.25);

      // Radial aureole falloff: real sun has smooth bright glow tapering outward
      const ring1 = sampleRingMean(luma, w, h, cx, cy, radius * 1.15, radius * 2.2);
      const ring2 = sampleRingMean(luma, w, h, cx, cy, radius * 2.4, radius * 4.5);
      const ring3 = sampleRingMean(luma, w, h, cx, cy, radius * 4.8, radius * 8.0);
      const haloGradient = Math.max(0, ring1 - ring3) / 255;
      const smoothFalloff = ring1 >= ring2 * 0.96 && ring2 >= ring3 * 0.94 ? 1.25 : 0.8;

      // 4-quadrant halo symmetry check: real sun in open sky has isotropic aureole;
      // water glitter / horizon reflections are bright on top and dark ocean/land below!
      const qDist = Math.max(radius * 2.2, 10);
      const sampleAt = (sx: number, sy: number) => {
        const ix = clamp(Math.round(sx), 0, w - 1);
        const iy = clamp(Math.round(sy), 0, h - 1);
        return luma[iy * w + ix];
      };
      const qTop = sampleAt(cx, cy - qDist);
      const qBot = sampleAt(cx, cy + qDist);
      const qLeft = sampleAt(cx - qDist, cy);
      const qRight = sampleAt(cx + qDist, cy);
      const qMin = Math.min(qTop, qBot, qLeft, qRight);
      const qMax = Math.max(qTop, qBot, qLeft, qRight, 1);
      const symmetry = clamp(qMin / qMax, 0.15, 1.0);
      // Real sun sits in luminous sky (ring3 is not pitch-black ocean/rock)
      const skyAmbientBonus = clamp(ring3 / 150, 0.45, 1.25);

      // Sky vertical prior: real sun is strongly preferred in upper sky over lower water/ground glints
      const yFrac = cy / h;
      const skyPrior = yFrac < 0.55 ? 1.15 : yFrac < 0.72 ? 0.65 : 0.25;

      // Size sweet spot (avoid 3px noise and huge cloud sheets)
      const sizeScore = clamp(Math.log10(area + 1) / 2.2, 0.25, 1.35);

      const brightnessScore = Math.pow(maxL / 255, 2) * (sumL / area / 255);
      const score =
        brightnessScore *
        (0.4 + 0.6 * compactness) *
        (0.55 + 0.9 * haloGradient) *
        (0.4 + 0.6 * symmetry) *
        skyAmbientBonus *
        smoothFalloff *
        skyPrior *
        sizeScore;

      blobs.push({
        cx,
        cy,
        area,
        maxLuma: maxL,
        meanLuma: sumL / area,
        minX,
        maxX,
        minY,
        maxY,
        score,
      });
    }
  }

  // Water/ground reflection suppression: if a bright blob lies roughly vertically below
  // another bright sky blob, the lower one is almost certainly a surface reflection of the sun!
  for (let i = 0; i < blobs.length; i++) {
    const lower = blobs[i];
    for (let j = 0; j < blobs.length; j++) {
      if (i === j) continue;
      const upper = blobs[j];
      const dx = Math.abs(lower.cx - upper.cx);
      const dy = lower.cy - upper.cy;
      if (dy > h * 0.08 && dx < w * 0.16 && upper.maxLuma >= 235 && upper.area >= 12) {
        lower.score *= 0.14;
        break;
      }
    }
  }

  blobs.sort((a, b) => b.score - a.score);
  const best = blobs[0];

  if (!best) {
    // Fallback: locate single brightest pixel in upper 75% of image
    let bestIdx = 0;
    let bestVal = -1;
    const limitY = Math.floor(h * 0.75);
    for (let y = 0; y < limitY; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (luma[idx] > bestVal) {
          bestVal = luma[idx];
          bestIdx = idx;
        }
      }
    }
    const bx = bestIdx % w;
    const by = (bestIdx / w) | 0;
    return {
      x: bx / scale,
      y: by / scale,
      confidence: 0.25,
      coreRadiusPx: Math.max(8, fullWidth * 0.012),
      haloRadiusPx: Math.max(36, fullWidth * 0.06),
      sampledGlowColor: { r: 255, g: 224, b: 175 },
      ambientSkyLuminance: 0.4,
    };
  }

  const coreRadiusSmall = Math.max(3, Math.sqrt(best.area / Math.PI));
  const sampled = sampleSunProfileAt(imgData, luma, w, h, best.cx, best.cy, coreRadiusSmall);
  const confidence = clamp(best.score * 1.45, 0.35, 0.99);

  return {
    x: best.cx / scale,
    y: best.cy / scale,
    confidence,
    coreRadiusPx: coreRadiusSmall / scale,
    haloRadiusPx: (coreRadiusSmall * 4.2) / scale,
    sampledGlowColor: sampled.glowColor,
    ambientSkyLuminance: sampled.ambientSkyLuminance,
  };
}

/** Re-sample photo sun profile at a user-adjusted (pixelX, pixelY) */
export function samplePhotoSunAt(
  source: HTMLImageElement | HTMLCanvasElement,
  fullWidth: number,
  fullHeight: number,
  pixelX: number,
  pixelY: number,
): DetectedSun {
  const maxDim = 480;
  const scale = Math.min(1, maxDim / Math.max(fullWidth, fullHeight));
  const w = Math.max(32, Math.round(fullWidth * scale));
  const h = Math.max(32, Math.round(fullHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    luma[i] = 0.2126 * imgData[i * 4] + 0.7152 * imgData[i * 4 + 1] + 0.0722 * imgData[i * 4 + 2];
  }

  const cx = clamp(pixelX * scale, 0, w - 1);
  const cy = clamp(pixelY * scale, 0, h - 1);
  const estR = Math.max(4, w * 0.015);
  const sampled = sampleSunProfileAt(imgData, luma, w, h, cx, cy, estR);

  return {
    x: pixelX,
    y: pixelY,
    confidence: 1.0,
    coreRadiusPx: estR / scale,
    haloRadiusPx: (estR * 4.2) / scale,
    sampledGlowColor: sampled.glowColor,
    ambientSkyLuminance: sampled.ambientSkyLuminance,
  };
}

function sampleSunProfileAt(
  imgData: Uint8ClampedArray,
  luma: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  coreR: number,
): { glowColor: RGB; ambientSkyLuminance: number } {
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let cnt = 0;

  const r1 = coreR * 1.25;
  const r2 = Math.max(coreR * 2.8, coreR + 6);
  const x0 = Math.max(0, Math.floor(cx - r2));
  const x1 = Math.min(w - 1, Math.ceil(cx + r2));
  const y0 = Math.max(0, Math.floor(cy - r2));
  const y1 = Math.min(h - 1, Math.ceil(cy + r2));

  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d = Math.hypot(dx, dy);
      if (d >= r1 && d <= r2) {
        const p = (y * w + x) * 4;
        rSum += imgData[p];
        gSum += imgData[p + 1];
        bSum += imgData[p + 2];
        cnt++;
      }
    }
  }

  const glowColor: RGB =
    cnt > 0
      ? {
          r: Math.round(rSum / cnt),
          g: Math.round(gSum / cnt),
          b: Math.round(bSum / cnt),
        }
      : { r: 255, g: 220, b: 170 };

  const skyMean = sampleRingMean(luma, w, h, cx, cy, coreR * 4, coreR * 9);
  return {
    glowColor,
    ambientSkyLuminance: clamp(skyMean / 255, 0.05, 0.95),
  };
}

/**
 * Build a column-wise skyline horizon mask specifically for scenic landscape background plates
 * (snow mountains, mountain ridges, forest treelines).
 *
 * Guarantees the upper 52% of the sky is ALWAYS 1.0 (never occludes high summer suns even
 * against very dark indigo zenith skies), while accurately masking both bright snow peaks
 * and dark forest/mountain silhouettes in the lower half of the plate.
 */
export function buildScenicHorizonMask(
  source: HTMLImageElement | HTMLCanvasElement,
  fullWidth: number,
  fullHeight: number,
  horizonFrac = 0.72,
): SkyOcclusionMask {
  const maxDim = 240;
  const scale = Math.min(1, maxDim / Math.max(fullWidth, fullHeight));
  const w = Math.max(32, Math.round(fullWidth * scale));
  const h = Math.max(32, Math.round(fullHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const ySkyTop = Math.floor(h * 0.42);
  const ySkyBot = Math.floor(h * 0.52);
  const yScanStart = Math.floor(h * 0.52);
  const defaultRidgeY = Math.floor(h * clamp(horizonFrac, 0.58, 0.85));

  const ridgeY = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    // Sample reference clear sky right above the scan zone in this column
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let y = ySkyTop; y < ySkyBot; y++) {
      const p = (y * w + x) * 4;
      sr += data[p];
      sg += data[p + 1];
      sb += data[p + 2];
      cnt++;
    }
    sr /= Math.max(1, cnt);
    sg /= Math.max(1, cnt);
    sb /= Math.max(1, cnt);

    let foundY = defaultRidgeY;
    for (let y = yScanStart; y < h - 2; y++) {
      const p = (y * w + x) * 4;
      const pPrev = ((y - 2) * w + x) * 4;
      const pNext = ((y + 2) * w + x) * 4;

      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      // Vertical edge strength (detects both bright snow peaks and dark forest/mountain ridges)
      const vGrad =
        Math.abs(data[pNext] - data[pPrev]) +
        Math.abs(data[pNext + 1] - data[pPrev + 1]) +
        Math.abs(data[pNext + 2] - data[pPrev + 2]);

      // Color departure from clear twilight sky (blue-dominance drops sharply on rock/snow/trees)
      const skyHue = sb - sr;
      const curHue = b - r;
      const colorDist = Math.abs(r - sr) + Math.abs(g - sg) + Math.abs(b - sb);

      if (vGrad > 46 || (colorDist > 68 && skyHue - curHue > 18)) {
        foundY = y;
        break;
      }
    }
    ridgeY[x] = foundY;
  }

  // Horizontal 5-tap median-like smoothing to remove single-column glitches
  const smoothRidge = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const vals: number[] = [];
    for (let dx = -2; dx <= 2; dx++) {
      vals.push(ridgeY[clamp(x + dx, 0, w - 1)]);
    }
    vals.sort((a, b) => a - b);
    smoothRidge[x] = vals[2];
  }

  const n = w * h;
  let mask = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      // Soft 2-pixel transition right along the detected mountain/treeline ridge
      const diff = smoothRidge[x] - y;
      mask[row + x] = clamp(diff * 0.5 + 0.5, 0, 1);
    }
  }

  // 1 pass of 3x3 blur for smooth optical edge feathering
  const blurred = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const row = ny * w;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          s += mask[row + nx];
          c++;
        }
      }
      blurred[y * w + x] = s / c;
    }
  }

  return { width: w, height: h, data: blurred };
}

/**
 * Build a fast soft sky/foreground occlusion mask for uploaded photos so analemma suns
 * dipping behind dark buildings, mountains, or tree silhouettes are naturally occluded,
 * while NEVER erasing dark twilight/blue-hour upper skies.
 */
export function buildSkyOcclusionMask(
  source: HTMLImageElement | HTMLCanvasElement,
  fullWidth: number,
  fullHeight: number,
  sunX: number,
  sunY: number,
): SkyOcclusionMask {
  const maxDim = 220;
  const scale = Math.min(1, maxDim / Math.max(fullWidth, fullHeight));
  const w = Math.max(32, Math.round(fullWidth * scale));
  const h = Math.max(32, Math.round(fullHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const n = w * h;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    luma[i] = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
  }

  // Estimate sky brightness from top band AND the bright sky band directly around the sun
  let topLumaSum = 0;
  let topCnt = 0;
  const topRows = Math.max(3, Math.floor(h * 0.08));
  for (let y = 0; y < topRows; y++) {
    for (let x = 0; x < w; x++) {
      topLumaSum += luma[y * w + x];
      topCnt++;
    }
  }
  const topSkyLuma = topCnt > 0 ? topLumaSum / topCnt : 120;
  const sx = clamp(Math.round(sunX * scale), 0, w - 1);
  const sy = clamp(Math.round(sunY * scale), 0, h - 1);
  const sunSkyMean = sampleRingMean(luma, w, h, sx, sy, w * 0.06, w * 0.14);
  const refSkyLuma = Math.max(topSkyLuma, sunSkyMean * 0.88);
  // Foreground cutoff adapts to topSkyLuma so dark twilight zenith skies are NEVER masked out
  const darkCutoff = Math.max(18, Math.min(topSkyLuma * 0.72, refSkyLuma * 0.54));

  // Region-growing flood fill from top border and sun position through continuous open sky
  const isSky = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const pushSeed = (idx: number) => {
    if (!isSky[idx]) {
      isSky[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    // Always seed top sky row unless pitch black
    if (luma[x] >= 8) {
      pushSeed(x);
    }
  }

  pushSeed(sy * w + sx);

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % w;
    const y = (cur / w) | 0;
    const curR = data[cur * 4];
    const curG = data[cur * 4 + 1];
    const curB = data[cur * 4 + 2];
    const curL = luma[cur];

    const neighbors: Array<[number, boolean]> = [
      [x > 0 ? cur - 1 : -1, false],
      [x + 1 < w ? cur + 1 : -1, false],
      [y > 0 ? cur - w : -1, false],
      [y + 1 < h ? cur + w : -1, true],
    ];

    for (let k = 0; k < 4; k++) {
      const [nb, isDown] = neighbors[k];
      if (nb < 0 || isSky[nb]) continue;
      const nbL = luma[nb];
      const nbY = (nb / w) | 0;

      const dr = Math.abs(data[nb * 4] - curR);
      const dg = Math.abs(data[nb * 4 + 1] - curG);
      const db = Math.abs(data[nb * 4 + 2] - curB);
      const edgeDiff = (dr + dg + db) / 3;

      // In upper twilight sky, smooth gradients are ALWAYS open sky even if dark indigo
      const isSmoothUpperSky = nbY < h * 0.42 && edgeDiff < 14 && Math.abs(nbL - curL) < 10;
      if (!isSmoothUpperSky) {
        // Stop at dark foreground silhouettes (mountains, trees, buildings)
        if (nbL < darkCutoff && nbY >= h * 0.28) continue;
        // Stop downward leak across bright-sky-to-dark-ridge or horizon-to-water boundaries
        if (isDown && curL - nbL > 18 && nbL < refSkyLuma * 0.76) continue;
      }

      if (edgeDiff < 36 || (nbL > refSkyLuma * 0.8 && Math.abs(nbL - curL) < 48)) {
        isSky[nb] = 1;
        queue[tail++] = nb;
      }
    }
  }

  // Convert to soft float mask with 2 passes of 3x3 box blur for smooth edge blending
  let mask = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mask[i] = isSky[i] ? 1.0 : 0.0;
  }

  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          const row = ny * w;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            s += mask[row + nx];
            c++;
          }
        }
        next[y * w + x] = s / c;
      }
    }
    mask = next;
  }

  return { width: w, height: h, data: mask };
}

/** Bilinear sample of the sky occlusion mask at full-resolution photo coordinates */
export function sampleSkyOcclusion(
  mask: SkyOcclusionMask | null,
  x: number,
  y: number,
  fullWidth: number,
  fullHeight: number,
): number {
  if (!mask) return 1.0;
  const u = clamp((x / fullWidth) * (mask.width - 1), 0, mask.width - 1);
  const v = clamp((y / fullHeight) * (mask.height - 1), 0, mask.height - 1);
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const x1 = Math.min(mask.width - 1, x0 + 1);
  const y1 = Math.min(mask.height - 1, y0 + 1);
  const fx = u - x0;
  const fy = v - y0;

  const v00 = mask.data[y0 * mask.width + x0];
  const v10 = mask.data[y0 * mask.width + x1];
  const v01 = mask.data[y1 * mask.width + x0];
  const v11 = mask.data[y1 * mask.width + x1];

  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}
