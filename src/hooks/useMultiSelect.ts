import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { keepSelectable, selectRange, toggleSelected } from '../lib/multiSelect';
import { shiftHeld, subscribeEscape } from '../lib/shiftKey';

const NOTHING: ReadonlySet<never> = new Set<never>();

/**
 * 列表多选（批量删除）的状态。selectable：现在能选的行的 key，按显示的先后（搜索、筛选后的；不能选的行不在里面）。
 * - toggle(key)：选上或取消；网页版按着 Shift 时，从上一次点的那一行到这一行都选上；
 * - 搜索、筛选换了以后只留还能选的；离开这一页、网页版按 Esc 时全部取消；
 * - toggle、clear、selectAll 在整个生命周期里是同一个函数，可以直接传给 memo 的行。
 */
export function useMultiSelect<K extends string | number>(selectable: readonly K[]) {
  const [stored, setStored] = useState<ReadonlySet<K>>(NOTHING);
  // 筛选换了、行没了：只留还能选的。在渲染时算，不等 effect（免得多画一遍已经不在的选中）
  const selected = useMemo(() => keepSelectable(stored, selectable), [stored, selectable]);
  // 筛掉的当场从记着的集合里去掉：不然筛选换回来（搜索清空、设备页从「按使用人」切回「按设备」）时，早先选的又自己冒出来
  if (selected !== stored) setStored(selected);
  const selectableRef = useRef(selectable);
  const anchor = useRef<K | null>(null);
  useEffect(() => {
    selectableRef.current = selectable;
  });

  const toggle = useCallback((key: K) => {
    const ordered = selectableRef.current;
    if (!ordered.includes(key)) return;
    const range = shiftHeld();
    const from = anchor.current;
    setStored((current) => {
      const kept = keepSelectable(current, ordered);
      return range ? selectRange(kept, ordered, from, key) : toggleSelected(kept, key);
    });
    anchor.current = key;
  }, []);

  const clear = useCallback(() => {
    anchor.current = null;
    setStored(NOTHING);
  }, []);

  const selectAll = useCallback(() => {
    setStored(new Set(selectableRef.current));
  }, []);

  const active = selected.size > 0;
  // 网页版：按 Esc 取消多选
  useEffect(() => (active ? subscribeEscape(clear) : undefined), [active, clear]);
  // 离开这一页（或切到别的标签）时取消多选
  useFocusEffect(useCallback(() => clear, [clear]));

  return { selected, count: selected.size, active, toggle, clear, selectAll };
}
