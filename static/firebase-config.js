/* Firebase configuration.
 *
 * Two modes, chosen automatically from this file + where the site is hosted:
 *
 *   1. DEMO / LOCAL (default):  apiKey "demo-api-key" + the local emulator.
 *      Works only on this machine, where `start.ps1` runs the emulators.
 *   2. CLOUD:  paste a real config from the Firebase console below and the site
 *      talks to production Firebase from anywhere (Render, etc.).
 *
 * Deployment logic (see the IIFE at the bottom):
 *   - demo config + localhost  -> emulator mode          (development)
 *   - demo config + Render/etc -> Firebase switched OFF   -> local SQLite API, no login
 *   - real config + anywhere   -> real Firebase Auth/Firestore/Storage
 */

window.FIREBASE_CONFIG = {
  apiKey: "demo-api-key",
  authDomain: "demo-lost-found.firebaseapp.com",
  projectId: "demo-lost-found",
  storageBucket: "demo-lost-found.appspot.com",
  appId: "1:1234567890:web:demolostfound"
};

// Null = talk to production Firebase. Set only for local emulator development.
window.FIREBASE_EMULATOR = {
  auth: "http://127.0.0.1:9099",
  firestoreHost: "127.0.0.1",
  firestorePort: 8080,
  storageHost: "127.0.0.1",
  storagePort: 9199
};

(function decideMode() {
  const cfg = window.FIREBASE_CONFIG || {};
  const isDemoConfig = cfg.apiKey === "demo-api-key" || !cfg.apiKey;
  const host = location.hostname;
  const isLocalHost = host === "localhost" || host === "127.0.0.1" ||
                      host === "::1" || host === "[::1]" || host === "";

  // Manual override: /?local=1 forces the local SQLite mode (useful to preview
  // exactly what the Render build will do without leaving the dev machine).
  if (new URLSearchParams(location.search).get("local") === "1") {
    window.FIREBASE_READY = false;
    window.FIREBASE_EMULATOR = null;
    return;
  }
  if (isDemoConfig) {
    // Emulator exists only on the dev machine. Anywhere else (Render, Vercel…)
    // disable Firebase entirely so the app falls back to the local SQLite API
    // instead of hanging on a login page that can never connect.
    window.FIREBASE_READY = isLocalHost;
    window.FIREBASE_EMULATOR = isLocalHost ? window.FIREBASE_EMULATOR : null;
  } else {
    // Real config: use production Firebase from anywhere, never the emulator.
    window.FIREBASE_READY = true;
    window.FIREBASE_EMULATOR = null;
  }
})();
