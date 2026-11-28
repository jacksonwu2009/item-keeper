import type { SQLiteDatabase } from 'expo-sqlite';

import { epochDay } from '../lib/dates';
import type { ExpiryEntry, LowStockEntry, PlanProduct, ReminderSettings } from '../lib/reminderPlan';
import type { StockKind } from '../lib/stock';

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
 * 单测（tests/reminderGroup.test.ts）用随机数据和原来的算法逐项比对。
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

/** 名称前面要不要加办公点：看全部办公点、又不止一个办公点时加（同 loadPlanProducts） */
async function officePrefixes(db: SQLiteDatabase, officeId: number | null): Promise<Map<number, string> | null> {
  if (officeId !== null) return null;
  const offices = await db.getAllAsync<{ id: number; name: string }>('SELECT id, name FROM office');
  return offices.length > 1 ? new Map(offices.map((office) => [office.id, office.name])) : null;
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
  };
}

const ROW_COLUMNS = `p.id, p.office_id AS officeId, p.kind, p.name, p.unit, p.category, p.spec, p.location, p.barcode,
       p.low_stock_threshold AS lowStockThreshold, p.expiry_lead_days AS expiryLeadDays`;

/**
 * 已过期或快到期的那一组（today 是 YYYY-MM-DD）。
 * e：按物品合计有库存的批次（走 ix_stock_batch_stock，不用临时排序）：库存合计、最早的过期日期；
 * 再连物品表算还剩几天、提前天数，只留这一组的。due（这天轮没轮到发通知）明细页不用，填 false。
 */
export async function loadExpiryGroup(
  db: SQLiteDatabase,
  officeId: number | null,
  group: 'expired' | 'expiring',
  settings: ReminderSettings,
  today: string,
): Promise<ExpiryEntry[]> {
  // 数字都 CAST 成整数：有的驱动把 JS 的数字一律当 REAL 绑
  const params: Params = [Math.max(0, Math.floor(settings.expiryLeadDays)), epochDay(today)];
  const officeFilter = officeWhere(officeId, params);
  const groupFilter = group === 'expired' ? 's.daysLeft < 0' : 's.daysLeft >= 0 AND s.daysLeft <= s.leadDays';
  const [rows, prefixes] = await Promise.all([
    db.getAllAsync<ExpiryRow>(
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
       )
       SELECT s.*,
              (SELECT b.quantity FROM stock_batch b
                WHERE b.product_id = s.id AND b.quantity > 0 AND b.expiry_date = s.nearestExpiry
                ORDER BY b.id LIMIT 1) AS urgentQty
         FROM s
        WHERE ${groupFilter}
        ORDER BY s.daysLeft, s.name COLLATE NOCASE, s.id`,
      params,
    ),
    officePrefixes(db, officeId),
  ]);
  return rows.map((row) => {
    const product = planProductOf(row, prefixes);
    return { product, name: product.name, daysLeft: row.daysLeft, expiryDate: row.nearestExpiry, quantity: row.urgentQty, due: false };
  });
}

/** 库存不足的那一组：按名称（不分大小写）、编号给出（同 listProducts 的顺序），页面再用 sortLowStock 排 */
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
  return rows.map((row) => {
    const product = planProductOf(row, prefixes);
    return { product, name: product.name, qty: row.totalQty, unit: row.unit };
  });
}
