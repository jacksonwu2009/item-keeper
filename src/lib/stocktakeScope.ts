import { deviceCategoryLabel } from '../i18n/builtins/devices';
import { categoryLabel as stockCategoryLabel } from '../i18n/builtins/stock';
import { formatDateTime } from '../i18n/format';
import { currentLanguage } from '../i18n/current';
import { fixedT, i18n } from '../i18n/i18n';
import { SOURCE_LANGUAGE } from '../i18n/languages';
import {
  describeKinds,
  isStocktakeKind,
  matchesFilter,
  matchesKeyword,
  STOCKTAKE_KIND_LABEL,
  STOCKTAKE_KINDS,
  type CountedValues,
  type ItemFilter,
  type StocktakeKind,
} from './stocktake';

/**
 * 盘点挑哪些：除了办公点和「盘哪些」（kinds），开始盘点时还能挑分类、存放位置。服务端、鸿蒙版按同一个约定做：
 * - 盘点单多两项：categories = [{kind, category}]（category 为 null 是「没选分类」的），locations = [位置或 null]（null 是「没填位置」的）；
 *   不挑时两项都是 null，不是空列表。
 * - 挑选规则（matchesPicks）：物品的大类要在 kinds 里；categories 里有这个大类的项时，物品的分类要等于其中一项，
 *   这个大类一项都没有时整类都算；locations 不为空时，物品的位置要在列表里。
 *   设备只按 kinds 和 kind = devices 的分类项挑；locations 不为空时设备一台都不算（设备没有存放位置）。
 * - 分类、位置比较前去掉首尾空白，空串当 null。
 * - 存下来的列表要规范化（normalizeCategories、normalizeLocations）：去空白、去重，按大类（食品、日用品、设备）、再按名称排好。
 *   名称按字符编码比（不按拼音，几端排出来一样），null 排在同一大类的最后。
 */

export type StocktakeCategory = { kind: StocktakeKind; category: string | null };
export type StocktakeLocation = string | null;

/** 开始盘点时挑的分类、存放位置；不挑的那一项为 null */
export type StocktakePicks = {
  categories: StocktakeCategory[] | null;
  locations: StocktakeLocation[] | null;
};

export const NO_PICKS: StocktakePicks = { categories: null, locations: null };

/**
 * 「这次挑出来没有要盘的东西」：挑了分类或位置、一样都挑不出来时拦下。
 * 这里是简体原文（单测对照用）；抛给界面的用 i18n.t('stocktake.scope.nothingPicked')，跟着当前语言
 */
export const NOTHING_PICKED = fixedT(SOURCE_LANGUAGE)('stocktake.scope.nothingPicked');

/** 「前几个等 N 类 / 处」用哪句 */
export type ScopeMoreKey = 'stocktake.scope.moreCategories' | 'stocktake.scope.moreLocations';

function noCategoryLabel(): string {
  return i18n.t('common.uncategorized');
}

function noLocationLabel(): string {
  return i18n.t('stocktake.scope.noLocation');
}

/** 分类、位置比较前的样子：去掉首尾空白，空串（和不是字符串的）当 null */
export function cleanScopeText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** 名称比较：按字符编码（UTF-16）比，null 排最后 */
function compareName(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left < right ? -1 : 1;
}

function kindOrder(kind: StocktakeKind): number {
  return STOCKTAKE_KINDS.indexOf(kind);
}

/** 一个分类项的键（页面上记选了哪些用）。规范化后分类不会是空串，null 和空串不会撞 */
export function categoryKey(kind: StocktakeKind, category: string | null): string {
  return `${kind}:${category ?? ''}`;
}

/** categoryKey 反过来：分类项的键还原成 {kind, category}；认不出为 null */
export function parseCategoryKey(key: string): StocktakeCategory | null {
  const at = key.indexOf(':');
  const kind = key.slice(0, at);
  if (at < 0 || !isStocktakeKind(kind)) return null;
  return { kind, category: key.slice(at + 1) || null };
}

/** 一个位置的键：「没填位置」是空串（规范化后的位置不会是空串） */
export function locationKey(location: string | null): string {
  return location ?? '';
}

export function parseLocationKey(key: string): string | null {
  return key || null;
}

/** 规范化分类列表：去空白、去重，按大类、再按名称排；不是列表、或一项都不剩时为 null */
export function normalizeCategories(value: unknown): StocktakeCategory[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const result: StocktakeCategory[] = [];
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== 'object') continue;
    const { kind, category } = entry as { kind?: unknown; category?: unknown };
    if (!isStocktakeKind(kind)) continue;
    const cleaned = cleanScopeText(category);
    const key = categoryKey(kind, cleaned);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ kind, category: cleaned });
  }
  result.sort((left, right) => kindOrder(left.kind) - kindOrder(right.kind) || compareName(left.category, right.category));
  return result.length ? result : null;
}

/** 规范化位置列表：去空白（空串当 null）、去重、按名称排（null 最后）；不是列表、或一项都不剩时为 null */
export function normalizeLocations(value: unknown): StocktakeLocation[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string | null>();
  for (const entry of value as unknown[]) {
    if (entry !== null && typeof entry !== 'string') continue;
    seen.add(cleanScopeText(entry));
  }
  const result = [...seen].sort(compareName);
  return result.length ? result : null;
}

export function normalizePicks(picks: { categories?: unknown; locations?: unknown } | null | undefined): StocktakePicks {
  return { categories: normalizeCategories(picks?.categories), locations: normalizeLocations(picks?.locations) };
}

/** 存进本机库的样子（JSON 字符串）；不挑为 null */
export function serializePickList(list: readonly unknown[] | null): string | null {
  return list && list.length ? JSON.stringify(list) : null;
}

function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function parseCategories(text: string | null | undefined): StocktakeCategory[] | null {
  return normalizeCategories(parseJson(text));
}

export function parseLocations(text: string | null | undefined): StocktakeLocation[] | null {
  return normalizeLocations(parseJson(text));
}

/** 判断挑选的一样东西：物品给大类、分类、位置；设备给 kind = devices、类别，位置为 null */
export type PickSubject = { kind: StocktakeKind; category: string | null; location: string | null };

/** 一样东西算不算进这次盘点（规则见文件开头）。picks 要是规范化过的 */
export function matchesPicks(subject: PickSubject, kinds: readonly StocktakeKind[], picks: StocktakePicks): boolean {
  if (!kinds.includes(subject.kind)) return false;
  if (picks.categories) {
    const ofKind = picks.categories.filter((entry) => entry.kind === subject.kind);
    if (ofKind.length) {
      const category = cleanScopeText(subject.category);
      if (!ofKind.some((entry) => entry.category === category)) return false;
    }
  }
  if (picks.locations && picks.locations.length) {
    if (subject.kind === 'devices') return false;
    if (!picks.locations.includes(cleanScopeText(subject.location))) return false;
  }
  return true;
}

/**
 * 一个办公点里各样东西按「大类 + 分类 + 位置」分组的件数（db 的 countStocktakeScope 用计数 SQL 得出，不把物品一样样读出来）。
 * 设备的位置为 null。开始盘点面板上的「这次要盘几样」、选分类和位置时每一项的样数都从这里算。
 */
export type ScopeGroup = PickSubject & { count: number };

export type ScopeCount = { total: number; byKind: Record<StocktakeKind, number> };

/** 按挑选规则数：和真正建盘点单时挑出来的一样多 */
export function countPicked(groups: readonly ScopeGroup[], kinds: readonly StocktakeKind[], picks: StocktakePicks): ScopeCount {
  const byKind: Record<StocktakeKind, number> = { food: 0, daily: 0, devices: 0 };
  for (const group of groups) {
    if (matchesPicks(group, kinds, picks)) byKind[group.kind] += group.count;
  }
  return { total: byKind.food + byKind.daily + byKind.devices, byKind };
}

/** 选项的排序：名称按字符编码比（同存下来的列表、同鸿蒙版），「没选分类」「没填位置」（null）排最后 */
const compareOption = compareName;

export type CategoryChoice = { kind: StocktakeKind; category: string | null; count: number };
export type CategoryChoiceGroup = { kind: StocktakeKind; total: number; choices: CategoryChoice[] };

/**
 * 开始盘点「选分类」的选项：所选大类各一组，列出这个办公点里用到的分类，各带样数；「没选分类」只在确实有没选分类的东西时列出。
 * 样数只算已经选的存放位置里的（选了位置时设备都是 0）。
 */
export function categoryChoices(groups: readonly ScopeGroup[], kinds: readonly StocktakeKind[], locations: StocktakeLocation[] | null): CategoryChoiceGroup[] {
  const picks: StocktakePicks = { categories: null, locations };
  return STOCKTAKE_KINDS.filter((kind) => kinds.includes(kind)).map((kind) => {
    const counts = new Map<string | null, number>();
    for (const group of groups) {
      if (group.kind !== kind) continue;
      const category = cleanScopeText(group.category);
      const counted = matchesPicks(group, [kind], picks) ? group.count : 0;
      counts.set(category, (counts.get(category) ?? 0) + counted);
    }
    const choices = [...counts.entries()]
      .map(([category, count]) => ({ kind, category, count }))
      .sort((left, right) => compareOption(left.category, right.category));
    return { kind, total: choices.reduce((sum, choice) => sum + choice.count, 0), choices };
  });
}

export type LocationChoice = { location: string | null; count: number };

/**
 * 开始盘点「选存放位置」的选项：所选的食品、日用品里用到过的位置，各带样数（只算已经选的分类里的）；
 * 「没填位置」只在确实有没填位置的物品时列出。设备没有存放位置，不在这里。没选食品、日用品时为空。
 */
export function locationChoices(groups: readonly ScopeGroup[], kinds: readonly StocktakeKind[], categories: StocktakeCategory[] | null): LocationChoice[] {
  const productKinds = kinds.filter((kind) => kind !== 'devices');
  if (!productKinds.length) return [];
  const picks: StocktakePicks = { categories, locations: null };
  const counts = new Map<string | null, number>();
  for (const group of groups) {
    if (group.kind === 'devices' || !productKinds.includes(group.kind)) continue;
    const location = cleanScopeText(group.location);
    const counted = matchesPicks(group, productKinds, picks) ? group.count : 0;
    counts.set(location, (counts.get(location) ?? 0) + counted);
  }
  return [...counts.entries()]
    .map(([location, count]) => ({ location, count }))
    .sort((left, right) => compareOption(left.location, right.location));
}

/** 分类项的显示名：同一个名字在两个大类里都有（如「其他」）时带上大类 */
function categoryLabels(categories: readonly StocktakeCategory[]): string[] {
  const kindsByName = new Map<string, Set<StocktakeKind>>();
  for (const entry of categories) {
    const name = categoryLabel(entry.category, entry.kind);
    kindsByName.set(name, (kindsByName.get(name) ?? new Set()).add(entry.kind));
  }
  return categories.map((entry) => {
    const name = categoryLabel(entry.category, entry.kind);
    return (kindsByName.get(name)?.size ?? 0) > 1 ? i18n.t('stocktake.scope.nameWithKind', { name, kind: STOCKTAKE_KIND_LABEL[entry.kind] }) : name;
  });
}

/** 分类的显示名：默认分类（食品、日用品的「其他」，设备的「电脑」这类）按当前语言翻，用户自己起的原样；没选分类的写「没选分类」 */
export function categoryLabel(category: string | null, kind: StocktakeKind): string {
  if (category === null) return noCategoryLabel();
  return kind === 'devices' ? deviceCategoryLabel(category, currentLanguage()) : stockCategoryLabel(category, currentLanguage());
}

export function locationLabel(location: string | null): string {
  return location ?? noLocationLabel();
}

/** 名字连起来，超过 max 个时写「前几个等 N 类」 */
function joinNames(names: readonly string[], max: number, more: ScopeMoreKey): string {
  const separator = i18n.t('format.listSeparator');
  if (names.length <= max) return names.join(separator);
  return i18n.t(more, { names: names.slice(0, max).join(separator), count: names.length });
}

/** 盘点范围里的分类（页面顶上、结果页的「范围」）：「零食、饮料冲调」，多了写「零食、饮料冲调、乳品等 5 类」；不挑为 null */
export function describeCategories(categories: readonly StocktakeCategory[] | null, max = 3): string | null {
  if (!categories || !categories.length) return null;
  return joinNames(categoryLabels(categories), max, 'stocktake.scope.moreCategories');
}

/** 盘点范围里的存放位置：「茶水间、仓库 A 货架 2」，多了写「…等 N 处」；不挑为 null */
export function describeLocations(locations: readonly StocktakeLocation[] | null, max = 3): string | null {
  if (!locations || !locations.length) return null;
  return joinNames(locations.map(locationLabel), max, 'stocktake.scope.moreLocations');
}

// ---- 开始盘点面板：选到的办公点已经有一次没完成的盘点时，面板里那张提示卡 ----

/** 提示卡要用到的那一次盘点的信息（盘点列表的一项 StocktakeListEntry 里都有） */
export type OpenStocktakeBrief = {
  startedAt: string;
  kinds: readonly StocktakeKind[];
  categories: readonly StocktakeCategory[] | null;
  locations: readonly StocktakeLocation[] | null;
  summary: { counted: number; total: number };
};

/** 提示卡标题：有几个办公点时写是哪个办公点（「广州有一次盘点还没完成」）；只有一个办公点时 placeName 传 null，不写名字 */
export function openStocktakeTitle(placeName: string | null): string {
  return placeName === null ? i18n.t('stocktake.scope.openTitle') : i18n.t('stocktake.scope.openTitleAt', { name: placeName });
}

/**
 * 提示卡上那一次盘点的说明：「11月29日 13:57 开始 · 食品、日用品 · 已盘 37 / 9000」（「已盘 37 / 9000」整段不断开）。
 * 范围的写法和盘点页顶部一样（盘哪些 · 挑的分类 · 挑的位置，没挑的不写）；办公点已经写在标题里，这里不写
 */
export function describeOpenStocktake(open: OpenStocktakeBrief, now: Date = new Date()): string {
  return [
    i18n.t('stocktake.startedAt', { time: formatDateTime(new Date(open.startedAt), currentLanguage(), now) }),
    describeKinds(open.kinds),
    describeCategories(open.categories),
    describeLocations(open.locations),
    // 「已盘 37 / 9000」整段不断开，排不下时一起挪到下一行：「已」「盘」之间加一个看不见、不让断行的字符（U+2060），空格用不换行的空格（U+00A0）
    i18n.t('stocktake.scope.openProgress', { counted: open.summary.counted, total: open.summary.total }),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * 「这次要盘 1286 样（食品 902、日用品 384）」括号里的：所选的几个大类各多少；挑了位置时设备写「设备不参与」（设备没有存放位置）。
 * 只盘一个大类、又没有要说明的时候不写括号
 */
export function describePickedCount(count: ScopeCount, kinds: readonly StocktakeKind[], picks: StocktakePicks = NO_PICKS): string {
  const devicesOut = kinds.includes('devices') && !!picks.locations?.length;
  const parts = STOCKTAKE_KINDS.filter((kind) => kinds.includes(kind)).map((kind) =>
    kind === 'devices' && devicesOut ? i18n.t('stocktake.scope.devicesExcluded') : `${STOCKTAKE_KIND_LABEL[kind]} ${count.byKind[kind]}`,
  );
  return parts.length > 1 || devicesOut ? i18n.t('stocktake.scope.pickedBreakdown', { parts: parts.join(i18n.t('format.listSeparator')) }) : '';
}

// ---- 盘点页里的「按分类看」「按存放位置看」：只改列表里显示哪些，不改盘点范围 ----

/** 盘点页列表里的一项要用到的（StocktakeItem 的一部分） */
export type ViewItem = CountedValues & {
  kind: StocktakeKind;
  itemType: 'product' | 'device';
  name: string;
  code: string | null;
  category: string | null;
  location: string | null;
};

/** 页内筛选：选了的分类（categoryKey）、位置；没选为 null（全部） */
export type ViewFilter = {
  categories: ReadonlySet<string> | null;
  locations: ReadonlySet<string | null> | null;
};

export const NO_VIEW_FILTER: ViewFilter = { categories: null, locations: null };

export function hasViewFilter(filter: ViewFilter): boolean {
  return !!filter.categories?.size || !!filter.locations?.size;
}

/** 按分类、位置看：选了位置时设备不显示（设备没有存放位置） */
export function matchesViewFilter(item: ViewItem, filter: ViewFilter): boolean {
  if (filter.categories?.size && !filter.categories.has(categoryKey(item.kind, item.category))) return false;
  if (filter.locations?.size) {
    if (item.itemType === 'device') return false;
    if (!filter.locations.has(item.location)) return false;
  }
  return true;
}

/** 列表里显示哪些：「全部 / 未盘 / 有差异」、搜索、按分类和位置看一起生效 */
export function filterViewItems<T extends ViewItem>(items: readonly T[], filter: ItemFilter, keyword: string, view: ViewFilter): T[] {
  const viewing = hasViewFilter(view);
  return items.filter(
    (item) => matchesFilter(item, filter) && matchesKeyword(item, keyword) && (!viewing || matchesViewFilter(item, view)),
  );
}

export type ViewSection<T> = { key: string; kind: StocktakeKind; title: string; data: T[] };

/**
 * 列表分组：平常按大类（「食品（120）」）；按分类看时按「大类 · 分类」分（「食品 · 零食（96）」），组的顺序同选分类时的顺序（名称按字符编码，没选分类的最后）。
 * items 已经按大类、名称排好，每组里还是这个顺序。
 */
export function groupViewItems<T extends ViewItem>(items: readonly T[], byCategory: boolean): ViewSection<T>[] {
  if (!byCategory) {
    return STOCKTAKE_KINDS.map((kind) => {
      const data = items.filter((item) => item.kind === kind);
      return { key: kind, kind, title: i18n.t('stocktake.scope.groupTitle', { kind: STOCKTAKE_KIND_LABEL[kind], count: data.length }), data };
    }).filter((section) => section.data.length > 0);
  }
  const buckets = new Map<string, { kind: StocktakeKind; category: string | null; data: T[] }>();
  for (const item of items) {
    const key = categoryKey(item.kind, item.category);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { kind: item.kind, category: item.category, data: [] };
      buckets.set(key, bucket);
    }
    bucket.data.push(item);
  }
  return [...buckets.entries()]
    .sort(([, left], [, right]) => kindOrder(left.kind) - kindOrder(right.kind) || compareOption(left.category, right.category))
    .map(([key, bucket]) => ({
      key,
      kind: bucket.kind,
      title: i18n.t('stocktake.scope.groupTitleCategory', {
        kind: STOCKTAKE_KIND_LABEL[bucket.kind],
        category: categoryLabel(bucket.category, bucket.kind),
        count: bucket.data.length,
      }),
      data: bucket.data,
    }));
}

export type ViewTally = { total: number; counted: number };

export type ViewCategoryOption = ViewTally & { key: string; category: string | null };
export type ViewCategoryGroup = ViewTally & { kind: StocktakeKind; options: ViewCategoryOption[] };
export type ViewLocationOption = ViewTally & { location: string | null };

function tallyAdd(tally: ViewTally, item: CountedValues): void {
  tally.total += 1;
  if (item.countedQty !== null) tally.counted += 1;
}

/** 「按分类看」的选项：这次盘点里有的大类、分类，各写已盘几样、共几样 */
export function viewCategoryGroups(items: readonly ViewItem[]): ViewCategoryGroup[] {
  const byKind = new Map<StocktakeKind, { tally: ViewTally; options: Map<string, ViewCategoryOption> }>();
  for (const item of items) {
    let group = byKind.get(item.kind);
    if (!group) {
      group = { tally: { total: 0, counted: 0 }, options: new Map() };
      byKind.set(item.kind, group);
    }
    tallyAdd(group.tally, item);
    const key = categoryKey(item.kind, item.category);
    let option = group.options.get(key);
    if (!option) {
      option = { key, category: item.category, total: 0, counted: 0 };
      group.options.set(key, option);
    }
    tallyAdd(option, item);
  }
  return STOCKTAKE_KINDS.filter((kind) => byKind.has(kind)).map((kind) => {
    const group = byKind.get(kind)!;
    return {
      kind,
      ...group.tally,
      options: [...group.options.values()].sort((left, right) => compareOption(left.category, right.category)),
    };
  });
}

/** 「按存放位置看」的选项：这次盘点里的物品用到的位置（设备没有位置，不算），各写已盘几样、共几样 */
export function viewLocationOptions(items: readonly ViewItem[]): ViewLocationOption[] {
  const options = new Map<string | null, ViewLocationOption>();
  for (const item of items) {
    if (item.itemType === 'device') continue;
    let option = options.get(item.location);
    if (!option) {
      option = { location: item.location, total: 0, counted: 0 };
      options.set(item.location, option);
    }
    tallyAdd(option, item);
  }
  return [...options.values()].sort((left, right) => compareOption(left.location, right.location));
}

/** 下拉按钮上的字：「分类：全部」「分类：零食等 2 类」「位置：茶水间」 */
export function describeViewPick(names: readonly string[], more: ScopeMoreKey): string {
  if (!names.length) return i18n.t('common.all');
  return names.length === 1 ? names[0] : i18n.t(more, { names: names[0], count: names.length });
}
