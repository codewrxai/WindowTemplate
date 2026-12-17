import type { MessageBus, MessageData, MessageHandler } from "../messaging/protocol.ts";

/**
 * Engine-free game globals for the Generic game platform. The game itself runs in the frame; this is the host
 * page's side: the bus to the game, a small global state bag, navigation and scene requests for React chrome code.
 */

/** Where {@link GameManager.LoadGameState} and {@link GameManager.SaveGameState} keep the state. */
export const StorageType = {
    /** `localStorage`: kept across sessions. */
    Local: 0,
    /** `sessionStorage`: kept for this tab only. */
    Session: 1,
} as const;

/** One of the {@link StorageType} values. */
export type StorageKind = typeof StorageType[keyof typeof StorageType];

/** Navigates the host app: the React router adapter's navigate function. */
export type NavigationHook = (path: string, state?: { [key: string]: unknown }) => void;

/** Changes the scene on /play: in place over the bridge or by remounting the frame. Resolves with the level. */
export type SceneRequestHandler = (sceneUrl: string) => Promise<string>;

/** Receives a status line for the splash screen. */
export type ProgressStatusListener = (status: string) => void;

/** The storage key of the saved global state. */
const GLOBAL_STATE_STORAGE_KEY: string = "GlobalGameState";

/**
 * The bus used while no game frame is mounted: posts go nowhere and requests fail at once, so chrome code never has
 * to check for a missing bus.
 */
class DisconnectedMessageBus implements MessageBus {
    /** Ignores the subscription: no game is mounted. */
    public OnMessage<TData extends MessageData>(_messageName: string, _handler: MessageHandler<TData>): void { }
    /** Drops the post: no game is mounted. */
    public PostMessage(_messageName: string, _data?: MessageData, _binary?: ArrayBuffer): void { }
    /** Nothing to remove. */
    public RemoveHandler<TData extends MessageData>(_messageName: string, _handler: MessageHandler<TData>): void { }
    /** Nothing to reset. */
    public ResetHandlers(): void { }
    /**
     * Fails at once: no game is mounted to answer.
     * @param messageName The request's name, for the error message.
     * @returns A rejected promise.
     */
    public Request<TReply extends MessageData>(messageName: string): Promise<TReply> {
        return Promise.reject(new Error(`No game is mounted to answer "${messageName}".`));
    }
    /** Nothing to dispose. */
    public Dispose(): void { }
}

/** The host page's game globals. Every member is static. */
export default class GameManager {
    /** The bus to the mounted game, or null when none is mounted. */
    private static attachedBus: MessageBus | null = null;
    /** The bus returned while no game is mounted. */
    private static readonly disconnectedBus: MessageBus = new DisconnectedMessageBus();
    /** The global state bag. */
    private static globalState: { [key: string]: unknown } = {};
    /** The router adapter's navigate function, set while /play is mounted. */
    private static navigationHook: NavigationHook | null = null;
    /** The mounted viewer's scene change handler. */
    private static sceneRequestHandler: SceneRequestHandler | null = null;
    /** The /play route's remount function (raises the viewer's generation). */
    private static sceneRemountHook: ((sceneUrl: string) => void) | null = null;
    /** The splash screens listening for status lines. */
    private static readonly progressStatusListeners: Set<ProgressStatusListener> = new Set();

    /**
     * The message bus to the game in the frame (`FrameMessageBus`). While no game is mounted, a bus that drops posts and
     * fails requests. The API is the Babylon Toolkit EventBus API plus `Request`.
     * @example
     * GameManager.EventBus.OnMessage("game:score", (data) => updateScore(data));
     * const reply = await GameManager.EventBus.Request("demo:ping");
     */
    public static get EventBus(): MessageBus {
        return GameManager.attachedBus ?? GameManager.disconnectedBus;
    }

    /** Sets the bus the mounted viewer created, or null when it unmounts. */
    public static set EventBus(bus: MessageBus | null) {
        GameManager.attachedBus = bus;
    }

    /** The global state bag shared by the host page's code. Not sent to the game. */
    public static get GlobalState(): { [key: string]: unknown } {
        return GameManager.globalState;
    }

    /**
     * Loads the global state bag from storage, replacing the one in memory when a saved one exists.
     * @param storage Local or session storage.
     */
    public static LoadGameState(storage: StorageKind): void {
        const store: Storage = storage === StorageType.Local ? localStorage : sessionStorage;
        const savedState: string | null = store.getItem(GLOBAL_STATE_STORAGE_KEY);
        if (savedState != null) GameManager.globalState = JSON.parse(savedState);
    }

    /**
     * Saves the global state bag to storage.
     * @param storage Local or session storage.
     */
    public static SaveGameState(storage: StorageKind): void {
        const store: Storage = storage === StorageType.Local ? localStorage : sessionStorage;
        store.setItem(GLOBAL_STATE_STORAGE_KEY, JSON.stringify(GameManager.globalState));
    }

    /** Empties the global state bag. */
    public static ResetGameState(): void {
        GameManager.globalState = {};
    }

    /**
     * Navigates the host app, for example back to Home.
     * @param path The app path, for example `"/"`.
     * @param state Navigation state, for example `{ sceneUrl, reloadPage: false }`.
     */
    public static NavigateTo(path: string, state?: { [key: string]: unknown }): void {
        if (GameManager.navigationHook == null) {
            console.warn(`GameManager.NavigateTo("${path}") was called before the router adapter registered its hook.`);
            return;
        }
        GameManager.navigationHook(path, state);
    }

    /**
     * Registers the router adapter's navigate function. Called by `src/routing/adapter.tsx`.
     * @param hook The navigate function.
     */
    public static SetReactNavigationHook(hook: NavigationHook): void {
        GameManager.navigationHook = hook;
    }

    /** Unregisters the router adapter's navigate function. */
    public static DeleteReactNavigationHook(): void {
        GameManager.navigationHook = null;
    }

    /**
     * Changes the scene on /play (D16): in place when the scene is a level of the game page in the frame and the bridge is
     * connected, otherwise by remounting the frame.
     * @param sceneUrl The destination scene URL (`…/index.html?scene=<SceneName>`).
     * @returns Resolves with the destination level.
     */
    public static RequestScene(sceneUrl: string): Promise<string> {
        if (GameManager.sceneRequestHandler != null) return GameManager.sceneRequestHandler(sceneUrl);
        GameManager.RemountScene(sceneUrl);
        return Promise.resolve(sceneUrl);
    }

    /**
     * Registers the mounted viewer's scene change handler, or null when it unmounts.
     * @param handler The handler.
     */
    public static SetSceneRequestHandler(handler: SceneRequestHandler | null): void {
        GameManager.sceneRequestHandler = handler;
    }

    /**
     * Remounts the frame with a new scene URL. Does nothing when /play is not mounted.
     * @param sceneUrl The scene URL the new frame loads.
     */
    public static RemountScene(sceneUrl: string): void {
        GameManager.sceneRemountHook?.(sceneUrl);
    }

    /**
     * Registers the /play route's remount function, or null when the route unmounts.
     * @param hook The remount function.
     */
    public static SetSceneRemountHook(hook: ((sceneUrl: string) => void) | null): void {
        GameManager.sceneRemountHook = hook;
    }

    /**
     * Shows a status line on the splash screen, for host-side work the game does not report.
     * @param status The status text.
     */
    public static PostProgressStatus(status: string): void {
        for (const listener of GameManager.progressStatusListeners) listener(status);
    }

    /**
     * Listens for {@link GameManager.PostProgressStatus} lines. Used by the splash screen.
     * @param listener Receives each status line.
     * @returns Removes the listener.
     */
    public static AddProgressStatusListener(listener: ProgressStatusListener): () => void {
        GameManager.progressStatusListeners.add(listener);
        return () => { GameManager.progressStatusListeners.delete(listener); };
    }

    /** True in the Vite development server. */
    public static get IsDevelopmentMode(): boolean {
        return import.meta.env.DEV;
    }
}
