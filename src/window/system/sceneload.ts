import { BridgeMessage } from "../../messaging/protocol.ts";
import type { MessageData, MessageHandler } from "../../messaging/protocol.ts";

/**
 * Scene changes on the Generic game platform (D16).
 *
 * A scene URL is a game page, optionally with a start level: `…/game/index.html?level=<LevelName>`. Levels are optional.
 * When a scene URL names a level of the page the frame already shows and the bridge is connected, the frame is kept: the
 * host posts `bridge:open-level` with `{ level: <LevelName> }` and waits for `bridge:level-changed`. A scene URL with no
 * level, one on another page, or a game with no bridge (D15) remounts the frame — so a game without levels needs no code.
 *
 * Plain TypeScript with no React or DOM imports, so the feature tests run it in Node.
 */

/** The query parameter that names the start level in a scene URL (`game/index.html?level=Level02`). */
export const LEVEL_QUERY_PARAMETER: string = "level";

/** How long an in-place level change may take before the frame is remounted instead, in milliseconds. */
export const LEVEL_CHANGE_TIMEOUT_MILLISECONDS: number = 30000;

/** A percent-encoded slash in a query string. */
const ENCODED_SLASH_PATTERN: RegExp = /%2F/gi;

/** The message a game posts to ask the host for another scene. Data: {@link SceneLoadRequest}. */
export const SCENE_LOAD_MESSAGE: string = "SceneLoad";

/** The fields of a `SceneLoad` request the host reads. */
export interface SceneLoadRequest {
    /** The destination scene URL, absolute or relative to the current scene URL. */
    sceneUrl?: string;
    /** The destination level of the current game page, for example `"Level02"`. */
    level?: string;
}

/** A scene URL split into the export it belongs to and the level it starts. */
export interface ParsedSceneUrl {
    /** The export's page without query or hash, for example `"http://localhost:8974/index.html"`. */
    exportUrl: string;
    /** The start level, or null when the URL names none. */
    level: string | null;
}

/** The part of a message bus the scene changer uses. */
export interface SceneChangeBus {
    /** Posts a message to the game. */
    PostMessage(messageName: string, data?: MessageData): void;
    /** Subscribes to a message from the game. */
    OnMessage<TData extends MessageData>(messageName: string, handler: MessageHandler<TData>): void;
    /** Unsubscribes from a message from the game. */
    RemoveHandler<TData extends MessageData>(messageName: string, handler: MessageHandler<TData>): void;
}

/** What a {@link SceneChanger} is built from. */
export interface SceneChangerOptions {
    /** The bus to the game in the frame. */
    bus: SceneChangeBus;
    /** The scene URL the frame shows now (absolute). */
    getCurrentSceneUrl: () => string;
    /** True while the game has completed the bridge handshake. */
    isBridgeConnected: () => boolean;
    /** Remounts the frame with a new scene URL (raises the viewer's generation). */
    remount: (sceneUrl: string) => void;
    /** Called when an in-place level change starts, with the level asked for (the viewer shows its splash). */
    onLevelChangeStarted?: (level: string) => void;
    /** Called after a level changed in place, with the scene URL that now describes the frame. */
    onSceneChanged?: (sceneUrl: string) => void;
    /** The page URL relative scene URLs resolve against. */
    baseUrl: string;
    /** How long an in-place change may take before the frame is remounted. Default 30 s. */
    levelChangeTimeoutMilliseconds?: number;
    /** The query parameter that names the level. Default {@link LEVEL_QUERY_PARAMETER}. */
    levelParameter?: string;
}

/** An in-place level change waiting for `bridge:level-changed`. */
interface PendingLevelChange {
    /** The level asked for. */
    level: string;
    /** The scene URL asked for. */
    sceneUrl: string;
    /** Settles the change with the loaded level. */
    resolve: (level: string) => void;
    /** Rejects the change. */
    reject: (reason: Error) => void;
    /** The timer that falls back to a remount. */
    timer: ReturnType<typeof setTimeout>;
}

/**
 * Splits a scene URL into its export page and its start level.
 * @param sceneUrl The scene URL, absolute or relative.
 * @param baseUrl The URL relative scene URLs resolve against.
 * @param levelParameter The query parameter that names the level.
 * @returns The export page and the level.
 */
export function parseSceneUrl(sceneUrl: string, baseUrl: string, levelParameter: string = LEVEL_QUERY_PARAMETER): ParsedSceneUrl {
    const url: URL = new URL(sceneUrl, baseUrl);
    const level: string | null = url.searchParams.get(levelParameter);
    return { exportUrl: url.origin + url.pathname, level: level != null && level !== "" ? level : null };
}

/**
 * Builds the scene URL of another level of an export: the export page with the level parameter set.
 * @param sceneUrl Any scene URL of the export.
 * @param level The level to start.
 * @param baseUrl The URL relative scene URLs resolve against.
 * @param levelParameter The query parameter that names the level.
 * @returns The absolute scene URL.
 */
export function withLevel(sceneUrl: string, level: string, baseUrl: string, levelParameter: string = LEVEL_QUERY_PARAMETER): string {
    const url: URL = new URL(sceneUrl, baseUrl);
    url.searchParams.set(levelParameter, level);
    // Keep slashes readable when a scene is named by its path (`?level=worlds/Level02`).
    url.search = url.search.replace(ENCODED_SLASH_PATTERN, "/");
    return url.href;
}

/**
 * Decides how each scene change happens — in place over the bridge, or by remounting the frame — and tracks level
 * changes the game makes on its own.
 */
export class SceneChanger {
    /** The scene changer's settings. */
    private readonly options: SceneChangerOptions;
    /** The query parameter that names the level. */
    private readonly levelParameter: string;
    /** The bound `bridge:level-changed` handler. */
    private readonly levelChangedHandler: MessageHandler;
    /** The in-place change in flight, if any. */
    private pendingChange: PendingLevelChange | null = null;

    /**
     * Creates the changer and starts listening for `bridge:level-changed`.
     * @param options The bus, the current scene, the remount callback and the settings.
     */
    constructor(options: SceneChangerOptions) {
        this.options = options;
        this.levelParameter = options.levelParameter ?? LEVEL_QUERY_PARAMETER;
        this.levelChangedHandler = (data: MessageData): void => this.handleLevelChanged(data);
        options.bus.OnMessage(BridgeMessage.LevelChanged, this.levelChangedHandler);
    }

    /**
     * Turns a `SceneLoad` request into an absolute scene URL: its `sceneUrl`, else its `level` in the current export.
     * @param request The request data.
     * @returns The scene URL, or null when the request names neither.
     */
    public resolveRequest(request: SceneLoadRequest | null): string | null {
        if (request == null) return null;
        const currentSceneUrl: string = this.options.getCurrentSceneUrl();
        if (typeof request.sceneUrl === "string" && request.sceneUrl !== "") {
            return new URL(request.sceneUrl, new URL(currentSceneUrl, this.options.baseUrl)).href;
        }
        if (typeof request.level === "string" && request.level !== "") {
            return withLevel(currentSceneUrl, request.level, this.options.baseUrl, this.levelParameter);
        }
        return null;
    }

    /**
     * Changes the scene: in place when the destination is a level of the current export and the bridge is connected,
     * otherwise by remounting the frame.
     * @param sceneUrl The destination scene URL.
     * @returns Resolves with the destination level (or the URL when it names no level) once the change is under way
     *          (remount) or done (in place). Rejects when an in-place change times out; the frame is then remounted.
     */
    public requestScene(sceneUrl: string): Promise<string> {
        const target: ParsedSceneUrl = parseSceneUrl(sceneUrl, this.options.baseUrl, this.levelParameter);
        const current: ParsedSceneUrl = parseSceneUrl(this.options.getCurrentSceneUrl(), this.options.baseUrl, this.levelParameter);
        const sameExport: boolean = target.exportUrl === current.exportUrl;
        if (!sameExport || target.level == null || !this.options.isBridgeConnected()) {
            this.options.remount(new URL(sceneUrl, this.options.baseUrl).href);
            return Promise.resolve(target.level ?? sceneUrl);
        }
        return this.openLevelInPlace(target.level, new URL(sceneUrl, this.options.baseUrl).href);
    }

    /** Stops listening and rejects an in-place change in flight. */
    public dispose(): void {
        this.options.bus.RemoveHandler(BridgeMessage.LevelChanged, this.levelChangedHandler);
        if (this.pendingChange == null) return;
        clearTimeout(this.pendingChange.timer);
        this.pendingChange.reject(new Error("The scene changer was disposed before the level loaded."));
        this.pendingChange = null;
    }

    /**
     * Posts `bridge:open-level` and waits for `bridge:level-changed`; remounts when the game takes too long.
     * @param level The level to open.
     * @param sceneUrl The scene URL that names it.
     * @returns Resolves with the loaded level.
     */
    private openLevelInPlace(level: string, sceneUrl: string): Promise<string> {
        this.pendingChange?.reject(new Error("A newer scene change replaced this one."));
        if (this.pendingChange != null) clearTimeout(this.pendingChange.timer);
        const timeoutMilliseconds: number = this.options.levelChangeTimeoutMilliseconds ?? LEVEL_CHANGE_TIMEOUT_MILLISECONDS;
        const changePromise = new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingChange = null;
                this.options.remount(sceneUrl);
                reject(new Error(`Level ${level} did not report loading within ${timeoutMilliseconds} ms; the frame was remounted.`));
            }, timeoutMilliseconds);
            this.pendingChange = { level, sceneUrl, resolve, reject, timer };
        });
        this.options.onLevelChangeStarted?.(level);
        this.options.bus.PostMessage(BridgeMessage.OpenLevel, { level });
        return changePromise;
    }

    /**
     * Settles the change in flight and records the frame's new scene URL, also for level changes the game made itself.
     * @param data The `bridge:level-changed` data: `{ level }`.
     */
    private handleLevelChanged(data: MessageData): void {
        const level: MessageData | undefined = data != null && typeof data === "object" && !Array.isArray(data) ? data.level : undefined;
        if (typeof level !== "string" || level === "") return;
        const sceneUrl: string = withLevel(this.options.getCurrentSceneUrl(), level, this.options.baseUrl, this.levelParameter);
        this.options.onSceneChanged?.(sceneUrl);
        const pending: PendingLevelChange | null = this.pendingChange;
        if (pending == null) return;
        this.pendingChange = null;
        clearTimeout(pending.timer);
        pending.resolve(level);
    }
}
