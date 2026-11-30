import { defineBuiltins } from '../builtins';

/**
 * 报表里出库原因的显示（docs/i18n.md「存库的内置选项」）：出库面板的固定选项存的是中文原值，
 * 报表按原值汇总、排序、认损耗，显示时按当前语言翻；用户自己填的原因原样显示。
 * 「没写原因」不是存库的值，是报表把空备注归到一组时用的值，一起放在这里翻。
 */
export const OUT_REASON_LABELS = defineBuiltins({
  用掉: 'report.reason.used', // i18n-allow: 存库的值
  过期丢弃: 'report.reason.expired', // i18n-allow: 存库的值
  坏了: 'report.reason.broken', // i18n-allow: 存库的值
  送人: 'report.reason.gift', // i18n-allow: 存库的值
  其他: 'report.reason.other', // i18n-allow: 存库的值
  没写原因: 'report.reason.none', // i18n-allow: 报表里的分组值
});
