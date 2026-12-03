# Lost & Found Management System — Website

A complete full-stack web app built from the original SQL project. Zero external packages: Python standard library + SQLite.

**🌐 Live: https://lost-found-portal-v2z2.onrender.com/** — Firebase Auth (Google + email/password) + Firestore; data is permanent and survives Render redeploys. Demo login: `demo@lostfound.test` / `demo1234`. See `FIREBASE_SETUP.md`.

## Run

Double-click `start.ps1` — it starts the **Firebase emulators** (Auth + Firestore + Storage) if they aren't running, then the Python server, then opens the browser. Requirements: Python, Node (`npm i -g firebase-tools`) and Java 21+ (a portable JRE is already referenced in the script).

Or manually:

```powershell
# 1) emulators (optional — without them the site falls back to local mode)
firebase emulators:start --only auth,firestore,storage --project demo-lost-found

# 2) server
python app.py
```

Then open **http://127.0.0.1:8000** → login page. Sign in with **Continue with Google** (emulator's mock Google widget — add an account in the popup), or use the test login `demo@lostfound.test` / `demo1234`, or **Create account** for a new one.

## Features

- **Dashboard** — live counts of lost/found items, pending & returned matches, recent activity and a per-category bar chart.
- **Report Lost / Report Found** — directly available from the top bar. Enter real details (item, category, reporter, date, place, description) and optionally attach a photo (up to 1.5 MB). The submitted report appears on the website immediately and is saved permanently.
- **Lost Items** — report, edit, reopen/mark returned, delete; search by text and filter by category or status.
- **Found Items** — same tools as lost items.
- **Matches** — pair a lost item with a found item, mark returned / reopen, edit and delete.
- **Users** — add, edit and delete registered people.
- **Categories** — add, edit and delete categories.
- **Login page** — Firebase Authentication: **Continue with Google** (works against the emulator's mock Google widget, and against real Google once a cloud project is configured), plus email/password sign in / sign up; Logout button in the top bar, session survives page reload.
- **Two backends**: the same UI works with **Firebase Auth + Firestore** (currently active via the local Firebase emulator — login + saved data without any Google account) and falls back to the local `lost_found.db` SQLite database if the Firebase SDK is unavailable. See `FIREBASE_SETUP.md` for switching to a real cloud Firebase project.

## Security & production hardening

- **Ownership**: every record is stamped with `owner_uid`; Firestore rules only let the owner (or an admin in `admins/{uid}`) update/delete it. Delete buttons are hidden for everyone else.
- **Race-free IDs**: numeric IDs come from a `meta/counters` document inside a transaction — no duplicate IDs under concurrent reports.
- **Validation**: `app.py` validates types, dates (`YYYY-MM-DD`), status enums, email format, text length and photo size (1.5 MB), and caps request bodies at 4 MB.
- **Headers**: CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` on every response; no server version banner.
- **Photos**: uploaded to Firebase Storage (max 2 MB, `image/*` only) — Firestore documents only store the URL.
- **Roles**: normal users manage their own reports; admins are granted only from the Firebase console.

## Design system

The UI follows the **Figma marketing design system**: monochrome chrome on a white canvas with pastel **color-block sections** (`#e3ff96` lime counts block, `#fdf3e3` cream chart block) at 24px radius / 48px padding.

- **Type**: Inter variable (weights 320 / 330 / 340 / 480 / 540 / 700) for everything, JetBrains Mono for eyebrows, captions and table headers — always uppercase with positive tracking.
- **Buttons**: every CTA is a pill. Black pill = primary (`{button-primary}`), white pill with hairline = secondary, plain text = tertiary. Active nav tabs and active status chips reuse the black primary surface (selected = primary).
- **Depth**: hairlines and color blocks only — no shadows on content cards, no gradients, no gray body text.
- All tokens live at the top of `static/styles.css` (`--block-lime`, `--hairline`, `--pill`, `--section` …).

## Files

| File | Purpose |
|---|---|
| `app.py` | HTTP server + REST API + SQLite database (validation, security headers) |
| `static/index.html` | App shell / pages + Firebase login markup |
| `static/styles.css` | Styling |
| `static/app.js` | Frontend logic (local API / Firebase dispatch, forms, tables) |
| `static/firebase-config.js` | Firebase config (emulator config by default; paste real config for cloud) |
| `static/firebase-backend.js` | Firebase Auth + Firestore + Storage implementation (IDs, ownership, photo upload) |
| `firestore.rules` / `storage.rules` | Security rules (owner/admin writes, 2 MB image uploads) |
| `FIREBASE_SETUP.md` | Step-by-step Firebase setup + production checklist |
| `start.ps1` | One-click start |
| `lost_found.db` | SQLite database (generated on first run) |

## API

`GET /api/dashboard`, `GET /api/lost`, `GET /api/found`, `GET /api/matches`, `GET /api/users`, `GET /api/categories`, `GET /api/lookup`; `POST`, `PUT /api/<resource>/<id>` and `DELETE /api/<resource>/<id>` for writing.

## Deploy (Render)

The repo ships with `render.yaml` (Web Service, Python, `pip install -r requirements.txt`, start `python app.py`, health check `/health`). To deploy your own copy:

1. Push this repo to GitHub.
2. Render → **New → Web Service** → connect the repo (Render auto-fills Python build/start commands).
3. Pick the **Free** plan → **Deploy web service**.

On Render the app detects it is not on `localhost` and runs in **local SQLite mode** (no Firebase, no login) — `app.py` binds `0.0.0.0` and exposes `GET /health`.

> ℹ️ App ab **cloud Firebase** use karti hai (Spark plan): Auth + Firestore permanent hain, Render disk par kuch nahi likha jata. Free instance inactivity par sleep hota hai — pehla request ~50 s le sakta hai. Storage (photo upload) Spark plan par unavailable hai; chhoti photos Firestore document me inline save hoti hain.

## Clear all data

Stop the server, delete `lost_found.db`, then start again — a fresh empty database is created. Existing records can also be removed one by one with the **Del** buttons in the Users, Categories and Items pages.
