import { createInstance, type TFunction } from 'i18next';
import { initReactI18next } from 'react-i18next';

import { fallbackChain, LANGUAGES, SOURCE_LANGUAGE, type Language } from './languages';
import { installPluralRulesFallback } from './pluralRules';
import { RESOURCES } from './resources';

/**
 * i18next 实例：所有语言的文案在 resources.ts 里打包好，这里同步初始化（不等异步加载），一 import 就能用。
 * 只放 i18next 本身，不碰 React Native 的模块，单测、格式化工具、通知文字都能直接 import。
 * 现在用哪种语言、跟随系统、存到本机，见 locale.ts；组件里用 react-i18next 的 useTranslation()。
 *
 * - 所有模块放在同一个命名空间（translation）里，第一层是模块名：t('settings.language.title')；
 * - 缺键时往哪找见 languages.ts 的 fallbackChain（繁体 → 简体；其余 → 英文 → 简体）；
 * - 插值不转义（React Native 的 Text 不会把字当 HTML）；
 * - 复数用 i18next 的 _one / _other 后缀，选哪个靠 Intl.PluralRules，Hermes 上没有时装兜底（pluralRules.ts）。
 */

installPluralRulesFallback();

const fallbackLng: Record<string, Language[]> = { default: [SOURCE_LANGUAGE] };
for (const language of LANGUAGES) fallbackLng[language] = fallbackChain(language);

export const i18n = createInstance();

i18n.use(initReactI18next).init({
  resources: Object.fromEntries(LANGUAGES.map((language) => [language, { translation: RESOURCES[language] }])),
  lng: SOURCE_LANGUAGE,
  fallbackLng,
  supportedLngs: [...LANGUAGES],
  // zh-Hans、pt-BR 整个当语言代码用，不拆成 zh、pt 再去找
  load: 'currentOnly',
  nonExplicitSupportedLngs: false,
  defaultNS: 'translation',
  ns: ['translation'],
  initAsync: false,
  interpolation: { escapeValue: false },
  returnNull: false,
  react: { useSuspense: false },
});

/** 指定语言的 t（不改当前语言）：格式化工具、通知按某种语言出字用 */
export function fixedT(language: Language): TFunction {
  return i18n.getFixedT(language);
}

/** 键在这种语言（含缺键时往下找的语言）里有没有文案：服务端错误码只翻认得的 */
export function hasText(key: string, language: Language): boolean {
  return i18n.exists(key, { lng: language });
}

/** 键的类型从源语言（简体中文）的 JSON 来：t('settings.languge.title') 这种写错的键 typecheck 就报错 */
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: import('./resources').SourceResources };
    returnNull: false;
  }
}

/**
 * 按拼出来的键取文案（键在运行时才知道：错误码、星期几、币种代码）：键不在类型里，不报错，缺了返回键本身。
 * 写死的键一律用 t('...')，typecheck 能查出写错的键
 */
export function textIn(language: Language, key: string, options?: Record<string, unknown>): string {
  return (i18n.getFixedT(language) as unknown as (key: string, options?: Record<string, unknown>) => string)(key, options);
}
