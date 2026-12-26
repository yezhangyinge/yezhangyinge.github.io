(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = {
    pill: $('statusPill'), status: $('statusText'), theme: $('themeButton'),
    card: $('probabilityCard'), badge: $('speechBadge'), probability: $('probabilityValue'), fill: $('probabilityFill'),
    pin: $('thresholdPin'), pinLabel: $('thresholdPinLabel'), thresholdEcho: $('thresholdEcho'),
    segments: $('segmentCount'), frames: $('frameCount'), canvas: $('vadChart'), empty: $('chartEmpty'),
    slider: $('thresholdSlider'), thresholdOutput: $('thresholdOutput'),
    start: $('startButton'), startText: $('startButtonText'), stop: $('stopButton'), message: $('message')
  };

  const state = {
    running: false,
    loading: false,
    vad: null,
    audioContext: null,
    probability: 0,
    threshold: 0.30,
    history: [],
    frames: 0,
    segments: 0,
    speechActive: false,
    speechConfirmed: false,
    frozenNow: 0,
    sdkPromise: null,
    canvasWidth: 0,
    canvasHeight: 0,
    dpr: 1
  };
  const ctx = el.canvas.getContext('2d');
  const WINDOW_MS = 10000;
  const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function setStatus(kind, label, message, tone) {
    el.pill.dataset.state = kind;
    el.status.textContent = label;
    if (message !== undefined) {
      el.message.textContent = message;
      el.message.className = 'message' + (tone ? ' ' + tone : '');
    }
  }

  function setSpeechUi() {
    const isSpeech = state.speechActive;
    el.card.classList.toggle('speech', isSpeech);
    el.badge.classList.toggle('speech', isSpeech);
    if (!state.running) {
      el.badge.textContent = state.loading ? '加载中' : '等待开始';
      return;
    }
    if (state.speechActive && state.speechConfirmed) {
      el.badge.textContent = '确认人声';
      setStatus('speech', '检测到人声');
    } else if (state.speechActive) {
      el.badge.textContent = '候选语音';
      setStatus('speech', '发现语音活动');
    } else {
      el.badge.textContent = state.probability >= state.threshold ? '接近阈值' : '静音';
      setStatus('listening', '监听中');
    }
  }

  function setProbability(value) {
    state.probability = clamp(Number(value) || 0, 0, 1);
    el.probability.textContent = (state.probability * 100).toFixed(1);
    el.fill.style.width = (state.probability * 100).toFixed(1) + '%';
    if (state.running && !state.speechActive) {
      el.badge.textContent = state.probability >= state.threshold ? '达到阈值' : '静音';
    }
  }

  function updateThreshold(value, updateVad) {
    state.threshold = clamp(Number(value), 0.05, 0.90);
    const text = state.threshold.toFixed(2);
    el.slider.value = String(state.threshold);
    el.thresholdOutput.textContent = text;
    el.thresholdEcho.textContent = text;
    el.pinLabel.textContent = text;
    el.pin.style.left = (state.threshold * 100).toFixed(1) + '%';
    if (updateVad && state.vad) {
      state.vad.setOptions({ positiveSpeechThreshold: state.threshold, negativeSpeechThreshold: Math.max(0.01, state.threshold - 0.05) });
    }
  }

  function resetVisuals() {
    state.history = [];
    state.frames = 0;
    state.segments = 0;
    state.speechActive = false;
    state.speechConfirmed = false;
    state.probability = 0;
    el.frames.textContent = '0';
    el.segments.textContent = '0';
    el.probability.textContent = '—';
    el.fill.style.width = '0%';
    el.empty.classList.remove('hidden');
    el.card.classList.remove('speech');
    el.badge.classList.remove('speech');
    el.badge.textContent = '等待开始';
  }

  function applyTheme(theme, persist) {
    const chosen = theme === 'day' ? 'day' : 'night';
    document.documentElement.dataset.theme = chosen;
    const next = chosen === 'night' ? '切换到白天模式 · 白瓷朱砂' : '切换到夜间模式 · 石墨暖金';
    el.theme.setAttribute('aria-label', next);
    el.theme.title = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = chosen === 'night' ? '#121316' : '#f2eee6';
    if (persist) { try { localStorage.setItem('shensi-vad-theme-v1', chosen); } catch (_) {} }
    resizeCanvas();
  }

  function resizeCanvas() {
    const rect = el.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    state.dpr = Math.min(window.devicePixelRatio || 1, 3);
    state.canvasWidth = rect.width;
    state.canvasHeight = rect.height;
    const w = Math.round(rect.width * state.dpr);
    const h = Math.round(rect.height * state.dpr);
    if (el.canvas.width !== w || el.canvas.height !== h) { el.canvas.width = w; el.canvas.height = h; }
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  }

  function plotBox() {
    return { left: 39, right: 12, top: 12, bottom: 24, width: Math.max(1, state.canvasWidth - 51), height: Math.max(1, state.canvasHeight - 36) };
  }

  function drawChart() {
    if (!state.canvasWidth || !state.canvasHeight) return;
    const w = state.canvasWidth, h = state.canvasHeight, box = plotBox();
    const now = state.running ? performance.now() : state.frozenNow || performance.now();
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = '8px ' + MONO;
    ctx.textBaseline = 'middle';
    const probs = [1, .75, .5, .25, 0];
    probs.forEach((p) => {
      const y = Math.round(box.top + (1 - p) * box.height) + .5;
      ctx.beginPath(); ctx.moveTo(box.left, y); ctx.lineTo(box.left + box.width, y);
      ctx.strokeStyle = p === 0 ? 'rgba(140,154,190,.17)' : 'rgba(140,154,190,.09)'; ctx.stroke();
      ctx.fillStyle = 'rgba(144,156,188,.68)'; ctx.textAlign = 'right'; ctx.fillText(Math.round(p * 100) + '%', box.left - 6, y);
    });
    for (let i = 0; i <= 5; i += 1) {
      const x = Math.round(box.left + box.width * i / 5) + .5;
      ctx.beginPath(); ctx.moveTo(x, box.top); ctx.lineTo(x, box.top + box.height);
      ctx.strokeStyle = 'rgba(140,154,190,.075)'; ctx.stroke();
    }
    ['−10s', '−8s', '−6s', '−4s', '−2s', 'NOW'].forEach((label, i) => {
      ctx.fillStyle = 'rgba(144,156,188,.68)'; ctx.textAlign = i === 0 ? 'left' : i === 5 ? 'right' : 'center';
      ctx.fillText(label, box.left + box.width * i / 5, box.top + box.height + 14);
    });

    const ty = Math.round(box.top + (1 - state.threshold) * box.height) + .5;
    ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,184,90,.72)'; ctx.beginPath(); ctx.moveTo(box.left, ty); ctx.lineTo(box.left + box.width, ty); ctx.stroke(); ctx.restore();
    ctx.fillStyle = 'rgba(255,190,104,.82)'; ctx.textAlign = 'left'; ctx.fillText('THR ' + state.threshold.toFixed(2), box.left + box.width - 83, ty - 8);

    const visible = state.history.filter((point) => now - point.t <= WINDOW_MS && point.t <= now);
    if (visible.length) {
      // Shade frames that belong to an active Silero speech segment.
      ctx.fillStyle = 'rgba(255,164,70,.085)';
      for (let i = 0; i < visible.length; i += 1) {
        if (!visible[i].active) continue;
        const next = i + 1 < visible.length ? visible[i + 1] : visible[i];
        const x1 = box.left + (1 - (now - visible[i].t) / WINDOW_MS) * box.width;
        const x2 = box.left + (1 - (now - next.t) / WINDOW_MS) * box.width;
        ctx.fillRect(x1, box.top, Math.max(1, x2 - x1 + 0.8), box.height);
      }
      const gradient = ctx.createLinearGradient(0, box.top + box.height, 0, box.top);
      gradient.addColorStop(0, '#6d70ff'); gradient.addColorStop(.48, '#2bcfee'); gradient.addColorStop(.76, '#ff9f58'); gradient.addColorStop(1, '#ffe08a');
      const path = new Path2D();
      const high = new Path2D();
      visible.forEach((point, i) => {
        const x = box.left + (1 - (now - point.t) / WINDOW_MS) * box.width;
        const y = box.top + (1 - point.p) * box.height;
        if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
        if (point.p >= state.threshold) { if (i === 0 || visible[i - 1].p < state.threshold) high.moveTo(x, y); else high.lineTo(x, y); }
      });
      ctx.save(); ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = gradient;
      ctx.shadowColor = 'rgba(80,190,255,.48)'; ctx.shadowBlur = 7; ctx.stroke(path); ctx.restore();
      ctx.save(); ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = '#ffb45c'; ctx.shadowColor = 'rgba(255,164,70,.85)'; ctx.shadowBlur = 8; ctx.stroke(high); ctx.restore();
    }
    ctx.restore();
  }

  function loop() { drawChart(); requestAnimationFrame(loop); }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src; script.async = false;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('无法加载 ' + src));
      document.head.appendChild(script);
    });
  }

  async function ensureSdk() {
    if (window.vad && window.ort) return;
    if (!state.sdkPromise) {
      state.sdkPromise = (async () => {
        await loadScript('./vendor/ort.wasm.min.js');
        await loadScript('./vendor/bundle.min.js');
        if (!window.vad || !window.vad.MicVAD || !window.ort) throw new Error('Silero VAD 运行库初始化失败');
      })().catch((error) => { state.sdkPromise = null; throw error; });
    }
    await state.sdkPromise;
  }

  function onFrame(probabilities, frame) {
    if (!state.running) return;
    const probability = clamp(Number(probabilities && probabilities.isSpeech) || 0, 0, 1);
    state.frames += 1;
    state.history.push({ t: performance.now(), p: probability, active: state.speechActive });
    if (state.history.length > 420) state.history.splice(0, state.history.length - 420);
    setProbability(probability);
    el.frames.textContent = state.frames.toLocaleString('zh-CN');
    if (state.frames === 1) el.empty.classList.add('hidden');
  }

  async function start() {
    if (state.running || state.loading) return;
    state.loading = true;
    resetVisuals();
    el.start.disabled = true; el.startText.textContent = '正在准备…'; el.stop.disabled = true;
    setStatus('loading', '加载模型', '正在加载本地 Silero VAD v6 模型和 ONNX Runtime WASM 运行库；首次约 13.5 MB。');
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !AudioContextClass) throw new Error('unsupported');
      const context = new AudioContextClass({ latencyHint: 'interactive' });
      state.audioContext = context;
      await context.resume();
      await ensureSdk();
      const assetPath = new URL('./vendor/', location.href).href;
      const instance = await window.vad.MicVAD.new({
        model: 'v6',
        baseAssetPath: assetPath,
        onnxWASMBasePath: assetPath,
        processorType: 'ScriptProcessor',
        startOnLoad: false,
        audioContext: context,
        positiveSpeechThreshold: state.threshold,
        negativeSpeechThreshold: Math.max(0.01, state.threshold - 0.05),
        redemptionMs: 1400,
        preSpeechPadMs: 800,
        minSpeechMs: 400,
        submitUserSpeechOnPause: false,
        ortConfig: (ort) => { ort.env.logLevel = 'error'; ort.env.wasm.numThreads = 1; ort.env.wasm.simd = true; },
        getStream: () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }),
        resumeStream: () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }),
        pauseStream: async (stream) => { stream.getTracks().forEach((track) => track.stop()); },
        onFrameProcessed: onFrame,
        onSpeechStart: () => { state.speechActive = true; state.speechConfirmed = false; setSpeechUi(); el.message.textContent = '发现候选语音，正在确认是否持续至少 400 ms。'; el.message.className = 'message'; },
        onSpeechRealStart: () => { state.speechActive = true; state.speechConfirmed = true; state.segments += 1; el.segments.textContent = String(state.segments); setSpeechUi(); el.message.textContent = '已确认为有效人声片段；停止说话后仍会保留 1.4 秒宽限，避免切碎句中停顿。'; },
        onSpeechEnd: () => { state.speechActive = false; state.speechConfirmed = false; setSpeechUi(); el.message.textContent = '一个人声片段已结束，继续监听中。'; },
        onVADMisfire: () => { state.speechActive = false; state.speechConfirmed = false; setSpeechUi(); el.message.textContent = '检测到很短的声音，但未达到 400 ms，不计为有效语音片段。'; }
      });
      state.vad = instance;
      state.running = true;
      state.frozenNow = 0;
      await instance.start();
      state.loading = false;
      el.startText.textContent = '正在检测'; el.stop.disabled = false;
      setProbability(0);
      setStatus('listening', '监听中', 'Silero VAD v6 已在本机运行。对着麦克风说话，观察概率曲线与确认状态。');
    } catch (error) {
      console.error('Unable to start Silero VAD:', error);
      state.loading = false; state.running = false;
      await cleanup();
      const name = error && error.name ? error.name : '';
      let text = error && error.message ? error.message : String(error);
      if (name === 'NotAllowedError' || /permission|denied/i.test(text)) text = '麦克风权限没有开启。请允许本网站使用麦克风后重试。';
      else if (name === 'NotFoundError') text = '没有找到可用的麦克风。';
      else if (name === 'NotReadableError') text = '麦克风正被其他应用占用，请关闭后重试。';
      else if (!navigator.mediaDevices || !window.isSecureContext) text = '当前页面无法访问麦克风，请使用 HTTPS 打开。';
      setStatus('error', '加载失败', 'VAD 启动失败：' + text, 'error');
      el.start.disabled = false; el.startText.textContent = '重新尝试'; el.stop.disabled = true;
      el.badge.textContent = '未启动';
    }
  }

  async function cleanup() {
    const vad = state.vad; state.vad = null;
    if (vad) { try { await vad.destroy(); } catch (_) {} }
    if (state.audioContext) { try { if (state.audioContext.state !== 'closed') await state.audioContext.close(); } catch (_) {} }
    state.audioContext = null;
  }

  async function stop(reason) {
    if (state.loading) return;
    if (!state.running && !state.vad && !state.audioContext) return;
    state.frozenNow = performance.now();
    state.running = false;
    await cleanup();
    el.start.disabled = false; el.startText.textContent = '重新开始'; el.stop.disabled = true;
    setStatus('idle', '已停止', reason || '检测已停止，麦克风已释放。');
    setSpeechUi();
    el.badge.textContent = '已停止';
    el.probability.textContent = '—'; el.fill.style.width = '0%';
  }

  el.start.addEventListener('click', start);
  el.stop.addEventListener('click', () => stop());
  el.slider.addEventListener('input', () => updateThreshold(el.slider.value, true));
  el.theme.addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'day' ? 'night' : 'day', true));
  document.addEventListener('visibilitychange', () => { if (document.hidden && (state.running || state.loading)) void stop('页面进入后台或锁屏后，浏览器会暂停音频，本次检测已停止。'); });
  window.addEventListener('pagehide', () => { if (state.running || state.loading) { state.running = false; void cleanup(); } });
  if ('ResizeObserver' in window) new ResizeObserver(resizeCanvas).observe(el.canvas); else window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 120));

  let saved = 'night';
  try { saved = localStorage.getItem('shensi-vad-theme-v1') === 'day' ? 'day' : 'night'; } catch (_) {}
  applyTheme(saved, false);
  updateThreshold(0.30, false);
  resizeCanvas();
  requestAnimationFrame(loop);

  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch((error) => console.info('VAD offline cache unavailable:', error.message)); });
  }
})();
