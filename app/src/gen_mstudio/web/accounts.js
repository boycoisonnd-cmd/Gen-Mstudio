/* ====================================================================
 * AI PLUGINS, ACCOUNTS, PROXIES & SETTINGS MODULE (tách từ app.js)
 * Quản lý AI Plugins/Providers, Tài khoản Muse, Proxy và trang Cài đặt.
 * ==================================================================== */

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


/* ==================================================================== ACCOUNTS */
function proxyMetaTag(p) {
  if (!p || !p.meta_country) return '';
  return p.meta_country === 'US' ? ' [US]' : ` [⚠ ${p.meta_country}]`;
}
function proxyMetaBadge(p) {
  const cc = (p && p.meta_country) || '';
  if (!cc) return '<span class="muted">—</span>';
  const loc = p.meta_locale ? ` (${p.meta_locale})` : '';
  if (cc === 'US') {
    return `<span class="badge meta-us" title="${esc(`Meta nhận diện: US${loc} — Hỗ trợ tạo video Muse`)}">US</span>`;
  }
  return `<span class="badge meta-warn" title="${esc(`Meta nhận diện: ${cc}${loc} — Muse có thể chặn tạo video`)}">⚠ ${esc(cc)}</span>`;
}
function proxyTestSummary(r, prefix) {
  if (!r.ok) return uiTemplate`${prefix}: ${r.error}`;
  const meta = r.meta_country
    ? (r.meta_country === 'US' ? ` · Meta: US` : ` · ⚠ Meta: ${r.meta_country}`)
    : '';
  return `${prefix} — IP ${r.ip}${meta} (${r.latency_ms} ms)`;
}
function proxyOptions(selected) {
  return uiTemplate`<option value="">— Không dùng proxy —</option>` + S.proxies.map((p) =>
    `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${p.status === 'dead' ? '✕ ' : p.status === 'ok' ? '● ' : '○ '}${esc(p.label)}${esc(proxyMetaTag(p))}${p.latency_ms ? ` (${p.latency_ms}ms)` : ''}</option>`).join('');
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
      <span class="mono ellipsis" title="${esc(p.ip || '')}">${esc(p.ip || '—')}</span>
      <span>${proxyMetaBadge(p)}</span>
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
/* playMuseVoiceSample & openMuseVoicePicker đã chuyển sang pipeline-ui.js */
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


function bindAccountsSettings() {
  $('#accSubTabs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-subtab]');
    if (b) setAccSubtab(b.dataset.subtab);
  });
  $('#accSummary')?.addEventListener('click', (e) => {
    if (e.target.closest('#btnQuickProxyAssign')) { $('#btnProxyAssign')?.click(); return; }
    if (e.target.closest('[data-open-proxy-tab]')) setAccSubtab('proxies');
  });
  setAccSubtab(store.get('acc_subtab', 'accounts'));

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
      try { const r = await api('POST', `/api/proxies/${a.proxy_id}/test`); toast(proxyTestSummary(r, r.ok ? 'Proxy OK' : 'Proxy lỗi'), r.ok ? (r.meta_country && r.meta_country !== 'US' ? 'warn' : 'success') : 'error', 5000); }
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
      try { const r = await api('POST', `/api/proxies/${id}/test`); toast(proxyTestSummary(r, r.ok ? 'OK' : 'Lỗi'), r.ok ? (r.meta_country && r.meta_country !== 'US' ? 'warn' : 'success') : 'error', 5000); }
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

}
