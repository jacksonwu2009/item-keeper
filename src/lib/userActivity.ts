/**
 * 用户最近一次碰屏幕是什么时候（根布局 app/_layout.tsx 的 onTouchStart 记下）。
 * 后台的大活（重排提醒要把全部物品、批次读一遍再排 60 天）等用户停手一会儿再开始：
 * 所有读库共用一个连接，语句一条一条执行，用户刚点了入口时大活先开始读，那个页面的读库就排在它后面，页面先空着。
 * 单机版、联网版这个文件一样。
 */
let lastTouchAt = 0;

/** 碰到屏幕了（at 测试用） */
export function noteUserTouch(at: number = Date.now()): void {
  lastTouchAt = at;
}

/**
 * 等到用户已经停手 quietMs 毫秒（一直在点、在滑就一直等），最多等 maxWaitMs 毫秒（免得一直排不上）。
 * now 和 sleep 测试用
 */
export async function whenUserQuiet(
  quietMs: number,
  maxWaitMs = 20000,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const deadline = now() + maxWaitMs;
  for (;;) {
    const current = now();
    const wait = Math.min(lastTouchAt + quietMs - current, deadline - current);
    if (wait <= 0) return;
    await sleep(wait);
  }
}
