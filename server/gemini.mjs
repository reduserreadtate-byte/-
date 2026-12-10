import { GoogleGenAI, Modality, ThinkingLevel, Type } from "@google/genai";

export const MAX_TOTAL_TRANSLATE_CHARS = 25000;
export const MAX_TTS_CHUNK_CHARS = 4000;

export class GeminiServerError extends Error {
  /** @param {{ message: string; status: number; code: "MISSING_API_KEY" | "QUOTA_EXCEEDED" | "API_ERROR"; retryAfter?: string }} params */
  constructor(params) {
    super(params.message);
    this.name = "GeminiServerError";
    this.status = params.status;
    this.code = params.code;
    this.retryAfter = params.retryAfter;
  }
}

export const LANGUAGE_GUIDANCE = {
  arabic: {
    label: "Arabic (العربية الفصحى)",
    styleHint:
      "Native eloquent Modern Standard Arabic speaker, crisp Makharij and balanced natural cadence",
    needsTransliteration: false,
    previewText: "أهلاً ومرحباً بكم! هذه عينة صوتية باللغة العربية وبالنبرة التي اخترتموها.",
  },
  turkish: {
    label: "Turkish (Türkçe)",
    styleHint:
      "Native Istanbul Turkish speaker, crystal-clear Turkish vowels, harmony, and natural intonation",
    needsTransliteration: false,
    previewText:
      "Merhaba! Bu, seçtiğiniz ses tonu ve duyguyla hazırlanmış kısa bir Türkçe ses örneğidir.",
  },
  english: {
    label: "English",
    styleHint:
      "Native articulate English speaker with clean broadcast diction and natural phrasing",
    needsTransliteration: false,
    previewText:
      "Hello! This is a brief voice preview showcasing your selected tone and pacing.",
  },
  french: {
    label: "French (Français)",
    styleHint:
      "Native French speaker with natural liaison, smooth rhythm, and clear articulation",
    needsTransliteration: false,
    previewText:
      "Bonjour ! Voici un court aperçu vocal en français avec le ton que vous avez choisi.",
  },
  spanish: {
    label: "Spanish (Español)",
    styleHint:
      "Native expressive Spanish speaker with clear syllable timing and warm articulation",
    needsTransliteration: false,
    previewText:
      "¡Hola! Esta es una breve muestra de voz en español con el tono que seleccionaste.",
  },
  urdu: {
    label: "Urdu (اردو)",
    styleHint:
      "Native Urdu speaker with authentic pronunciation, balanced diction, and natural cadence",
    needsTransliteration: true,
    previewText:
      "السلام علیکم! یہ آپ کے منتخب کردہ لہجے اور انداز میں اردو آواز کا ایک مختصر نمونہ ہے۔",
  },
  german: {
    label: "German (Deutsch)",
    styleHint:
      "Native Standard German speaker with crisp consonants, natural rhythm, and clear articulation",
    needsTransliteration: false,
    previewText:
      "Hallo! Dies ist eine kurze Stimmprobe auf Deutsch im gewählten Tonfall.",
  },
  italian: {
    label: "Italian (Italiano)",
    styleHint:
      "Native expressive Italian speaker with warm melodic cadence and clear vowel articulation",
    needsTransliteration: false,
    previewText:
      "Ciao! Questa è una breve anteprima vocale in italiano con il tono scelto.",
  },
  portuguese: {
    label: "Portuguese (Português)",
    styleHint:
      "Native Portuguese speaker with smooth rhythmic phrasing and warm natural intonation",
    needsTransliteration: false,
    previewText:
      "Olá! Esta é uma breve amostra de voz em português com o tom escolhido.",
  },
  russian: {
    label: "Russian (Русский)",
    styleHint:
      "Native Russian speaker with clear articulation, natural stress patterns, and expressive tone",
    needsTransliteration: false,
    previewText:
      "Здравствуйте! Это короткий образец голоса на русском языке в выбранной тональности.",
  },
  japanese: {
    label: "Japanese (日本語)",
    styleHint:
      "Native Standard Japanese speaker with natural pitch accent and smooth mora timing",
    needsTransliteration: false,
    previewText: "こんにちは。選択された声質とトーンによる日本語の音声サンプルです。",
  },
  korean: {
    label: "Korean (한국어)",
    styleHint:
      "Native Standard Korean speaker with clear articulation and natural sentence intonation",
    needsTransliteration: false,
    previewText:
      "안녕하세요! 선택하신 목소리와 분위기로 들려드리는 한국어 음성 미리듣기입니다.",
  },
};

const EMOTION_HINTS = {
  touching:
    "Deeply moving, emotional, heartfelt documentary delivery with warm resonance and meaningful pauses",
  sad: "Melancholic, sorrowful, subdued and poignant tone conveying quiet grief and reflection",
  calm: "Serene, calm, gentle, unhurried meditative tone",
  enthusiastic:
    "Energetic, inspiring, bright and passionate delivery filled with optimism",
  documentary:
    "Cinematic, authoritative, compelling documentary film narrator with gravitas",
  news: "Crisp, objective, professional broadcast news anchor",
  poetry: "Expressive, rhythmic literary and poetic recitation with graceful pauses",
};

const PACE_HINTS = {
  very_slow: "Speak very slowly and deliberately, giving weight to every phrase",
  slow: "Speak at a relaxed, measured, slightly slower documentary pace",
  normal: "Speak at a natural, balanced pace",
  fast: "Speak at a brisk, lively, energetic pace",
};

const ALLOWED_VOICES = new Set(["Kore", "Puck", "Charon", "Fenrir", "Zephyr"]);

const MAX_SERVER_AUDIO_CACHE = 30;
const serverAudioCache = new Map();
const modelQuotaCooldownUntil = new Map();

function getCachedServerAudio(key) {
  const existing = serverAudioCache.get(key);
  if (!existing) return null;
  serverAudioCache.delete(key);
  serverAudioCache.set(key, existing);
  return existing;
}

function setCachedServerAudio(key, value) {
  if (serverAudioCache.has(key)) {
    serverAudioCache.delete(key);
  }
  serverAudioCache.set(key, value);
  while (serverAudioCache.size > MAX_SERVER_AUDIO_CACHE) {
    const oldestKey = serverAudioCache.keys().next().value;
    if (oldestKey === undefined) break;
    serverAudioCache.delete(oldestKey);
  }
}

function isModelOnQuotaCooldown(modelName) {
  const until = modelQuotaCooldownUntil.get(modelName) ?? 0;
  if (!until) return false;
  if (Date.now() >= until) {
    modelQuotaCooldownUntil.delete(modelName);
    return false;
  }
  return true;
}

function markModelQuotaCooldown(modelName, isDailyQuota, retryAfterSeconds) {
  const defaultMs = isDailyQuota ? 10 * 60 * 1000 : 50 * 1000;
  const durationMs =
    !isDailyQuota &&
    typeof retryAfterSeconds === "number" &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
      ? Math.min(180, Math.max(10, Math.ceil(retryAfterSeconds))) * 1000
      : defaultMs;
  modelQuotaCooldownUntil.set(modelName, Date.now() + durationMs);
}

let cachedKey = "";
let cachedAi = null;
let cachedTtsAi = null;
let cachedLiveAi = null;

function getServerClients() {
  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new GeminiServerError({
      message: "GEMINI_API_KEY is not configured on the server.",
      status: 500,
      code: "MISSING_API_KEY",
    });
  }

  if (apiKey !== cachedKey || !cachedAi || !cachedTtsAi || !cachedLiveAi) {
    cachedKey = apiKey;
    serverAudioCache.clear();
    modelQuotaCooldownUntil.clear();
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }

  return { ai: cachedAi, ttsAi: cachedTtsAi, liveAi: cachedLiveAi };
}

function pcmBuffersToWavBase64(pcmBuffers, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const pcmData = Buffer.concat(pcmBuffers);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]).toString("base64");
}

function parseServerWavPcm(wavBase64) {
  const buf = Buffer.from(wavBase64, "base64");
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return { sampleRate: 24000, numChannels: 1, bitsPerSample: 16, pcm: buf.subarray(44) };
  }
  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataSize = buf.length - 44;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const payload = offset + 8;
    if (id === "fmt " && payload + 16 <= buf.length) {
      numChannels = buf.readUInt16LE(payload + 2);
      sampleRate = buf.readUInt32LE(payload + 4);
      bitsPerSample = buf.readUInt16LE(payload + 14);
    } else if (id === "data") {
      dataOffset = payload;
      dataSize = Math.min(size, buf.length - payload);
      break;
    }
    offset = payload + size + (size % 2);
  }
  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    pcm: buf.subarray(dataOffset, dataOffset + dataSize),
  };
}

function stitchServerWavBase64Pair(wavA, wavB, gapSec = 0.28) {
  const parsedA = parseServerWavPcm(wavA);
  const parsedB = parseServerWavPcm(wavB);
  const bytesPerSample = Math.max(1, Math.floor(parsedA.bitsPerSample / 8));
  const blockAlign = parsedA.numChannels * bytesPerSample;
  const gapSamples = Math.max(0, Math.round(gapSec * parsedA.sampleRate));
  const silenceBuf = Buffer.alloc(gapSamples * blockAlign);
  return pcmBuffersToWavBase64(
    [parsedA.pcm, silenceBuf, parsedB.pcm],
    parsedA.sampleRate,
    parsedA.numChannels,
    parsedA.bitsPerSample
  );
}

function extractErrorDetails(err) {
  let status = 500;
  let rawMessage = "Unexpected API error";
  let statusText = "";

  if (err && typeof err === "object") {
    status = err.status || err.error?.code || 500;
    rawMessage = err.error?.message || err.message || rawMessage;
    statusText = err.error?.status || "";
  }

  if (typeof rawMessage === "string" && rawMessage.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawMessage);
      if (parsed.error) {
        status = parsed.error.code || status;
        rawMessage = parsed.error.message || rawMessage;
        statusText = parsed.error.status || statusText;
      }
    } catch {
      // Keep original rawMessage
    }
  }

  const isQuotaError =
    status === 429 ||
    statusText === "RESOURCE_EXHAUSTED" ||
    /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage);

  const isDailyQuota =
    isQuotaError && /PerDay|FreeTier|retry in \d+h/i.test(rawMessage);

  const retryMatch = rawMessage.match(
    /Please retry in\s+([0-9]+(?:\.[0-9]+)?\s*(?:ms|s|m|h)(?:[0-9hms.\s]+)?)/i
  );
  let retryAfterText;
  let retryAfterSeconds;

  if (retryMatch) {
    const rawWait = retryMatch[1].trim().replace(/\.$/, "");
    const secOnly = rawWait.match(/^(\d+(?:\.\d+)?)\s*s$/i);
    if (secOnly) {
      const secs = Math.max(1, Math.ceil(Number.parseFloat(secOnly[1])));
      retryAfterSeconds = secs;
      retryAfterText = `${secs}s`;
    } else {
      retryAfterText = rawWait.replace(/\s+/g, "");
      const hms = rawWait.match(/(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i);
      if (hms) {
        const hrs = Number.parseFloat(hms[1] || "0") || 0;
        const mins = Number.parseFloat(hms[2] || "0") || 0;
        const secs = Number.parseFloat(hms[3] || "0") || 0;
        const total = Math.ceil(hrs * 3600 + mins * 60 + secs);
        if (total > 0) retryAfterSeconds = total;
      }
    }
  }

  const cleanMessage =
    typeof rawMessage === "string" &&
    /^\s*<(?:!doctype|html|head|body)/i.test(rawMessage)
      ? "Upstream AI service returned a temporary error. Please retry."
      : rawMessage;

  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: cleanMessage,
    isQuotaError,
    isDailyQuota,
    retryAfterText,
    retryAfterSeconds,
  };
}

function rethrowNormalizedError(err) {
  if (err instanceof DOMException && err.name === "AbortError") {
    throw err;
  }
  if (err instanceof GeminiServerError) {
    throw err;
  }
  const { status, message, isQuotaError, retryAfterText } = extractErrorDetails(err);
  throw new GeminiServerError({
    message,
    status,
    code: isQuotaError ? "QUOTA_EXCEEDED" : "API_ERROR",
    retryAfter: retryAfterText,
  });
}

async function withRetry(fn, signal, maxAttempts = 2) {
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        throw new DOMException("Aborted", "AbortError");
      }
      lastError = err;
      const { status, isDailyQuota, retryAfterSeconds } = extractErrorDetails(err);
      const retryable =
        status >= 500 ||
        (status === 429 && !isDailyQuota && typeof retryAfterSeconds === "number" && retryAfterSeconds <= 4);
      if (!retryable || attempt === maxAttempts - 1) {
        throw err;
      }
      const delayMs =
        status === 429 && retryAfterSeconds
          ? Math.min(4500, Math.ceil(retryAfterSeconds * 1000) + 250)
          : 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

const FLASH_FALLBACK_MODELS = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];

async function generateContentWithModelFallback({
  ai,
  buildRequest,
  signal,
  models = FLASH_FALLBACK_MODELS,
}) {
  const readyModels = models.filter((m) => !isModelOnQuotaCooldown(m));
  const candidateOrder = readyModels.length > 0 ? readyModels : models;
  let lastError;

  for (let idx = 0; idx < candidateOrder.length; idx++) {
    const modelName = candidateOrder[idx];
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    try {
      const request = buildRequest(modelName);
      return await withRetry(
        () =>
          ai.models.generateContent({
            model: modelName,
            ...request,
          }),
        signal
      );
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        throw new DOMException("Aborted", "AbortError");
      }
      lastError = err;
      const details = extractErrorDetails(err);
      const isNotFoundOrUnsupported =
        details.status === 404 ||
        details.status === 400 ||
        /not found|not supported|ListModels/i.test(details.message);

      if (details.isQuotaError || isNotFoundOrUnsupported) {
        markModelQuotaCooldown(
          modelName,
          details.isDailyQuota || isNotFoundOrUnsupported,
          details.retryAfterSeconds
        );
        if (idx < candidateOrder.length - 1) {
          continue;
        }
      } else if (details.status >= 500 && idx < candidateOrder.length - 1) {
        continue;
      }

      throw err;
    }
  }

  throw lastError;
}

async function synthesizeWithLiveFallback(params) {
  if (params.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const pcmChunks = [];
  let session = null;
  let settled = false;

  await new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeoutId);
      params.signal?.removeEventListener("abort", onAbort);
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
    };

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      finishError(new DOMException("Aborted", "AbortError"));
    };

    params.signal?.addEventListener("abort", onAbort, { once: true });

    const timeoutId = setTimeout(() => {
      if (pcmChunks.length > 0) {
        finishSuccess();
      } else {
        finishError(
          new GeminiServerError({
            message: "Live audio synthesis timed out.",
            status: 504,
            code: "API_ERROR",
          })
        );
      }
    }, 45000);

    params.liveAi.live
      .connect({
        model: "gemini-4-live",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: params.voiceName },
            },
          },
          systemInstruction: `You are a verbatim text-to-speech narrator. Read ONLY the exact user message aloud once in its original language, following this vocal direction: ${params.style}. Do not add greetings, commentary, answers, or extra words. Perform cues like <breath>, <laugh>, or <gasp> naturally without speaking the tag names.`,
        },
        callbacks: {
          onmessage: (message) => {
            for (const part of message.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                pcmChunks.push(Buffer.from(part.inlineData.data, "base64"));
              }
            }
            if (message.serverContent?.turnComplete) {
              if (pcmChunks.length > 0) {
                finishSuccess();
              } else {
                finishError(
                  new GeminiServerError({
                    message: "No audio data was returned by gemini-4-live.",
                    status: 502,
                    code: "API_ERROR",
                  })
                );
              }
            }
          },
          onerror: (event) => {
            const msg =
              event?.message ||
              event?.error?.message ||
              "Live speech session failed.";
            finishError(new Error(msg));
          },
          onclose: (event) => {
            if (pcmChunks.length > 0) {
              finishSuccess();
              return;
            }
            const reason = event?.reason || "Live speech connection closed without audio.";
            finishError(new Error(reason));
          },
        },
      })
      .then((connectedSession) => {
        if (settled) {
          try {
            connectedSession?.close();
          } catch {
            // Ignore
          }
          return;
        }
        session = connectedSession;
        session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: params.text }] }],
          turnComplete: true,
        });
      })
      .catch((err) => {
        finishError(err);
      });
  });

  if (pcmChunks.length === 0) {
    throw new GeminiServerError({
      message: "No audio data was returned by gemini-4-live.",
      status: 502,
      code: "API_ERROR",
    });
  }

  return {
    audioBase64: pcmBuffersToWavBase64(pcmChunks, 24000, 1, 16),
    modelUsed: "gemini-4-live",
  };
}

async function synthesizeSingleWithFallback(params) {
  const buildRequest = (model) =>
    params.ttsAi.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [
            {
              text: params.text,
              speechMetadata: {
                style: params.style,
              },
            },
          ],
        },
      ],
      config: {
        abortSignal: params.signal,
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: params.voiceName },
          },
        },
      },
    });

  const baseCandidates = params.preferVoiceDesign
    ? ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-4-live"]
    : ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts", "gemini-4-live"];

  const activeCandidates = baseCandidates.filter((m) => !isModelOnQuotaCooldown(m));
  const candidates = activeCandidates.length > 0 ? activeCandidates : baseCandidates;

  let lastError = null;
  let lastQuotaError = null;
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      if (model === "gemini-4-live") {
        return await synthesizeWithLiveFallback({
          liveAi: params.liveAi,
          text: params.text,
          style: params.style,
          voiceName: params.voiceName,
          signal: params.signal,
        });
      }

      const response = await withRetry(() => buildRequest(model), params.signal);
      const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!audioBase64) {
        throw new GeminiServerError({
          message: "No audio data was returned by the speech synthesis model.",
          status: 502,
          code: "API_ERROR",
        });
      }
      return { audioBase64, modelUsed: model };
    } catch (err) {
      if (params.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        throw new DOMException("Aborted", "AbortError");
      }
      lastError = err;
      const parsed = extractErrorDetails(err);
      if (parsed.isQuotaError) {
        lastQuotaError = err;
        markModelQuotaCooldown(model, parsed.isDailyQuota);
      }
      const hasNext = i < candidates.length - 1;
      if (!hasNext) {
        if (lastQuotaError && !parsed.isQuotaError && parsed.status >= 500) {
          throw lastQuotaError;
        }
        throw err;
      }
      if (!parsed.isQuotaError && parsed.status < 500) {
        throw err;
      }
    }
  }

  throw lastQuotaError || lastError;
}

function splitForTranslation(text, maxChunkSize = 3500) {
  if (text.length <= maxChunkSize) return [text];
  const paragraphs = text.split(/\n+/);
  const chunks = [];
  let current = "";

  for (const para of paragraphs) {
    if ((current + "\n" + para).length <= maxChunkSize) {
      current = current ? `${current}\n${para}` : para;
    } else {
      if (current) chunks.push(current);
      if (para.length <= maxChunkSize) {
        current = para;
      } else {
        const sentences = para.match(/[^.!?؟۔。\n]+[.!?؟۔。\n]*/g) ?? [para];
        let buf = "";
        for (const s of sentences) {
          if ((buf + " " + s).length <= maxChunkSize) {
            buf = buf ? `${buf} ${s}` : s;
          } else {
            if (buf) chunks.push(buf);
            if (s.length <= maxChunkSize) {
              buf = s;
            } else {
              for (let i = 0; i < s.length; i += maxChunkSize) {
                chunks.push(s.slice(i, i + maxChunkSize));
              }
              buf = "";
            }
          }
        }
        current = buf;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function buildCombinedStyle(params) {
  const langInfo = LANGUAGE_GUIDANCE[params.language] ?? LANGUAGE_GUIDANCE.english;
  const parts = [langInfo.styleHint];

  if (params.voicePersonaHint?.trim()) {
    parts.push(`Voice character: ${params.voicePersonaHint.trim().slice(0, 1500)}`);
  }
  if (params.emotion && EMOTION_HINTS[params.emotion]) {
    parts.push(`Emotion: ${EMOTION_HINTS[params.emotion]}`);
  }
  if (params.pace && PACE_HINTS[params.pace]) {
    parts.push(`Pacing: ${PACE_HINTS[params.pace]}`);
  }
  if (params.customStyle?.trim()) {
    parts.push(`Additional direction: ${params.customStyle.trim().slice(0, 500)}`);
  }

  return parts.join(". ");
}

export function normalizeLanguageId(value) {
  if (typeof value === "string" && value in LANGUAGE_GUIDANCE) {
    return value;
  }
  return "english";
}

export function normalizeEmotionId(value) {
  if (typeof value === "string" && value in EMOTION_HINTS) {
    return value;
  }
  return "touching";
}

export function normalizePaceId(value) {
  if (typeof value === "string" && value in PACE_HINTS) {
    return value;
  }
  return "normal";
}

export function readOptionalString(value, maxLen) {
  if (typeof value !== "string") return undefined;
  return value.slice(0, maxLen);
}

function toProxySafeHttpStatus(status) {
  if (status === 403) return 400;
  if (status === 502 || status === 503 || status === 504) return 500;
  return status >= 400 && status < 600 ? status : 500;
}

export function sendJson(res, status, payload) {
  if (res.headersSent || res.writableEnded) return;
  const safeStatus = status >= 200 && status < 400 ? status : toProxySafeHttpStatus(status);
  const body =
    safeStatus !== status && payload && typeof payload === "object" && !("upstreamStatus" in payload)
      ? { ...payload, upstreamStatus: status }
      : payload;
  res.statusCode = safeStatus;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

export function sendRouteError(res, err) {
  if (res.headersSent || res.writableEnded) return;
  if (err instanceof DOMException && err.name === "AbortError") {
    sendJson(res, 499, { error: "Request aborted", code: "API_ERROR" });
    return;
  }
  if (err instanceof GeminiServerError) {
    sendJson(res, err.status, {
      error: err.message,
      code: err.code,
      retryAfter: err.retryAfter,
    });
    return;
  }
  const rawMessage = err instanceof Error ? err.message : "Internal server error";
  const message = /^\s*<(?:!doctype|html|head|body)/i.test(rawMessage)
    ? "Internal server error"
    : rawMessage;
  sendJson(res, 500, { error: message, code: "API_ERROR" });
}

export function createRequestAbortController(res) {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller;
}

export async function readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.body !== undefined) {
    if (typeof req.body === "string") {
      if (Buffer.byteLength(req.body, "utf8") > maxBytes) {
        throw new GeminiServerError({
          message: "Request payload too large.",
          status: 413,
          code: "API_ERROR",
        });
      }
      try {
        const parsed = JSON.parse(req.body || "{}");
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch {
        throw new GeminiServerError({
          message: "Invalid JSON request body.",
          status: 400,
          code: "API_ERROR",
        });
      }
    }
    if (typeof req.body === "object" && req.body !== null) {
      return req.body;
    }
    return {};
  }

  return await new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        reject(
          new GeminiServerError({
            message: "Request payload too large.",
            status: 413,
            code: "API_ERROR",
          })
        );
        req.destroy();
        return;
      }
      chunks.push(buf);
    });

    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        if (!raw) {
          resolve({});
          return;
        }
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        reject(
          new GeminiServerError({
            message: "Invalid JSON request body.",
            status: 400,
            code: "API_ERROR",
          })
        );
      }
    });

    req.on("error", (err) => {
      reject(err);
    });
  });
}

function parseGeminiJsonResponse(rawText, fallbackValue) {
  const cleaned = String(rawText ?? "")
    .replace(/^\uFEFF/, "")
    .trim();
  if (!cleaned) {
    if (fallbackValue !== undefined) return fallbackValue;
    throw new GeminiServerError({
      message: "The AI model returned an empty response. Please try again.",
      status: 502,
      code: "API_ERROR",
    });
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    // Strip markdown code fences or extra surrounding text if present
    const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch {
        // continue to brace extraction
      }
    }

    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        // continue
      }
    }

    throw new GeminiServerError({
      message: "The AI model returned an unexpected response format. Please try again.",
      status: 502,
      code: "API_ERROR",
    });
  }
}

export async function translateTextServer(params) {
  try {
    const { ai } = getServerClients();
    const cleaned = params.text.trim();
    if (!cleaned) {
      throw new GeminiServerError({
        message: "Please enter text to translate.",
        status: 400,
        code: "API_ERROR",
      });
    }
    if (cleaned.length > MAX_TOTAL_TRANSLATE_CHARS) {
      throw new GeminiServerError({
        message: `Text exceeds the ${MAX_TOTAL_TRANSLATE_CHARS.toLocaleString()} character limit.`,
        status: 400,
        code: "API_ERROR",
      });
    }

    const langInfo = LANGUAGE_GUIDANCE[params.targetLanguage] ?? LANGUAGE_GUIDANCE.english;
    const chunks = splitForTranslation(cleaned, 3500);

    const translatedParts = [];
    let detectedLang = "";
    let firstTransliteration = "";

    for (let i = 0; i < chunks.length; i++) {
      const chunkText = chunks[i];
      const response = await generateContentWithModelFallback({
        ai,
        signal: params.signal,
        buildRequest: (modelName) => ({
          contents: `Translate or adapt the following text into natural, idiomatic ${langInfo.label} using its standard script. Preserve any inline pause markers like [pause:1s] or [pause:2s] verbatim in their natural places, and preserve emotional nuance and paragraph structure for voice-over narration.${
            langInfo.needsTransliteration
              ? " Also provide a concise Latin phonetic transliteration."
              : " Leave transliteration as an empty string."
          }\n\nText:\n${chunkText}`,
          config: {
            abortSignal: params.signal,
            ...(modelName === "gemini-4-hydrogen"
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                translatedText: {
                  type: Type.STRING,
                  description: "Natural translation in the target language script.",
                },
                transliteration: {
                  type: Type.STRING,
                  description: "Latin phonetic transliteration when applicable, else empty.",
                },
                detectedSourceLanguage: {
                  type: Type.STRING,
                  description: "Detected source language name.",
                },
              },
              required: ["translatedText", "transliteration", "detectedSourceLanguage"],
            },
          },
        }),
      });

      const parsed = parseGeminiJsonResponse(response.text);
      const translatedChunk =
        typeof parsed?.translatedText === "string" ? parsed.translatedText : "";
      if (!translatedChunk) {
        throw new GeminiServerError({
          message: "No translated text was returned by the model.",
          status: 502,
          code: "API_ERROR",
        });
      }

      translatedParts.push(translatedChunk);
      if (i === 0) {
        detectedLang =
          typeof parsed.detectedSourceLanguage === "string"
            ? parsed.detectedSourceLanguage
            : "";
        firstTransliteration =
          typeof parsed.transliteration === "string" ? parsed.transliteration : "";
      }
    }

    return {
      translatedText: translatedParts.join("\n\n"),
      transliteration: chunks.length === 1 ? firstTransliteration : "",
      detectedSourceLanguage: detectedLang,
    };
  } catch (err) {
    rethrowNormalizedError(err);
  }
}

export async function previewVoiceServer(params) {
  try {
    const { ttsAi, liveAi } = getServerClients();
    const langInfo = LANGUAGE_GUIDANCE[params.language] ?? LANGUAGE_GUIDANCE.english;
    const safeVoice = ALLOWED_VOICES.has(params.voiceName) ? params.voiceName : "Kore";
    const combinedStyle = buildCombinedStyle({
      language: params.language,
      emotion: params.emotion,
      pace: params.pace,
      voicePersonaHint: params.voicePersonaHint,
      customStyle: params.customStyle,
    });

    const cacheKey = JSON.stringify([
      "preview",
      params.language,
      safeVoice,
      combinedStyle,
      Boolean(params.isCustomVoice),
    ]);
    const cached = getCachedServerAudio(cacheKey);
    if (cached) {
      return {
        audioBase64: cached.audioBase64,
        previewText: langInfo.previewText,
      };
    }

    const { audioBase64 } = await synthesizeSingleWithFallback({
      ttsAi,
      liveAi,
      text: langInfo.previewText,
      style: combinedStyle,
      voiceName: safeVoice,
      preferVoiceDesign: params.isCustomVoice,
      signal: params.signal,
    });

    setCachedServerAudio(cacheKey, { audioBase64, modelUsed: "preview" });

    return {
      audioBase64,
      previewText: langInfo.previewText,
    };
  } catch (err) {
    rethrowNormalizedError(err);
  }
}

export async function synthesizeSpeechServer(params) {
  try {
    const { ttsAi, liveAi } = getServerClients();
    const cleanedText = params.text.trim();
    if (!cleanedText) {
      throw new GeminiServerError({
        message: "Text is required to generate speech.",
        status: 400,
        code: "API_ERROR",
      });
    }
    if (cleanedText.length > MAX_TTS_CHUNK_CHARS) {
      throw new GeminiServerError({
        message: `Single synthesis chunk exceeds ${MAX_TTS_CHUNK_CHARS} characters.`,
        status: 400,
        code: "API_ERROR",
      });
    }

    const safeVoice1 = ALLOWED_VOICES.has(params.voiceName) ? params.voiceName : "Kore";
    const safeVoice2 =
      params.speaker2VoiceName && ALLOWED_VOICES.has(params.speaker2VoiceName)
        ? params.speaker2VoiceName
        : "Puck";

    const combinedStyle1 = buildCombinedStyle({
      language: params.language,
      emotion: params.emotion,
      pace: params.pace,
      voicePersonaHint: params.voicePersonaHint,
      customStyle: params.style,
    });

    if (params.mode === "dialogue") {
      const cleanedText2 = (params.speaker2Text ?? "").trim();
      if (!cleanedText2) {
        throw new GeminiServerError({
          message: "Second speaker line is required in dialogue mode.",
          status: 400,
          code: "API_ERROR",
        });
      }
      if (cleanedText2.length > MAX_TTS_CHUNK_CHARS) {
        throw new GeminiServerError({
          message: `Second speaker chunk exceeds ${MAX_TTS_CHUNK_CHARS} characters.`,
          status: 400,
          code: "API_ERROR",
        });
      }

      const combinedStyle2 = buildCombinedStyle({
        language: params.language,
        emotion: params.emotion,
        pace: params.pace,
        voicePersonaHint: params.speaker2VoicePersonaHint,
        customStyle: params.style,
      });

      const s1 = (params.speaker1Name ?? "").trim().slice(0, 60) || "Speaker 1";
      const s2 = (params.speaker2Name ?? "").trim().slice(0, 60) || "Speaker 2";

      const dialogueCacheKey = JSON.stringify([
        "dialogue",
        cleanedText,
        cleanedText2,
        safeVoice1,
        safeVoice2,
        s1,
        s2,
        combinedStyle1,
        combinedStyle2,
      ]);
      const cachedDialogue = getCachedServerAudio(dialogueCacheKey);
      if (cachedDialogue) {
        return cachedDialogue;
      }

      const tryMultiSpeaker = !isModelOnQuotaCooldown("gemini-3.8-flash-tts");
      if (tryMultiSpeaker) {
        try {
          const response = await withRetry(
            () =>
              ttsAi.models.generateContent({
                model: "gemini-3.8-flash-tts",
                contents: [
                  {
                    role: "user",
                    parts: [
                      {
                        text: `${s1}: ${cleanedText}`,
                        speechMetadata: {
                          speaker: s1,
                          style: combinedStyle1,
                        },
                      },
                      {
                        text: `${s2}: ${cleanedText2}`,
                        speechMetadata: {
                          speaker: s2,
                          style: combinedStyle2,
                        },
                      },
                    ],
                  },
                ],
                config: {
                  abortSignal: params.signal,
                  responseModalities: ["AUDIO"],
                  speechConfig: {
                    multiSpeakerVoiceConfig: {
                      speakerVoiceConfigs: [
                        {
                          speaker: s1,
                          voiceConfig: {
                            prebuiltVoiceConfig: { voiceName: safeVoice1 },
                          },
                        },
                        {
                          speaker: s2,
                          voiceConfig: {
                            prebuiltVoiceConfig: { voiceName: safeVoice2 },
                          },
                        },
                      ],
                    },
                  },
                },
              }),
            params.signal
          );

          const base64Audio =
            response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

          if (!base64Audio) {
            throw new GeminiServerError({
              message: "No audio data was returned by the speech synthesis model.",
              status: 502,
              code: "API_ERROR",
            });
          }

          const out = { audioBase64: base64Audio, modelUsed: "gemini-3.8-flash-tts" };
          setCachedServerAudio(dialogueCacheKey, out);
          return out;
        } catch (err) {
          if (params.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
            throw new DOMException("Aborted", "AbortError");
          }
          const parsed = extractErrorDetails(err);
          if (parsed.isQuotaError) {
            markModelQuotaCooldown("gemini-3.8-flash-tts", parsed.isDailyQuota);
          } else if (parsed.status < 500) {
            throw err;
          }
        }
      }

      // Sequential fallback when gemini-3.8-flash-tts multi-speaker hits quota
      const part1 = await synthesizeSingleWithFallback({
        ttsAi,
        liveAi,
        text: cleanedText,
        style: combinedStyle1,
        voiceName: safeVoice1,
        preferVoiceDesign: false,
        signal: params.signal,
      });
      const part2 = await synthesizeSingleWithFallback({
        ttsAi,
        liveAi,
        text: cleanedText2,
        style: combinedStyle2,
        voiceName: safeVoice2,
        preferVoiceDesign: false,
        signal: params.signal,
      });

      const stitched = stitchServerWavBase64Pair(part1.audioBase64, part2.audioBase64, 0.28);
      const out = { audioBase64: stitched, modelUsed: part2.modelUsed };
      setCachedServerAudio(dialogueCacheKey, out);
      return out;
    }

    const singleCacheKey = JSON.stringify([
      "single",
      cleanedText,
      safeVoice1,
      combinedStyle1,
      Boolean(params.isCustomVoice),
    ]);
    const cachedSingle = getCachedServerAudio(singleCacheKey);
    if (cachedSingle) {
      return cachedSingle;
    }

    const { audioBase64, modelUsed } = await synthesizeSingleWithFallback({
      ttsAi,
      liveAi,
      text: cleanedText,
      style: combinedStyle1,
      voiceName: safeVoice1,
      preferVoiceDesign: params.isCustomVoice,
      signal: params.signal,
    });

    const out = { audioBase64, modelUsed };
    setCachedServerAudio(singleCacheKey, out);
    return out;
  } catch (err) {
    rethrowNormalizedError(err);
  }
}

const POLISH_GOAL_INSTRUCTIONS = {
  pauses:
    "Keep the exact wording and language intact, and insert natural dramatic timing markers like [pause:0.5s], [pause:1s], [pause:2s] and occasional <breath> cues between key clauses or dramatic turns so a voice actor reads it with cinematic rhythm. Do not over-stuff markers—use them only where natural.",
  documentary:
    "Refine and elevate the phrasing into smooth, vivid, broadcast-ready voice-over prose in the target language matching the requested emotional tone. Preserve any existing [pause:Xs] or <breath> markers in appropriate places, or add gentle [pause:1s] markers at key transitions.",
  diacritics:
    "Preserve the exact words and structure, and improve pronunciation clarity by adding helpful vocalization/diacritics (such as natural Arabic Tashkeel / harakat on ambiguous words, or crisp punctuation phrasing for other languages) while preserving all [pause:Xs] and <breath> markers verbatim.",
};

export function normalizePolishGoal(value) {
  if (typeof value === "string" && value in POLISH_GOAL_INSTRUCTIONS) {
    return value;
  }
  return "pauses";
}

export async function polishScriptServer(params) {
  try {
    const { ai } = getServerClients();
    const cleaned = params.text.trim();
    if (!cleaned) {
      throw new GeminiServerError({
        message: "Please enter script text first.",
        status: 400,
        code: "API_ERROR",
      });
    }
    if (cleaned.length > MAX_TOTAL_TRANSLATE_CHARS) {
      throw new GeminiServerError({
        message: `Text exceeds the ${MAX_TOTAL_TRANSLATE_CHARS.toLocaleString()} character limit.`,
        status: 400,
        code: "API_ERROR",
      });
    }

    const langInfo = LANGUAGE_GUIDANCE[params.language] ?? LANGUAGE_GUIDANCE.english;
    const emotionHint = EMOTION_HINTS[params.emotion] ?? EMOTION_HINTS.documentary;
    const goalInstruction =
      POLISH_GOAL_INSTRUCTIONS[params.goal] ?? POLISH_GOAL_INSTRUCTIONS.pauses;

    const chunks = splitForTranslation(cleaned, 3500);
    const polishedParts = [];

    for (const chunkText of chunks) {
      const response = await generateContentWithModelFallback({
        ai,
        signal: params.signal,
        buildRequest: (modelName) => ({
          contents: `You are an expert broadcast voice-over script director for ${langInfo.label}.
Target vocal emotion: ${emotionHint}.
Task: ${goalInstruction}

Return ONLY a JSON object with "polishedText" containing the ready-to-read script chunk.\n\nScript:\n${chunkText}`,
          config: {
            abortSignal: params.signal,
            ...(modelName === "gemini-4-hydrogen"
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                polishedText: {
                  type: Type.STRING,
                  description: "Polished voice-over script preserving any pause or cue tokens.",
                },
              },
              required: ["polishedText"],
            },
          },
        }),
      });

      const parsed = parseGeminiJsonResponse(response.text, {});
      if (typeof parsed?.polishedText === "string" && parsed.polishedText.trim()) {
        polishedParts.push(parsed.polishedText);
      }
    }

    return {
      polishedText: polishedParts.join("\n\n") || cleaned,
    };
  } catch (err) {
    rethrowNormalizedError(err);
  }
}

const ALLOWED_TRANSCRIBE_MIMES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/aac",
  "audio/ogg",
  "audio/opus",
  "audio/webm",
  "audio/flac",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

export const MAX_TRANSCRIBE_BASE64_CHARS = 5_500_000;

export function normalizeTranscribeMode(value) {
  if (value === "timestamps" || value === "speakers") {
    return value;
  }
  return "clean";
}

function formatClockSec(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function parseClockToSeconds(clockText) {
  const parts = clockText.split(":").map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function parseTranscriptSegmentsFromText(rawText, offsetSec, mode) {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const segments = [];
  const shiftedLines = [];

  for (const line of lines) {
    const tsMatch = line.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(?:-|\|)?\s*(.+)$/);
    if (tsMatch) {
      const localSec = parseClockToSeconds(tsMatch[1]);
      const absSec = Math.max(0, offsetSec + localSec);
      const body = tsMatch[2].trim();
      if (!body) continue;

      const spkMatch = body.match(/^(Speaker\s*\d+|المتحدث\s*\d+|[^:]{1,24}):\s*(.+)$/i);
      const speaker = spkMatch ? spkMatch[1].trim() : undefined;
      const textOnly = spkMatch ? spkMatch[2].trim() : body;

      segments.push({
        startSec: absSec,
        speaker,
        text: textOnly,
      });

      shiftedLines.push(
        mode === "timestamps"
          ? `[${formatClockSec(absSec)}] ${speaker ? `${speaker}: ` : ""}${textOnly}`
          : speaker
          ? `${speaker}: ${textOnly}`
          : textOnly
      );
    } else {
      const spkMatch = line.match(/^(Speaker\s*\d+|المتحدث\s*\d+):\s*(.+)$/i);
      if (spkMatch) {
        segments.push({
          startSec: Math.max(0, offsetSec),
          speaker: spkMatch[1].trim(),
          text: spkMatch[2].trim(),
        });
      }
      shiftedLines.push(line);
    }
  }

  return {
    formattedText: shiftedLines.join("\n"),
    segments,
  };
}

export async function transcribeMediaServer(params) {
  try {
    const { ai, ttsAi } = getServerClients();
    const cleanBase64 = typeof params.audioBase64 === "string" ? params.audioBase64.trim() : "";
    if (!cleanBase64) {
      throw new GeminiServerError({
        message: "Media audio data is required for transcription.",
        status: 400,
        code: "API_ERROR",
      });
    }
    if (cleanBase64.length > MAX_TRANSCRIBE_BASE64_CHARS) {
      throw new GeminiServerError({
        message: "Media chunk exceeds the maximum supported size.",
        status: 413,
        code: "API_ERROR",
      });
    }

    const rawMime = (params.mimeType || "audio/wav").toLowerCase().split(";")[0].trim();
    const mimeType = ALLOWED_TRANSCRIBE_MIMES.has(rawMime) ? rawMime : "audio/wav";
    const mode = normalizeTranscribeMode(params.mode);
    const offsetSec =
      typeof params.chunkOffsetSec === "number" && Number.isFinite(params.chunkOffsetSec)
        ? Math.max(0, params.chunkOffsetSec)
        : 0;

    const langHintLabel =
      params.languageHint && params.languageHint !== "auto" && LANGUAGE_GUIDANCE[params.languageHint]
        ? LANGUAGE_GUIDANCE[params.languageHint].label
        : null;

    const langPrompt = langHintLabel
      ? `The primary spoken language is likely ${langHintLabel}, but transcribe accurately in whatever language is actually spoken.`
      : "Detect the spoken language automatically and transcribe in its native script.";

    let formatPrompt =
      "Output ONLY the clean verbatim transcript text of all spoken words, punctuated naturally with paragraph breaks. Do not add intros, commentary, or descriptions of music/silence.";
    if (mode === "timestamps") {
      formatPrompt =
        "Transcribe all spoken words verbatim grouped into short natural sentences or clauses, with one segment per line formatted strictly as `[MM:SS] spoken text` using elapsed time inside this clip (starting from [00:00]). Do not include intros or non-speech descriptions.";
    } else if (mode === "speakers") {
      formatPrompt =
        "Transcribe all spoken words verbatim and distinguish speakers whenever the voice changes, formatting each turn on its own line as `Speaker 1: ...` and `Speaker 2: ...` (or `Speaker 3: ...` if needed). Do not add intros or non-speech notes.";
    }

    const mediaPart = {
      inlineData: {
        mimeType,
        data: cleanBase64,
      },
    };
    const promptPart = {
      text: `${langPrompt}\n${formatPrompt}`,
    };

    const callHydrogenFallback = () =>
      generateContentWithModelFallback({
        ai,
        signal: params.signal,
        buildRequest: (modelName) => ({
          contents: { parts: [mediaPart, promptPart] },
          config: {
            abortSignal: params.signal,
            ...(modelName === "gemini-4-hydrogen"
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
      });

    let response;
    if (isModelOnQuotaCooldown("gemini-3.5-transcribe") || mimeType.startsWith("video/")) {
      response = await callHydrogenFallback();
    } else {
      try {
        // Specialized transcription model runs on v1beta in @google/genai 3.x
        response = await withRetry(
          () =>
            ttsAi.models.generateContent({
              model: "gemini-3.5-transcribe",
              contents: { parts: [mediaPart, promptPart] },
              config: {
                abortSignal: params.signal,
              },
            }),
          params.signal
        );
      } catch (err) {
        if (params.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          throw new DOMException("Aborted", "AbortError");
        }
        const parsed = extractErrorDetails(err);
        const isNotFoundOrUnsupported =
          parsed.status === 404 ||
          parsed.status === 400 ||
          /not found|not supported|ListModels/i.test(parsed.message);

        if (parsed.isQuotaError || isNotFoundOrUnsupported) {
          markModelQuotaCooldown("gemini-3.5-transcribe", parsed.isDailyQuota || isNotFoundOrUnsupported);
          response = await callHydrogenFallback();
        } else {
          throw err;
        }
      }
    }

    const rawOutput = (response.text ?? "").trim();
    if (!rawOutput) {
      return {
        text: "",
        segments: [],
      };
    }

    if (mode === "timestamps" || mode === "speakers") {
      const parsedOut = parseTranscriptSegmentsFromText(rawOutput, offsetSec, mode);
      return {
        text: parsedOut.formattedText || rawOutput,
        segments: parsedOut.segments,
      };
    }

    return {
      text: rawOutput,
      segments: [],
    };
  } catch (err) {
    rethrowNormalizedError(err);
  }
}

function parseFlexibleTimestampSec(rawTs) {
  const normalized = String(rawTs || "").trim().replace(",", ".");
  const [hmsPart, msPart] = normalized.split(".");
  const nums = hmsPart.split(":").map((n) => Number.parseInt(n, 10));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  let total = 0;
  if (nums.length === 2) {
    total = nums[0] * 60 + nums[1];
  } else if (nums.length === 3) {
    total = nums[0] * 3600 + nums[1] * 60 + nums[2];
  } else {
    return 0;
  }
  if (msPart) {
    const msDigits = msPart.slice(0, 3).padEnd(3, "0");
    const ms = Number.parseInt(msDigits, 10);
    if (Number.isFinite(ms)) {
      total += ms / 1000;
    }
  }
  return total;
}

function parseTimedSubtitleCues(rawText, offsetSec, chunkDurationSec) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^WEBVTT$/i.test(line));

  const parsed = [];
  const untimedLines = [];

  for (const line of lines) {
    const rangeMatch = line.match(
      /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*(?:-->|–|—|-)\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s*(?:-|\|)?\s*(.+)$/
    );
    if (rangeMatch) {
      const s = parseFlexibleTimestampSec(rangeMatch[1]);
      const e = parseFlexibleTimestampSec(rangeMatch[2]);
      const text = rangeMatch[3].trim();
      if (!text) continue;
      parsed.push({
        startSec: Math.max(0, offsetSec + s),
        endSec: e > s ? offsetSec + e : offsetSec + s + 3.0,
        text,
      });
      continue;
    }

    const singleMatch = line.match(
      /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s*(?:-|\|)?\s*(.+)$/
    );
    if (singleMatch) {
      const s = parseFlexibleTimestampSec(singleMatch[1]);
      const text = singleMatch[2].trim();
      if (!text) continue;
      parsed.push({
        startSec: Math.max(0, offsetSec + s),
        endSec: -1,
        text,
      });
      continue;
    }

    if (!/^\d+$/.test(line)) {
      untimedLines.push(line);
    }
  }

  if (parsed.length === 0 && untimedLines.length > 0) {
    const totalDur =
      chunkDurationSec && chunkDurationSec > 1 ? chunkDurationSec : untimedLines.length * 3.5;
    const step = Math.max(1.8, totalDur / untimedLines.length);
    return untimedLines.map((text, i) => ({
      startSec: Number((offsetSec + i * step).toFixed(3)),
      endSec: Number((offsetSec + Math.min(totalDur, (i + 1) * step)).toFixed(3)),
      text,
    }));
  }

  const maxClipEnd =
    chunkDurationSec && chunkDurationSec > 0 ? offsetSec + chunkDurationSec : Infinity;

  return parsed.map((cue, idx) => {
    const startSec = Number(cue.startSec.toFixed(3));
    const nextStart = parsed[idx + 1]?.startSec;
    let endSec = cue.endSec;

    if (endSec <= startSec) {
      if (nextStart && nextStart > startSec) {
        endSec = Math.min(nextStart - 0.05, startSec + 6);
      } else {
        endSec = startSec + Math.min(5, Math.max(2, cue.text.length / 14));
      }
    }
    if (Number.isFinite(maxClipEnd) && endSec > maxClipEnd) {
      endSec = Math.max(startSec + 0.6, maxClipEnd);
    }
    if (nextStart && endSec > nextStart) {
      endSec = Math.max(startSec + 0.5, nextStart - 0.04);
    }

    return {
      startSec,
      endSec: Number(Math.max(startSec + 0.5, endSec).toFixed(3)),
      text: cue.text,
    };
  });
}

function sanitizeTargetLanguageLabel(rawLabel) {
  if (typeof rawLabel !== "string") return "Arabic";
  const trimmed = rawLabel.trim().slice(0, 80);
  if (!trimmed) return "Arabic";
  if (trimmed in LANGUAGE_GUIDANCE) {
    return LANGUAGE_GUIDANCE[trimmed].label;
  }
  return trimmed;
}

const ARABIC_SCRIPT_CHARS_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_SCRIPT_GLOBAL_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g;

function targetUsesArabicScript(targetLabel) {
  const lower = String(targetLabel || "").toLowerCase();
  if (ARABIC_SCRIPT_CHARS_RE.test(lower)) return true;
  return [
    "arabic",
    "arab",
    "urdu",
    "persian",
    "farsi",
    "kurdish",
    "sorani",
    "pashto",
    "sindhi",
    "uyghur",
    "divehi",
  ].some((kw) => lower.includes(kw));
}

function stripStrayArabicWhenNonArabic(text, targetLabel) {
  const clean = String(text || "").trim();
  if (!clean || targetUsesArabicScript(targetLabel)) return clean;
  if (!ARABIC_SCRIPT_CHARS_RE.test(clean)) return clean;

  // Remove parenthetical Arabic annotations like "(مرحبا)" or stray Arabic spans if target text is present
  const withoutParens = clean.replace(/\s*\([^)]*[\u0600-\u06FF][^)]*\)/g, "");
  const withoutArabic = withoutParens.replace(ARABIC_SCRIPT_GLOBAL_RE, " ").replace(/\s{2,}/g, " ").trim();
  return withoutArabic.length > 0 ? withoutArabic : clean;
}

async function translateVideoSentencesWithHydrogen({
  ai,
  items,
  targetLanguageLabel,
  signal,
}) {
  if (!items.length) {
    return { detectedSourceLanguage: "", translationsByKey: new Map() };
  }

  const safeTarget = sanitizeTargetLanguageLabel(targetLanguageLabel);
  const allowArabicScript = targetUsesArabicScript(safeTarget);
  const purityInstruction = allowArabicScript
    ? `- Output every translation strictly in "${safeTarget}".`
    : `- STRICT LANGUAGE PURITY: Output every translation EXCLUSIVELY in "${safeTarget}". Do NOT include any Arabic letters, Arabic translations, or bilingual notes.`;
  const BATCH_SIZE = 70;
  let detectedSourceLanguage = "";
  const translationsByKey = new Map();

  for (let start = 0; start < items.length; start += BATCH_SIZE) {
    const slice = items.slice(start, start + BATCH_SIZE);
    const payload = slice.map((item, offset) => ({
      index: offset,
      text: item.text,
    }));

    const response = await generateContentWithModelFallback({
      ai,
      signal,
      buildRequest: (modelName) => ({
        contents: `You are an expert real-time speech translator for video playback.
1. Automatically detect the primary original spoken language of the sentences below and return its name concisely (e.g., "English", "Arabic", "Turkish", "French", "Spanish").
2. Translate EVERY item cleanly into natural, fluent, easy-to-read "${safeTarget}" using its standard script.
- Keep the exact same "index" values and item count (${payload.length} items).
- Preserve spoken nuance concisely without commentary, notes, or parentheses.
${purityInstruction}
- If a line is already in "${safeTarget}", refine or preserve it cleanly in "${safeTarget}".

Sentences JSON:
${JSON.stringify(payload)}`,
        config: {
          abortSignal: signal,
          ...(modelName === "gemini-4-hydrogen"
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedSourceLanguage: {
                type: Type.STRING,
                description: "Detected original spoken language name.",
              },
              translations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.NUMBER },
                    text: { type: Type.STRING },
                  },
                  required: ["index", "text"],
                },
              },
            },
            required: ["detectedSourceLanguage", "translations"],
          },
        },
      }),
    });

    const parsed = parseGeminiJsonResponse(response.text, {});
    if (!detectedSourceLanguage && typeof parsed.detectedSourceLanguage === "string") {
      detectedSourceLanguage = parsed.detectedSourceLanguage.trim();
    }

    if (Array.isArray(parsed.translations)) {
      for (const row of parsed.translations) {
        if (
          row &&
          typeof row.index === "number" &&
          typeof row.text === "string" &&
          row.text.trim() &&
          slice[row.index]
        ) {
          translationsByKey.set(
            slice[row.index].key,
            stripStrayArabicWhenNonArabic(row.text.trim(), safeTarget)
          );
        }
      }
    }
  }

  return {
    detectedSourceLanguage,
    translationsByKey,
  };
}

export async function translateLiveVideoAudioServer(params) {
  try {
    const { ai } = getServerClients();
    const cleanBase64 = typeof params.audioBase64 === "string" ? params.audioBase64.trim() : "";
    if (!cleanBase64) {
      throw new GeminiServerError({
        message: "Video audio data is required for live translation.",
        status: 400,
        code: "API_ERROR",
      });
    }
    if (cleanBase64.length > MAX_TRANSCRIBE_BASE64_CHARS) {
      throw new GeminiServerError({
        message: "Audio batch exceeds the maximum supported size.",
        status: 413,
        code: "API_ERROR",
      });
    }

    const rawMime = (params.mimeType || "audio/wav").toLowerCase().split(";")[0].trim();
    const mimeType = ALLOWED_TRANSCRIBE_MIMES.has(rawMime) ? rawMime : "audio/wav";
    const batchStartSec =
      typeof params.batchStartSec === "number" && Number.isFinite(params.batchStartSec)
        ? Math.max(0, params.batchStartSec)
        : 0;
    const rawBatchEnd =
      typeof params.batchEndSec === "number" && Number.isFinite(params.batchEndSec)
        ? params.batchEndSec
        : batchStartSec + 4;
    const batchDuration = Math.max(0.5, Math.min(30, rawBatchEnd - batchStartSec));
    const safeTarget = sanitizeTargetLanguageLabel(params.targetLanguageLabel);

    const response = await generateContentWithModelFallback({
      ai,
      signal: params.signal,
      buildRequest: (modelName) => ({
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: `Listen closely to this ${batchDuration.toFixed(
                1
              )}-second video audio segment.
1. Automatically detect the spoken language of the speaker(s) (return concisely, e.g., "English", "Arabic", "Turkish").
2. Transcribe ONLY actual human speech into short natural sentence/clause segments with startOffsetSec and endOffsetSec relative to the start of this clip (0 to ${batchDuration.toFixed(
                1
              )} seconds), and translate each segment naturally into "${safeTarget}" using its standard script.
${targetUsesArabicScript(safeTarget) ? "" : `3. STRICT LANGUAGE PURITY: Output translatedText EXCLUSIVELY in "${safeTarget}". NEVER include Arabic letters, Arabic words, or bilingual explanations inside translatedText.\n`}4. CRITICAL: If this segment contains only silence, background music, sound effects, or unintelligible noise with no spoken words, return detectedSourceLanguage="" and an empty segments array []. Never invent words.`,
            },
          ],
        },
        config: {
          abortSignal: params.signal,
          ...(modelName === "gemini-4-hydrogen"
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedSourceLanguage: {
                type: Type.STRING,
                description: "Auto-detected spoken language name or empty if silent.",
              },
              segments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    startOffsetSec: { type: Type.NUMBER },
                    endOffsetSec: { type: Type.NUMBER },
                    originalText: { type: Type.STRING },
                    translatedText: { type: Type.STRING },
                  },
                  required: [
                    "startOffsetSec",
                    "endOffsetSec",
                    "originalText",
                    "translatedText",
                  ],
                },
              },
            },
            required: ["detectedSourceLanguage", "segments"],
          },
        },
      }),
    });

    const parsed = parseGeminiJsonResponse(response.text, {});
    const detectedSourceLanguage =
      typeof parsed.detectedSourceLanguage === "string"
        ? parsed.detectedSourceLanguage.trim()
        : "";

    const outSegments = [];
    if (Array.isArray(parsed.segments)) {
      for (const seg of parsed.segments) {
        if (!seg || typeof seg !== "object") continue;
        const orig = typeof seg.originalText === "string" ? seg.originalText.trim() : "";
        const rawTrans = typeof seg.translatedText === "string" ? seg.translatedText.trim() : orig;
        const trans = stripStrayArabicWhenNonArabic(rawTrans, safeTarget);
        if (!orig && !trans) continue;

        const relStart =
          typeof seg.startOffsetSec === "number" && Number.isFinite(seg.startOffsetSec)
            ? Math.max(0, Math.min(batchDuration - 0.1, seg.startOffsetSec))
            : 0;
        const relEndRaw =
          typeof seg.endOffsetSec === "number" && Number.isFinite(seg.endOffsetSec)
            ? Math.max(relStart + 0.5, Math.min(batchDuration + 0.4, seg.endOffsetSec))
            : Math.min(batchDuration, relStart + 2.5);

        outSegments.push({
          startSec: Number((batchStartSec + relStart).toFixed(3)),
          endSec: Number((batchStartSec + relEndRaw).toFixed(3)),
          originalText: orig || trans,
          translatedText: trans || orig,
        });
      }
    }

    return {
      detectedSourceLanguage,
      segments: outSegments,
    };
  } catch (err) {
    rethrowNormalizedError(err);
  }
}

export async function analyzeHighAccuracyVideoServer(params) {
  try {
    const { ai, ttsAi } = getServerClients();
    const cleanBase64 = typeof params.audioBase64 === "string" ? params.audioBase64.trim() : "";
    if (!cleanBase64) {
      throw new GeminiServerError({
        message: "Video audio data is required for high-accuracy analysis.",
        status: 400,
        code: "API_ERROR",
      });
    }
    if (cleanBase64.length > MAX_TRANSCRIBE_BASE64_CHARS) {
      throw new GeminiServerError({
        message: "Media chunk exceeds the maximum supported size.",
        status: 413,
        code: "API_ERROR",
      });
    }

    const rawMime = (params.mimeType || "audio/wav").toLowerCase().split(";")[0].trim();
    const mimeType = ALLOWED_TRANSCRIBE_MIMES.has(rawMime) ? rawMime : "audio/wav";
    const offsetSec =
      typeof params.chunkOffsetSec === "number" && Number.isFinite(params.chunkOffsetSec)
        ? Math.max(0, params.chunkOffsetSec)
        : 0;
    const chunkDurationSec =
      typeof params.chunkDurationSec === "number" && Number.isFinite(params.chunkDurationSec)
        ? Math.max(0, params.chunkDurationSec)
        : 0;

    const mediaPart = {
      inlineData: {
        mimeType,
        data: cleanBase64,
      },
    };
    const promptPart = {
      text: `Automatically detect the spoken language and transcribe EVERY spoken sentence/clause verbatim in its original language and native script with precise start and end timestamps.
Format EVERY line strictly as:
[MM:SS.mmm --> MM:SS.mmm] spoken sentence
Use clip-relative timestamps starting at 00:00.000, avoid overlapping ranges, and output ONLY timed lines with no commentary. If there is no speech in this clip, return empty output.`,
    };

    const safeTarget = sanitizeTargetLanguageLabel(params.targetLanguageLabel);

    const runSinglePassTranscribeAndTranslate = async () => {
      const clipDurLabel =
        chunkDurationSec > 0 ? `${chunkDurationSec.toFixed(1)}-second ` : "";
      const fallbackRes = await generateContentWithModelFallback({
        ai,
        signal: params.signal,
        buildRequest: (modelName) => ({
          contents: {
            parts: [
              mediaPart,
              {
                text: `Listen carefully to this ${clipDurLabel}audio clip.
1. Automatically detect the spoken language of the speaker(s) (return concisely, e.g., "English", "Arabic", "Turkish").
2. Break EVERY spoken sentence/clause into sequential timed segments with clip-relative timestamps startOffsetSec and endOffsetSec (starting from 0), include verbatim originalText in its native script, and translate each segment naturally into "${safeTarget}" in translatedText.
${targetUsesArabicScript(safeTarget) ? "" : `3. STRICT LANGUAGE PURITY: Output translatedText EXCLUSIVELY in "${safeTarget}". NEVER include Arabic letters or bilingual Arabic notes inside translatedText.\n`}4. Avoid overlapping timestamps. If there is no spoken speech, return detectedSourceLanguage="" and segments=[].`,
              },
            ],
          },
          config: {
            abortSignal: params.signal,
            ...(modelName === "gemini-4-hydrogen"
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedSourceLanguage: { type: Type.STRING },
                segments: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      startOffsetSec: { type: Type.NUMBER },
                      endOffsetSec: { type: Type.NUMBER },
                      originalText: { type: Type.STRING },
                      translatedText: { type: Type.STRING },
                    },
                    required: [
                      "startOffsetSec",
                      "endOffsetSec",
                      "originalText",
                      "translatedText",
                    ],
                  },
                },
              },
              required: ["detectedSourceLanguage", "segments"],
            },
          },
        }),
      });

      const parsedJson = parseGeminiJsonResponse(fallbackRes.text, {});
      const detectedLang =
        typeof parsedJson.detectedSourceLanguage === "string"
          ? parsedJson.detectedSourceLanguage.trim()
          : "";
      const items = [];
      if (Array.isArray(parsedJson.segments)) {
        for (const s of parsedJson.segments) {
          if (!s || typeof s !== "object") continue;
          const orig = typeof s.originalText === "string" ? s.originalText.trim() : "";
          const rawTrans = typeof s.translatedText === "string" ? s.translatedText.trim() : orig;
          const trans = stripStrayArabicWhenNonArabic(rawTrans, safeTarget);
          if (!orig && !trans) continue;
          const relStart =
            typeof s.startOffsetSec === "number" && Number.isFinite(s.startOffsetSec)
              ? Math.max(0, s.startOffsetSec)
              : 0;
          const relEnd =
            typeof s.endOffsetSec === "number" && Number.isFinite(s.endOffsetSec)
              ? Math.max(relStart + 0.5, s.endOffsetSec)
              : relStart + 2.5;
          items.push({
            startSec: Number((offsetSec + relStart).toFixed(3)),
            endSec: Number((offsetSec + relEnd).toFixed(3)),
            originalText: orig || trans,
            translatedText: trans || orig,
          });
        }
      }
      return { detectedSourceLanguage: detectedLang, segments: items };
    };

    if (isModelOnQuotaCooldown("gemini-3.5-transcribe") || mimeType.startsWith("video/")) {
      return await runSinglePassTranscribeAndTranslate();
    }

    let response;
    try {
      response = await withRetry(
        () =>
          ttsAi.models.generateContent({
            model: "gemini-3.5-transcribe",
            contents: { parts: [mediaPart, promptPart] },
            config: {
              abortSignal: params.signal,
            },
          }),
        params.signal
      );
    } catch (err) {
      if (params.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        throw new DOMException("Aborted", "AbortError");
      }
      const parsed = extractErrorDetails(err);
      const isNotFoundOrUnsupported =
        parsed.status === 404 ||
        parsed.status === 400 ||
        /not found|not supported|ListModels/i.test(parsed.message);

      if (parsed.isQuotaError || isNotFoundOrUnsupported) {
        markModelQuotaCooldown(
          "gemini-3.5-transcribe",
          parsed.isDailyQuota || isNotFoundOrUnsupported,
          parsed.retryAfterSeconds
        );
        return await runSinglePassTranscribeAndTranslate();
      }
      throw err;
    }

    const rawTranscript = (response.text ?? "").trim();
    const timedCues = parseTimedSubtitleCues(rawTranscript, offsetSec, chunkDurationSec);
    if (timedCues.length === 0) {
      return {
        detectedSourceLanguage: "",
        segments: [],
      };
    }

    const { detectedSourceLanguage, translationsByKey } =
      await translateVideoSentencesWithHydrogen({
        ai,
        items: timedCues.map((cue, idx) => ({
          key: String(idx),
          text: cue.text,
        })),
        targetLanguageLabel: params.targetLanguageLabel,
        signal: params.signal,
      });

    return {
      detectedSourceLanguage,
      segments: timedCues.map((cue, idx) => ({
        startSec: cue.startSec,
        endSec: cue.endSec,
        originalText: cue.text,
        translatedText: translationsByKey.get(String(idx)) ?? cue.text,
      })),
    };
  } catch (err) {
    rethrowNormalizedError(err);
  }
}

export async function retranslateVideoSegmentsServer(params) {
  try {
    const { ai } = getServerClients();
    const input = Array.isArray(params.segments) ? params.segments : [];
    const items = [];
    for (const seg of input) {
      if (!seg || typeof seg !== "object") continue;
      const id = typeof seg.id === "string" ? seg.id.trim().slice(0, 80) : "";
      const text = typeof seg.originalText === "string" ? seg.originalText.trim().slice(0, 1200) : "";
      if (!id || !text) continue;
      items.push({ key: id, text });
      if (items.length >= 400) break;
    }

    if (items.length === 0) {
      throw new GeminiServerError({
        message: "At least one speech segment is required for translation.",
        status: 400,
        code: "API_ERROR",
      });
    }

    const { detectedSourceLanguage, translationsByKey } =
      await translateVideoSentencesWithHydrogen({
        ai,
        items,
        targetLanguageLabel: params.targetLanguageLabel,
        signal: params.signal,
      });

    return {
      detectedSourceLanguage,
      translations: items.map((item) => ({
        id: item.key,
        translatedText: translationsByKey.get(item.key) ?? item.text,
      })),
    };
  } catch (err) {
    rethrowNormalizedError(err);
  }
}


