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

  let busy = false;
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
    if (P.gender) parts.push(`<span class="cr-read-hit">性別<b>${GL[P.gender]}</b></span>`);
    if (P.age) parts.push(`<span class="cr-read-hit">年紀<b>${AL[P.age]}</b></span>`);
    readEl.innerHTML = parts.length
      ? `<span class="cr-read-k">從你寫的讀到</span>${parts.join("")}`
      : `<span class="cr-read-k none">還沒讀到相書對得上的命運</span><span class="cr-read-tip">試著寫時間＋好壞，例如「小時候很窮」「後來當上大官」「最後孤單死去」，或寫個性、職業：殺手、騙子、將軍、溫柔、花心…</span>`;
  }
  let rt = 0;
  $("cr-fate").addEventListener("input", () => { clearTimeout(rt); rt = setTimeout(showRead, 150); });

  function generate() {
    if (busy) return;
    busy = true;
    const paper = canvas.parentElement;
    paper.classList.add("busy");
    // 先讓「刻版中」畫出來，再做重的繪圖，按鈕才不會像當掉
    requestAnimationFrame(() => setTimeout(() => {
      try { generateNow(); } finally { paper.classList.remove("busy"); busy = false; }
    }, 0));
  }
  function generateNow() {
    const text = $("cr-fate").value.trim();
    const parsed = F.parse(text);
    const keys = [...new Set([...parsed.traits, ...chosen])];
    const opts = { gender: getGender() || parsed.gender || null, age: getAge() || parsed.age || null };
    const seed = (Math.random() * 4294967296) >>> 0;
    const face = F.make(keys, opts, seed);
    const name = $("cr-name").value.trim();
    F.draw(canvas, face, { name });
    last = { face, name };
    renderResult(face, text, parsed);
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
  showRead();
  const start = () => generate();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(start); else start();
  if (location.hash === "#debug") window.__cr = { generate, F };
})();
