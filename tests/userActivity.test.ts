/**
 * 等用户停手（lib/userActivity.ts）：重排提醒这类后台大活等用户停手一会儿再开始。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { noteUserTouch, whenUserQuiet } from '../src/lib/userActivity';

/** 假的时钟：sleep 只把时间往前拨，onSleep 在每次睡之前调（模拟这期间用户又碰了屏幕） */
function fakeClock(start: number, onSleep: (at: number, ms: number) => void = () => undefined) {
  let at = start;
  return {
    now: () => at,
    sleep: async (ms: number) => {
      onSleep(at, ms);
      at += ms;
    },
  };
}

describe('等用户停手', () => {
  it('停手已经超过 quietMs：不用等', async () => {
    noteUserTouch(1_000_000);
    const clock = fakeClock(1_002_000);
    await whenUserQuiet(1500, 20_000, clock.now, clock.sleep);
    assert.equal(clock.now(), 1_002_000);
  });

  it('刚碰过：等到停手满 quietMs', async () => {
    noteUserTouch(1_000_000);
    const clock = fakeClock(1_000_500);
    await whenUserQuiet(1500, 20_000, clock.now, clock.sleep);
    assert.equal(clock.now(), 1_001_500);
  });

  it('等的时候又碰了：从又碰的那一刻起再等满 quietMs', async () => {
    noteUserTouch(1_000_000);
    let again = true;
    const clock = fakeClock(1_000_100, (at) => {
      if (again) noteUserTouch(at + 600);
      again = false;
    });
    await whenUserQuiet(1500, 20_000, clock.now, clock.sleep);
    assert.equal(clock.now(), 1_000_100 + 600 + 1500);
  });

  it('一直在碰：最多等 maxWaitMs', async () => {
    noteUserTouch(1_000_000);
    const clock = fakeClock(1_000_000, (at, ms) => noteUserTouch(at + ms));
    await whenUserQuiet(1500, 5000, clock.now, clock.sleep);
    assert.equal(clock.now(), 1_005_000);
  });
});
