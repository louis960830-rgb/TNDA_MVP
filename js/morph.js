/*
 * morph.js：趣味時間「變成理想的自己」
 *
 * 流程：問「你想成為什麼樣的人」→ 歸到相書上最接近的願望 → 依相書標準一步一步改五官
 *       （可以按「幫我改」自動改，也可以用推、放大、縮小三種筆刷自己改）→ 兩張臉並排對照，並重新判讀。
 *
 * 變形引擎：用一張「反向對應網格」記錄畫面上每一點要從原圖的哪裡取色（像修圖軟體的液化）。
 *   每做一次變形（推、放大、縮小），就把舊網格依這次變形的反函數重新取樣，可以一直疊加；
 *   五官的基準點則用正向變形同步移動，所以改完可以重新量測、重新判讀。
 */
(function (root) {
  const M = () => root.Measure, R = () => root.Rules, SRC = () => root.Sources;

  // ---------- 臉部索引（畫部位外框用） ----------
  const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
  const EYE_A = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
  const EYE_B = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249];
  const BROW_A = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
  const BROW_B = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
  const NOSE = [168, 417, 465, 343, 437, 420, 279, 294, 327, 326, 2, 97, 98, 64, 49, 198, 217, 114, 245, 193];
  const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
  const CHIN = [172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 287, 273, 335, 406, 313, 18, 83, 182, 106, 43, 57];

  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const norm = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };

  // =====================================================================
  //  變形引擎
  // =====================================================================
  // 三種變形：push（推，圓形範圍）、scale（放大縮小）、box（整塊平移，邊緣柔和過渡，用來整段移動下半臉）
  function soft(t) { if (t >= 1) return 0; const u = 1 - t * t; return u * u; }
  function fall(op, x, y) {
    if (op.type === "box") {
      const tx = x < op.bx0 ? (op.bx0 - x) / op.mx : x > op.bx1 ? (x - op.bx1) / op.mx : 0;
      if (tx >= 1) return 0;
      const ty = y < op.by0 ? (op.by0 - y) / op.mt : y > op.by1 ? (y - op.by1) / op.mb : 0;
      if (ty >= 1) return 0;
      return soft(tx) * soft(ty);
    }
    const dx = (x - op.cx) / op.rx, dy = (y - op.cy) / op.ry;
    const d2 = dx * dx + dy * dy;
    if (d2 >= 1) return 0;
    const t = 1 - d2;
    return t * t;
  }
  function opBox(op) {
    if (op.type === "box") return { x0: op.bx0 - op.mx, x1: op.bx1 + op.mx, y0: op.by0 - op.mt, y1: op.by1 + op.mb };
    return { x0: op.cx - op.rx, x1: op.cx + op.rx, y0: op.cy - op.ry, y1: op.cy + op.ry };
  }
  function forward(op, p) {
    const w = fall(op, p.x, p.y);
    if (!w) return p;
    if (op.type !== "scale") return { x: p.x + w * op.vx, y: p.y + w * op.vy };
    return { x: op.cx + (p.x - op.cx) * (1 + op.kx * w), y: op.cy + (p.y - op.cy) * (1 + op.ky * w) };
  }
  function inverse(op, qx, qy) {
    let x = qx, y = qy;
    for (let it = 0; it < 5; it++) {
      const w = fall(op, x, y);
      if (op.type !== "scale") { x = qx - w * op.vx; y = qy - w * op.vy; }
      else { x = op.cx + (qx - op.cx) / (1 + op.kx * w); y = op.cy + (qy - op.cy) / (1 + op.ky * w); }
    }
    return { x, y };
  }
  function scaleOp(op, f) {
    return op.type === "scale" ? { ...op, kx: op.kx * f, ky: op.ky * f } : { ...op, vx: op.vx * f, vy: op.vy * f };
  }
  /** 把一個大變形切成數個小步，避免畫面折疊 */
  function chunks(op, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(scaleOp(op, 1 / n));
    return out;
  }

  function createEditor({ snapshot, lm, hairY, W, H }) {
    const pts0 = lm.map((p) => ({ x: p.x * W, y: p.y * H }));
    const oval = OVAL.map((i) => pts0[i]);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of oval) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const fw = maxX - minX, fh = maxY - Math.min(minY, hairY);
    const x0 = Math.max(0, Math.floor(minX - fw * 0.5));
    const x1 = Math.min(W, Math.ceil(maxX + fw * 0.5));
    const y0 = Math.max(0, Math.floor(Math.min(hairY, minY) - fh * 0.45));
    const y1 = Math.min(H, Math.ceil(maxY + fh * 0.3));
    const cw = x1 - x0, ch = y1 - y0;

    // 原圖與輸出圖
    const base = document.createElement("canvas");
    base.width = W; base.height = H;
    base.getContext("2d").drawImage(snapshot, 0, 0, W, H);
    const src = base.getContext("2d").getImageData(x0, y0, cw, ch);
    const outCanvas = document.createElement("canvas");
    outCanvas.width = W; outCanvas.height = H;
    const octx = outCanvas.getContext("2d");
    octx.drawImage(base, 0, 0);
    const out = octx.createImageData(cw, ch);

    const G = 4;
    const nx = Math.floor((cw - 1) / G) + 2, ny = Math.floor((ch - 1) / G) + 2;
    let mx = new Float32Array(nx * ny), my = new Float32Array(nx * ny);
    function identity() {
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { mx[j * nx + i] = i * G; my[j * nx + i] = j * G; }
    }
    identity();

    const ed = {
      W, H, x0, y0, cw, ch, fw, fh, base, outCanvas,
      lm: pts0.map((p) => ({ ...p })),
      hair: { x: (minX + maxX) / 2, y: hairY },
      dirty: { x0: 0, y0: 0, x1: cw, y1: ch },
      history: [],
      P(i) { return ed.lm[i]; },
      /** 變形是否完整落在可編輯範圍內（超出就裁小半徑） */
      fitOp(op) {
        if (op.type === "box") {
          const o = { ...op };
          o.bx0 = Math.max(o.bx0, x0 + 3); o.bx1 = Math.min(o.bx1, x0 + cw - 3);
          o.by0 = Math.max(o.by0, y0 + 3); o.by1 = Math.min(o.by1, y0 + ch - 3);
          o.mx = Math.max(1, Math.min(o.mx, o.bx0 - x0 - 2, x0 + cw - 2 - o.bx1));
          o.mt = Math.max(1, Math.min(o.mt, o.by0 - y0 - 2));
          o.mb = Math.max(1, Math.min(o.mb, y0 + ch - 2 - o.by1));
          return o.bx1 > o.bx0 && o.by1 >= o.by0 ? o : null;
        }
        const mxr = Math.min(op.cx - x0, x0 + cw - op.cx) - 2, myr = Math.min(op.cy - y0, y0 + ch - op.cy) - 2;
        if (mxr <= 4 || myr <= 4) return null;
        return { ...op, rx: Math.min(op.rx, mxr), ry: Math.min(op.ry, myr) };
      },
      apply(op0) {
        const op = ed.fitOp(op0);
        if (!op) return;
        for (let k = 0; k < ed.lm.length; k++) ed.lm[k] = forward(op, ed.lm[k]);
        ed.hair = forward(op, ed.hair);
        const ox = mx.slice(), oy = my.slice();
        const bb = opBox(op);
        const i0 = Math.max(0, Math.floor((bb.x0 - x0) / G)), i1 = Math.min(nx - 1, Math.ceil((bb.x1 - x0) / G));
        const j0 = Math.max(0, Math.floor((bb.y0 - y0) / G)), j1 = Math.min(ny - 1, Math.ceil((bb.y1 - y0) / G));
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const qx = x0 + i * G, qy = y0 + j * G;
            if (!fall(op, qx, qy)) continue;
            const g = inverse(op, qx, qy);
            let fx = (g.x - x0) / G, fy = (g.y - y0) / G;
            fx = Math.max(0, Math.min(nx - 1.001, fx)); fy = Math.max(0, Math.min(ny - 1.001, fy));
            const ii = fx | 0, jj = fy | 0, tx = fx - ii, ty = fy - jj;
            const k = jj * nx + ii;
            const a = ox[k], b = ox[k + 1], c = ox[k + nx], d = ox[k + nx + 1];
            const e = oy[k], f = oy[k + 1], gg = oy[k + nx], h = oy[k + nx + 1];
            const top = a + (b - a) * tx, bot = c + (d - c) * tx;
            const top2 = e + (f - e) * tx, bot2 = gg + (h - gg) * tx;
            mx[j * nx + i] = top + (bot - top) * ty;
            my[j * nx + i] = top2 + (bot2 - top2) * ty;
          }
        }
        const dr = { x0: i0 * G - G, y0: j0 * G - G, x1: i1 * G + G, y1: j1 * G + G };
        ed.dirty = ed.dirty ? { x0: Math.min(ed.dirty.x0, dr.x0), y0: Math.min(ed.dirty.y0, dr.y0), x1: Math.max(ed.dirty.x1, dr.x1), y1: Math.max(ed.dirty.y1, dr.y1) } : dr;
      },
      /** 把變形結果畫到輸出圖（只重算變動的範圍） */
      render() {
        if (!ed.dirty) return false;
        const r = ed.dirty;
        ed.dirty = null;
        const rx0 = Math.max(0, r.x0 | 0), ry0 = Math.max(0, r.y0 | 0);
        const rx1 = Math.min(cw, Math.ceil(r.x1)), ry1 = Math.min(ch, Math.ceil(r.y1));
        if (rx1 <= rx0 || ry1 <= ry0) return false;
        const sd = src.data, od = out.data;
        const cwm = cw - 1.001, chm = ch - 1.001, row = cw * 4;
        for (let y = ry0; y < ry1; y++) {
          const fy = y / G, j = fy | 0, ty = fy - j;
          for (let x = rx0; x < rx1; x++) {
            const fx = x / G, i = fx | 0, tx = fx - i;
            const k = j * nx + i;
            const a = mx[k], b = mx[k + 1], c = mx[k + nx], d = mx[k + nx + 1];
            const top = a + (b - a) * tx;
            let sx = top + (c + (d - c) * tx - top) * ty;
            const e = my[k], f = my[k + 1], g = my[k + nx], h = my[k + nx + 1];
            const top2 = e + (f - e) * tx;
            let sy = top2 + (g + (h - g) * tx - top2) * ty;
            if (sx < 0) sx = 0; else if (sx > cwm) sx = cwm;
            if (sy < 0) sy = 0; else if (sy > chm) sy = chm;
            const ix = sx | 0, iy = sy | 0, ux = sx - ix, uy = sy - iy;
            const p = iy * row + ix * 4, p2 = p + row;
            const w00 = (1 - ux) * (1 - uy), w10 = ux * (1 - uy), w01 = (1 - ux) * uy, w11 = ux * uy;
            const o = y * row + x * 4;
            od[o] = sd[p] * w00 + sd[p + 4] * w10 + sd[p2] * w01 + sd[p2 + 4] * w11;
            od[o + 1] = sd[p + 1] * w00 + sd[p + 5] * w10 + sd[p2 + 1] * w01 + sd[p2 + 5] * w11;
            od[o + 2] = sd[p + 2] * w00 + sd[p + 6] * w10 + sd[p2 + 2] * w01 + sd[p2 + 6] * w11;
            od[o + 3] = 255;
          }
        }
        octx.putImageData(out, x0, y0, rx0, ry0, rx1 - rx0, ry1 - ry0);
        return true;
      },
      save() {
        ed.history.push({ mx: mx.slice(), my: my.slice(), lm: ed.lm.map((p) => ({ ...p })), hair: { ...ed.hair } });
        if (ed.history.length > 40) ed.history.shift();
      },
      undo() {
        const s = ed.history.pop();
        if (!s) return false;
        mx = s.mx; my = s.my; ed.lm = s.lm; ed.hair = s.hair;
        ed.dirty = { x0: 0, y0: 0, x1: cw, y1: ch };
        return true;
      },
      reset() {
        ed.save();
        identity();
        ed.lm = pts0.map((p) => ({ ...p }));
        ed.hair = { x: (minX + maxX) / 2, y: hairY };
        ed.dirty = { x0: 0, y0: 0, x1: cw, y1: ch };
      },
      changed() { return ed.lm.some((p, i) => Math.abs(p.x - pts0[i].x) + Math.abs(p.y - pts0[i].y) > 0.3); },
      lmNorm(list = ed.lm) { return list.map((p) => ({ x: p.x / W, y: p.y / H, z: 0 })); },
      metrics(list = ed.lm, hair = ed.hair) { return M().measureAll(ed.lmNorm(list), W, H, hair.y); },
      /** 還沒改之前的量測值（判斷「改太多、不像真人」用） */
      origMetrics() { return ed._m0 || (ed._m0 = ed.metrics(pts0, { x: (minX + maxX) / 2, y: hairY })); },
      /** 只算基準點、不動畫面，用來估計變形後的量測值 */
      simulate(ops) {
        let list = ed.lm.map((p) => ({ ...p })), hair = { ...ed.hair };
        for (const op0 of ops) {
          const op = ed.fitOp(op0);
          if (!op) continue;
          for (let k = 0; k < list.length; k++) list[k] = forward(op, list[k]);
          hair = forward(op, hair);
        }
        return ed.metrics(list, hair);
      },
    };
    ed.render();
    return ed;
  }

  /** 把「從 yTop 到下巴」整段往下移 d，上緣柔和過渡（上面那段會被拉長），下緣過渡到脖子 */
  function lowerShift(ed, yTop, fadeUp, d) {
    const P = ed.P;
    const L = Math.min(P(234).x, P(454).x), Rr = Math.max(P(234).x, P(454).x), fw = Rr - L;
    const chin = P(152).y;
    return { type: "box", bx0: L + fw * 0.05, bx1: Rr - fw * 0.05, mx: fw * 0.35, by0: yTop, by1: chin, mt: fadeUp, mb: fw * 0.45, vx: 0, vy: d };
  }
  /** 加厚嘴唇但不動上唇上緣（人中長度不變）：上唇靠移動嘴縫、下唇靠移動下唇下緣 */
  function thickenLips(ed, up, low) {
    const P = ed.P;
    const upT = Math.max(2, dist(P(0), P(13))), lowT = Math.max(2, dist(P(14), P(17)));
    const out = [];
    if (up > 0) out.push(...chunks(lowerShift(ed, P(13).y - 1, upT * 0.85, up), 4));
    if (low > 0) out.push(...chunks(lowerShift(ed, P(17).y - 1, lowT * 0.85, low), 4));
    return out;
  }

  // =====================================================================
  //  相書標準：每一步改哪裡、改到多少、依據哪段原文
  // =====================================================================
  const T = () => R().THRESH;
  const STEPS = {
    upper_court: {
      part: "額頭（上庭）", act: "把額頭往上拉高",
      why: "《神相全編・三停論》說「上停長而豐隆，方而廣闊者，主貴也」；三才論說「額為天，欲闊而圓，名曰有天者貴」。",
      src: ["santingLun", "sancai"],
      label: "上庭 ÷ 中下庭較長者", fmt: (v) => v.toFixed(2),
      metric: (m) => m.santing.upper / Math.max(m.santing.middle, m.santing.lower),
      // 相書要的是「上停長」：上庭是三庭中最長的就算數，不必大到誇張
      target: () => 1.05, dir: 1,
      region: (ed) => { const P = ed.P; return [ed.hair.y, P(9).y]; },
      ops(ed, a) {
        // 髮際線整條往上平移（不是只拉中間），額頭被拉高，頭髮往上壓
        // 不只把額頭拉高：同時把最長的那一庭稍微收短，額頭不必大到不像真人，也能成為三庭最長
        const P = ed.P, fh = P(9).y - ed.hair.y, L = Math.min(P(54).x, P(284).x), Rr = Math.max(P(54).x, P(284).x), fw = Rr - L;
        const m = ed.metrics().santing;
        const out = chunks({ type: "box", bx0: L - fw * 0.1, bx1: Rr + fw * 0.1, mx: fw * 0.35,
          by0: ed.hair.y - fh * 0.05, by1: ed.hair.y + fh * 0.08, mt: fh * 1.1, mb: fh * 0.72, vx: 0, vy: -fh * 0.45 * a }, 8);
        if (m.lower >= m.middle) {
          const my = mid(P(61), P(291)).y;
          out.push(...chunks(lowerShift(ed, my, Math.max(4, my - P(2).y) * 0.8, -m.lower * 0.12 * a), 6));
        } else {
          const nl = dist(P(168), P(2));
          out.push(...chunks(lowerShift(ed, P(2).y - 1, nl * 0.75, -m.middle * 0.1 * a), 6));
        }
        return out;
      },
    },
    yintang_wide: {
      part: "印堂", act: "把兩眉之間拉開",
      why: "《鬼谷子神奇相法全書》說「印堂廣雙分入鬢，卿相位何疑」，又說「若得眉宇寬，則為官平生安穩」。",
      src: ["yintangGuang", "meiyuKuan"],
      label: "兩眉內端距離（眼寬）", fmt: (v) => v.toFixed(2),
      metric: (m) => m.yintang.ratio, target: () => T().yintangWide + 0.06, dir: 1,
      poly: "yintang",
      ops(ed, a) {
        const P = ed.P, eyeW = (dist(P(33), P(133)) + dist(P(362), P(263))) / 2;
        const u = norm({ x: P(55).x - P(285).x, y: P(55).y - P(285).y });
        const m = eyeW * 0.4 * a;
        return [
          ...chunks({ type: "push", cx: P(55).x, cy: P(55).y, rx: eyeW * 0.5, ry: eyeW * 0.3, vx: u.x * m, vy: u.y * m }, 4),
          ...chunks({ type: "push", cx: P(285).x, cy: P(285).y, rx: eyeW * 0.5, ry: eyeW * 0.3, vx: -u.x * m, vy: -u.y * m }, 4),
        ];
      },
    },
    eye_long: {
      part: "眼睛", act: "把眼睛拉成細長的鳳眼",
      why: "《神相全編・五官說》以「細長極寸」為監察官成；四瀆篇說「小長則貴」；《公篤相法》說長眼「為鳳目之形，主大貴」。",
      src: ["jianchaguan", "hedu", "gongdu"],
      label: "眼高 ÷ 眼長（越小越細長）", fmt: (v) => v.toFixed(2),
      metric: (m) => m.eyeShape.open, target: () => T().eyeLong - 0.02, dir: -1,
      poly: [EYE_A, EYE_B],
      ops(ed, a) {
        const P = ed.P, out = [];
        for (const [o, i] of [[33, 133], [263, 362]]) {
          const c = mid(P(o), P(i)), L = dist(P(o), P(i));
          out.push(...chunks({ type: "scale", cx: c.x, cy: c.y, rx: L * 0.8, ry: L * 0.55, kx: 0.3 * a, ky: -0.5 * a }, 5));
        }
        return out;
      },
    },
    brow_long: {
      part: "眉毛", act: "把眉尾往外延長，長過眼睛",
      why: "《神相全編・兄弟》說「眉長過目，三四兄弟無刑」；兄弟宮論說「長秀則兄弟和睦」。",
      src: ["xiongdi", "xiongdiLun"],
      label: "眉尾超出眼尾（眼寬）", fmt: (v) => v.toFixed(2),
      metric: (m) => m.brow.ext, target: () => T().browOver + 0.07, dir: 1,
      poly: [BROW_A, BROW_B],
      ops(ed, a) {
        const P = ed.P, eyeW = (dist(P(33), P(133)) + dist(P(362), P(263))) / 2, out = [];
        for (const [outer, top, inner] of [[46, 70, 55], [276, 300, 285]]) {
          const c = mid(P(outer), P(top));
          const u = norm({ x: c.x - P(inner).x, y: c.y - P(inner).y });
          const m = eyeW * 0.45 * a;
          out.push(...chunks({ type: "push", cx: c.x, cy: c.y, rx: eyeW * 0.5, ry: eyeW * 0.26, vx: u.x * m, vy: u.y * m * 0.4 }, 5));
        }
        return out;
      },
    },
    nose_long: {
      part: "鼻子", act: "把鼻子拉長、鼻頭往下",
      why: "《神相全編・財帛》說鼻「聳直豐隆，一生財旺」；《五法》說「問富在鼻……厚而豐隆者必富」；三才論說「鼻為人，欲旺而齊，名曰有人者壽」。",
      src: ["caibo", "wufa", "sancai"],
      label: "鼻長 ÷ 臉長", fmt: (v) => `${Math.round(v * 100)}%`,
      metric: (m) => m.nose.lenRatio, target: () => T().noseLong + 0.012, dir: 1,
      poly: [NOSE],
      ops(ed, a) {
        // 鼻頭以下整段往下移，鼻子被拉長；人中、嘴、下巴的形狀都不變
        const P = ed.P, nl = dist(P(168), P(2));
        return chunks(lowerShift(ed, P(2).y - 1, nl * 0.75, nl * 0.4 * a), 6);
      },
    },
    nose_wide: {
      part: "鼻翼", act: "把鼻翼加寬加厚",
      why: "鼻翼在相書稱金甲櫃，《神相全編・財帛宮論》說「金甲櫃豐，富貴不窮」。",
      src: ["caiboLun"],
      label: "鼻翼寬 ÷ 內眼角距", fmt: (v) => v.toFixed(2),
      metric: (m) => m.nose.widthRatio, target: () => T().alarWide + 0.06, dir: 1,
      poly: [NOSE],
      ops(ed, a) {
        const P = ed.P, aw = dist(P(129), P(358));
        const c = mid(P(129), P(358));
        const cc = { x: c.x * 0.7 + P(2).x * 0.3, y: c.y * 0.7 + P(2).y * 0.3 };
        return chunks({ type: "scale", cx: cc.x, cy: cc.y, rx: aw * 0.95, ry: aw * 0.55, kx: 1.0 * a, ky: 0.12 * a }, 6);
      },
    },
    mouth_wide: {
      part: "嘴巴", act: "把嘴巴拉寬",
      why: "《神相全編・水星》說口「須要唇紅闊四角……為官食祿」。",
      src: ["shuixing"],
      label: "嘴寬 ÷ 瞳距", fmt: (v) => v.toFixed(2),
      metric: (m) => m.mouth.widthRatio, target: () => T().mouthWide + 0.05, dir: 1,
      poly: [LIPS],
      ops(ed, a) {
        const P = ed.P, mw = dist(P(61), P(291)), c = mid(P(61), P(291));
        return [
          ...chunks({ type: "scale", cx: c.x, cy: c.y, rx: mw * 0.85, ry: mw * 0.42, kx: 0.9 * a, ky: 0.04 * a }, 6),
          // 嘴拉寬時唇也跟著加厚，不然唇會顯得變薄
          ...thickenLips(ed, mw * 0.045 * a, mw * 0.06 * a),
        ];
      },
    },
    mouth_up: {
      part: "嘴角", act: "把嘴角往上提，變成仰月口",
      why: "嘴角上揚是相書說的「仰月彎弓」，《神相全編・口為出納官》列為出納官成。",
      src: ["chuna"],
      label: "嘴角高低（正值為上揚）", fmt: (v) => (v * 100).toFixed(1),
      metric: (m) => m.mouth.cornerLift, target: () => T().cornerUp + 0.025, dir: 1,
      poly: [LIPS],
      ops(ed, a) {
        const P = ed.P, mw = dist(P(61), P(291));
        return [
          ...chunks({ type: "push", cx: P(61).x, cy: P(61).y, rx: mw * 0.3, ry: mw * 0.26, vx: -mw * 0.02 * a, vy: -mw * 0.14 * a }, 4),
          ...chunks({ type: "push", cx: P(291).x, cy: P(291).y, rx: mw * 0.3, ry: mw * 0.26, vx: mw * 0.02 * a, vy: -mw * 0.14 * a }, 4),
        ];
      },
    },
    lips_full: {
      part: "嘴唇", act: "讓上下唇一樣豐厚",
      why: "《神相全編・口為出納官》以「兩唇齊豐」為出納官成，「上唇薄下唇反」為出納官不成。",
      src: ["chuna"],
      label: "唇厚達標程度", fmt: (v) => `${Math.round(v * 100)}%`,
      metric: (m) => Math.min(m.lips.thick / (T().lipThin + 0.05), m.lips.upperLower / (T().lipUpperThin + 0.1)),
      target: () => 1, dir: 1,
      poly: [LIPS],
      ops(ed, a) {
        const P = ed.P, mw = dist(P(61), P(291));
        const m = ed.metrics(), needUp = m.lips.upperLower < T().lipUpperThin + 0.1;
        return thickenLips(ed, mw * (needUp ? 0.16 : 0.08) * a, mw * 0.08 * a);
      },
    },
    philtrum_long: {
      part: "人中", act: "把人中拉長",
      why: "《神相全編・口為出納官》以「人中深長」為出納官成；《玉管照神局》說「人中深濶最為佳……自然流轉福無涯」。",
      src: ["chuna", "renzhong"],
      label: "人中 ÷ 下庭", fmt: (v) => `${Math.round(v * 100)}%`,
      metric: (m) => m.philtrum.ratio, target: () => T().philtrumLong + 0.02, dir: 1,
      poly: "philtrum",
      ops(ed, a) {
        // 上唇以下整段往下移，人中被拉長，嘴和下巴形狀不變
        const P = ed.P, ph = Math.max(4, dist(P(2), P(0))), lower = dist(P(2), P(152));
        return chunks(lowerShift(ed, P(0).y - 1, ph * 0.85, lower * 0.25 * a), 6);
      },
    },
    chin_square: {
      part: "下巴（地閣）", act: "把下巴稍微加寬、變得圓潤飽滿",
      why: "《神相全編・五岳》說「地閣為北嶽，喜旺方圓隆滿」；三才論說「頦為地，欲方而闊，名曰有地者富」。",
      src: ["beiyue", "sancai"],
      label: "下巴寬 ÷ 下顎寬", fmt: (v) => v.toFixed(2),
      metric: (m) => m.chin.ratio, target: () => T().chinSquare + 0.01, dir: 1,
      poly: [CHIN],
      ops(ed, a) {
        // 下巴整體往左右稍微撐開：大範圍、平滑過渡，輪廓仍是圓弧，不會變成方角。
        // 最多只撐開約 15%，現實中的臉不會差到更多；不夠達標就停在自然的範圍。
        const P = ed.P, c = mid(P(176), P(400)), jw = dist(P(172), P(397));
        const span = Math.max(10, P(152).y - mid(P(61), P(291)).y);
        return chunks({ type: "scale", cx: P(152).x, cy: c.y, rx: jw * 0.72, ry: span * 0.95, kx: 0.32 * a, ky: 0 }, 6);
      },
    },

    // ---------- 相書所忌的長相（AI 讀到負面的願望時用，例如罵人的話） ----------
    upper_short: {
      part: "額頭（上庭）", act: "把額頭壓低變窄",
      why: "《神相全編・三停論》說「若上停尖狹缺陷者，主多刑厄之災，防克父母早賤之相也」；三相所主說「額尖初主災」。",
      src: ["santingLun", "sanxiang"],
      label: "上庭 ÷ 中下庭較短者", fmt: (v) => v.toFixed(2),
      metric: (m) => m.santing.upper / Math.min(m.santing.middle, m.santing.lower),
      target: () => 0.93, dir: -1,
      region: (ed) => { const P = ed.P; return [ed.hair.y, P(9).y]; },
      ops(ed, a) {
        const P = ed.P, fh = P(9).y - ed.hair.y, L = Math.min(P(54).x, P(284).x), Rr = Math.max(P(54).x, P(284).x), fw = Rr - L;
        return chunks({ type: "box", bx0: L - fw * 0.1, bx1: Rr + fw * 0.1, mx: fw * 0.35,
          by0: ed.hair.y - fh * 0.05, by1: ed.hair.y + fh * 0.08, mt: fh * 1.1, mb: fh * 0.72, vx: 0, vy: fh * 0.4 * a }, 8);
      },
    },
    yintang_narrow: {
      part: "印堂", act: "把兩眉往中間擠",
      why: "《神相全編・命宮論》說「眉交者，身命早傾」；印堂窄、兩眉相逼，是相書所忌。",
      src: ["minggongLun"],
      label: "兩眉內端距離（眼寬）", fmt: (v) => v.toFixed(2),
      metric: (m) => m.yintang.ratio, target: () => T().yintangNarrow - 0.04, dir: -1,
      poly: "yintang",
      ops(ed, a) { return STEPS.yintang_wide.ops(ed, -0.8 * a); },
    },
    eye_round: {
      part: "眼睛", act: "把眼睛撐圓",
      why: "《鬼谷子神奇相法全書・四瀆》說「目為河瀆……圓則多夭」；監察官以「細長」為成，眼圓不在其列。",
      src: ["hedu"],
      label: "眼高 ÷ 眼長（越大越圓）", fmt: (v) => v.toFixed(2),
      metric: (m) => m.eyeShape.open, target: () => T().eyeRound + 0.03, dir: 1,
      poly: [EYE_A, EYE_B],
      ops(ed, a) {
        const P = ed.P, out = [];
        for (const [o, i] of [[33, 133], [263, 362]]) {
          const c = mid(P(o), P(i)), L = dist(P(o), P(i));
          out.push(...chunks({ type: "scale", cx: c.x, cy: c.y, rx: L * 0.8, ry: L * 0.55, kx: -0.12 * a, ky: 0.55 * a }, 5));
        }
        return out;
      },
    },
    brow_short: {
      part: "眉毛", act: "把眉尾往內收短",
      why: "《神相全編・兄弟宮論》說「短促不足，則有分離孤獨」；引《萬金相》：「短不及目，兄弟不足。縱有一兩，非是同腹。」",
      src: ["xiongdiLun", "wanjin"],
      label: "眉尾超出眼尾（眼寬）", fmt: (v) => v.toFixed(2),
      metric: (m) => m.brow.ext, target: () => T().browShort - 0.03, dir: -1,
      poly: [BROW_A, BROW_B],
      ops(ed, a) { return STEPS.brow_long.ops(ed, -0.9 * a); },
    },
    nose_short: {
      part: "鼻子", act: "把鼻子縮短",
      why: "《神相全編・六極》說「鼻小為四極，農作無休息」。",
      src: ["liuji"],
      label: "鼻長 ÷ 臉長", fmt: (v) => `${Math.round(v * 100)}%`,
      metric: (m) => m.nose.lenRatio, target: () => T().noseShort - 0.01, dir: -1,
      poly: [NOSE],
      ops(ed, a) { const P = ed.P, nl = dist(P(168), P(2)); return chunks(lowerShift(ed, P(2).y - 1, nl * 0.75, -nl * 0.3 * a), 6); },
    },
    mouth_small: {
      part: "嘴巴", act: "把嘴巴縮小",
      why: "《神相全編・六極》說「口小為五極，無有盛衣食」。",
      src: ["liuji"],
      label: "嘴寬 ÷ 瞳距", fmt: (v) => v.toFixed(2),
      metric: (m) => m.mouth.widthRatio, target: () => T().mouthSmall - 0.03, dir: -1,
      poly: [LIPS],
      ops(ed, a) { const P = ed.P, mw = dist(P(61), P(291)), c = mid(P(61), P(291)); return chunks({ type: "scale", cx: c.x, cy: c.y, rx: mw * 0.85, ry: mw * 0.42, kx: -0.5 * a, ky: 0 }, 6); },
    },
    mouth_down: {
      part: "嘴角", act: "把嘴角往下拉，變成覆船口",
      why: "《神相全編・口為出納官》把「覆船」口列為出納官不成；《水星》篇說「口角垂，黃色主貧賤」。",
      src: ["chuna", "shuixing"],
      label: "嘴角高低（負值為下垂）", fmt: (v) => (v * 100).toFixed(1),
      metric: (m) => m.mouth.cornerLift, target: () => T().cornerDown - 0.02, dir: -1,
      poly: [LIPS],
      ops(ed, a) { return STEPS.mouth_up.ops(ed, -a); },
    },
    lip_thin: {
      part: "嘴唇", act: "把上唇削薄",
      why: "《神相全編・口為出納官》把「上唇薄下唇反」列為出納官不成；四瀆篇說唇要「上下相覆，上薄則不覆」。",
      src: ["chuna"],
      label: "上唇厚 ÷ 下唇厚", fmt: (v) => v.toFixed(2),
      metric: (m) => m.lips.upperLower, target: () => T().lipUpperThin - 0.08, dir: -1,
      poly: [LIPS],
      ops(ed, a) {
        // 嘴縫往上移：上唇變薄、下唇變厚，人中長度不變
        const P = ed.P, upT = Math.max(2, dist(P(0), P(13)));
        return chunks(lowerShift(ed, P(13).y - 1, upT * 0.85, -upT * 0.5 * a), 4);
      },
    },
    philtrum_short: {
      part: "人中", act: "把人中縮短",
      why: "《玉管照神局》說「人中似線不為奇，褊小心腸吝所為」。",
      src: ["renzhong"],
      label: "人中 ÷ 下庭", fmt: (v) => `${Math.round(v * 100)}%`,
      metric: (m) => m.philtrum.ratio, target: () => T().philtrumShort - 0.02, dir: -1,
      poly: "philtrum",
      ops(ed, a) { const P = ed.P, ph = Math.max(4, dist(P(2), P(0))); return chunks(lowerShift(ed, P(0).y - 1, ph * 0.85, -ph * 0.45 * a), 6); },
    },
    chin_pointed: {
      part: "下巴（地閣）", act: "把下巴削尖",
      why: "《神相全編・五岳》說地閣「不可尖削歪斜」；論諸空：「頦削為地空……主晚歲孤寒」；《神相鐵關刀》說「地閣尖削性情戾」。",
      src: ["beiyue", "dikong", "dijiaoTie"],
      label: "下巴寬 ÷ 下顎寬", fmt: (v) => v.toFixed(2),
      metric: (m) => m.chin.ratio, target: () => T().chinPointed - 0.02, dir: -1,
      poly: [CHIN],
      ops(ed, a) { return STEPS.chin_square.ops(ed, -0.9 * a); },
    },
  };

  const GOALS = [
    { key: "wealth", name: "富甲一方的有錢人", short: "發大財", steps: ["nose_long", "nose_wide", "mouth_wide", "chin_square"],
      words: ["有錢", "錢", "富", "財", "老闆", "發財", "億", "生意", "投資", "創業", "企業", "董事長", "土豪", "樂透", "大亨", "首富", "賺"] },
    { key: "career", name: "位高權重的大人物", short: "當大官", steps: ["upper_court", "eye_long", "yintang_wide", "mouth_wide"],
      words: ["官", "貴", "權", "主管", "總統", "領導", "部長", "市長", "政治", "經理", "升遷", "升官", "老大", "領袖", "總裁", "將軍", "法官", "律師", "醫生", "教授", "學者", "博士", "考試", "讀書", "聰明", "第一名", "科學家", "工程師", "成功", "事業", "CEO", "ceo"] },
    { key: "social", name: "人見人愛的萬人迷", short: "好人緣", steps: ["brow_long", "mouth_up", "lips_full", "yintang_wide"],
      words: ["人緣", "朋友", "受歡迎", "萬人迷", "明星", "藝人", "網紅", "偶像", "歌手", "演員", "主播", "帥", "美", "漂亮", "可愛", "出名", "有名", "紅", "人氣", "youtuber", "YouTuber"] },
    { key: "love", name: "家庭美滿的人生勝利組", short: "家庭美滿", steps: ["chin_square", "lips_full", "philtrum_long"],
      words: ["家庭", "結婚", "老公", "老婆", "伴侶", "愛情", "戀愛", "桃花", "對象", "男友", "女友", "小孩", "孩子", "幸福", "美滿", "另一半", "脫單", "勝利組"] },
    { key: "longevity", name: "長命百歲的老神仙", short: "長命百歲", steps: ["nose_long", "chin_square", "philtrum_long"],
      words: ["長壽", "健康", "長命", "百歲", "不老", "養生", "神仙", "仙", "活久", "平安", "人瑞"] },
  ];
  const FALLBACK = { key: "all", name: "富貴雙全的人", short: "富貴雙全", steps: ["upper_court", "nose_wide", "mouth_wide", "chin_square"], words: [] };

  /**
   * 請 AI 讀懂任何願望（人名、網路用語、罵人的話都可以），
   * 從相書的步驟裡挑出這種人該有的長相。沒接 AI 或失敗就回傳 null，改用關鍵字比對。
   */
  const wishCache = new Map();
  async function readWish(text) {
    const url = root.MXG_CONFIG && root.MXG_CONFIG.aiUrl;
    if (!url) return null;
    if (wishCache.has(text)) return wishCache.get(text);
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "wish", text }), signal: ctl.signal });
      clearTimeout(to);
      if (!r.ok) return null;
      const d = await r.json();
      const steps = (d.steps || []).filter((k) => STEPS[k]);
      if (!steps.length) return null;
      const goal = { key: "ai", name: String(d.name || "").slice(0, 16) || "相書裡的那種人", short: String(d.short || d.name || "").slice(0, 8),
        interp: String(d.meaning || "").slice(0, 80), negative: steps.some((k) => NEG.has(k)), steps };
      wishCache.set(text, goal);
      return goal;
    } catch (e) { return null; }
  }
  const NEG = new Set(["upper_short", "yintang_narrow", "eye_round", "brow_short", "nose_short", "mouth_small", "mouth_down", "lip_thin", "philtrum_short", "chin_pointed"]);

  /** 把使用者打的願望歸到最接近的一類（比對關鍵字，越長的字詞越優先） */
  function matchGoal(text) {
    const t = String(text || "").trim();
    let best = null, bestScore = 0, hit = null;
    for (const g of GOALS) {
      let s = 0, h = null;
      for (const w of g.words) if (t.includes(w)) { s += w.length * w.length; if (!h || w.length > h.length) h = w; }
      if (s > bestScore) { best = g; bestScore = s; hit = h; }
    }
    return best ? { goal: best, hit } : { goal: FALLBACK, hit: null };
  }

  // 自動修改的動畫格數與緩入緩出；規劃時用同樣的切法模擬，結果才會一致
  const FRAMES = 26;
  const easeIO = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  function frameOps(ops, i) {
    const f = easeIO((i + 1) / FRAMES) - easeIO(i / FRAMES);
    return ops.map((op) => scaleOp(op, f));
  }
  function animOps(ops) {
    const out = [];
    for (let i = 0; i < FRAMES; i++) out.push(...frameOps(ops, i));
    return out;
  }

  /**
   * 真人的比例範圍（人體測量學的常見範圍再放寬一些）。
   * 原本就超出的項目以原本的值為界，不因為別的部位而被卡住。
   */
  function natural(m, o) {
    const s = m.santing, tot = s.upper + s.middle + s.lower;
    const so = o.santing, toto = so.upper + so.middle + so.lower;
    for (const k of ["upper", "middle", "lower"]) {
      const r = s[k] / tot, ro = so[k] / toto;
      if (r > Math.max(0.39, ro + 0.01) || r < Math.min(0.28, ro - 0.01)) return false;
      if (s[k] / so[k] > 1.22 || s[k] / so[k] < 0.84) return false;   // 單一庭最多變長 22%、變短 16%
    }
    if (tot / toto > 1.1) return false;                                   // 整張臉最多變長 10%
    // 原本就超出範圍的，以原本的值為界，留一點量測誤差的空間
    const cap = (v, vo, hi) => v <= Math.max(hi, vo + Math.abs(vo) * 0.03 + 0.005);
    const floor = (v, vo, lo) => v >= Math.min(lo, vo - Math.abs(vo) * 0.03 - 0.005);
    return cap(m.nose.lenRatio, o.nose.lenRatio, 0.345) && floor(m.nose.lenRatio, o.nose.lenRatio, 0.22)
      && cap(m.nose.widthRatio, o.nose.widthRatio, 1.38) && floor(m.nose.widthRatio, o.nose.widthRatio, 0.85)
      && cap(m.mouth.widthRatio, o.mouth.widthRatio, 1.05) && floor(m.mouth.widthRatio, o.mouth.widthRatio, 0.68)
      && cap(Math.abs(m.mouth.cornerLift), Math.abs(o.mouth.cornerLift), 0.06)
      && floor(m.eyeShape.open, o.eyeShape.open, 0.21) && cap(m.eyeShape.open, o.eyeShape.open, 0.5)
      && cap(m.brow.ext, o.brow.ext, 0.3) && floor(m.brow.ext, o.brow.ext, -0.15)
      && cap(m.lips.thick, o.lips.thick, 0.48)
      && cap(m.philtrum.ratio, o.philtrum.ratio, 0.36) && floor(m.philtrum.ratio, o.philtrum.ratio, 0.13)
      && cap(m.chin.ratio, o.chin.ratio, 0.82) && floor(m.chin.ratio, o.chin.ratio, 0.4)
      && cap(m.yintang.ratio, o.yintang.ratio, 1.35) && floor(m.yintang.ratio, o.yintang.ratio, 0.6);
  }

  /** 規劃一步：算出要改多少，才能達到相書標準；但不超過真人的比例範圍 */
  function plan(ed, key) {
    const st = STEPS[key];
    const m0 = ed.metrics(), o = ed.origMetrics();
    const v0 = st.metric(m0), target = st.target();
    const ok = (v) => st.dir * (v - target) >= 0;
    if (ok(v0)) return { key, st, v0, target, already: true, ops: [], v1: v0 };
    const mAt = (a) => ed.simulate(animOps(st.ops(ed, a)));
    // 1. 自然的上限：最多能改到多少還像真人
    let maxA = 1;
    if (!natural(mAt(1), o)) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 12; i++) { const md = (lo + hi) / 2; if (natural(mAt(md), o)) lo = md; else hi = md; }
      maxA = lo;
    }
    // 2. 在上限內，找剛好達到相書標準的量
    let best = maxA;
    const reach = ok(st.metric(mAt(maxA)));
    if (reach) {
      let lo = 0, hi = maxA;
      for (let i = 0; i < 12; i++) { const md = (lo + hi) / 2; if (ok(st.metric(mAt(md)))) { hi = md; best = md; } else lo = md; }
      best = Math.min(maxA, best * 1.04);   // 多改一點點，確保跨過門檻
    }
    if (best < 0.01) return { key, st, v0, target, already: false, ops: [], v1: v0, capped: true };
    const ops = st.ops(ed, best);
    return { key, st, v0, target, already: false, ops, v1: st.metric(ed.simulate(animOps(ops))), capped: !reach };
  }

  /**
   * 改了一個地方，別的部位可能跟著變差（例如額頭拉高後，鼻子佔臉長的比例變小）。
   * 找出比原本差的部位，回傳可以修正它的步驟。
   */
  function sideEffects(ed, beforeItems) {
    const m = ed.metrics();
    const after = R().evaluateAll(m, M().classifySanting(m.santing, R().THRESH.santingEven));
    const b = Object.fromEntries(beforeItems.map((it) => [it.key, it]));
    const th = R().THRESH, out = [];
    for (const it of after) {
      const was = b[it.key];
      if (!was || it.score >= was.score) continue;
      let step = null;
      if (it.key === "nose") step = m.nose.lenRatio < th.noseShort ? "nose_long" : m.nose.widthRatio < th.alarNarrow ? "nose_wide" : null;
      else if (it.key === "mouth") step = m.mouth.widthRatio < th.mouthSmall ? "mouth_wide" : m.mouth.cornerLift < th.cornerDown ? "mouth_up" : null;
      else step = { lips: "lips_full", philtrum: "philtrum_long", chin: "chin_square", yintang: "yintang_wide", eyes: "eye_long", brow: "brow_long" }[it.key] || null;
      if (step) out.push({ step, name: it.name, was: was.short, now: it.short });
    }
    return out;
  }

  // =====================================================================
  //  畫面與互動
  // =====================================================================
  let D = null;       // 由 app.js 傳進來的共用物件
  let ed = null;      // 變形編輯器
  const st = { mode: "ask", wish: "", goal: null, hit: null, stepIdx: 0, steps: [], done: {}, repair: {}, tool: null, brush: 0.12,
    anim: null, raf: 0, hover: null, pressing: false, last: null, view: null, beforeItems: null };

  function mount(deps) {
    D = deps;
    const c = D.canvas;
    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerup", onUp);
    c.addEventListener("pointercancel", onUp);
    c.addEventListener("pointerleave", () => { st.hover = null; });
  }

  function active() { return D && D.S.stage === "morph"; }

  async function begin() {
    const S = D.S;
    if (!S.snapshot || !S.lm) return;
    await D.playTransition({ char: "變", title: "趣味時間", sub: "想成為什麼樣的人？" }, () => {
      D.setStage("morph");
      D.setHint("");
      ed = createEditor({ snapshot: S.snapshot, lm: S.lm, hairY: S.hairY, W: D.canvas.width, H: D.canvas.height });
      st.beforeItems = S.result ? S.result.items : null;
      st.mode = "ask";
      st.tool = null;
      renderAsk();
      loop();
    });
  }

  // ---------- 主迴圈 ----------
  function loop() {
    cancelAnimationFrame(st.raf);
    const tick = (now) => {
      if (!active()) return;
      st.raf = requestAnimationFrame(tick);
      if (st.anim) stepAnim(now);
      if (st.pressing && (st.tool === "bloat" || st.tool === "pinch") && st.last) brushScale();
      if (ed.render()) refreshMeter();
      draw(now);
    };
    st.raf = requestAnimationFrame(tick);
  }

  // ---------- 畫面 ----------
  function editView() {
    const W = D.canvas.width, H = D.canvas.height;
    const s = Math.min(W / ed.cw, H / ed.ch) * 0.96;
    return { s, ox: (W - ed.cw * s) / 2, oy: (H - ed.ch * s) / 2 };
  }
  const toView = (v, p) => ({ x: v.ox + (p.x - ed.x0) * v.s, y: v.oy + (p.y - ed.y0) * v.s });

  function draw(now) {
    const c = D.ctx, W = D.canvas.width, H = D.canvas.height;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = "#0f0d0b";
    c.fillRect(0, 0, W, H);
    if (st.mode === "compare") { drawCompare(c, W, H); c.restore(); return; }
    const v = editView();
    st.view = v;
    c.drawImage(ed.outCanvas, ed.x0, ed.y0, ed.cw, ed.ch, v.ox, v.oy, ed.cw * v.s, ed.ch * v.s);
    // 四周壓暗，臉在燈下
    const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.28, W / 2, H / 2, Math.max(W, H) * 0.62);
    g.addColorStop(0, "rgba(15,13,11,0)");
    g.addColorStop(1, "rgba(15,13,11,0.75)");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    if (st.mode === "edit") {
      drawRegion(c, v, now);
      drawBrush(c, v);
    }
    c.restore();
  }

  function regionPolys(key) {
    const s = STEPS[key];
    const P = ed.P;
    if (s.poly === "yintang") {
      const g = P(9), r = dist(P(55), P(285)) * 0.55;
      return [Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return { x: g.x + Math.cos(a) * r, y: g.y + Math.sin(a) * r * 0.8 }; })];
    }
    if (s.poly === "philtrum") {
      const t = P(2), b = P(0), w = dist(P(97), P(326)) * 0.35;
      return [[{ x: t.x - w, y: t.y }, { x: t.x + w, y: t.y }, { x: b.x + w * 1.2, y: b.y }, { x: b.x - w * 1.2, y: b.y }]];
    }
    if (key === "upper_court") {
      const [yTop, yBrow] = s.region(ed);
      const L = P(54).x - ed.fw * 0.06, Rr = P(284).x + ed.fw * 0.06;
      return [[{ x: L, y: yTop }, { x: Rr, y: yTop }, { x: Rr, y: yBrow }, { x: L, y: yBrow }]];
    }
    return s.poly.map((ids) => ids.map((i) => P(i)));
  }

  function smooth(c, pts) {
    const n = pts.length;
    c.beginPath();
    c.moveTo((pts[n - 1].x + pts[0].x) / 2, (pts[n - 1].y + pts[0].y) / 2);
    for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; c.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2); }
    c.closePath();
  }

  function drawRegion(c, v, now) {
    const key = st.steps[st.stepIdx];
    if (!key) return;
    const polys = regionPolys(key).map((pts) => pts.map((p) => toView(v, p)));
    const pulse = 0.55 + 0.45 * Math.sin(now / 260);
    const k = Math.max(1, D.canvas.width / 900);
    c.save();
    c.lineJoin = "round";
    for (const pts of polys) {
      smooth(c, pts);
      c.setLineDash([6 * k, 6 * k]);
      c.lineDashOffset = -now / 40;
      c.strokeStyle = `rgba(255,214,150,${0.5 + 0.4 * pulse})`;
      c.lineWidth = 1.6 * k;
      c.shadowColor = "rgba(255,140,80,0.9)";
      c.shadowBlur = 10 * k;
      c.stroke();
    }
    c.restore();
    // 自動修改時的火花
    if (st.anim) {
      c.save();
      c.globalCompositeOperation = "lighter";
      for (const pts of polys) {
        for (let i = 0; i < 3; i++) {
          const p = pts[Math.floor(Math.random() * pts.length)];
          const r = (6 + Math.random() * 8) * k;
          const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          g.addColorStop(0, "rgba(255,245,220,0.9)");
          g.addColorStop(1, "rgba(255,120,60,0)");
          c.fillStyle = g;
          c.fillRect(p.x - r, p.y - r, r * 2, r * 2);
        }
      }
      c.restore();
    }
  }

  function brushR() { return ed.fw * st.brush; }

  function drawBrush(c, v) {
    if (!st.tool || !st.hover) return;
    const p = toView(v, st.hover), r = brushR() * v.s;
    const k = Math.max(1, D.canvas.width / 900);
    c.save();
    c.strokeStyle = "rgba(239,230,210,0.85)";
    c.lineWidth = 1.2 * k;
    c.setLineDash([]);
    c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = "rgba(239,230,210,0.35)";
    c.beginPath(); c.arc(p.x, p.y, r * 0.5, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "rgba(239,230,210,0.9)";
    c.font = `500 ${13 * k}px "Noto Sans TC", sans-serif`;
    c.textAlign = "center";
    c.fillText({ push: "推", bloat: "放大", pinch: "縮小" }[st.tool], p.x, p.y - r - 8 * k);
    c.restore();
  }

  function cropOf(canvasEl) {
    return { img: canvasEl, x: ed.x0, y: ed.y0, w: ed.cw, h: ed.ch };
  }

  function drawCompare(c, W, H) {
    const k = Math.max(1, W / 900);
    const s = Math.min((W * 0.46) / ed.cw, (H * 0.8) / ed.ch);
    const w = ed.cw * s, h = ed.ch * s;
    const y = (H - h) / 2 + 14 * k;
    const xs = [W * 0.25 - w / 2, W * 0.75 - w / 2];
    [cropOf(ed.base), cropOf(ed.outCanvas)].forEach((cr, i) => {
      c.save();
      c.beginPath();
      roundRect(c, xs[i], y, w, h, 14 * k);
      c.clip();
      c.drawImage(cr.img, cr.x, cr.y, cr.w, cr.h, xs[i], y, w, h);
      c.restore();
      c.strokeStyle = i ? "rgba(210,74,60,0.9)" : "rgba(201,169,97,0.6)";
      c.lineWidth = 2 * k;
      roundRect(c, xs[i], y, w, h, 14 * k);
      c.stroke();
      c.fillStyle = i ? "#e9a090" : "#c9a961";
      c.font = `700 ${18 * k}px "Noto Serif TC", serif`;
      c.textAlign = "center";
      c.fillText(i ? `想成為「${st.wish || st.goal.short}」的你` : "原本的你", xs[i] + w / 2, y - 12 * k);
    });
    // 中間的箭頭
    c.fillStyle = "rgba(239,230,210,0.6)";
    c.font = `700 ${26 * k}px "Noto Sans TC", sans-serif`;
    c.textAlign = "center";
    c.fillText("→", W / 2, y + h / 2);
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  // ---------- 面板：問願望 ----------
  const esc = (t) => String(t).replace(/[<&"]/g, (ch) => ({ "<": "&lt;", "&": "&amp;", '"': "&quot;" }[ch]));

  function renderAsk() {
    st.mode = "ask";
    D.panel.innerHTML = `
      <div class="item-count">趣味時間</div>
      <h2>你想成為什麼樣的人？</h2>
      <p>打下你的願望，我會照相書上那種人的長相標準，一步一步幫你改五官，最後把兩張臉擺在一起看。</p>
      <div class="form-label">我想成為</div>
      <input class="field morph-wish" id="morph-wish" type="text" maxlength="24" placeholder="例如：大老闆、萬人迷、當總統、長命百歲" value="${esc(st.wish)}">
      <div class="form-label">或直接挑一個</div>
      <div class="cat-row">${GOALS.map((g) => `
        <button type="button" class="cat-btn" data-goal="${g.key}">${g.short}<small>${g.name}</small></button>`).join("")}
      </div>
      <div class="btn-row" style="margin-top:20px">
        <button class="btn btn-primary btn-small" id="morph-go" type="button">開始變臉</button>
        <button class="btn btn-ghost" id="morph-back" type="button">回解說</button>
        <button class="btn btn-ghost" id="morph-liunian" type="button">看流年</button>
      </div>
      <p class="muted" style="margin-top:14px">純屬趣味。照片改了，天生的骨相不會跟著改；這只是讓你看看相書理想中的樣子。</p>`;
    const input = document.getElementById("morph-wish");
    let asking = false;
    const go = async () => {
      if (asking) return;
      st.wish = input.value.trim();
      if (!st.wish) { input.focus(); input.classList.add("shake"); setTimeout(() => input.classList.remove("shake"), 500); if (root.Sound) Sound.error(); return; }
      const btn = document.getElementById("morph-go");
      asking = true; btn.disabled = true; btn.textContent = "相士讀你的願望…";
      const ai = await readWish(st.wish);
      asking = false;
      if (st.mode !== "ask") return;
      if (ai) startGoal(ai, null);
      else { const r = matchGoal(st.wish); startGoal(r.goal, r.hit); }
    };
    document.getElementById("morph-go").addEventListener("click", go);
    // 中文輸入法選字時按的 Enter 不算送出
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) go(); });
    D.panel.querySelectorAll("[data-goal]").forEach((b) => b.addEventListener("click", () => {
      const g = GOALS.find((x) => x.key === b.dataset.goal);
      st.wish = input.value.trim() || g.short;
      startGoal(g, null);
    }));
    document.getElementById("morph-back").addEventListener("click", D.toOverview);
    document.getElementById("morph-liunian").addEventListener("click", () => D.toStep && D.toStep("liunian"));
    D.stagger(D.panel);
    setTimeout(() => input.focus(), 50);
  }

  function startGoal(goal, hit) {
    st.goal = goal; st.hit = hit;
    st.steps = goal.steps.slice();
    st.stepIdx = 0;
    st.done = {};
    st.repair = {};
    st.mode = "edit";
    if (root.Sound) { Sound.whoosh(0.5); Sound.chord("neutral"); }
    renderEdit();
  }

  // ---------- 面板：一步一步改 ----------
  function renderEdit() {
    st.mode = "edit";
    const key = st.steps[st.stepIdx];
    const s = STEPS[key];
    const m = ed.metrics();
    const v = s.metric(m), target = s.target();
    const ok = s.dir * (v - target) >= 0;
    const n = st.steps.length;
    const S2 = SRC();
    const intro = st.goal.interp
      ? `你說想成為「${esc(st.wish)}」。相士的解讀：${esc(st.goal.interp)}照相書，這種人是<b>${esc(st.goal.name)}</b>的長相${st.goal.negative ? "（相書所忌的長相，照樣改給你看）" : ""}。`
      : st.hit
      ? `你說想成為「${esc(st.wish)}」，我從「${esc(st.hit)}」判斷，相書上最接近的是<b>${st.goal.name}</b>。`
      : st.goal.key === "all" && st.wish
        ? `「${esc(st.wish)}」在相書裡找不到對應的說法，就照<b>${st.goal.name}</b>的標準來改。`
        : `照<b>${st.goal.name}</b>的標準來改。`;
    D.panel.innerHTML = `
      <div class="item-count">想成為「${esc(st.wish || st.goal.short)}」・第 ${st.stepIdx + 1} 步／共 ${n} 步</div>
      ${st.stepIdx === 0 ? `<p class="morph-intro">${intro}</p>` : ""}
      <div class="morph-steps">${st.steps.map((k, i) => `<span class="ms ${i === st.stepIdx ? "on" : ""} ${st.done[i] ? "done" : ""} ${st.repair[i] ? "fix" : ""}" data-i="${i}">${st.repair[i] ? "修正・" : ""}${STEPS[k].part}</span>`).join("")}</div>
      ${st.repair[st.stepIdx] ? `<div class="morph-repair">順手修正：前面改動讓${st.repair[st.stepIdx].name}從「${esc(st.repair[st.stepIdx].was)}」變成「${esc(st.repair[st.stepIdx].now)}」，把它補回來。</div>` : ""}
      <h2 class="morph-part">${s.part}</h2>
      <p class="morph-act">${s.act}</p>
      <div class="dir-block">
        <div class="label">相書怎麼說</div>
        <div class="text">${s.why}</div>
        <div class="f-cite">${s.src.map((k) => S2.cite(S2.S[k])).join("；")}</div>
      </div>
      <div class="dir-block">
        <div class="label">${s.label}</div>
        <div class="morph-meter"><span id="morph-now" class="${ok ? "ok" : ""}">${s.fmt(v)}</span>　目標 ${s.dir > 0 ? "≥" : "≤"} ${s.fmt(target)}　<span id="morph-state" class="${ok ? "ok" : ""}">${ok ? "已符合" : "還差一點"}</span></div>
      </div>
      <div class="btn-row" style="margin-top:16px">
        <button class="btn btn-primary btn-small" id="morph-auto" type="button" ${st.anim ? "disabled" : ""}>幫我改</button>
        ${st.stepIdx < n - 1
          ? `<button class="btn btn-ghost" id="morph-next" type="button">下一步</button>`
          : `<button class="btn btn-ghost" id="morph-finish" type="button">完成，看對照</button>`}
      </div>
      <div class="dir-block">
        <div class="label">自己動手改</div>
        <div class="tool-row">
          ${[["push", "推"], ["bloat", "放大"], ["pinch", "縮小"]].map(([t, l]) => `<button type="button" class="tool-btn ${st.tool === t ? "active" : ""}" data-tool="${t}">${l}</button>`).join("")}
        </div>
        <label class="brush-size">筆刷大小 <input type="range" id="morph-brush" min="0.05" max="0.3" step="0.01" value="${st.brush}"></label>
        <p class="muted">選好工具後在左邊的臉上拖曳：「推」會把五官往拖的方向推，「放大」「縮小」按住不放會慢慢變化。</p>
      </div>
      <div class="btn-row">
        <button class="btn btn-link" id="morph-undo" type="button">復原一步</button>
        <button class="btn btn-link" id="morph-reset" type="button">全部重來</button>
        <button class="btn btn-link" id="morph-allauto" type="button">剩下的全部自動改</button>
        <button class="btn btn-link" id="morph-rewish" type="button">換個願望</button>
      </div>`;
    const $ = (id) => document.getElementById(id);
    $("morph-auto").addEventListener("click", () => autoStep(false));
    if ($("morph-next")) $("morph-next").addEventListener("click", () => goStep(st.stepIdx + 1));
    if ($("morph-finish")) $("morph-finish").addEventListener("click", () => finish(false));
    D.panel.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => {
      st.tool = st.tool === b.dataset.tool ? null : b.dataset.tool;
      D.panel.querySelectorAll("[data-tool]").forEach((x) => x.classList.toggle("active", x.dataset.tool === st.tool));
      D.canvas.style.cursor = st.tool ? "grab" : "default";
    }));
    D.panel.querySelectorAll(".ms").forEach((el) => el.addEventListener("click", () => goStep(Number(el.dataset.i))));
    $("morph-brush").addEventListener("input", (e) => { st.brush = Number(e.target.value); });
    $("morph-undo").addEventListener("click", () => { if (ed.undo() && root.Sound) Sound.click(); });
    $("morph-reset").addEventListener("click", () => {
      ed.reset(); st.done = {};
      st.steps = st.steps.filter((k, i) => !st.repair[i]); st.repair = {}; st.stepIdx = Math.min(st.stepIdx, st.steps.length - 1);
      if (root.Sound) Sound.whoosh(0.4); renderEdit();
    });
    $("morph-allauto").addEventListener("click", () => autoStep(true));
    $("morph-rewish").addEventListener("click", renderAsk);
  }

  function goStep(i) {
    if (st.anim) return;
    st.stepIdx = Math.max(0, Math.min(st.steps.length - 1, i));
    if (root.Sound) Sound.page();
    renderEdit();
  }

  function refreshMeter() {
    if (st.mode !== "edit") return;
    const key = st.steps[st.stepIdx];
    const s = STEPS[key];
    const v = s.metric(ed.metrics()), ok = s.dir * (v - s.target()) >= 0;
    const now = document.getElementById("morph-now"), state = document.getElementById("morph-state");
    if (now) { now.textContent = s.fmt(v); now.classList.toggle("ok", ok); }
    if (state) { state.textContent = ok ? "已符合" : "還差一點"; state.classList.toggle("ok", ok); }
  }

  // ---------- 自動改：把規劃好的變形分成好幾格動畫播出來 ----------
  function autoStep(chain) {
    if (st.anim) return;
    const key = st.steps[st.stepIdx];
    const p = plan(ed, key);
    if (p.already) {
      st.done[st.stepIdx] = true;
      if (root.Sound) Sound.chord("good");
      flash(`${STEPS[key].part}已經符合相書標準，不用改`);
      if (chain) return setTimeout(() => nextOrFinish(chain), 700);
      renderEdit();
      return;
    }
    ed.save();
    st.anim = { ops: p.ops, i: 0, frames: FRAMES, key, idx: st.stepIdx, chain, capped: p.capped, lastSound: 0 };
    const b = document.getElementById("morph-auto");
    if (b) b.disabled = true;
    if (root.Sound) Sound.partIn();
  }
  function stepAnim(now) {
    const a = st.anim;
    // 每格套用一部分變形（緩入緩出）
    for (const op of frameOps(a.ops, a.i)) ed.apply(op);
    a.i++;
    if (root.Sound && now - a.lastSound > 90) { a.lastSound = now; Sound.brush(0.12); }
    if (a.i >= a.frames) {
      st.anim = null;
      st.done[a.idx] = true;
      if (root.Sound) { Sound.partLock(st.stepIdx); }
      ed.render();
      if (a.capped) flash("已經改到看起來自然的極限，再改就不像真人了，所以停在這裡（還沒完全達標）");
      if (a.chain) setTimeout(() => nextOrFinish(true), 500);
      else renderEdit();
    }
  }
  function nextOrFinish(chain) {
    if (st.stepIdx < st.steps.length - 1) {
      st.stepIdx++;
      renderEdit();
      if (chain) setTimeout(() => autoStep(true), 450);
    } else finish(chain);
  }

  function flash(text) {
    const el = document.createElement("div");
    el.className = "morph-flash";
    el.textContent = text;
    D.panel.prepend(el);
    setTimeout(() => el.remove(), 2600);
  }

  // ---------- 對照 ----------
  function finish(chain) {
    if (st.anim) return;
    // 先檢查有沒有被改壞的部位；有的話加一步「修正」（每個部位最多修一次）
    const before = beforeList();
    // 願望本身就是相書所忌的長相（例如罵人的話）時，不去「修好」別的部位
    const fixes = st.goal && st.goal.negative ? [] : sideEffects(ed, before).filter((f) => !st.steps.some((k, i) => k === f.step && st.repair[i]));
    if (fixes.length) {
      const start = st.steps.length;
      fixes.forEach((f, j) => { st.steps.push(f.step); st.repair[start + j] = f; });
      st.stepIdx = start;
      if (root.Sound) Sound.ding();
      renderEdit();
      flash(`有 ${fixes.length} 個部位被前面的改動牽連變差，加了修正步驟`);
      if (chain === true) setTimeout(() => autoStep(true), 900);
      return;
    }
    ed.render();
    st.mode = "compare";
    st.tool = null;
    D.canvas.style.cursor = "default";
    if (root.Sound) { Sound.stamp(); setTimeout(() => Sound.chord("good"), 200); }
    const m1 = ed.metrics();
    const cls1 = M().classifySanting(m1.santing, R().THRESH.santingEven);
    const after = R().evaluateAll(m1, cls1);

    const sum = (items) => items.reduce((a, it) => a + (it.score || 0), 0);
    const byKey = Object.fromEntries(before.map((it) => [it.key, it]));
    const rows = after.map((it) => ({ name: it.name, b: byKey[it.key], a: it })).filter((r) => r.b);
    const changed = rows.filter((r) => r.b.short !== r.a.short);
    const same = rows.filter((r) => r.b.short === r.a.short);
    const sb = sum(before), sa = sum(after);
    const VT = { good: "有利", neutral: "中性", caution: "相書所忌" };
    // 變臉完最重要的下一步是看流年；看過流年的話，改成回到給方向
    const seen = D.visited ? D.visited() : {};
    const nextStep = seen.liunian ? "direction" : "liunian";
    const nextLabel = seen.liunian ? "回到給你的方向" : "下一步：看流年";
    D.panel.innerHTML = `
      <div class="item-count">趣味時間・對照</div>
      <h2>想成為「${esc(st.wish || st.goal.short)}」的你</h2>
      <div class="morph-score"><span>相書分數</span><b>${sb > 0 ? "+" : ""}${sb}</b><i>→</i><b class="${sa > sb ? "up" : ""}">${sa > 0 ? "+" : ""}${sa}</b></div>
      <div class="dir-block">
        <div class="label">改了之後，相書怎麼看（${changed.length} 項不同）</div>
        <ul class="morph-diff">${changed.map((r) => `
          <li><b>${r.name}</b>
            <div><span class="v-${r.b.verdict}">${esc(r.b.short)}</span><i>→</i><span class="v-${r.a.verdict}">${esc(r.a.short)}</span></div>
            <small>${VT[r.b.verdict]} → ${VT[r.a.verdict]}</small></li>`).join("") || "<li>判讀沒有變化，改得太保守了，可以再推一點。</li>"}</ul>
      </div>
      ${same.length ? `<div class="dir-block"><div class="label">沒變的</div><div class="text muted">${same.map((r) => r.name).join("、")}</div></div>` : ""}
      <div class="btn-row" style="margin-top:18px">
        <button class="btn btn-primary btn-big" id="morph-liunian2" type="button">${nextLabel}</button>
      </div>
      <div class="btn-row">
        <button class="btn btn-ghost" id="morph-save" type="button">儲存對照圖</button>
        <button class="btn btn-ghost" id="morph-edit" type="button">再改一下</button>
      </div>
      <div class="btn-row">
        <button class="btn btn-link" id="morph-rewish2" type="button">換個願望</button>
        <button class="btn btn-link" id="morph-back2" type="button">回解說總覽</button>
      </div>
      <a class="morph-cta ${(() => { try { return localStorage.getItem("mxg-visited-create") === "1" ? "cta-done" : "create-cta"; } catch (e) { return "create-cta"; } })()}" href="create.html">
        <span class="morph-cta-kicker">下一站</span>
        <span class="morph-cta-title">角色相譜：從命運生成一張臉</span>
        <span class="morph-cta-sub">反過來玩：寫下一個角色的命運，照相書畫出他的長相</span>
      </a>
      <p class="muted" style="margin-top:14px">純屬趣味。判讀是把改過的臉重新量一次、照同一套相書標準算出來的；照片改了，天生的骨相不會跟著改。</p>`;
    const $ = (id) => document.getElementById(id);
    $("morph-save").addEventListener("click", () => saveCompare(sb, sa, changed));
    $("morph-edit").addEventListener("click", () => { st.stepIdx = Math.min(st.stepIdx, st.steps.length - 1); renderEdit(); });
    $("morph-rewish2").addEventListener("click", () => { ed.reset(); renderAsk(); });
    $("morph-back2").addEventListener("click", D.toOverview);
    $("morph-liunian2").addEventListener("click", () => D.toStep && D.toStep(nextStep));
    D.stagger(D.panel);
  }

  function beforeList() {
    if (st.beforeItems) return st.beforeItems;
    const m0 = M().measureAll(D.S.lm, ed.W, ed.H, D.S.hairY);
    return R().evaluateAll(m0, M().classifySanting(m0.santing, R().THRESH.santingEven));
  }

  function saveCompare(sb, sa, changed) {
    if (root.Sound) Sound.shutter();
    const pad = 40, s = Math.min(1, 640 / ed.ch);
    const w = Math.round(ed.cw * s), h = Math.round(ed.ch * s);
    const out = document.createElement("canvas");
    const listH = 60 + Math.max(1, changed.length) * 30;
    out.width = w * 2 + pad * 3;
    out.height = h + 170 + listH;
    const g = out.getContext("2d");
    g.fillStyle = "#0f0d0b"; g.fillRect(0, 0, out.width, out.height);
    g.fillStyle = "#c9a961";
    g.font = `900 34px "Noto Serif TC", serif`;
    g.fillText("面相館・變臉對照", pad, 56);
    g.fillStyle = "#b9ae98";
    g.font = `400 15px "Noto Sans TC", sans-serif`;
    g.fillText(`想成為「${st.wish || st.goal.short}」・照「${st.goal.name}」的相書標準修改・${new Date().toLocaleDateString("zh-TW")}`, pad, 84);
    [ed.base, ed.outCanvas].forEach((img, i) => {
      const x = pad + i * (w + pad), y = 120;
      g.drawImage(img, ed.x0, ed.y0, ed.cw, ed.ch, x, y, w, h);
      g.strokeStyle = i ? "#b8322a" : "#c9a961"; g.lineWidth = 2; g.strokeRect(x, y, w, h);
      g.fillStyle = i ? "#e9a090" : "#c9a961";
      g.font = `700 18px "Noto Serif TC", serif`;
      g.fillText(i ? "變臉後" : "原本", x, y + h + 28);
    });
    let y = 120 + h + 70;
    g.fillStyle = "#efe6d2";
    g.font = `700 18px "Noto Sans TC", sans-serif`;
    g.fillText(`相書分數 ${sb > 0 ? "+" : ""}${sb} → ${sa > 0 ? "+" : ""}${sa}`, pad, y);
    g.font = `400 15px "Noto Sans TC", sans-serif`;
    for (const r of changed) { y += 30; g.fillStyle = "#b9ae98"; g.fillText(`${r.name}：${r.b.short} → ${r.a.short}`, pad, y); }
    g.fillStyle = "#6f675a";
    g.font = `400 13px "Noto Sans TC", sans-serif`;
    g.fillText("純屬趣味。照片改了，天生的骨相不會跟著改。", pad, out.height - 20);
    const a = document.createElement("a");
    a.download = `變臉對照-${Date.now()}.png`;
    a.href = out.toDataURL("image/png");
    a.click();
  }

  // ---------- 筆刷 ----------
  function imgPt(e) {
    const r = D.canvas.getBoundingClientRect();
    const cx = (e.clientX - r.left) * (D.canvas.width / r.width), cy = (e.clientY - r.top) * (D.canvas.height / r.height);
    const v = st.view || editView();
    return { x: ed.x0 + (cx - v.ox) / v.s, y: ed.y0 + (cy - v.oy) / v.s };
  }
  function onDown(e) {
    if (!active() || st.mode !== "edit" || !st.tool || st.anim) return;
    D.canvas.setPointerCapture(e.pointerId);
    ed.save();
    st.pressing = true;
    st.last = imgPt(e);
    st.hover = st.last;
    D.canvas.style.cursor = "grabbing";
  }
  let lastTick = 0;
  function onMove(e) {
    if (!active() || st.mode !== "edit") return;
    const p = imgPt(e);
    st.hover = p;
    if (st.tool) D.canvas.style.cursor = st.pressing ? "grabbing" : "grab";
    if (!st.pressing || !st.last) return;
    if (st.tool === "push") {
      const r = brushR();
      let dx = p.x - st.last.x, dy = p.y - st.last.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.5) return;
      const n = Math.ceil(len / (r * 0.18));
      for (let i = 0; i < n; i++) {
        const cx = st.last.x + (dx * i) / n, cy = st.last.y + (dy * i) / n;
        ed.apply({ type: "push", cx, cy, rx: r, ry: r, vx: (dx / n) * 0.85, vy: (dy / n) * 0.85 });
      }
      const t = performance.now();
      if (root.Sound && t - lastTick > 70) { lastTick = t; Sound.tick(); }
    }
    st.last = p;
  }
  function brushScale() {
    const r = brushR();
    const k = st.tool === "bloat" ? 0.035 : -0.035;
    ed.apply({ type: "scale", cx: st.last.x, cy: st.last.y, rx: r, ry: r, kx: k, ky: k });
    const t = performance.now();
    if (root.Sound && t - lastTick > 120) { lastTick = t; Sound.tick(); }
  }
  function onUp() {
    if (!st.pressing) return;
    st.pressing = false;
    st.last = null;
    if (D && st.tool) D.canvas.style.cursor = "grab";
  }

  root.Morph = { mount, begin, matchGoal, createEditor, plan, animOps, sideEffects, STEPS, GOALS, FALLBACK, _st: st, get editor() { return ed; } };
})(window);
