/*
 * aging.js：流年的「看見自己不同年紀的樣子」
 *
 * 依使用者輸入的年齡，替幾個關鍵年紀（5、15、25…95 歲，加上現在）各算一張臉，
 * 拖動時間軸時在相鄰兩張之間淡入淡出。全部在瀏覽器裡算。
 *
 * 做法（變老）：
 *   1. 頭髮：用 MediaPipe 影像分割找出頭髮（耳機、帽子等配件不算），
 *      依髮絲方向做出一根根的白髮，年紀越大白髮越多，鬢角先白；保留原本的髮絲紋理與光影。
 *   2. 皺紋：依 478 個臉部特徵點畫出深度圖（抬頭紋、眉間紋、魚尾紋、眼下細紋、眼袋與淚溝、
 *      法令紋、木偶紋、下巴橫紋、唇上直紋、頸紋），再用「光從上方照下來」算出凹痕的陰影與亮邊，
 *      疊在皮膚原本的顏色上，看起來是皮膚的摺痕而不是畫上去的線。
 *   3. 皮膚：放大原本的毛孔與粗糙度、加入不均勻的膚色、老人斑、黑眼圈，膚色偏黃、去飽和。
 *   4. 臉型：下顎與臉頰下垂（雙下巴、嘴邊肉）、眼皮與眉尾下垂、鼻子變長、嘴唇變薄、嘴角下垂。
 * 做法（變年輕）：皮膚變平滑但保留一點紋理、膚色變亮紅潤，五官比例往小孩調（眼睛變大、
 *   鼻子與嘴變小、下半臉變短、臉頰變圓）。
 *
 * Aging.build({ snapshot, lm, hairY, W, H, age, seg, onProgress }) → Promise<{ now, crop, frames }>
 *   seg（可省略）：{ w, h, hair: Float32Array, face?: Float32Array, body?: Float32Array }，0–1 的信心值
 * Aging.draw(ctx, set, age, dx, dy, dw, dh)
 * Aging.cropOf(lm, hairY, W, H)
 */
(function (root) {
  const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
  const EYE_A = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
  const EYE_B = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249];
  const BROW_A = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
  const BROW_B = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
  const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
  const LOWLID_A = [133, 155, 154, 153, 145, 144, 163, 7, 33];
  const LOWLID_B = [362, 382, 381, 380, 374, 373, 390, 249, 263];

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const lerpP = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  /** 依「實際年紀」變化的程度；相對於現在的年紀，只加上多出來的那一段 */
  const ramp = (age, a0, a1) => smooth((age - a0) / (a1 - a0));

  // ---------- 數學工具 ----------
  function boxH(s, d, w, h, r) {
    const inv = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += s[o + (i < 0 ? 0 : i >= w ? w - 1 : i)];
      for (let x = 0; x < w; x++) {
        d[o + x] = acc * inv;
        const a = x + r + 1, b = x - r;
        acc += s[o + (a >= w ? w - 1 : a)] - s[o + (b < 0 ? 0 : b)];
      }
    }
  }
  function boxV(s, d, w, h, r) {
    const inv = 1 / (2 * r + 1);
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += s[(i < 0 ? 0 : i >= h ? h - 1 : i) * w + x];
      for (let y = 0; y < h; y++) {
        d[y * w + x] = acc * inv;
        const a = y + r + 1, b = y - r;
        acc += s[(a >= h ? h - 1 : a) * w + x] - s[(b < 0 ? 0 : b) * w + x];
      }
    }
  }
  /** 三次方框模糊（近似高斯） */
  function blur(src, w, h, r) {
    r = Math.max(1, Math.round(r));
    const a = Float32Array.from(src), b = new Float32Array(src.length);
    for (let k = 0; k < 3; k++) { boxH(a, b, w, h, r); boxV(b, a, w, h, r); }
    return a;
  }
  function hash(x, y, s) {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 982451653);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function vnoise(x, y, s) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, s, oct = 4) {
    let t = 0, amp = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { t += amp * vnoise(x * f, y * f, s + i * 17); n += amp; amp *= 0.5; f *= 2; }
    return t / n;
  }
  function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

  function polyPath(c, pts) {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.closePath();
  }
  /** 在一張空白畫布上畫白色，讀回 alpha 當遮罩 */
  function canvasMask(w, h, draw) {
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const c = cv.getContext("2d");
    c.fillStyle = "#fff"; c.strokeStyle = "#fff";
    draw(c);
    const d = c.getImageData(0, 0, w, h).data;
    const m = new Float32Array(w * h);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] / 255;
    return m;
  }
  function normalize(a) {
    let mx = 0;
    for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > mx) mx = v; }
    if (mx > 1e-6) for (let i = 0; i < a.length; i++) a[i] /= mx;
    return a;
  }

  /** 通過所有點的平滑曲線（Catmull-Rom） */
  function sampleCurve(pts, n) {
    const P = [pts[0], ...pts, pts[pts.length - 1]];
    const segs = pts.length - 1, out = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * segs, k = Math.min(segs - 1, Math.floor(t)), u = t - k;
      const p0 = P[k], p1 = P[k + 1], p2 = P[k + 2], p3 = P[k + 3], u2 = u * u, u3 = u2 * u;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
    return out;
  }
  /** 一條皺紋：沿曲線抖動、粗細與深淺不一、中間有斷點、兩端收尖 */
  function stroke(c, pts, w, a, seed, opt = {}) {
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
    const n = Math.max(10, Math.round(L / Math.max(1.2, w * 0.7)));
    const S = sampleCurve(pts, n);
    const jit = opt.jitter != null ? opt.jitter : w * 0.8;
    const gap = opt.gaps != null ? opt.gaps : 0.28;
    c.lineCap = "butt";
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, p = S[i], q = S[i + 1];
      let nx = -(q.y - p.y), ny = q.x - p.x;
      const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      const j1 = (fbm((i / n) * 5, seed, seed) - 0.5) * 2 * jit, j2 = (fbm(((i + 1) / n) * 5, seed, seed) - 0.5) * 2 * jit;
      const taper = Math.pow(Math.sin(Math.PI * t), opt.taper != null ? opt.taper : 0.6);
      const g = gap > 0 ? smooth((fbm(t * 3.5 + 2, seed * 0.37, seed + 5, 3) - gap) / 0.16) : 1;
      const al = a * taper * g * (0.7 + 0.6 * fbm(t * 8, seed + 2, seed + 1, 2));
      if (al < 0.01) continue;
      c.globalAlpha = Math.min(1, al);
      c.lineWidth = w * (0.6 + 0.6 * taper);
      c.beginPath();
      c.moveTo(p.x + nx * j1, p.y + ny * j1);
      c.lineTo(q.x + nx * j2, q.y + ny * j2);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  /** 沿曲線往一側平移（法令紋外側的肉、眼袋） */
  function offsetCurve(pts, d) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let nx = -(b.y - a.y), ny = b.x - a.x;
      const l = Math.hypot(nx, ny) || 1;
      out.push({ x: pts[i].x + (nx / l) * d, y: pts[i].y + (ny / l) * d });
    }
    return out;
  }
  function softLine(c, pts, w, a) {
    const S = sampleCurve(pts, 24);
    c.save();
    c.globalAlpha = a; c.lineWidth = w; c.lineCap = "round"; c.lineJoin = "round";
    c.beginPath();
    S.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.stroke();
    c.restore();
  }

  // ---------- 一次性的分析：遮罩、皺紋深度圖、斑點、髮絲 ----------
  async function analyze(base, crop, report) {
    const { snapshot, lm, hairY, W, H, seg } = base;
    const { x0, y0, cw: w, ch: h } = crop;
    const N = w * h;
    const full = document.createElement("canvas");
    full.width = W; full.height = H;
    full.getContext("2d").drawImage(snapshot, 0, 0, W, H);
    const src = full.getContext("2d").getImageData(x0, y0, w, h).data;

    const Q = (i) => ({ x: lm[i].x * W - x0, y: lm[i].y * H - y0 });
    const oval = OVAL.map(Q);
    let fl = Infinity, fr = -Infinity;
    for (const p of oval) { fl = Math.min(fl, p.x); fr = Math.max(fr, p.x); }
    const fw = fr - fl;
    const hy = hairY - y0;
    const chinY = Q(152).y;
    const fh = chinY - Math.min(hy, Q(10).y);
    const cx = (fl + fr) / 2;
    const eyeW = (dist(Q(33), Q(133)) + dist(Q(362), Q(263))) / 2;
    const mw = dist(Q(61), Q(291));
    const R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N), L = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      R[i] = src[i * 4]; G[i] = src[i * 4 + 1]; B[i] = src[i * 4 + 2];
      L[i] = 0.3 * R[i] + 0.59 * G[i] + 0.11 * B[i];
    }
    const Lb1 = blur(L, w, h, fw * 0.005);       // 細節（毛孔、髮絲）
    const Lb2 = blur(L, w, h, fw * 0.03);        // 中等起伏
    await report(0.08);

    // 分割遮罩（裁成同樣範圍）
    const segCrop = (arr) => {
      if (!seg || !arr) return null;
      const m = new Float32Array(N), sx = seg.w / W, sy = seg.h / H;
      for (let y = 0; y < h; y++) {
        const yy = Math.min(seg.h - 1, Math.floor((y + y0) * sy));
        for (let x = 0; x < w; x++) m[y * w + x] = arr[yy * seg.w + Math.min(seg.w - 1, Math.floor((x + x0) * sx))];
      }
      return blur(m, w, h, Math.max(1, fw * 0.004));
    };
    const segHair = seg ? segCrop(seg.hair) : null;
    const segFace = seg ? segCrop(seg.face) : null;
    const segBody = seg ? segCrop(seg.body) : null;

    // 皮膚顏色樣本（兩頰、額頭中央）
    const sample = (p, r) => {
      const out = [];
      for (let y = Math.round(p.y - r); y <= p.y + r; y += 2) for (let x = Math.round(p.x - r); x <= p.x + r; x += 2) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        out.push(y * w + x);
      }
      return out;
    };
    const med = (arr) => { const a = arr.slice().sort((p, q) => p - q); return a[a.length >> 1] || 0; };
    const skinIdx = [...sample(Q(50), eyeW * 0.25), ...sample(Q(280), eyeW * 0.25), ...sample(Q(151), eyeW * 0.15)];
    const sr = med(skinIdx.map((i) => R[i])), sg = med(skinIdx.map((i) => G[i])), sb = med(skinIdx.map((i) => B[i]));
    const sSum = sr + sg + sb + 1, scr = sr / sSum, scg = sg / sSum;
    const skinL = 0.3 * sr + 0.59 * sg + 0.11 * sb;
    const skinSim = (i) => {
      const s = R[i] + G[i] + B[i] + 1;
      const d = Math.hypot(R[i] / s - scr, G[i] / s - scg);
      return clamp01(1 - (d - 0.025) / 0.045);
    };

    // 頭髮：有分割就用分割；沒有就用「髮際線上方的顏色」找相近的點
    let hairM = segHair;
    if (!hairM) {
      hairM = new Float32Array(N);
      const hs = [];
      for (let y = Math.max(0, Math.round(hy - fh * 0.16)); y < Math.max(1, Math.round(hy - fh * 0.03)); y += 2)
        for (let x = Math.round(cx - fw * 0.2); x < cx + fw * 0.2; x += 2) if (x >= 0 && x < w && y >= 0) hs.push(y * w + x);
      const hr = med(hs.map((i) => R[i])), hg = med(hs.map((i) => G[i])), hb = med(hs.map((i) => B[i]));
      const hasHair = hs.length > 4 && Math.hypot(hr - sr, hg - sg, hb - sb) > 45;
      if (hasHair) {
        const ovalM = canvasMask(w, h, (c) => { polyPath(c, oval); c.fill(); });
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (ovalM[i] > 0 || y > chinY + fh * 0.5 || x < fl - fw * 0.6 || x > fr + fw * 0.6) continue;
          // 下巴以下、兩側下顎之間是脖子，不會是頭髮
          if (y > chinY - fh * 0.15 && x > Q(172).x - fw * 0.06 && x < Q(397).x + fw * 0.06) continue;
          const d = Math.hypot(R[i] - hr, G[i] - hg, B[i] - hb);
          hairM[i] = clamp01(1 - (d - 22) / 40);
        }
        hairM = blur(hairM, w, h, 1);
      }
    }
    await report(0.16);

    // 皮膚遮罩（臉＋額頭，扣掉眼、眉、嘴、鼻孔與頭髮）
    const browTopY = Math.min(Q(105).y, Q(334).y);
    const faceArea = canvasMask(w, h, (c) => {
      polyPath(c, oval); c.fill();
      c.beginPath();
      c.ellipse(cx, browTopY, fw * 0.46, Math.max(eyeW, browTopY - (hy - fh * 0.02)), 0, Math.PI, 2 * Math.PI);
      c.fill();
    });
    const feat = canvasMask(w, h, (c) => {
      c.lineJoin = "round";
      for (const ids of [EYE_A, EYE_B]) { polyPath(c, ids.map(Q)); c.fill(); c.lineWidth = eyeW * 0.08; c.stroke(); }
      for (const ids of [BROW_A, BROW_B]) { polyPath(c, ids.map(Q)); c.fill(); c.lineWidth = eyeW * 0.06; c.stroke(); }
      polyPath(c, LIPS.map(Q)); c.fill();
      for (const i of [79, 309]) { const p = Q(i); c.beginPath(); c.ellipse(p.x, p.y, eyeW * 0.13, eyeW * 0.08, 0, 0, 7); c.fill(); }
    });
    const featB = blur(feat, w, h, Math.max(1, eyeW * 0.035));
    const faceB = blur(faceArea, w, h, Math.max(1, fw * 0.015));
    const skinM = new Float32Array(N), neckM = new Float32Array(N);
    const jawL = Q(172).x, jawR = Q(397).x;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const sim = skinSim(i);
      const face = segFace ? Math.max(segFace[i] * Math.min(1, faceB[i] * 1.6), faceB[i] * sim * 0.5) : faceB[i] * sim;
      skinM[i] = clamp01(face * (1 - featB[i]) * (1 - hairM[i]));
      if (y > chinY - fh * 0.05) {
        const inX = smooth((x - jawL + fw * 0.05) / (fw * 0.1)) * smooth((jawR + fw * 0.05 - x) / (fw * 0.1));
        const body = segBody ? segBody[i] : sim * smooth(1 - Math.abs(L[i] - skinL) / 90);
        neckM[i] = clamp01(body * inX * (1 - hairM[i]) * (1 - skinM[i]));
      }
    }
    await report(0.24);

    // 眉毛（變灰用）與眼睛、嘴唇
    const browM = blur(canvasMask(w, h, (c) => { c.lineJoin = "round"; c.lineWidth = eyeW * 0.1; for (const ids of [BROW_A, BROW_B]) { polyPath(c, ids.map(Q)); c.fill(); c.stroke(); } }), w, h, 1);
    const eyeM = canvasMask(w, h, (c) => { for (const ids of [EYE_A, EYE_B]) { polyPath(c, ids.map(Q)); c.fill(); } });
    const lipM = blur(canvasMask(w, h, (c) => { polyPath(c, LIPS.map(Q)); c.fill(); }), w, h, 1);
    // 黑眼圈：眼睛下方的半月形
    const ringM = blur(canvasMask(w, h, (c) => {
      for (const ids of [LOWLID_A, LOWLID_B]) {
        const lid = ids.map(Q);
        const sgn = lid[0].x < lid[lid.length - 1].x ? 1 : -1;
        const low = offsetCurve(lid, sgn * eyeW * 0.3);
        c.beginPath();
        lid.forEach((p, k) => (k ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
        low.slice().reverse().forEach((p) => c.lineTo(p.x, p.y));
        c.closePath(); c.fill();
      }
    }), w, h, eyeW * 0.08);
    // 臉頰（年輕時的紅潤）
    const cheekM = canvasMask(w, h, (c) => {
      for (const i of [50, 280]) {
        const p = Q(i), r = fw * 0.12;
        const gr = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = gr; c.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
      }
    });

    // ---------- 皺紋深度圖 ----------
    const wf = Math.max(1, fw * 0.0042);    // 細紋粗細
    const groups = [];
    function group(name, a0, a1, ao, sh, rb, groove, bulge, region = "skin") {
      const D = canvasMask(w, h, groove);
      if (bulge) { const Bm = canvasMask(w, h, bulge); for (let i = 0; i < N; i++) D[i] -= Bm[i] * 0.3; }
      const Da = blur(D, w, h, rb), Ds = blur(D, w, h, rb * 1.9);
      const AO = new Float32Array(N), SH = new Float32Array(N);
      for (let i = 0; i < N; i++) AO[i] = Da[i] > 0 ? Da[i] : 0;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        // 光從上方偏左照下來：凹痕上緣暗、下緣亮
        SH[i] = -((Ds[i + w] - Ds[i - w]) + 0.3 * (Ds[i + 1] - Ds[i - 1]));
      }
      normalize(AO); normalize(SH);
      groups.push({ name, a0, a1, ao, sh, AO, SH, region });
    }
    const side = (o, i) => (Q(o).x < Q(i).x ? -1 : 1);   // 往臉外側的方向

    // 抬頭紋
    // 抬頭紋：三到四條，長短、間距、深淺都不一樣，中間深、兩端淡出，常常斷開
    group("forehead", 26, 88, 0.17, 0.09, wf * 1.0, (c) => {
      const topF = Math.max(hy + fh * 0.05, browTopY - fh * 0.3);
      const xl = Q(54).x + fw * 0.05, xr = Q(284).x - fw * 0.05;
      const r = rng(31);
      const ts = [0.2, 0.42, 0.62, 0.8];
      ts.forEach((t0, k) => {
        const t = t0 + (r() - 0.5) * 0.06;
        const yk = browTopY - (browTopY - topF) * t;
        if (yk < topF) return;
        const a = 0.06 + r() * 0.22, b = 0.94 - r() * 0.22;   // 每條起訖不同
        const pts = [];
        for (let j = 0; j <= 10; j++) {
          const u = a + (b - a) * (j / 10);
          pts.push({ x: xl + (xr - xl) * u, y: yk - Math.sin(u * Math.PI) * eyeW * (0.06 + 0.04 * r()) + Math.sin(u * Math.PI * (2 + k)) * eyeW * 0.025 });
        }
        stroke(c, pts, wf * (1.1 - k * 0.1), [0.9, 1, 0.75, 0.5][k], 11 + k * 7, { gaps: 0.42, jitter: wf * 1.3, taper: 1.1 });
      });
    });
    // 眉間紋（川字）
    group("glabella", 35, 80, 0.2, 0.1, wf * 0.7, (c) => {
      const m = Q(9), sp = dist(Q(107), Q(336));
      for (const [s, k] of [[-1, 0], [1, 1]]) {
        const x = m.x + s * sp * 0.13;
        stroke(c, [{ x: x + s * sp * 0.03, y: m.y - eyeW * 0.22 }, { x, y: m.y }, { x: x - s * sp * 0.03, y: m.y + eyeW * 0.2 }], wf, 0.85, 41 + k, { gaps: 0.1, taper: 1 });
      }
      stroke(c, [{ x: m.x - sp * 0.05, y: Q(168).y }, { x: m.x + sp * 0.05, y: Q(168).y + eyeW * 0.02 }], wf, 0.6, 45, { gaps: 0 });
    });
    // 魚尾紋
    group("crow", 27, 85, 0.26, 0.12, wf * 0.8, (c) => {
      for (const [o, i] of [[33, 133], [263, 362]]) {
        const s = side(o, i), p = Q(o);
        const ang = [-0.55, -0.25, 0.02, 0.3, 0.6];
        ang.forEach((a, k) => {
          const Ln = eyeW * (0.42 + 0.12 * Math.sin(k * 2.1));
          const st = { x: p.x + s * eyeW * 0.1, y: p.y + a * eyeW * 0.05 };
          const e = { x: st.x + s * Math.cos(a) * Ln, y: st.y + Math.sin(a) * Ln + Ln * 0.12 };
          stroke(c, [st, lerpP(st, e, 0.5), e], wf * 1.05, 0.95, 60 + k * 3 + (s > 0 ? 50 : 0), { gaps: 0.18 });
        });
      }
    });
    // 眼下細紋
    group("undereye", 30, 75, 0.2, 0.1, wf * 0.8, (c) => {
      for (const ids of [LOWLID_A, LOWLID_B]) {
        const lid = ids.map(Q);
        const sgn = lid[0].x < lid[lid.length - 1].x ? 1 : -1;
        for (const [d, k] of [[0.16, 0], [0.26, 1], [0.36, 2]]) {
          const pts = offsetCurve(lid, sgn * eyeW * d).slice(2 - k > 0 ? 1 : 0);
          stroke(c, pts, wf * 0.9, 0.85 - k * 0.15, 80 + k + sgn * 9, { gaps: 0.32 });
        }
      }
    });
    // 眼袋與淚溝：下眼皮下方鼓起，下緣與內眼角往下是凹痕
    group("eyebag", 40, 95, 0.06, 0.2, eyeW * 0.07, (c) => {
      for (const ids of [LOWLID_A, LOWLID_B]) {
        const lid = ids.map(Q);
        const sgn = lid[0].x < lid[lid.length - 1].x ? 1 : -1;
        const low = offsetCurve(lid, sgn * eyeW * 0.42);
        softLine(c, low.slice(0, 8), eyeW * 0.07, 0.9);
        const inner = lid[0];
        const out = lid[lid.length - 1];
        const dir = out.x > inner.x ? 1 : -1;
        softLine(c, [{ x: inner.x, y: inner.y + eyeW * 0.12 }, { x: inner.x + dir * eyeW * 0.15, y: inner.y + eyeW * 0.38 }, { x: inner.x + dir * eyeW * 0.4, y: inner.y + eyeW * 0.55 }], eyeW * 0.06, 0.8);
      }
    }, (c) => {
      for (const ids of [LOWLID_A, LOWLID_B]) {
        const lid = ids.map(Q);
        const sgn = lid[0].x < lid[lid.length - 1].x ? 1 : -1;
        softLine(c, offsetCurve(lid, sgn * eyeW * 0.22).slice(1, 8), eyeW * 0.2, 0.9);
      }
    });
    // 法令紋：鼻翼到嘴角外側，外側是鼓起的臉頰肉
    group("nasolabial", 22, 88, 0.32, 0.3, fw * 0.007, (c) => {
      for (const [al, mc, o, i] of [[129, 61, 33, 133], [358, 291, 263, 362]]) {
        const s = side(o, i), a = Q(al), m = Q(mc);
        const pts = [{ x: a.x + s * eyeW * 0.04, y: a.y - eyeW * 0.08 }, { x: a.x + s * mw * 0.16, y: (a.y + m.y) / 2 }, { x: m.x + s * mw * 0.13, y: m.y + mw * 0.05 }, { x: m.x + s * mw * 0.1, y: m.y + mw * 0.3 }];
        stroke(c, pts, fw * 0.012, 1, 120 + (s > 0 ? 9 : 0), { gaps: 0, taper: 0.9, jitter: wf * 0.6 });
      }
    }, (c) => {
      for (const [al, mc, o, i] of [[129, 61, 33, 133], [358, 291, 263, 362]]) {
        const s = side(o, i), a = Q(al), m = Q(mc);
        const pts = [{ x: a.x + s * mw * 0.2, y: a.y }, { x: a.x + s * mw * 0.32, y: (a.y + m.y) / 2 }, { x: m.x + s * mw * 0.28, y: m.y + mw * 0.1 }];
        softLine(c, pts, fw * 0.075, 1);
      }
    });
    // 木偶紋與嘴邊肉
    group("marionette", 45, 92, 0.24, 0.22, fw * 0.007, (c) => {
      for (const [mc, o, i] of [[61, 33, 133], [291, 263, 362]]) {
        const s = side(o, i), m = Q(mc);
        const bot = chinY - (chinY - m.y) * 0.42;
        stroke(c, [{ x: m.x + s * mw * 0.02, y: m.y + mw * 0.06 }, { x: m.x + s * mw * 0.04, y: (m.y + bot) / 2 }, { x: m.x + s * mw * 0.09, y: bot }], fw * 0.01, 1, 140 + (s > 0 ? 4 : 0), { gaps: 0, taper: 0.9 });
      }
    }, (c) => {
      for (const [mc, o, i] of [[61, 33, 133], [291, 263, 362]]) {
        const s = side(o, i), m = Q(mc);
        softLine(c, [{ x: m.x + s * mw * 0.2, y: m.y + mw * 0.15 }, { x: m.x + s * mw * 0.3, y: chinY - (chinY - m.y) * 0.25 }], fw * 0.08, 1);
      }
    });
    // 下巴橫紋
    group("chin", 45, 85, 0.2, 0.2, fw * 0.006, (c) => {
      const t = Q(17), y = t.y + (chinY - t.y) * 0.38;
      stroke(c, [{ x: t.x - mw * 0.3, y: y - mw * 0.04 }, { x: t.x, y }, { x: t.x + mw * 0.3, y: y - mw * 0.04 }], fw * 0.009, 0.9, 150, { gaps: 0.1 });
    });
    // 唇上下的直紋
    group("lip", 62, 95, 0.18, 0.08, wf * 0.8, (c) => {
      const r = rng(7);
      const L0 = Q(61), R0 = Q(291);
      for (let k = 0; k < 7; k++) {
        const u = 0.2 + (k / 6) * 0.6 + (r() - 0.5) * 0.04;
        const top = k % 2 === 0;
        const base = top ? lerpP(Q(37), Q(267), clamp01((u - 0.18) / 0.64)) : lerpP(Q(84), Q(314), clamp01((u - 0.18) / 0.64));
        const x = L0.x + (R0.x - L0.x) * u;
        const y0p = top ? base.y - mw * 0.03 : base.y + mw * 0.03;
        const len = mw * (0.04 + r() * 0.05);
        stroke(c, [{ x, y: y0p }, { x: x + (r() - 0.5) * wf * 2, y: y0p + (top ? -len : len) }], wf * 0.7, 0.5 + r() * 0.4, 170 + k, { gaps: 0, taper: 0.8 });
      }
    });
    // 臉頰細紋
    group("cheek", 62, 95, 0.24, 0.1, wf * 0.6, (c) => {
      for (const [ci, o, i] of [[205, 33, 133], [425, 263, 362]]) {
        const s = side(o, i), p = Q(ci);
        for (let k = 0; k < 3; k++) {
          const st = { x: p.x + s * fw * (0.02 + k * 0.03), y: p.y - fw * 0.03 + k * fw * 0.02 };
          stroke(c, [st, { x: st.x + s * fw * 0.04, y: st.y + fw * 0.05 }, { x: st.x + s * fw * 0.05, y: st.y + fw * 0.1 }], wf * 0.9, 0.7, 190 + k + (s > 0 ? 9 : 0), { gaps: 0.35 });
        }
      }
    });
    // 頸紋
    group("neck", 40, 90, 0.26, 0.1, wf * 0.9, (c) => {
      const nl = Q(172).x + fw * 0.06, nr = Q(397).x - fw * 0.06;
      for (let k = 0; k < 3; k++) {
        const y = chinY + fh * (0.13 + k * 0.1);
        if (y > h - 2) break;
        stroke(c, [{ x: nl, y: y - fw * 0.02 }, { x: (nl + nr) / 2, y: y + fw * 0.012 }, { x: nr, y: y - fw * 0.02 }], wf * 1.6, 0.85 - k * 0.15, 210 + k, { gaps: 0.25, jitter: wf * 1.4 });
      }
    }, null, "neck");
    // 凹陷：太陽穴、顴骨下方、眼窩
    group("hollow", 55, 95, 0.12, 0.05, fw * 0.03, (c) => {
      for (const [t, cb, o, i] of [[127, 187, 33, 133], [356, 411, 263, 362]]) {
        const s = side(o, i);
        const tp = Q(t), cp = Q(cb);
        softLine(c, [{ x: tp.x - s * fw * 0.04, y: tp.y - fw * 0.12 }, { x: tp.x - s * fw * 0.05, y: tp.y - fw * 0.02 }], fw * 0.07, 0.8);
        softLine(c, [{ x: cp.x + s * fw * 0.02, y: cp.y + fw * 0.03 }, { x: cp.x - s * fw * 0.02, y: cp.y + fw * 0.08 }], fw * 0.06, 0.6);
      }
    });
    await report(0.6);

    // ---------- 斑點、斑駁膚色、髮絲 ----------
    const spots = blur(canvasMask(w, h, (c) => {
      const r = rng(97);
      const centers = [Q(50), Q(280), Q(151), Q(67), Q(297), Q(127), Q(356), Q(205), Q(425)];
      for (let k = 0; k < 22; k++) {
        const p = centers[k % centers.length];
        const x = p.x + (r() - 0.5) * fw * 0.22, y = p.y + (r() - 0.5) * fw * 0.16;
        const rad = fw * (0.005 + r() * r() * 0.02);
        for (let j = 0; j < 3; j++) {
          const xx = x + (r() - 0.5) * rad, yy = y + (r() - 0.5) * rad, rr = rad * (0.6 + r() * 0.6);
          const gr = c.createRadialGradient(xx, yy, 0, xx, yy, rr);
          gr.addColorStop(0, `rgba(255,255,255,${0.5 + r() * 0.5})`); gr.addColorStop(0.7, "rgba(255,255,255,0.35)"); gr.addColorStop(1, "rgba(255,255,255,0)");
          c.fillStyle = gr; c.fillRect(xx - rr, yy - rr, 2 * rr, 2 * rr);
        }
      }
    }), w, h, 1);
    const mottle = new Float32Array(N), strand = new Float32Array(N), sideW = new Float32Array(N), crepe = new Float32Array(N);
    const sc1 = 1 / (fw * 0.05), sc2 = 1 / (fw * 0.011);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      mottle[i] = fbm(x * sc1, y * sc1, 3, 3) - 0.5;
      const cn = fbm(x * sc2, y * sc2 * 1.6, 9, 3);
      crepe[i] = Math.pow(1 - Math.abs(2 * cn - 1), 6);   // 細碎的網狀皺褶
      sideW[i] = clamp01((Math.abs(x - cx) - fw * 0.25) / (fw * 0.35));
    }
    // 髮絲方向：用頭髮本身的紋理算出走向（結構張量），再沿著走向把雜訊抹開（LIC），
    // 得到一根根順著頭髮方向的「髮絲編號」，決定哪些髮絲先變白
    {
      const Ls = blur(L, w, h, 1);
      const J11 = new Float32Array(N), J12 = new Float32Array(N), J22 = new Float32Array(N);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (hairM[i] < 0.02 && browM[i] < 0.02) continue;
        const ix = Ls[i + 1] - Ls[i - 1], iy = Ls[i + w] - Ls[i - w];
        J11[i] = ix * ix; J12[i] = ix * iy; J22[i] = iy * iy;
      }
      const rt = Math.max(3, fw * 0.035);
      const T11 = blur(J11, w, h, rt), T12 = blur(J12, w, h, rt), T22 = blur(J22, w, h, rt);
      const dx = new Float32Array(N), dy = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const th = 0.5 * Math.atan2(2 * T12[i], T11[i] - T22[i]) + Math.PI / 2;   // 與亮度變化垂直＝髮絲方向
        dx[i] = Math.cos(th); dy[i] = Math.sin(th);
      }
      let noise = new Float32Array(N);
      for (let i = 0; i < N; i++) noise[i] = hash(i % w, (i / w) | 0, 77);
      { const t = new Float32Array(N); boxH(noise, t, w, h, 1); boxV(t, noise, w, h, 1); }   // 稍微柔化，髮絲不要細到只有一個像素
      const K = Math.max(10, Math.round(fw * 0.07));
      const zs = Math.sqrt(2 * K + 1) / 0.29;
      const clump = 1 / (fw * 0.06);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (hairM[i] < 0.02 && browM[i] < 0.02) continue;
        let sum = noise[i], cnt = 1;
        for (const sgn of [1, -1]) {
          let px = x, py = y, vx = dx[i] * sgn, vy = dy[i] * sgn;
          for (let k = 0; k < K; k++) {
            px += vx; py += vy;
            const xi = Math.round(px), yi = Math.round(py);
            if (xi < 0 || yi < 0 || xi >= w || yi >= h) break;
            const j = yi * w + xi;
            if (hairM[j] < 0.02 && browM[j] < 0.02) break;
            sum += noise[j]; cnt++;
            let nx = dx[j], ny = dy[j];
            if (nx * vx + ny * vy < 0) { nx = -nx; ny = -ny; }
            vx = nx; vy = ny;
          }
        }
        strand[i] = sum / cnt;
      }
      // 依實際分布標準化成 0–1 均勻分布，再加一點成撮的變化
      let m1 = 0, m2 = 0, mc = 0;
      for (let i = 0; i < N; i++) if (hairM[i] >= 0.02 || browM[i] >= 0.02) { m1 += strand[i]; m2 += strand[i] * strand[i]; mc++; }
      const mean = mc ? m1 / mc : 0.5, sd = mc ? Math.sqrt(Math.max(1e-8, m2 / mc - mean * mean)) : 0.1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (hairM[i] < 0.02 && browM[i] < 0.02) continue;
        const u = 1 / (1 + Math.exp(-1.7 * (strand[i] - mean) / sd));
        strand[i] = clamp01(0.85 * u + 0.15 * fbm(x * clump, y * clump, 55, 3) * 1.4 - 0.03);
      }
      void zs;
    }
    // 頭髮平均亮度（保留光影用）
    let hs = 0, hn = 0;
    for (let i = 0; i < N; i++) if (hairM[i] > 0.6) { hs += Lb2[i]; hn++; }
    const hairMeanL = hn ? hs / hn : 60;
    // 年輕用：平滑過的顏色
    const rb = Math.max(1.5, fw * 0.012);
    const Rb = blur(R, w, h, rb), Gb = blur(G, w, h, rb), Bb = blur(B, w, h, rb);
    await report(0.72);

    return { W, H, w, h, N, x0, y0, full, R, G, B, L, Lb1, Lb2, Rb, Gb, Bb, hairM, skinM, neckM, browM, eyeM, lipM, ringM, cheekM, groups, spots, mottle, crepe, strand, sideW, hairMeanL, skinL, fw, eyeW, mw, lm };
  }

  // ---------- 一個年紀的顏色與紋理 ----------
  function paint(A, age, now) {
    const { w, h, N, R, G, B, L, Lb1, Lb2 } = A;
    const rel = (a0, a1) => Math.max(0, ramp(age, a0, a1) - ramp(now, a0, a1));
    const older = age > now, young = age < now ? smooth((now - age) / Math.max(1, now - 3)) : 0;
    const child = age < now ? smooth((13 - age) / 9) : 0;
    const crep = rel(55, 98), tex = rel(25, 95), tone = rel(35, 98), spot = rel(50, 96), dark = rel(35, 85);
    const gray = rel(32, 88), browGray = rel(50, 95), sclera = rel(55, 95), lipAge = rel(40, 92);
    const gw = A.groups.map((g) => ({ g, k: older ? rel(g.a0, g.a1) : 0 })).filter((x) => x.k > 0.005);
    const img = new ImageData(w, h), d = img.data;
    for (let i = 0; i < N; i++) {
      let r = R[i], g = G[i], b = B[i];
      const sk = A.skinM[i], nk = A.neckM[i], skin = Math.max(sk, nk);
      if (older) {
        if (skin > 0.01) {
          // 紋理：放大原本的毛孔與起伏
          const det = (L[i] - Lb1[i]) * 0.45 * tex + (Lb1[i] - Lb2[i]) * 0.14 * tex;
          let nr = r + det, ng = g + det, nb = b + det;
          // 斑駁、偏黃、去飽和、暗沉
          const m = A.mottle[i] * tex;
          nr *= 1 + m * 0.07; ng *= 1 + m * 0.1; nb *= 1 + m * 0.15;
          const lum = 0.3 * nr + 0.59 * ng + 0.11 * nb, s = 0.1 * tone;
          nr += (lum - nr) * s; ng += (lum - ng) * s; nb += (lum - nb) * s;
          nr *= 1 - 0.01 * tone; ng *= 1 - 0.035 * tone; nb *= 1 - 0.07 * tone;
          // 老人斑
          const sp = A.spots[i] * spot;
          nr *= 1 - 0.14 * sp; ng *= 1 - 0.22 * sp; nb *= 1 - 0.32 * sp;
          // 黑眼圈
          const rg = A.ringM[i] * dark;
          nr *= 1 - 0.035 * rg; ng *= 1 - 0.06 * rg; nb *= 1 - 0.03 * rg;
          // 皺紋：凹痕陰影與亮邊
          let f = 1;
          for (const { g: G0, k } of gw) {
            const reg = G0.region === "neck" ? nk : sk;
            if (reg < 0.01) continue;
            const ao = G0.AO[i], shv = G0.SH[i];
            if (ao === 0 && shv === 0) continue;
            f += (-G0.ao * ao + G0.sh * shv) * k * reg / Math.max(0.01, skin);
          }
          f -= 0.16 * crep * A.crepe[i] * sk;
          f = Math.max(0.42, Math.min(1.3, f));
          if (f < 1) { nr *= Math.pow(f, 0.85); ng *= f; nb *= Math.pow(f, 1.12); }
          else { nr *= f; ng *= f; nb *= 1 + (f - 1) * 0.9; }
          r += (nr - r) * skin; g += (ng - g) * skin; b += (nb - b) * skin;
        }
        // 嘴唇：變淡、變暗
        const lp = A.lipM[i] * lipAge;
        if (lp > 0.01) {
          const lum = 0.3 * r + 0.59 * g + 0.11 * b;
          r += (lum - r) * 0.4 * lp; g += (lum - g) * 0.3 * lp; b += (lum - b) * 0.3 * lp;
          r *= 1 - 0.08 * lp; g *= 1 - 0.06 * lp; b *= 1 - 0.04 * lp;
        }
        // 眼白泛黃
        const ey = A.eyeM[i] * sclera;
        if (ey > 0.01 && L[i] > 120) { b *= 1 - 0.14 * ey; g *= 1 - 0.03 * ey; }
        // 頭髮：一根根變白（順著髮絲方向），鬢角先白；保留原本的髮絲紋理與明暗
        const hm = A.hairM[i];
        if (hm > 0.01 && gray > 0) {
          const local = Math.min(1, gray * (1 + 0.35 * A.sideW[i]));
          // 一根根變白但不是剪貼：白髮比例隨年紀連續增加，用很寬的過渡避免一塊塊黑斑
          const wt = clamp01(smooth((local * 1.15 - A.strand[i]) / 0.55 + 0.5) * (0.35 + 0.65 * local));
          // 白髮的明暗沿用原本頭髮的光影與髮絲紋理（放大），才不會像一塊灰色色塊
          // 頭髮邊緣混到背景的像素不放大紋理，避免白邊
          const core = smooth((hm - 0.35) / 0.5);
          const V = Math.max(55, Math.min(228, 118 + 78 * gray + core * ((Math.min(L[i], 170) - A.hairMeanL) * 1.5 + (L[i] - Lb1[i]) * 1.6 + (Lb1[i] - Lb2[i]) * 0.6)));
          const wr = V + 1, wg = V, wb = V - 3 - 6 * gray;
          // 還沒白的髮絲：褪色、稍微變淺（灰黑）
          const lum = 0.3 * r + 0.59 * g + 0.11 * b, ds = 0.4 * gray;
          let nr = r + (lum - r) * ds, ng = g + (lum - g) * ds, nb = b + (lum - b) * ds;
          const lift = 18 * gray;
          nr += lift; ng += lift; nb += lift;
          nr += (wr - nr) * wt; ng += (wg - ng) * wt; nb += (wb - nb) * wt;
          r += (nr - r) * hm; g += (ng - g) * hm; b += (nb - b) * hm;
        }
        // 眉毛變灰
        const bm = A.browM[i] * browGray;
        const hairy = smooth((A.skinL - L[i] - 12) / 40);
        if (bm > 0.01 && hairy > 0.01) {
          const wt = smooth((browGray * 0.55 - A.strand[i]) / 0.12 + 0.5) * bm * hairy;
          const V = Math.min(215, 130 + 50 * browGray + (L[i] - Lb1[i]) * 1.2);
          const lum = 0.3 * r + 0.59 * g + 0.11 * b;
          const dsb = 0.45 * bm * browGray * hairy;
          r += (lum - r) * dsb; g += (lum - g) * dsb; b += (lum - b) * dsb;
          r += (V + 2 - r) * wt; g += (V - g) * wt; b += (V - 6 - b) * wt;
        }
      } else if (young > 0) {
        if (skin > 0.01) {
          // 平滑但保留一點紋理，膚色變亮、紅潤
          const t = 0.88 * young * skin;
          const keep = 0.18;
          let nr = A.Rb[i] + (r - A.Rb[i]) * keep, ng = A.Gb[i] + (g - A.Gb[i]) * keep, nb = A.Bb[i] + (b - A.Bb[i]) * keep;
          nr *= 1 + 0.06 * young; ng *= 1 + 0.05 * young; nb *= 1 + 0.045 * young;
          const rg = A.ringM[i] * young;
          nr *= 1 + 0.07 * rg; ng *= 1 + 0.08 * rg; nb *= 1 + 0.08 * rg;
          const ck = A.cheekM[i] * (0.1 * young + 0.1 * child);
          nr += (232 - nr) * ck * 0.5; ng += (150 - ng) * ck * 0.35; nb += (145 - nb) * ck * 0.35;
          r += (nr - r) * t; g += (ng - g) * t; b += (nb - b) * t;
        }
        const lp = A.lipM[i] * young;
        if (lp > 0.01) { r *= 1 + 0.06 * lp; g *= 1 - 0.02 * lp; b *= 1 + 0.01 * lp; }
      }
      const k = i * 4;
      d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = 255;
    }
    return img;
  }

  /** 一個大變形切成小步套上去，避免畫面折疊 */
  function apply(ed, op, n = 4) {
    const f = 1 / n;
    for (let i = 0; i < n; i++) {
      ed.apply(op.type === "scale" ? { ...op, kx: op.kx * f, ky: op.ky * f } : { ...op, vx: op.vx * f, vy: op.vy * f });
    }
  }

  function buildFrame(A, base, age, now) {
    // 先上色（在原本的臉上，遮罩才對得準），再變形
    const img = paint(A, age, now);
    const snap = document.createElement("canvas");
    snap.width = A.W; snap.height = A.H;
    const sc = snap.getContext("2d");
    sc.drawImage(A.full, 0, 0);
    sc.putImageData(img, A.x0, A.y0);

    const ed = root.Morph.createEditor({ snapshot: snap, lm: base.lm, hairY: base.hairY, W: A.W, H: A.H });
    const P = (i) => ed.P(i);
    const fw = ed.fw, eyeW = A.eyeW, mw = A.mw;
    const rel = (a0, a1) => Math.max(0, ramp(age, a0, a1) - ramp(now, a0, a1));
    const young = age < now ? smooth((now - age) / Math.max(1, now - 3)) : 0;
    const child = age < now ? smooth((13 - age) / 9) : 0;

    if (age > now) {
      const sag = rel(35, 92) * 1.25, lid = rel(40, 92) * 1.15, nose = rel(30, 98), lip = rel(35, 96);
      // 下顎與嘴邊肉下垂、稍微往外
      for (const i of [172, 397]) {
        const sd = P(i).x < P(152).x ? -1 : 1;
        apply(ed, { type: "push", cx: P(i).x - sd * fw * 0.04, cy: P(i).y - fw * 0.04, rx: fw * 0.22, ry: fw * 0.2, vx: sd * fw * 0.018 * sag, vy: fw * 0.07 * sag }, 6);
      }
      // 臉頰下垂
      for (const i of [50, 280]) apply(ed, { type: "push", cx: P(i).x, cy: P(i).y, rx: fw * 0.17, ry: fw * 0.15, vx: 0, vy: fw * 0.045 * sag }, 6);
      // 嘴角下垂
      for (const i of [61, 291]) apply(ed, { type: "push", cx: P(i).x, cy: P(i).y, rx: mw * 0.3, ry: mw * 0.24, vx: 0, vy: mw * 0.08 * sag });
      // 上眼皮下垂、眉尾下垂、眼睛變小
      for (const i of [159, 386]) apply(ed, { type: "push", cx: P(i).x, cy: P(i).y - eyeW * 0.2, rx: eyeW * 0.6, ry: eyeW * 0.32, vx: 0, vy: eyeW * 0.13 * lid });
      for (const i of [46, 276]) apply(ed, { type: "push", cx: P(i).x, cy: P(i).y, rx: eyeW * 0.5, ry: eyeW * 0.38, vx: 0, vy: eyeW * 0.12 * lid });
      for (const [o, i] of [[33, 133], [263, 362]]) {
        const c = mid(P(o), P(i));
        apply(ed, { type: "scale", cx: c.x, cy: c.y, rx: eyeW * 0.9, ry: eyeW * 0.6, kx: -0.04 * lid, ky: -0.1 * lid });
      }
      // 鼻子變長、鼻頭下垂
      apply(ed, { type: "push", cx: P(1).x, cy: P(1).y, rx: fw * 0.11, ry: fw * 0.1, vx: 0, vy: fw * 0.026 * nose });
      // 嘴唇變薄
      const mc = mid(P(13), P(14));
      apply(ed, { type: "scale", cx: mc.x, cy: mc.y, rx: mw * 0.7, ry: mw * 0.3, kx: 0, ky: -0.22 * lip });
      // 雙下巴：下巴下方往下延伸
      apply(ed, { type: "push", cx: P(152).x, cy: P(152).y - fw * 0.02, rx: fw * 0.28, ry: fw * 0.13, vx: 0, vy: fw * 0.035 * sag }, 6);
    }
    if (young > 0) {
      for (const [o, i] of [[33, 133], [263, 362]]) {
        const c = mid(P(o), P(i));
        apply(ed, { type: "scale", cx: c.x, cy: c.y, rx: eyeW * 0.95, ry: eyeW * 0.75, kx: 0.12 * young + 0.1 * child, ky: 0.14 * young + 0.1 * child });
      }
      const nc = mid(P(1), P(6));
      apply(ed, { type: "scale", cx: nc.x, cy: nc.y, rx: dist(P(129), P(358)) * 1.1, ry: dist(P(168), P(2)) * 0.75, kx: -0.12 * young - 0.06 * child, ky: -0.16 * young - 0.06 * child });
      const mc = mid(P(13), P(14));
      apply(ed, { type: "scale", cx: mc.x, cy: mc.y, rx: mw * 0.75, ry: mw * 0.4, kx: -0.1 * young - 0.08 * child, ky: 0 });
      const Lx = Math.min(P(234).x, P(454).x), Rx = Math.max(P(234).x, P(454).x);
      apply(ed, { type: "box", bx0: Lx, bx1: Rx, mx: fw * 0.3, by0: P(2).y, by1: P(152).y, mt: fw * 0.3, mb: fw * 0.4, vx: 0, vy: -fw * (0.035 * young + 0.05 * child) });
      const jc = mid(P(172), P(397));
      apply(ed, { type: "scale", cx: jc.x, cy: jc.y, rx: fw * 0.75, ry: fw * 0.5, kx: 0.05 * young + 0.05 * child, ky: 0 });
    }
    ed.render();
    const cv = document.createElement("canvas");
    cv.width = ed.cw; cv.height = ed.ch;
    cv.getContext("2d").drawImage(ed.outCanvas, ed.x0, ed.y0, ed.cw, ed.ch, 0, 0, ed.cw, ed.ch);
    return { age, canvas: cv, crop: { x0: ed.x0, y0: ed.y0, cw: ed.cw, ch: ed.ch } };
  }

  async function build(base) {
    const now = Math.max(3, Math.min(95, Math.round(base.age)));
    const report = async (p) => { if (base.onProgress) base.onProgress(p); await nextFrame(); };
    const crop = cropOf(base.lm, base.hairY, base.W, base.H);
    const A = await analyze(base, crop, report);
    const ages = [5, 15, 25, 35, 45, 55, 65, 75, 85, 95].filter((a) => Math.abs(a - now) >= 4);
    ages.push(now);
    ages.sort((a, b) => a - b);
    const frames = [];
    for (let i = 0; i < ages.length; i++) {
      frames.push(buildFrame(A, base, ages[i], now));
      await report(0.72 + 0.28 * ((i + 1) / ages.length));
    }
    return { now, frames, crop: frames[0].crop, segmented: !!base.seg };
  }

  /** 畫出某個年紀的臉：在相鄰兩張之間淡入淡出 */
  function draw(c, set, age, dx, dy, dw, dh) {
    const fr = set.frames;
    let a = fr[0], b = fr[fr.length - 1];
    for (let i = 0; i < fr.length - 1; i++) {
      if (age >= fr[i].age && age <= fr[i + 1].age) { a = fr[i]; b = fr[i + 1]; break; }
    }
    if (age <= fr[0].age) b = a = fr[0];
    if (age >= fr[fr.length - 1].age) a = b = fr[fr.length - 1];
    const t = a === b ? 0 : (age - a.age) / (b.age - a.age);
    c.drawImage(a.canvas, dx, dy, dw, dh);
    if (t > 0) {
      c.save();
      c.globalAlpha = t;
      c.drawImage(b.canvas, dx, dy, dw, dh);
      c.restore();
    }
  }

  /** 與變形編輯器相同的取景範圍 */
  function cropOf(lm, hairY, W, H) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const i of OVAL) { const x = lm[i].x * W, y = lm[i].y * H; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const fw = maxX - minX, fh = maxY - Math.min(minY, hairY);
    const x0 = Math.max(0, Math.floor(minX - fw * 0.5)), x1 = Math.min(W, Math.ceil(maxX + fw * 0.5));
    const y0 = Math.max(0, Math.floor(Math.min(hairY, minY) - fh * 0.45)), y1 = Math.min(H, Math.ceil(maxY + fh * 0.3));
    return { x0, y0, cw: x1 - x0, ch: y1 - y0 };
  }

  root.Aging = { build, draw, cropOf };
})(window);
