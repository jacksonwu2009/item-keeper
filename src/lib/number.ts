/**
 * 数字输入框的纯函数：只留数字（和小数点），加减按钮按步长改值。有单测。
 */

/** 全角数字、全角句点、中文逗号先转成半角，免得中文输入法下输不进去。 */
function normalizeChars(text: string): string {
  return text
    .replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[．。，,]/g, '.');
}

/**
 * 只保留数字；decimals > 0 时再保留一个小数点和最多 decimals 位小数。
 * 去掉多余的前导 0（「007」→「7」，「0.5」保留）。
 */
export function sanitizeNumberText(text: string, decimals: number): string {
  const normalized = normalizeChars(text);
  if (decimals <= 0) {
    const digits = normalized.replace(/\D/g, '');
    return digits.replace(/^0+(?=\d)/, '');
  }
  let result = '';
  let seenDot = false;
  let fraction = 0;
  for (const char of normalized) {
    if (char >= '0' && char <= '9') {
      if (seenDot) {
        if (fraction >= decimals) continue;
        fraction++;
      }
      result += char;
    } else if (char === '.' && !seenDot) {
      seenDot = true;
      result += result === '' ? '0.' : '.';
    }
  }
  return result.replace(/^0+(?=\d)/, '');
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** Math.max(0, decimals);
  return Math.round(value * factor) / factor;
}

/** 文字转数字；空串或只有「.」返回 null。 */
export function parseNumberText(text: string): number | null {
  if (!text || text === '.') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** 加减按钮：在当前值上加 delta，夹在 [min, max] 之间。当前为空时，加得到 max(min, delta)，减停在 min。 */
export function stepNumberText(
  text: string,
  delta: number,
  options: { min: number; max: number; decimals: number },
): string {
  const current = parseNumberText(text);
  const base = current === null ? (delta > 0 ? Math.max(options.min, delta) - delta : options.min) : current;
  const next = roundTo(Math.min(options.max, Math.max(options.min, base + delta)), options.decimals);
  return String(next);
}

/** 盘点面板的 − / +：按住多久开始连续加减（毫秒）。没按到这么久松手，就是点了一下，只加减 1。 */
export const HOLD_START_MS = 400;
/** 连续加减时第一次的间隔（毫秒）；之后每次缩短到上一次的 HOLD_SPEEDUP 倍，最快 HOLD_FASTEST_MS 一次。 */
export const HOLD_FIRST_INTERVAL_MS = 250;
export const HOLD_SPEEDUP = 0.85;
export const HOLD_FASTEST_MS = 50;

/**
 * 按住 − / + 不放：已经连续加减了 repeats 次，隔多久再加减下一次。越按越快：
 * 250、213、181、154……毫秒，大约按住 2.5 秒后到最快的 50 毫秒一次（一秒 20 下）。
 */
export function holdRepeatInterval(repeats: number): number {
  const interval = HOLD_FIRST_INTERVAL_MS * HOLD_SPEEDUP ** Math.max(0, repeats);
  return Math.max(HOLD_FASTEST_MS, Math.round(interval));
}

/**
 * − / + 加减一下：在 text 上加 delta，夹在 [min, max] 之间。返回新的文字；
 * 加减不动（已经是 0 或上限、还没填时按 −）返回 null，连续加减时据此停下。
 * 带小数的照样加减 1（2.5 → 3.5），减到 0 就停在 0；还没填时按 + 从 delta（1）开始。
 */
export function stepNumberTextOrNull(
  text: string,
  delta: number,
  options: { min: number; max: number; decimals: number },
): string | null {
  const current = parseNumberText(text);
  if (current === null && delta < 0) return null;
  const next = stepNumberText(text, delta, options);
  return parseNumberText(next) === current ? null : next;
}
