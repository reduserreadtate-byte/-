import type { LanguageId } from "../data/studioPresets";
import type { VideoTranslatedSegment } from "../services/geminiService";
import { uint8ArrayToBase64 } from "./wavUtils";

export interface TranslationLanguageOption {
  id: string;
  nativeName: string;
  arName: string;
  enName: string;
  promptLabel: string;
  dir: "rtl" | "ltr";
  studioLangId?: LanguageId;
}

export const COMPREHENSIVE_TRANSLATION_LANGUAGES: TranslationLanguageOption[] = [
  {
    id: "ar",
    nativeName: "العربية",
    arName: "العربية",
    enName: "Arabic",
    promptLabel: "Arabic",
    dir: "rtl",
    studioLangId: "arabic",
  },
  {
    id: "en",
    nativeName: "English",
    arName: "الإنجليزية",
    enName: "English",
    promptLabel: "English",
    dir: "ltr",
    studioLangId: "english",
  },
  {
    id: "fr",
    nativeName: "Français",
    arName: "الفرنسية",
    enName: "French",
    promptLabel: "French",
    dir: "ltr",
    studioLangId: "french",
  },
  {
    id: "es",
    nativeName: "Español",
    arName: "الإسبانية",
    enName: "Spanish",
    promptLabel: "Spanish",
    dir: "ltr",
    studioLangId: "spanish",
  },
  {
    id: "tr",
    nativeName: "Türkçe",
    arName: "التركية",
    enName: "Turkish",
    promptLabel: "Turkish",
    dir: "ltr",
    studioLangId: "turkish",
  },
  {
    id: "de",
    nativeName: "Deutsch",
    arName: "الألمانية",
    enName: "German",
    promptLabel: "German",
    dir: "ltr",
    studioLangId: "german",
  },
  {
    id: "it",
    nativeName: "Italiano",
    arName: "الإيطالية",
    enName: "Italian",
    promptLabel: "Italian",
    dir: "ltr",
    studioLangId: "italian",
  },
  {
    id: "pt",
    nativeName: "Português",
    arName: "البرتغالية",
    enName: "Portuguese",
    promptLabel: "Portuguese",
    dir: "ltr",
    studioLangId: "portuguese",
  },
  {
    id: "ru",
    nativeName: "Русский",
    arName: "الروسية",
    enName: "Russian",
    promptLabel: "Russian",
    dir: "ltr",
    studioLangId: "russian",
  },
  {
    id: "zh",
    nativeName: "中文",
    arName: "الصينية",
    enName: "Chinese (Mandarin)",
    promptLabel: "Chinese (Simplified Mandarin)",
    dir: "ltr",
  },
  {
    id: "ja",
    nativeName: "日本語",
    arName: "اليابانية",
    enName: "Japanese",
    promptLabel: "Japanese",
    dir: "ltr",
    studioLangId: "japanese",
  },
  {
    id: "ko",
    nativeName: "한국어",
    arName: "الكورية",
    enName: "Korean",
    promptLabel: "Korean",
    dir: "ltr",
    studioLangId: "korean",
  },
  {
    id: "hi",
    nativeName: "हिन्दी",
    arName: "الهندية",
    enName: "Hindi",
    promptLabel: "Hindi",
    dir: "ltr",
  },
  {
    id: "ur",
    nativeName: "اردو",
    arName: "الأردية",
    enName: "Urdu",
    promptLabel: "Urdu",
    dir: "rtl",
    studioLangId: "urdu",
  },
  {
    id: "fa",
    nativeName: "فارسی",
    arName: "الفارسية",
    enName: "Persian (Farsi)",
    promptLabel: "Persian (Farsi)",
    dir: "rtl",
  },
  {
    id: "ku",
    nativeName: "کوردی / Kurdî",
    arName: "الكردية (السورانية)",
    enName: "Kurdish (Sorani)",
    promptLabel: "Kurdish (Sorani)",
    dir: "rtl",
  },
  {
    id: "ps",
    nativeName: "پښتو",
    arName: "البشتوية",
    enName: "Pashto",
    promptLabel: "Pashto",
    dir: "rtl",
  },
  {
    id: "he",
    nativeName: "עברית",
    arName: "العبرية",
    enName: "Hebrew",
    promptLabel: "Hebrew",
    dir: "rtl",
  },
  {
    id: "id",
    nativeName: "Bahasa Indonesia",
    arName: "الإندونيسية",
    enName: "Indonesian",
    promptLabel: "Indonesian",
    dir: "ltr",
  },
  {
    id: "ms",
    nativeName: "Bahasa Melayu",
    arName: "الملايوية",
    enName: "Malay",
    promptLabel: "Malay",
    dir: "ltr",
  },
  {
    id: "bn",
    nativeName: "বাংলা",
    arName: "البنغالية",
    enName: "Bengali",
    promptLabel: "Bengali",
    dir: "ltr",
  },
  {
    id: "nl",
    nativeName: "Nederlands",
    arName: "الهولندية",
    enName: "Dutch",
    promptLabel: "Dutch",
    dir: "ltr",
  },
  {
    id: "pl",
    nativeName: "Polski",
    arName: "البولندية",
    enName: "Polish",
    promptLabel: "Polish",
    dir: "ltr",
  },
  {
    id: "sv",
    nativeName: "Svenska",
    arName: "السويدية",
    enName: "Swedish",
    promptLabel: "Swedish",
    dir: "ltr",
  },
  {
    id: "el",
    nativeName: "Ελληνικά",
    arName: "اليونانية",
    enName: "Greek",
    promptLabel: "Greek",
    dir: "ltr",
  },
  {
    id: "uk",
    nativeName: "Українська",
    arName: "الأوكرانية",
    enName: "Ukrainian",
    promptLabel: "Ukrainian",
    dir: "ltr",
  },
  {
    id: "sw",
    nativeName: "Kiswahili",
    arName: "السواحلية",
    enName: "Swahili",
    promptLabel: "Swahili",
    dir: "ltr",
  },
];

const RTL_LANGUAGE_KEYWORDS = [
  "arabic",
  "arab",
  "urdu",
  "persian",
  "farsi",
  "hebrew",
  "kurdish",
  "sorani",
  "pashto",
  "sindhi",
  "uyghur",
  "yiddish",
  "syriac",
  "aramaic",
  "divehi",
  "عرب",
  "عربية",
  "أردو",
  "اردو",
  "فارس",
  "عبر",
  "كرد",
  "پشتو",
  "سند",
  "سريان",
];

const RTL_CHAR_REGEX = /[\u0590-\u07FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const ARABIC_SCRIPT_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_SCRIPT_GLOBAL_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g;

export function containsArabicScript(text?: string): boolean {
  if (!text) return false;
  return ARABIC_SCRIPT_CHAR_REGEX.test(text);
}

export function isArabicTargetLanguage(languageInput?: string, langId?: string): boolean {
  if (langId === "ar" || langId === "arabic") return true;
  const trimmed = (languageInput || "").trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed === "arabic" ||
    trimmed === "arab" ||
    trimmed.includes("arabic") ||
    trimmed === "عربي" ||
    trimmed === "العربية" ||
    trimmed.includes("العربية") ||
    trimmed.includes("عربي")
  );
}

export function usesArabicScriptTarget(languageInput?: string, langId?: string): boolean {
  if (isArabicTargetLanguage(languageInput, langId)) return true;
  if (langId && ["ur", "fa", "ku", "ps"].includes(langId)) return true;
  const trimmed = (languageInput || "").trim().toLowerCase();
  if (!trimmed) return false;
  if (ARABIC_SCRIPT_CHAR_REGEX.test(trimmed)) return true;
  return [
    "urdu",
    "persian",
    "farsi",
    "kurdish",
    "sorani",
    "pashto",
    "sindhi",
    "uyghur",
    "divehi",
  ].some((kw) => trimmed.includes(kw));
}

export function sanitizeCaptionForTargetLanguage(
  text: string,
  allowArabicScript: boolean
): string {
  const clean = (text || "").trim();
  if (!clean || allowArabicScript) return clean;
  if (!ARABIC_SCRIPT_CHAR_REGEX.test(clean)) return clean;

  const withoutParens = clean.replace(/\s*\([^)]*[\u0600-\u06FF][^)]*\)/g, "");
  const withoutArabic = withoutParens
    .replace(ARABIC_SCRIPT_GLOBAL_REGEX, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return withoutArabic;
}

export function isRtlLanguageName(languageInput?: string): boolean {
  if (!languageInput) return false;
  const trimmed = languageInput.trim();
  if (!trimmed) return false;
  if (RTL_CHAR_REGEX.test(trimmed)) return true;

  const normalized = trimmed.toLowerCase();
  const preset = COMPREHENSIVE_TRANSLATION_LANGUAGES.find(
    (lang) =>
      lang.id === normalized ||
      lang.promptLabel.toLowerCase() === normalized ||
      lang.enName.toLowerCase() === normalized ||
      lang.arName.toLowerCase() === normalized
  );
  if (preset) return preset.dir === "rtl";

  return RTL_LANGUAGE_KEYWORDS.some((kw) => normalized.includes(kw));
}

export function detectTextDirection(text: string, fallbackLanguage?: string): "rtl" | "ltr" {
  if (text && RTL_CHAR_REGEX.test(text)) {
    return "rtl";
  }
  if (fallbackLanguage && isRtlLanguageName(fallbackLanguage)) {
    return "rtl";
  }
  return "ltr";
}

export function formatVideoClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function computePeakAmplitude(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 4) {
    const abs = Math.abs(samples[i] ?? 0);
    if (abs > peak) peak = abs;
  }
  return peak;
}

export function downsampleFloatBufferTo16kWavBase64(
  samples: Float32Array,
  inputSampleRate: number
): string {
  const targetRate = 16000;
  const safeInputRate =
    Number.isFinite(inputSampleRate) && inputSampleRate >= 8000 ? inputSampleRate : 48000;
  const ratio = safeInputRate / targetRate;
  const targetLength = Math.max(1, Math.floor(samples.length / ratio));
  const resampled = new Float32Array(targetLength);

  if (Math.abs(ratio - 1) < 0.01) {
    resampled.set(samples.subarray(0, targetLength));
  } else {
    for (let i = 0; i < targetLength; i++) {
      const srcPos = i * ratio;
      const idx0 = Math.floor(srcPos);
      const idx1 = Math.min(samples.length - 1, idx0 + 1);
      const frac = srcPos - idx0;
      const s0 = samples[idx0] ?? 0;
      const s1 = samples[idx1] ?? 0;
      resampled[i] = s0 + (s1 - s0) * frac;
    }
  }

  const totalPcmLength = resampled.length * 2;
  const output = new Uint8Array(44 + totalPcmLength);
  const view = new DataView(output.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      output[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + totalPcmLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, totalPcmLength, true);

  let offset = 44;
  for (let i = 0; i < resampled.length; i++) {
    const clamped = Math.max(-1, Math.min(1, resampled[i] ?? 0));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, Math.round(int16), true);
    offset += 2;
  }

  return uint8ArrayToBase64(output);
}

export function isExternalStreamingPlatformUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host.includes("youtube.com") ||
      host.includes("youtu.be") ||
      host.includes("vimeo.com") ||
      host.includes("dailymotion.com") ||
      host.includes("tiktok.com") ||
      host.includes("instagram.com") ||
      host.includes("facebook.com") ||
      host.includes("fb.watch") ||
      host.includes("twitch.tv") ||
      host.includes("x.com") ||
      host.includes("twitter.com")
    );
  } catch {
    return false;
  }
}

export async function probeRemoteVideoCors(
  rawUrl: string,
  signal?: AbortSignal
): Promise<
  | { ok: true }
  | { ok: false; reason: "invalid_url" | "youtube_host" | "cors_blocked" }
> {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
    if (!/^https?:$/i.test(parsed.protocol)) {
      return { ok: false, reason: "invalid_url" };
    }
  } catch {
    return { ok: false, reason: "invalid_url" };
  }

  if (isExternalStreamingPlatformUrl(trimmed)) {
    return { ok: false, reason: "youtube_host" };
  }

  try {
    const response = await fetch(trimmed, {
      method: "GET",
      mode: "cors",
      headers: { Range: "bytes=0-2047" },
      signal,
    });
    if (!response.ok) {
      return { ok: false, reason: "cors_blocked" };
    }
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) {
      return { ok: false, reason: "youtube_host" };
    }
    return { ok: true };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    return { ok: false, reason: "cors_blocked" };
  }
}

export async function fetchRemoteVideoAsFile(
  rawUrl: string,
  signal?: AbortSignal
): Promise<File> {
  const probe = await probeRemoteVideoCors(rawUrl, signal);
  if (!probe.ok) {
    throw new Error(
      probe.reason === "youtube_host"
        ? "EXTERNAL_HOST_UNSUPPORTED"
        : probe.reason === "invalid_url"
        ? "INVALID_URL"
        : "CORS_BLOCKED"
    );
  }

  const response = await fetch(rawUrl.trim(), { mode: "cors", signal });
  if (!response.ok) {
    throw new Error("CORS_BLOCKED");
  }
  const blob = await response.blob();
  const mime =
    blob.type && (blob.type.startsWith("video/") || blob.type.startsWith("audio/"))
      ? blob.type
      : "video/mp4";
  const pathParts = new URL(rawUrl.trim()).pathname.split("/");
  const lastName = pathParts[pathParts.length - 1] || "remote-video.mp4";
  return new File([blob], lastName, { type: mime });
}

interface AttachedVideoAudioPipeline {
  ctx: AudioContext;
  source: AudioNode | null;
  workletNode: AudioWorkletNode | null;
  legacyProcessor: ScriptProcessorNode | null;
  gainSink: GainNode;
  onSamples: ((samples: Float32Array, sampleRate: number) => void) | null;
  initStarted: boolean;
  destroyed: boolean;
  routedToDestination: boolean;
  captureTracks: MediaStreamTrack[];
}

const LIVE_PCM_WORKLET_CODE = `
class LivePcmTapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(4096);
    this._offset = 0;
    this._active = true;
    this.port.onmessage = (event) => {
      if (event.data && typeof event.data.active === "boolean") {
        this._active = event.data.active;
        if (!this._active) {
          this._offset = 0;
        }
      }
    };
  }

  process(inputs) {
    if (!this._active) return true;
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;

    let i = 0;
    while (i < ch0.length) {
      const space = 4096 - this._offset;
      const copyLen = Math.min(space, ch0.length - i);
      this._buf.set(ch0.subarray(i, i + copyLen), this._offset);
      this._offset += copyLen;
      i += copyLen;

      if (this._offset >= 4096) {
        const out = this._buf;
        this.port.postMessage(out, [out.buffer]);
        this._buf = new Float32Array(4096);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("live-pcm-tap", LivePcmTapProcessor);
`;

const videoPipelineMap = new WeakMap<HTMLVideoElement, AttachedVideoAudioPipeline>();

function tryAcquireCaptureAudioSource(
  ctx: AudioContext,
  videoEl: HTMLVideoElement
): { source: MediaStreamAudioSourceNode; tracks: MediaStreamTrack[] } | null {
  try {
    // Only use captureStream when unmuted so native <video> audio plays undisturbed via hardware A/V sync
    if (videoEl.muted || videoEl.volume === 0) {
      return null;
    }
    const captureFn =
      (
        videoEl as HTMLVideoElement & {
          captureStream?: () => MediaStream;
          mozCaptureStream?: () => MediaStream;
        }
      ).captureStream ||
      (
        videoEl as HTMLVideoElement & {
          mozCaptureStream?: () => MediaStream;
        }
      ).mozCaptureStream;
    if (typeof captureFn !== "function") {
      return null;
    }
    const stream = captureFn.call(videoEl);
    const audioTracks = stream.getAudioTracks();
    if (!audioTracks || audioTracks.length === 0) {
      return null;
    }
    const audioOnlyStream = new MediaStream(audioTracks);
    const source = ctx.createMediaStreamSource(audioOnlyStream);
    return { source, tracks: audioTracks };
  } catch {
    return null;
  }
}

async function initAudioPipelineAsync(
  videoEl: HTMLVideoElement,
  pipeline: AttachedVideoAudioPipeline
): Promise<void> {
  const { ctx, gainSink } = pipeline;
  if (pipeline.destroyed) return;

  // Prefer non-invasive captureStream so hardware A/V sync on <video> is never disturbed;
  // fall back cleanly to createMediaElementSource when needed.
  const captured = tryAcquireCaptureAudioSource(ctx, videoEl);
  let source: AudioNode;
  if (captured) {
    source = captured.source;
    pipeline.captureTracks = captured.tracks;
    pipeline.routedToDestination = false;
  } else {
    const mediaSource = ctx.createMediaElementSource(videoEl);
    // Keep original audio flowing cleanly to speakers when Web Audio owns the element
    mediaSource.connect(ctx.destination);
    source = mediaSource;
    pipeline.routedToDestination = true;
  }
  pipeline.source = source;

  // Prefer off-main-thread AudioWorkletNode so React/UI renders never stall audio or video frames
  if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
    let blobUrl = "";
    try {
      const blob = new Blob([LIVE_PCM_WORKLET_CODE], {
        type: "application/javascript",
      });
      blobUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(blobUrl);
      if (pipeline.destroyed) return;

      const workletNode = new AudioWorkletNode(ctx, "live-pcm-tap", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (pipeline.destroyed || !pipeline.onSamples) return;
        if (videoEl.paused || videoEl.ended) return;
        const samples = event.data;
        if (samples && samples.length > 0) {
          pipeline.onSamples(samples, ctx.sampleRate);
        }
      };
      workletNode.port.postMessage({ active: Boolean(pipeline.onSamples) });

      source.connect(workletNode);
      workletNode.connect(gainSink);
      gainSink.connect(ctx.destination);
      pipeline.workletNode = workletNode;
      return;
    } catch {
      // Fall back to ScriptProcessorNode below if worklets are unavailable/blocked
    } finally {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    }
  }

  if (pipeline.destroyed) return;

  const processor = ctx.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (pipeline.destroyed || !pipeline.onSamples) return;
    if (videoEl.paused || videoEl.ended) return;
    const ch0 = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(ch0.length);
    copy.set(ch0);
    pipeline.onSamples(copy, ctx.sampleRate);
  };

  source.connect(processor);
  processor.connect(gainSink);
  gainSink.connect(ctx.destination);
  pipeline.legacyProcessor = processor;
}

export function attachVideoAudioTap(
  videoEl: HTMLVideoElement,
  onSamples: (samples: Float32Array, sampleRate: number) => void
): { detach: () => void; sampleRate: number } {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    throw new Error("WEBAUDIO_UNSUPPORTED");
  }

  let pipeline = videoPipelineMap.get(videoEl);
  if (!pipeline || pipeline.destroyed) {
    let ctx: AudioContext;
    try {
      ctx = new AudioCtx({ latencyHint: "playback" });
    } catch {
      ctx = new AudioCtx();
    }
    const gainSink = ctx.createGain();
    gainSink.gain.value = 0;

    pipeline = {
      ctx,
      source: null,
      workletNode: null,
      legacyProcessor: null,
      gainSink,
      onSamples: null,
      initStarted: false,
      destroyed: false,
      routedToDestination: false,
      captureTracks: [],
    };
    videoPipelineMap.set(videoEl, pipeline);
  }

  if (pipeline.ctx.state === "suspended") {
    pipeline.ctx.resume().catch(() => undefined);
  }

  const currentPipeline = pipeline;
  currentPipeline.onSamples = onSamples;
  if (currentPipeline.workletNode) {
    currentPipeline.workletNode.port.postMessage({ active: true });
  }

  if (!currentPipeline.initStarted) {
    currentPipeline.initStarted = true;
    void initAudioPipelineAsync(videoEl, currentPipeline);
  }

  return {
    sampleRate: currentPipeline.ctx.sampleRate,
    detach: () => {
      if (currentPipeline.onSamples === onSamples) {
        currentPipeline.onSamples = null;
      }
      if (currentPipeline.workletNode) {
        try {
          currentPipeline.workletNode.port.postMessage({ active: false });
        } catch {
          // Ignore closed port
        }
      }
    },
  };
}

export function destroyVideoAudioTap(videoEl: HTMLVideoElement | null | undefined): void {
  if (!videoEl) return;
  const pipeline = videoPipelineMap.get(videoEl);
  if (!pipeline) return;
  videoPipelineMap.delete(videoEl);

  pipeline.destroyed = true;
  pipeline.onSamples = null;

  if (pipeline.workletNode) {
    try {
      pipeline.workletNode.port.postMessage({ active: false });
      pipeline.workletNode.port.onmessage = null;
      pipeline.workletNode.disconnect();
    } catch {
      // Ignore
    }
    pipeline.workletNode = null;
  }

  if (pipeline.legacyProcessor) {
    try {
      pipeline.legacyProcessor.onaudioprocess = null;
      pipeline.legacyProcessor.disconnect();
    } catch {
      // Ignore
    }
    pipeline.legacyProcessor = null;
  }

  if (pipeline.source) {
    try {
      pipeline.source.disconnect();
    } catch {
      // Ignore
    }
    pipeline.source = null;
  }

  try {
    pipeline.gainSink.disconnect();
  } catch {
    // Ignore
  }

  // Only stop tracks if we spawned a captureStream copy (not native media)
  for (const track of pipeline.captureTracks) {
    try {
      track.stop();
    } catch {
      // Ignore
    }
  }
  pipeline.captureTracks = [];

  if (pipeline.ctx.state !== "closed") {
    pipeline.ctx.close().catch(() => undefined);
  }
}

export function mergeTranslatedSegments(
  existing: VideoTranslatedSegment[],
  incoming: Array<{
    startSec: number;
    endSec: number;
    originalText: string;
    translatedText: string;
  }>,
  windowStartSec: number,
  windowEndSec: number,
  makeId: () => string
): VideoTranslatedSegment[] {
  const winStart = Math.max(0, windowStartSec - 0.15);
  const winEnd = windowEndSec + 0.15;

  const filteredExisting = existing.filter((seg) => {
    const mid = (seg.startSec + seg.endSec) / 2;
    return mid < winStart || mid > winEnd;
  });

  const additions: VideoTranslatedSegment[] = [];
  for (const item of incoming) {
    const orig = item.originalText.trim();
    const trans = item.translatedText.trim();
    if (!orig && !trans) continue;

    const duplicateNearby = [...filteredExisting, ...additions].some(
      (prev) =>
        Math.abs(prev.startSec - item.startSec) < 1.5 &&
        (prev.originalText.trim().toLowerCase() === orig.toLowerCase() ||
          prev.translatedText.trim().toLowerCase() === trans.toLowerCase())
    );
    if (duplicateNearby) continue;

    additions.push({
      id: makeId(),
      startSec: Number(Math.max(0, item.startSec).toFixed(3)),
      endSec: Number(Math.max(item.startSec + 0.4, item.endSec).toFixed(3)),
      originalText: orig || trans,
      translatedText: trans || orig,
    });
  }

  return [...filteredExisting, ...additions].sort((a, b) => a.startSec - b.startSec);
}

export function findActiveSegmentAtTime(
  segments: VideoTranslatedSegment[],
  currentTimeSec: number
): VideoTranslatedSegment | null {
  if (segments.length === 0) return null;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (currentTimeSec >= seg.startSec - 0.15 && currentTimeSec <= seg.endSec + 0.3) {
      return seg;
    }
  }
  return null;
}

export interface SmartTrackingState {
  adjustedTimeSec: number;
  activeSegment: VideoTranslatedSegment | null;
  displaySegment: VideoTranslatedSegment | null;
  isBridgedHold: boolean;
  activeIndex: number;
  previousSegment: VideoTranslatedSegment | null;
  nextSegment: VideoTranslatedSegment | null;
  progressPct: number;
  highlightedWordCount: number;
}

export function resolveSmartTrackingState(
  segments: VideoTranslatedSegment[],
  currentTimeSec: number,
  syncOffsetSec = 0
): SmartTrackingState {
  const adjustedTimeSec = Math.max(0, currentTimeSec + syncOffsetSec);

  if (segments.length === 0) {
    return {
      adjustedTimeSec,
      activeSegment: null,
      displaySegment: null,
      isBridgedHold: false,
      activeIndex: -1,
      previousSegment: null,
      nextSegment: null,
      progressPct: 0,
      highlightedWordCount: 0,
    };
  }

  let activeIdx = -1;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (adjustedTimeSec >= seg.startSec - 0.18 && adjustedTimeSec <= seg.endSec + 0.35) {
      activeIdx = i;
      break;
    }
  }

  if (activeIdx !== -1) {
    const active = segments[activeIdx];
    const span = Math.max(0.4, active.endSec - active.startSec);
    const ratio = Math.max(0, Math.min(1, (adjustedTimeSec - active.startSec) / span));
    const words = active.translatedText.trim().split(/\s+/).filter(Boolean);
    const highlightedWordCount =
      words.length > 0 ? Math.max(1, Math.min(words.length, Math.ceil(ratio * words.length))) : 0;

    return {
      adjustedTimeSec,
      activeSegment: active,
      displaySegment: active,
      isBridgedHold: false,
      activeIndex: activeIdx,
      previousSegment: activeIdx > 0 ? segments[activeIdx - 1] : null,
      nextSegment: activeIdx < segments.length - 1 ? segments[activeIdx + 1] : null,
      progressPct: Math.round(ratio * 100),
      highlightedWordCount,
    };
  }

  // Anti-flicker smart bridge: if speaker just finished a sentence within the last 1.8s
  // before the next sentence starts, keep holding it softly instead of flashing blank.
  let lastEndedIdx = -1;
  let upcomingIdx = -1;
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].endSec < adjustedTimeSec) {
      lastEndedIdx = i;
    } else if (upcomingIdx === -1 && segments[i].startSec > adjustedTimeSec) {
      upcomingIdx = i;
    }
  }

  const recentEnded = lastEndedIdx !== -1 ? segments[lastEndedIdx] : null;
  const upcoming = upcomingIdx !== -1 ? segments[upcomingIdx] : null;
  const gapSinceEnded = recentEnded ? adjustedTimeSec - recentEnded.endSec : Number.POSITIVE_INFINITY;
  const shouldBridge = Boolean(recentEnded && gapSinceEnded >= 0 && gapSinceEnded <= 1.8);

  return {
    adjustedTimeSec,
    activeSegment: null,
    displaySegment: shouldBridge ? recentEnded : null,
    isBridgedHold: shouldBridge,
    activeIndex: shouldBridge ? lastEndedIdx : -1,
    previousSegment: recentEnded,
    nextSegment: upcoming,
    progressPct: shouldBridge ? 100 : 0,
    highlightedWordCount: shouldBridge && recentEnded
      ? recentEnded.translatedText.trim().split(/\s+/).filter(Boolean).length
      : 0,
  };
}

