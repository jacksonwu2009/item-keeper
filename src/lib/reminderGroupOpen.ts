import type { SQLiteDatabase } from 'expo-sqlite';

import type { Tone } from '../components/ui';
import { listDevices } from '../db/devices';
import { listOffices } from '../db/offices';
import { loadExpiryGroup, loadLowStockGroup } from '../db/reminderGroup';
import { getSettings } from '../db/settings';
import { todayStr } from './dates';
import { deviceSearchText, stockSearchText } from './listSearch';
import { peekPage, prefetchPage, readPage } from './pageReads';
import {
  expiryRowText,
  lowStockRowText,
  shortDateIn,
  showKindFor,
  sortLowStock,
  warrantyChipText,
  warrantySoonDevices,
  type ReminderGroup,
} from './reminderList';
import type { PlanProduct } from './reminderPlan';

/**
 * 提醒明细页（app/reminders/[group].tsx）打开时读的这一组：首页手指按下「已过期」「快到期」「库存不足」「保修快到期」的数字块、
 * 「查看全部」时就开始读（prefetchReminderGroup），明细页打开时已经读好就直接画（peekReminderGroup），不先空着；
 * 回到这一页、再次打开时数据没变过就用上次读好的，不重读、不重画（lib/pageReads）。
 * 已过期、快到期、库存不足在本机库里只挑这一组的物品（db/reminderGroup），规则和原来读出全部物品、批次再用 statusForDay 挑的一样。
 * key 带上今天：过了零点「已过期」「快到期」要重新挑。
 */

/**
 * 列表的一行（读数据时就算好，滚动、搜索时不再算）：点了打开物品或设备详情；
 * searchText：拿来比搜索关键词的文字，和物品列表、设备列表用同一个函数算（lib/listSearch）
 */
export type ReminderItem = {
  key: string;
  title: string;
  subtitle: string;
  chip: { text: string; tone: Tone };
  open: { pathname: '/stock/[id]' | '/device/[id]'; id: number } | null;
  searchText: string | null;
};

export type ReminderGroupData = { items: ReminderItem[] };

/** 打开哪一组：办公点（标题栏右上角选的）、是不是家用场景（才有保修快到期）、要不要在说明里写办公点（全部办公点、不止一个办公点时） */
export type ReminderGroupOpen = { officeId: number | null; group: ReminderGroup; homeScene: boolean; showOffice: boolean };

function productTarget(product: PlanProduct): ReminderItem['open'] {
  return product.id === undefined ? null : { pathname: '/stock/[id]', id: product.id };
}

function productSearchText(product: PlanProduct): string | null {
  return product.searchFields ? stockSearchText(product.searchFields) : null;
}

/**
 * 这一组的各行：和提醒页一样，不管关没关某类提醒都列出来；排序同提醒页（过期按天数，库存不足按 sortLowStock，保修按剩几天）。
 * 保修快到期只在家用场景有；全部办公点、不止一个办公点时说明前面加办公点名
 */
async function loadGroup(db: SQLiteDatabase, open: ReminderGroupOpen): Promise<ReminderGroupData> {
  const { officeId, group } = open;
  const today = todayStr();
  if (group === 'lowStock') {
    const entries = sortLowStock(await loadLowStockGroup(db, officeId));
    const showKind = showKindFor(entries);
    return {
      items: entries.map((entry) => {
        const text = lowStockRowText(entry, showKind);
        return {
          key: `${entry.product.id ?? entry.name}-low`,
          title: entry.name,
          subtitle: text.subtitle,
          chip: { text: text.chip, tone: entry.qty <= 0 ? 'danger' : 'warn' },
          open: productTarget(entry.product),
          searchText: productSearchText(entry.product),
        };
      }),
    };
  }
  if (group === 'expired' || group === 'expiring') {
    const settings = await getSettings(db);
    const entries = await loadExpiryGroup(db, officeId, group, settings, today);
    const showKind = showKindFor(entries);
    return {
      items: entries.map((entry) => {
        const text = expiryRowText(entry, today, showKind);
        return {
          key: `${entry.product.id ?? entry.name}-${entry.expiryDate}`,
          title: entry.name,
          subtitle: text.subtitle,
          chip: { text: text.chip, tone: group === 'expired' ? 'danger' : 'warn' },
          open: productTarget(entry.product),
          searchText: productSearchText(entry.product),
        };
      }),
    };
  }
  if (!open.homeScene) return { items: [] };
  const [devices, offices] = await Promise.all([listDevices(db, officeId), open.showOffice ? listOffices(db) : Promise.resolve(null)]);
  const officeNames = offices ? new Map(offices.map((item) => [item.id, item.name])) : null;
  return {
    items: warrantySoonDevices(devices, today).map(({ device, daysLeft }) => ({
      key: String(device.id),
      title: device.name,
      subtitle: [
        officeNames && (officeNames.get(device.officeId) ?? ''),
        device.category,
        device.warrantyUntil && `保修到 ${shortDateIn(device.warrantyUntil, today)}`,
      ]
        .filter(Boolean)
        .join(' · '),
      chip: { text: warrantyChipText(daysLeft), tone: 'warn' },
      open: { pathname: '/device/[id]', id: device.id },
      searchText: deviceSearchText(device),
    })),
  };
}

function groupKey(open: ReminderGroupOpen): string {
  return `提醒明细|${open.group}|${open.officeId ?? 'all'}|${open.homeScene ? '家用' : '办公'}|${open.showOffice ? 1 : 0}|${todayStr()}`;
}

/** 明细页读：数据没变过、同样条件读过（或正在读）的就用那一份 */
export function readReminderGroup(db: SQLiteDatabase, open: ReminderGroupOpen): Promise<ReminderGroupData> {
  return readPage(db, groupKey(open), () => loadGroup(db, open));
}

/** 首页手指按下某一组的数字块、「查看全部」时调：开始读明细页要的（条件和明细页打开后看的一样） */
export function prefetchReminderGroup(db: SQLiteDatabase, open: ReminderGroupOpen): void {
  prefetchPage(db, groupKey(open), () => loadGroup(db, open));
}

/** 明细页打开时：按下时已经读好的（数据没变过），没有返回 undefined */
export function peekReminderGroup(db: SQLiteDatabase, open: ReminderGroupOpen): ReminderGroupData | undefined {
  return peekPage<ReminderGroupData>(db, groupKey(open));
}
