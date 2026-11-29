import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  chartUnitText,
  formatColumnValue,
  formatFullValue,
  formatMoneyFull,
  formatMoneyShort,
  pickChartScale,
  type ChartMeasure,
} from '../src/lib/reportNumber';

const MONEY: ChartMeasure = { kind: 'money' };
const TIMES: ChartMeasure = { kind: 'count', unit: '次' };

/** 一张图上每根柱子写的字：按这张图最大的数选单位 */
function columnLabels(values: readonly number[]): { unit: string; labels: string[] } {
  const scale = pickChartScale(values);
  return { unit: scale.name, labels: values.map((value) => formatColumnValue(value, scale)) };
}

describe('柱状图选单位：按这张图绝对值最大的数', () => {
  it('不到 1 万不缩写，1 万起用万，1 亿起用亿', () => {
    assert.equal(pickChartScale([9999]).name, '');
    assert.equal(pickChartScale([9999.49]).name, '');
    assert.equal(pickChartScale([10000]).name, '万');
    assert.equal(pickChartScale([99994999]).name, '万');
    assert.equal(pickChartScale([99999999]).name, '亿');
    assert.equal(pickChartScale([100000000]).name, '亿');
    assert.equal(pickChartScale([3, 12000, 5]).name, '万');
    assert.equal(pickChartScale([]).name, '');
    assert.equal(pickChartScale([0, 0]).name, '');
  });

  it('负数按绝对值选', () => {
    assert.equal(pickChartScale([500, -12000]).name, '万');
    assert.equal(pickChartScale([-100000000]).name, '亿');
  });

  it('看四舍五入以后写出来的数：写出来到了 10000 就换大一级', () => {
    // 不缩写时写整数：9999.5 写出来是 10000，改用万
    assert.deepEqual(columnLabels([9999.5, 5000]), { unit: '万', labels: ['1', '0.5'] });
    assert.deepEqual(columnLabels([9999.49, 5000]), { unit: '', labels: ['9999', '5000'] });
    // 用万时 100 以上写整数：99995000 写出来是 10000 万，改用亿
    assert.deepEqual(columnLabels([99999999, 50000000]), { unit: '亿', labels: ['1', '0.5'] });
    assert.deepEqual(columnLabels([99995000]), { unit: '亿', labels: ['1'] });
    assert.deepEqual(columnLabels([99994999]), { unit: '万', labels: ['9999'] });
    assert.equal(chartUnitText(pickChartScale([99999999]), MONEY), '单位：亿元');
    assert.equal(chartUnitText(pickChartScale([9999.5]), MONEY), '单位：万元');
    assert.equal(chartUnitText(pickChartScale([99999999]), TIMES), '单位：亿次');
  });
});

describe('柱子上的数', () => {
  const wan = pickChartScale([10000]);
  const yi = pickChartScale([100000000]);
  const plain = pickChartScale([1]);

  it('0 不写数', () => {
    assert.equal(formatColumnValue(0, plain), '');
    assert.equal(formatColumnValue(0, wan), '');
    assert.equal(formatColumnValue(-0, yi), '');
  });

  it('不缩写：四舍五入的整数', () => {
    assert.equal(formatColumnValue(7587.3, plain), '7587');
    assert.equal(formatColumnValue(9999, plain), '9999');
    assert.equal(formatColumnValue(2.5, plain), '3');
    assert.equal(formatColumnValue(0.4, plain), '0');
  });

  it('缩写以后不为 0 但不到 0.01 写 <0.01；0.01 照写', () => {
    assert.equal(formatColumnValue(60, wan), '<0.01');
    assert.equal(formatColumnValue(99.99, wan), '<0.01');
    assert.equal(formatColumnValue(100, wan), '0.01');
    assert.equal(formatColumnValue(0.01 * 100000000, yi), '0.01');
    assert.equal(formatColumnValue(999999, yi), '<0.01');
  });

  it('10 以下保留 2 位、10–100 保留 1 位、100 以上写整数，去掉末尾的 0', () => {
    assert.equal(formatColumnValue(12345, wan), '1.23');
    assert.equal(formatColumnValue(15000, wan), '1.5');
    assert.equal(formatColumnValue(20000, wan), '2');
    assert.equal(formatColumnValue(582300, wan), '58.2');
    assert.equal(formatColumnValue(660000, wan), '66');
    assert.equal(formatColumnValue(1234567, wan), '123');
    assert.equal(formatColumnValue(7648050.42, wan), '765');
  });

  it('进位边界：9.99 万、10 万、99.95 万', () => {
    assert.equal(formatColumnValue(99900, wan), '9.99');
    assert.equal(formatColumnValue(99949, wan), '9.99');
    assert.equal(formatColumnValue(99950, wan), '10');
    assert.equal(formatColumnValue(100000, wan), '10');
    assert.equal(formatColumnValue(100500, wan), '10.1');
    assert.equal(formatColumnValue(999400, wan), '99.9');
    assert.equal(formatColumnValue(999500, wan), '100');
    assert.equal(formatColumnValue(1000000, wan), '100');
    assert.equal(formatColumnValue(1005000, wan), '101');
  });

  it('四舍五入按十进制：0.005 进位', () => {
    assert.equal(formatColumnValue(10050, wan), '1.01');
    assert.equal(formatColumnValue(12350, wan), '1.24');
    assert.equal(formatColumnValue(880, wan), '0.09');
  });

  it('负数：照绝对值写，前面加负号', () => {
    assert.equal(formatColumnValue(-3200, wan), '-0.32');
    assert.equal(formatColumnValue(-582300, wan), '-58.2');
    assert.equal(formatColumnValue(-60, wan), '-<0.01');
    assert.equal(formatColumnValue(-7587.3, plain), '-7587');
    assert.equal(formatColumnValue(-0.3, plain), '0');
  });

  it('次数：规则和金额一样，只是单位不同', () => {
    assert.deepEqual(columnLabels([8, 15, 9]), { unit: '', labels: ['8', '15', '9'] });
    assert.deepEqual(columnLabels([13600, 51000, 0]), { unit: '万', labels: ['1.36', '5.1', ''] });
  });
});

describe('和确认过的改后图（c-units.png）的 6 种情况逐个对', () => {
  const months = [582.3, 651, 660, 724, 663, 715, 728, 706, 753, 746, 659, 0];
  const times = [8, 15, 9, 22, 11, 30, 26, 19, 33, 28, 21, 0];

  it('情况 1：金额都不到 1 万', () => {
    const { unit, labels } = columnLabels(months);
    assert.equal(unit, '');
    assert.equal(chartUnitText(pickChartScale(months), MONEY), '单位：元');
    assert.deepEqual(labels, ['582', '651', '660', '724', '663', '715', '728', '706', '753', '746', '659', '']);
  });

  it('情况 2：几十万', () => {
    const values = months.map((value) => value * 1000);
    const { unit, labels } = columnLabels(values);
    assert.equal(unit, '万');
    assert.equal(chartUnitText(pickChartScale(values), MONEY), '单位：万元');
    assert.deepEqual(labels, ['58.2', '65.1', '66', '72.4', '66.3', '71.5', '72.8', '70.6', '75.3', '74.6', '65.9', '']);
  });

  it('情况 3：上亿', () => {
    const values = months.map((value) => value * 230000);
    const { unit, labels } = columnLabels(values);
    assert.equal(unit, '亿');
    assert.equal(chartUnitText(pickChartScale(values), MONEY), '单位：亿元');
    assert.deepEqual(labels, ['1.34', '1.5', '1.52', '1.67', '1.52', '1.64', '1.67', '1.62', '1.73', '1.72', '1.52', '']);
  });

  it('情况 4：大小差很多（几千和几十万混着）', () => {
    const values = [3200, 5600, 560000, 12000, 880, 690000, 0, 420000, 9800, 15000, 301000, 0];
    const { unit, labels } = columnLabels(values);
    assert.equal(unit, '万');
    assert.deepEqual(labels, ['0.32', '0.56', '56', '1.2', '0.09', '69', '', '42', '0.98', '1.5', '30.1', '']);
  });

  it('情况 5：入库次数', () => {
    const { unit, labels } = columnLabels(times);
    assert.equal(unit, '');
    assert.equal(chartUnitText(pickChartScale(times), TIMES), '单位：次');
    assert.deepEqual(labels, ['8', '15', '9', '22', '11', '30', '26', '19', '33', '28', '21', '']);
  });

  it('情况 6：次数上万', () => {
    const values = times.map((value) => value * 1700);
    const { unit, labels } = columnLabels(values);
    assert.equal(unit, '万');
    assert.equal(chartUnitText(pickChartScale(values), TIMES), '单位：万次');
    assert.deepEqual(labels, ['1.36', '2.55', '1.53', '3.74', '1.87', '5.1', '4.42', '3.23', '5.61', '4.76', '3.57', '']);
  });
});

describe('图标题右边的单位', () => {
  it('金额一定写单位：元、万元、亿元', () => {
    assert.equal(chartUnitText(pickChartScale([9999]), MONEY), '单位：元');
    assert.equal(chartUnitText(pickChartScale([0]), MONEY), '单位：元');
    assert.equal(chartUnitText(pickChartScale([10000]), MONEY), '单位：万元');
    assert.equal(chartUnitText(pickChartScale([100000000]), MONEY), '单位：亿元');
  });

  it('次数、件数写原来的单位', () => {
    assert.equal(chartUnitText(pickChartScale([90]), TIMES), '单位：次');
    assert.equal(chartUnitText(pickChartScale([90841]), TIMES), '单位：万次');
    assert.equal(chartUnitText(pickChartScale([3]), { kind: 'count', unit: '件' }), '单位：件');
  });
});

describe('点柱子弹出的小框：完整的数', () => {
  it('金额 2 位小数加元', () => {
    assert.deepEqual(formatFullValue(753412.8, MONEY), { number: '753412.80', unit: '元' });
    assert.deepEqual(formatFullValue(0, MONEY), { number: '0.00', unit: '元' });
    assert.deepEqual(formatFullValue(1.005, MONEY), { number: '1.01', unit: '元' });
    assert.deepEqual(formatFullValue(-12.3, MONEY), { number: '-12.30', unit: '元' });
  });

  it('次数写整数加单位', () => {
    assert.deepEqual(formatFullValue(8236, TIMES), { number: '8236', unit: '次' });
    assert.deepEqual(formatFullValue(90841, TIMES), { number: '90841', unit: '次' });
    assert.deepEqual(formatFullValue(0, TIMES), { number: '0', unit: '次' });
  });

  it('完整金额', () => {
    assert.equal(formatMoneyFull(7648050.42), '7648050.42');
    assert.equal(formatMoneyFull(99999999.99), '99999999.99');
    assert.equal(formatMoneyFull(0.004), '0.00');
    assert.equal(formatMoneyFull(-0.004), '0.00');
  });
});

describe('顶部大数字、按分类的金额', () => {
  it('不到 1 万：完整的数、2 位小数、加元，不另写完整的数', () => {
    assert.deepEqual(formatMoneyShort(7587.3), { text: '7587.30 元', full: null });
    assert.deepEqual(formatMoneyShort(8523.4), { text: '8523.40 元', full: null });
    assert.deepEqual(formatMoneyShort(9999), { text: '9999.00 元', full: null });
    assert.deepEqual(formatMoneyShort(9999.99), { text: '9999.99 元', full: null });
    assert.deepEqual(formatMoneyShort(0), { text: '0.00 元', full: null });
  });

  it('1 万起写万、1 亿起写亿，都 2 位小数，另给完整的数', () => {
    assert.deepEqual(formatMoneyShort(10000), { text: '1.00 万', full: '10000.00 元' });
    assert.deepEqual(formatMoneyShort(7648050.42), { text: '764.81 万', full: '7648050.42 元' });
    assert.deepEqual(formatMoneyShort(3143894.96), { text: '314.39 万', full: '3143894.96 元' });
    assert.deepEqual(formatMoneyShort(570000), { text: '57.00 万', full: '570000.00 元' });
    assert.deepEqual(formatMoneyShort(99999999), { text: '1.00 亿', full: '99999999.00 元' });
    assert.deepEqual(formatMoneyShort(100000000), { text: '1.00 亿', full: '100000000.00 元' });
    assert.deepEqual(formatMoneyShort(1745079000), { text: '17.45 亿', full: '1745079000.00 元' });
  });

  it('写出来到了 10000 就换大一级：9999.995 元写 1.00 万，99999999 写 1.00 亿', () => {
    assert.deepEqual(formatMoneyShort(9999.995), { text: '1.00 万', full: '10000.00 元' });
    assert.deepEqual(formatMoneyShort(9999.994), { text: '9999.99 元', full: null });
    assert.deepEqual(formatMoneyShort(99999949.99), { text: '9999.99 万', full: '99999949.99 元' });
    assert.deepEqual(formatMoneyShort(99999950), { text: '1.00 亿', full: '99999950.00 元' });
    assert.deepEqual(formatMoneyShort(-99999999), { text: '-1.00 亿', full: '-99999999.00 元' });
  });

  it('进位边界：9.995 万进成 10.00 万', () => {
    assert.equal(formatMoneyShort(99949.99).text, '9.99 万');
    assert.equal(formatMoneyShort(99950).text, '10.00 万');
    assert.equal(formatMoneyShort(12350).text, '1.24 万');
  });

  it('负数：照绝对值分档，前面加负号', () => {
    assert.deepEqual(formatMoneyShort(-12.3), { text: '-12.30 元', full: null });
    assert.deepEqual(formatMoneyShort(-3200000), { text: '-320.00 万', full: '-3200000.00 元' });
    assert.deepEqual(formatMoneyShort(-150000000), { text: '-1.50 亿', full: '-150000000.00 元' });
  });
});
