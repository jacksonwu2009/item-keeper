/**
 * 页面读数的提前读和复用（lib/pageReads.ts）、报表明细打开时的第一页（lib/reportDetailOpen.ts）：
 * - 数据没变过：同样条件再读，用上次那一份，不再调读数的函数；
 * - 数据变了一定重读：本连接增删改（哪张表都算）、别的连接提交，读到的是新的；读的过程中被改了，下次也重读；
 * - 换了库（换场景）不共用；读失败的不留；按下时读（prefetch）出错不抛；刚读好的页面打开时能直接拿（peek）；
 * - 报表明细：按下时读的条件和页面打开后拼的一样；记一笔入库后明细第一页重读、数字跟着变。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, it } from 'node:test';

import type { SQLiteDatabase } from 'expo-sqlite';

import { DEFAULT_SETTINGS } from '../src/db/settings';
import { clearPageReads, dataVersionOf, peekPage, prefetchPage, readPage } from '../src/lib/pageReads';
import {
  detailBase,
  detailQueryOf,
  initialDetailFilters,
  peekReportDetail,
  prefetchReportDetail,
  readDetailFirstPage,
  type DetailOpenParams,
} from '../src/lib/reportDetailOpen';
import { openDb, plain } from './helpers/memoryDb';

/** 同一个库文件的一个连接（测别的连接提交时用），只包了这里用到的几个方法 */
function fileConnection(path: string): SQLiteDatabase {
  const raw = new DatabaseSync(path);
  const params = (values: unknown[] = []) => values as SQLInputValue[];
  return {
    async execAsync(sql: string) {
      raw.exec(sql);
    },
    async runAsync(sql: string, values?: unknown[]) {
      const result = raw.prepare(sql).run(...params(values));
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
    async getFirstAsync(sql: string, values?: unknown[]) {
      const row = raw.prepare(sql).get(...params(values));
      return row ? plain(row) : null;
    },
  } as unknown as SQLiteDatabase;
}

/** 数着被调了几次的读数函数，每次给一个新对象 */
function counter() {
  let calls = 0;
  return {
    load: async () => ({ call: ++calls }),
    get calls() {
      return calls;
    },
  };
}

/** 等已经开始的读（prefetch 不返回 promise）做完 */
async function settle(): Promise<void> {
  for (let index = 0; index < 5; index++) await new Promise((resolve) => setImmediate(resolve));
}

afterEach(() => clearPageReads());

describe('页面读数复用：数据没变过才用上次的', () => {
  it('没变过：同样条件再读用上次那一份，不再调读数的函数；不同条件各读各的', async () => {
    const db = await openDb();
    const reads = counter();
    const first = await readPage(db, 'a', reads.load);
    assert.equal(await readPage(db, 'a', reads.load), first);
    assert.equal(reads.calls, 1);
    await readPage(db, 'b', reads.load);
    assert.equal(reads.calls, 2);
  });

  it('本连接增删改（改的是别的表也算）以后一定重读', async () => {
    const db = await openDb();
    const reads = counter();
    const first = await readPage(db, 'a', reads.load);
    await db.runAsync(`INSERT INTO setting (key, value) VALUES ('x', '1')`);
    const second = await readPage(db, 'a', reads.load);
    assert.notEqual(second, first);
    assert.equal(reads.calls, 2);
    await db.runAsync(`UPDATE setting SET value = '2' WHERE key = 'x'`);
    await readPage(db, 'a', reads.load);
    await db.runAsync(`DELETE FROM setting WHERE key = 'x'`);
    await readPage(db, 'a', reads.load);
    assert.equal(reads.calls, 4);
    // 改了 0 行（数据其实没变）：不重读
    await db.runAsync(`DELETE FROM setting WHERE key = 'none'`);
    await readPage(db, 'a', reads.load);
    assert.equal(reads.calls, 4);
  });

  it('别的连接提交以后一定重读', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ik-page-reads-'));
    try {
      const path = join(dir, 'test.db');
      const mine = fileConnection(path);
      const other = fileConnection(path);
      await mine.execAsync('PRAGMA journal_mode = WAL; CREATE TABLE t (x INTEGER)');
      const reads = counter();
      const first = await readPage(mine, 'a', reads.load);
      assert.equal(await readPage(mine, 'a', reads.load), first);
      await other.runAsync('INSERT INTO t VALUES (1)');
      assert.notEqual(await readPage(mine, 'a', reads.load), first);
      assert.equal(reads.calls, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('读的过程中被改了：这一份照样给，但下次一定重读', async () => {
    const db = await openDb();
    let calls = 0;
    const load = async () => {
      calls++;
      // 读到一半，别处写了一笔
      if (calls === 1) await db.runAsync(`INSERT INTO setting (key, value) VALUES ('y', '1')`);
      return { call: calls };
    };
    await readPage(db, 'a', load);
    await readPage(db, 'a', load);
    assert.equal(calls, 2);
  });

  it('换了库（换场景）不共用；读失败的不留；查不了版本的（网页版的占位对象）每次都重读', async () => {
    const one = await openDb();
    const two = await openDb();
    const reads = counter();
    await readPage(one, 'a', reads.load);
    await readPage(two, 'a', reads.load);
    assert.equal(reads.calls, 2);

    let fail = true;
    const flaky = async () => {
      if (fail) throw new Error('读不出来');
      return 'ok';
    };
    await assert.rejects(readPage(one, 'b', flaky), /读不出来/);
    fail = false;
    assert.equal(await readPage(one, 'b', flaky), 'ok');

    const placeholder = Object.freeze({ webPlaceholder: true }) as unknown as SQLiteDatabase;
    assert.equal(await dataVersionOf(placeholder), null);
    const webReads = counter();
    await readPage(placeholder, 'c', webReads.load);
    await readPage(placeholder, 'c', webReads.load);
    assert.equal(webReads.calls, 2);
  });

  it('按下时读：页面打开时已经读好就能直接拿；没读好、没读过、换了库拿不到；读失败不抛', async () => {
    const db = await openDb();
    const reads = counter();
    prefetchPage(db, 'a', reads.load);
    assert.equal(peekPage(db, 'a'), undefined);
    await settle();
    assert.deepEqual(peekPage(db, 'a'), { call: 1 });
    assert.equal(peekPage(db, 'other'), undefined);
    assert.equal(peekPage(await openDb(), 'a'), undefined);
    // 页面打开后自己读：接着用按下时读好的
    assert.deepEqual(await readPage(db, 'a', reads.load), { call: 1 });
    assert.equal(reads.calls, 1);
    prefetchPage(db, 'bad', async () => {
      throw new Error('读不出来');
    });
    await settle();
    assert.equal(peekPage(db, 'bad'), undefined);
  });
});

describe('报表明细打开时的第一页', () => {
  const NOW_OPEN: DetailOpenParams = { kind: 'products', officeId: null, periodKey: 'thisMonth', deviceStatus: 'all' };

  async function addProduct(db: SQLiteDatabase, name: string): Promise<void> {
    const at = new Date().toISOString();
    await db.runAsync(`INSERT INTO stock_product (kind, name, unit, created_at, updated_at, office_id) VALUES ('food', ?, '瓶', ?, ?, 1)`, [
      name,
      at,
      at,
    ]);
  }

  it('按下时读的条件和明细页打开后拼的一样；页面再读同样条件用同一份', async () => {
    const db = await openDb();
    await addProduct(db, '可乐');
    prefetchReportDetail(db, NOW_OPEN);
    await settle();
    await settle();
    const opening = peekReportDetail(db, NOW_OPEN);
    assert.ok(opening);
    const query = detailQueryOf(NOW_OPEN, detailBase(NOW_OPEN.periodKey), DEFAULT_SETTINGS.expiryLeadDays, initialDetailFilters(NOW_OPEN));
    assert.deepEqual(opening.query, query);
    assert.equal(JSON.stringify(opening.query), JSON.stringify(query));
    assert.equal(await readDetailFirstPage(db, query), opening.page);
    assert.equal(opening.page.total, 1);
    // 设备明细带着「保修快到期」进来：按下时读的条件里也是它
    const devices: DetailOpenParams = { ...NOW_OPEN, kind: 'devices', deviceStatus: 'warrantySoon' };
    prefetchReportDetail(db, devices);
    await settle();
    await settle();
    assert.equal(peekReportDetail(db, devices)?.query.deviceStatus, 'warrantySoon');
  });

  it('记一笔以后再打开：一定重读，数字是新的；没变过再打开用上次的', async () => {
    const db = await openDb();
    await addProduct(db, '可乐');
    const query = detailQueryOf(NOW_OPEN, detailBase(NOW_OPEN.periodKey), 7, initialDetailFilters(NOW_OPEN));
    const first = await readDetailFirstPage(db, query);
    assert.equal(first.total, 1);
    assert.equal(await readDetailFirstPage(db, query), first);
    await addProduct(db, '雪碧');
    const second = await readDetailFirstPage(db, query);
    assert.notEqual(second, first);
    assert.equal(second.total, 2);
    await db.runAsync(`INSERT INTO stock_batch (product_id, quantity, expiry_date, added_on) VALUES (1, 3, NULL, '2026-11-01')`);
    const third = await readDetailFirstPage(db, query);
    assert.notEqual(third, second);
  });
});
