/**
 * 长列表右下角「回到顶部」按钮的两条规则（按钮在 components/ScrollTopButton.tsx）：
 * - 什么时候显示：往下滑过两屏（按列表可视高度算）后出现；已经出现的，滑回到一屏半以内才消失。
 *   消失的位置比出现的低一点，在两屏附近来回滑时按钮不会一会儿出现一会儿消失。
 * - 点了怎么滚：离顶部不远就直接平滑滚上去；超过 20 屏的，先不带动画跳到离顶部一屏的位置，再平滑滚完，
 *   不然滚动动画要走很长一段（网页上能滑好几秒，手机上中间一大段列表来不及画、一片空白）。
 * 鸿蒙版同样的规则在 common/src/main/ets/lib/ScrollTop.ets。
 */

/** 往下滑过几屏后显示按钮 */
export const SCROLL_TOP_SHOW_SCREENS = 2;
/** 按钮已经显示时，滑回到几屏以内才消失 */
export const SCROLL_TOP_HIDE_SCREENS = 1.5;
/** 离顶部超过几屏算很远：先跳到离顶部一屏的位置再平滑滚 */
export const SCROLL_TOP_JUMP_SCREENS = 20;

/**
 * 按钮该不该显示。
 * @param shownNow 现在是不是显示着
 * @param distance 离顶部滑下去多远（滚动位置减去顶部的位置）
 * @param viewport 列表可视高度；还不知道（0）时不显示
 */
export function scrollTopShown(shownNow: boolean, distance: number, viewport: number): boolean {
  if (!(viewport > 0)) return false;
  const screens = shownNow ? SCROLL_TOP_HIDE_SCREENS : SCROLL_TOP_SHOW_SCREENS;
  return distance > screens * viewport;
}

/** 点了按钮怎么滚：jumpTo 不是 null 时先不带动画跳到这个位置，再平滑滚到 target */
export type ScrollTopPlan = { jumpTo: number | null; target: number };

/**
 * 点了按钮怎么滚。
 * @param distance 离顶部滑下去多远
 * @param viewport 列表可视高度
 * @param top 顶部的滚动位置：一般是 0；iOS 标签页开了系统大标题时内容上面留了一段，顶部是负数
 */
export function scrollTopPlan(distance: number, viewport: number, top = 0): ScrollTopPlan {
  const far = viewport > 0 && distance > SCROLL_TOP_JUMP_SCREENS * viewport;
  return { jumpTo: far ? top + viewport : null, target: top };
}
