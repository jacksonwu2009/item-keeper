import type { SQLiteDatabase } from 'expo-sqlite';
import { officeDisplayName } from '../i18n/builtins/offices';
import { currentLanguage } from '../i18n/current';

import { epochDay } from '../lib/dates';
import type { ExpiryEntry, LowStockEntry, PlanProduct, ReminderSettings } from '../lib/reminderPlan';
import { sortLowStock } from '../lib/reminderList';
import type { StockKind } from '../lib/stock';
import { cleanScopeText } from '../lib/stocktakeScope';

/**
 * 提醒明细页（app/reminders/[group].tsx，首页「已过期」「快到期」「库存不足」点进去）要的那一组，在 SQLite 里只挑这一组的物品，
 * 不再把全部物品、批次读进 JS 再用 statusForDay 挑（大库 1.5 万样物品、3 万批次时光读就要半秒多）。
 * 规则和原来一样（原来是 db/planProducts 的 loadPlanProducts + lib/reminderPlan 的 statusForDay；提醒首页 db/reminderSummary 也是这一套）：
 * - 已过期、快到期：每样东西只看有库存（数量 > 0）、有过期日期的批次里最早过期的一批；过期了算「已过期」，
 *   还剩的天数不超过提前天数（物品自己设了用自己的，没设用设置里的，取整、不小于 0）算「快到期」。
 *   按剩的天数排，同一天的按名称（不分大小写）、编号；这一行写的数量是最早过期的几批里编号最小的那一批的数量；
 * - 库存不足：设了下限、库存合计（数量 > 0 的批次加起来）不超过下限的。按名称（不分大小写）、编号给出，
 *   页面再用原来的 sortLowStock 排（名称要按手机默认语言的顺序排，SQLite 排不了）；
 * - 看全部办公点、又不止一个办公点时，名称前加「办公点·」。
 * 每行带上搜索用的字段（名称、分类、规格、位置、条码），搜索规则不变。
 * 明细页按段读（loadExpiryGroupSlice、loadLowStockGroupSlice）：一段就是整组排好以后的第几行到第几行，各段接起来和整组一样。
 * 单测（tests/reminderGroup.test.ts）用随机数据和原来的算法逐项比对，各种切法切出来的段接起来也逐项比对。
 * 日期是坏的（不是 YYYY-MM-DD）时原来在 JS 里会出错、整页读不出来；这里和提醒首页一样，julianday 给 NULL，那样东西不算。
 */

type Params = (string | number)[];

/** 一行物品：提醒文字、跳转、搜索用到的字段 */
type GroupRow = {
  id: number;
  officeId: number;
  kind: StockKind;
  name: string;
  unit: string;
  category: string | null;
  spec: string | null;
  location: string | null;
  barcode: string | null;
  lowStockThreshold: number | null;
  expiryLeadDays: number | null;
  totalQty: number;
};

type ExpiryRow = GroupRow & { nearestExpiry: string; daysLeft: number; urgentQty: number };

/** 办公点条件：选了才加（写成「? IS NULL OR」会让 SQLite 用不上办公点的索引） */
function officeWhere(officeId: number | null, params: Params): string {
  if (officeId === null) return '';
  params.push(officeId);
  return ' AND p.office_id = ?';
}

/** 名称前面要不要加办公点：看全部办公点、又不止一个办公点时加（同 loadPlanProducts；默认办公点的名字按语言翻） */
async function officePrefixes(db: SQLiteDatabase, officeId: number | null): Promise<Map<number, string> | null> {
  if (officeId !== null) return null;
  const offices = await db.getAllAsync<{ id: number; name: string }>('SELECT id, name FROM office');
  const lang = currentLanguage();
  return offices.length > 1 ? new Map(offices.map((office) => [office.id, officeDisplayName(office.name, lang)])) : null;
}

/** 行 → 提醒用的物品（同 loadPlanProducts：名称按需加办公点，批次这里用不到，搜索用原名） */
function planProductOf(row: GroupRow, prefixes: Map<number, string> | null): PlanProduct {
  return {
    id: row.id,
    kind: row.kind,
    name: prefixes ? `${prefixes.get(row.officeId) ?? ''}·${row.name}` : row.name,
    unit: row.unit,
    totalQty: row.totalQty,
    lowStockThreshold: row.lowStockThreshold,
    expiryLeadDays: row.expiryLeadDays,
    batches: [],
    searchFields: { name: row.name, category: row.category, spec: row.spec, location: row.location, barcode: row.barcode },
    category: cleanScopeText(row.category),
    location: cleanScopeText(row.location),
  };
}

const ROW_COLUMNS = `p.id, p.office_id AS officeId, p.kind, p.name, p.unit, p.category, p.spec, p.location, p.barcode,
       p.low_stock_threshold AS lowStockThreshold, p.expiry_lead_days AS expiryLeadDays`;

/**
 * 明细页一次读的一段（GroupSlice）：这一组按页面上的顺序排好以后，从第 offset 行（0 起）起最多 limit 行（limit 为 null 读到最后）。
 * total、showKind 按整组算（整组几样、食品日用品都有没有），这一段读到了行才知道；offset 为 0 时读不到行就是整组为空（0、false），
 * offset 大于 0 又读不到行时是 null（已经读到最后了）。
 * 明细页打开时只读第一段（几十行）就先画出来，后面的再接着读（lib/reminderGroupOpen），不用一次把几千行都读进来、拼好才画。
 */
export type GroupSlice<T> = { entries: T[]; total: number | null; showKind: boolean | null };

/** 整组的数（每行都带着，同一个值）：几样、最小和最大的大类（不一样就是食品日用品都有） */
type GroupCounts = { groupCount: number; firstKind: StockKind; lastKind: StockKind };

function sliceCounts(rows: GroupCounts[], offset: number): Pick<GroupSlice<unknown>, 'total' | 'showKind'> {
  const first = rows[0];
  if (first) return { total: first.groupCount, showKind: first.firstKind !== first.lastKind };
  return offset === 0 ? { total: 0, showKind: false } : { total: null, showKind: null };
}

/** LIMIT 的值：null 是不限（SQLite 的 LIMIT -1） */
function limitOf(limit: number | null): number {
  return limit === null ? -1 : Math.max(0, Math.floor(limit));
}

/**
 * 已过期或快到期的一段（today 是 YYYY-MM-DD）。
 * e：按物品合计有库存的批次（走 ix_stock_batch_stock，不用临时排序）：库存合计、最早的过期日期；
 * s：再连物品表算还剩几天、提前天数；g：只留这一组的，按页面的顺序排好取这一段，顺带数整组几样、有几种大类（窗口函数，按整组算）；
 * 最后只给这一段的行查最早过期那批的数量（同一天过期的几批取编号最小的）。due（这天轮没轮到发通知）明细页不用，填 false。
 */
export async function loadExpiryGroupSlice(
  db: SQLiteDatabase,
  officeId: number | null,
  group: 'expired' | 'expiring',
  settings: ReminderSettings,
  today: string,
  offset: number,
  limit: number | null,
): Promise<GroupSlice<ExpiryEntry>> {
  // 数字都 CAST 成整数：有的驱动把 JS 的数字一律当 REAL 绑
  const params: Params = [Math.max(0, Math.floor(settings.expiryLeadDays)), epochDay(today)];
  const officeFilter = officeWhere(officeId, params);
  const start = Math.max(0, Math.floor(offset));
  params.push(limitOf(limit), start);
  const groupFilter = group === 'expired' ? 's.daysLeft < 0' : 's.daysLeft >= 0 AND s.daysLeft <= s.leadDays';
  const [rows, prefixes] = await Promise.all([
    db.getAllAsync<ExpiryRow & GroupCounts>(
      `WITH e AS (
         SELECT b.product_id, SUM(b.quantity) AS total_qty, MIN(CASE WHEN b.expiry_date <> '' THEN b.expiry_date END) AS nearest_expiry
           FROM stock_batch b
          WHERE b.quantity > 0
          GROUP BY b.product_id
       ), s AS (
         SELECT ${ROW_COLUMNS}, e.total_qty AS totalQty, e.nearest_expiry AS nearestExpiry,
                CASE WHEN p.expiry_lead_days IS NULL THEN CAST(? AS INTEGER)
                     WHEN p.expiry_lead_days > 0 THEN CAST(p.expiry_lead_days AS INTEGER) ELSE 0 END AS leadDays,
                CAST(julianday(e.nearest_expiry) - 2440587.5 AS INTEGER) - CAST(? AS INTEGER) AS daysLeft
           FROM e JOIN stock_product p ON p.id = e.product_id
          WHERE e.nearest_expiry IS NOT NULL${officeFilter}
       ), g AS (
         SELECT s.*, COUNT(*) OVER () AS groupCount, MIN(s.kind) OVER () AS firstKind, MAX(s.kind) OVER () AS lastKind
           FROM s
          WHERE ${groupFilter}
          ORDER BY s.daysLeft, s.name COLLATE NOCASE, s.id
          LIMIT CAST(? AS INTEGER) OFFSET CAST(? AS INTEGER)
       )
       SELECT g.*,
              (SELECT b.quantity FROM stock_batch b
                WHERE b.product_id = g.id AND b.quantity > 0 AND b.expiry_date = g.nearestExpiry
                ORDER BY b.id LIMIT 1) AS urgentQty
         FROM g
        ORDER BY g.daysLeft, g.name COLLATE NOCASE, g.id`,
      params,
    ),
    officePrefixes(db, officeId),
  ]);
  const entries = rows.map((row): ExpiryEntry => {
    const product = planProductOf(row, prefixes);
    return { product, name: product.name, daysLeft: row.daysLeft, expiryDate: row.nearestExpiry, quantity: row.urgentQty, due: false };
  });
  return { entries, ...sliceCounts(rows, start) };
}

/** 已过期或快到期的整组（按页面的顺序） */
export async function loadExpiryGroup(
  db: SQLiteDatabase,
  officeId: number | null,
  group: 'expired' | 'expiring',
  settings: ReminderSettings,
  today: string,
): Promise<ExpiryEntry[]> {
  return (await loadExpiryGroupSlice(db, officeId, group, settings, today, 0, null)).entries;
}

/** 库存不足的整组：按名称（不分大小写）、编号给出（同 listProducts 的顺序），页面再用 sortLowStock 排 */
export async function loadLowStockGroup(db: SQLiteDatabase, officeId: number | null): Promise<LowStockEntry[]> {
  const params: Params = [];
  const officeFilter = officeWhere(officeId, params);
  const [rows, prefixes] = await Promise.all([
    db.getAllAsync<GroupRow>(
      `SELECT ${ROW_COLUMNS}, COALESCE(SUM(b.quantity), 0) AS totalQty
         FROM stock_product p
         LEFT JOIN stock_batch b ON b.product_id = p.id AND b.quantity > 0
        WHERE p.low_stock_threshold IS NOT NULL${officeFilter}
        GROUP BY p.id
       HAVING COALESCE(SUM(b.quantity), 0) <= p.low_stock_threshold
        ORDER BY p.name COLLATE NOCASE, p.id`,
      params,
    ),
    officePrefixes(db, officeId),
  ]);
  return rows.map((row) => lowStockEntryOf(row, prefixes));
}

function lowStockEntryOf(row: GroupRow, prefixes: Map<number, string> | null): LowStockEntry {
  const product = planProductOf(row, prefixes);
  return { product, name: product.name, qty: row.totalQty, unit: row.unit };
}

/**
 * 库存不足的一段，已经按页面的顺序排好（sortLowStock：一点没有的在前，再按剩下的占下限的比例、剩多少，再按名称）。
 * 名称要按手机默认语言的顺序排，SQLite 排不了：SQL 按比例、剩多少给每样东西排名次（并列的同一个名次，同提醒首页 db/reminderSummary），
 * 只给出和这一段有交叠的并列组（并列组整组都给，可能比这一段多），按名称（不分大小写）、编号给出；
 * JS 用原来的 sortLowStock 排这些行，它们正好是整组排好后从「最前面那组的名次」起连着的一截，再从里面切出这一段。
 * 比例的算法同提醒首页：下限大于 0 时库存合计（转成小数）除以下限，否则就是库存合计。
 */
export async function loadLowStockGroupSlice(
  db: SQLiteDatabase,
  officeId: number | null,
  offset: number,
  limit: number | null,
): Promise<GroupSlice<LowStockEntry>> {
  const params: Params = [];
  const officeFilter = officeWhere(officeId, params);
  const start = Math.max(0, Math.floor(offset));
  const end = limit === null ? -1 : start + Math.max(0, Math.floor(limit));
  params.push(end, end, start);
  const [rows, prefixes] = await Promise.all([
    db.getAllAsync<GroupRow & GroupCounts & { position: number }>(
      `WITH l AS (
         SELECT ${ROW_COLUMNS}, COALESCE(SUM(b.quantity), 0) AS totalQty
           FROM stock_product p
           LEFT JOIN stock_batch b ON b.product_id = p.id AND b.quantity > 0
          WHERE p.low_stock_threshold IS NOT NULL${officeFilter}
          GROUP BY p.id
         HAVING COALESCE(SUM(b.quantity), 0) <= p.low_stock_threshold
       ), k AS (
         SELECT l.*, CASE WHEN l.lowStockThreshold > 0 THEN CAST(l.totalQty AS REAL) / l.lowStockThreshold ELSE l.totalQty END AS ratio
           FROM l
       ), r AS (
         SELECT k.*, RANK() OVER (ORDER BY k.ratio, k.totalQty) AS position, COUNT(*) OVER (PARTITION BY k.ratio, k.totalQty) AS tied,
                COUNT(*) OVER () AS groupCount, MIN(k.kind) OVER () AS firstKind, MAX(k.kind) OVER () AS lastKind
           FROM k
       )
       SELECT r.* FROM r
        WHERE (CAST(? AS INTEGER) < 0 OR r.position - 1 < CAST(? AS INTEGER)) AND r.position - 1 + r.tied > CAST(? AS INTEGER)
        ORDER BY r.name COLLATE NOCASE, r.id`,
      params,
    ),
    officePrefixes(db, officeId),
  ]);
  const first = rows.reduce((least, row) => Math.min(least, row.position - 1), Number.POSITIVE_INFINITY);
  const sorted = sortLowStock(rows.map((row) => lowStockEntryOf(row, prefixes)));
  const from = rows.length ? start - first : 0;
  const entries = limit === null ? sorted.slice(from) : sorted.slice(from, from + Math.max(0, Math.floor(limit)));
  return { entries, ...sliceCounts(rows, start) };
}
