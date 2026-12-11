/* ====================================================================
 * STUDIO & LIGHTBOX MODULE (tách từ app.js)
 * Quản lý Composer, Dự án Studio, Bảng tác vụ, Lightbox và Studio Voice Picker.
 * ==================================================================== */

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
  if ($('#styleStripField')) $('#styleStripField').style.display = aud ? 'none' : '';
  if ($('#compAdvanced')) $('#compAdvanced').style.display = aud ? 'none' : '';
  if ($('#compAdvancedHint')) $('#compAdvancedHint').textContent = mode === 'image' ? uiText('Số ảnh') : uiText('Nhạc nền');
  if ($('#audioModeField')) $('#audioModeField').style.display = aud ? '' : 'none';
  const music = $('#musicField');           // 1.13.10: nhạc của bạn chỉ trộn vào video
  if (music) music.style.display = (mode === 'image' || aud) ? 'none' : '';
  const voice = $('#voiceField');           // kho giọng Muse cho video & MP3
  if (voice) voice.style.display = mode === 'image' ? 'none' : '';
  if ($('#voice2Field')) $('#voice2Field').style.display = (aud && getAudioMode() === 'podcast') ? '' : 'none';
  const styleRef = $('#taskStyleRefWrap');  // 1.13.24: ảnh mẫu phong cách chỉ đính kèm khi tạo ảnh & đã chọn phong cách
  if (styleRef) styleRef.hidden = !(mode === 'image' && Boolean($('#taskStyle')?.value));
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


function bindStudio() {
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
}
