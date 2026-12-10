import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AlertTriangle,
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  Globe,
  Languages,
  Link2,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  Pencil,
  Radio,
  RefreshCw,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { UI_COPY, type LanguageId, type UiLang } from "../data/studioPresets";
import {
  GeminiClientError,
  analyzeHighAccuracyVideoClient,
  retranslateVideoSegmentsClient,
  translateLiveVideoAudioClient,
  type VideoTranslatedSegment,
} from "../services/geminiService";
import { prepareMediaForTranscription } from "../utils/audioExtractor";
import {
  exportVideoWithBurnedCaptions,
  type CaptionOverlayStyle,
} from "../utils/videoExportWithCaptions";
import {
  COMPREHENSIVE_TRANSLATION_LANGUAGES,
  attachVideoAudioTap,
  computePeakAmplitude,
  destroyVideoAudioTap,
  detectTextDirection,
  downsampleFloatBufferTo16kWavBase64,
  fetchRemoteVideoAsFile,
  formatVideoClock,
  isArabicTargetLanguage,
  isRtlLanguageName,
  mergeTranslatedSegments,
  probeRemoteVideoCors,
  resolveSmartTrackingState,
  sanitizeCaptionForTargetLanguage,
  usesArabicScriptTarget,
} from "../utils/videoLiveAudio";

interface LiveVideoTranslateSectionProps {
  uiLang: UiLang;
  defaultTargetLanguage: LanguageId;
  formatApiError: (err: unknown, fallback: string) => string;
  onSendToVoiceStudio: (language: LanguageId, scriptText: string) => void;
}

type VideoSourceMode = "local" | "url";
type TranslationMode = "live" | "high_accuracy";
type LiveStatus =
  | "idle"
  | "listening"
  | "paused"
  | "analyzing"
  | "translating"
  | "ready"
  | "fallback"
  | "error";
type CorsIssueKind = "youtube_host" | "cors_blocked" | null;

const OTHER_LANGUAGE_ID = "__other__";
const TARGET_LIVE_BATCH_SEC = 6.5;
const MIN_SILENCE_FLUSH_SEC = 3.2;
const MAX_LIVE_BATCH_SEC = 8.8;
const MAX_BUFFER_HOLD_SEC = 14;
const SILENCE_TAIL_TRIGGER_SEC = 0.52;
const SILENCE_PEAK_THRESHOLD = 0.007;
const MIN_LIVE_DISPATCH_INTERVAL_MS = 5000;

export function LiveVideoTranslateSection({
  uiLang,
  defaultTargetLanguage,
  formatApiError,
  onSendToVoiceStudio,
}: LiveVideoTranslateSectionProps) {
  const t = UI_COPY[uiLang];

  const [sourceMode, setSourceMode] = useState<VideoSourceMode>("local");
  const [translationMode, setTranslationMode] = useState<TranslationMode>("live");
  const [selectedLangId, setSelectedLangId] = useState<string>(() => {
    const match = COMPREHENSIVE_TRANSLATION_LANGUAGES.find(
      (l) => l.studioLangId === defaultTargetLanguage || l.id === defaultTargetLanguage
    );
    return match ? match.id : "ar";
  });
  const [customLanguageInput, setCustomLanguageInput] = useState<string>("");
  const [committedCustomLang, setCommittedCustomLang] = useState<string>("");

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [remoteUrlDraft, setRemoteUrlDraft] = useState<string>("");
  const [activeRemoteUrl, setActiveRemoteUrl] = useState<string>("");
  const [isProbingUrl, setIsProbingUrl] = useState<boolean>(false);
  const [corsIssue, setCorsIssue] = useState<CorsIssueKind>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [liveStatus, setLiveStatus] = useState<LiveStatus>("idle");
  const [detectedSourceLanguage, setDetectedSourceLanguage] = useState<string>("");
  const [segments, setSegments] = useState<VideoTranslatedSegment[]>([]);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);
  const [videoResolution, setVideoResolution] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [showCaptionBar, setShowCaptionBar] = useState<boolean>(true);
  const [captionDisplayMode, setCaptionDisplayMode] = useState<
    "on_video" | "below_video" | "both"
  >("on_video");
  const [overlayPosition, setOverlayPosition] = useState<"bottom" | "top">("bottom");
  const [isStageFullscreen, setIsStageFullscreen] = useState<boolean>(false);
  const [showOriginalText, setShowOriginalText] = useState<boolean>(false);
  const [autoFollow, setAutoFollow] = useState<boolean>(true);
  const [wordFollow, setWordFollow] = useState<boolean>(true);
  const [captionFontSize, setCaptionFontSize] = useState<"sm" | "md" | "lg">("lg");
  const [captionStyle, setCaptionStyle] = useState<CaptionOverlayStyle>("box");
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loopSentence, setLoopSentence] = useState<boolean>(false);
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [editingDraftText, setEditingDraftText] = useState<string>("");
  const [editingStartSec, setEditingStartSec] = useState<number>(0);
  const [editingEndSec, setEditingEndSec] = useState<number>(0);
  const [isExportingVideo, setIsExportingVideo] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{
    percent: number;
    currentSec: number;
    durationSec: number;
  } | null>(null);
  const [exportSuccessNotice, setExportSuccessNotice] = useState<string | null>(null);
  const [syncOffsetSec, setSyncOffsetSec] = useState<number>(0);
  const [transcriptSearch, setTranscriptSearch] = useState<string>("");
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedTranscript, setCopiedTranscript] = useState<boolean>(false);
  const [isRetranslating, setIsRetranslating] = useState<boolean>(false);
  const [isAnalyzingAccurate, setIsAnalyzingAccurate] = useState<boolean>(false);
  const [analyzeProgress, setAnalyzeProgress] = useState<{
    current: number;
    total: number;
    stage: string;
  } | null>(null);
  const [inFlightLiveBatches, setInFlightLiveBatches] = useState<number>(0);
  const [rateLimitWaitSec, setRateLimitWaitSec] = useState<number>(0);

  const playerStageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);
  const segmentRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Real-time audio buffer & concurrency guards
  const tapDetachRef = useRef<(() => void) | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const pcmTotalSamplesRef = useRef<number>(0);
  const sampleRateRef = useRef<number>(48000);
  const batchStartSecRef = useRef<number>(0);
  const speechDetectedInBufferRef = useRef<boolean>(false);
  const silenceTailSecRef = useRef<number>(0);
  const isSeekingRef = useRef<boolean>(false);
  const epochRef = useRef<number>(1);
  const segmentIdCounterRef = useRef<number>(1);
  const cooldownUntilRef = useRef<number>(0);
  const lastLiveDispatchAtRef = useRef<number>(0);

  const liveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const liveAbortRef = useRef<AbortController | null>(null);
  const accurateAbortRef = useRef<AbortController | null>(null);
  const retranslateAbortRef = useRef<AbortController | null>(null);
  const urlProbeAbortRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const loopAnchorSegRef = useRef<VideoTranslatedSegment | null>(null);
  const lastUiTimeUpdateRef = useRef<number>(-1);

  // Translation cache by language key -> { segId -> translatedText }
  const translationCacheRef = useRef<Map<string, Map<string, string>>>(new Map());
  const segmentsRef = useRef<VideoTranslatedSegment[]>([]);
  segmentsRef.current = segments;

  const activeTargetInfo = useMemo(() => {
    if (selectedLangId === OTHER_LANGUAGE_ID) {
      const cleanCustom = (committedCustomLang || customLanguageInput).trim();
      const label = cleanCustom || (uiLang === "ar" ? "Arabic" : "English");
      const isArabic = isArabicTargetLanguage(label, OTHER_LANGUAGE_ID);
      const usesArabicScript = usesArabicScriptTarget(label, OTHER_LANGUAGE_ID);
      return {
        key: `custom:${label.toLowerCase()}`,
        promptLabel: label,
        displayLabel: cleanCustom || t.videoLiveOtherLangOption,
        captionLabel: cleanCustom || (isArabic ? "العربية" : "English"),
        isRtl: isRtlLanguageName(label),
        isArabic,
        usesArabicScript,
        studioLangId: undefined as LanguageId | undefined,
      };
    }

    const found =
      COMPREHENSIVE_TRANSLATION_LANGUAGES.find((l) => l.id === selectedLangId) ||
      COMPREHENSIVE_TRANSLATION_LANGUAGES[0];

    const isArabic = isArabicTargetLanguage(found.promptLabel, found.id);
    const usesArabicScript = usesArabicScriptTarget(found.promptLabel, found.id);

    return {
      key: `preset:${found.id}`,
      promptLabel: found.promptLabel,
      displayLabel: isArabic
        ? `${found.nativeName} · ${uiLang === "ar" ? found.arName : found.enName}`
        : `${found.nativeName} · ${found.enName}`,
      captionLabel: found.nativeName,
      isRtl: found.dir === "rtl",
      isArabic,
      usesArabicScript,
      studioLangId: found.studioLangId,
    };
  }, [committedCustomLang, customLanguageInput, selectedLangId, t.videoLiveOtherLangOption, uiLang]);

  const activeTargetInfoRef = useRef(activeTargetInfo);
  activeTargetInfoRef.current = activeTargetInfo;

  const nextSegmentId = useCallback(() => {
    const id = `vseg-${segmentIdCounterRef.current}`;
    segmentIdCounterRef.current += 1;
    return id;
  }, []);

  const resetCaptureAccumulator = useCallback((anchorSec?: number) => {
    pcmChunksRef.current = [];
    pcmTotalSamplesRef.current = 0;
    speechDetectedInBufferRef.current = false;
    silenceTailSecRef.current = 0;
    if (typeof anchorSec === "number" && Number.isFinite(anchorSec)) {
      batchStartSecRef.current = Math.max(0, anchorSec);
    } else if (videoRef.current) {
      batchStartSecRef.current = Math.max(0, videoRef.current.currentTime || 0);
    } else {
      batchStartSecRef.current = 0;
    }
  }, []);

  const invalidateLiveEpoch = useCallback(
    (anchorSec?: number) => {
      epochRef.current += 1;
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
      lastLiveDispatchAtRef.current = 0;
      resetCaptureAccumulator(anchorSec);
      setInFlightLiveBatches(0);
    },
    [resetCaptureAccumulator]
  );

  // Clean up object URLs and taps
  useEffect(() => {
    const currentVideoEl = videoRef.current;
    return () => {
      tapDetachRef.current?.();
      tapDetachRef.current = null;
      destroyVideoAudioTap(currentVideoEl);
      liveAbortRef.current?.abort();
      accurateAbortRef.current?.abort();
      retranslateAbortRef.current?.abort();
      urlProbeAbortRef.current?.abort();
      exportAbortRef.current?.abort();
      if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
      }
    };
  }, [videoObjectUrl, activeRemoteUrl]);

  // Keep player playbackRate synchronized cleanly
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, videoObjectUrl, activeRemoteUrl]);

  // Track browser fullscreen state so caption overlay scales cleanly on top of fullscreen video
  useEffect(() => {
    const handleFsChange = () => {
      setIsStageFullscreen(document.fullscreenElement === playerStageRef.current);
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  const toggleStageFullscreen = useCallback(async () => {
    const stage = playerStageRef.current;
    if (!stage) return;
    try {
      if (document.fullscreenElement === stage) {
        await document.exitFullscreen();
      } else {
        await stage.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  }, []);

  // Smooth currentTime polling while playing (adaptive throttle + segment-boundary sync so video decode stays jitter-free)
  useEffect(() => {
    let rafId = 0;
    let lastActiveId: string | null = null;

    const findVisibleCueId = (tSec: number): string | null => {
      const list = segmentsRef.current;
      if (list.length === 0) return null;
      const effective = Math.max(0, tSec - syncOffsetSec);
      for (let i = 0; i < list.length; i++) {
        const seg = list[i];
        if (effective >= seg.startSec && effective <= seg.endSec) {
          return seg.id;
        }
        if (seg.startSec > effective) break;
      }
      return null;
    };

    const syncFrame = () => {
      const vid = videoRef.current;
      if (vid) {
        const now = vid.currentTime || 0;
        if (
          loopSentence &&
          loopAnchorSegRef.current &&
          !isSeekingRef.current &&
          !vid.paused &&
          !vid.ended
        ) {
          const anchor = loopAnchorSegRef.current;
          if (now >= anchor.endSec - 0.04) {
            vid.currentTime = anchor.startSec;
            lastUiTimeUpdateRef.current = anchor.startSec;
            setCurrentTimeSec(anchor.startSec);
          } else if (Math.abs(now - lastUiTimeUpdateRef.current) >= 0.14) {
            lastUiTimeUpdateRef.current = now;
            setCurrentTimeSec(now);
          }
        } else {
          const segCount = segmentsRef.current.length;
          const cueId = segCount > 0 ? findVisibleCueId(now) : null;
          const boundaryChanged = cueId !== lastActiveId;
          const minIntervalSec =
            segCount === 0
              ? 0.5
              : cueId && wordFollow
              ? 0.14
              : 0.28;

          if (boundaryChanged || Math.abs(now - lastUiTimeUpdateRef.current) >= minIntervalSec) {
            lastActiveId = cueId;
            lastUiTimeUpdateRef.current = now;
            setCurrentTimeSec(now);
          }
        }
        if (!vid.paused && !vid.ended) {
          rafId = requestAnimationFrame(syncFrame);
        }
      }
    };

    const vid = videoRef.current;
    if (vid && !vid.paused && !vid.ended) {
      rafId = requestAnimationFrame(syncFrame);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [liveStatus, loopSentence, syncOffsetSec, wordFollow, videoObjectUrl, activeRemoteUrl]);

  const activeVideoSrc = sourceMode === "local" ? videoObjectUrl : activeRemoteUrl || null;

  const playerStageStyle = useMemo(
    () =>
      !isStageFullscreen
        ? {
            aspectRatio: videoResolution
              ? `${videoResolution.width} / ${videoResolution.height}`
              : "16 / 9",
            maxHeight: "540px",
          }
        : undefined,
    [isStageFullscreen, videoResolution]
  );

  const smartTracking = useMemo(
    () => resolveSmartTrackingState(segments, currentTimeSec, syncOffsetSec),
    [segments, currentTimeSec, syncOffsetSec]
  );

  const activeSegment = smartTracking.displaySegment;
  const activeSegmentId = activeSegment?.id ?? null;

  const filteredTranscriptSegments = useMemo(() => {
    const q = transcriptSearch.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter(
      (s) =>
        s.translatedText.toLowerCase().includes(q) ||
        s.originalText.toLowerCase().includes(q)
    );
  }, [segments, transcriptSearch]);

  const scrollRowIntoTranscriptView = useCallback((segmentId: string) => {
    const container = transcriptContainerRef.current;
    const rowEl = segmentRowRefs.current[segmentId];
    if (!container || !rowEl) return;
    const relativeTop = rowEl.offsetTop - container.offsetTop;
    const targetScroll = relativeTop - container.clientHeight / 2 + rowEl.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetScroll),
      behavior: "smooth",
    });
  }, []);

  // Auto-scroll ONLY inside the transcript panel container (never scrolls the whole page!)
  useEffect(() => {
    if (!autoFollow || !activeSegmentId || transcriptSearch.trim()) return;
    const container = transcriptContainerRef.current;
    const rowEl = segmentRowRefs.current[activeSegmentId];
    if (!container || !rowEl) return;

    const cRect = container.getBoundingClientRect();
    const rRect = rowEl.getBoundingClientRect();
    const isAbove = rRect.top < cRect.top + 8;
    const isBelow = rRect.bottom > cRect.bottom - 8;

    if (isAbove || isBelow) {
      scrollRowIntoTranscriptView(activeSegmentId);
    }
  }, [activeSegmentId, autoFollow, scrollRowIntoTranscriptView, transcriptSearch]);

  const switchToHighAccuracyFallback = useCallback(() => {
    tapDetachRef.current?.();
    tapDetachRef.current = null;
    invalidateLiveEpoch();
    setTranslationMode("high_accuracy");
    setFallbackNotice(t.videoLiveFallbackNotice);
    setLiveStatus("fallback");
  }, [invalidateLiveEpoch, t.videoLiveFallbackNotice]);

  const runHighAccuracyAnalysis = useCallback(
    async (isAutoFallback = false) => {
      if (!activeVideoSrc) return;
      if (sourceMode === "url" && corsIssue) return;

      accurateAbortRef.current?.abort();
      const controller = new AbortController();
      accurateAbortRef.current = controller;

      const targetLang = activeTargetInfoRef.current;
      setErrorMessage(null);
      if (!isAutoFallback) setFallbackNotice(null);
      setIsAnalyzingAccurate(true);
      setLiveStatus("analyzing");
      setAnalyzeProgress({
        current: 0,
        total: 1,
        stage: t.transcribeExtractingAudio,
      });

      try {
        let mediaFile = videoFile;
        if (!mediaFile && sourceMode === "url" && activeRemoteUrl) {
          mediaFile = await fetchRemoteVideoAsFile(activeRemoteUrl, controller.signal);
        }
        if (!mediaFile) {
          throw new Error(t.transcribeNoAudioErr);
        }

        const prepared = await prepareMediaForTranscription(mediaFile);
        if (controller.signal.aborted) return;

        let accumulated: VideoTranslatedSegment[] = [];
        let resolvedSourceLang = "";

        for (let i = 0; i < prepared.chunks.length; i++) {
          if (controller.signal.aborted) return;
          const chunk = prepared.chunks[i];
          setAnalyzeProgress({
            current: i + 1,
            total: prepared.chunks.length,
            stage: `${t.transcribeProcessingChunk} ${i + 1} ${t.ofWord} ${prepared.chunks.length}...`,
          });

          const result = await analyzeHighAccuracyVideoClient({
            audioBase64: chunk.audioBase64,
            mimeType: chunk.mimeType,
            targetLanguageLabel: targetLang.promptLabel,
            chunkOffsetSec: chunk.startSec,
            chunkDurationSec: chunk.durationSec,
            signal: controller.signal,
          });

          if (result.detectedSourceLanguage && !resolvedSourceLang) {
            resolvedSourceLang = result.detectedSourceLanguage;
            setDetectedSourceLanguage(resolvedSourceLang);
          }

          if (result.segments.length > 0) {
            const chunkEnd =
              chunk.durationSec > 0
                ? chunk.startSec + chunk.durationSec
                : result.segments[result.segments.length - 1].endSec + 1;
            accumulated = mergeTranslatedSegments(
              accumulated,
              result.segments,
              chunk.startSec,
              chunkEnd,
              nextSegmentId
            );

            // Cache translations for instant switching back later
            let langMap = translationCacheRef.current.get(targetLang.key);
            if (!langMap) {
              langMap = new Map();
              translationCacheRef.current.set(targetLang.key, langMap);
            }
            for (const s of accumulated) {
              langMap.set(s.id, s.translatedText);
            }
            setSegments(accumulated);
          }
        }

        if (accumulated.length === 0) {
          setErrorMessage(t.videoLiveNoSpeechErr);
          setLiveStatus("error");
        } else {
          setLiveStatus("ready");
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        const msg = err instanceof Error ? err.message : "";
        if (msg === "EXTERNAL_HOST_UNSUPPORTED") {
          setCorsIssue("youtube_host");
          setLiveStatus("error");
        } else if (msg === "CORS_BLOCKED") {
          setCorsIssue("cors_blocked");
          setLiveStatus("error");
        } else if (msg === "NO_AUDIO_TRACK") {
          setErrorMessage(t.transcribeNoAudioErr);
          setLiveStatus("error");
        } else if (msg === "UNSUPPORTED_LARGE_MEDIA") {
          setErrorMessage(t.transcribeLargeUnsupportedErr);
          setLiveStatus("error");
        } else {
          setErrorMessage(formatApiError(err, "Failed to analyze video audio."));
          setLiveStatus("error");
        }
      } finally {
        accurateAbortRef.current = null;
        setIsAnalyzingAccurate(false);
        setAnalyzeProgress(null);
      }
    },
    [
      activeRemoteUrl,
      activeVideoSrc,
      corsIssue,
      formatApiError,
      nextSegmentId,
      sourceMode,
      t.ofWord,
      t.transcribeExtractingAudio,
      t.transcribeLargeUnsupportedErr,
      t.transcribeNoAudioErr,
      t.transcribeProcessingChunk,
      t.videoLiveNoSpeechErr,
      videoFile,
    ]
  );

  // Enqueue a captured WAV slice for live translation
  const enqueueLiveBatchTranslation = useCallback(
    (samples: Float32Array, sampleRate: number, startSec: number, endSec: number) => {
      const peak = computePeakAmplitude(samples);
      if (peak < SILENCE_PEAK_THRESHOLD) {
        return;
      }

      const captureEpoch = epochRef.current;
      const targetLang = activeTargetInfoRef.current;
      const wavBase64 = downsampleFloatBufferTo16kWavBase64(samples, sampleRate);

      setInFlightLiveBatches((n) => n + 1);

      liveQueueRef.current = liveQueueRef.current
        .then(async () => {
          if (epochRef.current !== captureEpoch) return;
          if (Date.now() < cooldownUntilRef.current) return;

          const controller = new AbortController();
          liveAbortRef.current = controller;
          lastLiveDispatchAtRef.current = Date.now();

          try {
            const result = await translateLiveVideoAudioClient({
              audioBase64: wavBase64,
              mimeType: "audio/wav",
              targetLanguageLabel: targetLang.promptLabel,
              batchStartSec: startSec,
              batchEndSec: endSec,
              signal: controller.signal,
            });

            if (epochRef.current !== captureEpoch) return;

            setErrorMessage(null);
            setRateLimitWaitSec(0);
            cooldownUntilRef.current = 0;

            if (result.detectedSourceLanguage) {
              setDetectedSourceLanguage(result.detectedSourceLanguage);
            }

            if (result.segments.length > 0) {
              setSegments((prev) => {
                const updated = mergeTranslatedSegments(
                  prev,
                  result.segments,
                  startSec,
                  endSec,
                  nextSegmentId
                );

                let langMap = translationCacheRef.current.get(targetLang.key);
                if (!langMap) {
                  langMap = new Map();
                  translationCacheRef.current.set(targetLang.key, langMap);
                }
                for (const seg of updated) {
                  langMap.set(seg.id, seg.translatedText);
                }
                return updated;
              });
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") {
              return;
            }
            if (
              err instanceof GeminiClientError &&
              (err.status === 429 || err.code === "QUOTA_EXCEEDED")
            ) {
              const secMatch = err.retryAfter?.match(/(\d+)/);
              const waitSec = secMatch ? Math.max(10, Math.min(120, Number.parseInt(secMatch[1], 10))) : 45;
              cooldownUntilRef.current = Date.now() + waitSec * 1000;
              setRateLimitWaitSec(waitSec);
            }
            const msg = formatApiError(err, "Live batch translation failed.");
            setErrorMessage(msg);
          } finally {
            if (liveAbortRef.current === controller) {
              liveAbortRef.current = null;
            }
          }
        })
        .finally(() => {
          setInFlightLiveBatches((n) => Math.max(0, n - 1));
        });
    },
    [formatApiError, nextSegmentId]
  );

  // Live countdown ticker when hitting rate-limit cooldown so live capture auto-resumes smoothly
  useEffect(() => {
    if (rateLimitWaitSec <= 0) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((cooldownUntilRef.current - Date.now()) / 1000));
      setRateLimitWaitSec(remaining);
      if (remaining <= 0) {
        cooldownUntilRef.current = 0;
        setErrorMessage(null);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [rateLimitWaitSec]);

  const flushPcmBuffer = useCallback(
    (force = false) => {
      if (pcmTotalSamplesRef.current === 0) return;

      const sr = sampleRateRef.current || 48000;
      const bufferedSec = pcmTotalSamplesRef.current / sr;
      if (!force && bufferedSec < 1.2) {
        return;
      }

      if (Date.now() < cooldownUntilRef.current) {
        if (!force && bufferedSec < MAX_BUFFER_HOLD_SEC) {
          return;
        }
        // Discard unsendable buffer during active 429 cooldown so playback isn't stale
        resetCaptureAccumulator(batchStartSecRef.current + bufferedSec);
        return;
      }

      if (!force && Date.now() - lastLiveDispatchAtRef.current < MIN_LIVE_DISPATCH_INTERVAL_MS) {
        if (bufferedSec < MAX_BUFFER_HOLD_SEC) {
          return;
        }
      }

      const merged = new Float32Array(pcmTotalSamplesRef.current);
      let cursor = 0;
      for (const chunk of pcmChunksRef.current) {
        merged.set(chunk, cursor);
        cursor += chunk.length;
      }

      const startSec = batchStartSecRef.current;
      const endSec = startSec + bufferedSec;
      const hadSpeech = speechDetectedInBufferRef.current;

      // Reset accumulator seamlessly for next continuous batch
      pcmChunksRef.current = [];
      pcmTotalSamplesRef.current = 0;
      speechDetectedInBufferRef.current = false;
      silenceTailSecRef.current = 0;
      batchStartSecRef.current = endSec;

      if (hadSpeech) {
        enqueueLiveBatchTranslation(merged, sr, startSec, endSec);
      }
    },
    [enqueueLiveBatchTranslation, resetCaptureAccumulator]
  );

  // Attach/detach <video> live audio capture tap cleanly
  const startLiveAudioCapture = useCallback(() => {
    const vid = videoRef.current;
    if (!vid || translationMode !== "live") return;
    if (sourceMode === "url" && corsIssue) return;

    tapDetachRef.current?.();
    tapDetachRef.current = null;

    try {
      batchStartSecRef.current = Math.max(0, vid.currentTime || 0);
      const tap = attachVideoAudioTap(vid, (samples, sr) => {
        if (isSeekingRef.current || vid.paused || vid.ended) return;

        sampleRateRef.current = sr;
        pcmChunksRef.current.push(samples);
        pcmTotalSamplesRef.current += samples.length;

        const chunkSec = samples.length / sr;
        const peak = computePeakAmplitude(samples);
        if (peak >= SILENCE_PEAK_THRESHOLD) {
          speechDetectedInBufferRef.current = true;
          silenceTailSecRef.current = 0;
        } else {
          silenceTailSecRef.current += chunkSec;
        }

        const totalSec = pcmTotalSamplesRef.current / sr;

        // If buffer stays silent for >4.5s without speech, discard trailing silence to keep anchor fresh
        if (!speechDetectedInBufferRef.current && totalSec >= 4.5) {
          resetCaptureAccumulator(vid.currentTime || batchStartSecRef.current + totalSec);
          return;
        }

        if (
          totalSec >= MAX_LIVE_BATCH_SEC ||
          (speechDetectedInBufferRef.current &&
            totalSec >= MIN_SILENCE_FLUSH_SEC &&
            silenceTailSecRef.current >= SILENCE_TAIL_TRIGGER_SEC) ||
          (speechDetectedInBufferRef.current && totalSec >= TARGET_LIVE_BATCH_SEC)
        ) {
          flushPcmBuffer(false);
        }
      });

      sampleRateRef.current = tap.sampleRate;
      tapDetachRef.current = tap.detach;
      setLiveStatus("listening");
    } catch {
      switchToHighAccuracyFallback();
      void runHighAccuracyAnalysis(true);
    }
  }, [
    corsIssue,
    flushPcmBuffer,
    resetCaptureAccumulator,
    runHighAccuracyAnalysis,
    sourceMode,
    switchToHighAccuracyFallback,
    translationMode,
  ]);

  // Re-translate existing segments cleanly whenever target language changes (or when manually refreshed)
  const retranslateAllSegments = useCallback(
    async (
      nextTarget: { key: string; promptLabel: string },
      forceRefresh = false
    ) => {
      const currentSegs = segmentsRef.current;
      if (currentSegs.length === 0) return;

      // Cancel stale requests & re-anchor live capture
      retranslateAbortRef.current?.abort();
      invalidateLiveEpoch();

      // Check cache first so toggling languages back and forth is zero-latency!
      const cached = !forceRefresh
        ? translationCacheRef.current.get(nextTarget.key)
        : undefined;
      if (cached && currentSegs.every((s) => cached.has(s.id))) {
        setSegments(
          currentSegs.map((s) => ({
            ...s,
            translatedText: cached.get(s.id) ?? s.translatedText,
          }))
        );
        return;
      }

      const controller = new AbortController();
      retranslateAbortRef.current = controller;
      setIsRetranslating(true);
      const prevStatus = liveStatus;
      setLiveStatus("translating");
      setErrorMessage(null);

      try {
        const result = await retranslateVideoSegmentsClient({
          segments: currentSegs.map((s) => ({
            id: s.id,
            originalText: s.originalText,
          })),
          targetLanguageLabel: nextTarget.promptLabel,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (result.detectedSourceLanguage) {
          setDetectedSourceLanguage(result.detectedSourceLanguage);
        }

        const transMap = new Map<string, string>();
        for (const row of result.translations) {
          transMap.set(row.id, row.translatedText);
        }

        translationCacheRef.current.set(nextTarget.key, transMap);
        setSegments((prev) =>
          prev.map((seg) => ({
            ...seg,
            translatedText: transMap.get(seg.id) || seg.translatedText,
          }))
        );

        const vid = videoRef.current;
        if (vid && !vid.paused && !vid.ended && translationMode === "live") {
          startLiveAudioCapture();
        } else {
          setLiveStatus(
            prevStatus === "analyzing" || prevStatus === "fallback" ? "ready" : prevStatus
          );
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setErrorMessage(formatApiError(err, "Failed to update translation language."));
        setLiveStatus("error");
      } finally {
        if (retranslateAbortRef.current === controller) {
          retranslateAbortRef.current = null;
        }
        setIsRetranslating(false);
      }
    },
    [
      formatApiError,
      invalidateLiveEpoch,
      liveStatus,
      startLiveAudioCapture,
      translationMode,
    ]
  );

  // Sync preset language selection change
  const handleSelectLanguage = (newId: string) => {
    setSelectedLangId(newId);
    setErrorMessage(null);

    if (newId === OTHER_LANGUAGE_ID) {
      return;
    }

    const found = COMPREHENSIVE_TRANSLATION_LANGUAGES.find((l) => l.id === newId);
    if (found) {
      void retranslateAllSegments({
        key: `preset:${found.id}`,
        promptLabel: found.promptLabel,
      });
    }
  };

  // Debounced commit when typing in "Other Language" input
  useEffect(() => {
    if (selectedLangId !== OTHER_LANGUAGE_ID) return;
    const trimmed = customLanguageInput.trim();
    if (!trimmed) return;

    const timer = window.setTimeout(() => {
      if (trimmed !== committedCustomLang) {
        setCommittedCustomLang(trimmed);
        void retranslateAllSegments({
          key: `custom:${trimmed.toLowerCase()}`,
          promptLabel: trimmed,
        });
      }
    }, 650);

    return () => window.clearTimeout(timer);
  }, [committedCustomLang, customLanguageInput, retranslateAllSegments, selectedLangId]);

  const handleLoadLocalVideo = (file: File) => {
    tapDetachRef.current?.();
    tapDetachRef.current = null;
    invalidateLiveEpoch(0);
    accurateAbortRef.current?.abort();
    retranslateAbortRef.current?.abort();
    exportAbortRef.current?.abort();

    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
    }

    const objUrl = URL.createObjectURL(file);
    translationCacheRef.current.clear();
    loopAnchorSegRef.current = null;
    setEditingSegmentId(null);
    setEditingDraftText("");
    setIsExportingVideo(false);
    setExportProgress(null);
    setExportSuccessNotice(null);
    setSourceMode("local");
    setVideoFile(file);
    setVideoObjectUrl(objUrl);
    setActiveRemoteUrl("");
    setCorsIssue(null);
    setFallbackNotice(null);
    setErrorMessage(null);
    setSegments([]);
    setDetectedSourceLanguage("");
    setCurrentTimeSec(0);
    setVideoDurationSec(0);
    setVideoResolution(null);
    setLiveStatus("idle");
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleLoadLocalVideo(file);
    }
    e.target.value = "";
  };

  const handleDropZoneDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleLoadLocalVideo(file);
    }
  };

  const handleLoadRemoteUrl = async () => {
    const trimmed = remoteUrlDraft.trim();
    if (!trimmed) return;

    urlProbeAbortRef.current?.abort();
    const controller = new AbortController();
    urlProbeAbortRef.current = controller;

    tapDetachRef.current?.();
    tapDetachRef.current = null;
    invalidateLiveEpoch(0);
    setIsProbingUrl(true);
    setCorsIssue(null);
    setFallbackNotice(null);
    setErrorMessage(null);

    try {
      const probe = await probeRemoteVideoCors(trimmed, controller.signal);
      if (!probe.ok) {
        setActiveRemoteUrl("");
        setSegments([]);
        setDetectedSourceLanguage("");
        setCorsIssue(probe.reason === "youtube_host" ? "youtube_host" : "cors_blocked");
        setLiveStatus("error");
        return;
      }

      translationCacheRef.current.clear();
      setVideoFile(null);
      if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
        setVideoObjectUrl(null);
      }
      setActiveRemoteUrl(trimmed);
      setSegments([]);
      setDetectedSourceLanguage("");
      setCurrentTimeSec(0);
      setVideoDurationSec(0);
      setVideoResolution(null);
      setLiveStatus("idle");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setCorsIssue("cors_blocked");
      setLiveStatus("error");
    } finally {
      setIsProbingUrl(false);
    }
  };

  const handleModeChange = (nextMode: TranslationMode) => {
    if (nextMode === translationMode) return;
    setTranslationMode(nextMode);
    setErrorMessage(null);

    if (nextMode === "high_accuracy") {
      tapDetachRef.current?.();
      tapDetachRef.current = null;
      invalidateLiveEpoch();
      setLiveStatus(segments.length > 0 ? "ready" : "idle");
    } else {
      setFallbackNotice(null);
      const vid = videoRef.current;
      if (vid && !vid.paused && !vid.ended) {
        startLiveAudioCapture();
      } else {
        setLiveStatus(segments.length > 0 ? "paused" : "idle");
      }
    }
  };

  const handleClearSegments = () => {
    invalidateLiveEpoch();
    translationCacheRef.current.clear();
    loopAnchorSegRef.current = null;
    setEditingSegmentId(null);
    setEditingDraftText("");
    setExportSuccessNotice(null);
    setSegments([]);
    setDetectedSourceLanguage("");
    setErrorMessage(null);
    const vid = videoRef.current;
    if (vid && !vid.paused && translationMode === "live") {
      setLiveStatus("listening");
    } else {
      setLiveStatus("idle");
    }
  };

  const handleJumpToSegment = (seg: VideoTranslatedSegment) => {
    const vid = videoRef.current;
    if (!vid) return;
    loopAnchorSegRef.current = loopSentence ? seg : null;
    invalidateLiveEpoch(seg.startSec);
    vid.currentTime = seg.startSec;
    setCurrentTimeSec(seg.startSec);
    vid.play().catch(() => undefined);
  };

  const handleToggleLoopSentence = () => {
    setLoopSentence((prev) => {
      const next = !prev;
      if (next) {
        loopAnchorSegRef.current = activeSegment || segments[0] || null;
      } else {
        loopAnchorSegRef.current = null;
      }
      return next;
    });
  };

  const handleStartEditSegment = (seg: VideoTranslatedSegment) => {
    setEditingSegmentId(seg.id);
    const cleaned = sanitizeCaptionForTargetLanguage(
      seg.translatedText,
      activeTargetInfo.usesArabicScript
    );
    setEditingDraftText(
      activeTargetInfo.usesArabicScript
        ? cleaned || seg.translatedText
        : cleaned
    );
    setEditingStartSec(seg.startSec);
    setEditingEndSec(seg.endSec);
  };

  const handleSaveEditSegment = (segId: string) => {
    const rawTrimmed = editingDraftText.trim();
    const cleaned =
      sanitizeCaptionForTargetLanguage(rawTrimmed, activeTargetInfo.usesArabicScript) ||
      rawTrimmed;
    if (!cleaned) {
      setEditingSegmentId(null);
      return;
    }
    const safeStart = Number(Math.max(0, editingStartSec).toFixed(2));
    const safeEnd = Number(Math.max(safeStart + 0.4, editingEndSec).toFixed(2));
    setSegments((prev) =>
      prev
        .map((s) =>
          s.id === segId
            ? { ...s, startSec: safeStart, endSec: safeEnd, translatedText: cleaned }
            : s
        )
        .sort((a, b) => a.startSec - b.startSec)
    );
    const langMap = translationCacheRef.current.get(activeTargetInfo.key);
    if (langMap) {
      langMap.set(segId, cleaned);
    }
    setEditingSegmentId(null);
    setEditingDraftText("");
  };

  const handleDeleteSegment = (segId: string) => {
    setSegments((prev) => prev.filter((s) => s.id !== segId));
    const langMap = translationCacheRef.current.get(activeTargetInfo.key);
    if (langMap) {
      langMap.delete(segId);
    }
    if (editingSegmentId === segId) {
      setEditingSegmentId(null);
      setEditingDraftText("");
    }
    if (loopAnchorSegRef.current?.id === segId) {
      loopAnchorSegRef.current = null;
    }
  };

  const handleExportVideoWithCaptions = async () => {
    if (!activeVideoSrc || isExportingVideo) return;
    if (sourceMode === "url" && corsIssue) return;

    if (segments.length === 0) {
      setErrorMessage(t.videoLiveExportNeedsSegments);
      return;
    }

    // Pause live preview playback cleanly so audio doesn't double during capture
    videoRef.current?.pause();
    exportAbortRef.current?.abort();
    const controller = new AbortController();
    exportAbortRef.current = controller;

    setErrorMessage(null);
    setExportSuccessNotice(null);
    setIsExportingVideo(true);
    setExportProgress({ percent: 1, currentSec: 0, durationSec: videoDurationSec });

    try {
      const result = await exportVideoWithBurnedCaptions({
        videoSrc: activeVideoSrc,
        isRemoteUrl: sourceMode === "url",
        sourceBlob: videoFile ?? undefined,
        sourceFileSizeBytes: videoFile?.size,
        fileNameBase: videoFile?.name,
        segments,
        targetLanguageLabel: activeTargetInfo.promptLabel,
        detectedSourceLanguage,
        overlayPosition,
        captionFontSize,
        captionStyle,
        wordFollow,
        showOriginalText,
        allowArabicScript: activeTargetInfo.usesArabicScript,
        syncOffsetSec,
        signal: controller.signal,
        onProgress: setExportProgress,
      });

      if (controller.signal.aborted) return;

      const url = URL.createObjectURL(result.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = result.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 15000);

      setExportSuccessNotice(
        `${t.videoLiveExportReadyNotice} (${result.width}×${result.height} · ${result.extension.toUpperCase()})`
      );
      window.setTimeout(() => setExportSuccessNotice(null), 5000);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      const errName = err instanceof Error ? err.name : "";
      const errMsg = err instanceof Error ? err.message : "";
      if (
        sourceMode === "url" &&
        (errName === "SecurityError" || /tainted|cross-origin|cors/i.test(errMsg))
      ) {
        setCorsIssue("cors_blocked");
      } else {
        setErrorMessage(t.videoLiveExportUnsupportedErr);
      }
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
      }
      setIsExportingVideo(false);
      setExportProgress(null);
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    setIsExportingVideo(false);
    setExportProgress(null);
  };

  const handleCopyAllTranslations = async () => {
    if (segments.length === 0) return;
    const text = segments
      .map((s) => {
        const cleanTrans = sanitizeCaptionForTargetLanguage(
          s.translatedText,
          activeTargetInfo.usesArabicScript
        );
        const lineText = activeTargetInfo.usesArabicScript
          ? cleanTrans || s.translatedText
          : cleanTrans;
        if (!lineText) return "";
        return `[${formatVideoClock(s.startSec)}] ${lineText}`;
      })
      .filter(Boolean)
      .join("\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTranscript(true);
      setTimeout(() => setCopiedTranscript(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadTranscriptTxt = () => {
    if (segments.length === 0) return;
    const text = segments
      .map((s) => {
        const cleanTrans = sanitizeCaptionForTargetLanguage(
          s.translatedText,
          activeTargetInfo.usesArabicScript
        );
        const lineText = activeTargetInfo.usesArabicScript
          ? cleanTrans || s.translatedText
          : cleanTrans;
        if (!lineText) return "";
        return `[${formatVideoClock(s.startSec)} - ${formatVideoClock(s.endSec)}] ${lineText}`;
      })
      .filter(Boolean)
      .join("\n");
    if (!text) return;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const baseName =
      (videoFile?.name || "video-translation").replace(/\.[^.]+$/, "") || "video-translation";
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}-${activeTargetInfo.promptLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const handleDownloadTranscriptSrt = () => {
    if (segments.length === 0) return;
    const formatSrtTs = (sec: number) => {
      const safe = Math.max(0, sec);
      const hrs = Math.floor(safe / 3600);
      const mins = Math.floor((safe % 3600) / 60);
      const s = Math.floor(safe % 60);
      const ms = Math.round((safe - Math.floor(safe)) * 1000) % 1000;
      return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(
        s
      ).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
    };

    const cues = segments
      .map((seg) => {
        const cleanTrans = sanitizeCaptionForTargetLanguage(
          seg.translatedText,
          activeTargetInfo.usesArabicScript
        );
        const mainText = activeTargetInfo.usesArabicScript
          ? cleanTrans || seg.translatedText
          : cleanTrans;
        if (!mainText) return null;
        const start = Math.max(0, seg.startSec + syncOffsetSec);
        const end = Math.max(start + 0.5, seg.endSec + syncOffsetSec);
        const includeOrig =
          showOriginalText &&
          Boolean(seg.originalText) &&
          seg.originalText.trim() !== mainText.trim();
        const body = includeOrig ? `${mainText}\n${seg.originalText}` : mainText;
        return { start, end, body };
      })
      .filter((c): c is { start: number; end: number; body: string } => c !== null);

    if (cues.length === 0) return;

    const srt = cues
      .map(
        (cue, idx) =>
          `${idx + 1}\n${formatSrtTs(cue.start)} --> ${formatSrtTs(cue.end)}\n${cue.body}`
      )
      .join("\n\n");

    const blob = new Blob([srt], { type: "application/x-subrip;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const baseName =
      (videoFile?.name || "video-translation").replace(/\.[^.]+$/, "") || "video-translation";
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}-${activeTargetInfo.promptLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const handleSendTranslationToStudio = () => {
    if (segments.length === 0) return;
    const joined = segments
      .map((s) => {
        const clean = sanitizeCaptionForTargetLanguage(
          s.translatedText,
          activeTargetInfo.usesArabicScript
        );
        return activeTargetInfo.usesArabicScript
          ? clean || s.translatedText
          : clean;
      })
      .filter(Boolean)
      .join("\n");
    if (!joined) return;
    const targetStudioLang: LanguageId = activeTargetInfo.studioLangId ?? defaultTargetLanguage;
    onSendToVoiceStudio(targetStudioLang, joined);
  };

  // Video element lifecycle handlers
  const handleVideoPlay = () => {
    setErrorMessage(null);
    if (translationMode === "live") {
      startLiveAudioCapture();
    } else {
      setLiveStatus(segments.length > 0 ? "ready" : "idle");
    }
  };

  const handleVideoPause = () => {
    if (videoRef.current?.ended) return;
    if (translationMode === "live") {
      flushPcmBuffer(true);
    }
    tapDetachRef.current?.();
    tapDetachRef.current = null;
    if (translationMode === "live") {
      setLiveStatus(segments.length > 0 ? "paused" : "idle");
    }
  };

  const handleVideoSeeking = () => {
    isSeekingRef.current = true;
    const tNow = videoRef.current?.currentTime ?? 0;
    setCurrentTimeSec(tNow);
    invalidateLiveEpoch(tNow);
  };

  const handleVideoSeeked = () => {
    isSeekingRef.current = false;
    const vid = videoRef.current;
    const tNow = vid?.currentTime ?? 0;
    setCurrentTimeSec(tNow);
    batchStartSecRef.current = tNow;
    if (vid && !vid.paused && !vid.ended && translationMode === "live") {
      startLiveAudioCapture();
    }
  };

  const handleVideoEnded = () => {
    if (translationMode === "live") {
      flushPcmBuffer(true);
    }
    tapDetachRef.current?.();
    tapDetachRef.current = null;
    setLiveStatus(segments.length > 0 ? "ready" : "idle");
  };

  const handleVideoError = () => {
    if (sourceMode === "url" && activeRemoteUrl) {
      setCorsIssue("cors_blocked");
      setLiveStatus("error");
    }
  };

  const statusText = useMemo(() => {
    switch (liveStatus) {
      case "listening":
        return t.videoLiveStatusListening;
      case "paused":
        return t.videoLiveStatusPaused;
      case "analyzing":
        return t.videoLiveStatusAnalyzing;
      case "translating":
        return t.videoLiveStatusTranslating;
      case "ready":
        return t.videoLiveStatusReady;
      case "fallback":
        return t.videoLiveStatusFallback;
      case "error":
        return t.videoLiveStatusError;
      default:
        return t.videoLiveStatusIdle;
    }
  }, [liveStatus, t]);

  const formatSegmentCaption = useCallback(
    (seg: VideoTranslatedSegment | null): string => {
      if (!seg) return "";
      const clean = sanitizeCaptionForTargetLanguage(
        seg.translatedText,
        activeTargetInfo.usesArabicScript
      );
      return activeTargetInfo.usesArabicScript
        ? clean || seg.translatedText
        : clean;
    },
    [activeTargetInfo.usesArabicScript]
  );

  const canShowOriginalForSegment = useCallback(
    (seg: VideoTranslatedSegment | null): boolean => {
      if (!showOriginalText || !seg || !seg.originalText) return false;
      const cleanTrans = formatSegmentCaption(seg);
      if (seg.originalText.trim() === cleanTrans.trim()) return false;
      return true;
    },
    [formatSegmentCaption, showOriginalText]
  );

  const activeDisplayedText = useMemo(
    () => formatSegmentCaption(activeSegment),
    [activeSegment, formatSegmentCaption]
  );

  const captionDirection = activeDisplayedText
    ? detectTextDirection(activeDisplayedText, activeTargetInfo.promptLabel)
    : activeTargetInfo.isRtl
    ? "rtl"
    : "ltr";

  const sourceDirection = activeSegment
    ? detectTextDirection(activeSegment.originalText, detectedSourceLanguage)
    : isRtlLanguageName(detectedSourceLanguage)
    ? "rtl"
    : "ltr";

  const captionFontSizeClass =
    captionFontSize === "sm"
      ? "text-sm sm:text-base"
      : captionFontSize === "md"
      ? "text-base sm:text-lg"
      : "text-lg sm:text-xl";

  const activeCaptionWords = useMemo(() => {
    if (!activeDisplayedText) return [];
    return activeDisplayedText.trim().split(/\s+/).filter(Boolean);
  }, [activeDisplayedText]);

  const handleSeekToTime = (targetSec: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const clamped = Math.max(0, videoDurationSec > 0 ? Math.min(videoDurationSec, targetSec) : targetSec);
    invalidateLiveEpoch(clamped);
    vid.currentTime = clamped;
    setCurrentTimeSec(clamped);
    vid.play().catch(() => undefined);
  };

  const handleStepSentence = (direction: -1 | 0 | 1) => {
    if (segments.length === 0) return;
    if (direction === 0 && activeSegment) {
      handleJumpToSegment(activeSegment);
      return;
    }
    if (direction === -1) {
      if (smartTracking.previousSegment) {
        handleJumpToSegment(smartTracking.previousSegment);
      } else if (activeSegment) {
        handleJumpToSegment(activeSegment);
      } else {
        handleJumpToSegment(segments[0]);
      }
      return;
    }
    if (direction === 1) {
      if (smartTracking.nextSegment) {
        handleJumpToSegment(smartTracking.nextSegment);
      } else if (segments.length > 0) {
        handleJumpToSegment(segments[segments.length - 1]);
      }
    }
  };

  return (
    <section
      id="video-live-translate"
      className="max-w-[1200px] mx-auto px-6 py-10 border-t border-slate-200 dark:border-zinc-800"
    >
      {/* Header & Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-emerald-400 mb-1.5">
            <Radio className="w-4 h-4" />
            <span>{t.navVideoTranslate}</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
            {t.videoLiveTitle}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
            {t.videoLiveSubtitle}
          </p>
        </div>

        {/* Clear 2-mode switcher: Live During Playback vs High Accuracy */}
        <div className="flex flex-col items-start lg:items-end gap-1.5 shrink-0">
          <span className="text-xs font-semibold text-slate-600 dark:text-zinc-400">
            {t.videoLiveModeLabel}
          </span>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/80 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg">
            <button
              type="button"
              onClick={() => handleModeChange("live")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                translationMode === "live"
                  ? "bg-white dark:bg-zinc-800 text-teal-800 dark:text-emerald-300 shadow-xs"
                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>{t.videoLiveModeLive}</span>
            </button>
            <button
              type="button"
              onClick={() => handleModeChange("high_accuracy")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                translationMode === "high_accuracy"
                  ? "bg-white dark:bg-zinc-800 text-teal-800 dark:text-emerald-300 shadow-xs"
                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t.videoLiveModeAccurate}</span>
            </button>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            {translationMode === "live"
              ? t.videoLiveModeLiveHint
              : t.videoLiveModeAccurateHint}
          </span>
        </div>
      </div>

      {/* Controls Bar: Source Mode, Comprehensive Languages + Custom Other Input, Actions */}
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-5 mb-6 flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          {/* Source Selector & URL Bar */}
          <div className="flex-1 min-w-0 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSourceMode("local");
                  setCorsIssue(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceMode === "local"
                    ? "bg-teal-50 dark:bg-emerald-950/60 text-teal-800 dark:text-emerald-300 border-teal-200 dark:border-emerald-800"
                    : "bg-slate-50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800"
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{t.videoLiveSourceLocalBtn}</span>
              </button>

              <button
                type="button"
                onClick={() => setSourceMode("url")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceMode === "url"
                    ? "bg-teal-50 dark:bg-emerald-950/60 text-teal-800 dark:text-emerald-300 border-teal-200 dark:border-emerald-800"
                    : "bg-slate-50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800"
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>{t.videoLiveSourceUrlBtn}</span>
              </button>

              {activeVideoSrc && (
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-300 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>{t.videoLiveChangeVideoBtn}</span>
                </button>
              )}
            </div>

            {sourceMode === "url" && (
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={remoteUrlDraft}
                  onChange={(e) => setRemoteUrlDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleLoadRemoteUrl();
                    }
                  }}
                  placeholder={t.videoLiveUrlPlaceholder}
                  className="flex-1 px-3.5 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/30 dark:focus:ring-emerald-500/30 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  onClick={() => void handleLoadRemoteUrl()}
                  disabled={isProbingUrl || !remoteUrlDraft.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isProbingUrl && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isProbingUrl ? t.videoLiveLoadingUrlBtn : t.videoLiveLoadUrlBtn}</span>
                </button>
              </div>
            )}
          </div>

          {/* Target Language Dropdown + Custom Language Field */}
          <div className="w-full lg:w-[440px] flex flex-col gap-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="video-live-target-lang"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-200"
              >
                <Globe className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400" />
                <span>{t.videoLiveTargetLangLabel}</span>
              </label>

              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                {detectedSourceLanguage
                  ? `${t.videoLiveDetectedSource}: ${detectedSourceLanguage}`
                  : t.videoLiveAutoDetectNote}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                id="video-live-target-lang"
                value={selectedLangId}
                onChange={(e) => handleSelectLanguage(e.target.value)}
                className="flex-1 px-3 py-2 text-xs sm:text-sm font-medium bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/30 dark:focus:ring-emerald-500/30 text-slate-900 dark:text-zinc-100 cursor-pointer"
              >
                {COMPREHENSIVE_TRANSLATION_LANGUAGES.map((lang) => (
                  <option key={lang.id} value={lang.id}>
                    {lang.nativeName} · {uiLang === "ar" ? lang.arName : lang.enName}
                  </option>
                ))}
                <option value={OTHER_LANGUAGE_ID}>{t.videoLiveOtherLangOption}</option>
              </select>

              {translationMode === "high_accuracy" ? (
                <button
                  type="button"
                  onClick={() => void runHighAccuracyAnalysis(false)}
                  disabled={!activeVideoSrc || isAnalyzingAccurate || Boolean(corsIssue)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAnalyzingAccurate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isAnalyzingAccurate ? t.videoLiveAnalyzingBtn : t.videoLiveAnalyzeBtn}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    invalidateLiveEpoch(videoRef.current?.currentTime ?? 0);
                    const vid = videoRef.current;
                    if (vid && !vid.paused && !vid.ended) {
                      startLiveAudioCapture();
                    }
                  }}
                  disabled={!activeVideoSrc || Boolean(corsIssue)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 disabled:opacity-50 border border-slate-200 dark:border-zinc-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t.videoLiveRestartLiveBtn}</span>
                </button>
              )}
            </div>

            {selectedLangId === OTHER_LANGUAGE_ID && (
              <input
                type="text"
                dir={isRtlLanguageName(customLanguageInput) ? "rtl" : "auto"}
                value={customLanguageInput}
                onChange={(e) => setCustomLanguageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const trimmed = customLanguageInput.trim();
                    if (trimmed) {
                      setCommittedCustomLang(trimmed);
                      void retranslateAllSegments({
                        key: `custom:${trimmed.toLowerCase()}`,
                        promptLabel: trimmed,
                      });
                    }
                  }
                }}
                placeholder={t.videoLiveCustomLangPlaceholder}
                className="w-full px-3.5 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-zinc-950 border border-teal-500/40 dark:border-emerald-500/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/30 dark:focus:ring-emerald-500/30 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500"
              />
            )}
          </div>
        </div>

        {/* Status Readout & Progress */}
        <div className="pt-3 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-zinc-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              {(isAnalyzingAccurate || isRetranslating || inFlightLiveBatches > 0) && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 dark:text-emerald-400" />
              )}
              <span>{statusText}</span>
            </span>

            {videoFile && (
              <span className="text-slate-500 dark:text-zinc-400 truncate max-w-[260px]">
                {videoFile.name}
              </span>
            )}

            {videoDurationSec > 0 && (
              <span className="tabular-nums text-slate-500 dark:text-zinc-400">
                {formatVideoClock(currentTimeSec)} / {formatVideoClock(videoDurationSec)}
              </span>
            )}

            {videoResolution && (
              <span className="tabular-nums text-slate-500 dark:text-zinc-400">
                {videoResolution.width}×{videoResolution.height} · {t.videoLiveOriginalQualityBadge}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCaptionBar((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showCaptionBar ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showCaptionBar ? t.videoLiveToggleBarHide : t.videoLiveToggleBarShow}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowOriginalText((prev) => !prev)}
              aria-pressed={showOriginalText}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showOriginalText
                  ? "bg-teal-50 dark:bg-emerald-950/50 text-teal-800 dark:text-emerald-300 border-teal-200 dark:border-emerald-800"
                  : "bg-slate-50 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400 border-slate-200 dark:border-zinc-800"
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{t.videoLiveShowOriginalLabel}</span>
            </button>

            {activeVideoSrc && !corsIssue && (
              <button
                type="button"
                onClick={() => void handleExportVideoWithCaptions()}
                disabled={isExportingVideo || segments.length === 0}
                title={segments.length === 0 ? t.videoLiveExportNeedsSegments : t.videoLiveDownloadVideoBtn}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isExportingVideo ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {isExportingVideo ? t.videoLiveExportingBtn : t.videoLiveDownloadVideoBtn}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* High-accuracy determinate progress bar */}
        {analyzeProgress && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-zinc-300">
              <span>{analyzeProgress.stage}</span>
              <span className="tabular-nums font-medium">
                {Math.round((analyzeProgress.current / Math.max(1, analyzeProgress.total)) * 100)}%
              </span>
            </div>
            <div className="h-1.5 w-full bg-slate-100 dark:bg-zinc-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-teal-700 dark:bg-emerald-500 transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((analyzeProgress.current / Math.max(1, analyzeProgress.total)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Export video with burned-in captions progress bar */}
        {exportProgress && (
          <div className="p-3 bg-teal-50/70 dark:bg-emerald-950/35 border border-teal-200 dark:border-emerald-800/70 rounded-lg flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-teal-900 dark:text-emerald-200">
              <span className="inline-flex items-center gap-2 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 dark:text-emerald-400" />
                <span>
                  {t.videoLiveExportProgressHint}
                  {videoResolution ? ` (${videoResolution.width}×${videoResolution.height})` : ""}
                </span>
              </span>
              <div className="flex items-center gap-3">
                <span className="tabular-nums font-semibold">
                  {exportProgress.durationSec > 0
                    ? `${formatVideoClock(exportProgress.currentSec)} / ${formatVideoClock(exportProgress.durationSec)} · `
                    : ""}
                  {exportProgress.percent}%
                </span>
                <button
                  type="button"
                  onClick={handleCancelExport}
                  className="px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:text-red-300 bg-white dark:bg-zinc-900 border border-red-200 dark:border-red-900 rounded hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                >
                  {t.videoLiveCancelExportBtn}
                </button>
              </div>
            </div>
            <div className="h-1.5 w-full bg-teal-100 dark:bg-emerald-950 rounded-full overflow-hidden">
              <div
                className="h-full bg-teal-700 dark:bg-emerald-400 transition-all duration-200"
                style={{ width: `${Math.min(100, exportProgress.percent)}%` }}
              />
            </div>
          </div>
        )}

        {exportSuccessNotice && (
          <div className="px-3.5 py-2.5 text-xs text-teal-800 dark:text-emerald-300 bg-teal-50 dark:bg-emerald-950/40 border border-teal-200 dark:border-emerald-800/70 rounded-lg flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{exportSuccessNotice}</span>
          </div>
        )}

        {/* Fallback notice banner */}
        {fallbackNotice && (
          <div className="px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg">
            {fallbackNotice}
          </div>
        )}

        {/* CORS / Streaming Host Alert */}
        {corsIssue && (
          <div className="p-4 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-amber-900 dark:text-amber-200">
                  {t.videoLiveCorsAlertTitle}
                </h3>
                <p className="mt-1 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  {corsIssue === "youtube_host"
                    ? t.videoLiveCorsYouTubeBody
                    : t.videoLiveCorsBlockedBody}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setSourceMode("local");
                videoInputRef.current?.click();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.videoLiveUploadLocalCta}</span>
            </button>
          </div>
        )}

        {rateLimitWaitSec > 0 ? (
          <div className="px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg flex flex-wrap items-center justify-between gap-2">
            <span className="tabular-nums">
              {uiLang === "ar"
                ? `تم بلوغ حد سرعة الطلبات مؤقتاً — ستُستأنف الترجمة تلقائياً بعد ${rateLimitWaitSec} ثانية.`
                : `Temporary rate limit reached — live translation will auto-resume in ${rateLimitWaitSec}s.`}
            </span>
          </div>
        ) : (
          errorMessage && (
            <div className="px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg">
              {errorMessage}
            </div>
          )
        )}
      </div>

      {/* Hidden file input */}
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*,.mp4,.webm,.mov,.mkv,.m4v"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Main Synchronized 2-Column Workspace: Video + Docked Bar (Left) & Auto-Scrolling Side Transcript (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Video Player + Docked Translation Bar */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          {!activeVideoSrc ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDropZoneDrop}
              onClick={() => videoInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  videoInputRef.current?.click();
                }
              }}
              className={`min-h-[340px] flex-1 border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center text-center transition-colors cursor-pointer ${
                isDragOver
                  ? "border-teal-600 dark:border-emerald-400 bg-teal-50/70 dark:bg-emerald-950/40"
                  : "border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-teal-600/70 dark:hover:border-emerald-500/60"
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-teal-50 dark:bg-emerald-950/60 text-teal-700 dark:text-emerald-400 flex items-center justify-center mb-3">
                <Film className="w-6 h-6" />
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {isDragOver ? t.videoLiveDropActivePrompt : t.videoLiveDropPrompt}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                MP4 · WebM · MOV · MKV
              </p>
            </div>
          ) : (
            <div className="bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-xs flex flex-col">
              <div
                ref={playerStageRef}
                style={playerStageStyle}
                className={`relative bg-black flex items-center justify-center group ${
                  isStageFullscreen ? "w-screen h-screen" : "w-full"
                }`}
              >
                <video
                  key={activeVideoSrc}
                  ref={videoRef}
                  src={activeVideoSrc}
                  crossOrigin={sourceMode === "url" ? "anonymous" : undefined}
                  controls
                  playsInline
                  onLoadedMetadata={(e) => {
                    e.currentTarget.playbackRate = playbackRate;
                    setVideoDurationSec(e.currentTarget.duration || 0);
                    const vw = e.currentTarget.videoWidth || 0;
                    const vh = e.currentTarget.videoHeight || 0;
                    if (vw > 0 && vh > 0) {
                      setVideoResolution({ width: vw, height: vh });
                    }
                  }}
                  onTimeUpdate={(e) => {
                    if (!e.currentTarget.paused && !e.currentTarget.ended) return;
                    const now = e.currentTarget.currentTime || 0;
                    lastUiTimeUpdateRef.current = now;
                    setCurrentTimeSec(now);
                  }}
                  onPlay={handleVideoPlay}
                  onPause={handleVideoPause}
                  onSeeking={handleVideoSeeking}
                  onSeeked={handleVideoSeeked}
                  onEnded={handleVideoEnded}
                  onError={handleVideoError}
                  className="w-full h-full object-contain"
                />

                {/* Fullscreen with Synced Captions Button */}
                <button
                  type="button"
                  onClick={() => void toggleStageFullscreen()}
                  title={
                    isStageFullscreen
                      ? t.videoLiveExitFullscreenBtn
                      : t.videoLiveFullscreenBtn
                  }
                  aria-label={
                    isStageFullscreen
                      ? t.videoLiveExitFullscreenBtn
                      : t.videoLiveFullscreenBtn
                  }
                  className="absolute top-3 end-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-black/70 hover:bg-black/90 border border-white/15 rounded-lg opacity-85 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  {isStageFullscreen ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {isStageFullscreen
                      ? t.videoLiveExitFullscreenBtn
                      : t.videoLiveFullscreenBtn}
                  </span>
                </button>

                {/* Live Translated Text Overlay Directly ON the Video Frame */}
                {showCaptionBar &&
                  (captionDisplayMode === "on_video" || captionDisplayMode === "both") &&
                  activeSegment &&
                  activeDisplayedText && (
                    <div
                      dir={captionDirection}
                      className={`pointer-events-none will-change-transform absolute inset-x-3 sm:inset-x-6 z-10 flex justify-center ${
                        overlayPosition === "top"
                          ? "top-12"
                          : isStageFullscreen
                          ? "bottom-20"
                          : "bottom-12 sm:bottom-14"
                      }`}
                    >
                      <div
                        className={`relative max-w-[94%] sm:max-w-[85%] text-center overflow-hidden ${
                          captionStyle === "outline"
                            ? "bg-transparent px-3 py-1"
                            : captionStyle === "cinema"
                            ? "bg-zinc-950/92 border border-emerald-400/25 rounded-full px-6 py-2.5 shadow-lg"
                            : "bg-black/82 border border-white/10 rounded-lg px-4 py-2.5 shadow-lg"
                        }`}
                      >
                        <p
                          className={`${
                            isStageFullscreen
                              ? "text-xl sm:text-3xl"
                              : captionFontSize === "sm"
                              ? "text-sm sm:text-base"
                              : captionFontSize === "md"
                              ? "text-base sm:text-lg"
                              : "text-base sm:text-xl"
                          } font-bold leading-snug transition-opacity ${
                            captionStyle === "outline"
                              ? "[text-shadow:_0_2px_8px_rgba(0,0,0,0.95),_0_0_3px_rgba(0,0,0,1)]"
                              : "drop-shadow-xs"
                          } ${smartTracking.isBridgedHold ? "opacity-85" : "opacity-100"}`}
                        >
                          {wordFollow &&
                          !smartTracking.isBridgedHold &&
                          activeCaptionWords.length > 1 ? (
                            activeCaptionWords.map((word, idx) => {
                              const isSpokenOrCurrent =
                                idx < smartTracking.highlightedWordCount;
                              const isCurrentWord =
                                idx === smartTracking.highlightedWordCount - 1;
                              return (
                                <span key={`${activeSegment.id}-ov-${idx}`}>
                                  <span
                                    className={`transition-colors duration-150 ${
                                      isCurrentWord
                                        ? "text-emerald-300"
                                        : isSpokenOrCurrent
                                        ? "text-white"
                                        : "text-zinc-300/80"
                                    }`}
                                  >
                                    {word}
                                  </span>
                                  {idx < activeCaptionWords.length - 1 ? " " : ""}
                                </span>
                              );
                            })
                          ) : (
                            <span className="text-white">{activeDisplayedText}</span>
                          )}
                        </p>

                        {canShowOriginalForSegment(activeSegment) && (
                            <p
                              dir={sourceDirection}
                              className={`mt-1 text-xs sm:text-sm text-zinc-300/90 leading-snug ${
                                captionStyle === "outline"
                                  ? "[text-shadow:_0_1px_6px_rgba(0,0,0,0.95)]"
                                  : ""
                              }`}
                            >
                              {activeSegment.originalText}
                            </p>
                          )}

                        {/* Subtle live word-progress track along bottom edge of overlay */}
                        {captionStyle !== "outline" && (
                          <div className="absolute bottom-0 inset-x-0 h-0.5 bg-white/10 overflow-hidden">
                            <div
                              className="h-full w-full bg-emerald-400 transition-transform duration-150 will-change-transform"
                              style={{
                                transform: `scaleX(${Math.max(0, Math.min(1, smartTracking.progressPct / 100))})`,
                                transformOrigin: captionDirection === "rtl" ? "right center" : "left center",
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
              </div>

              {/* Interactive Smart Speech Timeline directly beneath the Video Player */}
              {videoDurationSec > 0 && segments.length > 0 && (
                <div className="px-4 py-2 bg-zinc-900 border-t border-zinc-800/90 flex items-center gap-3">
                  <span className="text-[10px] font-medium text-zinc-400 whitespace-nowrap shrink-0">
                    {t.videoLiveTimelineLabel}
                  </span>
                  <div
                    dir="ltr"
                    role="slider"
                    aria-label={t.videoLiveTimelineLabel}
                    aria-valuemin={0}
                    aria-valuemax={Math.round(videoDurationSec)}
                    aria-valuenow={Math.round(currentTimeSec)}
                    tabIndex={0}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                      handleSeekToTime(ratio * videoDurationSec);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight") {
                        e.preventDefault();
                        handleSeekToTime(currentTimeSec + 5);
                      } else if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        handleSeekToTime(currentTimeSec - 5);
                      }
                    }}
                    className="relative flex-1 h-2.5 bg-zinc-800 rounded-full overflow-hidden cursor-pointer group"
                  >
                    {segments.map((seg) => {
                      const leftPct = Math.max(0, Math.min(100, (seg.startSec / videoDurationSec) * 100));
                      const widthPct = Math.max(
                        1,
                        Math.min(100 - leftPct, ((seg.endSec - seg.startSec) / videoDurationSec) * 100)
                      );
                      const isCur = activeSegment?.id === seg.id;
                      return (
                        <span
                          key={seg.id}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          className={`absolute top-0 bottom-0 transition-colors ${
                            isCur
                              ? "bg-emerald-400"
                              : "bg-emerald-700/65 group-hover:bg-emerald-500/80"
                          }`}
                        />
                      );
                    })}
                    <span
                      style={{
                        left: `${Math.max(0, Math.min(100, (currentTimeSec / videoDurationSec) * 100))}%`,
                      }}
                      className="absolute top-0 bottom-0 w-0.5 bg-white shadow-xs pointer-events-none"
                    />
                  </div>
                  <span className="text-[10px] tabular-nums text-zinc-400 whitespace-nowrap shrink-0">
                    {formatVideoClock(currentTimeSec)} / {formatVideoClock(videoDurationSec)}
                  </span>
                </div>
              )}

              {/* Smart Controls + Optional Docked Translation Box Below the Video */}
              {showCaptionBar && (
                <div className="bg-zinc-950 border-t border-zinc-800 flex flex-col">
                  {/* Live Progress Hairline inside the Active Sentence */}
                  <div className="h-1 w-full bg-zinc-900 overflow-hidden">
                    <div
                      className="h-full w-full bg-emerald-500 transition-transform duration-150 will-change-transform"
                      style={{
                        transform: `scaleX(${Math.max(0, Math.min(1, (activeSegment ? smartTracking.progressPct : 0) / 100))})`,
                        transformOrigin: captionDirection === "rtl" ? "right center" : "left center",
                      }}
                    />
                  </div>

                  {/* Smart Controls Bar directly below video */}
                  <div className="px-4 py-2 border-b border-zinc-900 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
                        <Captions className="w-3.5 h-3.5" />
                        <span>{activeTargetInfo.captionLabel}</span>
                      </span>
                      {activeSegment && (
                        <span className="tabular-nums text-zinc-400">
                          {formatVideoClock(activeSegment.startSec)} – {formatVideoClock(activeSegment.endSec)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Display Mode Switcher: On Video / Below Video / Both */}
                      <div className="inline-flex items-center bg-zinc-900 border border-zinc-800 rounded-md overflow-hidden">
                        {(
                          [
                            { id: "on_video", label: t.videoLiveDisplayOnVideo },
                            { id: "below_video", label: t.videoLiveDisplayBelow },
                            { id: "both", label: t.videoLiveDisplayBoth },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setCaptionDisplayMode(opt.id)}
                            className={`px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                              captionDisplayMode === opt.id
                                ? "bg-emerald-950/80 text-emerald-300"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      {/* Overlay Position + Visual Style when visible on video */}
                      {(captionDisplayMode === "on_video" || captionDisplayMode === "both") && (
                        <>
                          <div className="inline-flex items-center bg-zinc-900 border border-zinc-800 rounded-md overflow-hidden">
                            {(
                              [
                                { id: "bottom", label: t.videoLivePosBottom },
                                { id: "top", label: t.videoLivePosTop },
                              ] as const
                            ).map((pos) => (
                              <button
                                key={pos.id}
                                type="button"
                                onClick={() => setOverlayPosition(pos.id)}
                                className={`px-2 py-1 text-[10px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                                  overlayPosition === pos.id
                                    ? "bg-zinc-800 text-emerald-300"
                                    : "text-zinc-400 hover:text-zinc-200"
                                }`}
                              >
                                {pos.label}
                              </button>
                            ))}
                          </div>

                          <div className="inline-flex items-center bg-zinc-900 border border-zinc-800 rounded-md overflow-hidden">
                            {(
                              [
                                { id: "box", label: t.videoLiveCaptionStyleBox },
                                { id: "cinema", label: t.videoLiveCaptionStyleCinema },
                                { id: "outline", label: t.videoLiveCaptionStyleOutline },
                              ] as const
                            ).map((st) => (
                              <button
                                key={st.id}
                                type="button"
                                onClick={() => setCaptionStyle(st.id)}
                                className={`px-2 py-1 text-[10px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                                  captionStyle === st.id
                                    ? "bg-zinc-800 text-emerald-300"
                                    : "text-zinc-400 hover:text-zinc-200"
                                }`}
                              >
                                {st.label}
                              </button>
                            ))}
                          </div>
                        </>
                      )}

                      {/* Sentence Stepping (Prev / Replay / Next) + Sentence Loop */}
                      {segments.length > 0 && (
                        <div className="inline-flex items-center bg-zinc-900 border border-zinc-800 rounded-md overflow-hidden">
                          <button
                            type="button"
                            onClick={() => handleStepSentence(-1)}
                            title={t.videoLivePrevBtn}
                            aria-label={t.videoLivePrevBtn}
                            className="px-1.5 py-1 hover:bg-zinc-800 text-zinc-300 transition-colors cursor-pointer"
                          >
                            {uiLang === "ar" ? (
                              <ChevronRight className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronLeft className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStepSentence(0)}
                            disabled={!activeSegment}
                            title={t.videoLiveReplayBtn}
                            aria-label={t.videoLiveReplayBtn}
                            className="px-1.5 py-1 hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 border-x border-zinc-800 transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStepSentence(1)}
                            title={t.videoLiveNextBtn}
                            aria-label={t.videoLiveNextBtn}
                            className="px-1.5 py-1 hover:bg-zinc-800 text-zinc-300 transition-colors cursor-pointer"
                          >
                            {uiLang === "ar" ? (
                              <ChevronLeft className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      )}

                      {segments.length > 0 && (
                        <button
                          type="button"
                          onClick={handleToggleLoopSentence}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            loopSentence
                              ? "bg-emerald-950/70 text-emerald-300 border-emerald-800"
                              : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200"
                          }`}
                        >
                          <Repeat className="w-3 h-3" />
                          <span>{t.videoLiveLoopSentenceBtn}</span>
                        </button>
                      )}

                      {/* Playback Speed Selector */}
                      <div className="inline-flex items-center bg-zinc-900 border border-zinc-800 rounded-md overflow-hidden">
                        {([0.75, 1, 1.25, 1.5] as const).map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => setPlaybackRate(rate)}
                            className={`px-1.5 py-1 text-[10px] tabular-nums font-semibold transition-colors cursor-pointer ${
                              playbackRate === rate
                                ? "bg-zinc-800 text-emerald-300"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {rate}x
                          </button>
                        ))}
                      </div>

                      {/* Word-by-Word Smart Follow Toggle */}
                      <button
                        type="button"
                        onClick={() => setWordFollow((prev) => !prev)}
                        className={`px-2 py-1 rounded-md border font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          wordFollow
                            ? "bg-emerald-950/70 text-emerald-300 border-emerald-800"
                            : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200"
                        }`}
                      >
                        {t.videoLiveWordFollowLabel}
                      </button>

                      {/* Sync Offset Micro-Nudge */}
                      <div className="inline-flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-md px-1.5 py-0.5">
                        <span className="text-[10px] text-zinc-500">{t.videoLiveSyncLabel}</span>
                        <button
                          type="button"
                          onClick={() => setSyncOffsetSec((s) => Number(Math.max(-5, s - 0.5).toFixed(1)))}
                          className="px-1 hover:text-white cursor-pointer"
                        >
                          -
                        </button>
                        <button
                          type="button"
                          onClick={() => setSyncOffsetSec(0)}
                          className="tabular-nums text-[10px] text-zinc-200 min-w-[34px] text-center cursor-pointer"
                        >
                          {syncOffsetSec > 0 ? `+${syncOffsetSec.toFixed(1)}s` : `${syncOffsetSec.toFixed(1)}s`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSyncOffsetSec((s) => Number(Math.min(5, s + 0.5).toFixed(1)))}
                          className="px-1 hover:text-white cursor-pointer"
                        >
                          +
                        </button>
                      </div>

                      {/* Text Size Toggle */}
                      <div className="inline-flex items-center bg-zinc-900 border border-zinc-800 rounded-md overflow-hidden">
                        {(["sm", "md", "lg"] as const).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setCaptionFontSize(sz)}
                            className={`px-2 py-1 text-[10px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                              captionFontSize === sz
                                ? "bg-zinc-800 text-emerald-300"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {sz === "sm"
                              ? t.videoLiveTextSizeSmall
                              : sz === "md"
                              ? t.videoLiveTextSizeMedium
                              : t.videoLiveTextSizeLarge}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Active Translation Box Below Video (Shown when Below Video / Both, OR subtle Next Cue / Waiting status when On Video only) */}
                  {captionDisplayMode === "on_video" ? (
                    <div
                      dir={captionDirection}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400"
                    >
                      {!activeSegment ? (
                        <span>
                          {activeTargetInfo.isArabic
                            ? liveStatus === "listening"
                              ? t.videoLiveCaptionSilent
                              : t.videoLiveCaptionWaiting
                            : `${activeTargetInfo.captionLabel} · …`}
                        </span>
                      ) : smartTracking.nextSegment ? (
                        <div className="flex items-baseline gap-2 min-w-0">
                          <span className="font-semibold text-emerald-400 shrink-0">
                            {activeTargetInfo.isArabic ? t.videoLiveNextCueLabel : "→"}
                          </span>
                          <span className="truncate text-zinc-300">
                            {formatSegmentCaption(smartTracking.nextSegment)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-zinc-400 truncate">
                          {activeDisplayedText}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div
                      dir={captionDirection}
                      className="px-5 py-4 min-h-[116px] flex flex-col justify-center gap-2"
                    >
                      {activeSegment && activeDisplayedText ? (
                        <>
                          <p
                            className={`${captionFontSizeClass} font-bold leading-relaxed transition-opacity ${
                              smartTracking.isBridgedHold ? "opacity-85" : "opacity-100"
                            }`}
                          >
                            {wordFollow && !smartTracking.isBridgedHold && activeCaptionWords.length > 1
                              ? activeCaptionWords.map((word, idx) => {
                                  const isSpokenOrCurrent = idx < smartTracking.highlightedWordCount;
                                  const isCurrentWord = idx === smartTracking.highlightedWordCount - 1;
                                  return (
                                    <span key={`${activeSegment.id}-w-${idx}`}>
                                      <span
                                        className={`transition-colors duration-150 ${
                                          isCurrentWord
                                            ? "text-emerald-300"
                                            : isSpokenOrCurrent
                                            ? "text-white"
                                            : "text-zinc-400"
                                        }`}
                                      >
                                        {word}
                                      </span>
                                      {idx < activeCaptionWords.length - 1 ? " " : ""}
                                    </span>
                                  );
                                })
                              : <span className="text-white">{activeDisplayedText}</span>}
                          </p>

                          {canShowOriginalForSegment(activeSegment) && (
                              <p
                                dir={sourceDirection}
                                className="text-xs sm:text-sm text-zinc-400 leading-relaxed"
                              >
                                {activeSegment.originalText}
                              </p>
                            )}

                          {smartTracking.nextSegment && (
                            <div className="pt-1.5 mt-0.5 border-t border-zinc-900 flex items-baseline gap-2 text-xs text-zinc-500">
                              <span className="font-semibold text-zinc-400 shrink-0">
                                {activeTargetInfo.isArabic ? t.videoLiveNextCueLabel : "→"}
                              </span>
                              <span className="truncate">
                                {formatSegmentCaption(smartTracking.nextSegment)}
                              </span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <p className="text-sm text-zinc-400">
                            {activeTargetInfo.isArabic
                              ? liveStatus === "listening"
                                ? t.videoLiveCaptionSilent
                                : t.videoLiveCaptionWaiting
                              : `${activeTargetInfo.captionLabel} · …`}
                          </p>
                          {smartTracking.nextSegment && (
                            <p className="text-xs text-zinc-500">
                              <span className="font-semibold text-zinc-400">
                                {activeTargetInfo.isArabic ? t.videoLiveNextCueLabel : "→"}{" "}
                              </span>
                              {formatSegmentCaption(smartTracking.nextSegment)}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Synchronized Auto-Scrolling Side Transcript Panel */}
        <div className="lg:col-span-5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl flex flex-col overflow-hidden min-h-[340px] max-h-[620px]">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  {t.videoLiveTranscriptTitle}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {t.videoLiveTranscriptHint}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                {activeSegment && (
                  <button
                    type="button"
                    onClick={() => scrollRowIntoTranscriptView(activeSegment.id)}
                    title={t.videoLiveJumpActiveBtn}
                    className="px-2 py-1 text-[11px] font-medium text-teal-800 dark:text-emerald-300 bg-teal-50 dark:bg-emerald-950/50 hover:bg-teal-100 dark:hover:bg-emerald-900/60 border border-teal-200 dark:border-emerald-800 rounded-md transition-colors cursor-pointer"
                  >
                    {t.videoLiveJumpActiveBtn}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setAutoFollow((prev) => !prev)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                    autoFollow
                      ? "bg-teal-50 dark:bg-emerald-950/60 text-teal-800 dark:text-emerald-300 border-teal-200 dark:border-emerald-800"
                      : "bg-slate-50 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400 border-slate-200 dark:border-zinc-800"
                  }`}
                >
                  {t.videoLiveAutoFollow}
                </button>

                {segments.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void retranslateAllSegments(
                          {
                            key: activeTargetInfo.key,
                            promptLabel: activeTargetInfo.promptLabel,
                          },
                          true
                        )
                      }
                      disabled={isRetranslating}
                      title={t.videoLiveRetranslateBtn}
                      aria-label={t.videoLiveRetranslateBtn}
                      className="p-1.5 text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRetranslating ? "animate-spin" : ""}`} />
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyAllTranslations}
                      title={t.videoLiveCopyBtn}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-md transition-colors cursor-pointer"
                    >
                      {copiedTranscript ? (
                        <Check className="w-3 h-3 text-teal-700 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedTranscript ? t.copied : t.videoLiveCopyBtn}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadTranscriptTxt}
                      title={t.videoLiveDownloadTxtBtn}
                      className="px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      TXT
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadTranscriptSrt}
                      title={t.videoLiveDownloadSrtBtn}
                      className="px-2 py-1 text-[11px] font-semibold text-teal-800 dark:text-emerald-300 bg-teal-50 dark:bg-emerald-950/60 hover:bg-teal-100 dark:hover:bg-emerald-900/60 border border-teal-200 dark:border-emerald-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      SRT
                    </button>

                    <button
                      type="button"
                      onClick={handleClearSegments}
                      title={t.videoLiveClearBtn}
                      className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {segments.length > 2 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={transcriptSearch}
                  onChange={(e) => setTranscriptSearch(e.target.value)}
                  placeholder={t.videoLiveSearchPlaceholder}
                  className="w-full ps-8 pe-8 py-1.5 text-xs bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/30 dark:focus:ring-emerald-500/30 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500"
                />
                {transcriptSearch && (
                  <button
                    type="button"
                    onClick={() => setTranscriptSearch("")}
                    aria-label={t.videoLiveClearSearchBtn}
                    title={t.videoLiveClearSearchBtn}
                    className="absolute end-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-200 rounded cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div
            ref={transcriptContainerRef}
            className="flex-1 overflow-y-auto p-3 flex flex-col gap-2"
          >
            {segments.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-10 text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                <Captions className="w-8 h-8 text-slate-300 dark:text-zinc-700 mb-2.5" />
                <p>{t.videoLiveTranscriptEmpty}</p>
              </div>
            ) : filteredTranscriptSegments.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-center px-6 py-10 text-xs text-slate-500 dark:text-zinc-400">
                {t.videoLiveNoSearchMatch}
              </div>
            ) : (
              filteredTranscriptSegments.map((seg) => {
                const isActive = activeSegment?.id === seg.id;
                const isEditing = editingSegmentId === seg.id;
                const rowText = formatSegmentCaption(seg);
                const rowDir = detectTextDirection(
                  rowText,
                  activeTargetInfo.promptLabel
                );
                const rowOrigDir = detectTextDirection(
                  seg.originalText,
                  detectedSourceLanguage
                );

                return (
                  <div
                    key={seg.id}
                    ref={(el) => {
                      segmentRowRefs.current[seg.id] = el;
                    }}
                    className={`group/row w-full p-3 rounded-lg border text-start transition-colors overflow-hidden ${
                      isActive
                        ? "bg-teal-50/90 dark:bg-emerald-950/55 border-teal-300 dark:border-emerald-700"
                        : "bg-slate-50/70 dark:bg-zinc-950/70 border-slate-200/80 dark:border-zinc-800/80 hover:bg-slate-100 dark:hover:bg-zinc-800/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <button
                        type="button"
                        onClick={() => handleJumpToSegment(seg)}
                        className={`text-[11px] font-semibold tabular-nums cursor-pointer ${
                          isActive
                            ? "text-teal-800 dark:text-emerald-300"
                            : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                        }`}
                      >
                        {formatVideoClock(seg.startSec)} – {formatVideoClock(seg.endSec)}
                      </button>

                      <div className="flex items-center gap-1.5">
                        {isActive && (
                          <span className="text-[10px] font-semibold tabular-nums text-teal-700 dark:text-emerald-400">
                            {smartTracking.progressPct}%
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStartEditSegment(seg)}
                          title={t.videoLiveEditSegmentBtn}
                          aria-label={t.videoLiveEditSegmentBtn}
                          className="p-1 text-slate-400 dark:text-zinc-500 hover:text-teal-700 dark:hover:text-emerald-400 rounded transition-colors opacity-80 group-hover/row:opacity-100 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSegment(seg.id)}
                          title={t.videoLiveDeleteSegmentBtn}
                          aria-label={t.videoLiveDeleteSegmentBtn}
                          className="p-1 text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors opacity-80 group-hover/row:opacity-100 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="flex flex-col gap-2 mt-1">
                        <textarea
                          rows={2}
                          dir={rowDir}
                          value={editingDraftText}
                          onChange={(e) => setEditingDraftText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              handleSaveEditSegment(seg.id);
                            } else if (e.key === "Escape") {
                              setEditingSegmentId(null);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-teal-500/50 dark:border-emerald-500/50 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-900 dark:text-zinc-100"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-zinc-300">
                            <span className="inline-flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">
                              <span>{t.videoLiveTimingStartLabel}</span>
                              <button
                                type="button"
                                onClick={() => setEditingStartSec((v) => Math.max(0, Number((v - 0.2).toFixed(2))))}
                                className="px-1 font-bold hover:text-teal-700 cursor-pointer"
                              >
                                -
                              </button>
                              <span className="tabular-nums font-medium">{editingStartSec.toFixed(1)}s</span>
                              <button
                                type="button"
                                onClick={() => setEditingStartSec((v) => Math.min(editingEndSec - 0.4, Number((v + 0.2).toFixed(2))))}
                                className="px-1 font-bold hover:text-teal-700 cursor-pointer"
                              >
                                +
                              </button>
                            </span>

                            <span className="inline-flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">
                              <span>{t.videoLiveTimingEndLabel}</span>
                              <button
                                type="button"
                                onClick={() => setEditingEndSec((v) => Math.max(editingStartSec + 0.4, Number((v - 0.2).toFixed(2))))}
                                className="px-1 font-bold hover:text-teal-700 cursor-pointer"
                              >
                                -
                              </button>
                              <span className="tabular-nums font-medium">{editingEndSec.toFixed(1)}s</span>
                              <button
                                type="button"
                                onClick={() => setEditingEndSec((v) => Number((v + 0.2).toFixed(2)))}
                                className="px-1 font-bold hover:text-teal-700 cursor-pointer"
                              >
                                +
                              </button>
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSaveEditSegment(seg.id)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 rounded cursor-pointer"
                            >
                              {t.videoLiveSaveSegmentBtn}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingSegmentId(null)}
                              className="px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-zinc-300 bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700 rounded cursor-pointer"
                            >
                              {t.videoLiveCancelEditBtn}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleJumpToSegment(seg)}
                        className="w-full text-start cursor-pointer"
                      >
                        <p
                          dir={rowDir}
                          className={`text-sm leading-relaxed ${
                            isActive
                              ? "font-semibold text-slate-900 dark:text-zinc-50"
                              : "font-medium text-slate-800 dark:text-zinc-200"
                          }`}
                        >
                          {rowText}
                        </p>

                        {canShowOriginalForSegment(seg) && (
                            <p
                              dir={rowOrigDir}
                              className="mt-1 text-xs text-slate-500 dark:text-zinc-400 leading-relaxed"
                            >
                              {seg.originalText}
                            </p>
                          )}
                      </button>
                    )}

                    {isActive && (
                      <div className="mt-2 h-1 w-full bg-teal-200/60 dark:bg-emerald-950 rounded-full overflow-hidden">
                        <div
                          className="h-full w-full bg-teal-600 dark:bg-emerald-400 transition-transform duration-150 will-change-transform"
                          style={{
                            transform: `scaleX(${Math.max(0, Math.min(1, smartTracking.progressPct / 100))})`,
                            transformOrigin: rowDir === "rtl" ? "right center" : "left center",
                          }}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {segments.length > 0 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] tabular-nums text-slate-500 dark:text-zinc-400">
                {segments.length} · {t.videoLiveSegmentsCountLabel}
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {activeVideoSrc && !corsIssue && (
                  <button
                    type="button"
                    onClick={() => void handleExportVideoWithCaptions()}
                    disabled={isExportingVideo}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isExportingVideo ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isExportingVideo ? t.videoLiveExportingBtn : t.videoLiveDownloadVideoBtn}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSendTranslationToStudio}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 dark:text-emerald-300 bg-teal-50 dark:bg-emerald-950/60 hover:bg-teal-100 dark:hover:bg-emerald-900/60 border border-teal-200 dark:border-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t.videoLiveSendToStudioBtn}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
