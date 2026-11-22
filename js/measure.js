/*
 * measure.js：臉部量測的純計算函式（不碰畫面，可單獨測試）
 * 座標約定：landmark 為 MediaPipe 的正規化座標 {x, y, z}（0–1），
 * 計算時先換成畫布像素座標，避免畫面長寬比造成比例失真。
 */
(function (root) {
  // MediaPipe Face Mesh 關鍵點編號
  const LM = {
    foreheadTop: 10, // 額頭上緣（網格最高點，不是髮際）
    glabella: 9,     // 眉心（兩眉之間）
    noseTip: 1,      // 鼻頭
    noseBase: 2,     // 鼻底（鼻子與人中交界）
    chin: 152,       // 下巴最低點
    faceRight: 234,  // 臉的一側邊緣
    faceLeft: 454,   // 臉的另一側邊緣
    eyeOuterA: 33,
    eyeOuterB: 263,
  };

  function toPx(p, w, h) {
    return { x: p.x * w, y: p.y * h };
  }

  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /** 多幀 landmark 逐點取平均，降低抖動誤差 */
  function averageLandmarks(frames) {
    if (!frames.length) return null;
    const n = frames[0].length;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      let x = 0, y = 0, z = 0;
      for (const f of frames) { x += f[i].x; y += f[i].y; z += f[i].z || 0; }
      out[i] = { x: x / frames.length, y: y / frames.length, z: z / frames.length };
    }
    return out;
  }

  /**
   * 對齊後取中位數：把每一幀用相似變換（平移、縮放、旋轉）對齊到參考幀，再逐點取中位數。
   * 參考幀就是凍結畫面那一幀，所以平均後的基準點會剛好貼在凍結的畫面上；
   * 中位數比平均數更不受單幀誤差影響。
   */
  const ALIGN_KEYS = [33, 133, 362, 263, 1, 168, 152, 234, 454, 10, 61, 291];
  function alignAndMedian(frames, ref, w, h) {
    if (!frames.length) return null;
    const toPxArr = (f) => f.map((p) => ({ x: p.x * w, y: p.y * h, z: (p.z || 0) * w }));
    const R = toPxArr(ref);
    const centroid = (A) => {
      let x = 0, y = 0;
      for (const i of ALIGN_KEYS) { x += A[i].x; y += A[i].y; }
      return { x: x / ALIGN_KEYS.length, y: y / ALIGN_KEYS.length };
    };
    const cR = centroid(R);
    const aligned = frames.map((f) => {
      const F = toPxArr(f);
      const cF = centroid(F);
      let num = 0, den = 0, sF = 0, sR = 0;
      for (const i of ALIGN_KEYS) {
        const fx = F[i].x - cF.x, fy = F[i].y - cF.y;
        const rx = R[i].x - cR.x, ry = R[i].y - cR.y;
        num += fx * ry - fy * rx;
        den += fx * rx + fy * ry;
        sF += fx * fx + fy * fy;
        sR += rx * rx + ry * ry;
      }
      const th = Math.atan2(num, den);
      const sc = Math.sqrt(sR / Math.max(1e-9, sF));
      const c = Math.cos(th) * sc, s = Math.sin(th) * sc;
      return F.map((p) => {
        const dx = p.x - cF.x, dy = p.y - cF.y;
        return { x: cR.x + c * dx - s * dy, y: cR.y + s * dx + c * dy, z: p.z * sc };
      });
    });
    const med = (arr) => {
      const a = arr.slice().sort((m, n) => m - n);
      const k = a.length >> 1;
      return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
    };
    const n = ref.length;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = {
        x: med(aligned.map((A) => A[i].x)) / w,
        y: med(aligned.map((A) => A[i].y)) / h,
        z: med(aligned.map((A) => A[i].z)) / w,
      };
    }
    return out;
  }

  /** 左右鏡像（自拍畫面用） */
  function mirrorLandmarks(lm) {
    return lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));
  }

  /** 把角度收進 [-90, 90]，處理座標系翻轉造成的 ±180 */
  function wrap90(a) {
    while (a > 90) a -= 180;
    while (a < -90) a += 180;
    return a;
  }

  /**
   * 從 MediaPipe 的 4x4 臉部轉換矩陣（column-major）算出頭部角度（度）。
   * 只用來判斷「有沒有擺正」，所以不區分方向正負。
   */
  function poseFromMatrix(data) {
    const R = (i, j) => data[j * 4 + i];
    const rad = 180 / Math.PI;
    const pitch = Math.atan2(R(2, 1), R(2, 2)) * rad;
    const yaw = Math.asin(Math.max(-1, Math.min(1, -R(2, 0)))) * rad;
    const roll = Math.atan2(R(1, 0), R(0, 0)) * rad;
    return { pitch: wrap90(pitch), yaw: wrap90(yaw), roll: wrap90(roll) };
  }

  /** 從 landmark 估左右轉（比例）與歪頭角度（度），當作第二道檢查 */
  function poseFromLandmarks(lm, w, h) {
    const nose = toPx(lm[LM.noseTip], w, h);
    const a = toPx(lm[LM.faceRight], w, h);
    const b = toPx(lm[LM.faceLeft], w, h);
    const d1 = dist(nose, a);
    const d2 = dist(nose, b);
    const yawRatio = (d1 - d2) / (d1 + d2);
    const e1 = toPx(lm[LM.eyeOuterA], w, h);
    const e2 = toPx(lm[LM.eyeOuterB], w, h);
    const roll = wrap90(Math.atan2(e2.y - e1.y, e2.x - e1.x) * 180 / Math.PI);
    return { yawRatio, roll };
  }

  /** 臉在畫面中的寬度（佔畫面寬的比例）與中心點 */
  function faceBox(lm) {
    const a = lm[LM.faceRight], b = lm[LM.faceLeft];
    const top = lm[LM.foreheadTop], bottom = lm[LM.chin];
    return {
      width: Math.abs(b.x - a.x),
      cx: (a.x + b.x) / 2,
      cy: (top.y + bottom.y) / 2,
    };
  }

  /**
   * 三庭量測（古籍作「三停」，依《神相全編・三才三停論》：「自髮際至眉為上停，眉至准頭為中停，准頭至地閣為下停」）
   * 上停：髮際 → 眉心；中停：眉心 → 准頭（鼻頭）；下停：准頭 → 下巴
   * 長度沿著「臉的中軸」（眉心 → 下巴方向）量，所以頭稍微歪一點也不影響。
   * hairlineY：使用者拖曳決定的髮際線（畫布像素 y）。
   */
  function measureSanting(lm, w, h, hairlineY) {
    const brow = toPx(lm[LM.glabella], w, h);
    const nose = toPx(lm[LM.noseTip], w, h);
    const chin = toPx(lm[LM.chin], w, h);

    // 三庭是上下比例：一律量垂直距離、畫水平線。
    // 頭部歪斜已限制在 10 度內，三段同比例縮短，比例不受影響。
    const axis = { x: 0, y: 1 };
    const cx = (brow.x + nose.x + chin.x) / 3; // 分隔線的中心放在臉的中線上
    const upper = brow.y - hairlineY;
    const middle = nose.y - brow.y;
    const lower = chin.y - nose.y;
    const total = upper + middle + lower;

    return {
      upper, middle, lower,
      ratio: { upper: 1, middle: middle / upper, lower: lower / upper },
      share: { upper: upper / total, middle: middle / total, lower: lower / total },
      axis,
      faceWidth: dist(toPx(lm[LM.faceRight], w, h), toPx(lm[LM.faceLeft], w, h)),
      points: {
        hair: { x: cx, y: hairlineY },
        brow: { x: cx, y: brow.y },
        nose: { x: cx, y: nose.y },
        chin: { x: cx, y: chin.y },
      },
    };
  }

  /**
   * 三停分類
   * tolerance：三段最長與最短的差距，除以平均長度，小於此值視為「均等」。
   * 初版 0.08，之後用實測的臉調整。
   */
  function classifySanting(m, tolerance) {
    const tol = tolerance == null ? 0.08 : tolerance;
    const segs = [
      { key: "upper", v: m.upper },
      { key: "middle", v: m.middle },
      { key: "lower", v: m.lower },
    ];
    const mean = (m.upper + m.middle + m.lower) / 3;
    const sorted = segs.slice().sort((a, b) => b.v - a.v);
    const spread = (sorted[0].v - sorted[2].v) / mean;
    if (spread < tol) {
      return { type: "even", spread, longest: null, shortest: null };
    }
    return { type: "uneven", spread, longest: sorted[0].key, shortest: sorted[2].key };
  }

  /** 髮際線的預設位置：額頭上緣再往上一點，請使用者自己拖到正確位置 */
  function defaultHairlineY(lm, w, h) {
    const top = toPx(lm[LM.foreheadTop], w, h);
    const chin = toPx(lm[LM.chin], w, h);
    return Math.max(4, top.y - (chin.y - top.y) * 0.08);
  }

  // 其餘量測項目用到的關鍵點（A、B 為左右兩側）
  const IDX = {
    eyeAOuter: 33, eyeAInner: 133, eyeBInner: 362, eyeBOuter: 263,
    irisA: 468, irisB: 473,
    browAInner: 55, browAOuter: 46, browBInner: 285, browBOuter: 276,
    browALow: 52, browBLow: 282, lidATop: 159, lidBTop: 386,
    nasion: 168, alarA: 129, alarB: 358,
    mouthA: 61, mouthB: 291, lipTop: 13, lipBottom: 14, upperLip: 0,
    foreheadA: 54, foreheadB: 284, jawA: 172, jawB: 397,
    lidABottom: 145, lidBBottom: 374, lipLow: 17, chinA: 176, chinB: 400,
  };

  /**
   * 全部量測：三停 + 五眼、臉型、印堂、眉、鼻、口、人中
   * 回傳原始比例數值與畫量測線用的像素座標；分級與文案在 rules.js。
   */
  function measureAll(lm, w, h, hairlineY) {
    const P = (i) => toPx(lm[i], w, h);
    const s = measureSanting(lm, w, h, hairlineY);
    const brow0 = s.points.brow;
    const ax = s.axis;
    const along = (p) => (p.x - brow0.x) * ax.x + (p.y - brow0.y) * ax.y;      // 沿中軸（往下為正）
    const side = (p) => Math.abs((p.x - brow0.x) * ax.y - (p.y - brow0.y) * ax.x); // 離中軸的距離
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

    const faceW = s.faceWidth;
    const faceL = s.upper + s.middle + s.lower;

    // 五眼
    const eyeA = dist(P(IDX.eyeAOuter), P(IDX.eyeAInner));
    const eyeB = dist(P(IDX.eyeBInner), P(IDX.eyeBOuter));
    const eyeW = (eyeA + eyeB) / 2;
    const gap = dist(P(IDX.eyeAInner), P(IDX.eyeBInner));

    // 臉型
    const foreW = dist(P(IDX.foreheadA), P(IDX.foreheadB));
    const jawW = dist(P(IDX.jawA), P(IDX.jawB));

    // 印堂
    const yintang = dist(P(IDX.browAInner), P(IDX.browBInner));

    // 眉：眉尾是否超過眼尾（以離中軸的距離比較）、眉眼距（田宅宮）
    const extA = side(P(IDX.browAOuter)) - side(P(IDX.eyeAOuter));
    const extB = side(P(IDX.browBOuter)) - side(P(IDX.eyeBOuter));
    const lidGapA = dist(P(IDX.browALow), P(IDX.lidATop));
    const lidGapB = dist(P(IDX.browBLow), P(IDX.lidBTop));

    // 鼻
    const noseLen = along(P(LM.noseBase)) - along(P(IDX.nasion));
    const alarW = dist(P(IDX.alarA), P(IDX.alarB));

    // 口：嘴寬對瞳距；嘴角相對嘴唇中線的高低（正值＝上揚）
    const hasIris = lm.length > IDX.irisB;
    const pupilA = hasIris ? P(IDX.irisA) : mid(P(IDX.eyeAOuter), P(IDX.eyeAInner));
    const pupilB = hasIris ? P(IDX.irisB) : mid(P(IDX.eyeBOuter), P(IDX.eyeBInner));
    const ipd = dist(pupilA, pupilB);
    const mouthW = dist(P(IDX.mouthA), P(IDX.mouthB));
    const lipMid = mid(P(IDX.lipTop), P(IDX.lipBottom));
    const cornerLift = (along(lipMid) - (along(P(IDX.mouthA)) + along(P(IDX.mouthB))) / 2) / mouthW;

    // 人中
    const philtrum = along(P(IDX.upperLip)) - along(P(LM.noseBase));

    // 眼型：眼睛開合高度 ÷ 眼長（小＝細長，大＝圓）
    const openA = dist(P(IDX.lidATop), P(IDX.lidABottom)) / eyeA;
    const openB = dist(P(IDX.lidBTop), P(IDX.lidBBottom)) / eyeB;

    // 唇：上唇厚 ÷ 下唇厚；兩唇總厚 ÷ 嘴寬
    const upperLipT = dist(P(IDX.upperLip), P(IDX.lipTop));
    const lowerT = dist(P(IDX.lipLow), P(IDX.lipBottom));

    // 地閣：下巴寬 ÷ 下顎寬
    const chinW = dist(P(IDX.chinA), P(IDX.chinB));

    return {
      santing: s,
      eyes: { faceRatio: faceW / eyeW, gapRatio: gap / eyeW },
      shape: { lw: faceL / faceW, foreJaw: foreW / jawW, jawFace: jawW / faceW },
      yintang: { ratio: yintang / eyeW },
      brow: { ext: (extA + extB) / 2 / eyeW, lidGap: (lidGapA + lidGapB) / 2 / eyeW },
      nose: { lenRatio: noseLen / faceL, widthRatio: alarW / gap },
      mouth: { widthRatio: mouthW / ipd, cornerLift },
      philtrum: { ratio: philtrum / s.lower },
      eyeShape: { open: (openA + openB) / 2 },
      lips: { upperLower: upperLipT / Math.max(1e-6, lowerT), thick: (upperLipT + lowerT) / mouthW },
      chin: { ratio: chinW / jawW },
      pts: {
        eyeAOuter: P(IDX.eyeAOuter), eyeAInner: P(IDX.eyeAInner),
        eyeBInner: P(IDX.eyeBInner), eyeBOuter: P(IDX.eyeBOuter),
        faceA: P(LM.faceRight), faceB: P(LM.faceLeft),
        foreheadA: P(IDX.foreheadA), foreheadB: P(IDX.foreheadB),
        jawA: P(IDX.jawA), jawB: P(IDX.jawB),
        browAInner: P(IDX.browAInner), browBInner: P(IDX.browBInner),
        browAOuter: P(IDX.browAOuter), browBOuter: P(IDX.browBOuter),
        browALow: P(IDX.browALow), browBLow: P(IDX.browBLow),
        lidATop: P(IDX.lidATop), lidBTop: P(IDX.lidBTop),
        nasion: P(IDX.nasion), noseBase: P(LM.noseBase),
        alarA: P(IDX.alarA), alarB: P(IDX.alarB),
        pupilA, pupilB,
        mouthA: P(IDX.mouthA), mouthB: P(IDX.mouthB), lipMid,
        upperLip: P(IDX.upperLip), chin: P(LM.chin),
        noseTip: P(LM.noseTip), lipTop: P(IDX.lipTop), lipInner: P(IDX.lipBottom), lipLow: P(IDX.lipLow),
        lidABottom: P(IDX.lidABottom), lidBBottom: P(IDX.lidBBottom),
        chinA: P(IDX.chinA), chinB: P(IDX.chinB),
        hair: s.points.hair,
      },
    };
  }

  const api = {
    LM, IDX, toPx, dist, averageLandmarks, alignAndMedian, mirrorLandmarks, wrap90,
    poseFromMatrix, poseFromLandmarks, faceBox,
    measureSanting, classifySanting, defaultHairlineY, measureAll,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Measure = api;
})(typeof window !== "undefined" ? window : globalThis);
