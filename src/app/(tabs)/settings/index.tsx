import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { router } from 'expo-router';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Linking, Platform, View } from 'react-native';
import { Text } from '../../../components/Text';

import { describeLastExport } from '../../../components/BackupManager';
import { ColorModeOptions } from '../../../components/ColorModeOptions';
import { TimePickerSheet } from '../../../components/DateField';
import { IntegerField } from '../../../components/NumberField';
import { SceneOptions } from '../../../components/SceneOptions';
import { Footnote, ListCard, ListRow, ToggleRow } from '../../../components/ListRows';
import { Button, Card, Screen, SectionTitle, Segmented, Sheet } from '../../../components/ui';
import { countPersons } from '../../../db/people';
import { DEFAULT_SETTINGS, getLastExportAt, getSettings, saveSettings, type AppSettings } from '../../../db/settings';
import { useFocusData } from '../../../hooks/useFocusData';
import { useOffice } from '../../../hooks/useOffice';
import { useScene } from '../../../hooks/useScene';
import { currencyName } from '../../../i18n/format';
import { LANGUAGE_NATIVE_NAMES } from '../../../i18n/languages';
import { useLocale } from '../../../i18n/locale';
import { colorModeLabel } from '../../../lib/colorMode';
import { formatTime } from '../../../lib/dates';
import {
  getPermissionState,
  requestPermission,
  rescheduleReminders,
  sendTestNotification,
  type PermissionState,
} from '../../../lib/notifications';
import { SCENE_LABELS } from '../../../lib/terms';
import { makeStyles, useColorMode, useColors } from '../../../hooks/useTheme';
import { font } from '../../../theme';

/** 「多久提醒一次」的几个选项（天数） */
const REPEAT_DAYS = [1, 2, 3, 7];

function repeatOptions(t: TFunction) {
  return REPEAT_DAYS.map((days) => ({
    value: days,
    label:
      days === 1
        ? t('settings.reminders.repeatDaily')
        : days === 7
          ? t('settings.reminders.repeatWeekly')
          : t('settings.reminders.repeatOption', { count: days }),
  }));
}

/** 「多久提醒一次」一行右边：选项里有的用选项的说法，别的天数（比如导入来的）写「每 N 天」 */
function repeatLabel(t: TFunction, days: number): string {
  return repeatOptions(t).find((option) => option.value === days)?.label ?? t('settings.reminders.repeatValue', { count: days });
}

/** 「到期前几天开始提醒」一行右边：0 天就是到期当天（和鸿蒙版一样的说法） */
function expiryLeadSummary(t: TFunction, days: number): string {
  return days > 0 ? t('settings.reminders.leadValue', { count: days }) : t('settings.reminders.leadSameDay');
}

/** 备份提醒一行右边：0 是不提醒（和鸿蒙版一样的说法） */
function backupReminderSummary(t: TFunction, days: number): string {
  return days > 0 ? t('settings.data.backupReminderValue', { count: days }) : t('settings.data.backupReminderOff');
}

/** 点一行打开的改值面板：到期前几天、多久提醒一次、提醒时间、备份提醒天数、新物品默认库存下限 */
type ValueSheet = 'expiryLead' | 'repeat' | 'time' | 'backupDays' | 'lowStock' | 'scene' | 'colorMode';

/**
 * 设置页，结构照鸿蒙版 SettingsTab：一项一行，开关在行内，数值、频率、时间点开底部面板改（面板里还是原来的输入框、分段、时间框，
 * 改了马上存，和原来一样）；导入导出、办公点各是一行，点进单独的页面。
 * 分组顺序：提醒 → 通知 → 录入 → 数据 → 通用。「通用」放使用场景、办公点（家庭场景叫地点）、人员名单（员工名单 / 家庭成员）和颜色模式：都很少改，放最下面；
 * 办公点只有一个时右上角没有切换，这一行是加第二个的入口。
 * 提醒、备份提醒这些设置是当前场景自己的（两个场景各一个库），换了场景这里显示的是另一套。
 * 语言、币种、颜色模式是整个 App 一份（两个场景共用，只存在本机，见 i18n/locale.ts、hooks/useTheme），不在场景的库里。
 * 文案在 locales/<语言>/settings.json（docs/i18n.md）。
 */
export default function SettingsScreen() {
  const { t } = useTranslation();
  const locale = useLocale();
  const isWeb = Platform.OS === 'web';
  const colors = useColors();
  const setStyles = useSetStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const { scene, terms, choose } = useScene();
  const loader = useCallback(async () => {
    const [settings, permission, lastExportAt, peopleCount] = await Promise.all([
      getSettings(db),
      getPermissionState().catch((): PermissionState => 'undetermined'),
      getLastExportAt(db),
      countPersons(db),
    ]);
    return { settings, permission, lastExportAt, peopleCount };
  }, [db]);
  const [data, reload] = useFocusData(loader, {
    settings: DEFAULT_SETTINGS,
    permission: 'granted' as PermissionState,
    lastExportAt: null as string | null,
    peopleCount: 0,
  });
  const [settings, setSettings] = useState<AppSettings | null>(null);
  // 重新读到设置时（回到这页；导入导出页导入了提醒设置也会换掉库里的值），丢掉本页刚改时记的值，以库里读到的为准。
  // 原来导入在本页里做，导入完直接清掉；挪到单独的页面后改成在这里清
  const [loadedSettings, setLoadedSettings] = useState(data.settings);
  if (loadedSettings !== data.settings) {
    setLoadedSettings(data.settings);
    setSettings(null);
  }
  const [notice, setNotice] = useState<string | null>(null);
  const [valueSheet, setValueSheet] = useState<ValueSheet | null>(null);
  const [sceneBusy, setSceneBusy] = useState(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const colorMode = useColorMode();
  const [colorModeError, setColorModeError] = useState(false);
  const current = settings ?? data.settings;
  /** 到期提醒、库存提醒至少开着一个：「多久提醒一次」「提醒时间」才用得上 */
  const reminderOn = current.expiryEnabled || current.lowStockEnabled;

  async function update(patch: Partial<AppSettings>) {
    setSettings({ ...current, ...patch });
    await saveSettings(db, patch);
    rescheduleReminders(db).catch(() => undefined);
  }

  async function enableNotifications() {
    const state = await requestPermission();
    if (state === 'denied') await Linking.openSettings();
    await rescheduleReminders(db).catch(() => undefined);
    await reload();
  }

  const closeSheet = () => setValueSheet(null);

  return (
    <Screen largeTitle>
      <SectionTitle title={t('settings.sections.reminders')} />
      <View style={setStyles.group}>
        <ListCard>
          <ToggleRow
            title={t('settings.reminders.expiry')}
            description={scene === 'home' ? t('settings.reminders.expiryHintHome') : t('settings.reminders.expiryHint')}
            value={current.expiryEnabled}
            onChange={(value) => update({ expiryEnabled: value })}
          />
          {/* 关着到期提醒时，「到期前几天」用不上，不显示 */}
          {current.expiryEnabled ? (
            <ListRow
              title={t('settings.reminders.lead')}
              subtitle={t('settings.reminders.leadHint')}
              value={expiryLeadSummary(t, current.expiryLeadDays)}
              chevron
              onPress={() => setValueSheet('expiryLead')}
            />
          ) : null}
          <ToggleRow
            title={t('settings.reminders.lowStock')}
            description={t('settings.reminders.lowStockHint')}
            value={current.lowStockEnabled}
            onChange={(value) => update({ lowStockEnabled: value })}
          />
          {/* 多久一次、几点提醒是到期提醒和库存提醒共用的：两个都关着时不显示 */}
          {reminderOn ? (
            <ListRow
              title={t('settings.reminders.repeat')}
              value={repeatLabel(t, current.repeatEveryDays)}
              chevron
              onPress={() => setValueSheet('repeat')}
            />
          ) : null}
          {reminderOn ? (
            <ListRow
              title={t('settings.reminders.time')}
              value={formatTime(current.reminderHour, current.reminderMinute)}
              chevron
              onPress={() => setValueSheet('time')}
            />
          ) : null}
        </ListCard>
        {reminderOn ? <Footnote>{t('settings.reminders.repeatHint')}</Footnote> : null}
      </View>

      <SectionTitle title={t('settings.sections.notifications')} />
      <Card>
        <View style={setStyles.permissionRow}>
          <Ionicons
            name={data.permission === 'granted' ? 'notifications-outline' : 'warning-outline'}
            size={18}
            color={data.permission === 'granted' ? colors.ok : colors.warn}
          />
          <Text style={setStyles.body}>
            {data.permission === 'granted'
              ? t('settings.notifications.on')
              : data.permission === 'denied'
                ? t('settings.notifications.denied')
                : t('settings.notifications.undetermined')}
          </Text>
        </View>
        <View style={setStyles.row}>
          {data.permission !== 'granted' ? (
            <Button
              title={data.permission === 'denied' ? t('settings.notifications.openSettings') : t('settings.notifications.enable')}
              compact
              onPress={() => enableNotifications().catch(() => undefined)}
            />
          ) : (
            <Button
              title={t('settings.notifications.test')}
              compact
              variant="secondary"
              onPress={() =>
                sendTestNotification()
                  .then(() => setNotice(t('settings.notifications.testSent')))
                  .catch(() => setNotice(t('settings.notifications.testFailed')))
              }
            />
          )}
        </View>
        {notice ? <Text style={setStyles.hint}>{notice}</Text> : null}
      </Card>

      <SectionTitle title={t('settings.sections.entry')} />
      <ListCard>
        <ListRow
          title={t('settings.entry.lowStockDefault')}
          value={String(current.defaultLowStockThreshold)}
          chevron
          onPress={() => setValueSheet('lowStock')}
        />
        <ToggleRow
          title={t('settings.entry.onlineLookup')}
          description={t('settings.entry.onlineLookupHint')}
          value={current.onlineLookup}
          onChange={(value) => update({ onlineLookup: value })}
        />
      </ListCard>

      <SectionTitle title={t('settings.sections.data')} />
      <ListCard>
        <ListRow
          title={t('settings.data.backup')}
          subtitle={describeLastExport(data.lastExportAt)}
          chevron
          onPress={() => router.push('/backup')}
        />
        <ListRow
          title={t('settings.data.backupReminder')}
          value={backupReminderSummary(t, current.backupReminderDays)}
          chevron
          onPress={() => setValueSheet('backupDays')}
        />
      </ListCard>

      <SectionTitle title={t('settings.sections.general')} />
      <ListCard>
        <ListRow
          title={t('settings.general.scene')}
          subtitle={t('settings.general.sceneHint')}
          value={SCENE_LABELS[scene]}
          chevron
          onPress={() => {
            setSceneError(null);
            setValueSheet('scene');
          }}
        />
        <ListRow
          title={terms.place}
          subtitle={t('settings.general.placeHint', { place: terms.placeInline })}
          value={t('settings.offices.count', { count: office.offices.length })}
          chevron
          onPress={() => router.push('/offices')}
        />
        <ListRow
          title={terms.roster}
          subtitle={scene === 'home' ? t('settings.general.rosterHintHome') : t('settings.general.rosterHintOffice')}
          value={t('settings.general.peopleCount', { count: data.peopleCount })}
          chevron
          onPress={() => router.push('/people')}
        />
        <ListRow
          title={t('settings.general.language')}
          value={
            locale.languageSetting === 'system'
              ? t(isWeb ? 'settings.language.systemWeb' : 'settings.language.system')
              : LANGUAGE_NATIVE_NAMES[locale.languageSetting]
          }
          chevron
          onPress={() => router.push('/language')}
        />
        <ListRow
          title={t('settings.general.currency')}
          value={currencyName(locale.currency, locale.language)}
          chevron
          onPress={() => router.push('/currency')}
        />
        <ListRow
          title={t('settings.general.colorMode')}
          value={colorModeLabel(colorMode)}
          chevron
          onPress={() => {
            setColorModeError(false);
            setValueSheet('colorMode');
          }}
        />
      </ListCard>

      <Text style={setStyles.footer}>{t('settings.general.appVersion', { version: Constants.expoConfig?.version ?? '' })}</Text>

      {/* 改值面板：里面的输入框、分段、时间框和原来设置页里的一样，改了马上存；关掉面板行上就是新值 */}
      {valueSheet === 'expiryLead' ? (
        <Sheet visible title={t('settings.reminders.lead')} onClose={closeSheet}>
          <IntegerField
            accessibilityLabel={t('settings.reminders.lead')}
            value={current.expiryLeadDays}
            onChange={(value) => (value === null ? undefined : update({ expiryLeadDays: value }))}
            min={0}
            max={90}
            suffix={t('settings.daysUnit')}
            hint={t('settings.reminders.leadHint')}
          />
        </Sheet>
      ) : null}
      {valueSheet === 'repeat' ? (
        <Sheet visible title={t('settings.reminders.repeat')} onClose={closeSheet}>
          <View style={setStyles.group}>
            <Segmented
              options={repeatOptions(t)}
              value={current.repeatEveryDays}
              onChange={(value) => update({ repeatEveryDays: value })}
            />
            <Text style={setStyles.hint}>{t('settings.reminders.repeatHint')}</Text>
          </View>
        </Sheet>
      ) : null}
      {/* 提醒时间：点一行直接弹时、分滚轮 */}
      {valueSheet === 'time' ? (
        <TimePickerSheet
          title={t('settings.reminders.time')}
          hour={current.reminderHour}
          minute={current.reminderMinute}
          onChange={(hour, minute) => update({ reminderHour: hour, reminderMinute: minute })}
          onClose={closeSheet}
        />
      ) : null}
      {valueSheet === 'backupDays' ? (
        <Sheet visible title={t('settings.data.backupReminder')} onClose={closeSheet}>
          <IntegerField
            accessibilityLabel={t('settings.data.backupReminderField')}
            value={current.backupReminderDays}
            onChange={(value) => (value === null ? undefined : update({ backupReminderDays: value }))}
            min={0}
            max={365}
            step={10}
            suffix={t('settings.daysUnit')}
            hint={t('settings.data.backupReminderHint', { place: terms.placeInline })}
          />
        </Sheet>
      ) : null}
      {valueSheet === 'scene' ? (
        <Sheet visible title={t('settings.general.scene')} onClose={closeSheet}>
          <View style={setStyles.group}>
            <SceneOptions
              value={scene}
              disabled={sceneBusy}
              onChoose={(next) => {
                if (next === scene) return closeSheet();
                setSceneBusy(true);
                setSceneError(null);
                // 换成功后整个界面按另一个场景的库重新挂上、重新读数据，这个面板也就没了
                choose(next)
                  .then(closeSheet)
                  .catch(() => setSceneError(t('settings.scene.saveFailed')))
                  .finally(() => setSceneBusy(false));
              }}
            />
            {sceneError ? <Text style={setStyles.error}>{sceneError}</Text> : null}
            <Text style={setStyles.hint}>{t('settings.scene.hint')}</Text>
          </View>
        </Sheet>
      ) : null}
      {valueSheet === 'colorMode' ? (
        <Sheet visible title={t('settings.general.colorMode')} onClose={closeSheet}>
          <View style={setStyles.group}>
            <ColorModeOptions onSaveFailed={() => setColorModeError(true)} />
            {colorModeError ? <Text style={setStyles.error}>{t('settings.saveFailedApp')}</Text> : null}
            <Text style={setStyles.hint}>{t('settings.colorMode.savedScenes')}</Text>
          </View>
        </Sheet>
      ) : null}
      {valueSheet === 'lowStock' ? (
        <Sheet visible title={t('settings.entry.lowStockDefault')} onClose={closeSheet}>
          <IntegerField
            accessibilityLabel={t('settings.entry.lowStockDefault')}
            value={current.defaultLowStockThreshold}
            onChange={(value) => (value === null ? undefined : update({ defaultLowStockThreshold: value }))}
            min={0}
            max={99}
          />
        </Sheet>
      ) : null}
    </Screen>
  );
}

const useSetStyles = makeStyles((colors) => ({
  group: { gap: 8 },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  permissionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  body: { flex: 1, fontSize: font.body, color: colors.ink },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  error: { fontSize: font.small, color: colors.danger },
  footer: { fontSize: font.small, color: colors.faint, textAlign: 'center', marginTop: 8 },
}));
