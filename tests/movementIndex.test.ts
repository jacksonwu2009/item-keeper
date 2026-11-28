/**
 * 物品详情读的「最近一次入库」「最近一次进价」（db/stock.ts 的 getLastStockIn、getLastPurchasePrice）：查询计划要用按物品的索引
 * （ix_stock_movement_product），不能用 (type, happened_at) 那条索引从最近的入库往前逐条翻（大库里一样物品要翻几万条）。
 * App 带的 SQLite（expo-sqlite 自带 3.53.3）和测试用的 node 自带 SQLite（3.53.x）都会挑按物品的索引，所以没加 INDEXED BY；
 * 鸿蒙版用系统自带的旧版本 SQLite，会挑错，那边加了。这里守住：以后加索引、改语句让 SQLite 挑错了，这个测试会失败。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { getLastPurchasePrice, getLastStockIn } from '../src/db/stock';
import { openDb } from './helpers/memoryDb';

/** 固定种子的伪随机数，失败时能复现 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

async function randomDb(seed: number): Promise<{ db: SQLiteDatabase; products: number[] }> {
  const db = await openDb();
  const random = seeded(seed);
  const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  const products: number[] = [];
  for (let index = 0; index < 12; index++) {
    const result = await db.runAsync(
      `INSERT INTO stock_product (kind, name, unit, created_at, updated_at, office_id)
       VALUES ('food', ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1)`,
      [`物品${index}`, pick(['瓶', '箱'])],
    );
    products.push(result.lastInsertRowId);
  }
  // 时刻只取少数几个：同一时刻的几条（按编号定先后）也会出现
  const times = Array.from({ length: 8 }, (_, day) => `2026-11-${String(10 + day).padStart(2, '0')}T08:00:00.000Z`);
  for (let index = 0; index < 400; index++) {
    const type = pick(['in', 'in', 'out', 'adjust'] as const);
    const delta = type === 'out' ? -1 : pick([1, 2, 5, -1, 0.5]);
    const priced = random() < 0.5;
    await db.runAsync(
      `INSERT INTO stock_movement (product_id, type, delta, happened_at, input_qty, input_unit, unit_price, total_price)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        pick(products),
        type,
        delta,
        pick(times),
        random() < 0.3 ? 2 : null,
        random() < 0.3 ? '箱' : null,
        priced && random() < 0.7 ? pick([3.5, 12, 0.8]) : null,
        priced && random() < 0.5 ? pick([20, 7.25]) : null,
      ],
    );
  }
  return { db, products: [...products, 9999] };
}

describe('最近一次入库、最近一次进价按物品的索引查', () => {
  it('两条语句的查询计划用的都是按物品的索引', async () => {
    const { db } = await randomDb(9);
    // 记下这两个函数真正执行的语句和参数，再看它们的查询计划
    const executed: { sql: string; params: unknown }[] = [];
    const recording = Object.create(db) as SQLiteDatabase;
    (recording as unknown as Record<string, unknown>).getFirstAsync = (sql: string, params?: unknown) => {
      executed.push({ sql, params });
      return db.getFirstAsync(sql, params as never);
    };
    await getLastStockIn(recording, 1);
    await getLastPurchasePrice(recording, 1);
    assert.equal(executed.length, 2);
    for (const { sql, params } of executed) {
      const plan = await db.getAllAsync<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params as never);
      assert.ok(plan.some((row) => row.detail.includes('ix_stock_movement_product')), JSON.stringify(plan));
      assert.ok(!plan.some((row) => row.detail.includes('ix_stock_movement_type_time')), JSON.stringify(plan));
    }
  });
});
