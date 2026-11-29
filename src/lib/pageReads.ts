import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * 打开一页时读的数据（第一页列表这类）：
 * - 手指按下入口时就开始读（prefetchPage），页面打开时如果已经读好，直接拿来画（peekPage），不再先放灰色占位；
 * - 页面自己读（readPage）时，同样条件（key）的数据正在读或者读过、而且库里的数据从那以后没变过，就接着用那一份，不重读；
 *   所以再次打开同样条件的页面、回到这一页时，数据没变就直接显示上次读好的。
 * key 是「页面 + 条件」（比如「单据|办公点 3」），按下时和页面打开后要用同一个函数拼，读的条件才一致。
 *
 * 库里的数据变没变：看这个库连接一共改过几行（SQLite 的 total_changes()）和别的连接有没有提交过（PRAGMA data_version）。
 * 本机任何一次增删改都会让其中一个数变（改的是别的表也算，宁可多读，不会漏读）；换了库（换场景）连接也换了，不算同一份。
 * 读之前先记下这两个数，读的过程中有人改了，下次一比就不一样，照样重读，不会把旧数据当成新的。
 * 联网版的网页版没有本机库（useSQLiteContext 给的是占位对象），查不了这两个数：每次都重读（按下时先读、打开时直接用这一点照样有）。
 * 只存在内存里，同一次打开 App 有效；每个 key 留最后一份，一共最多 MAX_ENTRIES 份。按下后没进去，读好的就留着，不影响别的。
 * 单机版、联网版这个文件一样。
 */

/** 一共最多留几份（报表首页一个办公点四个时间段各一份，加上明细、单据页的；每份都不大） */
const MAX_ENTRIES = 24;
/**
 * 按下时读好、确认过数据没变的，这么久以内打开页面可以直接拿来画（peekPage）。
 * 按下到页面打开只有零点几秒；超过这么久的不直接画，页面自己读一遍（数据没变时也很快）
 */
const PEEK_WINDOW_MS = 3000;

type Entry = {
  db: SQLiteDatabase;
  /** 开始读之前库里数据的版本；拿不到（网页版、出错）是 null，这一份不复用 */
  version: string | null;
  promise: Promise<unknown>;
  settled: boolean;
  value: unknown;
  /** 最近一次确认「这一份还是最新的」的时刻（开始读、或者比过版本没变） */
  checkedAt: number;
};

const entries = new Map<string, Entry>();

/** 库里数据的版本：本连接改过的行数 + 别的连接提交的次数，任何增删改都会变 */
export async function dataVersionOf(db: SQLiteDatabase): Promise<string | null> {
  try {
    const row = await db.getFirstAsync<{ changes: number; version: number }>(
      'SELECT total_changes() AS changes, (SELECT data_version FROM pragma_data_version) AS version',
    );
    return row ? `${row.changes}:${row.version}` : null;
  } catch {
    // 网页版的占位对象没有 getFirstAsync，查不了：当作不知道，不复用
    return null;
  }
}

function remember(key: string, entry: Entry): void {
  entries.delete(key);
  entries.set(key, entry);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

/**
 * 读 key 这一份：同一个库、数据没变过，已经读好或正在读的就用那一份；不然调 load 重读。读失败的不留。
 */
export async function readPage<T>(db: SQLiteDatabase, key: string, load: () => Promise<T>): Promise<T> {
  const version = await dataVersionOf(db);
  const existing = entries.get(key);
  if (existing && existing.db === db && version !== null && existing.version === version) {
    existing.checkedAt = Date.now();
    return existing.promise as Promise<T>;
  }
  const promise = load();
  const entry: Entry = { db, version, promise, settled: false, value: undefined, checkedAt: Date.now() };
  remember(key, entry);
  promise.then(
    (value) => {
      entry.value = value;
      entry.settled = true;
    },
    () => {
      if (entries.get(key) === entry) entries.delete(key);
    },
  );
  return promise;
}

/** 手指按下入口时调：开始读（或确认上次读好的还能用），不等结果；读失败不管，页面打开后会自己再读 */
export function prefetchPage<T>(db: SQLiteDatabase, key: string, load: () => Promise<T>): void {
  readPage(db, key, load).catch(() => undefined);
}

/**
 * 页面打开时先看一眼：刚才按下时已经读好（或确认过数据没变）的，直接拿来当第一帧画；没有返回 undefined，页面照常先放占位、自己读。
 * 拿到的也照样交给页面自己读一遍（readPage）：数据没变时马上给回同一份，变了（比如刚好同步拉到新数据）就换上新的
 */
export function peekPage<T>(db: SQLiteDatabase, key: string): T | undefined {
  const entry = entries.get(key);
  if (!entry || entry.db !== db || !entry.settled) return undefined;
  if (Date.now() - entry.checkedAt > PEEK_WINDOW_MS) return undefined;
  return entry.value as T;
}

/**
 * 手指按下入口时调：key 这一份已经读好、库里数据从那以后没变过的，记成「刚确认过还是最新的」，页面打开时 peekPage 能直接拿；
 * 没读过、没读好、数据变过的什么都不做（不去读）。一个页面先画一小段、后面的打开以后才读（比如提醒明细），
 * 按下时只提前读那一小段，整份读过的用这个确认一下，再次打开时直接画整份
 */
export async function refreshPage(db: SQLiteDatabase, key: string): Promise<void> {
  const entry = entries.get(key);
  if (!entry || entry.db !== db || !entry.settled) return;
  const version = await dataVersionOf(db);
  if (version !== null && entry.version === version && entries.get(key) === entry) entry.checkedAt = Date.now();
}

/** 不再留 key 这一份（正在读的照样读完，只是不再记着）：一种页面要自己限制留几份时用（比如物品详情，见 lib/stockDetailOpen） */
export function forgetPage(key: string): void {
  entries.delete(key);
}

/** 测试用：清掉记着的 */
export function clearPageReads(): void {
  entries.clear();
}
