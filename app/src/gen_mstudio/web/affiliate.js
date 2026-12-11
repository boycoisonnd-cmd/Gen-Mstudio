/* ==================================================================== VIDEO AFF (affiliate.js) */
const AF = { list: [], opts: {}, cur: store.get('affCur', null), data: null, creating: false, filter: 'all', limit: 40,
  picked: new Set(), src: store.get('affSrc', 'link'), photos: [], tourPhotos: [], linkInfo: null, pasted: '', bm: '',
  model: store.get('affModel', null),       // 1.13.7: ảnh nhân vật mẫu của khách {file, url}
  bg: store.get('affBg', null),             // 1.13.9: ảnh bối cảnh của khách {file, url}
  voice: store.get('affVoice', null) };     // giọng Muse cố định chọn sẵn {id, name}
const AF_STATUS = { new: uiText('Mới tạo'), product: uiText('Tải ảnh sản phẩm'), waiting_product: uiText('Chờ dán dữ liệu SP'),
  paste: uiText('Chờ dán dữ liệu SP'), login: uiText('Chờ dán dữ liệu SP'), scripting: uiText('Đang viết kịch bản'),
  scripted: uiText('Đã có kịch bản'), planning: uiText('Đang phân tích cảnh'), planned: uiText('Đã có kịch bản'),
  music: uiText('Đang tạo nhạc'), refs: uiText('Ảnh người dẫn'), images: uiText('Ảnh cảnh'), clips: 'Clip',
  dubbing: uiText('Đang lồng tiếng Muse'), ready: uiText('Sẵn sàng dựng'),
  rendering: uiText('Đang dựng video'), done: uiText('Hoàn thành'), error: uiText('Lỗi'), stopped: uiText('Đã dừng') };
const AF_RUNNING = ['product', 'fetching', 'scripting', 'planning', 'music', 'refs', 'images', 'clips', 'dubbing', 'rendering'];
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
    afReloadSoon(AF_RUNNING.includes(p.status) ? 1500 : 300);
  }
}

function renderAffList() {
  const box = $('#afList'); if (!box) return;
  const f = AF.listFilter || 'all';
  const runningCnt = AF.list.filter((p) => p.busy || AF_RUNNING.includes(p.status)).length;
  const doneCnt = AF.list.filter((p) => p.status === 'done').length;
  const filtered = AF.list.filter((p) => {
    if (f === 'running') return p.busy || AF_RUNNING.includes(p.status);
    if (f === 'done') return p.status === 'done';
    return true;
  });
  const items = filtered.map((p) => {
    const pct = p.status === 'done' ? 100 : Math.round(p.progress || 0);
    const thumb = p.thumb_url || p.cover_url || (p.photos && p.photos[0] && p.photos[0].url) || '';
    const subMeta = `${p.seconds || 30}s · ${p.ratio || '9:16'}`;
    return `<button class="af-proj-item ${p.id === AF.cur && !AF.creating ? 'on' : ''}" data-af="${p.id}">
      <div class="af-proj-thumb">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy">` : ic('bag')}</div>
      <div class="af-proj-info">
        <b>${esc(p.product_title || p.name)}</b>
        <small>${esc(subMeta)}${p.shots ? ` · ${p.shots} cảnh` : ''}</small>
        <span class="sv-st st-${esc(p.status)}">${p.status === 'done' ? ic('check') : ''}${esc(AF_STATUS[p.status] || p.status)}${p.busy ? ' …' : ''}</span>
        ${p.busy ? `<div class="bar"><i style="width:${Math.max(3, pct)}%"></i></div>` : ''}
      </div>
    </button>`;
  }).join('') || uiTemplate`<div class="sv-list-empty">${ic('bag')}<small>Không có video trong mục này</small></div>`;
  const filtersHtml = uiTemplate`
    <div class="af-side-filters">
      <button type="button" data-aflistf="all" class="${f === 'all' ? 'on' : ''}">Tất cả (${AF.list.length})</button>
      <button type="button" data-aflistf="running" class="${f === 'running' ? 'on' : ''}">Đang chạy (${runningCnt})</button>
      <button type="button" data-aflistf="done" class="${f === 'done' ? 'on' : ''}">Xong (${doneCnt})</button>
    </div>`;
  renderPipeSidebar(box, {
    title: uiTemplate`Hàng chờ (${AF.list.length})`,
    icon: 'layers',
    classPrefix: 'af',
    headerActionHtml: uiTemplate`<button type="button" class="icon-btn sm" data-afnew title="Tạo Video Aff mới">${ic('plus')}</button>`,
    extraTopHtml: filtersHtml + queueCardHtml('aff'),
    itemsId: 'afProjItems',
    itemsHtml: items,
    preserveShell: false,
  });
}

function afSeg(id, items, cur) {
  return `<div class="seg seg-sm sv-mode" id="${id}">${items.map(([v, l, icon, title]) =>
    `<button type="button" data-v="${esc(v)}" class="${v === cur ? 'on' : ''}" ${title ? `title="${esc(uiText(title))}"` : ''}>${icon ? ic(icon) : ''}${esc(uiText(l))}</button>`).join('')}</div>`;
}

function renderAffMain() {
  const main = $('#afMain'); if (!main) return;
  if (AF.creating || !AF.data) {
    main.innerHTML = afCreateHtml(); afUpdateEstimate(); afRenderPhotos(); afRenderTourPhotos(); afRenderCreateVoice(); accentToggle('#afLang', '#afAccent');
    if (typeof vtEnsure === 'function') vtEnsure(() => afRenderCreateVoice());
    return;
  }
  const d = AF.data;
  main.innerHTML = uiTemplate`
    <div class="af-layout-split">
      <div class="af-main-col">
        <div class="card sv-head af-head-card" id="afHead"></div>
        ${afSettingsHtml(d)}
        ${afScriptQuickHtml(d)}
        <div class="card sv-shots" id="afShotsCard">
          <div class="sv-shots-head">
            <h3 class="card-title">${ic('film')}Cảnh (${(d.shot_list || []).length}) <small>mỗi cảnh 1 câu nói · tool nghe lại từng clip</small></h3>
            <div class="sv-pickbar" id="afPickBar"></div>
            ${shotViewHtml()}
            ${renderShotFilters('afFilter', [['all', uiText('Tất cả')], ['missing', uiText('Chưa có ảnh')], ['noclip', uiText('Chưa có clip')], ['check', uiText('Cần kiểm tra lời')], ['error', uiText('Lỗi')]], AF.filter)}
          </div>
          <div class="sv-shot-list af-list ${shotListCls()} ${(d.settings?.ratio || '9:16') === '9:16' ? 'vert' : ''}" id="afShots"></div>
          <div class="market-more" id="afMore" hidden><button class="btn ghost sm" id="btnAfMore">Xem thêm</button></div>
        </div>
        <div class="card af-prod" id="afProdCard">${afProductHtml(d)}</div>
      </div>
      <div class="af-preview-col">
        ${afPreviewHtml(d)}
        <div class="card af-cap">${afCaptionHtml(d)}</div>
      </div>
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
      <label class="field"><span>Giới tính người dẫn</span><select class="input select" id="afGender">${svOpts(o.genders || [], dr.host_gender || 'female')}</select></label>
      <label class="field"><span>Độ tuổi</span><select class="input select" id="afAge">${svOpts(o.ages || [], dr.host_age || 'young')}</select></label>
      <label class="field"><span>Ngôn ngữ</span><select class="input select" id="afLang">${svOpts(o.langs || [], dr.lang || 'vi')}</select></label>
      <label class="field"><span>Phong cách hình ảnh</span><select class="input select" id="afStyleImg">${(o.styles || []).map((s) => `<option value="${esc(s.id)}" ${s.id === (dr.style || 'nguoi_that') ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')}${typeof stLearnedOptions === 'function' ? stLearnedOptions(dr.style) : ''}</select></label>
      <label class="field"><span>Tỷ lệ</span>${afSeg('afRatio', [['9:16', uiText('9:16 dọc')], ['16:9', uiText('16:9 ngang')], ['1:1', '1:1']], dr.ratio || '9:16')}</label>
    </div>
    ${typeof fmScriptHtml === 'function' ? fmScriptHtml(dr, 'af') : ''}
    <div class="fm-grid wide" id="afDubCreateRow">
      <div class="field fm-dub-field"><span>Giọng người dẫn / giọng đọc</span>
        <div id="afVoiceBox"></div>
        <div id="afAccentWrap" class="sv-row" style="margin-top:6px">
          <label class="field inline"><span>Giọng vùng</span><select class="input xs select" id="afAccent">${svOpts(o.accents || [], dr.accent || 'north')}</select></label>
        </div>
      </div>
      <label class="field"><span>Nhạc nền</span>${afSeg('afMusic', AF_MUSIC, dr.music_mode || 'auto')}</label>
    </div>
    <div class="fm-grid wide">
      <label class="field"><span>Câu kêu gọi ở khung kết</span><input class="input" id="afCta" value="${esc(dr.cta || '')}" placeholder="Link sản phẩm ở giỏ hàng"></label>
      <label class="field"><span>Link affiliate của bạn <em>(ghi vào file caption; trống = link sản phẩm)</em></span><input class="input" id="afAffLink" placeholder="https://s.shopee.vn/…"></label>
    </div>
    <label class="field" title="3 giây đầu quyết định người xem ở lại: lời mở đầu ≤ 10 chữ nói ngay giây đầu, hình bắt mắt nhất, chữ hook rất to"><span>Kiểu mở đầu (hook)</span>
      <select class="input select" id="afHookStyle">${svOpts(o.hook_styles || [], dr.hook_style || 'auto')}</select></label>
    <label class="field"><span>Ghi chú cho kịch bản <em>(tuỳ chọn: khách hàng mục tiêu, ưu đãi đang chạy, điều muốn nhấn mạnh…)</em></span>
      <textarea class="input" id="afNotes" rows="3" maxlength="4000" placeholder="vd: nhắm sinh viên, nhấn mạnh nhỏ gọn bỏ túi; đang có freeship — hoặc dán cả kịch bản mẫu (tối đa 4.000 ký tự)">${esc(dr.notes || '')}</textarea></label>
    <div class="sv-row">
      <label class="chk" title="Cảnh bị Muse từ chối: tool nhờ Muse viết lại prompt cho hợp chính sách rồi tự tạo lại"><input type="checkbox" id="afAutoFix" ${dr.auto_fix !== false ? 'checked' : ''}><span>Tự sửa cảnh bị từ chối &amp; tạo lại</span></label>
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

function afRenderCreateVoice() {
  const box = $('#afVoiceBox');
  const accWrap = $('#afAccentWrap');
  const host = $('#afHost') ? afSegVal('afHost', 'presenter') : ((store.get('affDraft', {}) || {}).host || 'presenter');
  const v = AF.voice;
  const hasVoice = !!(v && v.id);
  const lang = $('#afLang')?.value || 'vi';
  const row = $('#afDubCreateRow');
  if (row) {
    const field = row.querySelector('.fm-dub-field');
    if (field) field.style.opacity = host === 'silent' ? 0.45 : 1;
  }
  if (accWrap) accWrap.hidden = hasVoice || host === 'silent' || lang !== 'vi';
  if (!box) return;
  box.hidden = host === 'silent';
  if (box.hidden) return;
  const keyHtml = hasVoice && typeof vtKeyHtml === 'function' ? vtKeyHtml() : '';
  box.innerHTML = uiTemplate`
    <div class="sv-row" style="gap:6px;flex-wrap:wrap">
      <button type="button" class="btn ghost xs" id="btnAfVoicePick">${ic('mic')}${esc(hasVoice ? v.name : uiText('Giọng gốc Muse (bấm để chọn giọng cố định)'))}</button>
      ${hasVoice ? uiTemplate`<button type="button" class="vt-play" data-vtsample="${esc(v.id)}" title="Nghe thử giọng Muse này (miễn phí)">${ic('play')}</button>
        <button type="button" class="btn ghost xs" data-afvoice-clear title="Bỏ chọn để dùng lại giọng gốc Muse">${ic('x')}</button>` : ''}
    </div>
    ${keyHtml}`;
}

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
  afRenderCreateVoice();
}

function afCreateSettings() {
  const dubOn = !!(AF.voice && AF.voice.id);
  return { aff_style: $('#afStyles button.on')?.dataset.v || 'review', host: afSegVal('afHost', 'presenter'), seconds: +afSegVal('afSec', '30'),
    host_gender: $('#afGender').value, host_age: $('#afAge').value, accent: $('#afAccent')?.value || 'north', lang: $('#afLang').value,
    style: $('#afStyleImg').value, ratio: afSegVal('afRatio', '9:16'), music_mode: afSegVal('afMusic', 'auto'),
    dub: dubOn, narrator_voice: dubOn ? AF.voice.id : '', narrator_voice_name: dubOn ? (AF.voice.name || '') : '',
    auto_fix: $('#afAutoFix') ? $('#afAutoFix').checked : true,
    ...(typeof fmScriptVal === 'function' ? fmScriptVal('af') : {}),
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
    AF.cur = d.id; store.set('affCur', d.id); AF.data = d; resetPipeState(AF, { creating: false, limit: 40, photos: [], pasted: '' });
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
  const activeAct = live ? ({ product: 'product', fetching: 'product', paste: 'product', waiting_product: 'product', scripting: 'script', planning: 'script', music: 'music', refs: 'refs', images: 'images', clips: 'clips', dubbing: 'dub', rendering: 'render' }[d.status] || '') : '';
  const step = ([act, label, icon, done, title, enabled], n) => renderPipeStep({ act, label, icon, done, active: activeAct === act, title, enabled }, n, { dataAttr: 'afrun', live });
  const styleLbl = ((AF.opts.aff_styles || []).find((x) => x.id === st.aff_style) || {}).label || '';
  const p = d.product || {};
  const prodThumb = (d.photos || [])[0]?.url || '';
  const priceStr = p.price_min
    ? (p.price_max && p.price_max !== p.price_min ? `${afMoney(p.price_min)} – ${afMoney(p.price_max)}` : afMoney(p.price_min))
    : (p.price_note || p.price_text || '');
  const descShort = String(p.description || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || '';
  box.innerHTML = uiTemplate`
    <div class="af-hero-prod">
      <div class="af-hero-thumb">${prodThumb ? `<img src="${esc(prodThumb)}" alt="" data-zoom="${esc(prodThumb)}">` : ic('bag')}</div>
      <div class="af-hero-info">
        <div class="af-hero-top">
          <b>${esc(p.title || d.name)}</b>
          <span class="sv-st st-${esc(d.status)}">${esc(AF_STATUS[d.status] || d.status)}</span>
        </div>
        <small class="af-hero-desc">${esc(descShort || `${uiText(styleLbl)} · ~${st.seconds || 30}s · ${st.ratio || '9:16'}`)}</small>
        <div class="af-hero-meta">
          ${priceStr ? `<strong class="af-hero-price">${esc(priceStr)}</strong>` : ''}
          <span class="muted">${esc(uiText(styleLbl))} · ~${st.seconds || 30}s · ${st.ratio || '9:16'}${has ? uiTemplate` · ${d.shots} cảnh` : ''}</span>
          ${d.checks ? uiTemplate`<span class="af-warn">${d.checks} cảnh cần kiểm tra lời</span>` : ''}
        </div>
      </div>
      <button type="button" class="btn ghost xs" data-afscrollprod title="Xem & sửa thông tin sản phẩm">${ic('pencil')}Sản phẩm</button>
    </div>
    ${live || pct > 0 ? `<div class="bar af-head-bar"><i style="width:${Math.max(live ? 3 : 0, pct)}%"></i></div>` : ''}
    <div class="pipe-stepper af-pipe-stepper">
      ${steps.map((x, i) => step(x, i + 1)).join('')}
    </div>
    <button class="btn primary-alt af-cta-full" data-afrun="${has ? 'continue' : 'all'}" ${live ? 'disabled' : ''} title="Tự chạy hết các bước còn thiếu">${ic('sparkles')}${has ? uiText('Chạy tiếp tự động') : uiText('Làm video tự động')}</button>
    ${renderPipeFoot({
      msg: uiMessage(d.message) || '',
      msgCls: ['paste', 'waiting_product'].includes(d.status) ? 'af-login-msg' : '',
      data: d,
      extraCls: 'af-head-foot',
      actionsHtml: uiTemplate`
        ${live || d.auto_retry ? uiTemplate`<button class="btn danger xs" id="afStop">${ic('square')}Dừng</button>` : ''}
        ${d.out_exists ? uiTemplate`<button class="btn ghost xs" data-projdir="${d.project_id}" title="Thư mục riêng của dự án: ${esc(d.out_dir)}">${ic('folder')}Thư mục</button>` : ''}
        ${d.video_url ? uiTemplate`<button class="btn xs" id="afPlay">${ic('play')}Xem video</button><button class="btn ghost xs" id="afReveal" title="Mở thư mục chứa video">${ic('folder-open')}</button>` : ''}
        ${has ? uiTemplate`<a class="btn ghost xs" href="/api/aff/${d.id}/caption.txt" download title="Tải caption + hashtag để đăng">${ic('download')}Caption</a>` : ''}
        <button class="btn ghost xs btn-danger-subtle" id="afDel" title="Xoá dự án (giữ nguyên ảnh/clip/video đã tạo)" ${live ? 'disabled' : ''}>${ic('trash')}</button>`,
    })}`;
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
  const capText = d.caption || '';
  const tags = (d.hashtags || []).map((t) => `<span class="chip xs">${esc(t)}</span>`).join('')
    + (d.settings?.ad_label ? '<span class="chip xs">#quangcao</span>' : '');
  if (!capText && !d.angle) {
    return uiTemplate`<div class="af-cap-head"><b>${ic('copy')}Caption</b><small class="muted">đăng TikTok / Shopee</small></div>
      <p class="hint" style="margin:0">Muse tự viết caption + hashtag ngay sau bước Kịch bản.</p>`;
  }
  return uiTemplate`<div class="af-cap-head">
      <b>${ic('copy')}Caption <small class="muted">(TikTok / Shopee)</small></b>
      <button class="btn primary-alt xs" id="afCopyCap">${ic('copy')}Copy</button>
    </div>
    <div class="af-cap-box">
      <p class="af-caption">${esc(capText)}</p>
      <div class="af-cap-meta"><div class="af-tags">${tags}</div><span class="mono muted">${capText.length} / 2.200</span></div>
    </div>
    <div class="af-cap-foot">
      <a class="btn ghost xs" href="/api/aff/${d.id}/caption.txt" download>${ic('download')}Tải .txt</a>
      <small class="muted">Bật nhãn AI khi đăng có người dẫn AI</small>
    </div>`;
}

/* ---------------- nhạc nền */
function afMusicHtml(d) {
  const st = d.settings || {};
  const mm = st.music_mode || 'auto';
  return renderPipeMusic(d, {
    modeHtml: afSeg('afMusicMode', AF_MUSIC, mm),
    noneHint: uiText('Video chỉ có tiếng nói trong clip.'),
    autoHint: uiText('Muse sẽ sáng tác nhạc ở bước Nhạc nền.'),
    uploadHint: uiText('Chưa có file — tải nhạc của bạn lên.'),
    allowDownload: false,
    delId: 'afMusicDel',
    runAttr: 'afrun',
    canAutoGen: d.shots > 0,
    autoGenTitle: d.shots > 0 ? '' : uiText('Viết kịch bản trước — nhạc nền theo kịch bản'),
    fileId: 'afMusicFile',
    volId: 'afMusicVol',
    duckId: 'afDuck',
    duckLabel: uiText('Tự nhỏ nhạc khi có lời nói'),
  });
}

/* ---------------- kịch bản xem nhanh */
function afScriptQuickHtml(d) {
  const shots = d.shot_list || [];
  const rows = shots.slice(0, 6).map((s) => {
    const line = (s.lines || []).map((l) => l.text).filter(Boolean).join(' ') || s.text || s.scene || '';
    const t0 = Math.round(+s.start || 0);
    const t1 = Math.round(+s.end || (t0 + (+s.sec || 5)));
    return `<div class="af-script-line"><span class="mono">[${t0}–${t1}s]</span><p>${esc(line || uiText('(cảnh chuyển hình)'))}</p></div>`;
  }).join('');
  return uiTemplate`<div class="card af-script-card">
    <div class="af-script-head">
      <b>${ic('captions')}Kịch bản <small class="muted">${shots.length ? uiTemplate`(${shots.length} cảnh · tự động)` : uiText('(tự động)')}</small></b>
      <button type="button" class="btn ghost xs" data-afscrollshots>${ic('pencil')}Chỉnh sửa</button>
    </div>
    ${shots.length
      ? `<div class="af-script-lines">${rows}${shots.length > 6 ? `<small class="muted">… và ${shots.length - 6} cảnh tiếp theo bên dưới</small>` : ''}</div>`
      : `<p class="hint" style="margin:0">Bấm <b>Làm video tự động</b> (hoặc bước <b>Kịch bản</b>) để Muse tự lên kịch bản bán hàng theo sản phẩm.</p>`}
  </div>`;
}

/* ---------------- xem trước bố cục 9:16 */
function afPreviewHtml(d) {
  const st = d.settings || {};
  const p = d.product || {};
  const noText = !!st.no_text;
  const host = (d.characters || []).find((c) => c.id === 'host');
  const firstShot = (d.shot_list || []).find((s) => s.image_url);
  const prodPhoto = (d.photos || [])[0]?.url || '';
  const bgUrl = firstShot?.image_url || host?.ref_url || prodPhoto || '';
  const hook = !noText && st.screen_text !== false ? (st.hook_text || d.hook_text || '') : '';
  const firstLine = (d.shot_list || []).find((s) => (s.lines || [])[0]?.text)?.lines?.[0]?.text || '';
  const subText = !noText && st.subtitles ? (firstLine || uiText('Phụ đề lời thoại sẽ hiển thị ở đây…')) : '';
  const priceText = !noText && st.show_price ? (p.price_min ? afMoney(p.price_min) : (p.price_note || p.price_text || '')) : '';
  const ctaText = !noText && st.end_card ? (st.cta || p.title || uiText('Link sản phẩm ở giỏ hàng')) : '';
  const ratio = st.ratio || '9:16';
  return uiTemplate`<div class="card af-phone-card">
    <div class="af-phone-head">
      <span class="af-phone-dot"></span>
      <b>Xem trước (${esc(ratio)})</b>
      <small class="muted">· ${d.video_url ? uiText('Video hoàn chỉnh') : uiText('Live preview')}</small>
    </div>
    <div class="af-phone-frame${ratio === '16:9' ? ' wide' : ratio === '1:1' ? ' square' : ''}">
      ${d.video_url
        ? `<video class="af-phone-video" src="${esc(d.video_url)}" controls playsinline preload="metadata"></video>`
        : `${bgUrl ? `<img class="af-phone-bg" src="${esc(bgUrl)}" alt="">` : `<div class="af-phone-empty">${ic('bag')}<span>${esc(p.title || d.name || uiText('Chưa có ảnh xem trước'))}</span></div>`}
          <div class="af-phone-top">
            <div class="af-phone-badges">
              ${!noText && st.ai_label ? `<span class="af-phone-badge">${ic('sparkles')}${uiText('Có sử dụng AI')}</span>` : ''}
              ${!noText && st.ad_label ? `<span class="af-phone-badge">${uiText('Quảng cáo')}</span>` : ''}
            </div>
            ${priceText ? `<span class="af-phone-price">${esc(priceText)}</span>` : ''}
          </div>
          ${hook ? `<div class="af-phone-hook">${esc(hook)}</div>` : ''}
          <div class="af-phone-bottom">
            ${subText ? `<div class="af-phone-sub">${esc(subText)}</div>` : ''}
            ${priceText || ctaText ? `<div class="af-phone-shop-bar">
              <div class="af-phone-shop-ico">${prodPhoto ? `<img src="${esc(prodPhoto)}" alt="">` : ic('bag')}</div>
              <div class="af-phone-shop-txt">
                <b>${esc(p.title || ctaText)}</b>
                ${priceText ? `<span>${esc(priceText)}</span>` : `<small>${esc(ctaText)}</small>`}
              </div>
              ${ic('chevron-right')}
            </div>` : ''}
          </div>`}
    </div>
  </div>`;
}

/* ---------------- cài đặt */
function afSettingsHtml(d) {
  const st = d.settings || {};
  const o = AF.opts || {};
  const locked = (d.shot_list || []).length > 0;
  const lock = locked ? uiText('disabled title="Đã có kịch bản — tạo video mới nếu muốn đổi"') : '';
  const host = (d.characters || []).find((c) => c.id === 'host');
  const hostAvatar = host?.ref_url || d.host_ref_url || '';
  const genderLbl = ((o.genders || []).find((g) => g.id === st.host_gender) || {}).label || (st.host_gender === 'male' ? 'Nam' : 'Nữ');
  const ageLbl = ((o.ages || []).find((a) => a.id === st.host_age) || {}).label || (st.host_age || '20–25t');
  const accentLbl = ((o.accents || []).find((a) => a.id === (st.accent || 'north')) || {}).label || 'Miền Bắc';
  const hostTitle = host?.name || (st.host === 'silent' ? uiText('Không lời') : st.host === 'voiceover' ? uiText('Giọng đọc nền') : uiText('Người dẫn AI'));
  const tabScript = uiTemplate`
    <div class="af-tab1-grid">
      <div class="af-tab1-left">
        <label class="field"><span>Phong cách nội dung</span><select class="input sm select" id="afEAffStyle" ${lock}>${(o.aff_styles || []).filter((s) => (s.id === 'tour') === (st.aff_style === 'tour')).map((s) => `<option value="${esc(s.id)}" ${s.id === st.aff_style ? 'selected' : ''}>${esc(uiText(s.label))}</option>`).join('')}</select></label>
        <div class="af-tab1-row2">
          <label class="field"><span>Thời lượng</span><select class="input xs select" id="afESeconds" ${lock}>${(o.lengths || [15, 30, 45, 60]).map((s) => `<option value="${s}" ${+st.seconds === s ? 'selected' : ''}>${s}s</option>`).join('')}</select></label>
          <label class="field" title="3 giây đầu quyết định người xem ở lại"><span>Hook (mở đầu)</span><select class="input xs select" id="afEHook" ${lock}>${svOpts(o.hook_styles || [], st.hook_style || 'auto')}</select></label>
        </div>
        <div class="af-toggle-chips">
          <label class="chk"><input type="checkbox" id="afEAi" ${st.ai_label ? 'checked' : ''}><span>Có sử dụng AI</span></label>
          <label class="chk"><input type="checkbox" id="afEAd" ${st.ad_label ? 'checked' : ''}><span>Quảng cáo</span></label>
          <label class="chk"><input type="checkbox" id="afEPrice" ${st.show_price ? 'checked' : ''}><span>Hiện giá</span></label>
          <label class="chk" title="Phụ đề = câu nói chạy ở dưới video"><input type="checkbox" id="afESubs" ${st.subtitles ? 'checked' : ''}><span>Phụ đề</span></label>
        </div>
      </div>
      <div class="af-host-mini">
        <div class="af-host-mini-head">
          <div class="af-host-mini-av">${hostAvatar ? `<img src="${esc(hostAvatar)}" alt="" data-zoom="${esc(hostAvatar)}">` : ic('user')}</div>
          <div class="af-host-mini-id">
            <b>${esc(hostTitle)}</b>
            <small>${esc(genderLbl)} · ${esc(ageLbl)}</small>
          </div>
        </div>
        <ul class="af-host-bullets">
          <li>${ic('check')}<span>Giọng vùng: ${esc(accentLbl)}</span></li>
          <li>${ic('check')}<span>Tỷ lệ ${esc(st.ratio || '9:16')} · giữ mặt đồng bộ</span></li>
          <li>${ic('check')}<span>${hostAvatar ? uiText('Đã có ảnh người dẫn cố định') : uiText('Tự tạo hoặc tải ảnh của bạn')}</span></li>
        </ul>
      </div>
    </div>
    <details class="af-more-cfg">
      <summary>${ic('sliders')}<span>Tuỳ chọn chi tiết người dẫn, giọng đọc &amp; hình ảnh</span><small>${esc(genderLbl)} · ${esc(ageLbl)} · ${esc(st.ratio || '9:16')}</small></summary>
      <div class="af-more-cfg-body cfg-grid-2">
        <div class="sv-idea">
          <div class="sv-row">
            <label class="field inline"><span>Nhân vật</span><select class="input xs select" id="afEHost" ${lock}>${svOpts(o.hosts || [], st.host)}</select></label>
            <label class="field inline"><span>Giới tính</span><select class="input xs select" id="afEGender" ${lock}>${svOpts(o.genders || [], st.host_gender)}</select></label>
            <label class="field inline"><span>Tuổi</span><select class="input xs select" id="afEAge" ${lock}>${svOpts(o.ages || [], st.host_age)}</select></label>
          </div>
          <div class="sv-row">
            <label class="field inline" title="Đổi sau khi đã có clip thì chỉ áp dụng clip tạo sau"><span>Giọng vùng</span><select class="input xs select" id="afEAccent">${svOpts(o.accents || [], st.accent || 'north')}</select></label>
            <label class="field inline"><span>Ngôn ngữ</span><select class="input xs select" id="afELang" ${lock}>${svOpts(o.langs || [], st.lang)}</select></label>
          </div>
          ${typeof fmScriptHtml === 'function' ? fmScriptHtml(st, 'afE', locked) : ''}
          <label class="field"><span>Ghi chú cho kịch bản <em>(tối đa 4.000 ký tự)</em></span><textarea class="input sm" id="afENotes" rows="2" maxlength="4000" ${lock}>${esc(st.notes || '')}</textarea></label>
          <label class="field"><span>Câu kêu gọi ở khung kết</span><input class="input sm" id="afECta" value="${esc(st.cta || '')}" placeholder="Link sản phẩm ở giỏ hàng"></label>
          <label class="field"><span>Link affiliate (ghi vào caption)</span><input class="input sm" id="afEAffLink" value="${esc(st.aff_link || '')}" placeholder="https://s.shopee.vn/…"></label>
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
          ${st.host === 'presenter' || AF_MODEL_STYLES.includes(st.aff_style) ? uiTemplate`<label class="chk" title="So mặt người dẫn trong từng ảnh cảnh và clip với ảnh người dẫn."><input type="checkbox" id="afEFace" ${st.face_check !== false ? 'checked' : ''}><span>Tự kiểm mặt người dẫn (lệch thì vẽ lại)</span></label>` : ''}
        </div>
      </div>
    </details>`;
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
      ${renderPipeSpeed(d, {
        prefix: 'af',
        showVideo: true,
        showThreadInputs: false,
        renderSelectId: 'afERender',
        perDetailMode: 'none',
        vidSubText: uiText('đổi luồng ở Cài đặt hoặc tab Tài khoản'),
      })}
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
        ${s.dub_url ? uiTemplate`<button type="button" class="chip xs ok" data-dubplay="${esc(s.dub_url)}" title="Nghe câu lồng tiếng Muse">${ic('mic')}lồng tiếng</button>` : ''}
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
  if (AF.data.settings?.dub && typeof vtEnsure === 'function') vtEnsure(() => { const b = $('#afDub'); if (b && AF.data) b.innerHTML = afDubHtml(AF.data); });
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
    refs: uiText('tạo ảnh người dẫn'), images: uiText('tạo ảnh cảnh'), clips: uiText('tạo clip'), render: uiText('dựng video'), fix: uiText('AI sửa + tạo lại ảnh'), dub: uiText('lồng tiếng Muse') };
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


function bindAff() {
  $('#afNewBtn').onclick = () => { AF.creating = true; renderAffList(); renderAffMain(); };
  $('#afGrabTop').onclick = afGrabHelp;
  $('#afList').onclick = (e) => {
    const lf = e.target.closest('[data-aflistf]');
    if (lf) { AF.listFilter = lf.dataset.aflistf; renderAffList(); return; }
    if (e.target.closest('[data-afnew]')) { AF.creating = true; renderAffList(); renderAffMain(); return; }
    if (e.target.closest('[data-queue]')) { openQueue('aff'); return; }
    const b = e.target.closest('[data-af]'); if (!b) return;
    AF.cur = +b.dataset.af; store.set('affCur', AF.cur); resetPipeState(AF, { creating: false, limit: 40 });
    renderAffList(); loadAffDetail();
  };
  const main = $('#afMain');
  main.addEventListener('click', (e) => {
    if (e.target.closest('[data-afscrollprod]')) { $('#afProdCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    if (e.target.closest('[data-afscrollshots]')) { $('#afShotsCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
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
    if (segb) { $$('button', segb.parentElement).forEach((x) => x.classList.toggle('on', x === segb)); afUpdateEstimate(); afRenderModel(); afRenderCreateVoice(); return; }
    if (t.closest('#btnAfVoicePick')) {
      openMuseVoicePicker({
        title: uiText('Chọn giọng Muse cố định cho Video Aff'),
        currentId: AF.voice?.id || '',
        defaultLang: $('#afLang')?.value || 'vi',
        defaultGender: $('#afGender')?.value || '',
        allowClear: true,
        clearLabel: uiText('Dùng giọng gốc Muse (mặc định)'),
        onClear: () => { AF.voice = null; store.set('affVoice', null); afRenderCreateVoice(); },
        onPick: (v) => { AF.voice = { id: v.id, name: v.name }; store.set('affVoice', AF.voice); afRenderCreateVoice(); toast(uiTemplate`Đã chọn giọng Muse “${v.name}”`, 'success', 2500); },
      });
      return;
    }
    if (t.closest('[data-afvoice-clear]')) { AF.voice = null; store.set('affVoice', null); afRenderCreateVoice(); return; }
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
    const dplay = t.closest('[data-dubplay]'); if (dplay) { fmAudio(dplay.dataset.dubplay); return; }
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
      try { await api('DELETE', `/api/aff/${AF.cur}`); AF.cur = null; AF.data = null; resetPipeState(AF, { limit: 40 }); store.set('affCur', null); loadAff(); } catch (err) { toast(err.message, 'error'); }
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
    if (t.id === 'afLang') { accentToggle('#afLang', '#afAccent'); afRenderCreateVoice(); return; }
    if (t.id === 'afScriptBy' && typeof fmScriptHtml === 'function') {
      const by = t.value; const row = t.closest('.fm-script-by');
      const draw = () => {
        const eng = by !== 'muse' ? fmScriptEngineMeta(by) : null;
        const isApi = !!(eng && (eng.kind === 'api' || eng.kind === 'openai_compat'));
        if (row) row.outerHTML = fmScriptHtml({ script_engine: by, script_model: '', plan_threads: isApi ? 6 : 3 }, 'af');
      };
      draw();
      return;
    }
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
      afEPose: ['pose', 'value'], afEScriptThreads: ['plan_threads', 'num'], afEScriptModel: ['script_model', 'value'],
      afEHookText: ['hook_text', 'value'], afEFace: ['face_check', 'checked'], afEDub: ['dub', 'checked'] };
    try {
      if (t.id === 'afEScriptBy' && typeof fmScriptEngineMeta === 'function') {
        const by = t.value;
        const eng = by !== 'muse' ? fmScriptEngineMeta(by) : null;
        const isApi = !!(eng && (eng.kind === 'api' || eng.kind === 'openai_compat'));
        const threads = +($('#afEScriptThreads')?.value || (isApi ? 6 : 3));
        return afSave({ script_engine: by, script_model: '', plan_threads: threads });
      }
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
