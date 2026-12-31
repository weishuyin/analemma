/**
 * Persistent Storage for User Configuration & Custom Sky Backgrounds
 *
 * - Configuration (location, optics, rendering toggles, selected background ID, playback loop/speed)
 *   is stored in localStorage.
 * - Uploaded custom sky background images are stored as Blobs in IndexedDB (no 5MB localStorage limit).
 * - Uploaded photos/Live Photos for Photo Compositing Mode are intentionally NEVER persisted.
 */

import type { Locale } from '../i18n/i18n';

export type TimezoneMode = 'browser' | 'auto' | 'manual';

export interface PersistedConfig {
  version: number;
  locale?: Locale;
  latitude: number;
  longitude: number;
  elevation: number;
  tzMode?: TimezoneMode;
  autoTz?: boolean;
  tzOffsetMinutes: number;
  sampleCount: number;
  sunScale: number;
  glowIntensity: number;
  turbidity: number;
  focalLength35mm: number;
  selectedBgId: string;
  showCurve: boolean;
  showGrid: boolean;
  showLabels: boolean;
  showBelowHorizon: boolean;
  animLoop: boolean;
  animSpeed: number;
}

export interface StoredCustomBackground {
  id: string; // e.g., "custom-1735619000000"
  name: string;
  blob: Blob;
  horizonFrac: number;
  createdAt: number;
}

const CONFIG_STORAGE_KEY = 'analemma_studio_config_v1';
const IDB_NAME = 'analemma_studio_db';
const IDB_VERSION = 1;
const IDB_BG_STORE = 'custom_backgrounds';

export function loadPersistedConfig(): Partial<PersistedConfig> | null {
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedConfig>;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (err) {
    console.warn('Failed to load persisted config:', err);
    return null;
  }
}

export function savePersistedConfig(cfg: PersistedConfig): void {
  try {
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch (err) {
    console.warn('Failed to save persisted config:', err);
  }
}

/** Persist only the user's locale preference without overwriting Sky-mode settings */
export function savePersistedLocale(locale: Locale): void {
  try {
    const existing = loadPersistedConfig() ?? {};
    window.localStorage.setItem(
      CONFIG_STORAGE_KEY,
      JSON.stringify({ ...existing, locale }),
    );
  } catch (err) {
    console.warn('Failed to save persisted locale:', err);
  }
}

export function clearPersistedConfig(): void {
  try {
    window.localStorage.removeItem(CONFIG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_BG_STORE)) {
        db.createObjectStore(IDB_BG_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open error'));
  });
}

export async function listCustomBackgrounds(): Promise<StoredCustomBackground[]> {
  try {
    const db = await openDB();
    return await new Promise<StoredCustomBackground[]>((resolve, reject) => {
      const tx = db.transaction(IDB_BG_STORE, 'readonly');
      const store = tx.objectStore(IDB_BG_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredCustomBackground[]) || [];
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Failed to list custom backgrounds:', err);
    return [];
  }
}

export async function saveCustomBackground(item: StoredCustomBackground): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_BG_STORE, 'readwrite');
    const store = tx.objectStore(IDB_BG_STORE);
    store.put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write error'));
  });
}

export async function deleteCustomBackground(id: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_BG_STORE, 'readwrite');
    const store = tx.objectStore(IDB_BG_STORE);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete error'));
  });
}

/** Downscale oversized custom background images to max 2560px JPEG for fast reload & compact storage */
export async function optimizeBackgroundImageToBlob(
  img: HTMLImageElement,
  maxDim = 2560,
): Promise<Blob> {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const outW = Math.max(64, Math.round(w * scale));
  const outH = Math.max(64, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, outW, outH);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('无法编码背景图片'));
      },
      'image/jpeg',
      0.9,
    );
  });
}
