/*
 * cursor.js：火焰游標
 * 一簇持續燃燒的火焰跟著滑鼠；移動時往反方向拖出尾焰，並噴出火星。
 * 游標的「點」在火焰底部的亮芯，點擊位置就是那裡。
 * 觸控裝置（沒有滑鼠）不啟用。對外提供 FlameCursor.pos，讓封面場景知道光源位置。
 */
(function (root) {
  const fine = root.matchMedia && root.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const REDUCED = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const api = { pos: { x: -999, y: -999, active: false }, flicker: 1, enabled: fine };
  root.FlameCursor = api;
  if (!fine) return;

  document.documentElement.classList.add("flame-cursor");
  const cv = document.createElement("canvas");
  cv.id = "flame";
  cv.setAttribute("aria-hidden", "true");
  document.body.appendChild(cv);
  const ctx = cv.getContext("2d");
  let W = 0, H = 0, dpr = 1;
  function resize() {
    dpr = Math.min(2, root.devicePixelRatio || 1);
    W = root.innerWidth; H = root.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  root.addEventListener("resize", resize);

  // 預先畫好的光點貼圖（徑向漸層），依顏色分幾種，畫起來快
  function sprite(r, g, b) {
    const s = document.createElement("canvas");
    s.width = s.height = 64;
    const c = s.getContext("2d");
    const grd = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, `rgba(${r},${g},${b},1)`);
    grd.addColorStop(0.35, `rgba(${r},${g},${b},0.55)`);
    grd.addColorStop(1, `rgba(${r},${g},${b},0)`);
    c.fillStyle = grd;
    c.fillRect(0, 0, 64, 64);
    return s;
  }
  const SP = {
    core: sprite(255, 250, 225),
    yellow: sprite(255, 214, 110),
    orange: sprite(255, 140, 40),
    red: sprite(214, 64, 28),
    ember: sprite(255, 190, 90),
    glow: sprite(255, 120, 40),
  };

  const mouse = { x: -999, y: -999, px: -999, py: -999, vx: 0, vy: 0, inside: false };
  let hoverBoost = 0, pressed = false, precise = false;
  const parts = [];
  const MAX = REDUCED ? 120 : 360;

  root.addEventListener("pointermove", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    if (!mouse.inside) { mouse.px = e.clientX; mouse.py = e.clientY; }
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = true;
    const t = e.target;
    const interactive = t.closest && t.closest("button, a, label.btn, .chip, .cat-btn, .tl-seg, .overview li, input[type=range]");
    hoverBoost = interactive && !interactive.disabled ? 1 : 0;
    // 在畫布上需要精準操作（拖髮際線、拖基準點）時，顯示一個準星
    precise = !!(t.id === "view" && /grab|resize/.test(t.style.cursor || ""));
  }, { passive: true });
  root.addEventListener("pointerdown", () => { pressed = true; burst(14); }, { passive: true });
  root.addEventListener("pointerup", () => { pressed = false; }, { passive: true });
  document.addEventListener("mouseleave", () => { mouse.inside = false; });
  document.addEventListener("mouseenter", () => { mouse.inside = true; });

  function spawn(x, y, kind, speed = 1) {
    if (parts.length >= MAX) parts.shift();
    if (kind === "ember") {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const v = 1.2 + Math.random() * 2.6;
      parts.push({ x, y, vx: Math.cos(a) * v - mouse.vx * 0.15, vy: Math.sin(a) * v - mouse.vy * 0.1, life: 0, max: 40 + Math.random() * 40, size: 1.2 + Math.random() * 1.6, kind });
      return;
    }
    parts.push({
      x: x + (Math.random() - 0.5) * 6,
      y: y + (Math.random() - 0.5) * 3,
      vx: (Math.random() - 0.5) * 0.5 - mouse.vx * 0.12,
      vy: -(1.1 + Math.random() * 1.3) * speed - mouse.vy * 0.08,
      life: 0,
      max: 20 + Math.random() * 18,
      size: (7 + Math.random() * 6) * (1 + hoverBoost * 0.35),
      kind: "flame",
      wob: Math.random() * Math.PI * 2,
    });
  }
  function burst(n) {
    for (let i = 0; i < n; i++) spawn(mouse.x, mouse.y, Math.random() < 0.6 ? "ember" : "flame", 1.6);
  }

  let t0 = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(2, (now - t0) / 16.67);
    t0 = now;
    ctx.clearRect(0, 0, W, H);
    if (!mouse.inside) { api.pos.active = false; return; }

    // 速度（平滑），決定尾焰方向與長度
    const dx = mouse.x - mouse.px, dy = mouse.y - mouse.py;
    mouse.vx = mouse.vx * 0.7 + dx * 0.3;
    mouse.vy = mouse.vy * 0.7 + dy * 0.3;
    const dist = Math.hypot(dx, dy);

    // 火焰本體：每幀從底部冒出幾個火舌
    const flick = 0.85 + 0.15 * Math.sin(now / 60) * Math.sin(now / 97 + 1.3);
    api.flicker = flick;
    const n = Math.round((REDUCED ? 2 : 4) * (1 + hoverBoost * 0.6 + (pressed ? 0.8 : 0)));
    for (let i = 0; i < n; i++) spawn(mouse.x, mouse.y, "flame");
    // 尾翼：沿著移動路徑補火舌，移動越快尾巴越長
    if (dist > 4) {
      const steps = Math.min(14, Math.floor(dist / 6));
      for (let i = 1; i <= steps; i++) {
        const k = i / (steps + 1);
        spawn(mouse.px + dx * k, mouse.py + dy * k, "flame", 0.5);
      }
      if (Math.random() < Math.min(0.9, dist / 40)) spawn(mouse.x, mouse.y, "ember");
    }
    if (Math.random() < 0.06) spawn(mouse.x, mouse.y - 8, "ember");
    mouse.px = mouse.x; mouse.py = mouse.y;
    api.pos.x = mouse.x; api.pos.y = mouse.y; api.pos.active = true;

    ctx.globalCompositeOperation = "lighter";
    // 底部暖光
    const gr = (46 + hoverBoost * 14) * flick;
    ctx.globalAlpha = 0.22;
    ctx.drawImage(SP.glow, mouse.x - gr, mouse.y - gr * 1.1, gr * 2, gr * 2);

    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dt;
      if (p.life >= p.max) { parts.splice(i, 1); continue; }
      const t = p.life / p.max;
      if (p.kind === "ember") {
        p.vy += 0.02 * dt; // 火星最後會往下掉一點
        p.vx *= 0.99;
        p.x += p.vx * dt; p.y += p.vy * dt;
        ctx.globalCompositeOperation = "lighter";
        const a = (1 - t) * (0.6 + 0.4 * Math.sin(p.life * 0.8));
        ctx.globalAlpha = a;
        const s = p.size * 3;
        ctx.drawImage(SP.ember, p.x - s, p.y - s, s * 2, s * 2);
        continue;
      }
      // 火舌：往上飄、左右擺動、越往上越小越紅（一般疊色，亮底上才有顏色）
      ctx.globalCompositeOperation = "source-over";
      p.wob += 0.25 * dt;
      p.x += (p.vx + Math.sin(p.wob) * 0.35) * dt;
      p.y += p.vy * dt;
      p.vy -= 0.03 * dt;
      const s = p.size * (1 - t * 0.85);
      const img = t < 0.3 ? SP.yellow : t < 0.62 ? SP.orange : SP.red;
      ctx.globalAlpha = (t < 0.1 ? t / 0.1 : 1 - (t - 0.1) / 0.9) * 0.6;
      ctx.drawImage(img, p.x - s, p.y - s * 1.25, s * 2, s * 2.5);
    }

    drawBody(now, flick);
    // 亮芯：真正的點擊位置
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 1;
    const c = (precise ? 3 : 5) * (pressed ? 0.8 : 1);
    ctx.drawImage(SP.core, mouse.x - c * 2, mouse.y - c * 2, c * 4, c * 4);
    ctx.globalCompositeOperation = "source-over";
    if (precise) {
      // 準星：拖曳時看得清楚位置
      ctx.strokeStyle = "rgba(255,240,210,0.9)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(mouse.x - 9, mouse.y); ctx.lineTo(mouse.x - 3, mouse.y);
      ctx.moveTo(mouse.x + 3, mouse.y); ctx.lineTo(mouse.x + 9, mouse.y);
      ctx.moveTo(mouse.x, mouse.y - 9); ctx.lineTo(mouse.x, mouse.y - 3);
      ctx.moveTo(mouse.x, mouse.y + 3); ctx.lineTo(mouse.x, mouse.y + 9);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  // 火焰本體：一個會抖動、會隨移動方向往後倒的火舌輪廓，讓形狀一眼看得出是火
  let lean = 0;
  function drawBody(now, flick) {
    // 火舌指向「上方 + 移動的反方向」，移動越快拉得越長，就是尾翼
    const dxv = -mouse.vx * 0.09, dyv = -1 - mouse.vy * 0.09;
    const target = Math.max(-1.5, Math.min(1.5, Math.atan2(dxv, -dyv)));
    lean += (target - lean) * 0.25;
    const sp = Math.hypot(mouse.vx, mouse.vy);
    const stretch = 1 + Math.min(1.1, sp * 0.06);
    const hgt = (precise ? 18 : 34 + hoverBoost * 12 + (pressed ? 8 : 0)) * stretch * (0.88 + 0.12 * flick) * (1 + 0.05 * Math.sin(now / 45));
    const wid = (hgt / stretch) * 0.32;
    const sway = Math.sin(now / 120) * wid * 0.25;
    ctx.save();
    ctx.translate(mouse.x, mouse.y + wid * 0.6);
    ctx.rotate(lean);
    // 外焰、內焰用一般疊色（亮底上也看得出橘紅），焰心用加亮
    const layers = [
      [1.0, "source-over", ["rgba(230,70,20,0)", "rgba(240,90,25,0.9)", "rgba(190,30,15,0)"]],
      [0.7, "source-over", ["rgba(255,170,60,0)", "rgba(255,180,60,0.95)", "rgba(255,120,30,0)"]],
      [0.4, "lighter", ["rgba(255,250,220,0)", "rgba(255,245,200,0.9)", "rgba(255,220,140,0)"]],
    ];
    for (const [k, mode, cols] of layers) {
      const h = hgt * k, w = wid * (0.45 + k * 0.55);
      ctx.globalCompositeOperation = mode;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(w * 1.1, -w * 0.2, w * 0.7, -h * 0.55, sway * k, -h);
      ctx.bezierCurveTo(-w * 0.7, -h * 0.55, -w * 1.1, -w * 0.2, 0, 0);
      const g = ctx.createLinearGradient(0, w * 0.3, 0, -h);
      g.addColorStop(0, cols[0]);
      g.addColorStop(0.22, cols[1]);
      g.addColorStop(1, cols[2]);
      ctx.fillStyle = g;
      ctx.globalAlpha = 1;
      ctx.fill();
    }
    ctx.restore();
  }

  requestAnimationFrame(frame);
})(window);
