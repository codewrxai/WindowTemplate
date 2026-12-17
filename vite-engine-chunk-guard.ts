import type { Plugin } from "vite";

/**
 * The Generic game platform runs its game inside the game frame (`game/index.html`), so the host page — Home, the splash,
 * the overlay — bundles no game engine or game library. The game page may import Phaser, PixiJS or an engine freely; this
 * guard fails the build when one of those modules lands in a chunk the host page loads (its entry chunk and every chunk it
 * imports, statically or lazily), for example through a stray import from `src/`, so the host page stays small.
 */

/** Module ids of the 3D engine packages the host page must never bundle. */
export const ENGINE_MODULE_PATTERN: RegExp = /[\\/]node_modules[\\/](@babylonjs[\\/]|@babylonjs-toolkit[\\/]|babylonjs|three[\\/])/;

/** Module ids of the 2D game libraries the host page must never bundle (they belong to the game page). */
export const GAME_LIBRARY_MODULE_PATTERN: RegExp = /[\\/]node_modules[\\/](phaser[\\/]|pixi\.js[\\/]|@pixi[\\/]|kaplay[\\/]|kaboom[\\/]|excalibur[\\/]|melonjs[\\/]|playcanvas[\\/])/;

/** Every module id the host page must never bundle: an engine or a game library. */
export const HOST_FORBIDDEN_MODULE_PATTERN: RegExp = new RegExp(`${ENGINE_MODULE_PATTERN.source}|${GAME_LIBRARY_MODULE_PATTERN.source}`);

/** The file name of the host page's HTML entry, which names the host entry chunk. */
const HOST_PAGE_FILE_NAME: string = "index.html";

/** A bundle output as the guard reads it (rollup / rolldown `OutputChunk` fields; assets have only `type`). */
export interface IGuardedOutput {
    /** "chunk" or "asset". */
    type: string;
    /** True for an entry chunk. */
    isEntry?: boolean;
    /** The module the entry chunk stands for, for example `/project/index.html`. */
    facadeModuleId?: string | null;
    /** The source module ids bundled into the chunk. */
    moduleIds?: readonly string[];
    /** The file names of the chunks this chunk imports statically. */
    imports?: readonly string[];
    /** The file names of the chunks this chunk imports lazily. */
    dynamicImports?: readonly string[];
}

/**
 * Whether an entry chunk is the host page's: its facade module is the project root's `index.html` (not `game/index.html`).
 * @param output The output.
 * @param hostPagePath The absolute path of the host page's `index.html`.
 * @returns True for the host page's entry chunk.
 */
function isHostEntry(output: IGuardedOutput, hostPagePath: string): boolean {
    return output.type === "chunk" && output.isEntry === true && output.facadeModuleId === hostPagePath;
}

/**
 * Lists the file names of every chunk the host page loads: its entry chunk and, transitively, every chunk that one imports
 * statically or lazily.
 * @param bundle The build's output files by file name.
 * @param hostPagePath The absolute path of the host page's `index.html`.
 * @returns The host page's chunk file names.
 */
export function findHostChunks(bundle: Readonly<Record<string, IGuardedOutput>>, hostPagePath: string): Set<string> {
    const hostChunks: Set<string> = new Set();
    const pending: string[] = Object.keys(bundle).filter((fileName: string) => isHostEntry(bundle[fileName], hostPagePath));
    while (pending.length > 0) {
        const fileName: string = pending.pop() as string;
        const output: IGuardedOutput | undefined = bundle[fileName];
        if (hostChunks.has(fileName) || output == null || output.type !== "chunk") continue;
        hostChunks.add(fileName);
        pending.push(...(output.imports ?? []), ...(output.dynamicImports ?? []));
    }
    return hostChunks;
}

/**
 * Lists the engine and game-library modules bundled into the host page's chunks.
 * @param bundle The build's output files by file name.
 * @param hostPagePath The absolute path of the host page's `index.html`.
 * @returns `<file>: <module id>` for each forbidden module found; empty when the host page is engine-free.
 */
export function findEngineModules(bundle: Readonly<Record<string, IGuardedOutput>>, hostPagePath: string): string[] {
    const found: string[] = [];
    for (const fileName of findHostChunks(bundle, hostPagePath)) {
        for (const moduleId of bundle[fileName].moduleIds ?? []) {
            if (HOST_FORBIDDEN_MODULE_PATTERN.test(moduleId)) found.push(`${fileName}: ${moduleId}`);
        }
    }
    return found;
}

/**
 * The Vite plugin that fails the build when an engine or game library is bundled into the host page's chunks, or when the
 * host page's entry chunk cannot be found (so the guard never passes by checking nothing).
 * @returns The plugin.
 */
export function engineFreeGuardPlugin(): Plugin {
    let hostPagePath: string = "";
    return {
        name: "engine-free-guard",
        apply: "build",
        configResolved(config) {
            hostPagePath = `${config.root}/${HOST_PAGE_FILE_NAME}`.replace(/\\/g, "/");
        },
        generateBundle(_options, bundle) {
            const guardedBundle = bundle as unknown as Record<string, IGuardedOutput>;
            if (findHostChunks(guardedBundle, hostPagePath).size === 0) {
                this.error(`[build] The engine-free guard found no entry chunk for the host page (${hostPagePath}).`);
            }
            const engineModules: string[] = findEngineModules(guardedBundle, hostPagePath);
            if (engineModules.length === 0) return;
            const shown: string = engineModules.slice(0, 12).join("\n  ");
            this.error(
                `[build] ${engineModules.length} engine or game-library module(s) were bundled into the host page; the game's ` +
                `libraries belong to the game page (game/main.ts), which runs in the game frame:\n  ${shown}`,
            );
        },
    };
}
