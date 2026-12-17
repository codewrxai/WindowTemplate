import type { Connect } from "vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { isGzipEncodedUrl } from "./gzip-encoding.ts";
import { LOWERCASE_HASH_CHARACTERS, lowercaseAssetFileName, lowercaseChunkFileName, lowercaseEntryFileName, lowercaseOutputGuardPlugin } from "./vite-lowercase-output.ts";
import { engineFreeGuardPlugin, HOST_FORBIDDEN_MODULE_PATTERN } from "./vite-engine-chunk-guard.ts";
import { fileURLToPath } from "node:url";

// MIME type map for all common web game / media asset extensions.
// Strips query strings before matching so ?v=123 cache-busters don't break lookups.
const MEDIA_MIME_TYPES: Record<string, string> = {
  // 3D models
  ".gltf":   "model/gltf+json",
  ".glb":    "model/gltf-binary",
  ".bin":    "application/octet-stream",
  // Images — raster
  ".png":    "image/png",
  ".jpg":    "image/jpeg",
  ".jpeg":   "image/jpeg",
  ".webp":   "image/webp",
  ".gif":    "image/gif",
  ".bmp":    "image/bmp",
  ".tiff":   "image/tiff",
  ".tif":    "image/tiff",
  ".avif":   "image/avif",
  ".ico":    "image/x-icon",
  ".svg":    "image/svg+xml",
  // Images — HDR / compressed textures
  ".hdr":    "application/octet-stream",
  ".exr":    "application/octet-stream",
  ".ktx":    "image/ktx",
  ".ktx2":   "image/ktx2",
  ".basis":  "application/octet-stream",
  ".dds":    "application/octet-stream",
  // Audio
  ".mp3":    "audio/mpeg",
  ".ogg":    "audio/ogg",
  ".wav":    "audio/wav",
  ".aac":    "audio/aac",
  ".flac":   "audio/flac",
  ".m4a":    "audio/mp4",
  ".opus":   "audio/opus",
  ".weba":   "audio/webm",
  // Video
  ".mp4":    "video/mp4",
  ".m4v":    "video/mp4",
  ".webm":   "video/webm",
  ".ogv":    "video/ogg",
  ".mov":    "video/quicktime",
  ".avi":    "video/x-msvideo",
};

/** Extensions that also need CORS + method headers (3D model fetches). */
const CORS_FULL_EXTENSIONS = new Set([".gltf", ".glb"]);

/** Gzip double extensions (`scene.gz.gltf`) and the extension whose content type they are served with. */
const GZIP_DOUBLE_EXTENSIONS: ReadonlyArray<[string, string]> = [[".gz.gltf", ".gltf"], [".gz.glb", ".glb"], [".gz.bin", ".bin"]];

/**
 * Sets the content type (and CORS headers) of a media file response from its extension.
 * @param request The request; its query string is ignored, so `?v=123` cache-busters still match.
 * @param response The response to set headers on.
 */
function applyMediaContentType(request: Connect.IncomingMessage, response: { setHeader: (name: string, value: string) => void }) {
  if (!request.originalUrl) return;
  const path = request.originalUrl.split("?")[0].toLowerCase();
  const gzipMatch = GZIP_DOUBLE_EXTENSIONS.find(([doubleExtension]) => path.endsWith(doubleExtension));
  const extension = gzipMatch != null ? gzipMatch[1] : path.substring(path.lastIndexOf("."));
  const mimeType = MEDIA_MIME_TYPES[extension];
  if (!mimeType) return;
  response.setHeader("Content-Type", mimeType);
  response.setHeader("Access-Control-Allow-Origin", "*");
  if (CORS_FULL_EXTENSIONS.has(extension)) {
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }
}

/** The two pages the build emits: the host app and the game page it frames (`game/index.html`, served same-origin). */
const BUILD_PAGES: Record<string, string> = {
  index: fileURLToPath(new URL("./index.html", import.meta.url)),
  game: fileURLToPath(new URL("./game/index.html", import.meta.url)),
};

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // A hosted sandbox preview: Replit sets REPL_ID; other hosts opt in with VITE_HOSTED_PREVIEW=on.
  const isHostedPreview: boolean = process.env.REPL_ID != null || process.env.VITE_HOSTED_PREVIEW === "on";
  return {
    base: "./", // Relative: the build must boot under ANY serving prefix (shares are served at /play/<id>/, never an origin root)
    build: {
      emptyOutDir: true,
      copyPublicDir: true,
      // No module-preload helper: plain import() keeps the Home entry and the /play chunk fully separate.
      modulePreload: false,
      minify: "esbuild",
      target: "esnext",
      sourcemap: false,
      rollupOptions: {
        // The host app and the game page: one build, two pages. The game's own libraries stay in the game page's chunks.
        input: BUILD_PAGES,
        output: {
          // Every output path is lowercase (vite-lowercase-output.ts), so case-sensitive hosts serve what the code asks for.
          entryFileNames: lowercaseEntryFileName,
          chunkFileNames: lowercaseChunkFileName,
          assetFileNames: lowercaseAssetFileName,
          hashCharacters: LOWERCASE_HASH_CHARACTERS,
          inlineDynamicImports: false,
          // React in its own chunk, the rest of node_modules in a vendor chunk; the /play route is a lazy chunk of its own.
          advancedChunks: {
            groups: [
              // Vite's injected preload helper is used by every chunk with dynamic imports: a tiny chunk of its own.
              { name: "preload-helper", test: /preload-helper/ },
              { name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              // The Discord Game Client and supabase-js get their own chunk, loaded with /play, instead of riding in the vendor
              // chunk every page loads.
              { name: "game-client", test: /[\\/](@supabase|GameClient|@codewrx[\\/]game-client)[\\/]/ },
              // A game library (Phaser, PixiJS, an engine) the game page imports gets its own chunk, so it never rides in the
              // vendor chunk the host page loads; the engine-free guard fails the build if the host reaches it anyway.
              { name: "game-library", test: HOST_FORBIDDEN_MODULE_PATTERN },
              { name: "vendor", test: /node_modules/ },
            ],
          },
        }
      }
    },
    optimizeDeps: {
      include: mode === 'development' ? [
        "scheduler",
        "use-sync-external-store/shim"
      ] : [],
    },
    assetsInclude: ["**/*.wasm"],  
    server: {
      headers: {
        "Cross-Origin-Embedder-Policy": "credentialless",
        "Cross-Origin-Opener-Policy": "same-origin",
      },
      fs: {
        allow: [".."]
      },
      middlewareMode: false,
      allowedHosts: true,    // allow the .replit.dev domain through without whitelisting it
      strictPort: true,      // fail loudly if the port is taken — never silently fall back
      host: "0.0.0.0",       // bind all interfaces — required for the Replit proxy to reach it
      port: parseInt(process.env.PORT || "5173"),  // read PORT from the workflow env var
      // NO `open: true`. On a hosted sandbox there is no browser to open and no `xdg-open` to do it
      // with, so it only ever produced an `xdg-open ENOENT` error on every dev-server start.
      // The platform opens the preview itself.
      // A hosted preview (Replit, or VITE_HOSTED_PREVIEW=on) is reached over HTTPS on 443, so the HMR client must dial
      // wss://<host> rather than the ws://<host>:<port> it would infer. On a local machine the default is right, and the
      // hosted setting would only fill the console with websocket errors.
      hmr: isHostedPreview ? { clientPort: 443, protocol: "wss" } : undefined,
      // Pre-transform the /play chain so the first scene click does not wait for it.
      warmup: {
        clientFiles: [
          "./src/routing/router.tsx",
          "./src/window/**/*.{ts,tsx}",
          "./src/messaging/**/*.ts",
        ],
      },

    },
    plugins: [
      react(),
      // Fails the build when any output file (bundled or copied from public/) has an uppercase letter in its path.
      lowercaseOutputGuardPlugin(),
      engineFreeGuardPlugin(),
      {
        name: "configure-response-headers",
        configureServer: (server) => {
          server.middlewares.use((_request, response, next) => {
            response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
            response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
            next();
          });
        },
        configurePreviewServer: (server) => {
          server.middlewares.use((_request, response, next) => {
            response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
            response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
            next();
          });
        }
      },
      {
        name: "wasm-content-type-plugin",
        configureServer(server) {
          server.middlewares.use((request: Connect.IncomingMessage, response, next) => {
            if (request.originalUrl && request.originalUrl.endsWith(".wasm")) {
              response.setHeader("Content-Type", "application/wasm");
            }
            next();
          });
        },
        configurePreviewServer(server) {
          server.middlewares.use((request: Connect.IncomingMessage, response, next) => {
            if (request.originalUrl && request.originalUrl.endsWith(".wasm")) {
              response.setHeader("Content-Type", "application/wasm");
            }
            next();
          });
        }
      },
      {
        name: "gzip-response-headers",
        configureServer(server) {
          server.middlewares.use((request: Connect.IncomingMessage, response, next) => {
            if (isGzipEncodedUrl(request.originalUrl)) {
              response.setHeader("Content-Encoding", "gzip");
            }
            next();
          });
        },
        configurePreviewServer(server) {
          server.middlewares.use((request: Connect.IncomingMessage, response, next) => {
            if (isGzipEncodedUrl(request.originalUrl)) {
              response.setHeader("Content-Encoding", "gzip");
            }
            next();
          });
        }
      },
      {
        name: "media-content-type-plugin",
        configureServer(server) {
          server.middlewares.use((request: Connect.IncomingMessage, response, next) => {
            applyMediaContentType(request, response);
            next();
          });
        },
        configurePreviewServer(server) {
          server.middlewares.use((request: Connect.IncomingMessage, response, next) => {
            applyMediaContentType(request, response);
            next();
          });
        }
      }
    ]
  };
});
