/* Firebase backend: Authentication + Firestore.
   Loaded only when static/firebase-config.js has real values. */
(function () {
  if (!window.FIREBASE_READY || typeof firebase === "undefined") return;

  firebase.initializeApp(window.FIREBASE_CONFIG);
  const auth = firebase.auth();
  const db = firebase.firestore();
  if (window.FIREBASE_EMULATOR) {
    const emu = window.FIREBASE_EMULATOR;
    auth.useEmulator(emu.auth);
    db.useEmulator(emu.firestoreHost, emu.firestorePort);
    if (emu.storagePort && typeof firebase.storage === "function") {
      firebase.storage().useEmulator(emu.storageHost, emu.storagePort);
    }
  }
  window.FB_AUTH = auth;
  window.FB_READY = true;

  const COLL = {
    lost: "lost_items", found: "found_items", matches: "matches",
    users: "users", categories: "categories",
    lost_items: "lost_items", found_items: "found_items"
  };
  const IDF = {
    lost_items: "lost_id", found_items: "found_id", matches: "match_id",
    users: "user_id", categories: "category_id"
  };

  const NUMERIC = ["user_id", "category_id", "lost_id", "found_id"];
  function normalize(record) {
    NUMERIC.forEach(k => { if (k in record) record[k] = Number(record[k]); });
    return record;
  }

  function currentUid() {
    const u = auth.currentUser;
    if (!u) throw new Error("You are signed out — please log in again.");
    return u.uid;
  }

  /* Race-safe numeric IDs: a transaction increments a per-collection counter.
     Falls back to (existing max + 1) the first time a counter is used. */
  async function nextId(coll, idField) {
    const counterRef = db.collection("meta").doc("counters");
    let allocated = 0;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(counterRef);
      let base = snap.exists ? Number(snap.data()[coll]) || 0 : 0;
      if (!base) {
        const existing = await db.collection(coll).get();
        base = Math.max(0, ...existing.docs.map(d => Number(d.data()[idField]) || 0));
      }
      allocated = base + 1;
      tx.set(counterRef, { [coll]: allocated }, { merge: true });
    });
    return allocated;
  }

  /* Decode a data URL without fetch() — CSP connect-src does not allow data:. */
  function dataUrlToBlob(dataUrl) {
    const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
    if (!m) throw new Error("Invalid photo data");
    const type = m[1] || "image/jpeg";
    let bytes;
    if (m[2]) {
      const bin = atob(m[3]);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(m[3]));
    }
    return new Blob([bytes], { type });
  }

  /* Photos travel as data URLs from the form; store them in Firebase Storage
     (2 MB limit per object) and persist only the download URL. */
  async function storePhoto(dataUrl) {
    if (!dataUrl || !String(dataUrl).startsWith("data:")) return dataUrl || "";
    const blob = dataUrlToBlob(dataUrl);
    if (blob.size > 1.5 * 1024 * 1024) throw new Error("Photo too large — please use an image under 1.5 MB");
    try {
      const path = "photos/" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + ".jpg";
      const ref = firebase.storage().ref().child(path);
      const done = await ref.put(blob, { contentType: blob.type || "image/jpeg" });
      return await done.ref.getDownloadURL();
    } catch (err) {
      // Storage not enabled (Spark plan) or blocked by rules: keep small photos
      // inline in the Firestore document instead (under the 1 MB document limit).
      if (dataUrl.length < 600 * 1024) return dataUrl;
      throw new Error("Photo upload unavailable (Firebase Storage not enabled) — please use an image under 500 KB");
    }
  }

  async function all(key) {
    const snap = await db.collection(COLL[key]).get();
    return snap.docs.map(d => d.data());
  }

  async function snapshot() {
    const [users, categories, lost, found, matches] = await Promise.all([
      all("users"), all("categories"), all("lost_items"), all("found_items"), all("matches")
    ]);
    const umap = {}, cmap = {};
    users.forEach(u => { umap[String(u.user_id)] = u; });
    categories.forEach(c => { cmap[String(c.category_id)] = c; });
    const decorate = item => Object.assign({}, item, {
      user_name: (umap[String(item.user_id)] || {}).name || "",
      category_name: (cmap[String(item.category_id)] || {}).category_name || ""
    });
    return {
      users, categories, matches,
      lost: lost.map(decorate),
      found: found.map(decorate),
      umap, cmap
    };
  }

  function decorateMatch(m, s) {
    const l = s.lost.find(x => String(x.lost_id) === String(m.lost_id)) || {};
    const f = s.found.find(x => String(x.found_id) === String(m.found_id)) || {};
    return {
      match_id: m.match_id, match_status: m.match_status, returned_date: m.returned_date || null,
      owner_uid: m.owner_uid || "",
      lost_id: m.lost_id, lost_item: l.item_name || "", lost_location: l.lost_location || "", lost_date: l.lost_date || "",
      found_id: m.found_id, found_item: f.item_name || "", found_location: f.found_location || "", found_date: f.found_date || "",
      category_name: l.category_name || "", lost_by: l.user_name || "", found_by: f.user_name || ""
    };
  }

  window.fbApi = async function (path, options) {
    options = options || {};
    const parts = path.split("?");
    const pathname = parts[0];
    const q = new URLSearchParams(parts[1] || "");
    const method = options.method || "GET";
    const body = options.body ? JSON.parse(options.body) : {};

    if (method === "GET") {
      const s = await snapshot();
      const byIdDesc = (a, field) => a.slice().sort((x, y) => Number(y[field]) - Number(x[field]));

      if (pathname === "/lookup") {
        return {
          users: s.users.map(x => ({ user_id: x.user_id, name: x.name })),
          categories: s.categories.map(x => ({ category_id: x.category_id, category_name: x.category_name })),
          lost: byIdDesc(s.lost, "lost_id").map(x => ({ lost_id: x.lost_id, item_name: x.item_name, category_name: x.category_name })),
          found: byIdDesc(s.found, "found_id").map(x => ({ found_id: x.found_id, item_name: x.item_name, category_name: x.category_name }))
        };
      }

      if (pathname === "/dashboard") {
        return {
          counts: {
            lost: s.lost.length, found: s.found.length,
            pending: s.matches.filter(m => m.match_status === "Pending").length,
            returned: s.matches.filter(m => m.match_status === "Returned").length,
            users: s.users.length, categories: s.categories.length
          },
          recent_lost: byIdDesc(s.lost, "lost_id").slice(0, 5),
          recent_found: byIdDesc(s.found, "found_id").slice(0, 5),
          by_category: s.categories.map(c => ({
            category_name: c.category_name,
            lost: s.lost.filter(x => String(x.category_id) === String(c.category_id)).length,
            found: s.found.filter(x => String(x.category_id) === String(c.category_id)).length
          }))
        };
      }

      if (pathname === "/lost" || pathname === "/found") {
        const isLost = pathname === "/lost";
        let rows = isLost ? s.lost : s.found;
        const locField = isLost ? "lost_location" : "found_location";
        const idField = isLost ? "lost_id" : "found_id";
        const search = (q.get("search") || "").trim().toLowerCase();
        const category = q.get("category");
        const status = q.get("status");
        if (search) {
          rows = rows.filter(x => [x.item_name, x.description, x[locField]]
            .some(v => String(v || "").toLowerCase().includes(search)));
        }
        if (category) rows = rows.filter(x => String(x.category_id) === String(category));
        if (status) rows = rows.filter(x => String(x.status) === String(status));
        return byIdDesc(rows, idField);
      }

      if (pathname === "/matches") return s.matches.map(m => decorateMatch(m, s));
      if (pathname === "/users") return s.users;
      if (pathname === "/categories") return s.categories;
      throw new Error("Unknown endpoint");
    }

    if (method === "POST") {
      const key = pathname.replace(/^\/api\//, "").replace(/^\//, "");
      const coll = COLL[key];
      if (!coll) throw new Error("Unknown endpoint");
      const idField = IDF[coll];
      const uid = currentUid();
      const record = normalize(Object.assign({}, body));
      if (record.photo) record.photo = await storePhoto(record.photo);
      if (coll === "lost_items") {
        record.description = record.description || "";
        record.status = record.status || "Lost";
      } else if (coll === "found_items") {
        record.description = record.description || "";
        record.found_location = record.found_location || "";
        record.status = record.status || "Found";
      } else if (coll === "matches") {
        record.match_status = record.match_status || "Pending";
        record.returned_date = record.returned_date || null;
      }
      record.owner_uid = uid;
      record.created_at = firebase.firestore.FieldValue.serverTimestamp();
      record[idField] = await nextId(coll, idField);
      await db.collection(coll).doc(String(record[idField])).set(record);
      delete record.created_at; // server timestamp resolves on read
      return record;
    }

    if (method === "PUT" || method === "DELETE") {
      const clean = pathname.replace(/^\/api\//, "").replace(/^\//, "");
      const seg = clean.split("/");
      const coll = COLL[seg[0]];
      if (!coll) throw new Error("Unknown endpoint");
      currentUid(); // rules require a signed-in user
      const ref = db.collection(coll).doc(String(seg[1]));
      const existing = await ref.get();
      if (!existing.exists) throw new Error("Record not found");
      if (method === "DELETE") {
        await ref.delete();
        return { deleted: true };
      }
      if (body.photo) body.photo = await storePhoto(body.photo);
      const patch = normalize(Object.assign({}, body));
      await ref.update(patch);
      return Object.assign({}, existing.data(), patch);
    }

    throw new Error("Unsupported request");
  };

  window.fbOnAuth = cb => auth.onAuthStateChanged(cb);
  window.fbGoogle = () => auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
  window.fbEmailSignIn = (email, password) => auth.signInWithEmailAndPassword(email, password);
  window.fbEmailSignUp = (email, password) => auth.createUserWithEmailAndPassword(email, password);

  /* Auth accounts live in Firebase Authentication, but the app's Users page
     reads the `users` Firestore collection. Create a matching profile the
     first time a user signs in so their login actually shows up in the app. */
  window.fbEnsureUser = async function () {
    const u = auth.currentUser;
    if (!u) return null;
    const ref = db.collection("users");
    const q = ref.where("auth_uid", "==", u.uid).limit(1);
    const first = await q.get();                       // fast path
    if (!first.empty) return first.docs[0].data();

    const email = u.email || "";
    const id = await nextId("users", "user_id");
    let created = null;
    // Re-check inside a transaction: two tabs signing in at once cannot both
    // create a profile for the same auth user (the tx re-reads after a commit).
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(q);
      if (!snap.empty) { created = snap.docs[0].data(); return; }
      created = {
        user_id: id,
        name: u.displayName || email.split("@")[0] || "User",
        email: email,
        auth_uid: u.uid,
        owner_uid: u.uid,
        created_at: firebase.firestore.FieldValue.serverTimestamp()
      };
      tx.set(ref.doc(String(id)), created);
    });
    return created;
  };
  window.fbSignOut = () => auth.signOut();
  /* Admins are listed in the `admins` collection (one doc per UID). Bootstrap
     one from the Firebase/Emulator console — see FIREBASE_SETUP.md. */
  window.fbIsAdmin = async () => {
    const u = auth.currentUser;
    if (!u) return false;
    try {
      const doc = await db.collection("admins").doc(u.uid).get();
      return doc.exists;
    } catch (_) { return false; }
  };
  window.fbUid = () => (auth.currentUser ? auth.currentUser.uid : null);
})();
