import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View, type ListRenderItem } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ReminderRow } from '../../components/ReminderRows';
import { SCROLL_TOP_LIST_SPACE, SCROLL_TOP_MARGIN, ScrollTopButton, useScrollTop } from '../../components/ScrollTopButton';
import { Empty, SearchField } from '../../components/ui';
import { useFocusData } from '../../hooks/useFocusData';
import { EARLY_DRAW_MS, useOpenTransition } from '../../hooks/useOpenTransition';
import { useOffice } from '../../hooks/useOffice';
import { useScene } from '../../hooks/useScene';
import { makeStyles } from '../../hooks/useTheme';
import {
  peekReminderGroup,
  readReminderGroup,
  readReminderGroupFirst,
  type ReminderGroupData,
  type ReminderGroupOpen,
  type ReminderItem,
} from '../../lib/reminderGroupOpen';
import { filterReminderItems, isReminderGroup, noMatchTitle, REMINDER_GROUP_TITLES, reminderGroupTitle } from '../../lib/reminderList';
import { prefetchStockDetail } from '../../lib/stockDetailOpen';
import { radius } from '../../theme';

const NO_ITEMS: ReminderItem[] = [];
const EMPTY_DATA: ReminderGroupData = { items: NO_ITEMS, total: 0, complete: true, today: '', showKind: false };

/**
 * 列表打开时先画几行：一屏放得下十来行，多画的打开时白白多花时间（画得越多，页面滑进来越晚），后面的 FlatList 接着分批画
 */
const INITIAL_ROWS = 12;

/**
 * 提醒页某一组的完整列表（提醒页每组只显示前几样）。看的是右上角选的办公点，和提醒页一样。
 * 一组可能几千样：FlatList 只画屏幕上看得见的几行；各行在读数据时算好（lib/reminderGroupOpen），滚动、重画时不再算。
 * 已过期、快到期、库存不足在本机库里只挑这一组（db/reminderGroup）。首页按下这一组的数字块、「查看全部」时就开始读第一段
 * （排好以后的前几十行和整组几样），打开时已经读好就直接画，不先空着；没读好的，挂上后 0.15 秒内读好的直接画，
 * 再晚的等打开动画结束再画（一次画很多行会让动画停住一下）。整组等打开动画结束再接着读（一段一段读，中间照常能滑、能点），
 * 读全了换上整组（前面的行不变，已经画好的不重画）。回到这一页、再次打开时数据没变过就用上次读好的整组，不重读、不重画。
 * 顶上的搜索框和物品列表（保修那一组和设备列表）的搜索规则一样，输入就在整组里过滤（整组还没读全时先转圈，读全了再给结果）；
 * 搜的时候标题写「已过期（3/208）」（搜到几条/一共几条）。
 * 手指一碰到某一行就开始读那样东西的详情（lib/stockDetailOpen）。
 */
export default function ReminderGroupScreen() {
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
  const searching = query.trim() !== '';
  const items = useMemo(() => (loaded ? filterReminderItems(data.items, query) : NO_ITEMS), [loaded, data.items, query]);
  const title = REMINDER_GROUP_TITLES[group];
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

  const header =
    // 这一组本来就是空的就不放搜索框
    loaded && (data.total > 0 || query !== '') ? (
      <View style={pageStyles.header}>
        <SearchField
          placeholder={group === 'warranty' ? '搜索名称、型号、序列号或谁在用' : '搜索名称、分类、位置或条码'}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        {completing && searching ? <ActivityIndicator /> : null}
      </View>
    ) : undefined;

  return (
    <View style={pageStyles.screen}>
      <Stack.Screen
        options={{ title: loaded ? reminderGroupTitle(title, data.total, searching && !completing ? items.length : null) : title }}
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
          ) : (
            <Empty icon="checkmark-circle-outline" title={group === 'warranty' ? '现在没有保修快到期的设备' : `现在没有${title}的`} />
          )
        }
        ListFooterComponent={completing && !searching ? <ActivityIndicator style={pageStyles.more} /> : undefined}
        initialNumToRender={INITIAL_ROWS}
        windowSize={11}
      />
      <ScrollTopButton control={scrollTop} bottom={insets.bottom + SCROLL_TOP_MARGIN} />
    </View>
  );
}

function itemKey(item: ReminderItem): string {
  return item.key;
}

function openItem(item: ReminderItem) {
  if (item.open) router.push({ pathname: item.open.pathname, params: { id: String(item.open.id) } });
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
  // 各行连成一张卡片（ReminderCard 的样子：白底、大圆角、不留内边距）
  rowCard: { backgroundColor: colors.surface, overflow: 'hidden' },
  rowCardFirst: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  // 列表里每行各自排版，高度不是整像素时两行之间会漏出一条 1 像素的底色：后一行往上叠一像素盖住
  rowCardJoined: { marginTop: -StyleSheet.hairlineWidth },
  rowCardLast: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  more: { paddingVertical: 16 },
}));
