# Analemma

> Interactive solar analemma simulator, photo / Apple Live Photo compositor, and legacy Python CLI tools.

- **Live Demo (GitHub Pages)**: <https://weishuyin.github.io/analemma/>

![Analemma Example](img/example2.png)

In astronomy, an **analemma** is a diagram showing the position of the Sun in the sky as seen from a fixed location on Earth at the same mean solar time over the course of a year [[1]](#references).

---

## Project Structure

```text
.
├── web/                              # Analemma Studio — Vite + TypeScript interactive web app
│   ├── public/backgrounds/           # Built-in landscape scene plates
│   └── src/
│       ├── astronomy/                # NREL SPA ephemeris, atmospheric optics, pinhole camera solver
│       ├── components/               # Zero-API-key multi-source Leaflet map picker
│       ├── export/                   # Browser-native H.264 MP4 exporter (WebCodecs + mp4-muxer)
│       ├── i18n/                     # Chinese / English localization
│       ├── photo/                    # EXIF / QuickTime Live Photo parser & sun/occlusion detector
│       ├── renderer/                 # Photorealistic Canvas 2D solar & scene renderer
│       └── storage/                  # localStorage settings & IndexedDB custom background storage
├── python/                           # Original Python CLI scripts & camera matrix notes
│   ├── analemma.py                   # Simulate analemma projection from GPS & DSLR parameters
│   ├── orientation.py                # Solve DSLR orientation from multi-timestamp sun pixels
│   ├── analyze_orientation_error.py  # Analyze azimuth / pitch / roll sensitivity
│   ├── worldPoint2ViewPoint_matrix.txt
│   └── requirements.txt              # Uses upstream sunposition package (s-bear/sun-position)
├── .github/workflows/
│   └── deploy-pages.yml              # GitHub Actions workflow for GitHub Pages deployment
└── img/                              # Example plots rendered by the Python CLI
```

---

## Analemma Studio (Web App)

### Features

- **High-Precision Solar Ephemeris (NREL SPA)**: TypeScript implementation ported from [`s-bear/sun-position`](https://github.com/s-bear/sun-position) [[2]](#references) based on Reda & Andreas (2004) [[3]](#references), including fixes for nutation units, topocentric parallax radians, and below-horizon atmospheric refraction.
- **Physically Inspired Solar & Atmospheric Rendering**: Kasten-Young air mass, Rayleigh/Mie/Ozone spectral transmittance, correlated color temperature (CCT), relative visual brightness, Eddington limb darkening, and horizon atmospheric flattening.
- **Interactive Map Picker (Zero API Key)**: Leaflet map supporting AutoNavi, Esri World Dark Gray, Esri World Imagery, and OpenStreetMap with automatic out-of-China tile switching, global city presets, browser geolocation, and live solar azimuth indicator.
- **Scenic & Custom Persistent Backgrounds**: 6 built-in landscape scenes (snow mountains, ocean, desert, snowfield, mountains, forest) plus procedural sky, Baader solar-filter dark field, and astronomical graticule. Custom uploaded backgrounds are persisted locally in IndexedDB alongside settings in `localStorage`.
- **Photo & Apple Live Photo Compositing**: Upload JPG / PNG / WebP / HEIC or Apple Live Photos (`.MOV`, `.LIVP`, or paired `HEIC + MOV`). Automatically parses EXIF / QuickTime ISO 6709 GPS & capture timestamp, detects the Sun with manual reticle fine-tuning, analytically solves camera orientation from a single sun observation, and applies sky foreground occlusion.
- **Motion Playback & Video Export**:
  - Interactive **Date Slider** (Jan 1 – Dec 31, single moving sun or cumulative reveal) and **Time Slider** (00:00 – 23:59) with loop and speed controls.
  - High-resolution **PNG** export and browser-native **H.264 MP4** video export (WebCodecs `VideoEncoder` + `mp4-muxer`, with `MediaRecorder` fallback).
- **Bilingual UI**: Automatic browser language detection (Chinese / English) with instant switching.

### Local Development

Requires Node.js 20+ and pnpm:

```bash
cd web
pnpm install
pnpm dev
```

Build production assets:

```bash
cd web
pnpm build
```

### GitHub Pages Deployment

Pushes to `master` that modify `web/**` or `.github/workflows/deploy-pages.yml` automatically build and deploy `web/dist` via [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) (manual trigger via `workflow_dispatch` is also supported).

To enable on a fork: open **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.

---

## Python CLI (`python/`)

The original Python scripts provide command-line analemma projection and tripod camera orientation solving. Solar position calculations use the external [`sunposition`](https://github.com/s-bear/sun-position) package [[2]](#references).

### Programs

1. **`python/analemma.py`**: Simulate an analemma projection based on GPS coordinates, DSLR orientation, and camera sensor / focal-length parameters. The green dot marks the input date/time, and the Sun progresses from red to green to blue.
2. **`python/orientation.py`**: Solve a tripod-mounted DSLR's orientation (`azimuth`, `pitch`, `roll`) from GPS coordinates and pixel coordinates of the Sun across multiple timestamps.
3. **`python/analyze_orientation_error.py`**: Visualize how small perturbations in camera azimuth, pitch, and roll shift the projected solar position.

### Determining DSLR Orientation

1. **Phone sensor app**: Align the phone screen width and height with the DSLR screen to read orientation angles directly (ranges `-180..180` for azimuth/pitch and `-90..90` for roll are accepted).
2. **`python/orientation.py`**: Keep the DSLR fixed on a tripod, shoot the Sun at intervals (e.g., every 30 minutes), and pass the `(x, y, UTC timestamp)` list to solve exact orientation.

All timestamps are in **UTC**. Latitude is positive North and longitude is positive East. Orientation follows Android's `/hardware/libhardware/include/hardware/sensors.h` convention (with `pitch` in `-90..90` and `roll` in `-180..180`):

```text
/**
 * Definition of the axis
 * ----------------------
 *
 *   x<0         x>0
 *                ^
 *                |
 *    +-----------+-->  y>0
 *    |           |
 *    |           |
 *    |           |
 *    |           |   / z<0
 *    |           |  /
 *    |           | /
 *    O-----------+/
 *    |[]  [ ]  []/
 *    +----------/+     y<0
 *              /
 *             /
 *           |/ z>0 (toward the sky)
 *
 *    O: Origin (x=0,y=0,z=0)
 *
 * azimuth: angle between magnetic north and Y axis around Z axis (0 <= azimuth < 360)
 *          0 = North, 90 = East, 180 = South, 270 = West
 * pitch:   rotation around X axis (-90 <= pitch <= 90), positive when z moves toward y
 * roll:    rotation around Y axis (-180 <= roll <= 180), positive when x moves toward z
 */
```

### Install

```bash
pip install -r python/requirements.txt
```

### Examples

**Example 1 — Auto-detect location and default camera framing**

```bash
python python/analemma.py
```

![Example 1](img/example1.png)

**Example 2 — Explicit camera orientation and lens parameters**

```bash
python python/analemma.py \
  --camera_azimuth 56 --camera_pitch -53 --camera_roll 180 \
  --focal_length 16 --sensor_width 36 --sensor_height 24 \
  --pixel_width 5760 --pixel_height 3840 \
  --datetime '2019-12-4 7:0:0' \
  --latitude 30.0 --longitude 120.0 --elevation 0
```

![Example 2](img/example2.png)

**Example 3 — Solve DSLR orientation from three solar observations**

```bash
python python/orientation.py \
  --latitude 30.29 --longitude 120.16 --elevation 0 \
  --data '[[4590,925,"2019-07-11 08:50:35"],[4440,1000,"2019-07-23 08:50:35"],[4255,1126,"2019-08-04 08:50:35"]]' \
  --focal_length 24 --sensor_width 36 --sensor_height 24 \
  --pixel_width 5760 --pixel_height 3840
```

---

## References

1. Analemma — Wikipedia: <https://en.wikipedia.org/wiki/Analemma>
2. Samuel Bear Powell, `sun-position`: <https://github.com/s-bear/sun-position>
3. I. Reda & A. Andreas (2004), *Solar position algorithm for solar radiation applications*, Solar Energy 76(5): 577–589.
