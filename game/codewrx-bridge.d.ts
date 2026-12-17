/**
 * Types for `window.CodewrxBridge`, defined by the classic script `public/codewrx-bridge.js` that the game page includes
 * with `<script src="/codewrx-bridge.js"></script>` before its own module (Vite rewrites the path to the build's base). See that file for the wire contract.
 */

/** One message on the wire, in either direction (the envelope of `src/messaging/protocol.ts`). */
interface CodewrxMessageEnvelope {
    /** Always `"eventbus"`. */
    source: "eventbus";
    /** The message name, for example `"game:score"`. */
    message: string;
    /** The JSON payload, when the message carries one. */
    data?: unknown;
    /** Raw bytes sent beside the payload (transferred). */
    binary?: ArrayBuffer;
    /** Set on a request; the reply repeats it in `replyTo`. */
    requestId?: number;
    /** Set on a reply: the `requestId` it answers. */
    replyTo?: number;
}

/** Receives one named message from the host. */
type CodewrxMessageHandler = (data: unknown, envelope: CodewrxMessageEnvelope) => void;

/** The game side of the codewrx message bridge. With no host frame every call is a no-op. */
interface CodewrxBridgeApi {
    /** The handshake version the script speaks. */
    readonly protocol: number;
    /** The game mode the host sent in `bridge:hello`, or null. */
    readonly gameMode: string | null;
    /** The auxiliary data the host sent in `bridge:hello`, or null. */
    readonly auxiliaryData: unknown;
    /** True once the host has answered `bridge:ready`. */
    readonly isConnected: boolean;
    /** True while the host lets the game hold the pointer and the keyboard. */
    readonly pointerLockWanted: boolean;
    /** Starts the handshake. Resolves true once the host answers, false with no host or when it never answers. */
    start(options?: { onConnected?: (bridge: CodewrxBridgeApi) => void }): Promise<boolean>;
    /** Reports load progress (0–100, clamped) and a status line to the host's loading screen. */
    progress(percent: number, message?: string): void;
    /** Tells the host the game is ready to be shown, which lifts its splash. */
    complete(): void;
    /** Tells the host the game ended. */
    exit(code: number, message: string): void;
    /** Posts a discrete event to the host; held until the handshake, then sent in order. */
    post(messageName: string, data?: unknown, binary?: ArrayBuffer): void;
    /** Answers a host request (a message that carries a `requestId`). */
    reply(requestEnvelope: CodewrxMessageEnvelope, data?: unknown, binary?: ArrayBuffer): void;
    /** Calls `handler` for every message named `messageName` from the host. */
    on(messageName: string, handler: CodewrxMessageHandler): void;
    /** Stops calling `handler` for `messageName`. */
    off(messageName: string, handler: CodewrxMessageHandler): void;
    /** Posts a request and resolves with the host's reply data; rejects on timeout (default 5000 ms) or with no host. */
    request(messageName: string, data?: unknown, timeoutMilliseconds?: number): Promise<unknown>;
    /** Hooks `bridge:pointer-lock`: false while the host's menu is open, true when it closes. Returns the remover. */
    onPointerLock(handler: (wanted: boolean) => void): () => void;
}

interface Window {
    /** The bridge, defined by `public/codewrx-bridge.js`. Undefined when the page did not include the script. */
    CodewrxBridge?: CodewrxBridgeApi;
}
