/**
 * 提醒明细页的筛选（lib/reminderFilter）：大类、分类、位置一起筛，选项按「这一组里有的」列、各带几样，
 * 两个下拉各按另一项筛过、不受自己已选的影响，已选但筛空的项 count 为 0；保修那一组（设备，没有存放位置）。
 * 数据和规则同联网版、服务端 ReminderGroupFiltersTest 的已过期组。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  hasReminderFilter,
  matchesReminderFilter,
  NO_REMINDER_FILTER,
  reminderFilterOptions,
  reminderPlaces,
  type ReminderFilter,
  type ReminderFilterFields,
  type ReminderFilterOptions,
} from '../src/lib/reminderFilter';
import { categoryKey } from '../src/lib/stocktakeScope';

type Item = ReminderFilterFields & { name: string };

const GROUP: Item[] = [
  { name: '绿豆糕', kind: 'food', category: '零食', location: '茶水间' },
  { name: '纸巾', kind: 'daily', category: '纸品', location: '仓库 A' },
  { name: '洗手液', kind: 'daily', category: null, location: null },
  { name: '抽纸', kind: 'daily', category: '零食', location: '茶水间' },
  { name: '老婆饼', kind: 'food', category: '零食', location: '茶水间' },
  { name: '坚果', kind: 'food', category: '零食', location: '仓库 A' },
  { name: '牛奶', kind: 'food', category: '饮料', location: '茶水间' },
  { name: '酸奶', kind: 'food', category: null, location: null },
];

const SNACKS = categoryKey('food', '零食');

function filterOf(kind: ReminderFilter['kind'], categories: string[] | null, locations: (string | null)[] | null): ReminderFilter {
  return { kind, categories: categories ? new Set(categories) : null, locations: locations ? new Set(locations) : null };
}

function names(filter: ReminderFilter): string[] {
  return GROUP.filter((item) => matchesReminderFilter(item, filter)).map((item) => item.name);
}

/** 选项写成「大类/分类=几样」「位置=几样」，null 写成 -（同服务端测试） */
function described(options: ReminderFilterOptions) {
  return {
    kinds: options.kinds.map((option) => `${option.kind}=${option.count}`),
    categories: options.categories.map((option) => `${option.kind}/${option.category ?? '-'}=${option.count}`),
    locations: options.locations.map((option) => `${option.location ?? '-'}=${option.count}`),
  };
}

describe('提醒明细页的筛选', () => {
  it('不筛时选项列整组有的，按大类、名称的字符编码排，没选分类、没填位置的排最后', () => {
    assert.equal(hasReminderFilter(NO_REMINDER_FILTER), false);
    assert.deepEqual(described(reminderFilterOptions(GROUP, NO_REMINDER_FILTER)), {
      kinds: ['food=5', 'daily=3'],
      categories: ['food/零食=3', 'food/饮料=1', 'food/-=1', 'daily/纸品=1', 'daily/零食=1', 'daily/-=1'],
      locations: ['仓库 A=2', '茶水间=4', '-=2'],
    });
    assert.deepEqual(reminderPlaces(GROUP), { categories: true, locations: true });
    assert.deepEqual(reminderPlaces([{ kind: 'food', category: null, location: null }]), { categories: false, locations: false });
  });

  it('大类、分类、位置一起筛；两个下拉各按另一项筛过，不受自己已选的影响', () => {
    const food = filterOf('food', null, null);
    assert.equal(hasReminderFilter(food), true);
    assert.deepEqual(names(food), ['绿豆糕', '老婆饼', '坚果', '牛奶', '酸奶']);
    assert.deepEqual(described(reminderFilterOptions(GROUP, food)), {
      kinds: ['food=5', 'daily=3'],
      categories: ['food/零食=3', 'food/饮料=1', 'food/-=1'],
      locations: ['仓库 A=1', '茶水间=3', '-=1'],
    });

    const snacks = filterOf(null, [SNACKS], null);
    assert.deepEqual(names(snacks), ['绿豆糕', '老婆饼', '坚果']);
    const snackOptions = described(reminderFilterOptions(GROUP, snacks));
    assert.deepEqual(snackOptions.categories, ['food/零食=3', 'food/饮料=1', 'food/-=1', 'daily/纸品=1', 'daily/零食=1', 'daily/-=1']);
    assert.deepEqual(snackOptions.locations, ['仓库 A=1', '茶水间=2']);

    const both = filterOf(null, [SNACKS], ['茶水间']);
    assert.deepEqual(names(both), ['绿豆糕', '老婆饼']);
    const bothOptions = described(reminderFilterOptions(GROUP, both));
    assert.deepEqual(bothOptions.categories, ['food/零食=2', 'food/饮料=1', 'daily/零食=1']);
    assert.deepEqual(bothOptions.locations, ['仓库 A=1', '茶水间=2']);

    assert.deepEqual(names(filterOf(null, null, [null])), ['洗手液', '酸奶']);
    assert.deepEqual(names(filterOf(null, [categoryKey('daily', null)], [null])), ['洗手液']);
    assert.deepEqual(names(filterOf(null, null, ['仓库 A', null])), ['纸巾', '洗手液', '坚果', '酸奶']);
  });

  it('已选但筛过以后一样都没有的项也列出来，count 为 0', () => {
    const none = filterOf('daily', [SNACKS], ['不存在的柜子']);
    assert.deepEqual(names(none), []);
    const options = described(reminderFilterOptions(GROUP, none));
    assert.deepEqual(options.categories, ['food/零食=0']);
    assert.deepEqual(options.locations, ['不存在的柜子=0']);
    assert.deepEqual(described(reminderFilterOptions([], filterOf(null, null, ['茶水间']))), { kinds: [], categories: [], locations: ['茶水间=0'] });
  });

  it('保修那一组：设备按分类筛，没有位置（不放位置下拉）', () => {
    const devices: Item[] = [
      { name: '笔记本', kind: 'devices', category: '电脑', location: null },
      { name: '显示器', kind: 'devices', category: null, location: null },
    ];
    assert.deepEqual(reminderPlaces(devices), { categories: true, locations: false });
    assert.deepEqual(described(reminderFilterOptions(devices, NO_REMINDER_FILTER)), {
      kinds: ['devices=2'],
      categories: ['devices/电脑=1', 'devices/-=1'],
      locations: ['-=2'],
    });
    assert.deepEqual(
      devices.filter((item) => matchesReminderFilter(item, filterOf(null, [categoryKey('devices', '电脑')], null))).map((item) => item.name),
      ['笔记本'],
    );
  });
});
