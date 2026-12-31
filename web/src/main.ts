import './styles.css';

import {
  computeContinuousAnalemmaSun,
  computeSunPosition,
  estimateTimezoneOffsetMinutes,
  generateAnalemmaCurve,
  generateAnalemmaSamples,
  localPartsToUTCDate,
  type AnalemmaSample,
  type SunPositionResult,
} from './astronomy/spa';
import {
  autoFrameAnalemma,
  buildCameraBasis,
  projectAzAlt,
  solveCameraFromSingleSun,
  type CameraParams,
} from './astronomy/camera';
import { computeSolarAppearance, rgbCss } from './astronomy/atmosphere';
import { MAP_LAYER_LIST, MapPicker, type MapLayerId } from './components/mapPicker';
import {
  captureVideoFrame,
  loadUploadedMedia,
  type LoadedMedia,
} from './photo/mediaLoader';
import {
  buildScenicHorizonMask,
  buildSkyOcclusionMask,
  detectSunInImage,
  samplePhotoSunAt,
  type DetectedSun,
  type SkyOcclusionMask,
} from './photo/sunDetector';
import {
  renderAnalemma,
  type AnimatedSunState,
  type PhotoRect,
  type PlaybackDisplayMode,
  type RenderedSunHit,
  type SkyBackgroundPlate,
  type SkyTheme,
} from './renderer/analemmaRenderer';
import {
  clearPersistedConfig,
  deleteCustomBackground,
  listCustomBackgrounds,
  loadPersistedConfig,
  optimizeBackgroundImageToBlob,
  saveCustomBackground,
  savePersistedConfig,
  savePersistedLocale,
  type TimezoneMode,
} from './storage/persistence';
import {
  detectBrowserLocale,
  TRANSLATIONS,
  type Locale,
  type TranslationDict,
} from './i18n/i18n';
import {
  exportAnalemmaVideo,
  type VideoExportKind,
} from './export/videoExporter';
import { heicTo } from 'heic-to';

type AppMode = 'sky' | 'photo';

interface PresetCity {
  id: string;
  lat: number;
  lon: number;
  elev: number;
}

const PRESET_CITIES: PresetCity[] = [
  { id: 'hangzhou', lat: 30.2741, lon: 120.1551, elev: 20 },
  { id: 'beijing', lat: 39.9042, lon: 116.4074, elev: 45 },
  { id: 'shanghai', lat: 31.2304, lon: 121.4737, elev: 10 },
  { id: 'lhasa', lat: 29.6525, lon: 91.1721, elev: 3650 },
  { id: 'tokyo', lat: 35.6762, lon: 139.6503, elev: 40 },
  { id: 'london', lat: 51.5072, lon: -0.1276, elev: 15 },
  { id: 'newyork', lat: 40.7128, lon: -74.006, elev: 15 },
  { id: 'reykjavik', lat: 64.1466, lon: -21.9426, elev: 20 },
  { id: 'sydney', lat: -33.8688, lon: 151.2093, elev: 20 },
  { id: 'quito', lat: -0.1807, lon: -78.4678, elev: 2850 },
];

interface BuiltinBackgroundOption {
  id: string;
  label: string;
  url?: string;
  theme: SkyTheme;
  horizonFrac: number;
  previewClass?: string;
  /** Whether foreground peak/treeline occlusion mask should be applied */
  useRidgeMask?: boolean;
}

const BUILTIN_BACKGROUNDS: BuiltinBackgroundOption[] = [
  { id: 'snow-mountains', label: '雪山', url: './backgrounds/snow-mountains.jpg', theme: 'photographic', horizonFrac: 0.72, useRidgeMask: true },
  { id: 'ocean', label: '大海', url: './backgrounds/ocean.jpg', theme: 'photographic', horizonFrac: 0.74, useRidgeMask: false },
  { id: 'desert', label: '沙漠', url: './backgrounds/desert.jpg', theme: 'photographic', horizonFrac: 0.72, useRidgeMask: false },
  { id: 'snowfield', label: '雪地', url: './backgrounds/snowfield.jpg', theme: 'photographic', horizonFrac: 0.73, useRidgeMask: false },
  { id: 'mountains', label: '山峦', url: './backgrounds/mountains.jpg', theme: 'photographic', horizonFrac: 0.73, useRidgeMask: true },
  { id: 'forest', label: '森林', url: './backgrounds/forest.jpg', theme: 'photographic', horizonFrac: 0.74, useRidgeMask: true },
  { id: 'procedural', label: '默认天穹', theme: 'photographic', horizonFrac: 0.75, previewClass: 'bg-preview-procedural' },
  { id: 'solar-filter', label: '巴德膜暗场', theme: 'solar-filter', horizonFrac: 0.75, previewClass: 'bg-preview-filter' },
  { id: 'astronomical', label: '天文网格', theme: 'astronomical', horizonFrac: 0.75, previewClass: 'bg-preview-astro' },
];

interface CustomBgRuntime {
  id: string;
  name: string;
  objectUrl: string;
  plate: SkyBackgroundPlate;
}

interface AppState {
  locale: Locale;
  mode: AppMode;
  latitude: number;
  longitude: number;
  elevation: number;
  /** Local wall-clock date/time strings */
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:MM
  second: number;
  tzMode: TimezoneMode;
  tzOffsetMinutes: number;
  sampleCount: number;
  sunScale: number;
  glowIntensity: number;
  turbidity: number;
  skyTheme: SkyTheme;
  selectedBgId: string;
  showCurve: boolean;
  showGrid: boolean;
  showLabels: boolean;
  showBelowHorizon: boolean;
  autoFrame: boolean;
  camera: CameraParams;

  // Photo / Live Photo state
  media: LoadedMedia | null;
  detectedSun: DetectedSun | null;
  skyMask: SkyOcclusionMask | null;
  enableOcclusion: boolean;
  hidePhotoReticle: boolean;
  preserveOriginalSun: boolean;
  photoHasGPS: boolean;
  photoHasTime: boolean;
  photoGpsSource: 'exif' | 'map' | 'missing';
  photoGpsCityId: string | null;
  photoSunManual: boolean;
  livePlaying: boolean;

  // Annual motion playback state (works in both Sky & Photo modes!)
  playbackMode: PlaybackDisplayMode;
  animPlaying: boolean;
  animLoop: boolean;
  animSpeed: number; // 0.5, 1, 2 (1x = ~12s per year)
  animDayOfYear: number; // 0 .. 365.2422 (Jan 1 -> Dec 31)
}

function formatDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTimeInput(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatTzLabel(offsetMin: number): string {
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, '0')}`;
}

function parseDateTimeInputs(dateStr: string, timeStr: string, sec: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const [y, mo, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  const [h, mi] = timeStr.split(':').map((n) => parseInt(n, 10));
  const now = new Date();
  return {
    year: Number.isFinite(y) ? y : now.getFullYear(),
    month: Number.isFinite(mo) ? mo : now.getMonth() + 1,
    day: Number.isFinite(d) ? d : now.getDate(),
    hour: Number.isFinite(h) ? h : now.getHours(),
    minute: Number.isFinite(mi) ? mi : now.getMinutes(),
    second: Number.isFinite(sec) ? sec : 0,
  };
}

const DEFAULT_SKY_FOCAL_MM = 24;
const DEFAULT_PHOTO_FOCAL_MM = 24;
const DEFAULT_SKY_SUN_SCALE = 3.0;
const DEFAULT_PHOTO_SUN_SCALE = 3.0;
const FOCAL_PRESETS = [14, 20, 24, 35, 50, 85, 135];

const DEFAULT_FALLBACK_TZ_MINUTES = 480; // UTC+8 东八区

function getBrowserTimezoneOffsetMinutes(): number {
  try {
    const raw = new Date().getTimezoneOffset();
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      const off = -raw;
      if (off >= -720 && off <= 840) {
        return off;
      }
    }
  } catch {
    // Fallback to UTC+8
  }
  return DEFAULT_FALLBACK_TZ_MINUTES;
}

function resolveTimezoneOffset(mode: TimezoneMode, longitude: number, manualOffset: number): number {
  if (mode === 'browser') return getBrowserTimezoneOffsetMinutes();
  if (mode === 'auto') return estimateTimezoneOffsetMinutes(longitude);
  return manualOffset;
}

function formatFocalFov(f35: number): string {
  const hFov = 2 * Math.atan(18 / f35) * (180 / Math.PI);
  const vFov = 2 * Math.atan(12 / f35) * (180 / Math.PI);
  return `${Math.round(f35)}mm (${hFov.toFixed(0)}°×${vFov.toFixed(0)}°)`;
}

function createInitialState(): AppState {
  const now = new Date();
  const saved = loadPersistedConfig();
  const initLat = typeof saved?.latitude === 'number' ? saved.latitude : 30.2741;
  const initLon = typeof saved?.longitude === 'number' ? saved.longitude : 120.1551;
  const savedVersion = typeof saved?.version === 'number' ? saved.version : 0;

  let tzMode: TimezoneMode = 'browser';
  if (saved?.tzMode === 'browser' || saved?.tzMode === 'auto' || saved?.tzMode === 'manual') {
    tzMode = saved.tzMode;
  } else if (savedVersion >= 5 && saved?.autoTz === false) {
    tzMode = 'manual';
  }
  const manualOffset =
    typeof saved?.tzOffsetMinutes === 'number'
      ? saved.tzOffsetMinutes
      : getBrowserTimezoneOffsetMinutes();
  const tzOffsetMinutes = resolveTimezoneOffset(tzMode, initLon, manualOffset);

  const selectedBgId = typeof saved?.selectedBgId === 'string' ? saved.selectedBgId : 'snow-mountains';
  const builtin = BUILTIN_BACKGROUNDS.find((b) => b.id === selectedBgId);
  const locale: Locale =
    saved?.locale === 'zh' || saved?.locale === 'en' ? saved.locale : detectBrowserLocale();

  const initialFocal =
    typeof saved?.focalLength35mm === 'number' && !(savedVersion === 2 && saved.focalLength35mm === 35)
      ? Math.max(12, Math.min(200, saved.focalLength35mm))
      : DEFAULT_SKY_FOCAL_MM;
  const initialSunScale =
    typeof saved?.sunScale === 'number' &&
    !(savedVersion < 4 && (saved.sunScale === 1.8 || saved.sunScale === 1.45))
      ? Math.max(1.0, Math.min(6.0, saved.sunScale))
      : DEFAULT_SKY_SUN_SCALE;

  return {
    locale,
    mode: 'sky',
    latitude: initLat,
    longitude: initLon,
    elevation: typeof saved?.elevation === 'number' ? saved.elevation : 20,
    dateStr: formatDateInput(now),
    timeStr: formatTimeInput(now),
    second: now.getSeconds(),
    tzMode,
    tzOffsetMinutes,
    sampleCount: typeof saved?.sampleCount === 'number' ? saved.sampleCount : 36,
    sunScale: initialSunScale,
    glowIntensity: typeof saved?.glowIntensity === 'number' ? saved.glowIntensity : 1.0,
    turbidity: typeof saved?.turbidity === 'number' ? saved.turbidity : 1.0,
    skyTheme: builtin ? builtin.theme : 'photographic',
    selectedBgId,
    showCurve: typeof saved?.showCurve === 'boolean' ? saved.showCurve : true,
    showGrid: typeof saved?.showGrid === 'boolean' ? saved.showGrid : false,
    showLabels: typeof saved?.showLabels === 'boolean' ? saved.showLabels : true,
    showBelowHorizon: typeof saved?.showBelowHorizon === 'boolean' ? saved.showBelowHorizon : true,
    autoFrame: true,
    camera: {
      azimuth: 180,
      elevation: 30,
      roll: 0,
      focalLength35mm: initialFocal,
    },
    media: null,
    detectedSun: null,
    skyMask: null,
    enableOcclusion: true,
    hidePhotoReticle: false,
    preserveOriginalSun: true,
    photoHasGPS: false,
    photoHasTime: false,
    photoGpsSource: 'missing',
    photoGpsCityId: null,
    photoSunManual: false,
    livePlaying: false,
    playbackMode: 'static',
    animPlaying: false,
    animLoop: typeof saved?.animLoop === 'boolean' ? saved.animLoop : true,
    animSpeed: typeof saved?.animSpeed === 'number' ? saved.animSpeed : 1,
    animDayOfYear: dayOfYearFromDate(now),
  };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

function dateStrFromDayOfYear(year: number, dayIndex0Based: number): string {
  const maxIdx = daysInYear(year) - 1;
  const clamped = Math.max(0, Math.min(maxIdx, Math.round(dayIndex0Based)));
  const d = new Date(Date.UTC(year, 0, 1 + clamped));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dayOfYearFromDate(d: Date): number {
  const start = Date.UTC(d.getFullYear(), 0, 1);
  const cur = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.max(0, Math.min(daysInYear(d.getFullYear()) - 1, Math.round((cur - start) / 86400000)));
}

function dayOfYearFromParts(year: number, month: number, day: number): number {
  const start = Date.UTC(year, 0, 1);
  const cur = Date.UTC(year, month - 1, day);
  return Math.max(0, Math.min(daysInYear(year) - 1, Math.round((cur - start) / 86400000)));
}

const state: AppState = createInitialState();

function t(): TranslationDict {
  return TRANSLATIONS[state.locale];
}

// Runtime caches
let cachedSamples: AnalemmaSample[] = [];
let cachedCurve: SunPositionResult[] = [];
let lastHits: RenderedSunHit[] = [];
let lastPhotoRect: PhotoRect | null = null;
let hoveredSampleIndex: number | null = null;
let sweepRafId: number | null = null;
let liveRafId: number | null = null;
let animRafId: number | null = null;
let mapPicker!: MapPicker;

// Snapshot of Sky-mode settings so Photo-mode EXIF overrides never clobber persisted Sky settings
interface SkyPrefsSnapshot {
  latitude: number;
  longitude: number;
  elevation: number;
  tzMode: TimezoneMode;
  tzOffsetMinutes: number;
  sunScale: number;
  focalLength35mm: number;
  showCurve: boolean;
  showLabels: boolean;
  showBelowHorizon: boolean;
}
let skyPrefsSnapshot: SkyPrefsSnapshot | null = null;

function captureSkyPrefsSnapshot(): void {
  if (skyPrefsSnapshot !== null) return;
  skyPrefsSnapshot = {
    latitude: state.latitude,
    longitude: state.longitude,
    elevation: state.elevation,
    tzMode: state.tzMode,
    tzOffsetMinutes: state.tzOffsetMinutes,
    sunScale: state.sunScale,
    focalLength35mm: state.camera.focalLength35mm,
    showCurve: state.showCurve,
    showLabels: state.showLabels,
    showBelowHorizon: state.showBelowHorizon,
  };
}

function restoreSkyPrefsSnapshot(): void {
  if (!skyPrefsSnapshot) return;
  const s = skyPrefsSnapshot;
  skyPrefsSnapshot = null;
  state.latitude = s.latitude;
  state.longitude = s.longitude;
  state.elevation = s.elevation;
  state.tzMode = s.tzMode;
  state.tzOffsetMinutes = s.tzOffsetMinutes;
  state.sunScale = s.sunScale;
  state.camera.focalLength35mm = s.focalLength35mm;
  state.camera.roll = 0;
  state.showCurve = s.showCurve;
  state.showLabels = s.showLabels;
  state.showBelowHorizon = s.showBelowHorizon;
  state.autoFrame = true;
  mapPicker.setLocation(state.latitude, state.longitude, true);
}

// Cached loaded sky background plates (builtin & custom IndexedDB)
const builtinPlateCache = new Map<string, SkyBackgroundPlate>();
let customBackgrounds: CustomBgRuntime[] = [];
let saveConfigTimer: number | null = null;

function scheduleSaveConfig(): void {
  // Never persist temporary photo-mode overrides (like photo focal length / sun scale)
  if (state.mode === 'photo') return;
  if (saveConfigTimer !== null) window.clearTimeout(saveConfigTimer);
  saveConfigTimer = window.setTimeout(() => {
    savePersistedConfig({
      version: 5,
      locale: state.locale,
      latitude: state.latitude,
      longitude: state.longitude,
      elevation: state.elevation,
      tzMode: state.tzMode,
      tzOffsetMinutes: state.tzOffsetMinutes,
      sampleCount: state.sampleCount,
      sunScale: state.sunScale,
      glowIntensity: state.glowIntensity,
      turbidity: state.turbidity,
      focalLength35mm: state.camera.focalLength35mm,
      selectedBgId: state.selectedBgId,
      showCurve: state.showCurve,
      showGrid: state.showGrid,
      showLabels: state.showLabels,
      showBelowHorizon: state.showBelowHorizon,
      animLoop: state.animLoop,
      animSpeed: state.animSpeed,
    });
  }, 220);
}

// Build DOM Shell
const appRoot = document.getElementById('app')!;
appRoot.innerHTML = `
  <header class="topbar">
    <div class="brand">
      <div class="brand-orb"></div>
      <div>
        <span class="brand-title">Analemma Studio</span>
        <span class="brand-sub" data-i18n="brandSub"></span>
      </div>
    </div>

    <div class="mode-tabs" role="tablist">
      <button class="mode-tab active" data-mode="sky" data-i18n="tabSky"></button>
      <button class="mode-tab" data-mode="photo" data-i18n="tabPhoto"></button>
    </div>

    <div class="topbar-actions">
      <div class="lang-switch" id="lang-switch" role="group" aria-label="Language">
        <button type="button" class="lang-btn" data-lang="zh">中文</button>
        <button type="button" class="lang-btn" data-lang="en">EN</button>
      </div>
      <button id="btn-upload-quick" class="btn sm" data-i18n="btnUploadQuick"></button>
      <button id="btn-export" class="btn sm" data-i18n="btnExport"></button>
      <div class="export-menu-wrap" id="export-menu-wrap">
        <button id="btn-export-video" class="btn primary sm" data-i18n="btnExportVideo"></button>
        <div id="export-dropdown" class="export-dropdown">
          <button type="button" class="export-menu-item" data-vkind="year-single">
            <span class="export-menu-title" data-i18n="exportMenuYearSingle"></span>
            <span class="export-menu-sub" data-i18n="exportMenuYearSingleSub"></span>
          </button>
          <button type="button" class="export-menu-item" data-vkind="year-cumulative">
            <span class="export-menu-title" data-i18n="exportMenuYearCumulative"></span>
            <span class="export-menu-sub" data-i18n="exportMenuYearCumulativeSub"></span>
          </button>
          <button type="button" class="export-menu-item" data-vkind="day-sweep">
            <span class="export-menu-title" data-i18n="exportMenuDaySweep"></span>
            <span class="export-menu-sub" data-i18n="exportMenuDaySweepSub"></span>
          </button>
        </div>
      </div>
    </div>
  </header>

  <main class="workspace">
    <aside class="sidebar">
      <!-- Photo / Live Photo Card -->
      <section id="card-photo" class="panel-card hidden">
        <div class="panel-header">
          <span class="panel-title" data-i18n="photoCardTitle"></span>
          <span id="photo-status-badge" class="badge"></span>
        </div>

        <input
          id="file-input"
          type="file"
          class="hidden"
          multiple
          accept="image/*,.heic,.heif,.mov,.mp4,.livp"
        />

        <div id="dropzone" class="dropzone">
          <div class="dropzone-title" data-i18n="dropzoneTitle"></div>
          <div class="dropzone-sub" data-i18n="dropzoneSub"></div>
        </div>

        <div id="photo-meta-box" class="hidden" style="display:flex;flex-direction:column;gap:8px;">
          <div class="meta-grid">
            <div class="meta-item">
              <span class="meta-label" data-i18n="metaGpsLabel"></span>
              <span id="meta-gps" class="meta-value">—</span>
            </div>
            <div class="meta-item">
              <span class="meta-label" data-i18n="metaTimeLabel"></span>
              <span id="meta-time" class="meta-value">—</span>
            </div>
            <div class="meta-item">
              <span class="meta-label" data-i18n="metaCameraLabel"></span>
              <span id="meta-camera" class="meta-value">—</span>
            </div>
            <div class="meta-item">
              <span class="meta-label" data-i18n="metaSunLabel"></span>
              <span id="meta-sun" class="meta-value">—</span>
            </div>
          </div>

          <div id="live-controls" class="live-controls hidden">
            <span class="badge live">LIVE</span>
            <button id="btn-live-play" class="btn sm"></button>
            <input id="live-scrubber" type="range" min="0" max="1" step="0.01" value="0.25" />
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button id="btn-redetect-sun" class="btn sm" style="flex:1;" data-i18n="btnRedetectSun"></button>
            <button id="btn-clear-photo" class="btn sm" data-i18n="btnClearPhoto"></button>
          </div>

          <div class="toggle-grid">
            <label class="toggle-item">
              <input id="chk-occlusion" type="checkbox" checked />
              <span data-i18n="chkOcclusion"></span>
            </label>
            <label class="toggle-item">
              <input id="chk-preserve-sun" type="checkbox" checked />
              <span data-i18n="chkPreserveSun"></span>
            </label>
            <label class="toggle-item">
              <input id="chk-hide-reticle" type="checkbox" />
              <span data-i18n="chkHideReticle"></span>
            </label>
          </div>
        </div>
      </section>

      <!-- Map Location Card -->
      <section class="panel-card">
        <div class="panel-header">
          <span class="panel-title" data-i18n="locationCardTitle"></span>
          <div style="display:flex;align-items:center;gap:6px;">
            <span id="gps-hint-badge" class="badge warn hidden" data-i18n="gpsHintBadge"></span>
            <button id="btn-geolocate" class="btn sm" data-i18n="btnGeolocate"></button>
          </div>
        </div>

        <div class="map-wrap">
          <div id="map-container"></div>
          <div id="map-layer-switcher" class="map-layer-switcher"></div>
        </div>

        <div id="preset-cities" class="preset-cities"></div>

        <div class="row-3">
          <div class="field">
            <label data-i18n="labelLat"></label>
            <input id="inp-lat" type="number" step="0.0001" min="-89.9" max="89.9" />
          </div>
          <div class="field">
            <label data-i18n="labelLon"></label>
            <input id="inp-lon" type="number" step="0.0001" min="-180" max="180" />
          </div>
          <div class="field">
            <label data-i18n="labelElev"></label>
            <input id="inp-elev" type="number" step="10" min="-200" max="8850" />
          </div>
        </div>
      </section>

      <!-- Time & Timezone Card -->
      <section class="panel-card">
        <div class="panel-header">
          <span class="panel-title" data-i18n="timeCardTitle"></span>
          <div style="display:flex;gap:5px;">
            <button id="btn-sweep-year" class="btn sm"></button>
            <button id="btn-sweep-day" class="btn sm"></button>
            <button id="btn-now" class="btn sm" data-i18n="btnNow"></button>
          </div>
        </div>

        <div class="row-2">
          <div class="field">
            <label data-i18n="labelBaseDate"></label>
            <input id="inp-date" type="date" />
          </div>
          <div class="field">
            <label data-i18n="labelFixedTime"></label>
            <input id="inp-time" type="time" />
          </div>
        </div>

        <div class="field">
          <label>
            <span data-i18n="labelDateSlider"></span>
            <span id="val-date-slider" class="field-val">2026-12-31</span>
          </label>
          <input id="rng-date" type="range" min="0" max="364" step="1" />
        </div>

        <div class="field">
          <label>
            <span data-i18n="labelTimeSlider"></span>
            <span id="val-time-slider" class="field-val">12:00</span>
          </label>
          <input id="rng-time" type="range" min="0" max="1439" step="1" />
        </div>

        <div class="row-2">
          <div class="field">
            <label data-i18n="labelTzMode"></label>
            <select id="sel-tz-mode">
              <option value="browser"></option>
              <option value="auto"></option>
              <option value="manual"></option>
            </select>
          </div>
          <div class="field">
            <label data-i18n="labelTzOffset"></label>
            <select id="sel-tz-offset"></select>
          </div>
        </div>
      </section>

      <!-- Optics, Sun & Camera Card -->
      <section class="panel-card">
        <div class="panel-header">
          <span class="panel-title" data-i18n="opticsCardTitle"></span>
          <button id="btn-auto-frame" class="btn sm" data-i18n="btnAutoFrame"></button>
        </div>

        <div id="sky-theme-block" class="field">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:2px;">
            <label style="margin:0;" data-i18n="labelSceneBg"></label>
            <button id="btn-reset-config" class="btn sm" style="padding:2px 7px;font-size:10.5px;" data-i18n="btnResetConfig"></button>
          </div>
          <input id="bg-file-input" type="file" class="hidden" accept="image/*,.heic,.heif" />
          <div id="bg-grid" class="bg-grid"></div>
        </div>

        <div class="field">
          <label>
            <span data-i18n="labelSunScale"></span>
            <span id="val-sun-scale" class="field-val">3.00x</span>
          </label>
          <input id="rng-sun-scale" type="range" min="1.0" max="6.0" step="0.05" />
        </div>

        <div class="field">
          <label>
            <span data-i18n="labelGlow"></span>
            <span id="val-glow" class="field-val">1.00</span>
          </label>
          <input id="rng-glow" type="range" min="0.2" max="1.8" step="0.05" />
        </div>

        <div class="field">
          <label>
            <span data-i18n="labelTurbidity"></span>
            <span id="val-turbidity" class="field-val">1.00</span>
          </label>
          <input id="rng-turbidity" type="range" min="0.55" max="2.1" step="0.05" />
        </div>

        <div class="field">
          <label>
            <span data-i18n="labelFocal"></span>
            <span id="val-focal" class="field-val">24mm (74°×53°)</span>
          </label>
          <input id="rng-focal" type="range" min="12" max="150" step="1" />
          <div id="focal-presets" class="focal-presets"></div>
        </div>

        <div class="field">
          <label data-i18n="labelSamples"></label>
          <select id="sel-samples">
            <option value="24"></option>
            <option value="36" selected></option>
            <option value="52"></option>
            <option value="73"></option>
          </select>
        </div>

        <div id="roll-block" class="field hidden">
          <label>
            <span data-i18n="labelRoll"></span>
            <span id="val-roll" class="field-val">0.0°</span>
          </label>
          <input id="rng-roll" type="range" min="-25" max="25" step="0.5" value="0" />
        </div>

        <div class="toggle-grid">
          <label class="toggle-item">
            <input id="chk-curve" type="checkbox" checked />
            <span data-i18n="chkCurve"></span>
          </label>
          <label class="toggle-item">
            <input id="chk-labels" type="checkbox" checked />
            <span data-i18n="chkLabels"></span>
          </label>
          <label class="toggle-item">
            <input id="chk-grid" type="checkbox" />
            <span data-i18n="chkGrid"></span>
          </label>
          <label class="toggle-item">
            <input id="chk-below" type="checkbox" checked />
            <span data-i18n="chkBelow"></span>
          </label>
        </div>
      </section>
    </aside>

    <section class="stage" id="stage">
      <canvas id="analemma-canvas"></canvas>

      <div class="hud-top-left">
        <div id="hud-primary" class="hud-primary"></div>
        <div id="hud-secondary" class="hud-secondary"></div>
      </div>

      <div id="hud-spectrum" class="hud-bottom-left">
        <div style="font-size:10.5px;color:#94a3b8;" data-i18n="spectrumTitle"></div>
        <div class="spectrum-bar"></div>
        <div class="spectrum-labels">
          <span id="hud-cct-range">—</span>
          <span id="hud-bright-range">—</span>
        </div>
      </div>

      <div id="hud-hint" class="hud-hint"></div>

      <!-- Annual Motion Playback Timeline Bar -->
      <div class="timeline-bar" id="timeline-bar">
        <div class="timeline-top">
          <div class="timeline-controls">
            <button id="btn-anim-play" class="timeline-btn play-primary"></button>
            <button id="btn-anim-loop" class="timeline-btn is-on"></button>
            <button id="btn-anim-speed" class="timeline-btn">1x</button>
            <div class="timeline-pill-group" id="playback-mode-group">
              <button class="timeline-pill active" data-pmode="static" data-i18n="pmodeStatic"></button>
              <button class="timeline-pill" data-pmode="single" data-i18n="pmodeSingle"></button>
              <button class="timeline-pill" data-pmode="cumulative" data-i18n="pmodeCumulative"></button>
            </div>
          </div>
          <div class="timeline-readout">
            <span id="anim-swatch" class="timeline-swatch"></span>
            <span id="anim-date-readout"></span>
            <span id="anim-metrics-readout" style="color:#94a3b8;"></span>
          </div>
        </div>
        <div class="timeline-track-wrap">
          <input id="rng-year-timeline" type="range" min="0" max="364" step="0.25" value="0" />
          <div id="timeline-ticks" class="timeline-ticks">
            <span></span>
            <span class="season"></span>
            <span class="season"></span>
            <span class="season"></span>
            <span class="season"></span>
            <span></span>
          </div>
        </div>
      </div>

      <div id="sun-tooltip" class="sun-tooltip"></div>

      <div id="stage-drop-overlay" class="stage-drop-overlay">
        <div style="font-size:18px;font-weight:700;color:#fde68a;" data-i18n="dropOverlayTitle"></div>
        <div style="font-size:12px;color:#cbd5e1;" data-i18n="dropOverlaySub"></div>
      </div>

      <div id="video-progress-overlay" class="video-progress-overlay">
        <div class="video-progress-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <span style="font-weight:700;font-size:13px;color:#fde68a;" data-i18n="videoExportTitle"></span>
            <span id="video-progress-text" class="field-val">0%</span>
          </div>
          <div class="video-progress-track">
            <div id="video-progress-fill" class="video-progress-fill"></div>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button id="btn-cancel-video" class="btn sm" data-i18n="videoExportCancel"></button>
          </div>
        </div>
      </div>

      <div id="toast" class="toast"></div>
    </section>
  </main>
`;

// Element refs
const canvas = document.getElementById('analemma-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const stageEl = document.getElementById('stage')!;
const tooltipEl = document.getElementById('sun-tooltip')!;
const toastEl = document.getElementById('toast')!;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const dropzoneEl = document.getElementById('dropzone')!;
const stageDropOverlay = document.getElementById('stage-drop-overlay')!;

const cardPhoto = document.getElementById('card-photo')!;
const photoStatusBadge = document.getElementById('photo-status-badge')!;
const photoMetaBox = document.getElementById('photo-meta-box')!;
const metaGps = document.getElementById('meta-gps')!;
const metaTime = document.getElementById('meta-time')!;
const metaCamera = document.getElementById('meta-camera')!;
const metaSun = document.getElementById('meta-sun')!;
const liveControlsEl = document.getElementById('live-controls')!;
const btnLivePlay = document.getElementById('btn-live-play') as HTMLButtonElement;
const liveScrubber = document.getElementById('live-scrubber') as HTMLInputElement;
const gpsHintBadge = document.getElementById('gps-hint-badge')!;

const inpLat = document.getElementById('inp-lat') as HTMLInputElement;
const inpLon = document.getElementById('inp-lon') as HTMLInputElement;
const inpElev = document.getElementById('inp-elev') as HTMLInputElement;
const inpDate = document.getElementById('inp-date') as HTMLInputElement;
const inpTime = document.getElementById('inp-time') as HTMLInputElement;
const rngDate = document.getElementById('rng-date') as HTMLInputElement;
const valDateSlider = document.getElementById('val-date-slider')!;
const rngTime = document.getElementById('rng-time') as HTMLInputElement;
const valTimeSlider = document.getElementById('val-time-slider')!;
const selTzMode = document.getElementById('sel-tz-mode') as HTMLSelectElement;
const selTzOffset = document.getElementById('sel-tz-offset') as HTMLSelectElement;

const skyThemeBlock = document.getElementById('sky-theme-block')!;
const bgGridEl = document.getElementById('bg-grid')!;
const bgFileInput = document.getElementById('bg-file-input') as HTMLInputElement;
const rollBlock = document.getElementById('roll-block')!;
const rngSunScale = document.getElementById('rng-sun-scale') as HTMLInputElement;
const valSunScale = document.getElementById('val-sun-scale')!;
const rngGlow = document.getElementById('rng-glow') as HTMLInputElement;
const valGlow = document.getElementById('val-glow')!;
const rngTurbidity = document.getElementById('rng-turbidity') as HTMLInputElement;
const valTurbidity = document.getElementById('val-turbidity')!;
const rngFocal = document.getElementById('rng-focal') as HTMLInputElement;
const valFocal = document.getElementById('val-focal')!;
const focalPresetsEl = document.getElementById('focal-presets')!;
const rngRoll = document.getElementById('rng-roll') as HTMLInputElement;
const valRoll = document.getElementById('val-roll')!;
const selSamples = document.getElementById('sel-samples') as HTMLSelectElement;

const chkCurve = document.getElementById('chk-curve') as HTMLInputElement;
const chkLabels = document.getElementById('chk-labels') as HTMLInputElement;
const chkGrid = document.getElementById('chk-grid') as HTMLInputElement;
const chkBelow = document.getElementById('chk-below') as HTMLInputElement;
const chkOcclusion = document.getElementById('chk-occlusion') as HTMLInputElement;
const chkPreserveSun = document.getElementById('chk-preserve-sun') as HTMLInputElement;
const chkHideReticle = document.getElementById('chk-hide-reticle') as HTMLInputElement;

const hudPrimary = document.getElementById('hud-primary')!;
const hudSecondary = document.getElementById('hud-secondary')!;
const hudCctRange = document.getElementById('hud-cct-range')!;
const hudBrightRange = document.getElementById('hud-bright-range')!;
const hudHint = document.getElementById('hud-hint')!;
const btnSweepYear = document.getElementById('btn-sweep-year') as HTMLButtonElement;
const btnSweepDay = document.getElementById('btn-sweep-day') as HTMLButtonElement;
const btnAutoFrame = document.getElementById('btn-auto-frame') as HTMLButtonElement;
const btnAnimPlay = document.getElementById('btn-anim-play') as HTMLButtonElement;
const btnAnimLoop = document.getElementById('btn-anim-loop') as HTMLButtonElement;
const btnAnimSpeed = document.getElementById('btn-anim-speed') as HTMLButtonElement;
const rngYearTimeline = document.getElementById('rng-year-timeline') as HTMLInputElement;
const animSwatch = document.getElementById('anim-swatch')!;
const animDateReadout = document.getElementById('anim-date-readout')!;
const animMetricsReadout = document.getElementById('anim-metrics-readout')!;

// Populate timezone offsets (-12 to +14, including half-hour zones like +5:30)
const TZ_OFFSETS: number[] = [];
for (let h = -12; h <= 14; h++) {
  TZ_OFFSETS.push(h * 60);
  if (h === 5 || h === 9 || h === -3) TZ_OFFSETS.push(h * 60 + (h >= 0 ? 30 : -30));
}
TZ_OFFSETS.sort((a, b) => a - b);
for (const off of TZ_OFFSETS) {
  const opt = document.createElement('option');
  opt.value = String(off);
  opt.textContent = formatTzLabel(off);
  selTzOffset.appendChild(opt);
}

// Toast helper
let toastTimer: number | null = null;
function showToast(msg: string, durationMs = 2800): void {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), durationMs);
}

// Initialize Leaflet Map Picker
mapPicker = new MapPicker({
  container: document.getElementById('map-container')!,
  initialLat: state.latitude,
  initialLon: state.longitude,
  defaultLayer: state.locale === 'zh' ? 'gaode' : 'dark',
  onSelectLocation: (lat, lon) => {
    state.latitude = Number(lat.toFixed(4));
    state.longitude = Number(lon.toFixed(4));
    state.tzOffsetMinutes = resolveTimezoneOffset(state.tzMode, state.longitude, state.tzOffsetMinutes);
    if (state.mode === 'photo' && state.media) {
      state.photoHasGPS = true;
      state.photoGpsSource = 'map';
      state.photoGpsCityId = null;
      refreshPhotoMetaLabels();
      gpsHintBadge.classList.add('hidden');
    }
    syncInputsFromState();
    recomputeAndRender(true);
    scheduleSaveConfig();
  },
  onLayerChange: () => {
    renderMapLayerSwitcher();
  },
});

// Map layer switcher buttons
const layerSwitcherEl = document.getElementById('map-layer-switcher')!;
function renderMapLayerSwitcher(): void {
  layerSwitcherEl.innerHTML = '';
  for (const item of MAP_LAYER_LIST) {
    const btn = document.createElement('button');
    btn.className = `layer-btn ${item.id === mapPicker.getLayer() ? 'active' : ''}`;
    btn.textContent = t().mapLayers[item.id];
    btn.addEventListener('click', () => {
      mapPicker.setLayer(item.id as MapLayerId);
      layerSwitcherEl.querySelectorAll('.layer-btn').forEach((el) => el.classList.remove('active'));
      btn.classList.add('active');
    });
    layerSwitcherEl.appendChild(btn);
  }
}

// Preset city chips
const presetContainer = document.getElementById('preset-cities')!;
function renderPresetCities(): void {
  presetContainer.innerHTML = '';
  for (const city of PRESET_CITIES) {
    const btn = document.createElement('button');
    btn.className = 'chip-btn';
    btn.setAttribute('data-city', city.id);
    const cityLabel = t().cities[city.id] ?? city.id;
    btn.textContent = cityLabel;
    btn.addEventListener('click', () => {
      state.latitude = city.lat;
      state.longitude = city.lon;
      state.elevation = city.elev;
      state.tzOffsetMinutes = resolveTimezoneOffset(state.tzMode, city.lon, state.tzOffsetMinutes);
      mapPicker.setLocation(city.lat, city.lon, true, 6);
      if (state.mode === 'photo' && state.media) {
        state.photoHasGPS = true;
        state.photoGpsSource = 'map';
        state.photoGpsCityId = city.id;
        refreshPhotoMetaLabels();
        gpsHintBadge.classList.add('hidden');
      }
      syncInputsFromState();
      recomputeAndRender(true);
      scheduleSaveConfig();
    });
    presetContainer.appendChild(btn);
  }
}

function syncInputsFromState(): void {
  inpLat.value = state.latitude.toFixed(4);
  inpLon.value = state.longitude.toFixed(4);
  inpElev.value = String(Math.round(state.elevation));
  inpDate.value = state.dateStr;
  inpTime.value = state.timeStr;

  const dateParts = parseDateTimeInputs(state.dateStr, state.timeStr, state.second);
  const maxDayIdx = daysInYear(dateParts.year) - 1;
  rngDate.max = String(maxDayIdx);
  rngYearTimeline.max = String(maxDayIdx);
  const doy = dayOfYearFromParts(dateParts.year, dateParts.month, dateParts.day);
  rngDate.value = String(Math.round(state.playbackMode === 'static' ? doy : state.animDayOfYear));
  valDateSlider.textContent =
    state.playbackMode === 'static'
      ? state.dateStr
      : dateStrFromDayOfYear(dateParts.year, state.animDayOfYear);

  const [hh, mm] = state.timeStr.split(':').map((n) => parseInt(n, 10) || 0);
  rngTime.value = String(hh * 60 + mm);
  valTimeSlider.textContent = `${state.timeStr} (${formatTzLabel(state.tzOffsetMinutes)})`;

  selTzMode.value = state.tzMode;
  // Ensure tz offset option exists
  if (![...selTzOffset.options].some((o) => Number(o.value) === state.tzOffsetMinutes)) {
    const opt = document.createElement('option');
    opt.value = String(state.tzOffsetMinutes);
    opt.textContent = formatTzLabel(state.tzOffsetMinutes);
    selTzOffset.appendChild(opt);
  }
  selTzOffset.value = String(state.tzOffsetMinutes);
  selTzOffset.disabled = state.tzMode !== 'manual';

  rngSunScale.value = String(state.sunScale);
  valSunScale.textContent = `${state.sunScale.toFixed(2)}x`;
  rngGlow.value = String(state.glowIntensity);
  valGlow.textContent = state.glowIntensity.toFixed(2);
  rngTurbidity.value = String(state.turbidity);
  valTurbidity.textContent = state.turbidity.toFixed(2);
  rngFocal.value = String(Math.round(Math.min(150, Math.max(12, state.camera.focalLength35mm))));
  valFocal.textContent = formatFocalFov(state.camera.focalLength35mm);
  focalPresetsEl.querySelectorAll('.chip-btn').forEach((el) => {
    const f = Number(el.getAttribute('data-focal'));
    el.classList.toggle('active', Math.round(state.camera.focalLength35mm) === f);
  });
  rngRoll.value = String(state.camera.roll);
  valRoll.textContent = `${state.camera.roll.toFixed(1)}°`;
  selSamples.value = String(state.sampleCount);

  chkCurve.checked = state.showCurve;
  chkLabels.checked = state.showLabels;
  chkGrid.checked = state.showGrid;
  chkBelow.checked = state.showBelowHorizon;
  chkOcclusion.checked = state.enableOcclusion;
  chkPreserveSun.checked = state.preserveOriginalSun;
  chkHideReticle.checked = state.hidePhotoReticle;

  rngYearTimeline.value = String(state.animDayOfYear);
  btnAnimLoop.classList.toggle('is-on', state.animLoop);
  btnAnimSpeed.textContent = `${state.animSpeed}x`;
  document.querySelectorAll('#playback-mode-group .timeline-pill').forEach((el) => {
    el.classList.toggle('active', el.getAttribute('data-pmode') === state.playbackMode);
  });
}

function buildAnimatedSunState(): AnimatedSunState | null {
  if (state.playbackMode === 'static') return null;
  const parts = parseDateTimeInputs(state.dateStr, state.timeStr, state.second);
  const res = computeContinuousAnalemmaSun({
    year: parts.year,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
    tzOffsetMinutes: state.tzOffsetMinutes,
    dayOfYear: state.animDayOfYear,
    latitude: state.latitude,
    longitude: state.longitude,
    elevation: state.elevation,
  });
  const yearLen = daysInYear(parts.year);
  const day = ((state.animDayOfYear % yearLen) + yearLen) % yearLen;

  return {
    sun: res.sun,
    localDateLabel: res.localDateLabel,
    localFullDateLabel: res.localFullDateLabel,
    yearProgress: day / yearLen,
    trail: res.trail,
  };
}

function refreshPhotoMetaLabels(): void {
  const tr = t();
  if (!state.media) {
    photoStatusBadge.textContent = tr.photoStatusIdle;
    return;
  }

  photoStatusBadge.textContent = state.media.isLivePhoto
    ? tr.photoStatusLiveLoaded
    : tr.photoStatusLoaded;

  if (!state.photoHasGPS || state.photoGpsSource === 'missing') {
    metaGps.textContent = tr.metaGpsMissing;
    metaGps.classList.add('missing');
  } else if (state.photoGpsSource === 'map') {
    const cityName = state.photoGpsCityId ? tr.cities[state.photoGpsCityId] : null;
    metaGps.textContent = cityName
      ? `${cityName} (${state.latitude.toFixed(3)}°, ${state.longitude.toFixed(3)}°)`
      : `${state.latitude.toFixed(4)}°, ${state.longitude.toFixed(4)}° (${tr.metaGpsMapPicked})`;
    metaGps.classList.remove('missing');
  } else {
    metaGps.textContent = `${state.latitude.toFixed(4)}°, ${state.longitude.toFixed(4)}°`;
    metaGps.classList.remove('missing');
  }

  if (state.photoHasTime) {
    metaTime.textContent = `${state.dateStr} ${state.timeStr} (${formatTzLabel(state.tzOffsetMinutes)})`;
    metaTime.classList.remove('missing');
  } else {
    metaTime.textContent = tr.metaTimeMissing;
    metaTime.classList.add('missing');
  }

  const meta = state.media.metadata;
  metaCamera.textContent = [
    meta.cameraModel || meta.cameraMake,
    meta.focalLength35mm
      ? `${Math.round(meta.focalLength35mm)}mm`
      : `${DEFAULT_PHOTO_FOCAL_MM}mm (${tr.metaFocalDefault})`,
  ]
    .filter(Boolean)
    .join(' · ');

  if (state.detectedSun) {
    metaSun.textContent = state.photoSunManual
      ? tr.metaSunManual(Math.round(state.detectedSun.x), Math.round(state.detectedSun.y))
      : tr.metaSunConfidence(
          Math.round(state.detectedSun.x),
          Math.round(state.detectedSun.y),
          Math.round(state.detectedSun.confidence * 100),
        );
  }
}

function applyLocaleToUI(): void {
  const tr = t();
  document.documentElement.lang = state.locale === 'zh' ? 'zh-CN' : 'en';
  document.title = tr.pageTitle;
  toastEl.classList.remove('show');

  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n') as keyof TranslationDict;
    const val = tr[key];
    if (typeof val === 'string') {
      el.textContent = val;
    }
  });

  document.querySelectorAll('#lang-switch .lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-lang') === state.locale);
  });

  // Update <select> option labels
  const tzOptMap: Record<string, string> = {
    browser: tr.tzModeBrowser,
    auto: tr.tzModeAuto,
    manual: tr.tzModeManual,
  };
  for (const opt of Array.from(selTzMode.options)) {
    if (tzOptMap[opt.value]) opt.textContent = tzOptMap[opt.value];
  }
  for (const opt of Array.from(selSamples.options)) {
    const n = Number(opt.value);
    if (tr.sampleOptions[n]) opt.textContent = tr.sampleOptions[n];
  }

  // Timeline ticks & dynamic buttons
  const tickSpans = document.querySelectorAll('#timeline-ticks span');
  tr.timelineTicks.forEach((txt, i) => {
    if (tickSpans[i]) tickSpans[i].textContent = txt;
  });

  btnAnimLoop.textContent = tr.btnAnimLoop;
  btnAnimLoop.title = tr.btnAnimLoopTitle;
  btnAnimSpeed.title = tr.btnAnimSpeedTitle;
  btnAnimPlay.textContent = state.animPlaying ? tr.btnAnimPause : tr.btnAnimPlay;
  btnSweepYear.textContent = state.animPlaying ? tr.btnSweepYearStop : tr.btnSweepYear;
  btnSweepDay.textContent = sweepRafId !== null ? tr.btnSweepDayStop : tr.btnSweepDay;
  btnLivePlay.textContent = state.livePlaying ? tr.btnLivePause : tr.btnLivePlay;

  refreshPhotoMetaLabels();
  renderMapLayerSwitcher();
  renderPresetCities();
  renderBgGrid();
  updateModeUI();
  renderFrame();
}

function updateModeUI(): void {
  const tr = t();
  document.querySelectorAll('.mode-tab').forEach((el) => {
    const m = el.getAttribute('data-mode');
    el.classList.toggle('active', m === state.mode);
  });

  const isPhoto = state.mode === 'photo';
  cardPhoto.classList.toggle('hidden', !isPhoto);
  skyThemeBlock.classList.toggle('hidden', isPhoto);
  rollBlock.classList.toggle('hidden', !isPhoto);
  btnAutoFrame.classList.toggle('hidden', isPhoto);
  canvas.classList.toggle('photo-cursor', isPhoto && Boolean(state.media));

  hudHint.textContent = isPhoto && state.media ? tr.hintPhoto : tr.hintSky;

  setTimeout(() => mapPicker.invalidateSize(), 50);
}

/** Recompute solar positions, camera pose, and trigger canvas redraw */
function recomputeAndRender(refitCamera = false): void {
  const parts = parseDateTimeInputs(state.dateStr, state.timeStr, state.second);
  const baseDateUTC = localPartsToUTCDate(
    parts.year,
    parts.month,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    state.tzOffsetMinutes,
  );

  cachedSamples = generateAnalemmaSamples({
    baseDateUTC,
    tzOffsetMinutes: state.tzOffsetMinutes,
    latitude: state.latitude,
    longitude: state.longitude,
    elevation: state.elevation,
    sampleCount: state.sampleCount,
  });

  cachedCurve = generateAnalemmaCurve({
    baseDateUTC,
    latitude: state.latitude,
    longitude: state.longitude,
    elevation: state.elevation,
  });

  const selected = cachedSamples.find((s) => s.isSelectedDate) ?? cachedSamples[0];
  mapPicker.setSunAzimuth(selected ? selected.sun.azimuth : null);

  if (state.mode === 'photo' && state.media && state.detectedSun && selected) {
    // Analytically solve exact camera pose from the photo's detected sun!
    state.camera = solveCameraFromSingleSun({
      sunAzimuthDeg: selected.sun.azimuth,
      sunElevationDeg: selected.sun.elevation,
      pixelX: state.detectedSun.x,
      pixelY: state.detectedSun.y,
      width: state.media.width,
      height: state.media.height,
      focalLength35mm: state.camera.focalLength35mm,
      rollDeg: state.camera.roll,
    });
  } else if (refitCamera && state.autoFrame) {
    state.camera = autoFrameAnalemma(cachedSamples, state.camera.focalLength35mm, false);
  }

  renderFrame();
}

function getCanvasLogicalSize(): { w: number; h: number; dpr: number } {
  const rect = stageEl.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(300, Math.floor(rect.width));
  const h = Math.max(240, Math.floor(rect.height));
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  return { w, h, dpr };
}

function getActiveSkyBackground(): SkyBackgroundPlate | null {
  if (state.mode === 'photo') return null;
  const custom = customBackgrounds.find((c) => c.id === state.selectedBgId);
  if (custom) return custom.plate;
  return builtinPlateCache.get(state.selectedBgId) ?? null;
}

function loadImageUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

async function ensureBuiltinBackgroundLoaded(id: string): Promise<void> {
  const opt = BUILTIN_BACKGROUNDS.find((b) => b.id === id);
  if (!opt || !opt.url || builtinPlateCache.has(id)) return;
  try {
    const img = await loadImageUrl(opt.url);
    const skyMask = opt.useRidgeMask
      ? buildScenicHorizonMask(img, img.naturalWidth, img.naturalHeight, opt.horizonFrac)
      : null;
    builtinPlateCache.set(id, {
      id,
      image: img,
      skyMask,
      horizonFrac: opt.horizonFrac,
    });
    renderFrame();
  } catch (err) {
    console.warn('Builtin background load failed:', id, err);
  }
}

function selectSkyBackground(id: string): void {
  state.selectedBgId = id;
  const builtin = BUILTIN_BACKGROUNDS.find((b) => b.id === id);
  state.skyTheme = builtin ? builtin.theme : 'photographic';
  renderBgGrid();
  scheduleSaveConfig();
  if (builtin?.url && !builtinPlateCache.has(id)) {
    void ensureBuiltinBackgroundLoaded(id);
  }
  renderFrame();
}

function renderBgGrid(): void {
  const tr = t();
  bgGridEl.innerHTML = '';

  // Builtin scenic & sky themes
  for (const bg of BUILTIN_BACKGROUNDS) {
    const bgLabel = tr.backgrounds[bg.id] ?? bg.label;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `bg-card ${state.selectedBgId === bg.id ? 'active' : ''}`;
    card.title = bgLabel;
    card.setAttribute('data-bg-id', bg.id);

    if (bg.url) {
      const img = document.createElement('img');
      img.src = bg.url;
      img.alt = bgLabel;
      img.loading = 'lazy';
      card.appendChild(img);
    } else if (bg.previewClass) {
      const div = document.createElement('div');
      div.className = bg.previewClass;
      card.appendChild(div);
    }

    const label = document.createElement('span');
    label.className = 'bg-card-label';
    label.textContent = bgLabel;
    card.appendChild(label);

    card.addEventListener('click', () => selectSkyBackground(bg.id));
    bgGridEl.appendChild(card);
  }

  // Persisted user-uploaded custom backgrounds
  for (const custom of customBackgrounds) {
    const card = document.createElement('div');
    card.className = `bg-card ${state.selectedBgId === custom.id ? 'active' : ''}`;
    card.title = custom.name;

    const img = document.createElement('img');
    img.src = custom.objectUrl;
    img.alt = custom.name;
    card.appendChild(img);

    const label = document.createElement('span');
    label.className = 'bg-card-label';
    label.textContent = custom.name;
    card.appendChild(label);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'bg-card-del';
    delBtn.title = tr.delCustomBgTitle;
    delBtn.textContent = '×';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void removeCustomBackground(custom.id);
    });
    card.appendChild(delBtn);

    card.addEventListener('click', () => selectSkyBackground(custom.id));
    bgGridEl.appendChild(card);
  }

  // Upload custom background button card
  const uploadCard = document.createElement('button');
  uploadCard.type = 'button';
  uploadCard.className = 'bg-card upload-card';
  uploadCard.innerHTML = `<span style="font-size:15px;line-height:1;">＋</span><span>${tr.btnUploadBg}</span>`;
  uploadCard.addEventListener('click', () => bgFileInput.click());
  bgGridEl.appendChild(uploadCard);
}

async function handleCustomBackgroundUpload(file: File): Promise<void> {
  try {
    showToast(t().toastBgProcessing);
    let blob: Blob = file;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'heic' || ext === 'heif' || file.type === 'image/heic' || file.type === 'image/heif') {
      const testUrl = URL.createObjectURL(file);
      try {
        await loadImageUrl(testUrl);
      } catch {
        blob = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 });
      } finally {
        URL.revokeObjectURL(testUrl);
      }
    }

    const tempUrl = URL.createObjectURL(blob);
    let img: HTMLImageElement;
    try {
      img = await loadImageUrl(tempUrl);
    } finally {
      URL.revokeObjectURL(tempUrl);
    }

    const optimizedBlob = await optimizeBackgroundImageToBlob(img, 2560);
    const persistedUrl = URL.createObjectURL(optimizedBlob);
    const finalImg = await loadImageUrl(persistedUrl);

    const id = `custom-${Date.now()}`;
    const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 14) || 'Custom BG';
    const skyMask = buildScenicHorizonMask(
      finalImg,
      finalImg.naturalWidth,
      finalImg.naturalHeight,
      0.72,
    );

    await saveCustomBackground({
      id,
      name: cleanName,
      blob: optimizedBlob,
      horizonFrac: 0.72,
      createdAt: Date.now(),
    });

    customBackgrounds.unshift({
      id,
      name: cleanName,
      objectUrl: persistedUrl,
      plate: {
        id,
        image: finalImg,
        skyMask,
        horizonFrac: 0.72,
      },
    });

    selectSkyBackground(id);
    showToast(t().toastBgSaved(cleanName));
  } catch (err) {
    console.error(err);
    showToast(t().toastBgFailed, 3500);
  }
}

async function removeCustomBackground(id: string): Promise<void> {
  const idx = customBackgrounds.findIndex((c) => c.id === id);
  if (idx >= 0) {
    URL.revokeObjectURL(customBackgrounds[idx].objectUrl);
    customBackgrounds.splice(idx, 1);
  }
  await deleteCustomBackground(id).catch(() => {});
  if (state.selectedBgId === id) {
    selectSkyBackground('snow-mountains');
  } else {
    renderBgGrid();
  }
  showToast(t().toastBgDeleted, 1800);
}

async function restoreCustomBackgrounds(): Promise<void> {
  const stored = await listCustomBackgrounds();
  for (const item of stored) {
    try {
      const url = URL.createObjectURL(item.blob);
      const img = await loadImageUrl(url);
      const skyMask = buildScenicHorizonMask(
        img,
        img.naturalWidth,
        img.naturalHeight,
        item.horizonFrac ?? 0.72,
      );
      customBackgrounds.push({
        id: item.id,
        name: item.name,
        objectUrl: url,
        plate: {
          id: item.id,
          image: img,
          skyMask,
          horizonFrac: item.horizonFrac ?? 0.72,
        },
      });
    } catch {
      // Skip corrupted entry
    }
  }

  // Fallback if previously selected custom background was deleted
  const existsBuiltin = BUILTIN_BACKGROUNDS.some((b) => b.id === state.selectedBgId);
  const existsCustom = customBackgrounds.some((c) => c.id === state.selectedBgId);
  if (!existsBuiltin && !existsCustom) {
    state.selectedBgId = 'snow-mountains';
    state.skyTheme = 'photographic';
  }

  renderBgGrid();
  await ensureBuiltinBackgroundLoaded(state.selectedBgId);
  renderFrame();
}

function renderFrame(): void {
  const { w, h, dpr } = getCanvasLogicalSize();
  ctx.save();
  ctx.scale(dpr, dpr);

  const isPhotoActive = state.mode === 'photo' && state.media && state.detectedSun;
  const photoSource =
    isPhotoActive && state.media!.liveVideo && state.livePlaying
      ? state.media!.liveVideo
      : state.media?.image;

  const animatedSun = buildAnimatedSunState();

  const tr = t();
  const result = renderAnalemma(ctx, w, h, {
    samples: cachedSamples,
    denseCurve: cachedCurve,
    camera: state.camera,
    observerElevationM: state.elevation,
    turbidity: state.turbidity,
    sunScale: state.sunScale,
    glowIntensity: state.glowIntensity,
    skyTheme: state.skyTheme,
    skyBackground: getActiveSkyBackground(),
    showCurve: state.showCurve,
    showGrid: state.showGrid,
    showLabels: state.showLabels,
    showBelowHorizon: state.showBelowHorizon,
    activeSampleIndex: hoveredSampleIndex,
    playbackMode: state.playbackMode,
    animatedSun,
    locale: state.locale,
    photoBackdrop:
      isPhotoActive && photoSource
        ? {
            source: photoSource,
            width: state.media!.width,
            height: state.media!.height,
            detectedSun: state.detectedSun!,
            skyMask: state.skyMask,
            enableOcclusion: state.enableOcclusion,
            hideReticle: state.hidePhotoReticle,
            preserveOriginalSun: state.preserveOriginalSun,
          }
        : null,
  });

  ctx.restore();

  lastHits = result.hits;
  lastPhotoRect = result.photoRect;

  // Update timeline readout
  if (animatedSun) {
    const app = computeSolarAppearance(animatedSun.sun.elevation, {
      observerElevationM: state.elevation,
      turbidity: state.turbidity,
      distanceAU: animatedSun.sun.distanceAU,
      apparentDiameterDeg: animatedSun.sun.apparentDiameterDeg,
    });
    const col = app.isAboveHorizon ? rgbCss(app.discColor) : '#64748b';
    animSwatch.style.background = col;
    animSwatch.style.boxShadow = app.isAboveHorizon ? `0 0 8px ${col}` : 'none';
    animDateReadout.textContent = `${animatedSun.localFullDateLabel} ${state.timeStr}`;
    animMetricsReadout.textContent = app.isAboveHorizon
      ? tr.readoutAnimAbove(
          animatedSun.sun.elevation.toFixed(1),
          app.cctKelvin.toLocaleString(),
          Math.round(app.visualBrightness * 100),
        )
      : tr.readoutAnimBelow(animatedSun.sun.elevation.toFixed(1));
  } else {
    animSwatch.style.background = 'linear-gradient(135deg, #fde68a, #ea580c)';
    animSwatch.style.boxShadow = '0 0 6px rgba(245, 158, 11, 0.55)';
    animDateReadout.textContent = tr.readoutStatic(cachedSamples.length);
    animMetricsReadout.textContent = tr.readoutStaticHint;
  }

  // Update HUD telemetry
  const latLabel = `${Math.abs(state.latitude).toFixed(2)}°${state.latitude >= 0 ? 'N' : 'S'}`;
  const lonLabel = `${Math.abs(state.longitude).toFixed(2)}°${state.longitude >= 0 ? 'E' : 'W'}`;
  const modeTag = isPhotoActive
    ? state.media!.isLivePhoto
      ? tr.modeTagLive
      : tr.modeTagPhoto
    : tr.modeTagSky;

  hudPrimary.textContent = `${modeTag} · ${state.dateStr} ${state.timeStr} (${formatTzLabel(state.tzOffsetMinutes)})`;
  hudSecondary.textContent = `${latLabel}, ${lonLabel} · ${tr.hudCameraSummary(
    state.camera.azimuth.toFixed(1),
    state.camera.elevation.toFixed(1),
    Math.round(state.camera.focalLength35mm),
    result.aboveHorizonCount,
    cachedSamples.length,
  )}`;

  if (result.aboveHorizonCount > 0) {
    hudCctRange.textContent = tr.spectrumCct(
      Math.round(result.minCCT).toLocaleString(),
      Math.round(result.maxCCT).toLocaleString(),
    );
    hudBrightRange.textContent = tr.spectrumBright(
      Math.round(result.minBrightness * 100),
      Math.round(result.maxBrightness * 100),
    );
  } else {
    hudCctRange.textContent = tr.spectrumAllBelow;
    hudBrightRange.textContent = tr.spectrumDragHint;
  }
}

// Photo & Live Photo upload pipeline
async function handleMediaUpload(files: File[]): Promise<void> {
  if (files.length === 0) return;

  const tr = t();
  stopLivePlayback();
  if (state.mode === 'sky') {
    captureSkyPrefsSnapshot();
  }
  state.mode = 'photo';
  updateModeUI();
  photoStatusBadge.textContent = tr.photoStatusParsing;
  photoStatusBadge.className = 'badge warn';

  try {
    // Cleanup previous video object URL
    if (state.media?.liveVideoUrl) {
      URL.revokeObjectURL(state.media.liveVideoUrl);
    }

    const loaded = await loadUploadedMedia(files);
    state.media = loaded;

    // Auto-detect sun & sky foreground occlusion mask
    const detected = detectSunInImage(loaded.image, loaded.width, loaded.height);
    state.detectedSun = detected;
    state.skyMask = buildSkyOcclusionMask(
      loaded.image,
      loaded.width,
      loaded.height,
      detected.x,
      detected.y,
    );

    // Apply parsed metadata
    const meta = loaded.metadata;
    state.photoHasGPS = meta.latitude !== undefined && meta.longitude !== undefined;
    state.photoSunManual = false;
    state.photoGpsCityId = null;
    if (state.photoHasGPS) {
      state.photoGpsSource = 'exif';
      state.latitude = Number(meta.latitude!.toFixed(5));
      state.longitude = Number(meta.longitude!.toFixed(5));
      if (meta.elevation !== undefined) state.elevation = meta.elevation;
      mapPicker.setLocation(state.latitude, state.longitude, true, 10);
      gpsHintBadge.classList.add('hidden');
    } else {
      state.photoGpsSource = 'missing';
      gpsHintBadge.classList.remove('hidden');
    }

    state.photoHasTime = Boolean(meta.localDate);
    if (meta.localDate) {
      const ld = meta.localDate;
      state.dateStr = `${ld.year}-${String(ld.month).padStart(2, '0')}-${String(ld.day).padStart(2, '0')}`;
      state.timeStr = `${String(ld.hour).padStart(2, '0')}:${String(ld.minute).padStart(2, '0')}`;
      state.second = ld.second;
      state.animDayOfYear = dayOfYearFromParts(ld.year, ld.month, ld.day);
      if (meta.tzOffsetMinutes !== undefined) {
        state.tzMode = 'manual';
        state.tzOffsetMinutes = meta.tzOffsetMinutes;
      } else {
        state.tzMode = 'browser';
        state.tzOffsetMinutes = getBrowserTimezoneOffsetMinutes();
      }
    } else {
      const now = new Date();
      state.dateStr = formatDateInput(now);
      state.timeStr = formatTimeInput(now);
      state.second = now.getSeconds();
      state.animDayOfYear = dayOfYearFromDate(now);
      state.tzMode = 'browser';
      state.tzOffsetMinutes = getBrowserTimezoneOffsetMinutes();
    }

    if (meta.focalLength35mm) {
      state.camera.focalLength35mm = Math.max(12, Math.min(200, meta.focalLength35mm));
    } else {
      state.camera.focalLength35mm = DEFAULT_PHOTO_FOCAL_MM;
    }
    state.camera.roll = 0;

    // Photo mode defaults to 3.0x sun scale & subtle curve off by default
    state.sunScale = DEFAULT_PHOTO_SUN_SCALE;
    state.showCurve = false;
    state.showBelowHorizon = false;
    state.showLabels = false;

    photoMetaBox.classList.remove('hidden');
    photoStatusBadge.className = loaded.isLivePhoto ? 'badge live' : 'badge ok';
    refreshPhotoMetaLabels();

    // Configure Live Photo controls
    if (loaded.isLivePhoto && loaded.liveVideo) {
      liveControlsEl.classList.remove('hidden');
      liveScrubber.max = String(Math.max(0.1, loaded.liveDurationSec ?? 2.5));
      liveScrubber.value = String(loaded.liveVideo.currentTime || 0.25);
    } else {
      liveControlsEl.classList.add('hidden');
    }

    syncInputsFromState();
    updateModeUI();
    recomputeAndRender(false);

    if (!state.photoHasGPS) {
      showToast(tr.toastPhotoNoGps, 4000);
    } else {
      showToast(loaded.isLivePhoto ? tr.toastLiveLoaded : tr.toastPhotoLoaded);
    }
  } catch (err) {
    console.error(err);
    photoStatusBadge.textContent = t().photoStatusFailed;
    photoStatusBadge.className = 'badge warn';
    showToast(err instanceof Error ? err.message : t().toastPhotoFailed, 4000);
  }
}

function stopLivePlayback(): void {
  state.livePlaying = false;
  btnLivePlay.textContent = t().btnLivePlay;
  btnLivePlay.classList.remove('active-play');
  if (state.media?.liveVideo) {
    state.media.liveVideo.pause();
  }
  if (liveRafId !== null) {
    cancelAnimationFrame(liveRafId);
    liveRafId = null;
  }
}

function startLivePlayback(): void {
  const vid = state.media?.liveVideo;
  if (!vid) return;
  state.livePlaying = true;
  btnLivePlay.textContent = t().btnLivePause;
  btnLivePlay.classList.add('active-play');
  vid.play().catch(() => {});

  const tick = () => {
    if (!state.livePlaying || !state.media?.liveVideo) return;
    liveScrubber.value = String(state.media.liveVideo.currentTime);
    renderFrame();
    liveRafId = requestAnimationFrame(tick);
  };
  liveRafId = requestAnimationFrame(tick);
}

// Annual Analemma Motion Playback Controls (Sky & Photo modes)
function stopAnnualPlayback(): void {
  state.animPlaying = false;
  btnAnimPlay.textContent = t().btnAnimPlay;
  btnSweepYear.textContent = t().btnSweepYear;
  btnSweepYear.classList.remove('active-play');
  if (animRafId !== null) {
    cancelAnimationFrame(animRafId);
    animRafId = null;
  }
}

function startAnnualPlayback(): void {
  stopDaySweep();
  if (state.playbackMode === 'static') {
    state.playbackMode = 'single';
  }
  const parts = parseDateTimeInputs(state.dateStr, state.timeStr, state.second);
  const yearLen = daysInYear(parts.year);
  if (!state.animLoop && state.animDayOfYear >= yearLen - 1.2) {
    state.animDayOfYear = 0;
  }
  state.animPlaying = true;
  btnAnimPlay.textContent = t().btnAnimPause;
  btnSweepYear.textContent = t().btnSweepYearStop;
  btnSweepYear.classList.add('active-play');
  syncInputsFromState();

  let lastTs = performance.now();
  const tick = (ts: number) => {
    if (!state.animPlaying) return;
    const dt = Math.min(0.06, (ts - lastTs) / 1000);
    lastTs = ts;
    const curYear = parseDateTimeInputs(state.dateStr, state.timeStr, state.second).year;
    const maxDay = daysInYear(curYear);
    // 1x speed completes a full year in ~12 seconds (~30.4 days/sec)
    const nextDay = state.animDayOfYear + dt * 30.4 * state.animSpeed;
    if (nextDay >= maxDay) {
      if (state.animLoop) {
        state.animDayOfYear = nextDay % maxDay;
      } else {
        state.animDayOfYear = maxDay - 1;
        rngYearTimeline.value = String(maxDay - 1);
        rngDate.value = String(maxDay - 1);
        const endStr = dateStrFromDayOfYear(curYear, state.animDayOfYear);
        valDateSlider.textContent = endStr;
        if (state.mode === 'sky') {
          state.dateStr = endStr;
          inpDate.value = endStr;
        }
        renderFrame();
        stopAnnualPlayback();
        return;
      }
    } else {
      state.animDayOfYear = nextDay;
    }

    const curDateLabel = dateStrFromDayOfYear(curYear, state.animDayOfYear);
    rngYearTimeline.value = String(state.animDayOfYear);
    rngDate.value = String(Math.round(state.animDayOfYear));
    valDateSlider.textContent = curDateLabel;
    if (state.mode === 'sky') {
      state.dateStr = curDateLabel;
      inpDate.value = curDateLabel;
    }
    const animSun = buildAnimatedSunState();
    if (animSun) {
      mapPicker.setSunAzimuth(animSun.sun.azimuth);
    }
    renderFrame();
    animRafId = requestAnimationFrame(tick);
  };
  animRafId = requestAnimationFrame(tick);
}

btnAnimPlay.addEventListener('click', () => {
  if (state.animPlaying) {
    stopAnnualPlayback();
  } else {
    startAnnualPlayback();
  }
});

btnSweepYear.addEventListener('click', () => {
  if (state.animPlaying) {
    stopAnnualPlayback();
  } else {
    startAnnualPlayback();
  }
});

btnAnimLoop.addEventListener('click', () => {
  state.animLoop = !state.animLoop;
  btnAnimLoop.classList.toggle('is-on', state.animLoop);
  scheduleSaveConfig();
  showToast(state.animLoop ? t().toastLoopOn : t().toastLoopOff, 1800);
});

btnAnimSpeed.addEventListener('click', () => {
  const speeds = [0.5, 1, 2];
  const idx = speeds.indexOf(state.animSpeed);
  state.animSpeed = speeds[(idx + 1) % speeds.length];
  btnAnimSpeed.textContent = `${state.animSpeed}x`;
  scheduleSaveConfig();
});

document.querySelectorAll('#playback-mode-group .timeline-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.getAttribute('data-pmode') as PlaybackDisplayMode;
    state.playbackMode = mode;
    if (mode === 'static') {
      stopAnnualPlayback();
    }
    syncInputsFromState();
    renderFrame();
  });
});

rngYearTimeline.addEventListener('input', () => {
  state.animDayOfYear = parseFloat(rngYearTimeline.value);
  const year = parseDateTimeInputs(state.dateStr, state.timeStr, state.second).year;
  const dateLabel = dateStrFromDayOfYear(year, state.animDayOfYear);
  rngDate.value = String(Math.round(state.animDayOfYear));
  valDateSlider.textContent = dateLabel;
  if (state.mode === 'sky') {
    state.dateStr = dateLabel;
    inpDate.value = dateLabel;
  }
  if (state.playbackMode === 'static') {
    state.playbackMode = 'single';
    syncInputsFromState();
  }
  const animSun = buildAnimatedSunState();
  if (animSun) mapPicker.setSunAzimuth(animSun.sun.azimuth);
  renderFrame();
});

// Language switcher
document.querySelectorAll('#lang-switch .lang-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const lang = btn.getAttribute('data-lang') as Locale;
    if (lang === state.locale) return;
    state.locale = lang;
    applyLocaleToUI();
    savePersistedLocale(lang);
    scheduleSaveConfig();
  });
});

// Event Wiring
document.querySelectorAll('.mode-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.getAttribute('data-mode') as AppMode;
    if (mode === state.mode) return;
    stopLivePlayback();
    if (mode === 'photo') {
      captureSkyPrefsSnapshot();
    } else {
      restoreSkyPrefsSnapshot();
    }
    state.mode = mode;
    syncInputsFromState();
    updateModeUI();
    recomputeAndRender(mode === 'sky');
  });
});

document.getElementById('btn-upload-quick')!.addEventListener('click', () => {
  fileInput.click();
});

dropzoneEl.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', () => {
  const files = fileInput.files ? Array.from(fileInput.files) : [];
  fileInput.value = '';
  if (files.length > 0) void handleMediaUpload(files);
});

// Global drag & drop onto dropzone or canvas stage
for (const target of [dropzoneEl, stageEl]) {
  target.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzoneEl.classList.add('dragover');
    stageDropOverlay.classList.add('active');
  });
  target.addEventListener('dragleave', (e) => {
    if (!target.contains(e.relatedTarget as Node | null)) {
      dropzoneEl.classList.remove('dragover');
      stageDropOverlay.classList.remove('active');
    }
  });
  target.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzoneEl.classList.remove('dragover');
    stageDropOverlay.classList.remove('active');
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0) void handleMediaUpload(files);
  });
}

// Live Photo playback & frame scrubbing
btnLivePlay.addEventListener('click', () => {
  if (state.livePlaying) stopLivePlayback();
  else startLivePlayback();
});

liveScrubber.addEventListener('input', () => {
  const vid = state.media?.liveVideo;
  if (!vid || !state.media) return;
  stopLivePlayback();
  const t = parseFloat(liveScrubber.value);
  const onSeeked = () => {
    vid.removeEventListener('seeked', onSeeked);
    const frame = captureVideoFrame(vid);
    state.media!.image = frame;
    if (state.detectedSun) {
      state.skyMask = buildSkyOcclusionMask(
        frame,
        state.media!.width,
        state.media!.height,
        state.detectedSun.x,
        state.detectedSun.y,
      );
    }
    renderFrame();
  };
  vid.addEventListener('seeked', onSeeked);
  vid.currentTime = t;
});

document.getElementById('btn-redetect-sun')!.addEventListener('click', () => {
  if (!state.media) return;
  const detected = detectSunInImage(state.media.image, state.media.width, state.media.height);
  state.detectedSun = detected;
  state.skyMask = buildSkyOcclusionMask(
    state.media.image,
    state.media.width,
    state.media.height,
    detected.x,
    detected.y,
  );
  state.photoSunManual = false;
  refreshPhotoMetaLabels();
  recomputeAndRender(false);
  showToast(t().toastSunRedetected);
});

document.getElementById('btn-clear-photo')!.addEventListener('click', () => {
  stopLivePlayback();
  if (state.media?.liveVideoUrl) URL.revokeObjectURL(state.media.liveVideoUrl);
  state.media = null;
  state.detectedSun = null;
  state.skyMask = null;
  photoMetaBox.classList.add('hidden');
  gpsHintBadge.classList.add('hidden');
  photoStatusBadge.textContent = t().photoStatusIdle;
  photoStatusBadge.className = 'badge';
  restoreSkyPrefsSnapshot();
  state.mode = 'sky';
  syncInputsFromState();
  updateModeUI();
  recomputeAndRender(true);
});

// Location inputs
const onCoordChange = () => {
  const lat = parseFloat(inpLat.value);
  const lon = parseFloat(inpLon.value);
  const elev = parseFloat(inpElev.value);
  if (Number.isFinite(lat)) state.latitude = Math.max(-89.9, Math.min(89.9, lat));
  if (Number.isFinite(lon)) state.longitude = Math.max(-180, Math.min(180, lon));
  if (Number.isFinite(elev)) state.elevation = Math.max(-200, Math.min(8850, elev));
  state.tzOffsetMinutes = resolveTimezoneOffset(state.tzMode, state.longitude, state.tzOffsetMinutes);
  mapPicker.setLocation(state.latitude, state.longitude, true);
  syncInputsFromState();
  recomputeAndRender(true);
  scheduleSaveConfig();
};
inpLat.addEventListener('change', onCoordChange);
inpLon.addEventListener('change', onCoordChange);
inpElev.addEventListener('change', onCoordChange);

// Browser geolocation
document.getElementById('btn-geolocate')!.addEventListener('click', () => {
  if (!navigator.geolocation) {
    showToast(t().toastGeoUnsupported);
    return;
  }
  showToast(t().toastGeoFetching);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.latitude = Number(pos.coords.latitude.toFixed(4));
      state.longitude = Number(pos.coords.longitude.toFixed(4));
      if (pos.coords.altitude !== null) state.elevation = Math.round(pos.coords.altitude);
      state.tzOffsetMinutes = resolveTimezoneOffset(state.tzMode, state.longitude, state.tzOffsetMinutes);
      mapPicker.setLocation(state.latitude, state.longitude, true, 10);
      syncInputsFromState();
      recomputeAndRender(true);
      scheduleSaveConfig();
      showToast(t().toastGeoSuccess(state.latitude.toFixed(3), state.longitude.toFixed(3)));
    },
    () => showToast(t().toastGeoDenied),
    { timeout: 8000 },
  );
});

// Time & timezone controls
inpDate.addEventListener('change', () => {
  state.dateStr = inpDate.value;
  const parts = parseDateTimeInputs(state.dateStr, state.timeStr, state.second);
  state.animDayOfYear = dayOfYearFromParts(parts.year, parts.month, parts.day);
  syncInputsFromState();
  recomputeAndRender(false);
});

rngDate.addEventListener('input', () => {
  stopAnnualPlayback();
  const dayIdx = parseInt(rngDate.value, 10) || 0;
  const year = parseDateTimeInputs(state.dateStr, state.timeStr, state.second).year;
  const newDateStr = dateStrFromDayOfYear(year, dayIdx);
  state.animDayOfYear = dayIdx;
  rngYearTimeline.value = String(dayIdx);
  valDateSlider.textContent = newDateStr;

  if (state.mode === 'photo') {
    // In photo mode, preserve capture date's solved camera pose while gliding the predicted sun
    if (state.playbackMode === 'static') {
      state.playbackMode = 'single';
      syncInputsFromState();
    }
    const animSun = buildAnimatedSunState();
    if (animSun) mapPicker.setSunAzimuth(animSun.sun.azimuth);
    renderFrame();
  } else {
    state.dateStr = newDateStr;
    inpDate.value = newDateStr;
    if (state.playbackMode === 'static') {
      recomputeAndRender(false);
    } else {
      const animSun = buildAnimatedSunState();
      if (animSun) mapPicker.setSunAzimuth(animSun.sun.azimuth);
      renderFrame();
    }
  }
});

inpTime.addEventListener('change', () => {
  state.timeStr = inpTime.value;
  state.second = 0;
  syncInputsFromState();
  recomputeAndRender(true);
});

rngTime.addEventListener('input', () => {
  const totalMin = parseInt(rngTime.value, 10);
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  state.timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  state.second = 0;
  inpTime.value = state.timeStr;
  valTimeSlider.textContent = `${state.timeStr} (${formatTzLabel(state.tzOffsetMinutes)})`;
  recomputeAndRender(true);
});

document.getElementById('btn-now')!.addEventListener('click', () => {
  const now = new Date();
  state.dateStr = formatDateInput(now);
  state.timeStr = formatTimeInput(now);
  state.second = now.getSeconds();
  state.animDayOfYear = dayOfYearFromDate(now);
  syncInputsFromState();
  recomputeAndRender(true);
});

// Sweep through the day animation
function stopDaySweep(): void {
  if (sweepRafId !== null) {
    cancelAnimationFrame(sweepRafId);
    sweepRafId = null;
  }
  btnSweepDay.textContent = t().btnSweepDay;
  btnSweepDay.classList.remove('active-play');
}

btnSweepDay.addEventListener('click', () => {
  if (sweepRafId !== null) {
    stopDaySweep();
    return;
  }
  stopAnnualPlayback();
  btnSweepDay.textContent = t().btnSweepDayStop;
  btnSweepDay.classList.add('active-play');
  let curMin = parseInt(rngTime.value, 10);
  let lastTs = performance.now();

  const step = (ts: number) => {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    curMin = (curMin + dt * 55) % 1440; // ~26 seconds for full 24h cycle
    const mInt = Math.floor(curMin);
    const hh = Math.floor(mInt / 60);
    const mm = mInt % 60;
    state.timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    state.second = 0;
    rngTime.value = String(mInt);
    inpTime.value = state.timeStr;
    valTimeSlider.textContent = `${state.timeStr} (${formatTzLabel(state.tzOffsetMinutes)})`;
    recomputeAndRender(true);
    sweepRafId = requestAnimationFrame(step);
  };
  sweepRafId = requestAnimationFrame(step);
});

selTzMode.addEventListener('change', () => {
  state.tzMode = selTzMode.value as TimezoneMode;
  state.tzOffsetMinutes = resolveTimezoneOffset(state.tzMode, state.longitude, state.tzOffsetMinutes);
  syncInputsFromState();
  recomputeAndRender(true);
  scheduleSaveConfig();
});

selTzOffset.addEventListener('change', () => {
  state.tzOffsetMinutes = parseInt(selTzOffset.value, 10);
  syncInputsFromState();
  recomputeAndRender(true);
  scheduleSaveConfig();
});

// Custom background upload & config reset
bgFileInput.addEventListener('change', () => {
  const f = bgFileInput.files?.[0];
  bgFileInput.value = '';
  if (f) void handleCustomBackgroundUpload(f);
});

document.getElementById('btn-reset-config')!.addEventListener('click', () => {
  clearPersistedConfig();
  state.latitude = 30.2741;
  state.longitude = 120.1551;
  state.elevation = 20;
  state.tzMode = 'browser';
  state.tzOffsetMinutes = getBrowserTimezoneOffsetMinutes();
  state.sampleCount = 36;
  state.sunScale = DEFAULT_SKY_SUN_SCALE;
  state.glowIntensity = 1.0;
  state.turbidity = 1.0;
  state.camera.focalLength35mm = DEFAULT_SKY_FOCAL_MM;
  state.showCurve = true;
  state.showGrid = false;
  state.showLabels = true;
  state.showBelowHorizon = true;
  state.animLoop = true;
  state.animSpeed = 1;
  state.selectedBgId = 'snow-mountains';
  state.skyTheme = 'photographic';
  state.autoFrame = true;
  mapPicker.setLocation(state.latitude, state.longitude, true, 5);
  syncInputsFromState();
  renderBgGrid();
  void ensureBuiltinBackgroundLoaded('snow-mountains');
  recomputeAndRender(true);
  showToast(t().toastConfigReset);
});

rngSunScale.addEventListener('input', () => {
  state.sunScale = parseFloat(rngSunScale.value);
  valSunScale.textContent = `${state.sunScale.toFixed(2)}x`;
  renderFrame();
  scheduleSaveConfig();
});

rngGlow.addEventListener('input', () => {
  state.glowIntensity = parseFloat(rngGlow.value);
  valGlow.textContent = state.glowIntensity.toFixed(2);
  renderFrame();
  scheduleSaveConfig();
});

rngTurbidity.addEventListener('input', () => {
  state.turbidity = parseFloat(rngTurbidity.value);
  valTurbidity.textContent = state.turbidity.toFixed(2);
  renderFrame();
  scheduleSaveConfig();
});

// Populate focal length quick presets
for (const f of FOCAL_PRESETS) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chip-btn';
  btn.setAttribute('data-focal', String(f));
  btn.textContent = `${f}mm`;
  btn.addEventListener('click', () => {
    state.camera.focalLength35mm = f;
    syncInputsFromState();
    recomputeAndRender(false);
    scheduleSaveConfig();
  });
  focalPresetsEl.appendChild(btn);
}

rngFocal.addEventListener('input', () => {
  state.camera.focalLength35mm = parseFloat(rngFocal.value);
  syncInputsFromState();
  recomputeAndRender(false);
  scheduleSaveConfig();
});

rngRoll.addEventListener('input', () => {
  state.camera.roll = parseFloat(rngRoll.value);
  valRoll.textContent = `${state.camera.roll.toFixed(1)}°`;
  recomputeAndRender(false);
});

selSamples.addEventListener('change', () => {
  state.sampleCount = parseInt(selSamples.value, 10);
  recomputeAndRender(false);
  scheduleSaveConfig();
});

btnAutoFrame.addEventListener('click', () => {
  state.autoFrame = true;
  state.camera = autoFrameAnalemma(cachedSamples, state.camera.focalLength35mm, true);
  syncInputsFromState();
  renderFrame();
  scheduleSaveConfig();
});

chkCurve.addEventListener('change', () => {
  state.showCurve = chkCurve.checked;
  renderFrame();
  scheduleSaveConfig();
});
chkLabels.addEventListener('change', () => {
  state.showLabels = chkLabels.checked;
  renderFrame();
  scheduleSaveConfig();
});
chkGrid.addEventListener('change', () => {
  state.showGrid = chkGrid.checked;
  renderFrame();
  scheduleSaveConfig();
});
chkBelow.addEventListener('change', () => {
  state.showBelowHorizon = chkBelow.checked;
  renderFrame();
  scheduleSaveConfig();
});
chkOcclusion.addEventListener('change', () => {
  state.enableOcclusion = chkOcclusion.checked;
  renderFrame();
});
chkPreserveSun.addEventListener('change', () => {
  state.preserveOriginalSun = chkPreserveSun.checked;
  renderFrame();
});
chkHideReticle.addEventListener('change', () => {
  state.hidePhotoReticle = chkHideReticle.checked;
  renderFrame();
});

// Canvas Interactions:
// - Sky Mode: drag to pan camera, wheel to zoom focal length, double-click to auto-frame
// - Photo Mode: click or drag to fine-tune exact sun center pixel
let isDraggingCanvas = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartAz = 0;
let dragStartAlt = 0;

function updatePhotoSunFromCanvasPoint(canvasX: number, canvasY: number): void {
  if (!state.media || !lastPhotoRect) return;
  const rx = (canvasX - lastPhotoRect.x) / lastPhotoRect.w;
  const ry = (canvasY - lastPhotoRect.y) / lastPhotoRect.h;
  if (rx < 0 || rx > 1 || ry < 0 || ry > 1) return;

  const px = rx * state.media.width;
  const py = ry * state.media.height;
  state.detectedSun = samplePhotoSunAt(state.media.image, state.media.width, state.media.height, px, py);
  state.photoSunManual = true;
  refreshPhotoMetaLabels();
  recomputeAndRender(false);
}

canvas.addEventListener('pointerdown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const cx = e.clientX - rect.left;
  const cy = e.clientY - rect.top;

  isDraggingCanvas = true;
  canvas.setPointerCapture(e.pointerId);

  if (state.mode === 'photo' && state.media) {
    updatePhotoSunFromCanvasPoint(cx, cy);
  } else {
    state.autoFrame = false;
    dragStartX = cx;
    dragStartY = cy;
    dragStartAz = state.camera.azimuth;
    dragStartAlt = state.camera.elevation;
  }
});

canvas.addEventListener('pointermove', (e) => {
  const rect = canvas.getBoundingClientRect();
  const cx = e.clientX - rect.left;
  const cy = e.clientY - rect.top;

  if (isDraggingCanvas) {
    if (state.mode === 'photo' && state.media) {
      updatePhotoSunFromCanvasPoint(cx, cy);
    } else {
      const sensitivity = (45 / Math.max(12, state.camera.focalLength35mm)) * 0.14;
      const dx = cx - dragStartX;
      const dy = cy - dragStartY;
      state.camera.azimuth = (((dragStartAz - dx * sensitivity) % 360) + 360) % 360;
      state.camera.elevation = Math.max(-65, Math.min(84, dragStartAlt + dy * sensitivity));
      renderFrame();
    }
    tooltipEl.classList.remove('visible');
    return;
  }

  // Hit-test rendered suns for hover tooltip
  let nearest: RenderedSunHit | null = null;
  let bestDist = Infinity;
  for (const hit of lastHits) {
    const d = Math.hypot(cx - hit.x, cy - hit.y);
    const hitR = Math.max(hit.radius + 7, 14);
    if (d <= hitR && d < bestDist) {
      bestDist = d;
      nearest = hit;
    }
  }

  if (nearest) {
    if (hoveredSampleIndex !== nearest.sample.index) {
      hoveredSampleIndex = nearest.sample.index;
      renderFrame();
    }
    const tr = t();
    const s = nearest.sample;
    const app = nearest.appearance;
    const swatchCss = rgbCss(app.discColor);
    const tag = s.seasonKey
      ? ` · ${tr.seasons[s.seasonKey]}`
      : s.isSelectedDate
        ? ` · ${tr.selectedDateTag}`
        : '';
    const statusText = app.isAboveHorizon
      ? `${app.cctKelvin.toLocaleString()} K`
      : tr.belowHorizonFull;
    const brightText = app.isAboveHorizon
      ? `${Math.round(app.visualBrightness * 100)}% (AM ${app.airMass.toFixed(1)})`
      : tr.ttNotVisible;

    tooltipEl.innerHTML = `
      <div class="tt-header">
        <span class="tt-date"><span class="tt-swatch" style="background:${swatchCss};box-shadow:0 0 8px ${swatchCss};"></span>${s.localFullDateLabel}${tag}</span>
      </div>
      <div class="tt-row"><span>${tr.ttAltAz}</span><span>${s.sun.elevation.toFixed(2)}° / ${s.sun.azimuth.toFixed(1)}°</span></div>
      <div class="tt-row"><span>${tr.ttCct}</span><span>${statusText}</span></div>
      <div class="tt-row"><span>${tr.ttBrightAm}</span><span>${brightText}</span></div>
      <div class="tt-row"><span>${tr.ttDistDiam}</span><span>${s.sun.distanceAU.toFixed(4)} AU · ${(s.sun.apparentDiameterDeg * 60).toFixed(1)}′</span></div>
    `;

    const ttW = 220;
    const ttH = 128;
    const left = cx + 16 + ttW > rect.width ? cx - ttW - 14 : cx + 16;
    const top = cy + 16 + ttH > rect.height ? cy - ttH - 14 : cy + 16;
    tooltipEl.style.left = `${Math.max(8, left)}px`;
    tooltipEl.style.top = `${Math.max(8, top)}px`;
    tooltipEl.classList.add('visible');
  } else {
    tooltipEl.classList.remove('visible');
    if (hoveredSampleIndex !== null) {
      hoveredSampleIndex = null;
      renderFrame();
    }
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (!isDraggingCanvas) return;
  isDraggingCanvas = false;
  canvas.releasePointerCapture(e.pointerId);
  // Rebuild sky occlusion mask around new sun center if photo was adjusted
  if (state.mode === 'photo' && state.media && state.detectedSun) {
    state.skyMask = buildSkyOcclusionMask(
      state.media.image,
      state.media.width,
      state.media.height,
      state.detectedSun.x,
      state.detectedSun.y,
    );
    renderFrame();
  }
});

canvas.addEventListener('pointerleave', () => {
  tooltipEl.classList.remove('visible');
  if (hoveredSampleIndex !== null) {
    hoveredSampleIndex = null;
    renderFrame();
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    if (state.mode === 'photo') return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -2 : 2;
    state.camera.focalLength35mm = Math.max(12, Math.min(150, state.camera.focalLength35mm + delta));
    syncInputsFromState();
    renderFrame();
    scheduleSaveConfig();
  },
  { passive: false },
);

canvas.addEventListener('dblclick', () => {
  if (state.mode === 'sky') {
    state.autoFrame = true;
    state.camera = autoFrameAnalemma(cachedSamples, state.camera.focalLength35mm, true);
    syncInputsFromState();
    renderFrame();
  }
});

const btnExportVideo = document.getElementById('btn-export-video') as HTMLButtonElement;
const exportDropdown = document.getElementById('export-dropdown')!;
const videoProgressOverlay = document.getElementById('video-progress-overlay')!;
const videoProgressFill = document.getElementById('video-progress-fill')!;
const videoProgressText = document.getElementById('video-progress-text')!;
const btnCancelVideo = document.getElementById('btn-cancel-video') as HTMLButtonElement;

// Export MP4 Video Menu & Pipeline
let activeVideoAbort: AbortController | null = null;

btnExportVideo.addEventListener('click', (e) => {
  e.stopPropagation();
  exportDropdown.classList.toggle('open');
});

document.addEventListener('click', (e) => {
  if (!exportDropdown.contains(e.target as Node) && e.target !== btnExportVideo) {
    exportDropdown.classList.remove('open');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    exportDropdown.classList.remove('open');
  }
});

btnCancelVideo.addEventListener('click', () => {
  activeVideoAbort?.abort();
});

const SEASONAL_CHECK_DATES: ReadonlyArray<readonly [number, number]> = [
  [3, 20],
  [6, 21],
  [9, 22],
  [12, 21],
];

function computeDaylightMinuteRange(year: number): [number, number] {
  let firstVis = -1;
  let lastVis = -1;
  for (let m = 0; m < 1440; m += 15) {
    const hh = Math.floor(m / 60);
    const mm = m % 60;
    let anyAbove = false;
    for (const [mon, day] of SEASONAL_CHECK_DATES) {
      const utc = localPartsToUTCDate(year, mon, day, hh, mm, 0, state.tzOffsetMinutes);
      const sun = computeSunPosition(utc, state.latitude, state.longitude, {
        elevation: state.elevation,
      });
      if (sun.elevation > -2.5) {
        anyAbove = true;
        break;
      }
    }
    if (anyAbove) {
      if (firstVis < 0) firstVis = m;
      lastVis = m;
    }
  }
  if (firstVis < 0 || lastVis - firstVis < 60 || (firstVis === 0 && lastVis >= 1410)) {
    return [0, 1439];
  }
  return [Math.max(0, firstVis - 25), Math.min(1439, lastVis + 25)];
}

function computePhotoSweepMinuteRange(
  year: number,
  captureMin: number,
  cam: CameraParams,
  width: number,
  height: number,
): [number, number] {
  const basis = buildCameraBasis(cam, width, height);
  let firstInFrame = -1;
  let lastInFrame = -1;
  for (let m = 0; m < 1440; m += 10) {
    const hh = Math.floor(m / 60);
    const mm = m % 60;
    let anyVisible = false;
    for (const [mon, day] of SEASONAL_CHECK_DATES) {
      const utc = localPartsToUTCDate(year, mon, day, hh, mm, 0, state.tzOffsetMinutes);
      const sun = computeSunPosition(utc, state.latitude, state.longitude, {
        elevation: state.elevation,
      });
      if (sun.elevation > -2.0) {
        const proj = projectAzAlt(sun.azimuth, sun.elevation, basis, width, height);
        if (proj.inFront && proj.inFrame) {
          anyVisible = true;
          break;
        }
      }
    }
    if (anyVisible) {
      if (firstInFrame < 0) firstInFrame = m;
      lastInFrame = m;
    }
  }
  if (firstInFrame >= 0 && lastInFrame - firstInFrame >= 40) {
    return [Math.max(0, firstInFrame - 15), Math.min(1439, lastInFrame + 15)];
  }
  const [dlStart, dlEnd] = computeDaylightMinuteRange(year);
  return [Math.max(dlStart, captureMin - 90), Math.min(dlEnd, captureMin + 90)];
}

async function handleExportVideo(kind: VideoExportKind): Promise<void> {
  exportDropdown.classList.remove('open');
  if (activeVideoAbort) return;

  stopAnnualPlayback();
  stopDaySweep();
  stopLivePlayback();

  const tr = t();
  const isPhoto = state.mode === 'photo' && Boolean(state.media) && Boolean(state.detectedSun);

  let outW = 1280;
  let outH = 720;
  if (isPhoto && state.media) {
    const scale = Math.min(1, 1280 / Math.max(state.media.width, state.media.height));
    outW = Math.round(state.media.width * scale);
    outH = Math.round(state.media.height * scale);
  }

  const parts = parseDateTimeInputs(state.dateStr, state.timeStr, state.second);
  const yearLen = daysInYear(parts.year);
  const latLabel = `${Math.abs(state.latitude).toFixed(2)}°${state.latitude >= 0 ? 'N' : 'S'}`;
  const lonLabel = `${Math.abs(state.longitude).toFixed(2)}°${state.longitude >= 0 ? 'E' : 'W'}`;
  const tzLabel = formatTzLabel(state.tzOffsetMinutes);
  const photoBackdrop =
    isPhoto && state.media && state.detectedSun
      ? {
          source: state.media.image,
          width: state.media.width,
          height: state.media.height,
          detectedSun: state.detectedSun,
          skyMask: state.skyMask,
          enableOcclusion: state.enableOcclusion,
          hideReticle: true,
          preserveOriginalSun: state.preserveOriginalSun,
        }
      : null;

  const captureMin = parts.hour * 60 + parts.minute;
  const [dayStartMin, dayEndMin] =
    kind === 'day-sweep'
      ? isPhoto && state.media
        ? computePhotoSweepMinuteRange(parts.year, captureMin, state.camera, state.media.width, state.media.height)
        : computeDaylightMinuteRange(parts.year)
      : [0, 1439];

  const abortCtrl = new AbortController();
  activeVideoAbort = abortCtrl;
  btnExportVideo.disabled = true;
  videoProgressFill.style.width = '0%';
  videoProgressText.textContent = tr.videoExportProgress(0, 0, 240);
  videoProgressOverlay.classList.add('active');

  try {
    const result = await exportAnalemmaVideo({
      width: outW,
      height: outH,
      fps: 30,
      durationSec: 8,
      bitrate: 6_500_000,
      signal: abortCtrl.signal,
      onProgress: (p, cur, total) => {
        const pct = Math.round(p * 100);
        videoProgressFill.style.width = `${pct}%`;
        videoProgressText.textContent = tr.videoExportProgress(pct, cur, total);
      },
      renderFrame: (vctx, _frameIdx, _totalFrames, frac) => {
        const vw = vctx.canvas.width;
        const vh = vctx.canvas.height;

        if (kind === 'day-sweep') {
          const curMin = dayStartMin + frac * (dayEndMin - dayStartMin);
          const hh = Math.floor(curMin / 60) % 24;
          const mm = Math.floor(curMin % 60);
          const ss = Math.floor((curMin * 60) % 60);
          const timeLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
          const baseUTC = localPartsToUTCDate(
            parts.year,
            parts.month,
            parts.day,
            hh,
            mm,
            ss,
            state.tzOffsetMinutes,
          );
          const frameSamples = generateAnalemmaSamples({
            baseDateUTC: baseUTC,
            tzOffsetMinutes: state.tzOffsetMinutes,
            latitude: state.latitude,
            longitude: state.longitude,
            elevation: state.elevation,
            sampleCount: state.sampleCount,
          });
          const frameCurve = generateAnalemmaCurve({
            baseDateUTC: baseUTC,
            latitude: state.latitude,
            longitude: state.longitude,
            elevation: state.elevation,
          });

          let frameCam = state.camera;
          if (!isPhoto && state.autoFrame) {
            frameCam = autoFrameAnalemma(frameSamples, state.camera.focalLength35mm, false);
          }

          renderAnalemma(vctx, vw, vh, {
            samples: frameSamples,
            denseCurve: frameCurve,
            camera: frameCam,
            observerElevationM: state.elevation,
            turbidity: state.turbidity,
            sunScale: state.sunScale,
            glowIntensity: state.glowIntensity,
            skyTheme: state.skyTheme,
            skyBackground: getActiveSkyBackground(),
            showCurve: state.showCurve,
            showGrid: state.showGrid,
            showLabels: state.showLabels,
            showBelowHorizon: state.showBelowHorizon,
            activeSampleIndex: null,
            playbackMode: 'static',
            animatedSun: null,
            locale: state.locale,
            photoBackdrop,
            watermarkText: `Analemma · ${latLabel}, ${lonLabel} · ${state.dateStr} ${timeLabel} ${tzLabel} · f=${Math.round(frameCam.focalLength35mm)}mm`,
          });
        } else {
          // Date Slider annual video ('year-single' or 'year-cumulative')
          const dayOfYear = frac * (yearLen - 1);
          const res = computeContinuousAnalemmaSun({
            year: parts.year,
            hour: parts.hour,
            minute: parts.minute,
            second: parts.second,
            tzOffsetMinutes: state.tzOffsetMinutes,
            dayOfYear,
            latitude: state.latitude,
            longitude: state.longitude,
            elevation: state.elevation,
          });
          const animatedSun: AnimatedSunState = {
            sun: res.sun,
            localDateLabel: res.localDateLabel,
            localFullDateLabel: res.localFullDateLabel,
            yearProgress: dayOfYear / yearLen,
            trail: res.trail,
          };

          renderAnalemma(vctx, vw, vh, {
            samples: cachedSamples,
            denseCurve: cachedCurve,
            camera: state.camera,
            observerElevationM: state.elevation,
            turbidity: state.turbidity,
            sunScale: state.sunScale,
            glowIntensity: state.glowIntensity,
            skyTheme: state.skyTheme,
            skyBackground: getActiveSkyBackground(),
            showCurve: state.showCurve,
            showGrid: state.showGrid,
            showLabels: state.showLabels,
            showBelowHorizon: state.showBelowHorizon,
            activeSampleIndex: null,
            playbackMode: kind === 'year-cumulative' ? 'cumulative' : 'single',
            animatedSun,
            locale: state.locale,
            photoBackdrop,
            watermarkText: `Analemma · ${latLabel}, ${lonLabel} · ${res.localFullDateLabel} ${state.timeStr} ${tzLabel} · f=${Math.round(state.camera.focalLength35mm)}mm`,
          });
        }
      },
    });

    const url = URL.createObjectURL(result.blob);
    const link = document.createElement('a');
    link.download = `analemma-${kind}-${state.dateStr}-${state.timeStr.replace(':', '')}.${result.extension}`;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(tr.toastVideoExported(result.width, result.height, result.extension));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      showToast(tr.toastVideoCancelled, 2000);
    } else {
      console.error('Video export error:', err);
      showToast(tr.toastVideoFailed, 4000);
    }
  } finally {
    activeVideoAbort = null;
    btnExportVideo.disabled = false;
    videoProgressOverlay.classList.remove('active');
  }
}

exportDropdown.querySelectorAll<HTMLButtonElement>('.export-menu-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    const kind = btn.getAttribute('data-vkind') as VideoExportKind;
    if (kind) void handleExportVideo(kind);
  });
});

// High-Resolution PNG Export
document.getElementById('btn-export')!.addEventListener('click', () => {
  const exportCanvas = document.createElement('canvas');
  let outW = 2400;
  let outH = 1600;
  const isPhoto = state.mode === 'photo' && state.media && state.detectedSun;

  if (isPhoto) {
    const scale = Math.min(1, 3200 / Math.max(state.media!.width, state.media!.height));
    outW = Math.round(state.media!.width * scale);
    outH = Math.round(state.media!.height * scale);
  }

  exportCanvas.width = outW;
  exportCanvas.height = outH;
  const ectx = exportCanvas.getContext('2d')!;

  const latLabel = `${Math.abs(state.latitude).toFixed(2)}°${state.latitude >= 0 ? 'N' : 'S'}`;
  const lonLabel = `${Math.abs(state.longitude).toFixed(2)}°${state.longitude >= 0 ? 'E' : 'W'}`;
  const wm = `Analemma · ${latLabel}, ${lonLabel} · ${state.timeStr} ${formatTzLabel(state.tzOffsetMinutes)} · f=${Math.round(state.camera.focalLength35mm)}mm`;

  renderAnalemma(ectx, outW, outH, {
    samples: cachedSamples,
    denseCurve: cachedCurve,
    camera: state.camera,
    observerElevationM: state.elevation,
    turbidity: state.turbidity,
    sunScale: state.sunScale,
    glowIntensity: state.glowIntensity,
    skyTheme: state.skyTheme,
    skyBackground: getActiveSkyBackground(),
    showCurve: state.showCurve,
    showGrid: state.showGrid,
    showLabels: state.showLabels,
    showBelowHorizon: state.showBelowHorizon,
    activeSampleIndex: null,
    playbackMode: state.playbackMode,
    animatedSun: buildAnimatedSunState(),
    locale: state.locale,
    photoBackdrop: isPhoto
      ? {
          source: state.media!.image,
          width: state.media!.width,
          height: state.media!.height,
          detectedSun: state.detectedSun!,
          skyMask: state.skyMask,
          enableOcclusion: state.enableOcclusion,
          hideReticle: true,
          preserveOriginalSun: state.preserveOriginalSun,
        }
      : null,
    watermarkText: wm,
  });

  const link = document.createElement('a');
  link.download = `analemma-${state.dateStr}-${state.timeStr.replace(':', '')}.png`;
  link.href = exportCanvas.toDataURL('image/png');
  link.click();
  showToast(t().toastExported(outW, outH));
});

// Resize listener
window.addEventListener('resize', () => {
  mapPicker.invalidateSize();
  renderFrame();
});

// Initial bootstrap
syncInputsFromState();
applyLocaleToUI();
recomputeAndRender(true);
void restoreCustomBackgrounds();
