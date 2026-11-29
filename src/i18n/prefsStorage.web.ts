/**
 * 网页版：语言存在浏览器的 localStorage（只在这个浏览器里，不传服务端）。
 * 浏览器禁用存储时读写会出错，由 locale.ts 接住：这次照样生效，下次不记得。
 */
export const prefsStorage = {
  getItem: (key: string): string | null => globalThis.localStorage.getItem(`itemkeeper.${key}`),
  setItem: (key: string, value: string): void => globalThis.localStorage.setItem(`itemkeeper.${key}`, value),
};
