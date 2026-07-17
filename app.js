const params = new URLSearchParams(window.location.search);
const API_BASE = (params.get("api") || localStorage.getItem("bci-demo-api") || "http://localhost:8000").replace(/\/$/, "");
localStorage.setItem("bci-demo-api", API_BASE);

const stageNames = {
  window: ["EEG 窗口输入", "读取所选真实运动想象脑电窗口"],
  fbcsp: ["FBCSP 特征提取", "滤波器组、空间投影与对数方差"],
  standardize: ["特征标准化", "标准化选出的 32 维在线特征"],
  embedding: ["紧凑 MLP 编码", "生成 32 维运动想象嵌入"],
  photonic_scan: ["光子经验库扫描", "Top-K 候选头执行量化 tile 扫描"],
  decision: ["融合与决策", "概率融合与拒识判断"],
};

const labelMap = { left: "左手", right: "右手", foot: "脚", reject: "拒识" };
const state = { metadata: null, source: null, running: false, signal: null, animationFrame: null };

const elements = {
  connectionDot: document.querySelector("#connectionDot"),
  connectionText: document.querySelector("#connectionText"),
  apiAddress: document.querySelector("#apiAddress"),
  datasetValue: document.querySelector("#datasetValue"),
  trialValue: document.querySelector("#trialValue"),
  backendValue: document.querySelector("#backendValue"),
  startButton: document.querySelector("#startButton"),
  subjectSelect: document.querySelector("#subjectSelect"),
  evaluationIndex: document.querySelector("#evaluationIndex"),
  pipeline: document.querySelector("#pipeline"),
  runState: document.querySelector("#runState"),
  eventLog: document.querySelector("#eventLog"),
  clearLogButton: document.querySelector("#clearLogButton"),
  signalCanvas: document.querySelector("#signalCanvas"),
  signalPlaceholder: document.querySelector("#signalPlaceholder"),
  channelLegend: document.querySelector("#channelLegend"),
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
  axisWindowText: document.querySelector("#axisWindowText"),
  axisEnd: document.querySelector("#axisEnd"),
};

elements.apiAddress.textContent = API_BASE;
elements.startButton.addEventListener("click", startInference);
elements.subjectSelect.addEventListener("change", () => loadMetadata(elements.subjectSelect.value));
elements.clearLogButton.addEventListener("click", () => { elements.eventLog.innerHTML = ""; });
window.addEventListener("resize", () => state.signal && drawSignal(state.signal, 1));

initialize();

async function initialize() {
  await loadMetadata("a", true);
}

async function loadMetadata(subject, initial = false) {
  try {
    elements.startButton.disabled = true;
    const response = await fetch(`${API_BASE}/api/demo?subject=${encodeURIComponent(subject)}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.metadata = await response.json();
    renderMetadata(state.metadata);
    setConnection(true, "推理服务已连接");
    elements.startButton.disabled = false;
    logEvent(
      initial
        ? "后端服务就绪，可开始单窗口推理"
        : `已切换到受试者 ${state.metadata.subject}`
    );
  } catch (error) {
    setConnection(false, "无法连接推理服务");
    elements.startButton.disabled = true;
    elements.runState.textContent = "请先启动 Docker 后端";
    logEvent(`连接失败：${error.message}`);
  }
}

function renderMetadata(metadata) {
  elements.datasetValue.textContent = `${metadata.dataset} / 受试者 ${metadata.subject}`;
  elements.trialValue.textContent = `测试窗口 #1 / ${metadata.evaluation_count}`;
  elements.backendValue.textContent = metadata.backend;
  elements.personalizationSummary.textContent = `基础训练：${metadata.training_subjects.join("、")} · 个体校准：${metadata.subject}（${metadata.calibration_windows} 个窗口）`;
  if (!elements.subjectSelect.options.length) {
    elements.subjectSelect.innerHTML = metadata.subjects
      .map(subject => `<option value="${subject}">${subject}</option>`)
      .join("");
  }
  elements.subjectSelect.value = metadata.subject;
  elements.evaluationIndex.max = String(metadata.evaluation_count);
  elements.evaluationIndex.value = String((metadata.default_evaluation_index || 0) + 1);
  const duration = metadata.window_seconds[1] - metadata.window_seconds[0];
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
    ? `受试者 ${metadata.subject} 的个体化运行时已就绪`
    : `受试者 ${metadata.subject} 首次推理时将准备个体化运行时`;
}

function startInference() {
  if (state.running) return;
  resetRun();
  state.running = true;
  elements.startButton.disabled = true;
  elements.startButton.querySelector("span:last-child").textContent = "推理进行中";
  elements.runState.textContent = state.metadata.runtime_ready
    ? "在线流水线正在执行"
    : `正在首次准备受试者 ${state.metadata.subject} 的个体化运行时`;
  logEvent("发起单窗口推理请求");

  const selectedWindow = Number(elements.evaluationIndex.value);
  const evaluationIndex = selectedWindow - 1;
  const subject = elements.subjectSelect.value;
  const source = new EventSource(`${API_BASE}/api/inference/stream?subject=${encodeURIComponent(subject)}&evaluation_index=${evaluationIndex}`);
  state.source = source;
  source.addEventListener("run_started", event => handleRunStarted(JSON.parse(event.data)));
  source.addEventListener("stage_started", event => handleStageStarted(JSON.parse(event.data)));
  source.addEventListener("stage_completed", event => handleStageCompleted(JSON.parse(event.data)));
  source.addEventListener("run_completed", event => handleRunCompleted(JSON.parse(event.data)));
  source.addEventListener("run_failed", event => handleRunFailed(JSON.parse(event.data)));
  source.onerror = () => {
    if (!state.running) return;
    logEvent("事件流意外中断");
    finishRun("推理流中断");
  };
}

function handleRunStarted(payload) {
  elements.truthValue.textContent = labelMap[payload.run.true_label] || payload.run.true_label;
  elements.trialValue.textContent = `测试窗口 #${payload.run.evaluation_index + 1} / ${state.metadata.evaluation_count}`;
  logEvent(`载入受试者 ${payload.run.subject} 的测试窗口 #${payload.run.evaluation_index + 1}`);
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
  elements.decisionCard.classList.remove("idle");
  elements.decisionCard.classList.add("success");
  elements.decisionSymbol.textContent = result.predicted_label === "left" ? "←" : result.predicted_label === "right" ? "→" : "●";
  elements.decisionValue.textContent = translated;
  const rejectionThreshold = `${(result.reject_threshold * 100).toFixed(2)}%`;
  elements.decisionSubtext.textContent = result.rejected
    ? `触发拒识（置信度阈值 ${rejectionThreshold}）`
    : `通过拒识判断（置信度阈值 ${rejectionThreshold}）`;
  elements.confidenceValue.textContent = `${(result.confidence * 100).toFixed(2)}%`;
  elements.latencyValue.textContent = formatDuration(result.online_total_ms);
  elements.tileValue.textContent = formatNumber(result.tile_count);
  elements.rejectionValue.textContent = result.rejected ? "拒识" : "通过";
  elements.rejectionValue.className = result.rejected ? "rejected" : "accepted";
  elements.dataNotice.textContent = result.notice;
  renderProbabilities(result.probabilities);
  elements.runState.textContent = "单窗口推理完成";
  state.metadata.runtime_ready = true;
  logEvent(`输出指令：${translated}，置信度 ${(result.confidence * 100).toFixed(2)}%`);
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
  const rows = [...elements.probabilityBars.querySelectorAll(".prob-row")];
  probabilities.forEach((probability, index) => {
    const row = rows[index];
    if (!row) return;
    row.querySelector("i").style.width = `${Math.max(1, probability.value * 100)}%`;
    row.querySelector("b").textContent = `${(probability.value * 100).toFixed(1)}%`;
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
    drawSignal(signal, 1 - Math.pow(1 - progress, 3));
    if (progress < 1) state.animationFrame = requestAnimationFrame(frame);
    else state.animationFrame = null;
  };
  state.animationFrame = requestAnimationFrame(frame);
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
  const colors = ["#22d3c5", "#53a9ff", "#8b7cf6", "#d879f5", "#f06d9f", "#f58a62", "#f5bb62", "#9fd36d"];
  const displayChannels = signal.channels;
  const rowHeight = height / displayChannels.length;
  for (let index = 0; index <= displayChannels.length; index += 1) {
    const y = index * rowHeight;
    context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
  }
  elements.channelLegend.innerHTML = displayChannels.map((channel, index) =>
    `<span><i style="color:${colors[index % colors.length]};background:${colors[index % colors.length]}"></i><b>${channel.name}</b></span>`
  ).join("");
  displayChannels.forEach((channel, channelIndex) => {
    const baseline = rowHeight * (channelIndex + 0.5);
    const amplitude = rowHeight * 0.34;
    const maxAbsoluteValue = Math.max(...channel.values.map(value => Math.abs(value)), 1e-9);
    const visibleSamples = Math.max(2, Math.floor(channel.values.length * progress));
    context.beginPath();
    context.strokeStyle = colors[channelIndex % colors.length];
    context.lineWidth = 1.25;
    context.shadowColor = colors[channelIndex % colors.length];
    context.shadowBlur = 4;
    channel.values.slice(0, visibleSamples).forEach((value, index) => {
      const x = plotLeft + index / (channel.values.length - 1) * plotWidth;
      const y = baseline - (value / maxAbsoluteValue) * amplitude;
      if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
    });
    context.stroke();
    context.shadowBlur = 0;
    context.fillStyle = colors[channelIndex % colors.length];
    context.font = "600 10px sans-serif";
    context.textBaseline = "middle";
    context.fillText(channel.name, 10, baseline);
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
