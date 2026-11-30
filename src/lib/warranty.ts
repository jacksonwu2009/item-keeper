/** 设备保修与配件的纯函数（有单测）。说明文字按调用时的语言写（i18n/current）。 */

import { currentLanguage } from '../i18n/current';
import { formatDate } from '../i18n/format';
import { i18n } from '../i18n/i18n';
import { diffDays, expiryFromShelfLife } from './dates';

export type WarrantyLevel = 'ok' | 'soon' | 'expired';
export type WarrantyStatus = { level: WarrantyLevel; text: string; daysLeft: number };

/** 剩这么多天以内算「快过保」 */
export const WARRANTY_SOON_DAYS = 30;

export function warrantyStatus(warrantyUntil: string | null, today: string): WarrantyStatus | null {
  if (!warrantyUntil) return null;
  const daysLeft = diffDays(warrantyUntil, today);
  if (daysLeft < 0) return { level: 'expired', text: i18n.t('devices.warranty.expired', { count: -daysLeft }), daysLeft };
  if (daysLeft === 0) return { level: 'soon', text: i18n.t('devices.warranty.endsToday'), daysLeft };
  if (daysLeft <= WARRANTY_SOON_DAYS) return { level: 'soon', text: i18n.t('devices.warranty.daysLeft', { count: daysLeft }), daysLeft };
  const date = formatDate(warrantyUntil, 'full', currentLanguage());
  return { level: 'ok', text: i18n.t('devices.warranty.until', { date }), daysLeft };
}

export type WarrantyUnit = 'month' | 'year';

/** 按购买日期和保修年限算保修到期日：购买 2026-11-18、保修 1 年 → 2027-11-17。 */
export function warrantyEnd(purchaseDate: string, amount: number, unit: WarrantyUnit): string {
  return expiryFromShelfLife(purchaseDate, amount, unit);
}

export type Accessory = { name: string; quantity: number };

/** 「充电器 ×1、扩展坞 ×2」（英文界面用「, 」隔开） */
export function describeAccessories(accessories: Accessory[]): string {
  return accessories
    .map((item) => i18n.t('devices.accessory.item', { name: item.name, quantity: item.quantity }))
    .join(i18n.t('format.listSeparator'));
}

/** 配件清单校验：名称不能空、不能重复，数量 1–9999 的整数。 */
export function validateAccessories(accessories: Accessory[]): string | null {
  const seen = new Set<string>();
  for (const item of accessories) {
    const name = item.name.trim();
    if (!name) return i18n.t('devices.accessory.nameEmpty');
    if (seen.has(name)) return i18n.t('devices.accessory.duplicate', { name });
    seen.add(name);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 9999) {
      return i18n.t('devices.accessory.quantityRange', { name });
    }
  }
  return null;
}
