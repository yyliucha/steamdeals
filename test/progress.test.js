// GJ 后续（2026-11-30）：长任务统一进度协议（[progress] done/total/unit）的纯函数测试。
// 协议与解析都在 src/progress.js；后端 sync/status 用 progressForMode 选解析器，
// 前端概览卡按 runningProgress 渲染进度条。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROGRESS_PREFIX,
  formatProgressLine,
  parseProgress,
  progressForMode,
} from '../src/progress.js';

test('formatProgressLine：标准输出、缺省单位、负数与非法值归零', () => {
  assert.equal(PROGRESS_PREFIX, '[progress]');
  assert.equal(formatProgressLine({ done: 1250, total: 50000, unit: '款' }), '[progress] done=1250 total=50000 unit=款');
  assert.equal(formatProgressLine({ done: 3, total: 9 }), '[progress] done=3 total=9 unit=款', '单位缺省为「款」');
  assert.equal(formatProgressLine({ done: -5, total: -1 }), '[progress] done=0 total=0 unit=款', '负数归零');
  assert.equal(formatProgressLine({ done: 'x', total: null }), '[progress] done=0 total=0 unit=款', '非法值归零');
  assert.equal(formatProgressLine({ done: 1, total: 2, unit: ' 张 ' }), '[progress] done=1 total=2 unit=张', '单位去空白');
});

test('parseProgress：取最后一条、补百分比、无进度返回 null', () => {
  const out = [
    '普通日志一行',
    '[progress] done=100 total=50000 unit=款',
    '更多日志',
    '[progress] done=2500 total=50000 unit=款',
  ].join('\n');
  const p = parseProgress(out);
  assert.equal(p.done, 2500, '取最后一条进度');
  assert.equal(p.total, 50000);
  assert.equal(p.limit, 50000, 'limit 与 total 同值（兼容旧字段名）');
  assert.equal(p.unit, '款');
  assert.equal(p.percent, 5, '百分比 = done/total');
  assert.equal(parseProgress('没有任何进度行'), null);
  assert.equal(parseProgress(''), null);
  assert.equal(parseProgress(null), null);
});

test('parseProgress：total=0 时 percent=0（不除零），单位可自定义', () => {
  const p = parseProgress('[progress] done=7 total=0 unit=张');
  assert.equal(p.percent, 0);
  assert.equal(p.unit, '张');
  assert.equal(p.done, 7);
});

test('progressForMode：backfill 优先专用解析，其余走通用协议', () => {
  const output = '[progress] done=5 total=10 unit=款';
  const parseBackfill = (text) => (text.includes('[progress]') ? { rich: true, done: 5, limit: 10, percent: 50, ratePerMin: 3 } : null);
  // backfill：专用解析命中
  const rich = progressForMode('backfill', output, { parseBackfill });
  assert.equal(rich.rich, true, 'backfill 用专用解析');
  // backfill：专用解析无结果 → 回落通用
  const fallback = progressForMode('backfill', output, { parseBackfill: () => null });
  assert.equal(fallback.done, 5, '专用解析无结果时回落通用协议');
  // 其它 mode：一律通用
  const generic = progressForMode('steam-status', output, { parseBackfill });
  assert.equal(generic.done, 5);
  assert.equal(generic.unit, '款');
  // 没有进度行
  assert.equal(progressForMode('images', 'no progress'), null);
});
