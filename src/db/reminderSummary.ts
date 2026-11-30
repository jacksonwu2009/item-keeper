import type { SQLiteDatabase } from 'expo-sqlite';
import { officeDisplayName } from '../i18n/builtins/offices';
import { currentLanguage, formatSignature } from '../i18n/current';

import { addDays, dateStrToLocalDate, epochDay, todayStr } from '../lib/dates';
import { readPage } from '../lib/pageReads';
import { REMINDER_PREVIEW_LIMIT, sortLowStock } from '../lib/reminderList';
import type { ExpiryEntry, LowStockEntry, PlanProduct, ReminderSettings } from '../lib/reminderPlan';
import type { StockKind } from '../lib/stock';
import { cleanScopeText } from '../lib/stocktakeScope';
import { WARRANTY_SOON_DAYS } from '../lib/warranty';

/**
 * 提醒首页（app/(tabs)/(home)/index.tsx）要的数据，在 SQLite 里直接算，不再把全部物品、批次读进 JS：
 * - 已过期、快到期、库存不足：各几样、每组前几样（REMINDER_PREVIEW_LIMIT）、这一组里食品日用品都有没有（有就每行写大类）；
 * - 物品数（0 时提示还没录入）、借出中的设备件数、家庭场景保修 30 天内到期的设备（几台、前几台）、下次提醒是哪天。
 * 规则和原来在 JS 里算的一样（lib/reminderPlan 的 statusForDay、planReminders，lib/reminderList 的 sortLowStock、warrantySoonDevices，
 * 物品来自 db/planProducts 的 loadPlanProducts）：
 * - 每样东西只看有库存（数量 > 0）、有过期日期的批次里最早过期的一批：过期了算「已过期」，
 *   还剩的天数不超过提前天数（物品自己设了用自己的，没设用设置里的，取整、不小于 0）算「快到期」；
 *   两组都按剩的天数排，同一天的按名称（不分大小写）、编号；
 * - 库存不足：设了下限、库存合计不超过下限的。按缺得多少排（一点没有的在前，再按剩下的占下限的比例、剩多少），
 *   再按名称（手机默认语言的顺序）——名称顺序 SQLite 排不了：SQL 只挑出可能排进前几样的（比例、数量并列在第几样上的都带上），
 *   在 JS 里用原来的 sortLowStock 排好再取前几样；
 * - 看全部办公点、又不止一个办公点时，名称前加「办公点·」（库存不足按加了前缀的名称排）；
 * - 下次提醒：今天的提醒时刻还没到从今天算起，过了从明天算起，往后到今天 + 60 天，找第一个要发通知的日子：
 *   每一批从「过期日期 − 提前天数」那天起每隔 repeat 天一次、过期那天一定有（开了到期提醒时）；
 *   有库存不足的、开了库存提醒时，自 1970-01-01 起的天数是 repeat 倍数的日子；
 *   家庭场景开了到期提醒时，设备保修到期前 30 天那一天。
 * 单测（tests/reminderSummary.test.ts）用随机数据和原来的算法逐项比对。
 * 日期是坏的（不是 YYYY-MM-DD）时原来在 JS 里会出错、整页读不出来，这里 julianday 给 NULL，那一批、那台设备不算。
 */

export type ReminderGroupSummary<T> = { count: number; showKind: boolean; items: T[] };

/** 保修快到期的设备一行要用的 */
export type WarrantySoonDevice = {
  id: number;
  officeId: number;
  category: string;
  name: string;
  warrantyUntil: string | null;
};

export type ReminderSummary = {
  today: string;
  expired: ReminderGroupSummary<ExpiryEntry>;
  expiring: ReminderGroupSummary<ExpiryEntry>;
  lowStock: ReminderGroupSummary<LowStockEntry>;
  /** 家庭场景：保修 30 天内到期（含今天）的设备，最快到期的在前；办公场景是空的 */
  warrantySoon: ReminderGroupSummary<{ device: WarrantySoonDevice; daysLeft: number }>;
  /** 物品数（0 时提醒页说「还没有录入东西」） */
  productCount: number;
  /** 借出中的设备件数 */
  borrowed: number;
  /** 下次提醒是哪天（60 天内没有为 null） */
  nextReminderDay: string | null;
};

/** 「下次提醒」往后找多少天（同提醒页原来的 planReminders(…, 60, 1)） */
export const NEXT_REMINDER_HORIZON_DAYS = 60;

type Params = (string | number | null)[];

/** 自 1970-01-01 起第几天（同 lib/dates 的 epochDay）；日期不对时是 NULL */
function dayNumberSql(column: string): string {
  return `CAST(julianday(${column}) - 2440587.5 AS INTEGER)`;
}

/** 办公点条件：选了才加（写成「? IS NULL OR」会让 SQLite 用不上办公点的索引） */
function officeWhere(column: string, officeId: number | null, params: Params): string {
  if (officeId === null) return '';
  params.push(officeId);
  return ` AND ${column} = ?`;
}

/** 设置里的提前天数：同 reminderPlan 的 Math.max(0, Math.floor(…)) */
function defaultLeadDays(settings: ReminderSettings): number {
  return Math.max(0, Math.floor(settings.expiryLeadDays));
}

/** 每隔几天：同 reminderPlan 的 positiveInt */
function repeatOf(value: number): number {
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
}

/** 第一行带着整体的数（每行都一样），各组的行 grp 是 0 已过期、1 快到期、2 库存不足；三组都没有时只有一行、grp 是 null */
type SummaryRow = {
  productCount: number;
  nextDue: number | null;
  expiredCount: number;
  expiringCount: number;
  lowCount: number;
  expiredKinds: number;
  expiringKinds: number;
  lowKinds: number;
  grp: 0 | 1 | 2 | null;
  id: number;
  kind: StockKind;
  /** 名称前面要加的办公点名（存的原值）；不用加为 null */
  officeName: string | null;
  productName: string;
  category: string | null;
  location: string | null;
  unit: string;
  lowStockThreshold: number | null;
  expiryLeadDays: number | null;
  totalQty: number;
  nearestExpiry: string | null;
  daysLeft: number | null;
  urgentQty: number | null;
};

/**
 * 一条语句、物品和批次只过一遍：
 * - s：按物品合计有库存的批次（同 listProducts）：库存合计、最早的过期日期、还剩几天、库存不足没有，
 *   顺带算这样东西的批次里到期提醒在 from_day 之后第一次是哪天（这些都在这里算好存下，后面几处直接用，不再逐处重算日期）；
 *   每一批开始提醒那天 S = 过期那天 E − 提前天数，从 S 起每隔 rep 天一次、E 那天一定有，
 *   不早于 from_day 的第一次 = E ≥ from_day 时 min(E, 对齐日)，否则对齐日；对齐日 = max(S, from_day 起第一个和 S 差 rep 整倍数的日子）；
 * - m：整体的数：物品数、下次到期提醒、三组各几样、各有几种大类（1 或 2）；
 * - x、w：三组的行，各按自己的顺序编号（已过期、快到期按剩的天数、名称、编号；库存不足按比例、数量，并列的同号），
 *   每组只取编号在前几样里的（库存不足并列在第几样上的全部带上，名称顺序交给 JS）。
 * 三组都没有时 m 照样有一行（LEFT JOIN）。
 */
async function loadSummaryRows(
  db: SQLiteDatabase,
  officeId: number | null,
  settings: ReminderSettings,
  todayDay: number,
  fromDay: number,
  repeat: number,
): Promise<SummaryRow[]> {
  // 参数按 SQL 里出现的先后：k 里的四个、（办公点）、看不看全部办公点、每组几样。数字在 k 里 CAST 成整数：有的驱动把 JS 的数字一律当 REAL 绑，整数除法、取余就不对了
  const params: Params = [defaultLeadDays(settings), todayDay, fromDay, repeat];
  const officeFilter = officeWhere('p.office_id', officeId, params);
  params.push(officeId === null ? 1 : 0, REMINDER_PREVIEW_LIMIT);
  const expiry = dayNumberSql('b.expiry_date');
  const start = `(${expiry} - s0.lead_days)`;
  return db.getAllAsync<SummaryRow>(
    `WITH k AS (
       SELECT CAST(? AS INTEGER) AS lead, CAST(? AS INTEGER) AS today, CAST(? AS INTEGER) AS from_day, CAST(? AS INTEGER) AS rep
     ), s AS (
       SELECT s0.*,
              COALESCE(SUM(b.quantity), 0) AS total_qty,
              MIN(CASE WHEN b.expiry_date <> '' THEN b.expiry_date END) AS nearest_expiry,
              ${dayNumberSql("MIN(CASE WHEN b.expiry_date <> '' THEN b.expiry_date END)")} - k.today AS days_left,
              s0.low_stock_threshold IS NOT NULL AND COALESCE(SUM(b.quantity), 0) <= s0.low_stock_threshold AS low,
              MIN(CASE WHEN b.expiry_date <> '' THEN
                    CASE WHEN ${expiry} >= k.from_day
                         THEN MIN(${expiry}, MAX(${start}, k.from_day + (((${start} - k.from_day) % k.rep) + k.rep) % k.rep))
                         ELSE MAX(${start}, k.from_day + (((${start} - k.from_day) % k.rep) + k.rep) % k.rep) END
                  END) AS next_due
         FROM k
         JOIN (SELECT p.id, p.office_id, p.kind, p.name, p.category, p.location, p.unit, p.low_stock_threshold, p.expiry_lead_days,
                      CASE WHEN p.expiry_lead_days IS NULL THEN k.lead WHEN p.expiry_lead_days > 0 THEN CAST(p.expiry_lead_days AS INTEGER) ELSE 0 END
                        AS lead_days
                 FROM k, stock_product p
                WHERE 1 = 1${officeFilter}) s0
         LEFT JOIN stock_batch b ON b.product_id = s0.id AND b.quantity > 0
        GROUP BY s0.id
     ), m AS (
       SELECT COUNT(*) AS productCount, MIN(g.next_due) AS nextDue,
              COUNT(CASE WHEN g.days_left < 0 THEN 1 END) AS expiredCount,
              COUNT(CASE WHEN g.days_left >= 0 AND g.days_left <= g.lead_days THEN 1 END) AS expiringCount,
              COUNT(CASE WHEN g.low THEN 1 END) AS lowCount,
              (MIN(CASE WHEN g.days_left < 0 THEN g.kind END) <> MAX(CASE WHEN g.days_left < 0 THEN g.kind END)) + 1 AS expiredKinds,
              (MIN(CASE WHEN g.days_left >= 0 AND g.days_left <= g.lead_days THEN g.kind END)
                 <> MAX(CASE WHEN g.days_left >= 0 AND g.days_left <= g.lead_days THEN g.kind END)) + 1 AS expiringKinds,
              (MIN(CASE WHEN g.low THEN g.kind END) <> MAX(CASE WHEN g.low THEN g.kind END)) + 1 AS lowKinds
         FROM s g
     ), x AS (
       SELECT g.*, CASE WHEN g.days_left < 0 THEN 0 ELSE 1 END AS grp, g.days_left AS k1, g.name AS k2, g.id AS k3
         FROM s g WHERE g.days_left <= g.lead_days
       UNION ALL
       SELECT g.*, 2,
              CASE WHEN g.low_stock_threshold > 0 THEN CAST(g.total_qty AS REAL) / g.low_stock_threshold ELSE g.total_qty END,
              g.total_qty, NULL
         FROM s g WHERE g.low
     ), w AS (
       SELECT x.*, RANK() OVER (PARTITION BY x.grp ORDER BY x.k1, x.k2 COLLATE NOCASE, x.k3) AS position FROM x
     )
     SELECT m.*, w.grp, w.id, w.kind,
            CASE WHEN ? = 1 AND (SELECT COUNT(*) FROM office) > 1
                 THEN COALESCE((SELECT o.name FROM office o WHERE o.id = w.office_id), '') END AS officeName,
            w.name AS productName,
            w.category, w.location, w.unit, w.low_stock_threshold AS lowStockThreshold, w.expiry_lead_days AS expiryLeadDays,
            w.total_qty AS totalQty, w.nearest_expiry AS nearestExpiry, w.days_left AS daysLeft,
            CASE WHEN w.grp < 2 THEN (SELECT b.quantity FROM stock_batch b
                                       WHERE b.product_id = w.id AND b.quantity > 0 AND b.expiry_date = w.nearest_expiry
                                       ORDER BY b.id LIMIT 1) END AS urgentQty
       FROM m LEFT JOIN w ON w.position <= ?
      ORDER BY w.grp, w.position, w.name COLLATE NOCASE, w.id`,
    params,
  );
}

/** 名称：看全部办公点、又不止一个办公点时前面加办公点名（默认办公点、家的名字按语言翻） */
function displayNameOf(row: SummaryRow): string {
  return row.officeName === null ? row.productName : `${officeDisplayName(row.officeName, currentLanguage())}·${row.productName}`;
}

/** 行里的物品：提醒文字只用到编号、大类、名称（带办公点前缀）、分类、位置、单位、下限 */
function productOf(row: SummaryRow): PlanProduct {
  return {
    id: row.id,
    kind: row.kind,
    name: displayNameOf(row),
    unit: row.unit,
    totalQty: row.totalQty,
    lowStockThreshold: row.lowStockThreshold,
    expiryLeadDays: row.expiryLeadDays,
    batches: [],
    category: cleanScopeText(row.category),
    location: cleanScopeText(row.location),
  };
}

/** due（这天轮没轮到发通知）首页不用，填 false */
function expiryEntry(row: SummaryRow): ExpiryEntry {
  return {
    product: productOf(row),
    name: displayNameOf(row),
    daysLeft: row.daysLeft ?? 0,
    expiryDate: row.nearestExpiry ?? '',
    quantity: row.urgentQty ?? 0,
    due: false,
  };
}

function lowStockEntry(row: SummaryRow): LowStockEntry {
  const product = productOf(row);
  return { product, name: product.name, qty: row.totalQty, unit: row.unit };
}

function emptyGroup<T>(): ReminderGroupSummary<T> {
  return { count: 0, showKind: false, items: [] };
}

/** 三组：条数、大类在第一行上；各组的行分开，库存不足的候选用 sortLowStock 排好再取前几样 */
function groupsOf(rows: SummaryRow[]) {
  const first = rows[0];
  const expired: ReminderGroupSummary<ExpiryEntry> = { count: first?.expiredCount ?? 0, showKind: first?.expiredKinds === 2, items: [] };
  const expiring: ReminderGroupSummary<ExpiryEntry> = { count: first?.expiringCount ?? 0, showKind: first?.expiringKinds === 2, items: [] };
  const lowCandidates: LowStockEntry[] = [];
  for (const row of rows) {
    if (row.grp === 0) expired.items.push(expiryEntry(row));
    else if (row.grp === 1) expiring.items.push(expiryEntry(row));
    else if (row.grp === 2) lowCandidates.push(lowStockEntry(row));
  }
  const lowStock: ReminderGroupSummary<LowStockEntry> = {
    count: first?.lowCount ?? 0,
    showKind: first?.lowKinds === 2,
    items: sortLowStock(lowCandidates).slice(0, REMINDER_PREVIEW_LIMIT),
  };
  return { expired, expiring, lowStock };
}

/** 家庭场景：保修 30 天内到期（含今天）的设备，最快到期的在前，同一天的按分类、名称（不分大小写）、编号（同 listDevices） */
async function loadWarrantySoon(
  db: SQLiteDatabase,
  officeId: number | null,
  today: string,
): Promise<ReminderGroupSummary<{ device: WarrantySoonDevice; daysLeft: number }>> {
  const params: Params = [epochDay(today)];
  const officeFilter = officeWhere('d.office_id', officeId, params);
  params.push(WARRANTY_SOON_DAYS, REMINDER_PREVIEW_LIMIT);
  const rows = await db.getAllAsync<WarrantySoonDevice & { daysLeft: number; total: number }>(
    `SELECT v.*, COUNT(*) OVER () AS total
       FROM (SELECT d.id, d.office_id AS officeId, d.category, d.name, d.warranty_until AS warrantyUntil,
                    ${dayNumberSql('d.warranty_until')} - CAST(? AS INTEGER) AS daysLeft
               FROM device d
              WHERE d.warranty_until <> ''${officeFilter}) v
      WHERE v.daysLeft BETWEEN 0 AND ?
      ORDER BY v.daysLeft, v.category, v.name COLLATE NOCASE, v.id
      LIMIT ?`,
    params,
  );
  return {
    count: rows[0]?.total ?? 0,
    showKind: false,
    items: rows.map(({ total: _total, daysLeft, ...device }) => ({ device, daysLeft })),
  };
}

/** 从哪天起找下次提醒：同 planReminders，提醒时刻已过（at <= now）的那天跳过 */
function firstReminderOffset(today: string, settings: ReminderSettings, now: Date): number {
  let offset = 0;
  while (
    offset <= NEXT_REMINDER_HORIZON_DAYS &&
    dateStrToLocalDate(addDays(today, offset), settings.reminderHour, settings.reminderMinute).getTime() <= now.getTime()
  ) {
    offset++;
  }
  return offset;
}

/** 家庭场景：保修到期前 30 天那一天不早于 fromDay 的里最早的一天（自 1970-01-01 起的天数），没有为 null */
async function nextWarrantyReminder(db: SQLiteDatabase, officeId: number | null, fromDay: number): Promise<number | null> {
  const params: Params = [WARRANTY_SOON_DAYS];
  const officeFilter = officeWhere('d.office_id', officeId, params);
  params.push(fromDay);
  const row = await db.getFirstAsync<{ day: number | null }>(
    `SELECT MIN(v.day) AS day
       FROM (SELECT ${dayNumberSql('d.warranty_until')} - CAST(? AS INTEGER) AS day FROM device d WHERE d.warranty_until <> ''${officeFilter}) v
      WHERE v.day >= ?`,
    params,
  );
  return row?.day ?? null;
}

/**
 * 提醒首页的数据。settings 是这个库里的提醒设置（提醒页的三组总是全列出来，不受「关闭某类提醒」影响；
 * 下次提醒照设置里开没开）。warranty：家庭场景（看保修快到期的设备、保修也算进下次提醒）。
 */
export async function loadReminderSummary(
  db: SQLiteDatabase,
  officeId: number | null,
  settings: ReminderSettings,
  warranty: boolean,
  now: Date = new Date(),
): Promise<ReminderSummary> {
  const today = todayStr(now);
  const todayDay = epochDay(today);
  const repeat = repeatOf(settings.repeatEveryDays);
  const fromDay = todayDay + firstReminderOffset(today, settings, now);
  const horizonDay = todayDay + NEXT_REMINDER_HORIZON_DAYS;
  const borrowedParams: Params = [];
  const [rows, borrowed, warrantySoon, warrantyDay] = await Promise.all([
    loadSummaryRows(db, officeId, settings, todayDay, fromDay, repeat),
    db.getFirstAsync<{ quantity: number }>(
      `SELECT COALESCE(SUM(a.quantity), 0) AS quantity
         FROM device_assignment a JOIN device d ON d.id = a.device_id
        WHERE a.returned_on IS NULL${officeWhere('d.office_id', officeId, borrowedParams)}`,
      borrowedParams,
    ),
    warranty ? loadWarrantySoon(db, officeId, today) : Promise.resolve(emptyGroup<{ device: WarrantySoonDevice; daysLeft: number }>()),
    warranty && settings.expiryEnabled ? nextWarrantyReminder(db, officeId, fromDay) : Promise.resolve(null),
  ]);
  const groups = groupsOf(rows);
  const expiryDay = settings.expiryEnabled ? (rows[0]?.nextDue ?? null) : null;
  const candidates: number[] = [];
  if (expiryDay !== null) candidates.push(expiryDay);
  if (warrantyDay !== null) candidates.push(warrantyDay);
  // 库存提醒：自 1970-01-01 起的天数是 repeat 倍数的日子
  if (settings.lowStockEnabled && groups.lowStock.count > 0) candidates.push(fromDay + ((repeat - (fromDay % repeat)) % repeat));
  const next = candidates.length ? Math.min(...candidates) : null;
  return {
    today,
    ...groups,
    warrantySoon,
    productCount: rows[0]?.productCount ?? 0,
    borrowed: borrowed?.quantity ?? 0,
    nextReminderDay: next !== null && next <= horizonDay ? addDays(today, next - todayDay) : null,
  };
}

/**
 * loadReminderSummary 的结果和「现在」有关的只有今天是哪天、下次提醒从哪天找起（今天的提醒时刻过没过）：
 * 这两样一样、库里数据（含设置）没变时，算出来一模一样
 */
export function reminderSummaryTimeKey(settings: ReminderSettings, now: Date): string {
  const today = todayStr(now);
  return `${today}|${firstReminderOffset(today, settings, now)}`;
}

/**
 * 提醒首页读：回到首页时数据没变过（lib/pageReads）、今天和「下次提醒从哪天找起」（今天的提醒时刻过没过）也没变，
 * 就用上次读的，不再算（loadReminderSummary 的结果和「现在」有关的只有这两样）：10 倍数据时这一算模拟器上要 0.2 秒，
 * 回到首页马上点「已过期」等，它们的读库要排在这后面。设置在库里，改了算数据变了
 */
export function readReminderSummary(
  db: SQLiteDatabase,
  officeId: number | null,
  settings: ReminderSettings,
  warranty: boolean,
): Promise<ReminderSummary> {
  const now = new Date();
  // 名称前面的办公点名按语言写（默认办公点、家），语言变了要重读
  const key = `提醒首页|${officeId ?? 'all'}|${warranty ? '保修' : ''}|${reminderSummaryTimeKey(settings, now)}|${formatSignature()}`; // i18n-allow: 缓存的键
  return readPage(db, key, () => loadReminderSummary(db, officeId, settings, warranty, now));
}
