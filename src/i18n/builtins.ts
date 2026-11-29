import { textIn } from './i18n';
import type { Language } from './languages';

/**
 * App 内置、会存进库里的选项（出库原因「用掉 / 过期丢弃 / 送人 / 坏了」、默认分类、默认单位、默认办公点名这类）：
 * 库里、服务端、备份文件里一直存简体中文原值，不因为换语言改动；只在显示时按当前语言翻（docs/i18n.md「存库的内置选项」）。
 *
 * 每个模块在自己的代码里定义一张表：存的原值 → 文案键。原值那一行后面写「// i18n-allow: 存库的值」，检查就不会把它当界面文案。
 *   export const OUT_REASONS = defineBuiltins({
 *     用掉: 'stock.outReason.used', // i18n-allow: 存库的值
 *   });
 * 显示时：builtinLabel(OUT_REASONS, row.note, language)；用户自己填的值（表里没有）原样显示。
 * 存的时候、比较、分组、筛选一律用原值，不用翻出来的字。
 */

export type BuiltinTable = Readonly<Record<string, string>>;

export function defineBuiltins<T extends Record<string, string>>(table: T): Readonly<T> {
  return Object.freeze({ ...table });
}

/** 存的值显示成当前语言：表里有就翻，没有（用户自己填的）原样返回 */
export function builtinLabel(table: BuiltinTable, stored: string, language: Language): string {
  const key = Object.prototype.hasOwnProperty.call(table, stored) ? table[stored] : undefined;
  return key ? textIn(language, key) : stored;
}

/** 是不是内置选项（存的原值） */
export function isBuiltinValue(table: BuiltinTable, stored: string): boolean {
  return Object.prototype.hasOwnProperty.call(table, stored);
}
