"use client";

import { useEffect, useState } from "react";
import GameManager from "../window/globals";
import type { MessageBus, MessageData } from "../messaging/protocol";
import { PLATFORM_NAME } from "./loading";
import "./overlay.css";

/** The request the ping button sends; the game answers `{ pong: true }`. */
const PING_MESSAGE: string = "demo:ping";

/** How long the ping waits for the answer, in milliseconds. */
const PING_TIMEOUT_MILLISECONDS: number = 3000;

/** Posted to pause or resume the game. Data: `{ paused: boolean }`. */
const PAUSE_MESSAGE: string = "game:pause";

/** The ping button's state: idle, waiting, or the text of the last answer or failure. */
type PingStatus = { kind: "idle" } | { kind: "waiting" } | { kind: "answered"; text: string } | { kind: "failed"; text: string };

/** The reply data of `demo:ping`. */
type PingReply = { pong?: boolean };

/** The discrete event the game posts each time its score changes. Data: `{ score: number }`. */
const SCORE_MESSAGE: string = "game:score";

/** Props of {@link CustomOverlay}. */
type CustomOverlayProps = {
  /** The bus to the game in the frame, or null before the viewer has created it. */
  bus: MessageBus | null;
};

/**
 * Reads the score from a `game:score` message.
 * @param data The message data, `{ score: number }`.
 * @returns The score, or null when the data carries none.
 */
function readScore(data: MessageData): number | null {
  if (data == null || typeof data !== "object" || Array.isArray(data)) return null;
  const score: MessageData | undefined = data.score;
  return typeof score === "number" && Number.isFinite(score) ? score : null;
}

/**
 * The React overlay over the game frame: the platform's name, the game's score, a Pause / Resume button that posts
 * `game:pause`, and a ping button that sends the `demo:ping` request and shows the answer. Its state is discrete
 * (score, paused, last ping answer), set on events; no frame loop. The game posts `game:score` only when the score changes.
 */
function CustomOverlay({ bus }: CustomOverlayProps) {
  const [pingStatus, setPingStatus] = useState<PingStatus>({ kind: "idle" });
  const [isPaused, setPaused] = useState<boolean>(false);
  const [score, setScore] = useState<number | null>(null);

  useEffect(() => {
    if (bus == null) return;
    const handleScore = (data: MessageData): void => {
      const reportedScore: number | null = readScore(data);
      if (reportedScore != null) setScore(reportedScore);
    };
    bus.OnMessage(SCORE_MESSAGE, handleScore);
    return () => bus.RemoveHandler(SCORE_MESSAGE, handleScore);
  }, [bus]);

  /** Pauses the game, or resumes it when it is paused. */
  const togglePause = (): void => {
    const nextPaused: boolean = !isPaused;
    setPaused(nextPaused);
    GameManager.EventBus.PostMessage(PAUSE_MESSAGE, { paused: nextPaused });
  };

  /** Sends `demo:ping` and shows the answer and its round-trip time. */
  const sendPing = async (): Promise<void> => {
    setPingStatus({ kind: "waiting" });
    const sentAt: number = performance.now();
    try {
      const reply = await GameManager.EventBus.Request<PingReply>(PING_MESSAGE, null, PING_TIMEOUT_MILLISECONDS);
      const roundTripMilliseconds: number = Math.round(performance.now() - sentAt);
      if (reply?.pong === true) setPingStatus({ kind: "answered", text: `Pong in ${roundTripMilliseconds} ms` });
      else setPingStatus({ kind: "failed", text: "Unexpected answer" });
    } catch {
      setPingStatus({ kind: "failed", text: "No answer" });
    }
  };

  const statusText: string = pingStatus.kind === "answered" || pingStatus.kind === "failed" ? pingStatus.text : "";
  return (
    <div className="overlay">
      <div className="overlay-title">{PLATFORM_NAME}</div>
      {score != null && <div className="overlay-score" role="status" aria-label={`Score ${score}`}>Score <span className="overlay-score-value">{score}</span></div>}
      <div className="overlay-panel">
        <div className="overlay-buttons">
          <button type="button" className="overlay-button overlay-button-pause" aria-pressed={isPaused} onClick={togglePause}>
            {isPaused ? "Resume" : "Pause"}
          </button>
          <button type="button" className="overlay-button" onClick={() => void sendPing()} disabled={pingStatus.kind === "waiting"}>
            Ping
          </button>
        </div>
        <output className={pingStatus.kind === "failed" ? "overlay-answer overlay-answer-failed" : "overlay-answer"} aria-live="polite">
          {statusText}
        </output>
      </div>
    </div>
  );
}

export default CustomOverlay;
