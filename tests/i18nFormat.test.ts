import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { builtinLabel, defineBuiltins } from '../src/i18n/builtins';
import { CURRENCIES, parseCompanyCurrency, parseCurrencyChoice, type CurrencyChoice } from '../src/i18n/currencies';
import { formatDate, formatDateTime, formatDayRange, formatMoney, formatMonthRange, formatNumber, weekdayName, type FormatLocale } from '../src/i18n/format';
import { fixedT, i18n } from '../src/i18n/i18n';
import { fallbackChain, LANGUAGES, matchLanguageTag, resolveLanguage, resolveSystemLanguage, type Language } from '../src/i18n/languages';
import { selectPlural } from '../src/i18n/pluralRules';
import { errorText, previewMessageTexts, readErrorDetail, rejectionText, serverErrorText } from '../src/i18n/serverErrors';
import { chartUnitText, formatColumnValue, formatMoneyShort, fullValueParts, pickChartScale } from '../src/lib/reportNumber';

/** 每种语言、一个日期（2026-11-29 是星期日）的几种写法 */
const DATES: Record<Language, { full: string; monthDayWeekday: string; yearMonth: string; month: string; dayRange: string; oneDay: string }> = {
  'zh-Hans': { full: '2026年11月29日', monthDayWeekday: '11月29日 星期日', yearMonth: '2026年11月', month: '11月', dayRange: '9–15日', oneDay: '1日' },
  'zh-Hant': { full: '2026年11月29日', monthDayWeekday: '11月29日 星期日', yearMonth: '2026年11月', month: '11月', dayRange: '9–15日', oneDay: '1日' },
  en: { full: 'Nov 29, 2026', monthDayWeekday: 'Sunday, Nov 29', yearMonth: 'November 2026', month: 'Nov', dayRange: '9–15', oneDay: '1' },
  ja: { full: '2026年11月29日', monthDayWeekday: '11月29日（日）', yearMonth: '2026年11月', month: '11月', dayRange: '9〜15日', oneDay: '1日' },
  ko: { full: '2026년 11월 29일', monthDayWeekday: '11월 29일 일요일', yearMonth: '2026년 11월', month: '11월', dayRange: '9~15일', oneDay: '1일' },
  vi: { full: '29/11/2026', monthDayWeekday: 'Chủ Nhật, 29/11', yearMonth: 'Tháng 11/2026', month: 'T11', dayRange: '9–15', oneDay: '1' },
  th: { full: '29 พ.ย. 2026', monthDayWeekday: 'วันอาทิตย์ที่ 29 พ.ย.', yearMonth: 'พฤศจิกายน 2026', month: 'พ.ย.', dayRange: '9–15', oneDay: '1' },
  id: { full: '29 Nov 2026', monthDayWeekday: 'Minggu, 29 Nov', yearMonth: 'November 2026', month: 'Nov', dayRange: '9–15', oneDay: '1' },
  es: { full: '29 nov 2026', monthDayWeekday: 'domingo, 29 nov', yearMonth: 'noviembre de 2026', month: 'nov', dayRange: '9–15', oneDay: '1' },
  'pt-BR': { full: '29 de nov. de 2026', monthDayWeekday: 'domingo, 29 de nov.', yearMonth: 'novembro de 2026', month: 'nov.', dayRange: '9–15', oneDay: '1' },
};

describe('日期按语言写', () => {
  for (const language of LANGUAGES) {
    it(language, () => {
      const expected = DATES[language];
      assert.equal(formatDate('2026-11-29', 'full', language), expected.full);
      assert.equal(formatDate('2026-11-29', 'monthDayWeekday', language), expected.monthDayWeekday);
      assert.equal(formatDate({ year: 2026, month: 11, day: 29 }, 'yearMonth', language), expected.yearMonth);
      assert.equal(formatDate('2026-11-01', 'month', language), expected.month);
      assert.equal(formatDayRange(9, 15, language), expected.dayRange);
      assert.equal(formatDayRange(1, 1, language), expected.oneDay);
    });
  }

  it('读不出来的日期原样返回；时间一律 24 小时制，不是今年的带年份', () => {
    assert.equal(formatDate('不是日期', 'full', 'en'), '不是日期');
    const now = new Date(2026, 10, 30);
    assert.equal(formatDateTime(new Date(2026, 10, 18, 9, 5), 'zh-Hans', now), '11月18日 09:05');
    assert.equal(formatDateTime(new Date(2025, 10, 18, 21, 30), 'zh-Hans', now), '2025年11月18日 21:30');
    assert.equal(formatDateTime(new Date(2026, 10, 18, 21, 30), 'en', now), 'Nov 18 21:30');
  });

  it('只写年份、同一年里几个月、列表小字、网页版月历：简体和原来的写法一样', () => {
    assert.equal(formatDate({ year: 2026, month: 1, day: 1 }, 'year', 'zh-Hans'), '2026年');
    assert.equal(formatDate({ year: 2026, month: 1, day: 1 }, 'year', 'en'), '2026');
    assert.equal(formatMonthRange(2026, 9, 11, 'zh-Hans'), '2026年9月–11月');
    assert.equal(formatMonthRange(2026, 9, 11, 'en'), 'September–November 2026');
    assert.equal(formatDate('2026-11-09', 'compact', 'zh-Hans'), '2026-11-09');
    assert.equal(formatDate('2026-11-09', 'compact', 'en'), 'Nov 9, 2026');
    assert.equal(formatDate({ year: 2026, month: 11, day: 1 }, 'calendarYearMonth', 'zh-Hans'), '2026 年 11 月');
    assert.equal(formatDate({ year: 2026, month: 11, day: 1 }, 'calendarMonth', 'zh-Hans'), '11 月');
    assert.equal(formatDate({ year: 2026, month: 11, day: 1 }, 'calendarYear', 'zh-Hans'), '2026 年');
    assert.equal(formatDate({ year: 2026, month: 11, day: 1 }, 'calendarYearMonth', 'en'), 'November 2026');
    assert.deepEqual([1, 0].map((index) => weekdayName(index, 'zh-Hans', 'narrow')), ['一', '日']);
    assert.deepEqual([1, 0].map((index) => weekdayName(index, 'en', 'narrow')), ['Mo', 'Su']);
    assert.equal(weekdayName(1, 'zh-Hans', 'short'), '周一');
  });
});

describe('数字按语言写', () => {
  it('上限提示：简体中文也加逗号（和原来的 99,999 一样），别的语言按语言', () => {
    assert.equal(formatNumber(1000000000, 'zh-Hans', { groupInChinese: true }), '1,000,000,000');
    assert.equal(formatNumber(99999, 'zh-Hans'), '99999');
    assert.equal(formatNumber(99999, 'es', { groupInChinese: true }), '99.999');
  });

  it('千位分隔符、小数点；简体中文照原来不加分隔符', () => {
    assert.equal(formatNumber(1234567.891, 'zh-Hans'), '1234567.89');
    assert.equal(formatNumber(1234567.891, 'en'), '1,234,567.89');
    assert.equal(formatNumber(1234567.891, 'ja'), '1,234,567.89');
    assert.equal(formatNumber(1234567.891, 'es'), '1.234.567,89');
    assert.equal(formatNumber(1234567.891, 'pt-BR'), '1.234.567,89');
    assert.equal(formatNumber(1234567.891, 'vi'), '1.234.567,89');
    assert.equal(formatNumber(1234567.891, 'id'), '1.234.567,89');
    assert.equal(formatNumber(-1234.5, 'en'), '-1,234.5');
    assert.equal(formatNumber(2.5, 'en', { minDecimals: 2 }), '2.50');
    assert.equal(formatNumber(1.005, 'en'), '1.01');
    assert.equal(formatNumber(-0.001, 'en'), '0');
    assert.equal(formatNumber(12, 'en'), '12');
  });
});

describe('金额按语言和币种写', () => {
  /** 英文界面下每种币种 */
  const EN: Record<CurrencyChoice, string> = {
    CNY: 'CN¥1,234.50',
    HKD: 'HK$1,234.50',
    TWD: 'NT$1,234.50',
    USD: '$1,234.50',
    EUR: '€1,234.50',
    JPY: '¥1,235',
    KRW: '₩1,235',
    VND: '₫1,235',
    THB: '฿1,234.50',
    IDR: 'Rp1,235',
    BRL: 'R$1,234.50',
    none: '1,234.50',
  };
  /** 简体中文界面下每种币种（人民币和原来一样写「元」，不加千位分隔符） */
  const ZH: Record<CurrencyChoice, string> = {
    CNY: '1234.50 元',
    HKD: '1234.50 港元',
    TWD: '1234.50 新台币',
    USD: '1234.50 美元',
    EUR: '1234.50 欧元',
    JPY: '1235 日元',
    KRW: '1235 韩元',
    VND: '1235 越南盾',
    THB: '1234.50 泰铢',
    IDR: '1235 印尼盾',
    BRL: '1234.50 雷亚尔',
    none: '1234.50',
  };

  it('英文界面，11 种币种和不显示币种', () => {
    for (const currency of [...CURRENCIES, 'none'] as CurrencyChoice[]) {
      assert.equal(formatMoney(1234.5, { lang: 'en', currency }), EN[currency], currency);
    }
  });

  it('简体中文界面，11 种币种和不显示币种', () => {
    for (const currency of [...CURRENCIES, 'none'] as CurrencyChoice[]) {
      assert.equal(formatMoney(1234.5, { lang: 'zh-Hans', currency }), ZH[currency], currency);
    }
  });

  it('每种语言用当地常用的币种', () => {
    const cases: [FormatLocale, string][] = [
      [{ lang: 'zh-Hant', currency: 'TWD' }, '1,234.50 元'],
      [{ lang: 'zh-Hant', currency: 'HKD' }, '1,234.50 港元'],
      [{ lang: 'ja', currency: 'JPY' }, '1,235円'],
      [{ lang: 'ja', currency: 'USD' }, '1,234.50ドル'],
      [{ lang: 'ko', currency: 'KRW' }, '1,235원'],
      [{ lang: 'vi', currency: 'VND' }, '1.235 ₫'],
      [{ lang: 'th', currency: 'THB' }, '฿1,234.50'],
      [{ lang: 'id', currency: 'IDR' }, 'Rp1.235'],
      [{ lang: 'es', currency: 'EUR' }, '1.234,50 €'],
      [{ lang: 'pt-BR', currency: 'BRL' }, 'R$ 1.234,50'],
    ];
    for (const [fmt, expected] of cases) assert.equal(formatMoney(1234.5, fmt), expected, `${fmt.lang} ${fmt.currency}`);
  });

  it('负数的「-」写在最前面；单价可以多写几位小数', () => {
    assert.equal(formatMoney(-12.3, { lang: 'en', currency: 'USD' }), '-$12.30');
    assert.equal(formatMoney(-12.3, { lang: 'es', currency: 'EUR' }), '-12,30 €');
    assert.equal(formatMoney(0.0833, { lang: 'en', currency: 'USD' }, { minDecimals: 2, maxDecimals: 4 }), '$0.0833');
    assert.equal(formatMoney(2.5, { lang: 'zh-Hans', currency: 'CNY' }, { minDecimals: 2, maxDecimals: 4 }), '2.50 元');
    // 不写小数的币种，单价也按整数（0.0833 日元写 0）
    assert.equal(formatMoney(120.4, { lang: 'ja', currency: 'JPY' }, { minDecimals: 2, maxDecimals: 4 }), '120.4円');
  });
});

describe('报表的大数单位按语言', () => {
  it('中日韩每档 1 万倍，别的语言每档 1000 倍', () => {
    const names = (language: Language) => [9999, 10000, 100000000].map((value) => pickChartScale([value], language).name);
    assert.deepEqual(names('zh-Hans'), ['', '万', '亿']);
    assert.deepEqual(names('zh-Hant'), ['', '萬', '億']);
    assert.deepEqual(names('ja'), ['', '万', '億']);
    assert.deepEqual(names('ko'), ['', '만', '억']);
    for (const language of ['en', 'vi', 'th', 'id', 'es', 'pt-BR'] as const) {
      assert.deepEqual([999, 1000, 1000000, 1000000000].map((value) => pickChartScale([value], language).name), ['', 'K', 'M', 'B'], language);
    }
  });

  it('看四舍五入以后写出来的数：到了 1000 就换大一级（K/M/B）', () => {
    assert.equal(pickChartScale([999.4], 'en').name, '');
    assert.equal(pickChartScale([999.5], 'en').name, 'K');
    assert.equal(pickChartScale([999499], 'en').name, 'K');
    assert.equal(pickChartScale([999500], 'en').name, 'M');
    const k = pickChartScale([582300], 'en');
    assert.deepEqual([582300, 13600, 880, 9].map((value) => formatColumnValue(value, k, 'en')), ['582', '13.6', '0.88', '<0.01']);
    // 小数点按语言
    assert.deepEqual([13600, 880].map((value) => formatColumnValue(value, k, 'es')), ['13,6', '0,88']);
    assert.equal(formatColumnValue(9, k, 'es'), '<0,01');
  });

  it('顶部大数字：每种语言的缩写和完整的数', () => {
    const cases: [FormatLocale, { text: string; full: string | null }][] = [
      [{ lang: 'zh-Hans', currency: 'CNY' }, { text: '764.81 万', full: '7648050.42 元' }],
      [{ lang: 'zh-Hant', currency: 'TWD' }, { text: '764.81 萬', full: '7,648,050.42 元' }],
      [{ lang: 'ja', currency: 'JPY' }, { text: '764.81万円', full: '7,648,050円' }],
      [{ lang: 'ko', currency: 'KRW' }, { text: '764.81만 원', full: '7,648,050원' }],
      [{ lang: 'en', currency: 'USD' }, { text: '$7.65M', full: '$7,648,050.42' }],
      [{ lang: 'vi', currency: 'VND' }, { text: '7,65M ₫', full: '7.648.050 ₫' }],
      [{ lang: 'th', currency: 'THB' }, { text: '฿7.65M', full: '฿7,648,050.42' }],
      [{ lang: 'id', currency: 'IDR' }, { text: 'Rp7,65M', full: 'Rp7.648.050' }],
      [{ lang: 'es', currency: 'EUR' }, { text: '7,65M €', full: '7.648.050,42 €' }],
      [{ lang: 'pt-BR', currency: 'BRL' }, { text: 'R$ 7,65M', full: 'R$ 7.648.050,42' }],
      [{ lang: 'en', currency: 'none' }, { text: '7.65M', full: '7,648,050.42' }],
    ];
    for (const [fmt, expected] of cases) assert.deepEqual(formatMoneyShort(7648050.42, fmt), expected, `${fmt.lang} ${fmt.currency}`);
    assert.deepEqual(formatMoneyShort(758.3, { lang: 'en', currency: 'USD' }), { text: '$758.30', full: null });
    assert.deepEqual(formatMoneyShort(-12500, { lang: 'en', currency: 'USD' }), { text: '-$12.50K', full: '-$12,500.00' });
    // 999.995 写出来是 1000.00，换成 K
    assert.deepEqual(formatMoneyShort(999.995, { lang: 'en', currency: 'USD' }), { text: '$1.00K', full: '$1,000.00' });
  });

  it('图标题右边的单位按语言和币种组合', () => {
    const wan = pickChartScale([582300], 'zh-Hans');
    assert.equal(chartUnitText(wan, { kind: 'money' }, { lang: 'zh-Hans', currency: 'USD' }), '单位：万美元');
    assert.equal(chartUnitText(pickChartScale([582300], 'zh-Hant'), { kind: 'money' }, { lang: 'zh-Hant', currency: 'TWD' }), '單位：萬元');
    assert.equal(chartUnitText(pickChartScale([582300], 'ja'), { kind: 'money' }, { lang: 'ja', currency: 'JPY' }), '単位：万円');
    assert.equal(chartUnitText(pickChartScale([582300], 'ko'), { kind: 'money' }, { lang: 'ko', currency: 'KRW' }), '단위: 만 원');
    assert.equal(chartUnitText(pickChartScale([500], 'ko'), { kind: 'money' }, { lang: 'ko', currency: 'KRW' }), '단위: 원');
    assert.equal(chartUnitText(pickChartScale([582300], 'en'), { kind: 'money' }, { lang: 'en', currency: 'USD' }), 'Unit: $K');
    assert.equal(chartUnitText(pickChartScale([500], 'en'), { kind: 'money' }, { lang: 'en', currency: 'USD' }), 'Unit: $');
    assert.equal(chartUnitText(pickChartScale([5823000], 'es'), { kind: 'money' }, { lang: 'es', currency: 'EUR' }), 'Unidad: M €');
    assert.equal(chartUnitText(pickChartScale([582300], 'pt-BR'), { kind: 'money' }, { lang: 'pt-BR', currency: 'BRL' }), 'Unidade: R$ K');
    assert.equal(chartUnitText(pickChartScale([582300], 'en'), { kind: 'count', unit: 'times' }, { lang: 'en', currency: 'USD' }), 'Unit: K times');
    // 不显示币种：缩写了只写档，没缩写什么都不写
    assert.equal(chartUnitText(pickChartScale([582300], 'en'), { kind: 'money' }, { lang: 'en', currency: 'none' }), 'Unit: K');
    assert.equal(chartUnitText(pickChartScale([500], 'en'), { kind: 'money' }, { lang: 'en', currency: 'none' }), '');
  });

  it('点柱子的小框：数前后写什么', () => {
    assert.deepEqual(fullValueParts(753412.8, { kind: 'money' }), { before: '', number: '753412.80', after: ' 元' });
    assert.deepEqual(fullValueParts(753412.8, { kind: 'money' }, { lang: 'en', currency: 'USD' }), { before: '$', number: '753,412.80', after: '' });
    assert.deepEqual(fullValueParts(753412.8, { kind: 'money' }, { lang: 'pt-BR', currency: 'BRL' }), { before: 'R$ ', number: '753.412,80', after: '' });
    assert.deepEqual(fullValueParts(753412.8, { kind: 'money' }, { lang: 'ja', currency: 'JPY' }), { before: '', number: '753,413', after: '円' });
    assert.deepEqual(fullValueParts(8236, { kind: 'count', unit: '次' }), { before: '', number: '8236', after: ' 次' });
    assert.deepEqual(fullValueParts(8236, { kind: 'count', unit: 'times' }, { lang: 'en', currency: 'USD' }), { before: '', number: '8,236', after: ' times' });
    assert.deepEqual(fullValueParts(12.3, { kind: 'money' }, { lang: 'en', currency: 'none' }), { before: '', number: '12.30', after: '' });
  });
});

describe('复数', () => {
  it('英语、西语、葡语分一个和多个，别的语言不分', () => {
    const t = (language: Language, count: number) => fixedT(language)('common.peopleCount', { count });
    assert.equal(t('en', 1), '1 person');
    assert.equal(t('en', 2), '2 people');
    assert.equal(t('es', 1), '1 persona');
    assert.equal(t('es', 3), '3 personas');
    assert.equal(t('pt-BR', 1), '1 pessoa');
    assert.equal(t('pt-BR', 1000000), '1000000 pessoas');
    assert.equal(t('zh-Hans', 1), '1 人');
    assert.equal(t('ja', 1), '1人');
    assert.equal(t('ko', 2), '2명');
  });

  it('Hermes 上没有 Intl.PluralRules 时用的兜底，和 Node 自带的选得一样', () => {
    for (const language of LANGUAGES) {
      const native = new Intl.PluralRules(language);
      for (const value of [0, 1, 1.5, 2, 5, 21, 100, 1000000, 2000000]) {
        assert.equal(selectPlural(language, value), native.select(value), `${language} ${value}`);
      }
    }
  });
});

describe('语言', () => {
  it('系统语言标签对应哪种', () => {
    const cases: [string, Language | null][] = [
      ['zh-CN', 'zh-Hans'],
      ['zh-Hans-CN', 'zh-Hans'],
      ['zh-SG', 'zh-Hans'],
      ['zh', 'zh-Hans'],
      ['zh-TW', 'zh-Hant'],
      ['zh-HK', 'zh-Hant'],
      ['zh-MO', 'zh-Hant'],
      ['zh-Hant', 'zh-Hant'],
      ['zh-Hant-CN', 'zh-Hant'],
      ['zh_tw', 'zh-Hant'],
      ['en-US', 'en'],
      ['en-GB', 'en'],
      ['ja-JP', 'ja'],
      ['ko-KR', 'ko'],
      ['vi-VN', 'vi'],
      ['th-TH', 'th'],
      ['id-ID', 'id'],
      ['in-ID', 'id'],
      ['es-MX', 'es'],
      ['pt-BR', 'pt-BR'],
      ['pt-PT', 'pt-BR'],
      ['fr-FR', null],
      ['', null],
    ];
    for (const [tag, expected] of cases) assert.equal(matchLanguageTag(tag), expected, tag);
  });

  it('按系统语言列表的先后找第一个支持的，都不支持用英文；指定了就用指定的', () => {
    assert.equal(resolveSystemLanguage(['fr-FR', 'ja-JP', 'en-US']), 'ja');
    assert.equal(resolveSystemLanguage(['fr-FR', 'de-DE']), 'en');
    assert.equal(resolveSystemLanguage([]), 'en');
    assert.equal(resolveLanguage('system', ['zh-HK']), 'zh-Hant');
    assert.equal(resolveLanguage('th', ['zh-HK']), 'th');
  });

  it('缺文案时：繁体找简体，别的先找英文再找简体', () => {
    assert.deepEqual(fallbackChain('zh-Hans'), []);
    assert.deepEqual(fallbackChain('zh-Hant'), ['zh-Hans']);
    assert.deepEqual(fallbackChain('en'), ['zh-Hans']);
    assert.deepEqual(fallbackChain('ja'), ['en', 'zh-Hans']);
    // 只有简体中文有的键：日语先找英文（也没有）再用简体（单测里临时加的键，只在这个进程里）
    i18n.addResource('zh-Hans', 'translation', 'common.testOnlyInSource', '只有简体');
    i18n.addResource('en', 'translation', 'common.testOnlyInEnglish', 'Only English');
    assert.equal(fixedT('ja')('common.testOnlyInSource' as never), '只有简体');
    assert.equal(fixedT('ja')('common.testOnlyInEnglish' as never), 'Only English');
    assert.equal(fixedT('zh-Hant')('common.testOnlyInEnglish' as never), 'common.testOnlyInEnglish');
  });
});

describe('币种', () => {
  it('本机存的读成币种：没存过、存坏了按人民币', () => {
    assert.equal(parseCurrencyChoice(null), 'CNY');
    assert.equal(parseCurrencyChoice('XYZ'), 'CNY');
    assert.equal(parseCurrencyChoice('none'), 'none');
    assert.equal(parseCurrencyChoice('JPY'), 'JPY');
  });

  it('公司的币种：没有字段按人民币，null 是不显示，认得的代码用它', () => {
    assert.equal(parseCompanyCurrency(undefined), 'CNY');
    assert.equal(parseCompanyCurrency(null), 'none');
    assert.equal(parseCompanyCurrency('usd'), 'USD');
    assert.equal(parseCompanyCurrency('GBP'), 'CNY');
  });
});

describe('服务端的错误', () => {
  it('认得的编号按语言翻、拼进插值；没有编号、不认得的显示中文原文；原文也没有写通用的', () => {
    const detail = { code: 'company.bad_currency', params: { currency: 'GBP' } };
    assert.equal(serverErrorText(detail, '不支持的币种：GBP', 'en'), 'Unsupported currency: GBP');
    assert.equal(serverErrorText(detail, '原文', 'ja'), '対応していない通貨です：GBP');
    assert.equal(serverErrorText(detail, '原文', 'zh-Hans'), '不支持的币种：GBP');
    assert.equal(serverErrorText({ code: 'something.new_code' }, '服务端原文', 'en'), '服务端原文');
    // BAD_REQUEST 这种是给程序判断的，不当编号
    assert.equal(serverErrorText({ code: 'BAD_REQUEST' }, '服务端原文', 'en'), '服务端原文');
    assert.equal(serverErrorText(null, '服务端原文', 'en'), '服务端原文');
    assert.equal(serverErrorText(null, null, 'en'), 'Something went wrong. Please try again later.');
  });

  it('「第 N 行：原因」先翻里面一层再填进外层，可以套几层；任何一层不认得整句用原文', () => {
    const rejected = {
      reason: '第 3 行（牛奶）：这一批已经用掉 2，不能整条冲正，请用调整这一批',
      code: 'common.line_rejected_named',
      params: { line: 3, name: '牛奶' },
      inner: { code: 'reversal.batch_used', params: { used: '2' } },
    };
    assert.equal(rejectionText(rejected, 'en'), "Line 3 (牛奶): 2 of this batch has already been used, so it can't be fully reversed. Adjust the batch instead.");
    assert.equal(rejectionText(rejected, 'zh-Hans'), rejected.reason);
    const nested = { reason: '原文', code: 'common.line_rejected', params: { line: 1 }, inner: { ...rejected, reason: undefined } };
    assert.equal(rejectionText(nested, 'es'), 'Línea 1: Línea 3 (牛奶): Ya se usaron 2 de este lote, así que no se puede revertir entero. Ajusta el lote.');
    const unknownInner = { ...rejected, inner: { code: 'reversal.not_translated_yet' } };
    assert.equal(rejectionText(unknownInner, 'en'), rejected.reason);
    // v19 之前存下的结果没有编号
    assert.equal(rejectionText({ reason: '老的中文原因' }, 'en'), '老的中文原因');
  });

  it('插值里有 field、文案里有这个字段的译名时，换掉服务端给的中文 label', () => {
    i18n.addResource('en', 'translation', 'errors.fields.testQuantity', 'quantity');
    const detail = { code: 'field.required', params: { field: 'testQuantity', label: '数量' } };
    assert.equal(serverErrorText(detail, '请填写数量', 'en'), 'Please fill in quantity');
    assert.equal(serverErrorText({ code: 'field.required', params: { field: 'other', label: '备注' } }, '请填写备注', 'en'), 'Please fill in 备注');
  });

  it('简体中文照用服务端的 label（比通用的译名具体），繁体和其他语言换成译名', () => {
    i18n.addResource('zh-Hans', 'translation', 'errors.fields.testDepartmentId', '编号');
    i18n.addResource('zh-Hant', 'translation', 'errors.fields.testDepartmentId', '編號');
    i18n.addResource('en', 'translation', 'errors.fields.testDepartmentId', 'ID');
    const detail = { code: 'field.required', params: { field: 'testDepartmentId', label: '部门编号' } };
    assert.equal(serverErrorText(detail, '请填写部门编号', 'zh-Hans'), '请填写部门编号');
    assert.equal(serverErrorText(detail, '请填写部门编号', 'zh-Hant'), '請填寫編號');
    assert.equal(serverErrorText(detail, '请填写部门编号', 'en'), 'Please fill in ID');
    // 推送被拒的「第 N 行：原因」里面一层也一样
    const rejected = { reason: '原文', code: 'common.line_rejected', params: { line: 2 }, inner: detail };
    assert.equal(rejectionText(rejected, 'zh-Hans'), '第 2 行：请填写部门编号');
    assert.equal(rejectionText(rejected, 'en'), 'Line 2: Please fill in ID');
  });

  it('导入预览一行的提醒：messageCodes 和 messages 一一对应，老服务端没有 messageCodes', () => {
    const row = { messages: ['服务器出错了，请稍后再试', '新的提醒'], messageCodes: [{ code: 'common.internal_error' }, { code: 'import.new_thing' }] };
    assert.deepEqual(previewMessageTexts(row, 'ko'), ['서버에 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.', '新的提醒']);
    assert.deepEqual(previewMessageTexts({ messages: ['老的提醒'] }, 'ko'), ['老的提醒']);
  });

  it('抛出来的错误：带 detail 的按编号翻，普通 Error 用 message', () => {
    const error = Object.assign(new Error('只有管理员能改公司的币种'), { detail: { code: 'company.currency_admin_only' } });
    assert.equal(errorText(error, 'en'), 'Only admins can change the company currency.');
    assert.equal(errorText(new Error('普通错误'), 'en'), '普通错误');
    assert.equal(errorText(undefined, 'th'), 'เกิดข้อผิดพลาด โปรดลองอีกครั้งภายหลัง');
  });

  it('服务端回的东西读成编号、插值、里面一层：字段不对的扔掉', () => {
    assert.deepEqual(readErrorDetail({ code: 'a.b', params: { x: 1 }, inner: { code: 'c.d' } }), {
      code: 'a.b',
      params: { x: 1 },
      inner: { code: 'c.d', params: null, inner: null },
    });
    assert.equal(readErrorDetail({ reason: '只有原文' }), null);
    assert.equal(readErrorDetail('not an object'), null);
  });
});

describe('存库的内置选项', () => {
  it('库里存原值，显示时按语言翻；用户自己填的原样显示', () => {
    const scenes = defineBuiltins({ 家庭: 'common.scene.home', 办公: 'common.scene.office' });
    assert.equal(builtinLabel(scenes, '家庭', 'en'), 'Home');
    assert.equal(builtinLabel(scenes, '办公', 'ja'), '仕事');
    assert.equal(builtinLabel(scenes, '家庭', 'zh-Hans'), '家庭');
    assert.equal(builtinLabel(scenes, '父母家', 'en'), '父母家');
    assert.equal(builtinLabel(scenes, 'toString', 'en'), 'toString');
  });
});
