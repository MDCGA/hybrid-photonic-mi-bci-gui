const params = new URLSearchParams(window.location.search);
const explicitApiBase = normalizeApiBase(params.get("api"));
const explicitDataset = normalizeDatasetKey(params.get("dataset"));
const CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_DATASET = "bciciv_1_asc";
const DEFAULT_API_BASES = [
  "http://localhost:8000",
  "http://127.0.0.1:8000",
  "http://host.docker.internal:8000",
  "http://localhost:7000",
];
const CHANNEL_COLORS = ["#22d3c5", "#53a9ff", "#8b7cf6", "#d879f5", "#f06d9f", "#f58a62", "#f5bb62", "#9fd36d"];
const apiCandidates = buildApiCandidates();
let API_BASE = apiCandidates[0];
persistApiBase(API_BASE);

const stageNames = {
  window: ["EEG 窗口输入", "读取所选真实运动想象脑电窗口"],
  fbcsp: ["FBCSP 特征提取", "滤波器组、空间投影与对数方差"],
  standardize: ["特征标准化", "标准化选出的 32 维在线特征"],
  embedding: ["紧凑 MLP 编码", "生成 32 维运动想象嵌入"],
  photonic_scan: ["光子经验库扫描", "Top-K 候选头执行量化 tile 扫描"],
  decision: ["融合与决策", "概率融合与拒识判断"],
};

const labelMap = { left: "左手", right: "右手", foot: "脚", reject: "拒识" };
const state = {
  metadata: null,
  dataset: explicitDataset || normalizeDatasetKey(localStorage.getItem("bci-demo-dataset")) || DEFAULT_DATASET,
  source: null,
  running: false,
  signal: null,
  animationFrame: null,
};

const elements = {
  connectionDot: document.querySelector("#connectionDot"),
  connectionText: document.querySelector("#connectionText"),
  apiAddress: document.querySelector("#apiAddress"),
  datasetValue: document.querySelector("#datasetValue"),
  trialValue: document.querySelector("#trialValue"),
  backendValue: document.querySelector("#backendValue"),
  startButton: document.querySelector("#startButton"),
  datasetSelect: document.querySelector("#datasetSelect"),
  subjectSelect: document.querySelector("#subjectSelect"),
  evaluationIndex: document.querySelector("#evaluationIndex"),
  pipeline: document.querySelector("#pipeline"),
  runState: document.querySelector("#runState"),
  eventLog: document.querySelector("#eventLog"),
  clearLogButton: document.querySelector("#clearLogButton"),
  signalCanvas: document.querySelector("#signalCanvas"),
  signalPlaceholder: document.querySelector("#signalPlaceholder"),
  channelLegend: document.querySelector("#channelLegend"),
  spectrumCanvas: document.querySelector("#spectrumCanvas"),
  spectrumPlaceholder: document.querySelector("#spectrumPlaceholder"),
  spectrumLegend: document.querySelector("#spectrumLegend"),
  spectrumTitle: document.querySelector("#spectrumTitle"),
  spectrumAxisEnd: document.querySelector("#spectrumAxisEnd"),
  decisionCard: document.querySelector("#decisionCard"),
  decisionSymbol: document.querySelector("#decisionSymbol"),
  decisionValue: document.querySelector("#decisionValue"),
  decisionSubtext: document.querySelector("#decisionSubtext"),
  confidenceValue: document.querySelector("#confidenceValue"),
  latencyValue: document.querySelector("#latencyValue"),
  tileValue: document.querySelector("#tileValue"),
  probabilityBars: document.querySelector("#probabilityBars"),
  truthValue: document.querySelector("#truthValue"),
  rejectionValue: document.querySelector("#rejectionValue"),
  precisionGrid: document.querySelector("#precisionGrid"),
  dataNotice: document.querySelector("#dataNotice"),
  personalizationSummary: document.querySelector("#personalizationSummary"),
  signalTitle: document.querySelector("#signalTitle"),
  axisWindowText: document.querySelector("#axisWindowText"),
  axisEnd: document.querySelector("#axisEnd"),
};

elements.apiAddress.textContent = API_BASE;
elements.startButton.addEventListener("click", startInference);
elements.datasetSelect.addEventListener("change", () => {
  resetSignalViews();
  loadMetadata(null, false, elements.datasetSelect.value);
});
elements.subjectSelect.addEventListener("change", () => {
  resetSignalViews();
  loadMetadata(elements.subjectSelect.value, false, state.dataset);
});
elements.clearLogButton.addEventListener("click", () => { elements.eventLog.innerHTML = ""; });
window.addEventListener("resize", () => state.signal && drawSignalViews(state.signal, 1));

initialize();

async function initialize() {
  await loadMetadata(null, true, state.dataset);
}

async function loadMetadata(subject, initial = false, dataset = state.dataset) {
  try {
    elements.startButton.disabled = true;
    const selectedDataset = normalizeDatasetKey(dataset) || DEFAULT_DATASET;
    const { metadata, apiBase } = await fetchMetadataWithFallback(selectedDataset, subject);
    if (apiBase !== API_BASE) {
      API_BASE = apiBase;
      elements.apiAddress.textContent = API_BASE;
      persistApiBase(API_BASE);
      logEvent(`自动切换后端地址：${API_BASE}`);
    }
    state.metadata = metadata;
    state.dataset = metadata.dataset_key || selectedDataset;
    persistDataset(state.dataset);
    renderMetadata(state.metadata);
    setConnection(true, "推理服务已连接");
    elements.startButton.disabled = false;
    logEvent(
      initial
        ? "后端服务就绪，可开始单窗口推理"
        : `已切换到 ${metadata.dataset_label || metadata.dataset} / 受试者 ${metadata.subject_label || metadata.subject}`
    );
  } catch (error) {
    setConnection(false, "无法连接推理服务");
    elements.startButton.disabled = true;
    elements.runState.textContent = "请先启动 Docker 后端";
    logEvent(`连接失败：${error.message}`);
  }
}

async function fetchMetadataWithFallback(dataset, subject) {
  const targets = explicitApiBase ? [explicitApiBase] : apiCandidates;
  let lastError = new Error("后端服务不可达");
  const query = new URLSearchParams();
  query.set("dataset", dataset || DEFAULT_DATASET);
  if (subject) query.set("subject", subject);
  for (const apiBase of targets) {
    try {
      const response = await fetchWithTimeout(
        `${apiBase}/api/demo?${query.toString()}`,
        { cache: "no-store" },
        CONNECT_TIMEOUT_MS
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const metadata = await response.json();
      return { metadata, apiBase };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(`连接超时（>${timeoutMs} ms）`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function buildApiCandidates() {
  if (explicitApiBase) return [explicitApiBase];
  const savedApiBase = normalizeApiBase(localStorage.getItem("bci-demo-api"));
  const candidates = [];
  if (savedApiBase) candidates.push(savedApiBase);
  DEFAULT_API_BASES.forEach(base => {
    if (!candidates.includes(base)) candidates.push(base);
  });
  return candidates;
}

function normalizeApiBase(value) {
  return (value || "").trim().replace(/\/$/, "");
}

function normalizeDatasetKey(value) {
  const normalized = (value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalized) return "";
  const compact = normalized.replaceAll("_", "");
  const aliases = {
    "1": "bciciv_1_asc",
    dataset1: "bciciv_1_asc",
    bciciv: "bciciv_1_asc",
    bciciv1: "bciciv_1_asc",
    bciciv_1: "bciciv_1_asc",
    bciciv1asc: "bciciv_1_asc",
    bciciv_1_asc: "bciciv_1_asc",
    "2": "bnci2014_004",
    dataset2: "bnci2014_004",
    bnci: "bnci2014_004",
    bnci004: "bnci2014_004",
    bnci2014_004: "bnci2014_004",
    bnci2014004: "bnci2014_004",
    bciciv2b: "bnci2014_004",
    bciciv_2b: "bnci2014_004",
    "2b": "bnci2014_004",
  };
  return aliases[normalized] || aliases[compact] || normalized;
}

function persistApiBase(value) {
  if (value) localStorage.setItem("bci-demo-api", value);
}

function persistDataset(value) {
  if (value) localStorage.setItem("bci-demo-dataset", value);
}

function renderMetadata(metadata) {
  renderDatasetOptions(metadata);
  renderSubjectOptions(metadata);
  renderProbabilityRows(metadata.command_class_names || []);
  const subjectText = metadata.subject_label || metadata.subject;
  elements.datasetValue.textContent = `${metadata.dataset_label || metadata.dataset} / 受试者 ${subjectText}`;
  elements.trialValue.textContent = `测试窗口 #1 / ${metadata.evaluation_count}`;
  elements.backendValue.textContent = metadata.backend;
  elements.personalizationSummary.textContent = metadata.training_summary && metadata.calibration_summary
    ? `${metadata.training_summary} · ${metadata.calibration_summary}`
    : `基础训练：${metadata.training_subjects.join("、")} · 个体校准：${subjectText}（${metadata.calibration_windows} 个窗口）`;
  elements.datasetSelect.value = metadata.dataset_key;
  elements.subjectSelect.value = metadata.subject;
  elements.evaluationIndex.max = String(metadata.evaluation_count);
  elements.evaluationIndex.value = String((metadata.default_evaluation_index || 0) + 1);
  const duration = metadata.window_seconds[1] - metadata.window_seconds[0];
  const channelNames = metadata.channel_names || [];
  const spectrumMaxHz = Math.min(40, metadata.sample_rate_hz / 2);
  elements.signalTitle.textContent = `${metadata.dataset} 评估窗口 · 全部 ${channelNames.length} 路模型输入 EEG`;
  elements.spectrumTitle.textContent = `${metadata.dataset} · 全部 ${channelNames.length} 路 EEG 叠加频谱`;
  elements.spectrumAxisEnd.textContent = `${spectrumMaxHz.toFixed(0)} Hz`;
  renderChannelLegends(channelNames);
  elements.axisWindowText.textContent = `真实运动想象窗口 · ${duration.toFixed(1)} s · 通道归一化显示`;
  elements.axisEnd.textContent = `${duration.toFixed(1)} s`;
  elements.pipeline.innerHTML = metadata.stages.map((stage, index) => {
    const [title, description] = stageNames[stage.id] || [stage.title, stage.description];
    return `<div class="stage" data-stage="${stage.id}">
      <div class="stage-index">${String(index + 1).padStart(2, "0")}</div>
      <h4>${title}</h4><p>${description}</p>
      <div class="stage-metric"><span class="metric-time">等待执行</span><span class="metric-tiles"></span></div>
    </div>`;
  }).join("");
  elements.runState.textContent = metadata.runtime_ready
    ? `受试者 ${subjectText} 的个体化运行时已就绪`
    : `受试者 ${subjectText} 首次推理时将准备个体化运行时`;
}

function renderDatasetOptions(metadata) {
  const datasets = metadata.datasets || [{ key: metadata.dataset_key, label: metadata.dataset_label || metadata.dataset }];
  const signature = datasets.map(item => `${item.key}:${item.label}:${item.available}`).join("|");
  if (elements.datasetSelect.dataset.signature !== signature) {
    elements.datasetSelect.innerHTML = datasets
      .map(item => `<option value="${escapeHtml(item.key)}"${item.available === false ? " disabled" : ""}>${escapeHtml(item.label || item.name || item.key)}</option>`)
      .join("");
    elements.datasetSelect.dataset.signature = signature;
  }
}

function renderSubjectOptions(metadata) {
  const subjects = metadata.subjects || [];
  const signature = `${metadata.dataset_key}:${subjects.join("|")}`;
  if (elements.subjectSelect.dataset.signature !== signature) {
    elements.subjectSelect.innerHTML = subjects
      .map(subject => `<option value="${escapeHtml(subject)}">${escapeHtml(formatSubjectLabel(metadata.dataset_key, subject))}</option>`)
      .join("");
    elements.subjectSelect.dataset.signature = signature;
  }
}

function renderProbabilityRows(classNames) {
  const names = classNames.length ? classNames : ["left", "right", "foot"];
  elements.probabilityBars.innerHTML = names.map(name => `
    <div class="prob-row" data-label="${escapeHtml(name)}">
      <span>${escapeHtml(labelMap[name] || name)}</span><div><i style="width:0%"></i></div><b>—</b>
    </div>`).join("");
}

function startInference() {
  if (state.running) return;
  resetRun();
  state.running = true;
  elements.startButton.disabled = true;
  elements.startButton.querySelector("span:last-child").textContent = "推理进行中";
  elements.runState.textContent = state.metadata.runtime_ready
    ? "在线流水线正在执行"
    : `正在首次准备受试者 ${state.metadata.subject_label || state.metadata.subject} 的个体化运行时`;
  logEvent("发起单窗口推理请求");

  const selectedWindow = Number(elements.evaluationIndex.value);
  const evaluationIndex = selectedWindow - 1;
  const subject = elements.subjectSelect.value;
  const query = new URLSearchParams({
    dataset: state.metadata.dataset_key || state.dataset,
    subject,
    evaluation_index: String(evaluationIndex),
  });
  const source = new EventSource(`${API_BASE}/api/inference/stream?${query.toString()}`);
  state.source = source;
  bindStreamEvent(source, "run_started", handleRunStarted);
  bindStreamEvent(source, "stage_started", handleStageStarted);
  bindStreamEvent(source, "stage_completed", handleStageCompleted);
  bindStreamEvent(source, "run_completed", handleRunCompleted);
  bindStreamEvent(source, "run_failed", handleRunFailed);
  source.onerror = () => {
    if (!state.running) return;
    logEvent("事件流意外中断");
    finishRun("推理流中断");
  };
}

function bindStreamEvent(source, eventName, handler) {
  source.addEventListener(eventName, event => {
    let payload;
    try {
      payload = parseSsePayload(event.data);
    } catch (error) {
      logEvent(`${eventName} 数据格式异常：${error.message}`);
      finishRun("后端返回了非标准 JSON 数据");
      return;
    }
    handler(payload);
  });
}

function parseSsePayload(rawData) {
  try {
    return JSON.parse(rawData);
  } catch {
    // Backends may emit NaN/Infinity, which is not valid JSON for JSON.parse.
    const sanitized = rawData
      .replace(/\b-?Infinity\b/g, "null")
      .replace(/\bNaN\b/g, "null");
    return JSON.parse(sanitized);
  }
}

function handleRunStarted(payload) {
  elements.truthValue.textContent = labelMap[payload.run.true_label] || payload.run.true_label;
  elements.trialValue.textContent = `测试窗口 #${payload.run.evaluation_index + 1} / ${state.metadata.evaluation_count}`;
  logEvent(`载入 ${payload.run.dataset_label || payload.run.dataset} / 受试者 ${payload.run.subject_label || payload.run.subject} 的测试窗口 #${payload.run.evaluation_index + 1}`);
}

function handleStageStarted(payload) {
  const stage = payload.stage;
  const element = document.querySelector(`[data-stage="${stage.id}"]`);
  element?.classList.add("running");
  const title = stageNames[stage.id]?.[0] || stage.title;
  elements.runState.textContent = `正在执行：${title}`;
  logEvent(`${title} · 开始`);
  if (stage.signal) {
    state.signal = stage.signal;
    elements.signalPlaceholder.style.display = "none";
    elements.spectrumPlaceholder.style.display = stage.signal.spectrum ? "none" : "";
    renderChannelLegends(stage.signal.channels.map(channel => channel.name));
    animateSignal(stage.signal);
    elements.axisWindowText.textContent = `真实运动想象窗口 · ${stage.signal.duration_seconds.toFixed(1)} s · 通道归一化显示`;
    elements.axisEnd.textContent = `${stage.signal.duration_seconds.toFixed(1)} s`;
  }
}

function handleStageCompleted(payload) {
  const stage = payload.stage;
  const element = document.querySelector(`[data-stage="${stage.id}"]`);
  element?.classList.remove("running");
  element?.classList.add("completed");
  if (element) {
    const time = element.querySelector(".metric-time");
    const tiles = element.querySelector(".metric-tiles");
    time.textContent = stage.duration_ms == null ? "完成" : formatDuration(stage.duration_ms);
    tiles.textContent = stage.tile_count == null ? "" : `${formatNumber(stage.tile_count)} tile`;
  }
  if (stage.precision) renderPrecision(stage.precision);
  const title = stageNames[stage.id]?.[0] || stage.title;
  logEvent(`${title} · 完成${stage.duration_ms == null ? "" : `（${formatDuration(stage.duration_ms)}）`}`);
}

function handleRunCompleted(payload) {
  const result = payload.result;
  const translated = labelMap[result.predicted_label] || result.predicted_label;
  const confidence = toFiniteNumber(result.confidence);
  const rejectionThreshold = toFiniteNumber(result.reject_threshold);
  const onlineTotalMs = toFiniteNumber(result.online_total_ms);
  const tileCount = toFiniteNumber(result.tile_count);
  elements.decisionCard.classList.remove("idle");
  elements.decisionCard.classList.add("success");
  elements.decisionSymbol.textContent = result.predicted_label === "left" ? "←" : result.predicted_label === "right" ? "→" : "●";
  elements.decisionValue.textContent = translated;
  const rejectionThresholdText = rejectionThreshold == null ? "—" : `${(rejectionThreshold * 100).toFixed(2)}%`;
  elements.decisionSubtext.textContent = result.rejected
    ? `触发拒识（置信度阈值 ${rejectionThresholdText}）`
    : `通过拒识判断（置信度阈值 ${rejectionThresholdText}）`;
  elements.confidenceValue.textContent = confidence == null ? "—" : `${(confidence * 100).toFixed(2)}%`;
  elements.latencyValue.textContent = onlineTotalMs == null ? "—" : formatDuration(onlineTotalMs);
  elements.tileValue.textContent = tileCount == null ? "—" : formatNumber(tileCount);
  elements.rejectionValue.textContent = result.rejected ? "拒识" : "通过";
  elements.rejectionValue.className = result.rejected ? "rejected" : "accepted";
  elements.dataNotice.textContent = result.notice;
  renderProbabilities(result.probabilities);
  elements.runState.textContent = "单窗口推理完成";
  state.metadata.runtime_ready = true;
  logEvent(`输出指令：${translated}，置信度 ${confidence == null ? "不可用" : `${(confidence * 100).toFixed(2)}%`}`);
  finishRun();
}

function handleRunFailed(payload) {
  logEvent(`${payload.error}：${payload.detail}`);
  elements.decisionValue.textContent = "推理失败";
  elements.decisionSubtext.textContent = payload.detail;
  finishRun("后端推理执行失败");
}

function finishRun(message) {
  state.running = false;
  state.source?.close();
  state.source = null;
  elements.startButton.disabled = false;
  elements.startButton.querySelector("span:last-child").textContent = "再次运行";
  if (message) elements.runState.textContent = message;
}

function resetRun() {
  document.querySelectorAll(".stage").forEach(stage => {
    stage.classList.remove("running", "completed");
    stage.querySelector(".metric-time").textContent = "等待执行";
    stage.querySelector(".metric-tiles").textContent = "";
  });
  elements.decisionCard.classList.remove("success");
  elements.decisionCard.classList.add("idle");
  elements.decisionSymbol.textContent = "⌁";
  elements.decisionValue.textContent = "推理中";
  elements.decisionSubtext.textContent = "正在处理当前脑电窗口";
  elements.confidenceValue.textContent = "—";
  elements.latencyValue.textContent = "—";
  elements.tileValue.textContent = "—";
  elements.truthValue.textContent = "—";
  elements.rejectionValue.textContent = "—";
  elements.rejectionValue.className = "";
  elements.probabilityBars.querySelectorAll("i").forEach(bar => { bar.style.width = "0%"; });
  elements.probabilityBars.querySelectorAll("b").forEach(value => { value.textContent = "—"; });
  elements.precisionGrid.innerHTML = '<div class="empty-state">光子扫描阶段将显示精度策略</div>';
}

function renderProbabilities(probabilities) {
  let rows = [...elements.probabilityBars.querySelectorAll(".prob-row")];
  if (rows.length !== probabilities.length) {
    renderProbabilityRows(probabilities.map(probability => probability.label));
    rows = [...elements.probabilityBars.querySelectorAll(".prob-row")];
  }
  probabilities.forEach((probability, index) => {
    const row = rows[index];
    if (!row) return;
    row.querySelector("span").textContent = labelMap[probability.label] || probability.label;
    const value = toFiniteNumber(probability.value);
    if (value == null) {
      row.querySelector("i").style.width = "0%";
      row.querySelector("b").textContent = "—";
      return;
    }
    row.querySelector("i").style.width = `${Math.max(1, value * 100)}%`;
    row.querySelector("b").textContent = `${(value * 100).toFixed(1)}%`;
  });
}

function renderPrecision(items) {
  elements.precisionGrid.innerHTML = items.slice(0, 6).map(item => `
    <div class="precision-item">
      <span title="${item.policy}">${item.policy.replaceAll("_", " ")}</span>
      <strong>${item.bits}-bit</strong>
      <small>${item.escalations} 次升级 · 最大误差 ${item.max_shadow_error}</small>
    </div>`).join("");
}

function animateSignal(signal) {
  if (state.animationFrame) cancelAnimationFrame(state.animationFrame);
  const startedAt = performance.now();
  const duration = 850;
  const frame = now => {
    const progress = Math.min((now - startedAt) / duration, 1);
    drawSignalViews(signal, 1 - Math.pow(1 - progress, 3));
    if (progress < 1) state.animationFrame = requestAnimationFrame(frame);
    else state.animationFrame = null;
  };
  state.animationFrame = requestAnimationFrame(frame);
}

function drawSignalViews(signal, progress = 1) {
  drawSignal(signal, progress);
  if (signal.spectrum) drawSpectrum(signal.spectrum, progress);
}

function drawSignal(signal, progress = 1) {
  const canvas = elements.signalCanvas;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);
  const plotLeft = 54;
  const plotWidth = width - plotLeft - 8;
  context.strokeStyle = "rgba(135,183,217,.07)";
  context.lineWidth = 1;
  for (let index = 0; index <= 14; index += 1) {
    const x = plotLeft + plotWidth * index / 14;
    context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke();
  }
  const displayChannels = signal.channels;
  if (!displayChannels.length) return;
  const rowHeight = height / displayChannels.length;
  for (let index = 0; index <= displayChannels.length; index += 1) {
    const y = index * rowHeight;
    context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
  }
  displayChannels.forEach((channel, channelIndex) => {
    const baseline = rowHeight * (channelIndex + 0.5);
    const amplitude = rowHeight * 0.34;
    const maxAbsoluteValue = Math.max(...channel.values.map(value => Math.abs(value)), 1e-9);
    const visibleSamples = Math.max(2, Math.floor(channel.values.length * progress));
    context.beginPath();
    context.strokeStyle = CHANNEL_COLORS[channelIndex % CHANNEL_COLORS.length];
    context.lineWidth = 1.25;
    context.shadowColor = CHANNEL_COLORS[channelIndex % CHANNEL_COLORS.length];
    context.shadowBlur = 4;
    channel.values.slice(0, visibleSamples).forEach((value, index) => {
      const x = plotLeft + index / (channel.values.length - 1) * plotWidth;
      const y = baseline - (value / maxAbsoluteValue) * amplitude;
      if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
    });
    context.stroke();
    context.shadowBlur = 0;
    context.fillStyle = CHANNEL_COLORS[channelIndex % CHANNEL_COLORS.length];
    context.font = "600 10px sans-serif";
    context.textBaseline = "middle";
    context.fillText(channel.name, 10, baseline);
  });
}

function drawSpectrum(spectrum, progress = 1) {
  const frequencies = spectrum.frequencies_hz || [];
  const channels = spectrum.channels || [];
  if (frequencies.length < 2 || !channels.length) return;

  const canvas = elements.spectrumCanvas;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);

  const plotLeft = 48;
  const plotRight = 14;
  const plotTop = 12;
  const plotBottom = 27;
  const plotWidth = width - plotLeft - plotRight;
  const plotHeight = height - plotTop - plotBottom;
  const floorDb = Number(spectrum.floor_db) || -60;
  const maxFrequency = Number(spectrum.max_frequency_hz) || frequencies[frequencies.length - 1];
  context.font = "9px sans-serif";
  context.lineWidth = 1;

  for (let db = 0; db >= floorDb; db -= 20) {
    const y = plotTop + (0 - db) / (0 - floorDb) * plotHeight;
    context.strokeStyle = "rgba(135,183,217,.09)";
    context.beginPath(); context.moveTo(plotLeft, y); context.lineTo(width - plotRight, y); context.stroke();
    context.fillStyle = "#506a7d";
    context.textAlign = "right";
    context.textBaseline = "middle";
    context.fillText(`${db} dB`, plotLeft - 7, y);
  }

  const frequencyStep = maxFrequency <= 20 ? 5 : 10;
  for (let hz = 0; hz <= maxFrequency + 1e-9; hz += frequencyStep) {
    const x = plotLeft + hz / maxFrequency * plotWidth;
    context.strokeStyle = "rgba(135,183,217,.07)";
    context.beginPath(); context.moveTo(x, plotTop); context.lineTo(x, plotTop + plotHeight); context.stroke();
    context.fillStyle = "#506a7d";
    context.textAlign = "center";
    context.textBaseline = "top";
    context.fillText(`${hz}`, x, plotTop + plotHeight + 7);
  }

  const visibleBins = Math.max(2, Math.floor(frequencies.length * progress));
  channels.forEach((channel, channelIndex) => {
    const values = channel.values_db || [];
    context.beginPath();
    context.strokeStyle = CHANNEL_COLORS[channelIndex % CHANNEL_COLORS.length];
    context.lineWidth = 1.4;
    context.globalAlpha = 0.9;
    for (let index = 0; index < Math.min(visibleBins, values.length); index += 1) {
      const x = plotLeft + frequencies[index] / maxFrequency * plotWidth;
      const boundedDb = Math.max(floorDb, Math.min(0, Number(values[index])));
      const y = plotTop + (0 - boundedDb) / (0 - floorDb) * plotHeight;
      if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
    }
    context.stroke();
  });
  context.globalAlpha = 1;
}

function renderChannelLegends(channelNames) {
  const markup = channelNames.map((name, index) => {
    const color = CHANNEL_COLORS[index % CHANNEL_COLORS.length];
    return `<span><i style="color:${color};background:${color}"></i><b>${escapeHtml(name)}</b></span>`;
  }).join("");
  elements.channelLegend.innerHTML = markup;
  elements.spectrumLegend.innerHTML = markup;
}

function resetSignalViews() {
  state.signal = null;
  if (state.animationFrame) cancelAnimationFrame(state.animationFrame);
  state.animationFrame = null;
  elements.signalPlaceholder.style.display = "";
  elements.spectrumPlaceholder.style.display = "";
  [elements.signalCanvas, elements.spectrumCanvas].forEach(canvas => {
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
  });
}

function setConnection(online, text) {
  elements.connectionDot.classList.toggle("online", online);
  elements.connectionDot.classList.toggle("offline", !online);
  elements.connectionText.textContent = text;
}

function logEvent(message) {
  if (elements.eventLog.children.length === 1 && elements.eventLog.textContent.includes("等待连接")) {
    elements.eventLog.innerHTML = "";
  }
  const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  const row = document.createElement("p");
  row.innerHTML = `<time>${time}</time>${escapeHtml(message)}`;
  elements.eventLog.appendChild(row);
  elements.eventLog.scrollTop = elements.eventLog.scrollHeight;
}

function formatDuration(milliseconds) {
  return milliseconds >= 1000 ? `${(milliseconds / 1000).toFixed(3)} s` : `${milliseconds.toFixed(3)} ms`;
}

function formatNumber(value) { return new Intl.NumberFormat("zh-CN").format(value); }
function escapeHtml(value) { const node = document.createElement("span"); node.textContent = value; return node.innerHTML; }
function formatSubjectLabel(datasetKey, subject) {
  if (datasetKey === "bnci2014_004") {
    return `B${String(Number(subject)).padStart(2, "0")}`;
  }
  return subject;
}
function toFiniteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
