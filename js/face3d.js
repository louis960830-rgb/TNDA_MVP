/*
 * face3d.js：封面的 3D 臉（WebGL，素色材質）
 * - 沒開鏡頭時顯示一張預設臉，會輕輕擺動、偶爾眨眼。
 * - 開鏡頭後，用 MediaPipe 的 468 個臉部點即時重建：五官長相、表情（張嘴、微笑、挑眉、眨眼）都跟著使用者。
 *   頭部轉向會先扣掉，所以臉的方向只由使用者拖曳決定。
 * - 滑鼠或手指拖曳可以轉動，放開後有慣性；雙擊回正。
 */
(function (root) {
  const D = root.FACE3D_DATA;
  if (!D) return;
  const NB = 468;

  // ---------- 小工具 ----------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const nrm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function rotYX(yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // R = Rx(pitch) * Ry(yaw)，欄優先
    return [cy, sp * sy, -cp * sy, 0, 0, cp, sp, 0, sy, -sp * cy, cp * cy, 0, 0, 0, 0, 1];
  }

  const VS = `
    attribute vec3 aPos; attribute vec3 aNor; attribute vec3 aCol;
    uniform mat4 uProj; uniform mat4 uRot; uniform float uDist; uniform mediump float uFlip; uniform float uPt;
    varying vec3 vN; varying vec3 vCol; varying vec3 vV;
    void main() {
      gl_PointSize = uPt;
      vec4 p = uRot * vec4(aPos, 1.0);
      vN = mat3(uRot) * aNor * uFlip;
      vCol = aCol;
      vec4 v = vec4(p.xyz - vec3(0.0, 0.0, uDist), 1.0);
      vV = -v.xyz;
      gl_Position = uProj * v;
    }`;
  const FS = `
    precision mediump float;
    varying vec3 vN; varying vec3 vCol; varying vec3 vV;
    uniform float uFlip;
    uniform float uMono;
    uniform float uMode;      // 0 面、1 線、2 點
    uniform vec4 uLineCol;
    void main() {
      if (uMode > 1.5) {
        vec2 d = gl_PointCoord - vec2(0.5);
        if (dot(d, d) > 0.25) discard;
        gl_FragColor = uLineCol;
        return;
      }
      if (uMode > 0.5) { gl_FragColor = uLineCol; return; }
      bool front = (uFlip > 0.0) ? gl_FrontFacing : !gl_FrontFacing;
      vec3 n = normalize(vN);
      vec3 base = vCol;
      if (!front) { n = -n; base *= 0.3; }
      vec3 V = normalize(vV);
      vec3 key = normalize(vec3(-0.45, 0.55, 0.75));
      vec3 fill = normalize(vec3(0.75, -0.1, 0.45));
      float k = max(dot(n, key), 0.0);
      float f = max(dot(n, fill), 0.0);
      float rim = pow(1.0 - max(dot(n, V), 0.0), 2.6);
      vec3 h = normalize(key + V);
      float spec = pow(max(dot(n, h), 0.0), 28.0) * 0.12;
      if (!front) { rim *= 0.15; spec = 0.0; }
      vec3 c = base * (0.26 + 0.78 * k + 0.22 * f * vec3(1.0, 0.92, 0.8)) + vec3(0.95, 0.72, 0.42) * rim * 0.42 + spec;
      c = pow(c, vec3(0.95));
      // 量測圖版：紙色的面，只留很淡的明暗，線與點另外畫
      if (uMono > 1.5) {
        float lum = dot(vCol, vec3(0.3, 0.59, 0.11));
        vec3 paperC = vec3(0.945, 0.93, 0.894);
        float l = 0.7 + 0.3 * k + 0.06 * f;
        c = mix(vec3(0.07, 0.06, 0.05), paperC * l, smoothstep(0.03, 0.85, lum));
        gl_FragColor = vec4(c, 1.0);
        return;
      }
      // 墨色版：轉成高反差的黑白，加一點紙張顆粒，像印在紙上的石膏像
      if (uMono > 0.5) {
        float g = dot(c, vec3(0.3, 0.59, 0.11));
        g = smoothstep(0.12, 1.0, g);
        g = pow(g, 1.85) * 0.95;
        float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        g += grain * 0.07;
        c = vec3(g) * vec3(1.0, 0.985, 0.955);
      }
      gl_FragColor = vec4(c, 1.0);
    }`;

  function create(canvas, { onExpression, onFrame, mono = false, style = "shaded" } = {}) {
    const ink = style === "ink";
    const gl = canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: false });
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const loc = (n) => gl.getAttribLocation(prog, n), uni = (n) => gl.getUniformLocation(prog, n);

    // 頂點：468 個臉部點 + 兩眼與嘴巴內側的填色（中心點 + 輪廓複本）
    const fills = [
      { ids: D.EYE_A, rim: [0.17, 0.14, 0.12], core: [0.04, 0.032, 0.028], centerOf: 468 },
      { ids: D.EYE_B, rim: [0.17, 0.14, 0.12], core: [0.04, 0.032, 0.028], centerOf: 473 },
      { ids: D.MOUTH, rim: [0.30, 0.12, 0.10], core: [0.05, 0.02, 0.02], centerOf: null },
    ];
    if (ink) {
      // 量測圖版：眼白是紙色，瞳孔另外畫
      fills[0].rim = fills[1].rim = [0.97, 0.96, 0.93];
      fills[0].core = fills[1].core = [0.97, 0.96, 0.93];
      fills[2].rim = [0.06, 0.05, 0.05]; fills[2].core = [0.02, 0.02, 0.02];   // 張嘴時看得到深色的口腔
    }
    let nv = NB;
    for (const f of fills) { f.start = nv; nv += 1 + f.ids.length; }
    // 量測圖版的長相細節：眉毛（深灰帶）、嘴唇（中灰帶）、瞳孔（墨點），讓臉比較像本人、說話時看得出嘴型
    const strips = ink ? [
      { top: [70, 63, 105, 66, 107], bot: [46, 53, 52, 65, 55], col: [0.2, 0.19, 0.18], lift: 0.012 },
      { top: [300, 293, 334, 296, 336], bot: [276, 283, 282, 295, 285], col: [0.2, 0.19, 0.18], lift: 0.012 },
      { top: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291], bot: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], col: [0.55, 0.53, 0.5], lift: 0.006 },
      { top: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291], bot: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308], col: [0.55, 0.53, 0.5], lift: 0.006 },
    ] : [];
    for (const st of strips) { st.start = nv; nv += st.top.length * 2; }
    const IRIS_N = 18;
    const irises = ink ? [
      { eye: D.EYE_A, up: 159, lo: 145, inner: 133, outer: 33, k: 0 },
      { eye: D.EYE_B, up: 386, lo: 374, inner: 362, outer: 263, k: 1 },
    ] : [];
    for (const ir of irises) { ir.start = nv; nv += 1 + IRIS_N; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const SKIN = [0.86, 0.80, 0.71];
    for (let i = 0; i < NB; i++) col.set(SKIN, i * 3);
    for (const f of fills) {
      col.set(f.core, f.start * 3);
      f.ids.forEach((_, k) => col.set(f.rim, (f.start + 1 + k) * 3));
    }
    for (const st of strips) for (let j = 0; j < st.top.length * 2; j++) col.set(st.col, (st.start + j) * 3);
    for (const ir of irises) for (let j = 0; j <= IRIS_N; j++) col.set(j ? [0.08, 0.07, 0.06] : [0.02, 0.02, 0.02], (ir.start + j) * 3);
    const idx = [];
    for (const v of D.TRI) idx.push(v);
    for (const st of strips) {
      const n = st.top.length;
      for (let j = 0; j < n - 1; j++) {
        const t0 = st.start + j, t1 = st.start + j + 1, b0 = st.start + n + j, b1 = st.start + n + j + 1;
        idx.push(t0, b0, t1, t1, b0, b1);
      }
    }
    for (const ir of irises) for (let j = 0; j < IRIS_N; j++) idx.push(ir.start, ir.start + 1 + j, ir.start + 1 + ((j + 1) % IRIS_N));
    // 填色的三角形方向要和臉皮一致（用預設臉判斷：正面朝 +z）
    const dp = (i) => [D.DEF[i * 3], D.DEF[i * 3 + 1], D.DEF[i * 3 + 2]];
    for (const f of fills) {
      const n = f.ids.length;
      let c = [0, 0, 0];
      for (const i of f.ids) { const q = dp(i); c[0] += q[0] / n; c[1] += q[1] / n; c[2] += q[2] / n; }
      let zsum = 0;
      for (let k = 0; k < n; k++) zsum += cross(sub(dp(f.ids[k]), c), sub(dp(f.ids[(k + 1) % n]), c))[2];
      const rev = zsum < 0;
      for (let k = 0; k < n; k++) {
        const a = f.start + 1 + k, b = f.start + 1 + ((k + 1) % n);
        if (rev) idx.push(f.start, b, a); else idx.push(f.start, a, b);
      }
    }
    const ntri = D.TRI.length / 3;

    const mk = (data, name, size) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      const l = loc(name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0);
      return b;
    };
    const bPos = mk(pos, "aPos", 3), bNor = mk(nor, "aNor", 3);
    mk(col, "aCol", 3);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // 量測圖版：網格的邊（不重複）與重點部位
    const edgeSet = new Set(), edges = [];
    for (let t = 0; t < D.TRI.length; t += 3) {
      const tri = [D.TRI[t], D.TRI[t + 1], D.TRI[t + 2]];
      for (let k = 0; k < 3; k++) {
        const a = Math.min(tri[k], tri[(k + 1) % 3]), b = Math.max(tri[k], tri[(k + 1) % 3]);
        const key = a * 1000 + b;
        if (!edgeSet.has(key)) { edgeSet.add(key); edges.push(a, b); }
      }
    }
    const eb = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(edges), gl.STATIC_DRAW);
    const hb = gl.createBuffer(), hpb = gl.createBuffer();
    let hiEdges = 0, hiPts = 0, hiAmt = 0, hiTarget = 0;
    function setHighlight(ids) {
      const set = new Set(ids || []);
      const he = [];
      for (let k = 0; k < edges.length; k += 2) if (set.has(edges[k]) && set.has(edges[k + 1])) he.push(edges[k], edges[k + 1]);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, hb);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(he.length ? he : [0, 0]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, hpb);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(set.size ? [...set] : [0]), gl.STATIC_DRAW);
      hiEdges = he.length; hiPts = set.size; hiTarget = set.size ? 1 : 0;
      if (set.size) hiAmt = 0;
    }

    // ---------- 形狀 ----------
    const def = [];
    for (let i = 0; i < NB; i++) def.push([D.DEF[i * 3], D.DEF[i * 3 + 1], D.DEF[i * 3 + 2]]);
    let live = false, lastLiveAt = 0, iris = null;

    // 用不會隨表情動的點（眼角、鼻樑）當基準：張嘴時下巴往下，整張臉不會跟著縮放或位移，嘴型才看得出來
    const RIGID = [33, 133, 263, 362, 168, 6, 197];
    const rigidCenter = (pts) => { const c = [0, 0, 0]; for (const i of RIGID) { c[0] += pts[i][0]; c[1] += pts[i][1]; c[2] += pts[i][2]; } return c.map((v) => v / RIGID.length); };
    let SCALE = 1, OFF = [0, 0, 0];
    function normParams(pts) {
      return { c: rigidCenter(pts), s: SCALE / (len(sub(pts[263], pts[33])) || 1) };
    }
    function applyNorm(p, P) { return [(p[0] - P.c[0]) * P.s - OFF[0], (p[1] - P.c[1]) * P.s - OFF[1], (p[2] - P.c[2]) * P.s - OFF[2]]; }
    function normalizeLocal(pts) { const P = normParams(pts); return pts.map((p) => applyNorm(p, P)); }
    {
      // 大小與位置對齊原本的預設臉（額頭到下巴 2.3、置中）
      SCALE = 2.3 * len(sub(def[263], def[33])) / (len(sub(def[10], def[152])) || 1);
      const n = normalizeLocal(def);
      const m = [0, 0, 0];
      for (const p of n) { m[0] += p[0] / NB; m[1] += p[1] / NB; m[2] += p[2] / NB; }
      OFF = m;
    }
    const target = normalizeLocal(def);   // 要顯示的形狀（局部座標）
    const cur = target.map((p) => p.slice());

    /** 鏡頭資料：lm 為 0–1 的影像座標（已鏡像），W、H 為影像尺寸 */
    function setLandmarks(lm, W, H) {
      if (!lm || lm.length < NB) return;
      const P = (i) => [lm[i].x * W, lm[i].y * H, lm[i].z * W * 1.35];   // MediaPipe 的深度偏扁，拉深一點立體感才像
      const pts = [];
      for (let i = 0; i < NB; i++) pts.push(P(i));
      let c = [0, 0, 0];
      for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
      c = c.map((v) => v / NB);
      // 臉的座標系：x 從一眼外角到另一眼外角，y 從下巴到額頭，z 朝外；扣掉頭部轉向
      let x = nrm(sub(pts[263], pts[33]));
      const up = sub(pts[10], pts[4]);   // 額頭到鼻頭：不受張嘴影響
      let y = nrm(sub(up, x.map((v) => v * dot(up, x))));
      let z = cross(x, y);
      if (dot(sub(pts[1], c), z) < 0) { x = x.map((v) => -v); z = z.map((v) => -v); }
      const local = pts.map((p) => { const d = sub(p, c); return [dot(d, x), dot(d, y), dot(d, z)]; });
      const NP = normParams(local);
      for (let i = 0; i < NB; i++) target[i] = applyNorm(local[i], NP);
      // 瞳孔（有的話）：中心與半徑
      if (lm.length >= 478) {
        const toL = (i) => { const d = sub(P(i), c); return applyNorm([dot(d, x), dot(d, y), dot(d, z)], NP); };
        iris = [[468, 469, 470, 471, 472], [473, 474, 475, 476, 477]].map(([ci, ...ring]) => {
          const cc = toL(ci);
          let r = 0;
          for (const q of ring) { const p = toL(q); r += Math.hypot(p[0] - cc[0], p[1] - cc[1]) / ring.length; }
          cc.r = r;
          return cc;
        });
      }
      live = true;
      lastLiveAt = performance.now();
    }
    function clearLive() {
      live = false; iris = null;
      const d = normalizeLocal(def);
      for (let i = 0; i < NB; i++) target[i] = d[i];
    }

    // ---------- 表情判讀（給畫面上的文字） ----------
    let browBase = null, browN = 0, lastExpr = "";
    function expression() {
      const g = (i) => cur[i];
      const dd = (a, b) => len(sub(g(a), g(b)));
      const mw = dd(61, 291) || 1;
      const open = dd(13, 14) / mw;
      const smile = (((g(61)[1] + g(291)[1]) / 2) - ((g(13)[1] + g(14)[1]) / 2)) / mw;
      const eyeW = (dd(33, 133) + dd(263, 362)) / 2 || 1;
      const eA = dd(159, 145) / dd(33, 133), eB = dd(386, 374) / dd(263, 362);
      const brow = (dd(105, 159) + dd(334, 386)) / 2 / eyeW;
      if (browN < 40) { browBase = browBase == null ? brow : browBase * 0.92 + brow * 0.08; browN++; }
      else browBase = Math.min(browBase * 0.998 + brow * 0.002, browBase + 0.001);
      const L = [];
      if (open > 0.32) L.push("張嘴");
      if (smile > 0.07) L.push("微笑");
      else if (smile < -0.05 && open < 0.2) L.push("嘴角下垂");
      if (browN >= 40 && brow > browBase * 1.14) L.push("挑眉");
      if (eA < 0.11 && eB < 0.11) L.push("閉眼");
      else if (eA < 0.11 || eB < 0.11) L.push("眨一隻眼");
      const s = L.join("・");
      if (s !== lastExpr) { lastExpr = s; onExpression && onExpression(L); }
    }

    // ---------- 互動：拖曳轉動 ----------
    let yaw = 0.35, pitch = -0.05, vy = 0, vp = 0, dragging = false, lastX = 0, lastY = 0, lastInput = -1e9;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", (e) => {
      dragging = true; lastX = e.clientX; lastY = e.clientY; vy = vp = 0;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
      lastInput = performance.now();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging) { canvas.style.cursor = "grab"; return; }
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      vy = dx * 0.012; vp = dy * 0.01;
      yaw += vy; pitch += vp;
      lastInput = performance.now();
      if (root.Sound && Math.abs(dx) > 6 && Math.random() < 0.25) root.Sound.tick();
    });
    const end = () => { dragging = false; canvas.style.cursor = "grab"; lastInput = performance.now(); };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("dblclick", () => { vy = vp = 0; lastInput = -1e9; });

    // ---------- 繪製 ----------
    let W = 0, H = 0, raf = 0, running = true, blinkAt = performance.now() + 2500;
    let lastRot = null, lastProj = null;
    /** 某個臉部點目前在畫布上的位置（CSS 像素）；facing：這一點是否朝向觀看者 */
    function project(i) {
      if (!lastRot || !cur[i]) return null;
      const p = cur[i], R = lastRot, P = lastProj;
      const x = R[0] * p[0] + R[4] * p[1] + R[8] * p[2];
      const y = R[1] * p[0] + R[5] * p[1] + R[9] * p[2];
      const z = R[2] * p[0] + R[6] * p[1] + R[10] * p[2] - 5.6;
      const cx = P[0] * x, cy = P[5] * y, cw = -z;
      // 用版面尺寸（不含 CSS 縮放）：臉縮到右欄時，墨線和標註才會對齊
      const r = { width: canvas.clientWidth, height: canvas.clientHeight };
      const n = [nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]];
      const nz = R[2] * n[0] + R[6] * n[1] + R[10] * n[2];
      const fl = nor[151 * 3 + 2] >= 0 ? 1 : -1;
      return { x: (cx / cw * 0.5 + 0.5) * r.width, y: (0.5 - cy / cw * 0.5) * r.height, facing: nz * fl > -0.05 };
    }
    function resize() {
      const dpr = Math.min(2, root.devicePixelRatio || 1);
      const r = canvas.getBoundingClientRect();
      W = Math.max(2, Math.round(r.width * dpr)); H = Math.max(2, Math.round(r.height * dpr));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      gl.viewport(0, 0, W, H);
    }
    if (root.ResizeObserver) new ResizeObserver(resize).observe(canvas);
    resize();

    function computeNormals() {
      nor.fill(0);
      for (let t = 0; t < ntri; t++) {
        const a = D.TRI[t * 3], b = D.TRI[t * 3 + 1], c = D.TRI[t * 3 + 2];
        const n = cross(sub(cur[b], cur[a]), sub(cur[c], cur[a]));
        for (const v of [a, b, c]) { nor[v * 3] += n[0]; nor[v * 3 + 1] += n[1]; nor[v * 3 + 2] += n[2]; }
      }
      for (let i = 0; i < NB; i++) {
        const n = nrm([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]]);
        nor[i * 3] = n[0]; nor[i * 3 + 1] = n[1]; nor[i * 3 + 2] = n[2];
      }
      // 眼睛、嘴巴的填色用輪廓的平均法向
      for (const f of fills) {
        let n = [0, 0, 0];
        for (const i of f.ids) { n[0] += nor[i * 3]; n[1] += nor[i * 3 + 1]; n[2] += nor[i * 3 + 2]; }
        n = nrm(n);
        for (let k = 0; k <= f.ids.length; k++) nor.set(n, (f.start + k) * 3);
      }
    }

    function frame(now) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (canvas.offsetParent === null) return; // 封面收起來後不畫
      if (live && now - lastLiveAt > 1500) clearLive(); // 鏡頭沒抓到臉一陣子，回到預設臉
      // 平滑地朝目標形狀移動
      const k = live ? 1 : 0.12;   // 鏡頭模式直接跟上，不做平滑
      for (let i = 0; i < NB; i++) {
        const c = cur[i], t = target[i];
        c[0] += (t[0] - c[0]) * k; c[1] += (t[1] - c[1]) * k; c[2] += (t[2] - c[2]) * k;
      }
      // 預設臉偶爾眨眼
      if (!live) {
        const bt = (now - blinkAt) / 170;
        if (bt > 2) blinkAt = now + 2600 + Math.random() * 2500;
        else if (bt > 0) {
          const b = Math.sin(Math.min(1, bt / 2) * Math.PI);
          for (const pairs of [D.LID_A, D.LID_B]) for (const [u, l] of pairs) {
            const U = cur[u], Lw = cur[l];
            for (let j = 0; j < 3; j++) U[j] += (Lw[j] - U[j]) * b * 0.85;
          }
        }
      }
      for (let i = 0; i < NB; i++) pos.set(cur[i], i * 3);
      for (const f of fills) {
        let c = [0, 0, 0];
        for (const i of f.ids) { c[0] += cur[i][0]; c[1] += cur[i][1]; c[2] += cur[i][2]; }
        c = c.map((v) => v / f.ids.length);
        if (f.centerOf && iris) {
          const ir = iris[f.centerOf === 468 ? 0 : 1];
          c = [ir[0], ir[1], c[2] - 0.01];
        } else c[2] -= 0.04; // 中心稍微往內凹
        pos.set(c, f.start * 3);
        f.ids.forEach((i, kk) => pos.set([cur[i][0], cur[i][1], cur[i][2] - 0.004], (f.start + 1 + kk) * 3));
      }
      computeNormals();
      // 眉毛、嘴唇帶：複製對應點的位置，往外推一點避免和臉皮重疊
      const fl0 = nor[151 * 3 + 2] >= 0 ? 1 : -1;
      for (const st of strips) {
        const n = st.top.length, lift = st.lift * fl0;
        st.top.concat(st.bot).forEach((i, j) => {
          const q = cur[i];
          pos.set([q[0] + nor[i * 3] * lift, q[1] + nor[i * 3 + 1] * lift, q[2] + nor[i * 3 + 2] * lift], (st.start + j) * 3);
          nor.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]], (st.start + j) * 3);
        });
        void n;
      }
      // 瞳孔：圓盤，閉眼時跟著眼皮壓扁
      for (const ir of irises) {
        let cx = 0, cy = 0, cz = 0;
        for (const i of ir.eye) { cx += cur[i][0]; cy += cur[i][1]; cz += cur[i][2]; }
        cx /= ir.eye.length; cy /= ir.eye.length; cz /= ir.eye.length;
        const ew = len(sub(cur[ir.outer], cur[ir.inner]));
        let r = ew * 0.21;
        if (iris && iris[ir.k]) { cx = iris[ir.k][0]; cy = iris[ir.k][1]; r = Math.min(ew * 0.3, iris[ir.k].r || r); }
        const top = cur[ir.up][1], bot = cur[ir.lo][1];
        const gap = Math.max(0, top - bot);
        const ry = Math.min(r, gap * 0.5);
        const my = Math.min(top - ry, Math.max(bot + ry, cy));
        const z = cz + 0.03;
        const nn = [nor[ir.up * 3], nor[ir.up * 3 + 1], nor[ir.up * 3 + 2]];
        pos.set([cx, my, z], ir.start * 3); nor.set(nn, ir.start * 3);
        for (let j = 0; j < IRIS_N; j++) {
          const a = (j / IRIS_N) * Math.PI * 2;
          pos.set([cx + Math.cos(a) * r, my + Math.sin(a) * ry, z], (ir.start + 1 + j) * 3);
          nor.set(nn, (ir.start + 1 + j) * 3);
        }
      }
      // 方向：正面的法向應該朝外，網格被鏡像時翻轉
      const flip = nor[151 * 3 + 2] >= 0 ? 1 : -1;
      if (live) expression();

      // 轉動：拖曳後有慣性；一段時間沒動就回到輕輕擺動
      if (!dragging) {
        yaw += vy; pitch += vp; vy *= 0.94; vp *= 0.94;
        const idle = Math.min(1, Math.max(0, (now - lastInput - 2500) / 2500));
        if (idle > 0) {
          const ty = 0.38 * Math.sin(now / 2600), tp = -0.04 + 0.07 * Math.sin(now / 3700);
          yaw += (ty - yaw) * 0.02 * idle; pitch += (tp - pitch) * 0.02 * idle;
        }
      }
      yaw = Math.max(-1.35, Math.min(1.35, yaw));
      pitch = Math.max(-0.7, Math.min(0.7, pitch));

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
      gl.bindBuffer(gl.ARRAY_BUFFER, bNor); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nor);
      gl.uniformMatrix4fv(uni("uProj"), false, perspective(0.55, W / H, 0.1, 50));
      gl.uniformMatrix4fv(uni("uRot"), false, rotYX(yaw, pitch));
      gl.uniform1f(uni("uDist"), 5.6);
      gl.uniform1f(uni("uFlip"), flip);
      gl.uniform1f(uni("uMono"), ink ? 2 : mono ? 1 : 0);
      gl.uniform1f(uni("uMode"), 0);
      gl.uniform1f(uni("uPt"), 1);
      const dpr = Math.min(2, root.devicePixelRatio || 1);
      if (ink) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2); }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
      if (ink) {
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.depthMask(false);
        gl.depthFunc(gl.LEQUAL);
        gl.uniform1f(uni("uMode"), 1);
        gl.uniform4f(uni("uLineCol"), 0.08, 0.07, 0.06, 0.2);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb);
        gl.drawElements(gl.LINES, edges.length, gl.UNSIGNED_SHORT, 0);
        gl.uniform1f(uni("uMode"), 2);
        gl.uniform1f(uni("uPt"), 2 * dpr);
        gl.uniform4f(uni("uLineCol"), 0.08, 0.07, 0.06, 0.7);
        gl.drawArrays(gl.POINTS, 0, NB);
        hiAmt += (hiTarget - hiAmt) * 0.12;
        if (hiPts && hiAmt > 0.01) {
          gl.uniform1f(uni("uMode"), 1);
          gl.uniform4f(uni("uLineCol"), 0.72, 0.2, 0.16, 0.9 * hiAmt);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, hb);
          if (hiEdges) gl.drawElements(gl.LINES, hiEdges, gl.UNSIGNED_SHORT, 0);
          gl.uniform1f(uni("uMode"), 2);
          gl.uniform1f(uni("uPt"), (3 + 2.5 * hiAmt) * dpr);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, hpb);
          gl.drawElements(gl.POINTS, hiPts, gl.UNSIGNED_SHORT, 0);
        }
        gl.depthMask(true);
        gl.depthFunc(gl.LESS);
      }
      lastRot = rotYX(yaw, pitch); lastProj = perspective(0.55, W / H, 0.1, 50);
      if (onFrame) onFrame();
    }
    raf = requestAnimationFrame(frame);

    return {
      setLandmarks, clearLive, resize, setHighlight, project,
      get live() { return live; },
      stop() { running = false; cancelAnimationFrame(raf); },
      start() { if (!running) { running = true; raf = requestAnimationFrame(frame); } },
    };
  }

  root.Face3D = { create };
})(window);
