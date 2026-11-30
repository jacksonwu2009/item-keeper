import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { moreText } from '../lib/reminderList';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font } from '../theme';
import { Card, Chip, LIST_PRESS_DELAY, type Tone } from './ui';

/** 提醒页和「查看全部」页共用：一组列表的白卡片（不留内边距，按下的底色铺满整行） */
export function ReminderCard({ children }: { children: ReactNode }) {
  const rowStyles = useRowStyles();
  return <Card style={rowStyles.card}>{children}</Card>;
}

/**
 * 一行：第一行左边名称、右边状态标签；第二行说明（大类、日期）用满整行宽度，不和标签抢位置；最右边箭头。
 * 标签长（「已过期 423 天 · 24 瓶」）时只挤名称，日期不会被截成「2025年9月28日…」
 * onTouchStart：手指一碰到这一行就调（点开的页面要读的数据在这时开始读，比如 lib/stockDetailOpen；和 CardListRow 的同名属性一样）。
 * 不用 onPressIn：行上有按下延迟（LIST_PRESS_DELAY），很快点一下时 onPressIn 要到松手才调，和 onPress 差不多同时。
 * 上下滑列表时手指碰到的那一行也会调，所以只放「提前读、读了不用也没关系」的事。
 */
export function ReminderRow({
  title,
  subtitle,
  chip,
  first,
  onPress,
  onTouchStart,
}: {
  title: string;
  subtitle: string;
  chip: { text: string; tone: Tone };
  first: boolean;
  onPress: () => void;
  onTouchStart?: () => void;
}) {
  // 分隔线单独画，左边留空、右边到头
  const colors = useColors();
  const rowStyles = useRowStyles();
  return (
    <>
      {first ? null : <View style={rowStyles.divider} />}
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        onTouchStart={onTouchStart}
        unstable_pressDelay={LIST_PRESS_DELAY}
        style={({ pressed }) => [rowStyles.row, pressed && rowStyles.pressed]}
      >
        <View style={rowStyles.main}>
          <View style={rowStyles.titleLine}>
            <Text style={rowStyles.title} numberOfLines={1}>
              {title}
            </Text>
            <Chip text={chip.text} tone={chip.tone} />
          </View>
          <Text style={rowStyles.sub} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.faint} />
      </Pressable>
    </>
  );
}

/** 卡片最后一行「查看全部 12 样 ›」。onPressIn：手指按下时调（提前读那一组，lib/reminderGroupOpen） */
export function ReminderMoreRow({ total, onPress, onPressIn }: { total: number; onPress: () => void; onPressIn?: () => void }) {
  // 换了语言跟着重画（字由 moreText 按当前语言写）
  useTranslation();
  const colors = useColors();
  const rowStyles = useRowStyles();
  const label = moreText(total);
  return (
    <>
      <View style={rowStyles.divider} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        onPressIn={onPressIn}
        style={({ pressed }) => [rowStyles.more, pressed && rowStyles.pressed]}
      >
        <Text style={rowStyles.moreText}>{label}</Text>
        <Ionicons name="chevron-forward" size={16} color={colors.accent} />
      </Pressable>
    </>
  );
}

const useRowStyles = makeStyles((colors) => ({
  card: { padding: 0, gap: 0, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 56,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 12,
  },
  pressed: { backgroundColor: colors.surfaceSunken },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 16 },
  main: { flex: 1, minWidth: 0, gap: 2, marginRight: 4 },
  // 名称和标签一行：名称占剩下的宽度、放不下时截断，标签不缩
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, minWidth: 0, fontSize: font.body, fontWeight: '500', color: colors.ink },
  sub: { fontSize: font.small, color: colors.muted },
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 48,
    paddingHorizontal: 16,
  },
  moreText: { fontSize: font.body, color: colors.accent, fontWeight: '500' },
}));
