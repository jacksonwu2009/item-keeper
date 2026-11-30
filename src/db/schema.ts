import type { SQLiteDatabase } from 'expo-sqlite';

import { CONFIG_CATEGORIES, splitLegacyModel } from '../lib/devicePresets';

const DATABASE_VERSION = 18;

/**
 * 表结构（家庭、办公两个场景各一个库，表结构和迁移一样；库文件名见 lib/sceneDatabases.ts）
 * - stock_product：食品 / 日用品（kind 区分），一个条码对应一个商品
 * - stock_batch：同一商品不同批次（各自的数量和过期日期）
 * - device / device_assignment：设备及每次领用、退还记录
 * - stock_movement：出入库流水（v2 起）
 * - stock_pack：包装规格，如「1 箱 = 24 瓶」，可带自己的条码（v3 起）
 * - device.purchase_date / warranty_until、device_accessory：设备购买日期、保修到期日、随设备的配件（v4 起）
 * - office：办公点；stock_product、device 各有 office_id，条码只在同一办公点内不重复（v5 起）
 * - stock_movement.unit_price / total_price：入库时填的单价（按入库单位）和总价，可不填；device.invoice_no：发票号（v6 起）
 * - stocktake / stocktake_item：盘点单和每一项的账面数、实盘数（v7 起）。只在本机，不进备份文件；
 *   盘点完成时对库存的调整记成出入库记录（type='adjust'），这部分会随备份走
 * - device.chip / memory / storage：电脑的芯片、内存、硬盘分开记（v8 起；以前写在 model 里的会拆出来）
 * - person：人员名单（办公叫员工名单，家庭叫家庭成员），登记领用、记谁在用时从里面选；姓名不分大小写不重名（v10 起）。
 *   领用记录里存的还是名字（device_assignment.person），名单外的人也能直接填
 * - department、person.department_id / email：员工名单的部门（名称不分大小写不重名）和员工邮箱，只在办公场景的界面里用（v11 起）。
 *   删部门时这个部门的人改成没有部门；从旧版本升上来的都没有部门（备注里写的部门不拆出来）
 * - stock_product.shelf_life_amount / shelf_life_unit：商品的保质期（如 12 个月，unit 是 day / month / year），可不填；
 *   入库时按生产日期算到期日用，拍包装识别也会填（v12 起）
 * - stock_product.category：物品分类（存分类名，固定选项见 lib/categories.ts），可不填；品牌不用了，brand 列连数据一起删掉（v13 起）
 * - stock_movement.production_date：入库时填的生产日期（按「生产日期+保质期」填的，或选到期日时拍照认出、没点「不记」的），
 *   下次入库点「同上次」用；
 *   升级前的记录没有，不拿到期日和保质期倒推（v14 起）
 * - stock_movement 加索引 ix_stock_movement_type_time (type, happened_at)：报表按「入库 / 出库 + 时间段」聚合（db/reportOverview.ts），
 *   看全部地点时不用把整张出入库表扫一遍（4 万条、本月：扫全表约 24 毫秒，走索引约 11 毫秒，电脑上量的）（v15 起）
 * - stock_batch 加索引 ix_stock_batch_stock (product_id, quantity, expiry_date)：提醒首页在库里按物品合计有库存的批次、
 *   找最早过期的一批（db/reminderSummary.ts），只读索引不用回表（v16 起）
 * - stock_product 加两个索引，都只给这一列非空的行建（v17 起）：ix_stock_product_barcode (barcode)：看全部地点时按条码找物品
 *   （条码索引 ux_stock_product_office_barcode 是地点在前，用不上，以前要把整张物品表扫一遍）；
 *   ix_stock_product_location (location, updated_at)：物品资料里「位置」的建议（最近用过的几个位置），以前也要扫整张物品表
 * - stocktake.categories / locations：开始盘点时挑的分类、存放位置（JSON 字符串，不挑为空；格式和挑选规则见 lib/stocktakeScope.ts）。
 *   categories 是 [{"kind","category"}]，locations 是 [位置或 null]；以前的盘点单两列都为空，照旧是所选大类的全部（v18 起；列名同联网版 v29）
 * - setting：键值设置（usage.scene 记这个库是哪个场景的）
 */
export async function migrateDbIfNeeded(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = row?.user_version ?? 0;
  if (currentVersion >= DATABASE_VERSION) return;

  if (currentVersion === 0) {
    // i18n-allow: 建表 SQL 里的默认单位「件」是存库的值
    await db.execAsync(`
      CREATE TABLE stock_product (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('food', 'daily')),
        barcode TEXT,
        name TEXT NOT NULL,
        brand TEXT,
        spec TEXT,
        unit TEXT NOT NULL DEFAULT '件',
        location TEXT,
        low_stock_threshold REAL,
        expiry_lead_days INTEGER,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX ux_stock_product_barcode ON stock_product(barcode) WHERE barcode IS NOT NULL;
      CREATE INDEX ix_stock_product_kind ON stock_product(kind);

      CREATE TABLE stock_batch (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES stock_product(id) ON DELETE CASCADE,
        quantity REAL NOT NULL,
        expiry_date TEXT,
        added_on TEXT NOT NULL,
        note TEXT
      );
      CREATE INDEX ix_stock_batch_product ON stock_batch(product_id);

      CREATE TABLE device (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        model TEXT,
        serial_no TEXT,
        quantity INTEGER NOT NULL DEFAULT 1,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE device_assignment (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL REFERENCES device(id) ON DELETE CASCADE,
        person TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        issued_on TEXT NOT NULL,
        returned_on TEXT,
        note TEXT
      );
      CREATE INDEX ix_device_assignment_device ON device_assignment(device_id);

      CREATE TABLE setting (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  if (currentVersion < 2) {
    // delta：入库为正、出库为负；调整（改批次数量、删批次）按实际变化记正负
    await db.execAsync(`
      CREATE TABLE stock_movement (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES stock_product(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('in', 'out', 'adjust')),
        delta REAL NOT NULL,
        expiry_date TEXT,
        happened_at TEXT NOT NULL,
        note TEXT
      );
      CREATE INDEX ix_stock_movement_product ON stock_movement(product_id, happened_at);
    `);
  }

  if (currentVersion < 3) {
    // 库存一律按 stock_product.unit（最小单位）记；包装规格只用于入库出库时换算和显示。
    // stock_movement 记下当时输入的数量和单位（如「2 箱」），delta 仍是最小单位。
    await db.execAsync(`
      CREATE TABLE stock_pack (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES stock_product(id) ON DELETE CASCADE,
        unit TEXT NOT NULL,
        size REAL NOT NULL CHECK (size > 0),
        barcode TEXT,
        sort INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX ix_stock_pack_product ON stock_pack(product_id);
      CREATE UNIQUE INDEX ux_stock_pack_barcode ON stock_pack(barcode) WHERE barcode IS NOT NULL;
      ALTER TABLE stock_movement ADD COLUMN input_qty REAL;
      ALTER TABLE stock_movement ADD COLUMN input_unit TEXT;
    `);
  }

  if (currentVersion < 4) {
    // 配件数量按「每件设备配几个」记；整机领用、退还时一起走
    await db.execAsync(`
      ALTER TABLE device ADD COLUMN purchase_date TEXT;
      ALTER TABLE device ADD COLUMN warranty_until TEXT;
      CREATE TABLE device_accessory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL REFERENCES device(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
        sort INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX ix_device_accessory_device ON device_accessory(device_id);
    `);
  }

  if (currentVersion < 5) {
    // 已有数据全部归到 1 号「默认办公点」，用户可以改名。
    // office_id 不加 REFERENCES：SQLite 在开着外键时不允许给已有表加带非空默认值的外键列，删办公点前由应用检查是否为空。
    // 包装条码原来全局唯一，改成普通索引，唯一性由应用按办公点检查。
    // i18n-allow: 建的第一个办公点叫「默认办公点」，是存库的值
    await db.execAsync(`
      CREATE TABLE office (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      INSERT INTO office (id, name, sort, created_at)
        VALUES (1, '默认办公点', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
      ALTER TABLE stock_product ADD COLUMN office_id INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE device ADD COLUMN office_id INTEGER NOT NULL DEFAULT 1;
      DROP INDEX IF EXISTS ux_stock_product_barcode;
      CREATE UNIQUE INDEX ux_stock_product_office_barcode ON stock_product(office_id, barcode) WHERE barcode IS NOT NULL;
      CREATE INDEX ix_stock_product_office ON stock_product(office_id, kind);
      DROP INDEX IF EXISTS ux_stock_pack_barcode;
      CREATE INDEX ix_stock_pack_barcode ON stock_pack(barcode);
      CREATE INDEX ix_device_office ON device(office_id);
    `);
  }

  if (currentVersion < 6) {
    await db.execAsync(`
      ALTER TABLE stock_movement ADD COLUMN unit_price REAL;
      ALTER TABLE stock_movement ADD COLUMN total_price REAL;
      ALTER TABLE device ADD COLUMN invoice_no TEXT;
    `);
  }

  if (currentVersion < 7) {
    // kinds：这次盘哪些分类，逗号分隔（food,daily,devices 的子集）
    // expected_qty：清点那一刻的账面数；counted_qty 为 null 表示还没盘；adjusted_qty：完成时对库存实际调了多少
    // 一个办公点同一时间只能有一个进行中的盘点（部分唯一索引）
    await db.execAsync(`
      CREATE TABLE stocktake (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        office_id INTEGER NOT NULL,
        kinds TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'done', 'cancelled')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        note TEXT
      );
      CREATE UNIQUE INDEX ux_stocktake_open_office ON stocktake(office_id) WHERE status = 'open';
      CREATE INDEX ix_stocktake_office ON stocktake(office_id, started_at);

      CREATE TABLE stocktake_item (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stocktake_id INTEGER NOT NULL REFERENCES stocktake(id) ON DELETE CASCADE,
        item_type TEXT NOT NULL CHECK (item_type IN ('product', 'device')),
        item_id INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('food', 'daily', 'devices')),
        name TEXT NOT NULL,
        unit TEXT NOT NULL,
        expected_qty REAL,
        counted_qty REAL,
        counted_at TEXT,
        adjusted_qty REAL,
        UNIQUE (stocktake_id, item_type, item_id)
      );
    `);
  }

  if (currentVersion < 8) {
    await db.execAsync(`
      ALTER TABLE device ADD COLUMN chip TEXT;
      ALTER TABLE device ADD COLUMN memory TEXT;
      ALTER TABLE device ADD COLUMN storage TEXT;
    `);
    await splitLegacyDeviceModels(db);
  }

  if (currentVersion > 0 && currentVersion < 9) {
    // 使用场景（家庭 / 办公，lib/terms.ts）：升级上来的老用户记成办公，界面和以前一样，也不弹首次选择。
    // 新装的（currentVersion 为 0）不写，打开时让用户选
    await db.runAsync(`INSERT OR IGNORE INTO setting (key, value) VALUES ('usage.scene', '"office"')`);
  }

  if (currentVersion < 10) {
    // 唯一索引按 NOCASE 兜底（只管英文字母大小写）；应用里改名、添加前先按姓名查重
    await db.execAsync(`
      CREATE TABLE person (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        note TEXT,
        sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX ux_person_name ON person(name COLLATE NOCASE);
    `);
  }

  if (currentVersion < 11) {
    // 部门名唯一索引同样按 NOCASE 兜底，应用里先查重。人员只存部门编号：部门改名不用改人员。
    // 加的外键列默认值是 NULL，开着外键时也能加；删部门时应用先把人员的部门清空，ON DELETE SET NULL 兜底
    await db.execAsync(`
      CREATE TABLE department (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX ux_department_name ON department(name COLLATE NOCASE);
      ALTER TABLE person ADD COLUMN department_id INTEGER REFERENCES department(id) ON DELETE SET NULL;
      ALTER TABLE person ADD COLUMN email TEXT;
      CREATE INDEX ix_person_department ON person(department_id);
    `);
  }

  if (currentVersion < 12) {
    // 先看有没有：同一个库被新版本打开过、又按旧版本号迁移时不会重复加
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(stock_product)');
    if (!columns.some((column) => column.name === 'shelf_life_amount')) {
      await db.execAsync(`
        ALTER TABLE stock_product ADD COLUMN shelf_life_amount INTEGER;
        ALTER TABLE stock_product ADD COLUMN shelf_life_unit TEXT;
      `);
    }
  }

  if (currentVersion < 13) {
    // 先看有没有：同一个库被新版本打开过、又按旧版本号迁移时不会重复加、重复删
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(stock_product)');
    if (!columns.some((column) => column.name === 'category')) {
      await db.execAsync('ALTER TABLE stock_product ADD COLUMN category TEXT');
    }
    // SQLite 3.35 起能 DROP COLUMN（expo-sqlite 自带 3.53）；brand 上没有索引、约束，可以直接删
    if (columns.some((column) => column.name === 'brand')) {
      await db.execAsync('ALTER TABLE stock_product DROP COLUMN brand');
    }
  }

  if (currentVersion < 14) {
    // 先看有没有：同一个库被新版本打开过、又按旧版本号迁移时不会重复加
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(stock_movement)');
    if (!columns.some((column) => column.name === 'production_date')) {
      await db.execAsync('ALTER TABLE stock_movement ADD COLUMN production_date TEXT');
    }
  }

  if (currentVersion < 15) {
    await db.execAsync('CREATE INDEX IF NOT EXISTS ix_stock_movement_type_time ON stock_movement(type, happened_at)');
  }

  if (currentVersion < 16) {
    await db.execAsync('CREATE INDEX IF NOT EXISTS ix_stock_batch_stock ON stock_batch(product_id, quantity, expiry_date)');
  }

  if (currentVersion < 17) {
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS ix_stock_product_barcode ON stock_product(barcode) WHERE barcode IS NOT NULL;
      CREATE INDEX IF NOT EXISTS ix_stock_product_location ON stock_product(location, updated_at) WHERE location IS NOT NULL;
    `);
  }

  if (currentVersion < 18) {
    // 开始盘点时挑的分类、存放位置。先看有没有，不重复加
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(stocktake)');
    if (!columns.some((column) => column.name === 'categories')) {
      await db.execAsync('ALTER TABLE stocktake ADD COLUMN categories TEXT');
    }
    if (!columns.some((column) => column.name === 'locations')) {
      await db.execAsync('ALTER TABLE stocktake ADD COLUMN locations TEXT');
    }
  }

  await db.execAsync(`PRAGMA user_version = ${DATABASE_VERSION}`);
}

/**
 * 以前电脑的芯片、内存、硬盘都写在「型号」里（如「M3 Pro 18G/512G」），拆到各自的栏里；
 * 只处理笔记本、台式机，且芯片、内存、硬盘三栏都还空着的；认不出的保持原样。
 */
export async function splitLegacyDeviceModels(db: SQLiteDatabase): Promise<number> {
  const placeholders = CONFIG_CATEGORIES.map(() => '?').join(', ');
  const rows = await db.getAllAsync<{ id: number; model: string }>(
    `SELECT id, model FROM device
      WHERE category IN (${placeholders}) AND model IS NOT NULL
        AND chip IS NULL AND memory IS NULL AND storage IS NULL`,
    CONFIG_CATEGORIES,
  );
  let changed = 0;
  for (const row of rows) {
    const split = splitLegacyModel(row.model);
    if (!split) continue;
    await db.runAsync('UPDATE device SET chip = ?, memory = ?, storage = ?, model = ? WHERE id = ?', [
      split.chip,
      split.memory,
      split.storage,
      split.model,
      row.id,
    ]);
    changed++;
  }
  return changed;
}
