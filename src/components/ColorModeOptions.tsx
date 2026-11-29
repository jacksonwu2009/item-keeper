import { useTranslation } from 'react-i18next';

import { setColorMode, useColorMode } from '../hooks/useTheme';
import type { ColorMode } from '../lib/colorMode';
import { OptionCards, type OptionCard } from './OptionCards';

/** 设置里「颜色模式」面板的三个选项：点了马上生效并存到本机。没存上时告诉外面（这次照样生效） */
export function ColorModeOptions({ onSaveFailed }: { onSaveFailed?: () => void }) {
  const { t } = useTranslation();
  const mode = useColorMode();
  const options: OptionCard<ColorMode>[] = [
    { value: 'system', title: t('settings.colorMode.system'), description: t('settings.colorMode.systemHint'), icon: 'phone-portrait-outline' },
    { value: 'light', title: t('settings.colorMode.light'), description: t('settings.colorMode.lightHint'), icon: 'sunny-outline' },
    { value: 'dark', title: t('settings.colorMode.dark'), description: t('settings.colorMode.darkHint'), icon: 'moon-outline' },
  ];
  return (
    <OptionCards
      options={options}
      value={mode}
      onChoose={(next) => {
        if (!setColorMode(next)) onSaveFailed?.();
      }}
    />
  );
}
