import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { makeStyles, useColors } from '../hooks/useTheme';
import { font, radius } from '../theme';
import { useCardListStyles } from './CardList';
import { Text } from './Text';
import { Button, SearchField, Sheet } from './ui';

export type CheckOption = { key: string; label: string; /** 右边的灰字，比如「1503 样」「37 / 1503」 */ detail?: string };
export type CheckGroup = { key: string; title?: string; options: CheckOption[] };

/**
 * 多选的底部面板（开始盘点时选分类、存放位置，盘点页里按分类、按位置看）：
 * 一组一张浅灰卡片（面板是白底，白卡片会融进去），每行左边勾选框、右边灰字；可以带搜索框，最上面可以有一行「全部」（勾上就是一个都不选）。
 * 勾选只改面板里的，点底部「确定」才交出去；「清空」把面板里勾的都去掉。确定时按选项的顺序给出选了的键。
 */
export function CheckListSheet({
  title,
  groups,
  initial,
  searchPlaceholder,
  allRow,
  note,
  hint,
  confirmTitle,
  onConfirm,
  onClose,
}: {
  title: string;
  groups: CheckGroup[];
  initial: readonly string[];
  /** 给了就显示搜索框（按选项名找） */
  searchPlaceholder?: string;
  /** 最上面一行「全部分类」之类：一个都没勾时它是勾上的，点它清空 */
  allRow?: { label: string; detail?: string };
  /** 列表上面的一行说明 */
  note?: string | null;
  /** 列表下面的一行说明 */
  hint?: string | null;
  confirmTitle: (keys: string[]) => string;
  onConfirm: (keys: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const checkStyles = useCheckStyles();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(initial));
  const [keyword, setKeyword] = useState('');
  const ordered = useMemo(
    () => groups.flatMap((group) => group.options.map((option) => option.key)).filter((key) => selected.has(key)),
    [groups, selected],
  );
  const needle = keyword.trim().toLowerCase();
  const visible = needle
    ? groups
        .map((group) => ({ ...group, options: group.options.filter((option) => option.label.toLowerCase().includes(needle)) }))
        .filter((group) => group.options.length > 0)
    : groups;

  function toggle(key: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const footer = (
    <View style={checkStyles.actions}>
      <Button title={t('stocktake.checkList.clear')} variant="secondary" onPress={() => setSelected(new Set())} style={checkStyles.clear} />
      <Button title={confirmTitle(ordered)} onPress={() => onConfirm(ordered)} style={checkStyles.confirm} />
    </View>
  );

  return (
    <Sheet visible title={title} onClose={onClose} footer={footer}>
      {searchPlaceholder ? (
        <SearchField value={keyword} onChangeText={setKeyword} placeholder={searchPlaceholder} returnKeyType="search" />
      ) : null}
      {note ? <Text style={checkStyles.hint}>{note}</Text> : null}
      {allRow && !needle ? (
        <View style={checkStyles.card}>
          <CheckRow first checked={ordered.length === 0} label={allRow.label} detail={allRow.detail} onPress={() => setSelected(new Set())} />
        </View>
      ) : null}
      {visible.map((group) => (
        <View key={group.key} style={checkStyles.group}>
          {group.title ? <Text style={checkStyles.groupTitle}>{group.title}</Text> : null}
          <View style={checkStyles.card}>
            {group.options.map((option, index) => (
              <CheckRow
                key={option.key}
                first={index === 0}
                checked={selected.has(option.key)}
                label={option.label}
                detail={option.detail}
                onPress={() => toggle(option.key)}
              />
            ))}
          </View>
        </View>
      ))}
      {needle && visible.length === 0 ? <Text style={checkStyles.hint}>{t('common.noMatch', { keyword: keyword.trim() })}</Text> : null}
      {hint ? <Text style={checkStyles.hint}>{hint}</Text> : null}
    </Sheet>
  );
}

function CheckRow({
  first,
  checked,
  label,
  detail,
  onPress,
}: {
  first: boolean;
  checked: boolean;
  label: string;
  detail?: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const cardListStyles = useCardListStyles();
  const checkStyles = useCheckStyles();
  return (
    <>
      {first ? null : <View style={cardListStyles.divider} />}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={detail ? t('stocktake.checkList.rowA11y', { label, detail }) : label}
        onPress={onPress}
        style={({ pressed }) => [checkStyles.row, pressed && checkStyles.rowPressed]}
      >
        <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={24} color={checked ? colors.accent : colors.faint} />
        <Text style={checkStyles.label} numberOfLines={2}>
          {label}
        </Text>
        {detail ? <Text style={checkStyles.detail}>{detail}</Text> : null}
      </Pressable>
    </>
  );
}

const useCheckStyles = makeStyles((colors) => ({
  group: { gap: 8 },
  groupTitle: { fontSize: font.small, color: colors.muted, paddingHorizontal: 4 },
  card: { backgroundColor: colors.bg, borderRadius: radius.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 8, paddingHorizontal: 16 },
  rowPressed: { backgroundColor: colors.surfaceSunken },
  label: { flex: 1, minWidth: 0, fontSize: font.body, color: colors.ink },
  detail: { fontSize: font.small, color: colors.muted, fontVariant: ['tabular-nums'] },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  actions: { flexDirection: 'row', gap: 12 },
  clear: { paddingHorizontal: 24 },
  confirm: { flex: 1, minWidth: 0 },
}));
