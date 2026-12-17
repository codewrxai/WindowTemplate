/**
 * The game frame's attributes, kept in plain TypeScript so the feature tests check them in Node.
 */

/**
 * What the game frame may use. `cross-origin-isolated` lets a game that needs `SharedArrayBuffer` (threads in a worker
 * pool or a WebAssembly module) stay isolated inside this page; the page itself is isolated (COOP / COEP in
 * `vite.config.ts`), and a game served from another origin must send `Cross-Origin-Resource-Policy: cross-origin` and, on its
 * page, `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`) so this page may frame it. `loopback-network; local-network-access` pass on the right to reach `localhost` (a local game server) when this page
 * itself runs inside a frame that grants it, as the App Builder preview does.
 */
export const GAME_FRAME_ALLOW: string = "fullscreen; gamepad; autoplay; cross-origin-isolated; loopback-network; local-network-access";

/** The attributes the viewer gives the game frame. */
export interface GameFrameAttributes {
    /** The frame's `src`: the scene URL exactly as given. */
    src: string;
    /** The frame's `allow` list. */
    allow: string;
}

/**
 * The attributes of the frame that runs the HTML game. The scene URL is passed through unchanged: its query (the start
 * level or scene) belongs to the game page.
 * @param sceneUrl The scene URL.
 * @returns The frame's `src` and `allow`.
 */
export function gameFrameAttributes(sceneUrl: string): GameFrameAttributes {
    return { src: sceneUrl, allow: GAME_FRAME_ALLOW };
}

/** Host names that mean the scene is served from this computer. */
const LOOPBACK_HOST_NAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether a URL is served from this computer.
 * @param url An absolute URL.
 * @returns True for `localhost`, `127.0.0.1` and `[::1]`.
 */
function isLoopbackUrl(url: URL): boolean {
    return LOOPBACK_HOST_NAMES.has(url.hostname);
}

/**
 * The one console warning for a game frame that never answered the bridge (D15). The game still shows and plays; the
 * warning names the bridge script the game page must include, and the page's origin, because the bridge answers only the
 * page that frames it. When the scene comes from this computer and the page does not, it also names Chrome's local
 * network permission, which the browser asks for before a public page may reach `localhost`.
 * @param sceneUrl The scene URL, absolute or relative to the page.
 * @param pageUrl The page's own URL (`window.location.href`).
 * @returns The warning text.
 */
export function silentFrameWarning(sceneUrl: string, pageUrl: string): string {
    const page: URL = new URL(pageUrl);
    const scene: URL = new URL(sceneUrl, pageUrl);
    const bridgeAdvice: string =
        `[WindowTemplate] The game at ${scene.origin}${scene.pathname} did not answer the bridge from ${page.origin}, so the message bus ` +
        "stays disconnected and the splash was lifted to show the game. To connect it, include `/codewrx-bridge.js` in the game " +
        "page (`<script src=\"/codewrx-bridge.js\"></script>`) and call `CodewrxBridge.start()`, then `CodewrxBridge.progress()` " +
        "while it loads and `CodewrxBridge.complete()` when it is playable.";
    if (!isLoopbackUrl(scene) || isLoopbackUrl(page)) return bridgeAdvice;
    return (
        `${bridgeAdvice} The scene is served from this computer (${scene.origin}): if Chrome asked to allow access to ` +
        "devices on your local network, allow it for this site, then reload."
    );
}
