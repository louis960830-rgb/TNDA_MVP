/*
 * audio.js：背景音樂與音效，全部用 Web Audio 即時合成，不需要音檔
 *
 * 背景音樂：慵懶的電鋼琴 lo-fi（FM 合成電鋼琴＋鋪底和弦＋低音＋輕鼓＋黑膠底噪），
 *          刻意不用五聲音階與古箏，避免太像廟裡算命。依畫面切換氣氛：
 *          calm（平靜）、scan（掃描：加快並加上脈衝琶音）、jiao（擲筊：D 小調、心跳般的鼓）
 * 音效：點燈、按鈕、拖曳、滑桿、翻書、毛筆、鐘聲、筊落地、蓋章、快門……
 *
 * 瀏覽器規定要使用者點擊後才能發聲，所以在「點燈」或第一次點擊時才 init()
 */
(function (root) {
  let ctx = null, master = null, musicBus = null, sfxBus = null, reverb = null, noise = null;
  let musicOn = true, sfxOn = true;
  try {
    musicOn = localStorage.getItem("mianxiang-music") !== "off";
    sfxOn = localStorage.getItem("mianxiang-sfx") !== "off";
  } catch (e) {}

  // ---------- 基礎 ----------
  function makeImpulse(seconds, decay) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  function init() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return; }
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    // 防止爆音的壓縮器
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3;
    master.connect(comp).connect(ctx.destination);

    reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(3.2, 2.6);
    const wet = ctx.createGain(); wet.gain.value = 0.32;
    reverb.connect(wet).connect(master);

    musicBus = ctx.createGain(); musicBus.gain.value = musicOn ? 0.55 : 0;
    sfxBus = ctx.createGain(); sfxBus.gain.value = sfxOn ? 1 : 0;
    musicBus.connect(master); musicBus.connect(reverb);
    sfxBus.connect(master);
    const sfxWet = ctx.createGain(); sfxWet.gain.value = 0.5;
    sfxBus.connect(sfxWet).connect(reverb);

    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  function env(g, t0, a, peak, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  function noiseBurst({ freq, q = 1, peak = 0.1, dur = 0.2, attack = 0.01, type = "bandpass", when = 0, bus = sfxBus, sweepTo = null }) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t0); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
    const g = ctx.createGain();
    env(g, t0, attack, peak, dur);
    src.connect(f).connect(g).connect(bus);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + dur + 0.05);
  }

  function tone({ freq, type = "sine", peak = 0.1, dur = 1, attack = 0.005, when = 0, glideTo = null, bus = sfxBus }) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur * 0.8);
    const g = ctx.createGain();
    env(g, t0, attack, peak, dur);
    o.connect(g).connect(bus);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- 電鋼琴：FM 合成（調變比 1:1 給溫暖的琴身，加一個高頻調變給琴槌的「叮」） ----------
  function ep(freq, { when = 0, vel = 0.12, dur = 2.4, bus = musicBus, bright = 1 } = {}) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const car = ctx.createOscillator();
    car.frequency.value = freq;
    const mod = ctx.createOscillator();
    mod.frequency.value = freq;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(freq * 1.8 * bright, t0);
    mg.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.12), t0 + 0.6);
    mod.connect(mg).connect(car.frequency);
    const tine = ctx.createOscillator();
    tine.frequency.value = freq * 14;
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(freq * 0.9 * bright, t0);
    tg.gain.exponentialRampToValueAtTime(1, t0 + 0.07);
    tine.connect(tg).connect(car.frequency);
    const g = ctx.createGain();
    env(g, t0, 0.004, vel, dur);
    car.connect(g).connect(bus);
    for (const o of [car, mod, tine]) { o.start(t0); o.stop(t0 + dur + 0.05); }
  }

  // ---------- 鋪底和弦（pad）：每個音兩支略微走音的鋸齒波，過低通濾波 ----------
  function pad(notes, when, dur, cutoff) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 0.6;
    lp.frequency.setValueAtTime(cutoff * 0.6, t0);
    lp.frequency.linearRampToValueAtTime(cutoff, t0 + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(cutoff * 0.7, t0 + dur + 1.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.022, t0 + Math.min(1.6, dur * 0.4));
    g.gain.setValueAtTime(0.022, t0 + dur);
    g.gain.linearRampToValueAtTime(0.0001, t0 + dur + 1.5);
    lp.connect(g).connect(musicBus);
    for (const m of notes) {
      for (const d of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = midi(m);
        o.detune.value = d;
        o.connect(lp);
        o.start(t0); o.stop(t0 + dur + 1.6);
      }
    }
  }

  function bass(m, when, dur, vel = 1) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.frequency.value = midi(m);
    const o2 = ctx.createOscillator();
    o2.type = "triangle"; o2.frequency.value = midi(m + 12);
    const g2 = ctx.createGain(); g2.gain.value = 0.25;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.11 * vel, t0 + 0.03);
    g.gain.setTargetAtTime(0.06 * vel, t0 + 0.1, 0.4);
    g.gain.setTargetAtTime(0.0001, t0 + dur, 0.15);
    o.connect(g); o2.connect(g2).connect(g);
    g.connect(musicBus);
    o.start(t0); o2.start(t0);
    o.stop(t0 + dur + 0.8); o2.stop(t0 + dur + 0.8);
  }

  // 柔和的電子脈衝（掃描時的琶音）
  function pulse(m, when, vel = 0.05) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = "triangle"; o.frequency.value = midi(m);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(3200, t0);
    lp.frequency.exponentialRampToValueAtTime(500, t0 + 0.2);
    const g = ctx.createGain();
    env(g, t0, 0.003, vel, 0.28);
    o.connect(lp).connect(g).connect(musicBus);
    o.start(t0); o.stop(t0 + 0.32);
  }

  function kick(when, vel = 1) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(115, t0);
    o.frequency.exponentialRampToValueAtTime(44, t0 + 0.22);
    const g = ctx.createGain();
    env(g, t0, 0.004, 0.24 * vel, 0.32);
    o.connect(g).connect(musicBus);
    o.start(t0); o.stop(t0 + 0.36);
  }
  function hat(when, vel = 1) {
    noiseBurst({ freq: 8000, q: 0.8, peak: 0.016 * vel, dur: 0.045, attack: 0.002, type: "highpass", when, bus: musicBus });
  }
  function rim(when, vel = 1) {
    noiseBurst({ freq: 1900, q: 1.6, peak: 0.05 * vel, dur: 0.11, attack: 0.002, when, bus: musicBus });
    tone({ freq: 340, type: "triangle", peak: 0.025 * vel, dur: 0.06, attack: 0.001, when, bus: musicBus });
  }

  // 黑膠底噪：極輕的沙沙聲與爆點，給整首一點溫度
  function startCrackle() {
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * 0.05;
      if (Math.random() < 0.0004) d[i] = (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.6);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = "bandpass"; hp.frequency.value = 2500; hp.Q.value = 0.5;
    const g = ctx.createGain(); g.gain.value = 0.05;
    src.connect(hp).connect(g).connect(musicBus);
    src.start();
    return g;
  }

  // ---------- 背景音樂：慵懶的電鋼琴 lo-fi，不走五聲音階，比較像深夜的工作室 ----------
  // v：和弦聲部（MIDI），b：低音
  const PROG = {
    // 平靜：C 大調的 Fmaj9 → Em7 → Dm9 → Cmaj9，每個和弦兩小節
    calm: { bpm: 74, bars: 2, cutoff: 1100, chords: [
      { v: [57, 60, 64, 67], b: 41 }, { v: [55, 59, 62, 64], b: 40 },
      { v: [53, 57, 60, 64], b: 38 }, { v: [52, 55, 59, 62], b: 36 }] },
    // 掃描：快一點、一小節換一次，加上脈衝琶音
    scan: { bpm: 92, bars: 1, cutoff: 1600, chords: [
      { v: [55, 59, 60, 64], b: 45 }, { v: [57, 60, 64, 67], b: 41 },
      { v: [52, 55, 59, 62], b: 36 }, { v: [55, 57, 62, 64], b: 43 }] },
    // 擲筊：D 小調，暗一點、慢一點，像心跳
    jiao: { bpm: 66, bars: 2, cutoff: 700, chords: [
      { v: [53, 57, 62, 64], b: 38 }, { v: [58, 62, 65, 69], b: 34 },
      { v: [58, 62, 65, 69], b: 43 }, { v: [55, 57, 62, 64], b: 45 }] },
  };
  // 電鋼琴的句型：[第幾個十六分音符, 用和弦的第幾個音, 往上幾個八度]
  const RIFFS = [
    [[0, 0, 1], [6, 2, 1], [10, 1, 1], [16, 3, 1], [22, 2, 1], [28, 1, 1]],
    [[0, 1, 1], [3, 2, 1], [8, 3, 1], [14, 2, 1], [20, 0, 2], [26, 3, 1]],
    [[2, 3, 1], [6, 2, 1], [12, 1, 1], [18, 0, 1], [24, 2, 1], [27, 3, 1], [30, 0, 2]],
    [[0, 2, 1], [4, 3, 1], [12, 0, 2], [20, 3, 1], [24, 1, 1]],
  ];

  const Music = {
    timer: 0, nextTime: 0, step: 0, mood: "calm", chordIdx: -1, riff: RIFFS[0], crackle: null,
    start() {
      if (!ctx || this.timer) return;
      this.nextTime = ctx.currentTime + 0.15;
      this.step = 0;
      if (!this.crackle) this.crackle = startCrackle();
      this.timer = setInterval(() => this.schedule(), 60);
    },
    setMood(m) {
      if (!PROG[m] || m === this.mood) return;
      this.mood = m;
      this.step = 0; // 下一拍就換到新氣氛的和弦
    },
    /** 轉場時把音樂壓低一點，讓轉場音效出來 */
    duck(seconds = 2.2) {
      if (!ctx || !musicOn) return;
      const t = ctx.currentTime;
      musicBus.gain.cancelScheduledValues(t);
      musicBus.gain.setTargetAtTime(0.2, t, 0.15);
      musicBus.gain.setTargetAtTime(0.55, t + seconds, 0.6);
    },
    schedule() {
      const P = PROG[this.mood];
      const s16 = 60 / P.bpm / 4;
      while (this.nextTime < ctx.currentTime + 0.3) {
        this.playStep(Math.max(0, this.nextTime - ctx.currentTime), s16, P);
        this.nextTime += s16;
        this.step++;
      }
    },
    playStep(when, s16, P) {
      const per = 16 * P.bars;
      const sIn = this.step % per;
      const sBar = this.step % 16;
      if (sIn === 0) {
        this.chordIdx = (this.chordIdx + 1) % P.chords.length;
        const ch = P.chords[this.chordIdx];
        pad(ch.v, when, per * s16, P.cutoff);
        bass(ch.b, when, per * s16 * (this.mood === "jiao" ? 0.9 : 0.45));
        this.riff = RIFFS[Math.floor(Math.random() * RIFFS.length)];
      }
      const ch = P.chords[this.chordIdx];
      // 搖擺：反拍的十六分音符稍微往後拖，聽起來比較放鬆
      const sw = sBar % 4 === 2 ? s16 * 0.22 : 0;
      const w = when + sw;

      // 鼓
      if (this.mood === "calm") {
        if (sBar === 0 || sBar === 10) kick(when, 0.5);
        if (sBar === 4 || sBar === 12) rim(when, 0.4);
        if (sBar % 2 === 0) hat(w, sBar % 4 === 0 ? 0.6 : 0.35);
      } else if (this.mood === "scan") {
        if (sBar === 0 || sBar === 7 || sBar === 10) kick(when, 0.75);
        if (sBar === 4 || sBar === 12) rim(when, 0.6);
        hat(w, sBar % 2 === 0 ? 0.8 : 0.35);
        // 脈衝琶音：和弦音上下來回
        const order = [0, 1, 2, 3, 2, 1];
        if (sBar % 2 === 0) pulse(ch.v[order[(this.step / 2) % order.length | 0]] + 12, w, 0.035);
      } else {
        if (sBar === 0) kick(when, 0.9);
        if (sBar === 3) kick(when, 0.5);
        if (sBar === 12 && Math.random() < 0.5) rim(when, 0.25);
      }

      // 電鋼琴
      const density = this.mood === "jiao" ? 0.5 : this.mood === "scan" ? 0.7 : 0.85;
      for (const [st, ti, oct] of this.riff) {
        if (st === sIn % 32 && Math.random() < density) {
          const m = ch.v[ti % ch.v.length] + 12 * (this.mood === "jiao" ? oct - 1 : oct);
          ep(midi(m), { when: w, vel: 0.09 + Math.random() * 0.06, dur: 2.6 });
        }
      }
      // 每段和弦開頭輕輕刷一下整個和弦
      if (sIn === 0 && this.mood !== "scan") {
        ch.v.forEach((m, k) => ep(midi(m), { when: when + k * 0.025, vel: 0.045, dur: 3.2, bright: 0.6 }));
      }
    },
  };

  // 切換項目時的單音：C 大調五聲的高音區
  const NOTE_SET = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96];

  // ---------- 對外介面 ----------
  const api = {
    init,
    get musicOn() { return musicOn; },
    get sfxOn() { return sfxOn; },
    toggleMusic() {
      init();
      musicOn = !musicOn;
      try { localStorage.setItem("mianxiang-music", musicOn ? "on" : "off"); } catch (e) {}
      if (musicBus) musicBus.gain.setTargetAtTime(musicOn ? 0.55 : 0, ctx.currentTime, 0.2);
      if (musicOn) Music.start();
      return musicOn;
    },
    toggleSfx() {
      init();
      sfxOn = !sfxOn;
      try { localStorage.setItem("mianxiang-sfx", sfxOn ? "on" : "off"); } catch (e) {}
      if (sfxBus) sfxBus.gain.setTargetAtTime(sfxOn ? 1 : 0, ctx.currentTime, 0.05);
      return sfxOn;
    },
    startMusic() { init(); Music.start(); },
    setMood(m) { if (ctx) Music.setMood(m); },
    duck(s) { Music.duck(s); },

    // ----- 音效 -----
    /** 點燈：火柴劃過＋暖光湧起 */
    lamp() {
      noiseBurst({ freq: 3500, q: 0.7, peak: 0.12, dur: 0.25, attack: 0.01, sweepTo: 900 });
      noiseBurst({ freq: 600, q: 0.5, peak: 0.06, dur: 1.4, attack: 0.3, type: "lowpass", when: 0.15 });
      [60, 64, 67, 71, 74].forEach((m, i) => ep(midi(m), { when: 0.35 + i * 0.08, vel: 0.12, dur: 2.8, bus: sfxBus }));
    },
    /** 一般按鈕：木魚般的輕敲 */
    click() {
      tone({ freq: 1250, type: "sine", peak: 0.05, dur: 0.07, attack: 0.002 });
      tone({ freq: 640, type: "triangle", peak: 0.03, dur: 0.06, attack: 0.002 });
    },
    /** 細小的刻度聲（拖曳、滑桿） */
    tick() { tone({ freq: 2200, peak: 0.018, dur: 0.035, attack: 0.001 }); },
    /** 撥一個音：切換項目時用，idx 決定音高 */
    note(idx = 0, vel = 0.4) { ep(midi(NOTE_SET[idx % NOTE_SET.length]), { vel: vel * 0.4, bus: sfxBus, dur: 1.8 }); },
    /** 和弦：流年換段、結果揭曉 */
    chord(kind = "good") {
      const sets = { good: [60, 64, 67, 71, 74], neutral: [57, 60, 64, 67], caution: [55, 58, 62, 65] };
      sets[kind].forEach((m, k) => ep(midi(m + 12), { when: k * 0.06, vel: 0.11, bus: sfxBus, dur: 2.4, bright: kind === "caution" ? 0.5 : 1 }));
    },
    /** 轉場：低沉的鐘聲 */
    gong() {
      [[98, 0.16, 3.4], [196.4, 0.07, 2.6], [294.8, 0.04, 2.0], [392.6, 0.025, 1.4], [523, 0.012, 1.0]]
        .forEach(([f, p, d]) => tone({ freq: f, peak: p, dur: d, attack: 0.004 }));
      noiseBurst({ freq: 300, q: 0.7, peak: 0.05, dur: 0.6, type: "lowpass" });
    },
    /** 墨色暈開的風聲 */
    whoosh(dur = 0.6) { noiseBurst({ freq: 400, q: 0.8, peak: 0.07, dur, attack: dur * 0.5, sweepTo: 2400 }); },
    /** 一筆毛筆：短促的沙沙聲 */
    brush(dur = 0.18) { noiseBurst({ freq: 2400 + Math.random() * 800, q: 0.8, peak: 0.04, dur, attack: dur * 0.3 }); },
    /** 翻書頁 */
    page() {
      noiseBurst({ freq: 3200, q: 0.9, peak: 0.07, dur: 0.22, attack: 0.03 });
      noiseBurst({ freq: 1800, q: 1.2, peak: 0.045, dur: 0.16, attack: 0.01, when: 0.12 });
    },
    /** 書封落下的悶響 */
    bookThump() {
      tone({ freq: 120, peak: 0.08, dur: 0.18, attack: 0.003 });
      noiseBurst({ freq: 500, q: 0.6, peak: 0.05, dur: 0.12, attack: 0.002, type: "lowpass" });
    },
    /** 掃描開始 */
    sweep() { tone({ freq: 320, glideTo: 960, peak: 0.045, dur: 0.9, attack: 0.05 }); },
    /** 臉部網格浮現的光點聲 */
    shimmer() {
      [2637, 3136, 3520, 4186].forEach((f, i) => tone({ freq: f, peak: 0.012, dur: 0.6, attack: 0.002, when: i * 0.05 }));
    },
    /** 對準時，穩定度慢慢上升的提示 */
    rise() { tone({ freq: 440, glideTo: 880, peak: 0.02, dur: 1.4, attack: 0.3 }); },
    /** 找不到臉 */
    lost() { tone({ freq: 160, glideTo: 110, peak: 0.05, dur: 0.3, attack: 0.01 }); },
    /** 提示音 */
    ding() { tone({ freq: 1760, peak: 0.05, dur: 0.6 }); tone({ freq: 2637, peak: 0.02, dur: 0.4, when: 0.05 }); },
    /** 拋筊出手 */
    toss() { noiseBurst({ freq: 900, q: 0.7, peak: 0.08, dur: 0.35, attack: 0.05, sweepTo: 3000 }); },
    /** 筊落地：木頭碰撞 */
    clack(vol = 1, when = 0) {
      noiseBurst({ freq: 1300, q: 4, peak: 0.16 * vol, dur: 0.07, attack: 0.002, when });
      tone({ freq: 720, type: "triangle", peak: 0.08 * vol, dur: 0.09, attack: 0.002, when });
      tone({ freq: 1180, type: "triangle", peak: 0.04 * vol, dur: 0.06, attack: 0.002, when: when + 0.01 });
    },
    /** 蓋章 */
    stamp() {
      noiseBurst({ freq: 180, q: 0.8, peak: 0.12, dur: 0.18, attack: 0.003, type: "lowpass" });
      tone({ freq: 140, peak: 0.08, dur: 0.25, attack: 0.003 });
    },
    /** 存圖：相機快門 */
    shutter() {
      noiseBurst({ freq: 2500, q: 0.8, peak: 0.1, dur: 0.05, attack: 0.001 });
      noiseBurst({ freq: 1800, q: 0.8, peak: 0.08, dur: 0.06, attack: 0.001, when: 0.08 });
    },
    /** 部位過場：進場的風聲往上捲，底下一聲低沉的咚 */
    partIn() {
      noiseBurst({ freq: 300, q: 0.9, peak: 0.07, dur: 0.55, attack: 0.35, sweepTo: 3200 });
      tone({ freq: 70, glideTo: 38, peak: 0.16, dur: 0.7, attack: 0.01 });
      tone({ freq: 220, glideTo: 440, peak: 0.018, dur: 0.6, attack: 0.3 });
    },
    /** 部位過場：描出輪廓時一串往上爬的細碎光點聲 */
    partTrace(dur = 0.5) {
      const n = 9;
      for (let i = 0; i < n; i++) {
        tone({ freq: 1500 * Math.pow(2, i / 7), peak: 0.012, dur: 0.14, attack: 0.002, when: (i / n) * dur });
      }
      noiseBurst({ freq: 6000, q: 0.7, peak: 0.02, dur, attack: dur * 0.6, type: "highpass" });
    },
    /** 部位過場：鎖定部位，電鋼琴兩個音＋一聲清亮的「叮」，音高依第幾項變化 */
    partLock(idx = 0) {
      const root = NOTE_SET[idx % 7] - 12;
      ep(midi(root), { vel: 0.13, dur: 2.2, bus: sfxBus });
      ep(midi(root + 7), { when: 0.05, vel: 0.1, dur: 2.2, bus: sfxBus });
      tone({ freq: midi(root + 24), peak: 0.03, dur: 0.5, attack: 0.002, when: 0.02 });
      tone({ freq: 90, glideTo: 55, peak: 0.08, dur: 0.3, attack: 0.003 });
    },
    /** 錯誤 */
    error() { tone({ freq: 220, type: "triangle", peak: 0.06, dur: 0.25 }); tone({ freq: 185, type: "triangle", peak: 0.06, dur: 0.35, when: 0.15 }); },
  };
  root.Sound = api;
})(window);
