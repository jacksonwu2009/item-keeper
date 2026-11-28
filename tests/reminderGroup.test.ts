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
import { loadExpiryGroup, loadLowStockGroup } from '../src/db/reminderGroup';
import { loadReminderSummary } from '../src/db/reminderSummary';
import { DEFAULT_SETTINGS, type AppSettings } from '../src/db/settings';
import { addDays, todayStr } from '../src/lib/dates';
import { stockSearchText } from '../src/lib/listSearch';
import { clearPageReads } from '../src/lib/pageReads';
import { readReminderGroup, type ReminderItem } from '../src/lib/reminderGroupOpen';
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
async function randomDb(seed: number, officeCount: number, baseDay: string): Promise<SQLiteDatabase> {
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
  for (let index = 0; index < 200; index++) {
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

/** 一组物品拼成页面上的行（和原来 app/reminders/[group].tsx 的 reminderItems 一样） */
function itemsOf(group: 'expired' | 'expiring' | 'lowStock', expiry: ExpiryEntry[], low: LowStockEntry[], today: string): GroupPage {
  if (group === 'lowStock') {
    const showKind = showKindFor(low);
    return {
      items: low.map((entry) => {
        const text = lowStockRowText(entry, showKind);
        return {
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
  const showKind = showKindFor(expiry);
  return {
    items: expiry.map((entry) => {
      const text = expiryRowText(entry, today, showKind);
      return {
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

  it('明细页读的（今天是真的今天）和原来一样，条数和提醒首页的数字一样，搜索结果一样', async () => {
    const today = todayStr();
    const db = await randomDb(99, 3, today);
    for (const officeId of [null, 2]) {
      const summary = await loadReminderSummary(db, officeId, DEFAULT_SETTINGS, false);
      for (const group of GROUPS) {
        clearPageReads();
        const page = await readReminderGroup(db, { officeId, group, homeScene: false, showOffice: officeId === null });
        const expected = await groupPageInJs(db, officeId, group, DEFAULT_SETTINGS, today);
        assert.deepEqual(page, expected, `${officeId} ${group}`);
        assert.equal(page.items.length, summary[group].count, `${officeId} ${group} 和首页的数一样`);
        for (const query of ['apple', '饮料', '仓库', ' 69', 'zz', '没有这个']) {
          assert.deepEqual(filterReminderItems(page.items, query), filterReminderItems(expected.items, query), `${group} 搜「${query}」`);
        }
      }
    }
  });

  it('随机数据真的覆盖到了：各组都有不少样、名称带办公点、同一天过期的几批取编号最小的那一批', async () => {
    const db = await randomDb(51, 3, '2026-11-18');
    const settings = DEFAULT_SETTINGS;
    const expired = await loadExpiryGroup(db, null, 'expired', settings, '2026-11-18');
    const expiring = await loadExpiryGroup(db, null, 'expiring', settings, '2026-11-18');
    const low = await loadLowStockGroup(db, null);
    assert.ok(expired.length > 20 && expiring.length > 5 && low.length > 20, `${expired.length} ${expiring.length} ${low.length}`);
    assert.ok(expired.every((entry) => entry.name.includes('·')));
    assert.ok(showKindFor(expired) && showKindFor(low));
    // 有物品同一天过期的有库存批次不止一批，而且数量不一样（这时取哪一批要对）
    const rows = await db.getAllAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM (
         SELECT product_id, expiry_date FROM stock_batch WHERE quantity > 0 AND expiry_date <> ''
          GROUP BY product_id, expiry_date HAVING COUNT(*) > 1 AND MIN(quantity) <> MAX(quantity))`,
    );
    assert.ok(rows[0].count > 3);
  });

  it('什么都没有的库：各组都是空的', async () => {
    const db = await openDb();
    for (const group of GROUPS) {
      clearPageReads();
      assert.deepEqual(await readReminderGroup(db, { officeId: null, group, homeScene: false, showOffice: false }), { items: [] });
    }
  });
});
