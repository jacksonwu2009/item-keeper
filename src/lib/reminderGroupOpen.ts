import type { SQLiteDatabase } from 'expo-sqlite';

import type { Tone } from '../components/ui';
import { listDevices } from '../db/devices';
import { listOffices } from '../db/offices';
import { loadExpiryGroupSlice, loadLowStockGroupSlice } from '../db/reminderGroup';
import { getSettings, type AppSettings } from '../db/settings';
import { formatSignature } from '../i18n/current';
import { todayStr } from './dates';
import { deviceSearchText, stockSearchText } from './listSearch';
import { peekPage, prefetchPage, readPage, refreshPage } from './pageReads';
import {
  expiryRowText,
  lowStockRowText,
  warrantyChipText,
  warrantyRowSubtitle,
  warrantySoonDevices,
  type ReminderGroup,
} from './reminderList';
import type { ReminderFilterFields } from './reminderFilter';
import type { ExpiryEntry, LowStockEntry, PlanProduct } from './reminderPlan';
import { isStockKind } from './stock';
import { cleanScopeText } from './stocktakeScope';

/**
 * 提醒明细页（app/reminders/[group].tsx）打开时读的这一组。已过期、快到期、库存不足在本机库里只挑这一组的物品（db/reminderGroup），
 * 规则和原来读出全部物品、批次再用 statusForDay 挑的一样。一组可能几千样（10 倍数据时已过期 5717 样），分两步：
 * - 第一段（readReminderGroupFirst）：整组排好以后的前几十行，带上整组几样。首页手指按下「已过期」「快到期」「库存不足」「保修快到期」的数字块、
 *   「查看全部」时就开始读（prefetchReminderGroup），明细页打开时已经读好就直接画（peekReminderGroup），不先空着；
 *   只读几十行，读库、转成对象、拼行都很快，不会拖住页面滑进来；
 * - 整组（readReminderGroup）：页面打开动画结束以后再接着读（第一段读过就接着用，后面的一段一段读：一次读几千行时 JS 要一口气转换、
 *   拼好每一行，这期间点按、滑动都没反应），读全了换上整组，搜索在整组里过滤。
 *   整组读好以后再次打开、回到这一页时数据没变过就用这一份（直接画整组），不重读、不重画（lib/pageReads）。
 * 保修快到期（设备，家用场景才有）本来就不多，第一段就是整组。
 * key 带上今天：过了零点「已过期」「快到期」要重新挑。
 */

/**
 * 列表的一行（读数据时就算好，滚动、搜索时不再算）：点了打开物品或设备详情；
 * searchText：拿来比搜索关键词的文字，和物品列表、设备列表用同一个函数算（lib/listSearch）；
 * kind、category、location：按它们筛（lib/reminderFilter），设备的大类是 devices、没有存放位置
 */
export type ReminderItem = ReminderFilterFields & {
  key: string;
  title: string;
  subtitle: string;
  chip: { text: string; tone: Tone };
  open: { pathname: '/stock/[id]' | '/device/[id]'; id: number } | null;
  searchText: string | null;
};

/**
 * 这一组（或它的第一段）：total 是整组几样；complete：整组都在 items 里了（第一段读到的就是整组时也是 true）；
 * today：这一组按哪天挑的（接着读的各段照这个）；showKind：这一组里食品、日用品都有（按整组算，明细页显示大类切换）
 */
export type ReminderGroupData = { items: ReminderItem[]; total: number; complete: boolean; today: string; showKind: boolean };

/** 第一段读几行：手机一屏放得下十来行，多读一些，打开后马上往下滑几屏也有 */
const FIRST_SLICE_ROWS = 50;
/** 后面的每次接着读几行：分成几百行一段，每段之间界面照常响应 */
const MORE_SLICE_ROWS = 500;

/** 打开哪一组：办公点（标题栏右上角选的）、是不是家用场景（才有保修快到期）、要不要在说明里写办公点（全部办公点、不止一个办公点时） */
export type ReminderGroupOpen = { officeId: number | null; group: ReminderGroup; homeScene: boolean; showOffice: boolean };

function productTarget(product: PlanProduct): ReminderItem['open'] {
  return product.id === undefined ? null : { pathname: '/stock/[id]', id: product.id };
}

function productSearchText(product: PlanProduct): string | null {
  return product.searchFields ? stockSearchText(product.searchFields) : null;
}

/** 按它筛的大类、分类、存放位置 */
function productFilterFields(product: PlanProduct): ReminderFilterFields {
  return { kind: isStockKind(product.kind) ? product.kind : null, category: product.category ?? null, location: product.location ?? null };
}

/** 库存不足的一行 */
function lowStockItem(entry: LowStockEntry): ReminderItem {
  const text = lowStockRowText(entry);
  return {
    ...productFilterFields(entry.product),
    key: `${entry.product.id ?? entry.name}-low`,
    title: entry.name,
    subtitle: text.subtitle,
    chip: { text: text.chip, tone: entry.qty <= 0 ? 'danger' : 'warn' },
    open: productTarget(entry.product),
    searchText: productSearchText(entry.product),
  };
}

/** 已过期、快到期的一行 */
function expiryItem(group: 'expired' | 'expiring', entry: ExpiryEntry, today: string): ReminderItem {
  const text = expiryRowText(entry, today);
  return {
    ...productFilterFields(entry.product),
    key: `${entry.product.id ?? entry.name}-${entry.expiryDate}`,
    title: entry.name,
    subtitle: text.subtitle,
    chip: { text: text.chip, tone: group === 'expired' ? 'danger' : 'warn' },
    open: productTarget(entry.product),
    searchText: productSearchText(entry.product),
  };
}

/** 已过期、快到期、库存不足的一段：从第 offset 行起最多 limit 行，拼成页面上的行；total、showKind 按整组（读到了行才有，见 db/reminderGroup） */
async function readSlice(
  db: SQLiteDatabase,
  officeId: number | null,
  group: 'expired' | 'expiring' | 'lowStock',
  today: string,
  offset: number,
  limit: number,
  settings: AppSettings,
): Promise<{ items: ReminderItem[]; total: number | null; showKind: boolean | null }> {
  if (group === 'lowStock') {
    const slice = await loadLowStockGroupSlice(db, officeId, offset, limit);
    return { items: slice.entries.map((entry) => lowStockItem(entry)), total: slice.total, showKind: slice.showKind };
  }
  const slice = await loadExpiryGroupSlice(db, officeId, group, settings, today, offset, limit);
  return { items: slice.entries.map((entry) => expiryItem(group, entry, today)), total: slice.total, showKind: slice.showKind };
}

/**
 * 第一段：和提醒页一样，不管关没关某类提醒都列出来；排序同提醒页（过期按天数，库存不足按 sortLowStock，保修按剩几天）。
 * 保修快到期只在家用场景有，整组一次读完；全部办公点、不止一个办公点时说明前面加办公点名
 */
async function loadFirst(db: SQLiteDatabase, open: ReminderGroupOpen): Promise<ReminderGroupData> {
  const { officeId, group } = open;
  const today = todayStr();
  if (group === 'lowStock' || group === 'expired' || group === 'expiring') {
    const settings = await getSettings(db);
    const slice = await readSlice(db, officeId, group, today, 0, FIRST_SLICE_ROWS, settings);
    const total = slice.total ?? 0;
    return { items: slice.items, total, complete: slice.items.length >= total, today, showKind: slice.showKind ?? false };
  }
  const items = await loadWarranty(db, open, today);
  return { items, total: items.length, complete: true, today, showKind: false };
}

/** 整组：第一段（数据没变过就用读过的那一份）+ 后面一段一段接着读的（各段的「今天」用第一段的） */
async function loadWhole(db: SQLiteDatabase, open: ReminderGroupOpen): Promise<ReminderGroupData> {
  const first = await readReminderGroupFirst(db, open);
  const group = open.group;
  if (first.complete || group === 'warranty') return first;
  const settings = await getSettings(db);
  const items = [...first.items];
  for (;;) {
    const slice = await readSlice(db, open.officeId, group, first.today, items.length, MORE_SLICE_ROWS, settings);
    items.push(...slice.items);
    if (slice.items.length < MORE_SLICE_ROWS) break;
  }
  return { ...first, items, complete: true };
}

/** 保修快到期的设备（家用场景）：最快到期的在前 */
async function loadWarranty(db: SQLiteDatabase, open: ReminderGroupOpen, today: string): Promise<ReminderItem[]> {
  const { officeId } = open;
  if (!open.homeScene) return [];
  const [devices, offices] = await Promise.all([listDevices(db, officeId), open.showOffice ? listOffices(db) : Promise.resolve(null)]);
  const officeNames = offices ? new Map(offices.map((item) => [item.id, item.name])) : null;
  return warrantySoonDevices(devices, today).map(({ device, daysLeft }) => ({
    key: String(device.id),
    title: device.name,
    subtitle: warrantyRowSubtitle(device, today, officeNames && (officeNames.get(device.officeId) ?? null)),
    chip: { text: warrantyChipText(daysLeft), tone: 'warn' },
    open: { pathname: '/device/[id]', id: device.id },
    searchText: deviceSearchText(device),
    kind: 'devices' as const,
    category: cleanScopeText(device.category),
    location: null,
  }));
}

// 读好的行里的字是按语言写好的（日期、标签、默认分类和单位、办公点名），语言、币种变了不能接着用：键里带上 formatSignature()
function groupKey(open: ReminderGroupOpen): string {
  return `提醒明细|${open.group}|${open.officeId ?? 'all'}|${open.homeScene ? '家用' : '办公'}|${open.showOffice ? 1 : 0}|${todayStr()}|${formatSignature()}`; // i18n-allow: 缓存的键
}

function firstKey(open: ReminderGroupOpen): string {
  return `提醒明细第一段|${open.group}|${open.officeId ?? 'all'}|${open.homeScene ? '家用' : '办公'}|${open.showOffice ? 1 : 0}|${todayStr()}|${formatSignature()}`; // i18n-allow: 缓存的键
}

/** 第一段：数据没变过、同样条件读过（或正在读）的就用那一份 */
export function readReminderGroupFirst(db: SQLiteDatabase, open: ReminderGroupOpen): Promise<ReminderGroupData> {
  return readPage(db, firstKey(open), () => loadFirst(db, open));
}

/** 整组：数据没变过、同样条件读过（或正在读）的就用那一份 */
export function readReminderGroup(db: SQLiteDatabase, open: ReminderGroupOpen): Promise<ReminderGroupData> {
  return readPage(db, groupKey(open), () => loadWhole(db, open));
}

/**
 * 首页手指按下某一组的数字块、「查看全部」时调（条件和明细页打开后看的一样）：开始读第一段；
 * 整组读过、数据没变过的，确认一下，打开时直接画整组
 */
export function prefetchReminderGroup(db: SQLiteDatabase, open: ReminderGroupOpen): void {
  prefetchPage(db, firstKey(open), () => loadFirst(db, open));
  refreshPage(db, groupKey(open)).catch(() => undefined);
}

/** 明细页打开时：按下时已经读好的（数据没变过）整组，没有就第一段，都没有返回 undefined */
export function peekReminderGroup(db: SQLiteDatabase, open: ReminderGroupOpen): ReminderGroupData | undefined {
  return peekPage<ReminderGroupData>(db, groupKey(open)) ?? peekPage<ReminderGroupData>(db, firstKey(open));
}
