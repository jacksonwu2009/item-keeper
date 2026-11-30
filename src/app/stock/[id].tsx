import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';

import { isLabelOcrAvailable } from '../../../modules/label-ocr';

import { BatchPicker, pickedAllocation, type PickerBatch } from '../../components/BatchPicker';
import { DateField } from '../../components/DateField';
import { ExpiryInput, type ExpiryValue } from '../../components/ExpiryInput';
import {
  Button,
  Card,
  Chip,
  ChoiceChips,
  Empty,
  Field,
  GroupCard,
  InfoRow,
  Label,
  Screen,
  SectionTitle,
  Sheet,
} from '../../components/ui';
import { MovementPriceSheet } from '../../components/MovementPriceEditor';
import { NumberField } from '../../components/NumberField';
import { PriceFields } from '../../components/PriceFields';
import { SwipeRow, UndoBar } from '../../components/SwipeRow';
import { UnitQtyField } from '../../components/UnitQtyField';
import { DEFAULT_SETTINGS } from '../../db/settings';
import {
  deleteBatch,
  deleteProduct,
  productShelfLife,
  stockIn,
  stockOut,
  updateBatch,
  updateMovementPrice,
  type EntryQty,
  type LastPurchasePrice,
  type StockBatch,
  type StockMovement,
} from '../../db/stock';
import { useFocusData } from '../../hooks/useFocusData';
import { categoryLabel, movementNoteLabel, outReasonLabel, unitLabel } from '../../i18n/builtins/stock';
import { i18n } from '../../i18n/i18n';
import type { Language } from '../../i18n/languages';
import { useFormat } from '../../i18n/locale';
import { useOffice } from '../../hooks/useOffice';
import { useTerms } from '../../hooks/useScene';
import { usePendingDelete } from '../../hooks/usePendingDelete';
import { formatDate, formatDateTime, formatShelfLife, formatShortDate, toDateStr, todayStr, type ShelfLife } from '../../lib/dates';
import { lastProductionDate, stockInExpiryDefaults } from '../../lib/stockInDefaults';
import { rescheduleReminders } from '../../lib/notifications';
import { describePacks, formatBreakdown, toBaseQty, type PackUnit } from '../../lib/packs';
import {
  convertPriceUnit,
  defaultPriceDraft,
  derivePrice,
  type EntryPrice,
  type PriceDraft,
} from '../../lib/price';
import { expiryStatus, isLowStock } from '../../lib/status';
import { displayPrice, displayQty, formatQty, KIND_LABEL, NOTE_INPUT_MAX, outNote, parseQty, roundQty, type BatchAllocation } from '../../lib/stock';
import { peekStockDetail, readStockDetail, type StockDetail } from '../../lib/stockDetailOpen';
import { makeStyles, useColors } from '../../hooks/useTheme';
import { font, radius } from '../../theme';

type SheetState =
  | { type: 'in' }
  | { type: 'out' }
  | { type: 'batch'; batch: StockBatch }
  | { type: 'price'; movement: StockMovement }
  | null;

/** 还没读到时 */
const EMPTY_DETAIL: StockDetail = {
  product: null,
  batches: [],
  movements: [],
  packs: [],
  settings: DEFAULT_SETTINGS,
  lastPrice: null,
  lastIn: null,
};

export default function StockDetailScreen() {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const colors = useColors();
  const detailStyles = useDetailStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const terms = useTerms();
  // in=1：一打开就是入库面板；known=1：新增页扫到本机已有的条码跳过来的，入库面板上说一句
  const params = useLocalSearchParams<{ id: string; scanned?: string; unit?: string; in?: string; known?: string }>();
  /** 扫的是整箱等包装上的条码时，入库默认按这个单位 */
  const scannedUnit = typeof params.unit === 'string' ? params.unit : null;
  const productId = Number(params.id);
  const [showScanBanner, setShowScanBanner] = useState(params.scanned === '1');
  const [sheet, setSheet] = useState<SheetState>(params.in === '1' ? { type: 'in' } : null);
  // 从新增页跳过来的那一句只在第一次弹出的入库面板上显示
  const [knownNotice, setKnownNotice] = useState(params.known === '1' && params.in === '1');
  const [message, setMessage] = useState<string | null>(null);

  // 列表里碰到这一行时已经读好的（数据没变过）：直接当第一帧画，不先空着。只在打开时看一次（lib/stockDetailOpen）
  const [ready] = useState(() => peekStockDetail(db, productId));
  const loader = useCallback(() => readStockDetail(db, productId), [db, productId]);
  const [data, reload, loaded] = useFocusData<StockDetail>(loader, ready ?? EMPTY_DETAIL, ready !== undefined);
  const { product, movements, packs, settings, lastPrice, lastIn } = data;
  const [showAllMovements, setShowAllMovements] = useState(false);
  const batchDeletion = usePendingDelete<number>(
    (batchId) => deleteBatch(db, batchId),
    () => {
      rescheduleReminders(db).catch(() => undefined);
      return reload();
    },
  );
  // 等撤销的那一批先从界面上拿掉，库存数字也跟着变
  const batches = data.batches.filter((batch) => batch.id !== batchDeletion.pending?.key);

  /** 入库、出库、改批次都按数据库里的批次算：先把等撤销的删除真正执行掉，再打开面板。 */
  function openSheet(next: Exclude<SheetState, null>) {
    batchDeletion
      .flush()
      .catch(() => undefined)
      .finally(() => setSheet(next));
  }

  async function afterChange(note?: string) {
    setSheet(null);
    setKnownNotice(false);
    setShowScanBanner(false);
    setMessage(note ?? null);
    await reload();
    rescheduleReminders(db).catch(() => undefined);
  }

  if (!loaded) return <Stack.Screen options={{ title: '' }} />;
  if (!product) {
    return (
      <Screen>
        <Stack.Screen options={{ title: '' }} />
        <Empty icon="help-circle-outline" title={t('stock.detail.notFound')} text={t('common.missing.maybeDeleted')} />
      </Screen>
    );
  }

  const today = todayStr();
  const leadDays = product.expiryLeadDays ?? settings.expiryLeadDays;
  const totalQty = roundQty(batches.reduce((sum, batch) => sum + batch.quantity, 0));
  const low = isLowStock(totalQty, product.lowStockThreshold);
  const nearest = expiryStatus(batches.find((batch) => batch.expiryDate)?.expiryDate ?? null, today, leadDays);
  const breakdown = formatBreakdown(totalQty, product.unit, packs, lang);
  const unit = unitLabel(product.unit, lang);
  /** 数量写成「3 瓶」：数按语言写，内置单位按语言显示 */
  const qtyText = (value: number, unitValue: string = product.unit) => `${displayQty(value, lang)} ${unitLabel(unitValue, lang)}`;
  /** 一批的过期日期那句：「2026年12月1日 到期」或「没记过期日期」 */
  const batchExpiryText = (expiryDate: string | null) =>
    expiryDate ? t('common.dates.expiresOn', { date: formatDate(expiryDate) }) : t('stock.batch.noExpiryRecorded');
  const scannedPack = scannedUnit ? (packs.find((pack) => pack.unit === scannedUnit) ?? null) : null;
  const shelfLife = productShelfLife(product);

  function confirmDelete() {
    if (!product) return;
    Alert.alert(t('stock.detail.deleteTitle'), t('stock.detail.deleteMessage', { name: product.name }), [
      { text: t('common.actions.cancel'), style: 'cancel' },
      {
        text: t('common.actions.delete'),
        style: 'destructive',
        onPress: async () => {
          await deleteProduct(db, product.id);
          rescheduleReminders(db).catch(() => undefined);
          router.back();
        },
      },
    ]);
  }

  return (
    <View style={detailStyles.screen}>
      <Screen>
        <Stack.Screen options={{ title: product.name }} />

        {showScanBanner ? (
          <View style={detailStyles.banner}>
            <Text style={detailStyles.bannerText}>
              {scannedPack
                ? t('stock.detail.scannedPack', {
                    name: product.name,
                    unit: unitLabel(scannedPack.unit, lang),
                    qty: qtyText(scannedPack.size),
                  })
                : t('stock.detail.scanned', { name: product.name })}
            </Text>
          </View>
        ) : null}

        <Card style={detailStyles.summary}>
          <View style={detailStyles.summaryTop}>
            <View style={detailStyles.flex}>
              <Text style={detailStyles.kind}>{KIND_LABEL[product.kind]}</Text>
              <Text style={detailStyles.title}>{product.name}</Text>
              {product.category || product.spec ? (
                <Text style={detailStyles.sub}>
                  {[product.category && categoryLabel(product.category, lang), product.spec].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
            <View style={detailStyles.qtyBox}>
              <Text style={[detailStyles.qty, totalQty <= 0 && { color: colors.danger }]}>{displayQty(totalQty, lang)}</Text>
              <Text style={detailStyles.unit}>{unit}</Text>
              {breakdown ? <Text style={detailStyles.breakdown}>{breakdown}</Text> : null}
            </View>
          </View>
          {nearest || low ? (
            <View style={detailStyles.chips}>
              {nearest ? (
                <Chip text={t('stock.detail.earliestBatch', { status: nearest.text })} tone={nearest.level === 'fine' ? 'neutral' : nearest.tone} />
              ) : null}
              {low ? (
                <Chip text={t('stock.detail.lowStockChip', { qty: displayQty(product.lowStockThreshold ?? 0, lang) })} tone="warn" />
              ) : null}
            </View>
          ) : null}
          <View style={detailStyles.actions}>
            <Button title={t('stock.detail.stockIn')} onPress={() => openSheet({ type: 'in' })} style={detailStyles.flex} />
            <Button
              title={t('stock.detail.stockOut')}
              variant="secondary"
              onPress={() => openSheet({ type: 'out' })}
              disabled={totalQty <= 0}
              style={detailStyles.flex}
            />
          </View>
          {message ? <Text style={detailStyles.message}>{message}</Text> : null}
        </Card>

        <SectionTitle title={t('stock.detail.batches', { total: batches.length })} />
        {batches.length === 0 ? (
          <Card>
            <Text style={detailStyles.sub}>{t('stock.detail.noBatches')}</Text>
          </Card>
        ) : (
          <View style={detailStyles.batchList}>
            <Text style={detailStyles.batchHint}>{t('stock.detail.batchHint')}</Text>
            {batches.map((batch) => {
              const status = expiryStatus(batch.expiryDate, today, leadDays);
              return (
                <SwipeRow
                  key={batch.id}
                  accessibilityLabel={t('stock.detail.batchA11y', { batch: batchExpiryText(batch.expiryDate), qty: qtyText(batch.quantity) })}
                  onPress={() => openSheet({ type: 'batch', batch })}
                  onLongPress={() => openSheet({ type: 'batch', batch })}
                  onDelete={() =>
                    batchDeletion.remove(
                      batch.id,
                      batch.expiryDate
                        ? t('stock.detail.batchLabelExpiry', { date: formatDate(batch.expiryDate), qty: qtyText(batch.quantity) })
                        : t('stock.detail.batchLabel', { qty: qtyText(batch.quantity) }),
                    )
                  }
                  style={detailStyles.batchItem}
                  pressedStyle={{ backgroundColor: colors.surfaceSunken }}
                >
                  {/* 和列表一样：左边文字和标签，右边只放数量，左滑出来的「删除」只盖住数量 */}
                  <View style={detailStyles.batchMain}>
                    <Text style={detailStyles.batchDate}>{batchExpiryText(batch.expiryDate)}</Text>
                    <View style={detailStyles.batchMetaRow}>
                      {status ? <Chip text={status.text} tone={status.level === 'fine' ? 'neutral' : status.tone} /> : null}
                      <Text style={detailStyles.batchMeta}>{t('stock.detail.addedOn', { date: formatDate(batch.addedOn) })}</Text>
                    </View>
                  </View>
                  <Text style={detailStyles.batchQty}>{qtyText(batch.quantity)}</Text>
                </SwipeRow>
              );
            })}
          </View>
        )}

        <SectionTitle title={t('common.fields.movements')} />
        {movements.length === 0 ? (
          <Card>
            <Text style={detailStyles.sub}>{t('common.noRecords')}</Text>
          </Card>
        ) : (
          <Card style={detailStyles.listCard}>
            {movements.some((movement) => movement.type === 'in') ? (
              <Text style={[detailStyles.batchHint, detailStyles.movementHint]}>{t('stock.detail.priceHintTap')}</Text>
            ) : null}
            {(showAllMovements ? movements : movements.slice(0, 8)).map((movement, index) => (
              <MovementRow
                key={movement.id}
                movement={movement}
                unit={product.unit}
                first={index === 0}
                onEditPrice={movement.type === 'in' && movement.delta > 0 ? () => openSheet({ type: 'price', movement }) : null}
              />
            ))}
            {movements.length > 8 ? (
              <Button
                title={showAllMovements ? t('stock.detail.collapse') : t('stock.detail.showAll', { count: movements.length })}
                variant="ghost"
                compact
                onPress={() => setShowAllMovements((value) => !value)}
                style={detailStyles.moreButton}
              />
            ) : null}
          </Card>
        )}

        <SectionTitle title={t('common.info')} />
        <GroupCard>
          {office.multiple ? <InfoRow label={terms.place} value={office.officeName(product.officeId)} /> : null}
          <InfoRow label={t('common.fields.category')} value={product.category ? categoryLabel(product.category, lang) : '—'} />
          <InfoRow label={t('common.fields.barcode')} value={product.barcode ?? '—'} />
          {product.spec ? <InfoRow label={t('common.fields.spec')} value={product.spec} /> : null}
          <InfoRow label={t('common.fields.packs')} value={packs.length ? describePacks(product.unit, packs) : '—'} />
          {packs
            .filter((pack) => pack.barcode)
            .map((pack) => (
              <InfoRow key={pack.unit} label={t('stock.detail.packBarcode', { unit: unitLabel(pack.unit, lang) })} value={pack.barcode ?? ''} />
            ))}
          <InfoRow
            label={t('stock.detail.lastPrice')}
            value={
              lastPrice
                ? t('stock.detail.lastPriceValue', {
                    unit: unitLabel(lastPrice.unit, lang),
                    price: displayPrice(lastPrice.unitPrice, lang),
                    day: purchaseDay(lastPrice.happenedAt),
                  })
                : t('common.notRecorded')
            }
          />
          <InfoRow label={t('common.fields.location')} value={product.location ?? '—'} />
          {shelfLife ? <InfoRow label={t('common.fields.shelfLife')} value={formatShelfLife(shelfLife)} /> : null}
          <InfoRow
            label={t('stock.detail.lowStockReminder')}
            value={
              product.lowStockThreshold === null
                ? t('stock.detail.noReminder')
                : t('stock.detail.lowStockAt', { qty: qtyText(product.lowStockThreshold) })
            }
          />
          <InfoRow
            label={t('stock.detail.expiryReminder')}
            value={
              product.expiryLeadDays === null
                ? t('stock.detail.expiryLeadDefault', { count: leadDays })
                : t('stock.detail.expiryLead', { count: leadDays })
            }
          />
          {product.note ? <InfoRow label={t('common.fields.note')} value={product.note} /> : null}
        </GroupCard>

        <View style={detailStyles.actions}>
          <Button
            title={t('common.actions.edit')}
            variant="secondary"
            onPress={() => router.push({ pathname: '/stock/edit/[id]', params: { id: String(product.id) } })}
            style={detailStyles.flex}
          />
          <Button
            title={t('common.actions.delete')}
            variant="danger"
            onPress={confirmDelete}
            style={detailStyles.flex}
          />
        </View>

        {sheet?.type === 'in' ? (
          <StockInSheet
            unit={product.unit}
            packs={packs}
            defaultUnit={scannedPack?.unit ?? product.unit}
            isFood={product.kind === 'food'}
            shelfLife={shelfLife}
            lastPrice={lastPrice}
            lastIn={lastIn}
            notice={
              !knownNotice
                ? null
                : scannedPack
                  ? t('stock.detail.knownNoticePack', { name: product.name, unit: unitLabel(scannedPack.unit, lang) })
                  : t('stock.detail.knownNotice', { name: product.name })
            }
            onClose={() => {
              setSheet(null);
              setKnownNotice(false);
            }}
            onSubmit={async (quantity, expiryDate, entry, price, usedShelfLife, productionDate) => {
              await stockIn(db, product.id, { quantity, expiryDate, entry, price, shelfLife: usedShelfLife, productionDate });
              const done =
                entry.unit !== product.unit
                  ? t('stock.detail.stockedInPack', { entered: qtyText(entry.qty, entry.unit), qty: qtyText(quantity) })
                  : t('stock.detail.stockedIn', { qty: qtyText(quantity) });
              const priceNote = price ? t('stock.detail.totalPriceSuffix', { price: displayPrice(price.totalPrice, lang) }) : '';
              await afterChange(`${done}${priceNote}`);
            }}
          />
        ) : null}
        {sheet?.type === 'out' ? (
          <StockOutSheet
            unit={product.unit}
            packs={packs}
            total={totalQty}
            batches={batches.map((batch) => ({ id: batch.id, uid: null, quantity: batch.quantity, expiryDate: batch.expiryDate }))}
            onClose={() => setSheet(null)}
            onSubmit={async (quantity, reason, entry, allocations) => {
              const result = await stockOut(db, product.id, quantity, reason, entry, allocations);
              await afterChange(
                result.shortfall > 0
                  ? t('stock.detail.stockedOutAll', { qty: qtyText(result.consumed) })
                  : t('stock.detail.stockedOut', { qty: qtyText(result.consumed) }),
              );
            }}
          />
        ) : null}
        {sheet?.type === 'price' ? (
          <MovementPriceSheet
            record={sheet.movement}
            baseUnit={product.unit}
            onClose={() => setSheet(null)}
            onSave={async (price) => {
              await updateMovementPrice(db, sheet.movement.id, price);
              await afterChange(
                price ? t('stock.detail.priceUpdated', { price: displayPrice(price.totalPrice, lang) }) : t('stock.detail.priceCleared'),
              );
            }}
          />
        ) : null}
        {sheet?.type === 'batch' ? (
          <BatchSheet
            batch={sheet.batch}
            unit={product.unit}
            onClose={() => setSheet(null)}
            onSave={async (quantity, expiryDate) => {
              await updateBatch(db, sheet.batch.id, { quantity, expiryDate });
              await afterChange(t('stock.detail.batchUpdated'));
            }}
            onDelete={async () => {
              await deleteBatch(db, sheet.batch.id);
              await afterChange(t('stock.detail.batchRemoved'));
            }}
          />
        ) : null}
      </Screen>
      {batchDeletion.pending ? (
        <UndoBar text={t('stock.detail.batchDeleted', { batch: batchDeletion.pending.label })} onUndo={batchDeletion.undo} />
      ) : null}
    </View>
  );
}

/** 出库原因：存库的是中文原值，显示时用 i18n/builtins/stock 的 outReasonLabel */
const OUT_REASONS = ['用掉', '过期丢弃', '坏了', '送人', '其他']; // i18n-allow: 存库的值

const MOVEMENT_LABEL = { in: 'common.movement.in', out: 'common.movement.out', adjust: 'common.movement.adjust' } as const;

/** 入库时间是 ISO（UTC），按手机本地日期显示 */
function purchaseDay(happenedAt: string): string {
  return formatShortDate(toDateStr(new Date(happenedAt)));
}

function describeMovementPrice(movement: StockMovement, unit: string, lang: Language): string | null {
  if (movement.type !== 'in') return null;
  const priceUnit = unitLabel(movement.inputUnit ?? unit, lang);
  const parts = [
    movement.unitPrice !== null ? i18n.t('stock.movement.unitPrice', { price: displayPrice(movement.unitPrice, lang), unit: priceUnit }) : null,
    movement.totalPrice !== null ? i18n.t('stock.movement.totalPrice', { price: displayPrice(movement.totalPrice, lang) }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(i18n.t('stock.separator')) : null;
}

function MovementRow({
  movement,
  unit,
  first,
  onEditPrice,
}: {
  movement: StockMovement;
  unit: string;
  first: boolean;
  /** 入库记录：点了改价格；别的记录没有价格，是 null */
  onEditPrice: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const colors = useColors();
  const detailStyles = useDetailStyles();
  const positive = movement.delta > 0;
  const enteredInPack =
    movement.inputUnit && movement.inputUnit !== unit && movement.inputQty !== null
      ? t('stock.movement.enteredAs', { qty: `${displayQty(movement.inputQty, lang)} ${unitLabel(movement.inputUnit, lang)}` })
      : null;
  const detail = [
    enteredInPack,
    movement.note && movementNoteLabel(movement.note, lang),
    movement.type === 'in' && movement.expiryDate ? t('common.dates.expiresOn', { date: formatDate(movement.expiryDate) }) : null,
    describeMovementPrice(movement, unit, lang),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole={onEditPrice ? 'button' : undefined}
      accessibilityHint={onEditPrice ? t('stock.movement.editPriceHint') : undefined}
      disabled={!onEditPrice}
      onPress={onEditPrice ?? undefined}
      style={({ pressed }) => [detailStyles.movementRow, !first && detailStyles.movementDivider, pressed && detailStyles.pressed]}
    >
      <View style={detailStyles.flex}>
        <Text style={detailStyles.batchDate}>
          {t(MOVEMENT_LABEL[movement.type])}
          {detail ? <Text style={detailStyles.batchMeta}> {detail}</Text> : null}
        </Text>
        <Text style={detailStyles.batchMeta}>{formatDateTime(movement.happenedAt)}</Text>
      </View>
      <Text
        style={[
          detailStyles.batchQty,
          { color: positive ? colors.ok : movement.delta < 0 ? colors.danger : colors.muted },
        ]}
      >
        {positive ? '+' : ''}
        {displayQty(movement.delta, lang)} {unitLabel(unit, lang)}
      </Text>
    </Pressable>
  );
}

function StockInSheet({
  unit,
  packs,
  defaultUnit,
  isFood,
  shelfLife,
  lastPrice,
  lastIn,
  notice,
  onClose,
  onSubmit,
}: {
  unit: string;
  packs: PackUnit[];
  defaultUnit: string;
  isFood: boolean;
  /** 商品资料里的保质期：有就默认按「生产日期+保质期」填，生产日期空着等人选或拍 */
  shelfLife: ShelfLife | null;
  lastPrice: LastPurchasePrice | null;
  /** 上一次入库：过期日期的填法、到期日按它带出来（见 lib/stockInDefaults.ts） */
  lastIn: StockMovement | null;
  /** 面板最上面的一句（新增页扫到本机已有的条码跳过来时说明一下），没有是 null */
  notice: string | null;
  onClose: () => void;
  /** shelfLife：按「生产日期+保质期」填时的保质期，商品资料里还没有就记进去；productionDate：记在入库记录上的生产日期（见 ExpiryValue） */
  onSubmit: (
    quantity: number,
    expiryDate: string | null,
    entry: EntryQty,
    price: EntryPrice | null,
    shelfLife: ShelfLife | null,
    productionDate: string | null,
  ) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const detailStyles = useDetailStyles();
  /** 1 个这种单位等于多少最小单位（1 箱 = 24 瓶） */
  const unitSize = (entry: string) => toBaseQty(1, entry, unit, packs) ?? 1;
  const [qtyText, setQtyText] = useState('1');
  const [entryUnit, setEntryUnit] = useState(defaultUnit);
  // 同一物品默认用上一次的进价，换算成这次的单位
  const [priceDraft, setPriceDraft] = useState<PriceDraft>(() =>
    defaultPriceDraft(lastPrice?.perBaseUnit ?? null, unitSize(defaultUnit)),
  );
  // 单价是按上次进价带出来的、还没改过：标「按上次」（换单位时跟着换算，还算按上次）
  const [priceFromLast, setPriceFromLast] = useState(!!lastPrice);
  // 过期日期按上次入库带出来（填法、到期日或保质期），带出的格子标出来
  const [expiryDefaults] = useState(() =>
    stockInExpiryDefaults({ last: lastIn, shelfLife, isFood, canScan: isLabelOcrAvailable() }),
  );
  const [expiry, setExpiry] = useState<ExpiryValue>({ expiry: null, error: null, shelfLife: null, productionDate: null });
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const qty = parseQty(qtyText);
  const baseQty = qty === null ? null : toBaseQty(qty, entryUnit, unit, packs);
  const qtyError = qty === null || qty <= 0 || baseQty === null ? t('common.number.qtyPositive') : null;
  const { price } = derivePrice(priceDraft, qty);

  function changeUnit(next: string) {
    setPriceDraft((draft) => convertPriceUnit(draft, unitSize(entryUnit), unitSize(next)));
    setEntryUnit(next);
  }

  return (
    <Sheet visible title={t('stock.detail.stockIn')} onClose={onClose}>
      {notice ? (
        <View style={detailStyles.banner}>
          <Text style={detailStyles.bannerText}>{notice}</Text>
        </View>
      ) : null}
      <UnitQtyField
        label={t('common.fields.quantity')}
        baseUnit={unit}
        packs={packs}
        qtyText={qtyText}
        onQtyText={setQtyText}
        unit={entryUnit}
        onUnit={changeUnit}
        error={showErrors ? qtyError : null}
        autoFocus
      />
      <PriceFields
        draft={priceDraft}
        onChange={(draft) => {
          setPriceDraft(draft);
          setPriceFromLast(false);
        }}
        qty={qty}
        unit={entryUnit}
        tag={priceFromLast ? 'last' : null}
        hint={
          lastPrice
            ? t('stock.stockIn.lastPriceHint', {
                day: purchaseDay(lastPrice.happenedAt),
                unit: unitLabel(lastPrice.unit, lang),
                price: displayPrice(lastPrice.unitPrice, lang),
              })
            : null
        }
      />
      <ExpiryInput
        initialMode={expiryDefaults.mode}
        fill={expiryDefaults.fill}
        initialShelfLife={shelfLife}
        initialProductionDate={null}
        lastProductionDate={lastProductionDate(lastIn)}
        allowNone
        onChange={setExpiry}
      />
      {showErrors && expiry.error ? <Text style={detailStyles.error}>{expiry.error}</Text> : null}
      <Text style={detailStyles.hintText}>{t('stock.stockIn.mergeHint')}</Text>
      <Button
        title={t('common.stockIn.confirm')}
        loading={busy}
        onPress={async () => {
          setShowErrors(true);
          if (qtyError || expiry.error || qty === null || baseQty === null) return;
          setBusy(true);
          try {
            await onSubmit(baseQty, expiry.expiry, { qty, unit: entryUnit }, price, expiry.shelfLife, expiry.productionDate);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Sheet>
  );
}

function StockOutSheet({
  unit,
  packs,
  total,
  batches,
  onClose,
  onSubmit,
}: {
  unit: string;
  packs: PackUnit[];
  total: number;
  /** 在库的批次（先到期的在前）：两批以上时可以选从哪一批出 */
  batches: PickerBatch[];
  onClose: () => void;
  onSubmit: (quantity: number, reason: string, entry: EntryQty, allocations: BatchAllocation[] | null) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const detailStyles = useDetailStyles();
  // 现有不到 1 时默认填现有的全部，免得一打开就超了
  const [qtyText, setQtyText] = useState(total > 0 && total < 1 ? formatQty(total) : '1');
  const [entryUnit, setEntryUnit] = useState(unit);
  const [reason, setReason] = useState<string>(OUT_REASONS[0]);
  const [note, setNote] = useState('');
  const [allocation, setAllocation] = useState<BatchAllocation[] | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const qty = parseQty(qtyText);
  const baseQty = qty === null ? null : toBaseQty(qty, entryUnit, unit, packs);
  const qtyError = qty === null || qty <= 0 || baseQty === null ? t('common.number.qtyPositive') : null;
  const totalBreakdown = formatBreakdown(total, unit, packs, lang);
  const totalText = `${displayQty(total, lang)} ${unitLabel(unit, lang)}`;
  // 不能出得比现有的多：输多了马上提示，不能确认
  const overError = baseQty !== null && baseQty > total ? t('stock.stockOut.max', { qty: totalText }) : null;
  const picked = pickedAllocation(batches, baseQty, allocation);
  const firstBatch = batches[0] ?? null;

  return (
    <Sheet visible title={t('stock.detail.stockOut')} onClose={onClose}>
      <View style={detailStyles.group}>
        <Label>{t('common.fields.reason')}</Label>
        <ChoiceChips
          options={OUT_REASONS.map((value) => ({ value, label: outReasonLabel(value, lang) }))}
          value={reason}
          onChange={setReason}
        />
      </View>
      <UnitQtyField
        label={t('common.fields.quantity')}
        baseUnit={unit}
        packs={packs}
        qtyText={qtyText}
        onQtyText={setQtyText}
        unit={entryUnit}
        onUnit={setEntryUnit}
        error={overError ?? (showErrors ? qtyError : null)}
        hint={totalBreakdown ? t('stock.inStockBreakdown', { qty: totalText, breakdown: totalBreakdown }) : t('stock.inStock', { qty: totalText })}
        max={total}
        autoFocus
      />
      {batches.length >= 2 ? (
        <BatchPicker
          batches={batches}
          amount={qtyError || overError ? null : baseQty}
          unit={unit}
          value={allocation}
          onChange={setAllocation}
          syncEnabled={false}
          showErrors={showErrors}
        />
      ) : firstBatch?.expiryDate ? (
        <Text style={detailStyles.hintText}>{t('stock.stockOut.firstBatch', { date: formatDate(firstBatch.expiryDate) })}</Text>
      ) : null}
      <Field
        label={t('common.fields.note')}
        value={note}
        onChangeText={setNote}
        placeholder={t('common.stockOut.notePlaceholder')}
        maxLength={NOTE_INPUT_MAX}
      />
      <View style={detailStyles.actions}>
        <Button
          title={t('stock.stockOut.useAll')}
          variant="secondary"
          onPress={() => {
            setEntryUnit(unit);
            setQtyText(formatQty(total));
          }}
          style={detailStyles.flex}
        />
        <Button
          title={t('common.stockOut.confirm')}
          loading={busy}
          style={detailStyles.flex}
          onPress={async () => {
            setShowErrors(true);
            if (overError || qtyError || qty === null || baseQty === null || picked.error) return;
            setBusy(true);
            try {
              await onSubmit(baseQty, outNote(reason, note), { qty, unit: entryUnit }, picked.allocations);
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>
    </Sheet>
  );
}

function BatchSheet({
  batch,
  unit,
  onClose,
  onSave,
  onDelete,
}: {
  batch: StockBatch;
  unit: string;
  onClose: () => void;
  onSave: (quantity: number, expiryDate: string | null) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const detailStyles = useDetailStyles();
  const [qtyText, setQtyText] = useState(formatQty(batch.quantity));
  const [expiryDate, setExpiryDate] = useState<string | null>(batch.expiryDate);
  const qty = parseQty(qtyText);

  return (
    <Sheet visible title={t('stock.batchEdit.title')} onClose={onClose}>
      <NumberField
        label={t('stock.labelWithUnit', { label: t('common.fields.quantity'), unit: unitLabel(unit, lang) })}
        value={qtyText}
        onChangeText={setQtyText}
        decimals={2}
        max={1000000}
        suffix={unitLabel(unit, lang)}
        hint={t('stock.batchEdit.zeroHint')}
        error={qty === null ? t('stock.limits.qtyRequired') : null}
      />
      <DateField
        label={t('common.fields.expiryDate')}
        value={expiryDate}
        onChange={setExpiryDate}
        clearable
        placeholder={t('stock.batch.noExpiryRecorded')}
      />
      <View style={detailStyles.actions}>
        <Button title={t('stock.batchEdit.delete')} variant="danger" onPress={onDelete} style={detailStyles.flex} />
        <Button
          title={t('common.actions.save')}
          disabled={qty === null}
          onPress={() => (qty === null ? undefined : onSave(qty, expiryDate))}
          style={detailStyles.flex}
        />
      </View>
    </Sheet>
  );
}

// 照鸿蒙版 ProductDetailPage.ets：顶上一张大卡片（分类、名称、大数字、状态、入库出库），批次一批一张小卡片，
// 记录和信息是不留内边距的分组卡片、行间画分隔线
const useDetailStyles = makeStyles((colors) => ({
  flex: { flex: 1, minWidth: 0 },
  banner: {
    backgroundColor: colors.infoSoft,
    borderRadius: radius.md,
    padding: 12,
  },
  bannerText: { color: colors.info, fontSize: font.body, fontWeight: '500' },
  summary: { gap: 12 },
  summaryTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  kind: { fontSize: font.tiny, color: colors.accent, fontWeight: '700' },
  title: { fontSize: font.title, fontWeight: '700', color: colors.ink, marginTop: 2 },
  sub: { fontSize: font.small, color: colors.muted, marginTop: 2 },
  qtyBox: { alignItems: 'flex-end' },
  qty: { fontSize: 34, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  unit: { fontSize: font.small, color: colors.muted },
  chips: { flexDirection: 'row', gap: 4, flexWrap: 'wrap' },
  actions: { flexDirection: 'row', gap: 12 },
  message: { fontSize: font.small, color: colors.ok, fontWeight: '500' },
  listCard: { padding: 0, gap: 0, overflow: 'hidden' },
  moreButton: { marginVertical: 4 },
  screen: { flex: 1, backgroundColor: colors.bg },
  // 记录卡片不留内边距：每一行左边用外边距空出 16，上面的分隔线也就从 16 开始、右边到头（和鸿蒙版一样）
  movementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    marginLeft: 16,
    paddingRight: 16,
    backgroundColor: colors.surface,
  },
  movementDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  movementHint: { paddingTop: 10, paddingHorizontal: 16 },
  pressed: { opacity: 0.6 },
  // 批次：每一批一张卡片，和外面列表的一行一样，左滑删除的样子也一样
  batchList: { gap: 8 },
  batchHint: { fontSize: font.small, color: colors.faint, textAlign: 'center' },
  batchItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  batchMain: { flex: 1, gap: 4, minWidth: 0 },
  batchMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  batchDate: { fontSize: font.body, color: colors.ink, fontWeight: '500' },
  batchMeta: { fontSize: font.small, color: colors.faint, marginTop: 2 },
  batchQty: {
    fontSize: font.body,
    fontWeight: '700',
    color: colors.ink,
    minWidth: 56,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  error: { fontSize: font.small, color: colors.danger },
  hintText: { fontSize: font.small, color: colors.faint },
  group: { gap: 8 },
  breakdown: { fontSize: font.small, color: colors.accent, fontWeight: '600', marginTop: 2 },
}));
