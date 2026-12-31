/**
 * Internationalization (Chinese / English) for Analemma Studio
 * Defaults to browser language when detected as English; falls back to Chinese otherwise.
 */

export type Locale = 'zh' | 'en';

export type SeasonKey = 'vernal' | 'summer' | 'autumn' | 'winter';

export function detectBrowserLocale(): Locale {
  try {
    const langs: string[] = [];
    if (typeof navigator !== 'undefined') {
      if (Array.isArray(navigator.languages)) langs.push(...navigator.languages);
      if (typeof navigator.language === 'string') langs.push(navigator.language);
    }
    for (const raw of langs) {
      const lower = raw.trim().toLowerCase();
      if (!lower) continue;
      if (lower.startsWith('zh')) return 'zh';
      if (lower.startsWith('en')) return 'en';
    }
  } catch {
    // Fallback to Chinese
  }
  return 'zh';
}

export interface TranslationDict {
  pageTitle: string;
  brandSub: string;
  tabSky: string;
  tabPhoto: string;
  btnUploadQuick: string;
  btnExport: string;
  btnExportVideo: string;
  exportMenuYearSingle: string;
  exportMenuYearSingleSub: string;
  exportMenuYearCumulative: string;
  exportMenuYearCumulativeSub: string;
  exportMenuDaySweep: string;
  exportMenuDaySweepSub: string;
  videoExportTitle: string;
  videoExportCancel: string;
  videoExportProgress: (pct: number, cur: number, total: number) => string;
  toastVideoExported: (w: number, h: number, ext: string) => string;
  toastVideoCancelled: string;
  toastVideoFailed: string;

  // Photo card
  photoCardTitle: string;
  photoStatusIdle: string;
  photoStatusParsing: string;
  photoStatusLoaded: string;
  photoStatusLiveLoaded: string;
  photoStatusFailed: string;
  dropzoneTitle: string;
  dropzoneSub: string;
  metaGpsLabel: string;
  metaTimeLabel: string;
  metaCameraLabel: string;
  metaSunLabel: string;
  metaGpsMissing: string;
  metaGpsMapPicked: string;
  metaTimeMissing: string;
  metaFocalDefault: string;
  metaSunConfidence: (x: number, y: number, pct: number) => string;
  metaSunManual: (x: number, y: number) => string;
  btnLivePlay: string;
  btnLivePause: string;
  btnRedetectSun: string;
  btnClearPhoto: string;
  chkOcclusion: string;
  chkPreserveSun: string;
  chkHideReticle: string;

  // Location card
  locationCardTitle: string;
  gpsHintBadge: string;
  btnGeolocate: string;
  labelLat: string;
  labelLon: string;
  labelElev: string;
  mapLayers: {
    gaode: string;
    dark: string;
    satellite: string;
    osm: string;
  };
  cities: Record<string, string>;

  // Time card
  timeCardTitle: string;
  btnSweepYear: string;
  btnSweepYearStop: string;
  btnSweepDay: string;
  btnSweepDayStop: string;
  btnNow: string;
  labelBaseDate: string;
  labelFixedTime: string;
  labelDateSlider: string;
  labelTimeSlider: string;
  labelTzMode: string;
  labelTzOffset: string;
  tzModeBrowser: string;
  tzModeAuto: string;
  tzModeManual: string;

  // Optics & camera card
  opticsCardTitle: string;
  btnAutoFrame: string;
  labelSceneBg: string;
  btnResetConfig: string;
  btnUploadBg: string;
  delCustomBgTitle: string;
  backgrounds: Record<string, string>;
  labelSunScale: string;
  labelGlow: string;
  labelTurbidity: string;
  labelFocal: string;
  labelSamples: string;
  sampleOptions: Record<number, string>;
  labelRoll: string;
  chkCurve: string;
  chkLabels: string;
  chkGrid: string;
  chkBelow: string;

  // Stage HUD & Timeline
  modeTagSky: string;
  modeTagPhoto: string;
  modeTagLive: string;
  hudCameraSummary: (az: string, alt: string, f: number, vis: number, total: number) => string;
  spectrumTitle: string;
  spectrumCct: (minK: string, maxK: string) => string;
  spectrumBright: (minPct: number, maxPct: number) => string;
  spectrumAllBelow: string;
  spectrumDragHint: string;
  hintSky: string;
  hintPhoto: string;
  dropOverlayTitle: string;
  dropOverlaySub: string;

  // Timeline bar
  btnAnimPlay: string;
  btnAnimPause: string;
  btnAnimLoop: string;
  btnAnimLoopTitle: string;
  btnAnimSpeedTitle: string;
  pmodeStatic: string;
  pmodeSingle: string;
  pmodeCumulative: string;
  readoutStatic: (count: number) => string;
  readoutStaticHint: string;
  readoutAnimAbove: (alt: string, cct: string, brightPct: number) => string;
  readoutAnimBelow: (alt: string) => string;
  timelineTicks: [string, string, string, string, string, string];

  // Canvas labels & Tooltip
  seasons: Record<SeasonKey, string>;
  cardinals: Record<number, string>;
  reticleLabel: string;
  belowHorizonShort: string;
  belowHorizonFull: string;
  selectedDateTag: string;
  ttAltAz: string;
  ttCct: string;
  ttBrightAm: string;
  ttDistDiam: string;
  ttNotVisible: string;

  // Toasts
  toastLoopOn: string;
  toastLoopOff: string;
  toastBgProcessing: string;
  toastBgSaved: (name: string) => string;
  toastBgFailed: string;
  toastBgDeleted: string;
  toastConfigReset: string;
  toastGeoUnsupported: string;
  toastGeoFetching: string;
  toastGeoSuccess: (lat: string, lon: string) => string;
  toastGeoDenied: string;
  toastSunRedetected: string;
  toastPhotoNoGps: string;
  toastPhotoLoaded: string;
  toastLiveLoaded: string;
  toastPhotoFailed: string;
  toastExported: (w: number, h: number) => string;
}

export const TRANSLATIONS: Record<Locale, TranslationDict> = {
  zh: {
    pageTitle: 'Analemma Studio · 太阳日行迹模拟',
    brandSub: '高精度太阳日行迹模拟 · 大气色温与照片实景合成',
    tabSky: '天穹模拟',
    tabPhoto: '照片 / 苹果动图合成',
    btnUploadQuick: '上传照片 / 实况',
    btnExport: '导出 PNG',
    btnExportVideo: '导出 MP4 ▾',
    exportMenuYearSingle: '日期滑块 · 全年单日移动 (MP4)',
    exportMenuYearSingleSub: '1月1日 → 12月31日，太阳沿 8 字平滑移动',
    exportMenuYearCumulative: '日期滑块 · 全年逐日累积 (MP4)',
    exportMenuYearCumulativeSub: '1月1日 → 12月31日，逐日点亮全年轨迹',
    exportMenuDaySweep: '时刻滑块 · 一天扫掠变化 (MP4)',
    exportMenuDaySweepSub: '00:00 → 23:59，日出至日落整条 8 字扫掠',
    videoExportTitle: '正在编码高清 MP4 视频...',
    videoExportCancel: '取消导出',
    videoExportProgress: (pct, cur, total) => `${pct}% (${cur} / ${total} 帧)`,
    toastVideoExported: (w, h, ext) => `已导出 ${w}×${h} ${ext.toUpperCase()} 视频`,
    toastVideoCancelled: '已取消视频导出',
    toastVideoFailed: 'MP4 视频导出失败，请尝试 Chrome / Safari 最新版本',

    photoCardTitle: '照片与苹果实况动图',
    photoStatusIdle: '待上传',
    photoStatusParsing: '解析中...',
    photoStatusLoaded: '照片已加载',
    photoStatusLiveLoaded: 'LIVE 实况已加载',
    photoStatusFailed: '解析失败',
    dropzoneTitle: '点击或拖入照片 / 苹果实况动图',
    dropzoneSub: '支持 JPG / PNG / WebP / iPhone HEIC / Live Photo (.MOV / .LIVP 或同时选 HEIC+MOV)',
    metaGpsLabel: '位置信息 (GPS)',
    metaTimeLabel: '拍摄时间',
    metaCameraLabel: '相机 / 等效焦距',
    metaSunLabel: '太阳自动识别',
    metaGpsMissing: '未检测到 GPS（请在地图点选）',
    metaGpsMapPicked: '地图选点',
    metaTimeMissing: '无拍摄时间（已用当前时间）',
    metaFocalDefault: '默认',
    metaSunConfidence: (x, y, pct) => `(${x}, ${y}) · 置信度 ${pct}%`,
    metaSunManual: (x, y) => `(${x}, ${y}) · 手动校准`,
    btnLivePlay: '播放',
    btnLivePause: '暂停',
    btnRedetectSun: '重新识别太阳',
    btnClearPhoto: '清除照片',
    chkOcclusion: '智能前景遮挡',
    chkPreserveSun: '保留原图太阳',
    chkHideReticle: '隐藏瞄准框',

    locationCardTitle: '观测地点',
    gpsHintBadge: '请点选地图',
    btnGeolocate: '我的位置',
    labelLat: '纬度 (°N)',
    labelLon: '经度 (°E)',
    labelElev: '海拔 (m)',
    mapLayers: {
      gaode: '高德中文',
      dark: '暗色星图',
      satellite: '卫星影像',
      osm: 'OSM',
    },
    cities: {
      hangzhou: '杭州',
      beijing: '北京',
      shanghai: '上海',
      lhasa: '拉萨',
      tokyo: '东京',
      london: '伦敦',
      newyork: '纽约',
      reykjavik: '雷克雅未克',
      sydney: '悉尼',
      quito: '基多(赤道)',
    },

    timeCardTitle: '观测时间',
    btnSweepYear: '▶ 扫掠一年',
    btnSweepYearStop: '⏸ 停止扫掠',
    btnSweepDay: '▶ 扫掠一天',
    btnSweepDayStop: '⏸ 停止扫掠',
    btnNow: '当前',
    labelBaseDate: '基准日期',
    labelFixedTime: '固定时刻',
    labelDateSlider: '日期滑块（1月1日 – 12月31日）',
    labelTimeSlider: '时刻滑块（拖动观察色温与明暗变化）',
    labelTzMode: '时区模式',
    labelTzOffset: '时区偏移',
    tzModeBrowser: '浏览器时区 (默认)',
    tzModeAuto: '按经度标准时',
    tzModeManual: '手动指定 UTC 偏移',

    opticsCardTitle: '太阳光学与相机参数',
    btnAutoFrame: '居中日行迹',
    labelSceneBg: '场景背景（自动保存，支持上传替换）',
    btnResetConfig: '恢复默认',
    btnUploadBg: '上传背景',
    delCustomBgTitle: '删除此自定义背景',
    backgrounds: {
      'snow-mountains': '雪山',
      ocean: '大海',
      desert: '沙漠',
      snowfield: '雪地',
      mountains: '山峦',
      forest: '森林',
      procedural: '默认天穹',
      'solar-filter': '巴德膜暗场',
      astronomical: '天文网格',
    },
    labelSunScale: '太阳尺寸倍率（1.0x 为真实视直径）',
    labelGlow: '光晕与星芒强度',
    labelTurbidity: '大气浑浊度（影响低仰角红移与消光）',
    labelFocal: '等效焦距（35mm 全画幅）',
    labelSamples: '全年采样点数',
    sampleOptions: {
      24: '24 点（半月）',
      36: '36 点（约十天）',
      52: '52 点（每周）',
      73: '73 点（每五天）',
    },
    labelRoll: '照片地平线滚转校正 (Roll)',
    chkCurve: '8 字轨迹参考线',
    chkLabels: '节气与基准日标注',
    chkGrid: '高度/方位角网格',
    chkBelow: '地平线以下虚影',

    modeTagSky: '天穹模拟',
    modeTagPhoto: '照片实景合成',
    modeTagLive: '实况实景合成',
    hudCameraSummary: (az, alt, f, vis, total) =>
      `相机 Az ${az}° Alt ${alt}° · f=${f}mm · ${vis}/${total} 可见`,
    spectrumTitle: '色温与大气明暗变化范围（地平线以上）',
    spectrumCct: (minK, maxK) => `色温 ${minK}K – ${maxK}K`,
    spectrumBright: (minPct, maxPct) => `亮度 ${minPct}% – ${maxPct}%`,
    spectrumAllBelow: '此时刻全年太阳均在地平线以下',
    spectrumDragHint: '请拖动时刻滑块至白天',
    hintSky: '拖拽画布转动视角 · 滚轮缩放焦距 · 双击自动居中 · 悬停太阳查看色温与亮度',
    hintPhoto: '点击或拖动蓝色瞄准框可微调照片中的太阳中心 · 悬停任意太阳查看色温与亮度',
    dropOverlayTitle: '松开即可导入照片 / 苹果实况动图',
    dropOverlaySub: '自动解析 GPS、时间、焦距并识别照片中的太阳',

    btnAnimPlay: '▶ 播放全年',
    btnAnimPause: '⏸ 暂停',
    btnAnimLoop: '↻ 循环',
    btnAnimLoopTitle: '循环播放',
    btnAnimSpeedTitle: '播放倍速',
    pmodeStatic: '静态全景',
    pmodeSingle: '单日移动',
    pmodeCumulative: '逐日累积',
    readoutStatic: (count) => `静态全景（全年 ${count} 点）`,
    readoutStaticHint: '点击“播放全年”或拖动时间轴查看动态变化',
    readoutAnimAbove: (alt, cct, brightPct) => `仰角 ${alt}° · ${cct}K · 亮度 ${brightPct}%`,
    readoutAnimBelow: (alt) => `仰角 ${alt}° · 地平线以下`,
    timelineTicks: ['1月', '春分 3/20', '夏至 6/21', '秋分 9/22', '冬至 12/21', '12月'],

    seasons: {
      vernal: '春分',
      summer: '夏至',
      autumn: '秋分',
      winter: '冬至',
    },
    cardinals: {
      0: 'N 北',
      45: 'NE',
      90: 'E 东',
      135: 'SE',
      180: 'S 南',
      225: 'SW',
      270: 'W 西',
      315: 'NW',
    },
    reticleLabel: '原图太阳（可拖动微调）',
    belowHorizonShort: '地平线下',
    belowHorizonFull: '地平线以下',
    selectedDateTag: '基准日',
    ttAltAz: '高度角 / 方位角',
    ttCct: '估算色温',
    ttBrightAm: '相对亮度 / 大气质量',
    ttDistDiam: '日地距离 / 视直径',
    ttNotVisible: '不可见',

    toastLoopOn: '已开启循环播放',
    toastLoopOff: '已关闭循环播放（播完一年自动停止）',
    toastBgProcessing: '正在处理并保存自定义背景...',
    toastBgSaved: (name) => `已应用并保存自定义背景「${name}」，下次打开自动恢复`,
    toastBgFailed: '背景图片加载失败，请选择有效的 JPG / PNG / WebP / HEIC 图片',
    toastBgDeleted: '已删除自定义背景',
    toastConfigReset: '已恢复默认配置（自定义背景仍保留）',
    toastGeoUnsupported: '当前浏览器不支持地理定位',
    toastGeoFetching: '正在获取当前位置...',
    toastGeoSuccess: (lat, lon) => `已定位到 ${lat}°, ${lon}°`,
    toastGeoDenied: '无法获取定位权限，请直接在地图上点击选择',
    toastSunRedetected: '已重新识别照片中的太阳位置',
    toastPhotoNoGps: '照片未包含 GPS 位置信息，请在左侧地图点击选择拍摄地点！',
    toastPhotoLoaded: '已自动识别 GPS、拍摄时间与太阳位置并生成实景 Analemma！',
    toastLiveLoaded: '已解析苹果实况动图与太阳位置，可拖动瞄准框微调或播放实况！',
    toastPhotoFailed: '照片解析失败，请尝试其他格式',
    toastExported: (w, h) => `已导出 ${w}×${h} 高清 PNG`,
  },

  en: {
    pageTitle: 'Analemma Studio · Solar Analemma Simulator',
    brandSub: 'High-Precision Solar Analemma · Atmospheric Optics & Photo Compositing',
    tabSky: 'Sky Simulation',
    tabPhoto: 'Photo / Live Photo',
    btnUploadQuick: 'Upload Photo / Live',
    btnExport: 'Export PNG',
    btnExportVideo: 'Export MP4 ▾',
    exportMenuYearSingle: 'Date Slider · Annual Single Sun (MP4)',
    exportMenuYearSingleSub: 'Jan 1 → Dec 31, smooth moving sun along figure-8',
    exportMenuYearCumulative: 'Date Slider · Annual Cumulative (MP4)',
    exportMenuYearCumulativeSub: 'Jan 1 → Dec 31, progressively reveal all suns',
    exportMenuDaySweep: 'Time Slider · Full Day Sweep (MP4)',
    exportMenuDaySweepSub: '00:00 → 23:59, sunrise-to-sunset analemma sweep',
    videoExportTitle: 'Encoding HD MP4 Video...',
    videoExportCancel: 'Cancel',
    videoExportProgress: (pct, cur, total) => `${pct}% (${cur} / ${total} frames)`,
    toastVideoExported: (w, h, ext) => `Exported ${w}×${h} ${ext.toUpperCase()} video`,
    toastVideoCancelled: 'Video export cancelled',
    toastVideoFailed: 'MP4 video export failed — try latest Chrome or Safari',

    photoCardTitle: 'Photo & Apple Live Photo',
    photoStatusIdle: 'Ready',
    photoStatusParsing: 'Parsing...',
    photoStatusLoaded: 'Photo Loaded',
    photoStatusLiveLoaded: 'LIVE Loaded',
    photoStatusFailed: 'Parse Error',
    dropzoneTitle: 'Click or Drop Photo / Apple Live Photo',
    dropzoneSub: 'Supports JPG / PNG / WebP / iPhone HEIC / Live Photo (.MOV / .LIVP or HEIC+MOV)',
    metaGpsLabel: 'Location (GPS)',
    metaTimeLabel: 'Capture Time',
    metaCameraLabel: 'Camera / 35mm Equiv',
    metaSunLabel: 'Detected Sun',
    metaGpsMissing: 'No GPS (Pick on Map)',
    metaGpsMapPicked: 'Map Pin',
    metaTimeMissing: 'No EXIF Time (Using Now)',
    metaFocalDefault: 'Default',
    metaSunConfidence: (x, y, pct) => `(${x}, ${y}) · ${pct}% conf`,
    metaSunManual: (x, y) => `(${x}, ${y}) · Manual`,
    btnLivePlay: 'Play',
    btnLivePause: 'Pause',
    btnRedetectSun: 'Re-detect Sun',
    btnClearPhoto: 'Clear Photo',
    chkOcclusion: 'Smart Foreground Occlusion',
    chkPreserveSun: 'Keep Original Sun',
    chkHideReticle: 'Hide Reticle',

    locationCardTitle: 'Observer Location',
    gpsHintBadge: 'Pick on Map',
    btnGeolocate: 'My Location',
    labelLat: 'Latitude (°N)',
    labelLon: 'Longitude (°E)',
    labelElev: 'Elevation (m)',
    mapLayers: {
      gaode: 'AutoNavi',
      dark: 'Dark Map',
      satellite: 'Satellite',
      osm: 'OSM',
    },
    cities: {
      hangzhou: 'Hangzhou',
      beijing: 'Beijing',
      shanghai: 'Shanghai',
      lhasa: 'Lhasa',
      tokyo: 'Tokyo',
      london: 'London',
      newyork: 'New York',
      reykjavik: 'Reykjavik',
      sydney: 'Sydney',
      quito: 'Quito (Eq.)',
    },

    timeCardTitle: 'Observation Time',
    btnSweepYear: '▶ Sweep Year',
    btnSweepYearStop: '⏸ Stop',
    btnSweepDay: '▶ Sweep Day',
    btnSweepDayStop: '⏸ Stop',
    btnNow: 'Now',
    labelBaseDate: 'Base Date',
    labelFixedTime: 'Clock Time',
    labelDateSlider: 'Date Slider (Jan 1 – Dec 31)',
    labelTimeSlider: 'Time Slider (Color Temp & Brightness)',
    labelTzMode: 'Timezone Mode',
    labelTzOffset: 'UTC Offset',
    tzModeBrowser: 'Browser TZ (Default)',
    tzModeAuto: 'Solar Standard TZ',
    tzModeManual: 'Manual UTC Offset',

    opticsCardTitle: 'Solar Optics & Camera',
    btnAutoFrame: 'Auto Frame',
    labelSceneBg: 'Scene Background (Auto-saved, Uploadable)',
    btnResetConfig: 'Reset',
    btnUploadBg: 'Upload BG',
    delCustomBgTitle: 'Delete custom background',
    backgrounds: {
      'snow-mountains': 'Snow Peaks',
      ocean: 'Ocean',
      desert: 'Desert',
      snowfield: 'Snowfield',
      mountains: 'Mountains',
      forest: 'Forest',
      procedural: 'Sky Dome',
      'solar-filter': 'Solar Filter',
      astronomical: 'Astro Grid',
    },
    labelSunScale: 'Sun Scale (1.0x = True Angular Size)',
    labelGlow: 'Corona & Glare Intensity',
    labelTurbidity: 'Atmospheric Turbidity (Horizon Redshift)',
    labelFocal: 'Focal Length (35mm Equiv)',
    labelSamples: 'Annual Sample Count',
    sampleOptions: {
      24: '24 pts (~15d)',
      36: '36 pts (~10d)',
      52: '52 pts (Weekly)',
      73: '73 pts (5-day)',
    },
    labelRoll: 'Photo Horizon Roll Correction',
    chkCurve: 'Figure-8 Guide Curve',
    chkLabels: 'Solstice & Equinox Labels',
    chkGrid: 'Alt / Azimuth Grid',
    chkBelow: 'Below-Horizon Ghosts',

    modeTagSky: 'Sky Simulation',
    modeTagPhoto: 'Photo Composite',
    modeTagLive: 'Live Photo Composite',
    hudCameraSummary: (az, alt, f, vis, total) =>
      `Cam Az ${az}° Alt ${alt}° · f=${f}mm · ${vis}/${total} visible`,
    spectrumTitle: 'Color Temperature & Brightness Range (Above Horizon)',
    spectrumCct: (minK, maxK) => `CCT ${minK}K – ${maxK}K`,
    spectrumBright: (minPct, maxPct) => `Bright ${minPct}% – ${maxPct}%`,
    spectrumAllBelow: 'Sun stays below horizon all year at this time',
    spectrumDragHint: 'Drag time slider to daytime',
    hintSky: 'Drag to pan · Wheel to zoom focal · Double-click to frame · Hover sun for CCT',
    hintPhoto: 'Click or drag blue reticle to fine-tune sun center · Hover any sun for metrics',
    dropOverlayTitle: 'Drop Photo or Apple Live Photo',
    dropOverlaySub: 'Auto-parses GPS, timestamp, focal length & detects the Sun',

    btnAnimPlay: '▶ Play Year',
    btnAnimPause: '⏸ Pause',
    btnAnimLoop: '↻ Loop',
    btnAnimLoopTitle: 'Toggle loop playback',
    btnAnimSpeedTitle: 'Playback speed',
    pmodeStatic: 'Full Year',
    pmodeSingle: 'Single Sun',
    pmodeCumulative: 'Cumulative',
    readoutStatic: (count) => `Full Year (${count} pts)`,
    readoutStaticHint: 'Click Play Year or drag timeline to animate',
    readoutAnimAbove: (alt, cct, brightPct) => `Alt ${alt}° · ${cct}K · Bright ${brightPct}%`,
    readoutAnimBelow: (alt) => `Alt ${alt}° · Below Horizon`,
    timelineTicks: ['Jan', 'Vernal 3/20', 'Summer 6/21', 'Autumn 9/22', 'Winter 12/21', 'Dec'],

    seasons: {
      vernal: 'Vernal Eq.',
      summer: 'Summer Sol.',
      autumn: 'Autumn Eq.',
      winter: 'Winter Sol.',
    },
    cardinals: {
      0: 'N',
      45: 'NE',
      90: 'E',
      135: 'SE',
      180: 'S',
      225: 'SW',
      270: 'W',
      315: 'NW',
    },
    reticleLabel: 'Original Sun (Drag to refine)',
    belowHorizonShort: 'Below Hor.',
    belowHorizonFull: 'Below Horizon',
    selectedDateTag: 'Base Date',
    ttAltAz: 'Altitude / Azimuth',
    ttCct: 'Color Temp (CCT)',
    ttBrightAm: 'Brightness / Air Mass',
    ttDistDiam: 'Distance / Diameter',
    ttNotVisible: 'Not visible',

    toastLoopOn: 'Loop playback enabled',
    toastLoopOff: 'Loop playback disabled',
    toastBgProcessing: 'Processing & saving custom background...',
    toastBgSaved: (name) => `Saved custom background "${name}" for future sessions`,
    toastBgFailed: 'Failed to load background image (use JPG / PNG / WebP / HEIC)',
    toastBgDeleted: 'Custom background removed',
    toastConfigReset: 'Settings reset to defaults (custom backgrounds kept)',
    toastGeoUnsupported: 'Geolocation is not supported by this browser',
    toastGeoFetching: 'Locating your position...',
    toastGeoSuccess: (lat, lon) => `Located at ${lat}°, ${lon}°`,
    toastGeoDenied: 'Location permission denied — pick a point on the map',
    toastSunRedetected: 'Re-detected Sun position in photo',
    toastPhotoNoGps: 'No GPS found in photo — please pick a location on the map!',
    toastPhotoLoaded: 'Parsed GPS, time & Sun position and generated Analemma!',
    toastLiveLoaded: 'Apple Live Photo loaded — drag reticle to refine or play LIVE!',
    toastPhotoFailed: 'Failed to parse photo — try another format',
    toastExported: (w, h) => `Exported ${w}×${h} HD PNG`,
  },
};
