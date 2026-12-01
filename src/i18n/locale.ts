import { getLocales } from 'expo-localization';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { parseCurrencyChoice, type CurrencyChoice } from './currencies';
import { currentFormat, setCurrentFormat } from './current';
import type { FormatLocale } from './format';
import { i18n } from './i18n';
import { parseLanguageSetting, resolveLanguage, type Language, type LanguageSetting } from './languages';
import { prefsStorage } from './prefsStorage';

/**
 * 现在用哪种语言、哪种币种：整个 App 一份，存在本机（prefsStorage），不进两个场景的库、不进备份、不同步。
 * 和外观模式（hooks/useTheme）一样是模块里的一个值加订阅：组件用 useLocale() / useFormat()，
 * 不在组件里的代码（报表算数、排通知）用 currentFormat() / currentLanguage() 在调用时读一次。
 *
 * - 语言：设置里选「跟随系统」或某一种。跟随系统时 App 回到前台再看一次系统语言（在系统设置里改了语言回来就换）。
 *   换了马上整个 App 换：i18next 换语言，用了 useTranslation() 的组件都会重画。
 * - 币种：单机（以及联网版没开同步）用本机存的，默认人民币；联网版开了同步时由公司定（setCompanyCurrency，见 currencyControl）。
 */

const LANGUAGE_KEY = 'language';
const CURRENCY_KEY = 'currency';

export type LocaleState = {
  /** 设置里选的：跟随系统或某种语言 */
  languageSetting: LanguageSetting;
  /** 系统语言对应的那种（跟随系统时用它） */
  systemLanguage: Language;
  /** 最后用的语言 */
  language: Language;
  /** 本机存的币种（单机用；联网版开了同步时不用它） */
  localCurrency: CurrencyChoice;
  /** 公司定的币种：联网版开了同步才有，没有为 null */
  companyCurrency: CurrencyChoice | null;
  /** 最后用的币种 */
  currency: CurrencyChoice;
};

function systemTags(): string[] {
  try {
    return getLocales().map((locale) => locale.languageTag);
  } catch {
    return [];
  }
}

function readItem(key: string): string | null {
  try {
    return prefsStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string): boolean {
  try {
    prefsStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function build(languageSetting: LanguageSetting, localCurrency: CurrencyChoice, companyCurrency: CurrencyChoice | null): LocaleState {
  const systemLanguage = resolveLanguage('system', systemTags());
  const language = languageSetting === 'system' ? systemLanguage : languageSetting;
  return { languageSetting, systemLanguage, language, localCurrency, companyCurrency, currency: companyCurrency ?? localCurrency };
}

let state: LocaleState = build(parseLanguageSetting(readItem(LANGUAGE_KEY)), parseCurrencyChoice(readItem(CURRENCY_KEY)), null);
setCurrentFormat({ lang: state.language, currency: state.currency });
const listeners = new Set<() => void>();
const languageListeners = new Set<(language: Language) => void>();

function applyLanguage(language: Language) {
  if (i18n.language !== language) i18n.changeLanguage(language).catch(() => undefined);
  if (Platform.OS === 'web' && typeof document !== 'undefined') document.documentElement.lang = language;
}
applyLanguage(state.language);

function update(next: LocaleState) {
  const previous = state;
  if (
    previous.languageSetting === next.languageSetting &&
    previous.language === next.language &&
    previous.systemLanguage === next.systemLanguage &&
    previous.localCurrency === next.localCurrency &&
    previous.companyCurrency === next.companyCurrency
  ) {
    return;
  }
  state = next;
  if (previous.language !== next.language || previous.currency !== next.currency) {
    setCurrentFormat({ lang: next.language, currency: next.currency });
  }
  if (previous.language !== next.language) applyLanguage(next.language);
  for (const listener of listeners) listener();
  if (previous.language !== next.language) for (const listener of languageListeners) listener(next.language);
}

/** App 回到前台：跟随系统时再看一次系统语言 */
AppState.addEventListener('change', (appState) => {
  if (appState === 'active') refreshSystemLanguage();
});

export function refreshSystemLanguage(): void {
  update(build(state.languageSetting, state.localCurrency, state.companyCurrency));
}

export function getLocaleState(): LocaleState {
  return state;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 语言变了（不管是手动选的还是系统改的）时调：重排通知用（通知的字按排的时候的语言写） */
export function onLanguageChange(listener: (language: Language) => void): () => void {
  languageListeners.add(listener);
  return () => languageListeners.delete(listener);
}

/** 设置里选语言：马上生效；没存上返回 false（这次照样生效，下次打开不记得） */
export function setLanguageSetting(setting: LanguageSetting): boolean {
  update(build(setting, state.localCurrency, state.companyCurrency));
  return writeItem(LANGUAGE_KEY, setting);
}

/** 单机选币种：马上生效；没存上返回 false */
export function setLocalCurrency(currency: CurrencyChoice): boolean {
  update(build(state.languageSetting, currency, state.companyCurrency));
  return writeItem(CURRENCY_KEY, currency);
}

/** 联网版：公司的币种（开了同步、读到 /api/me 时给；没开同步、退出登录时给 null，改用本机的） */
export function setCompanyCurrency(currency: CurrencyChoice | null): void {
  update(build(state.languageSetting, state.localCurrency, currency));
}

export { currentFormat, currentLanguage } from './current';

export function useLocale(): LocaleState {
  return useSyncExternalStore(subscribeLocale, getLocaleState, getLocaleState);
}

/** 组件里写数、金额、日期用：语言或币种变了会重画；同一组语言、币种拿到的是同一个对象，可以放进 useMemo 的依赖 */
export function useFormat(): FormatLocale {
  return useSyncExternalStore(subscribeLocale, currentFormat, currentFormat);
}
