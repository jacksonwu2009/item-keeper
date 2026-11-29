import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  HOLD_FASTEST_MS,
  HOLD_FIRST_INTERVAL_MS,
  holdRepeatInterval,
  parseNumberText,
  sanitizeNumberText,
  stepNumberText,
  stepNumberTextOrNull,
} from '../src/lib/number';

describe('数字输入只留数字', () => {
  it('整数：去掉非数字和前导 0', () => {
    assert.equal(sanitizeNumberText('12a3', 0), '123');
    assert.equal(sanitizeNumberText('-5', 0), '5');
    assert.equal(sanitizeNumberText('1.5', 0), '15');
    assert.equal(sanitizeNumberText('007', 0), '7');
    assert.equal(sanitizeNumberText('0', 0), '0');
    assert.equal(sanitizeNumberText('', 0), '');
  });

  it('小数：只留一个小数点，最多两位', () => {
    assert.equal(sanitizeNumberText('1.2.3', 2), '1.23');
    assert.equal(sanitizeNumberText('1.234', 2), '1.23');
    assert.equal(sanitizeNumberText('.5', 2), '0.5');
    assert.equal(sanitizeNumberText('0.5', 2), '0.5');
    assert.equal(sanitizeNumberText('2kg', 2), '2');
  });

  it('全角数字和中文标点能输进去', () => {
    assert.equal(sanitizeNumberText('１２', 0), '12');
    assert.equal(sanitizeNumberText('1，5', 2), '1.5');
    assert.equal(sanitizeNumberText('1。5', 2), '1.5');
  });

  it('解析', () => {
    assert.equal(parseNumberText(''), null);
    assert.equal(parseNumberText('.'), null);
    assert.equal(parseNumberText('0.5'), 0.5);
  });
});

describe('加减按钮', () => {
  const qty = { min: 0, max: 9999, decimals: 2 };
  it('按步长加减并夹在范围内', () => {
    assert.equal(stepNumberText('3', 1, qty), '4');
    assert.equal(stepNumberText('0', -1, qty), '0');
    assert.equal(stepNumberText('9999', 1, qty), '9999');
    assert.equal(stepNumberText('1.5', 1, qty), '2.5');
  });

  it('空的时候点加得到 1（或下限），点减停在下限', () => {
    assert.equal(stepNumberText('', 1, qty), '1');
    assert.equal(stepNumberText('', -1, qty), '0');
    assert.equal(stepNumberText('', 1, { min: 5, max: 10, decimals: 0 }), '5');
  });

  it('当前值低于下限时，按一下就回到下限以上', () => {
    assert.equal(stepNumberText('0', 1, { min: 1, max: 10, decimals: 0 }), '1');
    assert.equal(stepNumberText('0', -1, { min: 1, max: 10, decimals: 0 }), '1');
  });
});

describe('盘点面板的 − / +', () => {
  const batch = { min: 0, max: 1000000000, decimals: 2 };
  const device = { min: 0, max: 99999, decimals: 0 };

  it('点一下加 1、减 1', () => {
    assert.equal(stepNumberTextOrNull('24', 1, batch), '25');
    assert.equal(stepNumberTextOrNull('24', -1, batch), '23');
    assert.equal(stepNumberTextOrNull('3', 1, device), '4');
  });

  it('带小数的照样加减 1，小数部分不变', () => {
    assert.equal(stepNumberTextOrNull('2.5', 1, batch), '3.5');
    assert.equal(stepNumberTextOrNull('2.5', -1, batch), '1.5');
    assert.equal(stepNumberTextOrNull('0.25', 1, batch), '1.25');
    assert.equal(stepNumberTextOrNull('2.50', 1, batch), '3.5');
  });

  it('不会减到 0 以下：不到 1 的减一下停在 0，已经是 0 再减就减不动了', () => {
    assert.equal(stepNumberTextOrNull('0.5', -1, batch), '0');
    assert.equal(stepNumberTextOrNull('1', -1, batch), '0');
    assert.equal(stepNumberTextOrNull('0', -1, batch), null);
    assert.equal(stepNumberTextOrNull('0', -1, device), null);
  });

  it('还没填：− 减不动，+ 从 1 开始', () => {
    assert.equal(stepNumberTextOrNull('', -1, batch), null);
    assert.equal(stepNumberTextOrNull('', 1, batch), '1');
    assert.equal(stepNumberTextOrNull('.', -1, batch), null);
    assert.equal(stepNumberTextOrNull('.', 1, batch), '1');
  });

  it('到了上限再加就加不动了', () => {
    assert.equal(stepNumberTextOrNull('99999', 1, device), null);
    assert.equal(stepNumberTextOrNull('99998', 1, device), '99999');
    assert.equal(stepNumberTextOrNull('99999', -1, device), '99998');
  });

  it('连着加减一百下不会带出 0.1 + 0.2 那样的尾数', () => {
    let text = '0.1';
    for (let index = 0; index < 100; index++) text = stepNumberTextOrNull(text, 1, batch) ?? text;
    assert.equal(text, '100.1');
    for (let index = 0; index < 100; index++) text = stepNumberTextOrNull(text, -1, batch) ?? text;
    assert.equal(text, '0.1');
    assert.equal(stepNumberTextOrNull(text, -1, batch), '0');
  });

  it('按住不放越按越快，最快 50 毫秒一次', () => {
    assert.equal(holdRepeatInterval(0), HOLD_FIRST_INTERVAL_MS);
    for (let repeats = 1; repeats < 60; repeats++) {
      assert.ok(holdRepeatInterval(repeats) <= holdRepeatInterval(repeats - 1), `第 ${repeats} 次不比上一次慢`);
      assert.ok(holdRepeatInterval(repeats) >= HOLD_FASTEST_MS);
    }
    assert.ok(holdRepeatInterval(3) < holdRepeatInterval(0));
    assert.equal(holdRepeatInterval(100), HOLD_FASTEST_MS);
    // 按住大约 2.5 秒（从开始连续加减算起）到最快
    let elapsed = 0;
    let repeats = 0;
    while (holdRepeatInterval(repeats) > HOLD_FASTEST_MS) elapsed += holdRepeatInterval(repeats++);
    assert.ok(elapsed > 1000 && elapsed < 3000, `到最快用了 ${elapsed} 毫秒`);
    assert.equal(holdRepeatInterval(-1), HOLD_FIRST_INTERVAL_MS);
  });
});
