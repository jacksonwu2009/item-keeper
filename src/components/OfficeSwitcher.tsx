import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, View } from 'react-native';
import { Text } from './Text';

import { ALL_OFFICES } from '../db/offices';
import { useOffice } from '../hooks/useOffice';
import { useScene } from '../hooks/useScene';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font, radius } from '../theme';
import { Button, ChoiceChips, Label, Sheet } from './ui';

/** 标签页右上角的办公点切换。只有一个办公点时不显示。 */
export function OfficeSwitcher() {
  const colors = useColors();
  const switcherStyles = useSwitcherStyles();
  const office = useOffice();
  const { scene } = useScene();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!office.multiple) return null;
  const home = scene === 'home';
  const place = t(`common.terms.${scene}.placeInline`);
  const allName = t(`common.terms.${scene}.allPlaces`);

  const options = [
    {
      id: ALL_OFFICES,
      name: allName,
      detail: home
        ? t('offices.switcher.placeCount', { count: office.offices.length })
        : t('offices.switcher.officeCount', { count: office.offices.length }),
    },
    ...office.offices.map((item) => ({
      id: item.id,
      name: office.officeName(item.id),
      detail: t('offices.counts', { products: item.productCount, devices: item.deviceCount }),
    })),
  ];

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('offices.switcher.current', { place, name: office.currentName ?? allName })}
        onPress={() => {
          office.reload().catch(() => undefined);
          setOpen(true);
        }}
        style={({ pressed }) => [switcherStyles.trigger, pressed && { opacity: 0.6 }]}
        hitSlop={8}
      >
        <Ionicons name="business-outline" size={16} color={colors.accent} />
        <Text style={switcherStyles.triggerText} numberOfLines={1}>
          {office.currentName ?? t('offices.switcher.all')}
        </Text>
        <Ionicons name="chevron-down" size={14} color={colors.accent} />
      </Pressable>
      <Sheet visible={open} title={t('offices.switcher.title', { place })} onClose={() => setOpen(false)}>
        <View style={switcherStyles.list}>
          {options.map((item) => {
            const selected = item.id === office.currentId;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => {
                  office.select(item.id).catch(() => undefined);
                  setOpen(false);
                }}
                style={({ pressed }) => [
                  switcherStyles.option,
                  selected && switcherStyles.optionSelected,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <View style={switcherStyles.optionText}>
                  <Text style={switcherStyles.optionName}>{item.name}</Text>
                  <Text style={switcherStyles.optionDetail}>{item.detail}</Text>
                </View>
                {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.accent} /> : null}
              </Pressable>
            );
          })}
        </View>
        <Button
          title={home ? t('offices.switcher.managePlaces') : t('offices.switcher.manageOffices')}
          variant="ghost"
          icon="settings-outline"
          onPress={() => {
            setOpen(false);
            // 办公点管理现在是设置里点进去的单独页面，直接打开它
            router.push('/offices');
          }}
        />
      </Sheet>
    </>
  );
}

/** 表单里选「放在哪个办公点」。只有一个办公点时不显示。 */
export function OfficeChooser({ value, onChange }: { value: number; onChange: (id: number) => void }) {
  const switcherStyles = useSwitcherStyles();
  const office = useOffice();
  const { scene } = useScene();
  const { t } = useTranslation();
  if (!office.multiple) return null;
  return (
    <View style={switcherStyles.chooser}>
      <Label>{t(`common.terms.${scene}.placeLabel`)}</Label>
      <ChoiceChips
        options={office.offices.map((item) => ({ value: item.id, label: office.officeName(item.id) }))}
        value={value}
        onChange={onChange}
      />
    </View>
  );
}

const useSwitcherStyles = makeStyles((colors) => ({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    // 安卓、网页是标签栏自带的标题栏，右边自己空出 16；iOS 上放在系统导航栏里，系统自己留了边距
    marginRight: Platform.OS === 'ios' ? 0 : 16,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    maxWidth: 160,
  },
  triggerText: { fontSize: font.small, fontWeight: '700', color: colors.accent, flexShrink: 1 },
  list: { gap: 8 },
  // 浅灰底圆角（面板是白底，白块会融进去），没选中的不描边，选中的描主色
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: radius.md,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.bg,
  },
  optionSelected: { borderColor: colors.accent },
  optionText: { flex: 1, minWidth: 0 },
  optionName: { fontSize: font.body, fontWeight: '600', color: colors.ink },
  optionDetail: { fontSize: font.small, color: colors.muted, marginTop: 2 },
  chooser: { gap: 8 },
}));
