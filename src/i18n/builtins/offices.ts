import { builtinLabel, defineBuiltins } from '../builtins';
import type { Language } from '../languages';

/**
 * 库里建的第一个办公点的名字（「默认办公点」；单机版家庭场景的库第一次打开时改成「家」）：存简体中文原值，
 * 显示时按当前语言翻；改过名的（表里没有）原样显示。比较、改名框里一律用原值（docs/i18n.md「存库的内置选项」）。
 */
export const OFFICE_NAMES = defineBuiltins({
  默认办公点: 'offices.defaultName', // i18n-allow: 存库的值
  家: 'offices.homeName', // i18n-allow: 存库的值
});

/** 存的办公点名显示成当前语言 */
export function officeDisplayName(name: string, language: Language): string {
  return builtinLabel(OFFICE_NAMES, name, language);
}
