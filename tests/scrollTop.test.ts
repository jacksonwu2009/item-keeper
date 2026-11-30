/**
 * 「回到顶部」按钮的显示条件和点了以后怎么滚（lib/scrollTop）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { scrollTopPlan, scrollTopShown } from '../src/lib/scrollTop';

const SCREEN = 700;

describe('回到顶部：什么时候显示', () => {
  it('滑过两屏才出现，正好两屏还不出现', () => {
    assert.equal(scrollTopShown(false, 0, SCREEN), false);
    assert.equal(scrollTopShown(false, 2 * SCREEN, SCREEN), false);
    assert.equal(scrollTopShown(false, 2 * SCREEN + 1, SCREEN), true);
  });

  it('已经显示的，滑回到一屏半以内才消失', () => {
    assert.equal(scrollTopShown(true, 1.8 * SCREEN, SCREEN), true);
    assert.equal(scrollTopShown(true, 1.5 * SCREEN + 1, SCREEN), true);
    assert.equal(scrollTopShown(true, 1.5 * SCREEN, SCREEN), false);
    assert.equal(scrollTopShown(true, 0, SCREEN), false);
  });

  it('在两屏附近来回滑不会反复出现、消失', () => {
    let shown = false;
    const changes: boolean[] = [];
    for (const distance of [1.9, 2.05, 1.95, 2.02, 1.7, 2.1, 1.6]) {
      const next = scrollTopShown(shown, distance * SCREEN, SCREEN);
      if (next !== shown) changes.push(next);
      shown = next;
    }
    assert.deepEqual(changes, [true]);
  });

  it('还不知道列表多高时不显示', () => {
    assert.equal(scrollTopShown(false, 99999, 0), false);
    assert.equal(scrollTopShown(true, 99999, 0), false);
    assert.equal(scrollTopShown(false, 99999, Number.NaN), false);
  });
});

describe('回到顶部：点了怎么滚', () => {
  it('不远时直接平滑滚到顶', () => {
    assert.deepEqual(scrollTopPlan(3 * SCREEN, SCREEN), { jumpTo: null, target: 0 });
    assert.deepEqual(scrollTopPlan(20 * SCREEN, SCREEN), { jumpTo: null, target: 0 });
  });

  it('超过 20 屏时先跳到离顶部一屏的位置', () => {
    assert.deepEqual(scrollTopPlan(20 * SCREEN + 1, SCREEN), { jumpTo: SCREEN, target: 0 });
    assert.deepEqual(scrollTopPlan(500 * SCREEN, SCREEN), { jumpTo: SCREEN, target: 0 });
  });

  it('顶部不是 0 时（iOS 大标题）按顶部的位置算', () => {
    assert.deepEqual(scrollTopPlan(5 * SCREEN, SCREEN, -140), { jumpTo: null, target: -140 });
    assert.deepEqual(scrollTopPlan(30 * SCREEN, SCREEN, -140), { jumpTo: SCREEN - 140, target: -140 });
  });

  it('还不知道列表多高时不跳，直接滚', () => {
    assert.deepEqual(scrollTopPlan(99999, 0), { jumpTo: null, target: 0 });
  });
});
