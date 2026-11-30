/**
 * 报表的纯函数：算时间段、汇总库存 / 进货 / 消耗 / 设备，生成导出表格的行。有单测。
 * 数据由 src/db/report.ts 一次取回，这里只做计算，不碰数据库。
 * 时间段的名字、导出表格的表头和「类型」「大类」这两列按当前语言写（locales 的 report.json）；
 * 出库原因是内置选项的（用掉、过期丢弃……）也按当前语言写，用户自己填的备注、分类、名称原样写。
 * 汇总里的原因、配置分组用存库的中文原值，显示时再翻（i18n/builtins/report.ts）。
 */

import { builtinLabel } from '../i18n/builtins';
import { OUT_REASON_LABELS } from '../i18n/builtins/report';
import { currentLanguage } from '../i18n/current';
import { formatDate, formatNumber, monthName } from '../i18n/format';
import { i18n } from '../i18n/i18n';
import { textCell, type CsvCell } from './csv';
import { describeConfig, hasComputerConfig } from './devicePresets';
import { perBaseUnitPrice, roundTotalPrice } from './price';
import { expiryStatus, isLowStock } from './status';
import { kindLabel } from './reportOverview';
import { roundQty, type StockKind } from './stock';
import { currentScene } from './terms';
import { describeAccessories, warrantyStatus, type Accessory } from './warranty';
import { compareDefault, compareZh } from './collate';

// ---------- 时间段 ----------

export type ReportPeriodKey = 'thisMonth' | 'lastMonth' | 'last3Months' | 'thisYear';

/** 能选的时间段，按选项的先后 */
export const PERIOD_KEYS: readonly ReportPeriodKey[] = ['thisMonth', 'lastMonth', 'last3Months', 'thisYear'];

export function isPeriodKey(value: unknown): value is ReportPeriodKey {
  return PERIOD_KEYS.includes(value as ReportPeriodKey);
}

/** 时间段选项的名字：本月、上月、近 3 个月、今年（按当前语言） */
export function periodOptionLabel(key: ReportPeriodKey): string {
  return i18n.t(`report.period.${key}`);
}

export type ReportPeriod = {
  key: ReportPeriodKey;
  /** 显示和文件名用，如「2026年11月」「2026年9月–11月」「2026年」 */
  label: string;
  /** 本地时间的起点（含）和终点（不含），转成 ISO 后和 happened_at 比较 */
  startIso: string;
  endIso: string;
};

function monthLabel(year: number, monthIndex: number): string {
  return formatDate({ year, month: monthIndex + 1, day: 1 }, 'yearMonth', currentLanguage());
}

/** 按手机本地时区算时间段。「近 3 个月」是本月加前两个月。标签按当前语言写。 */
export function periodRange(key: ReportPeriodKey, now: Date = new Date()): ReportPeriod {
  const year = now.getFullYear();
  const month = now.getMonth();
  let start: Date;
  let end: Date;
  let label: string;
  if (key === 'thisMonth') {
    start = new Date(year, month, 1);
    end = new Date(year, month + 1, 1);
    label = monthLabel(year, month);
  } else if (key === 'lastMonth') {
    start = new Date(year, month - 1, 1);
    end = new Date(year, month, 1);
    label = monthLabel(start.getFullYear(), start.getMonth());
  } else if (key === 'last3Months') {
    start = new Date(year, month - 2, 1);
    end = new Date(year, month + 1, 1);
    label =
      start.getFullYear() === year
        ? i18n.t('report.period.monthsInYear', {
            year,
            startMonth: monthName(start.getMonth() + 1, currentLanguage()),
            endMonth: monthName(month + 1, currentLanguage()),
          })
        : `${monthLabel(start.getFullYear(), start.getMonth())}–${monthLabel(year, month)}`;
  } else {
    start = new Date(year, 0, 1);
    end = new Date(year + 1, 0, 1);
    label = i18n.t('report.period.year', { year });
  }
  return { key, label, startIso: start.toISOString(), endIso: end.toISOString() };
}

// ---------- 输入数据 ----------

export type ReportProduct = {
  id: number;
  officeId: number;
  kind: StockKind;
  /** 分类（粮油米面等），没选是 null */
  category: string | null;
  name: string;
  barcode: string | null;
  unit: string;
  location: string | null;
  lowStockThreshold: number | null;
  expiryLeadDays: number | null;
  totalQty: number;
  /** 有库存的批次里最早的过期日期 */
  nearestExpiry: string | null;
};

export type ReportBatch = {
  productId: number;
  quantity: number;
  expiryDate: string | null;
  addedOn: string;
};

export type ReportMovement = {
  id: number;
  productId: number;
  officeId: number;
  kind: StockKind;
  category: string | null;
  productName: string;
  unit: string;
  type: 'in' | 'out' | 'adjust';
  delta: number;
  happenedAt: string;
  note: string | null;
  inputQty: number | null;
  inputUnit: string | null;
  unitPrice: number | null;
  totalPrice: number | null;
};

/** 填了价格的入库，用来估算损失 */
export type PricedStockIn = {
  productId: number;
  delta: number;
  inputQty: number | null;
  unitPrice: number | null;
  totalPrice: number | null;
  happenedAt: string;
};

export type ReportDevice = {
  id: number;
  officeId: number;
  category: string;
  name: string;
  model: string | null;
  serialNo: string | null;
  invoiceNo: string | null;
  chip: string | null;
  memory: string | null;
  storage: string | null;
  quantity: number;
  outQty: number;
  holders: string | null;
  purchaseDate: string | null;
  warrantyUntil: string | null;
};

export type ReportAssignment = { person: string; quantity: number };

/** 报表里引用一个物品：名单、排行都用它 */
export type ProductRef = { productId: number; name: string; kind: StockKind; detail: string };

// ---------- 库存概况 ----------

export type InventorySummary = {
  productCount: Record<StockKind, number>;
  lowStock: ProductRef[];
  expiringSoon: ProductRef[];
  expired: ProductRef[];
};

export function summarizeInventory(
  products: readonly ReportProduct[],
  today: string,
  defaultLeadDays: number,
): InventorySummary {
  const summary: InventorySummary = { productCount: { food: 0, daily: 0 }, lowStock: [], expiringSoon: [], expired: [] };
  for (const product of products) {
    summary.productCount[product.kind] += 1;
    if (isLowStock(product.totalQty, product.lowStockThreshold)) {
      summary.lowStock.push({
        productId: product.id,
        name: product.name,
        kind: product.kind,
        detail: i18n.t('report.detail.remaining', { qty: formatNumber(roundQty(product.totalQty), currentLanguage()), unit: product.unit }),
      });
    }
    const status = expiryStatus(product.nearestExpiry, today, product.expiryLeadDays ?? defaultLeadDays);
    if (status?.level === 'expired') {
      summary.expired.push({ productId: product.id, name: product.name, kind: product.kind, detail: status.text });
    } else if (status?.level === 'soon') {
      summary.expiringSoon.push({ productId: product.id, name: product.name, kind: product.kind, detail: status.text });
    }
  }
  // 最急的排前面：已过期、快到期都按最早过期日期排
  const expiryById = new Map(products.map((product) => [product.id, product.nearestExpiry ?? '']));
  const byExpiry = (left: ProductRef, right: ProductRef) =>
    compareDefault(expiryById.get(left.productId) ?? '', expiryById.get(right.productId) ?? '');
  summary.expired.sort(byExpiry);
  summary.expiringSoon.sort(byExpiry);
  return summary;
}

// ---------- 进货 ----------

export type PurchaseRank = { productId: number; name: string; kind: StockKind; count: number; amount: number };

export type PurchaseSummary = {
  stockInCount: number;
  /** 填了总价的入库金额合计 */
  pricedAmount: number;
  /** 没填价格、没算进金额的入库次数 */
  unpricedCount: number;
  amountByKind: Record<StockKind, number>;
  topProducts: PurchaseRank[];
};

export function summarizePurchases(movements: readonly ReportMovement[], topCount = 10): PurchaseSummary {
  const summary: PurchaseSummary = {
    stockInCount: 0,
    pricedAmount: 0,
    unpricedCount: 0,
    amountByKind: { food: 0, daily: 0 },
    topProducts: [],
  };
  const byProduct = new Map<number, PurchaseRank>();
  for (const movement of movements) {
    if (movement.type !== 'in' || movement.delta <= 0) continue;
    summary.stockInCount += 1;
    const rank = byProduct.get(movement.productId) ?? {
      productId: movement.productId,
      name: movement.productName,
      kind: movement.kind,
      count: 0,
      amount: 0,
    };
    rank.count += 1;
    if (movement.totalPrice === null) {
      summary.unpricedCount += 1;
    } else {
      summary.pricedAmount += movement.totalPrice;
      summary.amountByKind[movement.kind] += movement.totalPrice;
      rank.amount += movement.totalPrice;
    }
    byProduct.set(movement.productId, rank);
  }
  summary.pricedAmount = roundTotalPrice(summary.pricedAmount);
  summary.amountByKind = {
    food: roundTotalPrice(summary.amountByKind.food),
    daily: roundTotalPrice(summary.amountByKind.daily),
  };
  summary.topProducts = [...byProduct.values()]
    .filter((rank) => rank.amount > 0)
    .map((rank) => ({ ...rank, amount: roundTotalPrice(rank.amount) }))
    .sort((left, right) => right.amount - left.amount || compareDefault(left.name, right.name))
    .slice(0, topCount);
  return summary;
}

// ---------- 消耗 ----------

/** 出库原因的固定顺序，和出库面板一致；别的原因排在后面（存库的中文原值） */
const REASON_ORDER = ['用掉', '过期丢弃', '坏了', '送人', '其他']; // i18n-allow: 存库的值
/** 算作损失、要估金额的出库原因 */
export const LOSS_REASONS = ['过期丢弃', '坏了']; // i18n-allow: 存库的值
/** 没写原因的出库归到这一组（汇总里用这个值，显示时按 OUT_REASON_LABELS 翻） */
const NO_REASON = '没写原因'; // i18n-allow: 汇总里的分组值，显示时再翻

export type ReasonCount = { reason: string; count: number };
/** 出库排行：count 是出库次数，quantity 是出库数量（按该物品的最小单位） */
export type ConsumptionRank = {
  productId: number;
  name: string;
  kind: StockKind;
  unit: string;
  count: number;
  quantity: number;
};
export type LossEntry = {
  movementId: number;
  productId: number;
  name: string;
  unit: string;
  reason: string;
  quantity: number;
  happenedAt: string;
  /** 按出库前最近一次进价估的金额；没有进价时为 null */
  estimatedLoss: number | null;
};

export type ConsumptionSummary = {
  stockOutCount: number;
  reasons: ReasonCount[];
  topProducts: ConsumptionRank[];
  losses: LossEntry[];
  /** 能估出金额的损失合计 */
  estimatedLossTotal: number;
  /** 估不出金额（没有进价）的损失条数 */
  unestimatedLossCount: number;
};

/** 某物品在某时刻之前最近一次填了价格的入库，折成最小单位的单价 */
export function priceBefore(history: readonly PricedStockIn[], productId: number, beforeIso: string): number | null {
  let latest: PricedStockIn | null = null;
  for (const entry of history) {
    if (entry.productId !== productId || entry.happenedAt > beforeIso) continue;
    if (!latest || entry.happenedAt >= latest.happenedAt) latest = entry;
  }
  return latest ? perBaseUnitPrice(latest) : null;
}

type PricedEntry = { entry: PricedStockIn; order: number };

/**
 * 查「某物品在某时刻之前最近一次填了价格的入库」：先按物品分组、组里按时间排好，每次查用二分查找，
 * 不再每条损耗都把全部进价记录从头扫一遍。结果和 priceBefore 一样：时间相同的几条取原来排在后面的那条。
 */
export function createPriceLookup(history: readonly PricedStockIn[]): (productId: number, beforeIso: string) => number | null {
  const byProduct = new Map<number, PricedEntry[]>();
  history.forEach((entry, order) => {
    const list = byProduct.get(entry.productId);
    if (list) list.push({ entry, order });
    else byProduct.set(entry.productId, [{ entry, order }]);
  });
  // 按时间（和 priceBefore 一样直接比字符串）排，时间相同的按原来的先后
  for (const list of byProduct.values()) {
    list.sort((left, right) =>
      left.entry.happenedAt < right.entry.happenedAt ? -1 : left.entry.happenedAt > right.entry.happenedAt ? 1 : left.order - right.order,
    );
  }
  return (productId, beforeIso) => {
    const list = byProduct.get(productId);
    if (!list) return null;
    // 找第一条晚于 beforeIso 的，它前面那条就是最近一次
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (list[middle].entry.happenedAt > beforeIso) high = middle;
      else low = middle + 1;
    }
    return low === 0 ? null : perBaseUnitPrice(list[low - 1].entry);
  };
}

export function summarizeConsumption(
  movements: readonly ReportMovement[],
  priceHistory: readonly PricedStockIn[],
  topCount = 10,
): ConsumptionSummary {
  const reasonCounts = new Map<string, number>();
  const byProduct = new Map<number, ConsumptionRank>();
  const losses: LossEntry[] = [];
  const priceAt = createPriceLookup(priceHistory);
  let stockOutCount = 0;
  for (const movement of movements) {
    if (movement.type !== 'out' || movement.delta >= 0) continue;
    stockOutCount += 1;
    const reason = movement.note?.trim() || NO_REASON;
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    const quantity = -movement.delta;
    const rank = byProduct.get(movement.productId) ?? {
      productId: movement.productId,
      name: movement.productName,
      kind: movement.kind,
      unit: movement.unit,
      count: 0,
      quantity: 0,
    };
    rank.count += 1;
    rank.quantity += quantity;
    byProduct.set(movement.productId, rank);
    if (LOSS_REASONS.includes(reason)) {
      const unitCost = priceAt(movement.productId, movement.happenedAt);
      losses.push({
        movementId: movement.id,
        productId: movement.productId,
        name: movement.productName,
        unit: movement.unit,
        reason,
        quantity: roundQty(quantity),
        happenedAt: movement.happenedAt,
        estimatedLoss: unitCost === null ? null : roundTotalPrice(unitCost * quantity),
      });
    }
  }
  const orderOf = (reason: string) => {
    const index = REASON_ORDER.indexOf(reason);
    return index === -1 ? REASON_ORDER.length : index;
  };
  const reasons = [...reasonCounts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((left, right) => orderOf(left.reason) - orderOf(right.reason) || right.count - left.count);
  // 各物品单位不同（瓶、包、克），数量放在一起比没有意义，所以按出库次数排，同次数再按数量
  const topProducts = [...byProduct.values()]
    .map((rank) => ({ ...rank, quantity: roundQty(rank.quantity) }))
    .sort(
      (left, right) =>
        right.count - left.count || right.quantity - left.quantity || compareDefault(left.name, right.name),
    )
    .slice(0, topCount);
  losses.sort((left, right) => compareDefault(right.happenedAt, left.happenedAt));
  const estimated = losses.filter((loss) => loss.estimatedLoss !== null);
  return {
    stockOutCount,
    reasons,
    topProducts,
    losses,
    estimatedLossTotal: roundTotalPrice(estimated.reduce((sum, loss) => sum + (loss.estimatedLoss ?? 0), 0)),
    unestimatedLossCount: losses.length - estimated.length,
  };
}

// ---------- 物品明细 ----------

export type ProductDetailRow = {
  productId: number;
  name: string;
  kind: StockKind;
  unit: string;
  inQty: number;
  outQty: number;
  currentQty: number;
  /** 时间段内填了总价的入库金额；一次都没填为 null */
  purchaseAmount: number | null;
};

/** 每个物品一行，按食品、日用品分组，组内按名称。时间段内没有进出的物品也列出（进出都是 0）。 */
export function productDetails(
  products: readonly ReportProduct[],
  movements: readonly ReportMovement[],
): ProductDetailRow[] {
  const rows = new Map<number, ProductDetailRow>(
    products.map((product) => [
      product.id,
      {
        productId: product.id,
        name: product.name,
        kind: product.kind,
        unit: product.unit,
        inQty: 0,
        outQty: 0,
        currentQty: roundQty(product.totalQty),
        purchaseAmount: null,
      },
    ]),
  );
  for (const movement of movements) {
    const row = rows.get(movement.productId);
    if (!row) continue;
    if (movement.type === 'in' && movement.delta > 0) {
      row.inQty += movement.delta;
      if (movement.totalPrice !== null) row.purchaseAmount = (row.purchaseAmount ?? 0) + movement.totalPrice;
    } else if (movement.type === 'out' && movement.delta < 0) {
      row.outQty += -movement.delta;
    }
  }
  const kindOrder: Record<StockKind, number> = { food: 0, daily: 1 };
  return [...rows.values()]
    .map((row) => ({
      ...row,
      inQty: roundQty(row.inQty),
      outQty: roundQty(row.outQty),
      purchaseAmount: row.purchaseAmount === null ? null : roundTotalPrice(row.purchaseAmount),
    }))
    .sort((left, right) => kindOrder[left.kind] - kindOrder[right.kind] || compareZh(left.name, right.name));
}

// ---------- 设备 ----------

export type DeviceCategoryRow = { category: string; total: number; out: number; inStock: number };
/** 电脑按配置（芯片 内存/硬盘）统计，方便看哪批该换 */
export type DeviceConfigRow = { config: string; total: number; out: number; inStock: number };
export type HolderRank = { person: string; quantity: number };
export type WarrantyRef = { deviceId: number; name: string; quantity: number; text: string };

export type DeviceSummary = {
  total: number;
  out: number;
  inStock: number;
  byCategory: DeviceCategoryRow[];
  /** 只算笔记本、台式机；没记配置的归到 NO_CONFIG（「没记配置」，显示时按 NO_CONFIG_LABEL 翻） */
  byConfig: DeviceConfigRow[];
  /** 30 天内到期（含今天），按件数 */
  warrantySoonQty: number;
  warrantyExpiredQty: number;
  warrantySoon: WarrantyRef[];
  warrantyExpired: WarrantyRef[];
  holders: HolderRank[];
};

/** 电脑没记配置时归的组（汇总里用这个值） */
export const NO_CONFIG = '没记配置'; // i18n-allow: 汇总里的分组值，显示时再翻

/** 配置分组的显示名：没记配置的按当前语言写 */
export function configLabel(config: string): string {
  return config === NO_CONFIG ? i18n.t('report.noConfig') : config;
}

export function summarizeDevices(
  devices: readonly ReportDevice[],
  assignments: readonly ReportAssignment[],
  today: string,
): DeviceSummary {
  const categories = new Map<string, DeviceCategoryRow>();
  const configs = new Map<string, DeviceConfigRow>();
  const summary: DeviceSummary = {
    total: 0,
    out: 0,
    inStock: 0,
    byCategory: [],
    byConfig: [],
    warrantySoonQty: 0,
    warrantyExpiredQty: 0,
    warrantySoon: [],
    warrantyExpired: [],
    holders: [],
  };
  for (const device of devices) {
    const out = Math.min(device.outQty, device.quantity);
    const row = categories.get(device.category) ?? { category: device.category, total: 0, out: 0, inStock: 0 };
    row.total += device.quantity;
    row.out += out;
    row.inStock += device.quantity - out;
    categories.set(device.category, row);
    if (hasComputerConfig(device.category)) {
      const config = describeConfig(device) || NO_CONFIG;
      const configRow = configs.get(config) ?? { config, total: 0, out: 0, inStock: 0 };
      configRow.total += device.quantity;
      configRow.out += out;
      configRow.inStock += device.quantity - out;
      configs.set(config, configRow);
    }
    summary.total += device.quantity;
    summary.out += out;
    summary.inStock += device.quantity - out;
    const status = warrantyStatus(device.warrantyUntil, today);
    const ref = { deviceId: device.id, name: device.name, quantity: device.quantity, text: status?.text ?? '' };
    if (status?.level === 'soon') {
      summary.warrantySoonQty += device.quantity;
      summary.warrantySoon.push(ref);
    } else if (status?.level === 'expired') {
      summary.warrantyExpiredQty += device.quantity;
      summary.warrantyExpired.push(ref);
    }
  }
  summary.byCategory = [...categories.values()].sort(
    (left, right) => right.total - left.total || compareZh(left.category, right.category),
  );
  summary.byConfig = [...configs.values()].sort(
    (left, right) =>
      Number(left.config === NO_CONFIG) - Number(right.config === NO_CONFIG) ||
      right.total - left.total ||
      compareZh(left.config, right.config),
  );
  const holders = new Map<string, number>();
  for (const assignment of assignments) {
    holders.set(assignment.person, (holders.get(assignment.person) ?? 0) + assignment.quantity);
  }
  summary.holders = [...holders.entries()]
    .map(([person, quantity]) => ({ person, quantity }))
    .sort((left, right) => right.quantity - left.quantity || compareZh(left.person, right.person));
  return summary;
}

// ---------- 导出表格 ----------

export type CsvTable = { header: string[]; rows: CsvCell[][] };

/** 「类型」列：入库、出库、调整（按当前语言） */
function movementTypeLabel(type: ReportMovement['type']): string {
  if (type === 'in') return i18n.t('report.export.movementType.in');
  if (type === 'out') return i18n.t('report.export.movementType.out');
  return i18n.t('report.export.movementType.adjust');
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** ISO 时间转成本地的「2026-11-18 09:30」 */
export function formatLocalTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(
    date.getMinutes(),
  )}`;
}

type OfficeNameOf = (officeId: number) => string;

/** 「原因/备注」列：出库原因是内置选项的按当前语言写，别的备注原样 */
function noteCell(movement: Pick<ReportMovement, 'type' | 'note'>): string | null {
  if (movement.type !== 'out' || !movement.note) return movement.note;
  return builtinLabel(OUT_REASON_LABELS, movement.note, currentLanguage());
}

/** 「办公点 / 地点」列的表头（按使用场景和当前语言） */
function placeColumn(): string {
  return currentScene() === 'home' ? i18n.t('common.terms.home.placeField') : i18n.t('common.terms.office.placeField');
}

export function movementTable(movements: readonly ReportMovement[], officeName: OfficeNameOf): CsvTable {
  return {
    // 大类是食品 / 日用品，分类是粮油米面这些
    header: [
      i18n.t('report.export.columns.time'),
      placeColumn(),
      i18n.t('report.export.columns.kind'),
      i18n.t('report.export.columns.category'),
      i18n.t('report.export.columns.product'),
      i18n.t('report.export.columns.type'),
      i18n.t('report.export.columns.delta'),
      i18n.t('report.export.columns.unit'),
      i18n.t('report.export.columns.inputAs'),
      i18n.t('report.export.columns.unitPrice'),
      i18n.t('report.export.columns.totalPrice'),
      i18n.t('report.export.columns.note'),
    ],
    rows: movements.map((movement) => [
      formatLocalTimestamp(movement.happenedAt),
      officeName(movement.officeId),
      kindLabel(movement.kind),
      movement.category,
      movement.productName,
      movementTypeLabel(movement.type),
      roundQty(movement.delta),
      movement.unit,
      movement.inputUnit && movement.inputQty !== null ? `${roundQty(movement.inputQty)} ${movement.inputUnit}` : null,
      movement.unitPrice,
      movement.totalPrice,
      noteCell(movement),
    ]),
  };
}

/** 当前库存：每个物品每一批一行；没有批次的物品也列一行，数量 0 */
export function stockTable(
  products: readonly ReportProduct[],
  batches: readonly ReportBatch[],
  officeName: OfficeNameOf,
): CsvTable {
  const batchesByProduct = new Map<number, ReportBatch[]>();
  for (const batch of batches) {
    const list = batchesByProduct.get(batch.productId) ?? [];
    list.push(batch);
    batchesByProduct.set(batch.productId, list);
  }
  const rows: CsvCell[][] = [];
  for (const product of products) {
    const base: CsvCell[] = [
      officeName(product.officeId),
      kindLabel(product.kind),
      product.category,
      product.name,
      textCell(product.barcode),
    ];
    const productBatches = batchesByProduct.get(product.id) ?? [];
    if (!productBatches.length) {
      rows.push([...base, 0, product.unit, null, null, product.location]);
      continue;
    }
    for (const batch of productBatches) {
      rows.push([...base, roundQty(batch.quantity), product.unit, batch.expiryDate, batch.addedOn, product.location]);
    }
  }
  return {
    header: [
      placeColumn(),
      i18n.t('report.export.columns.kind'),
      i18n.t('report.export.columns.category'),
      i18n.t('report.export.columns.product'),
      i18n.t('report.export.columns.barcode'),
      i18n.t('report.export.columns.quantity'),
      i18n.t('report.export.columns.unit'),
      i18n.t('report.export.columns.expiryDate'),
      i18n.t('report.export.columns.addedOn'),
      i18n.t('report.export.columns.location'),
    ],
    rows,
  };
}

export function deviceTable(
  devices: readonly ReportDevice[],
  accessoriesByDevice: ReadonlyMap<number, Accessory[]>,
  officeName: OfficeNameOf,
): CsvTable {
  const table = fullDeviceTable(devices, accessoriesByDevice, officeName);
  if (currentScene() !== 'home') return table;
  // 家庭场景：没有借出、在库，「使用人」叫「谁在用」（列的位置见 fullDeviceTable）
  const dropped = new Set([DEVICE_OUT_COLUMN, DEVICE_IN_STOCK_COLUMN]);
  const keep = (_: unknown, index: number) => !dropped.has(index);
  return {
    header: table.header
      .map((name, index) => (index === DEVICE_HOLDERS_COLUMN ? i18n.t('report.export.columns.holdersHome') : name))
      .filter(keep),
    rows: table.rows.map((row) => row.filter(keep)),
  };
}

/** 设备表里借出、在库、使用人这几列的位置（家庭场景去掉、改名用） */
const DEVICE_OUT_COLUMN = 10;
const DEVICE_IN_STOCK_COLUMN = 11;
const DEVICE_HOLDERS_COLUMN = 12;

function fullDeviceTable(
  devices: readonly ReportDevice[],
  accessoriesByDevice: ReadonlyMap<number, Accessory[]>,
  officeName: OfficeNameOf,
): CsvTable {
  return {
    header: [
      placeColumn(),
      i18n.t('report.export.columns.deviceCategory'),
      i18n.t('report.export.columns.name'),
      i18n.t('report.export.columns.model'),
      i18n.t('report.export.columns.chip'),
      i18n.t('report.export.columns.memory'),
      i18n.t('report.export.columns.storage'),
      i18n.t('report.export.columns.serialNo'),
      i18n.t('report.export.columns.invoiceNo'),
      i18n.t('report.export.columns.quantity'),
      i18n.t('report.export.columns.out'),
      i18n.t('report.export.columns.inStock'),
      i18n.t('report.export.columns.holders'),
      i18n.t('report.export.columns.purchaseDate'),
      i18n.t('report.export.columns.warrantyUntil'),
      i18n.t('report.export.columns.accessories'),
    ],
    rows: devices.map((device) => {
      const out = Math.min(device.outQty, device.quantity);
      // 查询时用「、」把使用人连起来，这里拆开去重，再按当前语言的分隔符连
      const holders = device.holders
        ? [...new Set(device.holders.split('、'))].join(i18n.t('common.phraseSeparator')) // i18n-allow: 拼接用的分隔符
        : null;
      const accessories = accessoriesByDevice.get(device.id) ?? [];
      return [
        officeName(device.officeId),
        device.category,
        device.name,
        device.model,
        device.chip,
        device.memory,
        device.storage,
        textCell(device.serialNo),
        textCell(device.invoiceNo),
        device.quantity,
        out,
        device.quantity - out,
        holders,
        device.purchaseDate,
        device.warrantyUntil,
        accessories.length ? describeAccessories(accessories) : null,
      ];
    }),
  };
}

/** 导出文件名：「出入库明细-北京-2026年11月.csv」；全部办公点写「全部办公点」（家庭场景「全部地点」，按当前语言） */
export function reportFileName(title: string, officeLabel: string | null, periodLabel: string | null): string {
  const allPlaces = currentScene() === 'home' ? i18n.t('common.terms.home.allPlaces') : i18n.t('common.terms.office.allPlaces');
  return [title, officeLabel ?? allPlaces, periodLabel].filter(Boolean).join('-') + '.csv';
}
