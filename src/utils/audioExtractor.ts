import type { TranscribeSegment } from "../services/geminiService";
import { uint8ArrayToBase64 } from "./wavUtils";

export interface PreparedMediaChunk {
  audioBase64: string;
  mimeType: string;
  startSec: number;
  durationSec: number;
}

export interface PreparedMediaResult {
  chunks: PreparedMediaChunk[];
  totalDurationSec: number;
  extractedViaAudioTrack: boolean;
  isVideoFile: boolean;
}

const TRANSCRIBE_SAMPLE_RATE = 16000;
const CHUNK_DURATION_SEC = 70; // ~2.24 MB WAV -> ~2.99 MB base64 (safe under 4.5 MB limits)
const RAW_FALLBACK_MAX_BYTES = 3 * 1024 * 1024;

export function inferMediaMime(file: File): string {
  if (file.type && file.type.trim()) {
    return file.type.split(";")[0].trim().toLowerCase();
  }
  const name = file.name.toLowerCase();
  if (name.endsWith(".mp4") || name.endsWith(".m4v")) return "video/mp4";
  if (name.endsWith(".mov")) return "video/quicktime";
  if (name.endsWith(".webm")) return "video/webm";
  if (name.endsWith(".mp3") || name.endsWith(".mpeg")) return "audio/mpeg";
  if (name.endsWith(".m4a")) return "audio/mp4";
  if (name.endsWith(".aac")) return "audio/aac";
  if (name.endsWith(".wav")) return "audio/wav";
  if (name.endsWith(".ogg") || name.endsWith(".opus")) return "audio/ogg";
  if (name.endsWith(".flac")) return "audio/flac";
  return "audio/mp4";
}

export function isVideoLikeFile(file: File): boolean {
  const mime = inferMediaMime(file);
  const name = file.name.toLowerCase();
  return (
    mime.startsWith("video/") ||
    name.endsWith(".mp4") ||
    name.endsWith(".mov") ||
    name.endsWith(".mkv") ||
    name.endsWith(".webm")
  );
}

function encodeMonoSliceToWavBase64(
  samples: Float32Array,
  sampleRate: number
): string {
  const numFrames = samples.length;
  const totalPcmLength = numFrames * 2;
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
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, totalPcmLength, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = s < 0 ? s * 0x8000 : s * 0x7fff;
    view.setInt16(offset, Math.round(int16), true);
    offset += 2;
  }

  return uint8ArrayToBase64(output);
}

async function decodeWithBrowserAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    return await ctx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    ctx.close().catch(() => undefined);
  }
}

async function downsampleTo16kMono(decoded: AudioBuffer): Promise<Float32Array> {
  const targetLength = Math.max(1, Math.ceil(decoded.duration * TRANSCRIBE_SAMPLE_RATE));
  const offline = new OfflineAudioContext(1, targetLength, TRANSCRIBE_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

export async function prepareMediaForTranscription(
  file: File
): Promise<PreparedMediaResult> {
  const isVideo = isVideoLikeFile(file);
  const arrayBuffer = await file.arrayBuffer();

  try {
    const decoded = await decodeWithBrowserAudio(arrayBuffer);
    const totalDurationSec = decoded.duration;
    if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0.05) {
      throw new Error("EMPTY_AUDIO_TRACK");
    }

    const monoSamples = await downsampleTo16kMono(decoded);
    const framesPerChunk = CHUNK_DURATION_SEC * TRANSCRIBE_SAMPLE_RATE;
    const chunks: PreparedMediaChunk[] = [];

    for (let startFrame = 0; startFrame < monoSamples.length; startFrame += framesPerChunk) {
      const endFrame = Math.min(monoSamples.length, startFrame + framesPerChunk);
      const slice = monoSamples.subarray(startFrame, endFrame);
      if (slice.length === 0) continue;

      chunks.push({
        audioBase64: encodeMonoSliceToWavBase64(slice, TRANSCRIBE_SAMPLE_RATE),
        mimeType: "audio/wav",
        startSec: startFrame / TRANSCRIBE_SAMPLE_RATE,
        durationSec: slice.length / TRANSCRIBE_SAMPLE_RATE,
      });
    }

    if (chunks.length === 0) {
      throw new Error("EMPTY_AUDIO_TRACK");
    }

    return {
      chunks,
      totalDurationSec,
      extractedViaAudioTrack: true,
      isVideoFile: isVideo,
    };
  } catch (err) {
    if (err instanceof Error && err.message === "EMPTY_AUDIO_TRACK") {
      throw new Error("NO_AUDIO_TRACK");
    }

    if (file.size <= RAW_FALLBACK_MAX_BYTES) {
      return {
        chunks: [
          {
            audioBase64: uint8ArrayToBase64(new Uint8Array(arrayBuffer)),
            mimeType: inferMediaMime(file),
            startSec: 0,
            durationSec: 0,
          },
        ],
        totalDurationSec: 0,
        extractedViaAudioTrack: false,
        isVideoFile: isVideo,
      };
    }

    throw new Error("UNSUPPORTED_LARGE_MEDIA");
  }
}

export function formatMediaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "00:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatSrtClock(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000) % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(
    secs
  ).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function buildSrtFromTranscriptSegments(
  segments: TranscribeSegment[],
  totalDurationSec?: number
): string {
  if (segments.length === 0) return "";
  return segments
    .map((seg, idx) => {
      const start = Math.max(0, seg.startSec);
      const nextStart = segments[idx + 1]?.startSec;
      const fallbackEnd =
        totalDurationSec && totalDurationSec > start
          ? Math.min(totalDurationSec, start + 5)
          : start + 4;
      const end =
        nextStart && nextStart > start
          ? nextStart
          : fallbackEnd > start
          ? fallbackEnd
          : start + 3;
      const line = seg.speaker ? `${seg.speaker}: ${seg.text}` : seg.text;
      return `${idx + 1}\n${formatSrtClock(start)} --> ${formatSrtClock(end)}\n${line}`;
    })
    .join("\n\n");
}

export function extractDualDialogueFromTranscript(rawText: string): {
  speaker1: string;
  speaker2: string;
} | null {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const speakersSeen: string[] = [];
  const buckets = new Map<string, string[]>();

  for (const line of lines) {
    const cleanedLine = line.replace(/^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/, "");
    const match = cleanedLine.match(/^([^:]{1,28}):\s*(.+)$/);
    if (!match) continue;
    const spk = match[1].trim();
    const content = match[2].trim();
    if (!content) continue;
    if (!buckets.has(spk)) {
      speakersSeen.push(spk);
      buckets.set(spk, []);
    }
    buckets.get(spk)!.push(content);
  }

  if (speakersSeen.length < 2) return null;
  const s1 = buckets.get(speakersSeen[0])?.join(" ") ?? "";
  const s2 = buckets.get(speakersSeen[1])?.join(" ") ?? "";
  if (!s1 || !s2) return null;

  return { speaker1: s1, speaker2: s2 };
}
