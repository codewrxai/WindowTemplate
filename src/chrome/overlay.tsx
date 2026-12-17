"use client";

import { useEffect, useState } from "react";
import { useUnifiedNavigation } from "../window/system/platform";
import GameManager from "../window/globals";
import { BridgeMessage, type MessageBus, type MessageData } from "../messaging/protocol";
import { SCENES, sceneUrlOf, type SceneEntry } from "../config/scenes";
import "./overlay.css";

/** The request the ping button sends; the game answers `{ pong: true }`. */
const PING_MESSAGE: string = "demo:ping";

/** How long the ping waits for the answer, in milliseconds. */
const PING_TIMEOUT_MILLISECONDS: number = 3000;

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
 * Tells the game whether it may hold the pointer: not while a React menu is open.
 * @param isWanted True when the game may lock the pointer.
 */
function postPointerLockWanted(isWanted: boolean): void {
  GameManager.EventBus.PostMessage(BridgeMessage.PointerLock, { wanted: isWanted });
}

/**
 * The React overlay over the game frame: the game's score, a ping button that shows the game's answer, and a menu that
 * lists the scenes and returns Home. Opening the menu posts `bridge:pointer-lock` `{ wanted: false }`, closing it
 * `{ wanted: true }`. Discrete state only (score, menu open, last ping answer), set on events; no frame loop — the game
 * posts `game:score` only when the score changes.
 */
function CustomOverlay({ bus }: CustomOverlayProps) {
  const { navigate } = useUnifiedNavigation();
  const [isMenuOpen, setMenuOpen] = useState<boolean>(false);
  const [pingAnswer, setPingAnswer] = useState<string>("");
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

  /** Sends `demo:ping` and shows the answer and its round trip when the reply arrives. */
  const sendPing = (): void => {
    const sentAt: number = performance.now();
    GameManager.EventBus.Request<PingReply>(PING_MESSAGE, { sentAt: Date.now() }, PING_TIMEOUT_MILLISECONDS).then(
      (reply: PingReply) => {
        const roundTripMilliseconds: number = Math.round(performance.now() - sentAt);
        setPingAnswer(reply?.pong === true ? `Pong in ${roundTripMilliseconds} ms` : "Unexpected answer");
      },
      () => setPingAnswer("No answer"),
    );
  };

  /**
   * Opens or closes the menu and tells the game whether it may hold the pointer.
   * @param isOpen True to open the menu.
   */
  const setMenu = (isOpen: boolean): void => {
    setMenuOpen(isOpen);
    postPointerLockWanted(!isOpen);
  };

  /**
   * Changes to a listed scene: in place when the bridge is connected, otherwise by remounting the frame.
   * @param scene The scene to open.
   */
  const openScene = (scene: SceneEntry): void => {
    setMenu(false);
    void GameManager.RequestScene(sceneUrlOf(scene)).catch(() => undefined);
  };

  /** Leaves /play: the route unmounts, which removes the frame and disposes the bus. */
  const goHome = (): void => {
    navigate("/");
  };

  return (
    <div className="overlay">
      {score != null && <div className="overlay-score" role="status" aria-label={`Score ${score}`}>Score <span className="overlay-score-value">{score}</span></div>}
      <div className="overlay-bar">
        <button type="button" className="overlay-button" onClick={sendPing}>Ping</button>
        {pingAnswer !== "" && <span className="overlay-answer" role="status">{pingAnswer}</span>}
        <button type="button" className="overlay-button" aria-expanded={isMenuOpen} onClick={() => setMenu(!isMenuOpen)}>
          {isMenuOpen ? "Close" : "Menu"}
        </button>
      </div>
      {isMenuOpen && (
        <nav className="overlay-menu" aria-label="Game menu">
          <div className="overlay-menu-title">Scenes</div>
          {SCENES.map((scene: SceneEntry) => (
            <button type="button" key={scene.id} className="overlay-menu-item" onClick={() => openScene(scene)}>
              {scene.label}
            </button>
          ))}
          <button type="button" className="overlay-menu-item overlay-menu-home" onClick={goHome}>Home</button>
        </nav>
      )}
    </div>
  );
}

export default CustomOverlay;
