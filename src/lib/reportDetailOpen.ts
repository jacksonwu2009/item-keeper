import type { SQLiteDatabase } from 'expo-sqlite';

import { loadDetailPage } from '../db/reportOverview';
import { formatSignature } from '../i18n/current';
import { getSettings } from '../db/settings';
import { todayStr } from './dates';
import { peekPage, prefetchPage, readPage } from './pageReads';
import { periodRange, type ReportPeriodKey } from './report';
import {
  DETAIL_PAGE_SIZE,
  detailListsProducts,
  type DeviceStatusFilter,
  type ReportDetailKind,
  type ReportDetailPage,
  type ReportDetailQuery,
} from './reportOverview';
import type { StockKind } from './stock';

/**
 * 报表明细（app/report-detail.tsx）打开时读的第一页：报表首页按下「更多」或大数字时就开始读（prefetchReportDetail），
 * 明细页打开时已经读好就直接画（peekReportDetail）；换筛选、再次打开同样条件时，数据没变过就用上次读好的（lib/pageReads）。
 * 按下时读和页面打开后读用同一套拼条件的函数（detailQueryOf），条件一致才对得上。单机版、联网版这个文件一样。
 */

/** 明细页打开时带过来的：哪一种明细、办公点、时间段、设备的状态筛选（点「保修快到期」进来的） */
export type DetailOpenParams = {
  kind: ReportDetailKind;
  officeId: number | null;
  periodKey: ReportPeriodKey;
  deviceStatus: DeviceStatusFilter;
};

/** 打开时定下来的时间段和今天，翻页、换筛选都不变 */
export type DetailBase = { startIso: string; endIso: string; label: string; today: string };

/** 明细页上的筛选：大类、分类、搜索词（已转小写）、设备状态 */
export type DetailFilters = { stockKind: StockKind | null; category: string; search: string; deviceStatus: DeviceStatusFilter };

export function detailBase(periodKey: ReportPeriodKey, now: Date = new Date()): DetailBase {
  const period = periodRange(periodKey, now);
  return { startIso: period.startIso, endIso: period.endIso, label: period.label, today: todayStr(now) };
}

/** 刚打开时的筛选：全部大类、全部分类、不搜、设备状态照带过来的 */
export function initialDetailFilters(open: DetailOpenParams): DetailFilters {
  return { stockKind: null, category: '', search: '', deviceStatus: open.deviceStatus };
}

/** 明细查询的条件（页面、按下时读都用这个拼）：物品类不看设备状态，设备不看大类 */
export function detailQueryOf(open: DetailOpenParams, base: DetailBase, leadDays: number, filters: DetailFilters): ReportDetailQuery {
  const products = detailListsProducts(open.kind);
  return {
    kind: open.kind,
    officeId: open.officeId,
    startIso: base.startIso,
    endIso: base.endIso,
    today: base.today,
    leadDays,
    stockKind: products ? filters.stockKind : null,
    category: filters.category || null,
    search: filters.search,
    deviceStatus: products ? 'all' : filters.deviceStatus,
  };
}

/** 这个条件的第一页：数据没变过、同样条件读过（或正在读）的就用那一份 */
export function readDetailFirstPage(db: SQLiteDatabase, query: ReportDetailQuery): Promise<ReportDetailPage> {
  return readPage(db, `报表明细|${JSON.stringify(query)}`, () => loadDetailPage(db, query, 0, DETAIL_PAGE_SIZE)); // i18n-allow: 缓存的键
}

/** 打开明细页时要的：到期前几天（快到期名单用，读设置）、时间段、第一页的条件和结果 */
export type DetailOpening = { base: DetailBase; leadDays: number; query: ReportDetailQuery; page: ReportDetailPage };

/** 读好的里面有按语言写的时间段名字：键带上语言和币种，换了就重读 */
function openingKey(open: DetailOpenParams, today: string): string {
  return `报表明细打开|${open.kind}|${open.officeId ?? 'all'}|${open.periodKey}|${open.deviceStatus}|${today}|${formatSignature()}`; // i18n-allow: 缓存的键
}

async function loadOpening(db: SQLiteDatabase, open: DetailOpenParams): Promise<DetailOpening> {
  const base = detailBase(open.periodKey);
  const settings = await getSettings(db);
  const query = detailQueryOf(open, base, settings.expiryLeadDays, initialDetailFilters(open));
  return { base, leadDays: settings.expiryLeadDays, query, page: await readDetailFirstPage(db, query) };
}

/** 报表首页手指按下「更多」、大数字时调：开始读明细页的第一页 */
export function prefetchReportDetail(db: SQLiteDatabase, open: DetailOpenParams): void {
  prefetchPage(db, openingKey(open, todayStr()), () => loadOpening(db, open));
}

/** 明细页打开时：按下时已经读好的（数据没变过），没有返回 undefined */
export function peekReportDetail(db: SQLiteDatabase, open: DetailOpenParams): DetailOpening | undefined {
  return peekPage<DetailOpening>(db, openingKey(open, todayStr()));
}
