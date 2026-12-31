/**
 * Browser-Native H.264 MP4 Video Exporter
 *
 * Uses WebCodecs VideoEncoder (hardware-accelerated H.264 / AVC) + mp4-muxer
 * for deterministic, fast, zero-drop frame-by-frame MP4 encoding (fastStart moov atom).
 * Gracefully falls back to MediaRecorder when WebCodecs is unavailable.
 */

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

export type VideoExportKind = 'year-single' | 'year-cumulative' | 'day-sweep';

export interface VideoExportOptions {
  width: number;
  height: number;
  fps?: number;
  durationSec?: number;
  bitrate?: number;
  /** Called for each frame i in [0, totalFrames - 1] with progress t in [0, 1] */
  renderFrame: (ctx: CanvasRenderingContext2D, frameIndex: number, totalFrames: number, t: number) => void;
  onProgress?: (progress01: number, frameIndex: number, totalFrames: number) => void;
  signal?: AbortSignal;
}

export interface VideoExportResult {
  blob: Blob;
  extension: 'mp4' | 'webm';
  width: number;
  height: number;
  frames: number;
}

function makeEven(n: number): number {
  const v = Math.max(64, Math.round(n));
  return v % 2 === 0 ? v : v - 1;
}

const AVC_CODEC_CANDIDATES = [
  'avc1.640028', // H.264 High Profile Level 4.0 (up to 1080p)
  'avc1.4d0028', // H.264 Main Profile Level 4.0
  'avc1.420028', // H.264 Baseline Level 4.0
  'avc1.42001f', // H.264 Baseline Level 3.1
];

async function findSupportedAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  for (const codec of AVC_CODEC_CANDIDATES) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) {
        return support.config ?? config;
      }
    } catch {
      // Try next profile
    }
  }
  return null;
}

function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function exportWithWebCodecs(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fps: number,
  totalFrames: number,
  config: VideoEncoderConfig,
  opts: VideoExportOptions,
): Promise<VideoExportResult> {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(config);
  const frameDurationUs = Math.round(1_000_000 / fps);

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (encodeError) throw encodeError;

      const t = totalFrames > 1 ? i / (totalFrames - 1) : 0;
      opts.renderFrame(ctx, i, totalFrames, t);

      const frame = new VideoFrame(canvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: i % fps === 0 });
      } finally {
        frame.close();
      }

      // Apply light backpressure if hardware encoder queue builds up
      while (encoder.encodeQueueSize > 8) {
        if (opts.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        await nextTick();
        if (encodeError) throw encodeError;
      }

      opts.onProgress?.((i + 1) / totalFrames, i + 1, totalFrames);
      if (i % 3 === 0) await nextTick();
    }

    if (opts.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    await encoder.flush();
    if (encodeError) throw encodeError;
    muxer.finalize();

    return {
      blob: new Blob([target.buffer], { type: 'video/mp4' }),
      extension: 'mp4',
      width,
      height,
      frames: totalFrames,
    };
  } finally {
    if (encoder.state !== 'closed') {
      encoder.close();
    }
  }
}

async function exportWithMediaRecorder(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fps: number,
  totalFrames: number,
  bitrate: number,
  opts: VideoExportOptions,
): Promise<VideoExportResult> {
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    throw new Error('Browser does not support WebCodecs or MediaRecorder video export');
  }

  const mimeCandidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = [
    { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  const picked = mimeCandidates.find((c) => MediaRecorder.isTypeSupported(c.mime));
  if (!picked) {
    throw new Error('No supported video MIME type available in MediaRecorder');
  }

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: picked.mime,
    videoBitsPerSecond: bitrate,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('MediaRecorder encoding failed'));
  });

  recorder.start();
  const frameIntervalMs = 1000 / fps;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal?.aborted) {
        if (recorder.state !== 'inactive') recorder.stop();
        throw new DOMException('Aborted', 'AbortError');
      }
      const t = totalFrames > 1 ? i / (totalFrames - 1) : 0;
      opts.renderFrame(ctx, i, totalFrames, t);
      opts.onProgress?.((i + 1) / totalFrames, i + 1, totalFrames);
      await new Promise((r) => setTimeout(r, frameIntervalMs));
    }
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
  } finally {
    stream.getTracks().forEach((tr) => tr.stop());
  }

  return {
    blob: new Blob(chunks, { type: picked.mime }),
    extension: picked.ext,
    width,
    height,
    frames: totalFrames,
  };
}

/**
 * Render and encode a smooth H.264 MP4 animation from the analemma renderer.
 */
export async function exportAnalemmaVideo(opts: VideoExportOptions): Promise<VideoExportResult> {
  const width = makeEven(opts.width);
  const height = makeEven(opts.height);
  const fps = opts.fps ?? 30;
  const durationSec = opts.durationSec ?? 8;
  const totalFrames = Math.max(30, Math.round(fps * durationSec));
  const bitrate = opts.bitrate ?? 6_000_000;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const avcConfig = await findSupportedAvcConfig(width, height, fps, bitrate);
  if (avcConfig) {
    return exportWithWebCodecs(canvas, ctx, width, height, fps, totalFrames, avcConfig, opts);
  }
  return exportWithMediaRecorder(canvas, ctx, width, height, fps, totalFrames, bitrate, opts);
}
