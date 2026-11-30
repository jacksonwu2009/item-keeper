import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';

import { DateField } from '../../components/DateField';
import { ListCard, ListRow } from '../../components/ListRows';
import { IntegerField } from '../../components/NumberField';
import { needsRosterAdd, PersonPicker } from '../../components/PersonPicker';
import {
  Button,
  Card,
  Chip,
  Empty,
  Field,
  GroupCard,
  InfoRow,
  Screen,
  SectionTitle,
  Sheet,
} from '../../components/ui';
import {
  deleteAssignment,
  deleteDevice,
  getDevice,
  issueDevice,
  listAssignments,
  listAccessories,
  listPeople,
  returnDevice,
  setDeviceHolder,
  HOLDER_NAME_MAX,
  updateAssignment,
  type Device,
  type DeviceAssignment,
} from '../../db/devices';
import { ensurePerson, listPersons, PERSON_NAME_MAX, type Person } from '../../db/people';
import { useFocusData } from '../../hooks/useFocusData';
import { useOffice } from '../../hooks/useOffice';
import { useScene } from '../../hooks/useScene';
import { deviceCategoryLabel } from '../../i18n/builtins/devices';
import { formatDate } from '../../i18n/format';
import type { Language } from '../../i18n/languages';
import { useFormat } from '../../i18n/locale';
import { diffDays, todayStr } from '../../lib/dates';
import { hasComputerConfig } from '../../lib/devicePresets';
import { rescheduleReminders } from '../../lib/notifications';
import { describeAccessories, warrantyStatus, type Accessory } from '../../lib/warranty';
import { makeStyles, useColors } from '../../hooks/useTheme';
import { font, radius } from '../../theme';
import { errorText } from '../../i18n/serverErrors';
import { currentLanguage } from '../../i18n/current';

type SheetState =
  | { type: 'issue' }
  | { type: 'return'; assignment: DeviceAssignment }
  | { type: 'edit'; assignment: DeviceAssignment }
  | { type: 'holder' }
  | null;

/** 日期写成当前语言的；没有时写「—」 */
function dateText(value: string | null, lang: Language): string {
  return value ? formatDate(value, 'full', lang) : '—';
}

export default function DeviceDetailScreen() {
  const colors = useColors();
  const deviceDetail = useDeviceDetailStyles();
  const { t } = useTranslation();
  const { lang } = useFormat();
  const db = useSQLiteContext();
  const office = useOffice();
  const { scene } = useScene();
  // 家庭场景：不登记领用、退还，只记「谁在用」（还是存成领用记录），突出购买和保修
  const home = scene === 'home';
  const { id } = useLocalSearchParams<{ id: string }>();
  const deviceId = Number(id);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loader = useCallback(async () => {
    const [device, assignments, recent, roster, accessories] = await Promise.all([
      getDevice(db, deviceId),
      listAssignments(db, deviceId),
      listPeople(db),
      listPersons(db),
      listAccessories(db, deviceId),
    ]);
    return { device, assignments, recent, roster, accessories };
  }, [db, deviceId]);
  const [{ device, assignments, recent, roster, accessories }, reload, loaded] = useFocusData(loader, {
    device: null as Device | null,
    assignments: [] as DeviceAssignment[],
    recent: [] as string[],
    roster: [] as Person[],
    accessories: [] as Accessory[],
  });

  async function afterChange(note: string) {
    setSheet(null);
    setMessage(note);
    await reload();
  }

  /** 勾了「同时加到名单」：记录存好后把这个名字加进名单（面板里已经查过长度，这里出错也不影响已存的记录） */
  async function addToRoster(name: string) {
    await ensurePerson(db, name).catch(() => undefined);
  }

  if (!loaded) return <Stack.Screen options={{ title: '' }} />;
  if (!device) {
    return (
      <Screen>
        <Stack.Screen options={{ title: '' }} />
        <Empty icon="help-circle-outline" title={t('devices.detail.notFoundTitle')} text={t('common.missing.maybeDeleted')} />
      </Screen>
    );
  }

  const active = assignments.filter((assignment) => !assignment.returnedOn);
  const history = assignments.filter((assignment) => assignment.returnedOn);
  const outQty = active.reduce((sum, assignment) => sum + assignment.quantity, 0);
  const available = device.quantity - outQty;
  const today = todayStr();
  const warranty = warrantyStatus(device.warrantyUntil, today);
  const accessoryText = accessories.length ? describeAccessories(accessories) : null;
  // 信息里列不列芯片、内存、硬盘：电脑类的，或者填过其中一项
  const showConfig = hasComputerConfig(device.category) || !!device.chip || !!device.memory || !!device.storage;
  const categoryText = deviceCategoryLabel(device.category, lang);

  function confirmDelete() {
    if (!device) return;
    const what = home
      ? t('devices.detail.deleteMessageHome', { name: device.name })
      : t('devices.detail.deleteMessage', { name: device.name });
    Alert.alert(t('devices.detail.deleteTitle'), what, [
      { text: t('common.actions.cancel'), style: 'cancel' },
      {
        text: t('common.actions.delete'),
        style: 'destructive',
        onPress: async () => {
          await deleteDevice(db, device.id);
          rescheduleReminders(db).catch(() => undefined);
          router.back();
        },
      },
    ]);
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: device.name }} />
      <Card style={deviceDetail.summary}>
        <Text style={deviceDetail.category}>{categoryText}</Text>
        <Text style={deviceDetail.title}>{device.name}</Text>
        {device.model ? <Text style={deviceDetail.sub}>{t('devices.detail.modelLine', { model: device.model })}</Text> : null}
        {warranty ? (
          <Chip
            text={warranty.text}
            tone={warranty.level === 'expired' ? 'danger' : warranty.level === 'soon' ? 'warn' : 'ok'}
          />
        ) : null}
        {home ? (
          device.quantity > 1 ? (
            <Text style={deviceDetail.sub}>{t('devices.detail.totalLine', { count: device.quantity })}</Text>
          ) : null
        ) : (
          <>
            <View style={deviceDetail.counts}>
              <Count label={t('devices.detail.total')} value={device.quantity} />
              <Count label={t('common.status.checkedOut')} value={outQty} tone={outQty > 0 ? colors.info : undefined} />
              <Count label={t('common.status.inStock')} value={available} tone={available > 0 ? colors.ok : undefined} />
            </View>
            <Button
              title={t('devices.detail.issue')}
              icon="person-add-outline"
              onPress={() => setSheet({ type: 'issue' })}
              disabled={available <= 0}
            />
            {available <= 0 ? <Text style={deviceDetail.hint}>{t('devices.detail.allOut')}</Text> : null}
          </>
        )}
        {message ? <Text style={deviceDetail.message}>{message}</Text> : null}
      </Card>

      {home ? (
        <ListCard>
          <ListRow
            title={t('devices.holder.title')}
            value={
              active.length
                ? active.map((assignment) => assignment.person).join(t('format.listSeparator'))
                : t('devices.holder.none')
            }
            chevron
            onPress={() => setSheet({ type: 'holder' })}
          />
        </ListCard>
      ) : null}

      {home ? null : <SectionTitle title={t('devices.detail.inUse', { total: active.length })} />}
      {home ? null : active.length === 0 ? (
        <Card>
          <Text style={deviceDetail.empty}>{t('devices.detail.nobodyUsing')}</Text>
        </Card>
      ) : (
        <Card style={deviceDetail.listCard}>
          {active.map((assignment, index) => (
            <View key={assignment.id} style={[deviceDetail.assignRow, index > 0 && deviceDetail.divider]}>
              <Pressable style={deviceDetail.assignMain} onPress={() => setSheet({ type: 'edit', assignment })}>
                <Text style={deviceDetail.person}>
                  {assignment.person}
                  {assignment.quantity > 1 ? ` ×${assignment.quantity}` : ''}
                </Text>
                <Text style={deviceDetail.meta}>
                  {t('devices.assignment.issuedOnDate', { date: dateText(assignment.issuedOn, lang) })}
                  {' · '}
                  {t('devices.assignment.daysUsed', { count: Math.max(0, diffDays(today, assignment.issuedOn)) })}
                </Text>
                {assignment.note ? <Text style={deviceDetail.meta}>{assignment.note}</Text> : null}
              </Pressable>
              <Button
                title={t('devices.detail.returnAction')}
                compact
                variant="secondary"
                onPress={() => setSheet({ type: 'return', assignment })}
              />
            </View>
          ))}
        </Card>
      )}

      {!home && history.length > 0 ? (
        <>
          <SectionTitle title={t('devices.detail.history', { total: history.length })} />
          <Card style={deviceDetail.listCard}>
            {history.map((assignment, index) => (
              <Pressable
                key={assignment.id}
                onPress={() => setSheet({ type: 'edit', assignment })}
                style={[deviceDetail.assignRow, index > 0 && deviceDetail.divider]}
              >
                <View style={deviceDetail.assignMain}>
                  <Text style={deviceDetail.person}>
                    {assignment.person}
                    {assignment.quantity > 1 ? ` ×${assignment.quantity}` : ''}
                  </Text>
                  <Text style={deviceDetail.meta}>
                    {t('devices.assignment.period', {
                      issued: dateText(assignment.issuedOn, lang),
                      returned: dateText(assignment.returnedOn, lang),
                    })}
                  </Text>
                </View>
                <View style={deviceDetail.rowTag}>
                  <Chip text={t('devices.detail.returnedTag')} tone="neutral" />
                </View>
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle title={t('common.info')} />
      <GroupCard>
        {office.multiple ? (
          <InfoRow label={t(`common.terms.${scene}.placeLabel`)} value={office.officeName(device.officeId)} />
        ) : null}
        <InfoRow label={t('common.fields.deviceCategory')} value={categoryText} />
        <InfoRow label={t('common.fields.model')} value={device.model ?? '—'} />
        {showConfig ? <InfoRow label={t('common.fields.chip')} value={device.chip ?? '—'} /> : null}
        {showConfig ? <InfoRow label={t('common.fields.memory')} value={device.memory ?? '—'} /> : null}
        {showConfig ? <InfoRow label={t('common.fields.storage')} value={device.storage ?? '—'} /> : null}
        <InfoRow label={t('common.fields.serialNo')} value={device.serialNo ?? '—'} />
        <InfoRow label={t('common.fields.purchaseDate')} value={dateText(device.purchaseDate, lang)} />
        <InfoRow label={t('common.fields.invoiceNo')} value={device.invoiceNo ?? '—'} />
        <InfoRow
          label={t('common.fields.warrantyEnd')}
          value={device.warrantyUntil ? dateText(device.warrantyUntil, lang) : t('common.notRecorded')}
        />
        <InfoRow
          label={device.quantity > 1 ? t('devices.field.accessoriesEach') : t('common.fields.accessories')}
          value={accessoryText ?? t('devices.noAccessories')}
        />
        {device.note ? <InfoRow label={t('common.fields.note')} value={device.note} /> : null}
      </GroupCard>

      <View style={deviceDetail.actions}>
        <Button
          title={t('common.actions.edit')}
          icon="create-outline"
          variant="secondary"
          onPress={() => router.push({ pathname: '/device/edit/[id]', params: { id: String(device.id) } })}
          style={deviceDetail.flex}
        />
        <Button title={t('common.actions.delete')} icon="trash-outline" variant="danger" onPress={confirmDelete} style={deviceDetail.flex} />
      </View>

      {sheet?.type === 'holder' ? (
        <HolderSheet
          current={active.length === 1 ? active[0].person : ''}
          hasHolder={active.length > 0}
          roster={roster}
          recent={recent}
          onClose={() => setSheet(null)}
          onSubmit={async (person, addPerson) => {
            await setDeviceHolder(db, device.id, person);
            if (person && addPerson) await addToRoster(person);
            await afterChange(person ? t('devices.holder.changedToast', { name: person.trim() }) : t('devices.holder.clearedToast'));
          }}
        />
      ) : null}
      {sheet?.type === 'issue' ? (
        <AssignmentSheet
          title={t('devices.detail.issue')}
          roster={roster}
          recent={recent}
          maxQuantity={available}
          accessoryText={accessoryText}
          onClose={() => setSheet(null)}
          onSubmit={async (input, addPerson) => {
            await issueDevice(db, device.id, input);
            if (addPerson) await addToRoster(input.person);
            await afterChange(t('devices.detail.issuedToast', { person: input.person, count: input.quantity }));
          }}
        />
      ) : null}
      {sheet?.type === 'edit' ? (
        <AssignmentSheet
          title={t('devices.detail.editAssignment')}
          roster={roster}
          recent={recent}
          maxQuantity={sheet.assignment.returnedOn ? device.quantity : available + sheet.assignment.quantity}
          initial={sheet.assignment}
          onClose={() => setSheet(null)}
          onSubmit={async (input, addPerson) => {
            await updateAssignment(db, sheet.assignment.id, input);
            if (addPerson) await addToRoster(input.person);
            await afterChange(t('devices.detail.assignmentUpdated'));
          }}
          onDelete={async () => {
            await deleteAssignment(db, sheet.assignment.id);
            await afterChange(t('devices.detail.assignmentDeleted'));
          }}
        />
      ) : null}
      {sheet?.type === 'return' ? (
        <ReturnSheet
          assignment={sheet.assignment}
          accessoryText={accessoryText}
          onClose={() => setSheet(null)}
          onSubmit={async (returnedOn, quantity) => {
            await returnDevice(db, sheet.assignment.id, returnedOn, quantity);
            await afterChange(t('devices.detail.returnedToast', { person: sheet.assignment.person, count: quantity }));
          }}
        />
      ) : null}
    </Screen>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: string }) {
  const deviceDetail = useDeviceDetailStyles();
  return (
    <View style={deviceDetail.count}>
      <Text style={[deviceDetail.countValue, tone ? { color: tone } : null]}>{value}</Text>
      <Text style={deviceDetail.countLabel}>{label}</Text>
    </View>
  );
}

/**
 * 家庭场景的「谁在用」：填个名字（或从家庭成员里点选），不用日期、不用归还；清空就是没人在用。
 * 名字不在家庭成员里时可以顺手加进去（默认勾上）。
 */
function HolderSheet({
  current,
  hasHolder,
  roster,
  recent,
  onClose,
  onSubmit,
}: {
  current: string;
  hasHolder: boolean;
  roster: Person[];
  recent: string[];
  onClose: () => void;
  /** addToRoster：保存时把这个名字一起加进家庭成员 */
  onSubmit: (person: string | null, addToRoster: boolean) => Promise<void>;
}) {
  const deviceDetail = useDeviceDetailStyles();
  const { t } = useTranslation();
  const [name, setName] = useState(current);
  // 已经有人在用时先不勾「同时加到家庭成员」，要加自己勾
  const [addToRoster, setAddToRoster] = useState(!current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(person: string | null) {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(person, !!person && addToRoster && needsRosterAdd(roster, person));
    } catch (caught) {
      setError(caught instanceof Error ? errorText(caught, currentLanguage()) : t('devices.holder.saveFailed'));
      setBusy(false);
    }
  }

  return (
    <Sheet visible title={t('devices.holder.title')} onClose={onClose}>
      <Field
        label={t('devices.holder.nameLabel')}
        value={name}
        onChangeText={setName}
        placeholder={t('devices.holder.namePlaceholder')}
        maxLength={HOLDER_NAME_MAX}
      />
      <PersonPicker
        value={name}
        onChange={setName}
        roster={roster}
        recent={recent}
        addToRoster={addToRoster}
        onAddToRosterChange={setAddToRoster}
      />
      <Text style={deviceDetail.hint}>{t('devices.holder.hint')}</Text>
      {error ? <Text style={deviceDetail.error}>{error}</Text> : null}
      <View style={deviceDetail.actions}>
        <Button
          title={t('devices.holder.clear')}
          variant="secondary"
          disabled={!hasHolder || busy}
          onPress={() => submit(null)}
          style={deviceDetail.flex}
        />
        <Button
          title={t('common.actions.save')}
          loading={busy}
          disabled={!name.trim()}
          onPress={() => submit(name)}
          style={deviceDetail.flex}
        />
      </View>
    </Sheet>
  );
}

function AssignmentSheet({
  title,
  roster,
  recent,
  maxQuantity,
  accessoryText,
  initial,
  onClose,
  onSubmit,
  onDelete,
}: {
  title: string;
  /** 员工名单 */
  roster: Person[];
  /** 最近用过的名字（名单空时列这些） */
  recent: string[];
  maxQuantity: number;
  /** 随设备一起领走的配件说明，领用时提示一下 */
  accessoryText?: string | null;
  initial?: DeviceAssignment;
  onClose: () => void;
  /** addToRoster：保存时把使用人一起加进员工名单 */
  onSubmit: (
    input: {
      person: string;
      quantity: number;
      issuedOn: string;
      returnedOn: string | null;
      note: string | null;
    },
    addToRoster: boolean,
  ) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const deviceDetail = useDeviceDetailStyles();
  const { t } = useTranslation();
  const { scene } = useScene();
  const [person, setPerson] = useState(initial?.person ?? '');
  // 修改已有记录时先不勾「同时加到员工名单」，要加自己勾
  const [addToRoster, setAddToRoster] = useState(!initial);
  const [quantity, setQuantity] = useState<number | null>(initial?.quantity ?? 1);
  const [issuedOn, setIssuedOn] = useState<string | null>(initial?.issuedOn ?? todayStr());
  const [returnedOn, setReturnedOn] = useState<string | null>(initial?.returnedOn ?? null);
  const [note, setNote] = useState(initial?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    if (!person.trim()) return setError(t('devices.assignment.personRequired'));
    if (quantity === null) return setError(t('devices.assignment.quantityRequired', { max: Math.max(1, maxQuantity) }));
    if (!issuedOn) return setError(t('devices.assignment.issuedOnRequired'));
    if (returnedOn && returnedOn < issuedOn) return setError(t('devices.error.returnBeforeIssue'));
    const addPerson = addToRoster && needsRosterAdd(roster, person);
    if (addPerson && person.trim().length > PERSON_NAME_MAX) {
      return setError(
        t('devices.assignment.nameTooLongForRoster', { max: PERSON_NAME_MAX, roster: t(`common.terms.${scene}.roster`) }),
      );
    }
    setBusy(true);
    try {
      await onSubmit({ person, quantity, issuedOn, returnedOn, note: note || null }, addPerson);
    } catch (submitError) {
      setError(submitError instanceof Error ? errorText(submitError, currentLanguage()) : t('common.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible title={title} onClose={onClose}>
      {accessoryText && !initial ? (
        <View style={deviceDetail.accessoryNote}>
          <Text style={deviceDetail.accessoryNoteText}>{t('devices.assignment.takeWith', { accessories: accessoryText })}</Text>
        </View>
      ) : null}
      <Field
        label={t('common.fields.person')}
        required
        value={person}
        onChangeText={setPerson}
        placeholder={t('devices.assignment.personPlaceholder')}
      />
      <PersonPicker
        value={person}
        onChange={setPerson}
        roster={roster}
        recent={recent}
        addToRoster={addToRoster}
        onAddToRosterChange={setAddToRoster}
      />
      {maxQuantity > 1 || (initial?.quantity ?? 1) > 1 ? (
        <IntegerField
          label={t('common.fields.quantity')}
          value={quantity}
          onChange={setQuantity}
          min={1}
          max={Math.max(1, maxQuantity)}
          suffix={t('common.deviceUnit')}
          hint={t('devices.assignment.maxQuantity', { count: Math.max(1, maxQuantity) })}
        />
      ) : null}
      <DateField label={t('common.fields.issuedOn')} required value={issuedOn} onChange={setIssuedOn} />
      {initial ? (
        <DateField
          label={t('common.fields.returnedOn')}
          value={returnedOn}
          onChange={setReturnedOn}
          clearable
          placeholder={t('devices.assignment.notReturned')}
          minimumDate={issuedOn}
        />
      ) : null}
      <Field
        label={t('common.fields.note')}
        value={note}
        onChangeText={setNote}
        placeholder={t('devices.assignment.notePlaceholder')}
      />
      {error ? <Text style={deviceDetail.error}>{error}</Text> : null}
      <View style={deviceDetail.actions}>
        {onDelete ? (
          <Button
            title={t('devices.assignment.deleteRecord')}
            variant="danger"
            style={deviceDetail.flex}
            onPress={() =>
              Alert.alert(t('devices.assignment.deleteRecordTitle'), t('devices.assignment.deleteRecordMessage'), [
                { text: t('common.actions.cancel'), style: 'cancel' },
                { text: t('common.actions.delete'), style: 'destructive', onPress: () => onDelete() },
              ])
            }
          />
        ) : null}
        <Button title={t('common.actions.save')} onPress={submit} loading={busy} style={deviceDetail.flex} />
      </View>
    </Sheet>
  );
}

function ReturnSheet({
  assignment,
  accessoryText,
  onClose,
  onSubmit,
}: {
  assignment: DeviceAssignment;
  /** 退还时提示核对的配件 */
  accessoryText: string | null;
  onClose: () => void;
  onSubmit: (returnedOn: string, quantity: number) => Promise<void>;
}) {
  const deviceDetail = useDeviceDetailStyles();
  const { t } = useTranslation();
  const { lang } = useFormat();
  const [returnedOn, setReturnedOn] = useState<string | null>(todayStr());
  const [quantity, setQuantity] = useState<number | null>(assignment.quantity);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Sheet visible title={t('devices.assignment.returnTitle', { person: assignment.person })} onClose={onClose}>
      <Text style={deviceDetail.meta}>
        {t('devices.assignment.issuedOnDate', { date: dateText(assignment.issuedOn, lang) })}
      </Text>
      {accessoryText ? (
        <View style={deviceDetail.accessoryNote}>
          <Text style={deviceDetail.accessoryNoteText}>
            {assignment.quantity > 1
              ? t('devices.assignment.checkAccessoriesEach', { accessories: accessoryText })
              : t('devices.assignment.checkAccessories', { accessories: accessoryText })}
          </Text>
        </View>
      ) : null}
      <DateField
        label={t('common.fields.returnedOn')}
        required
        value={returnedOn}
        onChange={setReturnedOn}
        minimumDate={assignment.issuedOn}
      />
      {assignment.quantity > 1 ? (
        <IntegerField
          label={t('devices.field.returnQuantity')}
          value={quantity}
          onChange={setQuantity}
          min={1}
          max={assignment.quantity}
          suffix={t('common.deviceUnit')}
          hint={t('devices.assignment.returnQuantityHint', { count: assignment.quantity })}
        />
      ) : null}
      {error ? <Text style={deviceDetail.error}>{error}</Text> : null}
      <Button
        title={t('devices.assignment.confirmReturn')}
        loading={busy}
        onPress={async () => {
          setError(null);
          if (!returnedOn) return setError(t('devices.assignment.returnedOnRequired'));
          if (quantity === null) return setError(t('devices.assignment.returnQuantityRequired', { max: assignment.quantity }));
          setBusy(true);
          try {
            await onSubmit(returnedOn, quantity);
          } catch (submitError) {
            setError(submitError instanceof Error ? errorText(submitError, currentLanguage()) : t('common.saveFailed'));
          } finally {
            setBusy(false);
          }
        }}
      />
    </Sheet>
  );
}

// 照鸿蒙版 DeviceDetailPage.ets：顶上一张大卡片（类别、名称、型号、保修、三个大数字、登记领用）；
// 正在使用、领用记录是不留内边距的白卡片，行自己留边距，行间分隔线从左边 16 开始、右边到头；
// 信息是分组卡片。领用、退还面板照 AssignmentSheets.ets：配件提示是浅蓝底的一段话
const useDeviceDetailStyles = makeStyles((colors) => ({
  flex: { flex: 1, minWidth: 0 },
  summary: { gap: 8 },
  category: { fontSize: font.small, color: colors.accent, fontWeight: '700' },
  title: { fontSize: font.title, fontWeight: '700', color: colors.ink },
  sub: { fontSize: font.small, color: colors.muted },
  counts: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSunken,
    borderRadius: radius.md,
    marginVertical: 4,
  },
  count: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 8 },
  countValue: { fontSize: font.title, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  countLabel: { fontSize: font.small, color: colors.muted },
  hint: { fontSize: font.small, color: colors.faint },
  message: { fontSize: font.small, color: colors.ok, fontWeight: '500' },
  empty: { fontSize: font.small, color: colors.muted },
  listCard: { padding: 0, gap: 0, overflow: 'hidden' },
  // 行左边用外边距空出 16：上面的分隔线也就从 16 开始、右边到头
  assignRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingVertical: 8,
    marginLeft: 16,
    paddingRight: 12,
  },
  assignMain: { flex: 1, minWidth: 0, gap: 2, paddingVertical: 4 },
  // 标签自己是靠上对齐的（alignSelf: flex-start），套一层才能和鸿蒙版一样在行里上下居中
  rowTag: { justifyContent: 'center' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  person: { fontSize: font.body, fontWeight: '500', color: colors.ink },
  meta: { fontSize: font.small, color: colors.muted },
  actions: { flexDirection: 'row', gap: 12 },
  error: { fontSize: font.small, color: colors.danger },
  accessoryNote: { backgroundColor: colors.infoSoft, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 8 },
  accessoryNoteText: { fontSize: font.small, color: colors.info, lineHeight: 19 },
}));
