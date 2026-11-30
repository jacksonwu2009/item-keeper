import type { SQLiteDatabase } from 'expo-sqlite';

import { getSettings, type AppSettings } from '../db/settings';
import {
  getLastPurchasePrice,
  getLastStockIn,
  getProduct,
  listBatches,
  listMovements,
  listPacks,
  type LastPurchasePrice,
  type StockBatch,
  type StockMovement,
  type StockProduct,
} from '../db/stock';
import { todayStr } from './dates';
import type { PackUnit } from './packs';
import { forgetPage, peekPage, readPage } from './pageReads';

/**
 * 物品详情（app/stock/[id].tsx）打开时读的：手指一碰到食品、日用品列表、提醒列表的某一行就开始读（prefetchStockDetail），
 * 详情页打开时已经读好就直接画（peekStockDetail），不先空着；回到这一页、再次打开时数据没变过就用上次读好的，不重读（lib/pageReads）。
 * key 带上今天：批次的过期状态按今天算，过了零点要重画。
 * 碰到一行就读：滑列表时手指落在哪一行也会读一份，只留最近 KEEP_DETAILS 样，不把别的页面读好的挤掉。
 */

/** 物品详情最多留几份 */
const KEEP_DETAILS = 4;

export type StockDetail = {
  product: StockProduct | null;
  batches: StockBatch[];
  movements: StockMovement[];
  packs: PackUnit[];
  settings: AppSettings;
  lastPrice: LastPurchasePrice | null;
  lastIn: StockMovement | null;
};

function detailKey(productId: number): string {
  return `物品详情|${productId}|${todayStr()}`; // i18n-allow: 缓存的 key，不显示
}

/** 最近读的几样物品详情的 key，旧的在前 */
const recentKeys: string[] = [];

/** 记下这一样是最近读的；挤出最近几样的，读好的那一份不再留（还在读的读完再丢，见 readKept） */
function keepRecent(key: string): void {
  const index = recentKeys.indexOf(key);
  if (index >= 0) recentKeys.splice(index, 1);
  recentKeys.push(key);
  while (recentKeys.length > KEEP_DETAILS) {
    const oldest = recentKeys.shift();
    if (oldest !== undefined) forgetPage(oldest);
  }
}

/** 读（或接着用）这一份；读完时（这时才记进 lib/pageReads）已经被挤出最近几样的，不再留 */
function readKept(db: SQLiteDatabase, key: string, load: () => Promise<StockDetail>): Promise<StockDetail> {
  keepRecent(key);
  const promise = readPage(db, key, load);
  const dropIfOld = () => {
    if (!recentKeys.includes(key)) forgetPage(key);
  };
  promise.then(dropIfOld, dropIfOld);
  return promise;
}

async function loadStockDetail(db: SQLiteDatabase, productId: number): Promise<StockDetail> {
  const [product, batches, movements, packs, settings, lastPrice, lastIn] = await Promise.all([
    getProduct(db, productId),
    listBatches(db, productId),
    listMovements(db, productId, 100),
    listPacks(db, productId),
    getSettings(db),
    getLastPurchasePrice(db, productId),
    getLastStockIn(db, productId),
  ]);
  return { product, batches, movements, packs, settings, lastPrice, lastIn };
}

/** 详情页读：数据没变过，读过（或正在读）的就用那一份 */
export function readStockDetail(db: SQLiteDatabase, productId: number): Promise<StockDetail> {
  return readKept(db, detailKey(productId), () => loadStockDetail(db, productId));
}

/** 手指碰到列表里某一行时调：开始读这样东西的详情，不等结果；读失败不管，页面打开后会自己再读 */
export function prefetchStockDetail(db: SQLiteDatabase, productId: number): void {
  readStockDetail(db, productId).catch(() => undefined);
}

/** 详情页打开时：碰到那一行时已经读好的（数据没变过），没有返回 undefined */
export function peekStockDetail(db: SQLiteDatabase, productId: number): StockDetail | undefined {
  return peekPage<StockDetail>(db, detailKey(productId));
}
