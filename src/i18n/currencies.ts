/**
 * 金额用哪种币种：ISO 4217 代码，另加「不显示币种」（none）。纯函数，有单测。
 * 单机版、联网版两个仓的这个文件一字不差；鸿蒙版照这里的规则写（docs/i18n.md）。
 *
 * - 单机版（以及联网版没开同步时）：币种存在本机设置里，默认人民币，老用户看到的和原来一样（「元」）。
 * - 联网版开了同步：币种是公司的设置（/api/me 的 company.currency），管理员在 App 里改，其他人跟着公司走。
 *   服务端还没有这个字段（老服务端）时按人民币；字段是 null 表示公司选了不显示币种。
 * - 币种只管怎么显示，库里存的金额就是一个数，换币种不换算。
 */

export const CURRENCIES = ['CNY', 'HKD', 'TWD', 'USD', 'EUR', 'JPY', 'KRW', 'VND', 'THB', 'IDR', 'BRL'] as const;

export type CurrencyCode = (typeof CURRENCIES)[number];

/** 设置里选的：某种币种，或者不显示币种 */
export type CurrencyChoice = CurrencyCode | 'none';

/** 设置页从上到下的顺序：不显示币种放最后 */
export const CURRENCY_CHOICES: readonly CurrencyChoice[] = [...CURRENCIES, 'none'];

export const DEFAULT_CURRENCY: CurrencyChoice = 'CNY';

/**
 * 完整金额写几位小数：日元、韩元、越南盾、印尼盾平时不写小数，其余 2 位。
 * 只管显示（四舍五入），库里存的金额不变。
 */
const ZERO_DECIMAL: ReadonlySet<CurrencyChoice> = new Set<CurrencyChoice>(['JPY', 'KRW', 'VND', 'IDR']);

export function currencyDecimals(currency: CurrencyChoice): number {
  return ZERO_DECIMAL.has(currency) ? 0 : 2;
}

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value);
}

export function isCurrencyChoice(value: unknown): value is CurrencyChoice {
  return value === 'none' || isCurrencyCode(value);
}

/** 本机存着的值读成币种：没存过、存坏了都按人民币 */
export function parseCurrencyChoice(raw: string | null | undefined): CurrencyChoice {
  return isCurrencyChoice(raw) ? raw : DEFAULT_CURRENCY;
}

/**
 * 服务端给的公司币种读成币种：
 * - 没有这个字段（undefined，老服务端）：人民币；
 * - null：公司选了不显示币种；
 * - 认得的 ISO 代码（大小写都认）：用它；不认得的代码按人民币（App 只会显示这 11 种）。
 */
export function parseCompanyCurrency(value: unknown): CurrencyChoice {
  if (value === undefined) return DEFAULT_CURRENCY;
  if (value === null) return 'none';
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return isCurrencyCode(code) ? code : DEFAULT_CURRENCY;
}

/** 存回服务端的值：none 存 null */
export function companyCurrencyValue(choice: CurrencyChoice): CurrencyCode | null {
  return choice === 'none' ? null : choice;
}
