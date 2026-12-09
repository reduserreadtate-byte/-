import type { EmotionId, LanguageId, PaceId } from "../data/studioPresets";

export type GeminiErrorCode = "MISSING_API_KEY" | "QUOTA_EXCEEDED" | "API_ERROR";

export class GeminiClientError extends Error {
  status: number;
  code: GeminiErrorCode;
  retryAfter?: string;

  constructor(params: {
    message: string;
    status: number;
    code: GeminiErrorCode;
    retryAfter?: string;
  }) {
    super(params.message);
    this.name = "GeminiClientError";
    this.status = params.status;
    this.code = params.code;
    this.retryAfter = params.retryAfter;
  }
}

interface ApiErrorPayload {
  error?: string;
  code?: GeminiErrorCode;
  retryAfter?: string;
}

async function postJson<TResponse>(
  url: string,
  payload: unknown,
  signal?: AbortSignal
): Promise<TResponse> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });

  const rawText = await response.text();
  let parsed: (TResponse & ApiErrorPayload) | null = null;

  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as TResponse & ApiErrorPayload;
    } catch {
      if (!response.ok) {
        throw new GeminiClientError({
          message: rawText.slice(0, 200) || `Request failed (${response.status}).`,
          status: response.status,
          code: response.status === 429 ? "QUOTA_EXCEEDED" : "API_ERROR",
        });
      }
      throw new GeminiClientError({
        message: "Received an invalid response from the server.",
        status: 502,
        code: "API_ERROR",
      });
    }
  }

  if (!response.ok || !parsed) {
    throw new GeminiClientError({
      message: parsed?.error || `Request failed (${response.status}).`,
      status: response.status,
      code:
        parsed?.code ||
        (response.status === 429 ? "QUOTA_EXCEEDED" : "API_ERROR"),
      retryAfter: parsed?.retryAfter,
    });
  }

  return parsed;
}

export type ScriptPolishGoal = "pauses" | "documentary" | "diacritics";

export async function translateTextClient(params: {
  text: string;
  targetLanguage: LanguageId;
  signal?: AbortSignal;
}): Promise<{
  translatedText: string;
  transliteration: string;
  detectedSourceLanguage: string;
}> {
  return postJson(
    "/api/gemini/translate",
    {
      text: params.text,
      targetLanguage: params.targetLanguage,
    },
    params.signal
  );
}

export async function polishScriptClient(params: {
  text: string;
  language: LanguageId;
  emotion: EmotionId;
  goal: ScriptPolishGoal;
  signal?: AbortSignal;
}): Promise<{
  polishedText: string;
}> {
  return postJson(
    "/api/gemini/polish",
    {
      text: params.text,
      language: params.language,
      emotion: params.emotion,
      goal: params.goal,
    },
    params.signal
  );
}

export async function previewVoiceClient(params: {
  language: LanguageId;
  voiceName: string;
  voicePersonaHint?: string;
  emotion: EmotionId;
  pace: PaceId;
  customStyle?: string;
  isCustomVoice?: boolean;
  signal?: AbortSignal;
}): Promise<{
  audioBase64: string;
  previewText: string;
}> {
  return postJson(
    "/api/gemini/preview",
    {
      language: params.language,
      voiceName: params.voiceName,
      voicePersonaHint: params.voicePersonaHint,
      emotion: params.emotion,
      pace: params.pace,
      customStyle: params.customStyle,
      isCustomVoice: params.isCustomVoice,
    },
    params.signal
  );
}

export async function synthesizeSpeechClient(params: {
  text: string;
  language: LanguageId;
  voiceName: string;
  voicePersonaHint?: string;
  emotion: EmotionId;
  pace: PaceId;
  style?: string;
  mode: "single" | "dialogue";
  isCustomVoice?: boolean;
  speaker1Name?: string;
  speaker2Name?: string;
  speaker2VoiceName?: string;
  speaker2VoicePersonaHint?: string;
  speaker2Text?: string;
  signal?: AbortSignal;
}): Promise<{
  audioBase64: string;
  modelUsed: string;
}> {
  return postJson(
    "/api/gemini/synthesize",
    {
      text: params.text,
      language: params.language,
      voiceName: params.voiceName,
      voicePersonaHint: params.voicePersonaHint,
      emotion: params.emotion,
      pace: params.pace,
      style: params.style,
      mode: params.mode,
      isCustomVoice: params.isCustomVoice,
      speaker1Name: params.speaker1Name,
      speaker2Name: params.speaker2Name,
      speaker2VoiceName: params.speaker2VoiceName,
      speaker2VoicePersonaHint: params.speaker2VoicePersonaHint,
      speaker2Text: params.speaker2Text,
    },
    params.signal
  );
}

export type TranscribeMode = "clean" | "timestamps" | "speakers";

export interface TranscribeSegment {
  startSec: number;
  speaker?: string;
  text: string;
}

export async function transcribeMediaClient(params: {
  audioBase64: string;
  mimeType: string;
  languageHint: LanguageId | "auto";
  mode: TranscribeMode;
  chunkOffsetSec?: number;
  signal?: AbortSignal;
}): Promise<{
  text: string;
  segments: TranscribeSegment[];
}> {
  return postJson(
    "/api/gemini/transcribe",
    {
      audioBase64: params.audioBase64,
      mimeType: params.mimeType,
      languageHint: params.languageHint,
      mode: params.mode,
      chunkOffsetSec: params.chunkOffsetSec ?? 0,
    },
    params.signal
  );
}

export interface SpeechTranslationItem {
  languageId: LanguageId;
  translatedText: string;
  segments: TranscribeSegment[];
}

export async function translateSpeechMediaClient(params: {
  audioBase64: string;
  mimeType: string;
  sourceLanguageHint: LanguageId | "auto";
  targetLanguages: LanguageId[];
  includeTimestamps?: boolean;
  chunkOffsetSec?: number;
  signal?: AbortSignal;
}): Promise<{
  sourceTranscript: string;
  sourceSegments: TranscribeSegment[];
  detectedSourceLanguage: string;
  translations: SpeechTranslationItem[];
}> {
  return postJson(
    "/api/gemini/speech-translate",
    {
      audioBase64: params.audioBase64,
      mimeType: params.mimeType,
      sourceLanguageHint: params.sourceLanguageHint,
      targetLanguages: params.targetLanguages,
      includeTimestamps: Boolean(params.includeTimestamps),
      chunkOffsetSec: params.chunkOffsetSec ?? 0,
    },
    params.signal
  );
}
