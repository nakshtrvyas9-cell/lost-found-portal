# Firebase Setup (Authentication + Firestore + Storage)

Website do mode me chal sakti hai — dono ek hi code se:

- **Local mode**: data `lost_found.db` me SQLite me, koi login nahi. Tab chalta hai jab `static/firebase-config.js` me `FIREBASE_READY` false ho (ya `?local=1` query param ho).
- **Firebase mode** (abhi **production me chalu**): login page + data **Cloud Firestore** me. Config me real project ka `FIREBASE_CONFIG` hai, `FIREBASE_EMULATOR = null` hai, isliye `fbApi()` cloud Firebase use karta hai. UI bilkul same rehta hai.

## Live project (production)

- **Live URL**: https://lost-found-portal-v2z2.onrender.com/
- **Project ID**: `lost-found-portal-b2cec` (Spark/free plan)
- **Auth providers**: Email/Password + Google — dono enabled
- **Authorized domain**: `lost-found-portal-v2z2.onrender.com` (Google OAuth ke liye)
- **Firestore**: `(default)` database, `nam5 (United States)`, **Production mode** — rules `firestore.rules` se deploy ki gayi
- **Demo login**: `demo@lostfound.test` / `demo1234` (cloud Auth me banaya gaya)
- **Data**: Firestore me persist hota hai — Render restart/deploy par bhi nahi jata

> **Storage limitation**: Spark plan par Cloud Storage enable nahi hota (Blaze paid plan chahiye). Isliye photo upload ka fallback hai — chhoti images (< ~500 KB) Firestore document ke andar data URL ke taur par save hoti hain. Badi photo ke liye project ko Blaze par upgrade karke Storage enable karna padega (sirf console setting, code change nahi).

> **?local=1**: kisi bhi URL par ye param lagane par app local SQLite mode me chal jati hai (offline testing ke liye).

## Local development (emulator — optional)

Pehle emulator setup tha; ab production config file me hai, isliye locally bhi cloud project use hoga. Emulator wapas test karne ke liye `static/firebase-config.js` me demo config + emulator object restore karo aur neeche wale commands chalao.

## 0. Purana emulator setup (reference ke liye)

Project me pehle se emulator config hai, isliye login + Firestore + Storage **locally** chal rahe hain:

- Auth emulator: `http://127.0.0.1:9099`
- Firestore emulator: `127.0.0.1:8080` (Emulator UI: `http://127.0.0.1:4000`)
- Storage emulator: `127.0.0.1:9199`
- Project id: `demo-lost-found` (demo project — real billing/production ke liye nahi)
- Config: `static/firebase-config.js` (`FIREBASE_CONFIG` + `FIREBASE_EMULATOR`)
- Rules: `firestore.rules` + `storage.rules` (neeche §1.3)
- SDK: CDN se `firebase-*-compat.js` v10.12.2 (app, auth, firestore, **storage**)

**Start karne ka tarika** — `start.ps1` dono cheezein khud start karta hai (emulator + Python server), ya manually:

```powershell
$env:JAVA_HOME = "$env:LOCALAPPDATA\Temp\opencode\jre21\jdk-21.0.13.1+2-jre"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
firebase emulators:start --only auth,firestore,storage --project demo-lost-found
```

(Emulator ko Java 21+ chahiye — portable JRE yahan extract hai. `firebase-tools` install chahiye: `npm i -g firebase-tools`.)

Server ke baad **http://127.0.0.1:8000** kholo → login page aayega.
Test account: `demo@lostfound.test` / `demo1234` (ya **Create account** se naya bana lo).

### Google sign-in (emulator me bhi chalta hai)

Login page ka **Continue with Google** button emulator ke mock Google widget par khulta hai:

1. Button click karo → popup me *Auth Emulator IDP Login Widget* khulega.
2. **Add new account** → Email (jaise `aarav.sharma@gmail.com`) + Display name → **Sign in with Google.com**.
3. Popup band hoga aur aap signed-in milenge (`provider: google.com`).

Ye **mock** hai — asli Google accounts nahi chalte, kyunki emulator internet par OAuth nahi karta. Real Google login ke liye §2 me cloud project setup karo.

> Note: popup blocker ko allow karna padta hai, aur CSP me `apis.google.com` / `accounts.google.com` allow hain (`app.py` ke CSP me).

> Firebase SDK apna pila banner niche dikhata hai: *"Running in emulator mode..."* — ye normal hai.

## 1. Security model (ye already enforced hai)

### 1.1 Ownership (`owner_uid`)
Har create par client apna `owner_uid` = signed-in user ka UID stamp karta hai, aur `meta/counters` se **race-free ID** allocate hoti hai (transaction). Records par `created_at` bhi jata hai.

### 1.2 Roles
- **Normal user**: apni reports padh/sakta hai, sirf apni edit/delete kar sakta hai.
- **Admin**: `admins/{uid}` collection me doc hone par saare edit/delete kar sakta hai. **Admin list sirf Firebase/Emulator console se banati hai** — app se khud ko promote nahi kar sakte.

Emulator me admin banane ke liye: http://127.0.0.1:4000/firestore → `admins` collection → doc ID = user ka UID. (UID milta hai: Authentication tab me user khole, ya browser console me `fbUid()`.)

UI Delete button sirf owner/admin ko dikhta hai (`canDelete()`), aur rules uske bina DELETE ko waise bhi rok dete hain.

### 1.3 Rules (cloud par bhi yahi copy-paste karo)
Firestore → **Rules** me `firestore.rules` ki file ka content, aur Storage → **Rules** me `storage.rules`:

- signed-in user hi padh sakta hai
- create par `owner_uid == request.auth.uid` zaroori hai
- update/delete: owner ya admin
- photo: sirf `image/*`, max 2 MB, sirf `photos/` path par

### 1.4 Photos
Form me photo data URL aati hai → client use **Firebase Storage** me upload karke sirf download URL Firestore me save karta hai (doc 1 MB limit safe). Storage enabled na ho to <800 KB photo document me hi chalti hai, warna clear error aata hai.

## 2. Asli (cloud) Firebase project par switch

1. https://console.firebase.google.com par jao → **Add project**.
2. **Authentication** → Get started → **Sign-in method** me se:
   - **Google** enable karo (support email choose karo) — ye "Continue with Google" button ko asli karega
   - **Email/Password** bhi enable karo
3. **Firestore Database** → Create database → test/production mode me se koi ek.
4. **Storage** → Get started → rules file `storage.rules` jaisa hi rakho.

**Authorized domains** (Authentication → Settings → Authorized domains) me apna domain zaroor add karo — warna Google popup `unauthorized-domain` dega. localhost/127.0.0.1 wahan pehle se hote hain.

### Web app ka config

Authentication → **Web app** register karo (ya Project settings → Your apps). Jo config milta hai wo `static/firebase-config.js` me paste karo aur `FIREBASE_EMULATOR` block null karo:

```js
window.FIREBASE_CONFIG = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  storageBucket: "your-project.appspot.com",
  appId: "1:123...:web:abc..."
};

window.FIREBASE_READY = true;
window.FIREBASE_EMULATOR = null;   // ← cloud par aane ke liye ye hatao
```

Rules ki files (`firestore.rules`, `storage.rules`) console me paste kar do, aur ek admin doc banao (`admins/{aapka-uid}`).

Save karke page reload karo — ab wahi login page asli Google/email login karega.

## 3. Kaise use karein

- Login page par **Continue with Google** ya email/password se sign up/sign in.
- Andar aate hi dashboard aur saare pages wahi kaam karte hain, bas data ab Firestore me save hota hai.
- Topbar right me **Logout** button Firebase mode me dikhta hai.
- Top nav ke paas mode label: `Firebase mode (emulator)` ya `Local server online`.

> Agar CDN load na ho (internet band), to site automatically local mode par wapas aa jayegi — data phir `lost_found.db` me jayega.

## 4. Data kaise dekhein / saaf karein

- Emulator UI: **http://127.0.0.1:4000** → Firestore tab me saare documents, Authentication tab me users, Storage tab me photos.
- `start.ps1` se start karne par data `emulator-data/` me save hota hai (`--export-on-exit`), isliye restart ke baad bhi login aur records bache rehte hain.
- Saara data saaf karne ke liye: site ke andar **Del** buttons use karo (owner/admin hone chahiye), ya band karke `emulator-data` folder delete kar do (agli baar fresh/empty start).

## 5. Production checklist (deploy se pehle)

1. ✅ Server-side validation + security headers (`app.py`)
2. ✅ Race-free IDs, owner stamping, admin/owner delete rules
3. ✅ Photos → Storage (URL only in Firestore), 2 MB limit
4. ❌ Demo account (`demo@lostfound.test`) hatao aur rules cloud par deploy karo
5. ❌ HTTPS + domain: Firebase Hosting (`firebase deploy --only hosting`) ya koi reverse proxy; `python app.py` ko sirf proxy ke peeche hi `HOST=0.0.0.0` par chalao
6. ❌ Backups: Firestore automated backups enable karo
