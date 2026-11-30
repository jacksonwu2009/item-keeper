import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from 'react-native';

import { StockProductForm } from '../../components/StockProductForm';
import { getSettings, type AppSettings } from '../../db/settings';
import { createProduct, findByBarcode } from '../../db/stock';
import { unitLabel } from '../../i18n/builtins/stock';
import { rescheduleReminders } from '../../lib/notifications';
import { isStockKind } from '../../lib/stock';

export default function NewStockScreen() {
  const { t } = useTranslation();
  const db = useSQLiteContext();
  const params = useLocalSearchParams<{ kind?: string; barcode?: string; scanLabel?: string }>();
  const kind = isStockKind(params.kind) ? params.kind : 'food';
  const barcode = typeof params.barcode === 'string' ? params.barcode : undefined;
  const title = kind === 'food' ? t('stock.new.titleFood') : t('stock.new.titleDaily');
  // 扫码页点「没有条码？拍包装识别」进来：一打开就拍
  const scanLabelOnOpen = params.scanLabel === '1';
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    getSettings(db).then(setSettings).catch(() => undefined);
  }, [db]);

  if (!settings) return <Stack.Screen options={{ title }} />;

  return (
    <>
      <Stack.Screen options={{ title }} />
      <StockProductForm
        initial={{ kind, barcode }}
        settings={settings}
        withFirstBatch
        scanLabelOnOpen={scanLabelOnOpen}
        // 条码本机已经录过：直接打开它、弹出入库面板（扫的是包装条码时按那个包装入库），不建重复的物品；
        // 用 replace，返回时不回到空的新增页
        onUseExisting={(match) =>
          router.replace({
            pathname: '/stock/[id]',
            params: { id: String(match.product.id), in: '1', known: '1', ...(match.pack ? { unit: match.pack.unit } : {}) },
          })
        }
        submitLabel={t('common.actions.save')}
        onSubmit={async (input, firstBatch) => {
          if (input.barcode) {
            const match = await findByBarcode(db, input.barcode, input.officeId);
            if (match) {
              const existing = match.product;
              const message = match.pack
                ? t('stock.new.barcodeTakenPack', { name: existing.name, unit: unitLabel(match.pack.unit) })
                : t('stock.new.barcodeTaken', { name: existing.name });
              Alert.alert(t('stock.new.barcodeTakenTitle'), message, [
                { text: t('common.actions.cancel'), style: 'cancel' },
                {
                  text: t('common.actions.open'),
                  onPress: () =>
                    router.replace({
                      pathname: '/stock/[id]',
                      params: { id: String(existing.id), scanned: '1', ...(match.pack ? { unit: match.pack.unit } : {}) },
                    }),
                },
              ]);
              return;
            }
          }
          const id = await createProduct(db, input, firstBatch);
          rescheduleReminders(db).catch(() => undefined);
          router.replace({ pathname: '/stock/[id]', params: { id: String(id) } });
        }}
      />
    </>
  );
}
