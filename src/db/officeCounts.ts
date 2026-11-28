import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * 每个办公点（地点）各有几种食品、日用品、设备：导入导出页按所选办公点合计、导入前说会替换掉多少用（components/BackupManager）。
 * 在库里按办公点、分类数（走 stock_product (office_id, kind)、device (office_id) 的索引，只读索引），
 * 不把全部物品、设备读出来再数（1.5 万样物品时手机上要四百到七百毫秒）。照鸿蒙版的 countItemsByOffice。
 * 没有东西的办公点不在结果里（按 0 算）。单机版、联网版这个文件一样；网页版没有导入导出，不用它。
 */
export type ItemCounts = { food: number; daily: number; devices: number };

export async function countItemsByOffice(db: SQLiteDatabase): Promise<Record<number, ItemCounts>> {
  const [products, devices] = await Promise.all([
    db.getAllAsync<{ officeId: number; kind: string; count: number }>(
      'SELECT office_id AS officeId, kind, COUNT(*) AS count FROM stock_product GROUP BY office_id, kind',
    ),
    db.getAllAsync<{ officeId: number; count: number }>('SELECT office_id AS officeId, COUNT(*) AS count FROM device GROUP BY office_id'),
  ]);
  const counts: Record<number, ItemCounts> = {};
  const of = (officeId: number) => (counts[officeId] ??= { food: 0, daily: 0, devices: 0 });
  for (const row of products) {
    if (row.kind === 'food' || row.kind === 'daily') of(row.officeId)[row.kind] = row.count;
  }
  for (const row of devices) of(row.officeId).devices = row.count;
  return counts;
}
