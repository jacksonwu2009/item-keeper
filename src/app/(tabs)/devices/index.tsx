import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams, useScrollToTop } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, SectionList, View, type SectionListRenderItem } from 'react-native';
import { Text } from '../../../components/Text';

import { SCROLL_TOP_LIST_SPACE, SCROLL_TOP_MARGIN, ScrollTopButton, useScrollTop, type ScrollableList } from '../../../components/ScrollTopButton';
import { SELECT_MARK_SIZE, SelectionBar, SelectMark } from '../../../components/SelectionBar';
import { SwipeRow, UndoBar } from '../../../components/SwipeRow';
import { Chip, ChoiceChips, Empty, LARGE_TITLE_SCROLL_INSET, LIST_PRESS_DELAY, ListActions, SearchField, Segmented } from '../../../components/ui';
import {
  deleteDevice,
  HOLDER_SEPARATOR,
  listActiveAssignments,
  listDevices,
  type ActiveAssignment,
  type DeviceSummary,
} from '../../../db/devices';
import { useFocusData } from '../../../hooks/useFocusData';
import { useMultiSelect } from '../../../hooks/useMultiSelect';
import { usePendingDelete } from '../../../hooks/usePendingDelete';
import { useOffice } from '../../../hooks/useOffice';
import { useScene } from '../../../hooks/useScene';
import { deviceCategoryLabel } from '../../../i18n/builtins/devices';
import { formatDate } from '../../../i18n/format';
import { useFormat } from '../../../i18n/locale';
import { diffDays, todayStr } from '../../../lib/dates';
import { describeConfig } from '../../../lib/devicePresets';
import { hasHoverPointer } from '../../../lib/hoverPointer';
import { deviceSearchText, searchKeyword } from '../../../lib/listSearch';
import { rescheduleReminders } from '../../../lib/notifications';
import { keepWhileUnchanged } from '../../../lib/sameDataRead';
import { warrantyStatus } from '../../../lib/warranty';
import { makeStyles, useColors } from '../../../hooks/useTheme';
import { font, radius } from '../../../theme';

type ListMode = 'device' | 'person';
/** 办公场景按借出、在库筛；家庭场景按保修筛 */
type Filter = 'all' | 'out' | 'in' | 'warrantySoon' | 'warrantyExpired';
const HOME_FILTERS: Filter[] = ['all', 'warrantySoon', 'warrantyExpired'];
const OFFICE_FILTERS: Filter[] = ['all', 'out', 'in'];

type DeviceSection = { title: string; data: DeviceSummary[] };
type PersonSection = { title: string; data: ActiveAssignment[] };

export default function DevicesScreen() {
  const deviceStyles = useDeviceStyles();
  const { t } = useTranslation();
  const { lang } = useFormat();
  const db = useSQLiteContext();
  const office = useOffice();
  // 已经在这个标签时再点一下底部标签，列表回到顶部。按设备看、按人看是两个列表，同一时间只显示一个，滚正在显示的那个
  const deviceListRef = useRef<SectionList<DeviceSummary, DeviceSection>>(null);
  const personListRef = useRef<SectionList<ActiveAssignment, PersonSection>>(null);
  const scrollTarget = useRef({
    scrollToTop: () => {
      const list = deviceListRef.current ?? personListRef.current;
      list?.getScrollResponder()?.scrollTo({ y: 0, animated: true });
    },
  });
  useScrollToTop(scrollTarget);
  // 滑过两屏后右下角出现「回到顶部」（页面底下就是标签栏，按钮在标签栏上方）。同样滚正在显示的那个列表
  const shownListRef = useRef<ScrollableList>({
    getScrollResponder: () => (deviceListRef.current ?? personListRef.current)?.getScrollResponder(),
  });
  const scrollTop = useScrollTop(shownListRef);
  const { scene } = useScene();
  // 家庭场景：没有领用、按使用人和借出 / 在库，改成看保修
  const home = scene === 'home';
  const officeFilter = office.filterId;
  const showOffice = office.multiple && officeFilter === null;
  // 切回这个标签时库里数据没变过（日期也没变）就给回上次读到的同一份，不重读、不重画（lib/sameDataRead）；变了照旧重读
  const loader = useMemo(() => {
    const read = keepWhileUnchanged(db, async () => {
      const [devices, active] = await Promise.all([
        listDevices(db, officeFilter),
        listActiveAssignments(db, officeFilter),
      ]);
      return { devices, active };
    });
    // 保修状态、借了几天按今天算：过了零点要重算，日期也算进条件
    return () => read(todayStr());
  }, [db, officeFilter]);
  const [{ devices: allDevices, active: allActive }, reload, loaded] = useFocusData(loader, {
    devices: [] as DeviceSummary[],
    active: [] as ActiveAssignment[],
  });
  const [chosenMode, setMode] = useState<ListMode>('device');
  // 提醒页点「借出设备」过来：切到按使用人看（at 每次不一样，再点一次也会切）
  const params = useLocalSearchParams<{ view?: string; at?: string }>();
  const [handledAt, setHandledAt] = useState<string | undefined>(undefined);
  if (params.view === 'person' && params.at !== handledAt) {
    setHandledAt(params.at);
    setMode('person');
  }
  const [chosenFilter, setFilter] = useState<Filter>('all');
  const mode: ListMode = home ? 'device' : chosenMode;
  // 按设备看、按人看切换后是另一个列表，从顶部开始：先把「回到顶部」收起来
  useEffect(() => scrollTop.reset(), [mode, scrollTop]);
  // 换了场景，另一个场景的筛选就不算了
  const filter: Filter = (home ? HOME_FILTERS : OFFICE_FILTERS).includes(chosenFilter) ? chosenFilter : 'all';
  const [query, setQuery] = useState('');
  const keyword = searchKeyword(query);
  const today = todayStr();

  const deletion = usePendingDelete<number>(
    (id) => deleteDevice(db, id),
    () => {
      // 家庭场景有保修提醒，删掉的设备不再提醒
      rescheduleReminders(db).catch(() => undefined);
      return reload();
    },
  );
  // 等撤销的设备（多选批量删除时不止一台）在两种视图、顶部统计里都先拿掉
  const pendingIds = deletion.pending?.keys;
  const devices = useMemo(() => (pendingIds ? allDevices.filter((device) => !pendingIds.includes(device.id)) : allDevices), [allDevices, pendingIds]);
  const active = useMemo(() => (pendingIds ? allActive.filter((item) => !pendingIds.includes(item.deviceId)) : allActive), [allActive, pendingIds]);

  const deviceSections = useMemo(() => {
    const matched = devices.filter((device) => {
      if (filter === 'out' && device.outQty <= 0) return false;
      if (filter === 'in' && device.quantity - device.outQty <= 0) return false;
      if (filter === 'warrantySoon' && warrantyStatus(device.warrantyUntil, today)?.level !== 'soon') return false;
      if (filter === 'warrantyExpired' && warrantyStatus(device.warrantyUntil, today)?.level !== 'expired') return false;
      // 类别按存的原值和显示的译名都能搜到
      return (
        !keyword ||
        deviceSearchText(device).includes(keyword) ||
        deviceCategoryLabel(device.category, lang).toLowerCase().includes(keyword)
      );
    });
    const groups = new Map<string, DeviceSummary[]>();
    for (const device of matched) {
      const list = groups.get(device.category) ?? [];
      list.push(device);
      groups.set(device.category, list);
    }
    // 分组按存的类别原值，标题显示译名
    return Array.from(groups, ([category, data]) => ({ title: deviceCategoryLabel(category, lang), data }));
  }, [devices, filter, keyword, today, lang]);

  // 多选批量删除（只在「按设备」看时）：有人正在用的设备不能选，要先退还
  const hoverSelect = hasHoverPointer();
  const shownDevices = useMemo(() => deviceSections.flatMap((section) => section.data), [deviceSections]);
  const selectableIds = useMemo(
    () => (mode === 'device' ? shownDevices.filter((device) => device.outQty <= 0).map((device) => device.id) : []),
    [mode, shownDevices],
  );
  const selection = useMultiSelect(selectableIds);
  const selectedIds = selection.selected;
  const selecting = selection.active;
  const selectDevice = selection.toggle;

  function confirmDeleteSelected() {
    const chosen = shownDevices.filter((device) => selectedIds.has(device.id));
    if (chosen.length === 0) return;
    const ids = chosen.map((device) => device.id);
    Alert.alert(
      t('devices.select.confirmTitle', { count: ids.length }),
      home ? t('devices.select.confirmMessageHome') : t('devices.select.confirmMessage'),
      [
        { text: t('common.actions.cancel'), style: 'cancel' },
        {
          text: t('devices.select.deleteButton', { count: ids.length }),
          style: 'destructive',
          onPress: () => {
            deletion.removeMany(ids, ids.length === 1 ? chosen[0].name : '');
            selection.clear();
          },
        },
      ],
    );
  }

  const personSections = useMemo(() => {
    const groups = new Map<string, ActiveAssignment[]>();
    for (const assignment of active) {
      const haystack = [assignment.person, assignment.deviceName, assignment.deviceModel].filter(Boolean).join(' ');
      if (keyword && !haystack.toLowerCase().includes(keyword)) continue;
      const list = groups.get(assignment.person) ?? [];
      list.push(assignment);
      groups.set(assignment.person, list);
    }
    return Array.from(groups, ([title, data]) => ({ title, data }));
  }, [active, keyword]);

  const removeDevice = deletion.remove;
  const officeName = office.officeName;
  const separator = t('format.listSeparator');
  const renderDevice = useCallback<SectionListRenderItem<DeviceSummary, DeviceSection>>(
    ({ item }) => (
      <DeviceRow
        item={item}
        home={home}
        today={today}
        officeName={showOffice ? officeName(item.officeId) : null}
        holders={item.holders ? item.holders.split(HOLDER_SEPARATOR).join(separator) : null}
        onDelete={removeDevice}
        selecting={selecting}
        selected={selectedIds.has(item.id)}
        hoverSelect={hoverSelect}
        onSelect={selectDevice}
      />
    ),
    [home, today, showOffice, officeName, separator, removeDevice, selecting, selectedIds, hoverSelect, selectDevice],
  );
  const renderPerson = useCallback<SectionListRenderItem<ActiveAssignment, PersonSection>>(
    ({ item }) => <PersonRow item={item} today={today} officeName={showOffice ? officeName(item.officeId) : null} />,
    [today, showOffice, officeName],
  );

  const totalOut = active.reduce((sum, assignment) => sum + assignment.quantity, 0);
  const totalQty = devices.reduce((sum, device) => sum + device.quantity, 0);
  const warrantySoon = devices.filter((device) => warrantyStatus(device.warrantyUntil, today)?.level === 'soon').length;

  const header = (
    <View style={deviceStyles.header}>
      <ListActions
        scanTitle={t('devices.list.scanToAdd')}
        onScan={() => router.push({ pathname: '/scan', params: { mode: 'device' } })}
        onAdd={() => router.push('/device/new')}
      />
      {devices.length > 0 ? (
        <>
          {/* 照鸿蒙版的顺序：搜索框、按设备 / 按使用人、筛选，统计数字贴着下面的列表 */}
          <SearchField
            placeholder={
              home
                ? t('devices.list.searchDevicesHome')
                : mode === 'device'
                  ? t('devices.list.searchDevices')
                  : t('devices.list.searchPeople')
            }
            value={query}
            onChangeText={setQuery}
            clearButtonMode="while-editing"
          />
          {home ? null : (
            <Segmented
              options={[
                { value: 'device', label: t('devices.list.byDevice') },
                { value: 'person', label: t('devices.list.byPerson') },
              ]}
              value={mode}
              onChange={setMode}
            />
          )}
          {home ? (
            <ChoiceChips
              options={[
                { value: 'all', label: t('common.all') },
                { value: 'warrantySoon', label: t('common.status.warrantySoon') },
                { value: 'warrantyExpired', label: t('common.status.warrantyExpired') },
              ]}
              value={filter}
              onChange={setFilter}
            />
          ) : mode === 'device' ? (
            <ChoiceChips
              options={[
                { value: 'all', label: t('common.all') },
                { value: 'out', label: t('devices.list.filterOut') },
                { value: 'in', label: t('devices.list.filterIn') },
              ]}
              value={filter}
              onChange={setFilter}
            />
          ) : null}
          <Text style={deviceStyles.summary}>
            {home
              ? t('devices.list.summaryHome', {
                  kinds: t('devices.list.kinds', { count: devices.length }),
                  pieces: t('common.pieces', { count: totalQty }),
                }) + (warrantySoon ? t('devices.list.warrantySoonCount', { count: warrantySoon }) : '')
              : t('devices.list.summary', {
                  kinds: t('devices.list.kinds', { count: devices.length }),
                  pieces: t('common.pieces', { count: totalQty }),
                  out: t('devices.list.out', { count: totalOut }),
                })}
          </Text>
          {mode === 'device' ? (
            <Text style={deviceStyles.gestureHint}>{hoverSelect ? t('devices.list.gestureHintHover') : t('devices.list.gestureHintSelect')}</Text>
          ) : null}
        </>
      ) : null}
    </View>
  );

  const empty = !loaded ? undefined : devices.length === 0 ? (
    <Empty
      icon="laptop-outline"
      title={t('devices.list.emptyTitle')}
      text={home ? t('devices.list.emptyTextHome') : t('devices.list.emptyText')}
    />
  ) : (
    <Empty
      icon={mode === 'person' ? 'people-outline' : 'search-outline'}
      title={mode === 'person' && !keyword ? t('devices.list.nobodyBorrowing') : t('common.noResults')}
    />
  );

  const undoBar = deletion.pending ? (
    <UndoBar
      text={
        deletion.pending.keys.length > 1
          ? home
            ? t('devices.select.deletedHome', { count: deletion.pending.keys.length })
            : t('devices.select.deleted', { count: deletion.pending.keys.length })
          : home
            ? t('devices.list.deletedHome', { name: deletion.pending.label })
            : t('devices.list.deleted', { name: deletion.pending.label })
      }
      onUndo={deletion.undo}
    />
  ) : null;
  const scrollTopButton = <ScrollTopButton control={scrollTop} bottom={SCROLL_TOP_MARGIN} hidden={deletion.pending !== null || selecting} />;
  const onlySelected = selection.count === 1 ? [...selectedIds][0] : null;
  const selectionBar = selecting ? (
    <SelectionBar
      summary={t('devices.select.count', { count: selection.count })}
      selectAllTitle={t('common.select.all')}
      onSelectAll={selection.selectAll}
      onCancel={selection.clear}
      onEdit={
        onlySelected === null
          ? undefined
          : () => {
              selection.clear();
              router.push({ pathname: '/device/edit/[id]', params: { id: String(onlySelected) } });
            }
      }
      deleteTitle={t('devices.select.deleteButton', { count: selection.count })}
      onDelete={confirmDeleteSelected}
    />
  ) : null;

  if (mode === 'person') {
    return (
      <View style={deviceStyles.screen}>
        <SectionList
          ref={personListRef}
          onScroll={scrollTop.onScroll}
          style={deviceStyles.list}
          contentContainerStyle={deviceStyles.content}
          sections={personSections}
          keyExtractor={itemKey}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior={LARGE_TITLE_SCROLL_INSET}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={renderPersonHeader}
          renderItem={renderPerson}
          SectionSeparatorComponent={SectionGap}
          ItemSeparatorComponent={RowGap}
          windowSize={11}
        />
        {scrollTopButton}
        {undoBar}
      </View>
    );
  }

  return (
    <View style={deviceStyles.screen}>
      {/* 列表、回到顶部、撤销条在同一块里：底部操作栏出来时这一块变矮，撤销条跟着上移，不被操作栏盖住 */}
      <View style={deviceStyles.body}>
        <SectionList
          ref={deviceListRef}
          onScroll={scrollTop.onScroll}
          style={deviceStyles.list}
          contentContainerStyle={deviceStyles.content}
          sections={deviceSections}
          keyExtractor={itemKey}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior={LARGE_TITLE_SCROLL_INSET}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={renderDeviceHeader}
          renderItem={renderDevice}
          // 选中的集合换了，每行都要按新的重画
          extraData={selectedIds}
          SectionSeparatorComponent={SectionGap}
          ItemSeparatorComponent={RowGap}
          windowSize={11}
        />
        {scrollTopButton}
        {undoBar}
      </View>
      {selectionBar}
    </View>
  );
}

function itemKey(item: { id: number }): string {
  return String(item.id);
}

// 分组标题、组间距、行间距放在模块里：不是每次渲染都新建组件（那样每次所有分隔都要重建）
function renderDeviceHeader({ section }: { section: DeviceSection }) {
  return <SectionHeader title={section.title} />;
}

function renderPersonHeader({ section }: { section: PersonSection }) {
  return <PersonSectionHeader section={section} />;
}

/** 按使用人看的分组标题：「李雷 · 2 件」 */
function PersonSectionHeader({ section }: { section: PersonSection }) {
  const { t } = useTranslation();
  const pieces = t('common.pieces', { count: section.data.reduce((sum, item) => sum + item.quantity, 0) });
  return <SectionHeader title={t('devices.list.personHeader', { name: section.title, pieces })} />;
}

function SectionHeader({ title }: { title: string }) {
  const deviceStyles = useDeviceStyles();
  return <Text style={deviceStyles.sectionTitle}>{title}</Text>;
}

function SectionGap() {
  const deviceStyles = useDeviceStyles();
  return <View style={deviceStyles.sectionGap} />;
}

function RowGap() {
  const deviceStyles = useDeviceStyles();
  return <View style={deviceStyles.separator} />;
}

function openDevice(id: number) {
  router.push({ pathname: '/device/[id]', params: { id: String(id) } });
}

/** 点在不能选的灰圆圈上：什么都不做 */
function ignorePress() {}

/** 行的左边距（和 row 样式的 paddingLeft 一样）：用鼠标时点在「左边距 + 圆圈」再宽一点以内算点圆圈 */
const ROW_PADDING_LEFT = 16;
const MARK_HIT_WIDTH = ROW_PADDING_LEFT + SELECT_MARK_SIZE + 8;

/**
 * 按设备看的一行。memo：参数没变的行不重画；删除、选中是列表里不变的函数，带着这台设备的 id 调。
 * 多选（批量删除）和物品列表的行一样（components/StockList）：长按是进多选并选中它；
 * 有人正在用的设备不能选（圆圈是灰的，下面写要先退还），长按它还是编辑。
 */
const DeviceRow = memo(function DeviceRow({
  item,
  home,
  today,
  officeName,
  holders,
  onDelete,
  selecting,
  selected,
  hoverSelect,
  onSelect,
}: {
  item: DeviceSummary;
  home: boolean;
  today: string;
  /** 看全部办公点、又有不止一个办公点时写上是哪个办公点的；否则 null */
  officeName: string | null;
  /** 使用人（用当前语言的分隔符连好）；没人用时 null */
  holders: string | null;
  onDelete: (id: number, name: string) => void;
  selecting: boolean;
  selected: boolean;
  hoverSelect: boolean;
  onSelect: (id: number) => void;
}) {
  const colors = useColors();
  const deviceStyles = useDeviceStyles();
  const { t } = useTranslation();
  const { lang } = useFormat();
  const [hovered, setHovered] = useState(false);
  const inUse = item.outQty > 0;
  const canSelect = !inUse;
  const select = () => onSelect(item.id);
  // 正在多选：点一行是选中或取消（不能选的行点了没反应）；用鼠标时点行照旧打开，点圆圈才是选中
  const tapSelects = selecting && !hoverSelect;
  const edit = () => router.push({ pathname: '/device/edit/[id]', params: { id: String(item.id) } });
  const available = item.quantity - item.outQty;
  const warranty = warrantyStatus(item.warrantyUntil, today);
  const config = describeConfig(item);
  return (
    <SwipeRow
      accessibilityLabel={
        home
          ? t('devices.list.rowLabelHome', { name: item.name, total: item.quantity })
          : t('devices.list.rowLabel', { name: item.name, available, total: item.quantity })
      }
      onPress={tapSelects ? (canSelect ? select : () => undefined) : () => openDevice(item.id)}
      onLongPress={selecting ? undefined : canSelect ? select : edit}
      longPressLabel={canSelect ? t('common.select.longPress') : undefined}
      // 圆圈显示着就接住点在圆圈上的那一下：有人在用的（灰圆圈）点了没反应，不当成点这一行去打开详情
      leadingPress={hoverSelect ? { width: MARK_HIT_WIDTH, onPress: canSelect ? select : ignorePress } : undefined}
      onHoverChange={hoverSelect ? setHovered : undefined}
      onDelete={selecting ? undefined : () => onDelete(item.id, item.name)}
      style={[deviceStyles.row, selected && deviceStyles.rowSelected]}
      pressedStyle={deviceStyles.rowPressed}
      cornerRadius={radius.lg}
    >
      {selecting || hoverSelect ? <SelectMark checked={selected} disabled={!canSelect} hidden={!selecting && !hovered} /> : null}
      <View style={deviceStyles.rowMain}>
        <Text style={deviceStyles.name} numberOfLines={1}>
          {item.name}
        </Text>
        {officeName !== null || item.model || item.serialNo || config ? (
          <Text style={deviceStyles.meta} numberOfLines={1}>
            {[officeName, config, item.model, item.serialNo && `SN ${item.serialNo}`].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {holders ? (
          <Text style={deviceStyles.holders} numberOfLines={1}>
            {home ? t('devices.list.holdersHome', { names: holders }) : t('devices.list.holders', { names: holders })}
          </Text>
        ) : null}
        {selecting && inUse ? <Text style={deviceStyles.meta}>{home ? t('devices.select.inUseHome') : t('devices.select.inUse')}</Text> : null}
        {home && item.purchaseDate ? (
          <Text style={deviceStyles.meta} numberOfLines={1}>
            {t('devices.list.purchasedOn', { date: formatDate(item.purchaseDate, 'full', lang) })}
          </Text>
        ) : null}
        {/* 家庭场景保修是重点：没过保的也写保修到哪天 */}
        {warranty && (home || warranty.level !== 'ok') ? (
          <View style={deviceStyles.warranty}>
            <Chip
              text={warranty.text}
              tone={warranty.level === 'expired' ? 'neutral' : warranty.level === 'soon' ? 'warn' : 'ok'}
            />
          </View>
        ) : null}
      </View>
      {home ? (
        item.quantity > 1 ? (
          <View style={deviceStyles.countBox}>
            <Text style={deviceStyles.meta}>{t('devices.list.totalCount', { total: item.quantity })}</Text>
          </View>
        ) : null
      ) : (
        <View style={deviceStyles.countBox}>
          <Chip text={t('devices.list.inStockChip', { available })} tone={available > 0 ? 'ok' : 'neutral'} />
          <Text style={deviceStyles.meta}>{t('devices.list.totalCount', { total: item.quantity })}</Text>
        </View>
      )}
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </SwipeRow>
  );
});

/** 按使用人看的一行（memo：参数没变的行不重画） */
const PersonRow = memo(function PersonRow({
  item,
  today,
  officeName,
}: {
  item: ActiveAssignment;
  today: string;
  officeName: string | null;
}) {
  const deviceStyles = useDeviceStyles();
  const { t } = useTranslation();
  const { lang } = useFormat();
  return (
    <Pressable
      onPress={() => openDevice(item.deviceId)}
      unstable_pressDelay={LIST_PRESS_DELAY}
      style={({ pressed }) => [deviceStyles.row, deviceStyles.personRow, pressed && deviceStyles.rowPressed]}
    >
      <View style={deviceStyles.rowMain}>
        <Text style={deviceStyles.name} numberOfLines={1}>
          {item.deviceName}
          {item.quantity > 1 ? ` ×${item.quantity}` : ''}
        </Text>
        <Text style={deviceStyles.meta} numberOfLines={1}>
          {[officeName, deviceCategoryLabel(item.category, lang), item.deviceModel].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={deviceStyles.dateBox}>
        <Text style={deviceStyles.dateText}>
          {t('devices.assignment.issuedOnDate', { date: formatDate(item.issuedOn, 'full', lang) })}
        </Text>
        <Text style={deviceStyles.meta}>
          {t('devices.assignment.daysUsed', { count: Math.max(0, diffDays(today, item.issuedOn)) })}
        </Text>
      </View>
    </Pressable>
  );
});

// 照鸿蒙版 DevicesTab.ets：每台设备一张白底大圆角卡片，左边名称、配置、使用人，右边「在库」标签和总数；
// 分组标题是卡片外面的灰色小字，离上一组远一点、贴着下面的卡片
const useDeviceStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  // 列表和浮在它上面的按钮、撤销条；多选的操作栏在它下面
  body: { flex: 1 },
  gestureHint: { fontSize: font.small, color: colors.faint, textAlign: 'center' },
  list: { flex: 1, backgroundColor: colors.bg },
  // 底下留出右下角「回到顶部」按钮的位置，滑到最底时最后一行不被挡住
  content: { padding: 16, paddingBottom: SCROLL_TOP_LIST_SPACE },
  header: { gap: 12, marginBottom: 4 },
  summary: { fontSize: font.small, color: colors.muted },
  sectionTitle: { fontSize: font.small, fontWeight: '500', color: colors.muted, paddingHorizontal: 4, paddingTop: 12 },
  sectionGap: { height: 8 },
  separator: { height: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingVertical: 12,
    paddingLeft: ROW_PADDING_LEFT,
    paddingRight: 12,
  },
  // 按使用人那一行右边没有箭头，左右一样留 16
  personRow: { paddingRight: 16 },
  rowPressed: { backgroundColor: colors.surfaceSunken },
  // 多选时选中的行
  rowSelected: { backgroundColor: colors.accentSoft },
  rowMain: { flex: 1, gap: 3, minWidth: 0 },
  name: { fontSize: font.body, fontWeight: '500', color: colors.ink },
  meta: { fontSize: font.small, color: colors.muted },
  holders: { fontSize: font.small, color: colors.info },
  warranty: { marginTop: 2 },
  countBox: { alignItems: 'flex-end', gap: 4 },
  dateBox: { alignItems: 'flex-end', gap: 2 },
  dateText: { fontSize: font.small, color: colors.ink, fontVariant: ['tabular-nums'] },
}));
