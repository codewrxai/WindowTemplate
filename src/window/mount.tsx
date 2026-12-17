"use client";

// SSR-safe, router-agnostic mount point for the Generic game frame.
//
// The viewer is deferred behind React.lazy so it is only touched in the browser, after this component mounts. Use this
// from any host (BrowserRouter, TanStack Start, Next.js App Router, Remix) instead of importing `./system/window`
// directly from a route file. Hosts that run their own router must provide a navigation adapter (see
// `src/routing/adapter.tsx`).
//
// In SSR frameworks:
//   - Next.js (App Router):
//       const WindowMount = dynamic(() => import('@/window/mount'), { ssr: false });
//   - TanStack Start (route file):
//       export const Route = createFileRoute('/play')({ ssr: false, ... });
//   - Plain BrowserRouter SPA:
//       <WindowMount /> works as-is.

import { lazy, Suspense, type ReactNode } from "react";
import { DefaultGamePreloader } from "../chrome/loading";

/** The viewer, loaded on first mount. */
const InnerScene = lazy(async () => {
  const { default: WindowSceneViewer } = await import("./system/window");
  return {
    default: ({ fullPage = true, allowQueryParams = true, enableCustomOverlay = true }: SceneProps) => (
      <WindowSceneViewer fullPage={fullPage} allowQueryParams={allowQueryParams} enableCustomOverlay={enableCustomOverlay} />
    ),
  };
});

/** The viewer props a mount passes through. */
export type SceneProps = {
  /** Fill the page (`true`) or the parent element. */
  fullPage?: boolean;
  /** Let navigation state override the props. */
  allowQueryParams?: boolean;
  /** Show the React overlay over the game. */
  enableCustomOverlay?: boolean;
};

/** Props of {@link WindowMount}. */
export type WindowMountProps = SceneProps & {
  /** Shown while the viewer's code downloads. */
  fallback?: ReactNode;
};

/**
 * Mounts the Generic scene viewer behind `Suspense`.
 * @param props The viewer props and an optional fallback.
 */
export default function WindowMount({ fallback, ...sceneProps }: WindowMountProps) {
  return (
    <Suspense fallback={fallback ?? <DefaultGamePreloader />}>
      <InnerScene {...sceneProps} />
    </Suspense>
  );
}
