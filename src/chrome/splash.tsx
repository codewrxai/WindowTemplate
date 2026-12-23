"use client";

import { useEffect, useState } from "react";
import { platformLogo, spinnerLogo, PLATFORM_NAME } from "./loading";
import GameManager from "../window/globals";
import { BridgeMessage, type MessageBus, type MessageData } from "../messaging/protocol";
import "./splash.css";

/** The `OnLoadProgress` fields the splash reads: the bridge's `progress`, and the BabylonJS viewer's names for parity. */
type LoadProgressMessage = {
  /** Progress from 0 to 100 (the bridge contract). */
  progress?: number;
  /** Progress from 0 to 100 (BabylonJS viewer name). */
  percent?: number;
  /** Progress from 0 to 100 (BabylonJS viewer name). */
  overallPercent?: number;
  /** A status line to show. */
  message?: string;
};

/** Props of {@link SplashScreen}. */
type SplashScreenProps = {
  /** The bus to the game, or null before the frame exists. */
  bus: MessageBus | null;
  /** False once the game is ready to be shown: the splash fades out (CSS). */
  isVisible: boolean;
  /** True when no scene is selected: the splash shows a hint instead of progress. */
  isIdle: boolean;
};

/** The status line before the game reports anything. */
const INITIAL_STATUS_TEXT: string = "Starting the game ...";

/** The status line when no scene is selected. */
const IDLE_STATUS_TEXT: string = "Choose a scene on the Home page";

/** The largest progress value, in percent. */
const FULL_PERCENT: number = 100;

/**
 * Reads a whole progress percent from an `OnLoadProgress` message.
 * @param data The message data.
 * @returns 0 to 100, or null when the message carries no number.
 */
function percentOf(data: LoadProgressMessage): number | null {
  const percent: number | undefined = data.progress ?? data.overallPercent ?? data.percent;
  if (typeof percent !== "number" || !isFinite(percent)) return null;
  return Math.round(Math.max(0, Math.min(FULL_PERCENT, percent)));
}

/**
 * The React splash: the only splash the player sees while the game loads. It follows the game's `OnLoadProgress`
 * messages over the bridge and fades out when the viewer hides it. React state changes only when the shown text or
 * whole percent changes; the spinner and the fade are CSS, so the splash runs no frame loop.
 */
function SplashScreen({ bus, isVisible, isIdle }: SplashScreenProps) {
  const [statusText, setStatusText] = useState<string>(INITIAL_STATUS_TEXT);
  // The bar's whole percent, or null before the first value: kept as the shown integer so React skips unchanged updates.
  const [progressPercent, setProgressPercent] = useState<number | null>(null);

  useEffect(() => {
    if (bus == null) return;
    const handleLoadProgress = (data: MessageData): void => {
      if (data == null || typeof data !== "object" || Array.isArray(data)) return;
      const progress = data as LoadProgressMessage;
      if (typeof progress.message === "string" && progress.message !== "") setStatusText(progress.message);
      const percent: number | null = percentOf(progress);
      if (percent != null) setProgressPercent(percent);
    };
    bus.OnMessage(BridgeMessage.LoadProgress, handleLoadProgress);
    return () => {
      bus.RemoveHandler(BridgeMessage.LoadProgress, handleLoadProgress);
    };
  }, [bus]);

  useEffect(() => GameManager.AddProgressStatusListener(setStatusText), []);

  const percent: number | null = isIdle ? null : progressPercent;
  const shownStatus: string = isIdle ? IDLE_STATUS_TEXT : statusText;
  return (
    <div className={isVisible ? "splash splash-shown" : "splash splash-hidden"} id="xgameSplashScreen" aria-hidden={!isVisible}>
      <img className="splash-logo-image" src={platformLogo} width={180} height={208} decoding="sync" alt={`${PLATFORM_NAME} logo`} />
      {!isIdle && (
        <div className="splash-spinner-frame">
          <img className="splash-spinner" src={spinnerLogo} width={320} height={320} decoding="sync" alt="" />
        </div>
      )}
      <div
        className="splash-status"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={FULL_PERCENT}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={shownStatus}
      >
        <div className="splash-status-text">{shownStatus}</div>
        {!isIdle && (
          <div className="splash-progress">
            {/* scaled, never resized: a progress update re-lays out nothing. The key gives the determinate bar its own element,
                so it does not transition in from the indeterminate slide's last position */}
            <div
              key={(percent == null) ? "indeterminate" : "determinate"}
              className={(percent == null) ? "splash-progress-fill splash-progress-indeterminate" : "splash-progress-fill"}
              style={(percent == null) ? undefined : { transform: `scaleX(${percent / FULL_PERCENT})` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default SplashScreen;
