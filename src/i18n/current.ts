import { SOURCE_FORMAT, type FormatLocale } from './format';
import type { Language } from './languages';

/**
 * 现在的语言和币种，给不在组件里的代码用（报表算数时写金额、排通知、拼缓存的键）：调用时读一次。
 * 值由 locale.ts 在启动时、换语言或币种时设进来；这个文件不碰 React Native，单测里 import 拿到的是简体中文、人民币。
 */
let format: FormatLocale = SOURCE_FORMAT;

export function currentFormat(): FormatLocale {
  return format;
}

export function currentLanguage(): Language {
  return format.lang;
}

/** 语言、币种拼成一段字：读出来的结果里带了按语言写好的字时，放进缓存的键里，换了语言、币种就不用旧的 */
export function formatSignature(fmt: FormatLocale = format): string {
  return `${fmt.lang}|${fmt.currency}`;
}

export function setCurrentFormat(next: FormatLocale): void {
  format = next;
}
