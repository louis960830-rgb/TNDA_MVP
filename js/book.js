/*
 * book.js：古籍原文的線裝書
 * 做成一本攤開的線裝書：泛黃的紙、朱紅的版框與界欄、外緣的版心（書名、魚尾、頁碼）、
 * 中間的書溝陰影、兩側的書頁厚度。文字直排、由右往左讀；翻頁時左頁掀起、翻到右邊（線裝書的翻法）。
 * 一進來先翻開藍布封面；可以放大成全螢幕閱讀。
 *
 * Book.mount(容器, 原文陣列, { large, onCite }) → { next, prev }
 */
(function (root) {
  const REDUCED = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const NUM = "〇一二三四五六七八九";
  const cn = (n) => (n < 10 ? NUM[n] : n < 20 ? "十" + (n % 10 ? NUM[n % 10] : "") : NUM[Math.floor(n / 10)] + "十" + (n % 10 ? NUM[n % 10] : ""));

  function sizeFor(container, large) {
    if (large) {
      const ph = Math.min(root.innerHeight * 0.74, 640);
      const pw = Math.min(ph * 0.72, (root.innerWidth * 0.92) / 2);
      return { pw, ph: pw / 0.72, fs: Math.max(17, Math.min(24, pw * 0.056)) };
    }
    const w = Math.max(240, container.clientWidth || 380);
    const pw = Math.min(230, (w - 22) / 2);
    return { pw, ph: pw * 1.38, fs: Math.max(13, Math.min(16, pw * 0.08)) };
  }

  /** 一頁的內容 */
  function pageHTML(pg, side) {
    if (!pg) return `<div class="xb-paper ${side}"><div class="xb-frame blank"></div></div>`;
    return `<div class="xb-paper ${side}">
      <div class="xb-frame">
        <div class="xb-text">${pg.head ? `<span class="xb-title">${esc(pg.head)}</span>` : ""}${esc(pg.text)}</div>
      </div>
      <div class="xb-banxin">
        <span class="xb-bx-title">${esc(pg.book)}</span>
        <span class="xb-yuwei"></span>
        <span class="xb-bx-no">${cn(pg.no)}</span>
      </div>
    </div>`;
  }

  function mount(container, sources, opts = {}) {
    if (!container || !sources || !sources.length) return null;
    const sz = sizeFor(container, opts.large);
    container.style.setProperty("--pw", `${sz.pw}px`);
    container.innerHTML = `
      <div class="xbook ${opts.large ? "large" : ""}" style="--pw:${sz.pw}px;--ph:${sz.ph}px;--fs:${sz.fs}px">
        <div class="xb-stack l"></div><div class="xb-stack r"></div>
        <div class="xb-spread">
          <div class="xb-slot left"></div>
          <div class="xb-slot right"></div>
          <div class="xb-gutter"></div>
        </div>
      </div>
      <div class="xb-bar">
        <button type="button" class="xb-btn" data-dir="next" title="下一頁">‹ 下一頁</button>
        <span class="xb-cite"></span>
        <button type="button" class="xb-btn" data-dir="prev" title="上一頁">上一頁 ›</button>
      </div>
      ${opts.large ? "" : `<button type="button" class="xb-zoom">放大閱讀</button>`}`;
    const book = container.querySelector(".xbook");
    const slotL = book.querySelector(".xb-slot.left"), slotR = book.querySelector(".xb-slot.right");

    // ---------- 分頁：量出每頁放得下多少字 ----------
    const meas = document.createElement("div");
    meas.className = "xbook measure";
    meas.style.cssText = `--pw:${sz.pw}px;--ph:${sz.ph}px;--fs:${sz.fs}px;position:absolute;left:-9999px;top:0;visibility:hidden`;
    // 量的時候要用和單頁一樣大的格子
    meas.innerHTML = `<div class="xb-slot right" style="left:0;height:var(--ph)">${pageHTML({ head: "", text: "", book: "", no: 1 }, "right")}</div>`;
    document.body.appendChild(meas);
    const mt = meas.querySelector(".xb-text");
    const fits = (head, text) => {
      mt.innerHTML = `${head ? `<span class="xb-title">${esc(head)}</span>` : ""}${esc(text)}`;
      return mt.scrollWidth <= mt.clientWidth + 1;
    };
    const pages = [];
    sources.forEach((src, si) => {
      // 每則原文從右頁開始（線裝書由右往左讀）
      if (pages.length % 2 === 1) pages.push(null);
      const chars = Array.from(src.text);
      let first = true, pos = 0;
      while (pos < chars.length) {
        const head = first ? `${src.book}・${src.part}` : "";
        let lo = 1, hi = chars.length - pos, best = 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (fits(head, chars.slice(pos, pos + mid).join(""))) { best = mid; lo = mid + 1; } else hi = mid - 1;
        }
        pages.push({ head, text: chars.slice(pos, pos + best).join(""), book: src.book, no: 0, src: si });
        pos += best;
        first = false;
      }
    });
    meas.remove();
    if (pages.length % 2 === 1) pages.push(null);
    let no = 0;
    pages.forEach((p) => { if (p) p.no = ++no; });
    const spreads = pages.length / 2;
    container.__pages = pages;
    let cur = 0, busy = false;

    const cite = container.querySelector(".xb-cite");
    function show(k) {
      slotR.innerHTML = pageHTML(pages[k * 2], "right");
      slotL.innerHTML = pageHTML(pages[k * 2 + 1], "left");
      const p = pages[k * 2] || pages[k * 2 + 1];
      const src = p ? sources[p.src] : sources[0];
      cite.textContent = `出處：${root.Sources ? root.Sources.cite(src) : src.book}${spreads > 1 ? `（${k + 1}／${spreads}）` : ""}`;
      container.querySelectorAll(".xb-btn").forEach((b) => {
        b.disabled = b.dataset.dir === "next" ? k >= spreads - 1 : k <= 0;
      });
      if (opts.onCite) opts.onCite(src);
    }

    // ---------- 翻頁 ----------
    // 往後讀：左頁掀起，繞著書脊翻到右邊；往回讀：右頁翻回左邊
    function turn(dir, frontHTML, backHTML, under, done, dur = 720, fade = false) {
      const leaf = document.createElement("div");
      leaf.className = `xb-leaf ${dir > 0 ? "fwd" : "back"}`;
      leaf.innerHTML = `<div class="xb-face front">${frontHTML}<i class="xb-shade"></i></div><div class="xb-face backside">${backHTML}<i class="xb-shade"></i></div>`;
      book.querySelector(".xb-spread").appendChild(leaf);
      under();
      const D = REDUCED ? 0.35 : 1;
      const sg = dir > 0 ? 1 : -1;
      // 注意：不能在翻頁的那一層動 opacity，會讓 3D 背面隱藏失效；淡出只動背面那張
      if (fade) leaf.querySelector(".backside").animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }],
        { duration: dur * (REDUCED ? 0.35 : 1), fill: "forwards" });
      const a = leaf.animate(
        [{ transform: "rotateY(0deg)" },
          { transform: `rotateY(${sg * 90}deg) translateZ(2px)`, offset: 0.5 },
          { transform: `rotateY(${sg * 180}deg)` }],
        { duration: dur * D, easing: "cubic-bezier(.45,.05,.3,1)", fill: "forwards" });
      leaf.querySelectorAll(".xb-shade").forEach((s, i) => s.animate(
        i === 0 ? [{ opacity: 0 }, { opacity: 0.55 }] : [{ opacity: 0.55 }, { opacity: 0 }],
        { duration: dur * D, easing: "ease-in", fill: "forwards" }));
      a.onfinish = () => { leaf.remove(); done && done(); };
      if (root.Sound) root.Sound.page();
    }

    function next() {
      if (busy || cur >= spreads - 1) return;
      busy = true;
      const k = cur + 1;
      turn(1, pageHTML(pages[cur * 2 + 1], "left"), pageHTML(pages[k * 2], "right"),
        () => { slotL.innerHTML = pageHTML(pages[k * 2 + 1], "left"); },
        () => { cur = k; show(cur); busy = false; });
    }
    function prev() {
      if (busy || cur <= 0) return;
      busy = true;
      const k = cur - 1;
      turn(-1, pageHTML(pages[cur * 2], "right"), pageHTML(pages[k * 2 + 1], "left"),
        () => { slotR.innerHTML = pageHTML(pages[k * 2], "right"); },
        () => { cur = k; show(cur); busy = false; });
    }
    container.querySelectorAll(".xb-btn").forEach((b) => b.addEventListener("click", () => (b.dataset.dir === "next" ? next() : prev())));
    // 直接點書頁也能翻：點左頁往後讀、點右頁往回
    slotL.addEventListener("click", next);
    slotR.addEventListener("click", prev);

    show(0);

    // ---------- 開書：藍布封面從左邊翻開 ----------
    if (opts.open !== false) {
      busy = true;
      const coverFront = `<div class="xb-cover"><div class="xb-slip"><span>${esc(sources[0].book)}</span></div><div class="xb-thread"></div></div>`;
      const coverBack = `<div class="xb-cover inside"></div>`;
      const realL = slotL.innerHTML;
      setTimeout(() => {
        if (root.Sound) root.Sound.bookThump();
        turn(1, coverFront, coverBack, () => { slotL.innerHTML = realL; }, () => { busy = false; }, 900, true);
      }, 160);
    }

    const zoom = container.querySelector(".xb-zoom");
    if (zoom) zoom.addEventListener("click", () => openLarge(sources, cur));
    return { next, prev };
  }

  /** 全螢幕閱讀 */
  function openLarge(sources) {
    const ov = document.createElement("div");
    ov.className = "xb-modal";
    ov.innerHTML = `<div class="xb-modal-inner"></div><button type="button" class="xb-close" aria-label="關閉">×</button>`;
    document.body.appendChild(ov);
    const inner = ov.querySelector(".xb-modal-inner");
    const ctl = mount(inner, sources, { large: true });
    const close = () => { ov.classList.add("out"); setTimeout(() => ov.remove(), 250); root.removeEventListener("keydown", onKey, true); };
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      else if (e.key === "ArrowLeft") { e.stopPropagation(); e.preventDefault(); ctl && ctl.next(); }
      else if (e.key === "ArrowRight") { e.stopPropagation(); e.preventDefault(); ctl && ctl.prev(); }
    };
    ov.querySelector(".xb-close").addEventListener("click", close);
    ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
    root.addEventListener("keydown", onKey, true);
  }

  root.Book = { mount, openLarge };
})(window);
