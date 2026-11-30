import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { Text } from '../../../components/Text';

import { ListPlaceholder, PlaceholderBar } from '../../../components/ListPlaceholder';
import { ReminderCard, ReminderMoreRow, ReminderRow } from '../../../components/ReminderRows';
import { Button, Card, Screen, SectionTitle, toneColors, type IconName, type Tone } from '../../../components/ui';
import { readReminderSummary, type ReminderGroupSummary, type ReminderSummary } from '../../../db/reminderSummary';
import { DEFAULT_SETTINGS, getDataSince, getLastExportAt, getSettings } from '../../../db/settings';
import { useFocusData } from '../../../hooks/useFocusData';
import { useOffice } from '../../../hooks/useOffice';
import { useScene } from '../../../hooks/useScene';
import { backupMessage, backupStatus } from '../../../lib/backupReminder';
import { formatDate } from '../../../i18n/format';
import { useFormat } from '../../../i18n/locale';
import { formatShortDate, formatTime, todayStr } from '../../../lib/dates';
import { getPermissionState, requestPermission, rescheduleReminders, type PermissionState } from '../../../lib/notifications';
import {
  expiryRowText,
  lowStockRowText,
  REMINDER_GROUP_TITLES,
  shortDateIn,
  warrantyChipText,
  type ReminderGroup,
} from '../../../lib/reminderList';
import type { ExpiryEntry, PlanProduct } from '../../../lib/reminderPlan';
import { prefetchReminderGroup } from '../../../lib/reminderGroupOpen';
import { prefetchReportHome } from '../../../lib/reportHomeOpen';
import { prefetchStockDetail } from '../../../lib/stockDetailOpen';
import { splashHomeDrawn, useSplashSettled } from '../../../lib/splash';
import { makeStyles, useColors } from '../../../hooks/useTheme';
import { font, radius } from '../../../theme';

/** 窗口至少这么宽（平板、电脑）时四个数字排一行，手机上两行两列 */
const TILES_ONE_ROW_MIN_WIDTH = 600;
/** 首页读好、在前台这么久（毫秒）没离开，才先把报表首页读好：刚回到首页马上点别处时，不让它排在别的页面读数前面 */
const REPORT_PRELOAD_IDLE_MS = 1000;

function openProduct(product: PlanProduct) {
  if (product.id !== undefined) router.push({ pathname: '/stock/[id]', params: { id: String(product.id) } });
}

/** 打开某一组的完整列表（提醒页每组只显示前几样） */
function openGroup(group: ReminderGroup) {
  router.push({ pathname: '/reminders/[group]', params: { group } });
}

/** 借出中的设备不在提醒页逐台列：打开设备页，按使用人看（at 让再点一次也会切过去） */
function openBorrowedDevices() {
  router.navigate({ pathname: '/devices', params: { view: 'person', at: String(Date.now()) } });
}

/** 还没读到数据时：没有要提醒的 */
const EMPTY_SUMMARY: ReminderSummary = {
  today: todayStr(),
  expired: { count: 0, showKind: false, items: [] },
  expiring: { count: 0, showKind: false, items: [] },
  lowStock: { count: 0, showKind: false, items: [] },
  warrantySoon: { count: 0, showKind: false, items: [] },
  productCount: 0,
  borrowed: 0,
  nextReminderDay: null,
};

export default function RemindersScreen() {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const colors = useColors();
  const dash = useDashStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const { scene } = useScene();
  // 家庭场景：设备不看借出，看保修快到期的
  const home = scene === 'home';
  const windowSize = useWindowDimensions();
  const tilesInOneRow = windowSize.width >= TILES_ONE_ROW_MIN_WIDTH;
  // 安卓窗口一显示出来，滚动视图会自己亮出右边的滚动条、约 1 秒后再淡掉：冷启动时就是开屏刚淡完，首页右边又多出一条再消失。
  // 开屏完全收好以前不开滚动条（不开时不会亮出来），收好以后再开（开的时候也不会亮出来，滚动时照常显示）
  const splashSettled = useSplashSettled();
  const officeFilter = office.filterId;
  const showOffice = office.multiple && officeFilter === null;
  const loader = useCallback(async () => {
    const settings = await getSettings(db);
    // 各组条数、每组前几样、下次提醒都在库里直接算好（db/reminderSummary.ts，不把全部物品、批次读进来）；
    // 回到前台、数据变了都会重读（数据没变过、今天和下次提醒从哪天找起也没变的，用上次读的）
    const [summary, permission, lastExportAt, dataSince] = await Promise.all([
      readReminderSummary(db, officeFilter, settings, home),
      getPermissionState().catch((): PermissionState => 'undetermined'),
      getLastExportAt(db),
      getDataSince(db),
    ]);
    return { settings, summary, permission, lastExportAt, dataSince };
  }, [db, officeFilter, home]);
  const [data, reload, loaded] = useFocusData(loader, {
    settings: DEFAULT_SETTINGS,
    summary: EMPTY_SUMMARY,
    permission: 'granted' as PermissionState,
    lastExportAt: null as string | null,
    dataSince: null as string | null,
  });
  const { settings, summary, permission } = data;

  // 首页读好以后空闲时先把报表首页「本月」读好（lib/reportHomeOpen）：点「报表」时多半不用再读库。
  // 首页每次重读完（回到首页、数据变了）都再来一次，数据没变过的只查一下版本；网页版不提前读（读了也用不上）
  const homeRead = loaded ? data : null;
  useFocusEffect(
    useCallback(() => {
      if (homeRead === null || Platform.OS === 'web') return undefined;
      const timer = setTimeout(() => prefetchReportHome(db, officeFilter), REPORT_PRELOAD_IDLE_MS);
      return () => clearTimeout(timer);
    }, [homeRead, db, officeFilter]),
  );
  const { today, expired, expiring, lowStock, nextReminderDay, warrantySoon } = summary;
  // 手指按下某一组的数字块、「查看全部」时就开始读那一组的明细页（lib/reminderGroupOpen，条件和明细页打开后的一样）；
  // 碰到某一行物品就开始读那样东西的详情（lib/stockDetailOpen）
  const prefetchGroup = (group: ReminderGroup) => prefetchReminderGroup(db, { officeId: officeFilter, group, homeScene: home, showOffice });
  const prefetchProduct = (product: PlanProduct) => {
    if (product.id !== undefined) prefetchStockDetail(db, product.id);
  };

  const now = new Date();
  const backup = backupStatus({
    lastExportAt: data.lastExportAt,
    dataSince: data.dataSince,
    reminderDays: settings.backupReminderDays,
    now,
  });
  const attention = expired.count + expiring.count + lowStock.count + warrantySoon.count;

  async function enableNotifications() {
    const state = await requestPermission();
    if (state === 'denied') Linking.openSettings().catch(() => undefined);
    await rescheduleReminders(db).catch(() => undefined);
    await reload();
  }

  const repeatText = settings.repeatEveryDays === 1 ? t('home.next.daily') : t('home.next.everyDays', { count: settings.repeatEveryDays });
  const reminderTime = formatTime(settings.reminderHour, settings.reminderMinute);

  return (
    <Screen largeTitle showsScrollBar={splashSettled}>
      <View>
        <Text style={dash.date}>{formatDate({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }, 'monthDayWeekday', lang)}</Text>
        <Text style={dash.headline}>
          {/* 还没读到时放一个全角空格占住这一行的高度（i18n-allow: 占位的空格，不是文案） */}
          {!loaded ? '\u3000' : attention > 0 ? t('home.headline.attention', { count: attention }) : t('home.headline.allClear')}
        </Text>
      </View>

      <View style={dash.shortcuts}>
        <Shortcut title={t('common.screens.stocktake')} icon="clipboard-outline" onPress={() => router.push('/stocktake')} />
        {/* 手指按下就开始读报表首页要的（lib/reportHomeOpen），打开时多半已经读好，不放占位 */}
        <Shortcut
          title={t('report.title')}
          icon="bar-chart-outline"
          onPress={() => router.push('/report')}
          onPressIn={() => prefetchReportHome(db, officeFilter)}
        />
      </View>

      {loaded && permission !== 'granted' ? (
        <Card style={dash.permission}>
          <View style={dash.permissionRow}>
            <Ionicons name="notifications-off-outline" size={22} color={colors.warn} />
            <Text style={dash.permissionText}>{t('home.notifications.off', { time: reminderTime })}</Text>
          </View>
          <Button
            title={permission === 'denied' ? t('home.notifications.openSettings') : t('home.notifications.enable')}
            compact
            onPress={() => enableNotifications().catch(() => undefined)}
            style={dash.noticeButton}
          />
        </Card>
      ) : null}

      {loaded && backup?.due ? (
        <Card style={dash.permission}>
          <View style={dash.permissionRow}>
            <Ionicons name="cloud-upload-outline" size={22} color={colors.warn} />
            <Text style={dash.permissionText}>
              {Platform.OS === 'ios'
                ? t('home.backup.noticeIos', { status: backupMessage(backup) })
                : t('home.backup.notice', { status: backupMessage(backup) })}
            </Text>
          </View>
          {/* 导入导出现在是设置里点进去的单独页面，直接打开它 */}
          <Button title={t('home.backup.export')} compact onPress={() => router.push('/backup')} style={dash.noticeButton} />
        </Card>
      ) : null}

      {/* 还没读到时不显示一排 0 和「没有要发的提醒」：数字、下次提醒、下面的列表都先放灰色占位，读到后原地换成真的
          （回到这一页重读时照旧显示上次读到的，不再出现占位） */}
      <View style={dash.tiles}>
        <Tile
          label={t('common.status.expired')}
          value={loaded ? expired.count : null}
          tone="danger"
          inOneRow={tilesInOneRow}
          onPress={() => openGroup('expired')}
          onPressIn={() => prefetchGroup('expired')}
        />
        <Tile
          label={t('common.status.expiring')}
          value={loaded ? expiring.count : null}
          tone="warn"
          inOneRow={tilesInOneRow}
          onPress={() => openGroup('expiring')}
          onPressIn={() => prefetchGroup('expiring')}
        />
        <Tile
          label={t('common.status.lowStock')}
          value={loaded ? lowStock.count : null}
          tone="warn"
          inOneRow={tilesInOneRow}
          onPress={() => openGroup('lowStock')}
          onPressIn={() => prefetchGroup('lowStock')}
        />
        <Tile
          label={home ? t('home.tiles.warrantySoon') : t('home.tiles.borrowed')}
          value={!loaded ? null : home ? warrantySoon.count : summary.borrowed}
          tone={home ? 'warn' : 'info'}
          inOneRow={tilesInOneRow}
          onPress={() => (home ? openGroup('warranty') : openBorrowedDevices())}
          onPressIn={home ? () => prefetchGroup('warranty') : undefined}
        />
      </View>

      {loaded ? (
        <Text style={dash.next}>
          {nextReminderDay
            ? t('home.next.scheduled', {
                date: formatShortDate(nextReminderDay),
                time: reminderTime,
                repeat: repeatText,
                count: settings.expiryLeadDays,
              })
            : t('home.next.none')}
        </Text>
      ) : (
        <View style={dash.nextPlaceholder}>
          <PlaceholderBar width="72%" />
        </View>
      )}

      {!loaded ? <ListSectionPlaceholder /> : null}

      {/* 每组只显示前几样，其余点「查看全部」；借出中的设备不是待办，不在这里逐台列（上面的数字块点了去设备页） */}
      <ExpirySection
        group="expired"
        summary={expired}
        today={today}
        tone="danger"
        onGroupPressIn={prefetchGroup}
        onProductTouch={prefetchProduct}
      />
      <ExpirySection
        group="expiring"
        summary={expiring}
        today={today}
        tone="warn"
        onGroupPressIn={prefetchGroup}
        onProductTouch={prefetchProduct}
      />

      {lowStock.count > 0 ? (
        <>
          <SectionTitle title={REMINDER_GROUP_TITLES.lowStock} />
          <ReminderCard>
            {lowStock.items.map((entry, index) => {
              const text = lowStockRowText(entry, lowStock.showKind);
              return (
                <ReminderRow
                  key={`${entry.product.id ?? entry.name}-low`}
                  first={index === 0}
                  title={entry.name}
                  subtitle={text.subtitle}
                  chip={{ text: text.chip, tone: entry.qty <= 0 ? 'danger' : 'warn' }}
                  onPress={() => openProduct(entry.product)}
                  onTouchStart={() => prefetchProduct(entry.product)}
                />
              );
            })}
            {lowStock.count > lowStock.items.length ? (
              <ReminderMoreRow total={lowStock.count} onPress={() => openGroup('lowStock')} onPressIn={() => prefetchGroup('lowStock')} />
            ) : null}
          </ReminderCard>
        </>
      ) : null}

      {home && warrantySoon.count > 0 ? (
        <>
          <SectionTitle title={REMINDER_GROUP_TITLES.warranty} />
          <ReminderCard>
            {warrantySoon.items.map(({ device, daysLeft }, index) => (
              <ReminderRow
                key={device.id}
                first={index === 0}
                title={device.name}
                subtitle={[
                  showOffice && office.officeName(device.officeId),
                  device.category,
                  device.warrantyUntil && t('common.warrantyUntil', { date: shortDateIn(device.warrantyUntil, today) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
                chip={{ text: warrantyChipText(daysLeft), tone: 'warn' }}
                onPress={() => router.push({ pathname: '/device/[id]', params: { id: String(device.id) } })}
              />
            ))}
            {warrantySoon.count > warrantySoon.items.length ? (
              <ReminderMoreRow total={warrantySoon.count} onPress={() => openGroup('warranty')} onPressIn={() => prefetchGroup('warranty')} />
            ) : null}
          </ReminderCard>
        </>
      ) : null}

      {loaded && attention === 0 ? (
        <Card style={dash.allGood}>
          <Ionicons name="checkmark-circle-outline" size={28} color={colors.ok} />
          <Text style={dash.allGoodText}>
            {summary.productCount === 0 ? (home ? t('home.empty.noItemsHome') : t('home.empty.noItems')) : t('home.empty.allGood')}
          </Text>
        </Card>
      ) : null}

      {/* 第一次读到数据、排好版时告诉开屏可以收起了（冷启动时开屏等首页画好再收，lib/splash.ts）。
          读到数据后才挂上这个看不见的小方块：挂上就一定有一次 onLayout；绝对定位，不占位置、不改变上面的间距 */}
      {loaded ? <View style={dash.drawnMark} onLayout={splashHomeDrawn} pointerEvents="none" /> : null}
    </Screen>
  );
}

/** 常用入口（盘点、报表）：白底圆角小块，上面图标、下面文字 */
function Shortcut({ title, icon, onPress, onPressIn }: { title: string; icon: IconName; onPress: () => void; onPressIn?: () => void }) {
  const colors = useColors();
  const dash = useDashStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      onPressIn={onPressIn}
      style={({ pressed }) => [dash.shortcut, pressed && dash.shortcutPressed]}
    >
      <Ionicons name={icon} size={22} color={colors.accent} />
      <Text style={dash.shortcutText}>{title}</Text>
    </Pressable>
  );
}

/** 下面列表还没读到时：一个分组小标题的灰条 + 一张三行的灰条卡片（行高照提醒行） */
function ListSectionPlaceholder() {
  const dash = useDashStyles();
  return (
    <>
      <View style={dash.sectionPlaceholder}>
        <PlaceholderBar width={56} />
      </View>
      <ListPlaceholder rows={3} rowHeight={REMINDER_ROW_HEIGHT} />
    </>
  );
}

/**
 * 统计小方块：有数时用这个状态的浅色做底、深色写数字，点了滚到下面对应的一组；是 0 时白底灰字，不能点（下面也没有这一组）。
 * value 是 null（还没读到）时：数字的位置是一条灰条，不能点。onPressIn：手指按下时调（提前读点开后的那一页）
 */
function Tile({
  label,
  value,
  tone,
  inOneRow,
  onPress,
  onPressIn,
}: {
  label: string;
  value: number | null;
  tone: Tone;
  inOneRow: boolean;
  onPress: () => void;
  onPressIn?: () => void;
}) {
  const colors = useColors();
  const dash = useDashStyles();
  const palette = toneColors(colors, tone);
  const active = value !== null && value > 0;
  const boxStyle = [dash.tile, inOneRow ? dash.tileOneRow : dash.tileTwoColumns, active && { backgroundColor: palette.bg }];
  const content = (
    <>
      {value === null ? (
        // 用一个看不见的数字撑出和真数字一样的高度（字体调大时也一样），上面盖灰条：读到后换成数字，方块不变高
        <View>
          <Text style={[dash.tileValue, dash.invisible]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            0
          </Text>
          <View style={dash.tileValueBar}>
            <PlaceholderBar width={28} height={18} />
          </View>
        </View>
      ) : (
        <Text style={[dash.tileValue, { color: active ? palette.fg : colors.faint }]}>{value}</Text>
      )}
      <Text style={dash.tileLabel}>{label}</Text>
    </>
  );
  if (!active) return <View style={boxStyle}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${value}`}
      onPress={onPress}
      onPressIn={onPressIn}
      style={({ pressed }) => [...boxStyle, pressed && dash.tilePressed]}
    >
      {content}
    </Pressable>
  );
}

/**
 * 已过期、快到期一组：前几样 + 「查看全部」。
 * onGroupPressIn：按下「查看全部」时调；onProductTouch：手指碰到某一行时调（都是提前读点开后的那一页）
 */
function ExpirySection({
  group,
  summary,
  today,
  tone,
  onGroupPressIn,
  onProductTouch,
}: {
  group: 'expired' | 'expiring';
  summary: ReminderGroupSummary<ExpiryEntry>;
  today: string;
  tone: Tone;
  onGroupPressIn: (group: ReminderGroup) => void;
  onProductTouch: (product: PlanProduct) => void;
}) {
  if (!summary.count) return null;
  const { showKind, items: shown } = summary;
  const hidden = summary.count - shown.length;
  return (
    <>
      <SectionTitle title={REMINDER_GROUP_TITLES[group]} />
      <ReminderCard>
        {shown.map((entry, index) => {
          const text = expiryRowText(entry, today, showKind);
          return (
            <ReminderRow
              key={`${entry.product.id ?? entry.name}-${entry.expiryDate}-${group}`}
              first={index === 0}
              title={entry.name}
              subtitle={text.subtitle}
              chip={{ text: text.chip, tone }}
              onPress={() => openProduct(entry.product)}
              onTouchStart={() => onProductTouch(entry.product)}
            />
          );
        })}
        {hidden > 0 ? <ReminderMoreRow total={summary.count} onPress={() => openGroup(group)} onPressIn={() => onGroupPressIn(group)} /> : null}
      </ReminderCard>
    </>
  );
}

/** 提醒行的高度（ReminderRow：两行字加上下留白，安卓模拟器上量的是 64），列表占位的行照这个高度 */
const REMINDER_ROW_HEIGHT = 64;

const useDashStyles = makeStyles((colors) => ({
  date: { fontSize: font.small, color: colors.muted, fontWeight: '500' },
  headline: { fontSize: 26, fontWeight: '800', color: colors.ink, marginTop: 2 },
  permission: { backgroundColor: colors.warnSoft },
  permissionRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  permissionText: { flex: 1, fontSize: font.small, color: colors.ink, lineHeight: 20 },
  noticeButton: { alignSelf: 'flex-start' },
  shortcuts: { flexDirection: 'row', gap: 8 },
  shortcut: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
  },
  shortcutPressed: { backgroundColor: colors.surfaceSunken },
  shortcutText: { fontSize: font.small, color: colors.ink },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: 12,
    gap: 4,
  },
  // 两列：每块略小于一半，剩下的由 flexGrow 补齐；一行四块同理
  tileTwoColumns: { flexBasis: '45%' },
  // 按下时稍微变暗，表示能点
  tilePressed: { opacity: 0.7 },
  tileOneRow: { flexBasis: '22%' },
  tileValue: { fontSize: font.title, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: font.small, color: colors.muted },
  invisible: { color: 'transparent' },
  tileValueBar: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, justifyContent: 'center' },
  next: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
  // 「下次提醒」一行的占位：和那行字一样高（lineHeight 19）
  nextPlaceholder: { height: 19, justifyContent: 'center' },
  // 分组小标题的占位：位置、高度照 SectionTitle（上面多留 8、贴着下面的卡片）
  sectionPlaceholder: { height: 20, justifyContent: 'center', paddingHorizontal: 4, marginTop: 8, marginBottom: -8 },
  allGood: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  allGoodText: { flex: 1, fontSize: font.small, color: colors.muted, lineHeight: 20 },
  // 告诉开屏「首页画好了」的小方块：1×1、绝对定位在左上角、透明
  drawnMark: { position: 'absolute', top: 0, left: 0, width: 1, height: 1, opacity: 0 },
}));
