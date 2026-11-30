import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Text } from './Text';

import { isLabelOcrAvailable } from '../../modules/label-ocr';
import { formatDate, todayStr, type ShelfLife, type ShelfLifeUnit } from '../lib/dates';
import { expiryValueOf, keptProductionDate, keptProductionLabel, type ExpiryMode, type ExpiryValue } from '../lib/expiryValue';
import type { DateRole } from '../lib/labelParse';
import { planExpiryFill, type ExpiryFill } from '../lib/labelScan';
import { sameAsLastLabel } from '../lib/stockInDefaults';
import { makeStyles } from '../hooks/useTheme';
import { font, radius } from '../theme';
import { DateField } from './DateField';
import { LabelCamera, type DateScanResult } from './LabelCamera';
import { NumberField } from './NumberField';
import { Button, ChoiceChips, ScanTagChip, Segmented } from './ui';

// 要保存的值怎么算在 lib/expiryValue.ts（ExpiryValue 的说明也在那里）
export type { ExpiryMode, ExpiryValue };

type Tags = ExpiryFill['tags'];

/**
 * 过期日期的三种填法：直接选到期日 / 按包装上的「生产日期 + 保质期」算 / 不记录。
 * 计算结果通过 onChange 往上报。
 *
 * 拍照识别（手机上能用时）：日期格子右边有「拍日期」，拍喷码认出日期直接填；能分清生产日期、到期日的分好，
 * 和保质期对上了提示一下。认出来的格子浅蓝底、标「识别」，改过就不再标。
 * 拍包装识别出的结果由上层通过 fill 传进来（换 key 重新挂载时用作初始值）。
 * 按「选到期日」填、照片里又认出了生产日期时，到期日下面多一行「生产日期 9月30日」（标「识别」，右边「不记」）：
 * 这个生产日期记在入库记录上，点「不记」就不记、这一行消失；改到期日不影响它，切到「生产日期+保质期」时生产日期那格就是这天。
 * 手动选的日期不出这一行。保质期不拿两个日期相减去猜。
 *
 * 「同上次」：这个物品上次入库记了生产日期（lastProductionDate）时，生产日期下面有个小按钮「同上次：某年某月某日」，
 * 点一下填成那天、标「按上次」，到期日照常按保质期算；人再改日期标记就没了。生产日期已经是那天时不出按钮。
 */
export function ExpiryInput({
  initialMode,
  initialExpiry = null,
  initialProductionDate,
  initialShelfLife = null,
  shelfLifeHint,
  fill = null,
  lastProductionDate = null,
  allowNone,
  onChange,
  onEdit,
}: {
  initialMode: ExpiryMode;
  initialExpiry?: string | null;
  /** 生产日期的初始值；不给就是今天 */
  initialProductionDate?: string | null;
  /** 保质期的初始值（商品资料里的）；不给就是 12 个月 */
  initialShelfLife?: ShelfLife | null;
  /** 保质期下面的一句说明，例如「按商品资料填好了」 */
  shelfLifeHint?: string | null;
  /** 拍包装识别出来的：填法、日期、保质期和哪几格标「识别」 */
  fill?: ExpiryFill | null;
  /** 这个物品上次入库填的生产日期（见 lib/stockInDefaults.ts 的 lastProductionDate）；没有就不出「同上次」 */
  lastProductionDate?: string | null;
  allowNone: boolean;
  onChange: (value: ExpiryValue) => void;
  /** 人动过这几格时调（换填法、选日期、填保质期、拍日期、点「同上次」「不记」）；打开时的初始值、fill 填的不算 */
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const expiryStyles = useExpiryStyles();
  const [mode, setMode] = useState<ExpiryMode>(fill?.mode ?? initialMode);
  const [expiry, setExpiry] = useState<string | null>(fill ? fill.expiry : initialExpiry);
  const [productionDate, setProductionDate] = useState<string | null>(
    fill ? fill.productionDate : initialProductionDate === undefined ? todayStr() : initialProductionDate,
  );
  const startShelf = fill ? fill.shelfLife : initialShelfLife;
  const [shelfAmount, setShelfAmount] = useState(fill && !fill.shelfLife ? '' : String(startShelf?.amount ?? 12));
  const [shelfUnit, setShelfUnit] = useState<ShelfLifeUnit>(startShelf?.unit ?? 'month');
  // 「选到期日」填法下也记生产日期（拍照认出了生产日期时打开，点「不记」关掉）
  const [keepProductionDate, setKeepProductionDate] = useState(!!fill?.productionDate);
  const [tags, setTags] = useState<Tags>(fill?.tags ?? {});
  const [note, setNote] = useState<string | null>(fill?.note ?? null);
  const [shelfEdited, setShelfEdited] = useState(false);
  const [scanTarget, setScanTarget] = useState<DateRole | null>(null);
  const canScan = isLabelOcrAvailable();

  const amount = Number(shelfAmount);
  const shelfValid = shelfAmount.trim() !== '' && Number.isInteger(amount) && amount > 0;
  // 保质期是真知道的（商品资料里的、照片认出的、人填过的），不是默认的 12 个月：拍日期时拿它和喷码上的日期互相印证
  const shelfKnown = !!initialShelfLife || !!fill?.shelfLife || shelfEdited;
  const knownShelfLife: ShelfLife | null = shelfKnown && shelfValid ? { amount, unit: shelfUnit } : null;
  const draft = { mode, expiry, productionDate, keepProductionDate, shelfAmountText: shelfAmount, shelfUnit };
  const result: ExpiryValue = expiryValueOf(draft);
  const kept = keptProductionDate(draft);
  const sameAsLast = sameAsLastLabel(lastProductionDate, productionDate);

  useEffect(() => {
    onChange(result);
    // 只在算出来的结果变化时上报
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.expiry, result.error, result.shelfLife?.amount, result.shelfLife?.unit, result.productionDate]);

  function untag(field: keyof Tags) {
    onEdit?.();
    setTags((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setNote(null);
  }

  /** 点「同上次」：生产日期填成上次入库那天，标「按上次」；别的格子的标记不动 */
  function applyLastProductionDate() {
    if (!lastProductionDate) return;
    onEdit?.();
    setProductionDate(lastProductionDate);
    setTags((current) => ({ ...current, productionDate: 'last' }));
    setNote(null);
  }

  /** 拍日期回来：按认出的日期填，能分清的分好 */
  function applyDateScan(scan: DateScanResult) {
    setScanTarget(null);
    const plan = planExpiryFill({ dates: scan, shelfLife: knownShelfLife, shelfLifeRecognized: false, dateElsewhere: null });
    if (!plan) return;
    onEdit?.();
    setMode(plan.mode);
    if (plan.mode === 'date') setExpiry(plan.expiry);
    // 认出了生产日期：两种填法共用这一格；「选到期日」时也记下（到期日下面那一行），没认出来时这一行去掉
    if (plan.mode === 'shelf' || plan.productionDate) setProductionDate(plan.productionDate);
    setKeepProductionDate(!!plan.productionDate);
    // 不知道保质期（只是默认的 12 个月）：清空让人照包装填，免得按生产日期算错到期日
    if (!knownShelfLife && (plan.mode === 'shelf' || plan.productionDate)) setShelfAmount('');
    const nextTags: Tags = { ...tags };
    // 保质期还是商品资料里的（标「按资料」）就留着标；别的标记按这次拍的重来
    if (nextTags.shelfLife !== 'saved') delete nextTags.shelfLife;
    if (plan.tags.expiry) nextTags.expiry = plan.tags.expiry;
    if (plan.tags.productionDate) nextTags.productionDate = plan.tags.productionDate;
    if (plan.tags.shelfLife === 'missing') nextTags.shelfLife = 'missing';
    setTags(nextTags);
    setNote(plan.note);
  }

  const modeOptions: { value: ExpiryMode; label: string }[] = [
    { value: 'date', label: t('stock.expiryInput.modeDate') },
    { value: 'shelf', label: t('stock.expiryInput.modeShelf') },
  ];
  if (allowNone) modeOptions.push({ value: 'none', label: t('stock.expiryInput.modeNone') });

  const scanButton = (target: DateRole) =>
    canScan ? (
      <Button
        title={t('stock.expiryInput.scanDate')}
        icon="camera-outline"
        variant="secondary"
        compact
        style={expiryStyles.scanButton}
        onPress={() => setScanTarget(target)}
      />
    ) : null;

  return (
    <View style={expiryStyles.wrap}>
      <Segmented
        options={modeOptions}
        value={mode}
        onChange={(next) => {
          onEdit?.();
          setMode(next);
        }}
      />
      {mode === 'date' ? (
        <DateField
          label={t('common.fields.expiryDate')}
          value={expiry}
          onChange={(value) => {
            setExpiry(value);
            untag('expiry');
          }}
          required
          tag={tags.expiry}
          right={scanButton('expiry')}
        />
      ) : null}
      {kept ? (
        <View style={expiryStyles.keptRow}>
          <Text style={expiryStyles.keptText}>{keptProductionLabel(kept)}</Text>
          {tags.productionDate ? <ScanTagChip tag={tags.productionDate} /> : null}
          <View style={expiryStyles.keptSpacer} />
          <Button
            title={t('stock.expiryInput.dropProduction')}
            variant="ghost"
            compact
            onPress={() => {
              onEdit?.();
              setKeepProductionDate(false);
            }}
          />
        </View>
      ) : null}
      {mode === 'shelf' ? (
        <View style={expiryStyles.wrap}>
          <DateField
            label={t('common.fields.productionDate')}
            value={productionDate}
            onChange={(value) => {
              setProductionDate(value);
              untag('productionDate');
            }}
            required
            tag={tags.productionDate}
            right={scanButton('production')}
          />
          {sameAsLast ? (
            <Button
              title={sameAsLast}
              icon="time-outline"
              variant="secondary"
              compact
              style={expiryStyles.sameAsLast}
              onPress={applyLastProductionDate}
            />
          ) : null}
          <NumberField
            label={t('common.fields.shelfLife')}
            required
            value={shelfAmount}
            onChangeText={(value) => {
              setShelfAmount(value);
              setShelfEdited(true);
              untag('shelfLife');
            }}
            min={1}
            max={9999}
            tag={tags.shelfLife}
          />
          <ChoiceChips
            options={[
              { value: 'day', label: t('stock.shelfLifeUnit.day') },
              { value: 'month', label: t('stock.shelfLifeUnit.month') },
              { value: 'year', label: t('stock.shelfLifeUnit.year') },
            ]}
            value={shelfUnit}
            onChange={(value) => {
              setShelfUnit(value);
              setShelfEdited(true);
              untag('shelfLife');
            }}
          />
          {shelfLifeHint && !shelfEdited ? <Text style={expiryStyles.note}>{shelfLifeHint}</Text> : null}
          {result.expiry ? (
            <Text style={expiryStyles.computed}>
              {t('stock.expiryInput.computed')}
              <Text style={expiryStyles.computedDate}>{formatDate(result.expiry)}</Text>
            </Text>
          ) : null}
        </View>
      ) : null}
      {note ? <Text style={note.startsWith('✓') ? expiryStyles.confirmed : expiryStyles.scanNote}>{note}</Text> : null}
      {mode === 'none' ? <Text style={expiryStyles.note}>{t('stock.expiryInput.noneHint')}</Text> : null}
      {scanTarget ? (
        <LabelCamera
          mode="date"
          target={scanTarget}
          shelfLife={knownShelfLife}
          onDone={applyDateScan}
          onClose={() => setScanTarget(null)}
        />
      ) : null}
    </View>
  );
}

// 照鸿蒙版 StockInputs.ets 的 ExpiryInput：分段选填法，下面的日期、保质期上下排，间隔 12
const useExpiryStyles = makeStyles((colors) => ({
  // 「拍日期」和旁边的日期框一样高、一样的圆角，排在一起是一个整体
  scanButton: { alignSelf: 'stretch', minHeight: 44, borderRadius: radius.sm },
  wrap: { gap: 12 },
  // 「同上次」：贴着生产日期那一格的小按钮，靠左、不占满一行
  sameAsLast: { alignSelf: 'flex-start', marginTop: -4 },
  // 「选到期日」时拍照认出的生产日期：贴着到期日那一格的一行小字，右边「不记」
  keptRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: -4 },
  keptText: { fontSize: font.small, color: colors.muted },
  keptSpacer: { flex: 1 },
  computed: { fontSize: font.small, color: colors.muted },
  computedDate: { color: colors.accent, fontWeight: '700' },
  note: { fontSize: font.small, color: colors.faint },
  confirmed: { fontSize: font.small, color: colors.ok, fontWeight: '600' },
  scanNote: { fontSize: font.small, color: colors.warn, lineHeight: 18 },
}));
