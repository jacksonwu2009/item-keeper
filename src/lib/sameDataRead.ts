import type { SQLiteDatabase } from 'expo-sqlite';

import { dataVersionOf } from './pageReads';

/**
 * 标签页（食品、日用品、设备）回到前台时读的：库里数据从上次读的时候起没变过、
 * 条件也一样（tag，比如今天的日期），就直接给回上次读到的那一份（同一个对象），不再读库。
 * 页面拿到同一个对象，useFocusData 里存的数据前后一样，React 不重画，列表也不重新算状态、排序、过滤。
 * 数据变没变看的和 lib/pageReads 一样（dataVersionOf：本连接改过的行数 + 别的连接提交的次数，任何增删改都会变，改的是别的表也算）；
 * 网页版查不了，每次都读。读之前先记下版本，读的过程中有人改了，下次一比不一样，照样重读。
 * 每调一次 keepWhileUnchanged 得到一个新的读法，各自只记最后读到的一份：页面换了条件（换办公点）就换一个读法，旧的那份跟着丢掉。
 */
export function keepWhileUnchanged<T>(db: SQLiteDatabase, load: () => Promise<T>): (tag?: string) => Promise<T> {
  let last: { version: string; tag: string; value: T } | null = null;
  return async (tag = '') => {
    const version = await dataVersionOf(db);
    if (version !== null && last !== null && last.version === version && last.tag === tag) return last.value;
    const value = await load();
    last = version === null ? null : { version, tag, value };
    return value;
  };
}
