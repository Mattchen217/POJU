/**
 * Pipeline v3 · body_polish — 合规加厚 + 目标语言出稿（做给人读）。
 * 上游已做准；本步禁改事实/门槛/页角色；chart_anchors **B 装配**盖回。
 * 一次 invoke = 一个 locale（zh|en|fr|es）；含中译中。
 */

import { callLLM } from "@/lib/llm/router";
import { extractJson } from "@/lib/base-analysis-v2/compute/compute-call";
import type { DeliverySegmentKey } from "@/lib/llm/pro/delivery/delivery-schema";
import {
  DELIVERY_SINGLE_CALL_TIMEOUT_MS,
  PAGE_SCHEMA_FILL_MAX_TOKENS,
} from "@/lib/llm/pro/delivery/delivery-tasks";
import { deliveryLabTransportMaxAttempts } from "@/lib/llm/pro/delivery/lab/provider-call-budget";
import type { DeliveryPageData } from "@/lib/llm/pro/delivery/page-schema/types";
import { coercePageSchemaLoose } from "@/lib/llm/pro/delivery/pipeline-v3/content-body";
import { buildBodyGateAvoidanceBlockForPolish } from "@/lib/llm/pro/delivery/pipeline-v3/gate-body-category";
import { scrubInventedPercentPlaceholdersInTree } from "@/lib/llm/pro/delivery/pipeline-v3/invented-user-number";
import { templateVoicePromptBlock } from "@/lib/llm/pro/delivery/pipeline-v3/template-voice";
import type { ContentGateVerdict } from "@/lib/llm/pro/delivery/pipeline-v3/gate-phase-a";
import {
  buildLabCallTrace,
  type LabCallTrace,
} from "@/lib/llm/pro/delivery/lab/call-trace";
import type { BodyPolishLocale } from "@/lib/llm/pro/delivery/lab/types-v3";
import { isBodyPolishLocale } from "@/lib/llm/pro/delivery/lab/types-v3";
import { isFaceDeliveryKey } from "@/lib/llm/pro/delivery/pipeline-v3/gate-face-format";
import {
  FACE01_POLISH_FLOOR,
  FACE02_POLISH_FLOOR,
  POLISH_LOCALE_BLOCKS,
  assemblePolishLocaleSystem,
  polishFaceSelfCheck,
} from "@/lib/llm/pro/delivery/pipeline-v3/polish-locale-blocks";

export type BodyPolishOk = {
  ok: true;
  page: DeliveryPageData;
  tokens_used: number;
  last_raw_text?: string;
  call_trace: LabCallTrace;
};

export type BodyPolishFail = {
  ok: false;
  reason: string;
  tokens_used: number;
  last_raw_text?: string;
  call_trace?: LabCallTrace;
};

function normalizePolishLocale(locale: string): BodyPolishLocale {
  const l = (locale || "zh").toLowerCase().slice(0, 2);
  return isBodyPolishLocale(l) ? l : "zh";
}

function localeLabel(locale: BodyPolishLocale): string {
  switch (locale) {
    case "en":
      return "English (US native; 10th–11th grade; not a calque)";
    case "fr":
      return "Français (locuteur natif; lycéen; pas de calque)";
    case "es":
      return "Español (hablante nativo en EE.UU.; secundaria; no calco)";
    default:
      return "简体中文（大白话完整句；中译中合规加厚）";
  }
}

/**
 * 母语可读 · 反硬译（类别 · 换盘仍成立）。
 * 目标：该语高中生当面能听懂；禁止中式隐喻脚手架 / 剥引号破句 / 错义词。
 */
function nativeVoiceAntiCalque(locale: BodyPolishLocale): string {
  if (locale === "zh") {
    return [
      `## 母语可读（中译中 · 类别）`,
      `- 剥引号后必须**整句间接叙述**改写；禁留下「去年秋天的为什么不现在决定」类破句碎片。`,
      `- 禁论文腔堆砌（「在…两个关键维度上」「共同特征是」开场）；改成直接说卡点。`,
      `- essence 停在结构张力；禁「先撤离再修补」类指引口吻收束。`,
      `- 「能量画像」可留；周围句子须像对人讲，勿写成玄学说明书。`,
      `- **模板腔禁区（#9）**：禁能量结构/能量调频/能量泄漏整页脚手架；禁口头禅/箴言式金句堆；禁「表面轻松、底下刺痛」万能对仗；禁删人名后仍成立的「你当前的状态是…」运势开场。要：围期望·引用收集事实·决策备忘（主辅/做什么/何时停）；每页≤1隐喻。`,
    ].join("\n");
  }
  if (locale === "en") {
    return [
      `## Native voice · anti-calque (categories · still true on another chart)`,
      `- Speak out loud to a 15–16yo. If a sentence sounds like a translated whitepaper, rewrite.`,
      `- **Ban Chinese scaffolding calques** (整类)：energy structure / energy structure perspective；core supply line / supply channel；relationship beam；intense heat of the external environment（「炙热」→ pressure / urgency / heat-of-the-moment squeeze，勿写成天气）。`,
      `- **Allowed root · first-use gloss**：energy picture（能量画像）OK — but **first time** it appears on the page, add a short appositive a teen gets (e.g. your energy picture—the pattern of forces shaping how you feel and choose—). Later hits can say energy picture alone. Do not build paragraphs of energy-* jargon around it.`,
      `- **Wrong word ban**：转化 ≠ translation. Use turn ideas into results / convert ideas into results.`,
      `- **Quote strip rewrite**：never leave fragments like last fall's why not decide now. Retell as full indirect speech.`,
      `- **Ban essay/HR / SAT-stack**：mechanisms that represent…；signals of benefit；self-depletion；inner wear-and-tear；siphoned off；volatile（prefer shaky / unstable）；houses in the sky（use castles in the air or pipe dreams）. Prefer: both job paths feel shaky；you're wiped out when you try to choose；your ideas aren't turning into real moves；slowly drained away / quietly pulled away；wearing yourself out.`,
      `- Titles: plain (Why decisions feel exhausting) not Dual Drain on Decision-Making Energy.`,
      `- **Template voice ban (#9)**：ban stacked energy structure / energy retune / energy leak / energy spinning / recharge your energy as the page spine; ban mantra / affirmation / hold this mantra filler; ban easy surface · sting underneath couplets (and clones); ban fortune openers ("your current state is…") with no locked expectation/collecting fact. Prefer: nail stated expectation early; cite roles/deadlines/partner behavior they gave; decision-memo tone (main+backup, what to do, when to stop)—not an energy user-manual; ≤1 fresh metaphor. Swaps: Your Energy Structure→Why this decision sticks for you; Energy Retune Plan→How to reset your next moves; hold this mantra→one line you can act on tonight.`,
    ].join("\n");
  }
  if (locale === "es") {
    return [
      `## Voz nativa · anti-calco (categorías)`,
      `- Habla como se lo explicarías a un estudiante de 15–16. Si suena a libro traducido, reescribe.`,
      `- **Prohibido calco de andamiaje chino** (categoría)：estructura energética；línea/canal de suministro；viga de la relación；calor intenso del entorno（「炙热」→ presión / urgencia）.`,
      `- **首次同位语硬锁（能量画像 → mapa de fuerzas）**：页内**第一次**出现 mapa de fuerzas / cuadro energético 时，**必须**紧跟短同位语（破折号或逗号均可），让 15–16 岁听懂「这是影响你怎么感觉、怎么选的那股力的样子」；形状例：tu mapa de fuerzas—la forma en que te empujan las fuerzas al sentir y decidir—…. **只写** «con tu mapa de fuerzas,…» **而无同位语 = 废稿**。同页第二次起可只写短词。禁在周围堆 energy-* 玄学说明书。`,
      `- **Palabra falsa**：转化 ≠ traducción. Usa convertir ideas en resultados.`,
      `- **归属锁（类别 · 换盘仍成立）**：草稿里身份/宽限期/签证/倒计时是谁的，西语里必须仍是谁的。中文写「她的/对方的」→ ella / su permiso / su estatus / la cuenta regresiva de ella；**禁止**改成 tu estatus / tu permiso / tu cuenta regresiva。读者「你」只承担草稿里本来属于你的动作与压力。`,
      `- **领证假友**：领证 / 结婚登记 ≠ licencia（在美西语里像驾照）。用 casarse / el acta de matrimonio / los papeles del matrimonio；**禁止**用 licencia 当领证或婚姻文件。救身份可用 arreglar papeles / estatus migratorio（仍须守归属锁）。`,
      `- **Al quitar comillas**：reescribe en estilo indirecto completo；nada de trozos rotos.`,
      `- **Prohibido tono ensayo/SAT**：mecanismos que representan…；señales de beneficio；autodepleción；desgaste interno forzado；sifonado；volátil（mejor inestable / flojo）；casas en el cielo（mejor castillos en el aire）. Prefiere: los dos caminos se sienten flojos；te vacías al decidir；ideas → hechos；se te va la energía poco a poco；te estás agotando.`,
      `- Títulos llanos.`,
    ].join("\n");
  }
  // fr
  return [
    `## Voix native · anti-calque (catégories)`,
    `- Parle comme tu l’expliquerais à un lycéen de 15–16 ans. Si ça sonne papier traduit, réécris.`,
    `- **Interdit calque d’échafaudage chinois** (catégorie)：structure énergétique；ligne/canal d’approvisionnement；poutre relationnelle；chaleur intense de l’environnement（「炙热」→ pression / urgence）.`,
    `- **Ancrage permis · première occurrence glosée**：tableau énergétique / carte des forces — la première fois sur la page, ajoute une apposition courte qu’un ado comprend；ensuite le terme court suffit. Pas de jargon energy-* autour.`,
    `- **Faux sens**：转化 ≠ traduction. Dis transformer les idées en résultats.`,
    `- **Sans guillemets**：discours indirect complet；pas de fragments cassés.`,
    `- **Interdit ton dissertation/SAT**：mécanismes qui représentent…；signaux de bénéfice；auto-épuisement；usure intérieure forcée；siphonné；volatile（préfère instable / fragile）；maisons dans le ciel（préfère châteaux en Espagne）. Préfère: les deux pistes paraissent instables；tu te vides en décidant；idées → gestes；l’énergie part peu à peu；tu t’épuises.`,
    `- Titres simples.`,
  ].join("\n");
}

/** 译出人设：母语者身份 + 该语高中生读者；禁字对字直译。 */
function translatorPersona(locale: BodyPolishLocale): string {
  switch (locale) {
    case "en":
      return [
        `你是**美国人，英语是母语**。读者是**英语为母语的美国高中生**（约 15–16 岁，十年级/十一年级）。`,
        `先吃透中文主张，再用你会跟这位学生**当面讲**的方式写成英文。像真人母语者一样选词造句。`,
        `**禁止**中文字对字直译、禁止把中文隐喻脚手架硬塞进英文、禁止论文/HR 腔交差。`,
        `事实、数字、门槛、条数、页角色不得改。`,
      ].join("\n");
    case "es":
      return [
        `你是**在美国生活的人，西班牙语是母语**。读者是**西班牙语为母语的美国高中生**（约 15–16 岁）。`,
        `先吃透中文主张，再用你会跟这位学生**当面讲**的西语来写。`,
        `**禁止**中文字对字直译、禁止中式隐喻脚手架硬译、禁止论文/HR 腔交差。`,
        `事实、数字、门槛、条数、页角色不得改。`,
      ].join("\n");
    case "fr":
      return [
        `你是**法国人，法语是母语**。读者是**法语为母语的法国高中生**（约 15–16 岁，seconde/première）。`,
        `先吃透中文主张，再用你会跟这位学生**当面讲**的法语来写。`,
        `**禁止**中文字对字直译、禁止中式隐喻脚手架硬译、禁止论文/RH 腔交差。`,
        `事实、数字、门槛、条数、页角色不得改。`,
      ].join("\n");
    default:
      return [
        `你是交付报告「可见正文润色」编辑。`,
        `上游只做准、做真。你负责给人读：按页厚度合同 + 清表面禁区 + 目标语言出稿。不要改主张。`,
        `中译中也要通顺口语；禁剥引号破句、禁论文腔开场。`,
      ].join("\n");
  }
}

function localeTaskBlock(locale: BodyPolishLocale): string {
  if (locale === "zh") {
    return [
      `## 目标语言 · zh（中译中）`,
      `- 清表面禁区并写成完整可读句；**是否加长看本页厚度合同**；不要另发明主张。`,
      `- 输出语言：简体中文。`,
      `- 「能量画像」是允许的扎根用语，不是命理专名。`,
      nativeVoiceAntiCalque("zh"),
      templateVoicePromptBlock("zh"),
    ].join("\n");
  }
  if (locale === "en") {
    return [
      `## 目标语言 · en`,
      `You are an American. English is your first language. Write for a native-English US high school student (about 15–16).`,
      `Do not translate the Chinese word for word. Say it the way you would actually explain it out loud. Same facts, same page role.`,
      `- 允许扎根：energy picture（能量画像）。可见层仍零命理专名。`,
      `- 禁把短语用引号括起来；It's / don't / you're 词中撇号合法。`,
      `- 禁把归因页写成处方页（P2）；禁把东方谋略写成 HR/合同腔（P4）。`,
      `- 数字/门槛/条数/动作指向与草稿一致。完整译出即可；机检不以中文字数衡量英文。`,
      nativeVoiceAntiCalque("en"),
      templateVoicePromptBlock("en"),
    ].join("\n");
  }
  if (locale === "es") {
    return [
      `## 目标语言 · es`,
      `Eres de Estados Unidos y el español es tu lengua materna. Escribes para un estudiante de secundaria en EE.UU. cuya lengua materna es el español (unos 15–16 años).`,
      `No traduzcas el chino palabra por palabra. Dilo como se lo explicarías en voz alta. Mismos hechos, mismo rol de página.`,
      `- 可见层零命理专名；禁用引号把短语括起来（词中撇号合法）。`,
      `- 禁把归因页写成处方页（P2）；禁把东方谋略写成腔调 HR/合同（P4）。`,
      `- 数字/门槛/条数与草稿一致。完整译出即可；机检不以中文字数衡量译文。`,
      `- 事实归属与关键用词见下方「归属锁」「领证假友」「首次同位语硬锁」；撞了 = 废稿。`,
      nativeVoiceAntiCalque("es"),
      templateVoicePromptBlock("es"),
    ].join("\n");
  }
  return [
    `## 目标语言 · fr`,
    `Tu es français(e). Le français est ta langue maternelle. Tu écris pour un lycéen français dont c’est aussi la langue maternelle (vers 15–16 ans).`,
    `Ne traduis pas le chinois mot à mot. Dis-le comme tu l’expliquerais à voix haute. Mêmes faits, même rôle de page.`,
    `- 可见层零命理专名；禁用引号/书名号把短语括起来；**词中撇号合法**（l'/d'/n'/c'/aujourd'hui/coup d'œil…）。`,
    `- 禁把归因页写成处方页（P2）；禁把东方谋略写成腔调 RH/contrat（P4）。`,
    `- 数字/门槛/条数与草稿一致。完整译出即可；机检不以中文字数衡量译文。`,
    nativeVoiceAntiCalque("fr"),
    templateVoicePromptBlock("fr"),
  ].join("\n");
}

function pageRoleLock(key: DeliverySegmentKey): string {
  switch (key) {
    case "decision_brief":
      return "页角色锁：一主一辅取舍直答；禁改写成执行清单或气场仪轨。";
    case "situation_analysis":
  case "personal_decision_patterns":
  case "bottleneck_analysis":
  case "situation_analysis":
      return "页角色锁：归因译手；essence 只解释为何卡，禁怎么办收束。";
    case "execution_guidance":
      return "页角色锁：协议/清单/里程碑主语；禁改成气场仪轨。";
    case "self_regulation":
      return "页角色锁：局/气/时方/结界主语；禁改成 P3 工具或职场教练腔。";
    case "validation_risk":
      return "页角色锁：护栏指回上游；禁另起第三份药方。";
    case "validation_close":
      return "页角色锁：身份对照+金句+本周对照信号+今晚一事+近7日微清单+带走三样；禁四周甘特；禁压成三散文槽；对照信号禁写成新动作或切辅叙事。";
    default:
      return "";
  }
}

function thickenContract(key: DeliverySegmentKey): string {
  switch (key) {
    case "execution_guidance":
      return [
        `- **本页正文步故意写短** → 润色必须加厚：strategy 2–4 个完整句、相对草稿明显加长；means 每条扩成 1–2 个完整句。`,
        `- **means 字数硬门槛（中译中尤易漏）**：每条 means 相对草稿须 visibly 加长（约多出半句到一句「为何此刻/场面效果」）；机检约 ≥1.15× 字数。禁只改个别词（视线↔目光、直冲↔正对）交差。`,
        `- 草稿 means 已是长单句时：优先拆成/扩成 **2 句**（做什么 + 为什么此刻），勿同义换壳保长。`,
        `- 禁止电报式同义改写交差。`,
        `- 不增删 angles/dimensions/means 条数；不改动作指向与事实门槛。`,
      ].join("\n");
    case "self_regulation":
      return [
        `- 正文步已要求 strategy≥2 完整句、means≥1 完整句（做什么+为何此刻）。润色默认=清表面 + 目标语言；**草稿已完整可读则保持信息量，禁止为凑厚度灌水**。`,
        `- 仅当某条仍是电报体/半句时，才补成完整句（strategy 至少两句，means 至少一句）。`,
        `- 禁止把已完整的条目抽成更短的半句。同义换词若仍是半句 = 废稿；已完整则保量不算废稿。`,
        `- 译出（en/fr/es）不跟中文字数对拍：一条完整可读句即可，不必为凑第二句号灌水。`,
        `- 不增删 dimensions/means 条数；不改动作指向与事实门槛。`,
      ].join("\n");
    case "decision_brief":
      return [
        `- 正文步已要求 core_logic 四段成篇。润色默认=合规清表面 + 目标语言；**已完整则保持信息量，禁止为凑厚度灌水**。`,
        `- 仅当某段仍是电报体/半句时，才补成完整可读句。`,
        `- 不改 primary/backup 取舍轴与 when 事实方向；不发明缓冲月数。`,
      ].join("\n");
    case "situation_analysis":
  case "personal_decision_patterns":
  case "bottleneck_analysis":
  case "situation_analysis":
      return [
        `- 正文步已要求 essence 写成完整机制段。润色默认=合规清表面 + 目标语言；**已完整可读则保持信息量，禁止为凑厚度灌水或近义拉长**。`,
        `- 「能量画像」是允许的扎根用语，不是命理专名；不要改成「能量状态」一类近义交差。`,
        `- 仅当某条 surface/essence 仍是半句或目录壳时，才补成完整句（essence 仍只解释为何卡、禁怎么办）。`,
        `- 不增删 why_cards 条数。`,
      ].join("\n");
    case "validation_risk":
      return [
        `- 本页产品要短而具体。润色默认=合规 + 目标语言；草稿已是完整句则保量，禁灌成执行长文。`,
        `- 仅电报体才补成完整句；不增删条数；须仍指回上游动作。`,
      ].join("\n");
    case "validation_close":
      return [
        `- 身份对照 / 金句用法 / watch_signals×3–5 / 今晚闭环 / day7 四条 / 带走三样保持完整可读短句；草稿已完整则保量。`,
        `- 仅半句空喊才补句；禁新开四周计划。`,
        `- **字段名钉死**：identity_before/after/shift、quote/quote_use、watch_signals、immediate_action、tonight_done_looks_like/tonight_why、day7_micro_actions×4、takeaways×3。`,
        `- **禁止**把草稿压成 tonight / next_7_days / close 三散文槽或 dimensions[]；禁把对照信号改成动作清单。`,
        `- **锚槽锁定（硬）**：identity_shift_anchors / tonight_anchors / day7[].chart_anchors 原样照抄闭集真词，禁止改成白话能量描述（代码会盖回，但模型勿自改）。`,
      ].join("\n");
    default:
      return `- 可见字段出完整句；草稿已厚则保量，不改结构与事实。`;
  }
}

function polishSelfCheck(
  key: DeliverySegmentKey,
  locale: BodyPolishLocale = "zh",
): string {
  const voice =
    locale === "es"
      ? `母语自检：读出声像当面讲？禁 estructura energética / línea de suministro / viga de la relación / calor intenso；**首次** mapa de fuerzas / cuadro energético 必须带短同位语（无则废稿），第二次起可短词；转化≠traducción；剥引号须整句间接改写；归属锁（身份/宽限期是谁的就写谁的，禁把对方改成 tu）；领证≠licencia（用 casarse / acta de matrimonio / papeles del matrimonio）。`
      : `母语自检：读出声像当面讲？禁 energy structure / supply line / relationship beam / intense heat；energy picture 首次须短同位语；转化≠translation；剥引号须整句间接改写；禁 siphoned off / volatile / houses in the sky / inner wear-and-tear（改 slowly drained away / shaky / castles in the air / wearing yourself out）。；#9禁 energy structure/retune/leak/mantra/surface-sting/fortune opener「your current state is」墙纸（改本案期望+收集事实决策备忘）。`;
  if (key === "execution_guidance") {
    return `自检：strategy/means **每条**相对草稿明显加长（means 尤忌只换词）；可见层零专名；无引号台词；无编造时长；页角色未拧；同义换词未加厚 = 废稿。${voice}`;
  }
  if (key === "self_regulation") {
    return `自检：草稿 strategy/means 已是完整句则保持信息量并出目标语言，禁灌水、禁抽成半句；仅电报体才补到完整句；可见层零专名；无引号台词；无编造时长；页角色未拧。${voice}`;
  }
  if (key === "validation_close") {
    return `自检：字段与草稿 skeleton 同名同齐（身份三槽+金句+watch_signals×3–5+今晚闭环+day7×4+takeaways×3）；禁 tonight/next_7_days/close；对照信号只观察；锚槽原样照抄闭集；合规清表面并出目标语言；草稿已完整则保量。${voice}`;
  }
  return `自检：合规清表面并出目标语言；草稿已完整则保持信息量、禁灌水；仅半句/电报体才补全；可见层零专名；无引号台词；无编造时长；页角色未拧。${voice}`;
}

/** 按句号计句：中文。！？ + 西文句末 . ? !（不含缩写点后无空白的 Mr. 类）。 */
export function countReadableSentences(text: string): number {
  const t = String(text ?? "").trim();
  if (!t) return 0;
  return t
    .split(/[。！？!?]+|\.(?:\s+|$)|…+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4).length;
}

function compactLen(text: string): number {
  return String(text ?? "").replace(/\s+/g, "").length;
}

function looksLatinScript(text: string): boolean {
  const latin = (String(text ?? "").match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  const cjk = (String(text ?? "").match(/[\u3400-\u9fff]/g) ?? []).length;
  return latin >= 24 && latin > cjk * 2;
}

/** 中文草稿 → 西文译出：只验译文自身完整句，不对拍汉字 compactLen。 */
function isCjkToLatinTranslation(draft: string, polished: string): boolean {
  return looksLatinScript(polished) && !looksLatinScript(draft);
}

type AngleLike = {
  name?: string;
  strategy?: string;
  means?: string[];
  chart_anchors?: string[];
};

function listToolkitAngles(page: DeliveryPageData | null | undefined): AngleLike[] {
  const p = page as {
    primary_toolkit?: { angles?: AngleLike[] };
    backup_toolkit?: { angles?: AngleLike[] };
  } | null;
  return [
    ...(p?.primary_toolkit?.angles ?? []),
    ...(p?.backup_toolkit?.angles ?? []),
  ];
}

function listDimAngles(page: DeliveryPageData | null | undefined): AngleLike[] {
  const p = page as { dimensions?: AngleLike[] } | null;
  return Array.isArray(p?.dimensions) ? p!.dimensions! : [];
}

function thickEnough(
  draft: string,
  polished: string,
  opts: { minSents: number; ratio: number; add: number; floor: number },
): boolean {
  const sents = countReadableSentences(polished);
  if (sents < opts.minSents) return false;
  const pLen = compactLen(polished);
  if (isCjkToLatinTranslation(draft, polished)) {
    return pLen >= opts.floor;
  }
  const dLen = compactLen(draft);
  const minLen = Math.max(Math.ceil(dLen * opts.ratio), dLen + opts.add, opts.floor);
  return pLen >= minLen;
}

/** 正文已写成完整可读段：润色只拦抽瘦，不逼相对加长。 */
function draftAlreadyReadable(
  draft: string,
  minSents: number,
  floor: number,
): boolean {
  return countReadableSentences(draft) >= minSents && compactLen(draft) >= floor;
}

function keepIfReadyOrGrow(
  draft: string,
  polished: string,
  opts: {
    minSents: number;
    ratio: number;
    add: number;
    floor: number;
    maxShrink?: number;
  },
): boolean {
  if (isCjkToLatinTranslation(draft, polished)) {
    return (
      countReadableSentences(polished) >= opts.minSents &&
      compactLen(polished) >= opts.floor
    );
  }
  if (draftAlreadyReadable(draft, opts.minSents, opts.floor)) {
    const dLen = compactLen(draft);
    const pLen = compactLen(polished);
    const sents = countReadableSentences(polished);
    const floorKeep = Math.max(
      Math.min(opts.floor, dLen),
      Math.floor(dLen * (opts.maxShrink ?? 0.85)),
    );
    return sents >= opts.minSents && pLen >= floorKeep;
  }
  return thickEnough(draft, polished, opts);
}

function p5Narratives(page: DeliveryPageData | null | undefined): string[] {
  const p = page as {
    red_lights?: Array<{ narrative?: string }>;
    traps?: Array<{ narrative?: string }>;
    switch_to_backup?: { narrative?: string };
    protection?: Array<{ narrative?: string }>;
  } | null;
  return [
    ...(p?.red_lights ?? []).map((x) => String(x?.narrative ?? "")),
    ...(p?.traps ?? []).map((x) => String(x?.narrative ?? "")),
    String(p?.switch_to_backup?.narrative ?? ""),
    ...(p?.protection ?? []).map((x) => String(x?.narrative ?? "")),
  ];
}

function collectAngleThinNotes(
  draftAngles: AngleLike[],
  polishedAngles: AngleLike[],
  slotOk: (kind: "strategy" | "means", draft: string, polished: string) => boolean,
): string[] {
  const notes: string[] = [];
  for (let i = 0; i < polishedAngles.length; i++) {
    const d = draftAngles[i];
    const p = polishedAngles[i];
    if (!p) continue;
    if (!slotOk("strategy", String(d?.strategy ?? ""), String(p.strategy ?? ""))) {
      notes.push(`strategy[${i}]`);
    }
    const dMeans = d?.means ?? [];
    const pMeans = p.means ?? [];
    for (let j = 0; j < pMeans.length; j++) {
      if (!slotOk("means", String(dMeans[j] ?? ""), String(pMeans[j] ?? ""))) {
        notes.push(`means[${i}.${j}]`);
      }
    }
  }
  return notes;
}

/**
 * P4 body already ships complete sentences. Same-script polish keeps that mass
 * (surface cleanup may trim; collapse under ~60% or under the sentence floor fails).
 * A telegram slot must still grow. Target-language rewrite of an already-complete
 * slot needs one full sentence at the absolute floor — not a second period, and
 * not a character-count race against the Chinese draft.
 */
function selfRegulationSlotKept(
  draft: string,
  polished: string,
  opts: { minSents: number; ratio: number; add: number; floor: number },
): boolean {
  if (isCjkToLatinTranslation(draft, polished)) {
    const sents = countReadableSentences(polished);
    const pLen = compactLen(polished);
    if (sents < 1 || pLen < opts.floor) return false;
    if (draftAlreadyReadable(draft, opts.minSents, opts.floor)) return true;
    return sents >= opts.minSents;
  }
  return keepIfReadyOrGrow(draft, polished, {
    ...opts,
    maxShrink: 0.6,
  });
}

function normalizeForSimilarity(s: string): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[\s\u3000，。、「」『』：:；;！!？?…·\-—_/\\|"'`~（）()【】\[\]{}<>]/g, "");
}

function bigramJaccard(a: string, b: string): number {
  const grams = (t: string) => {
    const n = normalizeForSimilarity(t);
    const set = new Set<string>();
    if (n.length < 2) {
      if (n) set.add(n);
      return set;
    }
    for (let i = 0; i < n.length - 1; i++) set.add(n.slice(i, i + 1 + 1));
    return set;
  };
  const A = grams(a);
  const B = grams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  return inter / (A.size + B.size - inter);
}

function latinWordCount(text: string): number {
  return String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter((w) => /[A-Za-zÀ-ÿ]/.test(w)).length;
}

/** Pack / pointer unit ids (must contain a digit). */
export function extractPolishUnitIds(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of String(text ?? "").matchAll(/\b([A-Za-z][A-Za-z0-9_]{0,31}\d[A-Za-z0-9_]{0,16})\b/g)) {
    const id = m[1]!;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function face01VisibleParts(page: DeliveryPageData): {
  main: string;
  conditions: string;
  not_choosing: string;
  pointer: string;
  blob: string;
} {
  const p = page as Record<string, unknown>;
  // Face01 v2
  if (p.core_judgment && typeof p.core_judgment === "object") {
    const core = p.core_judgment as { text?: string };
    const why = Array.isArray(p.why_this_path)
      ? (p.why_this_path as Array<{ text?: string }>).map((w) => w.text ?? "").join("\n")
      : "";
    const conds = Array.isArray(p.recommendation_conditions)
      ? (p.recommendation_conditions as Array<{ condition?: string }>)
          .map((c) => c.condition ?? "")
          .join("\n")
      : "";
    const notRec = Array.isArray(p.not_recommended)
      ? (p.not_recommended as Array<{ option?: string }>)
          .map((n) => n.option ?? "")
          .join("\n")
      : "";
    const pointer = Array.isArray(
      (p.applicability_boundary as { page02_evidence_ids?: string[] } | undefined)
        ?.page02_evidence_ids,
    )
      ? (
          p.applicability_boundary as { page02_evidence_ids: string[] }
        ).page02_evidence_ids.join(" ")
      : "";
    const main = String(core.text ?? "");
    return {
      main,
      conditions: conds,
      not_choosing: notRec,
      pointer,
      blob: [main, why, conds, notRec].join("\n"),
    };
  }
  const main = String(p.main_recommendation ?? "");
  const conditions = String(p.conditions ?? "");
  const not_choosing = String(p.not_choosing ?? "");
  const pointer = String(p.evidence_pointer ?? "");
  return {
    main,
    conditions,
    not_choosing,
    pointer,
    blob: [main, conditions, not_choosing].join("\n"),
  };
}

/**
 * Face 01：简报骨架 → 报告体。绝对下限 + 相对增幅/换皮 + 指针 unit id。
 */
export function gateFace01PolishThickness(input: {
  draft: DeliveryPageData;
  polished: DeliveryPageData;
  locale?: string | null;
}): ContentGateVerdict {
  const locale = normalizePolishLocale(input.locale ?? "zh");
  const d = face01VisibleParts(input.draft);
  const p = face01VisibleParts(input.polished);
  const notes: string[] = [`gate:face01_polish`, `locale:${locale}`];

  const requiredIds = extractPolishUnitIds(d.pointer);
  if (requiredIds.length) {
    const missing = requiredIds.filter((id) => !p.pointer.includes(id));
    if (missing.length) {
      return {
        passed: false,
        failed_rule: "gate_polish_thin_synonym",
        detail: `01 润色丢掉依据 unit id：${missing.join("、")}（须全保留，含 science）。`,
        notes: [...notes, `pointer_miss:${missing.join(",")}`],
      };
    }
  }

  const latin = looksLatinScript(p.blob);
  if (locale === "zh" && !latin) {
    const total = compactLen(p.blob);
    if (total < FACE01_POLISH_FLOOR.zh_chars) {
      return {
        passed: false,
        failed_rule: "gate_polish_thin_synonym",
        detail: `01 润色未达报告下限（可见约 ${total} 字 < ${FACE01_POLISH_FLOOR.zh_chars}）。须把简报骨架加厚成报告体，禁近义换皮。`,
        notes: [...notes, `floor_zh:${total}`],
      };
    }
    if (compactLen(p.main) < FACE01_POLISH_FLOOR.main_zh) notes.push("slot_thin:main");
    if (compactLen(p.conditions) < FACE01_POLISH_FLOOR.conditions_zh) {
      notes.push("slot_thin:conditions");
    }
    if (compactLen(p.not_choosing) < FACE01_POLISH_FLOOR.not_choosing_zh) {
      notes.push("slot_thin:not_choosing");
    }
    if (notes.some((n) => n.startsWith("slot_thin:"))) {
      return {
        passed: false,
        failed_rule: "gate_polish_thin_synonym",
        detail:
          "01 润色槽位过薄（main/conditions/not_choosing 未成报告段）。按槽位加厚，禁口号一句交差。",
        notes: notes.slice(0, 8),
      };
    }
  } else {
    const words = latinWordCount(p.blob);
    const floorWords =
      locale === "fr"
        ? FACE01_POLISH_FLOOR.fr_words
        : locale === "es"
          ? FACE01_POLISH_FLOOR.es_words
          : FACE01_POLISH_FLOOR.en_words;
    if (words < floorWords) {
      return {
        passed: false,
        failed_rule: "gate_polish_thin_synonym",
        detail: `01 润色未达报告下限（约 ${words} words < ${floorWords}）。Expand the brief into a real report body—no synonym swap.`,
        notes: [...notes, `floor_words:${words}`],
      };
    }
  }

  // Same-script synonym: high overlap + weak growth vs skeleton.
  if (!isCjkToLatinTranslation(d.blob, p.blob)) {
    const dLen = Math.max(1, compactLen(d.blob));
    const pLen = compactLen(p.blob);
    const growth = pLen / dLen;
    const sim = bigramJaccard(d.main, p.main);
    if (
      growth < FACE01_POLISH_FLOOR.min_growth_ratio &&
      sim >= FACE01_POLISH_FLOOR.synonym_jaccard
    ) {
      return {
        passed: false,
        failed_rule: "gate_polish_thin_synonym",
        detail: `01 润色近义换皮（主推相似≈${sim.toFixed(2)} · 增幅×${growth.toFixed(2)}）。须展开成报告体，禁同义改写交差。`,
        notes: [...notes, `synonym_growth:${growth.toFixed(2)}`, `jaccard:${sim.toFixed(2)}`],
      };
    }
  }

  notes.push("face01_polish_thickness_pass");
  return { passed: true, notes };
}

function face02AbcBlob(page: DeliveryPageData): string {
  const p = page as Record<string, unknown>;
  if (p.schema_version === "face02-v2" || p.why_judgment_fits) {
    const why = p.why_judgment_fits as { text?: string } | undefined;
    const factors = Array.isArray(p.relevant_personal_factors)
      ? p.relevant_personal_factors
      : [];
    const interplay = Array.isArray(p.personal_reality_interplay)
      ? p.personal_reality_interplay
      : [];
    return [
      String(p.page_summary ?? ""),
      ...factors.map((row) => {
        if (!row || typeof row !== "object") return "";
        const r = row as { title?: string; text?: string };
        return `${r.title ?? ""} ${r.text ?? ""}`;
      }),
      ...interplay.map((row) => {
        if (!row || typeof row !== "object") return "";
        const r = row as { text?: string; conditionality?: string };
        return `${r.text ?? ""} ${r.conditionality ?? ""}`;
      }),
      String(why?.text ?? ""),
    ].join("\n");
  }
  return [
    String(p.destiny_reason ?? ""),
    String(p.science_mechanism ?? ""),
    String(p.convergence ?? ""),
  ].join("\n");
}

/**
 * Face 02：latin（es/en/fr）A+B+C 合计 ≥280 words；薄稿真 FAIL（与人眼同尺）。
 * zh 同脚本暂不改尺（避免动已验 zh）；若误出拉丁文仍按 latin 地板。
 */
export function gateFace02PolishThickness(input: {
  draft: DeliveryPageData;
  polished: DeliveryPageData;
  locale?: string | null;
}): ContentGateVerdict {
  const locale = normalizePolishLocale(input.locale ?? "zh");
  const polishedBlob = face02AbcBlob(input.polished);
  const notes: string[] = [`gate:face02_polish`, `locale:${locale}`];

  const latinOut = looksLatinScript(polishedBlob);
  const latinLocale = locale === "en" || locale === "es" || locale === "fr";

  if (latinLocale || latinOut) {
    const words = latinWordCount(polishedBlob);
    const floor = FACE02_POLISH_FLOOR.latin_words;
    if (words < floor) {
      return {
        passed: false,
        failed_rule: "gate_polish_thin_synonym",
        detail: `02 润色未达报告下限（A+B+C 约 ${words} words < ${floor}）。es/en/fr 同尺：三段散文须加厚到 ≥${floor} words，禁近义换皮交差。`,
        notes: [...notes, `floor_abc_words:${words}`, `need:${floor}`],
      };
    }
    notes.push("face02_polish_thickness_pass");
    return { passed: true, notes };
  }

  // zh：保量语义不在此抬地板（本拍只锁 latin）；仍拦空段。
  if (!polishedBlob.trim()) {
    return {
      passed: false,
      failed_rule: "gate_polish_thin_synonym",
      detail: "02 润色 A/B/C 为空。",
      notes: [...notes, "empty_abc"],
    };
  }
  notes.push("face02_polish_zh_skip_latin_floor");
  return { passed: true, notes };
}

/**
 * 润色厚度闸：按页量尺，不统一灌水。
 * Face 01：简报→报告（绝对下限 + 打换皮 + 指针 id）。
 * Face 02：latin A+B+C ≥280 words。
 * P3 正文故意写短 → 相对加长。
 * P4 正文已是完整句 → 保量（拦抽瘦/半句）；仅电报体才补句。
 * 其它 legacy：草稿已完整可读 → 保量（拦抽瘦/半句未补）。
 */
export function gateBodyPolishThickness(input: {
  key: DeliverySegmentKey;
  draft: DeliveryPageData;
  polished: DeliveryPageData;
  /** Face polish target locale (zh|en|es|fr). */
  locale?: string | null;
}): ContentGateVerdict | null {
  if (input.key === "01") {
    const v = gateFace01PolishThickness({
      draft: input.draft,
      polished: input.polished,
      locale: input.locale,
    });
    return v.passed ? null : v;
  }
  if (input.key === "02") {
    const v = gateFace02PolishThickness({
      draft: input.draft,
      polished: input.polished,
      locale: input.locale,
    });
    return v.passed ? null : v;
  }

  const notes: string[] = [];
  const fail = (more: string[]) =>
    more.length
      ? ({
          passed: false as const,
          failed_rule: "gate_polish_thin_synonym",
          detail:
            input.key === "execution_guidance"
              ? "润色过薄：仍是同义换词/单句骨架。须明显加长为完整可读句；禁只改个别词交差——回改后重跑（不覆盖已过闸正文）。"
              : input.key === "self_regulation"
                ? "润色抽瘦或仍是半句骨架。草稿已是完整句则保持信息量；仅电报体才补成完整句——回改后重跑（不覆盖已过闸正文）。"
                : isFaceDeliveryKey(input.key)
                  ? "润色过薄或近义换皮。简报骨架须加厚成报告正文——回改后重跑（不覆盖已过闸正文）。"
                  : "润色抽瘦或仍是半句骨架。草稿已完整可读则保持信息量；仅电报体才补句——回改后重跑（不覆盖已过闸正文）。",
          notes: more.slice(0, 8),
        } satisfies ContentGateVerdict)
      : null;

  if (input.key === "execution_guidance") {
    return fail(
      collectAngleThinNotes(
        listToolkitAngles(input.draft),
        listToolkitAngles(input.polished),
        (kind, draft, polished) =>
          thickEnough(
            draft,
            polished,
            kind === "strategy"
              ? { minSents: 2, ratio: 1.25, add: 24, floor: 40 }
              : { minSents: 1, ratio: 1.15, add: 8, floor: 20 },
          ),
      ),
    );
  }

  if (input.key === "self_regulation") {
    return fail(
      collectAngleThinNotes(
        listDimAngles(input.draft),
        listDimAngles(input.polished),
        (kind, draft, polished) =>
          selfRegulationSlotKept(
            draft,
            polished,
            kind === "strategy"
              ? { minSents: 2, ratio: 1.2, add: 12, floor: 40 }
              : { minSents: 1, ratio: 1.12, add: 6, floor: 20 },
          ),
      ),
    );
  }

  if (input.key === "decision_brief") {
    const d = input.draft as {
      primary?: { core_logic?: string };
      backup?: { core_logic?: string };
    };
    const p = input.polished as {
      primary?: { core_logic?: string };
      backup?: { core_logic?: string };
    };
    for (const slot of ["primary", "backup"] as const) {
      if (
        !keepIfReadyOrGrow(
          String(d[slot]?.core_logic ?? ""),
          String(p[slot]?.core_logic ?? ""),
          { minSents: 3, ratio: 1.15, add: 40, floor: 200 },
        )
      ) {
        notes.push(`core_logic.${slot}`);
      }
    }
    return fail(notes);
  }

  if (input.key === "situation_analysis") {
    const dCards =
      (input.draft as { why_cards?: Array<{ essence?: string; surface?: string }> })
        .why_cards ?? [];
    const pCards =
      (
        input.polished as {
          why_cards?: Array<{ essence?: string; surface?: string }>;
        }
      ).why_cards ?? [];
    for (let i = 0; i < pCards.length; i++) {
      if (
        !keepIfReadyOrGrow(
          String(dCards[i]?.essence ?? ""),
          String(pCards[i]?.essence ?? ""),
          { minSents: 2, ratio: 1.15, add: 20, floor: 80 },
        )
      ) {
        notes.push(`essence[${i}]`);
      }
    }
    return fail(notes);
  }

  if (input.key === "validation_risk") {
    const dN = p5Narratives(input.draft);
    const pN = p5Narratives(input.polished);
    for (let i = 0; i < pN.length; i++) {
      if (
        !keepIfReadyOrGrow(dN[i] ?? "", pN[i] ?? "", {
          minSents: 1,
          ratio: 1.12,
          add: 8,
          floor: 24,
        })
      ) {
        notes.push(`narrative[${i}]`);
      }
    }
    return fail(notes);
  }

  if (input.key === "validation_close") {
    const d = input.draft as {
      identity_before?: string;
      identity_after?: string;
      identity_shift?: string;
      quote?: string;
      quote_use?: string;
      watch_signals?: string[];
      immediate_action?: string;
      tonight_done_looks_like?: string;
      tonight_why?: string;
      day7_micro_actions?: Array<{
        action?: string;
        why?: string;
        done_when?: string;
      }>;
      takeaways?: string[];
    };
    const p = input.polished as typeof d;
    const slots = [
      "identity_before",
      "identity_after",
      "identity_shift",
      "quote",
      "quote_use",
      "immediate_action",
      "tonight_done_looks_like",
      "tonight_why",
    ] as const;
    for (const slot of slots) {
      if (
        !keepIfReadyOrGrow(String(d[slot] ?? ""), String(p[slot] ?? ""), {
          minSents: 1,
          ratio: 1.12,
          add: 8,
          floor: 16,
        })
      ) {
        notes.push(slot);
      }
    }
    const dDay7 = Array.isArray(d.day7_micro_actions) ? d.day7_micro_actions : [];
    const pDay7 = Array.isArray(p.day7_micro_actions) ? p.day7_micro_actions : [];
    if (pDay7.length < 4) notes.push("day7_micro_actions_lt_4");
    for (let i = 0; i < Math.min(4, dDay7.length, pDay7.length); i++) {
      for (const field of ["action", "why", "done_when"] as const) {
        if (
          !keepIfReadyOrGrow(
            String(dDay7[i]?.[field] ?? ""),
            String(pDay7[i]?.[field] ?? ""),
            { minSents: 1, ratio: 1.1, add: 4, floor: 8 },
          )
        ) {
          notes.push(`day7[${i}].${field}`);
        }
      }
    }
    const dWatch = Array.isArray(d.watch_signals) ? d.watch_signals : [];
    const pWatch = Array.isArray(p.watch_signals) ? p.watch_signals : [];
    if (pWatch.length < 3) notes.push("watch_signals_lt_3");
    for (let i = 0; i < Math.min(5, dWatch.length, pWatch.length); i++) {
      if (
        !keepIfReadyOrGrow(String(dWatch[i] ?? ""), String(pWatch[i] ?? ""), {
          minSents: 1,
          ratio: 1.1,
          add: 4,
          floor: 12,
        })
      ) {
        notes.push(`watch_signals[${i}]`);
      }
    }
    const dTake = Array.isArray(d.takeaways) ? d.takeaways : [];
    const pTake = Array.isArray(p.takeaways) ? p.takeaways : [];
    if (pTake.length < 3) notes.push("takeaways_lt_3");
    for (let i = 0; i < Math.min(3, dTake.length, pTake.length); i++) {
      if (
        !keepIfReadyOrGrow(String(dTake[i] ?? ""), String(pTake[i] ?? ""), {
          minSents: 1,
          ratio: 1.1,
          add: 4,
          floor: 8,
        })
      ) {
        notes.push(`takeaways[${i}]`);
      }
    }
    return fail(notes);
  }

  return fail(notes);
}

function buildPolishPrompts(input: {
  key: DeliverySegmentKey;
  locale: BodyPolishLocale;
  draft: DeliveryPageData;
  prior_gate_fail?: { failed_rule?: string; detail?: string } | null;
  /** Optional pack claim lines for brief→report expand (not full pack dump). */
  pack_claims_brief?: string | null;
}): { system: string; user: string } {
  const gateBlock = buildBodyGateAvoidanceBlockForPolish(input.key);
  const faceMode = isFaceDeliveryKey(input.key);
  const priorThinFace =
    faceMode &&
    input.prior_gate_fail?.failed_rule === "gate_polish_thin_synonym";
  const prior =
    input.prior_gate_fail?.failed_rule || input.prior_gate_fail?.detail
      ? [
          ``,
          `## 上轮润色撞闸（本步重跑 · 对症避开 · 仍写类别勿追本案二字）`,
          input.prior_gate_fail.failed_rule
            ? `- rule: ${input.prior_gate_fail.failed_rule}`
            : "",
          priorThinFace
            ? `- detail: 上轮未达报告体或近义换皮。须把简报骨架加厚成读者报告；禁同义改写交差；指针 unit id 全保留。`
            : input.key !== "execution_guidance" &&
                input.key !== "self_regulation" &&
                !faceMode &&
                input.prior_gate_fail.failed_rule === "gate_polish_thin_synonym"
              ? `- detail: 上轮厚度尺已按页更正。本页草稿已完整则保量，禁止为旧「须加长」指令灌水；按现行厚度合同清表面并出目标语言。`
              : input.prior_gate_fail.detail
                ? `- detail: ${String(input.prior_gate_fail.detail).slice(0, 280)}`
                : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

  const system = faceMode
    ? assemblePolishLocaleSystem({
        locale: input.locale,
        key: input.key,
        page_role: pageRoleLock(input.key) || undefined,
        gate_avoidance: gateBlock || undefined,
        prior_gate: prior || undefined,
      })
    : [
        `你是交付报告「可见正文润色」编辑（Pipeline v3 · body_polish）。`,
        `只输出 JSON，不要 markdown。`,
        ``,
        POLISH_LOCALE_BLOCKS[input.locale].block,
        ``,
        `## 人设补充`,
        translatorPersona(input.locale),
        ``,
        `## 换壳同禁`,
        `禁区按类别；近义/半否定/换道具仍算犯。`,
        ``,
        pageRoleLock(input.key),
        ``,
        `## 厚度合同（legacy 页 · 非六页统一灌水）`,
        `- 与输入同页 key、同字段结构的完整 JSON。`,
        thickenContract(input.key),
        `- 读起来像给真人的说明；目标语言：${localeLabel(input.locale)}。`,
        `- 机检：P3 拦过薄同义换词；P4 与其它页拦抽瘦或半句未补 → \`gate_polish_thin_synonym\`。`,
        ``,
        localeTaskBlock(input.locale),
        ``,
        gateBlock,
        ``,
        `## 其它硬锁`,
        `- 禁止为写厚而发明截止点/人数配额/未收集比例/$/%/年龄（#11）；时长与具体量只保留收集已给量。`,
        `- 禁止把 chart_anchors 真词写进可见字段；chart_anchors 原样保留。`,
        `- 禁止恐吓预测；禁止自我发挥新策略；没有的事实不要补。`,
        `- 禁可照念对话引号；举例禁用模糊词时不要加引号。`,
      ].join("\n");

  const packBrief = input.pack_claims_brief?.trim()
    ? [
        ``,
        `## 本页批断主张摘要（加厚展开用 · 禁再发明批断 · 非全包 dump）`,
        input.pack_claims_brief.trim(),
      ].join("\n")
    : "";

  const user = [
    `## 本页 key=${input.key} target_locale=${input.locale}`,
    prior && !faceMode ? prior : "",
    packBrief,
    ``,
    faceMode
      ? `## 待润色草稿（简报骨架 → 报告正文；结构与事实锁定；出 target_locale）`
      : `## 待润色草稿（中文真准骨架；按本页厚度合同合规出目标语言；结构与事实锁定）`,
    JSON.stringify(input.draft, null, 2),
    ``,
    `## 输出`,
    `原样形状的完整 JSON（page 字段钉死为 "${input.key}"；可见字段语言=${input.locale}）。`,
    faceMode
      ? polishFaceSelfCheck(input.locale)
      : polishSelfCheck(input.key, input.locale),
  ]
    .filter((s) => s != null && String(s).length)
    .join("\n");

  return { system, user };
}

function stampAnchorsArray(
  out?: string[],
  src?: string[],
): string[] | undefined {
  if (Array.isArray(src)) return [...src];
  return out;
}

/** 按 path 盖回 chart_anchors，防止润色枪改真词槽。 */
export function stampChartAnchorsFromDraft(
  key: DeliverySegmentKey,
  polished: DeliveryPageData,
  draft: DeliveryPageData,
): DeliveryPageData {
  // #11 light scrub: X%/Y% → 按书面约定比例 (skips chart_anchors)
  const __scrubInventedPct = (p: DeliveryPageData): DeliveryPageData =>
    scrubInventedPercentPlaceholdersInTree(p).value;

  if (key === "execution_guidance") {
    const d = draft as {
      primary_toolkit?: { angles?: AngleLike[] };
      backup_toolkit?: { angles?: AngleLike[] };
    };
    const p = polished as {
      page: "execution_guidance";
      primary_toolkit?: { title?: string; angles?: AngleLike[] };
      backup_toolkit?: { title?: string; angles?: AngleLike[] };
    };
    const stampKit = (
      out?: { title?: string; angles?: AngleLike[] },
      src?: { angles?: AngleLike[] },
    ) => {
      if (!out?.angles?.length) return out;
      return {
        ...out,
        angles: out.angles.map((a, i) => ({
          ...a,
          chart_anchors: stampAnchorsArray(
            a.chart_anchors,
            src?.angles?.[i]?.chart_anchors,
          ),
        })),
      };
    };
    return __scrubInventedPct({
      ...p,
      primary_toolkit: stampKit(p.primary_toolkit, d.primary_toolkit) as typeof p.primary_toolkit,
      backup_toolkit: stampKit(p.backup_toolkit, d.backup_toolkit) as typeof p.backup_toolkit,
    } as DeliveryPageData);
  }

  if (key === "self_regulation") {
    const d = draft as { dimensions?: AngleLike[] };
    const p = polished as { dimensions?: AngleLike[] };
    if (!Array.isArray(p.dimensions)) return __scrubInventedPct(polished);
    return __scrubInventedPct({
      ...p,
      dimensions: p.dimensions.map((a, i) => ({
        ...a,
        chart_anchors: stampAnchorsArray(
          a.chart_anchors,
          d.dimensions?.[i]?.chart_anchors,
        ),
      })),
    } as DeliveryPageData);
  }

  if (key === "situation_analysis") {
    const d = draft as {
      why_cards?: Array<{ chart_anchors?: string[] }>;
    };
    const p = polished as {
      why_cards?: Array<{ chart_anchors?: string[]; [k: string]: unknown }>;
    };
    if (!Array.isArray(p.why_cards)) return __scrubInventedPct(polished);
    return __scrubInventedPct({
      ...p,
      why_cards: p.why_cards.map((c, i) => ({
        ...c,
        chart_anchors: stampAnchorsArray(
          c.chart_anchors,
          d.why_cards?.[i]?.chart_anchors,
        ),
      })),
    } as DeliveryPageData);
  }

  if (key === "validation_close") {
    const d = draft as {
      identity_shift_anchors?: string[];
      tonight_anchors?: string[];
      day7_micro_actions?: Array<{ chart_anchors?: string[] }>;
    };
    const p = polished as {
      identity_shift_anchors?: string[];
      tonight_anchors?: string[];
      day7_micro_actions?: Array<{
        chart_anchors?: string[];
        [k: string]: unknown;
      }>;
    };
    const day7 = Array.isArray(p.day7_micro_actions)
      ? p.day7_micro_actions.map((row, i) => ({
          ...row,
          chart_anchors: stampAnchorsArray(
            row.chart_anchors,
            d.day7_micro_actions?.[i]?.chart_anchors,
          ),
        }))
      : p.day7_micro_actions;
    return __scrubInventedPct({
      ...p,
      identity_shift_anchors: stampAnchorsArray(
        p.identity_shift_anchors,
        d.identity_shift_anchors,
      ),
      tonight_anchors: stampAnchorsArray(p.tonight_anchors, d.tonight_anchors),
      day7_micro_actions: day7,
    } as DeliveryPageData);
  }

  if (key === "decision_brief") {
    const d = draft as {
      primary?: { chart_anchors?: string[] };
      backup?: { chart_anchors?: string[] };
    };
    const p = polished as {
      primary?: { chart_anchors?: string[]; [k: string]: unknown };
      backup?: { chart_anchors?: string[]; [k: string]: unknown };
    };
    return __scrubInventedPct({
      ...p,
      primary: p.primary
        ? {
            ...p.primary,
            chart_anchors: stampAnchorsArray(
              p.primary.chart_anchors,
              d.primary?.chart_anchors,
            ),
          }
        : p.primary,
      backup: p.backup
        ? {
            ...p.backup,
            chart_anchors: stampAnchorsArray(
              p.backup.chart_anchors,
              d.backup?.chart_anchors,
            ),
          }
        : p.backup,
    } as DeliveryPageData);
  }

  return __scrubInventedPct(polished);
}

export async function runBodyPolishGenerate(input: {
  key: DeliverySegmentKey;
  locale: string;
  draft: DeliveryPageData;
  session_id?: string;
  timeout_ms?: number;
  signal?: AbortSignal;
  prior_gate_fail?: { failed_rule?: string; detail?: string } | null;
  /** ≥2 after Lab transport stall → provider escape. */
  dispatch_attempt?: number;
  /** Optional pack claim summary for face brief→report expand. */
  pack_claims_brief?: string | null;
}): Promise<BodyPolishOk | BodyPolishFail> {
  const locale = normalizePolishLocale(input.locale);
  const { system, user } = buildPolishPrompts({
    key: input.key,
    locale,
    draft: input.draft,
    prior_gate_fail: input.prior_gate_fail,
    pack_claims_brief: input.pack_claims_brief,
  });

  let tokens_used = 0;
  try {
    const { deliveryDispatchProviderBody } = await import(
      "@/lib/llm/pro/delivery/dispatch/provider-escape"
    );
    const provider = deliveryDispatchProviderBody(
      Math.max(1, input.dispatch_attempt ?? 1),
    );
    const { isLunaProDeliveryTransportActive } = await import(
      "@/lib/llm/poju-luna-pro/delivery-als"
    );
    const { requireLunaProDeliveryProfile } = await import(
      "@/lib/llm/poju-luna-pro/reasoning-policy"
    );
    const lunaProfile = isLunaProDeliveryTransportActive()
      ? requireLunaProDeliveryProfile({
          phase_name: "content_body_polish_v3",
          segment_key: input.key,
        })
      : undefined;
    const result = await callLLM({
      call_type: "main_delivery",
      system,
      messages: [{ role: "user", content: user }],
      max_tokens: PAGE_SCHEMA_FILL_MAX_TOKENS,
      thinking_effort: "medium",
      timeout_ms: input.timeout_ms ?? DELIVERY_SINGLE_CALL_TIMEOUT_MS,
      response_format: "json",
      session_id: input.session_id,
      temperature: 0.4,
      max_attempts: deliveryLabTransportMaxAttempts(),
      signal: input.signal,
      provider,
      phase_name: "content_body_polish_v3",
      luna_pro_profile: lunaProfile,
    });
    tokens_used += result.meta.tokens_used;
    const finish = result.meta.finish_reason ?? null;
    const text = result.content?.trim() ?? "";
    const baseTrace = {
      phase: "content_body_polish_v3",
      system,
      user,
      user_feed: `(draft page_schema JSON · target_locale=${locale})`,
      result,
    };
    const { v3FailReasonAfterUnusableJson } = await import(
      "@/lib/llm/pro/delivery/dispatch/provider-escape"
    );
    if (!text) {
      return {
        ok: false,
        reason: v3FailReasonAfterUnusableJson({
          finish,
          text,
          empty: true,
        }),
        tokens_used,
        last_raw_text: text,
        call_trace: buildLabCallTrace({ ...baseTrace, raw_text: text }),
      };
    }
    let parsed: unknown;
    try {
      parsed = extractJson(text);
    } catch {
      return {
        ok: false,
        reason: v3FailReasonAfterUnusableJson({
          finish,
          text,
          empty: false,
        }),
        tokens_used,
        last_raw_text: text,
        call_trace: buildLabCallTrace({ ...baseTrace, raw_text: text }),
      };
    }
    const coerced = coercePageSchemaLoose(input.key, parsed);
    if (!coerced) {
      return {
        ok: false,
        reason: "coerce_failed",
        tokens_used,
        last_raw_text: text,
        call_trace: buildLabCallTrace({
          ...baseTrace,
          raw_text: text,
          parsed,
        }),
      };
    }
    const page = stampChartAnchorsFromDraft(input.key, coerced, input.draft);
    return {
      ok: true,
      page,
      tokens_used,
      last_raw_text: text,
      call_trace: buildLabCallTrace({
        ...baseTrace,
        raw_text: text,
        parsed: page,
      }),
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "llm_error";
    return { ok: false, reason: msg, tokens_used };
  }
}
