import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import type { TFunction } from 'i18next';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, SectionList, StyleSheet, View, type SectionListRenderItem } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../../components/Text';
import { CheckListSheet } from '../../components/CheckListSheet';

import { CardList, CardListRow, RowChip, useCardListStyles } from '../../components/CardList';
import { NumberField } from '../../components/NumberField';
import { ScanSearchField } from '../../components/ScanSearchField';
import { SCROLL_TOP_MARGIN, SCROLL_TOP_SIZE, ScrollTopButton, useScrollTop } from '../../components/ScrollTopButton';
import {
  Button,
  Card,
  Chip,
  ChoiceChips,
  Empty,
  GroupCard,
  InfoRow,
  Screen,
  SectionTitle,
  Sheet,
  toneColors,
  type Tone,
} from '../../components/ui';
import { UnitQtyField } from '../../components/UnitQtyField';
import {
  cancelStocktake,
  clearCount,
  findStocktakeItemByCode,
  finishStocktake,
  getStocktakeItem,
  recordCount,
  type Stocktake,
  type StocktakeItem,
} from '../../db/stocktake';
import { useFocusData } from '../../hooks/useFocusData';
import { useOffice } from '../../hooks/useOffice';
import { useScene, useTerms } from '../../hooks/useScene';
import { notifyDataChanged } from '../../lib/dataEvents';
import { todayStr } from '../../lib/dates';
import { formatDateTime, formatNumber } from '../../i18n/format';
import { useFormat } from '../../i18n/locale';
import { errorText } from '../../i18n/serverErrors';
import { shareCsv } from '../../lib/exportCsv';
import { rescheduleReminders } from '../../lib/notifications';
import { formatBreakdown, toBaseQty, type PackUnit } from '../../lib/packs';
import { takeScanResult } from '../../lib/scanHandoff';
import { EMPTY_STOCKTAKE_PAGE, peekStocktakePage, readStocktakePage, type StocktakePage } from '../../lib/stocktakeOpen';
import { formatQty, parseQty } from '../../lib/stock';
import {
  absenceLabel,
  buildStocktakeCsv,
  countDifference,
  countState,
  describeAgainstBook,
  describeDifference,
  describeKinds,
  itemUnit,
  NUMBER_MARK,
  previewFinish,
  STOCKTAKE_KIND_LABEL,
  STOCKTAKE_STATUS_LABEL,
  splitAtNumber,
  summarizeCounts,
  type CountState,
  type ItemFilter,
} from '../../lib/stocktake';
import {
  categoryLabel,
  describeCategories,
  describeLocations,
  describeViewPick,
  filterViewItems,
  groupViewItems,
  hasViewFilter,
  locationKey,
  locationLabel,
  matchesViewFilter,
  NO_VIEW_FILTER,
  parseCategoryKey,
  parseLocationKey,
  viewCategoryGroups,
  viewLocationOptions,
  type ViewFilter,
  type ViewSection,
} from '../../lib/stocktakeScope';
import { makeStyles, useColors } from '../../hooks/useTheme';
import { CONTENT_MAX_WIDTH, font, radius } from '../../theme';

const STATE_TONE: Record<CountState, Tone> = {
  uncounted: 'neutral',
  match: 'ok',
  surplus: 'info',
  deficit: 'danger',
};

const FILTER_VALUES: readonly ItemFilter[] = ['all', 'uncounted', 'different'];

function filterLabel(filter: ItemFilter, t: TFunction): string {
  if (filter === 'all') return t('common.all');
  return filter === 'uncounted' ? t('stocktake.state.uncounted') : t('stocktake.page.filterDifferent');
}

type CountTarget = { itemId: number; unit: string | null };

/** 列表里的一组（按大类，按分类看时按「大类 · 分类」）：SectionList 只画屏幕上看得见的几行，几千项也不卡 */
type ItemSection = ViewSection<StocktakeItem>;

/** 浮在列表底部的「已盘 x / y · 放弃 · 完成盘点」一条占的高度（列表底下留出这么多，最后一行不被挡住） */
const FLOAT_BAR_SPACE = 96;
/** 浮条离底部安全区多远 */
const FLOAT_BAR_BOTTOM = 12;
/** 浮条本身多高（量到之前先按这个算，量到后按实际的） */
const FLOAT_BAR_HEIGHT = 57;
/** 列表底下留的空：浮条，再加上浮条上方的「回到顶部」按钮 */
const LIST_BOTTOM_SPACE = FLOAT_BAR_SPACE + SCROLL_TOP_SIZE + SCROLL_TOP_MARGIN;


export default function StocktakeScreen() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const pageStyles = usePageStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const terms = useTerms();
  const params = useLocalSearchParams<{ id: string }>();
  const stocktakeId = Number(params.id);
  const scanTarget = `stocktake-${stocktakeId}`;
  const [filter, setFilter] = useState<ItemFilter>('all');
  const [keyword, setKeyword] = useState('');
  // 按分类、按位置看：只改列表里显示哪些，不改盘点范围
  const [viewFilter, setViewFilter] = useState<ViewFilter>(NO_VIEW_FILTER);
  const [viewPicker, setViewPicker] = useState<'category' | 'location' | null>(null);
  const insets = useSafeAreaInsets();
  // 滑过两屏后出现「回到顶部」，放在底部浮条上方
  const listRef = useRef<SectionList<StocktakeItem, ItemSection>>(null);
  const scrollTop = useScrollTop(listRef);
  const [floatBarHeight, setFloatBarHeight] = useState(FLOAT_BAR_HEIGHT);
  const [countTarget, setCountTarget] = useState<CountTarget | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 完成或放弃正在进行：确认框连点两次时第二次不再执行 */
  const actionRunning = useRef(false);

  // 盘点列表上碰到这一行时已经读好的（数据没变过）：直接当第一帧画，不先放空白。只在打开时看一次
  const [ready] = useState(() => peekStocktakePage(db, stocktakeId));
  // 读法在 lib/stocktakeOpen：数据没变过就用上次读好的
  const loader = useCallback(() => readStocktakePage(db, stocktakeId), [db, stocktakeId]);
  const [data, reload, loaded, updateData] = useFocusData<StocktakePage>(loader, ready ?? EMPTY_STOCKTAKE_PAGE, ready !== undefined);
  const { stocktake, items, packsByProduct } = data;

  /** 记数、改回未盘以后只重读这一项，换掉列表里的那一项（别的项还是原来的对象，那些行不用重画） */
  const refreshItem = useCallback(
    async (itemId: number) => {
      const fresh = await getStocktakeItem(db, itemId);
      updateData((previous) => ({
        ...previous,
        items: fresh
          ? previous.items.map((item) => (item.id === itemId ? fresh : item))
          : previous.items.filter((item) => item.id !== itemId),
      }));
    },
    [db, updateData],
  );

  const summary = useMemo(() => summarizeCounts(items), [items]);
  const viewing = hasViewFilter(viewFilter);
  // 搜索、筛选、按分类和位置看都在内存里做，不重读；按分类看时按「大类 · 分类」分组
  const sections = useMemo<ItemSection[]>(
    () => groupViewItems(filterViewItems(items, filter, keyword, viewFilter), !!viewFilter.categories?.size),
    [items, filter, keyword, viewFilter],
  );
  // 「筛出 152 样，已盘 37」：只按分类、位置筛出来的（不管「未盘 / 有差异」和搜索）
  const viewTally = useMemo(() => {
    if (!viewing) return null;
    let total = 0;
    let counted = 0;
    for (const item of items) {
      if (!matchesViewFilter(item, viewFilter)) continue;
      total += 1;
      if (item.countedQty !== null) counted += 1;
    }
    return { total, counted };
  }, [items, viewFilter, viewing]);
  const hasProducts = useMemo(() => items.some((item) => item.itemType === 'product'), [items]);
  const hasDevices = useMemo(() => items.some((item) => item.itemType === 'device'), [items]);
  // 面板打开时才数各分类、位置的已盘 / 共几样
  const viewCategories = useMemo(() => (viewPicker === 'category' ? viewCategoryGroups(items) : []), [items, viewPicker]);
  const viewLocations = useMemo(() => (viewPicker === 'location' ? viewLocationOptions(items) : []), [items, viewPicker]);


  const openItem = useCallback((item: StocktakeItem) => {
    setMessage(null);
    if (item.absence) {
      Alert.alert(item.name, t('stocktake.page.absentSkip', { reason: absenceLabel(item.absence) }));
      return;
    }
    setCountTarget({ itemId: item.id, unit: null });
  }, [t]);

  const renderItem = useCallback<SectionListRenderItem<StocktakeItem, ItemSection>>(
    ({ item, index, section }) => (
      <ItemRow item={item} first={index === 0} last={index === section.data.length - 1} onOpen={openItem} />
    ),
    [openItem],
  );

  // 从扫码页回来：找到这一项就打开清点面板
  useFocusEffect(
    useCallback(() => {
      const code = takeScanResult(scanTarget);
      if (!code) return;
      findStocktakeItemByCode(db, stocktakeId, code)
        .then((found) => {
          if (found) setCountTarget({ itemId: found.itemId, unit: found.packUnit });
          else Alert.alert(t('stocktake.page.notInStocktake'), t('stocktake.page.codeNoMatch', { code }));
        })
        .catch(() => undefined);
    }, [db, stocktakeId, scanTarget, t]),
  );

  if (!loaded) return <Stack.Screen options={{ title: t('common.screens.stocktake') }} />;
  if (!stocktake) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('common.screens.stocktake') }} />
        <Empty
          icon="help-circle-outline"
          title={t('stocktake.errors.notFound')}
          text={t('stocktake.page.notFoundHint', { place: terms.placeInline })}
        />
      </Screen>
    );
  }

  const officeLabel = office.multiple ? office.officeName(stocktake.officeId) : null;
  // 范围：地点 · 盘哪些 · 挑的分类 · 挑的位置（以前的盘点单没有后两项，和原来一样）
  const scopeText = [officeLabel, describeKinds(stocktake.kinds), describeCategories(stocktake.categories), describeLocations(stocktake.locations)]
    .filter(Boolean)
    .join(' · ');

  if (stocktake.status !== 'open') {
    return <ResultView stocktake={stocktake} items={items} scopeText={scopeText} officeLabel={officeLabel} />;
  }

  const counting = countTarget ? (items.find((item) => item.id === countTarget.itemId) ?? null) : null;

  async function saveCount(itemId: number, countedQty: number) {
    await recordCount(db, itemId, countedQty);
    setCountTarget(null);
    await refreshItem(itemId);
  }

  /** 完成、放弃都走这里：同一时间只跑一个，跑的时候两个按钮都不能点 */
  async function runAction(action: () => Promise<void>, failTitle: string) {
    if (actionRunning.current) return;
    actionRunning.current = true;
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      Alert.alert(failTitle, caught instanceof Error ? errorText(caught, fmt.lang) : t('common.actions.retryLater'));
      await reload().catch(() => undefined);
    } finally {
      actionRunning.current = false;
      setBusy(false);
    }
  }

  function confirmFinish() {
    if (busy) return;
    if (summary.counted === 0) {
      Alert.alert(t('stocktake.page.nothingCountedTitle'), t('stocktake.page.nothingCountedText'));
      return;
    }
    const preview = previewFinish(items);
    const lines = [
      t('stocktake.page.finishSummary', { surplus: preview.surplus, deficit: preview.deficit, match: preview.match }),
      preview.uncounted > 0 ? t('stocktake.page.finishUncounted', { count: preview.uncounted }) : null,
      preview.absent > 0 ? t('stocktake.page.finishAbsent', { count: preview.absent }) : null,
      preview.deviceDifferences > 0 ? t('stocktake.page.finishDevices', { count: preview.deviceDifferences }) : null,
      t('stocktake.page.finishIrreversible'),
    ].filter(Boolean);
    Alert.alert(t('stocktake.page.finishTitle'), lines.join('\n'), [
      { text: t('common.actions.lookAgain'), style: 'cancel' },
      {
        text: t('common.actions.done'),
        onPress: () =>
          runAction(async () => {
            await finishStocktake(db, stocktakeId);
            rescheduleReminders(db).catch(() => undefined);
            notifyDataChanged();
            await reload();
          }, t('stocktake.page.finishFailed')),
      },
    ]);
  }

  function confirmCancel() {
    if (busy) return;
    Alert.alert(t('stocktake.cancel.title'), t('stocktake.cancel.text'), [
      { text: t('stocktake.cancel.keep'), style: 'cancel' },
      {
        text: t('stocktake.cancel.confirm'),
        style: 'destructive',
        onPress: () =>
          runAction(async () => {
            await cancelStocktake(db, stocktakeId);
            router.back();
          }, t('stocktake.cancel.failed')),
      },
    ]);
  }

  const tallyText = viewTally
    ? splitAtNumber(t('stocktake.page.viewTally', { count: viewTally.total, number: NUMBER_MARK, counted: viewTally.counted }))
    : ['', ''];
  const floatText = splitAtNumber(t('stocktake.page.floatProgress', { number: NUMBER_MARK, total: summary.total }));
  const header = (
    <View style={pageStyles.header}>
      <Card style={pageStyles.summary}>
        <Text style={pageStyles.meta}>
          {scopeText} · {t('stocktake.startedAt', { time: formatDateTime(new Date(stocktake.startedAt), fmt.lang) })}
        </Text>
        <Text style={pageStyles.progress}>
          {t('stocktake.page.progressOf', { counted: summary.counted, total: summary.total })}
        </Text>
        <View style={pageStyles.bar} accessibilityLabel={t('stocktake.page.progressA11y', { counted: summary.counted, total: summary.total })}>
          <View
            style={[
              pageStyles.barFill,
              { width: `${summary.total ? Math.round((summary.counted / summary.total) * 100) : 0}%` },
            ]}
          />
        </View>
        <View style={pageStyles.chips}>
          {summary.surplus > 0 ? <Chip text={t('stocktake.list.surplusCount', { value: summary.surplus })} tone="info" /> : null}
          {summary.deficit > 0 ? <Chip text={t('stocktake.list.deficitCount', { value: summary.deficit })} tone="danger" /> : null}
          {summary.match > 0 ? <Chip text={t('stocktake.list.matchCount', { value: summary.match })} tone="ok" /> : null}
        </View>
        {message ? <Text style={pageStyles.message}>{message}</Text> : null}
      </Card>

      <ChoiceChips
        options={FILTER_VALUES.map((value) => ({ value, label: filterLabel(value, t) }))}
        value={filter}
        onChange={setFilter}
      />
      {items.length > 0 ? (
        <View style={pageStyles.viewRow}>
          <ViewDropdown
            label={t('stocktake.page.categoryPick', {
              value: describeViewPick(
                [...(viewFilter.categories ?? [])].map((key) => {
                  const picked = parseCategoryKey(key);
                  return categoryLabel(picked?.category ?? null, picked?.kind ?? 'food');
                }),
                'stocktake.scope.moreCategories',
              ),
            })}
            active={!!viewFilter.categories}
            onPress={() => setViewPicker('category')}
          />
          {hasProducts ? (
            <ViewDropdown
              label={t('stocktake.page.locationPick', {
                value: describeViewPick([...(viewFilter.locations ?? [])].map(locationLabel), 'stocktake.scope.moreLocations'),
              })}
              active={!!viewFilter.locations}
              onPress={() => setViewPicker('location')}
            />
          ) : null}
        </View>
      ) : null}
      {/* 照鸿蒙版：扫码是搜索框右边的条码图标 */}
      <ScanSearchField
        value={keyword}
        onChangeText={setKeyword}
        placeholder={t('common.searchWithSerial')}
        returnKeyType="search"
        scanLabel={t('stocktake.page.scanFind')}
        onScan={() => {
          setMessage(null);
          router.push({ pathname: '/scan', params: { target: scanTarget } });
        }}
      />

      {viewTally ? (
        <View style={pageStyles.viewLine}>
          <Text style={pageStyles.sub}>
            {tallyText[0]}
            <Text style={pageStyles.viewCount}>{formatNumber(viewTally.total, fmt.lang)}</Text>
            {tallyText[1]}
            {' · '}
          </Text>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setViewFilter(NO_VIEW_FILTER)}>
            <Text style={pageStyles.link}>{t('stocktake.page.clearView')}</Text>
          </Pressable>
        </View>
      ) : null}

      {sections.length === 0 ? (
        <Card>
          <Text style={pageStyles.sub}>
            {filter === 'uncounted' && !keyword && !viewing ? t('stocktake.page.allCounted') : t('stocktake.page.noMatch')}
          </Text>
        </Card>
      ) : null}
    </View>
  );

  return (
    <View style={pageStyles.screen}>
      <Stack.Screen options={{ title: t('common.screens.stocktake') }} />
      {/* 几千项时只画看得见的几行：按分类分组的 SectionList，每行是 memo 的 ItemRow */}
      <SectionList
        ref={listRef}
        onScroll={scrollTop.onScroll}
        style={pageStyles.screen}
        contentContainerStyle={[pageStyles.listContent, { paddingBottom: LIST_BOTTOM_SPACE + insets.bottom }]}
        sections={sections}
        keyExtractor={itemKey}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        ListHeaderComponent={header}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={20}
        windowSize={11}
      />

      {/* 浮在列表上的一条：左边已盘几样，右边放弃、完成（点了照旧弹确认框）。只有进行中的盘点有（完成、放弃的走 ResultView） */}
      <ScrollTopButton control={scrollTop} bottom={insets.bottom + FLOAT_BAR_BOTTOM + floatBarHeight + SCROLL_TOP_MARGIN} />
      <View pointerEvents="box-none" style={[pageStyles.floatWrap, { bottom: insets.bottom + FLOAT_BAR_BOTTOM }]}>
        <View style={pageStyles.floatBar} onLayout={(event) => setFloatBarHeight(event.nativeEvent.layout.height)}>
          <Text style={pageStyles.floatText} numberOfLines={1}>
            {floatText[0]}
            <Text style={pageStyles.floatCount}>{formatNumber(summary.counted, fmt.lang)}</Text>
            {floatText[1]}
          </Text>
          <Button title={t('stocktake.cancel.confirm')} variant="secondary" compact disabled={busy} onPress={confirmCancel} />
          <Button title={t('stocktake.page.finishButton')} icon="checkmark" compact loading={busy} disabled={busy} onPress={confirmFinish} />
        </View>
      </View>

      {viewPicker === 'category' ? (
        <CheckListSheet
          title={t('stocktake.page.byCategory')}
          groups={viewCategories.map((group) => ({
            key: group.kind,
            title: t('stocktake.page.kindProgress', { kind: STOCKTAKE_KIND_LABEL[group.kind], counted: group.counted, total: group.total }),
            options: group.options.map((option) => ({
              key: option.key,
              label: categoryLabel(option.category, group.kind),
              detail: `${option.counted} / ${option.total}`,
            })),
          }))}
          allRow={{
            label: t('common.allCategories'),
            detail: t('stocktake.progress', { counted: summary.counted, total: summary.total }),
          }}
          initial={[...(viewFilter.categories ?? [])]}
          hint={t('stocktake.page.viewHint')}
          confirmTitle={(keys) => {
            const picked = new Set(keys);
            const total = viewCategories.reduce(
              (sum, group) => sum + group.options.reduce((inner, option) => inner + (picked.has(option.key) ? option.total : 0), 0),
              0,
            );
            return keys.length
              ? t('stocktake.start.confirmPicked', { picked: keys.length, count: total })
              : t('stocktake.start.confirmAllCategories', { count: summary.total });
          }}
          onConfirm={(keys) => {
            setViewFilter((current) => ({ ...current, categories: keys.length ? new Set(keys) : null }));
            setViewPicker(null);
          }}
          onClose={() => setViewPicker(null)}
        />
      ) : null}
      {viewPicker === 'location' ? (
        <CheckListSheet
          title={t('stocktake.page.byLocation')}
          searchPlaceholder={viewLocations.length > 8 ? t('stocktake.start.searchLocations') : undefined}
          groups={[
            {
              key: 'locations',
              options: viewLocations.map((option) => ({
                key: locationKey(option.location),
                label: locationLabel(option.location),
                detail: `${option.counted} / ${option.total}`,
              })),
            },
          ]}
          allRow={{
            label: t('stocktake.page.allLocations'),
            detail: t('stocktake.progress', { counted: summary.counted, total: summary.total }),
          }}
          initial={[...(viewFilter.locations ?? [])].map(locationKey)}
          hint={hasDevices ? t('stocktake.page.viewHintLocations') : t('stocktake.page.viewHint')}
          confirmTitle={(keys) => {
            const picked = new Set(keys.map(parseLocationKey));
            const total = viewLocations.reduce((sum, option) => sum + (picked.has(option.location) ? option.total : 0), 0);
            return keys.length
              ? t('stocktake.start.confirmPicked', { picked: keys.length, count: total })
              : t('stocktake.start.confirmAllLocations', { count: summary.total });
          }}
          onConfirm={(keys) => {
            setViewFilter((current) => ({ ...current, locations: keys.length ? new Set(keys.map(parseLocationKey)) : null }));
            setViewPicker(null);
          }}
          onClose={() => setViewPicker(null)}
        />
      ) : null}


      {counting ? (
        <CountSheet
          key={`${counting.id}-${countTarget?.unit ?? ''}`}
          item={counting}
          packs={counting.itemType === 'product' ? (packsByProduct.get(counting.itemId) ?? []) : []}
          initialUnit={countTarget?.unit ?? null}
          onClose={() => setCountTarget(null)}
          onSave={async (countedQty) => {
            await saveCount(counting.id, countedQty);
            setMessage(t('stocktake.page.savedCount', { name: counting.name, quantity: formatQty(countedQty), unit: itemUnit(counting) }));
          }}
          onClear={async () => {
            await clearCount(db, counting.id);
            setCountTarget(null);
            await refreshItem(counting.id);
          }}
        />
      ) : null}
    </View>
  );
}

function itemKey(item: StocktakeItem): string {
  return String(item.id);
}

function renderSectionHeader({ section }: { section: ItemSection }) {
  return <SectionHeader title={section.title} />;
}

/** 「分类：零食等 2 类 ▼」：点开按分类、按位置看的面板；选了的浅主色底 */
function ViewDropdown({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const colors = useColors();
  const pageStyles = usePageStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [pageStyles.viewDropdown, active && pageStyles.viewDropdownActive, pressed && pageStyles.viewDropdownPressed]}
    >
      <Text style={[pageStyles.viewDropdownText, active && pageStyles.viewDropdownTextActive]} numberOfLines={1}>
        {label}
      </Text>
      <Ionicons name="caret-down" size={12} color={active ? colors.accent : colors.muted} />
    </Pressable>
  );
}

/** 分组小标题：和原来一样离上面 16、离下面的卡片 8（SectionTitle 自己带上 8、下 -8 的外边距） */
function SectionHeader({ title }: { title: string }) {
  const pageStyles = usePageStyles();
  return (
    <View style={pageStyles.sectionHeader}>
      <SectionTitle title={title} />
    </View>
  );
}

/**
 * 一行：一组里的第一行、最后一行分别带上、下圆角，一组连起来就是原来那张列表卡片（CardList）。
 * memo：记一项只换掉那一项的对象，别的行参数没变不重画；onOpen 是页面里不变的函数，点的时候把这一项传回去。
 */
const ItemRow = memo(function ItemRow({
  item,
  first,
  last,
  onOpen,
}: {
  item: StocktakeItem;
  first: boolean;
  last: boolean;
  onOpen: (item: StocktakeItem) => void;
}) {
  const { t } = useTranslation();
  const pageStyles = usePageStyles();
  const cardListStyles = useCardListStyles();
  const state = countState(item);
  const unit = itemUnit(item);
  // 说明里带上存放位置（照着位置找东西）；设备、没填位置的不写
  const where = item.location ? `${item.location} · ` : '';
  const detail =
    item.countedQty === null
      ? where + t('stocktake.page.bookLine', { quantity: formatQty(item.bookQty), unit })
      : where + t('stocktake.page.countedLine', { book: formatQty(item.expectedQty ?? 0), counted: formatQty(item.countedQty), unit });
  return (
    <View style={[pageStyles.rowCard, first ? pageStyles.rowCardFirst : pageStyles.rowCardJoined, last && pageStyles.rowCardLast]}>
      <CardListRow
        first={first}
        onPress={() => onOpen(item)}
        accessibilityLabel={t('stocktake.page.rowA11y', { name: item.name, detail, difference: describeDifference(item, unit) })}
      >
        <View style={cardListStyles.main}>
          <Text style={pageStyles.rowTitle} numberOfLines={2}>
            {item.name}
          </Text>
          <Text style={item.absence ? pageStyles.note : pageStyles.sub}>
            {item.absence ? absenceLabel(item.absence) : detail}
          </Text>
        </View>
        <RowChip text={describeDifference(item, itemUnit(item))} tone={STATE_TONE[state]} />
      </CardListRow>
    </View>
  );
});

function CountSheet({
  item,
  packs,
  initialUnit,
  onClose,
  onSave,
  onClear,
}: {
  item: StocktakeItem;
  packs: PackUnit[];
  /** 扫的是包装条码时，默认按这个包装单位数 */
  initialUnit: string | null;
  onClose: () => void;
  onSave: (countedQty: number) => Promise<void>;
  onClear: () => Promise<void>;
}) {
  const sheetStyles = useSheetStyles();
  const { t } = useTranslation();
  const fmt = useFormat();
  const { scene, terms } = useScene();
  // 家庭场景设备盘一共有几件，办公场景盘在库
  const home = scene === 'home';
  const isDevice = item.itemType === 'device';
  const [qtyText, setQtyText] = useState(item.countedQty === null || initialUnit ? '' : formatQty(item.countedQty));
  const [entryUnit, setEntryUnit] = useState(initialUnit ?? item.unit);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const qty = parseQty(qtyText);
  const baseQty = qty === null ? null : isDevice ? qty : toBaseQty(qty, entryUnit, item.unit, packs);
  const qtyError =
    baseQty === null
      ? t('stocktake.errors.enterCount')
      : isDevice && !Number.isInteger(baseQty)
        ? t('stocktake.errors.deviceInteger')
        : null;
  const breakdown = formatBreakdown(item.bookQty, item.unit, packs);
  const bookLabel = isDevice ? (home ? t('stocktake.page.totalHome') : t('common.status.inStock')) : t('stocktake.page.book');
  const bookText = breakdown
    ? t('stocktake.page.bookTextBreakdown', { label: bookLabel, quantity: formatQty(item.bookQty), unit: itemUnit(item), breakdown })
    : t('stocktake.page.bookText', { label: bookLabel, quantity: formatQty(item.bookQty), unit: itemUnit(item) });

  async function save(value: number) {
    setBusy(true);
    setSaveError(null);
    try {
      await onSave(value);
    } catch (caught) {
      setSaveError(caught instanceof Error ? errorText(caught, fmt.lang) : t('common.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible title={item.name} onClose={onClose}>
      <Text style={sheetStyles.book}>{bookText}</Text>
      {isDevice ? (
        <NumberField
          label={home ? t('stocktake.page.actualTotalHome') : t('stocktake.page.actualInStock')}
          value={qtyText}
          onChangeText={setQtyText}
          suffix={t('common.deviceUnit')}
          max={99999}
          placeholder={t('stocktake.page.countPlaceholder')}
          error={showErrors ? qtyError : null}
          hint={home ? t('stocktake.page.deviceHintHome') : t('stocktake.page.deviceHint', { place: terms.placeInline })}
          autoFocus
          countButtons
          footer={
            <BookLine
              label={home ? t('stocktake.page.totalHome') : t('common.status.inStock')}
              book={item.bookQty}
              unit={itemUnit(item)}
              counted={baseQty}
              onFill={() => setQtyText(formatQty(item.bookQty))}
            />
          }
        />
      ) : (
        <UnitQtyField
          label={t('stocktake.fields.countedQty')}
          baseUnit={item.unit}
          packs={packs}
          qtyText={qtyText}
          onQtyText={setQtyText}
          unit={entryUnit}
          onUnit={setEntryUnit}
          error={showErrors ? qtyError : null}
          autoFocus
          countButtons
          footer={
            <BookLine
              label={t('stocktake.page.book')}
              book={item.bookQty}
              unit={itemUnit(item)}
              counted={baseQty}
              onFill={() => {
                // 账面数按最小单位：正按箱数的，换回按瓶再填
                setEntryUnit(item.unit);
                setQtyText(formatQty(item.bookQty));
              }}
            />
          }
        />
      )}
      {saveError ? <Text style={sheetStyles.error}>{saveError}</Text> : null}
      <View style={sheetStyles.actions}>
        <Button
          title={t('stocktake.page.sameAsBook')}
          variant="secondary"
          disabled={busy}
          onPress={() => save(item.bookQty)}
          style={sheetStyles.flex}
        />
        <Button
          title={t('common.actions.save')}
          loading={busy}
          style={sheetStyles.flex}
          onPress={() => {
            setShowErrors(true);
            if (qtyError || baseQty === null) return;
            save(baseQty).catch(() => undefined);
          }}
        />
      </View>
      {item.countedQty !== null ? (
        <Button title={t('stocktake.page.uncount')} variant="ghost" compact disabled={busy} onPress={() => onClear().catch(() => undefined)} />
      ) : null}
    </Sheet>
  );
}

/**
 * 输入框下面那一行。还没填：左边「账面 24 瓶」，右边「填入 24」，点了把账面数填进去；
 * 填了：「账面 24 瓶 · 一样」，或者「· 少 2」（红字）「· 多 1」（蓝字），颜色和盘点单上盘亏、盘盈的标签一样。
 * counted、book 都按最小单位（按箱数的已经换算过）。
 */
function BookLine({
  label,
  book,
  unit,
  counted,
  onFill,
}: {
  /** 「账面」，设备是「在库」（家庭场景是「一共」） */
  label: string;
  book: number;
  unit: string;
  counted: number | null;
  onFill: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const sheetStyles = useSheetStyles();
  const against = describeAgainstBook(counted, book);
  const bookText = t('stocktake.page.bookText', { label, quantity: formatQty(book), unit });
  return (
    <View style={sheetStyles.bookLine}>
      <Text style={sheetStyles.bookLineText}>
        {bookText}
        {against.text ? ' · ' : ''}
        {against.text ? (
          <Text style={against.state === 'match' ? null : { color: toneColors(colors, STATE_TONE[against.state]).fg }}>
            {against.text}
          </Text>
        ) : null}
      </Text>
      {against.state === 'uncounted' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('stocktake.page.fillA11y', { label, quantity: formatQty(book), unit })}
          hitSlop={10}
          onPress={onFill}
          style={({ pressed }) => pressed && sheetStyles.fillPressed}
        >
          <Text style={sheetStyles.fill}>{t('stocktake.page.fill', { quantity: formatQty(book) })}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 已完成或已放弃的盘点：只读结果 */
function ResultView({
  stocktake,
  items,
  scopeText,
  officeLabel,
}: {
  stocktake: Stocktake;
  items: StocktakeItem[];
  scopeText: string;
  officeLabel: string | null;
}) {
  const colors = useColors();
  const pageStyles = usePageStyles();
  const cardListStyles = useCardListStyles();
  const { t } = useTranslation();
  const fmt = useFormat();
  const home = useScene().scene === 'home';
  const [exporting, setExporting] = useState(false);
  const summary = summarizeCounts(items);
  const differences = items.filter((item) => {
    const state = countState(item);
    return state === 'surplus' || state === 'deficit';
  });
  // 已删除、移走的设备不算进「要手动处理」
  const deviceDifferences = differences.filter((item) => item.itemType === 'device' && item.present).length;
  const done = stocktake.status === 'done';

  async function exportCsv() {
    setExporting(true);
    try {
      const name = [t('common.screens.stocktake'), officeLabel, todayStr(new Date(stocktake.startedAt))].filter(Boolean).join('-');
      await shareCsv(name, buildStocktakeCsv(items, stocktake.status), t('stocktake.result.shareTitle'));
    } catch (caught) {
      Alert.alert(t('common.export.failed'), caught instanceof Error ? errorText(caught, fmt.lang) : t('common.actions.retryLater'));
    } finally {
      setExporting(false);
    }
  }

  return (
    <View style={pageStyles.screen}>
      <Stack.Screen options={{ title: done ? t('stocktake.result.title') : t('stocktake.result.cancelledTitle') }} />
      <Screen>
        {/* 照鸿蒙版 StocktakeResultView：上面是状态、范围、时间的分组卡片，下面一张卡片放四个大数字和说明 */}
        <GroupCard>
          <Chip text={STOCKTAKE_STATUS_LABEL[stocktake.status]} tone={done ? 'ok' : 'neutral'} />
          <InfoRow label={t('stocktake.result.scope')} value={scopeText} />
          <InfoRow label={t('stocktake.result.started')} value={formatDateTime(new Date(stocktake.startedAt), fmt.lang)} />
          {stocktake.finishedAt ? (
            <InfoRow
              label={done ? t('stocktake.result.finished') : t('stocktake.result.cancelled')}
              value={formatDateTime(new Date(stocktake.finishedAt), fmt.lang)}
            />
          ) : null}
        </GroupCard>
        <Card style={pageStyles.summary}>
          <View style={pageStyles.tiles}>
            <Tile label={t('stocktake.state.surplus')} value={summary.surplus} tone={colors.info} />
            <Tile label={t('stocktake.state.deficit')} value={summary.deficit} tone={colors.danger} />
            <Tile label={t('stocktake.state.match')} value={summary.match} tone={colors.ok} />
            <Tile label={t('stocktake.state.uncounted')} value={summary.uncounted} tone={colors.ink} />
          </View>
          {done ? (
            <Text style={pageStyles.sub}>{t('stocktake.result.adjusted')}</Text>
          ) : (
            <Text style={pageStyles.sub}>{t('stocktake.result.noChange')}</Text>
          )}
          {done && deviceDifferences > 0 ? (
            <Text style={pageStyles.warn}>
              {t(home ? 'stocktake.result.devicesManualHome' : 'stocktake.result.devicesManual', { count: deviceDifferences })}
            </Text>
          ) : null}
        </Card>

        <SectionTitle title={t('stocktake.result.differences', { count: differences.length })} />
        {differences.length === 0 ? (
          <Card>
            <Text style={pageStyles.sub}>{summary.counted > 0 ? t('stocktake.result.allMatched') : t('stocktake.result.noneCounted')}</Text>
          </Card>
        ) : (
          <CardList>
            {differences.map((item, index) => {
              const difference = countDifference(item) ?? 0;
              const adjustedNote =
                item.itemType === 'device'
                  ? item.present
                    ? t('stocktake.result.deviceManual')
                    : t('stocktake.result.deviceGone')
                  : done && item.adjustedQty !== null && item.adjustedQty !== difference
                    ? t('stocktake.result.partialAdjust', { quantity: formatQty(item.adjustedQty) })
                    : done && item.adjustedQty === null
                      ? t('stocktake.result.productGone')
                      : null;
              return (
                <CardListRow key={item.id} first={index === 0} style={pageStyles.differenceRow}>
                  <View style={cardListStyles.main}>
                    <Text style={pageStyles.rowTitle} numberOfLines={2}>
                      {item.name}
                    </Text>
                    <Text style={pageStyles.sub}>
                      {t('stocktake.result.rowDetail', {
                        kind: STOCKTAKE_KIND_LABEL[item.kind],
                        book: formatQty(item.expectedQty ?? 0),
                        counted: formatQty(item.countedQty ?? 0),
                        unit: itemUnit(item),
                      })}
                    </Text>
                    {adjustedNote ? <Text style={pageStyles.note}>{adjustedNote}</Text> : null}
                  </View>
                  <Chip text={describeDifference(item, itemUnit(item))} tone={STATE_TONE[countState(item)]} />
                </CardListRow>
              );
            })}
          </CardList>
        )}

        <Button
          title={t('stocktake.result.exportCsv')}
          icon="share-outline"
          variant="secondary"
          loading={exporting}
          onPress={() => exportCsv()}
        />
      </Screen>
    </View>
  );
}

/** 一个大数字 + 下面的说明（照鸿蒙版 IkBigNumber：不加底色，数字用状态色） */
function Tile({ label, value, tone }: { label: string; value: number; tone: string }) {
  const pageStyles = usePageStyles();
  return (
    <View style={pageStyles.tile}>
      <Text style={[pageStyles.tileValue, { color: tone }]}>{value}</Text>
      <Text style={pageStyles.tileLabel}>{label}</Text>
    </View>
  );
}

// 照鸿蒙版 StocktakePage / StocktakeResultView：清点进度卡片、按分类的列表卡片（行间分隔线左边留 16）、结果页的大数字
const usePageStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  summary: { gap: 8 },
  meta: { fontSize: font.small, color: colors.muted },
  progress: { fontSize: font.title, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceSunken, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  message: { fontSize: font.small, color: colors.ok, fontWeight: '500' },
  // 列表：和原来的 Screen 一样四周留 16；底下留出浮着的那一条的高度（页面里另加手机底部的安全区）；页头里的卡片、筛选、搜索框之间隔 16
  listContent: { padding: 16, paddingBottom: FLOAT_BAR_SPACE },
  header: { gap: 16 },
  // 分组小标题自己带「上 8、下 -8」的外边距（贴近下面的卡片），上下各留 16：离上面 24、离卡片 8，和原来一样
  sectionHeader: { paddingTop: 16, paddingBottom: 16 },
  // 一组的各行连成一张列表卡片（CardList 的样子）：第一行上圆角、最后一行下圆角
  rowCard: { backgroundColor: colors.surface, overflow: 'hidden' },
  rowCardFirst: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  // 列表里每行各自排版，高度不是整像素时两行之间会漏出一条 1 像素的底色：后一行往上叠一像素盖住
  rowCardJoined: { marginTop: -StyleSheet.hairlineWidth },
  rowCardLast: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  rowTitle: { fontSize: font.body, fontWeight: '500', color: colors.ink },
  // 差异行可能多一行说明：顶上对齐，上下多留一点
  differenceRow: { alignItems: 'flex-start', paddingVertical: 12 },
  sub: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
  note: { fontSize: font.small, color: colors.warn },
  warn: { fontSize: font.small, color: colors.warn, lineHeight: 19 },
  // 按分类、按位置看：一行两个下拉，各占一半
  viewRow: { flexDirection: 'row', gap: 8, marginTop: -4 },
  viewDropdown: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.surfaceSunken,
    backgroundColor: colors.surfaceSunken,
  },
  viewDropdownActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  viewDropdownPressed: { opacity: 0.7 },
  viewDropdownText: { flex: 1, minWidth: 0, fontSize: font.small, color: colors.ink },
  viewDropdownTextActive: { color: colors.accent, fontWeight: '600' },
  viewLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: -4, marginBottom: -12, paddingHorizontal: 4 },
  viewCount: { fontWeight: '700', color: colors.ink },
  link: { fontSize: font.small, color: colors.accent, fontWeight: '500', lineHeight: 19 },
  // 浮在列表底部的一条：白色圆角、带阴影，不铺满（左右各留 12，宽屏上最宽同页面内容）；深色时加一圈细边和底色分开
  floatWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 12 },
  floatBar: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingLeft: 16,
    paddingRight: 8,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    shadowColor: colors.shadowSoft,
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  floatText: { flex: 1, minWidth: 0, fontSize: font.small, color: colors.muted, fontVariant: ['tabular-nums'] },
  floatCount: { fontSize: font.heading, fontWeight: '700', color: colors.ink },
  tiles: { flexDirection: 'row' },
  tile: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingVertical: 8 },
  tileValue: { fontSize: font.title, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: font.small, color: colors.muted },
}));

// 清点面板：说明是灰色正文
const useSheetStyles = makeStyles((colors) => ({
  book: { fontSize: font.body, color: colors.muted },
  bookLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  bookLineText: { flexShrink: 1, fontSize: font.small, color: colors.faint, lineHeight: 18 },
  fill: { fontSize: font.small, color: colors.accent, fontWeight: '500', lineHeight: 18 },
  fillPressed: { opacity: 0.5 },
  actions: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
  error: { fontSize: font.small, color: colors.danger },
}));
