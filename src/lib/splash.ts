import * as SplashScreen from 'expo-splash-screen';
import { Platform } from 'react-native';

/**
 * 开屏（启动图：我们自己的图标；底色浅色模式是浅灰绿、深色模式是深灰绿，见 app.json 的 expo-splash-screen）什么时候收起。
 * 冷启动时：
 * - 本地库打开、迁移完之前一直盖着（以前就这样）；
 * - 打开的是首页（提醒页）：再等首页第一次读到数据、画好（首页调 splashHomeDrawn），收起时首页已经是完整的数字和列表；
 *   最多等到 JS 开始跑以后 HOME_WAIT_LIMIT_MS，到时间还没读完就照常收起，首页先显示灰色占位，读完再换上；
 * - 打开的不是首页（深链接到别的页）、盖着首次选择场景（单机版）或登录页（联网版）：照原来的时机收起，不等首页。
 * 只在冷启动时有用：收起以后再调都不做什么（回到前台、切回首页照旧直接显示上次的数据）。网页版没有开屏，库一可用就算收起。
 */

/** JS 开始跑的时刻：这个模块在根布局（app/_layout.tsx）最前面引入，打包后的代码一开始跑就到这里 */
const startedAt = Date.now();

/** 冷启动打开首页时，开屏最多盖到 JS 开始跑以后这么久（毫秒） */
export const HOME_WAIT_LIMIT_MS = 1000;

SplashScreen.preventAutoHideAsync().catch(() => undefined);
// 收起时淡出，不是一下子消失
SplashScreen.setOptions({ duration: 250, fade: true });

let hidden = false;
let limitTimer: ReturnType<typeof setTimeout> | null = null;

/** 收起开屏（只收一次）：照原来时机收起的地方（首次选择、登录页、出错兜底）直接调这个 */
export function hideSplash(): void {
  if (hidden) return;
  hidden = true;
  if (limitTimer !== null) clearTimeout(limitTimer);
  limitTimer = null;
  SplashScreen.hideAsync().catch(() => undefined);
}

/**
 * 本地库打开了（根布局里库可用后才渲染的地方调）。showingHome：要显示的是首页。
 * 不是首页、或者已经过了等待上限：马上收起；是首页：等首页画好，到上限时还没画好也收起。
 */
export function splashDatabaseReady(showingHome: boolean): void {
  if (hidden) return;
  const remaining = startedAt + HOME_WAIT_LIMIT_MS - Date.now();
  if (Platform.OS === 'web' || !showingHome || remaining <= 0) {
    hideSplash();
    return;
  }
  if (limitTimer === null) limitTimer = setTimeout(hideSplash, remaining);
}

/**
 * 首页第一次读到数据、排好版了（首页读到数据后才挂上的一个小 View 的 onLayout）。
 * 再等一帧收起：排好版的这一帧先画到屏幕上，开屏淡出时下面已经是完整的首页
 */
export function splashHomeDrawn(): void {
  if (hidden) return;
  requestAnimationFrame(hideSplash);
}
