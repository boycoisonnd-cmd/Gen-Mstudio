/* ====================================================================
 * PIPELINE UI SHARED MODULE (SRT / Film / Series / Affiliate)
 * Gom toàn bộ component UI & helper dùng chung cho các tab tạo video.
 * Xem hướng dẫn sử dụng tại: app/docs/frontend-architecture.md
 * ==================================================================== */

/**
 * Reset trạng thái tạm khi chuyển hoặc xoá dự án (tránh rò rỉ khung Sửa / chọn cảnh).
 */
function resetPipeState(state, extra = {}) {
  if (!state) return;
  if ('editShotId' in state || state === (typeof SV !== 'undefined' ? SV : null)) state.editShotId = null;
  if (state.picked && typeof state.picked.clear === 'function') state.picked.clear();
  if ('filter' in state) state.filter = 'all';
  if ('limit' in state) state.limit = 60;
  Object.assign(state, extra);
}

/**
 * Render sidebar danh sách dự án dùng chung (giữ nguyên focus ô tìm kiếm khi cập nhật).
 */
function renderPipeSidebar(box, {
  title = '',
  icon = 'layers',
  classPrefix = 'sv',
  headerActionHtml = '',
  searchId = '',
  searchValue = '',
  searchPlaceholder = uiText('Tìm dự án...'),
  extraTopHtml = '',
  itemsId = '',
  itemsCls = '',
  itemsHtml = '',
  preserveShell = true,
} = {}) {
  if (!box) return;
  if (preserveShell && itemsId) {
    const existing = box.querySelector('#' + itemsId);
    if (existing) {
      existing.innerHTML = itemsHtml;
      return;
    }
  }
  const p = classPrefix || 'sv';
  const iCls = itemsCls || `${p}-proj-items`;
  const searchHtml = searchId ? uiTemplate`
    <div class="${p}-side-search">
      ${ic('search')}
      <input class="input xs" id="${searchId}" type="search" value="${esc(searchValue || '')}" placeholder="${esc(searchPlaceholder || '')}">
    </div>` : '';
  box.innerHTML = uiTemplate`
    <div class="${p}-side-head">
      <div class="${p}-side-title">${ic(icon)}<b>${title}</b></div>
      ${headerActionHtml}
    </div>
    ${searchHtml}
    ${extraTopHtml}
    <div class="${iCls}"${itemsId ? ` id="${esc(itemsId)}"` : ''}>${itemsHtml}</div>`;
}

/**
 * Render nút bước trong thanh tiến trình (pipe-stepper).
 */
function renderPipeStep({ act, label, icon, done = false, active = false, title = '', enabled = true, wrapLabel = false }, n, { dataAttr, live = false } = {}) {
  const lbl = wrapLabel ? `<span>${esc(label)}</span>` : esc(label);
  return `<button class="btn sm sv-step pipe-step${done ? ' done fm-done' : ''}${active ? ' active' : ''}" data-${dataAttr}="${esc(act)}" ${live || !enabled ? 'disabled' : ''} title="${esc(title || '')}"><b>${done ? ic('check') : n}</b>${ic(icon)}${lbl}</button>`;
}

/**
 * Render thanh lọc cảnh dùng chung (#svFilter / #fmFilter / #afFilter).
 */
function renderShotFilters(id, items, cur) {
  return `<div class="filters" id="${esc(id)}">${items.map(([k, l]) =>
    `<button data-f="${esc(k)}" class="${cur === k ? 'on' : ''}">${l}</button>`
  ).join('')}</div>`;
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

/**
 * Render khối Tốc độ & Điều chỉnh luồng dùng chung cho SRT / Film / Affiliate.
 */
function renderPipeSpeed(d, {
  prefix = 'sv',
  showVideo = true,
  showThreadInputs = true,
  showPlanThreads = false,
  renderSelectId = '',
  renderLabel = '',
  renderTitle = '',
  etaText = '',
  hint = '',
  perDetailMode = 'short',
  imgLabel = '',
  vidLabel = '',
  vidSubText = '',
} = {}) {
  const cap = d.capacity || { accounts: 0, per_account: [], slots: 0, cpu_render: 1 };
  const st = d.settings || {};
  const per = cap.per_account || [];
  const vper = cap.vid_per_account || [];
  const lim = cap.limited_by === 'license' ? uiText(' · giới hạn bởi license')
    : cap.limited_by === 'total' ? uiTemplate` · giới hạn bởi Tổng số luồng (${cap.total_threads})` : '';

  let imgSub = '';
  let vidSub = vidSubText;
  if (perDetailMode === 'short') {
    const same = per.length && per.every((x) => x === per[0]);
    const perText = !per.length ? uiText('chưa có tài khoản dùng được')
      : same ? uiTemplate`${per.length} tài khoản × ${per[0]} luồng`
      : uiTemplate`${per.length} tài khoản (${per.join(' + ')} luồng)`;
    imgSub = `${perText}${lim}`;
    const vsame = vper.length && vper.every((x) => x === vper[0]);
    vidSub = vidSub || (!vper.length ? uiText('chưa có tài khoản dùng được')
      : vsame ? uiTemplate`${vper.length} tài khoản × ${vper[0]} luồng video`
      : uiTemplate`${vper.length} tài khoản (${vper.join(' + ')} luồng video)`);
  } else if (perDetailMode === 'list') {
    imgSub = per.length ? uiTemplate`${per.length} tài khoản (${per.join(' + ')} luồng ảnh)${lim}` : uiText('chưa có tài khoản dùng được');
    vidSub = vidSub || (vper.length ? uiTemplate`${vper.length} tài khoản (${vper.join(' + ')} luồng video)` : uiText('chưa có tài khoản dùng được'));
  }

  const iLbl = imgLabel || (perDetailMode === 'short' ? uiText('ảnh chạy cùng lúc') : uiText('ảnh cùng lúc'));
  const vLbl = vidLabel || (perDetailMode === 'short' ? uiText('clip chạy cùng lúc') : uiText('clip cùng lúc'));
  const rLbl = renderLabel || (prefix === 'fm' ? uiText('Luồng dựng phim') : prefix === 'af' ? uiText('Luồng dựng') : uiText('Luồng dựng video'));
  const opt = (n, cur) => `<option value="${n}" ${+cur === n ? 'selected' : ''}>${n}</option>`;

  const renderSelHtml = renderSelectId ? uiTemplate`
    <label class="field inline"><span>${rLbl}</span><select class="input xs select" id="${renderSelectId}"${renderTitle ? ` title="${esc(renderTitle)}"` : ''}>
      <option value="0" ${!st.render_threads ? 'selected' : ''}>Tự động (${cap.cpu_render})</option>${[1, 2, 3, 4].map((n) => opt(n, st.render_threads)).join('')}</select></label>` : '';

  const planAndRenderHtml = showPlanThreads ? uiTemplate`
    <div class="sv-row">
      <label class="field inline"><span>Luồng phân tích</span><select class="input xs select" id="${prefix}Plan" title="Số chat Muse viết mô tả cảnh song song">${[1, 2, 3, 4].map((n) => opt(n, st.plan_threads || 3)).join('')}</select></label>
      ${renderSelHtml}
    </div>` : renderSelHtml;

  const threadInputsHtml = showThreadInputs ? uiTemplate`
    <label class="field inline"><span>Luồng ảnh mỗi tài khoản</span>
      <input class="input xs num" type="number" id="${prefix}ImgThreads" min="1" max="1000" value="${per.length ? Math.max(...per) : 5}">
      <button class="btn ghost xs" id="${prefix}ImgApply" title="Áp dụng cho mọi tài khoản đang bật (giống sửa ở tab Tài khoản)">Áp dụng</button></label>
    ${showVideo ? uiTemplate`<label class="field inline"><span>Luồng video mỗi tài khoản</span>
      <input class="input xs num" type="number" id="${prefix}VidThreads" min="1" max="1000" value="${vper.length ? Math.max(...vper) : 5}">
      <button class="btn ghost xs" id="${prefix}VidApply" title="Áp dụng cho mọi tài khoản đang bật">Áp dụng</button></label>` : ''}` : '';

  return uiTemplate`<div class="sv-speed">
    <div class="sv-speed-head">${ic('zap')}<b>Tốc độ</b>${etaText ? `<small>${etaText}</small>` : ''}</div>
    ${capLiveHtml(cap)}
    <div class="sv-speed-now"><b>${cap.slots}</b><span>${iLbl}${imgSub ? `<small>${esc(imgSub)}</small>` : ''}</span></div>
    ${capOffHtml(cap.img_off, uiText('ảnh'))}
    ${showVideo ? uiTemplate`<div class="sv-speed-now"><b>${cap.vid_slots || 0}</b><span>${vLbl}${vidSub ? `<small>${esc(vidSub)}</small>` : ''}</span></div>${capOffHtml(cap.vid_off, 'clip')}` : ''}
    ${threadInputsHtml}
    ${planAndRenderHtml}
    ${hint ? `<small class="hint">${esc(hint)}</small>` : ''}
  </div>`;
}

/**
 * Áp dụng số luồng ảnh/video cho mọi tài khoản đang bật qua POST /api/srt/threads.
 */
async function applyPipeThreads(key, inputEl, onDone) {
  const n = Math.max(1, Math.min(1000, +(inputEl?.value) || 5));
  const cap = await api('POST', '/api/srt/threads', { [key]: n });
  const label = key === 'vid_threads' ? uiText('luồng video') : uiText('luồng ảnh');
  toast(uiTemplate`Đã đặt ${n} ${label}/tài khoản`, 'success', 2600);
  if (typeof onDone === 'function') onDone(cap);
  return cap;
}

/**
 * Render thanh trạng thái + thống kê chạy + nút tiện ích cuối header (chống tràn ngang).
 */
function renderPipeFoot({ msg = '', msgCls = '', data = null, actionsHtml = '', extraCls = 'sv-pipe-foot' }) {
  return uiTemplate`
    <div class="sv-acts sv-util-acts ${extraCls}">
      <span class="sv-msg${msgCls ? ' ' + msgCls : ''}">${esc(msg)}</span>
      ${data ? runStatsHtml(data) : ''}
      <div class="grow"></div>
      ${actionsHtml}
    </div>`;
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


const SV_AUDIO = '.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus,audio/*';
const svTime = (t) => { t = Math.max(0, +t || 0); const m = Math.floor(t / 60); const s = (t - m * 60).toFixed(1).padStart(4, '0'); return `${m}:${s}`; };
const svDur = (t) => { t = Math.round(+t || 0); return `${Math.floor(t / 60)}:${pad(t % 60)}`; };

function styleOptionsHtml(list, cur) {
  return (list || []).map((s) => `<option value="${esc(s.id)}" ${s.id === cur ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')
    + uiTemplate`<option value="custom" ${cur === 'custom' ? 'selected' : ''}>Tự viết phong cách…</option>`
    + (typeof stLearnedOptions === 'function' ? stLearnedOptions(cur) : '');     // 1.13.24: phong cách học từ video mẫu
}

function svStyleOptions(cur) { return styleOptionsHtml(SV.styles, cur); }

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

function svPlay(url, title) {
  const d = SV.data; if (!url && !d?.video_url) return;
  openModal({ title: title || d.name, icon: 'film', wide: true, body: `<video src="${esc(url || d.video_url)}" controls autoplay style="width:100%;border-radius:10px;background:#000"></video>`,
    foot: url ? [{ label: uiText('Đóng'), cls: 'ghost' }] : [{ label: uiText('Mở thư mục'), cls: 'ghost', icon: 'folder-open', onClick: () => openPath(d.video_path, true) }, { label: uiText('Đóng'), cls: 'ghost' }] });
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

/* ==================================================================== KHO GIỌNG MUSE (SHARED VOICE PICKER) */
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
    foot.push({ label: clearLabel, cls: 'ghost', onClick: () => { onClear?.(); } });
  }
  foot.push({ label: uiText('Đóng'), cls: 'secondary' });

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

/**
 * Render khối Nhạc nền dùng chung cho Làm phim (film.js) & Video Aff (affiliate.js).
 */
function renderPipeMusic(d, {
  modeHtml = '',
  noneHint = '',
  autoHint = '',
  uploadHint = uiText('Chưa có file — tải nhạc của bạn lên.'),
  srcChipHtml = '',
  allowDownload = false,
  delId = '',
  delTitle = '',
  runAttr = '',
  canAutoGen = true,
  autoGenTitle = '',
  fileId = '',
  volId = '',
  duckId = '',
  duckLabel = uiText('Tự nhỏ nhạc khi có lời nói'),
} = {}) {
  const st = d.settings || {};
  const mm = st.music_mode || 'auto';
  const live = !!d.busy;
  const vol = st.music_volume;
  return uiTemplate`<h3 class="card-title">${ic('music')}Nhạc nền</h3>
    ${modeHtml}
    ${mm === 'none' ? `<small class="hint">${noneHint}</small>` : uiTemplate`
    <div class="sv-audio">
      ${d.music_url ? uiTemplate`<div class="sv-audio-row"><audio src="${esc(d.music_url)}" controls preload="none"></audio></div>
        <div class="sv-audio-row">${srcChipHtml}<small class="sv-audio-name" title="${esc(st.music_name || '')}">${esc(st.music_name || '')}</small>
          ${allowDownload ? uiTemplate`<a class="btn ghost xs" href="${esc(d.music_url)}" download="${esc(st.music_name || 'nhac_nen.mp3')}" title="Tải file nhạc về máy">${ic('download')}Tải về</a>` : ''}
          <button class="btn ghost xs" id="${esc(delId)}"${delTitle ? ` title="${esc(delTitle)}"` : ''} ${live ? 'disabled' : ''}>${ic('trash')}</button></div>`
        : `<small class="hint">${mm === 'auto' ? autoHint : uploadHint}</small>`}
      <div class="sv-audio-row">
        ${mm === 'auto' ? `<button class="btn ghost xs" data-${esc(runAttr)}="music" ${live || !canAutoGen ? 'disabled' : ''}${autoGenTitle ? ` title="${esc(autoGenTitle)}"` : ''}>${ic('sparkles')}${d.music ? uiText('Muse tạo bản khác') : uiText('Muse tạo nhạc ngay')}</button>` : ''}
        <label class="btn ghost xs">${ic('upload')}Tải nhạc của bạn<input type="file" id="${esc(fileId)}" accept="${SV_AUDIO}" hidden></label>
      </div>
      <div class="sv-audio-row">
        <span class="sv-audio-lbl">${ic('music')}Âm lượng</span>
        <span class="sv-vol"><input type="range" id="${esc(volId)}" min="0" max="1" step="0.05" value="${vol}"><small class="mono">${Math.round(vol * 100)}%</small></span>
      </div>
      <label class="chk"><input type="checkbox" id="${esc(duckId)}" ${st.duck !== false ? 'checked' : ''}><span>${duckLabel}</span></label>
    </div>`}`;
}
