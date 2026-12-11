# Kiến trúc Frontend & Hướng dẫn Phát triển Gen-Mstudio

Tài liệu này mô tả kiến trúc giao diện web của **Gen-Mstudio** sau khi tách file nguyên khối `app.js` (~8.100 dòng) thành các module theo chức năng, cung cấp từ điển API của module dùng chung `pipeline-ui.js`, hướng dẫn thêm tính năng tạo video mới và các quy tắc đóng gói/kiểm thử bắt buộc.

---

## 1. Tổng quan Kiến trúc Full-stack

Gen-Mstudio vận hành theo mô hình **ứng dụng web cục bộ** (Starlette/Uvicorn chạy trên `127.0.0.1`), không dùng bước build/bundler (Webpack/Vite) ở frontend để giữ quy trình đóng gói Python wheel & PyInstaller đơn giản, minh bạch và kiểm chứng được từng byte.

### 1.1. Backend dùng chung (`app/src/gen_mstudio/`)
Các tính năng tạo video (Studio, SRT Video, Làm phim, Phim bộ, Video Aff, Lồng tiếng, Phong cách) không tự cài đặt lại hạ tầng mà dùng chung các dịch vụ lõi:

- **`server.py`**: Khởi tạo Starlette app (`create_app`), điều phối route qua `Dispatcher` (đọc hợp đồng từ `resources/api-contracts.json`), áp dụng `LocalSessionMiddleware` (chỉ cho phép `localhost`/`127.0.0.1`, kiểm tra cookie `muse_session` và header `X-Muse-Request: 1` với các request ghi).
  - Route `/` đọc `web/index.html`, thay thế các placeholder `__APP_VERSION__`, `__ASSET_V__`, `__UI_LANGUAGE__` và trả về với `Cache-Control: no-store`.
  - Mount thư mục tĩnh tại `/static` trỏ thẳng vào `config.WEB_DIR` (`app/src/gen_mstudio/web`).
  - Cung cấp luồng **SSE** tại `/api/events` (`EventBus.stream()`) để đẩy cập nhật thời gian thực xuống UI.
- **`providers.py` (`ProviderHub`)**: Quản lý Playwright browser contexts, phân tích & xác thực cookie, giới hạn hạn mức và chạy tác vụ tạo ảnh/video trên tài khoản Muse.
- **`muse_voices.py` (`MuseVoiceService`, `filter_voices`, `format_voice_direction`)**: Quản lý kho hơn 1.000 giọng đọc Muse và client HTTP streaming TTS trực tiếp, dùng chung cho mọi tab.
- **`studios.py` (`StudioService`)**: Điều phối các pipeline tạo video bền vững, có thể dừng/chạy tiếp, ánh xạ các bảng SQLite: `srt_projects`, `film_projects`, `aff_projects`, `film_series`, `dub_projects`, `style_library`; đồng thời tích hợp `finishing.py`, `quality.py`, `speechcheck.py`, `voicematch.py`.

### 1.2. Frontend Multi-script phẳng (`app/src/gen_mstudio/web/`)
- Tất cả file JS/CSS/ảnh đều đặt **phẳng (flat)** ở tầng 1 của thư mục `app/src/gen_mstudio/web/` (không tạo thư mục con).
- Các file JS được nạp tuần tự qua thẻ `<script src="/static/<file>.js?v=__ASSET_V__">` ở cuối `index.html`, chia sẻ chung global scope có kỷ luật theo tiền tố state:
  - `S`: state lõi (`app.js`)
  - `Q`, `UI_CFG_STATE`: state hàng chờ batch và tab cấu hình (`pipeline-ui.js`)
  - `SV`: SRT Video (`srt.js`)
  - `FM`, `SR`: Làm phim lẻ & Phim bộ (`film.js`)
  - `AF`: Video Aff (`affiliate.js`)
  - Module độc lập: `dub.js`, `styles.js`

---

## 2. Bản đồ File JS trong `web/` và Thứ tự Nạp

### 2.1. Thứ tự nạp trong `app/src/gen_mstudio/web/index.html`
Thứ tự thẻ `<script>` ở cuối `index.html` là **bắt buộc** vì các module sau phụ thuộc trực tiếp vào hàm/biến của module trước:

| Thứ tự | File | Quy mô | Vai trò & Trách nhiệm chính |
| :---: | :--- | :---: | :--- |
| 1 | `i18n.js` | ~114 dòng | Lõi đa ngôn ngữ (`uiText`, `uiTemplate`, `uiMessage`, áp dụng bản dịch DOM). Phải nạp đầu tiên. |
| 2 | `i18n-en-1.js` | ~581 dòng | Từ điển tiếng Anh phần 1. |
| 3 | `i18n-en-2.js` | ~579 dòng | Từ điển tiếng Anh phần 2. |
| 4 | `i18n-en-3.js` | ~582 dòng | Từ điển tiếng Anh phần 3. |
| 5 | `i18n-en-extra.js` | ~639 dòng | Từ điển tiếng Anh bổ sung. |
| 6 | `i18n-en-errors.js` | ~227 dòng | Từ điển tiếng Anh cho thông báo lỗi. |
| 7 | `app.js` | ~935 dòng | **Core**: helper DOM (`$`, `$$`, `esc`, `ic`, `pad`, `fmtTime`), `api()`, `toast()`, `openModal()`, `store`, state lõi `S`, điều hướng `showPage()`, Codex AI, Logs, Engine, luồng SSE `connectEvents()`, `refreshAll()`, `bind()` (gọi `bindStudio`, `bindLibrary`, `bindAccountsSettings`, `bindSrt`, `bindFilm`, `bindAff` có `typeof` guard), `init()`. |
| 8 | `pipeline-ui.js` | ~788 dòng | **Shared Pipeline UI**: toàn bộ component UI & helper dùng chung 100% cho mọi tab tạo video (sidebar dự án, thanh bước `renderPipeStep`, bộ lọc cảnh `renderShotFilters`, bảng tốc độ & luồng `renderPipeSpeed`/`applyPipeThreads`, khối nhạc nền `renderPipeMusic`, footer thống kê `renderPipeFoot`, config tabs thu gọn, motion preview, đồng hồ chạy, bộ chọn phong cách/thể loại `styleOptionsHtml`, kho giọng Muse `openMuseVoicePicker`/`playMuseVoiceSample`, modal xem ảnh/video, hàng chờ batch `Q`). |
| 9 | `studio.js` | ~1.211 dòng | Màn hình **Studio & Lightbox**: Composer (ảnh/video/audio), quản lý dự án Studio, bảng tác vụ, xem trước ảnh/video (`openLightbox`), Studio Voice Picker và `bindStudio()`. |
| 10 | `library.js` | ~462 dòng | Màn hình **Thư viện & Ghép video**: duyệt/lọc media, Inspector, hộp thoại Ghép video (`openMergeDialog`) và `bindLibrary()`. |
| 11 | `accounts.js` | ~1.459 dòng | Màn hình **AI Plugins / Providers, Tài khoản, Proxy & Cài đặt**: quản lý plugin/provider AI, tài khoản Muse, proxy, toàn bộ trang Cài đặt và `bindAccountsSettings()`. |
| 12 | `srt.js` | ~716 dòng | Tab **SRT Video & Phim kể chuyện** (`SV`, `loadSrt`, `bindSrt`, `onSrtProject`). |
| 13 | `film.js` | ~1.550 dòng | Tab **Làm phim lẻ & Phim bộ** (`FM`, `SR`, `loadFilm`, `loadSeries`, `bindFilm`, `onFilmProject`, `onSeriesProject`). |
| 14 | `affiliate.js` | ~1.206 dòng | Tab **Video Aff** (`AF`, `loadAff`, `bindAff`, `onAffProject`). |
| 15 | `dub.js` | ~1.244 dòng | Tab **Lồng tiếng** (`loadDub`, `onDubProject`). |
| 16 | `styles.js` | ~1.054 dòng | Tab **Phong cách** — học phong cách từ video mẫu, cung cấp `stLearnedOptions()` cho mọi tab (`loadStyles`, `onStyleEvent`, `onStyleDeleted`). |

### 2.2. Các tài sản tĩnh khác trong `web/`
- `shopee_grab.js` (~65 dòng): Mã bookmarklet *"Lấy SP → Gen-Mstudio"* chạy trên Chrome người dùng cho tab Video Aff (không nạp qua `<script>` trong `index.html`).
- `index.html`, `style.css`, `theme.css`, `favicon.png`, `logo-gen-mstudio.png`.

### 2.3. Ma trận thống nhất Component theo Tab (`__ASSET_V__ = "rebuild17"`)

Toàn bộ các tab tạo video và màn hình lõi đã thống nhất **100%** trên các component dùng chung trong `pipeline-ui.js`:

| Component (`pipeline-ui.js`) | `srt.js` (SRT & Story) | `film.js` (Phim lẻ & Phim bộ) | `affiliate.js` (Video Aff) | `dub.js` (Lồng tiếng) | `studio.js` (Studio) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `renderPipeSidebar` | ✓ (`sv`, giữ focus `#svSearch`) | — (danh sách riêng kèm hàng chờ) | ✓ (`af`, `extraTopHtml` bộ lọc + hàng chờ, `preserveShell: false`) | ✓ (`db`, `icon: 'folder'`, giữ focus `#dbSearch`) | — |
| `renderPipeStep` | ✓ (`data-run`) | ✓ (`data-fmrun` / `data-srrun`) | ✓ (`data-afrun`) | ✓ (`data-dbrun`) | — |
| `renderPipeFoot` | ✓ (`.sv-pipe-foot`) | ✓ (`.sv-pipe-foot`, cả Phim lẻ & Phim bộ) | ✓ (`.af-head-foot`) | — | — |
| `renderPipeSpeed` + `applyPipeThreads` | ✓ (`prefix: 'sv'`, có `showPlanThreads`) | ✓ (`prefix: 'fm'`, `#fmERender`) | ✓ (`prefix: 'af'`) | — | — |
| `renderPipeMusic` | — | ✓ (`fmMusicHtml`: `#fmMusicDel`, `#fmMusicFile`, `#fmMusicVol`, `#fmDuck`) | ✓ (`afMusicHtml`: `#afMusicDel`, `#afMusicFile`, `#afMusicVol`, `#afDuck`) | — | — |
| `renderShotFilters` | ✓ (`#svFilter`) | ✓ (`#fmFilter`) | ✓ (`#afFilter`) | — | — |
| `resetPipeState` | ✓ (`SV`) | ✓ (`FM`, `SR`) | ✓ (`AF`) | — | — |
| `cfgTabsHtml` | ✓ (`scope: 'sv'`) | ✓ (`scope: 'fm'`, `'sr'`) | ✓ (`scope: 'af'`) | — | — |
| `runStatsHtml` / `fmtRunDur` | ✓ | ✓ | ✓ | — | — |
| `styleOptionsHtml` / `svStyleOptions` | ✓ (`svStyleOptions`) | ✓ (`styleOptionsHtml(FM.styles, cur)`) | ✓ | — | — |
| `openMuseVoicePicker` / `playMuseVoiceSample` | ✓ | ✓ | ✓ | ✓ | ✓ (qua `openStudioVoicePicker`) |

---

## 3. Từ điển API `pipeline-ui.js`

File `app/src/gen_mstudio/web/pipeline-ui.js` gom toàn bộ khối giao diện dùng chung giữa **SRT Video**, **Làm phim lẻ**, **Phim bộ**, **Video Aff**, **Lồng tiếng** và **Studio**. Khi xây dựng hoặc sửa tab tạo video, **ưu tiên gọi hàm tại đây** thay vì viết lại HTML/JS.

### 3.1. Quản lý trạng thái & Bố cục Pipeline

#### `resetPipeState(state, extra = {})`
Xoá sạch trạng thái tạm khi chuyển hoặc xoá dự án (tránh rò rỉ khung Sửa cảnh hoặc danh sách cảnh đang chọn từ dự án cũ sang dự án mới).
- **Chữ ký**: `resetPipeState(state, extra = {})`
- **Tham số**:
  - `state` (`Object`): Object state của tab (ví dụ `SV`, `FM`, `SR`, `AF`).
  - `extra` (`Object`, tuỳ chọn): Các trường bổ sung cần gán lại bằng `Object.assign` (ví dụ `{ limit: 40 }`).
- **Hành vi**: Tự động đặt `editShotId = null`, gọi `state.picked.clear()` (nếu là `Set`), đặt `filter = 'all'`, `limit = 60` nếu các thuộc tính đó tồn tại, rồi `Object.assign(state, extra)`.
- **Ví dụ** (trong `srt.js` & `film.js`):
```js
SV.cur = +b.dataset.sv;
store.set('srtCur', SV.cur);
resetPipeState(SV);
renderSrtList();
loadSrtDetail();

// Trong film.js / affiliate.js (giữ limit = 40):
resetPipeState(FM, { limit: 40 });
```

#### `renderPipeSidebar(box, options)`
Render sidebar danh sách dự án ở cột trái. Hỗ trợ tuỳ biến tiền tố class (`sv` / `af` / `db`), biểu tượng, thanh tìm kiếm và khối đầu bổ sung (`extraTopHtml`). Khi `preserveShell = true` và `#${itemsId}` đã tồn tại, hàm chỉ cập nhật `innerHTML` của `#${itemsId}` để **giữ nguyên focus và vị trí con trỏ của ô tìm kiếm**.
- **Chữ ký**:
```js
renderPipeSidebar(box, {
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
} = {})
```
- **Ví dụ** (`srt.js`, `dub.js`, `affiliate.js`):
```js
// 1) SRT / Dub — giữ nguyên khung search khi gõ:
renderPipeSidebar($('#dbList'), {
  classPrefix: 'db',
  icon: 'folder',
  title: uiText('Dự án của tôi'),
  headerActionHtml: `<button class="btn ghost xs" id="dbNewBtn">${ic('plus')}Mới</button>`,
  searchId: 'dbSearch',
  searchValue: DB.search,
  itemsId: 'dbProjItems',
  itemsHtml: listHtml,
});

// 2) Affiliate — có bộ lọc + thẻ hàng chờ ở trên, render lại toàn bộ khung:
renderPipeSidebar($('#afList'), {
  classPrefix: 'af',
  title: uiText('Video của tôi'),
  extraTopHtml: filtersHtml + queueCardHtml('aff'),
  itemsId: 'afProjItems',
  itemsHtml: listHtml,
  preserveShell: false,
});
```

#### `renderPipeStep(step, n, options)`
Render một nút bước trong thanh tiến trình (`.pipe-stepper`), thống nhất class `.btn.sm.sv-step.pipe-step`, trạng thái `done fm-done` (tự đổi số thứ tự thành icon `check`), `active`, và khoá khi đang chạy (`live`) hoặc chưa đủ điều kiện (`!enabled`).
- **Chữ ký**:
```js
renderPipeStep(
  { act, label, icon, done = false, active = false, title = '', enabled = true, wrapLabel = false },
  n,
  { dataAttr, live = false } = {}
)
```
- **Ví dụ** (trong `srt.js`, `dub.js`, `film.js`, `affiliate.js`):
```js
const stepsHtml = [
  { act: 'plan', label: uiText('Phân tích'), icon: 'sparkles', done: hasPlan },
  { act: 'images', label: uiText('Tạo ảnh'), icon: 'image', done: allImg, enabled: hasPlan },
  { act: 'render', label: uiText('Dựng video'), icon: 'film', done: !!d.video_url, enabled: hasImg },
].map((s, i) => renderPipeStep(s, i + 1, { dataAttr: 'run', live })).join('');
```

#### `renderShotFilters(id, items, cur)`
Render thanh lọc danh sách cảnh (`.filters`) dùng chung cho `#svFilter`, `#fmFilter`, `#afFilter`.
- **Chữ ký**: `renderShotFilters(id, items, cur)`
  - `id` (`string`): ID của container (vd `'svFilter'`, `'fmFilter'`, `'afFilter'`).
  - `items` (`Array<[key: string, labelHtml: string]>`): Danh sách cặp `[mã lọc, nhãn hiển thị]`.
  - `cur` (`string`): Mã lọc đang chọn (`class="on"`).
- **Ví dụ**:
```js
const filterBar = renderShotFilters('svFilter', [
  ['all', uiTemplate`Tất cả (${shots.length})`],
  ['err', uiTemplate`Lỗi (${errCount})`],
  ['noimg', uiTemplate`Chưa ảnh (${noImgCount})`],
], SV.filter);
```

#### `renderPipeSpeed(d, options)` & `applyPipeThreads(key, inputEl, onDone)`
Render khối **Tốc độ & Điều chỉnh luồng** (`.sv-speed`) hiển thị số luồng đang chạy toàn hệ thống (`capLiveHtml`), số luồng ảnh/clip song song khả dụng, cảnh báo tài khoản bị giới hạn (`capOffHtml`), ô chỉnh số luồng mỗi tài khoản (`#${prefix}ImgThreads`, `#${prefix}ImgApply`, `#${prefix}VidThreads`, `#${prefix}VidApply`), chọn luồng phân tích (`#${prefix}Plan`) và luồng dựng video (`#${renderSelectId}`).
- **Chữ ký**:
```js
capOffHtml(off, what)
capLiveHtml(cap)

renderPipeSpeed(d, {
  prefix = 'sv',
  showVideo = true,
  showThreadInputs = true,
  showPlanThreads = false,
  renderSelectId = '',
  renderLabel = '',
  renderTitle = '',
  etaText = '',
  hint = '',
  perDetailMode = 'short', // 'short' | 'list'
  imgLabel = '',
  vidLabel = '',
  vidSubText = '',
} = {})

async function applyPipeThreads(key, inputEl, onDone)
```
- **Tham số `applyPipeThreads`**:
  - `key` (`'img_threads' | 'vid_threads'`): Khoá gửi lên `POST /api/srt/threads`.
  - `inputEl` (`HTMLInputElement`): Ô nhập số luồng (tự kẹp trong `[1, 1000]`).
  - `onDone` (`(cap) => void`, tuỳ chọn): Callback nhận object `capacity` mới để cập nhật UI.
- **Ví dụ**:
```js
// Render khối tốc độ trong srt.js:
const speedHtml = renderPipeSpeed(d, {
  prefix: 'sv',
  showVideo: isFilmMode,
  showPlanThreads: true,
  renderSelectId: 'svRender',
  etaText: eta,
  hint: uiText('Điều chỉnh số luồng sẽ áp dụng cho mọi tài khoản đang bật.'),
});

// Gắn sự kiện nút Áp dụng:
$('#svImgApply').onclick = () => applyPipeThreads('img_threads', $('#svImgThreads'), (cap) => {
  if (SV.data) { SV.data.capacity = cap; renderSrtDetail(); }
});
```

#### `renderPipeMusic(d, options)`
Render khối **Nhạc nền** dùng chung cho **Làm phim** (`fmMusicHtml` trong `film.js`) và **Video Aff** (`afMusicHtml` trong `affiliate.js`): thanh chọn chế độ (`modeHtml`), trình phát `<audio controls>`, badge nguồn (`srcChipHtml`), tên file, nút tải về (tuỳ chọn `allowDownload`), nút xoá (`delId`), nút Muse tạo nhạc (`data-${runAttr}="music"`), upload file (`fileId`), thanh trượt âm lượng (`volId`) và checkbox tự nhỏ nhạc khi có lời nói (`duckId`).
- **Chữ ký**:
```js
renderPipeMusic(d, {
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
} = {})
```
- **Ví dụ** (trong `film.js` / `affiliate.js`):
```js
return renderPipeMusic(d, {
  modeHtml: afSeg('afMusicMode', AF_MUSIC, mm),
  noneHint: uiText('Video chỉ có tiếng nói trong clip.'),
  autoHint: uiText('Muse sẽ sáng tác nhạc ở bước Nhạc nền.'),
  delId: 'afMusicDel',
  runAttr: 'afrun',
  canAutoGen: d.shots > 0,
  fileId: 'afMusicFile',
  volId: 'afMusicVol',
  duckId: 'afDuck',
});
```

#### `renderPipeFoot(options)`
Trả về chuỗi HTML thanh chân trang (trạng thái hiện tại + thống kê lần chạy + nhóm nút tiện ích dồn phải, chống tràn ngang).
- **Chữ ký**:
```js
renderPipeFoot({
  msg = '',
  msgCls = '',
  data = null,
  actionsHtml = '',
  extraCls = 'sv-pipe-foot',
})
```
- **Tham số**: `data` là object dự án (nếu truyền vào sẽ tự gọi `runStatsHtml(data)`). Dùng `extraCls: 'sv-pipe-foot'` (mặc định, dùng ở SRT, Phim lẻ, Phim bộ) hoặc `'af-head-foot'` (ở Video Aff).
- **Ví dụ** (trong `srt.js`, `film.js`, `affiliate.js`):
```js
const foot = renderPipeFoot({
  msg: uiMessage(d.message) || SV_STATUS[d.status] || '',
  msgCls: d.status === 'error' ? 'bad' : '',
  data: d,
  actionsHtml: `<button class="btn ghost xs" data-act="openDir">${ic('folder-open')}Mở thư mục</button>`,
});
```

---

### 3.2. Khối Tab Cài đặt thu gọn (`cfgTabsHtml`)

#### `cfgTabsHtml(scope, tabs, extraCls = '')`
Tạo card cài đặt chia tab có nút **Thu gọn / Mở cài đặt**. Trạng thái tab đang mở và trạng thái thu gọn được tự động lưu vào `store` theo khoá `cfgTab.<scope>` và `cfgCol.<scope>` (qua delegated click listener gắn sẵn trên `document`). Khi chuyển tab hoặc mở rộng, hàm tự gọi `mvRefresh(card)` để khởi động lại animation xem thử chuyển động.
- **Tham số**:
  - `scope` (`string`): Định danh duy nhất của màn hình (hiện có sẵn `sv`, `fm`, `sr`, `af` trong `UI_CFG_STATE`; scope mới sẽ tự khởi tạo động).
  - `tabs` (`Array<{ id: string, label: string, icon?: string, html: string }>`): Danh sách tab cấu hình.
  - `extraCls` (`string`, tuỳ chọn): Class CSS bổ sung cho `.cfg-tabs-card`.
- **Ví dụ**:
```js
const html = cfgTabsHtml('myfeat', [
  { id: 'basic', label: uiText('Cơ bản & Phong cách'), icon: 'settings', html: tabBasicHtml },
  { id: 'audio', label: uiText('Giọng đọc & Nhạc'), icon: 'mic', html: tabAudioHtml },
]);
```

---

### 3.3. Thống kê & Đồng hồ thời gian chạy

#### `fmtRunDur(sec)`
Định dạng số giây thành chuỗi dễ đọc (`"45 giây"`, `"3 phút 05 giây"`, `"12 phút"`, `"1 giờ 20 phút"`).

#### `runStatsHtml(d)`
Hiển thị khối `.run-stats` dựa trên `d.run_live` (khi đang chạy: đồng hồ `.run-clock[data-t0]` tự nhảy mỗi giây nhờ `setInterval` toàn cục trong `pipeline-ui.js`, kèm bước hiện tại, số luồng, số tài khoản) hoặc `d.run_stats.last` (lần chạy gần nhất: thời lượng, từng bước, số ảnh/clip/lỗi và tổng thời gian các lần chạy).

---

### 3.4. Hiệu ứng chuyển động ảnh tĩnh (Motion Preview)

Khớp với `MOTION_PRESETS` ở backend. Hằng số dùng chung: `MOTION_OPTS`, `MOTION_STRENGTH_OPTS`, `SHAKE_OPTS`, `optList(opts, cur)`.

#### `motionHtml(p, st, label, img)`
Tạo khối chọn kiểu chuyển động (`#${p}Motion`), mức độ (`#${p}MotionStrength`), rung máy quay (`#${p}Shake`) kèm khung xem thử `.mv-prev` chạy CSS animation luân phiên mỗi `2.8s`.
- **Tham số**:
  - `p` (`string`): Tiền tố ID (vd `'sv'`, `'fmE'`, `'afE'`).
  - `st` (`Object`): Object settings chứa `motion`, `motion_strength`, `shake`.
  - `label` (`string`): Nhãn hiển thị (vd `'Chuyển động ảnh'`, `'Cảnh thiếu clip'`).
  - `img` (`string`, tuỳ chọn): URL ảnh mẫu để hiển thị trong khung xem thử.

#### `mvLive(p, t)` / `mvRefresh(root)` / `mvApply(el, step)`
- Gọi `mvLive(p, e.target)` trong sự kiện `change` của form để cập nhật khung xem thử ngay lập tức trên trình duyệt mà không cần gọi server (tự khóa `#${p}MotionStrength` khi chọn `static`).
- Gọi `mvRefresh(container)` sau khi render HTML mới để kích hoạt ngay chu kỳ animation đầu tiên.
- **Ví dụ**:
```js
// Khi render
${motionHtml('fmE', st, uiText('Cảnh thiếu clip'), firstShot?.image_url)}

// Khi lắng nghe sự kiện change
if (['fmEMotion', 'fmEMotionStrength', 'fmEShake'].includes(t.id)) mvLive('fmE', t);
```

---

### 3.5. Bộ chọn Phong cách, Thể loại, Chế độ & Modal xem trước

| Hàm / Hằng | Chữ ký & Mô tả |
| :--- | :--- |
| `SV_AUDIO` | Chuỗi `accept` chuẩn cho input file âm thanh: `.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus,audio/*`. |
| `svTime(t)` / `svDur(t)` | Định dạng giây sang `m:ss.d` (mốc phụ đề) và `m:ss` (thời lượng). |
| `styleOptionsHtml(list, cur)` | Sinh `<option>` từ mảng phong cách `list` + `"Tự viết phong cách…"` (`custom`) + các phong cách đã học từ `styles.js` (`stLearnedOptions(cur)`). |
| `svStyleOptions(cur)` | Wrapper 1 dòng: `styleOptionsHtml(SV.styles, cur)` (giữ tương thích ngược cho `srt.js`). |
| `svOpts(list, cur)` | Sinh `<option>` từ mảng `[{ id, label }]` có tự dịch `uiText(x.label)`. |
| `genreField(id, list, cur, text, opts)` | Render `<select id="${id}">` kèm tuỳ chọn `"Tự nhập thể loại…"` (`custom`) và ô `<input id="${id}Text">` ẩn/hiện tương ứng. `opts` mặc định: `{ auto: uiText('Muse tự chọn'), cls: 'input select', attrs: '' }`. |
| `genreToggle(sel)` | Gọi khi `<select>` thể loại thay đổi (`change`) để ẩn/hiện và focus ô nhập tay `#${id}Text`. |
| `genreVal(id)` | Đọc giá trị `{ genre, genre_text }` từ cặp control tạo bởi `genreField`. |
| `svSegBind(bg, sel, key)` | Gắn sự kiện click cho segmented control trong container `bg` theo `data-${key}`. |
| `svModeSeg(id, cur)` | Render segmented control chọn chế độ `slide` (*Slide ảnh*) / `film` (*Phim clip động*). |
| `svZoom(url)` | Mở modal rộng (`openModal`) phóng to ảnh. |
| `svPlay(url, title)` | Mở modal phát video `<video controls autoplay>`. Nếu không truyền `url`, lấy `SV.data.video_url` và hiển thị thêm nút *Mở thư mục*. |

---

### 3.6. Hàng chờ làm hàng loạt (`Q`)

Dùng chung cho **Làm phim** (`kind = 'film'`) và **Video Aff** (`kind = 'aff'`):
- `Q`: State `{ film, aff, modal, timer }`.
- `loadQueue(kind)` / `queueSoon(kind, ms = 700)`: Gọi `GET /api/queue/${kind}` (có debounce qua `queueSoon`), cập nhật sidebar và modal nếu đang mở.
- `queueCardHtml(kind)`: Trả về nút thẻ hàng chờ đặt trên sidebar (`data-queue="${kind}"`) hiển thị số lượng mục đang chạy/chờ/lỗi.
- `queueAct(kind, action, extra = {})`: Gọi `POST /api/queue/${kind}` với các hành động `up`, `down`, `remove`, `pause`, `resume`, `clear`, `parallel`.
- `openQueue(kind)` / `renderQueueModal()`: Mở và render modal quản lý hàng chờ (chỉnh số luồng song song 1–4, tạm dừng/chạy tiếp, xoá mục xong/lỗi, thêm hàng loạt).
- `fmBulkDialog()` / `afBulkDialog()` / `afQueuePaste(text, el)`: Hộp thoại thêm nhiều ý tưởng phim hoặc nhiều link Shopee và xử lý dán dữ liệu sản phẩm trực tiếp vào hàng chờ.

---

### 3.7. Kho giọng đọc Muse (`openMuseVoicePicker` & `playMuseVoiceSample`)

Dùng chung cho **Studio** (qua wrapper `openStudioVoicePicker` trong `app.js`), **SRT Video**, **Làm phim**, **Video Aff** và **Lồng tiếng**:

#### `playMuseVoiceSample(voice, audioEl, btn)`
Gọi `POST /api/muse/voices/sample` để phát thử miễn phí một giọng đọc trên thẻ `<audio>` cho trước, tự đổi icon nút sang `loader` trong lúc tải và khôi phục lại sau khi xong.
- **Chữ ký**: `async function playMuseVoiceSample(voice, audioEl, btn)`

#### `openMuseVoicePicker(opts = {})`
Mở modal chọn giọng đọc từ kho Muse (`GET /api/muse/voices?lang=all`), hỗ trợ tìm kiếm theo tên/ID/accent/tone, lọc nhanh (`Tất cả`, `Tiếng Việt`, `Tiếng Anh`, ngôn ngữ tuỳ chọn, `★ Yêu thích`), lọc giới tính/accent/tone, đánh dấu yêu thích (`POST /api/muse/voices/fav`), nghe thử trực tiếp và đồng bộ lại kho giọng (`&force=1`).
- **Chữ ký**:
```js
async function openMuseVoicePicker({
  title = uiText('Chọn giọng đọc (Kho giọng Muse)'),
  subtitle = '',
  currentId = '',
  defaultLang = 'all',
  defaultGender = '',
  allowClear = false,
  clearLabel = uiText('Không chọn giọng'),
  usedMap = null,       // { [voiceId]: string[] } — nhãn nhân vật đang dùng giọng này
  onPick = null,        // async (voice) => boolean | void (trả về true để giữ modal mở)
  onClear = null,
} = {})
```
- **Ví dụ**:
```js
openMuseVoicePicker({
  title: uiText('Chọn giọng dẫn chuyện'),
  currentId: st.voice_id || '',
  defaultLang: 'vi',
  allowClear: true,
  onPick: (voice) => {
    st.voice_id = voice.id;
    saveSettings();
  },
  onClear: () => {
    st.voice_id = '';
    saveSettings();
  },
});
```

---

## 4. Hướng dẫn Từng bước Thêm 1 Tab / Tính năng Tạo Video Mới

Giả sử bạn cần thêm tính năng mới tên **Tạo Trailer** với định danh trang `trailer`:

### Bước 1: Khai báo HTML trong `app/src/gen_mstudio/web/index.html`
1. Thêm nút tab vào `<nav class="tabs-nav">`:
```html
<button class="nav" data-page="trailer"><i data-icon="film"></i><span>Trailer</span></button>
```
2. Thêm `<section class="page" id="page-trailer">` trong `<main class="main">` theo bố cục chuẩn pipeline (`.page-topbar` + `.sv-wrap`):
```html
<section class="page" id="page-trailer">
  <header class="topbar page-topbar">
    <h1>Tạo Trailer</h1>
    <span class="hint sv-sub">Mô tả ngắn luồng tạo trailer</span>
    <div class="grow"></div>
    <button class="btn primary-alt sm" id="trNewBtn"><i data-icon="plus"></i>Trailer mới</button>
  </header>
  <div class="sv-wrap">
    <aside class="sv-list card" id="trList"></aside>
    <div class="sv-main" id="trMain"></div>
  </div>
</section>
```

### Bước 2: Tạo module JS phẳng `app/src/gen_mstudio/web/trailer.js`
Đặt file trực tiếp trong `web/` (không tạo thư mục con) và tái sử dụng các hàm từ `pipeline-ui.js`:
```js
const TR = { list: [], cur: store.get('trailerCur', null), data: null, q: '', picked: new Set(), editShotId: null, timer: null };

async function loadTrailer() {
  TR.list = await api('GET', '/api/trailer');
  renderTrailerList();
  if (TR.cur) loadTrailerDetail();
}

function renderTrailerList() {
  const itemsHtml = TR.list
    .filter((x) => !TR.q || x.name.toLowerCase().includes(TR.q.toLowerCase()))
    .map((x) => `<button class="sv-item ${x.id === TR.cur ? 'on' : ''}" data-tr="${x.id}"><b>${esc(x.name)}</b></button>`)
    .join('');
  renderPipeSidebar($('#trList'), {
    title: uiText('Danh sách trailer'),
    searchId: 'trSearch',
    searchValue: TR.q,
    itemsId: 'trItems',
    itemsHtml,
  });
}

function renderTrailerDetail() {
  const d = TR.data;
  if (!d) return;
  const st = d.settings || {};
  $('#trMain').innerHTML = `
    ${cfgTabsHtml('tr', [
      { id: 'basic', label: uiText('Cơ bản'), icon: 'settings', html: motionHtml('trE', st, uiText('Chuyển động ảnh')) },
    ])}
    ${renderPipeFoot({ msg: uiMessage(d.message), data: d })}
  `;
  mvRefresh($('#trMain'));
}

function onTrailerProject(project) {
  if (!project) return;
  if (TR.cur === project.id) { TR.data = project; renderTrailerDetail(); }
  renderTrailerList();
}

function bindTrailer() {
  $('#trList')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tr]');
    if (!b) return;
    TR.cur = +b.dataset.tr;
    store.set('trailerCur', TR.cur);
    resetPipeState(TR);
    renderTrailerList();
    loadTrailerDetail();
  });
}
```

### Bước 3: Đăng ký `<script>` trong `index.html`
Chèn thẻ `<script>` ở cuối `index.html`, **bắt buộc đứng sau `app.js` và `pipeline-ui.js`**:
```html
<script src="/static/app.js?v=__ASSET_V__"></script>
<script src="/static/pipeline-ui.js?v=__ASSET_V__"></script>
<!-- ... các tab khác ... -->
<script src="/static/trailer.js?v=__ASSET_V__"></script>
```

### Bước 4: Nối vòng đời trong `app/src/gen_mstudio/web/app.js`
Cập nhật đúng 3 điểm trong `app.js`:
1. **`showPage(page)`**: nạp dữ liệu khi người dùng bấm vào tab:
   ```js
   if (page === 'trailer' && typeof loadTrailer === 'function') loadTrailer();
   ```
2. **`connectEvents()`**: lắng nghe sự kiện SSE từ backend (và tuỳ chọn reload khi `accounts` đổi):
   ```js
   case 'trailer_project': if (typeof onTrailerProject === 'function') onTrailerProject(e.project); break;
   ```
3. **`bind()`**: đăng ký sự kiện DOM một lần lúc khởi động:
   ```js
   if (typeof bindTrailer === 'function') bindTrailer();
   ```

### Bước 5: Tăng `__ASSET_V__` trong `app/src/gen_mstudio/server.py`
Tại `Dispatcher.core()` (xử lý `name == "index"`), tăng giá trị chuỗi `__ASSET_V__` (hiện tại là `"rebuild17"`, lần sửa kế tiếp tăng lên `"rebuild18"`):
```python
for key, value in {"__APP_VERSION__": config.VERSION, "__ASSET_V__": "rebuild17", "__UI_LANGUAGE__": language}.items():
    page = page.replace(key, html.escape(str(value), quote=True))
```
Thao tác này bắt buộc trình duyệt tải lại bản JS/CSS mới thay vì dùng bản cũ trong disk cache.

### Bước 6: Cập nhật kiểm thử đóng gói & Backend (nếu có)
- Nếu thêm file mới vào `web/`, cập nhật số đếm `assets` trong `app/tools/verify_wheel.py` (xem mục 5).
- Nếu có API mới ở backend, đăng ký route trong `resources/api-contracts.json` (và tiền tố tương ứng trong `Dispatcher.studio_names` tại `server.py`), cài đặt xử lý trong `studios.py`.

---

## 5. Quy tắc Đóng gói & Checklist Kiểm thử

### 5.1. Quy tắc đóng gói tài sản tĩnh (`verify_wheel.py` & `check_bundle.py`)
1. **Bắt buộc đặt file phẳng trong `app/src/gen_mstudio/web/`**:
   - `server.py` mount `/static` trực tiếp từ `config.WEB_DIR`.
   - `app/tools/verify_wheel.py` giải nén file `.whl`, khởi chạy app trong môi trường chặn hoàn toàn outbound HTTP, rồi duyệt **chỉ tầng 1** của `config.WEB_DIR`:
     ```python
     assets = [p for p in config.WEB_DIR.iterdir() if p.is_file()]
     for p in assets:
         assert c.get('/static/' + p.name).content == p.read_bytes(), p.name
     ```
   - Mọi thư mục con trong `web/` sẽ bị bỏ qua khỏi kiểm chứng này.
2. **Đồng bộ số lượng static assets trong `app/tools/verify_wheel.py`**:
   - Script hiện kiểm tra cứng số lượng file (`assert len(assets) == ...`). Sau đợt tách module đợt 2 (`studio.js`, `library.js`, `accounts.js` bổ sung vào `pipeline-ui.js`, `srt.js`, `film.js`, `affiliate.js` cùng bộ `i18n-*.js`), thư mục `web/` đang có **22 file**.
   - Bất kỳ lần nào thêm hoặc xoá file trong `web/`, phải cập nhật con số assertion trong `verify_wheel.py` và chạy lại để xác nhận wheel hợp lệ.
3. **Kiểm tra bundle native (`app/tools/check_bundle.py`)**:
   - Trên macOS, `check_bundle.py` khởi chạy `dist/Gen-Mstudio.app`, kiểm tra `--doctor`, đối chiếu byte-equal `/static/app.js` với bản nguồn và chạy kiểm thử QA cục bộ trên `film_projects` mà không cần tài khoản AI.
4. **Lý do đặt tài liệu tại `app/docs/` (ngoài `web/`)**:
   - Mọi file nằm trong `app/src/gen_mstudio/web/` đều được đóng gói vào wheel phân phối cho người dùng, serve trực tiếp qua `/static/<filename>` và tính vào tổng số asset của `verify_wheel.py`.
   - Đặt tài liệu kỹ thuật ở `app/docs/` giúp tách biệt tài liệu phát triển khỏi gói phát hành, không làm tăng dung lượng bundle và không phá vỡ bài kiểm tra tài sản tĩnh.

### 5.2. Checklist Kiểm thử Chrome DevTools sau khi sửa Frontend
Mở ứng dụng trên Chrome/Chromium, bật **DevTools (`F12`)** và kiểm tra lần lượt các mục sau trước khi hoàn tất:

- **Tab Console**:
  - [ ] Không có lỗi `ReferenceError`, `TypeError`, `SyntaxError` khi tải trang và khi bấm chuyển qua toàn bộ các tab (`Studio`, `SRT Video`, `Làm phim` — cả *Phim lẻ* & *Phim bộ*, `Video Aff`, `Lồng tiếng`, `Phong cách`, `Thư viện`, `Cài đặt`).
  - [ ] Không có cảnh báo mất hàm global (ví dụ `bindSrt`, `bindFilm`, `bindAff`, `stLearnedOptions`, `loadDub`, `loadStyles`).
- **Tab Network**:
  - [ ] Tất cả file `.js` và `.css` tải thành công `200 OK` (không có `404`), đúng thứ tự và mang tham số `?v=<__ASSET_V__>` mới nhất.
  - [ ] Kết nối SSE `/api/events` ở trạng thái `200` (`text/event-stream`) và nhận được sự kiện khi thao tác.
- **Tương tác & Component dùng chung (`pipeline-ui.js`)**:
  - [ ] **Sidebar (`renderPipeSidebar`)**: Gõ tìm kiếm dự án ở `#svSearch` (SRT) và `#dbSearch` (Lồng tiếng) không bị mất focus hoặc giật con trỏ khi danh sách cập nhật; sidebar Video Aff hiển thị đủ bộ lọc + thẻ hàng chờ.
  - [ ] **Thanh bước & Bộ lọc (`renderPipeStep`, `renderShotFilters`)**: Nút bước trên SRT / Phim lẻ / Phim bộ / Video Aff / Lồng tiếng hiển thị đúng trạng thái `done` / `active` / `disabled`; bộ lọc `#svFilter`, `#fmFilter`, `#afFilter` lọc đúng cảnh.
  - [ ] **Tốc độ & Luồng (`renderPipeSpeed`, `applyPipeThreads`)**: Hiển thị số luồng ảnh/clip, tài khoản bị giới hạn và nút *Áp dụng* cập nhật thành công qua `POST /api/srt/threads`.
  - [ ] **Kho giọng Muse (`openMuseVoicePicker`, `playMuseVoiceSample`)**: Mở modal chọn giọng từ Studio và các tab pipeline, tìm kiếm/lọc/nghe thử/đánh dấu yêu thích hoạt động bình thường.
  - [ ] **Chuyển dự án (`resetPipeState`)**: Mở chế độ sửa 1 cảnh ở dự án A rồi chuyển sang dự án B — khung sửa & danh sách cảnh đã chọn được reset sạch.
  - [ ] **Config Tabs (`cfgTabsHtml`)**: Chuyển tab cấu hình và bấm *Thu gọn / Mở cài đặt*, sau đó bấm `F5` tải lại trang — trạng thái tab và thu gọn được giữ nguyên qua `localStorage`.
  - [ ] **Motion Preview (`motionHtml` / `mvLive`)**: Đổi kiểu chuyển động, mức độ, rung máy quay — khung xem thử đổi hiệu ứng ngay lập tức; chọn *Ảnh đứng yên* (`static`) thì ô *Mức* tự bị khoá (`disabled`).
  - [ ] **Đồng hồ & Thống kê (`runStatsHtml`)**: Khi chạy 1 dự án, đồng hồ `.run-clock` đếm đều mỗi giây; khi xong, thanh chân trang (`renderPipeFoot`) hiển thị thống kê gọn, không tràn ngang.
  - [ ] **Modal & Hàng chờ (`svZoom`, `svPlay`, `openQueue`)**: Mở ảnh phóng to, phát video và mở hộp thoại Hàng chờ ở tab Làm phim / Video Aff hoạt động bình thường, đóng modal không để lại overlay thừa.
  - [ ] **Đa ngôn ngữ (`i18n`)**: Thử chuyển giao diện `Tiếng Việt` ↔ `English` trong *Cài đặt → Chung & Cập nhật*, xác nhận các nhãn mới tạo qua `uiText` / `uiTemplate` hiển thị đúng.
