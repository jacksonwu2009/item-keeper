/**
 * 开始盘点面板：选到的办公点已经有一次盘点没完成时显示的提示卡。
 * - 提示卡的标题、那一次的说明（开始时间 · 范围 · 已盘几样，范围和盘点页顶部一样写）；
 * - 查各办公点进行中的盘点（db 的 listOpenStocktakes）：手机本机库带开始时间、范围、已盘几样（网页版的在 stocktakeScopeWeb.test.ts）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createOffice } from '../src/db/offices';
import { createProduct, type StockProductInput } from '../src/db/stock';
import {
  cancelStocktake,
  finishStocktake,
  listOpenStocktakes,
  listStocktakeItems,
  recordCount,
  startStocktake,
} from '../src/db/stocktake';
import { describeOpenStocktake, openStocktakeTitle } from '../src/lib/stocktakeScope';
import { openDb } from './helpers/memoryDb';

function product(officeId: number, overrides: Partial<StockProductInput>): StockProductInput {
  return {
    officeId,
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

/** 本地时间 2026-11-29 13:57 的 ISO 串（formatDateTime 按手机本地时间显示） */
const STARTED_AT = new Date(2026, 10, 29, 13, 57).toISOString();
const NOW = new Date(2026, 10, 30, 9, 0);

describe('开始盘点面板的提示卡：写法', () => {
  it('标题：几个办公点时带办公点名；只有一个办公点时不写名字', () => {
    assert.equal(openStocktakeTitle('广州'), '广州有一次盘点还没完成');
    assert.equal(openStocktakeTitle(null), '有一次盘点还没完成');
  });

  it('说明：开始时间 · 盘哪些 · 挑的分类 · 挑的位置 · 已盘几样；没挑分类、位置时不写这两项', () => {
    const base = {
      startedAt: STARTED_AT,
      kinds: ['food', 'daily'] as const,
      categories: null,
      locations: null,
      summary: { counted: 37, total: 9000 },
    };
    assert.equal(describeOpenStocktake(base, NOW), '11月29日 13:57 开始 · 食品、日用品 · 已\u2060盘\u00A037\u00A0/\u00A09000');
    assert.equal(
      describeOpenStocktake(
        {
          ...base,
          kinds: ['food', 'devices'],
          categories: [
            { kind: 'food', category: '零食' },
            { kind: 'food', category: null },
          ],
          locations: ['仓库', '茶水间', 'A 区', null],
          summary: { counted: 0, total: 12 },
        },
        NOW,
      ),
      '11月29日 13:57 开始 · 食品、设备 · 零食、没选分类 · 仓库、茶水间、A 区等 4 处 · 已\u2060盘\u00A00\u00A0/\u00A012',
    );
    // 不是今年开始的带上年份（和盘点页顶部一样）
    assert.equal(describeOpenStocktake(base, new Date(2027, 0, 2)), '2026年11月29日 13:57 开始 · 食品、日用品 · 已\u2060盘\u00A037\u00A0/\u00A09000');
  });
});

describe('开始盘点面板的提示卡：手机本机库查进行中的盘点', () => {
  it('列出所有办公点进行中的盘点，带开始时间、范围、已盘几样；完成、放弃的不算', async () => {
    const db = await openDb();
    const guangzhou = await createOffice(db, '广州');
    const shanghai = await createOffice(db, '上海');
    await createProduct(db, product(1, { name: '薯片', category: '零食', location: '茶水间' }), { quantity: 3, expiryDate: null });
    await createProduct(db, product(guangzhou, { name: '咖啡', category: '饮料', location: '仓库' }), { quantity: 2, expiryDate: null });
    await createProduct(db, product(guangzhou, { name: '茶包', category: '饮料', location: '仓库' }), { quantity: 5, expiryDate: null });
    await createProduct(db, product(guangzhou, { name: '抽纸', kind: 'daily', location: '仓库' }), { quantity: 1, expiryDate: null });
    await createProduct(db, product(shanghai, { name: '饼干' }), { quantity: 1, expiryDate: null });

    assert.deepEqual(await listOpenStocktakes(db), []);

    // 广州：挑了分类和位置，盘了一样
    const inGuangzhou = await startStocktake(db, guangzhou, ['food', 'daily'], {
      categories: [{ kind: 'food', category: '饮料' }],
      locations: ['仓库'],
    });
    const [coffee] = await listStocktakeItems(db, inGuangzhou);
    await recordCount(db, coffee.id, 2);
    // 默认办公点：一次放弃了、一次完成了，都不算
    await cancelStocktake(db, await startStocktake(db, 1, ['food']));
    const done = await startStocktake(db, 1, ['food']);
    await recordCount(db, (await listStocktakeItems(db, done))[0].id, 3);
    await finishStocktake(db, done);
    // 上海：进行中，一样都没盘
    const inShanghai = await startStocktake(db, shanghai, ['food']);

    const open = await listOpenStocktakes(db);
    assert.deepEqual(
      open.map((entry) => [entry.id, entry.officeId, entry.officeName, entry.status, entry.summary.counted, entry.summary.total]).sort(),
      [
        [inGuangzhou, guangzhou, '广州', 'open', 1, 3],
        [inShanghai, shanghai, '上海', 'open', 0, 1],
      ].sort(),
    );
    const gz = open.find((entry) => entry.id === inGuangzhou);
    assert.ok(gz);
    assert.deepEqual(gz.kinds, ['food', 'daily']);
    assert.deepEqual(gz.categories, [{ kind: 'food', category: '饮料' }]);
    assert.deepEqual(gz.locations, ['仓库']);
    assert.match(describeOpenStocktake(gz), /^\S+ \d\d:\d\d 开始 · 食品、日用品 · 饮料 · 仓库 · 已\u2060盘\u00A01\u00A0\/\u00A03$/);

    // 放弃之后就不在里面了
    await cancelStocktake(db, inGuangzhou);
    assert.deepEqual((await listOpenStocktakes(db)).map((entry) => entry.id), [inShanghai]);
  });
});
