/* =====================================================================
   1.11.0 — Lồng tiếng video có sẵn sang ngôn ngữ khác (tab "Lồng tiếng")
   Dùng chung tiện ích của app.js ($, api, esc, ic, uiText, uiTemplate, toast, openModal, openPath, S, store).
   ===================================================================== */
'use strict';

const DB = {
  list: [],
  langs: [],
  maxLangs: 8,
  cur: store.get('dubCur', null),
  data: null,
  lang: '',
  voices: {},
  picking: false,
  search: '',
  abMode: 'orig',
  ccOn: true,
  rate: 1,
  activeLineId: null,
  viewMode: 'focus',
  zoom: 1,
  showAllLangs: false,
  advOpen: false,
  editSpkId: null,
  curTime: 0,
  mediaDur: 0,
  lineAudio: null,
};

const DB_STATUS = {
  new: uiText('Mới tạo'),
  analyzing: uiText('Đang tách tiếng'),
  analyzed: uiText('Đã tách câu'),
  transcribing: uiText('Đang nghe lời'),
  heard: uiText('Đã có lời gốc'),
  translating: uiText('Đang dịch'),
  translated: uiText('Đã dịch'),
  voicing: uiText('Đang đọc giọng'),
  voiced: uiText('Đã có giọng'),
  rendering: uiText('Đang xuất video'),
  done: uiText('Hoàn thành'),
  error: uiText('Lỗi'),
  stopped: uiText('Đã dừng'),
};

let dbTimer = null;

const dbClock = (t) => {
  t = Math.max(0, +t || 0);
  const m = Math.floor(t / 60);
  const s = Math.floor(t - m * 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const dbLangLabel = (code) => (DB.langs.find((x) => x.id === code) || { label: code }).label;

function dbTotalDuration() {
  const d = DB.data;
  const fromData = d ? (+d.duration || 0) : 0;
  const fromLines = d && d.lines && d.lines.length ? Math.max(...d.lines.map((x) => +x.end || 0)) : 0;
  return Math.max(DB.mediaDur || 0, fromData, fromLines, 1);
}

function dbEditing() {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest('#dbMain') && a.matches('input, textarea, select'));
}

function dbReloadSoon(ms = 600) {
  if (S.page !== 'dub' || !DB.cur) return;
  clearTimeout(dbTimer);
  dbTimer = setTimeout(() => { if (dbEditing()) dbReloadSoon(2000); else loadDubDetail(); }, ms);
}

function dbStopLineAudio() {
  if (DB.lineAudio) {
    try { DB.lineAudio.pause(); } catch {}
    DB.lineAudio = null;
  }
}

async function loadDub() {
  try {
    const r = await api('GET', '/api/dub');
    DB.list = r.projects || [];
    DB.langs = r.langs || [];
    DB.maxLangs = r.max_langs || 8;
    if (DB.cur && !DB.list.some((p) => p.id === DB.cur)) DB.cur = DB.list[0]?.id || null;
    if (!DB.cur && DB.list.length) DB.cur = DB.list[0].id;
  } catch (e) {
    toast(e.message, 'error');
  }
  renderDubList();
  if (typeof vtEnsure === 'function') vtEnsure(() => renderDubRight());
  if (DB.cur) await loadDubDetail(); else renderDubMain();
}

async function loadDubDetail() {
  if (!DB.cur) { renderDubMain(); return; }
  try {
    DB.data = await api('GET', `/api/dub/${DB.cur}`);
  } catch (e) {
    DB.data = null;
    toast(e.message, 'error');
  }
  if (DB.data) {
    const targets = DB.data.settings.targets || [];
    if (!targets.includes(DB.lang)) DB.lang = targets[0] || '';
    const lines = DB.data.lines || [];
    if (!lines.some((x) => x.id === DB.activeLineId)) DB.activeLineId = lines[0]?.id || null;
    if (DB.abMode === 'dub' && !(DB.data.outputs && DB.data.outputs[DB.lang] && DB.data.outputs[DB.lang].url)) {
      DB.abMode = 'orig';
    }
    DB.mediaDur = +DB.data.duration || 0;
  }
  renderDubMain();
}

function onDubProject(p) {
  if (!p) return;
  const i = DB.list.findIndex((x) => x.id === p.id);
  if (i >= 0) DB.list[i] = p; else DB.list.unshift(p);
  if (S.page !== 'dub') return;
  renderDubList();
  if (p.id === DB.cur) {
    if (DB.data) {
      Object.assign(DB.data, { status: p.status, message: p.message, progress: p.progress, busy: p.busy });
      renderDubHead(true);
      renderDubRight();
    }
    dbReloadSoon(['analyzing', 'transcribing', 'translating', 'voicing', 'rendering'].includes(p.status) ? 2000 : 300);
  }
}

function renderDubList() {
  const box = $('#dbList');
  if (!box) return;
  const q = DB.search.trim().toLowerCase();
  const filtered = q ? DB.list.filter((p) => String(p.name || '').toLowerCase().includes(q)) : DB.list;
  const listHtml = filtered.length
    ? filtered.map((p) => {
      const dur = p.duration ? dbClock(p.duration) : '--:--';
      const targets = (p.targets || []).map((x) => x.toUpperCase()).join(', ');
      const meta = p.lines
        ? uiTemplate`${p.speakers || 0} nhân vật${targets ? ` · ${targets}` : ''}`
        : (targets || uiText('chưa tách tiếng'));
      const stCls = p.status === 'done' ? 'ok' : (p.status === 'error' ? 'err' : '');
      return `<button class="db-proj-item ${p.id === DB.cur ? 'on' : ''}" data-db="${p.id}">
        <div class="db-proj-thumb">
          ${ic('film')}
          <span>${esc(dur)}</span>
        </div>
        <div class="db-proj-info">
          <b>${esc(p.name)}</b>
          <small>${esc(meta)}</small>
          <span class="sv-st st-${esc(p.status)} ${stCls}">${p.status === 'done' ? ic('check') : ''}${esc(DB_STATUS[p.status] || p.status)}${p.busy ? ' …' : ''}</span>
        </div>
      </button>`;
    }).join('')
    : uiTemplate`<div class="sv-list-empty">${ic('mic')}<small>${q ? uiText('Không tìm thấy dự án') : uiText('Chưa có dự án lồng tiếng')}</small></div>`;

  const existingItems = box.querySelector('#dbProjItems');
  if (existingItems) {
    existingItems.innerHTML = listHtml;
    return;
  }
  box.innerHTML = uiTemplate`
    <div class="db-side-head">
      <div class="db-side-title">${ic('folder')}<b>Dự án của tôi</b></div>
      <button type="button" class="icon-btn sm" data-dbnew title="Chọn video mới">${ic('plus')}</button>
    </div>
    <div class="db-side-search">
      ${ic('search')}
      <input class="input xs" id="dbSearch" type="search" value="${esc(DB.search)}" placeholder="Tìm dự án...">
    </div>
    <div class="db-proj-items" id="dbProjItems">${listHtml}</div>`;
}

function dbAvatarText(s, idx) {
  const raw = String((s && s.name) || '').trim();
  if (!raw) return `S${idx + 1}`;
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return raw.slice(0, 2).toUpperCase();
}

function dbSpeakerSummary(s) {
  const bits = [];
  if (s.gender === 'male') bits.push(uiText('Nam'));
  else if (s.gender === 'female') bits.push(uiText('Nữ'));
  if (s.age !== null && s.age !== undefined && s.age !== '') bits.push(`${s.age}t`);
  if (!bits.length) bits.push(uiText('Chưa rõ'));
  if (s.lines) bits.push(uiTemplate`${s.lines} câu`);
  if (s.f0) bits.push(`${Math.round(s.f0)} Hz`);
  return bits.join(' · ');
}

function renderDubMain() {
  const main = $('#dbMain');
  if (!main) return;
  dbStopLineAudio();
  const d = DB.data;
  if (!d) {
    main.innerHTML = uiTemplate`<div class="db-empty card">
      <div class="empty-art">${ic('mic')}</div>
      <h3>Lồng tiếng video sang ngôn ngữ khác</h3>
      <p class="db-empty-lead">Giữ nguyên hình ảnh và nhạc nền — AI tự tách lời thoại, nhận diện từng nhân vật và đọc lại bằng kho giọng Muse cho từng ngôn ngữ.</p>
      <div class="db-dropzone${DB.picking ? ' is-busy' : ''}" data-dbnew role="button" tabindex="0" aria-disabled="${DB.picking ? 'true' : 'false'}">
        ${ic('upload-cloud')}
        <b>Kéo thả video MP4 vào đây hoặc bấm để chọn tệp</b>
        <small class="muted">Hỗ trợ MP4, MOV, WebM, MKV — kể cả video đã chỉnh sửa trong CapCut</small>
      </div>
      <div class="db-steps">
        <div class="db-step"><b>1</b><div><strong>Chọn video MP4</strong><small>Nạp video hoàn thiện; hình ảnh và nhạc nền gốc được giữ nguyên.</small></div></div>
        <div class="db-step"><b>2</b><div><strong>AI tách thoại &amp; nhận diện nhân vật</strong><small>Tự động tách từng câu nói, phân biệt người nói và nghe lời gốc.</small></div></div>
        <div class="db-step"><b>3</b><div><strong>Chọn ngôn ngữ &amp; xuất bản lồng tiếng</strong><small>Gán giọng Muse theo từng nhân vật rồi xuất MP4 riêng cho mỗi ngôn ngữ.</small></div></div>
      </div>
    </div>`;
    return;
  }
  main.innerHTML = `<div class="db-workspace">
    <div class="db-top-split">
      <div class="card db-player-card" id="dbHead"></div>
      <div class="card db-right-card" id="dbRight"></div>
    </div>
    <div class="card db-timeline-card" id="dbLines"></div>
  </div>`;
  renderDubHead();
  renderDubRight();
  renderDubLines();
}

function dbVideoSrcInfo() {
  const d = DB.data || {};
  const srcLang = (d.settings?.src_lang || 'vi').toUpperCase();
  const tgtLang = (DB.lang || (d.settings?.targets || [])[0] || 'en').toUpperCase();
  const out = (d.outputs || {})[DB.lang];
  const origUrl = d.source_url || d.video_url || '';
  const dubUrl = (out && out.url) || '';
  if (DB.abMode === 'dub') {
    return {
      url: dubUrl,
      label: `${uiText('Lồng tiếng')} (${tgtLang})`,
      hasDub: !!dubUrl,
      srcLang,
      tgtLang,
      missingMsg: uiText('Chưa xuất bản lồng tiếng cho ngôn ngữ này — bấm nút Xuất video bên phải để tạo bản xem trước.'),
    };
  }
  return {
    url: origUrl,
    label: `${uiText('Bản gốc')} (${srcLang})`,
    hasDub: !!dubUrl,
    srcLang,
    tgtLang,
    missingMsg: d.src_exists
      ? uiText('Video gốc chưa có đường dẫn xem trước.')
      : uiText('Không tìm thấy file video gốc (đã xoá hoặc di chuyển) — tạo dự án mới.'),
  };
}

function dbCurrentSubText(timeSec) {
  const d = DB.data;
  if (!d || !DB.ccOn) return '';
  const lines = d.lines || [];
  if (!lines.length) return '';
  const hit = lines.find((x) => {
    const start = +x.start || 0;
    const end = Math.max(+x.end || start, start + 0.6);
    return timeSec >= start && timeSec <= end;
  });
  if (!hit) return '';
  if (DB.abMode === 'dub' && DB.lang) {
    return (hit.tr && hit.tr[DB.lang]) || hit.text || '';
  }
  return hit.text || '';
}

function dbSyncPlayheadUI(timeSec) {
  DB.curTime = Math.max(0, +timeSec || 0);
  const dur = dbTotalDuration();
  const pct = Math.min(100, Math.max(0, (DB.curTime / dur) * 100));
  const seek = $('#dbSeek');
  if (seek && document.activeElement !== seek) seek.value = String(Math.round(pct * 10));
  const tm = $('#dbTime');
  if (tm) tm.textContent = `${dbClock(DB.curTime)} / ${dbClock(dur)}`;
  const ph = $('#dbPlayhead');
  if (ph) {
    ph.style.left = `${pct}%`;
    const cap = ph.querySelector('span');
    if (cap) cap.textContent = dbClock(DB.curTime);
  }
  const sub = $('#dbVideoSub');
  if (sub) {
    const txt = dbCurrentSubText(DB.curTime);
    sub.textContent = txt;
    sub.hidden = !txt;
  }
}

function dbBindVideo() {
  const v = $('#dbVideo');
  if (!v) return;
  v.playbackRate = DB.rate || 1;
  v.addEventListener('loadedmetadata', () => {
    if (isFinite(v.duration) && v.duration > 0) {
      DB.mediaDur = v.duration;
      dbSyncPlayheadUI(v.currentTime || 0);
      renderDubTimelineTracksOnly();
    }
  });
  v.addEventListener('timeupdate', () => {
    dbSyncPlayheadUI(v.currentTime || 0);
    const lines = (DB.data && DB.data.lines) || [];
    const hit = lines.find((x) => v.currentTime >= (+x.start || 0) && v.currentTime <= (+x.end || 0));
    if (hit && hit.id !== DB.activeLineId && !dbEditing()) {
      DB.activeLineId = hit.id;
      dbHighlightActiveLine();
    }
  });
  v.addEventListener('play', () => {
    const btn = $('#dbPlayBtn');
    if (btn) btn.innerHTML = ic('square');
  });
  v.addEventListener('pause', () => {
    const btn = $('#dbPlayBtn');
    if (btn) btn.innerHTML = ic('play');
  });
  v.addEventListener('error', () => {
    const errBox = $('#dbVideoErr');
    if (errBox) errBox.hidden = false;
  });
}

function renderDubHead(statusOnly = false) {
  const d = DB.data;
  const box = $('#dbHead');
  if (!d || !box) return;
  const live = !!d.busy;
  const pct = d.status === 'done' ? 100 : Math.round(d.progress || 0);
  const heard = d.heard || 0;
  const lineCount = (d.lines || []).length;
  const outs = Object.entries(d.outputs || {});
  const srcInfo = dbVideoSrcInfo();
  const dur = dbTotalDuration();
  const bgPct = Math.round((d.settings.bg_volume ?? 1) * 100);

  const steps = [
    ['analyze', uiText('Tách tiếng'), 'scissors', lineCount > 0, d.status === 'analyzing', uiText('Tìm câu nói, nhận ra người nói, tách lời thoại khỏi nhạc nền'), true],
    ['transcribe', uiText('Nghe lời'), 'captions', heard > 0, d.status === 'transcribing', uiText('Nghe ra lời tiếng Việt từng câu (sửa tay được)'), lineCount > 0],
    ['translate', uiText('Dịch'), 'globe', (d.lines || []).some((x) => Object.keys(x.tr || {}).length), d.status === 'translating', uiText('Muse dịch sang các ngôn ngữ đã chọn'), heard > 0],
    ['voice', uiText('Đọc giọng'), 'mic', ['voiced', 'rendering', 'done'].includes(d.status), d.status === 'voicing', uiText('Kho giọng Muse đọc từng câu bằng giọng cố định của nhân vật'), heard > 0],
    ['render', uiText('Xuất video'), 'film', outs.length > 0, d.status === 'rendering', uiText('Ghép giọng mới vào video, giữ hình + nhạc nền'), heard > 0],
  ];
  const stepHtml = steps.map(([act, label, icon, done, active, title, enabled], i) =>
    `<button class="btn sm sv-step pipe-step ${done ? 'fm-done done' : ''} ${active ? 'active' : ''}" data-dbrun="${act}" ${live || !enabled ? 'disabled' : ''} title="${esc(title)}"><b>${done ? ic('check') : i + 1}</b>${ic(icon)}<span>${esc(label)}</span></button>`
  ).join('');

  if (statusOnly && box.querySelector('#dbPipeWrap')) {
    const bar = box.querySelector('#dbProgressBar');
    if (bar) bar.style.width = `${Math.max(live ? 3 : 0, pct)}%`;
    const pw = box.querySelector('#dbPipeWrap');
    if (pw) pw.innerHTML = stepHtml;
    const msg = box.querySelector('#dbStatusMsg');
    if (msg) msg.textContent = uiMessage(d.message) || uiText('Sẵn sàng xử lý từng bước hoặc chạy tất cả.');
    const st = box.querySelector('#dbHeadStatus');
    if (st) {
      st.className = `sv-st st-${esc(d.status)}`;
      st.textContent = DB_STATUS[d.status] || d.status;
    }
    return;
  }

  const subText = dbCurrentSubText(DB.curTime);
  const openTargetPath = DB.abMode === 'dub' && d.outputs && d.outputs[DB.lang]
    ? d.outputs[DB.lang].path
    : (d.source_path || '');

  box.innerHTML = uiTemplate`
    <div class="db-ab-bar">
      <div class="db-ab-seg" role="tablist" aria-label="Chuyển xem bản gốc và bản lồng tiếng">
        <button type="button" class="${DB.abMode === 'orig' ? 'on' : ''}" data-dbab="orig">${ic('video')}<span>Bản gốc (${esc(srcInfo.srcLang)})</span></button>
        <button type="button" class="${DB.abMode === 'dub' ? 'on' : ''}" data-dbab="dub">${ic('mic')}<span>Lồng tiếng (${esc(srcInfo.tgtLang)})</span>${srcInfo.hasDub ? '' : '<em class="db-ab-dot" title="Chưa xuất video"></em>'}</button>
      </div>
      <span class="sv-st st-${esc(d.status)}" id="dbHeadStatus">${esc(DB_STATUS[d.status] || d.status)}</span>
    </div>

    <div class="db-video-stage">
      ${srcInfo.url
        ? `<video id="dbVideo" src="${esc(srcInfo.url)}" preload="metadata" playsinline></video>`
        : `<div class="db-video-placeholder">
            <div class="db-video-ph-icon">${ic(DB.abMode === 'dub' ? 'mic' : 'film')}</div>
            <b>${esc(d.video_name || d.name)}</b>
            <small>${esc(srcInfo.missingMsg)}</small>
            ${DB.abMode === 'dub' ? `<button type="button" class="btn primary-alt sm" data-dbrun="all" ${live ? 'disabled' : ''}>${ic('play')}Chạy &amp; xuất bản lồng tiếng</button>` : ''}
          </div>`}
      <div class="db-video-err" id="dbVideoErr" hidden>
        ${ic('alert')}
        <span>Trình duyệt không giải mã trực tiếp được codec của video này.</span>
        ${openTargetPath ? `<button type="button" class="btn ghost xs" data-dbopen="${esc(openTargetPath)}">${ic('external')}Mở bằng trình phát máy</button>` : ''}
      </div>
      <div class="db-video-sub" id="dbVideoSub" ${subText ? '' : 'hidden'}>${esc(subText)}</div>
    </div>

    <div class="db-controls">
      <input type="range" class="db-seek" id="dbSeek" min="0" max="1000" value="${Math.round((DB.curTime / dur) * 1000)}" aria-label="Tua video">
      <div class="db-ctrl-row">
        <div class="db-ctrl-left">
          <button type="button" class="icon-btn sm" id="dbPlayBtn" title="Phát / Tạm dừng" ${srcInfo.url ? '' : 'disabled'}>${ic('play')}</button>
          <button type="button" class="icon-btn sm" data-dbcue="prev" title="Câu thoại trước" ${lineCount ? '' : 'disabled'}>${ic('chevron-left')}</button>
          <button type="button" class="icon-btn sm" data-dbcue="next" title="Câu thoại tiếp" ${lineCount ? '' : 'disabled'}>${ic('chevron-right')}</button>
          <span class="db-time mono" id="dbTime">${dbClock(DB.curTime)} / ${dbClock(dur)}</span>
        </div>
        <div class="db-ctrl-right">
          <button type="button" class="db-bg-pill" id="dbBgPill" title="Điều chỉnh âm lượng nhạc nền gốc">${ic('music')}<span>Giữ nhạc nền · ${bgPct}%</span></button>
          <select class="input xs select db-rate" id="dbRate" title="Tốc độ phát">
            ${[0.75, 1, 1.25, 1.5].map((r) => `<option value="${r}" ${DB.rate === r ? 'selected' : ''}>${r}x</option>`).join('')}
          </select>
          <button type="button" class="btn ghost xs db-cc-btn ${DB.ccOn ? 'on' : ''}" id="dbCcBtn" title="Bật / tắt phụ đề xem trước">CC</button>
          <button type="button" class="icon-btn sm" id="dbFsBtn" title="Toàn màn hình" ${srcInfo.url ? '' : 'disabled'}>${ic('external')}</button>
        </div>
      </div>
    </div>

    <div class="db-pipe-box">
      <div class="bar db-bar"><i id="dbProgressBar" style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>
      <div class="pipe-stepper db-pipe-compact" id="dbPipeWrap">${stepHtml}</div>
      <div class="db-foot-row">
        <span class="sv-msg" id="dbStatusMsg">${esc(uiMessage(d.message) || uiText('Sẵn sàng xử lý từng bước hoặc chạy tất cả.'))}</span>
        <div class="db-foot-acts">
          ${live ? uiTemplate`<button class="btn danger xs" id="dbStop">${ic('square')}Dừng</button>` : ''}
          ${outs.length ? uiTemplate`<button class="btn ghost xs" data-projdir="${d.project_id}" title="Mở thư mục chứa các video đã xuất">${ic('folder')}Thư mục</button>` : ''}
          <button class="btn ghost xs btn-danger-subtle" id="dbDel" title="Xoá dự án (giữ nguyên video đã xuất)" ${live ? 'disabled' : ''}>${ic('trash')}Xoá</button>
        </div>
      </div>
    </div>`;

  dbBindVideo();
}

function renderDubRight() {
  const d = DB.data;
  const box = $('#dbRight');
  if (!d || !box) return;
  const st = d.settings;
  const live = !!d.busy;
  const targets = st.targets || [];
  const spk = d.speakers || [];
  const lang = DB.lang || targets[0] || '';
  const cast = (d.cast || {})[lang] || {};
  const outs = Object.entries(d.outputs || {});
  const sp = st.speech_provider || 'local';
  const eng = st.script_engine || 'auto';
  const engOpts = [
    ['auto', uiText('Tự động (AI sẵn sàng trên máy)')],
    ['codex', 'Codex CLI'],
    ['claude_cli', 'Claude CLI'],
    ['antigravity_acp', 'Antigravity ACP'],
    ['muse', 'Muse'],
    ['deepseek', 'DeepSeek API'],
    ['chatgpt_api', 'ChatGPT API'],
    ['claude_api', 'Claude API'],
    ['google_ai_studio', 'Google AI Studio'],
  ];

  // Show selected targets + first few available languages, with "+ Thêm" toggle for the rest
  const availLangs = DB.langs.filter((l) => l.id !== st.src_lang);
  const visibleLangs = DB.showAllLangs
    ? availLangs
    : availLangs.filter((l, idx) => targets.includes(l.id) || idx < 3);
  const hiddenCount = Math.max(0, availLangs.length - visibleLangs.length);

  const langChips = visibleLangs.map((l) => {
    const checked = targets.includes(l.id);
    const viewing = l.id === lang;
    return `<label class="db-lang-chip ${checked ? 'on' : ''} ${viewing && checked ? 'viewing' : ''}">
      <input type="checkbox" data-dblang="${l.id}" ${checked ? 'checked' : ''} ${live ? 'disabled' : ''}>
      <span>${esc(l.label)}</span>
      ${checked ? ic('check') : ''}
    </label>`;
  }).join('');

  const spkRows = spk.length
    ? spk.map((s, idx) => {
      const assigned = cast[s.id] || {};
      const genderVal = ['male', 'female'].includes(s.gender) ? s.gender : 'unknown';
      const editing = DB.editSpkId === s.id;
      return `<div class="db-spk-card" data-spk="${esc(s.id)}">
        <div class="db-spk-main">
          <span class="db-avatar" aria-hidden="true">${esc(dbAvatarText(s, idx))}</span>
          <div class="db-spk-ident">
            <div class="db-spk-title-row">
              <b>${esc(s.name || `Người nói ${idx + 1}`)}</b>
              <button type="button" class="icon-btn xs db-spk-edit-btn ${editing ? 'on' : ''}" data-spkedit="${esc(s.id)}" title="Sửa tên, giới tính, tuổi">${ic('pencil')}</button>
            </div>
            <small>${esc(dbSpeakerSummary(s))}</small>
          </div>
          <span class="db-spk-arrow" aria-hidden="true">→</span>
          <div class="db-spk-voice-col">
            <button type="button" class="btn ghost xs db-voice-select-btn" data-spkvoice title="Chọn giọng Muse (${esc(dbLangLabel(lang))})">
              <span>${esc(assigned.name || uiText('Tự chọn giọng'))}</span>
              ${ic('chevron-down')}
            </button>
            <button type="button" class="icon-btn sm db-voice-play-btn" ${assigned.id ? `data-vtsample="${esc(assigned.id)}"` : 'disabled'} title="${assigned.id ? uiText('Nghe thử giọng Muse này') : uiText('Chọn giọng để nghe thử')}">${ic('play')}</button>
          </div>
        </div>
        ${editing ? `<div class="db-spk-editor">
          <input class="input xs" data-spkname value="${esc(s.name || '')}" placeholder="Tên nhân vật">
          <select class="input xs select" data-spkgender>
            <option value="unknown" ${genderVal === 'unknown' ? 'selected' : ''}>Chưa xác định</option>
            <option value="male" ${genderVal === 'male' ? 'selected' : ''}>Nam</option>
            <option value="female" ${genderVal === 'female' ? 'selected' : ''}>Nữ</option>
          </select>
          <input class="input xs num" type="number" min="5" max="90" data-spkage value="${s.age ?? ''}" placeholder="Tuổi">
        </div>` : ''}
      </div>`;
    }).join('')
    : uiTemplate`<div class="db-spk-empty">
        ${ic('users')}
        <span>Bấm <b>Tách tiếng</b> hoặc chạy lồng tiếng để AI nhận diện từng nhân vật.</span>
      </div>`;

  const tgtCodes = targets.map((x) => x.toUpperCase()).join(', ');
  const ctaAction = (d.heard || 0) > 0 && ['voiced', 'done'].includes(d.status) ? 'render' : 'all';
  const ctaLabel = targets.length
    ? (ctaAction === 'render'
      ? uiTemplate`Xuất ${targets.length} video lồng tiếng (${tgtCodes})`
      : uiTemplate`Chạy & xuất ${targets.length} video (${tgtCodes})`)
    : uiText('Chọn ngôn ngữ để xuất video');

  box.innerHTML = uiTemplate`
    <div class="db-right-sec" id="dbSet">
      <div class="db-sec-head">
        <span class="db-sec-title">${ic('globe')}<b>Ngôn ngữ đích</b> <small>(tối đa ${DB.maxLangs})</small></span>
        ${targets.length > 1 ? `<div class="seg seg-sm" id="dbLangSeg">${targets.map((l) => `<button type="button" data-v="${l}" class="${l === lang ? 'on' : ''}">${esc(l.toUpperCase())}</button>`).join('')}</div>` : ''}
      </div>
      <div class="db-lang-chips">
        ${langChips}
        ${hiddenCount > 0 || DB.showAllLangs
          ? `<button type="button" class="db-lang-more" id="dbMoreLangs">${DB.showAllLangs ? uiText('Thu gọn') : uiTemplate`+ Thêm (${hiddenCount})`}</button>`
          : ''}
      </div>
    </div>

    <div class="db-right-sec db-right-spk" id="dbSpk">
      <div class="db-sec-head">
        <span class="db-sec-title">${ic('mic')}<b>Gán giọng nhân vật</b>${lang ? ` <small>· ${esc(dbLangLabel(lang))}</small>` : ''}</span>
      </div>
      <div class="db-spk-list">${spkRows}</div>
    </div>

    <details class="db-adv" id="dbAdv" ${DB.advOpen ? 'open' : ''}>
      <summary>${ic('sliders')}<span>Cài đặt nâng cao &amp; Âm lượng</span><small>${esc(dbLangLabel(st.src_lang))} · Giọng ${Math.round(st.voice_volume * 100)}% · Nền ${Math.round(st.bg_volume * 100)}%</small></summary>
      <div class="db-adv-body">
        <div class="db-adv-grid">
          <label class="field"><span>Lời gốc của video</span><select class="input xs select" id="dbSrc" ${live ? 'disabled' : ''}>${DB.langs.map((l) => `<option value="${l.id}" ${l.id === st.src_lang ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select></label>
          <label class="field"><span>Nghe lời gốc bằng</span><select class="input xs select" id="dbSpeech" ${live ? 'disabled' : ''}>
            <option value="local" ${sp !== 'muse' ? 'selected' : ''}>${esc(uiText('ASR tiếng Việt trên máy'))}</option>
            <option value="muse" ${sp === 'muse' ? 'selected' : ''}>Muse AI</option>
          </select></label>
          <label class="field"><span>AI dịch lời thoại</span><select class="input xs select" id="dbEngine" ${live ? 'disabled' : ''}>${engOpts.map(([id, label]) => `<option value="${id}" ${id === eng ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
        </div>
        <div class="db-adv-sliders">
          <label class="field inline"><span>Âm lượng giọng mới</span><input type="range" min="0.4" max="1.6" step="0.05" id="dbVoiceVol" value="${st.voice_volume}"><span class="mono">${Math.round(st.voice_volume * 100)}%</span></label>
          <label class="field inline"><span>Nhạc nền / tiếng động</span><input type="range" min="0" max="1.6" step="0.05" id="dbBgVol" value="${st.bg_volume}"><span class="mono">${Math.round(st.bg_volume * 100)}%</span></label>
        </div>
        <label class="check"><input type="checkbox" id="dbSubs" ${st.subtitles_file ? 'checked' : ''}><span></span><em>Xuất kèm phụ đề .srt ngôn ngữ mới</em></label>
        <div class="fm-dub">${typeof vtKeyHtml === 'function' ? vtKeyHtml() : ''}</div>
      </div>
    </details>

    <div class="db-right-foot">
      <button type="button" class="btn primary-alt db-cta-full" data-dbrun="${ctaAction}" ${live || !targets.length ? 'disabled' : ''}>
        ${ic('upload')}<span>${ctaLabel}</span>
      </button>
      ${outs.length ? `<div class="db-outs">${outs.map(([l, o]) => `<button type="button" class="chip ok" data-dbopen="${esc(o.path)}" title="${esc(o.name)}">${ic('play')}${esc(dbLangLabel(l))}</button>`).join('')}</div>` : ''}
    </div>`;
}

function dbBuildRulerTicks(dur) {
  const step = dur <= 30 ? 5 : (dur <= 120 ? 10 : (dur <= 300 ? 30 : 60));
  const ticks = [];
  for (let t = 0; t <= dur; t += step) {
    ticks.push({ t, pct: (t / dur) * 100 });
  }
  if (ticks.length && dur - ticks[ticks.length - 1].t > step * 0.4) {
    ticks.push({ t: dur, pct: 100 });
  }
  return ticks;
}

function dbTimelineTracksHtml() {
  const d = DB.data;
  if (!d) return '';
  const lines = d.lines || [];
  const lang = DB.lang;
  const dur = dbTotalDuration();
  const ticks = dbBuildRulerTicks(dur);
  const srcLang = (d.settings.src_lang || 'vi').toUpperCase();
  const bgPct = Math.round((d.settings.bg_volume ?? 1) * 100);
  const playheadPct = Math.min(100, Math.max(0, (DB.curTime / dur) * 100));

  const origBlocks = lines.map((x) => {
    const left = Math.max(0, ((+x.start || 0) / dur) * 100);
    const width = Math.max(0.8, (((+x.end || 0) - (+x.start || 0)) / dur) * 100);
    const active = x.id === DB.activeLineId;
    return `<button type="button" class="db-tl-seg seg-orig ${active ? 'on' : ''}" data-selectline="${x.id}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%" title="#${x.id} ${dbClock(x.start)}–${dbClock(x.end)}: ${esc(x.text || '')}"></button>`;
  }).join('');

  const dubBlocks = lines.map((x) => {
    const left = Math.max(0, ((+x.start || 0) / dur) * 100);
    const width = Math.max(0.8, (((+x.end || 0) - (+x.start || 0)) / dur) * 100);
    const active = x.id === DB.activeLineId;
    const hasTr = !!(lang && x.tr && (x.tr[lang] || '').trim());
    const hasAudio = !!(lang && x.audio_urls && x.audio_urls[lang]);
    const stCls = hasAudio ? 'ready' : (hasTr ? 'tr' : 'pending');
    return `<button type="button" class="db-tl-seg seg-dub ${stCls} ${active ? 'on' : ''}" data-selectline="${x.id}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%" title="#${x.id} (${esc(lang ? lang.toUpperCase() : '')}): ${esc((x.tr && x.tr[lang]) || '')}"></button>`;
  }).join('');

  return `<div class="db-tl-scroll">
    <div class="db-tl-canvas" style="width:${Math.round(DB.zoom * 100)}%">
      <div class="db-tl-ruler" id="dbRuler">
        <div class="db-tl-label-col"></div>
        <div class="db-tl-track-col db-ruler-track" data-tlseek>
          ${ticks.map((tk) => `<span class="db-tick" style="left:${tk.pct.toFixed(2)}%">${dbClock(tk.t)}</span>`).join('')}
        </div>
      </div>

      <div class="db-tl-lanes">
        <div class="db-tl-lane">
          <div class="db-tl-label-col"><span class="db-lane-tag tag-bg">${ic('music')}Nhạc nền (${bgPct}%)</span></div>
          <div class="db-tl-track-col db-lane-bg" data-tlseek>
            <div class="db-wave-strip wave-bg"></div>
          </div>
        </div>

        <div class="db-tl-lane">
          <div class="db-tl-label-col"><span class="db-lane-tag tag-orig">${ic('captions')}Thoại gốc (${esc(srcLang)})</span></div>
          <div class="db-tl-track-col db-lane-orig" data-tlseek>
            <div class="db-lane-rail"></div>
            ${origBlocks}
          </div>
        </div>

        <div class="db-tl-lane">
          <div class="db-tl-label-col"><span class="db-lane-tag tag-dub">${ic('mic')}Lồng tiếng (${esc(lang ? lang.toUpperCase() : '—')})</span></div>
          <div class="db-tl-track-col db-lane-dub" data-tlseek>
            <div class="db-lane-rail"></div>
            ${dubBlocks}
          </div>
        </div>

        <div class="db-playhead-overlay">
          <div class="db-tl-label-col"></div>
          <div class="db-tl-track-col">
            <div class="db-playhead" id="dbPlayhead" style="left:${playheadPct.toFixed(2)}%"><span>${dbClock(DB.curTime)}</span></div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function renderDubTimelineTracksOnly() {
  const wrap = $('#dbTlTracks');
  if (wrap) wrap.innerHTML = dbTimelineTracksHtml();
}

function dbHighlightActiveLine() {
  const linesBox = $('#dbLines');
  if (!linesBox) return;
  linesBox.querySelectorAll('[data-selectline]').forEach((el) => {
    el.classList.toggle('on', +el.dataset.selectline === DB.activeLineId);
  });
  if (DB.viewMode === 'focus') {
    const ed = $('#dbFocusEditor');
    if (ed) ed.innerHTML = dbFocusEditorHtml();
  }
}

function dbFocusEditorHtml() {
  const d = DB.data;
  const lines = (d && d.lines) || [];
  if (!lines.length) {
    return uiTemplate`<div class="db-editor-empty">Chưa có câu thoại nào — bấm bước <b>1 · Tách tiếng</b> để AI nhận diện thoại và thời gian.</div>`;
  }
  const idx = Math.max(0, lines.findIndex((x) => x.id === DB.activeLineId));
  const x = lines[idx] || lines[0];
  if (x && x.id !== DB.activeLineId) DB.activeLineId = x.id;
  const lang = DB.lang;
  const srcLang = (d.settings.src_lang || 'vi').toUpperCase();
  const tgtLang = (lang || 'en').toUpperCase();
  const names = Object.fromEntries((d.speakers || []).map((s) => [s.id, s.name]));
  const audioUrl = lang && x.audio_urls ? x.audio_urls[lang] : '';

  return `<div class="db-focus-editor" data-line="${x.id}">
    <div class="db-focus-nav">
      <div class="db-focus-idx">
        <b>#${idx + 1}</b>
        <small>${idx + 1} / ${lines.length}</small>
      </div>
      <div class="db-focus-arrows">
        <button type="button" class="icon-btn xs" data-dbcue="prev" ${idx <= 0 ? 'disabled' : ''} title="Câu trước">${ic('chevron-left')}</button>
        <button type="button" class="icon-btn xs" data-dbcue="next" ${idx >= lines.length - 1 ? 'disabled' : ''} title="Câu tiếp">${ic('chevron-right')}</button>
      </div>
      <select class="input xs select db-focus-spk" data-linespk title="Người nói của câu này">
        ${(d.speakers || []).map((s) => `<option value="${esc(s.id)}" ${s.id === x.speaker ? 'selected' : ''}>${esc(names[s.id] || s.id)}</option>`).join('')}
      </select>
      ${audioUrl ? `<button type="button" class="btn ghost xs db-line-play" data-playline="${esc(audioUrl)}" title="Nghe thử giọng lồng tiếng câu này">${ic('play')}Nghe câu</button>` : ''}
    </div>

    <div class="db-focus-pane">
      <div class="db-focus-pane-head">
        <span class="db-lang-badge badge-orig">${esc(srcLang)}</span>
        <span class="mono muted">${dbClock(x.start)} – ${dbClock(x.end)}</span>
      </div>
      <input class="input sm" data-linetext value="${esc(x.text || '')}" placeholder="${esc(uiText('Chưa nghe ra lời — gõ tay hoặc để trống để giữ tiếng gốc'))}">
    </div>

    <span class="db-focus-swap" aria-hidden="true">↔</span>

    <div class="db-focus-pane">
      <div class="db-focus-pane-head">
        <span class="db-lang-badge badge-dub">${esc(tgtLang)}</span>
        <span class="mono muted">${dbClock(x.start)} – ${dbClock(x.end)}</span>
      </div>
      ${lang
        ? `<input class="input sm" data-linetr value="${esc((x.tr || {})[lang] || '')}" placeholder="${esc(uiText('Bản dịch'))} ${esc(tgtLang)}">`
        : `<input class="input sm" disabled placeholder="${esc(uiText('Chọn ngôn ngữ đích ở cột phải'))}">`}
    </div>
  </div>`;
}

function renderDubLines() {
  const d = DB.data;
  const box = $('#dbLines');
  if (!d || !box) return;
  const lines = d.lines || [];
  const lang = DB.lang;
  const names = Object.fromEntries((d.speakers || []).map((s) => [s.id, s.name]));

  const listHtml = lines.length
    ? `<div class="db-lines">${lines.map((x) => {
      const audioUrl = lang && x.audio_urls ? x.audio_urls[lang] : '';
      return `<div class="db-line ${x.id === DB.activeLineId ? 'on' : ''}" data-line="${x.id}">
        <button type="button" class="db-line-time mono" data-selectline="${x.id}" title="Tua video tới câu này">${dbClock(x.start)}</button>
        <select class="input xs select" data-linespk>${(d.speakers || []).map((s) => `<option value="${esc(s.id)}" ${s.id === x.speaker ? 'selected' : ''}>${esc(names[s.id] || s.id)}</option>`).join('')}</select>
        <input class="input xs" data-linetext value="${esc(x.text || '')}" placeholder="${esc(uiText('(chưa nghe ra lời — gõ tay hoặc để trống = giữ tiếng gốc)'))}">
        ${lang ? `<input class="input xs" data-linetr value="${esc((x.tr || {})[lang] || '')}" placeholder="${esc(uiText('bản dịch'))} ${esc(lang.toUpperCase())}">` : ''}
        ${audioUrl ? `<button type="button" class="icon-btn xs" data-playline="${esc(audioUrl)}" title="Nghe thử câu này">${ic('play')}</button>` : '<span class="db-line-play-sp"></span>'}
      </div>`;
    }).join('')}</div>`
    : uiTemplate`<div class="db-editor-empty">Chưa có câu thoại nào — bấm bước <b>1 · Tách tiếng</b>.</div>`;

  box.innerHTML = uiTemplate`
    <div class="db-tl-head">
      <div class="db-tl-title">
        ${ic('sliders')}
        <b>Rãnh âm thanh &amp; Lời thoại</b>
        <small>${lines.length} câu${lang ? uiTemplate` · đang xem ${esc(dbLangLabel(lang))}` : ''}</small>
      </div>
      <div class="db-tl-tools">
        <label class="db-zoom-ctl" title="Phóng to / thu nhỏ dòng thời gian">
          ${ic('search')}
          <input type="range" id="dbZoom" min="1" max="3" step="0.25" value="${DB.zoom}">
          <span class="mono">${DB.zoom.toFixed(1)}x</span>
        </label>
        <div class="seg seg-sm" id="dbViewSeg">
          <button type="button" data-dbview="focus" class="${DB.viewMode === 'focus' ? 'on' : ''}">${ic('captions')}Tập trung</button>
          <button type="button" data-dbview="list" class="${DB.viewMode === 'list' ? 'on' : ''}">${ic('list-ordered')}Danh sách</button>
        </div>
      </div>
    </div>
    <div id="dbTlTracks">${dbTimelineTracksHtml()}</div>
    <div id="dbFocusEditor">${DB.viewMode === 'focus' ? dbFocusEditorHtml() : listHtml}</div>`;
}

function dbSeekTo(sec) {
  const dur = dbTotalDuration();
  const target = Math.max(0, Math.min(dur, +sec || 0));
  DB.curTime = target;
  const v = $('#dbVideo');
  if (v && isFinite(v.duration) && v.duration > 0) {
    v.currentTime = Math.min(v.duration, target);
  }
  dbSyncPlayheadUI(target);
}

function dbSelectLine(lineId, seek = true) {
  const lines = (DB.data && DB.data.lines) || [];
  const line = lines.find((x) => x.id === lineId);
  if (!line) return;
  DB.activeLineId = line.id;
  if (seek) dbSeekTo(line.start || 0);
  dbHighlightActiveLine();
}

function dbStepCue(dir) {
  const lines = (DB.data && DB.data.lines) || [];
  if (!lines.length) return;
  const idx = lines.findIndex((x) => x.id === DB.activeLineId);
  const next = idx < 0 ? 0 : Math.max(0, Math.min(lines.length - 1, idx + dir));
  dbSelectLine(lines[next].id, true);
}

async function dubSave(patch) {
  try {
    DB.data = await api('POST', `/api/dub/${DB.cur}/settings`, patch);
    if (DB.data && !DB.data.settings.targets.includes(DB.lang)) {
      DB.lang = DB.data.settings.targets[0] || '';
    }
    renderDubMain();
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function dubPickVoice(spk) {
  const lang = DB.lang || 'en';
  const d = DB.data || {};
  const cast = (d.cast || {})[lang] || {};
  const spkObj = (d.speakers || []).find((x) => String(x.id) === String(spk)) || { name: spk };
  const currentId = (cast[spk] || {}).id || '';
  const genderLabel = spkObj.gender === 'male' ? uiText('Nam') : spkObj.gender === 'female' ? uiText('Nữ') : '';
  const subtitle = `<b>${esc(spkObj.name || spk)}</b>${genderLabel ? ` · ${esc(genderLabel)}` : ''}${spkObj.lines ? ` · ${spkObj.lines} ${uiText('câu')}` : ''}`;
  const usedMap = {};
  Object.entries(cast).forEach(([k, val]) => {
    if (String(k) !== String(spk) && val && val.id) {
      const other = (d.speakers || []).find((x) => String(x.id) === String(k));
      usedMap[val.id] = usedMap[val.id] || [];
      usedMap[val.id].push((other && other.name) || k);
    }
  });
  return openMuseVoicePicker({
    title: uiTemplate`Chọn giọng Muse (${dbLangLabel(lang)})`,
    subtitle,
    currentId,
    defaultLang: lang,
    defaultGender: ['male', 'female'].includes(spkObj.gender) ? spkObj.gender : '',
    usedMap,
    onPick: async (v) => {
      try {
        DB.data = await api('POST', `/api/dub/${DB.cur}/cast`, { lang, speaker: spk, voice: v.id, name: v.name });
        renderDubRight();
        toast(uiTemplate`Đã chọn giọng “${v.name}” — bấm Đọc giọng để đọc lại các câu của người này`, 'success', 3500);
      } catch (err) {
        toast(err.message, 'error');
        return true;
      }
    },
  });
}

function setDubPickBusy(busy) {
  DB.picking = busy;
  const topBtn = $('#dbNewBtn');
  if (topBtn) topBtn.disabled = busy;
  const emptyBtn = $('#dbMain [data-dbnew]');
  if (emptyBtn) {
    if ('disabled' in emptyBtn) emptyBtn.disabled = busy;
    emptyBtn.setAttribute('aria-disabled', busy ? 'true' : 'false');
    emptyBtn.classList.toggle('is-busy', busy);
  }
}

async function dubUploadFile(f) {
  if (!f) return null;
  if (f.size > 300 * 1024 * 1024) {
    toast(uiText('File video quá lớn (tối đa 300 MB khi tải qua trình duyệt)'), 'error');
    return null;
  }
  toast(uiText('Đang nạp video vào dự án…'), 'info', 2500);
  try {
    const up = await api('POST', '/api/dub/upload?name=' + encodeURIComponent(f.name), undefined, f);
    return { path: up.path || '', label: f.name };
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
}

function dubPickViaBrowser() {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.mp4,.mov,.webm,.mkv,video/*';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      inp.remove();
      resolve(val);
    };
    inp.addEventListener('cancel', () => finish(null));
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      finish(await dubUploadFile(f));
    };
    inp.click();
  });
}

function dubOpenCreateModal(path, label = '') {
  if (!path) return;
  const rawName = label || path.split(/[\\/]/).pop();
  const name = rawName.replace(/\.[^.]+$/, '');
  const prev = store.get('dubTargets', ['en']);
  openModal({
    title: uiText('Lồng tiếng video'),
    icon: 'mic',
    wide: true,
    body: uiTemplate`<label class="field"><span>Tên dự án</span><input class="input" id="dbNewName" value="${esc(name)}"></label>
      <p class="hint" style="margin-top:0">${esc(label || path)}</p>
      <div class="field"><span>Lồng sang (chọn được nhiều ngôn ngữ)</span><div class="db-langs">${DB.langs.filter((l) => l.id !== 'vi').map((l) => `<label class="db-lang"><input type="checkbox" data-newlang="${l.id}" ${prev.includes(l.id) ? 'checked' : ''}><span>${esc(l.label)}</span></label>`).join('')}</div></div>`,
    foot: [
      { label: uiText('Huỷ'), cls: 'ghost' },
      {
        label: uiText('Tạo + chạy tất cả'),
        cls: 'primary-alt',
        icon: 'play',
        onClick: async (bg) => {
          const targets = [...bg.querySelectorAll('[data-newlang]:checked')].map((x) => x.dataset.newlang);
          if (!targets.length) throw new Error(uiText('Chọn ít nhất 1 ngôn ngữ'));
          store.set('dubTargets', targets);
          const d = await api('POST', '/api/dub', { name: $('#dbNewName', bg).value.trim(), path, settings: { targets, src_lang: 'vi' } });
          DB.cur = d.id;
          store.set('dubCur', d.id);
          DB.data = d;
          DB.lang = targets[0];
          DB.abMode = 'orig';
          await api('POST', `/api/dub/${d.id}/run`, { action: 'all' });
          toast(uiText('Đã bắt đầu: tách tiếng → nghe lời → dịch → đọc giọng → xuất video'), 'success', 4000);
          await loadDub();
        },
      },
    ],
  });
}

async function dubCreate() {
  if (DB.picking) return;
  setDubPickBusy(true);
  let path = '';
  let label = '';
  try {
    const res = await api('POST', '/api/dub/pick');
    path = res.path || '';
  } catch (e) {
    if (e && e.code === 'file_picker_unavailable') {
      const picked = await dubPickViaBrowser();
      if (picked) { path = picked.path; label = picked.label; }
    } else {
      toast(e.message, 'error');
      return;
    }
  } finally {
    setDubPickBusy(false);
  }
  dubOpenCreateModal(path, label);
}

function bindDub() {
  const nb = $('#dbNewBtn');
  if (!nb) return;
  nb.onclick = dubCreate;

  const side = $('#dbList');
  side.addEventListener('click', (e) => {
    if (e.target.closest('[data-dbnew]')) { dubCreate(); return; }
    const b = e.target.closest('[data-db]');
    if (!b) return;
    DB.cur = +b.dataset.db;
    DB.curTime = 0;
    DB.abMode = 'orig';
    DB.editSpkId = null;
    store.set('dubCur', DB.cur);
    renderDubList();
    loadDubDetail();
  });
  side.addEventListener('input', (e) => {
    if (e.target.id === 'dbSearch') {
      DB.search = e.target.value;
      renderDubList();
    }
  });

  const main = $('#dbMain');
  main.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'dbSeek') {
      const dur = dbTotalDuration();
      dbSeekTo((+t.value / 1000) * dur);
      return;
    }
    if (t.id === 'dbZoom') {
      DB.zoom = +t.value || 1;
      const lbl = t.parentElement.querySelector('.mono');
      if (lbl) lbl.textContent = `${DB.zoom.toFixed(1)}x`;
      renderDubTimelineTracksOnly();
      return;
    }
    if (t.matches('input[type=range]')) {
      const m = t.parentElement.querySelector('.mono');
      if (m) m.textContent = `${Math.round(t.value * 100)}%`;
    }
  });

  main.addEventListener('toggle', (e) => {
    if (e.target.id === 'dbAdv') DB.advOpen = e.target.open;
  }, true);

  main.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-dbnew]')) {
      e.preventDefault();
      dubCreate();
    }
  });

  main.addEventListener('dragover', (e) => {
    const dz = e.target.closest('.db-dropzone');
    if (!dz) return;
    e.preventDefault();
    dz.classList.add('drag');
  });
  main.addEventListener('dragleave', (e) => {
    const dz = e.target.closest('.db-dropzone');
    if (dz && !dz.contains(e.relatedTarget)) dz.classList.remove('drag');
  });
  main.addEventListener('drop', async (e) => {
    const dz = e.target.closest('.db-dropzone');
    if (!dz) return;
    e.preventDefault();
    dz.classList.remove('drag');
    if (DB.picking) return;
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    setDubPickBusy(true);
    try {
      const picked = await dubUploadFile(f);
      if (picked && picked.path) dubOpenCreateModal(picked.path, picked.label);
    } finally {
      setDubPickBusy(false);
    }
  });

  main.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-dbnew]')) { dubCreate(); return; }

    const ab = t.closest('[data-dbab]');
    if (ab) {
      const mode = ab.dataset.dbab;
      if (mode !== DB.abMode) {
        const v = $('#dbVideo');
        const wasPlaying = !!(v && !v.paused);
        if (v) DB.curTime = v.currentTime || DB.curTime;
        DB.abMode = mode;
        renderDubHead();
        const v2 = $('#dbVideo');
        if (v2) {
          v2.addEventListener('loadedmetadata', () => {
            if (DB.curTime > 0 && isFinite(v2.duration) && v2.duration > DB.curTime) v2.currentTime = DB.curTime;
            if (wasPlaying) v2.play().catch(() => {});
          }, { once: true });
        }
      }
      return;
    }

    if (t.closest('#dbPlayBtn') || t.id === 'dbVideo') {
      const v = $('#dbVideo');
      if (v) { if (v.paused) v.play().catch(() => {}); else v.pause(); }
      return;
    }
    if (t.closest('#dbCcBtn')) {
      DB.ccOn = !DB.ccOn;
      const btn = $('#dbCcBtn');
      if (btn) btn.classList.toggle('on', DB.ccOn);
      dbSyncPlayheadUI(DB.curTime);
      return;
    }
    if (t.closest('#dbFsBtn')) {
      const v = $('#dbVideo');
      if (v && v.requestFullscreen) v.requestFullscreen().catch(() => {});
      return;
    }
    if (t.closest('#dbBgPill')) {
      DB.advOpen = true;
      const adv = $('#dbAdv');
      if (adv) { adv.open = true; adv.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      return;
    }

    const cueBtn = t.closest('[data-dbcue]');
    if (cueBtn) {
      dbStepCue(cueBtn.dataset.dbcue === 'next' ? 1 : -1);
      return;
    }

    const selLine = t.closest('[data-selectline]');
    if (selLine) {
      dbSelectLine(+selLine.dataset.selectline, true);
      return;
    }

    const tlSeek = t.closest('[data-tlseek]');
    if (tlSeek) {
      const rect = tlSeek.getBoundingClientRect();
      if (rect.width > 0) {
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        dbSeekTo(ratio * dbTotalDuration());
      }
      return;
    }

    const viewBtn = t.closest('[data-dbview]');
    if (viewBtn) {
      DB.viewMode = viewBtn.dataset.dbview;
      renderDubLines();
      return;
    }

    const playLine = t.closest('[data-playline]');
    if (playLine) {
      dbStopLineAudio();
      const url = playLine.dataset.playline;
      if (url) {
        const a = new Audio(url);
        DB.lineAudio = a;
        a.play().catch((err) => toast(err.message || uiText('Không phát được âm thanh câu này'), 'error'));
      }
      return;
    }

    if (t.closest('#dbMoreLangs')) {
      DB.showAllLangs = !DB.showAllLangs;
      renderDubRight();
      return;
    }

    const spkEdit = t.closest('[data-spkedit]');
    if (spkEdit) {
      const sid = spkEdit.dataset.spkedit;
      DB.editSpkId = DB.editSpkId === sid ? null : sid;
      renderDubRight();
      return;
    }

    const run = t.closest('[data-dbrun]');
    if (run) {
      try {
        await api('POST', `/api/dub/${DB.cur}/run`, { action: run.dataset.dbrun });
        loadDubDetail();
      } catch (err) {
        toast(err.message, 'error', 5000);
      }
      return;
    }
    if (t.closest('#dbStop')) {
      try { await api('POST', `/api/dub/${DB.cur}/stop`); loadDubDetail(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (t.closest('#dbDel')) {
      if (!confirm(uiTemplate`Xoá dự án "${DB.data.name}"? Video đã xuất vẫn còn trong thư mục.`)) return;
      try {
        await api('DELETE', `/api/dub/${DB.cur}`);
        DB.cur = null;
        DB.data = null;
        store.set('dubCur', null);
        loadDub();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }
    const op = t.closest('[data-dbopen]');
    if (op) { openPath(op.dataset.dbopen); return; }

    const seg = t.closest('#dbLangSeg [data-v]');
    if (seg) {
      DB.lang = seg.dataset.v;
      renderDubHead();
      renderDubRight();
      renderDubLines();
      return;
    }

    const pv = t.closest('[data-spkvoice]');
    if (pv) { dubPickVoice(pv.closest('[data-spk]').dataset.spk); }
  });

  main.addEventListener('change', async (e) => {
    const t = e.target;
    try {
      if (t.id === 'dbRate') {
        DB.rate = +t.value || 1;
        const v = $('#dbVideo');
        if (v) v.playbackRate = DB.rate;
        return;
      }
      if (t.id === 'dbSrc') return dubSave({ src_lang: t.value });
      if (t.id === 'dbSpeech') return dubSave({ speech_provider: t.value });
      if (t.id === 'dbEngine') return dubSave({ script_engine: t.value });
      if (t.id === 'dbSubs') return dubSave({ subtitles_file: t.checked });
      if (t.id === 'dbVoiceVol') return dubSave({ voice_volume: +t.value });
      if (t.id === 'dbBgVol') return dubSave({ bg_volume: +t.value });
      if (t.dataset.dblang !== undefined) {
        const targets = [...main.querySelectorAll('[data-dblang]:checked')].map((x) => x.dataset.dblang);
        if (!targets.length) {
          t.checked = true;
          toast(uiText('Giữ ít nhất 1 ngôn ngữ'), 'warn');
          return;
        }
        return dubSave({ targets });
      }
      const row = t.closest('[data-spk]');
      if (row) {
        const patch = { id: row.dataset.spk };
        if (t.matches('[data-spkname]')) patch.name = t.value;
        if (t.matches('[data-spkgender]')) patch.gender = t.value;
        if (t.matches('[data-spkage]')) patch.age = t.value === '' ? null : +t.value;
        DB.data = await api('POST', `/api/dub/${DB.cur}/speaker`, patch);
        renderDubRight();
        renderDubLines();
        return;
      }
      const ln = t.closest('[data-line]');
      if (ln) {
        const patch = { id: +ln.dataset.line };
        if (t.matches('[data-linetext]')) patch.text = t.value;
        if (t.matches('[data-linespk]')) patch.speaker = t.value;
        if (t.matches('[data-linetr]')) patch.tr = { [DB.lang]: t.value };
        DB.data = await api('POST', `/api/dub/${DB.cur}/line`, patch);
        renderDubHead(true);
        renderDubTimelineTracksOnly();
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

// app.js đã chạy init() trước khi file này nạp → tự gắn nút; mở thẳng tab này (trang nhớ lần trước) thì tự tải.
bindDub();
if (S.page === 'dub') loadDub();
