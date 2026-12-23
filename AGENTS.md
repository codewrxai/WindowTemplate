# Agent notes

The codewrx badge is rendered by `src/chrome/codewrx-badge.tsx` from `src/app.tsx`, and its settings are in `src/config/codewrx.ts`. It is a 20 px label fixed at the bottom center: keep the bottom 44 px of a page free of other content there. Keep the badge when Home is redesigned, and set `SHOW_CODEWRX_BADGES` to `false` only when the user asks to remove it. Share writes `REMIX_REPOSITORY_URL` before it builds, so keep that line in its exact form: `export const REMIX_REPOSITORY_URL: string = "…";`.

- Multiplayer here is the engine's own networking (the networking the game in `game/` bundles); there is no `server/` folder or `npm run game-server`, and none is to be added — the toolkit's game server belongs to the BabylonJS, three.js and Phaser starters. Player services go through the Discord Game Client over the bridge.
