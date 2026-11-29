/**
 * 复数规则的兜底：安卓、iOS 上的 Hermes 没有 Intl.PluralRules（只有 Collator、DateTimeFormat、NumberFormat），
 * i18next 选 _one / _other 要用它。没有时装上这个小实现，只认本 App 的 10 种语言，整数和小数按 CLDR 的规则：
 * - 英语：1（不带小数）是 one，其余 other；
 * - 西班牙语：1 是 one；100 万的整倍数是 many；其余 other；
 * - 巴西葡语：整数部分是 0 或 1 的是 one（0、1、1.5）；100 万的整倍数是 many；其余 other；
 * - 中文、日语、韩语、越南语、泰语、印尼语：都是 other。
 * many 那一档文案里不用写：i18next 找不到 _many 会用 _other。
 * 浏览器、Node（单测）有自带的就用自带的，不装这个。
 */

type PluralCategory = 'one' | 'many' | 'other';

function baseLanguage(locale: string): string {
  return locale.toLowerCase().split(/[-_]/)[0] ?? '';
}

/** 数字写出来的小数位数（1.50 按 Number 读进来是 1.5，算 1 位） */
function fractionDigits(value: number): number {
  const text = String(value);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

export function selectPlural(locale: string, value: number): PluralCategory {
  const abs = Math.abs(value);
  if (!Number.isFinite(abs)) return 'other';
  const integer = Math.floor(abs);
  const hasFraction = fractionDigits(abs) > 0;
  const millionMultiple = !hasFraction && integer !== 0 && integer % 1000000 === 0;
  switch (baseLanguage(locale)) {
    case 'en':
      return abs === 1 && !hasFraction ? 'one' : 'other';
    case 'es':
      if (abs === 1) return 'one';
      return millionMultiple ? 'many' : 'other';
    case 'pt':
      if (integer === 0 || integer === 1) return 'one';
      return millionMultiple ? 'many' : 'other';
    default:
      return 'other';
  }
}

function categoriesOf(locale: string): PluralCategory[] {
  const base = baseLanguage(locale);
  if (base === 'en') return ['one', 'other'];
  if (base === 'es' || base === 'pt') return ['one', 'many', 'other'];
  return ['other'];
}

class FallbackPluralRules {
  private readonly locale: string;
  constructor(locales?: string | string[]) {
    const first = Array.isArray(locales) ? locales[0] : locales;
    this.locale = first ?? 'en';
  }
  select(value: number): PluralCategory {
    return selectPlural(this.locale, value);
  }
  resolvedOptions() {
    return { locale: this.locale, pluralCategories: categoriesOf(this.locale), type: 'cardinal' };
  }
}

/** 没有 Intl.PluralRules 时装上兜底；已经有的不动。返回装没装 */
export function installPluralRulesFallback(): boolean {
  if (typeof Intl === 'undefined') return false;
  const intl = Intl as unknown as { PluralRules?: unknown };
  if (typeof intl.PluralRules === 'function') return false;
  Object.defineProperty(Intl, 'PluralRules', { value: FallbackPluralRules, configurable: true, writable: true });
  return true;
}
