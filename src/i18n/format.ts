import { currencyDecimals, type CurrencyChoice } from './currencies';
import { fixedT, textIn } from './i18n';
import type { Language } from './languages';

/**
 * 按语言、币种写数字、金额、日期。纯函数（只读打包好的文案），有单测（tests/i18nFormat.test.ts）。
 * 单机版、联网版两个仓的这个文件一字不差；用法见 docs/i18n.md「格式化」。
 *
 * 不用 Intl.NumberFormat / DateTimeFormat：Hermes（安卓）上的结果跟系统版本走，和单测（Node）、浏览器不一定一样；
 * 这里的写法全在下面的表和 locales/<语言>/format.json、currency.json 里，三个平台写出来一字不差。
 *
 * - 数字：小数点、千位分隔符按语言（NUMBER_SYMBOLS）。简体中文照原来的写法不加千位分隔符（7648050.42）。
 * - 四舍五入一律「五入」（远离 0），按十进制算（1.005 → 1.01），不直接用 toFixed（它按二进制算）。
 * - 金额：数加币种的写法（currency.json 的 unit：中日韩写「元 / 円 / 원」这类字，别的语言写 $、€ 这类符号），
 *   数和币种怎么排在 format.json 的 money.full 里；不显示币种时只写数。
 * - 日期：格式在 format.json 的 date.*，月份、星期的名字也在那里。年份一律公历（泰语也不用佛历）；时间一律 24 小时制。
 */

export type FormatLocale = { lang: Language; currency: CurrencyChoice };

/** 原来的写法：简体中文、人民币。老的调用不传语言、币种时按它 */
export const SOURCE_FORMAT: FormatLocale = { lang: 'zh-Hans', currency: 'CNY' };

type NumberSymbols = { decimal: string; group: string };

const COMMA_DOT: NumberSymbols = { decimal: '.', group: ',' };
const DOT_COMMA: NumberSymbols = { decimal: ',', group: '.' };

/** 小数点、千位分隔符 */
const NUMBER_SYMBOLS: Record<Language, NumberSymbols> = {
  // 简体中文原来就不加千位分隔符，老用户看到的和原来一样
  'zh-Hans': { decimal: '.', group: '' },
  'zh-Hant': COMMA_DOT,
  en: COMMA_DOT,
  ja: COMMA_DOT,
  ko: COMMA_DOT,
  th: COMMA_DOT,
  vi: DOT_COMMA,
  id: DOT_COMMA,
  es: DOT_COMMA,
  'pt-BR': DOT_COMMA,
};

export function numberSymbols(lang: Language): NumberSymbols {
  return NUMBER_SYMBOLS[lang];
}

/**
 * abs ÷ factor 四舍五入到 decimals 位小数，写成「1234.50」这样（小数点是 .，不分组，不去掉末尾的 0）。abs 不是负数。
 * 先换成整数个最后一位再拼：toPrecision(15) 去掉乘除带进来的二进制误差（1.005 × 100 = 100.49999999999999 → 100.5）。
 */
export function roundedText(abs: number, factor: number, decimals: number): string {
  const step = 10 ** decimals;
  const scaled = Number(((abs * step) / factor).toPrecision(15));
  const units = Math.round(scaled);
  if (decimals === 0) return String(units);
  const whole = Math.floor(units / step);
  const fraction = String(units - whole * step).padStart(decimals, '0');
  return `${whole}.${fraction}`;
}

/** 去掉小数末尾的 0 和小数点：66.0 → 66，1.50 → 1.5 */
export function trimZeros(text: string): string {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

/** 负数前面加「-」；写出来是 0 的不加 */
export function withSign(value: number, text: string): string {
  return value < 0 && /[1-9]/.test(text) ? `-${text}` : text;
}

/**
 * 把「-1234567.5」这样的写法（小数点是 .，不分组）换成这种语言的写法：小数点换掉，整数部分按需要每三位加分隔符。
 * 前后别的字（「<0.01」的 <）原样留着。
 */
export function localizeDigits(text: string, lang: Language, group = true, symbols: NumberSymbols = NUMBER_SYMBOLS[lang]): string {
  return text.replace(/(\d+)(?:\.(\d+))?/, (_match, whole: string, fraction: string | undefined) => {
    const grouped = group && symbols.group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, symbols.group) : whole;
    return fraction === undefined ? grouped : `${grouped}${symbols.decimal}${fraction}`;
  });
}

export type NumberOptions = {
  /** 至少几位小数（不够补 0），默认 0 */
  minDecimals?: number;
  /** 最多几位小数（四舍五入），默认 2；多出 minDecimals 的末尾 0 去掉 */
  maxDecimals?: number;
  /** 加不加千位分隔符，默认加（简体中文本来就不加） */
  group?: boolean;
  /** 简体中文也加千位分隔符「,」：上限提示原来就写成「99,999」「1,000,000,000」 */
  groupInChinese?: boolean;
};

/** 数字：12345.678 → 12,345.68（英文）/ 12.345,68（西语）/ 12345.68（简体中文）；数量、件数用它 */
export function formatNumber(value: number, lang: Language, options: NumberOptions = {}): string {
  const safe = Number.isFinite(value) ? value : 0;
  const maxDecimals = options.maxDecimals ?? 2;
  const minDecimals = Math.min(options.minDecimals ?? 0, maxDecimals);
  let text = roundedText(Math.abs(safe), 1, maxDecimals);
  if (maxDecimals > minDecimals && text.includes('.')) {
    const [whole, fraction = ''] = text.split('.');
    const kept = fraction.replace(/0+$/, '').padEnd(minDecimals, '0');
    text = kept ? `${whole}.${kept}` : (whole ?? '0');
  }
  const symbols = options.groupInChinese && lang === 'zh-Hans' ? COMMA_DOT : NUMBER_SYMBOLS[lang];
  return localizeDigits(withSign(safe, text), lang, options.group ?? true, symbols);
}

/** 把「{{a}}」这类占位换掉以后，空的那部分留下的多余空格去掉（「 원」→「원」） */
function tidy(text: string): string {
  return text.replace(/\s{2,}/g, ' ').trim();
}

/** 币种在这种语言里跟着数写的字或符号：元、美元、円、ドル、원、$、€、R$……；不显示币种是空串 */
export function currencyUnit(fmt: FormatLocale): string {
  if (fmt.currency === 'none') return '';
  return textIn(fmt.lang, `currency.unit.${fmt.currency}`);
}

/** 币种的名字（设置里选币种时用）：人民币、US dollar…… */
export function currencyName(currency: CurrencyChoice, lang: Language): string {
  return currency === 'none' ? fixedT(lang)('currency.none') : textIn(lang, `currency.name.${currency}`);
}

/** 把写好的数（已经是这种语言的写法）和币种拼起来：7587.30 元、$7,587.30、7.587,30 €、R$ 7.587,30 */
export function attachCurrency(amountText: string, fmt: FormatLocale): string {
  if (fmt.currency === 'none') return amountText;
  const negative = amountText.startsWith('-');
  const amount = negative ? amountText.slice(1) : amountText;
  const text = tidy(fixedT(fmt.lang)('format.money.full', { amount, unit: currencyUnit(fmt) }));
  return negative ? `-${text}` : text;
}

export type MoneyOptions = {
  /** 至少、最多几位小数：默认都是这种币种的小数位（人民币 2 位、日元 0 位） */
  minDecimals?: number;
  maxDecimals?: number;
};

/**
 * 金额（带币种）：7587.3 → 7587.30 元（简体中文、人民币）/ $7,587.30 / 7.587,30 € / ¥7,587（日元不写小数）。
 * 单价这种要多写几位的：{ minDecimals: 2, maxDecimals: 4 }（0.0833 → $0.0833）；不写小数的币种 minDecimals 按 0。
 */
export function formatMoney(value: number, fmt: FormatLocale, options: MoneyOptions = {}): string {
  const currencyDigits = currencyDecimals(fmt.currency);
  const minDecimals = currencyDigits === 0 ? 0 : (options.minDecimals ?? currencyDigits);
  const maxDecimals = options.maxDecimals ?? Math.max(currencyDigits, minDecimals);
  return attachCurrency(formatNumber(value, fmt.lang, { minDecimals, maxDecimals }), fmt);
}

// ---------- 日期 ----------

export type DateParts = { year: number; month: number; day: number };

/**
 * 日期的几种写法（format.json 的 date.*）：
 * - full：2026年11月29日 / Nov 29, 2026
 * - fullWeekday：2026年11月29日 星期日 / Sunday, Nov 29, 2026
 * - monthDay：11月29日 / Nov 29
 * - monthDayWeekday：11月29日 星期日 / Sunday, Nov 29
 * - yearMonth：2026年11月 / November 2026
 * - month：11月 / Nov（柱状图按月的标签）
 * - day：29日 / 29
 * - compact：2026-11-29 / Nov 29, 2026（列表里的小字，比如「上次登录」）
 * - year：2026年 / 2026（只写年份：报表的「今年」、滚轮的年份列）
 * - calendarYear、calendarYearMonth、calendarMonth：网页版月历的标题和月份格子（2026 年 / 2026 年 11 月 / 11 月；别的语言同 year、yearMonth、month）
 */
export type DateStyle =
  | 'full'
  | 'compact'
  | 'fullWeekday'
  | 'monthDay'
  | 'monthDayWeekday'
  | 'yearMonth'
  | 'month'
  | 'day'
  | 'year'
  | 'calendarYear'
  | 'calendarYearMonth'
  | 'calendarMonth';

/** 「2026-11-29」读成年月日；不是这个样子的返回 null */
export function parseIsoDate(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** 星期几：0 是星期日 */
function weekdayIndex(parts: DateParts): number {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

/** 星期名字的长短：long 星期日 / Sunday，short 周日 / Sun，narrow 网页版月历表头那种（日 / Su） */
export type WeekdayWidth = 'long' | 'short' | 'narrow';

const WEEKDAY_TABLES: Record<WeekdayWidth, string> = { long: 'weekdays', short: 'weekdaysShort', narrow: 'weekdaysNarrow' };

/** 星期的名字：0 是星期日 */
export function weekdayName(index: number, lang: Language, width: WeekdayWidth = 'long'): string {
  const safe = ((index % 7) + 7) % 7;
  return textIn(lang, `format.date.${WEEKDAY_TABLES[width]}.${safe}`);
}

/** 月份的名字：1–12。short：柱状图标签那种短的（Nov） */
export function monthName(month: number, lang: Language, short = false): string {
  return textIn(lang, `format.date.${short ? 'monthsShort' : 'months'}.${month}`);
}

/** 写日期。value 可以是「2026-11-29」或者年月日；读不出来的字符串原样返回 */
export function formatDate(value: string | DateParts, style: DateStyle, lang: Language): string {
  const parts = typeof value === 'string' ? parseIsoDate(value) : value;
  if (!parts) return typeof value === 'string' ? value : '';
  const weekday = weekdayIndex(parts);
  return textIn(lang, `format.date.${style}`, {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    month2: pad2(parts.month),
    day2: pad2(parts.day),
    monthName: monthName(parts.month, lang),
    monthShort: monthName(parts.month, lang, true),
    weekday: weekdayName(weekday, lang),
    weekdayShort: weekdayName(weekday, lang, 'short'),
  });
}

/** 同一个月里的几天：9–15日 / 9–15；只有一天的写 day 那种（9日 / 9） */
export function formatDayRange(startDay: number, endDay: number, lang: Language): string {
  const t = fixedT(lang);
  if (startDay === endDay) return t('format.date.day', { day: startDay });
  return t('format.date.dayRange', { start: startDay, end: endDay });
}

/** 同一年里的几个月：2026年9月–11月 / Sep–Nov 2026 */
export function formatMonthRange(year: number, startMonth: number, endMonth: number, lang: Language): string {
  return fixedT(lang)('format.date.monthRange', { year, start: monthName(startMonth, lang), end: monthName(endMonth, lang) });
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** 时间：一律 24 小时制 09:30 */
export function formatTimeOfDay(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** 时间点写成「11月18日 09:30」，不是今年的带上年份（「2025年11月18日 09:30」）；按本机时区 */
export function formatDateTime(date: Date, lang: Language, now: Date = new Date()): string {
  const parts = { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
  const day = formatDate(parts, parts.year === now.getFullYear() ? 'monthDay' : 'full', lang);
  return fixedT(lang)('format.date.dateTime', { date: day, time: formatTimeOfDay(date.getHours(), date.getMinutes()) });
}
