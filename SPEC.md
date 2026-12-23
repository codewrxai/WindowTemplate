# Project Spec

> **This is the source of truth for the project.** It defines the durable,
> cross-feature architecture, systems, conventions, and decisions. Feature specs
> in `_specs/` are derived **from** and constrained **by** this document.
>
> **Read this before speccing, planning, or executing any feature.** If a request
> conflicts with this spec, flag it before proceeding. When a landed feature
> changes anything below, update this file to match what was built.

---

## Architecture & Module Layout  _(current-state — replace/merge)_
_Top-level structure, entry points, how the app is built and run. How modules are
organized and depend on each other._

- **What this is:** the Generic game platform of the multi-platform starters (codewrx). The game is any HTML game —
  Phaser, PixiJS or plain canvas code — that runs in an iframe on `/play`; Home, the splash, the overlay and menus are
  React. The host page bundles no game engine or game library (`vite-engine-chunk-guard.ts` fails a build that does).
- **Two pages, one build:** `index.html` (the host app) and `game/index.html` (the game page, entry `game/main.ts`) are
  both inputs of `vite.config.ts`; `npm run build` emits `dist/index.html` and `dist/game/index.html`. The game page is
  served from the app's own origin, so it needs no CORS or CORP work. A game library is installed with npm and imported
  only by `game/main.ts`; it is bundled into the game page's chunks (its own `game-library` chunk group), never into a
  chunk the host page loads.
- `src/main.tsx` → `src/app.tsx` (router; Home eager, `/play` lazy). `src/routing/router.tsx` renders `WindowSceneViewer`
  with `key={generation}` and registers the remount hook; `src/routing/adapter.tsx` bridges React Router into the
  navigation context (`src/window/system/platform.tsx`).
- `src/window/system/viewer.tsx` (`BaseWindowViewer`) owns the iframe (class `game-frame`) and gives it keyboard focus
  when the splash lifts; its attributes come from `src/window/system/frame.ts`: `src` is the scene URL unchanged,
  `allow` is `GAME_FRAME_ALLOW`. `src/window/system/window.tsx` (`WindowSceneViewer`) keeps `BabylonSceneViewer`'s props
  and navigation-state contract, creates the bus and the scene changer, and composes `SplashScreen`, the frame and
  `CustomOverlay`. `src/window/globals.ts` is the engine-free `GameManager`; `src/window/mount.tsx` an SSR-safe mount.
- `public/codewrx-bridge.js` is the game side of the bridge: a dependency-free classic script any HTML page includes
  with `<script src="/codewrx-bridge.js">`, defining `window.CodewrxBridge`; `game/codewrx-bridge.d.ts` types it.
- `src/messaging/` (`protocol.ts`, `FrameMessageBus.ts`, `GameClientBridge.ts`) is byte-identical to the other iframe
  starters.
- `src/config/scenes.ts` lists scenes as `{ id, label, url }`.
- `src/config/codewrx.ts` holds the codewrx badge settings (`SHOW_CODEWRX_BADGES`, `REMIX_REPOSITORY_URL`); `src/chrome/codewrx-badge.tsx` (with the pure `codewrx-badge-link.ts` and `codewrx-badge.css`) is rendered by `src/app.tsx` after the routes and shows at the bottom center of every page but `/play`: a slim two-part label, 20 px tall with a 44 px tap area; the "codewrx" part has the platform's color (`PLATFORM_COLOR` in `src/chrome/loading.tsx`). The four badge files are identical in all the starters.

## Game Systems  _(current-state — replace/merge)_
_Each system, its responsibility, and its boundaries (what it owns vs. what it
delegates). One subsection per system._

### Bridge — host side (FrameMessageBus)

- **Owns:** the host side of the message contract. Envelope `{ source: "eventbus", message, data?, binary?, requestId?,
  replyTo? }`; API `OnMessage` / `PostMessage` / `RemoveHandler` / `ResetHandlers` / `Request` / `Dispose`.
- **Rules:** posts go only to the frame's window with the game's origin (from the scene URL), never `*`; inbound
  messages are accepted only from that window at that origin. Posts wait until `bridge:ready`, answered with
  `bridge:hello` `{ protocol: 1, gameMode, auxiliaryData }`; then the queue flushes in order. Binary is transferred. A
  frame that loads and stays silent for 4 s is reported once (D15): the splash lifts, one console warning names the
  bridge script to include, the bus stays disconnected; a late `bridge:ready` still connects.
- **Multiplayer:** multiplayer is the engine's own networking (whatever networking the game in `game/` bundles);
  there is no `server/` folder or game server script, and player services (sign-in, saves, leaderboards, the shop,
  the room hand-over) reach the game through the Discord Game Client over the bridge.

### Bridge — game side (`public/codewrx-bridge.js`)

- **Owns:** `window.CodewrxBridge`: `start(options?)` (resolves true once the host answers), `progress(percent, message)`
  → `OnLoadProgress { progress, message }` clamped 0–100, `complete()` → `OnLoadComplete`, `exit(code, message)` →
  `bridge:exit`, `post(message, data, binary?)`, `reply(requestEnvelope, data)`, `on` / `off`,
  `request(message, data, timeoutMilliseconds = 5000)`, `onPointerLock(handler)`; `gameMode`, `auxiliaryData`,
  `isConnected`, `pointerLockWanted`.
- **Rules:** `bridge:ready { protocol: 1 }` goes to the parent's origin (read from `location.ancestorOrigins`, else the
  referrer), every 500 ms, at most 20 times, until `bridge:hello`. Before the answer nothing else is sent; posts are held
  and sent in order after it. From the answer on, only the parent window at the answer's origin is accepted and posted
  to, never `*`. On `bridge:pointer-lock { wanted: false }` it exits a held pointer lock and calls the hooks. With no
  parent frame every call is a no-op.

### Sample game (`game/main.ts`)

- A plain-canvas game with no library: arrow keys / WASD move the player, stars score a point each. It reports
  `progress` during setup and `complete` when playable, posts `game:score { score }` only when the score changes,
  answers `demo:ping`, and pauses (keys ignored, loop stopped, canvas blurred) on `game:pause` and
  while a menu of the host holds the pointer (`bridge:pointer-lock`), taking the keyboard back afterwards. Per-frame values stay in the game; with no host it draws the score itself.

### Scenes (D16)

- `src/config/scenes.ts`: with no settings, the starter scene and the project's own `game/index.html` (resolved against the
  app's base); `VITE_SCENE_BASE_URL` points at an external game page (its server sends
  `Cross-Origin-Resource-Policy: cross-origin`, and its page `Cross-Origin-Embedder-Policy: require-corp` or
  `credentialless`) and `VITE_SCENE_LIST` (`Label|url,...`, relative to the base) lists
  several of its pages.
- `src/window/system/sceneload.ts` (`SceneChanger`): a scene URL may name a level (`?level=<LevelName>`). A level of the
  page the frame shows, with the bridge connected → `bridge:open-level { level }`, wait for `bridge:level-changed` (frame
  kept); any other change, or a game that does not answer within 30 s → remount with a new generation. Levels are
  optional. A game asks with `SceneLoad { sceneUrl }` or `{ level }`; chrome code uses `GameManager.RequestScene(url)`.

### Chrome

- Splash: follows `OnLoadProgress` (`progress` 0-100, `message`) from the bus, fades out on `OnLoadComplete` or the D15
  rule; spinner and fade are CSS. Overlay: the score (React state set on each `game:score` event), Pause (posts `game:pause`), Ping (`demo:ping`
  request, state set on the reply). No frame loop.

## Conventions  _(current-state — replace/merge)_
_Naming, file/folder organization, script-component patterns, state management,
styling, error handling, testing patterns actually used in this repo._

- Prefer ESM imports. `src/messaging/`, `sceneload.ts` and `frame.ts` use erasable TypeScript only and import siblings
  with the `.ts` extension, so Node runs the feature tests on them. `public/codewrx-bridge.js` stays a classic script
  with no imports and no build step.
- `protocol.ts` and `FrameMessageBus.ts` change in every iframe starter at once; `codewrx-bridge.js` follows
  `protocol.ts`.
- React keeps only discrete state; menus and splash run no frame loop. The bridge carries discrete events only.
- The dev server and preview send COOP `same-origin` and COEP `credentialless`.
- Every build output path is lowercase (`vite-lowercase-output.ts`).
- The codewrx badge lives in `app.tsx`, never in Home: keep it when Home is redesigned, remove it only with `SHOW_CODEWRX_BADGES = false`, and keep the line `export const REMIX_REPOSITORY_URL: string = "…";` in that exact form, because Share writes it before it builds.

## Decisions  _(append-only log)_
_Architectural decisions and their rationale — the "why", so future features don't
relitigate settled choices. Append new entries; supersede rather than delete._

- **Generic game platform (2026-12-15):** any HTML game in a frame. Made from the iframe starter shell (the same viewer,
  `FrameMessageBus`, splash and overlay) with the framework folder `src/window/`. One message contract on every game
  platform (D3, D4); a game without the bridge still plays (D15); levels are optional (D16). The game lives in the
  project as a second Vite page (`game/`), same-origin, so a library is `npm install`ed and imported there; the game side
  of the bridge is one dependency-free script any HTML page can include. No companion engine.
- **Hosted HMR (2026-12-09):** the `wss`/443 HMR client setting applies only on a hosted preview (`REPL_ID`, or
  `VITE_HOSTED_PREVIEW=on`).
- **Platform networking (2026-12-20, owner):** the dead `build:server` / `game-server` scripts and the unused
  `@codewrx/discord-game-server` were removed; multiplayer is the engine's own (plan `starter-game-server-setup`
  D5). The toolkit's game server and its Fusion-style networked sample belong to the BabylonJS, three.js and
  Phaser starters.

- **Under Construction Home and shared loading screens (2026-12-22):** the six codewrx starters share one landing page and
  one set of loading screens; only the logo and the starter scene differ.
  - Home (`src/pages/Home.tsx`, `Home.css`) is the same page in all six: the centered platform logo with the
    **PLAY** button (`.splash-play`) under it, which opens the starter scene. Its tile has the platform's
    color (`PLATFORM_COLOR` in `src/chrome/loading.tsx`, orange here) and takes the splash background's navy blue under the
    pointer. BabylonJS is orange and purple; the other four rest in their own color and take orange. Its click handler is
    the recipe for starting a game (`navigate('/play', …)`), written for this platform. Nothing else is on the page. A game
    replaces it.
  - `src/chrome/splash.css` is byte-identical in all six and styles both the preloader and the splash. Both draw
    `src/assets/platform-logo.svg` with the `.splash-logo-image` rule (180 × 208 artwork, 150 px wide, centered), so the logo does not
    move when the splash takes over. Change the logo's size or place only in that rule.
  - `index.html` links `splash.css` and marks the /play page (`play-route`), so the page has the splash background before
    React draws. The background color is the one part of that look that differs per platform: `--splash-background` in
    `src/chrome/splash-colors.css`, chosen to suit the logo. `splash.css` imports it and the viewer's CSS uses it.
  - The overlay is below the splash (z-index 1002 and 9999). `src/chrome/overlay.css` is byte-identical in
    all six. Top right: `PLATFORM_NAME` (`src/chrome/loading.tsx`), 5 px from both edges; a game puts its own title there.
    Top left: **Pause / Resume** (posts `game:pause` `{ paused }`) and **Ping** (`demo:ping`), with the answer below.
  - The starter scene behaves the same on every platform: the camera and lights are still, about 60 dust motes drift slowly
    up through the sunlight, `game:pause` freezes them, and `demo:ping` is answered, also while paused.
    The dust is drawn on the page's canvas (`under-construction.js`).
  - The starter scene is `public/samples/under-construction/`: a plain web page: a still picture of the scene with drifting dust on a canvas.
    `src/config/underConstruction.ts` (the same file in all six) builds its URLs. `VITE_UNDER_CONSTRUCTION_URL`, the address of
    a copy of that folder, replaces the local folder. README.md lists the headers such a host must send.
  - The logo sets the 5 of the HTML5 logo (W3C, Creative Commons Attribution 3.0; `src/assets/platform-logo.svg` carries the
    credit) in the starters' hexagon. Its colors are orange `#E0684B` and navy blue `#0C2B52`.

## Dependencies  _(current-state — replace/merge)_
_Runtime and build dependencies with versions, and why each is here. Nothing new
lands without an entry._

- **React 19, React DOM, React Router 7** — the app and its routes.
- **Vite 8, TypeScript 6, ESLint 10, esbuild** — build, type-check, lint, minify. No game library: the sample game is
  plain canvas; a game library (Phaser, PixiJS) is added by the game that needs it and recorded here.

---

## How to update this spec

This file is an initial **seed scaffold**. Sections carry a mode tag in their
heading — follow it exactly when writing back:

- **`(current-state — replace/merge)`** — Architecture, Game Systems, Conventions,
  Dependencies. These describe *what is true now*. On the first real content,
  **remove the seed placeholder** and write the actual content. On later features,
  **merge/replace** so the section keeps matching the shipped code — never leave
  stale text, never let it contradict reality.
- **`(append-only log)`** — Decisions. **Append** a new entry (newest last);
  preserve history. To reverse a past decision, add a new entry that supersedes it
  — do not delete the old one.

Add a new Game System as its own subsection under Game Systems. Record every new
dependency (with version + why) under Dependencies as part of the task that
introduces it.

## How this spec stays true (the spec-driven loop)

- **bt-spec (read down):** reads this file, aligns the feature to it, flags
  conflicts, and records a `spec_impact` classification in the feature spec.
- **bt-plan (read down):** treats this file as a required analysis input; the plan
  must conform. For spec-impacting features it appends an explicit
  **`Update SPEC.md`** task so the write-back is tracked.
- **bt-execute (write up):** reads this file before each task, flags any divergence
  from reality, and runs the `Update SPEC.md` task through the same verifier gate
  as every other task — this file is never allowed to silently drift.
