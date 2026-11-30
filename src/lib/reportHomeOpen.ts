import type { SQLiteDatabase } from 'expo-sqlite';

import { formatSignature } from '../i18n/current';
import { i18n } from '../i18n/i18n';
import { loadOverviewRows } from '../db/reportOverview';
import { getSettings } from '../db/settings';
import { todayStr } from './dates';
import { peekPage, prefetchPage, readPage } from './pageReads';
import { PERIOD_KEYS, periodRange, type ReportPeriodKey } from './report';
import { buildOverview, periodBuckets, type HolderRow, type ReportOverview } from './reportOverview';

/**
 * 报表首页（app/report.tsx）一个办公点、一个时间段要画的数据，照单据页、报表明细的做法（lib/pageReads）：
 * - 首页手指按下「报表」时就开始读「本月」（prefetchReportHome），首页读好、空闲时也先读一遍；
 *   报表页打开时已经读好就直接画（peekReportHome），不放灰色占位；
 * - 回到这一页、再次打开、切回读过的时间段时，库里数据没变过就用上次读好的，不重读；
 * - 画好以后空闲时把同一个办公点的其余几个时间段也读好（preloadOtherPeriods），切过去时不用等。
 * 读到的直接整理成画图用的样子（buildOverview），同一份数据给回同一个对象，图不重画。
 * 网页版每次都要等服务端、也查不了库里数据变没变（每次都重读），提前读了也用不上：首页空闲时、画好以后都不提前读（调的地方判断）。
 * 单机版、联网版这个文件一样。
 */
export type ReportHomeData = {
  /** 办公点和时间段（reportHomeKey） */
  key: string;
  periodLabel: string;
  /** 进货柱状图的标题：进货金额按周 / 按月（按读的时候的语言写） */
  columnsTitle: string;
  overview: ReportOverview;
  /** 借着设备的人（联网版「设备按部门」用） */
  holders: HolderRow[];
  /** 读到的数（比对用：重读以后数都没变，就接着用正在显示的那一份） */
  rowsJson: string;
};

/**
 * 页面上区分「现在显示的是哪个条件的」：办公点（null 是全部）+ 时间段 + 语言和币种
 * （读出来的结果里金额、柱子的标签是按语言、币种写好的字，换了就要重读，不能接着用旧的）
 */
export function reportHomeKey(officeId: number | null, periodKey: ReportPeriodKey): string {
  return `${officeId ?? 'all'}:${periodKey}:${formatSignature()}`;
}

/** 记在 pageReads 里的 key：条件 + 今天（过了零点「本月」「今年」等跟着变）。到期前几天在设置表里，改了算数据变了，会重读 */
function cacheKey(officeId: number | null, periodKey: ReportPeriodKey, now: Date): string {
  return `报表首页|${reportHomeKey(officeId, periodKey)}|${todayStr(now)}`; // i18n-allow: 缓存的键
}

async function loadReportHome(db: SQLiteDatabase, officeId: number | null, periodKey: ReportPeriodKey, now: Date): Promise<ReportHomeData> {
  const settings = await getSettings(db);
  const period = periodRange(periodKey, now);
  const buckets = periodBuckets(periodKey, now);
  const labels = buckets.map((bucket) => bucket.label);
  const rows = await loadOverviewRows(db, officeId, period, buckets, todayStr(now), settings.expiryLeadDays);
  return {
    key: reportHomeKey(officeId, periodKey),
    periodLabel: period.label,
    columnsTitle: periodKey === 'thisMonth' || periodKey === 'lastMonth' ? i18n.t('report.purchases.chartByWeek') : i18n.t('report.purchases.chartByMonth'),
    overview: buildOverview(rows, labels),
    holders: rows.holders,
    rowsJson: JSON.stringify([rows, labels]),
  };
}

/** 报表页读：数据没变过、同样条件读过（或正在读）的就用那一份 */
export function readReportHome(db: SQLiteDatabase, officeId: number | null, periodKey: ReportPeriodKey): Promise<ReportHomeData> {
  const now = new Date();
  return readPage(db, cacheKey(officeId, periodKey, now), () => loadReportHome(db, officeId, periodKey, now));
}

/** 首页手指按下「报表」、首页空闲时调：开始读报表页打开时看的（办公点和报表页打开后一样：标题栏右上角选的；时间段「本月」） */
export function prefetchReportHome(db: SQLiteDatabase, officeId: number | null, periodKey: ReportPeriodKey = 'thisMonth'): void {
  const now = new Date();
  prefetchPage(db, cacheKey(officeId, periodKey, now), () => loadReportHome(db, officeId, periodKey, now));
}

/** 报表页打开时：按下时已经读好的（数据没变过），没有返回 undefined */
export function peekReportHome(db: SQLiteDatabase, officeId: number | null, periodKey: ReportPeriodKey): ReportHomeData | undefined {
  return peekPage<ReportHomeData>(db, cacheKey(officeId, periodKey, new Date()));
}

/** 提前读别的时间段的先后：离现在选的近的先读（本月 → 上月、近 3 个月、今年） */
export function otherPeriodsByDistance(current: ReportPeriodKey): ReportPeriodKey[] {
  const keys = PERIOD_KEYS;
  const at = keys.indexOf(current);
  return keys
    .filter((key) => key !== current)
    .sort((left, right) => Math.abs(keys.indexOf(left) - at) - Math.abs(keys.indexOf(right) - at) || keys.indexOf(left) - keys.indexOf(right));
}

/**
 * 页面画好以后调：一个一个把同一个办公点的其余时间段读好（读过、数据没变的只查一下版本）。一次只读一个：
 * 用户这时点了别的时间段，要读的最多排在一个后面；isActive 变成 false（换了条件、离开这一页）就不再接着读下一个。
 */
export async function preloadOtherPeriods(
  db: SQLiteDatabase,
  officeId: number | null,
  current: ReportPeriodKey,
  isActive: () => boolean,
): Promise<void> {
  for (const key of otherPeriodsByDistance(current)) {
    if (!isActive()) return;
    await readReportHome(db, officeId, key).catch(() => undefined);
  }
}
