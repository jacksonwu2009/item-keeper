/**
 * 列表多选（食品、日用品、设备页批量删除）的纯函数：谁能多选、选中的集合怎么变。有单测。
 */

/** 谁在多选：和冲正时看的身份一样（lib/reversal 的 ReverseActor） */
export type BulkActor = { syncEnabled: boolean; admin: boolean; ownsOffice: boolean; canEdit: boolean };

/**
 * 能不能多选批量删除这个办公点里的东西：只读不行；没开同步时能编辑就行；
 * 开了同步要是公司管理员或这个办公点的负责人（普通成员只能一条一条左滑删除）。
 */
export function canBulkDelete(actor: BulkActor): boolean {
  if (!actor.canEdit) return false;
  return !actor.syncEnabled || actor.admin || actor.ownsOffice;
}

/** 点一下：选中的取消，没选中的选上。返回新的集合 */
export function toggleSelected<K>(selected: ReadonlySet<K>, key: K): Set<K> {
  const next = new Set(selected);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/**
 * 按住 Shift 点：从上一次点的那一行（anchor）到这一行（target）中间的都选上（两头也算）。
 * ordered 是现在能选的行，按显示的先后；anchor 不在里面（没点过、已经筛掉了）时只选上 target。
 */
export function selectRange<K>(selected: ReadonlySet<K>, ordered: readonly K[], anchor: K | null, target: K): Set<K> {
  const next = new Set(selected);
  const targetIndex = ordered.indexOf(target);
  if (targetIndex < 0) return next;
  const anchorIndex = anchor === null ? -1 : ordered.indexOf(anchor);
  if (anchorIndex < 0) {
    next.add(target);
    return next;
  }
  const from = Math.min(anchorIndex, targetIndex);
  const to = Math.max(anchorIndex, targetIndex);
  for (let index = from; index <= to; index++) next.add(ordered[index]);
  return next;
}

/** 只留下现在还能选的（搜索、筛选换了，或者那一行已经没了）；一个都没少时给回原来那个集合 */
export function keepSelectable<K>(selected: ReadonlySet<K>, selectable: readonly K[]): ReadonlySet<K> {
  if (selected.size === 0) return selected;
  const allowed = new Set(selectable);
  const kept = new Set<K>();
  for (const key of selected) if (allowed.has(key)) kept.add(key);
  return kept.size === selected.size ? selected : kept;
}
