import type { SQLiteDatabase } from 'expo-sqlite';

import { i18n } from '../i18n/i18n';
import { todayStr } from '../lib/dates';
import { roundQty } from '../lib/stock';
import { currentScene, currentTerms } from '../lib/terms';
import {
  adjustmentNote,
  countState,
  parseKinds,
  type Absence,
  type OpenStocktakeScope,
  planAdjustment,
  serializeKinds,
  summarizeCounts,
  type CountSummary,
  type StocktakeKind,
  type StocktakeStatus,
} from '../lib/stocktake';
import {
  cleanScopeText,
  normalizePicks,
  parseCategories,
  parseLocations,
  serializePickList,
  type ScopeGroup,
  type StocktakeCategory,
  type StocktakeLocation,
  type StocktakePicks,
} from '../lib/stocktakeScope';
import { findByBarcode } from './stock';

/**
 * 盘点：按办公点和分类建一张盘点单，逐项记实盘数，完成时按差异调整库存。
 * 盘点单只存在本机，不进备份文件；完成时对库存的调整记成「调整」类的出入库记录，会随备份走。
 */

export type Stocktake = {
  id: number;
  officeId: number;
  kinds: StocktakeKind[];
  status: StocktakeStatus;
  startedAt: string;
  finishedAt: string | null;
  note: string | null;
  /** 开始时挑的分类（规范化过的，见 lib/stocktakeScope）；不挑为 null */
  categories: StocktakeCategory[] | null;
  /** 开始时挑的存放位置（null 项是「没填位置」）；不挑为 null */
  locations: StocktakeLocation[] | null;
};

export type StocktakeListEntry = Stocktake & { officeName: string | null; summary: CountSummary };

export type StocktakeItemType = 'product' | 'device';

export type StocktakeItem = {
  id: number;
  stocktakeId: number;
  itemType: StocktakeItemType;
  itemId: number;
  kind: StocktakeKind;
  name: string;
  unit: string;
  /** 清点那一刻的账面数；还没盘时为 null */
  expectedQty: number | null;
  /** 实盘数（最小单位）；还没盘时为 null */
  countedQty: number | null;
  countedAt: string | null;
  /** 完成时对库存实际调整了多少；设备、未盘为 null */
  adjustedQty: number | null;
  /** 现在的账面数：物品是批次合计；设备办公场景是在库数量（总数 − 借出），家庭场景是总数（谁在用的也算） */
  bookQty: number;
  /** 物品条码或设备序列号，搜索用 */
  code: string | null;
  /** 物品的分类、设备的类别（现在的，去掉首尾空白，空的为 null）：盘点页按分类看用 */
  category: string | null;
  /** 物品现在的存放位置（去掉首尾空白，空的为 null）；设备没有，为 null */
  location: string | null;
  /** 物品、设备是否还在这次盘点的办公点和分类里（被删、被移走就是 false） */
  present: boolean;
  /** 不在的原因：被删了，或移到了别的办公点 / 分类 */
  absence: Absence;
};

type StocktakeRow = Omit<Stocktake, 'kinds' | 'categories' | 'locations'> & {
  kinds: string;
  categoriesJson: string | null;
  locationsJson: string | null;
};

const STOCKTAKE_COLUMNS = `
  s.id, s.office_id AS officeId, s.kinds, s.status, s.started_at AS startedAt, s.finished_at AS finishedAt, s.note,
  s.categories AS categoriesJson, s.locations AS locationsJson`;

/**
 * 分类、位置比较前的样子（SQL 版，和 lib/stocktakeScope 的 cleanScopeText 一样）：去掉首尾空白，空串当 null。
 * 「空白」和 JavaScript 的 trim() 去掉的字符一样（空格、制表、换行、全角空格、不换行空格等），SQLite 的 TRIM 默认只去空格
 */
const SCOPE_TRIM_CHARS =
  'char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)';

export function scopeTextSql(column: string): string {
  return `NULLIF(TRIM(${column}, ${SCOPE_TRIM_CHARS}), '')`;
}

/**
 * 一项现在的账面数。设备按当前使用场景：办公场景盘在库（总数 − 没还的领用），家庭场景盘一共有几件
 * （家庭场景的「谁在用」也存成领用记录，在用的也在家里）。清点时记下的 expected_qty 是那一刻按当时场景算的。
 */
function bookQtySql(): string {
  const deviceQty =
    currentScene() === 'home'
      ? 'd.quantity'
      : `d.quantity - COALESCE((
        SELECT SUM(a.quantity) FROM device_assignment a WHERE a.device_id = d.id AND a.returned_on IS NULL), 0)`;
  return `
  CASE i.item_type
    WHEN 'product' THEN (
      SELECT COALESCE(SUM(b.quantity), 0) FROM stock_batch b WHERE b.product_id = i.item_id AND b.quantity > 0)
    ELSE COALESCE((SELECT ${deviceQty} FROM device d WHERE d.id = i.item_id), 0)
  END`;
}

const itemColumns = () => `
  i.id, i.stocktake_id AS stocktakeId, i.item_type AS itemType, i.item_id AS itemId, i.kind, i.name, i.unit,
  i.expected_qty AS expectedQty, i.counted_qty AS countedQty, i.counted_at AS countedAt, i.adjusted_qty AS adjustedQty,
  ${bookQtySql()} AS bookQty,
  CASE i.item_type
    WHEN 'product' THEN (SELECT p.barcode FROM stock_product p WHERE p.id = i.item_id)
    ELSE (SELECT d.serial_no FROM device d WHERE d.id = i.item_id)
  END AS code,
  CASE i.item_type
    WHEN 'product' THEN (SELECT p.category FROM stock_product p WHERE p.id = i.item_id)
    ELSE (SELECT d.category FROM device d WHERE d.id = i.item_id)
  END AS category,
  CASE WHEN i.item_type = 'product' THEN (SELECT p.location FROM stock_product p WHERE p.id = i.item_id) END AS location,
  CASE i.item_type
    WHEN 'product' THEN (
      SELECT CASE
               WHEN p.id IS NULL THEN 'deleted'
               WHEN p.office_id != s.office_id OR instr(',' || s.kinds || ',', ',' || p.kind || ',') = 0 THEN 'moved'
             END
        FROM stocktake s LEFT JOIN stock_product p ON p.id = i.item_id
       WHERE s.id = i.stocktake_id)
    ELSE (
      SELECT CASE WHEN d.id IS NULL THEN 'deleted' WHEN d.office_id != s.office_id THEN 'moved' END
        FROM stocktake s LEFT JOIN device d ON d.id = i.item_id
       WHERE s.id = i.stocktake_id)
  END AS absence`;

type ItemRow = Omit<StocktakeItem, 'present'>;

function nowIso(): string {
  return new Date().toISOString();
}

function toStocktake({ categoriesJson, locationsJson, ...row }: StocktakeRow): Stocktake {
  return { ...row, kinds: parseKinds(row.kinds), categories: parseCategories(categoriesJson), locations: parseLocations(locationsJson) };
}

function toItem(row: ItemRow): StocktakeItem {
  const absence: Absence = row.absence === 'deleted' || row.absence === 'moved' ? row.absence : null;
  return {
    ...row,
    bookQty: roundQty(row.bookQty),
    // 分类、位置去掉首尾空白，空的当 null（同开始盘点时的挑选规则）
    category: cleanScopeText(row.category),
    location: row.itemType === 'product' ? cleanScopeText(row.location) : null,
    absence,
    present: absence === null,
  };
}

/**
 * 完成、放弃盘点一次只跑一个。expo-sqlite 的事务和其他语句共用一个连接，
 * 两个事务同时跑会互相混进去（比如完成到一半点了放弃），所以这里排队执行。
 */
let exclusiveQueue: Promise<unknown> = Promise.resolve();

function runExclusively<T>(task: () => Promise<T>): Promise<T> {
  const run = exclusiveQueue.then(task, task);
  exclusiveQueue = run.catch(() => undefined);
  return run;
}

/** 盘点单不是进行中时给用户看的原因 */
async function notOpenReason(db: SQLiteDatabase, stocktakeId: number): Promise<string> {
  const stocktake = await getStocktake(db, stocktakeId);
  return stocktake ? i18n.t('stocktake.errors.ended') : i18n.t('stocktake.errors.notFound');
}

export async function getStocktake(db: SQLiteDatabase, id: number): Promise<Stocktake | null> {
  const row = await db.getFirstAsync<StocktakeRow>(`SELECT ${STOCKTAKE_COLUMNS} FROM stocktake s WHERE s.id = ?`, [id]);
  return row ? toStocktake(row) : null;
}

export async function getOpenStocktake(db: SQLiteDatabase, officeId: number): Promise<Stocktake | null> {
  const row = await db.getFirstAsync<StocktakeRow>(
    `SELECT ${STOCKTAKE_COLUMNS} FROM stocktake s WHERE s.office_id = ? AND s.status = 'open'`,
    [officeId],
  );
  return row ? toStocktake(row) : null;
}

/** 盘点列表：进行中的在前，其余按开始时间倒序。officeId 为 null 时列出所有办公点的。 */
export function listStocktakes(db: SQLiteDatabase, officeId: number | null): Promise<StocktakeListEntry[]> {
  return listEntries(db, officeId, false);
}

/**
 * 所有办公点进行中的盘点（一个办公点同时只有一次），带已盘几项：开始盘点面板用它给办公点标圆点、
 * 选到这样的办公点时显示提示卡（那一次的开始时间、范围、已盘几样）
 */
export function listOpenStocktakes(db: SQLiteDatabase): Promise<StocktakeListEntry[]> {
  return listEntries(db, null, true);
}

async function listEntries(db: SQLiteDatabase, officeId: number | null, openOnly: boolean): Promise<StocktakeListEntry[]> {
  const open = openOnly ? 1 : 0;
  const rows = await db.getAllAsync<StocktakeRow & { officeName: string | null }>(
    `SELECT ${STOCKTAKE_COLUMNS}, o.name AS officeName
       FROM stocktake s LEFT JOIN office o ON o.id = s.office_id
      WHERE (? IS NULL OR s.office_id = ?) AND (? = 0 OR s.status = 'open')
      ORDER BY s.status = 'open' DESC, s.started_at DESC, s.id DESC`,
    [officeId, officeId, open],
  );
  const counts = await db.getAllAsync<CountRow>(
    `SELECT i.stocktake_id AS stocktakeId, ${COUNT_COLUMNS}
       FROM stocktake_item i JOIN stocktake s ON s.id = i.stocktake_id
      WHERE (? IS NULL OR s.office_id = ?) AND (? = 0 OR s.status = 'open')
      GROUP BY i.stocktake_id`,
    [officeId, officeId, open],
  );
  const byStocktake = new Map(counts.map((count) => [count.stocktakeId, toCountSummary(count)]));
  return rows.map(({ officeName, ...row }) => ({
    ...toStocktake(row),
    officeName,
    summary: byStocktake.get(row.id) ?? summarizeCounts([]),
  }));
}

/**
 * 盘点列表上每张单的计数在数据库里按单汇总（不把所有盘点项都读出来）。规则和 lib/stocktake 的 countState 一样：
 * 差异 = 实盘 − 清点时账面（没有按 0），四舍五入到两位小数后大于 0 是盘盈、小于 0 是盘亏、等于 0 是相符；
 * Math.round(差异 × 100) ≥ 1 等价于 差异 × 100 ≥ 0.5，≤ −1 等价于 差异 × 100 < −0.5（.5 往大的方向入）。
 */
const COUNT_COLUMNS = `
  COUNT(*) AS total,
  SUM(i.counted_qty IS NULL) AS uncounted,
  SUM(i.counted_qty IS NOT NULL AND (i.counted_qty - COALESCE(i.expected_qty, 0)) * 100 >= 0.5) AS surplus,
  SUM(i.counted_qty IS NOT NULL AND (i.counted_qty - COALESCE(i.expected_qty, 0)) * 100 < -0.5) AS deficit`;

type CountRow = { stocktakeId: number; total: number; uncounted: number; surplus: number; deficit: number };

function toCountSummary(row: CountRow): CountSummary {
  const counted = row.total - row.uncounted;
  return {
    total: row.total,
    counted,
    uncounted: row.uncounted,
    match: counted - row.surplus - row.deficit,
    surplus: row.surplus,
    deficit: row.deficit,
  };
}

export async function listStocktakeItems(db: SQLiteDatabase, stocktakeId: number): Promise<StocktakeItem[]> {
  const rows = await db.getAllAsync<ItemRow>(
    `SELECT ${itemColumns()}
       FROM stocktake_item i
      WHERE i.stocktake_id = ?
      ORDER BY CASE i.kind WHEN 'food' THEN 0 WHEN 'daily' THEN 1 ELSE 2 END, i.name COLLATE NOCASE, i.id`,
    [stocktakeId],
  );
  return rows.map(toItem);
}

/** 读盘点单里的一项（和 listStocktakeItems 里的同一个样子）：记完一项只重读这一项 */
export async function getStocktakeItem(db: SQLiteDatabase, itemId: number): Promise<StocktakeItem | null> {
  return getItem(db, itemId);
}

async function getItem(db: SQLiteDatabase, itemId: number): Promise<StocktakeItem | null> {
  const row = await db.getFirstAsync<ItemRow>(
    `SELECT ${itemColumns()} FROM stocktake_item i WHERE i.id = ?`,
    [itemId],
  );
  return row ? toItem(row) : null;
}

/** 值在 values 里（null 匹配空的）：`(x IN (?, ?) OR x IS NULL)`；values 为空返回 null（不限） */
function valueMatch(expression: string, values: readonly (string | null)[]): { sql: string; params: string[] } | null {
  if (!values.length) return null;
  const names = values.filter((value): value is string => value !== null);
  const conditions: string[] = [];
  if (names.length) conditions.push(`${expression} IN (${names.map(() => '?').join(', ')})`);
  if (names.length < values.length) conditions.push(`${expression} IS NULL`);
  return { sql: `(${conditions.join(' OR ')})`, params: names };
}

export type PickedWhere = {
  /** 物品（别名 p）的条件和参数；一样也不挑时为 '0' */
  productWhere: string;
  productParams: (string | number)[];
  /** 设备（别名 d）的条件和参数；一台也不挑时为 '0' */
  deviceWhere: string;
  deviceParams: (string | number)[];
};

/**
 * 开始盘点挑哪些物品、设备的 SQL 条件，按 lib/stocktakeScope 的挑选规则（matchesPicks；单测比对两边挑出来的一样）：
 * 物品：地点、大类在 kinds 里；某个大类挑了分类时这个大类的物品分类要在里面（没挑分类的大类整类都算）；挑了位置时位置要在里面。
 * 设备：地点、kinds 里有设备；挑了设备的类别时类别要在里面；挑了位置时一台都不算。
 * 分类、位置先去掉首尾空白、空串当 null 再比。picks 要是规范化过的。
 */
export function pickedWhere(officeId: number, kinds: readonly StocktakeKind[], picks: StocktakePicks): PickedWhere {
  const productKinds = kinds.filter((kind): kind is 'food' | 'daily' => kind !== 'devices');
  const categoriesOf = (kind: StocktakeKind) =>
    (picks.categories ?? []).filter((entry) => entry.kind === kind).map((entry) => entry.category);
  let productWhere = '0';
  const productParams: (string | number)[] = [];
  if (productKinds.length) {
    const parts = ['p.office_id = ?', `p.kind IN (${productKinds.map(() => '?').join(', ')})`];
    productParams.push(officeId, ...productKinds);
    for (const kind of productKinds) {
      const match = valueMatch(scopeTextSql('p.category'), categoriesOf(kind));
      if (!match) continue;
      parts.push(`(p.kind <> ? OR ${match.sql})`);
      productParams.push(kind, ...match.params);
    }
    const locationMatch = valueMatch(scopeTextSql('p.location'), picks.locations ?? []);
    if (locationMatch) {
      parts.push(locationMatch.sql);
      productParams.push(...locationMatch.params);
    }
    productWhere = parts.join(' AND ');
  }
  let deviceWhere = '0';
  const deviceParams: (string | number)[] = [];
  if (kinds.includes('devices') && !picks.locations?.length) {
    const parts = ['d.office_id = ?'];
    deviceParams.push(officeId);
    const match = valueMatch(scopeTextSql('d.category'), categoriesOf('devices'));
    if (match) {
      parts.push(match.sql);
      deviceParams.push(...match.params);
    }
    deviceWhere = parts.join(' AND ');
  }
  return { productWhere, productParams, deviceWhere, deviceParams };
}

/**
 * 开始盘点面板用：这个地点的物品按「大类 + 分类 + 位置」、设备按类别分组的件数（分类、位置先去掉首尾空白，空的当 null；设备的位置为 null）。
 * 每组只读一个数，不把物品一样样读出来；「这次要盘几样」和选分类、位置时每一项的样数都从它按挑选规则算（lib/stocktakeScope 的 countPicked），
 * 和真正建盘点单时挑出来的一样多。
 */
export async function countStocktakeScope(db: SQLiteDatabase, officeId: number): Promise<ScopeGroup[]> {
  const products = await db.getAllAsync<ScopeGroup>(
    `SELECT p.kind AS kind, ${scopeTextSql('p.category')} AS category, ${scopeTextSql('p.location')} AS location, COUNT(*) AS count
       FROM stock_product p
      WHERE p.office_id = ?
      GROUP BY 1, 2, 3`,
    [officeId],
  );
  const devices = await db.getAllAsync<{ category: string | null; count: number }>(
    `SELECT ${scopeTextSql('d.category')} AS category, COUNT(*) AS count FROM device d WHERE d.office_id = ? GROUP BY 1`,
    [officeId],
  );
  return [...products, ...devices.map((row) => ({ kind: 'devices' as const, category: row.category, location: null, count: row.count }))];
}

/**
 * 开始盘点：把地点里所选分类的物品、设备都列进盘点单（名称、单位留快照）。
 * picks：还可以挑物品的分类、存放位置，设备的类别（规则见 lib/stocktakeScope）；不挑就是所选大类的全部。规范化后存进盘点单。
 * 同一个地点已经有进行中的盘点时报错；挑出来一样都没有时也报错。返回盘点单 id。
 *
 * 盘点项用 INSERT … SELECT 在库里一次建好，不把物品读出来再一行一行写（一个地点 5000 样物品时，以前逐行插入，手机上要好几秒）。
 * 建出来的和以前逐行写的一样：物品在前按物品 id 排，设备在后按设备 id 排，各行的 id 也按这个顺序给。
 */
export async function startStocktake(
  db: SQLiteDatabase,
  officeId: number,
  kinds: readonly StocktakeKind[],
  picks: Partial<StocktakePicks> | null = null,
): Promise<number> {
  const selected = parseKinds(serializeKinds(kinds));
  if (!selected.length) throw new Error(i18n.t('stocktake.errors.pickKind'));
  if (await getOpenStocktake(db, officeId)) throw new Error(i18n.t('stocktake.errors.openExists', { place: currentTerms().placeInline }));

  const scope = normalizePicks(picks);
  const { productWhere, productParams, deviceWhere, deviceParams } = pickedWhere(officeId, selected, scope);
  const counted = await db.getFirstAsync<{ products: number; devices: number }>(
    `SELECT (SELECT COUNT(*) FROM stock_product p WHERE ${productWhere}) AS products,
            (SELECT COUNT(*) FROM device d WHERE ${deviceWhere}) AS devices`,
    [...productParams, ...deviceParams],
  );
  if (!counted?.products && !counted?.devices) {
    throw new Error(scope.categories || scope.locations ? i18n.t('stocktake.scope.nothingPicked') : i18n.t('stocktake.errors.nothingInKinds'));
  }

  let stocktakeId = 0;
  await db.withTransactionAsync(async () => {
    const result = await db.runAsync(
      "INSERT INTO stocktake (office_id, kinds, status, started_at, categories, locations) VALUES (?, ?, 'open', ?, ?, ?)",
      [officeId, serializeKinds(selected), nowIso(), serializePickList(scope.categories), serializePickList(scope.locations)],
    );
    stocktakeId = result.lastInsertRowId;
    if (counted.products) {
      await db.runAsync(
        `INSERT INTO stocktake_item (stocktake_id, item_type, item_id, kind, name, unit)
         SELECT ?, 'product', p.id, p.kind, p.name, p.unit
           FROM stock_product p
          WHERE ${productWhere}
          ORDER BY p.id`,
        [stocktakeId, ...productParams],
      );
    }
    if (counted.devices) {
      // 名称带上型号：「名称（型号）」，没有型号（空、空字符串）只写名称；单位存「件」，显示时按语言（lib/stocktake 的 itemUnit）
      await db.runAsync(
        // i18n-allow: 存库的值（设备名称里型号的括号、设备的单位）
        `INSERT INTO stocktake_item (stocktake_id, item_type, item_id, kind, name, unit)
         SELECT ?, 'device', d.id, 'devices',
                CASE WHEN d.model IS NULL OR d.model = '' THEN d.name ELSE d.name || '（' || d.model || '）' END, '件'
           FROM device d
          WHERE ${deviceWhere}
          ORDER BY d.id`,
        [stocktakeId, ...deviceParams],
      );
    }
  });
  return stocktakeId;
}

async function assertOpen(db: SQLiteDatabase, stocktakeId: number): Promise<void> {
  const stocktake = await getStocktake(db, stocktakeId);
  if (!stocktake) throw new Error(i18n.t('stocktake.errors.notFound'));
  if (stocktake.status !== 'open') throw new Error(i18n.t('stocktake.errors.ended'));
}

/**
 * 记一项的实盘数（最小单位）。同时记下此刻的账面数：完成时按「实盘 − 清点时的账面」调整，
 * 清点之后又入库、出库的数量不受影响。
 */
export async function recordCount(db: SQLiteDatabase, itemId: number, countedQty: number): Promise<void> {
  const item = await getItem(db, itemId);
  if (!item) throw new Error(i18n.t('stocktake.errors.itemNotFound'));
  await assertOpen(db, item.stocktakeId);
  if (item.absence === 'deleted') throw new Error(i18n.t('stocktake.errors.itemDeleted'));
  if (item.absence === 'moved') throw new Error(i18n.t('stocktake.errors.itemMoved', { place: currentTerms().placeInline }));
  if (!(countedQty >= 0)) throw new Error(i18n.t('stocktake.errors.countNegative'));
  if (item.itemType === 'device' && !Number.isInteger(countedQty)) throw new Error(i18n.t('stocktake.errors.deviceInteger'));
  await db.runAsync('UPDATE stocktake_item SET counted_qty = ?, expected_qty = ?, counted_at = ? WHERE id = ?', [
    roundQty(countedQty),
    item.bookQty,
    nowIso(),
    itemId,
  ]);
}

/** 把一项改回「未盘」 */
export async function clearCount(db: SQLiteDatabase, itemId: number): Promise<void> {
  const item = await getItem(db, itemId);
  if (!item) return;
  await assertOpen(db, item.stocktakeId);
  await db.runAsync(
    'UPDATE stocktake_item SET counted_qty = NULL, expected_qty = NULL, counted_at = NULL WHERE id = ?',
    [itemId],
  );
}

/**
 * 扫码找盘点单里的一项：物品条码、包装条码（带上包装单位）、设备序列号。
 * 不在这次盘点里返回 null。
 */
export async function findStocktakeItemByCode(
  db: SQLiteDatabase,
  stocktakeId: number,
  code: string,
): Promise<{ itemId: number; packUnit: string | null } | null> {
  const trimmed = code.trim();
  if (!trimmed) return null;
  const stocktake = await getStocktake(db, stocktakeId);
  if (!stocktake) return null;
  const match = await findByBarcode(db, trimmed, stocktake.officeId);
  if (match) {
    const row = await db.getFirstAsync<{ id: number }>(
      "SELECT id FROM stocktake_item WHERE stocktake_id = ? AND item_type = 'product' AND item_id = ?",
      [stocktakeId, match.product.id],
    );
    if (row) return { itemId: row.id, packUnit: match.pack?.unit ?? null };
  }
  const device = await db.getFirstAsync<{ id: number }>(
    `SELECT i.id FROM stocktake_item i
       JOIN stocktake s ON s.id = i.stocktake_id
       JOIN device d ON d.id = i.item_id AND d.office_id = s.office_id
      WHERE i.stocktake_id = ? AND i.item_type = 'device' AND d.serial_no = ?`,
    [stocktakeId, trimmed],
  );
  return device ? { itemId: device.id, packUnit: null } : null;
}

export type FinishResult = CountSummary & {
  /** 实际改了库存的物品数 */
  adjustedProducts: number;
  /** 有差异的设备数（不自动改，要手动处理） */
  deviceDifferences: number;
};

/**
 * 完成盘点：已盘的物品按「实盘 − 清点时的账面」调整库存（盘亏先扣最早到期的批次，
 * 盘盈加到最早到期的那一批，没有批次就新建一批），每项记一条「调整」出入库记录。
 * 设备只记差异，不改数量；未盘的不调整；盘点期间被删掉或移到别的办公点 / 分类的跳过。
 * 先在事务里把状态从「进行中」改成「已完成」（改不动就说明已经结束了，报错、什么都不调），
 * 再在同一个事务里调库存，所以同一张盘点单不会调两次。
 */
export function finishStocktake(db: SQLiteDatabase, stocktakeId: number): Promise<FinishResult> {
  return runExclusively(async () => {
    let result: FinishResult | null = null;
    await db.withTransactionAsync(async () => {
      const now = nowIso();
      const claimed = await db.runAsync(
        "UPDATE stocktake SET status = 'done', finished_at = ? WHERE id = ? AND status = 'open'",
        [now, stocktakeId],
      );
      if (claimed.changes !== 1) throw new Error(await notOpenReason(db, stocktakeId));

      const items = await listStocktakeItems(db, stocktakeId);
      let adjustedProducts = 0;
      let deviceDifferences = 0;
      for (const item of items) {
        const state = countState(item);
        if (state === 'uncounted' || !item.present || item.countedQty === null) continue;
        if (item.itemType === 'device') {
          if (state !== 'match') deviceDifferences += 1;
          continue;
        }
        const expected = item.expectedQty ?? 0;
        if (state === 'match') {
          await db.runAsync('UPDATE stocktake_item SET adjusted_qty = 0 WHERE id = ?', [item.id]);
          continue;
        }
        const batches = await db.getAllAsync<{ id: number; quantity: number; expiryDate: string | null }>(
          'SELECT id, quantity, expiry_date AS expiryDate FROM stock_batch WHERE product_id = ? AND quantity > 0',
          [item.itemId],
        );
        const plan = planAdjustment(batches, item.countedQty - expected);
        for (const update of plan.updates) {
          if (update.quantity <= 0) {
            await db.runAsync('DELETE FROM stock_batch WHERE id = ?', [update.id]);
          } else {
            await db.runAsync('UPDATE stock_batch SET quantity = ? WHERE id = ?', [update.quantity, update.id]);
          }
        }
        if (plan.newBatchQty > 0) {
          await db.runAsync(
            'INSERT INTO stock_batch (product_id, quantity, expiry_date, added_on, note) VALUES (?, ?, NULL, ?, ?)',
            [item.itemId, plan.newBatchQty, todayStr(), '盘点多出'], // i18n-allow: 存库的值（批次备注）
          );
        }
        if (plan.applied !== 0) {
          await db.runAsync(
            `INSERT INTO stock_movement
               (product_id, type, delta, expiry_date, happened_at, note, input_qty, input_unit, unit_price, total_price)
             VALUES (?, 'adjust', ?, ?, ?, ?, NULL, NULL, NULL, NULL)`,
            [item.itemId, plan.applied, plan.targetExpiry, now, adjustmentNote(expected, item.countedQty, plan.applied)],
          );
          await db.runAsync('UPDATE stock_product SET updated_at = ? WHERE id = ?', [now, item.itemId]);
          adjustedProducts += 1;
        }
        await db.runAsync('UPDATE stocktake_item SET adjusted_qty = ? WHERE id = ?', [plan.applied, item.id]);
      }
      result = { ...summarizeCounts(items), adjustedProducts, deviceDifferences };
    });
    if (!result) throw new Error(i18n.t('stocktake.errors.finishFailed'));
    return result;
  });
}

/** 放弃盘点：不改库存，盘点单留作记录。已经完成或放弃过的报错。 */
export function cancelStocktake(db: SQLiteDatabase, stocktakeId: number): Promise<void> {
  return runExclusively(async () => {
    const result = await db.runAsync(
      "UPDATE stocktake SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'open'",
      [nowIso(), stocktakeId],
    );
    if (result.changes !== 1) throw new Error(await notOpenReason(db, stocktakeId));
  });
}

/** 删掉一个办公点的全部盘点（删办公点时用） */
export async function deleteStocktakesOfOffice(db: SQLiteDatabase, officeId: number): Promise<void> {
  await db.runAsync('DELETE FROM stocktake_item WHERE stocktake_id IN (SELECT id FROM stocktake WHERE office_id = ?)', [
    officeId,
  ]);
  await db.runAsync('DELETE FROM stocktake WHERE office_id = ?', [officeId]);
}

/**
 * 导入替换了某办公点的这些分类后，删掉涉及这些分类的「进行中」盘点：
 * 导入会重建物品和设备，id 变了，旧盘点单对不上。已完成、已放弃的是快照，保留。
 */
export async function dropOpenStocktakesFor(
  db: SQLiteDatabase,
  officeId: number,
  replacedKinds: readonly StocktakeKind[],
): Promise<void> {
  const open = await db.getAllAsync<{ id: number; kinds: string }>(
    "SELECT id, kinds FROM stocktake WHERE office_id = ? AND status = 'open'",
    [officeId],
  );
  for (const stocktake of open) {
    if (!parseKinds(stocktake.kinds).some((kind) => replacedKinds.includes(kind))) continue;
    await db.runAsync('DELETE FROM stocktake_item WHERE stocktake_id = ?', [stocktake.id]);
    await db.runAsync('DELETE FROM stocktake WHERE id = ?', [stocktake.id]);
  }
}

/** 所有进行中的盘点在哪个办公点、盘哪些分类（导入、撤销导入前提示会清掉哪些用） */
export async function listOpenStocktakeScopes(db: SQLiteDatabase): Promise<OpenStocktakeScope[]> {
  const rows = await db.getAllAsync<{ officeName: string | null; kinds: string }>(
    `SELECT o.name AS officeName, s.kinds
       FROM stocktake s LEFT JOIN office o ON o.id = s.office_id
      WHERE s.status = 'open'
      ORDER BY s.id`,
  );
  return rows.map((row) => ({ officeName: row.officeName, kinds: parseKinds(row.kinds) }));
}
