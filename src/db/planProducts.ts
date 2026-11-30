import type { SQLiteDatabase } from 'expo-sqlite';

import type { PlanProduct, PlanWarranty } from '../lib/reminderPlan';
import { cleanScopeText } from '../lib/stocktakeScope';
import { listDevices } from './devices';
import { listOffices } from './offices';
import { listAllBatches, listProducts } from './stock';

/**
 * 读出算提醒要用的物品。officeId 为 null 时是所有办公点；
 * 这时如果有不止一个办公点，名字前面加上办公点，通知里分得清是哪儿的东西。
 */
export async function loadPlanProducts(db: SQLiteDatabase, officeId: number | null = null): Promise<PlanProduct[]> {
  const [products, batches, offices] = await Promise.all([
    listProducts(db, undefined, officeId),
    listAllBatches(db),
    listOffices(db),
  ]);
  const prefix = officeId === null && offices.length > 1;
  const officeNames = new Map(offices.map((office) => [office.id, office.name]));
  const byProduct = new Map<number, PlanProduct['batches']>();
  for (const batch of batches) {
    const list = byProduct.get(batch.productId) ?? [];
    list.push({ quantity: batch.quantity, expiryDate: batch.expiryDate });
    byProduct.set(batch.productId, list);
  }
  return products.map((product) => ({
    id: product.id,
    kind: product.kind,
    name: prefix ? `${officeNames.get(product.officeId) ?? ''}·${product.name}` : product.name,
    unit: product.unit,
    totalQty: product.totalQty,
    lowStockThreshold: product.lowStockThreshold,
    expiryLeadDays: product.expiryLeadDays,
    batches: byProduct.get(product.id) ?? [],
    searchFields: product,
    category: cleanScopeText(product.category),
    location: cleanScopeText(product.location),
  }));
}

/**
 * 家庭场景要提醒保修的设备（有保修到期日的）。和物品一样，看全部地点时、有不止一个地点就在名字前面加地点。
 * 保修提醒只在家庭场景发：只对家庭场景的库调。
 */
export async function loadPlanWarranties(db: SQLiteDatabase, officeId: number | null = null): Promise<PlanWarranty[]> {
  const [devices, offices] = await Promise.all([listDevices(db, officeId), listOffices(db)]);
  const prefix = officeId === null && offices.length > 1;
  const officeNames = new Map(offices.map((office) => [office.id, office.name]));
  return devices
    .filter((device) => device.warrantyUntil)
    .map((device) => ({
      name: prefix ? `${officeNames.get(device.officeId) ?? ''}·${device.name}` : device.name,
      warrantyUntil: device.warrantyUntil as string,
    }));
}
