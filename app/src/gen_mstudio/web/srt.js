/* ==================================================================== SRT → VIDEO SLIDE (srt.js) */
const SV = { list: [], styles: [], genres: [], langs: [], narrations: [], cur: store.get('srtCur', null), data: null, filter: 'all', limit: 60, loading: false, picked: new Set() };
const SV_STATUS = { new: uiText('Mới tạo'), scripting: uiText('Đang viết kịch bản'), voicing: uiText('Đang tạo giọng đọc'), analyzing: uiText('Đang nghe voice'), scripted: uiText('Đã có kịch bản'), planning: uiText('Đang phân tích'), planned: uiText('Đã phân tích'),
  refs: uiText('Ảnh nhân vật'), images: uiText('Ảnh cảnh'), clips: uiText('Clip động'), ready: uiText('Sẵn sàng dựng'), rendering: uiText('Đang dựng'), done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };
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
  if (typeof renderEngine === 'function') renderEngine();
  if (S.page !== 'srt') return;
  renderSrtList();
  if (p.id === SV.cur) {
    const shotsChanged = SV.data && (p.shots !== SV.data.shots || (p.shots > 0 && !(SV.data.shot_list || []).length));
    if (SV.data) { const { characters, ...rest } = p; Object.assign(SV.data, rest); renderSrtHead(); }   // summary.characters = số lượng, không ghi đè danh sách
    svReloadSoon(shotsChanged ? 50 : (['planning', 'images', 'refs', 'clips', 'scripting', 'voicing', 'analyzing'].includes(p.status) ? 1200 : 300));
  }
}

function renderSrtList() {
  const box = $('#svList');
  if (!box) return;
  const q = String(SV.search || '').trim().toLowerCase();
  const filtered = q ? SV.list.filter((p) => String(p.name || '').toLowerCase().includes(q)) : SV.list;
  const itemsHtml = filtered.length
    ? filtered.map((p) => {
      const pct = p.status === 'done' ? 100 : Math.round(p.progress || 0);
      const thumb = p.cover_url || p.thumb_url || '';
      const subSt = p.shots
        ? (p.images >= p.shots && p.status === 'done'
          ? uiText('Xong')
          : uiTemplate`${p.images}/${p.shots} ảnh${p.mode === 'film' ? ` · ${p.clips}/${p.shots} clip` : ''}`)
        : (SV_STATUS[p.status] || p.status);
      return `<button class="sv-proj-item ${p.id === SV.cur ? 'on' : ''}" data-sv="${p.id}">
        <div class="sv-proj-thumb">
          ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy">` : ic(p.mode === 'film' ? 'clapper' : 'captions')}
          ${p.duration ? `<span>${esc(svDur(p.duration))}</span>` : ''}
        </div>
        <div class="sv-proj-info">
          <b>${p.mode === 'film' ? uiTemplate`<span class="chip xs film">Phim</span>` : ''}${esc(p.name)}</b>
          <span class="sv-st st-${esc(p.status)}">${p.status === 'done' ? ic('check') : ''}${esc(subSt)}${p.busy ? ' …' : ''}</span>
          ${p.busy ? `<div class="bar"><i style="width:${Math.max(3, pct)}%"></i></div>` : ''}
        </div>
      </button>`;
    }).join('')
    : uiTemplate`<div class="sv-list-empty">${ic('captions')}<small>${q ? uiText('Không tìm thấy dự án') : uiText('Chưa có dự án SRT')}</small></div>`;

  renderPipeSidebar(box, {
    title: uiText('Danh sách dự án'),
    headerActionHtml: uiTemplate`<label class="icon-btn sm" for="svFile" title="Nhập file SRT mới">${ic('plus')}</label>`,
    searchId: 'svSearch',
    searchValue: SV.search || '',
    searchPlaceholder: uiText('Tìm dự án...'),
    itemsId: 'svProjItems',
    itemsHtml,
  });
}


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
    <details class="sv-basic-more" ${st.style === 'custom' || st.style_text ? 'open' : ''}>
      <summary>${ic('sliders')}<span>Tuỳ chỉnh phong cách &amp; nhân vật</span><small>${st.char_refs ? uiText('Đính kèm nhân vật') : uiText('Không đính kèm')} · ${st.auto_fix !== false ? uiText('Tự sửa prompt') : uiText('Tắt tự sửa')}</small></summary>
      <div class="sv-row sv-basic-more-body">
        <input class="input xs" id="svStyleText" style="flex:1;min-width:200px" value="${esc(st.style_text || '')}" placeholder="${esc(st.style === 'custom' ? uiText('Mô tả phong cách (tiếng Anh)…') : uiText('Thêm yêu cầu phong cách (tuỳ chọn), vd: muted colors, night scenes lit by lanterns'))}">
        <label class="chk"><input type="checkbox" id="svRefs" ${st.char_refs ? 'checked' : ''}><span>Đính kèm ảnh nhân vật</span></label>
        <label class="chk" title="Cảnh bị Muse từ chối / hỏi lại: tool nhờ Muse viết lại prompt cho hợp chính sách (giữ nhân vật, bối cảnh, ý nghĩa) rồi tự tạo lại; vẫn lỗi thì tạo khoảnh khắc yên bình"><input type="checkbox" id="svAutoFix" ${st.auto_fix !== false ? 'checked' : ''}><span>Tự sửa prompt từ chối</span></label>
      </div>
    </details>`;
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
        ${renderShotFilters('svFilter', [['all', uiText('Tất cả')], ['missing', uiText('Chưa có ảnh')], ...(film ? [['noclip', uiText('Chưa có clip')]] : []), ['error', uiText('Lỗi')]], SV.filter)}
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

function svSpeedHtml(d) {
  const cap = d.capacity || { accounts: 0, per_account: [], slots: 0, cpu_render: 1 };
  const st = d.settings || {};
  const film = st.mode === 'film';
  const left = (d.shot_list || []).filter((x) => !x.image_url).length;
  const cleft = film ? (d.shot_list || []).filter((x) => !x.clip_url).length : 0;
  const eta = (cap.slots && left ? left * 80 / cap.slots : 0) + (cap.vid_slots && cleft ? cleft * 85 / cap.vid_slots : 0);   // đo thật: ~80 giây/ảnh, ~85 giây/clip
  const etaText = eta ? uiTemplate`≈ ${Math.ceil(eta / 60)} phút cho ${left ? uiTemplate`${left} ảnh` : ''}${left && cleft ? ' + ' : ''}${cleft ? `${cleft} clip` : ''} còn lại` : '';
  return renderPipeSpeed(d, {
    prefix: 'sv',
    showVideo: film,
    showThreadInputs: true,
    showPlanThreads: true,
    renderSelectId: 'svRender',
    renderTitle: uiText('Số cảnh ffmpeg dựng song song'),
    etaText,
    hint: uiText('Nhanh nhất là thêm tài khoản Muse (tab Tài khoản): mỗi tài khoản có nhóm luồng riêng. Đặt quá nhiều luồng cho 1 tài khoản, Muse có thể chặn hoặc treo bớt.'),
  });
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
  const activeAct = live ? ({ scripting: story ? 'voice' : 'script', voicing: 'voice', analyzing: story ? 'voice' : 'plan', planning: 'plan', refs: 'refs', images: 'images', clips: 'clips', rendering: 'render' }[d.status] || '') : '';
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
  const castChars = (d.characters || []).slice(0, 4);
  const castAvatars = castChars.map((c) => {
    const ini = String(c.name || '?').trim().slice(0, 2).toUpperCase();
    return c.ref_url
      ? `<button type="button" class="sv-cast-av" data-svscrollchars title="${esc(c.name)}"><img src="${esc(c.ref_url)}" alt="${esc(c.name)}"></button>`
      : `<button type="button" class="sv-cast-av is-txt" data-svscrollchars title="${esc(c.name)}">${esc(ini)}</button>`;
  }).join('');
  box.innerHTML = uiTemplate`
    <div class="sv-head-top sv-pipe-top">
      <div class="sv-title">
        <b>${film ? uiText('<span class="chip xs film">Phim</span>') : ''}${esc(d.name)}</b>
        <small>${hasCues ? uiTemplate`${d.shots} cảnh · ${svDur(d.duration)} · ${d.images}/${d.shots} ảnh${film ? ` · ${d.clips}/${d.shots} clip` : ''}` : (story ? uiText('Phim kể chuyện · chưa có lời kể') : uiTemplate`Phim từ ý tưởng · ~${st.minutes} phút`)}</small>
      </div>
      <div class="sv-pipe-right">
        <div class="sv-cast-stack" title="Nhân vật cố định của dự án">
          ${castAvatars}
          <button type="button" class="sv-cast-av is-add" data-svscrollchars title="Xem / chỉnh danh sách nhân vật cố định">${ic('plus')}</button>
        </div>
        <span class="cfg-divider"></span>
        ${live || d.auto_retry ? uiTemplate`<button class="btn danger sm" id="svStop">${ic('square')}Dừng</button>` : ''}
        <button class="btn primary-alt sm" data-svrun="${allAct}" ${live ? 'disabled' : ''} title="${esc(allTitle)}">${ic('play')}${hasPlan ? uiText('Chạy tiếp tất cả') : uiText('Chạy tất cả')}</button>
      </div>
    </div>
    ${live || pct > 0 ? `<div class="bar sv-pipe-bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>` : ''}
    <div class="pipe-stepper sv-pipe-stepper">
      ${steps.map(([act, label, icon, title, enabled = true, done = false], i) => renderPipeStep({ act, label, icon, title, enabled, done, active: activeAct === act }, i + 1, { dataAttr: 'svrun', live })).join('')}
    </div>
    ${renderPipeFoot({
      msg: uiMessage(d.message) || SV_STATUS[d.status] || '',
      data: d,
      actionsHtml: uiTemplate`
        ${hasCues ? uiTemplate`<a class="btn ghost xs" href="/api/srt/${d.id}/srt" download title="Tải file phụ đề .srt">${ic('download')}Xuất SRT</a>` : ''}
        ${d.out_exists ? uiTemplate`<button class="btn ghost xs" data-projdir="${d.project_id}" title="Thư mục riêng của dự án: ${esc(d.out_dir)}">${ic('folder')}Thư mục</button>` : ''}
        ${d.video_url ? uiTemplate`<button class="btn xs" id="svPlay">${ic('play')}Xem ${film ? uiText('phim') : 'video'}</button><button class="btn ghost xs" id="svReveal" title="Mở thư mục chứa video">${ic('folder-open')}</button>` : ''}
        <button class="btn ghost xs btn-danger-subtle" id="svDel" title="Xoá dự án (giữ nguyên ảnh/video đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>`,
    })}`;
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
  const isGrid = shotListCls().includes('grid');
  box.innerHTML = items.map((s) => {
    const busy = ['queued', 'running'].includes(s.task_status);
    const cbusy = ['queued', 'running'].includes(s.clip_status);
    const bad = !s.image_url && (s.error || ['error', 'stopped'].includes(s.task_status));
    const cbad = film && s.image_url && !s.clip_url && (s.clip_error || ['error', 'stopped'].includes(s.clip_status));
    const done = !!s.image_url && (!film || !!s.clip_url || (!cbusy && !cbad));
    const stPill = busy
      ? `<span class="sv-shot-pill run">${ic('play')}${s.task_status === 'running' ? `${Math.round(s.task_progress || 0)}%` : uiText('Chờ')}</span>`
      : cbusy
        ? `<span class="sv-shot-pill run">${ic('video')}Clip ${Math.round(s.clip_progress || 0)}%</span>`
        : bad || cbad
          ? `<span class="sv-shot-pill err">${ic('alert')}${uiText('Lỗi')}</span>`
          : done && s.image_url
            ? `<span class="sv-shot-pill ok">${ic('check')}${uiText('Xong')}</span>`
            : `<span class="sv-shot-pill wait">${uiText('Chờ')}</span>`;
    const clipTag = !film || !s.image_url ? '' : s.clip_url ? uiTemplate`<button class="sv-clip-tag ok" data-clip="${esc(s.clip_url)}" title="Xem clip động${+s.clip_soft ? uiText(' (bản chuyển động nhẹ)') : ''}">${ic('play')}clip${+s.clip_soft ? uiText(' · nhẹ') : ''}</button>`
      : cbusy ? `<span class="sv-clip-tag">${s.clip_status === 'running' ? `clip ${Math.round(s.clip_progress || 0)}%` : uiText('chờ clip')}</span>`
      : cbad ? uiText('<span class="sv-clip-tag bad">clip lỗi</span>') : '';
    const editing = !isGrid || SV.editShotId === s.id;
    if (isGrid) {
      return uiTemplate`<div class="sv-shot sv-shot-card ${bad || cbad ? 'bad' : ''} ${SV.picked.has(s.id) ? 'picked' : ''}" data-sid="${s.id}">
        <div class="sv-shot-head">
          <label class="sv-pick" title="Chọn cảnh này"><input type="checkbox" data-pick ${SV.picked.has(s.id) ? 'checked' : ''}></label>
          <span class="sv-shot-label">${ic('film')}<b>Cảnh ${s.id}</b> · <em class="mono">${svTime(s.start)}–${svTime(s.end)}</em></span>
          ${stPill}
        </div>
        <div class="sv-thumb" style="aspect-ratio:${ratio}">
          ${s.image_url
            ? `<img src="${esc(s.image_url)}" loading="lazy" alt="" data-zoom="${esc(s.image_url)}">`
            : `<span>${busy ? (s.task_status === 'running' ? uiTemplate`Đang tạo ${Math.round(s.task_progress || 0)}%` : uiText('Chờ tạo')) : bad ? uiText('Lỗi tạo ảnh') : uiText('Chưa có ảnh')}</span>`}
          ${clipTag}
          <div class="sv-shot-scrim">
            <button type="button" class="btn xs" data-regen title="Tạo lại ảnh cảnh này" ${busy || SV.data.busy ? 'disabled' : ''}>${ic('refresh')}Tạo lại</button>
            <button type="button" class="btn xs" data-fixone title="AI sửa mô tả cho hợp chính sách rồi tạo lại" ${busy || SV.data.busy || !s.scene ? 'disabled' : ''}>${ic('wand')}AI sửa</button>
            <button type="button" class="btn xs" data-svedit="${s.id}" title="Sửa mô tả hình ảnh / chuyển động">${ic('pencil')}Sửa</button>
            ${film && s.image_url ? uiTemplate`<button type="button" class="btn xs" data-regclip title="Tạo lại clip động" ${cbusy || SV.data.busy ? 'disabled' : ''}>${ic('video')}Clip</button>` : ''}
          </div>
        </div>
        <div class="sv-shot-foot">
          <div class="sv-shot-quote" title="${esc(s.text)}">${s.text ? `“${esc(s.text)}”` : uiText('<span class="muted">(không lời thoại)</span>')}</div>
          ${editing ? `<div class="sv-shot-edit-box">
            <textarea class="input xs sv-scene" rows="2" placeholder="Mô tả hình ảnh (Muse viết ở bước Phân tích)">${esc(s.scene || '')}</textarea>
            ${film ? uiTemplate`<textarea class="input xs sv-motion" rows="1" placeholder="Chuyển động trong clip (tiếng Anh)…">${esc(s.motion || '')}</textarea>` : ''}
            <div class="sv-shot-edit-tags">
              ${(s.characters || []).map((c) => `<span class="chip xs">${esc(names[c] || c)}</span>`).join('')}
              ${s.fixed ? uiTemplate`<span class="chip xs fix">AI đã sửa</span><button class="btn ghost xs" data-restore title="Khôi phục mô tả gốc">${ic('rotate')}</button>` : ''}
              <div class="grow"></div>
              <button type="button" class="btn ghost xs" data-svedit="${s.id}">Đóng</button>
            </div>
          </div>` : ''}
          ${bad && s.error ? `<small class="sv-err">${esc(s.error)}</small>` : ''}
          ${cbad && s.clip_error ? `<small class="sv-err">Clip: ${esc(s.clip_error)}</small>` : ''}
        </div>
      </div>`;
    }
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


function bindSrt() {
  $('#btnSvStory').onclick = () => openStoryCreate();          // 1.13.12 phim kể chuyện
  $('#svFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { toast(uiText('File SRT quá lớn (tối đa 2 MB)'), 'error'); return; }
    if (!SV.styles.length) { try { const r = await api('GET', '/api/srt'); SV.styles = r.styles || []; } catch { /* ignore */ } }
    openSrtImport(f, await svReadFile(f));
  };
  $('#svList').addEventListener('input', (e) => {
    if (e.target.id === 'svSearch') { SV.search = e.target.value; renderSrtList(); }
  });
  $('#svList').onclick = (e) => {
    const b = e.target.closest('[data-sv]'); if (!b) return;
    SV.cur = +b.dataset.sv; store.set('srtCur', SV.cur); resetPipeState(SV);
    renderSrtList(); loadSrtDetail();
  };
  const main = $('#svMain');
  main.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-svscrollchars]')) {
      const ch = $('#svChars');
      if (ch) ch.closest('.sv-chars')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const edBtn = t.closest('[data-svedit]');
    if (edBtn) {
      const sid = +edBtn.dataset.svedit;
      SV.editShotId = SV.editShotId === sid ? null : sid;
      renderSrtShots();
      return;
    }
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
      try { await api('DELETE', `/api/srt/${SV.cur}`); SV.cur = null; SV.data = null; resetPipeState(SV); store.set('srtCur', null); loadSrt(); } catch (err) { toast(err.message, 'error'); }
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
      try { await applyPipeThreads('vid_threads', $('#svVidThreads'), () => loadSrtDetail()); } catch (err) { toast(err.message, 'error', 5000); }
      return;
    }
    if (t.closest('#svImgApply')) {
      try { await applyPipeThreads('img_threads', $('#svImgThreads'), () => loadSrtDetail()); } catch (err) { toast(err.message, 'error', 5000); }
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
