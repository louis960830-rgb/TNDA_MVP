/*
 * part-trans.js：解說每個部位之前的過場動畫
 * 1. 暗幕落下，用這次量到的臉畫出一張發光的網格臉（底下淡淡疊著本人的照片）
 * 2. 從鼻頭向外掃出整張臉
 * 3. 描出這次要看的部位輪廓，填光，並在部位上做專屬動畫（眼睛掃描、眉毛走筆、印堂漣漪……）
 * 4. 拉出標示線與部位名稱
 * 5. 鏡頭推近該部位，暗幕退去，接上解說畫面
 * 點一下或按任意鍵可以跳過。
 */
(function (root) {
  const REDUCED = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- MediaPipe 臉部 478 點的部位索引 ----------
  const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
  const EYE_A = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
  const EYE_B = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249];
  const BROW_A = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
  const BROW_B = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
  const BROW_A_TOP = [70, 63, 105, 66, 107];
  const BROW_B_TOP = [300, 293, 334, 296, 336];
  const NOSE = [168, 417, 465, 343, 437, 420, 279, 294, 327, 326, 2, 97, 98, 64, 49, 198, 217, 114, 245, 193];
  const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
  const LIP_UP = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191, 78];
  const LIP_LOW = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95, 78];
  const CHIN = [172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 287, 273, 335, 406, 313, 18, 83, 182, 106, 43, 57];
  // 沒有網格資料時（例如模型還沒載）用這些輪廓線代替
  const CONTOURS = [OVAL, EYE_A, EYE_B, BROW_A, BROW_B, LIPS, [168, 6, 197, 195, 5, 4, 1], [98, 97, 2, 326, 327]];

  const COL = { gold: "#e3c27a", glow: "rgba(227,194,122,", cin: "#d24a3c", upper: "#d8b86a", middle: "#e07a5f", lower: "#8fb3a8" };

  // 每個部位：輪廓、是否閉合、專屬動畫
  const REG = {
    santing: { polys: [], accent: "bands" },
    shape: { polys: [OVAL], accent: "orbit" },
    yintang: { polys: [], accent: "ripple", custom: "yintang" },
    brow: { polys: [BROW_A, BROW_B], accent: "brush" },
    eyes: { polys: [EYE_A, EYE_B], accent: "scan" },
    nose: { polys: [NOSE], accent: "beam" },
    philtrum: { polys: [], accent: "groove", custom: "philtrum" },
    mouth: { polys: [LIPS], accent: "corners" },
    lips: { polys: [LIP_UP, LIP_LOW], accent: "shimmer" },
    chin: { polys: [CHIN], accent: "rise" },
    overview: { polys: [OVAL, BROW_A, BROW_B, EYE_A, EYE_B, NOSE, LIPS, CHIN], accent: "all" },
  };

  // ---------- DOM ----------
  let el = null, cv = null, ctx = null, label = null, W = 0, H = 0, dpr = 1;
  function ensureDom() {
    if (el) return;
    el = document.createElement("div");
    el.id = "ptrans";
    el.className = "ptrans";
    el.hidden = true;
    el.innerHTML = `<canvas></canvas>
      <div class="pt-label">
        <div class="pt-count"></div>
        <div class="pt-name"></div>
        <div class="pt-rule"></div>
        <div class="pt-define"></div>
      </div>
      <div class="pt-skip">點一下跳過</div>`;
    document.body.appendChild(el);
    cv = el.querySelector("canvas");
    ctx = cv.getContext("2d");
    label = el.querySelector(".pt-label");
  }
  function size() {
    dpr = Math.min(2, root.devicePixelRatio || 1);
    W = root.innerWidth; H = root.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = W + "px"; cv.style.height = H + "px";
  }

  // ---------- 小工具 ----------
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ease = (x) => 1 - Math.pow(1 - clamp01(x), 3);
  const easeIO = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const seg = (t, a, b) => clamp01((t - a) / (b - a));

  function smoothPath(c, pts, closed) {
    if (pts.length < 2) return;
    c.beginPath();
    if (!closed) {
      c.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
        c.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      c.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      return;
    }
    const n = pts.length;
    const m0 = { x: (pts[n - 1].x + pts[0].x) / 2, y: (pts[n - 1].y + pts[0].y) / 2 };
    c.moveTo(m0.x, m0.y);
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      c.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
    }
    c.closePath();
  }
  function polyLen(pts, closed) {
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (closed) L += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
    return L;
  }
  function pointAt(pts, closed, f) {
    const arr = closed ? pts.concat([pts[0]]) : pts;
    const L = polyLen(arr, false) * clamp01(f);
    let acc = 0;
    for (let i = 1; i < arr.length; i++) {
      const d = Math.hypot(arr[i].x - arr[i - 1].x, arr[i].y - arr[i - 1].y);
      if (acc + d >= L) {
        const k = d ? (L - acc) / d : 0;
        return { x: arr[i - 1].x + (arr[i].x - arr[i - 1].x) * k, y: arr[i - 1].y + (arr[i].y - arr[i - 1].y) * k };
      }
      acc += d;
    }
    return arr[arr.length - 1];
  }
  function centroid(list) {
    let x = 0, y = 0, n = 0;
    for (const pts of list) for (const p of pts) { x += p.x; y += p.y; n++; }
    return n ? { x: x / n, y: y / n } : { x: W / 2, y: H / 2 };
  }
  function bbox(list) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pts of list) for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }
  function ellipsePts(cx, cy, rx, ry, n = 28) {
    const out = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 - Math.PI / 2; out.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry }); }
    return out;
  }

  // ---------- 播放 ----------
  let cur = null;

  /**
   * opts: { lm, srcW, srcH, snapshot, conns, key, name, define, index, total, santing, speed, onMid }
   * 回傳 Promise，動畫結束（或被跳過）時完成
   */
  function play(opts) {
    ensureDom();
    if (cur) cur.finish();
    size();
    const D = (REDUCED ? 0.5 : 1) / (opts.speed || 1);
    const T = { cover: 0.22, mesh0: 0.08, mesh1: 0.78, trace0: 0.72, trace1: 1.28, label0: 1.02, zoom0: 1.78, end: 2.25 };
    for (const k in T) T[k] *= D;

    // 臉的位置：橫向螢幕偏左（右邊放名稱），直向螢幕在上（下面放名稱）
    const portrait = W < H * 0.95;
    const raw = (i) => ({ x: opts.lm[i].x * opts.srcW, y: opts.lm[i].y * opts.srcH });
    const ovalRaw = OVAL.map(raw);
    const fb = bbox([ovalRaw]);
    const topY = opts.santing ? Math.min(fb.y0, opts.santing.hair) : fb.y0;
    const faceH = fb.y1 - topY, faceW = fb.w * 1.18;
    const sc = portrait ? Math.min((W * 0.74) / faceW, (H * 0.52) / faceH) : Math.min((W * 0.44) / faceW, (H * 0.74) / faceH);
    const ox = portrait ? W * 0.5 : W * 0.34, oy = portrait ? H * 0.37 : H * 0.52;
    const bcx = (fb.x0 + fb.x1) / 2, bcy = (topY + fb.y1) / 2;
    const map = (p) => ({ x: ox + (p.x - bcx) * sc, y: oy + (p.y - bcy) * sc });
    const P = (i) => map(raw(i));
    const mapY = (y) => oy + (y - bcy) * sc;

    // 部位輪廓
    const reg = REG[opts.key] || REG.overview;
    let polys = reg.polys.map((ids) => ids.map(P));
    let closed = true;
    if (reg.custom === "yintang") {
      const g = P(9), a = P(55), b = P(285);
      const rx = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y) * 0.42);
      polys = [ellipsePts(g.x, g.y + rx * 0.1, rx, rx * 0.8)];
    } else if (reg.custom === "philtrum") {
      const top = P(2), bot = P(0), l = P(97), r = P(326);
      const w = Math.hypot(l.x - r.x, l.y - r.y) * 0.32;
      polys = [[{ x: top.x - w * 0.8, y: top.y }, { x: top.x + w * 0.8, y: top.y }, { x: bot.x + w, y: bot.y }, { x: bot.x - w, y: bot.y }]];
    } else if (reg.accent === "bands") {
      const L = map({ x: fb.x0 - fb.w * 0.1, y: 0 }).x, R = map({ x: fb.x1 + fb.w * 0.1, y: 0 }).x;
      const ys = [opts.santing.hair, opts.santing.brow, opts.santing.nose, opts.santing.chin].map(mapY);
      polys = [[{ x: L, y: ys[0] }, { x: R, y: ys[0] }, { x: R, y: ys[3] }, { x: L, y: ys[3] }]];
      reg._bands = { L, R, ys };
    }
    const lens = polys.map((p) => polyLen(p, closed));
    const center = reg.accent === "bands" ? { x: ox, y: (reg._bands.ys[0] + reg._bands.ys[3]) / 2 } : centroid(polys);
    const rb = bbox(polys);

    // ---------- 預先畫好：照片＋發光網格 ----------
    const base = document.createElement("canvas");
    base.width = cv.width; base.height = cv.height;
    const b = base.getContext("2d");
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (opts.snapshot) {
      const fc = map({ x: bcx, y: bcy });
      b.save();
      b.globalAlpha = 0.26;
      try { b.filter = "grayscale(1) sepia(0.55) brightness(0.75) contrast(1.1)"; } catch (e) {}
      b.drawImage(opts.snapshot, ox - bcx * sc, oy - bcy * sc, opts.srcW * sc, opts.srcH * sc);
      b.filter = "none";
      b.restore();
      // 照片邊緣淡出成暗幕
      b.save();
      b.globalCompositeOperation = "destination-in";
      b.translate(fc.x, fc.y);
      b.scale(faceW * sc * 0.62, faceH * sc * 0.66);
      const fade = b.createRadialGradient(0, 0, 0, 0, 0, 1);
      fade.addColorStop(0, "rgba(0,0,0,1)");
      fade.addColorStop(0.72, "rgba(0,0,0,0.85)");
      fade.addColorStop(1, "rgba(0,0,0,0)");
      b.fillStyle = fade;
      b.fillRect(-2, -2, 4, 4);
      b.restore();
    }
    b.lineCap = "round"; b.lineJoin = "round";
    const conns = opts.conns && opts.conns.length ? opts.conns : null;
    const lw = Math.max(0.6, sc * 0.9);
    const drawLines = (width, color, blur) => {
      b.save();
      b.globalCompositeOperation = "lighter";
      b.strokeStyle = color; b.lineWidth = width;
      if (blur) { b.shadowColor = COL.glow + "0.9)"; b.shadowBlur = blur; }
      b.beginPath();
      if (conns) {
        for (const c of conns) { const p = P(c.start), q = P(c.end); b.moveTo(p.x, p.y); b.lineTo(q.x, q.y); }
      } else {
        for (const ids of CONTOURS) { const pts = ids.map(P); b.moveTo(pts[0].x, pts[0].y); for (const p of pts) b.lineTo(p.x, p.y); }
      }
      b.stroke();
      b.restore();
    };
    drawLines(lw * 3.2, COL.glow + (conns ? "0.07)" : "0.18)"), 0);
    drawLines(lw, COL.glow + (conns ? "0.42)" : "0.8)"), 6);
    // 頂點亮點
    b.save();
    b.globalCompositeOperation = "lighter";
    b.fillStyle = COL.glow + "0.7)";
    const dot = Math.max(0.8, lw * 0.9);
    for (let i = 0; i < Math.min(468, opts.lm.length); i += conns ? 3 : 1) { const p = P(i); b.fillRect(p.x - dot / 2, p.y - dot / 2, dot, dot); }
    b.restore();

    // 揭露半徑：從鼻頭往外
    const nose = P(1);
    const maxR = Math.max(...ovalRaw.map((p) => { const q = map(p); return Math.hypot(q.x - nose.x, q.y - nose.y); })) * 1.15
      + (opts.santing ? Math.abs(mapY(opts.santing.hair) - mapY(fb.y0)) : 0);

    // ---------- 名稱標籤 ----------
    label.querySelector(".pt-count").textContent = opts.key === "overview" ? "總覽" : `第 ${opts.index + 1} 項／共 ${opts.total} 項`;
    label.querySelector(".pt-name").textContent = opts.name;
    label.querySelector(".pt-define").textContent = opts.define || "";
    label.classList.remove("in");
    label.classList.toggle("portrait", portrait);
    let anchor;
    if (portrait) {
      label.style.left = "50%"; label.style.top = Math.min(H - 220, oy + faceH * sc * 0.55 + 20) + "px";
      label.style.transform = "translateX(-50%)";
      anchor = { x: W * 0.5, y: Math.min(H - 220, oy + faceH * sc * 0.55 + 20) - 6 };
    } else {
      const lx = Math.max(ox + faceW * sc * 0.55 + 40, W * 0.6);
      const ly = Math.max(H * 0.18, Math.min(H * 0.62, center.y - 70));
      label.style.left = lx + "px"; label.style.top = ly + "px"; label.style.transform = "none";
      anchor = { x: lx - 14, y: ly + 52 };
    }

    el.hidden = false;
    el.style.opacity = "1";
    const t0 = performance.now();
    let raf = 0, midDone = false, done = false, resolveFn;
    const fired = {};
    const once = (k, fn) => { if (!fired[k]) { fired[k] = true; fn(); } };
    const S = root.Sound;

    function mid() { if (!midDone) { midDone = true; opts.onMid && opts.onMid(); } }
    function finish() {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      mid();
      el.hidden = true;
      label.classList.remove("in");
      el.removeEventListener("pointerdown", skip);
      root.removeEventListener("keydown", skip, true);
      cur = null;
      resolveFn && resolveFn();
    }
    function skip(e) { if (e && e.type === "keydown") { e.preventDefault(); e.stopPropagation(); } finish(); }
    el.addEventListener("pointerdown", skip);
    root.addEventListener("keydown", skip, true);
    cur = { finish };
    if (S) { S.duck(T.end + 0.4); S.partIn && S.partIn(); }

    function frame(now) {
      const t = (now - t0) / 1000;
      if (t >= T.end) { finish(); return; }
      raf = requestAnimationFrame(frame);
      if (t >= T.cover) mid();
      if (t >= T.trace0) once("trace", () => S && S.partTrace && S.partTrace(T.trace1 - T.trace0));
      if (t >= T.trace1) once("lock", () => S && S.partLock && S.partLock(opts.index || 0));
      if (t >= T.label0) once("label", () => label.classList.add("in"));

      const c = ctx;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      // 暗幕
      const cover = ease(seg(t, 0, T.cover));
      const out = REDUCED ? seg(t, T.zoom0, T.end) : easeIO(seg(t, T.zoom0, T.end));
      el.style.opacity = String(1 - out);
      c.fillStyle = `rgba(12,10,8,${0.97 * cover})`;
      c.fillRect(0, 0, W, H);
      const vg = c.createRadialGradient(ox, oy, 0, ox, oy, Math.max(W, H) * 0.7);
      vg.addColorStop(0, `rgba(201,169,97,${0.07 * cover})`);
      vg.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = vg;
      c.fillRect(0, 0, W, H);

      // 鏡頭推近部位
      c.save();
      if (!REDUCED) {
        // 推近的倍數依部位大小：小部位（眼、人中）推得多，整張臉（臉型、三庭）幾乎不推
        const zMax = Math.max(1.05, Math.min(2.4, Math.min((W * 0.42) / Math.max(1, rb.w), (H * 0.42) / Math.max(1, rb.h))));
        const z = 1 + (zMax - 1) * out;
        const zx = center.x, zy = center.y;
        const k = out; // 推近時把部位往畫面中央帶
        c.translate(zx + (W / 2 - zx) * k * 0.6, zy + (H / 2 - zy) * k * 0.6);
        c.scale(z, z);
        c.translate(-zx, -zy);
        // 一開始臉微微放大進場
        const s0 = 0.94 + 0.06 * ease(seg(t, 0, T.mesh1));
        c.translate(ox, oy); c.scale(s0, s0); c.translate(-ox, -oy);
      }

      // 網格臉：由鼻頭往外掃出
      const mr = ease(seg(t, T.mesh0, T.mesh1)) * maxR;
      // 掃到部位之後，其他地方淡一點，讓部位突出
      const dim = 1 - 0.45 * ease(seg(t, T.trace0, T.trace1));
      c.save();
      c.beginPath(); c.arc(nose.x, nose.y, Math.max(1, mr), 0, Math.PI * 2); c.clip();
      c.globalAlpha = dim;
      c.drawImage(base, 0, 0, base.width, base.height, 0, 0, W, H);
      c.restore();
      // 掃描環
      if (mr > 0 && mr < maxR * 0.999) {
        c.save();
        c.globalCompositeOperation = "lighter";
        c.strokeStyle = COL.glow + (0.55 * (1 - mr / maxR) + 0.15) + ")";
        c.lineWidth = 2;
        c.shadowColor = COL.glow + "1)"; c.shadowBlur = 14;
        c.beginPath(); c.arc(nose.x, nose.y, mr, 0, Math.PI * 2); c.stroke();
        c.restore();
      }

      // 部位
      drawRegion(c, t);
      c.restore();

      // 標示線：部位 → 名稱
      const lt = ease(seg(t, T.label0, T.label0 + 0.35 * D));
      if (lt > 0 && opts.key !== "overview") {
        // 直向螢幕：標示線從下巴下緣拉到名稱，不穿過臉
        const edge = portrait ? { x: W / 2, y: mapY(fb.y1) + 10 } : { x: rb.x1 + 8, y: center.y };
        const knee = portrait ? { x: W / 2, y: (edge.y + anchor.y) / 2 } : { x: edge.x + 30, y: anchor.y };
        const pts = [edge, knee, anchor];
        const L = polyLen(pts, false);
        c.save();
        c.globalAlpha = 1 - out;
        c.strokeStyle = COL.cin; c.lineWidth = 1.4;
        c.setLineDash([L * lt, L]);
        c.beginPath(); c.moveTo(edge.x, edge.y); c.lineTo(knee.x, knee.y); c.lineTo(anchor.x, anchor.y); c.stroke();
        c.setLineDash([]);
        c.fillStyle = COL.cin;
        c.beginPath(); c.arc(edge.x, edge.y, 3.2, 0, Math.PI * 2); c.fill();
        c.restore();
      }
    }

    // ---------- 部位描繪與專屬動畫 ----------
    function drawRegion(c, t) {
      const tr = ease(seg(t, T.trace0, T.trace1));
      if (tr <= 0) return;
      const lock = seg(t, T.trace1, T.trace1 + 0.4 * D);
      const life = Math.max(0, t - T.trace1); // 鎖定後經過的秒數，給循環動畫用
      const pulse = 0.6 + 0.4 * Math.sin(life * 7);

      if (reg.accent === "bands") return drawBands(c, t, tr, life);

      c.save();
      c.globalCompositeOperation = "lighter";
      // 填光
      if (lock > 0) {
        for (const pts of polys) {
          smoothPath(c, pts, closed);
          c.fillStyle = `rgba(210,74,60,${0.22 * ease(lock) * (0.75 + 0.25 * pulse)})`;
          c.fill();
        }
      }
      // 描邊（依序描，像有人拿筆圈出來）
      const n = polys.length;
      const per = reg.accent === "all" ? 1 / n : 1;
      polys.forEach((pts, i) => {
        const f = reg.accent === "all" ? clamp01((tr - i * per * 0.6) / (per * 1.6)) : tr;
        if (f <= 0) return;
        const L = lens[i];
        c.save();
        c.strokeStyle = "#ffd9a0";
        c.lineWidth = 2.2;
        c.shadowColor = "rgba(255,120,70,0.95)"; c.shadowBlur = 16;
        c.setLineDash([L * f, L + 20]);
        smoothPath(c, pts, closed);
        c.stroke();
        c.restore();
        // 筆頭的火花
        if (f < 1) {
          const h = pointAt(pts, closed, f);
          spark(c, h.x, h.y, 10);
        }
      });
      // 鎖定的一圈漣漪
      if (lock > 0 && lock < 1) {
        const r = Math.max(rb.w, rb.h) * (0.6 + lock * 0.9);
        c.strokeStyle = `rgba(255,200,140,${0.6 * (1 - lock)})`;
        c.lineWidth = 2;
        c.beginPath(); c.arc(center.x, center.y, r, 0, Math.PI * 2); c.stroke();
      }
      if (tr >= 1) accent(c, life);
      c.restore();
    }

    function spark(c, x, y, r) {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "rgba(255,250,230,1)");
      g.addColorStop(0.4, "rgba(255,180,90,0.7)");
      g.addColorStop(1, "rgba(255,90,40,0)");
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }

    function accent(c, life) {
      const loop = (period) => (life % period) / period;
      switch (reg.accent) {
        case "ripple": { // 印堂：一圈圈往外擴的漣漪
          for (let k = 0; k < 3; k++) {
            const f = (loop(1.1) + k / 3) % 1;
            const r = rb.w * (0.4 + f * 1.4);
            c.strokeStyle = `rgba(255,200,140,${0.55 * (1 - f)})`;
            c.lineWidth = 1.6;
            c.beginPath(); c.arc(center.x, center.y, r, 0, Math.PI * 2); c.stroke();
          }
          spark(c, center.x, center.y, 8 + 3 * Math.sin(life * 8));
          break;
        }
        case "scan": { // 眼：一道光來回掃過雙眼
          const f = loop(1.0), x = rb.x0 - 10 + (rb.w + 20) * (f < 0.5 ? f * 2 : 2 - f * 2);
          const g = c.createLinearGradient(x - 24, 0, x + 4, 0);
          g.addColorStop(0, "rgba(255,200,140,0)"); g.addColorStop(1, "rgba(255,230,190,0.75)");
          c.fillStyle = g;
          c.fillRect(x - 24, rb.y0 - rb.h * 0.8, 28, rb.h * 2.6);
          for (const pts of polys) { const ctr = centroid([pts]); spark(c, ctr.x, ctr.y, 6 + 2 * Math.sin(life * 9)); }
          break;
        }
        case "brush": { // 眉：沿著眉毛上緣一筆筆走過去
          const tops = [BROW_A_TOP.map(P), BROW_B_TOP.map(P)];
          for (const pts of tops) {
            const f = loop(0.9);
            const ordered = pts[0].x < pts[pts.length - 1].x ? pts : pts.slice().reverse();
            for (let k = 0; k < 6; k++) {
              const h = pointAt(ordered, false, clamp01(f - k * 0.04));
              spark(c, h.x, h.y, 9 - k * 1.2);
            }
          }
          break;
        }
        case "beam": { // 鼻：從山根往下打一道光到準頭
          const a = P(168), bt = P(1);
          const f = loop(1.2);
          const y = a.y + (bt.y - a.y) * clamp01(f * 1.4);
          const g = c.createLinearGradient(0, a.y, 0, y);
          g.addColorStop(0, "rgba(255,200,140,0)"); g.addColorStop(1, "rgba(255,230,190,0.85)");
          c.strokeStyle = g; c.lineWidth = 3;
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(a.x + (bt.x - a.x) * clamp01(f * 1.4), y); c.stroke();
          spark(c, bt.x, bt.y, 9 + 4 * Math.sin(life * 6));
          break;
        }
        case "groove": { // 人中：溝裡一道光上下流動
          const a = P(2), bt = P(0);
          const f = loop(0.8);
          for (let k = 0; k < 4; k++) {
            const ff = clamp01(f - k * 0.06);
            spark(c, a.x + (bt.x - a.x) * ff, a.y + (bt.y - a.y) * ff, 8 - k * 1.5);
          }
          c.strokeStyle = "rgba(255,220,170,0.6)"; c.lineWidth = 1.2;
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(bt.x, bt.y); c.stroke();
          break;
        }
        case "corners": { // 口：兩個嘴角亮起，中間拉出量尺
          const a = P(61), bt = P(291);
          const f = ease(Math.min(1, life / 0.4));
          const mx = (a.x + bt.x) / 2, my = (a.y + bt.y) / 2;
          c.strokeStyle = "rgba(255,220,170,0.8)"; c.lineWidth = 1.4;
          c.beginPath(); c.moveTo(mx + (a.x - mx) * f, my + (a.y - my) * f); c.lineTo(mx + (bt.x - mx) * f, my + (bt.y - my) * f); c.stroke();
          const s = 8 + 3 * Math.sin(life * 8);
          spark(c, a.x, a.y, s); spark(c, bt.x, bt.y, s);
          break;
        }
        case "shimmer": { // 唇：上唇、下唇輪流發亮
          const which = Math.floor(life / 0.45) % 2;
          smoothPath(c, polys[which], true);
          c.fillStyle = "rgba(255,170,120,0.22)";
          c.fill();
          break;
        }
        case "rise": { // 地閣：下巴往上冒光點，像地氣上升
          for (let k = 0; k < 7; k++) {
            const f = (loop(1.2) + k / 7) % 1;
            const x = rb.x0 + rb.w * ((k * 0.37 + 0.15) % 1);
            const y = rb.y1 - rb.h * f * 1.1;
            spark(c, x, y, 5 * (1 - f) + 1);
          }
          break;
        }
        case "orbit": { // 臉型：一顆光點繞著臉的輪廓轉
          const f = loop(1.6);
          for (let k = 0; k < 8; k++) {
            const h = pointAt(polys[0], true, (f - k * 0.012 + 1) % 1);
            spark(c, h.x, h.y, 11 - k * 1.2);
          }
          break;
        }
        case "all": {
          spark(c, center.x, center.y, 6);
          break;
        }
      }
    }

    // 三庭：三條橫線依序劃過，三段依序上色並標字
    function drawBands(c, t, tr, life) {
      const { L, R, ys } = reg._bands;
      const cols = [COL.upper, COL.middle, COL.lower];
      const names = ["上庭", "中庭", "下庭"];
      c.save();
      for (let i = 0; i < 4; i++) {
        const f = ease(clamp01(tr * 4 - i * 0.8));
        if (f <= 0) continue;
        c.strokeStyle = "rgba(255,230,190,0.9)";
        c.lineWidth = 1.6;
        c.shadowColor = "rgba(255,160,90,0.9)"; c.shadowBlur = 10;
        c.beginPath(); c.moveTo(L, ys[i]); c.lineTo(L + (R - L) * f, ys[i]); c.stroke();
        if (f < 1) spark(c, L + (R - L) * f, ys[i], 9);
      }
      c.shadowBlur = 0;
      for (let i = 0; i < 3; i++) {
        const f = ease(clamp01((t - T.trace1) / (0.25 * D) - i * 0.6));
        if (f <= 0) continue;
        c.globalAlpha = 0.18 * f * (0.8 + 0.2 * Math.sin(life * 6 + i));
        c.fillStyle = cols[i];
        c.fillRect(L, ys[i], R - L, ys[i + 1] - ys[i]);
        c.globalAlpha = f;
        c.fillStyle = cols[i];
        c.font = `700 ${Math.max(13, Math.min(20, (ys[i + 1] - ys[i]) * 0.3))}px "Noto Serif TC", serif`;
        c.textAlign = "right"; c.textBaseline = "middle";
        c.fillText(names[i], L - 10, (ys[i] + ys[i + 1]) / 2);
        // 右側量尺
        c.fillRect(R + 8, ys[i] + 3, 3, (ys[i + 1] - ys[i] - 6) * f);
      }
      c.restore();
    }

    raf = requestAnimationFrame(frame);
    return new Promise((res) => { resolveFn = res; });
  }

  root.PartTrans = { play, get running() { return !!cur; }, finish() { if (cur) cur.finish(); } };
})(window);
