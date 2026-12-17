/**
 * The game side of the codewrx message bridge, for any HTML game that runs in the starter's game frame — a Phaser or
 * PixiJS game, or plain canvas code. Include it with one classic script tag before the game's own code:
 *
 *     <script src="/codewrx-bridge.js"></script>
 *
 * It defines `window.CodewrxBridge` and speaks exactly the envelope and handshake of `src/messaging/protocol.ts`:
 * every message is `{ source: "eventbus", message, data?, binary?, requestId?, replyTo? }`; the game posts
 * `bridge:ready { protocol }` (repeated every 500 ms, at most 20 times) until the host answers `bridge:hello
 * { protocol, gameMode, auxiliaryData }`. Before that answer the only message sent is `bridge:ready`; everything else the
 * game posts is held and sent in posting order right after it. From the answer on, the bridge accepts messages only from
 * the parent window at the host's origin, and posts only to that origin (never `"*"`).
 *
 * Opened on its own (no parent frame), every call is a no-op and the game still runs.
 *
 * Dependency-free and build-free on purpose, so the same file works for a Vite-built game page, a hand-written page and
 * a game that loads its library from a CDN.
 */
(function installCodewrxBridge() {
    "use strict";

    /** Tag every bridge message carries, so unrelated window messages are ignored. Matches `MESSAGE_SOURCE_TAG`. */
    const MESSAGE_SOURCE_TAG = "eventbus";

    /** Version of the bridge handshake. Matches `BRIDGE_PROTOCOL_VERSION` in `src/messaging/protocol.ts`. */
    const BRIDGE_PROTOCOL_VERSION = 1;

    /** Message names the bridge itself uses (the same values as `BridgeMessage` in protocol.ts). */
    const BridgeMessage = Object.freeze({
        Ready: "bridge:ready",
        Hello: "bridge:hello",
        LoadProgress: "OnLoadProgress",
        LoadComplete: "OnLoadComplete",
        Exit: "bridge:exit",
        PointerLock: "bridge:pointer-lock",
        OpenLevel: "bridge:open-level",
        LevelChanged: "bridge:level-changed",
    });

    /** How often `bridge:ready` is repeated until the host answers, in milliseconds. */
    const READY_RETRY_MILLISECONDS = 500;

    /** How many times `bridge:ready` is sent before the bridge gives up and the game plays on its own. */
    const READY_MAX_ATTEMPTS = 20;

    /** How long {@link CodewrxBridge.request} waits for a reply when no timeout is given, in milliseconds. */
    const DEFAULT_REQUEST_TIMEOUT_MILLISECONDS = 5000;

    /** The lowest load progress, in percent. */
    const MIN_PROGRESS_PERCENT = 0;

    /** The highest load progress, in percent. */
    const MAX_PROGRESS_PERCENT = 100;

    /**
     * @typedef {object} MessageEnvelope One message on the wire, in either direction.
     * @property {"eventbus"} source Always {@link MESSAGE_SOURCE_TAG}.
     * @property {string} message The message name, for example `"game:score"`.
     * @property {unknown} [data] The JSON payload, when the message carries one.
     * @property {ArrayBuffer} [binary] Raw bytes sent beside the payload (transferred).
     * @property {number} [requestId] Set on a request; the reply repeats it in `replyTo`.
     * @property {number} [replyTo] Set on a reply: the `requestId` it answers.
     */

    /**
     * @callback MessageHandler Receives one named message from the host.
     * @param {unknown} data The message data, or null when it carries none.
     * @param {MessageEnvelope} envelope The whole envelope (for `requestId`, `binary`).
     * @returns {void}
     */

    /**
     * @typedef {object} PendingRequest A request waiting for its reply.
     * @property {(data: unknown) => void} resolve Settles the request with the reply's data.
     * @property {(reason: Error) => void} reject Rejects the request.
     * @property {ReturnType<typeof setTimeout>} timer Rejects the request when no reply comes.
     */

    /**
     * Checks that a posted value is a bridge envelope: an object tagged {@link MESSAGE_SOURCE_TAG} with a string name.
     * @param {unknown} value The posted value.
     * @returns {boolean} True for a bridge envelope.
     */
    function isMessageEnvelope(value) {
        if (value == null || typeof value !== "object") return false;
        return value.source === MESSAGE_SOURCE_TAG && typeof value.message === "string";
    }

    /**
     * Keeps a load progress value inside 0–100 percent.
     * @param {number} percent The reported progress.
     * @returns {number} The clamped progress (0 for a value that is not a number).
     */
    function clampProgress(percent) {
        if (typeof percent !== "number" || Number.isNaN(percent)) return MIN_PROGRESS_PERCENT;
        return Math.min(MAX_PROGRESS_PERCENT, Math.max(MIN_PROGRESS_PERCENT, percent));
    }

    /**
     * Whether this page runs inside a frame, so there is a host to talk to.
     * @returns {boolean} True when the page has a parent window other than itself.
     */
    function hasParentFrame() {
        return window.parent != null && window.parent !== window;
    }

    /**
     * The origin of the page that embeds the game, used only for `bridge:ready` (before the host has answered). It is
     * read the way the host's mock game reads it, so the first post never targets `"*"`.
     * @returns {string} The parent's origin, or this page's origin when it cannot be read.
     */
    function guessParentOrigin() {
        const ancestorOrigins = window.location.ancestorOrigins;
        if (ancestorOrigins != null && ancestorOrigins.length > 0) return ancestorOrigins[0];
        const referrer = window.document != null ? window.document.referrer : "";
        if (typeof referrer === "string" && referrer !== "") {
            try {
                return new URL(referrer).origin;
            } catch {
                // A referrer that is not a URL falls through to this page's own origin.
            }
        }
        return window.location.origin;
    }

    /** The game side of the bridge. One instance, exposed as `window.CodewrxBridge`. */
    class CodewrxBridge {
        /** The handshake version this script speaks. */
        protocol = BRIDGE_PROTOCOL_VERSION;
        /** @type {string | null} The game mode the host sent in `bridge:hello`, or null before it (or with no host). */
        gameMode = null;
        /** @type {unknown} The auxiliary data the host sent in `bridge:hello`, or null before it (or with no host). */
        auxiliaryData = null;
        /** @type {boolean} True once the host has answered `bridge:ready`. */
        isConnected = false;
        /** @type {boolean} True while the host lets the game hold the pointer and the keyboard (no menu over it). */
        pointerLockWanted = true;

        /** @type {string | null} The host's origin, recorded from its `bridge:hello`. */
        #hostOrigin = null;
        /** @type {boolean} True once {@link CodewrxBridge.start} has run. */
        #started = false;
        /** @type {number} How many times `bridge:ready` was sent. */
        #readyAttempts = 0;
        /** @type {ReturnType<typeof setInterval> | null} The `bridge:ready` repeat timer. */
        #readyTimer = null;
        /** @type {Map<string, Set<MessageHandler>>} Handlers by message name. */
        #handlers = new Map();
        /** @type {Set<(wanted: boolean) => void>} The `bridge:pointer-lock` hooks. */
        #pointerLockHandlers = new Set();
        /** @type {Array<{ envelope: MessageEnvelope, transfer: Transferable[] }>} Posts held until `bridge:hello`. */
        #heldPosts = [];
        /** @type {Map<number, PendingRequest>} Requests waiting for replies, by request id. */
        #pendingRequests = new Map();
        /** @type {number} The id the next request gets. */
        #nextRequestId = 1;
        /** @type {Array<(connected: boolean) => void>} Settles the promises {@link CodewrxBridge.start} returned. */
        #startWaiters = [];

        /**
         * Starts the handshake: listens for the host and posts `bridge:ready` to the parent frame, repeated every 500 ms
         * (at most 20 times) until `bridge:hello` arrives. Calling it again returns the same answer.
         * @param {{ onConnected?: (bridge: CodewrxBridge) => void }} [options] `onConnected` runs once the host answers.
         * @returns {Promise<boolean>} Resolves true once the host answers, false with no host or when it never answers.
         */
        start(options = {}) {
            const connectedPromise = new Promise((resolve) => this.#startWaiters.push(resolve));
            const onConnected = options.onConnected;
            if (onConnected != null) {
                connectedPromise.then((connected) => {
                    if (connected) onConnected(this);
                });
            }
            if (this.isConnected) this.#settleStartWaiters(true);
            if (this.#started) return connectedPromise;
            this.#started = true;
            if (!hasParentFrame()) {
                this.#settleStartWaiters(false);
                return connectedPromise;
            }
            window.addEventListener("message", (event) => this.#handleWindowMessage(event));
            this.#postReady();
            this.#readyTimer = setInterval(() => this.#postReady(), READY_RETRY_MILLISECONDS);
            return connectedPromise;
        }

        /**
         * Reports load progress to the host's loading screen (`OnLoadProgress`).
         * @param {number} percent Progress from 0 to 100; values outside are clamped.
         * @param {string} [message] A short status line, for example `"Loading sprites"`.
         */
        progress(percent, message) {
            const data = { progress: clampProgress(percent) };
            if (message != null) data.message = String(message);
            this.post(BridgeMessage.LoadProgress, data);
        }

        /** Tells the host the game is ready to be shown (`OnLoadComplete`), which lifts the host's splash. */
        complete() {
            this.post(BridgeMessage.LoadComplete);
        }

        /**
         * Tells the host the game ended (`bridge:exit`).
         * @param {number} code The exit code (0 for a normal end).
         * @param {string} message Why the game ended.
         */
        exit(code, message) {
            this.post(BridgeMessage.Exit, { code, message });
        }

        /**
         * Posts a message to the host. Before the handshake it is held and sent, in order, right after it.
         * Post discrete events only (a score change, a level end) — never a value that changes every frame.
         * @param {string} messageName The message name, for example `"game:score"`.
         * @param {unknown} [data] The JSON payload, if any.
         * @param {ArrayBuffer} [binary] Raw bytes, transferred: the caller's buffer is detached.
         */
        post(messageName, data, binary) {
            if (!hasParentFrame()) return;
            this.#send(this.#createEnvelope(messageName, data, binary));
        }

        /**
         * Answers a request the host made with `GameManager.EventBus.Request` (a message carrying a `requestId`).
         * @param {MessageEnvelope} requestEnvelope The request's envelope, as the handler received it.
         * @param {unknown} [data] The reply's payload.
         * @param {ArrayBuffer} [binary] Raw bytes, transferred.
         */
        reply(requestEnvelope, data, binary) {
            if (!hasParentFrame() || requestEnvelope == null || typeof requestEnvelope.requestId !== "number") return;
            const envelope = this.#createEnvelope(requestEnvelope.message, data, binary);
            envelope.replyTo = requestEnvelope.requestId;
            this.#send(envelope);
        }

        /**
         * Calls `handler` for every message named `messageName` from the host.
         * @param {string} messageName The message name, for example `"bridge:open-level"`.
         * @param {MessageHandler} handler Receives the data and the whole envelope.
         */
        on(messageName, handler) {
            let handlersOfName = this.#handlers.get(messageName);
            if (handlersOfName == null) {
                handlersOfName = new Set();
                this.#handlers.set(messageName, handlersOfName);
            }
            handlersOfName.add(handler);
        }

        /**
         * Stops calling `handler` for `messageName`.
         * @param {string} messageName The message name.
         * @param {MessageHandler} handler The handler given to {@link CodewrxBridge.on}.
         */
        off(messageName, handler) {
            const handlersOfName = this.#handlers.get(messageName);
            if (handlersOfName == null) return;
            handlersOfName.delete(handler);
            if (handlersOfName.size === 0) this.#handlers.delete(messageName);
        }

        /**
         * Posts a request and resolves with the data of the host's reply that names its request id.
         * @param {string} messageName The request's message name.
         * @param {unknown} [data] The request payload, if any.
         * @param {number} [timeoutMilliseconds] How long to wait for the reply. Default 5000 ms.
         * @returns {Promise<unknown>} The reply's data.
         * @throws {Error} Through the promise: when no reply comes in time, or when there is no host.
         */
        request(messageName, data, timeoutMilliseconds = DEFAULT_REQUEST_TIMEOUT_MILLISECONDS) {
            if (!hasParentFrame()) return Promise.reject(new Error(`Request "${messageName}" has no host to answer it.`));
            const requestId = this.#nextRequestId++;
            const envelope = this.#createEnvelope(messageName, data);
            envelope.requestId = requestId;
            const replyPromise = new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    this.#pendingRequests.delete(requestId);
                    reject(new Error(`Request "${messageName}" got no reply within ${timeoutMilliseconds} ms.`));
                }, timeoutMilliseconds);
                this.#pendingRequests.set(requestId, { resolve, reject, timer });
            });
            this.#send(envelope);
            return replyPromise;
        }

        /**
         * Registers a hook for `bridge:pointer-lock`: the host sends `wanted: false` when its menu opens over the game
         * and `wanted: true` when it closes. The bridge already lets go of a held pointer lock; the hook is where the
         * game stops (and resumes) handling keys.
         * @param {(wanted: boolean) => void} handler Receives whether the game may hold the pointer and keyboard.
         * @returns {() => void} Removes the hook.
         */
        onPointerLock(handler) {
            this.#pointerLockHandlers.add(handler);
            return () => this.#pointerLockHandlers.delete(handler);
        }

        /** Posts `bridge:ready`, until the host answers or the attempts run out. */
        #postReady() {
            if (this.isConnected || this.#readyAttempts >= READY_MAX_ATTEMPTS) {
                this.#stopReadyTimer();
                if (!this.isConnected) this.#settleStartWaiters(false);
                return;
            }
            this.#readyAttempts += 1;
            const readyEnvelope = this.#createEnvelope(BridgeMessage.Ready, { protocol: BRIDGE_PROTOCOL_VERSION });
            window.parent.postMessage(readyEnvelope, guessParentOrigin());
        }

        /** Stops repeating `bridge:ready`. */
        #stopReadyTimer() {
            if (this.#readyTimer == null) return;
            clearInterval(this.#readyTimer);
            this.#readyTimer = null;
        }

        /**
         * Accepts one window message. Before the handshake only a `bridge:hello` from the parent counts; after it, only
         * envelopes from the parent at the host's origin. Replies settle requests; the rest go to their handlers.
         * @param {MessageEvent} event The window `message` event.
         */
        #handleWindowMessage(event) {
            if (event.source !== window.parent || !isMessageEnvelope(event.data)) return;
            const envelope = event.data;
            if (!this.isConnected) {
                if (envelope.message === BridgeMessage.Hello) this.#completeHandshake(envelope, event.origin);
                return;
            }
            if (event.origin !== this.#hostOrigin) return;
            if (typeof envelope.replyTo === "number" && this.#settleRequest(envelope)) return;
            if (envelope.message === BridgeMessage.PointerLock) this.#applyPointerLock(envelope.data);
            this.#dispatch(envelope);
        }

        /**
         * Records the host's answer, sends the held posts in order and settles {@link CodewrxBridge.start}.
         * @param {MessageEnvelope} helloEnvelope The `bridge:hello` envelope.
         * @param {string} hostOrigin The origin the answer came from.
         */
        #completeHandshake(helloEnvelope, hostOrigin) {
            const hello = helloEnvelope.data != null && typeof helloEnvelope.data === "object" ? helloEnvelope.data : {};
            this.#hostOrigin = hostOrigin;
            this.gameMode = typeof hello.gameMode === "string" ? hello.gameMode : null;
            this.auxiliaryData = hello.auxiliaryData ?? null;
            this.isConnected = true;
            this.#stopReadyTimer();
            const heldPosts = this.#heldPosts.splice(0, this.#heldPosts.length);
            for (const heldPost of heldPosts) this.#postToHost(heldPost.envelope, heldPost.transfer);
            this.#settleStartWaiters(true);
            this.#dispatch(helloEnvelope);
        }

        /**
         * Follows the host's pointer-lock wish: lets go of a held pointer lock when it is not wanted, then calls the hooks.
         * @param {unknown} data The message data, `{ wanted: boolean }`.
         */
        #applyPointerLock(data) {
            this.pointerLockWanted = data == null || data.wanted !== false;
            const document = window.document;
            if (!this.pointerLockWanted && document != null && document.pointerLockElement != null) document.exitPointerLock();
            for (const handler of [...this.#pointerLockHandlers]) this.#callSafely("bridge:pointer-lock", () => handler(this.pointerLockWanted));
        }

        /**
         * Resolves the pending request a reply answers.
         * @param {MessageEnvelope} envelope The reply.
         * @returns {boolean} True when a pending request took the reply.
         */
        #settleRequest(envelope) {
            const pending = this.#pendingRequests.get(envelope.replyTo);
            if (pending == null) return false;
            this.#pendingRequests.delete(envelope.replyTo);
            clearTimeout(pending.timer);
            pending.resolve(envelope.data ?? null);
            return true;
        }

        /**
         * Calls the handlers of the envelope's name, each once. A handler that throws does not stop the others.
         * @param {MessageEnvelope} envelope The inbound message.
         */
        #dispatch(envelope) {
            const handlersOfName = this.#handlers.get(envelope.message);
            if (handlersOfName == null) return;
            const data = envelope.data ?? null;
            for (const handler of [...handlersOfName]) this.#callSafely(envelope.message, () => handler(data, envelope));
        }

        /**
         * Runs one handler, reporting (not rethrowing) what it throws.
         * @param {string} messageName The message the handler is for, named in the report.
         * @param {() => void} callHandler Calls the handler.
         */
        #callSafely(messageName, callHandler) {
            try {
                callHandler();
            } catch (error) {
                console.error(`CodewrxBridge: a handler of "${messageName}" threw.`, error);
            }
        }

        /**
         * Posts an envelope now when connected, or holds it until the handshake.
         * @param {MessageEnvelope} envelope The outbound message.
         */
        #send(envelope) {
            const transfer = envelope.binary != null ? [envelope.binary] : [];
            if (!this.isConnected) {
                this.#heldPosts.push({ envelope, transfer });
                return;
            }
            this.#postToHost(envelope, transfer);
        }

        /**
         * Posts one envelope to the parent window at the host's origin.
         * @param {MessageEnvelope} envelope The outbound message.
         * @param {Transferable[]} transfer The buffers to transfer.
         */
        #postToHost(envelope, transfer) {
            window.parent.postMessage(envelope, this.#hostOrigin, transfer);
        }

        /**
         * Settles every promise {@link CodewrxBridge.start} has returned so far.
         * @param {boolean} connected Whether the host answered.
         */
        #settleStartWaiters(connected) {
            const waiters = this.#startWaiters.splice(0, this.#startWaiters.length);
            for (const settle of waiters) settle(connected);
        }

        /**
         * Builds an envelope, leaving out the fields that are not set.
         * @param {string} messageName The message name.
         * @param {unknown} [data] The payload, if any.
         * @param {ArrayBuffer} [binary] The raw bytes, if any.
         * @returns {MessageEnvelope} The envelope.
         */
        #createEnvelope(messageName, data, binary) {
            const envelope = { source: MESSAGE_SOURCE_TAG, message: messageName };
            if (data !== undefined) envelope.data = data;
            if (binary != null) envelope.binary = binary;
            return envelope;
        }
    }

    if (window.CodewrxBridge != null) return;
    window.CodewrxBridge = new CodewrxBridge();
})();
