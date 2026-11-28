import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { migrateDbIfNeeded } from '../src/db/schema';
import { findProductByBarcode, listLocations } from '../src/db/stock';
import { openDb, openRawDb } from './helpers/memoryDb';

/**
 * v17：按条码找物品（看全部地点时）、物品资料里「位置」的建议，以前都要扫整张物品表，加了两个索引（db/schema.ts）。
 * 新装、从 v16 升级都要建好，查询要用上；数据不动。
 */

const V17_INDEXES = ['ix_stock_product_barcode', 'ix_stock_product_location'];

async function indexNames(db: SQLiteDatabase): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (${V17_INDEXES.map(() => '?').join(', ')}) ORDER BY name`,
    V17_INDEXES,
  );
  return rows.map((row) => row.name);
}

async function userVersion(db: SQLiteDatabase): Promise<number> {
  return (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? -1;
}

async function planOf(db: SQLiteDatabase, sql: string, params: (string | number)[]): Promise<string> {
  const rows = await db.getAllAsync<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params);
  return rows.map((row) => row.detail).join(' / ');
}

/** 两种读法的查询计划（语句和 db/stock.ts 里的一样） */
async function assertUsesIndexes(db: SQLiteDatabase): Promise<void> {
  assert.match(await planOf(db, 'SELECT p.id FROM stock_product p WHERE p.barcode = ? ORDER BY p.id', ['690']), /ix_stock_product_barcode/);
  assert.match(
    await planOf(db, 'SELECT location FROM stock_product WHERE location IS NOT NULL GROUP BY location ORDER BY MAX(updated_at) DESC LIMIT 12', []),
    /ix_stock_product_location/,
  );
}

describe('本机库 v17：按条码找物品、位置建议加索引', () => {
  it('新装：建到最新版本，两个索引都在，查询用得上', async () => {
    const db = await openDb();
    assert.equal(await userVersion(db), 17);
    assert.deepEqual(await indexNames(db), V17_INDEXES);
    await assertUsesIndexes(db);
  });

  it('从 v16 升级：补上索引，物品都在，按条码找、位置建议的结果不变', async () => {
    const db = openRawDb();
    await migrateDbIfNeeded(db);
    // 退回 v16 的样子：没有这两个索引
    for (const name of V17_INDEXES) await db.execAsync(`DROP INDEX ${name}`);
    await db.execAsync('PRAGMA user_version = 16');
    await db.runAsync(
      `INSERT INTO stock_product (office_id, kind, barcode, name, unit, location, created_at, updated_at) VALUES
         (1, 'food', '690', '矿泉水', '瓶', '储物柜', '2026-11-01', '2026-11-03'),
         (1, 'daily', NULL, '纸巾', '包', '仓库', '2026-11-01', '2026-11-02'),
         (1, 'daily', '691', '洗手液', '瓶', NULL, '2026-11-01', '2026-11-04')`,
    );
    const before = { barcode: await findProductByBarcode(db, '691'), locations: await listLocations(db) };
    assert.deepEqual(await indexNames(db), []);

    await migrateDbIfNeeded(db);
    assert.equal(await userVersion(db), 17);
    assert.deepEqual(await indexNames(db), V17_INDEXES);
    await assertUsesIndexes(db);
    const after = { barcode: await findProductByBarcode(db, '691'), locations: await listLocations(db) };
    assert.deepEqual(after, before);
    assert.equal(after.barcode?.name, '洗手液');
    assert.deepEqual(after.locations, ['储物柜', '仓库']);
  });

  it('索引已经在了、版本号还是 v16：再升一次不出错', async () => {
    const db = await openDb();
    await db.execAsync('PRAGMA user_version = 16');
    await migrateDbIfNeeded(db);
    assert.equal(await userVersion(db), 17);
    assert.deepEqual(await indexNames(db), V17_INDEXES);
  });
});
