import { Trans, useLingui } from "@lingui/react/macro";
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";

import {
  CheckCircle,
  CircleNotch,
  Microphone,
  Square,
} from "@anlg/ui/components/icons";

import { OnboardingButton } from "./shared";

import { useDeleteSession } from "~/session/hooks/useDeleteSession";
import { createSession } from "~/session/queries";
import {
  QWEN3_SMALL_SIZE_BYTES,
  RECOMMENDED_LOCAL_STT_MODEL,
  useLocalModelDownloadState,
} from "~/settings/ai/stt/use-local-stt-download";
import { displayModelLabel } from "~/settings/ai/stt/shared";
import { useConfigValues } from "~/shared/config";
import { isConfiguredSttModel } from "~/stt/capabilities";
import { useListener } from "~/stt/contexts";
import { useStartListeningState } from "~/stt/useStartListening";

function extractLiveTranscriptText(
  liveCaptionText: string,
  liveSegments: ReadonlyArray<{ text: string }>,
): string {
  const caption = liveCaptionText.trim();
  if (caption) {
    return caption;
  }

  return liveSegments
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
}

function TrialRecorderBridge({
  sessionId,
  pendingStart,
  active,
  onStartConsumed,
  onStartingChange,
}: {
  sessionId: string;
  pendingStart: boolean;
  active: boolean;
  onStartConsumed: () => void;
  onStartingChange: (starting: boolean) => void;
}) {
  const { connectionReady, startListening } = useStartListeningState(sessionId);

  useEffect(() => {
    if (!active || !pendingStart || !connectionReady) {
      return;
    }
    onStartConsumed();
    onStartingChange(true);
    void Promise.resolve(startListening())
      .catch((error) => {
        console.error("[onboarding] failed to start trial recording:", error);
      })
      .finally(() => {
        onStartingChange(false);
      });
  }, [
    active,
    connectionReady,
    onStartConsumed,
    onStartingChange,
    pendingStart,
    startListening,
  ]);

  return null;
}

export function TrialSection({
  active = true,
  cleanupRef,
  onContinue,
  onSkip,
}: {
  active?: boolean;
  cleanupRef?: MutableRefObject<(() => void) | null>;
  onContinue: () => void;
  onSkip: () => void;
}) {
  const { t } = useLingui();
  const { current_stt_provider, current_stt_model } = useConfigValues([
    "current_stt_provider",
    "current_stt_model",
  ] as const);
  const hasConfiguredStt = isConfiguredSttModel(
    current_stt_provider,
    current_stt_model,
  );
  const downloadState = useLocalModelDownloadState(
    RECOMMENDED_LOCAL_STT_MODEL,
    QWEN3_SMALL_SIZE_BYTES,
  );

  const liveStatus = useListener((state) => state.live.status);
  const liveSessionId = useListener((state) => state.live.sessionId);
  const liveLoading = useListener((state) => state.live.loading);
  const liveCaptionText = useListener((state) => state.liveCaptionText);
  const liveSegments = useListener((state) => state.liveSegments);
  const stop = useListener((state) => state.stop);
  const deleteSession = useDeleteSession();

  const [trialSessionId, setTrialSessionId] = useState<string | null>(null);
  const [pendingStart, setPendingStart] = useState(false);
  const [creatingSession, setCreatingSession] = useState(false);
  const [startingRecording, setStartingRecording] = useState(false);
  const [detectedText, setDetectedText] = useState("");
  const [startError, setStartError] = useState<string | null>(null);

  const startAttemptRef = useRef(0);
  const trialSessionIdRef = useRef<string | null>(null);
  const isRecordingThisTrial = Boolean(
    trialSessionId &&
      liveSessionId === trialSessionId &&
      (liveStatus === "active" || liveLoading),
  );
  const isPreparing =
    !isRecordingThisTrial &&
    (creatingSession || pendingStart || startingRecording);
  const isRecordingRef = useRef(isRecordingThisTrial);
  isRecordingRef.current = isRecordingThisTrial;
  const stopRef = useRef(stop);
  stopRef.current = stop;
  const deleteSessionRef = useRef(deleteSession);
  deleteSessionRef.current = deleteSession;

  const cancelPendingStart = useCallback(() => {
    startAttemptRef.current += 1;
    setPendingStart(false);
  }, []);

  const stopIfRecording = useCallback(() => {
    if (isRecordingRef.current) {
      stopRef.current();
    }
  }, []);

  const deleteCreatedSession = useCallback((sessionId: string) => {
    try {
      const result = deleteSessionRef.current(sessionId, { silent: true });
      void Promise.resolve(result).catch((error) => {
        console.error("[onboarding] failed to delete trial session:", error);
      });
    } catch (error) {
      console.error("[onboarding] failed to delete trial session:", error);
    }
  }, []);

  const cleanupTrialSession = useCallback(() => {
    stopIfRecording();
    setStartingRecording(false);
    const sessionId = trialSessionIdRef.current;
    if (!sessionId) {
      return;
    }
    trialSessionIdRef.current = null;
    setTrialSessionId(null);
    setDetectedText("");
    setStartError(null);
    deleteCreatedSession(sessionId);
  }, [deleteCreatedSession, stopIfRecording]);

  const leaveTrialStep = useCallback(() => {
    cancelPendingStart();
    cleanupTrialSession();
  }, [cancelPendingStart, cleanupTrialSession]);

  useEffect(() => {
    if (!cleanupRef) {
      return;
    }
    cleanupRef.current = leaveTrialStep;
    return () => {
      if (cleanupRef.current === leaveTrialStep) {
        cleanupRef.current = null;
      }
    };
  }, [cleanupRef, leaveTrialStep]);

  useEffect(() => {
    if (!active) {
      leaveTrialStep();
    }
  }, [active, leaveTrialStep]);

  useEffect(() => {
    if (!trialSessionId || liveSessionId !== trialSessionId) {
      return;
    }
    const text = extractLiveTranscriptText(liveCaptionText, liveSegments);
    if (text) {
      setDetectedText(text);
    }
  }, [liveCaptionText, liveSegments, liveSessionId, trialSessionId]);

  useEffect(() => {
    return () => {
      startAttemptRef.current += 1;
      stopIfRecording();
      const sessionId = trialSessionIdRef.current;
      if (sessionId) {
        trialSessionIdRef.current = null;
        deleteCreatedSession(sessionId);
      }
    };
  }, [deleteCreatedSession, stopIfRecording]);

  const handleStart = async () => {
    if (
      creatingSession ||
      pendingStart ||
      startingRecording ||
      isRecordingThisTrial
    ) {
      return;
    }

    setStartError(null);
    const attempt = ++startAttemptRef.current;

    if (trialSessionIdRef.current) {
      setPendingStart(true);
      return;
    }

    setCreatingSession(true);
    try {
      const sessionId = await createSession(t`Recording test`);
      if (attempt !== startAttemptRef.current) {
        deleteCreatedSession(sessionId);
        return;
      }
      trialSessionIdRef.current = sessionId;
      setTrialSessionId(sessionId);
      setPendingStart(true);
    } catch (error) {
      if (attempt !== startAttemptRef.current) {
        return;
      }
      console.error("[onboarding] failed to create trial session:", error);
      setStartError(t`Couldn't start recording. Please try again.`);
    } finally {
      setCreatingSession(false);
    }
  };

  const handleStop = () => {
    cancelPendingStart();
    stop();
  };

  const handleNext = () => {
    cancelPendingStart();
    cleanupTrialSession();
    onContinue();
  };

  const handleSkip = () => {
    cancelPendingStart();
    cleanupTrialSession();
    onSkip();
  };

  const handleStartConsumed = useCallback(() => {
    setPendingStart(false);
  }, []);

  const hasPassed = detectedText.length > 0;
  const modelLabel = displayModelLabel(RECOMMENDED_LOCAL_STT_MODEL);

  if (!hasConfiguredStt) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-muted-foreground text-sm">
          <Trans>
            No transcription is ready yet. Skip for now—you can configure it
            anytime in Settings.
          </Trans>
        </p>

        {downloadState.isDownloading ? (
          <div className="border-border bg-card/70 flex w-full flex-col gap-1.5 rounded-xl border p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-foreground font-medium">{modelLabel}</span>
              <span className="text-muted-foreground">
                {downloadState.downloadedOfTotal ? (
                  downloadState.isStarting && downloadState.progress === 0 ? (
                    <>
                      <Trans>Preparing download…</Trans> ·{" "}
                      {downloadState.downloadedOfTotal}
                    </>
                  ) : (
                    downloadState.downloadedOfTotal
                  )
                ) : (
                  <Trans>Preparing download…</Trans>
                )}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={modelLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(downloadState.progress)}
              className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
            >
              <div
                className="bg-primary h-full rounded-full transition-[width] duration-200"
                style={{ width: `${Math.round(downloadState.progress)}%` }}
              />
            </div>
          </div>
        ) : null}

        <OnboardingButton variant="secondary" onClick={handleSkip}>
          <Trans>Skip</Trans>
        </OnboardingButton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {trialSessionId ? (
        <TrialRecorderBridge
          sessionId={trialSessionId}
          pendingStart={pendingStart}
          active={active}
          onStartConsumed={handleStartConsumed}
          onStartingChange={setStartingRecording}
        />
      ) : null}

      <p className="text-muted-foreground text-sm">
        <Trans>Click Start recording and say a sentence.</Trans>
      </p>

      <div className="border-border bg-card/70 flex min-h-20 flex-col justify-between gap-2 rounded-xl border p-4">
        {hasPassed ? (
          <>
            <p className="text-foreground text-sm">{detectedText}</p>
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600">
              <CheckCircle className="size-4" />
              <span>
                <Trans>Passed</Trans>
              </span>
            </div>
          </>
        ) : isRecordingThisTrial ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <span className="size-2 animate-pulse rounded-full bg-red-500" />
            <span>
              <Trans>Listening… say a sentence.</Trans>
            </span>
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">
            <Trans>Your spoken text will appear here once detected.</Trans>
          </p>
        )}
      </div>

      {startError ? (
        <p role="alert" className="text-destructive text-xs">
          {startError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {isRecordingThisTrial ? (
          <OnboardingButton
            variant="secondary"
            onClick={handleStop}
            className="flex items-center gap-2"
          >
            <Square className="size-3.5 text-red-500" />
            <Trans>Stop</Trans>
          </OnboardingButton>
        ) : (
          <OnboardingButton
            variant={hasPassed ? "secondary" : "primary"}
            disabled={isPreparing}
            onClick={() => void handleStart()}
            className="flex items-center gap-2 disabled:cursor-wait disabled:opacity-70"
          >
            {isPreparing ? (
              <>
                <CircleNotch className="size-4 animate-spin" />
                <Trans>Preparing…</Trans>
              </>
            ) : (
              <>
                <Microphone className="size-4" />
                <Trans>Start recording</Trans>
              </>
            )}
          </OnboardingButton>
        )}

        {hasPassed ? (
          <OnboardingButton onClick={handleNext}>
            <Trans>Next</Trans>
          </OnboardingButton>
        ) : null}
      </div>
    </div>
  );
}
