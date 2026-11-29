/**
 * 界面语言：支持哪几种、手机系统语言对应哪一种。纯函数，有单测（tests/i18nLocale.test.ts）。
 * 单机版、联网版两个仓的这个文件一字不差；鸿蒙版照这里的规则写（docs/i18n.md）。
 *
 * - 设置里可以选「跟随系统」或下面 10 种之一，选择只存在本机（i18n/locale.ts）。
 * - 跟随系统时，按系统的语言列表从前往后找第一个支持的；都不支持用英文。
 * - 中文分简繁：地区是台湾、香港、澳门，或者语言标签里写了 Hant，用繁体；其余中文都用简体。
 * - 葡萄牙语只做了巴西葡语，葡萄牙等地的系统也用它；西班牙语不分地区。
 */

export const LANGUAGES = ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko', 'vi', 'th', 'id', 'es', 'pt-BR'] as const;

export type Language = (typeof LANGUAGES)[number];

/** 设置里存的值：跟随系统，或者指定一种语言 */
export type LanguageSetting = 'system' | Language;

/** 源语言：文案先写简体中文，别的语言照着翻 */
export const SOURCE_LANGUAGE: Language = 'zh-Hans';

/** 系统语言一个都不支持时用的 */
export const DEFAULT_LANGUAGE: Language = 'en';

/**
 * 每种语言用它自己的文字写出来的名字：语言选择页每一项的标题，不跟着界面语言变（看不懂当前语言的人也认得出自己的语言）。
 * 这里是语言自己的名字，不是界面文案，不进 locales。
 */
export const LANGUAGE_NATIVE_NAMES: Record<Language, string> = {
  'zh-Hans': '简体中文', // i18n-allow: 语言自己的名字
  'zh-Hant': '繁體中文', // i18n-allow: 语言自己的名字
  en: 'English',
  ja: '日本語', // i18n-allow: 语言自己的名字
  ko: '한국어',
  vi: 'Tiếng Việt',
  th: 'ไทย',
  id: 'Bahasa Indonesia',
  es: 'Español',
  'pt-BR': 'Português (Brasil)',
};

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

export function isLanguageSetting(value: unknown): value is LanguageSetting {
  return value === 'system' || isLanguage(value);
}

/** 存着的值读成设置：没存过、存坏了都按跟随系统 */
export function parseLanguageSetting(raw: string | null | undefined): LanguageSetting {
  return isLanguageSetting(raw) ? raw : 'system';
}

/** 繁体中文的地区：台湾、香港、澳门 */
const HANT_REGIONS = new Set(['TW', 'HK', 'MO']);

/**
 * 一个语言标签（zh-Hant-TW、zh-CN、en-US、pt-PT、in-ID……）对应哪种界面语言，不支持的返回 null。
 * 大小写、下划线都认（zh_tw、ZH-HK）。
 */
export function matchLanguageTag(tag: string): Language | null {
  const parts = tag.trim().replace(/_/g, '-').split('-').filter(Boolean);
  const base = parts[0]?.toLowerCase();
  if (!base) return null;
  const rest = parts.slice(1);
  if (base === 'zh') {
    const traditional = rest.some((part) => part.toLowerCase() === 'hant' || HANT_REGIONS.has(part.toUpperCase()));
    return traditional ? 'zh-Hant' : 'zh-Hans';
  }
  if (base === 'en') return 'en';
  if (base === 'ja') return 'ja';
  if (base === 'ko') return 'ko';
  if (base === 'vi') return 'vi';
  if (base === 'th') return 'th';
  // 安卓老版本把印尼语报成 in
  if (base === 'id' || base === 'in') return 'id';
  if (base === 'es') return 'es';
  if (base === 'pt') return 'pt-BR';
  return null;
}

/** 系统的语言列表（按用户排的先后）里第一个支持的；都不支持用英文 */
export function resolveSystemLanguage(tags: readonly string[]): Language {
  for (const tag of tags) {
    const language = matchLanguageTag(tag);
    if (language) return language;
  }
  return DEFAULT_LANGUAGE;
}

/** 设置加上系统语言，算出最后用哪种 */
export function resolveLanguage(setting: LanguageSetting, systemTags: readonly string[]): Language {
  return setting === 'system' ? resolveSystemLanguage(systemTags) : setting;
}

/**
 * 缺文案时往哪找（i18next 的 fallbackLng）：繁体先找简体；其余语言先找英文，再找简体。
 * 简体是源语言，键最全。
 */
export function fallbackChain(language: Language): Language[] {
  if (language === SOURCE_LANGUAGE) return [];
  if (language === 'zh-Hant') return [SOURCE_LANGUAGE];
  if (language === 'en') return [SOURCE_LANGUAGE];
  return ['en', SOURCE_LANGUAGE];
}
