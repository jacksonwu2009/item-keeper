import { hasText, textIn } from './i18n';
import { SOURCE_LANGUAGE, type Language } from './languages';

/**
 * 服务端回的错误、提醒怎么写给用户看（docs/i18n.md「服务端的错误」）。纯函数，有单测。
 * 编号表在服务端仓 docs/error-codes.md（v19 起）。
 *
 * 服务端每条给用户看的错误都有：
 * - 编号 code：小写、点号分段，比如 company.currency_admin_only、common.line_rejected_named；
 * - 插值 params：比如 { line: 3, name: '牛奶' }（数量有时是字符串「2.5」，照原样写；日期是 yyyy-MM-dd）；
 * - 里面一层的原因 inner：「第 N 行（名称）：原因」这类，外层编号带 line、name，原因在 inner（{ code, params, inner? }，可以再套）；
 * - 中文原文：推送被拒在 reason，接口出错在 message。
 * 在哪：推送被拒的结果是 code / params / inner；接口出错的回复体里翻译用的编号在 messageCode（code 是 BAD_REQUEST 这类，给程序判断）；
 * 导入预览每一行的 messageCodes[j]（{ code, params }）和 messages[j] 一一对应。
 *
 * 翻译：locales/<语言>/errors.json 里按编号放（common.line_rejected → errors.common.line_rejected，JSON 里套两层），
 * 插值写成 {{line}}、{{inner}}。先翻 inner，再填进外层的 {{inner}}。
 * 任何一层没有编号、或者编号在文案里找不到（服务端新加的、App 还没翻），整句用中文原文；原文也没有写 errors.unknown。
 * 插值里有 field（字段的英文名）、errors.json 的 fields 下有这个字段的译名时，用译名替换服务端给的中文 label；
 * 简体中文不换，照用服务端的 label（比译名具体）。
 */

/** 编号、插值、里面一层：推送被拒的结果、接口错误（messageCode 换成 code 以后）、导入预览的 messageCodes[j] 都是这个样子 */
export type ErrorDetail = {
  code?: string | null;
  params?: Record<string, unknown> | null;
  inner?: ErrorDetail | null;
};

/** 编号只认小写字母、数字、下划线，点号分段（BAD_REQUEST 这种给程序判断的不算），免得拼出别的键 */
const CODE_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

const MAX_DEPTH = 8;

export function errorKey(code: string): string {
  return `errors.${code}`;
}

/** 认不认得这个编号（这种语言里或者缺键时往下找的语言里有文案） */
export function isKnownErrorCode(code: string | null | undefined, language: Language): code is string {
  return !!code && CODE_PATTERN.test(code) && hasText(errorKey(code), language);
}

/** 服务端回的随便什么东西读成 ErrorDetail（字段不对的扔掉）；什么都没有返回 null */
export function readErrorDetail(value: unknown, depth = 0): ErrorDetail | null {
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return null;
  const raw = value as { code?: unknown; params?: unknown; inner?: unknown };
  const code = typeof raw.code === 'string' ? raw.code : null;
  const params = raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? (raw.params as Record<string, unknown>) : null;
  const inner = readErrorDetail(raw.inner, depth + 1);
  if (!code && !params && !inner) return null;
  return { code, params, inner };
}

/** 插值写成字：数字、字符串原样，别的（对象、数组）不要 */
function plainParams(params: Record<string, unknown> | null | undefined, language: Language): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number') out[key] = value;
    else if (typeof value === 'boolean') out[key] = String(value);
  }
  // 字段名：服务端的 label 是中文，有译名就换成译名。简体中文照用 label：一个 field 可能对应好几个 label
  // （id 有部门编号、设备编号……），译名只能写通用的说法，服务端的更具体
  if (language !== SOURCE_LANGUAGE && typeof out.field === 'string' && hasText(`errors.fields.${out.field}`, language)) {
    out.label = textIn(language, `errors.fields.${out.field}`);
  }
  return out;
}

/** 按编号翻译（里面一层先翻）；任何一层没有编号或不认得返回 null（调用方用中文原文） */
export function translateErrorDetail(detail: ErrorDetail | null | undefined, language: Language, depth = 0): string | null {
  if (!detail || depth > MAX_DEPTH || !isKnownErrorCode(detail.code, language)) return null;
  const params: Record<string, string | number> = plainParams(detail.params, language);
  if (detail.inner) {
    const inner = translateErrorDetail(detail.inner, language, depth + 1);
    if (inner === null) return null;
    params.inner = inner;
  }
  return textIn(language, errorKey(detail.code), params);
}

/**
 * 一条错误写成给用户看的一句：按编号翻得出来用译文，否则用中文原文（reason / message），都没有写 errors.unknown。
 * detail 可以直接是推送被拒的那条结果（它本身就有 code、params、inner）
 */
export function serverErrorText(detail: ErrorDetail | null | undefined, original: string | null | undefined, language: Language): string {
  return translateErrorDetail(detail, language) ?? (original || textIn(language, 'errors.unknown'));
}

/** 推送被拒的一条结果（{ reason, code, params, inner }）；v19 之前存下的没有 code，显示 reason */
export function rejectionText(result: { reason?: string | null } & ErrorDetail, language: Language): string {
  return serverErrorText(result, result.reason, language);
}

/** 导入预览一行的问题、提醒：messageCodes[j] 和 messages[j] 一一对应；老服务端没有 messageCodes，照旧用 messages */
export function previewMessageTexts(
  row: { messages?: readonly string[]; messageCodes?: readonly (ErrorDetail | null)[] },
  language: Language,
): string[] {
  const messages = row.messages ?? [];
  return messages.map((message, index) => serverErrorText(row.messageCodes?.[index], message, language));
}

/**
 * 抛出来的东西写成给用户看的一句：SyncError 这类带 detail（编号、插值、里面一层）和 message（中文原文）的，
 * 按编号翻；普通 Error 用 message；什么都没有写 errors.unknown
 */
export function errorText(error: unknown, language: Language): string {
  if (error && typeof error === 'object') {
    const value = error as { detail?: unknown; message?: unknown; reason?: unknown };
    const original = typeof value.message === 'string' ? value.message : typeof value.reason === 'string' ? value.reason : null;
    return serverErrorText(readErrorDetail(value.detail), original, language);
  }
  return serverErrorText(null, typeof error === 'string' ? error : null, language);
}
