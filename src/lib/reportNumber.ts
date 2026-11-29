/**
 * 报表首页上的数怎么写：柱状图柱子上的数、图标题右边的单位、点柱子弹出的小框、顶部大数字、「按分类」的金额。
 * 纯函数，有单测（tests/reportNumber.test.ts）。
 *
 * 单机版、联网版两个仓的这个文件一字不差，改了要两边一起改；鸿蒙版照这里的规则写。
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

/** 单位：不缩写、万、亿 */
export type NumberScale = { factor: 1 | 10000 | 100000000; name: '' | '万' | '亿' };

/** 一张图上的数是什么：金额（元），或者次数、件数这类（unit 写「次」「件」） */
export type ChartMeasure = { kind: 'money' } | { kind: 'count'; unit: string };

export const MONEY_UNIT = '元';

const PLAIN: NumberScale = { factor: 1, name: '' };
const WAN: NumberScale = { factor: 10000, name: '万' };
const YI: NumberScale = { factor: 100000000, name: '亿' };

function scaleOf(abs: number): NumberScale {
  if (abs >= YI.factor) return YI;
  if (abs >= WAN.factor) return WAN;
  return PLAIN;
}

/**
 * 按四舍五入以后写出来的数选单位：先按原来的数选，用这个单位、保留 decimals 位写出来如果到了 10000，换大一级
 * （元 → 万，万 → 亿）。柱状图看最大的那个数、按整数写（到 10000 的时候一定在「100 以上写整数」那一档），
 * 大数字按 2 位小数写
 */
function scaleAfterRounding(abs: number, decimals: number): NumberScale {
  const scale = scaleOf(abs);
  if (scale === YI || Number(roundedText(abs, scale.factor, decimals)) < 10000) return scale;
  return scale === PLAIN ? WAN : YI;
}

/** 按一张图里绝对值最大的数选单位 */
export function pickChartScale(values: readonly number[]): NumberScale {
  let maxAbs = 0;
  for (const value of values) {
    if (Number.isFinite(value)) maxAbs = Math.max(maxAbs, Math.abs(value));
  }
  return scaleAfterRounding(maxAbs, 0);
}

/**
 * abs ÷ factor 四舍五入到 decimals 位小数，写成字（不去掉末尾的 0）。abs 不是负数。
 * 先换成整数个最后一位再拼：toPrecision(15) 去掉乘除带进来的二进制误差（1.005 × 100 = 100.49999999999999 → 100.5）。
 */
function roundedText(abs: number, factor: number, decimals: number): string {
  const step = 10 ** decimals;
  const scaled = Number(((abs * step) / factor).toPrecision(15));
  const units = Math.round(scaled);
  if (decimals === 0) return String(units);
  const whole = Math.floor(units / step);
  const fraction = String(units - whole * step).padStart(decimals, '0');
  return `${whole}.${fraction}`;
}

/** 去掉小数末尾的 0 和小数点：66.0 → 66，1.50 → 1.5 */
function trimZeros(text: string): string {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

/** 负数前面加「-」；写出来是 0 的不加 */
function withSign(value: number, text: string): string {
  return value < 0 && /[1-9]/.test(text) ? `-${text}` : text;
}

/** 柱子上写的数（规则见文件开头「一、2」）；scale 是这张图用 pickChartScale 选的单位 */
export function formatColumnValue(value: number, scale: NumberScale): string {
  if (!Number.isFinite(value) || value === 0) return '';
  const abs = Math.abs(value);
  if (scale.factor === 1) return withSign(value, roundedText(abs, 1, 0));
  const { factor } = scale;
  let text: string;
  if (abs >= factor * 100) text = roundedText(abs, factor, 0);
  else if (abs >= factor * 10) text = trimZeros(roundedText(abs, factor, 1));
  else if (abs >= factor / 100) text = trimZeros(roundedText(abs, factor, 2));
  else text = '<0.01';
  return withSign(value, text);
}

/** 图标题右边的单位：「单位：万元」「单位：元」「单位：次」「单位：万次」 */
export function chartUnitText(scale: NumberScale, measure: ChartMeasure): string {
  return `单位：${scale.name}${measure.kind === 'money' ? MONEY_UNIT : measure.unit}`;
}

/** 完整的金额：保留 2 位小数（7648050.42、-12.30），不带「元」 */
export function formatMoneyFull(value: number): string {
  if (!Number.isFinite(value)) return '0.00';
  return withSign(value, roundedText(Math.abs(value), 1, 2));
}

/** 点柱子弹出的小框里的数：金额 2 位小数 + 「元」，次数、件数整数 + 单位；数和单位分开给（数要加粗） */
export function formatFullValue(value: number, measure: ChartMeasure): { number: string; unit: string } {
  if (measure.kind === 'money') return { number: formatMoneyFull(value), unit: MONEY_UNIT };
  const number = Number.isFinite(value) ? withSign(value, roundedText(Math.abs(value), 1, 0)) : '0';
  return { number, unit: measure.unit };
}

/**
 * 顶部大数字、「按分类」的金额（规则见文件开头「二」）：
 * text 是要显示的（「764.81 万」「7587.30 元」）；缩写了的 full 是完整的数（「7648050.42 元」），没缩写的是 null
 */
export function formatMoneyShort(value: number): { text: string; full: string | null } {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const scale = scaleAfterRounding(abs, 2);
  const full = `${formatMoneyFull(safe)} ${MONEY_UNIT}`;
  if (scale.factor === 1) return { text: full, full: null };
  return { text: `${withSign(safe, roundedText(abs, scale.factor, 2))} ${scale.name}`, full };
}
