/**
 * 提醒页的列表：每组只显示前几样，其余点「查看全部」；每行的文字尽量短，手机上一行放得下。纯函数，有单测。
 * 鸿蒙版提醒页用同一套规则。
 */
import { deviceCategoryLabel } from '../i18n/builtins/devices';
import { categoryLabel, unitLabel } from '../i18n/builtins/stock';
import { currentLanguage } from '../i18n/current';
import { formatDate, formatNumber } from '../i18n/format';
import { i18n } from '../i18n/i18n';
import type { Language } from '../i18n/languages';
import { describeDaysLeft } from './dates';
import { searchKeyword } from './listSearch';
import type { ExpiryEntry, LowStockEntry } from './reminderPlan';
import { displayQty } from './stock';
import { warrantyStatus } from './warranty';
import { compareDefault } from './collate';

/** 提醒页每组最多显示几样 */
export const REMINDER_PREVIEW_LIMIT = 5;

/** 「查看全部」能打开的几组 */
export type ReminderGroup = 'expired' | 'expiring' | 'lowStock' | 'warranty';

export const REMINDER_GROUPS: readonly ReminderGroup[] = ['expired', 'expiring', 'lowStock', 'warranty'];

/** 各组的标题：按当前语言，读的时候取 */
export const REMINDER_GROUP_TITLES: Readonly<Record<ReminderGroup, string>> = {
  get expired() {
    return i18n.t('common.status.expired');
  },
  get expiring() {
    return i18n.t('common.status.expiring');
  },
  get lowStock() {
    return i18n.t('common.status.lowStock');
  },
  get warranty() {
    return i18n.t('reminders.groups.warrantyDevices');
  },
};

export function isReminderGroup(value: unknown): value is ReminderGroup {
  return typeof value === 'string' && (REMINDER_GROUPS as readonly string[]).includes(value);
}

/** 前几样和还剩几样没显示 */
export function previewOf<T>(items: readonly T[], limit: number = REMINDER_PREVIEW_LIMIT): { shown: T[]; hidden: number } {
  return { shown: items.slice(0, limit), hidden: Math.max(0, items.length - limit) };
}

/** 「查看全部 12 样」 */
export function moreText(total: number): string {
  return i18n.t('reminders.list.viewAll', { count: total });
}

/** 日期：和今天同一年只写月日（11月18日），不同年写全（2027年1月3日）；写法按语言 */
export function shortDateIn(date: string, today: string, lang: Language = currentLanguage()): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return formatDate({ year, month, day }, date.slice(0, 4) === today.slice(0, 4) ? 'monthDay' : 'full', lang);
}

/** 这一组里食品、日用品都有（明细页显示大类切换）；只有一种就不显示 */
export function showKindFor(entries: readonly { product: { kind?: string } }[]): boolean {
  return new Set(entries.map((entry) => entry.product.kind)).size > 1;
}

export type RowText = { subtitle: string; chip: string };

/** 下面一行开头写分类、存放位置（没有的不写；默认分类按语言翻，用户自己填的原样）；不写大类（明细页上面有大类切换，看分类也知道） */
function placeOf(product: { category?: string | null; location?: string | null }, lang: Language): (string | null)[] {
  return [product.category ? categoryLabel(product.category, lang) : null, product.location ?? null];
}

/** 一行的几段用「 · 」连起来（没有的不写） */
function joinRowParts(parts: readonly (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join(i18n.t('reminders.row.separator'));
}

/** 数量和单位：「2 盒」（默认单位按语言翻） */
function qtyText(qty: number, unit: string, lang: Language): string {
  return `${displayQty(qty, lang)} ${unitLabel(unit, lang)}`;
}

/** 已过期、快到期的一行（提醒首页、明细页）：下面一行写分类、位置、哪天到期，右边标签写还有几天和这批剩多少 */
export function expiryRowText(entry: ExpiryEntry, today: string): RowText {
  const lang = currentLanguage();
  const subtitle = joinRowParts([...placeOf(entry.product, lang), i18n.t('reminders.row.expiresOn', { date: shortDateIn(entry.expiryDate, today, lang) })]);
  return { subtitle, chip: joinRowParts([describeDaysLeft(entry.daysLeft), qtyText(entry.quantity, entry.product.unit, lang)]) };
}

/** 库存不足的一行（提醒首页、明细页）：下面一行写分类、位置、下限，右边标签写剩多少 */
export function lowStockRowText(entry: LowStockEntry): RowText {
  const lang = currentLanguage();
  const unit = unitLabel(entry.unit, lang);
  const threshold = i18n.t('reminders.row.threshold', { qty: displayQty(entry.product.lowStockThreshold ?? 0, lang), unit });
  return {
    subtitle: joinRowParts([...placeOf(entry.product, lang), threshold]),
    chip: i18n.t('reminders.row.remaining', { qty: displayQty(entry.qty, lang), unit }),
  };
}

/** 库存不足按缺得多少排：一点没有的在前，再按剩下的占下限的比例从小到大 */
export function sortLowStock(entries: readonly LowStockEntry[]): LowStockEntry[] {
  const ratio = (entry: LowStockEntry) => {
    const threshold = entry.product.lowStockThreshold ?? 0;
    return threshold > 0 ? entry.qty / threshold : entry.qty;
  };
  return [...entries].sort((left, right) => ratio(left) - ratio(right) || left.qty - right.qty || compareDefault(left.name, right.name));
}

/** 保修 30 天内到期（含今天）的设备，最快到期的在前（家庭场景提醒页那一组） */
export function warrantySoonDevices<T extends { warrantyUntil: string | null }>(
  devices: readonly T[],
  today: string,
): { device: T; daysLeft: number }[] {
  return devices
    .map((device) => ({ device, status: warrantyStatus(device.warrantyUntil, today) }))
    .filter((entry) => entry.status?.level === 'soon')
    .map((entry) => ({ device: entry.device, daysLeft: entry.status?.daysLeft ?? 0 }))
    .sort((left, right) => left.daysLeft - right.daysLeft);
}

/**
 * 保修快到期那一行的说明（提醒首页、明细页）：办公点名（全部办公点、不止一个办公点时写，调用方给已经按语言写好的名字，不写给 null）、
 * 类别（默认类别按语言翻，用户自己填的原样）、保修到哪天
 */
export function warrantyRowSubtitle(device: { category: string | null; warrantyUntil: string | null }, today: string, officeName: string | null): string {
  const lang = currentLanguage();
  return joinRowParts([
    officeName,
    device.category && deviceCategoryLabel(device.category, lang),
    device.warrantyUntil && i18n.t('common.warrantyUntil', { date: shortDateIn(device.warrantyUntil, today, lang) }),
  ]);
}

/** 保修快到期那一行的标签：「剩 12 天」/「今天到期」 */
export function warrantyChipText(daysLeft: number): string {
  return daysLeft > 0 ? i18n.t('reminders.row.warrantyDaysLeft', { count: daysLeft }) : i18n.t('common.dates.dueToday');
}

/**
 * 明细页按搜索框过滤：每行的 searchText 由物品列表（或设备列表）的同一个函数算好（lib/listSearch），包含关键词就留下。
 * 没在搜时原样返回同一个数组；searchText 为 null 的行（没有搜索用的字段）搜的时候不留。
 */
export function filterReminderItems<T extends { searchText: string | null }>(items: T[], query: string): T[] {
  const keyword = searchKeyword(query);
  if (!keyword) return items;
  return items.filter((item) => item.searchText !== null && item.searchText.includes(keyword));
}

/** 明细页标题：没在搜时「已过期（208）」，搜的时候「已过期（3/208）」（搜到几条/一共几条）；matched 为 null 是没在搜 */
export function reminderGroupTitle(title: string, total: number, matched: number | null): string {
  const lang = currentLanguage();
  const totalText = formatNumber(total, lang);
  return matched === null
    ? i18n.t('reminders.list.titleCount', { title, total: totalText })
    : i18n.t('reminders.list.titleMatched', { title, matched: formatNumber(matched, lang), total: totalText });
}

/** 搜不到时的提示：「没有找到「可乐」」 */
export function noMatchTitle(query: string): string {
  return i18n.t('common.noMatch', { keyword: query.trim() });
}
