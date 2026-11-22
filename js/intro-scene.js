/*
 * intro-scene.js：封面的隱藏場景
 * 封面暗色底下藏著一幅古代相書場景（百歲流年面相圖、十二宮羅盤、直排古籍原文、朱印、燈籠、水墨山）。
 * 滑鼠（或手指）經過「空白處」時，像拿燭火照亮一樣把場景照出來；移開後光會慢慢退去。
 * 全部用 canvas 程式畫，不需要外部圖片。
 */
(function (root) {
  const intro = document.getElementById("intro");
  if (!intro) return;
  const REDUCED = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const cv = document.createElement("canvas");
  cv.id = "intro-scene";
  cv.setAttribute("aria-hidden", "true");
  intro.insertBefore(cv, intro.firstChild);
  const ctx = cv.getContext("2d");

  const scene = document.createElement("canvas");   // 靜態場景（紙、圖、字、山）
  const compass = document.createElement("canvas"); // 會轉的羅盤，另外畫
  const light = document.createElement("canvas");   // 低解析度光照圖，記錄照過的地方
  const lctx = light.getContext("2d");
  const LS = 6; // 光照圖縮小倍率
  // 光照用數值格子記錄（canvas 的透明度有 8 位元進位問題，淡到最後會殘留一層薄影）
  let GW = 0, GH = 0, grid = null, img = null;

  let W = 0, H = 0, dpr = 1, layout = null;
  const INK = "rgba(38,24,14,";
  const CIN = "#a8281f";

  // ---------- 固定亂數，每次重畫長得一樣 ----------
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  function resize() {
    dpr = Math.min(1.5, root.devicePixelRatio || 1);
    W = intro.clientWidth || root.innerWidth;
    H = intro.clientHeight || root.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    GW = Math.ceil(W / LS); GH = Math.ceil(H / LS);
    light.width = GW; light.height = GH;
    grid = new Float32Array(GW * GH);
    img = lctx.createImageData(GW, GH);
    for (let i = 0; i < img.data.length; i += 4) { img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; }
    buildScene();
  }

  // ---------- 版面：避開中間的文字欄。橫向螢幕左臉右盤，直向螢幕上臉下盤 ----------
  function innerRect() {
    const el = intro.querySelector(".intro-inner");
    const ir = intro.getBoundingClientRect();
    const r = el ? el.getBoundingClientRect() : null;
    if (!r || !r.width) return { left: W * 0.32, right: W * 0.68, top: H * 0.2, bottom: H * 0.8, width: W * 0.36, height: H * 0.6 };
    return { left: r.left - ir.left, right: r.right - ir.left, top: r.top - ir.top, bottom: r.bottom - ir.top, width: r.width, height: r.height };
  }
  function makeLayout() {
    const inner = innerRect();
    const pad = 20;
    const leftW = inner.left - pad, rightX0 = inner.right + pad, rightW = W - rightX0;
    const fs = Math.max(13, Math.min(19, H / 42));
    if (Math.min(leftW, rightW) >= 230 && H >= 420) {
      const s = Math.max(150, Math.min(H * 0.6, (leftW - 110) / 1.05));
      const face = { x: leftW - 16 - 0.47 * s, y: H * 0.5, s, labels: -1 };
      const r = Math.min(H * 0.27, rightW * 0.42);
      const comp = { x: rightX0 + rightW / 2, y: H * 0.6, r };
      const colW = fs * 1.7;
      const n = Math.max(2, Math.min(5, Math.floor((rightW * 0.7) / colW)));
      const top = H * 0.06;
      const maxChars = Math.max(4, Math.min(12, Math.floor((comp.y - r - top - 24) / (fs * 1.15))));
      return { portrait: false, inner, face, comp, fs,
        quoteGroups: [{ x: comp.x + ((n - 1) / 2) * colW, y: top, n, dir: -1, maxChars }],
        lanternSpots: [[Math.max(36, leftW * 0.12), 0], [W - 40, 0]] };
    }
    // 直向或窄螢幕：臉在上、羅盤半露在下緣，古文貼左右兩邊
    const s = Math.min(W * 0.6, H * 0.3);
    const r = Math.min(W * 0.48, H * 0.26);
    return { portrait: true, inner, fs: Math.max(12, Math.min(16, W / 26)),
      face: { x: W * 0.5, y: Math.max(s * 0.68, inner.top * 0.5), s, labels: 0 },
      comp: { x: W * 0.5, y: H - r * 0.42, r },
      quoteGroups: [{ x: W - 18, y: H * 0.3, n: 1, dir: -1, maxChars: 12 }, { x: 18, y: H * 0.3, n: 1, dir: 1, maxChars: 12 }],
      lanternSpots: [[W * 0.1, 0], [W * 0.9, 0]] };
  }

  function buildScene() {
    seed = 7;
    layout = makeLayout();
    scene.width = cv.width; scene.height = cv.height;
    const c = scene.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    paper(c);
    mountains(c);
    quotes(c);
    faceChart(c, layout.face);
    lanterns(c);
    seals(c);
    centerFade(c);
    buildCompass();
  }

  // 文字欄後面把場景淡掉，照到中間時字還是清楚
  function centerFade(c) {
    const r = layout.inner;
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const rw = r.width / 2 + 50, rh = r.height / 2 + 40;
    c.save();
    c.globalCompositeOperation = "destination-out";
    c.translate(cx, cy);
    c.scale(rw, rh);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, "rgba(0,0,0,0.9)");
    g.addColorStop(0.7, "rgba(0,0,0,0.75)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }

  // ---------- 舊紙 ----------
  function paper(c) {
    const g = c.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.hypot(W, H) * 0.6);
    g.addColorStop(0, "#d9bd8a");
    g.addColorStop(0.6, "#bf9b64");
    g.addColorStop(1, "#8c6a3e");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    // 纖維與斑點
    const n = Math.round(W * H / 900);
    for (let i = 0; i < n; i++) {
      const x = rnd() * W, y = rnd() * H;
      c.fillStyle = rnd() < 0.5 ? "rgba(90,60,30,0.10)" : "rgba(255,240,210,0.10)";
      c.fillRect(x, y, 1 + rnd() * 2, 1);
    }
    for (let i = 0; i < 26; i++) {
      const x = rnd() * W, y = rnd() * H, r = 20 + rnd() * 90;
      const sg = c.createRadialGradient(x, y, 0, x, y, r);
      sg.addColorStop(0, "rgba(110,70,30,0.10)");
      sg.addColorStop(1, "rgba(110,70,30,0)");
      c.fillStyle = sg;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  // ---------- 水墨山：底部三層，越遠越淡 ----------
  function mountains(c) {
    const layers = [
      { base: 0.80, amp: 0.10, a: 0.16, seg: 5 },
      { base: 0.86, amp: 0.09, a: 0.28, seg: 7 },
      { base: 0.93, amp: 0.07, a: 0.45, seg: 9 },
    ];
    for (const L of layers) {
      const pts = [];
      const step = W / L.seg;
      for (let i = 0; i <= L.seg; i++) pts.push([i * step + (rnd() - 0.5) * step * 0.4, H * (L.base - rnd() * L.amp)]);
      c.beginPath();
      c.moveTo(0, H);
      c.lineTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        const mx = (x0 + x1) / 2, my = Math.min(y0, y1) - step * 0.12 * rnd();
        c.quadraticCurveTo(mx, my, x1, y1);
      }
      c.lineTo(W, H);
      c.closePath();
      const g = c.createLinearGradient(0, H * (L.base - L.amp), 0, H);
      g.addColorStop(0, INK + L.a + ")");
      g.addColorStop(1, INK + (L.a * 0.25) + ")");
      c.fillStyle = g;
      c.fill();
    }
    // 山腳的霧
    const fog = c.createLinearGradient(0, H * 0.82, 0, H);
    fog.addColorStop(0, "rgba(217,189,138,0)");
    fog.addColorStop(1, "rgba(217,189,138,0.35)");
    c.fillStyle = fog;
    c.fillRect(0, H * 0.82, W, H * 0.18);
  }

  // ---------- 直排古籍原文（取自 sources.js 已查證的段落） ----------
  function quotes(c) {
    const S = root.Sources && root.Sources.S;
    const keys = ["minggong", "sancai", "wufa", "beiyue", "caibo", "yintangGuang"];
    const texts = S ? keys.filter((k) => S[k]).map((k) => ({ t: S[k].text.replace(/……/g, "").slice(0, 22), b: S[k].book }))
                    : [{ t: "眉眼中央是命宮光明瑩淨學須通", b: "神相全編" }];
    const fs = layout.fs;
    const colW = fs * 1.7;
    const groups = layout.quoteGroups;
    let qi = 0;
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const gp of groups) {
      // 朱紅界欄
      c.strokeStyle = "rgba(168,40,31,0.35)";
      c.lineWidth = 1;
      const maxChars = gp.maxChars;
      const colH = fs * 1.15 * maxChars + fs;
      for (let i = 0; i <= gp.n; i++) {
        const x = gp.x + gp.dir * (i - 0.5) * colW;
        c.beginPath(); c.moveTo(x, gp.y - fs * 0.6); c.lineTo(x, gp.y + colH); c.stroke();
      }
      c.font = `500 ${fs}px "Noto Serif TC", serif`;
      for (let i = 0; i < gp.n; i++) {
        const q = texts[qi++ % texts.length];
        const x = gp.x + gp.dir * i * colW;
        const chars = Array.from(q.t).slice(0, maxChars);
        chars.forEach((ch, j) => {
          const y = gp.y + j * fs * 1.15;
          if ("，。、；：".includes(ch)) {
            c.fillStyle = "rgba(168,40,31,0.7)";
            c.fillText("、", x + fs * 0.35, y - fs * 0.3);
          } else {
            c.fillStyle = INK + (0.62 + rnd() * 0.25) + ")";
            c.fillText(ch, x, y);
          }
        });
      }
    }
  }

  // ---------- 百歲流年面相圖 ----------
  function faceChart(c, f) {
    const s = f.s, x0 = f.x, y0 = f.y;
    const P = (u, v) => [x0 + u * s, y0 + v * s]; // u: 左右（-0.5~0.5），v: 上下（-0.5~0.5）
    c.save();
    c.lineCap = "round"; c.lineJoin = "round";
    const stroke = (w, a) => { c.strokeStyle = INK + a + ")"; c.lineWidth = w; c.stroke(); };

    // 臉的輪廓
    c.beginPath();
    let p = P(0, -0.5); c.moveTo(...p);
    c.bezierCurveTo(...P(0.3, -0.5), ...P(0.36, -0.28), ...P(0.36, -0.06));
    c.bezierCurveTo(...P(0.36, 0.18), ...P(0.28, 0.38), ...P(0.12, 0.47));
    c.quadraticCurveTo(...P(0, 0.52), ...P(-0.12, 0.47));
    c.bezierCurveTo(...P(-0.28, 0.38), ...P(-0.36, 0.18), ...P(-0.36, -0.06));
    c.bezierCurveTo(...P(-0.36, -0.28), ...P(-0.3, -0.5), ...P(0, -0.5));
    stroke(Math.max(1.6, s * 0.007), 0.85);
    // 耳
    for (const k of [-1, 1]) {
      c.beginPath();
      c.moveTo(...P(0.36 * k, -0.1));
      c.bezierCurveTo(...P(0.46 * k, -0.14), ...P(0.47 * k, 0.1), ...P(0.36 * k, 0.14));
      stroke(Math.max(1.4, s * 0.006), 0.8);
      c.beginPath();
      c.moveTo(...P(0.385 * k, -0.06));
      c.quadraticCurveTo(...P(0.43 * k, 0.02), ...P(0.38 * k, 0.09));
      stroke(1, 0.45);
    }
    // 髮際
    c.beginPath();
    c.moveTo(...P(-0.3, -0.33));
    c.quadraticCurveTo(...P(0, -0.42), ...P(0.3, -0.33));
    stroke(1, 0.4);
    // 眉
    for (const k of [-1, 1]) {
      c.beginPath();
      c.moveTo(...P(0.05 * k, -0.12));
      c.quadraticCurveTo(...P(0.15 * k, -0.17), ...P(0.27 * k, -0.12));
      stroke(Math.max(2.4, s * 0.013), 0.8);
      // 眼
      c.beginPath();
      c.moveTo(...P(0.07 * k, -0.05));
      c.quadraticCurveTo(...P(0.16 * k, -0.1), ...P(0.25 * k, -0.05));
      c.quadraticCurveTo(...P(0.16 * k, -0.01), ...P(0.07 * k, -0.05));
      stroke(1.3, 0.8);
      c.beginPath();
      c.arc(...P(0.16 * k, -0.05), s * 0.018, 0, Math.PI * 2);
      c.fillStyle = INK + "0.75)"; c.fill();
    }
    // 鼻
    c.beginPath();
    c.moveTo(...P(-0.03, -0.06)); c.quadraticCurveTo(...P(-0.045, 0.06), ...P(-0.07, 0.13));
    c.moveTo(...P(0.03, -0.06)); c.quadraticCurveTo(...P(0.045, 0.06), ...P(0.07, 0.13));
    c.moveTo(...P(-0.07, 0.13)); c.quadraticCurveTo(...P(0, 0.18), ...P(0.07, 0.13));
    stroke(1.3, 0.75);
    // 口
    c.beginPath();
    c.moveTo(...P(-0.12, 0.27)); c.quadraticCurveTo(...P(0, 0.25), ...P(0.12, 0.27));
    stroke(1.6, 0.8);
    c.beginPath();
    c.moveTo(...P(-0.1, 0.28)); c.quadraticCurveTo(...P(0, 0.33), ...P(0.1, 0.28));
    stroke(1, 0.5);
    // 三庭虛線
    c.setLineDash([3, 5]);
    for (const v of [-0.33, -0.1, 0.15]) {
      c.beginPath(); c.moveTo(...P(-0.42, v)); c.lineTo(...P(0.42, v)); stroke(1, 0.25);
    }
    c.setLineDash([]);

    // 流年部位（年歲＋部位名），沿中線往下，左右交錯拉出引線
    const marks = [
      [15, "火星", 0, -0.47], [16, "天中", 0, -0.41], [19, "天庭", 0, -0.35], [22, "司空", 0, -0.29],
      [25, "中正", 0, -0.21], [28, "印堂", 0, -0.11], [41, "山根", 0, -0.04], [44, "年上", 0, 0.02],
      [45, "壽上", 0, 0.07], [48, "準頭", 0, 0.13], [51, "人中", 0, 0.2], [60, "水星", 0, 0.27],
      [61, "承漿", 0, 0.34], [71, "地閣", 0, 0.45],
    ];
    const fs = Math.max(10, s * 0.034);
    c.font = `500 ${fs}px "Noto Serif TC", serif`;
    c.textBaseline = "middle";
    marks.forEach(([age, name, u, v], i) => {
      const side = f.labels ? f.labels : (i % 2 ? 1 : -1);
      const [px, py] = P(u, v);
      c.beginPath(); c.arc(px, py, Math.max(1.6, s * 0.006), 0, Math.PI * 2);
      c.fillStyle = CIN; c.fill();
      const [lx] = P((f.labels ? 0.52 : 0.58) * side, v);
      c.beginPath(); c.moveTo(px + side * 4, py); c.lineTo(lx, py);
      c.strokeStyle = "rgba(168,40,31,0.35)"; c.lineWidth = 0.8; c.stroke();
      c.textAlign = side > 0 ? "left" : "right";
      c.fillStyle = CIN;
      c.fillText(String(age), lx + side * 4, py);
      const aw = c.measureText(String(age)).width;
      c.fillStyle = INK + "0.85)";
      c.fillText(name, lx + side * (8 + aw), py);
    });
    // 標題
    const tf = Math.max(14, s * 0.06);
    c.font = `900 ${tf}px "Noto Serif TC", serif`;
    c.textAlign = "center";
    c.fillStyle = INK + "0.85)";
    c.fillText("百歲流年圖", x0, y0 - s * 0.6);
    c.restore();
  }

  // ---------- 燈籠：左右上角 ----------
  function lanterns(c) {
    const sz = Math.max(26, Math.min(W, H) * 0.06);
    const spots = layout.lanternSpots;
    spots.forEach(([x, top], i) => {
      const y = top + sz * (1.6 + (i % 2) * 0.6);
      c.strokeStyle = INK + "0.7)"; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, y - sz * 0.75); c.stroke();
      // 燈身
      const g = c.createRadialGradient(x, y, sz * 0.1, x, y, sz);
      g.addColorStop(0, "#f2a24a");
      g.addColorStop(0.55, "#c43a22");
      g.addColorStop(1, "#7d1a12");
      c.fillStyle = g;
      c.beginPath(); c.ellipse(x, y, sz * 0.62, sz * 0.75, 0, 0, Math.PI * 2); c.fill();
      // 骨架
      c.strokeStyle = "rgba(90,20,10,0.55)"; c.lineWidth = 1;
      for (const k of [-0.6, -0.3, 0, 0.3, 0.6]) {
        c.beginPath(); c.ellipse(x, y, sz * 0.62 * Math.abs(k) + 0.5, sz * 0.75, 0, 0, Math.PI * 2); c.stroke();
      }
      // 上下蓋
      c.fillStyle = "#2a1a10";
      c.fillRect(x - sz * 0.32, y - sz * 0.82, sz * 0.64, sz * 0.12);
      c.fillRect(x - sz * 0.32, y + sz * 0.7, sz * 0.64, sz * 0.12);
      // 流蘇
      c.strokeStyle = "rgba(168,40,31,0.9)";
      for (let j = -3; j <= 3; j++) {
        c.beginPath(); c.moveTo(x + j * sz * 0.05, y + sz * 0.82); c.lineTo(x + j * sz * 0.06, y + sz * 1.3); c.stroke();
      }
      // 燈上的字
      c.font = `900 ${sz * 0.5}px "Noto Serif TC", serif`;
      c.fillStyle = "rgba(40,10,5,0.75)";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(["相", "命", "福"][i % 3], x, y + 1);
    });
  }

  // ---------- 朱印 ----------
  function seal(c, x, y, sz, chars, rot) {
    c.save();
    c.translate(x, y); c.rotate(rot);
    c.fillStyle = "rgba(168,40,31,0.82)";
    c.fillRect(-sz / 2, -sz / 2, sz, sz);
    // 斑駁：挖幾個小白點
    c.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 40; i++) {
      c.fillStyle = `rgba(0,0,0,${0.3 + rnd() * 0.5})`;
      c.fillRect(-sz / 2 + rnd() * sz, -sz / 2 + rnd() * sz, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    c.globalCompositeOperation = "source-over";
    c.fillStyle = "#e9d6b0";
    c.textAlign = "center"; c.textBaseline = "middle";
    if (chars.length === 4) {
      c.font = `900 ${sz * 0.38}px "Noto Serif TC", serif`;
      // 印文右上起，直讀
      c.fillText(chars[0], sz * 0.2, -sz * 0.2); c.fillText(chars[1], sz * 0.2, sz * 0.2);
      c.fillText(chars[2], -sz * 0.2, -sz * 0.2); c.fillText(chars[3], -sz * 0.2, sz * 0.2);
    } else {
      c.font = `900 ${sz * 0.42}px "Noto Serif TC", serif`;
      c.fillText(chars[0], 0, -sz * 0.21); c.fillText(chars[1], 0, sz * 0.21);
    }
    c.strokeStyle = "#e9d6b0"; c.lineWidth = Math.max(1, sz * 0.04);
    c.strokeRect(-sz * 0.42, -sz * 0.42, sz * 0.84, sz * 0.84);
    c.restore();
  }
  function seals(c) {
    const sz = Math.max(30, Math.min(W, H) * 0.055);
    const f = layout.face;
    seal(c, f.x + f.s * 0.42, f.y - f.s * 0.6, sz * 0.8, "神相", -0.06);
    if (!layout.portrait) {
      const g = layout.quoteGroups[0];
      const colW = layout.fs * 1.7;
      seal(c, g.x - (g.n - 0.2) * colW - sz * 0.3, g.y + g.maxChars * layout.fs * 1.15 - sz * 0.3, sz, "麻衣相法", 0.05);
      seal(c, W - sz * 1.1, H * 0.9, sz * 0.9, "面相", -0.04);
    } else {
      seal(c, W * 0.86, layout.face.y + layout.face.s * 0.5, sz * 0.85, "麻衣相法", 0.05);
    }
  }

  // ---------- 十二宮羅盤（另外畫，每幀旋轉） ----------
  function buildCompass() {
    const r = layout.comp.r;
    const size = Math.ceil(r * 2.2 * dpr);
    compass.width = compass.height = size;
    const c = compass.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const o = size / dpr / 2;
    c.translate(o, o);
    c.lineCap = "round";
    const ring = (rr, w, a, col) => { c.beginPath(); c.arc(0, 0, rr, 0, Math.PI * 2); c.strokeStyle = (col || INK) + a + ")"; c.lineWidth = w; c.stroke(); };
    // 盤面底色
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, "rgba(232,205,150,0.55)");
    g.addColorStop(1, "rgba(160,120,70,0.35)");
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill();
    ring(r, 2.2, 0.85); ring(r * 0.97, 0.8, 0.5);
    ring(r * 0.78, 1.2, 0.7); ring(r * 0.56, 1.2, 0.7); ring(r * 0.34, 1.2, 0.7); ring(r * 0.14, 1, 0.6);

    c.textAlign = "center"; c.textBaseline = "middle";
    // 外圈：十二宮
    const gong = ["命宮", "財帛", "兄弟", "田宅", "男女", "奴僕", "妻妾", "疾厄", "遷移", "官祿", "福德", "相貌"];
    const f1 = r * 0.085;
    c.font = `700 ${f1}px "Noto Serif TC", serif`;
    gong.forEach((name, i) => {
      const a = (i / 12) * Math.PI * 2;
      c.save(); c.rotate(a + Math.PI / 12);
      c.fillStyle = i === 0 ? CIN : INK + "0.85)";
      c.fillText(name[0], 0, -r * 0.92);
      c.fillText(name[1], 0, -r * 0.83);
      c.restore();
      c.save(); c.rotate(a);
      c.strokeStyle = INK + "0.5)"; c.lineWidth = 0.8;
      c.beginPath(); c.moveTo(0, -r * 0.78); c.lineTo(0, -r * 0.97); c.stroke();
      c.restore();
    });
    // 中圈：十天干
    const gan = "甲乙丙丁戊己庚辛壬癸";
    const f2 = r * 0.09;
    c.font = `700 ${f2}px "Noto Serif TC", serif`;
    Array.from(gan).forEach((ch, i) => {
      const a = (i / 10) * Math.PI * 2;
      c.save(); c.rotate(a);
      c.fillStyle = INK + "0.8)";
      c.fillText(ch, 0, -r * 0.67);
      c.strokeStyle = INK + "0.35)"; c.lineWidth = 0.8;
      c.rotate(Math.PI / 10);
      c.beginPath(); c.moveTo(0, -r * 0.56); c.lineTo(0, -r * 0.78); c.stroke();
      c.restore();
    });
    // 內圈：八卦（先天，乾上）陽爻整條、陰爻斷開
    const gua = [[1, 1, 1], [0, 1, 1], [1, 0, 1], [0, 0, 1], [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]];
    gua.forEach((lines, i) => {
      const a = (i / 8) * Math.PI * 2;
      c.save(); c.rotate(a);
      const bw = r * 0.16, bh = r * 0.028, gap = r * 0.05;
      lines.forEach((yang, j) => {
        const y = -r * 0.38 - j * gap;
        c.fillStyle = INK + "0.85)";
        if (yang) c.fillRect(-bw / 2, y - bh / 2, bw, bh);
        else { c.fillRect(-bw / 2, y - bh / 2, bw * 0.42, bh); c.fillRect(bw * 0.08, y - bh / 2, bw * 0.42, bh); }
      });
      c.restore();
    });
    // 中心：太極
    const tr = r * 0.12;
    c.fillStyle = INK + "0.85)";
    c.beginPath(); c.arc(0, 0, tr, -Math.PI / 2, Math.PI / 2); c.arc(0, tr / 2, tr / 2, Math.PI / 2, -Math.PI / 2, true); c.arc(0, -tr / 2, tr / 2, Math.PI / 2, -Math.PI / 2); c.fill();
    c.fillStyle = "rgba(232,205,150,0.9)";
    c.beginPath(); c.arc(0, -tr / 2, tr * 0.14, 0, Math.PI * 2); c.fill();
    c.fillStyle = INK + "0.85)";
    c.beginPath(); c.arc(0, tr / 2, tr * 0.14, 0, Math.PI * 2); c.fill();
    ring(tr, 1, 0.8);
  }

  // ---------- 光源 ----------
  const pt = { x: -999, y: -999, px: null, py: null, on: false, t: 0 };
  let energy = 0;      // 畫面上還有沒有光，沒有就不畫
  let running = false;

  function isBlank(t) {
    return t === intro || t === cv || (t && t.classList && t.classList.contains("intro-inner"));
  }
  function onMove(e) {
    if (intro.hidden) return;
    const r = intro.getBoundingClientRect();
    pt.x = e.clientX - r.left; pt.y = e.clientY - r.top;
    pt.on = isBlank(e.target);
    pt.t = performance.now();
    if (!running) start();
  }
  root.addEventListener("pointermove", onMove, { passive: true });
  root.addEventListener("pointerdown", onMove, { passive: true });
  intro.addEventListener("pointerleave", () => { pt.on = false; pt.px = null; });
  root.addEventListener("pointerup", (e) => { if (e.pointerType === "touch") { pt.on = false; pt.px = null; } });

  function addLight(x, y, rad, amt) {
    const lx = x / LS, ly = y / LS, lr = rad / LS, lr2 = lr * lr;
    const i0 = Math.max(0, Math.floor(lx - lr)), i1 = Math.min(GW - 1, Math.ceil(lx + lr));
    const j0 = Math.max(0, Math.floor(ly - lr)), j1 = Math.min(GH - 1, Math.ceil(ly + lr));
    for (let j = j0; j <= j1; j++) {
      const dy = j - ly;
      for (let i = i0; i <= i1; i++) {
        const dx = i - lx;
        const d2 = (dx * dx + dy * dy) / lr2;
        if (d2 >= 1) continue;
        const f = (1 - d2) * (1 - d2) * amt;
        const k = j * GW + i;
        grid[k] += f * (1 - grid[k]);
      }
    }
  }
  // 每幀退光，回傳畫面上最亮的值
  function decayAndUpload() {
    let max = 0;
    const d = img.data;
    for (let k = 0; k < grid.length; k++) {
      let v = grid[k];
      if (v > 0) {
        v = v * 0.982 - 0.002;
        if (v < 0) v = 0;
        grid[k] = v;
        if (v > max) max = v;
      }
      d[k * 4 + 3] = v * v * (3 - 2 * v) * 255;
    }
    lctx.putImageData(img, 0, 0);
    return max;
  }

  function start() { running = true; requestAnimationFrame(frame); }

  function frame(now) {
    if (intro.hidden || intro.classList.contains("leaving")) { running = false; return; }
    const flick = root.FlameCursor && root.FlameCursor.enabled ? root.FlameCursor.flicker : 0.9 + 0.1 * Math.sin(now / 70);
    const rad = Math.max(130, Math.min(W, H) * 0.24) * (0.94 + 0.06 * flick);
    if (pt.on && now - pt.t < 4000) {
      // 快速移動時沿路補光，尾巴才連續
      if (pt.px != null) {
        const d = Math.hypot(pt.x - pt.px, pt.y - pt.py);
        const steps = Math.min(20, Math.floor(d / (rad * 0.25)));
        for (let i = 1; i <= steps; i++) {
          const k = i / (steps + 1);
          addLight(pt.px + (pt.x - pt.px) * k, pt.py + (pt.y - pt.py) * k, rad * 0.8, 0.3);
        }
      }
      addLight(pt.x, pt.y, rad, 0.2 * flick);
      pt.px = pt.x; pt.py = pt.y;
    } else {
      pt.px = null;
    }
    energy = decayAndUpload();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (energy <= 0) {
      if (now - pt.t > 6000) { running = false; return; }
      requestAnimationFrame(frame);
      return;
    }
    // 場景
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(scene, 0, 0);
    const { x, y, r } = layout.comp;
    const ang = REDUCED ? 0 : now / 26000;
    ctx.save();
    ctx.translate(x * dpr, y * dpr);
    ctx.rotate(ang);
    ctx.drawImage(compass, -compass.width / 2, -compass.height / 2);
    ctx.restore();
    // 只留下被照到的地方
    ctx.globalCompositeOperation = "destination-in";
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(light, 0, 0, light.width, light.height, 0, 0, light.width * LS * dpr, light.height * LS * dpr);
    // 燭光的暖色
    ctx.globalCompositeOperation = "source-atop";
    const gx = pt.x * dpr, gy = pt.y * dpr;
    const wg = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad * dpr * 1.2);
    wg.addColorStop(0, `rgba(255,190,110,${pt.on ? 0.22 * flick : 0})`);
    wg.addColorStop(1, "rgba(120,40,10,0.25)");
    ctx.fillStyle = wg;
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.globalCompositeOperation = "source-over";
    requestAnimationFrame(frame);
  }

  root.addEventListener("resize", () => { if (!intro.hidden) resize(); });
  // 字型載入後重畫一次，避免先用預設字型畫好
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (W) buildScene(); });
  resize();

  root.IntroScene = { rebuild: resize, _light: (x, y) => { pt.x = x; pt.y = y; pt.on = true; pt.t = performance.now(); if (!running) start(); } };
})(window);
