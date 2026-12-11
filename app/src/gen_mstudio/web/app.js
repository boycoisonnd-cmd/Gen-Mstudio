/* =====================================================================
   Gen-Mstudio — frontend (vanilla JS, không phụ thuộc thư viện ngoài)
   ===================================================================== */
'use strict';

// Translate the bundled shell before project names, prompts or other customer data are rendered.
MuseI18n.applyStatic(document);

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// Phiên bản do server điền vào index.html (data-version); refreshAll() đồng bộ lại từ /api/state.
const appVersion = () => { const v = $('#appVersion')?.dataset.version || ''; return v.startsWith('__') ? '' : v; };
// 1.12.0: chỉ coi là bản mới khi số phiên bản thực sự lớn hơn bản đang chạy.
function isNewerUpdateVersion(version, current) {
  if (typeof version !== 'string' || typeof current !== 'string'
      || !/^\d+(?:\.\d+)*$/.test(version) || !/^\d+(?:\.\d+)*$/.test(current)) return false;
  const a = version.split('.').map(Number), b = current.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const left = a[i] || 0, right = b[i] || 0;
    if (left !== right) return left > right;
  }
  return false;
}
function showAppVersion(version) {
  if (!version) return;
  const pill = $('#appVersion');
  if (pill) { pill.dataset.version = version; pill.textContent = `v${version}`; }
  document.title = `Gen-Mstudio ${version}`;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fileUrl = (p) => '/files?p=' + encodeURIComponent(p);
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ts) => { if (!ts) return ''; const d = new Date(ts * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}-${pad(d.getMonth() + 1)}`; };
const fmtClock = (ts) => { const d = new Date(ts * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const fmtSize = (b) => !b ? '' : b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB';
const store = {
  get(k, d) { try { const v = localStorage.getItem('ms.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ms.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* 1.10.3 — video xem trước chỉ được nạp khi ô của nó đang hiện trên màn hình. Mỗi <video> có src là 1 trình phát
   của Chrome: danh sách vài trăm clip đã xong (vẽ lại sau mỗi sự kiện tasks_reload) tạo / huỷ hàng trăm trình phát
   cùng lúc → cửa sổ tool treo "Page Unresponsive". Ô ra khỏi màn hình thì nhả trình phát ngay. */
const mediaObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const video = entry.target;
    if (entry.isIntersecting) { if (!S.libDeleteBusy && !video.getAttribute('src') && video.dataset.src) video.src = video.dataset.src; }
    else if (video.getAttribute('src')) { video.pause(); video.removeAttribute('src'); video.load(); }
  }
}, { rootMargin: '300px 0px' }) : null;
function lazyMedia(root) {
  if (!root || S.libDeleteBusy) return;
  for (const video of root.querySelectorAll('video[data-src]')) {
    if (mediaObserver) mediaObserver.observe(video);
    else if (!video.getAttribute('src')) video.src = video.dataset.src;
  }
}
function releaseMedia(root) {
  if (!root) return;
  for (const video of root.querySelectorAll('video[data-src]')) {
    if (mediaObserver) mediaObserver.unobserve(video);
    if (video.getAttribute('src')) { video.pause(); video.removeAttribute('src'); video.load(); }
  }
}

/* ------------------------------------------------------------------ icons */
const ICONS = {
  sparkles: '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8zM5 3l.6 1.4L7 5l-1.4.6L5 7l-.6-1.4L3 5l1.4-.6z"/>',
  images: '<rect x="7" y="7" width="14" height="14" rx="2"/><path d="M3 15V5a2 2 0 0 1 2-2h10"/><circle cx="12" cy="12" r="1.5"/><path d="m21 17-3.5-3.5L11 20"/>',
  users: '<path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="8" r="3.5"/><path d="M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.6a3.5 3.5 0 0 1 0 6.8"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  settings: '<path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'folder-open': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1"/><path d="M3 19 5.6 11.6A2 2 0 0 1 7.5 10.3H21l-2.7 7.4a2 2 0 0 1-1.9 1.3H5a2 2 0 0 1-2-2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pencil: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  'upload-cloud': '<path d="M16 16l-4-4-4 4M12 12v9"/><path d="M20.4 18.4A5 5 0 0 0 18 9h-1.3A8 8 0 1 0 3 16.3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
  'list-plus': '<path d="M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6"/>',
  'list-ordered': '<path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  rotate: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  refresh: '<path d="M21 12a9 9 0 0 1-15 6.7L3 16M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
  square: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  rows: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 17v-6M13 17V8M18 17v-3"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.8-9.8M17 6l3 3M14 9l2 2"/>',
  unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  unlink: '<path d="m18.8 13.4 1.7-1.7a5 5 0 0 0-7-7L11.8 6.4M5.2 10.6l-1.7 1.7a5 5 0 0 0 7 7l1.7-1.7M8 2v3M2 8h3M16 22v-3M22 16h-3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  chrome: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M12 8.5h8.5M8.97 13.75 4.7 6.4M15.03 13.75 10.8 21"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  wand: '<path d="m15 4 5 5L8 21l-5-5zM12 7l5 5"/><path d="M5 3v4M3 5h4M19 15v4M17 17h4"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  terminal: '<path d="m4 17 6-6-6-6M12 19h8"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.8M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.9 0 3.6-.6 5-1.4"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  store: '<path d="M3 9.5 4.6 4h14.8L21 9.5M3 9.5h18M3 9.5a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12.3V20h14v-7.7M10 20v-5h4v5"/>',
  bag: '<path d="M6 7h12l1 13H5zM9 7a3 3 0 0 1 6 0"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h4M13 15h4M7 11h10"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/>',
  clapper: '<path d="M4 10h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="m4 10-.6-3.2a1 1 0 0 1 .8-1.2l13.8-2.5a1 1 0 0 1 1.2.8L19.7 7 4 10zM8.5 5.3l2.4 3.4M13.5 4.4l2.4 3.4"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
  cookie: '<path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5z"/><path d="M8.5 8.5h.01M16 15.5h.01M12 12h.01M11 17h.01M7 14h.01"/>',
  power: '<path d="M18.4 6.6a9 9 0 1 1-12.8 0M12 2v10"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  reuse: '<path d="M4 4v6h6"/><path d="M20 20v-6h-6"/><path d="M20 10A8 8 0 0 0 5.3 7.3L4 10m16 4-1.3 2.7A8 8 0 0 1 4 14"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
};
function ic(name, cls = '') { return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`; }
function hydrateIcons(root = document) {
  $$('i[data-icon]', root).forEach((el) => {
    const t = document.createElement('template');
    t.innerHTML = ic(el.dataset.icon, el.className || '');
    el.replaceWith(t.content.firstChild);
  });
}

/* ------------------------------------------------------------------ api */
async function api(method, url, data, raw) {
  const opt = { method, headers: { 'X-Muse-Request': '1' }, credentials: 'same-origin', cache: 'no-store' };
  if (raw !== undefined) { opt.headers['content-type'] = 'application/octet-stream'; opt.body = raw; }
  else if (data !== undefined || !['GET', 'HEAD'].includes(method)) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(data ?? {}); }
  const controller = url === '/api/license/trial/redeem' ? new AbortController() : null;
  if (controller) opt.signal = controller.signal;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  let r, j;
  try {
    r = await fetch(url, opt);
    j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  } catch (error) {
    if (controller?.signal.aborted) throw new Error(uiText('Tool chưa hoàn tất kích hoạt. Bấm kích hoạt lại; mốc 2 giờ đã lưu sẽ được giữ nguyên.'));
    throw error;
  } finally { if (timer) clearTimeout(timer); }
  if (!j.ok) {
    if (r.status === 401) showSessionLost(uiMessage(j.error));
    if (j.license) setLicense(j.license);
    const err = new Error(uiMessage(j.error) || uiText('Có lỗi xảy ra'));
    err.code = j.code || '';
    err.status = r.status;
    throw err;
  }
  return j.data;
}

// 1.9.5 — cửa sổ không có phiên hợp lệ với tool đang chạy (cửa sổ cũ còn mở sau khi cập nhật / tải lại trang / mở từ
// biểu tượng ghim) → mọi yêu cầu bị từ chối: trước đây giao diện trống, không hiện mã máy, kích hoạt key báo lỗi.
let sessionLost = false;
function showSessionLost(reason) {
  if (sessionLost) return;
  sessionLost = true;
  const box = document.createElement('div');
  box.className = 'session-lost';
  box.setAttribute('role', 'alert');
  const mac = /Mac/i.test(navigator.platform || navigator.userAgent || '');
  box.innerHTML = uiTemplate`${ic('alert')}<div><b>Cửa sổ này chưa kết nối được với Gen-Mstudio</b>
    <p>${esc(reason || uiText('Phiên làm việc không hợp lệ.'))} ${mac
    ? uiText('Bấm <b>⌘Q</b> để thoát hẳn cửa sổ này (trên Mac đóng cửa sổ chưa thoát trình duyệt của tool), rồi mở lại ứng dụng <b>Gen-Mstudio</b>.')
    : uiTemplate`Đóng <b>tất cả</b> cửa sổ Gen-Mstudio, rồi mở lại file <b>Gen-Mstudio-${esc(appVersion() || '')}.exe</b>.`}
    Cửa sổ mới sẽ hiện mã máy và kích hoạt được key.</p></div>`;
  document.body.appendChild(box);
  const msg = $('#sbMsg');
  if (msg) msg.textContent = uiText('Chưa kết nối được với tool — đóng cửa sổ và mở lại Gen-Mstudio');
  const dot = $('#sbDot');
  if (dot) dot.className = 'dot error';
}

/* ------------------------------------------------------------------ state */
const S = {
  license: { valid: false, reason: 'not_activated' },
  settings: {}, defaults: {}, ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
  projects: [], accounts: [], proxies: [], engine: { running: 0, per_account: {}, open_browsers: [], busy_ops: {} },
  logs: [], project: null, tasks: new Map(), selected: new Set(),
  filter: 'all', search: '', mode: store.get('mode', 'image'), ratio: store.get('ratio', '16:9'), count: store.get('count', 1),
  // New installations use filename matching.  Existing users keep their
  // explicitly saved pair/shared preference.
  pair: ['pair', 'shared', 'named'].includes(store.get('pair', 'named')) ? store.get('pair', 'named') : 'named', refs: [],
  i2v: { files: [], refs: [], promptText: '', promptName: '', pairs: [], generation: 0, busy: false, creating: false },
  library: [], libFilter: 'all', libProject: '', libSearch: '', libView: store.get('libView', 'grid') === 'list' ? 'list' : 'grid', libSelectedPath: '', libSummary: null, libDeleteBusy: false, libLoadId: 0, logFilter: 'all',
  codex: { mode: 'plan', status: null, jobs: [], active: null, activeId: store.get('codex.latest_job', ''), poll: null, logs: [], logged: new Set(), lastStatus: {}, toasted: new Set(), result: null },
  page: 'studio', settingsTab: store.get('settings_tab', 'general'),
  update: { supported: false, current: appVersion(), latest: null, notes: '', size: 0, checked_at: null, downloading: false, progress: 0, ready: false, error: '' },
};

// 1.12.0: đồng bộ trạng thái cập nhật và chỉ bật nút khi đã có bản mới hợp lệ.
function setUpdate(value) {
  S.update = { ...S.update, ...(value || {}) };
  const u = S.update;
  const button = $('#btnUpdate');
  const newer = isNewerUpdateVersion(u.latest, u.current || appVersion());
  if (button) {
    button.hidden = !(u.supported && newer);
    button.innerHTML = `${ic('download')}<span>${esc(uiTemplate`Cập nhật v${u.latest || ''}`)}</span>`;
    button.classList.toggle('is-ready', !!u.ready);
    button.classList.toggle('is-downloading', !!u.downloading);
  }
  const status = $('#updateSettingsStatus');
  if (status) status.textContent = u.error ? uiMessage(u.error) : (newer ? uiTemplate`Có bản mới v${u.latest} · ${fmtSize(u.size)}` : u.checked_at ? uiTemplate`Đang dùng v${u.current || appVersion()} · kiểm tra lần cuối ${fmtClock(u.checked_at)}` : uiText('Chưa kiểm tra bản cập nhật'));
  hydrateIcons();
}
async function loadUpdate() { try { setUpdate(await api('GET', '/api/update')); } catch { /* 1.12.0: cập nhật là tính năng phụ */ } }
function openUpdate() {
  const u = S.update || {};
  const body = `<div class="update-modal"><p><b>${esc(uiText('Phiên bản hiện tại'))}</b>: v${esc(u.current || appVersion())}<br><b>${esc(uiText('Bản mới'))}</b>: v${esc(u.latest || '')}</p><p>${esc(u.notes || uiText('Bản cập nhật mới cho Gen-Mstudio.'))}</p><p class="hint">${esc(uiTemplate`Dung lượng: ${fmtSize(u.size)}`)}</p><div class="update-progress" hidden><div class="update-progress-bar"></div></div><p class="hint update-progress-label" hidden>Đang tải…</p></div>`;
  openModal({ title: uiTemplate`Cập nhật v${u.latest || ''}`, icon: 'download', body,
    foot: [{ label: uiText('Đóng'), cls: 'ghost' }, { label: uiText('Cập nhật ngay'), cls: 'primary-alt', icon: 'download', onClick: async (bg) => {
      const progress = $('.update-progress', bg); const bar = $('.update-progress-bar', bg); const label = $('.update-progress-label', bg);
      progress.hidden = false; label.hidden = false; label.textContent = uiText('Đang chuẩn bị bản mới…');
      const result = await api('POST', '/api/update/install', {}); setUpdate(result);
      if (result.error) throw new Error(result.error);
      bar.style.width = `${result.progress || 100}%`; label.textContent = uiText('Đang mở bản mới…'); return false;
    } }], onOpen: (bg) => { if (u.downloading) $('.modal-foot button:last-child', bg).disabled = true; } });
}

async function bootstrapSession() {
  const params = new URLSearchParams(location.hash.slice(1));
  const capability = params.get('session');
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (!capability) return;
  const response = await fetch('/api/session', { method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'X-Muse-Session': capability }, body: '{}' });
  if (!response.ok) {
    showSessionLost(uiText('Phiên làm việc không hợp lệ.'));
    throw new Error(uiText('Phiên làm việc không hợp lệ. Hãy mở lại Gen-Mstudio từ ứng dụng.'));
  }
}

function canGenerate(kind) {
  kind = kind === 'image-to-video' ? 'video' : kind;
  const license = S.license || {};
  const ok = Boolean(license.valid && (license.license_type !== 'trial' || trialRemaining() > 0));
  if (!ok) return false;
  if (!Array.isArray(license.features)) return true;
  if (kind === 'audio') return license.features.includes('audio') || license.features.includes('video') || license.features.includes('image');
  return license.features.includes(kind);
}

let trialClock = { at: 0, seconds: 0 };
let trialRedeemOperation = null;
function setLicense(license) {
  const was = Boolean(S.license && S.license.valid);
  S.license = license || { valid: false };
  trialClock = { at: performance.now(), seconds: Math.max(0, Number(S.license.remaining_seconds) || 0) };
  renderLicense();
  // 1.9.7: key theo tháng hết hạn / bị khoá / thu hồi khi tool đang mở → báo rõ + mở hộp kích hoạt (1 lần)
  const why = S.license.reason;
  if (was && !S.license.valid && why !== 'hub_unavailable' && S.license.license_type !== 'trial' && !$('.modal-bg [data-license-box]')) {
    toast(uiTemplate`${uiMessage(S.license.message) || uiText('Key đã hết hiệu lực')} — tool ngừng nhận tác vụ mới. Gia hạn / nhập key rồi chạy tiếp.`, 'error', 12000);
    openLicense();
  }
}
// 1.9.7: key có hạn (theo tháng…) — số ngày còn lại hiện ở nút key góc trên
function licenseDaysLeft(license) {
  const sec = Number(license.remaining_seconds);
  if (!license.valid || license.permanent || !license.expires_at || !Number.isFinite(sec)) return '';
  if (sec < 86400) return uiTemplate`Còn ${Math.max(1, Math.ceil(sec / 3600))} giờ`;
  return uiTemplate`Còn ${Math.ceil(sec / 86400)} ngày`;
}
function trialRemaining() {
  return Math.max(0, Math.floor(trialClock.seconds - (performance.now() - trialClock.at) / 1000));
}
function trialCountdown() {
  const seconds = trialRemaining();
  return seconds ? [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':') : uiText('Hết dùng thử');
}

function licenseExpiry(license) {
  if (license.permanent) return uiText('Vĩnh viễn');
  if (!license.expires_at) return uiText('Chưa kích hoạt');
  const date = new Date(typeof license.expires_at === 'number' ? license.expires_at * 1000 : license.expires_at);
  return Number.isNaN(date.getTime()) ? String(license.expires_at) : date.toLocaleString(MuseI18n.locale);
}

// License Hub keys are intentionally short (MUSE-...), while older commercial
// builds used signed MSL1 tokens.  Keep the check in the UI only as a friendly
// hint; the local API remains the authority and validates both formats.
function licenseKeyHint(key) {
  const value = String(key || '').trim();
  if (!value) return '';
  if (/^MUSE-[A-Z0-9-]+$/i.test(value)) return 'License Hub';
  if (/^MSL1\./.test(value)) return uiText('Key thương mại cũ');
  return '';
}

function renderLicense() {
  const license = S.license || {};
  const trial = license.license_type === 'trial' || Boolean(license.hub_trial);
  const usable = Boolean(license.valid && (!trial || trialRemaining() > 0));
  const label = $('#licenseLabel');
  const left = trial ? '' : licenseDaysLeft(license);
  if (label) label.textContent = trial ? uiTemplate`Dùng thử · ${trialCountdown()}` : (license.valid ? (left || license.customer || uiText('Đã kích hoạt')) : uiText('Kích hoạt key'));
  $('#btnLicense')?.classList.toggle('license-soon', Boolean(left) && Number(license.remaining_seconds) < 3 * 86400);
  $('#btnLicense')?.classList.toggle('license-locked', !usable);
  $$('[data-trial-countdown]').forEach((element) => { element.textContent = trialCountdown(); });
  const run = $('#btnCreateRun');
  if (run) { run.disabled = !canGenerate(S.mode); run.title = run.disabled ? (uiMessage(license.message) || uiText('Kích hoạt key để tạo ảnh và video')) : ''; }
  const selected = [...S.selected].map((id) => S.tasks.get(id)).filter(Boolean);
  const sel = $('#btnRunSel');
  if (sel) sel.disabled = !selected.length || selected.some((task) => !canGenerate(task.type));
  const hasRetryable = [...S.tasks.values()].some((t) => t.status === 'error' || t.status === 'stopped');
  const retry = $('#btnRetryErr');
  if (retry) retry.disabled = !usable || !hasRetryable;
  $$('[data-act="rerun"]').forEach((button) => { const task = S.tasks.get(+button.dataset.id); button.disabled = !canGenerate(task?.type || S.mode); });
}

function openLicense() {
  const license = S.license || {};
  const trial = license.license_type === 'trial' || Boolean(license.hub_trial);
  const usable = Boolean(license.valid && (!trial || trialRemaining() > 0));
  const trialSection = license.trial_available ? uiTemplate`<div class="trial-activation">
    <h4>Dùng thử 2 giờ</h4><p class="hint">Nhập mã hợp lệ để dùng ngay. Hai giờ bắt đầu khi kích hoạt lần đầu và trôi liên tục, kể cả khi tắt tool. Hết 2 giờ, tool tự đóng.</p>
    <label class="row-field"><span>Mã dùng thử được cấp</span><textarea class="input mono" id="trialVoucher" spellcheck="false" autocomplete="off" placeholder="Dán mã dùng thử vào đây" maxlength="8192" rows="3"></textarea></label>
    <button class="btn primary" id="btnRedeemTrial">${ic('key')}Kích hoạt dùng thử 2 giờ</button>
    <p class="hint" id="trialActivationMessage" role="status">Kích hoạt ngay trên máy, không cần kết nối dịch vụ cấp key.</p></div>` : '';
  openModal({ title: uiText('Kích hoạt Gen-Mstudio'), icon: 'key', body: uiTemplate`
    <div class="license-summary ${usable ? 'valid' : ''}" data-license-box><b>${trial ? uiText('Dùng thử 2 giờ') : (usable ? uiText('Bản quyền đã kích hoạt') : uiText('Chưa thể chạy tác vụ'))}</b>${trial ? `<strong class="trial-countdown" data-trial-countdown>${trialCountdown()}</strong>` : ''}<p>${esc(uiMessage(license.message) || uiText('Nhập key được cấp cho mã máy bên dưới.'))}</p></div>
    <div class="license-details"><span>Khách hàng</span><b>${esc(license.customer || '—')}</b><span>Gói</span><b>${esc(license.plan_name || license.plan || (trial ? uiText('Dùng thử') : '—'))}</b><span>Hạn sử dụng</span><b>${esc(licenseExpiry(license))}</b>
      <span>Quyền sử dụng</span><b>${esc((license.features || []).map((feature) => ({ image: uiText('Tạo ảnh'), video: uiText('Tạo video') }[feature] || feature)).join(', ') || '—')}</b><span>Giới hạn</span><b>${license.max_accounts ? esc(license.max_accounts) : '—'} tài khoản · ${license.max_threads ? esc(license.max_threads) : '—'} luồng</b>
      <span>Phiên bản tool</span><b class="mono">${esc(appVersion() || '—')}</b></div>
    <label class="row-field"><span>Mã máy — gửi mã này để được cấp key</span><div class="input-group"><input class="input mono" id="licenseDevice" readonly value="${esc(license.device_code || '')}" placeholder="${sessionLost ? uiText('Cửa sổ chưa kết nối với tool — đóng và mở lại Gen-Mstudio') : (license.message ? uiText('Không đọc được mã máy của máy này') : uiText('Chưa tải được trạng thái từ tool'))}"><button class="btn xs" id="copyLicenseDevice">${ic('copy')}Sao chép</button></div></label>
    ${trialSection}
    <label class="row-field"><span>Key kích hoạt</span><textarea class="input mono license-key" id="licenseKey" spellcheck="false" autocomplete="off" placeholder="Dán MUSE-... (hoặc key MSL1... cũ) vào đây"></textarea></label>
    <p class="hint">Key MUSE-... được kiểm tra online qua License Hub và tự gắn với máy này. Dùng “Gỡ key” khi muốn ngắt liên kết máy; nếu đổi máy hoặc cần thu hồi, liên hệ nhà cung cấp.</p>`,
    foot: [{ label: uiText('Đóng'), cls: 'ghost' }, ...(!trial && license.license_id ? [{ label: uiText('Gỡ key trên máy'), cls: 'danger', onClick: async () => {
      if (!await confirmDialog(uiText('Gỡ key khỏi máy này? Tác vụ mới sẽ bị khóa; kết quả đã tạo vẫn xem được.'), { title: uiText('Gỡ key trên máy'), ok: uiText('Gỡ key'), danger: true })) return false;
      setLicense(await api('POST', '/api/license/deactivate', {})); toast(uiText('Đã gỡ key khỏi máy này'), 'success');
    } }] : []), { label: uiText('Kích hoạt key'), cls: 'primary', icon: 'key', onClick: async (element) => {
      const key = $('#licenseKey', element).value.trim(); if (!key) throw new Error(uiText('Vui lòng dán key kích hoạt'));
      const hint = licenseKeyHint(key);
      if (!hint) {
        throw new Error(/^MSOT1-|^MSTV1-/.test(key)
          ? uiText('Mã dùng thử hãy nhập ở ô “Dùng thử 2 giờ”.')
          : uiText('Key phải bắt đầu bằng MUSE- hoặc MSL1.'));
      }
      setLicense(await api('POST', '/api/license/activate', { key }));
      if (!S.license.valid) throw new Error(uiMessage(S.license.message) || uiText('Key chưa có hiệu lực'));
      toast(uiText('Kích hoạt thành công'), 'success');
    } }], onOpen: (element, close) => {
      $('#copyLicenseDevice', element).onclick = async () => {
        const input = $('#licenseDevice', element); input.select();
        try { await navigator.clipboard.writeText(input.value); toast(uiText('Đã sao chép mã máy'), 'success'); }
        catch { document.execCommand('copy'); toast(uiText('Đã chọn mã máy để sao chép')); }
      };
      const redeem = $('#btnRedeemTrial', element);
      if (redeem) redeem.onclick = async () => {
        const voucher = $('#trialVoucher', element).value.trim();
        if (!voucher) { toast(uiText('Vui lòng dán mã dùng thử được cấp'), 'error'); return; }
        if (!trialRedeemOperation || trialRedeemOperation.voucher !== voucher) {
          trialRedeemOperation = { voucher, request_id: crypto.randomUUID() };
        }
        redeem.disabled = true;
        redeem.textContent = uiText('Đang kích hoạt…');
        $('#trialActivationMessage', element).textContent = uiText('Đang kiểm tra mã trên máy…');
        try {
          setLicense(await api('POST', '/api/license/trial/redeem', trialRedeemOperation));
          if (!S.license.valid) throw new Error(uiMessage(S.license.message) || uiText('Mã dùng thử chưa có hiệu lực'));
          toast((S.license.license_type === 'trial' || S.license.hub_trial) ? uiTemplate`Dùng thử đã kích hoạt · còn ${trialCountdown()}` : uiText('Bản quyền trả phí đang có hiệu lực'), 'success');
          close();
        } catch (error) {
          $('#trialActivationMessage', element).textContent = error.message;
          toast(error.message, 'error');
        }
        finally { redeem.disabled = false; redeem.innerHTML = uiTemplate`${ic('key')}Kích hoạt dùng thử 2 giờ`; }
      };
    } });
}

/* ------------------------------------------------------------------ toast / modal */
function toast(msg, type = 'info', ms = 3200) {
  const icon = { success: 'check-circle', error: 'alert', warn: 'alert', info: 'info' }[type] || 'info';
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${ic(icon)}<span>${esc(msg)}</span>`;
  const box = $('#toasts');
  while (box.childElementCount >= 6) box.firstElementChild.remove();   // 1.10.3: chuỗi lỗi liên tục không chất đầy màn hình
  box.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
}

function openModal({ title, icon = 'sparkles', body = '', foot = [], wide = false, onOpen }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">
      <div class="modal-head"><h3>${ic(icon)}${esc(title)}</h3><button class="icon-btn" data-close>${ic('x')}</button></div>
      <div class="modal-body">${body}</div>
      ${foot.length ? '<div class="modal-foot"></div>' : ''}
    </div>`;
  const close = () => { releaseMedia(bg); bg.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
  $('[data-close]', bg).onclick = close;
  const footEl = $('.modal-foot', bg);
  foot.forEach((b) => {
    const btn = document.createElement('button');
    btn.className = 'btn ' + (b.cls || '');
    btn.innerHTML = (b.icon ? ic(b.icon) : '') + esc(b.label);
    btn.onclick = async () => {
      if (!b.onClick) return close();
      btn.disabled = true;
      try { const r = await b.onClick(bg); if (r !== false) close(); }
      catch (e) { toast(e.message, 'error'); }
      finally { btn.disabled = false; }
    };
    footEl.appendChild(btn);
  });
  $('#modalRoot').appendChild(bg);
  hydrateIcons(bg);
  if (onOpen) onOpen(bg, close);
  setTimeout(() => { const f = $('input:not([type=hidden]),textarea', $('.modal-body', bg)); if (f) f.focus(); }, 30);
  return { el: bg, close };
}

/* 1.10.4 — ô Ý tưởng (Làm phim / Phim bộ / SRT): nhận tới IDEA_MAX ký tự, có đếm ký tự và nút "Mở rộng" mở hộp soạn
   rộng để dán cả kịch bản / dàn ý dài. Hộp soạn ghi lại vào đúng ô gốc rồi phát sự kiện input + change, nên mọi chỗ
   đang nghe ô gốc (lưu cài đặt, ước lượng…) chạy y như khi gõ trực tiếp. */
const IDEA_MAX = 100000;      // 1.13.22: 50.000 → 100.000 (chủ tool 18/11) — khớp MAX_IDEA trong srtvideo.py
function ideaTools(id, disabled = false) {
  return `<div class="idea-tools"><small class="idea-count" data-idea-count="${id}"></small><button type="button" class="link-btn" data-idea-expand="${id}" ${disabled ? 'disabled' : ''} title="${esc(uiText('Mở hộp soạn rộng để dán / sửa ý tưởng dài'))}">${ic('external')}${esc(uiText('Mở rộng'))}</button></div>`;
}
function ideaCount(box) {
  if (!box) return;
  const el = document.querySelector(`[data-idea-count="${box.id}"]`);
  if (!el) return;
  const n = box.value.length;
  el.textContent = uiTemplate`${n.toLocaleString(MuseI18n.locale)} / ${IDEA_MAX.toLocaleString(MuseI18n.locale)} ký tự`;
  el.classList.toggle('warn', n > IDEA_MAX * 0.9);
}
function ideaCountAll(root = document) { root.querySelectorAll('[data-idea-count]').forEach((el) => ideaCount(document.getElementById(el.dataset.ideaCount))); }
function openIdeaEditor(id) {
  const box = document.getElementById(id);
  if (!box || box.disabled) return;
  const label = box.closest('label.field')?.querySelector('span')?.firstChild?.textContent?.trim()
    || box.closest('.sv-idea')?.querySelector('.sv-speed-head b')?.textContent?.trim() || uiText('Ý tưởng');
  openModal({
    title: label, icon: 'sparkles', wide: true,
    body: `<p class="hint" style="margin-top:0">${esc(uiTemplate`Dán hoặc viết ý tưởng / dàn ý / kịch bản mẫu. Tối đa ${IDEA_MAX.toLocaleString(MuseI18n.locale)} ký tự — Muse đọc toàn bộ để viết kịch bản.`)}</p><textarea class="input idea-big" id="ideaBig" maxlength="${IDEA_MAX}" spellcheck="false"></textarea><div class="idea-tools"><small class="idea-count" data-idea-count="ideaBig"></small></div>`,
    foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, {
      label: uiText('Dùng ý tưởng này'), cls: 'primary', icon: 'check', onClick: (bg) => {
        box.value = $('#ideaBig', bg).value;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.dispatchEvent(new Event('change', { bubbles: true }));
        ideaCount(box);
      },
    }],
    onOpen: (bg) => {
      const big = $('#ideaBig', bg);
      big.value = box.value;
      big.addEventListener('input', () => ideaCount(big));
      ideaCount(big);
      setTimeout(() => { big.focus(); big.setSelectionRange(big.value.length, big.value.length); }, 40);
    },
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-idea-expand]');
  if (b && !b.disabled) { e.preventDefault(); openIdeaEditor(b.dataset.ideaExpand); }
});
document.addEventListener('input', (e) => { if (e.target.matches?.('textarea[maxlength]') && document.querySelector(`[data-idea-count="${e.target.id}"]`)) ideaCount(e.target); });
// Các trang Phim / Phim bộ / SRT vẽ lại ô Ý tưởng ở nhiều chỗ → đếm ký tự ngay khi ô xuất hiện (chỉ quét khi có ô mới).
new MutationObserver((records) => {
  for (const r of records) for (const n of r.addedNodes) {
    if (n.nodeType === 1 && (n.matches('[data-idea-count]') || n.querySelector('[data-idea-count]'))) { ideaCountAll(); return; }
  }
}).observe(document.body, { childList: true, subtree: true });

function confirmDialog(message, { title = uiText('Xác nhận'), ok = uiText('Đồng ý'), danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title, icon: danger ? 'alert' : 'info', body: `<p style="margin:0;color:var(--text-2)">${message}</p>`,
      foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, { label: ok, cls: danger ? 'danger' : 'primary', onClick: () => { done = true; resolve(true); } }],
    });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(false); } });
    obs.observe($('#modalRoot'), { childList: true });
  });
}
function promptDialog(title, value = '', { placeholder = '', icon = 'pencil', ok = uiText('Lưu') } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title, icon, body: `<input class="input" id="pdVal" value="${esc(value)}" placeholder="${esc(placeholder)}">`,
      foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, { label: ok, cls: 'primary', onClick: (el) => { done = true; resolve($('#pdVal', el).value.trim()); } }],
      onOpen: (el, close) => { const i = $('#pdVal', el); i.select(); i.onkeydown = (e) => { if (e.key === 'Enter') { done = true; resolve(i.value.trim()); close(); } }; },
    });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe($('#modalRoot'), { childList: true });
  });
}

/* ------------------------------------------------------------------ navigation */
// 1.13.0: chủ tool ẩn tab "Lồng tiếng" (5/11) — nút tab có thuộc tính hidden; tab ẩn không mở được kể cả khi lần trước
// khách đang ở tab đó (store 'page'). Muốn hiện lại: bỏ "hidden" ở nút data-page="dub" trong index.html.
const HIDDEN_PAGES = new Set($$('.nav[hidden]').map((b) => b.dataset.page));
function setAccSubtab(subtab) {
  const tab = subtab === 'proxies' ? 'proxies' : 'accounts';
  S.accSubtab = tab;
  store.set('acc_subtab', tab);
  $$('#accSubTabs [data-subtab]').forEach((b) => {
    const on = b.dataset.subtab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const pAcc = $('#accPaneAccounts'), pPx = $('#accPaneProxies');
  if (pAcc) pAcc.hidden = tab !== 'accounts';
  if (pPx) pPx.hidden = tab !== 'proxies';
  const bAcc = $('#accSubbarAccounts'), bPx = $('#accSubbarProxies');
  if (bAcc) bAcc.hidden = tab !== 'accounts';
  if (bPx) bPx.hidden = tab !== 'proxies';
}
function showPage(page) {
  let targetSettingsTab = null;
  let targetAccSubtab = null;
  if (page === 'accounts') {
    page = 'settings';
    targetSettingsTab = 'accounts';
    targetAccSubtab = S.accSubtab || store.get('acc_subtab', 'accounts');
  } else if (page === 'proxies') {
    page = 'settings';
    targetSettingsTab = 'accounts';
    targetAccSubtab = 'proxies';
  } else if (page === 'codex') {
    page = 'settings';
    targetSettingsTab = 'codex';
  }
  if (HIDDEN_PAGES.has(page) || !$('#page-' + page)) page = 'studio';
  S.page = page;
  requestAnimationFrame(() => $(`.nav[data-page="${page}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  $$('.nav').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + page));
  if (page === 'library') loadLibrary();
  if (page === 'srt') loadSrt();
  if (page === 'film') { if (!(S.scriptEngines && S.scriptEngines.length)) loadPlugins().catch(() => {}); fmKindBar(); if (FM.kind === 'series') loadSeries(); else loadFilm(); }
  if (page === 'aff') loadAff();
  if (page === 'dub' && typeof loadDub === 'function') loadDub();   // 1.11.0 tab Lồng tiếng (dub.js)
  if (page === 'styles' && typeof loadStyles === 'function') loadStyles();   // 1.13.24 tab Phong cách (styles.js)
  if (page === 'settings') {
    fillSettings();
    const tab = targetSettingsTab || S.settingsTab || store.get('settings_tab', 'general');
    selectSettingsTab(tab);
    if (targetAccSubtab) setAccSubtab(targetAccSubtab);
  }
  store.set('page', page);
}

/* ==================================================================== CODEX AI */
const CODEX_STATUS_LABEL = { queued: uiText('Đang xếp hàng'), running: uiText('Đang lập kế hoạch'), done: uiText('Hoàn thành'), error: uiText('Lỗi'), canceled: uiText('Đã dừng'), cancelled: uiText('Đã dừng') };
function codexStatusLabel(status) { return CODEX_STATUS_LABEL[String(status || '').toLowerCase()] || String(status || uiText('Chưa chạy')); }
function codexJobId(job) { return String(job?.id || job?.job_id || ''); }
function codexLogEntryHtml(entry) {
  const t = Number(entry?.t || entry?.timestamp || entry?.created_at || 0);
  const stamp = t ? fmtClock(t > 2e10 ? t / 1000 : t) : '--:--:--';
  const level = String(entry?.level || entry?.status || 'info').toLowerCase();
  return `<div class="codex-log-line ${esc(level)}"><time>${esc(stamp)}</time><span class="level">${esc(level)}</span><span class="msg">${esc(entry?.msg || entry?.message || entry?.output || '')}</span></div>`;
}
function renderCodexLogs(entries = S.codex.logs) {
  const body = $('#codexLog'); if (!body) return;
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) { body.innerHTML = '<div class="empty show"><div class="empty-art">' + ic('terminal') + uiText('</div><h3>Chưa có phiên chạy</h3><p>Chạy lập kế hoạch để xem tiến trình ở đây.</p></div>'); return; }
  body.innerHTML = list.slice(-500).map(codexLogEntryHtml).join(''); body.scrollTop = body.scrollHeight;
}
function appendCodexLog(message, level = 'info', jobId = S.codex.activeId, timestamp = 0) {
  const text = String(message || '').trim(); if (!text) return;
  const key = `${jobId || 'none'}:${level}:${text}`;
  if (S.codex.logged.has(key)) return;
  S.codex.logged.add(key); S.codex.logs.push({ t: timestamp || Date.now(), level, message: text }); renderCodexLogs();
}
function formatCodexValue(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}
function codexShotPrompt(shot) { return String(shot?.prompt || shot?.image_prompt || shot?.video_prompt || shot?.description || '').trim(); }
function codexManifestShots(manifest) {
  if (!manifest) return [];
  if (Array.isArray(manifest.shots)) return manifest.shots;
  if (Array.isArray(manifest.scenes)) return manifest.scenes;
  if (Array.isArray(manifest.storyboard)) return manifest.storyboard;
  return [];
}
function renderCodexResult(job) {
  const el = $('#codexResult'); if (!el) return;
  const manifest = job?.plan || job?.manifest;
  const shots = codexManifestShots(manifest);
  S.codex.result = { job, manifest, shots };
  const prompts = shots.map(codexShotPrompt).filter(Boolean);
  const use = $('#btnCodexUsePrompts'); if (use) use.disabled = !prompts.length;
  const approve = $('#btnCodexApprove'); if (approve) approve.disabled = !manifest || !shots.length || String(job?.status || '').toLowerCase() !== 'done';
  if (!manifest && !job?.output) { el.innerHTML = '<div class="empty show"><div class="empty-art">' + ic('wand') + uiText('</div><h3>Chưa có kế hoạch</h3><p>Kết quả sẽ hiển thị shot list, prompt, timeline và ghi chú sau khi Codex hoàn thành.</p></div>'); return; }
  const title = manifest?.title || manifest?.project || uiText('Kế hoạch video');
  const summary = manifest?.summary || '';
  const notes = Array.isArray(manifest?.notes) ? manifest.notes.join('\n') : (manifest?.notes || manifest?.note || manifest?.description || '');
  const timeline = manifest?.timeline;
  const timelineText = Array.isArray(timeline) ? timeline.map((item, i) => `${i + 1}. ${formatCodexValue(item)}`).join('\n') : formatCodexValue(timeline);
  const shotHtml = shots.length ? `<div class="codex-shot-list">${shots.map((shot, i) => {
    const prompt = codexShotPrompt(shot); const label = shot?.title || shot?.name || uiTemplate`Cảnh ${i + 1}`; const duration = shot?.duration || shot?.seconds || shot?.duration_seconds;
    return `<article class="codex-shot"><div class="codex-shot-head"><b>${i + 1}. ${esc(label)}</b>${duration ? uiTemplate`<span>${esc(duration)} giây</span>` : ''}</div><p>${esc(prompt || shot?.visual || shot?.action || uiText('Chưa có prompt'))}</p>${shot?.audio || shot?.voice ? uiTemplate`<small>Âm thanh: ${esc(shot.audio || shot.voice)}</small>` : ''}</article>`;
  }).join('')}</div>` : uiText('<p class="hint">Manifest chưa có danh sách cảnh dạng chuẩn. Xem output trong log để biết thêm chi tiết.</p>');
  const meta = [manifest?.ratio, shots.length ? uiTemplate`${shots.length} cảnh` : ''].filter(Boolean).join(' · ');
  el.innerHTML = `<div class="codex-result-title"><b>${esc(title)}</b><span>${esc(meta)}</span></div>${summary ? uiTemplate`<div class="codex-result-block"><strong>Tóm tắt</strong><p>${esc(summary)}</p></div>` : ''}${notes ? uiTemplate`<div class="codex-result-block"><strong>Ghi chú</strong><p>${esc(notes)}</p></div>` : ''}${shotHtml}${timelineText ? `<details class="codex-result-block"><summary>Timeline</summary><pre>${esc(timelineText)}</pre></details>` : ''}${!shots.length && job?.output ? `<details class="codex-result-block"><summary>Output</summary><pre>${esc(job.output)}</pre></details>` : ''}`;
}
function renderCodexJob(job, transientOutput = '', fromEvent = false) {
  if (!job) return;
  const id = codexJobId(job); if (!id) return;
  if (fromEvent && !S.codex.activeId) return;
  if (S.codex.activeId && id !== String(S.codex.activeId)) return;
  if (!S.codex.activeId) { S.codex.activeId = id; store.set('codex.latest_job', id); }
  S.codex.active = job;
  const status = String(job.status || '').toLowerCase(); const done = ['done', 'error', 'canceled', 'cancelled'].includes(status);
  const badge = $('#codexRunBadge'); if (badge) { badge.textContent = codexStatusLabel(status); badge.className = 'pill ' + (status === 'error' ? 'danger' : status === 'done' ? 'success' : 'accent'); }
  const stop = $('#btnCodexStop'); if (stop) stop.disabled = !job || done;
  const run = $('#btnCodexRun'); if (run) run.disabled = !done;
  if (Array.isArray(job.logs)) job.logs.forEach((entry) => appendCodexLog(entry?.message || entry?.msg || entry?.output, entry?.level || 'info', id, entry?.t || entry?.timestamp));
  if (transientOutput) {
    const text = String(transientOutput).slice(-2000);
    const transient = S.codex.logs.find((entry) => entry._transient && entry.jobId === id);
    if (transient) transient.message = text;
    else S.codex.logs.push({ t: Date.now(), level: 'info', message: text, _transient: true, jobId: id });
    renderCodexLogs();
  }
  if (job.error) appendCodexLog(job.error, 'error', id);
  if (job.output && done) appendCodexLog(job.output, status === 'error' ? 'error' : 'success', id);
  if (job.message) appendCodexLog(job.message, status === 'error' ? 'error' : 'info', id);
  const previous = S.codex.lastStatus[id]; if (previous !== status) { S.codex.lastStatus[id] = status; appendCodexLog(uiTemplate`Trạng thái: ${codexStatusLabel(status)}`, status === 'error' ? 'error' : 'info', id); }
  if (done) {
    if (S.codex.poll) { clearTimeout(S.codex.poll); S.codex.poll = null; }
    if (status === 'done') renderCodexResult(job);
    if (status === 'done' && !S.codex.toasted.has(id)) { S.codex.toasted.add(id); toast(uiText('Codex đã hoàn thành kế hoạch video'), 'success'); }
    if (status === 'error' && !S.codex.toasted.has(id)) { S.codex.toasted.add(id); toast(job.error || uiText('Codex gặp lỗi'), 'error', 5000); }
  }
}
async function loadCodexJobs() {
  try {
    const jobs = await api('GET', '/api/codex/jobs'); S.codex.jobs = Array.isArray(jobs) ? jobs : (jobs?.jobs || []);
    const wanted = S.codex.activeId && S.codex.jobs.find((item) => codexJobId(item) === String(S.codex.activeId));
    if (S.codex.activeId && !wanted) { S.codex.activeId = ''; store.set('codex.latest_job', ''); }
    const job = wanted || (!S.codex.activeId ? S.codex.jobs[0] : null);
    if (job) { renderCodexJob(job); if (!['done', 'error', 'canceled', 'cancelled'].includes(String(job.status || '').toLowerCase())) pollCodexJob(codexJobId(job)); }
  } catch { /* Older server versions have no Codex routes yet. */ }
}
function pollCodexJob(jobId) {
  if (S.codex.poll) clearTimeout(S.codex.poll);
  const tick = async () => {
    try { const job = await api('GET', `/api/codex/jobs/${encodeURIComponent(jobId)}`); renderCodexJob(job); if (!['done', 'error', 'canceled', 'cancelled'].includes(String(job.status || '').toLowerCase())) S.codex.poll = setTimeout(tick, 1300); }
    catch (e) { appendCodexLog(e.message, 'error', jobId); }
  }; tick();
}
function renderCodexRatios() {
  const el = $('#codexRatio'); if (!el) return;
  const current = S.ratio; el.innerHTML = S.ratios.map((ratio) => `<option value="${esc(ratio)}">${esc(ratio)}</option>`).join(''); el.value = S.ratios.includes(current) ? current : (S.ratios[0] || '16:9');
}
async function runCodex() {
  const prompt = $('#codexPrompt').value.trim(); if (!prompt) { toast(uiText('Hãy nhập brief hoặc yêu cầu sản xuất trước'), 'warn'); $('#codexPrompt').focus(); return; }
  const provider = $('#plannerProvider')?.value || 'auto';
  const model = $('#plannerModel')?.value || '';
  store.set('planner.provider', provider);
  if (provider) store.set(`planner.model.${provider}`, model);
  const payload = { prompt, mode: 'plan', provider, ratio: $('#codexRatio').value || S.ratio };
  if (model) payload.model = model;
  const project = $('#codexProject').value; if (project) payload.project_id = +project;
  if (S.codex.poll) { clearTimeout(S.codex.poll); S.codex.poll = null; }
  $('#btnCodexRun').disabled = true; S.codex.activeId = ''; S.codex.active = null; S.codex.result = null; S.codex.logs = []; S.codex.logged.clear(); S.codex.lastStatus = {}; S.codex.toasted.clear(); renderCodexLogs(); renderCodexResult(null);
  try { const job = await api('POST', '/api/codex/run', payload); S.codex.activeId = codexJobId(job); store.set('codex.latest_job', S.codex.activeId); renderCodexJob(job); if (S.codex.activeId) pollCodexJob(S.codex.activeId); toast(uiText('Đã gửi brief cho AI lập kế hoạch'), 'success'); }
  catch (e) { appendCodexLog(e.message, 'error'); toast(e.message, 'error'); }
  finally { $('#btnCodexRun').disabled = !!S.codex.active && !['done', 'error', 'canceled', 'cancelled'].includes(String(S.codex.active.status || '').toLowerCase()); }
}
async function stopCodex() {
  const id = S.codex.activeId; if (!id) return;
  try { const job = await api('POST', `/api/codex/jobs/${encodeURIComponent(id)}/cancel`, {}); renderCodexJob(job); toast(uiText('Đã gửi yêu cầu dừng Codex'), 'warn'); } catch (e) { toast(e.message, 'error'); }
}
async function approveCodexPlan() {
  const id = S.codex.activeId; const plan = S.codex.result?.manifest; if (!id || !plan) return;
  const projectId = Number($('#codexProject')?.value || S.project || 0) || null;
  if (!projectId) { toast(uiText('Hãy chọn dự án Gen-Mstudio trước khi đưa kế hoạch vào hàng đợi'), 'warn'); $('#codexProject')?.focus(); return; }
  const run = !!$('#codexQueueRun')?.checked;
  const question = run
    ? uiText('Đưa các cảnh trong kế hoạch vào dự án và xếp chạy ngay? Bạn vẫn có thể kiểm tra lại trong Studio.')
    : uiText('Đưa các cảnh trong kế hoạch vào dự án dưới dạng bản nháp để kiểm tra?');
  if (!await confirmDialog(question, { title: uiText('Đưa kế hoạch vào hàng đợi'), ok: run ? uiText('Đưa vào và chạy') : uiText('Tạo bản nháp') })) return;
  const button = $('#btnCodexApprove'); if (button) button.disabled = true;
  try {
    const result = await api('POST', `/api/codex/jobs/${encodeURIComponent(id)}/approve`, { project_id: projectId, ratio: $('#codexRatio').value || S.ratio, run,
      ...(typeof stPickerValue === 'function' ? stPickerValue('codexStyle', false) : {}) });   // 1.13.24 phong cách học
    const count = Number(result?.count || result?.created || result?.tasks?.length || 0);
    toast(run ? uiTemplate`Đã đưa ${count || uiText('các')} cảnh vào hàng đợi và bắt đầu chạy` : uiTemplate`Đã tạo ${count || uiText('các')} cảnh ở dạng bản nháp trong Studio`, 'success', 5000);
    if (result?.project_id && Number(result.project_id) !== S.project) { S.project = Number(result.project_id); store.set('project', S.project); }
    await loadTasks();
  } catch (e) { toast(e.message, 'error'); }
  finally { if (button) button.disabled = false; }
}
async function useCodexPrompts() {
  const shots = S.codex.result?.shots || []; const prompts = shots.map(codexShotPrompt).filter(Boolean); if (!prompts.length) return;
  const existing = $('#promptInput').value.trim();
  if (existing && !await confirmDialog(uiText('Prompt hiện tại sẽ được giữ lại và nối thêm các prompt từ kế hoạch. Tiếp tục?'), { title: uiText('Đưa prompt sang Studio'), ok: uiText('Nối prompt') })) return;
  $('#promptInput').value = existing ? `${existing}\n${prompts.join('\n')}` : prompts.join('\n');
  S.mode = 'video'; setMode('video'); saveDraft(); updateComposer(); showPage('studio'); toast(uiTemplate`Đã đưa ${prompts.length} prompt vào Studio để bạn kiểm tra`, 'success');
}
function renderCodexProjects() {
  const el = $('#codexProject'); if (!el) return;
  const current = el.value || (S.project == null ? '' : String(S.project));
  el.innerHTML = uiText('<option value="">Không gắn dự án</option>') + S.projects.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  if (current && S.projects.some((p) => String(p.id) === current)) el.value = current;
}

/* ==================================================================== LOGS */
function logLineHtml(e) { return `<div class="log-line ${e.level}"><time>${fmtClock(e.t ?? e.ts)}</time><span>${esc(e.msg)}</span></div>`; }
function renderLogs() {
  const list = S.logs.filter((e) => S.logFilter === 'all' || e.level === S.logFilter);
  const body = $('#logBody');
  body.innerHTML = list.slice(-500).map(logLineHtml).join('');
  body.scrollTop = body.scrollHeight;
}
function fmtStatusMsg(msg) {
  const s = String(msg ?? '');
  if (MuseI18n.language === 'en') {
    const readyPrefix = 'Gen-Mstudio đã sẵn sàng. Dữ liệu riêng: ';
    if (s.startsWith(readyPrefix)) return 'Gen-Mstudio is ready. Data folder: ' + s.slice(readyPrefix.length);
  }
  return uiMessage(s);
}
function pushLog(e) {
  S.logs.push(e);
  if (S.logs.length > 1000) S.logs.splice(0, S.logs.length - 1000);
  $('#sbMsg').textContent = fmtStatusMsg(e.msg);
  $('#sbDot').className = 'dot ' + (e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : '');
  if ($('#logDrawer').classList.contains('open') && (S.logFilter === 'all' || e.level === S.logFilter)) {
    const body = $('#logBody');
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    body.insertAdjacentHTML('beforeend', logLineHtml(e));
    while (body.childElementCount > 500) body.firstElementChild.remove();   // 1.10.3: nhật ký mở lâu không phình DOM
    if (atBottom) body.scrollTop = body.scrollHeight;
  }
  if (e.level === 'error') toast(e.msg, 'error', 5000);
}

/* ==================================================================== ENGINE */
function renderEngine() {
  const studioBusy = (typeof SV !== 'undefined' ? (SV.list || []).filter((p) => p.busy).length : 0)
    + (typeof FM !== 'undefined' ? (FM.list || []).filter((p) => p.busy).length : 0)
    + (typeof AF !== 'undefined' ? (AF.list || []).filter((p) => p.busy).length : 0);
  const n = Math.max(S.engine.running || 0, studioBusy);
  $('#railRunning').textContent = n;
  $('#railEngine').classList.toggle('on', n > 0);
  if (S.engine.init_error) { $('#sbMsg').textContent = S.engine.init_error; $('#sbDot').className = 'dot error'; }
}


/* Các module pipeline-ui.js, srt.js, film.js, affiliate.js được tách sang file riêng trong web/ */

/* ==================================================================== EVENTS (SSE) */
function connectEvents() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    let e; try { e = JSON.parse(m.data); } catch { return; }
    switch (e.type) {
      case 'trial_expired':
        es.close();
        setLicense({ ...S.license, valid: false, remaining_seconds: 0, message: e.message });
        toast(uiMessage(e.message) || uiText('Đã hết 2 giờ dùng thử.'), 'error', 10000);
        window.close();
        break;
      case 'license': setLicense(e.license); break;
      case 'task': upsertTask(e.task); if (SV.data && e.task && e.task.project_id === SV.data.project_id) svReloadSoon(1500); break;
      case 'tasks_reload': if (!e.project_id || +e.project_id === S.project) loadTasksSoon(); if (S.page === 'library') loadLibraryDebounced(); break;
      case 'projects': S.projects = e.projects; renderProjects(); break;
      case 'account': {
        const i = S.accounts.findIndex((x) => x.id === e.account.id);
        const acc = { ...(S.accounts[i] || {}), ...e.account }; delete acc.password;
        if (i >= 0) S.accounts[i] = acc; else S.accounts.push(acc);
        scheduleAccounts(); break;
      }
      case 'accounts': S.accounts = e.accounts; scheduleAccounts(); renderProxies(); if (S.page === 'srt') svReloadSoon(800); if (S.page === 'film') fmReloadSoon(800); if (S.page === 'aff') afReloadSoon(800); break;
      case 'proxy': { if (!e.proxy || !e.proxy.id) break; const i = S.proxies.findIndex((x) => x.id === e.proxy.id); if (i >= 0) S.proxies[i] = { ...S.proxies[i], ...e.proxy, label: S.proxies[i].label }; renderProxies(); scheduleAccounts(); break; }
      case 'proxies': S.proxies = e.proxies; renderProxies(); scheduleAccounts(); break;
      case 'settings': S.settings = e.settings; applyRunSettings(); scheduleAccounts(); break;
      case 'update': setUpdate(e.update || e.data || e); break;
      case 'engine': S.engine = e.engine; renderEngine(); scheduleAccounts(); break;
      case 'log': pushLog(e.entry); break;
      case 'day_limit': toast(uiMessage(e.message), 'error', 12000); break;   // 1.13.18: vượt video / 24 giờ (không dừng TK)
      case 'codex_job': renderCodexJob(e.job || e.data || e, e.transient_output || '', true); break;
      case 'merge_job': onMergeJob(e.job); break;
      case 'srt_project': onSrtProject(e.project); break;
      case 'style': if (typeof onStyleEvent === 'function') onStyleEvent(e.style); break;          // 1.13.24
      case 'style_deleted': if (typeof onStyleDeleted === 'function') onStyleDeleted(e.id); break;
      case 'film_project': onFilmProject(e.project); if (Q.film?.items?.length) queueSoon('film', 1500);
        if (FM.kind === 'series' && e.project?.series_id && e.project.series_id === SR.cur) srReloadSoon(1500); break;
      case 'film_series': onSeriesProject(e.project); break;
      case 'aff_project': onAffProject(e.project); if (Q.aff?.items?.length) queueSoon('aff', 1500); break;
      case 'dub_project': if (typeof onDubProject === 'function') onDubProject(e.project); break;
      case 'queue': if (e.kind === 'film' || e.kind === 'aff') queueSoon(e.kind, 300); break;
      default: break;
    }
  };
  es.onerror = () => { $('#sbMsg').textContent = uiText('Mất kết nối với ứng dụng, đang thử lại…'); $('#sbDot').className = 'dot error'; };
  es.onopen = () => { if ($('#sbDot').classList.contains('error')) { $('#sbMsg').textContent = uiText('Đã kết nối'); $('#sbDot').className = 'dot'; refreshAll(); } };
}

async function refreshAll() {
  api('GET', '/api/merge/status').then((r) => { if (r && r.job) onMergeJob(r.job, true); }).catch(() => {});
  const st = await api('GET', '/api/state');
  showAppVersion(st.app && st.app.version);
  S.settings = st.settings; S.defaults = st.default_templates; S.ratios = st.ratios; S.refsDir = st.refs_dir;
  S.audioDir = st.audio_dir || '';
  S.projects = st.projects; S.accounts = st.accounts; S.proxies = st.proxies; S.engine = st.engine;
  setLicense(st.license);
  await loadUpdate();
  S.logs = st.logs || [];
  if (S.logs.length) { const last = S.logs[S.logs.length - 1]; $('#sbMsg').textContent = fmtStatusMsg(last.msg); }
  renderProjects(); renderAccounts(); renderProxies(); renderEngine(); applyRunSettings(); renderRatios();
  loadPlugins().catch(() => {});
  await loadTasks();
}

/* ==================================================================== BINDINGS */
function bind() {
  $('#btnLicense').onclick = openLicense;
  $('#btnUpdate').onclick = openUpdate;
  $('#btnUpdateCheck').onclick = async () => { const b = $('#btnUpdateCheck'); b.disabled = true; try { setUpdate(await api('POST', '/api/update/check', {})); toast(S.update.latest ? uiTemplate`Đã tìm thấy bản mới v${S.update.latest}` : uiText('Bạn đang dùng bản mới nhất'), 'success'); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; } };
  if (typeof bindStudio === 'function') bindStudio();
  if (typeof bindLibrary === 'function') bindLibrary();
  if (typeof bindAccountsSettings === 'function') bindAccountsSettings();
  if (typeof bindSrt === 'function') bindSrt();
  if (typeof bindFilm === 'function') bindFilm();
  if (typeof bindAff === 'function') bindAff();
  $$('#browserVis [data-vis]').forEach((b) => { b.onclick = () => setBrowserVis(b.dataset.vis); });
  // nav
  $$('.nav').forEach((b) => { b.onclick = () => showPage(b.dataset.page); });

  // AI Plugins & AI Video Planner
  $('#btnCodexRefresh').onclick = async () => { await loadPlugins(); await loadCodexJobs(); toast(uiText('Đã làm mới danh sách AI Plugins'), 'info', 1500); };
  $('#btnPluginInstall').onclick = () => { $('#pluginZipInput').value = ''; $('#pluginZipInput').click(); };
  $('#pluginZipInput').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try { await installPluginZip(file); } catch (err) { toast(err.message, 'error', 5000); }
  };
  $('#aiPluginsRoot').onclick = (e) => {
    const openBtn = e.target.closest('[data-plugin-open]');
    if (openBtn) { openPluginModal(openBtn.dataset.pluginOpen); return; }
    const planBtn = e.target.closest('[data-plugin-planner]');
    if (planBtn) {
      const sel = $('#plannerProvider');
      if (sel) { sel.value = planBtn.dataset.pluginPlanner; store.set('planner.provider', sel.value); renderPlannerModelSelect(sel.value); }
      const wrap = $('#codexPlannerWrap');
      if (wrap) { wrap.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('#codexPrompt')?.focus(); }
    }
  };
  const plSel = $('#plannerProvider');
  if (plSel) plSel.onchange = () => { store.set('planner.provider', plSel.value); renderPlannerModelSelect(plSel.value); };
  const pmSel = $('#plannerModel');
  if (pmSel) pmSel.onchange = () => { const pid = $('#plannerProvider')?.value; if (pid) store.set(`planner.model.${pid}`, pmSel.value); };
  $('#codexProject').onchange = (e) => {
    const value = e.target.value;
    if (!value) return;
    S.project = +value; store.set('project', S.project); $('#projectSelect').value = String(S.project); S.selected.clear(); loadTasks().catch(() => {});
  };
  $('#codexRatio').onchange = (e) => { S.ratio = e.target.value; store.set('ratio', S.ratio); renderRatios(); };
  $('#btnCodexRun').onclick = runCodex;
  $('#btnCodexStop').onclick = stopCodex;
  $('#btnCodexClearLog').onclick = () => { S.codex.logs = []; S.codex.logged.clear(); renderCodexLogs(); };
  $('#btnCodexApprove').onclick = approveCodexPlan;
  $('#btnCodexUsePrompts').onclick = useCodexPrompts;

  // log drawer
  $('#btnLog').onclick = () => { $('#logDrawer').classList.toggle('open'); renderLogs(); };
  $('#btnLogClose').onclick = () => $('#logDrawer').classList.remove('open');
  $('#btnLogClear').onclick = () => { S.logs = []; renderLogs(); api('POST', '/api/logs/clear'); };
  $('#logFilters').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.logFilter = b.dataset.f; $$('#logFilters button').forEach((x) => x.classList.toggle('on', x === b)); renderLogs(); };
  $('.statusbar .sb-msg').onclick = () => { $('#logDrawer').classList.add('open'); renderLogs(); };
}

/* ==================================================================== INIT */
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  store.set('theme', t);
  const b = $('#btnTheme');
  if (b) { b.innerHTML = ic(t === 'light' ? 'moon' : 'sun'); b.title = t === 'light' ? uiText('Chuyển giao diện tối') : uiText('Chuyển giao diện sáng'); }
}

async function init() {
  hydrateIcons();
  applyTheme(store.get('theme', 'dark'));
  $('#btnTheme').onclick = () => applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  // 1.10.4: đổi mã phiên lấy cookie TRƯỚC khi gắn nút — lỗi giao diện ở bind() không còn làm mất phiên làm việc
  // (trước đây: mọi nút báo "Phiên làm việc đã hết hiệu lực", ô Mã máy trống).
  try { await bootstrapSession(); } catch (error) { bind(); toast(error.message, 'error', 15000); renderLicense(); return; }
  bind();
  const d = store.get('draft', {});
  $('#promptInput').value = d.text || '';
  S.refs = store.get('refs', []);
  $$('#countChips button').forEach((b) => b.classList.toggle('on', +b.dataset.count === S.count));
  $$('#pairSeg button').forEach((b) => b.classList.toggle('on', b.dataset.pair === S.pair));
  S.project = store.get('project', null);
  try { await refreshAll(); } catch (e) { toast(uiText('Không tải được dữ liệu: ') + e.message, 'error', 15000); renderLicense(); return; }
  setMode(S.mode);
  renderRefs();
  connectEvents();
  if (typeof stLoad === 'function') stLoad().then(() => { if (typeof stRenderPickers === 'function') stRenderPickers(); });
  const p = store.get('page', 'studio');
  if (p !== 'studio') showPage(p);
  if (!S.license.valid) openLicense();
  setInterval(async () => { try { setLicense(await api('GET', '/api/license/status')); } catch { /* connection status handled by SSE */ } }, 30000);
  setInterval(() => { if (S.license.license_type === 'trial' || S.license.hub_trial) renderLicense(); }, 1000);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init());
else queueMicrotask(() => init());
