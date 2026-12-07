/** 现在是不是按着 Shift：只有网页版（shiftKey.web.ts）会是 true，手机上没有键盘修饰键 */
export function shiftHeld(): boolean {
  return false;
}

/** 按 Esc 时调 onEscape；返回取消订阅的函数。手机上没有这个键，什么都不做 */
export function subscribeEscape(_onEscape: () => void): () => void {
  return () => undefined;
}
