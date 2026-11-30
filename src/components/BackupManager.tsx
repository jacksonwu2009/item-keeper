import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { countItemsByOffice } from '../db/officeCounts';
import { getLastExportAt } from '../db/settings';
import { listOpenStocktakeScopes } from '../db/stocktake';
import { useFocusData } from '../hooks/useFocusData';
import { useOffice } from '../hooks/useOffice';
import { useScene } from '../hooks/useScene';
import { ALL_SCOPES, scopeLabel, type BackupData, type BackupScope, type BackupSummary } from '../lib/backup';
import { notifyDataChanged } from '../lib/dataEvents';
import { exportBackup, importBackup, pickBackup, readUndoSnapshot, undoLastImport } from '../lib/dataTransfer';
import { currentLanguage } from '../i18n/current';
import { formatDateTime as formatLocalDateTime } from '../i18n/format';
import { i18n } from '../i18n/i18n';
import { useFormat } from '../i18n/locale';
import { diffDays, toDateStr, todayStr } from '../lib/dates';
import { stocktakesClearedByImport, type OpenStocktakeScope } from '../lib/stocktake';
import { currentTerms, SCENE_LABELS } from '../lib/terms';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font } from '../theme';
import { Footnote } from './ListRows';
import { Button, Card, Label, MultiChips, Sheet } from './ui';
import { errorText } from '../i18n/serverErrors';

/**
 * 导入导出：导出备份文件、从备份导入、撤销上次导入。
 * 原来是设置页里的一张卡片，现在是设置页「导入导出」一行点进去的单独页面（app/backup.tsx），内容和逻辑照旧。
 */

type Counts = Pick<BackupSummary, 'food' | 'daily' | 'devices'>;

/** 某个分类的说法：「食品 3 种」「提醒设置」。counts 是 null（还没数好）时只写分类名，不先写个 0 */
function describeScopeItem(scope: BackupScope, counts: Counts | null): string {
  return scope === 'settings' || !counts
    ? scopeLabel(scope)
    : i18n.t('backup.scopeCount', { scope: scopeLabel(scope), number: counts[scope] });
}

/** 列出所选分类：「食品 3 种、设备 1 种、提醒设置」。 */
function describeSummary(counts: Counts, scope: readonly BackupScope[] = ['food', 'daily', 'devices']): string {
  return ALL_SCOPES.filter((item) => scope.includes(item))
    .map((item) => describeScopeItem(item, counts))
    .join(i18n.t('format.listSeparator'));
}

/** 导入时会被替换掉的某个办公点的数据：「食品（现有 8 种）、设备（现有 3 种）」。 */
function describeReplaced(scope: readonly BackupScope[], counts: Counts): string {
  return ALL_SCOPES.filter((item) => scope.includes(item) && item !== 'settings')
    .map((item) =>
      i18n.t('backup.replacedCount', {
        scope: scopeLabel(item),
        number: counts[item as keyof Counts],
      }),
    )
    .join(i18n.t('format.listSeparator'));
}

/** 句子中间说「办公点 / 地点」的写法（按当前场景） */
function placeInline(): string {
  return currentTerms().placeInline;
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
  const { t } = useTranslation();
  const { lang } = useFormat();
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
      const described = describeSummary(summary, summary.scope);
      setDataNotice({
        text:
          office.multiple && !exportAllOffices
            ? t('backup.exportedOffices', {
                offices: summary.offices.map((item) => item.name).join(t('format.listSeparator')),
                summary: described,
              })
            : t('backup.exported', { summary: described }),
        tone: 'ok',
      });
      await reload();
    } catch (error) {
      setDataNotice({ text: error instanceof Error ? errorText(error, currentLanguage()) : t('backup.exportFailed'), tone: 'error' });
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
        setDataNotice({ text: t('backup.cannotImport', { file: picked.fileName, error: picked.result.error }), tone: 'error' });
        return;
      }
      setPending({ fileName: picked.fileName, data: picked.result.data, summary: picked.result.summary });
      setImportScope(picked.result.summary.scope);
      setImportOffices(picked.result.data.offices);
    } catch (error) {
      setDataNotice({ text: error instanceof Error ? errorText(error, currentLanguage()) : t('backup.pickFailed'), tone: 'error' });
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
          ? { text: t('backup.imported', { place: terms.placeInline }), tone: 'ok' }
          : { text: t('backup.importedNoUndo', { place: terms.placeInline }), tone: 'error' },
      );
      await Promise.all([reload(), office.reload()]);
      // 别的页面也跟着重新读
      notifyDataChanged();
    } catch (error) {
      setPending(null);
      setDataNotice({
        text: t('backup.importFailed', { reason: error instanceof Error ? errorText(error, currentLanguage()) : '' }).trim(),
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
      t('backup.sceneConfirm.title'),
      t('backup.sceneConfirm.message', { fileScene: SCENE_LABELS[fileScene], scene: SCENE_LABELS[scene] }),
      [
        { text: t('common.actions.cancel'), style: 'cancel' },
        { text: t('backup.sceneConfirm.import'), onPress: () => runImport() },
      ],
    );
  }

  function confirmUndo() {
    if (!data.undo) return;
    // 撤销会重建全部物品和设备，进行中的盘点对不上了，都会清掉
    const stocktakeNote = data.openStocktakes.length ? t('backup.undo.stocktakeNote') : '';
    Alert.alert(t('backup.undo.title'), t('backup.undo.message', { summary: describeSummary(data.undo), stocktakeNote }), [
      { text: t('common.actions.cancel'), style: 'cancel' },
      {
        text: t('backup.undo.confirm'),
        style: 'destructive',
        onPress: async () => {
          setBusy('undo');
          try {
            const restored = await undoLastImport(db);
            await office.reload();
            notifyDataChanged();
            setDataNotice(
              restored ? { text: t('backup.undo.done'), tone: 'ok' } : { text: t('backup.undo.missing'), tone: 'error' },
            );
            await reload();
          } catch {
            setDataNotice({ text: t('backup.undo.failed'), tone: 'error' });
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
          {t('backup.notes.localOnly')}
          {office.multiple ? t('backup.notes.perPlace', { place: terms.placeInline }) : ''}
          {t('backup.notes.sceneOnly', { scene: SCENE_LABELS[scene] })}
        </Footnote>
        {loaded ? <Footnote>{describeLastExport(data.lastExportAt)}</Footnote> : null}
      </View>
      <Card>
        {office.multiple ? (
          <View style={backupStyles.group}>
            <Label>{t('backup.exportPlaces', { place: terms.place })}</Label>
            <MultiChips
              options={office.offices.map((item) => ({ value: String(item.id), label: item.name }))}
              values={chosenExportOffices.map(String)}
              onChange={(values) => setExportOfficeIds(values.map(Number))}
            />
          </View>
        ) : null}
        <View style={backupStyles.group}>
          <Label>{t('backup.exportScope')}</Label>
          <MultiChips
            options={ALL_SCOPES.map((item) => ({ value: item, label: describeScopeItem(item, loaded ? exportCounts : null) }))}
            values={exportScope}
            onChange={setExportScope}
          />
        </View>
        <View style={backupStyles.row}>
          <Button
            title={exportScope.length === ALL_SCOPES.length && exportAllOffices ? t('backup.exportAll') : t('backup.exportSelected')}
            icon="share-outline"
            compact
            loading={busy === 'export'}
            disabled={
              (busy !== null && busy !== 'export') || exportScope.length === 0 || chosenExportOffices.length === 0
            }
            onPress={() => runExport()}
          />
          <Button
            title={t('backup.importFromFile')}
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
              {t('backup.undo.available', {
                time: formatLocalDateTime(new Date(data.undo.exportedAt), lang),
                summary: describeSummary(data.undo),
              })}
            </Text>
            <View style={backupStyles.row}>
              <Button
                title={t('backup.undo.action')}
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
        <Sheet visible title={t('backup.pending.title')} onClose={() => (busy === 'import' ? undefined : setPending(null))}>
          <Card style={backupStyles.summary}>
            <Text style={backupStyles.body} numberOfLines={2}>
              {pending.fileName}
            </Text>
            <Text style={backupStyles.hint}>
              {t('backup.pending.exportedAt', { time: formatLocalDateTime(new Date(pending.summary.exportedAt), lang) })}
            </Text>
            {pending.summary.offices.map((item) => (
              <Text key={item.name} style={backupStyles.body}>
                {t('backup.pending.officeLine', { office: item.name, summary: describeSummary(item, pending.summary.scope) })}
              </Text>
            ))}
            <Text style={backupStyles.hint}>
              {t(scene === 'home' ? 'backup.pending.contentsHome' : 'backup.pending.contents', {
                batches: pending.summary.batches,
                movements: pending.summary.movements,
                assignments: pending.summary.assignments,
                more:
                  (pending.summary.people
                    ? t('backup.pending.morePeople', { roster: terms.roster, number: pending.summary.people })
                    : '') +
                  (pending.summary.departments ? t('backup.pending.moreDepartments', { number: pending.summary.departments }) : ''),
              })}
            </Text>
          </Card>
          {pending.data.offices.length > 1 ? (
            <View style={backupStyles.group}>
              <Label>{t('backup.importPlaces', { place: terms.place })}</Label>
              <MultiChips
                options={pending.data.offices.map((name) => ({ value: name, label: name }))}
                values={importOffices}
                onChange={setImportOffices}
              />
            </View>
          ) : null}
          <View style={backupStyles.group}>
            <Label>{t('backup.importScope')}</Label>
            <MultiChips
              options={pending.summary.scope.map((item) => ({
                value: item,
                label: scopeLabel(item),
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
              title={t('common.actions.cancel')}
              variant="secondary"
              style={backupStyles.flex}
              disabled={busy === 'import'}
              onPress={() => setPending(null)}
            />
            <Button
              title={t('backup.pending.confirm')}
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
  if (!scope.length) return i18n.t('backup.importPlan.needScope');
  const dataScope = scope.filter((item) => item !== 'settings');
  const names = fileOffices.filter((name) => chosenOffices.includes(name));
  if (dataScope.length && !names.length) return i18n.t('backup.importPlan.needPlace', { place: placeInline() });
  const parts: string[] = [];
  if (dataScope.length) {
    for (const name of names) {
      parts.push(
        exists(name)
          ? i18n.t('backup.importPlan.replaced', { office: name, data: describeReplaced(dataScope, countsOf(name)) })
          : i18n.t('backup.importPlan.created', { office: name }),
      );
    }
  }
  if (scope.includes('settings')) parts.push(scopeLabel('settings'));
  const terms = currentTerms();
  const peopleNote = !dataScope.includes('devices')
    ? ''
    : mergesDepartments
      ? mergesPeople
        ? i18n.t('backup.importPlan.mergeDepartmentsAndPeople', { roster: terms.roster })
        : i18n.t('backup.importPlan.mergeDepartments')
      : mergesPeople
        ? i18n.t('backup.importPlan.mergePeople', { roster: terms.roster })
        : '';
  const stocktakeNote = clearedStocktakes.length
    ? i18n.t('backup.importPlan.stocktakesCleared', {
        offices: clearedStocktakes
          .map((name) => i18n.t('backup.importPlan.quoted', { name }))
          .join(i18n.t('format.listSeparator')),
      })
    : '';
  return i18n.t('backup.importPlan.summary', {
    parts: parts.join(i18n.t('backup.importPlan.partSeparator')),
    place: terms.placeInline,
    notes: `${peopleNote}${stocktakeNote}`,
  });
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
