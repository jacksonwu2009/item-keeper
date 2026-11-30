import Ionicons from '@expo/vector-icons/Ionicons';
import { createContext, memo, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';

import { makeStyles, useColors } from '../hooks/useTheme';
import { useFormat } from '../i18n/locale';
import { withAlpha } from '../lib/colorMode';
import { chartUnitText, formatColumnValue, fullValueParts, pickChartScale, type ChartMeasure } from '../lib/reportNumber';
import type { BarDatum, ColumnDatum } from '../lib/reportOverview';
import type { Colors } from '../theme';
import { font, radius } from '../theme';
import { Text } from './Text';
import { LIST_PRESS_DELAY } from './ui';

/**
 * 报表首页的图：大数字、分段条、横条、柱状图。只用 View 画（不加原生依赖），颜色全从主题取，深色模式跟着变。
 * 每个都用 memo 包着：数据没变（同一个对象）就不重画；切办公点、时间段时只有数变了的重画。
 * 文字不压在色块上（图例、数值都写在条外面），深浅两种模式下都看得清。
 */

/** 图上用的颜色：主题里的名字 */
export type ChartTone = 'accent' | 'info' | 'ok' | 'warn' | 'danger' | 'muted';

function toneColor(colors: Colors, tone: ChartTone): string {
  return colors[tone];
}

/**
 * 一排大数字里的一个：点了能进明细的带箭头。onPressIn：手指碰到时（先开始读明细页）。
 * detail：名称下面再写一行小字，比如金额缩写成「764.81 万」时写完整的「7648050.42 元」
 */
export type StatItem = {
  key: string;
  label: string;
  value: string;
  detail?: string | null;
  tone?: ChartTone;
  onPress?: () => void;
  onPressIn?: () => void;
};

export const StatRow = memo(function StatRow({ items }: { items: readonly StatItem[] }) {
  const styles = useChartStyles();
  return (
    <View style={styles.statRow}>
      {items.map((item) => (
        <StatTile key={item.key} item={item} />
      ))}
    </View>
  );
});

const StatTile = memo(function StatTile({ item }: { item: StatItem }) {
  const colors = useColors();
  const styles = useChartStyles();
  const color = item.tone ? toneColor(colors, item.tone) : colors.ink;
  const body = (
    <>
      <Text style={[styles.statValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>
        {item.value}
      </Text>
      <View style={styles.statLabelRow}>
        <Text style={styles.statLabel} numberOfLines={1}>
          {item.label}
        </Text>
        {item.onPress ? <Ionicons name="chevron-forward" size={12} color={colors.faint} /> : null}
      </View>
      {item.detail ? (
        <Text style={styles.statDetail} numberOfLines={1} adjustsFontSizeToFit>
          {item.detail}
        </Text>
      ) : null}
    </>
  );
  if (!item.onPress) return <View style={styles.statTile}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.detail ? `${item.label} ${item.detail}` : `${item.label} ${item.value}`}
      onPress={item.onPress}
      // 手指一碰到就开始读明细页：这个方块按下后要等 LIST_PRESS_DELAY 才算按下（onPressIn），快点一下时要到松手才来
      onTouchStart={item.onPressIn}
      unstable_pressDelay={LIST_PRESS_DELAY}
      style={({ pressed }) => [styles.statTile, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
});

/** 分段条的一段 */
export type Segment = { key: string; label: string; value: number; text: string; tone: ChartTone };

/**
 * 分段条：一根横条按比例分成几段，段与段之间留一道卡片底色的缝（深色下相邻两段也分得清）；
 * 下面是图例（色点 + 名称 + 数），数是 0 的段不画但图例照列。全是 0 时只画空的底槽。
 */
export const SegmentBar = memo(function SegmentBar({ segments }: { segments: readonly Segment[] }) {
  const colors = useColors();
  const styles = useChartStyles();
  const visible = segments.filter((segment) => segment.value > 0);
  return (
    <View style={styles.segmentWrap}>
      <View style={styles.segmentTrack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {visible.map((segment, index) => (
          <View
            key={segment.key}
            style={[
              styles.segment,
              { flexGrow: segment.value, backgroundColor: toneColor(colors, segment.tone) },
              index > 0 && styles.segmentGap,
            ]}
          />
        ))}
      </View>
      <View style={styles.legend}>
        {segments.map((segment) => (
          <View key={segment.key} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: toneColor(colors, segment.tone) }]} />
            <Text style={styles.legendText}>
              {segment.label} <Text style={styles.legendValue}>{segment.text}</Text>
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
});

/**
 * 横条图：每条上面一行写名称和数，下面一根条（长短按这一组里最大的那个比）。
 * onPressItem 给了就能点（比如出库最多的物品点进物品详情）；toneOf 可以给个别条换颜色（比如损耗用提示色）。
 */
export const BarList = memo(function BarList({
  items,
  tone = 'accent',
  toneOf,
  onPressItem,
}: {
  items: readonly BarDatum[];
  tone?: ChartTone;
  toneOf?: (item: BarDatum) => ChartTone;
  onPressItem?: (key: string) => void;
}) {
  const max = items.reduce((value, item) => Math.max(value, item.value), 0);
  return (
    <View>
      {items.map((item) => (
        <BarRow key={item.key} item={item} max={max} tone={toneOf ? toneOf(item) : tone} onPressItem={onPressItem} />
      ))}
    </View>
  );
});

const BarRow = memo(function BarRow({
  item,
  max,
  tone,
  onPressItem,
}: {
  item: BarDatum;
  max: number;
  tone: ChartTone;
  onPressItem?: (key: string) => void;
}) {
  const colors = useColors();
  const styles = useChartStyles();
  const share = max > 0 ? item.value / max : 0;
  const body = (
    <>
      <View style={styles.barTextRow}>
        <Text style={styles.barLabel} numberOfLines={1}>
          {item.label}
        </Text>
        <Text style={styles.barValue}>{item.text}</Text>
        {onPressItem ? <Ionicons name="chevron-forward" size={14} color={colors.faint} /> : null}
      </View>
      <View style={styles.barTrack}>
        {share > 0 ? <View style={[styles.barFill, { width: `${Math.max(share * 100, 1.5)}%`, backgroundColor: toneColor(colors, tone) }]} /> : null}
      </View>
    </>
  );
  if (!onPressItem || item.key === '__rest__') return <View style={styles.barRow}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onPressItem(item.key)}
      unstable_pressDelay={LIST_PRESS_DELAY}
      style={({ pressed }) => [styles.barRow, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
});

const COLUMN_HEIGHT = 96;
/** 柱子之间的空 */
const COLUMN_GAP = 4;

/**
 * 点柱状图以外的地方时收起柱状图上弹出的小框。页面最外层用 ChartTapArea 包住（报表首页包住整个滚动区），
 * 里面的柱状图打开小框时在这里登记；手指一按下（还没松手）就看这一下是不是按在这张图的柱子上，不是就收起。
 *
 * 用的是「按下时要不要接管触摸」的询问（onStartShouldSetResponderCapture，一律答「不要」，不影响滚动和别的按钮）：
 * 手机、网页（鼠标、触屏）都会问，外层先问、里层后问。外层被问到时先记下「有一次按下」，等这一次的询问都问完
 * （Promise.then，在这一下的事件处理完以后）再统一收起：这时已经知道这一下有没有按在哪张图的柱子上。
 */
type ChartTapHub = {
  /** 外层：有一次按下 */
  pressStart: () => boolean;
  /** 柱状图：这一下按在我的柱子上 */
  pressInside: (chartId: string) => boolean;
  /** 柱状图打开小框时登记怎么收起，返回取消登记 */
  watch: (chartId: string, close: () => void) => () => void;
};

const ChartTapContext = createContext<ChartTapHub | null>(null);

function createChartTapHub(): ChartTapHub {
  const closers = new Map<string, () => void>();
  const touched = new Set<string>();
  let pending = false;
  const flush = () => {
    pending = false;
    for (const [chartId, close] of closers) {
      if (!touched.has(chartId)) close();
    }
    touched.clear();
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    Promise.resolve().then(flush);
  };
  return {
    pressStart: () => {
      if (closers.size) schedule();
      return false;
    },
    pressInside: (chartId) => {
      touched.add(chartId);
      schedule();
      return false;
    },
    watch: (chartId, close) => {
      closers.set(chartId, close);
      return () => {
        closers.delete(chartId);
      };
    },
  };
}

/** 包住有柱状图的页面：点图以外的地方时收起小框（见上面 ChartTapHub） */
export function ChartTapArea({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [hub] = useState(createChartTapHub);
  return (
    <ChartTapContext.Provider value={hub}>
      <View style={style} onStartShouldSetResponderCapture={hub.pressStart}>
        {children}
      </View>
    </ChartTapContext.Provider>
  );
}

/**
 * 柱状图（时间段内每周 / 每月）：上面一行左边标题、右边单位，柱高按最大的那根比，柱顶写数（0 不写），下面写标签，底下一条坐标线。
 *
 * 柱顶的数按这张图里最大的数选单位（lib/reportNumber 的规则：不到 1 万写整数，上万写「58.2」、单位写「万元」；
 * 别的语言、币种按当前的写，比如英文美元写「Unit: $K」，见 docs/i18n.md）。
 * 点一根柱子：这根换深一点的颜色，上方弹出小框写完整的数（「9月 进货 753412.80 元」，extraOf 给了再写一行「入库 8236 次」）；
 * 再点这根、或点图以外的地方（页面要用 ChartTapArea 包着）收起。小框不超出图的左右两边，靠边的柱子往里挪。
 * 换了数据（时间段、办公点变了，columns 换了一个）小框自动收起。
 */
export const ColumnChart = memo(function ColumnChart({
  title,
  columns,
  measure,
  seriesLabel,
  extraOf,
  tone = 'accent',
}: {
  /** 标题，如「进货金额按月」，右边写单位 */
  title: string;
  columns: readonly ColumnDatum[];
  /** 柱子上的数是金额还是次数、件数 */
  measure: ChartMeasure;
  /** 小框里数前面写的，如「进货」 */
  seriesLabel: string;
  /** 小框第二行写的这一组别的数，如「入库 8236 次」；不给或返回 null 不写。传模块里定义的函数，免得每次重画 */
  extraOf?: (column: ColumnDatum) => string | null;
  tone?: ChartTone;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const styles = useChartStyles();
  const fmt = useFormat();
  const chartId = useId();
  const tapHub = useContext(ChartTapContext);
  const scale = useMemo(() => pickChartScale(columns.map((column) => column.value), fmt.lang), [columns, fmt.lang]);
  const max = columns.reduce((value, column) => Math.max(value, column.value), 0);
  const fill = toneColor(colors, tone);
  // 点中的柱子连同是哪一组数据记下：columns 换了就不算点中
  const [picked, setPicked] = useState<{ columns: readonly ColumnDatum[]; key: string } | null>(null);
  const selectedKey = picked && picked.columns === columns ? picked.key : null;
  // 图的宽度：算小框放在哪儿用（挂上后量一次，宽度变了再量）
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<{ text: string; width: number } | null>(null);

  const describe = useCallback(
    (column: ColumnDatum) => {
      const full = fullValueParts(column.value, measure, fmt);
      return { line: `${column.label} ${seriesLabel}`, full, extra: extraOf ? extraOf(column) : null };
    },
    [measure, seriesLabel, extraOf, fmt],
  );

  const close = useCallback(() => setPicked(null), []);
  useEffect(() => {
    if (selectedKey === null || !tapHub) return undefined;
    return tapHub.watch(chartId, close);
  }, [selectedKey, tapHub, chartId, close]);
  const pressInside = useCallback(() => (tapHub ? tapHub.pressInside(chartId) : false), [tapHub, chartId]);
  const onPlotLayout = useCallback((event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width), []);

  const count = columns.length;
  const selectedIndex = selectedKey === null ? -1 : columns.findIndex((column) => column.key === selectedKey);
  const selected = selectedIndex >= 0 ? columns[selectedIndex] : null;
  const selectedInfo = selected ? describe(selected) : null;
  const tipText = selectedInfo ? `${selectedInfo.line}|${selectedInfo.full.number}|${selectedInfo.extra ?? ''}` : '';
  const tipWidth = tip && tip.text === tipText ? tip.width : null;
  // 小框的位置（相对于这根柱子）：先放在最左边量出宽度（看不见），量好以后对准柱子中间，再夹在图的左右两边之间
  const slotWidth = count > 0 ? (width - COLUMN_GAP * (count - 1)) / count : 0;
  const slotX = selectedIndex >= 0 ? selectedIndex * (slotWidth + COLUMN_GAP) : 0;
  // 柱顶的数可以比柱子宽：宽到一根柱子加一个空（和旁边的数挨着但不重叠），四位数、点中后加粗的数也不会变成「7…」。
  // 量到图的宽度以前先按柱子宽。maxWidth 也要给：网页上只显示一行的字默认最宽和外面一样（maxWidth: 100%）
  const valueWidth = slotWidth + COLUMN_GAP;
  const valueStyle = width > 0 ? { width: valueWidth, maxWidth: valueWidth } : null;
  const tipLeft =
    tipWidth === null ? 0 : Math.max(0, Math.min(width - tipWidth, slotX + slotWidth / 2 - tipWidth / 2));
  // 同样的字只量一次：量好以后小框定宽（minWidth），挪到柱子上方时不会因为右边剩的地方差零点几个像素被截成「…」
  const onTipLayout = (event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.width;
    setTip((last) => (last && last.text === tipText ? last : { text: tipText, width: measured }));
  };

  return (
    <View style={styles.columnWrap}>
      <View style={styles.columnHeader}>
        <Text style={styles.columnTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.columnUnit} numberOfLines={1}>
          {[chartUnitText(scale, measure, fmt), t('report.chart.tapHint')].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={styles.columnPlot} onLayout={onPlotLayout} onStartShouldSetResponderCapture={pressInside}>
        {columns.map((column, index) => {
          const height = max > 0 && column.value > 0 ? Math.max(Math.round((column.value / max) * COLUMN_HEIGHT), 2) : 0;
          const isSelected = index === selectedIndex;
          const info = describe(column);
          const a11y = `${info.line} ${info.full.before}${info.full.number}${info.full.after}${info.extra ? `${t('common.phraseSeparator')}${info.extra}` : ''}`;
          return (
            <Pressable
              key={column.key}
              accessibilityRole="button"
              accessibilityLabel={a11y}
              accessibilityState={{ selected: isSelected }}
              onPress={() => setPicked(isSelected ? null : { columns, key: column.key })}
              style={[styles.columnSlot, isSelected && styles.columnSlotSelected]}
            >
              <View style={styles.column}>
                {isSelected && selectedInfo ? (
                  <View pointerEvents="none" style={[styles.tipLane, { left: -slotX, width }]}>
                    <View onLayout={onTipLayout} style={[styles.tip, tipWidth === null ? styles.tipMeasuring : { marginLeft: tipLeft, minWidth: tipWidth }]}>
                      <Text style={styles.tipText} numberOfLines={1}>
                        {selectedInfo.line} {selectedInfo.full.before}
                        <Text style={styles.tipNumber}>{selectedInfo.full.number}</Text>
                        {selectedInfo.full.after}
                      </Text>
                      {selectedInfo.extra ? (
                        <Text style={styles.tipText} numberOfLines={1}>
                          {selectedInfo.extra}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ) : null}
                <Text style={[styles.columnValue, valueStyle, isSelected && styles.columnValueSelected]} numberOfLines={1}>
                  {formatColumnValue(column.value, scale, fmt.lang)}
                </Text>
                <View style={[styles.columnBar, { height, backgroundColor: fill }]}>
                  {isSelected && height > 0 ? <View style={[styles.columnBarShade, { backgroundColor: withAlpha(colors.shadow, 0.3) }]} /> : null}
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.columnAxis} />
      <View style={styles.columnLabels}>
        {columns.map((column) => (
          <Text key={column.key} style={styles.columnLabel} numberOfLines={1}>
            {column.label}
          </Text>
        ))}
      </View>
    </View>
  );
});

/** 加载中的占位：几条灰色的块，高度和真的内容差不多，读完换上时页面不跳 */
export const ChartPlaceholder = memo(function ChartPlaceholder({ lines = 3 }: { lines?: number }) {
  const styles = useChartStyles();
  return (
    <View style={styles.placeholder}>
      <View style={styles.placeholderStats}>
        <View style={styles.placeholderBlock} />
        <View style={styles.placeholderBlock} />
        <View style={styles.placeholderBlock} />
      </View>
      {Array.from({ length: lines }, (_, index) => (
        <View key={index} style={[styles.placeholderLine, { width: `${90 - index * 18}%` }]} />
      ))}
    </View>
  );
});

const useChartStyles = makeStyles((colors) => ({
  pressed: { backgroundColor: colors.surfaceSunken },
  statRow: { flexDirection: 'row', gap: 4 },
  statTile: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingVertical: 8, borderRadius: radius.md },
  statValue: { fontSize: font.title, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  statLabel: { fontSize: font.small, color: colors.muted },
  statDetail: { fontSize: font.tiny, color: colors.faint, fontVariant: ['tabular-nums'] },
  segmentWrap: { gap: 8, paddingVertical: 8 },
  segmentTrack: { flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.surfaceSunken },
  segment: { flexBasis: 0, minWidth: 3 },
  // 段与段之间的缝用卡片的底色，深色、浅色下都和两边的颜色分得开
  segmentGap: { borderLeftWidth: 2, borderLeftColor: colors.surface },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: font.small, color: colors.muted },
  legendValue: { color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  barRow: { paddingVertical: 6, gap: 4, borderRadius: radius.sm },
  barTextRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barLabel: { flex: 1, minWidth: 0, fontSize: font.body, color: colors.ink },
  barValue: { fontSize: font.small, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  barTrack: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceSunken, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  columnWrap: {},
  // 标题行和原来写在图外面的小标题一样大（报表首页的 subTitle），单位靠右、小一号
  columnHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 12, marginBottom: 2 },
  columnTitle: { flexShrink: 1, fontSize: font.small, fontWeight: '700', color: colors.muted },
  columnUnit: { marginLeft: 'auto', fontSize: font.tiny, color: colors.faint },
  columnPlot: { flexDirection: 'row', height: COLUMN_HEIGHT + 16, gap: COLUMN_GAP, marginTop: 8 },
  // 每根柱子占满整个高度来点（柱子矮、窄也好点中）；点中的那根压在旁边几根上面，小框不被盖住
  columnSlot: { flex: 1, minWidth: 0, justifyContent: 'flex-end' },
  columnSlotSelected: { zIndex: 1 },
  column: { alignItems: 'center', gap: 2 },
  columnValue: { textAlign: 'center', fontSize: font.tiny, color: colors.muted, fontVariant: ['tabular-nums'] },
  columnValueSelected: { color: colors.ink, fontWeight: '700' },
  columnBar: { width: '70%', maxWidth: 28, borderTopLeftRadius: 3, borderTopRightRadius: 3, overflow: 'hidden' },
  // 点中的柱子：盖一层半透明的黑（主题里的 shadow，深浅两套都是黑），浅色、深色下都比旁边的深一档
  columnBarShade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  // 小框所在的一条：和整张图一样宽，底边贴着点中那根柱子顶上的数
  tipLane: { position: 'absolute', bottom: '100%', paddingBottom: 4 },
  // 小框用「撤销条」那一套颜色（和页面反着来），浅色、深色下都显眼
  tip: { alignSelf: 'flex-start', gap: 2, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.sm, backgroundColor: colors.toast },
  tipText: { fontSize: font.small, color: colors.toastInk, fontVariant: ['tabular-nums'] },
  tipNumber: { fontWeight: '700' },
  tipMeasuring: { opacity: 0 },
  columnAxis: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  columnLabels: { flexDirection: 'row', gap: COLUMN_GAP, paddingTop: 4 },
  columnLabel: { flex: 1, minWidth: 0, fontSize: font.tiny, color: colors.muted, textAlign: 'center' },
  placeholder: { gap: 10, paddingVertical: 8 },
  placeholderStats: { flexDirection: 'row', gap: 12 },
  placeholderBlock: { flex: 1, height: 44, borderRadius: radius.md, backgroundColor: colors.surfaceSunken },
  placeholderLine: { height: 10, borderRadius: 5, backgroundColor: colors.surfaceSunken },
}));
