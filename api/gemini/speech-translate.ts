import type { IncomingMessage, ServerResponse } from "node:http";
import {
  createRequestAbortController,
  normalizeLanguageId,
  normalizeTargetLanguages,
  readJsonBody,
  readOptionalString,
  sendJson,
  sendRouteError,
  translateSpeechMediaServer,
} from "../../server/gemini.mjs";

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed", code: "API_ERROR" });
    return;
  }

  const controller = createRequestAbortController(res);
  try {
    const body = await readJsonBody(req, 6 * 1024 * 1024);
    const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
    if (!audioBase64.trim()) {
      sendJson(res, 400, {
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

    sendJson(res, 200, result);
  } catch (err) {
    sendRouteError(res, err);
  }
}
