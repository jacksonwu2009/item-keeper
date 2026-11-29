/**
 * 开始盘点挑分类、存放位置（lib/stocktakeScope、db/stocktake 的 startStocktake / countStocktakeScope）：
 * 挑选规则、存下来的规范化样子、计数和真正建出来的盘点项一样多、本机库 v18、盘点页里按分类和位置看。
 * 和联网版同名测试一样的用例（挑选规则两版一致）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { createDevice, type DeviceInput } from '../src/db/devices';
import { createOffice } from '../src/db/offices';
import { migrateDbIfNeeded } from '../src/db/schema';
import { createProduct, type StockProductInput } from '../src/db/stock';
import {
  cancelStocktake,
  countStocktakeScope,
  getStocktake,
  listStocktakeItems,
  listStocktakes,
  recordCount,
  scopeTextSql,
  startStocktake,
} from '../src/db/stocktake';
import { type StocktakeKind } from '../src/lib/stocktake';
import {
  categoryChoices,
  categoryKey,
  cleanScopeText,
  countPicked,
  describeCategories,
  describeLocations,
  describePickedCount,
  filterViewItems,
  groupViewItems,
  locationChoices,
  matchesPicks,
  normalizeCategories,
  normalizeLocations,
  NOTHING_PICKED,
  parseCategories,
  parseCategoryKey,
  parseLocations,
  serializePickList,
  viewCategoryGroups,
  viewLocationOptions,
  type StocktakePicks,
  type ViewItem,
} from '../src/lib/stocktakeScope';
import { openDb, openRawDb } from './helpers/memoryDb';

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

/** 物品：建好后直接改库里的分类、位置（表单会去空白，这里故意放带空白的、空串的） */
async function addProduct(db: SQLiteDatabase, name: string, kind: 'food' | 'daily', category: string | null, location: string | null, officeId = 1): Promise<number> {
  const id = await createProduct(db, product({ officeId, kind, name }), null);
  await db.runAsync('UPDATE stock_product SET category = ?, location = ? WHERE id = ?', [category, location, id]);
  return id;
}

async function addDevice(db: SQLiteDatabase, name: string, category: string, officeId = 1): Promise<number> {
  const id = await createDevice(db, device({ officeId, name, category }));
  await db.runAsync('UPDATE device SET category = ? WHERE id = ?', [category, id]);
  return id;
}

/**
 * 北京（id 1）：食品 零食×3（一样带空白「 零食 」、一样位置带全角空格）、饮料冲调×2、没选分类×2（一样是空串）；
 * 日用品 纸品×2、没选分类×1；位置有茶水间、仓库、没填（含空白串）。设备：显示器×2、笔记本×1（类别前后有空格）。上海放一样别的。
 */
async function fixture(): Promise<{ db: SQLiteDatabase; shanghai: number }> {
  const db = await openDb();
  const shanghai = await createOffice(db, '上海');
  await addProduct(db, '薯片', 'food', '零食', '茶水间');
  await addProduct(db, '饼干', 'food', ' 零食 ', '仓库');
  await addProduct(db, '坚果', 'food', '零食', '　茶水间\n');
  await addProduct(db, '咖啡', 'food', '饮料冲调', '茶水间');
  await addProduct(db, '茶包', 'food', '饮料冲调', null);
  await addProduct(db, '大米', 'food', null, '仓库');
  await addProduct(db, '面粉', 'food', '', '  ');
  await addProduct(db, '抽纸', 'daily', '纸品', '仓库');
  await addProduct(db, '卷纸', 'daily', '纸品', '茶水间');
  await addProduct(db, '洗洁精', 'daily', null, null);
  await addDevice(db, '显示器甲', '显示器');
  await addDevice(db, '显示器乙', '显示器');
  await addDevice(db, 'MacBook', ' 笔记本 ');
  await addProduct(db, '上海的零食', 'food', '零食', '茶水间', shanghai);
  return { db, shanghai };
}

/** 建一张盘点单、读出项的名称（排好序），再放弃，好接着建下一张 */
async function pickedNames(db: SQLiteDatabase, kinds: StocktakeKind[], picks: Partial<StocktakePicks>): Promise<string[]> {
  const id = await startStocktake(db, 1, kinds, picks);
  const names = (await listStocktakeItems(db, id)).map((item) => item.name).sort();
  await cancelStocktake(db, id);
  return names;
}

describe('盘点挑分类、存放位置：挑选规则', () => {
  it('只按分类：挑了分类的大类只盘这些分类；没挑分类的大类整类都算', async () => {
    const { db } = await fixture();
    assert.deepEqual(await pickedNames(db, ['food', 'daily'], { categories: [{ kind: 'food', category: '零食' }] }), [
      '卷纸',
      '坚果',
      '抽纸',
      '洗洁精',
      '薯片',
      '饼干',
    ]);
    // 两个大类都挑了分类
    assert.deepEqual(
      await pickedNames(db, ['food', 'daily'], {
        categories: [
          { kind: 'food', category: '饮料冲调' },
          { kind: 'daily', category: '纸品' },
        ],
      }),
      ['卷纸', '咖啡', '抽纸', '茶包'],
    );
  });

  it('null 匹配没填分类的（空串、全是空白的也算没填）', async () => {
    const { db } = await fixture();
    assert.deepEqual(await pickedNames(db, ['food'], { categories: [{ kind: 'food', category: null }] }), ['大米', '面粉']);
    assert.deepEqual(await pickedNames(db, ['daily'], { categories: [{ kind: 'daily', category: null }, { kind: 'daily', category: '纸品' }] }), [
      '卷纸',
      '抽纸',
      '洗洁精',
    ]);
  });

  it('只按位置：位置在列表里的才算，null 匹配没填位置的；首尾空白（含全角空格、换行）去掉再比', async () => {
    const { db } = await fixture();
    assert.deepEqual(await pickedNames(db, ['food', 'daily'], { locations: ['茶水间'] }), ['卷纸', '咖啡', '坚果', '薯片']);
    assert.deepEqual(await pickedNames(db, ['food', 'daily'], { locations: [null] }), ['洗洁精', '茶包', '面粉']);
    // 挑的位置本身带空白也一样
    assert.deepEqual(await pickedNames(db, ['food'], { locations: [' 仓库 ', null] }), ['大米', '茶包', '面粉', '饼干']);
  });

  it('分类加位置：两样都要符合', async () => {
    const { db } = await fixture();
    assert.deepEqual(
      await pickedNames(db, ['food', 'daily'], { categories: [{ kind: 'food', category: '零食' }], locations: ['茶水间'] }),
      ['卷纸', '坚果', '薯片'],
    );
  });

  it('设备：按 kind = devices 的分类项挑；类别首尾空白去掉再比', async () => {
    const { db } = await fixture();
    assert.deepEqual(await pickedNames(db, ['devices'], { categories: [{ kind: 'devices', category: '笔记本' }] }), ['MacBook']);
    // 挑的是食品的分类，设备整类都算
    assert.deepEqual(await pickedNames(db, ['food', 'devices'], { categories: [{ kind: 'food', category: '饮料冲调' }] }), [
      'MacBook',
      '咖啡',
      '显示器乙',
      '显示器甲',
      '茶包',
    ]);
  });

  it('选了位置时设备一台都不算；只盘设备又选了位置就拦下「这次挑出来没有要盘的东西」', async () => {
    const { db } = await fixture();
    assert.deepEqual(await pickedNames(db, ['food', 'devices'], { locations: ['仓库'] }), ['大米', '饼干']);
    await assert.rejects(startStocktake(db, 1, ['devices'], { locations: ['仓库'] }), { message: NOTHING_PICKED });
    await assert.rejects(startStocktake(db, 1, ['food'], { categories: [{ kind: 'food', category: '乳品' }] }), { message: NOTHING_PICKED });
    // 不挑时还是原来的话
    const empty = await openDb();
    await assert.rejects(startStocktake(empty, 1, ['food']), { message: '所选分类里还没有东西，不用盘' });
  });

  it('SQL 的去空白和 JavaScript 的 trim() 一样（空格、制表、换行、不换行空格、全角空格、零宽不换行空格等）', async () => {
    const db = await openDb();
    const samples = ['  a ', '\t\n零食\r\n', '　茶水间　', ' x ', '﻿y ', '   ', '', '   ', 'a b', ' 中 间 '];
    for (const sample of samples) {
      const row = await db.getFirstAsync<{ value: string | null }>(`SELECT ${scopeTextSql('?')} AS value`, [sample]);
      assert.equal(row?.value ?? null, cleanScopeText(sample), JSON.stringify(sample));
    }
  });

  it('纯函数 matchesPicks 和建单时的 SQL 挑出来的一样（同一批数据、多种挑法）', async () => {
    const { db } = await fixture();
    const subjects = [
      ...(await db.getAllAsync<{ name: string; kind: 'food' | 'daily'; category: string | null; location: string | null }>(
        'SELECT name, kind, category, location FROM stock_product WHERE office_id = 1',
      )),
      ...(await db.getAllAsync<{ name: string; category: string }>('SELECT name, category FROM device WHERE office_id = 1')).map((row) => ({
        ...row,
        kind: 'devices' as const,
        location: null,
      })),
    ];
    const cases: [StocktakeKind[], Partial<StocktakePicks>][] = [
      [['food', 'daily', 'devices'], {}],
      [['food', 'daily', 'devices'], { categories: [{ kind: 'devices', category: '显示器' }, { kind: 'daily', category: null }] }],
      [['food', 'devices'], { locations: ['茶水间', null] }],
      [['daily'], { categories: [{ kind: 'food', category: '零食' }] }],
      [['food', 'daily'], { categories: [{ kind: 'food', category: '零食' }, { kind: 'food', category: null }], locations: ['仓库'] }],
    ];
    for (const [kinds, picks] of cases) {
      const normalized = { categories: normalizeCategories(picks.categories), locations: normalizeLocations(picks.locations) };
      const expected = subjects.filter((subject) => matchesPicks(subject, kinds, normalized)).map((subject) => subject.name).sort();
      assert.deepEqual(await pickedNames(db, kinds, picks), expected, JSON.stringify([kinds, picks]));
    }
  });
});

describe('盘点挑分类、存放位置：存下来的样子', () => {
  it('规范化：去空白、去重，按大类（食品、日用品、设备）、再按名称排，null 在同一大类最后；空列表当 null', () => {
    assert.deepEqual(
      normalizeCategories([
        { kind: 'devices', category: ' 显示器' },
        { kind: 'daily', category: '纸品' },
        { kind: 'food', category: null },
        { kind: 'food', category: '零食 ' },
        { kind: 'food', category: '零食' },
        { kind: 'food', category: '  ' },
        { kind: 'food', category: '乳品' },
        { kind: 'other', category: 'x' },
        null,
      ]),
      [
        { kind: 'food', category: '乳品' },
        { kind: 'food', category: '零食' },
        { kind: 'food', category: null },
        { kind: 'daily', category: '纸品' },
        { kind: 'devices', category: '显示器' },
      ],
    );
    assert.deepEqual(normalizeLocations(['茶水间 ', null, '仓库 A', '', '茶水间', 3, '　仓库 A']), ['仓库 A', '茶水间', null]);
    assert.equal(normalizeCategories([]), null);
    assert.equal(normalizeLocations([]), null);
    assert.equal(normalizeLocations(null), null);
    assert.equal(serializePickList(null), null);
    assert.equal(serializePickList(normalizeLocations(['b', null, 'a'])), '["a","b",null]');
    assert.deepEqual(parseLocations('["a","b",null]'), ['a', 'b', null]);
    assert.equal(parseCategories('不是 JSON'), null);
    assert.deepEqual(parseCategoryKey(categoryKey('food', null)), { kind: 'food', category: null });
    assert.deepEqual(parseCategoryKey(categoryKey('daily', '纸:品')), { kind: 'daily', category: '纸:品' });
  });

  it('盘点单的两列存规范化后的 JSON；不挑时两列都是 NULL；读出来是同样的列表', async () => {
    const { db } = await fixture();
    const id = await startStocktake(db, 1, ['food', 'daily', 'devices'], {
      categories: [
        { kind: 'devices', category: '显示器 ' },
        { kind: 'food', category: '零食' },
        { kind: 'food', category: null },
        { kind: 'food', category: ' 零食' },
      ],
    });
    const row = await db.getFirstAsync<{ categories: string | null; locations: string | null }>('SELECT categories, locations FROM stocktake WHERE id = ?', [id]);
    assert.equal(row?.categories, '[{"kind":"food","category":"零食"},{"kind":"food","category":null},{"kind":"devices","category":"显示器"}]');
    assert.equal(row?.locations, null);
    const stocktake = await getStocktake(db, id);
    assert.deepEqual(stocktake?.categories, [
      { kind: 'food', category: '零食' },
      { kind: 'food', category: null },
      { kind: 'devices', category: '显示器' },
    ]);
    assert.equal(stocktake?.locations, null);
    await cancelStocktake(db, id);

    const plainId = await startStocktake(db, 1, ['food'], { categories: [], locations: [] });
    const plainRow = await db.getFirstAsync<{ categories: string | null; locations: string | null }>('SELECT categories, locations FROM stocktake WHERE id = ?', [plainId]);
    assert.deepEqual(plainRow, { categories: null, locations: null });
    await cancelStocktake(db, plainId);

    const locId = await startStocktake(db, 1, ['food'], { locations: ['茶水间', null, ' 仓库'] });
    assert.equal((await db.getFirstAsync<{ locations: string }>('SELECT locations FROM stocktake WHERE id = ?', [locId]))?.locations, '["仓库","茶水间",null]');
  });

  it('范围的说明：多了写「等 N 类 / 处」，同名分类带大类；不挑为 null', () => {
    assert.equal(describeCategories(null), null);
    assert.equal(describeLocations(null), null);
    assert.equal(
      describeCategories([
        { kind: 'food', category: '零食' },
        { kind: 'food', category: '饮料冲调' },
      ]),
      '零食、饮料冲调',
    );
    assert.equal(
      describeCategories([
        { kind: 'food', category: '其他' },
        { kind: 'daily', category: '其他' },
        { kind: 'daily', category: null },
      ]),
      '其他（食品）、其他（日用品）、没选分类',
    );
    assert.equal(describeLocations(['a', 'b', 'c', 'd', null]), 'a、b、c等 5 处');
  });
});

describe('盘点挑分类、存放位置：计数', () => {
  it('计数（分组 SQL + 挑选规则）和真正建出来的盘点项数一样多：随机数据、随机挑法', async () => {
    const db = await openDb();
    let state = 20261129;
    const random = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
    const categoryValues = ['零食', ' 零食', '饮料冲调', '纸品', '其他', null, '', '  '];
    const locationValues = ['茶水间', '茶水间 ', '仓库 A', '　仓库 A', '前台', null, '', '\t'];
    for (let index = 0; index < 300; index++) {
      await addProduct(db, `物品${index}`, random() < 0.5 ? 'food' : 'daily', pick(categoryValues), pick(locationValues));
    }
    for (let index = 0; index < 40; index++) await addDevice(db, `设备${index}`, pick(['显示器', ' 显示器', '笔记本', '椅子']));

    const groups = await countStocktakeScope(db, 1);
    assert.equal(
      groups.reduce((sum, group) => sum + group.count, 0),
      340,
    );
    const kindSets: StocktakeKind[][] = [['food'], ['daily'], ['devices'], ['food', 'daily'], ['food', 'daily', 'devices'], ['daily', 'devices']];
    const categoryPool = [
      { kind: 'food' as const, category: '零食' },
      { kind: 'food' as const, category: null },
      { kind: 'daily' as const, category: '纸品' },
      { kind: 'daily' as const, category: '其他' },
      { kind: 'devices' as const, category: '显示器' },
      { kind: 'devices' as const, category: '椅子' },
    ];
    const locationPool = ['茶水间', '仓库 A', '前台', null, '没有的位置'];
    let checked = 0;
    for (let round = 0; round < 40; round++) {
      const kinds = pick(kindSets);
      const categories = random() < 0.6 ? categoryPool.filter(() => random() < 0.4) : null;
      const locations = random() < 0.5 ? locationPool.filter(() => random() < 0.4) : null;
      const picks = { categories: normalizeCategories(categories), locations: normalizeLocations(locations) };
      const expected = countPicked(groups, kinds, picks);
      if (expected.total === 0) {
        await assert.rejects(startStocktake(db, 1, kinds, picks));
        continue;
      }
      const id = await startStocktake(db, 1, kinds, picks);
      const items = await listStocktakeItems(db, id);
      assert.equal(items.length, expected.total, JSON.stringify([kinds, picks]));
      for (const kind of kinds) assert.equal(items.filter((item) => item.kind === kind).length, expected.byKind[kind]);
      await cancelStocktake(db, id);
      checked++;
    }
    assert.ok(checked >= 20, `只比对了 ${checked} 次`);
  });

  it('选分类、选位置面板的样数：分类的样数只算已选位置里的，位置的样数只算已选分类里的；选了位置时设备是 0', async () => {
    const { db } = await fixture();
    const groups = await countStocktakeScope(db, 1);
    const all = categoryChoices(groups, ['food', 'daily', 'devices'], null);
    assert.deepEqual(
      all.map((group) => [group.kind, group.total, group.choices.map((choice) => [choice.category, choice.count])]),
      // 名称按字符编码排，「没选分类」最后、只在有时列出（设备都有类别，没有这一项）
      [
        ['food', 7, [['零食', 3], ['饮料冲调', 2], [null, 2]]],
        ['daily', 3, [['纸品', 2], [null, 1]]],
        ['devices', 3, [['显示器', 2], ['笔记本', 1]]],
      ],
    );
    const inTea = categoryChoices(groups, ['food', 'devices'], ['茶水间']);
    assert.deepEqual(
      inTea.map((group) => [group.kind, group.choices.map((choice) => [choice.category, choice.count])]),
      [
        ['food', [['零食', 2], ['饮料冲调', 1], [null, 0]]],
        ['devices', [['显示器', 0], ['笔记本', 0]]],
      ],
    );
    assert.deepEqual(
      locationChoices(groups, ['food', 'daily', 'devices'], null).map((choice) => [choice.location, choice.count]),
      [['仓库', 3], ['茶水间', 4], [null, 3]],
    );
    assert.deepEqual(
      locationChoices(groups, ['food', 'daily'], [{ kind: 'food', category: '零食' }]).map((choice) => [choice.location, choice.count]),
      // 日用品没挑分类，整类都算
      [['仓库', 2], ['茶水间', 3], [null, 1]],
    );
    assert.deepEqual(locationChoices(groups, ['devices'], null), []);
    // 只盘日用品：有没填位置的（洗洁精）才列「没填位置」；只有一样纸品时没有
    assert.deepEqual(
      locationChoices(groups, ['daily'], null).map((choice) => [choice.location, choice.count]),
      [['仓库', 1], ['茶水间', 1], [null, 1]],
    );
    const noNull = await openDb();
    await addProduct(noNull, '抽纸', 'daily', '纸品', '仓库');
    const noNullGroups = await countStocktakeScope(noNull, 1);
    assert.deepEqual(locationChoices(noNullGroups, ['daily'], null), [{ location: '仓库', count: 1 }]);
    assert.deepEqual(categoryChoices(noNullGroups, ['daily'], null)[0].choices, [{ kind: 'daily', category: '纸品', count: 1 }]);
    const inTeaCount = countPicked(groups, ['food', 'daily', 'devices'], { categories: null, locations: ['茶水间'] });
    assert.deepEqual(inTeaCount, { total: 4, byKind: { food: 3, daily: 1, devices: 0 } });
    // 「这次要盘」括号里：挑了位置时设备写「设备不参与」；只盘一个大类不写括号
    assert.equal(describePickedCount(inTeaCount, ['food', 'daily', 'devices'], { categories: null, locations: ['茶水间'] }), '（食品 3、日用品 1、设备不参与）');
    assert.equal(describePickedCount(inTeaCount, ['food', 'devices'], { categories: null, locations: null }), '（食品 3、设备 0）');
    assert.equal(describePickedCount(inTeaCount, ['food'], { categories: null, locations: ['茶水间'] }), '');
  });
});

describe('本机库 v18：盘点单加 categories、locations 两列', () => {
  async function columnsOf(db: SQLiteDatabase): Promise<string[]> {
    return (await db.getAllAsync<{ name: string }>('PRAGMA table_info(stocktake)')).map((column) => column.name);
  }

  it('新装：建到最新版本，两列都在', async () => {
    const db = await openDb();
    assert.equal((await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version, 18);
    const columns = await columnsOf(db);
    assert.ok(columns.includes('categories') && columns.includes('locations'));
  });

  it('从 v17 升级：加上两列，以前的盘点单两列为 NULL，照常读、照常显示（就是所选大类的全部）；再升一次不出错', async () => {
    const db = openRawDb();
    await migrateDbIfNeeded(db);
    // 退回 v17 的样子：没有这两列，有一张进行中的盘点单
    await db.execAsync('ALTER TABLE stocktake DROP COLUMN categories; ALTER TABLE stocktake DROP COLUMN locations; PRAGMA user_version = 17');
    await addProduct(db, '薯片', 'food', '零食', '茶水间');
    await addProduct(db, '抽纸', 'daily', null, null);
    const before = await db.runAsync(
      "INSERT INTO stocktake (office_id, kinds, status, started_at) VALUES (1, 'food,daily', 'open', '2026-11-28T01:00:00.000Z')",
    );
    await db.runAsync(
      "INSERT INTO stocktake_item (stocktake_id, item_type, item_id, kind, name, unit) SELECT ?, 'product', id, kind, name, unit FROM stock_product",
      [before.lastInsertRowId],
    );

    await migrateDbIfNeeded(db);
    assert.equal((await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version, 18);
    assert.ok((await columnsOf(db)).includes('categories'));
    const old = await getStocktake(db, before.lastInsertRowId);
    assert.equal(old?.categories, null);
    assert.equal(old?.locations, null);
    assert.deepEqual(old?.kinds, ['food', 'daily']);
    const [entry] = await listStocktakes(db, null);
    assert.equal(entry.summary.total, 2);
    const items = await listStocktakeItems(db, before.lastInsertRowId);
    assert.deepEqual(
      items.map((item) => [item.name, item.category, item.location]),
      [
        ['薯片', '零食', '茶水间'],
        ['抽纸', null, null],
      ],
    );
    await recordCount(db, items[0].id, 3);

    // 两列已经有了、版本号还是 17（同一个库被新版本打开过）：再升一次不出错
    await db.execAsync('PRAGMA user_version = 17');
    await migrateDbIfNeeded(db);
    assert.equal((await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version, 18);
  });
});

describe('盘点页：按分类、按位置看', () => {
  function item(id: number, overrides: Partial<ViewItem>): ViewItem & { id: number } {
    return {
      id,
      kind: 'food',
      itemType: 'product',
      name: `物品${id}`,
      code: null,
      category: null,
      location: null,
      expectedQty: null,
      countedQty: null,
      ...overrides,
    };
  }

  const items = [
    item(1, { name: '薯片', category: '零食', location: '茶水间', code: '6901' }),
    item(2, { name: '饼干', category: '零食', location: '仓库', expectedQty: 5, countedQty: 5 }),
    item(3, { name: '坚果', category: '零食', location: '茶水间', expectedQty: 5, countedQty: 3 }),
    item(4, { name: '咖啡', category: '饮料冲调', location: '茶水间' }),
    item(5, { name: '大米', category: null, location: null, expectedQty: 2, countedQty: 4 }),
    item(6, { name: '抽纸', kind: 'daily', category: '纸品', location: '茶水间' }),
    item(7, { name: '显示器', kind: 'devices', itemType: 'device', category: '显示器' }),
  ];
  const names = (list: readonly { name: string }[]) => list.map((entry) => entry.name);
  const none = { categories: null, locations: null };

  it('只按分类、只按位置；选了位置时不显示设备；null 是「没选分类」「没填位置」', () => {
    const snacks = { categories: new Set([categoryKey('food', '零食')]), locations: null };
    assert.deepEqual(names(filterViewItems(items, 'all', '', snacks)), ['薯片', '饼干', '坚果']);
    assert.deepEqual(names(filterViewItems(items, 'all', '', { categories: null, locations: new Set(['茶水间']) })), ['薯片', '坚果', '咖啡', '抽纸']);
    assert.deepEqual(names(filterViewItems(items, 'all', '', { categories: null, locations: new Set([null]) })), ['大米']);
    assert.deepEqual(names(filterViewItems(items, 'all', '', { categories: new Set([categoryKey('devices', '显示器')]), locations: null })), ['显示器']);
    assert.deepEqual(names(filterViewItems(items, 'all', '', none)), names(items));
  });

  it('和「未盘 / 有差异」、搜索一起生效', () => {
    const view = { categories: new Set([categoryKey('food', '零食'), categoryKey('food', null)]), locations: null };
    assert.deepEqual(names(filterViewItems(items, 'uncounted', '', view)), ['薯片']);
    assert.deepEqual(names(filterViewItems(items, 'different', '', view)), ['坚果', '大米']);
    assert.deepEqual(names(filterViewItems(items, 'all', '坚', view)), ['坚果']);
    assert.deepEqual(names(filterViewItems(items, 'all', '6901', view)), ['薯片']);
    const both = { categories: new Set([categoryKey('food', '零食')]), locations: new Set(['茶水间']) };
    assert.deepEqual(names(filterViewItems(items, 'all', '', both)), ['薯片', '坚果']);
    assert.deepEqual(names(filterViewItems(items, 'different', '', both)), ['坚果']);
    assert.deepEqual(names(filterViewItems(items, 'uncounted', '饼', both)), []);
  });

  it('分组：平常按大类；按分类看时按「大类 · 分类」，名称按字符编码排，「没选分类」最后', () => {
    assert.deepEqual(
      groupViewItems(items, false).map((section) => [section.title, names(section.data)]),
      [
        ['食品（5）', ['薯片', '饼干', '坚果', '咖啡', '大米']],
        ['日用品（1）', ['抽纸']],
        ['设备（1）', ['显示器']],
      ],
    );
    const visible = filterViewItems(items, 'all', '', {
      categories: new Set([categoryKey('food', null), categoryKey('food', '饮料冲调'), categoryKey('food', '零食')]),
      locations: null,
    });
    assert.deepEqual(
      groupViewItems(visible, true).map((section) => [section.title, names(section.data)]),
      [
        ['食品 · 零食（3）', ['薯片', '饼干', '坚果']],
        ['食品 · 饮料冲调（1）', ['咖啡']],
        ['食品 · 没选分类（1）', ['大米']],
      ],
    );
  });

  it('面板的选项：只列这次盘点里有的，各写已盘 / 共几样；位置不算设备', () => {
    assert.deepEqual(
      viewCategoryGroups(items).map((group) => [group.kind, group.counted, group.total, group.options.map((option) => [option.category, option.counted, option.total])]),
      [
        ['food', 3, 5, [['零食', 2, 3], ['饮料冲调', 0, 1], [null, 1, 1]]],
        ['daily', 0, 1, [['纸品', 0, 1]]],
        ['devices', 0, 1, [['显示器', 0, 1]]],
      ],
    );
    assert.deepEqual(
      viewLocationOptions(items).map((option) => [option.location, option.counted, option.total]),
      [['仓库', 1, 1], ['茶水间', 1, 4], [null, 1, 1]],
    );
  });
});
