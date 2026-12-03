/* Firebase configuration — production project (permanent data + real Google login).
 *
 * The app talks to the cloud project from everywhere (localhost, Render, etc.).
 * Storage is not enabled on the Spark (free) plan, so photo uploads fall back to
 * embedding a small image directly in the Firestore document (see firebase-backend.js).
 *
 * Add ?local=1 to the URL to force the local SQLite mode for offline testing.
 */

window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyC9qbS16wolTRF-HtvQEtpWmi2-XGvI2WQ",
  authDomain: "lost-found-portal-b2cec.firebaseapp.com",
  projectId: "lost-found-portal-b2cec",
  storageBucket: "lost-found-portal-b2cec.firebasestorage.app",
  messagingSenderId: "80639500349",
  appId: "1:80639500349:web:4396762a4399bb7cc98a54",
  measurementId: "G-R1DZQP5DVX"
};

// No emulator in production — the app uses real Auth / Firestore / Storage.
window.FIREBASE_EMULATOR = null;
window.FIREBASE_READY = true;

(function applyLocalOverride() {
  if (new URLSearchParams(location.search).get("local") === "1") {
    window.FIREBASE_READY = false;
    window.FIREBASE_EMULATOR = null;
  }
})();
