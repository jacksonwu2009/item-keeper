import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { createDevice, type DeviceInput } from '../src/db/devices';
import { createOffice } from '../src/db/offices';
import { createProduct, stockIn, type StockProductInput } from '../src/db/stock';
import { getOpenStocktake, listStocktakeItems, startStocktake } from '../src/db/stocktake';
import { parseKinds, serializeKinds, type StocktakeKind } from '../src/lib/stocktake';
import { currentTerms } from '../src/lib/terms';
import { openDb, plain } from './helpers/memoryDb';

/**
 * 开始盘点改成用 INSERT … SELECT 一次建好盘点项（db/stocktake.ts 的 startStocktake）。
 * 这里留着改之前的写法（把物品、设备读出来逐行插入），同样的数据各建一次，逐项比对：
 * 盘点单、盘点项的每一列（id、顺序、名称、单位）都一样，读出来的列表也一样。
 */

/** 改之前的开始盘点（照搬原来的代码） */
async function startStocktakeBefore(db: SQLiteDatabase, officeId: number, kinds: readonly StocktakeKind[]): Promise<number> {
  const selected = parseKinds(serializeKinds(kinds));
  if (!selected.length) throw new Error('请至少选一个分类');
  if (await getOpenStocktake(db, officeId)) throw new Error(`这个${currentTerms().place}有一次盘点还没完成，先完成或放弃它`);

  const productKinds = selected.filter((kind): kind is 'food' | 'daily' => kind !== 'devices');
  const products = productKinds.length
    ? await db.getAllAsync<{ id: number; kind: 'food' | 'daily'; name: string; unit: string }>(
        `SELECT id, kind, name, unit FROM stock_product
          WHERE office_id = ? AND kind IN (${productKinds.map(() => '?').join(', ')})
          ORDER BY id`,
        [officeId, ...productKinds],
      )
    : [];
  const devices = selected.includes('devices')
    ? await db.getAllAsync<{ id: number; name: string; model: string | null }>(
        'SELECT id, name, model FROM device WHERE office_id = ? ORDER BY id',
        [officeId],
      )
    : [];
  if (!products.length && !devices.length) throw new Error('所选分类里还没有东西，不用盘');

  let stocktakeId = 0;
  await db.withTransactionAsync(async () => {
    const result = await db.runAsync(
      "INSERT INTO stocktake (office_id, kinds, status, started_at) VALUES (?, ?, 'open', ?)",
      [officeId, serializeKinds(selected), new Date().toISOString()],
    );
    stocktakeId = result.lastInsertRowId;
    for (const product of products) {
      await db.runAsync(
        "INSERT INTO stocktake_item (stocktake_id, item_type, item_id, kind, name, unit) VALUES (?, 'product', ?, ?, ?, ?)",
        [stocktakeId, product.id, product.kind, product.name, product.unit],
      );
    }
    for (const device of devices) {
      await db.runAsync(
        "INSERT INTO stocktake_item (stocktake_id, item_type, item_id, kind, name, unit) VALUES (?, 'device', ?, 'devices', ?, '件')",
        [stocktakeId, device.id, device.model ? `${device.name}（${device.model}）` : device.name],
      );
    }
  });
  return stocktakeId;
}

/** 固定种子的随机数（每次跑出来的数据一样） */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

function product(overrides: Partial<StockProductInput>): StockProductInput {
  return {
    officeId: 1,
    kind: 'food',
    barcode: null,
    name: '可乐',
    category: null,
    spec: null,
    unit: '瓶',
    location: null,
    lowStockThreshold: null,
    expiryLeadDays: null,
    note: null,
    packs: [],
    ...overrides,
  };
}

function device(overrides: Partial<DeviceInput>): DeviceInput {
  return {
    officeId: 1,
    category: '显示器',
    name: '显示器',
    model: null,
    serialNo: null,
    quantity: 1,
    note: null,
    purchaseDate: null,
    warrantyUntil: null,
    invoiceNo: null,
    accessories: [],
    ...overrides,
  };
}

const EXPIRIES = [null, '2026-12-01', '2027-01-15', '2027-03-01'];
const UNITS = ['瓶', '袋', '盒', '件'];
const MODELS = [null, '', 'P2422H', 'M3 Pro'];

/** 两个地点、两种物品（有的有库存、有的没有），有删掉的物品（id 不连续），设备型号有空、空字符串、有值的 */
async function buildFixture(): Promise<{ db: SQLiteDatabase; office2: number }> {
  const db = await openDb();
  const office2 = await createOffice(db, '上海');
  const random = seededRandom(20261128);
  for (let index = 0; index < 80; index++) {
    const id = await createProduct(
      db,
      product({
        officeId: random() < 0.7 ? 1 : office2,
        kind: random() < 0.5 ? 'food' : 'daily',
        // 名称故意不按 id 的顺序
        name: `物品${String(97 - index).padStart(3, '0')}`,
        unit: UNITS[Math.floor(random() * UNITS.length)],
      }),
      null,
    );
    const batchCount = Math.floor(random() * 3);
    for (let batch = 0; batch < batchCount; batch++) {
      await stockIn(db, id, { quantity: 1 + Math.floor(random() * 20), expiryDate: EXPIRIES[Math.floor(random() * EXPIRIES.length)] });
    }
  }
  await db.runAsync('DELETE FROM stock_product WHERE id % 11 = 5');
  for (let index = 0; index < 12; index++) {
    await createDevice(
      db,
      device({ officeId: index % 3 === 0 ? office2 : 1, name: `设备${12 - index}`, model: MODELS[index % MODELS.length], quantity: 1 + index }),
    );
  }
  return { db, office2 };
}

async function snapshot(db: SQLiteDatabase): Promise<{ stocktake: unknown[]; items: Record<string, unknown>[] }> {
  return {
    // 开始时间每次不一样，不比
    stocktake: await db.getAllAsync('SELECT id, office_id, kinds, status, finished_at, note FROM stocktake ORDER BY id'),
    items: await db.getAllAsync('SELECT * FROM stocktake_item ORDER BY id'),
  };
}

const KIND_CHOICES: StocktakeKind[][] = [
  ['food', 'daily', 'devices'],
  ['food'],
  ['daily'],
  ['devices'],
  ['food', 'devices'],
  ['daily', 'devices'],
  ['food', 'daily'],
];

describe('开始盘点：一次建好和原来逐行写的逐项一样', () => {
  for (const kinds of KIND_CHOICES) {
    for (const officeChoice of ['默认地点', '上海'] as const) {
      it(`${officeChoice}，盘 ${kinds.join('、')}`, async () => {
        const before = await buildFixture();
        const after = await buildFixture();
        const officeBefore = officeChoice === '上海' ? before.office2 : 1;
        const officeAfter = officeChoice === '上海' ? after.office2 : 1;
        const idBefore = await startStocktakeBefore(before.db, officeBefore, kinds);
        const idAfter = await startStocktake(after.db, officeAfter, kinds);
        assert.equal(idAfter, idBefore);
        const expected = await snapshot(before.db);
        assert.ok(expected.items.length > 0);
        assert.deepEqual(await snapshot(after.db), expected);
        if (kinds.includes('devices')) {
          assert.ok(expected.items.some((item) => item.item_type === 'device' && String(item.name).includes('（')));
          assert.ok(expected.items.some((item) => item.item_type === 'device' && !String(item.name).includes('（')));
        }
        // 页面上读出来的也一样
        assert.deepEqual(plain(await listStocktakeItems(after.db, idAfter)), plain(await listStocktakeItems(before.db, idBefore)));
      });
    }
  }

  it('库里已经有别的盘点单（盘点项的 id 不从 1 开始）时也一样', async () => {
    const before = await buildFixture();
    const after = await buildFixture();
    await startStocktakeBefore(before.db, before.office2, ['food', 'daily', 'devices']);
    await startStocktake(after.db, after.office2, ['food', 'daily', 'devices']);
    const idBefore = await startStocktakeBefore(before.db, 1, ['food', 'daily', 'devices']);
    const idAfter = await startStocktake(after.db, 1, ['food', 'daily', 'devices']);
    assert.equal(idAfter, idBefore);
    assert.deepEqual(await snapshot(after.db), await snapshot(before.db));
  });

  it('拦下的情况和原来一样：没选分类、已有进行中的、所选分类没东西', async () => {
    const before = await buildFixture();
    const after = await buildFixture();
    const emptyBefore = await createOffice(before.db, '广州');
    const emptyAfter = await createOffice(after.db, '广州');
    await startStocktakeBefore(before.db, 1, ['devices']);
    await startStocktake(after.db, 1, ['devices']);
    const cases: [number, number, StocktakeKind[]][] = [
      [1, 1, []],
      [1, 1, ['food']],
      [emptyBefore, emptyAfter, ['food', 'daily', 'devices']],
      [emptyBefore, emptyAfter, ['devices']],
    ];
    for (const [officeBefore, officeAfter, kinds] of cases) {
      const expected = await startStocktakeBefore(before.db, officeBefore, kinds).then(
        () => 'ok',
        (error: Error) => error.message,
      );
      const actual = await startStocktake(after.db, officeAfter, kinds).then(
        () => 'ok',
        (error: Error) => error.message,
      );
      assert.notEqual(expected, 'ok');
      assert.equal(actual, expected);
    }
    assert.deepEqual(await snapshot(after.db), await snapshot(before.db));
  });
});
