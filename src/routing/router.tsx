'use client';

import { useEffect, useState } from 'react';
import WindowSceneViewer from '../window/system/window';
import GameManager from '../window/globals';
import { readNavStateStore, useUnifiedNavigation } from '../window/system/platform';

/** The play route the scene viewer is mounted on. */
const PLAY_ROUTE_PATH: string = '/play';

/**
 * Registers the route's remount function with `GameManager` while /play is mounted: it routes to /play with the new
 * scene URL (no page reload) and raises a generation number that keys the viewer, so the frame is created again (D16).
 * @returns The generation; it starts at 0 and increases by one for each remount.
 */
function useSceneRemounts(): number {
  const { navigate } = useUnifiedNavigation();
  const [generation, setGeneration] = useState<number>(0);
  useEffect(() => {
    GameManager.SetSceneRemountHook((sceneUrl: string) => {
      const currentNavState = readNavStateStore();
      navigate(PLAY_ROUTE_PATH, { ...currentNavState, sceneUrl, reloadPage: false });
      setGeneration((previousGeneration: number) => previousGeneration + 1);
    });
    return () => GameManager.SetSceneRemountHook(null);
  }, [navigate]);
  return generation;
}

/**
 * The /play route: mounts the Generic scene viewer and remounts it (new key) when a scene change needs a new frame.
 */
export default function PlayRoute() {
  const generation: number = useSceneRemounts();
  return (
    <WindowSceneViewer
      key={generation}
      fullPage={true}
      allowQueryParams={true}
      enableCustomOverlay={true}
    />
  );
}
