/**
 * 网页版：记下 Shift 现在是不是按着（列表多选时按住 Shift 连选），以及按 Esc 的订阅（取消多选）。
 * 行上的点按事件来自手势库，带不出键盘修饰键，所以在 window 上听。
 */
let held = false;
let listening = false;

function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const update = (event: KeyboardEvent) => {
    held = event.shiftKey;
  };
  window.addEventListener('keydown', update, true);
  window.addEventListener('keyup', update, true);
  // 切到别的窗口再回来，松开 Shift 的那一下收不到：回来时当成没按
  window.addEventListener('blur', () => {
    held = false;
  });
}

export function shiftHeld(): boolean {
  listen();
  return held;
}

export function subscribeEscape(onEscape: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  listen();
  const handler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onEscape();
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}
