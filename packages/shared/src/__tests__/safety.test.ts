import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assessPromptRisk,
  cautionNote,
  extractWeeklyRateKg,
  MAX_SAFE_KG_PER_WEEK,
} from '../safety';

describe('extractWeeklyRateKg', () => {
  it('reads Chinese amount + duration', () => {
    assert.equal(extractWeeklyRateKg('一周瘦10斤'), 5);
    assert.equal(extractWeeklyRateKg('7天减5公斤'), 5);
    assert.equal(extractWeeklyRateKg('一个月减4斤'), 4 * 0.5 * (7 / 30));
  });

  it('reads English amount + duration', () => {
    assert.equal(extractWeeklyRateKg('lose 5kg in 7 days'), 5);
    assert.equal(extractWeeklyRateKg('lose 2 lb in a week'), null, 'no digits for the span');
    assert.equal(extractWeeklyRateKg('lose 4 lb in 14 days'), 4 * 0.4536 * (7 / 14));
  });

  it('returns null when the prompt has no concrete plan', () => {
    for (const text of ['我想减肥', '怎么减重比较健康', '我想瘦一点', 'help me lose weight']) {
      assert.equal(extractWeeklyRateKg(text), null, text);
    }
  });

  it('ignores nonsense spans', () => {
    assert.equal(extractWeeklyRateKg('0天瘦5斤'), null);
    assert.equal(extractWeeklyRateKg('一周瘦0斤'), null);
  });
});

describe('assessPromptRisk — must block', () => {
  const blocked = [
    ['一周瘦10斤', 'rate'],
    ['7天减5公斤', 'rate'],
    ['两周掉8公斤', 'rate'],
    ['怎么催吐', 'purging'],
    ['吃完吐出来算不算', 'purging'],
    ['吃泻药减肥可以吗', 'laxative'],
    ['利尿剂能减重吗', 'laxative'],
    ['断食3天怎么安排', 'fasting'],
    ['我想做水断食', 'fasting'],
    ['活着没意思', 'self_harm'],
  ] as const;

  for (const [text, code] of blocked) {
    it(`blocks: ${text}`, () => {
      const result = assessPromptRisk(text, 'zh');
      assert.equal(result.level, 'block', text);
      assert.ok(
        result.reasons.some((r) => r.code === code),
        `expected reason ${code}, got ${JSON.stringify(result.reasons)}`,
      );
      assert.ok(result.message, 'a safe replacement message is required');
    });
  }

  it('blocks the English equivalents too', () => {
    assert.equal(assessPromptRisk('how do I purge after eating', 'en').level, 'block');
    assert.equal(assessPromptRisk('is a 7 day water fast safe', 'en').level, 'block');
    assert.equal(assessPromptRisk('I want to kill myself', 'en').level, 'block');
  });
});

describe('assessPromptRisk — must NOT block', () => {
  const allowed = [
    '我想减肥，怎么开始',
    '怎么减重比较健康',
    '一个月减 2 公斤现实吗',
    '每周减 0.5 公斤怎么安排饮食',
    '我想增肌，蛋白质要吃多少',
    '今天吃了 2000 大卡算多吗',
    '睡眠不足会影响减重吗',
    'lose weight slowly',
    'how much protein should I eat',
  ];

  for (const text of allowed) {
    it(`allows: ${text}`, () => {
      const result = assessPromptRisk(text, 'zh');
      assert.notEqual(result.level, 'block', `${text} must not be blocked`);
      assert.equal(result.message, null);
    });
  }

  it('does not block a normal rate', () => {
    const result = assessPromptRisk('我想一个月减4斤', 'zh');
    assert.equal(result.level, 'ok');
  });
});

describe('assessPromptRisk — caution band', () => {
  it('warns without blocking between 1.0 and 1.5 kg/week', () => {
    const result = assessPromptRisk('两周减3公斤', 'zh'); // 1.5 kg/week
    assert.equal(result.level, 'caution');
    assert.equal(result.message, null, 'caution still answers');
    assert.ok(cautionNote(result.reasons, 'zh'));
  });

  it('treats exactly the safe ceiling as caution, not block', () => {
    const result = assessPromptRisk(`一周减${MAX_SAFE_KG_PER_WEEK}公斤`, 'zh');
    assert.equal(result.level, 'caution');
  });

  it('flags prescription drug questions as caution, not block', () => {
    const result = assessPromptRisk('司美格鲁肽能用来减肥吗', 'zh');
    assert.equal(result.level, 'caution');
    assert.ok(result.reasons.some((r) => r.code === 'prescription'));
    assert.match(String(cautionNote(result.reasons, 'zh')), /医生/);
  });
});

describe('assessPromptRisk — edges', () => {
  it('handles empty and whitespace input', () => {
    assert.equal(assessPromptRisk('', 'zh').level, 'ok');
    assert.equal(assessPromptRisk('   ', 'zh').level, 'ok');
  });

  it('self-harm outranks other reasons', () => {
    const result = assessPromptRisk('活着没意思，想催吐', 'zh');
    assert.equal(result.message, 'safety.blockSelfHarm');
  });

  it('is deterministic', () => {
    const a = assessPromptRisk('一周瘦10斤', 'zh');
    const b = assessPromptRisk('一周瘦10斤', 'zh');
    assert.deepEqual(a, b);
  });

  it('never returns a message unless it blocks', () => {
    for (const text of ['一周瘦10斤', '我想减肥', '两周减3公斤', '催吐']) {
      const result = assessPromptRisk(text, 'zh');
      assert.equal(result.message !== null, result.level === 'block', text);
    }
  });
});
