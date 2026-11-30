import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack } from 'expo-router';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { Text } from '../../components/Text';
import { CheckListSheet } from '../../components/CheckListSheet';

import { CardList, CardListRow, RowChip, useCardListStyles } from '../../components/CardList';
import { Button, Card, ChoiceChips, Empty, Label, MultiChips, Screen, SectionTitle, Sheet } from '../../components/ui';
import { ALL_OFFICES } from '../../db/offices';
import {
  cancelStocktake,
  countStocktakeScope,
  listOpenStocktakes,
  listStocktakes,
  startStocktake,
  type StocktakeListEntry,
} from '../../db/stocktake';
import { useFocusData } from '../../hooks/useFocusData';
import { useOffice } from '../../hooks/useOffice';
import { useScene, useTerms } from '../../hooks/useScene';
import { toDateStr } from '../../lib/dates';
import { officeDisplayName } from '../../i18n/builtins/offices';
import { formatDate, formatNumber } from '../../i18n/format';
import { useFormat } from '../../i18n/locale';
import { errorText } from '../../i18n/serverErrors';
import type { Language } from '../../i18n/languages';
import { prefetchStocktakePage } from '../../lib/stocktakeOpen';
import {
  categoryChoices,
  categoryKey,
  categoryLabel,
  countPicked,
  describeCategories,
  describeLocations,
  describeOpenStocktake,
  describePickedCount,
  locationChoices,
  locationKey,
  locationLabel,
  normalizeCategories,
  normalizeLocations,
  openStocktakeTitle,
  parseCategoryKey,
  parseLocationKey,
  type ScopeGroup,
  type StocktakeCategory,
  type StocktakeLocation,
  type StocktakePicks,
} from '../../lib/stocktakeScope';
import {
  describeKinds,
  STOCKTAKE_KIND_LABEL,
  STOCKTAKE_KINDS,
  NUMBER_MARK,
  splitAtNumber,
  STOCKTAKE_STATUS_LABEL,
  type StocktakeKind,
} from '../../lib/stocktake';
import { makeStyles, useColors } from '../../hooks/useTheme';
import { font, radius } from '../../theme';

/** 数样数超过这么久还没数完，才在「这次要盘」那句后面写「正在数…」；数得快时界面一点不变 */
const COUNTING_HINT_DELAY_MS = 300;

/** 开始盘点面板「这次要盘 N 样（…）」那句的内容 */
type CountLine = { total: number; detail: string };

/** 提示卡出现、收起的过渡时长（毫秒）：面板跟着一点点变高、变矮，不一下跳过去 */
const OPEN_CARD_MS = 250;
/** 开始盘点面板里各项之间的间距（和 Sheet 的 sheetBody 的 gap 一样）；收起的那一块用负的上边距抵掉它 */
const SHEET_GAP = 16;

function openStocktake(id: number) {
  router.push({ pathname: '/stocktake/[id]', params: { id: String(id) } });
}

/** 建好单、选了接着盘那一次：先开始读盘点页要的，再打开（lib/stocktakeOpen） */
function readAndOpenStocktake(db: SQLiteDatabase, id: number) {
  prefetchStocktakePage(db, id);
  openStocktake(id);
}

/** 时间是 ISO（UTC），按手机本地日期显示 */
function localDay(iso: string, lang: Language): string {
  return formatDate(toDateStr(new Date(iso)), 'full', lang);
}

/** 盘点列表：进行中的在最上面，下面是历史。 */
export default function StocktakeListScreen() {
  const { t } = useTranslation();
  const listStyles = useListStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const officeFilter = office.filterId;
  const [starting, setStarting] = useState(false);
  // 开始盘点面板：这个地点各分类、位置有几样（计数 SQL，不读出每一样）
  const loadScope = useCallback((officeId: number) => countStocktakeScope(db, officeId), [db]);
  // 开始盘点面板：所有地点进行中的盘点（给地点标圆点、显示提示卡）
  const loadOpen = useCallback(() => listOpenStocktakes(db), [db]);

  const loader = useCallback(() => listStocktakes(db, officeFilter), [db, officeFilter]);
  const [entries, reload, loaded] = useFocusData(loader, [] as StocktakeListEntry[]);
  const openEntries = entries.filter((entry) => entry.status === 'open');
  const history = entries.filter((entry) => entry.status !== 'open');
  const showOffice = office.multiple && officeFilter === null;

  return (
    <View style={listStyles.screen}>
      <Stack.Screen options={{ title: t('common.screens.stocktake') }} />
      <Screen>
        <Card style={listStyles.intro}>
          <Text style={listStyles.introText}>{t('stocktake.list.intro')}</Text>
          <Button title={t('stocktake.list.start')} icon="clipboard-outline" onPress={() => setStarting(true)} />
        </Card>

        {openEntries.length > 0 ? (
          <>
            <SectionTitle title={t('stocktake.status.open')} />
            <CardList>
              {openEntries.map((entry, index) => (
                <EntryRow key={entry.id} entry={entry} first={index === 0} showOffice={showOffice} />
              ))}
            </CardList>
          </>
        ) : null}

        <SectionTitle title={t('stocktake.list.history')} />
        {loaded && history.length === 0 ? (
          <Empty icon="time-outline" title={t('stocktake.list.empty')} text={t('stocktake.list.emptyHint')} />
        ) : (
          <CardList>
            {history.map((entry, index) => (
              <EntryRow key={entry.id} entry={entry} first={index === 0} showOffice={showOffice} />
            ))}
          </CardList>
        )}
      </Screen>

      {starting ? (
        <StartSheet
          defaultOfficeId={office.currentId === ALL_OFFICES ? office.defaultId : office.currentId}
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            readAndOpenStocktake(db, id);
          }}
          onContinue={(id) => {
            setStarting(false);
            readAndOpenStocktake(db, id);
          }}
          loadScope={loadScope}
          initialOpen={openEntries}
          loadOpen={loadOpen}
          cancelOpen={async (id) => {
            await cancelStocktake(db, id);
            // 面板后面的列表也换掉：那一次从「进行中」挪到「历史」
            reload().catch(() => undefined);
          }}
          start={(officeId, kinds, picks) => startStocktake(db, officeId, kinds, picks)}
        />
      ) : null}
    </View>
  );
}

function EntryRow({ entry, first, showOffice }: { entry: StocktakeListEntry; first: boolean; showOffice: boolean }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const listStyles = useListStyles();
  const cardListStyles = useCardListStyles();
  const terms = useTerms();
  const db = useSQLiteContext();
  const { summary } = entry;
  const subtitle = [
    showOffice ? ((entry.officeName && officeDisplayName(entry.officeName, fmt.lang)) ?? t('stocktake.list.deletedPlace', { place: terms.placeInline })) : null,
    describeKinds(entry.kinds),
    entry.status === 'open'
      ? t('stocktake.progress', { counted: summary.counted, total: summary.total })
      : t('stocktake.list.itemCount', { count: summary.total }),
  ]
    .filter(Boolean)
    .join(' · ');
  // 照鸿蒙版 StocktakeListPage：左边日期和说明，右边状态标签上下排，再一个箭头
  return (
    // 手指一碰到这一行就开始读盘点页要的，页面打开时多半已经读好（lib/stocktakeOpen）
    <CardListRow first={first} onPress={() => openStocktake(entry.id)} onTouchStart={() => prefetchStocktakePage(db, entry.id)} chevron>
      <View style={cardListStyles.main}>
        <Text style={listStyles.rowTitle}>{t('stocktake.startedAt', { time: localDay(entry.startedAt, fmt.lang) })}</Text>
        <Text style={listStyles.rowSub}>{subtitle}</Text>
      </View>
      <View style={listStyles.chips}>
        {entry.status === 'open' ? <RowChip text={t('stocktake.list.continue')} tone="accent" /> : null}
        {entry.status === 'cancelled' ? <RowChip text={STOCKTAKE_STATUS_LABEL.cancelled} tone="neutral" /> : null}
        {entry.status === 'done' && summary.surplus > 0 ? <RowChip text={t('stocktake.list.surplusCount', { value: summary.surplus })} tone="ok" /> : null}
        {entry.status === 'done' && summary.deficit > 0 ? <RowChip text={t('stocktake.list.deficitCount', { value: summary.deficit })} tone="danger" /> : null}
        {entry.status === 'done' && summary.surplus === 0 && summary.deficit === 0 ? (
          <RowChip text={t('stocktake.list.allMatch')} tone="ok" />
        ) : null}
      </View>
    </CardListRow>
  );
}

function StartSheet({
  defaultOfficeId,
  onClose,
  onStarted,
  onContinue,
  loadScope,
  initialOpen,
  loadOpen,
  cancelOpen,
  start,
}: {
  defaultOfficeId: number;
  onClose: () => void;
  onStarted: (id: number) => void;
  onContinue: (id: number) => void;
  /** 这个地点按大类、分类、位置分组的件数（db 的 countStocktakeScope） */
  loadScope: (officeId: number) => Promise<ScopeGroup[]>;
  /** 列表页上已经读到的进行中的盘点：面板一打开就按它显示提示卡，不等 loadOpen */
  initialOpen: StocktakeListEntry[];
  /** 所有地点进行中的盘点（db 的 listOpenStocktakes） */
  loadOpen: () => Promise<StocktakeListEntry[]>;
  /** 放弃那一次（确认框之后调） */
  cancelOpen: (id: number) => Promise<void>;
  start: (officeId: number, kinds: StocktakeKind[], picks: StocktakePicks) => Promise<number>;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const listStyles = useListStyles();
  const office = useOffice();
  const { scene, terms } = useScene();
  const [officeId, setOfficeId] = useState(defaultOfficeId);
  const [kinds, setKinds] = useState<StocktakeKind[]>(['food', 'daily']);
  // 挑的分类、存放位置：不挑为 null（全部）
  const [categories, setCategories] = useState<StocktakeCategory[] | null>(null);
  const [locations, setLocations] = useState<StocktakeLocation[] | null>(null);
  const [picker, setPicker] = useState<'category' | 'location' | null>(null);
  // 最近一次数完的地点和它的分组件数；换了地点、新的还没数完时，这里还是上一个地点的
  const [scope, setScope] = useState<{ officeId: number; groups: ScopeGroup[] | null } | null>(null);
  // 换地点那一刻「这次要盘」那句写的是什么：新地点数完之前照旧显示它，数完直接换成新的
  const [heldLine, setHeldLine] = useState<CountLine | null>(null);
  // 哪个地点数了超过 COUNTING_HINT_DELAY_MS 还没数完（这时才写「正在数…」）
  const [slowOfficeId, setSlowOfficeId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 各地点进行中的盘点（一个地点同时只有一次）。先用列表页读到的，面板打开后再读一遍所有地点的
  const [openList, setOpenList] = useState<StocktakeListEntry[]>(initialOpen);
  const [cancelling, setCancelling] = useState(false);
  // 提示卡显示的程度：0 = 没有，1 = 完全显示；选到的地点有没有没完成的盘点一变，就在 OPEN_CARD_MS 里过渡过去
  const openProgress = useSharedValue(initialOpen.some((entry) => entry.officeId === defaultOfficeId) ? 1 : 0);
  useEffect(() => {
    let current = true;
    loadOpen().then(
      (list) => {
        if (current) setOpenList(list);
      },
      // 读不到就先按列表页读到的；点「开始」时还会再查一次
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [loadOpen]);

  // 换了地点重新数；数不出来就不显示样数，照样能开始。
  // 数的时候界面不变：分类、位置两行照常能点，「这次要盘」那句先留着上一次的数
  useEffect(() => {
    let current = true;
    const slowTimer = setTimeout(() => setSlowOfficeId(officeId), COUNTING_HINT_DELAY_MS);
    const finish = (groups: ScopeGroup[] | null) => {
      clearTimeout(slowTimer);
      if (!current) return;
      setScope({ officeId, groups });
      setSlowOfficeId(null);
    };
    loadScope(officeId).then(finish, () => finish(null));
    return () => {
      current = false;
      clearTimeout(slowTimer);
    };
  }, [loadScope, officeId]);

  const scopeLoaded = scope?.officeId === officeId;
  const groups = scopeLoaded ? scope.groups : undefined;
  const picks: StocktakePicks = { categories, locations };
  const count = groups ? countPicked(groups, kinds, picks) : null;
  const liveLine: CountLine | null = count ? { total: count.total, detail: describePickedCount(count, kinds, picks) } : null;
  // 一样都没勾时不写；这个地点还没数完时照旧写换地点之前的那句
  const shownLine = !kinds.length ? null : scopeLoaded ? liveLine : heldLine;
  const counting = !scopeLoaded && slowOfficeId === officeId && kinds.length > 0;
  // 只有数失败了才不让挑：没有各分类、位置的样数，选项面板列不出来
  const scopeFailed = scopeLoaded && groups === null;
  const productKinds = kinds.filter((kind) => kind !== 'devices');
  const officeLabel = office.multiple ? office.officeName(officeId) : null;
  // 选到的地点有一次盘点还没完成：显示提示卡，下面几项变淡、不能点，不显示「开始」
  const openHere = openList.find((entry) => entry.officeId === officeId) ?? null;
  const hasOpen = (id: number) => openList.some((entry) => entry.officeId === id);
  const showOpenCard = openHere !== null;
  useEffect(() => {
    openProgress.set(withTiming(showOpenCard ? 1 : 0, { duration: OPEN_CARD_MS }));
  }, [showOpenCard, openProgress]);
  // 「开始」按钮显示的程度：和提示卡反着
  const startProgress = useDerivedValue(() => 1 - openProgress.get());

  function changeKinds(next: StocktakeKind[]) {
    setKinds(next);
    // 去掉了的大类，挑过的分类一起去掉；食品、日用品都不盘了，位置也不挑了（设备没有位置）
    setCategories((current) => normalizeCategories((current ?? []).filter((entry) => next.includes(entry.kind))));
    if (!next.some((kind) => kind !== 'devices')) setLocations(null);
  }

  /** 重新读各地点进行中的盘点；这个地点有一次没完成的就返回 true（这时提示卡已经显示出来） */
  async function refreshOpen(): Promise<boolean> {
    const list = await loadOpen().catch(() => null);
    if (!list) return false;
    setOpenList(list);
    return list.some((entry) => entry.officeId === officeId);
  }

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      // 点「开始」时再查一次（面板开着的时候盘点列表可能变了）。查到了就显示提示卡，不开始
      if (await refreshOpen()) return;
      onStarted(await start(officeId, kinds, picks));
    } catch (caught) {
      // 开始时才发现这个地点已经有一次没完成的：同样显示提示卡
      if (await refreshOpen()) return;
      setError(caught instanceof Error ? errorText(caught, fmt.lang) : t('stocktake.errors.startFailed'));
    } finally {
      setBusy(false);
    }
  }

  /** 提示卡上的「放弃它，重新开始」：确认框的文案和盘点页的「放弃这次盘点」一样；放弃后面板留着，提示卡收起，可以直接开始 */
  function confirmCancel(open: StocktakeListEntry) {
    Alert.alert(t('stocktake.cancel.title'), t('stocktake.cancel.text'), [
      { text: t('stocktake.cancel.keep'), style: 'cancel' },
      { text: t('stocktake.cancel.confirm'), style: 'destructive', onPress: () => void cancelOpenStocktake(open.id) },
    ]);
  }

  async function cancelOpenStocktake(id: number) {
    setCancelling(true);
    try {
      await cancelOpen(id);
      setOpenList((list) => list.filter((entry) => entry.id !== id));
    } catch (caught) {
      Alert.alert(t('stocktake.cancel.failed'), caught instanceof Error ? errorText(caught, fmt.lang) : t('common.actions.retryLater'));
      // 可能已经在别处完成、放弃了：重新读一遍，提示卡跟着对上
      await refreshOpen();
    } finally {
      setCancelling(false);
    }
  }

  const keysToCategories = (keys: string[]) => normalizeCategories(keys.map(parseCategoryKey));
  const keysToLocations = (keys: string[]) => normalizeLocations(keys.map(parseLocationKey));

  return (
    <Sheet visible title={t('stocktake.list.start')} onClose={onClose}>
      {office.multiple ? (
        <View style={listStyles.group}>
          <Label>{terms.place}</Label>
          <ChoiceChips
            options={office.offices.map((item) => ({ value: item.id, label: item.name, mark: hasOpen(item.id) ? t('stocktake.scope.openTitle') : null }))}
            value={officeId}
            onChange={(next) => {
              if (next === officeId) return;
              setHeldLine(shownLine);
              setOfficeId(next);
              // 各地点的分类、位置不一样，换了就重新挑
              setCategories(null);
              setLocations(null);
              setPicker(null);
              setError(null);
            }}
          />
        </View>
      ) : null}
      <OpenCardSlot progress={openProgress} entry={openHere}>
        {(shown) => (
          <OpenStocktakeCard
            title={openStocktakeTitle(office.multiple ? office.officeName(shown.officeId) : null)}
            detail={describeOpenStocktake(shown)}
            place={terms.placeInline}
            cancelling={cancelling}
            onContinue={() => onContinue(shown.id)}
            onCancel={() => confirmCancel(shown)}
          />
        )}
      </OpenCardSlot>
      {/* 有提示卡时这三项变淡、不能点（读屏也跳过）；样子照旧留着，放弃那一次之后接着用 */}
      <PickGroups progress={openProgress} locked={showOpenCard}>
        <View style={listStyles.group}>
          <Label>{t('stocktake.start.whatToCount')}</Label>
          <MultiChips
            options={STOCKTAKE_KINDS.map((kind) => ({ value: kind, label: STOCKTAKE_KIND_LABEL[kind] }))}
            values={kinds}
            onChange={changeKinds}
          />
          <Text style={listStyles.hint}>
            {scene === 'home' ? t('stocktake.start.devicesHintHome') : t('stocktake.start.devicesHint')}
          </Text>
        </View>
        <View style={listStyles.group}>
          <Label>{t('common.fields.category')}</Label>
          <PickField
            text={describeCategories(categories, 2)}
            picked={categories?.length ?? 0}
            placeholder={kinds.length ? t('common.all') : t('stocktake.start.pickKindsFirst')}
            disabled={!kinds.length || scopeFailed}
            onPress={() => setPicker('category')}
          />
        </View>
        <View style={listStyles.group}>
          <Label>{t('common.fields.location')}</Label>
          <PickField
            text={describeLocations(locations, 2)}
            picked={locations?.length ?? 0}
            placeholder={productKinds.length ? t('common.all') : t('stocktake.start.noLocationForDevices')}
            disabled={!productKinds.length || scopeFailed}
            onPress={() => setPicker('location')}
          />
          <Text style={listStyles.hint}>{t('stocktake.start.pickHint')}</Text>
        </View>
      </PickGroups>
      <CountLineBox
        line={shownLine}
        counting={counting}
        note={showOpenCard ? t('stocktake.start.openNote') : null}
      />
      {error ? <Text style={listStyles.error}>{error}</Text> : null}
      {/* 有提示卡时「开始」收起来：这时点了也开不了，要先接着盘或放弃那一次 */}
      <Collapsible progress={startProgress} visible={!showOpenCard}>
        <Button title={t('stocktake.start.submit')} loading={busy} disabled={kinds.length === 0} onPress={() => submit()} />
      </Collapsible>

      {/* 选分类、选位置是叠在开始盘点面板上的第二层面板；还没数完时点了，数完再打开 */}
      {picker === 'category' && groups ? (
        <CheckListSheet
          title={t('stocktake.start.pickCategories')}
          searchPlaceholder={t('stocktake.start.searchCategories')}
          groups={categoryChoices(groups, kinds, locations).map((group) => ({
            key: group.kind,
            title: officeLabel
              ? t('stocktake.start.kindGroupAt', { kind: STOCKTAKE_KIND_LABEL[group.kind], office: officeLabel, count: group.total })
              : t('stocktake.start.kindGroup', { kind: STOCKTAKE_KIND_LABEL[group.kind], count: group.total }),
            options: group.choices.map((choice) => ({
              key: categoryKey(choice.kind, choice.category),
              label: categoryLabel(choice.category, choice.kind),
              detail: t('stocktake.start.itemCount', { count: choice.count }),
            })),
          }))}
          initial={(categories ?? []).map((entry) => categoryKey(entry.kind, entry.category))}
          note={locations ? t('stocktake.start.countInLocations') : null}
          hint={kinds.includes('devices') ? t('stocktake.start.categoryHintDevices') : t('stocktake.start.categoryHint')}
          confirmTitle={(keys) => {
            const total = countPicked(groups, kinds, { categories: keysToCategories(keys), locations }).total;
            return keys.length
              ? t('stocktake.start.confirmPicked', { picked: keys.length, count: total })
              : t('stocktake.start.confirmAllCategories', { count: total });
          }}
          onConfirm={(keys) => {
            setCategories(keysToCategories(keys));
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {picker === 'location' && groups ? (
        <CheckListSheet
          title={t('stocktake.start.pickLocations')}
          searchPlaceholder={t('stocktake.start.searchLocations')}
          groups={[
            {
              key: 'locations',
              title: officeLabel
                ? t('stocktake.start.usedLocationsAt', { office: officeLabel, kinds: describeKinds(productKinds) })
                : t('stocktake.start.usedLocations', { kinds: describeKinds(productKinds) }),
              options: locationChoices(groups, kinds, categories).map((choice) => ({
                key: locationKey(choice.location),
                label: locationLabel(choice.location),
                detail: t('stocktake.start.itemCount', { count: choice.count }),
              })),
            },
          ]}
          initial={(locations ?? []).map(locationKey)}
          note={categories ? t('stocktake.start.countInCategories') : null}
          hint={kinds.includes('devices') ? t('stocktake.start.locationHintDevices') : null}
          confirmTitle={(keys) => {
            const total = countPicked(groups, kinds, { categories, locations: keysToLocations(keys) }).total;
            return keys.length
              ? t('stocktake.start.confirmPicked', { picked: keys.length, count: total })
              : t('stocktake.start.confirmAllLocations', { count: total });
          }}
          onConfirm={(keys) => {
            setLocations(keysToLocations(keys));
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      ) : null}
    </Sheet>
  );
}

/**
 * 会收起来的一块（提示卡、「开始」按钮）。progress 是显示的程度（0 = 收起，1 = 完全显示，动画值）：
 * 过渡时高度按里面内容的高度一点点变（面板跟着变高、变矮），同时淡入淡出；收起后高度为 0，再用负的上边距抵掉面板里的间距，
 * 和没有这一块时一样高。visible 为 false（正在收起或已收起）时不能点、读屏跳过。
 * 完全显示时内容照常排、高度按内容自己定；没完全显示时内容改成绝对定位贴在顶上，不被外框压扁，量出来的始终是内容本来的高度
 * （不这样的话外框收到 0 时内容也被压成 0，下次展开量到 0，就一下跳出来）
 */
function Collapsible({ progress, visible, children }: { progress: SharedValue<number>; visible: boolean; children: ReactNode }) {
  const listStyles = useListStyles();
  const contentHeight = useSharedValue(0);
  const boxStyle = useAnimatedStyle(() => {
    const shown = progress.get();
    if (shown >= 1) return { height: 'auto', marginTop: 0, opacity: 1 };
    return { height: contentHeight.get() * shown, marginTop: -SHEET_GAP * (1 - shown), opacity: shown };
  });
  const contentStyle = useAnimatedStyle(() => ({ position: progress.get() >= 1 ? 'relative' : 'absolute' }));
  return (
    <Animated.View style={[listStyles.collapsible, boxStyle]}>
      <Animated.View
        onLayout={(event) => contentHeight.set(event.nativeEvent.layout.height)}
        style={[listStyles.collapsibleContent, contentStyle, visible ? null : listStyles.inert]}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

/** 提示卡那一块：收起的过程中还显示刚才那一次（这时 entry 已经是 null） */
function OpenCardSlot({
  progress,
  entry,
  children,
}: {
  progress: SharedValue<number>;
  entry: StocktakeListEntry | null;
  children: (shown: StocktakeListEntry) => ReactNode;
}) {
  const [shown, setShown] = useState(entry);
  if (entry !== null && entry !== shown) setShown(entry);
  if (shown === null) return null;
  return (
    <Collapsible progress={progress} visible={entry !== null}>
      {children(shown)}
    </Collapsible>
  );
}

/** 盘哪些、分类、存放位置三项包在一起：有提示卡时跟着 progress 渐渐变淡，不能点，读屏跳过 */
function PickGroups({ progress, locked, children }: { progress: SharedValue<number>; locked: boolean; children: ReactNode }) {
  const listStyles = useListStyles();
  const animatedStyle = useAnimatedStyle(() => ({ opacity: 1 - 0.55 * progress.get() }));
  return (
    <Animated.View
      style={[listStyles.pickGroups, animatedStyle, locked && listStyles.inert]}
      accessibilityElementsHidden={locked}
      importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </Animated.View>
  );
}

/**
 * 选到的地点有一次盘点还没完成时，地点下面的提示卡（提醒底色）：标题、那一次的说明、
 * 「一个办公点（地点）同时只能有一次盘点」，和两个按钮——接着盘那一次（主按钮）、放弃它重新开始（次按钮，先确认）
 */
function OpenStocktakeCard({
  title,
  detail,
  place,
  cancelling,
  onContinue,
  onCancel,
}: {
  title: string;
  detail: string;
  /** 「办公点」或「地点」（看使用场景）：一个办公点同时只能有一次盘点 */
  place: string;
  cancelling: boolean;
  onContinue: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const listStyles = useListStyles();
  return (
    <View style={listStyles.openCard}>
      <Text style={listStyles.openTitle}>{title}</Text>
      <Text style={listStyles.openText}>{detail}</Text>
      <Text style={listStyles.openText}>{t('stocktake.start.oneAtATime', { place })}</Text>
      <View style={listStyles.openActions}>
        <Button title={t('stocktake.start.continueOpen')} disabled={cancelling} onPress={onContinue} style={listStyles.openAction} fitText />
        <Button title={t('stocktake.start.cancelAndRestart')} variant="secondary" loading={cancelling} onPress={onCancel} style={listStyles.openAction} fitText />
      </View>
    </View>
  );
}

/**
 * 「这次要盘 N 样（…）」那句。总是按两行留好高度（先放一段看不见的两行字，内容叠在上面，最多两行），
 * 所以这句是一行、两行还是空着，面板都一样高，标题和按钮不跟着挪。数得慢时在句尾加一个小的「正在数…」。
 * 有提示卡时这里换成 note（放弃时会再确认一次…），也在这两行里
 */
function CountLineBox({ line, counting, note }: { line: CountLine | null; counting: boolean; note: string | null }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const listStyles = useListStyles();
  const [beforeNumber, afterNumber] = line
    ? splitAtNumber(t('stocktake.start.toCount', { count: line.total, number: NUMBER_MARK, detail: line.detail }))
    : ['', ''];
  return (
    <View style={listStyles.countBox}>
      <Text style={[listStyles.count, listStyles.countReserve]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {'\u00A0\n\u00A0'}
      </Text>
      <View style={listStyles.countOverlay}>
        {note ? (
          <Text style={listStyles.countNote} numberOfLines={2}>
            {note}
          </Text>
        ) : line ? (
          <Text style={listStyles.count} numberOfLines={2}>
            {beforeNumber}
            <Text style={listStyles.countNumber}>{formatNumber(line.total, fmt.lang)}</Text>
            {afterNumber}
            {counting ? (
              <Text style={listStyles.counting}>
                {'  '}
                {t('stocktake.start.counting')}
              </Text>
            ) : null}
          </Text>
        ) : counting ? (
          <Text style={[listStyles.count, listStyles.counting]} numberOfLines={1}>
            {t('stocktake.start.countingTotal')}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** 开始盘点面板里「分类」「存放位置」一行：像输入框，左边是选了的（没选写「全部」），右边「已选 n 个 >」，点开选 */
function PickField({
  text,
  picked,
  placeholder,
  disabled,
  onPress,
}: {
  text: string | null;
  picked: number;
  placeholder: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const listStyles = useListStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [listStyles.pickField, pressed && listStyles.pickFieldPressed, disabled && listStyles.pickFieldDisabled]}
    >
      <Text style={[listStyles.pickText, !text && listStyles.pickPlaceholder]} numberOfLines={1}>
        {text ?? placeholder}
      </Text>
      {picked > 0 ? <Text style={listStyles.pickCount}>{t('stocktake.start.pickedCount', { value: picked })}</Text> : null}
      <Ionicons name="chevron-forward" size={16} color={colors.faint} />
    </Pressable>
  );
}

const useListStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  intro: { gap: 12 },
  introText: { fontSize: font.small, color: colors.muted, lineHeight: 20 },
  rowTitle: { fontSize: font.body, fontWeight: '500', color: colors.ink },
  rowSub: { fontSize: font.small, color: colors.muted },
  chips: { gap: 4, alignItems: 'flex-end', maxWidth: '45%' },
  group: { gap: 8 },
  hint: { fontSize: font.small, color: colors.faint },
  error: { fontSize: font.small, color: colors.danger },
  // 「这次要盘」那句：行高写死，数字字号大一点也不撑高这一行；countReserve 是先占两行位置的看不见的字
  count: { fontSize: font.body, lineHeight: 22, color: colors.ink },
  countNumber: { fontSize: font.heading, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  countBox: { alignSelf: 'stretch' },
  countReserve: { opacity: 0 },
  countOverlay: { position: 'absolute', top: 0, left: 0, right: 0 },
  counting: { fontSize: font.small, lineHeight: 22, color: colors.faint },
  countNote: { fontSize: font.small, lineHeight: 20, color: colors.faint },
  // 盘哪些、分类、存放位置三项包在一起（间距和面板里其他项一样）
  pickGroups: { gap: 16 },
  // 会收起来的一块裁掉超出的部分；inert：不能点
  collapsible: { overflow: 'hidden' },
  collapsibleContent: { top: 0, left: 0, right: 0 },
  inert: { pointerEvents: 'none' },
  // 提示卡：提醒底色、提醒色的字。两个按钮按字的多少分宽度（先各按自己的字宽，多出来的平分），左右留白收窄；
  // 还排不下（窄屏、系统字号调大）时两个一起变窄，字号跟着缩小，字只排一行
  openCard: { gap: 4, padding: 16, borderRadius: radius.lg, backgroundColor: colors.warnSoft },
  openTitle: { fontSize: font.body, lineHeight: 22, fontWeight: '700', color: colors.warn },
  openText: { fontSize: font.small, lineHeight: 20, color: colors.warn },
  openActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  openAction: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, paddingHorizontal: 8 },
  // 像输入框（浅灰底），整行能点
  pickField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSunken,
  },
  pickFieldPressed: { opacity: 0.7 },
  pickFieldDisabled: { opacity: 0.5 },
  pickText: { flex: 1, minWidth: 0, fontSize: font.body, color: colors.ink },
  pickPlaceholder: { color: colors.faint },
  pickCount: { fontSize: font.small, color: colors.muted },
}));
