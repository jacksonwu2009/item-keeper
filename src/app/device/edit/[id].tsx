import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DeviceForm } from '../../../components/DeviceForm';
import { Empty, Screen } from '../../../components/ui';
import {
  findDeviceBySerial,
  getDevice,
  listAccessories,
  outQuantity,
  updateDevice,
  type Device,
} from '../../../db/devices';
import { useScene } from '../../../hooks/useScene';
import { rescheduleReminders } from '../../../lib/notifications';
import type { Accessory } from '../../../lib/warranty';

export default function EditDeviceScreen() {
  const db = useSQLiteContext();
  const home = useScene().scene === 'home';
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const deviceId = Number(id);
  const [state, setState] = useState<{ device: Device | null; out: number; accessories: Accessory[] } | null>(null);

  useEffect(() => {
    Promise.all([getDevice(db, deviceId), outQuantity(db, deviceId), listAccessories(db, deviceId)])
      .then(([device, out, accessories]) => setState({ device, out, accessories }))
      .catch(() => undefined);
  }, [db, deviceId]);

  if (!state) return null;
  if (!state.device) {
    return (
      <Screen>
        <Empty icon="help-circle-outline" title={t('devices.detail.notFoundTitle')} text={t('common.missing.maybeDeleted')} />
      </Screen>
    );
  }

  return (
    <DeviceForm
      initial={{ ...state.device, accessories: state.accessories }}
      minQuantity={state.out}
      submitLabel={t('common.actions.saveChanges')}
      onSubmit={async (input) => {
        if (input.quantity < state.out) {
          throw new Error(
            home
              ? t('devices.form.quantityBelowInUse', { count: state.out })
              : t('devices.edit.quantityBelowOut', { count: state.out }),
          );
        }
        const sameSerial = input.serialNo ? await findDeviceBySerial(db, input.serialNo) : null;
        if (sameSerial && sameSerial.id !== deviceId) {
          throw new Error(t('devices.new.serialTaken', { serial: input.serialNo, name: sameSerial.name }));
        }
        await updateDevice(db, deviceId, input);
        // 保修日期可能改了（家庭场景有保修提醒）
        rescheduleReminders(db).catch(() => undefined);
        router.back();
      }}
    />
  );
}
