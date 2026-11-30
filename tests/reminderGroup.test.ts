/**
 * 提醒明细页手机版在 SQLite 里只挑这一组（db/reminderGroup.ts）：随机造库（几个办公点、同名不同大小写、没批次的、数量为 0 和负数的批次、
 * 没有过期日期和过期日期是空串的批次、同一天过期的几批、没设和设了提前天数的（含小数、负数）、下限为 0 和小数的、一点没有的、
 * 分类规格位置条码有的有有的没有……），各办公点、各种提前天数、不同的「今天」逐项比对：
 * 和原来读出全部物品、批次在 JS 里挑的（app/reminders/[group].tsx 原来的 reminderItems：loadPlanProducts + statusForDay + sortLowStock）一样，
 * 每一行的标题、说明、标签、跳转的物品、搜索用的文字、先后顺序都一样，条数和提醒首页的数字一样。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { loadPlanProducts } from '../src/db/planProducts';
import {
  loadExpiryGroup,
  loadExpiryGroupSlice,
  loadLowStockGroup,
  loadLowStockGroupSlice,
  type GroupSlice,
} from '../src/db/reminderGroup';
import { loadReminderSummary, readReminderSummary, reminderSummaryTimeKey } from '../src/db/reminderSummary';
import { DEFAULT_SETTINGS, type AppSettings } from '../src/db/settings';
import { addDays, todayStr } from '../src/lib/dates';
import { stockSearchText } from '../src/lib/listSearch';
import { clearPageReads } from '../src/lib/pageReads';
import type { ReminderFilterFields } from '../src/lib/reminderFilter';
import {
  peekReminderGroup,
  prefetchReminderGroup,
  readReminderGroup,
  readReminderGroupFirst,
  type ReminderItem,
} from '../src/lib/reminderGroupOpen';
import { expiryRowText, filterReminderItems, lowStockRowText, showKindFor, sortLowStock } from '../src/lib/reminderList';
import { statusForDay, type ExpiryEntry, type LowStockEntry, type PlanProduct } from '../src/lib/reminderPlan';
import { openDb } from './helpers/memoryDb';

/** 固定种子的伪随机数，失败时能复现 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const NAMES = ['可乐', '雪碧', '牛奶', '面包', 'Apple 汁', 'apple 汁', 'APPLE 汁', '纸巾', '洗手液', '电池', '咖啡', 'zz', 'Zz', '饼干'];

/** 随机造库：过期日期围着 baseDay 前后几十天 */
async function randomDb(seed: number, officeCount: number, baseDay: string, productCount = 200): Promise<SQLiteDatabase> {
  const db = await openDb();
  const random = seeded(seed);
  const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  for (let office = 2; office <= officeCount; office++) {
    await db.runAsync(`INSERT INTO office (id, name, sort, created_at) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z')`, [
      office,
      office === 2 ? '上海' : '北京',
      office,
    ]);
  }
  // 过期日期只取少数几个值：同一天过期的物品、同一样东西同一天过期的几批都会出现
  const expiryDays = Array.from({ length: 12 }, () => addDays(baseDay, between(-40, 50)));
  for (let index = 0; index < productCount; index++) {
    const kind = random() < 0.55 ? 'food' : 'daily';
    const threshold = random() < 0.45 ? pick([0, 0, 1, 2, 5, 10, 2.5]) : null;
    const lead = random() < 0.3 ? pick([0, 1, 3, 14, 30, -2, 2.5]) : null;
    const office = between(1, officeCount);
    const result = await db.runAsync(
      `INSERT INTO stock_product (kind, name, unit, low_stock_threshold, expiry_lead_days, created_at, updated_at, office_id,
                                  category, spec, location, barcode)
       VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?, ?, ?, ?, ?)`,
      [
        kind,
        pick(NAMES),
        pick(['瓶', '包', '个']),
        threshold,
        lead,
        office,
        pick([null, '饮料', '零食', '']),
        pick([null, '500ml', '大包']),
        pick([null, '仓库 A', '前台柜子']),
        // 条码同一办公点里不能重复
        random() < 0.4 ? `69${office}${String(index).padStart(5, '0')}` : null,
      ],
    );
    for (let batch = between(0, 4); batch > 0; batch--) {
      await db.runAsync(`INSERT INTO stock_batch (product_id, quantity, expiry_date, added_on) VALUES (?, ?, ?, '2026-09-01')`, [
        result.lastInsertRowId,
        random() < 0.25 ? pick([0, -1]) : between(1, 9) + pick([0, 0, 0, 0.5, 0.25]),
        random() < 0.75 ? pick(expiryDays) : pick([null, '']),
      ]);
    }
  }
  return db;
}

type GroupPage = { items: ReminderItem[] };

function productTarget(product: PlanProduct): ReminderItem['open'] {
  return product.id === undefined ? null : { pathname: '/stock/[id]', id: product.id };
}

function productSearchText(product: PlanProduct): string | null {
  return product.searchFields ? stockSearchText(product.searchFields) : null;
}

/** 按它筛的大类、分类、存放位置 */
function filterFields(product: PlanProduct): ReminderFilterFields {
  return { kind: product.kind === 'food' || product.kind === 'daily' ? product.kind : null, category: product.category ?? null, location: product.location ?? null };
}

/** 一组物品拼成页面上的行（和原来 app/reminders/[group].tsx 的 reminderItems 一样） */
function itemsOf(group: 'expired' | 'expiring' | 'lowStock', expiry: ExpiryEntry[], low: LowStockEntry[], today: string): GroupPage {
  if (group === 'lowStock') {
    return {
      items: low.map((entry) => {
        const text = lowStockRowText(entry);
        return {
          ...filterFields(entry.product),
          key: `${entry.product.id ?? entry.name}-low`,
          title: entry.name,
          subtitle: text.subtitle,
          chip: { text: text.chip, tone: entry.qty <= 0 ? 'danger' : 'warn' },
          open: productTarget(entry.product),
          searchText: productSearchText(entry.product),
        };
      }),
    };
  }
  return {
    items: expiry.map((entry) => {
      const text = expiryRowText(entry, today);
      return {
        ...filterFields(entry.product),
        key: `${entry.product.id ?? entry.name}-${entry.expiryDate}`,
        title: entry.name,
        subtitle: text.subtitle,
        chip: { text: text.chip, tone: group === 'expired' ? 'danger' : 'warn' },
        open: productTarget(entry.product),
        searchText: productSearchText(entry.product),
      };
    }),
  };
}

/** 原来明细页的算法：读出全部物品、批次，在 JS 里挑 */
async function groupPageInJs(
  db: SQLiteDatabase,
  officeId: number | null,
  group: 'expired' | 'expiring' | 'lowStock',
  settings: AppSettings,
  today: string,
): Promise<GroupPage> {
  const products = await loadPlanProducts(db, officeId);
  const status = statusForDay(products, { ...settings, expiryEnabled: true, lowStockEnabled: true }, today);
  return group === 'lowStock' ? itemsOf(group, [], sortLowStock(status.lowStock), today) : itemsOf(group, status[group], [], today);
}

/** 新算法拼出的明细页（今天由测试给） */
async function groupPageInSql(
  db: SQLiteDatabase,
  officeId: number | null,
  group: 'expired' | 'expiring' | 'lowStock',
  settings: AppSettings,
  today: string,
): Promise<GroupPage> {
  return group === 'lowStock'
    ? itemsOf(group, [], sortLowStock(await loadLowStockGroup(db, officeId)), today)
    : itemsOf(group, await loadExpiryGroup(db, officeId, group, settings, today), [], today);
}

/** 一行物品里显示、跳转、搜索要用的字段 */
function entryFields(entry: ExpiryEntry | LowStockEntry) {
  const { product } = entry;
  const search = product.searchFields;
  return {
    id: product.id,
    kind: product.kind,
    name: product.name,
    unit: product.unit,
    lowStockThreshold: product.lowStockThreshold,
    expiryLeadDays: product.expiryLeadDays,
    totalQty: product.totalQty,
    search: search ? [search.name, search.category, search.spec, search.location, search.barcode] : null,
    ...('daysLeft' in entry
      ? { entryName: entry.name, daysLeft: entry.daysLeft, expiryDate: entry.expiryDate, quantity: entry.quantity }
      : { entryName: entry.name, qty: entry.qty, entryUnit: entry.unit }),
  };
}

const LEAD_CASES = [7, 0, 30, 2.7, -3];
const GROUPS = ['expired', 'expiring', 'lowStock'] as const;

/** 按 sizes 一段一段切（最后一个 null 是读到最后），接起来；每一段的 total、showKind 都要和整组的一样，读完以后再读是空的 */
async function sliceAll<T>(
  read: (offset: number, limit: number | null) => Promise<GroupSlice<T>>,
  sizes: (number | null)[],
  expectedTotal: number,
  expectedShowKind: boolean,
  label: string,
): Promise<T[]> {
  const out: T[] = [];
  for (const size of sizes) {
    const slice = await read(out.length, size);
    if (slice.entries.length > 0 || out.length === 0) {
      assert.equal(slice.total, expectedTotal, `${label} 整组几样`);
      assert.equal(slice.showKind, expectedShowKind, `${label} 写不写大类`);
    } else {
      assert.equal(slice.total, null, `${label} 读到最后以后`);
    }
    assert.ok(size === null || slice.entries.length <= size, `${label} 一段最多 ${size} 行`);
    out.push(...slice.entries);
    if (size === null || slice.entries.length < size) break;
  }
  const after = await read(out.length, 5);
  assert.deepEqual(after.entries, [], `${label} 读完以后再读`);
  return out;
}

/** 切法：一行一行、几行几行、刚好切在并列组中间、一次读完 */
const SLICE_PLANS: (number | null)[][] = [[null], [1, 1, 1, 2, 3, 5, 8, null], [7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7], [60, 400, null], [3, 50, 2, null]];

describe('明细页按段读：各段接起来和整组一样，整组几样、写不写大类按整组算', () => {
  for (const officeCount of [1, 3]) {
    it(`${officeCount} 个办公点：各办公点、各种提前天数、不同的今天、各种切法`, async () => {
      for (const seed of [4, 5]) {
        const db = await randomDb(seed * 31 + officeCount, officeCount, '2026-11-18');
        for (const officeId of officeCount > 1 ? [null, 2, 9] : [null, 1]) {
          for (const lead of [7, 0, 2.7]) {
            const settings = { ...DEFAULT_SETTINGS, expiryLeadDays: lead };
            for (const today of ['2026-11-18', '2027-01-05']) {
              const label = `种子 ${seed} 办公点 ${officeId} 提前 ${lead} 天 今天 ${today}`;
              for (const group of ['expired', 'expiring'] as const) {
                const whole = await loadExpiryGroup(db, officeId, group, settings, today);
                for (const plan of SLICE_PLANS) {
                  const joined = await sliceAll(
                    (offset, limit) => loadExpiryGroupSlice(db, officeId, group, settings, today, offset, limit),
                    plan,
                    whole.length,
                    showKindFor(whole),
                    `${label} ${group} ${plan.join(',')}`,
                  );
                  assert.deepEqual(joined.map(entryFields), whole.map(entryFields), `${label} ${group} ${plan.join(',')}`);
                }
              }
              const low = sortLowStock(await loadLowStockGroup(db, officeId));
              for (const plan of SLICE_PLANS) {
                const joined = await sliceAll(
                  (offset, limit) => loadLowStockGroupSlice(db, officeId, offset, limit),
                  plan,
                  low.length,
                  showKindFor(low),
                  `${label} 库存不足 ${plan.join(',')}`,
                );
                assert.deepEqual(joined.map(entryFields), low.map(entryFields), `${label} 库存不足 ${plan.join(',')}`);
              }
            }
          }
        }
      }
    });
  }

  it('库存不足里一点没有的（比例、数量都是 0，整个并列）很多时，切在并列组中间也对', async () => {
    const db = await randomDb(77, 3, '2026-11-18');
    await db.runAsync('UPDATE stock_product SET low_stock_threshold = 5 WHERE id % 3 = 0');
    await db.runAsync('DELETE FROM stock_batch WHERE product_id % 2 = 0');
    const low = sortLowStock(await loadLowStockGroup(db, null));
    const zero = low.filter((entry) => entry.qty === 0).length;
    assert.ok(zero > 20, `一点没有的 ${zero} 样`);
    for (const plan of [[1, null], [zero - 1, 2, null], [Math.floor(zero / 2), null]]) {
      const joined = await sliceAll((offset, limit) => loadLowStockGroupSlice(db, null, offset, limit), plan, low.length, showKindFor(low), plan.join(','));
      assert.deepEqual(joined.map(entryFields), low.map(entryFields), plan.join(','));
    }
  });
});

describe('提醒明细页在 SQLite 里只挑这一组，和原来在 JS 里挑的一样', () => {
  for (const officeCount of [1, 3]) {
    it(`${officeCount} 个办公点：各办公点、各种提前天数、不同的今天，每一行逐项一样`, async () => {
      for (const seed of [1, 2, 3]) {
        const db = await randomDb(seed * 17 + officeCount, officeCount, '2026-11-18');
        for (const officeId of officeCount > 1 ? [null, 1, 2, 9] : [null, 1]) {
          for (const lead of LEAD_CASES) {
            const settings = { ...DEFAULT_SETTINGS, expiryLeadDays: lead };
            for (const today of ['2026-11-18', '2026-10-20', '2027-01-05']) {
              const label = `种子 ${seed} 办公点 ${officeId} 提前 ${lead} 天 今天 ${today}`;
              const products = await loadPlanProducts(db, officeId);
              const status = statusForDay(products, { ...settings, expiryEnabled: true, lowStockEnabled: true }, today);
              // 物品逐项（编号、大类、名称、单位、下限、提前天数、库存合计、搜索字段、剩几天、哪天过期、这一批多少）、先后顺序
              for (const group of ['expired', 'expiring'] as const) {
                const actual = await loadExpiryGroup(db, officeId, group, settings, today);
                assert.deepEqual(actual.map(entryFields), status[group].map(entryFields), `${label} ${group}`);
              }
              // 库存不足：SQL 给的顺序是名称、编号（同原来读物品的顺序），排好以后逐项一样
              const low = await loadLowStockGroup(db, officeId);
              assert.deepEqual(low.map(entryFields), status.lowStock.map(entryFields), `${label} 库存不足（排序前）`);
              // 页面上显示的每一行（标题、说明、标签、跳转、搜索文字）
              for (const group of GROUPS) {
                assert.deepEqual(
                  await groupPageInSql(db, officeId, group, settings, today),
                  await groupPageInJs(db, officeId, group, settings, today),
                  `${label} ${group} 页面`,
                );
              }
            }
          }
        }
      }
    });
  }

  it('明细页读的（今天是真的今天）：先画的第一段是整组的前几十行，整组分段接着读完和原来一样，条数和提醒首页的数字一样，搜索结果一样', async () => {
    const today = todayStr();
    // 1500 样物品：已过期、库存不足都有好几百样，整组要接着读好几段
    const db = await randomDb(99, 3, today, 1500);
    let longest = 0;
    for (const officeId of [null, 2]) {
      const summary = await loadReminderSummary(db, officeId, DEFAULT_SETTINGS, false);
      for (const group of GROUPS) {
        clearPageReads();
        const open = { officeId, group, homeScene: false, showOffice: officeId === null };
        const first = await readReminderGroupFirst(db, open);
        const whole = await readReminderGroup(db, open);
        const expected = await groupPageInJs(db, officeId, group, DEFAULT_SETTINGS, today);
        const label = `${officeId} ${group}`;
        assert.deepEqual(whole.items, expected.items, label);
        assert.equal(whole.complete, true, label);
        assert.equal(whole.total, expected.items.length, label);
        assert.equal(first.items.length, Math.min(50, expected.items.length), `${label} 第一段几行`);
        assert.deepEqual(first.items, expected.items.slice(0, first.items.length), `${label} 第一段`);
        assert.equal(first.total, expected.items.length, `${label} 第一段带的整组几样`);
        assert.equal(first.complete, expected.items.length <= 50, label);
        assert.equal(first.total, summary[group].count, `${label} 和首页的数一样`);
        assert.equal(whole.items.length, summary[group].count, `${label} 和首页的数一样`);
        longest = Math.max(longest, whole.items.length);
        for (const query of ['apple', '饮料', '仓库', ' 69', 'zz', '没有这个']) {
          assert.deepEqual(filterReminderItems(whole.items, query), filterReminderItems(expected.items, query), `${group} 搜「${query}」`);
        }
      }
    }
    assert.ok(longest > 50 + 500, `最长的一组 ${longest} 样，要接着读不止一段`);
  });

  it('按下时读第一段，打开时能直接拿；整组读过、数据没变过的，按下以后打开时直接拿整组；改过数据以后整组重读', async () => {
    const db = await randomDb(98, 3, todayStr(), 600);
    clearPageReads();
    const open = { officeId: null, group: 'expired' as const, homeScene: false, showOffice: true };
    prefetchReminderGroup(db, open);
    const first = await readReminderGroupFirst(db, open);
    assert.equal(peekReminderGroup(db, open), first);
    assert.ok(!first.complete && first.items.length === 50, `第一段 ${first.items.length} 行`);
    const whole = await readReminderGroup(db, open);
    assert.ok(whole.complete && whole.items.length > 50);
    assert.equal(await readReminderGroup(db, open), whole, '数据没变过：整组用上次那一份');
    prefetchReminderGroup(db, open);
    await readReminderGroupFirst(db, open);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(peekReminderGroup(db, open), whole, '按下以后打开：直接拿整组');
    await db.runAsync("UPDATE stock_product SET name = name || '新' WHERE id IN (SELECT product_id FROM stock_batch LIMIT 1)");
    const again = await readReminderGroup(db, open);
    assert.notEqual(again, whole, '改过数据：整组重读');
    assert.equal(again.items.length, whole.items.length);
  });

  it('回到首页数据没变过：首页的数用上次读的；改过数据以后重读，和直接算的一样', async () => {
    const db = await randomDb(97, 3, todayStr());
    clearPageReads();
    const first = await readReminderSummary(db, null, DEFAULT_SETTINGS, false);
    assert.equal(await readReminderSummary(db, null, DEFAULT_SETTINGS, false), first, '没变过：用上次那一份');
    assert.deepEqual(first, await loadReminderSummary(db, null, DEFAULT_SETTINGS, false));
    assert.notEqual(await readReminderSummary(db, 2, DEFAULT_SETTINGS, false), first, '换了办公点各读各的');
    assert.notEqual(await readReminderSummary(db, null, DEFAULT_SETTINGS, true), first, '家用场景（带保修）各读各的');
    await db.runAsync('DELETE FROM stock_batch WHERE id IN (SELECT id FROM stock_batch ORDER BY id LIMIT 30)');
    const again = await readReminderSummary(db, null, DEFAULT_SETTINGS, false);
    assert.notEqual(again, first, '改过数据：重读');
    assert.deepEqual(again, await loadReminderSummary(db, null, DEFAULT_SETTINGS, false));
  });

  it('首页的数和「现在」有关的只有今天、下次提醒从哪天找起：这两样一样时算出来一模一样', async () => {
    const db = await randomDb(96, 3, '2026-11-18');
    for (const [hour, minute] of [[9, 0], [0, 0], [23, 59], [12, 30]]) {
      const settings = { ...DEFAULT_SETTINGS, reminderHour: hour, reminderMinute: minute };
      const times = [0, 1, 5, 9, 12, 18, 23].flatMap((at) => [new Date(2026, 10, 18, at, 0, 0), new Date(2026, 10, 18, at, 59, 59)]);
      times.push(new Date(2026, 10, 18, hour, minute, 0), new Date(2026, 10, 18, hour, minute, 1), new Date(2026, 10, 19, 1, 0, 0));
      for (const warranty of [false, true]) {
        const byKey = new Map<string, Awaited<ReturnType<typeof loadReminderSummary>>>();
        for (const now of times) {
          const key = reminderSummaryTimeKey(settings, now);
          const summary = await loadReminderSummary(db, null, settings, warranty, now);
          const seen = byKey.get(key);
          if (seen) assert.deepEqual(summary, seen, `${hour}:${minute} ${now.toString()}`);
          else byKey.set(key, summary);
        }
        assert.ok(byKey.size >= 2, `${hour}:${minute} 至少两种`);
      }
    }
  });

  it('什么都没有的库：各组都是空的', async () => {
    const db = await openDb();
    for (const group of GROUPS) {
      clearPageReads();
      const empty = { items: [], total: 0, complete: true, today: todayStr(), showKind: false };
      assert.deepEqual(await readReminderGroupFirst(db, { officeId: null, group, homeScene: false, showOffice: false }), empty);
      assert.deepEqual(await readReminderGroup(db, { officeId: null, group, homeScene: false, showOffice: false }), empty);
    }
  });
});
