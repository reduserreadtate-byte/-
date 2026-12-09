import "dotenv/config";
import express, { type Request, type Response } from "express";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import {
  createRequestAbortController,
  normalizeEmotionId,
  normalizeLanguageId,
  normalizePaceId,
  normalizePolishGoal,
  normalizeTargetLanguages,
  normalizeTranscribeMode,
  polishScriptServer,
  previewVoiceServer,
  readOptionalString,
  sendRouteError,
  synthesizeSpeechServer,
  transcribeMediaServer,
  translateSpeechMediaServer,
  translateTextServer,
} from "./server/gemini.mjs";

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "6mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post("/api/gemini/translate", async (req: Request, res: Response) => {
    const controller = createRequestAbortController(res);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const text = typeof body.text === "string" ? body.text : "";
      if (!text.trim()) {
        res.status(400).json({
          error: "Please enter text to translate.",
          code: "API_ERROR",
        });
        return;
      }

      const result = await translateTextServer({
        text,
        targetLanguage: normalizeLanguageId(body.targetLanguage),
        signal: controller.signal,
      });

      res.json(result);
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post("/api/gemini/polish", async (req: Request, res: Response) => {
    const controller = createRequestAbortController(res);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const text = typeof body.text === "string" ? body.text : "";
      if (!text.trim()) {
        res.status(400).json({
          error: "Please enter script text first.",
          code: "API_ERROR",
        });
        return;
      }

      const result = await polishScriptServer({
        text,
        language: normalizeLanguageId(body.language),
        emotion: normalizeEmotionId(body.emotion),
        goal: normalizePolishGoal(body.goal),
        signal: controller.signal,
      });

      res.json(result);
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post("/api/gemini/preview", async (req: Request, res: Response) => {
    const controller = createRequestAbortController(res);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const voiceName = typeof body.voiceName === "string" ? body.voiceName : "Kore";

      const result = await previewVoiceServer({
        language: normalizeLanguageId(body.language),
        voiceName,
        voicePersonaHint: readOptionalString(body.voicePersonaHint, 1500),
        emotion: normalizeEmotionId(body.emotion),
        pace: normalizePaceId(body.pace),
        customStyle: readOptionalString(body.customStyle, 500),
        isCustomVoice: body.isCustomVoice === true,
        signal: controller.signal,
      });

      res.json(result);
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post("/api/gemini/synthesize", async (req: Request, res: Response) => {
    const controller = createRequestAbortController(res);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const text = typeof body.text === "string" ? body.text : "";
      if (!text.trim()) {
        res.status(400).json({
          error: "Text is required to generate speech.",
          code: "API_ERROR",
        });
        return;
      }

      const mode = body.mode === "dialogue" ? "dialogue" : "single";
      const voiceName = typeof body.voiceName === "string" ? body.voiceName : "Kore";

      const result = await synthesizeSpeechServer({
        text,
        language: normalizeLanguageId(body.language),
        voiceName,
        voicePersonaHint: readOptionalString(body.voicePersonaHint, 1500),
        emotion: normalizeEmotionId(body.emotion),
        pace: normalizePaceId(body.pace),
        style: readOptionalString(body.style, 500),
        mode,
        isCustomVoice: body.isCustomVoice === true,
        speaker1Name: readOptionalString(body.speaker1Name, 60),
        speaker2Name: readOptionalString(body.speaker2Name, 60),
        speaker2VoiceName: readOptionalString(body.speaker2VoiceName, 40),
        speaker2VoicePersonaHint: readOptionalString(body.speaker2VoicePersonaHint, 1500),
        speaker2Text: readOptionalString(body.speaker2Text, 4500),
        signal: controller.signal,
      });

      res.json(result);
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post("/api/gemini/transcribe", async (req: Request, res: Response) => {
    const controller = createRequestAbortController(res);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
      if (!audioBase64.trim()) {
        res.status(400).json({
          error: "Media audio data is required for transcription.",
          code: "API_ERROR",
        });
        return;
      }

      const rawLang = typeof body.languageHint === "string" ? body.languageHint : "auto";
      const languageHint = rawLang === "auto" ? "auto" : normalizeLanguageId(rawLang);
      const chunkOffsetSec =
        typeof body.chunkOffsetSec === "number" && Number.isFinite(body.chunkOffsetSec)
          ? body.chunkOffsetSec
          : 0;

      const result = await transcribeMediaServer({
        audioBase64,
        mimeType: readOptionalString(body.mimeType, 80),
        languageHint,
        mode: normalizeTranscribeMode(body.mode),
        chunkOffsetSec,
        signal: controller.signal,
      });

      res.json(result);
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post("/api/gemini/speech-translate", async (req: Request, res: Response) => {
    const controller = createRequestAbortController(res);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
      if (!audioBase64.trim()) {
        res.status(400).json({
          error: "Media audio data is required for speech translation.",
          code: "API_ERROR",
        });
        return;
      }

      const rawSource =
        typeof body.sourceLanguageHint === "string" ? body.sourceLanguageHint : "auto";
      const sourceLanguageHint =
        rawSource === "auto" ? "auto" : normalizeLanguageId(rawSource);
      const chunkOffsetSec =
        typeof body.chunkOffsetSec === "number" && Number.isFinite(body.chunkOffsetSec)
          ? body.chunkOffsetSec
          : 0;

      const result = await translateSpeechMediaServer({
        audioBase64,
        mimeType: readOptionalString(body.mimeType, 80),
        sourceLanguageHint,
        targetLanguages: normalizeTargetLanguages(body.targetLanguages),
        includeTimestamps: body.includeTimestamps === true,
        chunkOffsetSec,
        signal: controller.signal,
      });

      res.json(result);
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.all("/api/*", (_req: Request, res: Response) => {
    res.status(404).json({ error: "API route not found.", code: "API_ERROR" });
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
