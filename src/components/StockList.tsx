import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useScrollToTop } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, ScrollView, View, type ListRenderItem } from 'react-native';
import { Text } from './Text';

import { DEFAULT_SETTINGS, getSettings } from '../db/settings';
import { deleteProduct, listAllPacks, listProducts, type StockProductSummary } from '../db/stock';
import { useFocusData } from '../hooks/useFocusData';
import { categoryLabel, unitLabel } from '../i18n/builtins/stock';
import { useFormat } from '../i18n/locale';
import { usePendingDelete } from '../hooks/usePendingDelete';
import { useOffice } from '../hooks/useOffice';
import { usedCategories } from '../lib/categories';
import { compareZh } from '../lib/collate';
import { todayStr } from '../lib/dates';
import { searchKeyword, stockSearchText } from '../lib/listSearch';
import { formatBreakdown, type PackUnit } from '../lib/packs';
import { rescheduleReminders } from '../lib/notifications';
import { keepWhileUnchanged } from '../lib/sameDataRead';
import { prefetchStockDetail } from '../lib/stockDetailOpen';
import { expiryStatus, isLowStock, type ExpiryStatus } from '../lib/status';
import { displayQty, type StockKind } from '../lib/stock';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font, radius } from '../theme';
import { SCROLL_TOP_LIST_SPACE, SCROLL_TOP_MARGIN, ScrollTopButton, useScrollTop } from './ScrollTopButton';
import { SELECT_MARK_SIZE, SelectMark } from './SelectionBar';
import { stockDeletedText, useStockSelection } from './StockSelection';
import { SwipeRow, UndoBar } from './SwipeRow';
import { Chip, ChoiceChips, Empty, LARGE_TITLE_SCROLL_INSET, ListActions, SearchField, Segmented } from './ui';

type Filter = 'all' | 'attention' | 'low';

/** 列表的一行要显示的：物品、到期状态、是否库存不足、包装折算（「2 箱 3 瓶」） */
type StockRowData = { product: StockProductSummary; expiry: ExpiryStatus | null; low: boolean; breakdown: string | null };

export function StockList({ kind }: { kind: StockKind }) {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const listStyles = useListStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  // 已经在这个标签时再点一下底部标签，列表回到顶部（搜索框、筛选在最上面）
  const listRef = useRef<FlatList<StockRowData>>(null);
  useScrollToTop(listRef);
  // 滑过两屏后右下角出现「回到顶部」（页面底下就是标签栏，按钮在标签栏上方）
  const scrollTop = useScrollTop(listRef);
  const officeFilter = office.filterId;
  const showOffice = office.multiple && officeFilter === null;
  // 切回这个标签时库里数据没变过（日期也没变）就给回上次读到的同一份，不重读、不重画（lib/sameDataRead）；变了照旧重读
  const loader = useMemo(() => {
    const read = keepWhileUnchanged(db, async () => {
      const [products, settings, allPacks] = await Promise.all([
        listProducts(db, kind, officeFilter),
        getSettings(db),
        listAllPacks(db),
      ]);
      const packsByProduct = new Map<number, PackUnit[]>();
      for (const pack of allPacks) {
        const list = packsByProduct.get(pack.productId) ?? [];
        list.push(pack);
        packsByProduct.set(pack.productId, list);
      }
      return { products, settings, packsByProduct };
    });
    // 每行的过期状态按今天算：过了零点要重算，日期也算进条件
    return () => read(todayStr());
  }, [db, kind, officeFilter]);
  const [{ products, settings, packsByProduct }, reload, loaded] = useFocusData(loader, {
    products: [] as StockProductSummary[],
    settings: DEFAULT_SETTINGS,
    packsByProduct: new Map<number, PackUnit[]>(),
  });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  // 分类筛选：'' 是全部分类
  const [categoryFilter, setCategoryFilter] = useState('');
  const deletion = usePendingDelete<number>(
    (id) => deleteProduct(db, id),
    () => {
      rescheduleReminders(db).catch(() => undefined);
      return reload();
    },
  );
  const today = todayStr();
  // 这个列表里实际用到的分类；少于 2 个不显示分类那一排。选的分类已经没有物品用了（改了、删了）就当全部分类
  const categories = useMemo(() => usedCategories(kind, products), [kind, products]);
  const showCategories = categories.length >= 2;
  const activeCategory = showCategories && categories.includes(categoryFilter) ? categoryFilter : '';

  // 每样东西的状态只在数据变了时算；搜索、筛选只是从这些里面挑，挑出来的还是同一批对象，没变的行不用重画
  const decorated = useMemo<StockRowData[]>(
    () =>
      products.map((product) => ({
        product,
        expiry: expiryStatus(product.nearestExpiry, today, product.expiryLeadDays ?? settings.expiryLeadDays),
        low: isLowStock(product.totalQty, product.lowStockThreshold),
        breakdown: formatBreakdown(product.totalQty, product.unit, packsByProduct.get(product.id) ?? [], lang),
      })),
    [products, today, settings.expiryLeadDays, packsByProduct, lang],
  );

  const rows = useMemo(() => {
    const keyword = searchKeyword(query);
    return decorated
      .filter(({ product, expiry, low }) => {
        if (deletion.pending?.keys.includes(product.id)) return false;
        if (keyword && !stockSearchText(product).includes(keyword)) return false;
        if (activeCategory && product.category !== activeCategory) return false;
        if (filter === 'attention') return expiry?.level === 'expired' || expiry?.level === 'soon';
        if (filter === 'low') return low;
        return true;
      })
      .sort((a, b) => {
        // 需要注意的排前面：过期 > 快到期 > 库存不足 > 其他
        const rank = (row: typeof a) =>
          row.expiry?.level === 'expired' ? 0 : row.expiry?.level === 'soon' ? 1 : row.low ? 2 : 3;
        return rank(a) - rank(b) || compareZh(a.product.name, b.product.name);
      });
  }, [decorated, query, filter, activeCategory, deletion.pending]);

  const removeRow = deletion.remove;
  // 多选批量删除：选中了哪些、底部的操作栏（components/StockSelection）
  const selection = useStockSelection({ rows, removeMany: deletion.removeMany });
  const { selected, selecting, hoverSelect, onSelect } = selection;
  const officeName = office.officeName;
  // 手指一碰到某一行就开始读那样东西的详情（lib/stockDetailOpen），点开时多半已经读好
  const openStart = useCallback((id: number) => prefetchStockDetail(db, id), [db]);
  const renderItem = useCallback<ListRenderItem<StockRowData>>(
    ({ item }) => (
      <StockRow
        row={item}
        officeName={showOffice ? officeName(item.product.officeId) : null}
        onDelete={removeRow}
        onOpenStart={openStart}
        selecting={selecting}
        selected={selected.has(item.product.id)}
        hoverSelect={hoverSelect}
        onSelect={onSelect}
      />
    ),
    [showOffice, officeName, removeRow, openStart, selecting, selected, hoverSelect, onSelect],
  );

  const scan = () => router.push({ pathname: '/scan', params: { kind } });
  const addManually = () => router.push({ pathname: '/stock/new', params: { kind } });

  const header = (
    <View style={listStyles.header}>
      <ListActions scanTitle={t('stock.list.scanIn')} onScan={scan} onAdd={addManually} />
      {products.length > 0 ? (
        <>
          <SearchField
            placeholder={kind === 'food' ? t('stock.list.searchFood') : t('stock.list.searchDaily')}
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
            clearButtonMode="while-editing"
          />
          <Segmented
            options={[
              { value: 'all', label: t('stock.list.filterAllTotal', { total: products.length }) },
              { value: 'attention', label: t('stock.list.filterAttention') },
              { value: 'low', label: t('common.status.lowStock') },
            ]}
            value={filter}
            onChange={setFilter}
          />
          {showCategories ? (
            // 一排，放不下左右滑
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <ChoiceChips
                options={[{ value: '', label: t('common.allCategories') }, ...categories.map((value) => ({ value, label: categoryLabel(value, lang) }))]}
                value={activeCategory}
                onChange={setCategoryFilter}
              />
            </ScrollView>
          ) : null}
          <Text style={listStyles.gestureHint}>{selection.hint}</Text>
        </>
      ) : null}
    </View>
  );

  return (
    <View style={listStyles.screen}>
      {/* 列表、回到顶部、撤销条在同一块里：底部操作栏出来时这一块变矮，撤销条跟着上移，不被操作栏盖住 */}
      <View style={listStyles.body}>
        <FlatList
          ref={listRef}
          onScroll={scrollTop.onScroll}
          style={listStyles.list}
          contentContainerStyle={listStyles.content}
          data={rows}
          keyExtractor={rowKey}
          ListHeaderComponent={header}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior={LARGE_TITLE_SCROLL_INSET}
          ItemSeparatorComponent={RowSeparator}
          windowSize={11}
          ListEmptyComponent={
            !loaded ? undefined : products.length === 0 ? (
              <Empty
                icon={kind === 'food' ? 'nutrition-outline' : 'basket-outline'}
                title={kind === 'food' ? t('stock.list.emptyFood') : t('stock.list.emptyDaily')}
                text={
                  kind === 'food'
                    ? t('stock.list.emptyFoodHint')
                    : t('stock.list.emptyDailyHint')
                }
              />
            ) : (
              <Empty icon="search-outline" title={t('common.noResults')} text={t('stock.list.noMatchHint')} />
            )
          }
          renderItem={renderItem}
          // 选中的集合换了，每行都要按新的重画（行是 memo 的，数据没变也要让列表重新给一遍参数）
          extraData={selected}
        />
        <ScrollTopButton control={scrollTop} bottom={SCROLL_TOP_MARGIN} hidden={deletion.pending !== null || selecting} />
        {deletion.pending ? <UndoBar text={stockDeletedText(t, deletion.pending)} onUndo={deletion.undo} /> : null}
      </View>
      {selection.bar}
    </View>
  );
}

function rowKey(row: StockRowData): string {
  return String(row.product.id);
}

/** 行与行之间隔 8：放在模块里，不是每次渲染都新建一个组件（那样每次所有分隔线都要重建） */
function RowSeparator() {
  const listStyles = useListStyles();
  return <View style={listStyles.separator} />;
}

function openProduct(id: number) {
  router.push({ pathname: '/stock/[id]', params: { id: String(id) } });
}

/** 行的左边距（和下面 row 样式的 paddingLeft 一样）：用鼠标时点在「左边距 + 圆圈」以内算点圆圈 */
const ROW_PADDING_LEFT = 16;
/** 圆圈和右边文字的间隔的一半也算点圆圈，好点一些 */
const MARK_HIT_WIDTH = ROW_PADDING_LEFT + SELECT_MARK_SIZE + 8;

/**
 * 列表的一行。memo：数据没变的行（参数还是同一个对象、同样的文字）不重画；
 * 点开是模块里的函数，删除、选中（onSelect）、手指碰到时提前读详情（onOpenStart）是列表里不变的函数，都带着这一行的 id 调。
 *
 * 多选（批量删除，见 hooks/useMultiSelect）：长按一行是进多选并选中它（编辑在底部操作栏和详情页）；
 * - selecting：列表里已经有选中的了。这时点一行是选中或取消、不打开详情，也不能左滑删除；
 * - hoverSelect：用鼠标时。行左边一直留着圆圈的位置，鼠标移上来才显示；点圆圈是选中，点别处照旧打开详情。
 */
const StockRow = memo(function StockRow({
  row: { product, expiry, low, breakdown },
  officeName,
  onDelete,
  onOpenStart,
  selecting,
  selected,
  hoverSelect,
  onSelect,
}: {
  row: StockRowData;
  /** 看全部办公点、又有不止一个办公点时写上是哪个办公点的；否则 null */
  officeName: string | null;
  onDelete: (id: number, name: string) => void;
  onOpenStart: (id: number) => void;
  selecting: boolean;
  selected: boolean;
  hoverSelect: boolean;
  onSelect: (id: number) => void;
}) {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const colors = useColors();
  const listStyles = useListStyles();
  const unit = unitLabel(product.unit, lang);
  const [hovered, setHovered] = useState(false);
  const select = () => onSelect(product.id);
  // 正在多选：点一行是选中或取消；用鼠标时点行照旧打开，点圆圈才是选中
  const tapSelects = selecting && !hoverSelect;
  return (
    <SwipeRow
      accessibilityLabel={t('stock.list.rowA11y', { name: product.name, qty: `${displayQty(product.totalQty, lang)} ${unit}` })}
      onPress={tapSelects ? select : () => openProduct(product.id)}
      onLongPress={selecting ? undefined : select}
      longPressLabel={t('common.select.longPress')}
      leadingPress={hoverSelect ? { width: MARK_HIT_WIDTH, onPress: select } : undefined}
      onHoverChange={hoverSelect ? setHovered : undefined}
      onDelete={selecting ? undefined : () => onDelete(product.id, product.name)}
      onTouchStart={tapSelects ? undefined : () => onOpenStart(product.id)}
      style={[listStyles.row, selected && listStyles.rowSelected]}
      pressedStyle={listStyles.rowPressed}
    >
      {selecting || hoverSelect ? <SelectMark checked={selected} hidden={!selecting && !hovered} /> : null}
      <View style={listStyles.rowMain}>
        <Text style={listStyles.name} numberOfLines={1}>
          {product.name}
        </Text>
        {officeName !== null || product.category || product.spec || product.location ? (
          <Text style={listStyles.meta} numberOfLines={1}>
            {[
              officeName,
              product.category && categoryLabel(product.category, lang),
              product.spec,
              product.location && t('stock.list.storedAt', { location: product.location }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        ) : null}
        {expiry || low ? (
          <View style={listStyles.chips}>
            {expiry && expiry.level !== 'fine' ? <Chip text={expiry.text} tone={expiry.tone} /> : null}
            {expiry && expiry.level === 'fine' ? <Chip text={expiry.text} tone="neutral" /> : null}
            {low ? <Chip text={t('common.status.lowStock')} tone="warn" /> : null}
          </View>
        ) : null}
      </View>
      <View style={listStyles.qtyBox}>
        <Text style={[listStyles.qty, product.totalQty <= 0 && { color: colors.danger }]}>{displayQty(product.totalQty, lang)}</Text>
        <Text style={listStyles.unit}>{unit}</Text>
        {breakdown ? <Text style={listStyles.breakdown}>{breakdown}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </SwipeRow>
  );
});

// 照鸿蒙版 StockTab.ets：每一行是一张白底圆角卡片，左边名称、说明和状态标签，右边大数字和单位
const useListStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  // 列表和浮在它上面的按钮、撤销条；多选的操作栏在它下面
  body: { flex: 1 },
  gestureHint: { fontSize: font.small, color: colors.faint, textAlign: 'center' },
  list: { flex: 1, backgroundColor: colors.bg },
  // 底下留出右下角「回到顶部」按钮的位置，滑到最底时最后一行不被挡住
  content: { padding: 16, paddingBottom: SCROLL_TOP_LIST_SPACE },
  header: { gap: 12, marginBottom: 12 },
  separator: { height: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 72,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingLeft: ROW_PADDING_LEFT,
    paddingRight: 12,
  },
  rowPressed: { backgroundColor: colors.surfaceSunken },
  // 多选时选中的行
  rowSelected: { backgroundColor: colors.accentSoft },
  rowMain: { flex: 1, gap: 4, minWidth: 0 },
  name: { fontSize: font.body + 1, fontWeight: '500', color: colors.ink },
  meta: { fontSize: font.small, color: colors.muted },
  chips: { flexDirection: 'row', gap: 4, flexWrap: 'wrap' },
  qtyBox: { alignItems: 'flex-end', minWidth: 44 },
  qty: { fontSize: font.title, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  unit: { fontSize: font.tiny, color: colors.muted },
  breakdown: { fontSize: font.tiny, color: colors.accent, fontWeight: '500' },
}));
