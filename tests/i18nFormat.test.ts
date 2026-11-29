import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { builtinLabel, defineBuiltins } from '../src/i18n/builtins';
import { CURRENCIES, parseCompanyCurrency, parseCurrencyChoice, type CurrencyChoice } from '../src/i18n/currencies';
import { formatDate, formatDateTime, formatDayRange, formatMoney, formatNumber, type FormatLocale } from '../src/i18n/format';
import { fixedT, i18n } from '../src/i18n/i18n';
import { fallbackChain, LANGUAGES, matchLanguageTag, resolveLanguage, resolveSystemLanguage, type Language } from '../src/i18n/languages';
import { selectPlural } from '../src/i18n/pluralRules';
import { errorText, serverErrorText } from '../src/i18n/serverErrors';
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
});

describe('数字按语言写', () => {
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
    const t = (language: Language, count: number) => fixedT(language)('settings.general.peopleCount', { count });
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
  it('认得的错误码按语言翻、拼进 params；不认得或没有码显示原文；原文也没有写通用的', () => {
    // 单测里临时加的错误码，只在这个进程里
    i18n.addResource('zh-Hans', 'translation', 'errors.codes.TEST_OFFICE_GONE', '办公点「{{name}}」已经删了');
    i18n.addResource('en', 'translation', 'errors.codes.TEST_OFFICE_GONE', 'The office "{{name}}" has been deleted');
    {
      const error = { code: 'TEST_OFFICE_GONE', params: { name: 'HQ' }, message: '原文' };
      assert.equal(serverErrorText(error, 'en'), 'The office "HQ" has been deleted');
      assert.equal(serverErrorText(error, 'zh-Hans'), '办公点「HQ」已经删了');
      // 日语没翻：先找英文
      assert.equal(serverErrorText(error, 'ja'), 'The office "HQ" has been deleted');
      assert.equal(serverErrorText({ code: 'SOMETHING_NEW', message: '服务端原文' }, 'en'), '服务端原文');
      assert.equal(serverErrorText({ code: 'not a code', message: '原文' }, 'en'), '原文');
      assert.equal(serverErrorText({}, 'en'), 'Something went wrong. Please try again later.');
      assert.equal(errorText(Object.assign(new Error('原文'), { code: 'TEST_OFFICE_GONE', params: { name: 'A' } }), 'en'), 'The office "A" has been deleted');
      assert.equal(errorText(new Error('普通错误'), 'en'), '普通错误');
    }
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
