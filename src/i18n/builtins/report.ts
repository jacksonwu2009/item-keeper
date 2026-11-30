import { defineBuiltins } from '../builtins';
import { OUT_REASONS_TABLE } from './stock';

/**
 * 报表里出库原因的显示（docs/i18n.md「存库的内置选项」）：出库面板的固定选项存的是中文原值（和出库面板共用 OUT_REASONS_TABLE），
 * 报表按原值汇总、排序、认损耗，显示时按当前语言翻；用户自己填的原因原样显示。
 * 「没写原因」不是存库的值，是报表把空备注归到一组时用的值，一起放在这里翻。
 */
export const OUT_REASON_LABELS = defineBuiltins({
  ...OUT_REASONS_TABLE,
  没写原因: 'report.reason.none', // i18n-allow: 报表里的分组值
});
