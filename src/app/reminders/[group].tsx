import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View, type ListRenderItem } from 'react-native';

import { ReminderRow } from '../../components/ReminderRows';
import { Empty, SearchField } from '../../components/ui';
import { useFocusData } from '../../hooks/useFocusData';
import { useOffice } from '../../hooks/useOffice';
import { useScene } from '../../hooks/useScene';
import { makeStyles } from '../../hooks/useTheme';
import {
  peekReminderGroup,
  readReminderGroup,
  type ReminderGroupData,
  type ReminderGroupOpen,
  type ReminderItem,
} from '../../lib/reminderGroupOpen';
import { filterReminderItems, isReminderGroup, noMatchTitle, REMINDER_GROUP_TITLES, reminderGroupTitle } from '../../lib/reminderList';
import { prefetchStockDetail } from '../../lib/stockDetailOpen';
import { radius } from '../../theme';

const NO_ITEMS: ReminderItem[] = [];
const EMPTY_DATA: ReminderGroupData = { items: NO_ITEMS };

/**
 * 提醒页某一组的完整列表（提醒页每组只显示前几样）。看的是右上角选的办公点，和提醒页一样。
 * 一组可能几百上千样：FlatList 只画屏幕上看得见的几行；各行在读数据时算好（loader 里），滚动、重画时不再算。
 * 顶上的搜索框和物品列表（保修那一组和设备列表）的搜索规则一样，输入就在已读到的这些行里过滤；
 * 搜的时候标题写「已过期（3/208）」（搜到几条/一共几条）。
 * 已过期、快到期、库存不足在本机库里只挑这一组（db/reminderGroup）；首页按下这一组的数字块、「查看全部」时就开始读（lib/reminderGroupOpen），
 * 打开时已经读好就直接画，不先空着；回到这一页、再次打开时数据没变过就用上次读好的，不重读、不重画。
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
  // 首页按下时已经读好的（数据没变过）：直接当第一帧画。只在打开时看一次
  const [ready] = useState(() => peekReminderGroup(db, open));
  // 数据没变过就用上次读好的（或按下时正在读的）那一份
  const loader = useCallback(() => readReminderGroup(db, open), [db, open]);
  const [data, , loaded] = useFocusData<ReminderGroupData>(loader, ready ?? EMPTY_DATA, ready !== undefined);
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
    ({ item, index }) => <ReminderListRow item={item} first={index === 0} last={index === items.length - 1} onOpenStart={openStart} />,
    [items.length, openStart],
  );

  const header =
    // 这一组本来就是空的就不放搜索框
    loaded && (data.items.length > 0 || query !== '') ? (
      <View style={pageStyles.header}>
        <SearchField
          placeholder={group === 'warranty' ? '搜索名称、型号、序列号或谁在用' : '搜索名称、分类、位置或条码'}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>
    ) : undefined;

  return (
    <View style={pageStyles.screen}>
      <Stack.Screen
        options={{ title: loaded ? reminderGroupTitle(title, data.items.length, searching ? items.length : null) : title }}
      />
      <FlatList
        style={pageStyles.screen}
        contentContainerStyle={pageStyles.listContent}
        data={items}
        keyExtractor={itemKey}
        renderItem={renderItem}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          !loaded ? undefined : searching ? (
            <Empty icon="search-outline" title={noMatchTitle(query)} />
          ) : (
            <Empty icon="checkmark-circle-outline" title={group === 'warranty' ? '现在没有保修快到期的设备' : `现在没有${title}的`} />
          )
        }
        initialNumToRender={20}
        windowSize={11}
      />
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
  header: { marginBottom: 12 },
  // 各行连成一张卡片（ReminderCard 的样子：白底、大圆角、不留内边距）
  rowCard: { backgroundColor: colors.surface, overflow: 'hidden' },
  rowCardFirst: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  // 列表里每行各自排版，高度不是整像素时两行之间会漏出一条 1 像素的底色：后一行往上叠一像素盖住
  rowCardJoined: { marginTop: -StyleSheet.hairlineWidth },
  rowCardLast: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
}));
