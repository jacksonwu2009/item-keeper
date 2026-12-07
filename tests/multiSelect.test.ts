/**
 * 列表多选（批量删除）的纯函数：谁能多选、点一下、按住 Shift 连选、筛选换了以后只留还能选的。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { canBulkDelete, keepSelectable, selectRange, toggleSelected } from '../src/lib/multiSelect';

describe('谁能多选批量删除', () => {
  it('没开同步：能编辑就能多选', () => {
    assert.equal(canBulkDelete({ syncEnabled: false, admin: false, ownsOffice: false, canEdit: true }), true);
  });
  it('只读的不能', () => {
    assert.equal(canBulkDelete({ syncEnabled: false, admin: false, ownsOffice: false, canEdit: false }), false);
    assert.equal(canBulkDelete({ syncEnabled: true, admin: true, ownsOffice: true, canEdit: false }), false);
  });
  it('开了同步：管理员、这个办公点的负责人能，普通成员不能', () => {
    assert.equal(canBulkDelete({ syncEnabled: true, admin: true, ownsOffice: false, canEdit: true }), true);
    assert.equal(canBulkDelete({ syncEnabled: true, admin: false, ownsOffice: true, canEdit: true }), true);
    assert.equal(canBulkDelete({ syncEnabled: true, admin: false, ownsOffice: false, canEdit: true }), false);
  });
});

describe('选中的集合', () => {
  it('点一下：没选的选上，选了的取消，原来的集合不变', () => {
    const before = new Set([1, 2]);
    assert.deepEqual([...toggleSelected(before, 3)], [1, 2, 3]);
    assert.deepEqual([...toggleSelected(before, 2)], [1]);
    assert.deepEqual([...before], [1, 2]);
  });

  it('按住 Shift：上一次点的到这一次点的中间都选上，往上往下都行', () => {
    const ordered = [10, 20, 30, 40, 50];
    assert.deepEqual([...selectRange(new Set([20]), ordered, 20, 40)].sort(), [20, 30, 40]);
    assert.deepEqual([...selectRange(new Set([40]), ordered, 40, 10)].sort(), [10, 20, 30, 40]);
  });

  it('按住 Shift：已经选上的别的行还留着', () => {
    assert.deepEqual([...selectRange(new Set([50, 10]), [10, 20, 30, 40, 50], 10, 30)].sort(), [10, 20, 30, 50]);
  });

  it('按住 Shift：没有上一次点的行（或它已经筛掉了）时只选这一行', () => {
    assert.deepEqual([...selectRange(new Set<number>(), [10, 20, 30], null, 20)], [20]);
    assert.deepEqual([...selectRange(new Set([99]), [10, 20, 30], 99, 30)].sort(), [30, 99]);
  });

  it('按住 Shift：点的这一行不能选时什么都不变', () => {
    assert.deepEqual([...selectRange(new Set([10]), [10, 20], 10, 77)], [10]);
  });

  it('筛选换了：只留还能选的；一个没少时还是原来那个集合', () => {
    const selected = new Set([1, 2, 3]);
    assert.equal(keepSelectable(selected, [3, 2, 1, 0]), selected);
    assert.deepEqual([...keepSelectable(selected, [2, 3])], [2, 3]);
    const empty = new Set<number>();
    assert.equal(keepSelectable(empty, []), empty);
  });
});
