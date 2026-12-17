import { BRIDGE_PROTOCOL_VERSION, BridgeMessage, MESSAGE_SOURCE_TAG } from "./protocol.ts";
import type { MessageBus, MessageData, MessageEnvelope, MessageHandler } from "./protocol.ts";

/**
 * The host side of the bridge for a game that runs in an iframe (an Unreal Engine WASM export or a Unity WebGL build).
 *
 * It posts only to the frame's window, with the game's origin as the target (never `"*"`), and accepts only messages whose
 * `event.source` is that window and whose origin is the game's origin. Posts made before the game says `bridge:ready` wait
 * in a queue; the bus answers `bridge:ready` with `bridge:hello` and then sends the queue in posting order.
 *
 * A frame that loads and never sends a bridge message within {@link FrameMessageBusOptions.readyTimeoutMilliseconds}
 * leaves the bus disconnected and is reported once through {@link FrameMessageBusOptions.onReadyTimeout}, so an export
 * built without the bridge still plays (D15). A late `bridge:ready` still connects.
 *
 * Load progress that arrives before `bridge:ready` does not count as the bridge answering. An Unreal export's intro shell
 * posts `OnLoadProgress` to the embedding page before the game's bridge decides whether that page's origin is allowed, so
 * a game that refuses the origin still sends progress. Such progress only restarts the timer, with the longer
 * {@link FrameMessageBusOptions.progressSilenceMilliseconds}: when the progress stops and no `bridge:ready` follows, the
 * frame is reported like a silent one.
 *
 * This file is identical in UnrealTemplate and UnityTemplate.
 */

/** How long a loaded frame may stay silent before the bus reports that it has no bridge, in milliseconds. */
export const DEFAULT_READY_TIMEOUT_MILLISECONDS: number = 4000;

/** How long load progress sent before `bridge:ready` may stop before the bus reports that it has no bridge, in milliseconds. */
export const DEFAULT_PROGRESS_SILENCE_MILLISECONDS: number = 15000;

/** How long {@link FrameMessageBus.Request} waits for a reply when no timeout is given, in milliseconds. */
export const DEFAULT_REQUEST_TIMEOUT_MILLISECONDS: number = 5000;

/** The game window the bus posts to: an iframe's `contentWindow`, or a test double. */
export interface FrameWindow {
    /** Sends one message to the window, transferring the buffers in `transfer`. */
    postMessage(message: unknown, targetOrigin: string, transfer?: Transferable[]): void;
}

/** The iframe whose window the bus talks to: read on every post, because the window changes when the frame navigates. */
export interface FrameElement {
    /** The frame's current window, or null before it is attached to the document. */
    readonly contentWindow: FrameWindow | null;
}

/** The fields of a window `message` event the bus reads. */
export interface FrameMessageEvent {
    /** The posted value. */
    readonly data: unknown;
    /** The sender's origin, for example `"http://localhost:8974"`. */
    readonly origin: string;
    /** The sender's window. */
    readonly source: unknown;
}

/** The window the bus listens on: the host page's `window`, or a test double. */
export interface HostWindow {
    /** Adds the bus's `message` listener. */
    addEventListener(type: "message", listener: (event: FrameMessageEvent) => void): void;
    /** Removes the bus's `message` listener. */
    removeEventListener(type: "message", listener: (event: FrameMessageEvent) => void): void;
}

/** What a {@link FrameMessageBus} is built from. */
export interface FrameMessageBusOptions {
    /** The iframe that runs the game. */
    frame: FrameElement;
    /** The game's origin, taken from the scene URL, for example `"http://localhost:8974"`. Never `"*"`. */
    gameOrigin: string;
    /** The window to listen on. Defaults to the page's `window`. */
    hostWindow?: HostWindow;
    /** Extra fields for the `bridge:hello` data beside `protocol`, such as the game mode and auxiliary data. */
    helloData?: { [key: string]: MessageData };
    /** How long a loaded frame may stay silent before it is reported as having no bridge. Default 4000 ms. */
    readyTimeoutMilliseconds?: number;
    /** How long load progress sent before `bridge:ready` may stop before the frame is reported. Default 15000 ms. */
    progressSilenceMilliseconds?: number;
    /** Called once when a loaded frame stays silent past the ready timeout. The bus stays usable but disconnected. */
    onReadyTimeout?: () => void;
    /** Called each time the game completes the handshake. */
    onConnected?: () => void;
}

/** A request waiting for its reply. */
interface PendingRequest {
    /** Settles the request's promise with the reply's data. */
    resolve: (data: MessageData) => void;
    /** Rejects the request's promise. */
    reject: (reason: Error) => void;
    /** The timer that rejects the request when no reply comes. */
    timer: ReturnType<typeof setTimeout>;
}

/**
 * Checks that a posted value is a bridge envelope: an object tagged {@link MESSAGE_SOURCE_TAG} with a string name.
 * @param value The posted value.
 * @returns True for a bridge envelope.
 */
export function isMessageEnvelope(value: unknown): value is MessageEnvelope {
    if (value == null || typeof value !== "object") return false;
    const candidate = value as { source?: unknown; message?: unknown };
    return candidate.source === MESSAGE_SOURCE_TAG && typeof candidate.message === "string";
}

/**
 * The origin of a scene URL, resolved against the page, so a relative URL (the dev mock game) gets the page's origin.
 * @param sceneUrl The scene URL, absolute or relative.
 * @param pageUrl The URL relative scene URLs resolve against.
 * @returns The origin, for example `"http://localhost:8974"`.
 */
export function originOfSceneUrl(sceneUrl: string, pageUrl: string): string {
    return new URL(sceneUrl, pageUrl).origin;
}

/** The host side of the bridge to a game in an iframe. See the file comment for the rules it enforces. */
export class FrameMessageBus implements MessageBus {
    /** The iframe that runs the game. */
    private readonly frame: FrameElement;
    /** The only origin posts go to and messages are accepted from. */
    private readonly gameOrigin: string;
    /**
     * The window the `message` listener is on. A true private field, so it is not an own enumerable property: React's
     * development build walks the props of every component it profiles, and this bus is a prop (`SplashScreen`). Walking
     * an enumerable `window` reaches `window.top` and the game frame, and when the page is framed by another origin (the
     * WebContainer preview) reading those throws a SecurityError inside React's commit, which leaves React unable to render.
     */
    readonly #hostWindow: HostWindow;
    /** Extra `bridge:hello` fields. */
    private readonly helloData: { [key: string]: MessageData };
    /** Silence allowed after the frame loads, in milliseconds. */
    private readonly readyTimeoutMilliseconds: number;
    /** Silence allowed after load progress sent before the handshake, in milliseconds. */
    private readonly progressSilenceMilliseconds: number;
    /** Reports a frame with no bridge. */
    private readonly onReadyTimeout: (() => void) | undefined;
    /** Reports a completed handshake. */
    private readonly onConnected: (() => void) | undefined;
    /** Handlers by message name. */
    private readonly handlers: Map<string, Set<MessageHandler>> = new Map();
    /** Envelopes posted before the handshake, with their transfer lists, in posting order. */
    private readonly outboundQueue: Array<{ envelope: MessageEnvelope; transfer: Transferable[] }> = [];
    /** Requests waiting for replies, by request id. */
    private readonly pendingRequests: Map<number, PendingRequest> = new Map();
    /** The bound `message` listener, kept so it can be removed. */
    private readonly messageListener: (event: FrameMessageEvent) => void;
    /** The id the next request gets. */
    private nextRequestId: number = 1;
    /** True once the game has sent `bridge:ready` and been answered. */
    private connected: boolean = false;
    /** True once the game has sent a bridge message other than load progress before the handshake. */
    private heardFromGame: boolean = false;
    /** True once load progress has arrived before the handshake, so the progress timer is running. */
    private heardEarlyProgress: boolean = false;
    /** True once the no-bridge report has been made, so it is made only once. */
    private readyTimeoutReported: boolean = false;
    /** The pending no-bridge timer, if the frame has loaded and the game has not spoken. */
    private readyTimer: ReturnType<typeof setTimeout> | null = null;
    /** True after {@link FrameMessageBus.Dispose}. */
    private disposed: boolean = false;

    /**
     * Creates the bus and starts listening for the game's messages.
     * @param options The frame, the game's origin and the optional callbacks.
     * @throws {Error} When the game origin is empty or `"*"`.
     */
    constructor(options: FrameMessageBusOptions) {
        if (options.gameOrigin == null || options.gameOrigin === "" || options.gameOrigin === "*") {
            throw new Error("FrameMessageBus needs the game's origin; \"*\" is not allowed.");
        }
        this.frame = options.frame;
        this.gameOrigin = options.gameOrigin;
        this.#hostWindow = options.hostWindow ?? (window as unknown as HostWindow);
        this.helloData = options.helloData ?? {};
        this.readyTimeoutMilliseconds = options.readyTimeoutMilliseconds ?? DEFAULT_READY_TIMEOUT_MILLISECONDS;
        this.progressSilenceMilliseconds = options.progressSilenceMilliseconds ?? DEFAULT_PROGRESS_SILENCE_MILLISECONDS;
        this.onReadyTimeout = options.onReadyTimeout;
        this.onConnected = options.onConnected;
        this.messageListener = (event: FrameMessageEvent): void => this.handleWindowMessage(event);
        this.#hostWindow.addEventListener("message", this.messageListener);
    }

    /** True while the game has completed the handshake and posts go straight to it. */
    public get IsConnected(): boolean {
        return this.connected;
    }

    /**
     * Tells the bus the frame's document has loaded: starts the no-bridge timer unless the game has already spoken.
     * Call it from the iframe's `load` event.
     */
    public NotifyFrameLoaded(): void {
        if (this.disposed || this.heardFromGame || this.heardEarlyProgress || this.readyTimeoutReported) return;
        this.startReadyTimer(this.readyTimeoutMilliseconds);
    }

    /**
     * Calls `handler` for every message named `messageName` from the game.
     * @param messageName The message name, for example `"OnLoadProgress"`.
     * @param handler Receives the message data and the whole envelope.
     */
    public OnMessage<TData extends MessageData>(messageName: string, handler: MessageHandler<TData>): void {
        let handlersOfName: Set<MessageHandler> | undefined = this.handlers.get(messageName);
        if (handlersOfName == null) {
            handlersOfName = new Set();
            this.handlers.set(messageName, handlersOfName);
        }
        handlersOfName.add(handler as MessageHandler);
    }

    /**
     * Posts a message to the game. Before the handshake it waits in the queue.
     * @param messageName The message name.
     * @param data The payload, if any.
     * @param binary Raw bytes, transferred: the caller's buffer is detached.
     */
    public PostMessage(messageName: string, data?: MessageData, binary?: ArrayBuffer): void {
        if (this.disposed) return;
        this.send(this.createEnvelope(messageName, data, binary));
    }

    /**
     * Stops calling `handler` for `messageName`.
     * @param messageName The message name.
     * @param handler The handler given to {@link FrameMessageBus.OnMessage}.
     */
    public RemoveHandler<TData extends MessageData>(messageName: string, handler: MessageHandler<TData>): void {
        const handlersOfName: Set<MessageHandler> | undefined = this.handlers.get(messageName);
        if (handlersOfName == null) return;
        handlersOfName.delete(handler as MessageHandler);
        if (handlersOfName.size === 0) this.handlers.delete(messageName);
    }

    /** Removes every handler. */
    public ResetHandlers(): void {
        this.handlers.clear();
    }

    /**
     * Posts a request and resolves with the data of the reply that names its request id.
     * @param messageName The request's message name, for example `"demo:ping"`.
     * @param data The request payload, if any.
     * @param timeoutMilliseconds How long to wait for the reply. Default 5000 ms.
     * @returns The reply's data.
     */
    public Request<TReply extends MessageData>(messageName: string, data?: MessageData, timeoutMilliseconds: number = DEFAULT_REQUEST_TIMEOUT_MILLISECONDS): Promise<TReply> {
        if (this.disposed) return Promise.reject(new Error(`Request "${messageName}" was made after the bus was disposed.`));
        const requestId: number = this.nextRequestId++;
        const envelope: MessageEnvelope = this.createEnvelope(messageName, data);
        envelope.requestId = requestId;
        const replyPromise = new Promise<TReply>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingRequests.delete(requestId);
                reject(new Error(`Request "${messageName}" got no reply within ${timeoutMilliseconds} ms.`));
            }, timeoutMilliseconds);
            this.pendingRequests.set(requestId, { resolve: resolve as (reply: MessageData) => void, reject, timer });
        });
        this.send(envelope);
        return replyPromise;
    }

    /** Removes the window listener and every handler, rejects pending requests and drops the queue. */
    public Dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.connected = false;
        this.clearReadyTimer();
        this.#hostWindow.removeEventListener("message", this.messageListener);
        this.handlers.clear();
        this.outboundQueue.length = 0;
        for (const pending of this.pendingRequests.values()) {
            clearTimeout(pending.timer);
            pending.reject(new Error("The message bus was disposed before the reply arrived."));
        }
        this.pendingRequests.clear();
    }

    /**
     * Accepts one window message: drops anything not from the frame's window at the game's origin, then handles the
     * handshake, replies and named messages.
     * @param event The window `message` event.
     */
    private handleWindowMessage(event: FrameMessageEvent): void {
        if (this.disposed) return;
        const frameWindow: FrameWindow | null = this.frame.contentWindow;
        if (frameWindow == null || event.source !== frameWindow) return;
        if (event.origin !== this.gameOrigin) return;
        if (!isMessageEnvelope(event.data)) return;
        const envelope: MessageEnvelope = event.data;
        if (envelope.message === BridgeMessage.LoadProgress && !this.connected && !this.heardFromGame) {
            this.heardEarlyProgress = true;
            if (!this.readyTimeoutReported) this.startReadyTimer(this.progressSilenceMilliseconds);
        } else {
            this.heardFromGame = true;
            this.clearReadyTimer();
        }
        if (envelope.message === BridgeMessage.Ready) {
            this.completeHandshake();
            return;
        }
        if (typeof envelope.replyTo === "number" && this.settleRequest(envelope)) return;
        this.dispatch(envelope);
    }

    /** Answers `bridge:ready` with `bridge:hello`, marks the bus connected and sends the queue in order. */
    private completeHandshake(): void {
        const helloEnvelope: MessageEnvelope = this.createEnvelope(BridgeMessage.Hello, { ...this.helloData, protocol: BRIDGE_PROTOCOL_VERSION });
        this.postToFrame(helloEnvelope, []);
        this.connected = true;
        const queued = this.outboundQueue.splice(0, this.outboundQueue.length);
        for (const item of queued) this.postToFrame(item.envelope, item.transfer);
        this.onConnected?.();
    }

    /**
     * Resolves the pending request a reply answers.
     * @param envelope The reply.
     * @returns True when a pending request took the reply.
     */
    private settleRequest(envelope: MessageEnvelope): boolean {
        const pending: PendingRequest | undefined = this.pendingRequests.get(envelope.replyTo as number);
        if (pending == null) return false;
        this.pendingRequests.delete(envelope.replyTo as number);
        clearTimeout(pending.timer);
        pending.resolve(envelope.data ?? null);
        return true;
    }

    /**
     * Calls the handlers of the envelope's name, each once. A handler that throws does not stop the others.
     * @param envelope The inbound message.
     */
    private dispatch(envelope: MessageEnvelope): void {
        const handlersOfName: Set<MessageHandler> | undefined = this.handlers.get(envelope.message);
        if (handlersOfName == null) return;
        const data: MessageData = envelope.data ?? null;
        for (const handler of [...handlersOfName]) {
            try {
                handler(data, envelope);
            } catch (error) {
                console.error(`A handler of "${envelope.message}" threw.`, error);
            }
        }
    }

    /**
     * Posts an envelope now when connected, or queues it until the handshake.
     * @param envelope The outbound message.
     */
    private send(envelope: MessageEnvelope): void {
        const transfer: Transferable[] = envelope.binary != null ? [envelope.binary] : [];
        if (!this.connected) {
            this.outboundQueue.push({ envelope, transfer });
            return;
        }
        this.postToFrame(envelope, transfer);
    }

    /**
     * Posts one envelope to the frame's current window at the game's origin.
     * @param envelope The outbound message.
     * @param transfer The buffers to transfer.
     */
    private postToFrame(envelope: MessageEnvelope, transfer: Transferable[]): void {
        const frameWindow: FrameWindow | null = this.frame.contentWindow;
        if (frameWindow == null) return;
        frameWindow.postMessage(envelope, this.gameOrigin, transfer);
    }

    /**
     * Builds an envelope, leaving out the fields that are not set.
     * @param messageName The message name.
     * @param data The payload, if any.
     * @param binary The raw bytes, if any.
     * @returns The envelope.
     */
    private createEnvelope(messageName: string, data?: MessageData, binary?: ArrayBuffer): MessageEnvelope {
        const envelope: MessageEnvelope = { source: MESSAGE_SOURCE_TAG, message: messageName };
        if (data !== undefined) envelope.data = data;
        if (binary != null) envelope.binary = binary;
        return envelope;
    }

    /** Reports the silent frame once (D15). The bus stays disconnected but keeps listening for a late handshake. */
    private reportReadyTimeout(): void {
        this.readyTimer = null;
        if (this.disposed || this.heardFromGame || this.readyTimeoutReported) return;
        this.readyTimeoutReported = true;
        this.onReadyTimeout?.();
    }

    /**
     * Starts (or restarts) the no-bridge timer.
     * @param milliseconds How long the frame may stay silent.
     */
    private startReadyTimer(milliseconds: number): void {
        this.clearReadyTimer();
        this.readyTimer = setTimeout(() => this.reportReadyTimeout(), milliseconds);
    }

    /** Cancels the no-bridge timer, if any. */
    private clearReadyTimer(): void {
        if (this.readyTimer == null) return;
        clearTimeout(this.readyTimer);
        this.readyTimer = null;
    }
}
