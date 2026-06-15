window.__SRTP_CONNECTED__ = true;

const queryApiBase = new URLSearchParams(window.location.search).get('api_base');
if (queryApiBase) {
  localStorage.setItem('srtp_api_base_url', queryApiBase);
}
const API_BASE_URL = queryApiBase || localStorage.getItem('srtp_api_base_url') || 'http://192.168.132.1:8000';
const STORAGE_KEYS = {
  token: 'srtp_token',
  rememberedUser: 'srtp_remembered_user'
};

const state = {
  token: localStorage.getItem(STORAGE_KEYS.token) || '',
  user: null,
  buildings: [],
  dashboardStats: null,
  dashboardAlerts: [],
  recentTasks: [],
  activityLogs: [],
  allDefects: [],
  defectLookup: new Map(),
  latestInspection: null,
  selectedDefectIndex: 0,
  risks: [],
  workorders: [],
  workorderStats: null,
  workorderFilter: 'all',
  workorderDetails: new Map(),
  selectedWorkorderId: null,
  archives: [],
  archSortCol: 'date',
  archSortDir: -1,
  archFilterText: '',
  archRiskFilter: 'all',
  selectedArchiveIds: new Set(),
  notifications: [],
  exportTimer: null,
  uploadSubmitting: false,
  /** 巡检大图展示：三维示意 / RGB / IR */
  inspectionViewerMode: '3d'
};

const accounts = {
  admin: { name: '王工', role: '结构工程师', pass: '123456' },
  inspector: { name: '李工', role: '巡检员', pass: 'inspect' },
  manager: { name: '张管', role: '项目经理', pass: 'manager' }
};

const riskOrder = ['极高', '高', '中', '低', '正常', '未知'];
const workorderFilterStatusMap = {
  pending: '待处理',
  progress: '进行中',
  review: '待复核',
  done: '已完成'
};
const nextWorkorderStatusMap = {
  '待处理': '进行中',
  '进行中': '待复核',
  '待复核': '已完成'
};

const repairInfo = {
  '饰面砖脱落': {
    desc: '高坠风险，立即处置',
    steps: [
      '1. 封闭楼下影响区域（警戒线范围≥楼高/3）',
      '2. 搭设外墙脚手架或使用蜘蛛人作业',
      '3. 清理松动饰面砖，检查基层粘结情况',
      '4. 采用同类型砖重新铺贴，填缝密封',
      '5. 修复后无人机复检确认'
    ],
    cost: '约 ¥8,000–15,000',
    time: '3–5 个工作日'
  },
  '裂缝扩展': {
    desc: '结构性风险，专业评估',
    steps: [
      '1. 安装裂缝观测标识，连续监测7天',
      '2. 结构工程师现场评估裂缝成因',
      '3. 根据裂缝宽度(<0.3mm注浆，>0.3mm加固)',
      '4. 环氧树脂注浆填充',
      '5. 表面防水封闭处理'
    ],
    cost: '约 ¥5,000–20,000',
    time: '根据诊断结果'
  },
  '渗水痕迹': {
    desc: '防水层失效，溯源修复',
    steps: [
      '1. 室内排查渗水源头',
      '2. 高压水枪冲洗外墙面',
      '3. 剔除原有老化防水层',
      '4. 涂抹新型聚合物防水涂料（两遍）',
      '5. 闭水试验验收'
    ],
    cost: '约 ¥3,000–8,000',
    time: '2–3 个工作日'
  },
  '涂料剥落': {
    desc: '外观修缮，纳入计划',
    steps: [
      '1. 铲除起鼓剥落涂层',
      '2. 打磨基层至坚实平整',
      '3. 涂刷封闭底漆（防碱）',
      '4. 批刮外墙腻子一底一面',
      '5. 涂刷同色外墙涂料'
    ],
    cost: '约 ¥1,500–5,000',
    time: '1–2 个工作日'
  },
  '密封胶老化': {
    desc: '常规维保，按计划执行',
    steps: [
      '1. 清理缝隙中老化密封胶',
      '2. 清洁缝隙基材',
      '3. 填充PE泡沫棒（深缝）',
      '4. 注射中性硅酮密封胶',
      '5. 整形压平，养护24h'
    ],
    cost: '约 ¥500–2,000',
    time: '0.5–1 个工作日'
  }
};

const exportSteps = [
  '正在收集巡检数据...',
  '生成缺陷分析图表...',
  '渲染风险矩阵...',
  '嵌入Qwen置信度分析...',
  '整理导出文件...',
  '报告已就绪'
];

const fallbackBuildings = [
  { id: 1, code: 'A', name: 'A栋办公楼', type: '办公楼' },
  { id: 2, code: 'B', name: 'B栋住宅楼', type: '住宅楼' },
  { id: 3, code: 'C', name: 'C栋综合体', type: '综合体' },
  { id: 4, code: 'D', name: 'D栋历史建筑', type: '历史建筑' }
];

let toastTimer;
let annotColor = 'red';
let defectData = {};
let archInited = false;

function updateClock() {
  const clockEl = document.getElementById('clock');
  if (!clockEl) return;
  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(value) {
  return value ? String(value).slice(0, 10) : '--';
}

function formatDateTime(value) {
  return value ? String(value).replace('T', ' ').slice(0, 16) : '--';
}

function formatPercent(value) {
  if (value === null || value === undefined || value === '') return '--';
  const num = Number(value);
  if (Number.isNaN(num)) return '--';
  return `${num % 1 === 0 ? num.toFixed(0) : num.toFixed(1)}%`;
}

function severityCardClass(severity) {
  if (severity === '高' || severity === '极高') return 'sev-h';
  if (severity === '中') return 'sev-m';
  return 'sev-l';
}

function severityTextColorClass(severity) {
  if (severity === '高' || severity === '极高') return 'text-red';
  if (severity === '中') return 'text-amber';
  return 'text-green';
}

function severityBadgeClass(severity) {
  if (severity === '高' || severity === '极高') return 'conf-high';
  if (severity === '中') return 'conf-med';
  return 'conf-low';
}

function severityIndicatorClass(severity) {
  if (severity === '高' || severity === '极高') return 'sev-high';
  if (severity === '中') return 'sev-med';
  return 'sev-low';
}

function severityLabel(severity) {
  if (severity === '高' || severity === '极高') return '高危';
  if (severity === '中') return '中危';
  return '低危';
}

function severityColor(severity) {
  if (severity === '高' || severity === '极高') return 'var(--red)';
  if (severity === '中') return 'var(--amber)';
  return 'var(--green)';
}

function severityStrokeOffset(confidence) {
  const ratio = Math.max(0, Math.min(100, Number(confidence || 0))) / 100;
  return (150.8 * (1 - ratio)).toFixed(1);
}

function riskClass(level) {
  if (level === '极高') return 'rl-crit';
  if (level === '高') return 'rl-high';
  if (level === '中') return 'rl-med';
  return 'rl-low';
}

function workorderStatusClass(status) {
  return {
    '待处理': 'ws-pending',
    '进行中': 'ws-progress',
    '待复核': 'ws-review',
    '已完成': 'ws-done'
  }[status] || 'ws-pending';
}

function workorderStatusLabel(status) {
  return {
    '待处理': '🚨 待处理',
    '进行中': '🔧 施工中',
    '待复核': '🔍 待验收',
    '已完成': '✅ 已完成'
  }[status] || status || '未知状态';
}

function priorityTextColorClass(priority) {
  if (priority === '紧急' || priority === '高') return 'text-amber';
  if (priority === '低') return 'text-green';
  return 'text-blue';
}

function notificationMeta(type) {
  return {
    alert: { dot: 'nd-red', action: '处理', page: 'workorder' },
    ai: { dot: 'nd-blue', action: '查看', page: 'inspection' },
    system: { dot: 'nd-green', action: '查看', page: 'dashboard' },
    export: { dot: 'nd-amber', action: '下载', page: 'data' }
  }[type] || { dot: 'nd-blue', action: '查看', page: 'dashboard' };
}

function probabilityFromConfidence(confidence) {
  const value = Number(confidence || 0);
  if (value >= 90) return 4;
  if (value >= 80) return 3;
  if (value >= 70) return 2;
  return 1;
}

function severityScoreFromSeverity(severity) {
  if (severity === '高' || severity === '极高') return 4;
  if (severity === '中') return 3;
  return 2;
}

function buildRiskLevel(probability, severityScore) {
  const matrix = {
    '1,1': '低', '1,2': '低', '1,3': '中', '1,4': '高',
    '2,1': '低', '2,2': '中', '2,3': '高', '2,4': '极高',
    '3,1': '中', '3,2': '高', '3,3': '极高', '3,4': '极高',
    '4,1': '高', '4,2': '极高', '4,3': '极高', '4,4': '极高'
  };
  return matrix[`${probability},${severityScore}`] || '未知';
}

function showToast(icon, msg, duration) {
  clearTimeout(toastTimer);
  const toast = document.getElementById('toast');
  document.getElementById('toastIcon').textContent = icon;
  const msgEl = document.getElementById('toastMsg');
  msgEl.innerHTML = String(msg).replace(/\n/g, '<br>');
  msgEl.style.whiteSpace = 'pre-line';
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), duration || 2800);
}

function hideLoginError() {
  document.getElementById('loginError').classList.remove('show');
}

function showLoginError(message) {
  document.getElementById('loginErrorMsg').textContent = message;
  document.getElementById('loginError').classList.add('show');
}

function setLoggedInUser(name, role) {
  const initial = name ? name[0] : '用';
  ['topbarAvatar', 'sidebarAvatar'].forEach(id => {
    document.getElementById(id).textContent = initial;
  });
  document.getElementById('topbarName').textContent = name || '未登录';
  document.getElementById('sidebarName').textContent = name || '未登录';
  document.getElementById('sidebarRole').textContent = role || '游客';
}

function clearSession(showLogin = true) {
  state.token = '';
  state.user = null;
  localStorage.removeItem(STORAGE_KEYS.token);
  if (showLogin) {
    document.getElementById('loginScreen').classList.remove('hidden');
  }
}

function setSession(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem(STORAGE_KEYS.token, token);
}

async function apiRequest(path, options = {}, raw = false) {
  const headers = {
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    ...(options.headers || {})
  };
  const requestOptions = {
    method: options.method || 'GET',
    headers
  };
  if (options.body !== undefined) {
    requestOptions.body =
      options.body instanceof FormData || typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body);
  }
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, requestOptions);
  } catch (_err) {
    throw new Error(`无法连接后端（${API_BASE_URL}）。请先在本机运行 start_backend.bat 后再试。`);
  }
  if (response.status === 401 && path !== '/api/auth/login') {
    clearSession(true);
    showLoginError('登录已过期，请重新登录');
    throw new Error('登录已过期，请重新登录');
  }
  if (!response.ok) {
    let message = `请求失败（${response.status}）`;
    try {
      const errorData = await response.json();
      message = errorData.detail || errorData.message || message;
    } catch (_error) {}
    throw new Error(message);
  }
  if (raw) return response;
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function switchPage(name) {
  document.querySelectorAll('.page').forEach(page => page.classList.remove('active'));
  const dataOverlay = document.getElementById('page-data-overlay');
  if (name === 'data') {
    dataOverlay.classList.add('active');
    initArchiveTable();
  } else {
    dataOverlay.classList.remove('active');
    document.getElementById(`page-${name}`).classList.add('active');
  }
  document.querySelectorAll('.nav-tab').forEach((tab, index) => {
    const pages = ['dashboard', 'inspection', 'risk', 'expert', 'workorder', 'data'];
    tab.classList.toggle('active', pages[index] === name);
  });
  document.getElementById('notifPanel').classList.remove('open');
}

function selectBuilding(el, name) {
  document.querySelectorAll('.sidebar-item').forEach(item => item.classList.remove('active'));
  el.classList.add('active');
  showToast('🏢', `${name} 已切换`);
}

function resolveUploadAssetUrl(relPath) {
  if (!relPath) return '';
  if (/^https?:\/\//i.test(relPath)) return String(relPath);
  const trimmed = String(relPath).replace(/^\/+/, '');
  const base = API_BASE_URL.endsWith('/') ? API_BASE_URL.slice(0, -1) : API_BASE_URL;
  return `${base}/${trimmed}`;
}

function inspectionHasCapturedImage(inspection) {
  return !!(inspection?.defects || []).some(
    d => d.image_url && /rgb_file|ir_file/i.test(d.image_url)
  );
}

function pickInspectionPhotoUrl(inspection, mode) {
  if (!inspection?.defects?.length) return '';
  const defects = inspection.defects;
  const wantRgb = mode === 'rgb';
  const wantIr = mode === 'ir';
  const selected = defects[state.selectedDefectIndex];
  if (wantRgb && selected?.image_url?.includes('rgb_file')) return selected.image_url;
  if (wantIr && selected?.image_url?.includes('ir_file')) return selected.image_url;

  if (wantRgb) {
    const row = defects.find(d => d.image_url?.includes('rgb_file'));
    return row?.image_url || '';
  }
  if (wantIr) {
    const row = defects.find(d => d.image_url?.includes('ir_file'));
    return row?.image_url || '';
  }
  return '';
}

function defectOwnerForImage(inspection, imageUrl) {
  if (!imageUrl || !inspection?.defects) return null;
  return inspection.defects.find(d => d.image_url === imageUrl) || null;
}

function setInspectionToolbarActive(mode) {
  document.getElementById('btn-3d')?.classList.toggle('active', mode === '3d');
  document.getElementById('btn-ir')?.classList.toggle('active', mode === 'ir');
  document.getElementById('btn-rgb')?.classList.toggle('active', mode === 'rgb');
}

function setInspectionBBoxOverlay(defect) {
  const box = document.getElementById('inspectPhotoBBox');
  const label = document.getElementById('inspectAiLabel');
  if (!box) return;
  const x = Number(defect?.bbox_x);
  const y = Number(defect?.bbox_y);
  const w = Number(defect?.bbox_w);
  const h = Number(defect?.bbox_h);
  const ok = [x, y, w, h].every(n => Number.isFinite(n)) && w > 0.001 && h > 0.001;
  if (label && defect) {
    const sc = severityColor(defect.severity);
    const cp = formatPercent(defect.confidence || 0);
    label.innerHTML = `<span class="ai-label-name">Qwen: ${escapeHtml(defect.ai_label || defect.type || '')}</span> <span class="ai-label-sev" style="background:${sc}20;color:${sc};border:1px solid ${sc}40">${escapeHtml(defect.severity || '')}</span> <span style="margin-left:8px;color:var(--text2)">conf</span> <span class="ai-label-conf">${cp}</span>${defect.location ? `<div style="color:var(--text3);font-size:11px;margin-top:2px">${escapeHtml(defect.location)}</div>` : ''}`;
    label.style.display = 'block';
  }
  if (!ok) { box.style.display = 'none'; return; }
  box.style.display = 'block';
  box.style.left = (x * 100) + '%';
  box.style.top = (y * 100) + '%';
  box.style.width = (w * 100) + '%';
  box.style.height = (h * 100) + '%';
  box.style.borderColor = severityColor(defect?.severity);
}

/** @param {'3d'|'rgb'|'ir'} mode @param {boolean} [silent] */
function setInspectionViewerMode(mode, silent = false) {
  state.inspectionViewerMode = mode;
  setInspectionToolbarActive(mode);
  updateInspectionViewer();
  if (silent) return;
  const labels = { '3d': '🗺 三维示意图', rgb: '📷 RGB 巡检采集图', ir: '🔥 热成像' };
  showToast('👁', `${labels[mode] || '视图'} 已切换`);
}

function hideInspectPhotoBBox() {
  const el = document.getElementById('inspectPhotoBBox');
  const lb = document.getElementById('inspectAiLabel');
  if (el) el.style.display = 'none';
  if (lb) lb.style.display = 'none';
}

function resetInspectionViewerTo3d() {
  state.inspectionViewerMode = '3d';
  const stack = document.getElementById('inspectPhotoStack');
  const svg = document.getElementById('buildingSVG');
  const img = document.getElementById('inspectPhotoImg');
  const placeholder = document.getElementById('inspectPhotoPlaceholder');
  const caption = document.getElementById('inspectPhotoCaption');
  stack?.classList.remove('visible');
  if (svg) {
    svg.style.visibility = '';
    svg.style.pointerEvents = '';
  }
  if (img) {
    img.removeAttribute('src');
    img.style.display = '';
  }
  placeholder && (placeholder.style.display = 'none');
  if (caption) caption.textContent = '';
  hideInspectPhotoBBox();
  setInspectionToolbarActive('3d');
}

function updateInspectionViewer() {
  const stack = document.getElementById('inspectPhotoStack');
  const svg = document.getElementById('buildingSVG');
  const img = document.getElementById('inspectPhotoImg');
  const placeholder = document.getElementById('inspectPhotoPlaceholder');
  const caption = document.getElementById('inspectPhotoCaption');
  if (!stack || !svg || !img) return;

  const insp = state.latestInspection;
  if (!insp) {
    resetInspectionViewerTo3d();
    return;
  }

  const mode = state.inspectionViewerMode || '3d';

  if (mode === '3d') {
    stack.classList.remove('visible');
    svg.style.visibility = '';
    svg.style.pointerEvents = '';
    placeholder && (placeholder.style.display = 'none');
    img.removeAttribute('src');
    caption && (caption.textContent = '');
    hideInspectPhotoBBox();
    setInspectionToolbarActive('3d');
    return;
  }

  svg.style.visibility = 'hidden';
  svg.style.pointerEvents = 'none';
  stack.classList.add('visible');
  const rel = pickInspectionPhotoUrl(insp, mode);
  if (!rel) {
    img.removeAttribute('src');
    img.style.display = 'none';
    placeholder && (placeholder.style.display = 'block');
    if (placeholder) {
      placeholder.textContent =
        mode === 'rgb' ? '当前巡检暂无 RGB 影像，可先上传巡检 RGB 图像。' : '当前巡检暂无热成像文件，可先上传巡检 IR 图像。';
    }
    caption && (caption.textContent = mode === 'rgb' ? '等待 RGB…' : '等待热成像…');
    hideInspectPhotoBBox();
    return;
  }

  img.style.display = '';
  placeholder && (placeholder.style.display = 'none');
  const abs = resolveUploadAssetUrl(rel);

  img.onload = () => {
    const owner = defectOwnerForImage(insp, rel);
    setInspectionBBoxOverlay(owner);
    if (caption) {
      const kind = mode === 'ir' ? '热成像 · Qwen识别' : 'RGB · Qwen识别';
      caption.textContent = `${kind} · ${owner?.type || '缺陷'} (${formatPercent(owner?.confidence)})`;
    }
  };
  img.onerror = () => {
    placeholder && (placeholder.style.display = 'block');
    if (placeholder) placeholder.textContent = '图片加载失败，请确认后端已启动并已挂载 /uploads 静态文件。';
    img.style.display = 'none';
    hideInspectPhotoBBox();
    caption && (caption.textContent = '加载失败');
  };

  img.src = abs;
}

function toggleView(type) {
  if (type === 'rgb' || type === 'ir') setInspectionViewerMode(type);
}

function setAnnotColor(color) {
  annotColor = color;
  showToast('🖈', '标注颜色已切换');
}

function updateSlider(el) {
  const value = el.value;
  el.style.setProperty('--val', `${value}%`);
  document.getElementById('confSliderVal').textContent = `专家评估: ${value}%`;
}

function selectPriority(el) {
  el.closest('.form-group').querySelectorAll('.db-opt').forEach(option => option.classList.remove('selected'));
  el.classList.add('selected');
}

function getAvailableBuildings() {
  return state.buildings.length ? state.buildings : fallbackBuildings;
}

function updateUploadFileName(inputId, textId) {
  const input = document.getElementById(inputId);
  const text = document.getElementById(textId);
  if (!input || !text) return;
  const names = Array.from(input.files || []).map(file => file.name);
  text.textContent = names.length ? names.join('，') : '未选择文件';
}

function setUploadSubmitState(submitting) {
  state.uploadSubmitting = submitting;
  const button = document.querySelector('#modal .modal-btn-primary');
  const cancelButton = document.querySelector('#modal .modal-btn-cancel');
  if (button) {
    button.disabled = submitting;
    button.textContent = submitting ? '上传处理中...' : '上传并开始识别';
    button.style.opacity = submitting ? '0.8' : '';
    button.style.pointerEvents = submitting ? 'none' : '';
  }
  if (cancelButton) {
    cancelButton.disabled = submitting;
    cancelButton.style.opacity = submitting ? '0.6' : '';
    cancelButton.style.pointerEvents = submitting ? 'none' : '';
  }
}

function renderUploadModal() {
  const modalTitle = document.getElementById('modalTitle');
  const modalSub = document.getElementById('modalSub');
  const modalContent = document.getElementById('modalContent');
  const buildings = getAvailableBuildings();
  const today = new Date().toISOString().slice(0, 10);

  modalTitle.textContent = '上传无人机巡检数据';
  modalSub.textContent = '填写巡检信息并选择原始文件，后端会自动创建巡检记录并生成 Qwen 缺陷识别结果。';
  modalContent.innerHTML = `
    <div style="grid-column:1 / -1;display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="form-group" style="margin:0">
        <label class="form-label">巡检建筑</label>
        <select class="form-select" id="uploadBuilding">
          ${buildings.map(building => `<option value="${building.id}">${escapeHtml(building.name)}${building.type ? ` · ${escapeHtml(building.type)}` : ''}</option>`).join('')}
        </select>
      </div>
      <div class="form-group" style="margin:0">
        <label class="form-label">巡检日期</label>
        <input class="form-select" id="uploadDate" type="date" value="${today}">
      </div>
    </div>
    <div class="form-group" style="grid-column:1 / -1;margin:0">
      <label class="form-label">备注说明</label>
      <textarea class="form-textarea" id="uploadNotes" placeholder="例如：B栋东立面例行巡检，天气晴，飞行高度 35m。"></textarea>
    </div>
    <div class="modal-stat" style="text-align:left;align-items:stretch">
      <div class="ms-label">RGB 图像</div>
      <input id="uploadRgb" type="file" accept=".jpg,.jpeg,.png,.webp" onchange="updateUploadFileName('uploadRgb','uploadRgbText')" style="margin-top:8px">
      <div class="ms-val text-blue" id="uploadRgbText" style="margin-top:8px">未选择文件</div>
    </div>
    <div class="modal-stat" style="text-align:left;align-items:stretch">
      <div class="ms-label">热成像数据</div>
      <input id="uploadIr" type="file" accept=".jpg,.jpeg,.png,.tif,.tiff" onchange="updateUploadFileName('uploadIr','uploadIrText')" style="margin-top:8px">
      <div class="ms-val text-amber" id="uploadIrText" style="margin-top:8px">未选择文件</div>
    </div>
    <div class="modal-stat" style="text-align:left;align-items:stretch">
      <div class="ms-label">点云文件</div>
      <input id="uploadPointCloud" type="file" accept=".ply,.pcd,.las,.laz,.xyz" onchange="updateUploadFileName('uploadPointCloud','uploadPointCloudText')" style="margin-top:8px">
      <div class="ms-val text-purple" id="uploadPointCloudText" style="margin-top:8px">未选择文件</div>
    </div>
    <div class="modal-stat" style="text-align:left;align-items:stretch">
      <div class="ms-label">飞行日志</div>
      <input id="uploadFlightLog" type="file" accept=".txt,.csv,.log,.json" onchange="updateUploadFileName('uploadFlightLog','uploadFlightLogText')" style="margin-top:8px">
      <div class="ms-val text-green" id="uploadFlightLogText" style="margin-top:8px">未选择文件</div>
    </div>
    <div style="grid-column:1 / -1;font-size:11px;color:var(--text3);line-height:1.6">
      至少上传一个文件。RGB / 热成像 / 点云会触发缺陷识别，飞行日志会一并归档到这次巡检记录。
    </div>`;

  setUploadSubmitState(false);
}


function showAiResult(result) { console.log("showAiResult called:",result); try {
  const defects = result.defects || [];
  const meta = document.getElementById("aiResultMeta");
  const list = document.getElementById("aiResultList");
  meta.textContent = result.code + "  |  " + (result.summary?.defect_count ?? 0) + " defects  |  risk: " + (result.summary?.risk_level ?? "normal");
  if (defects.length) {
    const colors = {"critical":"#ef4444","high":"#f59e0b","medium":"#3b82f6","low":"#22c55e"};
    list.innerHTML = defects.map((d, i) => {
      const sevKey = {"极高":"critical","高":"high","中":"medium","低":"low"}[d.severity] || "medium";
      const c = colors[sevKey] || "#64748b";
      return `<div class="ai-result-item"><span style="color:var(--text3);font-family:var(--mono);min-width:24px">${i + 1}</span><span class="ai-label">${escapeHtml(d.type || "UNKNOWN")}${d.location ? "<br><span style=color:var(--text3);font-size:11px>" + escapeHtml(d.location) + "</span>" : ""}</span><span class="ai-sev" style="background:${c}20;color:${c}">${escapeHtml(d.severity || "--")}</span><span class="ai-conf">${(d.confidence || 0).toFixed(1)}%</span></div>`;
    }).join("");
  } else {
    list.innerHTML = '<div style="color:var(--text3);padding:12px;text-align:center">no defects found</div>';
  }
  document.getElementById("aiResultOverlay").classList.add("open"); } catch(e) { console.error("showAiResult error:",e); alert("AI:"+e.message); }
}

function closeAiResult(e) {
  if (e && e.target !== document.getElementById("aiResultOverlay")) return;
  document.getElementById("aiResultOverlay").classList.remove("open");
}
async function submitUploadData() {
  const buildingId = document.getElementById('uploadBuilding')?.value;
  const date = document.getElementById('uploadDate')?.value;
  const notes = document.getElementById('uploadNotes')?.value?.trim() || '';
  const rgbFile = document.getElementById('uploadRgb')?.files?.[0];
  const irFile = document.getElementById('uploadIr')?.files?.[0];
  const pointCloudFile = document.getElementById('uploadPointCloud')?.files?.[0];
  const flightLogFile = document.getElementById('uploadFlightLog')?.files?.[0];

  if (!buildingId) {
    showToast('⚠️', '请选择巡检建筑');
    return;
  }
  if (!date) {
    showToast('⚠️', '请选择巡检日期');
    return;
  }
  if (!rgbFile && !irFile && !pointCloudFile && !flightLogFile) {
    showToast('⚠️', '请至少上传一个巡检文件');
    return;
  }

  const formData = new FormData();
  formData.append('building_id', buildingId);
  formData.append('date', date);
  formData.append('notes', notes);
  if (rgbFile) formData.append('rgb_file', rgbFile);
  if (irFile) formData.append('ir_file', irFile);
  if (pointCloudFile) formData.append('point_cloud_file', pointCloudFile);
  if (flightLogFile) formData.append('flight_log_file', flightLogFile);

  try {
    setUploadSubmitState(true);
    const result = await apiRequest('/api/inspections/upload', {
      method: 'POST',
      body: formData
    });
    setUploadSubmitState(false);
    closeModal();
    
        showAiResult(result);
    
    await Promise.allSettled([
      loadBuildingData(),
      loadDashboardData(),
      loadDefectData(),
      loadWorkorderData(),
      loadArchiveData(),
      loadNotificationData(),
      loadRiskData()
    ]);
    await loadInspection(result.inspection_id);
    renderDataKpis();
    switchPage('inspection');
    if (inspectionHasCapturedImage(state.latestInspection)) {
      if (pickInspectionPhotoUrl(state.latestInspection, 'rgb')) {
        setInspectionViewerMode('rgb', true);
      } else if (pickInspectionPhotoUrl(state.latestInspection, 'ir')) {
        setInspectionViewerMode('ir', true);
      }
      showToast('📷', '巡检影像已在左侧展示（含 Qwen 检出框）；可切换右上角视图。');
    }
  } catch (error) {
    setUploadSubmitState(false);
    showToast('⚠️', error.message || '上传失败，请稍后重试');
  }
}

function openModal() {
  renderUploadModal();
  document.getElementById('modal').classList.add('open');
  if (!state.buildings.length) {
    loadBuildingData().then(() => {
      if (document.getElementById('modal').classList.contains('open')) {
        renderUploadModal();
      }
    }).catch(() => {});
  }
}

function closeModal(event) {
  if (!event || event.target === document.getElementById('modal')) {
    if (state.uploadSubmitting) return;
    document.getElementById('modal').classList.remove('open');
    setUploadSubmitState(false);
  }
}

function showRepair(type) {
  const info = repairInfo[type] || {
    desc: '方案生成中',
    steps: ['请联系专业工程师'],
    cost: '待定',
    time: '待定'
  };
  document.getElementById('repairTitle').textContent = `维修方案: ${type}`;
  document.getElementById('repairDesc').textContent = info.desc;
  document.getElementById('repairContent').innerHTML = `
    <div style="background:var(--bg3);border:1px solid var(--border);border-radius:8px;padding:12px;margin-bottom:10px">
      ${info.steps.map(step => `<div style="font-size:12.5px;padding:4px 0;color:var(--text2);border-bottom:1px solid rgba(255,255,255,0.04)">${escapeHtml(step)}</div>`).join('')}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <div style="background:var(--bg3);border:1px solid var(--border);border-radius:6px;padding:10px">
        <div style="font-size:10px;color:var(--text3);margin-bottom:4px">预计费用</div>
        <div style="font-size:14px;font-weight:600;color:var(--amber);font-family:var(--mono)">${escapeHtml(info.cost)}</div>
      </div>
      <div style="background:var(--bg3);border:1px solid var(--border);border-radius:6px;padding:10px">
        <div style="font-size:10px;color:var(--text3);margin-bottom:4px">预计工期</div>
        <div style="font-size:14px;font-weight:600;color:var(--green);font-family:var(--mono)">${escapeHtml(info.time)}</div>
      </div>
    </div>`;
  document.getElementById('repairModal').classList.add('open');
}

function closeRepair(event) {
  if (!event || event.target === document.getElementById('repairModal')) {
    document.getElementById('repairModal').classList.remove('open');
  }
}

function renderDashboardStats() {
  const cards = document.querySelectorAll('#page-dashboard .stat-card');
  const stats = state.dashboardStats || {
    alerts: 0,
    active_workorders: 0,
    monthly_inspections: 0,
    avg_ai_confidence: 0
  };
  const cardData = [
    ['⚠️', '待处理告警', stats.alerts, 'text-red', '高/极高风险待复核'],
    ['📋', '活跃工单', stats.active_workorders, 'text-amber', '待处理 / 进行中 / 待复核'],
    ['✅', '本月巡检', stats.monthly_inspections, 'text-green', '按后端数据库实时统计'],
    ['🎯', 'Qwen平均置信度', formatPercent(stats.avg_ai_confidence), 'text-blue', '全部巡检任务均值']
  ];
  cards.forEach((card, index) => {
    const current = cardData[index];
    if (!current) return;
    card.innerHTML = `
      <span class="stat-icon">${current[0]}</span>
      <div class="stat-label">${current[1]}</div>
      <div class="stat-value ${current[3]}">${current[2]}</div>
      <div class="stat-sub">${current[4]}</div>`;
  });
}

function renderDashboardAlert() {
  const alertBanner = document.querySelector('#page-dashboard .alert-banner');
  const alert = state.dashboardAlerts[0];
  if (!alert) {
    alertBanner.innerHTML = `
      <span class="alert-banner-icon">✅</span>
      <div class="alert-banner-text"><b>【系统状态】</b> 当前没有需要立即处理的高危告警。</div>
      <div class="alert-banner-btns">
        <button class="alert-btn-sec" onclick="this.closest('.alert-banner').style.display='none'">关闭</button>
      </div>`;
    return;
  }
  alertBanner.style.display = '';
  alertBanner.innerHTML = `
    <span class="alert-banner-icon">🚨</span>
    <div class="alert-banner-text">
      <b>【高危告警】</b> ${escapeHtml(alert.building_name || '未知建筑')} ${escapeHtml(alert.location || '')} ${escapeHtml(alert.type || '缺陷')}（Qwen置信度${formatPercent(alert.confidence)}），建议立即安排维修工单。
    </div>
    <div class="alert-banner-btns">
      <button class="alert-btn" onclick="createWorkorderFromAlert(${alert.id})">生成工单</button>
      <button class="alert-btn-sec" onclick="this.closest('.alert-banner').style.display='none'">忽略</button>
    </div>`;
}

function renderDashboardTasks() {
  const taskList = document.querySelector('#page-dashboard .task-list');
  if (!state.recentTasks.length) {
    taskList.innerHTML = `
      <div class="task-item">
        <div class="task-info">
          <div class="task-name">暂无待处理任务</div>
          <div class="task-meta">后端暂无缺陷记录。</div>
        </div>
      </div>`;
    return;
  }
  taskList.innerHTML = state.recentTasks.map(task => `
    <div class="task-item" onclick="openInspectionByDefect(${task.id})">
      <div class="task-sev ${severityIndicatorClass(task.severity)}"></div>
      <div class="task-info">
        <div class="task-name">${escapeHtml(task.building_name || '')} · ${escapeHtml(task.type || '缺陷')}</div>
        <div class="task-meta">${escapeHtml(task.location || task.inspection_code || '位置待补充')} · 巡检日期 ${escapeHtml(formatDate(task.date))}</div>
      </div>
      <span class="task-conf ${severityBadgeClass(task.severity)}">${severityLabel(task.severity)}</span>
    </div>`).join('');
}

function renderActivityLogs() {
  const activityLog = document.querySelector('#page-dashboard .activity-log');
  if (!state.activityLogs.length) {
    activityLog.innerHTML = `
      <div class="act-item">
        <div class="act-time">--:--</div>
        <div class="act-text">后端暂无活动日志，等新增巡检、复核或工单流转后会在这里显示。</div>
        <span class="act-tag tag-sys">系统</span>
      </div>`;
    return;
  }
  activityLog.innerHTML = state.activityLogs.slice(0, 8).map(item => {
    const time = formatDateTime(item.created_at).slice(11, 16) || '--:--';
    const text = item.detail || item.action || '系统事件';
    const tag = item.tag || '系统';
    const tagClass = tag === 'AI' ? 'tag-ai' : tag === '专家' ? 'tag-exp' : 'tag-sys';
    return `
      <div class="act-item">
        <div class="act-time">${escapeHtml(time)}</div>
        <div class="act-text">${escapeHtml(text)}</div>
        <span class="act-tag ${tagClass}">${escapeHtml(tag)}</span>
      </div>`;
  }).join('');
}

function renderDashboard() {
  renderDashboardStats();
  renderDashboardAlert();
  renderDashboardTasks();
  renderActivityLogs();
}

function getSelectedDefect() {
  return state.latestInspection?.defects?.[state.selectedDefectIndex] || state.latestInspection?.defects?.[0] || null;
}

function syncInspectionMarkers() {
  const markers = [1, 2, 3].map(index => document.getElementById(`defect${index}`));
  const defects = state.latestInspection?.defects || [];
  markers.forEach((marker, index) => {
    if (!marker) return;
    const defect = defects[index];
    if (!defect) {
      marker.style.display = 'none';
      return;
    }
    marker.style.display = '';
    marker.setAttribute('onclick', `selectDefect(${index + 1})`);
    const texts = marker.querySelectorAll('text');
    if (texts[1]) {
      texts[1].textContent = defect.type || '缺陷';
      texts[1].setAttribute('fill', severityColor(defect.severity));
    }
    if (texts[2]) {
      texts[2].textContent = `${formatPercent(defect.confidence)} · ${severityLabel(defect.severity)}`;
      texts[2].setAttribute('fill', severityColor(defect.severity));
      texts[2].setAttribute('opacity', '0.8');
    }
  });
}

function updateExpertPanel(defect) {
  const infoSection = document.querySelector('#page-expert .annot-panel .dp-section');
  if (infoSection && defect) {
    const nodes = infoSection.querySelectorAll('div');
    if (nodes[1]) {
      nodes[1].textContent = `${defect.type || '缺陷'} · ${defect.location || '位置待补充'}`;
    }
    if (nodes[2]) {
      nodes[2].innerHTML = `${escapeHtml(state.latestInspection?.building_name || '')} · Qwen置信度 ${formatPercent(defect.confidence)}<br>检测时间: ${escapeHtml(formatDateTime(defect.created_at || state.latestInspection?.date))}`;
    }
  }
  const selects = document.querySelectorAll('#page-expert .feedback-form .form-select');
  if (selects[1] && defect) {
    const mapping = { '极高': 0, '高': 1, '中': 2, '低': 3 };
    selects[1].selectedIndex = mapping[defect.severity] ?? 0;
  }
  const slider = document.getElementById('confSlider');
  if (slider && defect) {
    slider.value = Math.round(Number(defect.confidence || 0));
    updateSlider(slider);
  }
}

function renderInspection() {
  const meta = document.querySelector('#page-inspection .viewer-toolbar .ml-auto');
  const defectSection = document.querySelectorAll('#page-inspection .detail-panel .dp-section')[0];
  const confVal = document.getElementById('confVal');
  const confLabel = document.getElementById('confLabel');
  const confDesc = document.getElementById('confDesc');
  const confArc = document.getElementById('confArc');
  if (!state.latestInspection) {
    resetInspectionViewerTo3d();
    meta.textContent = '暂无巡检任务数据';
    defectSection.innerHTML = `
      <div class="dp-title">Qwen识别缺陷列表</div>
      <div class="defect-card">
        <div class="dc-header"><span class="dc-type">暂无数据</span></div>
        <div class="dc-loc">后端暂无巡检详情，请先创建巡检记录。</div>
      </div>`;
    confVal.textContent = '--';
    confLabel.textContent = '等待后端数据';
    confDesc.textContent = '登录后会从最新巡检记录拉取缺陷详情。';
    confArc.style.stroke = 'var(--border2)';
    confArc.setAttribute('stroke-dashoffset', '150.8');
    return;
  }
  meta.textContent = `建筑: ${state.latestInspection.building_name || '--'} | 采集: ${formatDate(state.latestInspection.date)}`;
  const defects = state.latestInspection.defects || [];
  defectSection.innerHTML = `
    <div class="dp-title">Qwen识别缺陷列表</div>
    ${defects.length
      ? defects.map((defect, index) => `
        <div class="defect-card ${severityCardClass(defect.severity)} ${index === state.selectedDefectIndex ? 'selected' : ''}" id="dc${index + 1}" onclick="selectDefect(${index + 1})">
          <div class="dc-header">
            <span class="dc-type">${escapeHtml(defect.type || '未命名缺陷')}</span>
            <span class="dc-conf ${severityTextColorClass(defect.severity)} mono">${formatPercent(defect.confidence)}</span>
          </div>
          <div class="dc-loc">📍 ${escapeHtml(defect.location || '位置待补充')}</div>
          <div class="conf-bar"><div class="conf-fill" style="width:${Math.max(0, Math.min(100, Number(defect.confidence || 0)))}%;background:${severityColor(defect.severity)}"></div></div>
        </div>`).join('')
      : `
        <div class="defect-card">
          <div class="dc-header"><span class="dc-type">暂无缺陷</span></div>
          <div class="dc-loc">这条巡检记录目前没有关联缺陷。</div>
        </div>`}`;
  defectData = {};
  defects.forEach((defect, index) => {
    const confidence = Number(defect.confidence || 0);
    defectData[index + 1] = {
      conf: confidence,
      label: confidence >= 85 ? '高置信度 · Qwen自动标记' : confidence >= 70 ? '中等置信度 · 建议人工复核' : '低置信度 · 建议重点复核',
      desc: confidence >= 85 ? '置信度较高，可直接转入风险评估或生成工单。' : confidence >= 70 ? '建议专家进一步确认后再进入处置流程。' : '建议结合现场图像和专家意见复核后再处理。',
      color: severityColor(defect.severity),
      offset: severityStrokeOffset(confidence)
    };
  });
  const selected = getSelectedDefect();
  if (selected) {
    const current = defectData[state.selectedDefectIndex + 1];
    confVal.textContent = formatPercent(current.conf);
    confVal.style.color = current.color;
    confLabel.textContent = current.label;
    confDesc.textContent = `${current.desc} 当前缺陷：${selected.type || '未命名'}，位置 ${selected.location || '待补充'}。`;
    confArc.style.stroke = current.color;
    confArc.setAttribute('stroke-dashoffset', current.offset);
    updateExpertPanel(selected);
  } else {
    confVal.textContent = '--';
    confLabel.textContent = '暂无置信度分析';
    confDesc.textContent = '当前巡检记录暂无缺陷。';
    confArc.style.stroke = 'var(--border2)';
    confArc.setAttribute('stroke-dashoffset', '150.8');
  }
  syncInspectionMarkers();
  updateInspectionViewer();
}

function selectDefect(index) {
  if (!state.latestInspection?.defects?.length) return;
  state.selectedDefectIndex = Math.max(0, Math.min(state.latestInspection.defects.length - 1, index - 1));
  renderInspection();
}

function selectOpt(type) {
  ['auto', 'collab', 'manual'].forEach(option => {
    document.getElementById(`opt-${option}`).classList.toggle('selected', option === type);
  });
}

async function confirmDecision() {
  const defect = getSelectedDefect();
  if (!defect || !state.latestInspection) {
    showToast('⚠️', '当前没有可转入风险评估的缺陷');
    return;
  }
  if (state.risks.some(item => item.defect_id === defect.id)) {
    switchPage('risk');
    showToast('📋', '该缺陷已有风险评估记录，已跳转查看');
    return;
  }
  try {
    const created = await apiRequest('/api/risks', {
      method: 'POST',
      body: {
        building_id: state.latestInspection.building_id,
        defect_id: defect.id,
        probability: probabilityFromConfidence(defect.confidence),
        severity_score: severityScoreFromSeverity(defect.severity),
        recommendation: repairInfo[defect.type]?.desc || '请联系专业工程师复核',
        deadline: ''
      }
    });
    showToast('✅', `风险评估已创建（${created.risk_level}）`);
    await loadRiskData();
    switchPage('risk');
  } catch (error) {
    showToast('⚠️', error.message || '风险评估创建失败');
  }
}

async function submitFeedback() {
  const defect = getSelectedDefect();
  if (!defect) {
    showToast('⚠️', '当前没有可提交复核意见的缺陷');
    return;
  }
  const form = document.querySelector('#page-expert .feedback-form');
  const selects = form.querySelectorAll('.form-select');
  const severityValue = selects[1]?.value?.split(' ')[0] || defect.severity || '高';
  const notes = form.querySelector('.form-textarea')?.value?.trim() || '';
  const priorityOption = form.querySelector('.db-opt.selected');
  let verdict = '已确认';
  if (priorityOption?.textContent.includes('无需处理')) verdict = '已排除';
  if (priorityOption?.textContent.includes('持续监控')) verdict = '需进一步检测';
  try {
    await apiRequest(`/api/defects/${defect.id}/review`, {
      method: 'POST',
      body: {
        verdict,
        severity: severityValue,
        notes
      }
    });
    showToast('🧠', '专家意见已提交，后端复核状态已更新');
    await loadDefectData();
    if (state.latestInspection?.id) {
      await loadInspection(state.latestInspection.id, defect.id);
    }
    await Promise.allSettled([loadDashboardData(), loadNotificationData()]);
    switchPage('inspection');
  } catch (error) {
    showToast('⚠️', error.message || '提交专家意见失败');
  }
}

function renderRiskList() {
  const tbody = document.querySelector('#page-risk .risk-table tbody');
  const dots = document.querySelectorAll('#page-risk .rm-dot');
  dots.forEach(dot => {
    dot.style.display = 'none';
    dot.onclick = null;
  });
  if (!state.risks.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="padding:16px;color:var(--text3);text-align:center">
          暂无风险评估记录。可以先在巡检页确认缺陷，再点击“确认并转入风险评估”生成数据。
        </td>
      </tr>`;
    return;
  }
  const riskRows = state.risks.map(risk => {
    const defect = state.defectLookup.get(risk.defect_id) || {};
    return {
      ...risk,
      defect,
      risk_level: risk.risk_level || buildRiskLevel(risk.probability, risk.severity_score)
    };
  });
  tbody.innerHTML = riskRows.map(risk => `
    <tr>
      <td class="fw500">${escapeHtml(risk.defect_type || risk.defect.type || '未命名缺陷')}</td>
      <td class="text-muted text-sm">${escapeHtml(risk.defect.location || risk.building_name || '--')}</td>
      <td><span class="mono" style="color:${severityColor(risk.defect.severity)}">${formatPercent(risk.defect.confidence)}</span></td>
      <td><span class="risk-level ${riskClass(risk.risk_level)}">● ${escapeHtml(risk.risk_level || '未知')}</span></td>
      <td class="text-sm text-muted">${escapeHtml(risk.recommendation || repairInfo[risk.defect_type || risk.defect.type]?.desc || '待补充方案')}</td>
      <td><button class="recommend-btn" onclick='showRepair(${JSON.stringify(risk.defect_type || risk.defect.type || "")})'>查看方案</button></td>
    </tr>`).join('');
  riskRows.slice(0, 3).forEach((risk, index) => {
    const dot = dots[index];
    if (!dot) return;
    dot.style.display = 'block';
    dot.style.background = risk.risk_level === '极高' ? '#ef4444' : risk.risk_level === '高' ? '#f59e0b' : '#3b82f6';
    dot.style.boxShadow = `0 0 8px ${dot.style.background}`;
    dot.title = `${risk.defect_type || risk.defect.type || '缺陷'} · ${risk.risk_level}`;
    dot.onclick = () => showToast('⚠️', `${risk.defect_type || risk.defect.type || '缺陷'} · ${risk.risk_level}`);
  });
}

function getFilteredWorkorders() {
  if (state.workorderFilter === 'all') return [...state.workorders];
  return state.workorders.filter(item => item.status === workorderFilterStatusMap[state.workorderFilter]);
}

function renderWorkorderStats() {
  const statCards = document.querySelectorAll('#page-workorder .wo-stat');
  const stats = state.workorderStats || { pending: 0, in_progress: 0, reviewing: 0, done: 0, total: 0 };
  [stats.pending, stats.in_progress, stats.reviewing, stats.done].forEach((value, index) => {
    const node = statCards[index]?.querySelector('.wo-stat-val');
    if (node) node.textContent = value;
  });
  const filterButtons = document.querySelectorAll('#page-workorder .wo-filterbar .wo-filter-btn');
  if (filterButtons[0]) filterButtons[0].textContent = `全部 (${stats.total || 0})`;
  if (filterButtons[1]) filterButtons[1].textContent = `🚨 待处理 (${stats.pending || 0})`;
  if (filterButtons[2]) filterButtons[2].textContent = `🔧 施工中 (${stats.in_progress || 0})`;
  if (filterButtons[3]) filterButtons[3].textContent = `🔍 待验收 (${stats.reviewing || 0})`;
  if (filterButtons[4]) filterButtons[4].textContent = `✅ 已完成 (${stats.done || 0})`;
}

function buildFallbackTimeline(workorder) {
  const stages = [
    { key: '待处理', label: '工单派发' },
    { key: '进行中', label: '施工执行' },
    { key: '待复核', label: '无人机复检' },
    { key: '已完成', label: '归档结案' }
  ];
  const currentIndex = stages.findIndex(item => item.key === workorder.status);
  return stages.map((stage, index) => ({
    label: stage.label,
    meta: index <= currentIndex ? `状态：${workorder.status}` : '待执行',
    done: currentIndex > index,
    active: currentIndex === index
  }));
}

function renderWorkorderDetail() {
  const selected = state.workorders.find(item => item.id === state.selectedWorkorderId);
  const detail = state.workorderDetails.get(state.selectedWorkorderId) || selected;
  if (!selected) {
    document.getElementById('woDetailTitle').textContent = '暂无工单';
    document.getElementById('woDetailId').textContent = '--';
    document.getElementById('woDetailStatus').textContent = '暂无数据';
    document.getElementById('woDetailInfo').innerHTML = `
      <div class="wo-detail-item">
        <div class="wo-di-label">提示</div>
        <div class="wo-di-val">后端暂无工单记录。</div>
      </div>`;
    document.getElementById('woTimeline').innerHTML = '';
    return;
  }
  document.getElementById('woDetailTitle').textContent = `${selected.building_name || '未知建筑'} · ${selected.defect_type || selected.type || '未命名工单'}`;
  document.getElementById('woDetailId').textContent = selected.code || '--';
  const statusNode = document.getElementById('woDetailStatus');
  statusNode.textContent = workorderStatusLabel(selected.status);
  statusNode.className = `wo-status ${workorderStatusClass(selected.status)}`;
  const infoItems = [
    ['缺陷类型', selected.defect_type || selected.type || '--', ''],
    ['所属建筑', selected.building_name || '--', ''],
    ['优先级', selected.priority || '--', priorityTextColorClass(selected.priority)],
    ['负责人', selected.assignee_name || '未分配', ''],
    ['当前进度', `${selected.progress || 0}%`, 'text-blue'],
    ['截止日期', formatDate(selected.deadline), '']
  ];
  document.getElementById('woDetailInfo').innerHTML = infoItems.map(item => `
    <div class="wo-detail-item">
      <div class="wo-di-label">${item[0]}</div>
      <div class="wo-di-val ${item[2]}">${escapeHtml(item[1])}</div>
    </div>`).join('');
  const timeline = detail?.logs?.length
    ? detail.logs.map((log, index, list) => ({
        label: log.action || '工单流转',
        meta: `${formatDateTime(log.created_at)}${log.note ? ` · ${log.note}` : ''}`,
        done: index < list.length - 1,
        active: index === list.length - 1
      }))
    : buildFallbackTimeline(selected);
  document.getElementById('woTimeline').innerHTML = timeline.map(step => {
    const dotClass = step.done ? 'wt-done' : step.active ? 'wt-active' : 'wt-wait';
    const dotContent = step.done ? '✓' : '';
    const labelStyle = step.active ? 'color:var(--accent2)' : step.done ? '' : 'color:var(--text3)';
    return `
      <div class="wt-item">
        <div class="wt-dot ${dotClass}">${dotContent}</div>
        <div>
          <div class="wt-step" style="${labelStyle}">${escapeHtml(step.label)}</div>
          <div class="wt-meta">${escapeHtml(step.meta)}</div>
        </div>
      </div>`;
  }).join('');
}

async function ensureWorkorderDetail(id) {
  if (!id || state.workorderDetails.has(id)) return;
  try {
    const detail = await apiRequest(`/api/workorders/${id}`);
    state.workorderDetails.set(id, detail);
    if (state.selectedWorkorderId === id) renderWorkorderDetail();
  } catch (_error) {}
}

function renderWorkorders() {
  renderWorkorderStats();
  const main = document.querySelector('#page-workorder .wo-main');
  const filterbar = main.querySelector('.wo-filterbar');
  main.querySelectorAll('.wo-card').forEach(card => card.remove());
  const filtered = getFilteredWorkorders();
  if (filtered.length && !filtered.some(item => item.id === state.selectedWorkorderId)) {
    state.selectedWorkorderId = filtered[0].id;
  }
  if (!filtered.length) state.selectedWorkorderId = null;
  const cardsHtml = filtered.length
    ? filtered.map(workorder => `
      <div class="wo-card ${workorder.id === state.selectedWorkorderId ? 'selected' : ''}" id="woc${workorder.id}" onclick="selectWO(${workorder.id})">
        <div class="wo-card-head">
          <span class="wo-id">${escapeHtml(workorder.code || '--')}</span>
          <span class="wo-type">${escapeHtml(workorder.building_name || '未知建筑')} · ${escapeHtml(workorder.defect_type || workorder.type || '未命名工单')}</span>
          <span class="wo-status ${workorderStatusClass(workorder.status)}">${escapeHtml(workorderStatusLabel(workorder.status))}</span>
        </div>
        <div class="wo-card-body">
          <div><div class="wo-field-label">责任人</div><div class="wo-field-val">${escapeHtml(workorder.assignee_name || '未分配')}</div></div>
          <div><div class="wo-field-label">优先级</div><div class="wo-field-val ${priorityTextColorClass(workorder.priority)}">${escapeHtml(workorder.priority || '--')}</div></div>
          <div><div class="wo-field-label">截止日期</div><div class="wo-field-val">${escapeHtml(formatDate(workorder.deadline))}</div></div>
        </div>
        <div class="wo-card-foot">
          <span style="font-size:10.5px;color:var(--text3)">进度</span>
          <div class="wo-prog-bar"><div class="wo-prog-fill" style="width:${Math.max(0, Math.min(100, Number(workorder.progress || 0)))}%;background:${workorder.status === '已完成' ? 'var(--green)' : workorder.status === '待复核' ? 'var(--purple)' : workorder.status === '进行中' ? 'var(--amber)' : 'var(--red)'}"></div></div>
          <span class="wo-prog-text">${Math.max(0, Math.min(100, Number(workorder.progress || 0)))}%</span>
          <span style="font-size:10px;color:var(--text3)">更新: ${escapeHtml(formatDateTime(workorder.updated_at || workorder.created_at))}</span>
        </div>
      </div>`).join('')
    : `
      <div class="wo-card">
        <div class="wo-card-head">
          <span class="wo-id">--</span>
          <span class="wo-type">当前筛选条件下没有工单</span>
        </div>
      </div>`;
  filterbar.insertAdjacentHTML('afterend', cardsHtml);
  renderWorkorderDetail();
  ensureWorkorderDetail(state.selectedWorkorderId);
}

function filterWO(btn, filter) {
  document.querySelectorAll('#page-workorder .wo-filterbar .wo-filter-btn').forEach(button => button.classList.remove('active'));
  btn.classList.add('active');
  state.workorderFilter = filter;
  renderWorkorders();
}

async function selectWO(id) {
  state.selectedWorkorderId = id;
  renderWorkorders();
  await ensureWorkorderDetail(id);
}

async function advanceWO(id) {
  const targetId = id || state.selectedWorkorderId;
  const workorder = state.workorders.find(item => item.id === targetId);
  if (!workorder) {
    showToast('⚠️', '没有可推进的工单');
    return;
  }
  const nextStatus = nextWorkorderStatusMap[workorder.status];
  if (!nextStatus) {
    showToast('✅', '该工单已经是最终状态');
    return;
  }
  try {
    await apiRequest(`/api/workorders/${targetId}/transition`, {
      method: 'POST',
      body: {
        new_status: nextStatus,
        note: '前端手动推进工单状态'
      }
    });
    showToast('✅', `工单状态已更新为${nextStatus}`);
    state.workorderDetails.delete(targetId);
    await Promise.allSettled([loadWorkorderData(), loadDashboardData(), loadNotificationData()]);
  } catch (error) {
    showToast('⚠️', error.message || '工单推进失败');
  }
}

function getFilteredArchives() {
  const query = state.archFilterText.trim().toLowerCase();
  const riskFilterMap = { high: ['极高', '高'], medium: ['中'], low: ['低', '正常'] };
  return state.archives.filter(item => {
    const matchesQuery = !query || String(item.code || '').toLowerCase().includes(query) || String(item.building_name || '').toLowerCase().includes(query);
    const matchesRisk = state.archRiskFilter === 'all' || (riskFilterMap[state.archRiskFilter] || []).includes(item.risk_level || '正常');
    return matchesQuery && matchesRisk;
  }).sort((a, b) => {
    const levelIndex = level => riskOrder.indexOf(level || '未知');
    const left = {
      id: a.code || '',
      building: a.building_name || '',
      date: a.date || '',
      defects: Number(a.defect_count || 0),
      risk: levelIndex(a.risk_level)
    };
    const right = {
      id: b.code || '',
      building: b.building_name || '',
      date: b.date || '',
      defects: Number(b.defect_count || 0),
      risk: levelIndex(b.risk_level)
    };
    const leftValue = left[state.archSortCol] ?? left.date;
    const rightValue = right[state.archSortCol] ?? right.date;
    if (leftValue < rightValue) return state.archSortDir;
    if (leftValue > rightValue) return -state.archSortDir;
    return 0;
  });
}

function renderDataKpis() {
  const kpis = document.querySelectorAll('#page-data-overlay .data-kpi');
  if (kpis[0]) kpis[0].querySelector('.data-kpi-val').textContent = state.archives.length;
  if (kpis[1]) kpis[1].querySelector('.data-kpi-val').textContent = state.allDefects.length;
  if (kpis[2] && state.dashboardStats) kpis[2].querySelector('.data-kpi-val').textContent = formatPercent(state.dashboardStats.avg_ai_confidence);
  if (kpis[3] && state.workorderStats) {
    kpis[3].querySelector('.data-kpi-val').textContent = state.workorderStats.total;
    kpis[3].querySelector('.data-kpi-label').textContent = '📋 工单总量';
    kpis[3].querySelector('.data-kpi-trend').textContent = `待处理 ${state.workorderStats.pending} · 待复核 ${state.workorderStats.reviewing}`;
  }
}

function initArchiveTable() {
  archInited = true;
  renderArchives();
}

function renderArchives() {
  const statusColors = {
    '待复核': 'color:#c4b5fd',
    '进行中': 'color:#fcd34d',
    '已完成': 'color:#86efac',
    '已归档': 'color:#94a3b8'
  };
  const riskColors = {
    'rl-crit': 'color:#fca5a5',
    'rl-high': 'color:#fcd34d',
    'rl-med': 'color:#93c5fd',
    'rl-low': 'color:#86efac'
  };
  const rows = getFilteredArchives();
  document.getElementById('archBody').innerHTML = rows.length
    ? rows.map(item => `
      <tr class="${state.selectedArchiveIds.has(item.id) ? 'selected' : ''}" onclick="selectArchRow(${item.id})">
        <td style="font-family:var(--mono);font-size:11px;color:var(--text3)">${escapeHtml(item.code || '--')}</td>
        <td style="font-weight:500">${escapeHtml(item.building_name || '--')}</td>
        <td style="color:var(--text2)">${escapeHtml(formatDate(item.date))}</td>
        <td style="font-family:var(--mono);text-align:center">${Number(item.defect_count || 0)}</td>
        <td><span style="font-size:11px;padding:2px 8px;border-radius:4px;background:rgba(255,255,255,0.05);${riskColors[riskClass(item.risk_level)] || ''}">● ${escapeHtml(item.risk_level || '未知')}</span></td>
        <td style="font-family:var(--mono);${Number(item.ai_confidence || 0) >= 85 ? 'color:#ef4444' : Number(item.ai_confidence || 0) >= 70 ? 'color:#f59e0b' : 'color:#22c55e'}">${formatPercent(item.ai_confidence)}</td>
        <td><span style="${statusColors[item.status] || ''};font-size:11px">${escapeHtml(item.status || '--')}</span></td>
        <td class="arch-row-actions">
          <div class="arch-row-actions-inner">
            <button type="button" class="recommend-btn" onclick="event.stopPropagation();openArchiveDetail(${item.id})">详情</button>
            <button type="button" class="recommend-btn" onclick="event.stopPropagation();selectArchiveForExport(${item.id})">导出</button>
          </div>
        </td>
      </tr>`).join('')
    : `
      <tr>
        <td colspan="8" style="padding:18px;text-align:center;color:var(--text3)">
          当前筛选条件下没有归档记录。
        </td>
      </tr>`;
  renderDataKpis();
}

function selectArchRow(id) {
  state.selectedArchiveIds = new Set([id]);
  renderArchives();
  const selected = state.archives.find(item => item.id === id);
  showToast('📄', `${selected?.code || id} 已选中`);
}

function selectArchiveForExport(id) {
  state.selectedArchiveIds = new Set([id]);
  renderArchives();
  openExportPanel();
  showToast('📤', '已预选当前巡检记录');
}

function openArchiveDetail(id) {
  const item = state.archives.find(record => record.id === id);
  if (!item) return;
  showToast('📄', `${item.code} · ${item.building_name} · 风险等级 ${item.risk_level || '未知'}`);
}

function filterArchive(value) {
  state.archFilterText = value;
  renderArchives();
}

function archFilter(btn, filter) {
  document.querySelectorAll('.arch-toolbar .wo-filter-btn').forEach(button => button.classList.remove('active'));
  btn.classList.add('active');
  state.archRiskFilter = filter;
  renderArchives();
}

function sortArch(column) {
  state.archSortDir = state.archSortCol === column ? -state.archSortDir : -1;
  state.archSortCol = column;
  renderArchives();
}

function setChartTab(el, tab) {
  el.closest('.chart-tabs').querySelectorAll('.chart-tab').forEach(node => node.classList.remove('active'));
  el.classList.add('active');
  showToast('📊', tab === 'monthly' ? '已切换为月度视图' : '已切换为周度视图');
}

function openExportPanel() {
  document.getElementById('exportProgress').classList.remove('show');
  document.getElementById('exportBtnArea').style.display = '';
}

function selectFmt(btn) {
  btn.closest('.export-fmt-grid').querySelectorAll('.export-fmt-btn').forEach(node => node.classList.remove('selected'));
  btn.classList.add('selected');
}

function renderExportProgress(progress, labelText) {
  document.getElementById('expProgFill').style.width = `${progress}%`;
  document.getElementById('expProgPct').textContent = `${Math.round(progress)}%`;
  document.getElementById('expProgLabel').textContent = labelText;
  const stepsNode = document.getElementById('expProgSteps');
  if (!stepsNode.innerHTML.trim()) {
    stepsNode.innerHTML = exportSteps.map((step, index) => `
      <div class="exp-step" id="expstep${index}">
        <span class="exp-step-dot"></span>${step}
      </div>`).join('');
  }
  const activeIndex = Math.min(exportSteps.length - 1, Math.floor(progress / (100 / exportSteps.length)));
  exportSteps.forEach((_step, index) => {
    const node = document.getElementById(`expstep${index}`);
    if (!node) return;
    if (index < activeIndex || progress >= 100) node.className = 'exp-step done';
    else if (index === activeIndex) node.className = 'exp-step active';
    else node.className = 'exp-step';
  });
}

function getExportInspectionIds() {
  const scope = document.querySelector('input[name="exportScope"]:checked')?.value || 'filtered';
  if (scope === 'selected') return Array.from(state.selectedArchiveIds);
  if (scope === 'all') return state.archives.map(item => item.id);
  return getFilteredArchives().map(item => item.id);
}

async function downloadExport(jobId) {
  const response = await apiRequest(`/api/export/download/${jobId}`, {}, true);
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const filenameMatch = disposition.match(/filename="?([^"]+)"?/i);
  const filename = filenameMatch?.[1] || `report_${jobId}`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function startExport() {
  const inspectionIds = getExportInspectionIds();
  if (!inspectionIds.length) {
    showToast('⚠️', '当前没有可导出的巡检记录');
    return;
  }
  let format = document.querySelector('.export-fmt-btn.selected')?.dataset.fmt || 'pdf';
  if (format === 'word') {
    showToast('📄', '后端暂不支持 Word 导出，已自动切换为 PDF');
    format = 'pdf';
  }
  document.getElementById('exportBtnArea').style.display = 'none';
  document.getElementById('exportProgress').classList.add('show');
  renderExportProgress(0, '正在提交导出任务...');
  try {
    const job = await apiRequest('/api/export/request', {
      method: 'POST',
      body: {
        format,
        inspection_ids: inspectionIds,
        include_images: false,
        include_risk_matrix: true
      }
    });
    if (state.exportTimer) clearInterval(state.exportTimer);
    state.exportTimer = setInterval(async () => {
      try {
        const status = await apiRequest(`/api/export/status/${job.job_id}`);
        renderExportProgress(status.progress || 0, status.step || '正在生成报告...');
        if (status.status === 'done') {
          clearInterval(state.exportTimer);
          state.exportTimer = null;
          renderExportProgress(100, '导出完成');
          await downloadExport(job.job_id);
          showToast('📫', '报告已生成并开始下载');
          document.getElementById('exportBtnArea').style.display = '';
          setTimeout(() => document.getElementById('exportProgress').classList.remove('show'), 600);
        }
        if (status.status === 'error') {
          clearInterval(state.exportTimer);
          state.exportTimer = null;
          document.getElementById('exportBtnArea').style.display = '';
          showToast('⚠️', status.step || '导出失败');
        }
      } catch (error) {
        clearInterval(state.exportTimer);
        state.exportTimer = null;
        document.getElementById('exportBtnArea').style.display = '';
        showToast('⚠️', error.message || '导出状态轮询失败');
      }
    }, 800);
  } catch (error) {
    document.getElementById('exportBtnArea').style.display = '';
    showToast('⚠️', error.message || '导出任务提交失败');
  }
}

function toggleNotifPanel() {
  document.getElementById('notifPanel').classList.toggle('open');
}

document.addEventListener('click', event => {
  const panel = document.getElementById('notifPanel');
  const bell = document.getElementById('notifBell');
  if (panel.classList.contains('open') && !panel.contains(event.target) && !bell.contains(event.target)) {
    panel.classList.remove('open');
  }
});

function renderNotifications() {
  const unreadCount = state.notifications.filter(item => !item.is_read).length;
  const countNode = document.getElementById('notifCount');
  const badgeNode = document.getElementById('unreadBadge');
  countNode.textContent = unreadCount;
  countNode.classList.toggle('zero', unreadCount === 0);
  badgeNode.textContent = unreadCount ? `${unreadCount}条未读` : '全部已读';
  badgeNode.style.background = unreadCount ? 'rgba(239,68,68,0.15)' : 'rgba(34,197,94,0.1)';
  badgeNode.style.color = unreadCount ? '#fca5a5' : 'var(--green)';
  const listNode = document.getElementById('notifList');
  if (!state.notifications.length) {
    listNode.innerHTML = `
      <div class="notif-item">
        <div class="notif-body">
          <div class="notif-text">暂无通知</div>
          <div class="notif-meta"><span>后端当前没有返回通知数据</span></div>
        </div>
      </div>`;
    return;
  }
  listNode.innerHTML = state.notifications.map(item => {
    const meta = notificationMeta(item.type);
    return `
      <div class="notif-item ${item.is_read ? '' : 'unread'}" id="notif${item.id}">
        <div class="notif-dot-wrap"><div class="notif-dot ${meta.dot}"></div></div>
        <div class="notif-body">
          <div class="notif-text"><b>${escapeHtml(item.title || '系统通知')}</b>${item.body ? ` · ${escapeHtml(item.body)}` : ''}</div>
          <div class="notif-meta"><span>${escapeHtml(formatDateTime(item.created_at))}</span><span>${escapeHtml(item.type || 'system')}</span></div>
        </div>
        <button class="notif-act" onclick="openNotification(${item.id}, '${meta.page}')">${meta.action}</button>
      </div>`;
  }).join('');
}

async function openNotification(id, page) {
  const target = state.notifications.find(item => item.id === id);
  if (target && !target.is_read) {
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH' });
      target.is_read = 1;
      renderNotifications();
    } catch (_error) {}
  }
  document.getElementById('notifPanel').classList.remove('open');
  switchPage(page || 'dashboard');
}

async function markAllRead() {
  try {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    state.notifications = state.notifications.map(item => ({ ...item, is_read: 1 }));
    renderNotifications();
    showToast('✅', '所有通知已标记为已读');
  } catch (error) {
    showToast('⚠️', error.message || '标记通知失败');
  }
}

async function createWorkorderFromAlert(defectId) {
  const existing = state.workorders.find(item => item.defect_id === defectId);
  if (existing) {
    state.selectedWorkorderId = existing.id;
    switchPage('workorder');
    renderWorkorders();
    showToast('📋', '该缺陷已有工单，已跳转查看');
    return;
  }
  const defect = state.defectLookup.get(defectId);
  try {
    await apiRequest('/api/workorders', {
      method: 'POST',
      body: {
        defect_id: defectId,
        type: `${defect?.type || '缺陷'}处置`,
        priority: defect?.severity === '高' ? '高' : '中',
        notes: defect?.location ? `告警位置：${defect.location}` : ''
      }
    });
    showToast('📋', '维修工单已创建');
    await Promise.allSettled([loadWorkorderData(), loadDashboardData(), loadNotificationData()]);
    switchPage('workorder');
  } catch (error) {
    showToast('⚠️', error.message || '创建工单失败');
  }
}

async function createWorkorderFromCurrentDefect() {
  const defect = getSelectedDefect();
  if (!defect) {
    showToast('⚠️', '当前没有可生成工单的缺陷');
    return;
  }
  document.getElementById('repairModal').classList.remove('open');
  await createWorkorderFromAlert(defect.id);
}

async function openInspectionByDefect(defectId) {
  try {
    const defect = await apiRequest(`/api/defects/${defectId}`);
    await loadInspection(defect.inspection_id, defectId);
    switchPage('inspection');
  } catch (error) {
    showToast('⚠️', error.message || '加载巡检详情失败');
  }
}

async function loadInspection(inspectionId, preferredDefectId) {
  if (!inspectionId) {
    state.latestInspection = null;
    renderInspection();
    return;
  }
  const detail = await apiRequest(`/api/inspections/${inspectionId}`);
  state.latestInspection = detail;
  state.selectedDefectIndex = preferredDefectId ? detail.defects.findIndex(defect => defect.id === preferredDefectId) : 0;
  if (state.selectedDefectIndex < 0) state.selectedDefectIndex = 0;
  renderInspection();
}

async function loadDashboardData() {
  const [stats, alerts, tasks, activity] = await Promise.all([
    apiRequest('/api/dashboard/stats'),
    apiRequest('/api/dashboard/alerts'),
    apiRequest('/api/dashboard/recent-tasks'),
    apiRequest('/api/dashboard/activity')
  ]);
  state.dashboardStats = stats;
  state.dashboardAlerts = alerts || [];
  state.recentTasks = tasks || [];
  state.activityLogs = activity || [];
  renderDashboard();
}

async function loadBuildingData() {
  state.buildings = await apiRequest('/api/inspections/buildings');
  return state.buildings;
}

async function loadDefectData() {
  state.allDefects = await apiRequest('/api/defects');
  state.defectLookup = new Map(state.allDefects.map(item => [item.id, item]));
  if (state.risks.length) renderRiskList();
}

async function loadRiskData() {
  state.risks = await apiRequest('/api/risks');
  renderRiskList();
}

async function loadWorkorderData() {
  const [stats, workorders] = await Promise.all([
    apiRequest('/api/workorders/stats'),
    apiRequest('/api/workorders')
  ]);
  state.workorderStats = stats;
  state.workorders = workorders.items || [];
  renderWorkorders();
}

async function loadArchiveData() {
  const archiveResponse = await apiRequest('/api/archives?page_size=100');
  state.archives = archiveResponse.items || [];
  renderArchives();
}

async function loadNotificationData() {
  const notificationResponse = await apiRequest('/api/notifications');
  state.notifications = notificationResponse.items || [];
  renderNotifications();
}

async function loadLatestInspection() {
  const inspectionList = await apiRequest('/api/inspections?page_size=1');
  const latest = inspectionList.items?.[0];
  if (latest) await loadInspection(latest.id);
  else {
    state.latestInspection = null;
    renderInspection();
  }
}

async function initializeAppData() {
  const results = await Promise.allSettled([
    loadBuildingData(),
    loadDashboardData(),
    loadDefectData(),
    loadWorkorderData(),
    loadArchiveData(),
    loadNotificationData(),
    loadLatestInspection(),
    loadRiskData()
  ]);
  renderDataKpis();
  if (results.some(result => result.status === 'rejected')) {
    showToast('⚠️', '部分数据加载失败，请确认后端已经启动');
  }
}

async function doLogin() {
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value.trim();
  const button = document.getElementById('loginBtn');
  hideLoginError();
  button.classList.add('loading');
  try {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { username, password }
    });
    setSession(data.access_token, data.user);
    setLoggedInUser(data.user.name, data.user.role);
    const rememberEl = document.getElementById('rememberUser');
    if (rememberEl?.checked) localStorage.setItem(STORAGE_KEYS.rememberedUser, username);
    else localStorage.removeItem(STORAGE_KEYS.rememberedUser);
    document.getElementById('loginScreen').classList.add('hidden'); refreshAiStatus();
    showToast('👋', `欢迎回来，${data.user.name}！`);
    await initializeAppData();
  } catch (error) {
    showLoginError(error.message || '账号或密码错误，请重试');
  } finally {
    button.classList.remove('loading');
  }
}

function quickLogin(username) {
  document.getElementById('loginUser').value = username;
  document.getElementById('loginPass').value = accounts[username]?.pass || '';
  doLogin();
}

async function doLogout() {
  try {
    if (state.token) await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch (_error) {}
  clearSession(true);
  hideLoginError();
  showToast('👋', '已安全退出登录');
}

async function restoreSession() {
  if (!state.token) return false;
  try {
    const user = await apiRequest('/api/auth/me');
    state.user = { username: user.sub, name: user.name, role: user.role };
    setLoggedInUser(state.user.name, state.user.role);
    document.getElementById('loginScreen').classList.add('hidden'); refreshAiStatus();
    await initializeAppData();
    return true;
  } catch (_error) {
    clearSession(true);
    return false;
  }
}

function initLoginParticles() {
  const container = document.getElementById('loginParticles');
  if (!container || container.childElementCount) return;
  const colors = ['rgba(59,130,246,', 'rgba(6,182,212,', 'rgba(139,92,246,'];
  for (let index = 0; index < 18; index += 1) {
    const particle = document.createElement('div');
    particle.className = 'particle';
    const size = Math.random() * 4 + 2;
    const color = colors[Math.floor(Math.random() * colors.length)];
    particle.style.cssText = `
      width:${size}px; height:${size}px;
      left:${Math.random() * 100}%;
      top:${60 + Math.random() * 40}%;
      background:${color}0.6);
      --dur:${6 + Math.random() * 8}s;
      --delay:${Math.random() * 6}s;
    `;
    container.appendChild(particle);
  }
}

function initRememberedUser() {
  const remembered = localStorage.getItem(STORAGE_KEYS.rememberedUser);
  if (remembered) {
    document.getElementById('loginUser').value = remembered;
    const rememberEl = document.getElementById('rememberUser');
    if (rememberEl) rememberEl.checked = true;
  }
}

function initOverrides() {
  const repairPrimaryButton = document.querySelector('#repairModal .modal-btn-primary');
  if (repairPrimaryButton) repairPrimaryButton.onclick = () => createWorkorderFromCurrentDefect();
  const uploadPrimaryButton = document.querySelector('#modal .modal-btn-primary');
  if (uploadPrimaryButton) uploadPrimaryButton.onclick = () => submitUploadData();
}

updateClock();
setInterval(updateClock, 1000);
async function refreshAiStatus() {
  try {
    if (!state.token) return;
    const ai = await apiRequest('/api/defects/ai/status');
    const el = document.getElementById('aiTokensVal');
    const ver = document.getElementById('aiModelVer');
    if (el) el.textContent = (ai.total_tokens || 0).toLocaleString();
    if (ver && ai.model) ver.textContent = ai.model.replace('qwen:', '') || 'v1.0';
  } catch(e){console.error([AI],e)}
}
setInterval(refreshAiStatus, 15000);

initLoginParticles();
initRememberedUser();
initOverrides();
restoreSession().then(restored => {
  if (!restored) document.getElementById('loginScreen').classList.remove('hidden');
});
