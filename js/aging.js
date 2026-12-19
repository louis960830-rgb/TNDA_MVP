/*
 * aging.js：流年的「看見自己不同年紀的樣子」
 * 依使用者輸入的年齡，替幾個關鍵年紀（5、15、25…95 歲，加上現在的年紀）各算一張臉：
 *   變老：下顎與臉頰下垂、眼皮下垂、嘴唇變薄、頭髮與眉毛變白、膚色變黃變暗、
 *        抬頭紋、魚尾紋、眼袋、法令紋、木偶紋、眉間紋與老人斑
 *   變年輕：皮膚變平滑紅潤、眼睛變大、鼻子變小、下半臉變短、臉頰變圓
 * 拖動流年時間軸時，在兩張相鄰的臉之間淡入淡出。全部在瀏覽器裡算，不用外部模型。
 *
 * Aging.build({ snapshot, lm, hairY, W, H, age, onProgress }) → Promise<{ crop, frames:[{age, canvas}] }>
 * Aging.draw(ctx, set, age, dx, dy, dw, dh)
 */
(function (root) {
  const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
  const EYE_A = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
  const EYE_B = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249];
  const BROW_A = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
  const BROW_B = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
  const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];

  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  /** 一個大變形切成小步套上去，避免畫面折疊 */
  function apply(ed, op, n = 4) {
    const f = 1 / n;
    for (let i = 0; i < n; i++) {
      ed.apply(op.type === "scale" ? { ...op, kx: op.kx * f, ky: op.ky * f } : { ...op, vx: op.vx * f, vy: op.vy * f });
    }
  }

  // 固定亂數：同一張臉每次算出來一樣
  function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

  function polyPath(c, pts) {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.closePath();
  }

  /** 一條皺紋：深色的凹痕＋下方一點點亮邊，看起來像皮膚的摺痕 */
  function crease(c, pts, w, a) {
    if (a <= 0.01 || pts.length < 2) return;
    const path = () => {
      c.beginPath();
      c.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const m = mid(pts[i], pts[i + 1]);
        c.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
      }
      c.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    };
    c.save();
    c.lineCap = "round";
    c.lineJoin = "round";
    try { c.filter = `blur(${Math.max(0.6, w * 0.45)}px)`; } catch (e) { /* 舊瀏覽器沒有 filter */ }
    c.translate(0, w * 0.7);
    c.strokeStyle = `rgba(255,236,220,${a * 0.35})`;
    c.lineWidth = w * 0.9;
    path(); c.stroke();
    c.translate(0, -w * 0.7);
    c.strokeStyle = `rgba(70,38,26,${a})`;
    c.lineWidth = w;
    path(); c.stroke();
    c.restore();
  }

  function buildFrame(base, age, now) {
    const { snapshot, lm, hairY, W, H } = base;
    const ed = root.Morph.createEditor({ snapshot, lm, hairY, W, H });
    const P = (i) => ed.P(i);
    const fw = ed.fw;
    const eyeW = (dist(P(33), P(133)) + dist(P(362), P(263))) / 2;
    const mw = dist(P(61), P(291));
    const older = age > now ? smooth((age - Math.max(now, 22)) / (92 - Math.max(now, 22))) : 0;
    const young = age < now ? smooth((now - age) / Math.max(1, now - 3)) : 0;
    const child = smooth((13 - age) / 9);

    // ---------- 變形 ----------
    if (older > 0) {
      const g = older;
      for (const i of [172, 397]) apply(ed, { type: "push", cx: P(i).x, cy: P(i).y, rx: fw * 0.24, ry: fw * 0.2, vx: 0, vy: fw * 0.04 * g });
      for (const i of [50, 280]) apply(ed, { type: "push", cx: P(i).x, cy: P(i).y, rx: fw * 0.17, ry: fw * 0.15, vx: 0, vy: fw * 0.022 * g });
      for (const i of [159, 386]) apply(ed, { type: "push", cx: P(i).x, cy: P(i).y - eyeW * 0.15, rx: eyeW * 0.55, ry: eyeW * 0.32, vx: 0, vy: eyeW * 0.09 * g });
      apply(ed, { type: "push", cx: P(2).x, cy: P(2).y, rx: fw * 0.1, ry: fw * 0.08, vx: 0, vy: fw * 0.012 * g });
      const mc = mid(P(13), P(14));
      apply(ed, { type: "scale", cx: mc.x, cy: mc.y, rx: mw * 0.7, ry: mw * 0.3, kx: 0, ky: -0.3 * g });
    }
    if (young > 0) {
      const y = young;
      for (const [o, i] of [[33, 133], [263, 362]]) {
        const c = mid(P(o), P(i));
        apply(ed, { type: "scale", cx: c.x, cy: c.y, rx: eyeW * 0.95, ry: eyeW * 0.75, kx: 0.14 * y + 0.06 * child, ky: 0.16 * y + 0.06 * child });
      }
      const nc = mid(P(1), P(6));
      apply(ed, { type: "scale", cx: nc.x, cy: nc.y, rx: dist(P(129), P(358)) * 1.1, ry: dist(P(168), P(2)) * 0.75, kx: -0.12 * y, ky: -0.14 * y });
      const L = Math.min(P(234).x, P(454).x), R = Math.max(P(234).x, P(454).x);
      apply(ed, { type: "box", bx0: L, bx1: R, mx: fw * 0.3, by0: P(2).y + 2, by1: P(152).y, mt: fw * 0.08, mb: fw * 0.4, vx: 0, vy: -fw * (0.035 * y + 0.04 * child) });
      const jc = mid(P(172), P(397));
      apply(ed, { type: "scale", cx: jc.x, cy: jc.y, rx: fw * 0.75, ry: fw * 0.5, kx: 0.05 * y + 0.04 * child, ky: 0 });
    }
    ed.render();

    // ---------- 輸出一張只含臉附近的圖 ----------
    const cv = document.createElement("canvas");
    cv.width = ed.cw; cv.height = ed.ch;
    const c = cv.getContext("2d");
    c.drawImage(ed.outCanvas, ed.x0, ed.y0, ed.cw, ed.ch, 0, 0, ed.cw, ed.ch);
    const Q = (i) => ({ x: ed.P(i).x - ed.x0, y: ed.P(i).y - ed.y0 });
    const oval = OVAL.map(Q);
    const hy = ed.hair.y - ed.y0;
    const fl = Math.min(...oval.map((p) => p.x)), fr = Math.max(...oval.map((p) => p.x));
    const fh = Q(152).y - hy;

    // ---------- 頭髮、眉毛變白，膚色變黃變暗（逐點處理） ----------
    if (older > 0.05) {
      const g = older;
      const img = c.getImageData(0, 0, cv.width, cv.height), d = img.data;
      const faceMask = document.createElement("canvas");
      faceMask.width = cv.width; faceMask.height = cv.height;
      const fm = faceMask.getContext("2d");
      fm.fillStyle = "#fff";
      polyPath(fm, oval); fm.fill();
      const ovd = fm.getImageData(0, 0, cv.width, cv.height).data;   // 整個臉（含眼睛嘴巴），頭髮只在這外面
      fm.globalCompositeOperation = "destination-out";
      for (const ids of [EYE_A, EYE_B, LIPS]) { polyPath(fm, ids.map(Q)); fm.fill(); }
      const fmd = fm.getImageData(0, 0, cv.width, cv.height).data;
      const browMask = document.createElement("canvas");
      browMask.width = cv.width; browMask.height = cv.height;
      const bm = browMask.getContext("2d");
      bm.fillStyle = "#fff";
      for (const ids of [BROW_A, BROW_B]) { polyPath(bm, ids.map(Q)); bm.fill(); }
      const bmd = bm.getImageData(0, 0, cv.width, cv.height).data;
      const eyeY = Q(1).y;
      const hairW = g * 0.92, browW = smooth((g - 0.45) / 0.55) * 0.75;
      // 取髮際線上方一小塊的中位色當「頭髮的顏色」，只把顏色接近它的點變白（背景不會被染白）
      const med = (arr) => { arr.sort((a, b) => a - b); return arr[arr.length >> 1] || 0; };
      const sr = [], sg = [], sb = [];
      const cx0 = Math.round(fl + (fr - fl) * 0.3), cx1 = Math.round(fl + (fr - fl) * 0.7);
      const sy0 = Math.max(0, Math.round(hy - fh * 0.16)), sy1 = Math.max(1, Math.round(hy - fh * 0.03));
      for (let y = sy0; y < sy1; y += 2) for (let x = cx0; x < cx1; x += 2) {
        const k = (y * cv.width + x) * 4; sr.push(d[k]); sg.push(d[k + 1]); sb.push(d[k + 2]);
      }
      const hr = med(sr), hg = med(sg), hb = med(sb);
      const cheek = Q(50), ck = (Math.round(cheek.y) * cv.width + Math.round(cheek.x)) * 4;
      const skinDist = Math.hypot(hr - d[ck], hg - d[ck + 1], hb - d[ck + 2]);
      const hasHair = sr.length > 4 && skinDist > 45;   // 光頭或取不到樣本就不染
      const hairLum = 0.3 * hr + 0.59 * hg + 0.11 * hb;
      const chinY = Q(152).y;
      for (let y = 0; y < cv.height; y++) {
        for (let x = 0; x < cv.width; x++) {
          const k = (y * cv.width + x) * 4;
          const r = d[k], gg = d[k + 1], b = d[k + 2];
          const lum = 0.3 * r + 0.59 * gg + 0.11 * b;
          if (fmd[k + 3] > 128) {
            // 皮膚：稍微去飽和、偏黃、變暗
            const s = 0.3 * g;
            let nr = r + (lum - r) * s, ng = gg + (lum - gg) * s, nb = b + (lum - b) * s;
            nr *= 1 - 0.06 * g; ng *= 1 - 0.07 * g; nb *= 1 - 0.13 * g;
            d[k] = nr; d[k + 1] = ng; d[k + 2] = nb;
            continue;
          }
          if (bmd[k + 3] > 128 && lum < 120 && browW > 0) {
            const t = browW * (1 - lum / 140);
            d[k] = r + (190 - r) * t; d[k + 1] = gg + (188 - gg) * t; d[k + 2] = b + (182 - b) * t;
            continue;
          }
          // 頭髮：臉外、下巴以上，顏色接近頭髮樣本的點
          const yCut = chinY + fh * 0.5;
          if (!hasHair || ovd[k + 3] > 0 || y > yCut || x < fl - fh * 0.6 || x > fr + fh * 0.6) continue;
          const dist = Math.hypot(r - hr, gg - hg, b - hb);
          const sim = Math.max(0, Math.min(1, 1 - (dist - 22) / 40));
          if (sim <= 0 || lum > hairLum + 60) continue;
          // 越外圍越淡，避免出現硬邊
          const fadeY = chinY + fh * 0.2;
          const edge = y < fadeY ? 1 : Math.max(0, 1 - (y - fadeY) / Math.max(1, yCut - fadeY));
          const t = hairW * sim * edge;
          const tone = 205 + 25 * Math.min(1, lum / 140);
          d[k] = r + (tone - r) * t; d[k + 1] = gg + (tone - 3 - gg) * t; d[k + 2] = b + (tone - 8 - b) * t;
        }
      }
      c.putImageData(img, 0, 0);
    }

    // ---------- 皺紋與老人斑 ----------
    if (older > 0.08) {
      const g = older;
      const w = Math.max(1.2, fw * 0.0065);
      const fa = (t0) => smooth((g - t0) / (1 - t0)) * 0.6;
      c.save();
      polyPath(c, oval); c.clip();
      // 抬頭紋
      const b1 = Q(105), b2 = Q(334), top = hy + fh * 0.02;
      const browTop = Math.min(b1.y, b2.y);
      for (let i = 0; i < 4; i++) {
        const y = browTop - (browTop - top) * (0.22 + i * 0.17);
        const x0 = b1.x - eyeW * 0.2, x1 = b2.x + eyeW * 0.2;
        const pts = [];
        for (let j = 0; j <= 6; j++) pts.push({ x: x0 + (x1 - x0) * (j / 6), y: y + Math.sin(j * 1.3 + i) * w * 1.6 - Math.sin((j / 6) * Math.PI) * w * 2 });
        crease(c, pts, w, fa(0.12) * (1 - i * 0.12));
      }
      // 眉間紋
      const g1 = Q(55), g2 = Q(285), gm = mid(g1, g2);
      for (const dx of [-0.12, 0.12]) {
        const x = gm.x + (g2.x - g1.x) * dx;
        crease(c, [{ x, y: gm.y - eyeW * 0.35 }, { x: x + dx * 4, y: gm.y }, { x, y: gm.y + eyeW * 0.15 }], w * 0.9, fa(0.45));
      }
      // 魚尾紋
      for (const [o, s] of [[33, -1], [263, 1]]) {
        const p = Q(o);
        for (const a of [-0.45, -0.1, 0.25]) {
          const L = eyeW * 0.42;
          crease(c, [{ x: p.x + s * eyeW * 0.08, y: p.y }, { x: p.x + s * L * 0.6, y: p.y + a * L * 0.5 }, { x: p.x + s * L, y: p.y + a * L }], w * 0.8, fa(0.25));
        }
      }
      // 眼袋
      for (const [o, i, low] of [[33, 133, 145], [263, 362, 374]]) {
        const a = Q(o), b = Q(i), l = Q(low);
        const yy = l.y + eyeW * 0.22;
        crease(c, [{ x: a.x + (b.x - a.x) * 0.1, y: yy - eyeW * 0.04 }, { x: (a.x + b.x) / 2, y: yy + eyeW * 0.08 }, { x: b.x - (b.x - a.x) * 0.05, y: yy - eyeW * 0.02 }], w, fa(0.2));
      }
      // 法令紋
      for (const [al, mc, s] of [[129, 61, -1], [358, 291, 1]]) {
        const a = Q(al), m = Q(mc);
        crease(c, [{ x: a.x + s * w * 2, y: a.y }, { x: a.x + s * mw * 0.18, y: (a.y + m.y) / 2 }, { x: m.x + s * mw * 0.12, y: m.y + mw * 0.12 }], w * 1.3, fa(0.08));
      }
      // 木偶紋
      for (const [mc, s] of [[61, -1], [291, 1]]) {
        const m = Q(mc);
        crease(c, [{ x: m.x + s * w, y: m.y + w * 2 }, { x: m.x + s * mw * 0.05, y: m.y + mw * 0.3 }, { x: m.x + s * mw * 0.02, y: m.y + mw * 0.55 }], w, fa(0.4));
      }
      // 老人斑
      const spots = smooth((g - 0.55) / 0.45);
      if (spots > 0) {
        const rand = rng(97);
        const cxs = [Q(50), Q(280), Q(10), Q(67), Q(297)];
        for (let i = 0; i < 9; i++) {
          const p = cxs[i % cxs.length];
          const x = p.x + (rand() - 0.5) * fw * 0.18, y = p.y + (rand() - 0.5) * fw * 0.12;
          const r = fw * (0.008 + rand() * 0.012);
          const gr = c.createRadialGradient(x, y, 0, x, y, r);
          gr.addColorStop(0, `rgba(110,70,40,${0.3 * spots})`);
          gr.addColorStop(1, "rgba(110,70,40,0)");
          c.fillStyle = gr;
          c.fillRect(x - r, y - r, r * 2, r * 2);
        }
      }
      c.restore();
    }

    // ---------- 年輕：皮膚變平滑、紅潤 ----------
    if (young > 0.05) {
      const y = young;
      const soft = document.createElement("canvas");
      soft.width = cv.width; soft.height = cv.height;
      const sc = soft.getContext("2d");
      try { sc.filter = `blur(${Math.max(1.5, fw * 0.008)}px) brightness(${1 + 0.06 * y}) saturate(${1 + 0.1 * y})`; } catch (e) { /* 沒有 filter 就只做紅潤 */ }
      sc.drawImage(cv, 0, 0);
      sc.filter = "none";
      // 只留在臉上（避開眼、眉、嘴，保持清楚）
      sc.globalCompositeOperation = "destination-in";
      sc.fillStyle = "#fff";
      polyPath(sc, oval); sc.fill();
      sc.globalCompositeOperation = "destination-out";
      for (const ids of [EYE_A, EYE_B, BROW_A, BROW_B, LIPS]) { polyPath(sc, ids.map(Q)); sc.fill(); }
      c.save();
      c.globalAlpha = 0.7 * y;
      c.drawImage(soft, 0, 0);
      c.restore();
      // 臉頰紅潤
      c.save();
      polyPath(c, oval); c.clip();
      for (const i of [50, 280]) {
        const p = Q(i), r = fw * 0.13;
        const gr = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        gr.addColorStop(0, `rgba(235,120,110,${0.16 * y + 0.08 * child})`);
        gr.addColorStop(1, "rgba(235,120,110,0)");
        c.fillStyle = gr;
        c.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      }
      c.restore();
    }

    return { age, canvas: cv, crop: { x0: ed.x0, y0: ed.y0, cw: ed.cw, ch: ed.ch } };
  }

  async function build(base) {
    const now = Math.max(3, Math.min(95, Math.round(base.age)));
    const ages = [5, 15, 25, 35, 45, 55, 65, 75, 85, 95].filter((a) => Math.abs(a - now) >= 4);
    ages.push(now);
    ages.sort((a, b) => a - b);
    const frames = [];
    for (let i = 0; i < ages.length; i++) {
      frames.push(buildFrame(base, ages[i], now));
      if (base.onProgress) base.onProgress((i + 1) / ages.length);
      await nextFrame();
    }
    return { now, frames, crop: frames[0].crop };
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

  /** 與變形編輯器相同的取景範圍（還沒算好各年紀的臉時，先用原圖的這一塊） */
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
