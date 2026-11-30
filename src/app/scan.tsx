import Ionicons from '@expo/vector-icons/Ionicons';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../components/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isLabelOcrAvailable } from '../../modules/label-ocr';
import { CircleIconButton } from '../components/CircleIconButton';
import { Button } from '../components/ui';
import { findDeviceBySerial } from '../db/devices';
import { findByBarcode } from '../db/stock';
import { useOffice } from '../hooks/useOffice';
import { isProductBarcode, normalizeBarcodeInput } from '../lib/barcode';
import { parseDeviceCode } from '../lib/devicePresets';
import { putScanResult } from '../lib/scanHandoff';
import { isStockKind } from '../lib/stock';
import { makeStyles, useColors } from '../hooks/useTheme';
import { cameraColors, CONTENT_MAX_WIDTH, font, radius } from '../theme';

/**
 * 几种用法：
 * - /scan?kind=food|daily：扫商品条码。认识的条码直接打开该物品（入库/出库），不认识的进新建页。
 * - /scan?target=xxx：给表单扫一个码，扫到后返回上一页。
 * - 食品、日用品扫商品条码（不带 target 的「扫码入库」，或 mode=product 给表单扫条码、包装条码）：只认 8–14 位数字，
 *   扫到二维码、带字母的码提示「这不是商品条码」，不填进去；手动输入不合规的在框下面提示。
 * - mode=device：扫设备序列号。只认序列号条码（苹果包装盒上的去掉前面的 S），扫到商品条码、型号编号会提示换一个；
 *   不带 target 时，登记过的序列号直接打开那台设备，没登记过的进新增页（带 template 时沿用那一台的信息）。
 */
export default function ScanScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const scanStyles = useScanStyles();
  const db = useSQLiteContext();
  const office = useOffice();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ kind?: string; target?: string; mode?: string; template?: string }>();
  const kind = isStockKind(params.kind) ? params.kind : 'food';
  const target = typeof params.target === 'string' ? params.target : null;
  const deviceMode = params.mode === 'device';
  const productMode = !deviceMode && (!target || params.mode === 'product');
  const templateId = typeof params.template === 'string' ? params.template : null;
  const [notice, setNotice] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [manualCode, setManualCode] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [torch, setTorch] = useState(false);
  const handled = useRef(false);

  /** manual：下面手动输入的（不合规时在输入框下面提示，不在相机画面上提示） */
  async function handleCode(raw: string, barcodeType: string | null = null, manual = false) {
    const code = productMode ? normalizeBarcodeInput(raw) : raw.trim();
    if (!code || handled.current) return;
    if (productMode && !isProductBarcode(code)) {
      if (manual) {
        setManualError(t('stock.barcode.invalid'));
        return;
      }
      // 扫到的不是商品条码：提示一下，过一会儿接着扫（相机会一直报同一个码，不能马上放开）
      handled.current = true;
      setNotice(t('stock.barcode.notProduct'));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      setTimeout(() => {
        handled.current = false;
      }, 1500);
      return;
    }
    handled.current = true;

    if (deviceMode) {
      const parsed = parseDeviceCode(code, barcodeType);
      if (parsed.kind === 'notSerial') {
        // 不是序列号：提示一下，过一会儿接着扫（相机会一直报同一个码，不能马上放开）
        setNotice(parsed.reason);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
        setTimeout(() => {
          handled.current = false;
        }, 1500);
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      if (target) {
        putScanResult(target, parsed.serial);
        router.back();
        return;
      }
      const existing = await findDeviceBySerial(db, parsed.serial, office.filterId);
      if (existing) {
        router.replace({ pathname: '/device/[id]', params: { id: String(existing.id) } });
      } else {
        router.replace({
          pathname: '/device/new',
          params: { serial: parsed.serial, ...(templateId ? { template: templateId } : {}) },
        });
      }
      return;
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    if (target) {
      putScanResult(target, code);
      router.back();
      return;
    }
    // 只在当前办公点里认条码；看「全部办公点」时哪个办公点有就打开哪个
    const match = await findByBarcode(db, code, office.filterId);
    if (match) {
      // 扫到的是整箱等包装上的条码时，带上包装单位，入库默认按这个单位
      router.replace({
        pathname: '/stock/[id]',
        params: { id: String(match.product.id), scanned: '1', ...(match.pack ? { unit: match.pack.unit } : {}) },
      });
    } else {
      router.replace({ pathname: '/stock/new', params: { kind, barcode: code } });
    }
  }

  function onScanned(result: BarcodeScanningResult) {
    handleCode(result.data, result.type).catch(() => {
      handled.current = false;
    });
  }

  // 左上角关闭：和二级页的返回按钮一样是浅灰圆形，压在相机画面上也看得清
  const closeButton = (
    <CircleIconButton
      icon="close"
      label={t('stock.scan.close')}
      onPress={() => router.back()}
      style={[scanStyles.corner, { top: insets.top + 8, left: insets.left + 16 }]}
    />
  );

  // 食品、日用品没有条码的：直接拍包装背面的标签，进新增页核对（条码空着）
  const canScanLabel = !deviceMode && !target && isLabelOcrAvailable();
  const labelEntry = canScanLabel ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('stock.scan.noBarcodeScanLabel')}
      onPress={() => router.replace({ pathname: '/stock/new', params: { kind, scanLabel: '1' } })}
      style={({ pressed }) => [scanStyles.labelEntry, pressed && scanStyles.pressed]}
    >
      <Ionicons name="camera-outline" size={18} color={colors.accent} />
      <Text style={scanStyles.labelEntryText}>{t('stock.scan.noBarcodeScanLabel')}</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.accent} />
    </Pressable>
  ) : null;

  // 手动输入：照鸿蒙版扫码页下面那张白色卡片，浅灰输入框加浅主色的「确定」胶囊
  const manualEntry = (
    <View style={scanStyles.manual}>
      <Text style={scanStyles.manualLabel}>{deviceMode ? t('stock.scan.manualSerial') : t('stock.scan.manualBarcode')}</Text>
      <View style={scanStyles.manualRow}>
        <TextInput
          value={manualCode}
          onChangeText={(value) => {
            // 商品条码只能是数字：空格输入时就去掉
            setManualCode(productMode ? normalizeBarcodeInput(value) : value);
            setManualError(null);
          }}
          placeholder={t('stock.scan.example', { code: deviceMode ? 'C02XK1ABJGH5' : '6901234567892' })}
          placeholderTextColor={colors.faint}
          keyboardType={productMode ? 'number-pad' : 'default'}
          autoCapitalize="characters"
          style={[scanStyles.manualInput, manualError ? scanStyles.manualInputError : null]}
          returnKeyType="done"
          onSubmitEditing={() => handleCode(manualCode, null, true)}
        />
        <Button
          title={t('common.actions.confirm')}
          variant="secondary"
          onPress={() => handleCode(manualCode, null, true)}
          disabled={!manualCode.trim()}
          style={scanStyles.manualButton}
        />
      </View>
      {manualError ? <Text style={scanStyles.manualError}>{manualError}</Text> : null}
      {labelEntry}
    </View>
  );

  if (!permission) {
    return <View style={scanStyles.dark}>{closeButton}</View>;
  }

  // 没有相机权限：照鸿蒙版扫码页，浅色底，上面一张白卡片（主色相机图标、说明、按钮），下面是手动输入卡片
  if (!permission.granted) {
    return (
      <View style={[scanStyles.light, { paddingTop: insets.top + 64, paddingBottom: insets.bottom + 16 }]}>
        {closeButton}
        <View style={scanStyles.permissionColumn}>
          <View style={scanStyles.permissionCard}>
            <Ionicons name="camera-outline" size={56} color={colors.accent} />
            <Text style={scanStyles.permissionTitle}>{t('stock.scan.permissionTitle')}</Text>
            <Text style={scanStyles.permissionText}>{t('stock.scan.permissionText')}</Text>
            {permission.canAskAgain ? (
              <Button title={t('stock.scan.allowCamera')} onPress={() => requestPermission()} style={scanStyles.permissionButton} />
            ) : (
              <Button title={t('stock.scan.openSettings')} onPress={() => Linking.openSettings()} style={scanStyles.permissionButton} />
            )}
          </View>
          {manualEntry}
        </View>
      </View>
    );
  }

  return (
    <View style={scanStyles.dark}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{
          barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'itf14', 'qr', 'datamatrix'],
        }}
        onBarcodeScanned={onScanned}
      />
      <View style={scanStyles.overlay} pointerEvents="none">
        <View style={scanStyles.frame} />
        <Text style={scanStyles.tip}>
          {deviceMode
            ? t('stock.scan.tipSerialBox')
            : productMode
              ? t('stock.scan.tipProduct')
              : target?.startsWith('stocktake')
                ? t('stock.scan.tipStocktake')
                : t('stock.scan.tipSerial')}
        </Text>
        {deviceMode && !notice ? (
          <Text style={scanStyles.subTip}>{t('stock.scan.serialHint')}</Text>
        ) : null}
        {notice ? <Text style={scanStyles.notice}>{notice}</Text> : null}
      </View>
      {closeButton}
      <CircleIconButton
        icon={torch ? 'flashlight' : 'flashlight-outline'}
        label={torch ? t('stock.scan.torchOff') : t('stock.scan.torchOn')}
        onPress={() => setTorch((value) => !value)}
        style={[scanStyles.corner, { top: insets.top + 8, right: insets.right + 16 }]}
      />
      <View style={[scanStyles.bottom, { paddingBottom: insets.bottom + 16 }]}>{manualEntry}</View>
    </View>
  );
}

// 相机画面上的东西：白色取景框和提示字；关闭、手电筒是浅灰圆形按钮；出错提示是浅红底红字；手动输入是白色卡片
const useScanStyles = makeStyles((colors) => ({
  dark: { flex: 1, backgroundColor: cameraColors.bg },
  light: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 16 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 16 },
  frame: {
    width: '78%',
    aspectRatio: 1.6,
    maxWidth: 360,
    borderWidth: 3,
    borderColor: cameraColors.ink,
    borderRadius: radius.lg,
  },
  tip: { color: cameraColors.ink, fontSize: font.heading, fontWeight: '500', textAlign: 'center', paddingHorizontal: 24 },
  subTip: { color: cameraColors.inkSoft, fontSize: font.small, textAlign: 'center', paddingHorizontal: 32 },
  notice: {
    color: colors.danger,
    fontSize: font.small,
    lineHeight: 20,
    textAlign: 'center',
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    overflow: 'hidden',
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginHorizontal: 24,
  },
  corner: { position: 'absolute' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, alignItems: 'center' },
  manual: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 16,
    gap: 8,
  },
  manualLabel: { color: colors.muted, fontSize: font.small },
  manualRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  manualInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSunken,
    paddingHorizontal: 12,
    color: colors.ink,
    fontSize: font.body,
  },
  manualInputError: { borderWidth: 1, borderColor: colors.danger },
  manualError: { color: colors.danger, fontSize: font.small },
  manualButton: { minHeight: 44 },
  labelEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingTop: 4,
  },
  labelEntryText: { flex: 1, color: colors.accent, fontSize: font.body, fontWeight: '500' },
  pressed: { opacity: 0.6 },
  permissionColumn: { width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center', gap: 24 },
  permissionCard: { alignItems: 'center', gap: 12, padding: 24, borderRadius: radius.lg, backgroundColor: colors.surface },
  permissionTitle: { color: colors.ink, fontSize: font.heading, fontWeight: '500', textAlign: 'center' },
  permissionText: { color: colors.muted, fontSize: font.small, lineHeight: 20, textAlign: 'center' },
  permissionButton: { marginTop: 4, alignSelf: 'stretch' },
}));
