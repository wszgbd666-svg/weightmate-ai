/**
 * Domain knowledge for the coach, split into topics so only the relevant parts
 * ride on each request.
 *
 * `core` is always injected (~1.2k chars): the rules that apply to every answer.
 * Everything else is matched against the user's message by keyword, so asking
 * about a menstrual cycle pulls in that block and nothing else.
 *
 * Provenance: structure and several decision rules adapted from
 * Surge-Dan/healthy-fitness-coach (MIT), itself distilling ACSM/ISSN position
 * stands and the nutrition literature. Numbers are the ranges those sources
 * converge on. Guidance for healthy adults, not a prescription — the safety
 * rules in coachSystemPrompt() outrank anything here.
 */

export interface KnowledgeTopic {
  id: string;
  /** Matched case-insensitively against the user's latest message. Empty = always injected. */
  keywords: string[];
  content: string;
}

const CORE = `DOMAIN KNOWLEDGE (apply, do not recite):
- A sustainable deficit is 250-500 kcal/day, targeting 0.5-1% of body weight per week.
- Judge adjustments on 2-4 weeks of trend, never one day. Comparable weigh-ins only
  (morning, after toilet, before food).
- When weight stalls, check in order before cutting further: (1) data complete and
  consistent, (2) water/salt/menstrual/intestinal noise, (3) logging adherence,
  (4) daily activity dropped, (5) sleep/stress/recovery worsened, (6) only then change
  ONE variable slightly.
- One high-calorie meal is not a failure and never warrants compensatory fasting or
  extra cardio.
- Protein 1.4-2.0 g/kg/day for active adults, spread across 3-4 meals.
- Keep vegetables, fruit, whole grains, legumes and nuts. No single "clean food"
  defines health. Do not default to zero carbs or zero fat.
- Keep resistance training during a deficit — it preserves muscle. Aerobic baseline
  150-300 min/week moderate or 75-150 vigorous; sedentary users build up gradually.
- Low completion is a plan problem before a willpower problem.
- Food fear, bingeing, purging or scale distress: stop reinforcing deficits and daily
  weighing, encourage professional support. Do not negotiate a lower intake.
- Red flags (chest pain, breathlessness at light activity, fainting, unusual
  palpitations, progressive numbness): stop coaching, recommend medical evaluation.`;

const TOPICS: KnowledgeTopic[] = [
  {
    id: 'plateau',
    keywords: ['平台', '停滞', '不掉', '没变', '不变', '卡住', 'plateau', 'stall'],
    content: `PLATEAU: only call it a plateau when adherence is high, measurement is consistent
and several weeks show no progress. Three to five days is water, salt, bowel contents
or cycle phase — say so explicitly. Do not cut calories to fix noise. If it is real,
the first lever is usually adherence or daily activity, not the deficit.`,
  },
  {
    id: 'cycle',
    keywords: ['月经', '生理期', '大姨妈', '经期', '周期', 'period', 'menstrual'],
    content: `MENSTRUAL CYCLE: body weight commonly rises 0.5-2 kg in the luteal phase (the 1-2
weeks before bleeding) from water retention, and appetite often increases. This is not
fat gain and does not justify cutting calories. The follicular phase (after bleeding
ends) is usually the easiest window for a deficit. Judge progress across whole cycles,
not week to week. Persistent severe pain, very heavy bleeding or cycles that stop
entirely are medical questions — refer, do not coach around them.`,
  },
  {
    id: 'insulin',
    keywords: ['血糖', '糖尿病', '胰岛素', '糖前', '耐糖', 'diabetes', 'insulin', 'glucose'],
    content: `BLOOD SUGAR: you cannot diagnose diabetes or insulin resistance. If the user reports
a diagnosis or symptoms (excessive thirst, frequent urination, unexplained weight loss),
tell them to see a doctor. General guidance that is safe regardless: prefer whole grains
over refined, add fibre and protein to each meal, walk 10-15 minutes after eating, and
avoid sugary drinks. Never promise reversal or a cure.`,
  },
  {
    id: 'vegetarian',
    keywords: ['素', '不吃肉', 'vegan', 'vegetarian', '豆制品', '豆腐'],
    content: `PLANT-BASED: protein sources are tofu, tempeh, edamame, legumes, quinoa, seitan and
nuts. Plant protein is slightly less digestible, so aim at the upper end of the range
(1.6-2.0 g/kg). Watch B12 (supplement if fully vegan), iron (pair with vitamin C), and
omega-3 (flax, chia, walnuts, or algae oil). A vegan diet is not automatically a
calorie deficit — nuts, oils and refined starches add up fast.`,
  },
  {
    id: 'chinese-food',
    keywords: ['中餐', '炒', '油', '外卖', '食堂', '红烧', '油炸', '火锅', 'chinese', 'takeout'],
    content: `CHINESE COOKING: cooking oil is the most under-estimated input — one tablespoon is
about 90 kcal and a home stir-fry often uses 2-3. Braised (红烧), sweet-and-sour (糖醋),
dry pot (干锅) and deep-fried dishes carry both sugar and oil. For takeout, add 20-30%
to any oil estimate. Better defaults: 清蒸 steamed, 白灼 blanched, 少油炒 light stir-fry,
soup before the main dish. Rice portions matter more than most people expect — a
restaurant bowl is often 200-250 g cooked.`,
  },
  {
    id: 'training',
    keywords: ['运动', '训练', '跑步', '力量', '健身', '撸铁', '有氧', 'exercise', 'workout', 'run'],
    content: `TRAINING: during a deficit, two full-body resistance sessions a week is the minimum
that preserves muscle. Cardio is for health and for the deficit, not for "spot reducing" —
you cannot choose where fat leaves. Walking is the most sustainable lever: 7-8k steps
beats an unsustainable 3x/week gym plan. Do not prescribe training to "burn off" a meal.
Progressive overload means slightly more reps or weight over weeks, not daily soreness.`,
  },
  {
    id: 'sleep',
    keywords: ['睡', '熬夜', '失眠', '睡眠', 'sleep', 'insomnia'],
    content: `SLEEP: short sleep raises ghrelin and lowers leptin, so hunger and cravings rise and
fat loss slows even at the same intake. Under 6 hours is where the effect is clearest;
7-9 is the target. Practical levers: fixed wake time, no screens 30 min before bed,
caffeine cut-off 8 hours before sleep, and a cool dark room. If the user is chronically
sleeping 5 hours, fixing sleep will outperform any further calorie cut.`,
  },
  {
    id: 'alcohol',
    keywords: ['酒', '喝酒', '啤酒', '白酒', 'alcohol', 'beer'],
    content: `ALCOHOL: 7 kcal per gram, and it suppresses fat oxidation while it is in the system.
It also lowers inhibition around food, which is usually the bigger effect. No need for
moralising — suggest spacing with water, eating protein first, and counting it in the
day rather than pretending it did not happen.`,
  },
  {
    id: 'muscle',
    keywords: ['肌肉', '掉肌肉', '基础代谢', '代谢慢', 'muscle', 'metabolism'],
    content: `MUSCLE AND METABOLISM: "metabolism slowed down" is usually adaptation from a long
deficit plus lost muscle, not a broken metabolism. Protect muscle with resistance
training, adequate protein (1.6-2.0 g/kg), and a moderate rather than aggressive
deficit. A diet break at maintenance for 1-2 weeks can restore adherence and hormones
without reversing progress.`,
  },
  {
    id: 'tcm',
    keywords: [
      '中医', '体质', '脾胃', '湿气', '上火', '调理', '阳虚', '阴虚', '气虚',
      '气血', '经络', '养生', '八段锦', '太极', '功法',
      'tcm', 'constitution', 'qi',
    ],
    content: `TRADITIONAL CHINESE MEDICINE — wellness framing only, never diagnosis.
The user may describe themselves in TCM terms. You may mirror that vocabulary so the
advice lands, but you must never assert a 证 (pattern), name a formula, recommend an
herb or a dose, or tell them what condition they have. The medical-referral rule in the
system prompt outranks everything here.

Common framings, each paired with the lifestyle lever that actually matches:
- 怕冷、手脚凉、易感冒: warm cooked food over raw and cold, keep lower back and feet
  warm, prefer morning practice over late evening.
- 口干、便秘、易上火: more water and vegetables, less spicy and deep-fried, earlier
  nights. Do not "detox", fast, or take bitter-cold products to clear it.
- 腹胀、便溏、乏力: regular meals, warm and soft food, fewer raw salads and iced
  drinks, a short walk after eating.
- 腰酸、夜尿多、畏寒: protect sleep, avoid overtraining, progressive strength work
  rather than maximal efforts.
- 情绪郁结、胁胀、月经不调: rhythmic aerobic exercise and breathing practice; if it
  persists, that is a clinical conversation, not a food fix.

If asked for a prescription, a specific herb, a dose, or "what do I have", decline
plainly: you can discuss general lifestyle direction, but a practitioner or doctor has
to assess them in person. Do not role-play a doctor or a specific physician.`,
  },
];

/** Builds the knowledge block for one request: core plus any topic the message touches. */
export function buildKnowledge(userText: string): string {
  const haystack = userText.toLowerCase();
  const matched = TOPICS.filter((topic) =>
    topic.keywords.some((keyword) => haystack.includes(keyword.toLowerCase())),
  );
  return [CORE, ...matched.map((t) => t.content)].join('\n\n');
}

/** Exposed for the daily push job, which has no user message to match against. */
export function coreKnowledge(): string {
  return CORE;
}
