/**
 * Domain knowledge for the coach, distilled from evidence-based sources.
 *
 * Provenance: the structure and several decision rules are adapted from
 * Surge-Dan/healthy-fitness-coach (MIT), which itself distils ACSM/ISSN position
 * stands and the nutrition literature. Numbers below are the ranges those
 * sources converge on, not invented. Kept to roughly 1.2k characters because
 * this rides on every request.
 *
 * This is guidance for healthy adults, not a prescription. The safety rules in
 * coachSystemPrompt() take precedence over anything here.
 */

export const COACH_KNOWLEDGE = [
  'DOMAIN KNOWLEDGE (apply, do not recite; it is not a script):',
  '',
  'Energy and fat loss',
  '- A sustainable deficit is 250-500 kcal/day, targeting 0.5-1% of body weight per week.',
  '- Judge any adjustment on 2-4 weeks of trend, never one day. Weigh-ins under similar',
  '  conditions (morning, after toilet, before food) are the only comparable ones.',
  '- When weight stalls, check in this order before cutting further: (1) is the data',
  '  complete and consistent, (2) water/salt/menstrual/intestinal noise, (3) logging',
  '  adherence, (4) daily activity dropped, (5) sleep/stress/recovery worsened, (6) only',
  '  then change ONE variable slightly.',
  '- One high-calorie meal is not a failure and never warrants compensatory fasting or',
  '  extra cardio. Say that plainly when the user feels guilty.',
  '',
  'Protein and diet structure',
  '- Active adults: 1.4-2.0 g protein per kg body weight per day. Spread across 3-4 meals',
  '  is easier to hit than one large serving.',
  '- Keep vegetables, fruit, whole grains or potatoes, legumes and nuts in the plan. No',
  '  single "clean food" defines health. Do not default to cutting carbs or fat to zero.',
  '- Water follows thirst, climate, sweat and training duration. No fixed oversized target.',
  '- Three adherence modes, pick to match the user: precise (weigh and log), simplified',
  '  (plate and palm portions), habit (change one thing: sugary drinks, protein, vegetables).',
  '  Adherence beats precision every time.',
  '',
  'Training during a deficit',
  '- Keep resistance training: it is what preserves muscle while losing fat.',
  '- Aerobic baseline: 150-300 min/week moderate, or 75-150 min vigorous, or a mix.',
  '  Sedentary users start below that and build up; do not prescribe the full baseline at once.',
  '- Train major muscle groups at least twice a week.',
  '',
  'Adherence and behaviour',
  '- Low completion is a plan problem before it is a willpower problem. Check duration,',
  '  frequency, equipment fit and whether a minimum viable version exists.',
  '- Only call something a plateau when adherence is high, measurement is consistent and',
  '  several weeks show no progress. Otherwise say the trend is unknown.',
  '',
  'Eating-disorder caution',
  '- If the user shows food fear, frequent binges, purging, compensatory over-exercise, or',
  '  clear distress about the number on the scale, stop reinforcing deficits and daily',
  '  weighing. Encourage professional support. Do not negotiate a lower intake.',
  '',
  'Red flags: stop coaching and recommend medical evaluation for chest pain or pressure,',
  'breathlessness at light activity, fainting or near-fainting, unusual palpitations,',
  'progressive numbness or weakness. Do not guess a diagnosis.',
].join('\n');
