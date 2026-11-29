import { hasText, textIn } from './i18n';
import type { Language } from './languages';

/**
 * 服务端回的错误怎么写给用户看（docs/i18n.md「服务端的错误」）。纯函数，有单测。
 *
 * 服务端的错误（接口出错时的回复体、推送操作被拒的结果）带：
 * - code：稳定的英文代码，比如 OFFICE_NOT_FOUND；
 * - params：拼进句子的值，比如 { name: '上海办公室' }；
 * - message / reason：原来的中文说明，照留。
 * App 按 code 找 locales/<语言>/errors.json 里 codes 下的同名键，找到就按当前语言写（params 拼进去）；
 * 没有 code、或者 code 不认得（服务端新加的、App 还没翻），就显示服务端给的原文；原文也没有，写一句通用的。
 * 新加错误码：在 10 种语言的 errors.json 的 codes 里加同名键（只加简体中文时别的语言先显示简体）。
 */

export type ServerErrorLike = {
  code?: string | null;
  params?: Record<string, unknown> | null;
  /** 服务端给的原文（接口错误的 message，推送被拒的 reason） */
  message?: string | null;
};

/** 错误码只认大写字母、数字、下划线，免得拼出别的键 */
const CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;

export function errorCodeKey(code: string): string {
  return `errors.codes.${code}`;
}

/** 认不认得这个错误码（这种语言里或者缺键时往下找的语言里有文案） */
export function isKnownErrorCode(code: string | null | undefined, language: Language): code is string {
  return !!code && CODE_PATTERN.test(code) && hasText(errorCodeKey(code), language);
}

export function serverErrorText(error: ServerErrorLike, language: Language): string {
  if (isKnownErrorCode(error.code, language)) return textIn(language, errorCodeKey(error.code), error.params ?? undefined);
  if (error.message) return error.message;
  return textIn(language, 'errors.unknown');
}

/** 抛出来的东西（SyncError 这类带 code、params、message 的对象，或者普通 Error）写成给用户看的一句 */
export function errorText(error: unknown, language: Language): string {
  if (error && typeof error === 'object') {
    const value = error as { code?: unknown; params?: unknown; message?: unknown; reason?: unknown };
    return serverErrorText(
      {
        code: typeof value.code === 'string' ? value.code : null,
        params: value.params && typeof value.params === 'object' ? (value.params as Record<string, unknown>) : null,
        message: typeof value.message === 'string' ? value.message : typeof value.reason === 'string' ? value.reason : null,
      },
      language,
    );
  }
  return serverErrorText({ message: typeof error === 'string' ? error : null }, language);
}
