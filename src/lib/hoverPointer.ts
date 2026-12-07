/** 这台设备是不是用鼠标（能悬停、指得准）：只有网页版在电脑上是 true（hoverPointer.web.ts），手机 App 一律 false */
export function hasHoverPointer(): boolean {
  return false;
}
