import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../components/Text';

import { BarList, ChartPlaceholder, ChartTapArea, ColumnChart, SegmentBar, StatRow, type StatItem } from '../components/ReportCharts';
import { Button, Card, ChoiceChips, Label, SectionTitle } from '../components/ui';
import { ALL_OFFICES } from '../db/offices';
import { loadReportSource } from '../db/report';
import { useFocusData } from '../hooks/useFocusData';
import { prefetchReportDetail } from '../lib/reportDetailOpen';
import { useOffice } from '../hooks/useOffice';
import { EARLY_DRAW_MS, useOpenTransition } from '../hooks/useOpenTransition';
import { useScene } from '../hooks/useScene';
import { makeStyles, useColors } from '../hooks/useTheme';
import { toCsv } from '../lib/csv';
import { todayStr } from '../lib/dates';
import { shareCsv } from '../lib/exportCsv';
import { peekReportHome, preloadOtherPeriods, readReportHome, reportHomeKey, type ReportHomeData } from '../lib/reportHomeOpen';
import {
  deviceTable,
  movementTable,
  PERIOD_KEYS,
  periodOptionLabel,
  periodRange,
  reportFileName,
  stockTable,
  type CsvTable,
  type ReportPeriodKey,
} from '../lib/report';
import type { FormatLocale } from '../i18n/format';
import { useFormat } from '../i18n/locale';
import { errorText } from '../i18n/serverErrors';
import { i18n } from '../i18n/i18n';
import { formatMoneyShort, type ChartMeasure } from '../lib/reportNumber';
import {
  buildOverview,
  EMPTY_OVERVIEW_ROWS,
  isLossNote,
  kindLabel,
  type BarDatum,
  type ColumnDatum,
  type DeviceStatusFilter,
  type ReportDetailKind,
} from '../lib/reportOverview';
import { font } from '../theme';

type ExportKind = 'movements' | 'stock' | 'devices';

/**
 * 换了条件、新的还没读好时，照旧显示上一次的；过了这么久（毫秒）还没读好才在说明文字后面转圈。
 * 读过的条件（提前读好的时间段）一般几十毫秒内就换上了，不让转圈一闪
 */
const SWITCH_SPINNER_DELAY_MS = 200;
/** 画好、打开动画结束以后再过这么久才开始提前读别的时间段：先让刚画好的页面、手指的第一下滑动过去 */
const PRELOAD_DELAY_MS = 400;

/** 还没读到时（不放数，显示灰色占位）。key 是读的时候的办公点和时间段，换了条件、新的还没读完时页面照旧显示上一次的 */
const EMPTY_DATA: ReportHomeData = {
  key: '',
  periodLabel: '',
  columnsTitle: '',
  overview: buildOverview(EMPTY_OVERVIEW_ROWS, []),
  holders: [],
  rowsJson: '',
};

/** 进货按月 / 按周的柱状图：柱子上是金额 */
const PURCHASE_MEASURE: ChartMeasure = { kind: 'money' };

/** 点进货的柱子时小框第二行：这一段时间的入库次数 */
function purchaseCountLine(column: ColumnDatum) {
  return i18n.t('report.purchases.stockInTimes', { count: column.count });
}

/** 顶部大数字里的金额：上万缩写成「764.81 万」，下面小字写完整的「7648050.42 元」；不到 1 万写「7587.30 元」 */
function moneyStat(amount: number, fmt: FormatLocale): Pick<StatItem, 'value' | 'detail'> {
  const { text, full } = formatMoneyShort(amount, fmt);
  return { value: text, detail: full };
}

function openProduct(productId: number) {
  router.push({ pathname: '/stock/[id]', params: { id: String(productId) } });
}

function openProductByKey(key: string) {
  openProduct(Number(key));
}

/**
 * 报表首页：图表为主，只放汇总（读本机库时用 GROUP BY 直接算出数字），明细点每块右上角的「更多」另开一页（report-detail）。
 * 读数见 lib/reportHomeOpen：
 * - 首页手指按下「报表」时（首页空闲时也先读一遍）就开始读，打开时已经读好就直接画，不放灰色占位、不转圈；
 *   没读好的打开时马上读库：挂上后 0.15 秒内读好的直接画（EARLY_DRAW_MS），再晚的先放灰色占位，等打开动画结束再画；
 * - 回到这一页、再次打开时数据没变过就用上次读好的，不重读；
 * - 画好以后空闲时把同一个办公点的其余几个时间段也读好；换办公点、时间段时照旧显示上一次的，读好一次换上，
 *   SWITCH_SPINNER_DELAY_MS 以内换上的不转圈。
 */
export default function ReportScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const styles = useReportStyles();
  const db = useSQLiteContext();
  // 金额、柱子的标签按语言和币种写：换了重读（reportHomeKey 里也带着语言和币种）
  const fmt = useFormat();
  const office = useOffice();
  const { scene } = useScene();
  // 家庭场景：设备不看借出、在库和领用排行
  const home = scene === 'home';
  const [officeChoice, setOfficeChoice] = useState<number>(office.filterId ?? ALL_OFFICES);
  const [periodKey, setPeriodKey] = useState<ReportPeriodKey>('thisMonth');
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  // 选中的办公点被删了就按全部算
  const officeFilter =
    officeChoice !== ALL_OFFICES && office.offices.some((item) => item.id === officeChoice) ? officeChoice : null;
  const key = reportHomeKey(officeFilter, periodKey);
  const { afterOpen, opened } = useOpenTransition();
  // 首页按下「报表」时已经读好的（数据没变过）：直接当第一帧画。只在打开时看一次
  const [ready] = useState(() => peekReportHome(db, officeFilter, periodKey));
  // 正在显示的那一份：重读回来的数都没变（比如回到这一页、别处改了不相干的数据），就接着用它，图不重画
  const shown = useRef<ReportHomeData>(ready ?? EMPTY_DATA);
  const loader = useCallback(
    () =>
      afterOpen(
        readReportHome(db, officeFilter, periodKey).then((next) => {
          const last = shown.current;
          if (last.key === next.key && last.rowsJson === next.rowsJson) return last;
          shown.current = next;
          return next;
        }),
        EARLY_DRAW_MS,
      ),
    // fmt：换了语言、币种要按新的重读
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [afterOpen, db, officeFilter, periodKey, fmt],
  );
  const [data, , loaded] = useFocusData(loader, ready ?? EMPTY_DATA, ready !== undefined);
  const switching = loaded && data.key !== key;
  const { overview } = data;

  // 换了条件还没读好：过 SWITCH_SPINNER_DELAY_MS 还没好才转圈（记下是等哪个条件时到的点）
  const [slowKey, setSlowKey] = useState<string | null>(null);
  useEffect(() => {
    if (!switching) return;
    const timer = setTimeout(() => setSlowKey(key), SWITCH_SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [switching, key]);
  const slowSwitch = switching && slowKey === key;

  // 画好了、打开动画也结束了：空闲时把同一个办公点的其余时间段读好（网页版不读，见 lib/reportHomeOpen）。
  // 换了条件、离开这一页（比如打开明细）就不再接着读，回到这一页再接着读没读的
  const drawnKey = loaded ? data.key : '';
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === 'web' || drawnKey !== key) return undefined;
      let active = true;
      const timer = setTimeout(() => {
        opened().then(() => {
          if (active) preloadOtherPeriods(db, officeFilter, periodKey, () => active).catch(() => undefined);
        });
      }, PRELOAD_DELAY_MS);
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [drawnKey, key, db, officeFilter, periodKey, opened]),
  );

  const openDetail = useCallback(
    (kind: ReportDetailKind, deviceStatus?: DeviceStatusFilter) => {
      router.push({
        pathname: '/report-detail',
        params: { kind, office: officeFilter === null ? '' : String(officeFilter), period: periodKey, ...(deviceStatus ? { status: deviceStatus } : {}) },
      });
    },
    [officeFilter, periodKey],
  );
  // 手指按下「更多」、大数字时就开始读明细页的第一页（条件和明细页打开后一样，lib/reportDetailOpen），页面打开时多半已经读好
  const prepareDetail = useCallback(
    (kind: ReportDetailKind, deviceStatus?: DeviceStatusFilter) => {
      prefetchReportDetail(db, { kind, officeId: officeFilter, periodKey, deviceStatus: deviceStatus ?? 'all' });
    },
    [db, officeFilter, periodKey],
  );

  const inventoryStats = useMemo<StatItem[]>(
    () => [
      { key: 'low', label: t('common.status.lowStock'), value: String(overview.inventory.lowStock), tone: 'warn', onPress: () => openDetail('lowStock'), onPressIn: () => prepareDetail('lowStock') },
      { key: 'soon', label: t('common.status.expiring'), value: String(overview.inventory.expiring), tone: 'warn', onPress: () => openDetail('expiring'), onPressIn: () => prepareDetail('expiring') },
      { key: 'expired', label: t('common.status.expired'), value: String(overview.inventory.expired), tone: 'danger', onPress: () => openDetail('expired'), onPressIn: () => prepareDetail('expired') },
    ],
    [overview.inventory, openDetail, prepareDetail, t],
  );
  const kindSegments = useMemo(
    () => [
      { key: 'food', label: kindLabel('food'), value: overview.inventory.byKind.food, text: t('report.inventory.kinds', { count: overview.inventory.byKind.food }), tone: 'accent' as const },
      { key: 'daily', label: kindLabel('daily'), value: overview.inventory.byKind.daily, text: t('report.inventory.kinds', { count: overview.inventory.byKind.daily }), tone: 'info' as const },
    ],
    [overview.inventory, t],
  );
  const purchaseStats = useMemo<StatItem[]>(
    () => [
      { key: 'amount', label: t('report.purchases.amount'), ...moneyStat(overview.purchases.amount, fmt) },
      { key: 'count', label: t('report.purchases.count'), value: String(overview.purchases.count) },
    ],
    [overview.purchases, fmt, t],
  );
  const consumptionStats = useMemo<StatItem[]>(
    () => [
      { key: 'count', label: t('report.consumption.count'), value: String(overview.consumption.count) },
      {
        key: 'losses',
        label: t('report.consumption.losses'),
        value: String(overview.consumption.losses.count),
        tone: overview.consumption.losses.count > 0 ? 'warn' : undefined,
        onPress: overview.consumption.losses.count > 0 ? () => openDetail('losses') : undefined,
        onPressIn: () => prepareDetail('losses'),
      },
      { key: 'estimate', label: t('report.consumption.estimatedLoss'), ...moneyStat(overview.consumption.losses.estimatedTotal, fmt) },
    ],
    [overview.consumption, openDetail, prepareDetail, fmt, t],
  );
  const topConsumers = useMemo<BarDatum[]>(
    () =>
      overview.consumption.top.map((row) => ({
        key: String(row.productId),
        label: row.name,
        value: row.count,
        text: t('report.consumption.times', { count: row.count }),
      })),
    [overview.consumption.top, t],
  );
  const deviceStats = useMemo<StatItem[]>(
    () => [
      { key: 'total', label: t('report.devices.title'), value: t('report.devices.pieces', { count: overview.devices.total }) },
      {
        key: 'soon',
        label: t('common.status.warrantySoon'),
        value: String(overview.devices.warrantySoon),
        tone: overview.devices.warrantySoon > 0 ? 'warn' : undefined,
        onPress: () => openDetail('devices', 'warrantySoon'),
        onPressIn: () => prepareDetail('devices', 'warrantySoon'),
      },
      {
        key: 'expired',
        label: t('common.status.warrantyExpired'),
        value: String(overview.devices.warrantyExpired),
        tone: overview.devices.warrantyExpired > 0 ? 'danger' : undefined,
        onPress: () => openDetail('devices', 'warrantyExpired'),
        onPressIn: () => prepareDetail('devices', 'warrantyExpired'),
      },
    ],
    [overview.devices, openDetail, prepareDetail, t],
  );
  const deviceSegments = useMemo(
    () => [
      { key: 'out', label: t('report.devices.out'), value: overview.devices.out, text: t('report.devices.pieces', { count: overview.devices.out }), tone: 'info' as const },
      { key: 'in', label: t('report.devices.inStock'), value: overview.devices.inStock, text: t('report.devices.pieces', { count: overview.devices.inStock }), tone: 'ok' as const },
    ],
    [overview.devices, t],
  );
  // 选项按当前语言每次生成（useTranslation 让换了语言时重画）
  const periodOptions = PERIOD_KEYS.map((value) => ({ value, label: periodOptionLabel(value) }));

  async function exportTable(kind: ExportKind) {
    // 导出要逐条的数据：点了才读
    setExporting(kind);
    try {
      const today = todayStr();
      const period = periodRange(periodKey);
      const source = await loadReportSource(db, officeFilter, period);
      const officeNameOf = (officeId: number) => source.officeNames.get(officeId) ?? '';
      // 文件名里的办公点：选了某个办公点用它的名字；只有一个办公点时也用它的名字
      const officeLabel =
        officeFilter !== null ? office.officeName(officeFilter) : office.multiple ? null : (office.offices[0]?.name ?? null);
      let table: CsvTable;
      let fileName: string;
      if (kind === 'movements') {
        if (!source.movements.length) {
          Alert.alert(t('report.export.nothing'), t('report.export.nothingInPeriod', { period: period.label }));
          return;
        }
        table = movementTable(source.movements, officeNameOf);
        fileName = reportFileName(t('report.export.fileMovements'), officeLabel, period.label);
      } else if (kind === 'stock') {
        table = stockTable(source.products, source.batches, officeNameOf);
        fileName = reportFileName(t('report.export.fileStock'), officeLabel, today);
      } else {
        table = deviceTable(source.devices, source.accessoriesByDevice, officeNameOf);
        fileName = reportFileName(t('report.export.fileDevices'), officeLabel, today);
      }
      await shareCsv(fileName, toCsv(table.header, table.rows));
    } catch (error) {
      Alert.alert(t('report.export.failed'), error instanceof Error ? errorText(error, fmt.lang) : t('report.export.retry'));
    } finally {
      setExporting(null);
    }
  }

  const periodLabel = loaded ? data.periodLabel : periodRange(periodKey).label;
  const { purchases, consumption, devices, inventory } = overview;

  return (
    // 点柱状图以外的地方收起柱子上弹出的小框
    <ChartTapArea style={styles.screen}>
      <Stack.Screen options={{ title: t('report.title') }} />
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Card>
          {office.multiple ? (
            <View style={styles.group}>
              <Label>{t(`common.terms.${scene}.placeField`)}</Label>
              <ChoiceChips
                options={[{ value: ALL_OFFICES, label: t('common.all') }, ...office.offices.map((item) => ({ value: item.id, label: item.name }))]}
                value={officeFilter ?? ALL_OFFICES}
                onChange={setOfficeChoice}
              />
            </View>
          ) : null}
          <View style={styles.group}>
            <Label>{t('report.period.label')}</Label>
            <ChoiceChips options={periodOptions} value={periodKey} onChange={setPeriodKey} />
          </View>
          <View style={styles.hintRow}>
            <Text style={[styles.hint, styles.hintText]}>{t('report.scopeHint', { period: periodRange(periodKey).label })}</Text>
            {!loaded || slowSwitch ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          </View>
        </Card>

        <Section
          title={t('report.inventory.title')}
          onMore={() => openDetail('products')}
          onMorePressIn={() => prepareDetail('products')}
          moreLabel={t('report.detail.titles.products')}
        >
          {!loaded ? (
            <ChartPlaceholder lines={1} />
          ) : (
            <>
              <StatRow items={inventoryStats} />
              <SegmentBar segments={kindSegments} />
              <Text style={styles.hint}>{t('report.inventory.totalHint', { count: inventory.total })}</Text>
            </>
          )}
        </Section>

        <Section
          title={t('report.purchases.titleWithPeriod', { period: periodLabel })}
          onMore={() => openDetail('purchases')}
          onMorePressIn={() => prepareDetail('purchases')}
          moreLabel={t('report.detail.titles.purchases')}
        >
          {!loaded ? (
            <ChartPlaceholder lines={4} />
          ) : purchases.count === 0 ? (
            <Text style={styles.muted}>{t('report.purchases.none')}</Text>
          ) : (
            <>
              <StatRow items={purchaseStats} />
              {purchases.unpricedCount > 0 ? (
                <Text style={styles.hint}>{t('report.purchases.unpriced', { count: purchases.unpricedCount })}</Text>
              ) : null}
              <ColumnChart
                title={data.columnsTitle}
                columns={purchases.columns}
                measure={PURCHASE_MEASURE}
                seriesLabel={t('report.purchases.series')}
                extraOf={purchaseCountLine}
              />
              {purchases.categories.length ? (
                <>
                  <Text style={styles.subTitle}>{t('report.purchases.byCategory')}</Text>
                  <BarList items={purchases.categories} tone="accent" />
                </>
              ) : null}
            </>
          )}
        </Section>

        <Section
          title={t('report.consumption.titleWithPeriod', { period: periodLabel })}
          onMore={() => openDetail('consumption')}
          onMorePressIn={() => prepareDetail('consumption')}
          moreLabel={t('report.detail.titles.consumption')}
        >
          {!loaded ? (
            <ChartPlaceholder lines={4} />
          ) : consumption.count === 0 ? (
            <Text style={styles.muted}>{t('report.consumption.none')}</Text>
          ) : (
            <>
              <StatRow items={consumptionStats} />
              {consumption.losses.unestimatedCount > 0 ? (
                <Text style={styles.hint}>{t('report.consumption.lossHintUnpriced', { count: consumption.losses.unestimatedCount })}</Text>
              ) : (
                <Text style={styles.hint}>{t('report.consumption.lossHint')}</Text>
              )}
              <Text style={styles.subTitle}>{t('report.consumption.byReason')}</Text>
              <BarList items={consumption.reasons} toneOf={reasonTone} />
              <Text style={styles.subTitle}>{t('report.consumption.topProducts')}</Text>
              <BarList items={topConsumers} tone="info" onPressItem={openProductByKey} />
            </>
          )}
        </Section>

        <Section
          title={t('report.devices.title')}
          onMore={() => openDetail('devices')}
          onMorePressIn={() => prepareDetail('devices')}
          moreLabel={t('report.detail.titles.devices')}
        >
          {!loaded ? (
            <ChartPlaceholder lines={3} />
          ) : devices.total === 0 ? (
            <Text style={styles.muted}>{t('report.devices.none')}</Text>
          ) : (
            <>
              <StatRow items={deviceStats} />
              {home ? null : <SegmentBar segments={deviceSegments} />}
              <Text style={styles.subTitle}>{t('report.devices.byCategory')}</Text>
              <BarList items={devices.categories} tone="accent" />
              {!home && devices.holders.length ? (
                <>
                  <Text style={styles.subTitle}>{t('report.devices.topHolders')}</Text>
                  <BarList items={devices.holders} tone="info" />
                </>
              ) : null}
            </>
          )}
        </Section>

        <SectionTitle title={t('report.export.title')} />
        <Card style={styles.exportCard}>
          <Text style={styles.hint}>{t('report.export.hint')}</Text>
          <Button
            title={t('report.export.movements', { period: periodRange(periodKey).label })}
            icon="list-outline"
            variant="secondary"
            loading={exporting === 'movements'}
            onPress={() => exportTable('movements')}
          />
          <Button
            title={t('report.export.stock')}
            icon="cube-outline"
            variant="secondary"
            loading={exporting === 'stock'}
            onPress={() => exportTable('stock')}
          />
          <Button
            title={t('report.export.devices')}
            icon="laptop-outline"
            variant="secondary"
            loading={exporting === 'devices'}
            onPress={() => exportTable('devices')}
          />
        </Card>
      </ScrollView>
    </ChartTapArea>
  );
}

/** 损耗的原因用提示色 */
function reasonTone(item: BarDatum) {
  return isLossNote(item.key) ? ('warn' as const) : ('accent' as const);
}

/** 一块：标题（右边「更多」进明细）+ 卡片 */
function Section({
  title,
  onMore,
  onMorePressIn,
  moreLabel,
  children,
}: {
  title: string;
  onMore?: () => void;
  /** 手指按下「更多」时（先开始读明细页） */
  onMorePressIn?: () => void;
  moreLabel?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const styles = useReportStyles();
  return (
    <View style={styles.section}>
      <SectionTitle
        title={title}
        right={
          onMore ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={moreLabel ? t('report.moreA11y', { name: moreLabel }) : t('common.actions.more')}
              hitSlop={8}
              onPress={onMore}
              onPressIn={onMorePressIn}
              style={({ pressed }) => [styles.more, pressed && styles.morePressed]}
            >
              <Text style={[styles.moreText, { color: colors.accent }]}>{t('common.actions.more')}</Text>
              <Ionicons name="chevron-forward" size={14} color={colors.accent} />
            </Pressable>
          ) : null
        }
      />
      <Card style={styles.card}>{children}</Card>
    </View>
  );
}

const useReportStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  // 和原来的 Screen 一样：四周留 16、底下留 40，卡片之间隔 16
  content: { padding: 16, paddingBottom: 40, gap: 16 },
  // 标题和卡片之间：SectionTitle 自带 marginBottom -8，和外面的 16 合起来是 8
  section: { gap: 16 },
  card: { gap: 4, paddingVertical: 12 },
  group: { gap: 8 },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hintText: { flex: 1 },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  muted: { fontSize: font.body, color: colors.muted, paddingVertical: 4 },
  subTitle: { fontSize: font.small, fontWeight: '700', color: colors.muted, marginTop: 12, marginBottom: 2 },
  exportCard: { gap: 8 },
  more: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4, paddingVertical: 2, borderRadius: 8 },
  morePressed: { backgroundColor: colors.surfaceSunken },
  moreText: { fontSize: font.small, fontWeight: '700' },
}));
