import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';

import { makeStyles } from '../hooks/useTheme';
import { radius } from '../theme';

/**
 * 数据还没读到时的灰色占位，样子照报表首页的 ChartPlaceholder：灰色用主题的 surfaceSunken，浅色、深色都跟着变；不动、不闪。
 * 提醒页、单据页、报表明细页共用；单机版、联网版这个文件一样。
 */

/** 一条灰条：代替还没读到的一个数字或一行字。width 是宽度（数字或百分比），height 是灰条的高度 */
export function PlaceholderBar({ width, height = 10, style }: { width: DimensionValue; height?: number; style?: StyleProp<ViewStyle> }) {
  const styles = usePlaceholderStyles();
  return <View style={[styles.bar, { width, height, borderRadius: Math.min(radius.sm, height / 2) }, style]} />;
}

// 每行左边两条（标题、说明）的宽度轮着用，几行长短不一，看着像列表
const TITLE_WIDTHS: DimensionValue[] = ['58%', '42%', '66%', '50%'];
const SUBTITLE_WIDTHS: DimensionValue[] = ['36%', '52%', '30%', '44%'];

/**
 * 列表还没读到时：几行灰条。行高照真实的行给，读到后换成真实的行时下面的东西不挪位置。
 * - card：几行连在一张白底大圆角卡片里，行与行之间一条细线，左边留 16（提醒页、单据页的列表卡片）；
 * - flat：每行铺满整宽、底下一条细线、没有圆角（报表明细页）。
 * trailing：每行右边要不要一条短灰条（代替状态标签或数值）。
 */
export function ListPlaceholder({
  rows = 4,
  rowHeight = 60,
  variant = 'card',
  trailing = true,
  style,
}: {
  rows?: number;
  rowHeight?: number;
  variant?: 'card' | 'flat';
  trailing?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  const styles = usePlaceholderStyles();
  const flat = variant === 'flat';
  return (
    <View accessibilityLabel={t('common.loading')} style={[flat ? null : styles.card, style]}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index}>
          {!flat && index > 0 ? <View style={styles.divider} /> : null}
          <View style={[styles.row, flat ? styles.rowFlat : styles.rowInCard, { height: rowHeight }]}>
            <View style={styles.text}>
              <PlaceholderBar width={TITLE_WIDTHS[index % TITLE_WIDTHS.length]} height={12} />
              <PlaceholderBar width={SUBTITLE_WIDTHS[index % SUBTITLE_WIDTHS.length]} height={10} />
            </View>
            {trailing ? <PlaceholderBar width={44} height={16} /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const usePlaceholderStyles = makeStyles((colors) => ({
  bar: { backgroundColor: colors.surfaceSunken },
  // 和 CardList、ReminderCard 一样：白底、大圆角
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  // 卡片里的行：左 16、右 12（和 CardListRow 一样）
  rowInCard: { paddingLeft: 16, paddingRight: 12 },
  // 铺满的行：左右 16、白底、底下细线（和报表明细的行一样）
  rowFlat: {
    paddingHorizontal: 16,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  text: { flex: 1, minWidth: 0, gap: 8 },
}));
