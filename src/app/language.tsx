import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { Footnote, ListCard, ListRow } from '../components/ListRows';
import { Screen } from '../components/ui';
import { useColors } from '../hooks/useTheme';
import { LANGUAGE_NATIVE_NAMES, LANGUAGES, type Language, type LanguageSetting } from '../i18n/languages';
import { setLanguageSetting, useLocale } from '../i18n/locale';

/**
 * 「语言」页（设置 → 通用 → 语言）：跟随系统，或者 10 种语言之一。点了马上整个 App 换语言，只存在本机（i18n/locale.ts）。
 * 每种语言的标题用它自己的文字写（看不懂当前界面的人也认得出），下面一行小字用当前界面的语言写它叫什么。
 */
export default function LanguageScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const locale = useLocale();
  const [saveFailed, setSaveFailed] = useState(false);
  const isWeb = Platform.OS === 'web';

  const choose = (setting: LanguageSetting) => setSaveFailed(!setLanguageSetting(setting));
  const check = (selected: boolean) => (selected ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null);
  const localName = (code: Language) => t(`settings.language.names.${code}`);

  return (
    <Screen>
      {/* 页面里再设一次标题：换了语言标题跟着换 */}
      <Stack.Screen options={{ title: t('settings.general.language') }} />
      <ListCard>
        <ListRow
          title={t(isWeb ? 'settings.language.systemWeb' : 'settings.language.system')}
          subtitle={t('settings.language.current', { language: LANGUAGE_NATIVE_NAMES[locale.systemLanguage] })}
          right={check(locale.languageSetting === 'system')}
          onPress={() => choose('system')}
        />
        {LANGUAGES.map((code) => (
          <ListRow
            key={code}
            title={LANGUAGE_NATIVE_NAMES[code]}
            subtitle={localName(code) === LANGUAGE_NATIVE_NAMES[code] ? null : localName(code)}
            right={check(locale.languageSetting === code)}
            onPress={() => choose(code)}
          />
        ))}
      </ListCard>
      {saveFailed ? <Footnote tone="danger">{t(isWeb ? 'settings.saveFailedWeb' : 'settings.saveFailedApp')}</Footnote> : null}
      <Footnote>{t(isWeb ? 'settings.language.hintWeb' : 'settings.language.hintApp')}</Footnote>
    </Screen>
  );
}
