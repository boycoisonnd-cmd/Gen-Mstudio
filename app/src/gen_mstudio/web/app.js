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

/* ==================================================================== AI PLUGINS / PROVIDERS */
const AI_BRAND_SVG = {
  codex: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 9.5 6.5 12 9 14.5M15 9.5 17.5 12 15 14.5M13 8.5l-2 7"/></svg>',
  openai: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a4.5 4.5 0 0 1 4.1 2.65A4.5 4.5 0 0 1 20 10a4.5 4.5 0 0 1-1.9 3.68A4.5 4.5 0 0 1 15 21a4.5 4.5 0 0 1-3-1.15A4.5 4.5 0 0 1 9 21a4.5 4.5 0 0 1-3.1-7.32A4.5 4.5 0 0 1 4 10a4.5 4.5 0 0 1 3.9-4.35A4.5 4.5 0 0 1 12 3Z"/><circle cx="12" cy="12" r="2.5"/></svg>',
  claude: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></svg>',
  grok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M19 5 5 19"/></svg>',
  antigravity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19 12 4l7 15"/><path d="M8.5 14.5c2.2-1.6 4.8-1.6 7 0"/></svg>',
  gemini: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10Z"/></svg>',
  deepseek: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14c1.5-4.5 6-7 10.5-6 2.3.5 4.3 2 5.5 4-1.5 3.5-5.5 6-10 6-2.5 0-4.7-1.4-6-4Z"/><circle cx="14.5" cy="11" r="1" fill="currentColor"/></svg>',
  plugin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>',
};

async function loadPlugins() {
  try {
    const res = await api('GET', '/api/plugins');
    S.pluginsData = res;
    S.plugins = res.plugins || [];
    S.scriptEngines = res.script_engines || [];
    renderPlugins();
    return res;
  } catch (e) {
    toast(e.message, 'error', 4000);
    return null;
  }
}

const _pluginModelFetch = {};

function ensurePluginModels(pluginId, onFallback) {
  if (!pluginId || _pluginModelFetch[pluginId]) return false;
  _pluginModelFetch[pluginId] = true;
  api('GET', `/api/plugins/${encodeURIComponent(pluginId)}/models`)
    .then((res) => {
      if (res && res.plugins) {
        S.pluginsData = res; S.plugins = res.plugins || []; S.scriptEngines = res.script_engines || [];
        renderPlugins();
      } else if (typeof onFallback === 'function') {
        onFallback();
      }
    })
    .catch(() => {
      if (typeof onFallback === 'function') onFallback();
    });
  return true;
}

function buildPluginModelOptions({ availableModels = [], defaultModel = '', selectedModel = '', defaultEmptyLabel = '', loading = false, includeSelectedFallback = false }) {
  const cur = String(selectedModel || '').trim();
  const items = [];
  const seen = new Set();
  (Array.isArray(availableModels) ? availableModels : []).forEach((m) => {
    const id = typeof m === 'string' ? m : (m?.id || '');
    const label = typeof m === 'string' ? m : (m?.label || m?.id || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    items.push({ id, label });
  });
  if (includeSelectedFallback && cur && !seen.has(cur)) items.push({ id: cur, label: cur });
  const defLabel = defaultModel ? uiTemplate`Mặc định (${defaultModel})` : (defaultEmptyLabel || uiText('Mặc định'));
  const opts = [`<option value="" ${!cur ? 'selected' : ''}>${esc(defLabel)}</option>`];
  items.forEach((m) => {
    const text = m.label !== m.id ? `${m.label} (${m.id})` : m.label;
    opts.push(`<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(text)}</option>`);
  });
  if (loading && !items.length) {
    opts.push(`<option value="" disabled>${esc(uiText('Đang tải danh sách model…'))}</option>`);
  }
  return { html: opts.join(''), items };
}

function renderPlannerModelSelect(providerId, { autoFetch = true } = {}) {
  const sel = $('#plannerModel');
  if (!sel) return;
  const pid = providerId || $('#plannerProvider')?.value || '';
  const p = (S.plugins || []).find((x) => x.id === pid);
  if (!p) {
    sel.innerHTML = `<option value="">${esc(uiText('Mặc định'))}</option>`;
    return;
  }
  const cfg = p.config || {};
  const avail = Array.isArray(cfg.available_models) ? cfg.available_models : [];
  const defModel = cfg.default_model || cfg.current_model || cfg.model || '';
  const saved = store.get(`planner.model.${pid}`, '');
  const probing = autoFetch && cfg.models_need_probe && ensurePluginModels(pid, () => renderPlannerModelSelect(pid, { autoFetch: false }));
  const { html, items } = buildPluginModelOptions({
    availableModels: avail,
    defaultModel: defModel,
    selectedModel: '',
    defaultEmptyLabel: uiText('Mặc định của nhà cung cấp'),
    loading: !!probing,
  });
  sel.innerHTML = html;
  sel.value = saved && items.some((m) => m.id === saved) ? saved : '';
}

function renderPlannerProviderSelect() {
  const sel = $('#plannerProvider');
  if (!sel) return;
  const prev = sel.value || store.get('planner.provider', '');
  const list = (S.plugins || []).filter((p) => !p.external || p.kind === 'openai_compat');
  sel.innerHTML = list.map((p) => {
    const tag = p.status === 'ready' ? ' · Ready' : ' · Chưa cài';
    return `<option value="${esc(p.id)}">${esc(p.name)}${tag}</option>`;
  }).join('');
  if (prev && list.some((p) => p.id === prev)) {
    sel.value = prev;
  } else {
    const ready = list.find((p) => p.status === 'ready');
    if (ready) sel.value = ready.id;
  }
  renderPlannerModelSelect(sel.value);
}

function renderPlugins() {
  const root = $('#aiPluginsRoot');
  if (!root) return;
  const list = S.plugins || [];
  const groups = [
    ['agent', uiText('Agent · CLI · ACP')],
    ['api', uiText('Luồng API (Viết kịch bản & Prompt)')],
    ['external', uiText('Gói plugin cài thêm (.zip)')],
  ];
  const html = groups.map(([gid, title]) => {
    const rows = list.filter((p) => p.group === gid);
    if (!rows.length) return '';
    return `<div class="ai-plugins-group">
      <div class="ai-plugins-group-title">${esc(title)}</div>
      <div class="ai-plugins-card">${rows.map((p) => {
        const dot = p.status === 'ready' ? '<i class="ai-status-dot ready"></i>'
          : p.status === 'needs_attention' ? '<i class="ai-status-dot needs_attention"></i>' : '';
        const plannerBtn = ((!p.external || p.kind === 'openai_compat') && p.status === 'ready')
          ? `<button type="button" class="ai-plugin-btn ghost" data-plugin-planner="${esc(p.id)}">${esc(uiText('Lập kế hoạch'))}</button>` : '';
        return `<div class="ai-plugin-row" data-plugin-id="${esc(p.id)}">
          <div class="ai-plugin-icon brand-${esc(p.icon || 'plugin')}">${AI_BRAND_SVG[p.icon] || AI_BRAND_SVG.plugin}</div>
          <div class="ai-plugin-info">
            <div class="ai-plugin-name">${esc(p.name)}${p.external ? `<span class="ai-plugin-tag">v${esc(p.version || '1.0.0')}</span>` : ''}</div>
            <div class="ai-plugin-status">${dot}<span>${esc(p.status_text || '')}</span></div>
          </div>
          <div class="ai-plugin-actions">
            ${plannerBtn}
            <button type="button" class="ai-plugin-btn" data-plugin-open="${esc(p.id)}">${esc(p.action_label || 'Set up')}</button>
          </div>
        </div>`;
      }).join('')}</div>
    </div>`;
  }).join('');
  root.innerHTML = html || `<div class="card pad"><p class="hint">${esc(uiText('Đang tải danh sách AI Plugins…'))}</p></div>`;
  renderPlannerProviderSelect();
  if (typeof refreshFilmScriptControls === 'function') refreshFilmScriptControls();
}

function _detectSourceLabel(src) {
  if (src === 'custom') return uiText('Đường dẫn tuỳ chỉnh');
  if (src === 'path') return uiText('Tìm thấy trong PATH');
  if (src === 'known_location') return uiText('Tự tìm thấy trên máy');
  return uiText('Chưa tìm thấy');
}

function _authStatusLabel(val) {
  if (val === true) return uiText('Đã đăng nhập (cấu hình cục bộ)');
  if (val === false) return uiText('Chưa thấy phiên đăng nhập');
  return uiText('Chưa xác định');
}

function _renderLocalCliSummary(cfg) {
  const exe = cfg.executable || cfg.detected_command || '';
  const rows = [
    `<div><span>${esc(uiText('Binary CLI'))}</span><b class="mono" title="${esc(exe)}">${esc(exe || uiText('Chưa tìm thấy trên máy'))}</b></div>`,
    `<div><span>${esc(uiText('Nguồn phát hiện'))}</span><b>${esc(_detectSourceLabel(cfg.detect_source))}</b></div>`,
    `<div><span>${esc(uiText('Đăng nhập'))}</span><b>${esc(_authStatusLabel(cfg.authenticated))}</b></div>`,
  ];
  if (cfg.detected_model) {
    rows.push(`<div><span>${esc(uiText('Model trong cấu hình'))}</span><b class="mono">${esc(cfg.detected_model)}</b></div>`);
  }
  if (cfg.config_file) {
    rows.push(`<div><span>${esc(uiText('File cấu hình'))}</span><b class="mono" title="${esc(cfg.config_file)}">${esc(cfg.config_file)}</b></div>`);
  }
  return `<div class="codex-status-list">${rows.join('')}</div>`;
}

function _renderMcpConnectBlock(p, cfg) {
  if (!p.supports_mcp) return '';
  const linked = !!(cfg.mcp_linked && cfg.mcp_enabled);
  const badge = linked
    ? `<span class="ai-mcp-badge ok">${esc(uiText('Đã kết nối MCP'))}</span>`
    : cfg.mcp_linked
      ? `<span class="ai-mcp-badge warn">${esc(uiText('Đã ghi config · MCP đang tắt'))}</span>`
      : `<span class="ai-mcp-badge">${esc(uiText('Chưa kết nối MCP'))}</span>`;
  return `
    <div class="ai-mcp-box">
      <div class="ai-mcp-head">
        <b>${esc(uiText('Kết nối 2 chiều qua MCP'))}</b>
        ${badge}
      </div>
      <p class="hint" style="margin:4px 0 8px">${esc(uiText('Chiều 1: Gen-Mstudio gọi CLI để lập kế hoạch (tự chạy khi Ready). Chiều 2 (MCP): Cho phép chính agent này điều khiển ngược Gen-Mstudio (tạo phim, thêm task, xem tiến độ).'))}</p>
      ${cfg.mcp_config_path ? `<div class="ai-mcp-path mono" title="${esc(cfg.mcp_config_path)}">${esc(uiText('File MCP:'))} ${esc(cfg.mcp_config_path)}</div>` : ''}
      <div class="ai-mcp-actions">
        <button type="button" class="btn primary-alt xs" id="btnPlConnectMcp">${esc(linked ? uiText('Cập nhật lại kết nối MCP') : uiText('Kết nối MCP tự động (1-click)'))}</button>
        <button type="button" class="btn ghost xs" id="btnPlOpenMcp">${esc(uiText('Xem lệnh thủ công →'))}</button>
      </div>
    </div>`;
}

function openPluginModal(pluginId) {
  const p = (S.plugins || []).find((x) => x.id === pluginId);
  if (!p) return;
  const cfg = p.config || {};
  let fieldsHtml = `<p class="hint">${esc(p.description || '')}</p>`;
  if (p.docs_hint) fieldsHtml += `<p class="hint" style="color:var(--text-2)">${esc(p.docs_hint)}</p>`;

  if (p.kind === 'api' || p.kind === 'openai_compat') {
    const models = (cfg.models || []).map((m) => `<option value="${esc(m)}" ${m === cfg.model ? 'selected' : ''}>${esc(m)}</option>`).join('');
    fieldsHtml += `
      <label class="row-field"><span>API Key ${cfg.has_key ? `(${esc(cfg.masked_key)})` : ''}</span>
        <input class="input mono" id="plKey" type="password" autocomplete="off" placeholder="${esc(cfg.has_key ? 'Để trống nếu giữ khoá hiện tại' : (cfg.key_placeholder || 'sk-...'))}"></label>
      ${models ? `<label class="row-field"><span>Mô hình mặc định</span><select class="input select" id="plModel">${models}</select></label>`
        : `<label class="row-field"><span>Mô hình mặc định</span><input class="input mono" id="plModel" value="${esc(cfg.model || '')}" placeholder="vd: gpt-4o-mini"></label>`}
      <label class="row-field"><span>API Base URL</span>
        <input class="input mono" id="plUrl" value="${esc(cfg.url || cfg.default_url || '')}" placeholder="${esc(cfg.default_url || '')}"></label>
      <label class="row-field switch-row"><span>Bật provider này</span><input type="checkbox" class="switch" id="plEnabled" ${p.enabled ? 'checked' : ''}></label>`;
  } else if (p.kind === 'cli_api') {
    const models = (cfg.models || []).map((m) => `<option value="${esc(m)}" ${m === cfg.model ? 'selected' : ''}>${esc(m)}</option>`).join('');
    const curMode = cfg.mode || 'auto';
    const discModels = cfg.discovered_models || [];
    const cliModelField = discModels.length
      ? `<select class="input select" id="plCliModel"><option value="">${esc(uiText('Mặc định của Grok'))}${cfg.current_model ? ` (${esc(cfg.current_model)})` : ''}</option>${discModels.map((m) => `<option value="${esc(m.id)}" ${m.id === cfg.cli_model ? 'selected' : ''}>${esc(m.label || m.id)}</option>`).join('')}</select>`
      : `<input class="input mono" id="plCliModel" value="${esc(cfg.cli_model || '')}" placeholder="${esc(cfg.current_model || cfg.detected_model || 'Để trống = mặc định của Grok')}">`;
    fieldsHtml += `
      ${_renderLocalCliSummary(cfg)}
      <label class="row-field"><span>${esc(uiText('Chế độ ưu tiên'))}</span>
        <select class="input select" id="plMode">
          <option value="auto" ${curMode === 'auto' ? 'selected' : ''}>${esc(uiText('Tự động (dùng Grok ACP nếu chưa nhập API key)'))}</option>
          <option value="acp_stdio" ${curMode === 'acp_stdio' || curMode === 'cli' ? 'selected' : ''}>${esc(uiText('Grok ACP (grok agent stdio — tài khoản Grok)'))}</option>
          <option value="api" ${curMode === 'api' ? 'selected' : ''}>${esc(uiText('Chỉ dùng xAI API Key'))}</option>
        </select>
      </label>
      <label class="row-field"><span>${esc(uiText('Model Grok ACP (tuỳ chọn)'))}</span>${cliModelField}</label>
      <label class="row-field"><span>${esc(uiText('Đường dẫn Grok CLI (để trống = tự tìm)'))}</span>
        <input class="input mono" id="plCliPath" value="${esc(cfg.cli_path || '')}" placeholder="${esc(cfg.executable || 'vd: C:\\Users\\...\\.grok\\bin\\grok.exe')}"></label>
      <label class="row-field"><span>xAI API Key ${cfg.has_key ? `(${esc(cfg.masked_key)})` : '(tuỳ chọn cho Script Engine)'}</span>
        <input class="input mono" id="plKey" type="password" autocomplete="off" placeholder="${esc(cfg.has_key ? 'Để trống nếu giữ khoá hiện tại' : (cfg.key_placeholder || 'xai-...'))}"></label>
      ${models ? `<label class="row-field"><span>Mô hình API</span><select class="input select" id="plModel">${models}</select></label>` : ''}
      <label class="row-field"><span>API Base URL</span>
        <input class="input mono" id="plUrl" value="${esc(cfg.url || cfg.default_url || '')}" placeholder="${esc(cfg.default_url || '')}"></label>
      ${_renderMcpConnectBlock(p, cfg)}
      <label class="row-field switch-row"><span>Bật plugin này</span><input type="checkbox" class="switch" id="plEnabled" ${p.enabled ? 'checked' : ''}></label>`;
  } else if (p.kind === 'cli' || p.kind === 'cli_mcp') {
    fieldsHtml += `
      ${_renderLocalCliSummary(cfg)}
      <label class="row-field"><span>${esc(uiText('Model tuỳ chọn (để trống = dùng model trong config CLI)'))}</span>
        <input class="input mono" id="plCliModel" value="${esc(cfg.cli_model || '')}" placeholder="${esc(cfg.detected_model || 'Mặc định CLI')}"></label>
      <label class="row-field"><span>${esc(uiText('Đường dẫn CLI tuỳ chỉnh (để trống = tự động tìm)'))}</span>
        <input class="input mono" id="plCliPath" value="${esc(cfg.cli_path || '')}" placeholder="${esc(cfg.executable || cfg.cli || '')}"></label>
      ${_renderMcpConnectBlock(p, cfg)}
      <label class="row-field switch-row"><span>Bật plugin này</span><input type="checkbox" class="switch" id="plEnabled" ${p.enabled ? 'checked' : ''}></label>`;
  } else if (p.kind === 'acp') {
    const curMode = cfg.acp_mode || 'acp_stdio';
    const discModels = cfg.discovered_models || [];
    const acpModelField = discModels.length
      ? `<select class="input select" id="plAcpModel"><option value="">${esc(uiText('Mặc định của Antigravity'))}${cfg.current_model ? ` (${esc(cfg.current_model)})` : ''}</option>${discModels.map((m) => `<option value="${esc(m.id)}" ${m.id === cfg.acp_model ? 'selected' : ''}>${esc(m.label || m.id)}</option>`).join('')}</select>`
      : `<input class="input mono" id="plAcpModel" value="${esc(cfg.acp_model || '')}" placeholder="${esc(cfg.current_model || 'Bấm Kiểm tra để tải danh sách model')}">`;
    fieldsHtml += `
      ${_renderLocalCliSummary(cfg)}
      <label class="row-field"><span>${esc(uiText('Chế độ kết nối Antigravity'))}</span>
        <select class="input select" id="plAcpMode">
          <option value="acp_stdio" ${curMode === 'acp_stdio' || curMode === 'auto' ? 'selected' : ''}>${esc(uiText('ACP Stdio (agy acp) — Khuyên dùng'))}</option>
          <option value="cli" ${curMode === 'cli' ? 'selected' : ''}>${esc(uiText('CLI Print Mode (agy -p)'))}</option>
          <option value="endpoint" ${curMode === 'endpoint' ? 'selected' : ''}>${esc(uiText('ACP HTTP Endpoint URL'))}</option>
        </select>
      </label>
      <label class="row-field"><span>${esc(uiText('Model Antigravity'))}</span>${acpModelField}</label>
      <label class="row-field"><span>Lệnh hoặc đường dẫn ACP CLI (để trống = tự tìm agy)</span>
        <input class="input mono" id="plAcpCmd" value="${esc(cfg.acp_command || '')}" placeholder="${esc(cfg.detected_command || 'vd: agy')}"></label>
      <label class="row-field"><span>ACP Endpoint URL (chỉ khi chọn HTTP Endpoint)</span>
        <input class="input mono" id="plAcpUrl" value="${esc(cfg.acp_endpoint || '')}" placeholder="vd: http://127.0.0.1:4318"></label>
      <label class="row-field"><span>ACP Token ${cfg.has_token ? `(${esc(cfg.masked_token)})` : '(tuỳ chọn)'}</span>
        <input class="input mono" id="plAcpToken" type="password" autocomplete="off" placeholder="${esc(cfg.has_token ? 'Để trống nếu giữ token cũ' : 'Bearer token nếu có')}"></label>
      <label class="row-field switch-row"><span>Ưu tiên ACP Endpoint</span><input type="checkbox" class="switch" id="plAcpEnabled" ${cfg.acp_enabled ? 'checked' : ''}></label>
      ${_renderMcpConnectBlock(p, cfg)}
      <label class="row-field switch-row"><span>Bật plugin này</span><input type="checkbox" class="switch" id="plEnabled" ${p.enabled ? 'checked' : ''}></label>`;
  } else {
    fieldsHtml += `
      <div class="codex-status-list">
        <div><span>Phiên bản</span><b>${esc(cfg.version || '1.0.0')}</b></div>
        <div><span>Thư mục</span><b class="mono" style="font-size:11px">${esc(cfg.path || '')}</b></div>
      </div>
      <label class="row-field switch-row"><span>Bật plugin này</span><input type="checkbox" class="switch" id="plEnabled" ${p.enabled ? 'checked' : ''}></label>`;
  }

  fieldsHtml += `<div id="plTestResult" class="ai-test-result" hidden></div>`;

  const foot = [{ label: uiText('Đóng'), cls: 'ghost' }];
  if (p.external) {
    foot.push({ label: uiText('Gỡ plugin'), cls: 'ghost danger', onClick: async () => {
      if (!await confirmDialog(uiTemplate`Gỡ gói plugin "${p.name}" khỏi máy?`, { danger: true, ok: uiText('Gỡ') })) return false;
      const res = await api('DELETE', `/api/plugins/${encodeURIComponent(p.id)}`);
      S.pluginsData = res; S.plugins = res.plugins || []; S.scriptEngines = res.script_engines || [];
      renderPlugins(); toast(uiText('Đã gỡ plugin'), 'success');
    } });
  } else if (p.configured) {
    foot.push({ label: uiText('Xoá cấu hình'), cls: 'ghost danger', onClick: async () => {
      if (!await confirmDialog(uiTemplate`Xoá cấu hình / khoá đã lưu của ${p.name}?`, { danger: true, ok: uiText('Xoá') })) return false;
      const res = await api('POST', `/api/plugins/${encodeURIComponent(p.id)}/reset`, {});
      S.pluginsData = res; S.plugins = res.plugins || []; S.scriptEngines = res.script_engines || [];
      renderPlugins(); toast(uiText('Đã xoá cấu hình'), 'success');
    } });
  }
  if (!p.external || p.kind === 'openai_compat') {
    foot.push({ label: uiText('Kiểm tra'), cls: 'ghost', onClick: async (bg) => {
      const box = $('#plTestResult', bg);
      if (box) { box.hidden = false; box.className = 'ai-test-result'; box.textContent = uiText('Đang kiểm tra kết nối…'); }
      try {
        const r = await api('POST', `/api/plugins/${encodeURIComponent(p.id)}/test`, {});
        if (r.plugins) {
          S.pluginsData = r; S.plugins = r.plugins || []; S.scriptEngines = r.script_engines || [];
          renderPlugins();
        }
        const det = r.details || {};
        const lines = [r.message || uiText('Kết nối thành công')];
        if (det.executable) lines.push(`Binary: ${det.executable}`);
        if (det.config_file) lines.push(`Config: ${det.config_file}`);
        if (Array.isArray(det.models) && det.models.length) {
          lines.push(`Models (${det.models.length}): ${det.models.map((m) => m.label || m.id).slice(0, 6).join(', ')}${det.models.length > 6 ? '…' : ''}`);
        }
        if (box) { box.hidden = false; box.className = 'ai-test-result ok'; box.innerHTML = lines.map((l) => `<div>${esc(l)}</div>`).join(''); }
        toast(r.message || uiText('Kết nối thành công'), 'success', 3500);
      } catch (err) {
        if (box) { box.hidden = false; box.className = 'ai-test-result err'; box.textContent = err.message || uiText('Kiểm tra thất bại'); }
        toast(err.message || uiText('Kiểm tra thất bại'), 'error', 4000);
      }
      return false;
    } });
  }
  foot.push({ label: uiText('Lưu'), cls: 'primary', onClick: async (bg) => {
    const payload = { enabled: !!$('#plEnabled', bg)?.checked };
    if (p.kind === 'api' || p.kind === 'openai_compat') {
      const k = $('#plKey', bg)?.value.trim();
      if (k) payload.key = k;
      payload.model = $('#plModel', bg)?.value || '';
      payload.url = $('#plUrl', bg)?.value.trim() || '';
    } else if (p.kind === 'cli_api') {
      payload.mode = $('#plMode', bg)?.value || 'auto';
      payload.cli_path = $('#plCliPath', bg)?.value.trim() || '';
      payload.cli_model = $('#plCliModel', bg)?.value.trim() || '';
      const k = $('#plKey', bg)?.value.trim();
      if (k) payload.key = k;
      if ($('#plModel', bg)) payload.model = $('#plModel', bg).value || '';
      payload.url = $('#plUrl', bg)?.value.trim() || '';
    } else if (p.kind === 'cli' || p.kind === 'cli_mcp') {
      payload.cli_path = $('#plCliPath', bg)?.value.trim() || '';
      payload.cli_model = $('#plCliModel', bg)?.value.trim() || '';
    } else if (p.kind === 'acp') {
      payload.acp_mode = $('#plAcpMode', bg)?.value || 'acp_stdio';
      payload.acp_model = $('#plAcpModel', bg)?.value.trim() || '';
      payload.acp_command = $('#plAcpCmd', bg)?.value.trim() || '';
      payload.acp_endpoint = $('#plAcpUrl', bg)?.value.trim() || '';
      const tok = $('#plAcpToken', bg)?.value.trim();
      if (tok) payload.acp_token = tok;
      payload.acp_enabled = !!$('#plAcpEnabled', bg)?.checked;
    }
    const res = await api('POST', `/api/plugins/${encodeURIComponent(p.id)}/config`, payload);
    S.pluginsData = res; S.plugins = res.plugins || []; S.scriptEngines = res.script_engines || [];
    renderPlugins();
    toast(uiTemplate`Đã lưu cấu hình ${p.name}`, 'success', 2500);
  } });

  openModal({
    title: `${p.configured ? uiText('Quản lý') : uiText('Thiết lập')} ${p.name}`,
    icon: 'code',
    body: `<div class="ai-plugin-modal">${fieldsHtml}</div>`,
    foot,
    onOpen: (bg, close) => {
      const btnMcp = $('#btnPlOpenMcp', bg);
      if (btnMcp) btnMcp.onclick = () => {
        close();
        showPage('settings');
        selectSettingsTab('integrations');
        setTimeout(() => $('#mcpCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
      };
      const btnConnectMcp = $('#btnPlConnectMcp', bg);
      if (btnConnectMcp) btnConnectMcp.onclick = async () => {
        btnConnectMcp.disabled = true;
        const box = $('#plTestResult', bg);
        try {
          const res = await api('POST', `/api/plugins/${encodeURIComponent(p.id)}/connect-mcp`, {});
          S.pluginsData = res; S.plugins = res.plugins || []; S.scriptEngines = res.script_engines || [];
          renderPlugins();
          const msg = res.message || uiText('Đã kết nối MCP thành công');
          if (box) {
            box.hidden = false;
            box.className = 'ai-test-result ok';
            const extra = res.backup_path ? `<div>${esc(uiText('Bản sao lưu:'))} <span class="mono">${esc(res.backup_path)}</span></div>` : '';
            box.innerHTML = `<div>${esc(msg)}</div>${extra}`;
          }
          toast(msg, 'success', 4500);
          btnConnectMcp.textContent = uiText('Cập nhật lại kết nối MCP');
        } catch (err) {
          if (box) { box.hidden = false; box.className = 'ai-test-result err'; box.textContent = err.message || uiText('Kết nối MCP thất bại'); }
          toast(err.message || uiText('Kết nối MCP thất bại'), 'error', 4000);
        } finally {
          btnConnectMcp.disabled = false;
        }
      };
    },
  });
}

async function installPluginZip(file) {
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/plugins/install', { method: 'POST', headers: { 'X-Muse-Request': '1' }, body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || uiText('Cài plugin thất bại'));
  const d = data.data || {};
  S.pluginsData = d; S.plugins = d.plugins || []; S.scriptEngines = d.script_engines || [];
  renderPlugins();
  toast(uiTemplate`Đã cài plugin "${d.installed}"`, 'success', 3000);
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

/* ==================================================================== STUDIO */
function getAudioMode() {
  return S.audioMode || store.get('audioMode', 'single') || 'single';
}
function getAudioPauseMs() {
  return Number(S.audioPauseMs ?? store.get('audioPauseMs', 400)) || 400;
}
function setAudioMode(amode) {
  S.audioMode = amode === 'podcast' ? 'podcast' : 'single';
  store.set('audioMode', S.audioMode);
  $$('#audioModeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.amode === S.audioMode));
  const isPod = S.audioMode === 'podcast';
  if ($('#audioSplitWrap')) $('#audioSplitWrap').style.display = isPod ? 'none' : '';
  if ($('#audioPauseRow')) $('#audioPauseRow').style.display = isPod ? '' : 'none';
  if ($('#audioModeHint')) $('#audioModeHint').textContent = isPod ? uiText('Ghép hội thoại 2 người → 1 file .mp3') : uiText('Xuất thẳng 1 file .mp3');
  if (S.mode === 'audio') {
    if ($('#voice2Field')) $('#voice2Field').style.display = isPod ? '' : 'none';
    if ($('#voiceFieldLabel')) $('#voiceFieldLabel').textContent = isPod ? uiText('Giọng Người 1 (A / Host)') : uiText('Giọng đọc Muse');
    if ($('#voiceFieldHint')) $('#voiceFieldHint').textContent = isPod ? uiText('bắt buộc cho Podcast 2 giọng') : uiText('bắt buộc · tạo file .mp3 bằng giọng Muse');
    const ta = $('#promptInput');
    if (ta) ta.placeholder = isPod
      ? uiText('Nhập kịch bản 2 người nói, mỗi lượt 1 dòng:\nA: Xin chào mọi người đến với podcast hôm nay!\nB: Chào bạn, chủ đề hôm nay rất thú vị.\n(Không ghi nhãn sẽ tự xen kẽ Người 1 ↔ Người 2)')
      : uiText('Nhập nội dung cần đọc thành file .mp3 (hỗ trợ nhiều đoạn hoặc dán từ .txt).');
    updateAudioPromptSummary();
  }
}
function updateAudioPromptSummary() {
  if (S.mode !== 'audio') return;
  const raw = ($('#promptInput')?.value || '').trim();
  const lines = raw ? raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : [];
  const isPod = getAudioMode() === 'podcast';
  const splitLines = !isPod && Boolean($('#audioSplitLines')?.checked);
  const cntEl = $('#promptCount');
  const hintEl = $('#promptHint');
  const createEl = $('#createCount');
  if (isPod) {
    let c1 = 0, c2 = 0, alt = 1;
    const custom = new Map();
    const s1 = new Set(['a', '1', 'host', 'mc', 's1', 'speaker 1', 'speaker1', 'người 1', 'nguoi 1', 'person 1', 'p1']);
    const s2 = new Set(['b', '2', 'guest', 'khách', 'khach', 's2', 'speaker 2', 'speaker2', 'người 2', 'nguoi 2', 'person 2', 'p2']);
    for (const ln of lines) {
      const m = /^\s*([^\n:：]{1,28})\s*[:：]\s*(.+)$/.exec(ln);
      let sp = null;
      if (m) {
        const k = m[1].trim().toLowerCase();
        if (s1.has(k)) sp = 1;
        else if (s2.has(k)) sp = 2;
        else if (m[1].trim().split(/\s+/).length <= 3 && !/[.!?]/.test(m[1])) {
          if (!custom.has(k) && custom.size < 2) custom.set(k, custom.size + 1);
          if (custom.has(k)) sp = custom.get(k);
        }
      }
      if (!sp) sp = alt;
      alt = sp === 1 ? 2 : 1;
      if (sp === 1) c1++; else c2++;
    }
    if (cntEl) cntEl.textContent = String(lines.length);
    if (hintEl) hintEl.textContent = lines.length
      ? uiTemplate`${lines.length} lượt nói (Người 1: ${c1} · Người 2: ${c2}) → 1 file .mp3`
      : uiText('Hỗ trợ A:/B:, Host:/Guest:, Nam:/Lan: hoặc không nhãn (tự xen kẽ)');
    if (createEl) createEl.textContent = lines.length ? '(1 MP3)' : '';
  } else if (splitLines) {
    if (cntEl) cntEl.textContent = String(lines.length);
    if (hintEl) hintEl.textContent = uiText('Mỗi dòng = 1 file .mp3 riêng · dòng trống tự bỏ qua');
    if (createEl) createEl.textContent = lines.length ? `(${lines.length} MP3)` : '';
  } else {
    if (cntEl) cntEl.textContent = raw ? '1' : '0';
    if (hintEl) hintEl.textContent = raw
      ? uiTemplate`${raw.length.toLocaleString(MuseI18n.locale)} ký tự → 1 file .mp3`
      : uiText('Toàn bộ nội dung sẽ đọc liên mạch thành 1 file .mp3');
    if (createEl) createEl.textContent = raw ? '(1 MP3)' : '';
  }
}

function setMode(mode) {
  S.mode = mode;
  document.body.dataset.mode = mode;
  $$('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  const i2v = mode === 'image-to-video';
  const aud = mode === 'audio';
  $('#countField').style.display = mode === 'image' ? '' : 'none';
  $('#promptField').style.display = i2v ? 'none' : '';
  $('#refField').style.display = (i2v || aud) ? 'none' : '';
  $('#i2vPanel').hidden = !i2v;
  if ($('#ratioField')) $('#ratioField').style.display = aud ? 'none' : '';
  if ($('#styleField')) $('#styleField').style.display = aud ? 'none' : '';
  if ($('#styleStripField')) $('#styleStripField').style.display = aud ? 'none' : '';
  if ($('#audioModeField')) $('#audioModeField').style.display = aud ? '' : 'none';
  const music = $('#musicField');           // 1.13.10: nhạc của bạn chỉ trộn vào video
  if (music) music.style.display = (mode === 'image' || aud) ? 'none' : '';
  const voice = $('#voiceField');           // kho giọng Muse cho video & MP3
  if (voice) voice.style.display = mode === 'image' ? 'none' : '';
  if ($('#voice2Field')) $('#voice2Field').style.display = (aud && getAudioMode() === 'podcast') ? '' : 'none';
  const styleRef = $('#taskStyleRefWrap');  // 1.13.24: ảnh mẫu phong cách chỉ đính kèm khi tạo ảnh
  if (styleRef) styleRef.style.display = mode === 'image' ? '' : 'none';
  if (aud) {
    if ($('#promptLabel')) $('#promptLabel').textContent = uiText('Nội dung đọc (MP3)');
    setAudioMode(getAudioMode());
  } else {
    if ($('#promptLabel')) $('#promptLabel').textContent = 'Prompt';
    if ($('#promptHint')) $('#promptHint').textContent = uiText('Mỗi dòng = 1 prompt · dòng trống tự bỏ qua');
    if ($('#promptInput')) $('#promptInput').placeholder = uiText('Mỗi dòng là 1 prompt — dán 50 dòng = 50 prompt.');
    if ($('#voiceFieldLabel')) $('#voiceFieldLabel').textContent = uiText('Giọng đọc');
    if ($('#voiceFieldHint')) $('#voiceFieldHint').textContent = uiText('kho giọng Muse · gắn ID vào prompt video');
  }
  store.set('mode', mode);
  updateComposer();
  if (aud) updateAudioPromptSummary();
  renderLicense();
}

function renderRatios() {
  const dims = { '16:9': [20, 11], '9:16': [11, 19], '1:1': [15, 15], '4:3': [18, 13], '3:4': [13, 17] };
  $('#ratioChips').innerHTML = S.ratios.map((r) => {
    const [w, h] = dims[r] || [16, 12];
    return `<button data-ratio="${r}" class="${r === S.ratio ? 'on' : ''}"><span class="ratio-ico" style="width:${w * .7}px;height:${h * .7}px"></span>${r}</button>`;
  }).join('');
  renderCodexRatios();
}

/* 1.9.6 — mỗi dòng là 1 prompt (bỏ ô "Ký tự ngăn cách": khách dán 50 prompt nhưng ô đó bị trình duyệt tự điền chữ
 * khác → cả khối thành 1 prompt). Dòng kiểu "1. **PROMPT 01** — Video 30s…" (danh sách chatbot trả về) → bỏ số thứ tự
 * và nhãn PROMPT trước khi gửi Muse. */
const PROMPT_LABEL_RE = /^\s*(?:\d{1,4}\s*[.)]\s+)?(?:\*\*|__)?\s*(?:prompt|promt)\s*(?:#|số\s*)?\d{1,4}\s*(?:\*\*|__)?\s*(?:[—–:|-]\s*)?/i;
const LIST_NUMBER_RE = /^\s*\d{1,4}\s*[.)]\s+(?=\S)/;
function cleanPrompt(raw) {
  const t = String(raw || '').trim();
  const label = PROMPT_LABEL_RE.exec(t);
  if (label && label[0].length < t.length) return t.slice(label[0].length).trim();
  return t.replace(LIST_NUMBER_RE, '').trim();
}
function parsePrompts() {
  return $('#promptInput').value.split(/\r?\n/).map(cleanPrompt).filter(Boolean);
}

// File extensions/MIME from downloads are hints only. The server verifies and
// normalizes the full image; sniff a small header here so renamed/no-extension
// downloads work without treating HTML pages or videos as reference images.
const IMAGE_FILE_ACCEPT = 'image/*,.jpg,.jpeg,.jpe,.jfif,.png,.webp,.avif,.gif,.bmp,.tif,.tiff,.ico';
function imageHeaderKind(bytes) {
  const starts = (...signature) => signature.every((value, index) => bytes[index] === value);
  const ascii = (offset, length) => String.fromCharCode(...bytes.slice(offset, offset + length));
  if (bytes.length >= 8 && starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'png';
  if (bytes.length >= 3 && starts(255, 216, 255)) return 'jpeg';
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'gif';
  if (bytes.length >= 14 && starts(66, 77)) return 'bmp';
  if (bytes.length >= 8 && (starts(73, 73, 42, 0) || starts(77, 77, 0, 42)
      || starts(73, 73, 43, 0) || starts(77, 77, 0, 43))) return 'tiff';
  if (bytes.length >= 6 && starts(0, 0, 1, 0) && (bytes[4] || bytes[5])) return 'ico';
  if (bytes.length >= 16 && ascii(4, 4) === 'ftyp') {
    // ISO-BMFF is shared with MP4/HEIC: only AVIF's primary/compatible brands count.
    const boxSize = bytes[0] * 16777216 + bytes[1] * 65536 + bytes[2] * 256 + bytes[3];
    if (boxSize < 16) return '';
    if (['avif', 'avis'].includes(ascii(8, 4))) return 'avif';
    for (let offset = 16; offset + 4 <= Math.min(bytes.length, boxSize); offset += 4) {
      if (['avif', 'avis'].includes(ascii(offset, 4))) return 'avif';
    }
  }
  return '';
}
async function isImageFile(file) {
  try {
    if (!file || typeof file.slice !== 'function') return false;
    return !!imageHeaderKind(new Uint8Array(await file.slice(0, 64).arrayBuffer()));
  } catch { return false; }
}
async function filterImageFiles(files) {
  const list = [...files], accepted = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const index = next++;
      accepted[index] = await isImageFile(list[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, worker));
  return list.filter((_, index) => accepted[index]);
}
function releaseImagePreview(ref) {
  if (ref.local) { URL.revokeObjectURL(ref.local); delete ref.local; }
}

/* Match a prompt's reference names against uploaded files.  We keep the
 * original prompt unchanged (Muse still receives the user's wording), and
 * only use this index to choose the attachments for that prompt.  Matching
 * uses NFKC, case folding and whitespace folding; "_" and "-" count as spaces
 * (file Honey_Badger.png = "honey badger" in the prompt, 1.6.1).  Accents and
 * other punctuation stay significant so similarly named files cannot be mixed up. */
function refTokens(value) {
  return String(value || '').normalize('NFKC').toLowerCase().replace(/\\/g, '/').replace(/[_\-\s]+/g, ' ').trim();
}

function refStem(name) {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  return base.replace(/\.[^.]*$/, '');
}

// 1.10.3: chỉ mục tên ảnh dựng 1 lần cho mỗi bộ ảnh, kết quả ghép từng prompt được nhớ lại. Trước đây mỗi phím gõ
// dựng lại chỉ mục cho TỪNG prompt rồi quét lại toàn bộ (300 prompt × 300 ảnh ≈ 0,8 giây treo mỗi lần gõ).
let refAliasCache = { key: null, aliases: null, order: null, results: new Map() };
function refAliasIndex(refs) {
  const key = refs.map((r) => `${r.file}\u0001${r.name || ''}\u0001${r.relativePath || ''}`).join('\u0002');
  if (refAliasCache.key === key) return refAliasCache;
  const aliases = new Map();                       // alias → chỉ số ảnh trong refs (không giữ object cũ)
  refs.forEach((ref, index) => {
    const base = String(ref.name || ref.file || '').split(/[\\/]/).pop() || '';
    const relative = String(ref.relativePath || '').replace(/\\/g, '/');
    const variants = [base, refStem(base), relative, relative.split('/').slice(1).join('/')];
    for (const value of variants) {
      const alias = refTokens(value);
      if (!alias) continue;
      const candidates = aliases.get(alias) || [];
      if (!candidates.some((other) => refs[other].file === ref.file)) candidates.push(index);
      aliases.set(alias, candidates);
    }
  });
  // Longer aliases claim their text first: hero face does not also select
  // hero, and folder/a.png disambiguates duplicate a.png basenames.
  const order = [...aliases.keys()].filter((alias) => alias.length >= 2 && !/^\d+$/.test(alias))
    .sort((a, b) => b.length - a.length);
  refAliasCache = { key, aliases, order, files: refs.map((ref) => ref.file), results: new Map() };
  return refAliasCache;
}

function namedRefsForPrompt(prompt, refs) {
  const index = refAliasIndex(refs);
  const raw = String(prompt || '');
  let found = index.results.get(raw);
  if (!found) {
    found = matchNamedRefs(raw, index);
    if (index.results.size > 5000) index.results.clear();
    index.results.set(raw, found);
  }
  return { refs: found.refs.map((i) => refs[i]), missing: [...found.missing], ambiguous: [...found.ambiguous] };
}

function matchNamedRefs(prompt, { aliases, order, files }) {
  // Parse explicit markers before folding underscores/hyphens to spaces, so
  // @no_extension and @hero-face.png remain one filename. Alias lookup still
  // uses the same strict normalized names as ordinary prompt matching.
  const markerText = prompt.normalize('NFKC').toLowerCase().replace(/\\/g, '/');
  const text = refTokens(markerText);
  const missing = new Set(), ambiguous = new Set(), selected = new Map(), occupied = [];
  const overlap = (start, end) => occupied.some(([left, right]) => start < right && end > left);
  const choose = (alias, start, end) => {
    alias = refTokens(alias);
    const candidates = aliases.get(alias) || [];
    if (!candidates.length) missing.add(alias);
    else if (candidates.length > 1) ambiguous.add(alias);
    else if (!selected.has(files[candidates[0]])) selected.set(files[candidates[0]], { index: candidates[0], at: start });
    occupied.push([start, end]);
  };
  // Markers make a missing/short filename explicit. The original prompt is
  // preserved; matching never rewrites the user's directions.
  const marker = /@"([^"\r\n]+)"|@([^\s,;:!?()[\]{}]+)|\[([^\]\r\n]+)\]/g;
  let markerCursor = 0;
  for (const match of markerText.matchAll(marker)) {
    const alias = (match[1] || match[2] || match[3] || '').trim().replace(/[.,]+$/, '');
    const token = refTokens(match[0]);
    const start = text.indexOf(token, markerCursor);
    choose(alias, start, start + token.length);
    markerCursor = start + token.length;
  }
  const word = (character) => /[\p{L}\p{N}\p{M}_\-/]/u.test(character);
  for (const alias of order) {
    let start = 0;
    while ((start = text.indexOf(alias, start)) >= 0) {
      const end = start + alias.length;
      const before = text[start - 1] || '', after = text[end] || '';
      const isStemInsideFilename = after === '.' && /^[.][\p{L}\p{N}]/u.test(text.slice(end));
      if (!overlap(start, end) && !word(before) && !word(after) && !isStemInsideFilename) choose(alias, start, end);
      start = end;
    }
  }
  // Also report a filename with an extension that was typed without a marker
  // but did not resolve; do not silently create a video without that image.
  const filename = /[\p{L}\p{N}_./-]+\.(?:png|jpe?g|jpe|jfif|webp|avif|gif|bmp|tiff?|ico)(?![\p{L}\p{N}_-])/gu;
  for (const match of text.matchAll(filename)) {
    if (!overlap(match.index, match.index + match[0].length)) missing.add(match[0]);
  }
  return { refs: [...selected.values()].sort((a, b) => a.at - b.at).map((item) => item.index),
    missing: [...missing], ambiguous: [...ambiguous] };
}

function readyRefs() {
  return S.refs.filter((ref) => ref.file).map(({ file, name, relativePath }) => ({ file, name, relativePath }));
}

function namedItems(prompts, refs) {
  return prompts.map((prompt) => namedRefsForPrompt(prompt, refs));
}

function buildItems() {
  const prompts = parsePrompts();
  const refs = readyRefs();
  if (S.pair === 'named') {
    return namedItems(prompts, refs).map(({ refs: matched }, i) => ({ prompt: prompts[i], refs: matched }));
  }
  if (!refs.length) return prompts.map((p) => ({ prompt: p, refs: [] }));
  if (S.pair === 'shared') {
    if (!prompts.length) return [{ prompt: '', refs }];
    return prompts.map((p) => ({ prompt: p, refs }));
  }
  if (prompts.length <= 1) return refs.map((r) => ({ prompt: prompts[0] || '', refs: [r] }));
  return prompts.map((p, i) => ({ prompt: p, refs: refs[i] ? [refs[i]] : [] }));
}

function updateComposer() {
  if (S.mode === 'audio') {
    updateAudioPromptSummary();
    return;
  }
  if (S.mode === 'image-to-video') {
    const count = S.i2v.pairs.length || Math.min(S.i2v.files.length, String(S.i2v.promptText || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).length);
    $('#promptCount').textContent = String(String(S.i2v.promptText || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).length);
    $('#refCount').textContent = S.i2v.files.length;
    $('#i2vPairCount').textContent = uiTemplate`${count} cặp`;
    $('#createCount').textContent = count ? `(${count})` : '';
    $('#pairHint').textContent = '';
    return;
  }
  const prompts = parsePrompts();
  const nRefs = S.refs.length;
  $('#promptCount').textContent = prompts.length;
  const pc = $('#promptChars');
  if (pc) pc.textContent = uiTemplate`${($('#promptInput').value || '').length} ký tự`;
  $('#refCount').textContent = nRefs;
  $('#dropzone').classList.toggle('has', nRefs > 0);
  const rpw = $('#refPairWrap');
  if (rpw) rpw.hidden = nRefs === 0;
  const items = buildItems();
  $('#createCount').textContent = items.length ? `(${items.length})` : '';
  let hint = '';
  if (nRefs) {
    if (S.pair === 'named') {
      const matched = namedItems(prompts, readyRefs());
      const missing = matched.reduce((sum, item) => sum + item.missing.length, 0);
      const empty = matched.filter((item) => !item.refs.length).length;
      const ambiguous = matched.reduce((sum, item) => sum + item.ambiguous.length, 0);
      // ảnh không prompt nào gọi tên → thường do tên file khác chữ trong prompt (vd "lung_mat.png" ↔ "lửng mật")
      const used = new Set(matched.flatMap((item) => item.refs.map((ref) => ref.file)));
      const unused = prompts.length ? readyRefs().filter((ref) => !used.has(ref.file)) : [];
      hint = prompts.length
        ? uiTemplate`${matched.filter((item) => item.refs.length).length}/${prompts.length} prompt đã ghép ảnh theo tên`
        : uiText('Mỗi prompt sẽ tự chọn ảnh theo tên file');
      if (ambiguous) hint += uiTemplate` · trùng tên ${ambiguous} mục`;
      else if (missing) hint += uiTemplate` · thiếu ${missing} tên được đánh dấu`;
      else if (empty) hint += uiTemplate` · ${empty} prompt chưa khớp ảnh`;
      if (unused.length) hint += uiTemplate` · ${unused.length} ảnh không prompt nào gọi tên`;
      const preview = $('#namedPreview');
      if (preview) {
        preview.style.display = prompts.length ? '' : 'none';
        const warn = unused.length ? uiTemplate`<div class="named-preview-row warn"><b>!</b><span>Ảnh không prompt nào gọi tên (sẽ KHÔNG được gửi): ${esc(unused.map((ref) => ref.name || ref.file).join(', '))}. Viết đúng tên file (không cần đuôi .png) vào prompt, hoặc đổi tên file cho giống chữ trong prompt.</span></div>` : '';
        preview.innerHTML = warn + matched.map((item, i) => {
          const names = item.refs.map((ref) => ref.name || ref.file).join(', ');
          const issue = item.ambiguous.length ? uiTemplate`Trùng tên: ${item.ambiguous.join(', ')}`
            : item.missing.length ? uiTemplate`Thiếu: ${item.missing.join(', ')}`
              : (!item.refs.length ? uiText('Không gọi ảnh tham chiếu') : '');
          return `<div class="named-preview-row"><b>P${i + 1}</b><span title="${esc(prompts[i])}">${esc(names || issue)}</span>${issue && names ? `<em>${esc(issue)}</em>` : ''}</div>`;
        }).join('');
      }
    } else if (S.pair !== 'named') {
      const preview = $('#namedPreview');
      if (preview) { preview.style.display = 'none'; preview.innerHTML = ''; }
    }
    if (S.pair === 'shared') hint = uiTemplate`Mỗi prompt dùng chung ${nRefs} ảnh → ${items.length} tác vụ`;
    else if (S.pair === 'pair') {
      if (prompts.length <= 1) hint = uiTemplate`${nRefs} ảnh × ${prompts.length ? uiText('1 prompt chung') : uiText('không prompt')} → ${items.length} tác vụ`;
      else hint = uiTemplate`Ảnh i ↔ prompt i (${Math.min(nRefs, prompts.length)} cặp${prompts.length > nRefs ? uiTemplate`, ${prompts.length - nRefs} prompt không ảnh` : ''}${nRefs > prompts.length ? uiTemplate`, thừa ${nRefs - prompts.length} ảnh` : ''})`;
    }
  } else {
    hint = S.mode === 'video' ? uiText('Không có ảnh: tạo video từ chữ. Thêm ảnh để tạo video từ ảnh.') : uiText('Không bắt buộc. Thêm ảnh để giữ nhân vật / phong cách.');
    const preview = $('#namedPreview');
    if (preview) { preview.style.display = 'none'; preview.innerHTML = ''; }
  }
  $('#pairHint').textContent = hint;
  saveDraft();
}
function persistDraft() {
  store.set('draft', { text: $('#promptInput').value });
  store.set('ratio', S.ratio); store.set('count', S.count); store.set('pair', S.pair);
  store.set('refs', S.refs.filter((r) => r.file).map(({ file, name, url, relativePath }) => ({ file, name, url, relativePath })));
}
const saveDraft = debounce(persistDraft, 400);

function renderRefs() {
  $('#refGrid').innerHTML = S.refs.map((r, i) => uiTemplate`
    <div class="ref ${r.file ? '' : 'loading'}" title="${esc(r.name)}">
      ${r.url || (r.file && r.local) ? `<img src="${esc(r.url || r.local)}" alt="" loading="lazy">` : ic('image')}
      <b>${i + 1}</b>
      <button data-rm="${i}" title="Bỏ ảnh">${ic('x')}</button>
    </div>`).join('');
  updateComposer();
}

async function addRefFiles(files) {
  files = await filterImageFiles(files);
  if (!files.length) return toast(uiText('Không có file ảnh hợp lệ'), 'warn');
  files.sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, undefined, { numeric: true }));
  const key = (value) => refTokens(value || '');
  // Preview the normalized server file, including TIFF/AVIF downloads the UI browser may not decode.
  const entries = files.map((f) => ({ name: f.name, relativePath: f.webkitRelativePath || f.name, file: null, _f: f }));
  // Selecting the same folder/file again replaces its previous upload.  A
  // relative path keeps two same-named files in different subfolders apart.
  const incoming = new Set(entries.map((entry) => key(entry.relativePath)));
  S.refs = S.refs.filter((ref) => {
    const keep = !incoming.has(key(ref.relativePath || ref.name));
    if (!keep) releaseImagePreview(ref);
    return keep;
  });
  S.refs.push(...entries);
  renderRefs();
  let idx = 0;
  const worker = async () => {
    while (idx < entries.length) {
      const e = entries[idx++];
      try {
        const res = await api('POST', '/api/refs?name=' + encodeURIComponent(e.name), undefined, e._f);
        e.file = res.file; e.url = res.url; releaseImagePreview(e);
      } catch (err) {
        toast(`${e.name}: ${err.message}`, 'error');
        S.refs = S.refs.filter((x) => x !== e); releaseImagePreview(e);
      }
      delete e._f;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  renderRefs();
  const added = entries.filter((entry) => entry.file).length;
  if (added === entries.length) toast(uiTemplate`Đã thêm ${added} ảnh tham chiếu`, 'success', 1800);
  else toast(uiTemplate`Đã tải ${added}/${entries.length} ảnh`, added ? 'warn' : 'error', 3000);
}

async function readDropEntries(dt) {
  const out = [];
  const walk = (entry) => new Promise((resolve) => {
    if (entry.isFile) entry.file((f) => { out.push(f); resolve(); }, () => resolve());
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      const all = [];
      const read = () => reader.readEntries(async (ents) => {
        if (!ents.length) { for (const e of all) await walk(e); resolve(); }
        else { all.push(...ents); read(); }
      }, () => resolve());
      read();
    } else resolve();
  });
  const items = [...(dt.items || [])].map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
  if (items.length) { for (const e of items) await walk(e); return out; }
  return [...dt.files];
}

async function createTasks(run) {
  if (S.mode === 'image-to-video') return createImageToVideo(run);
  if (run && !canGenerate(S.mode)) { openLicense(); return; }
  if (S.mode === 'audio') {
    const raw = ($('#promptInput').value || '').trim();
    if (!raw) return toast(uiText('Hãy nhập nội dung cần đọc thành MP3'), 'warn');
    const v1 = studioVoiceValue();
    if (!v1.voice) {
      toast(uiText('Hãy chọn giọng đọc Muse trước khi tạo MP3'), 'warn');
      openStudioVoicePicker(1);
      return;
    }
    const amode = getAudioMode();
    const v2 = studioVoice2Value();
    if (amode === 'podcast' && !v2.voice2) {
      toast(uiText('Hãy chọn giọng Người 2 cho chế độ Podcast'), 'warn');
      openStudioVoicePicker(2);
      return;
    }
    const splitLines = amode === 'single' && Boolean($('#audioSplitLines')?.checked);
    const items = splitLines
      ? raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((p) => ({ prompt: p, refs: [] }))
      : [{ prompt: raw, refs: [] }];
    if (!items.length) return toast(uiText('Hãy nhập nội dung cần đọc thành MP3'), 'warn');
    if (run && !S.accounts.some((a) => a.enabled)) {
      toast(uiText('Chưa có tài khoản nào được bật — vào trang Tài khoản để thêm & đăng nhập'), 'warn', 5000);
    }
    try {
      const created = await api('POST', '/api/tasks/bulk', {
        project_id: S.project, type: 'audio', ratio: S.ratio, count: 1, items, run,
        ...v1,
        ...(amode === 'podcast' ? v2 : {}),
        audio_mode: amode,
        pause_ms: getAudioPauseMs(),
      });
      toast(uiTemplate`Đã ${run ? uiText('tạo & chạy') : uiText('thêm')} ${created.length} tác vụ MP3`, 'success');
      $('#promptInput').value = '';
      updateAudioPromptSummary();
      await loadTasks();
    } catch (e) { toast(e.message, 'error'); }
    return;
  }
  const items = buildItems();
  if (!items.length) return toast(uiText('Hãy nhập prompt hoặc thêm ảnh tham chiếu'), 'warn');
  if (S.refs.some((r) => !r.file)) return toast(uiText('Ảnh tham chiếu đang tải lên, đợi chút…'), 'warn');
  if (S.pair === 'named') {
    const refs = S.refs.filter((r) => r.file).map((r) => ({ file: r.file, name: r.name }));
    const matched = namedItems(parsePrompts(), refs);
    const missing = [...new Set(matched.flatMap((item) => item.missing))];
    const ambiguous = [...new Set(matched.flatMap((item) => item.ambiguous))];
    if (ambiguous.length) return toast(uiTemplate`Trùng tên ảnh tham chiếu: ${ambiguous.join(', ')}. Đổi tên để mỗi ảnh là duy nhất.`, 'error', 7000);
    const empty = matched.filter((item) => !item.refs.length).length;
    if (missing.length) return toast(uiTemplate`Chưa tìm thấy ảnh: ${missing.join(', ')}`, 'error', 7000);
    if (empty) toast(uiTemplate`${empty} prompt chưa khớp tên ảnh — sẽ chạy không kèm ảnh`, 'warn', 5000);
  }
  if (run && !S.accounts.some((a) => a.enabled)) {
    toast(uiText('Chưa có tài khoản nào được bật — vào trang Tài khoản để thêm & đăng nhập'), 'warn', 5000);
  }
  try {
    const created = await api('POST', '/api/tasks/bulk', {
      project_id: S.project, type: S.mode, ratio: S.ratio, count: S.count, items, run,
      ...(typeof stPickerValue === 'function' ? stPickerValue('taskStyle', S.mode === 'image') : {}),   // 1.13.24
      ...(S.mode !== 'image' ? studioVoiceValue() : {}),
    });
    toast(uiTemplate`Đã ${run ? uiText('tạo & chạy') : uiText('thêm')} ${created.length} tác vụ`, 'success');
    $('#promptInput').value = '';
    // Named mode keeps the selected folder as a reusable reference library;
    // pair/shared retain the original clear-after-submit behavior.
    if (S.pair !== 'named') { S.refs.forEach(releaseImagePreview); S.refs = []; renderRefs(); }
    await loadTasks();
  } catch (e) { toast(e.message, 'error'); }
}

function i2vNatural(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
}

function renderI2vFiles() {
  const files = S.i2v.files;
  const promptCount = String(S.i2v.promptText || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).length;
  $('#i2vFiles').innerHTML = files.length
    ? uiTemplate`<b>${files.length} ảnh</b> · ${S.i2v.promptName ? `<b>${esc(S.i2v.promptName)}</b> · ${promptCount} prompt` : uiText('chưa có file prompt')}`
    : uiText('<span class="muted">Chưa chọn dữ liệu</span>');
  const byRef = new Map((S.i2v.pairs || []).map((pair) => [String(pair.relativePath || pair.refs?.[0]?.name || ''), pair]));
  const rows = files.map((f, i) => {
    const pair = byRef.get(String(f.relativePath || f.name)) || S.i2v.pairs[i];
    return `<div class="i2v-row ${pair ? '' : 'unpaired'}"><b>${i + 1}</b><span title="${esc(f.relativePath || f.name)}">${esc(f.name)}</span><span>${pair ? esc(pair.prompt) : uiText('— chưa ghép —')}</span></div>`;
  });
  $('#i2vPreview').innerHTML = rows.join('');
  updateComposer();
}

async function setI2vFolder(files) {
  const generation = ++S.i2v.generation;
  S.i2v.files.forEach(releaseImagePreview);
  S.i2v.files = []; S.i2v.refs = []; S.i2v.pairs = [];
  $('#i2vStatus').textContent = uiText('Đang tải ảnh lên…');
  renderI2vFiles();
  const list = await filterImageFiles(files);
  if (generation !== S.i2v.generation) return;
  list.sort((a, b) => i2vNatural(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
  const entries = list.map((f) => ({ name: f.name, relativePath: f.webkitRelativePath || f.name, file: null, _f: f }));
  S.i2v.files = entries;
  S.i2v.refs = [];
  S.i2v.pairs = [];
  $('#i2vStatus').textContent = list.length ? uiText('Đang tải ảnh lên…') : '';
  renderI2vFiles();
  let index = 0;
  const worker = async () => {
    while (index < entries.length) {
      const entry = entries[index++];
      if (generation !== S.i2v.generation) return;
      try {
        const res = await api('POST', '/api/refs?name=' + encodeURIComponent(entry.name), undefined, entry._f);
        entry.file = res.file; entry.url = res.url; releaseImagePreview(entry);
      } catch (error) { toast(`${entry.name}: ${error.message}`, 'error'); }
      delete entry._f;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (generation !== S.i2v.generation) return;
  S.i2v.refs = S.i2v.files.filter((x) => x.file).map((x) => ({ file: x.file, name: x.name, relativePath: x.relativePath }));
  renderI2vFiles();
  $('#i2vStatus').textContent = S.i2v.refs.length === list.length ? uiText('Đã tải xong, hãy kiểm tra ghép cặp') : uiText('Có ảnh tải lỗi, hãy chọn lại thư mục');
  if (list.length) toast(uiTemplate`Đã tải ${S.i2v.refs.length}/${list.length} ảnh`, S.i2v.refs.length === list.length ? 'success' : S.i2v.refs.length ? 'warn' : 'error', 2200);
  else toast(uiText('Không có file ảnh hợp lệ'), 'warn');
}

async function i2vPreview() {
  if (S.i2v.busy) return null;
  if (!S.i2v.files.length || S.i2v.refs.length !== S.i2v.files.length || S.i2v.files.some((x) => !x.file) || !S.i2v.promptText.trim()) {
    const msg = uiText('Hãy chọn thư mục ảnh (tải đủ) và file prompt');
    const st = $('#i2vStatus'); if (st) st.textContent = msg;
    toast(msg, 'warn');
    return null;
  }
  const promptCount = S.i2v.promptText.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).length;
  if (S.i2v.refs.length !== promptCount) {
    const msg = uiTemplate`Số ảnh (${S.i2v.refs.length}) phải bằng số prompt (${promptCount})`;
    const st = $('#i2vStatus'); if (st) st.textContent = msg;
    toast(msg, 'error', 5000);
    return null;
  }
  const payload = { project_id: S.project, refs: S.i2v.refs.map((x) => ({ ...x })), text: S.i2v.promptText, separator: '', ratio: S.ratio };
  S.i2v.busy = true;
  try {
    const data = await api('POST', '/api/tasks/image-to-video/preview', payload);
    S.i2v.pairs = data.pairs || [];
    renderI2vFiles();
    $('#i2vStatus').textContent = uiTemplate`Đã ghép ${data.count} cặp theo thứ tự tên file`;
    toast(uiTemplate`Đã kiểm tra ${data.count} cặp ảnh · prompt`, 'success', 2200);
    return data;
  } catch (error) { $('#i2vStatus').textContent = error.message; toast(error.message, 'error', 5000); return null; }
  finally { S.i2v.busy = false; }
}

async function createImageToVideo(run) {
  if (S.i2v.creating) return;
  if (run && !canGenerate('video')) { openLicense(); return; }
  S.i2v.creating = true;
  const checked = await i2vPreview();
  if (!checked) { S.i2v.creating = false; return; }
  const payload = { project_id: S.project, refs: S.i2v.refs.map((x) => ({ ...x })), text: S.i2v.promptText, separator: '', ratio: S.ratio, run,
    ...(typeof stPickerValue === 'function' ? stPickerValue('taskStyle', false) : {}),
    ...studioVoiceValue() };   // 1.13.24 phong cách học + giọng Muse
  S.i2v.busy = true;
  try {
    const data = await api('POST', '/api/tasks/image-to-video', payload);
    const count = Array.isArray(data) ? data.length : (data.count || (data.tasks || []).length);
    toast(uiTemplate`Đã ${run ? uiText('tạo & chạy') : uiText('thêm')} ${count} video`, 'success');
    for (const old of S.i2v.files) if (old.local) URL.revokeObjectURL(old.local);
    S.i2v.pairs = []; S.i2v.files = []; S.i2v.refs = []; S.i2v.promptText = ''; S.i2v.promptName = '';
    renderI2vFiles(); await loadTasks();
  } catch (error) { toast(error.message, 'error'); }
  finally { S.i2v.busy = false; S.i2v.creating = false; }
}

/* ----------------------------------------------------------- projects */
function renderProjects() {
  if (!S.projects.find((p) => p.id === S.project)) S.project = (S.projects[0] || {}).id;
  $('#projectSelect').innerHTML = S.projects.map((p) => `<option value="${p.id}" ${p.id === S.project ? 'selected' : ''}>${esc(p.name)} (${p.task_count})</option>`).join('');
  $('#libProject').innerHTML = uiText('<option value="">Tất cả dự án</option>') + S.projects.map((p) => `<option value="${p.id}" ${String(p.id) === String(S.libProject) ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  renderCodexProjects();
  renderCodexRatios();
}

/* ----------------------------------------------------------- tasks */
// 1.10.3: phim / SRT / hàng chờ phát tasks_reload liên tục → gộp lại, mỗi ~0,4 giây tải + dựng danh sách tối đa 1 lần
const loadTasksSoon = debounce(() => { loadTasks().catch(() => {}); }, 400);
async function loadTasks() {
  if (!S.project) return;
  const project = S.project;
  const list = await api('GET', '/api/tasks?project_id=' + project);
  if (project !== S.project) return;                 // đã đổi dự án trong lúc chờ
  S.tasks = new Map(list.map((t) => [t.id, t]));
  for (const id of [...S.selected]) if (!S.tasks.has(id)) S.selected.delete(id);
  renderTasks();
}

const statusGroup = (st) => ({ draft: 'wait', queued: 'wait', running: 'running', done: 'done', error: 'error', stopped: 'error' }[st] || 'wait');
const STATUS_LABEL = { draft: uiText('Mới'), queued: uiText('Chờ chạy'), running: uiText('Đang chạy'), done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };

function taskMatches(t) {
  const q = S.search.toLowerCase();
  return (S.filter === 'all' || statusGroup(t.status) === S.filter)
    && (!q || (t.name || '').toLowerCase().includes(q) || (t.prompt || '').toLowerCase().includes(q)
      || String(t.outputs?.[0]?.path || '').split(/[\\/]/).pop().toLowerCase().includes(q));
}

function visibleTasks() {
  return [...S.tasks.values()].filter(taskMatches).sort((a, b) => b.stt - a.stt || b.id - a.id);
}

function accName(id) { const a = S.accounts.find((x) => x.id === id); return a ? a.name : (id ? uiText('TK #') + id : ''); }

function refFilePath(r) {
  const rf = typeof r === 'string' ? r : (r && r.file) || '';
  if (!rf) return '';
  if (rf.includes('/') || rf.includes('\\')) return rf;
  const dir = S.refsDir || '';
  if (!dir || /[\\/]$/.test(dir)) return dir + rf;
  return dir + (dir.includes('\\') ? '\\' : '/') + rf;
}

function thumbHtml(t) {
  if (t.status === 'running') return `<div class="thumb spin" data-act="view" data-id="${t.id}"></div>`;
  const outs = t.outputs || [];
  if (t.status === 'done' && outs.length) {
    const o = outs[0];
    const multi = outs.length > 1 ? `<span class="multi">+${outs.length - 1}</span>` : '';
    if (o.kind === 'video') return `<div class="thumb" data-act="view" data-id="${t.id}"><video data-src="${fileUrl(o.path)}#t=0.5" preload="metadata" muted></video><span class="play">${ic('play')}</span></div>`;
    if (o.kind === 'audio') return `<div class="thumb audio-thumb" data-act="view" data-id="${t.id}" title="Nghe MP3">${ic('mic')}<span class="play">${ic('play')}</span></div>`;
    return `<div class="thumb" data-act="view" data-id="${t.id}"><img src="${fileUrl(o.path)}" loading="lazy" alt="">${multi}</div>`;
  }
  const rp = refFilePath((t.refs || [])[0]);
  if (rp) return uiTemplate`<div class="thumb" style="opacity:.55" title="Ảnh tham chiếu"><img src="${fileUrl(rp)}" alt="" onerror="this.remove()"></div>`;
  return `<div class="thumb">${ic(t.type === 'video' ? 'video' : t.type === 'audio' ? 'mic' : 'image')}</div>`;
}

function rowHtml(t) {
  const sel = S.selected.has(t.id);
  const running = t.status === 'running';
  const isErr = t.status === 'error' || t.status === 'stopped';
  const refs = (t.refs || []).length;
  const out0 = t.outputs && t.outputs[0];
  const ext = out0 ? (out0.path.match(/\.\w+$/) || [''])[0] : '';
  // 1.13.10: video từ 1 ảnh lưu theo tên ảnh → hiện đúng tên file đã lưu (tên tác vụ ở chú thích)
  const shown = t.type === 'video' && out0 ? out0.path.split(/[\\/]/).pop().replace(/\.\w+$/, '') : t.name;
  const acts = [];
  if (running) acts.push(uiTemplate`<button class="icon-btn sm tact-btn" data-act="stop" data-id="${t.id}" title="Dừng">${ic('square')}</button>`);
  else acts.push(`<button class="icon-btn sm tact-btn" data-act="rerun" data-id="${t.id}" title="${t.status === 'done' ? uiText('Chạy lại') : uiText('Chạy')}">${ic(t.status === 'done' || isErr ? 'rotate' : 'play')}</button>`);
  acts.push(uiTemplate`<button class="icon-btn sm tact-btn" data-act="edit" data-id="${t.id}" title="Sửa" ${running ? 'disabled' : ''}>${ic('pencil')}</button>`);
  acts.push(`<button class="icon-btn sm tact-btn" data-act="view" data-id="${t.id}" title="Xem" ${t.status !== 'done' ? 'disabled style="opacity:.35"' : ''}>${ic('eye')}</button>`);
  acts.push(uiTemplate`<button class="icon-btn sm tact-btn" data-act="reveal" data-id="${t.id}" title="Mở thư mục chứa file" ${t.status !== 'done' ? 'disabled style="opacity:.35"' : ''}>${ic('folder-open')}</button>`);
  acts.push(uiTemplate`<button class="icon-btn sm tact-btn danger" data-act="delete" data-id="${t.id}" title="Xoá">${ic('trash')}</button>`);
  const audioCfg = (() => {
    if (t.type !== 'audio' || !String(t.style || '').startsWith('audio:')) return null;
    try { return JSON.parse(String(t.style).slice(6)); } catch { return null; }
  })();
  const voiceChips = (() => {
    if (t.type !== 'video' && t.type !== 'audio') return '';
    let html = '';
    if (t.voice_name || t.voice) html += `<span class="voice-chip" title="Muse voice ID: ${esc(t.voice || '')}">${ic('mic')}${esc(t.voice_name || t.voice)}</span>`;
    if (audioCfg && audioCfg.mode === 'podcast' && (audioCfg.voice2_name || audioCfg.voice2)) {
      html += `<span class="voice-chip" title="Người 2 · ${esc(audioCfg.voice2 || '')}">${ic('mic')}${esc(audioCfg.voice2_name || audioCfg.voice2)}</span>`;
    }
    return html;
  })();
  const typeBadge = t.type === 'audio'
    ? `<span class="k audio">${ic('mic')}${audioCfg?.mode === 'podcast' ? 'Podcast' : 'MP3'}</span><small>${out0?.duration ? fmtDur(out0.duration) : 'MP3'}</small>`
    : `<span class="k ${t.type}">${ic(t.type === 'video' ? 'video' : 'image')}${t.type === 'video' ? 'Video' : uiText('Ảnh')}${t.type === 'image' && t.count > 1 ? uiText(' ×') + t.count : ''}</span><small>${esc(t.ratio)}</small>`;
  const pctVal = t.status === 'done' ? 100 : (running ? Math.max(3, Math.round(t.progress || 0)) : Math.round(t.progress || 0));
  const progCls = t.status === 'done' ? 'done' : (running ? 'running' : (isErr ? 'err' : 'wait'));
  const stIcon = t.status === 'done' ? ic('check') : (running ? ic('play') : (isErr ? ic('alert') : ic('clock')));
  const showMsg = (isErr || running) && t.message;
  const shortFile = shown ? `${shown}${ext}` : '';
  const accTag = t.account_id ? `<span class="tmeta-chip" title="${esc(accName(t.account_id))}">${ic('user')}${esc(accName(t.account_id))}</span>` : '';
  const fileTag = shortFile ? `<span class="tmeta-file" title="${esc(shortFile)}">${esc(shortFile)}</span>` : '';
  return `<div class="trow task-grid ${sel ? 'sel' : ''} ${running ? 'running' : ''}" data-id="${t.id}">
    <label class="check"><input type="checkbox" data-sel="${t.id}" ${sel ? 'checked' : ''}><span></span></label>
    <span class="stt">${pad(t.stt)}</span>
    ${thumbHtml(t)}
    <div class="tmain">
      <div class="tprompt-main" title="${esc(t.prompt)}">${esc(t.prompt) || uiText('<i style="opacity:.6">(không prompt — dùng ảnh)</i>')}</div>
      <div class="tmeta-tags">${fileTag}${accTag}${refs ? uiTemplate`<span class="refmark" title="${refs} ảnh tham chiếu">${ic('image')}${refs}</span>` : ''}${voiceChips}</div>
    </div>
    <div class="ttype">${typeBadge}</div>
    <div class="tprog-col">
      <div class="tprog-track ${progCls}"><i style="width:${pctVal}%"></i></div>
      <span class="tprog-pct mono">${pctVal}%</span>
    </div>
    <div class="tstatus">
      <span class="badge ${t.status}">${stIcon}${STATUS_LABEL[t.status] || t.status}</span>
      ${showMsg ? `<div class="tmsg ${isErr ? 'err' : ''}" title="${esc(uiMessage(t.message))}">${esc(uiMessage(t.message))}</div>` : ''}
    </div>
    <div class="tacts">${acts.join('')}</div>
  </div>`;
}

function renderCounts() {
  const all = [...S.tasks.values()];
  const c = { all: all.length, wait: 0, running: 0, done: 0, error: 0 };
  let img = 0, vid = 0, i2v = 0, aud = 0;
  for (const t of all) {
    c[statusGroup(t.status)]++;
    if (t.type === 'video') {
      if ((t.refs || []).length > 0) i2v++;
      else vid++;
    } else if (t.type === 'audio') {
      aud++;
    } else {
      img++;
    }
  }
  $$('#taskFilters button').forEach((b) => { $('b', b).textContent = c[b.dataset.f]; b.classList.toggle('on', b.dataset.f === S.filter); });
  $('#cntImage').textContent = img;
  $('#cntVideo').textContent = vid;
  const imageVideoCount = $('#cntImageVideo');
  if (imageVideoCount) imageVideoCount.textContent = i2v;
  const audioCount = $('#cntAudio');
  if (audioCount) audioCount.textContent = aud;
  const activeProj = S.projects.find((p) => p.id === S.project);
  if (activeProj) {
    activeProj.task_count = all.length;
    const sel = $('#projectSelect');
    const opt = sel && [...sel.options].find((o) => String(o.value) === String(activeProj.id));
    if (opt) opt.textContent = `${activeProj.name} (${all.length})`;
  }
  const doneOuts = all.reduce((n, t) => n + (t.status === 'done' ? (t.outputs || []).length : 0), 0);
  $('#projectStats').innerHTML = all.length
    ? uiTemplate`${c.done ? `<span class="stat-pill ok">${ic('check')}<b>${c.done}</b> xong</span>` : ''}${c.running ? `<span class="stat-pill run">${ic('play')}<b>${c.running}</b> đang chạy</span>` : ''}${c.error ? `<span class="stat-pill err">${ic('alert')}<b>${c.error}</b> lỗi</span>` : ''}<span class="stat-pill muted"><b>${all.length}</b> tác vụ · <b>${doneOuts}</b> file</span>`
    : '';
  const vis = all.filter(taskMatches);
  const nSel = vis.filter((t) => S.selected.has(t.id)).length;
  const chk = $('#chkAll');
  chk.checked = vis.length > 0 && nSel === vis.length;
  chk.indeterminate = nSel > 0 && nSel < vis.length;
  $('#selLabel').textContent = S.selected.size ? uiTemplate`Đã chọn ${S.selected.size}` : uiText('Chọn tất cả');
  $$('[data-need-sel]').forEach((b) => { b.disabled = !S.selected.size; });
  const hasActive = all.some((t) => t.status === 'running' || t.status === 'queued');
  const hasSelectedActive = [...S.selected].some((id) => {
    const t = S.tasks.get(id);
    return t && (t.status === 'running' || t.status === 'queued');
  });
  $('#btnStopSel').disabled = S.selected.size ? !hasSelectedActive : !hasActive;
  renderMergeButton();
  renderLicense();
}

// 1.10.3: dự án vài nghìn tác vụ — chỉ dựng TASK_PAGE hàng đầu (mới nhất), bấm "Hiện thêm" để xem tiếp. Chọn tất cả,
// đếm, ghép video… vẫn tính trên toàn bộ tác vụ, không phụ thuộc số hàng đang hiện.
const TASK_PAGE = 200;
let taskLimit = TASK_PAGE, taskLimitKey = '';
function renderTasks() {
  const body = $('#taskBody');
  const key = `${S.project}|${S.filter}|${S.search}`;
  if (key !== taskLimitKey) { taskLimitKey = key; taskLimit = TASK_PAGE; }     // đổi dự án / bộ lọc → về trang đầu
  const vis = visibleTasks();
  const shown = vis.slice(0, taskLimit);
  releaseMedia(body);
  body.innerHTML = shown.map(rowHtml).join('')
    + (vis.length > shown.length ? uiTemplate`<div class="market-more"><button class="btn ghost sm" data-more="1">Hiện thêm ${Math.min(TASK_PAGE, vis.length - shown.length)} tác vụ (còn ${vis.length - shown.length})</button></div>` : '');
  $('#taskEmpty').classList.toggle('show', S.tasks.size === 0);
  if (S.tasks.size && !vis.length) body.innerHTML = uiTemplate`<div class="empty show" style="padding:50px"><p>Không có tác vụ phù hợp bộ lọc.</p></div>`;
  lazyMedia(body);
  renderCounts();
}
const scheduleRenderTasks = debounce(renderTasks, 120);
const scheduleCounts = debounce(renderCounts, 150);

function upsertTask(t) {
  if (t.project_id !== S.project) return;
  const prev = S.tasks.get(t.id);
  S.tasks.set(t.id, t);
  const row = $(`.trow[data-id="${t.id}"]`);
  const visible = taskMatches(t);          // 1.10.3: trước đây lọc + sắp xếp TOÀN BỘ tác vụ cho mỗi sự kiện tiến độ
  if (row && visible) {
    if (prev
      && prev.status === t.status
      && prev.progress === t.progress
      && prev.message === t.message
      && prev.prompt === t.prompt
      && prev.name === t.name
      && prev.stt === t.stt
      && prev.ratio === t.ratio
      && prev.count === t.count
      && prev.account_id === t.account_id
      && JSON.stringify(prev.outputs) === JSON.stringify(t.outputs)
      && JSON.stringify(prev.refs) === JSON.stringify(t.refs)) {
      scheduleCounts();
      return;
    }
    const tmp = document.createElement('template');
    tmp.innerHTML = rowHtml(t).trim();
    const neu = tmp.content.firstChild;
    // giữ nguyên thumbnail nếu không đổi trạng thái để tránh nháy. 1.10.3: chuyển chính ô cũ sang hàng mới (trước
    // đây cloneNode → mỗi sự kiện tiến độ tạo thêm 1 <video> = 1 trình phát mới + 1 lượt tải file).
    const keep = prev && prev.status === t.status && JSON.stringify(prev.outputs) === JSON.stringify(t.outputs);
    const oldThumb = keep ? row.querySelector('.thumb') : null;
    const oldBar = keep ? row.querySelector('.bar i') : null;
    const slot = oldThumb ? document.createComment('') : null;
    if (slot) neu.querySelector('.thumb').replaceWith(slot);
    if (!keep) releaseMedia(row);
    row.replaceWith(neu);
    if (slot) slot.replaceWith(oldThumb);           // di chuyển trong cùng trang: video không phải nạp lại
    const newBar = oldBar && neu.querySelector('.bar i');
    if (newBar) { const w = newBar.style.width; newBar.replaceWith(oldBar); requestAnimationFrame(() => { oldBar.style.width = w; }); }
    lazyMedia(neu);
  } else if (row !== null || (visible && (!prev || !taskMatches(prev)))) {
    // hàng đang hiện bị lọc ra / tác vụ mới / vừa khớp bộ lọc → dựng lại. Tác vụ nằm ngoài các hàng đang hiện
    // ("Hiện thêm") chỉ đổi tiến độ thì không dựng lại cả danh sách.
    scheduleRenderTasks();
  }
  scheduleCounts();
  if (prev && prev.status !== 'done' && t.status === 'done' && S.page === 'library') loadLibraryDebounced();
}

async function taskAction(action, ids, extra = {}) {
  try {
    const r = await api('POST', '/api/tasks/action', { action, ids, project_id: S.project, ...extra });
    return r;
  } catch (e) { toast(e.message, 'error'); return null; }
}

function editTask(t) {
  let refs = [...(t.refs || [])];
  let ratio = t.ratio; let type = t.type; let count = t.count || 1;
  const refsHtml = () => refs.length ? refs.map((r, i) => {
    const rp = refFilePath(r);
    return rp ? `<div class="ref"><img src="${fileUrl(rp)}"><b>${i + 1}</b><button data-rmref="${i}">${ic('x')}</button></div>` : '';
  }).join('') : '';
  openModal({
    title: uiTemplate`Sửa tác vụ ${t.name}`, icon: 'pencil', wide: true,
    body: uiTemplate`
      <div class="row-field"><span>Prompt</span><textarea class="input" id="edPrompt" rows="7">${esc(t.prompt)}</textarea></div>
      <div class="two">
        <div class="row-field"><span>Loại</span><div class="seg seg-sm" id="edType"><button data-v="image">Ảnh</button><button data-v="video">Video</button></div></div>
        <div class="row-field"><span>Số ảnh</span><div class="chips" id="edCount">${[1, 2, 3, 4].map((n) => `<button data-v="${n}">${n}</button>`).join('')}</div></div>
      </div>
      <div class="row-field"><span>Tỷ lệ</span><div class="chips" id="edRatio">${S.ratios.map((r) => `<button data-v="${r}">${r}</button>`).join('')}</div></div>
      <div class="row-field"><span>Ảnh tham chiếu <button class="link-btn" id="edAddRef">${ic('plus')}Thêm ảnh</button><input type="file" id="edRefInput" accept="${IMAGE_FILE_ACCEPT}" multiple hidden></span>
        <div class="ref-grid" id="edRefs" style="grid-template-columns:repeat(8,1fr)"></div></div>
      <label class="check" style="margin-top:6px"><input type="checkbox" id="edRequeue" ${canGenerate(t.type) ? 'checked' : 'disabled'}><span></span><em>Lưu và đưa vào hàng đợi chạy ngay</em></label>`,
    foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, {
      label: uiText('Lưu'), cls: 'primary', icon: 'check', onClick: async (el) => {
        const t2 = await api('PATCH', `/api/tasks/${t.id}`, { prompt: $('#edPrompt', el).value.trim(), ratio, type, count, refs, requeue: $('#edRequeue', el).checked });
        upsertTask(t2); toast(uiText('Đã lưu tác vụ'), 'success');
      },
    }],
    onOpen: (el) => {
      const sync = () => {
        $$('#edType button', el).forEach((b) => b.classList.toggle('on', b.dataset.v === type));
        $$('#edCount button', el).forEach((b) => b.classList.toggle('on', +b.dataset.v === count));
        $$('#edRatio button', el).forEach((b) => b.classList.toggle('on', b.dataset.v === ratio));
        $('#edCount', el).parentElement.style.opacity = type === 'image' ? 1 : .35;
        $('#edRefs', el).innerHTML = refsHtml();
      };
      $('#edType', el).onclick = (e) => { const b = e.target.closest('button'); if (b) { type = b.dataset.v; sync(); } };
      $('#edCount', el).onclick = (e) => { const b = e.target.closest('button'); if (b) { count = +b.dataset.v; sync(); } };
      $('#edRatio', el).onclick = (e) => { const b = e.target.closest('button'); if (b) { ratio = b.dataset.v; sync(); } };
      $('#edRefs', el).onclick = (e) => { const b = e.target.closest('[data-rmref]'); if (b) { refs.splice(+b.dataset.rmref, 1); sync(); } };
      $('#edAddRef', el).onclick = () => $('#edRefInput', el).click();
      $('#edRefInput', el).onchange = async (e) => {
        for (const f of e.target.files) {
          try { const r = await api('POST', '/api/refs?name=' + encodeURIComponent(f.name), undefined, f); refs.push({ file: r.file, name: r.name }); }
          catch (err) { toast(err.message, 'error'); }
        }
        sync();
      };
      sync();
    },
  });
}

/* ==================================================================== LIGHTBOX */
function openLightbox(items, index = 0) {
  if (!items.length || S.libDeleteBusy) return;
  let i = index;
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  const render = () => {
    const it = items[i];
    const media = it.kind === 'video'
      ? `<video src="${fileUrl(it.path)}" controls autoplay loop></video>`
      : it.kind === 'audio'
        ? `<div class="lb-audio-wrap"><div class="lb-audio-icon">${ic('mic')}</div><div style="font-weight:600;text-align:center">${esc(it.name)}</div><audio src="${fileUrl(it.path)}" controls autoplay></audio></div>`
        : `<img src="${fileUrl(it.path)}" alt="">`;
    lb.innerHTML = uiTemplate`
      <div class="lb-stage">
        ${media}
        ${items.length > 1 ? `<button class="lb-nav prev">${ic('chevron-left')}</button><button class="lb-nav next">${ic('chevron-right')}</button>` : ''}
        <button class="icon-btn lb-close" title="Đóng (Esc)">${ic('x')}</button>
      </div>
      <aside class="lb-side">
        <h3>${esc(it.name)}</h3>
        <div class="lb-meta">
          <span>Loại</span><b>${it.merged ? uiTemplate`Video ghép (${it.clips} clip)` : it.kind === 'video' ? 'Video' : it.kind === 'audio' ? (it.audio_mode === 'podcast' ? 'Podcast MP3 (2 giọng)' : 'Giọng đọc MP3') : uiText('Ảnh')}</b>
          ${it.voice_name ? uiTemplate`<span>Giọng 1</span><b>${esc(it.voice_name)}</b>` : ''}
          ${it.voice2_name ? uiTemplate`<span>Giọng 2</span><b>${esc(it.voice2_name)}</b>` : ''}
          ${it.duration ? uiTemplate`<span>Thời lượng</span><b>${fmtDur(it.duration)}</b>` : ''}
          ${it.w ? uiTemplate`<span>Kích thước</span><b>${it.w}×${it.h}</b>` : ''}
          ${it.size ? uiTemplate`<span>Dung lượng</span><b>${fmtSize(it.size)}</b>` : ''}
          ${it.ratio && it.kind !== 'audio' ? uiTemplate`<span>Tỷ lệ</span><b>${esc(it.ratio)}</b>` : ''}
          ${it.project ? uiTemplate`<span>Dự án</span><b>${esc(it.project)}</b>` : ''}
          ${it.finished_at ? uiTemplate`<span>Hoàn thành</span><b>${fmtTime(it.finished_at)}</b>` : ''}
          <span>Vị trí</span><b>${i + 1} / ${items.length}</b>
        </div>
        ${it.prompt ? `<div class="prompt">${esc(it.prompt)}</div>` : ''}
        <div class="lb-acts">
          <button class="btn sm" data-lb="open">${ic('external')}Mở file</button>
          <button class="btn sm" data-lb="reveal">${ic('folder-open')}Thư mục</button>
          <button class="btn sm" data-lb="copy">${ic('copy')}Copy prompt</button>
          <button class="btn sm" data-lb="reuse">${ic('reuse')}Dùng lại prompt</button>
        </div>
      </aside>`;
  };
  const close = () => { lb.remove(); document.removeEventListener('keydown', onKey); };
  const go = (d) => { i = (i + d + items.length) % items.length; render(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  lb.addEventListener('click', async (e) => {
    const it = items[i];
    if (e.target === lb.querySelector('.lb-stage')) return close();
    if (e.target.closest('.lb-close')) return close();
    if (e.target.closest('.prev')) return go(-1);
    if (e.target.closest('.next')) return go(1);
    const b = e.target.closest('[data-lb]');
    if (!b) return;
    const a = b.dataset.lb;
    if (a === 'open') openPath(it.path);
    if (a === 'reveal') openPath(it.path, true);
    if (a === 'copy') { await navigator.clipboard.writeText(it.prompt || '').catch(() => {}); toast(uiText('Đã copy prompt'), 'success', 1500); }
    if (a === 'reuse') { close(); reusePromptInStudio(it); }
  });
  document.addEventListener('keydown', onKey);
  render();
  document.body.appendChild(lb);
}

function taskMediaItems(t) {
  const proj = (S.projects.find((p) => p.id === t.project_id) || {}).name;
  return (t.outputs || []).map((o) => ({ ...o, name: o.path.split(/[\\/]/).pop(), prompt: t.prompt, ratio: t.ratio, project: proj, finished_at: t.finished_at, task_id: t.id }));
}

async function openPath(path, reveal = false) {
  try { await api('POST', '/api/open', { path, reveal }); } catch (e) { toast(e.message, 'error'); }
}

/* ==================================================================== LIBRARY */
async function loadLibrary() {
  const request = ++S.libLoadId, project = S.libProject;
  const results = await Promise.allSettled([
    api('GET', '/api/library' + (project ? '?project_id=' + project : '')),
    api('GET', '/api/library/summary'),
  ]);
  if (request !== S.libLoadId || project !== S.libProject) return;
  S.library = results[0].status === 'fulfilled' ? results[0].value : [];
  S.libSummary = results[1].status === 'fulfilled' ? results[1].value : null;
  for (const result of results) if (result.status === 'rejected') toast(result.reason.message, 'error');
  renderLibrary();
}
const loadLibraryDebounced = debounce(loadLibrary, 800);

function libraryDeletePayload(item) {
  return item?.merge_id != null ? { merge_id: item.merge_id } : { task_id: item.task_id, path: item.path };
}

async function deleteLibraryItem(item) {
  if (!item || S.libDeleteBusy) return;
  S.libDeleteBusy = true; updateLibraryDeleteControls();
  try {
    const name = item.name || uiText('kết quả này');
    const label = `<b>${esc(name)}</b>`;
    if (!await confirmDialog(uiTemplate`Xoá ${label} khỏi thư viện? File đã tạo sẽ bị xoá vĩnh viễn khỏi máy. Lịch sử tác vụ và prompt vẫn được giữ lại.`, { danger: true, ok: uiText('Xoá') })) return;
    await performLibraryDelete(libraryDeletePayload(item));
  } catch (e) { toast(e.message, 'error', 5000); }
  finally { S.libDeleteBusy = false; updateLibraryDeleteControls(); lazyMedia($('#libGrid')); lazyMedia($('#taskBody')); }
}

async function deleteAllLibrary() {
  if (S.libDeleteBusy) return;
  S.libDeleteBusy = true; updateLibraryDeleteControls();
  try {
    // Always obtain the global count; the visible project/search may hide most of the library.
    S.libSummary = await api('GET', '/api/library/summary');
    updateLibraryDeleteControls();
    const count = libraryCount(S.libSummary.count);
    if (!count) { toast(uiText('Thư viện đang trống'), 'info'); return; }
    const label = `<b>${count}</b>`, projects = `<b>${uiText('tất cả dự án')}</b>`;
    if (!await confirmDialog(uiTemplate`Xoá vĩnh viễn toàn bộ ${label} ảnh và video trong thư viện của ${projects}, kể cả các mục đang bị ẩn bởi bộ lọc hoặc tìm kiếm? Các file đã tạo sẽ bị xoá khỏi máy. Lịch sử tác vụ, prompt, tài khoản và ảnh gốc đã tải lên vẫn được giữ lại.`, { danger: true, title: uiText('Xoá toàn bộ thư viện'), ok: uiText('Xoá toàn bộ thư viện') })) return;
    await performLibraryDelete({ all: true });
  } catch (e) { toast(e.message, 'error', 5000); }
  finally { S.libDeleteBusy = false; updateLibraryDeleteControls(); lazyMedia($('#libGrid')); lazyMedia($('#taskBody')); }
}

const libraryCount = (value) => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;

function updateLibraryDeleteControls() {
  const count = libraryCount(S.libSummary?.count);
  const all = $('#btnLibDeleteAll');
  if (all) { all.disabled = S.libDeleteBusy || !count; all.setAttribute('aria-busy', String(!!S.libDeleteBusy)); }
  const badge = $('#libGlobalCount'); if (badge) badge.textContent = count;
  $$('#libGrid [data-la="delete"]').forEach((button) => { button.disabled = !!S.libDeleteBusy; });
}

function releaseLibraryPreviews() {
  const roots = [$('#libGrid'), $('#libInspector'), $('#taskBody'), ...$$('.lightbox')].filter(Boolean);
  const videos = [...new Set(roots.flatMap((root) => [...root.querySelectorAll('video')]))];
  const sources = videos.map((video) => ({ video, src: video.getAttribute('src') }));
  roots.forEach(releaseMedia);
  // Lightboxes use ordinary src rather than data-src. Release those handles too.
  videos.forEach((video) => { video.pause(); video.removeAttribute('src'); video.load(); });
  return () => {
    for (const { video, src } of sources) if (video.isConnected && src && !video.dataset.src) video.src = src;
    roots.filter((root) => root.isConnected).forEach(lazyMedia);
  };
}

function reportLibraryDelete(result) {
  const count = libraryCount(result.count), files = libraryCount(result.files_deleted);
  const failed = Array.isArray(result.failed) ? result.failed : [];
  const failedCount = Math.max(libraryCount(result.failed_count), failed.length);
  const shared = libraryCount(result.files_kept_shared);
  let message = uiTemplate`Đã xoá ${count} mục khỏi thư viện (${files} file trên máy).`;
  if (shared) message += ' ' + uiTemplate`Đã giữ ${shared} file đang được dữ liệu khác sử dụng.`;
  if (failedCount) {
    message += ' ' + uiTemplate`${failedCount} mục chưa xoá được.`;
    const details = failed.slice(0, 3).map((item) => `${item.name || uiText('kết quả này')}: ${uiMessage(item.error || uiText('Có lỗi xảy ra'))}`).join('; ');
    if (details) message += ' ' + details;
  }
  toast(message, failedCount ? (count ? 'warn' : 'error') : 'success', failedCount || shared ? 9000 : 3000);
}

async function performLibraryDelete(payload) {
  const restore = releaseLibraryPreviews();
  try {
    const result = await api('DELETE', '/api/library', payload);
    reportLibraryDelete(result);
    if (libraryCount(result.count)) $$('.lightbox .lb-close').forEach((button) => button.click());
    await Promise.allSettled([loadLibrary(), loadTasks()]);
    if (!libraryCount(result.count)) restore();
  } catch (error) { restore(); throw error; }
}

function libVisible() {
  const q = S.libSearch.toLowerCase();
  return S.library.filter((x) => (S.libFilter === 'all' || x.kind === S.libFilter) && (!q || x.name.toLowerCase().includes(q) || (x.prompt || '').toLowerCase().includes(q)));
}

function reusePromptInStudio(it) {
  if (!it) return;
  showPage('studio');
  setMode(it.kind === 'video' ? 'video' : it.kind === 'audio' ? 'audio' : 'image');
  const ta = $('#promptInput');
  if (ta) {
    ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + (it.prompt || '');
    updateComposer();
    if (it.kind === 'audio') updateAudioPromptSummary();
    ta.focus();
  }
}

function closeLibInspector() {
  S.libSelectedPath = '';
  const insp = $('#libInspector');
  if (insp) {
    releaseMedia(insp);
    insp.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
    insp.hidden = true;
    insp.classList.remove('open');
  }
  $$('#libGrid .lcard.selected').forEach((c) => c.classList.remove('selected'));
}

function renderLibInspector(it, idx) {
  const insp = $('#libInspector');
  const body = $('#libInspBody');
  const title = $('#libInspTitle');
  if (!insp || !body) return false;
  if (!it) { closeLibInspector(); return true; }
  S.libSelectedPath = it.path || '';
  if (title) title.textContent = it.name || uiText('Chi tiết tệp');
  const media = it.kind === 'video'
    ? `<video src="${fileUrl(it.path)}" controls loop playsinline></video>`
    : it.kind === 'audio'
      ? `<div class="lb-audio-wrap"><div class="lb-audio-icon">${ic('mic')}</div><audio src="${fileUrl(it.path)}" controls></audio></div>`
      : `<img src="${fileUrl(it.path)}" alt="">`;
  body.innerHTML = uiTemplate`
    <div class="lib-insp-media">
      ${media}
      <button type="button" class="btn ghost xs lib-insp-zoom" data-insp="lightbox" title="Xem phóng to">${ic('eye')}Phóng to</button>
    </div>
    <div class="lib-insp-meta">
      <span>Loại</span><b>${it.merged ? uiTemplate`Video ghép (${it.clips} clip)` : it.kind === 'video' ? 'Video' : it.kind === 'audio' ? (it.audio_mode === 'podcast' ? 'Podcast MP3' : 'MP3') : uiText('Ảnh')}</b>
      ${it.duration ? uiTemplate`<span>Thời lượng</span><b>${fmtDur(it.duration)}</b>` : ''}
      ${it.w ? uiTemplate`<span>Kích thước</span><b>${it.w}×${it.h}</b>` : ''}
      ${it.size ? uiTemplate`<span>Dung lượng</span><b>${fmtSize(it.size)}</b>` : ''}
      ${it.ratio && it.kind !== 'audio' ? uiTemplate`<span>Tỷ lệ</span><b>${esc(it.ratio)}</b>` : ''}
      ${it.project ? uiTemplate`<span>Dự án</span><b>${esc(it.project)}</b>` : ''}
      ${it.finished_at ? uiTemplate`<span>Hoàn thành</span><b>${fmtTime(it.finished_at)}</b>` : ''}
    </div>
    ${it.prompt ? uiTemplate`
      <div class="lib-insp-prompt-box">
        <div class="lib-insp-prompt-head"><span>Prompt</span><button type="button" class="btn ghost xs" data-insp="copy">${ic('copy')}Copy</button></div>
        <div class="lib-insp-prompt">${esc(it.prompt)}</div>
      </div>` : ''}
    <div class="lib-insp-acts">
      ${it.prompt ? uiTemplate`<button type="button" class="btn primary-alt sm" data-insp="reuse">${ic('reuse')}Dùng lại Prompt ở Studio</button>` : ''}
      <div class="lib-insp-acts-row">
        <button type="button" class="btn ghost sm" data-insp="open">${ic('external')}Mở file</button>
        <button type="button" class="btn ghost sm" data-insp="reveal">${ic('folder-open')}Thư mục</button>
        <button type="button" class="btn ghost sm btn-danger-subtle" data-insp="delete" ${S.libDeleteBusy ? 'disabled' : ''}>${ic('trash')}Xoá</button>
      </div>
    </div>`;
  insp.dataset.idx = String(idx);
  insp.hidden = false;
  insp.classList.add('open');
  $$('#libGrid .lcard').forEach((c) => c.classList.toggle('selected', +c.dataset.i === idx));
  return true;
}

function renderLibrary() {
  const c = { all: S.library.length, video: 0, image: 0 };
  S.library.forEach((x) => { c[x.kind] = (c[x.kind] || 0) + 1; });
  $$('#libFilters button').forEach((b) => { $('b', b).textContent = c[b.dataset.f] || 0; b.classList.toggle('on', b.dataset.f === S.libFilter); });
  $$('#libViewSeg button').forEach((b) => { b.classList.toggle('on', (b.dataset.view || b.dataset.v) === S.libView); });
  const grid = $('#libGrid');
  if (grid) {
    grid.classList.toggle('list-view', S.libView === 'list');
    grid.dataset.view = S.libView;
  }
  const items = libVisible();
  updateLibraryDeleteControls();
  releaseMedia(grid);
  grid.innerHTML = items.map((x, i) => uiTemplate`
    <div class="lcard${S.libSelectedPath && x.path === S.libSelectedPath ? ' selected' : ''}" data-i="${i}">
      <div class="lmedia">
        ${x.kind === 'video' ? `<video data-src="${fileUrl(x.path)}#t=0.5" preload="metadata" muted loop></video>` : `<img src="${fileUrl(x.path)}" loading="lazy" alt="">`}
        <span class="kind ${x.kind}${x.merged ? ' merged' : ''}">${ic(x.merged ? 'film' : x.kind === 'video' ? 'video' : 'image')}${x.merged ? uiTemplate`Video ghép · ${x.clips} clip` : x.kind === 'video' ? 'Video' : uiText('Ảnh')}</span>
        <div class="ovl lib-card-actions">
          <button data-la="lightbox" title="Xem phóng to">${ic('eye')}</button>
          ${x.prompt ? uiTemplate`<button data-la="reuse" title="Dùng lại Prompt ở Studio">${ic('reuse')}</button>` : ''}
          <button data-la="reveal" title="Mở thư mục">${ic('folder-open')}</button>
          <button data-la="open" title="Mở file">${ic('external')}</button>
        </div>
      </div>
      <div class="linfo">
        <div class="lib-item-title"><b>${esc(x.name)}</b><button class="btn ghost xs btn-danger-subtle lib-item-delete" data-la="delete" title="${uiText('Xoá khỏi thư viện')}" ${S.libDeleteBusy ? 'disabled' : ''}>${ic('trash')}Xoá</button></div>
        <small>${x.merged ? uiTemplate`Ghép từ ${x.clips} clip · ${fmtDur(x.duration)}` : esc(x.prompt || '')}</small>
        <div class="meta"><span>${esc(x.project)}</span>${x.w ? uiTemplate`<span>${x.w}×${x.h}</span>` : ''}<span>${fmtSize(x.size)}</span></div>
      </div>
    </div>`).join('');
  if (!S.libDeleteBusy) lazyMedia(grid);
  $('#libEmpty').classList.toggle('show', !items.length);
  if (S.libSelectedPath) {
    const selIdx = items.findIndex((x) => x.path === S.libSelectedPath);
    if (selIdx >= 0) renderLibInspector(items[selIdx], selIdx);
    else closeLibInspector();
  }
}


/* ==================================================================== GHÉP VIDEO */
const fmtDur = (sec) => { sec = Math.max(0, Math.round(+sec || 0)); const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`; };
const mergeRunning = () => S.merge && S.merge.status === 'running';

// clip video đã xong đang được chọn (rỗng = ghép tất cả clip đã xong của dự án)
function mergeSelection() {
  return [...S.selected].map((id) => S.tasks.get(id)).filter((t) => t && t.type === 'video' && t.status === 'done');
}

function renderMergeButton() {
  const btn = $('#btnMerge'); if (!btn) return;
  const label = $('#mergeLabel'), short = $('#mergeShort');
  if (mergeRunning()) {
    label.textContent = uiTemplate`Đang ghép ${S.merge.progress || 0}%`;
    short.textContent = uiTemplate`Ghép ${S.merge.progress || 0}%`;
    btn.classList.add('busy'); btn.disabled = false; return;
  }
  btn.classList.remove('busy');
  const sel = mergeSelection();
  const allDone = [...S.tasks.values()].filter((t) => t.type === 'video' && t.status === 'done').length;
  if (sel.length) { label.textContent = uiTemplate`Ghép ${sel.length} clip đã chọn`; short.textContent = uiTemplate`Ghép ${sel.length} chọn`; btn.disabled = sel.length < 2; }
  else { label.textContent = allDone ? uiTemplate`Ghép tất cả (${allDone} clip)` : uiText('Ghép video'); short.textContent = allDone ? uiTemplate`Ghép (${allDone})` : uiText('Ghép'); btn.disabled = allDone < 2; }
  btn.title = sel.length
    ? uiText('Ghép các clip video đã chọn thành 1 video, theo thứ tự STT (đổi được thứ tự trong hộp ghép).')
    : uiText('Ghép tất cả clip video đã tạo xong của dự án thành 1 video hoàn chỉnh, theo thứ tự STT (thứ tự prompt). Muốn ghép một số clip: tích chọn clip trước.');
}

// Ước lượng lại cách ghép khi người dùng bỏ bớt clip (server vẫn quyết định cuối cùng)
function localMergePlan(clips, base) {
  if (!base || !clips.length) return base;
  const key = (c) => `${c.w}x${c.h}`;
  const count = {}; clips.forEach((c) => { count[key(c)] = (count[key(c)] || 0) + 1; });
  const top = Object.keys(count).sort((a, b) => count[b] - count[a] || clips.findIndex((c) => key(c) === a) - clips.findIndex((c) => key(c) === b))[0];
  const [w, h] = top.split('x').map(Number);
  const reasons = [];
  if (Object.keys(count).length > 1) reasons.push(uiTemplate`khác kích thước khung hình (${Object.keys(count).map((k) => k.replace('x', '×')).join(', ')})`);
  if (new Set(clips.map((c) => Math.round((+c.fps || 0) * 100))).size > 1) reasons.push(uiText('khác số khung hình/giây'));
  const anyAudio = clips.some((c) => c.audio);
  if (anyAudio && !clips.every((c) => c.audio)) reasons.push(uiText('có clip không có tiếng'));
  const mode = reasons.length ? 'reencode' : base.mode === 'copy' || clips.length < base.clipsCount ? 'copy' : base.mode;
  return { ...base, mode, width: w - (w % 2), height: h - (h % 2), reasons: reasons.length ? reasons : (mode === 'reencode' ? base.reasons : []) };
}

function mergeModeText(plan) {
  if (!plan) return '';
  return plan.mode === 'copy'
    ? uiTemplate`<span class="pill accent">Giữ nguyên chất lượng</span> Các clip cùng định dạng — nối thẳng, rất nhanh.`
    : uiTemplate`<span class="pill">Chuẩn hoá ${plan.width}×${plan.height}</span> ${esc((plan.reasons || []).join('; '))} → đưa về cùng khung hình (thêm viền đen nếu khác tỷ lệ, không méo hình).`;
}

async function openMergeDialog() {
  if (mergeRunning()) return showMergeDialog(null);
  const sel = mergeSelection();
  const data = await api('POST', '/api/merge/preview', { project_id: S.project, task_ids: sel.length ? sel.map((t) => t.id) : null });
  showMergeDialog(data, sel.length > 0);
}

function showMergeDialog(data, fromSelection = false) {
  $$('.modal-bg.merge-dlg').forEach((m) => { releaseMedia(m); m.remove(); });
  const proj = (S.projects.find((p) => p.id === S.project) || {}).name || '';
  const clips = data ? data.clips.slice() : [];
  const body = uiTemplate`
    <div class="merge-summary" id="mgSummary"></div>
    <div class="merge-list" id="mgList"></div>
    <div class="merge-skip" id="mgSkip"></div>
    <label class="field merge-name"><span>Tên file video ghép</span>
      <div class="merge-name-row"><input class="input" id="mgName" placeholder="Để trống = tự đặt tên (dự án + số clip + thời gian)" maxlength="120"><em>.mp4</em></div>
      <small class="muted">Lưu vào thư mục kết quả của dự án <b>${esc(proj)}</b>, xem lại ở tab Thư viện.</small>
    </label>
    <div class="merge-progress" id="mgProgress" hidden>
      <div class="merge-progress-head"><b id="mgPct">0%</b><span id="mgMsg">Đang chuẩn bị…</span></div>
      <div class="bar"><i id="mgBar" style="width:0%"></i></div>
    </div>
    <div class="merge-result" id="mgResult" hidden></div>
    <div class="merge-actions">
      <button class="btn ghost" data-mg="close">Đóng</button>
      <button class="btn danger" data-mg="cancel" hidden>${ic('square')}Dừng ghép</button>
      <button class="btn primary-alt" data-mg="start">${ic('film')}Ghép video</button>
    </div>`;
  openModal({ title: fromSelection ? uiText('Ghép clip đã chọn') : uiText('Ghép video hoàn chỉnh'), icon: 'film', wide: true, body, onOpen: (bg, close) => {
    bg.classList.add('merge-dlg');
    const st = { clips, plan: data && data.plan && { ...data.plan, clipsCount: clips.length } };
    const renderList = () => {
      const total = st.clips.reduce((n, c) => n + (+c.duration || 0), 0);
      const plan = localMergePlan(st.clips, st.plan);
      $('#mgSummary', bg).innerHTML = st.clips.length
        ? uiTemplate`<div class="merge-stats"><span><b>${st.clips.length}</b> clip</span><span>Tổng <b>${fmtDur(total)}</b></span>${plan ? uiTemplate`<span><b>${plan.width}×${plan.height}</b></span>` : ''}</div>
           <p class="merge-mode">${mergeModeText(plan)}</p>
           ${data && data.error ? `<p class="merge-err">${esc(data.error)}</p>` : ''}
           <p class="muted merge-hint">Thứ tự ghép từ trên xuống (mặc định theo STT = thứ tự prompt). Dùng ▲ ▼ để đổi thứ tự, ✕ để bỏ bớt clip.</p>`
        : uiText('<p class="muted">Chưa có clip video nào tạo xong để ghép.</p>');
      releaseMedia($('#mgList', bg));
      $('#mgList', bg).innerHTML = st.clips.map((c, i) => uiTemplate`
        <div class="merge-row" data-i="${i}">
          <span class="merge-no">${i + 1}</span>
          <video data-src="${fileUrl(c.path)}#t=0.3" preload="metadata" muted></video>
          <div class="merge-info"><b>${esc(c.name)}</b><small>STT ${pad(c.stt)} · ${c.duration ? fmtDur(c.duration) : '?'}${c.w ? uiTemplate` · ${c.w}×${c.h}` : ''}${c.audio === false ? uiText(' · không tiếng') : ''}</small>
            <small class="merge-prompt" title="${esc(c.prompt)}">${esc(c.prompt)}</small></div>
          <div class="merge-row-acts">
            <button class="icon-btn sm" data-mv="up" title="Lên trên" ${i === 0 ? 'disabled' : ''}>${ic('chevron-up')}</button>
            <button class="icon-btn sm" data-mv="down" title="Xuống dưới" ${i === st.clips.length - 1 ? 'disabled' : ''}>${ic('chevron-down')}</button>
            <button class="icon-btn sm danger" data-mv="remove" title="Bỏ clip này khỏi video ghép">${ic('x')}</button>
          </div>
        </div>`).join('');
      lazyMedia($('#mgList', bg));
      const skip = (data && data.skipped) || [];
      $('#mgSkip', bg).innerHTML = skip.length ? uiTemplate`<details><summary>Bỏ qua ${skip.length} tác vụ</summary>${skip.map((s) => `<div>${esc(s.name)} — ${esc(s.reason)}</div>`).join('')}</details>` : '';
      $('[data-mg="start"]', bg).disabled = st.clips.length < 2 || mergeRunning();
    };
    const setRunning = (job) => {
      const running = job && job.status === 'running';
      $('#mgProgress', bg).hidden = !job;
      $('[data-mg="cancel"]', bg).hidden = !running;
      $('[data-mg="start"]', bg).hidden = running || (job && job.status === 'done');
      $('#mgName', bg).disabled = !!running;
      $$('[data-mv]', bg).forEach((b) => { if (running) b.disabled = true; });
      if (!job) return;
      $('#mgPct', bg).textContent = `${job.status === 'done' ? 100 : job.progress || 0}%`;
      $('#mgMsg', bg).textContent = uiMessage(job.message);
      $('#mgBar', bg).style.width = `${job.status === 'done' ? 100 : Math.max(2, job.progress || 0)}%`;
      const res = $('#mgResult', bg);
      res.hidden = !['done', 'error', 'cancelled'].includes(job.status);
      if (job.status === 'done') {
        const r = job.result || {};
        res.className = 'merge-result ok';
        res.innerHTML = uiTemplate`<div>${ic('check')}<b>Đã ghép xong:</b> ${esc((job.output || '').split(/[\\/]/).pop())}</div>
          <small>${r.clips || job.clips} clip · ${fmtDur(r.duration)} · ${r.w}×${r.h} · ${fmtSize(r.size)}${r.mode === 'copy' ? uiText(' · giữ nguyên chất lượng') : ''}</small>
          <div class="merge-result-acts"><button class="btn sm" data-mg="play">${ic('play')}Xem video</button>
          <button class="btn sm" data-mg="open">${ic('external')}Mở file</button><button class="btn sm" data-mg="reveal">${ic('folder-open')}Thư mục</button>
          <button class="btn sm ghost" data-mg="library">${ic('images')}Thư viện</button></div>`;
      } else if (job.status === 'error' || job.status === 'cancelled') {
        res.className = 'merge-result err';
        res.innerHTML = `<div>${ic(job.status === 'error' ? 'alert' : 'info')}${esc(uiMessage(job.message))}</div>`;
        $('[data-mg="start"]', bg).hidden = false;
        $('[data-mg="start"]', bg).disabled = st.clips.length < 2;
      }
      hydrateIcons(res);
    };
    bg._mergeUpdate = setRunning;
    if (data) renderList(); else {
      $('#mgSummary', bg).innerHTML = `<div class="merge-stats"><span><b>${S.merge.clips}</b> clip</span></div>`;
      $('.merge-name', bg).hidden = true;
    }
    setRunning(S.merge && (S.merge.status === 'running' || !data) ? S.merge : null);
    $('#mgList', bg).addEventListener('click', (e) => {
      const b = e.target.closest('[data-mv]'); if (!b || mergeRunning()) return;
      const i = +b.closest('.merge-row').dataset.i;
      if (b.dataset.mv === 'up' && i > 0) [st.clips[i - 1], st.clips[i]] = [st.clips[i], st.clips[i - 1]];
      if (b.dataset.mv === 'down' && i < st.clips.length - 1) [st.clips[i + 1], st.clips[i]] = [st.clips[i], st.clips[i + 1]];
      if (b.dataset.mv === 'remove') st.clips.splice(i, 1);
      renderList(); hydrateIcons($('#mgList', bg));
    });
    $('.merge-actions', bg).parentElement.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-mg]'); if (!b) return;
      const a = b.dataset.mg;
      const out = S.merge && S.merge.output;
      if (a === 'close') close();
      if (a === 'cancel') api('POST', '/api/merge/cancel').catch((err) => toast(err.message, 'error'));
      if (a === 'open' && out) openPath(out);
      if (a === 'reveal' && out) openPath(out, true);
      if (a === 'play' && out) openLightbox([{ path: out, kind: 'video', name: out.split(/[\\/]/).pop(), w: S.merge.result?.w, h: S.merge.result?.h, size: S.merge.result?.size, project: proj }], 0);
      if (a === 'library') { close(); showPage('library'); loadLibrary(); }
      if (a === 'start') {
        b.disabled = true;
        try {
          const r = await api('POST', '/api/merge', { project_id: S.project, task_ids: st.clips.map((c) => c.task_id), name: $('#mgName', bg).value.trim() || null });
          onMergeJob(r.job, true);
        } catch (err) { toast(err.message, 'error'); b.disabled = false; }
      }
    });
    hydrateIcons(bg);
  } });
}

function onMergeJob(job, quiet = false) {
  const prev = S.merge;
  S.merge = job;
  renderMergeButton();
  $$('.modal-bg.merge-dlg').forEach((m) => m._mergeUpdate && m._mergeUpdate(job));
  if (!job || quiet) return;
  const finished = prev && prev.status === 'running' && job.status !== 'running';
  if (finished && job.status === 'done') {
    toast(uiTemplate`Đã ghép xong ${job.clips} clip → ${(job.output || '').split(/[\\/]/).pop()}`, 'success', 6000);
    if (S.page === 'library') loadLibrary();
  }
}


/* ==================================================================== ACCOUNTS */
function proxyOptions(selected) {
  return uiTemplate`<option value="">— Không dùng proxy —</option>` + S.proxies.map((p) =>
    `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${p.status === 'dead' ? '✕ ' : p.status === 'ok' ? '● ' : '○ '}${esc(p.label)}${p.latency_ms ? ` (${p.latency_ms}ms)` : ''}</option>`).join('');
}

/* 1.9.6 — 2 hạn mức Muse (gói tuần + token bổ sung) và số video / ảnh tạo theo ngày */
function fmtTokens(n) {
  if (n == null || isNaN(n)) return '—';
  const units = [[1e9, uiText('tỷ'), 2], [1e6, uiText('triệu'), 1], [1e3, uiText('nghìn'), 1]];
  for (const [scale, unit, digits] of units) {
    if (Math.abs(n) >= scale) return (n / scale).toFixed(digits).replace(/\.?0+$/, '').replace('.', ',') + ' ' + unit;
  }
  return String(Math.round(n));
}
const fmtPct = (p) => (p == null ? '—' : (Math.round(p * 10) / 10).toString().replace('.', ',') + '%');
const fmtDay = (ts) => { if (!ts) return ''; const d = new Date(ts * 1000); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
function dailyLimit() { const n = Number(S.settings?.daily_video_limit); return isFinite(n) && n > 0 ? n : 0; }
function accRest(a) {
  const now = Date.now() / 1000;
  const v = a.vid_rest_until && a.vid_rest_until > now ? a.vid_rest_until : 0;
  const i = a.img_rest_until && a.img_rest_until > now ? a.img_rest_until : 0;
  return { video: v, image: i, any: v || i, probe: (a.vid_probe || a.img_probe) && !v && !i };
}
function quotaCellHtml(a) {
  const w = a.weekly_percent, tl = a.topup_left, tp = a.topup_percent;
  const api = w != null || tl != null;
  const out = !!a.quota_exhausted;
  const tip = [a.quota_text || '', out ? uiText('Hết token cả gói tuần lẫn token bổ sung — tool tự đọc lại hạn mức Muse 15 phút/lần khi còn tác vụ chờ') : ''].filter(Boolean).join(' · ');
  const when = a.weekly_reset_at ? uiText('Tuần đặt lại ') + fmtDay(a.weekly_reset_at) : a.quota_reset ? uiText('Đặt lại ') + esc(a.quota_reset) : '';
  const checked = a.quota_checked_at ? uiText('kiểm ') + fmtTime(a.quota_checked_at) : uiText('Chưa kiểm tra');
  if (!api) {
    const pct = a.quota_percent;
    return `<div class="quota ${out ? 'full' : pct >= 80 ? 'hot' : ''}" title="${esc(tip)}">
      <div class="q-top"><span>${pct == null ? '—' : Math.round(pct) + '%'}</span>${out ? uiText('<span class="q-out">HẾT</span>') : ''}</div>
      <div class="bar"><i style="width:${pct == null ? 0 : Math.min(100, pct)}%"></i></div>
      <small>${when || checked}</small></div>`;
  }
  const wHot = w != null && w >= 80;
  const tLeft = tl == null ? '—' : tl > 0 ? uiText('còn ') + fmtTokens(tl) : uiText('hết');
  return uiTemplate`<div class="quota q2 ${out ? 'full' : ''}" title="${esc(tip + (a.topup_total ? uiTemplate` · Token bổ sung: còn ${fmtTokens(tl)} / tổng ${fmtTokens(a.topup_total)}` : ''))}">
    <div class="q-line"><span>Tuần</span><b class="${w >= 100 ? 'q-zero' : ''}">${w >= 100 ? uiText('hết') : fmtPct(w)}</b></div>
    <div class="bar ${wHot ? 'hot' : ''}"><i style="width:${w == null ? 0 : Math.min(100, w)}%"></i></div>
    <div class="q-line"><span>Bổ sung</span><b class="${tl != null && tl <= 0 ? 'q-zero' : ''}">${tLeft}</b></div>
    <div class="bar topup"><i style="width:${tp == null ? 0 : Math.min(100, tp)}%"></i></div>
    <small>${out ? uiText('<span class="q-out">HẾT TOKEN</span> · ') : ''}${when || checked}</small>
  </div>`;
}
function usageCellHtml(a) {
  const u = a.usage || {};
  const lim = dailyLimit();
  const v24 = u.h24?.video || 0, vToday = u.today?.video || 0, iToday = u.today?.image || 0;
  const rest = accRest(a);
  const days = (u.days || []).map((d) => uiTemplate`${d.label}: ${d.video} video, ${d.image} ảnh`).join('\n');
  let state = '';
  const na = String(a.rest_note || '').startsWith('[không khả dụng]');   // 1.9.7: Muse báo TK không tạo được video ở khu vực này
  const chatRest = (S.engine?.chat_rest || {})[a.id];                    // 1.13.20: Muse không hiện khung chat
  if (chatRest !== undefined) {
    const until = +chatRest || 0;
    state = uiTemplate`<span class="rest-tag warn" title="Muse mở được nhưng không hiện khung chat ở tài khoản này (thường là màn hình chào / hỏi thông tin / bị chặn). Tool cho tài khoản nghỉ, các bước chat dùng tài khoản khác. Bấm Treo trình duyệt để xem Muse đang hiện gì; ảnh trang lúc lỗi ở thư mục data\debug (no_composer_*.png).">Không hiện khung chat${until * 1000 > Date.now() ? uiTemplate` · nghỉ tới ${fmtTime(until)}` : ''}</span>`
      + uiTemplate`<button class="link-btn" data-acc="clear_rest" title="Bỏ giờ nghỉ, cho tài khoản thử lại ngay">Thử ngay</button>`;
  } else if (rest.any) {
    state = (na ? uiTemplate`<span class="rest-tag na" title="${esc(String(a.rest_note).replace('[không khả dụng] ', ''))}">Muse báo không tạo được ${rest.video ? 'video' : uiText('ảnh')} (khu vực)</span>`
      : uiTemplate`<span class="rest-tag" title="${esc(a.rest_note || '')}">Nghỉ tới ${fmtTime(rest.video || rest.image)}${rest.video ? '' : uiText(' (ảnh)')}</span>`)
      + uiTemplate`<button class="link-btn" data-acc="clear_rest" title="Bỏ giờ nghỉ, cho tài khoản thử 1 tác vụ ngay (Muse còn chặn thì tool tự cho nghỉ lại)">Thử ngay</button>`;
  } else if (rest.probe) {
    state = uiText('<span class="rest-tag probe" title="Hết giờ nghỉ: tool thử 1 tác vụ, Muse cho tạo thì chạy lại đủ luồng">Đang thử lại</span>');
  } else if (lim && v24 > lim) {
    // 1.13.18: không còn dừng tài khoản — chỉ cảnh báo vượt mức (Muse có thể giới hạn tài khoản)
    state = uiTemplate`<span class="rest-tag warn" title="Đã tạo ${v24} video trong 24 giờ qua — vượt ${lim} (mức cảnh báo ở Cài đặt). Tool vẫn chạy tiếp; Muse có thể giới hạn tài khoản này.">Vượt ${lim}/24h</span>`;
  }
  return uiTemplate`<div class="usage" title="${esc(uiText('Video / ảnh tạo thành công 7 ngày gần nhất:\n') + days)}">
    <span><b>${vToday}</b> vid${iToday ? uiTemplate` · ${iToday} ảnh` : ''}</span>
    <small class="${lim && v24 >= lim * 0.9 ? 'hot' : ''}">24h: ${v24}${lim ? '/' + lim : ''}</small>
    ${state}
  </div>`;
}

function accRowHtml(a, idx) {
  const run = S.engine.per_account?.[a.id] || S.engine.per_account?.[String(a.id)] || { image: 0, video: 0 };
  const busy = S.engine.busy_ops?.[a.id] || S.engine.busy_ops?.[String(a.id)];
  const open = (S.engine.open_browsers || []).includes(a.id);
  const BUSY = { login: uiText('Đang đăng nhập'), check_cookie: uiText('Kiểm tra cookie'), refresh_cookie: uiText('Làm mới cookie'), check_quota: uiText('Kiểm tra hạn mức'), import_cookie: uiText('Nhập cookie'), clear_cookie: uiText('Xoá cookie'),
    hold: uiText('Đang treo trình duyệt'), hold_browser: uiText('Đang mở trình duyệt') };
  const held = busy === 'hold' || (S.engine.held_accounts || []).includes(a.id);
  const ck = { ok: uiText('Cookie tốt'), invalid: uiText('Chưa đăng nhập'), unknown: uiText('Chưa kiểm tra'), checking: uiText('Đang kiểm tra…') }[a.cookie_status] || a.cookie_status;
  const live = run.image + run.video;
  return uiTemplate`<div class="trow acc-grid acc-row" data-aid="${a.id}">
    <button class="toggle-use ${a.enabled ? 'on' : 'off'}" data-acc="toggle" title="Bật/tắt dùng tài khoản này">${ic(a.enabled ? 'check-circle' : 'power')}${a.enabled ? uiText('DÙNG') : uiText('TẮT')}</button>
    <label class="acc-pick stt" title="Chọn để xoá nhiều tài khoản"><input type="checkbox" data-accpick ${ACC_PICK.has(a.id) ? 'checked' : ''}><span>${idx + 1}</span></label>
    <div class="acc-ident">
      <input class="cell-edit acc-name-in" data-field="name" value="${esc(a.name)}" title="${esc(a.name)}">
      <input class="cell-edit email acc-email-in" data-field="email" value="${esc(a.email || '')}" placeholder="email@outlook.com" title="${esc(a.email || '')}">
    </div>
    <div class="thr">
      <label title="Số luồng tạo ảnh">${ic('image')}<input type="number" min="0" max="1000" data-field="img_threads" value="${a.img_threads}"></label>
      <label title="Số luồng tạo video">${ic('video')}<input type="number" min="0" max="1000" data-field="vid_threads" value="${a.vid_threads}"></label>
    </div>
    <div class="proxy-cell">
      <select class="input xs select" data-field="proxy_id">${proxyOptions(a.proxy_id)}</select>
      ${a.proxy_id ? uiTemplate`<button class="icon-btn sm" data-acc="test_proxy" title="Kiểm tra proxy">${ic('zap')}</button>` : ''}
    </div>
    ${quotaCellHtml(a)}
    <div class="cookie">
      <span class="badge ${a.cookie_status}">${ck}</span>
      <small>${a.cookie_checked_at ? `${a.cookie_count} cookie · ${fmtTime(a.cookie_checked_at)}` : uiText('Bấm Login để đăng nhập')}</small>
    </div>
    <div class="acc-activity">
      ${usageCellHtml(a)}
      <div class="stats">
        <span class="ok" title="Tác vụ thành công">✓ ${a.stats_done}</span>
        <span class="er" title="Tác vụ lỗi">✕ ${a.stats_error}</span>
        ${busy ? `<span class="busy-tag ${held ? 'held' : ''}" ${held ? uiText('title="Tài khoản tạm không nhận tác vụ mới cho tới khi bạn đóng cửa sổ Chrome hoặc bấm Thả trình duyệt"') : ''}>${BUSY[busy] || busy}</span>${held && live ? uiTemplate`<span class="live">▶ ${live} luồng</span>` : ''}` : held ? `<span class="busy-tag held" ${uiText('title="Tài khoản tạm không nhận tác vụ mới cho tới khi bạn đóng cửa sổ Chrome hoặc bấm Thả trình duyệt"')}>${BUSY.hold}</span>${live ? uiTemplate`<span class="live">▶ ${live} luồng</span>` : ''}` : live ? uiTemplate`<span class="live">▶ ${live} luồng</span>` : open ? uiText('<span class="open-tag">● Đang mở</span>') : ''}
      </div>
    </div>
    <div class="acc-acts">
      <button class="tile blue" data-acc="check_quota" ${busy ? 'disabled' : ''} title="Kiểm tra hạn mức Muse">${ic('gauge')}<span class="tl">Hạn mức</span></button>
      <button class="tile amber" data-acc="cookie" title="Nhập / xuất / xoá cookie">${ic('key')}<span class="tl">Cookie</span></button>
      <button class="tile violet" data-acc="login" ${busy ? 'disabled' : ''} title="Tự đăng nhập: điền email/mật khẩu, lấy OTP từ hộp thư nếu đã bật; nếu thiếu dữ liệu thì mở cửa sổ để nhập tay">${ic('login')}<span class="tl">Auto Login</span></button>
      ${held ? uiTemplate`<button class="tile teal on" data-acc="release" title="Đóng cửa sổ Chrome đang treo — tài khoản nhận tác vụ lại bình thường">${ic('square')}<span class="tl-hold">Thả</span></button>`
        : uiTemplate`<button class="tile teal" data-acc="hold" ${busy ? 'disabled' : ''} title="Mở Chrome của tài khoản này (đúng profile + proxy) và GIỮ MỞ để bạn tự kiểm tra / dùng tài khoản. Trong lúc treo, tài khoản tạm không nhận tác vụ mới. Đóng cửa sổ Chrome hoặc bấm Thả trình duyệt để dùng lại.">${ic('external')}<span class="tl-hold">Treo</span></button>`}
      <button class="tile red" data-acc="delete" title="Xoá tài khoản">${ic('trash')}<span class="tl">Xoá</span></button>
    </div>
  </div>`;
}

function renderAccProxyBadges() {
  const accEl = $('#accTabCount');
  if (accEl) accEl.textContent = String(S.accounts.length);
  const pxEl = $('#proxyTabCount');
  if (pxEl) {
    const total = S.proxies.length;
    const alive = S.proxies.filter((p) => p.status === 'ok').length;
    const dead = S.proxies.filter((p) => p.status === 'dead').length;
    pxEl.textContent = total ? uiTemplate`${total} · ${alive} sống` : '0';
    pxEl.classList.toggle('ok', total > 0 && alive > 0);
    pxEl.classList.toggle('bad', total > 0 && alive === 0 && dead > 0);
  }
}

function renderAccSummary() {
  const el = $('#accSummary'); if (!el) return;
  const en = S.accounts.filter((a) => a.enabled);
  const totalPx = S.proxies.length;
  const alivePx = S.proxies.filter((p) => p.status === 'ok').length;
  const deadPx = S.proxies.filter((p) => p.status === 'dead').length;
  if (!S.accounts.length && !totalPx) { el.innerHTML = ''; return; }
  let left = '';
  if (S.accounts.length) {
    const sum = (f) => en.reduce((t, a) => t + (f(a) || 0), 0);
    const vToday = sum((a) => a.usage?.today?.video), iToday = sum((a) => a.usage?.today?.image), v24 = sum((a) => a.usage?.h24?.video);
    const known = en.filter((a) => a.topup_left != null);
    const tokens = known.reduce((t, a) => t + Math.max(0, a.topup_left || 0), 0);
    const weeklyLeft = en.filter((a) => a.weekly_percent != null && a.weekly_percent < 100 && !a.quota_exhausted).length;
    const resting = en.filter((a) => accRest(a).any).length;
    const out = en.filter((a) => a.quota_exhausted).length;
    const lim = dailyLimit();
    left = uiTemplate`<span><b>${vToday}</b> video · ${iToday} ảnh hôm nay</span><span>24 giờ qua: <b>${v24}</b> video</span>`
      + (known.length ? uiTemplate`<span title="Cộng token bổ sung còn lại của ${known.length} tài khoản đang bật đã kiểm tra hạn mức">Token bổ sung còn: <b>${fmtTokens(tokens)}</b></span>` : '')
      + (known.length ? uiTemplate`<span>${weeklyLeft}/${en.length} TK còn gói tuần</span>` : '')
      + (resting ? uiTemplate`<span class="warn">${resting} TK đang nghỉ giới hạn ngày</span>` : '')
      + (out ? uiTemplate`<span class="bad">${out} TK hết token</span>` : '')
      + uiTemplate`<span class="muted" title="Cảnh báo khi vượt ${lim ? lim + uiText(' video/24 giờ mỗi TK (không dừng TK)') : uiText('tắt')}">Cảnh báo: ${lim ? lim + '/24h' : uiText('tắt')}</span>`;
  }
  const pxDot = totalPx ? (alivePx > 0 ? 'ok' : deadPx > 0 ? 'bad' : 'muted') : 'muted';
  const right = totalPx
    ? `<div class="acc-summary-px">
        <button type="button" class="px-stat-link" data-open-proxy-tab title="${esc(uiText('Chuyển sang tab Proxy'))}">
          <span class="px-dot ${pxDot}"></span>
          <span>${uiTemplate`Proxy: ${alivePx}/${totalPx} hoạt động`}${deadPx ? ` <b class="bad">${uiTemplate`· ${deadPx} chết`}</b>` : ''}</span>
        </button>
        ${S.accounts.length ? `<button type="button" class="btn xs" id="btnQuickProxyAssign">${ic('link')}${uiText('Tự gán Proxy')}</button>` : ''}
      </div>`
    : `<div class="acc-summary-px"><button type="button" class="px-stat-link muted" data-open-proxy-tab><span class="px-dot muted"></span><span>${uiText('Chưa có proxy')}</span></button></div>`;
  el.innerHTML = `<div class="acc-summary-main">${left}</div>${right}`;
}

// 1.12.5: tích chọn nhiều tài khoản → Xoá đã chọn / Xoá tất cả (khách thêm vài chục TK, xoá từng cái quá mệt)
const ACC_PICK = new Set();

function renderAccPick() {
  for (const id of [...ACC_PICK]) if (!S.accounts.some((a) => a.id === id)) ACC_PICK.delete(id);
  const n = ACC_PICK.size;
  const btn = $('#btnAccDelSel');
  if (btn) { btn.hidden = !n; $('#accDelSelText').textContent = uiTemplate`Xoá ${n} đã chọn`; }
  const all = $('#accPickAll');
  if (all) { all.checked = !!n && n === S.accounts.length; all.indeterminate = !!n && n < S.accounts.length; }
  const del = $('#btnAccDelAll');
  if (del) del.hidden = !S.accounts.length;
}

async function deleteAccounts(ids, all) {
  const n = all ? S.accounts.length : ids.length;
  if (!n) return;
  const running = S.accounts.filter((a) => (all || ids.includes(a.id))
    && ((S.engine.per_account?.[a.id] || S.engine.per_account?.[String(a.id)] || {}).image
      || (S.engine.per_account?.[a.id] || S.engine.per_account?.[String(a.id)] || {}).video)).length;
  const msg = (all ? uiTemplate`Xoá <b>toàn bộ ${n} tài khoản</b>?` : uiTemplate`Xoá <b>${n} tài khoản</b> đã chọn?`)
    + (running ? uiTemplate`<br>${running} tài khoản đang chạy tác vụ — các tác vụ đó sẽ bị dừng và xếp lại cho tài khoản khác.` : '')
    + uiText('<br><small>Không hoàn tác được — thêm lại tài khoản thì phải Login lại.</small>');
  if (!await confirmDialog(msg, { danger: true, ok: all ? uiText('Xoá tất cả') : uiText('Xoá') })) return;
  try {
    const r = await api('POST', '/api/accounts/action', all ? { action: 'delete', all: true } : { action: 'delete', ids });
    ACC_PICK.clear();
    toast(uiTemplate`Đã xoá ${r.count} tài khoản`, 'success');
  } catch (e) { toast(e.message, 'error'); }
  renderAccPick();
}

function renderAccounts() {
  const body = $('#accBody');
  if (body.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]),select')) { pendingAccRender = true; return; }
  renderAccProxyBadges();
  renderAccSummary();
  body.innerHTML = S.accounts.map(accRowHtml).join('');
  renderAccPick();
  $('#accEmpty').classList.toggle('show', !S.accounts.length);
  const thead = $('#accPaneAccounts .thead');
  if (thead) thead.style.display = S.accounts.length ? '' : 'none';
  renderStatusAccounts();
}
let pendingAccRender = false;
const scheduleAccounts = debounce(renderAccounts, 120);

function renderStatusAccounts() {
  const en = S.accounts.filter((a) => a.enabled);
  const ok = en.filter((a) => a.cookie_status === 'ok').length;
  const pxAlive = S.proxies.filter((p) => p.status === 'ok').length;
  const pxPart = S.proxies.length ? uiTemplate` · ${pxAlive} proxy sống` : '';
  $('#sbAccounts').textContent = S.accounts.length ? uiTemplate`${en.length} TK bật · ${ok} cookie tốt` + pxPart : (S.proxies.length ? uiTemplate`Chưa có tài khoản · ${pxAlive} proxy sống` : uiText('Chưa có tài khoản'));
}

async function patchAccount(id, data) {
  try {
    const a = await api('PATCH', `/api/accounts/${id}`, data);
    const i = S.accounts.findIndex((x) => x.id === id);
    if (i >= 0) S.accounts[i] = a;
    renderStatusAccounts();
    return a;
  } catch (e) { toast(e.message, 'error'); scheduleAccounts(); return null; }
}

async function accountAction(id, action, extra = {}) {
  try { return await api('POST', `/api/accounts/${id}/action`, { action, ...extra }); }
  catch (e) { toast(e.message, 'error'); return null; }
}

const UI = {
  usageModal() {
    // 1.9.6: thống kê video / ảnh tạo thành công 7 ngày của từng tài khoản + 2 hạn mức Muse
    const accs = S.accounts;
    if (!accs.length) return toast(uiText('Chưa có tài khoản'), 'warn');
    const days = (accs.find((a) => a.usage?.days?.length)?.usage.days || []).map((d) => d.label);
    const lim = dailyLimit();
    const tot = days.map((_, i) => accs.reduce((t, a) => t + (a.usage?.days?.[i]?.video || 0), 0));
    const row = (a) => {
      const u = a.usage || {};
      const rest = accRest(a);
      const v24 = u.h24?.video || 0;
      return `<tr>
        <td class="nm">${esc(a.name)}${a.enabled ? '' : uiText(' <small class="muted">(tắt)</small>')}</td>
        ${(u.days || []).map((d, i) => uiTemplate`<td class="${i === 0 ? 'today' : ''}" title="${d.image} ảnh">${d.video || ''}</td>`).join('')}
        <td class="${lim && v24 >= lim ? 'bad' : ''}"><b>${v24}</b>${lim ? '/' + lim : ''}</td>
        <td>${a.weekly_percent == null ? '—' : a.weekly_percent >= 100 ? uiText('hết') : fmtPct(a.weekly_percent)}</td>
        <td>${a.topup_left == null ? '—' : fmtTokens(a.topup_left)}</td>
        <td>${a.quota_exhausted ? uiText('<span class="bad">Hết token</span>') : rest.any ? uiTemplate`<span class="warn">Nghỉ tới ${fmtTime(rest.video || rest.image)}</span>` : rest.probe ? uiText('Đang thử lại') : uiText('Sẵn sàng')}</td>
      </tr>`;
    };
    openModal({
      title: uiText('Thống kê tạo video theo ngày'), icon: 'chart', wide: true,
      body: uiTemplate`<p class="muted" style="margin:0 0 10px">Số video tạo <b>thành công</b> mỗi ngày (di chuột vào ô để xem số ảnh). Muse giới hạn mỗi tài khoản khoảng 200 video / 24 giờ (cuốn chiếu). Gói tuần = % đã dùng; Bổ sung còn = token bổ sung còn lại — đọc từ Muse › Cài đặt › Mức sử dụng, bấm <b>Kiểm tra hạn mức</b> để cập nhật.</p>
        <div class="usage-table-wrap"><table class="usage-table">
          <thead><tr><th>Tài khoản</th>${days.map((d, i) => `<th>${i === 0 ? uiText('Hôm nay') : d}</th>`).join('')}<th>24 giờ</th><th>Gói tuần</th><th>Bổ sung còn</th><th>Trạng thái</th></tr></thead>
          <tbody>${accs.map(row).join('')}</tbody>
          <tfoot><tr><td>Tổng</td>${tot.map((n) => `<td><b>${n}</b></td>`).join('')}<td><b>${accs.reduce((t, a) => t + (a.usage?.h24?.video || 0), 0)}</b></td><td></td><td><b>${fmtTokens(accs.reduce((t, a) => t + Math.max(0, a.topup_left || 0), 0))}</b></td><td></td></tr></tfoot>
        </table></div>`,
      foot: [{ label: uiText('Kiểm tra hạn mức tất cả'), icon: 'gauge', onClick: () => { api('POST', '/api/accounts/action', { action: 'check_quota' }); toast(uiText('Đang kiểm tra hạn mức tất cả tài khoản…'), 'info'); } }, { label: uiText('Đóng'), cls: 'primary' }],
    });
  },
  addAccount() {
    let tab = 'one';
    openModal({
      title: uiText('Thêm tài khoản Muse'), icon: 'users', wide: true,
      body: uiTemplate`
        <div class="seg seg-sm tabs" id="aaTabs"><button data-t="one" class="on">Một tài khoản</button><button data-t="bulk">Nhiều tài khoản</button></div>
        <div id="aaOne">
          <div class="two">
            <label class="row-field"><span>Tên hiển thị</span><input class="input" id="aaName" placeholder="Tài khoản ${S.accounts.length + 1}"></label>
            <label class="row-field"><span>Email (tuỳ chọn)</span><input class="input" id="aaEmail" placeholder="email@outlook.com"></label>
            <label class="row-field"><span>Mật khẩu (tuỳ chọn — để Auto Login tự điền)</span><input class="input" id="aaPass" type="password"></label>
            <label class="row-field"><span>Proxy</span><select class="input select" id="aaProxy">${proxyOptions(null)}</select></label>
            <label class="row-field"><span>Luồng ảnh</span><input class="input" id="aaImg" type="number" value="5" min="0" max="1000"></label>
            <label class="row-field"><span>Luồng video</span><input class="input" id="aaVid" type="number" value="5" min="0" max="1000"></label>
          </div>
          <label class="row-field"><span>Dùng profile Chrome đã đăng nhập sẵn (tuỳ chọn, vd thư mục <code>.muse-profile</code> của Muse-Chat-MCP)</span><input class="input mono" id="aaProfile" placeholder="Để trống = tool tự tạo profile riêng"></label>
        </div>
        <div id="aaBulk" style="display:none">
          <label class="row-field"><span>Mỗi dòng 1 tài khoản: <code>email|mật khẩu|proxy</code> (mật khẩu, proxy không bắt buộc)</span>
            <textarea class="input mono" id="aaBulkText" rows="8" placeholder="abc@outlook.com|matkhau|1.2.3.4:8080:user:pass&#10;xyz@outlook.com&#10;Tài khoản phụ"></textarea></label>
        </div>
        <p class="hint">Sau khi thêm, bấm <b>Auto Login</b>. Nếu đã nhập email + mật khẩu, tool tự điền và lấy OTP; nếu chưa có mật khẩu, cửa sổ vẫn mở để anh nhập thủ công. Phiên đăng nhập được lưu trong profile riêng.</p>`,
      foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, {
        label: uiText('Thêm'), cls: 'primary-alt', icon: 'plus', onClick: async (el) => {
          if (tab === 'bulk') {
            const text = $('#aaBulkText', el).value.trim();
            if (!text) throw new Error(uiText('Chưa nhập danh sách'));
            await api('POST', '/api/accounts', { bulk: text });
          } else {
            await api('POST', '/api/accounts', {
              name: $('#aaName', el).value.trim(), email: $('#aaEmail', el).value.trim(), password: $('#aaPass', el).value,
              proxy_id: $('#aaProxy', el).value || null, img_threads: +$('#aaImg', el).value, vid_threads: +$('#aaVid', el).value,
              profile_path: $('#aaProfile', el).value.trim(),
            });
          }
        },
      }],
      onOpen: (el) => {
        $('#aaTabs', el).onclick = (e) => {
          const b = e.target.closest('button'); if (!b) return;
          tab = b.dataset.t;
          $$('#aaTabs button', el).forEach((x) => x.classList.toggle('on', x === b));
          $('#aaOne', el).style.display = tab === 'one' ? '' : 'none';
          $('#aaBulk', el).style.display = tab === 'bulk' ? '' : 'none';
        };
      },
    });
  },

  cookieModal(a) {
    openModal({
      title: `Cookie — ${a.name}`, icon: 'key', wide: true,
      body: uiTemplate`
        <details class="ck-guide" open>
          <summary>Hướng dẫn lấy cookie <b>muse.ai</b> để đăng nhập (3 bước)</summary>
          <ol>
            <li>Mở Chrome thường và đăng nhập sẵn vào <b>https://muse.ai/</b> (tới màn hình chat).</li>
            <li>Cài tiện ích <b>Cookie-Editor</b> (Chrome Web Store) → mở tiện ích tại trang <b>muse.ai</b> → bấm <b>Export</b> → chọn <b>JSON</b> (tải file <code>.json</code> về máy hoặc tự copy).</li>
            <li>Bấm <b>Chọn file (.json / .txt)</b> bên dưới (hoặc kéo-thả file / dán trực tiếp) → bấm <b>Nhập cookie</b> → bấm <b>Kiểm tra</b> để xác nhận <b>Cookie tốt</b>.</li>
          </ol>
          <div class="ck-guide-tip">Hoặc không cần lấy cookie: đóng hộp thoại này và bấm nút <b>Auto Login</b> ở dòng tài khoản để đăng nhập trực tiếp trong cửa sổ Chrome của tool.</div>
        </details>
        <div class="ck-file-bar">
          <input type="file" id="ckFileInput" accept=".json,.txt,application/json,text/plain" hidden>
          <button type="button" class="btn xs primary-alt" id="ckPickFile">${ic('upload')}Chọn file (.json / .txt)</button>
          <span class="ck-file-name muted" id="ckFileName">Hoặc kéo-thả file .json / .txt vào ô bên dưới, hoặc dán trực tiếp</span>
        </div>
        <textarea class="input mono" id="ckText" rows="8" placeholder='[{"name":"...","value":"...","domain":".muse.ai"}]'></textarea>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn xs" id="ckExport">${ic('download')}Xuất cookie hiện tại</button>
          <button class="btn xs" id="ckCheck">${ic('shield')}Kiểm tra</button>
          <button class="btn xs" id="ckRefresh">${ic('refresh')}Làm mới</button>
          <button class="btn xs danger" id="ckClear">${ic('trash')}Xoá cookie</button>
        </div>
        <div class="row-field" style="margin:18px 0 0"><span>Profile Chrome (nâng cao) — để trống để dùng profile tool tự tạo</span>
          <div class="input-group"><input class="input mono" id="ckProfile" value="" placeholder="Nhập đường dẫn mới nếu muốn thay đổi"><button class="btn xs" id="ckProfileSave">${ic('check')}Lưu</button></div>
        </div>`,
      foot: [{ label: uiText('Đóng'), cls: 'ghost' }, {
        label: uiText('Nhập cookie'), cls: 'primary', icon: 'check', onClick: async (el) => {
          const text = $('#ckText', el).value.trim();
          if (!text) throw new Error(uiText('Chưa chọn file hoặc dán cookie'));
          const r = await api('POST', `/api/accounts/${a.id}/action`, { action: 'import_cookie', cookies: text });
          toast(r && r.ok ? uiTemplate`Đã nhập ${r.count} cookie — bấm Kiểm tra để xác nhận đăng nhập` : uiText('Đã nhập nhưng chưa đăng nhập được — cookie có thể hết hạn'), r && r.ok ? 'success' : 'warn', 4500);
        },
      }],
      onOpen: (el) => {
        const loadCookieFile = async (file) => {
          if (!file) return;
          try {
            const txt = (await file.text()).trim();
            if (!txt) { toast(uiText('File cookie đang trống'), 'warn'); return; }
            $('#ckText', el).value = txt;
            const nameEl = $('#ckFileName', el);
            if (nameEl) { nameEl.textContent = file.name; nameEl.classList.remove('muted'); }
            toast(uiTemplate`Đã đọc file ${file.name} — bấm Nhập cookie để lưu`, 'info', 3000);
          } catch (err) { toast(err.message || uiText('Không đọc được file'), 'error'); }
        };
        $('#ckPickFile', el).onclick = () => { const f = $('#ckFileInput', el); f.value = ''; f.click(); };
        $('#ckFileInput', el).onchange = (e) => loadCookieFile(e.target.files?.[0]);
        const ta = $('#ckText', el);
        ['dragenter', 'dragover'].forEach((ev) => ta.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); ta.classList.add('drag'); }));
        ['dragleave', 'drop'].forEach((ev) => ta.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); ta.classList.remove('drag'); }));
        ta.addEventListener('drop', (e) => loadCookieFile(e.dataTransfer?.files?.[0]));
        $('#ckExport', el).onclick = async () => {
          const res = await accountAction(a.id, 'export_cookie');
          const list = Array.isArray(res) ? res : (res && Array.isArray(res.cookies) ? res.cookies : null);
          if (list) {
            const txt = JSON.stringify(list, null, 2);
            $('#ckText', el).value = txt;
            navigator.clipboard.writeText(txt).then(() => toast(uiTemplate`Đã xuất ${list.length} cookie & copy vào clipboard`, 'success')).catch(() => toast(uiTemplate`Đã xuất ${list.length} cookie`, 'success'));
          }
        };
        $('#ckProfileSave', el).onclick = async () => {
          const profile = $('#ckProfile', el).value.trim();
          if (!profile) { toast(uiText('Nhập đường dẫn mới trước khi lưu'), 'warn'); return; }
          const r = await patchAccount(a.id, { profile_path: profile });
          if (r) toast(uiText('Đã lưu profile — áp dụng ở lần mở trình duyệt tiếp theo'), 'success');
        };
        $('#ckCheck', el).onclick = () => { accountAction(a.id, 'check_cookie'); toast(uiText('Đang kiểm tra cookie…'), 'info', 1800); };
        $('#ckRefresh', el).onclick = () => { accountAction(a.id, 'refresh_cookie'); toast(uiText('Đang làm mới cookie…'), 'info', 1800); };
        $('#ckClear', el).onclick = async () => {
          if (await confirmDialog(uiText('Xoá toàn bộ cookie (đăng xuất) của tài khoản này?'), { danger: true, ok: uiText('Xoá') })) accountAction(a.id, 'clear_cookie');
        };
      },
    });
  },
};
window.UI = UI;

/* ==================================================================== PROXIES */
function renderProxies() {
  const usedBy = {};
  S.accounts.forEach((a) => { if (a.proxy_id) (usedBy[a.proxy_id] = usedBy[a.proxy_id] || []).push(a.name); });
  const ST = { ok: uiText('Hoạt động'), dead: uiText('Chết'), unknown: uiText('Chưa kiểm tra'), checking: uiText('Đang kiểm tra…') };
  $('#proxyBody').innerHTML = S.proxies.map((p) => uiTemplate`
    <div class="trow proxy-grid" data-pid="${p.id}">
      <b class="ellipsis">${esc(p.name || '')}</b>
      <span class="mono ellipsis" title="${esc(p.scheme)}://${esc(p.host)}:${p.port}">${esc(p.scheme)}://${esc(p.host)}:${p.port}${p.username ? ` <span class="muted">(${esc(p.username.slice(0, 8))}…)</span>` : (p.has_auth || p.has_password) ? ` <span class="muted">(auth)</span>` : ''}</span>
      <span class="badge ${p.status}">${ST[p.status] || p.status}</span>
      <span class="mono">${esc(p.ip || '—')}</span>
      <span class="mono">${p.latency_ms != null ? p.latency_ms + ' ms' : '—'}</span>
      <span class="ellipsis" title="${esc((usedBy[p.id] || []).join(', '))}">${(usedBy[p.id] || []).length ? uiTemplate`${(usedBy[p.id] || []).length} TK` : '<span class="muted">—</span>'}</span>
      <div class="tacts"><button class="icon-btn sm" data-px="test" title="Kiểm tra">${ic('zap')}</button><button class="icon-btn sm danger" data-px="delete" title="Xoá">${ic('trash')}</button></div>
    </div>`).join('');
  $('#proxyEmpty').classList.toggle('show', !S.proxies.length);
  renderAccProxyBadges();
  renderAccSummary();
  renderStatusAccounts();
}

/* ==================================================================== SETTINGS */
function selectSettingsTab(tab) {
  const nav = $('#settingsNav');
  if (!nav) return;
  if (!tab || !nav.querySelector(`.settings-nav-item[data-stab="${tab}"]`)) tab = 'general';
  S.settingsTab = tab;
  store.set('settings_tab', tab);
  const search = $('#settingsSearch');
  if (search && search.value) { search.value = ''; filterSettings(''); }
  $$('#settingsNav .settings-nav-item').forEach((b) => b.classList.toggle('on', b.dataset.stab === tab));
  $$('#settingsForm .settings-pane').forEach((p) => p.classList.toggle('on', p.dataset.spane === tab));
  if (tab === 'accounts') setAccSubtab(S.accSubtab || store.get('acc_subtab', 'accounts'));
  if (tab === 'codex') { loadPlugins(); loadCodexJobs(); }
  syncSettingsControls();
  const sc = $('#settingsForm');
  if (sc) sc.scrollTop = 0;
}
function normalizeSearchText(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}
function filterSettings(raw) {
  const form = $('#settingsForm');
  if (!form) return;
  const q = normalizeSearchText(raw).trim();
  form.classList.toggle('searching', !!q);
  let hits = 0;
  $$('#settingsForm .settings-pane').forEach((pane) => {
    if (!q) {
      pane.classList.remove('search-match');
      pane.hidden = false;
      pane.style.display = '';
      $$('.settings-card', pane).forEach((c) => { c.hidden = false; });
      return;
    }
    const cards = $$('.settings-card', pane);
    let paneHas = false;
    if (cards.length) {
      cards.forEach((card) => {
        const text = normalizeSearchText(card.textContent);
        const ok = text.includes(q);
        card.hidden = !ok;
        if (ok) paneHas = true;
      });
    } else {
      const hay = normalizeSearchText((pane.dataset.searchKeywords || '') + ' ' + pane.textContent);
      paneHas = hay.includes(q);
    }
    pane.classList.toggle('search-match', paneHas);
    pane.hidden = !paneHas;
    pane.style.display = paneHas ? '' : 'none';
    if (paneHas) hits += 1;
  });
  const empty = $('#settingsSearchEmpty');
  if (empty) empty.hidden = !q || hits > 0;
}
function syncSettingsControls() {
  $$('#settingsForm .settings-seg[data-seg-for]').forEach((seg) => {
    const sel = $(`#settingsForm [data-s="${seg.dataset.segFor}"]`);
    if (!sel) return;
    $$('button[data-val]', seg).forEach((b) => b.classList.toggle('on', b.dataset.val === sel.value));
  });
  const raceOn = !!$('#settingsForm [data-s="race_tail"]')?.checked;
  $('#raceCopiesRow')?.classList.toggle('is-dimmed', !raceOn);
  const otpOn = !!$('#settingsForm [data-s="mail_otp_enabled"]')?.checked;
  $('#mailOtpFields')?.classList.toggle('is-dimmed', !otpOn);
  let dirty = 0;
  if (S.settings && Object.keys(S.settings).length) {
    $$('#settingsForm [data-s]').forEach((el) => {
      const k = el.dataset.s;
      if (k === 'app_url') return;
      const cur = el.type === 'checkbox' ? !!el.checked : String(el.value ?? '');
      const saved = el.type === 'checkbox' ? !!S.settings[k] : String(S.settings[k] ?? '');
      if (cur !== saved) dirty += 1;
    });
  }
  const bar = $('#settingsFloatBar');
  const badge = $('#settingsDirtyBadge');
  const txt = $('#settingsFloatText');
  if (bar) bar.hidden = dirty === 0;
  if (badge) badge.hidden = dirty === 0;
  if (txt && dirty > 0) txt.textContent = uiTemplate`Có ${dirty} thay đổi chưa lưu`;
  const saveBtn = $('#btnSettingsSave');
  if (saveBtn) {
    const autoSaveTab = S.settingsTab === 'accounts' || S.settingsTab === 'codex';
    saveBtn.hidden = autoSaveTab && dirty === 0;
  }
}
function fillSettings() {
  $$('[data-s]').forEach((el) => {
    const v = el.dataset.s === 'app_url' ? 'https://muse.ai/' : S.settings[el.dataset.s];
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
  });
  syncSettingsControls();
  if ($('#vtInfo') && !fillSettings.vt) { fillSettings.vt = 1; api('GET', '/api/voicetube?check=1').then(vtInfo).catch(() => {}); }
  if ($('#spAffInfo') && !fillSettings.sp) { fillSettings.sp = 1; api('GET', '/api/shopee-aff?check=1').then(spAffInfo).catch(() => {}); }
  if ($('#mcpOn') && !fillSettings.mcp) { fillSettings.mcp = 1; api('GET', '/api/mcp').then(mcpInfo).catch(() => {}); }
}
/* 1.13.17 — Kết nối AI: Claude / Codex / Antigravity điều khiển tool qua MCP (http://127.0.0.1:<cổng>/mcp + mã) */
function mcpInfo(r) {
  if (!r || !$('#mcpOn')) return;
  $('#mcpOn').checked = !!r.enabled;
  $('#mcpBox').hidden = !r.enabled;
  if (r.enabled) {
    $('#mcpClaude').value = r.claude || ''; $('#mcpCodexEnv').value = r.codex_env || ''; $('#mcpCodex').value = r.codex || '';
    $('#mcpUrl').value = r.url || ''; $('#mcpToken').value = r.token || '';
  }
  $('#mcpInfo').textContent = r.enabled ? uiTemplate`${r.tools} công cụ · đã được gọi ${r.calls || 0} lần${r.last_tool ? uiTemplate` · lần cuối: ${r.last_tool}` : ''}` : '';
}
/* 1.13.11 — khoá Shopee Affiliate Open API: dán link sản phẩm là tool tự lấy (không cần nút Lấy SP) */
function spAffInfo(r) {
  const el = $('#spAffInfo'); if (!el || !r) return;
  S.spAff = r;
  el.textContent = r.has_key ? uiTemplate`Đã lưu khoá (AppID ${r.app_id || ''})${r.error ? uiTemplate` · lỗi: ${r.error}` : uiText(' · dán link Shopee là tool tự lấy sản phẩm')}` : uiText('Chưa nhập khoá');
  el.classList.toggle('warn-text', !!r.error);
}
function vtInfo(r) {
  const el = $('#vtInfo'); if (!el || !r) return;
  S.vt = r;
  const ready = !!(r.ready || r.has_key);
  const count = Number(r.voice_count || 0);
  const accs = Number(r.accounts || 0);
  el.textContent = ready
    ? (count > 0
      ? uiTemplate`Sẵn sàng · ${count.toLocaleString(MuseI18n.locale)} giọng Muse đã đồng bộ (${accs} tài khoản)`
      : uiTemplate`Đã có ${accs} tài khoản Muse — bấm "Đồng bộ kho giọng Muse" để tải danh sách giọng`)
    : uiText('Chưa có tài khoản Muse nào được bật — vào tab Tài khoản để thêm & đăng nhập');
  el.classList.toggle('warn-text', !ready || !!r.error);
}

/* Studio Muse Voice Selector */
function studioVoiceLoadSaved() {
  try {
    const raw = store.get('studioVoice', null);
    if (raw && typeof raw === 'object' && raw.id) return raw;
  } catch {}
  return null;
}
function studioVoiceValue() {
  const v = S.studioVoice || studioVoiceLoadSaved();
  if (!v || !v.id) return { voice: '', voice_name: '' };
  return { voice: String(v.id), voice_name: String(v.name || v.id) };
}
function studioVoice2LoadSaved() {
  try {
    const raw = store.get('studioVoice2', null);
    if (raw && typeof raw === 'object' && raw.id) return raw;
  } catch {}
  return null;
}
function studioVoice2Value() {
  const v = S.studioVoice2 || studioVoice2LoadSaved();
  if (!v || !v.id) return { voice2: '', voice2_name: '' };
  return { voice2: String(v.id), voice2_name: String(v.name || v.id) };
}
function renderStudioVoice2() {
  const lbl = $('#studioVoice2Label');
  if (!lbl) return;
  if (S.studioVoice2 === undefined) S.studioVoice2 = studioVoice2LoadSaved();
  const v = S.studioVoice2;
  const prevBtn = $('#btnStudioVoice2Preview');
  const clearBtn = $('#btnStudioVoice2Clear');
  if (v && v.id) {
    const meta = [v.gender_label || v.gender, v.accent, v.tone].filter(Boolean).join(' · ');
    lbl.classList.remove('empty');
    lbl.innerHTML = `<b>${esc(v.name || v.id)}</b>${meta ? ` <span class="muted">(${esc(meta)})</span>` : ''}<code>${esc(v.id)}</code>`;
    if (prevBtn) prevBtn.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
  } else {
    lbl.classList.add('empty');
    lbl.textContent = uiText('Chưa chọn giọng Người 2');
    if (prevBtn) prevBtn.hidden = true;
    if (clearBtn) clearBtn.hidden = true;
  }
}
function renderStudioVoice() {
  const lbl = $('#studioVoiceLabel');
  if (!lbl) return;
  if (S.studioVoice === undefined) S.studioVoice = studioVoiceLoadSaved();
  const v = S.studioVoice;
  const prevBtn = $('#btnStudioVoicePreview');
  const clearBtn = $('#btnStudioVoiceClear');
  if (v && v.id) {
    const meta = [v.gender_label || v.gender, v.accent, v.tone].filter(Boolean).join(' · ');
    lbl.classList.remove('empty');
    lbl.innerHTML = `<b>${esc(v.name || v.id)}</b>${meta ? ` <span class="muted">(${esc(meta)})</span>` : ''}<code>${esc(v.id)}</code>`;
    if (prevBtn) prevBtn.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
  } else {
    lbl.classList.add('empty');
    lbl.textContent = uiText('Không chọn giọng (Muse tự chọn)');
    if (prevBtn) prevBtn.hidden = true;
    if (clearBtn) clearBtn.hidden = true;
  }
}
async function playMuseVoiceSample(voice, audioEl, btn) {
  if (!voice || !voice.id) return;
  const prev = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = ic('loader'); }
  try {
    const r = await api('POST', '/api/muse/voices/sample', { voice: voice.id, lang: voice.lang || '' });
    if (audioEl && r.url) {
      audioEl.src = r.url;
      audioEl.hidden = false;
      await audioEl.play();
    }
  } catch (e) {
    toast(e.message || uiText('Không phát được giọng mẫu'), 'error', 5000);
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = prev; }
  }
}
async function openMuseVoicePicker(opts = {}) {
  const {
    title = uiText('Chọn giọng đọc (Kho giọng Muse)'),
    subtitle = '',
    currentId = '',
    defaultLang = 'all',
    defaultGender = '',
    allowClear = false,
    clearLabel = uiText('Không chọn giọng'),
    usedMap = null,
    onPick = null,
    onClear = null,
  } = opts;

  let allVoices = [];
  let filters = { accents: [], tones: [] };
  const normLang = String(defaultLang || 'all').toLowerCase().split('-')[0];
  const hasCustomLang = normLang && !['all', 'vi', 'en', 'fav'].includes(normLang);
  let quick = normLang || 'all';
  let accent = '';
  let gender = ['female', 'male'].includes(String(defaultGender || '').toLowerCase()) ? String(defaultGender).toLowerCase() : '';
  let tone = '';
  let query = '';

  const body = `
    ${subtitle ? `<div class="vtp-want" style="margin-bottom:8px">${ic('user')}<span>${subtitle}</span></div>` : ''}
    <div class="mv-toolbar">
      <div class="mv-search-row">
        <input class="input sm" id="mvSearch" placeholder="Tìm tên giọng, mã ID, accent, sắc thái…">
        <button type="button" class="btn ghost sm" id="mvSync" title="Đồng bộ lại toàn bộ kho giọng từ Muse">${ic('refresh')}Đồng bộ</button>
      </div>
      <div class="mv-filter-row">
        <div class="seg seg-sm" id="mvQuick">
          <button type="button" data-q="all" class="${quick === 'all' ? 'on' : ''}">Tất cả</button>
          <button type="button" data-q="vi" class="${quick === 'vi' ? 'on' : ''}">Tiếng Việt</button>
          <button type="button" data-q="en" class="${quick === 'en' ? 'on' : ''}">Tiếng Anh</button>
          ${hasCustomLang ? `<button type="button" data-q="${esc(normLang)}" class="${quick === normLang ? 'on' : ''}">${esc(normLang.toUpperCase())}</button>` : ''}
          <button type="button" data-q="fav" class="${quick === 'fav' ? 'on' : ''}">★ Yêu thích</button>
        </div>
        <select class="input xs select" id="mvGender">
          <option value="">Mọi giới tính</option>
          <option value="female" ${gender === 'female' ? 'selected' : ''}>Nữ (Feminine)</option>
          <option value="male" ${gender === 'male' ? 'selected' : ''}>Nam (Masculine)</option>
        </select>
        <select class="input xs select" id="mvAccent"><option value="">Mọi Accent</option></select>
        <select class="input xs select" id="mvTone"><option value="">Mọi Tone</option></select>
      </div>
      <div class="mv-search-row">
        <small class="hint" id="mvCount">Đang tải kho giọng Muse…</small>
        <div class="grow"></div>
        <audio id="mvAudio" controls preload="none" hidden style="height:28px"></audio>
      </div>
    </div>
    <div class="mv-list" id="mvList"><div class="hint">Đang tải…</div></div>
  `;

  const foot = [];
  if (allowClear) {
    foot.push({ label: clearLabel, cls: 'ghost', onClick: (_, close) => { onClear?.(); close(); } });
  }
  foot.push({ label: uiText('Đóng'), cls: 'secondary', onClick: (_, close) => close() });

  openModal({
    title,
    icon: 'mic',
    wide: true,
    body,
    foot,
    onOpen: async (bg, close) => {
      const listEl = $('#mvList', bg);
      const countEl = $('#mvCount', bg);
      const audioEl = $('#mvAudio', bg);
      const accentSel = $('#mvAccent', bg);
      const toneSel = $('#mvTone', bg);

      const renderList = () => {
        const q = query.trim().toLowerCase();
        const filtered = allVoices.filter((v) => {
          if (quick === 'fav') { if (!v.fav) return false; }
          else if (quick && quick !== 'all') { if (v.lang !== quick) return false; }
          if (gender && v.gender !== gender) return false;
          if (accent && v.accent !== accent) return false;
          if (tone && v.tone !== tone) return false;
          if (q) {
            const hay = `${v.name || ''} ${v.id || ''} ${v.accent || ''} ${v.tone || ''} ${v.description || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        countEl.textContent = `Hiển thị ${filtered.length} / ${allVoices.length} giọng Muse`;
        if (!filtered.length) {
          listEl.innerHTML = `<div class="hint">${uiText('Không có giọng nào khớp bộ lọc — thử chuyển sang "Tất cả" hoặc bỏ bớt điều kiện.')}</div>`;
          return;
        }
        const shown = filtered.slice(0, 200);
        listEl.innerHTML = shown.map((v) => {
          const meta = [v.gender_label || v.gender, v.accent, v.tone].filter(Boolean).join(' · ');
          const active = v.id === currentId ? 'on' : '';
          const usedBy = usedMap && usedMap[v.id] && usedMap[v.id].length ? usedMap[v.id] : null;
          return `<div class="mv-item ${active}" data-vid="${esc(v.id)}">
            <div class="mv-item-main">
              <div class="mv-item-name">
                <span>${esc(v.name || v.id)}</span>
                ${v.lang === 'vi' ? '<span class="pill accent">VI</span>' : v.lang ? `<span class="pill">${esc(v.lang.toUpperCase())}</span>` : ''}
                ${active ? `<span class="chip xs ok">${uiText('đang dùng')}</span>` : ''}
                ${usedBy ? `<span class="chip xs warn">${esc(usedBy.join(', '))}</span>` : ''}
              </div>
              <div class="mv-item-meta">${esc(meta || v.description || '')}</div>
              <div class="mv-item-id">${esc(v.id)}</div>
            </div>
            <div class="mv-item-acts">
              <button type="button" class="btn ghost xs mv-play" data-play="${esc(v.id)}" title="Nghe thử giọng này (miễn phí)">${ic('play')}</button>
              <button type="button" class="btn ghost xs mv-fav ${v.fav ? 'on' : ''}" data-fav="${esc(v.id)}" title="Yêu thích">${v.fav ? '★' : '☆'}</button>
            </div>
          </div>`;
        }).join('') + (filtered.length > shown.length ? `<small class="hint">Đang hiển thị ${shown.length} giọng đầu — nhập từ khoá để lọc nhanh hơn.</small>` : '');
        if (typeof hydrateIcons === 'function') hydrateIcons(listEl);
      };

      const loadVoices = async (force = false) => {
        countEl.textContent = force ? uiText('Đang đồng bộ kho giọng từ Muse (khoảng 10 giây)…') : uiText('Đang tải kho giọng Muse…');
        listEl.innerHTML = `<div class="hint">${countEl.textContent}</div>`;
        try {
          const r = await api('GET', '/api/muse/voices?lang=all' + (force ? '&force=1' : ''));
          allVoices = r.voices || [];
          filters = r.filters || { accents: [], tones: [] };
          accentSel.innerHTML = `<option value="">Mọi Accent (${(filters.accents || []).length})</option>` +
            (filters.accents || []).map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
          toneSel.innerHTML = `<option value="">Mọi Tone (${(filters.tones || []).length})</option>` +
            (filters.tones || []).map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
          // If defaultLang has 0 voices, gracefully fall back to 'all' so user sees voices immediately
          if (quick !== 'all' && quick !== 'fav' && !allVoices.some((v) => v.lang === quick)) {
            quick = 'all';
            $$('#mvQuick button', bg).forEach((x) => x.classList.toggle('on', x.dataset.q === 'all'));
          }
          renderList();
        } catch (e) {
          countEl.textContent = e.message || uiText('Không tải được kho giọng Muse');
          listEl.innerHTML = `<div class="hint warn-text">${esc(countEl.textContent)}</div>`;
        }
      };

      $('#mvSearch', bg).oninput = (e) => { query = e.target.value; renderList(); };
      $('#mvGender', bg).onchange = (e) => { gender = e.target.value; renderList(); };
      accentSel.onchange = (e) => { accent = e.target.value; renderList(); };
      toneSel.onchange = (e) => { tone = e.target.value; renderList(); };
      $('#mvQuick', bg).onclick = (e) => {
        const b = e.target.closest('button[data-q]'); if (!b) return;
        quick = b.dataset.q;
        $$('#mvQuick button', bg).forEach((x) => x.classList.toggle('on', x === b));
        renderList();
      };
      $('#mvSync', bg).onclick = async (e) => {
        const btn = e.currentTarget; btn.disabled = true;
        try { await loadVoices(true); toast(uiTemplate`Đã đồng bộ ${allVoices.length} giọng từ Muse`, 'success'); }
        finally { btn.disabled = false; }
      };
      listEl.onclick = async (e) => {
        const playBtn = e.target.closest('[data-play]');
        if (playBtn) {
          e.stopPropagation();
          const v = allVoices.find((x) => x.id === playBtn.dataset.play);
          if (v) await playMuseVoiceSample(v, audioEl, playBtn);
          return;
        }
        const favBtn = e.target.closest('[data-fav]');
        if (favBtn) {
          e.stopPropagation();
          const v = allVoices.find((x) => x.id === favBtn.dataset.fav);
          if (!v) return;
          v.fav = !v.fav;
          renderList();
          try { await api('POST', '/api/muse/voices/fav', { voice: v.id, on: v.fav }); } catch {}
          return;
        }
        const row = e.target.closest('[data-vid]');
        if (!row) return;
        const v = allVoices.find((x) => x.id === row.dataset.vid);
        if (!v) return;
        if (onPick) {
          const keepOpen = await onPick(v);
          if (keepOpen !== true) close();
        } else {
          close();
        }
      };

      await loadVoices(false);
    },
  });
}

function openStudioVoicePicker(slot = 1) {
  const is2 = slot === 2;
  return openMuseVoicePicker({
    title: is2 ? uiText('Chọn giọng Người 2 (Kho giọng Muse)') : uiText('Chọn giọng đọc (Kho giọng Muse)'),
    currentId: is2 ? ((S.studioVoice2 && S.studioVoice2.id) || '') : ((S.studioVoice && S.studioVoice.id) || ''),
    defaultLang: 'all',
    allowClear: true,
    clearLabel: uiText('Không chọn giọng'),
    onClear: () => {
      if (is2) { S.studioVoice2 = null; store.set('studioVoice2', null); renderStudioVoice2(); }
      else { S.studioVoice = null; store.set('studioVoice', null); renderStudioVoice(); }
    },
    onPick: (v) => {
      if (is2) {
        S.studioVoice2 = v;
        store.set('studioVoice2', v);
        renderStudioVoice2();
        toast(uiTemplate`Đã chọn giọng Người 2: ${v.name}`, 'success', 2200);
      } else {
        S.studioVoice = v;
        store.set('studioVoice', v);
        renderStudioVoice();
        toast(uiTemplate`Đã chọn giọng: ${v.name}`, 'success', 2200);
      }
    },
  });
}
function collectSettings() {
  const out = {};
  $$('#settingsForm [data-s]').forEach((el) => { out[el.dataset.s] = el.type === 'checkbox' ? el.checked : el.value; });
  return out;
}
/* 1.13.10 — khách: tab Studio · nhạc của bạn, bật thì mỗi video xong tự trộn nhạc này (âm lượng, giữ / tắt tiếng gốc) */
function renderStudioMusic() {
  const on = $('#smOn');
  if (!on) return;
  const st = S.settings || {};
  const has = !!st.studio_music;
  on.checked = has && !!st.studio_music_on;
  on.disabled = !has;
  on.parentElement.title = has ? '' : uiText('Tải nhạc lên trước');
  const name = $('#smName');
  name.textContent = has ? (st.studio_music_name || st.studio_music) : uiText('Chưa có file — tải nhạc của bạn lên.');
  name.title = has ? (st.studio_music_name || '') : '';
  $('#smDel').hidden = !has;
  const audio = $('#smAudio');
  const url = has ? (st.studio_music_url || fileUrl((S.audioDir || '') + st.studio_music)) : '';
  if (audio.dataset.src !== url) {
    audio.dataset.src = url;
    if (url) audio.src = url; else audio.removeAttribute('src');
  }
  $('#smPlayRow').hidden = !has;
  const vol = Math.max(0, Math.min(1, Number(st.studio_music_volume ?? 0.3)));
  if (document.activeElement !== $('#smVol')) $('#smVol').value = vol;
  $('#smVolTxt').textContent = Math.round(vol * 100) + '%';
  $('#smKeep').checked = st.studio_music_keep_audio !== false;
}
async function saveStudioMusic(patch) {
  try { S.settings = await api('PUT', '/api/settings', patch); } catch (e) { toast(e.message, 'error'); }
  renderStudioMusic();
}
function applyRunSettings() {
  $('#setConcurrent').value = S.settings.concurrent_accounts;
  $('#setThreads').value = S.settings.total_threads;
  $('#setMode').value = S.settings.mode;
  renderBrowserVis();
  renderStudioMusic();
}

/* Nút Chạy ẩn / Hiện trình duyệt (đồng bộ với Cài đặt › Cửa sổ khi chạy) */
function renderBrowserVis() {
  const shown = (S.settings && S.settings.browser_visibility) === 'visible';
  $$('#browserVis [data-vis]').forEach((b) => {
    const on = (b.dataset.vis === 'visible') === shown;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const sel = $('[data-s="browser_visibility"]');
  if (sel && document.activeElement !== sel) sel.value = (S.settings && S.settings.browser_visibility) || 'offscreen';
}
async function setBrowserVis(vis) {
  const cur = (S.settings && S.settings.browser_visibility) || 'offscreen';
  // "Chạy ẩn" giữ nguyên headless nếu người dùng đã chọn headless trong Cài đặt
  const next = vis === 'visible' ? 'visible' : (cur === 'headless' ? 'headless' : 'offscreen');
  if (next === cur) return;
  try {
    S.settings = await api('PUT', '/api/settings', { browser_visibility: next });
    renderBrowserVis();
    const running = (S.engine && S.engine.open_browsers && S.engine.open_browsers.length) || 0;
    toast(next === 'visible'
      ? (running ? uiText('Đang hiện cửa sổ trình duyệt…') : uiText('Lần chạy tới sẽ hiện cửa sổ trình duyệt'))
      : (running ? uiText('Đang ẩn cửa sổ trình duyệt…') : uiText('Lần chạy tới sẽ chạy ẩn')), 'success', 2200);
  } catch (e) { toast(e.message, 'error'); renderBrowserVis(); }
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
  const n = S.engine.running || 0;
  $('#railRunning').textContent = n;
  $('#railEngine').classList.toggle('on', n > 0);
  if (S.engine.init_error) { $('#sbMsg').textContent = S.engine.init_error; $('#sbDot').className = 'dot error'; }
}

/* ==================================================================== HIỆU ỨNG CHUYỂN ĐỘNG ẢNH (1.7.0) */
// Kiểu chuyển động ảnh tĩnh khi dựng video (khớp MOTION_PRESETS trong slideshow.py) — mỗi kiểu = các động tác luân phiên
const MOTION_OPTS = [
  ['kenburns', uiText('Tự động xen kẽ (zoom + lia)'), ['in', 'right', 'out', 'left', 'in_up']],
  ['zoom', uiText('Chỉ zoom (vào / ra xen kẽ)'), ['in', 'out']],
  ['pan_h', uiText('Chỉ lia ngang (phải / trái)'), ['right', 'left']],
  ['pan_v', uiText('Chỉ lia dọc (lên / xuống)'), ['up', 'down']],
  ['in', uiText('Zoom vào'), ['in']], ['out', 'Zoom ra', ['out']],
  ['right', uiText('Lia sang phải'), ['right']], ['left', uiText('Lia sang trái'), ['left']],
  ['up', uiText('Lia lên'), ['up']], ['down', uiText('Lia xuống'), ['down']],
  ['random', uiText('Ngẫu nhiên mỗi cảnh'), ['in', 'up', 'left', 'out', 'right', 'down']],
  ['static', uiText('Ảnh đứng yên'), ['static']],
];
const MOTION_STRENGTH_OPTS = [['light', uiText('Nhẹ')], ['medium', uiText('Vừa')], ['strong', uiText('Mạnh')]];
const SHAKE_OPTS = [['off', uiText('Tắt')], ['light', uiText('Nhẹ (cầm tay)')], ['medium', uiText('Vừa')], ['strong', uiText('Mạnh')]];
const optList = (opts, cur) => opts.map(([v, label]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`).join('');

/** Khối chọn chuyển động: kiểu + mức + rung, kèm ô xem thử chạy đúng kiểu đã chọn. p = tiền tố id (sv | fmE). */
function motionHtml(p, st, label, img) {
  const motion = MOTION_OPTS.some((o) => o[0] === st.motion) ? st.motion : 'kenburns';
  const still = motion === 'static';
  return uiTemplate`<div class="mv-box">
      <label class="field mv-main"><span>${label} <em>khi dựng video</em></span><select class="input sm select" id="${p}Motion">${optList(MOTION_OPTS, motion)}</select></label>
      <div class="mv-sub">
        <label class="field inline" title="Mức zoom / quãng lia"><span>Mức</span><select class="input xs select" id="${p}MotionStrength" ${still ? 'disabled' : ''}>${optList(MOTION_STRENGTH_OPTS, st.motion_strength || 'medium')}</select></label>
        <label class="field inline" title="Rung lắc như máy quay cầm tay — cộng thêm vào kiểu chuyển động đã chọn (kể cả ảnh đứng yên)"><span>Rung máy quay</span><select class="input xs select" id="${p}Shake">${optList(SHAKE_OPTS, st.shake || 'off')}</select></label>
      </div>
      <div class="mv-prev" title="Xem thử chuyển động" data-motion="${motion}" data-strength="${esc(st.motion_strength || 'medium')}" data-shake="${esc(st.shake || 'off')}">
        <div class="mv-frm"><div class="mv-shk"><div class="mv-img" ${img ? `style="background-image:url('${esc(img)}')"` : ''}></div></div></div><small class="mv-cap"></small></div>
    </div>`;
}

const MV_NAMES = { in: uiText('zoom vào'), out: 'zoom ra', right: uiText('lia phải'), left: uiText('lia trái'), up: uiText('lia lên'), down: uiText('lia xuống'), in_up: uiText('zoom vào'), static: uiText('đứng yên') };
function mvApply(el, step) {
  const kinds = (MOTION_OPTS.find((o) => o[0] === el.dataset.motion) || MOTION_OPTS[0])[2];
  const k = kinds[step % kinds.length];
  const img = el.querySelector('.mv-img');
  img.className = 'mv-img';
  void img.offsetWidth;                                   // khởi động lại animation
  img.classList.add(`mv-${k}`, `mv-${el.dataset.strength}`);
  el.querySelector('.mv-shk').className = `mv-shk shk-${el.dataset.shake}`;
  el.querySelector('.mv-cap').textContent = MV_NAMES[k] + (el.dataset.shake !== 'off' ? ' + rung' : '');
}
let mvStep = 0;
function mvRefresh(root) { $$('.mv-prev', root || document).forEach((el) => mvApply(el, mvStep)); }
setInterval(() => { mvStep += 1; $$('.mv-prev').forEach((el) => { if (el.offsetParent) mvApply(el, mvStep); }); }, 2800);
/** Đổi kiểu/mức/rung → cập nhật ô xem thử ngay (không chờ server). */
function mvLive(p, t) {
  const box = t.closest('.mv-box'); if (!box) return;
  const prev = $('.mv-prev', box);
  if (t.id === `${p}Motion`) { prev.dataset.motion = t.value; const s2 = $(`#${p}MotionStrength`, box); if (s2) s2.disabled = t.value === 'static'; }
  if (t.id === `${p}MotionStrength`) prev.dataset.strength = t.value;
  if (t.id === `${p}Shake`) prev.dataset.shake = t.value;
  mvApply(prev, mvStep);
}

/* ==================================================================== SRT → VIDEO SLIDE */
const SV = { list: [], styles: [], genres: [], langs: [], narrations: [], cur: store.get('srtCur', null), data: null, filter: 'all', limit: 60, loading: false, picked: new Set() };
const SV_STATUS = { new: uiText('Mới tạo'), scripting: uiText('Đang viết kịch bản'), scripted: uiText('Đã có kịch bản'), planning: uiText('Đang phân tích'), planned: uiText('Đã phân tích'),
  refs: uiText('Ảnh nhân vật'), images: uiText('Ảnh cảnh'), clips: uiText('Clip động'), ready: uiText('Sẵn sàng dựng'), rendering: uiText('Đang dựng'), done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };
const SV_AUDIO = '.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus,audio/*';
const svTime = (t) => { t = Math.max(0, +t || 0); const m = Math.floor(t / 60); const s = (t - m * 60).toFixed(1).padStart(4, '0'); return `${m}:${s}`; };
const svDur = (t) => { t = Math.round(+t || 0); return `${Math.floor(t / 60)}:${pad(t % 60)}`; };
let svTimer = null;
function svReloadSoon(ms = 600) { if (S.page !== 'srt' || !SV.cur) return; clearTimeout(svTimer); svTimer = setTimeout(() => loadSrtDetail(), ms); }

async function loadSrt() {
  try {
    if (typeof stLoad === 'function') await stLoad();      // 1.13.24: phong cách đã học (ô Phong cách hình ảnh)
    const r = await api('GET', '/api/srt');
    SV.list = r.projects || []; SV.styles = r.styles || [];
    SV.genres = r.genres || []; SV.langs = r.langs || []; SV.narrations = r.narrations || [];
    if (!SV.cur && SV.list.length) SV.cur = SV.list[0].id;
    if (SV.cur && !SV.list.some((p) => p.id === SV.cur)) SV.cur = SV.list[0]?.id || null;
  } catch (e) { toast(e.message, 'error'); }
  renderSrtList();
  if (SV.cur) await loadSrtDetail(); else renderSrtMain();
}

async function loadSrtDetail() {
  if (!SV.cur) return;
  try { SV.data = await api('GET', `/api/srt/${SV.cur}`); } catch (e) { SV.data = null; toast(e.message, 'error'); }
  renderSrtMain();
}

function onSrtProject(p) {
  if (!p) return;
  const i = SV.list.findIndex((x) => x.id === p.id);
  if (i >= 0) SV.list[i] = p; else SV.list.unshift(p);
  if (S.page !== 'srt') return;
  renderSrtList();
  if (p.id === SV.cur) {
    if (SV.data) { const { characters, ...rest } = p; Object.assign(SV.data, rest); renderSrtHead(); }   // summary.characters = số lượng, không ghi đè danh sách
    svReloadSoon(['planning', 'images', 'refs', 'clips', 'scripting'].includes(p.status) ? 1200 : 300);
  }
}

function renderSrtList() {
  const box = $('#svList');
  if (!SV.list.length) { box.innerHTML = uiTemplate`<div class="sv-list-empty">${ic('captions')}<small>Chưa có dự án SRT</small></div>`; return; }
  box.innerHTML = SV.list.map((p) => {
    const pct = p.status === 'done' ? 100 : Math.round(p.progress || 0);
    return `<button class="sv-item ${p.id === SV.cur ? 'on' : ''}" data-sv="${p.id}">
      <b>${p.mode === 'film' ? uiTemplate`<span class="chip xs film">Phim</span>` : ''}${esc(p.name)}</b>
      <small>${p.cues ? uiTemplate`${p.cues} dòng · ${p.shots} cảnh · ${svDur(p.duration)} · ${p.images}/${p.shots} ảnh${p.mode === 'film' ? ` · ${p.clips}/${p.shots} clip` : ''}` : (p.source === 'story' ? uiText('Kể chuyện · chưa có lời kể') : uiText('Ý tưởng · chưa có kịch bản'))}</small>
      <span class="sv-st st-${esc(p.status)}">${esc(SV_STATUS[p.status] || p.status)}${p.busy ? ' …' : ''}</span>
      ${p.busy ? `<div class="bar"><i style="width:${Math.max(3, pct)}%"></i></div>` : ''}
    </button>`;
  }).join('');
}

function svStyleOptions(cur) {
  return SV.styles.map((s) => `<option value="${esc(s.id)}" ${s.id === cur ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')
    + uiTemplate`<option value="custom" ${cur === 'custom' ? 'selected' : ''}>Tự viết phong cách…</option>`
    + (typeof stLearnedOptions === 'function' ? stLearnedOptions(cur) : '');     // 1.13.24: phong cách học từ video mẫu
}

function svOpts(list, cur) { return list.map((x) => `<option value="${esc(x.id)}" ${x.id === cur ? 'selected' : ''}>${esc(uiText(x.label))}</option>`).join(''); }
/* 1.13.10 — khách: "thể loại này mình cần ô tự nhập nữa". Ô chọn Thể loại có thêm "Tự nhập thể loại…" → hiện ô chữ ngay dưới. */
function genreField(id, list, cur, text, { auto = uiText('Muse tự chọn'), cls = 'input select', attrs = '' } = {}) {
  const custom = cur === 'custom';
  return `<select class="${cls}" id="${id}" data-genre-box="${id}Text" ${attrs}><option value="">${esc(auto)}</option>${svOpts(list, cur)}<option value="custom" ${custom ? 'selected' : ''}>${esc(uiText('Tự nhập thể loại…'))}</option></select>`
    + `<input class="input${cls.includes('xs') ? ' xs' : ''} genre-text" id="${id}Text" maxlength="120" value="${esc(text || '')}" placeholder="${esc(uiText('vd: Tâm lý học đường, Xuyên không hài, Trinh thám…'))}" ${custom ? '' : 'hidden'} ${attrs}>`;
}
function genreToggle(sel) {
  const box = sel && sel.dataset.genreBox ? document.getElementById(sel.dataset.genreBox) : null;
  if (!box) return;
  box.hidden = sel.value !== 'custom';
  if (!box.hidden && !box.value) box.focus();
}
function genreVal(id) {
  const g = $('#' + id)?.value || '';
  const text = g === 'custom' ? ($('#' + id + 'Text')?.value || '').trim().slice(0, 120) : '';
  return { genre: g === 'custom' && !text ? '' : g, genre_text: text };
}

/* ==================================================================== SHARED CONFIG TABS (SRT / FILM / SERIES / AFF) */
const UI_CFG_STATE = {
  sv: { tab: store.get('cfgTab.sv', 'basic'), collapsed: !!store.get('cfgCol.sv', false) },
  fm: { tab: store.get('cfgTab.fm', 'idea'), collapsed: !!store.get('cfgCol.fm', false) },
  sr: { tab: store.get('cfgTab.sr', 'general'), collapsed: !!store.get('cfgCol.sr', false) },
  af: { tab: store.get('cfgTab.af', 'script'), collapsed: !!store.get('cfgCol.af', false) },
};

function cfgTabsHtml(scope, tabs, extraCls = '') {
  const st = UI_CFG_STATE[scope] || (UI_CFG_STATE[scope] = { tab: tabs[0]?.id || '', collapsed: false });
  if (!tabs.some((t) => t.id === st.tab)) st.tab = tabs[0]?.id || '';
  const col = !!st.collapsed;
  return `<div class="card cfg-tabs-card${col ? ' collapsed' : ''}${extraCls ? ' ' + extraCls : ''}" data-cfg-scope="${esc(scope)}">
    <div class="cfg-tabs-bar">
      <div class="cfg-tabs-list" role="tablist">
        ${tabs.map((t) => {
          const on = t.id === st.tab;
          return `<button type="button" class="cfg-tab-btn${on ? ' on' : ''}" data-cfg-tab="${esc(t.id)}" role="tab" aria-selected="${on ? 'true' : 'false'}">${t.icon ? ic(t.icon) : ''}<span>${esc(t.label)}</span></button>`;
        }).join('')}
      </div>
      <button type="button" class="btn ghost xs cfg-collapse-btn" data-cfg-toggle="${esc(scope)}" title="${esc(col ? uiText('Mở rộng cài đặt') : uiText('Thu gọn cài đặt'))}">
        ${ic(col ? 'chevron-down' : 'chevron-up')}<span>${col ? uiText('Mở cài đặt') : uiText('Thu gọn')}</span>
      </button>
    </div>
    <div class="cfg-tabs-body"${col ? ' hidden' : ''}>
      ${tabs.map((t) => {
        const on = t.id === st.tab;
        return `<div class="cfg-tab-pane sv-set${on ? ' on' : ''}" data-cfg-pane="${esc(t.id)}"${on ? '' : ' hidden'}>${t.html}</div>`;
      }).join('')}
    </div>
  </div>`;
}

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('.cfg-tab-btn[data-cfg-tab]');
  if (tabBtn) {
    const card = tabBtn.closest('.cfg-tabs-card[data-cfg-scope]');
    if (!card) return;
    const scope = card.dataset.cfgScope;
    const tabId = tabBtn.dataset.cfgTab;
    const st = UI_CFG_STATE[scope] || (UI_CFG_STATE[scope] = { tab: tabId, collapsed: false });
    st.tab = tabId;
    store.set('cfgTab.' + scope, tabId);
    if (st.collapsed) {
      st.collapsed = false;
      store.set('cfgCol.' + scope, false);
      card.classList.remove('collapsed');
      const body = $('.cfg-tabs-body', card);
      if (body) body.hidden = false;
      const tog = $('.cfg-collapse-btn', card);
      if (tog) { tog.innerHTML = `${ic('chevron-up')}<span>${uiText('Thu gọn')}</span>`; tog.title = uiText('Thu gọn cài đặt'); }
    }
    $$('.cfg-tab-btn', card).forEach((b) => {
      const on = b.dataset.cfgTab === tabId;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.cfg-tab-pane', card).forEach((p) => {
      const on = p.dataset.cfgPane === tabId;
      p.classList.toggle('on', on);
      p.hidden = !on;
    });
    if (typeof mvRefresh === 'function') mvRefresh(card);
    return;
  }
  const tog = e.target.closest('.cfg-collapse-btn[data-cfg-toggle]');
  if (tog) {
    const card = tog.closest('.cfg-tabs-card[data-cfg-scope]');
    if (!card) return;
    const scope = card.dataset.cfgScope;
    const st = UI_CFG_STATE[scope] || (UI_CFG_STATE[scope] = { tab: '', collapsed: false });
    st.collapsed = !st.collapsed;
    store.set('cfgCol.' + scope, st.collapsed);
    card.classList.toggle('collapsed', st.collapsed);
    const body = $('.cfg-tabs-body', card);
    if (body) body.hidden = st.collapsed;
    tog.innerHTML = `${ic(st.collapsed ? 'chevron-down' : 'chevron-up')}<span>${st.collapsed ? uiText('Mở cài đặt') : uiText('Thu gọn')}</span>`;
    tog.title = st.collapsed ? uiText('Mở rộng cài đặt') : uiText('Thu gọn cài đặt');
    if (!st.collapsed && typeof mvRefresh === 'function') mvRefresh(card);
  }
});

function renderSrtMain() {
  const main = $('#svMain');
  const d = SV.data;
  if (!d) {
    main.innerHTML = uiTemplate`<div class="empty"><div class="empty-art">${ic('captions')}</div><h3>Video slide · Phim từ file SRT</h3>
      <p>Bấm <b>Nhập file SRT</b> để làm video theo phụ đề có sẵn. Muse đọc cả kịch bản để cố định ngoại hình nhân vật &amp; bối cảnh, tạo ảnh từng cảnh; chế độ <b>Phim</b> biến mỗi ảnh thành clip động rồi dựng khớp mốc phụ đề. Làm phim từ ý tưởng (Muse tự viết kịch bản, nhân vật tự nói) → tab <b>Làm phim</b>.</p></div>`;
    return;
  }
  const st = d.settings || {};
  const film = st.mode === 'film';
  const started = (d.shot_list || []).some((s) => s.scene || s.task_status);
  const tabBasic = uiTemplate`
    <div class="cfg-row-compact">
      <label class="field"><span>Chế độ</span>
        <div class="seg seg-sm sv-mode" id="svMode">
          <button type="button" data-m="slide" class="${!film ? 'on' : ''}" title="Ảnh tĩnh zoom/trượt nhẹ — nhanh, rẻ">${ic('images')}Slide</button>
          <button type="button" data-m="film" class="${film ? 'on' : ''}" title="Mỗi ảnh cảnh → 1 clip Muse ảnh-sang-video (~80 giây/clip)">${ic('clapper')}Phim</button></div></label>
      <span class="cfg-divider"></span>
      <label class="field"><span>Tỷ lệ</span>
        <div class="seg seg-sm" id="svRatio">${['16:9', '9:16', '1:1'].map((r) => `<button type="button" data-r="${r}" class="${st.ratio === r ? 'on' : ''}">${r}</button>`).join('')}</div></label>
      <span class="cfg-divider"></span>
      <label class="field" title="Nhịp 3–4 giây thường bám sát video kể chuyện mẫu; tăng lên nếu muốn ít ảnh hơn"><span>Giây / ${film ? uiText('cảnh') : uiText('ảnh')}</span>
        <input class="input xs num" type="number" id="svSec" min="2" max="15" step="0.1" value="${st.shot_sec}" ${started ? 'disabled' : ''}></label>
      <span class="cfg-divider"></span>
      <label class="field"><span>Phong cách</span>
        <select class="input xs select" id="svStyle">${svStyleOptions(st.style)}</select></label>
    </div>
    ${st.source === 'idea' ? svIdeaHtml(st, d) : st.source === 'story' ? svStoryHtml(st, d) : ''}
    <div class="sv-row" style="align-items:center">
      <input class="input xs" id="svStyleText" style="flex:1;min-width:200px" value="${esc(st.style_text || '')}" placeholder="${esc(st.style === 'custom' ? uiText('Mô tả phong cách (tiếng Anh)…') : uiText('Thêm yêu cầu phong cách (tuỳ chọn), vd: muted colors, night scenes lit by lanterns'))}">
      <label class="chk"><input type="checkbox" id="svRefs" ${st.char_refs ? 'checked' : ''}><span>Đính kèm ảnh nhân vật</span></label>
      <label class="chk" title="Cảnh bị Muse từ chối / hỏi lại: tool nhờ Muse viết lại prompt cho hợp chính sách (giữ nhân vật, bối cảnh, ý nghĩa) rồi tự tạo lại; vẫn lỗi thì tạo khoảnh khắc yên bình"><input type="checkbox" id="svAutoFix" ${st.auto_fix !== false ? 'checked' : ''}><span>Tự sửa prompt từ chối</span></label>
    </div>`;
  const tabMotion = uiTemplate`
    <div class="sv-row">
      <label class="chk"><input type="checkbox" id="svSubs" ${st.subtitles ? 'checked' : ''}><span>Chèn phụ đề</span></label>
      <label class="field inline"><span>Cỡ chữ</span><input type="range" id="svSubScale" min="0.6" max="1.8" step="0.1" value="${st.sub_scale}"></label>
      <label class="field inline"><span>Kiểu chữ</span><select class="input xs select" id="svSubStyle">
        <option value="yellow_outline" ${st.subtitle_style === 'yellow_outline' ? 'selected' : ''}>Vàng viền đen</option>
        <option value="box" ${st.subtitle_style === 'box' ? 'selected' : ''}>Hộp trắng</option>
      </select></label>
      <label class="field inline"><span>FPS</span><select class="input xs select" id="svFps">
        <option value="30" ${st.fps !== 25 ? 'selected' : ''}>30</option><option value="25" ${st.fps === 25 ? 'selected' : ''}>25</option></select></label>
    </div>
    ${motionHtml('sv', st, film ? uiText('Cảnh thiếu clip') : uiText('Chuyển động ảnh'), ((d.shot_list || []).find((x) => x.image_url) || {}).image_url)}
    <div class="sv-row sv-logo">
      ${d.logo_url ? `<img src="${esc(d.logo_url)}" alt="">` : ''}
      <label class="btn ghost xs" for="svLogoFile">${ic('image')}${d.logo_url ? uiText('Đổi logo') : uiText('Logo kênh (tuỳ chọn)')}</label>
      <input type="file" id="svLogoFile" accept="${IMAGE_FILE_ACCEPT}" hidden>
      ${d.logo_url ? uiTemplate`<button class="btn ghost xs" id="svLogoDel">${ic('trash')}Bỏ logo</button>` : ''}
    </div>`;
  const tabAudio = uiTemplate`
    <div class="cfg-grid-2">
      ${svAudioHtml(d)}
      ${svSpeedHtml(d)}
    </div>`;
  main.innerHTML = uiTemplate`
    <div class="card sv-head" id="svHead"></div>
    ${cfgTabsHtml('sv', [
      { id: 'basic', label: uiText('Cơ bản & Phong cách'), icon: 'settings', html: tabBasic },
      { id: 'motion', label: uiText('Chuyển động & Phụ đề'), icon: 'captions', html: tabMotion },
      { id: 'audio', label: uiText('Âm thanh & Tốc độ'), icon: 'music', html: tabAudio },
    ])}
    <div class="card sv-shots">
      <div class="sv-shots-head">
        <h3 class="card-title">${ic('film')}Cảnh (${(d.shot_list || []).length})</h3>
        <div class="sv-pickbar" id="svPickBar"></div>
        ${shotViewHtml()}
        <div class="filters" id="svFilter">
          ${[['all', uiText('Tất cả')], ['missing', uiText('Chưa có ảnh')], ...(film ? [['noclip', uiText('Chưa có clip')]] : []), ['error', uiText('Lỗi')]].map(([k, l]) => `<button data-f="${k}" class="${SV.filter === k ? 'on' : ''}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="sv-shot-list ${shotListCls()}" id="svShots"></div>
      <div class="market-more" id="svMore" hidden><button class="btn ghost sm" id="btnSvMore">Xem thêm</button></div>
    </div>
    <div class="card sv-chars">
      <h3 class="card-title">${ic('users')}Nhân vật cố định <small>${(d.characters || []).length ? uiText('sửa mô tả = sửa ở mọi ảnh') : uiText('có sau bước Phân tích kịch bản')}</small></h3>
      ${d.summary_text ? `<p class="sv-summary">${esc(d.summary_text)}</p>` : ''}
      <div class="sv-char-grid" id="svChars">${svCharsHtml(d)}</div>
    </div>`;
  renderSrtHead();
  renderSrtShots();
  mvRefresh(main);
}

function svIdeaHtml(st, d) {
  const locked = (d.shot_list || []).some((s) => s.image_url || s.task_status);
  return uiTemplate`<div class="sv-idea">
    <div class="sv-speed-head">${ic('sparkles')}<b>Ý tưởng phim</b>${d.cues ? uiTemplate`<small>đã có kịch bản ${d.cues} dòng${locked ? '' : uiText(' · sửa rồi bấm Viết lại kịch bản')}</small>` : uiText('<small>Muse viết kịch bản từ đây</small>')}</div>
    <textarea class="input sm" id="svIdea" rows="6" maxlength="${IDEA_MAX}" placeholder="Nhân vật, bối cảnh, mâu thuẫn, cú twist, cái kết…" ${locked ? 'disabled' : ''}>${esc(st.idea || '')}</textarea>${ideaTools('svIdea', locked)}
    <div class="sv-row">
      <label class="field inline genre-field"><span>Thể loại</span>${genreField('svGenre', SV.genres, st.genre, st.genre_text, { cls: 'input xs select', attrs: locked ? 'disabled' : '' })}</label>
      <label class="field inline"><span>Phút</span><input class="input xs num" type="number" id="svMinutes" min="1" max="90" value="${st.minutes || 3}" ${locked ? 'disabled' : ''}></label>
    </div>
    <div class="sv-row">
      <label class="field inline"><span>Ngôn ngữ</span><select class="input xs select" id="svLang" ${locked ? 'disabled' : ''}>${svOpts(SV.langs, st.lang)}</select></label>
      <label class="field inline"><span>Lời kể</span><select class="input xs select" id="svNarr" ${locked ? 'disabled' : ''}>${svOpts(SV.narrations, st.narration)}</select></label>
    </div>
  </div>`;
}

function svAudioHtml(d) {
  const st = d.settings || {};
  const film = st.mode === 'film';
  const vol = (id, v, max = 2) => uiTemplate`<span class="sv-vol" title="Âm lượng">${ic('zap', 'sv-vol-ic')}<input type="range" id="${id}" min="0" max="${max}" step="0.05" value="${v}"><small class="mono">${Math.round(v * 100)}%</small></span>`;
  const file = (kind, url, name, label, icon) => `<div class="sv-audio-row">
      <span class="sv-audio-lbl">${ic(icon)}${label}</span>
      ${url ? uiTemplate`<audio src="${esc(url)}" controls preload="none"></audio><small class="sv-audio-name" title="${esc(name || '')}">${esc(name || '')}</small>
        <button class="btn ghost xs" data-audel="${kind}" title="Bỏ file">${ic('trash')}</button>`
        : uiTemplate`<label class="btn ghost xs">${ic('upload')}Tải ${kind === 'voice' ? 'voice' : uiText('nhạc')}<input type="file" data-aup="${kind}" accept="${SV_AUDIO}" hidden></label>`}
      ${url ? vol(kind === 'voice' ? 'svVoiceVol' : 'svMusicVol', kind === 'voice' ? st.voice_volume : st.music_volume, kind === 'voice' ? 2 : 1) : ''}
    </div>`;
  return uiTemplate`<div class="sv-audio">
    <div class="sv-speed-head">${ic('music')}<b>Âm thanh khi dựng</b><small>tuỳ chọn</small></div>
    ${film ? uiTemplate`<div class="sv-audio-row"><label class="chk"><input type="checkbox" id="svClipAudio" ${st.clip_audio ? 'checked' : ''}><span>Giữ tiếng clip Muse</span></label>
      ${st.clip_audio ? vol('svClipVol', st.clip_volume) : ''}</div>` : ''}
    ${file('voice', d.voice_url, st.voice_name, 'Voice', 'mic')}
    ${file('music', d.music_url, st.music_name, uiText('Nhạc nền'), 'music')}
    <small class="hint">Không chọn gì = video không tiếng. Voice đặt từ giây 0, khớp mốc phụ đề: bấm <b>Xuất SRT</b> → thu giọng / TTS theo file SRT → tải lên đây. Nhạc nền tự lặp cho đủ dài, nhỏ dần 3 giây cuối.</small>
  </div>`;
}

// 1.9.7: tài khoản không nhận ảnh/clip lúc này + vì sao (Muse chặn theo ngày, không khả dụng ở khu vực, hết token…)
function capOffHtml(off, what) {
  if (!off || !off.length) return '';
  const nm = (x) => (/^\d+$/.test(String(x)) ? uiTemplate`TK ${x}` : String(x));
  return `<div class="sv-speed-off">${off.map((a) => uiTemplate`<span>${ic('alert')}<span><b>${esc(nm(a.name))}</b> không nhận ${what}: ${esc(a.why)}</span></span>`).join('')}</div>`;
}
function capLiveHtml(cap) {
  const r = cap.running || {};
  const n = (r.image || 0) + (r.video || 0);
  if (!n) return '';
  return uiTemplate`<div class="sv-speed-live">${ic('zap')}Đang chạy <b>${n}</b> luồng trên ${r.accounts || 0} tài khoản${r.image && r.video ? uiTemplate` (${r.image} ảnh + ${r.video} clip)` : ''}<small>mọi dự án</small></div>`;
}

function svSpeedHtml(d) {
  const cap = d.capacity || { accounts: 0, per_account: [], slots: 0, cpu_render: 1 };
  const st = d.settings || {};
  const film = st.mode === 'film';
  const per = cap.per_account || [];
  const vper = cap.vid_per_account || [];
  const same = per.length && per.every((x) => x === per[0]);
  const perText = !per.length ? uiText('chưa có tài khoản dùng được') : same ? uiTemplate`${per.length} tài khoản × ${per[0]} luồng` : uiTemplate`${per.length} tài khoản (${per.join(' + ')} luồng)`;
  const vsame = vper.length && vper.every((x) => x === vper[0]);
  const vText = !vper.length ? '' : vsame ? uiTemplate`${vper.length} tài khoản × ${vper[0]} luồng video` : uiTemplate`${vper.length} tài khoản (${vper.join(' + ')} luồng video)`;
  const lim = cap.limited_by === 'license' ? uiText(' · giới hạn bởi license') : cap.limited_by === 'total' ? uiTemplate` · giới hạn bởi Tổng số luồng (${cap.total_threads})` : '';
  const left = (d.shot_list || []).filter((x) => !x.image_url).length;
  const cleft = film ? (d.shot_list || []).filter((x) => !x.clip_url).length : 0;
  const eta = (cap.slots && left ? left * 80 / cap.slots : 0) + (cap.vid_slots && cleft ? cleft * 85 / cap.vid_slots : 0);   // đo thật: ~80 giây/ảnh, ~85 giây/clip
  const etaText = eta ? uiTemplate`≈ ${Math.ceil(eta / 60)} phút cho ${left ? uiTemplate`${left} ảnh` : ''}${left && cleft ? ' + ' : ''}${cleft ? `${cleft} clip` : ''} còn lại` : '';
  const opt = (n, cur) => `<option value="${n}" ${+cur === n ? 'selected' : ''}>${n}</option>`;
  return uiTemplate`<div class="sv-speed">
    <div class="sv-speed-head">${ic('zap')}<b>Tốc độ</b>${etaText ? `<small>${etaText}</small>` : ''}</div>
    ${capLiveHtml(cap)}
    <div class="sv-speed-now"><b>${cap.slots}</b><span>ảnh chạy cùng lúc<small>${esc(perText)}${esc(lim)}</small></span></div>
    ${capOffHtml(cap.img_off, uiText('ảnh'))}
    ${film ? uiTemplate`<div class="sv-speed-now"><b>${cap.vid_slots || 0}</b><span>clip chạy cùng lúc<small>${esc(vText || uiText('chưa có tài khoản dùng được'))}</small></span></div>${capOffHtml(cap.vid_off, 'clip')}` : ''}
    <label class="field inline"><span>Luồng ảnh mỗi tài khoản</span>
      <input class="input xs num" type="number" id="svImgThreads" min="1" max="1000" value="${per.length ? Math.max(...per) : 5}">
      <button class="btn ghost xs" id="svImgApply" title="Áp dụng cho mọi tài khoản đang bật (giống sửa ở tab Tài khoản)">Áp dụng</button></label>
    ${film ? uiTemplate`<label class="field inline"><span>Luồng video mỗi tài khoản</span>
      <input class="input xs num" type="number" id="svVidThreads" min="1" max="1000" value="${vper.length ? Math.max(...vper) : 5}">
      <button class="btn ghost xs" id="svVidApply" title="Áp dụng cho mọi tài khoản đang bật">Áp dụng</button></label>` : ''}
    <div class="sv-row">
      <label class="field inline"><span>Luồng phân tích</span><select class="input xs select" id="svPlan" title="Số chat Muse viết mô tả cảnh song song">${[1, 2, 3, 4].map((n) => opt(n, st.plan_threads || 3)).join('')}</select></label>
      <label class="field inline"><span>Luồng dựng video</span><select class="input xs select" id="svRender" title="Số cảnh ffmpeg dựng song song">
        <option value="0" ${!st.render_threads ? 'selected' : ''}>Tự động (${cap.cpu_render})</option>${[1, 2, 3, 4].map((n) => opt(n, st.render_threads)).join('')}</select></label>
    </div>
    <small class="hint">Nhanh nhất là thêm tài khoản Muse (tab Tài khoản): mỗi tài khoản có nhóm luồng riêng. Đặt quá nhiều luồng cho 1 tài khoản, Muse có thể chặn hoặc treo bớt.</small>
  </div>`;
}

function svCharsHtml(d) {
  const main = new Set(d.main || []);
  return (d.characters || []).map((c) => uiTemplate`
    <div class="sv-char ${main.has(c.id) ? 'main' : ''}" data-cid="${esc(c.id)}">
      <div class="sv-char-img">${c.ref_url ? `<img src="${esc(c.ref_url)}" alt="" data-zoom="${esc(c.ref_url)}">`
        : `<span>${c.ref_status === 'running' || c.ref_status === 'queued' ? uiText('Đang tạo…') : (main.has(c.id) ? uiText('Chưa có ảnh') : uiText('Phụ'))}</span>`}</div>
      <div class="sv-char-body">
        <input class="input xs" data-cf="name" value="${esc(c.name)}">
        <small>${esc(c.role || '')}${c.aliases?.length ? ' · ' + esc(c.aliases.slice(0, 4).join(', ')) : ''}</small>
        <textarea class="input xs" data-cf="look" rows="3">${esc(c.look || '')}</textarea>
        <div class="sv-char-acts">
          <label class="btn ghost xs" title="Dùng ảnh của bạn làm ảnh tham chiếu nhân vật">${ic('upload')}Ảnh của bạn<input type="file" data-cup accept="${IMAGE_FILE_ACCEPT}" hidden></label>
          ${c.ref_url ? uiTemplate`<button class="btn ghost xs" data-cdel title="Bỏ ảnh tham chiếu">${ic('trash')}</button>` : ''}
        </div>
      </div>
    </div>`).join('') || uiText('<p class="hint">Bấm <b>Phân tích kịch bản</b>: Muse đọc toàn bộ SRT, gộp các tên gọi khác nhau của cùng một người và cố định ngoại hình từng nhân vật.</p>');
}

function renderSrtHead() {
  const d = SV.data; const box = $('#svHead'); if (!d || !box) return;
  const st = d.settings || {};
  const film = st.mode === 'film';
  const idea = st.source === 'idea';
  const story = st.source === 'story';        // 1.13.12 phim kể chuyện
  const live = !!d.busy;   // có tiến trình thật đang chạy (không suy từ tên trạng thái — mở lại app vẫn bấm được)
  const pct = d.status === 'done' ? 100 : Math.round(d.progress || 0);
  const hasCues = d.cues > 0;
  const hasPlan = d.planned > 0;
  const mains = (d.characters || []).filter((c) => (d.main || []).includes(c.id));
  const refsDone = !!(hasPlan && mains.length && mains.every((c) => c.ref_url));
  const activeAct = live ? ({ scripting: 'script', voicing: 'voice', planning: 'plan', refs: 'refs', images: 'images', clips: 'clips', rendering: 'render' }[d.status] || '') : '';
  const step = (n, act, label, icon, title, enabled = true, done = false) => `<button class="btn sm sv-step pipe-step${done ? ' done fm-done' : ''}${activeAct === act ? ' active' : ''}" data-svrun="${act}" ${live || !enabled ? 'disabled' : ''} title="${esc(title)}"><b>${done ? ic('check') : n}</b>${ic(icon)}${label}</button>`;
  const steps = [];
  if (idea) steps.push(['script', hasCues ? uiText('Viết lại kịch bản') : uiText('Viết kịch bản'), 'sparkles', uiText('Muse viết lời dẫn theo ý tưởng → tự tạo phụ đề có mốc thời gian'), !(d.images > 0), hasCues]);
  if (story) steps.push(['voice', st.story_voice ? (hasCues ? uiText('Nghe lại voice') : uiText('Nghe voice')) : (hasCues ? uiText('Đọc lại giọng') : uiText('Tạo giọng đọc')), 'mic', st.story_voice ? uiText('Tìm chỗ ngắt giọng trong voice, khớp với kịch bản → phụ đề có mốc thời gian') : uiText('VoiceTube đọc từng câu kịch bản → phụ đề đúng độ dài câu đọc + file giọng kể'), !(d.images > 0), hasCues]);
  steps.push(['plan', hasPlan ? uiText('Phân tích lại') : uiText('Phân tích kịch bản'), 'wand', uiText('Muse đọc cả kịch bản: nhân vật, bối cảnh, mô tả từng cảnh'), hasCues, hasPlan]);
  steps.push(['refs', uiText('Ảnh nhân vật'), 'users', uiText('Tạo ảnh tham chiếu cho nhân vật chính'), hasPlan, refsDone]);
  steps.push(['images', uiTemplate`Ảnh cảnh${d.shots ? ` ${d.images}/${d.shots}` : ''}`, 'images', uiText('Tạo ảnh cho các cảnh chưa có ảnh / bị lỗi'), hasPlan, hasPlan && d.shots > 0 && d.images >= d.shots]);
  if (film) steps.push(['clips', uiTemplate`Clip động${d.shots ? ` ${d.clips}/${d.shots}` : ''}`, 'video', uiText('Mỗi ảnh cảnh → 1 clip Muse ảnh-sang-video (chỉ cảnh chưa có clip / lỗi)'), d.images > 0, d.shots > 0 && d.clips >= d.shots]);
  steps.push(['render', film ? uiText('Dựng phim') : uiText('Dựng video'), 'film', film ? uiText('Ghép clip theo đúng mốc phụ đề + phụ đề + âm thanh') : uiText('Ghép ảnh theo mốc thời gian SRT + phụ đề'), d.images > 0, !!d.video_url]);
  const allAct = hasPlan ? 'continue' : 'all';
  const allTitle = (hasPlan ? '' : (idea && !hasCues ? uiText('Viết kịch bản → ') : '') + (story && !hasCues ? uiText('Giọng đọc → ') : '') + uiText('Phân tích → ')) + uiText('ảnh nhân vật → ảnh cảnh → ') + (film ? uiText('clip động → dựng phim') : uiText('dựng video'));
  box.innerHTML = uiTemplate`
    <div class="sv-head-top">
      <div class="sv-title"><b>${film ? uiText('<span class="chip xs film">Phim</span>') : ''}${esc(d.name)}</b><small>${hasCues ? uiTemplate`${esc(d.srt_name || '')} · ${d.cues} dòng thoại · ${d.shots} cảnh · ${svDur(d.duration)} · ${d.images}/${d.shots} ảnh${film ? ` · ${d.clips}/${d.shots} clip` : ''}` : (story ? uiText('Phim kể chuyện · chưa có lời kể có mốc thời gian') : uiTemplate`Phim từ ý tưởng · ~${st.minutes} phút · chưa có kịch bản`)}</small></div>
      <span class="sv-st st-${esc(d.status)}">${esc(SV_STATUS[d.status] || d.status)}</span>
      <button class="btn primary-alt sm" data-svrun="${allAct}" ${live ? 'disabled' : ''} title="${esc(allTitle)}">${ic('play')}${hasPlan ? uiText('Chạy tiếp tất cả') : uiText('Chạy tất cả')}</button>
    </div>
    <div class="sv-msg">${esc(uiMessage(d.message))}</div>
    ${runStatsHtml(d)}
    <div class="bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>
    <div class="pipe-stepper">
      ${steps.map((x, i) => step(i + 1, ...x)).join('')}
    </div>
    <div class="sv-acts sv-util-acts">
      ${live || d.auto_retry ? uiTemplate`<button class="btn danger sm" id="svStop">${ic('square')}Dừng</button>` : ''}
      ${hasCues ? uiTemplate`<a class="btn ghost sm" href="/api/srt/${d.id}/srt" download title="Tải file phụ đề .srt (để thu voice / TTS theo đúng mốc)">${ic('download')}Xuất SRT</a>` : ''}
      ${d.out_exists ? uiTemplate`<button class="btn ghost sm" data-projdir="${d.project_id}" title="Thư mục riêng của dự án: ${esc(d.out_dir)}">${ic('folder')}Thư mục dự án</button>` : ''}
      ${d.video_url ? uiTemplate`<button class="btn sm" id="svPlay">${ic('play')}Xem ${film ? uiText('phim') : 'video'}</button><button class="btn ghost sm" id="svReveal" title="Mở thư mục chứa video">${ic('folder-open')}</button>` : ''}
      <div class="grow"></div>
      <button class="btn ghost sm btn-danger-subtle" id="svDel" title="Xoá dự án (giữ nguyên ảnh/video đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>
    </div>`;
}

function svVisibleShots() {
  const list = SV.data?.shot_list || [];
  if (SV.filter === 'missing') return list.filter((s) => !s.image_url);
  if (SV.filter === 'noclip') return list.filter((s) => !s.clip_url);
  if (SV.filter === 'error') return list.filter((s) => (!s.image_url && (s.error || ['error', 'stopped'].includes(s.task_status)))
    || (!s.clip_url && (s.clip_error || ['error', 'stopped'].includes(s.clip_status))));
  return list;
}

const svImgBad = (s) => !s.image_url && !!(s.error || ['error', 'stopped'].includes(s.task_status));
const svClipBad = (s) => SV.data?.settings?.mode === 'film' && !!s.image_url && !s.clip_url && !!(s.clip_error || ['error', 'stopped'].includes(s.clip_status));
function svIsBad(s) { return svImgBad(s) || svClipBad(s); }

function renderSvPickBar() {
  const box = $('#svPickBar'); if (!box || !SV.data) return;
  const film = SV.data.settings?.mode === 'film';
  const ids = new Set((SV.data.shot_list || []).map((s) => s.id));
  [...SV.picked].forEach((id) => { if (!ids.has(id)) SV.picked.delete(id); });
  const n = SV.picked.size;
  const bad = (SV.data.shot_list || []).filter(svImgBad).length;
  const cbad = film ? (SV.data.shot_list || []).filter(svClipBad).length : 0;
  const off = SV.data.busy ? 'disabled' : '';
  box.innerHTML = uiTemplate`
    <button class="btn ghost xs" data-pick-bad="img" ${bad ? '' : 'disabled'} title="Chọn mọi cảnh lỗi ảnh / bị Muse từ chối">${ic('check')}Chọn ảnh lỗi (${bad})</button>
    ${film ? uiTemplate`<button class="btn ghost xs" data-pick-bad="clip" ${cbad ? '' : 'disabled'} title="Chọn mọi cảnh có ảnh nhưng clip lỗi / bị từ chối">${ic('check')}Chọn clip lỗi (${cbad})</button>` : ''}
    ${n ? uiTemplate`<span class="sv-pick-n">Đã chọn ${n}</span>
      <button class="btn ghost xs" data-pick-none>${ic('x')}Bỏ chọn</button>
      <button class="btn xs" data-pick-run="images" ${off} title="Tạo lại ảnh các cảnh đã chọn bằng mô tả hiện tại">${ic('refresh')}Tạo lại ảnh</button>
      <button class="btn primary-alt xs" data-pick-run="fix" ${off} title="Muse viết lại mô tả các cảnh đã chọn cho hợp chính sách (giữ nhân vật, bối cảnh, ý nghĩa) rồi tạo lại ảnh">${ic('wand')}AI sửa prompt + tạo lại</button>
      ${film ? uiTemplate`<button class="btn xs" data-pick-run="clips" ${off} title="Tạo lại clip động các cảnh đã chọn">${ic('video')}Tạo lại clip</button>
      <button class="btn ghost xs" data-pick-run="fixclip" ${off} title="Muse viết lại chuyển động cho hợp chính sách rồi tạo lại clip">${ic('wand')}AI sửa chuyển động + clip</button>` : ''}` : ''}`;
}

function renderSrtShots() {
  const box = $('#svShots'); if (!box || !SV.data) return;
  renderSvPickBar();
  const film = SV.data.settings?.mode === 'film';
  const names = Object.fromEntries((SV.data.characters || []).map((c) => [c.id, c.name]));
  const all = svVisibleShots(); const items = all.slice(0, SV.limit);
  const ratio = (SV.data.settings?.ratio || '16:9').replace(':', ' / ');
  box.innerHTML = items.map((s) => {
    const busy = ['queued', 'running'].includes(s.task_status);
    const cbusy = ['queued', 'running'].includes(s.clip_status);
    const bad = !s.image_url && (s.error || ['error', 'stopped'].includes(s.task_status));
    const cbad = film && s.image_url && !s.clip_url && (s.clip_error || ['error', 'stopped'].includes(s.clip_status));
    const clipTag = !film || !s.image_url ? '' : s.clip_url ? uiTemplate`<button class="sv-clip-tag ok" data-clip="${esc(s.clip_url)}" title="Xem clip động${+s.clip_soft ? uiText(' (bản chuyển động nhẹ do Muse từ chối bản gốc)') : ''}">${ic('play')}clip${+s.clip_soft ? uiText(' · nhẹ') : ''}</button>`
      : cbusy ? `<span class="sv-clip-tag">${s.clip_status === 'running' ? `clip ${Math.round(s.clip_progress || 0)}%` : uiText('chờ clip')}</span>`
      : cbad ? uiText('<span class="sv-clip-tag bad">clip lỗi</span>') : '';
    return uiTemplate`<div class="sv-shot ${bad || cbad ? 'bad' : ''} ${SV.picked.has(s.id) ? 'picked' : ''}" data-sid="${s.id}">
      <div class="sv-thumb" style="aspect-ratio:${ratio}">${s.image_url ? `<img src="${esc(s.image_url)}" loading="lazy" alt="" data-zoom="${esc(s.image_url)}">`
        : `<span>${busy ? (s.task_status === 'running' ? uiTemplate`Đang tạo ${Math.round(s.task_progress || 0)}%` : uiText('Chờ tạo')) : bad ? uiText('Lỗi') : uiText('Chưa có ảnh')}</span>`}${clipTag}${shotTimeTag(s)}</div>
      <div class="sv-shot-body">
        <div class="sv-shot-top"><label class="sv-pick" title="Chọn cảnh này để tạo lại / AI sửa"><input type="checkbox" data-pick ${SV.picked.has(s.id) ? 'checked' : ''}></label><b>#${s.id}</b><span class="mono">${svTime(s.start)} → ${svTime(s.end)}</span><small>${(s.end - s.start).toFixed(1)}s</small>
          ${(s.characters || []).map((c) => `<span class="chip xs">${esc(names[c] || c)}</span>`).join('')}
          ${s.fallback ? uiText('<span class="chip xs warn" title="Muse bỏ sót cảnh này, tool dùng lời thoại làm mô tả">tự động</span>') : ''}
          ${s.fixed ? uiTemplate`<span class="chip xs fix" title="Muse đã viết lại mô tả cho hợp chính sách. Bản gốc: ${esc(s.scene_orig || '')}">AI đã sửa</span><button class="btn ghost xs" data-restore title="Khôi phục mô tả gốc">${ic('rotate')}</button>` : ''}
          ${+s.soft ? uiTemplate`<span class="chip xs warn" title="Muse từ chối mô tả gốc → tool tự thử lại bằng ${+s.soft >= 2 ? uiText('khoảnh khắc yên bình (giữ nhân vật + bối cảnh)') : uiText('bản nhẹ nhàng hơn')}. Sửa mô tả để thử lại từ bản gốc.">${+s.soft >= 2 ? uiText('bản yên bình') : uiText('bản nhẹ')}</span>` : ''}
          <div class="grow"></div>
          <button class="btn ghost xs" data-regen title="Tạo lại ảnh cảnh này${film ? uiText(' (clip cũ sẽ bỏ, cần tạo lại clip)') : ''}" ${busy || SV.data.busy ? 'disabled' : ''}>${ic('refresh')}Tạo lại${film ? uiText(' ảnh') : ''}</button>
          <button class="btn ghost xs" data-fixone title="Muse viết lại mô tả cảnh này cho hợp chính sách rồi tạo lại ảnh" ${busy || SV.data.busy || !s.scene ? 'disabled' : ''}>${ic('wand')}AI sửa</button>
          ${film ? uiTemplate`<button class="btn ghost xs" data-regclip title="Tạo lại clip động của cảnh này" ${!s.image_url || cbusy || SV.data.busy ? 'disabled' : ''}>${ic('video')}${s.clip_url ? uiText('Tạo lại clip') : uiText('Tạo clip')}</button>` : ''}
        </div>
        <div class="sv-lines">${esc(s.text)}</div>
        <textarea class="input xs sv-scene" rows="2" placeholder="Mô tả hình ảnh (Muse viết ở bước Phân tích)">${esc(s.scene || '')}</textarea>
        ${film ? uiTemplate`<textarea class="input xs sv-motion" rows="1" placeholder="Chuyển động trong clip (tiếng Anh) — vd: she slowly turns her head, tears fall; slow push-in">${esc(s.motion || '')}</textarea>` : ''}
        ${bad && s.error ? `<small class="sv-err">${esc(s.error)}</small>` : ''}
        ${cbad && s.clip_error ? `<small class="sv-err">Clip: ${esc(s.clip_error)}</small>` : ''}
      </div>
    </div>`;
  }).join('') || uiText('<p class="hint" style="padding:12px">Không có cảnh nào trong bộ lọc này.</p>');
  $('#svMore').hidden = all.length <= SV.limit;
}

async function svSaveSettings(patch) {
  try { SV.data = await api('POST', `/api/srt/${SV.cur}/settings`, patch); renderSrtMain(); } catch (e) { toast(e.message, 'error', 5000); renderSrtMain(); }
}

async function svUpload(file) {
  const r = await api('POST', '/api/refs?name=' + encodeURIComponent(file.name), undefined, file);
  return r.file;
}

async function svReadFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1258').decode(buf); }
}

/* 1.13.12 — phim kể chuyện: kịch bản (VoiceTube đọc) hoặc voice có sẵn (+ kịch bản tuỳ chọn) → ảnh / clip khớp lời kể */
async function openStoryCreate() {
  if (!SV.styles.length) { try { const r = await api('GET', '/api/srt'); SV.styles = r.styles || []; SV.langs = r.langs || []; } catch { /* ignore */ } }
  const voice = { file: '', name: '' };
  openModal({ title: uiText('Phim kể chuyện'), icon: 'mic', wide: true, body: uiTemplate`
    <div class="mk-run-dlg story-dlg">
      <label class="field"><span>Tên phim</span><input class="input" id="stName" placeholder="vd: Cô bé và con cá vàng"></label>
      <label class="field"><span>Kịch bản / lời kể <em>(mỗi câu sẽ là 1 dòng phụ đề — bỏ qua dòng "CẢNH 2", chỉ dẫn trong ngoặc)</em></span>
        <textarea class="input" id="stText" rows="8" maxlength="${IDEA_MAX}" placeholder="Ngày xưa, ở một làng nhỏ ven sông, có một cô bé tên Lan…"></textarea></label>
      <div class="field"><span>Voice có sẵn <em>(tuỳ chọn — có voice thì dùng đúng voice đó, kịch bản ở trên để khớp chữ)</em></span>
        <div class="sv-audio-row"><label class="btn ghost xs">${ic('upload')}Tải file voice<input type="file" id="stVoiceFile" accept="${SV_AUDIO}" hidden></label>
          <small class="sv-audio-name" id="stVoiceName">Chưa có — Kho giọng Muse sẽ đọc kịch bản</small>
          <button class="btn ghost xs" id="stVoiceDel" hidden title="Bỏ file voice">${ic('x')}</button></div></div>
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="stStyle">${svStyleOptions(store.get('srtStyle', 'co_trang'))}</select></label>
      <div class="sv-row">
        <label class="field"><span>Tỷ lệ</span><div class="seg seg-sm" id="stRatio">${['16:9', '9:16', '1:1'].map((r) => `<button type="button" data-r="${r}" class="${r === store.get('srtRatio', '16:9') ? 'on' : ''}">${r}</button>`).join('')}</div></label>
        <label class="field"><span>Giây mỗi ảnh</span><input class="input sm" type="number" id="stSec" min="2" max="15" step="0.1" value="${store.get('srtSec', 4)}"></label>
        <label class="field"><span>Ngôn ngữ</span><select class="input select" id="stLang">${svOpts(SV.langs.length ? SV.langs : [{ id: 'vi', label: 'Tiếng Việt' }], store.get('storyLang', 'vi'))}</select></label>
      </div>
      ${svModeSeg('stMode', store.get('srtMode', 'slide'))}
      <ol class="mk-steps">
        <li><b>Tạo giọng đọc</b> (chỉ có kịch bản): Kho giọng Muse đọc từng câu → phụ đề đúng độ dài câu đọc. <b>Nghe voice</b> (có voice): tool tìm chỗ ngắt giọng, khớp với kịch bản (không có kịch bản thì máy tự nghe ra chữ — tiếng Việt).</li>
        <li><b>Phân tích</b> → <b>Ảnh nhân vật</b> → <b>Ảnh cảnh</b> như phim từ SRT; chế độ <b>Phim</b> thêm <b>Clip động</b>.</li>
        <li><b>Dựng</b>: ảnh / clip đổi đúng lúc lời kể chạy tới, giọng kể + phụ đề + nhạc nền (nếu có).</li>
      </ol>
    </div>`,
    foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, { label: uiText('Tạo phim'), cls: 'primary-alt', icon: 'play', onClick: async (bg) => {
      const text = $('#stText', bg).value.trim();
      if (!voice.file && text.length < 10) { toast(uiText('Dán kịch bản / lời kể (hoặc tải file voice có sẵn)'), 'warn'); return false; }
      const settings = { style: $('#stStyle', bg).value, ratio: ($('#stRatio button.on', bg) || {}).dataset?.r || '16:9',
        shot_sec: Math.max(2, Math.min(15, +$('#stSec', bg).value || 4)), subtitle_style: 'yellow_outline',
        mode: ($('#stMode button.on', bg) || {}).dataset?.m || 'slide', lang: $('#stLang', bg).value || 'vi',
        story_text: text, story_voice: voice.file, story_voice_name: voice.name };
      store.set('srtStyle', settings.style); store.set('srtRatio', settings.ratio); store.set('srtSec', settings.shot_sec);
      store.set('srtMode', settings.mode); store.set('storyLang', settings.lang);
      const d = await api('POST', '/api/srt/story', { name: $('#stName', bg).value.trim(), settings });
      SV.cur = d.id; store.set('srtCur', d.id); SV.data = d; SV.filter = 'all'; SV.limit = 60;
      await loadSrt();
      toast(uiText('Đã tạo phim kể chuyện — bấm Chạy tất cả để bắt đầu.'), 'success', 5000);
    } }],
    onOpen: (bg) => {
      svSegBind(bg, '#stRatio', 'r'); svSegBind(bg, '#stMode', 'm');
      const show = () => { $('#stVoiceName', bg).textContent = voice.file ? voice.name : uiText('Chưa có — Kho giọng Muse sẽ đọc kịch bản'); $('#stVoiceDel', bg).hidden = !voice.file; };
      $('#stVoiceFile', bg).onchange = async (e) => {
        const f = e.target.files[0]; e.target.value = '';
        if (!f) return;
        if (f.size > 300 * 1024 * 1024) { toast(uiText('File âm thanh quá lớn (tối đa 300 MB)'), 'error'); return; }
        $('#stVoiceName', bg).textContent = uiText('Đang tải voice lên…');
        try { const r = await api('POST', '/api/srt/story-audio?name=' + encodeURIComponent(f.name), undefined, f); voice.file = r.file; voice.name = r.name; }
        catch (err) { toast(err.message, 'error'); }
        show();
      };
      $('#stVoiceDel', bg).onclick = () => { voice.file = ''; voice.name = ''; show(); };
    },
  });
}

/* 1.13.12 — phim kể chuyện: kịch bản + giọng VoiceTube trong khung cài đặt (sửa được trước khi tạo giọng) */
function svStoryHtml(st, d) {
  const locked = (d.shot_list || []).some((s) => s.image_url || s.task_status);
  const hasVoice = !!st.story_voice;
  return uiTemplate`<div class="sv-idea">
    <div class="sv-speed-head">${ic('mic')}<b>Phim kể chuyện</b><small>${hasVoice ? uiTemplate`voice có sẵn: ${esc(st.story_voice_name || st.story_voice)}` : uiText('Kho giọng Muse đọc kịch bản')}</small></div>
    <textarea class="input sm" id="svStoryText" rows="6" maxlength="${IDEA_MAX}" placeholder="${esc(hasVoice ? uiText('Kịch bản của voice (tuỳ chọn — để khớp đúng chữ phụ đề)') : uiText('Kịch bản / lời kể'))}" ${locked ? 'disabled' : ''}>${esc(st.story_text || '')}</textarea>
    ${hasVoice ? '' : uiTemplate`<div class="sv-row" style="align-items:center">
      <div class="field inline" style="flex:1"><span>Giọng đọc</span>
        <button type="button" class="btn ghost xs" id="btnSvNarrPick" ${locked ? 'disabled' : ''}>${ic('mic')}${esc(st.narrator_voice_name || uiText('Tự chọn giọng kể chuyện'))}</button>
        ${st.narrator_voice ? uiTemplate`<button type="button" class="vt-play" data-vtsample="${esc(st.narrator_voice)}" title="Nghe thử giọng này (miễn phí)">${ic('play')}</button>` : ''}
      </div>
      <label class="field inline"><span>Tốc độ</span><input class="input xs num" type="number" id="svNarrSpeed" min="0.7" max="1.3" step="0.05" value="${st.narrator_speed || 1}" ${locked ? 'disabled' : ''}></label>
    </div>`}
    <small class="hint">${d.cues ? uiTemplate`Đã có ${d.cues} câu có mốc thời gian${locked ? '' : uiText(' · sửa rồi bấm lại bước 1')}` : uiText('Bấm bước 1 để làm ra lời kể có mốc thời gian.')}</small>
  </div>`;
}

function openSrtImport(file, text) {
  const name = file.name.replace(/\.(srt|vtt|txt)$/i, '');
  const lines = (text.match(/-->/g) || []).length;
  const styles = SV.styles.length ? SV.styles : [{ id: 'co_trang', label: uiText('Cổ trang Trung Quốc · anime') }];
  openModal({ title: uiText('Nhập file SRT'), icon: 'captions', body: uiTemplate`
    <div class="mk-run-dlg">
      <div class="mk-run-item"><div><b>${esc(file.name)}</b><small>${lines} dòng phụ đề · ${fmtSize(file.size)}</small></div></div>
      <label class="field"><span>Tên video</span><input class="input" id="svNewName" value="${esc(name)}"></label>
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="svNewStyle">${svStyleOptions(store.get('srtStyle', 'co_trang'))}</select></label>
      <div class="sv-row">
        <label class="field"><span>Tỷ lệ</span><div class="seg seg-sm" id="svNewRatio">${['16:9', '9:16', '1:1'].map((r) => `<button type="button" data-r="${r}" class="${r === store.get('srtRatio', '16:9') ? 'on' : ''}">${r}</button>`).join('')}</div></label>
        <label class="field"><span>Giây mỗi ảnh</span><input class="input sm" type="number" id="svNewSec" min="2" max="15" step="0.1" value="${store.get('srtSec', 3.2)}"></label>
      </div>
      ${svModeSeg('svNewMode', store.get('srtMode', 'slide'))}
      <ol class="mk-steps">
        <li><b>Phân tích kịch bản</b>: Muse đọc cả SRT → nhân vật (ngoại hình cố định), bối cảnh, mô tả hình cho từng cảnh.</li>
        <li><b>Ảnh nhân vật</b>: mỗi nhân vật chính 1 ảnh thiết kế, đính kèm vào mọi cảnh có nhân vật đó.</li>
        <li><b>Ảnh cảnh</b> → <b>Dựng video</b>: ảnh đổi đúng lúc lời thoại chạy tới, zoom/trượt nhẹ, phụ đề khung trắng.</li>
        <li>Chế độ <b>Phim</b>: thêm bước <b>Clip động</b> — mỗi ảnh cảnh thành 1 clip Muse (~10 giây, giữ đúng nhân vật), dựng khớp mốc phụ đề.</li>
      </ol>
    </div>`,
    foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, { label: uiText('Nhập'), cls: 'primary-alt', icon: 'upload', onClick: async (bg) => {
      const settings = { style: $('#svNewStyle', bg).value, ratio: ($('#svNewRatio button.on', bg) || {}).dataset?.r || '16:9',
        shot_sec: Math.max(2, Math.min(15, +$('#svNewSec', bg).value || 3.2)), subtitle_style: 'yellow_outline', mode: ($('#svNewMode button.on', bg) || {}).dataset?.m || 'slide' };
      store.set('srtStyle', settings.style); store.set('srtRatio', settings.ratio); store.set('srtSec', settings.shot_sec); store.set('srtMode', settings.mode);
      const d = await api('POST', '/api/srt', { name: $('#svNewName', bg).value.trim() || name, srt: text, srt_name: file.name, settings });
      SV.cur = d.id; store.set('srtCur', d.id); SV.data = d; SV.filter = 'all'; SV.limit = 60;
      await loadSrt();
      toast(uiTemplate`Đã nhập ${d.cues} dòng → ${d.shots} cảnh. Bấm Chạy tất cả để bắt đầu.`, 'success', 5000);
    } }],
    onOpen: (bg) => { svSegBind(bg, '#svNewRatio', 'r'); svSegBind(bg, '#svNewMode', 'm'); },
  });
}

function svSegBind(bg, sel, key) {
  $(sel, bg).onclick = (e) => { const b = e.target.closest(`[data-${key}]`); if (!b) return; $$(`${sel} button`, bg).forEach((x) => x.classList.toggle('on', x === b)); };
}

function svModeSeg(id, cur) {
  return uiTemplate`<label class="field"><span>Chế độ</span><div class="seg seg-sm sv-mode" id="${id}">
    <button type="button" data-m="slide" class="${cur !== 'film' ? 'on' : ''}">${ic('images')}Slide ảnh (nhanh)</button>
    <button type="button" data-m="film" class="${cur === 'film' ? 'on' : ''}">${ic('clapper')}Phim (clip động)</button></div></label>`;
}

function svZoom(url) {
  openModal({ title: uiText('Xem ảnh'), icon: 'image', wide: true, body: `<img src="${esc(url)}" alt="" style="width:100%;border-radius:10px">`, foot: [{ label: uiText('Đóng'), cls: 'ghost' }] });
}

function bindSrt() {
  $('#btnSvStory').onclick = () => openStoryCreate();          // 1.13.12 phim kể chuyện
  $('#svFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { toast(uiText('File SRT quá lớn (tối đa 2 MB)'), 'error'); return; }
    if (!SV.styles.length) { try { const r = await api('GET', '/api/srt'); SV.styles = r.styles || []; } catch { /* ignore */ } }
    openSrtImport(f, await svReadFile(f));
  };
  $('#svList').onclick = (e) => {
    const b = e.target.closest('[data-sv]'); if (!b) return;
    SV.cur = +b.dataset.sv; store.set('srtCur', SV.cur); SV.filter = 'all'; SV.limit = 60; SV.picked.clear();
    renderSrtList(); loadSrtDetail();
  };
  const main = $('#svMain');
  main.addEventListener('click', async (e) => {
    const t = e.target;
    const zoom = t.closest('[data-zoom]'); if (zoom) { svZoom(zoom.dataset.zoom); return; }
    const clip = t.closest('[data-clip]'); if (clip) { svPlay(clip.dataset.clip, uiTemplate`Clip cảnh #${clip.closest('[data-sid]')?.dataset.sid || ''}`); return; }
    const run = t.closest('[data-svrun]');
    if (run) {
      const action = run.dataset.svrun;
      if (action === 'plan' && SV.data.planned > 0 && !confirm(uiText('Phân tích lại sẽ viết lại toàn bộ mô tả nhân vật và cảnh (giữ ảnh đã tạo). Tiếp tục?'))) return;
      if (action === 'script' && SV.data.cues > 0 && !confirm(uiText('Viết lại kịch bản sẽ thay toàn bộ lời dẫn, phụ đề và các cảnh hiện có. Tiếp tục?'))) return;
      try { await api('POST', `/api/srt/${SV.cur}/run`, { action }); toast(uiText('Đã bắt đầu'), 'success', 1600); loadSrtDetail(); } catch (err) { toast(err.message, 'error', 5000); }
      return;
    }
    if (t.closest('#svStop')) { try { await api('POST', `/api/srt/${SV.cur}/stop`); loadSrtDetail(); } catch (err) { toast(err.message, 'error'); } return; }
    if (t.closest('#svPlay')) { svPlay(); return; }
    if (t.closest('#svReveal')) { openPath(SV.data.video_path, true); return; }
    if (t.closest('#svDel')) {
      if (!confirm(uiTemplate`Xoá dự án SRT "${SV.data.name}"? Ảnh và video đã tạo vẫn còn trong Studio / Thư viện.`)) return;
      try { await api('DELETE', `/api/srt/${SV.cur}`); SV.cur = null; SV.data = null; store.set('srtCur', null); loadSrt(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (t.closest('#svLogoDel')) { svSaveSettings({ logo: '' }); return; }
    const mode = t.closest('#svMode [data-m]');
    if (mode) {
      if (mode.dataset.m === (SV.data.settings?.mode || 'slide')) return;
      if (mode.dataset.m === 'film' && SV.data.shots > 0) toast(uiTemplate`Chế độ Phim: thêm bước Clip động (~85 giây/clip, ${SV.data.shots} cảnh).`, 'info', 4000);
      svSaveSettings({ mode: mode.dataset.m }); return;
    }
    const adel = t.closest('[data-audel]');
    if (adel) { try { SV.data = await api('DELETE', `/api/srt/${SV.cur}/audio?kind=${adel.dataset.audel}`); renderSrtMain(); } catch (err) { toast(err.message, 'error'); } return; }
    if (t.closest('#svVidApply')) {
      const n = Math.max(1, Math.min(1000, +$('#svVidThreads').value || 1));
      try { const cap = await api('POST', '/api/srt/threads', { vid_threads: n }); toast(uiTemplate`Đã đặt ${n} luồng video cho ${cap.updated || cap.accounts} tài khoản → ${cap.vid_slots} clip chạy cùng lúc`, 'success', 3500); loadSrtDetail(); } catch (err) { toast(err.message, 'error', 5000); }
      return;
    }
    if (t.closest('#svImgApply')) {
      const n = Math.max(1, Math.min(1000, +$('#svImgThreads').value || 1));
      try { const cap = await api('POST', '/api/srt/threads', { img_threads: n }); toast(uiTemplate`Đã đặt ${n} luồng ảnh cho ${cap.updated || cap.accounts} tài khoản → ${cap.slots} ảnh chạy cùng lúc`, 'success', 3500); loadSrtDetail(); } catch (err) { toast(err.message, 'error', 5000); }
      return;
    }
    const ratio = t.closest('#svRatio [data-r]'); if (ratio) { svSaveSettings({ ratio: ratio.dataset.r }); return; }
    const f = t.closest('#svFilter [data-f]'); if (f) { SV.filter = f.dataset.f; SV.limit = 60; $$('#svFilter button').forEach((x) => x.classList.toggle('on', x === f)); renderSrtShots(); return; }
    if (t.closest('#btnSvMore')) { SV.limit += 60; renderSrtShots(); return; }
    if (t.closest('#btnSvNarrPick')) {
      const st = SV.data?.settings || {};
      openMuseVoicePicker({
        title: uiText('Chọn giọng kể chuyện (Kho giọng Muse)'),
        currentId: st.narrator_voice || '',
        defaultLang: st.lang || 'vi',
        allowClear: true,
        clearLabel: uiText('Tự chọn giọng kể chuyện'),
        onClear: () => svSaveSettings({ narrator_voice: '', narrator_voice_name: '' }),
        onPick: (v) => svSaveSettings({ narrator_voice: v.id, narrator_voice_name: v.name }),
      });
      return;
    }
    const del = t.closest('[data-cdel]');
    if (del) { const cid = del.closest('[data-cid]').dataset.cid; try { SV.data = await api('POST', `/api/srt/${SV.cur}/character`, { id: cid, ref: '' }); renderSrtMain(); } catch (err) { toast(err.message, 'error'); } return; }
    const regen = t.closest('[data-regen]');
    if (regen) {
      const sid = +regen.closest('[data-sid]').dataset.sid;
      try { await api('POST', `/api/srt/${SV.cur}/run`, { action: 'images', only: [sid] }); toast(uiTemplate`Đang tạo lại ảnh cảnh #${sid}`, 'info', 2000); loadSrtDetail(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    const pbad = t.closest('[data-pick-bad]');
    if (pbad) { (SV.data.shot_list || []).filter(pbad.dataset.pickBad === 'clip' ? svClipBad : svImgBad).forEach((x) => SV.picked.add(x.id)); if (SV.filter === 'all') { SV.filter = 'error'; } renderSrtMain(); return; }
    if (t.closest('[data-pick-none]')) { SV.picked.clear(); renderSrtShots(); return; }
    const prun = t.closest('[data-pick-run]');
    if (prun) {
      const action = prun.dataset.pickRun; const only = [...SV.picked].sort((a, b) => a - b);
      if (!only.length) return;
      const label = { images: uiText('tạo lại ảnh'), fix: uiText('AI sửa prompt + tạo lại ảnh'), clips: uiText('tạo lại clip'), fixclip: uiText('AI sửa chuyển động + tạo lại clip') }[action];
      try { await api('POST', `/api/srt/${SV.cur}/run`, { action, only }); toast(uiTemplate`Đang ${label} cho ${only.length} cảnh`, 'success', 2500); SV.picked.clear(); loadSrtDetail(); } catch (err) { toast(err.message, 'error', 5000); }
      return;
    }
    const fixone = t.closest('[data-fixone]');
    if (fixone) {
      const sid = +fixone.closest('[data-sid]').dataset.sid;
      try { await api('POST', `/api/srt/${SV.cur}/run`, { action: 'fix', only: [sid] }); toast(uiTemplate`Muse đang sửa prompt cảnh #${sid} rồi tạo lại`, 'info', 2500); loadSrtDetail(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    const restore = t.closest('[data-restore]');
    if (restore) {
      const sid = +restore.closest('[data-sid]').dataset.sid;
      const shot = (SV.data.shot_list || []).find((x) => x.id === sid);
      if (shot?.scene_orig) { try { SV.data = await api('POST', `/api/srt/${SV.cur}/shot`, { id: sid, scene: shot.scene_orig }); renderSrtMain(); toast(uiTemplate`Đã khôi phục mô tả gốc cảnh #${sid}`, 'success', 1800); } catch (err) { toast(err.message, 'error'); } }
      return;
    }
    const regclip = t.closest('[data-regclip]');
    if (regclip) {
      const sid = +regclip.closest('[data-sid]').dataset.sid;
      try { await api('POST', `/api/srt/${SV.cur}/run`, { action: 'clips', only: [sid] }); toast(uiTemplate`Đang tạo clip động cảnh #${sid}`, 'info', 2000); loadSrtDetail(); } catch (err) { toast(err.message, 'error'); }
    }
  });
  main.addEventListener('change', async (e) => {
    const t = e.target;
    try {
      if (t.id === 'svSec') return svSaveSettings({ shot_sec: +t.value });
      if (t.id === 'svStyle') return svSaveSettings({ style: t.value });
      if (t.id === 'svStyleText') return svSaveSettings({ style_text: t.value });
      if (t.id === 'svSubs') return svSaveSettings({ subtitles: t.checked });
      if (t.id === 'svSubScale') return svSaveSettings({ sub_scale: +t.value });
      if (t.id === 'svSubStyle') return svSaveSettings({ subtitle_style: t.value });
      if (t.id === 'svMotion') { mvLive('sv', t); return svSaveSettings({ motion: t.value }); }
      if (t.id === 'svMotionStrength') { mvLive('sv', t); return svSaveSettings({ motion_strength: t.value }); }
      if (t.id === 'svShake') { mvLive('sv', t); return svSaveSettings({ shake: t.value }); }
      if (t.id === 'svFps') return svSaveSettings({ fps: +t.value });
      if (t.id === 'svRefs') return svSaveSettings({ char_refs: t.checked });
      if (t.id === 'svPlan') return svSaveSettings({ plan_threads: +t.value });
      if (t.id === 'svRender') return svSaveSettings({ render_threads: +t.value });
      if (t.id === 'svLogoFile' && t.files[0]) { const fid = await svUpload(t.files[0]); return svSaveSettings({ logo: fid }); }
      if (t.matches('[data-pick]')) { const sid = +t.closest('[data-sid]').dataset.sid; if (t.checked) SV.picked.add(sid); else SV.picked.delete(sid); t.closest('.sv-shot').classList.toggle('picked', t.checked); renderSvPickBar(); return; }
      if (t.id === 'svAutoFix') return svSaveSettings({ auto_fix: t.checked });
      if (t.id === 'svClipAudio') return svSaveSettings({ clip_audio: t.checked });
      if (t.id === 'svClipVol') return svSaveSettings({ clip_volume: +t.value });
      if (t.id === 'svVoiceVol') return svSaveSettings({ voice_volume: +t.value });
      if (t.id === 'svMusicVol') return svSaveSettings({ music_volume: +t.value });
      if (t.id === 'svIdea') return svSaveSettings({ idea: t.value });
      if (t.id === 'svStoryText') return svSaveSettings({ story_text: t.value });          // 1.13.12 phim kể chuyện
      if (t.id === 'svNarrSpeed') return svSaveSettings({ narrator_speed: +t.value });
      if (t.id === 'svGenre') { genreToggle(t); if (t.value === 'custom' && !$('#svGenreText').value.trim()) return; return svSaveSettings(genreVal('svGenre')); }
      if (t.id === 'svGenreText') return svSaveSettings(genreVal('svGenre'));
      if (t.id === 'svMinutes') return svSaveSettings({ minutes: +t.value });
      if (t.id === 'svLang') return svSaveSettings({ lang: t.value });
      if (t.id === 'svNarr') return svSaveSettings({ narration: t.value });
      if (t.matches('[data-aup]') && t.files[0]) {
        const f = t.files[0]; const kind = t.dataset.aup;
        if (f.size > 300 * 1024 * 1024) { toast(uiText('File âm thanh quá lớn (tối đa 300 MB)'), 'error'); return; }
        toast(uiTemplate`Đang tải ${f.name}…`, 'info', 2000);
        SV.data = await api('POST', `/api/srt/${SV.cur}/audio?kind=${kind}&name=${encodeURIComponent(f.name)}`, undefined, f);
        renderSrtMain(); toast(uiTemplate`Đã gắn ${kind === 'voice' ? 'voice' : uiText('nhạc nền')} — áp dụng khi dựng`, 'success', 2500); return;
      }
      const cbox = t.closest('[data-cid]');
      if (cbox && t.dataset.cf) { SV.data = await api('POST', `/api/srt/${SV.cur}/character`, { id: cbox.dataset.cid, [t.dataset.cf]: t.value }); toast(uiText('Đã lưu nhân vật — áp dụng cho ảnh tạo sau'), 'success', 1800); return; }
      if (cbox && t.matches('[data-cup]') && t.files[0]) { const fid = await svUpload(t.files[0]); SV.data = await api('POST', `/api/srt/${SV.cur}/character`, { id: cbox.dataset.cid, ref: fid }); renderSrtMain(); return; }
      const sbox = t.closest('[data-sid]');
      if (sbox && t.classList.contains('sv-scene')) { SV.data = await api('POST', `/api/srt/${SV.cur}/shot`, { id: +sbox.dataset.sid, scene: t.value }); toast(uiTemplate`Đã lưu cảnh #${sbox.dataset.sid}`, 'success', 1400); }
      if (sbox && t.classList.contains('sv-motion')) { SV.data = await api('POST', `/api/srt/${SV.cur}/shot`, { id: +sbox.dataset.sid, motion: t.value }); toast(uiTemplate`Đã lưu chuyển động cảnh #${sbox.dataset.sid} — áp dụng khi tạo lại clip`, 'success', 1800); }
    } catch (err) { toast(err.message, 'error', 5000); }
  });
}

function svPlay(url, title) {
  const d = SV.data; if (!url && !d?.video_url) return;
  openModal({ title: title || d.name, icon: 'film', wide: true, body: `<video src="${esc(url || d.video_url)}" controls autoplay style="width:100%;border-radius:10px;background:#000"></video>`,
    foot: url ? [{ label: uiText('Đóng'), cls: 'ghost' }] : [{ label: uiText('Mở thư mục'), cls: 'ghost', icon: 'folder-open', onClick: () => openPath(d.video_path, true) }, { label: uiText('Đóng'), cls: 'ghost' }] });
}

/* ==================================================================== LÀM PHIM A–Z */
const FM = { list: [], styles: [], genres: [], langs: [], cur: store.get('filmCur', null), data: null, creating: false,
  filter: 'all', limit: 40, picked: new Set() };
const FM_STATUS = { new: uiText('Mới tạo'), scripting: uiText('Đang viết kịch bản'), planned: uiText('Đã có kịch bản'), music: uiText('Đang tạo nhạc'), dubbing: uiText('Đang lồng tiếng'),
  refs: uiText('Ảnh nhân vật'), images: uiText('Ảnh cảnh'), clips: uiText('Clip thoại'), ready: uiText('Sẵn sàng dựng'), rendering: uiText('Đang dựng phim'),
  done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };
// 1.11.0: kiểu phim — thoại (nhân vật tự nói, mặc định) | thuyết minh kể chuyện ngôi thứ 3 (kiểu kênh kể chuyện YouTube)
const FM_STORY = [['drama', uiText('Phim có thoại'), 'users', uiText('Nhân vật tự nói lời thoại trong từng clip (như phim truyền hình)')],
  ['narrated', uiText('Thuyết minh kể chuyện'), 'mic', uiText('Người dẫn chuyện (ngôi thứ 3) kể suốt phim, hình minh hoạ theo lời kể; nhân vật thỉnh thoảng nói 1 câu ở khoảnh khắc cao trào — kiểu kênh kể chuyện YouTube')]];
const FM_MUSIC = [['auto', uiText('Muse tạo'), 'sparkles', uiText('Muse sáng tác nhạc nền không lời theo thể loại phim (thường 2–4 phút); nghe thử và tải về được')],
  ['upload', uiText('File của tôi'), 'upload', uiText('Dùng file nhạc của bạn (mp3, wav, m4a…)')], ['none', uiText('Không nhạc'), 'x', uiText('Phim chỉ có tiếng thoại của nhân vật')]];
// 1.9.0: số shot — xen toàn cảnh / phản ứng / cận đạo cụ, ~4,6 giây/shot; 1.11.2 nhịp drama ~3,6 giây/shot;
// 1.13.0 nhịp Liền mạch (mặc định) ít cảnh hơn; 1.13.14 ~6,5 giây/shot (thoại 6–9 s, không shot nào dưới 3 s)
const fmScenes = (min, pace = 'flow', story = 'drama') => Math.max(6, Math.ceil((+min || 2) * 60 / (pace === 'flow' ? (story === 'narrated' ? 4.8 : 6.5) : pace === 'drama' ? 3.6 : 4.6)));
const fmActs = (min, pace = 'flow') => {
  const s = Math.max(30, (+min || 2) * 60);
  if (pace === 'flow') return s <= 90 ? uiText('1 cảnh') : s <= 150 ? uiText('1–2 cảnh') : s <= 240 ? uiText('2–3 cảnh') : uiTemplate`${Math.max(2, Math.round(s / 120))}–${Math.max(3, Math.round(s / 75))} cảnh`;
  return s <= 90 ? uiText('1 cảnh') : s <= 150 ? uiText('2–3 cảnh') : s <= 240 ? uiText('3–4 cảnh') : uiTemplate`${Math.round(s / 75)}–${Math.round(s / 50)} cảnh`;
};
const FM_TYPE = { establish: [uiText('Toàn cảnh'), uiText('Mở cảnh: thấy rõ địa điểm và ai đang ở đó')], two: [uiText('Hai người'), uiText('Cả hai trong khung: người nói và người nghe')],
  single: [uiText('Cận người nói'), uiText('Cận mặt người đang nói')], reaction: [uiText('Phản ứng'), uiText('Cận người nghe phản ứng, không nói')],
  pov: [uiText('Góc nhìn'), uiText('Đúng thứ nhân vật đang nhìn thấy (ngay sau shot nhân vật nhìn)')], insert: [uiText('Cận đạo cụ'), uiText('Cận đồ vật / chi tiết quan trọng của câu chuyện')] };
const FM_BEAT = { hook: uiText('Mở đầu'), setup: uiText('Thiết lập'), inciting: uiText('Biến cố'), escalation: uiText('Leo thang'), midpoint: uiText('Bước ngoặt'),
  crisis: uiText('Khủng hoảng'), climax: uiText('Cao trào'), resolution: uiText('Hoá giải'), ending: uiText('Kết') };
// 1.11.2: "Drama" = nhịp phim truyền hình (đổi lượt thoại sát, shot phản ứng ngắn, câu cao trào giữ lâu) — mặc định
// 1.13.0: "Liền mạch" = như phim mẫu chủ tool gửi 4/11 — mọi shot là thoại qua vai hoặc hành động, không shot mặt câm
const FM_PACE = [['flow', uiText('Liền mạch — như phim điện ảnh, không shot thừa (khuyên dùng)')],
  ['drama', uiText('Drama — nhịp phim truyền hình, đối đáp liền, nhiều shot phản ứng')],
  ['tight', uiText('Gọn — cắt quanh lời thoại, giữ phản ứng lâu hơn')], ['full', uiText('Giữ đủ 10 giây mỗi cảnh')]];
const FM_PACE_NEW = [['flow', uiText('Liền mạch'), 'film', uiText('Như phim điện ảnh: shot dài 6–9 giây — 1 lượt thoại trọn ý (thấy cả người nghe qua vai), 1 lượt hỏi – đáp của 2 người trong cùng shot (máy lia theo người đáp), hoặc 1 hành động đẩy chuyện đi; không shot nào dưới 3 giây; mỗi cảnh ở đúng 1 nơi')],
  ['drama', uiText('Nhịp truyền hình'), 'zap', uiText('Cắt nhanh kiểu phim truyền hình: xen nhiều shot cận mặt phản ứng, cận đạo cụ, toàn cảnh')]];
const FM_TALK = [[1, uiText('1× (giữ nguyên)')], [1.1, uiText('1,1× (khuyên dùng)')], [1.2, uiText('1,2×')]];
const AF_PACE = [['fast', uiText('Nhanh kiểu TikTok — nói xong là chuyển, cắt khoảng lặng, đổi khung (khuyên dùng)')],
  ['tight', uiText('Gọn — cắt sát lời, không cắt giữa câu')], ['full', uiText('Giữ đủ 10 giây mỗi cảnh')]];
let fmTimer = null;

/* 1.9.2: danh sách cảnh dạng LƯỚI nhiều cột (mặc định) hoặc danh sách 1 cột — dùng chung tab SRT / Làm phim / Video Aff */
const shotView = () => (store.get('shotView', 'grid') === 'list' ? 'list' : 'grid');
const shotListCls = () => (shotView() === 'grid' ? 'grid' : '');
const shotViewHtml = () => uiTemplate`<div class="seg seg-sm shot-view" data-shotview title="Cách hiện danh sách cảnh">
  <button type="button" data-view="grid" class="${shotView() === 'grid' ? 'on' : ''}" title="Lưới nhiều cột — xem được nhiều cảnh một lúc">${ic('grid')}</button>
  <button type="button" data-view="list" class="${shotView() === 'list' ? 'on' : ''}" title="Danh sách 1 cột — ô mô tả rộng, dễ sửa">${ic('rows')}</button></div>`;
const shotTimeTag = (s) => `<span class="sv-time-tag">${svTime(s.start)} · ${Math.max(0, (+s.end || 0) - (+s.start || 0)).toFixed(1)}s</span>`;
document.addEventListener('click', async (e) => {      // 1.10.0: mở thư mục riêng của dự án
  const b = e.target.closest('[data-projdir]'); if (!b) return;
  try { await api('POST', '/api/open', { project: +b.dataset.projdir }); } catch (err) { toast(err.message, 'error'); }
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-shotview] [data-view]'); if (!b) return;
  store.set('shotView', b.dataset.view);
  $$('.sv-shot-list').forEach((el) => el.classList.toggle('grid', b.dataset.view === 'grid'));
  $$('[data-shotview] [data-view]').forEach((x) => x.classList.toggle('on', x.dataset.view === b.dataset.view));
});

function fmEditing() {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest('#fmMain') && a.matches('input[type=text], input:not([type]), textarea, select'));
}

function fmReloadSoon(ms = 600) {
  if (S.page !== 'film' || FM.kind === 'series' || !FM.cur || FM.creating) return;
  clearTimeout(fmTimer);
  fmTimer = setTimeout(() => { if (fmEditing()) fmReloadSoon(2000); else loadFilmDetail(); }, ms);   // đang gõ → đợi, không xoá chữ
}

async function loadFilm() {
  try {
    if (typeof stLoad === 'function') await stLoad();      // 1.13.24: phong cách đã học
    const r = await api('GET', '/api/film');
    FM.list = r.projects || []; FM.styles = r.styles || []; FM.genres = r.genres || []; FM.langs = r.langs || []; FM.accents = r.accents || [];
    const ep = FM.data && FM.data.series && FM.data.id === FM.cur;          // 1.10.0: đang mở 1 tập của phim bộ → giữ
    if (FM.cur && !ep && !FM.list.some((p) => p.id === FM.cur)) FM.cur = FM.list[0]?.id || null;
    if (!FM.cur && FM.list.length && !FM.creating) FM.cur = FM.list[0].id;
  } catch (e) { toast(e.message, 'error'); }
  if (!FM.list.length && !FM.cur) FM.creating = true;
  renderFilmList();
  if (!Q.film) loadQueue('film');
  if (FM.cur && !FM.creating) await loadFilmDetail(); else renderFilmMain();
}

async function loadFilmDetail() {
  if (!FM.cur || FM.kind === 'series') return;
  try { FM.data = await api('GET', `/api/film/${FM.cur}`); } catch (e) { FM.data = null; toast(e.message, 'error'); }
  renderFilmMain();
}

function onFilmProject(p) {
  if (!p) return;
  const i = FM.list.findIndex((x) => x.id === p.id);
  if (i >= 0) FM.list[i] = p; else if (!p.series_id) FM.list.unshift(p);     // tập phim bộ không lẫn vào danh sách phim lẻ
  if (S.page !== 'film' || FM.kind === 'series') return;
  renderFilmList();
  if (p.id === FM.cur && !FM.creating) {
    if (FM.data) { const { characters, ...rest } = p; Object.assign(FM.data, rest); renderFilmHead(); }   // characters = số lượng
    fmReloadSoon(['scripting', 'music', 'images', 'refs', 'clips', 'dubbing'].includes(p.status) ? 1500 : 300);
  }
}

function renderFilmList() {
  if (FM.kind === 'series') { renderSeriesList(); return; }
  const box = $('#fmList'); if (!box) return;
  const open = FM.data && FM.data.series && FM.data.id === FM.cur && !FM.creating && !FM.list.some((p) => p.id === FM.cur) ? FM.data : null;
  const epItem = open ? uiTemplate`<button class="sv-item on" data-fm="${open.id}"><b>${esc(open.name)}</b>
      <small>${ic('layers')}Phim bộ ${esc(open.series.name)} · tập ${open.series.episode}/${open.series.total}</small>
      <span class="sv-st st-${esc(open.status)}">${esc(FM_STATUS[open.status] || open.status)}${open.busy ? ' …' : ''}</span></button>` : '';
  const items = FM.list.map((p) => {
    const pct = p.status === 'done' ? 100 : Math.round(p.progress || 0);
    return `<button class="sv-item ${p.id === FM.cur && !FM.creating ? 'on' : ''}" data-fm="${p.id}">
      <b>${esc(p.title || p.name)}</b>
      <small>${p.shots ? uiTemplate`${p.shots} shot · ${p.images}/${p.shots} ảnh · ${p.clips}/${p.shots} clip` : uiTemplate`~${p.minutes || '?'} phút · chưa có kịch bản`}</small>
      ${p.script_partial ? uiTemplate`<small class="fm-partial-tag">${ic('alert')}Kịch bản dở ${p.shots}/${p.shots_planned} shot</small>` : ''}
      <span class="sv-st st-${esc(p.status)}">${esc(FM_STATUS[p.status] || p.status)}${p.busy ? ' …' : ''}</span>
      ${p.busy ? `<div class="bar"><i style="width:${Math.max(3, pct)}%"></i></div>` : ''}
    </button>`;
  }).join('');
  box.innerHTML = uiTemplate`<button class="sv-item fm-new ${FM.creating ? 'on' : ''}" data-fmnew>${ic('plus')}<b>Phim mới</b><small>Nhập ý tưởng → làm trọn bộ</small></button>${queueCardHtml('film')}${epItem}${items}`;
}

function fmStyleOptions(cur) {
  return FM.styles.map((s) => `<option value="${esc(s.id)}" ${s.id === cur ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')
    + uiTemplate`<option value="custom" ${cur === 'custom' ? 'selected' : ''}>Tự viết phong cách…</option>`
    + (typeof stLearnedOptions === 'function' ? stLearnedOptions(cur) : '');     // 1.13.24: phong cách học từ video mẫu
}

function renderFilmMain() {
  if (FM.kind === 'series') { renderSeriesMain(); return; }
  const main = $('#fmMain'); if (!main) return;
  if (FM.creating || !FM.data) {
    main.innerHTML = fmCreateHtml(); fmUpdateEstimate(); accentToggle('#fmLang', '#fmAccent');
    fmStoryPicked($('#fmStory button.on')?.dataset.v, true);
    fmDubCreateRefresh(); vtEnsure(fmDubCreateRefresh); return;
  }
  const d = FM.data;
  main.innerHTML = uiTemplate`
    <div class="card sv-head" id="fmHead"></div>
    ${fmSettingsHtml(d)}
    <div class="fm-bottom-split">
      <div class="card sv-chars">
        <h3 class="card-title">${ic('users')}Nhân vật &amp; giọng nói <small>${(d.characters || []).length ? uiText('giọng giữ nguyên ở mọi clip') : uiText('có sau bước Kịch bản')}</small></h3>
        ${d.summary_text ? `<p class="sv-summary">${esc(d.summary_text)}</p>` : ''}
        <div class="sv-char-grid" id="fmChars">${fmCharsHtml(d)}</div>
      </div>
      <div class="card sv-shots">
        <div class="sv-shots-head">
          <h3 class="card-title">${ic('film')}${(d.scenes || []).length ? uiTemplate`${d.scenes.length} cảnh · ` : ''}${(d.shot_list || []).length} shot <small>mỗi shot tối đa 1 người nói 1 câu · tool nghe lại từng clip</small></h3>
          <div class="sv-pickbar" id="fmPickBar"></div>
          ${shotViewHtml()}
          <div class="filters" id="fmFilter">
            ${[['all', uiText('Tất cả')], ['missing', uiText('Chưa có ảnh')], ['noclip', uiText('Chưa có clip')], ['error', uiText('Lỗi')]].map(([k, l]) => `<button data-f="${k}" class="${FM.filter === k ? 'on' : ''}">${l}</button>`).join('')}
          </div>
        </div>
        <div class="sv-shot-list ${shotListCls()} ${d.settings?.ratio === '9:16' ? 'vert' : ''}" id="fmShots"></div>
        <div class="market-more" id="fmMore" hidden><button class="btn ghost sm" id="btnFmMore">Xem thêm</button></div>
      </div>
    </div>`;
  renderFilmHead();
  renderFilmShots();
  renderFilmDub();
  accentToggle('#fmELang', '#fmEAccent');
  mvRefresh(main);
}

/* ---------------- tạo phim mới */
function fmCreateHtml() {
  const dr = store.get('filmDraft', {}) || {};
  const seg = (id, items, cur) => `<div class="seg seg-sm sv-mode" id="${id}">${items.map(([v, l, icon, title]) =>
    `<button type="button" data-v="${v}" class="${v === cur ? 'on' : ''}" ${title ? `title="${esc(title)}"` : ''}>${icon ? ic(icon) : ''}${l}</button>`).join('')}</div>`;
  return uiTemplate`<div class="card fm-create">
    <div class="fm-create-head">${ic('clapper')}<div><h2>Làm phim từ ý tưởng</h2>
      <p>Bạn chỉ cần nhập ý tưởng và chọn cài đặt. Tool tự làm tiếp: Muse viết kịch bản có thoại → vẽ nhân vật → vẽ từng cảnh → quay từng cảnh thành clip có nhân vật <b>tự nói</b> (giọng cố định suốt phim) → Muse tạo nhạc nền → tool dựng thành phim hoàn chỉnh kèm phụ đề.</p></div></div>
    <label class="field"><span>Ý tưởng phim <em>(càng rõ càng hay: nhân vật, bối cảnh, mâu thuẫn, cú twist, cái kết)</em></span>
      <textarea class="input" id="fmIdea" rows="9" maxlength="${IDEA_MAX}" placeholder="vd: Tiểu thư phủ tướng quân bị mẹ kế và em gái kế đẩy xuống hồ sen. Nàng sống lại đúng đêm trước khi bị hại, lần lượt vạch trần âm mưu trước mặt cha, cuối cùng được thái tử để ý…">${esc(dr.idea || '')}</textarea></label>${ideaTools('fmIdea')}
    <label class="chk fm-use-script" title="Bật khi bạn dán kịch bản đã viết sẵn (có cảnh và lời thoại dạng &quot;Tên: lời&quot;). Muse giữ đúng thứ tự cảnh, tên nhân vật và lời thoại nguyên văn — chỉ chia shot, tả khung hình; câu dài được chia ra nhiều shot. Tắt: Muse dùng đoạn này làm ý tưởng và tự viết kịch bản mới."><input type="checkbox" id="fmUseScript" ${dr.use_script ? 'checked' : ''}><span>Dùng nguyên kịch bản của tôi <em>(giữ cảnh, nhân vật, lời thoại — không biên tập lại)</em></span></label>
    <label class="field"><span>Kiểu phim</span>${seg('fmStory', FM_STORY, dr.story_mode || 'drama')}</label>
    <label class="field"><span>Cách dựng</span>${seg('fmPace', FM_PACE_NEW, dr.pace === 'drama' ? 'drama' : 'flow')}</label>
    ${fmScriptHtml(dr, 'fm')}
    ${fmOwnHtml()}
    <div class="fm-grid">
      <label class="field"><span>Tên phim <em>(trống = Muse đặt)</em></span><input class="input" id="fmName" placeholder="vd: Hồ Sen Trọng Sinh"></label>
      <label class="field genre-field"><span>Thể loại</span>${genreField('fmGenre', FM.genres, dr.genre || '', dr.genre_text, { auto: uiText('Muse tự chọn theo ý tưởng') })}</label>
      <label class="field"><span>Độ dài (phút)</span><input class="input" type="number" id="fmMinutes" min="1" max="90" value="${dr.minutes || 2}"></label>
      <label class="field"><span>Ngôn ngữ thoại</span><select class="input select" id="fmLang">${svOpts(FM.langs, dr.lang || 'vi')}</select></label>
      <label class="field" title="Cả phim dùng 1 vùng giọng — nhân vật khác nhau ở tuổi, âm vực, chất giọng"><span>Giọng vùng <em>(cả phim)</em></span><select class="input select" id="fmAccent">${svOpts(FM.accents || [], dr.accent || 'north')}</select></label>
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="fmStyle">${fmStyleOptions(dr.style || 'co_trang')}</select></label>
      <label class="field"><span>Yêu cầu thêm về hình <em>(tuỳ chọn)</em></span><input class="input" id="fmStyleText" value="${esc(dr.style_text || '')}" placeholder="vd: night scenes lit by lanterns"></label>
    </div>
    <div class="fm-grid wide">
      <label class="field"><span>Tỷ lệ khung hình</span>${seg('fmRatio', [['16:9', '16:9 YouTube'], ['9:16', '9:16 Shorts'], ['1:1', '1:1']], dr.ratio || '16:9')}</label>
      <label class="field"><span>Nhạc nền</span>${seg('fmMusic', FM_MUSIC, dr.music_mode || 'auto')}</label>
      <div class="field fm-dub-field"><span>Giọng nhân vật</span>${seg('fmDubSeg', [['off', uiText('Giọng gốc Muse'), 'film', uiText('Giữ nguyên tiếng nói trong clip Muse')], ['on', uiText('Giọng cố định Muse'), 'mic', uiText('Mỗi nhân vật 1 giọng Muse cố định suốt phim (gắn ID giọng vào prompt video & đọc thoại đồng bộ)')]], dr.dub ? 'on' : 'off')}
        <div id="fmDubKey" ${dr.dub ? '' : 'hidden'}></div></div>
    </div>
    <div class="sv-row">
      <label class="chk" title="Giọng kể ngoài khung hình ở các shot toàn cảnh / cận đồ vật — giúp người xem nắm bối cảnh"><input type="checkbox" id="fmNarr" ${dr.narrator ? 'checked' : ''}><span>Có người dẫn chuyện (lời dẫn ở toàn cảnh)</span></label>
      <label class="chk"><input type="checkbox" id="fmSubs" ${dr.subtitles !== false ? 'checked' : ''}><span>Chèn phụ đề</span></label>
      <label class="chk" title="Cảnh bị Muse từ chối: tool nhờ Muse viết lại prompt cho hợp chính sách rồi tự tạo lại"><input type="checkbox" id="fmAutoFix" ${dr.auto_fix !== false ? 'checked' : ''}><span>Tự sửa cảnh bị từ chối &amp; tạo lại</span></label>
    </div>
    ${fmCtaHtml(dr, 'fm')}
    <div class="fm-est" id="fmEst"></div>
    <div class="sv-acts">
      <button class="btn primary-alt" id="fmGo">${ic('play')}Làm phim tự động</button>
      <button class="btn ghost" id="fmCreateOnly" title="Chỉ tạo dự án — bạn tự bấm từng bước, xem & sửa kịch bản trước khi tạo ảnh">${ic('plus')}Tạo dự án, chạy từng bước</button>
      <button class="btn ghost" id="fmBulk" title="Mỗi dòng 1 ý tưởng → nhiều phim cùng cài đặt bên trên, tool tự làm lần lượt">${ic('list-plus')}Thêm nhiều phim vào hàng chờ…</button>
      ${FM.list.length ? uiTemplate`<button class="btn ghost" id="fmCancelNew">Huỷ</button>` : ''}
    </div>
    <ol class="mk-steps">
      <li><b>Kịch bản theo cảnh</b>: Muse giữ câu chuyện vừa với độ dài (phim 2 phút = 2–3 cảnh, ít địa điểm), đặt nhân vật (ngoại hình khác hẳn nhau + <b>giọng nói cố định</b>), mỗi cảnh có mục tiêu → trở ngại → bước ngoặt và nối nhân quả sang cảnh sau.</li>
      <li><b>Ngữ pháp shot như đạo diễn</b>: mỗi cảnh mở bằng <b>toàn cảnh</b> → hai người → cận người nói ↔ <b>cận người nghe phản ứng</b> → <b>cận đồ vật</b> quan trọng; nhân vật đứng cố định trái / phải (luật 180°). Mỗi shot tối đa 1 người nói 1 câu.</li>
      <li><b>Đạo diễn soát kịch bản</b>: Muse đọc lại toàn bộ như khán giả lần đầu, sửa chỗ khó hiểu / thiếu nhân quả, xưng hô lệch, lộ bí mật, mặt diễn vô cảm — trước khi tạo ảnh.</li>
      <li><b>Diễn xuất + đạo cụ</b>: biểu cảm tả bằng cơ mặt và cử chỉ cụ thể (không chỉ "buồn", "vui"); đồ vật quan trọng có ảnh tham chiếu riêng nên giữ đúng 1 kiểu suốt phim.</li>
      <li><b>Nhạc nền</b>: Muse sáng tác nhạc không lời theo thể loại (hoặc dùng file của bạn).</li>
      <li><b>Ảnh nhân vật → ảnh cảnh</b>: nhân vật giữ đúng mặt, tóc, trang phục ở mọi cảnh.</li>
      <li><b>Clip thoại</b>: mỗi ảnh cảnh → 1 clip Muse, nhân vật tự nói lời thoại. Tool <b>nghe lại từng clip</b>: không có lời, nói sai câu, sai giọng nam/nữ, <b>lệch giọng so với các câu khác của chính nhân vật</b> → tự tạo lại, giữ bản giống giọng nhất.</li>
      <li><b>Dựng phim</b>: tiêu đề phim mở đầu, cắt gọn quanh từng câu thoại, <b>chữ địa điểm / thời gian</b> đầu mỗi cảnh, <b>tên nhân vật</b> lần đầu xuất hiện, <b>cân giọng + âm lượng thoại</b> cho đều, shot phản ứng nghe tiếp câu vừa nói (L-cut), nhạc nền tự nhỏ khi có thoại, cuối phim tối dần.</li>
    </ol>
  </div>`;
}

function fmUpdateEstimate() {
  const box = $('#fmEst'); if (!box) return;
  const pace = $('#fmPace button.on')?.dataset.v || 'flow';
  const n = fmScenes($('#fmMinutes')?.value, pace, $('#fmStory button.on')?.dataset.v || 'drama');
  const kinds = pace === 'flow' ? uiText('thoại dài qua vai, hỏi – đáp trong 1 shot, hành động — không shot dưới 3 giây; ~6–9 giây/shot') : uiText('toàn cảnh, hai người, cận người nói, phản ứng, cận đồ vật; dựng nhịp phim truyền hình ~3–4 giây/shot');
  box.innerHTML = uiTemplate`${ic('info')}<span>${fmActs($('#fmMinutes')?.value, pace)} · ~${n} shot (${kinds}) → Muse tạo ${n} ảnh + ${n} clip + vài ảnh nhân vật${($('#fmMusic button.on')?.dataset.v || 'auto') === 'auto' ? uiText(' + 1 bản nhạc') : ''}. Tool tự nghe lại từng clip, clip thiếu/sai lời thì tạo lại (tối đa 3 lần). Mỗi clip ~2 phút; nhiều tài khoản / luồng video chạy song song nhanh hơn.</span>`;
}

/* 1.13.25 — kêu gọi tương tác trong phim: Đăng ký kênh · Thích · Bình luận · Chia sẻ (tool tự vẽ lúc dựng phim) */
const FM_CTA = [['off', uiText('Không'), uiText('Phim không có lời kêu gọi')],
  ['end', uiText('Thẻ cuối phim'), uiText('~4 giây cuối: nút ĐĂNG KÝ KÊNH + tên kênh, câu hỏi gợi bình luận, Thích · Bình luận · Chia sẻ')],
  ['pop', uiText('Nhắc giữa phim'), uiText('Thanh nhỏ Đăng ký · Thích · Bình luận · Chia sẻ hiện ~4 giây ở khoảng 1/3 phim (phim từ 5 phút: thêm lần ở 2/3). Phim dưới 40 giây không chen')],
  ['both', uiText('Cả hai'), uiText('Nhắc giữa phim + thẻ cuối phim')]];
function fmCtaHtml(st, pre) {
  const mode = st.cta_mode || 'off';
  return `<div class="fm-cta" data-cta="${pre}">
    <div class="sv-row"><span class="fm-cta-lbl">${ic('bell')}${uiText('Kêu gọi tương tác')}</span>
      <div class="seg seg-sm" id="${pre}CtaMode">${FM_CTA.map(([v, label, tip]) => `<button type="button" data-v="${v}" class="${v === mode ? 'on' : ''}" title="${esc(tip)}">${esc(label)}</button>`).join('')}</div></div>
    <div class="sv-row fm-cta-more" ${mode === 'off' ? 'hidden' : ''}>
      <label class="field inline"><span>${uiText('Tên kênh')}</span><input class="input xs" id="${pre}CtaChannel" maxlength="40" value="${esc(st.cta_channel || '')}" placeholder="${esc(uiText('vd Kênh Phim Hay (tuỳ chọn)'))}"></label>
      <label class="field inline grow"><span>${uiText('Câu hỏi gợi bình luận')}</span><input class="input xs" id="${pre}CtaAsk" maxlength="120" value="${esc(st.cta_ask || '')}" placeholder="${esc(uiText('Để trống = Bạn nghĩ sao về câu chuyện này? Bình luận nhé!'))}"></label>
    </div>
  </div>`;
}
function fmCtaVal(pre) {
  const mode = $(`#${pre}CtaMode button.on`)?.dataset.v || 'off';
  return { cta_mode: mode, cta_channel: ($(`#${pre}CtaChannel`)?.value || '').trim(), cta_ask: ($(`#${pre}CtaAsk`)?.value || '').trim() };
}

function fmCreateSettings() {
  return { idea: ($('#fmIdea')?.value || '').trim(), ...genreVal('fmGenre'), minutes: Math.max(1, Math.min(90, +$('#fmMinutes').value || 2)),
    lang: $('#fmLang').value, style: $('#fmStyle').value, style_text: $('#fmStyleText').value.trim(),
    ratio: $('#fmRatio button.on')?.dataset.v || '16:9', music_mode: $('#fmMusic button.on')?.dataset.v || 'auto',
    narrator: $('#fmNarr').checked, subtitles: $('#fmSubs').checked, auto_fix: $('#fmAutoFix').checked,
    accent: $('#fmAccent')?.value || 'north', dub: ($('#fmDubSeg button.on')?.dataset.v || 'off') === 'on',
    story_mode: $('#fmStory button.on')?.dataset.v || 'drama', pace: $('#fmPace button.on')?.dataset.v || 'flow',
    use_script: !!$('#fmUseScript')?.checked, ...fmScriptVal('fm'), ...($('#fmCtaMode') ? fmCtaVal('fm') : {}),
    own: FM_OWN.filter((x) => x.name.trim()).map((x) => ({ kind: x.kind, name: x.name.trim(), role: x.role || '', gender: x.gender || '',
      age: +x.age || 0, note: x.note || '', photo: x.photo || '' })) };
}

/* Viết kịch bản bằng Muse (chat) hoặc bất kỳ AI Plugin nào lấy trực tiếp từ GET /api/plugins */
function fmScriptEngineMeta(id) {
  return (S.scriptEngines || []).find((e) => e.id === id) || null;
}
function fmScriptEngineLabel(e) {
  if (e.ready) return e.name;
  if (e.enabled === false) return `${e.name} (${uiText('đã tắt')})`;
  if (e.kind === 'api' || e.kind === 'openai_compat') return `${e.name} (${uiText('chưa cài key')})`;
  return `${e.name} (${uiText('chưa cài')})`;
}
function fmScriptOptions(savedEngine = '') {
  const engines = Array.isArray(S.scriptEngines) ? S.scriptEngines : [];
  const sorted = [...engines].sort((a, b) => Number(!!b.ready) - Number(!!a.ready));
  const opts = [['muse', uiText('Muse (chat)'), true], ...sorted.map((e) => [e.id, fmScriptEngineLabel(e), !!e.ready])];
  if (savedEngine && savedEngine !== 'muse' && !opts.some(([v]) => v === savedEngine)) {
    opts.push([savedEngine, savedEngine, false]);
  }
  return opts;
}
function fmScriptHtml(st, p, locked = false) {
  const opts = fmScriptOptions(st.script_engine || '');
  const valid = new Set(opts.map(([v]) => v));
  const by = valid.has(st.script_engine) ? st.script_engine : 'muse';
  const isPlugin = by !== 'muse';
  const eng = isPlugin ? fmScriptEngineMeta(by) : null;
  const isApi = !!(isPlugin && eng && (eng.kind === 'api' || eng.kind === 'openai_compat'));
  const th = +st.plan_threads || (isApi ? 6 : 3);
  const dis = locked ? uiText('disabled title="Đã có kịch bản — tạo phim mới nếu muốn đổi"') : '';
  const notReady = !!(isPlugin && eng && !eng.ready);
  const avail = eng ? (Array.isArray(eng.available_models) && eng.available_models.length ? eng.available_models : (eng.models || [])) : [];
  const probing = !!(isPlugin && eng && eng.models_need_probe && !avail.length && ensurePluginModels(eng.plugin_id, refreshFilmScriptControls));
  const modelHtml = isPlugin && eng
    ? uiTemplate`<label class="field inline" title="Chọn model của plugin (để Mặc định sẽ dùng model đã cấu hình trong AI Plugins)"><span>Model</span><select class="input xs select" id="${p}ScriptModel" ${dis}>${buildPluginModelOptions({
      availableModels: avail,
      defaultModel: eng.default_model || eng.model || '',
      selectedModel: st.script_model || '',
      defaultEmptyLabel: uiText('Mặc định của plugin'),
      loading: probing,
      includeSelectedFallback: true,
    }).html}</select></label>`
    : '';
  const warnText = !notReady ? '' : ((eng.kind === 'api' || eng.kind === 'openai_compat')
    ? uiText('Chưa cấu hình API key — mở tab AI Plugins để bấm Set up')
    : `${eng.status_text || uiText('Plugin chưa sẵn sàng')} — ${uiText('mở tab AI Plugins để kiểm tra')}`);
  return uiTemplate`<div class="sv-row fm-script-by" data-script-prefix="${p}" data-script-locked="${locked ? '1' : '0'}">
    <label class="field inline" title="Chọn Muse (chat) hoặc AI Plugin đã thiết lập trong tab AI Plugins"><span>Viết kịch bản bằng</span><select class="input xs select" id="${p}ScriptBy" ${dis}>${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === by ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    ${modelHtml}
    <label class="field inline" title="Số cảnh viết cùng lúc. Muse: mỗi luồng là 1 tài khoản Muse đang rảnh. API: tối đa 8"><span>Luồng viết</span><select class="input xs select" id="${p}ScriptThreads" ${dis}>${[1, 2, 3, 4, 5, 6, 8].map((n) => `<option value="${n}" ${n === th ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    ${warnText ? `<small class="sv-err">${esc(warnText)}</small>` : ''}
  </div>`;
}
function fmScriptVal(p) {
  const by = $(`#${p}ScriptBy`)?.value || 'muse';
  const eng = by !== 'muse' ? fmScriptEngineMeta(by) : null;
  const isApi = !!(eng && (eng.kind === 'api' || eng.kind === 'openai_compat'));
  return {
    script_engine: by,
    script_model: by === 'muse' ? '' : ($(`#${p}ScriptModel`)?.value || ''),
    plan_threads: +($(`#${p}ScriptThreads`)?.value || (isApi ? 6 : 3)),
  };
}
function refreshFilmScriptControls() {
  $$('.fm-script-by[data-script-prefix]').forEach((row) => {
    const p = row.dataset.scriptPrefix;
    const locked = row.dataset.scriptLocked === '1';
    const fallbackSt = p === 'fmE' ? (FM.data?.settings || {}) : (store.get('filmDraft', {}) || {});
    const by = $(`#${p}ScriptBy`, row)?.value || fallbackSt.script_engine || 'muse';
    const model = by === 'muse' ? '' : ($(`#${p}ScriptModel`, row)?.value ?? fallbackSt.script_model ?? '');
    const threads = +($(`#${p}ScriptThreads`, row)?.value || fallbackSt.plan_threads || 3);
    row.outerHTML = fmScriptHtml({ script_engine: by, script_model: model, plan_threads: threads }, p, locked);
  });
}

/* 1.13.0 — nhân vật & đồ vật của khách: khai trước khi Muse viết kịch bản (tên, vai, giới, tuổi, ảnh) → Muse dựng truyện
   quanh họ, tả ngoại hình theo ảnh; ảnh dùng luôn làm ảnh tham chiếu khi vẽ cảnh (không tạo ảnh nhân vật mới). */
const FM_OWN = [];
const OWN_MAX_CHAR = 6; const OWN_MAX_PROP = 3;
function fmOwnHtml() {
  const rows = FM_OWN.map((x, k) => uiTemplate`<div class="fm-own-row" data-own="${k}">
    <label class="fm-own-img" title="${x.kind === 'prop' ? uiText('Ảnh đồ vật của bạn') : uiText('Ảnh nhân vật của bạn (rõ mặt)')}">${x.url ? `<img src="${esc(x.url)}" alt="">` : `${ic('upload')}<span>${uiText('Ảnh')}</span>`}<input type="file" data-ownphoto accept="${IMAGE_FILE_ACCEPT}" hidden></label>
    <div class="fm-own-body">
      <div class="fm-own-line"><span class="chip xs">${x.kind === 'prop' ? uiText('Đồ vật') : uiText('Nhân vật')}</span>
        <input class="input xs" data-of="name" value="${esc(x.name)}" placeholder="${x.kind === 'prop' ? uiText('Tên đồ vật (vd: Chiếc vòng ngọc)') : uiText('Tên nhân vật (vd: Bé Na)')}" maxlength="60">
        ${x.kind === 'prop' ? '' : uiTemplate`<input class="input xs fm-own-role" data-of="role" value="${esc(x.role || '')}" placeholder="Vai / quan hệ (vd: con gái út)" maxlength="80">
        <select class="input xs select" data-of="gender"><option value="">Giới</option><option value="female" ${x.gender === 'female' ? 'selected' : ''}>Nữ</option><option value="male" ${x.gender === 'male' ? 'selected' : ''}>Nam</option></select>
        <input class="input xs fm-own-age" type="number" min="1" max="110" data-of="age" value="${x.age || ''}" placeholder="Tuổi">`}
        <button class="btn ghost xs" data-owndel title="Bỏ">${ic('x')}</button></div>
      <input class="input xs" data-of="note" value="${esc(x.note || '')}" placeholder="${x.kind === 'prop' ? uiText('Ghi chú (tuỳ chọn): vai trò trong truyện, màu sắc…') : uiText('Ghi chú (tuỳ chọn): tính cách, chi tiết nhận dạng…')}" maxlength="300">
    </div></div>`).join('');
  const nc = FM_OWN.filter((x) => x.kind !== 'prop').length; const np = FM_OWN.filter((x) => x.kind === 'prop').length;
  return uiTemplate`<div class="field fm-own"><span>Nhân vật &amp; đồ vật của bạn <em>(tuỳ chọn — Muse viết truyện quanh họ, vẽ đúng mặt / đồ vật theo ảnh của bạn)</em></span>
    ${rows}
    <div class="fm-own-acts"><button type="button" class="btn ghost xs" data-ownadd="character" ${nc >= OWN_MAX_CHAR ? 'disabled' : ''}>${ic('user')}Thêm nhân vật</button>
      <button type="button" class="btn ghost xs" data-ownadd="prop" ${np >= OWN_MAX_PROP ? 'disabled' : ''}>${ic('box')}Thêm đồ vật</button>
      ${FM_OWN.length ? uiText('<small class="hint">Ảnh rõ mặt, 1 người / ảnh; đồ vật chụp rõ, nền gọn. Tên ghi đúng như muốn xuất hiện trong phim.</small>') : ''}</div></div>`;
}
function fmOwnRender() { const box = $('.fm-own'); if (box) box.outerHTML = fmOwnHtml(); }
async function fmOwnEvent(e) {
  const t = e.target;
  const add = t.closest('[data-ownadd]');
  if (add && e.type === 'click') { FM_OWN.push({ kind: add.dataset.ownadd, name: '', role: '', gender: '', age: '', note: '', photo: '', url: '' }); fmOwnRender(); $(`.fm-own-row[data-own="${FM_OWN.length - 1}"] [data-of="name"]`)?.focus(); return true; }
  const row = t.closest('[data-own]'); if (!row) return false;
  const k = +row.dataset.own; const x = FM_OWN[k]; if (!x) return false;
  if (t.closest('[data-owndel]') && e.type === 'click') { FM_OWN.splice(k, 1); fmOwnRender(); return true; }
  if (t.matches('[data-of]') && e.type !== 'click') { x[t.dataset.of] = t.value; return true; }
  if (t.matches('[data-ownphoto]') && e.type === 'change' && t.files[0]) {
    try { const r = await api('POST', '/api/refs?name=' + encodeURIComponent(t.files[0].name), undefined, t.files[0]); x.photo = r.file; x.url = r.url; fmOwnRender(); }
    catch (err) { toast(err.message, 'error'); }
    return true;
  }
  return false;
}

async function fmCreate(run) {
  const st = fmCreateSettings();
  if (st.idea.length < 10) { toast(uiText('Nhập ý tưởng phim (vài câu: nhân vật, bối cảnh, mâu thuẫn, kết)'), 'error'); $('#fmIdea').focus(); return; }
  if (FM_OWN.some((x) => !x.name.trim() && x.photo)) { toast(uiText('Đặt tên cho nhân vật / đồ vật đã có ảnh'), 'error'); return; }
  if (st.dub && !(S.vt && (S.vt.has_key || S.vt.ready))) { toast(uiText('Chưa có tài khoản Muse nào được bật — vào tab Tài khoản để thêm & đăng nhập trước'), 'error', 6000); return; }
  store.set('filmDraft', { ...st, idea: '', own: [] });
  const btns = $$('#fmGo, #fmCreateOnly'); btns.forEach((b) => { b.disabled = true; });
  try {
    const d = await api('POST', '/api/film', { name: $('#fmName').value.trim(), settings: st });
    FM.cur = d.id; store.set('filmCur', d.id); FM.data = d; FM.creating = false; FM.filter = 'all'; FM.limit = 40; FM.picked.clear();
    FM_OWN.length = 0;
    if (run) await api('POST', `/api/film/${d.id}/run`, { action: 'all' });
    toast(run ? uiText('Đã bắt đầu làm phim — Muse đang viết kịch bản') : uiText('Đã tạo dự án phim. Bấm 1 · Kịch bản để Muse viết kịch bản.'), 'success', 4000);
    await loadFilm();
  } catch (e) { toast(e.message, 'error', 5000); btns.forEach((b) => { b.disabled = false; }); }
}

/* ---------------- đầu trang: các bước */
function renderFilmHead() {
  const d = FM.data; const box = $('#fmHead'); if (!d || !box) return;
  const st = d.settings || {};
  const live = !!d.busy;
  const pct = d.status === 'done' ? 100 : Math.round(d.progress || 0);
  const has = d.shots > 0;
  const mm = st.music_mode || 'auto';
  const mains = (d.characters || []).filter((c) => (d.main || []).includes(c.id));
  const refsDone = !!(has && mains.length && mains.every((c) => c.ref_url));
  // 1.13.4: kịch bản viết dở (Muse lỗi giữa chừng — khách 7/11: 40/200 shot) → nút "Viết nốt kịch bản", không phải viết lại
  const partial = !!d.script_partial;
  const steps = [
    partial
      ? ['script', uiTemplate`Viết nốt kịch bản ${d.shots}/${d.shots_planned}`, 'sparkles', false, uiText('Muse lỗi giữa chừng — viết nốt các cảnh còn thiếu, giữ nguyên shot, ảnh và clip đã có'), true]
      : ['script', has ? uiText('Viết lại kịch bản') : uiText('Kịch bản'), 'sparkles', has, uiText('Muse viết nhân vật, giọng nói, bối cảnh và từng cảnh có thoại'), !(d.images > 0)],
    ['music', mm === 'auto' ? (d.music ? uiText('Tạo lại nhạc') : uiText('Nhạc nền')) : (mm === 'upload' ? uiText('Nhạc của bạn') : uiText('Không nhạc')), 'music', !!d.music || mm === 'none',
      mm === 'auto' ? uiText('Muse sáng tác nhạc nền không lời theo thể loại phim') : uiText('Đổi ở mục Nhạc nền'), mm === 'auto' && has],   // 1.10.3: nhạc theo kịch bản → cần kịch bản trước
    ['refs', uiText('Ảnh nhân vật'), 'users', refsDone, uiText('Ảnh tham chiếu cho nhân vật chính'), has],
    ['images', uiTemplate`Ảnh cảnh${has ? ` ${d.images}/${d.shots}` : ''}`, 'images', has && d.images === d.shots, uiText('Tạo ảnh khung hình cho các cảnh chưa có / bị lỗi'), has],
    ['clips', uiTemplate`Clip thoại${has ? ` ${d.clips}/${d.shots}` : ''}`, 'video', has && d.clips === d.shots, uiText('Ảnh cảnh → clip Muse có nhân vật nói lời thoại'), d.images > 0],
    ...(st.dub ? [['dub', uiTemplate`Lồng tiếng${has ? ` ${(d.shot_list || []).filter((x) => x.dub_url).length}/${(d.shot_list || []).filter((x) => (x.lines || []).length === 1).length}` : ''}`, 'mic',
      has && (d.shot_list || []).filter((x) => (x.lines || []).length === 1).every((x) => x.dub_url), uiText('VoiceTube đọc lại mọi câu thoại bằng giọng cố định của từng nhân vật'), has]] : []),
    ['render', uiText('Dựng phim'), 'film', !!d.video_url, partial ? uiText('Viết nốt kịch bản trước khi dựng phim') : uiText('Nối clip + phụ đề khớp tiếng nói + nhạc nền'), d.images > 0 && !partial],
  ];
  const activeAct = live ? ({ scripting: 'script', music: 'music', refs: 'refs', images: 'images', clips: 'clips', dubbing: 'dub', rendering: 'render' }[d.status] || '') : '';
  const step = ([act, label, icon, done, title, enabled], n) => `<button class="btn sm sv-step pipe-step${done ? ' done fm-done' : ''}${activeAct === act ? ' active' : ''}" data-fmrun="${act}" ${live || !enabled ? 'disabled' : ''} title="${esc(title)}"><b>${done ? ic('check') : n}</b>${ic(icon)}${esc(label)}</button>`;
  const partialNote = partial ? uiTemplate`<div class="sv-msg fm-partial">${ic('alert')}<b>Kịch bản mới viết ${d.shots}/${d.shots_planned} shot</b> — Muse lỗi giữa chừng nên phim đang bị ngắn. Bấm <b>Chạy tiếp tự động</b> hoặc <b>Viết nốt kịch bản</b> để viết các cảnh còn thiếu (giữ nguyên ảnh và clip đã có).</div>` : '';
  box.innerHTML = uiTemplate`
    <div class="sv-head-top">
      <div class="sv-title">${d.series ? uiTemplate`<button class="btn ghost xs sr-crumb" data-srback="${d.series.id}" title="Về phim bộ">${ic('chevron-left')}${esc(d.series.name)} · Tập ${d.series.episode}/${d.series.total}</button>` : ''}<b>${esc(d.name)}</b><small>${has ? uiTemplate`~${svDur(d.duration)} · ${(d.scenes || []).length ? uiTemplate`${d.scenes.length} cảnh · ` : ''}${partial ? uiTemplate`${d.shots}/${d.shots_planned} shot (kịch bản dở)` : uiTemplate`${d.shots} shot`} · ${d.lines} câu thoại · ${(d.characters || []).length} nhân vật` : uiTemplate`Ý tưởng · ~${st.minutes} phút (${fmActs(st.minutes, st.pace)}, ~${fmScenes(st.minutes, st.pace)} shot) · chưa có kịch bản`}</small></div>
      <span class="sv-st st-${esc(d.status)}">${esc(FM_STATUS[d.status] || d.status)}</span>
    </div>
    ${partialNote}
    <div class="sv-msg">${esc(uiMessage(d.message))}</div>
    ${runStatsHtml(d)}
    ${fmStoryHtml(d)}
    <div class="bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>
    <div class="pipe-stepper">
      ${steps.map((x, i) => step(x, i + 1)).join('')}
      <span class="sv-sep"></span>
      <button class="btn primary-alt sm" data-fmrun="${has ? 'continue' : 'all'}" ${live ? 'disabled' : ''} title="Tự chạy hết các bước còn thiếu">${ic('play')}${has ? uiText('Chạy tiếp tự động') : uiText('Làm phim tự động')}</button>
    </div>
    <div class="sv-acts sv-util-acts">
      ${live || d.auto_retry ? uiTemplate`<button class="btn danger sm" id="fmStop">${ic('square')}Dừng</button>` : ''}
      ${has ? uiTemplate`<a class="btn ghost sm" href="/api/film/${d.id}/srt" download title="Tải phụ đề .srt">${ic('download')}SRT</a>` : ''}
      ${d.out_exists ? uiTemplate`<button class="btn ghost sm" data-projdir="${d.project_id}" title="Thư mục riêng của dự án: ${esc(d.out_dir)}">${ic('folder')}Thư mục dự án</button>` : ''}
      ${d.video_url ? uiTemplate`<button class="btn sm" id="fmPlay">${ic('play')}Xem phim</button><button class="btn ghost sm" id="fmReveal" title="Mở thư mục chứa phim">${ic('folder-open')}</button>` : ''}
      <div class="grow"></div>
      <button class="btn ghost sm btn-danger-subtle" id="fmDel" title="Xoá dự án (giữ nguyên ảnh/clip/phim đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>
    </div>`;
}

/* 1.9.7 — đo thời gian làm phim / video từ A–Z: lần chạy đang diễn ra (đồng hồ chạy) + lần chạy gần nhất + tổng */
function fmtRunDur(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return uiTemplate`${h} giờ ${m} phút`;
  if (m) return m < 10 ? uiTemplate`${m} phút ${String(s).padStart(2, '0')} giây` : uiTemplate`${m} phút`;
  return uiTemplate`${s} giây`;
}
const RUN_OUTCOME = { done: uiText('xong'), error: uiText('lỗi'), stopped: uiText('đã dừng') };
function runStatsHtml(d) {
  const live = d.run_live, rs = d.run_stats || {}, last = rs.last;
  if (live) {
    return uiTemplate`<div class="run-stats live" title="Đo từ lúc bấm chạy: số tài khoản đã nhận việc của dự án này và số tác vụ ảnh/clip đang chạy cùng lúc">
      ${ic('clock')}<b class="run-clock" data-t0="${live.started}">${fmtRunDur(Date.now() / 1000 - live.started)}</b>
      ${live.step ? uiTemplate`<span>· đang: ${esc(live.step)}</span>` : ''}
      <span>· ${live.threads} luồng đang chạy${live.peak_threads ? uiTemplate` (cao nhất ${live.peak_threads})` : ''}</span>
      <span>· ${live.accounts} tài khoản</span></div>`;
  }
  if (!last) return '';
  const steps = (last.steps || []).filter((x) => x.sec >= 1).map((x) => `${esc(uiText(x.label))} ${fmtRunDur(x.sec)}`).join(' · ');
  const made = [last.images ? uiTemplate`${last.images} ảnh` : '', last.videos ? `${last.videos} clip` : '', last.errors ? uiTemplate`${last.errors} lỗi` : ''].filter(Boolean).join(', ');
  const tip = uiTemplate`Bắt đầu ${fmtTime(last.started)} · kết thúc ${fmtTime(last.finished)}${(last.account_names || []).length ? uiTemplate` · tài khoản: ${last.account_names.join(', ')}` : ''}${last.busy_sec ? uiTemplate` · thời gian có tác vụ ảnh/clip đang chạy ${fmtRunDur(last.busy_sec)}` : ''}`;
  return uiTemplate`<div class="run-stats" title="${esc(tip)}">
    ${ic('clock')}<b>Lần chạy gần nhất: ${fmtRunDur(last.sec)}</b><span>(${RUN_OUTCOME[last.status] || esc(last.status)})</span>
    ${steps ? `<span class="run-steps">${steps}</span>` : ''}
    <span>· ${last.accounts || 0} tài khoản</span>
    ${last.peak_threads ? uiTemplate`<span>· tối đa ${last.peak_threads} luồng cùng lúc, trung bình ${String(last.avg_threads || 0).replace('.', ',')}</span>` : ''}
    ${made ? `<span>· ${made}</span>` : ''}
    ${rs.runs > 1 ? uiTemplate`<span class="run-total">· tổng ${rs.runs} lần chạy: ${fmtRunDur(rs.total_sec)}</span>` : ''}
  </div>`;
}
setInterval(() => { $$('.run-clock[data-t0]').forEach((el) => { el.textContent = fmtRunDur(Date.now() / 1000 - Number(el.dataset.t0)); }); }, 1000);

function fmVoiceChips(d) {
  const names = Object.fromEntries((d.characters || []).map((c) => [c.id, c.name]));
  const pairs = (d.voice_qa?.pairs || []).filter((p) => p.sim >= 0.7);
  return pairs.map((p) => uiTemplate`<span class="chip xs warn" title="Độ giống giọng trung bình ${p.sim.toFixed(2)} — khi dựng, tool dịch nhẹ cả giọng 1 người cho 2 giọng tách ra (Tách 2 giọng quá giống nhau). Phim mới: tool giao 2 chất giọng đối lập ngay từ kịch bản.">Giọng ${esc(names[p.a] || p.a)} và ${esc(names[p.b] || p.b)} còn giống nhau</span>`).join('');
}

function fmStoryHtml(d) {
  if (!(d.shot_list || []).length || !(d.logline || d.question || d.review?.fixed != null || (d.lint || []).length || (d.voice_qa?.pairs || []).length || (d.script_kept || [])[1])) return '';
  const rv = d.review || {};
  const lint = d.lint || [];
  return `<div class="fm-story">
    ${d.logline ? uiTemplate`<p><b>Câu chuyện:</b> ${esc(d.logline)}</p>` : ''}
    ${d.question ? uiTemplate`<p><b>Người xem chờ:</b> ${esc(d.question)}</p>` : ''}
    <div class="fm-story-chips">
      ${rv.fixed != null ? uiTemplate`<span class="chip xs ${rv.fixed ? 'fix' : 'ok'}" title="${esc((rv.issues || []).join('\n') || uiText('Đạo diễn (Muse) đọc lại kịch bản, không thấy chỗ khó hiểu'))}">${ic('check')}Đạo diễn soát: ${rv.fixed ? uiTemplate`sửa ${rv.fixed} shot` : uiText('ổn')}</span>` : ''}
      ${(d.script_kept || [])[1] ? uiTemplate`<span class="chip xs ${d.script_kept[0] >= d.script_kept[1] ? 'ok' : 'warn'}" title="Số câu thoại dạng &quot;Tên: lời&quot; trong kịch bản của bạn có mặt nguyên văn trong phim (câu dài được chia ra nhiều shot vẫn tính)">${ic('captions')}Giữ ${d.script_kept[0]}/${d.script_kept[1]} câu thoại của bạn</span>` : ''}
      ${lint.map((x) => `<span class="chip xs warn">${esc(x)}</span>`).join('')}
      ${fmVoiceChips(d)}
    </div></div>`;
}

/* ---------------- cài đặt */
function fmSettingsHtml(d) {
  const st = d.settings || {};
  const locked = (d.shot_list || []).length > 0;
  const lockTip = locked ? uiText('disabled title="Đã có kịch bản — tạo phim mới nếu muốn đổi"') : '';
  const tabIdea = uiTemplate`
    <div class="cfg-grid-2">
      <div class="sv-idea">
        <div class="sv-speed-head">${ic('sparkles')}<b>Ý tưởng</b><small>${locked ? uiText('đã viết kịch bản') : uiText('Muse viết kịch bản từ đây')}</small></div>
        <textarea class="input sm" id="fmEIdea" rows="5" maxlength="${IDEA_MAX}" ${locked ? 'disabled' : ''}>${esc(st.idea || '')}</textarea>${ideaTools('fmEIdea', locked)}
        <label class="chk fm-use-script" title="Muse giữ đúng thứ tự cảnh, tên nhân vật và lời thoại nguyên văn của kịch bản bạn dán — chỉ chia shot, tả khung hình"><input type="checkbox" id="fmEUseScript" ${st.use_script ? 'checked' : ''} ${lockTip}><span>Dùng nguyên kịch bản của tôi</span></label>
        ${fmScriptHtml(st, 'fmE', locked)}
      </div>
      <div class="cfg-col-stack">
        <label class="field genre-field"><span>Thể loại</span>${genreField('fmEGenre', FM.genres, st.genre, st.genre_text, { cls: 'input sm select', attrs: lockTip })}</label>
        <div class="sv-row">
          <label class="field inline"><span>Thời lượng (phút)</span><input class="input xs num" type="number" id="fmEMinutes" min="1" max="90" value="${st.minutes || 2}" ${lockTip}></label>
          <label class="field inline"><span>Tỷ lệ</span>
            <div class="seg seg-sm" id="fmERatio">${['16:9', '9:16', '1:1'].map((r) => `<button type="button" data-r="${r}" class="${st.ratio === r ? 'on' : ''}">${r}</button>`).join('')}</div></label>
        </div>
        <div class="sv-row">
          <label class="field inline"><span>Thoại</span><select class="input xs select" id="fmELang" ${lockTip}>${svOpts(FM.langs, st.lang)}</select></label>
          <label class="field inline"><span>Kiểu phim</span><select class="input xs select" id="fmEStory" ${lockTip}>${FM_STORY.map(([v, l]) => `<option value="${v}" ${v === (st.story_mode || 'drama') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <label class="chk"><input type="checkbox" id="fmENarr" ${st.narrator ? 'checked' : ''} ${lockTip} ${st.story_mode === 'narrated' ? 'disabled' : ''}><span>Người dẫn</span></label>
        </div>
        <label class="field"><span>Phong cách hình ảnh</span><select class="input sm select" id="fmEStyle">${fmStyleOptions(st.style)}</select></label>
        <label class="field"><span>${st.style === 'custom' ? uiText('Mô tả phong cách (tiếng Anh)') : uiText('Thêm yêu cầu phong cách (tuỳ chọn)')}</span>
          <input class="input sm" id="fmEStyleText" value="${esc(st.style_text || '')}" placeholder="vd: night scenes lit by lanterns"></label>
      </div>
    </div>`;
  const tabVoice = uiTemplate`
    <div class="cfg-grid-2">
      <div class="sv-speed fm-audio">
        <div class="sv-speed-head">${ic('mic')}<b>Giọng &amp; âm thanh thoại</b></div>
        <div class="sv-row">
          <label class="field inline" title="Cả phim 1 vùng giọng; đổi sau khi đã có clip thì chỉ áp dụng clip tạo sau"><span>Giọng vùng</span><select class="input xs select" id="fmEAccent">${svOpts(FM.accents || [], st.accent || 'north')}</select></label>
        </div>
        <div class="sv-row sv-audio fm-vol">
          <span class="sv-audio-lbl">${ic('mic')}Tiếng thoại</span>
          <span class="sv-vol"><input type="range" id="fmEClipVol" min="0" max="2" step="0.05" value="${st.clip_volume}"><small class="mono">${Math.round(st.clip_volume * 100)}%</small></span>
        </div>
        <label class="chk" title="So &quot;dấu vân giọng&quot; mọi câu của từng nhân vật; câu lệch giọng / giống nhân vật khác hơn → tự tạo lại clip, giữ bản giống giọng nhất. Lần đầu tải bộ nhận dạng người nói ~26 MB."><input type="checkbox" id="fmEVoiceCheck" ${st.voice_check !== false ? 'checked' : ''}><span>So giọng giữa các clip (tạo lại câu lệch giọng)</span></label>
        <label class="chk" title="Chỉ với nhân vật đổi trang phục theo cảnh (cải trang, lộ thân phận…): ảnh cảnh vẽ nhân vật mặc bộ đồ của cảnh khác → tự vẽ lại đúng bộ (tối đa 3 lần). Lần đầu tải bộ nhận dạng khuôn mặt ~37 MB."><input type="checkbox" id="fmEOutfitCheck" ${st.outfit_check !== false ? 'checked' : ''}><span>Kiểm trang phục theo cảnh (vẽ lại ảnh mặc nhầm bộ đồ)</span></label>
        <label class="chk" title="Mỗi clip Muse như 1 lần thu riêng (clip ồm, clip mỏng). Khi dựng: chỉnh EQ từng câu cho cùng 'màu giọng' với các câu khác của chính nhân vật đó — như thu cùng 1 micro. Không đổi cao độ."><input type="checkbox" id="fmEVoiceEq" ${st.voice_eq !== false ? 'checked' : ''}><span>Khớp màu giọng từng nhân vật (như thu cùng micro)</span></label>
        <label class="chk" title="2 nhân vật cùng giới mà Muse cho giọng gần như giống nhau (bước so giọng đo được): khi dựng, dịch nhẹ CẢ giọng 1 người (cao độ + âm sắc cùng lúc, như 2 diễn viên khác nhau) — mỗi người vẫn giữ giọng của mình ở mọi câu"><input type="checkbox" id="fmEVoiceSep" ${st.voice_sep !== false ? 'checked' : ''}><span>Tách 2 giọng quá giống nhau</span></label>
        <label class="chk" title="Kéo cao độ từng câu về 1 mức. Đo bằng 2 mô hình nhận dạng giọng: cách này làm các câu của cùng nhân vật KÉM giống nhau hơn (tiếng bị 'xử lý') — chỉ bật khi 1 câu lệch cao độ quá xa"><input type="checkbox" id="fmEVoiceMatch" ${st.voice_match ? 'checked' : ''}><span>Đổi cao độ từng câu về 1 mức <em>(không khuyên dùng)</em></span></label>
        <label class="chk" title="Mọi câu thoại cùng độ lớn, tiếng nền shot im lặng không lấn thoại, shot phản ứng nghe tiếp tiếng của câu vừa nói (L-cut), fade ở mỗi chỗ cắt, nhạc chuẩn theo độ lớn thật của file, cả phim -16 LUFS"><input type="checkbox" id="fmEAudioLevel" ${st.audio_level !== false ? 'checked' : ''}><span>Cân âm lượng thoại + L-cut (chuẩn -16 LUFS)</span></label>
      </div>
      <div class="fm-dub" id="fmDub">${fmDubHtml(d)}</div>
    </div>`;
  const tabCtaMusic = uiTemplate`
    <div class="cfg-grid-2">
      <div class="cfg-col-stack">
        ${fmCtaHtml(st, 'fmE')}
        <div class="sv-row">
          <label class="chk"><input type="checkbox" id="fmESubs" ${st.subtitles ? 'checked' : ''}><span>Phụ đề</span></label>
          <label class="field inline"><span>Cỡ chữ</span><input type="range" id="fmESubScale" min="0.6" max="1.8" step="0.1" value="${st.sub_scale}"></label>
        </div>
        <div class="sv-row">
          <label class="chk" title="Góc trên trái, đầu mỗi cảnh: thời gian + địa điểm (vd: Tối hôm đó · Quán cà phê)"><input type="checkbox" id="fmESceneCards" ${st.scene_cards !== false ? 'checked' : ''}><span>Chữ địa điểm / thời gian</span></label>
          <label class="chk" title="Phía người nói: tên + vai nhân vật ở lần đầu người đó nói"><input type="checkbox" id="fmENameCards" ${st.name_cards !== false ? 'checked' : ''}><span>Tên nhân vật lần đầu</span></label>
          <label class="chk" title="Tiêu đề phim 3 giây trên nền đen ở đầu, shot cuối tối dần về đen"><input type="checkbox" id="fmEBookends" ${st.bookends !== false ? 'checked' : ''}><span>Tiêu đề đầu + tối dần cuối phim</span></label>
        </div>
        <div class="sv-row">
          <label class="chk" title="Phim ngắn nhiều view: 3 giây đầu là khoảnh khắc gay cấn nhất (mặt đang phản ứng / 1 câu gây sốc), nguyên nhân để sau. Tool cắt lại 2–3,5 giây của shot đạo diễn chọn đặt trước tiêu đề — không tốn thêm lượt Muse"><input type="checkbox" id="fmEColdOpen" ${st.cold_open !== false ? 'checked' : ''}><span>Mở đầu nhá (hook)</span></label>
          ${(d.shot_list || []).length ? uiTemplate`<label class="field inline" title="Shot dùng làm đoạn nhá (đạo diễn Muse chọn khi soát kịch bản)"><span>shot</span><select class="input xs select" id="fmEHook"><option value="0">— không —</option>${(d.shot_list || []).map((x) => `<option value="${x.id}" ${+d.hook === x.id ? 'selected' : ''}>#${x.id}${(x.lines || [])[0] ? ` · ${esc(String(x.lines[0].text).slice(0, 28))}` : ` · ${esc(FM_TYPE[x.type]?.[0] || '')}`}</option>`).join('')}</select></label>` : ''}
        </div>
        <div class="sv-row">
          <label class="chk"><input type="checkbox" id="fmERefs" ${st.char_refs ? 'checked' : ''}><span>Đính kèm ảnh nhân vật để giữ đồng bộ</span></label>
          <label class="chk"><input type="checkbox" id="fmEAutoFix" ${st.auto_fix !== false ? 'checked' : ''}><span>Tự sửa cảnh bị từ chối &amp; tạo lại</span></label>
        </div>
        <div class="sv-row sv-logo">
          ${d.logo_url ? `<img src="${esc(d.logo_url)}" alt="">` : ''}
          <label class="btn ghost xs" for="fmLogoFile">${ic('image')}${d.logo_url ? uiText('Đổi logo') : uiText('Logo kênh (tuỳ chọn)')}</label>
          <input type="file" id="fmLogoFile" accept="${IMAGE_FILE_ACCEPT}" hidden>
          ${d.logo_url ? uiTemplate`<button class="btn ghost xs" id="fmLogoDel">${ic('trash')}Bỏ logo</button>` : ''}
        </div>
      </div>
      <div class="fm-music">${fmMusicHtml(d)}</div>
    </div>`;
  const tabSpeed = uiTemplate`
    <div class="cfg-grid-2">
      <div class="cfg-col-stack">
        ${motionHtml('fmE', st, uiText('Cảnh thiếu clip'), ((d.shot_list || []).find((x) => x.image_url) || {}).image_url)}
        <div class="sv-row">
          <label class="field inline" title="Clip Muse quay 24 hình/giây — dựng 24 để chuyển động mượt nhất"><span>FPS</span><select class="input xs select" id="fmEFps">
            ${[24, 25, 30].map((f) => `<option value="${f}" ${(+st.fps || 24) === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
          ${['drama', 'flow'].includes(st.pace || 'flow') ? uiTemplate`<label class="field inline" title="Muse đọc thoại chậm hơn người thật. Dựng nhanh hơn chút cho đối đáp tự nhiên — tiếng giữ nguyên cao độ, hình nhanh theo nên khẩu hình vẫn khớp. Không áp cho câu lồng tiếng VoiceTube."><span>Tốc độ thoại</span><select class="input xs select" id="fmETalk">${FM_TALK.map(([v, l]) => `<option value="${v}" ${Math.abs((+st.talk_speed || 1.1) - v) < 0.01 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
        </div>
        <label class="field"><span>Nhịp dựng</span><select class="input sm select" id="fmEPace">${optList(FM_PACE, st.pace || 'flow')}</select></label>
      </div>
      ${fmSpeedHtml(d)}
    </div>`;
  return cfgTabsHtml('fm', [
    { id: 'idea', label: uiText('Ý tưởng & Kịch bản'), icon: 'sparkles', html: tabIdea },
    { id: 'voice', label: uiText('Giọng & Âm thanh thoại'), icon: 'mic', html: tabVoice },
    { id: 'cta_music', label: uiText('Tương tác & Nhạc nền'), icon: 'music', html: tabCtaMusic },
    { id: 'speed', label: uiText('Tốc độ & Luồng'), icon: 'zap', html: tabSpeed },
  ]);
}

function fmSpeedHtml(d) {
  const cap = d.capacity || { accounts: 0, per_account: [], slots: 0, cpu_render: 1 };
  const st = d.settings || {};
  const per = cap.per_account || []; const vper = cap.vid_per_account || [];
  const shots = d.shot_list || [];
  const left = shots.filter((x) => !x.image_url).length || (shots.length ? 0 : fmScenes(st.minutes, st.pace, st.story_mode));
  const cleft = shots.filter((x) => !x.clip_url).length || (shots.length ? 0 : fmScenes(st.minutes, st.pace, st.story_mode));
  const eta = (cap.slots && left ? left * 80 / cap.slots : 0) + (cap.vid_slots && cleft ? cleft * 140 / cap.vid_slots : 0);   // đo thật: ~80 s/ảnh, ~140 s/clip thoại
  const opt = (n, cur) => `<option value="${n}" ${+cur === n ? 'selected' : ''}>${n}</option>`;
  return uiTemplate`<div class="sv-speed">
    <div class="sv-speed-head">${ic('zap')}<b>Tốc độ</b>${eta ? uiTemplate`<small>≈ ${Math.ceil(eta / 60)} phút cho phần còn lại</small>` : ''}</div>
    ${capLiveHtml(cap)}
    <div class="sv-speed-now"><b>${cap.slots}</b><span>ảnh cùng lúc<small>${per.length ? uiTemplate`${per.length} tài khoản (${per.join(' + ')} luồng ảnh)` : uiText('chưa có tài khoản dùng được')}</small></span></div>
    ${capOffHtml(cap.img_off, uiText('ảnh'))}
    <div class="sv-speed-now"><b>${cap.vid_slots || 0}</b><span>clip cùng lúc<small>${vper.length ? uiTemplate`${vper.length} tài khoản (${vper.join(' + ')} luồng video)` : uiText('chưa có tài khoản dùng được')}</small></span></div>
    ${capOffHtml(cap.vid_off, 'clip')}
    <label class="field inline"><span>Luồng ảnh mỗi tài khoản</span><input class="input xs num" type="number" id="fmImgThreads" min="1" max="1000" value="${per.length ? Math.max(...per) : 5}">
      <button class="btn ghost xs" id="fmImgApply">Áp dụng</button></label>
    <label class="field inline"><span>Luồng video mỗi tài khoản</span><input class="input xs num" type="number" id="fmVidThreads" min="1" max="1000" value="${vper.length ? Math.max(...vper) : 5}">
      <button class="btn ghost xs" id="fmVidApply">Áp dụng</button></label>
    <label class="field inline"><span>Luồng dựng phim</span><select class="input xs select" id="fmERender">
      <option value="0" ${!st.render_threads ? 'selected' : ''}>Tự động (${cap.cpu_render})</option>${[1, 2, 3, 4].map((n) => opt(n, st.render_threads)).join('')}</select></label>
    <small class="hint">Nhanh nhất là thêm tài khoản Muse (tab Tài khoản). Đặt quá nhiều luồng cho 1 tài khoản, Muse có thể chặn bớt.</small>
  </div>`;
}

/* ---------------- nhạc nền */
function fmMusicHtml(d) {
  const st = d.settings || {};
  const mm = st.music_mode || 'auto';
  const live = !!d.busy;
  const src = st.music_src === 'muse' ? uiText('<span class="chip xs fix">Muse tạo</span>') : st.music_src === 'upload' ? uiText('<span class="chip xs">File của bạn</span>') : '';
  return uiTemplate`<h3 class="card-title">${ic('music')}Nhạc nền</h3>
    <div class="seg seg-sm sv-mode" id="fmMusicMode">${FM_MUSIC.map(([v, l, icon, title]) => `<button type="button" data-v="${v}" class="${v === mm ? 'on' : ''}" title="${esc(title)}">${ic(icon)}${l}</button>`).join('')}</div>
    ${mm === 'none' ? uiText('<small class="hint">Phim chỉ có tiếng thoại của nhân vật.</small>') : uiTemplate`
    <div class="sv-audio">
      ${d.music_url ? uiTemplate`<div class="sv-audio-row"><audio src="${esc(d.music_url)}" controls preload="none"></audio></div>
        <div class="sv-audio-row">${src}<small class="sv-audio-name" title="${esc(st.music_name || '')}">${esc(st.music_name || '')}</small>
          <a class="btn ghost xs" href="${esc(d.music_url)}" download="${esc(st.music_name || 'nhac_nen.mp3')}" title="Tải file nhạc về máy">${ic('download')}Tải về</a>
          <button class="btn ghost xs" id="fmMusicDel" title="Bỏ nhạc này" ${live ? 'disabled' : ''}>${ic('trash')}</button></div>`
        : `<small class="hint">${mm === 'auto' ? uiTemplate`Muse sẽ sáng tác nhạc ở bước 2${d.music_text ? `: <i>${esc(d.music_text)}</i>` : uiText(' theo thể loại phim')}.` : uiText('Chưa có file — tải nhạc của bạn lên.')}</small>`}
      <div class="sv-audio-row">
        ${mm === 'auto' ? uiTemplate`<button class="btn ghost xs" data-fmrun="music" ${live || !(d.shots > 0) ? 'disabled' : ''} title="Muse sáng tác bản nhạc mới (thay bản cũ)">${ic('sparkles')}${d.music ? uiText('Muse tạo bản khác') : uiText('Muse tạo nhạc ngay')}</button>` : ''}
        <label class="btn ghost xs">${ic('upload')}Tải nhạc của bạn<input type="file" id="fmMusicFile" accept="${SV_AUDIO}" hidden></label>
      </div>
      <div class="sv-audio-row">
        <span class="sv-audio-lbl">${ic('music')}Âm lượng</span>
        <span class="sv-vol"><input type="range" id="fmMusicVol" min="0" max="1" step="0.05" value="${st.music_volume}"><small class="mono">${Math.round(st.music_volume * 100)}%</small></span>
      </div>
      <label class="chk"><input type="checkbox" id="fmDuck" ${st.duck !== false ? 'checked' : ''}><span>Tự nhỏ nhạc khi nhân vật nói</span></label>
    </div>`}`;
}

/* 1.12.2 — trang phục theo cảnh: nhân vật có từ 2 bộ đồ (cải trang, lộ thân phận…) → mỗi bộ 1 ảnh tham chiếu riêng,
   mỗi cảnh ghi rõ ai mặc bộ nào (không còn đổi đồ qua lại trong cùng 1 cảnh). Bộ đầu tiên dùng ảnh nhân vật ở trên. */
function fmOutfitsHtml(c, d) {
  const outs = c.outfits || [];
  if (outs.length < 2) return '';
  const scenes = (d.scenes || []).filter((sc) => (sc.characters || []).includes(c.id));
  const usedIn = (oid) => scenes.filter((sc) => (sc.wear || {})[c.id] === oid).map((sc) => sc.id.replace(/^s/, '')).join(', ');
  return uiTemplate`<div class="fm-outfits"><span class="fm-voice-lbl">${ic('user')}Trang phục theo cảnh (${outs.length} bộ)</span>
    ${outs.map((o, k) => uiTemplate`<div class="fm-outfit" data-oid="${esc(o.id)}">
      <div class="fm-outfit-img">${o.ref_url ? `<img src="${esc(o.ref_url)}" alt="" data-zoom="${esc(o.ref_url)}">`
        : `<span>${o.ref_status === 'running' || o.ref_status === 'queued' ? uiText('Đang tạo…') : uiText('Chưa có ảnh')}</span>`}</div>
      <div class="fm-outfit-body">
        <input class="input xs" data-of="name" value="${esc(o.name || '')}" title="Tên bộ đồ">
        <small>${[k === 0 ? uiText('Bộ chính — dùng ảnh nhân vật ở trên') : '', usedIn(o.id) ? uiTemplate`cảnh ${usedIn(o.id)}` : ''].filter(Boolean).join(' · ')}</small>
        <textarea class="input xs" data-of="look" rows="2" title="Mô tả bộ đồ (tiếng Anh) — chép vào mọi ảnh của cảnh mặc bộ này">${esc(o.look || '')}</textarea>
        ${k ? uiTemplate`<div class="sv-char-acts"><label class="btn ghost xs" title="Dùng ảnh của bạn cho bộ đồ này">${ic('upload')}Ảnh của bạn<input type="file" data-oup accept="${IMAGE_FILE_ACCEPT}" hidden></label>
          ${o.ref_url ? uiTemplate`<button class="btn ghost xs" data-odel title="Bỏ ảnh để tạo lại">${ic('trash')}</button>` : ''}</div>` : ''}
      </div></div>`).join('')}</div>`;
}

/* ---------------- nhân vật + giọng */
function fmCharsHtml(d) {
  const main = new Set(d.main || []);
  const chars = (d.characters || []).map((c) => uiTemplate`
    <div class="sv-char ${main.has(c.id) ? 'main' : ''}" data-cid="${esc(c.id)}">
      <div class="sv-char-img">${c.ref_url ? `<img src="${esc(c.ref_url)}" alt="" data-zoom="${esc(c.ref_url)}">`
        : `<span>${c.ref_status === 'running' || c.ref_status === 'queued' ? uiText('Đang tạo…') : (main.has(c.id) ? uiText('Chưa có ảnh') : uiText('Phụ'))}</span>`}</div>
      <div class="sv-char-body">
        <input class="input xs" data-cf="name" value="${esc(c.name)}">
        <small>${esc(c.role || '')}${c.ref_src === 'upload' ? uiText(' · <b class="fm-own-tag" title="Vẽ theo đúng ảnh của bạn — tool không dùng mô tả chữ cho mặt / tóc">ảnh của bạn</b>') : ''}</small>
        <textarea class="input xs" data-cf="look" rows="2" title="Ngoại hình cố định (tiếng Anh) — chép vào mọi ảnh">${esc(c.look || '')}</textarea>
        <span class="fm-voice-lbl">${ic('mic')}Giọng nói (cố định)</span>
        <textarea class="input xs fm-voice" data-cf="voice" rows="2" title="Mô tả giọng (tiếng Anh) — gửi y nguyên trong mọi clip để giọng không đổi">${esc(c.voice || '')}</textarea>
        <div class="sv-char-acts">
          <label class="btn ghost xs" title="Dùng ảnh của bạn làm ảnh tham chiếu nhân vật">${ic('upload')}Ảnh của bạn<input type="file" data-cup accept="${IMAGE_FILE_ACCEPT}" hidden></label>
          ${c.ref_url ? uiTemplate`<button class="btn ghost xs" data-cdel title="Bỏ ảnh tham chiếu">${ic('trash')}</button>` : ''}
        </div>
        ${fmOutfitsHtml(c, d)}
      </div>
    </div>`).join('');
  const narr = d.settings?.narrator && (d.characters || []).length ? uiTemplate`
    <div class="sv-char" data-cid="narrator">
      <div class="sv-char-img"><span>${ic('mic')}</span></div>
      <div class="sv-char-body"><b class="fm-narr">Người dẫn chuyện</b><small>giọng kể ngoài khung hình</small>
        <textarea class="input xs fm-voice" data-cf="voice" rows="2">${esc(d.narrator_voice || '')}</textarea></div>
    </div>` : '';
  const props = (d.props || []).map((x) => uiTemplate`
    <div class="sv-char fm-prop" data-cid="${esc(x.id)}">
      <div class="sv-char-img">${x.ref_url ? `<img src="${esc(x.ref_url)}" alt="" data-zoom="${esc(x.ref_url)}">`
        : `<span>${x.ref_status === 'running' || x.ref_status === 'queued' ? uiText('Đang tạo…') : uiText('Đạo cụ')}</span>`}</div>
      <div class="sv-char-body">
        <input class="input xs" data-cf="name" value="${esc(x.name)}">
        <small>Đạo cụ — giữ đúng 1 kiểu trong mọi cảnh</small>${x.ref_src === 'upload' ? uiText('<small><b class="fm-own-tag" title="Vẽ theo đúng ảnh của bạn">ảnh của bạn</b></small>') : ''}
        <textarea class="input xs" data-cf="look" rows="2" title="Mô tả cố định (tiếng Anh) — chép vào mọi ảnh có đạo cụ này">${esc(x.look || '')}</textarea>
        <div class="sv-char-acts">
          <label class="btn ghost xs" title="Dùng ảnh của bạn làm ảnh tham chiếu đạo cụ">${ic('upload')}Ảnh của bạn<input type="file" data-cup accept="${IMAGE_FILE_ACCEPT}" hidden></label>
          ${x.ref_url ? uiTemplate`<button class="btn ghost xs" data-cdel title="Bỏ ảnh tham chiếu">${ic('trash')}</button>` : ''}
        </div>
      </div>
    </div>`).join('');
  return chars + narr + props || uiText('<p class="hint">Bấm <b>Kịch bản</b> (hoặc Làm phim tự động): Muse đặt nhân vật, ngoại hình và giọng nói cố định cho từng người.</p>');
}

/* ---------------- cảnh */
function fmVisibleShots() {
  const list = FM.data?.shot_list || [];
  if (FM.filter === 'missing') return list.filter((s) => !s.image_url);
  if (FM.filter === 'noclip') return list.filter((s) => !s.clip_url || s.stale);
  if (FM.filter === 'error') return list.filter((s) => fmImgBad(s) || fmClipBad(s));
  return list;
}
const fmImgBad = (s) => !s.image_url && !!(s.error || ['error', 'stopped'].includes(s.task_status));
const fmClipBad = (s) => !!s.image_url && (!!s.stale || (!s.clip_url && !!(s.clip_error || ['error', 'stopped'].includes(s.clip_status))));

/* 1.13.0: đổi ảnh nhân vật / bộ đồ / đạo cụ khi các cảnh đã có ảnh → hỏi vẽ lại đúng các cảnh có nhân vật / đồ vật đó
   (+ tạo lại clip của chúng) thay vì bắt khách chọn tay từng cảnh. */
async function fmAskRedraw(id, outfit) {
  const d = FM.data; if (!d || d.busy) return;
  const isProp = (d.props || []).some((x) => x.id === id);
  const sceneWear = (sid) => { const sc = (d.scenes || []).find((x) => x.id === sid); return ((sc || {}).wear || {})[id]; };
  const hit = (d.shot_list || []).filter((s) => s.image_url && (isProp ? (s.props || []).includes(id) : (s.characters || []).includes(id))
    && (!outfit || sceneWear(s.scene_ref) === outfit)).map((s) => s.id);
  if (!hit.length) return;
  const who = isProp ? ((d.props || []).find((x) => x.id === id) || {}).name : ((d.characters || []).find((x) => x.id === id) || {}).name;
  const msg = uiTemplate`Ảnh của ${`<b>${esc(who || '')}</b>`} đã đổi. Vẽ lại ${`<b>${hit.length}</b>`} cảnh có ${isProp ? uiText('đồ vật') : uiText('nhân vật')} này cho khớp ảnh mới?`
    + `<br><small>${uiText('Clip của các cảnh đó cũng được tạo lại.')}</small>`;
  const ok = await confirmDialog(msg, { title: uiText('Vẽ lại cảnh'), ok: uiTemplate`Vẽ lại ${hit.length} cảnh` });
  if (!ok) return;
  try { await api('POST', `/api/film/${FM.cur}/run`, { action: 'redraw', only: hit }); toast(uiTemplate`Đang vẽ lại ${hit.length} cảnh…`, 'success', 2500); loadFilmDetail(); }
  catch (e) { toast(e.message, 'error', 5000); }
}

function renderFmPickBar() {
  const box = $('#fmPickBar'); if (!box || !FM.data) return;
  const ids = new Set((FM.data.shot_list || []).map((s) => s.id));
  [...FM.picked].forEach((id) => { if (!ids.has(id)) FM.picked.delete(id); });
  const n = FM.picked.size;
  const bad = (FM.data.shot_list || []).filter(fmImgBad).length;
  const cbad = (FM.data.shot_list || []).filter(fmClipBad).length;
  const off = FM.data.busy ? 'disabled' : '';
  box.innerHTML = uiTemplate`
    <button class="btn ghost xs" data-pick-bad="img" ${bad ? '' : 'disabled'}>${ic('check')}Chọn ảnh lỗi (${bad})</button>
    <button class="btn ghost xs" data-pick-bad="clip" ${cbad ? '' : 'disabled'} title="Clip lỗi / bị từ chối, hoặc đã sửa lời thoại">${ic('check')}Chọn clip cần làm lại (${cbad})</button>
    ${n ? uiTemplate`<span class="sv-pick-n">Đã chọn ${n}</span>
      <button class="btn ghost xs" data-pick-none>${ic('x')}Bỏ chọn</button>
      <button class="btn xs" data-pick-run="images" ${off}>${ic('refresh')}Tạo lại ảnh</button>
      <button class="btn primary-alt xs" data-pick-run="fix" ${off} title="Muse viết lại mô tả cho hợp chính sách rồi tạo lại ảnh">${ic('wand')}AI sửa + tạo lại ảnh</button>
      <button class="btn xs" data-pick-run="clips" ${off}>${ic('video')}Tạo lại clip</button>
      <button class="btn ghost xs" data-pick-run="fixclip" ${off} title="Muse viết lại hành động cho hợp chính sách rồi tạo lại clip (giữ lời thoại)">${ic('wand')}AI sửa + tạo lại clip</button>` : ''}`;
}

function fmLinesHtml(s, names, narrator) {
  const opts = (cur) => Object.entries(names).map(([id, n]) => `<option value="${esc(id)}" ${id === cur ? 'selected' : ''}>${esc(n)}</option>`).join('')
    + (narrator || cur === 'narrator' ? uiTemplate`<option value="narrator" ${cur === 'narrator' ? 'selected' : ''}>Người dẫn chuyện</option>` : '');
  const lines = s.lines || [];
  return `<div class="fm-lines">${lines.map((ln, k) => uiTemplate`<div class="fm-line" data-li="${k}" data-to="${esc(ln.to || '')}" data-emo="${esc(ln.emotion || '')}">
      <select class="input xs select fm-spk">${opts(ln.speaker)}</select>
      <input class="input xs fm-txt" value="${esc(ln.text)}" placeholder="Lời thoại…" title="${esc(ln.emotion ? uiText('Cách nói: ') + ln.emotion : '')}">
      <button class="btn ghost xs" data-ldel title="Bỏ câu này">${ic('x')}</button></div>`).join('')}
    ${lines.length < 1 ? uiTemplate`<button class="btn ghost xs fm-ladd" data-ladd>${ic('plus')}Câu thoại</button>` : ''}
    ${lines.length > 2 || (lines.length > 1 && new Set(lines.map((x) => x.speaker)).size > 1 && FM.data?.settings?.pace !== 'flow') ? uiText('<small class="sv-err">Shot có 2 người nói — Muse dễ lẫn giọng; nên để 1 người nói / shot</small>') : lines.length === 2 && new Set(lines.map((x) => x.speaker)).size > 1 ? uiText('<small class="fm-hint">Hỏi – đáp trong 1 shot: người thứ nhất nói, người thứ hai đáp, máy lia theo người đáp (nên dùng cho 1 nam – 1 nữ)</small>') : ''}</div>`;
}

function renderFilmShots() {
  const box = $('#fmShots'); if (!box || !FM.data) return;
  renderFmPickBar();
  const all = fmVisibleShots(); const items = all.slice(0, FM.limit);
  const scenes = Object.fromEntries((FM.data.scenes || []).map((sc, k) => [sc.id, { ...sc, n: k + 1 }]));
  const places = Object.fromEntries((FM.data.locations || []).map((l) => [l.id, l.name]));
  const cnames = Object.fromEntries((FM.data.characters || []).map((c) => [c.id, c.name]));
  const beats = Object.fromEntries((FM.data.beats || []).map((b, k) => [b.id, { ...b, n: k + 1 }]));
  let lastBeat = null; let lastScene = null;
  box.innerHTML = items.map((s) => {
    const sc = scenes[s.scene_ref];
    if (sc) {                                                       // 1.9.0: tiêu đề cảnh kiểu kịch bản phim
      const head = s.scene_ref !== lastScene ? uiTemplate`<div class="fm-beat fm-scene"><span class="fm-beat-n">Cảnh ${sc.n}</span><b>${esc(sc.title || '')}</b>
        <span class="fm-beat-name">${[places[sc.location], sc.time].filter(Boolean).map(esc).join(' · ')}${(sc.characters || []).length ? ` · ${sc.characters.map((c) => esc(cnames[c] || c)).join(', ')}` : ''}</span>
        <small>${[[uiText('Muốn'), sc.goal], [uiText('Trở ngại'), sc.obstacle], [uiText('Bước ngoặt'), sc.turn], [uiText('Nối từ cảnh trước'), sc.link], [uiText('Đồ vật'), sc.prop]].filter(([, v]) => v).map(([k, v]) => `<i>${k}:</i> ${esc(v)}`).join(' · ')} · shot ${sc.a}–${sc.b}</small></div>` : '';
      lastScene = s.scene_ref;
      return head + fmShotHtml(s);
    }
    const b = beats[s.beat];
    const head = b && s.beat !== lastBeat ? uiTemplate`<div class="fm-beat"><span class="fm-beat-n">Beat ${b.n}</span><b>${esc(FM_BEAT[b.function] || b.function)}</b><span class="fm-beat-name">${esc(b.name || '')}</span>
      <small>${b.want ? uiTemplate`Muốn: ${esc(b.want)}` : ''}${b.turn ? uiTemplate`${b.want ? ' · ' : ''}Chuyển: ${esc(b.turn)}` : ''} · cảnh ${b.a}–${b.b}</small></div>` : '';
    lastBeat = s.beat;
    return head + fmShotHtml(s);
  }).join('') || `<p class="hint" style="padding:12px">${(FM.data.shot_list || []).length ? uiText('Không có cảnh nào trong bộ lọc này.') : uiText('Chưa có kịch bản — bấm <b>Làm phim tự động</b> hoặc <b>1 · Kịch bản</b>.')}</p>`;
  $('#fmMore').hidden = all.length <= FM.limit;
}

function fmShotHtml(s) {
  const names = Object.fromEntries((FM.data.characters || []).map((c) => [c.id, c.name]));
  const narrator = !!FM.data.settings?.narrator;
  const ratio = (FM.data.settings?.ratio || '16:9').replace(':', ' / ');
  const off = FM.data.busy;
  {
    const busy = ['queued', 'running'].includes(s.task_status);
    const cbusy = ['queued', 'running'].includes(s.clip_status);
    const bad = fmImgBad(s); const cbad = !s.stale && fmClipBad(s);
    const tag = !s.image_url ? '' : s.clip_url ? uiTemplate`<button class="sv-clip-tag ok" data-clip="${esc(s.clip_url)}" title="Xem clip thoại">${ic('play')}clip${s.stale ? uiText(' · lời cũ') : ''}</button>`
      : cbusy ? `<span class="sv-clip-tag">${s.clip_status === 'running' ? `clip ${Math.round(s.clip_progress || 0)}%` : uiText('chờ clip')}</span>`
      : cbad ? uiText('<span class="sv-clip-tag bad">clip lỗi</span>') : '';
    return uiTemplate`<div class="sv-shot ${bad || cbad ? 'bad' : ''} ${FM.picked.has(s.id) ? 'picked' : ''}" data-sid="${s.id}">
      <div class="sv-thumb" style="aspect-ratio:${ratio}">${s.image_url ? `<img src="${esc(s.image_url)}" loading="lazy" alt="" data-zoom="${esc(s.image_url)}">`
        : `<span>${busy ? (s.task_status === 'running' ? uiTemplate`Đang tạo ${Math.round(s.task_progress || 0)}%` : uiText('Chờ tạo')) : bad ? uiText('Lỗi') : uiText('Chưa có ảnh')}</span>`}${tag}${shotTimeTag(s)}</div>
      <div class="sv-shot-body">
        <div class="sv-shot-top"><label class="sv-pick"><input type="checkbox" data-pick ${FM.picked.has(s.id) ? 'checked' : ''}></label><b>#${s.id}</b><span class="mono">${svTime(s.start)} → ${svTime(s.end)}</span>
          ${s.type || (FM.data.scenes || []).length ? uiTemplate`<select class="input xs select fm-type t-${esc(s.type || 'single')}" title="${esc((FM_TYPE[s.type || 'single'] || [])[1] || '')} — đổi rồi Tạo lại ảnh + clip để áp dụng">${Object.entries(FM_TYPE).map(([k, [l]]) => `<option value="${k}" ${(s.type || 'single') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
          ${(FM.data.camera_moves || []).length && (s.type || (FM.data.scenes || []).length) ? uiTemplate`<select class="input xs select fm-cam" title="Chuyển động máy quay của clip (đã thử thật trên Muse) — đổi rồi bấm Tạo lại clip để áp dụng">${fmCamOpts(s)}</select>` : ''}
          ${s.dub_url ? uiTemplate`<button class="chip xs ok" data-dubplay="${esc(s.dub_url)}" title="Nghe câu lồng tiếng VoiceTube (${(+s.dub_dur || 0).toFixed(1)} s)">${ic('mic')}lồng tiếng</button>` : ''}
          ${s.reviewed ? uiText('<span class="chip xs fix" title="Đạo diễn (Muse) đã sửa shot này khi soát kịch bản cho dễ hiểu">đạo diễn sửa</span>') : ''}
          ${(s.props || []).map((x) => { const pr = (FM.data.props || []).find((y) => y.id === x); return pr ? `<span class="chip xs" title="${esc(pr.look || '')}">${ic('box')}${esc(pr.name)}</span>` : ''; }).join('')}
          ${fmMixChip(s)}
          ${(s.characters || []).map((c) => `<span class="chip xs">${esc(names[c] || c)}</span>`).join('')}
          ${s.fallback ? uiText('<span class="chip xs warn" title="Muse bỏ sót cảnh này — hãy viết mô tả và lời thoại">cần sửa</span>') : ''}
          ${s.outfit_bad ? uiText('<span class="chip xs warn" title="Nhân vật trong ảnh vẫn mặc nhầm bộ đồ của cảnh khác sau 3 lần vẽ — bấm Tạo lại ảnh">trang phục</span>') : ''}
          ${s.stale ? uiText('<span class="chip xs warn" title="Lời thoại đã sửa sau khi có clip — bấm Tạo lại clip">lời đã sửa</span>') : ''}
          ${s.fixed ? uiTemplate`<span class="chip xs fix" title="Muse đã viết lại mô tả cho hợp chính sách. Bản gốc: ${esc(s.scene_orig || '')}">AI đã sửa</span><button class="btn ghost xs" data-restore title="Khôi phục mô tả gốc">${ic('rotate')}</button>` : ''}
          ${+s.soft ? `<span class="chip xs warn">${+s.soft >= 2 ? uiText('bản yên bình') : uiText('bản nhẹ')}</span>` : ''}
          ${+s.clip_soft ? uiText('<span class="chip xs warn" title="Clip tạo bằng chuyển động nhẹ hơn do Muse từ chối bản gốc">clip nhẹ</span>') : ''}
          ${fmQaChip(s)}
          <div class="grow"></div>
          <button class="btn ghost xs" data-regen title="Tạo lại ảnh cảnh này (clip cũ sẽ bỏ)" ${busy || off ? 'disabled' : ''}>${ic('refresh')}Ảnh</button>
          <button class="btn ghost xs" data-fixone title="Muse viết lại mô tả cho hợp chính sách rồi tạo lại ảnh" ${busy || off || !s.scene ? 'disabled' : ''}>${ic('wand')}AI sửa</button>
          <button class="btn ghost xs" data-regclip title="Tạo (lại) clip thoại của cảnh này" ${!s.image_url || cbusy || off ? 'disabled' : ''}>${ic('video')}${s.clip_url ? uiText('Tạo lại clip') : uiText('Tạo clip')}</button>
        </div>
        ${fmLinesHtml(s, names, narrator)}
        <textarea class="input xs sv-scene" rows="2" placeholder="Khung hình mở đầu (tiếng Anh)">${esc(s.scene || '')}</textarea>
        <textarea class="input xs sv-motion" rows="1" placeholder="Hành động trong 10 giây (tiếng Anh) — vd: she turns to him, tears fall; slow push-in">${esc(s.motion || '')}</textarea>
        ${s.type || (FM.data.scenes || []).length ? uiTemplate`<textarea class="input xs fm-face" rows="1" placeholder="Biểu cảm (tiếng Anh, tả cơ mặt / cử chỉ) — vd: eyes wide, brows shoot up, lips part, he hides the envelope" title="Biểu cảm hiện rõ trên ảnh + clip — sửa rồi bấm Ảnh + Tạo lại clip">${esc(s.face || '')}</textarea>` : ''}
        ${bad && s.error ? `<small class="sv-err">${esc(s.error)}</small>` : ''}
        ${cbad && s.clip_error ? `<small class="sv-err">Clip: ${esc(s.clip_error)}</small>` : ''}
      </div>
    </div>`;
  }
}

const FM_CAM_DEFAULT = { establish: 'pan_r', two: 'static', single: 'static', reaction: 'push', pov: 'push', insert: 'static' };
function fmCamOpts(s) {
  const moves = FM.data.camera_moves || [];
  const cur = s.camera || FM_CAM_DEFAULT[s.type || 'single'] || 'static';
  return moves.map((m) => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>🎥 ${esc(uiText(m.label))}</option>`).join('');
}
let fmAudioEl = null;
function fmAudio(url) {
  try { if (fmAudioEl) fmAudioEl.pause(); fmAudioEl = new Audio(url); fmAudioEl.play().catch(() => toast(uiText('Không phát được file âm thanh'), 'error')); } catch (e) { toast(e.message, 'error'); }
}
// Bộ chọn giọng Muse dùng chung cho Làm phim + Video Aff
const VT_G = { male: uiText('Nam'), female: uiText('Nữ') };
function vtTags(v) { return [VT_G[v.gender] || v.gender_label, v.accent, v.tone].filter(Boolean); }
const vtSamples = {};
async function vtPlaySample(btn) {
  const vid = btn.dataset.vtsample;
  const lang = (S.page === 'aff' ? AF.data?.settings?.lang : S.page === 'srt' ? SV.data?.settings?.lang : S.page === 'dub' ? (typeof DB !== 'undefined' && DB.lang) : FM.data?.settings?.lang) || '';
  const k = `${vid}|${lang}`;
  if (vtSamples[k]) { fmAudio(vtSamples[k]); return; }
  btn.disabled = true; btn.classList.add('busy');
  try {
    const r = await api('POST', '/api/muse/voices/sample', { voice: vid, lang });
    vtSamples[k] = r.url; fmAudio(r.url);
  } catch (e) { toast(e.message, 'error', 5000); } finally { btn.disabled = false; btn.classList.remove('busy'); }
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-vtsample]'); if (b && !b.disabled) { e.preventDefault(); e.stopPropagation(); vtPlaySample(b); } }, true);

// Dùng chung Muse Voice Picker cho Làm phim + Video Aff (ctx = {base, done(data)})
async function vtOpenPicker(cid, ctx) {
  ctx = ctx || { base: `/api/film/${FM.cur}`, done: (d) => { FM.data = d; renderFilmDub(); } };
  const isAff = ctx.base.startsWith('/api/aff/');
  const curData = isAff ? AF.data : FM.data;
  const st = (curData && curData.settings) || {};
  const cast = (curData && curData.dub_cast) || {};
  const currentId = (cast[cid] && cast[cid].voice) || '';
  const chars = (curData && curData.characters) || [];
  const ch = chars.find((c) => c.id === cid) || (cid === 'narrator' ? { name: uiText('Người dẫn chuyện'), gender: '' } : { name: cid });
  const wantTxt = [VT_G[ch.gender] ? uiTemplate`giọng ${VT_G[ch.gender]}` : '', ch.age ? uiTemplate`${ch.age} tuổi` : '', ch.voice ? String(ch.voice).slice(0, 80) : ''].filter(Boolean).join(' · ');
  const subtitle = `<b>${esc(ch.name || cid)}</b>${wantTxt ? ` — ${esc(wantTxt)}` : ''}`;
  const usedMap = {};
  const charNames = Object.fromEntries(chars.map((c) => [c.id, c.name]));
  charNames.narrator = uiText('Người dẫn chuyện');
  Object.entries(cast).forEach(([k, val]) => {
    if (k !== cid && val && val.voice) {
      usedMap[val.voice] = usedMap[val.voice] || [];
      usedMap[val.voice].push(charNames[k] || k);
    }
  });
  return openMuseVoicePicker({
    title: uiTemplate`Chọn giọng Muse cho ${ch.name || cid}`,
    subtitle,
    currentId,
    defaultLang: st.lang || 'vi',
    defaultGender: ch.gender || '',
    usedMap,
    onPick: async (v) => {
      try {
        ctx.done(await api('POST', `${ctx.base}/cast`, { char: cid, voice: v.id, name: v.name }));
        toast(uiTemplate`Đã chọn giọng “${v.name}” cho ${ch.name || cid}`, 'success', 3000);
      } catch (err) {
        toast(err.message, 'error', 5000);
        return true;
      }
    },
  });
}

function fmDubHtml(d) {
  const st = d.settings || {};
  const vt = S.vt || null;
  const cast = d.dub_cast || {};
  const lines = (d.shot_list || []).filter((x) => (x.lines || []).length === 1);
  const done = lines.filter((x) => x.dub_url).length;
  const names = Object.fromEntries((d.characters || []).map((c) => [c.id, c.name]));
  names.narrator = uiText('Người dẫn chuyện');
  const speakers = [...new Set(lines.map((x) => x.lines[0].speaker))].filter((c) => names[c]);
  const voices = FM.vtVoices || [];
  const keyTxt = !vt || vt.pending ? uiText('Đang kiểm tra kho giọng Muse…') : (vt.has_key || vt.ready) ? uiTemplate`Kho giọng Muse sẵn sàng · ${Number(vt.voice_count || 0).toLocaleString(MuseI18n.locale)} giọng (${vt.accounts || 1} tài khoản)`
    : '';
  const chars = Object.fromEntries((d.characters || []).map((c) => [c.id, c]));
  const vById = Object.fromEntries(voices.map((v) => [v.id, v]));
  const ok = !!(vt && (vt.has_key || vt.ready));
  // 1.9.7: mỗi nhân vật 1 dòng: kịch bản cần giọng gì · giọng đang dùng (nghe mẫu) · Đổi giọng (bộ chọn có lọc) · tốc độ · nghe câu thoại
  const rows = speakers.map((cid) => { const c = cast[cid] || {}; const n = lines.filter((x) => x.lines[0].speaker === cid).length;
    const ch = chars[cid] || (cid === 'narrator' ? { gender: 'male' } : {});
    const want = [VT_G[ch.gender], ch.age ? uiTemplate`${ch.age} tuổi` : '', uiTemplate`${n} câu`].filter(Boolean).join(' · ');
    const v = vById[c.voice] || (c.voice ? { id: c.voice, name: c.name || c.voice } : null);
    const how = !c.voice ? '' : c.manual ? uiText('<span class="chip xs">chọn tay</span>') : c.remembered ? uiText('<span class="chip xs" title="Nhân vật cùng tên đã được chọn giọng này ở phim trước">nhớ từ phim trước</span>') : uiText('<span class="chip xs dim">tự động</span>');
    return uiTemplate`<div class="fm-cast-row" data-castc="${esc(cid)}">
      <div class="fm-cast-who"><b>${esc(names[cid])}</b><small title="${esc(ch.voice || '')}">${esc(want)}${ch.voice ? ` · ${esc(String(ch.voice).slice(0, 60))}` : ''}</small></div>
      <div class="fm-cast-voice">${v ? uiTemplate`<button class="vt-play" data-vtsample="${esc(v.id)}" ${ok ? '' : 'disabled'} title="Nghe thử giọng Muse này (miễn phí)">${ic('play')}</button>
        <span class="fm-cast-vname"><b>${esc(v.name)}</b><small>${esc(vtTags(v).join(' · ') || [c.accent, c.tone].filter(Boolean).join(' · '))}</small></span>${how}`
        : uiText('<span class="hint">chưa có giọng — bấm Phân vai tự động hoặc Đổi giọng</span>')}</div>
      <div class="fm-cast-act"><button class="btn ghost xs" data-vtpick ${ok ? '' : 'disabled'}>${ic('sliders')}Đổi giọng</button>
        <label class="fm-cast-speed" title="Tốc độ đọc (0.80–1.25)">${ic('clock')}<input class="input xs num fm-casts" type="number" min="0.8" max="1.25" step="0.01" value="${(+c.speed || 1).toFixed(2)}"></label>
        <button class="btn ghost xs" data-dubtest ${c.voice && ok ? '' : 'disabled'} title="Đọc thử câu thoại đầu tiên của nhân vật bằng kho giọng Muse (miễn phí)">${ic('mic')}Nghe câu thoại</button></div></div>`; }).join('');
  return uiTemplate`<h3 class="card-title">${ic('mic')}Lồng tiếng Muse <small>giọng cố định cho từng nhân vật</small></h3>
    <label class="chk" title="Đọc lại mọi câu thoại bằng 1 giọng Muse cố định / nhân vật và gắn ID giọng vào prompt video."><input type="checkbox" id="fmEDub" ${st.dub ? 'checked' : ''}><span>Lồng giọng cố định từ kho giọng Muse</span></label>
    ${st.dub ? (vt && !vt.pending && !vt.has_key ? vtKeyHtml() : `<small class="hint fm-dub-key">${keyTxt}</small>`) : uiText('<small class="hint">Đang dùng giọng mặc định trong clip Muse.</small>')}
    ${st.dub && vt && vt.has_key && Array.isArray(FM.vtVoices) && !FM.vtVoices.length && !FM.vtLoading ? uiText('<small class="hint warn-text">Chưa có giọng Muse cho ngôn ngữ của phim này — bấm Đồng bộ kho giọng ở Cài đặt.</small>') : ''}
    ${st.dub ? uiTemplate`${speakers.length ? `<div class="fm-cast">${rows}</div>` : uiText('<small class="hint">Có danh sách nhân vật sau bước Kịch bản</small>')}
      <div class="sv-row"><button class="btn ghost xs" data-dubcast ${vt && vt.has_key && speakers.length ? '' : 'disabled'} title="Chọn giọng theo giới tính, tuổi, vùng miền phim, chất giọng (trầm / sáng / ấm…) — mỗi nhân vật 1 giọng khác nhau">${ic('users')}Phân vai tự động</button>
      <button class="btn xs" data-fmrun="dub" ${d.busy || !(vt && (vt.has_key || vt.ready)) || !lines.length ? 'disabled' : ''} title="Đọc các câu chưa có / đã sửa lời / đổi giọng bằng kho giọng Muse">${ic('mic')}Lồng tiếng ${done}/${lines.length}</button></div>` : ''}`;
}
// 1.9.5 — ô API key VoiceTube ngay tại chỗ chọn lồng tiếng (không phải vào Cài đặt)
function vtKeyHtml() {
  const vt = S.vt;
  if (!vt || vt.pending) return uiText('<small class="hint">Đang kiểm tra kho giọng Muse…</small>');
  if (vt.has_key || vt.ready) return `<small class="hint vt-ok">${ic('check')}Kho giọng Muse sẵn sàng · ${Number(vt.voice_count || 0).toLocaleString(MuseI18n.locale)} giọng (${vt.accounts || 1} tài khoản)</small>`;
  return uiText('<small class="hint warn-text">Chưa có tài khoản Muse nào được bật — vào tab Tài khoản để thêm &amp; đăng nhập.</small>');
}
function vtEnsure(then) {
  if (S.vt && !S.vt.pending) { then?.(); return; }
  if (!S.vt) { S.vt = { has_key: false, pending: true }; api('GET', '/api/muse/voices/status').then((r) => { S.vt = r; vtInfo(r); then?.(); }).catch(() => { S.vt = { has_key: false }; then?.(); }); }
}
// Phim thuyết minh → luôn có người dẫn; gợi ý bật giọng cố định Muse để giọng kể đồng nhất cả phim
function fmStoryPicked(mode, initial = false) {
  const narr = $('#fmNarr'); const narrated = mode === 'narrated';
  if (narr) { if (narrated) narr.checked = true; narr.disabled = narrated; }
  if (narrated && !initial) {
    const on = $('#fmDubSeg [data-v="on"]');
    if (on) $$('button', on.parentElement).forEach((x) => x.classList.toggle('on', x === on));
    toast(uiText('Phim thuyết minh: đã bật người dẫn chuyện + giọng cố định Muse để giọng kể đồng nhất cả phim'), 'info', 4500);
  }
}
function fmDubCreateRefresh() {
  const box = $('#fmDubKey'); if (!box) return;
  const on = ($('#fmDubSeg button.on')?.dataset.v || 'off') === 'on';
  box.hidden = !on; if (on) box.innerHTML = vtKeyHtml();
}
// giọng vùng (Bắc / Trung / Nam) chỉ có nghĩa với tiếng Việt
function accentToggle(langSel, accentSel) {
  const l = $(langSel), a = $(accentSel); if (!l || !a) return;
  const f = a.closest('.field') || a.closest('label'); if (f) f.style.display = l.value !== 'vi' ? 'none' : '';
}

function renderFilmDub() {
  const box = $('#fmDub'); if (!box || !FM.data) return;
  if (FM.vtVoicesLang && FM.vtVoicesLang !== (FM.data.settings?.lang || 'vi')) FM.vtVoices = null;   // đổi ngôn ngữ phim
  box.innerHTML = fmDubHtml(FM.data);
  if (!S.vt) { S.vt = { has_key: false, pending: true }; api('GET', '/api/muse/voices/status').then((r) => { S.vt = r; renderFilmDub(); }).catch(() => {}); }
  else if (FM.data.settings?.dub && (S.vt.has_key || S.vt.ready) && !FM.vtVoices && !FM.vtLoading) {
    FM.vtLoading = true;
    const lang = FM.data.settings?.lang || 'vi';
    api('GET', `/api/muse/voices?lang=${encodeURIComponent(lang)}`).then((r) => { FM.vtVoices = r.voices || []; FM.vtVoicesLang = lang; renderFilmDub(); })
      .catch((e) => toast(e.message, 'error', 5000)).finally(() => { FM.vtLoading = false; });
  }
}
function fmMixChip(s) {
  const m = s.mix; if (!m) return '';
  const bits = [];
  if (m.lcut) bits.push(uiText('nghe tiếp tiếng câu trước (L-cut)'));
  if (m.stray) bits.push(uiText('vùi tiếng người lạ trong shot im lặng'));
  if (m.eq) bits.push(uiText('khớp màu giọng với các câu khác của nhân vật'));
  if (m.sep) bits.push(uiTemplate`tách giọng khỏi nhân vật giống giọng (${m.sep > 0 ? '+' : ''}${(+m.sep).toFixed(1)} cung cả giọng)`);
  if (Math.abs(m.shift || 0) >= 0.6) bits.push(uiTemplate`cao độ ${m.shift > 0 ? '+' : ''}${m.shift.toFixed(1)} cung`);
  if (Math.abs(m.gain || 0) >= 0.5) bits.push(uiTemplate`âm lượng ${m.gain > 0 ? '+' : ''}${m.gain.toFixed(1)} dB`);
  return bits.length ? uiTemplate`<span class="chip xs" title="Lần dựng gần nhất: ${esc(bits.join(' · '))}">${ic('sliders')}cân âm</span>` : '';
}

const FM_QA = { no_speech: uiText('không có lời'), wrong_text: uiText('nói sai câu'), extra: uiText('nói thêm câu lạ'), stutter: uiText('đọc lắp / lặp chữ'), partial: uiText('thiếu vài chữ'), voice: uiText('giọng không hợp nhân vật'),
  voice_drift: uiText('lệch giọng nhân vật'), silent: uiText('clip im lặng — Muse không nhép thoại'), face_drift: uiText('mặt người dẫn bị đổi') };
function fmQaChip(s) {
  const q = s.qa; if (!q || !s.clip_url || !(s.lines || []).length) return '';
  const heard = q.heard ? uiTemplate` — nghe được: "${q.heard}"` : '';
  const take = s.takes > 1 ? uiTemplate` (lần tạo ${s.takes})` : '';
  const names = Object.fromEntries((FM.data?.characters || []).map((c) => [c.id, c.name]));
  const vs = q.vsim != null ? uiTemplate` · giống giọng các câu khác của nhân vật ${q.vsim.toFixed(2)}${q.vnear && q.vmargin != null && q.vmargin < 0.05 ? uiTemplate` (gần giọng ${names[q.vnear] || q.vnear})` : ''}` : '';
  const variant = q.variant === 'silent' || s.clip_variant === 'silent' ? uiText(' · Muse từ chối nhép đúng câu thoại ở khung hình này nên tạo clip im lặng (bật Lồng tiếng để có giọng đọc, hoặc sửa lời / tạo lại ảnh cảnh rồi Tạo lại clip)')
    : q.variant === 'voiceover' || s.clip_variant === 'voiceover' ? uiText(' · Muse từ chối nhép đúng câu thoại nên tạo bản lồng tiếng (miệng không khớp lời)') : '';
  const fm = q.fmin != null ? uiTemplate` · mặt người dẫn trong clip giống ảnh gốc ${q.fmin.toFixed(2)} (thấp nhất)` : '';
  const tip = (q.engine === 'asr' ? uiTemplate`Tool nghe lại clip: khớp ${Math.round((q.match || 0) * 100)}% lời thoại` : uiText('Tool kiểm tra clip có tiếng nói')) + (q.f0 ? uiTemplate` · giọng ~${q.f0} Hz` : '') + vs + fm + heard + take + variant;
  if (q.ok && !q.issue) return `<span class="chip xs ok" title="${esc(tip)}">${ic('check')}${q.engine === 'asr' ? uiTemplate`lời khớp ${Math.round((q.match || 0) * 100)}%` : uiText('có lời')}</span>`;
  if (q.ok) return `<span class="chip xs warn" title="${esc(tip)}">${FM_QA[q.issue] || q.issue}</span>`;
  return `<span class="chip xs bad" title="${esc(tip)}">${ic('info')}${FM_QA[q.issue] || uiText('lỗi lời thoại')}${take}</span>`;
}

async function fmSave(patch) {
  try { FM.data = await api('POST', `/api/film/${FM.cur}/settings`, patch); renderFilmMain(); } catch (e) { toast(e.message, 'error', 5000); renderFilmMain(); }
}

function fmCollectLines(box) {
  return $$('.fm-line', box).map((r) => ({ speaker: $('.fm-spk', r).value, to: r.dataset.to || '', text: $('.fm-txt', r).value.trim(),
    ...(r.dataset.emo ? { emotion: r.dataset.emo } : {}) })).filter((x) => x.text);
}

async function fmSaveLines(sbox) {
  const sid = +sbox.dataset.sid;
  try {
    FM.data = await api('POST', `/api/film/${FM.cur}/shot`, { id: sid, lines: fmCollectLines(sbox) });
    const s = (FM.data.shot_list || []).find((x) => x.id === sid);
    toast(s?.stale ? uiTemplate`Đã lưu lời thoại cảnh #${sid} — bấm Tạo lại clip để nhân vật nói lời mới` : uiTemplate`Đã lưu lời thoại cảnh #${sid}`, 'success', 2200);
    if (s && sbox.isConnected) sbox.outerHTML = fmShotHtml(s);      // chỉ vẽ lại cảnh này (không làm mất chỗ đang gõ ở cảnh khác)
    renderFilmHead(); renderFmPickBar();
  } catch (err) { toast(err.message, 'error', 5000); }
}

function fmPlay(url, title) {
  const d = FM.data; if (!url && !d?.video_url) return;
  openModal({ title: title || d.name, icon: 'film', wide: true, body: `<video src="${esc(url || d.video_url)}" controls autoplay style="width:100%;border-radius:10px;background:#000"></video>`,
    foot: url ? [{ label: uiText('Đóng'), cls: 'ghost' }] : [{ label: uiText('Mở thư mục'), cls: 'ghost', icon: 'folder-open', onClick: () => openPath(d.video_path, true) }, { label: uiText('Đóng'), cls: 'ghost' }] });
}

async function fmRun(action, only) {
  const labels = { all: uiText('làm phim tự động'), continue: uiText('chạy tiếp'), script: uiText('viết kịch bản'), music: uiText('tạo nhạc nền'), refs: uiText('tạo ảnh nhân vật'),
    images: uiText('tạo ảnh cảnh'), clips: uiText('tạo clip thoại'), render: uiText('dựng phim'), fix: uiText('AI sửa prompt + tạo lại ảnh'), fixclip: uiText('AI sửa + tạo lại clip'),
    dub: uiText('tạo giọng đọc Muse') };
  try {
    await api('POST', `/api/film/${FM.cur}/run`, only ? { action, only } : { action });
    toast(uiTemplate`Đang ${labels[action] || action}${only ? uiTemplate` cho ${only.length} cảnh` : ''}`, 'success', 2000);
    loadFilmDetail();
  } catch (err) { toast(err.message, 'error', 5000); }
}

function bindFilm() {
  $('#fmNewBtn').onclick = () => {
    if (FM.kind === 'series') { SR.creating = true; renderSeriesList(); renderSeriesMain(); return; }
    FM.creating = true; renderFilmList(); renderFilmMain();
  };
  const kind = $('#fmKind');
  if (kind) kind.onclick = (e) => { const b = e.target.closest('[data-k]'); if (b && b.dataset.k !== FM.kind) fmSetKind(b.dataset.k); };
  $('#fmList').onclick = (e) => {
    if (FM.kind === 'series') {
      if (e.target.closest('[data-srnew]')) { SR.creating = true; renderSeriesList(); renderSeriesMain(); return; }
      if (e.target.closest('[data-queue]')) { openQueue('film'); return; }
      const sb = e.target.closest('[data-sr]'); if (!sb) return;
      SR.cur = +sb.dataset.sr; SR.creating = false; store.set('seriesCur', SR.cur);
      renderSeriesList(); loadSeriesDetail(); return;
    }
    if (e.target.closest('[data-fmnew]')) { FM.creating = true; renderFilmList(); renderFilmMain(); return; }
    if (e.target.closest('[data-queue]')) { openQueue('film'); return; }
    const b = e.target.closest('[data-fm]'); if (!b) return;
    FM.cur = +b.dataset.fm; FM.creating = false; store.set('filmCur', FM.cur); FM.filter = 'all'; FM.limit = 40; FM.picked.clear();
    renderFilmList(); loadFilmDetail();
  };
  const main = $('#fmMain');
  main.addEventListener('input', (e) => {
    if (e.target.id === 'fmMinutes') fmUpdateEstimate();
    if (e.target.id === 'fmScriptBy') {            // đổi Muse ↔ AI Plugins → vẽ lại dòng & model
      const by = e.target.value; const row = e.target.closest('.fm-script-by');
      const draw = () => {
        if (!row?.isConnected) return;
        const eng = by !== 'muse' ? fmScriptEngineMeta(by) : null;
        const isApi = !!(eng && (eng.kind === 'api' || eng.kind === 'openai_compat'));
        row.outerHTML = fmScriptHtml({ script_engine: by, script_model: '', plan_threads: isApi ? 6 : 3 }, 'fm');
      };
      if (by !== 'muse' && !(S.scriptEngines && S.scriptEngines.length)) loadPlugins().then(draw).catch(draw); else draw();
    }
    if (e.target.closest('.fm-own')) { fmOwnEvent(e); return; }       // 1.13.0: nhân vật / đồ vật của bạn
    if (e.target.matches('input[type=range]')) { const m = e.target.parentElement.querySelector('.mono'); if (m) m.textContent = `${Math.round(e.target.value * 100)}%`; }
  });
  main.addEventListener('click', async (e) => {
    const t = e.target;
    // --- 1.13.25 kêu gọi tương tác (form tạo phim lẻ / phim bộ + khung sửa phim)
    const ctab = t.closest('.fm-cta [data-v]');
    if (ctab) {
      const box = ctab.closest('.fm-cta');
      $$('button', ctab.parentElement).forEach((x) => x.classList.toggle('on', x === ctab));
      const more = $('.fm-cta-more', box); if (more) more.hidden = ctab.dataset.v === 'off';
      if (box.dataset.cta === 'fmE' && FM.data) await fmSave(fmCtaVal('fmE'));
      return;
    }
    // --- form tạo phim
    if (t.closest('.fm-own') && await fmOwnEvent(e)) return;          // 1.13.0: nhân vật / đồ vật của bạn
    const segb = t.closest('#fmRatio [data-v], #fmMusic [data-v], #fmDubSeg [data-v], #fmStory [data-v], #fmPace [data-v]');
    if (segb) {
      $$('button', segb.parentElement).forEach((x) => x.classList.toggle('on', x === segb)); fmUpdateEstimate();
      if (segb.closest('#fmStory')) fmStoryPicked(segb.dataset.v);
      if (segb.closest('#fmDubSeg, #fmStory')) { fmDubCreateRefresh(); vtEnsure(fmDubCreateRefresh); }
      return;
    }
    if (FM.kind === 'series') { srClick(e); return; }
    const back = t.closest('[data-srback]');
    if (back) { SR.cur = +back.dataset.srback; SR.creating = false; store.set('seriesCur', SR.cur); fmSetKind('series'); return; }
    if (t.closest('#fmGo')) { fmCreate(true); return; }
    if (t.closest('#fmBulk')) { const { idea, own, ...rest } = fmCreateSettings(); store.set('filmDraft', { ...rest, idea: '' }); fmBulkDialog(); return; }
    if (t.closest('#fmCreateOnly')) { fmCreate(false); return; }
    if (t.closest('#fmCancelNew')) { FM.creating = false; if (!FM.cur && FM.list.length) FM.cur = FM.list[0].id; renderFilmList(); loadFilmDetail(); return; }
    if (!FM.data) return;
    // --- phim đang mở
    const zoom = t.closest('[data-zoom]'); if (zoom) { svZoom(zoom.dataset.zoom); return; }
    const clip = t.closest('[data-clip]'); if (clip) { fmPlay(clip.dataset.clip, uiTemplate`Clip cảnh #${clip.closest('[data-sid]')?.dataset.sid || ''}`); return; }
    const dplay = t.closest('[data-dubplay]'); if (dplay) { fmAudio(dplay.dataset.dubplay); return; }
    if (t.closest('[data-goset]')) { showPage('settings'); return; }
    const vpick = t.closest('[data-vtpick]');
    if (vpick) { vtOpenPicker(vpick.closest('[data-castc]').dataset.castc); return; }
    if (t.closest('[data-dubcast]')) {
      try { FM.data = await api('POST', `/api/film/${FM.cur}/cast`, { auto: true }); renderFilmDub(); toast(uiText('Đã phân vai giọng theo giới tính, tuổi, vùng miền và chất giọng của từng nhân vật'), 'success', 3000); }
      catch (err) { toast(err.message, 'error', 6000); } return;
    }
    const dtest = t.closest('[data-dubtest]');
    if (dtest) {
      const cid = dtest.closest('[data-castc]').dataset.castc; dtest.disabled = true;
      toast(uiText('Muse đang đọc thử câu đầu của nhân vật…'), 'info', 2500);
      try { const r = await api('POST', `/api/film/${FM.cur}/dubtest`, { char: cid }); fmAudio(r.url); loadFilmDetail(); }
      catch (err) { toast(err.message, 'error', 6000); } finally { dtest.disabled = false; } return;
    }
    const run = t.closest('[data-fmrun]');
    if (run) {
      const action = run.dataset.fmrun;
      // 1.13.4: kịch bản viết dở → bấm là viết nốt (không thay gì cả) nên không hỏi xác nhận "thay toàn bộ"
      if (action === 'script' && FM.data.shots > 0 && !FM.data.script_partial && !confirm(uiText('Viết lại kịch bản sẽ thay toàn bộ nhân vật, cảnh và lời thoại hiện có. Tiếp tục?'))) return;
      if (action === 'music' && FM.data.music && !confirm(uiText('Muse sẽ sáng tác bản nhạc mới thay bản hiện tại. Tiếp tục?'))) return;
      fmRun(action); return;
    }
    if (t.closest('#fmStop')) { try { await api('POST', `/api/film/${FM.cur}/stop`); loadFilmDetail(); } catch (err) { toast(err.message, 'error'); } return; }
    if (t.closest('#fmPlay')) { fmPlay(); return; }
    if (t.closest('#fmReveal')) { openPath(FM.data.video_path, true); return; }
    if (t.closest('#fmDel')) {
      if (!confirm(uiTemplate`Xoá dự án phim "${FM.data.name}"? Ảnh, clip và phim đã tạo vẫn còn trong Studio / Thư viện.`)) return;
      try { await api('DELETE', `/api/film/${FM.cur}`); FM.cur = null; FM.data = null; store.set('filmCur', null); loadFilm(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (t.closest('#fmLogoDel')) { fmSave({ logo: '' }); return; }
    const mm = t.closest('#fmMusicMode [data-v]');
    if (mm) { if (mm.dataset.v !== FM.data.settings?.music_mode) fmSave({ music_mode: mm.dataset.v }); return; }
    if (t.closest('#fmMusicDel')) { try { FM.data = await api('DELETE', `/api/film/${FM.cur}/audio`); renderFilmMain(); } catch (err) { toast(err.message, 'error'); } return; }
    const ratio = t.closest('#fmERatio [data-r]'); if (ratio) { fmSave({ ratio: ratio.dataset.r }); return; }
    for (const [btn, inp, key] of [['#fmImgApply', '#fmImgThreads', 'img_threads'], ['#fmVidApply', '#fmVidThreads', 'vid_threads']]) {
      if (t.closest(btn)) {
        const n = Math.max(1, Math.min(1000, +$(inp).value || 1));
        try { const cap = await api('POST', '/api/srt/threads', { [key]: n }); toast(uiTemplate`Đã đặt ${n} luồng ${key === 'img_threads' ? uiText('ảnh') : 'video'} cho ${cap.updated || cap.accounts} tài khoản`, 'success', 3000); loadFilmDetail(); } catch (err) { toast(err.message, 'error', 5000); }
        return;
      }
    }
    const f = t.closest('#fmFilter [data-f]'); if (f) { FM.filter = f.dataset.f; FM.limit = 40; $$('#fmFilter button').forEach((x) => x.classList.toggle('on', x === f)); renderFilmShots(); return; }
    if (t.closest('#btnFmMore')) { FM.limit += 40; renderFilmShots(); return; }
    const odel = t.closest('[data-odel]');
    if (odel) { try { FM.data = await api('POST', `/api/film/${FM.cur}/character`, { id: odel.closest('[data-cid]').dataset.cid, outfit: odel.closest('[data-oid]').dataset.oid, ref: '' }); renderFilmMain(); } catch (err) { toast(err.message, 'error'); } return; }
    const cdel = t.closest('[data-cdel]');
    if (cdel) { try { FM.data = await api('POST', `/api/film/${FM.cur}/character`, { id: cdel.closest('[data-cid]').dataset.cid, ref: '' }); renderFilmMain(); } catch (err) { toast(err.message, 'error'); } return; }
    const sbox = t.closest('[data-sid]');
    const sid = sbox ? +sbox.dataset.sid : 0;
    if (t.closest('[data-ladd]')) {
      const box = t.closest('.fm-lines');
      const first = Object.keys(Object.fromEntries((FM.data.characters || []).map((c) => [c.id, 1])))[0] || 'narrator';
      const row = document.createElement('div');
      row.className = 'fm-line';
      row.innerHTML = uiTemplate`<select class="input xs select fm-spk">${(FM.data.characters || []).map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}${FM.data.settings?.narrator ? uiText('<option value="narrator">Người dẫn chuyện</option>') : ''}</select>
        <input class="input xs fm-txt" placeholder="Lời thoại…"><button class="btn ghost xs" data-ldel>${ic('x')}</button>`;
      $('.fm-spk', row).value = first;
      box.insertBefore(row, t.closest('[data-ladd]'));
      if ($$('.fm-line', box).length >= 3) t.closest('[data-ladd]').remove();
      $('.fm-txt', row).focus();
      return;
    }
    if (t.closest('[data-ldel]')) { t.closest('.fm-line').remove(); fmSaveLines(sbox); return; }
    if (t.closest('[data-regen]')) { fmRun('images', [sid]); return; }
    if (t.closest('[data-fixone]')) { fmRun('fix', [sid]); return; }
    if (t.closest('[data-regclip]')) { fmRun('clips', [sid]); return; }
    if (t.closest('[data-restore]')) {
      const shot = (FM.data.shot_list || []).find((x) => x.id === sid);
      if (shot?.scene_orig) { try { FM.data = await api('POST', `/api/film/${FM.cur}/shot`, { id: sid, scene: shot.scene_orig }); renderFilmMain(); } catch (err) { toast(err.message, 'error'); } }
      return;
    }
    const pbad = t.closest('[data-pick-bad]');
    if (pbad) { (FM.data.shot_list || []).filter(pbad.dataset.pickBad === 'clip' ? fmClipBad : fmImgBad).forEach((x) => FM.picked.add(x.id)); FM.filter = 'error'; renderFilmMain(); return; }
    if (t.closest('[data-pick-none]')) { FM.picked.clear(); renderFilmShots(); return; }
    const prun = t.closest('[data-pick-run]');
    if (prun) { const only = [...FM.picked].sort((a, b) => a - b); if (!only.length) return; FM.picked.clear(); fmRun(prun.dataset.pickRun, only); }
  });
  main.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'fmLang') { accentToggle('#fmLang', '#fmAccent'); return; }
    if (t.id === 'fmGenre') { genreToggle(t); return; }              // 1.13.10: phim mới / phim bộ mới — thể loại tự nhập
    if (t.closest('.fm-own')) { await fmOwnEvent(e); return; }        // 1.13.0: ảnh / giới tính nhân vật của bạn
    if (FM.kind === 'series') { srChange(e); return; }
    if (!FM.data || FM.creating) return;
    if (t.id === 'fmEGenre' || t.id === 'fmEGenreText') {      // 1.13.10: thể loại tự nhập
      if (t.id === 'fmEGenre') genreToggle(t);
      if (t.id === 'fmEGenre' && t.value === 'custom' && !$('#fmEGenreText').value.trim()) return;
      return fmSave(genreVal('fmEGenre'));
    }
    if (t.id === 'fmECtaChannel' || t.id === 'fmECtaAsk') return fmSave(fmCtaVal('fmE'));   // 1.13.25 kêu gọi tương tác
    const map = { fmEIdea: ['idea', 'value'], fmEMinutes: ['minutes', 'num'], fmELang: ['lang', 'value'],
      fmENarr: ['narrator', 'checked'], fmEUseScript: ['use_script', 'checked'], fmEStory: ['story_mode', 'value'], fmEStyle: ['style', 'value'], fmEStyleText: ['style_text', 'value'], fmESubs: ['subtitles', 'checked'],
      fmESubScale: ['sub_scale', 'num'], fmEClipVol: ['clip_volume', 'num'], fmERefs: ['char_refs', 'checked'], fmEAutoFix: ['auto_fix', 'checked'],
      fmEMotion: ['motion', 'value'], fmEMotionStrength: ['motion_strength', 'value'], fmEShake: ['shake', 'value'], fmEFps: ['fps', 'num'],
      fmEAccent: ['accent', 'value'], fmEPace: ['pace', 'value'], fmETalk: ['talk_speed', 'num'], fmERender: ['render_threads', 'num'], fmMusicVol: ['music_volume', 'num'], fmDuck: ['duck', 'checked'],
      fmESceneCards: ['scene_cards', 'checked'], fmENameCards: ['name_cards', 'checked'], fmEBookends: ['bookends', 'checked'],
      fmEVoiceCheck: ['voice_check', 'checked'], fmEVoiceMatch: ['voice_match', 'checked'], fmEAudioLevel: ['audio_level', 'checked'],
      fmEOutfitCheck: ['outfit_check', 'checked'], fmEScriptThreads: ['plan_threads', 'num'],
      fmEScriptModel: ['script_model', 'value'],
      fmEVoiceEq: ['voice_eq', 'checked'], fmEVoiceSep: ['voice_sep', 'checked'], fmEDub: ['dub', 'checked'],
      fmEColdOpen: ['cold_open', 'checked'], fmEHook: ['hook', 'num'] };
    try {
      if (['fmEMotion', 'fmEMotionStrength', 'fmEShake'].includes(t.id)) mvLive('fmE', t);
      if (t.id === 'fmEScriptBy') {
        const by = t.value;
        const eng = by !== 'muse' ? fmScriptEngineMeta(by) : null;
        const isApi = !!(eng && (eng.kind === 'api' || eng.kind === 'openai_compat'));
        const threads = +($('#fmEScriptThreads')?.value || (isApi ? 6 : 3));
        return fmSave({ script_engine: by, script_model: '', plan_threads: threads });
      }
      if (map[t.id]) { const [key, how] = map[t.id]; return fmSave({ [key]: how === 'checked' ? t.checked : how === 'num' ? +t.value : t.value }); }
      if (t.id === 'fmLogoFile' && t.files[0]) { const fid = await svUpload(t.files[0]); return fmSave({ logo: fid }); }
      if (t.id === 'fmMusicFile' && t.files[0]) {
        const f = t.files[0];
        if (f.size > 300 * 1024 * 1024) { toast(uiText('File nhạc quá lớn (tối đa 300 MB)'), 'error'); return; }
        toast(uiTemplate`Đang tải ${f.name}…`, 'info', 2000);
        FM.data = await api('POST', `/api/film/${FM.cur}/audio?name=${encodeURIComponent(f.name)}`, undefined, f);
        renderFilmMain(); toast(uiText('Đã gắn nhạc nền của bạn — áp dụng khi dựng phim'), 'success', 2500); return;
      }
      if (t.matches('[data-pick]')) { const sid = +t.closest('[data-sid]').dataset.sid; if (t.checked) FM.picked.add(sid); else FM.picked.delete(sid); t.closest('.sv-shot').classList.toggle('picked', t.checked); renderFmPickBar(); return; }
      const cbox = t.closest('[data-cid]');
      const obox = t.closest('[data-oid]');
      if (cbox && obox && t.dataset.of) {          // 1.12.2: sửa tên / mô tả 1 bộ trang phục
        FM.data = await api('POST', `/api/film/${FM.cur}/character`, { id: cbox.dataset.cid, outfit: obox.dataset.oid, [t.dataset.of]: t.value });
        toast(uiText('Đã lưu trang phục — áp dụng cho ảnh tạo sau'), 'success', 1800); return;
      }
      if (cbox && obox && t.matches('[data-oup]') && t.files[0]) {
        const fid = await svUpload(t.files[0]);
        FM.data = await api('POST', `/api/film/${FM.cur}/character`, { id: cbox.dataset.cid, outfit: obox.dataset.oid, ref: fid }); renderFilmMain();
        fmAskRedraw(cbox.dataset.cid, obox.dataset.oid); return;
      }
      if (cbox && t.dataset.cf) {
        FM.data = await api('POST', `/api/film/${FM.cur}/character`, { id: cbox.dataset.cid, [t.dataset.cf]: t.value });
        toast(t.dataset.cf === 'voice' ? uiText('Đã lưu giọng nói — áp dụng cho clip tạo sau') : uiText('Đã lưu nhân vật — áp dụng cho ảnh tạo sau'), 'success', 1800); return;
      }
      if (cbox && t.matches('[data-cup]') && t.files[0]) { const fid = await svUpload(t.files[0]); FM.data = await api('POST', `/api/film/${FM.cur}/character`, { id: cbox.dataset.cid, ref: fid }); renderFilmMain(); fmAskRedraw(cbox.dataset.cid); return; }
      const sbox = t.closest('[data-sid]');
      if (sbox && (t.classList.contains('fm-spk') || t.classList.contains('fm-txt'))) {
        if (t.classList.contains('fm-spk') && !$('.fm-txt', t.closest('.fm-line')).value.trim()) return;   // câu mới chưa có lời → chờ gõ
        await fmSaveLines(sbox); return;
      }
      if (sbox && t.classList.contains('fm-face')) { FM.data = await api('POST', `/api/film/${FM.cur}/shot`, { id: +sbox.dataset.sid, face: t.value }); toast(uiTemplate`Đã lưu biểu cảm shot #${sbox.dataset.sid} — bấm Ảnh rồi Tạo lại clip để áp dụng`, 'success', 2200); return; }
      if (sbox && t.classList.contains('fm-cam')) {
        FM.data = await api('POST', `/api/film/${FM.cur}/shot`, { id: +sbox.dataset.sid, camera: t.value });
        toast(uiTemplate`Đã đổi máy quay shot #${sbox.dataset.sid} — bấm Tạo lại clip để áp dụng`, 'success', 2200); return;
      }
      const crow = t.closest('[data-castc]');
      if (crow && (t.classList.contains('fm-castv') || t.classList.contains('fm-casts'))) {
        const body = { char: crow.dataset.castc, ...(t.classList.contains('fm-castv') ? { voice: t.value } : { speed: +t.value }) };
        FM.data = await api('POST', `/api/film/${FM.cur}/cast`, body); renderFilmDub();
        toast(uiText('Đã đổi giọng — câu đã lồng của nhân vật này sẽ đọc lại khi bấm Lồng tiếng'), 'success', 2600); return;
      }
      if (sbox && t.classList.contains('fm-type')) {
        FM.data = await api('POST', `/api/film/${FM.cur}/shot`, { id: +sbox.dataset.sid, type: t.value });
        const s = (FM.data.shot_list || []).find((x) => x.id === +sbox.dataset.sid);
        if (s && sbox.isConnected) sbox.outerHTML = fmShotHtml(s);
        toast(uiTemplate`Đã đổi shot #${sbox.dataset.sid} sang ${FM_TYPE[t.value]?.[0] || t.value} — bấm Ảnh rồi Tạo lại clip để áp dụng`, 'success', 2600); return;
      }
      if (sbox && t.classList.contains('sv-scene')) { FM.data = await api('POST', `/api/film/${FM.cur}/shot`, { id: +sbox.dataset.sid, scene: t.value }); toast(uiTemplate`Đã lưu khung hình cảnh #${sbox.dataset.sid}`, 'success', 1400); }
      if (sbox && t.classList.contains('sv-motion')) { FM.data = await api('POST', `/api/film/${FM.cur}/shot`, { id: +sbox.dataset.sid, motion: t.value }); toast(uiTemplate`Đã lưu hành động cảnh #${sbox.dataset.sid} — áp dụng khi tạo lại clip`, 'success', 1800); }
    } catch (err) { toast(err.message, 'error', 5000); }
  });
}

/* ==================================================================== PHIM BỘ (1.10.0) — trong tab Làm phim */
const SR = { list: [], cur: store.get('seriesCur', null), data: null, creating: false };
const SR_STATUS = { new: uiText('Mới tạo'), scripting: uiText('Đang lập dàn ý'), planned: uiText('Đã có dàn ý'), refs: uiText('Ảnh nhân vật'), music: uiText('Đang tạo nhạc'),
  episodes: uiText('Đang làm các tập'), done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };
let srTimer = null;
FM.kind = store.get('filmKind', 'film') === 'series' ? 'series' : 'film';

function fmKindBar() {
  $$('#fmKind [data-k]').forEach((b) => b.classList.toggle('on', b.dataset.k === FM.kind));
  const nb = $('#fmNewBtn'); if (nb) nb.innerHTML = `${ic('plus')}${FM.kind === 'series' ? uiText('Phim bộ mới') : uiText('Phim mới')}`;
}
function fmSetKind(kind) {
  FM.kind = kind === 'series' ? 'series' : 'film'; store.set('filmKind', FM.kind); fmKindBar();
  if (FM.kind === 'series') loadSeries(); else loadFilm();
}
function srEditing() {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest('#fmMain') && a.matches('input[type=text], input[type=number], input:not([type]), textarea, select'));
}
function srReloadSoon(ms = 600) {
  if (S.page !== 'film' || FM.kind !== 'series' || !SR.cur || SR.creating) return;
  clearTimeout(srTimer);
  srTimer = setTimeout(() => { if (srEditing()) srReloadSoon(2000); else loadSeriesDetail(); }, ms);
}
async function loadSeries() {
  fmKindBar();
  try {
    if (typeof stLoad === 'function') await stLoad();      // 1.13.24: phong cách đã học
    const r = await api('GET', '/api/series');
    SR.list = r.projects || [];
    if (!FM.genres.length) {           // thể loại / phong cách / ngôn ngữ dùng chung với phim lẻ
      const f = await api('GET', '/api/film'); FM.styles = f.styles || []; FM.genres = f.genres || []; FM.langs = f.langs || []; FM.accents = f.accents || [];
    }
    if (SR.cur && !SR.list.some((p) => p.id === SR.cur)) SR.cur = SR.list[0]?.id || null;
    if (!SR.cur && SR.list.length && !SR.creating) SR.cur = SR.list[0].id;
  } catch (e) { toast(e.message, 'error'); }
  if (!SR.list.length) SR.creating = true;
  renderSeriesList();
  if (SR.cur && !SR.creating) await loadSeriesDetail(); else renderSeriesMain();
}
async function loadSeriesDetail() {
  if (!SR.cur || FM.kind !== 'series') return;
  try { SR.data = await api('GET', `/api/series/${SR.cur}`); } catch (e) { SR.data = null; toast(e.message, 'error'); }
  renderSeriesMain();
}
function onSeriesProject(p) {
  if (!p) return;
  const i = SR.list.findIndex((x) => x.id === p.id);
  if (i >= 0) SR.list[i] = p; else SR.list.unshift(p);
  if (S.page !== 'film' || FM.kind !== 'series') return;
  renderSeriesList();
  if (p.id === SR.cur && !SR.creating) srReloadSoon(['scripting', 'refs', 'music', 'episodes'].includes(p.status) ? 1500 : 300);
}
function renderSeriesList() {
  const box = $('#fmList'); if (!box || FM.kind !== 'series') return;   // đã chuyển sang Phim lẻ (vd mở 1 tập) → bỏ qua
  const items = SR.list.map((p) => {
    const pct = p.status === 'done' ? 100 : Math.round(p.progress || 0);
    return uiTemplate`<button class="sv-item ${p.id === SR.cur && !SR.creating ? 'on' : ''}" data-sr="${p.id}">
      <b>${esc(p.title || p.name)}</b>
      <small>${p.episodes} tập · ${p.made}/${p.episodes} tập xong${p.running_ep ? uiTemplate` · đang làm tập ${p.running_ep}` : ''}</small>
      <span class="sv-st st-${esc(p.status)}">${esc(SR_STATUS[p.status] || p.status)}${p.busy ? ' …' : ''}</span>
      ${p.busy ? `<div class="bar"><i style="width:${Math.max(3, pct)}%"></i></div>` : ''}
    </button>`;
  }).join('');
  box.innerHTML = uiTemplate`<button class="sv-item fm-new ${SR.creating ? 'on' : ''}" data-srnew>${ic('plus')}<b>Phim bộ mới</b><small>Nhiều tập · nhân vật, mặt, giọng giữ nguyên cả bộ</small></button>${queueCardHtml('film')}${items}`;
}
function renderSeriesMain() {
  const main = $('#fmMain'); if (!main || FM.kind !== 'series') return;
  if (SR.creating || !SR.data) {
    main.innerHTML = srCreateHtml(); accentToggle('#fmLang', '#fmAccent'); fmDubCreateRefresh(); vtEnsure(fmDubCreateRefresh); return;
  }
  const d = SR.data;
  const chars = (d.characters || []).length;
  main.innerHTML = uiTemplate`
    <div class="card sv-head" id="srHead">${srHeadHtml(d)}</div>
    ${cfgTabsHtml('sr', [{ id: 'general', label: uiText('Cài đặt phim bộ'), icon: 'settings', html: srSettingsHtml(d) }])}
    <div class="card sv-shots sr-eps-card">
      <div class="sv-shots-head"><h3 class="card-title">${ic('film')}Các tập (${(d.episode_list || []).length}) <small>sửa tên / tóm tắt / cách kết từng tập trước khi làm — tập đã viết kịch bản thì sửa trong tập đó</small></h3></div>
      <div class="sr-eps">${srEpisodesHtml(d)}</div>
    </div>
    <div class="card sv-chars">
      <h3 class="card-title">${ic('users')}Nhân vật dùng chung cả bộ <small>${chars ? uiText('mặt, trang phục, giọng giữ nguyên ở mọi tập') : uiText('có sau bước Dàn ý')}</small></h3>
      ${d.logline ? `<p class="sv-summary">${esc(d.logline)}</p>` : ''}
      <div class="sv-char-grid">${chars ? fmCharsHtml({ ...d, main: (d.characters || []).map((c) => c.id) }) : uiText('<p class="hint">Bấm <b>Lập dàn ý</b>: Muse đặt dàn nhân vật cố định (ngoại hình + giọng) cho cả bộ.</p>')}</div>
      ${(d.locations || []).length ? uiTemplate`<small class="hint">${ic('globe')}Nơi chốn: ${esc(d.locations.map((x) => x.name).join(' · '))}</small>` : ''}
    </div>`;
  hydrateIcons(main);
}
function srCreateHtml() {
  const dr = store.get('seriesDraft', {}) || {};
  const seg = (id, items, cur) => `<div class="seg seg-sm sv-mode" id="${id}">${items.map(([v, l, icon, title]) =>
    `<button type="button" data-v="${v}" class="${v === cur ? 'on' : ''}" ${title ? `title="${esc(title)}"` : ''}>${icon ? ic(icon) : ''}${l}</button>`).join('')}</div>`;
  const chk = (id, key, label, title) => `<label class="chk" title="${esc(title)}"><input type="checkbox" id="${id}" ${dr[key] !== false ? 'checked' : ''}><span>${label}</span></label>`;
  return uiTemplate`<div class="card fm-create">
    <div class="fm-create-head">${ic('clapper')}<div><h2>Làm phim bộ nhiều tập</h2>
      <p>Nhập ý tưởng cả bộ. Muse lập <b>dàn ý từng tập</b> (mỗi tập 1 tình huống, kết bằng câu treo), đặt <b>dàn nhân vật cố định</b> — tool vẽ ảnh nhân vật 1 lần và dùng cho mọi tập nên <b>mặt, trang phục, giọng nói không đổi</b> giữa các tập. Mỗi tập được làm như 1 phim (kịch bản → ảnh → clip có thoại → dựng), có <b>tóm tắt tập trước</b>, <b>thẻ tên tập</b> và <b>nhá tập sau</b>.</p></div></div>
    <label class="field"><span>Ý tưởng cả bộ <em>(nhân vật chính, bối cảnh, mâu thuẫn xuyên suốt, cái kết mong muốn)</em></span>
      <textarea class="input" id="srIdea" rows="9" maxlength="${IDEA_MAX}" placeholder="vd: Cô gái mồ côi về làng tìm cha, phát hiện bí mật về chiếc vòng ngọc của mẹ; mỗi tập lộ thêm 1 manh mối, tập cuối cha con nhận nhau…">${esc(dr.idea || '')}</textarea></label>${ideaTools('srIdea')}
    <div class="fm-grid">
      <label class="field"><span>Tên bộ phim <em>(trống = Muse đặt)</em></span><input class="input" id="srName" placeholder="vd: Vòng Ngọc Của Mẹ"></label>
      <label class="field"><span>Số tập</span><input class="input" type="number" id="srEpisodes" min="2" max="30" value="${dr.episodes || 5}"></label>
      <label class="field"><span>Độ dài mỗi tập (phút)</span><input class="input" type="number" id="fmMinutes" min="1" max="90" value="${dr.minutes || 2}"></label>
      <label class="field genre-field"><span>Thể loại</span>${genreField('fmGenre', FM.genres, dr.genre || '', dr.genre_text, { auto: uiText('Muse tự chọn theo ý tưởng') })}</label>
      <label class="field"><span>Ngôn ngữ thoại</span><select class="input select" id="fmLang">${svOpts(FM.langs, dr.lang || 'vi')}</select></label>
      <label class="field"><span>Giọng vùng <em>(cả bộ)</em></span><select class="input select" id="fmAccent">${svOpts(FM.accents || [], dr.accent || 'north')}</select></label>
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="fmStyle">${fmStyleOptions(dr.style || 'co_trang')}</select></label>
      <label class="field"><span>Yêu cầu thêm về hình <em>(tuỳ chọn)</em></span><input class="input" id="fmStyleText" value="${esc(dr.style_text || '')}"></label>
    </div>
    <div class="fm-grid wide">
      <label class="field"><span>Tỷ lệ khung hình</span>${seg('fmRatio', [['16:9', '16:9 YouTube'], ['9:16', '9:16 Shorts'], ['1:1', '1:1']], dr.ratio || '16:9')}</label>
      <label class="field"><span>Nhạc nền</span>${seg('fmMusic', FM_MUSIC, dr.music_mode || 'auto')}</label>
      <div class="field fm-dub-field"><span>Giọng nhân vật</span>${seg('fmDubSeg', [['off', uiText('Giọng gốc Muse'), 'film', uiText('Giữ tiếng nói trong clip Muse (tool so giọng mọi câu, lệch thì tạo lại)')], ['on', uiText('Giọng cố định Muse'), 'mic', uiText('Mỗi nhân vật 1 giọng Muse cố định cho CẢ BỘ — giọng chọn ở tập 1 dùng lại ở các tập sau')]], dr.dub ? 'on' : 'off')}
        <div id="fmDubKey" ${dr.dub ? '' : 'hidden'}></div></div>
    </div>
    <div class="sv-row">
      ${chk('srRecap', 'recap', uiText('Tóm tắt tập trước'), uiText('Đầu tập 2 trở đi: vài câu thoại cuối tập trước, có nhãn "Tập trước"'))}
      ${chk('srTeaser', 'teaser', uiText('Nhá tập sau'), uiText('Cuối tập: thẻ "Đón xem Tập N: tên tập" (tập cuối: "Hết")'))}
      ${chk('srCards', 'ep_cards', uiText('Thẻ tên tập'), uiText('Mở đầu: tên bộ phim + "Tập N: tên tập"'))}
      ${chk('srShared', 'shared_music', uiText('Nhạc chủ đề chung cả bộ'), uiText('Muse tạo 1 bản nhạc dùng cho mọi tập (bỏ chọn: mỗi tập 1 bản riêng)'))}
    </div>
    <div class="sv-row">
      <label class="chk"><input type="checkbox" id="fmNarr" ${dr.narrator ? 'checked' : ''}><span>Có người dẫn chuyện</span></label>
      <label class="chk"><input type="checkbox" id="fmSubs" ${dr.subtitles !== false ? 'checked' : ''}><span>Chèn phụ đề</span></label>
      <label class="chk"><input type="checkbox" id="fmAutoFix" ${dr.auto_fix !== false ? 'checked' : ''}><span>Tự sửa cảnh bị từ chối &amp; tạo lại</span></label>
    </div>
    ${fmScriptHtml(dr, 'fm')}
    ${fmCtaHtml(dr, 'fm')}
    ${fmOwnHtml()}
    <details class="sr-own"><summary>${ic('pencil')}Tự viết dàn ý vài tập <em>(tuỳ chọn — Muse giữ nguyên và viết các tập còn lại)</em></summary>
      <textarea class="input" id="srOutlines" rows="5" placeholder="Mỗi dòng 1 tập, theo thứ tự (dòng trống = để Muse viết tập đó):\nĐêm mưa: Mai bỏ nhà ra đi trong đêm mưa, mang theo chiếc vòng ngọc của mẹ\nNgười lạ: Ở làng, một bà lão nhận ra chiếc vòng và gọi đúng tên mẹ Mai\n\nSự thật: …"></textarea></details>
    <div class="sv-acts">
      <button class="btn primary-alt" id="srGo">${ic('play')}Làm cả bộ tự động</button>
      <button class="btn ghost" id="srPlanOnly" title="Muse lập dàn ý cả bộ trước — bạn xem / sửa từng tập rồi mới làm">${ic('sparkles')}Lập dàn ý trước, xem rồi làm</button>
      ${SR.list.length ? uiText('<button class="btn ghost" id="srCancelNew">Huỷ</button>') : ''}
    </div>
  </div>`;
}
function srCreateSettings() {
  const st = fmCreateSettings();
  return { ...st, idea: $('#srIdea').value.trim(), episodes: Math.max(2, Math.min(30, +$('#srEpisodes').value || 5)),
    recap: $('#srRecap').checked, teaser: $('#srTeaser').checked, ep_cards: $('#srCards').checked, shared_music: $('#srShared').checked };
}
function srOutlines() {
  return ($('#srOutlines')?.value || '').split('\n').map((line) => {
    const t = line.trim(); if (!t) return {};
    const m = t.match(/^(?:tập\s*\d+\s*[:.\-–]\s*)?([^:：]{1,120})[:：]\s*(.+)$/i);
    return m ? { title: m[1].trim(), summary: m[2].trim() } : { title: '', summary: t };
  });
}
async function srCreate(action) {
  const st = srCreateSettings();
  if (st.idea.length < 10) { toast(uiText('Nhập ý tưởng phim bộ (vài câu)'), 'error'); $('#srIdea').focus(); return; }
  if (st.dub && !(S.vt && (S.vt.has_key || S.vt.ready))) { toast(uiText('Chưa có tài khoản Muse nào được bật — vào tab Tài khoản để thêm & đăng nhập trước'), 'error', 6000); return; }
  store.set('seriesDraft', { ...st, idea: '', own: [] });
  const btns = $$('#srGo, #srPlanOnly'); btns.forEach((b) => { b.disabled = true; });
  try {
    const d = await api('POST', '/api/series', { name: $('#srName').value.trim(), settings: st, outlines: srOutlines() });
    SR.cur = d.id; store.set('seriesCur', d.id); SR.data = d; SR.creating = false;
    FM_OWN.length = 0;                 // 1.13.18: ảnh nhân vật / đồ vật của bạn đã gửi cùng phim bộ
    await api('POST', `/api/series/${d.id}/run`, { action });
    toast(action === 'all' ? uiText('Đã bắt đầu làm cả bộ — Muse đang lập dàn ý') : uiText('Muse đang lập dàn ý cả bộ — xem / sửa từng tập rồi bấm Làm cả bộ tự động'), 'success', 4500);
    await loadSeries();
  } catch (e) { toast(e.message, 'error', 5000); btns.forEach((b) => { b.disabled = false; }); }
}
function srHeadHtml(d) {
  const st = d.settings || {};
  const live = !!d.busy || !!d.running_ep;
  const pct = d.status === 'done' ? 100 : Math.round(d.progress || 0);
  const planned = !!d.has_plan;
  const refsDone = planned && (d.characters || []).length && (d.characters || []).every((c) => c.ref_url);
  const steps = [
    ['script', planned ? uiText('Lập lại dàn ý') : uiText('Dàn ý cả bộ'), 'sparkles', planned, uiText('Muse lập dàn nhân vật, nơi chốn và việc của từng tập'), !d.started],
    ['refs', uiText('Ảnh nhân vật'), 'users', refsDone, uiText('Vẽ ảnh tham chiếu cho cả dàn nhân vật + đạo cụ (dùng chung mọi tập)'), planned],
    ...(st.shared_music && st.music_mode !== 'none' ? [['music', d.music_url ? uiText('Tạo lại nhạc chủ đề') : uiText('Nhạc chủ đề'), 'music', !!d.music_url, uiText('Muse tạo 1 bản nhạc dùng cho mọi tập'), planned]] : []),
    ['episodes', uiTemplate`Làm các tập ${d.made}/${d.episodes}`, 'film', d.made === d.episodes, uiText('Làm lần lượt từng tập chưa xong (tập đã xong không làm lại)'), planned],
  ];
  const activeAct = live ? ({ planning: 'script', scripting: 'script', refs: 'refs', music: 'music', episodes: 'episodes', running: 'episodes' }[d.status] || '') : '';
  const step = ([act, label, icon, done, title, enabled], n) => `<button class="btn sm sv-step pipe-step${done ? ' done fm-done' : ''}${activeAct === act ? ' active' : ''}" data-srrun="${act}" ${live || !enabled ? 'disabled' : ''} title="${esc(title)}"><b>${done ? ic('check') : n}</b>${ic(icon)}${esc(label)}</button>`;
  return uiTemplate`
    <div class="sv-head-top">
      <div class="sv-title"><b>${esc(d.title || d.name)}</b><small>Phim bộ · ${d.episodes} tập × ~${st.minutes} phút · ${(d.characters || []).length} nhân vật${d.question ? ` · ${esc(d.question)}` : ''}</small></div>
      <span class="sv-st st-${esc(d.status)}">${esc(SR_STATUS[d.status] || d.status)}</span>
    </div>
    <div class="sv-msg">${esc(uiMessage(d.message))}</div>
    <div class="bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>
    <div class="pipe-stepper">
      <button class="btn primary-alt sm" data-srrun="${planned ? 'continue' : 'all'}" ${live ? 'disabled' : ''} title="Tự chạy hết các bước còn thiếu: dàn ý → ảnh nhân vật → nhạc → từng tập">${ic('play')}${planned && d.started ? uiText('Chạy tiếp tự động') : uiText('Làm cả bộ tự động')}</button>
      <span class="sv-sep"></span>
      ${steps.map((x, i) => step(x, i + 1)).join('')}
    </div>
    <div class="sv-acts sv-util-acts">
      ${d.busy || d.auto_retry ? uiTemplate`<button class="btn danger sm" id="srStop">${ic('square')}Dừng</button>` : ''}
      ${d.out_exists ? uiTemplate`<button class="btn ghost sm" data-projdir="${d.project_id}" title="Thư mục phim bộ (ảnh nhân vật dùng chung + từng tập): ${esc(d.out_dir)}">${ic('folder')}Thư mục dự án</button>` : ''}
      <div class="grow"></div>
      <button class="btn ghost sm btn-danger-subtle" id="srDel" title="Xoá phim bộ và các tập (giữ nguyên ảnh/clip/video đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>
    </div>`;
}
function srSettingsHtml(d) {
  const st = d.settings || {};
  const chk = (id, key, label, title) => `<label class="chk" title="${esc(title)}"><input type="checkbox" id="${id}" ${st[key] !== false ? 'checked' : ''}><span>${label}</span></label>`;
  return uiTemplate`<h3 class="card-title">${ic('settings')}Cài đặt phim bộ</h3>
    <div class="sv-row">
      <label class="field inline"><span>Số tập</span><input class="input xs num" type="number" id="srESeasons" min="2" max="30" value="${st.episodes}" ${d.busy ? 'disabled' : ''}></label>
      <label class="field inline"><span>Phút / tập</span><input class="input xs num" type="number" id="srEMinutes" min="1" max="90" value="${st.minutes}" title="Áp dụng cho tập chưa tạo"></label>
    </div>
    ${chk('srERecap', 'recap', uiText('Tóm tắt tập trước'), uiText('Đầu tập 2 trở đi: vài câu thoại cuối tập trước'))}
    ${chk('srETeaser', 'teaser', uiText('Nhá tập sau / "Hết"'), uiText('Thẻ cuối tập'))}
    ${chk('srECards', 'ep_cards', uiText('Thẻ tên tập'), uiText('Tên bộ + "Tập N: tên tập" ở đầu tập'))}
    ${chk('srEShared', 'shared_music', uiText('Nhạc chủ đề chung cả bộ'), uiText('Mọi tập dùng chung 1 bản nhạc'))}
    <label class="chk" title="Mỗi nhân vật 1 giọng Muse cố định cho cả bộ (áp dụng cho tập tạo sau)"><input type="checkbox" id="srEDub" ${st.dub ? 'checked' : ''}><span>Giọng cố định Muse (tập tạo sau)</span></label>
    ${d.music_url ? `<div class="sv-audio-row"><audio src="${esc(d.music_url)}" controls preload="none"></audio></div>` : ''}
    <p class="hint">Tập nào cũng mở được như 1 phim của tab Làm phim để xem / sửa kịch bản, tạo lại ảnh, clip, lồng tiếng, dựng lại. Đường dẫn lưu: <span class="mono">${esc(d.out_dir || uiText('output/Lam phim/<Tên bộ>/Tap 01 - …'))}</span></p>`;
}
function srEpisodesHtml(d) {
  const live = !!d.busy;
  return (d.episode_list || []).map((e) => {
    const f = e.film; const busy = f && f.busy;
    const state = !f ? uiText('<span class="sv-st st-new">Chưa làm</span>') : `<span class="sv-st st-${esc(f.status)}">${esc(FM_STATUS[f.status] || f.status)}${busy ? ' …' : ''}</span>`;
    const prog = f && f.shots ? uiTemplate`<small>${f.shots} shot · ${f.images}/${f.shots} ảnh · ${f.clips}/${f.shots} clip${f.video_path ? uiText(' · đã dựng') : ''}</small>` : '';
    const locked = !!(f && f.shots);
    return uiTemplate`<div class="sr-ep ${busy ? 'busy' : ''}" data-ep="${e.n}">
      <div class="sr-ep-n"><b>${e.n}</b>${e.src === 'user' ? uiText('<small title="Bạn tự viết / đã sửa">sửa tay</small>') : ''}</div>
      <div class="sr-ep-body">
        <input class="input sm sr-ep-title" value="${esc(e.title || '')}" ${locked ? 'disabled' : ''} placeholder="Tên tập">
        <textarea class="input xs sr-ep-sum" rows="2" ${locked ? 'disabled' : ''} placeholder="Tập này: tình huống, ai muốn gì, chuyện gì xảy ra">${esc(e.summary || '')}</textarea>
        <input class="input xs sr-ep-hook" value="${esc(e.hook || '')}" ${locked ? 'disabled' : ''} placeholder="Kết tập (câu treo / câu hỏi cho tập sau)">
        <div class="sr-ep-foot">${state}${prog}${f?.message && !f.video_path ? `<small class="sr-ep-msg">${esc(f.message)}</small>` : ''}</div>
      </div>
      <div class="sr-ep-acts">
        <button class="btn ghost xs" data-epopen ${d.has_plan ? '' : 'disabled'} title="Mở tập này như 1 phim của tab Làm phim">${ic('external')}Mở tập</button>
        <button class="btn xs" data-eprun ${live || busy || !d.has_plan ? 'disabled' : ''} title="Làm riêng tập này (kịch bản → ảnh → clip → dựng)">${ic('play')}${f?.video_path ? uiText('Làm lại / tiếp') : uiText('Làm tập này')}</button>
        ${f?.video_path ? `<button class="btn ghost xs" data-epplay="${f.id}">${ic('play')}Xem</button>` : ''}
      </div>
    </div>`;
  }).join('') || uiText('<p class="hint">Chưa có tập nào.</p>');
}
async function srRun(action, only) {
  try { await api('POST', `/api/series/${SR.cur}/run`, only ? { action, only } : { action }); toast(uiText('Đã bắt đầu'), 'success', 1500); loadSeriesDetail(); }
  catch (err) { toast(err.message, 'error', 5000); }
}
async function srOpenEpisode(n) {
  try {
    const r = await api('POST', `/api/series/${SR.cur}/open`, { n });
    FM.kind = 'film'; store.set('filmKind', 'film'); fmKindBar();
    FM.cur = r.film_id; FM.creating = false; FM.filter = 'all'; FM.limit = 40; FM.picked.clear(); store.set('filmCur', FM.cur);
    FM.data = await api('GET', `/api/film/${r.film_id}`);       // tập không nằm trong danh sách phim lẻ → nạp trước
    await loadFilm();
  } catch (err) { toast(err.message, 'error', 5000); }
}
async function srClick(e) {
  const t = e.target;
  if (t.closest('#srGo')) { srCreate('all'); return true; }
  if (t.closest('#srPlanOnly')) { srCreate('script'); return true; }
  if (t.closest('#srCancelNew')) { SR.creating = false; if (!SR.cur && SR.list.length) SR.cur = SR.list[0].id; renderSeriesList(); loadSeriesDetail(); return true; }
  if (!SR.data) return false;
  const zoom = t.closest('[data-zoom]'); if (zoom) { svZoom(zoom.dataset.zoom); return true; }
  const run = t.closest('[data-srrun]');
  if (run) {
    if (run.dataset.srrun === 'script' && SR.data.has_plan && !confirm(uiText('Lập lại dàn ý sẽ thay dàn nhân vật và tóm tắt các tập (tập bạn đã sửa tay được giữ). Tiếp tục?'))) return true;
    srRun(run.dataset.srrun); return true;
  }
  if (t.closest('#srStop')) { try { await api('POST', `/api/series/${SR.cur}/stop`); loadSeriesDetail(); } catch (err) { toast(err.message, 'error'); } return true; }
  if (t.closest('#srDel')) {
    if (!confirm(uiTemplate`Xoá phim bộ "${SR.data.title || SR.data.name}" và các tập? Ảnh, clip, video đã tạo vẫn còn trong thư mục output.`)) return true;
    try { await api('DELETE', `/api/series/${SR.cur}`); SR.cur = null; SR.data = null; store.set('seriesCur', null); loadSeries(); } catch (err) { toast(err.message, 'error'); }
    return true;
  }
  const ep = t.closest('[data-ep]'); const n = ep ? +ep.dataset.ep : 0;
  if (t.closest('[data-epopen]')) { srOpenEpisode(n); return true; }
  if (t.closest('[data-eprun]')) { srRun('episode', [n]); return true; }
  const pl = t.closest('[data-epplay]');
  if (pl) { try { const f = await api('GET', `/api/film/${pl.dataset.epplay}`); fmPlay(f.video_url, f.name); } catch (err) { toast(err.message, 'error'); } return true; }
  if (t.closest('[data-cdel]')) {
    try { SR.data = await api('POST', `/api/series/${SR.cur}/character`, { id: t.closest('[data-cid]').dataset.cid, ref: '' }); renderSeriesMain(); } catch (err) { toast(err.message, 'error'); }
    return true;
  }
  return false;
}
async function srChange(e) {
  const t = e.target;
  if (!SR.data || SR.creating) return false;
  try {
    const map = { srERecap: 'recap', srETeaser: 'teaser', srECards: 'ep_cards', srEShared: 'shared_music', srEDub: 'dub' };
    if (map[t.id]) { SR.data = await api('POST', `/api/series/${SR.cur}/settings`, { [map[t.id]]: t.checked }); renderSeriesMain(); return true; }
    if (t.id === 'srESeasons') { SR.data = await api('POST', `/api/series/${SR.cur}/settings`, { episodes: +t.value }); renderSeriesMain(); return true; }
    if (t.id === 'srEMinutes') { SR.data = await api('POST', `/api/series/${SR.cur}/settings`, { minutes: +t.value }); toast(uiText('Đã lưu — áp dụng cho tập tạo sau'), 'success', 1600); return true; }
    const ep = t.closest('[data-ep]');
    if (ep && (t.classList.contains('sr-ep-title') || t.classList.contains('sr-ep-sum') || t.classList.contains('sr-ep-hook'))) {
      const key = t.classList.contains('sr-ep-title') ? 'title' : t.classList.contains('sr-ep-sum') ? 'summary' : 'hook';
      SR.data = await api('POST', `/api/series/${SR.cur}/episode`, { n: +ep.dataset.ep, [key]: t.value });
      toast(uiTemplate`Đã lưu dàn ý tập ${ep.dataset.ep}`, 'success', 1400); return true;
    }
    const cbox = t.closest('[data-cid]');
    if (cbox && t.dataset.cf) { SR.data = await api('POST', `/api/series/${SR.cur}/character`, { id: cbox.dataset.cid, [t.dataset.cf]: t.value }); toast(uiText('Đã lưu — áp dụng cho tập làm sau'), 'success', 1800); return true; }
    if (cbox && t.matches('[data-cup]') && t.files[0]) { const fid = await svUpload(t.files[0]); SR.data = await api('POST', `/api/series/${SR.cur}/character`, { id: cbox.dataset.cid, ref: fid }); renderSeriesMain(); return true; }
  } catch (err) { toast(err.message, 'error', 5000); return true; }
  return false;
}

/* ==================================================================== VIDEO AFF (1.8.0): link Shopee → video bán hàng */
const AF = { list: [], opts: {}, cur: store.get('affCur', null), data: null, creating: false, filter: 'all', limit: 40,
  picked: new Set(), src: store.get('affSrc', 'link'), photos: [], tourPhotos: [], linkInfo: null, pasted: '', bm: '',
  model: store.get('affModel', null),       // 1.13.7: ảnh nhân vật mẫu của khách {file, url}
  bg: store.get('affBg', null) };            // 1.13.9: ảnh bối cảnh của khách {file, url}
const AF_STATUS = { new: uiText('Mới tạo'), product: uiText('Tải ảnh sản phẩm'), paste: uiText('Chờ dán dữ liệu SP'), login: uiText('Chờ dán dữ liệu SP'), scripting: uiText('Đang viết kịch bản'),
  planned: uiText('Đã có kịch bản'), music: uiText('Đang tạo nhạc'), refs: uiText('Ảnh người dẫn'), images: uiText('Ảnh cảnh'), clips: 'Clip', ready: uiText('Sẵn sàng dựng'),
  rendering: uiText('Đang dựng video'), done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };
const AF_MUSIC = [['auto', uiText('Muse tạo'), 'sparkles', uiText('Muse sáng tác nhạc nền không lời hợp video bán hàng')],
  ['upload', uiText('File của tôi'), 'upload', uiText('Dùng file nhạc của bạn (mp3, wav, m4a…)')], ['none', uiText('Không nhạc'), 'x', uiText('Chỉ có tiếng nói trong clip')]];
const AF_HOST_TIP = { presenter: uiText('Người dẫn trông như người thật xuất hiện, cầm sản phẩm và nói với người xem; xen cảnh cận sản phẩm'),
  voiceover: uiText('Không có người trong khung: cận sản phẩm, tay thao tác, cảnh đời sống + giọng đọc thuyết minh'), silent: uiText('Không lời: hình + chữ lớn + nhạc') };
// 1.12.5: gợi ý khi chọn 2 dạng nội dung mới
const AF_STYLE_TIP = {
  fashion: uiText('Thời trang · nhảy: người mẫu mặc đúng bộ đồ trong ảnh sản phẩm, nhảy theo nhạc. Nên dùng ảnh rõ bộ đồ (tốt nhất ảnh người mặc), nhạc nền "Muse tạo" hoặc tải bài nhạc trend — tool tự cắt cảnh đúng nhịp nhạc.'),
  snack: uiText('Review ăn vặt dí dỏm: cận tay bóc gói, bẻ, khoe độ giòn + giọng đọc nhanh, lầy lội. Nên chọn "Giọng đọc"; ghi thêm vị / độ giòn / cách ăn ở ô Ghi chú để Muse viết câu đùa đúng sản phẩm.'),
  asmr: uiText('Đập hộp ASMR · không lời: chỉ thấy tay mở hộp → lắp → dùng thử → thành phẩm → thưởng thức, cắt 1–2 giây/cảnh; âm thanh là tiếng thao tác thật (ASMR), 1 dòng chữ kiểu TikTok nằm suốt video. Ghi cách dùng ở ô Ghi chú / mô tả để Muse quay đúng các bước.'),
  pov: uiText('POV · caption + nhạc trend: góc nhìn thứ nhất trong 1 khoảnh khắc ở nhà (tối thứ 6 trên sofa…), tay dùng sản phẩm tới thành phẩm; 1 câu "POV: …" nằm suốt video + nhạc trend, cắt nhanh đúng nhịp. Chọn "Người dẫn" thì cảnh cuối có người thưởng thức (dùng được ảnh nhân vật của bạn).'),
  timelapse: uiText('Tua nhanh · lắp ráp / thi công: 1 góc máy đứng yên quay cả quá trình lắp ráp sản phẩm từ vật liệu thô tới thành phẩm, tool nối nhiều clip liền nhau (khung cuối clip trước = khung đầu clip sau) rồi tua nhanh kiểu timelapse. Không lời, chữ tên bước + nhạc. Nên để 15–30 giây; ghi các bước lắp ráp ở ô Ghi chú / mô tả để Muse dựng đúng.'),
  tour: uiText('Tour du lịch: mỗi chặng của lịch trình là 1 câu hướng dẫn viên đọc liền ~6 giây, hình đổi 2–4 cảnh (HDV + đoàn khách → địa danh → hoạt động / món ăn) như video vlog du lịch. Ghi lịch trình mỗi dòng 1 chặng, đúng thứ tự; tải ảnh thật địa danh (nếu có) để Muse vẽ đúng nơi. Nên để 30 giây, nhân vật "Người dẫn".'),
  lookbook: uiText('Thời trang · thay đồ: người mẫu cầm từng bộ trên móc ở phòng thay đồ → lia nhanh → đã mặc bộ đó ở quán cà phê, xoay váy, cận chi tiết; đổi bộ thì loé sáng. Tải ảnh rõ từng mẫu / màu (mỗi ảnh 1 bộ, tối đa 4 bộ), nên để 15 giây, nhạc nền "Muse tạo" hoặc nhạc trend của bạn — tool tự cắt đúng nhịp.'),
};
const AF_MOVES = { intro: uiText('Mở đầu'), hanger: uiText('Cầm móc'), wear: uiText('Mặc'), detail: uiText('Cận chi tiết'), final: uiText('Cảnh kết'),
  guide: uiText('HDV nói'), place: uiText('Địa danh'), activity: uiText('Hoạt động'),
  hook: uiText('Mở đầu'), unbox: uiText('Mở hộp'), step: uiText('Bước dùng'), result: uiText('Thành phẩm'), enjoy: uiText('Thưởng thức') };
const AF_MONTAGE = ['asmr', 'pov'];      // 1.13.8: chỉ thấy tay, 1 dòng chữ POV suốt video
const AF_MODEL_STYLES = ['fashion', 'lookbook'];      // luôn có người mẫu trên hình (ảnh nhân vật của khách dùng được)
// Product prices remain VND-formatted, independent of the interface language.
const afMoney = (n) => (+n || 0).toLocaleString('vi-VN');
const afScenes = (sec, style) => (style === 'lookbook' ? Math.max(4, Math.min(16, Math.round((+sec || 15) / 2.4)))   // 1.13.7
  : style === 'tour' ? Math.max(4, Math.min(16, Math.round((+sec || 30) / 2.5)))   // 1.13.19 tour: ~2,5 s/cảnh, 2–4 cảnh/chặng
  : style === 'timelapse' ? Math.max(2, Math.min(6, Math.round((+sec || 20) / 5.5)))   // 1.13.21 tua nhanh: 1 clip / chặng
  : AF_MONTAGE.includes(style) ? Math.max(5, Math.min(16, Math.round((+sec || 15) / 1.9)))   // 1.13.8 ASMR / POV ~1,9 s/cảnh
  : Math.max(3, Math.min(16, Math.round((+sec || 30) / 3.4))));   // 1.9.3: nhịp nhanh ~3,4 s/cảnh
let afTimer = null;

function afEditing() {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest('#afMain') && a.matches('input[type=text], input:not([type]), textarea, select'));
}

function afReloadSoon(ms = 600) {
  if (S.page !== 'aff' || !AF.cur || AF.creating) return;
  clearTimeout(afTimer);
  afTimer = setTimeout(() => { if (afEditing()) afReloadSoon(2000); else loadAffDetail(); }, ms);
}

async function loadAffKey() { if (S.spAff) return; try { S.spAff = await api('GET', '/api/shopee-aff'); } catch { S.spAff = { has_key: false }; } }
async function loadAff() {
  try {
    if (typeof stLoad === 'function') await stLoad();      // 1.13.24: phong cách đã học
    await loadAffKey();                // 1.13.11: có khoá Shopee Affiliate chưa (gợi ý ô link)
    const r = await api('GET', '/api/aff');
    const { projects, ...opts } = r;
    AF.list = projects || []; AF.opts = opts;
    if (AF.cur && !AF.list.some((p) => p.id === AF.cur)) AF.cur = AF.list[0]?.id || null;
    if (!AF.cur && AF.list.length && !AF.creating) AF.cur = AF.list[0].id;
  } catch (e) { toast(e.message, 'error'); }
  if (!AF.list.length) AF.creating = true;
  renderAffList();
  if (!Q.aff) loadQueue('aff');
  if (AF.cur && !AF.creating) await loadAffDetail(); else renderAffMain();
}

async function loadAffDetail() {
  if (!AF.cur) return;
  try { AF.data = await api('GET', `/api/aff/${AF.cur}`); } catch (e) { AF.data = null; toast(e.message, 'error'); }
  renderAffMain();
}

function onAffProject(p) {
  if (!p) return;
  const i = AF.list.findIndex((x) => x.id === p.id);
  if (i >= 0) AF.list[i] = p; else AF.list.unshift(p);
  if (S.page !== 'aff') return;
  renderAffList();
  if (p.id === AF.cur && !AF.creating) {
    if (AF.data) { const { characters, ...rest } = p; Object.assign(AF.data, rest); renderAffHead(); }
    afReloadSoon(['product', 'scripting', 'music', 'images', 'refs', 'clips'].includes(p.status) ? 1500 : 300);
  }
}

function renderAffList() {
  const box = $('#afList'); if (!box) return;
  const items = AF.list.map((p) => {
    const pct = p.status === 'done' ? 100 : Math.round(p.progress || 0);
    return `<button class="sv-item ${p.id === AF.cur && !AF.creating ? 'on' : ''}" data-af="${p.id}">
      <b>${esc(p.product_title || p.name)}</b>
      <small>${p.shots ? uiTemplate`${p.shots} cảnh · ${p.images}/${p.shots} ảnh · ${p.clips}/${p.shots} clip` : uiTemplate`~${p.seconds || 30} giây · ${p.has_product ? uiText('chưa có kịch bản') : uiText('chưa đọc sản phẩm')}`}</small>
      <span class="sv-st st-${esc(p.status)}">${esc(AF_STATUS[p.status] || p.status)}${p.busy ? ' …' : ''}</span>
      ${p.busy ? `<div class="bar"><i style="width:${Math.max(3, pct)}%"></i></div>` : ''}
    </button>`;
  }).join('');
  box.innerHTML = uiTemplate`<button class="sv-item fm-new ${AF.creating ? 'on' : ''}" data-afnew>${ic('plus')}<b>Video mới</b><small>Dán link Shopee → làm trọn bộ</small></button>${queueCardHtml('aff')}${items}`;
}

function afSeg(id, items, cur) {
  return `<div class="seg seg-sm sv-mode" id="${id}">${items.map(([v, l, icon, title]) =>
    `<button type="button" data-v="${esc(v)}" class="${v === cur ? 'on' : ''}" ${title ? `title="${esc(uiText(title))}"` : ''}>${icon ? ic(icon) : ''}${esc(uiText(l))}</button>`).join('')}</div>`;
}

function renderAffMain() {
  const main = $('#afMain'); if (!main) return;
  if (AF.creating || !AF.data) {
    main.innerHTML = afCreateHtml(); afUpdateEstimate(); afRenderPhotos(); afRenderTourPhotos(); accentToggle('#afLang', '#afAccent'); return;
  }
  const d = AF.data;
  main.innerHTML = uiTemplate`
    <div class="card sv-head" id="afHead"></div>
    <div class="af-layout-split">
      <div class="af-main-col">
        ${afSettingsHtml(d)}
        <div class="card af-prod">${afProductHtml(d)}</div>
      </div>
      <div class="af-preview-col">
        ${afPreviewHtml(d)}
        <div class="card af-cap">${afCaptionHtml(d)}</div>
      </div>
    </div>
    <div class="card sv-shots">
      <div class="sv-shots-head">
        <h3 class="card-title">${ic('film')}Cảnh (${(d.shot_list || []).length}) <small>mỗi cảnh 1 câu nói · tool nghe lại từng clip</small></h3>
        <div class="sv-pickbar" id="afPickBar"></div>
        ${shotViewHtml()}
        <div class="filters" id="afFilter">
          ${[['all', uiText('Tất cả')], ['missing', uiText('Chưa có ảnh')], ['noclip', uiText('Chưa có clip')], ['check', uiText('Cần kiểm tra lời')], ['error', uiText('Lỗi')]].map(([k, l]) => `<button data-f="${k}" class="${AF.filter === k ? 'on' : ''}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="sv-shot-list af-list ${shotListCls()} ${(d.settings?.ratio || '9:16') === '9:16' ? 'vert' : ''}" id="afShots"></div>
      <div class="market-more" id="afMore" hidden><button class="btn ghost sm" id="btnAfMore">Xem thêm</button></div>
    </div>`;
  renderAffHead();
  renderAffShots();
  renderAffDub();
  accentToggle('#afELang', '#afEAccent');
  mvRefresh(main);
}

/* ---------------- tạo video mới */
function afCreateHtml() {
  const o = AF.opts || {};
  const dr = store.get('affDraft', {}) || {};
  const style = dr.aff_style && dr.aff_style !== 'tour' ? dr.aff_style : 'review';
  const host = dr.host || 'presenter';
  return uiTemplate`<div class="card fm-create af-create">
    <div class="fm-create-head">${ic('bag')}<div><h2>Video bán hàng từ link Shopee</h2>
      <p>Dán link sản phẩm (hoặc tải ảnh + nhập thông tin). Tool tự làm tiếp: đọc tên, mô tả, giá, ảnh thật của sản phẩm → Muse viết kịch bản theo phong cách bạn chọn → tạo người dẫn trông như người thật → quay từng cảnh có lời nói → dựng video dọc kèm phụ đề, chữ tiêu đề, khung giá + nút mua, nhạc nền và file caption để đăng.</p></div></div>
    <label class="field"><span>Nguồn sản phẩm</span>${afSeg('afSrc', [['link', 'Link Shopee', 'link'], ['manual', uiText('Ảnh + thông tin'), 'image'], ['tour', uiText('Tour du lịch'), 'globe', uiText('Video ngắn bán tour: HDV dẫn đoàn qua từng chặng của lịch trình')]], AF.src)}</label>
    <div class="af-src" id="afSrcLink" ${AF.src === 'link' ? '' : 'hidden'}>
      <div class="af-linkrow">
        <input class="input" id="afLink" placeholder="Dán link sản phẩm Shopee (vn.shp.ee/…) — hoặc dán dữ liệu từ nút “Lấy SP → Gen-Mstudio”" value="${esc(dr.link || '')}">
        <button class="btn ghost sm" id="afOpenLink" title="Mở trang sản phẩm trong Chrome của bạn">${ic('external')}Mở trong Chrome</button>
      </div>
      <small class="hint" id="afLinkInfo">${S.spAff?.has_key ? uiText('Dán link sản phẩm Shopee rồi bấm Làm video tự động — tool tự lấy tên, giá, ảnh qua API Shopee Affiliate.') : uiText('Shopee chặn trình duyệt tự động, nên tool lấy dữ liệu qua <b>Chrome của bạn</b>: mở trang sản phẩm (đã đăng nhập Shopee) → bấm nút dấu trang <b>Lấy SP → Gen-Mstudio</b> → quay lại đây dán (Ctrl+V) vào ô trên. Chưa có nút? <a href="#" data-afgrab>Cài nút Lấy SP (1 lần)</a>. Có tài khoản Shopee Affiliate? Nhập khoá Open API ở <b>Cài đặt</b> để tool tự lấy.')}</small>
    </div>
    <div class="af-src" id="afSrcManual" ${AF.src === 'manual' ? '' : 'hidden'}>
      <div class="fm-grid">
        <label class="field"><span>Tên sản phẩm</span><input class="input" id="afPTitle" placeholder="vd: Nồi chiên không dầu 5L"></label>
        <label class="field"><span>Giá <em>(tuỳ chọn)</em></span><input class="input" id="afPPrice" placeholder="vd: 1.290.000đ"></label>
        <label class="field"><span>Link sản phẩm <em>(tuỳ chọn, ghi vào caption)</em></span><input class="input" id="afPUrl" placeholder="https://…"></label>
      </div>
      <label class="field"><span>Thông tin / công dụng / cách dùng <em>(Muse chỉ nói đúng những gì có ở đây)</em></span>
        <textarea class="input" id="afPDesc" rows="5" placeholder="Dán mô tả sản phẩm: chất liệu, kích thước, công dụng, cách dùng, ưu đãi…"></textarea></label>
      <div class="field"><span>Ảnh thật sản phẩm <em>(1–8 ảnh, ảnh đầu = ảnh chính; giúp Muse vẽ đúng sản phẩm)</em></span>
        <div class="af-photos" id="afNewPhotos"></div></div>
    </div>
    <div class="af-src" id="afSrcTour" ${AF.src === 'tour' ? '' : 'hidden'}>${afTourHtml()}</div>
    <div class="field" id="afStyleBox" ${AF.src === 'tour' ? 'hidden' : ''}><span>Phong cách nội dung</span>
      <div class="af-styles" id="afStyles">${(o.aff_styles || []).filter((s) => s.id !== 'tour').map((s) => `<button type="button" data-v="${esc(s.id)}" class="${s.id === style ? 'on' : ''}"><b>${esc(uiText(s.label))}</b><small>${esc(uiText(s.hint))}</small></button>`).join('')}</div></div>
    <div class="fm-grid wide">
      <label class="field"><span>Nhân vật</span>${afSeg('afHost', (o.hosts || []).map((h) => [h.id, h.label, h.id === 'presenter' ? 'user' : h.id === 'voiceover' ? 'mic' : 'captions', AF_HOST_TIP[h.id]]), host)}</label>
      <label class="field"><span>Độ dài video</span>${afSeg('afSec', (o.lengths || [15, 30, 45, 60]).map((s) => [String(s), uiTemplate`${s} giây`]), String(dr.seconds || 30))}</label>
    </div>
    <div class="field af-model" id="afModelBox">${afModelHtml()}</div>
    <div class="fm-grid wide" id="afPoseRow" ${AF.src === 'tour' ? 'hidden' : ''}>
      <label class="field" title="Tư thế của người trong video ở mọi cảnh (Muse tả cảnh, vẽ ảnh và quay clip theo đúng tư thế này)"><span>Tư thế nhân vật</span><select class="input select" id="afPose">${svOpts(o.poses || [], (store.get('affDraft', {}) || {}).pose || 'auto')}</select></label>
      <div class="field af-model" id="afBgBox">${afBgHtml()}</div>
    </div>
    <div class="fm-grid">
      <label class="field"><span>Giới tính người dẫn / giọng</span><select class="input select" id="afGender">${svOpts(o.genders || [], dr.host_gender || 'female')}</select></label>
      <label class="field"><span>Độ tuổi</span><select class="input select" id="afAge">${svOpts(o.ages || [], dr.host_age || 'young')}</select></label>
      <label class="field"><span>Giọng vùng</span><select class="input select" id="afAccent">${svOpts(o.accents || [], dr.accent || 'north')}</select></label>
      <label class="field"><span>Ngôn ngữ</span><select class="input select" id="afLang">${svOpts(o.langs || [], dr.lang || 'vi')}</select></label>
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="afStyleImg">${(o.styles || []).map((s) => `<option value="${esc(s.id)}" ${s.id === (dr.style || 'nguoi_that') ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')}${typeof stLearnedOptions === 'function' ? stLearnedOptions(dr.style) : ''}</select></label>
      <label class="field"><span>Tỷ lệ</span>${afSeg('afRatio', [['9:16', uiText('9:16 dọc')], ['16:9', uiText('16:9 ngang')]], dr.ratio || '9:16')}</label>
    </div>
    <div class="fm-grid wide">
      <label class="field"><span>Nhạc nền</span>${afSeg('afMusic', AF_MUSIC, dr.music_mode || 'auto')}</label>
      <label class="field"><span>Câu kêu gọi ở khung kết</span><input class="input" id="afCta" value="${esc(dr.cta || '')}" placeholder="Link sản phẩm ở giỏ hàng"></label>
    </div>
    <label class="field"><span>Link affiliate của bạn <em>(ghi vào file caption; trống = link sản phẩm)</em></span><input class="input" id="afAffLink" placeholder="https://s.shopee.vn/…"></label>
    <label class="field" title="3 giây đầu quyết định người xem ở lại: lời mở đầu ≤ 10 chữ nói ngay giây đầu, hình bắt mắt nhất, chữ hook rất to"><span>Kiểu mở đầu (hook)</span>
      <select class="input select" id="afHookStyle">${svOpts(o.hook_styles || [], dr.hook_style || 'auto')}</select></label>
    <label class="field"><span>Ghi chú cho kịch bản <em>(tuỳ chọn: khách hàng mục tiêu, ưu đãi đang chạy, điều muốn nhấn mạnh…)</em></span>
      <textarea class="input" id="afNotes" rows="3" maxlength="4000" placeholder="vd: nhắm sinh viên, nhấn mạnh nhỏ gọn bỏ túi; đang có freeship — hoặc dán cả kịch bản mẫu (tối đa 4.000 ký tự)">${esc(dr.notes || '')}</textarea></label>
    <div class="sv-row">
      <label class="chk" title="Chữ nhỏ góc trên: Có sử dụng AI (bạn có thể tắt nếu dùng nút gắn nhãn AI của Shopee/TikTok khi đăng)"><input type="checkbox" id="afAiLabel" ${dr.ai_label !== false ? 'checked' : ''}><span>Nhãn "Có sử dụng AI"</span></label>
      <label class="chk" title="Chữ nhỏ góc trên: Quảng cáo + #quangcao trong caption (Luật Quảng cáo 2026)"><input type="checkbox" id="afAdLabel" ${dr.ad_label !== false ? 'checked' : ''}><span>Nhãn "Quảng cáo"</span></label>
      <label class="chk"><input type="checkbox" id="afEnd" ${dr.end_card !== false ? 'checked' : ''}><span>Khung kết (ảnh thật + giá + nút mua)</span></label>
      <label class="chk"><input type="checkbox" id="afPrice" ${dr.show_price !== false ? 'checked' : ''}><span>Hiện giá</span></label>
      <label class="chk" title="Phụ đề = câu nói (lời thoại / giọng đọc) chạy ở dưới video"><input type="checkbox" id="afSubs" ${dr.subtitles !== false ? 'checked' : ''}><span>Phụ đề</span></label>
      <label class="chk" title="Chữ to ở cảnh mở đầu (hook), chữ tiêu đề từng cảnh, chữ POV — tắt để video không có chữ nào trên hình"><input type="checkbox" id="afText" ${dr.screen_text !== false ? 'checked' : ''}><span>Chữ trên hình</span></label>
    </div>
    <label class="chk af-notext" title="Video không có chữ nào: không chữ tiêu đề / hook, không phụ đề, không nhãn nhỏ góc trên, khung kết chỉ có ảnh sản phẩm. Caption .txt để đăng bài vẫn có."><input type="checkbox" id="afNoText" ${dr.no_text ? 'checked' : ''}><span><b>Không dùng chữ trên video</b> <em>(tắt hết chữ: tiêu đề, phụ đề, nhãn, khung kết)</em></span></label>
    <div class="fm-est" id="afEst"></div>
    <div class="sv-acts">
      <button class="btn primary-alt" id="afGo">${ic('play')}Làm video tự động</button>
      <button class="btn ghost" id="afCreateOnly" title="Chỉ tạo dự án — bạn tự bấm từng bước, xem & sửa kịch bản trước khi tạo ảnh">${ic('plus')}Tạo dự án, chạy từng bước</button>
      <button class="btn ghost" id="afBulk" title="Mỗi dòng 1 link Shopee → nhiều video cùng cài đặt bên trên, tool tự làm lần lượt">${ic('list-plus')}Thêm nhiều link vào hàng chờ…</button>
      ${AF.list.length ? uiTemplate`<button class="btn ghost" id="afCancelNew">Huỷ</button>` : ''}
    </div>
    <ol class="mk-steps">
      <li><b>Sản phẩm</b>: tool mở link bằng cửa sổ Shopee riêng (bạn đã đăng nhập), đọc tên, mô tả, thuộc tính, phân loại, giá, đánh giá và tải ảnh thật.</li>
      <li><b>Kịch bản</b>: Muse xem ảnh thật + thông tin sản phẩm, viết theo phong cách đã chọn: câu mở đầu giữ chân người xem, từng cảnh 1 câu nói + chữ tiêu đề, caption + hashtag. Chỉ dùng thông tin có trên trang bán; người dẫn giới thiệu sản phẩm, không đóng vai khách đã dùng.</li>
      <li><b>Người dẫn → ảnh cảnh</b>: chân dung người dẫn cố định; mỗi cảnh đính kèm ảnh thật sản phẩm để Muse không vẽ sai bao bì.</li>
      <li><b>Clip</b>: người dẫn nói với người xem (giọng cố định), cảnh cận sản phẩm có giọng thuyết minh. Tool nghe lại từng clip, sai lời thì tạo lại.</li>
      <li><b>Dựng video</b>: cắt gọn quanh lời nói, phụ đề, chữ tiêu đề, khung kết giá + nút mua, nhạc nền; kèm file caption (.txt) để đăng.</li>
    </ol>
  </div>`;
}

// 1.13.7 — khách 9/11: "Không thấy chức năng tuỳ chọn nhân vật mẫu của riêng mình" → tải ảnh nhân vật lên ngay lúc tạo
// video: người dẫn / người mẫu của mọi cảnh theo đúng ảnh này (tool không vẽ mặt mới), nhớ cho các video sau.
function afModelHtml() {
  const m = AF.model;
  const dr = store.get('affDraft', {}) || {};
  const host = $('#afHost') ? afSegVal('afHost', 'presenter') : (dr.host || 'presenter');
  const style = $('#afStyles button.on')?.dataset.v || dr.aff_style || 'review';
  const used = (host === 'presenter' && style !== 'asmr') || AF_MODEL_STYLES.includes(style);
  const img = m ? `<div class="af-ph af-model-ph"><img src="${esc(m.url)}" alt="" data-zoom="${esc(m.url)}"><button class="btn ghost xs" data-afmodel-del title="${esc(uiText('Bỏ ảnh — tool tự tạo người dẫn'))}">${ic('x')}</button></div>` : '';
  const tip = m ? uiText('Mọi cảnh có người dẫn / người mẫu sẽ dùng đúng khuôn mặt + tóc trong ảnh này (người mẫu thời trang vẫn mặc đúng sản phẩm). Ảnh được nhớ cho các video sau.')
    : uiText('Để trống: tool tự tạo người dẫn trông như người thật. Tải ảnh chân dung rõ mặt, nhìn thẳng, chỉ 1 người — mọi cảnh sẽ giữ đúng người này.');
  const warn = m && !used ? uiText('<br><b class="warn-text">Chế độ "Giọng đọc" / "Không lời" không có người trên hình — chọn "Người dẫn" hoặc phong cách thời trang để dùng ảnh này.</b>') : '';
  return uiTemplate`<span>Nhân vật mẫu của bạn <em>(tuỳ chọn — ảnh người bạn có quyền dùng)</em></span>
    <div class="af-model-row">${img}<label class="af-ph add">${ic('upload')}<small>${m ? uiText('Đổi ảnh') : uiText('Tải ảnh lên')}</small><input type="file" id="afModelFile" accept="${IMAGE_FILE_ACCEPT}" hidden></label><small class="hint">${tip}${warn}</small></div>`;
}

function afRenderModel() { const box = $('#afModelBox'); if (box) box.innerHTML = afModelHtml(); }

// 1.13.9 — khách 10/11: tự tải ảnh bối cảnh (phòng khách, phòng ngủ, quán…) → mọi cảnh quay đúng nơi đó
function afBgHtml() {
  const b = AF.bg;
  const img = b ? `<div class="af-ph af-model-ph"><img src="${esc(b.url)}" alt="" data-zoom="${esc(b.url)}"><button class="btn ghost xs" data-afbg-del title="${esc(uiText('Bỏ ảnh — Muse tự chọn bối cảnh'))}">${ic('x')}</button></div>` : '';
  const tip = b ? uiText('Mọi cảnh quay đúng bối cảnh trong ảnh này (đồ đạc, màu, ánh sáng). Ảnh được nhớ cho các video sau.')
    : uiText('Để trống: Muse tự chọn bối cảnh hợp sản phẩm. Tải ảnh căn phòng / nơi bạn muốn (không cần người trong ảnh).');
  return uiTemplate`<span>Ảnh bối cảnh của bạn <em>(tuỳ chọn)</em></span>
    <div class="af-model-row">${img}<label class="af-ph add">${ic('upload')}<small>${b ? uiText('Đổi ảnh') : uiText('Tải ảnh lên')}</small><input type="file" id="afBgFile" accept="${IMAGE_FILE_ACCEPT}" hidden></label><small class="hint">${tip}</small></div>`;
}

function afRenderBg() { const box = $('#afBgBox'); if (box) box.innerHTML = afBgHtml(); }

// 1.13.19 — khách 16/11: video ngắn bán tour du lịch (2 video mẫu: HDV dẫn đoàn sân bay → xe → chùa → ăn trưa đặc sản)
function afTourHtml() {
  const t = store.get('affTour', {}) || {};
  return uiTemplate`<div class="fm-grid">
      <label class="field"><span>Tên tour</span><input class="input" id="afTTitle" value="${esc(t.title || '')}" placeholder="vd: Miền Tây sông nước 2N1Đ"></label>
      <label class="field"><span>Giá tour <em>(tuỳ chọn)</em></span><input class="input" id="afTPrice" value="${esc(t.price || '')}" placeholder="vd: 1.990.000đ / khách"></label>
      <label class="field"><span>Thời lượng <em>(tuỳ chọn)</em></span><input class="input" id="afTDays" value="${esc(t.days || '')}" placeholder="vd: 2 ngày 1 đêm"></label>
      <label class="field"><span>Khởi hành <em>(tuỳ chọn)</em></span><input class="input" id="afTDepart" value="${esc(t.depart || '')}" placeholder="vd: Thứ 7 hằng tuần · từ Đà Nẵng"></label>
    </div>
    <label class="field"><span>Lịch trình <em>(mỗi dòng 1 chặng, đúng thứ tự — Muse chỉ nói những gì có ở đây)</em></span>
      <textarea class="input" id="afTPlan" rows="5" placeholder="Sáng ngày 1: bay Đà Nẵng → TP.HCM, xe đón đi Mỹ Tho&#10;Trưa: tham quan chùa Vĩnh Tràng, ăn trưa đặc sản Nam Bộ&#10;Chiều: đi thuyền trên sông Tiền, nghe đờn ca tài tử&#10;Ngày 2: chợ nổi Cái Răng, về TP.HCM">${esc(t.itinerary || '')}</textarea></label>
    <div class="fm-grid">
      <label class="field"><span>Bao gồm <em>(tuỳ chọn)</em></span><input class="input" id="afTInclude" value="${esc(t.include || '')}" placeholder="vd: vé máy bay, xe, khách sạn 3*, 3 bữa ăn, HDV"></label>
      <label class="field"><span>Ưu đãi <em>(tuỳ chọn)</em></span><input class="input" id="afTOffer" value="${esc(t.offer || '')}" placeholder="vd: giảm 10% nhóm từ 4 người"></label>
      <label class="field"><span>Liên hệ đặt tour <em>(hiện ở khung kết)</em></span><input class="input" id="afTContact" value="${esc(t.contact || '')}" placeholder="vd: Hotline 0909 123 456"></label>
      <label class="field"><span>Link đặt tour <em>(tuỳ chọn, ghi vào caption)</em></span><input class="input" id="afTUrl" value="${esc(t.url || '')}" placeholder="https://…"></label>
    </div>
    <div class="field"><span>Ảnh thật địa danh <em>(tuỳ chọn, tối đa 6 — Muse vẽ đúng nơi; không có thì Muse tự vẽ theo tên địa danh)</em></span>
      <div class="af-photos" id="afTourPhotos"></div></div>`;
}

function afTourData() {
  const v = (id) => ($(`#${id}`)?.value || '').trim();
  const t = { title: v('afTTitle'), price: v('afTPrice'), days: v('afTDays'), depart: v('afTDepart'), itinerary: v('afTPlan'),
    include: v('afTInclude'), offer: v('afTOffer'), contact: v('afTContact'), url: v('afTUrl') };
  store.set('affTour', t);
  return t;
}

function afRenderTourPhotos() {
  const box = $('#afTourPhotos'); if (!box) return;
  box.innerHTML = AF.tourPhotos.map((p, k) => uiTemplate`<div class="af-ph"><img src="${esc(p.url)}" alt=""><span class="af-ph-main">ảnh ${k + 1}</span><button class="btn ghost xs" data-tourphdel="${k}" title="Bỏ ảnh">${ic('x')}</button></div>`).join('')
    + (AF.tourPhotos.length < 6 ? uiTemplate`<label class="af-ph add">${ic('upload')}<small>Thêm ảnh</small><input type="file" id="afTourPhotoFile" accept="${IMAGE_FILE_ACCEPT}" multiple hidden></label>` : '');
}

async function afAddTourPhotos(files) {
  for (const f of [...files].slice(0, 6)) {
    try { const r = await api('POST', '/api/refs?name=' + encodeURIComponent(f.name), undefined, f); AF.tourPhotos.push({ file: r.file, url: r.url }); } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); }
  }
  AF.tourPhotos = AF.tourPhotos.slice(0, 6);
  afRenderTourPhotos();
}

function afRenderPhotos() {
  const box = $('#afNewPhotos'); if (!box) return;
  box.innerHTML = AF.photos.map((p, k) => uiTemplate`<div class="af-ph" data-k="${k}"><img src="${esc(p.url)}" alt="">${k === 0 ? uiText('<span class="af-ph-main">ảnh chính</span>') : ''}<button class="btn ghost xs" data-newphdel="${k}" title="Bỏ ảnh">${ic('x')}</button></div>`).join('')
    + (AF.photos.length < 8 ? uiTemplate`<label class="af-ph add">${ic('upload')}<small>Thêm ảnh</small><input type="file" id="afNewPhotoFile" accept="${IMAGE_FILE_ACCEPT}" multiple hidden></label>` : '');
}

function afSegVal(id, dflt) { return $(`#${id} button.on`)?.dataset.v || dflt; }

function afUpdateEstimate() {
  const box = $('#afEst'); if (!box) return;
  const sec = +afSegVal('afSec', '30');
  const style = AF.src === 'tour' ? 'tour' : ($('#afStyles button.on')?.dataset.v || 'review');
  const n = afScenes(sec, style);
  const host = afSegVal('afHost', 'presenter');
  const model = (host === 'presenter' && style !== 'asmr') || AF_MODEL_STYLES.includes(style);
  const music = afSegVal('afMusic', 'auto');
  if (style === 'timelapse') {             // 1.13.21: 1 ảnh khung đầu + n clip nối tiếp (lần lượt, không song song)
    box.innerHTML = uiTemplate`${ic('info')}<span>${n} chặng → Muse tạo 1 ảnh khung đầu + ${n} clip nối tiếp nhau (clip sau bắt đầu từ khung cuối clip trước nên chạy lần lượt, ~2–3 phút / clip)${music === 'auto' ? uiText(' + 1 bản nhạc') : ''}, rồi tool ghép + tua nhanh kiểu timelapse.</span>`;
    return;
  }
  box.innerHTML = uiTemplate`${ic('info')}<span>~${n} cảnh (dựng nhanh kiểu TikTok ~3 giây/cảnh) → Muse tạo ${model && !AF.model ? uiText('1 ảnh người dẫn + ') : ''}${n} ảnh cảnh + ${n} clip${music === 'auto' ? uiText(' + 1 bản nhạc') : ''}. ${host === 'silent' ? uiText('Không lời: ') : uiText('Tool tự nghe lại từng clip, sai lời thì tạo lại (tối đa 3 lần). ')}Mỗi clip ~2 phút; nhiều tài khoản / luồng video chạy song song nhanh hơn.</span>`;
  $$('#afGender, #afAge').forEach((el) => { el.closest('.field').style.opacity = host === 'silent' && !model ? 0.45 : 1; });
  $$('#afAccent').forEach((el) => { el.closest('.field').style.opacity = host === 'silent' ? 0.45 : 1; });
}

function afCreateSettings() {
  return { aff_style: $('#afStyles button.on')?.dataset.v || 'review', host: afSegVal('afHost', 'presenter'), seconds: +afSegVal('afSec', '30'),
    host_gender: $('#afGender').value, host_age: $('#afAge').value, accent: $('#afAccent').value, lang: $('#afLang').value,
    style: $('#afStyleImg').value, ratio: afSegVal('afRatio', '9:16'), music_mode: afSegVal('afMusic', 'auto'),
    cta: $('#afCta').value.trim(), aff_link: $('#afAffLink').value.trim(), notes: $('#afNotes').value.trim(),
    ai_label: $('#afAiLabel').checked, ad_label: $('#afAdLabel').checked, end_card: $('#afEnd').checked,
    show_price: $('#afPrice').checked, subtitles: $('#afSubs').checked, screen_text: $('#afText').checked, no_text: $('#afNoText').checked,
    link: AF.src === 'link' ? $('#afLink').value.trim() : '',
    hook_style: $('#afHookStyle')?.value || 'auto', host_ref: AF.model?.file || '',
    pose: $('#afPose')?.value || 'auto', bg_ref: AF.bg?.file || '' };
}

function afPastePreview(text) {
  try {
    const i = text.indexOf('{'); const o = JSON.parse(text.slice(i, text.lastIndexOf('}') + 1));
    if (o._ !== 'musestudio-shopee') return null;
    const it = o.kind === 'get_pc' ? (o.data?.item || {}) : o;
    const n = o.kind === 'get_pc' ? (o.data?.product_images?.images || []).length : (o.images || []).length;
    return { title: it.title || '', images: n, url: o.url || '', kind: o.kind };
  } catch { return null; }
}

async function afCheckLink() {
  const v = $('#afLink')?.value.trim(); const info = $('#afLinkInfo'); if (!v || !info) return;
  if (v.includes('musestudio-shopee')) {
    const pv = afPastePreview(v);
    if (!pv) { info.textContent = uiText('Dữ liệu dán bị thiếu — bấm lại nút Lấy SP trên trang sản phẩm rồi dán lại.'); info.classList.add('sv-err'); AF.pasted = ''; return; }
    AF.pasted = v; $('#afLink').value = pv.url || '(dữ liệu từ nút Lấy SP)';
    info.innerHTML = uiTemplate`${ic('check')} Đã nhận dữ liệu sản phẩm: <b>${esc(pv.title)}</b> · ${pv.images} ảnh${pv.kind === 'page' ? uiText(' (đọc trên trang)') : ''}. Bấm <b>Làm video tự động</b>.`;
    info.classList.remove('sv-err'); return;
  }
  if (AF.pasted && v === afPastePreview(AF.pasted)?.url) return;
  AF.pasted = '';
  try {
    const r = await api('POST', '/api/aff/check-link', { link: v });
    AF.linkInfo = r;
    // 1.13.11: có khoá Shopee Affiliate → tool tự lấy sản phẩm qua API
    info.innerHTML = r.api ? uiTemplate`${ic('check')} Link hợp lệ (sản phẩm <b>${r.item_id}</b>). Bấm <b>Làm video tự động</b> — tool tự lấy tên, giá, ảnh qua API Shopee Affiliate.`
      : uiTemplate`${ic('check')} Link hợp lệ (sản phẩm <b>${r.item_id}</b>). Bấm <b>Mở trong Chrome</b> → trên trang Shopee bấm nút <b>Lấy SP → Gen-Mstudio</b> → dán (Ctrl+V) vào ô trên. Hoặc bấm Làm video tự động, tool mở trang và chờ bạn dán. <a href="#" data-afgrab>Cài nút Lấy SP</a>`;
    info.classList.remove('sv-err');
  } catch (e) { info.textContent = e.message; info.classList.add('sv-err'); }
}

async function afCreate(run) {
  const st = afCreateSettings();
  const body = { settings: st };
  if (AF.src === 'tour') {                  // 1.13.19: video tour du lịch
    const tour = afTourData();
    if (!tour.title) { toast(uiText('Nhập tên tour'), 'error'); $('#afTTitle').focus(); return; }
    if (!tour.itinerary) { toast(uiText('Nhập lịch trình tour (mỗi dòng 1 chặng)'), 'error'); $('#afTPlan').focus(); return; }
    body.tour = tour; body.photos = AF.tourPhotos.map((p) => p.file);
    st.aff_style = 'tour'; st.link = '';
  } else if (AF.src === 'manual') {
    const title = $('#afPTitle').value.trim();
    if (!title) { toast(uiText('Nhập tên sản phẩm'), 'error'); $('#afPTitle').focus(); return; }
    if (!AF.photos.length) { toast(uiText('Tải lên ít nhất 1 ảnh thật của sản phẩm'), 'error'); return; }
    body.product = { title, description: $('#afPDesc').value.trim(), price: $('#afPPrice').value.trim(), url: $('#afPUrl').value.trim() };
    body.photos = AF.photos.map((p) => p.file);
  } else if (AF.pasted) { body.pasted = AF.pasted;
  } else if (!st.link) { toast(uiText('Dán link sản phẩm Shopee (hoặc dữ liệu từ nút Lấy SP)'), 'error'); $('#afLink').focus(); return; }
  store.set('affDraft', { ...st, link: '', notes: '' });
  const btns = $$('#afGo, #afCreateOnly'); btns.forEach((b) => { b.disabled = true; });
  try {
    const d = await api('POST', '/api/aff', body);
    AF.cur = d.id; store.set('affCur', d.id); AF.data = d; AF.creating = false; AF.filter = 'all'; AF.limit = 40; AF.picked.clear(); AF.photos = []; AF.pasted = '';
    if (AF.src === 'tour') { AF.tourPhotos = []; store.set('affTour', {}); }
    if (run) await api('POST', `/api/aff/${d.id}/run`, { action: 'all' });
    if (AF.src === 'tour') toast(run ? uiText('Đã bắt đầu — Muse viết kịch bản tour theo lịch trình') : uiText('Đã tạo dự án. Bấm từng bước ở thanh trên.'), 'success', 6000);
    else toast(run ? (d.has_product ? uiText('Đã bắt đầu — tải ảnh sản phẩm rồi Muse viết kịch bản') : uiText('Đã mở sản phẩm trong Chrome của bạn — bấm nút “Lấy SP → Gen-Mstudio” rồi dán vào khung Sản phẩm')) : uiText('Đã tạo dự án. Bấm từng bước ở thanh trên.'), 'success', 6000);
    await loadAff();
  } catch (e) { toast(e.message, 'error', 6000); btns.forEach((b) => { b.disabled = false; }); }
}

/* ---------------- đầu trang: các bước */
function renderAffHead() {
  const d = AF.data; const box = $('#afHead'); if (!d || !box) return;
  const st = d.settings || {};
  const live = !!d.busy;
  const pct = d.status === 'done' ? 100 : Math.round(d.progress || 0);
  const has = d.shots > 0;
  const prod = d.has_product;
  const mm = st.music_mode || 'auto';
  const presenter = st.host === 'presenter' || AF_MODEL_STYLES.includes(st.aff_style);
  const host = (d.characters || []).find((c) => c.id === 'host');
  const steps = [
    st.aff_style === 'tour' ? ['product', uiText('Thông tin tour'), 'globe', prod, uiText('Thông tin tour bạn nhập — sửa ở khung Tour'), false]
      : ['product', prod ? uiText('Lấy lại sản phẩm') : uiText('Sản phẩm'), 'bag', prod, st.link ? uiText('Mở trang sản phẩm trong Chrome của bạn → bấm nút Lấy SP → dán vào khung Sản phẩm') : uiText('Sản phẩm tự nhập — sửa ở khung Sản phẩm'), !!st.link],
    ['script', has ? uiText('Viết lại kịch bản') : uiText('Kịch bản'), 'sparkles', has, uiText('Muse viết kịch bản theo phong cách đã chọn'), prod && !(d.images > 0)],
    ['music', mm === 'auto' ? (d.music ? uiText('Tạo lại nhạc') : uiText('Nhạc nền')) : (mm === 'upload' ? uiText('Nhạc của bạn') : uiText('Không nhạc')), 'music', !!d.music || mm === 'none', uiText('Muse sáng tác nhạc nền không lời'), mm === 'auto' && has],
    ...(presenter ? [['refs', st.aff_style === 'tour' ? uiText('Ảnh HDV') : uiText('Ảnh người dẫn'), 'user', !!host?.ref_url, uiText('Chân dung người dẫn cố định cho mọi cảnh'), has]] : []),
    ['images', uiTemplate`Ảnh cảnh${has ? ` ${d.images}/${d.shots}` : ''}`, 'images', has && d.images === d.shots, uiText('Tạo ảnh khung hình (đính kèm ảnh thật sản phẩm)'), has],
    ['clips', `Clip${has ? ` ${d.clips}/${d.shots}` : ''}`, 'video', has && d.clips === d.shots, uiText('Ảnh cảnh → clip Muse có lời nói'), d.images > 0],
    ['render', uiText('Dựng video'), 'film', !!d.video_url, uiText('Nối clip + phụ đề + chữ tiêu đề + khung kết + nhạc'), d.images > 0],
  ];
  const activeAct = live ? ({ fetching: 'product', paste: 'product', scripting: 'script', music: 'music', refs: 'refs', images: 'images', clips: 'clips', rendering: 'render' }[d.status] || '') : '';
  const step = ([act, label, icon, done, title, enabled], n) => `<button class="btn sm sv-step pipe-step${done ? ' done fm-done' : ''}${activeAct === act ? ' active' : ''}" data-afrun="${act}" ${live || !enabled ? 'disabled' : ''} title="${esc(title)}"><b>${done ? ic('check') : n}</b>${ic(icon)}${esc(label)}</button>`;
  const styleLbl = ((AF.opts.aff_styles || []).find((x) => x.id === st.aff_style) || {}).label || '';
  box.innerHTML = uiTemplate`
    <div class="sv-head-top">
      <div class="sv-title"><b>${esc(d.product?.title || d.name)}</b><small>${esc(uiText(styleLbl))} · ~${st.seconds || 30} giây · ${st.ratio || '9:16'}${has ? uiTemplate` · ${d.shots} cảnh · ${d.lines} câu nói` : ''}${d.checks ? uiTemplate` · <span class="af-warn">${d.checks} cảnh cần kiểm tra lời</span>` : ''}</small></div>
      <span class="sv-st st-${esc(d.status)}">${esc(AF_STATUS[d.status] || d.status)}</span>
    </div>
    <div class="sv-msg ${d.status === 'paste' ? 'af-login-msg' : ''}">${esc(uiMessage(d.message))}</div>
    ${runStatsHtml(d)}
    <div class="bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>
    <div class="pipe-stepper">
      ${steps.map((x, i) => step(x, i + 1)).join('')}
    </div>
    <button class="btn primary-alt af-cta-full" data-afrun="${has ? 'continue' : 'all'}" ${live ? 'disabled' : ''} title="Tự chạy hết các bước còn thiếu">${ic('play')}${has ? uiText('Chạy tiếp tự động') : uiText('Làm video tự động')}</button>
    <div class="sv-acts sv-util-acts">
      ${live || d.auto_retry ? uiTemplate`<button class="btn danger sm" id="afStop">${ic('square')}Dừng</button>` : ''}
      ${d.out_exists ? uiTemplate`<button class="btn ghost sm" data-projdir="${d.project_id}" title="Thư mục riêng của dự án: ${esc(d.out_dir)}">${ic('folder')}Thư mục dự án</button>` : ''}
      ${d.video_url ? uiTemplate`<button class="btn sm" id="afPlay">${ic('play')}Xem video</button><button class="btn ghost sm" id="afReveal" title="Mở thư mục chứa video">${ic('folder-open')}</button>` : ''}
      ${has ? uiTemplate`<a class="btn ghost sm" href="/api/aff/${d.id}/caption.txt" download title="Tải caption + hashtag để đăng">${ic('download')}Caption</a>` : ''}
      <div class="grow"></div>
      <button class="btn ghost sm btn-danger-subtle" id="afDel" title="Xoá dự án (giữ nguyên ảnh/clip/video đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>
    </div>`;
}

/* ---------------- sản phẩm */
function afProductHtml(d) {
  const p = d.product || {};
  const live = !!d.busy;
  if (p.kind === 'tour') {                  // 1.13.19: thông tin tour (sửa được, áp dụng khi viết kịch bản)
    return uiTemplate`<h3 class="card-title">${ic('globe')}Tour <small>bạn tự nhập</small></h3>
    <label class="field"><span>Tên tour</span><input class="input sm" id="afPrTitle" value="${esc(p.title)}" ${live ? 'disabled' : ''}></label>
    ${p.url ? `<small class="af-meta"><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a></small>` : ''}
    <div class="af-photos sm" id="afPhotos">${(d.photos || []).map((ph, k) => uiTemplate`<div class="af-ph"><img src="${esc(ph.url)}" alt="" data-zoom="${esc(ph.url)}"><span class="af-ph-main">ảnh ${k + 1}</span><button class="btn ghost xs" data-phdel="${esc(ph.file)}" title="Bỏ ảnh này" ${live ? 'disabled' : ''}>${ic('x')}</button></div>`).join('')}
      ${(d.photos || []).length < 8 ? uiTemplate`<label class="af-ph add">${ic('upload')}<small>Ảnh địa danh</small><input type="file" id="afPhotoAdd" accept="${IMAGE_FILE_ACCEPT}" multiple hidden></label>` : ''}</div>
    <label class="field"><span>Giá tour</span><input class="input sm" id="afPrPrice" value="${esc(p.price_min ? (p.price_max && p.price_max !== p.price_min ? `${afMoney(p.price_min)} - ${afMoney(p.price_max)}` : afMoney(p.price_min)) : (p.price_note || ''))}" placeholder="vd: 1.990.000đ" ${live ? 'disabled' : ''}></label>
    <label class="field"><span>Thông tin tour gửi Muse <em>(lịch trình mỗi dòng 1 chặng — kịch bản chỉ dùng những gì có ở đây)</em></span><textarea class="input sm" id="afPrDesc" rows="8" ${live ? 'disabled' : ''}>${esc(p.description || '')}</textarea></label>`;
  }
  const meta = [p.price_text, p.rating ? uiTemplate`${p.rating}★ (${p.rating_count} đánh giá)` : '', p.sold ? uiTemplate`đã bán ${p.sold}` : '',
    p.shop_name ? `${p.shop_name}${p.shop_official ? ' · Mall' : ''}` : ''].filter(Boolean).join(' · ');
  const pasteBox = (open) => uiTemplate`<div class="af-paste ${open ? 'on' : ''}">
      <textarea class="input sm" id="afPasteBox" rows="3" placeholder="Dán (Ctrl+V) dữ liệu từ nút “Lấy SP → Gen-Mstudio” vào đây"></textarea>
      <div class="sv-acts">${d.settings?.link ? uiTemplate`<button class="btn ghost xs" data-afrun="product" ${live ? 'disabled' : ''}>${ic('external')}Mở trang sản phẩm</button>` : ''}
        <a href="#" class="btn ghost xs" data-afgrab>${ic('bag')}Cài nút Lấy SP</a></div></div>`;
  if (!p.title) {
    return uiTemplate`<h3 class="card-title">${ic('bag')}Sản phẩm</h3><p class="hint">${d.settings?.link ? uiTemplate`Link: <span class="mono">${esc(d.settings.link)}</span>. Mở trang sản phẩm trong Chrome của bạn, bấm nút dấu trang <b>Lấy SP → Gen-Mstudio</b>, rồi dán vào ô dưới.` : uiText('Chưa có thông tin sản phẩm.')}</p>${pasteBox(true)}`;
  }
  return uiTemplate`<h3 class="card-title">${ic('bag')}Sản phẩm <small>${p.source === 'shopee' ? uiText('đọc từ Shopee') : uiText('bạn tự nhập')}</small></h3>
    <label class="field"><span>Tên</span><input class="input sm" id="afPrTitle" value="${esc(p.title)}" ${live ? 'disabled' : ''}></label>
    ${meta ? `<small class="af-meta">${esc(meta)}</small>` : ''}
    ${p.url ? `<small class="af-meta"><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a></small>` : ''}
    <div class="af-photos sm" id="afPhotos">${(d.photos || []).map((ph, k) => uiTemplate`<div class="af-ph"><img src="${esc(ph.url)}" alt="" data-zoom="${esc(ph.url)}">${k === 0 ? uiText('<span class="af-ph-main">ảnh chính</span>') : uiTemplate`<button class="btn ghost xs af-ph-up" data-phmain="${esc(ph.file)}" title="Đặt làm ảnh chính">${ic('chevron-up')}</button>`}<button class="btn ghost xs" data-phdel="${esc(ph.file)}" title="Bỏ ảnh này" ${live ? 'disabled' : ''}>${ic('x')}</button></div>`).join('')}
      ${(d.photos || []).length < 8 ? uiTemplate`<label class="af-ph add">${ic('upload')}<small>Thêm ảnh</small><input type="file" id="afPhotoAdd" accept="${IMAGE_FILE_ACCEPT}" multiple hidden></label>` : ''}</div>
    <label class="field"><span>Giá hiển thị ${p.source === 'shopee' ? uiText('<em>(theo trang Shopee lúc đọc)</em>') : ''}</span><input class="input sm" id="afPrPrice" value="${esc(p.price_min ? (p.price_max && p.price_max !== p.price_min ? `${afMoney(p.price_min)} - ${afMoney(p.price_max)}` : afMoney(p.price_min)) : (p.price_note || ''))}" placeholder="vd: 199000" ${live ? 'disabled' : ''}></label>
    <label class="field"><span>Thông tin gửi Muse <em>(kịch bản chỉ dùng những gì có ở đây)</em></span><textarea class="input sm" id="afPrDesc" rows="5" ${live ? 'disabled' : ''}>${esc(p.description || '')}</textarea></label>
    ${(p.variations || []).length ? uiTemplate`<small class="af-meta">Phân loại: ${p.variations.map((v) => esc(v.name)).join(' · ')}</small>` : ''}
    ${p.source === 'shopee' ? uiTemplate`<details class="af-upd"><summary>Cập nhật lại từ trang Shopee</summary>${pasteBox(false)}</details>` : ''}`;
}

/* ---------------- người dẫn / giọng đọc */
function afHostHtml(d) {
  const st = d.settings || {};
  const host = (d.characters || []).find((c) => c.id === 'host');
  const model = AF_MODEL_STYLES.includes(st.aff_style);
  if (st.host === 'silent' && !host && !model) return uiTemplate`<h3 class="card-title">${ic('captions')}Không lời</h3><p class="hint">Video chỉ có hình, chữ lớn trên hình và nhạc nền.</p>`;
  if (host) {
    const face = host.face_state === 'ok' ? uiTemplate`<small class="hint vt-ok">${ic('check')}Tool tự kiểm mặt người dẫn ở mọi ảnh cảnh + clip — lệch mặt thì vẽ lại${st.face_check === false ? uiText(' (đang tắt)') : ''}</small>`
      : host.face_state === 'none' ? uiText('<small class="hint warn-text">Ảnh người dẫn không thấy rõ mặt — tool không tự kiểm mặt được. Dùng ảnh chân dung nhìn thẳng, rõ mặt.</small>') : '';
    return uiTemplate`<h3 class="card-title">${ic('user')}Người dẫn <small>giữ nguyên mặt & giọng ở mọi cảnh</small></h3>
      ${face}
      <div class="sv-char main" data-cid="host">
        <div class="sv-char-img">${host.ref_url ? `<img src="${esc(host.ref_url)}" alt="" data-zoom="${esc(host.ref_url)}">` : `<span>${host.ref_status === 'running' || host.ref_status === 'queued' ? uiText('Đang tạo…') : uiText('Chưa có ảnh')}</span>`}</div>
        <div class="sv-char-body">
          <input class="input xs" data-cf="name" value="${esc(host.name)}">
          <textarea class="input xs" data-cf="look" rows="3" title="${host.ref_src === 'upload' ? uiText('Đang dùng ảnh của bạn: Muse vẽ theo ảnh, không dùng mô tả này') : uiText('Ngoại hình cố định (tiếng Anh) — chép vào mọi ảnh')}">${esc(host.look || '')}</textarea>
          <span class="fm-voice-lbl">${ic('mic')}Giọng nói (cố định)</span>
          <textarea class="input xs fm-voice" data-cf="voice" rows="2">${esc(host.voice || '')}</textarea>
          <div class="sv-char-acts">
            <label class="btn ghost xs" title="Dùng ảnh của bạn làm người dẫn (ảnh người bạn có quyền dùng)">${ic('upload')}Ảnh của bạn<input type="file" data-cup accept="${IMAGE_FILE_ACCEPT}" hidden></label>
            ${host.ref_url ? uiTemplate`<button class="btn ghost xs" data-cdel title="Bỏ ảnh để tạo lại">${ic('trash')}</button>` : ''}
          </div>
        </div>
      </div>`;
  }
  if (st.host === 'voiceover' && d.narrator_voice) {
    return uiTemplate`<h3 class="card-title">${ic('mic')}Giọng đọc <small>cố định cả video</small></h3>
      <div class="sv-char" data-cid="narrator"><div class="sv-char-body"><textarea class="input xs fm-voice" data-cf="voice" rows="2">${esc(d.narrator_voice)}</textarea></div></div>`;
  }
  if (st.host === 'presenter' || model) {       // 1.13.7: ảnh nhân vật mẫu của khách — chọn trước khi viết kịch bản
    const own = d.host_ref_url ? `<div class="af-ph af-model-ph"><img src="${esc(d.host_ref_url)}" alt="" data-zoom="${esc(d.host_ref_url)}"><button class="btn ghost xs" data-afhostref-del title="${esc(uiText('Bỏ ảnh — tool tự tạo người dẫn'))}" ${d.busy ? 'disabled' : ''}>${ic('x')}</button></div>` : '';
    return uiTemplate`<h3 class="card-title">${ic('user')}${model ? uiText('Người mẫu') : uiText('Người dẫn')}</h3>
      <p class="hint">${d.host_ref_url ? uiText('Dùng ảnh nhân vật của bạn: mọi cảnh giữ đúng khuôn mặt + tóc trong ảnh này.') : uiTemplate`Có sau bước <b>Kịch bản</b>: ${model ? uiText('người mẫu') : uiText('người dẫn')} ${st.host_gender === 'male' ? uiText('nam') : uiText('nữ')} trông như người thật, ngoại hình + giọng cố định — hoặc tải ảnh nhân vật của bạn.`}</p>
      <div class="af-model-row">${own}<label class="af-ph add">${ic('upload')}<small>${d.host_ref_url ? uiText('Đổi ảnh') : uiText('Ảnh của bạn')}</small><input type="file" id="afHostRefFile" accept="${IMAGE_FILE_ACCEPT}" hidden ${d.busy ? 'disabled' : ''}></label></div>`;
  }
  return uiTemplate`<h3 class="card-title">${ic(st.host === 'voiceover' ? 'mic' : 'user')}${st.host === 'voiceover' ? uiText('Giọng đọc') : uiText('Người dẫn')}</h3><p class="hint">Có sau bước <b>Kịch bản</b>: ${st.host === 'voiceover' ? uiText('giọng đọc cố định') : uiTemplate`người dẫn ${st.host_gender === 'male' ? uiText('nam') : uiText('nữ')} trông như người thật, ngoại hình + giọng cố định`}.</p>`;
}

/* ---------------- caption */
function afCaptionHtml(d) {
  if (!d.caption && !d.angle) return uiTemplate`<h3 class="card-title">${ic('copy')}Caption đăng bài</h3><p class="hint">Muse viết caption + hashtag cùng kịch bản.</p>`;
  return uiTemplate`<h3 class="card-title">${ic('copy')}Caption đăng bài</h3>
    ${d.angle ? uiTemplate`<p class="sv-summary"><b>Góc bán:</b> ${esc(d.angle)}</p>` : ''}
    <div class="af-cap-row">
      <p class="af-caption">${esc(d.caption || '')}</p>
      <button class="btn primary-alt xs" id="afCopyCap">${ic('copy')}Copy</button>
    </div>
    <div class="af-tags">${(d.hashtags || []).map((t) => `<span class="chip xs">${esc(t)}</span>`).join('')}${d.settings?.ad_label ? '<span class="chip xs">#quangcao</span>' : ''}</div>
    <div class="sv-acts"><a class="btn ghost xs" href="/api/aff/${d.id}/caption.txt" download>${ic('download')}Tải .txt</a></div>
    <small class="hint">Khi đăng video có người dẫn AI: bật nhãn "Nội dung do AI tạo" của Shopee Video / TikTok.</small>`;
}

/* ---------------- nhạc nền */
function afMusicHtml(d) {
  const st = d.settings || {};
  const mm = st.music_mode || 'auto';
  const live = !!d.busy;
  return uiTemplate`<h3 class="card-title">${ic('music')}Nhạc nền</h3>
    ${afSeg('afMusicMode', AF_MUSIC, mm)}
    ${mm === 'none' ? uiText('<small class="hint">Video chỉ có tiếng nói trong clip.</small>') : uiTemplate`
    <div class="sv-audio">
      ${d.music_url ? `<div class="sv-audio-row"><audio src="${esc(d.music_url)}" controls preload="none"></audio></div>
        <div class="sv-audio-row"><small class="sv-audio-name">${esc(st.music_name || '')}</small>
          <button class="btn ghost xs" id="afMusicDel" ${live ? 'disabled' : ''}>${ic('trash')}</button></div>`
        : `<small class="hint">${mm === 'auto' ? uiText('Muse sẽ sáng tác nhạc ở bước Nhạc nền.') : uiText('Chưa có file — tải nhạc của bạn lên.')}</small>`}
      <div class="sv-audio-row">
        ${mm === 'auto' ? `<button class="btn ghost xs" data-afrun="music" ${live || !(d.shots > 0) ? 'disabled' : ''} ${d.shots > 0 ? '' : `title="${esc(uiText('Viết kịch bản trước — nhạc nền theo kịch bản'))}"`}>${ic('sparkles')}${d.music ? uiText('Muse tạo bản khác') : uiText('Muse tạo nhạc ngay')}</button>` : ''}
        <label class="btn ghost xs">${ic('upload')}Tải nhạc của bạn<input type="file" id="afMusicFile" accept="${SV_AUDIO}" hidden></label>
      </div>
      <div class="sv-audio-row"><span class="sv-audio-lbl">${ic('music')}Âm lượng</span>
        <span class="sv-vol"><input type="range" id="afMusicVol" min="0" max="1" step="0.05" value="${st.music_volume}"><small class="mono">${Math.round(st.music_volume * 100)}%</small></span></div>
      <label class="chk"><input type="checkbox" id="afDuck" ${st.duck !== false ? 'checked' : ''}><span>Tự nhỏ nhạc khi có lời nói</span></label>
    </div>`}`;
}

/* ---------------- xem trước bố cục 9:16 */
function afPreviewHtml(d) {
  const st = d.settings || {};
  const p = d.product || {};
  const noText = !!st.no_text;
  const host = (d.characters || []).find((c) => c.id === 'host');
  const firstShot = (d.shot_list || []).find((s) => s.image_url);
  const bgUrl = firstShot?.image_url || host?.ref_url || (d.photos || [])[0]?.url || '';
  const hook = !noText && st.screen_text !== false ? (st.hook_text || d.hook_text || '') : '';
  const firstLine = (d.shot_list || []).find((s) => (s.lines || [])[0]?.text)?.lines?.[0]?.text || '';
  const subText = !noText && st.subtitles ? (firstLine || uiText('Phụ đề lời thoại sẽ hiển thị ở đây…')) : '';
  const priceText = !noText && st.show_price ? (p.price_min ? afMoney(p.price_min) : (p.price_note || p.price_text || '')) : '';
  const ctaText = !noText && st.end_card ? (st.cta || uiText('Link sản phẩm ở giỏ hàng')) : '';
  const ratio = st.ratio || '9:16';
  return uiTemplate`<div class="card af-phone-card">
    <h3 class="card-title">${ic('eye')}Xem trước bố cục <small>${esc(ratio)}</small></h3>
    <div class="af-phone-frame${ratio === '16:9' ? ' wide' : ratio === '1:1' ? ' square' : ''}">
      ${bgUrl ? `<img class="af-phone-bg" src="${esc(bgUrl)}" alt="">` : `<div class="af-phone-empty">${ic('bag')}<span>${esc(p.title || d.name || uiText('Chưa có ảnh xem trước'))}</span></div>`}
      ${!noText && (st.ai_label || st.ad_label) ? `<div class="af-phone-badges">
        ${st.ai_label ? `<span>${uiText('Có sử dụng AI')}</span>` : ''}
        ${st.ad_label ? `<span>${uiText('Quảng cáo')}</span>` : ''}
      </div>` : ''}
      ${hook ? `<div class="af-phone-hook">${esc(hook)}</div>` : ''}
      <div class="af-phone-bottom">
        ${subText ? `<div class="af-phone-sub">${esc(subText)}</div>` : ''}
        ${priceText || ctaText ? `<div class="af-phone-cta">
          ${priceText ? `<b>${esc(priceText)}</b>` : ''}
          ${ctaText ? `<span>${ic('bag')}${esc(ctaText)}</span>` : ''}
        </div>` : ''}
      </div>
    </div>
  </div>`;
}

/* ---------------- cài đặt */
function afSettingsHtml(d) {
  const st = d.settings || {};
  const o = AF.opts || {};
  const locked = (d.shot_list || []).length > 0;
  const lock = locked ? uiText('disabled title="Đã có kịch bản — tạo video mới nếu muốn đổi"') : '';
  const cap = d.capacity || { slots: 0, vid_slots: 0, cpu_render: 1 };
  const tabScript = uiTemplate`
    <div class="cfg-grid-2">
      <div class="sv-idea">
        <div class="sv-speed-head">${ic('sparkles')}<b>Kịch bản</b><small>${locked ? uiText('đã viết — đổi ở đây chỉ áp dụng video mới') : uiText('Muse viết theo các lựa chọn này')}</small></div>
        <label class="field"><span>Phong cách nội dung</span><select class="input sm select" id="afEAffStyle" ${lock}>${(o.aff_styles || []).filter((s) => (s.id === 'tour') === (st.aff_style === 'tour')).map((s) => `<option value="${esc(s.id)}" ${s.id === st.aff_style ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')}</select></label>
        <div class="sv-row">
          <label class="field inline"><span>Thời lượng</span><select class="input xs select" id="afESeconds" ${lock}>${(o.lengths || [15, 30, 45, 60]).map((s) => `<option value="${s}" ${+st.seconds === s ? 'selected' : ''}>${s}s</option>`).join('')}</select></label>
          <label class="field inline" title="3 giây đầu quyết định người xem ở lại"><span>Hook</span><select class="input xs select" id="afEHook" ${lock}>${svOpts(o.hook_styles || [], st.hook_style || 'auto')}</select></label>
        </div>
        <div class="af-toggle-chips">
          <label class="chk"><input type="checkbox" id="afEAi" ${st.ai_label ? 'checked' : ''}><span>Có sử dụng AI</span></label>
          <label class="chk"><input type="checkbox" id="afEAd" ${st.ad_label ? 'checked' : ''}><span>Quảng cáo</span></label>
          <label class="chk"><input type="checkbox" id="afEPrice" ${st.show_price ? 'checked' : ''}><span>Hiện giá</span></label>
          <label class="chk" title="Phụ đề = câu nói chạy ở dưới video"><input type="checkbox" id="afESubs" ${st.subtitles ? 'checked' : ''}><span>Phụ đề</span></label>
        </div>
        <div class="sv-row">
          <label class="field inline"><span>Nhân vật</span><select class="input xs select" id="afEHost" ${lock}>${svOpts(o.hosts || [], st.host)}</select></label>
          <label class="field inline"><span>Giới tính</span><select class="input xs select" id="afEGender" ${lock}>${svOpts(o.genders || [], st.host_gender)}</select></label>
          <label class="field inline"><span>Tuổi</span><select class="input xs select" id="afEAge" ${lock}>${svOpts(o.ages || [], st.host_age)}</select></label>
        </div>
        <div class="sv-row">
          <label class="field inline" title="Đổi sau khi đã có clip thì chỉ áp dụng clip tạo sau"><span>Giọng vùng</span><select class="input xs select" id="afEAccent">${svOpts(o.accents || [], st.accent || 'north')}</select></label>
          <label class="field inline"><span>Ngôn ngữ</span><select class="input xs select" id="afELang" ${lock}>${svOpts(o.langs || [], st.lang)}</select></label>
        </div>
        <label class="field"><span>Ghi chú cho kịch bản <em>(tối đa 4.000 ký tự)</em></span><textarea class="input sm" id="afENotes" rows="2" maxlength="4000" ${lock}>${esc(st.notes || '')}</textarea></label>
      </div>
      <div class="cfg-col-stack">
        <div class="sv-chars">${afHostHtml(d)}</div>
        ${st.host !== 'silent' ? '<div class="fm-dub" id="afDub"></div>' : ''}
        <div class="sv-row">
          <label class="field inline"><span>Tỷ lệ</span>
            <div class="seg seg-sm" id="afERatio">${['9:16', '16:9', '1:1'].map((r) => `<button type="button" data-r="${r}" class="${st.ratio === r ? 'on' : ''}">${r}</button>`).join('')}</div></label>
          <label class="field inline" title="Đổi sau khi đã có ảnh cảnh thì bấm Tạo lại ảnh các cảnh cần đổi"><span>Tư thế</span><select class="input xs select" id="afEPose">${svOpts(o.poses || [], st.pose || 'auto')}</select></label>
        </div>
        <label class="field"><span>Phong cách hình ảnh</span><select class="input sm select" id="afEStyle">${(o.styles || []).map((s) => `<option value="${esc(s.id)}" ${s.id === st.style ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')}<option value="custom" ${st.style === 'custom' ? 'selected' : ''}>Tự viết phong cách…</option>${typeof stLearnedOptions === 'function' ? stLearnedOptions(st.style) : ''}</select></label>
        <label class="field"><span>${st.style === 'custom' ? uiText('Mô tả phong cách (tiếng Anh)') : uiText('Thêm yêu cầu hình ảnh (tuỳ chọn)')}</span><input class="input sm" id="afEStyleText" value="${esc(st.style_text || '')}"></label>
        <div class="field"><span>Ảnh bối cảnh <em>(tuỳ chọn)</em></span><div class="af-model-row">${d.bg_ref_url ? `<div class="af-ph af-model-ph"><img src="${esc(d.bg_ref_url)}" alt="" data-zoom="${esc(d.bg_ref_url)}"><button class="btn ghost xs" data-afebg-del title="${esc(uiText('Bỏ ảnh — Muse tự chọn bối cảnh'))}" ${d.busy ? 'disabled' : ''}>${ic('x')}</button></div>` : ''}<label class="af-ph add">${ic('upload')}<small>${d.bg_ref_url ? uiText('Đổi ảnh') : uiText('Tải ảnh lên')}</small><input type="file" id="afEBgFile" accept="${IMAGE_FILE_ACCEPT}" hidden ${d.busy ? 'disabled' : ''}></label></div></div>
        ${st.host === 'presenter' || AF_MODEL_STYLES.includes(st.aff_style) ? uiTemplate`<label class="chk" title="So mặt người dẫn trong từng ảnh cảnh và clip với ảnh người dẫn (bộ nhận dạng khuôn mặt chạy trên máy, tải ~37 MB 1 lần). Lệch mặt → vẽ lại / quay lại tối đa 3 lần, giữ bản giống nhất."><input type="checkbox" id="afEFace" ${st.face_check !== false ? 'checked' : ''}><span>Tự kiểm mặt người dẫn (lệch thì vẽ lại)</span></label>` : ''}
        <label class="field"><span>Câu kêu gọi ở khung kết</span><input class="input sm" id="afECta" value="${esc(st.cta || '')}" placeholder="Link sản phẩm ở giỏ hàng"></label>
        <label class="field"><span>Link affiliate (ghi vào caption)</span><input class="input sm" id="afEAffLink" value="${esc(st.aff_link || '')}" placeholder="https://s.shopee.vn/…"></label>
      </div>
    </div>`;
  const tabLabels = uiTemplate`
    ${AF_MONTAGE.includes(st.aff_style) ? uiTemplate`<label class="field" title="1 dòng chữ kiểu TikTok nằm suốt video (có emoji) — để trống thì dùng chữ Muse viết"><span>Chữ POV (suốt video)</span><input class="input sm" id="afEHookText" value="${esc(st.hook_text || '')}" placeholder="${esc(d.hook_text || uiText('Muse viết khi lên kịch bản'))}" maxlength="120"></label>`
      : uiTemplate`<label class="field" title="Chữ rất to ở cảnh mở đầu — để trống thì dùng chữ Muse viết"><span>Chữ hook (cảnh 1)</span><input class="input sm" id="afEHookText" value="${esc(st.hook_text || '')}" placeholder="${esc(d.hook_text || uiText('Muse viết khi lên kịch bản'))}" maxlength="70"></label>`}
    <div class="af-toggle-chips">
      <label class="chk"><input type="checkbox" id="afEEnd" ${st.end_card ? 'checked' : ''}><span>Khung kết</span></label>
      <label class="chk" title="Chữ to ở cảnh mở đầu (hook), chữ tiêu đề từng cảnh, chữ POV — tắt để video không có chữ nào trên hình"><input type="checkbox" id="afEText" ${st.screen_text !== false ? 'checked' : ''}><span>Chữ trên hình</span></label>
    </div>
    <label class="chk af-notext" title="Video không có chữ nào: không chữ tiêu đề / hook, không phụ đề, không nhãn nhỏ góc trên, khung kết chỉ có ảnh sản phẩm. Caption .txt để đăng bài vẫn có. Đổi xong bấm Dựng lại video."><input type="checkbox" id="afENoText" ${st.no_text ? 'checked' : ''}><span><b>Không dùng chữ trên video</b></span></label>
    <div class="sv-row">
      <label class="field inline"><span>Cỡ chữ phụ đề</span><input type="range" id="afESubScale" min="0.6" max="1.8" step="0.1" value="${st.sub_scale}"></label>
    </div>
    <div class="sv-row sv-logo">
      ${d.logo_url ? `<img src="${esc(d.logo_url)}" alt="">` : ''}
      <label class="btn ghost xs" for="afLogoFile">${ic('image')}${d.logo_url ? uiText('Đổi logo') : uiText('Logo kênh (tuỳ chọn)')}</label>
      <input type="file" id="afLogoFile" accept="${IMAGE_FILE_ACCEPT}" hidden>
      ${d.logo_url ? uiTemplate`<button class="btn ghost xs" id="afLogoDel">${ic('trash')}Bỏ logo</button>` : ''}
    </div>`;
  const tabPace = uiTemplate`
    <div class="cfg-grid-2">
      <div class="cfg-col-stack">
        <div class="sv-row sv-audio fm-vol">
          <span class="sv-audio-lbl">${ic('mic')}Tiếng nói</span>
          <span class="sv-vol"><input type="range" id="afEClipVol" min="0" max="2" step="0.05" value="${st.clip_volume}"><small class="mono">${Math.round(st.clip_volume * 100)}%</small></span>
        </div>
        ${motionHtml('afE', st, uiText('Khung kết / cảnh thiếu clip'), (d.photos || [])[0]?.url)}
        <div class="sv-row">
          <label class="field inline"><span>FPS</span><select class="input xs select" id="afEFps">${[24, 25, 30].map((f) => `<option value="${f}" ${(+st.fps || 24) === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
          ${(st.pace || 'fast') === 'fast' ? uiTemplate`<label class="field inline" title="Tăng tốc lời nói khi dựng (giữ cao độ, khẩu hình vẫn khớp) — video ngắn thường 1,1×"><span>Tốc độ nói</span><select class="input xs select" id="afESpeed">${[[1, uiText('1×')], [1.1, uiText('1,1× (khuyên dùng)')], [1.2, uiText('1,2×')]].map(([v, l]) => `<option value="${v}" ${Math.abs((+st.speed || 1.1) - v) < 0.01 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
        </div>
        <label class="field"><span>Nhịp dựng</span><select class="input sm select" id="afEPace">${optList(AF_PACE, st.pace || 'fast')}</select></label>
        <div class="fm-music">${afMusicHtml(d)}</div>
      </div>
      <div class="sv-speed">
        <div class="sv-speed-head">${ic('zap')}<b>Tốc độ</b></div>
        ${capLiveHtml(cap)}
        <div class="sv-speed-now"><b>${cap.slots}</b><span>ảnh cùng lúc</span></div>
        ${capOffHtml(cap.img_off, uiText('ảnh'))}
        <div class="sv-speed-now"><b>${cap.vid_slots || 0}</b><span>clip cùng lúc<small>đổi luồng ở tab Tài khoản hoặc tab Làm phim</small></span></div>
        ${capOffHtml(cap.vid_off, 'clip')}
        <label class="field inline"><span>Luồng dựng</span><select class="input xs select" id="afERender"><option value="0" ${!st.render_threads ? 'selected' : ''}>Tự động (${cap.cpu_render})</option>${[1, 2, 3, 4].map((n) => `<option value="${n}" ${+st.render_threads === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
    </div>`;
  return cfgTabsHtml('af', [
    { id: 'script', label: uiText('Kịch bản & Người dẫn'), icon: 'sparkles', html: tabScript },
    { id: 'labels', label: uiText('Nhãn AI & Phụ đề'), icon: 'captions', html: tabLabels },
    { id: 'pace', label: uiText('Nhịp dựng & Tốc độ'), icon: 'zap', html: tabPace },
  ]);
}

/* ---------------- cảnh */
const afImgBad = (s) => !s.image_url && !!(s.error || ['error', 'stopped'].includes(s.task_status));
const afClipBad = (s) => !!s.image_url && (!!s.stale || (!s.clip_url && !!(s.clip_error || ['error', 'stopped'].includes(s.clip_status))));
const afFaceBad = (s) => !!s.image_url && !!(s.fqa && s.fqa.issue);      // 1.9.9: ảnh cảnh lệch mặt người dẫn

function afVisibleShots() {
  const list = AF.data?.shot_list || [];
  if (AF.filter === 'missing') return list.filter((s) => !s.image_url);
  if (AF.filter === 'noclip') return list.filter((s) => !s.clip_url || s.stale);
  if (AF.filter === 'check') return list.filter((s) => (s.check || []).length);
  if (AF.filter === 'error') return list.filter((s) => afImgBad(s) || afClipBad(s) || afFaceBad(s));
  return list;
}

function renderAfPickBar() {
  const box = $('#afPickBar'); if (!box || !AF.data) return;
  const ids = new Set((AF.data.shot_list || []).map((s) => s.id));
  [...AF.picked].forEach((id) => { if (!ids.has(id)) AF.picked.delete(id); });
  const n = AF.picked.size;
  const bad = (AF.data.shot_list || []).filter(afImgBad).length;
  const cbad = (AF.data.shot_list || []).filter(afClipBad).length;
  const fbad = (AF.data.shot_list || []).filter(afFaceBad).length;
  const off = AF.data.busy ? 'disabled' : '';
  box.innerHTML = uiTemplate`
    <button class="btn ghost xs" data-afpick-bad="img" ${bad ? '' : 'disabled'}>${ic('check')}Chọn ảnh lỗi (${bad})</button>
    <button class="btn ghost xs" data-afpick-bad="clip" ${cbad ? '' : 'disabled'}>${ic('check')}Chọn clip cần làm lại (${cbad})</button>
    ${fbad ? uiTemplate`<button class="btn ghost xs" data-afpick-bad="face" title="Ảnh cảnh có mặt người dẫn khác ảnh người dẫn (tool đã tự vẽ lại 3 lần mà chưa đạt)">${ic('user')}Chọn cảnh lệch mặt (${fbad})</button>` : ''}
    ${n ? uiTemplate`<span class="sv-pick-n">Đã chọn ${n}</span>
      <button class="btn ghost xs" data-afpick-none>${ic('x')}Bỏ chọn</button>
      <button class="btn xs" data-afpick-run="images" ${off}>${ic('refresh')}Tạo lại ảnh</button>
      <button class="btn primary-alt xs" data-afpick-run="fix" ${off}>${ic('wand')}AI sửa + tạo lại ảnh</button>
      <button class="btn xs" data-afpick-run="clips" ${off}>${ic('video')}Tạo lại clip</button>` : ''}`;
}

function renderAffShots() {
  const box = $('#afShots'); if (!box || !AF.data) return;
  renderAfPickBar();
  const all = afVisibleShots(); const items = all.slice(0, AF.limit);
  const beats = Object.fromEntries((AF.data.beats || []).map((b) => [b.id, b]));
  const names = AF.opts.beats || {};
  let last = null;
  box.innerHTML = items.map((s) => {
    const b = beats[s.beat];
    const tourStop = b && b.function === 'stop';         // 1.13.19 tour: nhóm cảnh = 1 chặng
    const head = b && s.beat !== last ? (tourStop ? uiTemplate`<div class="fm-beat"><b>Chặng ${b.stop}: ${esc(b.name || '')}</b><small>cảnh ${b.a}${b.b !== b.a ? `–${b.b}` : ''}</small></div>`
      : uiTemplate`<div class="fm-beat"><b>${esc(uiText(names[b.function] || b.function))}</b><small>cảnh ${b.a}${b.b !== b.a ? `–${b.b}` : ''}</small></div>`) : '';
    last = s.beat;
    return head + afShotHtml(s, b ? (tourStop ? '' : (names[b.function] || b.function)) : '');
  }).join('') || `<p class="hint" style="padding:12px">${(AF.data.shot_list || []).length ? uiText('Không có cảnh nào trong bộ lọc này.') : uiText('Chưa có kịch bản — bấm <b>Làm video tự động</b> hoặc <b>Kịch bản</b>.')}</p>`;
  $('#afMore').hidden = all.length <= AF.limit;
}

function afShotHtml(s, beatName) {
  const d = AF.data; const st = d.settings || {};
  if (beatName === undefined) {
    const b = (d.beats || []).find((x) => x.id === s.beat);
    beatName = b ? ((AF.opts.beats || {})[b.function] || b.function) : '';
  }
  const ratio = (st.ratio || '9:16').replace(':', ' / ');
  const off = d.busy;
  const hasHost = (d.characters || []).some((c) => c.id === 'host');
  const busy = ['queued', 'running'].includes(s.task_status);
  const cbusy = ['queued', 'running'].includes(s.clip_status);
  const bad = afImgBad(s); const cbad = !s.stale && afClipBad(s);
  const line = (s.lines || [])[0];
  const tag = !s.image_url ? '' : s.clip_url ? `<button class="sv-clip-tag ok" data-clip="${esc(s.clip_url)}">${ic('play')}clip${s.stale ? uiText(' · lời cũ') : ''}</button>`
    : cbusy ? `<span class="sv-clip-tag">${s.clip_status === 'running' ? `clip ${Math.round(s.clip_progress || 0)}%` : uiText('chờ clip')}</span>`
    : cbad ? uiText('<span class="sv-clip-tag bad">clip lỗi</span>') : '';
  return uiTemplate`<div class="sv-shot af-shot ${bad || cbad ? 'bad' : ''} ${AF.picked.has(s.id) ? 'picked' : ''}" data-sid="${s.id}">
    <div class="sv-thumb" style="aspect-ratio:${ratio}">${s.image_url ? `<img src="${esc(s.image_url)}" loading="lazy" alt="" data-zoom="${esc(s.image_url)}">`
      : `<span>${busy ? (s.task_status === 'running' ? uiTemplate`Đang tạo ${Math.round(s.task_progress || 0)}%` : uiText('Chờ tạo')) : bad ? uiText('Lỗi') : uiText('Chưa có ảnh')}</span>`}${tag}${shotTimeTag(s)}</div>
    <div class="sv-shot-body">
      <div class="sv-shot-top"><label class="sv-pick"><input type="checkbox" data-afpick ${AF.picked.has(s.id) ? 'checked' : ''}></label><b>#${s.id}</b>
        ${beatName ? uiTemplate`<span class="chip xs af-beat-chip" title="Phần của video">${esc(uiText(beatName))}</span>` : ''}
        ${s.stage ? uiTemplate`<span class="chip xs af-move-chip" title="Tua nhanh: clip chặng này bắt đầu từ khung cuối của chặng trước — tạo lại 1 chặng thì các chặng sau tạo lại theo">Chặng ${s.stage}/${s.stages || '?'}${s.chain ? uiText(' · nối khung cuối') : ''}</span>` : ''}
        ${s.move && s.stop ? uiTemplate`<span class="chip xs af-move-chip" title="Tour du lịch: chặng / loại cảnh — câu HDV của chặng đọc liền qua các cảnh của chặng">Chặng ${s.stop} · ${esc(AF_MOVES[s.move] || s.move)}${s.place_photo ? uiText(' · ảnh thật') : ''}</span>`
          : s.move ? uiTemplate`<span class="chip xs af-move-chip" title="Thời trang · thay đồ: loại cảnh / bộ đồ">${esc(AF_MOVES[s.move] || s.move)}${s.look ? uiTemplate` · bộ ${s.look}` : ''}</span>` : ''}
        ${hasHost ? uiTemplate`<select class="input xs select af-kind" title="Người dẫn xuất hiện nói, hay cảnh sản phẩm (giọng ngoài khung)">${Object.entries({ presenter: uiText('Người dẫn'), product: uiText('Sản phẩm') }).map(([k, l]) => `<option value="${k}" ${s.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span class="chip xs">${s.kind === 'presenter' ? uiText('Người dẫn') : uiText('Sản phẩm')}</span>`}
        <label class="chk af-has" title="Cảnh có sản phẩm → đính kèm ảnh thật sản phẩm khi tạo ảnh"><input type="checkbox" class="af-prodchk" ${s.product !== false ? 'checked' : ''}><span>có SP</span></label>
        ${(d.camera_moves || []).length ? uiTemplate`<select class="input xs select af-cam" title="Chuyển động máy quay của clip (đã thử thật trên Muse: vòng quanh sản phẩm giữ nhãn rõ) — đổi rồi Tạo lại clip">${(d.camera_moves || []).map((m) => { const cur = s.camera || (s.kind === 'presenter' ? 'static' : ([1, 2].includes(s.id % 4) ? 'orbit' : 'push')); return `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>🎥 ${esc(uiText(m.label))}</option>`; }).join('')}</select>` : ''}
        ${(s.check || []).map((w) => uiTemplate`<span class="chip xs warn" title="Kiểm tra lại câu này trước khi đăng">${ic('alert')}${esc(w)}</span>`).join('')}
        ${s.stale ? uiText('<span class="chip xs warn">lời đã sửa</span>') : ''}
        ${s.fixed ? uiText('<span class="chip xs fix">AI đã sửa</span>') : ''}
        ${afFaceChip(s)}
        ${fmQaChip(s)}
        <div class="grow"></div>
        <button class="btn ghost xs" data-afregen ${busy || off ? 'disabled' : ''}>${ic('refresh')}Ảnh</button>
        <button class="btn ghost xs" data-affix ${busy || off || !s.scene ? 'disabled' : ''} title="Muse viết lại mô tả cho hợp chính sách rồi tạo lại ảnh">${ic('wand')}AI sửa</button>
        <button class="btn ghost xs" data-afclip ${!s.image_url || cbusy || off ? 'disabled' : ''}>${ic('video')}${s.clip_url ? uiText('Tạo lại clip') : uiText('Tạo clip')}</button>
      </div>
      ${st.host !== 'silent' ? uiTemplate`<div class="af-line"><span>${ic('mic')}</span><input class="input xs af-txt" data-spk="${esc(line?.speaker || (hasHost ? 'host' : 'narrator'))}" value="${esc(line?.text || '')}" placeholder="Câu nói của cảnh…" title="${esc(line?.emotion ? uiText('Cách nói: ') + line.emotion : '')}"></div>` : ''}
      <div class="af-line"><span title="Chữ lớn trên hình">${ic('captions')}</span><input class="input xs af-cap-in" value="${esc(s.caption || '')}" placeholder="Chữ trên hình (tối đa ~6 chữ)"></div>
      <textarea class="input xs sv-scene" rows="2" placeholder="Khung hình mở đầu (tiếng Anh)">${esc(s.scene || '')}</textarea>
      <textarea class="input xs sv-motion" rows="1" placeholder="Chuyển động trong clip (tiếng Anh)">${esc(s.motion || '')}</textarea>
      ${bad && s.error ? `<small class="sv-err">${esc(s.error)}</small>` : ''}
      ${cbad && s.clip_error ? `<small class="sv-err">Clip: ${esc(s.clip_error)}</small>` : ''}
    </div>
  </div>`;
}

// 1.9.9 — kiểm mặt người dẫn trong ảnh cảnh
function afFaceChip(s) {
  const f = s.fqa; if (!f || !s.image_url) return '';
  const take = s.face_takes > 1 ? uiTemplate` (lần vẽ ${s.face_takes})` : '';
  const sim = f.sim != null ? f.sim.toFixed(2) : '';
  const tip = f.sim != null ? uiTemplate`Độ giống mặt người dẫn trong ảnh cảnh so với ảnh người dẫn: ${sim} (cùng người thường ≥ 0,7; người khác do Muse vẽ thường < 0,5)${(f.turn || 0) > 0.35 ? uiText(' · mặt quay nghiêng nên so kém chính xác') : ''}${take}`
    : uiTemplate`Không thấy mặt người dẫn trong ảnh cảnh${take}`;
  if (!f.issue) return uiTemplate`<span class="chip xs ok" title="${esc(tip)}">${ic('user')}đúng mặt ${sim}</span>`;
  return uiTemplate`<span class="chip xs bad" title="${esc(tip)} — bấm Ảnh để vẽ lại">${ic('user')}${f.issue === 'no_face' ? uiText('không thấy mặt') : uiTemplate`mặt khác ${sim}`}${take}</span>`;
}

// Giọng đọc cố định Muse cho Video Aff: 1 giọng cố định cho cả video (người dẫn + giọng đọc ngoài khung)
function afDubHtml(d) {
  const st = d.settings || {};
  const vt = S.vt || null;
  const ok = !!(vt && (vt.has_key || vt.ready));
  const lead = (d.characters || []).some((c) => c.id === 'host') ? 'host' : 'narrator';
  const c = (d.dub_cast || {})[lead] || {};
  const lines = (d.shot_list || []).filter((x) => (x.lines || []).length === 1);
  const done = lines.filter((x) => x.dub_url).length;
  const head = uiTemplate`<h3 class="card-title">${ic('mic')}Giọng đọc cố định Muse <small>1 giọng cố định cả video</small></h3>
    <label class="chk" title="Gắn ID giọng Muse vào prompt video và đọc lại mọi câu bằng 1 giọng Muse cố định (miễn phí). Tắt = dùng giọng mặc định trong clip Muse."><input type="checkbox" id="afEDub" ${st.dub ? 'checked' : ''}><span>Dùng giọng cố định từ kho giọng Muse</span></label>`;
  if (!st.dub) return uiTemplate`${head}<small class="hint">Đang dùng giọng mặc định trong clip Muse — tool so giọng mọi câu, câu lệch giọng tự tạo lại.</small>`;
  if (!vt || vt.pending) return uiTemplate`${head}<small class="hint">Đang kiểm tra kho giọng Muse…</small>`;
  if (!ok) return head + vtKeyHtml();
  if (!lines.length) return uiTemplate`${head}${vtKeyHtml()}<small class="hint">Có câu để lồng tiếng sau bước Kịch bản.</small>`;
  const name = c.voice ? (c.name || c.voice) : '';
  const meta = [c.accent, c.tone].filter(Boolean).join(' · ');
  return uiTemplate`${head}${vtKeyHtml()}
    <div class="fm-cast"><div class="fm-cast-row" data-afcast="${lead}">
      <div class="fm-cast-voice">${c.voice ? uiTemplate`<button class="vt-play" data-vtsample="${esc(c.voice)}" title="Nghe thử giọng Muse này (miễn phí)">${ic('play')}</button>
        <span class="fm-cast-vname"><b>${esc(name)}</b><small>${esc(meta || (c.manual ? uiText('chọn tay') : uiText('tự chọn theo người dẫn')))}</small></span>` : uiText('<span class="hint">chưa chọn giọng — bấm Chọn giọng tự động hoặc Đổi giọng</span>')}</div>
      <div class="fm-cast-act"><button class="btn ghost xs" data-afvtpick ${ok ? '' : 'disabled'}>${ic('sliders')}Đổi giọng</button>
        <label class="fm-cast-speed" title="Tốc độ đọc (0.80–1.25)">${ic('clock')}<input class="input xs num af-dubspeed" type="number" min="0.8" max="1.25" step="0.01" value="${(+c.speed || 1).toFixed(2)}"></label>
        <button class="btn ghost xs" data-afdubtest ${c.voice ? '' : 'disabled'} title="Đọc thử câu đầu tiên bằng giọng Muse này (miễn phí)">${ic('mic')}Nghe câu</button></div></div></div>
    <div class="sv-row"><button class="btn ghost xs" data-afdubcast title="Chọn giọng Muse phù hợp với người dẫn">${ic('users')}Chọn giọng tự động</button>
      <button class="btn xs" data-afrun="dub" ${d.busy || !c.voice ? 'disabled' : ''} title="Đọc các câu chưa có / đã sửa lời / đổi giọng bằng kho giọng Muse">${ic('mic')}Lồng tiếng ${done}/${lines.length}</button></div>`;
}
function renderAffDub() {
  const box = $('#afDub'); if (!box || !AF.data) return;
  box.innerHTML = afDubHtml(AF.data);
  if (!S.vt && AF.data.settings?.dub) { S.vt = { has_key: false, pending: true }; api('GET', '/api/voicetube?check=1').then((r) => { S.vt = r; renderAffDub(); }).catch(() => { S.vt = { has_key: false }; renderAffDub(); }); }
}

async function afSave(patch) {
  try { AF.data = await api('POST', `/api/aff/${AF.cur}/settings`, patch); renderAffMain(); } catch (e) { toast(e.message, 'error', 5000); renderAffMain(); }
}

async function afProduct(patch, msg) {
  try { AF.data = await api('POST', `/api/aff/${AF.cur}/product`, patch); renderAffMain(); if (msg) toast(msg, 'success', 1800); } catch (e) { toast(e.message, 'error', 5000); }
}

async function afShot(sbox, patch, msg) {
  const sid = +sbox.dataset.sid;
  try {
    AF.data = await api('POST', `/api/aff/${AF.cur}/shot`, { id: sid, ...patch });
    const s = (AF.data.shot_list || []).find((x) => x.id === sid);
    if (s && sbox.isConnected) sbox.outerHTML = afShotHtml(s);
    renderAffHead(); renderAfPickBar();
    if (msg) toast(typeof msg === 'function' ? msg(s) : msg, 'success', 1800);
  } catch (err) { toast(err.message, 'error', 5000); }
}

function afPlay(url, title) {
  const d = AF.data; if (!url && !d?.video_url) return;
  const vertical = (d.settings?.ratio || '9:16') === '9:16';
  openModal({ title: title || d.name, icon: 'film', wide: !vertical, body: `<video src="${esc(url || d.video_url)}" controls autoplay style="width:100%;max-height:78vh;border-radius:10px;background:#000"></video>`,
    foot: url ? [{ label: uiText('Đóng'), cls: 'ghost' }] : [{ label: uiText('Mở thư mục'), cls: 'ghost', icon: 'folder-open', onClick: () => openPath(d.video_path, true) }, { label: uiText('Đóng'), cls: 'ghost' }] });
}

async function afRun(action, only) {
  const labels = { all: uiText('làm video tự động'), continue: uiText('chạy tiếp'), product: uiText('đọc sản phẩm'), script: uiText('viết kịch bản'), music: uiText('tạo nhạc nền'),
    refs: uiText('tạo ảnh người dẫn'), images: uiText('tạo ảnh cảnh'), clips: uiText('tạo clip'), render: uiText('dựng video'), fix: uiText('AI sửa + tạo lại ảnh'), dub: uiText('lồng tiếng VoiceTube') };
  try {
    await api('POST', `/api/aff/${AF.cur}/run`, only ? { action, only } : { action });
    toast(uiTemplate`Đang ${labels[action] || action}${only ? uiTemplate` cho ${only.length} cảnh` : ''}`, 'success', 2000);
    loadAffDetail();
  } catch (err) { toast(err.message, 'error', 5000); }
}

async function afBookmarklet() {
  if (AF.bm) return AF.bm;
  const src = await (await fetch('/static/shopee_grab.js', { cache: 'no-store' })).text();
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
  AF.bm = 'javascript:' + encodeURIComponent(code);
  return AF.bm;
}

async function afGrabHelp() {
  let bm = '';
  try { bm = await afBookmarklet(); } catch (e) { toast(e.message, 'error'); return; }
  const body = uiTemplate`<div class="af-grab">
    <p>Shopee chặn trình duyệt do phần mềm điều khiển (kể cả đã đăng nhập), nên tool lấy dữ liệu sản phẩm qua <b>Chrome bạn đang dùng hằng ngày</b> bằng một nút dấu trang. Nút chỉ đọc lại dữ liệu mà trang sản phẩm đã hiện ra cho bạn, chép vào clipboard — không gửi đi đâu khác.</p>
    <ol class="mk-steps">
      <li>Trong Chrome bấm <b>Ctrl+Shift+B</b> để hiện thanh dấu trang.</li>
      <li><b>Kéo</b> nút cam dưới đây thả lên thanh dấu trang:<div class="af-bm-row"><a class="af-bm" href="${esc(bm)}" draggable="true" title="Kéo lên thanh dấu trang Chrome">${ic('bag')}Lấy SP → Gen-Mstudio</a></div>
        Không kéo được? Bấm <b>Copy mã nút</b>, rồi trong Chrome: chuột phải thanh dấu trang → <i>Thêm trang…</i> → Tên: <i>Lấy SP</i>, URL: dán mã vừa copy → Lưu.</li>
      <li>Mỗi lần làm video: mở trang sản phẩm Shopee trong Chrome (đã đăng nhập) → bấm <b>Lấy SP → Gen-Mstudio</b> → quay lại tool, dán (Ctrl+V) vào ô link (video mới) hoặc ô dán ở khung Sản phẩm.</li>
    </ol></div>`;
  openModal({ title: uiText('Nút Lấy SP → Gen-Mstudio'), icon: 'bag', body,
    foot: [{ label: uiText('Copy mã nút'), cls: 'primary-alt', icon: 'copy', onClick: async () => { await navigator.clipboard.writeText(bm).catch(() => {}); toast(uiText('Đã copy mã nút — dán vào ô URL khi thêm dấu trang'), 'success', 3000); return false; } },
      { label: uiText('Đóng'), cls: 'ghost' }],
    onOpen: (bg) => { const a = bg.querySelector('.af-bm'); if (a) a.addEventListener('click', (e) => { e.preventDefault(); toast(uiText('Kéo nút này lên thanh dấu trang Chrome (không bấm ở đây)'), 'info', 3000); }); } });
}

async function afPaste(text) {
  if (!text.includes('musestudio-shopee')) { toast(uiText('Chưa phải dữ liệu từ nút Lấy SP — mở trang sản phẩm Shopee trong Chrome, bấm nút rồi dán lại'), 'error', 6000); return; }
  try {
    AF.data = await api('POST', `/api/aff/${AF.cur}/paste`, { text });
    renderAffMain();
    toast(AF.data.busy ? uiText('Đã nhận dữ liệu sản phẩm — tool đang làm tiếp') : uiText('Đã nhận dữ liệu sản phẩm'), 'success', 3000);
  } catch (e) { toast(e.message, 'error', 6000); }
}

async function afAddPhotos(files, toProject) {
  const list = [...files].slice(0, 8);
  const ids = [];
  for (const f of list) {
    try { const r = await api('POST', '/api/refs?name=' + encodeURIComponent(f.name), undefined, f); ids.push(r); } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); }
  }
  if (toProject) { if (ids.length) await afProduct({ add_photos: ids.map((x) => x.file) }, uiTemplate`Đã thêm ${ids.length} ảnh sản phẩm`); return; }
  AF.photos = [...AF.photos, ...ids.map((r) => ({ file: r.file, url: r.url }))].slice(0, 8);
  afRenderPhotos();
}

/* ---------------- 1.9.3 hàng chờ làm hàng loạt (Làm phim + Video Aff) */
const Q = { film: null, aff: null, modal: null, timer: {} };
const Q_PHASE = { waiting: [uiText('Chờ'), ''], running: [uiText('Đang chạy'), 'run'], need_input: [uiText('Cần dán dữ liệu SP'), 'warn'],
  done: [uiText('Xong'), 'ok'], error: [uiText('Lỗi'), 'bad'], stopped: [uiText('Đã dừng giữa chừng'), 'warn'] };
const qNoun = (k) => (k === 'film' ? uiText('phim') : 'video');

async function loadQueue(kind) {
  try { Q[kind] = await api('GET', `/api/queue/${kind}`); } catch (e) { return; }
  if (kind === 'film') renderFilmList(); else renderAffList();
  if (Q.modal && Q.modal.kind === kind && Q.modal.el.isConnected) renderQueueModal();
}
function queueSoon(kind, ms = 700) { clearTimeout(Q.timer[kind]); Q.timer[kind] = setTimeout(() => loadQueue(kind), ms); }

function queueCardHtml(kind) {
  const v = Q[kind]; const c = v?.counts || {};
  const bits = [c.running ? uiTemplate`${c.running} đang chạy` : '', c.waiting ? uiTemplate`${c.waiting} chờ` : '', c.need_input ? uiTemplate`${c.need_input} cần dán SP` : '',
    c.done ? uiTemplate`${c.done} xong` : '', (c.error || 0) + (c.stopped || 0) ? uiTemplate`${(c.error || 0) + (c.stopped || 0)} lỗi/dừng` : ''].filter(Boolean);
  return uiTemplate`<button class="sv-item q-card ${c.running ? 'live' : ''}" data-queue="${kind}" title="Thêm nhiều ${qNoun(kind)} một lần — tool tự làm lần lượt">
    ${ic('list-ordered')}<b>Hàng chờ${v?.paused ? uiText(' · tạm dừng') : ''}</b>
    <small>${bits.length ? bits.join(' · ') : uiTemplate`Làm hàng loạt: tool tự chạy từng ${qNoun(kind)}`}</small></button>`;
}

async function queueAct(kind, action, extra = {}) {
  try { Q[kind] = await api('POST', `/api/queue/${kind}`, { action, ...extra }); } catch (e) { toast(e.message, 'error', 5000); return; }
  if (kind === 'film') renderFilmList(); else renderAffList();
  if (Q.modal && Q.modal.el.isConnected) renderQueueModal();
}

function renderQueueModal() {
  const m = Q.modal; if (!m || !m.el.isConnected) return;
  const kind = m.kind; const v = Q[kind] || { items: [], counts: {}, parallel: 1, paused: false };
  const body = $('.modal-body', m.el);
  const rows = v.items.map((e) => {
    const [label, cls] = Q_PHASE[e.phase] || [e.phase, ''];
    const chip = e.phase === 'waiting' ? uiTemplate`Chờ #${e.order}` : e.phase === 'running' ? `${label} ${Math.round(e.progress || 0)}%` : label;
    return uiTemplate`<div class="q-row ph-${esc(e.phase)}" data-qid="${e.id}" data-sid="${e.sid}">
      <span class="chip xs ${cls}">${esc(chip)}</span>
      <div class="q-name"><b>${esc(e.name)}</b><small>${esc(uiMessage(e.message))}</small></div>
      <div class="q-acts">
        ${e.phase === 'waiting' ? uiTemplate`<button class="icon-btn" data-qa="up" title="Lên trên">${ic('chevron-up')}</button><button class="icon-btn" data-qa="down" title="Xuống dưới">${ic('chevron-down')}</button>` : ''}
        <button class="icon-btn" data-qa="open" title="Mở ${qNoun(kind)} này">${ic('external')}</button>
        <button class="icon-btn" data-qa="remove" title="Bỏ khỏi hàng chờ (không xoá ${qNoun(kind)}, không dừng nếu đang chạy)">${ic('x')}</button>
      </div></div>`;
  }).join('');
  body.innerHTML = uiTemplate`<div class="q-bar">
      <label class="field inline"><span>Chạy cùng lúc</span><select class="input xs select" id="qPar">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${v.parallel === n ? 'selected' : ''}>${n} ${qNoun(kind)}</option>`).join('')}</select></label>
      <button class="btn ${v.paused ? 'primary-alt' : 'ghost'} sm" data-qa="${v.paused ? 'resume' : 'pause'}">${ic(v.paused ? 'play' : 'square')}${v.paused ? uiText('Chạy tiếp hàng chờ') : uiText('Tạm dừng hàng chờ')}</button>
      <button class="btn ghost sm" data-qa="clear" ${(v.counts.done || 0) + (v.counts.error || 0) + (v.counts.stopped || 0) ? '' : 'disabled'}>${ic('trash')}Bỏ mục đã xong / lỗi</button>
      <div class="grow"></div>
      <button class="btn primary-alt sm" data-qa="bulk">${ic('list-plus')}Thêm nhiều ${qNoun(kind)}…</button>
    </div>
    ${kind === 'aff' ? uiTemplate`<label class="field q-paste" title="Mỗi lần bấm nút dấu trang “Lấy SP → Gen-Mstudio” trên 1 trang sản phẩm rồi dán vào đây (Ctrl+V): video đang chờ đúng sản phẩm đó tự làm tiếp; sản phẩm mới thì tạo video mới vào hàng chờ"><span>Dán dữ liệu sản phẩm (nút Lấy SP) — dán nhiều lần được</span><textarea class="input sm" id="qPaste" rows="2" placeholder="Bấm nút dấu trang trên trang sản phẩm Shopee → Ctrl+V vào đây"></textarea></label>` : ''}
    <p class="hint q-hint">${kind === 'film' ? uiText('Mỗi phim chạy trọn bộ (kịch bản → ảnh → clip → dựng). Ảnh / clip của các phim vẫn chia đều cho mọi tài khoản Muse; chạy nhiều phim cùng lúc chỉ nhanh hơn khi có nhiều tài khoản / luồng.') : uiText('Video từ link cần dữ liệu sản phẩm: tool mở trang sản phẩm trong Chrome của bạn rồi làm video tiếp theo; bạn bấm nút “Lấy SP” trên từng trang và dán vào ô trên — video đó tự làm tiếp.')} Phim/video lỗi không chặn hàng chờ.</p>
    <div class="q-list">${rows || uiTemplate`<p class="hint" style="padding:10px">Hàng chờ trống — bấm <b>Thêm nhiều ${qNoun(kind)}…</b></p>`}</div>`;
}

function openQueue(kind) {
  const r = openModal({ title: uiTemplate`Hàng chờ ${kind === 'film' ? uiText('làm phim') : 'video Aff'}`, icon: 'list-ordered', wide: true, body: '' });
  Q.modal = { kind, el: r.el, close: r.close };
  renderQueueModal();
  loadQueue(kind);
  r.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qa]'); if (!b) return;
    const a = b.dataset.qa; const row = b.closest('[data-qid]');
    if (a === 'bulk') { (kind === 'film' ? fmBulkDialog : afBulkDialog)(); return; }
    if (a === 'open') { r.close(); if (kind === 'film') { FM.cur = +row.dataset.sid; FM.creating = false; store.set('filmCur', FM.cur); renderFilmList(); loadFilmDetail(); } else { AF.cur = +row.dataset.sid; AF.creating = false; store.set('affCur', AF.cur); renderAffList(); loadAffDetail(); } return; }
    if (['up', 'down', 'remove'].includes(a)) { queueAct(kind, a, { id: +row.dataset.qid }); return; }
    if (['pause', 'resume', 'clear'].includes(a)) queueAct(kind, a);
  });
  r.el.addEventListener('change', (e) => { if (e.target.id === 'qPar') queueAct(kind, 'parallel', { parallel: +e.target.value }); });
  r.el.addEventListener('paste', (e) => {
    if (e.target.id !== 'qPaste') return;
    const text = (e.clipboardData || window.clipboardData)?.getData('text') || ''; if (!text.trim()) return;
    e.preventDefault(); afQueuePaste(text, e.target);
  });
}

async function afQueuePaste(text, el) {
  try {
    const r = await api('POST', '/api/aff/paste', { text, settings: { ...(store.get('affDraft', {}) || {}), link: '', host_ref: AF.model?.file || '' } });
    toast(r.matched ? uiText('Đã điền dữ liệu sản phẩm cho video đang chờ — video tự làm tiếp') : uiText('Đã tạo video mới từ sản phẩm này và đưa vào hàng chờ'), 'success', 3500);
    if (el) el.value = '';
    loadQueue('aff'); loadAff();
  } catch (err) { toast(err.message, 'error', 6000); }
}

function fmBulkDialog() {
  openModal({ title: uiText('Thêm nhiều phim vào hàng chờ'), icon: 'list-plus', wide: true,
    body: uiTemplate`<label class="field"><span>Mỗi dòng 1 ý tưởng phim <em>(vài câu: nhân vật, bối cảnh, mâu thuẫn, kết)</em></span>
      <textarea class="input" id="qIdeas" rows="10" placeholder="Tiểu thư bị mẹ kế hãm hại, sống lại đúng đêm trước, vạch trần âm mưu trước mặt cha…&#10;Hai bạn thân cuối cấp, một lá thư chưa gửi, buổi chiều cuối cùng ở trường…"></textarea></label>
      <p class="hint">Dùng cài đặt ở form <b>Phim mới</b> (thể loại, độ dài, giọng vùng, phong cách hình, tỷ lệ, nhạc…). Tool tạo từng phim rồi tự làm lần lượt theo hàng chờ.</p>`,
    foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, { label: uiText('Thêm vào hàng chờ'), cls: 'primary-alt', icon: 'list-plus', onClick: async (bg) => {
      const ideas = $('#qIdeas', bg).value.split('\n').map((x) => x.trim()).filter((x) => x.length >= 10);
      if (!ideas.length) { toast(uiText('Nhập ít nhất 1 ý tưởng (mỗi dòng 1 phim)'), 'error'); return false; }
      const base = $('#fmIdea') ? fmCreateSettings() : (store.get('filmDraft', {}) || {});
      const { idea, own, ...settings } = base;          // 1.13.0: nhân vật của bạn chỉ dùng cho 1 phim tạo ở form
      const r = await api('POST', '/api/film/bulk', { ideas, settings });
      Q.film = r.queue; toast(uiTemplate`Đã thêm ${r.created.length} phim vào hàng chờ`, 'success', 3500);
      await loadFilm(); loadQueue('film');
    } }] });
}

function afBulkDialog() {
  openModal({ title: uiText('Thêm nhiều video Aff vào hàng chờ'), icon: 'list-plus', wide: true,
    body: uiTemplate`<label class="field"><span>Mỗi dòng 1 link sản phẩm Shopee</span>
      <textarea class="input" id="qLinks" rows="10" placeholder="https://vn.shp.ee/…&#10;https://shopee.vn/…-i.123.456"></textarea></label>
      <p class="hint">Dùng cài đặt ở form <b>Video mới</b> (phong cách, độ dài, người dẫn, giọng, hook…). Shopee chặn trình duyệt tự động nên tới lượt video nào tool mở trang sản phẩm đó trong Chrome của bạn — bấm nút <b>Lấy SP</b> trên trang rồi dán vào ô <b>Dán dữ liệu sản phẩm</b> ở khung Hàng chờ; trong lúc chờ, tool làm tiếp video khác.</p>`,
    foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, { label: uiText('Thêm vào hàng chờ'), cls: 'primary-alt', icon: 'list-plus', onClick: async (bg) => {
      const links = $('#qLinks', bg).value.split('\n').map((x) => x.trim()).filter(Boolean);
      if (!links.length) { toast(uiText('Dán ít nhất 1 link sản phẩm (mỗi dòng 1 link)'), 'error'); return false; }
      const base = $('#afSec') ? afCreateSettings() : (store.get('affDraft', {}) || {});
      const r = await api('POST', '/api/aff/bulk', { links, settings: { ...base, link: '' } });
      Q.aff = r.queue; toast(uiTemplate`Đã thêm ${r.created.length} video vào hàng chờ`, 'success', 3500);
      await loadAff(); loadQueue('aff');
    } }] });
}

function bindAff() {
  $('#afNewBtn').onclick = () => { AF.creating = true; renderAffList(); renderAffMain(); };
  $('#afGrabTop').onclick = afGrabHelp;
  $('#afList').onclick = (e) => {
    if (e.target.closest('[data-afnew]')) { AF.creating = true; renderAffList(); renderAffMain(); return; }
    if (e.target.closest('[data-queue]')) { openQueue('aff'); return; }
    const b = e.target.closest('[data-af]'); if (!b) return;
    AF.cur = +b.dataset.af; AF.creating = false; store.set('affCur', AF.cur); AF.filter = 'all'; AF.limit = 40; AF.picked.clear();
    renderAffList(); loadAffDetail();
  };
  const main = $('#afMain');
  main.addEventListener('paste', (e) => {
    const t = e.target;
    if (t.id === 'afPasteBox') { const text = (e.clipboardData || window.clipboardData)?.getData('text') || ''; if (text) { e.preventDefault(); afPaste(text); } }
    if (t.id === 'afLink') setTimeout(afCheckLink, 0);
  });
  main.addEventListener('input', (e) => {
    if (e.target.matches('input[type=range]')) { const m = e.target.parentElement.querySelector('.mono'); if (m) m.textContent = `${Math.round(e.target.value * 100)}%`; }
  });
  main.addEventListener('click', async (e) => {
    const t = e.target;
    // --- form tạo video
    const src = t.closest('#afSrc [data-v]');
    if (src) {
      AF.src = src.dataset.v; store.set('affSrc', AF.src); $$('#afSrc button').forEach((x) => x.classList.toggle('on', x === src));
      $('#afSrcLink').hidden = AF.src !== 'link'; $('#afSrcManual').hidden = AF.src !== 'manual'; $('#afSrcTour').hidden = AF.src !== 'tour';
      $('#afStyleBox').hidden = AF.src === 'tour'; $('#afPoseRow').hidden = AF.src === 'tour';
      if (AF.src === 'tour') { toast(AF_STYLE_TIP.tour, 'info', 7000); afRenderTourPhotos(); }
      afUpdateEstimate(); afRenderModel(); return;
    }
    const segb = t.closest('#afHost [data-v], #afSec [data-v], #afRatio [data-v], #afMusic [data-v]');
    if (segb) { $$('button', segb.parentElement).forEach((x) => x.classList.toggle('on', x === segb)); afUpdateEstimate(); afRenderModel(); return; }
    const sty = t.closest('#afStyles [data-v]');
    if (sty) {
      $$('#afStyles button').forEach((x) => x.classList.toggle('on', x === sty));
      // 1.12.5: dạng mới — gợi ý chế độ nhân vật hợp nhất (vẫn đổi tay được)
      const pick = { fashion: 'presenter', snack: 'voiceover', lookbook: 'silent', asmr: 'silent', pov: 'silent', timelapse: 'silent' }[sty.dataset.v];
      if (pick && $(`#afHost button[data-v="${pick}"]`)) {
        $$('#afHost button').forEach((x) => x.classList.toggle('on', x.dataset.v === pick));
      }
      if (sty.dataset.v === 'timelapse' && $('#afSec button[data-v="30"]')) {          // 1.13.21: ~5 chặng nối tiếp
        $$('#afSec button').forEach((x) => x.classList.toggle('on', x.dataset.v === '30'));
      }
      if (['lookbook', ...AF_MONTAGE].includes(sty.dataset.v) && $('#afSec button[data-v="15"]')) {      // video mẫu: 15 giây, không lời
        $$('#afSec button').forEach((x) => x.classList.toggle('on', x.dataset.v === '15'));
      }
      afUpdateEstimate(); afRenderModel();
      const tip = AF_STYLE_TIP[sty.dataset.v];
      if (tip) toast(tip, 'info', 6000);
      return;
    }
    if (t.closest('[data-afgrab]')) { e.preventDefault(); afGrabHelp(); return; }
    if (t.closest('#afOpenLink')) { const v = $('#afLink').value.trim(); if (!v || v.startsWith('(')) { toast(uiText('Dán link sản phẩm trước'), 'error'); return; } try { await api('POST', '/api/aff/open-link', { link: v }); toast(uiText('Đã mở sản phẩm trong trình duyệt của bạn — bấm nút Lấy SP rồi dán vào ô link'), 'success', 5000); } catch (err) { toast(err.message, 'error', 5000); } return; }
    const nd = t.closest('[data-newphdel]'); if (nd) { AF.photos.splice(+nd.dataset.newphdel, 1); afRenderPhotos(); return; }
    const td = t.closest('[data-tourphdel]'); if (td) { AF.tourPhotos.splice(+td.dataset.tourphdel, 1); afRenderTourPhotos(); return; }
    if (t.closest('[data-afmodel-del]')) { AF.model = null; store.set('affModel', null); afRenderModel(); return; }
    if (t.closest('[data-afhostref-del]')) { afSave({ host_ref: '' }); return; }
    if (t.closest('[data-afbg-del]')) { AF.bg = null; store.set('affBg', null); afRenderBg(); return; }
    if (t.closest('[data-afebg-del]')) { afSave({ bg_ref: '' }); return; }
    if (t.closest('#afGo')) { afCreate(true); return; }
    if (t.closest('#afBulk')) { store.set('affDraft', { ...afCreateSettings(), link: '' }); afBulkDialog(); return; }
    if (t.closest('#afCreateOnly')) { afCreate(false); return; }
    if (t.closest('#afCancelNew')) { AF.creating = false; if (!AF.cur && AF.list.length) AF.cur = AF.list[0].id; renderAffList(); loadAffDetail(); return; }
    if (!AF.data) return;
    // --- video đang mở
    const zoom = t.closest('[data-zoom]'); if (zoom) { svZoom(zoom.dataset.zoom); return; }
    const clip = t.closest('[data-clip]'); if (clip) { afPlay(clip.dataset.clip, uiTemplate`Clip cảnh #${clip.closest('[data-sid]')?.dataset.sid || ''}`); return; }
    const run = t.closest('[data-afrun]');
    if (run) {
      const action = run.dataset.afrun;
      if (action === 'script' && AF.data.shots > 0 && !confirm(uiText('Viết lại kịch bản sẽ thay toàn bộ cảnh và lời nói hiện có. Tiếp tục?'))) return;
      if (action === 'product' && AF.data.has_product && !confirm(uiText('Đọc lại sản phẩm từ Shopee (thay thông tin + ảnh đã đọc trước đó)?'))) return;
      afRun(action); return;
    }
    if (t.closest('#afStop')) { try { await api('POST', `/api/aff/${AF.cur}/stop`); loadAffDetail(); } catch (err) { toast(err.message, 'error'); } return; }
    if (t.closest('#afPlay')) { afPlay(); return; }
    if (t.closest('#afReveal')) { openPath(AF.data.video_path, true); return; }
    if (t.closest('#afCopyCap')) { await navigator.clipboard.writeText(AF.data.caption_text || AF.data.caption || '').catch(() => {}); toast(uiText('Đã copy caption + hashtag + link'), 'success', 1800); return; }
    if (t.closest('#afDel')) {
      if (!confirm(uiTemplate`Xoá dự án "${AF.data.name}"? Ảnh, clip và video đã tạo vẫn còn trong Studio / Thư viện.`)) return;
      try { await api('DELETE', `/api/aff/${AF.cur}`); AF.cur = null; AF.data = null; store.set('affCur', null); loadAff(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (t.closest('#afLogoDel')) { afSave({ logo: '' }); return; }
    const mm = t.closest('#afMusicMode [data-v]'); if (mm) { if (mm.dataset.v !== AF.data.settings?.music_mode) afSave({ music_mode: mm.dataset.v }); return; }
    if (t.closest('#afMusicDel')) { try { AF.data = await api('DELETE', `/api/aff/${AF.cur}/audio`); renderAffMain(); } catch (err) { toast(err.message, 'error'); } return; }
    const ratio = t.closest('#afERatio [data-r]'); if (ratio) { afSave({ ratio: ratio.dataset.r }); return; }
    const phdel = t.closest('[data-phdel]');
    if (phdel) { afProduct({ photos: (AF.data.photos || []).map((x) => x.file).filter((f) => f !== phdel.dataset.phdel) }, uiText('Đã bỏ ảnh')); return; }
    const phmain = t.closest('[data-phmain]');
    if (phmain) { const f = phmain.dataset.phmain; afProduct({ photos: [f, ...(AF.data.photos || []).map((x) => x.file).filter((x) => x !== f)] }, uiText('Đã đặt ảnh chính')); return; }
    const fl = t.closest('#afFilter [data-f]'); if (fl) { AF.filter = fl.dataset.f; AF.limit = 40; $$('#afFilter button').forEach((x) => x.classList.toggle('on', x === fl)); renderAffShots(); return; }
    if (t.closest('#btnAfMore')) { AF.limit += 40; renderAffShots(); return; }
    if (t.closest('[data-cdel]')) { try { AF.data = await api('POST', `/api/aff/${AF.cur}/character`, { id: 'host', ref: '' }); renderAffMain(); } catch (err) { toast(err.message, 'error'); } return; }
    // 1.9.9 lồng tiếng VoiceTube
    const afVt = { base: `/api/aff/${AF.cur}`, done: (d) => { AF.data = d; renderAffDub(); } };
    if (t.closest('[data-afvtpick]')) { vtOpenPicker(t.closest('[data-afcast]').dataset.afcast, afVt); return; }
    if (t.closest('[data-afdubcast]')) {
      try { AF.data = await api('POST', `/api/aff/${AF.cur}/cast`, { auto: true }); renderAffDub(); toast(uiText('Đã chọn giọng theo giới tính, tuổi, giọng vùng và mô tả giọng của người dẫn'), 'success', 3000); }
      catch (err) { toast(err.message, 'error', 5000); } return;
    }
    const adt = t.closest('[data-afdubtest]');
    if (adt) {
      adt.disabled = true;
      try { const r = await api('POST', `/api/aff/${AF.cur}/dubtest`, { char: adt.closest('[data-afcast]').dataset.afcast }); fmAudio(r.url); loadAffDetail(); }
      catch (err) { toast(err.message, 'error', 5000); } finally { adt.disabled = false; } return;
    }
    const sbox = t.closest('[data-sid]'); const sid = sbox ? +sbox.dataset.sid : 0;
    if (t.closest('[data-afregen]')) { afRun('images', [sid]); return; }
    if (t.closest('[data-affix]')) { afRun('fix', [sid]); return; }
    if (t.closest('[data-afclip]')) { afRun('clips', [sid]); return; }
    const pbad = t.closest('[data-afpick-bad]');
    if (pbad) { const kind = pbad.dataset.afpickBad; (AF.data.shot_list || []).filter(kind === 'clip' ? afClipBad : kind === 'face' ? afFaceBad : afImgBad).forEach((x) => AF.picked.add(x.id)); AF.filter = 'error'; renderAffMain(); return; }
    if (t.closest('[data-afpick-none]')) { AF.picked.clear(); renderAffShots(); return; }
    const prun = t.closest('[data-afpick-run]');
    if (prun) { const only = [...AF.picked].sort((a, b) => a - b); if (!only.length) return; AF.picked.clear(); afRun(prun.dataset.afpickRun, only); }
  });
  main.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'afLang') { accentToggle('#afLang', '#afAccent'); return; }
    if (/^afT(Title|Price|Days|Depart|Plan|Include|Offer|Contact|Url)$/.test(t.id)) { afTourData(); return; }
    if (t.id === 'afLink') { afCheckLink(); return; }
    if (t.id === 'afNewPhotoFile' && t.files.length) { await afAddPhotos(t.files, false); return; }
    if (t.id === 'afTourPhotoFile' && t.files.length) { await afAddTourPhotos(t.files); return; }
    if (t.id === 'afBgFile' && t.files[0]) {
      try {
        const r = await api('POST', '/api/refs?name=' + encodeURIComponent(t.files[0].name), undefined, t.files[0]);
        AF.bg = { file: r.file, url: r.url }; store.set('affBg', AF.bg); afRenderBg();
        toast(uiText('Đã chọn ảnh bối cảnh — áp dụng cho video tạo từ bây giờ'), 'success', 3500);
      } catch (err) { toast(err.message, 'error', 5000); }
      return;
    }
    if (t.id === 'afModelFile' && t.files[0]) {
      try {
        const r = await api('POST', '/api/refs?name=' + encodeURIComponent(t.files[0].name), undefined, t.files[0]);
        AF.model = { file: r.file, url: r.url }; store.set('affModel', AF.model); afRenderModel();
        toast(uiText('Đã chọn ảnh nhân vật mẫu — áp dụng cho video tạo từ bây giờ'), 'success', 3500);
      } catch (err) { toast(err.message, 'error', 5000); }
      return;
    }
    if (!AF.data || AF.creating) return;
    if (t.id === 'afPasteBox') { if (t.value.trim()) afPaste(t.value.trim()); return; }
    const map = { afEAffStyle: ['aff_style', 'value'], afESeconds: ['seconds', 'num'], afEHost: ['host', 'value'], afEGender: ['host_gender', 'value'],
      afEAge: ['host_age', 'value'], afEAccent: ['accent', 'value'], afELang: ['lang', 'value'], afENotes: ['notes', 'value'], afECta: ['cta', 'value'],
      afEAffLink: ['aff_link', 'value'], afEStyle: ['style', 'value'], afEStyleText: ['style_text', 'value'], afEAi: ['ai_label', 'checked'],
      afEAd: ['ad_label', 'checked'], afEEnd: ['end_card', 'checked'], afEPrice: ['show_price', 'checked'], afESubs: ['subtitles', 'checked'], afEText: ['screen_text', 'checked'], afENoText: ['no_text', 'checked'],
      afESubScale: ['sub_scale', 'num'], afEClipVol: ['clip_volume', 'num'], afEMotion: ['motion', 'value'], afEMotionStrength: ['motion_strength', 'value'],
      afEShake: ['shake', 'value'], afEFps: ['fps', 'num'], afEPace: ['pace', 'value'], afERender: ['render_threads', 'num'],
      afMusicVol: ['music_volume', 'num'], afDuck: ['duck', 'checked'], afEHook: ['hook_style', 'value'], afESpeed: ['speed', 'num'],
      afEPose: ['pose', 'value'],
      afEHookText: ['hook_text', 'value'], afEFace: ['face_check', 'checked'], afEDub: ['dub', 'checked'] };
    try {
      if (['afEMotion', 'afEMotionStrength', 'afEShake'].includes(t.id)) mvLive('afE', t);
      if (map[t.id]) { const [key, how] = map[t.id]; return afSave({ [key]: how === 'checked' ? t.checked : how === 'num' ? +t.value : t.value }); }
      if (t.id === 'afPrTitle') return afProduct({ title: t.value }, uiText('Đã lưu tên sản phẩm'));
      if (t.id === 'afPrPrice') return afProduct({ price: t.value }, uiText('Đã lưu giá'));
      if (t.id === 'afPrDesc') return afProduct({ description: t.value }, uiText('Đã lưu thông tin sản phẩm — áp dụng khi viết kịch bản'));
      if (t.id === 'afPhotoAdd' && t.files.length) return afAddPhotos(t.files, true);
      if (t.id === 'afEBgFile' && t.files[0]) { const fid = await svUpload(t.files[0]); await afSave({ bg_ref: fid }); toast(uiText('Đã gắn ảnh bối cảnh — áp dụng cho ảnh cảnh tạo sau (đã có ảnh thì bấm Tạo lại)'), 'success', 4000); return; }
      if (t.id === 'afHostRefFile' && t.files[0]) { const fid = await svUpload(t.files[0]); await afSave({ host_ref: fid }); toast(uiText('Đã gắn ảnh nhân vật của bạn — mọi cảnh giữ đúng người này'), 'success', 3000); return; }
      if (t.id === 'afLogoFile' && t.files[0]) { const fid = await svUpload(t.files[0]); return afSave({ logo: fid }); }
      if (t.id === 'afMusicFile' && t.files[0]) {
        const f = t.files[0];
        AF.data = await api('POST', `/api/aff/${AF.cur}/audio?name=${encodeURIComponent(f.name)}`, undefined, f);
        renderAffMain(); toast(uiText('Đã gắn nhạc nền của bạn'), 'success', 2500); return;
      }
      if (t.classList.contains('af-dubspeed')) { AF.data = await api('POST', `/api/aff/${AF.cur}/cast`, { char: t.closest('[data-afcast]').dataset.afcast, speed: +t.value }); renderAffDub(); return; }
      if (t.matches('[data-afpick]')) { const sid = +t.closest('[data-sid]').dataset.sid; if (t.checked) AF.picked.add(sid); else AF.picked.delete(sid); t.closest('.sv-shot').classList.toggle('picked', t.checked); renderAfPickBar(); return; }
      const cbox = t.closest('[data-cid]');
      if (cbox && t.dataset.cf) { AF.data = await api('POST', `/api/aff/${AF.cur}/character`, { id: cbox.dataset.cid, [t.dataset.cf]: t.value }); toast(uiText('Đã lưu — áp dụng cho ảnh / clip tạo sau'), 'success', 1800); return; }
      if (cbox && t.matches('[data-cup]') && t.files[0]) { const fid = await svUpload(t.files[0]); AF.data = await api('POST', `/api/aff/${AF.cur}/character`, { id: cbox.dataset.cid, ref: fid }); renderAffMain(); return; }
      const sbox = t.closest('[data-sid]'); if (!sbox) return;
      if (t.classList.contains('af-txt')) return afShot(sbox, { lines: t.value.trim() ? [{ speaker: t.dataset.spk, text: t.value.trim() }] : [] },
        (s) => (s?.stale ? uiText('Đã lưu câu nói — bấm Tạo lại clip để nói câu mới') : uiText('Đã lưu câu nói')));
      if (t.classList.contains('af-cap-in')) return afShot(sbox, { caption: t.value }, uiText('Đã lưu chữ trên hình — áp dụng khi dựng video'));
      if (t.classList.contains('af-kind')) return afShot(sbox, { kind: t.value }, uiText('Đã đổi kiểu cảnh — áp dụng khi tạo lại ảnh / clip'));
      if (t.classList.contains('af-cam')) return afShot(sbox, { camera: t.value }, uiText('Đã đổi máy quay — bấm Tạo lại clip để áp dụng'));
      if (t.classList.contains('af-prodchk')) return afShot(sbox, { product: t.checked }, t.checked ? uiText('Cảnh có sản phẩm — sẽ đính kèm ảnh thật') : uiText('Cảnh không có sản phẩm'));
      if (t.classList.contains('sv-scene')) return afShot(sbox, { scene: t.value }, uiTemplate`Đã lưu khung hình cảnh #${sbox.dataset.sid}`);
      if (t.classList.contains('sv-motion')) return afShot(sbox, { motion: t.value }, uiTemplate`Đã lưu chuyển động cảnh #${sbox.dataset.sid}`);
    } catch (err) { toast(err.message, 'error', 5000); }
  });
}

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
  $('#btnMerge').onclick = () => openMergeDialog().catch((e) => toast(e.message, 'error'));
  bindSrt();
  bindFilm();
  bindAff();
  $$('#browserVis [data-vis]').forEach((b) => { b.onclick = () => setBrowserVis(b.dataset.vis); });
  // nav
  $$('.nav').forEach((b) => { b.onclick = () => showPage(b.dataset.page); });
  $('#accSubTabs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-subtab]');
    if (b) setAccSubtab(b.dataset.subtab);
  });
  $('#accSummary')?.addEventListener('click', (e) => {
    if (e.target.closest('#btnQuickProxyAssign')) { $('#btnProxyAssign')?.click(); return; }
    if (e.target.closest('[data-open-proxy-tab]')) setAccSubtab('proxies');
  });
  setAccSubtab(store.get('acc_subtab', 'accounts'));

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

  // composer
  $('#modeSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); };
  $('#pairSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.pair = b.dataset.pair; $$('#pairSeg button').forEach((x) => x.classList.toggle('on', x === b)); updateComposer(); };
  $('#ratioChips').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.ratio = b.dataset.ratio; renderRatios(); saveDraft(); };
  $('#countChips').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.count = +b.dataset.count; $$('#countChips button').forEach((x) => x.classList.toggle('on', x === b)); saveDraft(); };
  $('#promptInput').addEventListener('input', debounce(updateComposer, 120));
  $('#promptInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); createTasks(true); } });
  $('#btnClearPrompt').onclick = () => { $('#promptInput').value = ''; updateComposer(); };
  $('#btnImportTxt').onclick = () => $('#txtInput').click();
  $('#txtInput').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const text = await f.text();
    const ta = $('#promptInput');
    ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + text.trim();
    e.target.value = ''; updateComposer();
    toast(uiTemplate`Đã nhập ${parsePrompts().length} prompt từ ${f.name}`, 'success');
  };
  // Batch image-to-video inputs: upload all images first, then preview the
  // exact filename-order pairing before any task is created.
  $('#btnI2vFolder').onclick = () => $('#i2vFolder').click();
  $('#btnI2vPrompt').onclick = () => $('#i2vPromptFile').click();
  $('#i2vFolder').onchange = async (e) => { await setI2vFolder(e.target.files); e.target.value = ''; };
  $('#i2vPromptFile').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    S.i2v.promptText = await file.text(); S.i2v.promptName = file.name; S.i2v.pairs = [];
    renderI2vFiles(); e.target.value = '';
    toast(uiTemplate`Đã nhập file prompt ${file.name}`, 'success', 1800);
  };
  $('#btnI2vPreview').onclick = () => i2vPreview();
  $('#btnRefFiles').onclick = () => $('#refFiles').click();
  $('#btnRefFolder').onclick = () => $('#refFolder').click();
  $('#refFiles').onchange = (e) => { addRefFiles(e.target.files); e.target.value = ''; };
  $('#refFolder').onchange = (e) => {
    // Folder import is the name-based workflow: selecting a folder is enough
    // to opt into automatic prompt → filename matching. Pair/shared remain
    // available as explicit choices in the segmented control.
    S.pair = 'named';
    $$('#pairSeg button').forEach((x) => x.classList.toggle('on', x.dataset.pair === 'named'));
    addRefFiles(e.target.files);
    e.target.value = '';
  };
  $('#btnRefClear').onclick = () => { S.refs.forEach(releaseImagePreview); S.refs = []; renderRefs(); };
  $('#refGrid').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { const [removed] = S.refs.splice(+b.dataset.rm, 1); if (removed) releaseImagePreview(removed); renderRefs(); } };
  const dz = $('#dropzone');
  dz.addEventListener('click', (e) => { if (!S.refs.length && !e.target.closest('button')) $('#refFiles').click(); });
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', async (e) => {
    S.pair = 'named';
    $$('#pairSeg button').forEach((x) => x.classList.toggle('on', x.dataset.pair === 'named'));
    const files = await readDropEntries(e.dataTransfer); addRefFiles(files);
  });
  // chặn trình duyệt mở file khi thả ra ngoài vùng
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  $('#btnCreateRun').onclick = () => createTasks(true);
  $('#btnCreateOnly').onclick = () => createTasks(false);
  // 1.13.10: nhạc của bạn (tab Studio)
  $('#smOn').onchange = (e) => saveStudioMusic({ studio_music_on: e.target.checked });
  $('#smKeep').onchange = (e) => saveStudioMusic({ studio_music_keep_audio: e.target.checked });
  $('#smVol').oninput = (e) => { $('#smVolTxt').textContent = Math.round(+e.target.value * 100) + '%'; };
  $('#smVol').onchange = (e) => saveStudioMusic({ studio_music_volume: +e.target.value });
  $('#smFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    $('#smName').textContent = uiText('Đang tải nhạc lên…');
    try {
      S.settings = await api('POST', '/api/studio/music?name=' + encodeURIComponent(f.name), undefined, f);
      toast(uiTemplate`Đã gắn nhạc ${f.name} — mỗi video xong sẽ được trộn nhạc này`, 'success', 3500);
    } catch (err) { toast(err.message, 'error'); }
    renderStudioMusic();
  };
  $('#smDel').onclick = async () => {
    try { S.settings = await api('DELETE', '/api/studio/music'); toast(uiText('Đã gỡ nhạc'), 'info', 1800); }
    catch (err) { toast(err.message, 'error'); }
    renderStudioMusic();
  };

  // projects
  $('#projectSelect').onchange = (e) => { S.project = +e.target.value; store.set('project', S.project); S.selected.clear(); loadTasks(); };
  $('#btnProjectNew').onclick = async () => {
    const name = await promptDialog(uiText('Dự án mới'), '', { placeholder: uiText('Tên dự án'), icon: 'folder', ok: uiText('Tạo') });
    if (!name) return;
    const p = await api('POST', '/api/projects', { name }).catch((e) => toast(e.message, 'error'));
    if (p) { S.project = p.id; store.set('project', p.id); S.projects = [...S.projects.filter((x) => x.id !== p.id), { ...p, task_count: 0 }]; renderProjects(); loadTasks(); }
  };
  $('#btnProjectRename').onclick = async () => {
    const cur = S.projects.find((p) => p.id === S.project); if (!cur) return;
    const name = await promptDialog(uiText('Đổi tên dự án'), cur.name);
    if (name) api('PATCH', `/api/projects/${cur.id}`, { name }).catch((e) => toast(e.message, 'error'));
  };
  $('#btnProjectDelete').onclick = async () => {
    const cur = S.projects.find((p) => p.id === S.project); if (!cur) return;
    if (await confirmDialog(uiTemplate`Xoá dự án <b>${esc(cur.name)}</b> và ${cur.task_count} tác vụ? (File đã tải về vẫn giữ nguyên)`, { danger: true, ok: uiText('Xoá dự án') })) {
      try {
        await api('DELETE', `/api/projects/${cur.id}`);
      } catch (e) {
        toast(e.message, 'error');
        return;
      }
      S.projects = S.projects.filter((p) => p.id !== cur.id);
      if (S.project === cur.id || !S.projects.find((p) => p.id === S.project)) {
        S.project = (S.projects[0] || {}).id || null;
      }
      S.selected.clear();
      renderProjects();
      store.set('project', S.project);
      if (S.project) await loadTasks();
      else { S.tasks.clear(); renderTasks(); }
    }
  };
  $('#btnOpenOutput').onclick = () => api('POST', '/api/open', { output_dir: true }).catch((e) => toast(e.message, 'error'));

  // tasks toolbar
  $('#taskFilters').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.filter = b.dataset.f; renderTasks(); };
  $('#taskSearch').addEventListener('input', debounce((e) => { S.search = e.target.value.trim(); renderTasks(); }, 150));
  $('#chkAll').onchange = (e) => { visibleTasks().forEach((t) => (e.target.checked ? S.selected.add(t.id) : S.selected.delete(t.id))); renderTasks(); };
  $('#quickSelect').onchange = (e) => {
    const v = e.target.value; e.target.value = '';
    const vis = visibleTasks();
    if (v === 'none') S.selected.clear();
    else if (v === 'invert') vis.forEach((t) => (S.selected.has(t.id) ? S.selected.delete(t.id) : S.selected.add(t.id)));
    else {
      S.selected.clear();
      vis.forEach((t) => {
        if (v === 'all' || statusGroup(t.status) === v || t.type === v
          || (v === 'video_done' && t.type === 'video' && t.status === 'done')) S.selected.add(t.id);
      });
    }
    renderTasks();
  };
  $('#btnRenumber').onclick = async () => {
    if (await confirmDialog(uiText('Đánh lại số thứ tự (và tên file) cho toàn bộ tác vụ trong dự án từ 1?'), { ok: uiText('Đánh lại') })) taskAction('renumber', []);
  };
  $('#btnRunSel').onclick = async () => {
    const ids = [...S.selected];
    const hasDone = ids.some((id) => (S.tasks.get(id) || {}).status === 'done');
    let include_done = false;
    if (hasDone) include_done = await confirmDialog(uiText('Trong lựa chọn có tác vụ đã xong. Chạy lại cả những tác vụ đó?'), { ok: uiText('Chạy lại cả đã xong') });
    const r = await taskAction('run', ids, { include_done });
    if (r) toast(r.count ? uiTemplate`Đã đưa ${r.count} tác vụ vào hàng đợi` : uiText('Không có tác vụ nào cần chạy'), r.count ? 'success' : 'info');
  };
  $('#btnRetryErr').onclick = async () => { const r = await taskAction('retry_errors', []); if (r) toast(r.count ? uiTemplate`Chạy lại ${r.count} tác vụ lỗi` : uiText('Không có tác vụ lỗi'), r.count ? 'success' : 'info'); };
  $('#btnStopSel').onclick = async () => {
    const ids = S.selected.size ? [...S.selected] : [...S.tasks.values()].filter((t) => t.status === 'running' || t.status === 'queued').map((t) => t.id);
    const r = await taskAction('stop', ids); if (r) toast(uiTemplate`Đã dừng ${r.count} tác vụ`, 'warn');
  };
  $('#btnDelSel').onclick = async () => {
    const ids = [...S.selected];
    if (await confirmDialog(uiTemplate`Xoá ${ids.length} tác vụ đã chọn? (File đã tải về vẫn giữ nguyên)`, { danger: true, ok: uiText('Xoá') })) {
      await taskAction('delete', ids); S.selected.clear();
    }
  };
  $('#taskBody').addEventListener('change', (e) => {
    const c = e.target.closest('[data-sel]'); if (!c) return;
    const id = +c.dataset.sel;
    c.checked ? S.selected.add(id) : S.selected.delete(id);
    c.closest('.trow').classList.toggle('sel', c.checked);
    renderCounts();
  });
  $('#taskBody').addEventListener('click', async (e) => {
    if (e.target.closest('[data-more]')) { taskLimit += TASK_PAGE; renderTasks(); return; }
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const t = S.tasks.get(+b.dataset.id); if (!t) return;
    const a = b.dataset.act;
    if (a === 'view') { const items = taskMediaItems(t); if (items.length) openLightbox(items, 0); }
    if (a === 'reveal' && t.outputs?.[0]) openPath(t.outputs[0].path, true);
    if (a === 'edit') editTask(t);
    if (a === 'stop') taskAction('stop', [t.id]);
    if (a === 'rerun') taskAction('rerun', [t.id]);
    if (a === 'delete' && await confirmDialog(uiTemplate`Xoá tác vụ <b>${esc(t.name)}</b>?`, { danger: true, ok: uiText('Xoá') })) { taskAction('delete', [t.id]); S.selected.delete(t.id); }
  });
  $('#taskBody').addEventListener('dblclick', (e) => {
    const row = e.target.closest('.trow'); if (!row || e.target.closest('button,label')) return;
    const t = S.tasks.get(+row.dataset.id); if (t && t.status === 'done') openLightbox(taskMediaItems(t), 0);
  });

  // library
  $('#libFilters').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.libFilter = b.dataset.f; renderLibrary(); };
  $('#libProject').onchange = (e) => { S.libProject = e.target.value; loadLibrary(); };
  $('#libSearch').addEventListener('input', debounce((e) => { S.libSearch = e.target.value.trim(); renderLibrary(); }, 150));
  $('#libViewSeg')?.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const v = b.dataset.view || b.dataset.v;
    if (!v || (v !== 'grid' && v !== 'list')) return;
    S.libView = v; store.set('libView', v); renderLibrary();
  });
  $('#libInspClose')?.addEventListener('click', closeLibInspector);
  $('#libInspector')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-insp]'); if (!b) return;
    const items = libVisible();
    const idx = +(e.currentTarget.dataset.idx ?? -1);
    const it = items[idx]; if (!it) return;
    const a = b.dataset.insp;
    if (a === 'lightbox') openLightbox(items, idx);
    if (a === 'open') openPath(it.path);
    if (a === 'reveal') openPath(it.path, true);
    if (a === 'copy') { await navigator.clipboard.writeText(it.prompt || '').catch(() => {}); toast(uiText('Đã copy prompt'), 'success', 1500); }
    if (a === 'reuse') reusePromptInStudio(it);
    if (a === 'delete') deleteLibraryItem(it);
  });
  $('#btnLibRefresh').onclick = loadLibrary;
  $('#btnLibDeleteAll').onclick = deleteAllLibrary;
  $('#libGrid').addEventListener('click', (e) => {
    if (S.libDeleteBusy) return;
    const card = e.target.closest('.lcard'); if (!card) return;
    const items = libVisible(); const idx = +card.dataset.i; const it = items[idx];
    const b = e.target.closest('[data-la]');
    if (b) {
      e.stopPropagation();
      const a = b.dataset.la;
      if (a === 'delete') { deleteLibraryItem(it); return; }
      if (a === 'lightbox') { openLightbox(items, idx); return; }
      if (a === 'reuse') { reusePromptInStudio(it); return; }
      openPath(it.path, a === 'reveal');
      return;
    }
    if (!renderLibInspector(it, idx)) openLightbox(items, idx);
  });
  $('#libGrid').addEventListener('dblclick', (e) => {
    if (S.libDeleteBusy || e.target.closest('button')) return;
    const card = e.target.closest('.lcard'); if (!card) return;
    const items = libVisible();
    openLightbox(items, +card.dataset.i);
  });
  $('#libGrid').addEventListener('mouseover', (e) => { if (S.libDeleteBusy) return; const v = e.target.closest('.lcard')?.querySelector('video'); if (v) v.play().catch(() => {}); });
  $('#libGrid').addEventListener('mouseout', (e) => { const v = e.target.closest('.lcard')?.querySelector('video'); if (v && !e.relatedTarget?.closest?.('.lcard')) v.pause(); });

  // accounts
  const saveRun = async () => {
    try {
      S.settings = await api('PUT', '/api/settings', { concurrent_accounts: +$('#setConcurrent').value || 1, total_threads: +$('#setThreads').value || 1, mode: $('#setMode').value });
      toast(uiText('Đã lưu cấu hình chạy'), 'success', 1400);
    } catch (e) { toast(e.message, 'error'); }
  };
  ['#setConcurrent', '#setThreads', '#setMode'].forEach((s) => $(s).addEventListener('change', saveRun));
  $('#btnAddAcc').onclick = () => UI.addAccount();
  $('#btnAddAccEmpty').onclick = () => UI.addAccount();
  $('#btnAccStats').onclick = () => UI.usageModal();
  $('#btnAllLogin').onclick = () => { api('POST', '/api/accounts/action', { action: 'login' }); toast(uiText('Đang Auto Login lần lượt tất cả tài khoản…'), 'info', 4000); };
  $('#btnAllQuota').onclick = () => { api('POST', '/api/accounts/action', { action: 'check_quota' }); toast(uiText('Đang kiểm tra hạn mức tất cả tài khoản…'), 'info'); };
  $('#btnAllCookie').onclick = () => { api('POST', '/api/accounts/action', { action: 'check_cookie' }); toast(uiText('Đang kiểm tra cookie tất cả tài khoản…'), 'info'); };
  $('#btnAllRefresh').onclick = () => { api('POST', '/api/accounts/action', { action: 'refresh_cookie' }); toast(uiText('Đang làm mới cookie…'), 'info'); };
  $('#btnStopAll').onclick = async () => {
    if (!await confirmDialog(uiText('Dừng tất cả tác vụ đang chạy và đang chờ?'), { danger: true, ok: uiText('Dừng tất cả') })) return;
    const btn = $('#btnStopAll');
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/accounts/action', { action: 'stop_all' });
      toast(r && r.count ? uiTemplate`Đã dừng ${r.count} tác vụ đang chạy / đang chờ` : uiText('Đã gửi lệnh dừng — không có tác vụ nào đang chạy'), r && r.count ? 'success' : 'info', 3500);
    } catch (e) { toast(e.message, 'error'); }
    finally { btn.disabled = false; }
  };
  const accBody = $('#accBody');
  // 1.9.6: giờ nghỉ giới hạn ngày / suất 24 giờ đổi theo thời gian → vẽ lại thẻ tài khoản mỗi phút khi đang xem tab
  setInterval(() => { if (S.page === 'settings' && S.settingsTab === 'accounts' && S.accounts.length) scheduleAccounts(); }, 60000);
  accBody.addEventListener('change', async (e) => {
    const el = e.target.closest('[data-field]'); if (!el) return;
    const id = +el.closest('[data-aid]').dataset.aid;
    const f = el.dataset.field;
    let v = el.value;
    if (f === 'img_threads' || f === 'vid_threads') v = Math.max(0, +v || 0);
    if (f === 'proxy_id') v = v ? +v : null;
    await patchAccount(id, { [f]: v });
    if (f === 'proxy_id') renderProxies();
  });
  accBody.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.cell-edit,input')) e.target.blur(); });
  accBody.addEventListener('focusout', () => setTimeout(() => {
    if (pendingAccRender && !accBody.contains(document.activeElement)) { pendingAccRender = false; renderAccounts(); }
  }, 50));
  accBody.addEventListener('change', (e) => {
    const pick = e.target.closest('[data-accpick]'); if (!pick) return;
    const id = +pick.closest('[data-aid]').dataset.aid;
    if (pick.checked) ACC_PICK.add(id); else ACC_PICK.delete(id);
    renderAccPick();
  });
  $('#accPickAll').addEventListener('change', (e) => {
    ACC_PICK.clear();
    if (e.target.checked) S.accounts.forEach((a) => ACC_PICK.add(a.id));
    $$('#accBody [data-accpick]').forEach((x) => { x.checked = e.target.checked; });
    renderAccPick();
  });
  $('#btnAccDelSel').onclick = () => deleteAccounts([...ACC_PICK], false);
  $('#btnAccDelAll').onclick = () => deleteAccounts([], true);
  accBody.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-acc]'); if (!b) return;
    const id = +b.closest('[data-aid]').dataset.aid;
    const a = S.accounts.find((x) => x.id === id); if (!a) return;
    const act = b.dataset.acc;
    if (act === 'toggle') { await patchAccount(id, { enabled: !a.enabled }); renderAccounts(); }
    if (act === 'check_quota') { accountAction(id, 'check_quota'); toast(uiTemplate`Đang kiểm tra hạn mức ${a.name}…`, 'info', 1800); }
    if (act === 'clear_rest') { const r = await accountAction(id, 'clear_rest'); if (r) toast(uiTemplate`${a.name}: thử 1 tác vụ ngay — Muse còn chặn thì tool tự cho nghỉ lại`, 'info', 3500); }
    if (act === 'login') {
      b.disabled = true;
      toast(uiTemplate`Đang mở cửa sổ đăng nhập cho ${a.name}…`, 'info', 3000);
      try {
        const r = await accountAction(id, 'login');
        if (r) {
          if (r.valid) toast(r.message || uiTemplate`${a.name}: đã đăng nhập (cookie tốt)`, 'success', 4500);
          else if (r.message) toast(r.message, r.code ? 'warn' : 'info', 6000);
        }
      } finally { b.disabled = false; }
    }
    if (act === 'hold') {
      b.disabled = true;
      toast(uiTemplate`Đang mở trình duyệt của ${a.name}…`, 'info', 2500);
      const r = await accountAction(id, 'hold_browser');
      if (r) toast(uiTemplate`Đã treo trình duyệt ${a.name} — dùng thoải mái trong cửa sổ Chrome; tài khoản tạm không nhận tác vụ mới. Đóng cửa sổ hoặc bấm Thả trình duyệt khi xong.`, 'success', 6000);
      else b.disabled = false;
    }
    if (act === 'release') {
      b.disabled = true;
      const r = await accountAction(id, 'release_browser');
      if (r) toast(uiTemplate`Đã thả trình duyệt ${a.name} — tài khoản nhận tác vụ lại bình thường`, 'success', 3000);
      else b.disabled = false;
    }
    if (act === 'cookie') UI.cookieModal(a);
    if (act === 'test_proxy') {
      try { const r = await api('POST', `/api/proxies/${a.proxy_id}/test`); toast(r.ok ? `Proxy OK — IP ${r.ip} (${r.latency_ms} ms)` : uiTemplate`Proxy lỗi: ${r.error}`, r.ok ? 'success' : 'error', 4500); }
      catch (err) { toast(err.message, 'error'); }
    }
    if (act === 'delete' && await confirmDialog(uiTemplate`Xoá tài khoản <b>${esc(a.name)}</b>? (Profile đăng nhập vẫn lưu trong thư mục data)`, { danger: true, ok: uiText('Xoá') })) {
      api('DELETE', `/api/accounts/${id}`).catch((err) => toast(err.message, 'error'));
    }
  });

  // proxies
  $('#btnProxyAdd').onclick = async () => {
    const text = $('#proxyInput').value.trim(); if (!text) return toast(uiText('Chưa nhập proxy'), 'warn');
    try {
      const r = await api('POST', '/api/proxies', { text });
      if (r.added > 0) $('#proxyInput').value = '';
      const parts = [uiTemplate`Đã thêm ${r.added} proxy`];
      if (r.duplicates) parts.push(uiTemplate`bỏ qua ${r.duplicates} trùng`);
      if (r.invalid) {
        const firstErr = r.errors?.[0] ? ` (dòng ${r.errors[0].line}: ${r.errors[0].reason})` : '';
        parts.push(uiTemplate`${r.invalid} sai định dạng${firstErr}`);
      }
      toast(parts.join(', '), r.added === 0 ? 'warn' : (r.invalid || r.duplicates) ? 'warn' : 'success', r.invalid ? 6000 : 3500);
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#btnProxyTestAll').onclick = () => {
    if (!S.proxies.length) return toast(uiText('Chưa có proxy để kiểm tra'), 'warn');
    api('POST', '/api/proxies/action', { action: 'test_all' })
      .then(() => toast(uiText('Đang kiểm tra tất cả proxy…'), 'info'))
      .catch((e) => toast(e.message, 'error'));
  };
  $('#btnProxyAssign').onclick = () => {
    if (!S.proxies.length) return toast(uiText('Chưa có proxy để gán'), 'warn');
    openModal({
      title: uiText('Tự gán proxy cho tài khoản'),
      icon: 'link',
      body: `<p style="margin:0;color:var(--text-2)">${esc(uiText('Chọn cách gán proxy xoay vòng cho danh sách tài khoản:'))}</p>`,
      foot: [
        { label: uiText('Huỷ'), cls: 'ghost' },
        {
          label: uiText('Chỉ TK chưa có'),
          cls: 'primary-alt',
          onClick: async () => {
            await api('POST', '/api/proxies/action', { action: 'auto_assign', only_empty: true });
            toast(uiText('Đã gán proxy cho các tài khoản chưa có proxy'), 'success');
          },
        },
        {
          label: uiText('Gán lại tất cả'),
          cls: 'primary',
          onClick: async () => {
            await api('POST', '/api/proxies/action', { action: 'auto_assign', only_empty: false });
            toast(uiText('Đã gán lại proxy xoay vòng cho tất cả tài khoản'), 'success');
          },
        },
      ],
    });
  };
  $('#btnProxyUnassign').onclick = async () => {
    if (await confirmDialog(uiText('Gỡ proxy khỏi tất cả tài khoản?'), { ok: uiText('Gỡ') })) {
      api('POST', '/api/proxies/action', { action: 'unassign_all' })
        .then(() => toast(uiText('Đã gỡ proxy khỏi tất cả tài khoản'), 'success'))
        .catch((e) => toast(e.message, 'error'));
    }
  };
  $('#btnProxyDelDead').onclick = async () => {
    const deadCount = S.proxies.filter((p) => p.status === 'dead').length;
    if (!deadCount) return toast(uiText('Không có proxy chết nào'), 'info');
    if (!await confirmDialog(uiTemplate`Xoá ${deadCount} proxy chết? Tài khoản đang dùng sẽ chuyển về không proxy.`, { danger: true, ok: uiText('Xoá proxy chết') })) return;
    api('POST', '/api/proxies/action', { action: 'delete_dead' })
      .then((r) => toast(uiTemplate`Đã xoá ${r.deleted ?? deadCount} proxy chết`, 'success'))
      .catch((e) => toast(e.message, 'error'));
  };
  $('#proxyBody').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-px]'); if (!b) return;
    const id = +b.closest('[data-pid]').dataset.pid;
    if (b.dataset.px === 'test') {
      try { const r = await api('POST', `/api/proxies/${id}/test`); toast(r.ok ? `OK — IP ${r.ip} (${r.latency_ms} ms)` : uiTemplate`Lỗi: ${r.error}`, r.ok ? 'success' : 'error', 4500); }
      catch (err) { toast(err.message, 'error'); }
    }
    if (b.dataset.px === 'delete' && await confirmDialog(uiText('Xoá proxy này? Tài khoản đang dùng sẽ chuyển về không proxy.'), { danger: true, ok: uiText('Xoá') })) {
      api('DELETE', `/api/proxies/${id}`)
        .then(() => toast(uiText('Đã xoá proxy'), 'success'))
        .catch((err) => toast(err.message, 'error'));
    }
  });

  // settings
  $('#btnUiLanguage').onclick = () => {
    showPage('settings');
    selectSettingsTab('general');
    $('#uiLanguageCard').scrollIntoView({ block: 'center', behavior: 'smooth' });
    $('#uiLanguageSelect').focus({ preventScroll: true });
  };
  $$('#settingsNav .settings-nav-item').forEach((b) => {
    b.onclick = () => selectSettingsTab(b.dataset.stab);
  });
  $('#settingsSearch')?.addEventListener('input', (e) => filterSettings(e.target.value));
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && $('#page-settings')?.classList.contains('active')) {
      e.preventDefault();
      $('#settingsSearch')?.focus();
      $('#settingsSearch')?.select();
    }
  });
  $$('#settingsForm .settings-seg[data-seg-for]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-val]');
      if (!b) return;
      const sel = $(`#settingsForm [data-s="${seg.dataset.segFor}"]`);
      if (!sel) return;
      sel.value = b.dataset.val;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      syncSettingsControls();
    });
  });
  $$('#promptTabs .prompt-tab').forEach((b) => {
    b.onclick = () => {
      $$('#promptTabs .prompt-tab').forEach((x) => x.classList.toggle('on', x === b));
      $$('#promptPanels .prompt-panel').forEach((p) => p.classList.toggle('on', p.dataset.ppanel === b.dataset.ptab));
    };
  });
  $$('#page-settings .var-chip[data-insert-var]').forEach((chip) => {
    chip.onclick = () => {
      const ta = $('#promptPanels .prompt-panel.on textarea');
      if (!ta) return;
      const token = chip.dataset.insertVar || '';
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + token + ta.value.slice(end);
      ta.focus();
      ta.setSelectionRange(start + token.length, start + token.length);
      syncSettingsControls();
    };
  });
  $('#settingsForm')?.addEventListener('input', syncSettingsControls);
  $('#settingsForm')?.addEventListener('change', syncSettingsControls);
  $('#btnSettingsSaveFloat')?.addEventListener('click', () => $('#btnSettingsSave')?.click());
  $('#btnSettingsDiscard')?.addEventListener('click', () => {
    fillSettings();
    toast(uiText('Đã hoàn tác thay đổi chưa lưu'), 'info', 2000);
  });
  $('#btnSettingsSave').onclick = async () => {
    try {
      S.settings = await api('PUT', '/api/settings', collectSettings());
      if ((S.settings.ui_language || 'vi') !== MuseI18n.language) {
        persistDraft();
        window.location.reload();
        return;
      }
      fillSettings();
      toast(uiText('Đã lưu cài đặt'), 'success');
    }
    catch (e) { toast(e.message, 'error'); }
  };
  $('#btnSettingsReset').onclick = () => { Object.entries(S.defaults).forEach(([k, v]) => { const el = $(`[data-s="${k}"]`); if (el) el.value = v; }); syncSettingsControls(); toast(uiText('Đã điền lại mẫu mặc định — bấm Lưu để áp dụng'), 'info'); };
  // Kho giọng Muse (thay thế VoiceTube)
  const syncBtn = $('#btnMuseVoiceSync');
  if (syncBtn) syncBtn.onclick = async () => {
    syncBtn.disabled = true;
    const info = $('#vtInfo');
    if (info) info.textContent = uiText('Đang đồng bộ kho giọng từ Muse (khoảng 10 giây)…');
    try {
      const r = await api('POST', '/api/muse/voices/status', { sync: true });
      vtInfo(r); FM.vtVoices = null;
      toast(uiTemplate`Đã đồng bộ ${Number(r.voice_count || 0).toLocaleString(MuseI18n.locale)} giọng từ Muse`, 'success', 3500);
    } catch (e) { toast(e.message, 'error', 6000); }
    finally { syncBtn.disabled = false; }
  };
  // Studio Voice Picker (Người 1 & Người 2)
  if ($('#btnStudioVoicePick')) $('#btnStudioVoicePick').onclick = () => openStudioVoicePicker(1);
  if ($('#btnStudioVoicePreview')) $('#btnStudioVoicePreview').onclick = (e) => playMuseVoiceSample(S.studioVoice, $('#studioVoiceAudio'), e.currentTarget);
  if ($('#btnStudioVoiceClear')) $('#btnStudioVoiceClear').onclick = () => { S.studioVoice = null; store.set('studioVoice', null); renderStudioVoice(); };
  if ($('#btnStudioVoice2Pick')) $('#btnStudioVoice2Pick').onclick = () => openStudioVoicePicker(2);
  if ($('#btnStudioVoice2Preview')) $('#btnStudioVoice2Preview').onclick = (e) => playMuseVoiceSample(S.studioVoice2, $('#studioVoice2Audio'), e.currentTarget);
  if ($('#btnStudioVoice2Clear')) $('#btnStudioVoice2Clear').onclick = () => { S.studioVoice2 = null; store.set('studioVoice2', null); renderStudioVoice2(); };
  renderStudioVoice();
  renderStudioVoice2();
  if ($('#audioModeSeg')) $('#audioModeSeg').onclick = (e) => {
    const b = e.target.closest('[data-amode]');
    if (b) setAudioMode(b.dataset.amode);
  };
  if ($('#audioSplitLines')) $('#audioSplitLines').onchange = () => updateAudioPromptSummary();
  if ($('#audioPauseChips')) {
    const curPause = getAudioPauseMs();
    $$('#audioPauseChips button').forEach((b) => b.classList.toggle('on', +b.dataset.pause === curPause));
    $('#audioPauseChips').onclick = (e) => {
      const b = e.target.closest('[data-pause]');
      if (!b) return;
      S.audioPauseMs = +b.dataset.pause;
      store.set('audioPauseMs', S.audioPauseMs);
      $$('#audioPauseChips button').forEach((x) => x.classList.toggle('on', x === b));
    };
  }
  $('#promptInput')?.addEventListener('input', () => { if (S.mode === 'audio') updateAudioPromptSummary(); });
  $('#btnSpAffSave').onclick = async () => {
    const app_id = $('#spAffApp').value.trim(), secret = $('#spAffSecret').value.trim();
    if (!app_id || !secret) return toast(uiText('Nhập đủ AppID và Secret Shopee Affiliate'), 'warn');
    try {
      const r = await api('POST', '/api/shopee-aff', { app_id, secret });
      $('#spAffApp').value = ''; $('#spAffSecret').value = ''; spAffInfo(r);
      toast(uiText('Đã lưu khoá Shopee Affiliate — dán link sản phẩm là tool tự lấy'), 'success', 3500);
    } catch (e) { toast(e.message, 'error', 7000); }
  };
  const mcpOnEl = $('#mcpOn');
  if (mcpOnEl) mcpOnEl.onchange = async (e) => {
    try {
      mcpInfo(await api('POST', '/api/mcp', { enabled: e.target.checked }));
      loadPlugins();
      toast(e.target.checked ? uiText('Đã bật kết nối MCP — copy lệnh bên dưới vào Claude Code / Codex / Antigravity') : uiText('Đã tắt kết nối MCP'), 'success', 4000);
    } catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'error'); }
  };
  const mcpRotEl = $('#btnMcpRotate');
  if (mcpRotEl) mcpRotEl.onclick = async () => {
    if (!await confirmDialog(uiText('Tạo mã kết nối mới? AI đang dùng mã cũ phải cài lại lệnh mới.'), { ok: uiText('Đổi mã') })) return;
    try { mcpInfo(await api('POST', '/api/mcp', { rotate: true })); toast(uiText('Đã đổi mã — copy lại lệnh cài'), 'success'); } catch (err) { toast(err.message, 'error'); }
  };
  $$('[data-mcpcopy]').forEach((b) => { b.onclick = async () => {
    const v = $('#' + b.dataset.mcpcopy)?.value || '';
    try { await navigator.clipboard.writeText(v); toast(uiText('Đã copy'), 'success', 1500); } catch { toast(uiText('Không copy được — bôi đen rồi Ctrl+C'), 'warn'); }
  }; });
  $('#btnSpAffDel').onclick = async () => {
    if (!await confirmDialog(uiText('Xoá khoá Shopee Affiliate khỏi máy này?'), { danger: true, ok: uiText('Xoá') })) return;
    try { spAffInfo(await api('POST', '/api/shopee-aff', {})); toast(uiText('Đã xoá khoá Shopee Affiliate'), 'success'); } catch (e) { toast(e.message, 'error'); }
  };
  $('#btnPickFolder').onclick = async (ev) => {
    const btn = ev.currentTarget;
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;
    try {
      const r = await api('POST', '/api/pick_folder');
      if (r && r.path) $('[data-s="output_dir"]').value = r.path;
    } catch {
      toast(uiText('Không mở được hộp chọn thư mục — hãy dán đường dẫn vào ô'), 'warn');
    } finally {
      if (btn) btn.disabled = false;
    }
  };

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
init();
