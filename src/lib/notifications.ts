import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { migrateDbIfNeeded } from '../db/schema';
import { getDataSince, getLastExportAt, getSettings, type AppSettings } from '../db/settings';
import { currentLanguage } from '../i18n/current';
import { i18n } from '../i18n/i18n';
import { loadPlanProducts, loadPlanWarranties } from '../db/planProducts';
import { BACKUP_REMINDER_SLOTS_PER_SCENE, backupStatus, planBackupReminders } from './backupReminder';
import { withDatabaseLock } from './dbLock';
import {
  ITEM_REMINDER_SLOTS_PER_SCENE,
  mergeScenePlans,
  planReminders,
  planRemindersInSteps,
  planUnchangedUntil,
  type PlanProduct,
  type PlannedReminder,
  type PlanWarranty,
  type ScenePlan,
} from './reminderPlan';
import { getActiveDatabases, otherScene, sceneOfDatabase } from './sceneDatabases';
import { dataVersionOf } from './pageReads';
import { whenUserQuiet } from './userActivity';
import { createCoalescedQueue, reusablePlan, scheduleSignature, type PlanCacheEntry } from './reschedule';
import { currentScene, type Scene } from './terms';

// 读算提醒要用的物品、保修设备搬到了 db/planProducts.ts（单测里能直接用），这里接着导出，原来的引用不用改
export { loadPlanProducts, loadPlanWarranties };

const CHANNEL_ID = 'reminders';

let handlerInstalled = false;

/** App 启动时调用一次：前台也弹通知，Android 建好通知渠道。 */
export async function setupNotifications(): Promise<void> {
  if (!handlerInstalled) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    handlerInstalled = true;
  }
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      // 渠道名按当前语言：换了语言时 _layout 的 ReminderKeeper 会再调一次，系统设置里的名字跟着改
      name: i18n.t('settings.notifications.channelName'),
      importance: AndroidImportance.HIGH,
    });
  }
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

function toState(status: Notifications.NotificationPermissionsStatus): PermissionState {
  if (status.granted) return 'granted';
  const iosStatus = status.ios?.status;
  if (
    iosStatus === IosAuthorizationStatus.PROVISIONAL ||
    iosStatus === IosAuthorizationStatus.EPHEMERAL
  ) {
    return 'granted';
  }
  return status.canAskAgain ? 'undetermined' : 'denied';
}

export async function getPermissionState(): Promise<PermissionState> {
  return toState(await Notifications.getPermissionsAsync());
}

export async function requestPermission(): Promise<PermissionState> {
  return toState(
    await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: false, allowSound: true },
    }),
  );
}

/** 排一个场景的提醒要用的数据：各场景用自己库里的提醒设置、上次导出时间 */
type SceneInputs = {
  settings: AppSettings;
  products: PlanProduct[];
  warranties: PlanWarranty[];
  lastExportAt: string | null;
  dataSince: string | null;
};

async function loadSceneInputs(db: SQLiteDatabase, scene: Scene): Promise<SceneInputs> {
  const [settings, products, warranties, lastExportAt, dataSince] = await Promise.all([
    getSettings(db),
    loadPlanProducts(db),
    scene === 'home' ? loadPlanWarranties(db) : Promise.resolve([]),
    getLastExportAt(db),
    getDataSince(db),
  ]);
  return { settings, products, warranties, lastExportAt, dataSince };
}

/**
 * 另一个场景的库：另开一个连接，先跑迁移（免得版本落后），读完就关。
 * 只有当前场景的库会被改，另一个库在切回去之前不会变，读过一次就记下来，换了场景再重新读。
 */
let otherCache: { databaseName: string; inputs: SceneInputs } | null = null;

async function loadOtherSceneInputs(databaseName: string, scene: Scene): Promise<SceneInputs> {
  if (otherCache?.databaseName === databaseName) return otherCache.inputs;
  const inputs = await withDatabaseLock(databaseName, async () => {
    const db = await openDatabaseAsync(databaseName, { useNewConnection: true });
    try {
      await migrateDbIfNeeded(db);
      return await loadSceneInputs(db, scene);
    } finally {
      await db.closeAsync().catch(() => undefined);
    }
  });
  otherCache = { databaseName, inputs };
  return inputs;
}

/**
 * 另一个场景排好的提醒：输入还是同一份（otherCache 没换）、还没到计划会变的时刻（planUnchangedUntil），直接用上次排的。
 * 每次重排都只有当前场景要重新算。
 */
let otherPlanCache: { inputs: SceneInputs; from: number; until: number; plan: ScenePlan } | null = null;

function planOtherScene(scene: Scene, inputs: SceneInputs, now: Date): ScenePlan {
  const time = now.getTime();
  const cached = otherPlanCache;
  if (cached && cached.inputs === inputs && time >= cached.from && time < cached.until) return cached.plan;
  const plan = planScene(scene, inputs, now);
  const until = planUnchangedUntil(now, inputs.settings);
  otherPlanCache = until === null ? null : { inputs, from: time, until, plan };
  return plan;
}

/** 重排提醒前，用户要停手多久（毫秒）才开始 */
const RESCHEDULE_QUIET_MS = 1500;

/** 排提醒时每干这么久（毫秒）让出一次 JS 线程 */
const PLAN_SLICE_MS = 12;
let sliceStartedAt = 0;

/** 排提醒的一天排完了：这一段干够 PLAN_SLICE_MS 就让出一下（等下一轮定时器），点按、画页面照常走；不够就接着排 */
function yieldNow(): Promise<void> {
  if (Date.now() - sliceStartedAt < PLAN_SLICE_MS) return Promise.resolve();
  return new Promise((resolve) =>
    setTimeout(() => {
      sliceStartedAt = Date.now();
      resolve();
    }, 0),
  );
}

/**
 * 当前场景上次算出来的计划：库里数据没变过（lib/pageReads 的 dataVersionOf，任何增删改都会变，设置也在库里）、
 * 还没到计划会变的时刻（planUnchangedUntil），再算一遍结果一模一样，直接用上次的，不再把物品、批次全读一遍再排 60 天
 * （10 倍数据时读、算要一秒多，这期间界面点不动）。App 每次回到前台都要重排一次，多数时候数据没变，就走这里。换了场景（库）不用。
 */
let currentPlanCache: PlanCacheEntry<ScenePlan> | null = null;

async function planCurrentScene(db: SQLiteDatabase, scene: Scene, now: Date): Promise<ScenePlan> {
  // 版本在读之前取：读的过程中有人改了，下次一比就不一样，照样重算。
  // 通知的字按排的时候的语言写：语言也算进版本，换了语言重算（docs/i18n.md「通知」）
  const dataVersion = await dataVersionOf(db);
  const version = dataVersion === null ? null : `${dataVersion}|${currentLanguage()}`;
  const reused = reusablePlan(currentPlanCache, db, version, now.getTime());
  if (reused && reused.scene === scene) return reused;
  const inputs = await loadSceneInputs(db, scene);
  sliceStartedAt = Date.now();
  const items = await planRemindersInSteps(inputs.products, inputs.settings, now, 60, ITEM_REMINDER_SLOTS_PER_SCENE, inputs.warranties, yieldNow);
  const plan: ScenePlan = { scene, items, backup: planBackup(inputs, now) };
  const until = planUnchangedUntil(now, inputs.settings);
  currentPlanCache = version === null || until === null ? null : { owner: db, version, from: now.getTime(), until, plan };
  return plan;
}

function planScene(scene: Scene, inputs: SceneInputs, now: Date): ScenePlan {
  return {
    scene,
    items: planReminders(inputs.products, inputs.settings, now, 60, ITEM_REMINDER_SLOTS_PER_SCENE, inputs.warranties),
    backup: planBackup(inputs, now),
  };
}

/** 一个场景的备份提醒 */
function planBackup(inputs: SceneInputs, now: Date): PlannedReminder[] {
  const { settings } = inputs;
  return planBackupReminders(
    backupStatus({ lastExportAt: inputs.lastExportAt, dataSince: inputs.dataSince, reminderDays: settings.backupReminderDays, now }),
    settings,
    now,
    BACKUP_REMINDER_SLOTS_PER_SCENE,
  );
}

/** 上次排进系统的通知（scheduleSignature）；App 每次启动是 null，启动后第一次一定整份重排 */
let lastScheduled: string | null = null;

/** 两个场景的提醒都排：db 是当前场景的库，另一个场景的库另外打开读 */
async function rescheduleNow(db: SQLiteDatabase): Promise<PlannedReminder[]> {
  // 等用户停手一会儿再读、再排（见 lib/userActivity）：刚点了入口时，那个页面的读库不用排在重排后面
  await whenUserQuiet(RESCHEDULE_QUIET_MS);
  const databases = getActiveDatabases();
  const scene = (databases && sceneOfDatabase(databases, db.databasePath ?? '')) ?? currentScene();
  const other = otherScene(scene);
  const otherName = databases?.[other];
  // 换了场景：以前读过的「另一个库」现在是当前库（刚被改过），作废
  if (otherCache && otherCache.databaseName !== otherName) otherCache = null;
  const now = new Date();
  const plans: ScenePlan[] = [await planCurrentScene(db, scene, now)];
  if (otherName) {
    // 另一个库读不出来时只排当前场景的，别让当前场景的提醒也发不出去
    const inputs = await loadOtherSceneInputs(otherName, other).catch(() => null);
    if (inputs) plans.push(planOtherScene(other, inputs, now));
  }
  const plan = mergeScenePlans(plans);
  const permission = await getPermissionState();
  // 算出来的通知和上次排进系统的完全一样（权限也没变）：系统里排着的就是对的，不用取消了重排
  const signature = scheduleSignature(plan, permission);
  if (signature === lastScheduled) return plan;
  if (permission !== 'granted') {
    lastScheduled = signature;
    return plan;
  }

  // 先清掉记录：下面排到一半出错时，下次照样整份重排
  lastScheduled = null;
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const reminder of plan) {
    await Notifications.scheduleNotificationAsync({
      content: { title: reminder.title, body: reminder.body, data: { url: '/' } },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: reminder.at,
        channelId: CHANNEL_ID,
      },
    });
  }
  lastScheduled = signature;
  return plan;
}

/**
 * 重新排未来的提醒（家庭、办公两个场景都排）。db 是当前场景的库，数据一变就调；多次调用会排队依次执行，
 * 避免「取消全部」和「逐条排程」交错。前面已经有一次在排队、还没开始的，这次不再追加（用这次的 db，结果和那次一样）。
 */
export function rescheduleReminders(db: SQLiteDatabase): Promise<PlannedReminder[]> {
  return coalescedReschedule(db);
}

const coalescedReschedule = createCoalescedQueue(rescheduleNow);

export async function sendTestNotification(): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: { title: i18n.t('settings.notifications.testTitle'), body: i18n.t('settings.notifications.testBody') },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 3,
      channelId: CHANNEL_ID,
    },
  });
}
