import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';

import { Footnote, ListCard, ListRow } from '../components/ListRows';
import { Screen } from '../components/ui';
import { useColors } from '../hooks/useTheme';
import { CURRENCY_CHOICES, type CurrencyChoice } from '../i18n/currencies';
import { useCurrencyControl } from '../i18n/currencyControl';
import { currencyName, formatMoney } from '../i18n/format';
import { useFormat } from '../i18n/locale';
import { errorText } from '../i18n/serverErrors';
import { currentLanguage } from '../i18n/current';

/** 每一项下面写的例子 */
const SAMPLE_AMOUNT = 1234.5;

/**
 * 「币种」页（设置 → 通用 → 币种）：11 种币种和「不显示币种」，每项下面是这种币种按当前语言写出来的样子。
 * 只改金额旁边写的币种，不换算金额。谁能改见 i18n/currencyControl.ts：
 * 单机（以及联网版没开同步）存在本机；联网版开了同步是公司的设置，只有管理员能改，别人看得到、点不了。
 */
export default function CurrencyScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const fmt = useFormat();
  const control = useCurrencyControl();
  const [saving, setSaving] = useState<CurrencyChoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  const choose = (choice: CurrencyChoice) => {
    if (choice === control.value || saving) return;
    setSaving(choice);
    setError(null);
    control
      .save(choice)
      .catch((reason: unknown) => setError(reason instanceof Error ? errorText(reason, currentLanguage()) : String(reason)))
      .finally(() => setSaving(null));
  };

  const hint =
    control.source === 'local'
      ? t('settings.currency.hintLocal')
      : control.canEdit
        ? t('settings.currency.hintAdmin')
        : t('settings.currency.hintCompany');

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.general.currency') }} />
      <ListCard>
        {CURRENCY_CHOICES.map((choice) => {
          const sample = t('settings.currency.sample', { sample: formatMoney(SAMPLE_AMOUNT, { lang: fmt.lang, currency: choice }) });
          return (
            <ListRow
              key={choice}
              title={currencyName(choice, fmt.lang)}
              subtitle={choice === 'none' ? sample : `${choice} · ${sample}`}
              right={
                saving === choice ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : choice === control.value ? (
                  <Ionicons name="checkmark" size={20} color={colors.accent} />
                ) : null
              }
              disabled={!control.canEdit || saving !== null}
              onPress={control.canEdit ? () => choose(choice) : undefined}
            />
          );
        })}
      </ListCard>
      {error ? <Footnote tone="danger">{control.source === 'local' ? error : t('settings.currency.saveFailed', { reason: error })}</Footnote> : null}
      <Footnote>{hint}</Footnote>
    </Screen>
  );
}
