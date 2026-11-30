import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, usePreventRemove } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, View } from 'react-native';
import { Text } from './Text';

import { isLabelOcrAvailable } from '../../modules/label-ocr';
import type { AppSettings } from '../db/settings';
import { findByBarcode, listLocations, validShelfLife, type BarcodeMatch, type BatchInput, type StockProductInput } from '../db/stock';
import { categoryLabel, unitLabel } from '../i18n/builtins/stock';
import { useFormat } from '../i18n/locale';
import { barcodeFieldError, isProductBarcode, normalizeBarcodeInput, productBarcodeError } from '../lib/barcode';
import { EMPTY_LOOKUP_FIELDS, lookupBarcode, lookupFieldsOf, mergeLookupFields, type LookupFields } from '../lib/barcodeLookup';
import { CATEGORIES, categoryForKind } from '../lib/categories';
import type { ShelfLife, ShelfLifeUnit } from '../lib/dates';
import { leaveEditPage } from '../lib/discardEdit';
import { planExpiryFill, type ExpiryFill, type ScanTag } from '../lib/labelScan';
import { toBaseQty, validatePacks, type PackUnit } from '../lib/packs';
import { convertPriceUnit, derivePrice, EMPTY_PRICE, storedPriceDraft, type EntryPrice, type PriceDraft } from '../lib/price';
import {
  draftShelfLife,
  productFormChanged,
  shelfDraftOf,
  shelfLifeError,
  type ProductFormValues,
} from '../lib/productForm';
import { takeScanResult, takeScanResultWithPrefix } from '../lib/scanHandoff';
import { DEFAULT_UNITS, displayQty, formatQty, KIND_LABEL, parseQty, type StockKind } from '../lib/stock';
import { makeStyles, useColors } from '../hooks/useTheme';
import { CONTENT_MAX_WIDTH, font, radius } from '../theme';
import { useOffice } from '../hooks/useOffice';
import { CircleIconButton } from './CircleIconButton';
import { ExpiryInput, type ExpiryValue } from './ExpiryInput';
import { LabelCamera, type LabelScanResult } from './LabelCamera';
import { draftPrice, StockInPriceFields, type StockInPriceRecord } from './MovementPriceEditor';
import { NumberField } from './NumberField';
import { OfficeChooser } from './OfficeSwitcher';
import { PriceFields } from './PriceFields';
import { Button, Card, ChoiceChips, Field, Label, Screen, SectionTitle, Segmented } from './ui';
import { UnitQtyField } from './UnitQtyField';
import { errorText } from '../i18n/serverErrors';
import { currentLanguage } from '../i18n/current';

const SCAN_TARGET = 'stock-form-barcode';
const PACK_SCAN_PREFIX = 'stock-form-pack-';
const PACK_SUGGESTIONS = ['箱', '提', '包', '盒', '袋', '件']; // i18n-allow: 存库的单位

/** openedBarcode：打开表单时这个包装的条码（老数据不合规时提示要改）；barcodeTouched：离开过条码框 */
type PackRow = { key: number; unit: string; sizeText: string; barcode: string; openedBarcode?: string; barcodeTouched?: boolean };

let packRowKey = 0;
function toPackRow(pack: PackUnit): PackRow {
  const barcode = pack.barcode ?? '';
  return { key: ++packRowKey, unit: pack.unit, sizeText: formatQty(pack.size), barcode, openedBarcode: barcode };
}

type LookupState = 'idle' | 'loading' | 'found' | 'notfound';

/** 拍包装识别出来、填进表单的东西（用来标「识别」：值没被改过才标） */
type LabelScanFill = { count: number; name: string | null; spec: string | null; shelfLife: ShelfLife | null };

/** 拍照识别填的格子：值还是认出来的那个就标「识别」；没认出来、还空着就标「没认出来」 */
function scanTagFor(scan: LabelScanFill | null, recognized: string | null, current: string): ScanTag | null {
  if (!scan) return null;
  if (recognized) return current === recognized ? 'recognized' : null;
  return current.trim() ? null : 'missing';
}

export function StockProductForm({
  initial,
  settings,
  withFirstBatch,
  submitLabel,
  onSubmit,
  scanLabelOnOpen = false,
  onUseExisting,
  lastStockIn = null,
  confirmDiscard = false,
}: {
  initial: Partial<StockProductInput> & { kind: StockKind };
  settings: AppSettings;
  withFirstBatch: boolean;
  submitLabel: string;
  /** lastStockInPrice：改了「最近一次入库的价格」才有（null 是清掉价格），没改是 undefined */
  onSubmit: (input: StockProductInput, firstBatch: BatchInput | null, lastStockInPrice?: EntryPrice | null) => Promise<void>;
  /** 一打开就进拍包装识别的相机（扫码页点「没有条码？拍包装识别」进来的） */
  scanLabelOnOpen?: boolean;
  /**
   * 新建时：扫到、输完条码先在本机（这个办公点的物品条码、包装条码）里找，找到了就调这个
   * （新增页直接打开它去入库，不建重复的物品）；本机没有才查网上的商品库。不传就不先查本机（改资料时）
   */
  onUseExisting?: (match: BarcodeMatch) => void;
  /** 改资料时：最近一次入库，在「最近一次入库的价格」里改它的单价、总价，保存时改那条记录 */
  lastStockIn?: StockInPriceRecord | null;
  /** 改资料页：改过任何一格再返回（返回键、左上角返回、手势返回）先问「放弃修改？」；没改过、点「保存」成功后直接离开 */
  confirmDiscard?: boolean;
}) {
  const colors = useColors();
  const { t } = useTranslation();
  const { lang } = useFormat();
  const formStyles = useFormStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const [officeId, setOfficeId] = useState(initial.officeId ?? office.defaultId);
  const [kind, setKind] = useState<StockKind>(initial.kind);
  const [barcode, setBarcode] = useState(initial.barcode ?? '');
  const [name, setName] = useState(initial.name ?? '');
  const [category, setCategory] = useState<string | null>(initial.category ?? null);
  const [spec, setSpec] = useState(initial.spec ?? '');
  const [unit, setUnit] = useState(initial.unit ?? '件'); // i18n-allow: 存库的值
  const [location, setLocation] = useState(initial.location ?? '');
  const [lowStockText, setLowStockText] = useState(
    initial.lowStockThreshold === undefined
      ? String(settings.defaultLowStockThreshold)
      : initial.lowStockThreshold === null
        ? ''
        : String(initial.lowStockThreshold),
  );
  const [leadText, setLeadText] = useState(
    initial.expiryLeadDays === undefined || initial.expiryLeadDays === null ? '' : String(initial.expiryLeadDays),
  );
  const [note, setNote] = useState(initial.note ?? '');
  const [packRows, setPackRows] = useState<PackRow[]>(() => (initial.packs ?? []).map(toPackRow));
  const [qtyText, setQtyText] = useState('1');
  const [entryUnit, setEntryUnit] = useState(initial.unit ?? '件'); // i18n-allow: 存库的值
  const [priceDraft, setPriceDraft] = useState<PriceDraft>(EMPTY_PRICE);
  const [expiry, setExpiry] = useState<ExpiryValue>({ expiry: null, error: null, shelfLife: null, productionDate: null });
  const [locations, setLocations] = useState<string[]>([]);
  // 保质期：改资料时单独一格（规格下面）；新建时不单独放这一格（和「这次入库」的「生产日期+保质期」重复），
  // 在「这次入库」里填，拍包装认出的也填在那里，保存时记进资料
  const [shelfText, setShelfText] = useState(() => shelfDraftOf(initial.shelfLife).shelfText);
  const [shelfUnit, setShelfUnit] = useState<ShelfLifeUnit>(() => shelfDraftOf(initial.shelfLife).shelfUnit);
  // 拍包装识别（新建、手机上能用时）
  const canScanLabel = withFirstBatch && isLabelOcrAvailable();
  const [labelCameraOpen, setLabelCameraOpen] = useState(scanLabelOnOpen && canScanLabel);
  const [labelScan, setLabelScan] = useState<LabelScanFill | null>(null);
  const [nameCandidates, setNameCandidates] = useState<string[]>([]);
  const [expiryFill, setExpiryFill] = useState<{ key: number; fill: ExpiryFill } | null>(null);
  // 新建时带着扫到的条码进来，并且还没有名称：自动查一次商品名
  const autoLookupCode =
    withFirstBatch &&
    initial.barcode &&
    !initial.name &&
    settings.onlineLookup &&
    isProductBarcode(initial.barcode)
      ? initial.barcode
      : null;
  const [lookup, setLookup] = useState<LookupState>(autoLookupCode ? 'loading' : 'idle');
  const checkLocal = !!onUseExisting;
  // 先查本机：确认过的条码（扫到、输完离开输入框、带进来的）；换了办公点会重查
  const [confirmedCode, setConfirmedCode] = useState(checkLocal ? (initial.barcode ?? '').trim() : '');
  const barcodeRef = useRef(barcode);
  const onUseExistingRef = useRef(onUseExisting);
  // 已经跳去本机那个物品了：不再跳第二次
  const usedExisting = useRef(false);
  // 最近一次入库的价格（改资料时）：改过才保存
  const [lastInDraft, setLastInDraft] = useState<PriceDraft>(() => (lastStockIn ? storedPriceDraft(lastStockIn) : EMPTY_PRICE));
  const [lastInEdited, setLastInEdited] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  // 离开过条码框：之后位数不对也提示（还在输的时候不提示）
  const [barcodeTouched, setBarcodeTouched] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const lookedUp = useRef<string | null>(null);
  // 上一次扫码从商品库带出来的名称、规格：再扫别的条码时，没手动改过的这两项换成新查到的
  const autoFilled = useRef<LookupFields>(EMPTY_LOOKUP_FIELDS);
  const fieldsRef = useRef<LookupFields>({ name, spec });
  useEffect(() => {
    fieldsRef.current = { name, spec };
    barcodeRef.current = barcode;
    onUseExistingRef.current = onUseExisting;
  });

  useEffect(() => {
    listLocations(db).then(setLocations).catch(() => undefined);
  }, [db]);

  /**
   * 查商品库，把结果填进名称、规格（品牌拼进名称）：空着的、还是上一次扫码带出来的换成这次的（这次没查到就清空），
   * 手动填过的不动。只在 await 之后改状态。
   */
  const applyLookup = useCallback(async (code: string) => {
    const info = await lookupBarcode(code);
    if (lookedUp.current !== code) return;
    setLookup(info ? 'found' : 'notfound');
    const next = lookupFieldsOf(info);
    const merged = mergeLookupFields(fieldsRef.current, autoFilled.current, next);
    autoFilled.current = next;
    setName(merged.name);
    setSpec(merged.spec);
  }, []);

  const runLookup = useCallback(
    (code: string) => {
      if (!settings.onlineLookup || !isProductBarcode(code) || lookedUp.current === code) return;
      lookedUp.current = code;
      setLookup('loading');
      applyLookup(code).catch(() => setLookup('notfound'));
    },
    [settings.onlineLookup, applyLookup],
  );

  useEffect(() => {
    // 要先查本机的，查完本机没有再查商品库（见下面）
    if (!autoLookupCode || checkLocal || lookedUp.current === autoLookupCode) return;
    lookedUp.current = autoLookupCode;
    applyLookup(autoLookupCode).catch(() => setLookup('notfound'));
  }, [autoLookupCode, checkLocal, applyLookup]);

  // 先查本机：物品条码、包装条码，只在选的办公点里找；本机有就直接去那个物品（不查商品库）；没有再查商品库
  useEffect(() => {
    if (!checkLocal || !confirmedCode) return;
    let cancelled = false;
    const code = confirmedCode;
    findByBarcode(db, code, officeId)
      .catch(() => null)
      .then((match) => {
        // 查的时候条码框又改了：等改完确认了再查
        if (cancelled || barcodeRef.current.trim() !== code) return;
        if (!match) {
          runLookup(code);
          return;
        }
        if (usedExisting.current) return;
        usedExisting.current = true;
        setLookup('idle');
        onUseExistingRef.current?.(match);
      });
    return () => {
      cancelled = true;
    };
  }, [checkLocal, confirmedCode, officeId, db, runLookup]);

  /** 条码定下来了（扫到、输完）：要先查本机的去查本机，否则直接查商品库；不是商品条码（8–14 位数字）的不查 */
  const confirmBarcode = useCallback(
    (raw: string) => {
      const code = normalizeBarcodeInput(raw);
      if (!isProductBarcode(code)) return;
      if (checkLocal) setConfirmedCode(code);
      else runLookup(code);
    },
    [checkLocal, runLookup],
  );

  // 从扫码页回来时取走扫到的条码
  useFocusEffect(
    useCallback(() => {
      const code = takeScanResult(SCAN_TARGET);
      if (code) {
        setBarcode(code);
        confirmBarcode(code);
      }
      const packScan = takeScanResultWithPrefix(PACK_SCAN_PREFIX);
      if (packScan) {
        const key = Number(packScan.target.slice(PACK_SCAN_PREFIX.length));
        setPackRows((rows) => rows.map((row) => (row.key === key ? { ...row, barcode: packScan.code } : row)));
      }
    }, [confirmBarcode]),
  );

  /** 拍包装识别回来：认出来的填上（名称、规格直接填，日期、保质期填进「这次入库」），不保存，等人核对 */
  function applyLabelScan({ label, dates }: LabelScanResult) {
    setLabelCameraOpen(false);
    // 重拍时：上一次照片填的、没改过的换成这一次的（这次没认出就清空）；手动填的不动
    const replace = (current: string, previous: string | null | undefined, next: string | null) =>
      next ?? (previous && current === previous ? '' : current);
    setName((current) => replace(current, labelScan?.name, label.name));
    setSpec((current) => replace(current, labelScan?.spec, label.spec));
    setNameCandidates(label.nameCandidates);
    const fill = planExpiryFill({
      dates: dates ?? { production: null, expiry: null, confirmed: false },
      shelfLife: label.shelfLife,
      shelfLifeRecognized: !!label.shelfLife,
      dateElsewhere: label.dateElsewhere,
    });
    if (fill) setExpiryFill((current) => ({ key: (current?.key ?? 0) + 1, fill }));
    setLabelScan({
      count: (label.name ? 1 : 0) + (label.spec ? 1 : 0) + (label.shelfLife ? 1 : 0) + (dates?.production || dates?.expiry ? 1 : 0),
      name: label.name,
      spec: label.spec,
      shelfLife: validShelfLife(label.shelfLife),
    });
  }

  function updatePackRow(key: number, patch: Partial<PackRow>) {
    setPackRows((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  const lowStockThreshold = lowStockText.trim() === '' ? null : parseQty(lowStockText);
  const leadDays = leadText.trim() === '' ? null : Number(leadText);
  const qty = parseQty(qtyText);
  const baseUnit = unit.trim() || '件'; // i18n-allow: 存库的值
  const packs: PackUnit[] = packRows.map((row) => ({
    unit: row.unit.trim(),
    size: parseQty(row.sizeText) ?? Number.NaN,
    barcode: normalizeBarcodeInput(row.barcode) || null,
  }));
  const packError = validatePacks(baseUnit, packs);
  // 各个包装的条码框下面显示的提示（规则同物品条码）
  const packBarcodeErrors = new Map(
    packRows.map((row) => [row.key, barcodeFieldError(row.barcode, row.openedBarcode, showErrors || !!row.barcodeTouched)]),
  );
  const usablePacks = packError ? [] : packs;
  const baseQty = qty === null ? null : toBaseQty(qty, entryUnit, baseUnit, usablePacks) ?? qty;
  // 包装规格还在改、选的单位暂时无效时，按最小单位算（和保存时一致）
  const effectiveEntryUnit = usablePacks.some((pack) => pack.unit === entryUnit) ? entryUnit : baseUnit;
  const { price } = derivePrice(priceDraft, qty);

  /** 1 个这种单位等于多少最小单位 */
  function unitSize(entry: string): number {
    return toBaseQty(1, entry, baseUnit, usablePacks) ?? 1;
  }

  function changeEntryUnit(next: string) {
    setPriceDraft((draft) => convertPriceUnit(draft, unitSize(effectiveEntryUnit), unitSize(next)));
    setEntryUnit(next);
  }

  const shelfDraft = { shelfText, shelfUnit };
  const fieldShelfLife: ShelfLife | null = draftShelfLife(shelfDraft);

  const errors = {
    barcode: productBarcodeError(barcode),
    packBarcodes: packRows.some((row) => productBarcodeError(row.barcode)) ? t('stock.barcode.invalid') : null,
    name: name.trim() ? null : t('common.nameRequired'),
    shelfLife: withFirstBatch ? null : shelfLifeError(shelfDraft),
    lowStock: lowStockText.trim() !== '' && lowStockThreshold === null ? t('stock.form.lowStockInvalid') : null,
    lead:
      leadText.trim() !== '' && (!Number.isInteger(leadDays) || (leadDays ?? 0) < 0 || (leadDays ?? 0) > 365)
        ? t('stock.form.leadInvalid')
        : null,
    qty: withFirstBatch && qty === null ? t('stock.form.qtyRequiredZeroOk') : null,
    expiry: withFirstBatch && (qty ?? 0) > 0 ? expiry.error : null,
    packs: packError,
  };
  const hasErrors = Object.values(errors).some(Boolean);

  // 改资料页：打开时各格的值记一份，返回前和现在的比，改过才问「放弃修改？」（改回原样不算）
  const formValues: ProductFormValues = {
    officeId,
    kind,
    barcode,
    name,
    category,
    spec,
    unit,
    location,
    lowStockText,
    leadText,
    note,
    packs: packRows.map((row) => ({ unit: row.unit, sizeText: row.sizeText, barcode: row.barcode })),
    shelfText,
    shelfUnit,
    lastInPrice: lastInDraft,
  };
  const [openedValues] = useState(formValues);
  // 已经决定离开（点了「放弃」、保存成功）：不再拦
  const [left, setLeft] = useState(false);
  // 点了「保存」、正在保存或已保存：这时离开（保存成功后页面自己返回）不问；保存出错时改回 false
  const savingRef = useRef(false);
  const changed = confirmDiscard && !left && productFormChanged(openedValues, formValues);
  usePreventRemove(changed, ({ repeat }) => {
    leaveEditPage(
      savingRef.current,
      () => {
        setLeft(true);
        repeat();
      },
      (title, message, buttons) => Alert.alert(title, message, buttons),
    );
  });

  async function submit() {
    setShowErrors(true);
    setSubmitError(null);
    if (hasErrors) return;
    setSubmitting(true);
    savingRef.current = true;
    try {
      const lastStockInPrice = lastStockIn && lastInEdited ? draftPrice(lastStockIn, recordUnit, lastInDraft) : undefined;
      await onSubmit(
        {
          officeId,
          kind,
          barcode: normalizeBarcodeInput(barcode) || null,
          name,
          category: categoryForKind(kind, category),
          spec,
          unit,
          location,
          lowStockThreshold,
          expiryLeadDays: leadDays,
          note,
          packs,
          // 新建：「这次入库」按「生产日期+保质期」填的，没用这种填法时用拍包装认出的；改资料：「保质期」那一格
          shelfLife: withFirstBatch ? (validShelfLife(expiry.shelfLife) ?? labelScan?.shelfLife ?? null) : fieldShelfLife,
        },
        withFirstBatch && qty && qty > 0 && baseQty
          ? {
              quantity: baseQty,
              expiryDate: expiry.expiry,
              entry: { qty, unit: effectiveEntryUnit },
              price,
              productionDate: expiry.productionDate,
            }
          : null,
        lastStockInPrice,
      );
    } catch (error) {
      savingRef.current = false;
      setSubmitError(error instanceof Error ? errorText(error, currentLanguage()) : t('common.saveFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  const shown = (message: string | null) => (showErrors ? message : null);
  const unitOptions = Array.from(new Set([...DEFAULT_UNITS[kind], unit].filter(Boolean))).map((value) => ({
    value,
    label: unitLabel(value, lang),
  }));

  // 照鸿蒙版 ProductFormPage.ets：最宽 720 居中；分类、办公点在卡片外面，基本信息、包装规格、这次入库、提醒、备注各一张卡片，
  // 卡片里各项之间 16；输入框右边的扫码是浅主色底的圆按钮
  const nameTag = scanTagFor(labelScan, labelScan?.name ?? null, name);
  const specTag = scanTagFor(labelScan, labelScan?.spec ?? null, spec);
  const otherNames = nameCandidates.filter((candidate) => candidate !== name);
  // 入库记录是按当时的最小单位记的：显示用打开表单时的单位
  const recordUnit = initial.unit ?? '件'; // i18n-allow: 存库的值

  return (
    <Screen contentStyle={formStyles.page}>
      {labelScan ? (
        // 拍包装识别填过了：照效果图，浅蓝一条，说明标了「识别」的是认出来的，可以重拍
        <View style={formStyles.scanBanner}>
          <Ionicons name="document-text-outline" size={28} color={colors.info} />
          <View style={formStyles.scanBannerText}>
            <Text style={formStyles.scanBannerTitle}>
              {labelScan.count ? t('stock.labelScan.filled', { count: labelScan.count }) : t('stock.labelScan.filledNone')}
            </Text>
            <Text style={formStyles.scanBannerSub}>{t('stock.labelScan.bannerSub')}</Text>
          </View>
          <Button title={t('stock.camera.retake')} icon="camera-outline" variant="secondary" compact onPress={() => setLabelCameraOpen(true)} />
        </View>
      ) : canScanLabel ? (
        // 新增物品时常驻的入口：扫码进来、手动添加、有没有条码都能拍
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('stock.labelScan.entryTitle')}
          onPress={() => setLabelCameraOpen(true)}
          style={({ pressed }) => [formStyles.scanBanner, formStyles.scanEntryBanner, pressed && formStyles.pressed]}
        >
          <Ionicons name="camera-outline" size={28} color={colors.accent} />
          <View style={formStyles.scanBannerText}>
            <Text style={[formStyles.scanBannerTitle, formStyles.scanEntryTitle]}>{t('stock.labelScan.entryTitle')}</Text>
            <Text style={formStyles.scanBannerSub}>{t('stock.labelScan.entrySub')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.accent} />
        </Pressable>
      ) : null}
      <Segmented
        options={[
          { value: 'food', label: KIND_LABEL.food },
          { value: 'daily', label: KIND_LABEL.daily },
        ]}
        value={kind}
        onChange={(next) => {
          setKind(next);
          // 分类食品、日用品各一套：选过的不属于新的那类就清空（「其他」两边都有，留着）
          setCategory((current) => categoryForKind(next, current));
        }}
      />
      <OfficeChooser value={officeId} onChange={setOfficeId} />

      <Card style={formStyles.card}>
        <Field
          label={t('common.fields.barcode')}
          value={barcode}
          onChangeText={(value) => {
            // 只能是数字：空格（印刷时隔开写的）输入时就去掉
            setBarcode(normalizeBarcodeInput(value));
            setLookup('idle');
          }}
          // 离开输入框、按回车（扫码枪扫完会带回车）时查本机、商品库。网页版不支持 onEndEditing，所以用这两个
          onBlur={() => {
            setBarcodeTouched(true);
            confirmBarcode(barcode);
          }}
          onSubmitEditing={() => {
            setBarcodeTouched(true);
            confirmBarcode(barcode);
          }}
          placeholder={t('stock.form.barcodePlaceholder')}
          keyboardType="number-pad"
          error={barcodeFieldError(barcode, initial.barcode, showErrors || barcodeTouched)}
          right={
            <CircleIconButton
              icon="barcode-outline"
              label={t('stock.form.scanBarcode')}
              tone="accent"
              size={44}
              // mode=product：扫到的不是商品条码（二维码、带字母的码）不填进来
              onPress={() => router.push({ pathname: '/scan', params: { target: SCAN_TARGET, mode: 'product' } })}
            />
          }
        />
        {/* 拍包装识别填过以后，商品库没查到的那句不再显示（上面横幅已经说了从照片填了什么） */}
        {lookup !== 'idle' && !(labelScan && lookup === 'notfound') ? (
          <Text style={[formStyles.lookup, lookup === 'found' && { color: colors.ok }]}>
            {lookup === 'loading'
              ? t('stock.lookup.loading')
              : lookup === 'found'
                ? t('stock.lookup.found')
                : canScanLabel
                  ? t('stock.lookup.notFoundScan')
                  : t('stock.lookup.notFound')}
          </Text>
        ) : null}
        <Field
          label={t('common.fields.name')}
          required
          value={name}
          onChangeText={setName}
          placeholder={t('stock.form.namePlaceholder')}
          error={shown(errors.name)}
          tag={nameTag}
        />
        {otherNames.length ? (
          <View style={formStyles.candidates}>
            <Text style={formStyles.candidatesLabel}>{t('stock.form.nameCandidates')}</Text>
            {otherNames.map((candidate) => (
              <Pressable
                key={candidate}
                accessibilityRole="button"
                accessibilityLabel={t('stock.form.useCandidate', { name: candidate })}
                onPress={() => setName(candidate)}
                style={({ pressed }) => [formStyles.candidate, pressed && formStyles.pressed]}
              >
                <Text style={formStyles.candidateText}>{candidate}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={formStyles.group}>
          <Label>{t('stock.form.categoryLabel')}</Label>
          <ChoiceChips
            options={CATEGORIES[kind].map((value) => ({ value, label: categoryLabel(value, lang) }))}
            value={category}
            onChange={(value) => setCategory((current) => (current === value ? null : value))}
          />
        </View>
        {/* 一件东西本身的规格；整箱几瓶在下面「包装规格」里设 */}
        <Field label={t('common.fields.spec')} value={spec} onChangeText={setSpec} placeholder={t('stock.form.specPlaceholder')} tag={specTag} />
        {/* 只在改资料时有：填了以后入库默认按「生产日期+保质期」算到期日（标「按资料」）。新建时在下面「这次入库」里填 */}
        {!withFirstBatch ? (
          <View style={formStyles.group}>
            <NumberField
              label={t('common.fields.shelfLife')}
              value={shelfText}
              onChangeText={setShelfText}
              placeholder={t('common.optional')}
              min={1}
              max={9999}
              buttons={false}
              hint={t('stock.form.shelfLifeHint')}
              error={shown(errors.shelfLife)}
            />
            <ChoiceChips
              options={[
                { value: 'day' as ShelfLifeUnit, label: t('stock.shelfLifeUnit.day') },
                { value: 'month' as ShelfLifeUnit, label: t('stock.shelfLifeUnit.month') },
                { value: 'year' as ShelfLifeUnit, label: t('stock.shelfLifeUnit.year') },
              ]}
              value={shelfUnit}
              onChange={setShelfUnit}
            />
          </View>
        ) : null}
        <View style={formStyles.group}>
          <Label>{t('stock.form.baseUnitLabel')}</Label>
          <ChoiceChips options={unitOptions} value={unit} onChange={setUnit} />
          {/* 选的是内置单位时框里写这种语言的叫法；人改了框里的字就存改的字 */}
          <Field value={unitLabel(unit, lang)} onChangeText={setUnit} placeholder={t('stock.form.otherUnit')} maxLength={6} />
        </View>
        <View style={formStyles.group}>
          <Field
            label={t('common.fields.location')}
            value={location}
            onChangeText={setLocation}
            placeholder={t('stock.form.locationPlaceholder')}
          />
          {locations.length ? (
            <ChoiceChips
              options={locations.map((value) => ({ value, label: value }))}
              value={location}
              onChange={setLocation}
            />
          ) : null}
        </View>
      </Card>

      <SectionTitle title={t('stock.form.packsSection')} />
      <Card style={formStyles.card}>
        <Text style={formStyles.hint}>{t('stock.packs.hint', { baseUnit: unitLabel(baseUnit, lang) })}</Text>
        {packRows.map((row) => (
          <View key={row.key} style={formStyles.packRow}>
            <View style={formStyles.packLine}>
              <Text style={formStyles.packText}>1</Text>
              <View style={formStyles.packUnit}>
                <Field
                  value={unitLabel(row.unit, lang)}
                  onChangeText={(value) => updatePackRow(row.key, { unit: value })}
                  placeholder={t('stock.packs.unitPlaceholder')}
                  maxLength={6}
                  style={formStyles.packInput}
                />
              </View>
              <Text style={formStyles.packText}>=</Text>
              <View style={formStyles.packSize}>
                <NumberField
                  value={row.sizeText}
                  onChangeText={(value) => updatePackRow(row.key, { sizeText: value })}
                  placeholder="24"
                  decimals={2}
                  buttons={false}
                  accessibilityLabel={t('stock.packs.sizeA11y', {
                    unit: row.unit ? unitLabel(row.unit, lang) : t('stock.packs.packWord'),
                    baseUnit: unitLabel(baseUnit, lang),
                  })}
                  inputStyle={formStyles.packInput}
                />
              </View>
              <Text style={formStyles.packText}>{unitLabel(baseUnit, lang)}</Text>
              <CircleIconButton
                icon="trash-outline"
                label={t('stock.packs.remove')}
                tone="plain"
                color={colors.danger}
                onPress={() => setPackRows((rows) => rows.filter((candidate) => candidate.key !== row.key))}
              />
            </View>
            <Field
              value={row.barcode}
              onChangeText={(value) => updatePackRow(row.key, { barcode: normalizeBarcodeInput(value) })}
              onBlur={() => updatePackRow(row.key, { barcodeTouched: true })}
              placeholder={row.unit ? t('stock.packs.barcodePlaceholder', { unit: unitLabel(row.unit, lang) }) : t('stock.packs.barcodePlaceholderAny')}
              keyboardType="number-pad"
              style={[formStyles.packInput, packBarcodeErrors.get(row.key) ? formStyles.packInputError : null]}
              error={packBarcodeErrors.get(row.key)}
              right={
                <CircleIconButton
                  icon="barcode-outline"
                  label={t('stock.packs.scanBarcode')}
                  tone="accent"
                  size={44}
                  onPress={() =>
                    router.push({ pathname: '/scan', params: { target: `${PACK_SCAN_PREFIX}${row.key}`, mode: 'product' } })
                  }
                />
              }
            />
          </View>
        ))}
        {packRows.length === 0 ? null : shown(errors.packs) ? <Text style={formStyles.error}>{errors.packs}</Text> : null}
        <View style={formStyles.packAdd}>
          {PACK_SUGGESTIONS.filter((value) => value !== baseUnit && !packRows.some((row) => row.unit === value))
            .slice(0, 3)
            .map((value) => (
              <Button
                key={value}
                title={t('stock.packs.addPack', { unit: unitLabel(value, lang) })}
                compact
                variant="secondary"
                onPress={() => setPackRows((rows) => [...rows, { key: ++packRowKey, unit: value, sizeText: '', barcode: '' }])}
              />
            ))}
          <Button
            title={t('stock.packs.addOther')}
            compact
            variant="ghost"
            onPress={() => setPackRows((rows) => [...rows, { key: ++packRowKey, unit: '', sizeText: '', barcode: '' }])}
          />
        </View>
      </Card>

      {!withFirstBatch && lastStockIn ? (
        <>
          <SectionTitle title={t('stock.form.lastStockInPrice')} />
          <Card style={formStyles.card}>
            <StockInPriceFields
              record={lastStockIn}
              baseUnit={recordUnit}
              draft={lastInDraft}
              onChange={(draft) => {
                setLastInDraft(draft);
                setLastInEdited(true);
              }}
            />
          </Card>
        </>
      ) : null}

      {withFirstBatch ? (
        <>
          <SectionTitle title={t('stock.form.thisStockIn')} />
          <Card style={formStyles.card}>
            <UnitQtyField
              label={t('common.fields.quantity')}
              baseUnit={baseUnit}
              packs={usablePacks}
              qtyText={qtyText}
              onQtyText={setQtyText}
              unit={entryUnit}
              onUnit={changeEntryUnit}
              error={shown(errors.qty)}
            />
            <PriceFields draft={priceDraft} onChange={setPriceDraft} qty={qty} unit={effectiveEntryUnit} />
            {/* 拍包装认出的日期、保质期按照片填 */}
            <ExpiryInput
              key={`${kind}-${expiryFill?.key ?? 0}`}
              initialMode={kind === 'food' ? 'date' : 'none'}
              fill={expiryFill?.fill ?? null}
              allowNone
              onChange={setExpiry}
            />
            {shown(errors.expiry) ? <Text style={formStyles.error}>{errors.expiry}</Text> : null}
          </Card>
        </>
      ) : null}

      <SectionTitle title={t('common.reminders')} />
      <Card style={formStyles.card}>
        <NumberField
          label={t('stock.labelWithUnit', { label: t('common.fields.lowStockThreshold'), unit: unitLabel(baseUnit, lang) })}
          value={lowStockText}
          onChangeText={setLowStockText}
          decimals={2}
          suffix={unitLabel(baseUnit, lang)}
          placeholder={t('stock.form.lowStockPlaceholder')}
          hint={
            usablePacks.length
              ? t('stock.form.lowStockHintPack', {
                  baseUnit: unitLabel(baseUnit, lang),
                  packUnit: unitLabel(usablePacks[0].unit, lang),
                  size: displayQty(usablePacks[0].size, lang),
                })
              : t('stock.form.lowStockHint')
          }
          error={shown(errors.lowStock)}
        />
        <NumberField
          label={t('stock.form.leadLabel')}
          value={leadText}
          onChangeText={setLeadText}
          max={365}
          suffix={t('stock.form.daysSuffix')}
          placeholder={t('stock.form.leadDefault', { days: settings.expiryLeadDays })}
          hint={t('stock.form.leadHint')}
          error={shown(errors.lead)}
        />
      </Card>

      <Card style={formStyles.card}>
        <Field
          label={t('common.fields.note')}
          value={note}
          onChangeText={setNote}
          placeholder={t('common.optional')}
          multiline
          style={formStyles.noteInput}
        />
      </Card>

      {submitError ? <Text style={formStyles.error}>{submitError}</Text> : null}
      <Button title={submitLabel} onPress={submit} loading={submitting} />
      {labelCameraOpen ? (
        <LabelCamera mode="label" onDone={applyLabelScan} onClose={() => setLabelCameraOpen(false)} />
      ) : null}
    </Screen>
  );
}

const useFormStyles = makeStyles((colors) => ({
  page: { width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
  card: { gap: 16 },
  group: { gap: 8 },
  lookup: { fontSize: font.small, color: colors.muted },
  error: { fontSize: font.small, color: colors.danger },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
  // 一个包装规格一块浅灰底，里面的输入框是白底（不然和底色分不出来）
  packRow: {
    gap: 8,
    padding: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSunken,
  },
  packLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  packText: { fontSize: font.body, color: colors.ink, fontWeight: '500' },
  packUnit: { width: 72 },
  packSize: { flex: 1, minWidth: 0 },
  packInput: { backgroundColor: colors.surface, borderColor: colors.surface },
  // 包装条码不合规：白底输入框也要描红（上面那条把边框颜色盖成了白色）
  packInputError: { borderColor: colors.danger },
  packAdd: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  noteInput: { minHeight: 88, textAlignVertical: 'top' },
  // 拍包装识别：入口在页面最上面（浅主色），识别完换成浅蓝一条
  // 入口（操作）用 App 主色；识别后的横幅、「识别」标记用蓝色，专门表示「机器认出来的，请核对」
  scanEntryBanner: { backgroundColor: colors.accentSoft },
  scanEntryTitle: { color: colors.accent },
  scanBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.lg,
    backgroundColor: colors.infoSoft,
  },
  scanBannerText: { flex: 1, gap: 2 },
  scanBannerTitle: { fontSize: font.body, fontWeight: '600', color: colors.info },
  scanBannerSub: { fontSize: font.small, color: colors.muted, lineHeight: 18 },
  candidates: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: -8 },
  candidatesLabel: { fontSize: font.small, color: colors.muted },
  candidate: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.surfaceSunken },
  candidateText: { fontSize: font.small, color: colors.ink },
  pressed: { opacity: 0.6 },
}));
