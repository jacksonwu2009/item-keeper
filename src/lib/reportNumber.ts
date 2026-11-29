/**
 * 报表首页上的数怎么写：柱状图柱子上的数、图标题右边的单位、点柱子弹出的小框、顶部大数字、「按分类」的金额。
 * 纯函数，有单测（tests/reportNumber.test.ts）。
 *
 * 单机版、联网版两个仓的这个文件一字不差，改了要两边一起改；鸿蒙版照这里的规则写。
 *
 * 多语言（docs/i18n.md「报表的数」）：下面写的是简体中文、人民币（不传 fmt 时就按它，结果和原来一字不差）。
 * 别的语言、币种只换这几处，规则不变：
 * - 进位的档：中日韩每档 1 万倍（万 / 亿，繁体萬 / 億，日语万 / 億，韩语만 / 억）；别的语言每档 1000 倍（K / M / B）。
 *   「写出来到了 10000 就换大一级」相应地变成「到了 1000 就换大一级」；
 * - 小数点、千位分隔符按语言（i18n/format.ts）：柱子上的数不加分隔符，完整的数加（简体中文都不加）；
 * - 「单位：」「元」、数和币种怎么排，按语言和币种（locales/<语言>/format.json、currency.json）；
 *   选了「不显示币种」时金额只写数，图的单位只写「万」「K」这种，什么都不缩写时不写单位。
 *
 * 一、柱状图
 * 1. 选单位（pickChartScale）：每张图按自己绝对值最大的那个数选一个单位，这张图里所有柱子都用这个单位。
 *    - 最大值不到 1 万：不缩写；
 *    - 1 万起（含 1 万）用「万」，1 亿起（含 1 亿）用「亿」；
 *    - 看的是四舍五入以后写出来的数：按上面选的单位，最大的那个数写出来到了 10000，就换大一级的单位。
 *      不缩写时柱子上写整数，9999.5 写出来是 10000，改用「万」，写「1」；
 *      用「万」时 100 以上写整数，99995000 写出来是 10000 万，改用「亿」，写「1」；99994999 还是「9999」万。
 * 2. 柱子上的数（formatColumnValue）：
 *    - 0 不写数（空串）；
 *    - 不缩写时写四舍五入的整数（7587.3 → 7587，2.5 → 3）；
 *    - 缩写时先除以单位，按得到的数分档：100 以上写整数，10 到 100 保留 1 位小数，10 以下保留 2 位小数；
 *      四舍五入以后去掉末尾的 0 和小数点（66.0 → 66，1.50 → 1.5，5.10 → 5.1）；
 *      分档看的是四舍五入以前的数：99.95 万在 10–100 这一档，保留 1 位是 100.0，写「100」；9.999 万写「10」；
 *    - 缩写以后不为 0、但不到 0.01 的写「<0.01」（比如图里最大的是几十万、这一根只有 60）；
 *    - 负数（损耗、冲正）照绝对值选单位、写数，前面加「-」（-3200 → -0.32），「<0.01」也一样（-<0.01）；
 *      四舍五入以后是 0 的不加「-」。
 * 3. 图标题右边的单位（chartUnitText）：「单位：」+ 单位名 + 计量单位。
 *    - 金额：不到 1 万「单位：元」，万「单位：万元」，亿「单位：亿元」；
 *    - 次数、件数：「单位：次」「单位：万次」「单位：件」……
 * 4. 点柱子弹出的小框写完整的数（formatFullValue）：金额保留 2 位小数，后面「元」（753412.80 元）；
 *    次数、件数写整数，后面单位（8236 次）。
 *
 * 二、顶部大数字、「按分类」的金额（formatMoneyShort）
 *    - 不到 1 万：完整的数，保留 2 位小数，后面「元」：「7587.30 元」；
 *    - 1 万起：除以 1 万，保留 2 位小数，后面「万」：「764.81 万」；1 亿起除以 1 亿：「17.45 亿」；
 *    - 分档看的是四舍五入以后写出来的数：写出来到了 10000 就换大一级的单位，
 *      9999.995 元写出来是 10000.00 元，改写「1.00 万」；99999999 写出来是 10000.00 万，改写「1.00 亿」；
 *    - 缩写了的，大数字下面另起一行小字写完整的数（full）：「7648050.42 元」；
 *    - 负数照绝对值分档，前面加「-」；
 *    - 次数、件数照写完整的整数（90841），不缩写，不用这个函数。
 *
 * 四舍五入一律是「五入」（远离 0 的方向），按十进制算：先把数换成整数个「最后一位」（分、0.1 万、0.01 亿……）
 * 再拼成字，不直接用 toFixed（它按二进制算，1.005 会写成 1.00）。
 */

import { currencyDecimals } from '../i18n/currencies';
import {
  attachCurrency,
  currencyUnit,
  localizeDigits,
  roundedText,
  SOURCE_FORMAT,
  trimZeros,
  withSign,
  type FormatLocale,
} from '../i18n/format';
import { fixedT } from '../i18n/i18n';
import type { Language } from '../i18n/languages';

/** 单位：不缩写（factor 1，name 空串），或者万、亿 / K、M、B 这样的一档 */
export type NumberScale = { factor: number; name: string };

/** 一张图上的数是什么：金额，或者次数、件数这类（unit 写「次」「件」，调用方按语言给） */
export type ChartMeasure = { kind: 'money' } | { kind: 'count'; unit: string };

const PLAIN: NumberScale = { factor: 1, name: '' };

/** 每种语言的进位：每档多少倍、各档叫什么（从小到大） */
type ScaleSet = { step: number; levels: readonly NumberScale[] };

function eastAsian(first: string, second: string): ScaleSet {
  return { step: 10000, levels: [PLAIN, { factor: 10000, name: first }, { factor: 100000000, name: second }] };
}

const THOUSANDS: ScaleSet = {
  step: 1000,
  levels: [PLAIN, { factor: 1000, name: 'K' }, { factor: 1000000, name: 'M' }, { factor: 1000000000, name: 'B' }],
};

/** 中日韩的进位单位（万、亿这类）是数字的写法，不是界面文案，留在代码里 */
const SCALE_SETS: Record<Language, ScaleSet> = {
  'zh-Hans': eastAsian('万', '亿'), // i18n-allow: 进位单位
  'zh-Hant': eastAsian('萬', '億'), // i18n-allow: 进位单位
  ja: eastAsian('万', '億'), // i18n-allow: 进位单位
  ko: eastAsian('만', '억'),
  en: THOUSANDS,
  vi: THOUSANDS,
  th: THOUSANDS,
  id: THOUSANDS,
  es: THOUSANDS,
  'pt-BR': THOUSANDS,
};

/** 这种语言的进位档（报表以外要缩写大数的地方也照这个） */
export function scaleSet(lang: Language): ScaleSet {
  return SCALE_SETS[lang];
}

function scaleOf(abs: number, set: ScaleSet): NumberScale {
  for (let index = set.levels.length - 1; index > 0; index -= 1) {
    const level = set.levels[index]!;
    if (abs >= level.factor) return level;
  }
  return PLAIN;
}

/**
 * 按四舍五入以后写出来的数选单位：先按原来的数选，用这个单位、保留 decimals 位写出来如果到了一档（1 万 / 1000），换大一级
 * （元 → 万，万 → 亿）。柱状图看最大的那个数、按整数写（到一档的时候一定在「100 以上写整数」那一档），
 * 大数字按 2 位小数写
 */
function scaleAfterRounding(abs: number, decimals: number, lang: Language): NumberScale {
  const set = SCALE_SETS[lang];
  const scale = scaleOf(abs, set);
  const index = set.levels.indexOf(scale);
  if (index === set.levels.length - 1 || Number(roundedText(abs, scale.factor, decimals)) < set.step) return scale;
  return set.levels[index + 1]!;
}

/** 按一张图里绝对值最大的数选单位 */
export function pickChartScale(values: readonly number[], lang: Language = SOURCE_FORMAT.lang): NumberScale {
  let maxAbs = 0;
  for (const value of values) {
    if (Number.isFinite(value)) maxAbs = Math.max(maxAbs, Math.abs(value));
  }
  return scaleAfterRounding(maxAbs, 0, lang);
}

/** 柱子上写的数（规则见文件开头「一、2」）；scale 是这张图用 pickChartScale 选的单位。不加千位分隔符 */
export function formatColumnValue(value: number, scale: NumberScale, lang: Language = SOURCE_FORMAT.lang): string {
  if (!Number.isFinite(value) || value === 0) return '';
  const abs = Math.abs(value);
  if (scale.factor === 1) return withSign(value, roundedText(abs, 1, 0));
  const { factor } = scale;
  let text: string;
  if (abs >= factor * 100) text = roundedText(abs, factor, 0);
  else if (abs >= factor * 10) text = trimZeros(roundedText(abs, factor, 1));
  else if (abs >= factor / 100) text = trimZeros(roundedText(abs, factor, 2));
  else text = '<0.01';
  return localizeDigits(withSign(value, text), lang, false);
}

/** 占位换掉以后空的那部分留下的多余空格去掉 */
function tidy(text: string): string {
  return text.replace(/\s{2,}/g, ' ').trim();
}

/**
 * 图标题右边的单位：「单位：万元」「单位：元」「单位：次」「单位：万次」/「Unit: $K」「Unit: K times」。
 * 不显示币种、又没缩写时没有单位可写，返回空串（调用方不写这一段）
 */
export function chartUnitText(scale: NumberScale, measure: ChartMeasure, fmt: FormatLocale = SOURCE_FORMAT): string {
  const t = fixedT(fmt.lang);
  const unit =
    measure.kind === 'money'
      ? tidy(t('format.money.chartUnit', { scale: scale.name, unit: currencyUnit(fmt) }))
      : tidy(t('format.count.chartUnit', { scale: scale.name, unit: measure.unit }));
  return unit ? t('format.chartUnitLabel', { unit }) : '';
}

/** 完整的金额，不带币种：按币种的小数位（人民币 2 位：7648050.42、-12.30；日元 0 位），千位分隔符按语言 */
export function formatMoneyFull(value: number, fmt: FormatLocale = SOURCE_FORMAT): string {
  const decimals = currencyDecimals(fmt.currency);
  if (!Number.isFinite(value)) return localizeDigits(roundedText(0, 1, decimals), fmt.lang);
  return localizeDigits(withSign(value, roundedText(Math.abs(value), 1, decimals)), fmt.lang);
}

/** 点柱子弹出的小框里的数：金额 2 位小数 + 币种，次数、件数整数 + 单位；数和单位分开给（数要加粗） */
export function formatFullValue(
  value: number,
  measure: ChartMeasure,
  fmt: FormatLocale = SOURCE_FORMAT,
): { number: string; unit: string } {
  if (measure.kind === 'money') return { number: formatMoneyFull(value, fmt), unit: currencyUnit(fmt) };
  const number = Number.isFinite(value) ? withSign(value, roundedText(Math.abs(value), 1, 0)) : '0';
  return { number: localizeDigits(number, fmt.lang), unit: measure.unit };
}

/**
 * 小框里那一段怎么排：数前面的字（$、R$ ）、数（加粗）、数后面的字（ 元、 €、 次）。
 * 金额按 format.json 的 money.full，次数、件数按 count.full；前后的空格已经带在 before / after 里
 */
export function fullValueParts(
  value: number,
  measure: ChartMeasure,
  fmt: FormatLocale = SOURCE_FORMAT,
): { before: string; number: string; after: string } {
  const { number, unit } = formatFullValue(value, measure, fmt);
  if (!unit) return { before: '', number, after: '' };
  const marker = '\u0000';
  const t = fixedT(fmt.lang);
  const pattern =
    measure.kind === 'money'
      ? t('format.money.full', { amount: marker, unit })
      : t('format.count.full', { amount: marker, unit });
  const [before = '', after = ''] = pattern.split(marker);
  return { before, number, after };
}

/**
 * 顶部大数字、「按分类」的金额（规则见文件开头「二」）：
 * text 是要显示的（「764.81 万」「7587.30 元」/「$764.81K」）；缩写了的 full 是完整的数（「7648050.42 元」），没缩写的是 null
 */
export function formatMoneyShort(value: number, fmt: FormatLocale = SOURCE_FORMAT): { text: string; full: string | null } {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const scale = scaleAfterRounding(abs, 2, fmt.lang);
  const full = attachCurrency(formatMoneyFull(safe, fmt), fmt);
  if (scale.factor === 1) return { text: full, full: null };
  const amount = localizeDigits(roundedText(abs, scale.factor, 2), fmt.lang);
  const unit = currencyUnit(fmt);
  const text = tidy(fixedT(fmt.lang)('format.money.short', { amount, scale: scale.name, unit }));
  return { text: safe < 0 && /[1-9]/.test(amount) ? `-${text}` : text, full };
}
