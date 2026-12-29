/*
 * app.js：畫面流程（開場 → 對準 → 掃描 → 定髮際 → 解說）
 * 第 1 天範圍：鏡頭、臉部網格、頭部角度檢查、30 幀平均、三停量測。
 */
(function () {
  "use strict";

  // ---------- 設定 ----------
  const MP_VERSION = "0.10.14";
  const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
  const MODEL_URL =
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

  const CFG = {
    maxAngle: 10,          // 頭部角度容許誤差（度）
    maxYawRatio: 0.12,     // 左右轉的第二道檢查
    minFaceWidth: 0.26,    // 臉寬佔畫面寬的最小比例
    maxFaceWidth: 0.62,
    minBrightness: 70,     // 0–255
    stableMs: 1500,        // 擺正後要穩定多久才開始掃描
    maxMotion: 0.012,      // 對準時每幀鼻頭位移上限（正規化座標）
    scanMotion: 0.006,     // 掃描時更嚴格：超過就不採用這一幀
    scanFrames: 30,        // 掃描取幾幀平均
    lostFaceMs: 1000,      // 掃描中臉不見多久就退回對準
  };

  const COLOR = {
    paper: "#efe6d2",
    gold: "#c9a961",
    goldDim: "rgba(201,169,97,0.35)",
    mesh: "rgba(201,169,97,0.28)",
    meshBright: "rgba(246,214,150,0.7)",
    cinnabar: "#b8322a",
    upper: "#d8b86a",
    middle: "#e07a5f",
    lower: "#8fb3a8",
  };

  // ---------- 資源位置：有 vendor/manifest.json 就用本機檔案（離線使用），否則用 CDN ----------
  const ASSETS = {
    local: false,
    mpBase: MP_BASE,
    model: MODEL_URL,
    hanzi: (ch) => `https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/${encodeURIComponent(ch)}.json`,
  };
  const assetsReady = (location.protocol === "file:" ? Promise.reject() : fetch("vendor/manifest.json", { cache: "no-store" }))
    .then((r) => (r.ok ? r.json() : null))
    .then((m) => {
      if (!m) return;
      const abs = (p) => new URL(p, location.href).href;
      ASSETS.local = true;
      ASSETS.mpBase = abs("vendor/mediapipe");
      ASSETS.model = abs("vendor/mediapipe/face_landmarker.task");
      ASSETS.hanzi = (ch) => abs(`vendor/hanzi/${encodeURIComponent(ch)}.json`);
      console.info("使用本機離線資源（vendor/）");
    })
    .catch(() => {});

  const M = window.Measure;
  const R = window.Rules;

  // ---------- 元素 ----------
  const $ = (id) => document.getElementById(id);
  const introEl = $("intro");
  const appEl = $("app");
  const canvas = $("view");
  const ctx = canvas.getContext("2d");
  const hintEl = $("hint");
  const panelEl = $("panel");
  const video = $("video");
  const fileInput = $("file-input");

  // ---------- 狀態 ----------
  const S = {
    vision: null,
    landmarker: null,
    runningMode: "VIDEO",
    stream: null,
    raf: 0,
    stage: "intro",
    lastVideoTime: -1,
    // 對準
    stableSince: 0,
    lastNose: null,
    brightness: 255,
    frameCount: 0,
    // 掃描
    frames: [],
    lastFaceAt: 0,
    scanStart: 0,
    // 凍結後的資料
    snapshot: null,   // 凍結畫面（離屏 canvas）
    lm: null,         // 平均後的 landmark（已轉成與 snapshot 同方向）
    poseWarning: "",
    hairY: 0,
    dragging: false,
    result: null,
    animStart: 0,
  };

  // ---------- 共用畫面工具 ----------
  function showOverlay(text, { spinner = true, actions = [] } = {}) {
    $("overlay").hidden = false;
    $("overlay-text").textContent = text;
    $("overlay-spinner").classList.toggle("hidden", !spinner);
    if (!spinner && window.Sound) Sound.error();
    const box = $("overlay-actions");
    box.innerHTML = "";
    for (const a of actions) {
      const b = document.createElement(a.label ? "button" : "label");
      b.className = "btn " + (a.primary ? "btn-primary" : "btn-ghost");
      b.textContent = a.text;
      if (a.label) { b.type = "button"; b.addEventListener("click", a.onClick); }
      else { b.setAttribute("for", "file-input"); }
      box.appendChild(b);
    }
  }
  function hideOverlay() { $("overlay").hidden = true; }

  function setHint(text, ok) {
    hintEl.textContent = text || "";
    hintEl.classList.toggle("ok", !!ok);
  }

  const STEP_ORDER = ["align", "scan", "hairline", "result", "liunian", "direction", "morph"];
  const PAPER_STAGES = new Set(["intro", "align", "scan", "hairline", "result", "liunian", "direction", "jiao", "morph"]);
  function setStage(stage) {
    S.stage = stage;
    document.body.dataset.stage = stage;
    // 紙本版型：全站
    document.body.classList.toggle("paper", PAPER_STAGES.has(stage));
    (S.visited = S.visited || {})[stage] = true;
    const rail = document.getElementById("part-rail");
    if (rail && stage !== "result") rail.hidden = true;
    const lnTrack = document.getElementById("ln-track");
    if (lnTrack && stage !== "liunian") lnTrack.hidden = true;
    if (window.Sound) Sound.setMood(stage === "scan" ? "scan" : stage === "jiao" ? "jiao" : "calm");
    const idx = STEP_ORDER.indexOf(stage);
    document.querySelectorAll("#steps li").forEach((li) => {
      const i = STEP_ORDER.indexOf(li.dataset.step);
      li.classList.toggle("active", i === idx);
      li.classList.toggle("done", i < idx);
      li.classList.toggle("nav-ok", !!S.result && NAV_STEPS.includes(li.dataset.step) && i !== idx);
    });
  }

  // 解說之後的各段（流年、方向、擲筊、變臉）可以從上方步驟列直接跳過去，不必照順序走
  const NAV_STEPS = ["result", "liunian", "direction", "morph"];
  function gotoStep(step) {
    if (!S.result || transitioning || (window.PartTrans && window.PartTrans.running) || step === S.stage) return;
    cancelAnimationFrame(S.raf);
    if (step === "result") { setStage("result"); showItem(S.result.items.length, { force: S.result.idx !== S.result.items.length }); }
    else if (step === "liunian") playTransition({ char: "流", title: "流年", sub: "不同年紀，走臉上不同部位的運" }, beginLiunian);
    else if (step === "direction") playTransition({ char: "向", title: "給你的方向", sub: "要面對的問題，和可以怎麼做" }, beginDirection);
    else if (step === "morph" && window.Morph) window.Morph.begin();
  }
  document.querySelectorAll("#steps li").forEach((li) => li.addEventListener("click", () => {
    if (li.classList.contains("nav-ok")) { if (window.Sound) Sound.click(); gotoStep(li.dataset.step); }
  }));

  function sizeCanvas(w, h) {
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function px(p) { return { x: p.x * canvas.width, y: p.y * canvas.height }; }

  /** 畫臉部網格；progress（0–1）控制由上往下顯示的範圍 */
  function drawMesh(lm, { alpha = 1, progress = 1, color = COLOR.mesh, width = 1, glow = 0 } = {}) {
    const conns = S.vision && S.vision.FaceLandmarker.FACE_LANDMARKS_TESSELATION;
    if (!conns) return;
    const box = M.faceBox(lm);
    const top = lm[M.LM.foreheadTop].y;
    const bottom = lm[M.LM.chin].y;
    const limit = top + (bottom - top) * progress + 0.001;
    const k = Math.max(1, canvas.width / 900);
    const path = new Path2D();
    for (const c of conns) {
      const a = lm[c.start], b = lm[c.end];
      if (a.y > limit && b.y > limit) continue;
      path.moveTo(a.x * canvas.width, a.y * canvas.height);
      path.lineTo(b.x * canvas.width, b.y * canvas.height);
    }
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineJoin = "round";
    if (glow) {
      // 發光：先畫一層粗而淡的光暈，再畫帶模糊陰影的細線
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha * 0.07 * glow;
      ctx.lineWidth = width * k * 3;
      ctx.stroke(path);
      ctx.globalCompositeOperation = "source-over";
      ctx.shadowColor = "rgba(255,186,90,0.85)";
      ctx.shadowBlur = 5 * k * glow;
    }
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width * k;
    ctx.stroke(path);
    ctx.restore();
    return box;
  }

  // ---------- 載入模型 ----------
  // 封面與正式流程都會呼叫，用同一個 Promise，避免重複載入
  let modelPromise = null;
  function loadModel({ quiet = false } = {}) {
    if (S.landmarker) return Promise.resolve();
    if (!quiet) showOverlay("正在準備命盤（第一次載入約需幾秒）…");
    if (!modelPromise) modelPromise = loadModelOnce().catch((e) => { modelPromise = null; throw e; });
    return modelPromise;
  }
  async function loadModelOnce() {
    await assetsReady;
    S.vision = await import(`${ASSETS.mpBase}/vision_bundle.mjs`);
    const fileset = await S.vision.FilesetResolver.forVisionTasks(`${ASSETS.mpBase}/wasm`);
    S.fileset = fileset;
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: ASSETS.model, delegate },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFacialTransformationMatrixes: true,
    });
    try {
      S.landmarker = await S.vision.FaceLandmarker.createFromOptions(fileset, opts("GPU"));
    } catch (e) {
      console.warn("GPU 模式失敗，改用 CPU", e);
      S.landmarker = await S.vision.FaceLandmarker.createFromOptions(fileset, opts("CPU"));
    }
    S.runningMode = "VIDEO";
  }

  // ---------- 影像分割：找出頭髮、臉部皮膚、身體皮膚（流年變老用） ----------
  // selfie_multiclass：0 背景、1 頭髮、2 身體皮膚、3 臉部皮膚、4 衣服、5 其他（耳機、帽子、眼鏡等配件）
  const SEG_URL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite";
  let segPromise = null;
  function loadSegmenter() {
    if (!S.vision || !S.vision.ImageSegmenter || !S.fileset) return Promise.reject(new Error("no vision"));
    if (!segPromise) {
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: ASSETS.local ? new URL("vendor/mediapipe/selfie_multiclass_256x256.tflite", location.href).href : SEG_URL, delegate },
        runningMode: "IMAGE",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      segPromise = S.vision.ImageSegmenter.createFromOptions(S.fileset, opts("CPU"))
        .catch(() => S.vision.ImageSegmenter.createFromOptions(S.fileset, { ...opts("CPU"), baseOptions: { modelAssetPath: SEG_URL, delegate: "CPU" } }))
        .catch((e) => { segPromise = null; throw e; });
    }
    return segPromise;
  }
  /** 分割目前的照片，回傳 { w, h, hair, face, body }（0–1 信心值）；失敗回傳 null */
  async function segmentSnapshot() {
    if (window.__debugSegData) return window.__debugSegData;
    try {
      const seg = await Promise.race([loadSegmenter(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 25000))]);
      let out = null;
      const grab = (res) => {
        const ms = res && res.confidenceMasks;
        if (!ms || ms.length < 4) return;
        const get = (k) => new Float32Array(ms[k].getAsFloat32Array());
        out = { w: ms[1].width, h: ms[1].height, hair: get(1), body: get(2), face: get(3) };
      };
      const r = seg.segment(S.snapshot, grab);
      if (!out && r) { grab(r); if (r.close) r.close(); }
      return out;
    } catch (e) {
      console.warn("影像分割失敗，改用顏色判斷頭髮", e);
      return null;
    }
  }

  async function ensureMode(mode) {
    if (S.runningMode !== mode) {
      await S.landmarker.setOptions({ runningMode: mode });
      S.runningMode = mode;
    }
  }

  // ---------- 開場：封面的 3D 臉（js/face3d.js） ----------
  const face3d = window.Face3D ? window.Face3D.create($("face3d"), {
    style: "ink",
    onFrame: () => window.__coverAnno && window.__coverAnno(),
    onExpression: (labels) => {
      const st = $("face3d-status");
      if (!st || !(coverLive || location.hash === "#debug")) return;
      st.textContent = labels.length ? labels.join("・") : "";
      st.classList.toggle("live", labels.length > 0);
    },
  }) : null;
  if (!face3d && $("face3d-wrap")) $("face3d-wrap").hidden = true;
  if (location.hash === "#debug") window.__face3d = face3d;
  let coverLive = false, coverRaf = 0;

  /** 封面一打開就自動開鏡頭，讓 3D 臉跟著使用者的臉形與表情；沒有鏡頭或被拒絕時，安靜地維持預設臉 */
  async function startCoverLive() {
    if (!face3d || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      await loadModel({ quiet: true });
      await getStream();
      if (S.leavingIntro || introEl.hidden) return; // 載入期間已經進到下一步
      video.srcObject = S.stream;
      await video.play();
      await ensureMode("VIDEO");
    } catch (e) {
      console.warn("封面鏡頭沒有開啟，3D 臉維持預設", e);
      return;
    }
    if (S.leavingIntro || introEl.hidden) return;
    coverLive = true;
    const loop = (now) => {
      if (!coverLive || introEl.hidden || S.leavingIntro) { coverLive = false; return; }
      coverRaf = requestAnimationFrame(loop);
      if (video.readyState < 2 || !S.landmarker || S.runningMode !== "VIDEO") return;
      const res = S.landmarker.detectForVideo(video, now);
      const lm = res.faceLandmarks && res.faceLandmarks[0];
      if (lm) face3d.setLandmarks(M.mirrorLandmarks(lm), video.videoWidth || 1280, video.videoHeight || 720);
    };
    coverRaf = requestAnimationFrame(loop);
  }

  // 鏡頭串流：封面與正式流程共用同一個請求
  let streamPromise = null;
  function getStream() {
    if (S.stream && S.stream.active) return Promise.resolve(S.stream);
    if (!streamPromise) {
      streamPromise = navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      }).then((st) => { S.stream = st; return st; }).finally(() => { streamPromise = null; });
    }
    return streamPromise;
  }

  function stopCoverLive() {
    coverLive = false;
    cancelAnimationFrame(coverRaf);
    const st = $("face3d-status");
    if (st) { st.textContent = ""; st.classList.remove("live"); }
  }

  if (location.hash !== "#debug") startCoverLive();

  // ---------- 開場 ----------

  async function startCameraFlow() {
    S.leavingIntro = true;
    stopCoverLive(); // 封面已開的鏡頭直接沿用
    try {
      await loadModel();
    } catch (e) {
      console.error(e);
      showOverlay("模型載入失敗。請確認網路連線，並用 Chrome 開啟本頁。", {
        spinner: false,
        actions: [{ label: true, text: "重試", primary: true, onClick: () => location.reload() }],
      });
      return;
    }
    showOverlay("請允許使用鏡頭…");
    try {
      await getStream();
    } catch (e) {
      S.leavingIntro = false;
      console.error(e);
      showOverlay("無法開啟鏡頭。請在瀏覽器網址列旁允許鏡頭權限，或改用上傳照片。", {
        spinner: false,
        actions: [
          { label: true, text: "再試一次", primary: true, onClick: startCameraFlow },
          { text: "上傳照片" },
        ],
      });
      return;
    }
    video.srcObject = S.stream;
    await video.play();
    await ensureMode("VIDEO");
    hideOverlay();
    await enterApp({ char: "對", title: "對準", sub: "坐好，正對鏡頭" }, beginAlign);
  }

  function stopCamera() {
    cancelAnimationFrame(S.raf);
    if (S.stream) S.stream.getTracks().forEach((t) => t.stop());
    S.stream = null;
  }

  // ---------- 對準 ----------
  function beginAlign() {
    setStage("align");
    S.stableSince = 0;
    S.lastNose = null;
    S.frames = [];
    renderPanel("align");
    cancelAnimationFrame(S.raf);
    S.raf = requestAnimationFrame(cameraLoop);
  }

  const lumaCanvas = document.createElement("canvas");
  lumaCanvas.width = 40; lumaCanvas.height = 30;
  const lumaCtx = lumaCanvas.getContext("2d", { willReadFrequently: true });
  function measureBrightness() {
    lumaCtx.drawImage(video, 0, 0, 40, 30);
    const d = lumaCtx.getImageData(0, 0, 40, 30).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return sum / (d.length / 4);
  }

  /** 檢查目前這一幀能不能拿來量測，回傳 { ok, hint } */
  function checkFrame(lm, matrix) {
    const box = M.faceBox(lm);
    if (box.width < CFG.minFaceWidth) return { ok: false, hint: "再靠近一點" };
    if (box.width > CFG.maxFaceWidth) return { ok: false, hint: "稍微往後退一點" };
    if (box.cx < 0.33 || box.cx > 0.67 || box.cy < 0.3 || box.cy > 0.7)
      return { ok: false, hint: "請把臉移到畫面中間" };
    const lp = M.poseFromLandmarks(lm, canvas.width, canvas.height);
    const pose = matrix ? M.poseFromMatrix(matrix) : null;
    if (Math.abs(lp.roll) > CFG.maxAngle || (pose && Math.abs(pose.roll) > CFG.maxAngle))
      return { ok: false, hint: "頭不要歪，擺正一點" };
    if (Math.abs(lp.yawRatio) > CFG.maxYawRatio || (pose && Math.abs(pose.yaw) > CFG.maxAngle))
      return { ok: false, hint: "請把臉轉正，直視鏡頭" };
    if (pose && Math.abs(pose.pitch) > CFG.maxAngle)
      return { ok: false, hint: "下巴別抬太高或壓太低" };
    if (S.brightness < CFG.minBrightness) return { ok: false, hint: "光線不足，請面向光源" };
    return { ok: true, hint: "很好，保持不動、放鬆、不要笑" };
  }

  function drawVideoMirrored() {
    ctx.save();
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  function drawGuide(ok, progress) {
    const cx = canvas.width / 2, cy = canvas.height / 2;
    const rx = canvas.height * 0.26, ry = canvas.height * 0.36;
    ctx.save();
    // 暗化橢圓外的區域
    ctx.fillStyle = "rgba(15,13,11,0.45)";
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2, true);
    ctx.fill("evenodd");
    ctx.lineWidth = Math.max(2, canvas.width / 400);
    ctx.strokeStyle = ok ? COLOR.gold : "rgba(239,230,210,0.5)";
    ctx.setLineDash(ok ? [] : [10, 10]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (progress > 0) {
      ctx.setLineDash([]);
      ctx.strokeStyle = COLOR.cinnabar;
      ctx.lineWidth = Math.max(4, canvas.width / 200);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx + 10, ry + 10, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.stroke();
    }
    ctx.restore();
  }

  function cameraLoop() {
    S.raf = requestAnimationFrame(cameraLoop);
    if (video.readyState < 2) return;
    sizeCanvas(video.videoWidth, video.videoHeight);
    if (video.currentTime === S.lastVideoTime) return;
    S.lastVideoTime = video.currentTime;
    const now = performance.now();

    if (++S.frameCount % 15 === 0) S.brightness = measureBrightness();

    const res = S.landmarker.detectForVideo(video, now);
    const raw = res.faceLandmarks && res.faceLandmarks[0];
    const matrix = res.facialTransformationMatrixes && res.facialTransformationMatrixes[0]
      ? res.facialTransformationMatrixes[0].data : null;
    const lm = raw ? M.mirrorLandmarks(raw) : null; // 畫面是鏡像，landmark 跟著鏡像

    drawVideoMirrored();

    if (S.stage === "align") alignStep(lm, matrix, now);
    else if (S.stage === "scan") scanStep(lm, matrix, now);
  }

  function alignStep(lm, matrix, now) {
    if (!lm) {
      S.stableSince = 0;
      drawGuide(false, 0);
      setHint("找不到臉，請正對鏡頭");
      if (S.hadFace && now - (S.lostAt || 0) > 2500) { S.lostAt = now; if (window.Sound) Sound.lost(); }
      S.hadFace = false;
      return;
    }
    if (!S.hadFace && window.Sound) Sound.shimmer();
    S.hadFace = true;
    const check = checkFrame(lm, matrix);
    const nose = lm[M.LM.noseTip];
    const moved = S.lastNose ? Math.hypot(nose.x - S.lastNose.x, nose.y - S.lastNose.y) : 0;
    S.lastNose = { x: nose.x, y: nose.y };

    let progress = 0;
    if (check.ok && moved < CFG.maxMotion) {
      if (!S.stableSince) { S.stableSince = now; if (window.Sound) Sound.rise(); }
      progress = Math.min(1, (now - S.stableSince) / CFG.stableMs);
    } else {
      S.stableSince = 0;
    }
    drawGuide(check.ok, progress);
    // 對準時網格明顯一點、微微發光，穩定度越高越亮
    const breathe = 0.85 + 0.15 * Math.sin(now / 420);
    drawMesh(lm, { alpha: (0.7 + 0.3 * progress) * breathe, color: COLOR.meshBright, width: 0.9, glow: 0.8 + 0.6 * progress });
    setHint(check.ok && moved >= CFG.maxMotion ? "保持不動" : check.hint, check.ok);

    if (progress >= 1) beginScan(now);
  }

  // ---------- 掃描 ----------
  function beginScan(now) {
    setStage("scan");
    S.frames = [];
    S.snapshot = null;
    S.scanNose = null;
    S.lastFaceAt = now;
    S.scanStart = now;
    renderPanel("scan");
    setHint("掃描中，請保持不動", true);
    if (window.Sound) { Sound.sweep(); Sound.shimmer(); }
  }

  function captureSnapshot() {
    const c = document.createElement("canvas");
    c.width = canvas.width; c.height = canvas.height;
    const g = c.getContext("2d");
    g.translate(c.width, 0);
    g.scale(-1, 1);
    g.drawImage(video, 0, 0, c.width, c.height);
    return c;
  }

  function scanStep(lm, matrix, now) {
    let shaky = false;
    if (lm) {
      S.lastFaceAt = now;
      const nose = lm[M.LM.noseTip];
      const moved = S.scanNose ? Math.hypot(nose.x - S.scanNose.x, nose.y - S.scanNose.y) : 0;
      S.scanNose = { x: nose.x, y: nose.y };
      shaky = moved > CFG.scanMotion;
      // 只採用「頭擺正、而且沒有晃動」的幀
      if (!shaky && checkFrame(lm, matrix).ok) {
        S.frames.push(lm.map((p) => ({ x: p.x, y: p.y, z: p.z })));
        if (S.frames.length % 5 === 0 && window.Sound) Sound.tick();
        // 最後一幀：同一個時間點擷取畫面，基準點以這一幀為準
        if (S.frames.length >= CFG.scanFrames) S.snapshot = captureSnapshot();
      }
    } else if (now - S.lastFaceAt > CFG.lostFaceMs) {
      beginAlign();
      return;
    }

    const progress = S.frames.length / CFG.scanFrames;
    // 掃描線動畫：時間驅動的往返掃描 + 依進度顯示網格
    const avgSoFar = S.frames.length ? S.frames[S.frames.length - 1] : lm;
    if (avgSoFar) {
      drawMesh(avgSoFar, { alpha: 0.35, color: COLOR.meshBright, width: 0.7 });
      drawMesh(avgSoFar, { alpha: 1, progress: Math.max(0.05, progress), color: COLOR.meshBright, width: 1, glow: 1.3 });
      const top = avgSoFar[M.LM.foreheadTop].y * canvas.height;
      const bottom = avgSoFar[M.LM.chin].y * canvas.height;
      const t = ((now - S.scanStart) / 900) % 2;
      const y = top + (bottom - top) * (t < 1 ? t : 2 - t);
      const grad = ctx.createLinearGradient(0, y - 30, 0, y + 4);
      grad.addColorStop(0, "rgba(201,169,97,0)");
      grad.addColorStop(1, "rgba(201,169,97,0.55)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, y - 30, canvas.width, 34);
    }
    setHint(shaky ? "請保持不動，晃動的畫面不會採用" : `掃描中，請保持不動　${Math.round(progress * 100)}%`, !shaky);
    const bar = document.getElementById("scan-bar");
    if (bar) bar.style.width = `${Math.round(progress * 100)}%`;

    if (S.frames.length >= CFG.scanFrames) {
      // 每一幀先對齊到最後一幀（也就是凍結畫面），再逐點取中位數
      const ref = S.frames[S.frames.length - 1];
      const avg = M.alignAndMedian(S.frames, ref, canvas.width, canvas.height);
      const snap = S.snapshot || captureSnapshot();
      stopCamera();
      S.stage = "frozen";
      if (window.Sound) Sound.ding();
      playTransition({ char: "定", title: "相已定", sub: "接下來，請定出髮際線" }, () => freeze(snap, avg, ""));
    }
  }

  // ---------- 上傳照片 ----------
  async function handleFile(file) {
    if (!file) return;
    try {
      await loadModel();
    } catch (e) {
      console.error(e);
      showOverlay("模型載入失敗。請確認網路連線後重試。", { spinner: false,
        actions: [{ label: true, text: "重試", primary: true, onClick: () => location.reload() }] });
      return;
    }
    showOverlay("正在看相…");
    stopCamera();
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch (e) {
      showOverlay("這張圖片無法讀取，請換一張。", { spinner: false, actions: [{ text: "重新選擇" }] });
      return;
    }
    // 限制大小，避免超大照片拖慢
    const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);

    await ensureMode("IMAGE");
    const res = S.landmarker.detect(c);
    const lm = res.faceLandmarks && res.faceLandmarks[0];
    if (!lm) {
      showOverlay("照片裡找不到臉。請換一張正面、光線充足的照片。", { spinner: false,
        actions: [{ text: "重新選擇", primary: true }] });
      return;
    }
    sizeCanvas(c.width, c.height);
    const matrix = res.facialTransformationMatrixes && res.facialTransformationMatrixes[0]
      ? res.facialTransformationMatrixes[0].data : null;
    S.brightness = 255;
    const check = checkFrame(lm, matrix);
    const warn = check.ok || /靠近|後退|中間/.test(check.hint) ? "" : "這張照片的臉不是完全正面，結果可能有誤差。";
    hideOverlay();
    const go = () => freeze(c, lm.map((p) => ({ x: p.x, y: p.y, z: p.z })), warn);
    const opts = { char: "定", title: "相已定", sub: "接下來，請定出髮際線" };
    if (!introEl.hidden) await enterApp(opts, go);
    else await playTransition(opts, go);
  }

  // ---------- 定髮際 ----------
  function freeze(snapshot, lm, warning) {
    S.snapshot = snapshot;
    S.lm = lm;
    S.lmOriginal = lm.map((p) => ({ ...p }));
    S.adjust = false;
    S.poseWarning = warning;
    sizeCanvas(snapshot.width, snapshot.height);
    S.hairY = M.defaultHairlineY(lm, canvas.width, canvas.height);
    beginHairline();
  }

  function beginHairline() {
    setStage("hairline");
    setHint(S.adjust ? "拖動金點修正基準點，金線可調整髮際" : "拖動金線，對齊你的髮際線", true);
    renderPanel("hairline");
    drawHairline();
  }

  function hairBounds() {
    const brow = px(S.lm[M.LM.glabella]);
    return { min: 2, max: brow.y - canvas.height * 0.03 };
  }

  // ---------- 微調基準點 ----------
  // 量測用到的關鍵點，可在定髮際步驟拖動修正
  const HANDLES = [
    [9, "眉心"], [168, "山根"], [1, "准頭"], [2, "鼻底"], [129, "鼻翼"], [358, "鼻翼"],
    [55, "眉頭"], [285, "眉頭"], [46, "眉尾"], [276, "眉尾"], [52, "眉下緣"], [282, "眉下緣"],
    [33, "眼尾"], [133, "眼頭"], [362, "眼頭"], [263, "眼尾"],
    [159, "上眼瞼"], [145, "下眼瞼"], [386, "上眼瞼"], [374, "下眼瞼"], [468, "瞳孔"], [473, "瞳孔"],
    [61, "嘴角"], [291, "嘴角"], [0, "上唇上緣"], [13, "上唇下緣"], [14, "下唇上緣"], [17, "下唇下緣"],
    [54, "額角"], [284, "額角"], [234, "臉側"], [454, "臉側"],
    [172, "下顎"], [397, "下顎"], [176, "下巴側"], [400, "下巴側"], [152, "下巴"],
  ];
  function movedCount() {
    return HANDLES.filter(([i]) => S.lmOriginal && S.lm[i] && Math.hypot(S.lm[i].x - S.lmOriginal[i].x, S.lm[i].y - S.lmOriginal[i].y) > 1e-4).length;
  }
  function handlePx(i) { return { x: S.lm[i].x * canvas.width, y: S.lm[i].y * canvas.height }; }
  function nearestHandle(pt, maxDist) {
    let best = null, bd = maxDist;
    for (const [i, name] of HANDLES) {
      if (!S.lm[i]) continue;
      const p = handlePx(i);
      const d = Math.hypot(p.x - pt.x, p.y - pt.y);
      if (d < bd) { bd = d; best = { i, name }; }
    }
    return best;
  }
  function drawHandles() {
    const s = Math.max(1, canvas.width / 900);
    ctx.save();
    for (const [i, name] of HANDLES) {
      if (!S.lm[i]) continue;
      const p = handlePx(i);
      const active = S.hover && S.hover.i === i;
      const moved = S.lmOriginal && Math.hypot(S.lm[i].x - S.lmOriginal[i].x, S.lm[i].y - S.lmOriginal[i].y) > 1e-4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (active ? 6 : 3.6) * s, 0, Math.PI * 2);
      ctx.fillStyle = moved ? COLOR.cinnabar : COLOR.gold;
      ctx.fill();
      ctx.lineWidth = 1.2 * s;
      ctx.strokeStyle = "rgba(15,13,11,0.9)";
      ctx.stroke();
      if (active) label(name, null, p.x, p.y - 18 * s, COLOR.paper, "center");
    }
    ctx.restore();
  }

  function drawHairline() {
    ctx.drawImage(S.snapshot, 0, 0);
    drawMesh(S.lm, { alpha: S.adjust ? 0.2 : 0.35 });
    if (S.adjust) drawHandles();
    const y = S.hairY;
    const s = Math.max(1, canvas.width / 900);
    ctx.save();
    ctx.strokeStyle = COLOR.gold;
    ctx.lineWidth = 2.5 * s;
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
    // 把手
    const hx = canvas.width * 0.12;
    ctx.fillStyle = COLOR.gold;
    ctx.beginPath();
    ctx.arc(hx, y, 12 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0f0d0b";
    ctx.font = `700 ${13 * s}px "Noto Sans TC", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("⇕", hx, y + 1);
    ctx.fillStyle = COLOR.gold;
    ctx.textAlign = "left";
    ctx.font = `500 ${16 * s}px "Noto Sans TC", sans-serif`;
    ctx.fillText("髮際", hx + 20 * s, y - 16 * s);
    ctx.restore();
  }

  function canvasY(e) {
    const r = canvas.getBoundingClientRect();
    return (e.clientY - r.top) * (canvas.height / r.height);
  }

  function canvasPt(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height), k: canvas.width / r.width };
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (S.stage !== "hairline") return;
    canvas.setPointerCapture(e.pointerId);
    if (S.adjust) {
      const pt = canvasPt(e);
      const h = nearestHandle(pt, 16 * pt.k);
      if (h) { S.dragPoint = h; S.hover = h; return; }
      const r = canvas.getBoundingClientRect();
      if (Math.abs(canvasY(e) - S.hairY) > 24 * (canvas.height / r.height)) return; // 微調模式下，只有點在金線附近才移動髮際線
    }
    S.dragging = true;
    moveHair(e);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (S.stage === "hairline") {
      const r = canvas.getBoundingClientRect();
      const near = Math.abs(canvasY(e) - S.hairY) < 24 * (canvas.height / r.height);
      if (S.dragPoint) {
        const pt = canvasPt(e);
        const i = S.dragPoint.i;
        S.lm[i] = { ...S.lm[i], x: Math.max(0, Math.min(1, pt.x / canvas.width)), y: Math.max(0, Math.min(1, pt.y / canvas.height)) };
        tickThrottled();
        drawHairline();
        canvas.style.cursor = "grabbing";
        return;
      }
      if (S.adjust) {
        const pt = canvasPt(e);
        const h = nearestHandle(pt, 16 * pt.k);
        if ((h && h.i) !== (S.hover && S.hover.i)) { S.hover = h; drawHairline(); }
        canvas.style.cursor = h ? "grab" : near ? "ns-resize" : "default";
      } else {
        canvas.style.cursor = S.dragging || near ? "ns-resize" : "pointer";
      }
    } else if (S.stage !== "morph") {
      canvas.style.cursor = "default";
    }
    if (S.dragging) moveHair(e);
  });
  const endDrag = () => {
    S.dragging = false;
    if (S.dragPoint) { S.dragPoint = null; if ($("pts-count")) $("pts-count").textContent = `已修正 ${movedCount()} 個點`; }
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  let lastTick = 0;
  function tickThrottled() {
    const t = performance.now();
    if (t - lastTick > 55 && window.Sound) { lastTick = t; Sound.tick(); }
  }
  function moveHair(e) {
    tickThrottled();
    const b = hairBounds();
    S.hairY = Math.max(b.min, Math.min(b.max, canvasY(e)));
    drawHairline();
  }

  // 鍵盤微調（上下鍵）
  window.addEventListener("keydown", (e) => {
    if (S.stage === "result" && S.result) {
      if (e.key === "ArrowRight") showItem(S.result.idx + 1);
      if (e.key === "ArrowLeft") showItem(S.result.idx - 1);
      return;
    }
    if (S.stage !== "hairline") return;
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const b = hairBounds();
    const step = e.shiftKey ? 10 : 2;
    S.hairY = Math.max(b.min, Math.min(b.max, S.hairY + (e.key === "ArrowUp" ? -step : step)));
    drawHairline();
  });

  // ---------- 解說 ----------
  function beginResult() {
    loadSegmenter().catch(() => {});   // 先在背景下載，進流年時就不用等
    const metrics = M.measureAll(S.lm, canvas.width, canvas.height, S.hairY);
    const cls = M.classifySanting(metrics.santing, R.THRESH.santingEven);
    const items = R.evaluateAll(metrics, cls);
    const stages = R.evaluateStages(items);
    S.result = { metrics, items, stages, dir: R.direction(items, stages), idx: 0 };
    saveCalib(metrics);
    setStage("result");
    setHint("");
    S.seenParts = new Set();
    // 先看總覽，有興趣的部位再點進去看細節
    showItem(S.result.items.length, { force: true });
  }

  /**
   * 切換到第 i 項（i === 項目數 代表總覽）。
   * 換到不同部位時，先播部位過場（臉 → 標出部位 → 推近），過場蓋住畫面時才換內容，過場結束才開始畫量測動畫。
   */
  function showItem(i, { force = false } = {}) {
    const n = S.result.items.length;
    const next = Math.max(0, Math.min(n, i));
    if ((!force && next === S.result.idx) || !window.PartTrans || !S.lm) { applyItem(next); return; }
    const key = next >= n ? "overview" : S.result.items[next].key;
    const it = S.result.items[next];
    const seen = S.seenParts.has(key);
    S.seenParts.add(key);
    const sp = S.result.metrics.santing.points;
    const run = () => PartTrans.play({
      lm: S.lm, srcW: canvas.width, srcH: canvas.height, snapshot: S.snapshot,
      conns: S.vision && S.vision.FaceLandmarker && S.vision.FaceLandmarker.FACE_LANDMARKS_TESSELATION,
      key, name: key === "overview" ? "總覽" : it.name,
      define: key === "overview" ? "十個部位，一次看完" : it.define,
      index: next, total: n,
      santing: { hair: sp.hair.y, brow: sp.brow.y, nose: sp.nose.y, chin: sp.chin.y },
      speed: seen ? 1.7 : 1,
      onMid: () => applyItem(next, { quiet: true, hold: true }),
    }).then(() => { if (S.stage === "result" && S.result.idx === next) startResultAnim(); });
    if (transitioning) {
      // 剛從「解」的大過場進來：等它收完再播
      const wait = () => (transitioning ? setTimeout(wait, 60) : run());
      wait();
    } else run();
  }

  function applyItem(idx, { quiet = false, hold = false } = {}) {
    const prevIdx = S.result.idx;
    S.result.idx = idx;
    if (window.Sound && !quiet && idx !== prevIdx) Sound.note(idx, 0.35);
    renderPanel("result");
    cancelAnimationFrame(S.raf);
    if (hold) drawResult(0); // 過場還蓋著：先停在起始畫面
    else startResultAnim();
  }

  function startResultAnim() {
    S.animStart = performance.now();
    cancelAnimationFrame(S.raf);
    S.raf = requestAnimationFrame(resultLoop);
  }

  function resultLoop(now) {
    const t = Math.min(1, (now - S.animStart) / 1400);
    drawResult(t);
    if (t < 1) S.raf = requestAnimationFrame(resultLoop);
  }

  const ease = (x) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);

  function drawBase() {
    ctx.drawImage(S.snapshot, 0, 0);
    ctx.fillStyle = "rgba(15,13,11,0.38)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawMesh(S.lm, { alpha: 0.16 });
  }

  function drawResult(t) {
    drawBase();
    const { items, idx } = S.result;
    if (idx >= items.length) { drawOverview(t); return; }
    const key = items[idx].key;
    if (key === "santing") drawSanting(t);
    else drawSegments(segmentsFor(key), t);
    drawSweep(t);
  }

  /** 三停：四條分隔線 + 右側三段量尺 */
  function drawSanting(t) {
    const m = S.result.metrics.santing;
    const s = Math.max(1, canvas.width / 900);
    const n = { x: m.axis.y, y: -m.axis.x }; // 垂直於中軸，指向畫面右側
    const half = m.faceWidth * 0.62;
    const pts = [m.points.hair, m.points.brow, m.points.nose, m.points.chin];
    const segs = [
      { key: "upper", a: pts[0], b: pts[1], color: COLOR.upper },
      { key: "middle", a: pts[1], b: pts[2], color: COLOR.middle },
      { key: "lower", a: pts[2], b: pts[3], color: COLOR.lower },
    ];
    ctx.save();
    ctx.lineCap = "round";
    pts.forEach((p, i) => {
      const local = ease(t * 1.6 - i * 0.18);
      if (local <= 0) return;
      const x0 = p.x - n.x * half, y0 = p.y - n.y * half;
      const x1 = p.x + n.x * half, y1 = p.y + n.y * half;
      ctx.strokeStyle = COLOR.paper;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.5 * s;
      ctx.setLineDash([6 * s, 6 * s]);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + (x1 - x0) * local, y0 + (y1 - y0) * local);
      ctx.stroke();
    });
    ctx.restore();

    const off = half + 18 * s;
    segs.forEach((g, i) => {
      const local = ease(t * 1.8 - 0.5 - i * 0.2);
      if (local <= 0) return;
      const ax = g.a.x + n.x * off, ay = g.a.y + n.y * off + 3 * s;
      const bx = g.b.x + n.x * off, by = g.b.y + n.y * off - 3 * s;
      ctx.save();
      ctx.globalAlpha = local;
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 4 * s;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + (bx - ax) * local, ay + (by - ay) * local);
      ctx.stroke();
      const mx = (ax + bx) / 2 + 14 * s, my = (ay + by) / 2;
      label(R.SEG_NAME[g.key], `${m.ratio[g.key].toFixed(2)}・${Math.round(m.share[g.key] * 100)}%`, mx, my, g.color, "left");
      ctx.restore();
    });
  }

  /** 標籤：粗體主字 + 小字數值 */
  function label(main, sub, x, y, color, align) {
    const s = Math.max(1, canvas.width / 900);
    ctx.save();
    ctx.textAlign = align || "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.75)";
    ctx.shadowBlur = 6 * s;
    ctx.fillStyle = color;
    ctx.font = `700 ${17 * s}px "Noto Serif TC", serif`;
    ctx.fillText(main, x, sub ? y - 10 * s : y);
    if (sub) {
      ctx.fillStyle = COLOR.paper;
      ctx.font = `500 ${13 * s}px "Noto Sans TC", sans-serif`;
      ctx.fillText(sub, x, y + 11 * s);
    }
    ctx.restore();
  }

  /**
   * 各項目要畫的量測線：{ a, b, color, dash?, main?, sub?, side? }
   * side：標籤放在線段的哪一側（"up" / "down" / "left" / "right"）
   */
  function segmentsFor(key) {
    const p = S.result.metrics.pts;
    const it = S.result.items[S.result.idx];
    const v = (label) => (it.values.find((x) => x.label === label) || {}).value || "";
    const G = COLOR.gold, C = COLOR.middle, Q = "rgba(239,230,210,0.55)";
    switch (key) {
      case "eyes":
        return [
          { a: p.eyeAOuter, b: p.eyeAInner, color: G, main: "眼長", side: "down", offset: 1.4 },
          { a: p.eyeBInner, b: p.eyeBOuter, color: G },
          { a: p.lidATop, b: p.lidABottom, color: C, main: "眼高", sub: v("眼高／眼長"), side: "left", offset: 2.2 },
          { a: p.lidBTop, b: p.lidBBottom, color: C },
        ];
      case "lips":
        return [
          { a: p.mouthA, b: p.mouthB, color: Q, dash: true, main: "嘴寬", side: "down", offset: 2.6 },
          { a: p.upperLip, b: p.lipTop, color: G, main: "上唇", side: "right", offset: 2.8 },
          { a: p.lipInner, b: p.lipLow, color: C, main: "下唇", side: "left", offset: 2.8 },
        ];
      case "chin":
        return [
          { a: p.jawA, b: p.jawB, color: Q, dash: true, main: "下顎寬", side: "up" },
          { a: p.chinA, b: p.chinB, color: C, main: "下巴寬", sub: v("下巴寬／下顎寬"), side: "down", offset: 1.6 },
        ];
      case "shape":
        return [
          { a: p.foreheadA, b: p.foreheadB, color: G, main: "額寬", side: "up" },
          { a: p.faceA, b: p.faceB, color: Q, dash: true, main: "臉寬", side: "left", offset: 0.8 },
          { a: p.jawA, b: p.jawB, color: C, main: "下顎寬", side: "down" },
          { a: p.hair, b: p.chin, color: Q, dash: true, main: "臉長", sub: `長寬比 ${v("長寬比")}`, side: "right", offset: 3 },
        ];
      case "yintang":
        return [
          { a: p.browAInner, b: p.browBInner, color: C, main: "印堂", sub: v("兩眉內端距離"), side: "up", offset: 1.6 },
          { a: p.eyeAOuter, b: p.eyeAInner, color: Q, dash: true, main: "一眼寬", side: "down" },
        ];
      case "brow":
        return [
          { a: p.browAInner, b: p.browAOuter, color: G, main: "眉", side: "up" },
          { a: p.browBInner, b: p.browBOuter, color: G, main: "眉", side: "up" },
          { a: p.eyeAInner, b: p.eyeAOuter, color: Q, dash: true },
          { a: p.eyeBInner, b: p.eyeBOuter, color: Q, dash: true },
          { a: p.browALow, b: p.lidATop, color: C, main: "眉眼距", side: "left" },
          { a: p.browBLow, b: p.lidBTop, color: C },
        ];
      case "nose":
        return [
          { a: p.nasion, b: p.noseBase, color: C, main: "鼻長", sub: v("鼻長／臉長"), side: "right", offset: 2.2 },
          { a: p.alarA, b: p.alarB, color: G, main: "鼻翼", side: "down" },
          { a: p.eyeAInner, b: p.eyeBInner, color: Q, dash: true, main: "內眼角距", side: "up" },
        ];
      case "mouth":
        return [
          { a: p.pupilA, b: p.pupilB, color: Q, dash: true, main: "瞳距", side: "up" },
          { a: p.mouthA, b: p.mouthB, color: C, main: "嘴寬", sub: v("嘴寬／瞳距"), side: "down", offset: 1.4 },
          { a: p.mouthA, b: p.lipMid, color: G, thin: true },
          { a: p.lipMid, b: p.mouthB, color: G, thin: true, main: `嘴角${v("嘴角")}`, side: "right", offset: 3 },
        ];
      case "philtrum":
        return [
          { a: p.noseBase, b: p.upperLip, color: C, main: "人中", sub: v("人中／下庭"), side: "right", offset: 2.4 },
          { a: p.noseBase, b: p.chin, color: Q, dash: true, main: "下庭", side: "left", offset: 3.2 },
        ];
      default:
        return [];
    }
  }

  function drawSegments(segs, t) {
    const s = Math.max(1, canvas.width / 900);
    segs.forEach((g, i) => {
      const local = ease(t * 1.5 - i * 0.12);
      if (local <= 0) return;
      const bx = g.a.x + (g.b.x - g.a.x) * local;
      const by = g.a.y + (g.b.y - g.a.y) * local;
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.fillStyle = g.color;
      ctx.lineWidth = (g.dash || g.thin ? 1.5 : 3) * s;
      ctx.lineCap = "round";
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 4 * s;
      if (g.dash) ctx.setLineDash([6 * s, 6 * s]);
      ctx.beginPath();
      ctx.moveTo(g.a.x, g.a.y);
      ctx.lineTo(bx, by);
      ctx.stroke();
      if (!g.dash && !g.thin) {
        ctx.beginPath(); ctx.arc(g.a.x, g.a.y, 3.5 * s, 0, Math.PI * 2); ctx.fill();
        if (local >= 1) { ctx.beginPath(); ctx.arc(g.b.x, g.b.y, 3.5 * s, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.restore();
      if (g.main && local >= 1) {
        const mx = (g.a.x + g.b.x) / 2, my = (g.a.y + g.b.y) / 2;
        const gap = 22 * s * (g.offset || 1);
        const pos = {
          up: [mx, my - gap, "center"], down: [mx, my + gap, "center"],
          left: [Math.min(g.a.x, g.b.x) - gap, my, "right"], right: [Math.max(g.a.x, g.b.x) + gap, my, "left"],
        }[g.side || "up"];
        const color = g.color === "rgba(239,230,210,0.55)" ? COLOR.paper : g.color;
        label(g.main, g.sub, pos[0], pos[1], color, pos[2]);
      }
    });
  }

  /** 總覽：把所有項目的量測線淡淡地疊在一起 */
  function drawOverview(t) {
    ctx.save();
    ctx.globalAlpha = 0.55 * ease(t * 1.5);
    const keys = ["eyes", "yintang", "brow", "nose", "mouth", "philtrum", "chin"];
    const saveIdx = S.result.idx;
    for (const k of keys) {
      S.result.idx = S.result.items.findIndex((x) => x.key === k);
      drawSegments(segmentsFor(k).map((g) => ({ ...g, main: null })), 1);
    }
    S.result.idx = saveIdx;
    ctx.restore();
  }
  // ---------- 流年 ----------
  function beginLiunian() {
    setStage("liunian");
    setHint("");
    cancelAnimationFrame(S.raf);
    S.raf = requestAnimationFrame(liunianLoop);
    if (!S.userAge) renderAgeAsk();
    else startAging();
  }

  /** 照片兩旁的留白：幾張慢慢變形的線描臉，跟著目前的年紀變老 */
  function lnDecor(now, r, W, H) {
    if (!window.InkFace) return;
    const left = r.dx, right = W - (r.dx + r.dw);
    if (Math.max(left, right) < W * 0.08) return;
    const trk = $("ln-track");
    const key = `${W}x${H}|${Math.round(r.dx)}|${Math.round(r.dy)}|${!trk || trk.hidden}`;
    if (!S.lnDecor || S.lnDecor.key !== key) {
      const faces = [], gapW = (w) => w * 0.8;
      for (const [x0, w] of [[0, left], [r.dx + r.dw, right]]) {
        if (w < W * 0.08) continue;
        const size = Math.min(gapW(w), H * 0.2);
        // 有時間軸時，只放在時間軸上方
        const tr = $("ln-track"), areaH = !tr || tr.hidden ? H * 0.88 : H * 0.56;
        const n = Math.max(1, Math.floor((areaH * 1.04) / (size * 1.25)));
        for (let k = 0; k < n; k++) {
          faces.push({ x: x0 + w / 2 + (Math.random() - 0.5) * w * 0.15, y: H * 0.06 + (k + 0.5) * (areaH / n), s: size * (0.8 + Math.random() * 0.25),
            a: window.InkFace.random(), b: window.InkFace.random(), t: Math.random(), sp: 0.12 + Math.random() * 0.12, red: Math.random() < 0.2, rot: (Math.random() - 0.5) * 0.2 });
        }
      }
      S.lnDecor = { key, faces, last: now };
    }
    const D = S.lnDecor, dt = Math.min(0.05, (now - D.last) / 1000); D.last = now;
    const age = Math.max(0, Math.min(1, ((S.age || S.userAge || 30) - 15) / 70));
    for (const f of D.faces) {
      f.t += dt * f.sp;
      if (f.t >= 1) { f.a = f.b; f.b = window.InkFace.random(); f.t = 0; }
      const e = f.t * f.t * (3 - 2 * f.t);
      ctx.save(); ctx.translate(f.x, f.y + Math.sin(now / 1800 + f.x) * f.s * 0.04); ctx.rotate(f.rot);
      window.InkFace.draw(ctx, 0, 0, f.s, window.InkFace.mix(f.a, f.b, e), { age, alpha: f.red ? 0.5 : 0.3, lw: Math.max(1.2, f.s / 90), color: f.red ? "#b8322a" : "#1b1714" });
      ctx.restore();
    }
  }

  /** 流年畫面：上方小一點的臉（隨年紀變老、變年輕），下方是長長的時間軸（DOM，見 renderLnTrack） */
  function lnFaceRect() {
    const crop = S.aging ? S.aging.crop : window.Aging.cropOf(S.lm, S.hairY, canvas.width, canvas.height);
    const W = canvas.width, H = canvas.height;
    // 手機上時間軸放在畫面下方（不壓在照片上），臉可以用滿整張畫布
    const narrow = window.matchMedia && window.matchMedia("(max-width: 860px)").matches;
    // 還沒出現時間軸（問年齡、計算中）時，照片放在正中間；有時間軸時往上讓位
    const tr = $("ln-track"), asking = !tr || tr.hidden;
    const availH = H * (narrow || asking ? 0.9 : 0.62), availW = W * 0.9;
    const sc = Math.min(availW / crop.cw, availH / crop.ch);
    const dw = crop.cw * sc, dh = crop.ch * sc;
    return { crop, sc, dx: (W - dw) / 2, dy: (asking ? (H - availH) / 2 : H * 0.03) + (availH - dh) / 2, dw, dh };
  }

  function liunianLoop(now) {
    S.raf = requestAnimationFrame(liunianLoop);
    const W = canvas.width, H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#e9e4d8";   // 紙色底：臉像印在紙上
    ctx.fillRect(0, 0, W, H);
    const r = lnFaceRect();
    lnDecor(now, r, W, H);
    ctx.save();
    const rad = 0;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(r.dx, r.dy, r.dw, r.dh, rad) : ctx.rect(r.dx, r.dy, r.dw, r.dh);
    ctx.clip();
    const aiOn = S.ai && S.ai.ready && S.ai.show && S.ai.snapshot === S.snapshot && S.ai.set.now === S.userAge;
    if (aiOn && window.AIAging.draw(ctx, S.ai.set, S.age, r.dx, r.dy, r.dw, r.dh)) {
      ctx.fillStyle = "rgba(27,23,20,0.72)"; ctx.fillRect(r.dx + 10, r.dy + 10, 92, 28);
      ctx.fillStyle = "#efe6d3"; ctx.font = `700 ${14}px "Noto Sans TC", sans-serif`; ctx.textBaseline = "middle"; ctx.fillText("AI 生成", r.dx + 26, r.dy + 24);
    }
    else if (S.aging) window.Aging.draw(ctx, S.aging, S.age, r.dx, r.dy, r.dw, r.dh);
    else ctx.drawImage(S.snapshot, r.crop.x0, r.crop.y0, r.crop.cw, r.crop.ch, r.dx, r.dy, r.dw, r.dh);
    ctx.restore();
    if (!S.aging || !S.age) return;
    // 該年紀走的部位：畫在縮小後的臉上
    ctx.save();
    ctx.setTransform(r.sc, 0, 0, r.sc, r.dx - r.crop.x0 * r.sc, r.dy - r.crop.y0 * r.sc);
    drawRegion(R.stageOf(S.age).key, now);
    ctx.restore();
  }

  /** 沿臉部中軸的位置換算：t = 從眉心往下的距離（負值在上方），dx = 橫向偏移 */
  function axisPoint(t, dx) {
    const m = S.result.metrics.santing;
    const b = m.points.brow, a = m.axis;
    return { x: b.x + a.x * t + a.y * dx, y: b.y + a.y * t - a.x * dx };
  }
  function alongOf(p) {
    const m = S.result.metrics.santing;
    const b = m.points.brow, a = m.axis;
    return (p.x - b.x) * a.x + (p.y - b.y) * a.y;
  }

  /** 每一段流年在臉上的發光區域（橢圓） */
  function regionFor(key) {
    const met = S.result.metrics, m = met.santing, p = met.pts;
    const D = M.dist;
    const faceL = m.upper + m.middle + m.lower;
    const band = (t0, t1, w, dx) => {
      const c = axisPoint((t0 + t1) / 2, dx || 0);
      return { cx: c.x, cy: c.y, rx: w / 2, ry: Math.abs(t1 - t0) / 2 };
    };
    const tEye = alongOf(p.eyeAInner);
    switch (key) {
      case "ears": {
        const t0 = tEye - faceL * 0.02, t1 = alongOf(p.noseBase);
        const off = m.faceWidth * 0.56, w = m.faceWidth * 0.14;
        return [band(t0, t1, w, -off), band(t0, t1, w, off)];
      }
      case "forehead":
        return [band(-m.upper, -faceL * 0.01, D(p.foreheadA, p.foreheadB) * 1.15)];
      case "browEye":
        return [band(alongOf(p.browALow) - faceL * 0.05, tEye + faceL * 0.05, m.faceWidth * 0.86)];
      case "nose":
        return [band(alongOf(p.nasion), alongOf(p.noseBase) + faceL * 0.01, D(p.alarA, p.alarB) * 2.6)];
      case "mouth":
        return [band(alongOf(p.noseBase), alongOf(p.lipMid) + faceL * 0.05, D(p.mouthA, p.mouthB) * 1.6)];
      case "chin":
        return [band(alongOf(p.lipMid) + faceL * 0.05, alongOf(p.chin) + faceL * 0.01, D(p.jawA, p.jawB) * 1.05)];
      default:
        return [];
    }
  }

  function drawRegion(key, now) {
    const s = Math.max(1, canvas.width / 900);
    const rot = Math.atan2(S.result.metrics.santing.axis.y, S.result.metrics.santing.axis.x) - Math.PI / 2;
    const pulse = 0.5 + 0.5 * Math.sin(now / 420);
    const st = S.result.stages.find((x) => x.key === key);
    const color = st.verdict === "good" ? "143,179,168" : st.verdict === "caution" ? "224,122,95" : "201,169,97";
    for (const r of regionFor(key)) {
      ctx.save();
      ctx.translate(r.cx, r.cy);
      ctx.rotate(rot);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(r.rx, r.ry));
      g.addColorStop(0, `rgba(${color},${0.30 + 0.15 * pulse})`);
      g.addColorStop(1, `rgba(${color},0)`);
      ctx.scale(1, r.ry / Math.max(r.rx, r.ry));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(r.rx, r.ry) * 1.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = `rgba(${color},${0.6 + 0.4 * pulse})`;
      ctx.lineWidth = 2 * s;
      ctx.setLineDash([8 * s, 6 * s]);
      ctx.beginPath();
      ctx.ellipse(r.cx, r.cy, r.rx, r.ry, rot, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const regs = regionFor(key);
    if (regs.length) {
      const top = regs.reduce((a, b) => (a.cy - a.ry < b.cy - b.ry ? a : b));
      const lx = regs.reduce((sum, r) => sum + r.cx, 0) / regs.length; // 耳朵有兩塊，標籤放中間
      label(`${S.age} 歲・${st.name}`, null, lx, top.cy - top.ry - 18 * s, `rgb(${color})`, "center");
    }
  }

  /** 先問年齡：用來推算不同年紀的樣子，時間軸也從這個年紀開始 */
  function renderAgeAsk() {
    hideLnTrack();
    panelEl.innerHTML = `
      <h2>流年</h2>
      <p class="muted">依傳統「百歲流年圖」，不同年紀走臉上不同部位的運。先告訴我你幾歲，拖動時間軸時，你的臉會跟著變老或變年輕。</p>
      <div class="form-label">你今年幾歲？</div>
      <div class="age-ask">
        <input class="field" id="age-input" type="number" min="1" max="99" inputmode="numeric" placeholder="例如 22" value="${S.userAge || ""}">
        <button class="btn btn-primary btn-small" id="btn-age-go" type="button">開始看流年</button>
      </div>`;
    const input = $("age-input");
    const go = () => {
      const v = Math.round(Number(input.value));
      if (!(v >= 1 && v <= 99)) { input.classList.add("shake"); setTimeout(() => input.classList.remove("shake"), 500); if (window.Sound) Sound.error(); return; }
      if (window.Sound) Sound.click();
      S.userAge = v;
      startAging();
    };
    $("btn-age-go").addEventListener("click", go);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) go(); });
    setTimeout(() => input.focus(), 50);
    stagger(panelEl);
  }

  async function startAging() {
    const agingKey = `${S.userAge}|${Math.round(S.hairY)}`;
    if (!S.aging || S.aging.key !== agingKey || S.aging.snapshot !== S.snapshot) {
      S.aging = null;
      panelEl.innerHTML = `
        <h2>流年</h2>
        <p class="muted" id="aging-msg">正在找出你的頭髮與皮膚…</p>
        <div class="progress"><div class="progress-bar" id="aging-bar"></div></div>`;
      if (S.segFor !== S.snapshot) { S.seg = await segmentSnapshot(); S.segFor = S.snapshot; }
      if (S.stage !== "liunian") return;
      if ($("aging-msg")) $("aging-msg").textContent = "正在推算你不同年紀的樣子（白髮、皺紋、臉型）…";
      const set = await window.Aging.build({
        snapshot: S.snapshot, lm: S.lm, hairY: S.hairY, W: canvas.width, H: canvas.height, age: S.userAge, seg: S.seg,
        onProgress: (p) => { const bar = $("aging-bar"); if (bar) bar.style.width = `${Math.round(p * 100)}%`; },
      });
      if (S.stage !== "liunian") return;
      set.snapshot = S.snapshot;
      set.key = agingKey;
      S.aging = set;
      if (window.Sound) Sound.shimmer();
    }
    S.age = S.userAge;
    renderLiunianPanel();
  }

  function hideLnTrack() { const t = $("ln-track"); if (t) t.hidden = true; }

  /** 照片下方的長時間軸：六段流年依判讀上色，拖曳把手換年紀 */
  function renderLnTrack() {
    const track = $("ln-track");
    if (!track) return;
    const stages = S.result.stages;
    const pct = (age) => ((age - 1) / 98) * 100;
    const segs = stages.map((x) => {
      const from = x.from, to = x.to === 99 ? 99 : x.to;
      return `<div class="ln-seg v-${x.verdict}" data-key="${x.key}" style="left:${pct(from)}%;width:${pct(to) - pct(from)}%">
        <span class="ln-seg-label">${x.label}</span><span class="ln-seg-age">${from}–${x.to === 99 ? "" : x.to}</span></div>`;
    }).join("");
    const ticks = [10, 20, 30, 40, 50, 60, 70, 80, 90].map((a) => `<span class="ln-tick" style="left:${pct(a)}%">${a}</span>`).join("");
    track.innerHTML = `
      <div class="ln-segs">${segs}</div>
      <div class="ln-ticks">${ticks}</div>
      <div class="ln-now" style="left:${pct(S.userAge)}%"><span>現在 ${S.userAge}</span></div>
      <div class="ln-fill" id="ln-fill"></div>
      <div class="ln-handle" id="ln-handle" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="ln-bubble" id="ln-bubble">${S.age} 歲</div>
      <div class="ln-drag-hint" aria-hidden="true">← 拖動時間軸 →</div>
      <input type="range" class="ln-range" id="age-range" min="1" max="99" value="${S.age}" aria-label="年紀">`;
    track.hidden = false;
    const range = $("age-range");
    range.addEventListener("input", () => { setAge(Number(range.value)); track.classList.add("used"); });
    // 只有拖時間軸的時候，整個頁面浮出許多張跟著年紀變化的臉
    if (window.InkFace) {
      S.inkField = S.inkField || window.InkFace.field();
      const f = S.inkField;
      const on = () => { f.setAge(S.age); f.start(); document.body.classList.add("ln-dragging"); };
      const off = () => { f.stop(); document.body.classList.remove("ln-dragging"); };
      range.addEventListener("pointerdown", on);
      range.addEventListener("touchstart", on, { passive: true });
      for (const ev of ["pointerup", "pointercancel", "touchend", "blur"]) range.addEventListener(ev, off);
      window.addEventListener("pointerup", off);
    }
  }

  function renderLiunianPanel() {
    panelEl.innerHTML = `
      <h2>流年</h2>
      <p class="muted">拖動照片下方的時間軸，看你在每個年紀走臉上哪個部位的運，臉也會跟著變老或變年輕。</p>
      <div class="age-big"><span id="age-num">${S.age}</span> 歲</div>
      <button class="btn btn-link" id="btn-age-edit" type="button">改年齡（現在 ${S.userAge} 歲）</button>
      <div id="ln-info"></div>
      <div class="btn-row" style="margin-top:20px">
        <button class="btn btn-ghost" id="btn-back-result" type="button">回解說總覽</button>
        <button class="btn btn-primary btn-small" id="btn-to-dir" type="button">下一步：給方向</button>
      </div>`;
    $("btn-age-edit").addEventListener("click", renderAgeAsk);
    $("btn-back-result").addEventListener("click", () => gotoStep("result"));
    $("btn-to-dir").addEventListener("click", () =>
      playTransition({ char: "向", title: "給你的方向", sub: "要面對的問題，和可以怎麼做" }, beginDirection));
    renderLnTrack();
    S.lnKey = null;
    setAge(S.age);
    renderAiAge();
    stagger(panelEl);
  }

  // ---------- 付費：AI 真實變老 ----------
  const AI_PRICE = "NT$39";
  function aiValid() { return S.ai && S.ai.snapshot === S.snapshot && S.ai.now === S.userAge; }
  function renderAiAge(msg) {
    const box = $("ai-age");
    if (!box) return;
    const ages = window.AIAging.targetAges(S.userAge);
    if (aiValid() && S.ai.busy) {
      box.innerHTML = `
        <div class="ai-age-head">AI 真實變老<span class="ai-tag">生成中</span></div>
        <p class="muted" id="ai-age-msg">${msg || "AI 正在畫你老了的樣子…"}</p>
        <div class="progress"><div class="progress-bar" id="ai-age-bar" style="width:${Math.round((S.ai.p || 0) * 100)}%"></div></div>`;
      return;
    }
    if (aiValid() && S.ai.ready) {
      const n = S.ai.set.frames.length - 1;
      box.innerHTML = `
        <div class="ai-age-head">AI 真實變老<span class="ai-tag on">已解鎖</span></div>
        <p class="muted">已畫好 ${n} 張（${S.ai.set.frames.slice(1).map((f) => f.age).join("、")} 歲）。往右拖時間軸就會看到。${msg ? `<br>${msg}` : ""}</p>
        <div class="btn-row"><button class="btn btn-ghost btn-small" id="btn-ai-toggle" type="button">${S.ai.show ? "改看程式推算版" : "改看 AI 版"}</button></div>`;
      $("btn-ai-toggle").addEventListener("click", () => { S.ai.show = !S.ai.show; renderAiAge(); });
      return;
    }
    if (!ages.length) { box.innerHTML = ""; return; }
    box.innerHTML = `
      <div class="ai-age-head">AI 真實變老<span class="ai-tag">付費</span></div>
      <p class="muted">現在看到的皺紋和白髮是程式推算的。解鎖後由 AI 照你的臉，畫出你 ${ages[0]}${ages.length > 1 ? ` 到 ${ages[ages.length - 1]}` : ""} 歲每十年真正的樣子。${msg ? `<br><span class="ai-err">${msg}</span>` : ""}</p>
      <button class="btn btn-primary btn-small" id="btn-ai-age" type="button">解鎖 ${AI_PRICE}</button>`;
    $("btn-ai-age").addEventListener("click", openAiPay);
  }

  function openAiPay() {
    const ages = window.AIAging.targetAges(S.userAge);
    let saved = "";
    try { saved = sessionStorage.getItem("mxg-unlock") || ""; } catch (e) {}
    const m = document.createElement("div");
    m.className = "pay-modal";
    m.innerHTML = `
      <div class="pay-card" role="dialog" aria-modal="true" aria-labelledby="pay-h">
        <p class="pay-kicker">AI 真實變老</p>
        <h3 id="pay-h">看見你 ${ages.join("、")} 歲的樣子</h3>
        <ul>
          <li>由 AI 照你的五官生成，共 ${ages.length} 張，拖時間軸切換</li>
          <li>和程式推算版可以來回比較</li>
        </ul>
        <p class="pay-note">付費後，這張照片的取景範圍會傳給 Google Gemini 生成圖片；其他功能仍只在你的瀏覽器裡運算。本站不保存照片。</p>
        <div class="pay-price">${AI_PRICE}<small>／次</small></div>
        <label class="pay-label" for="pay-code">展示用解鎖碼（MVP 階段代替金流）</label>
        <input class="pay-input" id="pay-code" type="password" autocomplete="off" value="${saved.replace(/"/g, "")}">
        <div class="btn-row">
          <button class="btn btn-ghost" type="button" id="pay-cancel">取消</button>
          <button class="btn btn-primary" type="button" id="pay-ok">同意並生成</button>
        </div>
      </div>`;
    document.body.appendChild(m);
    const close = () => m.remove();
    m.addEventListener("click", (e) => { if (e.target === m) close(); });
    m.querySelector("#pay-cancel").addEventListener("click", close);
    m.querySelector("#pay-ok").addEventListener("click", () => {
      const code = m.querySelector("#pay-code").value.trim();
      if (!code) { m.querySelector("#pay-code").classList.add("shake"); return; }
      try { sessionStorage.setItem("mxg-unlock", code); } catch (e) {}
      close();
      runAiAge(code);
    });
    setTimeout(() => m.querySelector("#pay-code").focus(), 50);
  }

  async function runAiAge(code) {
    const crop = S.aging ? S.aging.crop : window.Aging.cropOf(S.lm, S.hairY, canvas.width, canvas.height);
    S.ai = { snapshot: S.snapshot, now: S.userAge, busy: true, ready: false, show: true, p: 0 };
    const mine = S.ai;
    renderAiAge();
    try {
      const set = await window.AIAging.generate({
        snapshot: S.snapshot, crop, now: S.userAge, code,
        onProgress: (p, age) => {
          mine.p = p;
          const bar = $("ai-age-bar"); if (bar) bar.style.width = `${Math.round(p * 100)}%`;
          const msg = $("ai-age-msg"); if (msg && age) msg.textContent = `AI 正在畫你 ${age} 歲的樣子…（每張約 10 秒）`;
        },
        onFrame: (st) => { mine.set = st; mine.ready = true; },
      });
      mine.set = set; mine.busy = false; mine.ready = true;
      if (S.ai !== mine) return;
      if (window.Sound) Sound.shimmer();
      // 直接帶到第一張 AI 年紀，讓人馬上看到差別
      if (S.stage === "liunian") { setAge(set.frames[1] ? set.frames[1].age : S.age); renderAiAge(); }
    } catch (e) {
      if (S.ai !== mine) return;
      S.ai = null;
      if (/解鎖碼/.test(e.message)) { try { sessionStorage.removeItem("mxg-unlock"); } catch (x) {} }
      if (S.stage === "liunian") renderAiAge(e.message);
    }
  }

  function setAge(age) {
    if (age !== S.age) tickThrottled();
    S.age = age;
    $("age-num").textContent = age;
    const range = $("age-range");
    if (range && Number(range.value) !== age) range.value = age;
    const bubble = $("ln-bubble");
    if (bubble) { bubble.textContent = `${age} 歲`; bubble.style.left = `${((age - 1) / 98) * 100}%`; }
    const handle = $("ln-handle"), fill = $("ln-fill");
    if (handle) handle.style.left = `${((age - 1) / 98) * 100}%`;
    if (fill) fill.style.width = `${((age - 1) / 98) * 100}%`;
    if (S.inkField) S.inkField.setAge(age);
    const st = R.stageOf(age);
    if (st.key === S.lnKey) return;
    if (S.lnKey && window.Sound) {
      const v = S.result.stages.find((x) => x.key === st.key).verdict;
      Sound.chord(v === "unknown" ? "neutral" : v);
    }
    S.lnKey = st.key;
    document.querySelectorAll(".ln-seg").forEach((el) => el.classList.toggle("active", el.dataset.key === st.key));
    const ev = S.result.stages.find((x) => x.key === st.key);
    $("ln-info").innerHTML = `
      <div class="chain" style="margin-top:20px">
        <div class="chain-step key">
          <div class="label">運勢・<span class="v-text v-${ev.verdict}">${ev.label}</span></div>
          ${ev.why ? `<div class="text mk">${markText(ev.why)}</div>` : ""}
          <div class="text mk" style="margin-top:6px">${markText(ev.reading)}</div>
        </div>
        <div class="chain-step">
          <div class="label">部位</div>
          <div class="text">${ev.from}–${ev.to === 99 ? "" : ev.to} 歲走<b>${ev.name}</b>運</div>
          <div class="source">${ev.points}</div>
          ${ev.src && ev.src[0] ? `<div class="quote">「${ev.src[0].text}」<span class="cite">${window.Sources.cite(ev.src[0])}</span></div>` : ""}
        </div>
      </div>`;
    stagger($("ln-info"));
  }

  // ---------- 給方向 ----------
  function beginDirection() {
    setStage("direction");
    cancelAnimationFrame(S.raf);
    S.result.idx = S.result.items.length;
    S.animStart = performance.now();
    S.raf = requestAnimationFrame(function loop(now) {
      const t = Math.min(1, (now - S.animStart) / 1200);
      drawBase();
      drawOverview(t);
      if (t < 1) S.raf = requestAnimationFrame(loop);
    });
    renderDirectionPanel();
  }

  function renderDirectionPanel() {
    if (window.Sound) Sound.shimmer();
    const d = S.result.dir;
    const li = (arr) => arr.map((x) => `<li>${x}</li>`).join("");
    panelEl.innerHTML = `
      <h2>給你的方向</h2>
      <div class="dir-block">
        <div class="label">相書說你要面對的問題</div>
        ${d.challenges.length ? `<ul class="dir-list caution">${li(d.challenges)}</ul>` : `<p class="muted">十個部位裡沒有相書所忌的項目。</p>`}
      </div>
      <div class="dir-block">
        <div class="label">可以怎麼做</div>
        ${d.advice.length ? `<ul class="dir-list">${d.advice.map((a) => `<li><b>${a.name}</b>　${a.text}</li>`).join("")}</ul>` : ""}
        ${nextCards()}
      </div>
      <div class="btn-row" style="margin-top:20px">
        <button class="btn btn-ghost" id="btn-back-ln" type="button">回流年</button>
        <button class="btn btn-ghost" id="btn-save1" type="button">儲存相圖</button>
      </div>
      <div class="btn-row"><button class="btn btn-link" id="btn-again2" type="button">重新測量</button></div>
      <p class="muted" style="margin-top:16px">以上全部依傳統相書的說法推算，好的壞的都照實說。面相是前人的經驗，不是定數。</p>`;
    $("btn-back-ln").addEventListener("click", () => gotoStep("liunian"));
    $("btn-save1").addEventListener("click", saveChart);
    if ($("btn-to-morph")) $("btn-to-morph").addEventListener("click", () => { cancelAnimationFrame(S.raf); window.Morph.begin(); });
    stagger(panelEl);
    $("btn-again2").addEventListener("click", restart);
  }

  // ---------- 書法寫字（轉場大字） ----------
  // 筆順資料：hanzi-writer-data（Make Me a Hanzi，楷體筆畫輪廓＋中線）
  const STROKES = {};
  function loadStrokes(ch) {
    if (!(ch in STROKES)) {
      STROKES[ch] = assetsReady.then(() => fetch(ASSETS.hanzi(ch)))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    return STROKES[ch];
  }
  ["對", "定", "解", "流", "向", "筊"].forEach(loadStrokes);

  /**
   * 在 container 裡逐筆寫出一個字，回傳總時間（毫秒）；沒有筆順資料時回傳 0（改用備用動畫）
   * 質感：筆畫輪廓當 clipPath，沿中線以粗筆「刷」過；外層濾鏡做出毛邊與墨暈
   */
  async function writeChar(container, ch, D) {
    const data = await Promise.race([loadStrokes(ch), wait(600).then(() => null)]);
    if (!data || !data.strokes) return 0;
    const NS = "http://www.w3.org/2000/svg";
    const uid = "w" + Math.random().toString(36).slice(2, 7);
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 1024 1024");
    svg.setAttribute("class", "brush-svg");
    let defs = `
      <linearGradient id="${uid}g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1024" y2="1024">
        <stop offset="0" stop-color="#a77d32"/><stop offset="0.55" stop-color="#d9b968"/><stop offset="1" stop-color="#f1dc9c"/>
      </linearGradient>
      <filter id="${uid}f" x="-15%" y="-15%" width="130%" height="130%">
        <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="7" result="n1"/>
        <feDisplacementMap in="SourceGraphic" in2="n1" scale="16" xChannelSelector="R" yChannelSelector="G" result="rough"/>
        <feTurbulence type="fractalNoise" baseFrequency="0.012 0.55" numOctaves="2" seed="3" result="grain"/>
        <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.6 1.62" result="dry"/>
        <feComposite in="rough" in2="dry" operator="in" result="textured"/>
        <feGaussianBlur in="rough" stdDeviation="7" result="bleed"/>
        <feComponentTransfer in="bleed" result="bleedSoft"><feFuncA type="linear" slope="0.35"/></feComponentTransfer>
        <feMerge><feMergeNode in="bleedSoft"/><feMergeNode in="textured"/></feMerge>
      </filter>`;
    let body = "";
    data.strokes.forEach((d, i) => {
      defs += `<clipPath id="${uid}c${i}"><path d="${d}"/></clipPath>`;
      const med = data.medians[i].map((p, j) => `${j ? "L" : "M"}${p[0]} ${p[1]}`).join(" ");
      body += `<path class="brush-ink" d="${med}" clip-path="url(#${uid}c${i})"/>`;
    });
    svg.innerHTML = `<defs>${defs}</defs><g filter="url(#${uid}f)"><g transform="translate(0, 900) scale(1, -1)" stroke="url(#${uid}g)" stroke-width="190" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</g></g>`;
    container.innerHTML = "";
    container.appendChild(svg);
    const paths = [...svg.querySelectorAll(".brush-ink")];
    const lens = paths.map((p) => p.getTotalLength() + 190);
    // 起筆慢、行筆快、收筆慢；整個字控制在約 1.7 秒
    const raw = lens.map((L) => Math.max(160, Math.min(520, (L / 1024) * 720)));
    const gap = 70;
    const total = raw.reduce((a, b) => a + b + gap, 0);
    const k = Math.min(1, (1700 * D) / total);
    let t = 0;
    paths.forEach((p, i) => {
      const L = lens[i];
      p.style.strokeDasharray = `${L} ${L}`;
      p.style.strokeDashoffset = `${L}`;
      const dur = raw[i] * k;
      p.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }],
        { duration: dur, delay: t, easing: "cubic-bezier(.5,.05,.35,1)", fill: "forwards" });
      setTimeout(() => window.Sound && Sound.brush(Math.min(0.3, dur / 1000)), t);
      t += dur + gap * k;
    });
    return t;
  }

  // ---------- 解說文字標色：原文、白話重點、你的量測 ----------
  /**
   * 解說裡混著三種句子：引用的古籍原文、白話的重點、描述你量到什麼。
   * 依句子特徵標上不同顏色，讀的人可以直接跳到重點。
   */
  function markText(raw) {
    if (!raw) return "";
    const esc = (t) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const sents = [];
    let buf = "", depth = 0;
    // 以「。」「；」切句（引號裡的不切）；引文以「。」」結尾時也在那裡切開
    for (const ch of raw) {
      const prev = buf.slice(-1);
      buf += ch;
      if (ch === "「") depth++;
      else if (ch === "」") {
        depth = Math.max(0, depth - 1);
        if (depth === 0 && prev === "。") { sents.push(buf); buf = ""; }
      } else if ((ch === "。" || ch === "；") && depth === 0) { sents.push(buf); buf = ""; }
    }
    if (buf.trim()) sents.push(buf);
    const inline = (t) => esc(t)
      .replace(/「([^」]*)」/g, '<q class="mk-q">「$1」</q>')
      .replace(/《([^》]*)》/g, '<span class="mk-b">《$1》</span>');
    const isNote = (t) => /量不到|無特別斷語/.test(t);
    return sents.map((s0) => {
      const t = s0.trim();
      let m;
      if ((m = t.match(/^(照原文直說|照原文)：([\s\S]*)$/))) return `<span class="mk-k">${inline(m[2])}</span>`;
      if ((m = t.match(/^(加分|扣分)：([\s\S]*)$/))) return `<span class="mk-k"><span class="mk-tag ${m[1] === "加分" ? "plus" : "minus"}">${m[1]}</span>${inline(m[2])}</span>`;
      if (t.includes("「")) {
        // 引文之後若還有自己的白話結論，那一段另外標成重點
        const cut = t.lastIndexOf("」") + 1;
        const head = t.slice(0, cut), tail = t.slice(cut);
        const tailText = tail.replace(/^[，、；：]/, "");
        if (tailText.replace(/[。，；、\s]/g, "").length > 5) {
          return `<span class="mk-src">${inline(head)}</span>${tail.match(/^[，、；：]/) ? esc(tail[0]) : ""}<span class="${isNote(tailText) ? "mk-n" : "mk-k"}">${inline(tailText)}</span>`;
        }
        return `<span class="mk-src">${inline(t)}</span>`;
      }
      if (isNote(t)) return `<span class="mk-n">${inline(t)}</span>`;
      if (/^(另外，)?你/.test(t)) return `<span class="mk-o">${inline(t)}</span>`;
      return `<span class="mk-k">${inline(t)}</span>`;
    }).join("");
  }
  const MARK_LEGEND = `<div class="mk-legend"><span class="mk-o">你的量測</span><span class="mk-q">「古籍原文」</span><span class="mk-k">白話重點</span></div>`;

  // ---------- 古籍原文：線裝書（js/book.js） ----------
  function bookHTML(sources) {
    return `<div class="label">古籍原文<span class="label-hint">點書頁可以翻頁</span></div>
      <div class="book-host" id="book-host" data-n="${sources.length}"></div>`;
  }
  function initBook(sources) {
    const host = $("book-host");
    if (host && window.Book) window.Book.mount(host, sources);
  }

  // ---------- 儲存相圖 ----------
  function saveChart() {
    if (!S.result) return;
    if (window.Sound) Sound.shutter();
    const W = canvas.width, H = canvas.height;
    // 1. 在主畫布上畫出完整相圖（臉＋三停＋各項量測線）
    const prevIdx = S.result.idx;
    drawBase();
    S.result.idx = 0;
    drawSanting(1);
    S.result.idx = S.result.items.length;
    drawOverview(1);
    S.result.idx = prevIdx;
    // 2. 組合：左邊相圖，右邊文字
    const side = Math.round(Math.max(460, H * 0.75));
    const out = document.createElement("canvas");
    out.width = W + side; out.height = Math.max(H, 900);
    const g = out.getContext("2d");
    g.fillStyle = "#0f0d0b"; g.fillRect(0, 0, out.width, out.height);
    g.drawImage(canvas, 0, (out.height - H) / 2);
    const x0 = W + 40, s = side / 460;
    g.fillStyle = "#c9a961";
    g.font = `900 ${44 * s}px "Noto Serif TC", serif`;
    g.fillText("面相館・相圖", x0, 70 * s);
    g.fillStyle = "#b9ae98";
    g.font = `400 ${15 * s}px "Noto Sans TC", sans-serif`;
    g.fillText(new Date().toLocaleDateString("zh-TW"), x0, 100 * s);
    let y = 150 * s;
    const VC = { good: "#8fb3a8", neutral: "#b9ae98", caution: "#e07a5f" };
    const VT = { good: "有利", neutral: "中性", caution: "相書所忌" };
    for (const it of S.result.items) {
      g.fillStyle = "#efe6d2";
      g.font = `700 ${20 * s}px "Noto Serif TC", serif`;
      g.fillText(it.name, x0, y);
      g.font = `400 ${17 * s}px "Noto Sans TC", sans-serif`;
      g.fillText(it.title, x0 + 70 * s, y);
      g.fillStyle = VC[it.verdict];
      g.fillText(VT[it.verdict], x0 + 300 * s, y);
      y += 40 * s;
    }
    if (S.jiao && S.jiao.result) {
      y += 16 * s;
      g.fillStyle = "#c9a961";
      g.font = `700 ${18 * s}px "Noto Sans TC", sans-serif`;
      g.fillText(`擲筊・${S.jiao.result.category.name}・${S.jiao.age} 歲`, x0, y);
      y += 44 * s;
      g.fillStyle = VC[S.jiao.result.verdict];
      g.font = `900 ${40 * s}px "Noto Serif TC", serif`;
      g.fillText(S.jiao.result.name, x0, y);
      y += 20 * s;
    }
    g.fillStyle = "#8a8070";
    g.font = `400 ${13 * s}px "Noto Sans TC", sans-serif`;
    g.fillText("依《神相全編》等古籍推算，僅供參考，不是定數。", x0, out.height - 40 * s);
    // 3. 下載
    out.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `面相館_相圖_${new Date().toISOString().slice(0, 10)}.png`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }, "image/png");
    // 4. 還原目前畫面
    if (S.stage === "jiao") drawJiaoScene(S.jiao.anim, S.jiao.anim ? S.jiao.anim.start + 5000 : performance.now());
    else { drawBase(); drawOverview(1); }
  }

  // ---------- 過場動畫 ----------
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const REDUCED = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let transitioning = false;

  /**
   * 墨色轉場：墨從中心暈開 → 大字筆刷式寫出、印章蓋下、標題浮現 → onMid（在遮住時切換畫面）→ 由下往上收起
   */
  async function playTransition({ char, title, sub }, onMid) {
    if (transitioning) return;
    transitioning = true;
    const D = REDUCED ? 0.35 : 1;
    const el = $("trans"), ink = el.querySelector(".trans-ink");
    const chEl = $("trans-char"), seal = $("trans-seal"), rule = $("trans-rule");
    const tEl = $("trans-title"), sEl = $("trans-sub");
    chEl.innerHTML = ""; tEl.textContent = title; sEl.textContent = sub || "";
    el.hidden = false;
    if (window.Sound) Sound.whoosh(0.55);
    const anims = [];
    const go = (node, frames, opts) => { const a = node.animate(frames, { fill: "forwards", ...opts }); anims.push(a); return a; };
    try {
      await go(ink, [{ clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(80% at 50% 50%)" }],
        { duration: 560 * D, easing: "cubic-bezier(.7,0,.3,1)" }).finished;
      if (window.Sound) { Sound.gong(); Sound.duck(3); }
      // 逐筆寫字；沒有筆順資料時退回筆刷式揭露
      let writeMs = await writeChar(chEl, char, D);
      if (!writeMs) {
        chEl.textContent = char;
        chEl.classList.add("fallback");
        go(chEl, [{ clipPath: "inset(0 100% 0 0)", transform: "translateY(10px)" }, { clipPath: "inset(0 0% 0 0)", transform: "none" }],
          { duration: 620 * D, easing: "cubic-bezier(.2,.7,.2,1)" });
        writeMs = 620 * D;
      }
      go(rule, [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: 420 * D, delay: 200 * D, easing: "cubic-bezier(.2,.7,.2,1)" });
      go(tEl, [{ opacity: 0, transform: "translateY(12px)", letterSpacing: "0.6em" }, { opacity: 1, transform: "none", letterSpacing: "0.3em" }],
        { duration: 520 * D, delay: 260 * D, easing: "cubic-bezier(.2,.7,.2,1)" });
      go(sEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 * D, delay: 420 * D });
      await wait(writeMs);
      setTimeout(() => window.Sound && Sound.stamp(), 60);
      await go(seal, [{ opacity: 0, transform: "scale(2.2) rotate(-18deg)" }, { opacity: 1, transform: "scale(1) rotate(-6deg)" }],
        { duration: 280 * D, easing: "cubic-bezier(.3,1.5,.5,1)" }).finished;
      await wait(260 * D);
      if (onMid) await onMid();
      await wait(380 * D);
      await go(el, [{ clipPath: "inset(0 0 0 0)" }, { clipPath: "inset(0 0 100% 0)" }],
        { duration: 620 * D, easing: "cubic-bezier(.7,0,.3,1)" }).finished;
    } finally {
      anims.forEach((a) => a.cancel());
      chEl.innerHTML = "";
      chEl.classList.remove("fallback");
      el.hidden = true;
      transitioning = false;
    }
  }

  /** 從開場進入主畫面：先點燈，再轉場 */
  async function enterApp(opts, onMid) {
    introEl.classList.add("lit");
    await wait(REDUCED ? 100 : 650);
    await playTransition(opts, () => {
      introEl.hidden = true;
      appEl.hidden = false;
      if (onMid) return onMid();
    });
  }

  /** 面板內容逐行浮現 */
  function stagger(root) {
    if (!root) return;
    const sel = ":scope > *, :scope .chain > .chain-step, :scope .dir-list > li, :scope .overview > li, :scope .factor-list > li";
    root.querySelectorAll(sel).forEach((el, i) => {
      el.classList.remove("rise");
      void el.offsetWidth;
      el.style.animationDelay = `${Math.min(i, 16) * 55}ms`;
      el.classList.add("rise");
    });
  }

  /** 解說換項時，一道金光由上往下掃過臉 */
  function drawSweep(t) {
    if (t > 0.45 || !S.lm) return;
    const k = t / 0.45;
    const top = S.lm[M.LM.foreheadTop].y * canvas.height - 40;
    const bottom = S.lm[M.LM.chin].y * canvas.height + 20;
    const y = top + (bottom - top) * k;
    const g = ctx.createLinearGradient(0, y - 60, 0, y + 2);
    g.addColorStop(0, "rgba(201,169,97,0)");
    g.addColorStop(1, `rgba(201,169,97,${0.5 * (1 - k)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, y - 60, canvas.width, 62);
  }

  // ---------- 校準數據 ----------
  const CALIB_KEY = "mianxiang-calib-v2";
  const CALIB_COLS = ["time", "upper", "middle", "lower", "eyesGap", "faceEyes", "lw", "foreJaw", "jawFace",
    "yintang", "browExt", "lidGap", "noseLen", "alar", "mouthW", "corner", "philtrum", "eyeOpen", "lipUL", "lipThick", "chin"];
  function loadCalib() {
    try { return JSON.parse(localStorage.getItem(CALIB_KEY) || "[]"); } catch (e) { return []; }
  }
  function saveCalib(m) {
    const r = [new Date().toISOString().slice(0, 16).replace("T", " "),
      m.santing.share.upper, m.santing.share.middle, m.santing.share.lower,
      m.eyes.gapRatio, m.eyes.faceRatio, m.shape.lw, m.shape.foreJaw, m.shape.jawFace,
      m.yintang.ratio, m.brow.ext, m.brow.lidGap, m.nose.lenRatio, m.nose.widthRatio,
      m.mouth.widthRatio, m.mouth.cornerLift, m.philtrum.ratio,
      m.eyeShape.open, m.lips.upperLower, m.lips.thick, m.chin.ratio]
      .map((v) => (typeof v === "number" ? v.toFixed(4) : v));
    try {
      const all = loadCalib();
      all.push(r);
      localStorage.setItem(CALIB_KEY, JSON.stringify(all.slice(-200)));
    } catch (e) { /* 無法儲存時略過 */ }
  }
  function calibCSV() {
    return [CALIB_COLS.join(",")].concat(loadCalib().map((r) => r.join(","))).join("\n");
  }
  function renderCalibPanel() {
    const n = loadCalib().length;
    panelEl.innerHTML = `
      <div class="calib">
        <h2>校準數據</h2>
        <p>每量一張臉，就自動記錄一筆原始數值（只存在這台電腦的瀏覽器）。目前 <b style="color:var(--gold)">${n}</b> 筆。</p>
        <p class="muted">建議量 10 到 15 個不同的人，再按「全部複製」貼給開發者，用來重新訂分級門檻。</p>
        <textarea readonly id="calib-text">${calibCSV()}</textarea>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary btn-small" id="btn-calib-copy" type="button">全部複製</button>
          <button class="btn btn-ghost" id="btn-calib-clear" type="button">清除</button>
          <button class="btn btn-ghost" id="btn-calib-back" type="button">返回</button>
        </div>
        <p class="muted" id="calib-msg" style="margin-top:8px"></p>
      </div>`;
    $("btn-calib-copy").addEventListener("click", async () => {
      const ta = $("calib-text");
      try { await navigator.clipboard.writeText(ta.value); $("calib-msg").textContent = "已複製。"; }
      catch (e) { ta.select(); document.execCommand("copy"); $("calib-msg").textContent = "已複製（若失敗，請手動全選文字複製）。"; }
    });
    $("btn-calib-clear").addEventListener("click", () => {
      if ($("btn-calib-clear").dataset.confirm !== "1") {
        $("btn-calib-clear").dataset.confirm = "1";
        $("btn-calib-clear").textContent = "再按一次確認清除";
        return;
      }
      try { localStorage.removeItem(CALIB_KEY); } catch (e) {}
      renderCalibPanel();
    });
    $("btn-calib-back").addEventListener("click", () => showItem(S.result.items.length));
    stagger(panelEl);
  }

  // ---------- 擲筊 ----------
  function beginJiao() {
    setStage("jiao");
    setHint("");
    cancelAnimationFrame(S.raf);
    S.jiao = { category: S.jiao ? S.jiao.category : null, age: S.age || 25, question: "", result: null, anim: null };
    drawJiaoScene(null, performance.now());
    renderJiaoPanel();
  }

  const GROUND = 0.66; // 地面在畫面高度的比例

  /** 筊杯：上下兩個圓弧圍成的新月形；side = 1 凸面（朱紅），-1 平面（木色） */
  function drawBlock(x, y, size, rot, flip) {
    const R = size;
    const sy = Math.cos(flip);
    const convex = sy >= 0;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, Math.max(0.06, Math.abs(sy)));
    ctx.translate(0, -R * 0.2);
    const crescent = () => {
      ctx.beginPath();
      ctx.arc(0, 0, R, -0.562, Math.PI + 0.562, false);
      ctx.arc(0, -0.45 * R, 0.85 * R, Math.PI + 0.098, -0.098, true);
      ctx.closePath();
    };
    crescent();
    if (convex) {
      const g = ctx.createRadialGradient(-R * 0.2, R * 0.35, R * 0.05, 0, R * 0.3, R * 1.1);
      g.addColorStop(0, "#e2584b");
      g.addColorStop(0.6, "#a8261e");
      g.addColorStop(1, "#5c120e");
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = "rgba(255,220,200,0.25)";
      ctx.lineWidth = R * 0.03;
      ctx.stroke();
    } else {
      ctx.fillStyle = "#d7a77a";
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = "rgba(120,72,40,0.35)";
      ctx.lineWidth = R * 0.02;
      for (let i = -3; i <= 3; i++) {
        ctx.beginPath();
        ctx.ellipse(0, R * 0.9, R * (0.9 + i * 0.08), R * (0.55 + i * 0.05), 0, Math.PI, 0);
        ctx.stroke();
      }
      ctx.restore();
      crescent();
      ctx.strokeStyle = "#8a2019";
      ctx.lineWidth = R * 0.06;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 擲筊場景；anim = { start, finalFlips:[a,b] } */
  function drawJiaoScene(anim, now) {
    drawBase();
    ctx.fillStyle = "rgba(15,13,11,0.55)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const W = canvas.width, H = canvas.height;
    const gy = H * GROUND, size = H * 0.13;
    // 地面光暈
    const lg = ctx.createRadialGradient(W / 2, gy + size * 0.4, 0, W / 2, gy + size * 0.4, W * 0.35);
    lg.addColorStop(0, "rgba(201,169,97,0.18)");
    lg.addColorStop(1, "rgba(201,169,97,0)");
    ctx.fillStyle = lg;
    ctx.fillRect(0, 0, W, H);

    const T = 2000;
    const t = anim ? Math.min(1, (now - anim.start) / T) : 1;
    const hop = (u) => {
      if (u < 0.55) { const k = u / 0.55; return 4 * k * (1 - k); }
      if (u < 0.75) { const k = (u - 0.55) / 0.2; return 0.18 * 4 * k * (1 - k); }
      if (u < 0.86) { const k = (u - 0.75) / 0.11; return 0.05 * 4 * k * (1 - k); }
      return 0;
    };
    const easeO = (u) => 1 - Math.pow(1 - Math.min(1, u), 3);
    [-1, 1].forEach((dir, i) => {
      const finalFlip = anim ? anim.finalFlips[i] : 0;
      const delay = i * 0.04;
      const u = Math.max(0, Math.min(1, (t - delay) / (1 - delay)));
      const h = anim ? hop(u) * H * 0.42 : 0;
      const flip = anim ? finalFlip * easeO(u / 0.86) : finalFlip;
      const x = W / 2 + dir * size * 1.35 + (anim ? dir * size * 0.5 * easeO(u) : 0);
      const rot = anim ? dir * (0.6 * (1 - easeO(u)) + 0.25) : dir * 0.25;
      // 影子
      ctx.save();
      ctx.fillStyle = `rgba(0,0,0,${0.45 - 0.3 * (h / (H * 0.42))})`;
      ctx.beginPath();
      ctx.ellipse(x, gy + size * 0.55, size * (1 - 0.4 * h / (H * 0.42)), size * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      drawBlock(x, gy - h, size, rot, flip);
    });

    // 落定後蓋上結果印章
    if (anim && anim.result && t >= 1) {
      const k = Math.min(1, (now - anim.start - T) / 380);
      const sc = 1 + 1.2 * (1 - easeO(k));
      const s = Math.max(1, W / 900);
      const color = anim.result.verdict === "good" ? "#8fb3a8" : anim.result.verdict === "caution" ? "#e07a5f" : COLOR.gold;
      ctx.save();
      ctx.globalAlpha = Math.min(1, k * 1.5);
      ctx.translate(W / 2, H * 0.28);
      ctx.rotate(-0.08);
      ctx.scale(sc, sc);
      ctx.strokeStyle = color;
      ctx.lineWidth = 4 * s;
      const bw = 210 * s, bh = 96 * s;
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
      ctx.fillStyle = color;
      ctx.font = `900 ${58 * s}px "Noto Serif TC", serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(anim.result.name, 0, 4 * s);
      ctx.restore();
    }
    return t;
  }

  function throwJiao() {
    const J = S.jiao;
    if (!J.category || (S.jiao.anim && !S.jiao.result)) return;
    const age = Math.max(1, Math.min(99, Number($("jiao-age").value) || 25));
    J.age = age;
    J.question = $("jiao-q").value.trim();
    const res = R.jiao(S.result.items, S.result.stages, J.category, age);
    // 凸面朝上：flip 為 2π 的整數倍；平面朝上：奇數個 π
    const conv = 6 * Math.PI, flat = 7 * Math.PI;
    const flips = res.key === "sheng" ? [conv, flat] : res.key === "xiao" ? [flat, flat + 2 * Math.PI] : [conv, conv + 2 * Math.PI];
    J.result = null;
    J.anim = { start: performance.now(), finalFlips: flips, result: res };
    if (window.Sound) {
      Sound.toss();
      setTimeout(() => Sound.chord(res.verdict), 2250);
      // 依兩個筊的彈跳時間點排程碰撞聲（見 drawJiaoScene 的 hop）
      [[0.55, 1], [0.75, 0.5], [0.86, 0.25]].forEach(([u, v]) => {
        Sound.clack(v, u * 2.0);
        Sound.clack(v * 0.9, (0.04 + u * 0.96) * 2.0);
      });
      Sound.stamp && setTimeout(() => Sound.stamp(), 2050);
    }
    renderJiaoPanel(true);
    cancelAnimationFrame(S.raf);
    const loop = (now) => {
      const t = drawJiaoScene(J.anim, now);
      if (t >= 1 && !J.result) { J.result = res; renderJiaoPanel(); }
      if (now - J.anim.start < 2600) S.raf = requestAnimationFrame(loop);
    };
    S.raf = requestAnimationFrame(loop);
  }

  function renderJiaoPanel(throwing) {
    const J = S.jiao;
    const cats = R.JIAO_CATEGORIES.map((c) => `
      <button type="button" class="cat-btn ${J.category === c.key ? "active" : ""}" data-cat="${c.key}">
        ${c.name}<small>${c.note}</small>
      </button>`).join("");
    if (!J.result) {
      panelEl.innerHTML = `
        <h2>擲筊</h2>
        <p>心裡想一個問題，選類別、填年齡，再擲筊。結果依你的面相和這個年紀的流年推算，不是隨機。</p>
        <div class="form-label">問題類別</div>
        <div class="cat-row">${cats}</div>
        <div class="form-label">你現在幾歲</div>
        <input class="field age-field" id="jiao-age" type="number" min="1" max="99" value="${J.age}">
        <div class="form-label">想問的事（可不填）</div>
        <input class="field" id="jiao-q" type="text" maxlength="40" placeholder="例如：我該不該換工作？" value="${J.question.replace(/"/g, "&quot;")}">
        <div class="btn-row" style="margin-top:20px">
          <button class="btn btn-primary" id="btn-throw" type="button" ${!J.category || throwing ? "disabled" : ""}>${throwing ? "筊落中…" : "擲筊"}</button>
          <button class="btn btn-ghost" id="btn-back-dir" type="button">回方向</button>
        </div>
        <p class="muted" style="margin-top:12px">同一張臉、同一類問題、同一個年紀，結果永遠一樣。</p>`;
      panelEl.querySelectorAll("[data-cat]").forEach((el) => el.addEventListener("click", () => {
        J.category = el.dataset.cat;
        J.age = Number($("jiao-age").value) || J.age;
        J.question = $("jiao-q").value;
        renderJiaoPanel();
      }));
      $("btn-throw").addEventListener("click", throwJiao);
      $("btn-back-dir").addEventListener("click", beginDirection);
      if (!throwing) stagger(panelEl);
      return;
    }
    const r = J.result;
    const sc = (v) => `<span class="sc ${v > 0 ? "p" : v < 0 ? "m" : "z"}">${v > 0 ? "+1" : v < 0 ? "−1" : "0"}</span>`;
    const esc = (t) => String(t).replace(/</g, "&lt;");
    panelEl.innerHTML = `
      <div class="item-count">${r.category.name}・${J.age} 歲</div>
      ${J.question ? `<div class="question-echo">「${esc(J.question)}」</div>` : ""}
      <div class="jiao-result-name v-${r.verdict}">${r.name}</div>
      <p class="muted">${r.face}</p>
      <p class="dir-summary">${r.text}</p>
      <div class="dir-block">
        <div class="label">綜合判讀</div>
        <div class="text" style="color:var(--paper)">${r.synthesis}</div>
      </div>
      <div class="dir-block">
        <div class="label">逐條依據</div>
        <ul class="factor-list detailed">${r.factors.map((f) => `
          <li>${sc(f.score)}<div>
            <div class="f-title"><b>${f.name}</b>　${esc(f.text)}</div>
            <div class="f-detail mk">${markText(f.detail)}</div>
            ${f.src ? `<div class="f-cite">${window.Sources.cite(f.src)}</div>` : ""}
          </div></li>`).join("")}</ul>
        <div class="total-line">合計 ${r.total > 0 ? "+" : ""}${r.total}（+2 以上聖筊，−2 以下陰筊，其餘笑筊）</div>
      </div>
      <div class="dir-block">
        <div class="label">接下來（建議，非相書原文）</div>
        <div class="text" style="color:var(--paper)">${r.prep}</div>
      </div>
      <div class="btn-row" style="margin-top:20px">
        <button class="btn btn-primary btn-small" id="btn-ask-again" type="button">換個問題</button>
        <button class="btn btn-ghost" id="btn-save2" type="button">儲存相圖</button>
        <button class="btn btn-ghost" id="btn-back-dir2" type="button">回方向</button>
      </div>
      ${funCard()}
      <div class="btn-row"><button class="btn btn-link" id="btn-again3" type="button">重新測量</button></div>
      <p class="muted" style="margin-top:16px">這個結果依《神相全編》等古籍推算，是參考方向。面相是前人的經驗，不是定數，就像廟裡擲筊，不保證 100% 準確，路還是自己走的。</p>
      <p class="muted">${window.Sources.NOTE}</p>`;
    $("btn-ask-again").addEventListener("click", () => {
      J.result = null; J.anim = null;
      drawJiaoScene(null, performance.now());
      renderJiaoPanel();
    });
    $("btn-save2").addEventListener("click", saveChart);
    $("btn-back-dir2").addEventListener("click", beginDirection);
    $("btn-again3").addEventListener("click", restart);
    bindFun();
    stagger(panelEl);
  }

  /** 看完面相後的去處：沒玩過的排前面、用醒目的黑底；玩過的退到後面、變淡並標「已玩過」 */
  function nextCards() {
    let createDone = false;
    try { createDone = localStorage.getItem("mxg-visited-create") === "1"; } catch (e) {}
    const morphDone = !!(S.visited && S.visited.morph);
    const morph = window.Morph ? { done: morphDone, html: (cls) => `<button class="morph-cta ${cls}" id="btn-to-morph" type="button">
            <span class="morph-cta-kicker">趣味時間${morphDone ? "・已玩過" : ""}</span>
            <span class="morph-cta-title">${morphDone ? "再玩一次變臉" : "變臉：變成你想成為的人"}</span>
            <span class="morph-cta-sub">照相書的標準一步步改五官，最後兩張臉並排對照</span>
          </button>` } : null;
    const create = { done: createDone, html: (cls) => `<a class="morph-cta ${cls}" href="create.html">
            <span class="morph-cta-kicker">${createDone ? "角色相譜・已看過" : "下一站"}</span>
            <span class="morph-cta-title">${createDone ? "再去捏一個角色" : "角色相譜：從命運生成一張臉"}</span>
            <span class="morph-cta-sub">反過來玩：寫下一個角色的命運，照相書畫出他的長相</span>
          </a>` };
    const list = [morph, create].filter(Boolean);
    list.sort((x, y) => x.done - y.done);
    let primaryUsed = false;
    return list.map((x) => {
      const cls = x.done ? "cta-done" : primaryUsed ? "create-cta" : "";
      if (!x.done) primaryUsed = true;
      return x.html(cls);
    }).join("\n        ");
  }

  // ---------- 趣味時間：變臉（js/morph.js） ----------
  function funCard() {
    if (!window.Morph) return "";
    return `<div class="fun-card">
        <div class="fun-kicker">趣味時間</div>
        <div class="fun-title">想成為什麼樣的人？</div>
        <p>說出你的願望，照相書的標準一步步改你的五官，最後兩張臉並排對照。</p>
        <button class="btn btn-ghost" id="btn-fun" type="button">來變臉</button>
      </div>`;
  }
  function bindFun() {
    const b = $("btn-fun");
    if (b) b.addEventListener("click", () => { cancelAnimationFrame(S.raf); window.Morph.begin(); });
  }
  if (window.Morph) {
    window.Morph.mount({
      canvas, ctx, panel: panelEl, S, setStage, setHint, playTransition, stagger,
      toOverview: () => { setStage("result"); showItem(S.result.items.length); },
      toStep: (step) => gotoStep(step),
      visited: () => S.visited || {},
    });
  }

  // ---------- 照片右緣的部位快捷列：平常只顯示小圖示，滑鼠移上去展開成名稱 ----------
  const PART_ICON = {
    overview: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    santing: '<ellipse cx="12" cy="12" rx="7" ry="9"/><path d="M4 9h16M4 15h16"/>',
    shape: '<path d="M12 3c4.5 0 7 3.2 7 8 0 5.5-3.5 10-7 10s-7-4.5-7-10c0-4.8 2.5-8 7-8z"/>',
    yintang: '<path d="M3 10c2-2 4.5-2 6.5-.5M21 10c-2-2-4.5-2-6.5-.5"/><circle cx="12" cy="10.5" r="1.7" fill="currentColor"/>',
    brow: '<path d="M3 15c4-5.5 12-6.5 18-2" stroke-width="2.4"/>',
    eyes: '<path d="M2.5 12c3-4.5 6-6 9.5-6s6.5 1.5 9.5 6c-3 4.5-6 6-9.5 6s-6.5-1.5-9.5-6z"/><circle cx="12" cy="12" r="2.6"/>',
    nose: '<path d="M12 3v10.5c-2.5.2-4.5 1.6-4.5 3.3 0 1.7 1.7 2.7 3 2.2M12 13.5c2.5.2 4.5 1.6 4.5 3.3 0 1.7-1.7 2.7-3 2.2"/>',
    philtrum: '<path d="M8 4c1.5 1 2.5 1.2 4 1.2S14.5 5 16 4"/><path d="M10.5 7v8M13.5 7v8"/><path d="M6 18.5c3-1.5 9-1.5 12 0"/>',
    mouth: '<path d="M3 12c3 3.5 6 5 9 5s6-1.5 9-5"/><path d="M3 12c3-1 6-1.5 9-1.5s6 .5 9 1.5"/>',
    lips: '<path d="M3 12c2.5-3 5-4 6.5-3.2.9.4 1.7.6 2.5.6s1.6-.2 2.5-.6C16 8 18.5 9 21 12c-2.5 4-5.5 6-9 6s-6.5-2-9-6z"/><path d="M3 12h18"/>',
    chin: '<path d="M4 4c0 7 3.5 16 8 16s8-9 8-16"/><path d="M9 17.5c1.8 1 4.2 1 6 0"/>',
  };
  function renderPartRail() {
    const rail = $("part-rail");
    if (!rail) return;
    if (S.stage !== "result" || !S.result) { rail.hidden = true; return; }
    const { items, idx } = S.result;
    const n = items.length;
    const btn = (i, key, name, verdict) => `
      <button type="button" class="rail-btn ${i === idx ? "active" : ""} ${verdict ? "v-" + verdict : ""}" data-i="${i}" title="${name}">
        <span class="rail-name">${name}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true">${PART_ICON[key] || PART_ICON.overview}</svg>
      </button>`;
    rail.innerHTML = btn(n, "overview", "總覽", "") + items.map((it, i) => btn(i, it.key, it.name, it.verdict)).join("");
    rail.hidden = false;
    rail.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => showItem(Number(b.dataset.i))));
  }

  // ---------- 右側面板 ----------
  function renderPanel(stage) {
    if (stage === "align") {
      panelEl.innerHTML = `
        <h2>坐好，正對鏡頭</h2>
        <p>把臉放進橢圓框裡，頭擺正、放鬆表情。擺正並保持 1.5 秒後，會自動開始掃描。</p>
        <p class="muted">建議面向窗戶或燈光，臉上光線均勻，量測會更準。</p>
        <div class="btn-row"><label class="btn btn-ghost" for="file-input">改用上傳照片</label></div>`;
    } else if (stage === "scan") {
      panelEl.innerHTML = `
        <h2>掃描中</h2>
        <p>正在連續擷取 ${CFG.scanFrames} 幀臉部資料並取平均，減少晃動造成的誤差。</p>
        <div style="height:4px;background:#26211c;border-radius:4px;overflow:hidden;margin-top:16px">
          <div id="scan-bar" style="height:100%;width:0;background:${COLOR.gold};transition:width .1s"></div>
        </div>`;
    } else if (stage === "hairline") {
      panelEl.innerHTML = `
        <h2>${S.adjust ? "微調基準點" : "定出髮際線"}</h2>
        ${S.adjust
          ? `<p>金點是量測用的基準點。滑到點上會顯示名稱，偏掉的就拖到正確位置；拖過的點會變成紅色。</p>
             <p class="muted">髮際的金線一樣可以拖。調完按「確認」，所有量測都會用修正後的位置重算。</p>
             <p class="muted" id="pts-count">已修正 ${movedCount()} 個點</p>`
          : `<p>臉部偵測抓不到髮際線，需要你幫忙：把金線拖到額頭與頭髮的交界。也可以用鍵盤上下鍵微調。</p>
             <p class="muted">瀏海遮住額頭的話，可以撥開頭髮重測，或把線放在你估計的髮際位置。</p>`}
        ${S.poseWarning ? `<p style="color:${COLOR.cinnabar}">${S.poseWarning}</p>` : ""}
        <div class="btn-row">
          <button class="btn btn-primary" id="btn-confirm-hair" type="button">確認，開始解說</button>
          <button class="btn btn-ghost" id="btn-adjust-pts" type="button">${S.adjust ? "收起基準點" : "微調基準點"}</button>
        </div>
        <div class="btn-row">
          ${S.adjust ? `<button class="btn btn-link" id="btn-reset-pts" type="button">全部還原</button>` : ""}
          <button class="btn btn-link" id="btn-retake" type="button">重新測量</button>
        </div>`;
      $("btn-adjust-pts").addEventListener("click", () => {
        S.adjust = !S.adjust; S.hover = null;
        setHint(S.adjust ? "拖動金點修正基準點，金線可調整髮際" : "拖動金線，對齊你的髮際線", true);
        renderPanel("hairline"); drawHairline();
      });
      if ($("btn-reset-pts")) $("btn-reset-pts").addEventListener("click", () => {
        S.lm = S.lmOriginal.map((p) => ({ ...p }));
        renderPanel("hairline"); drawHairline();
      });
      $("btn-confirm-hair").addEventListener("click", () =>
        playTransition({ char: "解", title: "逐項解說", sub: "十個部位，照古籍直說" }, beginResult));
      $("btn-retake").addEventListener("click", restart);
    } else if (stage === "result") {
      const { items, idx } = S.result;
      const n = items.length;
      const VERDICT = { good: "有利", neutral: "中性", caution: "相書所忌" };
      // 不放部位標籤列：從總覽點進部位，看完再回總覽
      const nav = idx < n ? `<button type="button" class="back-link" id="btn-back-top">‹ 回總覽</button>` : "";
      let body;
      if (idx < n) {
        const it = items[idx];
        body = `
          <div class="item-head"><span class="item-no">${String(idx + 1).padStart(2, "0")}</span><span class="item-of">/ ${String(n).padStart(2, "0")}</span><span class="v-text v-${it.verdict}">${VERDICT[it.verdict]}</span></div>
          <h2 class="item-title"><span class="it-part">${it.name}</span>${it.title}</h2>
          <p class="muted">${it.define}</p>
          <div class="chain">
            <div class="chain-step key">
              <div class="label">解說</div>
              ${MARK_LEGEND}
              <div class="text mk">${markText(it.reading)}</div>
              ${it.extra ? `<div class="text mk" style="margin-top:8px">${markText(it.extra)}</div>` : ""}
            </div>
            <div class="chain-step">
              <div class="label">量測值</div>
              <div class="ratio">${it.big}</div>
              <div class="values">${it.values.map((v) => `<span><b>${v.label}</b> ${v.value}</span>`).join("")}</div>
              <div class="source">${it.note}</div>
            </div>
            <div class="chain-step">
              ${bookHTML(it.sources)}
            </div>
          </div>`;
      } else {
        body = `
          <div class="item-head"><span class="item-no">00</span><span class="item-of">Overview</span></div>
          <h2 class="item-title">你的面相總覽</h2>
          <p class="muted">${n} 個部位的結論都在這裡。對哪一項有興趣，點它就能看完整解說、量測數據和古籍原文。</p>
          <ul class="overview">
            ${items.map((it, i) => `<li data-i="${i}"><span class="ov-no">${String(i + 1).padStart(2, "0")}</span><span class="ov-name">${it.name}</span><span class="ov-title">${it.title}</span><span class="v-text v-${it.verdict}">${VERDICT[it.verdict]}</span><span class="ov-go">→</span></li>`).join("")}
          </ul>
          <p class="muted">看完想看的部位後，下一步看流年：你在不同年紀分別走什麼運。</p>
          ${funCard()}
          <div class="btn-row">
            <button class="btn btn-link" id="btn-calib" type="button">校準數據（${loadCalib().length} 筆）</button>
          </div>`;
      }
      panelEl.innerHTML = `
        ${nav}
        ${body}
        ${S.poseWarning ? `<p style="color:${COLOR.cinnabar};margin-top:16px">${S.poseWarning}</p>` : ""}
        <div class="btn-row" style="margin-top:20px">
          ${idx === n
            ? `<button class="btn btn-primary btn-small" id="btn-next" type="button">下一步：看流年</button>`
            : `<button class="btn btn-primary btn-small" id="btn-overview" type="button">‹ 回總覽</button>`}
        </div>
        <div class="btn-row">
          <button class="btn btn-link" id="btn-adjust" type="button">調整髮際線／基準點</button>
          <button class="btn btn-link" id="btn-again" type="button">重新測量</button>
        </div>
        <p class="muted" style="margin-top:16px">面相是前人的智慧，不是定數。這裡的解說是依傳統相法推算的參考方向。</p>`;
      panelEl.querySelectorAll("[data-i]").forEach((el) =>
        el.addEventListener("click", () => showItem(Number(el.dataset.i))));
      if ($("btn-prev")) $("btn-prev").addEventListener("click", () => showItem(idx - 1));
      if ($("btn-overview")) $("btn-overview").addEventListener("click", () => showItem(n));
      if ($("btn-next")) $("btn-next").addEventListener("click", () =>
        playTransition({ char: "流", title: "流年", sub: "不同年紀，走臉上不同部位的運" }, beginLiunian));
      if ($("btn-back-top")) $("btn-back-top").addEventListener("click", () => showItem(n));
      $("btn-adjust").addEventListener("click", () => { cancelAnimationFrame(S.raf); S.adjust = true; beginHairline(); });
      $("btn-again").addEventListener("click", restart);
      if ($("btn-calib")) $("btn-calib").addEventListener("click", renderCalibPanel);
      bindFun();
      if (idx < n) initBook(items[idx].sources);
      renderPartRail();
    }
    stagger(panelEl);
  }

  async function restart() {
    cancelAnimationFrame(S.raf);
    S.result = null;
    S.lm = null;
    S.snapshot = null;
    if (!S.stream) {
      try {
        S.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
        });
      } catch (e) {
        showOverlay("無法開啟鏡頭。請允許鏡頭權限，或改用上傳照片。", { spinner: false,
          actions: [{ label: true, text: "再試一次", primary: true, onClick: () => { hideOverlay(); restart(); } }, { text: "上傳照片" }] });
        return;
      }
      video.srcObject = S.stream;
      await video.play();
    }
    await ensureMode("VIDEO");
    beginAlign();
  }

  // ---------- 開發用：網址加 #debug 時可用假資料測畫面 ----------
  if (location.hash === "#debug") {
    window.__debugFreeze = (snapshot, lm) => {
      S.vision = S.vision || { FaceLandmarker: { FACE_LANDMARKS_TESSELATION: [] } };
      introEl.hidden = true;
      appEl.hidden = false;
      freeze(snapshot, lm, "");
    };
    window.__debugResult = () => beginResult();
    window.__debugAging = () => S.aging && S.aging.frames.map((f) => ({ age: f.age, url: f.canvas.toDataURL("image/png") }));
    window.__debugTess = (conns) => { S.vision = { FaceLandmarker: { FACE_LANDMARKS_TESSELATION: conns } }; };
    // 模擬對準／掃描畫面的網格（沒有鏡頭時看樣子用）
    window.__debugCam = (img, lm, mode, progress = 0.5) => {
      introEl.hidden = true; appEl.hidden = false;
      canvas.width = img.width; canvas.height = img.height;
      ctx.drawImage(img, 0, 0);
      const now = performance.now();
      if (mode === "align") {
        drawGuide(true, progress);
        drawMesh(lm, { alpha: 0.7 + 0.3 * progress, color: COLOR.meshBright, width: 0.9, glow: 0.8 + 0.6 * progress });
      } else {
        drawMesh(lm, { alpha: 0.35, color: COLOR.meshBright, width: 0.7 });
        drawMesh(lm, { alpha: 1, progress, color: COLOR.meshBright, width: 1, glow: 1.3 });
      }
      void now;
    };
  }

  // ---------- 音樂、音效開關 ----------
  function syncSoundBtn() {
    if (!window.Sound) return;
    const m = $("btn-music"), f = $("btn-sfx");
    if (m) { m.textContent = Sound.musicOn ? "音樂・開" : "音樂・關"; m.classList.toggle("off", !Sound.musicOn); }
    if (f) { f.textContent = Sound.sfxOn ? "音效・開" : "音效・關"; f.classList.toggle("off", !Sound.sfxOn); }
  }
  if ($("btn-music")) {
    $("btn-music").addEventListener("click", () => { Sound.toggleMusic(); syncSoundBtn(); });
    $("btn-sfx").addEventListener("click", () => { Sound.toggleSfx(); syncSoundBtn(); });
    syncSoundBtn();
  }
  // 所有按鈕的點擊聲
  document.addEventListener("click", (e) => {
    if (window.Sound && e.target.closest("button, label.btn, .overview li")) Sound.click();
  }, true);

  // ---------- 全螢幕 ----------
  function toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen && document.exitFullscreen();
  }
  if ($("btn-fs")) $("btn-fs").addEventListener("click", toggleFullscreen);

  // ---------- 簡報快捷鍵 ----------
  // F：全螢幕　M：音樂開關　N：音效開關
  window.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("input, textarea")) return;
    if (e.key === "f" || e.key === "F") { if (!e.shiftKey) toggleFullscreen(); }
    else if (e.key === "m" || e.key === "M") { Sound.toggleMusic(); syncSoundBtn(); }
    else if (e.key === "n" || e.key === "N") { Sound.toggleSfx(); syncSoundBtn(); }
  });

  // ---------- 封面：其他「開始看相」按鈕、部位圖示、古籍原文解碼動畫 ----------
  ["btn-start-top"].forEach((id) => {
    const b = $(id);
    if (b) b.addEventListener("click", () => $("btn-light").click());
  });
  document.querySelectorAll("#cv-parts li[data-icon]").forEach((li, i) => {
    const icon = PART_ICON[li.dataset.icon];
    li.insertAdjacentHTML("afterbegin", `<span class="cv-pno">${String(i + 1).padStart(2, "0")}</span>${icon ? `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>` : ""}`);
  });
  (function coverQuotes() {
    const el = $("cv-scramble"), citeEl = $("cv-cite");
    if (!el || !window.Sources) return;
    const SS = window.Sources.S;
    const firstSentence = (t, stop) => { const k = t.indexOf(stop); return k > 0 ? t.slice(0, k + 1) : t; };
    const quotes = [
      { text: SS.sanxiang.text, src: SS.sanxiang },
      { text: firstSentence(SS.sancai.text, "。"), src: SS.sancai },
      { text: firstSentence(SS.yintangGuang.text, "。"), src: SS.yintangGuang },
      { text: firstSentence(SS.beiyue.text, "。"), src: SS.beiyue },
    ];
    const pool = "天地人額鼻頦眉眼口耳山根印堂准頭地閣顴骨人中法令命宮財帛兄弟田宅官祿福德遷移疾厄夫妻子女奴僕父母相貌壽貴富吉凶";
    const rand = () => pool[(Math.random() * pool.length) | 0];
    let qi = 0;
    function play() {
      if (introEl.hidden) return;
      const q = quotes[qi % quotes.length];
      qi++;
      citeEl.textContent = "";
      const chars = [...q.text];
      const start = performance.now(), step = REDUCED ? 0 : 55, settle = REDUCED ? 0 : 380;
      let lastSwap = 0, noise = chars.map(rand);
      const tick = (now) => {
        const t = now - start;
        if (now - lastSwap > 70) { noise = chars.map(rand); lastSwap = now; }
        let html = "", done = true;
        chars.forEach((c, i) => {
          if (/[，。；、]/.test(c) || t >= i * step + settle) html += c;
          else { done = false; html += t >= i * step ? `<span class="sc">${noise[i]}</span>` : `<span class="sc dim">${noise[i]}</span>`; }
        });
        el.innerHTML = html;
        if (!done) requestAnimationFrame(tick);
        else {
          citeEl.textContent = `— ${window.Sources.cite(q.src)}`;
          setTimeout(play, 6500);
        }
      };
      requestAnimationFrame(tick);
    }
    play();
  })();

  // ---------- 封面：臉上的標註線、往下捲時臉移到右欄並亮出對應部位 ----------
  (function coverFace() {
    if (!face3d) return;
    const svg = $("cv-anno"), wrap = $("face3d-wrap");
    // 五官輪廓：有粗細變化的墨線，疊在網格上
    const inkCv = document.createElement("canvas");
    inkCv.className = "cv-ink";
    inkCv.setAttribute("aria-hidden", "true");
    wrap.insertBefore(inkCv, svg);
    const ic = inkCv.getContext("2d");
    const STROKES = [
      { ids: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10], w: 1.6 },
      { ids: [33, 246, 161, 160, 159, 158, 157, 173, 133], w: 2.4 },            // 上眼皮較粗
      { ids: [33, 7, 163, 144, 145, 153, 154, 155, 133], w: 1.1 },
      { ids: [263, 466, 388, 387, 386, 385, 384, 398, 362], w: 2.4 },
      { ids: [263, 249, 390, 373, 374, 380, 381, 382, 362], w: 1.1 },
      { ids: [70, 63, 105, 66, 107], w: 1.8 }, { ids: [46, 53, 52, 65, 55], w: 1.2 },
      { ids: [300, 293, 334, 296, 336], w: 1.8 }, { ids: [276, 283, 282, 295, 285], w: 1.2 },
      { ids: [168, 6, 197, 195, 5, 4], w: 1.1 },                                  // 鼻樑
      { ids: [129, 98, 97, 2, 326, 327, 358], w: 1.8 },                           // 鼻翼與鼻底
      { ids: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291], w: 1.5 },        // 上唇
      { ids: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291], w: 1.5 },      // 下唇
      { ids: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], w: 2.2 },       // 唇縫
      { ids: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308], w: 1.2 },
    ];
    function drawInk() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(wrap.clientWidth * dpr), H = Math.round(wrap.clientHeight * dpr);
      if (inkCv.width !== W || inkCv.height !== H) { inkCv.width = W; inkCv.height = H; }
      ic.clearRect(0, 0, W, H);
      ic.lineCap = "round"; ic.lineJoin = "round";
      ic.strokeStyle = "rgba(20,18,16,0.88)";
      const scale = (wrap.clientWidth / 700);
      for (const st of STROKES) {
        const pts = st.ids.map((i) => face3d.project(i));
        const n = pts.length - 1;
        for (let j = 0; j < n; j++) {
          const a = pts[j], b = pts[j + 1];
          if (!a || !b || !a.facing || !b.facing) continue;
          // 中段粗、兩端收細，像毛筆
          const t = (j + 0.5) / n;
          ic.lineWidth = st.w * dpr * Math.max(0.6, scale) * (0.45 + 0.75 * Math.sin(Math.PI * t));
          ic.beginPath(); ic.moveTo(a.x * dpr, a.y * dpr); ic.lineTo(b.x * dpr, b.y * dpr); ic.stroke();
        }
      }
    }
    const NS = "http://www.w3.org/2000/svg";
    const AXIS = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 2, 164, 0, 17, 18, 200, 199, 175, 152];
    const OVAL_IDS = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
    const LIPS_O = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
    const LIPS_I = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
    const PART = {
      santing: { ids: AXIS, anchor: 151, name: "三停", sub: "上停・中停・下停" },
      shape: { ids: OVAL_IDS, anchor: [234, 454], name: "臉型", sub: "五行形相" },
      yintang: { ids: [9, 8, 168, 107, 336, 55, 285, 151, 108, 337, 65, 295], anchor: 9, name: "印堂", sub: "命宮" },
      brow: { ids: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46, 300, 293, 334, 296, 336, 285, 295, 282, 283, 276], anchor: [52, 282], name: "眉", sub: "兄弟宮" },
      eyes: { ids: [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7, 263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249], anchor: [33, 263], name: "眼", sub: "監察官" },
      nose: { ids: [168, 6, 197, 195, 5, 4, 1, 19, 94, 2, 98, 97, 326, 327, 129, 358, 49, 279, 48, 278, 64, 294, 219, 439, 45, 275, 220, 440], anchor: 4, name: "鼻", sub: "財帛宮" },
      philtrum: { ids: [2, 164, 0, 11, 12, 165, 391, 167, 393, 37, 267, 94], anchor: 164, name: "人中", sub: "鼻底到上唇" },
      mouth: { ids: LIPS_O, anchor: [61, 291], name: "嘴", sub: "出納官" },
      lips: { ids: LIPS_O.concat(LIPS_I), anchor: 17, name: "唇", sub: "上下唇厚薄" },
      chin: { ids: [152, 148, 176, 149, 150, 136, 172, 377, 400, 378, 379, 365, 397, 175, 199, 200, 18, 171, 396], anchor: 152, name: "下巴", sub: "地閣・北嶽" },
    };
    const HERO = ["yintang", "brow", "nose", "chin"];
    let mode = "hero", active = null;

    const el = (tag, attrs, parent) => {
      const e = document.createElementNS(NS, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      parent && parent.appendChild(e);
      return e;
    };
    // 每個標註：點、折線、編號、名稱、說明
    const notes = {};
    Object.keys(PART).forEach((key, i) => {
      const g = el("g", { opacity: 0 }, svg);
      const pl = el("polyline", {}, g);
      const c = el("circle", { r: 3.5 }, g);
      const no = el("text", { class: "a-no" }, g);
      const nm = el("text", { class: "a-name" }, g);
      const sb = el("text", { class: "a-sub" }, g);
      no.textContent = String(i + 1).padStart(2, "0");
      nm.textContent = PART[key].name;
      sb.textContent = PART[key].sub;
      notes[key] = { g, pl, c, no, nm, sb };
    });
    window.__coverAnno = () => {
      if (introEl.hidden) return;
      drawInk();
      const r = wrap.getBoundingClientRect();
      const W = wrap.offsetWidth, H = wrap.offsetHeight;
      if (!W) return;
      const narrow = window.innerWidth <= 860;
      const show = mode === "hero" ? (narrow ? ["nose", "chin"] : HERO) : mode === "parts" && active ? [active] : [];
      const k = mode === "parts" ? 1 / 0.5 : 1;   // 縮小時字要放大回來
      const endX = W * (narrow ? 0.98 : 0.95);
      Object.entries(notes).forEach(([key, n]) => {
        const on = show.includes(key);
        n.g.setAttribute("opacity", on ? 1 : 0);
        if (!on) return;
        const left = mode === "parts";   // 縮到右欄時，標註拉向左邊的部位清單
        // 左右成對的部位：取靠標註那一側的點
        const anc = [].concat(PART[key].anchor).map((i) => face3d.project(i)).filter(Boolean);
        if (!anc.length) return;
        const p = anc.reduce((a, b) => ((left ? b.x < a.x : b.x > a.x) ? b : a));
        const order = show.indexOf(key);
        const ly = mode === "hero" ? H * (narrow ? 0.28 + order * 0.36 : 0.3 + order * 0.17) : p.y;
        const elbowX = left ? Math.min(p.x - 30, W * 0.2) : Math.max(p.x + 30, W * (narrow ? 0.74 : 0.7));
        const ex = left ? W * -0.12 : endX;
        n.pl.setAttribute("points", `${p.x},${p.y} ${elbowX},${ly} ${ex},${ly}`);
        n.c.setAttribute("cx", p.x); n.c.setAttribute("cy", p.y); n.c.setAttribute("r", 3.5 * k);
        n.pl.style.strokeWidth = k;
        const tx = ex, fs = (v) => `${v * k}px`;
        [n.no, n.nm, n.sb].forEach((t) => t.setAttribute("text-anchor", left ? "start" : "end"));
        n.no.setAttribute("x", tx); n.no.setAttribute("y", ly - 34 * k); n.no.style.fontSize = fs(11);
        n.nm.setAttribute("x", tx); n.nm.setAttribute("y", ly - 9 * k); n.nm.style.fontSize = fs(narrow ? 15 : 22);
        n.sb.setAttribute("x", tx); n.sb.setAttribute("y", ly + 18 * k); n.sb.style.fontSize = fs(12);
        void r;
      });
    };

    // 往下捲：臉移到右欄；捲到哪個部位，臉上就亮哪裡
    const scroller = introEl, what = $("cv-what");
    const items = [...document.querySelectorAll("#cv-parts li[data-icon]")];
    function setActive(key) {
      if (key === active) return;
      active = key;
      items.forEach((li) => li.classList.toggle("on", li.dataset.icon === key));
      face3d.setHighlight(key ? PART[key].ids : null);
    }
    function onScroll() {
      if (window.innerWidth <= 860) { mode = "hero"; introEl.classList.remove("at-parts", "at-after"); return; }
      const y = scroller.scrollTop, vh = window.innerHeight;
      const start = what.offsetTop - vh * 0.55, end = what.offsetTop + what.offsetHeight - vh * 0.55;
      const next = y < start ? "hero" : y < end ? "parts" : "after";
      if (next !== mode) {
        mode = next;
        introEl.classList.toggle("at-parts", mode === "parts");
        introEl.classList.toggle("at-after", mode === "after");
      }
      if (mode === "parts") {
        // 離畫面中線最近的部位
        let best = null, bd = Infinity;
        for (const li of items) {
          const b = li.getBoundingClientRect();
          const d = Math.abs(b.top + b.height / 2 - vh * 0.5);
          if (d < bd) { bd = d; best = li; }
        }
        if (!hoverKey) setActive(best && best.dataset.icon);
      } else setActive(null);
    }
    let hoverKey = null;
    items.forEach((li) => {
      li.addEventListener("mouseenter", () => { hoverKey = li.dataset.icon; if (mode === "parts") setActive(hoverKey); });
      li.addEventListener("mouseleave", () => { hoverKey = null; onScroll(); });
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    onScroll();
    if (location.hash === "#debug") window.__coverMode = () => ({ mode, active });
  })();

  // ---------- 啟動 ----------
  $("btn-light").addEventListener("click", () => {
    if (window.Sound) { Sound.init(); Sound.lamp(); Sound.startMusic(); }
    startCameraFlow();
  });
  fileInput.addEventListener("change", () => {
    if (window.Sound) { Sound.init(); Sound.startMusic(); }
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = ""; // 讓同一張圖可以再選一次
    handleFile(file);
  });

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $("btn-light").disabled = true;
    $("btn-light").textContent = "此瀏覽器無法使用鏡頭";
  }
})();
