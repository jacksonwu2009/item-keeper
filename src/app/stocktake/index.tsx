import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack } from 'expo-router';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../../components/Text';
import { CheckListSheet } from '../../components/CheckListSheet';

import { CardList, CardListRow, RowChip, useCardListStyles } from '../../components/CardList';
import { Button, Card, ChoiceChips, Empty, Label, MultiChips, Screen, SectionTitle, Sheet } from '../../components/ui';
import { ALL_OFFICES } from '../../db/offices';
import { countStocktakeScope, getOpenStocktake, listStocktakes, startStocktake, type StocktakeListEntry } from '../../db/stocktake';
import { useFocusData } from '../../hooks/useFocusData';
import { useOffice } from '../../hooks/useOffice';
import { useScene, useTerms } from '../../hooks/useScene';
import { formatDate, toDateStr } from '../../lib/dates';
import { prefetchStocktakePage } from '../../lib/stocktakeOpen';
import {
  categoryChoices,
  categoryKey,
  categoryLabel,
  countPicked,
  describeCategories,
  describeLocations,
  describePickedCount,
  locationChoices,
  locationKey,
  locationLabel,
  normalizeCategories,
  normalizeLocations,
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
  STOCKTAKE_STATUS_LABEL,
  type StocktakeKind,
} from '../../lib/stocktake';
import { makeStyles, useColors } from '../../hooks/useTheme';
import { font, radius } from '../../theme';

function openStocktake(id: number) {
  router.push({ pathname: '/stocktake/[id]', params: { id: String(id) } });
}

/** 建好单、选了接着盘那一次：先开始读盘点页要的，再打开（lib/stocktakeOpen） */
function readAndOpenStocktake(db: SQLiteDatabase, id: number) {
  prefetchStocktakePage(db, id);
  openStocktake(id);
}

/** 时间是 ISO（UTC），按手机本地日期显示 */
function localDay(iso: string): string {
  return formatDate(toDateStr(new Date(iso)));
}

/** 盘点列表：进行中的在最上面，下面是历史。 */
export default function StocktakeListScreen() {
  const listStyles = useListStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const officeFilter = office.filterId;
  const [starting, setStarting] = useState(false);
  // 开始盘点面板：这个地点各分类、位置有几样（计数 SQL，不读出每一样）
  const loadScope = useCallback((officeId: number) => countStocktakeScope(db, officeId), [db]);

  const loader = useCallback(() => listStocktakes(db, officeFilter), [db, officeFilter]);
  const [entries, , loaded] = useFocusData(loader, [] as StocktakeListEntry[]);
  const openEntries = entries.filter((entry) => entry.status === 'open');
  const history = entries.filter((entry) => entry.status !== 'open');
  const showOffice = office.multiple && officeFilter === null;

  return (
    <View style={listStyles.screen}>
      <Stack.Screen options={{ title: '盘点' }} />
      <Screen>
        <Card style={listStyles.intro}>
          <Text style={listStyles.introText}>
            对着实物一样样数，把数到的数量填进去。完成时，有差异的物品按实盘数调整库存（每项记一条出入库记录）；设备只记下差异，不自动改数量。
          </Text>
          <Button title="开始盘点" icon="clipboard-outline" onPress={() => setStarting(true)} />
        </Card>

        {openEntries.length > 0 ? (
          <>
            <SectionTitle title="进行中" />
            <CardList>
              {openEntries.map((entry, index) => (
                <EntryRow key={entry.id} entry={entry} first={index === 0} showOffice={showOffice} />
              ))}
            </CardList>
          </>
        ) : null}

        <SectionTitle title="历史" />
        {loaded && history.length === 0 ? (
          <Empty icon="time-outline" title="还没有盘点记录" text="完成或放弃的盘点会列在这里。" />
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
          start={(officeId, kinds, picks) => startStocktake(db, officeId, kinds, picks)}
          findOpen={(officeId) => getOpenStocktake(db, officeId).then((found) => found?.id ?? null)}
        />
      ) : null}
    </View>
  );
}

function EntryRow({ entry, first, showOffice }: { entry: StocktakeListEntry; first: boolean; showOffice: boolean }) {
  const listStyles = useListStyles();
  const cardListStyles = useCardListStyles();
  const terms = useTerms();
  const db = useSQLiteContext();
  const { summary } = entry;
  const subtitle = [
    showOffice ? (entry.officeName ?? `已删除的${terms.place}`) : null,
    describeKinds(entry.kinds),
    entry.status === 'open' ? `已盘 ${summary.counted} / ${summary.total}` : `共 ${summary.total} 项`,
  ]
    .filter(Boolean)
    .join(' · ');
  // 照鸿蒙版 StocktakeListPage：左边日期和说明，右边状态标签上下排，再一个箭头
  return (
    // 手指一碰到这一行就开始读盘点页要的，页面打开时多半已经读好（lib/stocktakeOpen）
    <CardListRow first={first} onPress={() => openStocktake(entry.id)} onTouchStart={() => prefetchStocktakePage(db, entry.id)} chevron>
      <View style={cardListStyles.main}>
        <Text style={listStyles.rowTitle}>{localDay(entry.startedAt)} 开始</Text>
        <Text style={listStyles.rowSub}>{subtitle}</Text>
      </View>
      <View style={listStyles.chips}>
        {entry.status === 'open' ? <RowChip text="继续" tone="accent" /> : null}
        {entry.status === 'cancelled' ? <RowChip text={STOCKTAKE_STATUS_LABEL.cancelled} tone="neutral" /> : null}
        {entry.status === 'done' && summary.surplus > 0 ? <RowChip text={`盘盈 ${summary.surplus}`} tone="ok" /> : null}
        {entry.status === 'done' && summary.deficit > 0 ? <RowChip text={`盘亏 ${summary.deficit}`} tone="danger" /> : null}
        {entry.status === 'done' && summary.surplus === 0 && summary.deficit === 0 ? (
          <RowChip text="全部相符" tone="ok" />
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
  start,
  findOpen,
}: {
  defaultOfficeId: number;
  onClose: () => void;
  onStarted: (id: number) => void;
  onContinue: (id: number) => void;
  /** 这个地点按大类、分类、位置分组的件数（db 的 countStocktakeScope） */
  loadScope: (officeId: number) => Promise<ScopeGroup[]>;
  start: (officeId: number, kinds: StocktakeKind[], picks: StocktakePicks) => Promise<number>;
  findOpen: (officeId: number) => Promise<number | null>;
}) {
  const listStyles = useListStyles();
  const office = useOffice();
  const { scene, terms } = useScene();
  const [officeId, setOfficeId] = useState(defaultOfficeId);
  const [kinds, setKinds] = useState<StocktakeKind[]>(['food', 'daily']);
  // 挑的分类、存放位置：不挑为 null（全部）
  const [categories, setCategories] = useState<StocktakeCategory[] | null>(null);
  const [locations, setLocations] = useState<StocktakeLocation[] | null>(null);
  const [picker, setPicker] = useState<'category' | 'location' | null>(null);
  const [scope, setScope] = useState<{ officeId: number; groups: ScopeGroup[] | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  // 换了地点重新数；数不出来就不显示样数，照样能开始
  useEffect(() => {
    let current = true;
    loadScope(officeId)
      .then((groups) => {
        if (current) setScope({ officeId, groups });
      })
      .catch(() => {
        if (current) setScope({ officeId, groups: null });
      });
    return () => {
      current = false;
    };
  }, [loadScope, officeId]);

  const groups = scope?.officeId === officeId ? scope.groups : undefined;
  const picks: StocktakePicks = { categories, locations };
  const count = groups ? countPicked(groups, kinds, picks) : null;
  const productKinds = kinds.filter((kind) => kind !== 'devices');
  const officePrefix = office.multiple ? `${office.officeName(officeId)} · ` : '';

  function changeKinds(next: StocktakeKind[]) {
    setKinds(next);
    // 去掉了的大类，挑过的分类一起去掉；食品、日用品都不盘了，位置也不挑了（设备没有位置）
    setCategories((current) => normalizeCategories((current ?? []).filter((entry) => next.includes(entry.kind))));
    if (!next.some((kind) => kind !== 'devices')) setLocations(null);
  }

  async function submit() {
    setError(null);
    setOpenId(null);
    setBusy(true);
    try {
      const existing = await findOpen(officeId);
      if (existing !== null) {
        setOpenId(existing);
        setError(`这个${terms.place}有一次盘点还没完成，可以接着盘，或者先在那边放弃。`);
        return;
      }
      onStarted(await start(officeId, kinds, picks));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '开始盘点失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  const keysToCategories = (keys: string[]) => normalizeCategories(keys.map(parseCategoryKey));
  const keysToLocations = (keys: string[]) => normalizeLocations(keys.map(parseLocationKey));

  return (
    <Sheet visible title="开始盘点" onClose={onClose}>
      {office.multiple ? (
        <View style={listStyles.group}>
          <Label>{terms.place}</Label>
          <ChoiceChips
            options={office.offices.map((item) => ({ value: item.id, label: item.name }))}
            value={officeId}
            onChange={(next) => {
              setOfficeId(next);
              // 各地点的分类、位置不一样，换了就重新挑
              setCategories(null);
              setLocations(null);
              setError(null);
              setOpenId(null);
            }}
          />
        </View>
      ) : null}
      <View style={listStyles.group}>
        <Label>盘哪些</Label>
        <MultiChips
          options={STOCKTAKE_KINDS.map((kind) => ({ value: kind, label: STOCKTAKE_KIND_LABEL[kind] }))}
          values={kinds}
          onChange={changeKinds}
        />
        <Text style={listStyles.hint}>
          {scene === 'home' ? '设备盘的是一共有几件（谁在用的也算）。' : '设备盘的是在库数量（总数减去借出的）。'}
        </Text>
      </View>
      <View style={listStyles.group}>
        <Label>分类</Label>
        <PickField
          text={describeCategories(categories, 2)}
          picked={categories?.length ?? 0}
          placeholder={kinds.length ? '全部' : '先选盘哪些'}
          disabled={!kinds.length || !groups}
          onPress={() => setPicker('category')}
        />
      </View>
      <View style={listStyles.group}>
        <Label>存放位置</Label>
        <PickField
          text={describeLocations(locations, 2)}
          picked={locations?.length ?? 0}
          placeholder={productKinds.length ? '全部' : '只盘设备时不按位置挑'}
          disabled={!productKinds.length || !groups}
          onPress={() => setPicker('location')}
        />
        <Text style={listStyles.hint}>不选就是全部。分类和存放位置同时选时，盘两样都符合的。</Text>
      </View>
      {count && kinds.length ? (
        <Text style={listStyles.count}>
          这次要盘 <Text style={listStyles.countNumber}>{count.total}</Text> 样{describePickedCount(count, kinds, picks)}
        </Text>
      ) : groups === undefined && kinds.length ? (
        <Text style={listStyles.hint}>正在数要盘几样…</Text>
      ) : null}
      {error ? <Text style={listStyles.error}>{error}</Text> : null}
      {openId !== null ? (
        <Button title="接着盘那一次" variant="secondary" onPress={() => onContinue(openId)} />
      ) : null}
      <Button title="开始" loading={busy} disabled={kinds.length === 0} onPress={() => submit()} />

      {/* 选分类、选位置是叠在开始盘点面板上的第二层面板 */}
      {picker === 'category' && groups ? (
        <CheckListSheet
          title="选分类"
          searchPlaceholder="搜分类"
          groups={categoryChoices(groups, kinds, locations).map((group) => ({
            key: group.kind,
            title: `${STOCKTAKE_KIND_LABEL[group.kind]}（${officePrefix}共 ${group.total} 样）`,
            options: group.choices.map((choice) => ({
              key: categoryKey(choice.kind, choice.category),
              label: categoryLabel(choice.category),
              detail: `${choice.count} 样`,
            })),
          }))}
          initial={(categories ?? []).map((entry) => categoryKey(entry.kind, entry.category))}
          note={locations ? '样数只算已选存放位置里的。' : null}
          hint={kinds.includes('devices') ? '设备按类别挑。没选分类的大类整类都盘。' : '没选分类的大类整类都盘。'}
          confirmTitle={(keys) => {
            const total = countPicked(groups, kinds, { categories: keysToCategories(keys), locations }).total;
            return keys.length ? `确定（已选 ${keys.length} 个，${total} 样）` : `确定（全部分类，${total} 样）`;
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
          title="选存放位置"
          searchPlaceholder="搜位置"
          groups={[
            {
              key: 'locations',
              title: `${officePrefix}${describeKinds(productKinds)}里填过的位置`,
              options: locationChoices(groups, kinds, categories).map((choice) => ({
                key: locationKey(choice.location),
                label: locationLabel(choice.location),
                detail: `${choice.count} 样`,
              })),
            },
          ]}
          initial={(locations ?? []).map(locationKey)}
          note={categories ? '样数只算已选分类里的。' : null}
          hint={kinds.includes('devices') ? '设备没有存放位置。选了位置时，设备不参与这次盘点。' : null}
          confirmTitle={(keys) => {
            const total = countPicked(groups, kinds, { categories, locations: keysToLocations(keys) }).total;
            return keys.length ? `确定（已选 ${keys.length} 个，${total} 样）` : `确定（全部位置，${total} 样）`;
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
      {picked > 0 ? <Text style={listStyles.pickCount}>已选 {picked} 个</Text> : null}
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
  count: { fontSize: font.body, color: colors.ink },
  countNumber: { fontSize: font.heading, fontWeight: '700', fontVariant: ['tabular-nums'] },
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
