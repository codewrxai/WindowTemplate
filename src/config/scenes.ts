/**
 * The one place scenes are listed. Home shows one button per scene, and the overlay menu lists them too.
 *
 * A scene is an HTML game page the game frame opens.
 * - With no settings, the list is the project's own game page, `game/index.html` (built by the same `npm run build` and
 *   served from this origin), so the template plays its sample game.
 * - `VITE_SCENE_BASE_URL` points the frame at a game served elsewhere, for example `http://localhost:8080/index.html`.
 *   Its server must send `Cross-Origin-Resource-Policy: cross-origin` on every file and
 *   `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`) on the game page, so this cross-origin isolated
 *   page may frame it.
 * - `VITE_SCENE_LIST` names several pages of that game: `Label|url,Label|url`, each URL relative to
 *   `VITE_SCENE_BASE_URL` (or absolute). Left unset, the list is the base page alone.
 *
 * Levels are optional: a game that answers `bridge:open-level` changes level in place; any other scene change remounts
 * the frame.
 */

/** One scene button. */
export interface SceneEntry {
    /** A stable key for the entry, for example `"game"`. */
    id: string;
    /** The button label, for example `"Play"`. */
    label: string;
    /** The game page's URL, absolute or relative to the app root. */
    url: string;
}

/** The project's own game page, relative to the app root. */
const PROJECT_GAME_PAGE: string = "game/index.html";

/** The label of the single scene button when no list is configured. */
const DEFAULT_SCENE_LABEL: string = "Play";

/** The id of the single scene entry when no list is configured. */
const DEFAULT_SCENE_ID: string = "game";

/** Separates entries in `VITE_SCENE_LIST`. */
const SCENE_LIST_ENTRY_SEPARATOR: string = ",";

/** Separates a label from its URL in a `VITE_SCENE_LIST` entry. */
const SCENE_LIST_FIELD_SEPARATOR: string = "|";

/** The configured external game page, or "" for the project's own `game/index.html`. */
const configuredBaseUrl: string = (import.meta.env.VITE_SCENE_BASE_URL ?? "").trim();

/** True when the scene buttons open the project's own game page (`game/index.html`). */
export const USES_PROJECT_GAME: boolean = configuredBaseUrl === "";

/** The configured `VITE_SCENE_LIST`, or "" when unset. */
const configuredSceneList: string = (import.meta.env.VITE_SCENE_LIST ?? "").trim();

/**
 * Reads `VITE_SCENE_LIST` (`Label|url,Label|url`).
 * @param sceneList The variable's value.
 * @returns The entries; malformed ones are skipped.
 */
function parseSceneList(sceneList: string): SceneEntry[] {
    const entries: SceneEntry[] = [];
    for (const item of sceneList.split(SCENE_LIST_ENTRY_SEPARATOR)) {
        const [label, url] = item.split(SCENE_LIST_FIELD_SEPARATOR).map((field: string) => field.trim());
        if (label == null || label === "" || url == null || url === "") continue;
        entries.push({ id: `${entries.length}:${url}`, label, url: new URL(url, configuredBaseUrl).href });
    }
    return entries;
}

/**
 * Chooses the listed scenes: the project's game page, the configured list, or the configured page alone.
 * @returns The scene entries for Home and the overlay menu.
 */
function resolveScenes(): SceneEntry[] {
    if (USES_PROJECT_GAME) return [{ id: DEFAULT_SCENE_ID, label: DEFAULT_SCENE_LABEL, url: PROJECT_GAME_PAGE }];
    const listedScenes: SceneEntry[] = configuredSceneList === "" ? [] : parseSceneList(configuredSceneList);
    if (listedScenes.length > 0) return listedScenes;
    return [{ id: DEFAULT_SCENE_ID, label: DEFAULT_SCENE_LABEL, url: configuredBaseUrl }];
}

/** The listed scenes. */
export const SCENES: SceneEntry[] = resolveScenes();

/**
 * The absolute URL the frame opens for a listed scene. Relative URLs resolve against the app root, so the project's game
 * page is found under any serving prefix (a share is served at `/play/<id>/`, never an origin root).
 * @param entry The scene entry.
 * @returns The absolute scene URL, for example `http://localhost:5173/game/index.html`.
 */
export function sceneUrlOf(entry: SceneEntry): string {
    return new URL(entry.url, new URL(import.meta.env.BASE_URL, window.location.href)).href;
}
