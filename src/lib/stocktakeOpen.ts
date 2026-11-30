import type { SQLiteDatabase } from 'expo-sqlite';

import { listAllPacks } from '../db/stock';
import { getStocktake, listStocktakeItems, type Stocktake, type StocktakeItem } from '../db/stocktake';
import type { PackUnit } from './packs';
import { peekPage, prefetchPage, readPage } from './pageReads';

/**
 * 盘点页（app/stocktake/[id].tsx）打开时读的：盘点单、全部盘点项、包装规格（清点时按箱、按包填用）。
 * 盘点列表手指一碰到一行（或开始盘点建好单）时就开始读（prefetchStocktakePage），页面打开时已经读好就直接画（peekStocktakePage）；
 * 回到这一页、再次打开时数据没变过就用上次读好的，不重读（lib/pageReads）。写法和联网版一样（联网版还要读按批次数的明细）。
 */
export type StocktakePage = {
  stocktake: Stocktake | null;
  items: StocktakeItem[];
  packsByProduct: Map<number, PackUnit[]>;
};

export const EMPTY_STOCKTAKE_PAGE: StocktakePage = { stocktake: null, items: [], packsByProduct: new Map() };

function stocktakeKey(stocktakeId: number): string {
  return `盘点|${stocktakeId}`; // i18n-allow: 缓存的键
}

async function loadStocktakePage(db: SQLiteDatabase, stocktakeId: number): Promise<StocktakePage> {
  const [stocktake, items, packs] = await Promise.all([
    getStocktake(db, stocktakeId),
    listStocktakeItems(db, stocktakeId),
    listAllPacks(db),
  ]);
  const packsByProduct = new Map<number, PackUnit[]>();
  for (const { productId, ...pack } of packs) {
    packsByProduct.set(productId, [...(packsByProduct.get(productId) ?? []), pack]);
  }
  return { stocktake, items, packsByProduct };
}

/** 盘点页读：数据没变过、读过（或正在读）这张单的就用那一份 */
export function readStocktakePage(db: SQLiteDatabase, stocktakeId: number): Promise<StocktakePage> {
  return readPage(db, stocktakeKey(stocktakeId), () => loadStocktakePage(db, stocktakeId));
}

/** 盘点列表手指碰到一行、开始盘点建好单时调：开始读这张单的盘点页 */
export function prefetchStocktakePage(db: SQLiteDatabase, stocktakeId: number): void {
  prefetchPage(db, stocktakeKey(stocktakeId), () => loadStocktakePage(db, stocktakeId));
}

/** 盘点页打开时：按下时已经读好的（数据没变过），没有返回 undefined */
export function peekStocktakePage(db: SQLiteDatabase, stocktakeId: number): StocktakePage | undefined {
  return peekPage<StocktakePage>(db, stocktakeKey(stocktakeId));
}
