import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, TextInput, View, type StyleProp, type TextStyle } from 'react-native';
import { Text } from './Text';

import { formatNumber } from '../i18n/format';
import { useFormat } from '../i18n/locale';
import type { ScanTag } from '../lib/labelScan';
import {
  HOLD_START_MS,
  holdRepeatInterval,
  parseNumberText,
  sanitizeNumberText,
  stepNumberText,
  stepNumberTextOrNull,
} from '../lib/number';
import { makeStyles, useColors } from '../hooks/useTheme';
import { font, radius } from '../theme';
import { Label, recognizedInputStyle } from './ui';

type NumberFieldProps = {
  label?: string;
  required?: boolean;
  /** 输入框里的文字（可以是空串） */
  value: string;
  onChangeText: (text: string) => void;
  /** 允许几位小数，0 = 只能整数 */
  decimals?: number;
  min?: number;
  max?: number;
  step?: number;
  /** 输入框右边的单位，如「件」「天」 */
  suffix?: string;
  placeholder?: string;
  hint?: string | null;
  error?: string | null;
  /** 是否显示 − / + 按钮；很窄的地方可以关掉 */
  buttons?: boolean;
  autoFocus?: boolean;
  accessibilityLabel?: string;
  onBlur?: () => void;
  /** 输入框自己的样式，叠在默认样式后面（比如放在浅灰底上时改成白底）；不传就是默认的浅灰底 */
  inputStyle?: StyleProp<TextStyle>;
  /** 不能改：输入框和 − / + 都不能点 */
  disabled?: boolean;
  /** 拍照识别填的：recognized 时浅蓝底，标签后面标「识别」；missing 标「没认出来」 */
  tag?: ScanTag | null;
  /**
   * 盘点填数量用的 − / +：浅绿底的圆形大按钮，和输入框一样高；符号用两条线画（不用文字，任何字号下都在圆的正中）；
   * 按住不放连续加减、越按越快；每加减一下轻震一下。还没填时 − 变灰，+ 从 1 开始。
   */
  countButtons?: boolean;
  /** 输入框（和它的错误、说明）下面再放的一行，比如盘点的「账面 24 瓶　填入 24」 */
  footer?: ReactNode;
};

/** 数字输入框：左右是 − / + 按钮，中间可以直接输入，只接受数字（和小数点）。 */
export function NumberField({
  label,
  required,
  value,
  onChangeText,
  decimals = 0,
  min = 0,
  max = 999999,
  step = 1,
  suffix,
  placeholder,
  hint,
  error,
  buttons = true,
  autoFocus,
  accessibilityLabel,
  onBlur,
  inputStyle,
  disabled = false,
  tag,
  countButtons = false,
  footer,
}: NumberFieldProps) {
  const { t } = useTranslation();
  const colors = useColors();
  const numberStyles = useNumberStyles();
  const current = parseNumberText(value);
  const decreaseLabel = label ? t('common.number.decreaseLabeled', { label }) : t('common.number.decrease');
  const increaseLabel = label ? t('common.number.increaseLabeled', { label }) : t('common.number.increase');
  const atMin = current !== null && current <= min;
  const atMax = current !== null && current >= max;
  const options = { min, max, decimals };
  // 按住连续加减时，下一下要在刚加减完的数上接着算（外层还没重画、value 还是旧的）
  const latestValue = useRef(value);
  useEffect(() => {
    latestValue.current = value;
  }, [value]);

  /** 盘点的 − / + 加减一下；加减不动（到 0、到上限、还没填时按 −）返回 false，连续加减就停下 */
  function countStep(delta: number): boolean {
    const next = stepNumberTextOrNull(latestValue.current, delta, options);
    if (next === null) return false;
    latestValue.current = next;
    onChangeText(next);
    Haptics.selectionAsync().catch(() => undefined);
    return true;
  }

  return (
    <View style={numberStyles.field}>
      {label ? (
        <Label required={required} tag={tag}>
          {label}
        </Label>
      ) : null}
      <View style={numberStyles.row}>
        {countButtons ? (
          <CountStepButton
            sign={-1}
            label={decreaseLabel}
            disabled={disabled || atMin || current === null}
            onStep={() => countStep(-step)}
          />
        ) : buttons ? (
          <StepButton
            icon="remove"
            label={decreaseLabel}
            disabled={disabled || atMin || current === null}
            onPress={() => onChangeText(stepNumberText(value, -step, options))}
          />
        ) : null}
        <TextInput
          value={value}
          onChangeText={(text) => onChangeText(sanitizeNumberText(text, decimals))}
          editable={!disabled}
          keyboardType={decimals > 0 ? 'decimal-pad' : 'number-pad'}
          inputMode={decimals > 0 ? 'decimal' : 'numeric'}
          placeholder={placeholder}
          placeholderTextColor={colors.faint}
          autoFocus={autoFocus}
          accessibilityLabel={accessibilityLabel ?? label}
          selectTextOnFocus
          onBlur={onBlur}
          style={[
            numberStyles.input,
            (buttons || countButtons) && numberStyles.inputCentered,
            tag === 'recognized' ? recognizedInputStyle(colors) : null,
            inputStyle,
            error ? numberStyles.inputError : null,
          ]}
        />
        {countButtons ? (
          <CountStepButton
            sign={1}
            label={increaseLabel}
            disabled={disabled || atMax}
            onStep={() => countStep(step)}
          />
        ) : buttons ? (
          <StepButton
            icon="add"
            label={increaseLabel}
            disabled={disabled || atMax}
            onPress={() => onChangeText(stepNumberText(value, step, options))}
          />
        ) : null}
        {suffix ? <Text style={numberStyles.suffix}>{suffix}</Text> : null}
      </View>
      {error ? (
        <Text style={numberStyles.error}>{error}</Text>
      ) : hint ? (
        <Text style={numberStyles.hint}>{hint}</Text>
      ) : null}
      {footer}
    </View>
  );
}

function StepButton({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: 'add' | 'remove';
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  const numberStyles = useNumberStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        numberStyles.stepButton,
        pressed && numberStyles.stepPressed,
        disabled && numberStyles.stepDisabled,
      ]}
    >
      <Ionicons name={icon} size={20} color={disabled ? colors.faint : colors.accent} />
    </Pressable>
  );
}

/**
 * 盘点用的 − / + 圆形按钮。点一下加减 1；按住 HOLD_START_MS 后开始连续加减，间隔越来越短（holdRepeatInterval），
 * 松手、手指滑开（开始滚动）或加减不动了就停。onStep 返回 false 表示加减不动了。
 */
function CountStepButton({
  sign,
  label,
  disabled,
  onStep,
}: {
  sign: 1 | -1;
  label: string;
  disabled: boolean;
  onStep: () => boolean;
}) {
  const numberStyles = useNumberStyles();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestOnStep = useRef(onStep);
  useEffect(() => {
    latestOnStep.current = onStep;
  }, [onStep]);

  function stopRepeat() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  function repeat(repeats: number) {
    if (!latestOnStep.current()) {
      stopRepeat();
      return;
    }
    timer.current = setTimeout(() => repeat(repeats + 1), holdRepeatInterval(repeats));
  }

  // 面板关了、这一行没了：别留着定时器接着加
  useEffect(() => stopRepeat, []);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onStep()}
      onLongPress={() => {
        stopRepeat();
        repeat(0);
      }}
      delayLongPress={HOLD_START_MS}
      onPressOut={stopRepeat}
      hitSlop={4}
      style={({ pressed }) => [
        numberStyles.countButton,
        pressed && numberStyles.countPressed,
        disabled && numberStyles.countDisabled,
      ]}
    >
      {/* 符号用两条线画：横线、竖线都按自己的尺寸在同一个方块里居中，不受字体基线、系统字号影响 */}
      <View style={numberStyles.countSign} pointerEvents="none">
        <View style={[numberStyles.countBarH, disabled && numberStyles.countBarDisabled]} />
        {sign > 0 ? <View style={[numberStyles.countBarV, disabled && numberStyles.countBarDisabled]} /> : null}
      </View>
    </Pressable>
  );
}

/**
 * 整数版，值是 number | null：输入合法（在范围内）时回调这个数；清空或超出范围时回调 null，
 * 由外层显示错误、不让保存，避免悄悄用上一个值。外层把值改成别的数时，输入框跟着变。
 */
export function IntegerField({
  value,
  onChange,
  min = 0,
  max = 999999,
  error,
  ...rest
}: Omit<NumberFieldProps, 'value' | 'onChangeText' | 'decimals' | 'min' | 'max'> & {
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
}) {
  const { t } = useTranslation();
  const { lang } = useFormat();
  const [text, setText] = useState(value === null ? '' : String(value));
  const [lastValue, setLastValue] = useState(value);
  // 外部改了值（比如重置）时同步输入框；外部变成 null 是我们自己报的，不动输入框
  if (value !== lastValue) {
    setLastValue(value);
    if (value !== null && parseNumberText(text) !== value) setText(String(value));
  }
  const parsed = parseNumberText(text);
  const outOfRange = parsed !== null && (parsed < min || parsed > max);

  return (
    <NumberField
      {...rest}
      value={text}
      decimals={0}
      min={min}
      max={max}
      error={outOfRange ? t('common.number.range', { min: formatNumber(min, lang), max: formatNumber(max, lang) }) : error}
      onChangeText={(next) => {
        setText(next);
        const number = parseNumberText(next);
        onChange(number !== null && number >= min && number <= max ? number : null);
      }}
    />
  );
}

/** 盘点 − / + 里符号的边长、线的粗细（dp） */
const COUNT_SIGN = 18;
const COUNT_BAR = 3;

// 照鸿蒙版 FormFields.ets 的 NumberField：输入框浅灰底不描边（出错描红边），两边是浅灰底的圆形 − / + 按钮
const useNumberStyles = makeStyles((colors) => ({
  field: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.surfaceSunken,
    backgroundColor: colors.surfaceSunken,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: font.heading,
    fontWeight: '500',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  inputCentered: { textAlign: 'center' },
  inputError: { borderColor: colors.danger },
  stepButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPressed: { backgroundColor: colors.accentSoft },
  stepDisabled: { opacity: 0.5 },
  // 盘点的 − / +：和输入框（最矮 44）一样高的圆，浅绿底；按下去深一点；还没填时的 − 用灰底灰线
  countButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPressed: { opacity: 0.7 },
  countDisabled: { backgroundColor: colors.surfaceSunken },
  countSign: { width: COUNT_SIGN, height: COUNT_SIGN },
  countBarH: {
    position: 'absolute',
    left: 0,
    top: (COUNT_SIGN - COUNT_BAR) / 2,
    width: COUNT_SIGN,
    height: COUNT_BAR,
    borderRadius: COUNT_BAR / 2,
    backgroundColor: colors.accent,
  },
  countBarV: {
    position: 'absolute',
    top: 0,
    left: (COUNT_SIGN - COUNT_BAR) / 2,
    width: COUNT_BAR,
    height: COUNT_SIGN,
    borderRadius: COUNT_BAR / 2,
    backgroundColor: colors.accent,
  },
  countBarDisabled: { backgroundColor: colors.faint, opacity: 0.6 },
  suffix: { fontSize: font.body, color: colors.muted, marginLeft: 2 },
  error: { fontSize: font.small, color: colors.danger },
  hint: { fontSize: font.small, color: colors.faint, lineHeight: 18 },
}));
