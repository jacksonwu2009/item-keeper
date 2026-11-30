import { builtinLabel, defineBuiltins } from '../builtins';
import type { Language } from '../languages';

/**
 * 设备类别：库里、服务端、备份文件里存简体中文原值（db/devices 的 DEVICE_CATEGORIES，单机版家庭场景还有
 * lib/devicePresets 的 HOME_DEVICE_CATEGORIES），显示时按当前语言翻；用户自己填的类别（表里没有）原样显示。
 * 比较、分组、筛选一律用原值（docs/i18n.md「存库的内置选项」）。
 */
export const DEVICE_CATEGORY_LABELS = defineBuiltins({
  笔记本: 'devices.category.laptop', // i18n-allow: 存库的值
  台式机: 'devices.category.desktop', // i18n-allow: 存库的值
  显示器: 'devices.category.monitor', // i18n-allow: 存库的值
  键盘: 'devices.category.keyboard', // i18n-allow: 存库的值
  鼠标: 'devices.category.mouse', // i18n-allow: 存库的值
  耳机: 'devices.category.headphones', // i18n-allow: 存库的值
  扩展坞: 'devices.category.dock', // i18n-allow: 存库的值
  充电器: 'devices.category.charger', // i18n-allow: 存库的值
  手机: 'devices.category.phone', // i18n-allow: 存库的值
  平板: 'devices.category.tablet', // i18n-allow: 存库的值
  其他: 'devices.category.other', // i18n-allow: 存库的值
  电视: 'devices.category.tv', // i18n-allow: 存库的值
  冰箱: 'devices.category.fridge', // i18n-allow: 存库的值
  洗衣机: 'devices.category.washer', // i18n-allow: 存库的值
  空调: 'devices.category.airConditioner', // i18n-allow: 存库的值
  热水器: 'devices.category.waterHeater', // i18n-allow: 存库的值
  厨房电器: 'devices.category.kitchen', // i18n-allow: 存库的值
  电脑: 'devices.category.computer', // i18n-allow: 存库的值
  相机: 'devices.category.camera', // i18n-allow: 存库的值
  路由器: 'devices.category.router', // i18n-allow: 存库的值
});

/** 存的类别显示成当前语言 */
export function deviceCategoryLabel(category: string, language: Language): string {
  return builtinLabel(DEVICE_CATEGORY_LABELS, category, language);
}
