import { Platform } from 'react-native';

import type { CurrencyChoice } from './currencies';
import { currentLanguage } from './current';
import { fixedT } from './i18n';
import { setLocalCurrency, useLocale } from './locale';

/**
 * 币种由谁定（单机版这个文件和联网版不一样，设置页、币种页两个仓一样）：单机版只存在本机，默认人民币。
 * 联网版开了同步时币种是公司的设置，见联网版的这个文件。
 */

export type CurrencyControl = {
  source: 'local' | 'company';
  /** 能不能改：本机的都能改 */
  canEdit: boolean;
  value: CurrencyChoice;
  /** 改：马上生效；没存上抛出一句给用户看的话（这次照样生效，下次打开要再选） */
  save: (choice: CurrencyChoice) => Promise<void>;
};

export function useCurrencyControl(): CurrencyControl {
  const locale = useLocale();
  return {
    source: 'local',
    canEdit: true,
    value: locale.localCurrency,
    save: async (choice) => {
      if (!setLocalCurrency(choice)) {
        throw new Error(fixedT(currentLanguage())(Platform.OS === 'web' ? 'settings.saveFailedWeb' : 'settings.saveFailedApp'));
      }
    },
  };
}
