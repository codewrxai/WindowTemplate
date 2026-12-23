# Generic Game Starter

The Generic game platform of the codewrx multi-platform starters. Your game is **any HTML game** — Phaser, PixiJS or your
own canvas code — that runs in an iframe on `/play`; Home, the splash, the overlay and the menus are React. The React code
talks to the game through one message bus with the same API on every game platform.

## Run it

```bash
npm install
npm run dev            # http://localhost:5173 — PLAY opens the starter scene
npm run build          # type-check and build both pages into dist/
npm run lint
```

## The starter scene

Home's **PLAY** button opens the starter scene in `public/samples/under-construction/`: a plain web page: a still picture of the scene with drifting dust on a canvas.

To load it from somewhere else, such as an S3 bucket, copy that folder there and set its address in `.env` (see
`.env.example`), then restart the dev server or build again:

```bash
VITE_UNDER_CONSTRUCTION_URL=https://your-bucket.example.com/under-construction/
```

The scene runs in a frame, so the host must send `Cross-Origin-Resource-Policy: cross-origin` on every file and
`Cross-Origin-Embedder-Policy: credentialless` on `index.html`; without them the browser blocks it. An S3 bucket cannot send
these two headers by itself: put CloudFront in front of it with a response headers policy that adds them.

To start your own game instead, change the `navigate('/play', …)` call in `src/pages/Home.tsx`.

## Where the game lives

The game is a second page of this project: **`game/index.html`** with its entry **`game/main.ts`**. It is built by the
same `npm run build` (to `dist/game/index.html`), served from the same origin as the app, and listed
second in `src/config/scenes.ts`. In development, open it at `/play?scene=/game/index.html`; to make Home start it, remove the first
entry of `PROJECT_SCENES`. The shipped sample is a small plain-canvas game: move with the arrow keys or WASD, collect the stars.

To play a game served somewhere else instead, point the frame at it:

```bash
VITE_SCENE_BASE_URL=http://localhost:8080/index.html npm run dev
# several pages of it, each relative to the base:
VITE_SCENE_LIST="Level 1|index.html?level=1,Level 2|index.html?level=2" VITE_SCENE_BASE_URL=http://localhost:8080/index.html npm run dev
```

That server must send `Cross-Origin-Resource-Policy: cross-origin` on every file, and the game page itself must send
`Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`): this page is cross-origin isolated (COOP
`same-origin`, COEP `credentialless`), so a frame it embeds must opt in to isolation too. Without both headers the browser
blocks the frame ("refused to connect") and the game never loads.

## Bring a Phaser or PixiJS game

```bash
npm install phaser        # or: npm install pixi.js
```

Import it in `game/main.ts` and keep the bridge calls (below). The library is bundled into the game page's chunks only:
the host page — Home, the splash, the overlay — bundles no game engine or game library, and the build fails if one lands
in a chunk the host page loads (`vite-engine-chunk-guard.ts`). A hand-written page, or one that loads its library from a
CDN, works the same way: include the bridge script and call it.

## The bridge script

`public/codewrx-bridge.js` is the game side of the bridge: one dependency-free classic script that defines
`window.CodewrxBridge`. Include it before the game's own code:

```html
<script src="/codewrx-bridge.js"></script>
```

(In a page Vite builds, the path is rewritten to the build's base, so it resolves under any serving prefix.)

```js
const bridge = window.CodewrxBridge;
bridge.start();                                  // handshake; resolves true once the host answers
bridge.progress(40, "Loading sprites");          // the host's loading screen (0–100, clamped)
bridge.complete();                               // ready: the host lifts its splash
bridge.post("game:score", { score: 3 });         // a discrete event — never a value that changes every frame
bridge.on("game:restart", (data, envelope) => restart());
bridge.on("demo:ping", (data, envelope) => bridge.reply(envelope, { pong: true }));
const save = await bridge.request("game:load-save", { slot: 1 });   // rejects after 5000 ms with no reply
bridge.onPointerLock((wanted) => setPaused(!wanted));               // false while the host's menu is open
bridge.exit(0, "Game over");
```

`bridge.gameMode` and `bridge.auxiliaryData` hold what the host sent in its answer. The types are in
`game/codewrx-bridge.d.ts`.

- `start()` posts `bridge:ready { protocol: 1 }` to the parent frame every 500 ms (at most 20 times) until the host answers
  `bridge:hello { protocol, gameMode, auxiliaryData }`. Until then the only message sent is `bridge:ready`; everything
  else the game posts is held and sent in order right after the answer.
- After the answer the script accepts messages only from the parent window at the host's origin, and posts only to that
  origin — never `*`.
- Opened on its own (no parent frame), every call is a no-op and the game still runs.

### Without the bridge

A game page that does not include the script still shows and plays: when the frame has loaded and the game stays silent
for 4 seconds, the splash lifts, the bus stays disconnected and one console warning names the bridge script to include.

## Scenes and levels

`src/config/scenes.ts` is the one place scenes are listed, as `{ id, label, url }`. With no settings it lists the
starter scene, then the project's own `game/index.html`. Home opens the first one. To offer the
others, call `GameManager.RequestScene(sceneUrlOf(entry))` from a menu of your own.

Levels are optional. A scene URL may name a start level, `…/index.html?level=<LevelName>`; when the game asks for
another level of the page it shows and the bridge is connected, the host posts `bridge:open-level { level }` and waits
for `bridge:level-changed { level }`. Any other scene change — or a game that does not answer — creates the frame again
with the new URL, so a game without levels needs no level code. From the game, post `SceneLoad` with `{ level }` or
`{ sceneUrl }`; from React code, call `GameManager.RequestScene(url)`.

## The message bus

`GameManager.EventBus` (`src/window/globals.ts`) is a `FrameMessageBus` (`src/messaging/FrameMessageBus.ts`) while a game
is mounted. The contract is `src/messaging/protocol.ts`, identical in every multi-platform template.

```ts
GameManager.EventBus.OnMessage("game:score", (data) => setScore((data as { score: number }).score));
GameManager.EventBus.PostMessage("game:pause", { paused: true });
const reply = await GameManager.EventBus.Request("demo:ping");
```

- Posts go only to the frame's window, with the game's origin as the target — never `*` — and only messages from that
  window at that origin are accepted.
- Binary travels as a transferred `ArrayBuffer`.
- Per-frame values never cross the bridge: the game draws its own in-game HUD; React draws menus, overlays and discrete
  readouts such as the score.

The overlay (`src/chrome/overlay.tsx`) shows the score from `game:score`; **Pause** posts `game:pause` `{ paused }`, which
your game answers by stopping its loop (both samples do); **Ping** sends the `demo:ping` request and shows
the answer. A menu of your own should post `bridge:pointer-lock { wanted: false }` while it is open, so the game lets go of the
pointer and the keyboard, and `{ wanted: true }` when it closes.

## Multiplayer

Multiplayer in this template is whatever networking the game in `game/` bundles. This template has no `server/` folder
and no `npm run game-server`: the toolkit's networked game server, with its Fusion-style `NetworkRunner` sample, belongs
to the BabylonJS (AppTemplate), three.js (ThreeTemplate) and Phaser (PhaserTemplate) starters. Player services —
sign-in, saves, leaderboards, the shop and the room hand-over — still come from the Discord Game Client
(`src/config/gameClient.ts`), which the game reaches through the bridge. A project made from this template before
2026-12-20 may still list `build:server` and `game-server` scripts and `@codewrx/discord-game-server`: delete them;
never recreate a `server/` folder.

## Layout

| Path | What it is |
|---|---|
| `game/index.html`, `game/main.ts` | The game page and the sample game |
| `game/codewrx-bridge.d.ts` | Types for `window.CodewrxBridge` |
| `public/codewrx-bridge.js` | The game side of the bridge |
| `src/window/system/viewer.tsx`, `frame.ts` | `BaseWindowViewer`: the iframe, its attributes and focus |
| `src/window/system/window.tsx` | `WindowSceneViewer`: bus, scene changer, splash, frame, overlay |
| `src/window/system/sceneload.ts` | Scene change rules (D16) |
| `src/window/system/platform.tsx` | Router-agnostic navigation context |
| `src/window/globals.ts` | Engine-free `GameManager` |
| `src/window/mount.tsx` | SSR-safe mount for other hosts |
| `src/messaging/` | The bridge contract and the frame bus |
| `src/config/scenes.ts`, `underConstruction.ts` | The scene list, and where the starter scene loads from |
| `public/samples/under-construction/` | The starter scene, a page that works on its own on any host |
| `src/chrome/` | Splash, preloader, overlay |
| `vite-engine-chunk-guard.ts` | Keeps engines and game libraries out of the host page |

`vite.config.ts` notes: the relative `base` lets a build boot under any serving prefix; the hosted-preview HMR setting
(`wss` on 443) applies only when `REPL_ID` is set or `VITE_HOSTED_PREVIEW=on`.
