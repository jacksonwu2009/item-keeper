/**
 * 重排提醒用的两个小工具（纯函数，不碰通知 API，方便单测）：
 * - createCoalescedQueue：多次调用排队依次执行；前面还有一次在排队、还没开始的，新的调用不再追加，
 *   改用最新的参数、返回同一个结果。数据连着变几次（比如出库后连着又改了两样）只多排一次。
 * - scheduleSignature：一份通知计划（连同通知权限）序列化成一个字符串，和上次排进系统的比，一样就不用重排。
 */

import type { PlannedReminder } from './reminderPlan';

export function createCoalescedQueue<A, R>(run: (arg: A) => Promise<R>): (arg: A) => Promise<R> {
  let tail: Promise<unknown> = Promise.resolve();
  /** 排在队里、还没开始的那一次；开始执行时清掉，之后的调用重新排一次 */
  let waiting: { arg: A; result: Promise<R> } | null = null;
  return (arg: A) => {
    if (waiting) {
      waiting.arg = arg;
      return waiting.result;
    }
    const entry: { arg: A; result: Promise<R> } = { arg, result: Promise.resolve() as Promise<R> };
    entry.result = tail.then(() => {
      if (waiting === entry) waiting = null;
      return run(entry.arg);
    });
    waiting = entry;
    tail = entry.result.catch(() => undefined);
    return entry.result;
  };
}

/** 计划里每条通知的触发时刻、标题、正文，加上通知权限；两次一样说明系统里排着的通知不用动 */
export function scheduleSignature(plan: readonly PlannedReminder[], permission: string): string {
  return JSON.stringify({
    permission,
    plan: plan.map((reminder) => [reminder.at.getTime(), reminder.title, reminder.body]),
  });
}

/**
 * 上次算出来的提醒计划，记着算的时候用的是哪个库（owner）、库里数据的版本（lib/pageReads 的 dataVersionOf）、
 * 从哪一刻起（from）到哪一刻之前（until，reminderPlan 的 planUnchangedUntil）算出来都一样
 */
export type PlanCacheEntry<P> = { owner: unknown; version: string; from: number; until: number; plan: P };

/** 上次的计划现在还能不能直接用：同一个库、数据没变过（版本一样，查不到版本的不算）、现在还在 [from, until) 里。能用给出计划，不能用给 null */
export function reusablePlan<P>(cached: PlanCacheEntry<P> | null, owner: unknown, version: string | null, at: number): P | null {
  if (!cached || version === null || cached.owner !== owner || cached.version !== version) return null;
  return at >= cached.from && at < cached.until ? cached.plan : null;
}
