import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import type { TFunction } from 'i18next';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View, type ListRenderItem } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CheckListSheet } from '../../components/CheckListSheet';
import { ReminderRow } from '../../components/ReminderRows';
import { ScanSearchField } from '../../components/ScanSearchField';
import { SCROLL_TOP_LIST_SPACE, SCROLL_TOP_MARGIN, ScrollTopButton, useScrollTop } from '../../components/ScrollTopButton';
import { Text } from '../../components/Text';
import { ChoiceChips, Empty } from '../../components/ui';
import { ViewDropdown } from '../../components/ViewDropdown';
import { useFocusData } from '../../hooks/useFocusData';
import { EARLY_DRAW_MS, useOpenTransition } from '../../hooks/useOpenTransition';
import { useOffice } from '../../hooks/useOffice';
import { useScene } from '../../hooks/useScene';
import { makeStyles } from '../../hooks/useTheme';
import { formatNumber } from '../../i18n/format';
import { useFormat } from '../../i18n/locale';
import {
  hasReminderFilter,
  matchesReminderFilter,
  NO_REMINDER_FILTER,
  reminderFilterOptions,
  reminderPlaces,
  type ReminderCategoryOption,
  type ReminderFilter,
} from '../../lib/reminderFilter';
import {
  peekReminderGroup,
  readReminderGroup,
  readReminderGroupFirst,
  type ReminderGroupData,
  type ReminderGroupOpen,
  type ReminderItem,
} from '../../lib/reminderGroupOpen';
import { filterReminderItems, isReminderGroup, noMatchTitle, REMINDER_GROUP_TITLES, reminderGroupTitle, type ReminderGroup } from '../../lib/reminderList';
import { takeScanResult } from '../../lib/scanHandoff';
import { prefetchStockDetail } from '../../lib/stockDetailOpen';
import { NUMBER_MARK, splitAtNumber, STOCKTAKE_KIND_LABEL, STOCKTAKE_KINDS, type StocktakeKind } from '../../lib/stocktake';
import { categoryLabel, describeViewPick, locationKey, locationLabel, parseCategoryKey, parseLocationKey } from '../../lib/stocktakeScope';
import { font, radius } from '../../theme';

const NO_ITEMS: ReminderItem[] = [];
const EMPTY_DATA: ReminderGroupData = { items: NO_ITEMS, total: 0, complete: true, today: '', showKind: false };

/**
 * 列表打开时先画几行：一屏放得下十来行，多画的打开时白白多花时间（画得越多，页面滑进来越晚），后面的 FlatList 接着分批画
 */
const INITIAL_ROWS = 12;

/** 大类切换：「全部」和这一组里有的大类 */
type KindChoice = StocktakeKind | 'all';

/** 这一组本来就是空的时候的提示 */
const EMPTY_GROUP_KEYS = {
  expired: 'reminders.list.emptyExpired',
  expiring: 'reminders.list.emptyExpiring',
  lowStock: 'reminders.list.emptyLowStock',
  warranty: 'reminders.list.emptyWarranty',
} as const satisfies Record<ReminderGroup, string>;

/**
 * 提醒页某一组的完整列表（提醒页每组只显示前几样）。看的是右上角选的办公点，和提醒页一样。
 * 一组可能几千样：FlatList 只画屏幕上看得见的几行；各行在读数据时算好（lib/reminderGroupOpen），滚动、重画时不再算。
 * 已过期、快到期、库存不足在本机库里只挑这一组（db/reminderGroup）。首页按下这一组的数字块、「查看全部」时就开始读第一段
 * （排好以后的前几十行和整组几样），打开时已经读好就直接画，不先空着；没读好的，挂上后 0.15 秒内读好的直接画，
 * 再晚的等打开动画结束再画（一次画很多行会让动画停住一下）。整组等打开动画结束再接着读（一段一段读，中间照常能滑、能点），
 * 读全了换上整组（前面的行不变，已经画好的不重画）。回到这一页、再次打开时数据没变过就用上次读好的整组，不重读、不重画。
 * 顶上的搜索框和物品列表（保修那一组和设备列表）的搜索规则一样，右边的条码图标去扫码，扫到的码填进搜索框。
 * 下面一排大类切换（这一组里有两种以上大类才有），再下面「分类」「位置」两个下拉（同盘点页的按分类看、按存放位置看，多选；
 * 这一组里一样都没填分类 / 位置的就不放那个下拉，保修那一组是设备、没有位置），选项只列这一组里有的、各带几样（lib/reminderFilter）。
 * 筛了以后下面写「筛出 N 样 · 清除筛选」。输入、筛选就在整组里过滤（整组还没读全时先转圈、下拉先置灰，读全了再给结果）；
 * 搜、筛的时候标题写「已过期（3/208）」（搜到几条/一共几条）。
 * 手指一碰到某一行就开始读那样东西的详情（lib/stockDetailOpen）。
 */
export default function ReminderGroupScreen() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const pageStyles = usePageStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const { scene } = useScene();
  const params = useLocalSearchParams<{ group?: string }>();
  const group = isReminderGroup(params.group) ? params.group : 'expired';
  const officeFilter = office.filterId;
  const showOffice = office.multiple && officeFilter === null;
  const homeScene = scene === 'home';
  const open = useMemo<ReminderGroupOpen>(
    () => ({ officeId: officeFilter, group, homeScene, showOffice }),
    [officeFilter, group, homeScene, showOffice],
  );
  // 滑过两屏后右下角出现「回到顶部」
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<ReminderItem>>(null);
  const scrollTop = useScrollTop(listRef);
  const { opened, afterOpen } = useOpenTransition();
  // 首页按下时已经读好的（数据没变过）整组或第一段：直接当第一帧画。只在打开时看一次
  const [ready] = useState(() => peekReminderGroup(db, open));
  // 打开时还没读好：先读第一段（按下时多半已经在读，接着用那一次），整组在下面打开动画结束后才读
  const [first, setFirst] = useState<ReminderGroupData | undefined>(undefined);
  const [openedWith] = useState(open);
  useEffect(() => {
    if (ready !== undefined) return undefined;
    let active = true;
    afterOpen(readReminderGroupFirst(db, openedWith), EARLY_DRAW_MS).then(
      (value) => {
        if (active) setFirst(value);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [ready, db, openedWith, afterOpen]);
  // 整组：数据没变过就用上次读好的（或正在读的）那一份。打开时先等动画结束（这期间画第一段），回到这一页时动画早已结束，不用等
  const loader = useCallback(async () => {
    await opened();
    return readReminderGroup(db, open);
  }, [db, open, opened]);
  const [whole, , wholeLoaded] = useFocusData<ReminderGroupData>(loader, ready ?? EMPTY_DATA, ready !== undefined);
  // 整组还没读到时画第一段（打开时还在读的那一种）
  const showFirst = !wholeLoaded && first !== undefined;
  const data = showFirst ? first : whole;
  const loaded = wholeLoaded || showFirst;
  // 整组还没读全（正在接着读后面的）
  const completing = loaded && !data.complete;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ReminderFilter>(NO_REMINDER_FILTER);
  const [viewPicker, setViewPicker] = useState<'category' | 'location' | null>(null);
  const searching = query.trim() !== '';
  const filtering = hasReminderFilter(filter);
  const narrowed = searching || filtering;
  const items = useMemo(() => {
    if (!loaded) return NO_ITEMS;
    const hits = filterReminderItems(data.items, query);
    return filtering ? hits.filter((item) => matchesReminderFilter(item, filter)) : hits;
  }, [loaded, data.items, query, filter, filtering]);
  const title = REMINDER_GROUP_TITLES[group];

  // 从扫码页回来：扫到的码填进搜索框（搜索规则本来就比条码、序列号）
  const scanTarget = `reminder-group-${group}`;
  useFocusEffect(
    useCallback(() => {
      const code = takeScanResult(scanTarget);
      if (code) setQuery(code);
    }, [scanTarget]),
  );

  // 大类切换：这一组里有两种以上大类才显示（食品、日用品都有，按整组的 showKind）
  const kindChoices = useMemo(
    () =>
      data.showKind
        ? [
            { value: 'all' as KindChoice, label: t('common.all') },
            { value: 'food' as KindChoice, label: STOCKTAKE_KIND_LABEL.food },
            { value: 'daily' as KindChoice, label: STOCKTAKE_KIND_LABEL.daily },
          ]
        : null,
    [data.showKind, t],
  );
  // 两个下拉放不放：按整组（读全以前都先放着、置灰）
  const places = useMemo(() => (data.complete ? reminderPlaces(data.items) : { categories: true, locations: true }), [data.complete, data.items]);
  // 下拉的选项：打开面板时才在整组里按现在的筛选算
  const options = useMemo(
    () => (viewPicker === null ? null : reminderFilterOptions(data.items, filter)),
    [viewPicker, data.items, filter],
  );
  const pickerReady = loaded && data.complete;

  // 第一行、最后一行按过滤后的位置算（圆角、分隔线）
  // 手指一碰到某一行就开始读那样东西的详情（设备详情不提前读）
  const openStart = useCallback((item: ReminderItem) => {
    if (item.open?.pathname === '/stock/[id]') prefetchStockDetail(db, item.open.id);
  }, [db]);
  const renderItem = useCallback<ListRenderItem<ReminderItem>>(
    ({ item, index }) => (
      <ReminderListRow item={item} first={index === 0} last={index === items.length - 1 && !completing} onOpenStart={openStart} />
    ),
    [items.length, completing, openStart],
  );

  const pickKind = useCallback((value: KindChoice) => {
    setFilter((current) => {
      const kind = value === 'all' ? null : value;
      // 换了大类：别的大类下面选的分类不要了（留着会筛空）
      const categories =
        kind === null || !current.categories ? current.categories : new Set([...current.categories].filter((key) => key.startsWith(`${kind}:`)));
      return { ...current, kind, categories: categories?.size ? categories : null };
    });
  }, []);

  // 「筛出 N 样」：数加粗，拆成数前、数后两段
  const filteredText = splitAtNumber(t('reminders.list.filtered', { count: items.length, number: NUMBER_MARK }));
  const header =
    // 这一组本来就是空的就不放搜索框
    loaded && (data.total > 0 || query !== '' || filtering) ? (
      <View style={pageStyles.header}>
        <ScanSearchField
          placeholder={group === 'warranty' ? t('devices.list.searchDevicesHome') : t('reminders.list.search')}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
          clearButtonMode="while-editing"
          scanLabel={t('reminders.list.scanSearch')}
          // 保修那一组是设备：扫码页按设备的码认序列号
          onScan={() =>
            router.push({ pathname: '/scan', params: group === 'warranty' ? { target: scanTarget, mode: 'device' } : { target: scanTarget } })
          }
        />
        {kindChoices ? <ChoiceChips options={kindChoices} value={filter.kind ?? 'all'} onChange={pickKind} /> : null}
        {places.categories || places.locations ? (
          <View style={pageStyles.viewRow}>
            {places.categories ? (
              <ViewDropdown
                label={t('stocktake.page.categoryPick', {
                  value: describeViewPick(
                    [...(filter.categories ?? [])].map((key) => {
                      const picked = parseCategoryKey(key);
                      return categoryLabel(picked?.category ?? null, picked?.kind ?? 'food');
                    }),
                    'stocktake.scope.moreCategories',
                  ),
                })}
                active={!!filter.categories}
                disabled={!pickerReady}
                onPress={() => setViewPicker('category')}
              />
            ) : null}
            {places.locations ? (
              <ViewDropdown
                label={t('stocktake.page.locationPick', {
                  value: describeViewPick([...(filter.locations ?? [])].map(locationLabel), 'stocktake.scope.moreLocations'),
                })}
                active={!!filter.locations}
                disabled={!pickerReady}
                onPress={() => setViewPicker('location')}
              />
            ) : null}
          </View>
        ) : null}
        {filtering && !completing ? (
          <View style={pageStyles.viewLine}>
            <Text style={pageStyles.sub}>
              {filteredText[0]}
              <Text style={pageStyles.viewCount}>{formatNumber(items.length, fmt.lang)}</Text>
              {filteredText[1]}
              {' · '}
            </Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setFilter(NO_REMINDER_FILTER)}>
              <Text style={pageStyles.link}>{t('stocktake.page.clearView')}</Text>
            </Pressable>
          </View>
        ) : null}
        {completing && narrowed ? <ActivityIndicator /> : null}
      </View>
    ) : undefined;

  return (
    <View style={pageStyles.screen}>
      <Stack.Screen
        options={{ title: loaded ? reminderGroupTitle(title, data.total, narrowed && !completing ? items.length : null) : title }}
      />
      <FlatList
        ref={listRef}
        onScroll={scrollTop.onScroll}
        style={pageStyles.screen}
        contentContainerStyle={[pageStyles.listContent, { paddingBottom: SCROLL_TOP_LIST_SPACE + insets.bottom }]}
        data={items}
        keyExtractor={itemKey}
        renderItem={renderItem}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          !loaded || completing ? undefined : searching ? (
            <Empty icon="search-outline" title={noMatchTitle(query)} />
          ) : filtering ? (
            <Empty icon="funnel-outline" title={t('reminders.list.noFilterMatch')} />
          ) : (
            <Empty icon="checkmark-circle-outline" title={t(EMPTY_GROUP_KEYS[group])} />
          )
        }
        ListFooterComponent={completing && !narrowed ? <ActivityIndicator style={pageStyles.more} /> : undefined}
        initialNumToRender={INITIAL_ROWS}
        windowSize={11}
      />
      <ScrollTopButton control={scrollTop} bottom={insets.bottom + SCROLL_TOP_MARGIN} />

      {viewPicker === 'category' && options ? (
        <CheckListSheet
          title={t('stocktake.page.byCategory')}
          groups={categorySections(options.categories, t)}
          allRow={{ label: t('common.allCategories'), detail: t('stocktake.start.itemCount', { count: sumCounts(options.categories) }) }}
          initial={[...(filter.categories ?? [])]}
          confirmTitle={(keys) => {
            const picked = new Set(keys);
            const total = options.categories.reduce((sum, option) => sum + (picked.has(option.key) ? option.count : 0), 0);
            return keys.length
              ? t('stocktake.start.confirmPicked', { picked: keys.length, count: total })
              : t('stocktake.start.confirmAllCategories', { count: sumCounts(options.categories) });
          }}
          onConfirm={(keys) => {
            setFilter((current) => ({ ...current, categories: keys.length ? new Set(keys) : null }));
            setViewPicker(null);
          }}
          onClose={() => setViewPicker(null)}
        />
      ) : null}
      {viewPicker === 'location' && options ? (
        <CheckListSheet
          title={t('stocktake.page.byLocation')}
          searchPlaceholder={options.locations.length > 8 ? t('stocktake.start.searchLocations') : undefined}
          groups={[
            {
              key: 'locations',
              options: options.locations.map((option) => ({
                key: locationKey(option.location),
                label: locationLabel(option.location),
                detail: t('stocktake.start.itemCount', { count: option.count }),
              })),
            },
          ]}
          allRow={{ label: t('stocktake.page.allLocations'), detail: t('stocktake.start.itemCount', { count: sumCounts(options.locations) }) }}
          initial={[...(filter.locations ?? [])].map(locationKey)}
          confirmTitle={(keys) => {
            const picked = new Set(keys.map(parseLocationKey));
            const total = options.locations.reduce((sum, option) => sum + (picked.has(option.location) ? option.count : 0), 0);
            return keys.length
              ? t('stocktake.start.confirmPicked', { picked: keys.length, count: total })
              : t('stocktake.start.confirmAllLocations', { count: sumCounts(options.locations) });
          }}
          onConfirm={(keys) => {
            setFilter((current) => ({ ...current, locations: keys.length ? new Set(keys.map(parseLocationKey)) : null }));
            setViewPicker(null);
          }}
          onClose={() => setViewPicker(null)}
        />
      ) : null}
    </View>
  );
}

function itemKey(item: ReminderItem): string {
  return item.key;
}

function openItem(item: ReminderItem) {
  if (item.open) router.push({ pathname: item.open.pathname, params: { id: String(item.open.id) } });
}

/** 选项里一共几样（「全部分类」「全部位置」那一行） */
function sumCounts(options: readonly { count: number }[]): number {
  return options.reduce((sum, option) => sum + option.count, 0);
}

/** 分类面板按大类分开（同盘点页）；只有一个大类时不写大类的小标题 */
function categorySections(categories: readonly ReminderCategoryOption[], t: TFunction) {
  const sections = STOCKTAKE_KINDS.map((kind) => ({
    key: kind,
    title: STOCKTAKE_KIND_LABEL[kind] as string | undefined,
    options: categories
      .filter((option) => option.kind === kind)
      .map((option) => ({
        key: option.key,
        label: categoryLabel(option.category, option.kind),
        detail: t('stocktake.start.itemCount', { count: option.count }),
      })),
  })).filter((section) => section.options.length > 0);
  return sections.length > 1 ? sections : sections.map((section) => ({ ...section, title: undefined }));
}

/**
 * 一行：第一行（first）带上圆角、最后一行（last）带下圆角，一组连起来就是原来那张白卡片（ReminderCard）；分隔线由 ReminderRow 画（第一行不画）。
 * memo：重新读数据、搜索前已经画好的行（还是同一个对象、位置没变）不重画。onOpenStart：手指一碰到这一行就调（提前读详情）
 */
const ReminderListRow = memo(function ReminderListRow({
  item,
  first,
  last,
  onOpenStart,
}: {
  item: ReminderItem;
  first: boolean;
  last: boolean;
  onOpenStart: (item: ReminderItem) => void;
}) {
  const pageStyles = usePageStyles();
  return (
    <View style={[pageStyles.rowCard, first ? pageStyles.rowCardFirst : pageStyles.rowCardJoined, last && pageStyles.rowCardLast]}>
      <ReminderRow
        first={first}
        title={item.title}
        subtitle={item.subtitle}
        chip={item.chip}
        onPress={() => openItem(item)}
        onTouchStart={() => onOpenStart(item)}
      />
    </View>
  );
});

const usePageStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  // 和原来的 Screen 一样四周留 16、底下留 40
  listContent: { padding: 16, paddingBottom: 40 },
  header: { gap: 12, marginBottom: 12 },
  // 按分类、按位置看：一行两个下拉，各占一半（同盘点页）
  viewRow: { flexDirection: 'row', gap: 8 },
  // 「筛出 N 样 · 清除筛选」（同盘点页）
  viewLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', paddingHorizontal: 4 },
  sub: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
  viewCount: { fontWeight: '700', color: colors.ink },
  link: { fontSize: font.small, color: colors.accent, fontWeight: '500', lineHeight: 19 },
  // 各行连成一张卡片（ReminderCard 的样子：白底、大圆角、不留内边距）
  rowCard: { backgroundColor: colors.surface, overflow: 'hidden' },
  rowCardFirst: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  // 列表里每行各自排版，高度不是整像素时两行之间会漏出一条 1 像素的底色：后一行往上叠一像素盖住
  rowCardJoined: { marginTop: -StyleSheet.hairlineWidth },
  rowCardLast: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  more: { paddingVertical: 16 },
}));
