import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Text } from './Text';

import { locatePlace, LocateError } from '../lib/locate';
import { suggestOfficeNames } from '../lib/placeName';
import { makeStyles } from '../hooks/useTheme';
import { font } from '../theme';
import { Button, ChoiceChips } from './ui';

type State = { status: 'idle' } | { status: 'locating' } | { status: 'done'; names: string[] } | { status: 'error'; message: string };

/** 「用当前位置起名」：定位后给几个候选名字，点一下填进输入框。 */
export function PlaceNameSuggest({
  existingNames,
  onPick,
}: {
  existingNames: readonly string[];
  onPick: (name: string) => void;
}) {
  const { t } = useTranslation();
  const suggestStyles = useSuggestStyles();
  const [state, setState] = useState<State>({ status: 'idle' });

  async function locate() {
    setState({ status: 'locating' });
    try {
      const names = suggestOfficeNames(await locatePlace(), existingNames);
      setState(names.length ? { status: 'done', names } : { status: 'error', message: t('stock.placeName.noSuggestion') });
    } catch (error) {
      setState({
        status: 'error',
        message: error instanceof LocateError ? error.message : t('stock.placeName.failed'),
      });
    }
  }

  return (
    <View style={suggestStyles.wrap}>
      <View style={suggestStyles.row}>
        <Button
          title={state.status === 'done' ? t('stock.placeName.relocate') : t('stock.placeName.useLocation')}
          icon="locate-outline"
          compact
          variant="secondary"
          loading={state.status === 'locating'}
          onPress={() => locate()}
        />
      </View>
      {state.status === 'locating' ? <Text style={suggestStyles.hint}>{t('stock.placeName.locating')}</Text> : null}
      {state.status === 'done' ? (
        <>
          <Text style={suggestStyles.hint}>{t('stock.placeName.pickOne')}</Text>
          <ChoiceChips options={state.names.map((name) => ({ value: name, label: name }))} value={null} onChange={onPick} />
        </>
      ) : null}
      {state.status === 'error' ? <Text style={suggestStyles.error}>{state.message}</Text> : null}
      {state.status === 'idle' ? (
        <Text style={suggestStyles.hint}>{t('stock.placeName.privacy')}</Text>
      ) : null}
    </View>
  );
}

const useSuggestStyles = makeStyles((colors) => ({
  wrap: { gap: 8 },
  row: { flexDirection: 'row' },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  error: { fontSize: font.small, color: colors.warn, lineHeight: 18 },
}));
