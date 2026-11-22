/*
 * rules.js：分級門檻、相法判讀與解說
 * 原則（2026-11-22 改）：
 *   1. 每個判讀都附古籍原文（sources.js），書名、篇名、段號俱全，可回原書核對。
 *   2. 只說原文說過的話；原文沒有的說法一律不寫。鏡頭量不到的（氣色、紋路、眼神），直說量不到。
 *   3. 照原文直說，好壞都講，不修飾；建議另外標明「建議（非相書原文）」。
 *
 * 每個項目輸出：verdict / score（+1 / 0 / −1）、short（一句結論）、sources（原文）、advice（建議）
 *
 * TODO（微調期）：THRESH 是依一般臉部比例估的初版，要用校準數據重訂。
 */
(function (root) {
  const SRC = (typeof window !== "undefined" ? window.Sources : require("./sources.js"));
  const S = SRC.S;

  // ---------- 分級門檻（可調） ----------
  const THRESH = {
    santingEven: 0.06, santingRough: 0.20,      // 三庭差距（÷ 平均）
    eyeLong: 0.30, eyeRound: 0.40,              // 眼高 ÷ 眼長：小於 0.30 細長，大於 0.40 圓
    shapeWoodLW: 1.45,                          // 臉長 ÷ 臉寬，大於為木形（瘦長）
    shapeFireJawFore: 1.12,                     // 下顎寬 ÷ 額寬，大於為火形（上尖下闊）
    shapeEarthLW: 1.22, shapeEarthJaw: 0.78,    // 臉短而下顎寬為土形（敦厚）
    shapeMetalJawFace: 0.82,                    // 下顎寬 ÷ 臉寬，大於為金形（方）；其餘為水形（圓）
    yintangWide: 0.95, yintangNarrow: 0.75,     // 兩眉內端距離 ÷ 單眼寬
    browOver: 0.03, browShort: -0.03,           // 眉尾超出眼尾 ÷ 單眼寬
    lidWide: 0.60, lidNarrow: 0.42,             // 眉眼距 ÷ 單眼寬
    noseLong: 0.29, noseShort: 0.26,            // 鼻長 ÷ 臉長
    alarWide: 1.15, alarNarrow: 1.00,           // 鼻翼寬 ÷ 內眼角距
    mouthWide: 0.88, mouthSmall: 0.78,          // 嘴寬 ÷ 瞳距
    cornerUp: 0.015, cornerDown: -0.015,        // 嘴角高低 ÷ 嘴寬
    lipUpperThin: 0.55,                         // 上唇厚 ÷ 下唇厚，小於為上唇薄
    lipThin: 0.22,                              // 兩唇總厚 ÷ 嘴寬，小於為唇薄
    philtrumLong: 0.24, philtrumShort: 0.18,    // 人中長 ÷ 下庭長
    chinSquare: 0.62, chinPointed: 0.50,        // 下巴寬 ÷ 下顎寬
  };

  const SEG_NAME = { upper: "上庭", middle: "中庭", lower: "下庭" };
  const SEG_AGE = { upper: "初主", middle: "中主", lower: "末主" };

  const f2 = (v) => v.toFixed(2);
  const pct = (v) => `${Math.round(v * 100)}%`;
  const clamp1 = (v) => Math.max(-1, Math.min(1, v));
  const verdictOf = (score) => (score > 0 ? "good" : score < 0 ? "caution" : "neutral");

  // ---------- 1. 三庭 ----------
  const SANTING_LONG = {
    upper: { t: "上庭長", src: [S.santingLun, S.sancai, S.santingJue],
      r: "你的上庭最長。《神相全編・三停論》說「上停長而豐隆，方而廣闊者，主貴也」；三才論把額頭當作「天」，稱「有天者貴」。相書看上庭主的是名位與出頭的運。" },
    middle: { t: "中庭長", src: [S.santingLun, S.sancai, S.santingJue],
      r: "你的中庭最長。《神相全編・三停論》說「中停隆而直峻而靜者，主壽也」；三才論把鼻當作「人」，稱「有人者壽」；口訣又說「中停長，近君王」。相書看中庭主壽，也主親近貴人。" },
    lower: { t: "下庭長", src: [S.santingLun, S.sancai, S.santingJue],
      r: "你的下庭最長。《神相全編・三停論》說「下停平而滿端而厚者，主富也」；三才論把下巴當作「地」，稱「有地者富」。相書看下庭主富，也主田產與晚景。" },
  };
  const SANTING_SHORT = {
    upper: { t: "上庭短", src: [S.santingLun, S.sanxiang],
      r: "上庭短。《神相全編・三停論》原文：「若上停尖狹缺陷者，主多刑厄之災，防克父母早賤之相也。」三相所主又說「額尖初主災」。照原文直說：早年多災，和父母緣淺，出身與起點較低。",
      a: "早年基礎不足，就把功夫下在能力上：學一門扎實的本事，比等運氣可靠。" },
    middle: { t: "中庭短", src: [S.santingShort],
      r: "中庭短。《神相全編・三停論》原文：「中停短促編塌者，主不仁不義，智識短少，不得兄弟妻子之力，有主中年破損也。」照原文直說：相書認為這種人見識不足，得不到兄弟、妻子的助力，中年會有破損。",
      a: "中年這段不要把全部身家押在一件事上；重要的事多聽家人和朋友的意見，把關係經營好。" },
    lower: { t: "下庭短", src: [S.sancai, S.sanxiang],
      r: "下庭短。三才論說下巴「欲方而闊，名曰有地者富」，下庭短就是「地」不足；三相所主說「欲知晚景事，地閣喜方高」。照原文直說：相書以下庭看晚景，下庭短，晚運缺少依靠。",
      a: "晚年要靠前面的積累：趁中年運勢還在，替老年存錢、經營家人關係。" },
  };

  function evalSanting(s, cls) {
    const base = {
      key: "santing", name: "三庭",
      define: "髮際到眉為上庭，眉到准頭（鼻頭）為中庭，准頭到地閣（下巴）為下庭。《神相全編》等古籍寫作「三停」",
      big: `1 : ${f2(s.ratio.middle)} : ${f2(s.ratio.lower)}`,
      values: [
        { label: "上庭", value: pct(s.share.upper) },
        { label: "中庭", value: pct(s.share.middle) },
        { label: "下庭", value: pct(s.share.lower) },
      ],
      note: `三段差距 ${pct(cls.spread)}（小於 ${pct(THRESH.santingEven)} 視為平等，大於 ${pct(THRESH.santingRough)} 視為懸殊）`,
      santing: cls,
    };
    if (cls.type === "even") {
      return { ...base, title: "三庭平等",
        sources: [S.santingJue, S.santingShort],
        reading: "你的三庭長短相近。相書把這種臉列為上相：《神相全編・三才三停論》說「三停平等，富貴榮顯」，三停論又說「三停皆稱，乃為上相之人也」。",
        extra: null, score: 1, verdict: "good", short: "三庭平等，富貴榮顯", advice: null };
    }
    const L = SANTING_LONG[cls.longest], Sh = SANTING_SHORT[cls.shortest];
    const rough = cls.spread > THRESH.santingRough;
    const srcs = [...L.src];
    for (const x of Sh.src) if (!srcs.includes(x)) srcs.push(x);
    return { ...base,
      title: `${L.t}、${Sh.t}`,
      sources: srcs,
      reading: L.r,
      extra: Sh.r + (rough ? `另外，你的三庭差距達 ${pct(cls.spread)}，屬於明顯不均；三停論以「三停皆稱」為上相，反過來說，差距越大，一生起落越大。` : ""),
      score: rough ? -1 : 0, verdict: rough ? "caution" : "neutral",
      short: `${L.t}${Sh.t}`,
      advice: Sh.a,
    };
  }

  // ---------- 2. 眼（眼型） ----------
  function evalEyes(e, eyesRatio) {
    const base = {
      key: "eyes", name: "眼",
      define: "眼為監察官；看眼型細長或圓。相書最重的「眼神」鏡頭量不到",
      big: `開合比 ${f2(e.open)}`,
      values: [
        { label: "眼高／眼長", value: f2(e.open) },
        { label: "五眼比例", value: `臉寬 ${eyesRatio.faceRatio.toFixed(1)} 眼、眼距 ${f2(eyesRatio.gapRatio)} 眼` },
      ],
      note: `小於 ${THRESH.eyeLong} 為細長、大於 ${THRESH.eyeRound} 為圓。「三庭五眼」是畫論比例，相書不以此論吉凶，僅列參考`,
    };
    if (e.open < THRESH.eyeLong) {
      return { ...base, title: "眼型細長",
        sources: [S.jianchaguan, S.hedu, S.gongdu, S.wufa],
        reading: "你的眼型細長。這是相書最看重的眼型：《神相全編・五官說》以「細長極寸」為監察官成；四瀆篇說「小長則貴」；《公篤相法》說長眼「為鳳目之形，主大貴」。《神相全編・五法》又說「問貴在眼」。",
        extra: "但相書同樣強調眼要「含藏不露，黑白分明」，眼神好壞鏡頭量不到，這部分不在判讀之內。",
        score: 1, verdict: "good", short: "眼細長，主貴", advice: null };
    }
    if (e.open > THRESH.eyeRound) {
      return { ...base, title: "眼型偏圓",
        sources: [S.hedu, S.jianchaguan],
        reading: "你的眼型偏圓。《鬼谷子神奇相法全書・四瀆》原文：「目為河瀆……圓則多夭。」照原文直說，相書認為眼圓主多夭之憂；監察官則以「細長」為成，眼圓不在其列。",
        extra: "眼神好壞鏡頭量不到，這部分不在判讀之內。",
        score: -1, verdict: "caution", short: "眼偏圓，四瀆篇說「圓則多夭」",
        advice: "（建議，非相書原文）定期做健康檢查，不熬夜、不冒不必要的險。" };
    }
    return { ...base, title: "眼型適中",
      sources: [S.jianchaguan, S.hedu],
      reading: "你的眼型不細長也不圓。相書在眼型上對這種眼沒有特別的吉凶斷語；論眼的重點在「含藏不露，黑白分明，瞳子端定」，也就是眼神，這部分鏡頭量不到。",
      extra: null, score: 0, verdict: "neutral", short: "眼型適中", advice: null };
  }

  // ---------- 3. 臉型（五行形相） ----------
  const ELEMENTS = {
    wood: { name: "木形", shape: "瘦長", poem: "木瘦", gain: "似木得木，貲財足", tunan: "木形瘦直骨節堅，色帶青兮人卓犖", wx: "木人多華而雅", weak: null },
    fire: { name: "火形", shape: "上尖下闊", poem: "上尖下闊名為火", gain: "似火得火，見機果", tunan: "火形豐銳赤焦燥，反露氣枯無常好", wx: "火人自貴性急", weak: "火人自貴性急；火形「反露氣枯無常好」" },
    earth: { name: "土形", shape: "敦厚", poem: "土形敦厚背如龜", gain: "似土得土，厚櫃庫", tunan: "土形敦厚色黃光，臀背露兮性樂靜", wx: null, weak: null },
    metal: { name: "金形", shape: "方正", poem: "金方", gain: "似金得金，剛毅深", tunan: "金形方正色潔白，肉不盈兮骨不薄", wx: "金人剛強自用", weak: "金人剛強自用" },
    water: { name: "水形", shape: "圓肥", poem: "水主肥", gain: "似水得水，文學貴", tunan: "水形圓厚重而黑，腹垂背聳真氣魄", wx: "水人開通智慧", weak: null },
  };
  const ELEMENT_ADVICE = {
    fire: "（建議，非相書原文）脾氣上來時先不做決定；運勢好時多存一點。",
    metal: "（建議，非相書原文）意見不同時先聽完對方的理由；不是每件事都要贏。",
  };

  function evalShape(sh) {
    let k;
    const jawFore = 1 / sh.foreJaw;
    if (sh.lw > THRESH.shapeWoodLW) k = "wood";
    else if (jawFore > THRESH.shapeFireJawFore) k = "fire";
    else if (sh.lw < THRESH.shapeEarthLW) k = sh.jawFace >= THRESH.shapeEarthJaw ? "earth" : "water";
    else if (sh.jawFace > THRESH.shapeMetalJawFace) k = "metal";
    else k = "water";
    const el = ELEMENTS[k];
    const srcs = [S.wuxingPoem, S.wuxing630, S.tunan];
    if (el.wx) srcs.push(S.wxdy);
    return {
      key: "shape", name: "臉型", title: `${el.name}（${el.shape}）`,
      define: "依臉的長寬比、額頭與下顎的寬度，歸入金、木、水、火、土五行形相",
      big: el.name,
      values: [
        { label: "長寬比", value: f2(sh.lw) },
        { label: "下顎／額寬", value: f2(jawFore) },
        { label: "下顎／臉寬", value: f2(sh.jawFace) },
      ],
      note: "相書五行形相還看膚色、骨肉、背腹，這裡只依臉型輪廓判斷",
      sources: srcs,
      reading: `你的臉型屬${el.name}（${el.shape}）。相書口訣「${el.poem}」。《神相全編》說「${el.gain}」；陳圖南云：「${el.tunan}。」`,
      extra: el.wx ? `隋代《五行大義》論性情：「${el.wx}。」` : null,
      score: 0, verdict: "neutral", element: k,
      short: `${el.name}：${el.gain}`,
      weak: el.weak ? `${el.name}：${el.weak}` : null,
      advice: ELEMENT_ADVICE[k] || null,
    };
  }

  // ---------- 4. 印堂（命宮） ----------
  function evalYintang(y) {
    const base = {
      key: "yintang", name: "印堂",
      define: "兩眉之間，十二宮的命宮，也稱官祿宮",
      big: `${f2(y.ratio)} 個眼寬`,
      values: [{ label: "兩眉內端距離", value: `${f2(y.ratio)} 個眼寬` }],
      note: `大於 ${THRESH.yintangWide} 為寬、小於 ${THRESH.yintangNarrow} 為窄。相書也看印堂的明暗與紋路，鏡頭量不到`,
    };
    if (y.ratio > THRESH.yintangWide) {
      return { ...base, title: "印堂寬廣",
        sources: [S.yintangGuang, S.meiyuKuan, S.kuanda, S.minggong],
        reading: "你的印堂寬廣。《鬼谷子神奇相法全書》說「印堂廣雙分入鬢，卿相位何疑」，又說「印堂是官祿宮，若得眉宇寬，則為官平生安穩」；《神相全編》論寬大之人，列有「印堂開闊」。照原文：主仕途安穩、為人寬大。",
        extra: null, score: 1, verdict: "good", short: "印堂寬，官祿安穩、為人寬大", advice: null };
    }
    if (y.ratio < THRESH.yintangNarrow) {
      return { ...base, title: "印堂狹窄",
        sources: [S.minggongLun, S.meiyuKuan, S.minggong],
        reading: "你的印堂窄，兩眉相逼。相書最忌眉交：《神相全編・命宮論》說「眉交者，身命早傾」；反過來，《鬼谷子神奇相法全書》說要「眉宇寬」才「為官平生安穩」。你雖未到兩眉相連，但方向上正是相書所忌。",
        extra: null, score: -1, verdict: "caution", short: "印堂窄，相書所忌（眉交身命早傾）",
        advice: "（建議，非相書原文）遇到卡住的事別一個人悶著想，說出來或寫下來；重大決定隔一晚再做。" };
    }
    return { ...base, title: "印堂適中",
      sources: [S.minggong, S.minggongLun],
      reading: "你的印堂寬窄適中，不在相書稱許的「廣」，也不在所忌的「眉交」。命宮論說「印堂要明潤，主壽長久」，重點在明暗光潤，這部分鏡頭量不到。",
      extra: null, score: 0, verdict: "neutral", short: "印堂適中", advice: null };
  }

  // ---------- 5. 眉（兄弟宮）與眉眼距（田宅宮） ----------
  function evalBrow(b) {
    let s1 = 0, s2 = 0, t1, r1, t2 = null, r2;
    const srcs = [];
    if (b.ext > THRESH.browOver) {
      s1 = 1; t1 = "眉長過目";
      r1 = "你的眉毛比眼睛長，眉長過目。《神相全編・兄弟》說「眉長過目，三四兄弟無刑」；兄弟宮論說「長秀則兄弟和睦」；引《萬金相》：「眉長於目，兄弟五六。」照原文：手足多、和睦。";
      srcs.push(S.xiongdi, S.xiongdiLun, S.wanjin);
    } else if (b.ext < THRESH.browShort) {
      s1 = -1; t1 = "眉短於目";
      r1 = "你的眉毛比眼睛短。《神相全編・兄弟宮論》原文：「短促不足，則有分離孤獨。」引《萬金相》：「短不及目，兄弟不足。縱有一兩，非是同腹。」引《廣鑑集》：「若短不及目者，難為兄弟。縱有二三四，終須不靠也。」照原文直說：手足緣薄，有兄弟也靠不住，容易分離孤獨。";
      srcs.push(S.xiongdiLun, S.wanjin, S.guangjian465);
    } else {
      t1 = "眉目齊長";
      r1 = "你的眉毛和眼睛差不多長。《神相全編》引《萬金相》：「與目同等，兄弟一兩。」照原文：手足不多。";
      srcs.push(S.wanjin);
    }
    if (b.lidGap > THRESH.lidWide) {
      s2 = 1; t2 = "眉高";
      r2 = "眉眼相距寬（眉高）。《神相全編・田宅》說「鳳目高眉，置稅三州五縣」，主田產豐厚。不過相書說法不一：《神相鐵關刀》認為「眉高則創業阻」。這裡依《神相全編》判為有利。";
      srcs.push(S.tianzhai, S.tieguandao);
    } else if (b.lidGap < THRESH.lidNarrow) {
      s2 = -1; t2 = "眉壓眼";
      r2 = "眉眼相距近（眉壓眼）。《神相全編》引《廣鑑集》：「相眉緊緊貼而與眼相連不斷者，是羅計二星侵犯太陰太陽。」眉為羅計、眼為日月，眉壓眼在相書是凶象。";
      srcs.push(S.guangjian481);
    } else {
      r2 = "眉眼距離適中，田宅宮無特別斷語。";
    }
    const score = clamp1(s1 + s2);
    const advice = s1 < 0
      ? "（建議，非相書原文）不要等別人來幫：主動經營兩三個可靠的朋友。"
      : s2 < 0 ? "（建議，非相書原文）壓力大時刻意放慢，別讓急躁替你做決定。" : null;
    return {
      key: "brow", name: "眉", title: t2 ? `${t1}、${t2}` : t1,
      define: "眉為兄弟宮（主手足朋友）；眉眼之間連著田宅宮",
      big: b.ext >= 0 ? `超出眼尾 ${f2(b.ext)}` : `短於眼尾 ${f2(-b.ext)}`,
      values: [
        { label: "眉尾超出眼尾", value: `${f2(b.ext)} 個眼寬` },
        { label: "眉眼距", value: `${f2(b.lidGap)} 個眼寬` },
      ],
      note: "相書也看眉毛的疏密、順逆、顏色，鏡頭量不到",
      sources: srcs, reading: r1, extra: r2, score, verdict: verdictOf(score),
      short: [s1 > 0 ? "眉長過目，兄弟和睦" : s1 < 0 ? "眉短於目，手足緣薄" : null,
              s2 > 0 ? "眉高，田產豐" : s2 < 0 ? "眉壓眼，凶象" : null].filter(Boolean).join("；") || "眉目齊長",
      advice,
    };
  }

  // ---------- 6. 鼻（財帛宮） ----------
  function evalNose(n) {
    let s1 = 0, s2 = 0;
    const parts = [], titles = [], shorts = [], srcs = [S.caibo];
    if (n.lenRatio > THRESH.noseLong) {
      s1 = 1; titles.push("鼻長"); shorts.push("鼻長主財");
      parts.push("你的鼻子長。《神相全編・財帛》說鼻「聳直豐隆，一生財旺」；引《廣鑑集》：「象乎山岳，山不厭高，土不厭厚。」《五法》說「問富在鼻……厚而豐隆者必富」。");
      srcs.push(S.shenbian, S.wufa);
    } else if (n.lenRatio < THRESH.noseShort) {
      s1 = -1; titles.push("鼻短"); shorts.push("鼻短，「鼻小為四極」");
      parts.push("你的鼻子短。《神相全編・六極》原文：「鼻小為四極，農作無休息。」照原文直說：勞碌奔波、難得休息。");
      srcs.push(S.liuji);
    }
    if (n.widthRatio > THRESH.alarWide) {
      s2 = 1; titles.push("鼻翼豐"); shorts.push("鼻翼豐，金甲櫃豐");
      parts.push("鼻翼寬厚。鼻翼在相書稱金甲櫃、蘭台廷尉，《財帛宮論》說「金甲櫃豐，富貴不窮」。");
      srcs.push(S.caiboLun);
    } else if (n.widthRatio < THRESH.alarNarrow) {
      s2 = -1; titles.push("鼻翼窄"); shorts.push("鼻翼窄，廚灶空");
      parts.push("鼻翼窄薄。《神相全編・財帛》原文：「廚灶若空，必是家無所積。」《財帛宮論》：「忽然枯削，財帛消乏。」照原文直說：存不住錢。");
      srcs.push(S.caiboLun);
    }
    const score = clamp1(s1 + s2);
    const plain = !parts.length;
    return {
      key: "nose", name: "鼻", title: plain ? "鼻型適中" : titles.join("、"),
      define: "鼻為財帛宮；鼻長從山根量到鼻底，鼻翼寬與內眼角距比較",
      big: `佔臉長 ${pct(n.lenRatio)}`,
      values: [
        { label: "鼻長／臉長", value: pct(n.lenRatio) },
        { label: "鼻翼／內眼角距", value: f2(n.widthRatio) },
      ],
      note: "相書講鼻的「高隆豐厚」，正面鏡頭量到的是長與寬，看不到鼻樑高度",
      sources: srcs,
      reading: plain ? "你的鼻子長寬都在中間，不屬於相書稱許的「聳直豐隆」，也不屬於「鼻小」「廚灶空」。財帛宮在長寬上無特別斷語。" : parts[0],
      extra: parts[1] || null,
      score, verdict: verdictOf(score),
      short: plain ? "鼻型適中" : shorts.join("、"),
      advice: s1 < 0 || s2 < 0 ? "（建議，非相書原文）每月先存一筆固定的錢再花；大筆支出前先問過別人。" : null,
    };
  }

  // ---------- 7. 口（出納官） ----------
  function evalMouth(m) {
    let s1 = 0, s2 = 0, r1, r2, t1 = null, t2 = null;
    const srcs = [S.chuna];
    if (m.widthRatio > THRESH.mouthWide) {
      s1 = 1; t1 = "口闊"; r1 = "你的嘴型寬闊。《神相全編・水星》說口「須要唇紅闊四角……為官食祿」；四瀆篇說口「要方闊」。";
      srcs.push(S.shuixing, S.huaidu);
    } else if (m.widthRatio < THRESH.mouthSmall) {
      s1 = -1; t1 = "口小"; r1 = "你的嘴型小。《神相全編・六極》原文：「口小為五極，無有盛衣食。」照原文直說：衣食不豐。";
      srcs.push(S.liuji);
    } else { r1 = "你的嘴型寬窄適中，相書在大小上無特別斷語。"; }
    if (m.cornerLift > THRESH.cornerUp) {
      s2 = 1; t2 = "仰月口"; r2 = "嘴角上揚，是相書說的「仰月彎弓」，《神相全編・口為出納官》列為「出納官成」。";
    } else if (m.cornerLift < THRESH.cornerDown) {
      s2 = -1; t2 = "口角垂"; r2 = "嘴角下垂。《神相全編・口為出納官》把「覆船」口列為「出納官不成」；《水星》篇原文：「口角垂，黃色主貧賤。」照原文直說：主貧賤。";
      if (!srcs.includes(S.shuixing)) srcs.push(S.shuixing);
    } else { r2 = "嘴角平直，相書無特別斷語。"; }
    const score = clamp1(s1 + s2);
    return {
      key: "mouth", name: "口", title: [t1, t2].filter(Boolean).join("、") || "口型適中",
      define: "口為出納官；嘴寬與兩瞳孔距離比較，嘴角高低與嘴唇中線比較",
      big: `嘴寬 ${f2(m.widthRatio)} 瞳距`,
      values: [
        { label: "嘴寬／瞳距", value: f2(m.widthRatio) },
        { label: "嘴角", value: m.cornerLift > THRESH.cornerUp ? "上揚" : m.cornerLift < THRESH.cornerDown ? "下垂" : "平直" },
      ],
      note: "量測時要放鬆、不要笑，嘴角判斷才準；唇色、齒相鏡頭量不準",
      sources: srcs, reading: r1, extra: r2, score, verdict: verdictOf(score),
      short: [s1 > 0 ? "口闊，為官食祿" : s1 < 0 ? "口小，「無有盛衣食」" : null,
              s2 > 0 ? "仰月口" : s2 < 0 ? "口角垂，主貧賤" : null].filter(Boolean).join("、") || "口型適中",
      advice: s1 < 0 || s2 < 0 ? "（建議，非相書原文）多練習把話說清楚、說完整；有機會就爭取，不要只等別人給。" : null,
    };
  }

  // ---------- 8. 唇 ----------
  function evalLips(l) {
    const base = {
      key: "lips", name: "唇",
      define: "上唇與下唇的厚薄比例，以及兩唇總厚度",
      big: `上下唇 ${f2(l.upperLower)}`,
      values: [
        { label: "上唇／下唇", value: f2(l.upperLower) },
        { label: "唇厚／嘴寬", value: f2(l.thick) },
      ],
      note: `上下唇比小於 ${THRESH.lipUpperThin} 為上唇薄；唇厚比小於 ${THRESH.lipThin} 為唇薄`,
    };
    if (l.upperLower < THRESH.lipUpperThin) {
      return { ...base, title: "上唇薄",
        sources: [S.chuna, S.huaidu],
        reading: "你的上唇明顯比下唇薄。《神相全編・口為出納官》把「上唇薄下唇反」列為「出納官不成」；四瀆篇說唇要「唇吻相覆載，上薄則不覆」。照原文直說：口之出納不成。",
        extra: null, score: -1, verdict: "caution", short: "上唇薄，出納官不成",
        advice: "（建議，非相書原文）答應別人的事寫下來，說到做到，用信用補足。" };
    }
    if (l.thick < THRESH.lipThin) {
      return { ...base, title: "兩唇偏薄",
        sources: [S.chuna],
        reading: "你的兩唇整體偏薄。《神相全編・口為出納官》以「兩唇齊豐」為出納官成；兩唇偏薄，不在其列。相書對「唇薄」本身沒有更具體的斷語，所以這裡判為中性。",
        extra: null, score: 0, verdict: "neutral", short: "兩唇偏薄", advice: null };
    }
    return { ...base, title: "兩唇齊豐",
      sources: [S.chuna],
      reading: "你的上下唇厚薄相當。《神相全編・口為出納官》以「兩唇齊豐」為出納官成。",
      extra: null, score: 1, verdict: "good", short: "兩唇齊豐，出納官成", advice: null };
  }

  // ---------- 9. 人中 ----------
  function evalPhiltrum(p) {
    const base = {
      key: "philtrum", name: "人中",
      define: "鼻底到上唇的溝，與下庭長度比較",
      big: `佔下庭 ${pct(p.ratio)}`,
      values: [{ label: "人中／下庭", value: pct(p.ratio) }],
      note: `大於 ${pct(THRESH.philtrumLong)} 為長、小於 ${pct(THRESH.philtrumShort)} 為短。相書也看人中深淺、歪斜，鏡頭量不準`,
    };
    if (p.ratio > THRESH.philtrumLong) {
      return { ...base, title: "人中深長",
        sources: [S.chuna, S.renzhong],
        reading: "你的人中長。《神相全編・口為出納官》以「人中深長」為出納官成；《玉管照神局》說「人中深濶最為佳……深濶如通溝洫水，自然流轉福無涯」。",
        extra: null, score: 1, verdict: "good", short: "人中深長，福無涯", advice: null };
    }
    if (p.ratio < THRESH.philtrumShort) {
      return { ...base, title: "人中短淺",
        sources: [S.renzhong],
        reading: "你的人中短。《玉管照神局》原文：「細小橫斜不足誇……人中似線不為奇，褊小心腸吝所為。」照原文直說：福氣淺，心胸褊小、吝嗇。",
        extra: null, score: -1, verdict: "caution", short: "人中短，「褊小心腸吝所為」",
        advice: "（建議，非相書原文）刻意大方一點：請客、分享、幫忙，人緣會跟著變。" };
    }
    return { ...base, title: "人中適中",
      sources: [S.renzhong],
      reading: "你的人中長短適中，不在「深濶」，也不在「似線」，相書無特別斷語。",
      extra: null, score: 0, verdict: "neutral", short: "人中適中", advice: null };
  }

  // ---------- 10. 地閣（下巴） ----------
  function evalChin(c) {
    const base = {
      key: "chin", name: "地閣",
      define: "下巴，五岳的北嶽；下巴寬與下顎寬比較",
      big: `${f2(c.ratio)} 下顎寬`,
      values: [{ label: "下巴寬／下顎寬", value: f2(c.ratio) }],
      note: `大於 ${THRESH.chinSquare} 為方圓、小於 ${THRESH.chinPointed} 為尖削`,
    };
    if (c.ratio > THRESH.chinSquare) {
      return { ...base, title: "地閣方圓",
        sources: [S.beiyue, S.sanxiang, S.tieguandao],
        reading: "你的下巴方圓。《神相全編・五岳》說「地閣為北嶽，喜旺方圓隆滿」；三相所主說「欲知晚景事，地閣喜方高」；《神相鐵關刀》說「地閣隆起特朝，終身豐足」。照原文：晚景好、田產足。",
        extra: null, score: 1, verdict: "good", short: "地閣方圓，晚景豐足", advice: null };
    }
    if (c.ratio < THRESH.chinPointed) {
      return { ...base, title: "地閣尖削",
        sources: [S.beiyue, S.dikong, S.dijiaoTie],
        reading: "你的下巴尖削。《神相全編・五岳》說地閣「不可尖削歪斜」；論諸空：「頦削為地空……無地角，主晚歲孤寒，妻子難為，無結果之處。」《神相鐵關刀》：「地閣尖削性情戾。」照原文直說：晚年孤寒，妻子緣難，性情乖戾。",
        extra: null, score: -1, verdict: "caution", short: "地閣尖削，晚歲孤寒",
        advice: "（建議，非相書原文）晚年靠的是現在：經營家庭與朋友，也替老年存錢。" };
    }
    return { ...base, title: "地閣適中",
      sources: [S.beiyue],
      reading: "你的下巴不尖也不特別方，相書在形狀上無特別斷語。",
      extra: null, score: 0, verdict: "neutral", short: "地閣適中", advice: null };
  }

  /** 依全部量測結果，產生解說項目（順序即解說順序） */
  function evaluateAll(metrics, santingCls) {
    return [
      evalSanting(metrics.santing, santingCls),
      evalShape(metrics.shape),
      evalYintang(metrics.yintang),
      evalBrow(metrics.brow),
      evalEyes(metrics.eyeShape, metrics.eyes),
      evalNose(metrics.nose),
      evalPhiltrum(metrics.philtrum),
      evalMouth(metrics.mouth),
      evalLips(metrics.lips),
      evalChin(metrics.chin),
    ];
  }

  // ---------- 流年 ----------
  // TODO（微調期）：百歲流年各書年歲略有出入，部位名稱與年齡再對照原圖核對
  const STAGES = [
    { key: "ears", from: 1, to: 14, name: "耳", points: "左耳 1–7、右耳 8–14", items: [], seg: null, src: [S.erLimit] },
    { key: "forehead", from: 15, to: 30, name: "額頭", points: "火星 15、天中 16、天庭 19、印堂 28", items: ["yintang"], seg: "upper", src: [S.shixian] },
    { key: "browEye", from: 31, to: 40, name: "眉與眼", points: "凌雲 31、紫氣 32、太陽 35、太陰 36", items: ["brow", "eyes"], seg: "middle", src: [S.meiLimit] },
    { key: "nose", from: 41, to: 50, name: "鼻與顴骨", points: "山根 41、年上 44、壽上 45、準頭 48", items: ["nose"], seg: "middle", src: [S.biLimit] },
    { key: "mouth", from: 51, to: 60, name: "人中與口", points: "人中 51、法令 56–57、水星（口）60", items: ["philtrum", "mouth", "lips"], seg: "lower", src: [S.wanyun] },
    { key: "chin", from: 61, to: 99, name: "下巴與兩腮", points: "承漿 61、地閣 71、腮骨 74–75", items: ["chin"], seg: "lower", src: [S.sanxiang] },
  ];

  function stageOf(age) {
    return STAGES.find((s) => age >= s.from && age <= s.to) || STAGES[STAGES.length - 1];
  }

  function evaluateStages(items) {
    const byKey = Object.fromEntries(items.map((it) => [it.key, it]));
    const cls = byKey.santing.santing;
    return STAGES.map((st) => {
      if (st.key === "ears") {
        return { ...st, score: null, verdict: "unknown", label: "不判", plus: [], minus: [], why: "",
          reading: "這段看耳朵。正面鏡頭看不清耳朵的輪廓與高低，所以不判斷。" };
      }
      let score = 0;
      const plus = [], minus = [];
      if (cls.type === "even") { score += 1; plus.push("三庭平等"); }
      else if (cls.longest === st.seg) { score += 1; plus.push(`${SEG_NAME[st.seg]}長（${SEG_AGE[st.seg]}）`); }
      else if (cls.shortest === st.seg) { score -= 1; minus.push(`${SEG_NAME[st.seg]}短（${SEG_AGE[st.seg]}）`); }
      for (const k of st.items) {
        const it = byKey[k];
        score += it.score;
        if (it.score > 0) plus.push(it.short);
        if (it.score < 0) minus.push(it.short);
      }
      const verdict = score > 0 ? "good" : score < 0 ? "caution" : "neutral";
      const label = score > 0 ? "順" : score < 0 ? "逆" : "平";
      const why = [plus.length ? `加分：${plus.join("；")}。` : "", minus.length ? `扣分：${minus.join("；")}。` : ""].join("")
        || "這段對應的部位都無特別斷語。";
      const end = score >= 2 ? "這段是你一生運勢最強的時候之一。"
        : score === 1 ? "這段運勢偏順。"
        : score === 0 ? "這段運勢平平。"
        : score === -1 ? "這段運勢偏差，阻礙多。"
        : "這段是你一生運勢最差的時候之一。";
      return { ...st, score, verdict, label, plus, minus, why, reading: end };
    });
  }

  // ---------- 給方向 ----------
  function direction(items, stages) {
    const shape = items.find((it) => it.key === "shape");
    const strengths = items.filter((it) => it.score > 0).map((it) => it.short);
    strengths.push(shape.short);
    const challenges = items.filter((it) => it.score < 0).map((it) => it.short);
    if (shape.weak) challenges.push(shape.weak);
    const advice = items.filter((it) => it.advice && (it.score < 0 || it.key === "shape" || it.key === "santing"))
      .map((it) => ({ name: it.name, text: it.advice.replace("（建議，非相書原文）", "") }));
    const judged = stages.filter((s) => s.score !== null);
    const max = Math.max(...judged.map((s) => s.score));
    const min = Math.min(...judged.map((s) => s.score));
    const good = items.filter((it) => it.verdict === "good").length;
    const bad = items.filter((it) => it.verdict === "caution").length;
    const n = items.length;
    const summary = bad > good
      ? `${n} 項裡有利 ${good} 項、相書所忌 ${bad} 項。照原文來看，你的面相忌多於吉。`
      : good > bad
        ? `${n} 項裡有利 ${good} 項、相書所忌 ${bad} 項。照原文來看，你的面相吉多於忌。`
        : `${n} 項裡有利 ${good} 項、相書所忌 ${bad} 項。照原文來看，吉忌參半。`;
    return { strengths, challenges, advice,
      best: max === min ? [] : judged.filter((s) => s.score === max),
      worst: max === min ? [] : judged.filter((s) => s.score === min), summary };
  }

  // ---------- 擲筊 ----------
  const JIAO_CATEGORIES = [
    { key: "career", name: "事業與學業", segs: ["upper", "middle"], items: ["yintang", "eyes"],
      note: "額為官祿、印堂為官祿宮、問貴在眼",
      intro: "相書看事業功名，先看額頭（上庭，「有天者貴」）與印堂（官祿宮），《神相全編・五法》又說「問貴在眼」；中庭「近君王」，主中年仕途。" },
    { key: "wealth", name: "財運", segs: ["middle"], items: ["nose", "mouth", "chin"],
      note: "鼻為財帛宮、口為出納官、地閣主田產",
      intro: "相書看財，《神相全編・五法》說「問富在鼻」，鼻為財帛宮；口為出納官，管進出；地閣主田產與晚景。" },
    { key: "social", name: "人際", segs: [], items: ["brow", "mouth", "lips", "yintang"],
      note: "眉為兄弟宮、口唇主言語、印堂看氣度",
      intro: "相書看手足朋友，主看眉（兄弟宮）；口與唇管言語出納；印堂開闊則為人寬大。" },
    { key: "love", name: "感情與家庭", segs: ["lower"], items: ["chin", "philtrum", "lips"],
      note: "地閣看妻子與晚景、人中看子息",
      intro: "相書論夫妻主看眼尾的奸門（妻妾宮），但那裡看的是紋路與氣色，鏡頭量不到；這裡改看相書同樣提到家庭的部位：地閣（「妻子難為」）、人中、口唇，以及主晚景的下庭。" },
  ];

  const JIAO_RESULT = {
    sheng: { name: "聖筊", face: "一正一反", verdict: "good",
      text: "照你的面相和現在的流年，這件事可以做，方向是對的。" },
    xiao: { name: "笑筊", face: "兩個平面朝上", verdict: "neutral",
      text: "照你的面相和現在的流年，這件事吉凶參半，還看不出結果，先別急著決定。" },
    yin: { name: "陰筊", face: "兩個凸面朝上", verdict: "caution",
      text: "照你的面相和現在的流年，這件事現在不宜做，硬做容易失敗。" },
  };

  function jiao(items, stages, categoryKey, age) {
    const cat = JIAO_CATEGORIES.find((c) => c.key === categoryKey);
    const byKey = Object.fromEntries(items.map((it) => [it.key, it]));
    const cls = byKey.santing.santing;
    const factors = [];
    for (const seg of cat.segs) {
      let sc = 0, text, detail;
      if (cls.type === "even") { sc = 1; text = "三庭平等"; detail = "《神相全編》：「三停平等，富貴榮顯。」"; }
      else if (cls.longest === seg) { sc = 1; text = `${SEG_NAME[seg]}長`; detail = SANTING_LONG[seg].r; }
      else if (cls.shortest === seg) { sc = -1; text = `${SEG_NAME[seg]}短`; detail = SANTING_SHORT[seg].r; }
      else { text = `${SEG_NAME[seg]}居中`; detail = `你的${SEG_NAME[seg]}不是最長也不是最短，三停論對此無特別斷語。`; }
      factors.push({ name: SEG_NAME[seg], text, score: sc, detail, src: sc !== 0 ? (sc > 0 ? SANTING_LONG[seg].src[0] : SANTING_SHORT[seg].src[0]) : null,
        advice: sc < 0 ? SANTING_SHORT[seg].a : null });
    }
    for (const k of cat.items) {
      const it = byKey[k];
      factors.push({ name: it.name, text: it.short, score: it.score, detail: it.reading + (it.extra ? it.extra : ""),
        src: it.sources[0], advice: it.score < 0 ? it.advice : null });
    }
    const st = stageOf(age);
    const sev = stages.find((s) => s.key === st.key);
    if (sev.score === null) {
      factors.push({ name: "流年", text: `${age} 歲走${st.name}運（不判）`, score: 0,
        detail: "這個年紀看耳朵，鏡頭看不清楚，不列入計分。", src: st.src[0] });
    } else {
      const sc = sev.score > 0 ? 1 : sev.score < 0 ? -1 : 0;
      factors.push({ name: "流年", text: `${age} 歲走${st.name}運（${sev.label}）`, score: sc,
        detail: `依百歲流年，${age} 歲走${st.points.split("、")[0]}一帶的${st.name}運。${sev.why}${sev.reading}`, src: st.src[0] });
    }
    const total = factors.reduce((a, f) => a + f.score, 0);
    const key = total >= 2 ? "sheng" : total <= -2 ? "yin" : "xiao";
    const res = JIAO_RESULT[key];
    const good = factors.filter((f) => f.score > 0).map((f) => f.text);
    const bad = factors.filter((f) => f.score < 0).map((f) => f.text);
    const synthesis = [
      `你問的是${cat.name}。${cat.intro}`,
      good.length ? `對你有利的：${good.join("、")}。` : "相關部位沒有相書稱許的吉相。",
      bad.length ? `相書所忌的：${bad.join("、")}。` : "相關部位沒有相書所忌的凶相。",
      `合計 ${total > 0 ? "+" : ""}${total}，所以是${res.name}。`,
    ].join("");
    const firstBad = factors.find((f) => f.score < 0 && f.advice);
    const prep = key === "sheng"
      ? "趁流年還順，盡快行動，不要拖。"
      : firstBad ? firstBad.advice.replace("（建議，非相書原文）", "") : "等條件更清楚，再問一次。";
    return { key, ...res, category: cat, factors, total, prep, synthesis };
  }

  const api = { THRESH, SEG_NAME, ELEMENTS, STAGES, JIAO_CATEGORIES, evaluateAll, evaluateStages, stageOf, direction, jiao };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Rules = api;
})(typeof window !== "undefined" ? window : globalThis);
