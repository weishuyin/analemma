/**
 * Pinhole DSLR Camera Projection & Single-Photo Pose Solver
 *
 * World coordinate system (right-handed ENU):
 *   +X = East, +Y = North, +Z = Up (Zenith)
 *
 * Camera looks along forward vector f(camAz, camAlt),
 * with right vector r, up vector u, rotated by camera roll (deg, clockwise).
 * Focal length uses exact 35mm full-frame diagonal equivalence (sqrt(36^2 + 24^2) = 43.2666mm).
 */

import type { AnalemmaSample } from './spa';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const FULL_FRAME_DIAGONAL_MM = Math.hypot(36, 24); // 43.266615 mm

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraParams {
  /** Camera viewing azimuth in degrees, clockwise from North (0..360) */
  azimuth: number;
  /** Camera viewing elevation/pitch in degrees (-89..89, 0 = horizon) */
  elevation: number;
  /** Camera roll in degrees (-180..180, 0 = level horizon) */
  roll: number;
  /** 35mm full-frame equivalent focal length in mm (e.g., 14, 24, 35, 50) */
  focalLength35mm: number;
}

export interface CameraBasis {
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  focalPx: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  /** Depth along optical axis (cos of off-axis angle) */
  zCam: number;
  inFront: boolean;
  inFrame: boolean;
  /** Apparent projected radius in pixels for a given angular radius in radians */
  pxPerRad: number;
}

function mod360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function azAltToWorld(azimuthDeg: number, elevationDeg: number): Vec3 {
  const az = azimuthDeg * DEG2RAD;
  const alt = elevationDeg * DEG2RAD;
  const cosAlt = Math.cos(alt);
  return {
    x: cosAlt * Math.sin(az), // East
    y: cosAlt * Math.cos(az), // North
    z: Math.sin(alt), // Up
  };
}

export function worldToAzAlt(v: Vec3): { azimuth: number; elevation: number } {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  const nx = v.x / len;
  const ny = v.y / len;
  const nz = Math.max(-1, Math.min(1, v.z / len));
  return {
    azimuth: mod360(Math.atan2(nx, ny) * RAD2DEG),
    elevation: Math.asin(nz) * RAD2DEG,
  };
}

/** Compute focal length in pixels for a canvas of (width x height) */
export function focalLength35mmToPixels(focalLength35mm: number, width: number, height: number): number {
  const diagPx = Math.hypot(width, height);
  return (focalLength35mm / FULL_FRAME_DIAGONAL_MM) * diagPx;
}

/** Build orthonormal camera basis vectors in ENU world coordinates */
export function buildCameraBasis(cam: CameraParams, width: number, height: number): CameraBasis {
  const az = cam.azimuth * DEG2RAD;
  const alt = Math.max(-89.5, Math.min(89.5, cam.elevation)) * DEG2RAD;
  const roll = cam.roll * DEG2RAD;

  const sinAz = Math.sin(az);
  const cosAz = Math.cos(az);
  const sinAlt = Math.sin(alt);
  const cosAlt = Math.cos(alt);

  const forward: Vec3 = {
    x: cosAlt * sinAz,
    y: cosAlt * cosAz,
    z: sinAlt,
  };

  // Unrolled right (horizontal, perpendicular to forward)
  const r0: Vec3 = { x: cosAz, y: -sinAz, z: 0 };
  // Unrolled up = r0 x forward
  const u0: Vec3 = {
    x: -sinAlt * sinAz,
    y: -sinAlt * cosAz,
    z: cosAlt,
  };

  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);

  // Rotate right & up clockwise around forward by roll
  const right: Vec3 = {
    x: r0.x * cosR - u0.x * sinR,
    y: r0.y * cosR - u0.y * sinR,
    z: r0.z * cosR - u0.z * sinR,
  };
  const up: Vec3 = {
    x: r0.x * sinR + u0.x * cosR,
    y: r0.y * sinR + u0.y * cosR,
    z: r0.z * sinR + u0.z * cosR,
  };

  return {
    forward,
    right,
    up,
    focalPx: focalLength35mmToPixels(cam.focalLength35mm, width, height),
  };
}

/** Project a world direction onto canvas pixels */
export function projectDirection(
  dir: Vec3,
  basis: CameraBasis,
  width: number,
  height: number,
): ProjectedPoint {
  const zCam = dot(dir, basis.forward);
  if (zCam <= 0.04) {
    return { x: NaN, y: NaN, zCam, inFront: false, inFrame: false, pxPerRad: 0 };
  }
  const xCam = dot(dir, basis.right);
  const yCam = dot(dir, basis.up);

  const x = width * 0.5 + (basis.focalPx * xCam) / zCam;
  const y = height * 0.5 - (basis.focalPx * yCam) / zCam;
  const margin = 80;
  const inFrame = x >= -margin && x <= width + margin && y >= -margin && y <= height + margin;

  // Local angular scale in rectilinear projection increases as 1 / zCam^2 radially and 1 / zCam tangentially
  const pxPerRad = basis.focalPx / Math.pow(zCam, 1.35);

  return { x, y, zCam, inFront: true, inFrame, pxPerRad };
}

export function projectAzAlt(
  azimuthDeg: number,
  elevationDeg: number,
  basis: CameraBasis,
  width: number,
  height: number,
): ProjectedPoint {
  return projectDirection(azAltToWorld(azimuthDeg, elevationDeg), basis, width, height);
}

/** Inverse-project a canvas pixel back to world sky azimuth & elevation */
export function screenToAzAlt(
  px: number,
  py: number,
  basis: CameraBasis,
  width: number,
  height: number,
): { azimuth: number; elevation: number } {
  const xCam = (px - width * 0.5) / basis.focalPx;
  const yCam = (height * 0.5 - py) / basis.focalPx;
  const dir: Vec3 = {
    x: basis.forward.x + xCam * basis.right.x + yCam * basis.up.x,
    y: basis.forward.y + xCam * basis.right.y + yCam * basis.up.y,
    z: basis.forward.z + xCam * basis.right.z + yCam * basis.up.z,
  };
  return worldToAzAlt(dir);
}

/**
 * Closed-form analytical camera pose solver from a SINGLE photo containing the Sun!
 *
 * Given:
 * - Sun's astronomical direction (sunAzDeg, sunAltDeg) at photo capture time
 * - Detected sun pixel coordinates (pixelX, pixelY) on photo of size (width x height)
 * - 35mm equivalent focal length & roll angle (typically 0 deg for level photos)
 *
 * Returns exact { azimuth, elevation } such that projecting (sunAzDeg, sunAltDeg)
 * lands back onto (pixelX, pixelY).
 */
export function solveCameraFromSingleSun(params: {
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  pixelX: number;
  pixelY: number;
  width: number;
  height: number;
  focalLength35mm: number;
  rollDeg?: number;
}): CameraParams {
  const {
    sunAzimuthDeg,
    sunElevationDeg,
    pixelX,
    pixelY,
    width,
    height,
    focalLength35mm,
    rollDeg = 0,
  } = params;

  const focalPx = focalLength35mmToPixels(focalLength35mm, width, height);
  const dx = pixelX - width * 0.5;
  const dy = height * 0.5 - pixelY;
  const norm = Math.hypot(dx, dy, focalPx);

  const rx = dx / norm;
  const ry = dy / norm;
  const rz = focalPx / norm;

  // Un-rotate camera roll so we express ray in level camera frame (r0, u0, f):
  // Since right = r0 cosR - u0 sinR and up = r0 sinR + u0 cosR:
  // rx*right + ry*up = (rx*cosR + ry*sinR)*r0 + (-rx*sinR + ry*cosR)*u0
  const rollRad = rollDeg * DEG2RAD;
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);
  const xPrime = rx * cosR + ry * sinR;
  const yPrime = -rx * sinR + ry * cosR;
  const zPrime = rz;

  // Solve sin(sunAlt) = yPrime * cos(beta) + zPrime * sin(beta)
  const sinH = Math.sin(sunElevationDeg * DEG2RAD);
  const R = Math.hypot(yPrime, zPrime);
  const phi = Math.atan2(yPrime, zPrime);
  const ratio = Math.max(-1, Math.min(1, sinH / Math.max(1e-9, R)));

  let beta = Math.asin(ratio) - phi;
  // Clamp to valid camera pitch range
  if (beta > Math.PI * 0.495) beta = Math.PI * 0.495;
  if (beta < -Math.PI * 0.495) beta = -Math.PI * 0.495;

  // Solve horizontal rotation offset:
  // H_fwd = zPrime * cos(beta) - yPrime * sin(beta)
  const hFwd = zPrime * Math.cos(beta) - yPrime * Math.sin(beta);
  const deltaAlpha = Math.atan2(xPrime, hFwd) * RAD2DEG;
  const azimuth = mod360(sunAzimuthDeg - deltaAlpha);
  const elevation = beta * RAD2DEG;

  return {
    azimuth,
    elevation,
    roll: rollDeg,
    focalLength35mm,
  };
}

/**
 * Automatically frame the entire analemma nicely inside the viewport,
 * keeping the horizon visible when the analemma lies near the horizon.
 */
export function autoFrameAnalemma(
  samples: AnalemmaSample[],
  focalLength35mm: number,
  autoAdjustFocal = false,
): CameraParams {
  if (samples.length === 0) {
    return { azimuth: 180, elevation: 25, roll: 0, focalLength35mm };
  }

  // Average unit direction vector to avoid 0/360 azimuth wraparound issues
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let minAlt = Infinity;
  let maxAlt = -Infinity;

  for (const s of samples) {
    const v = azAltToWorld(s.sun.azimuth, s.sun.elevation);
    sx += v.x;
    sy += v.y;
    sz += v.z;
    if (s.sun.elevation < minAlt) minAlt = s.sun.elevation;
    if (s.sun.elevation > maxAlt) maxAlt = s.sun.elevation;
  }

  const center = worldToAzAlt({ x: sx, y: sy, z: sz });
  let elevation = center.elevation;

  // If the analemma approaches or crosses the horizon, frame nicely above the horizon line;
  // otherwise shift camera pitch slightly downward so the figure-8 sits cleanly in open sky
  // above the scenic bottom landscape & timeline bar.
  if (minAlt < 14 && maxAlt > -5) {
    elevation = Math.max(8, (Math.max(-4, minAlt) + maxAlt) * 0.5 - 3.5);
  } else if (minAlt >= 14) {
    elevation = center.elevation - 4.5;
  }

  let f35 = focalLength35mm;
  if (autoAdjustFocal) {
    // Find max angular deviation from center
    const cVec = azAltToWorld(center.azimuth, elevation);
    let maxAngle = 0.25;
    for (const s of samples) {
      const v = azAltToWorld(s.sun.azimuth, s.sun.elevation);
      const ang = Math.acos(Math.max(-1, Math.min(1, dot(cVec, v))));
      if (ang > maxAngle) maxAngle = ang;
    }
    // Fit comfortably within ~68% of vertical half-FOV (24mm sensor height)
    const targetHalfTan = Math.tan(Math.min(1.08, maxAngle * 1.38));
    f35 = Math.max(14, Math.min(50, Math.round(12 / Math.max(0.18, targetHalfTan))));
  }

  return {
    azimuth: center.azimuth,
    elevation: Math.max(-65, Math.min(82, elevation)),
    roll: 0,
    focalLength35mm: f35,
  };
}
