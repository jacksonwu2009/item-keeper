import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, View } from 'react-native';
import { Text } from './Text';

import { createOffice, deleteOffice, OFFICE_NAME_MAX, renameOffice, type Office } from '../db/offices';
import { useOffice } from '../hooks/useOffice';
import { useScene } from '../hooks/useScene';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font } from '../theme';
import { PlaceNameSuggest } from './PlaceNameSuggest';
import { Footnote } from './ListRows';
import { Button, Field, GroupCard, IconButton, Sheet } from './ui';
import { errorText } from '../i18n/serverErrors';
import { currentLanguage } from '../i18n/current';

/** 办公点管理（设置页「管理办公点」点进去的那一页）：添加、改名、删除（只能删空的）。 */
export function OfficeManager() {
  const colors = useColors();
  const managerStyles = useManagerStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const { scene } = useScene();
  const { t } = useTranslation();
  const place = t(`common.terms.${scene}.placeInline`);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Office | null>(null);
  const { reload } = office;

  // 回到这一页时刷新各办公点的数量
  useFocusEffect(
    useCallback(() => {
      reload().catch(() => undefined);
    }, [reload]),
  );

  async function add() {
    setError(null);
    try {
      const id = await createOffice(db, newName);
      setNewName('');
      await office.reload();
      // 从一个办公点变成多个时，原来那个自动成了当前办公点，新加的不用切过去
      if (!office.multiple) await office.select(office.offices[0]?.id ?? id);
    } catch (addError) {
      setError(addError instanceof Error ? errorText(addError, currentLanguage()) : t('common.addFailed'));
    }
  }

  function confirmDelete(item: Office) {
    Alert.alert(t('offices.manager.deleteTitle', { name: office.officeName(item.id) }), t('offices.manager.deleteMessage', { place }), [
      { text: t('common.actions.cancel'), style: 'cancel' },
      {
        text: t('common.actions.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteOffice(db, item.id);
            await office.reload();
          } catch (deleteError) {
            setError(deleteError instanceof Error ? errorText(deleteError, currentLanguage()) : t('common.deleteFailed'));
          }
        },
      },
    ]);
  }

  // 说明在卡片上面（和鸿蒙版办公点页一样）；分组卡片里每个办公点、添加各占一行，行间画分隔线
  return (
    <>
      <Footnote>{t('offices.manager.intro', { place })}</Footnote>
      <GroupCard>
        {office.offices.map((item) => (
          <View key={item.id} style={managerStyles.row}>
            <View style={managerStyles.rowText}>
              <Text style={managerStyles.name}>{office.officeName(item.id)}</Text>
              <Text style={managerStyles.meta}>
                {t('offices.counts', { products: item.productCount, devices: item.deviceCount })}
              </Text>
            </View>
            <IconButton
              icon="create-outline"
              label={t('offices.manager.renameLabel', { name: office.officeName(item.id) })}
              onPress={() => setRenaming(item)}
            />
            {office.offices.length > 1 ? (
              <IconButton
                icon="trash-outline"
                label={t('offices.manager.deleteLabel', { name: office.officeName(item.id) })}
                color={colors.danger}
                onPress={() => confirmDelete(item)}
              />
            ) : null}
          </View>
        ))}
        <View style={managerStyles.addGroup}>
          <Field
            value={newName}
            onChangeText={setNewName}
            placeholder={t(`common.terms.${scene}.newPlacePlaceholder`)}
            maxLength={OFFICE_NAME_MAX}
            right={<Button title={t('common.actions.add')} compact disabled={!newName.trim()} onPress={() => add()} />}
          />
          <PlaceNameSuggest existingNames={office.offices.map((item) => item.name)} onPick={setNewName} />
        </View>
        {error ? <Text style={managerStyles.error}>{error}</Text> : null}
      </GroupCard>
      {renaming ? (
        <RenameSheet
          office={renaming}
          otherNames={office.offices.filter((item) => item.id !== renaming.id).map((item) => item.name)}
          onClose={() => setRenaming(null)}
          onSave={async (name) => {
            await renameOffice(db, renaming.id, name);
            setRenaming(null);
            await office.reload();
          }}
        />
      ) : null}
    </>
  );
}

function RenameSheet({
  office,
  otherNames,
  onClose,
  onSave,
}: {
  office: Office;
  otherNames: string[];
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const managerStyles = useManagerStyles();
  const { scene } = useScene();
  const { t } = useTranslation();
  const place = t(`common.terms.${scene}.placeInline`);
  const [name, setName] = useState(office.name);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet visible title={t('offices.manager.renameTitle', { place })} onClose={onClose}>
      <Field
        label={t('common.fields.name')}
        value={name}
        onChangeText={setName}
        maxLength={OFFICE_NAME_MAX}
        autoFocus
        error={error}
      />
      <PlaceNameSuggest existingNames={otherNames} onPick={setName} />
      <Text style={managerStyles.hint}>{t('offices.manager.renameImportHint', { place })}</Text>
      <Button
        title={t('common.actions.save')}
        disabled={!name.trim()}
        onPress={async () => {
          setError(null);
          try {
            await onSave(name);
          } catch (saveError) {
            setError(saveError instanceof Error ? errorText(saveError, currentLanguage()) : t('common.saveFailed'));
          }
        }}
      />
    </Sheet>
  );
}

const useManagerStyles = makeStyles((colors) => ({
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  addGroup: { gap: 8 },
  name: { fontSize: font.body, fontWeight: '500', color: colors.ink },
  meta: { fontSize: font.small, color: colors.muted },
  error: { fontSize: font.small, color: colors.danger },
}));
