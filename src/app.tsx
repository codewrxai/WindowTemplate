import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { DefaultGamePreloader } from './chrome/loading';
import { ReactRouterNavAdapter } from './routing/adapter';
import { CodewrxBadge } from './chrome/codewrx-badge';
import Home from './pages/Home';
import './app.css'

// The /play route (the game frame, the bus, the splash and the overlay) loads on demand, so Home stays small.
const PlayRoute = lazy(() => import('./routing/router'));

/**
 * The router's base path. The app must boot under ANY serving prefix: "/" in dev, but "/play/<shareId>/" when a published
 * build is served by the platform. With a relative vite base (base: "./"), import.meta.env.BASE_URL is "./"; resolving it
 * against the document URL yields the real mount point at runtime.
 * @returns The base path, for example "/".
 */
function appBasename(): string {
  return new URL(import.meta.env.BASE_URL, window.location.href).pathname;
}

/** The app: Home at "/", the game at "/play". */
function App() {
  return (
    <BrowserRouter basename={appBasename()}>
      <ReactRouterNavAdapter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/play" element={
            <Suspense fallback={<DefaultGamePreloader />}>
              <PlayRoute />
            </Suspense>
          } />
        </Routes>
        <CodewrxBadge />
      </ReactRouterNavAdapter>
    </BrowserRouter>
  )
}

export default App
