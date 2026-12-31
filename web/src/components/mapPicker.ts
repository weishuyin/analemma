/**
 * Interactive Leaflet Map Picker with Multi-Source Free Tile Switching (Zero API Key)
 *
 * Tile layers:
 * - 高德中文 (AutoNavi Chinese street map — fast in China)
 * - 暗色星图 (Esri World Dark Gray Canvas + Labels — global dark astronomy theme, no API key)
 * - 卫星影像 (Esri World Imagery)
 * - OSM 标准 (OpenStreetMap Standard)
 */

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export type MapLayerId = 'gaode' | 'dark' | 'satellite' | 'osm';

export interface MapPickerOptions {
  container: HTMLElement;
  initialLat: number;
  initialLon: number;
  defaultLayer?: MapLayerId;
  onSelectLocation: (lat: number, lon: number) => void;
  onLayerChange?: (id: MapLayerId) => void;
}

/** Rough bounding box where AutoNavi (高德) provides full high-zoom street tiles */
function isWithinChinaTileCoverage(lat: number, lon: number): boolean {
  return lat >= 17 && lat <= 54.5 && lon >= 72 && lon <= 136;
}

function createMapLayers(): Record<MapLayerId, L.Layer> {
  return {
    gaode: L.tileLayer(
      'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
      {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        attribution: '&copy; 高德地图',
      },
    ),
    dark: L.layerGroup([
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 16,
          attribution: '&copy; Esri',
        },
      ),
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 16,
          opacity: 0.88,
        },
      ),
    ]),
    satellite: L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 18,
        attribution: '&copy; Esri',
      },
    ),
    osm: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }),
  };
}

export class MapPicker {
  private map: L.Map;
  private marker: L.Marker;
  private azimuthLine: L.Polyline | null = null;
  private layers: Record<MapLayerId, L.Layer>;
  private activeLayerId: MapLayerId;
  private currentLat: number;
  private currentLon: number;
  private lastSunAzimuth: number | null = null;
  private onLayerChange?: (id: MapLayerId) => void;

  constructor(opts: MapPickerOptions) {
    this.currentLat = opts.initialLat;
    this.currentLon = opts.initialLon;
    this.onLayerChange = opts.onLayerChange;
    const desired = opts.defaultLayer ?? 'gaode';
    this.activeLayerId =
      desired === 'gaode' && !isWithinChinaTileCoverage(opts.initialLat, opts.initialLon)
        ? 'dark'
        : desired;

    this.map = L.map(opts.container, {
      center: [opts.initialLat, opts.initialLon],
      zoom: 5,
      zoomControl: false,
      attributionControl: true,
      worldCopyJump: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    this.layers = createMapLayers();
    this.layers[this.activeLayerId].addTo(this.map);

    const sunIcon = L.divIcon({
      className: 'analemma-map-pin',
      html: `<div class="pin-pulse"></div><div class="pin-core"></div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });

    this.marker = L.marker([opts.initialLat, opts.initialLon], {
      icon: sunIcon,
      draggable: true,
    }).addTo(this.map);

    this.map.on('click', (e: L.LeafletMouseEvent) => {
      const lat = Math.max(-89.9, Math.min(89.9, e.latlng.lat));
      const lon = ((((e.latlng.lng + 180) % 360) + 360) % 360) - 180;
      this.setLocation(lat, lon, false);
      opts.onSelectLocation(lat, lon);
    });

    this.marker.on('dragend', () => {
      const pos = this.marker.getLatLng();
      const lat = Math.max(-89.9, Math.min(89.9, pos.lat));
      const lon = ((((pos.lng + 180) % 360) + 360) % 360) - 180;
      this.currentLat = lat;
      this.currentLon = lon;
      this.refreshAzimuthRay();
      opts.onSelectLocation(lat, lon);
    });

    this.map.on('zoomend', () => {
      this.refreshAzimuthRay();
    });
  }

  public setLayer(id: MapLayerId, notify = false): void {
    if (id === this.activeLayerId) return;
    this.map.removeLayer(this.layers[this.activeLayerId]);
    this.layers[id].addTo(this.map);
    this.activeLayerId = id;
    if (notify && this.onLayerChange) {
      this.onLayerChange(id);
    }
  }

  public getLayer(): MapLayerId {
    return this.activeLayerId;
  }

  public setLocation(lat: number, lon: number, pan = true, zoom?: number): void {
    this.currentLat = lat;
    this.currentLon = lon;
    this.marker.setLatLng([lat, lon]);
    // Auto-switch from AutoNavi to global Dark map when navigating outside China coverage
    if (this.activeLayerId === 'gaode' && !isWithinChinaTileCoverage(lat, lon)) {
      this.setLayer('dark', true);
    }
    if (pan) {
      if (zoom !== undefined) {
        this.map.setView([lat, lon], zoom, { animate: true });
      } else {
        this.map.panTo([lat, lon], { animate: true });
      }
    }
    this.refreshAzimuthRay();
  }

  /** Draw a golden directional beam from the marker toward the current solar azimuth */
  public setSunAzimuth(azimuthDeg: number | null): void {
    this.lastSunAzimuth = azimuthDeg;
    this.refreshAzimuthRay();
  }

  private refreshAzimuthRay(): void {
    if (this.azimuthLine) {
      this.map.removeLayer(this.azimuthLine);
      this.azimuthLine = null;
    }
    if (this.lastSunAzimuth === null) return;

    // Scale ray length visually with current map zoom
    const zoom = this.map.getZoom();
    const degLen = 28 / Math.pow(2, Math.max(1, zoom - 2));
    const azRad = (this.lastSunAzimuth * Math.PI) / 180;
    const dLat = Math.cos(azRad) * degLen;
    const cosLat = Math.max(0.15, Math.cos((this.currentLat * Math.PI) / 180));
    const dLon = (Math.sin(azRad) * degLen) / cosLat;

    this.azimuthLine = L.polyline(
      [
        [this.currentLat, this.currentLon],
        [
          Math.max(-89.5, Math.min(89.5, this.currentLat + dLat)),
          this.currentLon + dLon,
        ],
      ],
      {
        color: '#f59e0b',
        weight: 2.2,
        opacity: 0.8,
        dashArray: '5 5',
        interactive: false,
      },
    ).addTo(this.map);
  }

  public invalidateSize(): void {
    this.map.invalidateSize();
  }
}

export const MAP_LAYER_LIST: Array<{ id: MapLayerId; label: string }> = [
  { id: 'gaode', label: '高德中文' },
  { id: 'dark', label: '暗色星图' },
  { id: 'satellite', label: '卫星影像' },
  { id: 'osm', label: 'OSM' },
];
