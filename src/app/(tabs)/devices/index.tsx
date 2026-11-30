import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams, useScrollToTop } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, SectionList, View, type SectionListRenderItem } from 'react-native';
import { Text } from '../../../components/Text';

import { SCROLL_TOP_LIST_SPACE, SCROLL_TOP_MARGIN, ScrollTopButton, useScrollTop, type ScrollableList } from '../../../components/ScrollTopButton';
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
import { usePendingDelete } from '../../../hooks/usePendingDelete';
import { useOffice } from '../../../hooks/useOffice';
import { useScene } from '../../../hooks/useScene';
import { deviceCategoryLabel } from '../../../i18n/builtins/devices';
import { formatDate } from '../../../i18n/format';
import { useFormat } from '../../../i18n/locale';
import { diffDays, todayStr } from '../../../lib/dates';
import { describeConfig } from '../../../lib/devicePresets';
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
  // 等撤销的那台设备在两种视图、顶部统计里都先拿掉
  const pendingId = deletion.pending?.key;
  const devices = useMemo(() => allDevices.filter((device) => device.id !== pendingId), [allDevices, pendingId]);
  const active = useMemo(() => allActive.filter((item) => item.deviceId !== pendingId), [allActive, pendingId]);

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
      />
    ),
    [home, today, showOffice, officeName, separator, removeDevice],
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
                { value: 'all', label: t('devices.list.filterAll') },
                { value: 'warrantySoon', label: t('devices.list.filterWarrantySoon') },
                { value: 'warrantyExpired', label: t('devices.list.filterWarrantyExpired') },
              ]}
              value={filter}
              onChange={setFilter}
            />
          ) : mode === 'device' ? (
            <ChoiceChips
              options={[
                { value: 'all', label: t('devices.list.filterAll') },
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
                  pieces: t('devices.pieces', { count: totalQty }),
                }) + (warrantySoon ? t('devices.list.warrantySoonCount', { count: warrantySoon }) : '')
              : t('devices.list.summary', {
                  kinds: t('devices.list.kinds', { count: devices.length }),
                  pieces: t('devices.pieces', { count: totalQty }),
                  out: t('devices.list.out', { count: totalOut }),
                })}
          </Text>
          {mode === 'device' ? <Text style={deviceStyles.gestureHint}>{t('devices.list.gestureHint')}</Text> : null}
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
      title={mode === 'person' && !keyword ? t('devices.list.nobodyBorrowing') : t('devices.list.noMatch')}
    />
  );

  const undoBar = deletion.pending ? (
    <UndoBar
      text={
        home
          ? t('devices.list.deletedHome', { name: deletion.pending.label })
          : t('devices.list.deleted', { name: deletion.pending.label })
      }
      onUndo={deletion.undo}
    />
  ) : null;
  const scrollTopButton = <ScrollTopButton control={scrollTop} bottom={SCROLL_TOP_MARGIN} hidden={deletion.pending !== null} />;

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
        SectionSeparatorComponent={SectionGap}
        ItemSeparatorComponent={RowGap}
        windowSize={11}
      />
      {scrollTopButton}
      {undoBar}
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
  const pieces = t('devices.pieces', { count: section.data.reduce((sum, item) => sum + item.quantity, 0) });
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

/** 按设备看的一行。memo：参数没变的行不重画；删除是列表里不变的函数，带着这台设备的 id 调 */
const DeviceRow = memo(function DeviceRow({
  item,
  home,
  today,
  officeName,
  holders,
  onDelete,
}: {
  item: DeviceSummary;
  home: boolean;
  today: string;
  /** 看全部办公点、又有不止一个办公点时写上是哪个办公点的；否则 null */
  officeName: string | null;
  /** 使用人（用当前语言的分隔符连好）；没人用时 null */
  holders: string | null;
  onDelete: (id: number, name: string) => void;
}) {
  const colors = useColors();
  const deviceStyles = useDeviceStyles();
  const { t } = useTranslation();
  const { lang } = useFormat();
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
      onPress={() => openDevice(item.id)}
      onLongPress={() => router.push({ pathname: '/device/edit/[id]', params: { id: String(item.id) } })}
      onDelete={() => onDelete(item.id, item.name)}
      style={deviceStyles.row}
      pressedStyle={deviceStyles.rowPressed}
      cornerRadius={radius.lg}
    >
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
    paddingLeft: 16,
    paddingRight: 12,
  },
  // 按使用人那一行右边没有箭头，左右一样留 16
  personRow: { paddingRight: 16 },
  rowPressed: { backgroundColor: colors.surfaceSunken },
  rowMain: { flex: 1, gap: 3, minWidth: 0 },
  name: { fontSize: font.body, fontWeight: '500', color: colors.ink },
  meta: { fontSize: font.small, color: colors.muted },
  holders: { fontSize: font.small, color: colors.info },
  warranty: { marginTop: 2 },
  countBox: { alignItems: 'flex-end', gap: 4 },
  dateBox: { alignItems: 'flex-end', gap: 2 },
  dateText: { fontSize: font.small, color: colors.ink, fontVariant: ['tabular-nums'] },
}));
