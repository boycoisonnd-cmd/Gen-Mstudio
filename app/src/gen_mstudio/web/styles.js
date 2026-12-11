/* =====================================================================
   1.13.24 — "Phong cách từ video mẫu" (tab Phong cách + ô chọn phong cách ở mọi tab)
   Dán link / chọn file video mẫu → Muse / AI Vision học phong cách hình ảnh → lưu trên máy → chọn ở SRT Video /
   Làm phim / Phim bộ / Video Aff (ô "Phong cách hình ảnh") và Studio / Codex (ô "Phong cách").
   Dùng chung tiện ích của app.js ($, $$, api, esc, ic, uiText, uiTemplate, toast, openModal, S, store).
   ===================================================================== */
'use strict';

const ST = {
  list: [],
  loaded: false,
  loading: null,
  openClips: new Set(),
  probingPlugins: new Set(),
  probedPlugins: new Set(),
  filter: 'all',
  search: '',
  quickSrc: '',
};
const ST_STATUS = { working: uiText('Đang học'), ready: uiText('Sẵn sàng'), stopped: uiText('Đã dừng'), error: uiText('Lỗi') };
const ST_TEXT_ONLY_ENGINES = new Set(['deepseek', 'deepseek_api']);
const ST_VISION_ENGINES = new Set([
  'muse',
  'codex',
  'claude_cli',
  'antigravity_acp',
  'grok',
  'google_ai_studio',
  'chatgpt_api',
  'claude_api',
]);
const ST_ENGINE_FALLBACK_NAMES = {
  muse: 'Muse',
  codex: 'Codex',
  claude_cli: 'Claude',
  antigravity_acp: 'Antigravity ACP',
  google_ai_studio: 'Gemini (Google AI Studio)',
  chatgpt_api: 'ChatGPT API',
  claude_api: 'Claude API',
  grok: 'Grok API',
};

function stIsVisionEngine(id) {
  const v = String(id || '').trim();
  if (!v || ST_TEXT_ONLY_ENGINES.has(v)) return false;
  return ST_VISION_ENGINES.has(v) || v.startsWith('plugin:');
}

function stEngineMeta(id) {
  return (Array.isArray(S.scriptEngines) ? S.scriptEngines : []).find((e) => e && e.id === id) || null;
}

function stEngineLabel(e) {
  if (!e) return '';
  if (e.ready) return e.name || e.id;
  if (e.enabled === false) return `${e.name || e.id} (${uiText('đã tắt')})`;
  if (e.kind === 'api' || e.kind === 'openai_compat') return `${e.name || e.id} (${uiText('chưa cài key')})`;
  return `${e.name || e.id} (${uiText('chưa sẵn sàng')})`;
}

function stVisionEngines(savedEngine = '') {
  const raw = Array.isArray(S.scriptEngines) ? S.scriptEngines : [];
  const vision = raw.filter((e) => e && e.id && e.id !== 'muse' && stIsVisionEngine(e.id));
  vision.sort((a, b) => Number(!!b.ready) - Number(!!a.ready));
  const opts = [
    { id: 'muse', label: uiText('Muse (web)'), ready: true },
    ...vision.map((e) => ({ id: e.id, label: stEngineLabel(e), ready: !!e.ready })),
  ];
  const saved = String(savedEngine || '').trim();
  if (saved && saved !== 'muse' && !opts.some((o) => o.id === saved)) {
    opts.push({ id: saved, label: ST_ENGINE_FALLBACK_NAMES[saved] || saved, ready: false });
  }
  return opts;
}

function stEngineAvailableModels(engineId) {
  const eng = stEngineMeta(engineId);
  if (!eng) return [];
  if (Array.isArray(eng.available_models) && eng.available_models.length) return eng.available_models;
  if (Array.isArray(eng.models) && eng.models.length) return eng.models;
  return [];
}

function stEngineDefaultModel(engineId) {
  const eng = stEngineMeta(engineId);
  return eng ? String(eng.default_model || eng.model || '').trim() : '';
}

function stGetModelsByEngine() {
  const raw = store.get('stAnalyzeModelsByEngine', {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
}

function stSavedModelForEngine(engineId) {
  const id = String(engineId || '').trim();
  if (!id || id === 'muse') return '';
  const map = stGetModelsByEngine();
  if (Object.prototype.hasOwnProperty.call(map, id)) return String(map[id] || '').trim();
  const legacyEng = String(store.get('stAnalyzeEngine', '') || '').trim();
  if (legacyEng === id) return String(store.get('stAnalyzeModel', '') || '').trim();
  return '';
}

function stSaveModelForEngine(engineId, model) {
  const id = String(engineId || '').trim();
  if (!id || id === 'muse') return;
  const val = String(model || '').trim();
  const map = stGetModelsByEngine();
  map[id] = val;
  store.set('stAnalyzeModelsByEngine', map);
  store.set('stAnalyzeModel', val);
}

function stIsProbingEngine(engineId) {
  const eng = stEngineMeta(engineId);
  if (!eng) return false;
  const pid = String(eng.plugin_id || eng.id || '').trim();
  return !!(pid && ST.probingPlugins.has(pid));
}

function stBuildModelOptionsHtml(engineId, selectedModel = '', probing = false) {
  const avail = stEngineAvailableModels(engineId);
  const defModel = stEngineDefaultModel(engineId);
  const cur = String(selectedModel || '').trim();
  if (typeof buildPluginModelOptions === 'function') {
    return buildPluginModelOptions({
      availableModels: avail,
      defaultModel: defModel,
      selectedModel: cur,
      defaultEmptyLabel: uiText('Mặc định của nhà cung cấp'),
      loading: !!probing,
      includeSelectedFallback: true,
    }).html;
  }
  const items = [];
  const seen = new Set();
  for (const m of avail) {
    const id = typeof m === 'string' ? m.trim() : String(m?.id || '').trim();
    const label = typeof m === 'string' ? id : String(m?.label || id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push({ id, label });
  }
  if (cur && !seen.has(cur)) items.push({ id: cur, label: cur });
  const defLabel = defModel ? uiTemplate`Mặc định (${defModel})` : uiText('Mặc định của nhà cung cấp');
  const opts = [`<option value="" ${!cur ? 'selected' : ''}>${esc(defLabel)}</option>`];
  for (const m of items) {
    const text = m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id;
    opts.push(`<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(text)}</option>`);
  }
  if (probing && !items.length) {
    opts.push(`<option value="" disabled>${esc(uiText('Đang tải danh sách model…'))}</option>`);
  }
  return opts.join('');
}

function stRefreshOpenModelPickers() {
  const dlgEng = $('#stEngine');
  const dlgModel = $('#stModel');
  if (dlgEng && dlgModel) {
    const engId = (dlgEng.value || 'muse').trim() || 'muse';
    if (engId !== 'muse') {
      const curVal = dlgModel.value || stSavedModelForEngine(engId);
      dlgModel.innerHTML = stBuildModelOptionsHtml(engId, curVal, stIsProbingEngine(engId));
      dlgModel.value = curVal;
    }
  }
  $$('#stMain [data-sid], .modal-bg [data-sid]').forEach((card) => {
    const reEng = $('.st-re-eng', card);
    const reModel = $('.st-re-model', card);
    if (!reEng || !reModel) return;
    const engId = (reEng.value || 'muse').trim() || 'muse';
    if (engId === 'muse') return;
    const curVal = reModel.value || '';
    reModel.innerHTML = stBuildModelOptionsHtml(engId, curVal, stIsProbingEngine(engId));
    reModel.value = curVal;
  });
}

function stEnsureEngineModels(engineId, { force = false } = {}) {
  const id = String(engineId || '').trim();
  if (!id || id === 'muse') return false;
  const eng = stEngineMeta(id);
  if (!eng) return false;
  const pid = String(eng.plugin_id || eng.id || '').trim();
  if (!pid) return false;
  if (ST.probingPlugins.has(pid)) return true;
  const avail = stEngineAvailableModels(id);
  if (!force && (!eng.models_need_probe || avail.length > 0 || ST.probedPlugins.has(pid))) {
    return false;
  }
  ST.probingPlugins.add(pid);
  api('GET', `/api/plugins/${encodeURIComponent(pid)}/models`)
    .then((res) => {
      if (res && (res.plugins || res.script_engines)) {
        S.pluginsData = res;
        S.plugins = res.plugins || S.plugins || [];
        S.scriptEngines = res.script_engines || S.scriptEngines || [];
        if (typeof renderPlugins === 'function') {
          try { renderPlugins(); } catch { /* ignore */ }
        }
      } else if (res && Array.isArray(res.models)) {
        eng.available_models = res.models;
        eng.models_need_probe = false;
      }
    })
    .catch(() => {})
    .finally(() => {
      ST.probingPlugins.delete(pid);
      ST.probedPlugins.add(pid);
      stRefreshOpenModelPickers();
    });
  return true;
}

async function stEnsurePluginsLoaded() {
  if (Array.isArray(S.scriptEngines) && S.scriptEngines.length) return S.scriptEngines;
  if (typeof loadPlugins === 'function') {
    await loadPlugins();
    return S.scriptEngines || [];
  }
  try {
    const res = await api('GET', '/api/plugins');
    if (res) {
      S.pluginsData = res;
      S.plugins = res.plugins || [];
      S.scriptEngines = res.script_engines || [];
    }
  } catch { /* ignore */ }
  return S.scriptEngines || [];
}

function stEnabledAccounts() {
  return (Array.isArray(S.accounts) ? S.accounts : []).filter((a) => a && a.enabled);
}

function stEngineDisplayLabel(s) {
  const engId = String(s.analyze_engine || s.run_stats?.last?.engine || 'muse').trim() || 'muse';
  const model = String(s.analyze_model || s.run_stats?.last?.model || '').trim();
  if (s.analyze_engine_label) return s.analyze_engine_label;
  const eng = stEngineMeta(engId);
  const base = (eng && eng.name) || ST_ENGINE_FALLBACK_NAMES[engId] || engId;
  return model && engId !== 'muse' ? `${base} · ${model}` : base;
}

function stUrlFilename(url) {
  try {
    const u = new URL(url, window.location.origin);
    const raw = u.searchParams.get('p') || decodeURIComponent(u.pathname || '');
    return raw.split(/[\\/]/).pop() || '';
  } catch {
    return String(url || '').split('?')[0].split(/[\\/]/).pop() || '';
  }
}

async function stLoad(force = false) {
  if (ST.loaded && !force) return ST.list;
  if (ST.loading) return ST.loading;
  ST.loading = api('GET', '/api/styles').then((r) => { ST.list = r.styles || []; ST.loaded = true; return ST.list; })
    .catch(() => ST.list).finally(() => { ST.loading = null; });
  return ST.loading;
}
function stReady() { return ST.list.filter((s) => s.status === 'ready' && s.style); }

/* nhóm "Phong cách đã học" cho mọi ô chọn phong cách (cur = giá trị đang chọn, vd "lib:3") */
function stLearnedOptions(cur, withNone = false) {
  const ready = stReady();
  const none = withNone ? `<option value="" ${!cur ? 'selected' : ''}>${esc(uiText('Không dùng phong cách'))}</option>` : '';
  const known = ready.some((s) => s.key === cur);
  const keep = cur && String(cur).startsWith('lib:') && !known
    ? `<option value="${esc(cur)}" selected>${esc(uiText('Phong cách đã chép trong dự án'))}</option>` : '';
  const items = ready.map((s) => `<option value="${esc(s.key)}" ${s.key === cur ? 'selected' : ''}>${esc(s.name || s.label)}</option>`).join('');
  const learn = `<option value="__learn__">${esc(uiText('+ Học phong cách từ video mẫu…'))}</option>`;
  return none + `<optgroup label="${esc(uiText('Phong cách đã học từ video mẫu'))}">${keep}${items}${learn}</optgroup>`;
}

/* Mọi ô chọn phong cách (ở mọi tab): chọn "+ Học phong cách từ video mẫu…" → mở hộp học, KHÔNG lưu "__learn__" vào
   dự án; học xong thì chọn luôn phong cách vừa học (ô vẫn còn trên màn hình). Bắt ở pha capture, trước handler của tab. */
const ST_PREV = new WeakMap();
document.addEventListener('focusin', (e) => {
  const sel = e.target;
  if (sel && sel.tagName === 'SELECT' && sel.querySelector('option[value="__learn__"]')) ST_PREV.set(sel, sel.value);
}, true);
document.addEventListener('change', (e) => {
  const sel = e.target;
  if (!sel || sel.tagName !== 'SELECT') return;
  if (sel.value !== '__learn__') { ST_PREV.set(sel, sel.value); return; }
  e.stopImmediatePropagation();
  const prev = ST_PREV.get(sel);
  sel.value = prev && prev !== '__learn__' ? prev : (sel.options[0] ? sel.options[0].value : '');
  stLearnDialog((s) => {
    if (!document.contains(sel)) return;
    const grp = sel.querySelector('optgroup') || sel;
    let opt = [...sel.options].find((o) => o.value === s.key);
    if (!opt) {
      opt = document.createElement('option');
      opt.value = s.key; opt.textContent = s.name || s.label || s.key;
      grp.insertBefore(opt, grp.querySelector('option[value="__learn__"]'));
    }
    sel.value = s.key; ST_PREV.set(sel, s.key);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}, true);

/* Ô "Phong cách" ở tab Studio / Codex (class st-picker, data-store = khoá nhớ lựa chọn): mặc định "Không dùng" */
function stRenderVisualStrip() {
  const strip = $('#styleVisualStrip');
  const sel = $('#taskStyle');
  if (!strip || !sel) return;
  const cur = sel.value || '';
  const learned = stReady();
  const cards = [
    `<button type="button" class="style-tile ${!cur ? 'on' : ''}" data-stval="" title="Không áp phong cách — để AI vẽ tự nhiên theo prompt">
      <span class="style-tile-thumb is-none">${ic('sparkles')}</span>
      <span class="style-tile-name">Mặc định</span>
    </button>`,
    ...learned.map((s) => {
      const thumb = (s.images || [])[0] || '';
      const active = cur === s.key;
      return `<button type="button" class="style-tile ${active ? 'on' : ''}" data-stval="${esc(s.key)}" title="${esc(s.summary_vi || s.name)}">
        <span class="style-tile-thumb">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy">` : ic('wand')}${active ? `<em class="style-tile-chk">${ic('check')}</em>` : ''}</span>
        <span class="style-tile-name">${esc(s.name)}</span>
      </button>`;
    }),
    `<button type="button" class="style-tile is-add" data-stval="__learn__" title="Học phong cách mới từ video mẫu">
      <span class="style-tile-thumb is-none">${ic('plus')}</span>
      <span class="style-tile-name">Học mới</span>
    </button>`,
  ];
  strip.innerHTML = cards.join('');
}
function stRenderPickers() {
  $$('select.st-picker').forEach((sel) => {
    if (sel.closest('.modal')) return;            // ô trong hộp thoại đã dựng sẵn khi mở
    const key = sel.dataset.store;
    let cur = sel.value && sel.value !== '__learn__' ? sel.value : store.get(key, '');
    if (cur && !stReady().some((s) => s.key === cur)) cur = '';
    sel.innerHTML = stLearnedOptions(cur, true);
    sel.value = cur;
    stPickerExtras(sel);
  });
  stRenderVisualStrip();
}
function stPickerExtras(sel) {
  if (sel.id === 'taskStyle') {
    const wrap = $('#taskStyleRefWrap');
    if (wrap) wrap.hidden = !(Boolean(sel.value) && typeof S !== 'undefined' && S.mode === 'image');
    const ref = $('#taskStyleRef');
    if (ref) ref.checked = !!store.get('taskStyleRef', false);
    stRenderVisualStrip();
  }
}
document.addEventListener('click', (e) => {
  const tile = e.target.closest('#styleVisualStrip [data-stval]');
  if (tile) {
    const val = tile.dataset.stval;
    const sel = $('#taskStyle');
    if (!sel) return;
    if (val === '__learn__') {
      if (typeof stOpenNewModal === 'function') stOpenNewModal();
      else { const nav = $('[data-page="styles"]'); if (nav) nav.click(); }
      return;
    }
    sel.value = val;
    store.set('taskStyle', val);
    stPickerExtras(sel);
    return;
  }
  if (e.target.closest('#btnStyleManage')) {
    const nav = $('[data-page="styles"]');
    if (nav) nav.click();
  }
});
/* giá trị gửi lên server: {style: "lib:<id>", style_ref} hoặc {} (không dùng phong cách) */
function stPickerValue(id, image) {
  const sel = $('#' + id);
  const v = sel ? sel.value : '';
  if (!v || v === '__learn__') return {};
  const ref = image && id === 'taskStyle' && $('#taskStyleRef') && $('#taskStyleRef').checked;
  return { style: v, ...(ref ? { style_ref: true } : {}) };
}
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t && t.matches && t.matches('select.st-picker') && t.value !== '__learn__' && t.dataset.store) {
    store.set(t.dataset.store, t.value);
    stPickerExtras(t);
  }
  if (t && t.id === 'taskStyleRef') store.set('taskStyleRef', t.checked);
  if (t && t.matches && (t.matches('#stMain .st-re-eng') || t.matches('.modal-bg .st-re-eng'))) {
    const card = t.closest('[data-sid]');
    if (!card) return;
    const engId = (t.value || 'muse').trim() || 'muse';
    const modelSel = $('.st-re-model', card);
    if (modelSel) {
      const isMuse = engId === 'muse';
      modelSel.hidden = isMuse;
      if (isMuse) {
        modelSel.innerHTML = '';
        modelSel.value = '';
      } else {
        const sid = +card.dataset.sid;
        const item = ST.list.find((x) => x.id === sid);
        const itemEng = String(item?.analyze_engine || 'muse').trim() || 'muse';
        const itemModel = itemEng === engId ? String(item?.analyze_model || '').trim() : '';
        const preferred = stSavedModelForEngine(engId) || itemModel;
        const probing = stEnsureEngineModels(engId);
        modelSel.innerHTML = stBuildModelOptionsHtml(engId, preferred, probing);
        modelSel.value = preferred;
      }
    }
  }
  if (t && t.matches && (t.matches('#stMain .st-re-model') || t.matches('.modal-bg .st-re-model'))) {
    const card = t.closest('[data-sid]');
    const engSel = card ? $('.st-re-eng', card) : null;
    const engId = (engSel?.value || '').trim();
    if (engId && engId !== 'muse') stSaveModelForEngine(engId, t.value);
  }
});

/* hộp học phong cách mới (dùng ở tab Phong cách + từ mọi ô chọn) */
function stLearnDialog(onReady, initialSource = '') {
  const savedEngine = String(store.get('stAnalyzeEngine', 'muse') || 'muse');
  const savedModel = stSavedModelForEngine(savedEngine);
  const engines = stVisionEngines(savedEngine);
  const accs = stEnabledAccounts();
  const engineOptsHtml = engines.map((o) => `<option value="${esc(o.id)}" ${o.id === savedEngine ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
  const initProbing = savedEngine !== 'muse' && stIsProbingEngine(savedEngine);
  const initModelOptsHtml = savedEngine === 'muse' ? '' : stBuildModelOptionsHtml(savedEngine, savedModel, initProbing);
  const accOptsHtml = `<option value="">${esc(uiText('Tự động'))}</option>`
    + accs.map((a) => `<option value="${esc(a.id)}">${esc(a.name || a.email || ('#' + a.id))}</option>`).join('');
  const prefill = String(initialSource || '').trim();

  openModal({
    title: uiText('Học phong cách từ video mẫu'), icon: 'wand', body: uiTemplate`
      <label class="field"><span>Link video mẫu (YouTube, TikTok, Facebook, Instagram, Douyin…)</span>
        <input class="input" id="stSrc" placeholder="https://…"></label>
      <div class="st-or"><span class="muted">hoặc</span> <button type="button" class="btn ghost sm" id="stPick">${ic('folder')}Chọn file video trên máy</button></div>
      <label class="field"><span>Tên phong cách (tuỳ chọn)</span><input class="input" id="stName" maxlength="80" placeholder="vd Hoạt hình đầu tròn"></label>
      <div class="st-dlg-row">
        <label class="field"><span>AI phân tích</span>
          <select class="input select" id="stEngine">${engineOptsHtml}</select></label>
        <label class="field" id="stModelWrap" ${savedEngine === 'muse' ? 'hidden' : ''}><span>Model</span>
          <select class="input select" id="stModel">${initModelOptsHtml}</select></label>
        <label class="field" id="stAccountWrap" ${savedEngine === 'muse' && accs.length > 1 ? '' : 'hidden'}><span>Tài khoản Muse</span>
          <select class="input select" id="stAccount">${accOptsHtml}</select></label>
      </div>
      <details class="st-adv">
        <summary>Tuỳ chỉnh nâng cao</summary>
        <label class="field"><span>Ghi chú trọng tâm phân tích (tuỳ chọn)</span>
          <textarea class="input" id="stFocusNote" rows="2" maxlength="500" placeholder="vd Tập trung mô tả chất liệu 3D Pixar, ánh sáng rim light và bảng màu pastel…"></textarea></label>
        <div class="st-adv-grid">
          <label class="field"><span>Số khung hình trích mẫu</span>
            <select class="input select" id="stSampleFrames">
              <option value="8">8 khung</option>
              <option value="12">12 khung</option>
              <option value="16" selected>16 khung (mặc định)</option>
            </select></label>
          <label class="field"><span>Độ dài clip chuyển động</span>
            <select class="input select" id="stClipSec">
              <option value="4">4 giây</option>
              <option value="8" selected>8 giây (mặc định)</option>
              <option value="12">12 giây</option>
            </select></label>
        </div>
      </details>
      <small class="hint">Tool tải video (≤ 480p), cắt khung hình rải đều + 1 đoạn ngắn rồi nhờ AI phân tích nét vẽ / chất ảnh, màu, ánh sáng, cách quay. Phong cách lưu trong máy — lần sau chỉ cần chọn lại.</small>`,
    foot: [{ label: uiText('Huỷ'), cls: 'ghost' }, { label: uiText('Phân tích'), cls: 'primary-alt', icon: 'wand', onClick: async (bg) => {
      const source = $('#stSrc', bg).value.trim();
      if (!source) { toast(uiText('Dán link hoặc chọn file video mẫu'), 'error'); return false; }
      const analyze_engine = ($('#stEngine', bg)?.value || 'muse').trim() || 'muse';
      const analyze_model = analyze_engine === 'muse' ? '' : ($('#stModel', bg)?.value || '').trim();
      const accRaw = analyze_engine === 'muse' ? ($('#stAccount', bg)?.value || '').trim() : '';
      const focus_note = ($('#stFocusNote', bg)?.value || '').trim();
      const sample_frames = +($('#stSampleFrames', bg)?.value || 16);
      const clip_sec = +($('#stClipSec', bg)?.value || 8);
      store.set('stAnalyzeEngine', analyze_engine);
      if (analyze_engine !== 'muse') stSaveModelForEngine(analyze_engine, analyze_model);
      else store.set('stAnalyzeModel', '');
      const payload = {
        source,
        name: $('#stName', bg).value.trim(),
        analyze_engine,
        analyze_model,
        sample_frames,
        clip_sec,
      };
      if (accRaw) payload.account_id = +accRaw;
      if (focus_note) payload.focus_note = focus_note;
      const s = await api('POST', '/api/styles', payload);
      ST.list = [s, ...ST.list.filter((x) => x.id !== s.id)];
      if (onReady) ST.waiting = { id: s.id, cb: onReady };
      toast(uiText('Đang học phong cách — tool báo khi xong'), 'success', 4000);
      if (S.page === 'styles') renderStyles();
    } }],
    onOpen: (bg) => {
      const engSel = $('#stEngine', bg);
      const modelWrap = $('#stModelWrap', bg);
      const modelSel = $('#stModel', bg);
      const accWrap = $('#stAccountWrap', bg);
      const syncEngineUi = (restoreSaved = true) => {
        const id = (engSel ? (engSel.value || 'muse') : 'muse').trim() || 'muse';
        const isMuse = id === 'muse';
        if (modelWrap) modelWrap.hidden = isMuse;
        if (accWrap) accWrap.hidden = !(isMuse && stEnabledAccounts().length > 1);
        if (modelSel) {
          if (isMuse) {
            modelSel.innerHTML = '';
            modelSel.value = '';
          } else {
            const preferred = restoreSaved ? stSavedModelForEngine(id) : (modelSel.value || stSavedModelForEngine(id));
            const probing = stEnsureEngineModels(id);
            modelSel.innerHTML = stBuildModelOptionsHtml(id, preferred, probing);
            modelSel.value = preferred;
          }
        }
      };
      if (engSel) engSel.onchange = () => syncEngineUi(true);
      if (modelSel) {
        modelSel.onchange = () => {
          const id = (engSel?.value || 'muse').trim() || 'muse';
          if (id !== 'muse') stSaveModelForEngine(id, modelSel.value);
        };
      }
      syncEngineUi(true);

      if (!(S.scriptEngines && S.scriptEngines.length)) {
        stEnsurePluginsLoaded().then(() => {
          if (!document.contains(bg) || !engSel) return;
          const cur = (engSel.value || savedEngine).trim() || 'muse';
          engSel.innerHTML = stVisionEngines(cur).map((o) => `<option value="${esc(o.id)}" ${o.id === cur ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
          engSel.value = cur;
          syncEngineUi(false);
        }).catch(() => {});
      }

      const srcEl = $('#stSrc', bg);
      if (srcEl && prefill) srcEl.value = prefill;
      const pickBtn = $('#stPick', bg);
      pickBtn.onclick = async () => {
        if (pickBtn.disabled) return;
        pickBtn.disabled = true;
        try {
          const r = await api('POST', '/api/styles/pick', {});
          if (r && r.path) $('#stSrc', bg).value = r.path;
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          pickBtn.disabled = false;
        }
      };
    },
  });
}

function onStyleEvent(s) {
  if (!s) return;
  const i = ST.list.findIndex((x) => x.id === s.id);
  const was = i >= 0 ? ST.list[i].status : '';
  if (i >= 0) ST.list[i] = s; else ST.list.unshift(s);
  if (s.status !== was && (s.status === 'ready' || was === 'ready')) stRenderPickers();
  if (s.status === 'ready' && ST.waiting && ST.waiting.id === s.id) {
    const cb = ST.waiting.cb; ST.waiting = null;
    toast(uiTemplate`Đã học xong phong cách "${s.name || s.label}"`, 'success', 4000);
    try { cb(s); } catch { /* ignore */ }
  } else if ((s.status === 'error' || s.status === 'stopped') && ST.waiting && ST.waiting.id === s.id) {
    ST.waiting = null;
    if (s.status === 'error') toast(s.message || uiText('Không học được phong cách'), 'error', 6000);
  }
  if (S.page === 'styles') renderStyles();
}
function onStyleDeleted(id) {
  ST.openClips.delete(id);
  ST.list = ST.list.filter((x) => x.id !== id);
  stRenderPickers();
  if (S.page === 'styles') renderStyles();
}

/* ---------------------------------------------------------------- tab Phong cách */
async function loadStyles() {
  if (!(S.scriptEngines && S.scriptEngines.length)) {
    stEnsurePluginsLoaded().then(() => {
      if (S.page === 'styles') renderStyles();
      stRefreshOpenModelPickers();
    }).catch(() => {});
  }
  await stLoad(true);
  renderStyles();
}

function stSourceInfo(s) {
  const raw = String(s?.source || '').trim();
  if (s?.source_kind === 'file') {
    const fn = raw.split(/[\\/]/).pop() || raw;
    return { kind: 'file', badge: uiText('Video mẫu'), display: fn };
  }
  let host = '';
  try { host = new URL(raw).hostname.toLowerCase(); } catch { /* ignore */ }
  let badge = uiText('Link web');
  if (/youtu\.be|youtube\.com/.test(host)) badge = 'YouTube';
  else if (/tiktok\.com/.test(host)) badge = 'TikTok';
  else if (/facebook\.com|fb\.watch/.test(host)) badge = 'Facebook';
  else if (/instagram\.com/.test(host)) badge = 'Instagram';
  else if (/douyin\.com/.test(host)) badge = 'Douyin';
  else if (/bilibili\.com/.test(host)) badge = 'Bilibili';
  return { kind: 'url', badge, display: raw };
}

function stExtractSwatches(s) {
  const src = `${s?.details?.palette || ''} ${s?.style || ''}`;
  const matches = src.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g);
  if (!matches) return [];
  const seen = new Set();
  const out = [];
  for (const hex of matches) {
    const norm = hex.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
    if (out.length >= 4) break;
  }
  return out;
}

function stSplitImages(s) {
  const allImgs = Array.isArray(s?.images) ? s.images : [];
  const gridUrl = allImgs.find((u) => /grid_/i.test(stUrlFilename(u)) || /grid_/i.test(u)) || '';
  const sampleUrls = allImgs.filter((u) => {
    const fn = stUrlFilename(u);
    return !/grid_/i.test(fn) && (/sample_/i.test(fn) || /sample_/i.test(u));
  });
  const activeRef = s?.ref_image ? stUrlFilename(s.ref_image) : (sampleUrls.length ? stUrlFilename(sampleUrls[0]) : '');
  const refUrl = sampleUrls.find((u) => stUrlFilename(u) === activeRef) || sampleUrls[0] || gridUrl || allImgs[0] || '';
  return { gridUrl, sampleUrls, activeRef, refUrl };
}

function stFilteredList() {
  const q = String(ST.search || '').trim().toLowerCase();
  return ST.list.filter((s) => {
    if (ST.filter === 'file' && s.source_kind !== 'file') return false;
    if (ST.filter === 'url' && s.source_kind === 'file') return false;
    if (!q) return true;
    const hay = [
      s.name,
      s.label,
      s.summary_vi,
      s.style,
      s.source,
      stEngineDisplayLabel(s),
      s.details?.palette,
      s.details?.lighting,
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
}

function stHeroBarHtml() {
  return `<section class="card st-hero-bar" aria-label="${esc(uiText('Trích xuất phong cách nhanh'))}">
    <div class="st-hero-head">
      <div class="st-hero-title">${ic('wand')}<b>${esc(uiText('Trích xuất phong cách nhanh'))}</b></div>
      <span class="muted">${esc(uiText('Dán link YouTube, TikTok, Facebook… hoặc chọn file video mẫu trên máy'))}</span>
    </div>
    <div class="st-hero-row">
      <input class="input st-hero-input" id="stQuickSrc" value="${esc(ST.quickSrc)}" placeholder="${esc(uiText('Dán link video mẫu (https://…) hoặc chọn file video…'))}" autocomplete="off">
      <button type="button" class="btn ghost sm" id="stQuickPick">${ic('folder')}${esc(uiText('Chọn file'))}</button>
      <button type="button" class="btn ghost sm" id="stQuickMore" title="${esc(uiText('Tuỳ chỉnh AI, số khung hình, ghi chú trọng tâm'))}">${ic('sliders')}${esc(uiText('Tuỳ chỉnh'))}</button>
      <button type="button" class="btn primary-alt sm" id="stQuickRun">${ic('wand')}${esc(uiText('Học phong cách'))}</button>
    </div>
  </section>`;
}

function stFiltersBarHtml() {
  if (!ST.list.length) return '';
  const total = ST.list.length;
  const fileCount = ST.list.filter((s) => s.source_kind === 'file').length;
  const urlCount = total - fileCount;
  return `<div class="st-filters">
    <div class="filters st-filter-chips" id="stFilterChips">
      <button type="button" data-st-filter="all" class="${ST.filter === 'all' ? 'on' : ''}">${esc(uiText('Tất cả'))} <b>${total}</b></button>
      <button type="button" data-st-filter="file" class="${ST.filter === 'file' ? 'on' : ''}">${esc(uiText('Video mẫu'))} <b>${fileCount}</b></button>
      <button type="button" data-st-filter="url" class="${ST.filter === 'url' ? 'on' : ''}">${esc(uiText('Link web'))} <b>${urlCount}</b></button>
    </div>
    <div class="grow"></div>
    <div class="search">${ic('search')}<input id="stSearch" value="${esc(ST.search)}" placeholder="${esc(uiText('Tìm phong cách, nguồn…'))}" autocomplete="off"></div>
  </div>`;
}

function stCardHtml(s) {
  const busy = s.status === 'working';
  const { gridUrl, refUrl } = stSplitImages(s);
  const srcInfo = stSourceInfo(s);
  const swatches = stExtractSwatches(s);
  const badgeCls = s.status === 'ready' ? 'done' : s.status === 'error' ? 'error' : s.status === 'stopped' ? 'stopped' : 'running';
  const zoomUrl = gridUrl || refUrl;

  const metaPills = [
    `<span class="st-pill accent" title="${esc(uiText('Engine phân tích'))}">${esc(stEngineDisplayLabel(s))}</span>`,
  ];
  if (Number(s.duration) > 0) {
    metaPills.push(`<span class="st-pill" title="${esc(uiText('Thời lượng video nguồn'))}">${esc(Number(s.duration).toFixed(1))}s</span>`);
  }

  const swatchesHtml = swatches.length
    ? `<div class="st-swatches" title="${esc(s.details?.palette || uiText('Bảng màu trích xuất'))}">${swatches.map((hex) => `<span class="st-swatch" style="background:${esc(hex)}" title="${esc(hex)}"></span>`).join('')}</div>`
    : '';

  const descText = s.status === 'ready'
    ? (s.summary_vi || srcInfo.display)
    : (s.message || srcInfo.display);

  return `<article class="card st-card ${esc(s.status)}" data-sid="${s.id}">
    <div class="st-card-thumb" data-act="${s.status === 'ready' ? 'detail' : (zoomUrl ? 'zoom' : 'detail')}" ${zoomUrl ? `data-url="${esc(zoomUrl)}"` : ''}>
      ${refUrl
        ? `<img src="${esc(refUrl)}" alt="${esc(s.name || s.label || '')}" loading="lazy">`
        : `<div class="st-card-placeholder">${ic(busy ? 'wand' : 'film')}</div>`}
      <span class="st-source-badge" title="${esc(srcInfo.display)}">${esc(srcInfo.badge)}</span>
      <span class="badge ${badgeCls}">${esc(ST_STATUS[s.status] || s.status)}</span>
      <div class="st-card-scrim">
        ${s.status === 'ready' ? `<button type="button" class="btn xs" data-act="detail">${ic('eye')}${esc(uiText('Xem prompt'))}</button>` : ''}
        ${zoomUrl ? `<button type="button" class="btn xs" data-act="zoom" data-url="${esc(zoomUrl)}" title="${esc(uiText('Phóng to ảnh'))}">${ic('image')}</button>` : ''}
        ${busy ? `<button type="button" class="btn xs" data-act="stop">${ic('square')}${esc(uiText('Dừng'))}</button>` : ''}
      </div>
    </div>
    <div class="st-card-body">
      <div class="st-card-title">
        <b title="${esc(s.name || s.label || uiText('Phong cách mới'))}">${esc(s.name || s.label || uiText('Phong cách mới'))}</b>
        ${swatchesHtml}
      </div>
      ${busy ? `<div class="bar"><i style="width:${Math.max(4, s.progress || 0)}%"></i></div>` : ''}
      <p class="st-card-desc ${s.status === 'error' ? 'st-err' : ''}" title="${esc(descText || '')}">${esc(descText || '')}</p>
      <div class="st-meta">${metaPills.join('')}</div>
    </div>
    <div class="st-card-foot">
      ${s.status === 'ready'
        ? `<button type="button" class="btn ghost xs" data-act="detail">${ic('eye')}${esc(uiText('Xem prompt'))}</button>`
        : busy
          ? `<button type="button" class="btn ghost xs" data-act="stop">${ic('square')}${esc(uiText('Dừng'))}</button>`
          : `<button type="button" class="btn ghost xs" data-act="retry">${ic('refresh')}${esc(uiText('Phân tích lại'))}</button>`}
      <div class="grow"></div>
      ${s.out_dir ? `<button type="button" class="icon-btn sm" data-act="open" title="${esc(uiText('Mở thư mục'))}">${ic('folder-open')}</button>` : ''}
      <button type="button" class="icon-btn sm danger" data-act="del" title="${esc(uiText('Xoá'))}">${ic('trash')}</button>
    </div>
  </article>`;
}

function stDetailBodyHtml(s) {
  const busy = s.status === 'working';
  const { gridUrl, sampleUrls, activeRef } = stSplitImages(s);
  const srcInfo = stSourceInfo(s);
  const clipOpen = ST.openClips.has(s.id);
  const d = s.details || {};
  const facts = [['Màu', d.palette], ['Ánh sáng', d.lighting], ['Máy quay', d.camera], ['Nhân vật', d.characters], ['Tránh', d.avoid]]
    .filter(([, v]) => v).map(([k, v]) => `<div><b>${esc(uiText(k))}</b><span>${esc(v)}</span></div>`).join('');

  const curEng = String(s.analyze_engine || 'muse').trim() || 'muse';
  const curModel = curEng === 'muse' ? '' : String(s.analyze_model || stSavedModelForEngine(curEng) || '').trim();
  const reEngines = stVisionEngines(curEng);
  const reProbing = curEng !== 'muse' && stEnsureEngineModels(curEng);
  const reModelOptsHtml = curEng === 'muse' ? '' : stBuildModelOptionsHtml(curEng, curModel, reProbing);

  const stripHtml = sampleUrls.length
    ? `<div class="st-strip">${sampleUrls.map((u) => {
        const fn = stUrlFilename(u);
        const isRef = !!activeRef && fn === activeRef;
        return `<button type="button" class="st-frame${isRef ? ' is-ref' : ''}" data-act="ref" data-file="${esc(fn)}" title="${esc(uiText('Bấm để chọn làm ảnh mẫu (style_ref)'))}"><img src="${esc(u)}" alt="${esc(fn)}" loading="lazy">${isRef ? `<span class="st-frame-tag">${esc(uiText('Ảnh mẫu'))}</span>` : ''}</button>`;
      }).join('')}</div>`
    : '';

  const toolsHtml = (s.sample_clip_url || s.out_dir)
    ? `<div class="st-media-tools">
        ${s.sample_clip_url ? `<button type="button" class="btn ghost xs" data-act="clip">${ic(clipOpen ? 'eye-off' : 'film')}${esc(clipOpen ? uiText('Ẩn clip mẫu') : uiText('Xem clip mẫu'))}</button>` : ''}
        ${s.out_dir ? `<button type="button" class="btn ghost xs" data-act="open">${ic('folder-open')}${esc(uiText('Mở thư mục'))}</button>` : ''}
      </div>`
    : '';

  return `<div class="st-detail-wrap" data-sid="${s.id}">
    <div class="st-head">
      <div class="st-meta">
        <span class="st-pill">${esc(srcInfo.badge)}</span>
        <span class="st-pill accent">${esc(stEngineDisplayLabel(s))}</span>
        ${Number(s.duration) > 0 ? `<span class="st-pill">${esc(Number(s.duration).toFixed(1))}s</span>` : ''}
      </div>
      <small class="muted st-src" title="${esc(s.source)}">${esc(srcInfo.display)}</small>
    </div>
    ${(gridUrl || stripHtml || toolsHtml) ? `<div class="st-media">
      ${gridUrl ? `<img class="st-grid-preview" src="${esc(gridUrl)}" data-act="zoom" data-url="${esc(gridUrl)}" alt="" loading="lazy" title="${esc(uiText('Bấm để xem ảnh lưới kích thước đầy đủ'))}">` : ''}
      ${stripHtml}
      ${toolsHtml}
      ${s.sample_clip_url && clipOpen ? `<video class="st-clip-video" src="${esc(s.sample_clip_url)}" controls muted loop playsinline></video>` : ''}
    </div>` : ''}
    ${s.summary_vi ? `<p class="st-sum">${esc(s.summary_vi)}</p>` : ''}
    ${facts ? `<div class="st-facts">${facts}</div>` : ''}
    ${s.status === 'ready' ? `
      <label class="field"><span>${esc(uiText('Tên phong cách'))}</span>
        <input class="input sm st-name" value="${esc(s.name || '')}" maxlength="80" placeholder="${esc(uiText('Tên phong cách'))}"></label>
      <label class="field">
        <div class="field-head"><span>${esc(uiText('Mô tả phong cách gửi Muse (tiếng Anh — sửa được)'))}</span>
          <button type="button" class="link-btn" data-act="copy-prompt">${ic('copy')}${esc(uiText('Copy'))}</button></div>
        <textarea class="input sm st-style" rows="5">${esc(s.style || '')}</textarea></label>` : ''}
    ${!busy ? `<div class="st-retry-bar">
      <select class="input xs select st-re-eng" title="${esc(uiText('Chọn AI phân tích lại'))}">${reEngines.map((o) => `<option value="${esc(o.id)}" ${o.id === curEng ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
      <select class="input xs select st-re-model" title="${esc(uiText('Chọn model phân tích lại'))}" ${curEng === 'muse' ? 'hidden' : ''}>${reModelOptsHtml}</select>
      <button type="button" class="btn ghost xs" data-act="retry">${ic('refresh')}${esc(uiText('Phân tích lại'))}</button>
    </div>` : ''}
  </div>`;
}

function stOpenDetailModal(sid) {
  const s = ST.list.find((x) => x.id === sid);
  if (!s) return;
  const foot = [{ label: uiText('Đóng'), cls: 'ghost' }];
  if (s.status === 'ready') {
    foot.push({
      label: uiText('Lưu'),
      cls: 'primary-alt',
      icon: 'check',
      onClick: async (bg) => {
        const nameEl = $('.st-name', bg);
        const styleEl = $('.st-style', bg);
        const updated = await api('POST', `/api/styles/${sid}`, {
          name: nameEl ? nameEl.value : s.name,
          style: styleEl ? styleEl.value : s.style,
        });
        onStyleEvent(updated);
        toast(uiText('Đã lưu'), 'success');
      },
    });
  }
  openModal({
    title: s.name || s.label || uiText('Chi tiết phong cách'),
    icon: 'wand',
    wide: true,
    body: stDetailBodyHtml(s),
    foot,
  });
}

function stGridContentHtml() {
  if (!ST.list.length) {
    return `<div class="card st-empty">
      <div class="st-empty-head">
        <div class="st-empty-icon">${ic('wand')}</div>
        <div>
          <b>${esc(uiText('Chưa có phong cách nào được lưu'))}</b>
          <p class="muted">${esc(uiText('Dán link video mẫu hoặc chọn file ở thanh phía trên — AI sẽ phân tích nét vẽ, ánh sáng và bảng màu để tái sử dụng ở mọi tab.'))}</p>
        </div>
      </div>
      <div class="st-empty-steps">
        <div class="st-empty-step"><span>1</span><div><b>${esc(uiText('Dán link hoặc chọn video'))}</b><small class="muted">${esc(uiText('Hỗ trợ YouTube, TikTok, Facebook, file MP4'))}</small></div></div>
        <div class="st-empty-step"><span>2</span><div><b>${esc(uiText('AI trích xuất phong cách'))}</b><small class="muted">${esc(uiText('Tự cắt khung hình, bảng màu, ánh sáng & góc quay'))}</small></div></div>
        <div class="st-empty-step"><span>3</span><div><b>${esc(uiText('Dùng lại ở mọi tab'))}</b><small class="muted">${esc(uiText('Chọn nhanh trong SRT Video, Làm phim, Video Aff, Studio'))}</small></div></div>
      </div>
    </div>`;
  }
  const filtered = stFilteredList();
  if (!filtered.length) {
    return `<div class="card st-empty st-empty-compact">
      <b>${esc(uiText('Không tìm thấy phong cách phù hợp'))}</b>
      <p class="muted">${esc(uiText('Thử đổi bộ lọc nguồn hoặc từ khoá tìm kiếm.'))}</p>
      <button type="button" class="btn ghost sm" data-act="reset-filter">${ic('refresh')}${esc(uiText('Xoá bộ lọc'))}</button>
    </div>`;
  }
  return `<div class="st-grid-4">${filtered.map(stCardHtml).join('')}</div>`;
}

function stRenderGridOnly() {
  const wrap = $('#stGridWrap');
  if (!wrap) return false;
  wrap.innerHTML = stGridContentHtml();
  hydrateIcons(wrap);
  return true;
}

function renderStyles() {
  const root = $('#stMain');
  if (!root) return;
  const active = document.activeElement;
  const inQuickOrSearch = active && (active.id === 'stQuickSrc' || active.id === 'stSearch');
  if (inQuickOrSearch && $('#stGridWrap', root)) {
    stRenderGridOnly();
    return;
  }
  const editingCard = active && active.closest && active.closest('#stMain [data-sid] textarea, #stMain [data-sid] input, #stMain [data-sid] select');
  if (editingCard) return;

  root.innerHTML = `${stHeroBarHtml()}${stFiltersBarHtml()}<div id="stGridWrap">${stGridContentHtml()}</div>`;
  hydrateIcons(root);
}

async function stQuickLearn() {
  const input = $('#stQuickSrc');
  const source = String(input ? input.value : ST.quickSrc).trim();
  if (!source) {
    toast(uiText('Dán link hoặc chọn file video mẫu'), 'error');
    if (input) input.focus();
    return;
  }
  const runBtn = $('#stQuickRun');
  if (runBtn && runBtn.disabled) return;
  if (runBtn) runBtn.disabled = true;
  try {
    const analyze_engine = String(store.get('stAnalyzeEngine', 'muse') || 'muse').trim() || 'muse';
    const analyze_model = analyze_engine === 'muse' ? '' : stSavedModelForEngine(analyze_engine);
    const s = await api('POST', '/api/styles', {
      source,
      name: '',
      analyze_engine,
      analyze_model,
      sample_frames: 16,
      clip_sec: 8,
    });
    ST.quickSrc = '';
    if (input) input.value = '';
    ST.list = [s, ...ST.list.filter((x) => x.id !== s.id)];
    toast(uiText('Đang học phong cách — tool báo khi xong'), 'success', 4000);
    if (S.page === 'styles') renderStyles();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    if (runBtn) runBtn.disabled = false;
  }
}

document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t) return;
  if (t.id === 'stQuickSrc') {
    ST.quickSrc = t.value;
  } else if (t.id === 'stSearch') {
    ST.search = t.value;
    stRenderGridOnly();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target && e.target.id === 'stQuickSrc') {
    e.preventDefault();
    stQuickLearn();
  }
});

document.addEventListener('click', async (e) => {
  const t = e.target;
  if (!t.closest) return;
  if (t.closest('#stNewBtn')) { stLearnDialog(); return; }
  if (t.closest('#stQuickRun')) { stQuickLearn(); return; }
  if (t.closest('#stQuickMore')) {
    const src = ($('#stQuickSrc')?.value || ST.quickSrc || '').trim();
    stLearnDialog(null, src);
    return;
  }
  if (t.closest('#stQuickPick')) {
    const pickBtn = $('#stQuickPick');
    if (!pickBtn || pickBtn.disabled) return;
    pickBtn.disabled = true;
    try {
      const r = await api('POST', '/api/styles/pick', {});
      if (r && r.path) {
        ST.quickSrc = r.path;
        const inp = $('#stQuickSrc');
        if (inp) { inp.value = r.path; inp.focus(); }
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      pickBtn.disabled = false;
    }
    return;
  }
  const fBtn = t.closest('#stFilterChips [data-st-filter]');
  if (fBtn) {
    ST.filter = fBtn.dataset.stFilter || 'all';
    $$('#stFilterChips [data-st-filter]').forEach((b) => b.classList.toggle('on', b === fBtn));
    stRenderGridOnly();
    return;
  }

  const btn = t.closest('#stMain [data-act], .modal-bg .st-detail-wrap [data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'reset-filter') {
    ST.filter = 'all';
    ST.search = '';
    renderStyles();
    return;
  }
  const card = btn.closest('[data-sid]');
  if (!card) return;
  const sid = +card.dataset.sid;
  const item = ST.list.find((x) => x.id === sid);
  try {
    if (act === 'detail') {
      stOpenDetailModal(sid);
    } else if (act === 'copy-prompt') {
      const ta = $('.st-style', card);
      const txt = ta ? ta.value : (item?.style || '');
      if (!txt) return;
      await navigator.clipboard.writeText(txt);
      toast(uiText('Đã copy prompt phong cách'), 'success');
    } else if (act === 'zoom') {
      const url = btn.dataset.url || btn.getAttribute('src') || '';
      if (!url) return;
      openModal({
        title: (item && (item.name || item.label)) || uiText('Ảnh lưới khung hình'),
        icon: 'image',
        wide: true,
        body: `<img src="${esc(url)}" alt="" style="width:100%;max-height:80vh;object-fit:contain;border-radius:10px;background:#000">`,
        foot: [{ label: uiText('Đóng'), cls: 'ghost' }],
      });
    } else if (act === 'ref') {
      const filename = (btn.dataset.file || '').trim();
      if (!filename) return;
      const s = await api('POST', `/api/styles/${sid}`, { ref_image: filename });
      onStyleEvent(s);
      const modalWrap = btn.closest('.modal-bg .st-detail-wrap');
      if (modalWrap) {
        const body = modalWrap.parentElement;
        if (body) { body.innerHTML = stDetailBodyHtml(s); hydrateIcons(body); }
      }
      toast(uiText('Đã chọn làm ảnh mẫu (style_ref)'), 'success');
    } else if (act === 'clip') {
      if (ST.openClips.has(sid)) ST.openClips.delete(sid);
      else ST.openClips.add(sid);
      const modalWrap = btn.closest('.modal-bg .st-detail-wrap');
      if (modalWrap && item) {
        const body = modalWrap.parentElement;
        if (body) { body.innerHTML = stDetailBodyHtml(item); hydrateIcons(body); }
      } else {
        renderStyles();
      }
    } else if (act === 'open') {
      if (!item || !item.out_dir) return;
      await api('POST', '/api/open-path', { path: item.out_dir });
    } else if (act === 'save') {
      const s = await api('POST', `/api/styles/${sid}`, { name: $('.st-name', card).value, style: $('.st-style', card).value });
      onStyleEvent(s); toast(uiText('Đã lưu'), 'success');
    } else if (act === 'stop') {
      onStyleEvent(await api('POST', `/api/styles/${sid}/stop`, {}));
      toast(uiText('Đã dừng'), 'success');
    } else if (act === 'retry') {
      const eng = ($('.st-re-eng', card)?.value || item?.analyze_engine || 'muse').trim() || 'muse';
      const model = eng === 'muse' ? '' : ($('.st-re-model', card)?.value || '').trim();
      store.set('stAnalyzeEngine', eng);
      if (eng !== 'muse') stSaveModelForEngine(eng, model);
      else store.set('stAnalyzeModel', '');
      onStyleEvent(await api('POST', `/api/styles/${sid}/retry`, { analyze_engine: eng, analyze_model: model }));
      const modalBg = btn.closest('.modal-bg');
      if (modalBg) modalBg.remove();
      toast(uiText('Đang phân tích lại phong cách…'), 'success');
    } else if (act === 'del') {
      if (!confirm(uiText('Xoá phong cách này khỏi thư viện? Dự án đang dùng vẫn giữ phong cách đã chép.'))) return;
      await api('DELETE', `/api/styles/${sid}`); onStyleDeleted(sid);
    }
  } catch (err) { toast(err.message, 'error'); }
});
