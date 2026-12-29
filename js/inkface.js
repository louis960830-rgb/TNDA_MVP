/**
 * 線描小臉：用幾條墨線畫出一張臉，五官比例可以連續變化。
 * 1. 流年拖時間軸時，背景浮出許多張臉，跟著年紀一起變老、變年輕（InkFace.field）
 * 2. 前往角色相譜的過場：一張大臉不停變形（InkFace.go / 角色相譜頁載入時自動收尾）
 */
(function (root) {
  const INK = "#1b1714", CINNABAR = "#b8322a", PAPER = "#efe6d3";
  const KEYS = ["w", "jaw", "chin", "eyeY", "eyeGap", "eyeW", "eyeH", "slant", "browY", "browAng", "browTh", "noseL", "noseW", "mouthY", "mouthW", "curve", "lip", "hair"];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;

  function random() {
    return {
      w: rnd(0.3, 0.44), jaw: rnd(0.55, 0.98), chin: rnd(0, 1), eyeY: rnd(-0.1, 0.0), eyeGap: rnd(0.12, 0.2),
      eyeW: rnd(0.07, 0.12), eyeH: rnd(0.012, 0.04), slant: rnd(-0.03, 0.04), browY: rnd(0.06, 0.12), browAng: rnd(-0.05, 0.06),
      browTh: rnd(1, 3.4), noseL: rnd(0.15, 0.27), noseW: rnd(0.04, 0.08), mouthY: rnd(0.25, 0.32), mouthW: rnd(0.07, 0.14),
      curve: rnd(-0.03, 0.03), lip: rnd(0.006, 0.025), hair: Math.random(),
    };
  }
  function mix(a, b, t) { const o = {}; for (const k of KEYS) o[k] = lerp(a[k], b[k], t); return o; }
  const ease = (t) => t * t * (3 - 2 * t);

  /** 在 (x, y) 畫一張高 size 的臉；age 0–1 決定皺紋、下垂、白髮 */
  function draw(c, x, y, size, p, { age = 0.3, alpha = 1, lw = 1.6, color = INK } = {}) {
    const S = size, X = (u) => x + u * S, Y = (v) => y + v * S;
    const sag = age * 0.05;
    c.save();
    c.globalAlpha = alpha; c.strokeStyle = color; c.fillStyle = color;
    c.lineCap = "round"; c.lineJoin = "round"; c.lineWidth = lw;
    // 臉的輪廓
    const pts = [
      [0, -0.5], [p.w * 0.9, -0.38], [p.w, -0.12], [p.w * 0.98, 0.1], [p.w * p.jaw, 0.3 + sag], [p.w * 0.38 * (1 - 0.5 * p.chin) + 0.03, 0.46 + sag * 0.6], [0, 0.5 + sag * 0.5],
    ];
    const full = pts.concat(pts.slice(1, -1).reverse().map(([u, v]) => [-u, v]));
    c.beginPath();
    for (let i = 0; i <= full.length; i++) {
      const a = full[i % full.length], b = full[(i + 1) % full.length];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (i === 0) c.moveTo(X(mx), Y(my)); else c.quadraticCurveTo(X(a[0]), Y(a[1]), X(mx), Y(my));
    }
    c.stroke();
    // 頭髮：額頭上方幾筆，年紀大變淡變少
    const hn = Math.round(6 + 8 * p.hair * (1 - age * 0.6));
    c.globalAlpha = alpha * (1 - age * 0.55);
    for (let i = 0; i < hn; i++) {
      const u = -p.w * 0.85 + (i / Math.max(1, hn - 1)) * p.w * 1.7;
      c.beginPath(); c.moveTo(X(u * 0.4), Y(-0.52)); c.quadraticCurveTo(X(u * 0.9), Y(-0.46), X(u), Y(-0.3 + Math.abs(u) * 0.4)); c.stroke();
    }
    c.globalAlpha = alpha;
    // 眉、眼
    for (const s of [-1, 1]) {
      const ex = s * p.eyeGap, ey = p.eyeY + sag * 0.4;
      c.lineWidth = lw * p.browTh;
      c.beginPath();
      c.moveTo(X(ex - s * p.eyeW * 0.9), Y(ey - p.browY + p.browAng * 0.3));
      c.quadraticCurveTo(X(ex), Y(ey - p.browY - 0.02), X(ex + s * p.eyeW * 1.1), Y(ey - p.browY - p.browAng + sag * 0.6));
      c.stroke();
      c.lineWidth = lw;
      const h = p.eyeH * (1 - age * 0.35), tail = ey - s * 0 - p.slant + sag * 0.3;
      c.beginPath();
      c.moveTo(X(ex - s * p.eyeW), Y(ey));
      c.quadraticCurveTo(X(ex), Y(ey - h * 2), X(ex + s * p.eyeW), Y(tail));
      c.quadraticCurveTo(X(ex), Y(ey + h * 1.3), X(ex - s * p.eyeW), Y(ey));
      c.stroke();
      c.beginPath(); c.arc(X(ex), Y(ey - h * 0.2), Math.max(1, S * Math.min(h * 0.9, 0.018)), 0, Math.PI * 2); c.fill();
      // 年紀：眼袋、魚尾紋
      if (age > 0.35) {
        c.globalAlpha = alpha * (age - 0.35) * 1.4;
        c.beginPath(); c.moveTo(X(ex - s * p.eyeW * 0.7), Y(ey + h * 2 + 0.015)); c.quadraticCurveTo(X(ex), Y(ey + h * 2 + 0.04), X(ex + s * p.eyeW * 0.8), Y(ey + h + 0.02)); c.stroke();
        for (let k = 0; k < 3; k++) { c.beginPath(); c.moveTo(X(ex + s * (p.eyeW + 0.015)), Y(tail - 0.01 + k * 0.014)); c.lineTo(X(ex + s * (p.eyeW + 0.05)), Y(tail - 0.025 + k * 0.025)); c.stroke(); }
        c.globalAlpha = alpha;
      }
    }
    // 鼻
    const nb = p.eyeY + p.noseL + sag * 0.6;
    c.beginPath(); c.moveTo(X(-0.012), Y(p.eyeY + 0.03)); c.quadraticCurveTo(X(-0.02), Y(nb - 0.05), X(-p.noseW * 0.4), Y(nb)); c.stroke();
    c.beginPath(); c.moveTo(X(-p.noseW), Y(nb - 0.01)); c.quadraticCurveTo(X(0), Y(nb + 0.03), X(p.noseW), Y(nb - 0.01)); c.stroke();
    // 嘴
    const my = p.mouthY + sag, droop = age * 0.025;
    c.beginPath(); c.moveTo(X(-p.mouthW), Y(my - p.curve + droop)); c.quadraticCurveTo(X(0), Y(my + p.curve * 1.6), X(p.mouthW), Y(my - p.curve + droop)); c.stroke();
    c.globalAlpha = alpha * 0.7;
    c.beginPath(); c.moveTo(X(-p.mouthW * 0.6), Y(my + p.lip * (1 - age * 0.5) + 0.012)); c.quadraticCurveTo(X(0), Y(my + p.lip * 2 * (1 - age * 0.5) + 0.02), X(p.mouthW * 0.6), Y(my + p.lip * (1 - age * 0.5) + 0.012)); c.stroke();
    // 年紀：抬頭紋、法令紋
    if (age > 0.25) {
      c.globalAlpha = alpha * Math.min(1, (age - 0.25) * 1.6);
      const n = Math.round(1 + age * 3);
      for (let k = 0; k < n; k++) { const fy = p.eyeY - p.browY - 0.07 - k * 0.04; c.beginPath(); c.moveTo(X(-p.w * 0.5), Y(fy + 0.01)); c.quadraticCurveTo(X(0), Y(fy - 0.015), X(p.w * 0.5), Y(fy + 0.01)); c.stroke(); }
      for (const s of [-1, 1]) { c.beginPath(); c.moveTo(X(s * (p.noseW + 0.02)), Y(nb - 0.02)); c.quadraticCurveTo(X(s * (p.mouthW + 0.05)), Y(my - 0.02), X(s * (p.mouthW + 0.03)), Y(my + 0.05 + sag)); c.stroke(); }
    }
    c.restore();
  }

  // ---------- 1. 背景浮現的臉（拖時間軸時） ----------
  function field() {
    const cv = document.createElement("canvas");
    cv.className = "inkface-field";
    cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(cv);
    const c = cv.getContext("2d");
    let faces = [], raf = 0, on = false, level = 0, age = 0.3, last = 0;
    const resize = () => { const d = Math.min(2, window.devicePixelRatio || 1); cv.width = innerWidth * d; cv.height = innerHeight * d; c.setTransform(d, 0, 0, d, 0, 0); };
    function spawn(n) {
      faces = [];
      for (let i = 0; i < n; i++) {
        const a = random();
        faces.push({ x: rnd(0, innerWidth), y: rnd(0, innerHeight), s: rnd(70, 190), vx: rnd(-14, 14), vy: rnd(-26, -8), a, b: random(), t: Math.random(), sp: rnd(0.4, 0.9), red: Math.random() < 0.15, rot: rnd(-0.15, 0.15) });
      }
    }
    function frame(now) {
      const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
      level += ((on ? 1 : 0) - level) * Math.min(1, dt * (on ? 6 : 3));
      c.clearRect(0, 0, innerWidth, innerHeight);
      if (level < 0.01 && !on) { raf = 0; cv.style.display = "none"; return; }
      for (const f of faces) {
        f.x += f.vx * dt; f.y += f.vy * dt;
        if (f.y < -f.s) { f.y = innerHeight + f.s; f.x = rnd(0, innerWidth); }
        if (f.x < -f.s) f.x = innerWidth + f.s; if (f.x > innerWidth + f.s) f.x = -f.s;
        f.t += dt * f.sp;
        if (f.t >= 1) { f.a = f.b; f.b = random(); f.t = 0; }
        c.save(); c.translate(f.x, f.y); c.rotate(f.rot);
        draw(c, 0, 0, f.s, mix(f.a, f.b, ease(f.t)), { age, alpha: level * (f.red ? 0.55 : 0.32), lw: 1.4, color: f.red ? CINNABAR : INK });
        c.restore();
      }
      raf = requestAnimationFrame(frame);
    }
    addEventListener("resize", resize);
    return {
      start() {
        if (on) return;
        on = true;
        if (!faces.length) spawn(Math.round(Math.min(26, innerWidth * innerHeight / 60000)));
        resize(); cv.style.display = "block";
        if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
      },
      stop() { on = false; },
      setAge(a) { age = Math.max(0, Math.min(1, (a - 15) / 70)); },
    };
  }

  // ---------- 2. 前往角色相譜的過場 ----------
  function overlay() {
    const el = document.createElement("div");
    el.className = "inkface-trans";
    el.innerHTML = `<canvas></canvas><div class="inkface-trans-t">角色相譜</div><div class="inkface-trans-s">從命運生成一張臉</div>`;
    document.body.appendChild(el);
    const cv = el.querySelector("canvas"), c = cv.getContext("2d");
    const d = Math.min(2, devicePixelRatio || 1), S = Math.min(innerWidth, innerHeight) * 0.46;
    cv.width = S * 1.4 * d; cv.height = S * 1.3 * d; cv.style.width = `${S * 1.4}px`; cv.style.height = `${S * 1.3}px`;
    c.setTransform(d, 0, 0, d, 0, 0);
    let a = random(), b = random(), t = 0, last = 0, raf = 0, age = Math.random() * 0.4;
    const frame = (now) => {
      const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
      t += dt * 4.5;   // 很快地一直變
      if (t >= 1) { a = b; b = random(); t = 0; age = Math.min(1, Math.max(0, age + rnd(-0.3, 0.3))); }
      c.clearRect(0, 0, S * 1.4, S * 1.3);
      draw(c, S * 0.7, S * 0.62, S, mix(a, b, ease(t)), { age, lw: 2.4 });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return { el, stop() { cancelAnimationFrame(raf); el.remove(); } };
  }

  /** 播放過場後前往 url */
  function go(url) {
    if (matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) { location.href = url; return; }
    const o = overlay();
    try { sessionStorage.setItem("mxg-trans", "1"); } catch (e) {}
    requestAnimationFrame(() => o.el.classList.add("in"));
    setTimeout(() => { location.href = url; }, 1300);
  }

  /** 角色相譜頁載入時，若是從過場來的，接著變形一下再淡出 */
  function arrive() {
    let from = false;
    try { from = sessionStorage.getItem("mxg-trans") === "1"; sessionStorage.removeItem("mxg-trans"); } catch (e) {}
    if (!from) return;
    const o = overlay();
    o.el.classList.add("in", "instant");
    setTimeout(() => { o.el.classList.remove("in"); o.el.classList.add("out"); }, 650);
    setTimeout(() => o.stop(), 1250);
  }

  /** 把頁面上所有往角色相譜的連結都接上過場 */
  function bindLinks(scope = document) {
    scope.addEventListener("click", (e) => {
      const a = e.target.closest && e.target.closest('a[href$="create.html"]');
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      e.preventDefault();
      try { localStorage.setItem("mxg-visited-create", "1"); } catch (x) {}
      go(a.getAttribute("href"));
    });
  }

  root.InkFace = { draw, random, mix, field, go, arrive, bindLinks };
})(window);
