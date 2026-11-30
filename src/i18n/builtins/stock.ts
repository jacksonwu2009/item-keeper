/**
 * 食品、日用品存库的内置选项（docs/i18n.md「存库的内置选项」）：库里、服务端、备份文件里存简体中文原值，
 * 显示时按当前语言翻；用户自己填的值（表里没有）原样显示。存的时候、比较、分组、筛选一律用原值。
 */
import { builtinLabel, defineBuiltins, isBuiltinValue } from '../builtins';
import { currentLanguage } from '../current';
import { textIn } from '../i18n';
import type { Language } from '../languages';

/** 默认单位（lib/stock.ts 的 DEFAULT_UNITS、包装单位的建议）；kg 各语言一样，不用翻 */
export const STOCK_UNITS = defineBuiltins({
  件: 'stock.unit.piece', // i18n-allow: 存库的值
  个: 'stock.unit.each', // i18n-allow: 存库的值
  袋: 'stock.unit.bag', // i18n-allow: 存库的值
  盒: 'stock.unit.box', // i18n-allow: 存库的值
  瓶: 'stock.unit.bottle', // i18n-allow: 存库的值
  罐: 'stock.unit.can', // i18n-allow: 存库的值
  箱: 'stock.unit.case', // i18n-allow: 存库的值
  包: 'stock.unit.pack', // i18n-allow: 存库的值
  斤: 'stock.unit.jin', // i18n-allow: 存库的值
  卷: 'stock.unit.roll', // i18n-allow: 存库的值
  支: 'stock.unit.tube', // i18n-allow: 存库的值
  块: 'stock.unit.bar', // i18n-allow: 存库的值
  提: 'stock.unit.multipack', // i18n-allow: 存库的值
});

/** 物品分类的固定选项（lib/categories.ts） */
export const STOCK_CATEGORIES = defineBuiltins({
  粮油米面: 'stock.category.staples', // i18n-allow: 存库的值
  调味品: 'stock.category.condiments', // i18n-allow: 存库的值
  零食: 'stock.category.snacks', // i18n-allow: 存库的值
  饮料冲调: 'stock.category.drinks', // i18n-allow: 存库的值
  乳品: 'stock.category.dairy', // i18n-allow: 存库的值
  生鲜: 'stock.category.fresh', // i18n-allow: 存库的值
  速食冻品: 'stock.category.frozen', // i18n-allow: 存库的值
  纸品: 'stock.category.paper', // i18n-allow: 存库的值
  清洁用品: 'stock.category.cleaning', // i18n-allow: 存库的值
  洗护用品: 'stock.category.personalCare', // i18n-allow: 存库的值
  厨房用品: 'stock.category.kitchen', // i18n-allow: 存库的值
  药品: 'stock.category.medicine', // i18n-allow: 存库的值
  办公用品: 'stock.category.officeSupplies', // i18n-allow: 存库的值
  其他: 'stock.category.other', // i18n-allow: 存库的值
});

/** 出库原因（lib/stock.ts 的 OUT_REASONS），单件出库和出库单共用 */
export const OUT_REASONS_TABLE = defineBuiltins({
  用掉: 'stock.outReason.used', // i18n-allow: 存库的值
  过期丢弃: 'stock.outReason.expired', // i18n-allow: 存库的值
  坏了: 'stock.outReason.broken', // i18n-allow: 存库的值
  送人: 'stock.outReason.gift', // i18n-allow: 存库的值
  其他: 'stock.outReason.other', // i18n-allow: 存库的值
});

/** App 自己写进流水备注的话（删一批时记的调整） */
const MOVEMENT_NOTES = defineBuiltins({
  删除这一批: 'stock.movementNote.batchDeleted', // i18n-allow: 存库的值
  开启同步时的库存: 'stock.movementNote.initialStock', // i18n-allow: 存库的值（sync/link 的 INITIAL_STOCK_NOTE，服务端也存这句）
});

/** 出库备注里原因和补充说明之间的分隔（lib/stock.ts 的 outNote 存的写法） */
const OUT_NOTE_SEPARATOR = '，'; // i18n-allow: 存库的分隔符

export function unitLabel(unit: string, language: Language = currentLanguage()): string {
  return builtinLabel(STOCK_UNITS, unit, language);
}

export function categoryLabel(category: string, language: Language = currentLanguage()): string {
  return builtinLabel(STOCK_CATEGORIES, category, language);
}

export function outReasonLabel(reason: string, language: Language = currentLanguage()): string {
  return builtinLabel(OUT_REASONS_TABLE, reason, language);
}

/**
 * 流水上的备注：「用掉」「用掉，年会用」这类出库备注翻开头的原因，补充说明原样留着；
 * App 记的「删除这一批」「开启同步时的库存」整句翻；别的（用户填的、服务端记的）原样显示
 */
export function movementNoteLabel(note: string, language: Language = currentLanguage()): string {
  if (isBuiltinValue(MOVEMENT_NOTES, note)) return builtinLabel(MOVEMENT_NOTES, note, language);
  const cut = note.indexOf(OUT_NOTE_SEPARATOR);
  const reason = cut < 0 ? note : note.slice(0, cut);
  if (!isBuiltinValue(OUT_REASONS_TABLE, reason)) return note;
  const label = builtinLabel(OUT_REASONS_TABLE, reason, language);
  return cut < 0 ? label : `${label}${textIn(language, 'stock.outReason.separator')}${note.slice(cut + OUT_NOTE_SEPARATOR.length)}`;
}
