/* ====================================================================
 * LIBRARY & VIDEO MERGE MODULE (tách từ app.js)
 * Quản lý Thư viện ảnh/video, Inspector và hộp thoại Ghép video.
 * ==================================================================== */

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



function bindLibrary() {
  $('#btnMerge').onclick = () => openMergeDialog().catch((e) => toast(e.message, 'error'));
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

}
