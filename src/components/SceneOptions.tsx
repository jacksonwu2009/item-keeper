import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, View } from 'react-native';
import { Text } from './Text';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SCENE_DESCRIPTIONS, type Scene } from '../lib/terms';
import { makeStyles } from '../hooks/useTheme';
import { CONTENT_MAX_WIDTH, font } from '../theme';
import { OptionCards, type OptionCard } from './OptionCards';

/** 两个大选项：首次打开时的选择和设置里的「使用场景」面板共用 */
export function SceneOptions({
  value,
  disabled,
  onChoose,
}: {
  value: Scene | null;
  disabled?: boolean;
  onChoose: (scene: Scene) => void;
}) {
  const { t } = useTranslation();
  const options: OptionCard<Scene>[] = [
    { value: 'home', title: t('settings.scene.homeTitle'), description: SCENE_DESCRIPTIONS.home, icon: 'home-outline' },
    { value: 'office', title: t('settings.scene.officeTitle'), description: SCENE_DESCRIPTIONS.office, icon: 'business-outline' },
  ];
  return <OptionCards options={options} value={value} disabled={disabled} onChoose={onChoose} />;
}

/** 新装的手机第一次打开：盖在最上面，选了才打开那个场景的库（选错了可以在设置里切换，两个场景的数据分开记） */
export function SceneChooser({ visible, onChoose }: { visible: boolean; onChoose: (scene: Scene) => Promise<void> }) {
  const { t } = useTranslation();
  const chooserStyles = useChooserStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={() => undefined}>
      <SafeAreaView style={chooserStyles.screen}>
        <View style={chooserStyles.body}>
          <Text style={chooserStyles.title}>{t('settings.scene.chooserTitle')}</Text>
          <Text style={chooserStyles.subtitle}>{t('settings.scene.chooserSubtitle')}</Text>
          <SceneOptions
            value={null}
            disabled={busy}
            onChoose={(scene) => {
              setBusy(true);
              setError(null);
              onChoose(scene).catch(() => {
                setError(t('settings.scene.saveFailed'));
                setBusy(false);
              });
            }}
          />
          {error ? <Text style={chooserStyles.error}>{error}</Text> : null}
          <Text style={chooserStyles.footnote}>{t('settings.scene.chooserFootnote')}</Text>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const useChooserStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { flex: 1, justifyContent: 'center', padding: 20, gap: 16, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.ink },
  subtitle: { fontSize: font.body, color: colors.muted, marginTop: -8 },
  error: { fontSize: font.small, color: colors.danger },
  footnote: { fontSize: font.small, color: colors.faint, textAlign: 'center' },
}));
