/**
 * 面相館・角色相譜的 AI 中繼（Cloudflare Worker）
 *
 * 網頁把使用者寫的命運送來，這裡帶上 Gemini 金鑰去問 Gemini，
 * 再把讀到的命運（JSON）傳回網頁。金鑰只放在 Cloudflare 的祕密變數，網頁看不到。
 *
 * 需要的設定（Cloudflare → Worker → Settings → Variables and Secrets）：
 *   GEMINI_API_KEY   （Secret）你的 Gemini 金鑰
 *   GEMINI_MODEL     （選填，Text）預設 gemini-3.5-flash-lite；忙線時會自動改用其他模型
 *   UNLOCK_CODE      （Secret）付費功能「AI 真實變老」的解鎖碼；沒設就不開放（避免被人盜刷）
 *   IMAGE_MODEL      （選填，Text）變老用的圖片模型，預設 gemini-3.1-flash-image
 *
 * 兩種請求：
 *   { text }                         → 讀角色命運（免費模型）
 *   { mode: "age", image, from, to, code } → 把照片裡的人變老到 to 歲（付費圖片模型）
 */

const ALLOWED_ORIGINS = [
  "https://louis960830-rgb.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
];

const CATALOG = `shaonian｜早年｜少年得志
zaonianKan｜早年｜早年坎坷
zhongFa｜中年｜中年發達
zhongBai｜中年｜中年破敗
wanFu｜晚年｜晚年富足
wanGu｜晚年｜晚年孤寒
dafu｜財｜大富
pocai｜財｜破財
gui｜貴｜位高權重
shou｜壽｜長壽
yao｜壽｜短命
xiongdi｜六親｜兄弟和睦
liuqinBo｜六親｜六親緣薄
enai｜感情｜夫妻恩愛
hunBu｜感情｜婚姻不順
taohua｜感情｜桃花多情
jian｜性格｜心狠手辣
bao｜性格｜性情暴戾
cong｜性格｜聰明絕頂
zhong｜性格｜忠厚老實
wu｜性格｜威武將帥
gu｜性格｜孤高出世
yan｜性格｜嚴肅持重`;
const KEYS = CATALOG.split("\n").map((l) => l.split("｜")[0]);

// 可以直接指定的外貌（數字 -2 到 2，0 是普通）
const LOOK = {
  fat: "胖瘦：2 極胖（雙下巴、臉圓、肉多），-1.5 皮包骨",
  faceW: "臉寬窄", faceL: "臉長短", eyeLen: "眼睛長短", eyeH: "眼睛大小（張開程度）",
  eyeSlant: "眼尾上揚（正）或下垂（負）", browThick: "眉毛粗濃", browAngle: "眉毛上揚（正）或八字眉（負）",
  noseTip: "鼻頭大而肉", noseHook: "鷹勾鼻", mouthW: "嘴巴寬", lipThick: "嘴唇厚",
  mouthCorner: "嘴角上揚（正）或下垂（負）", cheekbone: "顴骨高突", jawW: "下顎寬方", chinPoint: "下巴尖",
  earSize: "耳朵大", hollow: "臉頰凹陷",
};
const LOOK_KEYS = Object.keys(LOOK);

const PROMPT = `你是精通中國傳統相書（麻衣相法、神相全編）的角色設計顧問。
使用者會用自己的話描述一個虛構角色的命運、個性或身分，可能是白話、網路用語、髒話、反諷或很短的一句。
請像一個懂人情世故的人一樣讀懂它，判斷這個角色符合下面哪些「命運」，每行格式是 key｜分類｜名稱：

${CATALOG}

規則：
- 只能用上面的 key。挑 1 到 5 個最貼切的，寧缺勿濫；真的完全讀不出命運就回空陣列。
- 讀言外之意：例如「臭婊子」是在罵一個女人輕浮、靠美色，對應桃花多情，也可能帶有被人看不起、心機的意味；「媽寶」是沒主見、被家人綁住；「被裁員後開始酗酒」是中年破敗。
- 時間很重要：小時候、年輕時 → 早年；長大、後來、中年 → 中年；老了、最後、死前 → 晚年。
- strength：這個命運有多明顯，0.6（隱約）到 1.5（非常強烈）。
- phrase：觸發這個判斷的原文片段（照抄使用者的字，最多 15 字）。
- reason：用繁體中文、一句話（20 字內）說為什麼這樣判斷，口吻直接。
- gender：角色本人的性別 m / f；看不出來就 null。注意「她的男朋友」是在說別人，角色本人是女的。
- age：角色「現在」的年紀 teen（18 歲以下）/ young（18–35）/ mid（36–57）/ old（58 以上）；看不出來就 null。「少年得志」講的是過去，不代表現在是少年。
- 隱含的命運也要讀出來：例如「吃到撐死」既是中年破敗也是短命；「被毒死」是短命；「臭婊子」是桃花多情。
- summary：用繁體中文一句話（30 字內）總結你讀到的這個人，像相士開口的第一句。
- look：描述裡直接講到、或強烈暗示的外貌，才填對應的數字，其他不要填；沒提到外貌就給空物件。可用的欄位：
${LOOK_KEYS.map((k) => `  ${k}：${LOOK[k]}`).join("\n")}
  例如「死肥豬」「吃到撐死」→ fat 1.8、faceW 0.8；「瘦得像竹竿」→ fat -1.5、hollow 1.2；「獐頭鼠目」→ faceL 0.8、eyeH -1、chinPoint 1.2；「濃眉大眼」→ browThick 1.4、eyeH 1.2；「尖嘴猴腮」→ chinPoint 1.3、hollow 1、mouthW -0.6。
- lookNote：如果有填 look，用繁體中文 15 字內說外貌重點（例如「滿臉橫肉、雙下巴」）；沒有就空字串。`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    traits: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          key: { type: "STRING", enum: KEYS },
          strength: { type: "NUMBER" },
          phrase: { type: "STRING" },
          reason: { type: "STRING" },
        },
        required: ["key", "strength", "phrase", "reason"],
      },
    },
    gender: { type: "STRING", enum: ["m", "f", "null"] },
    age: { type: "STRING", enum: ["teen", "young", "mid", "old", "null"] },
    summary: { type: "STRING" },
    look: { type: "OBJECT", properties: Object.fromEntries(LOOK_KEYS.map((k) => [k, { type: "NUMBER" }])) },
    lookNote: { type: "STRING" },
  },
  required: ["traits", "gender", "age", "summary", "look", "lookNote"],
};

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}
const json = (obj, status, origin) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin) } });

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (request.method !== "POST") return json({ error: "只接受 POST" }, 405, origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: "不允許的來源" }, 403, origin);
    if (!env.GEMINI_API_KEY) return json({ error: "還沒設定 GEMINI_API_KEY" }, 500, origin);

    let req;
    try { req = await request.json(); } catch { return json({ error: "格式錯誤" }, 400, origin); }
    if (req && req.mode === "age") return ageFace(req, env, origin);
    if (req && req.mode === "wish") return readWish(req, env, origin);
    let text = String((req && req.text) || "").trim();
    if (!text) return json({ error: "沒有內容" }, 400, origin);
    text = text.slice(0, 300);

    // 模型忙線（503）或額度滿（429）時，自動換下一個模型再試
    const models = [env.GEMINI_MODEL || "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"];
    const body = {
      systemInstruction: { parts: [{ text: PROMPT }] },
      contents: [{ role: "user", parts: [{ text: `角色描述：${text}` }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 1200, responseMimeType: "application/json", responseSchema: SCHEMA },
      // 使用者可能會寫髒話來描述角色，只擋最嚴重的
      safetySettings: ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"]
        .map((category) => ({ category, threshold: "BLOCK_ONLY_HIGH" })),
    };
    let r, msg = "";
    for (const model of [...new Set(models)]) {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify(body),
      });
      if (r.ok) break;
      msg = await r.text();
      if (![429, 500, 503, 404].includes(r.status)) break;
    }
    if (!r.ok) {
      return json({ error: r.status === 429 ? "AI 這分鐘被問太多次了，稍等一下再試" : "AI 現在太忙，稍等一下再試", status: r.status, detail: msg.slice(0, 300) }, 502, origin);
    }
    const data = await r.json();
    const out = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    let parsed;
    try { parsed = JSON.parse(out); } catch { return json({ error: "AI 回傳格式不對", detail: out.slice(0, 300) }, 502, origin); }
    // 再檢查一次，只留合法的 key
    parsed.traits = (parsed.traits || []).filter((t) => KEYS.includes(t.key)).slice(0, 5)
      .map((t) => ({ key: t.key, strength: Math.min(1.5, Math.max(0.6, Number(t.strength) || 1)), phrase: String(t.phrase || "").slice(0, 20), reason: String(t.reason || "").slice(0, 40) }));
    if (!["m", "f"].includes(parsed.gender)) parsed.gender = null;
    if (!["teen", "young", "mid", "old"].includes(parsed.age)) parsed.age = null;
    parsed.summary = String(parsed.summary || "").slice(0, 60);
    const look = {};
    for (const k of LOOK_KEYS) { const v = Number(parsed.look && parsed.look[k]); if (Number.isFinite(v) && v !== 0) look[k] = Math.max(-2, Math.min(2, v)); }
    parsed.look = look;
    parsed.lookNote = String(parsed.lookNote || "").slice(0, 30);
    return json(parsed, 200, origin);
  },
};

// ---------- AI 真實變老 ----------
async function ageFace(req, env, origin) {
  if (!env.UNLOCK_CODE) return json({ error: "還沒開放：管理者尚未設定解鎖碼" }, 403, origin);
  if (String(req.code || "") !== env.UNLOCK_CODE) return json({ error: "解鎖碼不對" }, 403, origin);
  const image = String(req.image || "");
  if (!/^[A-Za-z0-9+/=]+$/.test(image) || image.length > 2_000_000) return json({ error: "照片格式不對或太大" }, 400, origin);
  const from = Math.round(Number(req.from)), to = Math.round(Number(req.to));
  if (!(from >= 1 && from <= 99 && to >= 1 && to <= 99)) return json({ error: "年紀不對" }, 400, origin);

  const older = to > from;
  const prompt = `Edit this photo so the same person looks ${to} years old (they are about ${from} now).
Keep the identity unmistakable: same face shape, bone structure, eye shape and color, nose, mouth, ethnicity, expression, head pose, camera framing, lighting, background and clothing. Do not crop, zoom, rotate or move the face.
Only change what ${older ? "aging" : "youth"} changes, realistically for an East Asian person of this age${older ? `: skin texture and elasticity, fine lines and wrinkles (forehead, crow's feet, nasolabial folds, neck), sagging of cheeks and jawline, eye bags, thinner lips, age spots, gradually greying and thinning hair and receding hairline as appropriate for ${to}` : ": smoother and fuller skin, rounder cheeks, no wrinkles, younger hair"}.
Photorealistic photograph, natural skin pores, no beauty filter, no makeup change, no text, no watermark.`;
  const body = {
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: "image/jpeg", data: image } }, { text: prompt }] }],
    generationConfig: { responseModalities: ["IMAGE"] },
  };
  const models = [env.IMAGE_MODEL || "gemini-3.1-flash-image", "gemini-3.1-flash-image-preview", "gemini-2.5-flash-image"];
  let r, msg = "";
  for (const model of [...new Set(models)]) {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify(body),
    });
    if (r.ok) break;
    msg = await r.text();
    if (![429, 500, 503, 404].includes(r.status)) break;
  }
  if (!r.ok) {
    const billing = /billing|free tier|quota|limit: 0/i.test(msg);
    return json({ error: billing ? "圖片模型需要在 Google AI Studio 開通付費" : r.status === 429 ? "AI 這分鐘被問太多次了，稍等一下再試" : "AI 現在太忙，稍等一下再試", status: r.status, detail: msg.slice(0, 300) }, 502, origin);
  }
  const data = await r.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const img = parts.find((p) => p.inlineData && p.inlineData.data);
  if (!img) return json({ error: "AI 這次沒有畫出照片，再試一次", detail: JSON.stringify(data).slice(0, 300) }, 502, origin);
  return json({ image: img.inlineData.data, mime: img.inlineData.mimeType || "image/png" }, 200, origin);
}

// ---------- 變臉：讀懂使用者想成為什麼樣的人 ----------
const WISH_STEPS = `upper_court｜額頭加高（上停長）｜主貴、名位、出頭
yintang_wide｜印堂加寬｜官祿安穩、為人寬大
eye_long｜眼睛細長（鳳眼）｜主大貴、聰明有權
brow_long｜眉長過目｜兄弟和睦、人脈廣
nose_long｜鼻子加長｜財旺、壽
nose_wide｜鼻翼加寬｜富貴、守得住錢
mouth_wide｜嘴巴加寬｜為官食祿、口才
mouth_up｜嘴角上揚（仰月口）｜人緣好、討喜、口才
lips_full｜兩唇豐厚｜出納官成、重感情
philtrum_long｜人中加長｜福氣、長壽、子孫
chin_square｜下巴方圓｜晚景富足、田產、家庭穩
upper_short｜額頭壓低變窄（上停尖狹）｜早年多災、出身低、早賤
yintang_narrow｜兩眉擠在一起（眉交）｜心胸狹、多憂、身命早傾
eye_round｜眼睛撐圓｜多夭、不貴
brow_short｜眉短不及目｜孤獨、手足緣薄、靠不住
nose_short｜鼻子縮短｜勞碌奔波、難得休息
mouth_small｜嘴巴縮小｜衣食不豐、小氣
mouth_down｜嘴角下垂（覆船口）｜貧賤、刻薄、愛抱怨
lip_thin｜上唇削薄｜說話刻薄、不實、口舌是非
philtrum_short｜人中縮短｜心胸褊小、吝嗇、福淺
chin_pointed｜下巴削尖｜晚歲孤寒、性情乖戾`;
const WISH_KEYS = WISH_STEPS.split("\n").map((l) => l.split("｜")[0]);
const WISH_PROMPT = `你是精通中國相書的相士，在一個好玩的「變臉」遊戲裡幫使用者解讀願望。
使用者會打「我想成為＿＿」，內容可能是職業、身分、人名、網路用語、迷因、甚至罵人的話。請像懂人情世故的人一樣讀懂他真正指的是哪一種人，再從下面的「改臉步驟」挑出這種人在相書裡該有的長相。每行格式是 key｜改法｜相書主的意思：

${WISH_STEPS}

規則：
- 只能用上面的 key，挑 2 到 4 個，依重要性排序。
- 正面的願望（有錢、當官、受歡迎、長壽……）挑前半段的步驟；負面的、罵人的（例如「臭婊子」是罵女人輕浮、靠美色、為人不正；「廢物」「窮鬼」「小人」）就挑後半段相書所忌的步驟，照樣改，這是遊戲。
- 如果是真實存在的人（明星、企業家、政治人物），不要描述或評論他本人真正的長相，只取他的身分類型（例如「韓國偶像歌手」「科技公司創辦人兼執行長」）來判斷。
- meaning：用繁體中文一句話（40 字內）說你讀到的意思，口吻直接、帶點幽默，結尾加句號。
- name：用繁體中文 12 字內，描述這種人，例如「富甲一方的科技大亨」「靠美色招搖的輕浮女子」。
- short：6 字內的短稱。`;
const WISH_SCHEMA = {
  type: "OBJECT",
  properties: {
    meaning: { type: "STRING" }, name: { type: "STRING" }, short: { type: "STRING" },
    steps: { type: "ARRAY", items: { type: "STRING", enum: WISH_KEYS } },
  },
  required: ["meaning", "name", "short", "steps"],
};
async function readWish(req, env, origin) {
  const text = String(req.text || "").trim().slice(0, 40);
  if (!text) return json({ error: "沒有內容" }, 400, origin);
  const body = {
    systemInstruction: { parts: [{ text: WISH_PROMPT }] },
    contents: [{ role: "user", parts: [{ text: `我想成為：${text}` }] }],
    generationConfig: { temperature: 0.5, maxOutputTokens: 500, responseMimeType: "application/json", responseSchema: WISH_SCHEMA },
    safetySettings: ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"].map((category) => ({ category, threshold: "BLOCK_ONLY_HIGH" })),
  };
  const models = [env.GEMINI_MODEL || "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"];
  let r;
  for (const model of [...new Set(models)]) {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY }, body: JSON.stringify(body),
    });
    if (r.ok) break;
    if (![429, 500, 503, 404].includes(r.status)) break;
  }
  if (!r.ok) return json({ error: "AI 現在太忙" }, 502, origin);
  const data = await r.json();
  const out = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  let d;
  try { d = JSON.parse(out); } catch { return json({ error: "AI 回傳格式不對" }, 502, origin); }
  const steps = [...new Set((d.steps || []).filter((k) => WISH_KEYS.includes(k)))].slice(0, 4);
  return json({ meaning: String(d.meaning || "").slice(0, 60), name: String(d.name || "").slice(0, 16), short: String(d.short || "").slice(0, 8), steps }, 200, origin);
}
