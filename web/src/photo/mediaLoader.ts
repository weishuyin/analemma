/**
 * Photo & Apple Live Photo Loader + EXIF / QuickTime Metadata Parser
 *
 * Supported formats:
 * - Standard photos: JPEG, PNG, WebP, AVIF, TIFF
 * - Apple HEIC / HEIF (decoded natively in Safari, or via heic-to WASM in Chrome/Firefox/Edge)
 * - Apple Live Photo video: .MOV / .MP4 (QuickTime ISO6709 GPS + creationdate atom parser + video frame capture)
 * - Apple Live Photo package: .LIVP (ZIP containing still HEIC/JPG + .MOV)
 * - Paired Live Photo upload: selecting .HEIC/.JPG + .MOV together
 */

import exifr from 'exifr';
import { heicTo } from 'heic-to';

export interface ParsedPhotoMetadata {
  latitude?: number;
  longitude?: number;
  elevation?: number;
  /** Wall-clock local date/time components from the camera */
  localDate?: {
    year: number;
    month: number; // 1..12
    day: number; // 1..31
    hour: number; // 0..23
    minute: number; // 0..59
    second: number; // 0..59
  };
  /** Timezone offset in minutes (e.g., +480 for UTC+8), if present in EXIF/QuickTime */
  tzOffsetMinutes?: number;
  /** 35mm equivalent focal length in mm */
  focalLength35mm?: number;
  /** Raw lens focal length in mm */
  rawFocalLength?: number;
  cameraMake?: string;
  cameraModel?: string;
  sourceLabel: string;
}

export interface LoadedMedia {
  /** Still image canvas/bitmap ready for rendering & detection */
  image: HTMLImageElement | HTMLCanvasElement;
  width: number;
  height: number;
  /** Optional Live Photo video element for playback & frame scrubbing */
  liveVideo?: HTMLVideoElement;
  liveVideoUrl?: string;
  liveDurationSec?: number;
  isLivePhoto: boolean;
  fileName: string;
  metadata: ParsedPhotoMetadata;
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'tif', 'tiff', 'heic', 'heif']);
const HEIC_EXTS = new Set(['heic', 'heif']);
const VIDEO_EXTS = new Set(['mov', 'mp4', 'm4v']);

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function isHeicFile(file: File): boolean {
  const ext = getExt(file.name);
  return HEIC_EXTS.has(ext) || file.type === 'image/heic' || file.type === 'image/heif';
}

function isVideoFile(file: File): boolean {
  const ext = getExt(file.name);
  return VIDEO_EXTS.has(ext) || file.type.startsWith('video/');
}

function isLivpFile(file: File): boolean {
  return getExt(file.name) === 'livp';
}

function parseOffsetString(offset: unknown): number | undefined {
  if (typeof offset !== 'string') return undefined;
  const m = offset.trim().match(/^([+-])(\d{2}):?(\d{2})$/);
  if (!m) return undefined;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
}

/**
 * Parse ISO 6709 coordinate string used in Apple QuickTime MOV atoms, e.g.:
 * "+30.2901+120.1605+012.345/" or "+37.3317-122.0307/"
 */
export function parseISO6709(str: string): { latitude: number; longitude: number; elevation?: number } | null {
  const m = str.trim().match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?\/?$/);
  if (!m) return null;
  const latitude = parseFloat(m[1]);
  const longitude = parseFloat(m[2]);
  const elevation = m[3] !== undefined ? parseFloat(m[3]) : undefined;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude, elevation: Number.isFinite(elevation) ? elevation : undefined };
}

/** Parse ISO 8601 date string with optional timezone offset, e.g., "2025-07-15T17:42:10+0800" */
function parseISO8601Local(str: string): {
  localDate: NonNullable<ParsedPhotoMetadata['localDate']>;
  tzOffsetMinutes?: number;
} | null {
  const m = str
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return null;
  const localDate = {
    year: parseInt(m[1], 10),
    month: parseInt(m[2], 10),
    day: parseInt(m[3], 10),
    hour: parseInt(m[4], 10),
    minute: parseInt(m[5], 10),
    second: parseInt(m[6], 10),
  };
  let tzOffsetMinutes: number | undefined;
  if (m[7] === 'Z') {
    tzOffsetMinutes = 0;
  } else if (m[7]) {
    tzOffsetMinutes = parseOffsetString(m[7]);
  }
  return { localDate, tzOffsetMinutes };
}

/** Heuristic 35mm equivalent focal length estimation when FocalLengthIn35mmFormat is absent */
function estimateFocal35mm(rawFocal?: number, make?: string, model?: string): number | undefined {
  if (!rawFocal || !Number.isFinite(rawFocal) || rawFocal <= 0) return undefined;
  const m = `${make ?? ''} ${model ?? ''}`.toLowerCase();

  // iPhone lens heuristics
  if (m.includes('apple') || m.includes('iphone')) {
    if (rawFocal < 2.6) return 13; // Ultra-wide
    if (rawFocal < 4.5) return 26; // Older iPhone main
    if (rawFocal < 6.0) return 26; // iPhone 12/13 main
    if (rawFocal < 7.6) return 24; // iPhone 14/15/16 Pro main (6.765-6.86mm)
    if (rawFocal < 11.0) return 77; // 3x telephoto
    if (rawFocal < 18.0) return 120; // 5x tetraprism
    return Math.round(rawFocal * 3.5);
  }

  // If focal length is >= 14mm and <= 200mm, likely interchangeable lens or already full-frame-ish
  if (rawFocal >= 14 && rawFocal <= 200) {
    return Math.round(rawFocal);
  }

  // Generic smartphone sensor crop factor (~4.5x - 5.5x)
  if (rawFocal >= 1.5 && rawFocal < 10) {
    return Math.max(13, Math.min(85, Math.round(rawFocal * 4.6)));
  }

  return undefined;
}

/** Extract EXIF / GPS / camera metadata from JPEG, HEIC, PNG, WebP, TIFF using exifr */
async function parseImageExif(file: Blob, fileName: string): Promise<ParsedPhotoMetadata> {
  const meta: ParsedPhotoMetadata = { sourceLabel: fileName };
  try {
    const data = await exifr.parse(file, {
      gps: true,
      exif: true,
      tiff: true,
      xmp: true,
      reviveValues: true,
    });
    if (!data) return meta;

    if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
      if (Number.isFinite(data.latitude) && Number.isFinite(data.longitude)) {
        meta.latitude = data.latitude;
        meta.longitude = data.longitude;
      }
    }
    if (typeof data.GPSAltitude === 'number' && Number.isFinite(data.GPSAltitude)) {
      const sign = data.GPSAltitudeRef === 1 ? -1 : 1;
      meta.elevation = Math.round(data.GPSAltitude * sign);
    }

    const dt: unknown = data.DateTimeOriginal ?? data.CreateDate ?? data.ModifyDate;
    if (dt instanceof Date && !Number.isNaN(dt.getTime())) {
      // exifr constructs Date in local JS timezone using exact EXIF wall-clock fields
      meta.localDate = {
        year: dt.getFullYear(),
        month: dt.getMonth() + 1,
        day: dt.getDate(),
        hour: dt.getHours(),
        minute: dt.getMinutes(),
        second: dt.getSeconds(),
      };
    } else if (typeof dt === 'string') {
      const parsed = parseISO8601Local(dt.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3'));
      if (parsed) {
        meta.localDate = parsed.localDate;
        meta.tzOffsetMinutes = parsed.tzOffsetMinutes;
      }
    }

    const tz =
      parseOffsetString(data.OffsetTimeOriginal) ??
      parseOffsetString(data.OffsetTimeDigitized) ??
      parseOffsetString(data.OffsetTime);
    if (tz !== undefined) {
      meta.tzOffsetMinutes = tz;
    }

    meta.cameraMake = typeof data.Make === 'string' ? data.Make.trim() : undefined;
    meta.cameraModel = typeof data.Model === 'string' ? data.Model.trim() : undefined;

    if (typeof data.FocalLength === 'number' && Number.isFinite(data.FocalLength)) {
      meta.rawFocalLength = data.FocalLength;
    }
    const f35 = data.FocalLengthIn35mmFormat ?? data.FocalLengthIn35mmFilm;
    if (typeof f35 === 'number' && Number.isFinite(f35) && f35 >= 8 && f35 <= 400) {
      meta.focalLength35mm = f35;
    } else {
      meta.focalLength35mm = estimateFocal35mm(meta.rawFocalLength, meta.cameraMake, meta.cameraModel);
    }
  } catch (err) {
    console.warn('EXIF parse failed:', err);
  }
  return meta;
}

/**
 * Pure TypeScript QuickTime (.MOV / .MP4) atom parser for Apple Live Photo metadata:
 * Extracts:
 * - com.apple.quicktime.location.ISO6709 / ©xyz (GPS lat/lon/elev)
 * - com.apple.quicktime.creationdate / ©day / mvhd (Capture time + timezone)
 * - com.apple.quicktime.make & model
 */
export async function parseQuickTimeMetadata(file: Blob, fileName: string): Promise<ParsedPhotoMetadata> {
  const meta: ParsedPhotoMetadata = { sourceLabel: fileName };
  try {
    const buf = await file.arrayBuffer();
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    const dec = new TextDecoder('utf-8', { fatal: false });

    const readFourCC = (offset: number): string =>
      String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

    const readBoxSize = (offset: number, end: number): { size: number; headerSize: number } | null => {
      if (offset + 8 > end) return null;
      let size = view.getUint32(offset, false);
      let headerSize = 8;
      if (size === 1) {
        if (offset + 16 > end) return null;
        const hi = view.getUint32(offset + 8, false);
        const lo = view.getUint32(offset + 12, false);
        size = hi * 4294967296 + lo;
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerSize || offset + size > end) return null;
      return { size, headerSize };
    };

    const kvPairs = new Map<string, string>();
    let mvhdCreationUtcSec: number | undefined;

    const parseMetaBox = (start: number, end: number): void => {
      // QuickTime `meta` may be either direct children (QuickTime) or FullBox (4-byte version/flags in ISO BMFF)
      let pos = start;
      if (pos + 8 <= end) {
        const firstType = readFourCC(pos + 4);
        if (!['hdlr', 'keys', 'ilst', 'mhdr'].includes(firstType)) {
          pos += 4;
        }
      }

      const localKeys: string[] = [];
      let ilstStart = -1;
      let ilstEnd = -1;

      while (pos + 8 <= end) {
        const box = readBoxSize(pos, end);
        if (!box) break;
        const type = readFourCC(pos + 4);
        const bodyStart = pos + box.headerSize;
        const bodyEnd = pos + box.size;

        if (type === 'keys' && bodyStart + 8 <= bodyEnd) {
          const entryCount = view.getUint32(bodyStart + 4, false);
          let kPos = bodyStart + 8;
          for (let i = 0; i < entryCount && kPos + 8 <= bodyEnd; i++) {
            const kSize = view.getUint32(kPos, false);
            if (kSize < 8 || kPos + kSize > bodyEnd) break;
            const keyName = dec.decode(bytes.subarray(kPos + 8, kPos + kSize));
            localKeys.push(keyName);
            kPos += kSize;
          }
        } else if (type === 'ilst') {
          ilstStart = bodyStart;
          ilstEnd = bodyEnd;
        }
        pos += box.size;
      }

      if (ilstStart >= 0) {
        let iPos = ilstStart;
        while (iPos + 8 <= ilstEnd) {
          const itemBox = readBoxSize(iPos, ilstEnd);
          if (!itemBox) break;
          const idx1Based = view.getUint32(iPos + 4, false);
          const itemType = readFourCC(iPos + 4);
          const itemBodyStart = iPos + itemBox.headerSize;
          const itemBodyEnd = iPos + itemBox.size;

          // Look for `data` child atom
          let dPos = itemBodyStart;
          while (dPos + 8 <= itemBodyEnd) {
            const dBox = readBoxSize(dPos, itemBodyEnd);
            if (!dBox) break;
            const dType = readFourCC(dPos + 4);
            if (dType === 'data' && dPos + dBox.headerSize + 8 <= dPos + dBox.size) {
              const payload = dec
                .decode(bytes.subarray(dPos + dBox.headerSize + 8, dPos + dBox.size))
                .replace(/\0/g, '')
                .trim();
              if (idx1Based >= 1 && idx1Based <= localKeys.length) {
                kvPairs.set(localKeys[idx1Based - 1], payload);
              } else {
                kvPairs.set(itemType, payload);
              }
            }
            dPos += dBox.size;
          }
          iPos += itemBox.size;
        }
      }
    };

    const parseContainer = (start: number, end: number, depth = 0): void => {
      if (depth > 5) return;
      let pos = start;
      while (pos + 8 <= end) {
        const box = readBoxSize(pos, end);
        if (!box) break;
        const type = readFourCC(pos + 4);
        const bodyStart = pos + box.headerSize;
        const bodyEnd = pos + box.size;

        if (type === 'moov' || type === 'udta') {
          parseContainer(bodyStart, bodyEnd, depth + 1);
        } else if (type === 'meta') {
          parseMetaBox(bodyStart, bodyEnd);
        } else if (type === 'mvhd' && bodyStart + 12 <= bodyEnd) {
          const version = bytes[bodyStart];
          if (version === 0 && bodyStart + 8 <= bodyEnd) {
            const qtSec = view.getUint32(bodyStart + 4, false);
            if (qtSec > 2082844800) mvhdCreationUtcSec = qtSec - 2082844800;
          } else if (version === 1 && bodyStart + 12 <= bodyEnd) {
            const hi = view.getUint32(bodyStart + 4, false);
            const lo = view.getUint32(bodyStart + 8, false);
            const qtSec = hi * 4294967296 + lo;
            if (qtSec > 2082844800) mvhdCreationUtcSec = qtSec - 2082844800;
          }
        } else if ((type === '\u00a9xyz' || type === '\u00a9day') && bodyStart + 4 < bodyEnd) {
          // Classic QuickTime udta string atom: 2-byte length + 2-byte language + text
          const strLen = view.getUint16(bodyStart, false);
          const actualEnd = Math.min(bodyEnd, bodyStart + 4 + strLen);
          const text = dec.decode(bytes.subarray(bodyStart + 4, actualEnd)).trim();
          kvPairs.set(type, text);
        }

        pos += box.size;
      }
    };

    parseContainer(0, bytes.length);

    // Apply parsed QuickTime metadata
    const locStr =
      kvPairs.get('com.apple.quicktime.location.ISO6709') ??
      kvPairs.get('\u00a9xyz');
    if (locStr) {
      const gps = parseISO6709(locStr);
      if (gps) {
        meta.latitude = gps.latitude;
        meta.longitude = gps.longitude;
        if (gps.elevation !== undefined) meta.elevation = Math.round(gps.elevation);
      }
    }

    const dateStr =
      kvPairs.get('com.apple.quicktime.creationdate') ??
      kvPairs.get('\u00a9day');
    if (dateStr) {
      const parsed = parseISO8601Local(dateStr);
      if (parsed) {
        meta.localDate = parsed.localDate;
        meta.tzOffsetMinutes = parsed.tzOffsetMinutes;
      }
    } else if (mvhdCreationUtcSec) {
      const d = new Date(mvhdCreationUtcSec * 1000);
      meta.localDate = {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        second: d.getUTCSeconds(),
      };
      meta.tzOffsetMinutes = 0;
    }

    meta.cameraMake = kvPairs.get('com.apple.quicktime.make');
    meta.cameraModel = kvPairs.get('com.apple.quicktime.model');
  } catch (err) {
    console.warn('QuickTime metadata parse failed:', err);
  }
  return meta;
}

/**
 * Minimal ZIP extractor for Apple .LIVP Live Photo archives
 * Supports Stored (method 0) and Deflate (method 8 via Web DecompressionStream).
 */
async function extractLivpArchive(file: File): Promise<File[]> {
  const buf = await file.arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const dec = new TextDecoder('utf-8');
  const extracted: File[] = [];

  // Find End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('无法解析 .livp 文件（未找到 ZIP 目录结构）');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  let cdPos = view.getUint32(eocdOffset + 16, true);

  for (let i = 0; i < entryCount && cdPos + 46 <= bytes.length; i++) {
    if (view.getUint32(cdPos, true) !== 0x02014b50) break;
    const method = view.getUint16(cdPos + 10, true);
    const compSize = view.getUint32(cdPos + 20, true);
    const nameLen = view.getUint16(cdPos + 28, true);
    const extraLen = view.getUint16(cdPos + 30, true);
    const commentLen = view.getUint16(cdPos + 32, true);
    const localHeaderOffset = view.getUint32(cdPos + 42, true);
    const entryName = dec.decode(bytes.subarray(cdPos + 46, cdPos + 46 + nameLen));
    cdPos += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith('/') || entryName.startsWith('__MACOSX')) continue;

    // Read local header
    if (localHeaderOffset + 30 > bytes.length) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    let rawData: Uint8Array;
    if (method === 0) {
      rawData = compressed;
    } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      writer.write(copy).catch(() => {});
      writer.close().catch(() => {});
      const outBuf = await new Response(ds.readable).arrayBuffer();
      rawData = new Uint8Array(outBuf);
    } else {
      continue;
    }

    const baseName = entryName.split('/').pop() || entryName;
    const ext = getExt(baseName);
    const mime =
      ext === 'heic' || ext === 'heif'
        ? 'image/heic'
        : ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'mov'
            ? 'video/quicktime'
            : ext === 'mp4'
              ? 'video/mp4'
              : 'application/octet-stream';
    const fileBuf = new ArrayBuffer(rawData.byteLength);
    new Uint8Array(fileBuf).set(rawData);
    extracted.push(new File([fileBuf], baseName, { type: mime }));
  }

  return extracted;
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('浏览器无法直接解码此图像'));
    };
    img.src = url;
  });
}

async function decodeImageFile(file: File): Promise<HTMLImageElement> {
  if (!isHeicFile(file)) {
    return loadImageElement(file);
  }
  // Try native decode first (works fast on Safari / macOS WebKit)
  try {
    return await loadImageElement(file);
  } catch {
    // Fallback to heic-to WASM decoder for Chrome / Firefox / Edge
    const converted = await heicTo({
      blob: file,
      type: 'image/jpeg',
      quality: 0.94,
    });
    return loadImageElement(converted);
  }
}

async function loadVideoElement(file: File): Promise<{
  video: HTMLVideoElement;
  url: string;
  frameCanvas: HTMLCanvasElement;
}> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.loop = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = url;

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('无法解码此视频/实况动图（请尝试 Safari 或导出为 MP4/HEIC）'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onError);
  });

  // Seek to ~0.25s (typical key frame of Apple Live Photo) or start
  const targetTime = video.duration > 0.6 ? Math.min(0.35, video.duration * 0.25) : 0;
  if (targetTime > 0) {
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done);
      video.currentTime = targetTime;
      setTimeout(done, 800);
    });
  }

  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 1280;
  canvas.height = video.videoHeight || 720;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  return { video, url, frameCanvas: canvas };
}

/** Capture current frame of a Live Photo video onto an existing or new canvas */
export function captureVideoFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 1280;
  canvas.height = video.videoHeight || 720;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function mergeMetadata(primary: ParsedPhotoMetadata, fallback: ParsedPhotoMetadata): ParsedPhotoMetadata {
  return {
    latitude: primary.latitude ?? fallback.latitude,
    longitude: primary.longitude ?? fallback.longitude,
    elevation: primary.elevation ?? fallback.elevation,
    localDate: primary.localDate ?? fallback.localDate,
    tzOffsetMinutes: primary.tzOffsetMinutes ?? fallback.tzOffsetMinutes,
    focalLength35mm: primary.focalLength35mm ?? fallback.focalLength35mm,
    rawFocalLength: primary.rawFocalLength ?? fallback.rawFocalLength,
    cameraMake: primary.cameraMake ?? fallback.cameraMake,
    cameraModel: primary.cameraModel ?? fallback.cameraModel,
    sourceLabel: primary.sourceLabel,
  };
}

/**
 * Load one or more uploaded files (single photo, HEIC, Live Photo MOV, LIVP archive,
 * or paired HEIC+MOV Live Photo files).
 */
export async function loadUploadedMedia(inputFiles: File[]): Promise<LoadedMedia> {
  if (inputFiles.length === 0) {
    throw new Error('未选择文件');
  }

  // Expand any .livp archive first
  let files: File[] = [];
  let originalDisplayName = inputFiles[0].name;
  for (const f of inputFiles) {
    if (isLivpFile(f)) {
      const inner = await extractLivpArchive(f);
      files.push(...inner);
    } else {
      files.push(f);
    }
  }

  let imageFile: File | undefined;
  let videoFile: File | undefined;

  for (const f of files) {
    const ext = getExt(f.name);
    if (!imageFile && (IMAGE_EXTS.has(ext) || f.type.startsWith('image/'))) {
      imageFile = f;
    } else if (!videoFile && isVideoFile(f)) {
      videoFile = f;
    }
  }

  if (!imageFile && !videoFile) {
    throw new Error('不支持的文件格式，请上传 JPG / PNG / WebP / HEIC 照片或苹果实况 MOV / LIVP 动图');
  }

  let imageEl: HTMLImageElement | HTMLCanvasElement;
  let width: number;
  let height: number;
  let liveVideo: HTMLVideoElement | undefined;
  let liveVideoUrl: string | undefined;
  let liveDurationSec: number | undefined;
  let metadata: ParsedPhotoMetadata = { sourceLabel: originalDisplayName };

  if (imageFile) {
    const [imgMeta, decodedImg] = await Promise.all([
      parseImageExif(imageFile, originalDisplayName),
      decodeImageFile(imageFile),
    ]);
    imageEl = decodedImg;
    width = decodedImg.naturalWidth || decodedImg.width;
    height = decodedImg.naturalHeight || decodedImg.height;
    metadata = imgMeta;

    if (videoFile) {
      const [movMeta, loadedVid] = await Promise.all([
        parseQuickTimeMetadata(videoFile, videoFile.name),
        loadVideoElement(videoFile).catch(() => null),
      ]);
      metadata = mergeMetadata(metadata, movMeta);
      if (loadedVid) {
        liveVideo = loadedVid.video;
        liveVideoUrl = loadedVid.url;
        liveDurationSec = loadedVid.video.duration || undefined;
      }
    }
  } else {
    // Video-only Live Photo (.MOV / .MP4)
    const [movMeta, loadedVid] = await Promise.all([
      parseQuickTimeMetadata(videoFile!, originalDisplayName),
      loadVideoElement(videoFile!),
    ]);
    imageEl = loadedVid.frameCanvas;
    width = loadedVid.frameCanvas.width;
    height = loadedVid.frameCanvas.height;
    liveVideo = loadedVid.video;
    liveVideoUrl = loadedVid.url;
    liveDurationSec = loadedVid.video.duration || undefined;
    metadata = movMeta;
  }

  return {
    image: imageEl,
    width,
    height,
    liveVideo,
    liveVideoUrl,
    liveDurationSec,
    isLivePhoto: Boolean(liveVideo),
    fileName: originalDisplayName,
    metadata,
  };
}
