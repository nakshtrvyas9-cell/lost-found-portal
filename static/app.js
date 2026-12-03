/* Lost & Found Portal — frontend */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const ID_KEY = { lost: 'lost_id', found: 'found_id', matches: 'match_id', users: 'user_id', categories: 'category_id' };
const ENDPOINT = { lost: '/lost', found: '/found', matches: '/matches', users: '/users', categories: '/categories' };
const TITLES = {
  dashboard: ['Dashboard', 'Overview of the lost and found portal'],
  lost: ['Lost Items', 'Report, search and manage lost belongings'],
  found: ['Found Items', 'Report, search and manage found belongings'],
  matches: ['Matches', 'Pair lost items with found items and track returns'],
  users: ['Users', 'People registered in the portal'],
  categories: ['Categories', 'Categories used when reporting items'],
};
const EYEBROWS = {
  dashboard: 'Overview', lost: 'Reports', found: 'Reports',
  matches: 'Registry', users: 'People', categories: 'Taxonomy',
};
const FORM_EYEBROWS = {
  lost: 'Lost item', found: 'Found item', matches: 'Match', users: 'User', categories: 'Category',
};

let lookup = { users: [], categories: [], lost: [], found: [] };
let current = 'dashboard';

/* ---------- roles ---------- */
let IS_ADMIN = false;
let MY_UID = null;

async function refreshRole() {
  if (!(window.FB_READY && window.fbUid)) { MY_UID = null; IS_ADMIN = false; return; } // local mode: open
  MY_UID = window.fbUid() || null;
  try { IS_ADMIN = window.fbIsAdmin ? await window.fbIsAdmin() : false; }
  catch (_) { IS_ADMIN = false; }
}

/* Local mode has no ownership; in Firebase mode only the owner or an admin may
   delete a record (mirrors what firestore.rules enforces server-side). */
function canDelete(rec) {
  if (!window.fbApi) return true;
  if (!MY_UID) return false;
  if (IS_ADMIN) return true;
  return !!(rec && rec.owner_uid && String(rec.owner_uid) === String(MY_UID));
}
const delBtn = (type, id, rec) => canDelete(rec)
  ? `<button class="btn btn-text small" data-action="delete" data-type="${type}" data-id="${id}">Del</button>`
  : '';

/* ---------- utils ---------- */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (v) => v ? new Date(v + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

async function api(path, options = {}) {
  if (window.FB_READY && window.fbApi) return window.fbApi(path, options);
  const res = await fetch('/api' + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let data = {};
  try { data = await res.json(); } catch (_) { /* empty body */ }
  if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.className = 'toast', 2800);
}

async function refreshLookup() { lookup = await api('/lookup'); }

/* ---------- navigation ---------- */
function go(page) {
  current = page;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
  const [title, sub] = TITLES[page];
  $('#page-title').textContent = title;
  $('#page-subtitle').textContent = sub;
  const eb = $('#page-eyebrow');
  if (eb) eb.textContent = EYEBROWS[page] || title;
  loadPage(page);
}

async function loadPage(page) {
  try {
    if (page === 'dashboard') {
      const d = await api('/dashboard');
      renderDashboard(d);
    } else if (page === 'lost' || page === 'found') {
      const kind = page;
      const q = new URLSearchParams({
        search: $('#' + kind + '-search').value,
        category: $('#' + kind + '-category').value,
        status: $('#' + kind + '-status').value,
      });
      const rows = await api('/' + kind + '?' + q.toString());
      $('#' + kind + '-list').innerHTML = rows.length
        ? rows.map(r => itemCard(r, kind)).join('')
        : `<div class="empty">Abhi koi ${kind} item nahi hai. Upar "+ Report ${kind === 'lost' ? 'Lost' : 'Found'}" se apni pehli report daalein.</div>`;
    } else if (page === 'matches') {
      const rows = await api('/matches');
      $('#matches-table').innerHTML = matchesTable(rows);
    } else if (page === 'users') {
      const rows = await api('/users');
      $('#users-table').innerHTML = usersTable(rows);
    } else if (page === 'categories') {
      const rows = await api('/categories');
      $('#categories-table').innerHTML = categoriesTable(rows);
    }
  } catch (err) { toast(err.message, true); }
}

/* ---------- dashboard ---------- */
function renderDashboard(d) {
  const c = d.counts;
  const stats = [
    ['lost', '⚠', c.lost, 'Lost items'], ['found', '✓', c.found, 'Found items'],
    ['pending', '◷', c.pending, 'Pending matches'], ['returned', '↩', c.returned, 'Returned items'],
  ];
  $('#stats').innerHTML = stats.map(([cls, ic, n, label]) =>
    `<div class="stat ${cls}"><div class="ic">${ic}</div><div><b>${n}</b><span>${label}</span></div></div>`).join('');

  const mini = (rows, kind) => rows.length ? rows.map(r => {
    const id = kind === 'lost' ? r.lost_id : r.found_id;
    const loc = kind === 'lost' ? r.lost_location : r.found_location;
    const dt = kind === 'lost' ? r.lost_date : r.found_date;
    return `<div class="mini-row"><div class="thumb">${kind === 'lost' ? '⚠' : '✓'}</div>
      <div class="who"><b>${esc(r.item_name)}</b><span>${esc(r.category_name)} · ${esc(loc || '—')}</span></div>
      <small>${fmtDate(dt)}</small><span class="badge ${esc(r.status)}">${esc(r.status)}</span></div>`;
  }).join('') : '<div class="muted" style="padding:14px">Nothing here yet.</div>';
  $('#recent-lost').innerHTML = mini(d.recent_lost, 'lost');
  $('#recent-found').innerHTML = mini(d.recent_found, 'found');

  const max = Math.max(1, ...d.by_category.map(x => x.lost + x.found));
  $('#chart').innerHTML = d.by_category.length ? d.by_category.map(x => {
    const lw = Math.round(x.lost / max * 100), fw = Math.round(x.found / max * 100);
    return `<div class="chart-row"><span class="name">${esc(x.category_name)}</span>
      <span class="bars"><i class="bar l" style="width:${lw}%"></i><i class="bar f" style="width:${fw}%"></i></span>
      <span class="muted num">${x.lost} / ${x.found}</span></div>`;
  }).join('') + '<div class="legend"><span><i style="background:#000000"></i>Lost</span><span><i style="background:rgba(0,0,0,.28)"></i>Found</span></div>'
    : '<div class="empty block-empty">No categories yet — add one from the Categories page to start reporting.</div>';
}

/* ---------- cards & tables ---------- */
function itemCard(it, kind) {
  const isLost = kind === 'lost';
  const id = it[ID_KEY[kind]];
  const loc = isLost ? it.lost_location : it.found_location;
  const date = isLost ? it.lost_date : it.found_date;
  const base = isLost ? 'Lost' : 'Found';
  const next = it.status === base ? 'Returned' : base;
  return `<div class="item">
    ${it.photo ? `<img class="item-photo" src="${esc(it.photo)}" alt="photo of ${esc(it.item_name)}">` : ''}
    <div class="item-top"><div><h3>${esc(it.item_name)}</h3><div class="id">#${id} · ${esc(it.category_name)}</div></div>
      <span class="badge ${esc(it.status)}">${esc(it.status)}</span></div>
    <p>${esc(it.description || 'No description provided.')}</p>
    <div class="meta"><span>&#128205; ${esc(loc || '—')}</span><span>&#128197; ${fmtDate(date)}</span><span>&#128100; ${esc(it.user_name)}</span></div>
    <div class="item-foot"><small>ID #${id}</small><div class="item-actions">
      <button class="btn btn-primary small" data-action="toggle-status" data-kind="${kind}" data-id="${id}" data-status="${next}">${next === 'Returned' ? 'Mark returned' : 'Reopen'}</button>
      <button class="btn btn-secondary small" data-action="edit" data-type="${kind}" data-id="${id}">Edit</button>
      ${delBtn(kind, id, it)}
    </div></div></div>`;
}

function matchesTable(rows) {
  if (!rows.length) return '<div class="empty">No matches yet — create one to connect a lost item with a found item.</div>';
  return `<table><thead><tr><th>Match</th><th>Lost item</th><th>Found item</th><th>Status</th><th>Returned</th><th></th></tr></thead><tbody>
    ${rows.map(m => `<tr>
      <td class="row-title num">#${m.match_id}</td>
      <td>${esc(m.lost_item)}<span class="sub">${esc(m.category_name)} · ${esc(m.lost_location)} · ${esc(m.lost_by)}</span></td>
      <td>${esc(m.found_item)}<span class="sub">${esc(m.found_location)} · ${esc(m.found_by)}</span></td>
      <td><span class="badge ${esc(m.match_status)}">${esc(m.match_status)}</span></td>
      <td class="num">${fmtDate(m.returned_date)}</td>
      <td><div class="item-actions">
        <button class="btn btn-primary small" data-action="toggle-match" data-id="${m.match_id}" data-status="${m.match_status === 'Pending' ? 'Returned' : 'Pending'}">${m.match_status === 'Pending' ? 'Mark returned' : 'Reopen'}</button>
        <button class="btn btn-secondary small" data-action="edit" data-type="matches" data-id="${m.match_id}">Edit</button>
        ${delBtn('matches', m.match_id, m)}
      </div></td></tr>`).join('')}
  </tbody></table>`;
}

function usersTable(rows) {
  if (!rows.length) return '<div class="empty">No people registered yet — use "+ Add User" to create the first profile.</div>';
  return `<table><thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Phone</th><th>Department</th><th></th></tr></thead><tbody>
    ${rows.map(u => `<tr><td class="num">${u.user_id}</td><td class="row-title">${esc(u.name)}</td><td>${esc(u.email)}</td>
      <td class="num">${esc(u.phone_no || '—')}</td><td>${esc(u.department || '—')}</td>
      <td><div class="item-actions"><button class="btn btn-secondary small" data-action="edit" data-type="users" data-id="${u.user_id}">Edit</button>
      ${delBtn('users', u.user_id, u)}</div></td></tr>`).join('')}
  </tbody></table>`;
}

function categoriesTable(rows) {
  if (!rows.length) return '<div class="empty">No categories yet — use "+ Add Category" so reports can be grouped.</div>';
  return `<table><thead><tr><th>ID</th><th>Category</th><th></th></tr></thead><tbody>
    ${rows.map(c => `<tr><td class="num">${c.category_id}</td><td class="row-title">${esc(c.category_name)}</td>
      <td><div class="item-actions"><button class="btn btn-secondary small" data-action="edit" data-type="categories" data-id="${c.category_id}">Edit</button>
      ${delBtn('categories', c.category_id, c)}</div></td></tr>`).join('')}
  </tbody></table>`;
}

/* ---------- forms ---------- */
const sel = (arr, valueKey, labelKey) => arr.map(x => [x[valueKey], x[labelKey]]);
function fieldsFor(type) {
  const users = () => sel(lookup.users, 'user_id', 'name');
  const cats = () => sel(lookup.categories, 'category_id', 'category_name');
  if (type === 'lost') return [
    { name: 'item_name', label: 'Item name', required: true, full: true },
    { name: 'category_id', label: 'Category', type: 'select', options: cats, required: true },
    { name: 'user_id', label: 'Reported by', type: 'select', options: users, required: true },
    { name: 'lost_date', label: 'Date lost', type: 'date', required: true },
    { name: 'lost_location', label: 'Where lost', required: true },
    { name: 'description', label: 'Description', type: 'textarea', full: true },
    { name: 'photo', label: 'Photo (optional)', type: 'file' },
    { name: 'status', label: 'Status', type: 'select', options: [['Lost', 'Lost'], ['Returned', 'Returned']] },
  ];
  if (type === 'found') return [
    { name: 'item_name', label: 'Item name', required: true, full: true },
    { name: 'category_id', label: 'Category', type: 'select', options: cats, required: true },
    { name: 'user_id', label: 'Found by', type: 'select', options: users, required: true },
    { name: 'found_date', label: 'Date found', type: 'date', required: true },
    { name: 'found_location', label: 'Where found' },
    { name: 'description', label: 'Description', type: 'textarea', full: true },
    { name: 'photo', label: 'Photo (optional)', type: 'file' },
    { name: 'status', label: 'Status', type: 'select', options: [['Found', 'Found'], ['Returned', 'Returned']] },
  ];
  if (type === 'matches') return [
    { name: 'lost_id', label: 'Lost item', type: 'select', options: () => sel(lookup.lost, 'lost_id', 'item_name'), required: true },
    { name: 'found_id', label: 'Found item', type: 'select', options: () => sel(lookup.found, 'found_id', 'item_name'), required: true },
    { name: 'match_status', label: 'Match status', type: 'select', options: [['Pending', 'Pending'], ['Returned', 'Returned']] },
    { name: 'returned_date', label: 'Returned date', type: 'date' },
  ];
  if (type === 'users') return [
    { name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Email', required: true },
    { name: 'phone_no', label: 'Phone' }, { name: 'department', label: 'Department' },
  ];
  return [{ name: 'category_name', label: 'Category name', required: true, full: true }];
}

async function openForm(type, id = null) {
  await refreshLookup();
  if (!id && (type === 'lost' || type === 'found') && (!lookup.users.length || !lookup.categories.length)) {
    toast('Pehle apna user aur category add karein', true);
    return go(!lookup.users.length ? 'users' : 'categories');
  }
  if (!id && type === 'matches' && (!lookup.lost.length || !lookup.found.length)) {
    toast('Pehle lost aur found item report karein', true);
    return go(!lookup.lost.length ? 'lost' : 'found');
  }
  const cfg = { type, title: (type === 'lost' ? (id ? 'Edit lost item' : 'Report lost item') :
    type === 'found' ? (id ? 'Edit found item' : 'Report found item') :
    type === 'matches' ? (id ? 'Edit match' : 'Create match') : type === 'users' ? (id ? 'Edit user' : 'Add user') : (id ? 'Edit category' : 'Add category')) };
  let row = null;
  if (id) {
    const data = await api(ENDPOINT[type]);
    row = data.find(r => r[ID_KEY[type]] == id);
  }
  $('#modal-title').textContent = cfg.title;
  const meb = $('#modal-eyebrow');
  if (meb) meb.textContent = (id ? 'Edit ' : 'New ') + (FORM_EYEBROWS[type] || 'Record');
  const form = $('#modal-form');
  form.dataset.type = type;
  form.dataset.id = id || '';
  form.innerHTML = fieldsFor(type).map(f => {
    const value = row ? (row[f.name] ?? '') : (f.type === 'date' ? new Date().toISOString().slice(0, 10) : '');
    let input;
    if (f.type === 'file') {
      input = `<input name="${f.name}" type="file" accept="image/*">`;
    } else if (f.type === 'select') {
      const opts = typeof f.options === 'function' ? f.options() : f.options;
      input = `<select name="${f.name}" ${f.required ? 'required' : ''}>${opts.map(([v, l]) =>
        `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    } else if (f.type === 'textarea') {
      input = `<textarea name="${f.name}" ${f.required ? 'required' : ''}>${esc(value)}</textarea>`;
    } else {
      input = `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(value)}" ${f.required ? 'required' : ''}>`;
    }
    return `<div class="${f.full ? 'full' : ''}"><label>${esc(f.label)}</label>${input}</div>`;
  }).join('') + `<div class="form-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button>
    <button type="submit" class="btn btn-primary">${id ? 'Save changes' : 'Save'}</button></div>`;
  $('#modal').classList.remove('hidden');
}

function closeModal() { $('#modal').classList.add('hidden'); }

/* ---------- events ---------- */
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action],[data-page]');
  if (!btn) return;
  const action = btn.dataset.action;
  if (btn.dataset.page) return go(btn.dataset.page);
  if (action === 'close-modal') return closeModal();
  if (action === 'fb-google') {
    $('#fb-login-error').textContent = '';
    try { await window.fbGoogle(); } catch (err) { $('#fb-login-error').textContent = err.message; }
    return;
  }
  if (action === 'fb-signup') {
    const f = $('#fb-login-form');
    try { await window.fbEmailSignUp(f.elements.email.value, f.elements.password.value); }
    catch (err) { $('#fb-login-error').textContent = err.message; }
    return;
  }
  if (action === 'fb-logout') {
    try { await window.fbSignOut(); } catch (_) { /* ignore */ }
    return;
  }
  if (action === 'report-lost' || action === 'new-lost') return openForm('lost');
  if (action === 'report-found' || action === 'new-found') return openForm('found');
  if (action === 'new-match') return openForm('matches');
  if (action === 'new-user') return openForm('users');
  if (action === 'new-category') return openForm('categories');
  if (action === 'edit') return openForm(btn.dataset.type, btn.dataset.id);
  if (action === 'delete') {
    const type = btn.dataset.type, id = btn.dataset.id;
    if (!confirm('Delete this record? This cannot be undone.')) return;
    try { await api(ENDPOINT[type] + '/' + id, { method: 'DELETE' }); toast('Deleted'); loadPage(current); }
    catch (err) { toast(err.message, true); }
    return;
  }
  if (action === 'toggle-status') {
    const { kind, id, status } = btn.dataset;
    try {
      await api('/' + kind + '/' + id, { method: 'PUT', body: JSON.stringify({ status }) });
      toast('Status updated'); loadPage(kind);
    } catch (err) { toast(err.message, true); }
    return;
  }
  if (action === 'toggle-match') {
    const status = btn.dataset.status;
    const body = { match_status: status };
    if (status === 'Returned') body.returned_date = new Date().toISOString().slice(0, 10);
    else body.returned_date = null;
    try { await api('/matches/' + btn.dataset.id, { method: 'PUT', body: JSON.stringify(body) }); toast('Match updated'); loadPage('matches'); }
    catch (err) { toast(err.message, true); }
  }
});

$('#modal-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target, type = form.dataset.type, id = form.dataset.id;
  const body = {};
  fieldsFor(type).forEach(f => {
    if (f.type === 'file') return;
    const el = form.elements[f.name];
    if (el) body[f.name] = el.value;
  });
  ['user_id', 'category_id', 'lost_id', 'found_id'].forEach(k => { if (k in body) body[k] = Number(body[k]); });
  if (body.returned_date === '') body.returned_date = null;
  try {
    const fileInput = form.querySelector('input[name="photo"]');
    if (fileInput && fileInput.files.length) {
      const file = fileInput.files[0];
      if (file.size > 1.5 * 1024 * 1024) throw new Error('Photo too large — please use an image under 1.5 MB');
      body.photo = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }
    if (id) await api(ENDPOINT[type] + '/' + id, { method: 'PUT', body: JSON.stringify(body) });
    else await api(ENDPOINT[type], { method: 'POST', body: JSON.stringify(body) });
    closeModal(); toast(id ? 'Changes saved' : 'Record created');
    await refreshLookup(); loadPage(current);
  } catch (err) { toast(err.message, true); }
});

$('#fb-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#fb-login-error').textContent = '';
  try {
    await window.fbEmailSignIn(f.elements.email.value, f.elements.password.value);
  } catch (err) { $('#fb-login-error').textContent = err.message; }
});

let debounce;
function bindFilters(kind) {
  ['search', 'category', 'status'].forEach(n => {
    $('#' + kind + '-' + n).addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => loadPage(kind), 220);
    });
  });
}

/* ---------- init ---------- */
let appStarted = false;
async function startApp() {
  if (appStarted) return;
  appStarted = true;
  await refreshLookup();
  ['lost', 'found'].forEach(kind => {
    const select = $('#' + kind + '-category');
    select.innerHTML = '<option value="">All categories</option>';
    lookup.categories.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.category_id; opt.textContent = c.category_name;
      select.appendChild(opt);
    });
    bindFilters(kind);
  });
  const mode = $('#mode-label');
  if (mode) mode.textContent = window.fbApi
    ? (window.FIREBASE_EMULATOR ? 'Firebase mode (emulator)' : 'Firebase mode (live)')
    : 'Local server online';
  const tick = () => $('#clock').textContent = new Date().toLocaleString();
  tick(); setInterval(tick, 30000);
  await refreshRole();
  go('dashboard');
}

(async function init() {
  if (window.FB_READY && window.fbOnAuth) {
    window.fbOnAuth(async (user) => {
      if (user) {
        $('#login-page').classList.add('hidden');
        $('#logout-btn').style.display = '';
        const le = $('#fb-login-error');
        if (le) le.textContent = '';   // clear stale popup/email errors after success
        try {
          if (window.fbEnsureUser) {
            try { await window.fbEnsureUser(); } catch (e) { console.warn("Could not sync user profile:", e); }
          }
          await startApp();          // first sign-in: full boot
          await refreshRole();       // later sign-ins: re-check admin/owner
          if (appStarted && current) go(current);
        } catch (err) { toast(err.message, true); }
      } else {
        $('#login-page').classList.remove('hidden');
      }
    });
    return;
  }
  await startApp();
})();
