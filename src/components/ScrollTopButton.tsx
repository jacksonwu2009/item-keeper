import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Platform, Pressable, StyleSheet, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { useColors, makeStyles } from '../hooks/useTheme';
import { scrollTopPlan, scrollTopShown } from '../lib/scrollTop';

/**
 * 长列表右下角的「回到顶部」按钮（规则在 lib/scrollTop：滑过两屏出现，超过 20 屏先跳再滚）。
 *
 * 接法（FlatList、SectionList、ScrollView 都一样）：
 *
 *   const listRef = useRef<FlatList<Row>>(null);
 *   const scrollTop = useScrollTop(listRef);
 *   <View style={{ flex: 1 }}>
 *     <FlatList ref={listRef} onScroll={scrollTop.onScroll} contentContainerStyle={{ paddingBottom: SCROLL_TOP_LIST_SPACE }} … />
 *     <ScrollTopButton control={scrollTop} bottom={insets.bottom + SCROLL_TOP_MARGIN} />
 *   </View>
 *
 * 滚动时只记下位置，越过显示 / 消失的位置时才通知按钮，按钮自己重画；列表所在的页面不跟着重画。
 */

/** 读屏念的文字。多语言那一路会统一换成多语言的写法 */
/** 按钮直径 */
export const SCROLL_TOP_SIZE = 48;
/** 按钮离右边、离下面（底部安全区、标签栏、浮条）的距离 */
export const SCROLL_TOP_MARGIN = 18;
/** 列表底部留的空：滑到最底时最后一行能完整露在按钮上面 */
export const SCROLL_TOP_LIST_SPACE = SCROLL_TOP_MARGIN + SCROLL_TOP_SIZE + 12;
/** 淡入淡出的时长 */
const FADE_MS = 200;
/** 网页版的 Animated 没有原生驱动 */
const NATIVE_DRIVER = Platform.OS !== 'web';

type ScrollToOptions = { x?: number; y?: number; animated?: boolean };

/** 能滚的列表：FlatList 用 scrollToOffset；SectionList 用 getScrollResponder 拿到里面的 ScrollView；ScrollView 直接 scrollTo */
export interface ScrollableList {
  scrollToOffset?(params: { offset: number; animated?: boolean | null }): void;
  getScrollResponder?(): { scrollTo?(options: ScrollToOptions): void } | null | undefined;
  scrollTo?(options: ScrollToOptions): void;
}

export type ScrollTopControl = {
  /** 接到列表的 onScroll 上 */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** 点按钮时调：滚回顶部 */
  scrollToTop: () => void;
  /** 列表换了（比如设备页按设备看、按人看切换）时调：新列表从顶部开始，先把按钮收起来 */
  reset: () => void;
  subscribe: (listener: () => void) => () => void;
  isShown: () => boolean;
};

function scrollListTo(list: ScrollableList | null, y: number, animated: boolean) {
  if (!list) return;
  if (list.scrollToOffset) {
    list.scrollToOffset({ offset: y, animated });
  } else if (list.scrollTo) {
    list.scrollTo({ x: 0, y, animated });
  } else {
    list.getScrollResponder?.()?.scrollTo?.({ x: 0, y, animated });
  }
}

function createControl(listRef: RefObject<ScrollableList | null>): ScrollTopControl {
  let shown = false;
  let distance = 0;
  let viewport = 0;
  let top = 0;
  const listeners = new Set<() => void>();
  const setShown = (next: boolean) => {
    if (next === shown) return;
    shown = next;
    for (const listener of listeners) listener();
  };
  return {
    onScroll: (event) => {
      const { contentOffset, layoutMeasurement, contentInset } = event.nativeEvent;
      // iOS 标签页开了系统大标题时，内容上面留了一段（contentInset.top），顶部的滚动位置是负的
      top = Math.min(0, -(contentInset?.top ?? 0));
      distance = contentOffset.y - top;
      viewport = layoutMeasurement.height;
      setShown(scrollTopShown(shown, distance, viewport));
    },
    scrollToTop: () => {
      const plan = scrollTopPlan(distance, viewport, top);
      if (plan.jumpTo === null) {
        scrollListTo(listRef.current, plan.target, true);
        return;
      }
      // 很远：先跳到离顶部一屏的位置，下一帧（列表按新位置画好头上几行）再平滑滚完
      scrollListTo(listRef.current, plan.jumpTo, false);
      requestAnimationFrame(() => scrollListTo(listRef.current, plan.target, true));
    },
    reset: () => {
      distance = 0;
      setShown(false);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isShown: () => shown,
  };
}

/** 给一个列表配「回到顶部」：返回的对象一直是同一个，接到列表的 onScroll 和 ScrollTopButton 上 */
export function useScrollTop(listRef: RefObject<ScrollableList | null>): ScrollTopControl {
  const [control] = useState(() => createControl(listRef));
  return control;
}

/**
 * 右下角的圆按钮：白底（深色时卡片色）、带阴影，中间主题色的向上箭头。平时不显示，滑过两屏淡入、滑回来淡出（200 毫秒）。
 * 叠在列表上面（绝对定位），出现、消失都不影响列表的排版。
 * @param bottom 离页面底部多远：标签页是 SCROLL_TOP_MARGIN（页面底下就是标签栏），二级页再加上底部安全区，盘点页在浮条上方
 * @param hidden 底部临时有别的条（比如删除后的「撤销」）时先收起来，免得叠在一起
 */
export function ScrollTopButton({ control, bottom, hidden = false }: { control: ScrollTopControl; bottom: number; hidden?: boolean }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const colors = useColors();
  const scrolledDown = useSyncExternalStore(control.subscribe, control.isShown, control.isShown);
  const shown = scrolledDown && !hidden;
  // 淡出的 200 毫秒里还要画着，淡出完了才拿掉
  const [mounted, setMounted] = useState(shown);
  if (shown && !mounted) setMounted(true);
  const [opacity] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!mounted) return;
    const fade = Animated.timing(opacity, { toValue: shown ? 1 : 0, duration: FADE_MS, useNativeDriver: NATIVE_DRIVER });
    fade.start(({ finished }) => {
      if (finished && !shown) setMounted(false);
    });
    return () => fade.stop();
  }, [shown, mounted, opacity]);
  if (!mounted) return null;
  return (
    <Animated.View
      style={[styles.wrap, { bottom, opacity, pointerEvents: shown ? 'auto' : 'none' }]}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.scrollTop')}
        onPress={control.scrollToTop}
        hitSlop={6}
        style={({ pressed }) => [styles.circle, pressed && styles.pressed]}
      >
        <Ionicons name="arrow-up" size={24} color={colors.accent} />
      </Pressable>
    </Animated.View>
  );
}

const useStyles = makeStyles((colors) => ({
  wrap: { position: 'absolute', right: SCROLL_TOP_MARGIN },
  // 和盘点页底部浮条一样的白底、阴影；深色时加一圈细边和底色分开
  circle: {
    width: SCROLL_TOP_SIZE,
    height: SCROLL_TOP_SIZE,
    borderRadius: SCROLL_TOP_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    shadowColor: colors.shadowSoft,
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  pressed: { opacity: 0.7 },
}));
