import type { TFunction } from 'i18next';
import { router } from 'expo-router';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from 'react-native';

import { useMultiSelect } from '../hooks/useMultiSelect';
import { hasHoverPointer } from '../lib/hoverPointer';
import { SelectionBar } from './SelectionBar';

/** 多选要用到的一行：物品的编号、名称、现在的库存 */
type SelectableRow = { product: { id: number; name: string; totalQty: number } };

/** 确认框里最多写出几样还有库存的东西的名称，多的写「等」 */
const NAMES_IN_CONFIRM = 3;

/**
 * 物品列表（食品、日用品页）的多选批量删除。
 * rows：现在显示的行（搜索、筛选后的）；removeMany：usePendingDelete 的同名函数（先隐藏、给几秒撤销）。
 *
 * 给回：每行要用的 selected、selecting、hoverSelect、onSelect，列表上方那句提示（hint），页面底部的操作栏（bar）。
 */
export function useStockSelection({
  rows,
  removeMany,
}: {
  rows: readonly SelectableRow[];
  removeMany: (ids: readonly number[], label: string) => void;
}) {
  const { t } = useTranslation();
  const hoverSelect = hasHoverPointer();
  const selectableIds = useMemo(() => rows.map((row) => row.product.id), [rows]);
  const { selected, count, active, toggle, clear, selectAll } = useMultiSelect(selectableIds);

  const chosen = useMemo(() => rows.filter((row) => selected.has(row.product.id)), [rows, selected]);
  const withStock = useMemo(() => chosen.filter((row) => row.product.totalQty > 0), [chosen]);

  function confirmDelete() {
    if (chosen.length === 0) return;
    const separator = t('format.listSeparator');
    const names = withStock.slice(0, NAMES_IN_CONFIRM).map((row) => row.product.name).join(separator);
    const stockLine =
      withStock.length === 0
        ? ''
        : withStock.length > NAMES_IN_CONFIRM
          ? t('stock.select.confirmWithStockMore', { count: withStock.length, names })
          : t('stock.select.confirmWithStock', { count: withStock.length, names });
    const message = [stockLine, t('stock.select.confirmMessage')].filter(Boolean).join('\n\n');
    const ids = chosen.map((row) => row.product.id);
    Alert.alert(t('stock.select.confirmTitle', { count: ids.length }), message, [
      { text: t('common.actions.cancel'), style: 'cancel' },
      {
        text: t('stock.select.deleteButton', { count: ids.length }),
        style: 'destructive',
        onPress: () => {
          removeMany(ids, ids.length === 1 ? chosen[0].product.name : '');
          clear();
        },
      },
    ]);
  }

  let bar: ReactNode = null;
  if (active) {
    const summary =
      withStock.length > 0
        ? t('stock.select.summaryWithStock', { selected: t('stock.select.count', { count }), withStock: t('stock.select.withStock', { count: withStock.length }) })
        : t('stock.select.count', { count });
    const only = chosen.length === 1 ? chosen[0].product.id : null;
    bar = (
      <SelectionBar
        summary={summary}
        selectAllTitle={t('common.select.all')}
        onSelectAll={selectAll}
        onCancel={clear}
        onEdit={
          only === null
            ? undefined
            : () => {
                clear();
                router.push({ pathname: '/stock/edit/[id]', params: { id: String(only) } });
              }
        }
        deleteTitle={t('stock.select.deleteButton', { count })}
        onDelete={confirmDelete}
      />
    );
  }

  // 列表上方那句手势提示
  const hint = hoverSelect ? t('stock.list.gestureHintHover') : t('stock.list.gestureHintSelect');

  return { selected, selecting: active, hoverSelect, onSelect: toggle, hint, bar };
}

/** 底部「已删除」撤销条上的字：只删了一样写名称，多选删的写数量 */
export function stockDeletedText(t: TFunction, pending: { keys: readonly number[]; label: string }): string {
  return pending.keys.length > 1 ? t('stock.select.deleted', { count: pending.keys.length }) : t('stock.list.deleted', { name: pending.label });
}
