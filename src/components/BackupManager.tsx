import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { countItemsByOffice } from '../db/officeCounts';
import { getLastExportAt } from '../db/settings';
import { listOpenStocktakeScopes } from '../db/stocktake';
import { useFocusData } from '../hooks/useFocusData';
import { useOffice } from '../hooks/useOffice';
import { useScene } from '../hooks/useScene';
import { ALL_SCOPES, SCOPE_LABEL, type BackupData, type BackupScope, type BackupSummary } from '../lib/backup';
import { notifyDataChanged } from '../lib/dataEvents';
import { exportBackup, importBackup, pickBackup, readUndoSnapshot, undoLastImport } from '../lib/dataTransfer';
import { currentLanguage } from '../i18n/current';
import { formatDateTime as formatLocalDateTime } from '../i18n/format';
import { i18n } from '../i18n/i18n';
import { diffDays, formatDateTime, toDateStr, todayStr } from '../lib/dates';
import { stocktakesClearedByImport, type OpenStocktakeScope } from '../lib/stocktake';
import { currentTerms, SCENE_LABELS } from '../lib/terms';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font } from '../theme';
import { Footnote } from './ListRows';
import { Button, Card, Label, MultiChips, Sheet } from './ui';

/**
 * 导入导出：导出备份文件、从备份导入、撤销上次导入。
 * 原来是设置页里的一张卡片，现在是设置页「导入导出」一行点进去的单独页面（app/backup.tsx），内容和逻辑照旧。
 */

type Counts = Pick<BackupSummary, 'food' | 'daily' | 'devices'>;

/** 某个分类的说法：「食品 3 种」「提醒设置」。counts 是 null（还没数好）时只写分类名，不先写个 0 */
function describeScopeItem(scope: BackupScope, counts: Counts | null): string {
  return scope === 'settings' || !counts ? SCOPE_LABEL[scope] : `${SCOPE_LABEL[scope]} ${counts[scope]} 种`;
}

/** 列出所选分类：「食品 3 种、设备 1 种、提醒设置」。 */
function describeSummary(counts: Counts, scope: readonly BackupScope[] = ['food', 'daily', 'devices']): string {
  return ALL_SCOPES.filter((item) => scope.includes(item))
    .map((item) => describeScopeItem(item, counts))
    .join('、');
}

/** 导入时会被替换掉的某个办公点的数据：「食品（现有 8 种）、设备（现有 3 种）」。 */
function describeReplaced(scope: readonly BackupScope[], counts: Counts): string {
  return ALL_SCOPES.filter((item) => scope.includes(item) && item !== 'settings')
    .map((item) => `${SCOPE_LABEL[item as Exclude<BackupScope, 'settings'>]}（现有 ${counts[item as keyof Counts]} 种）`)
    .join('、');
}

/** 「上次备份：11月18日 15:20（3 天前）」；没导出过写明（设置页「导入导出」一行下面也用这句） */
export function describeLastExport(lastExportAt: string | null): string {
  if (!lastExportAt) return i18n.t('settings.data.lastBackupNever', { place: currentTerms().placeInline });
  const days = diffDays(todayStr(), toDateStr(new Date(lastExportAt)));
  const time = formatLocalDateTime(new Date(lastExportAt), currentLanguage());
  return days > 0 ? i18n.t('settings.data.lastBackupAgo', { time, count: days }) : i18n.t('settings.data.lastBackup', { time });
}

const EMPTY_COUNTS: Counts = { food: 0, daily: 0, devices: 0 };

function addCounts(a: Counts, b: Counts): Counts {
  return { food: a.food + b.food, daily: a.daily + b.daily, devices: a.devices + b.devices };
}

type PendingImport = { fileName: string; data: BackupData; summary: BackupSummary };
type DataNotice = { text: string; tone: 'ok' | 'error' };

export function BackupManager() {
  const colors = useColors();
  const backupStyles = useBackupStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const { scene, terms } = useScene();
  const loader = useCallback(async () => {
    // 每个地点各有多少：导出、导入时按地点显示（在库里数，不把物品、设备都读出来）
    const [officeCounts, undo, openStocktakes, lastExportAt] = await Promise.all([
      countItemsByOffice(db),
      readUndoSnapshot(db).catch(() => null),
      listOpenStocktakeScopes(db),
      getLastExportAt(db),
    ]);
    return {
      officeCounts,
      undo: undo?.summary ?? null,
      openStocktakes,
      lastExportAt,
    };
  }, [db]);
  // loaded：读到之前不显示各分类的种数、上次备份的时间（不先显示「0 种」「还没导出过」）
  const [data, reload, loaded] = useFocusData(loader, {
    officeCounts: {} as Record<number, Counts>,
    undo: null as BackupSummary | null,
    openStocktakes: [] as OpenStocktakeScope[],
    lastExportAt: null as string | null,
  });
  const [dataNotice, setDataNotice] = useState<DataNotice | null>(null);
  const [busy, setBusy] = useState<'export' | 'pick' | 'import' | 'undo' | null>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [exportScope, setExportScope] = useState<BackupScope[]>(ALL_SCOPES);
  /** null 表示还没手动选过：默认是当前办公点（看全部时是全部） */
  const [exportOfficeIds, setExportOfficeIds] = useState<number[] | null>(null);
  const [importScope, setImportScope] = useState<BackupScope[]>([]);
  const [importOffices, setImportOffices] = useState<string[]>([]);
  const countsOf = (officeId: number | undefined) => (officeId === undefined ? EMPTY_COUNTS : data.officeCounts[officeId] ?? EMPTY_COUNTS);

  const allOfficeIds = office.offices.map((item) => item.id);
  const chosenExportOffices = (
    exportOfficeIds ?? (office.filterId !== null ? [office.filterId] : allOfficeIds)
  ).filter((id) => allOfficeIds.includes(id));
  const exportAllOffices = chosenExportOffices.length === allOfficeIds.length;
  const exportCounts = chosenExportOffices.reduce((sum, id) => addCounts(sum, countsOf(id)), EMPTY_COUNTS);
  const localOfficeId = (name: string) => office.offices.find((item) => item.name === name)?.id;

  async function runExport() {
    setBusy('export');
    setDataNotice(null);
    try {
      const summary = await exportBackup(db, exportScope, exportAllOffices ? null : chosenExportOffices);
      const where = office.multiple && !exportAllOffices ? `${summary.offices.map((item) => item.name).join('、')}：` : '';
      setDataNotice({
        text: `已生成备份（${where}${describeSummary(summary, summary.scope)}）。没存好的话可以再导一次。`,
        tone: 'ok',
      });
      await reload();
    } catch (error) {
      setDataNotice({ text: error instanceof Error ? error.message : '导出失败，请重试', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function runPick() {
    setBusy('pick');
    setDataNotice(null);
    try {
      const picked = await pickBackup();
      if (!picked) return;
      if (!picked.result.ok) {
        setDataNotice({ text: `没法导入「${picked.fileName}」：${picked.result.error}`, tone: 'error' });
        return;
      }
      setPending({ fileName: picked.fileName, data: picked.result.data, summary: picked.result.summary });
      setImportScope(picked.result.summary.scope);
      setImportOffices(picked.result.data.offices);
    } catch (error) {
      setDataNotice({ text: error instanceof Error ? error.message : '选文件时出错了，请重试', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    if (!pending) return;
    setBusy('import');
    try {
      const { undoSaved } = await importBackup(db, pending.data, { scope: importScope, offices: importOffices });
      setPending(null);
      setDataNotice(
        undoSaved
          ? { text: `已导入，没选的${terms.place}和分类没动。导入前的数据留了一份，可以撤销。`, tone: 'ok' }
          : {
              text: `已导入，没选的${terms.place}和分类没动。但导入前的数据没能留底（手机存储可能满了），这次撤销不了。`,
              tone: 'error',
            },
      );
      await Promise.all([reload(), office.reload()]);
      // 别的页面也跟着重新读
      notifyDataChanged();
    } catch (error) {
      setPending(null);
      setDataNotice({
        text: `导入失败，手机上的数据没有改动。${error instanceof Error ? error.message : ''}`,
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  /** 文件是在另一个场景导出的：先问一句再导入（只导到当前场景，不换场景）。旧文件没写场景就不问 */
  function confirmImport() {
    if (!pending) return;
    const fileScene = pending.data.scene;
    if (!fileScene || fileScene === scene) {
      runImport();
      return;
    }
    Alert.alert(
      '导入到当前场景？',
      `这份备份是在「${SCENE_LABELS[fileScene]}」场景导出的，要导入到现在的「${SCENE_LABELS[scene]}」吗？`,
      [
        { text: '取消', style: 'cancel' },
        { text: '导入', onPress: () => runImport() },
      ],
    );
  }

  function confirmUndo() {
    if (!data.undo) return;
    // 撤销会重建全部物品和设备，进行中的盘点对不上了，都会清掉
    const stocktakeNote = data.openStocktakes.length
      ? `进行中的盘点也会清掉（已录的实盘数不保留）。`
      : '';
    Alert.alert('撤销上次导入？', `会换回导入前的数据（${describeSummary(data.undo)}），导入之后新记的东西会丢掉。${stocktakeNote}`, [
      { text: '取消', style: 'cancel' },
      {
        text: '撤销导入',
        style: 'destructive',
        onPress: async () => {
          setBusy('undo');
          try {
            const restored = await undoLastImport(db);
            await office.reload();
            notifyDataChanged();
            setDataNotice(
              restored ? { text: '已换回导入前的数据。', tone: 'ok' } : { text: '找不到导入前的数据。', tone: 'error' },
            );
            await reload();
          } catch {
            setDataNotice({ text: '撤销失败，手机上的数据没有改动。', tone: 'error' });
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  }

  return (
    <>
      {/* 说明放在卡片上面，和鸿蒙版的导入导出页一样 */}
      <View style={backupStyles.notes}>
        <Footnote>
          数据只存在这台手机上。导出会生成一个文件（.json），用微信、隔空投送等发给别的手机，对方在这里导入；换手机、备份也用它。
          {office.multiple ? `每个${terms.place}由一台手机负责记，定期把自己${terms.place}导出发给汇总的人，对方导入时只替换这个${terms.place}。` : ''}
          {`导出、导入、撤销都只对现在的「${SCENE_LABELS[scene]}」场景，另一个场景的数据不动。`}
        </Footnote>
        {loaded ? <Footnote>{describeLastExport(data.lastExportAt)}</Footnote> : null}
      </View>
      <Card>
        {office.multiple ? (
          <View style={backupStyles.group}>
            <Label>导出哪些{terms.place}</Label>
            <MultiChips
              options={office.offices.map((item) => ({ value: String(item.id), label: item.name }))}
              values={chosenExportOffices.map(String)}
              onChange={(values) => setExportOfficeIds(values.map(Number))}
            />
          </View>
        ) : null}
        <View style={backupStyles.group}>
          <Label>导出哪些分类</Label>
          <MultiChips
            options={ALL_SCOPES.map((item) => ({ value: item, label: describeScopeItem(item, loaded ? exportCounts : null) }))}
            values={exportScope}
            onChange={setExportScope}
          />
        </View>
        <View style={backupStyles.row}>
          <Button
            title={exportScope.length === ALL_SCOPES.length && exportAllOffices ? '导出全部' : '导出所选'}
            icon="share-outline"
            compact
            loading={busy === 'export'}
            disabled={
              (busy !== null && busy !== 'export') || exportScope.length === 0 || chosenExportOffices.length === 0
            }
            onPress={() => runExport()}
          />
          <Button
            title="从备份导入"
            icon="download-outline"
            compact
            variant="secondary"
            loading={busy === 'pick'}
            disabled={busy !== null && busy !== 'pick'}
            onPress={() => runPick()}
          />
        </View>
        {dataNotice ? (
          <Text style={[backupStyles.hint, { color: dataNotice.tone === 'ok' ? colors.ok : colors.danger }]}>
            {dataNotice.text}
          </Text>
        ) : null}
        {data.undo ? (
          <View style={backupStyles.undo}>
            <Text style={backupStyles.hint}>
              {formatDateTime(data.undo.exportedAt)} 导入过一次备份，导入前的全部数据（{describeSummary(data.undo)}）还留着。
            </Text>
            <View style={backupStyles.row}>
              <Button
                title="撤销上次导入"
                icon="arrow-undo-outline"
                compact
                variant="ghost"
                loading={busy === 'undo'}
                disabled={busy !== null && busy !== 'undo'}
                onPress={confirmUndo}
              />
            </View>
          </View>
        ) : null}
      </Card>

      {pending ? (
        <Sheet visible title="确认导入" onClose={() => (busy === 'import' ? undefined : setPending(null))}>
          <Card style={backupStyles.summary}>
            <Text style={backupStyles.body} numberOfLines={2}>
              {pending.fileName}
            </Text>
            <Text style={backupStyles.hint}>备份时间：{formatDateTime(pending.summary.exportedAt)}</Text>
            {pending.summary.offices.map((item) => (
              <Text key={item.name} style={backupStyles.body}>
                {item.name}：{describeSummary(item, pending.summary.scope)}
              </Text>
            ))}
            <Text style={backupStyles.hint}>
              含 {pending.summary.batches} 个批次、{pending.summary.movements} 条出入库记录、
              {pending.summary.assignments} 条设备{scene === 'home' ? '「谁在用」' : '领用'}记录
              {pending.summary.people ? `，${terms.roster} ${pending.summary.people} 人` : ''}
              {pending.summary.departments ? `，部门 ${pending.summary.departments} 个` : ''}。
            </Text>
          </Card>
          {pending.data.offices.length > 1 ? (
            <View style={backupStyles.group}>
              <Label>导入哪些{terms.place}</Label>
              <MultiChips
                options={pending.data.offices.map((name) => ({ value: name, label: name }))}
                values={importOffices}
                onChange={setImportOffices}
              />
            </View>
          ) : null}
          <View style={backupStyles.group}>
            <Label>导入哪些分类</Label>
            <MultiChips
              options={pending.summary.scope.map((item) => ({
                value: item,
                label: SCOPE_LABEL[item],
              }))}
              values={importScope}
              onChange={setImportScope}
            />
          </View>
          <Text style={backupStyles.warning}>
            {importPlanText({
              scope: importScope,
              fileOffices: pending.data.offices,
              chosenOffices: importOffices,
              countsOf: (name) => countsOf(localOfficeId(name)),
              exists: (name) => localOfficeId(name) !== undefined,
              mergesPeople: !!pending.data.people?.length,
              mergesDepartments: !!pending.data.departments?.length,
              clearedStocktakes: stocktakesClearedByImport(data.openStocktakes, {
                offices: pending.data.offices.filter((name) => importOffices.includes(name)),
                scope: importScope.filter((item) => pending.summary.scope.includes(item)),
              }),
            })}
          </Text>
          <View style={backupStyles.row}>
            <Button
              title="取消"
              variant="secondary"
              style={backupStyles.flex}
              disabled={busy === 'import'}
              onPress={() => setPending(null)}
            />
            <Button
              title="替换并导入"
              style={backupStyles.flex}
              loading={busy === 'import'}
              disabled={
                importScope.length === 0 ||
                (importOffices.length === 0 && importScope.some((item) => item !== 'settings'))
              }
              onPress={confirmImport}
            />
          </View>
        </Sheet>
      ) : null}
    </>
  );
}

/** 导入前告诉用户会替换掉本机的哪些东西。 */
function importPlanText({
  scope,
  fileOffices,
  chosenOffices,
  countsOf,
  exists,
  mergesPeople,
  mergesDepartments,
  clearedStocktakes,
}: {
  scope: BackupScope[];
  fileOffices: string[];
  chosenOffices: string[];
  countsOf: (name: string) => Counts;
  exists: (name: string) => boolean;
  /** 文件里带了人员名单：选了设备时按姓名合并进来 */
  mergesPeople: boolean;
  /** 文件里带了部门：选了设备时按名称合并进来 */
  mergesDepartments: boolean;
  /** 这次导入会清掉进行中盘点的办公点 */
  clearedStocktakes: string[];
}): string {
  if (!scope.length) return '至少选一类。';
  const dataScope = scope.filter((item) => item !== 'settings');
  const names = fileOffices.filter((name) => chosenOffices.includes(name));
  if (dataScope.length && !names.length) return `至少选一个${currentTerms().place}。`;
  const parts: string[] = [];
  if (dataScope.length) {
    for (const name of names) {
      parts.push(exists(name) ? `${name}的${describeReplaced(dataScope, countsOf(name))}` : `${name}（本机还没有，会新建）`);
    }
  }
  if (scope.includes('settings')) parts.push(SCOPE_LABEL.settings);
  const terms = currentTerms();
  const peopleNote = !dataScope.includes('devices')
    ? ''
    : mergesDepartments
      ? `部门按名称${mergesPeople ? `、${terms.roster}按姓名` : ''}合并进来，本机多出来的${mergesPeople ? '部门和人都' : '部门'}不删。`
      : mergesPeople
        ? `${terms.roster}按姓名合并进来，本机多出来的人不删。`
        : '';
  const stocktakeNote = clearedStocktakes.length
    ? `会清掉${clearedStocktakes.map((name) => `「${name}」`).join('、')}进行中的盘点（已录的实盘数不保留）。`
    : '';
  return `会替换本机的：${parts.join('；')}。没选的${terms.place}和分类不动。${peopleNote}${stocktakeNote}替换前会自动留一份，导错了可以撤销。`;
}

const useBackupStyles = makeStyles((colors) => ({
  notes: { gap: 8 },
  // 确认导入面板里的备份摘要：面板是白底，卡片换成浅灰底才圈得出来
  summary: { backgroundColor: colors.bg },
  group: { gap: 8 },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  body: { fontSize: font.body, color: colors.ink },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  undo: { gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 10 },
  warning: { fontSize: font.small, color: colors.warn, lineHeight: 20 },
  flex: { flex: 1 },
}));
