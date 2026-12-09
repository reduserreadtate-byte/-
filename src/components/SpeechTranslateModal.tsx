import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  Check,
  Copy,
  Download,
  FileAudio,
  FileVideo,
  Globe,
  Languages,
  Loader2,
  Mic,
  Square,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import {
  STUDIO_LANGUAGES,
  UI_COPY,
  type LanguageId,
  type UiLang,
} from "../data/studioPresets";
import {
  translateSpeechMediaClient,
  type TranscribeSegment,
} from "../services/geminiService";
import {
  buildSrtFromTranscriptSegments,
  formatMediaDuration,
  isVideoLikeFile,
  prepareMediaForTranscription,
} from "../utils/audioExtractor";

interface SpeechTranslateModalProps {
  isOpen: boolean;
  uiLang: UiLang;
  defaultTargetLanguage: LanguageId;
  onClose: () => void;
  onDubTranslationInStudio: (languageId: LanguageId, cleanText: string) => void;
  formatApiError: (err: unknown, fallback: string) => string;
}

interface TranslatedLanguageResult {
  languageId: LanguageId;
  text: string;
  segments: TranscribeSegment[];
}

function stripLeadingTimestamps(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/, "").trim())
    .filter(Boolean)
    .join("\n");
}

export function SpeechTranslateModal({
  isOpen,
  uiLang,
  defaultTargetLanguage,
  onClose,
  onDubTranslationInStudio,
  formatApiError,
}: SpeechTranslateModalProps) {
  const t = UI_COPY[uiLang];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micChunksRef = useRef<Blob[]>([]);
  const micTimerRef = useRef<number | null>(null);

  const [inputMode, setInputMode] = useState<"file" | "mic">("file");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);

  const [sourceLangHint, setSourceLangHint] = useState<LanguageId | "auto">("auto");
  const [targetLanguages, setTargetLanguages] = useState<LanguageId[]>(() => {
    const defaults: LanguageId[] = ["arabic", "english", "turkish", "french"];
    if (!defaults.includes(defaultTargetLanguage)) {
      defaults[0] = defaultTargetLanguage;
    }
    return defaults;
  });
  const [includeTimestamps, setIncludeTimestamps] = useState<boolean>(false);

  const [phase, setPhase] = useState<"idle" | "extracting" | "translating">("idle");
  const [chunkProgress, setChunkProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [totalDurationSec, setTotalDurationSec] = useState<number>(0);

  const [sourceTranscript, setSourceTranscript] = useState("");
  const [detectedSourceLang, setDetectedSourceLang] = useState("");
  const [results, setResults] = useState<TranslatedLanguageResult[]>([]);
  const [activeResultLang, setActiveResultLang] = useState<LanguageId | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  const stopMicrophoneStreams = () => {
    if (micTimerRef.current !== null) {
      window.clearInterval(micTimerRef.current);
      micTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    micStreamRef.current?.getTracks().forEach((track) => track.stop());
    micStreamRef.current = null;
    setIsRecording(false);
  };

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      abortRef.current = null;
      stopMicrophoneStreams();
      setPhase("idle");
      setChunkProgress(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && phase === "idle" && !isRecording) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose, phase, isRecording]);

  if (!isOpen) return null;

  const isBusy = phase !== "idle";

  const handleSelectFile = (file: File | undefined) => {
    if (!file) return;
    setSelectedFile(file);
    setErrorMessage(null);
    setSourceTranscript("");
    setDetectedSourceLang("");
    setResults([]);
    setActiveResultLang(null);
    setTotalDurationSec(0);
    setChunkProgress(null);
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    handleSelectFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isBusy) return;
    handleSelectFile(e.dataTransfer.files?.[0]);
  };

  const handleStartMicRecording = async () => {
    if (isRecording || isBusy) return;
    setErrorMessage(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      micChunksRef.current = [];

      const mimeCandidate = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";

      const recorder = mimeCandidate
        ? new MediaRecorder(stream, { mimeType: mimeCandidate })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          micChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || "audio/webm";
        const ext = mime.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(micChunksRef.current, { type: mime });
        if (blob.size > 0) {
          const recordedFile = new File([blob], `mic-speech-${Date.now()}.${ext}`, {
            type: mime,
          });
          handleSelectFile(recordedFile);
        }
        micStreamRef.current?.getTracks().forEach((tr) => tr.stop());
        micStreamRef.current = null;
        if (micTimerRef.current !== null) {
          window.clearInterval(micTimerRef.current);
          micTimerRef.current = null;
        }
        setIsRecording(false);
      };

      setRecordingSec(0);
      setIsRecording(true);
      recorder.start(250);
      micTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
    } catch {
      stopMicrophoneStreams();
      setErrorMessage(t.speechTransMicDenied);
    }
  };

  const handleStopMicRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    } else {
      stopMicrophoneStreams();
    }
  };

  const toggleTargetLang = (langId: LanguageId) => {
    setTargetLanguages((prev) =>
      prev.includes(langId) ? prev.filter((id) => id !== langId) : [...prev, langId]
    );
  };

  const handleCancelProcessing = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("idle");
    setChunkProgress(null);
  };

  const handleRunSpeechTranslation = async () => {
    if (!selectedFile || isBusy || isRecording) return;
    if (targetLanguages.length === 0) {
      setErrorMessage(t.speechTransNoTargetsErr);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setPhase("extracting");
    setErrorMessage(null);
    setSourceTranscript("");
    setDetectedSourceLang("");
    setResults([]);
    setChunkProgress(null);

    try {
      const prepared = await prepareMediaForTranscription(selectedFile);
      if (controller.signal.aborted) return;

      setTotalDurationSec(prepared.totalDurationSec);
      setPhase("translating");

      const sourceParts: string[] = [];
      let detected = "";
      const bucketByLang = new Map<
        LanguageId,
        { parts: string[]; segments: TranscribeSegment[] }
      >();
      for (const langId of targetLanguages) {
        bucketByLang.set(langId, { parts: [], segments: [] });
      }

      for (let i = 0; i < prepared.chunks.length; i++) {
        if (controller.signal.aborted) return;
        setChunkProgress({ current: i + 1, total: prepared.chunks.length });

        const chunk = prepared.chunks[i];
        const res = await translateSpeechMediaClient({
          audioBase64: chunk.audioBase64,
          mimeType: chunk.mimeType,
          sourceLanguageHint: sourceLangHint,
          targetLanguages,
          includeTimestamps,
          chunkOffsetSec: chunk.startSec,
          signal: controller.signal,
        });

        if (res.sourceTranscript.trim()) {
          sourceParts.push(res.sourceTranscript.trim());
        }
        if (!detected && res.detectedSourceLanguage) {
          detected = res.detectedSourceLanguage;
        }
        for (const item of res.translations) {
          const entry = bucketByLang.get(item.languageId);
          if (!entry) continue;
          if (item.translatedText.trim()) {
            entry.parts.push(item.translatedText.trim());
          }
          if (item.segments?.length) {
            entry.segments.push(...item.segments);
          }
        }
      }

      if (controller.signal.aborted) return;
      setSourceTranscript(sourceParts.join(includeTimestamps ? "\n" : "\n\n"));
      setDetectedSourceLang(detected);

      const finalResults: TranslatedLanguageResult[] = targetLanguages.map((langId) => {
        const bucket = bucketByLang.get(langId)!;
        return {
          languageId: langId,
          text: bucket.parts.join(includeTimestamps ? "\n" : "\n\n"),
          segments: bucket.segments,
        };
      });

      setResults(finalResults);
      setActiveResultLang(finalResults[0]?.languageId ?? null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (err instanceof Error) {
        if (err.message === "NO_AUDIO_TRACK") {
          setErrorMessage(t.transcribeNoAudioErr);
          return;
        }
        if (err.message === "UNSUPPORTED_LARGE_MEDIA") {
          setErrorMessage(t.transcribeLargeUnsupportedErr);
          return;
        }
      }
      setErrorMessage(
        formatApiError(
          err,
          uiLang === "ar"
            ? "تعذر تفريغ وترجمة الكلام من الملف."
            : "Could not translate speech from the selected media."
        )
      );
    } finally {
      abortRef.current = null;
      setPhase("idle");
      setChunkProgress(null);
    }
  };

  const handleCopy = async (value: string, key: string) => {
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore
    }
  };

  const handleDownloadText = (content: string, filename: string) => {
    if (!content.trim()) return;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadAllTranslations = () => {
    if (results.length === 0) return;
    const sections = results.map((res) => {
      const meta = STUDIO_LANGUAGES.find((l) => l.id === res.languageId);
      const header = `=== ${meta?.nativeName ?? res.languageId} (${meta?.enName ?? res.languageId}) ===`;
      return `${header}\n${res.text}`;
    });
    const fullBundle = sourceTranscript
      ? `=== Source Transcript${detectedSourceLang ? ` (${detectedSourceLang})` : ""} ===\n${sourceTranscript}\n\n${sections.join("\n\n")}`
      : sections.join("\n\n");
    const baseName = selectedFile?.name.replace(/\.[^.]+$/, "") || "speech-translations";
    handleDownloadText(fullBundle, `${baseName}-all-languages.txt`);
  };

  const activeResult =
    results.find((r) => r.languageId === activeResultLang) ?? results[0] ?? null;

  const activeLangMeta = activeResult
    ? STUDIO_LANGUAGES.find((l) => l.id === activeResult.languageId)
    : null;

  const fileSizeLabel = selectedFile
    ? selectedFile.size >= 1024 * 1024
      ? `${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(selectedFile.size / 1024))} KB`
    : "";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="speech-trans-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy && !isRecording) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Languages className="w-5 h-5 text-teal-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h2
                id="speech-trans-modal-title"
                className="text-base font-bold text-slate-900 dark:text-zinc-100"
              >
                {t.speechTransModalTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                {t.speechTransModalSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (isBusy) handleCancelProcessing();
              stopMicrophoneStreams();
              onClose();
            }}
            aria-label={t.customVoiceCancelBtn}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-200 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Input Mode Segmented Switch */}
          <div className="inline-flex p-1 bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg">
            <button
              type="button"
              disabled={isBusy || isRecording}
              onClick={() => setInputMode("file")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === "file"
                  ? "bg-white dark:bg-zinc-800 text-teal-800 dark:text-emerald-300 font-semibold shadow-xs"
                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.speechTransInputFile}</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setInputMode("mic")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === "mic"
                  ? "bg-white dark:bg-zinc-800 text-teal-800 dark:text-emerald-300 font-semibold shadow-xs"
                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>{t.speechTransInputMic}</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,audio/*,.mp4,.mov,.webm,.mkv,.mp3,.wav,.m4a,.ogg,.aac,.flac,.opus"
            onChange={handleFileInput}
            className="hidden"
          />

          {/* File Input OR Live Mic Input */}
          {inputMode === "file" ? (
            !selectedFile ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`p-6 border border-dashed rounded-xl text-center cursor-pointer transition-colors ${
                  isDragging
                    ? "border-teal-700 dark:border-emerald-500 bg-teal-50/50 dark:bg-emerald-950/30"
                    : "border-slate-300 dark:border-zinc-700 bg-slate-50/70 dark:bg-zinc-950/70 hover:border-teal-700/70 dark:hover:border-emerald-500/70"
                }`}
              >
                <Upload className="w-6 h-6 text-teal-700 dark:text-emerald-400 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                  {t.transcribeDropPrompt}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  {t.transcribeFormatsHint}
                </p>
              </div>
            ) : (
              <div className="p-3.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isVideoLikeFile(selectedFile) ? (
                      <FileVideo className="w-4 h-4 text-teal-700 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <FileAudio className="w-4 h-4 text-teal-700 dark:text-emerald-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate">
                        {selectedFile.name}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                        {fileSizeLabel}
                        {totalDurationSec > 0
                          ? ` · ${formatMediaDuration(totalDurationSec)}`
                          : ""}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {t.transcribeChangeFile}
                  </button>
                </div>

                {previewUrl &&
                  (isVideoLikeFile(selectedFile) ? (
                    <video
                      src={previewUrl}
                      controls
                      className="w-full max-h-36 rounded-lg bg-black"
                    />
                  ) : (
                    <audio src={previewUrl} controls className="w-full h-9" />
                  ))}
              </div>
            )
          ) : (
            <div className="p-4 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {!isRecording ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleStartMicRecording}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Mic className="w-4 h-4" />
                      <span>{t.speechTransMicStart}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStopMicRecording}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>{t.speechTransMicStop}</span>
                    </button>
                  )}

                  {isRecording && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-red-600 dark:text-red-400">
                      {formatMediaDuration(recordingSec)}
                    </span>
                  )}
                </div>

                {selectedFile && !isRecording && (
                  <span className="text-xs font-medium text-teal-700 dark:text-emerald-400">
                    {t.speechTransMicReady}
                  </span>
                )}
              </div>

              {previewUrl && !isRecording && (
                <audio src={previewUrl} controls className="w-full h-9" />
              )}
            </div>
          )}

          {/* Source Hint + Timestamps Toggle */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label
                htmlFor="speech-trans-source-lang"
                className="block text-xs font-semibold text-slate-700 dark:text-zinc-200 mb-1.5"
              >
                {t.speechTransSourceLangLabel}
              </label>
              <select
                id="speech-trans-source-lang"
                value={sourceLangHint}
                disabled={isBusy}
                onChange={(e) => setSourceLangHint(e.target.value as LanguageId | "auto")}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/30 dark:focus:ring-emerald-500/30 text-slate-900 dark:text-zinc-100 cursor-pointer"
              >
                <option value="auto">{t.transcribeLangAuto}</option>
                {STUDIO_LANGUAGES.map((lang) => (
                  <option key={lang.id} value={lang.id}>
                    {lang.nativeName} · {uiLang === "ar" ? lang.arName : lang.enName}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={includeTimestamps}
              disabled={isBusy}
              onClick={() => setIncludeTimestamps((prev) => !prev)}
              className="w-full inline-flex items-center justify-between gap-3 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-zinc-200 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800/80 border border-slate-200 dark:border-zinc-800 rounded-lg transition-colors cursor-pointer"
            >
              <span>{t.speechTransTimestampsLabel}</span>
              <span
                className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                  includeTimestamps
                    ? "bg-teal-700 dark:bg-emerald-600 justify-end"
                    : "bg-slate-300 dark:bg-zinc-700 justify-start"
                }`}
              >
                <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
              </span>
            </button>
          </div>

          {/* Multi-Language Target Selector Grid */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-200">
                <Globe className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400" />
                <span>
                  {t.speechTransTargetsLabel} ({targetLanguages.length})
                </span>
              </span>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setTargetLanguages(STUDIO_LANGUAGES.map((l) => l.id))}
                  className="text-teal-700 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                >
                  {t.speechTransSelectAll}
                </button>
                <span aria-hidden="true" className="text-slate-300 dark:text-zinc-700">
                  ·
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setTargetLanguages([defaultTargetLanguage])}
                  className="text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  {t.speechTransResetTargets}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {STUDIO_LANGUAGES.map((lang) => {
                const selected = targetLanguages.includes(lang.id);
                return (
                  <button
                    key={lang.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => toggleTargetLang(lang.id)}
                    className={`px-3 py-2 text-xs rounded-lg border text-start flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      selected
                        ? "bg-teal-50 dark:bg-emerald-950/60 border-teal-700 dark:border-emerald-500 text-teal-900 dark:text-emerald-200 font-semibold"
                        : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <span className="truncate">{lang.nativeName}</span>
                    {selected && (
                      <Check className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!selectedFile || isBusy || isRecording || targetLanguages.length === 0}
              onClick={handleRunSpeechTranslation}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Languages className="w-4 h-4" />
              )}
              <span>
                {phase === "extracting"
                  ? t.transcribeExtractingAudio
                  : phase === "translating" && chunkProgress
                  ? `${t.speechTransTranslatingChunk} ${chunkProgress.current} ${t.ofWord} ${chunkProgress.total}`
                  : t.speechTransRunBtn}
              </span>
            </button>

            {isBusy && (
              <button
                type="button"
                onClick={handleCancelProcessing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900/70 rounded-lg transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>{t.cancelBtn}</span>
              </button>
            )}
          </div>

          {errorMessage && (
            <div className="p-3 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900/60 rounded-lg text-xs text-red-700 dark:text-red-300">
              {errorMessage}
            </div>
          )}

          {/* Results Area */}
          {results.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-zinc-800 space-y-4">
              {sourceTranscript && (
                <div className="p-3.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-zinc-200">
                      {t.speechTransOriginalLabel}
                      {detectedSourceLang ? ` · ${detectedSourceLang}` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(sourceTranscript, "source")}
                      className="inline-flex items-center gap-1 text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      {copiedKey === "source" ? (
                        <Check className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === "source" ? t.copied : t.copyBtn}</span>
                    </button>
                  </div>
                  <p dir="auto" className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
                    {sourceTranscript}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-800 dark:text-zinc-100">
                  {t.speechTransResultsTitle}
                </h3>
                <button
                  type="button"
                  onClick={handleDownloadAllTranslations}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t.speechTransDownloadAll}</span>
                </button>
              </div>

              {/* Target Language Result Tabs */}
              <div className="flex flex-wrap gap-1.5">
                {results.map((item) => {
                  const meta = STUDIO_LANGUAGES.find((l) => l.id === item.languageId);
                  const active = activeResult?.languageId === item.languageId;
                  return (
                    <button
                      key={item.languageId}
                      type="button"
                      onClick={() => setActiveResultLang(item.languageId)}
                      className={`px-3 py-1.5 text-xs rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? "bg-teal-700 dark:bg-emerald-600 border-teal-700 dark:border-emerald-600 text-white font-semibold"
                          : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {meta?.nativeName ?? item.languageId}
                    </button>
                  );
                })}
              </div>

              {activeResult && (
                <div className="space-y-3">
                  <textarea
                    dir={activeLangMeta?.dir ?? "auto"}
                    rows={6}
                    value={activeResult.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      setResults((prev) =>
                        prev.map((r) =>
                          r.languageId === activeResult.languageId ? { ...r, text: val } : r
                        )
                      );
                    }}
                    className={`w-full p-3.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/30 dark:focus:ring-emerald-500/30 text-slate-900 dark:text-zinc-100 resize-y ${
                      activeLangMeta?.useUrduFont ? "text-base font-urdu" : "text-sm leading-relaxed"
                    }`}
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onDubTranslationInStudio(
                          activeResult.languageId,
                          stripLeadingTimestamps(activeResult.text)
                        );
                        onClose();
                      }}
                      disabled={!activeResult.text.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{t.speechTransDubBtn}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(activeResult.text, activeResult.languageId)
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedKey === activeResult.languageId ? (
                        <Check className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {copiedKey === activeResult.languageId ? t.copied : t.copyBtn}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadText(
                          activeResult.text,
                          `translated-${activeResult.languageId}.txt`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.transcribeDownloadTxt}</span>
                    </button>

                    {includeTimestamps && activeResult.segments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const srt = buildSrtFromTranscriptSegments(
                            activeResult.segments,
                            totalDurationSec
                          );
                          if (srt) {
                            handleDownloadText(srt, `subtitles-${activeResult.languageId}.srt`);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t.transcribeDownloadSrt}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
