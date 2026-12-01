import { Storage } from 'expo-sqlite/kv-store';

/**
 * 语言、币种（单机）存在哪：和外观模式一样用 expo-sqlite 自带的键值存储（单独一个小库文件，不进导出的备份，也不同步）。
 * 能同步读：App 一启动、第一屏画出来之前就要知道用哪种语言，等异步读完再换会先闪一下别的语言。
 */
export const prefsStorage = {
  getItem: (key: string): string | null => Storage.getItemSync(key),
  setItem: (key: string, value: string): void => Storage.setItemSync(key, value),
};
