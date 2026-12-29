/*
 * fateface.js：角色相譜，從命運生成臉
 *
 * 給創作者用：輸入角色的命運（「少年得志、晚年孤寒、兄弟緣薄」），
 * 照相書把命運對應到五官特徵，再畫成古代相書插圖那種木刻版畫風格的肖像。
 *
 *   FateFace.parse(text)              → { traits, gender, age }
 *   FateFace.make(traits, opts, seed) → face（參數＋隨機的髮型、鬍鬚、衣領等）
 *   FateFace.draw(canvas, face)       → 畫在 canvas 上
 *
 * 每次生成都用新的亂數種子：基礎臉型、五行形、五官比例、髮型、鬍鬚、年紀都隨機，
 * 命運特徵再疊上去，所以同樣的輸入每次都是不同的人，但命運對應的特徵一定看得出來。
 */
(function (root) {
  const SRC = root.Sources ? root.Sources.S : {};

  // ---------- 亂數 ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  // ---------- 五官參數（0 是一般，正負約 ±1.5） ----------
  const PARAMS = [
    "faceL", "faceW", "foreheadH", "midH", "lowerH", "foreheadW", "cheekbone", "jawW", "chinPoint", "chinFull",
    "yintangW", "browLen", "browThick", "browAngle", "browGap", "browMessy", "browBone",
    "eyeLen", "eyeH", "eyeSlant", "irisSmall", "irisPos", "eyeWet", "eyeSpacing",
    "noseBridge", "noseTip", "noseAla", "nostrilShow", "noseHook", "noseThin", "noseCrooked",
    "philtrumLen", "mouthW", "lipThick", "mouthCorner", "earSize", "earLobe",
    "faling", "fishtail", "templeSunk", "xuanzhen", "hollow", "fat",
  ];

  // ---------- 命運 → 相書特徵 ----------
  // d：參數變化；marks：圖上要標註的部位與相書用語；src：出處；what：白話說明長相怎麼改
  const TRAITS = [
    { key: "shaonian", group: "早年", label: "少年得志", kw: ["少年得志", "少年得意", "早年順", "早發", "年少有成", "少年成名", "早年富貴", "出身好"],
      d: { foreheadH: 1.1, foreheadW: 1.0 }, marks: [{ at: "forehead", term: "天庭飽滿" }], src: ["sancai", "santingJue"],
      what: "上停（髮際到眉）加長、額頭寬闊飽滿。" },
    { key: "zaonianKan", group: "早年", label: "早年坎坷", kw: ["早年坎坷", "童年不幸", "早年孤苦", "少年多災", "早年辛苦", "剋父母", "克父母", "幼年喪", "孤兒", "出身貧寒"],
      d: { foreheadW: -1.3, foreheadH: -0.7 }, marks: [{ at: "forehead", term: "額尖狹" }], src: ["sanxiang", "santingLun"],
      what: "額頭收窄變尖、上停變短。" },
    { key: "zhongFa", group: "中年", label: "中年發達", kw: ["中年發達", "中年得志", "中年發跡", "中年成功", "中年富貴", "白手起家"],
      d: { midH: 1.0, noseBridge: 1.1, noseTip: 0.5, cheekbone: 0.5 }, marks: [{ at: "nose", term: "鼻樑聳直" }], src: ["santingJue", "caibo"],
      what: "中停（眉到鼻頭）加長，鼻樑高挺筆直。" },
    { key: "zhongBai", group: "中年", label: "中年破敗", kw: ["中年破敗", "中年失意", "中年破產", "中年潦倒", "中年落魄", "家道中落"],
      d: { midH: -1.0, noseBridge: -1.0, noseCrooked: 1.2 }, marks: [{ at: "nose", term: "鼻歪" }], src: ["sanxiang", "santingShort"],
      what: "中停變短，鼻樑塌、鼻子歪向一邊。" },
    { key: "wanFu", group: "晚年", label: "晚年富足", kw: ["晚年富足", "晚年享福", "晚景好", "老來富", "晚年安穩", "晚運好", "兒孫滿堂", "安享晚年"],
      d: { jawW: 1.2, chinPoint: -1.1, chinFull: 1.1, lowerH: 0.6 }, marks: [{ at: "chin", term: "地閣方圓" }], src: ["beiyue", "tieguandao"],
      what: "下巴方闊飽滿，下停加長。" },
    { key: "wanGu", group: "晚年", label: "晚年孤寒", kw: ["晚年孤寒", "晚年淒涼", "孤獨終老", "晚景淒涼", "晚年孤獨", "老無所依", "晚年潦倒", "孤老"],
      d: { chinPoint: 1.5, jawW: -1.2, chinFull: -1.0, hollow: 0.8 }, marks: [{ at: "chin", term: "地閣尖削" }], src: ["dikong", "beiyue"],
      what: "下巴尖削、下顎收窄，兩頰凹陷。" },
    { key: "dafu", group: "財", label: "大富", kw: ["大富", "富甲一方", "有錢", "富有", "財運好", "很會賺錢", "富商", "首富", "發財", "財主"],
      d: { noseTip: 1.4, noseAla: 1.1, noseBridge: 0.5 }, marks: [{ at: "nose", term: "準頭豐隆" }], src: ["caibo", "wufa"],
      what: "鼻頭圓大豐厚，鼻翼寬。" },
    { key: "pocai", group: "財", label: "破財", kw: ["破財", "守不住錢", "散財", "敗家", "貧窮", "窮困", "一貧如洗", "窮", "負債"],
      d: { nostrilShow: 1.4, noseHook: 0.9, noseTip: -0.9 }, marks: [{ at: "nose", term: "鼻孔仰露" }], src: ["caibo"],
      what: "鼻頭尖、鼻孔朝外露出。" },
    { key: "gui", group: "貴", label: "位高權重", kw: ["位高權重", "權貴", "當官", "高官", "宰相", "帝王", "皇帝", "掌權", "大官", "貴族", "王爺", "貴"],
      d: { eyeLen: 1.3, eyeH: -0.8, foreheadW: 0.6, browLen: 0.5, yintangW: 1.0 }, marks: [{ at: "eye", term: "鳳目細長" }, { at: "yintang", term: "印堂開闊" }], src: ["gongdu", "wufa", "yintangGuang"],
      what: "眼睛細長（鳳目），兩眉之間寬闊。" },
    { key: "shou", group: "壽", label: "長壽", kw: ["長壽", "高壽", "壽終正寢", "活很久", "百歲", "長命"],
      d: { earSize: 1.3, earLobe: 1.4, philtrumLen: 1.1, faling: 1.0 }, marks: [{ at: "ear", term: "耳大垂珠" }, { at: "philtrum", term: "人中深長" }], src: ["wuXinjian", "yuanEr", "luoZhenren"],
      what: "耳朵大、耳垂厚，人中長，法令紋深長。" },
    { key: "yao", group: "壽", label: "短命", kw: ["短命", "早逝", "早死", "夭折", "英年早逝", "命短", "紅顏薄命", "薄命"],
      d: { philtrumLen: -1.3, earSize: -0.9, earLobe: -1.1, mouthW: -0.7, eyeLen: -0.5 }, marks: [{ at: "philtrum", term: "人中短促" }, { at: "ear", term: "耳薄無珠" }], src: ["luoZhenren", "renzhong"],
      what: "人中短、耳朵小而無耳垂，口眼小。" },
    { key: "xiongdi", group: "六親", label: "兄弟和睦", kw: ["兄弟和睦", "手足情深", "兄弟多", "朋友多", "人緣好", "重義氣", "講義氣"],
      d: { browLen: 1.3, browThick: 0.3, browMessy: -0.9 }, marks: [{ at: "brow", term: "眉長過目" }], src: ["xiongdi", "wanjin"],
      what: "眉毛長過眼尾，整齊順長。" },
    { key: "liuqinBo", group: "六親", label: "六親緣薄", kw: ["兄弟緣薄", "六親緣薄", "沒有兄弟", "獨來獨往", "眾叛親離", "無依無靠", "孤僻", "沒朋友"],
      d: { browLen: -1.3, browMessy: 1.1, browThick: 0.3 }, marks: [{ at: "brow", term: "眉短而散" }], src: ["xiongdiLun", "wanjin"],
      what: "眉毛短、不及眼尾，眉毛散亂。" },
    { key: "enai", group: "感情", label: "夫妻恩愛", kw: ["夫妻恩愛", "婚姻美滿", "白頭偕老", "幸福美滿", "賢妻", "好老公", "相愛", "神仙眷侶", "專情", "癡情"],
      d: { templeSunk: -1.1, fishtail: -1.0 }, marks: [{ at: "temple", term: "奸門平滿" }], src: ["qiqie", "qiqieLun"],
      what: "眼尾到太陽穴（奸門）平滿光潔，沒有魚尾紋。" },
    { key: "hunBu", group: "感情", label: "婚姻不順", kw: ["婚姻不順", "剋妻", "克妻", "剋夫", "克夫", "離婚", "喪偶", "情路坎坷", "生離死別", "多次婚姻", "被背叛"],
      d: { templeSunk: 1.4, fishtail: 1.3, browGap: -1.1, cheekbone: 0.6 }, marks: [{ at: "temple", term: "奸門深陷" }, { at: "brow", term: "眉重壓眼" }], src: ["qiqie", "keqi"],
      what: "奸門凹陷、魚尾紋多，眉毛壓低貼近眼睛。" },
    { key: "taohua", group: "感情", label: "桃花多情", kw: ["桃花", "多情", "風流", "好色", "花心", "情人很多", "魅惑", "勾人", "妖豔", "妖媚"],
      d: { eyeWet: 1.5, eyeSlant: 0.9, mouthCorner: 0.5, eyeH: 0.3 }, marks: [{ at: "eye", term: "桃花眼" }], src: ["taohuaYan"],
      what: "眼尾上揚、眼睛水潤帶光（桃花眼），嘴角微揚。" },
    { key: "jian", group: "性格", label: "心狠手辣", kw: ["心狠手辣", "奸詐", "陰險", "狠毒", "反派", "壞人", "陰謀", "毒辣", "狡猾", "奸臣", "惡毒", "大魔王"],
      d: { irisSmall: 1.4, irisPos: -1.1, eyeLen: 0.5, eyeH: -0.4, browAngle: 0.9, eyeSlant: -0.3 }, marks: [{ at: "eye", term: "蛇目露白" }], src: ["sheYan", "lunYan"],
      what: "瞳孔小而偏下，上方露出眼白（三白眼），眉尾上挑。" },
    { key: "bao", group: "性格", label: "性情暴戾", kw: ["暴躁", "暴戾", "脾氣差", "兇狠", "凶狠", "殘暴", "殺氣", "好鬥", "易怒", "嗜血"],
      d: { chinPoint: 0.6, cheekbone: 1.3, browMessy: 1.2, browBone: 1.1, browThick: 0.9, xuanzhen: 0.8 }, marks: [{ at: "cheek", term: "雙顴橫面" }, { at: "brow", term: "眉逆毛粗" }], src: ["dijiaoTie", "lunMei"],
      what: "顴骨橫凸、眉稜骨高，眉毛粗而逆生，眉間有直紋。" },
    { key: "cong", group: "性格", label: "聰明絕頂", kw: ["聰明", "聰慧", "智慧", "天才", "機智", "才子", "才女", "讀書人", "有學問", "軍師", "謀士"],
      d: { eyeLen: 0.8, browLen: 0.8, browThick: -0.7, browMessy: -1.0, foreheadH: 0.6 }, marks: [{ at: "brow", term: "眉秀而疏" }], src: ["lunMei", "xiongdi", "hedu"],
      what: "眉毛細長秀氣，眼睛細長，額頭高。" },
    { key: "zhong", group: "性格", label: "忠厚老實", kw: ["忠厚", "老實", "善良", "慈悲", "憨厚", "好人", "仁慈", "溫和", "單純"],
      d: { eyeH: 1.0, irisSmall: -0.9, lipThick: 0.9, noseTip: 0.5, eyeSlant: -0.5 }, marks: [{ at: "eye", term: "牛眼多慈" }], src: ["lunYan"],
      what: "眼睛圓大、瞳孔大，嘴唇厚。" },
    { key: "wu", group: "性格", label: "威武將帥", kw: ["將軍", "武將", "威武", "霸氣", "英雄", "領袖", "威嚴", "統帥", "俠客", "大俠"],
      d: { eyeH: 0.6, eyeLen: 0.4, browThick: 1.1, browAngle: 0.9, jawW: 1.0, faling: 0.7 }, marks: [{ at: "eye", term: "虎觀獅視" }], src: ["lunYan", "renlunFaling"],
      what: "濃眉上揚、目光大而有神，下顎寬。" },
    { key: "gu", group: "性格", label: "孤高出世", kw: ["出家", "和尚", "尼姑", "道士", "修行", "孤高", "看破紅塵", "僧", "隱士"],
      d: { noseThin: 1.4, noseBridge: 0.9, cheekbone: -1.1 }, marks: [{ at: "nose", term: "孤峰獨聳" }], src: ["gufengBi"], monk: true,
      what: "鼻子高瘦獨聳，兩顴低平。" },
    { key: "yan", group: "性格", label: "嚴肅持重", kw: ["嚴肅", "不苟言笑", "冷酷", "冷漠", "穩重", "一絲不苟", "冷面"],
      d: { faling: 1.4, mouthCorner: -1.0, browGap: -0.4, xuanzhen: 0.7 }, marks: [{ at: "mouth", term: "法令深長" }], src: ["renlunFaling"],
      what: "法令紋深長，嘴角下壓，眉間有直紋。" },
  ];
  const GROUPS = ["早年", "中年", "晚年", "財", "貴", "壽", "六親", "感情", "性格"];

  // ---------- 讀使用者寫的命運 ----------
  // 1. 關鍵詞：每個命運除了相書說法，再加上一般人會寫的白話
  const EXTRA = {
    shaonian: ["年少得志", "少年英才", "少年天才", "神童", "早慧", "含著金湯匙", "富二代", "名門", "世家", "公子哥", "大小姐", "從小就很有錢", "從小受寵"],
    zaonianKan: ["從小就很苦", "童年悲慘", "童年很慘", "被遺棄", "被拋棄的孩子", "流浪兒", "乞丐", "家境貧寒", "寄人籬下", "從小沒爸", "從小沒媽", "父母雙亡", "爹娘早死", "被收養", "養子", "養女"],
    zhongFa: ["後來發達", "長大後發達", "一路往上爬", "飛黃騰達", "逆襲", "翻身", "東山再起", "大器晚成"],
    zhongBai: ["被抄家", "一夕之間", "失勢", "被貶", "下台", "入獄", "坐牢", "被革職", "破產"],
    wanFu: ["子孫滿堂", "善終", "頤養天年", "退休後很好", "老了很好", "壽終"],
    wanGu: ["老了沒人", "沒人送終", "晚年寂寞", "死時一個人", "孤單死去", "客死異鄉", "晚年悲慘"],
    dafu: ["富豪", "富翁", "大老闆", "土豪", "家財萬貫", "錢很多", "超有錢", "很有錢", "富貴", "暴發戶", "大地主", "鹽商", "財閥"],
    pocai: ["賭徒", "好賭", "欠債", "揮霍", "被抄家", "傾家蕩產", "敗光", "缺錢", "沒錢", "很窮", "乞丐"],
    gui: ["丞相", "將相", "公主", "太子", "皇后", "貴妃", "皇子", "總裁", "董事長", "知府", "縣令", "大人", "權臣", "首領", "掌門", "族長", "國王", "女王", "女皇", "攝政", "大官", "當上官"],
    shou: ["長命百歲", "一百歲", "人瑞", "活到九十", "活到八十", "活得很久", "不老"],
    yao: ["死得早", "年紀輕輕就死", "很年輕就死", "活不過", "病死", "病弱", "體弱多病", "早亡", "夭亡", "命不長"],
    xiongdi: ["好兄弟", "兄弟情", "義氣", "姊妹情", "閨蜜", "知己", "朋友很多", "人緣很好", "結拜"],
    liuqinBo: ["沒有家人", "沒家人", "家人都死", "被兄弟背叛", "被朋友背叛", "被出賣", "眾叛", "孤獨", "一個人生活", "獨居", "邊緣人", "沒人理", "跟家人不合", "斷絕關係"],
    enai: ["很疼她", "很疼他", "疼老婆", "疼老公", "愛妻", "青梅竹馬", "一生一世", "深情", "恩愛", "相守", "老公很好", "老婆很好", "婚姻幸福", "家庭幸福"],
    hunBu: ["守寡", "寡婦", "喪夫", "喪妻", "被甩", "分手", "劈腿", "外遇", "被拋棄", "小三", "婚姻失敗", "感情不順", "單身一輩子", "嫁不出去", "娶不到", "愛而不得", "情傷", "失戀"],
    taohua: ["換男朋友", "換女朋友", "交很多", "海王", "渣男", "渣女", "撩", "曖昧", "萬人迷", "迷人", "美人", "花魁", "青樓", "狐狸精", "妖精", "勾引", "妖女", "魅力"],
    jian: ["騙子", "騙人", "詐騙", "心機", "小人", "權謀", "篡位", "下毒", "陷害", "算計", "陰狠", "腹黑", "笑裡藏刀", "兩面", "叛徒", "奸商", "老狐狸", "反派"],
    bao: ["殺手", "殺人", "打架", "脾氣很差", "脾氣不好", "火爆", "暴力", "土匪", "山賊", "強盜", "流氓", "黑道", "屠夫", "瘋子", "發狂", "衝動", "愛打"],
    cong: ["學霸", "狀元", "科學家", "博士", "教授", "神算", "謀略", "心思縝密", "腦袋好", "很聰明", "書呆子", "書生", "神醫", "偵探"],
    zhong: ["溫柔", "樸實", "好心", "憨", "農夫", "老農", "誠實", "厚道", "木訥", "忠心", "忠誠", "老好人", "傻", "天真"],
    wu: ["軍人", "從軍", "士兵", "戰士", "將領", "大將", "護衛", "保鏢", "捕快", "武林", "武功", "劍客", "刀客", "武士", "勇猛", "保家衛國", "元帥"],
    gu: ["修道", "修仙", "出世", "隱居", "寺廟", "道姑", "仙人", "孤傲", "高冷", "清高", "不食人間煙火", "與世無爭"],
    yan: ["不笑", "面無表情", "沉默寡言", "寡言", "嚴格", "判官", "法官", "冷冰冰", "高冷", "冷靜", "正經"],
  };
  // 2. 時間＋好壞：「小時候很窮」「後來當上大官」「最後孤單死去」這類句子
  const TIME = [
    { re: /小時候|童年|幼年|早年|年少|年輕時|年輕的時候|出身|從小|十幾歲|少年時/, good: "shaonian", bad: "zaonianKan" },
    { re: /中年|長大後|長大以後|後來|成年|壯年|三十|四十|五十/, good: "zhongFa", bad: "zhongBai" },
    { re: /晚年|老了|老年|最後|最終|臨終|晚景|老來|到老|死前|死的時候/, good: "wanFu", bad: "wanGu" },
  ];
  const GOOD = /富|有錢|發達|成功|得志|順|享福|當上|升官|發財|出名|成名|風光|幸福|好命|稱帝|登基|中舉|考上|平安|圓滿|受寵|飛黃騰達|翻身/;
  const BAD = /窮|苦|坎坷|不幸|辛苦|孤|慘|落魄|潦倒|失敗|破產|倒楣|欺負|流浪|抄家|入獄|坐牢|貶|失意|病|淒涼|一無所有|死|被殺|寂寞|沒人|悲/;
  const MALE = ["他", "公子", "將軍", "和尚", "王爺", "少爺", "書生", "老翁", "大叔", "皇帝", "丈夫", "兒子", "父親", "爸爸", "爺爺", "阿公", "老先生", "老頭", "哥哥", "弟弟", "僧", "國王", "太子", "皇子", "男人", "男子", "男生", "男孩", "先生", "老爺"];
  const FEMALE = ["她", "夫人", "小姐", "姑娘", "公主", "皇后", "妃", "尼姑", "老婦", "老嫗", "阿姨", "妻子", "母親", "媽媽", "奶奶", "阿嬤", "婆婆", "老太太", "姊姊", "姐姐", "妹妹", "才女", "女王", "女皇", "寡婦", "女人", "女子", "女生", "女孩", "少女", "道姑", "花魁", "美人", "狐狸精"];
  // 只是提到別人（他的老公、她的男朋友）不算角色自己的性別，反過來推
  const OTHER_M = /男朋友|男友|老公|丈夫|夫君|相公|前夫/g, OTHER_F = /女朋友|女友|老婆|妻子|娘子|前妻/g;

  function parse(text) {
    const raw = (text || "").replace(/\s+/g, "");
    const traits = [], hits = [];
    const add = (key, phrase) => { if (!traits.includes(key)) traits.push(key); if (!hits.some((h) => h.key === key && h.phrase === phrase)) hits.push({ key, phrase }); };
    for (const tr of TRAITS) {
      for (const k of tr.kw.concat(EXTRA[tr.key] || [])) {
        if (!raw.includes(k)) continue;
        // 「被背叛」是受害者，不是奸詐
        if (tr.key === "jian" && /被(背叛|陷害|騙|算計)/.test(raw) && /背叛|陷害|騙|算計/.test(k)) continue;
        add(tr.key, k);
      }
    }
    // 逐句看時間＋好壞
    for (const clause of raw.split(/[，。、；！？,.;!?]|但是|可是|然而|卻|後來/).filter(Boolean)) {
      const full = raw.slice(Math.max(0, raw.indexOf(clause) - 3), raw.indexOf(clause) + clause.length);
      for (const T of TIME) {
        if (!T.re.test(full)) continue;
        const g = GOOD.test(clause), b = BAD.test(clause);
        if (b && !g) add(T.bad, clause); else if (g && !b) add(T.good, clause);
        else continue;
        // 「小時候很窮」講的是早年，不另外算一生破財／大富
        for (let i = hits.length - 1; i >= 0; i--) if ((hits[i].key === "pocai" || hits[i].key === "dafu") && clause.includes(hits[i].phrase)) hits.splice(i, 1);
      }
    }
    for (let i = traits.length - 1; i >= 0; i--) if (!hits.some((h) => h.key === traits[i])) traits.splice(i, 1);
    // 性別：先把「她的男朋友」這類提到別人的字拿掉
    const om = (raw.match(OTHER_M) || []).length, of = (raw.match(OTHER_F) || []).length;
    const t = raw.replace(OTHER_M, "").replace(OTHER_F, "");
    let m = MALE.some((k) => t.includes(k)), f = FEMALE.some((k) => t.includes(k));
    if (!m && !f) { m = /男/.test(t); f = /女/.test(t); }
    if (!m && !f) { if (om && !of) f = true; else if (of && !om) m = true; }
    let gender = null;
    if (m && !f) gender = "m"; else if (f && !m) gender = "f";
    // 年紀：「少年得志」「小時候」講的是過去，不是現在幾歲
    const a = t.replace(/少年得志|少年得意|少年成名|少年多災|年少有成|少年時|小時候/g, "");
    let age = null;
    const num = a.match(/(\d{1,3})歲/);
    if (num) { const n = +num[1]; age = n < 18 ? "teen" : n < 36 ? "young" : n < 58 ? "mid" : "old"; }
    else if (/少年|少女|孩童|小孩|十幾歲|學生|國中|高中/.test(a)) age = "teen";
    else if (/老翁|老婦|老嫗|老人|老者|白髮|年邁|爺爺|奶奶|阿公|阿嬤|老太太|老先生|老頭|老婆婆|老奶奶|老農|老和尚/.test(a)) age = "old";
    else if (/中年|大叔|阿姨|大嬸/.test(a)) age = "mid";
    else if (/青年|年輕人|大學生|少爺|公子|小姐|姑娘/.test(a)) age = "young";
    // 外貌：直接寫到胖瘦
    const look = {};
    if (/肥|胖|大腹便便|圓滾滾|吃到撐|暴食|噸位/.test(t)) { look.fat = /死肥|超胖|很胖|肥豬|撐死|噸位/.test(t) ? 1.8 : 1.2; hits.push({ key: "_look", phrase: (t.match(/[^，。、]*?(肥|胖|撐|暴食|噸位)[^，。、]*/) || [""])[0] }); }
    else if (/瘦|竹竿|皮包骨|骨瘦如柴|乾癟/.test(t)) look.fat = /皮包骨|骨瘦如柴|竹竿/.test(t) ? -1.5 : -1;
    return { traits, gender, age, hits, look, lookNote: look.fat > 0 ? "體型肥胖" : look.fat < 0 ? "體型削瘦" : "" };
  }

  // ---------- 生成一張臉的參數 ----------
  const WUXING = {
    金: { faceW: 0.3, jawW: 0.7, chinPoint: -0.6, cheekbone: 0.3, faceL: -0.1 },
    木: { faceL: 0.9, faceW: -0.6, jawW: -0.4, foreheadW: 0.2 },
    水: { faceW: 0.8, faceL: -0.4, chinPoint: -0.6, chinFull: 0.8, jawW: 0.3, lipThick: 0.3 },
    火: { foreheadW: -0.9, jawW: 0.6, chinPoint: -0.2, faceL: 0.2 },
    土: { faceW: 0.5, jawW: 1.0, chinFull: 0.7, lipThick: 0.5, noseTip: 0.5, earSize: 0.4 },
  };

  function make(traitKeys, opts = {}, seed = Date.now()) {
    const rng = mulberry32(seed >>> 0);
    const gauss = () => { let u = 0, v = 0; while (!u) u = rng(); while (!v) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const p = {};
    const WIDE = { fat: 0.5, faceW: 0.75, faceL: 0.75, eyeLen: 0.7, eyeH: 0.7, eyeSlant: 0.7, noseTip: 0.6, mouthW: 0.65, lipThick: 0.6, browAngle: 0.7, browThick: 0.65, browLen: 0.6, jawW: 0.65 };
    for (const k of PARAMS) p[k] = clamp(gauss() * (WIDE[k] || 0.5), -1.4, 1.4);
    p.noseCrooked = gauss() * 0.12;
    p.eyeWet = clamp(rng() * 0.35 - 0.1, 0, 1);
    p.templeSunk = clamp(gauss() * 0.3, -0.5, 0.5);
    p.xuanzhen = clamp(gauss() * 0.3, -0.3, 0.5);
    p.hollow = clamp(gauss() * 0.3, -0.3, 0.5);
    const element = pick(Object.keys(WUXING));
    for (const [k, v] of Object.entries(WUXING[element])) p[k] += v * (0.7 + rng() * 0.6);
    const traits = traitKeys.map((k) => TRAITS.find((t) => t.key === k)).filter(Boolean);
    for (const tr of traits) {
      const s = (0.85 + rng() * 0.45) * ((opts.weights && opts.weights[tr.key]) || 1);   // 每次強度不同；AI 讀出來的輕重再乘上去
      for (const [k, v] of Object.entries(tr.d)) p[k] += v * s;
    }
    // 富貴、忠厚的人多半圓潤，短命、孤寒的偏瘦
    const FAT = { dafu: 0.6, wanFu: 0.4, zhong: 0.25, zhongFa: 0.2, yao: -0.4, wanGu: -0.35, gu: -0.3, zaonianKan: -0.2 };
    for (const tr of traits) if (FAT[tr.key]) p.fat += FAT[tr.key] * (0.7 + rng() * 0.6);
    // AI 從文字直接讀到的外貌（例如「死肥豬」→ 很胖），蓋過隨機值
    if (opts.look) for (const [k, v] of Object.entries(opts.look)) if (PARAMS.includes(k) && Number.isFinite(v)) p[k] = p[k] * 0.25 + v;
    for (const k of PARAMS) p[k] = clamp(p[k], -1.8, k === "fat" ? 2 : 1.8);
    // 胖：法令深、下巴肉；瘦：兩頰凹、顴骨突
    const fatP = Math.max(0, p.fat), thinP = Math.max(0, -p.fat);
    p.faling = clamp(p.faling + 0.5 * fatP, -1.8, 1.8);
    p.chinFull = clamp(p.chinFull + 0.6 * fatP, -1.8, 1.8);
    p.hollow = clamp(p.hollow + 0.7 * thinP, -0.5, 1.6);
    p.cheekbone = clamp(p.cheekbone + 0.5 * thinP, -1.8, 1.8);

    const gender = opts.gender || (traits.some((t) => t.key === "wu") && rng() < 0.75 ? "m" : rng() < 0.5 ? "m" : "f");
    const ageKey = opts.age || pick(["teen", "young", "young", "mid", "mid", "old"]);
    const age = { teen: 15 + rng() * 5, young: 22 + rng() * 12, mid: 40 + rng() * 15, old: 62 + rng() * 20 }[ageKey];
    const monk = traits.some((t) => t.monk) && rng() < 0.8;
    const hair = monk ? "bald"
      : gender === "m" ? pick(age > 60 ? ["topknot", "topknot", "loose", "cap"] : ["topknot", "topknot", "loose", "short", "cap", "band"])
      : pick(age > 60 ? ["lowbun", "highbun"] : ["highbun", "twobuns", "long", "lowbun", "highbun"]);
    const beard = gender === "m" && age > 24 && !(monk && rng() < 0.5)
      ? pick(age > 55 ? ["long", "long", "goatee", "full"] : ["none", "mustache", "goatee", "full", "none"]) : "none";
    const collar = pick(["cross", "cross", "round", "high"]);
    const asym = gauss() * 0.04;
    const scale = 0.92 + rng() * 0.16, shift = (rng() - 0.5) * 40;
    const fringe = (hair === "long" || hair === "twobuns" || hair === "loose" || hair === "short") && rng() < 0.55;
    return { p, scale, shift, fringe, traits: traits.map((t) => t.key), element, gender, age, ageKey, hair, beard, collar, asym, seed: seed >>> 0, no: 1 + Math.floor(rng() * 9998) };
  }

  // ---------- 繪圖工具 ----------
  const INK = "#1b1714", PAPER = "#efe6d3", CINNABAR = "#b8322a";

  function catmull(pts, closed, per = 10) {
    const n = pts.length, out = [];
    const get = (i) => (closed ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)]);
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
      for (let j = 0; j < per; j++) {
        const t = j / per, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
      }
    }
    if (!closed) out.push(pts[n - 1]);
    return out;
  }
  function path(ctx, pts, closed) {
    ctx.beginPath();
    pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    if (closed) ctx.closePath();
  }

  // 紙的紋理每張都一樣，只做一次
  let PAPER_CACHE = null;
  function paperTexture(W, H) {
    if (PAPER_CACHE && PAPER_CACHE.width === W) return PAPER_CACHE;
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const o = cv.getContext("2d"), r = mulberry32(20261229);
    o.fillStyle = PAPER; o.fillRect(0, 0, W, H);
    const dark = new Path2D(), light = new Path2D(), fib = new Path2D();
    for (let i = 0; i < 5000; i++) (r() < 0.5 ? dark : light).rect(r() * W, r() * H, 1 + r() * 2, 1);
    o.fillStyle = "rgba(120,96,60,0.09)"; o.fill(dark); o.fillStyle = "rgba(255,250,235,0.09)"; o.fill(light);
    for (let i = 0; i < 140; i++) { const x = r() * W, y = r() * H; fib.moveTo(x, y); fib.quadraticCurveTo(x + (r() - 0.5) * 30, y + 10, x + (r() - 0.5) * 40, y + 20 + r() * 20); }
    o.strokeStyle = "rgba(120,96,60,0.08)"; o.lineWidth = 0.6; o.stroke(fib);
    const vg = o.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.75);
    vg.addColorStop(0, "rgba(120,90,50,0)"); vg.addColorStop(1, "rgba(120,90,50,0.16)");
    o.fillStyle = vg; o.fillRect(0, 0, W, H);
    PAPER_CACHE = cv; return cv;
  }

  function makeTools(ctx, rng) {
    const noise = (() => { const g = []; for (let i = 0; i < 256; i++) g.push(rng()); return (x) => { const i = Math.floor(x), f = x - i; const a = g[i & 255], b = g[(i + 1) & 255]; return a + (b - a) * f * f * (3 - 2 * f); }; })();
    /** 有粗細變化、邊緣微抖的墨線（像刻刀刻出來的） */
    function stroke(pts, w0, w1, o = {}) {
      const P = o.raw ? pts : catmull(pts, false, o.per || 8);
      const n = P.length; if (n < 2) return;
      const left = [], right = [];
      const ns = rng() * 100;
      for (let i = 0; i < n; i++) {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
        let nx = -(b.y - a.y), ny = b.x - a.x; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
        const t = i / (n - 1);
        const taper = o.taper === false ? 1 : Math.pow(Math.sin(Math.PI * clamp(t * 0.92 + 0.04, 0, 1)), o.taperPow || 0.5);
        const w = lerp(w0, w1, t) * taper * (1 + (o.rough ?? 0.25) * (noise(ns + i * 0.35) - 0.5));
        left.push({ x: P[i].x + nx * w / 2, y: P[i].y + ny * w / 2 });
        right.push({ x: P[i].x - nx * w / 2, y: P[i].y - ny * w / 2 });
      }
      path(ctx, left.concat(right.reverse()), true);
      ctx.fill();
    }
    /** 在目前的裁切範圍內排線：density(x,y) 0–1 決定線的粗細，越暗越粗；dark 時再交叉排一層 */
    function hatch(bbox, angle, spacing, density, maxW, cross) {
      // 把線段依粗細分成幾桶，每桶只描一次，比逐段 stroke 快很多
      const NB = 10, buckets = [];
      for (let i = 0; i < NB; i++) buckets.push(new Path2D());
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const cx = (bbox.x0 + bbox.x1) / 2, cy = (bbox.y0 + bbox.y1) / 2;
      const R = Math.hypot(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0) / 2;
      for (let off = -R; off <= R; off += spacing) {
        const jitter = (rng() - 0.5) * spacing * 0.25;
        let px = 0, py = 0, has = false;
        for (let s = -R; s <= R; s += 4) {
          const x = cx + ca * s - sa * (off + jitter), y = cy + sa * s + ca * (off + jitter);
          if (x < bbox.x0 || x > bbox.x1 || y < bbox.y0 || y > bbox.y1) { has = false; continue; }
          let d = density(x, y);
          if (cross) d = (d - cross) / (1 - cross);
          if (d > 0.025) {
            if (has) {
              const w = d * (0.85 + 0.3 * noise(s * 0.05 + off));
              const k = Math.min(NB - 1, Math.floor(w * NB));
              buckets[k].moveTo(px, py); buckets[k].lineTo(x, y);
            }
            px = x; py = y; has = true;
          } else has = false;
        }
      }
      ctx.lineCap = "butt";
      for (let k = 0; k < NB; k++) { ctx.lineWidth = Math.max(0.35, maxW * (k + 0.5) / NB); ctx.stroke(buckets[k]); }
      ctx.lineCap = "round";
    }
    return { stroke, hatch, noise };
  }
  const blob = (x, y, cx, cy, rx, ry, amp) => { const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2; return d >= 1 ? 0 : amp * (1 - d) * (1 - d); };

  // ---------- 由參數算出臉的幾何 ----------
  function geometry(face, W) {
    const p = face.p;
    const cx = W * 0.47;
    const F = 540 * (1 + 0.12 * p.faceL) * (face.ageKey === "teen" ? 0.96 : 1) * (face.scale || 1);
    const r = [1 + 0.17 * p.foreheadH, 1 + 0.15 * p.midH, 1 + 0.17 * p.lowerH];
    const rs = r[0] + r[1] + r[2];
    const y0 = 345 + (face.shift || 0);
    const browY = y0 + F * r[0] / rs, noseY = browY + F * r[1] / rs, chinY = noseY + F * r[2] / rs + 22 * Math.max(0, p.fat || 0);
    const fat = Math.max(0, p.fat || 0), thin = Math.max(0, -(p.fat || 0));
    const hw0 = 205 * (1 + 0.14 * p.faceW - 0.05 * p.faceL - 0.07 * thin) * (face.scale || 1);
    const hw = hw0 * (1 + 0.08 * fat);
    const tempHW = hw0 * (0.9 + 0.13 * p.foreheadW);   // 胖的人額頭不太變，肉長在下半臉
    const cheekHW = hw * (1 + 0.09 * p.cheekbone + 0.05 * fat);
    const jawHW = hw * (0.78 + 0.15 * p.jawW + 0.3 * fat);
    const chinHW = Math.max(14, hw * (0.3 - 0.13 * Math.max(0, p.chinPoint) + 0.07 * Math.max(0, -p.chinPoint) + 0.05 * p.chinFull + 0.12 * fat));
    const old = face.age > 58 ? smooth((face.age - 58) / 20) : 0;
    const sag = old * 10;
    const R = [
      { x: 0, y: y0 - F * 0.07 },
      { x: tempHW * 0.72, y: y0 - F * 0.035 },
      { x: tempHW, y: y0 + F * 0.12 },
      { x: tempHW * 0.99, y: browY },
      { x: cheekHW, y: browY + (noseY - browY) * 0.45 },
      { x: cheekHW * (0.97 + 0.12 * fat - 0.06 * thin) - hw * 0.03 * (1 - p.jawW), y: noseY + 12 * fat },
      { x: jawHW, y: noseY + (chinY - noseY) * 0.45 + sag },
      { x: chinHW + (jawHW - chinHW) * (0.36 + 0.3 * Math.min(fat, 1.5)), y: chinY - (chinY - noseY) * (0.12 + 0.04 * fat) + sag * 0.6 },
      { x: chinHW, y: chinY - 5 * p.chinFull },
      { x: 0, y: chinY },
    ];
    // 胖：輪廓往橢圓靠，下巴變圓、腮幫鼓起；額頭不太變
    if (fat > 0) {
      const yc = noseY - (noseY - browY) * 0.1, a = cheekHW * (1.04 + 0.06 * fat);
      const bUp = yc - (y0 - F * 0.07), bDn = chinY - yc;
      for (const q of R) {
        const b = q.y < yc ? bUp : bDn, u = clamp((q.y - yc) / b, -1, 1);
        const ex = a * Math.sqrt(1 - u * u);
        const t = clamp(0.5 * fat, 0, 0.85) * (q.y < browY ? 0.25 : 1);
        if (q.x > 0) q.x = q.x * (1 - t) + ex * t;
      }
    }
    const asym = face.asym;
    const outline = R.concat(R.slice(1, -1).reverse().map((q) => ({ x: -q.x * (1 + asym), y: q.y })))
      .map((q) => ({ x: cx + q.x, y: q.y }));
    const eyeY = browY + (noseY - browY) * 0.32;
    const eyeCX = cheekHW * (0.43 + 0.05 * p.eyeSpacing);
    const eyeL = 84 * (1 + 0.22 * p.eyeLen) * (face.ageKey === "teen" ? 1.06 : 1) * (1 - 0.08 * fat);
    const eyeH = eyeL * clamp(0.33 + 0.11 * p.eyeH, 0.17, 0.55) * (1 - 0.15 * old) * (1 - 0.22 * fat);
    const lipTop = noseY + (chinY - noseY) * 0.25 * (1 + 0.32 * p.philtrumLen);
    const upLip = 11 * (1 + 0.6 * p.lipThick) * (1 - 0.3 * old), loLip = 15 * (1 + 0.6 * p.lipThick) * (1 - 0.3 * old);
    const mouthY = lipTop + upLip;
    const mw = cheekHW * 0.42 * (1 + 0.22 * p.mouthW);
    const aw = 50 * (1 + 0.24 * p.noseAla - 0.25 * p.noseThin);
    return { cx, F, y0, browY, noseY, chinY, hw, tempHW, cheekHW, jawHW, chinHW, outline: catmull(outline, true, 10), eyeY, eyeCX, eyeL, eyeH, lipTop, upLip, loLip, mouthY, mw, aw, old, fat, thin };
  }

  // ---------- 畫 ----------
  function draw(canvas, face, info = {}) {
    const W = 1000, H = 1400;
    canvas.width = W; canvas.height = H;
    const out = canvas.getContext("2d");
    const rng = mulberry32((face.seed ^ 0x9e3779b9) >>> 0);
    const G = geometry(face, W);
    const p = face.p, cx = G.cx;
    // 墨版：先全部畫在這一層，最後做木刻的斑駁，再印到紙上
    const layer = document.createElement("canvas");
    layer.width = W; layer.height = H;
    const c = layer.getContext("2d");
    c.fillStyle = INK; c.strokeStyle = INK; c.lineCap = "round"; c.lineJoin = "round";
    const T = makeTools(c, rng);
    const side = (fn) => { fn(1); fn(-1); };
    const X = (dx, s = 1) => cx + dx * s;

    // ---- 衣服與脖子 ----
    const neckW = G.jawHW * (0.62 + 0.12 * G.fat), neckTop = G.noseY + (G.chinY - G.noseY) * 0.5, collarY = G.chinY + 105 - 35 * G.fat;
    const shoulderY = G.chinY + 185 - 30 * G.fat, shoulderW = 360 + 40 * p.faceW + 80 * G.fat - 30 * G.thin;
    c.save();
    const robe = [{ x: X(-shoulderW - 60), y: H }, { x: X(-shoulderW - 30), y: shoulderY + 90 }, { x: X(-shoulderW * 0.75), y: shoulderY }, { x: X(-neckW - 10), y: collarY - 18 },
      { x: X(neckW + 10), y: collarY - 18 }, { x: X(shoulderW * 0.75), y: shoulderY }, { x: X(shoulderW + 30), y: shoulderY + 90 }, { x: X(shoulderW + 60), y: H }];
    path(c, catmull(robe, false, 8).concat([{ x: X(shoulderW + 60), y: H }, { x: X(-shoulderW - 60), y: H }]), true);
    c.clip();
    T.hatch({ x0: 0, y0: shoulderY - 60, x1: W, y1: H }, 1.05, 7, (x, y) => 0.35 + 0.45 * smooth((cx - x) / shoulderW) + 0.2 * smooth((y - shoulderY) / 300), 2.2);
    c.restore();
    c.lineWidth = 4;
    path(c, catmull(robe, false, 8), false); c.stroke();
    // 衣領
    if (face.collar === "cross") {
      // 交領右衽：左襟壓右襟
      c.save();
      const band = 34;
      c.beginPath();
      c.moveTo(X(neckW + 6), collarY - 20); c.lineTo(X(neckW + 6 + band), collarY - 20);
      c.lineTo(X(-neckW * 0.6 + band * 0.4), shoulderY + 210); c.lineTo(X(-neckW * 0.6 - band * 0.6), shoulderY + 175);
      c.closePath(); c.fill();
      c.beginPath();
      c.moveTo(X(-neckW - 6), collarY - 20); c.lineTo(X(-neckW - 6 - band), collarY - 20);
      c.lineTo(X(neckW * 0.2), shoulderY + 120); c.lineTo(X(neckW * 0.35), shoulderY + 95);
      c.closePath(); c.fill();
      c.globalCompositeOperation = "destination-out"; c.lineWidth = 2;
      c.beginPath(); c.moveTo(X(neckW + 6 + band * 0.55), collarY - 14); c.lineTo(X(-neckW * 0.6 + band * 0.0), shoulderY + 195); c.stroke();
      c.restore();
    } else if (face.collar === "high") {
      c.save(); c.lineWidth = 3;
      for (let i = 0; i < 4; i++) { c.beginPath(); c.ellipse(cx, collarY - 6 + i * 9, neckW + 14, 18, 0, 0.05, Math.PI - 0.05); c.stroke(); }
      c.restore();
    } else {
      c.save(); c.lineWidth = 16;
      c.beginPath(); c.ellipse(cx, collarY - 22, neckW + 30, 46, 0, 0.15, Math.PI - 0.15); c.stroke(); c.restore();
    }
    // 脖子
    c.save();
    c.fillStyle = INK;
    T.stroke([{ x: X(-neckW), y: neckTop }, { x: X(-neckW - 4), y: collarY - 30 }, { x: X(-neckW - 10), y: collarY }], 3.5, 3, { taper: false });
    T.stroke([{ x: X(neckW), y: neckTop }, { x: X(neckW + 4), y: collarY - 30 }, { x: X(neckW + 10), y: collarY }], 2.5, 2, { taper: false });
    c.beginPath(); c.rect(X(-neckW), neckTop, neckW * 2, collarY - neckTop); c.clip();
    T.hatch({ x0: X(-neckW), y0: neckTop, x1: X(neckW), y1: collarY }, 1.1, 6, (x, y) => 0.25 + 0.55 * smooth((cx - x) / neckW) + 0.5 * smooth(1 - (y - G.chinY) / 50) , 2.2);
    c.restore();

    // ---- 後面的頭髮（長髮垂在肩後） ----
    const skullTop = G.y0 - G.F * (face.hair === "bald" ? 0.25 : 0.3);
    const skullHW = G.tempHW * 1.1;
    const skull = [{ x: X(G.tempHW * 1.02), y: G.y0 + G.F * 0.16 }, { x: X(skullHW), y: G.y0 - G.F * 0.08 }, { x: X(skullHW * 0.7), y: skullTop + 20 }, { x: X(0), y: skullTop },
      { x: X(-skullHW * 0.7), y: skullTop + 20 }, { x: X(-skullHW), y: G.y0 - G.F * 0.08 }, { x: X(-G.tempHW * 1.02), y: G.y0 + G.F * 0.16 }];
    if (face.hair === "long") {
      c.save();
      // 長髮：從兩鬢垂到胸前，一束一束，末端收尖
      const len = shoulderY + 60 + rng() * 140, flare = 1.05 + rng() * 0.15;
      for (const s of [1, -1]) {
        const lock = [{ x: X(skullHW * 0.98, s), y: G.y0 - 20 }, { x: X(skullHW * 1.08 * flare, s), y: G.noseY }, { x: X(skullHW * 1.12 * flare, s), y: G.chinY + 40 },
          { x: X(skullHW * 1.0 * flare, s), y: len - 40 }, { x: X(skullHW * 0.82, s), y: len }, { x: X(neckW + 18, s), y: len - 60 },
          { x: X(neckW + 6, s), y: G.chinY + 40 }, { x: X(G.jawHW * 0.9, s), y: G.chinY - 30 }, { x: X(G.cheekHW * 0.98, s), y: G.noseY }];
        const shp = catmull(lock, true, 8);
        path(c, shp, true); c.fill();
        c.save(); path(c, shp, true); c.clip(); c.globalCompositeOperation = "destination-out";
        for (let i = 0; i < 26; i++) {
          const t = rng(), x0 = lerp(X(G.cheekHW * 0.98, s), X(skullHW * 1.06 * flare, s), t);
          T.stroke([{ x: x0, y: G.y0 + rng() * 40 }, { x: x0 + s * (8 + rng() * 14), y: (G.y0 + len) / 2 }, { x: lerp(X(neckW + 20, s), X(skullHW * 0.95 * flare, s), t), y: len - rng() * 30 }], 1 + rng() * 1.4, 0.4, { per: 8, rough: 0.4 });
        }
        c.restore();
      }
      c.restore();
    }

    // ---- 臉：先挖出紙色，再排線上明暗 ----
    c.save();
    c.globalCompositeOperation = "destination-out";
    path(c, G.outline, true); c.fill();
    c.restore();

    // 耳朵（畫在臉外側）
    const earDraw = (s) => {
      const top = G.browY - 8 - 6 * p.earSize, bot = G.noseY + 6 + 14 * p.earLobe;
      // 耳朵貼著臉的輪廓：取耳朵高度範圍內輪廓最外側
      let edge = 0; for (const q of G.outline) if (q.y > top + 10 && q.y < bot - 10 && (q.x - cx) * s > 0) edge = Math.max(edge, Math.abs(q.x - cx));
      const ex = X((edge || G.cheekHW) - 6, s);
      const ew = 26 * (1 + 0.28 * p.earSize);
      const pts = [{ x: ex - 4 * s, y: top + 6 }, { x: ex + ew * 0.7 * s, y: top - 4 }, { x: ex + ew * s, y: top + (bot - top) * 0.3 },
        { x: ex + ew * 0.8 * s, y: top + (bot - top) * 0.65 }, { x: ex + ew * (0.45 + 0.2 * p.earLobe) * s, y: bot }, { x: ex - 2 * s, y: bot - 10 }];
      c.save(); c.globalCompositeOperation = "destination-out"; path(c, catmull(pts, false, 8), true); c.fill(); c.restore();
      T.stroke(pts, 3.6, 2.6);
      T.stroke([{ x: ex + ew * 0.25 * s, y: top + 14 }, { x: ex + ew * 0.6 * s, y: top + (bot - top) * 0.35 }, { x: ex + ew * 0.35 * s, y: top + (bot - top) * 0.62 }], 2.2, 1.4);
      if (p.earLobe > 0.6) T.stroke([{ x: ex + ew * 0.2 * s, y: bot - 14 }, { x: ex + ew * 0.42 * s, y: bot - 4 }], 1.6, 1.2);
    };
    if (face.hair !== "long") side(earDraw);

    // 明暗：光從右上照來，左側與凹處用排線
    const eyeOut = [];
    const shade = (x, y) => {
      const dx = x - cx;
      // 光從右上來：亮點在右額與右顴，往外漸暗成球面，左側最暗
      const hx = (dx - G.cheekHW * 0.28) / (G.cheekHW * 1.05), hy = (y - (G.browY + G.noseY) / 2) / (G.F * 0.62);
      const r = Math.hypot(hx * (hx < 0 ? 1.25 : 1), hy);
      let d = 0.1 + 0.55 * smooth((r - 0.25) / 0.85) + 0.22 * smooth((-dx - G.cheekHW * 0.55) / (G.cheekHW * 0.4));
      for (const s of [1, -1]) {
        const lit = s > 0 ? 0.45 : 1;
        d += lit * blob(x, y, X(G.cheekHW * 0.62, s), G.noseY - G.F * 0.04, G.cheekHW * 0.26, G.F * 0.07, 0.22 + 0.4 * Math.max(0, p.cheekbone) + 0.35 * Math.max(0, p.hollow) + 0.25 * G.old);
        d += blob(x, y, X(G.eyeCX * 0.92, s), G.eyeY - G.eyeH * 0.7, G.eyeL * 0.72, G.eyeH * 1.5, (0.34 + 0.35 * Math.max(0, p.browBone) + 0.2 * G.old) * (s > 0 ? 0.75 : 1));
        d += blob(x, y, X(G.tempHW * 0.86, s), G.eyeY - 6, 30, 46, 0.65 * Math.max(0, p.templeSunk));
        d += blob(x, y, X(G.jawHW * 0.75, s), G.noseY + (G.chinY - G.noseY) * 0.4, 40, 60, 0.3 * G.old + 0.25 * Math.max(0, p.hollow));
      }
      d += blob(x, y, cx - 18, (G.browY + G.noseY) / 2 + 18, 15, (G.noseY - G.browY) * 0.4, 0.5 + 0.35 * p.noseBridge);
      d += blob(x, y, cx, G.noseY + 9, G.aw * 0.95, 9, 0.55);
      d += blob(x, y, cx, G.mouthY + G.loLip + 10, G.mw * 0.6, 10, 0.6);
      d += blob(x, y, cx, G.chinY - 4, G.chinHW + 34, 16, 0.3);
      if (face.hair !== "bald") d += 0.45 * smooth((G.y0 + 40 - y) / 50);
      // 上唇在陰影裡
      if (y > G.lipTop - 2 && y < G.mouthY + 1 && Math.abs(x - cx) < G.mw * 0.9) d += 0.45;
      return clamp(d, 0, 1);
    };
    c.save();
    const bald = face.hair === "bald";
    c.beginPath();
    const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const u = P[i], v = P[(i + 1) % P.length]; a += u.x * v.y - v.x * u.y; } return a; };
    const skP = catmull(skull, false, 8);
    if (bald && Math.sign(area(skP)) !== Math.sign(area(G.outline))) skP.reverse();
    for (const shp of bald ? [G.outline, skP] : [G.outline]) { c.moveTo(shp[0].x, shp[0].y); for (const q of shp) c.lineTo(q.x, q.y); c.closePath(); }
    c.clip("nonzero");
    const bb = { x0: cx - (bald ? skullHW : G.cheekHW) - 10, y0: bald ? skullTop - 10 : G.y0 - 60, x1: cx + (bald ? skullHW : G.cheekHW) + 10, y1: G.chinY + 10 };
    const shadeFace = shade;
    const shadeAll = bald ? (x, y) => clamp(shadeFace(x, y) - 0.55 * blob(x, y, cx + skullHW * 0.3, skullTop + 55, 70, 38, 1), 0, 1) : shadeFace;
    T.hatch(bb, 1.08, 4.3, shadeAll, 2.5);
    T.hatch(bb, -0.45, 5.2, shadeAll, 2.1, 0.5);
    c.restore();

    // 臉的輪廓
    c.fillStyle = INK;
    const half = G.outline.length / 2;
    T.stroke(G.outline.slice(Math.floor(half * 0.12), Math.floor(half * 1.0) + 1), 4.6, 4.2, { raw: true, rough: 0.35 });
    T.stroke(G.outline.slice(Math.floor(half * 1.0), Math.floor(half * 1.88)), 5.2, 4.6, { raw: true, rough: 0.35 });
    // 胖：雙下巴、頰肉垂
    if (G.fat > 0.3) {
      const f = G.fat;
      // 第二層下巴的兩端接在臉的輪廓上
      const top = G.chinY - (G.chinY - G.noseY) * 0.32;
      let wd = 0; for (const q of G.outline) if (Math.abs(q.y - top) < 8) wd = Math.max(wd, Math.abs(q.x - cx));
      wd = (wd || G.jawHW) * 0.92;
      const dy = 16 + 22 * f;
      const arc = catmull([{ x: cx - wd, y: top }, { x: cx - wd * 0.7, y: G.chinY + dy * 0.75 }, { x: cx, y: G.chinY + dy }, { x: cx + wd * 0.7, y: G.chinY + dy * 0.75 }, { x: cx + wd, y: top }], false, 10);
      // 第二層下巴：先挖成紙色（蓋掉脖子），再補上排線
      const band = arc.concat([{ x: cx + wd, y: top - 2 }, { x: cx - wd, y: top - 2 }]);
      // 只動臉外面那一圈（臉本身的排線保留）
      const outside = () => { c.beginPath(); c.rect(0, 0, W, H); c.moveTo(G.outline[0].x, G.outline[0].y); for (const q of G.outline) c.lineTo(q.x, q.y); c.closePath(); c.clip("evenodd"); };
      c.save(); outside(); c.globalCompositeOperation = "destination-out"; path(c, band, true); c.fill(); c.restore();
      c.save(); outside(); path(c, band, true); c.clip();
      T.hatch({ x0: cx - wd - 4, y0: top - 4, x1: cx + wd + 4, y1: G.chinY + dy + 4 }, 1.08, 4.3, (x, y) => clamp(0.15 + 0.55 * smooth((cx - x) / wd) + 0.6 * smooth((y - G.chinY - dy * 0.45) / (dy * 0.6)), 0, 1), 2.5);
      c.restore();
      T.stroke(arc, 4.2, 4.2, { raw: true, rough: 0.3 });
      // 頰肉：從顴骨繞到嘴角外側的弧，越胖越深
      side((s) => {
        const pts = [{ x: X(G.cheekHW * 0.55, s), y: G.noseY - 20 }, { x: X(G.cheekHW * 0.74, s), y: G.mouthY }, { x: X(G.jawHW * 0.62, s), y: G.chinY - 24 }];
        T.stroke(catmull(pts, false, 6), 0.8, 2.6 * Math.min(f, 1.5), { per: 2 });
      });
    }

    // ---- 眉 ----
    const browDraw = (s) => {
      const inner = G.eyeCX - G.eyeL * 0.55 + 6 * p.yintangW - 4;
      const len = G.eyeL * clamp(1.02 + 0.5 * p.browLen, 0.6, 2);
      const by = G.eyeY - G.eyeH * 0.95 - 15 * clamp(1 + 0.6 * p.browGap, 0.2, 2.2);
      const ang = -0.16 * p.browAngle;
      const thick = 12 * clamp(1 + 0.55 * p.browThick, 0.4, 2.2);
      const pts = [];
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        pts.push({ x: X(inner + len * t, s), y: by - Math.sin(t * Math.PI * 0.9) * (7 + 3 * p.browAngle) + Math.tan(ang) * len * t + (G.old * 6 * t * t) });
      }
      if (p.browMessy < 0.4) {
        T.stroke(pts, thick, thick * 0.35, { taperPow: 0.25 });
        // 幾根毛
        c.save(); c.globalCompositeOperation = "destination-out"; c.lineWidth = 1;
        for (let i = 0; i < 10; i++) { const t = rng(); const q = pts[Math.min(5, Math.floor(t * 6))]; c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x + s * 8, q.y - 2 + rng() * 4); c.stroke(); }
        c.restore();
      } else {
        // 散、逆：一根根的短毛，尾端反向
        const n = 34 + Math.floor(20 * p.browThick);
        for (let i = 0; i < n; i++) {
          const t = rng(), k = Math.min(5, Math.floor(t * 6)), f = t * 6 - k;
          const q = { x: lerp(pts[k].x, pts[k + 1].x, f), y: lerp(pts[k].y, pts[k + 1].y, f) + (rng() - 0.5) * thick * (1 + 0.6 * p.browMessy) };
          const rev = t > 0.55 && rng() < 0.4 + 0.3 * p.browMessy;
          const a = (rev ? Math.PI - 0.5 : -0.35) * s + (rng() - 0.5) * 0.9 * p.browMessy;
          const L = 9 + rng() * 10;
          T.stroke([{ x: q.x, y: q.y }, { x: q.x + Math.cos(a) * L * s, y: q.y + Math.sin(a) * L }], 2.6, 0.6, { per: 2, taper: false });
        }
      }
      if (p.browBone > 0.6) T.stroke([{ x: X(inner + len * 0.15, s), y: by - thick - 10 }, { x: X(inner + len * 0.6, s), y: by - thick - 16 }, { x: X(inner + len * 0.95, s), y: by - thick - 8 }], 2.2, 1.4);
    };
    side(browDraw);
    if (p.xuanzhen > 0.45 || G.old > 0.6) {
      T.stroke([{ x: cx - 3, y: G.eyeY - G.eyeH * 2.2 }, { x: cx - 2, y: G.eyeY - G.eyeH * 0.9 }], 2.2, 1.6);
      if (p.xuanzhen > 0.9) T.stroke([{ x: cx + 9, y: G.eyeY - G.eyeH * 2 }, { x: cx + 8, y: G.eyeY - G.eyeH * 1.1 }], 1.8, 1.2);
    }

    // ---- 眼 ----
    const eyeDraw = (s) => {
      const ex = X(G.eyeCX, s), ey = G.eyeY, L = G.eyeL, Hh = G.eyeH;
      const sl = -0.13 * p.eyeSlant;
      const rot = (dx, dy) => ({ x: ex + (dx * Math.cos(sl) - dy * Math.sin(sl)) * s, y: ey + dx * Math.sin(sl) + dy * Math.cos(sl) });
      const upper = [], lower = [];
      for (let i = 0; i <= 14; i++) {
        const t = i / 14, dx = -L / 2 + L * t;
        const peak = Math.sin(Math.pow(t, 0.8) * Math.PI);
        upper.push(rot(dx, -Hh * peak));
        lower.push(rot(dx, Hh * 0.55 * Math.sin(t * Math.PI) * (1 - 0.2 * t)));
      }
      const shape = upper.concat(lower.slice().reverse());
      eyeOut.push(shape);
      // 眼白：挖成紙色
      c.save(); c.globalCompositeOperation = "destination-out"; path(c, shape, true); c.fill(); c.restore();
      // 瞳孔
      c.save(); path(c, shape, true); c.clip();
      const ir = Hh * clamp(0.78 - 0.26 * p.irisSmall, 0.34, 1.0);
      const icx = ex + L * 0.04 * s, icy = ey - Hh * 0.18 + p.irisPos * -Hh * 0.28;
      c.beginPath(); c.arc(icx, icy, ir, 0, Math.PI * 2); c.fill();
      c.globalCompositeOperation = "destination-out";
      c.beginPath(); c.arc(icx + ir * 0.35, icy - ir * 0.35, ir * 0.22, 0, Math.PI * 2); c.fill();
      if (p.eyeWet > 0.5) { c.beginPath(); c.arc(icx - ir * 0.3, icy + ir * 0.3, ir * 0.12, 0, Math.PI * 2); c.fill(); }
      c.restore();
      // 上眼皮粗、下眼皮細
      T.stroke(upper, 6.4, 3.6, { per: 3, taperPow: 0.25 });
      // 眼尾上揚時拉出一筆
      if (p.eyeSlant > 0.3) { const q = upper[14]; T.stroke([upper[12], q, { x: q.x + s * 12 * p.eyeSlant, y: q.y - 8 * p.eyeSlant }], 3.6, 1, { per: 3 }); }
      T.stroke(lower.slice(3), 1.4, 2, { per: 3 });
      // 雙眼皮或眼皮摺
      if (face.seed % 3 !== 0) T.stroke(upper.slice(3, 13).map((q) => ({ x: q.x, y: q.y - Hh * 0.35 - 2 })), 1.6, 1.2, { per: 3 });
      // 眼尾睫毛
      for (let i = 0; i < 3; i++) { const q = upper[14 - i]; T.stroke([q, { x: q.x + s * (7 + i * 2), y: q.y - 6 + i * 3 }], 2, 0.6, { per: 2 }); }
      // 桃花眼：下眼瞼水光
      if (p.eyeWet > 0.6) T.stroke(lower.slice(4, 13).map((q) => ({ x: q.x, y: q.y + 4 })), 1, 1.4, { per: 3 });
      // 魚尾紋
      const fish = clamp(0.5 * p.fishtail + 1.2 * G.old, 0, 2);
      const tail = upper[14];
      for (let i = 0; i < Math.round(fish * 2.2); i++) {
        const a = (-0.5 + i * 0.32) ;
        T.stroke([{ x: tail.x + s * 10, y: tail.y + i * 3 }, { x: tail.x + s * (28 + i * 4), y: tail.y + Math.sin(a) * 18 + i * 4 }], 1.6, 0.6, { per: 3 });
      }
      // 胖：眼下肉把眼睛擠小
      if (G.fat > 0.5) T.stroke(lower.slice(3, 12).map((q) => ({ x: q.x, y: q.y + Hh * 0.45 + 2 })), 0.6, 1.4 * G.fat, { per: 3 });
      // 眼袋
      if (G.old > 0.3) T.stroke(lower.slice(2, 13).map((q) => ({ x: q.x, y: q.y + Hh * 0.7 })), 0.8, 1.6, { per: 3 });
    };
    side(eyeDraw);

    // ---- 鼻 ----
    const crook = 16 * p.noseCrooked;
    const tipY = G.noseY - 6 + 10 * Math.max(0, p.noseHook);
    const tr = 25 * (1 + 0.3 * p.noseTip - 0.22 * p.noseThin);
    const bw = 10 * (1 - 0.3 * p.noseThin);
    T.stroke([{ x: cx - bw, y: G.browY + 26 }, { x: cx - bw - 2 + crook * 0.4, y: (G.browY + G.noseY) / 2 }, { x: cx - bw - 3 + crook, y: tipY - tr * 1.1 }], 1.2, 2.4);
    T.stroke([{ x: cx + bw + 2 + crook * 0.4, y: (G.browY + G.noseY) / 2 + 10 }, { x: cx + bw + 3 + crook, y: tipY - tr * 1.2 }], 0.8, 1.4);
    // 鼻頭
    T.stroke([{ x: cx - tr * 0.9 + crook, y: tipY - 2 }, { x: cx - tr * 0.3 + crook, y: tipY + tr * 0.38 }, { x: cx + tr * 0.4 + crook, y: tipY + tr * 0.36 }, { x: cx + tr * 0.95 + crook, y: tipY - 4 }], 2.6, 2);
    // 鼻翼
    side((s) => {
      const ax = X(G.aw, s) + crook * 0.6;
      T.stroke([{ x: cx + s * tr * 0.9 + crook, y: tipY - tr * 0.9 }, { x: ax + s * 4, y: G.noseY - 16 }, { x: ax, y: G.noseY }, { x: cx + s * tr * 0.75 + crook, y: G.noseY + 2 }], s < 0 ? 3.6 : 2.6, 2.2);
      // 鼻孔
      const nr = 8.5 * (1 + 0.5 * p.nostrilShow);
      c.beginPath(); c.ellipse(cx + s * (tr * 0.75 + 4) + crook, G.noseY - 3 - 5 * Math.max(0, p.nostrilShow), nr * 1.25, nr * (0.55 + 0.25 * Math.max(0, p.nostrilShow)), s * 0.35, 0, Math.PI * 2); c.fill();
    });

    // ---- 人中與法令 ----
    side((s) => T.stroke([{ x: cx + s * 8, y: G.noseY + 8 }, { x: cx + s * 10, y: G.lipTop - 2 }], 1.3, 1));
    const fl = clamp(0.35 * p.faling + 0.9 * G.old + (face.age > 40 ? 0.3 : 0), 0, 2);
    if (fl > 0.25) side((s) => {
      const len = 1 + 0.4 * Math.max(0, p.faling);
      T.stroke([{ x: X(G.aw + 6, s), y: G.noseY - 10 }, { x: X(G.aw + 22, s), y: G.noseY + 24 * len }, { x: X(G.mw + 16 + 10 * p.faling, s), y: G.mouthY + 26 * len }], 1 + 1.4 * fl, 0.6);
    });

    // ---- 嘴 ----
    const cy0 = G.mouthY, corner = -9 * p.mouthCorner + 4 * G.old;
    const slit = [{ x: cx - G.mw, y: cy0 + corner }, { x: cx - G.mw * 0.5, y: cy0 + 1 }, { x: cx, y: cy0 + 3 }, { x: cx + G.mw * 0.5, y: cy0 + 1 }, { x: cx + G.mw, y: cy0 + corner }];
    T.stroke(slit, 4.2, 4.2, { taperPow: 0.35 });
    T.stroke([{ x: cx - G.mw * 0.92, y: cy0 + corner - 2 }, { x: cx - G.mw * 0.28, y: G.lipTop }, { x: cx, y: G.lipTop + 4 }, { x: cx + G.mw * 0.28, y: G.lipTop }, { x: cx + G.mw * 0.92, y: cy0 + corner - 2 }], 1.2, 1.2);
    T.stroke([{ x: cx - G.mw * 0.7, y: cy0 + G.loLip * 0.8 }, { x: cx, y: cy0 + G.loLip + 2 }, { x: cx + G.mw * 0.7, y: cy0 + G.loLip * 0.8 }], 1.4, 2.2);
    if (G.old > 0.5) side((s) => T.stroke([{ x: X(G.mw + 4, s), y: cy0 + corner + 6 }, { x: X(G.mw + 10, s), y: cy0 + 40 }], 1.4, 0.6));

    // ---- 抬頭紋 ----
    const lines = Math.round(clamp((face.age - 30) / 12, 0, 4) + (p.foreheadH < -0.6 ? 1 : 0));
    for (let i = 0; i < lines; i++) {
      const y = G.browY - 40 - i * 15 - G.F * 0.02;
      if (y < G.y0 + 16) break;
      const w = G.tempHW * (0.55 - i * 0.06);
      T.stroke([{ x: cx - w, y: y + 4 }, { x: cx - w * 0.3, y: y - 3 }, { x: cx + w * 0.3, y: y - 1 }, { x: cx + w, y: y + 5 }], 1.6, 1.2, { rough: 0.6 });
    }

    // ---- 頭髮 ----
    const hairline = [{ x: X(-G.tempHW * 1.02), y: G.y0 + G.F * 0.16 }, { x: X(-G.tempHW * 0.78), y: G.y0 + 6 }, { x: X(0), y: G.y0 - 2 - 6 * Math.max(0, p.foreheadH) }, { x: X(G.tempHW * 0.78), y: G.y0 + 6 }, { x: X(G.tempHW * 1.02), y: G.y0 + G.F * 0.16 }];
    const hairShape = catmull(hairline, false, 8).concat(catmull(skull, false, 8));
    const crown = { x: cx + (rng() - 0.5) * G.tempHW * 0.5, y: skullTop + 26 };
    const whiteHair = G.old > 0.55;
    const carve = (shape, from, n) => {
      // 在黑色頭髮上刻出白色髮絲：從分線梳向邊緣，弧線、粗細不一
      c.save(); path(c, shape, true); c.clip();
      c.globalCompositeOperation = "destination-out";
      c.fillStyle = "#000";
      let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
      for (const q of shape) { bx0 = Math.min(bx0, q.x); bx1 = Math.max(bx1, q.x); by0 = Math.min(by0, q.y); by1 = Math.max(by1, q.y); }
      const spread = (bx1 - bx0) * 0.18;
      for (let i = 0; i < n; i++) {
        const t = (i + rng() * 0.6) / n;
        const tgt = shape[Math.floor(t * shape.length) % shape.length];
        const st = { x: from.x + (rng() - 0.5) * spread, y: from.y + (rng() - 0.5) * 8 };
        const mx = (st.x + tgt.x) / 2, my = (st.y + tgt.y) / 2;
        const dx = tgt.x - st.x, dy = tgt.y - st.y, L = Math.hypot(dx, dy) || 1;
        const bend = (rng() * 0.3 + 0.15) * L * (dx >= 0 ? 1 : -1);
        const ctrl = { x: mx + (-dy / L) * bend * 0.5, y: my + (dx / L) * bend * 0.5 - L * 0.12 };
        const pts = [];
        for (let k = 0; k <= 8; k++) { const u = k / 8; pts.push({ x: (1 - u) * (1 - u) * st.x + 2 * (1 - u) * u * ctrl.x + u * u * tgt.x, y: (1 - u) * (1 - u) * st.y + 2 * (1 - u) * u * ctrl.y + u * u * tgt.y }); }
        const w = (whiteHair ? 2.8 : 1.3) * (0.6 + rng() * 0.9);
        T.stroke(pts.slice(0, 7 + Math.floor(rng() * 2)), w, w * 0.5, { per: 3, rough: 0.4 });
      }
      c.restore();
      c.fillStyle = INK;
    };
    if (face.hair === "bald") {
      T.stroke(catmull(skull, false, 8), 4.2, 4.2, { raw: true });
      for (let i = 0; i < 6; i++) { const a = i % 3, b = Math.floor(i / 3); c.beginPath(); c.arc(cx - 24 + a * 24, skullTop + 40 + b * 22, 3.6, 0, Math.PI * 2); c.fill(); }
    } else {
      path(c, hairShape, true); c.fill();
      carve(hairShape, crown, whiteHair ? 90 : 64);
      const bunAt = (bx, by, r) => {
        c.beginPath(); c.ellipse(bx, by, r, r * 0.86, 0, 0, Math.PI * 2); c.fill();
        const ring = []; for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; ring.push({ x: bx + Math.cos(a) * r, y: by + Math.sin(a) * r * 0.86 }); }
        carve(ring, { x: bx - r * 0.2, y: by - r * 0.3 }, whiteHair ? 30 : 22);
      };
      if (face.hair === "topknot") {
        bunAt(cx, skullTop - 22, 36);
        c.fillRect(cx - 40, skullTop - 6, 80, 9);
        T.stroke([{ x: cx - 70, y: skullTop - 28 }, { x: cx + 74, y: skullTop - 18 }], 5, 4, { taper: false });
      } else if (face.hair === "cap") {
        const cap = [{ x: X(-skullHW * 1.02), y: G.y0 - 2 }, { x: X(-skullHW * 0.9), y: skullTop - 40 }, { x: X(0), y: skullTop - 60 }, { x: X(skullHW * 0.9), y: skullTop - 40 }, { x: X(skullHW * 1.02), y: G.y0 - 2 }];
        path(c, catmull(cap, false, 8), true); c.fill();
        c.save(); c.globalCompositeOperation = "destination-out"; c.lineWidth = 3;
        for (let i = 1; i < 6; i++) { c.beginPath(); c.moveTo(X(-skullHW * 0.95), G.y0 - 4 - i * 22); c.lineTo(X(skullHW * 0.95), G.y0 - 4 - i * 22); c.stroke(); }
        c.restore();
        side((s) => T.stroke([{ x: X(skullHW * 0.9, s), y: skullTop - 20 }, { x: X(skullHW * 1.32, s), y: skullTop - 26 }], 7, 5, { taper: false }));
      } else if (face.hair === "band") {
        c.save(); c.globalCompositeOperation = "destination-out"; c.lineWidth = 16;
        c.beginPath(); c.ellipse(cx, G.y0 - 8, skullHW * 1.02, 26, 0, Math.PI * 1.02, Math.PI * 1.98); c.stroke(); c.restore();
        c.lineWidth = 3; c.beginPath(); c.ellipse(cx, G.y0 - 8, skullHW * 1.02, 34, 0, Math.PI * 1.02, Math.PI * 1.98); c.stroke();
        c.beginPath(); c.ellipse(cx, G.y0 - 8, skullHW * 1.02, 18, 0, Math.PI * 1.02, Math.PI * 1.98); c.stroke();
        T.stroke([{ x: X(skullHW * 0.95), y: G.y0 - 6 }, { x: X(skullHW * 1.4), y: G.y0 + 40 }, { x: X(skullHW * 1.3), y: G.y0 + 120 }], 9, 4);
      } else if (face.hair === "highbun") {
        bunAt(cx, skullTop - 40, 56);
        side((s) => { const py = Math.max(70, skullTop - 92); T.stroke([{ x: cx + s * 20, y: skullTop - 62 }, { x: cx + s * 96, y: py }], 4, 2.4, { taper: false }); c.beginPath(); c.arc(cx + s * 98, py - 2, 7, 0, Math.PI * 2); c.fill(); T.stroke([{ x: cx + s * 98, y: py + 6 }, { x: cx + s * 102, y: py + 44 }], 1.6, 1.2); });
      } else if (face.hair === "twobuns") {
        side((s) => bunAt(cx + s * skullHW * 0.62, skullTop + 4, 40));
      } else if (face.hair === "lowbun") {
        side((s) => bunAt(cx + s * skullHW * 0.95, G.y0 + 30, 28));
      } else if (face.hair === "loose") {
        side((s) => {
          const pts = [{ x: X(skullHW, s), y: G.y0 - 10 }, { x: X(skullHW * 1.12, s), y: G.noseY }, { x: X(skullHW * 1.05, s), y: G.chinY + 80 }, { x: X(skullHW * 0.86, s), y: G.chinY + 90 }, { x: X(G.cheekHW * 1.02, s), y: G.noseY }, { x: X(G.tempHW * 1.02, s), y: G.y0 + G.F * 0.16 }];
          const shp = catmull(pts, true, 8); path(c, shp, true); c.fill(); carve(shp, { x: X(skullHW * 0.8, s), y: G.y0 - 40 }, 20);
        });
        T.stroke([{ x: cx - 20, y: skullTop - 12 }, { x: cx + 20, y: skullTop - 30 }, { x: cx + 60, y: skullTop - 20 }], 6, 2);
      }
    }

    // 瀏海：蓋住額頭，大幅改變臉的印象
    if (face.fringe && face.hair !== "bald" && face.hair !== "cap") {
      const fy = G.browY - 22 - 20 * rng();
      const fr = [{ x: X(-G.tempHW * 1.04), y: G.y0 + G.F * 0.14 }, { x: X(-G.tempHW * 0.95), y: G.y0 - 30 }, { x: X(0), y: skullTop + 40 }, { x: X(G.tempHW * 0.95), y: G.y0 - 30 }, { x: X(G.tempHW * 1.04), y: G.y0 + G.F * 0.14 }];
      const n = 7 + Math.floor(rng() * 4), bottom = [];
      for (let i = n; i >= 0; i--) { const t = i / n; bottom.push({ x: X(lerp(-G.tempHW * 1.04, G.tempHW * 1.04, t)), y: fy - 26 - 8 * Math.sin(t * Math.PI) }); }
      const shp = catmull(fr, false, 8).concat(catmull(bottom, false, 6));
      path(c, shp, true); c.fill();
      // 一綹一綹尖端垂下來
      const locks = 14 + Math.floor(rng() * 8), sweep = (rng() - 0.5) * 30;
      for (let i = 0; i < locks; i++) {
        const t = (i + 0.5 + (rng() - 0.5) * 0.5) / locks, x0 = X(lerp(-G.tempHW * 0.98, G.tempHW * 0.98, t));
        const len = 30 + rng() * 26, y0 = fy - 40 - 8 * Math.sin(t * Math.PI);
        T.stroke([{ x: x0, y: y0 }, { x: x0 + sweep * 0.4, y: y0 + len * 0.6 }, { x: x0 + sweep + (rng() - 0.5) * 10, y: y0 + len }], 22 + rng() * 10, 1.5, { per: 6, taperPow: 0.15, rough: 0.2 });
      }
      carve(shp, { x: crown.x, y: skullTop + 30 }, 40);
    }

    // ---- 鬍鬚 ----
    const hairStroke = (x, y, dx, dy, w) => T.stroke([{ x, y }, { x: x + dx * 0.5 + (rng() - 0.5) * 6, y: y + dy * 0.5 }, { x: x + dx, y: y + dy }], w, 0.4, { per: 3 });
    if (face.beard === "mustache" || face.beard === "goatee" || face.beard === "full" || face.beard === "long") {
      side((s) => { for (let i = 0; i < 14; i++) { const t = i / 14; hairStroke(cx + s * (6 + t * G.mw * 0.9), G.lipTop - 6 + t * 4, s * (14 + t * 18), 10 + t * 16, whiteHair ? 1.4 : 2.6); } });
    }
    if (face.beard === "goatee" || face.beard === "full" || face.beard === "long") {
      const n = face.beard === "goatee" ? 26 : 50;
      const len = face.beard === "long" ? 150 + rng() * 110 : face.beard === "full" ? 70 : 46;
      for (let i = 0; i < n; i++) {
        const t = (i / n) * 2 - 1;
        const wide = face.beard === "full" ? G.jawHW * 0.9 : G.chinHW + 20;
        const x = cx + t * wide, y = G.mouthY + G.loLip + 10 + Math.abs(t) * (face.beard === "full" ? -30 : 4);
        hairStroke(x, y, -t * 12 + (rng() - 0.5) * 10, len * (1 - 0.35 * Math.abs(t)) * (0.8 + rng() * 0.4), whiteHair ? 1.3 : 2.4);
      }
    }

    // ---- 木刻的斑駁：墨色不均、刀痕 ----
    c.save();
    c.globalCompositeOperation = "destination-out";
    const specks = [new Path2D(), new Path2D(), new Path2D()];
    for (let i = 0; i < 2600; i++) { const s = 0.6 + rng() * 1.6; specks[Math.floor(rng() * 3)].rect(rng() * W, rng() * H, s, s); }
    specks.forEach((sp, i) => { c.globalAlpha = 0.3 + i * 0.2; c.fill(sp); });
    c.globalAlpha = 0.18; c.lineWidth = 0.8;
    const scr = new Path2D();
    for (let i = 0; i < 60; i++) { const y = rng() * H, x = rng() * W; scr.moveTo(x, y); scr.lineTo(x + 60 + rng() * 140, y + (rng() - 0.5) * 6); }
    c.stroke(scr);
    c.restore();

    // ---- 紙 ----
    out.drawImage(paperTexture(W, H), 0, 0);
    out.save(); out.beginPath(); out.rect(38, 38, W - 76, H - 76); out.clip();
    out.globalAlpha = 0.94; out.drawImage(layer, 0, 0); out.globalAlpha = 1;
    out.restore();

    // ---- 版框、標題、標註、印 ----
    out.strokeStyle = INK; out.fillStyle = INK;
    out.lineWidth = 5; out.strokeRect(26, 26, W - 52, H - 52);
    out.lineWidth = 1.4; out.strokeRect(38, 38, W - 76, H - 76);
    // 右側直行標題
    const traits = face.traits.map((k) => TRAITS.find((t) => t.key === k)).filter(Boolean);
    const title = traits.length ? traits.map((t) => t.label).join("・") : "無名之相";
    out.lineWidth = 1.4;
    out.beginPath(); out.moveTo(W - 120, 38); out.lineTo(W - 120, H - 38); out.stroke();
    const vtext = (str, x, y, size, color = INK, gap = 1.08) => {
      out.fillStyle = color; out.font = `900 ${size}px "Noto Serif TC", "Songti TC", serif`; out.textAlign = "center"; out.textBaseline = "top";
      let yy = y;
      for (const ch of str) { if (ch === "・") { out.beginPath(); out.arc(x, yy + size * 0.35, size * 0.09, 0, 7); out.fill(); yy += size * 0.7; continue; } out.fillText(ch, x, yy); yy += size * gap; }
      return yy;
    };
    let ty = vtext(info.name ? info.name : "角色相譜", W - 79, 70, 40);
    out.fillRect(W - 92, ty + 6, 26, 2);
    const maxT = H - 380 - ty;
    const tsize = clamp(Math.floor(maxT / Math.max(4, title.length * 1.02)), 18, 34);
    vtext(title, W - 79, ty + 26, tsize);
    // 左上：第幾相、五行形
    const numZh = (n) => { const d = "〇一二三四五六七八九"; return String(n).split("").map((x) => d[+x]).join(""); };
    vtext(`第${numZh(face.no)}相`, 76, 70, 22, INK, 1.12);
    vtext(`${face.element}形`, 76, 70 + 22 * 1.12 * (numZh(face.no).length + 2) + 14, 22, INK);
    // 標註：部位 → 相書用語
    const anchors = {
      forehead: { x: cx - 40, y: G.y0 + (G.browY - G.y0) * 0.45 },
      yintang: { x: cx, y: G.eyeY - G.eyeH * 1.6 },
      brow: { x: X(-(G.eyeCX + G.eyeL * 0.3)), y: G.eyeY - G.eyeH * 0.9 - 22 },
      eye: { x: X(G.eyeCX + G.eyeL * 0.3), y: G.eyeY },
      temple: { x: X(G.tempHW * 0.88), y: G.eyeY - 6 },
      nose: { x: cx + 16, y: G.noseY - 10 },
      cheek: { x: X(-G.cheekHW * 0.7), y: G.noseY - G.F * 0.05 },
      philtrum: { x: cx - 6, y: (G.noseY + G.lipTop) / 2 + 4 },
      mouth: { x: X(-(G.mw + 18)), y: G.mouthY + 16 },
      ear: { x: X(G.cheekHW * 0.99 + 22), y: G.noseY - 6 },
      chin: { x: cx + 10, y: G.chinY - 18 },
    };
    const marks = [];
    for (const t of traits) for (const m of t.marks) if (!marks.some((q) => q.term === m.term)) marks.push(m);
    const leftCol = [], rightCol = [];
    marks.slice(0, 8).forEach((m) => { const a = anchors[m.at]; (a.x < cx ? leftCol : rightCol).push({ ...m, a }); });
    // 單邊太多就挪到另一邊
    while (leftCol.length > rightCol.length + 2) rightCol.push(leftCol.pop());
    while (rightCol.length > leftCol.length + 2) leftCol.push(rightCol.pop());
    const place = (col, x) => {
      col.sort((u, v) => u.a.y - v.a.y);
      let lastBottom = 150;
      for (const m of col) {
        const size = 26, h = m.term.length * size * 1.05 + 14;
        let top = Math.max(lastBottom + 18, m.a.y - h / 2);
        top = Math.min(top, H - 120 - h);
        lastBottom = top + h;
        // 標籤框
        out.strokeStyle = INK; out.lineWidth = 1.6;
        out.fillStyle = PAPER; out.fillRect(x - 22, top, 44, h); out.strokeRect(x - 22, top, 44, h);
        vtext(m.term, x, top + 8, size, INK, 1.05);
        // 引線
        const ex = x < cx ? x + 22 : x - 22;
        out.lineWidth = 1.3;
        out.beginPath(); out.moveTo(ex, top + h / 2); out.lineTo(m.a.x, m.a.y); out.stroke();
        out.fillStyle = CINNABAR; out.beginPath(); out.arc(m.a.x, m.a.y, 4.5, 0, 7); out.fill();
      }
    };
    place(leftCol, 132);
    place(rightCol, W - 175);
    // 朱印
    const sx = 64, sy = H - 190, ss = 96;
    out.fillStyle = CINNABAR; out.fillRect(sx, sy, ss, ss);
    out.fillStyle = PAPER; out.font = `900 40px "Noto Serif TC", serif`; out.textAlign = "center"; out.textBaseline = "middle";
    out.fillText("相", sx + ss * 0.27 + 8, sy + ss * 0.3); out.fillText("譜", sx + ss * 0.27 + 8, sy + ss * 0.74);
    out.fillText("面", sx + ss * 0.73 - 8, sy + ss * 0.3); out.fillText("館", sx + ss * 0.73 - 8, sy + ss * 0.74);
    out.save(); out.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 260; i++) { out.globalAlpha = 0.5; out.fillRect(sx + rng() * ss, sy + rng() * ss, 1 + rng() * 2.5, 1 + rng() * 2.5); }
    out.restore();
    out.globalCompositeOperation = "destination-over"; out.fillStyle = PAPER; out.fillRect(sx, sy, ss, ss); out.globalCompositeOperation = "source-over";
    // 頁腳
    if (!info.clean) {
      out.font = `500 15px "Noto Sans TC", sans-serif`; out.textAlign = "left"; out.textBaseline = "alphabetic";
      const ft = "面相館・角色相譜　依相書生成，人物純屬虛構", fw = out.measureText(ft).width;
      out.fillStyle = PAPER; out.fillRect(170, H - 80, fw + 24, 32);
      out.strokeStyle = INK; out.lineWidth = 1; out.strokeRect(170, H - 80, fw + 24, 32);
      out.fillStyle = INK; out.fillText(ft, 182, H - 58);
    }
    return { G, marks };
  }

  root.FateFace = { TRAITS, GROUPS, PARAMS, parse, make, draw };
})(typeof window !== "undefined" ? window : globalThis);
