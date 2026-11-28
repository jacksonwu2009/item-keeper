/**
 * 提醒首页在 SQLite 里直接算（db/reminderSummary.ts）：随机造库（几个办公点、同名不同大小写、没批次的、数量为 0 的批次、
 * 同一天过期的几批、没设和设了提前天数的、下限为 0 的、一点没有的、保修快到期的设备、没还的领用……），
 * 各办公点、各种设置（提前天数、每隔几天、提醒时刻过没过、关了某类提醒）、家庭 / 办公场景逐项比对：
 * 和原来读出全部物品、批次在 JS 里算的（loadPlanProducts + statusForDay + sortLowStock + planReminders + warrantySoonDevices）一样。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { listActiveAssignments, listDevices } from '../src/db/devices';
import { loadPlanProducts, loadPlanWarranties } from '../src/db/planProducts';
import { loadReminderSummary, type ReminderSummary } from '../src/db/reminderSummary';
import { DEFAULT_SETTINGS, type AppSettings } from '../src/db/settings';
import { addDays, toDateStr, todayStr } from '../src/lib/dates';
import { previewOf, showKindFor, sortLowStock, warrantySoonDevices } from '../src/lib/reminderList';
import { planReminders, statusForDay, type ExpiryEntry, type LowStockEntry } from '../src/lib/reminderPlan';
import { openDb } from './helpers/memoryDb';

/** 固定种子的伪随机数，失败时能复现 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const NAMES = ['可乐', '雪碧', '牛奶', '面包', 'Apple 汁', 'apple 汁', 'APPLE 汁', '纸巾', '洗手液', '电池', '咖啡', 'zz', 'Zz', '饼干'];
const DEVICE_NAMES = ['MacBook Pro', 'macbook pro', 'ThinkPad', '显示器', '扩展坞'];

async function randomDb(seed: number, officeCount: number): Promise<SQLiteDatabase> {
  const db = await openDb();
  const random = seeded(seed);
  const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const day = (offset: number) => addDays('2026-11-18', offset);
  for (let office = 2; office <= officeCount; office++) {
    await db.runAsync(`INSERT INTO office (id, name, sort, created_at) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z')`, [
      office,
      office === 2 ? '上海' : '北京',
      office,
    ]);
  }
  // 过期日期只取少数几个值：同一天过期的物品、同一样东西同一天过期的几批都会出现
  const expiryDays = Array.from({ length: 12 }, () => day(between(-40, 50)));
  for (let index = 0; index < 160; index++) {
    const kind = random() < 0.55 ? 'food' : 'daily';
    const threshold = random() < 0.45 ? pick([0, 0, 1, 2, 5, 10, 2.5]) : null;
    const lead = random() < 0.3 ? pick([0, 1, 3, 14, 30, -2, 2.5]) : null;
    const result = await db.runAsync(
      `INSERT INTO stock_product (kind, name, unit, low_stock_threshold, expiry_lead_days, created_at, updated_at, office_id)
       VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`,
      [kind, pick(NAMES), pick(['瓶', '包', '个']), threshold, lead, between(1, officeCount)],
    );
    for (let batch = between(0, 4); batch > 0; batch--) {
      await db.runAsync(`INSERT INTO stock_batch (product_id, quantity, expiry_date, added_on) VALUES (?, ?, ?, '2026-09-01')`, [
        result.lastInsertRowId,
        random() < 0.25 ? pick([0, -1]) : between(1, 9) + pick([0, 0, 0.5, 0.25]),
        random() < 0.75 ? pick(expiryDays) : pick([null, '']),
      ]);
    }
  }
  for (let index = 0; index < 40; index++) {
    const result = await db.runAsync(
      `INSERT INTO device (category, name, quantity, warranty_until, created_at, updated_at, office_id)
       VALUES (?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`,
      [pick(['笔记本', '显示器']), pick(DEVICE_NAMES), between(1, 3), random() < 0.8 ? day(between(-10, 90)) : pick([null, '']), between(1, officeCount)],
    );
    for (let assignment = between(0, 2); assignment > 0; assignment--) {
      await db.runAsync(`INSERT INTO device_assignment (device_id, person, quantity, issued_on, returned_on) VALUES (?, ?, ?, '2026-06-01', ?)`, [
        result.lastInsertRowId,
        pick(['张伟', '王芳']),
        between(1, 2),
        random() < 0.6 ? null : '2026-07-01',
      ]);
    }
  }
  return db;
}

/** 原来提醒首页的算法：读出全部物品、批次、设备，在 JS 里算 */
async function summaryInJs(db: SQLiteDatabase, officeId: number | null, settings: AppSettings, home: boolean, now: Date): Promise<ReminderSummary> {
  const [products, active, devices, warranties] = await Promise.all([
    loadPlanProducts(db, officeId),
    listActiveAssignments(db, officeId),
    listDevices(db, officeId),
    home ? loadPlanWarranties(db, officeId) : Promise.resolve([]),
  ]);
  const today = todayStr(now);
  const status = statusForDay(products, { ...settings, expiryEnabled: true, lowStockEnabled: true }, today);
  const lowStock = sortLowStock(status.lowStock);
  const warrantySoon = home ? warrantySoonDevices(devices, today) : [];
  const group = <T extends { product: { kind?: string } }>(entries: T[]) => ({
    count: entries.length,
    showKind: showKindFor(entries),
    items: previewOf(entries).shown,
  });
  return {
    today,
    expired: group(status.expired),
    expiring: group(status.expiring),
    lowStock: group(lowStock),
    warrantySoon: { count: warrantySoon.length, showKind: false, items: previewOf(warrantySoon).shown },
    productCount: products.length,
    borrowed: active.reduce((sum, item) => sum + item.quantity, 0),
    nextReminderDay: planReminders(products, settings, now, 60, 1, warranties)[0]?.day ?? null,
  };
}

/** 比对显示要用的字段（提醒行的文字、跳转用的编号） */
function comparable(summary: ReminderSummary) {
  const productOf = (entry: ExpiryEntry | LowStockEntry) => ({
    id: entry.product.id,
    kind: entry.product.kind,
    name: entry.product.name,
    unit: entry.product.unit,
    lowStockThreshold: entry.product.lowStockThreshold,
  });
  const expiry = (entry: ExpiryEntry) => ({ ...productOf(entry), name: entry.name, daysLeft: entry.daysLeft, expiryDate: entry.expiryDate, quantity: entry.quantity });
  return {
    today: summary.today,
    expired: { ...summary.expired, items: summary.expired.items.map(expiry) },
    expiring: { ...summary.expiring, items: summary.expiring.items.map(expiry) },
    lowStock: { ...summary.lowStock, items: summary.lowStock.items.map((entry) => ({ ...productOf(entry), name: entry.name, qty: entry.qty, unit: entry.unit })) },
    warrantySoon: {
      ...summary.warrantySoon,
      items: summary.warrantySoon.items.map(({ device, daysLeft }) => ({
        id: device.id,
        officeId: device.officeId,
        category: device.category,
        name: device.name,
        warrantyUntil: device.warrantyUntil,
        daysLeft,
      })),
    },
    productCount: summary.productCount,
    borrowed: summary.borrowed,
    nextReminderDay: summary.nextReminderDay,
  };
}

const SETTING_CASES: Partial<AppSettings>[] = [
  {},
  { expiryLeadDays: 0, repeatEveryDays: 3 },
  { expiryLeadDays: 30, repeatEveryDays: 7, reminderHour: 20, reminderMinute: 30 },
  { expiryLeadDays: 2.7, repeatEveryDays: 2.5, reminderHour: 6 },
  { repeatEveryDays: 0, reminderHour: 15, reminderMinute: 30 },
  { expiryEnabled: false, repeatEveryDays: 4 },
  { lowStockEnabled: false, repeatEveryDays: 5, expiryLeadDays: 1 },
  { expiryEnabled: false, lowStockEnabled: false },
];

const NOWS = [new Date(2026, 10, 18, 15, 30), new Date(2026, 10, 18, 7, 0), new Date(2026, 11, 31, 23, 59)];

describe('提醒首页在 SQLite 里算，和原来在 JS 里算的一样', () => {
  for (const officeCount of [1, 3]) {
    it(`${officeCount} 个办公点：各办公点、各种设置、家庭和办公场景`, async () => {
      for (const seed of [1, 2, 3, 4]) {
        const db = await randomDb(seed * 31 + officeCount, officeCount);
        for (const officeId of officeCount > 1 ? [null, 1, 2, 9] : [null, 1]) {
          for (const patch of SETTING_CASES) {
            const settings = { ...DEFAULT_SETTINGS, ...patch };
            for (const now of NOWS) {
              for (const home of [false, true]) {
                const expected = await summaryInJs(db, officeId, settings, home, now);
                const actual = await loadReminderSummary(db, officeId, settings, home, now);
                const label = `种子 ${seed} 办公点 ${officeId} 设置 ${JSON.stringify(patch)} ${toDateStr(now)} ${now.getHours()}点 ${home ? '家庭' : '办公'}`;
                assert.deepEqual(comparable(actual), comparable(expected), label);
              }
            }
          }
        }
      }
    });
  }

  it('随机数据真的覆盖到了：各组都有超过一屏的、库存不足在第 5 样上并列', async () => {
    const db = await randomDb(33, 3);
    const summary = await loadReminderSummary(db, null, DEFAULT_SETTINGS, true, NOWS[0]);
    assert.ok(summary.expired.count > 5 && summary.expiring.count > 5 && summary.lowStock.count > 5, JSON.stringify(summary));
    assert.ok(summary.warrantySoon.count > 0 && summary.borrowed > 0);
    assert.ok(summary.expired.showKind && summary.lowStock.showKind);
    // 名称带上了办公点
    assert.ok(summary.expired.items.every((entry) => entry.name.includes('·')));
    // 库存不足：一点没有的（比例 0、数量 0）不止 5 样，前 5 样要靠名称定
    const rows = await db.getAllAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM stock_product p
        WHERE p.low_stock_threshold IS NOT NULL
          AND COALESCE((SELECT SUM(quantity) FROM stock_batch b WHERE b.product_id = p.id AND b.quantity > 0), 0) = 0`,
    );
    assert.ok(rows[0].count > 5);
  });

  it('什么都没有的库：各组是空的，没有下次提醒', async () => {
    const db = await openDb();
    const summary = await loadReminderSummary(db, null, DEFAULT_SETTINGS, true, NOWS[0]);
    assert.deepEqual(comparable(summary), comparable(await summaryInJs(db, null, DEFAULT_SETTINGS, true, NOWS[0])));
    assert.equal(summary.productCount, 0);
    assert.equal(summary.nextReminderDay, null);
  });
});
