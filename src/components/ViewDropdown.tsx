import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable } from 'react-native';

import { makeStyles, useColors } from '../hooks/useTheme';
import { font, radius } from '../theme';
import { Text } from './Text';

/**
 * 「分类：零食等 2 类 ▼」：点开按分类、按位置看的面板；选了的浅主色底（盘点页、提醒明细页用）。
 * 放在一行里两个各占一半（外面的行用 flexDirection: 'row'、gap: 8）。
 * disabled：先不能点（提醒明细页整组还没读全时），变淡
 */
export function ViewDropdown({
  label,
  active,
  onPress,
  disabled = false,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  const styles = useDropdownStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.dropdown, active && styles.active, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Text style={[styles.text, active && styles.textActive]} numberOfLines={1}>
        {label}
      </Text>
      <Ionicons name="caret-down" size={12} color={active ? colors.accent : colors.muted} />
    </Pressable>
  );
}

const useDropdownStyles = makeStyles((colors) => ({
  dropdown: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.surfaceSunken,
    backgroundColor: colors.surfaceSunken,
  },
  active: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
  text: { flex: 1, minWidth: 0, fontSize: font.small, color: colors.ink },
  textActive: { color: colors.accent, fontWeight: '600' },
}));
