/**
 * AI 真實變老（付費功能）
 * 把流年取景範圍內的照片送到 Cloudflare 中繼，請 Gemini 圖片模型畫出每 10 歲的樣子。
 * 免費版仍是 aging.js 的程式運算；這裡只在使用者解鎖後才會把照片送出。
 *
 * AIAging.generate({ snapshot, crop, now, code, onProgress }) → Promise<set>
 * AIAging.draw(ctx, set, age, dx, dy, dw, dh) → 有畫就回傳 true（age 不在 AI 範圍就回 false）
 */
(function (root) {
  const url = () => (root.MXG_CONFIG && root.MXG_CONFIG.aiUrl) || "";

  function cropCanvas(snapshot, crop, maxSide = 896) {
    const sc = Math.min(1, maxSide / Math.max(crop.cw, crop.ch));
    const cv = document.createElement("canvas");
    cv.width = Math.round(crop.cw * sc); cv.height = Math.round(crop.ch * sc);
    cv.getContext("2d").drawImage(snapshot, crop.x0, crop.y0, crop.cw, crop.ch, 0, 0, cv.width, cv.height);
    return cv;
  }

  /** 從現在的下一個整十歲開始，到 90 歲，每 10 歲一張 */
  function targetAges(now) {
    const out = [];
    for (let a = Math.floor(now / 10) * 10 + 10; a <= 90; a += 10) if (a - now >= 5) out.push(a);
    return out;
  }

  function loadImg(src) {
    return new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error("圖片讀不出來")); im.src = src; });
  }

  async function one(b64, from, to, code) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
    try {
      const r = await fetch(url(), { method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ mode: "age", image: b64, from, to, code }) });
      const d = await r.json();
      if (!r.ok) { const e = new Error(d.error || "AI 沒有回應"); e.status = r.status; throw e; }
      return loadImg(`data:${d.mime};base64,${d.image}`);
    } catch (e) {
      if (e.name === "AbortError") throw new Error("AI 太久沒回應");
      throw e;
    } finally { clearTimeout(t); }
  }

  async function generate({ snapshot, crop, now, code, onProgress, onFrame }) {
    if (!url()) throw new Error("這個網站還沒接上 AI");
    const base = cropCanvas(snapshot, crop);
    const b64 = base.toDataURL("image/jpeg", 0.9).split(",")[1];
    const ages = targetAges(now);
    const set = { now, crop, base, frames: [{ age: now, img: base }] };
    for (let i = 0; i < ages.length; i++) {
      if (onProgress) onProgress(i / ages.length, ages[i]);
      let img;
      try { img = await one(b64, now, ages[i], code); }
      catch (e) {
        // 第一張就失敗（解鎖碼錯、沒開通付費）直接停；後面失敗就用已經生好的
        if (i === 0) throw e;
        break;
      }
      set.frames.push({ age: ages[i], img });
      if (onFrame) onFrame(set);
    }
    if (onProgress) onProgress(1);
    return set;
  }

  /** 以 cover 方式把圖片畫進框裡（AI 回傳的比例可能和原圖略有不同） */
  function cover(c, img, dx, dy, dw, dh) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const s = Math.max(dw / iw, dh / ih), w = iw * s, h = ih * s;
    c.drawImage(img, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h);
  }

  function draw(c, set, age, dx, dy, dw, dh) {
    const fr = set.frames;
    if (!set || fr.length < 2 || age < set.now) return false;
    const last = fr[fr.length - 1];
    if (age > last.age + 4) return false;
    let a = fr[0], b = fr[0];
    for (let i = 0; i < fr.length - 1; i++) if (age >= fr[i].age && age <= fr[i + 1].age) { a = fr[i]; b = fr[i + 1]; break; }
    if (age >= last.age) a = b = last;
    // 兩張之間很快地溶接，大部分時間停在某一張上，減少疊影
    let t = a === b ? 0 : (age - a.age) / (b.age - a.age);
    t = Math.min(1, Math.max(0, (t - 0.35) / 0.3));
    c.save(); c.beginPath(); c.rect(dx, dy, dw, dh); c.clip();
    cover(c, a.img, dx, dy, dw, dh);
    if (t > 0) { c.globalAlpha = t; cover(c, b.img, dx, dy, dw, dh); }
    c.restore();
    return true;
  }

  root.AIAging = { generate, draw, targetAges, available: () => !!url() };
})(window);
