import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Text } from './Text';

import { DEVICE_CATEGORIES, type DeviceInput } from '../db/devices';
import { useOffice } from '../hooks/useOffice';
import { useScene } from '../hooks/useScene';
import { deviceCategoryLabel } from '../i18n/builtins/devices';
import { formatDate } from '../i18n/format';
import { useFormat } from '../i18n/locale';
import {
  composeChip,
  hasComputerConfig,
  HOME_ACCESSORY_SUGGESTIONS,
  HOME_DEVICE_CATEGORIES,
  isMacName,
  MAC_CHIP_GENERATIONS,
  MAC_CHIP_TIERS,
  MEMORY_OPTIONS,
  normalizeCapacity,
  parseChip,
  presetLabel,
  presetMatchesForm,
  STORAGE_OPTIONS,
  type DevicePreset,
} from '../lib/devicePresets';
import { takeScanResult } from '../lib/scanHandoff';
import { validateAccessories, warrantyEnd, type WarrantyUnit } from '../lib/warranty';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font, radius } from '../theme';
import { DateField } from './DateField';
import { IntegerField } from './NumberField';
import { OfficeChooser } from './OfficeSwitcher';
import { Button, Card, ChoiceChips, Field, IconButton, Label, Screen, SectionTitle, Segmented } from './ui';
import { errorText } from '../i18n/serverErrors';
import { currentLanguage } from '../i18n/current';

const SCAN_TARGET = 'device-form-serial';
/** 配件建议（文案键）：点了按当前语言填进配件名称框，之后就是用户填的内容 */
const ACCESSORY_SUGGESTIONS = [
  'devices.category.charger',
  'devices.accessory.powerCord',
  'devices.category.mouse',
  'devices.category.keyboard',
  'devices.category.dock',
  'devices.accessory.dataCable',
  'devices.accessory.laptopBag',
  'devices.category.headphones',
] as const;

type WarrantyMode = 'none' | 'period' | 'date';
type AccessoryRow = { key: number; name: string; quantity: number | null };

let accessoryKey = 0;

export function DeviceForm({
  initial,
  minQuantity = 1,
  submitLabel,
  onSubmit,
  presets,
  onSubmitAndNext,
}: {
  initial?: Partial<DeviceInput>;
  /** 编辑时数量不能少于正在借出的数量 */
  minQuantity?: number;
  submitLabel: string;
  onSubmit: (input: DeviceInput) => Promise<void>;
  /** 新增时的快速选择（登记过的组合 + 内置常用设备）；不传就不显示 */
  presets?: DevicePreset[];
  /** 传了就多一个「保存并扫下一台」按钮（同款批量登记） */
  onSubmitAndNext?: (input: DeviceInput) => Promise<void>;
}) {
  const colors = useColors();
  const formStyles = useFormStyles();
  const office = useOffice();
  const { t } = useTranslation();
  const { lang } = useFormat();
  // 家庭场景：类别、配件建议换成家里常见的
  const home = useScene().scene === 'home';
  const categoryList = home ? HOME_DEVICE_CATEGORIES : DEVICE_CATEGORIES;
  const [officeId, setOfficeId] = useState(initial?.officeId ?? office.defaultId);
  const [category, setCategory] = useState(initial?.category ?? categoryList[0]);
  const [name, setName] = useState(initial?.name ?? '');
  const [model, setModel] = useState(initial?.model ?? '');
  const [serialNo, setSerialNo] = useState(initial?.serialNo ?? '');
  const [chip, setChip] = useState(initial?.chip ?? '');
  const [memory, setMemory] = useState(initial?.memory ?? '');
  const [storage, setStorage] = useState(initial?.storage ?? '');
  const [quantity, setQuantity] = useState<number | null>(initial?.quantity ?? 1);
  const [note, setNote] = useState(initial?.note ?? '');
  const [purchaseDate, setPurchaseDate] = useState<string | null>(initial?.purchaseDate ?? null);
  const [invoiceNo, setInvoiceNo] = useState(initial?.invoiceNo ?? '');
  const [warrantyMode, setWarrantyMode] = useState<WarrantyMode>(initial?.warrantyUntil ? 'date' : 'none');
  const [warrantyAmount, setWarrantyAmount] = useState<number | null>(1);
  const [warrantyUnit, setWarrantyUnit] = useState<WarrantyUnit>('year');
  const [warrantyDate, setWarrantyDate] = useState<string | null>(initial?.warrantyUntil ?? null);
  const [accessories, setAccessories] = useState<AccessoryRow[]>(() =>
    (initial?.accessories ?? []).map((item) => ({ key: ++accessoryKey, name: item.name, quantity: item.quantity })),
  );
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      const code = takeScanResult(SCAN_TARGET);
      if (code) setSerialNo(code);
    }, []),
  );

  const warrantyUntil =
    warrantyMode === 'none'
      ? null
      : warrantyMode === 'date'
        ? warrantyDate
        : purchaseDate && warrantyAmount !== null
          ? warrantyEnd(purchaseDate, warrantyAmount, warrantyUnit)
          : null;
  // 数量框清空或超范围时是 null，按 0 交给校验，报「数量要是 1 到 9999」
  const accessoryList = accessories.map((row) => ({ name: row.name.trim(), quantity: row.quantity ?? 0 }));

  const errors = {
    name: name.trim() ? null : t('common.nameRequired'),
    quantity: quantity === null ? t('devices.form.quantityRequired', { min: Math.max(1, minQuantity) }) : null,
    warranty:
      warrantyMode === 'period' && warrantyAmount === null
        ? t('devices.form.warrantyPeriodRequired')
        : warrantyMode === 'period' && !purchaseDate
        ? t('devices.form.warrantyNeedsPurchaseDate')
        : warrantyMode === 'date' && !warrantyDate
          ? t('devices.form.warrantyDateRequired')
          : warrantyUntil && purchaseDate && warrantyUntil < purchaseDate
            ? t('devices.form.warrantyBeforePurchase')
            : null,
    accessories: validateAccessories(accessoryList),
  };
  const hasErrors = Object.values(errors).some(Boolean);
  const shown = (message: string | null) => (showErrors ? message : null);
  // 选项的值是存库的原值，显示按当前语言；用户自己填过的类别原样显示
  const categories = Array.from(new Set([...categoryList, category])).map((value) => ({
    value,
    label: deviceCategoryLabel(value, lang),
  }));
  const accessorySuggestions = (home ? HOME_ACCESSORY_SUGGESTIONS : ACCESSORY_SUGGESTIONS).map((key) => t(key));

  function addAccessory(accessoryName: string) {
    setAccessories((rows) => [...rows, { key: ++accessoryKey, name: accessoryName, quantity: 1 }]);
  }

  function updateAccessory(key: number, patch: Partial<AccessoryRow>) {
    setAccessories((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  /** 最近选的快速选项（快速选择里的第几个）；表单再改了名称、配置等就不算选中 */
  const [appliedPresetIndex, setAppliedPresetIndex] = useState<number | null>(null);

  /** 选了快速选择里的一项：类别、名称、型号、配置、配件都换成它的 */
  function applyPreset(preset: DevicePreset) {
    setCategory(preset.category);
    setName(preset.name);
    setModel(preset.model ?? '');
    setChip(preset.chip ?? '');
    setMemory(preset.memory ?? '');
    setStorage(preset.storage ?? '');
    setAccessories(preset.accessories.map((item) => ({ key: ++accessoryKey, name: item.name, quantity: item.quantity })));
  }

  const showConfig = hasComputerConfig(category);
  // 选过的快速选项还和表单一致时标成选中（主色底），改了名称、配置等就取消选中
  const appliedPreset = appliedPresetIndex !== null && presets ? presets[appliedPresetIndex] : undefined;
  const selectedPresetIndex =
    appliedPreset && presetMatchesForm(appliedPreset, { category, name, model, chip, memory, storage }) ? appliedPresetIndex : null;
  const chipParts = parseChip(chip);

  async function submit(handler: (input: DeviceInput) => Promise<void>) {
    setShowErrors(true);
    setSubmitError(null);
    if (hasErrors) return;
    setBusy(true);
    try {
      await handler({
        officeId,
        category,
        name,
        model,
        serialNo,
        quantity: quantity ?? 1,
        note,
        purchaseDate,
        warrantyUntil,
        invoiceNo,
        // 不是电脑的类别不存配置（比如先选了笔记本又改成显示器）
        chip: showConfig ? chip.trim() || null : null,
        memory: showConfig ? normalizeCapacity(memory) : null,
        storage: showConfig ? normalizeCapacity(storage) : null,
        accessories: accessoryList,
      });
    } catch (error) {
      setSubmitError(error instanceof Error ? errorText(error, currentLanguage()) : t('common.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {presets && presets.length > 0 ? (
        <View style={formStyles.group}>
          <Label>{t('devices.form.quickPick')}</Label>
          <ChoiceChips
            options={presets.slice(0, 14).map((preset, index) => ({ value: index, label: presetLabel(preset) }))}
            value={selectedPresetIndex}
            onChange={(index) => {
              setAppliedPresetIndex(index);
              applyPreset(presets[index]);
            }}
          />
          <Text style={formStyles.hint}>{t('devices.form.quickPickHint')}</Text>
        </View>
      ) : null}
      <OfficeChooser value={officeId} onChange={setOfficeId} />
      <Card style={formStyles.card}>
        <View style={formStyles.group}>
          <Label>{t('common.fields.deviceCategory')}</Label>
          <ChoiceChips options={categories} value={category} onChange={setCategory} />
        </View>
        <Field
          label={t('common.fields.name')}
          required
          value={name}
          onChangeText={setName}
          placeholder={home ? t('devices.form.namePlaceholderHome') : t('devices.form.namePlaceholder')}
          error={shown(errors.name)}
        />
        <Field
          label={t('common.fields.model')}
          value={model}
          onChangeText={setModel}
          placeholder={
            showConfig
              ? t('devices.form.modelPlaceholderComputer')
              : home
                ? t('devices.form.modelPlaceholderHome')
                : t('devices.form.modelPlaceholder')
          }
        />
        {showConfig ? (
          <View style={formStyles.config}>
            <Field
              label={t('common.fields.chip')}
              value={chip}
              onChangeText={setChip}
              placeholder={t('devices.form.chipPlaceholder')}
            />
            {isMacName(name) ? (
              <>
                <ChoiceChips
                  options={MAC_CHIP_GENERATIONS.map((value) => ({ value, label: value }))}
                  value={chipParts.generation}
                  onChange={(generation) => setChip(composeChip(generation, chipParts.tier))}
                />
                {chipParts.generation ? (
                  <ChoiceChips
                    options={MAC_CHIP_TIERS.map((value) => ({ value, label: value || t('devices.form.chipStandard') }))}
                    value={chipParts.tier}
                    onChange={(tier) => setChip(composeChip(chipParts.generation, tier))}
                  />
                ) : null}
              </>
            ) : null}
            <Field
              label={t('common.fields.memory')}
              value={memory}
              onChangeText={setMemory}
              placeholder={t('devices.form.memoryPlaceholder')}
            />
            <ChoiceChips
              options={MEMORY_OPTIONS.map((value) => ({ value, label: value }))}
              value={normalizeCapacity(memory)}
              onChange={setMemory}
            />
            <Field
              label={t('common.fields.storage')}
              value={storage}
              onChangeText={setStorage}
              placeholder={t('devices.form.storagePlaceholder')}
            />
            <ChoiceChips
              options={STORAGE_OPTIONS.map((value) => ({ value, label: value }))}
              value={normalizeCapacity(storage)}
              onChange={setStorage}
            />
          </View>
        ) : null}
        <Field
          label={t('common.fields.serialNo')}
          value={serialNo}
          onChangeText={setSerialNo}
          placeholder={t('devices.form.serialPlaceholder')}
          autoCapitalize="characters"
          right={
            <IconButton
              icon="barcode-outline"
              label={t('devices.form.scanSerial')}
              onPress={() => router.push({ pathname: '/scan', params: { target: SCAN_TARGET, mode: 'device' } })}
            />
          }
        />
        <IntegerField
          label={t('common.fields.quantity')}
          value={quantity}
          onChange={setQuantity}
          min={Math.max(1, minQuantity)}
          max={9999}
          suffix={t('common.deviceUnit')}
          hint={
            minQuantity > 1
              ? home
                ? t('devices.form.quantityBelowInUse', { count: minQuantity })
                : t('devices.edit.quantityBelowOut', { count: minQuantity })
              : undefined
          }
          error={shown(errors.quantity)}
        />
      </Card>

      <SectionTitle title={t('devices.form.purchaseSection')} />
      <Card style={formStyles.card}>
        <DateField
          label={t('common.fields.purchaseDate')}
          value={purchaseDate}
          onChange={setPurchaseDate}
          clearable
          placeholder={t('common.optional')}
        />
        <Field
          label={t('common.fields.invoiceNo')}
          value={invoiceNo}
          onChangeText={setInvoiceNo}
          placeholder={t('common.optional')}
          autoCapitalize="characters"
        />
        <View style={formStyles.group}>
          <Label>{t('devices.field.warranty')}</Label>
          <Segmented
            options={[
              { value: 'none', label: t('devices.form.warrantyNone') },
              { value: 'period', label: t('devices.form.warrantyByPeriod') },
              { value: 'date', label: t('devices.form.warrantyByDate') },
            ]}
            value={warrantyMode}
            onChange={setWarrantyMode}
          />
        </View>
        {warrantyMode === 'period' ? (
          <View style={formStyles.group}>
            <IntegerField
              label={t('devices.field.warrantyPeriod')}
              value={warrantyAmount}
              onChange={setWarrantyAmount}
              min={1}
              max={120}
            />
            <ChoiceChips
              options={[
                { value: 'year', label: t('devices.form.years') },
                { value: 'month', label: t('devices.form.months') },
              ]}
              value={warrantyUnit}
              onChange={setWarrantyUnit}
            />
          </View>
        ) : null}
        {warrantyMode === 'date' ? (
          <DateField label={t('common.fields.warrantyUntil')} required value={warrantyDate} onChange={setWarrantyDate} />
        ) : null}
        {warrantyMode !== 'none' && warrantyUntil && !errors.warranty ? (
          <Text style={formStyles.computed}>
            {t('common.warrantyUntil', { date: formatDate(warrantyUntil, 'full', lang) })}
          </Text>
        ) : null}
        {warrantyMode !== 'none' && errors.warranty ? (
          <Text style={showErrors ? formStyles.error : formStyles.hint}>{errors.warranty}</Text>
        ) : null}
      </Card>

      <SectionTitle title={t('common.fields.accessories')} />
      <Card>
        <Text style={formStyles.hint}>{home ? t('devices.form.accessoriesHintHome') : t('devices.form.accessoriesHint')}</Text>
        {accessories.map((row) => (
          <View key={row.key} style={formStyles.accessoryRow}>
            <View style={formStyles.accessoryName}>
              <Field
                value={row.name}
                onChangeText={(value) => updateAccessory(row.key, { name: value })}
                placeholder={t('devices.field.accessoryName')}
                maxLength={20}
              />
            </View>
            <View style={formStyles.accessoryQty}>
              <IntegerField
                value={row.quantity}
                onChange={(value) => updateAccessory(row.key, { quantity: value })}
                min={1}
                max={9999}
                accessibilityLabel={t('devices.form.accessoryQuantityLabel', { name: row.name || t('common.fields.accessories') })}
              />
            </View>
            <IconButton
              icon="trash-outline"
              label={t('devices.form.removeAccessory', { name: row.name })}
              color={colors.danger}
              onPress={() => setAccessories((rows) => rows.filter((candidate) => candidate.key !== row.key))}
            />
          </View>
        ))}
        {shown(errors.accessories) ? <Text style={formStyles.error}>{errors.accessories}</Text> : null}
        <ChoiceChips
          options={[
            ...accessorySuggestions
              .filter((value) => !accessories.some((row) => row.name.trim() === value))
              .slice(0, 5)
              .map((value) => ({ value, label: `+ ${value}` })),
            { value: '', label: `+ ${t('devices.form.otherAccessory')}` },
          ]}
          value={null}
          onChange={addAccessory}
        />
      </Card>

      <Card>
        <Field
          label={t('common.fields.note')}
          value={note}
          onChangeText={setNote}
          placeholder={t('devices.form.notePlaceholder')}
          multiline
          style={formStyles.noteInput}
        />
      </Card>
      {submitError ? <Text style={formStyles.error}>{submitError}</Text> : null}
      <Button title={submitLabel} onPress={() => submit(onSubmit)} loading={busy} />
      {onSubmitAndNext ? (
        <Button
          title={t('devices.form.saveAndScanNext')}
          icon="barcode-outline"
          variant="secondary"
          onPress={() => submit(onSubmitAndNext)}
          disabled={busy}
        />
      ) : null}
      {onSubmitAndNext ? (
        <Text style={[formStyles.hint, formStyles.centered]}>{t('devices.form.saveAndScanNextHint')}</Text>
      ) : null}
    </Screen>
  );
}

// 照鸿蒙版 DeviceFormPage.ets：快速选择、配件建议是浅灰小胶囊；表单卡片里各栏隔 16；
// 电脑配置是卡片里一块浅灰底小圆角；配件一行是名称框、数量框、删除按钮，不再套灰底；备注也放进卡片
const useFormStyles = makeStyles((colors) => ({
  group: { gap: 8 },
  card: { gap: 16 },
  config: { gap: 8, padding: 12, borderRadius: radius.md, backgroundColor: colors.bg },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  centered: { textAlign: 'center' },
  error: { fontSize: font.small, color: colors.danger },
  computed: { fontSize: font.small, color: colors.accent, fontWeight: '500' },
  accessoryRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  accessoryName: { flex: 1, minWidth: 0 },
  accessoryQty: { width: 140 },
  noteInput: { minHeight: 80, textAlignVertical: 'top' },
}));
