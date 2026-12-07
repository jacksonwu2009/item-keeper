import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { makeStyles, useColors } from '../hooks/useTheme';
import { CONTENT_MAX_WIDTH, font, radius } from '../theme';
import { Text } from './Text';

/** 多选的圆圈占的宽度（圆圈 22 + 和后面文字的间隔 12）；网页版点在一行最左边这么宽（再加行的左边距）以内算点圆圈 */
export const SELECT_MARK_SIZE = 22;

/**
 * 列表多选时每行最左边的圆圈：选中是实心带勾；不能选的（比如领用中的设备）是灰的；
 * hidden：占着位置但看不见（网页版鼠标没移到这一行时），免得圆圈出现时文字左右跳。
 */
export function SelectMark({ checked, disabled, hidden }: { checked: boolean; disabled?: boolean; hidden?: boolean }) {
  const colors = useColors();
  const barStyles = useBarStyles();
  return (
    <View
      style={[barStyles.mark, checked && barStyles.markChecked, disabled && barStyles.markDisabled, hidden && barStyles.markHidden]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {checked ? <Ionicons name="checkmark" size={15} color={colors.accentInk} /> : null}
    </View>
  );
}

/**
 * 多选时页面底部的操作栏（在标签栏上方）：左边写已选几样，「全选」「取消」；右边是「编辑」（只选了一样时才有）和红色的「删除」。
 * 放在页面最外层 View 的最后（不是浮在列表上面），列表跟着变矮，最后一行不被挡住。
 */
export function SelectionBar({
  summary,
  selectAllTitle,
  onSelectAll,
  onCancel,
  onEdit,
  deleteTitle,
  onDelete,
}: {
  /** 「已选 3 样，其中 2 样还有库存」 */
  summary: string;
  selectAllTitle: string;
  onSelectAll: () => void;
  onCancel: () => void;
  /** 只选了一样时传：打开那一样的编辑页 */
  onEdit?: () => void;
  /** 「删除 3 样」 */
  deleteTitle: string;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const barStyles = useBarStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[barStyles.bar, { paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]} accessibilityLiveRegion="polite">
      <View style={barStyles.inner}>
        <View style={barStyles.info}>
          <Text style={barStyles.summary}>{summary}</Text>
          <View style={barStyles.links}>
            <Pressable accessibilityRole="button" onPress={onSelectAll} hitSlop={8}>
              <Text style={barStyles.link}>{selectAllTitle}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={8}>
              <Text style={barStyles.link}>{t('common.actions.cancel')}</Text>
            </Pressable>
          </View>
        </View>
        <View style={barStyles.actions}>
          {onEdit ? (
            <Pressable accessibilityRole="button" onPress={onEdit} style={({ pressed }) => [barStyles.edit, pressed && barStyles.pressed]}>
              <Text style={barStyles.editText}>{t('common.actions.edit')}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" onPress={onDelete} style={({ pressed }) => [barStyles.delete, pressed && barStyles.pressed]}>
            <Text style={barStyles.deleteText}>{deleteTitle}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useBarStyles = makeStyles((colors) => ({
  mark: {
    width: SELECT_MARK_SIZE,
    height: SELECT_MARK_SIZE,
    borderRadius: SELECT_MARK_SIZE / 2,
    borderWidth: 2,
    borderColor: colors.faint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markChecked: { backgroundColor: colors.accent, borderColor: colors.accent },
  markDisabled: { backgroundColor: colors.surfaceSunken, borderColor: colors.line },
  markHidden: { opacity: 0 },
  bar: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingVertical: 10,
  },
  inner: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
  },
  info: { flexGrow: 1, flexShrink: 1, flexBasis: 180, gap: 4 },
  summary: { fontSize: font.small, color: colors.muted },
  links: { flexDirection: 'row', gap: 20 },
  link: { fontSize: font.body, color: colors.accent, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 10 },
  edit: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editText: { fontSize: font.body, color: colors.accent, fontWeight: '600' },
  delete: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: radius.md,
    backgroundColor: colors.dangerFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteText: { fontSize: font.body, color: colors.dangerFillInk, fontWeight: '700' },
  pressed: { opacity: 0.8 },
}));
