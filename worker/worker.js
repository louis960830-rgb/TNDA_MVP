/**
 * 面相館・角色相譜的 AI 中繼（Cloudflare Worker）
 *
 * 網頁把使用者寫的命運送來，這裡帶上 Gemini 金鑰去問 Gemini，
 * 再把讀到的命運（JSON）傳回網頁。金鑰只放在 Cloudflare 的祕密變數，網頁看不到。
 *
 * 需要的設定（Cloudflare → Worker → Settings → Variables and Secrets）：
 *   GEMINI_API_KEY   （Secret）你的 Gemini 金鑰
 *   GEMINI_MODEL     （選填，Text）預設 gemini-3.5-flash-lite；忙線時會自動改用其他模型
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
- summary：用繁體中文一句話（30 字內）總結你讀到的這個人，像相士開口的第一句。`;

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
  },
  required: ["traits", "gender", "age", "summary"],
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

    let text = "";
    try { text = String((await request.json()).text || "").trim(); } catch { return json({ error: "格式錯誤" }, 400, origin); }
    if (!text) return json({ error: "沒有內容" }, 400, origin);
    text = text.slice(0, 300);

    // 模型忙線（503）或額度滿（429）時，自動換下一個模型再試
    const models = [env.GEMINI_MODEL || "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"];
    const body = {
      systemInstruction: { parts: [{ text: PROMPT }] },
      contents: [{ role: "user", parts: [{ text: `角色描述：${text}` }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 800, responseMimeType: "application/json", responseSchema: SCHEMA },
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
    return json(parsed, 200, origin);
  },
};
