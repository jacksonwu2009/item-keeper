import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, View, type ListRenderItem } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../components/Text';

import { CardListRow, useCardListStyles } from '../components/CardList';
import { ListPlaceholder } from '../components/ListPlaceholder';
import { SCROLL_TOP_LIST_SPACE, SCROLL_TOP_MARGIN, ScrollTopButton, useScrollTop } from '../components/ScrollTopButton';
import { ChoiceChips, Empty, SearchField, Segmented } from '../components/ui';
import { loadDetailPage } from '../db/reportOverview';
import { detailBase, detailQueryOf, peekReportDetail, readDetailFirstPage, type DetailOpenParams } from '../lib/reportDetailOpen';
import { getSettings } from '../db/settings';
import { useOffice } from '../hooks/useOffice';
import { EARLY_DRAW_MS, useOpenTransition } from '../hooks/useOpenTransition';
import { useScene } from '../hooks/useScene';
import { makeStyles, useColors } from '../hooks/useTheme';
import { errorText } from '../i18n/serverErrors';
import { currentLanguage } from '../i18n/current';
import { isPeriodKey, type ReportPeriodKey } from '../lib/report';
import {
  DETAIL_PAGE_SIZE,
  detailListsProducts,
  detailRowView,
  detailTitle,
  detailUsesPeriod,
  deviceStatusOptions,
  isDetailKind,
  isDeviceStatus,
  kindLabel,
  searchKeyword,
  type DetailRowView,
  type DeviceStatusFilter,
  type ReportDetailItem,
  type ReportDetailPage,
} from '../lib/reportOverview';
import type { StockKind } from '../lib/stock';
import { font, radius } from '../theme';

/** 搜索框停止输入多久后才查 */
const SEARCH_DEBOUNCE_MS = 300;
/** 每行固定高度（两行字），列表用 getItemLayout 直接算位置 */
const ROW_HEIGHT = 64;
/** 列表上边留的空（和单据页一样四周留 16），getItemLayout 算位置时要加上 */
const LIST_PADDING = 16;
/** 第一次读的时候列表位置放几行灰条 */
const PLACEHOLDER_ROWS = 6;

type KindFilter = 'all' | StockKind;

/** 已经取到的几页：key 是查询条件，换了条件就整个换掉 */
type Loaded = {
  key: string;
  rows: DetailRowView[];
  nextOffset: number | null;
  total: number | null;
};

const EMPTY: Loaded = { key: '', rows: [], nextOffset: null, total: null };

function openRow(row: DetailRowView) {
  if (row.productId !== null) router.push({ pathname: '/stock/[id]', params: { id: String(row.productId) } });
  else if (row.deviceId !== null) router.push({ pathname: '/device/[id]', params: { id: String(row.deviceId) } });
}

function rowKey(row: DetailRowView): string {
  return row.key;
}

/**
 * 每行占 ROW_HEIGHT：除第一行外，行上面有一条细分隔线，整行又往上叠了一条细线的高度（rowCardJoined），一加一减正好抵掉
 */
function rowLayout(_: ArrayLike<DetailRowView> | null | undefined, index: number) {
  return { length: ROW_HEIGHT, offset: LIST_PADDING + ROW_HEIGHT * index, index };
}

/**
 * 报表明细：从首页各块的「更多」（或点大数字）进来，kind 决定列什么；办公点、时间段照首页带过来的。
 * 一页 40 条，滑到底再取下一页（列表只画看得见的几行）；上面固定一排筛选：大类、分类（设备是类别和借出、保修状态），
 * 搜索框停止输入 300 毫秒后才查。
 * 第一页：报表首页手指按下「更多」、大数字时就开始读（lib/reportDetailOpen），打开时已经读好就直接画，不放灰色占位；
 * 没读好的一打开就读库：挂上后 0.15 秒内读好的直接画（EARLY_DRAW_MS），再晚的等打开动画结束才把第一页画出来，先显示筛选和占位。换筛选、再次打开同样条件时数据没变过就用上次读好的（lib/pageReads）。
 */
export default function ReportDetailScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const styles = useDetailStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const { scene } = useScene();
  // 家庭场景：设备不写借出
  const lending = scene !== 'home';
  const params = useLocalSearchParams<{ kind?: string; office?: string; period?: string; status?: string }>();
  const kind = isDetailKind(params.kind) ? params.kind : 'products';
  const periodKey: ReportPeriodKey = isPeriodKey(params.period) ? params.period : 'thisMonth';
  const officeNumber = params.office ? Number(params.office) : NaN;
  const officeId = Number.isFinite(officeNumber) && officeNumber > 0 ? officeNumber : null;
  const products = detailListsProducts(kind);
  const { afterOpen } = useOpenTransition();
  // 明细滑过两屏后右下角出现「回到顶部」（筛选在列表上面，不跟着滚）
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<DetailRowView>>(null);
  const scrollTop = useScrollTop(listRef);
  const initialStatus: DeviceStatusFilter = isDeviceStatus(params.status) ? params.status : 'all';
  // 报表首页按下时已经读好的第一页（数据没变过）：直接当第一帧画。只在打开时看一次
  const [opening] = useState(() => {
    const open: DetailOpenParams = { kind, officeId, periodKey, deviceStatus: initialStatus };
    return { open, read: peekReportDetail(db, open) };
  });
  const ready = opening.read;

  // 时间段、今天在打开时定下来，翻页时不变
  const [base] = useState(() => ready?.base ?? detailBase(periodKey));
  const [leadDays, setLeadDays] = useState<number | null>(ready?.leadDays ?? null);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [category, setCategory] = useState('');
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatusFilter>(initialStatus);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchKeyword(text)), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const [categories, setCategories] = useState<string[]>(ready?.page.categories ?? []);
  const stockKind = kindFilter === 'all' ? null : kindFilter;

  const query = useMemo(
    () => (leadDays === null ? null : detailQueryOf(opening.open, base, leadDays, { stockKind, category, search, deviceStatus })),
    [opening.open, base, leadDays, stockKind, category, search, deviceStatus],
  );
  const key = query ? JSON.stringify(query) : '';

  const [data, setData] = useState<Loaded>(() =>
    ready
      ? {
          key: JSON.stringify(ready.query),
          rows: ready.page.items.map((item) => detailRowView(kind, item, ready.base.today, ready.leadDays, lending)),
          nextOffset: ready.page.nextOffset,
          total: ready.page.total,
        }
      : EMPTY,
  );
  // 列表现在画的是哪一份第一页：读回来的还是这一份（数据没变、同样条件）就不重画
  const shownPage = useRef<ReportDetailPage | null>(ready?.page ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const generation = useRef(0);
  const pendingOffset = useRef<number | null>(null);

  // 设置里的到期前几天（快到期名单要用）：一打开就读，读到了才能查第一页
  useEffect(() => {
    let alive = true;
    getSettings(db)
      .then((settings) => {
        if (alive) setLeadDays(settings.expiryLeadDays);
      })
      .catch(() => {
        if (alive) setLeadDays(7);
      });
    return () => {
      alive = false;
    };
  }, [db]);

  const toRows = useCallback(
    (items: readonly ReportDetailItem[]) => items.map((item) => detailRowView(kind, item, base.today, leadDays ?? 7, lending)),
    [kind, base.today, leadDays, lending],
  );

  // 条件变了：从第一页重取（取到之前列表照旧显示上一次的）。刚打开时马上开始读，打开动画结束后才交给列表去画
  useEffect(() => {
    if (!query) return;
    const current = ++generation.current;
    pendingOffset.current = null;
    afterOpen(readDetailFirstPage(db, query), EARLY_DRAW_MS).then(
      (page) => {
        if (current !== generation.current) return;
        setError(null);
        if (page === shownPage.current) return;
        shownPage.current = page;
        if (page.categories) setCategories(page.categories);
        setData({ key, rows: toRows(page.items), nextOffset: page.nextOffset, total: page.total });
      },
      (reason: unknown) => {
        if (current === generation.current) setError(reason instanceof Error && reason.message ? errorText(reason, currentLanguage()) : t('common.loadFailedRetry'));
      },
    );
  }, [db, query, key, toRows, afterOpen, t]);

  const loadMore = useCallback(() => {
    if (!query || data.key !== key || data.nextOffset === null || pendingOffset.current === data.nextOffset) return;
    const offset = data.nextOffset;
    const current = generation.current;
    pendingOffset.current = offset;
    setLoadingMore(true);
    loadDetailPage(db, query, offset, DETAIL_PAGE_SIZE)
      .then((page) => {
        if (current !== generation.current) return;
        const more = toRows(page.items);
        setData((previous) =>
          previous.key === key && previous.nextOffset === offset
            ? { ...previous, rows: [...previous.rows, ...more], nextOffset: page.nextOffset }
            : previous,
        );
      })
      .catch(() => {
        // 取下一页失败：下次滑到底再试
        if (pendingOffset.current === offset) pendingOffset.current = null;
      })
      .finally(() => {
        if (current === generation.current) setLoadingMore(false);
      });
  }, [db, query, key, data, toRows]);

  // 换了大类：分类选项跟着变，已选的分类清掉
  const chooseKind = useCallback((value: KindFilter) => {
    setKindFilter(value);
    setCategory('');
  }, []);

  // 第一行带上圆角、最后一行带下圆角，各行连成一张卡片；翻页后原来的最后一行重画一次（去掉下圆角）
  const lastIndex = data.rows.length - 1;
  const renderRow = useCallback<ListRenderItem<DetailRowView>>(
    ({ item, index }) => <DetailRow row={item} first={index === 0} last={index === lastIndex} />,
    [lastIndex],
  );

  const firstLoad = data.key === '' && !error;
  const switching = data.key !== '' && data.key !== key;
  const officeText =
    officeId === null ? (office.multiple ? t(`common.terms.${scene}.allPlaces`) : (office.offices[0]?.name ?? '')) : office.officeName(officeId);
  const scope = [officeText, detailUsesPeriod(kind) ? base.label : t('report.detail.now')].filter(Boolean).join(' · ');
  const categoryOptions = useMemo(
    () => [
      { value: '', label: products ? t('report.detail.allCategories') : t('report.detail.allDeviceCategories') },
      ...categories.map((value) => ({ value, label: value })),
    ],
    [categories, products, t],
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: detailTitle(kind) }} />
      <View style={styles.filters}>
        <View style={styles.scopeRow}>
          <Text style={styles.scope} numberOfLines={1}>
            {scope}
          </Text>
          {switching || firstLoad ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : data.total !== null ? (
            <Text style={styles.total}>{t('report.detail.total', { count: data.total })}</Text>
          ) : null}
        </View>
        <SearchField
          placeholder={
            products ? t('report.detail.searchProducts') : lending ? t('report.detail.searchDevices') : t('report.detail.searchDevicesHome')
          }
          value={text}
          onChangeText={setText}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        {products ? (
          <Segmented
            options={[
              { value: 'all' as KindFilter, label: t('common.all') },
              { value: 'food' as KindFilter, label: kindLabel('food') },
              { value: 'daily' as KindFilter, label: kindLabel('daily') },
            ]}
            value={kindFilter}
            onChange={chooseKind}
          />
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <ChoiceChips options={deviceStatusOptions(lending)} value={deviceStatus} onChange={setDeviceStatus} />
          </ScrollView>
        )}
        {categories.length >= 2 || firstLoad ? (
          // 一排，放不下左右滑。第一次还没读到时先放一排只有「全部分类」的选项：分类读到后在右边接着排开，下面的列表不往下挪
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <ChoiceChips options={categoryOptions} value={category} onChange={setCategory} />
          </ScrollView>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
      <FlatList
        ref={listRef}
        onScroll={scrollTop.onScroll}
        style={styles.list}
        contentContainerStyle={[styles.listContent, { paddingBottom: SCROLL_TOP_LIST_SPACE + insets.bottom }]}
        data={data.rows}
        keyExtractor={rowKey}
        renderItem={renderRow}
        getItemLayout={rowLayout}
        onEndReached={loadMore}
        onEndReachedThreshold={1}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={14}
        windowSize={11}
        ListEmptyComponent={
          // 第一次进来还没读到：列表的位置先放几行灰条（行高照明细行）。换条件时照旧留着上一次的列表，只在上面转圈
          firstLoad ? (
            <ListPlaceholder rows={PLACEHOLDER_ROWS} rowHeight={ROW_HEIGHT} />
          ) : switching ? undefined : (
            <Empty icon="search-outline" title={t('report.detail.noMatch')} text={t('report.detail.noMatchHint')} />
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" color={colors.accent} />
            </View>
          ) : data.rows.length > 0 && data.nextOffset === null ? (
            <Text style={styles.end}>{t('report.detail.end')}</Text>
          ) : undefined
        }
      />
      <ScrollTopButton control={scrollTop} bottom={insets.bottom + SCROLL_TOP_MARGIN} />
    </View>
  );
}

/**
 * 明细的一行：标题、下面一行小字、右边数值；整行能点，进物品或设备详情。memo：翻页时已经画好的行不重画。
 * 样子和单据页的行一样：CardListRow（左 16、右 12，右边带箭头），第一行带上圆角、最后一行带下圆角，各行连成一张左右留边的白卡片
 */
const DetailRow = memo(function DetailRow({ row, first, last }: { row: DetailRowView; first: boolean; last: boolean }) {
  const colors = useColors();
  const styles = useDetailStyles();
  const cardListStyles = useCardListStyles();
  const valueColor = row.tone === 'danger' ? colors.danger : row.tone === 'warn' ? colors.warn : row.tone === 'info' ? colors.info : colors.ink;
  return (
    <View style={[styles.rowCard, first ? styles.rowCardFirst : styles.rowCardJoined, last && styles.rowCardLast]}>
      <CardListRow first={first} onPress={() => openRow(row)} chevron style={styles.row}>
        <View style={cardListStyles.main}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {row.title}
          </Text>
          <Text style={styles.rowSubtitle} numberOfLines={1}>
            {row.subtitle}
          </Text>
        </View>
        <Text style={[styles.rowValue, { color: valueColor }]} numberOfLines={1}>
          {row.value}
        </Text>
      </CardListRow>
    </View>
  );
});

const useDetailStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  filters: {
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    backgroundColor: colors.bg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  scopeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 20 },
  scope: { flex: 1, minWidth: 0, fontSize: font.small, color: colors.muted },
  total: { fontSize: font.small, color: colors.muted, fontVariant: ['tabular-nums'] },
  list: { flex: 1 },
  listContent: { padding: LIST_PADDING, paddingBottom: 40 },
  // 各行连成一张卡片（CardList 的样子：白底、大圆角、不留内边距），和单据页一样
  rowCard: { backgroundColor: colors.surface, overflow: 'hidden' },
  rowCardFirst: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  // 列表里每行各自排版，高度不是整像素时两行之间会漏出一条 1 像素的底色：后一行往上叠一像素盖住
  rowCardJoined: { marginTop: -StyleSheet.hairlineWidth },
  rowCardLast: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  // 行高固定（getItemLayout 按它算位置）
  row: { height: ROW_HEIGHT },
  rowTitle: { fontSize: font.body, color: colors.ink },
  rowSubtitle: { fontSize: font.small, color: colors.muted },
  rowValue: { maxWidth: '40%', fontSize: font.body, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'right' },
  footer: { paddingVertical: 16, alignItems: 'center' },
  end: { paddingVertical: 16, textAlign: 'center', fontSize: font.small, color: colors.faint },
  error: { fontSize: font.small, color: colors.danger },
}));
