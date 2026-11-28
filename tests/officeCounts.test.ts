import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { createDevice, deleteDevice, listDevices, type DeviceInput } from '../src/db/devices';
import { countItemsByOffice, type ItemCounts } from '../src/db/officeCounts';
import { createOffice } from '../src/db/offices';
import { createProduct, deleteProduct, listProducts, type StockProductInput } from '../src/db/stock';
import { openDb } from './helpers/memoryDb';

/**
 * 导入导出页的各办公点种数改成在库里数（db/officeCounts.ts）。这里留着原来的数法（把全部物品、设备读出来按办公点数），
 * 同样的数据两种数法结果要一样。
 */

/** 原来 BackupManager 里的数法 */
async function countBefore(db: SQLiteDatabase): Promise<Record<number, ItemCounts>> {
  const [products, devices] = await Promise.all([listProducts(db), listDevices(db)]);
  const officeCounts: Record<number, ItemCounts> = {};
  const bump = (officeId: number, key: keyof ItemCounts) => {
    officeCounts[officeId] = { ...(officeCounts[officeId] ?? { food: 0, daily: 0, devices: 0 }) };
    officeCounts[officeId][key] += 1;
  };
  for (const product of products) bump(product.officeId, product.kind);
  for (const device of devices) bump(device.officeId, 'devices');
  return officeCounts;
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
    quantity: 2,
    note: null,
    purchaseDate: null,
    warrantyUntil: null,
    invoiceNo: null,
    accessories: [],
    ...overrides,
  };
}

describe('导入导出页：各办公点的种数', () => {
  it('空库：没有办公点有东西，两种数法都是空的', async () => {
    const db = await openDb();
    assert.deepEqual(await countItemsByOffice(db), {});
    assert.deepEqual(await countItemsByOffice(db), await countBefore(db));
  });

  it('几个办公点、两种物品（有库存、没库存的都算）、设备（数量多台的算一种），删掉的不算：和原来的数法一样', async () => {
    const db = await openDb();
    const office2 = await createOffice(db, '上海');
    const office3 = await createOffice(db, '广州');
    const kinds = ['food', 'daily'] as const;
    const productIds: number[] = [];
    for (let index = 0; index < 23; index++) {
      productIds.push(
        await createProduct(
          db,
          product({ officeId: [1, office2, 1, office3][index % 4], kind: kinds[index % 3 === 0 ? 1 : 0], name: `物品${index}` }),
          index % 2 === 0 ? { quantity: 1 + index, expiryDate: null } : null,
        ),
      );
    }
    const deviceIds: number[] = [];
    for (let index = 0; index < 9; index++) {
      deviceIds.push(await createDevice(db, device({ officeId: index % 3 === 0 ? office3 : 1, name: `设备${index}`, quantity: 1 + index })));
    }
    await deleteProduct(db, productIds[4]);
    await deleteDevice(db, deviceIds[0]);
    // 一个没有东西的办公点
    await createOffice(db, '深圳');

    const counts = await countItemsByOffice(db);
    assert.deepEqual(counts, await countBefore(db));
    // 抽查：数字是对的，没有东西的办公点不在里面（页面上按 0 算）
    const total = Object.values(counts).reduce((sum, item) => sum + item.food + item.daily + item.devices, 0);
    assert.equal(total, 22 + 8);
    assert.equal(Object.keys(counts).length, 3);
  });
});
