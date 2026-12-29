/* 角色相譜頁：輸入命運 → FateFace 生成 → 顯示對應的相書原文 */
(function () {
  const F = window.FateFace, SRC = window.Sources;
  const $ = (id) => document.getElementById(id);
  const canvas = $("cr-canvas");
  const chosen = new Set();   // 點選的命運標籤
  let last = null;

  // 命運標籤（依分類）
  const chipsEl = $("cr-chips");
  chipsEl.innerHTML = F.GROUPS.map((g) => `
    <div class="cr-chip-row"><span class="cr-chip-g">${g}</span>${F.TRAITS.filter((t) => t.group === g)
      .map((t) => `<button type="button" class="cr-chip" data-k="${t.key}">${t.label}</button>`).join("")}</div>`).join("");
  chipsEl.addEventListener("click", (e) => {
    const b = e.target.closest(".cr-chip");
    if (!b) return;
    const k = b.dataset.k;
    if (chosen.has(k)) chosen.delete(k); else chosen.add(k);
    b.classList.toggle("on", chosen.has(k));
  });
  const seg = (id) => {
    const el = $(id);
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      el.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    });
    return () => (el.querySelector("button.on") || {}).dataset.v || "";
  };
  const getGender = seg("cr-gender"), getAge = seg("cr-age");

  // 邊打字邊顯示讀到了什麼，讓使用者知道寫的字有用
  const readEl = $("cr-read");
  const GL = { m: "男", f: "女" }, AL = { teen: "少年", young: "青年", mid: "中年", old: "老年" };
  function showRead() {
    const text = $("cr-fate").value.trim();
    const P = F.parse(text);
    chipsEl.querySelectorAll(".cr-chip").forEach((b) => b.classList.toggle("txt", P.traits.includes(b.dataset.k)));
    if (!text) { readEl.innerHTML = ""; return; }
    const parts = [];
    for (const k of P.traits) {
      const t = F.TRAITS.find((x) => x.key === k);
      const ph = P.hits.filter((h) => h.key === k).sort((a, b) => b.phrase.length - a.phrase.length)[0];
      parts.push(`<span class="cr-read-hit"><q>${ph ? ph.phrase : ""}</q>→<b>${t.label}</b></span>`);
    }
    if (P.lookNote) parts.push(`<span class="cr-read-hit">外貌<b>${P.lookNote}</b></span>`);
    if (P.gender) parts.push(`<span class="cr-read-hit">性別<b>${GL[P.gender]}</b></span>`);
    if (P.age) parts.push(`<span class="cr-read-hit">年紀<b>${AL[P.age]}</b></span>`);
    readEl.innerHTML = parts.length
      ? `<span class="cr-read-k">從你寫的讀到</span>${parts.join("")}`
      : `<span class="cr-read-k none">還沒讀到相書對得上的命運</span><span class="cr-read-tip">試著寫時間＋好壞，例如「小時候很窮」「後來當上大官」「最後孤單死去」，或寫個性、職業：殺手、騙子、將軍、溫柔、花心…</span>`;
  }
  let rt = 0;
  $("cr-fate").addEventListener("input", () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (!AI_URL) return showRead();
      chipsEl.querySelectorAll(".cr-chip").forEach((b) => b.classList.remove("txt"));
      readEl.innerHTML = $("cr-fate").value.trim() ? `<span class="cr-read-k none">按「生成相貌」，相士會讀你寫的整段話</span>` : "";
    }, 150);
  });

  // ---- AI 讀命運（經 Cloudflare 中繼問 Gemini；沒設定或失敗就用關鍵字比對） ----
  const AI_URL = (window.MXG_CONFIG && window.MXG_CONFIG.aiUrl) || "";
  const aiCache = new Map();
  async function readFate(text) {
    if (!text) return { src: "none", traits: [], hits: [], gender: null, age: null, weights: {} };
    if (AI_URL) {
      if (aiCache.has(text)) return aiCache.get(text);
      try {
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
        const r = await fetch(AI_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal: ctl.signal });
        clearTimeout(to);
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "AI 沒有回應");
        const res = { src: "ai", traits: d.traits.map((t) => t.key), hits: d.traits.map((t) => ({ key: t.key, phrase: t.phrase, reason: t.reason })),
          weights: Object.fromEntries(d.traits.map((t) => [t.key, t.strength])), gender: d.gender, age: d.age, summary: d.summary,
          look: d.look || {}, lookNote: d.lookNote || "" };
        // AI 沒給外貌時，至少用關鍵字補上胖瘦
        if (!Object.keys(res.look).length) { const P = F.parse(text); res.look = P.look; res.lookNote = P.lookNote; }
        aiCache.set(text, res);
        return res;
      } catch (e) {
        return { src: "local", err: e.name === "AbortError" ? "AI 太久沒回應" : (e.message || "AI 連不上"), ...F.parse(text), weights: {} };
      }
    }
    return { src: "local", ...F.parse(text), weights: {} };
  }
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function showReading(R) {
    chipsEl.querySelectorAll(".cr-chip").forEach((b) => b.classList.toggle("txt", R.traits.includes(b.dataset.k)));
    if (R.src === "none") { readEl.innerHTML = ""; return; }
    const parts = R.traits.map((k) => {
      const t = F.TRAITS.find((x) => x.key === k);
      const ph = R.hits.filter((h) => h.key === k).sort((a, b) => b.phrase.length - a.phrase.length)[0] || {};
      return `<span class="cr-read-hit"><q>${esc(ph.phrase || "")}</q>→<b>${t.label}</b>${ph.reason ? `<i>${esc(ph.reason)}</i>` : ""}</span>`;
    });
    if (R.lookNote) parts.push(`<span class="cr-read-hit">外貌<b>${esc(R.lookNote)}</b></span>`);
    if (R.gender) parts.push(`<span class="cr-read-hit">性別<b>${GL[R.gender]}</b></span>`);
    if (R.age) parts.push(`<span class="cr-read-hit">年紀<b>${AL[R.age]}</b></span>`);
    const head = R.src === "ai"
      ? `<span class="cr-read-k">相士讀到</span>${R.summary ? `<p class="cr-read-sum">「${esc(R.summary)}」</p>` : ""}`
      : `<span class="cr-read-k${R.err ? " none" : ""}">${R.err ? esc(R.err) + "，先用關鍵字比對" : "從你寫的讀到"}</span>`;
    readEl.innerHTML = parts.length ? head + parts.join("")
      : `${head}<span class="cr-read-tip">讀不出對得上相書的命運，這張先只照五行形隨機生成。</span>`;
  }

  let busy = false;
  async function generate() {
    if (busy) return;
    busy = true;
    clearTimeout(rt);
    const paper = canvas.parentElement;
    const text = $("cr-fate").value.trim();
    paper.dataset.msg = AI_URL && text && !aiCache.has(text) ? "相士讀命中…" : "刻版中…";
    paper.classList.add("busy");
    $("cr-go").disabled = true;
    try {
      const R = await readFate(text);
      showReading(R);
      paper.dataset.msg = "刻版中…";
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));
      drawWith(R, text);
    } finally { paper.classList.remove("busy"); $("cr-go").disabled = false; busy = false; }
  }
  function drawWith(R, text) {
    const keys = [...new Set([...R.traits, ...chosen])];
    const opts = { gender: getGender() || R.gender || null, age: getAge() || R.age || null, weights: R.weights, look: R.look };
    const seed = (Math.random() * 4294967296) >>> 0;
    const face = F.make(keys, opts, seed);
    const name = $("cr-name").value.trim();
    F.draw(canvas, face, { name });
    last = { face, name };
    renderResult(face, text, R);
    canvas.parentElement.classList.remove("ink-in"); void canvas.offsetWidth; canvas.parentElement.classList.add("ink-in");
  }

  function renderResult(face, text, parsed) {
    const traits = face.traits.map((k) => F.TRAITS.find((t) => t.key === k));
    const GENDER = { m: "男", f: "女" }, AGE = { teen: "少年", young: "青年", mid: "中年", old: "老年" };
    const meta = `<p class="cr-meta">${face.element}形・${GENDER[face.gender]}・${AGE[face.ageKey]}（約 ${Math.round(face.age)} 歲）</p>`;
    let html = meta;
    if (!traits.length) {
      html += `<p class="cr-note">${text ? "相書裡找不到這段命運對應的說法，" : ""}這張臉只照五行形隨機生成。可以點上面的命運標籤，或寫「少年得志」「晚年孤寒」這類說法。</p>`;
    } else {
      html += `<ol class="cr-list">${traits.map((t, i) => `
        <li>
          <div class="cr-li-head"><span class="cr-li-no">${String(i + 1).padStart(2, "0")}</span><b>${t.label}</b><span class="cr-li-terms">${t.marks.map((m) => m.term).join("・")}</span></div>
          <p class="cr-li-what">${t.what}</p>
          ${t.src.slice(0, 2).map((k) => SRC.S[k] ? `<blockquote class="cr-q">「${SRC.S[k].text}」<cite>${SRC.cite(SRC.S[k])}</cite></blockquote>` : "").join("")}
        </li>`).join("")}</ol>`;
    }
    $("cr-result").innerHTML = html;
  }

  $("cr-go").addEventListener("click", generate);
  $("cr-again").addEventListener("click", generate);
  $("cr-fate").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) generate(); });

  $("cr-save").addEventListener("click", () => {
    if (!last) return;
    const a = document.createElement("a");
    a.download = `角色相譜_${last.name || "無名"}_${last.face.no}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
  });
  const modal = $("cr-modal");
  $("cr-pro").addEventListener("click", () => { modal.hidden = false; $("cr-modal-close").focus(); });
  $("cr-modal-close").addEventListener("click", () => { modal.hidden = true; });
  modal.addEventListener("click", (e) => { if (e.target === modal) modal.hidden = true; });

  // 一進來先示範一張
  $("cr-fate").value = "他小時候家裡很窮，後來靠陰謀當上大官，最後孤單死去";
  if (!AI_URL) showRead();
  const start = () => generate();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(start); else start();
  if (location.hash === "#debug") window.__cr = { generate, F };
})();
