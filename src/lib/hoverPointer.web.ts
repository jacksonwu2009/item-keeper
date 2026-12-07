/**
 * 网页版：这台设备是不是用鼠标（能悬停、指得准）。电脑上是，手机、平板的浏览器不是。
 * 列表多选用：有鼠标时鼠标移到一行上左边出现圆圈、点圆圈选中；没有鼠标时和手机 App 一样长按进多选。
 */
let cached: boolean | null = null;

export function hasHoverPointer(): boolean {
  if (cached !== null) return cached;
  cached = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  return cached;
}
