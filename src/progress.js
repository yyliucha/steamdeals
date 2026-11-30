// GJ 后续（2026-11-30）：所有长任务的统一进度协议。
//
// 背景：概览「运行中」卡的进度条原先只对 backfill 生效（parseBackfillProgress 解析它的批次行）。
// 要让 steam-status / rating-backfill / images 等任务也能显示进度条，需要一个**各任务通用**、
// 机器可读、且不干扰现有日志格式的进度行。协议取单行：
//
//   [progress] done=1234 total=50000 unit=款
//
// - done/total 为非负整数；total=0 表示总量未知（前端降级为「仅显示 done」）；
// - unit 为可选单位词（款 / 张 / 页），缺省「款」；
// - 解析取输出里**最后一条**（进度只进不退，多轮覆盖时后者更准）。
//
// 与 parseBackfillProgress 的关系：backfill 的批次行更细（批次/写入/回退/失败），保持专用解析不变；
// 本模块面向「只有 done/total 通用概念」的任务。两者可共存——后端按 mode 选解析器。

/** 协议前缀（改这里等于改协议，测试与文档同步）。 */
export const PROGRESS_PREFIX = '[progress]';

/** 组装一条进度行（含换行，直接写 stdout/stderr 均可）。纯函数。 */
export function formatProgressLine({ done, total, unit = '款' } = {}) {
  const d = Math.max(0, Math.trunc(Number(done) || 0));
  const t = Math.max(0, Math.trunc(Number(total) || 0));
  const u = String(unit || '款').trim() || '款';
  return `${PROGRESS_PREFIX} done=${d} total=${t} unit=${u}`;
}

const PROGRESS_RE = /\[progress\]\s+done=(\d+)\s+total=(\d+)(?:\s+unit=(\S+))?/g;

/**
 * 从子进程输出里取**最后一条**进度行并补全百分比。
 * 没有则返回 null（前端据此回落「已跑 N 分钟」）。纯函数。
 */
export function parseProgress(output) {
  const text = String(output ?? '');
  let last = null;
  for (const m of text.matchAll(PROGRESS_RE)) last = m;
  if (!last) return null;
  const done = Number(last[1]);
  const total = Number(last[2]);
  const unit = last[3] || '款';
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 1000) / 10) : 0;
  return { done, total, limit: total, unit, percent };
}

/**
 * 按 mode 选解析器：backfill 优先用专用批次解析（字段更丰富），失败/无结果再回落通用协议。
 * 其它任务一律走通用协议。调用方传入两个解析函数，便于测试注入。
 */
export function progressForMode(mode, output, { parseBackfill = null } = {}) {
  if (mode === 'backfill' && parseBackfill) {
    const rich = parseBackfill(output);
    if (rich) return rich;
  }
  return parseProgress(output);
}
