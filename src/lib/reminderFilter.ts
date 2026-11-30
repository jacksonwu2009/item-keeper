import { isStocktakeKind, STOCKTAKE_KINDS, type StocktakeKind } from './stocktake';
import { categoryKey, parseCategoryKey } from './stocktakeScope';

/**
 * 提醒明细页的筛选（联网版、鸿蒙版、服务端给网页版按同样的规则做）：
 * - kind：搜索框下面那排大类切换（食品、日用品；保修快到期那一组都是设备），null 是「全部」；这一组里有两种以上大类才显示；
 * - categories：分类下拉（多选，同盘点页「按分类看」），存 categoryKey(大类, 分类)，分类为 null 是「没选分类」的；null 是不按分类筛；
 * - locations：位置下拉（多选，同盘点页「按存放位置看」），存位置，null 是「没填位置」的；null 是不按位置筛。
 * 几项和搜索同时满足才列出。行里的分类、位置读数据时已经去过首尾空白（stocktakeScope 的 cleanScopeText）。
 */
export type ReminderFilter = {
  kind: StocktakeKind | null;
  categories: ReadonlySet<string> | null;
  locations: ReadonlySet<string | null> | null;
};

export const NO_REMINDER_FILTER: ReminderFilter = { kind: null, categories: null, locations: null };

/** 明细页一行里筛选用到的：大类、分类、存放位置 */
export type ReminderFilterFields = { kind: StocktakeKind | null; category: string | null; location: string | null };

export type ReminderKindOption = { kind: StocktakeKind; count: number };
export type ReminderCategoryOption = { key: string; kind: StocktakeKind; category: string | null; count: number };
export type ReminderLocationOption = { location: string | null; count: number };

/** 三组选项，各带几样（只列这一组里有的，选了不会筛空） */
export type ReminderFilterOptions = {
  kinds: ReminderKindOption[];
  categories: ReminderCategoryOption[];
  locations: ReminderLocationOption[];
};

export function hasReminderFilter(filter: ReminderFilter): boolean {
  return filter.kind !== null || !!filter.categories?.size || !!filter.locations?.size;
}

function kindMatches(item: ReminderFilterFields, filter: ReminderFilter): boolean {
  return filter.kind === null || item.kind === filter.kind;
}

function categoryMatches(item: ReminderFilterFields, filter: ReminderFilter): boolean {
  if (!filter.categories?.size) return true;
  return item.kind !== null && filter.categories.has(categoryKey(item.kind, item.category));
}

function locationMatches(item: ReminderFilterFields, filter: ReminderFilter): boolean {
  return !filter.locations?.size || filter.locations.has(item.location);
}

export function matchesReminderFilter(item: ReminderFilterFields, filter: ReminderFilter): boolean {
  return kindMatches(item, filter) && categoryMatches(item, filter) && locationMatches(item, filter);
}

/** 名称比较：按字符编码（UTF-16）比，null 排最后（同盘点页的选项、服务端） */
function compareName(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left < right ? -1 : 1;
}

function compareKind(left: StocktakeKind, right: StocktakeKind): number {
  return STOCKTAKE_KINDS.indexOf(left) - STOCKTAKE_KINDS.indexOf(right);
}

/**
 * 筛选的选项（规则同联网版、服务端 WebListView.groupStats）：
 * - kinds：整组里的大类（不管筛选），按食品、日用品、设备排；
 * - categories：按大类切换和位置筛过以后有的（大类, 分类），按大类、再按分类名（字符编码，没选分类的排最后）排；
 * - locations：按大类切换和分类筛过以后有的位置，按名称（字符编码，没填位置的排最后）排。
 * 两个下拉各自不受自己已选的影响，都不管搜索；已选的项筛过以后一样都没有时也列出来（count 为 0），让人能取消
 */
export function reminderFilterOptions(items: readonly ReminderFilterFields[], filter: ReminderFilter): ReminderFilterOptions {
  const kinds = new Map<StocktakeKind, number>();
  const categories = new Map<string, ReminderCategoryOption>();
  const locations = new Map<string | null, ReminderLocationOption>();
  for (const item of items) {
    if (item.kind === null) continue;
    kinds.set(item.kind, (kinds.get(item.kind) ?? 0) + 1);
    if (!kindMatches(item, filter)) continue;
    if (locationMatches(item, filter)) {
      const key = categoryKey(item.kind, item.category);
      const option = categories.get(key) ?? { key, kind: item.kind, category: item.category, count: 0 };
      option.count += 1;
      categories.set(key, option);
    }
    if (categoryMatches(item, filter)) {
      const option = locations.get(item.location) ?? { location: item.location, count: 0 };
      option.count += 1;
      locations.set(item.location, option);
    }
  }
  for (const key of filter.categories ?? []) {
    const picked = parseCategoryKey(key);
    if (picked && isStocktakeKind(picked.kind) && !categories.has(key)) {
      categories.set(key, { key, kind: picked.kind, category: picked.category, count: 0 });
    }
  }
  for (const location of filter.locations ?? []) {
    if (!locations.has(location)) locations.set(location, { location, count: 0 });
  }
  return {
    kinds: [...kinds.entries()].sort(([left], [right]) => compareKind(left, right)).map(([kind, count]) => ({ kind, count })),
    categories: [...categories.values()].sort(
      (left, right) => compareKind(left.kind, right.kind) || compareName(left.category, right.category),
    ),
    locations: [...locations.values()].sort((left, right) => compareName(left.location, right.location)),
  };
}

/**
 * 这一组里有没有填了分类、填了位置的（按整组，不管筛选）：一样都没有时不显示那个下拉（都没有就两个都不显示）
 */
export function reminderPlaces(items: readonly ReminderFilterFields[]): { categories: boolean; locations: boolean } {
  return { categories: items.some((item) => item.category !== null), locations: items.some((item) => item.location !== null) };
}
