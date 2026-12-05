import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_TOTAL_TRANSLATE_CHARS = 25000;
const MAX_TTS_CHUNK_CHARS = 4000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const LANGUAGE_GUIDANCE: Record<
  string,
  { label: string; styleHint: string; needsTransliteration: boolean; previewText: string }
> = {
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
    previewText: "Merhaba! Bu, seçtiğiniz ses tonu ve duyguyla hazırlanmış kısa bir Türkçe ses örneğidir.",
  },
  english: {
    label: "English",
    styleHint:
      "Native articulate English speaker with clean broadcast diction and natural phrasing",
    needsTransliteration: false,
    previewText: "Hello! This is a brief voice preview showcasing your selected tone and pacing.",
  },
  french: {
    label: "French (Français)",
    styleHint:
      "Native French speaker with natural liaison, smooth rhythm, and clear articulation",
    needsTransliteration: false,
    previewText: "Bonjour ! Voici un court aperçu vocal en français avec le ton que vous avez choisi.",
  },
  spanish: {
    label: "Spanish (Español)",
    styleHint:
      "Native expressive Spanish speaker with clear syllable timing and warm articulation",
    needsTransliteration: false,
    previewText: "¡Hola! Esta es una breve muestra de voz en español con el tono que seleccionaste.",
  },
  urdu: {
    label: "Urdu (اردو)",
    styleHint:
      "Native Urdu speaker with authentic pronunciation, balanced diction, and natural cadence",
    needsTransliteration: true,
    previewText: "السلام علیکم! یہ آپ کے منتخب کردہ لہجے اور انداز میں اردو آواز کا ایک مختصر نمونہ ہے۔",
  },
  german: {
    label: "German (Deutsch)",
    styleHint:
      "Native Standard German speaker with crisp consonants, natural rhythm, and clear articulation",
    needsTransliteration: false,
    previewText: "Hallo! Dies ist eine kurze Stimmprobe auf Deutsch im gewählten Tonfall.",
  },
  italian: {
    label: "Italian (Italiano)",
    styleHint:
      "Native expressive Italian speaker with warm melodic cadence and clear vowel articulation",
    needsTransliteration: false,
    previewText: "Ciao! Questa è una breve anteprima vocale in italiano con il tono scelto.",
  },
  portuguese: {
    label: "Portuguese (Português)",
    styleHint:
      "Native Portuguese speaker with smooth rhythmic phrasing and warm natural intonation",
    needsTransliteration: false,
    previewText: "Olá! Esta é uma breve amostra de voz em português com o tom escolhido.",
  },
  russian: {
    label: "Russian (Русский)",
    styleHint:
      "Native Russian speaker with clear articulation, natural stress patterns, and expressive tone",
    needsTransliteration: false,
    previewText: "Здравствуйте! Это короткий образец голоса на русском языке в выбранной тональности.",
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
    previewText: "안녕하세요! 선택하신 목소리와 분위기로 들려드리는 한국어 음성 미리듣기입니다.",
  },
};

const EMOTION_HINTS: Record<string, string> = {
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

const PACE_HINTS: Record<string, string> = {
  very_slow: "Speak very slowly and deliberately, giving weight to every phrase",
  slow: "Speak at a relaxed, measured, slightly slower documentary pace",
  normal: "Speak at a natural, balanced pace",
  fast: "Speak at a brisk, lively, energetic pace",
};

const ALLOWED_VOICES = new Set(["Kore", "Puck", "Charon", "Fenrir", "Zephyr"]);

interface ParsedApiError {
  status: number;
  message: string;
  isQuotaError: boolean;
  isDailyQuota: boolean;
  retryAfterText?: string;
}

function extractErrorDetails(err: unknown): ParsedApiError {
  let status = 500;
  let rawMessage = "Unexpected server error";
  let statusText = "";

  if (err && typeof err === "object") {
    const anyErr = err as {
      status?: number;
      message?: string;
      error?: { code?: number; message?: string; status?: string };
    };
    status = anyErr.status || anyErr.error?.code || 500;
    rawMessage = anyErr.error?.message || anyErr.message || rawMessage;
    statusText = anyErr.error?.status || "";
  }

  if (typeof rawMessage === "string" && rawMessage.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawMessage) as {
        error?: {
          code?: number;
          message?: string;
          status?: string;
        };
      };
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

  const retryMatch = rawMessage.match(/Please retry in ([^.\n]+)/i);
  const retryAfterText = retryMatch ? retryMatch[1].trim() : undefined;

  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: rawMessage,
    isQuotaError,
    isDailyQuota,
    retryAfterText,
  };
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const { status, isDailyQuota } = extractErrorDetails(err);
      const retryable = status >= 500 || (status === 429 && !isDailyQuota);
      if (!retryable || attempt === maxAttempts - 1) {
        throw err;
      }
      const delayMs = 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

async function synthesizeSingleWithFallback(params: {
  text: string;
  style: string;
  voiceName: string;
}) {
  const buildRequest = (model: string) =>
    ttsAi.models.generateContent({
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
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: params.voiceName },
          },
        },
      },
    });

  try {
    const response = await withRetry(() => buildRequest("gemini-3.8-flash-lite-tts"));
    return { response, modelUsed: "gemini-3.8-flash-lite-tts" };
  } catch (err) {
    const parsed = extractErrorDetails(err);
    if (parsed.isQuotaError) {
      const fallbackResponse = await buildRequest("gemini-3.8-flash-tts");
      return { response: fallbackResponse, modelUsed: "gemini-3.8-flash-tts" };
    }
    throw err;
  }
}

function splitForTranslation(text: string, maxChunkSize = 3500): string[] {
  if (text.length <= maxChunkSize) return [text];
  const paragraphs = text.split(/\n+/);
  const chunks: string[] = [];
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

function buildCombinedStyle(params: {
  language: string;
  emotion?: string;
  pace?: string;
  voicePersonaHint?: string;
  customStyle?: string;
}): string {
  const langInfo = LANGUAGE_GUIDANCE[params.language] ?? LANGUAGE_GUIDANCE.english;
  const parts: string[] = [langInfo.styleHint];

  if (params.voicePersonaHint?.trim()) {
    parts.push(`Voice character: ${params.voicePersonaHint.trim()}`);
  }
  if (params.emotion && EMOTION_HINTS[params.emotion]) {
    parts.push(`Emotion: ${EMOTION_HINTS[params.emotion]}`);
  }
  if (params.pace && PACE_HINTS[params.pace]) {
    parts.push(`Pacing: ${PACE_HINTS[params.pace]}`);
  }
  if (params.customStyle?.trim()) {
    parts.push(`Additional direction: ${params.customStyle.trim()}`);
  }

  return parts.join(". ");
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "4mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, hasKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post("/api/translate", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "GEMINI_API_KEY is not configured in environment secrets.",
        });
      }

      const { text, targetLanguage = "english" } = req.body as {
        text?: string;
        targetLanguage?: string;
      };

      const cleaned = typeof text === "string" ? text.trim() : "";
      if (!cleaned) {
        return res.status(400).json({ error: "Please enter text to translate." });
      }
      if (cleaned.length > MAX_TOTAL_TRANSLATE_CHARS) {
        return res.status(400).json({
          error: `Text exceeds the ${MAX_TOTAL_TRANSLATE_CHARS.toLocaleString()} character limit.`,
        });
      }

      const langInfo = LANGUAGE_GUIDANCE[targetLanguage] ?? LANGUAGE_GUIDANCE.english;
      const chunks = splitForTranslation(cleaned, 3500);

      const translatedParts: string[] = [];
      let detectedLang = "";
      let firstTransliteration = "";

      for (let i = 0; i < chunks.length; i++) {
        const chunkText = chunks[i];
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: `Translate or adapt the following text into natural, idiomatic ${langInfo.label} using its standard script. Preserve any inline pause markers like [pause:1s] or [pause:2s] verbatim in their natural places, and preserve emotional nuance and paragraph structure for voice-over narration.${
              langInfo.needsTransliteration
                ? " Also provide a concise Latin phonetic transliteration."
                : " Leave transliteration as an empty string."
            }\n\nText:\n${chunkText}`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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
          })
        );

        const raw = (response.text ?? "{}").trim();
        const parsed = JSON.parse(raw) as {
          translatedText: string;
          transliteration: string;
          detectedSourceLanguage: string;
        };

        translatedParts.push(parsed.translatedText);
        if (i === 0) {
          detectedLang = parsed.detectedSourceLanguage;
          firstTransliteration = parsed.transliteration;
        }
      }

      return res.json({
        translatedText: translatedParts.join("\n\n"),
        transliteration: chunks.length === 1 ? firstTransliteration : "",
        detectedSourceLanguage: detectedLang,
      });
    } catch (err) {
      const { status, message, isQuotaError, retryAfterText } = extractErrorDetails(err);
      return res.status(status).json({
        error: message,
        code: isQuotaError ? "QUOTA_EXCEEDED" : "API_ERROR",
        retryAfter: retryAfterText,
      });
    }
  });

  app.post("/api/preview", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "GEMINI_API_KEY is not configured in environment secrets.",
        });
      }

      const {
        language = "arabic",
        voiceName = "Kore",
        voicePersonaHint = "",
        emotion = "touching",
        pace = "normal",
        customStyle = "",
      } = req.body as {
        language?: string;
        voiceName?: string;
        voicePersonaHint?: string;
        emotion?: string;
        pace?: string;
        customStyle?: string;
      };

      const langInfo = LANGUAGE_GUIDANCE[language] ?? LANGUAGE_GUIDANCE.english;
      const safeVoice = ALLOWED_VOICES.has(voiceName) ? voiceName : "Kore";
      const combinedStyle = buildCombinedStyle({
        language,
        emotion,
        pace,
        voicePersonaHint,
        customStyle,
      });

      const { response } = await synthesizeSingleWithFallback({
        text: langInfo.previewText,
        style: combinedStyle,
        voiceName: safeVoice,
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        return res.status(502).json({
          error: "No preview audio was returned by the speech synthesis model.",
        });
      }

      return res.json({
        audioBase64: base64Audio,
        mimeType: "audio/wav",
        previewText: langInfo.previewText,
      });
    } catch (err) {
      const { status, message, isQuotaError, retryAfterText } = extractErrorDetails(err);
      return res.status(status).json({
        error: message,
        code: isQuotaError ? "QUOTA_EXCEEDED" : "API_ERROR",
        retryAfter: retryAfterText,
      });
    }
  });

  app.post("/api/tts", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "GEMINI_API_KEY is not configured in environment secrets.",
        });
      }

      const {
        text,
        language = "arabic",
        voiceName = "Kore",
        voicePersonaHint = "",
        emotion = "touching",
        pace = "normal",
        style = "",
        mode = "single",
        speaker1Name = "Speaker 1",
        speaker2Name = "Speaker 2",
        speaker2VoiceName = "Puck",
        speaker2VoicePersonaHint = "",
        speaker2Text = "",
      } = req.body as {
        text?: string;
        language?: string;
        voiceName?: string;
        voicePersonaHint?: string;
        emotion?: string;
        pace?: string;
        style?: string;
        mode?: "single" | "dialogue";
        speaker1Name?: string;
        speaker2Name?: string;
        speaker2VoiceName?: string;
        speaker2VoicePersonaHint?: string;
        speaker2Text?: string;
      };

      const cleanedText = typeof text === "string" ? text.trim() : "";
      if (!cleanedText) {
        return res.status(400).json({ error: "Text is required to generate speech." });
      }
      if (cleanedText.length > MAX_TTS_CHUNK_CHARS) {
        return res.status(400).json({
          error: `Single synthesis chunk exceeds ${MAX_TTS_CHUNK_CHARS} characters.`,
        });
      }

      const safeVoice1 = ALLOWED_VOICES.has(voiceName) ? voiceName : "Kore";
      const safeVoice2 = ALLOWED_VOICES.has(speaker2VoiceName) ? speaker2VoiceName : "Puck";

      const combinedStyle1 = buildCombinedStyle({
        language,
        emotion,
        pace,
        voicePersonaHint,
        customStyle: style,
      });

      if (mode === "dialogue") {
        const cleanedText2 = typeof speaker2Text === "string" ? speaker2Text.trim() : "";
        if (!cleanedText2) {
          return res.status(400).json({
            error: "Second speaker line is required in dialogue mode.",
          });
        }
        if (cleanedText2.length > MAX_TTS_CHUNK_CHARS) {
          return res.status(400).json({
            error: `Second speaker chunk exceeds ${MAX_TTS_CHUNK_CHARS} characters.`,
          });
        }

        const combinedStyle2 = buildCombinedStyle({
          language,
          emotion,
          pace,
          voicePersonaHint: speaker2VoicePersonaHint,
          customStyle: style,
        });

        const s1 = speaker1Name.trim() || "Speaker 1";
        const s2 = speaker2Name.trim() || "Speaker 2";

        const response = await withRetry(() =>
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
          })
        );

        const base64Audio =
          response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

        if (!base64Audio) {
          return res.status(502).json({
            error: "No audio data was returned by the speech synthesis model.",
          });
        }

        return res.json({
          audioBase64: base64Audio,
          mimeType: "audio/wav",
          modelUsed: "gemini-3.8-flash-tts",
        });
      }

      const { response, modelUsed } = await synthesizeSingleWithFallback({
        text: cleanedText,
        style: combinedStyle1,
        voiceName: safeVoice1,
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        return res.status(502).json({
          error: "No audio data was returned by the speech synthesis model.",
        });
      }

      return res.json({
        audioBase64: base64Audio,
        mimeType: "audio/wav",
        modelUsed,
      });
    } catch (err) {
      const { status, message, isQuotaError, retryAfterText } = extractErrorDetails(err);
      return res.status(status).json({
        error: message,
        code: isQuotaError ? "QUOTA_EXCEEDED" : "API_ERROR",
        retryAfter: retryAfterText,
      });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
