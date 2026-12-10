import {
  ArrayBufferTarget as Mp4ArrayBufferTarget,
  Muxer as Mp4Muxer,
} from "mp4-muxer";
import {
  ArrayBufferTarget as WebmArrayBufferTarget,
  Muxer as WebmMuxer,
} from "webm-muxer";
import type { VideoTranslatedSegment } from "../services/geminiService";
import {
  detectTextDirection,
  resolveSmartTrackingState,
  sanitizeCaptionForTargetLanguage,
} from "./videoLiveAudio";

export type CaptionOverlayStyle = "box" | "cinema" | "outline";
export type CaptionFontSize = "sm" | "md" | "lg";
export type CaptionOverlayPosition = "bottom" | "top";

export interface ExportVideoWithCaptionsOptions {
  videoSrc: string;
  isRemoteUrl?: boolean;
  sourceBlob?: Blob;
  sourceFileSizeBytes?: number;
  fileNameBase?: string;
  segments: VideoTranslatedSegment[];
  targetLanguageLabel: string;
  detectedSourceLanguage: string;
  overlayPosition: CaptionOverlayPosition;
  captionFontSize: CaptionFontSize;
  captionStyle: CaptionOverlayStyle;
  wordFollow: boolean;
  showOriginalText: boolean;
  allowArabicScript: boolean;
  syncOffsetSec: number;
  signal?: AbortSignal;
  onProgress?: (progress: {
    percent: number;
    currentSec: number;
    durationSec: number;
  }) => void;
}

export interface ExportVideoWithCaptionsResult {
  blob: Blob;
  mimeType: string;
  extension: "mp4" | "webm";
  fileName: string;
  width: number;
  height: number;
}

type VideoFrameCallbackMetadata = {
  presentationTime: number;
  expectedDisplayTime: number;
  width: number;
  height: number;
  mediaTime: number;
  presentedFrames: number;
};

type VideoFrameCallbackHandle = number;
type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: VideoFrameCallbackMetadata) => void
  ) => VideoFrameCallbackHandle;
  cancelVideoFrameCallback?: (handle: VideoFrameCallbackHandle) => void;
};

function computeHighFidelityVideoBitrate(
  width: number,
  height: number,
  durationSec: number,
  sourceFileSizeBytes?: number
): number {
  const pixels = width * height;
  let floorBps = 10_000_000;
  if (pixels >= 3840 * 2160) floorBps = 55_000_000;
  else if (pixels >= 2560 * 1440) floorBps = 34_000_000;
  else if (pixels >= 1920 * 1080) floorBps = 22_000_000;
  else if (pixels >= 1280 * 720) floorBps = 15_000_000;

  let sourceScaledBps = 0;
  if (sourceFileSizeBytes && sourceFileSizeBytes > 0 && durationSec > 0.5) {
    const sourceTotalBps = (sourceFileSizeBytes * 8) / durationSec;
    // Give 1.6x headroom above original compressed bitrate so burned-in text stays razor-sharp
    sourceScaledBps = Math.round(sourceTotalBps * 1.6);
  }

  return Math.min(100_000_000, Math.max(floorBps, sourceScaledBps));
}

function buildExportFileName(
  fileNameBase: string | undefined,
  extension: "mp4" | "webm"
): string {
  const cleanBase =
    (fileNameBase || "translated-video")
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "translated-video";
  return `${cleanBase}-subtitled.${extension}`;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawCaptionOverlayOnCanvas(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  currentTimeSec: number,
  options: ExportVideoWithCaptionsOptions
) {
  const smart = resolveSmartTrackingState(
    options.segments,
    currentTimeSec,
    options.syncOffsetSec
  );
  const active = smart.displaySegment;
  if (!active) return;

  const mainText = sanitizeCaptionForTargetLanguage(
    active.translatedText,
    options.allowArabicScript
  );
  if (!mainText) return;

  const shortSide = Math.min(canvasWidth, canvasHeight);
  const scale = Math.max(0.55, Math.min(3.2, shortSide / 720));
  const mainFontPx = Math.round(
    (options.captionFontSize === "sm"
      ? 24
      : options.captionFontSize === "md"
      ? 30
      : 36) * scale
  );
  const origFontPx = Math.round(mainFontPx * 0.66);
  const lineHeightMain = Math.round(mainFontPx * 1.36);
  const lineHeightOrig = Math.round(origFontPx * 1.32);

  const fontStack =
    '"IBM Plex Sans Arabic", "Plus Jakarta Sans", "Segoe UI", Tahoma, Arial, sans-serif';

  const maxBoxWidth = Math.round(canvasWidth * 0.88);
  const padX = Math.round(24 * scale);
  const padY = Math.round(14 * scale);
  const maxTextWidth = maxBoxWidth - padX * 2;

  const captionDir = detectTextDirection(
    mainText,
    options.targetLanguageLabel
  );
  const origDir = detectTextDirection(
    active.originalText,
    options.detectedSourceLanguage
  );

  ctx.save();
  ctx.font = `700 ${mainFontPx}px ${fontStack}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  const mainLines = wrapCanvasText(ctx, mainText, maxTextWidth);

  const originalAllowed =
    options.showOriginalText &&
    Boolean(active.originalText) &&
    active.originalText.trim() !== mainText.trim();

  let origLines: string[] = [];
  if (originalAllowed) {
    ctx.font = `500 ${origFontPx}px ${fontStack}`;
    origLines = wrapCanvasText(ctx, active.originalText, maxTextWidth);
  }

  let widestLine = 0;
  ctx.font = `700 ${mainFontPx}px ${fontStack}`;
  for (const ln of mainLines) {
    widestLine = Math.max(widestLine, ctx.measureText(ln).width);
  }
  if (origLines.length > 0) {
    ctx.font = `500 ${origFontPx}px ${fontStack}`;
    for (const ln of origLines) {
      widestLine = Math.max(widestLine, ctx.measureText(ln).width);
    }
  }

  const boxWidth = Math.min(
    maxBoxWidth,
    Math.max(Math.round(200 * scale), Math.ceil(widestLine) + padX * 2)
  );
  const gapBetween = origLines.length > 0 ? Math.round(6 * scale) : 0;
  const boxHeight =
    padY * 2 +
    mainLines.length * lineHeightMain +
    gapBetween +
    origLines.length * lineHeightOrig;

  const marginY = Math.round(canvasHeight * 0.065);
  const boxX = Math.round((canvasWidth - boxWidth) / 2);
  const boxY =
    options.overlayPosition === "top"
      ? marginY
      : Math.max(marginY, canvasHeight - marginY - boxHeight);

  const cornerRadius =
    options.captionStyle === "cinema"
      ? Math.min(28 * scale, boxHeight / 2)
      : Math.round(14 * scale);

  if (options.captionStyle !== "outline") {
    ctx.fillStyle =
      options.captionStyle === "cinema"
        ? "rgba(9, 9, 11, 0.90)"
        : "rgba(0, 0, 0, 0.80)";
    drawRoundedRectPath(ctx, boxX, boxY, boxWidth, boxHeight, cornerRadius);
    ctx.fill();

    ctx.strokeStyle =
      options.captionStyle === "cinema"
        ? "rgba(52, 211, 153, 0.28)"
        : "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = Math.max(1, Math.round(1.5 * scale));
    ctx.stroke();

    if (smart.progressPct > 0) {
      ctx.save();
      drawRoundedRectPath(ctx, boxX, boxY, boxWidth, boxHeight, cornerRadius);
      ctx.clip();
      const barH = Math.max(2, Math.round(3 * scale));
      ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
      ctx.fillRect(boxX, boxY + boxHeight - barH, boxWidth, barH);
      ctx.fillStyle = "#34d399";
      const fillW = Math.round((boxWidth * smart.progressPct) / 100);
      if (captionDir === "rtl") {
        ctx.fillRect(boxX + boxWidth - fillW, boxY + boxHeight - barH, fillW, barH);
      } else {
        ctx.fillRect(boxX, boxY + boxHeight - barH, fillW, barH);
      }
      ctx.restore();
    }
  }

  ctx.font = `700 ${mainFontPx}px ${fontStack}`;
  ctx.direction = captionDir;
  ctx.textAlign = "center";

  const centerX = canvasWidth / 2;
  let cursorY = boxY + padY + lineHeightMain / 2;

  const totalWords = mainText.trim().split(/\s+/).filter(Boolean).length;
  const shouldHighlightWords =
    options.wordFollow && !smart.isBridgedHold && totalWords > 1;

  if (!shouldHighlightWords) {
    for (const line of mainLines) {
      if (options.captionStyle === "outline") {
        ctx.lineJoin = "round";
        ctx.strokeStyle = "rgba(0, 0, 0, 0.92)";
        ctx.lineWidth = Math.max(3, Math.round(5 * scale));
        ctx.strokeText(line, centerX, cursorY, maxTextWidth);
      }
      ctx.fillStyle = smart.isBridgedHold ? "rgba(255, 255, 255, 0.88)" : "#ffffff";
      ctx.fillText(line, centerX, cursorY, maxTextWidth);
      cursorY += lineHeightMain;
    }
  } else {
    let globalWordIdx = 0;
    const spaceWidth = ctx.measureText(" ").width;

    for (const line of mainLines) {
      const lineWords = line.split(/\s+/).filter(Boolean);
      const wordWidths = lineWords.map((w) => ctx.measureText(w).width);
      const totalLineW =
        wordWidths.reduce((sum, w) => sum + w, 0) +
        Math.max(0, lineWords.length - 1) * spaceWidth;

      let wordCursorX =
        captionDir === "rtl"
          ? centerX + totalLineW / 2
          : centerX - totalLineW / 2;

      for (let i = 0; i < lineWords.length; i++) {
        const w = lineWords[i];
        const wWidth = wordWidths[i];
        const isCurrent = globalWordIdx === smart.highlightedWordCount - 1;
        const isSpoken = globalWordIdx < smart.highlightedWordCount;

        const wordCenterX =
          captionDir === "rtl"
            ? wordCursorX - wWidth / 2
            : wordCursorX + wWidth / 2;

        if (options.captionStyle === "outline") {
          ctx.lineJoin = "round";
          ctx.strokeStyle = "rgba(0, 0, 0, 0.92)";
          ctx.lineWidth = Math.max(3, Math.round(5 * scale));
          ctx.strokeText(w, wordCenterX, cursorY);
        }

        ctx.fillStyle = isCurrent
          ? "#6ee7b7"
          : isSpoken
          ? "#ffffff"
          : "rgba(212, 212, 216, 0.78)";
        ctx.fillText(w, wordCenterX, cursorY);

        if (captionDir === "rtl") {
          wordCursorX -= wWidth + spaceWidth;
        } else {
          wordCursorX += wWidth + spaceWidth;
        }
        globalWordIdx += 1;
      }

      cursorY += lineHeightMain;
    }
  }

  if (origLines.length > 0) {
    cursorY += gapBetween - (lineHeightMain - lineHeightOrig) / 2;
    ctx.font = `500 ${origFontPx}px ${fontStack}`;
    ctx.direction = origDir;
    for (const line of origLines) {
      if (options.captionStyle === "outline") {
        ctx.lineJoin = "round";
        ctx.strokeStyle = "rgba(0, 0, 0, 0.9)";
        ctx.lineWidth = Math.max(2, Math.round(3.5 * scale));
        ctx.strokeText(line, centerX, cursorY);
      }
      ctx.fillStyle = "rgba(228, 228, 231, 0.92)";
      ctx.fillText(line, centerX, cursorY);
      cursorY += lineHeightOrig;
    }
  }

  ctx.restore();
}

async function prepareVideoElementForExport(
  video: VideoWithFrameCallback,
  signal?: AbortSignal
): Promise<{ width: number; height: number; durationSec: number }> {
  await new Promise<void>((resolve, reject) => {
    if (video.readyState >= 3) {
      resolve();
      return;
    }
    const onReady = () => {
      detach();
      resolve();
    };
    const onError = () => {
      detach();
      reject(new Error("EXPORT_VIDEO_LOAD_FAILED"));
    };
    const onAbort = () => {
      detach();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const detach = () => {
      video.removeEventListener("canplay", onReady);
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };
    video.addEventListener("canplay", onReady);
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

  if (video.currentTime > 0.01) {
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        video.removeEventListener("seeked", onSeeked);
        resolve();
      };
      video.addEventListener("seeked", onSeeked, { once: true });
      video.currentTime = 0;
    });
  } else {
    video.currentTime = 0;
  }

  const rawW = video.videoWidth || 1280;
  const rawH = video.videoHeight || 720;
  const width = Math.max(2, rawW - (rawW % 2));
  const height = Math.max(2, rawH - (rawH % 2));
  const durationSec =
    Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;

  return { width, height, durationSec };
}

async function decodeOriginalAudioBuffer(
  options: ExportVideoWithCaptionsOptions
): Promise<{ buffer: AudioBuffer | null; sourceBytes: number }> {
  let blob = options.sourceBlob;
  let sourceBytes = options.sourceFileSizeBytes || blob?.size || 0;

  if (!blob) {
    try {
      const res = await fetch(options.videoSrc, {
        mode: options.isRemoteUrl ? "cors" : "same-origin",
        signal: options.signal,
      });
      if (res.ok) {
        blob = await res.blob();
        sourceBytes = Math.max(sourceBytes, blob.size);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      return { buffer: null, sourceBytes };
    }
  }

  if (!blob) return { buffer: null, sourceBytes };

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return { buffer: null, sourceBytes };

  const ctx = new AudioCtx();
  try {
    const arr = await blob.arrayBuffer();
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const decoded = await ctx.decodeAudioData(arr);
    return { buffer: decoded, sourceBytes };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    return { buffer: null, sourceBytes };
  } finally {
    ctx.close().catch(() => undefined);
  }
}

async function resampleAudioBuffer(
  buffer: AudioBuffer,
  targetSampleRate: number,
  targetChannels: number
): Promise<AudioBuffer> {
  if (
    buffer.sampleRate === targetSampleRate &&
    buffer.numberOfChannels === targetChannels
  ) {
    return buffer;
  }
  const length = Math.max(
    1,
    Math.ceil(buffer.duration * targetSampleRate)
  );
  const offline = new OfflineAudioContext(
    targetChannels,
    length,
    targetSampleRate
  );
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0);
  return await offline.startRendering();
}

interface WebCodecsPipelinePlan {
  container: "mp4" | "webm";
  mimeType: string;
  videoConfig: VideoEncoderConfig;
  muxerVideoCodec: "avc" | "vp9" | "V_VP9" | "V_VP8";
  audioConfig: AudioEncoderConfig | null;
  muxerAudioCodec: "aac" | "opus" | "A_OPUS" | null;
}

async function resolveWebCodecsPlan(
  width: number,
  height: number,
  bitrate: number,
  audioBuffer: AudioBuffer | null
): Promise<WebCodecsPipelinePlan | null> {
  if (
    typeof VideoEncoder === "undefined" ||
    typeof VideoFrame === "undefined"
  ) {
    return null;
  }

  const h264Candidates = [
    "avc1.640033", // High Profile L5.1 (up to 4K)
    "avc1.640032", // High Profile L5.0
    "avc1.64002A", // High Profile L4.2 (up to 1080p60)
    "avc1.4D4028", // Main Profile L4.0
    "avc1.42E01F", // Baseline
  ];

  const tryVideoSupport = async (
    codecs: string[]
  ): Promise<VideoEncoderConfig | null> => {
    for (const codec of codecs) {
      // Use realtime latencyMode so H.264/VP9 emits strictly monotonic P/I frames with zero B-frame PTS/DTS reorder stutter
      const qualityConfig: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        framerate: 60,
        bitrateMode: "variable",
        latencyMode: "realtime",
        hardwareAcceleration: "no-preference",
      };
      try {
        const res = await VideoEncoder.isConfigSupported(qualityConfig);
        if (res.supported && res.config) {
          return res.config;
        }
      } catch {
        // Retry without latencyMode/bitrateMode constraints
      }

      const basicConfig: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
      };
      try {
        const res = await VideoEncoder.isConfigSupported(basicConfig);
        if (res.supported && res.config) {
          return res.config;
        }
      } catch {
        // Continue to next codec
      }
    }
    return null;
  };

  const channels = audioBuffer
    ? Math.min(2, Math.max(1, audioBuffer.numberOfChannels))
    : 0;
  const rawSampleRate = audioBuffer ? audioBuffer.sampleRate : 48000;

  // 1) Prefer crisp High-Profile MP4 (H.264 + AAC) when both are supported
  const h264Config = await tryVideoSupport(h264Candidates);
  if (h264Config) {
    if (!audioBuffer) {
      return {
        container: "mp4",
        mimeType: "video/mp4",
        videoConfig: h264Config,
        muxerVideoCodec: "avc",
        audioConfig: null,
        muxerAudioCodec: null,
      };
    }
    if (typeof AudioEncoder !== "undefined" && typeof AudioData !== "undefined") {
      const aacSampleRate =
        rawSampleRate === 44100 || rawSampleRate === 48000
          ? rawSampleRate
          : 48000;
      const aacCfg: AudioEncoderConfig = {
        codec: "mp4a.40.2",
        numberOfChannels: channels,
        sampleRate: aacSampleRate,
        bitrate: 320_000,
      };
      try {
        const aacSupport = await AudioEncoder.isConfigSupported(aacCfg);
        if (aacSupport.supported && aacSupport.config) {
          return {
            container: "mp4",
            mimeType: "video/mp4",
            videoConfig: h264Config,
            muxerVideoCodec: "avc",
            audioConfig: aacSupport.config,
            muxerAudioCodec: "aac",
          };
        }
      } catch {
        // Try WebM fallback below
      }
    }
  }

  // 2) Fallback to WebM (VP9 / VP8 + Opus 256kbps — universally supported in Chrome/Firefox/Edge)
  const vp9Config = await tryVideoSupport([
    "vp09.00.41.08",
    "vp09.00.31.08",
    "vp8",
  ]);
  if (vp9Config) {
    const isVp9 = vp9Config.codec.startsWith("vp09");
    if (!audioBuffer) {
      return {
        container: "webm",
        mimeType: isVp9 ? "video/webm;codecs=vp9" : "video/webm;codecs=vp8",
        videoConfig: vp9Config,
        muxerVideoCodec: isVp9 ? "V_VP9" : "V_VP8",
        audioConfig: null,
        muxerAudioCodec: null,
      };
    }

    if (typeof AudioEncoder !== "undefined" && typeof AudioData !== "undefined") {
      const opusCfg: AudioEncoderConfig = {
        codec: "opus",
        numberOfChannels: channels,
        sampleRate: 48000,
        bitrate: 320_000,
      };
      try {
        const opusSupport = await AudioEncoder.isConfigSupported(opusCfg);
        if (opusSupport.supported && opusSupport.config) {
          return {
            container: "webm",
            mimeType: isVp9
              ? "video/webm;codecs=vp9,opus"
              : "video/webm;codecs=vp8,opus",
            videoConfig: vp9Config,
            muxerVideoCodec: isVp9 ? "V_VP9" : "V_VP8",
            audioConfig: opusSupport.config,
            muxerAudioCodec: "A_OPUS",
          };
        }
      } catch {
        // Fall through
      }
    }
  }

  return null;
}

async function encodeAudioBufferWithWebCodecs(
  audioBuffer: AudioBuffer,
  audioConfig: AudioEncoderConfig,
  onEncodedChunk: (
    chunk: EncodedAudioChunk,
    meta?: EncodedAudioChunkMetadata
  ) => void,
  signal?: AbortSignal
): Promise<void> {
  const targetRate = audioConfig.sampleRate;
  const targetChannels = audioConfig.numberOfChannels;
  const normalized = await resampleAudioBuffer(
    audioBuffer,
    targetRate,
    targetChannels
  );

  let encoderError: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      onEncodedChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(audioConfig);

  const blockFrames = 4096;
  const totalFrames = normalized.length;
  const channelArrays: Float32Array[] = [];
  for (let ch = 0; ch < targetChannels; ch++) {
    channelArrays.push(normalized.getChannelData(ch));
  }

  for (let offset = 0; offset < totalFrames; offset += blockFrames) {
    if (signal?.aborted) {
      encoder.close();
      throw new DOMException("Aborted", "AbortError");
    }
    if (encoderError) {
      encoder.close();
      throw encoderError;
    }

    const count = Math.min(blockFrames, totalFrames - offset);
    const planar = new Float32Array(count * targetChannels);
    for (let ch = 0; ch < targetChannels; ch++) {
      planar.set(
        channelArrays[ch].subarray(offset, offset + count),
        ch * count
      );
    }

    const audioData = new AudioData({
      format: "f32-planar",
      sampleRate: targetRate,
      numberOfFrames: count,
      numberOfChannels: targetChannels,
      timestamp: Math.round((offset / targetRate) * 1_000_000),
      data: planar,
    });

    encoder.encode(audioData);
    audioData.close();

    if (encoder.encodeQueueSize > 32) {
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  await encoder.flush();
  encoder.close();
  if (encoderError) throw encoderError;
}

async function exportWithWebCodecs(
  options: ExportVideoWithCaptionsOptions
): Promise<ExportVideoWithCaptionsResult | null> {
  const video = document.createElement("video") as VideoWithFrameCallback;
  if (!video.requestVideoFrameCallback) {
    return null;
  }

  video.preload = "auto";
  video.playsInline = true;
  video.muted = true;
  if (options.isRemoteUrl) {
    video.crossOrigin = "anonymous";
  }
  video.src = options.videoSrc;

  let vfcId = 0;
  let videoEncoder: VideoEncoder | null = null;

  const cleanup = () => {
    if (vfcId && video.cancelVideoFrameCallback) {
      try {
        video.cancelVideoFrameCallback(vfcId);
      } catch {
        // Ignore
      }
      vfcId = 0;
    }
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch {
      // Ignore
    }
    if (videoEncoder && videoEncoder.state !== "closed") {
      try {
        videoEncoder.close();
      } catch {
        // Ignore
      }
    }
  };

  try {
    const [{ width, height, durationSec }, audioResult] = await Promise.all([
      prepareVideoElementForExport(video, options.signal),
      decodeOriginalAudioBuffer(options),
    ]);

    const bitrate = computeHighFidelityVideoBitrate(
      width,
      height,
      durationSec,
      audioResult.sourceBytes || options.sourceFileSizeBytes
    );

    const plan = await resolveWebCodecsPlan(
      width,
      height,
      bitrate,
      audioResult.buffer
    );
    if (!plan) {
      return null;
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      return null;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    let mp4Muxer: Mp4Muxer<Mp4ArrayBufferTarget> | null = null;
    let mp4Target: Mp4ArrayBufferTarget | null = null;
    let webmMuxer: WebmMuxer<WebmArrayBufferTarget> | null = null;
    let webmTarget: WebmArrayBufferTarget | null = null;

    if (plan.container === "mp4") {
      mp4Target = new Mp4ArrayBufferTarget();
      mp4Muxer = new Mp4Muxer({
        target: mp4Target,
        video: {
          codec: "avc",
          width,
          height,
        },
        ...(plan.audioConfig
          ? {
              audio: {
                codec: "aac",
                numberOfChannels: plan.audioConfig.numberOfChannels,
                sampleRate: plan.audioConfig.sampleRate,
              },
            }
          : {}),
        fastStart: "in-memory",
        firstTimestampBehavior: "strict",
      });
    } else {
      webmTarget = new WebmArrayBufferTarget();
      webmMuxer = new WebmMuxer({
        target: webmTarget,
        video: {
          codec: plan.muxerVideoCodec === "V_VP8" ? "V_VP8" : "V_VP9",
          width,
          height,
        },
        ...(plan.audioConfig
          ? {
              audio: {
                codec: "A_OPUS",
                numberOfChannels: plan.audioConfig.numberOfChannels,
                sampleRate: plan.audioConfig.sampleRate,
              },
            }
          : {}),
        firstTimestampBehavior: "strict",
      });
    }

    let encoderFatalError: Error | null = null;
    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (mp4Muxer) {
          mp4Muxer.addVideoChunk(chunk, meta);
        } else if (webmMuxer) {
          webmMuxer.addVideoChunk(chunk, meta);
        }
      },
      error: (err) => {
        encoderFatalError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoEncoder.configure(plan.videoConfig);

    // Encode pristine original audio track completely before or alongside frame loop
    if (audioResult.buffer && plan.audioConfig) {
      await encodeAudioBufferWithWebCodecs(
        audioResult.buffer,
        plan.audioConfig,
        (chunk, meta) => {
          if (mp4Muxer) {
            mp4Muxer.addAudioChunk(chunk, meta);
          } else if (webmMuxer) {
            webmMuxer.addAudioChunk(chunk, meta);
          }
        },
        options.signal
      );
    }

    let frameIndex = 0;
    let lastPresentedFrames = -1;
    let lastMediaTimeSec = 0;
    let lastTimestampUs = -1;
    let lastKeyFrameUs = 0;
    let isBackpressurePausing = false;
    let isThrottledRate = false;

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener("abort", onAbort);
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("error", onError);
        if (vfcId && video.cancelVideoFrameCallback) {
          try {
            video.cancelVideoFrameCallback(vfcId);
          } catch {
            // Ignore
          }
          vfcId = 0;
        }
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      };

      const onAbort = () => {
        finish(new DOMException("Aborted", "AbortError"));
      };

      const onError = () => {
        finish(new Error("EXPORT_VIDEO_PLAYBACK_FAILED"));
      };

      const encodeCanvasAtTime = (mediaTimeSec: number) => {
        if (!videoEncoder || settled) return;
        if (encoderFatalError) {
          finish(encoderFatalError);
          return;
        }

        ctx.drawImage(video, 0, 0, width, height);
        drawCaptionOverlayOnCanvas(ctx, width, height, mediaTimeSec, options);

        // Preserve exact media timeline from 0.000s so audio & video remain locked in sync
        const relUs = Math.max(0, Math.round(mediaTimeSec * 1_000_000));
        const timestampUs =
          frameIndex === 0 ? 0 : Math.max(lastTimestampUs + 1000, relUs);

        const isKey =
          frameIndex === 0 || timestampUs - lastKeyFrameUs >= 2_000_000;
        if (isKey) {
          lastKeyFrameUs = timestampUs;
        }

        const frame = new VideoFrame(canvas, { timestamp: timestampUs });
        try {
          videoEncoder.encode(frame, { keyFrame: isKey });
        } finally {
          frame.close();
        }

        lastMediaTimeSec = mediaTimeSec;
        lastTimestampUs = timestampUs;
        frameIndex += 1;

        if (durationSec > 0 && options.onProgress) {
          const pct = Math.min(
            99,
            Math.max(1, Math.round((mediaTimeSec / durationSec) * 100))
          );
          options.onProgress({
            percent: pct,
            currentSec: mediaTimeSec,
            durationSec,
          });
        }
      };

      const onEnded = () => {
        const finalSec = durationSec || video.currentTime || lastMediaTimeSec;
        if (frameIndex === 0 || finalSec > lastMediaTimeSec + 0.02) {
          encodeCanvasAtTime(finalSec);
        }
        finish();
      };

      options.signal?.addEventListener("abort", onAbort, { once: true });
      video.addEventListener("ended", onEnded, { once: true });
      video.addEventListener("error", onError, { once: true });

      const onFrame = async (
        _now: number,
        metadata: VideoFrameCallbackMetadata
      ) => {
        if (settled || options.signal?.aborted) return;
        if (encoderFatalError) {
          finish(encoderFatalError);
          return;
        }

        if (metadata.presentedFrames !== lastPresentedFrames) {
          lastPresentedFrames = metadata.presentedFrames;

          // Always encode the freshly presented frame first before adjusting backpressure
          encodeCanvasAtTime(metadata.mediaTime);

          if (videoEncoder && !settled && !options.signal?.aborted && !video.ended) {
            const q = videoEncoder.encodeQueueSize;
            if (q > 32 && !video.paused) {
              // Extreme emergency safety drain so memory stays bounded on low-spec devices
              isBackpressurePausing = true;
              video.pause();
              while (
                videoEncoder.encodeQueueSize > 8 &&
                !settled &&
                !options.signal?.aborted
              ) {
                await new Promise((r) => setTimeout(r, 8));
              }
              isBackpressurePausing = false;
              if (!settled && !options.signal?.aborted && !video.ended) {
                await video.play().catch(() => undefined);
              }
            } else if (q > 12 && !isThrottledRate) {
              // Smoothly slow playback to give encoder 2x headroom without decoder resets/drops
              isThrottledRate = true;
              video.playbackRate = 0.5;
            } else if (q <= 4 && isThrottledRate) {
              isThrottledRate = false;
              video.playbackRate = 1;
            }
          }
        }

        if (!settled && !video.ended && (!video.paused || isBackpressurePausing)) {
          vfcId = video.requestVideoFrameCallback!(onFrame);
        }
      };

      vfcId = video.requestVideoFrameCallback!(onFrame);
      video.play().catch(finish);
    });

    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (encoderFatalError) {
      throw encoderFatalError;
    }
    if (frameIndex === 0) {
      throw new Error("EXPORT_NO_FRAMES");
    }

    await videoEncoder.flush();
    videoEncoder.close();

    options.onProgress?.({
      percent: 100,
      currentSec: durationSec,
      durationSec,
    });

    if (mp4Muxer && mp4Target) {
      mp4Muxer.finalize();
      const blob = new Blob([mp4Target.buffer], { type: "video/mp4" });
      return {
        blob,
        mimeType: "video/mp4",
        extension: "mp4",
        fileName: buildExportFileName(options.fileNameBase, "mp4"),
        width,
        height,
      };
    }

    if (webmMuxer && webmTarget) {
      webmMuxer.finalize();
      const blob = new Blob([webmTarget.buffer], { type: plan.mimeType });
      return {
        blob,
        mimeType: plan.mimeType,
        extension: "webm",
        fileName: buildExportFileName(options.fileNameBase, "webm"),
        width,
        height,
      };
    }

    return null;
  } finally {
    cleanup();
  }
}

function pickSupportedRecorderFormat(): {
  mimeType: string;
  extension: "mp4" | "webm";
} {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("MEDIA_RECORDER_UNSUPPORTED");
  }

  const candidates: Array<{ mimeType: string; extension: "mp4" | "webm" }> = [
    { mimeType: "video/mp4;codecs=avc1.640033,mp4a.40.2", extension: "mp4" },
    { mimeType: "video/mp4;codecs=avc1.64002A,mp4a.40.2", extension: "mp4" },
    { mimeType: "video/mp4;codecs=avc1.4D4028,mp4a.40.2", extension: "mp4" },
    { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
    { mimeType: "video/mp4;codecs=h264,aac", extension: "mp4" },
    { mimeType: "video/mp4", extension: "mp4" },
    { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
    { mimeType: "video/webm", extension: "webm" },
  ];

  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // Ignore probe error
    }
  }

  return { mimeType: "", extension: "webm" };
}

async function exportWithMediaRecorderFallback(
  options: ExportVideoWithCaptionsOptions
): Promise<ExportVideoWithCaptionsResult> {
  const format = pickSupportedRecorderFormat();

  const video = document.createElement("video") as VideoWithFrameCallback;
  video.preload = "auto";
  video.playsInline = true;
  if (options.isRemoteUrl) {
    video.crossOrigin = "anonymous";
  }
  video.src = options.videoSrc;

  let audioCtx: AudioContext | null = null;
  let canvasStream: MediaStream | null = null;
  let combinedStream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let rafId = 0;
  let vfcId = 0;

  const cleanup = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (vfcId && video.cancelVideoFrameCallback) {
      try {
        video.cancelVideoFrameCallback(vfcId);
      } catch {
        // Ignore
      }
      vfcId = 0;
    }
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch {
      // Ignore cleanup error
    }
    if (canvasStream) {
      canvasStream.getTracks().forEach((t) => t.stop());
      canvasStream = null;
    }
    if (combinedStream) {
      combinedStream.getTracks().forEach((t) => t.stop());
      combinedStream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => undefined);
      audioCtx = null;
    }
  };

  try {
    const { width, height, durationSec } = await prepareVideoElementForExport(
      video,
      options.signal
    );

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("CANVAS_UNSUPPORTED");
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    canvasStream = canvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaElementSource(video);
        const dest = audioCtx.createMediaStreamDestination();
        source.connect(dest);
        if (audioCtx.state === "suspended") {
          await audioCtx.resume();
        }
        const audioTracks = dest.stream.getAudioTracks();
        for (const t of audioTracks) {
          tracks.push(t);
        }
      }
    } catch {
      // Proceed with video-only export if audio capture fails
    }

    combinedStream = new MediaStream(tracks);
    const recorderOptions: MediaRecorderOptions = {
      videoBitsPerSecond: computeHighFidelityVideoBitrate(
        width,
        height,
        durationSec,
        options.sourceFileSizeBytes || options.sourceBlob?.size
      ),
      audioBitsPerSecond: 320_000,
    };
    if (format.mimeType) {
      recorderOptions.mimeType = format.mimeType;
    }

    recorder = new MediaRecorder(combinedStream, recorderOptions);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    const resultPromise = new Promise<ExportVideoWithCaptionsResult>(
      (resolve, reject) => {
        if (!recorder) {
          reject(new Error("MEDIA_RECORDER_UNSUPPORTED"));
          return;
        }

        const abortHandler = () => {
          if (recorder && recorder.state !== "inactive") {
            try {
              recorder.stop();
            } catch {
              // Ignore
            }
          }
          reject(new DOMException("Aborted", "AbortError"));
        };
        options.signal?.addEventListener("abort", abortHandler, { once: true });

        recorder.onerror = () => {
          options.signal?.removeEventListener("abort", abortHandler);
          reject(new Error("MEDIA_RECORDER_FAILED"));
        };

        recorder.onstop = () => {
          options.signal?.removeEventListener("abort", abortHandler);
          if (options.signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
          }
          const finalMime =
            recorder?.mimeType || format.mimeType || "video/webm";
          const ext: "mp4" | "webm" = finalMime.includes("mp4") ? "mp4" : "webm";

          const blob = new Blob(chunks, { type: finalMime });
          resolve({
            blob,
            mimeType: finalMime,
            extension: ext,
            fileName: buildExportFileName(options.fileNameBase, ext),
            width,
            height,
          });
        };
      }
    );

    video.muted = false;
    video.volume = 1;

    const paintFrame = () => {
      if (options.signal?.aborted) return;
      ctx.drawImage(video, 0, 0, width, height);
      drawCaptionOverlayOnCanvas(
        ctx,
        width,
        height,
        video.currentTime || 0,
        options
      );

      if (durationSec > 0 && options.onProgress) {
        const pct = Math.min(
          99,
          Math.max(1, Math.round(((video.currentTime || 0) / durationSec) * 100))
        );
        options.onProgress({
          percent: pct,
          currentSec: video.currentTime || 0,
          durationSec,
        });
      }
    };

    const scheduleNextFrame = () => {
      if (options.signal?.aborted || video.ended || video.paused) return;
      if (video.requestVideoFrameCallback) {
        vfcId = video.requestVideoFrameCallback(() => {
          paintFrame();
          scheduleNextFrame();
        });
      } else {
        rafId = requestAnimationFrame(() => {
          paintFrame();
          scheduleNextFrame();
        });
      }
    };

    video.addEventListener(
      "ended",
      () => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (vfcId && video.cancelVideoFrameCallback) {
          try {
            video.cancelVideoFrameCallback(vfcId);
          } catch {
            // Ignore
          }
          vfcId = 0;
        }
        ctx.drawImage(video, 0, 0, width, height);
        drawCaptionOverlayOnCanvas(
          ctx,
          width,
          height,
          durationSec || video.currentTime || 0,
          options
        );
        options.onProgress?.({
          percent: 100,
          currentSec: durationSec,
          durationSec,
        });
        if (recorder && recorder.state !== "inactive") {
          recorder.stop();
        }
      },
      { once: true }
    );

    // Pre-paint crisp frame 0 BEFORE starting recorder so start frames are never blank
    paintFrame();
    recorder.start(1000);
    await video.play();
    scheduleNextFrame();

    return await resultPromise;
  } finally {
    cleanup();
  }
}

export async function exportVideoWithBurnedCaptions(
  options: ExportVideoWithCaptionsOptions
): Promise<ExportVideoWithCaptionsResult> {
  if (options.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  try {
    const webCodecsResult = await exportWithWebCodecs(options);
    if (webCodecsResult) {
      return webCodecsResult;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    // Fall back gracefully to high-bitrate MediaRecorder if WebCodecs encounters a codec quirk
  }

  return await exportWithMediaRecorderFallback(options);
}
