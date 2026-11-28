/**
 * 打开页面提速（这一轮）：
 * - 提醒明细页（lib/reminderGroupOpen.ts）：首页按下某一组时读好的，打开时能直接拿；数据没变再打开用上次那一份（同一个对象，不重画）；
 *   记一笔以后一定重读、条数是新的；
 * - 物品详情（lib/stockDetailOpen.ts）：手指碰到一行时读好的，打开时能直接拿；数据没变再打开用上次那一份；
 *   改了批次以后一定重读；滑列表时碰到很多行，只留最近几样；
 * - 标签页切回来（lib/sameDataRead.ts）：数据没变、日期没变就给回同一份，不再读库；数据变了、日期变了一定重读；网页版（查不了版本）每次都读。
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { todayStr, addDays } from '../src/lib/dates';
import { clearPageReads } from '../src/lib/pageReads';
import { peekReminderGroup, prefetchReminderGroup, readReminderGroup, type ReminderGroupOpen } from '../src/lib/reminderGroupOpen';
import { keepWhileUnchanged } from '../src/lib/sameDataRead';
import { peekStockDetail, prefetchStockDetail, readStockDetail } from '../src/lib/stockDetailOpen';
import { openDb } from './helpers/memoryDb';

/** 等已经开始的读（prefetch 不返回 promise）做完 */
async function settle(): Promise<void> {
  for (let index = 0; index < 10; index++) await new Promise((resolve) => setImmediate(resolve));
}

/** 包一层，数着跑过的读语句（SQL 里含 pattern 的） */
function countingDb(db: SQLiteDatabase, pattern: string): { db: SQLiteDatabase; count: () => number } {
  let count = 0;
  const wrapped = Object.create(db) as SQLiteDatabase;
  for (const method of ['getAllAsync', 'getFirstAsync'] as const) {
    const original = db[method].bind(db) as (sql: string, params?: unknown) => Promise<unknown>;
    (wrapped as unknown as Record<string, unknown>)[method] = (sql: string, params?: unknown) => {
      if (sql.includes(pattern)) count++;
      return original(sql, params);
    };
  }
  return { db: wrapped, count: () => count };
}

async function addProduct(db: SQLiteDatabase, name: string, batches: { quantity: number; expiry: string | null }[], threshold: number | null = null): Promise<number> {
  const result = await db.runAsync(
    `INSERT INTO stock_product (kind, name, unit, low_stock_threshold, created_at, updated_at, office_id)
     VALUES ('food', ?, '瓶', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1)`,
    [name, threshold],
  );
  for (const batch of batches) {
    await db.runAsync(`INSERT INTO stock_batch (product_id, quantity, expiry_date, added_on) VALUES (?, ?, ?, '2026-09-01')`, [
      result.lastInsertRowId,
      batch.quantity,
      batch.expiry,
    ]);
  }
  return result.lastInsertRowId;
}

/** 办公场景、看全部办公点（只有一个办公点）时打开某一组 */
function officeGroup(group: ReminderGroupOpen['group'], officeId: number | null = null): ReminderGroupOpen {
  return { officeId, group, homeScene: false, showOffice: false };
}

afterEach(() => clearPageReads());

describe('提醒明细页：按下时读、数据没变用上次的', () => {
  it('按下时读好的打开时直接拿；没变过再打开是同一份；记一笔以后一定重读、条数是新的；别的办公点、别的组拿不到', async () => {
    const db = await openDb();
    const yesterday = addDays(todayStr(), -1);
    await addProduct(db, '牛奶', [{ quantity: 2, expiry: yesterday }]);
    await addProduct(db, '面包', [{ quantity: 1, expiry: addDays(todayStr(), -3) }]);
    assert.equal(peekReminderGroup(db, officeGroup('expired')), undefined);
    prefetchReminderGroup(db, officeGroup('expired'));
    await settle();
    const ready = peekReminderGroup(db, officeGroup('expired'));
    assert.ok(ready);
    assert.equal(ready.items.length, 2);
    assert.equal(ready.items.length, 2);
    // 页面打开后自己读、回到这一页再读：同一个对象（页面不重画）
    assert.equal(await readReminderGroup(db, officeGroup('expired')), ready);
    assert.equal(await readReminderGroup(db, officeGroup('expired')), ready);
    assert.equal(peekReminderGroup(db, officeGroup('expired', 1)), undefined);
    assert.equal(peekReminderGroup(db, officeGroup('expiring')), undefined);
    // 又过期了一样：一定重读
    await addProduct(db, '可乐', [{ quantity: 5, expiry: yesterday }]);
    const after = await readReminderGroup(db, officeGroup('expired'));
    assert.notEqual(after, ready);
    assert.equal(after.items.length, 3);
    assert.deepEqual(
      after.items.map((item) => item.title),
      ['面包', '可乐', '牛奶'],
    );
  });

  it('库存不足那一组也一样；改了设置（提前天数）以后快到期那一组重读', async () => {
    const db = await openDb();
    await addProduct(db, '纸巾', [{ quantity: 1, expiry: null }], 5);
    await addProduct(db, '酸奶', [{ quantity: 1, expiry: addDays(todayStr(), 10) }]);
    const low = await readReminderGroup(db, officeGroup('lowStock'));
    assert.equal(low.items.length, 1);
    assert.equal(await readReminderGroup(db, officeGroup('lowStock')), low);
    const expiring = await readReminderGroup(db, officeGroup('expiring'));
    assert.equal(expiring.items.length, 0);
    await db.runAsync(`INSERT INTO setting (key, value) VALUES ('expiryLeadDays', '14')`);
    const changed = await readReminderGroup(db, officeGroup('expiring'));
    assert.equal(changed.items.length, 1);
  });
});

describe('物品详情：碰到一行时读、数据没变用上次的', () => {
  it('碰到时读好的打开时直接拿；没变过再打开是同一份、不再读库；改了批次以后一定重读', async () => {
    const base = await openDb();
    const id = await addProduct(base, '牛奶', [
      { quantity: 2, expiry: '2026-12-01' },
      { quantity: 3, expiry: null },
    ]);
    const { db, count } = countingDb(base, 'FROM stock_product p WHERE p.id = ?');
    assert.equal(peekStockDetail(db, id), undefined);
    prefetchStockDetail(db, id);
    await settle();
    const ready = peekStockDetail(db, id);
    assert.ok(ready);
    assert.equal(ready.product?.name, '牛奶');
    assert.equal(ready.batches.length, 2);
    assert.equal(count(), 1);
    assert.equal(await readStockDetail(db, id), ready);
    assert.equal(await readStockDetail(db, id), ready);
    assert.equal(count(), 1, '没变过不再读');
    await base.runAsync('UPDATE stock_batch SET quantity = 0 WHERE expiry_date IS NULL');
    const after = await readStockDetail(db, id);
    assert.notEqual(after, ready);
    assert.equal(after.batches.length, 1);
    assert.equal(count(), 2);
  });

  it('不存在的物品照样能读（页面显示找不到）', async () => {
    const db = await openDb();
    assert.equal((await readStockDetail(db, 999)).product, null);
  });

  it('滑列表时碰到很多行：只留最近 4 样，更早的打开时自己读', async () => {
    const db = await openDb();
    const ids: number[] = [];
    for (let index = 0; index < 6; index++) ids.push(await addProduct(db, `物品${index}`, [{ quantity: 1, expiry: null }]));
    for (const id of ids) prefetchStockDetail(db, id);
    await settle();
    assert.equal(peekStockDetail(db, ids[0]), undefined);
    assert.equal(peekStockDetail(db, ids[1]), undefined);
    for (const id of ids.slice(2)) assert.ok(peekStockDetail(db, id));
  });
});

describe('标签页切回来：数据没变就给回上次那一份', () => {
  function counted() {
    let calls = 0;
    return {
      load: async () => ({ call: ++calls }),
      get calls() {
        return calls;
      },
    };
  }

  it('没变过、日期一样：同一个对象，不再读；日期变了、数据变了一定重读', async () => {
    const db = await openDb();
    const reads = counted();
    const read = keepWhileUnchanged(db, reads.load);
    const first = await read('2026-11-28');
    assert.equal(await read('2026-11-28'), first);
    assert.equal(reads.calls, 1);
    const nextDay = await read('2026-11-29');
    assert.notEqual(nextDay, first);
    assert.equal(reads.calls, 2);
    await db.runAsync(`INSERT INTO setting (key, value) VALUES ('x', '1')`);
    const changed = await read('2026-11-29');
    assert.notEqual(changed, nextDay);
    assert.equal(await read('2026-11-29'), changed);
    assert.equal(reads.calls, 3);
  });

  it('各个读法各记各的；查不了版本的（网页版的占位对象）每次都读', async () => {
    const db = await openDb();
    const reads = counted();
    const food = keepWhileUnchanged(db, reads.load);
    const daily = keepWhileUnchanged(db, reads.load);
    await food();
    await daily();
    await food();
    await daily();
    assert.equal(reads.calls, 2);
    const web = keepWhileUnchanged({} as SQLiteDatabase, reads.load);
    await web();
    await web();
    assert.equal(reads.calls, 4);
  });
});
