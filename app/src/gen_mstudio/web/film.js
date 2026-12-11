/* ==================================================================== LÀM PHIM A–Z & PHIM BỘ (film.js) */
const FM = { list: [], styles: [], genres: [], langs: [], cur: store.get('filmCur', null), data: null, creating: false,
  filter: 'all', limit: 40, picked: new Set(), narrVoice: store.get('filmNarrVoice', null) };
const FM_STATUS = { new: uiText('Mới tạo'), scripting: uiText('Đang viết kịch bản'), scripted: uiText('Đã có kịch bản'), planning: uiText('Đang phân tích cảnh'), planned: uiText('Đã có kịch bản'), music: uiText('Đang tạo nhạc'), dubbing: uiText('Đang lồng tiếng'),
  refs: uiText('Ảnh nhân vật'), images: uiText('Ảnh cảnh'), clips: uiText('Clip thoại'), ready: uiText('Sẵn sàng dựng'), rendering: uiText('Đang dựng phim'),
  done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };
// 1.11.0: kiểu phim — thoại (nhân vật tự nói, mặc định) | thuyết minh kể chuyện ngôi thứ 3 (kiểu kênh kể chuyện YouTube)
const FM_STORY = [['drama', uiText('Phim có thoại'), 'users', uiText('Nhân vật tự nói lời thoại trong từng clip (như phim truyền hình)')],
  ['narrated', uiText('Thuyết minh kể chuyện'), 'mic', uiText('Người dẫn chuyện (ngôi thứ 3) kể suốt phim, hình minh hoạ theo lời kể; nhân vật thỉnh thoảng nói 1 câu ở khoảnh khắc cao trào — kiểu kênh kể chuyện YouTube')]];
const FM_MUSIC = [['none', uiText('Không nhạc'), 'x', uiText('Phim chỉ có tiếng thoại của nhân vật')],
  ['auto', uiText('Muse tạo'), 'sparkles', uiText('Muse sáng tác nhạc nền không lời hợp phim')],
  ['upload', uiText('File của tôi'), 'upload', uiText('Dùng file nhạc của bạn (mp3, wav, m4a…)')]];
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
  if (SV.data) renderSrtShots();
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
  if (typeof renderEngine === 'function') renderEngine();
  if (S.page !== 'film' || FM.kind === 'series') return;
  renderFilmList();
  if (p.id === FM.cur && !FM.creating) {
    if (FM.data) { const { characters, ...rest } = p; Object.assign(FM.data, rest); renderFilmHead(); }   // characters = số lượng
    fmReloadSoon(['scripting', 'planning', 'music', 'images', 'refs', 'clips', 'dubbing'].includes(p.status) ? 1500 : 300);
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
  return styleOptionsHtml(FM.styles, cur);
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
          ${renderShotFilters('fmFilter', [['all', uiText('Tất cả')], ['missing', uiText('Chưa có ảnh')], ['noclip', uiText('Chưa có clip')], ['error', uiText('Lỗi')]], FM.filter)}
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
      <p>Bạn chỉ cần nhập ý tưởng và chọn cài đặt. Tool tự làm tiếp: Muse viết kịch bản có thoại → vẽ nhân vật → vẽ từng cảnh → quay từng cảnh thành clip có nhân vật <b>tự nói</b> (giọng cố định suốt phim) → tool dựng thành phim hoàn chỉnh kèm phụ đề.</p></div></div>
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
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="fmStyle">${fmStyleOptions(dr.style || 'co_trang')}</select></label>
      <label class="field"><span>Yêu cầu thêm về hình <em>(tuỳ chọn)</em></span><input class="input" id="fmStyleText" value="${esc(dr.style_text || '')}" placeholder="vd: night scenes lit by lanterns"></label>
    </div>
    <div class="fm-grid wide">
      <label class="field"><span>Tỷ lệ khung hình</span>${seg('fmRatio', [['16:9', '16:9 YouTube'], ['9:16', '9:16 Shorts'], ['1:1', '1:1']], dr.ratio || '16:9')}</label>
      <label class="field"><span>Nhạc nền</span>${seg('fmMusic', FM_MUSIC, ['auto', 'upload', 'none'].includes(dr.music_mode) ? dr.music_mode : 'none')}</label>
      <div class="field fm-dub-field"><span>Giọng nhân vật / dẫn chuyện</span>
        <div id="fmDubKey"></div>
        <div id="fmAccentWrap" class="sv-row" style="margin-top:6px">
          <label class="field inline" title="Cả phim dùng 1 vùng giọng — nhân vật khác nhau ở tuổi, âm vực, chất giọng"><span>Giọng vùng</span><select class="input xs select" id="fmAccent">${svOpts(FM.accents || [], dr.accent || 'north')}</select></label>
        </div>
      </div>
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
  box.innerHTML = uiTemplate`${ic('info')}<span>${fmActs($('#fmMinutes')?.value, pace)} · ~${n} shot (${kinds}) → Muse tạo ${n} ảnh + ${n} clip + vài ảnh nhân vật. Tool tự nghe lại từng clip, clip thiếu/sai lời thì tạo lại (tối đa 3 lần). Mỗi clip ~2 phút; nhiều tài khoản / luồng video chạy song song nhanh hơn.</span>`;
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
  const dub = !!(FM.narrVoice && FM.narrVoice.id);
  const storyMode = $('#fmStory button.on')?.dataset.v || 'drama';
  const narrator = !!$('#fmNarr')?.checked || storyMode === 'narrated';
  const narrVoice = dub
    ? { narrator_voice: FM.narrVoice.id, narrator_voice_name: FM.narrVoice.name || '' }
    : {};
  return { idea: ($('#fmIdea')?.value || '').trim(), ...genreVal('fmGenre'), minutes: Math.max(1, Math.min(90, +$('#fmMinutes').value || 2)),
    lang: $('#fmLang').value, style: $('#fmStyle').value, style_text: $('#fmStyleText').value.trim(),
    ratio: $('#fmRatio button.on')?.dataset.v || '16:9', music_mode: $('#fmMusic button.on')?.dataset.v || 'none',
    narrator, subtitles: $('#fmSubs').checked, auto_fix: $('#fmAutoFix').checked,
    accent: $('#fmAccent')?.value || 'north', dub, ...narrVoice,
    story_mode: storyMode, pace: $('#fmPace button.on')?.dataset.v || 'flow',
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
  if (st.dub && S.vt && !S.vt.pending && !(S.vt.has_key || S.vt.ready)) { toast(uiText('Chưa có tài khoản Muse nào được bật — vào Cài đặt › Tài khoản để thêm & đăng nhập trước'), 'error', 6000); return; }
  store.set('filmDraft', { ...st, idea: '', own: [] });
  const btns = $$('#fmGo, #fmCreateOnly'); btns.forEach((b) => { b.disabled = true; });
  try {
    const d = await api('POST', '/api/film', { name: $('#fmName').value.trim(), settings: st });
    FM.cur = d.id; store.set('filmCur', d.id); FM.data = d; resetPipeState(FM, { creating: false, limit: 40 });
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
  const mains = (d.characters || []).filter((c) => (d.main || []).includes(c.id));
  const refsDone = !!(has && mains.length && mains.every((c) => c.ref_url));
  // 1.13.4: kịch bản viết dở (Muse lỗi giữa chừng — khách 7/11: 40/200 shot) → nút "Viết nốt kịch bản", không phải viết lại
  const partial = !!d.script_partial;
  const steps = [
    partial
      ? ['script', uiTemplate`Viết nốt kịch bản ${d.shots}/${d.shots_planned}`, 'sparkles', false, uiText('Muse lỗi giữa chừng — viết nốt các cảnh còn thiếu, giữ nguyên shot, ảnh và clip đã có'), true]
      : ['script', has ? uiText('Viết lại kịch bản') : uiText('Kịch bản'), 'sparkles', has, uiText('Muse viết nhân vật, giọng nói, bối cảnh và từng cảnh có thoại'), !(d.images > 0)],
    ...(st.music_mode === 'auto' ? [['music', d.music ? uiText('Tạo lại nhạc') : uiText('Nhạc nền'), 'music', !!d.music, uiText('Muse sáng tác nhạc nền không lời hợp phim'), has]] : []),
    ['refs', uiText('Ảnh nhân vật'), 'users', refsDone, uiText('Ảnh tham chiếu cho nhân vật chính'), has],
    ['images', uiTemplate`Ảnh cảnh${has ? ` ${d.images}/${d.shots}` : ''}`, 'images', has && d.images === d.shots, uiText('Tạo ảnh khung hình cho các cảnh chưa có / bị lỗi'), has],
    ['clips', uiTemplate`Clip thoại${has ? ` ${d.clips}/${d.shots}` : ''}`, 'video', has && d.clips === d.shots, uiText('Ảnh cảnh → clip Muse có nhân vật nói lời thoại'), d.images > 0],
    ...(st.dub ? [['dub', uiTemplate`Lồng tiếng${has ? ` ${(d.shot_list || []).filter((x) => x.dub_url).length}/${(d.shot_list || []).filter((x) => (x.lines || []).length === 1).length}` : ''}`, 'mic',
      has && (d.shot_list || []).filter((x) => (x.lines || []).length === 1).every((x) => x.dub_url), uiText('Kho giọng Muse đọc lại mọi câu thoại bằng giọng cố định của từng nhân vật'), has]] : []),
    ['render', uiText('Dựng phim'), 'film', !!d.video_url, partial ? uiText('Viết nốt kịch bản trước khi dựng phim') : uiText('Nối clip + phụ đề khớp tiếng nói + nhạc nền'), d.clips > 0 && !partial],
  ];
  const activeAct = live ? ({ scripting: 'script', planning: 'script', music: 'music', refs: 'refs', images: 'images', clips: 'clips', dubbing: 'dub', rendering: 'render' }[d.status] || '') : '';
  const step = ([act, label, icon, done, title, enabled], n) => renderPipeStep({ act, label, icon, done, active: activeAct === act, title, enabled }, n, { dataAttr: 'fmrun', live });
  const partialNote = partial ? uiTemplate`<div class="sv-msg fm-partial">${ic('alert')}<b>Kịch bản mới viết ${d.shots}/${d.shots_planned} shot</b> — Muse lỗi giữa chừng nên phim đang bị ngắn. Bấm <b>Chạy tiếp tự động</b> hoặc <b>Viết nốt kịch bản</b> để viết các cảnh còn thiếu (giữ nguyên ảnh và clip đã có).</div>` : '';
  box.innerHTML = uiTemplate`
    <div class="sv-head-top sv-pipe-top">
      <div class="sv-title">${d.series ? uiTemplate`<button class="btn ghost xs sr-crumb" data-srback="${d.series.id}" title="Về phim bộ">${ic('chevron-left')}${esc(d.series.name)} · Tập ${d.series.episode}/${d.series.total}</button>` : ''}<b>${esc(d.name)}</b><small>${has ? uiTemplate`~${svDur(d.duration)} · ${(d.scenes || []).length ? uiTemplate`${d.scenes.length} cảnh · ` : ''}${partial ? uiTemplate`${d.shots}/${d.shots_planned} shot (kịch bản dở)` : uiTemplate`${d.shots} shot`} · ${Number(d.lines || 0)} câu thoại · ${(d.characters || []).length} nhân vật` : uiTemplate`Ý tưởng · ~${st.minutes} phút (${fmActs(st.minutes, st.pace)}, ~${fmScenes(st.minutes, st.pace)} shot) · chưa có kịch bản`}</small></div>
      <div class="sv-pipe-right">
        <span class="sv-st st-${esc(d.status)}">${esc(FM_STATUS[d.status] || d.status)}</span>
        ${live || d.auto_retry ? uiTemplate`<button class="btn danger sm" id="fmStop">${ic('square')}Dừng</button>` : ''}
        <button class="btn primary-alt sm" data-fmrun="${has ? 'continue' : 'all'}" ${live ? 'disabled' : ''} title="Tự chạy hết các bước còn thiếu">${ic('play')}${has ? uiText('Chạy tiếp tự động') : uiText('Làm phim tự động')}</button>
      </div>
    </div>
    ${partialNote}
    ${fmStoryHtml(d)}
    <div class="bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>
    <div class="pipe-stepper sv-pipe-stepper">
      ${steps.map((x, i) => step(x, i + 1)).join('')}
    </div>
    ${renderPipeFoot({
      msg: uiMessage(d.message) || '',
      data: d,
      extraCls: 'sv-pipe-foot',
      actionsHtml: uiTemplate`
        ${has ? uiTemplate`<a class="btn ghost xs" href="/api/film/${d.id}/srt" download title="Tải phụ đề .srt">${ic('download')}SRT</a>` : ''}
        ${d.out_exists ? uiTemplate`<button class="btn ghost xs" data-projdir="${d.project_id}" title="Thư mục riêng của dự án: ${esc(d.out_dir)}">${ic('folder')}Thư mục dự án</button>` : ''}
        ${d.video_url ? uiTemplate`<button class="btn xs" id="fmPlay">${ic('play')}Xem phim</button><button class="btn ghost xs" id="fmReveal" title="Mở thư mục chứa phim">${ic('folder-open')}</button>` : ''}
        <button class="btn ghost xs btn-danger-subtle" id="fmDel" title="Xoá dự án (giữ nguyên ảnh/clip/phim đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>`,
    })}`;
}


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
        <div class="sv-audio-row fm-vol">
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
          ${['drama', 'flow'].includes(st.pace || 'flow') ? uiTemplate`<label class="field inline" title="Muse đọc thoại chậm hơn người thật. Dựng nhanh hơn chút cho đối đáp tự nhiên — tiếng giữ nguyên cao độ, hình nhanh theo nên khẩu hình vẫn khớp. Không áp cho câu lồng tiếng Muse."><span>Tốc độ thoại</span><select class="input xs select" id="fmETalk">${FM_TALK.map(([v, l]) => `<option value="${v}" ${Math.abs((+st.talk_speed || 1.1) - v) < 0.01 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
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
  const shots = d.shot_list || [];
  const left = shots.filter((x) => !x.image_url).length || (shots.length ? 0 : fmScenes(st.minutes, st.pace, st.story_mode));
  const cleft = shots.filter((x) => !x.clip_url).length || (shots.length ? 0 : fmScenes(st.minutes, st.pace, st.story_mode));
  const eta = (cap.slots && left ? left * 80 / cap.slots : 0) + (cap.vid_slots && cleft ? cleft * 140 / cap.vid_slots : 0);   // đo thật: ~80 s/ảnh, ~140 s/clip thoại
  return renderPipeSpeed(d, {
    prefix: 'fm',
    showVideo: true,
    showThreadInputs: true,
    renderSelectId: 'fmERender',
    perDetailMode: 'list',
    etaText: eta ? uiTemplate`≈ ${Math.ceil(eta / 60)} phút cho phần còn lại` : '',
    hint: uiText('Nhanh nhất là thêm tài khoản Muse (Cài đặt › Tài khoản). Đặt quá nhiều luồng cho 1 tài khoản, Muse có thể chặn bớt.'),
  });
}

/* ---------------- nhạc nền */
function fmMusicHtml(d) {
  const st = d.settings || {};
  const mm = ['auto', 'upload', 'none'].includes(st.music_mode) ? st.music_mode : 'none';
  const src = st.music_src === 'upload' ? uiText('<span class="chip xs">File của bạn</span>') : uiText('<span class="chip xs">Muse tạo</span>');
  return renderPipeMusic(d, {
    modeHtml: `<div class="seg seg-sm sv-mode" id="fmMusicMode">${FM_MUSIC.map(([v, l, icon, title]) => `<button type="button" data-v="${v}" class="${v === mm ? 'on' : ''}" title="${esc(title)}">${ic(icon)}${l}</button>`).join('')}</div>`,
    noneHint: uiText('Phim chỉ có tiếng thoại của nhân vật.'),
    autoHint: uiText('Chưa có nhạc — bấm Tạo nhạc nền (hoặc chạy tự động) để Muse sáng tác nhạc không lời hợp phim.'),
    uploadHint: uiText('Chưa có file — tải nhạc của bạn lên.'),
    srcChipHtml: src,
    allowDownload: true,
    delId: 'fmMusicDel',
    delTitle: uiText('Bỏ nhạc này'),
    runAttr: 'fmrun',
    canAutoGen: d.shots > 0,
    autoGenTitle: uiText('Muse sáng tác bản nhạc mới (thay bản cũ)'),
    fileId: 'fmMusicFile',
    volId: 'fmMusicVol',
    duckId: 'fmDuck',
    duckLabel: uiText('Tự nhỏ nhạc khi nhân vật nói'),
  });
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
          ${s.dub_url ? uiTemplate`<button class="chip xs ok" data-dubplay="${esc(s.dub_url)}" title="Nghe câu lồng tiếng Muse (${(+s.dub_dur || 0).toFixed(1)} s)">${ic('mic')}lồng tiếng</button>` : ''}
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
  const lang = (S.page === 'aff' ? (AF.creating ? $('#afLang')?.value : AF.data?.settings?.lang)
    : S.page === 'srt' ? SV.data?.settings?.lang
    : S.page === 'dub' ? (typeof DB !== 'undefined' && DB.lang)
    : ((FM.kind === 'series' ? SR.creating : FM.creating) ? $('#fmLang')?.value : FM.data?.settings?.lang)) || '';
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
// Trạng thái kho giọng Muse ngay tại chỗ chọn lồng tiếng (không phải vào Cài đặt)
function vtKeyHtml() {
  const vt = S.vt;
  if (!vt || vt.pending) return uiText('<small class="hint">Đang kiểm tra kho giọng Muse…</small>');
  if (vt.has_key || vt.ready) return `<small class="hint vt-ok">${ic('check')}Kho giọng Muse sẵn sàng · ${Number(vt.voice_count || 0).toLocaleString(MuseI18n.locale)} giọng (${vt.accounts || 1} tài khoản)</small>`;
  return uiText('<small class="hint warn-text">Chưa có tài khoản Muse nào được bật — vào Cài đặt › Tài khoản để thêm &amp; đăng nhập.</small>');
}
let _vtWaiters = [];
function vtEnsure(then) {
  if (S.vt && !S.vt.pending) { then?.(); return; }
  if (then) _vtWaiters.push(then);
  if (!S.vt) {
    S.vt = { has_key: false, pending: true };
    const flush = () => { const fns = _vtWaiters.splice(0); fns.forEach((fn) => fn()); };
    api('GET', '/api/muse/voices/status')
      .then((r) => { S.vt = r; if (typeof vtInfo === 'function') vtInfo(r); flush(); })
      .catch(() => { S.vt = { has_key: false }; flush(); });
  }
}
// Phim thuyết minh → luôn có người dẫn; gợi ý bật giọng cố định Muse để giọng kể đồng nhất cả phim
function fmStoryPicked(mode, initial = false) {
  const narr = $('#fmNarr'); const narrated = mode === 'narrated';
  if (narr) { if (narrated) narr.checked = true; narr.disabled = narrated; }
  if (narrated && !initial) {
    toast(uiText('Phim thuyết minh: đã bật người dẫn chuyện — bạn có thể chọn 1 giọng Muse cố định để giọng kể đồng nhất cả phim'), 'info', 4500);
  }
}
function fmDubCreateRefresh() {
  const box = $('#fmDubKey');
  const accWrap = $('#fmAccentWrap');
  const v = FM.narrVoice;
  const hasVoice = !!(v && v.id);
  const lang = $('#fmLang')?.value || 'vi';
  if (accWrap) accWrap.hidden = hasVoice || lang !== 'vi';
  if (!box) return;
  box.hidden = false;
  const keyHtml = hasVoice ? vtKeyHtml() : '';
  box.innerHTML = uiTemplate`
    <div class="sv-row" style="gap:6px;flex-wrap:wrap">
      <button type="button" class="btn ghost xs" id="btnFmNarrVoicePick">${ic('mic')}${esc(hasVoice ? v.name : uiText('Giọng gốc Muse (bấm để chọn giọng cố định)'))}</button>
      ${hasVoice ? uiTemplate`<button type="button" class="vt-play" data-vtsample="${esc(v.id)}" title="Nghe thử giọng Muse này (miễn phí)">${ic('play')}</button>
        <button type="button" class="btn ghost xs" data-fmnarrvoice-clear title="Bỏ chọn để dùng lại giọng gốc Muse">${ic('x')}</button>` : ''}
    </div>` + keyHtml;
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
  if (!S.vt || S.vt.pending) { vtEnsure(() => renderFilmDub()); return; }
  if (FM.data.settings?.dub && (S.vt.has_key || S.vt.ready) && !FM.vtVoices && !FM.vtLoading) {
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
      SR.cur = +sb.dataset.sr; resetPipeState(SR, { creating: false }); store.set('seriesCur', SR.cur);
      renderSeriesList(); loadSeriesDetail(); return;
    }
    if (e.target.closest('[data-fmnew]')) { FM.creating = true; renderFilmList(); renderFilmMain(); return; }
    if (e.target.closest('[data-queue]')) { openQueue('film'); return; }
    const b = e.target.closest('[data-fm]'); if (!b) return;
    FM.cur = +b.dataset.fm; store.set('filmCur', FM.cur); resetPipeState(FM, { creating: false, limit: 40 });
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
    const segb = t.closest('#fmRatio [data-v], #fmMusic [data-v], #fmStory [data-v], #fmPace [data-v]');
    if (segb) {
      $$('button', segb.parentElement).forEach((x) => x.classList.toggle('on', x === segb)); fmUpdateEstimate();
      if (segb.closest('#fmStory')) { fmStoryPicked(segb.dataset.v); fmDubCreateRefresh(); vtEnsure(fmDubCreateRefresh); }
      return;
    }
    if (t.closest('#btnFmNarrVoicePick')) {
      openMuseVoicePicker({
        title: uiText('Chọn giọng Muse cho Người dẫn chuyện'),
        currentId: FM.narrVoice?.id || '',
        defaultLang: $('#fmLang')?.value || 'vi',
        allowClear: true,
        clearLabel: uiText('Tự động chọn giọng phù hợp'),
        onClear: () => { FM.narrVoice = null; store.set('filmNarrVoice', null); fmDubCreateRefresh(); },
        onPick: (v) => { FM.narrVoice = { id: v.id, name: v.name }; store.set('filmNarrVoice', FM.narrVoice); fmDubCreateRefresh(); toast(uiTemplate`Đã chọn giọng Muse “${v.name}” cho Người dẫn chuyện`, 'success', 2500); },
      });
      return;
    }
    if (t.closest('[data-fmnarrvoice-clear]')) { FM.narrVoice = null; store.set('filmNarrVoice', null); fmDubCreateRefresh(); return; }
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
      try { await api('DELETE', `/api/film/${FM.cur}`); FM.cur = null; FM.data = null; resetPipeState(FM, { limit: 40 }); store.set('filmCur', null); loadFilm(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (t.closest('#fmLogoDel')) { fmSave({ logo: '' }); return; }
    const mm = t.closest('#fmMusicMode [data-v]');
    if (mm) { if (mm.dataset.v !== FM.data.settings?.music_mode) fmSave({ music_mode: mm.dataset.v }); return; }
    if (t.closest('#fmMusicDel')) { try { FM.data = await api('DELETE', `/api/film/${FM.cur}/audio`); renderFilmMain(); } catch (err) { toast(err.message, 'error'); } return; }
    const ratio = t.closest('#fmERatio [data-r]'); if (ratio) { fmSave({ ratio: ratio.dataset.r }); return; }
    for (const [btn, inp, key] of [['#fmImgApply', '#fmImgThreads', 'img_threads'], ['#fmVidApply', '#fmVidThreads', 'vid_threads']]) {
      if (t.closest(btn)) {
        try { await applyPipeThreads(key, $(inp), () => loadFilmDetail()); } catch (err) { toast(err.message, 'error', 5000); }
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
    if (t.id === 'fmLang') { accentToggle('#fmLang', '#fmAccent'); fmDubCreateRefresh(); return; }
    if (t.id === 'fmNarr') { fmDubCreateRefresh(); return; }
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
const SR_STATUS = { new: uiText('Mới tạo'), planning: uiText('Đang lập dàn ý'), scripting: uiText('Đang lập dàn ý'), planned: uiText('Đã có dàn ý'), refs: uiText('Ảnh nhân vật'), music: uiText('Đang tạo nhạc'),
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
  if (p.id === SR.cur && !SR.creating) srReloadSoon(['planning', 'scripting', 'refs', 'music', 'episodes'].includes(p.status) ? 1500 : 300);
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
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="fmStyle">${fmStyleOptions(dr.style || 'co_trang')}</select></label>
      <label class="field"><span>Yêu cầu thêm về hình <em>(tuỳ chọn)</em></span><input class="input" id="fmStyleText" value="${esc(dr.style_text || '')}"></label>
    </div>
    <div class="fm-grid wide">
      <label class="field"><span>Tỷ lệ khung hình</span>${seg('fmRatio', [['16:9', '16:9 YouTube'], ['9:16', '9:16 Shorts'], ['1:1', '1:1']], dr.ratio || '16:9')}</label>
      <label class="field"><span>Nhạc nền</span>${seg('fmMusic', FM_MUSIC, ['auto', 'upload', 'none'].includes(dr.music_mode) ? dr.music_mode : 'none')}</label>
      <div class="field fm-dub-field"><span>Giọng nhân vật / dẫn chuyện</span>
        <div id="fmDubKey"></div>
        <div id="fmAccentWrap" class="sv-row" style="margin-top:6px">
          <label class="field inline"><span>Giọng vùng <em>(cả bộ)</em></span><select class="input xs select" id="fmAccent">${svOpts(FM.accents || [], dr.accent || 'north')}</select></label>
        </div>
      </div>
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
  if (st.dub && S.vt && !S.vt.pending && !(S.vt.has_key || S.vt.ready)) { toast(uiText('Chưa có tài khoản Muse nào được bật — vào Cài đặt › Tài khoản để thêm & đăng nhập trước'), 'error', 6000); return; }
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
  const step = ([act, label, icon, done, title, enabled], n) => renderPipeStep({ act, label, icon, done, active: activeAct === act, title, enabled }, n, { dataAttr: 'srrun', live });
  return uiTemplate`
    <div class="sv-head-top">
      <div class="sv-title"><b>${esc(d.title || d.name)}</b><small>Phim bộ · ${d.episodes} tập × ~${st.minutes} phút · ${(d.characters || []).length} nhân vật${d.question ? ` · ${esc(d.question)}` : ''}</small></div>
      <span class="sv-st st-${esc(d.status)}">${esc(SR_STATUS[d.status] || d.status)}</span>
    </div>
    <div class="bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>
    <div class="pipe-stepper">
      <button class="btn primary-alt sm" data-srrun="${planned ? 'continue' : 'all'}" ${live ? 'disabled' : ''} title="Tự chạy hết các bước còn thiếu: dàn ý → ảnh nhân vật → nhạc → từng tập">${ic('play')}${planned && d.started ? uiText('Chạy tiếp tự động') : uiText('Làm cả bộ tự động')}</button>
      <span class="sv-sep"></span>
      ${steps.map((x, i) => step(x, i + 1)).join('')}
    </div>
    ${renderPipeFoot({
      msg: uiMessage(d.message) || '',
      data: null,
      extraCls: 'sv-pipe-foot',
      actionsHtml: uiTemplate`
        ${d.busy || d.auto_retry ? uiTemplate`<button class="btn danger sm" id="srStop">${ic('square')}Dừng</button>` : ''}
        ${d.out_exists ? uiTemplate`<button class="btn ghost sm" data-projdir="${d.project_id}" title="Thư mục phim bộ (ảnh nhân vật dùng chung + từng tập): ${esc(d.out_dir)}">${ic('folder')}Thư mục dự án</button>` : ''}
        <button class="btn ghost sm btn-danger-subtle" id="srDel" title="Xoá phim bộ và các tập (giữ nguyên ảnh/clip/video đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>`,
    })}`;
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
    FM.cur = r.film_id; resetPipeState(FM, { creating: false, limit: 40 }); store.set('filmCur', FM.cur);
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
    try { await api('DELETE', `/api/series/${SR.cur}`); SR.cur = null; SR.data = null; resetPipeState(SR); store.set('seriesCur', null); loadSeries(); } catch (err) { toast(err.message, 'error'); }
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

