import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { jobsFromEnv, jobGroupsFromEnv, groupsFromJobs, steamClaimArgs, dueJobs, describeSchedule, forwardedArgs, recordJobResult, isCircuited, CIRCUIT, followUpArgs, writeStatusFile, lightConcurrency, STEAM_HEAVY, planTick, lastRunMsFromRows, auditJobs, steamDailyBudgetMinutes, applySteamBudget, theoreticalRunSeconds, jobRuntimeEstimates, registerCircuitReset, resetCircuit, applyRetry, syncRunModeFor, jobFailureError, jobFailedReason, outcomeFor, forbiddenAlertDecision, shouldNotifyForbiddenRecovered, forbiddenAlertMailEnabled, STEAM_STATUS_LIMIT_DEFAULT, manualJobsFromEnv, manualJobByName, MANUAL_JOBS, JOB_GROUPS } from '../src/scheduler.js';

test('轻任务并行上限：SCHEDULER_LIGHT_CONCURRENCY 可调（1–8），默认 3，非法回落默认', () => {
  assert.equal(lightConcurrency({}), 3);
  assert.equal(lightConcurrency({ SCHEDULER_LIGHT_CONCURRENCY: '5' }), 5);
  assert.equal(lightConcurrency({ SCHEDULER_LIGHT_CONCURRENCY: '0' }), 1, '下限 1');
  assert.equal(lightConcurrency({ SCHEDULER_LIGHT_CONCURRENCY: '99' }), 8, '上限 8');
  assert.equal(lightConcurrency({ SCHEDULER_LIGHT_CONCURRENCY: 'abc' }), 3, '非法值回落默认');
});

// ---------------------------------------------------------------- AC-1 观测批（docs/SYNC-FAILURE-MODES.md）

const FULL_ENV = {
  STEAM_ENABLED: '1',
  STEAM_API_KEY: '0123456789ABCDEF0123456789ABCDEF',
  SONKWO_ENABLED: '1',
  ITAD_ENABLED: '1',
  GOG_ENABLED: '1',
  HUMBLE_ENABLED: '1',
  DISCOVER_ENABLED: '1',
  PRUNE_ENABLED: '1',
  LOGS_PRUNE_ENABLED: '1',
  ALERTS_ENABLED: '1',
  IMAGES_ENABLED: '1',
  REPORT_ENABLED: '0',
};

test('AC1：auditJobs——缺 Key 提示 steam-accounts，被 *_ENABLED=0 关掉的任务逐条提示，配置齐全为空；catalog 转手动后不再报警', () => {
  const missingKey = auditJobs({ ...FULL_ENV, STEAM_API_KEY: '' });
  assert.ok(missingKey.some((w) => w.name === 'steam-accounts' && /STEAM_API_KEY/.test(w.reason)), '缺 Key 要提示 steam-accounts');
  // GA-2（docs/SYNC-PAGE-REDESIGN.md §3.7）：catalog 已转手动（MANUAL_JOBS），不再是「该有的定时任务」，
  // 可运行性由 manualJobsFromEnv 的 runnable/reason 表达（见下一条用例）。
  assert.ok(!missingKey.some((w) => w.name === 'catalog'), 'catalog 已转手动，不再进定时任务告警');

  const disabled = auditJobs({ ...FULL_ENV, STEAM_ENABLED: '0', SONKWO_ENABLED: '0' });
  assert.ok(disabled.some((w) => w.name === 'heat' && w.reason === 'STEAM_ENABLED=0'));
  assert.ok(disabled.some((w) => w.name === 'steam-prices' && w.reason === 'STEAM_ENABLED=0'));
  assert.ok(disabled.some((w) => w.name === 'sonkwo' && w.reason === 'SONKWO_ENABLED=0'));
  // 转手动 / 合并掉的任务即便配了开关也不再出现在告警里（不是「该有的定时任务」）
  for (const gone of ['catalog', 'logs', 'report', 'rename', 'explicit-backfill', 'images-backfill', 'search-tokens-rebuild']) {
    assert.ok(!disabled.some((w) => w.name === gone), `${gone} 不该出现在定时任务告警里（已转手动/合并）`);
  }

  assert.deepEqual(auditJobs(FULL_ENV), [], '配置齐全时不应有警告');
});

test('AC11：状态文件带健康面板字段（耗时/结果/失败原因）与 AC5 排队信息', () => {
  const file = join(tmpdir(), `scheduler-status-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  const jobs = jobsFromEnv({});
  const lastRunMs = new Map([['heat', Date.now() - 1000]]);
  const lastOutcome = new Map([['heat', { elapsedMs: 1234, result: 'failed', error: 'exit code 1' }]]);
  const waitingSince = new Map([['steam-status', { at: Date.now() - 5000, occupiedBy: 'steam-prices' }]]);
  writeStatusFile(jobs, { lastRunMs, health: new Map(), running: new Set(), tickMs: 60000, lastOutcome, waitingSince, file });
  try {
    const payload = JSON.parse(readFileSync(file, 'utf8'));
    const heat = payload.jobs.find((j) => j.name === 'heat');
    assert.equal(heat.lastElapsedMs, 1234);
    assert.equal(heat.lastResult, 'failed');
    assert.equal(heat.lastError, 'exit code 1');
    assert.equal(heat.waitingFor, null, '没在排队的任务不写 waitingFor');
    const status = payload.jobs.find((j) => j.name === 'steam-status');
    assert.equal(status.waitingFor.occupiedBy, 'steam-prices');
    assert.ok(status.waitingFor.since);
  } finally {
    rmSync(file, { force: true });
  }
});

test('默认任务表（GA-2：19 个定时任务 · 按 12 组顺序重排；合并 4 处 + 转手动 3 个），各自间隔', () => {
  // 19 个 = 配齐 STEAM_API_KEY + 提醒通道的生产形态（缺 Key 时 steam-accounts 不出现在表里，见下一条用例）
  const key = '0123456789ABCDEF0123456789ABCDEF';
  const jobs = jobsFromEnv({ STEAM_API_KEY: key, ALERT_WEBHOOK_URL: 'https://example.com/hook' });
  // GA-2（docs/SYNC-PAGE-REDESIGN.md §3.7）：26 → 19。被合并/转手动的不再出现：
  //   rename / search-tokens-rebuild / images-backfill / explicit-backfill（合并）、catalog / logs / report（转手动）。
  assert.deepEqual(jobs.map((j) => j.name), [
    'steam-prices', 'steam-status', 'rating-backfill', 'backfill', 'sonkwo', 'itad', 'gog', 'humble',
    'steam-discovery', 'discover', 'images', 'readmodel', 'prune', 'steam-accounts',
    'heat', 'app-release-sync', 'align-snapshot', 'proxy-probe', 'alerts',
  ]);
  assert.equal(jobs.length, 19, '定时任务恰好 19 个（不多不少）');
  assert.equal(jobsFromEnv({}).length, 18, '缺 STEAM_API_KEY 时少一个 steam-accounts（其余 18 个照旧）');
  // FR 批（docs/BACKUP-AS-FEATURE.md §2.1）：backup 已移出调度任务——不再定时自动跑、不再走 CLI 自动链路
  assert.ok(!jobs.some((j) => j.name === 'backup'), 'FR：backup 不在调度任务表（改回手动后台功能）');
  // GA-2：转手动 3 个 + 合并 4 处（合掉的连名字都不该在定时表里）
  for (const gone of ['catalog', 'logs', 'report', 'rename', 'explicit-backfill', 'images-backfill', 'search-tokens-rebuild', 'steam-claim']) {
    assert.ok(!jobs.some((j) => j.name === gone), `${gone} 不在定时任务表（转手动/已合并/手动按钮）`);
  }
  const interval = (name) => jobs.find((j) => j.name === name).intervalMin;
  assert.equal(interval('steam-prices'), 1440, 'Steam 价格默认每天刷新');
  assert.equal(interval('heat'), 10, 'FW 批：热度默认每 10 分钟一轮（100 款/轮 ≈ 14 天播种，稳态 30 天一轮）');
  assert.equal(interval('steam-discovery'), 30, 'FW 批：Steam 发现默认每 30 分钟一轮（10 页 + 10 回退/轮）');
  assert.equal(interval('steam-status'), 1440, 'Steam 状态判定默认每天一次（X 批）');
  assert.equal(interval('rating-backfill'), 1440, 'EF 批：内容分级回填默认每天一轮（cc=us 重采描述符）');
  assert.equal(interval('backfill'), 1440, 'BL 批：增量回填默认每天一轮（GA-2：并入 rename 的中文名）');
  assert.equal(interval('prune'), 1440, 'GA-2：清理保留定时但周（10080）→ 天（1440）');
  assert.equal(interval('readmodel'), 1440, 'AV 批：读模型对账默认每天一次（GA-2：并入搜索 token 增量重建）');
  assert.equal(interval('proxy-probe'), 30, 'GA-2：代理健康探测 10 → 30 分钟');
  assert.equal(interval('sonkwo'), 180, 'GA-2：杉果同步 60 → 180 分钟');
  assert.equal(interval('itad'), 1440);
  assert.equal(interval('gog'), 720);
  assert.equal(interval('humble'), 720);
  assert.equal(interval('discover'), 720);
  assert.equal(interval('alerts'), 360);
  assert.equal(interval('images'), 240, '封面图补缓存默认每 4 小时（GA-2：顺带补缺图）');
  assert.equal(interval('app-release-sync'), 60, 'GA-2：App Release 同步 15 → 60 分钟');
  assert.equal(interval('align-snapshot'), 120, 'GA-2：对齐审核快照后台生成 30 → 120 分钟');
  const args = (name) => jobs.find((j) => j.name === name).args;
  assert.deepEqual(args('discover'), ['discover', 'sonkwo', '--ahead', '60', '--max-misses', '12']);
  assert.deepEqual(
    args('images'),
    ['images', 'pull', '--limit', '500', '--sleep', '300', '--backfill-limit', '100', '--backfill-sleep', '1200'],
    'GA-2：images 每轮顺带补缺图（默认 100 款、限速 1.2s/请求，参数沿用 images-backfill 时代）',
  );
  assert.deepEqual(args('steam-prices'), ['sync', 'steam-prices', '--limit', '200000', '--batch', '5000'], 'EU-2：价格刷新默认每轮分批 5000（约 4–5 分钟，批间落断点）');
  assert.deepEqual(args('heat'), ['heat', '--limit', '100', '--sleep', '1700'], 'FW 批：每轮 100 款（轮内保持 1.7s/款 ≈ 2.8 分钟）');
  assert.deepEqual(args('steam-discovery'), ['steam-discovery', '--pages', '10', '--fallback', '10'], 'FW 批：每轮 10 页 + 10 条名称回退');
  assert.deepEqual(args('steam-status'), ['steam-status', '--limit', '20000', '--rate', '1500'], 'FP 批：状态判定默认每轮 2 万（env 可配 3–5 万）');
  assert.deepEqual(args('rating-backfill'), ['rating-backfill', '--limit', '20000', '--batch', '30', '--rate', '1500'], 'FP 批：分级回填默认每天上限 2 万、限速 1.5s/款（GA-2：含 strict 色情分级候选）');
  assert.deepEqual(args('backfill'), ['backfill', '--limit', '50000', '--batch', '100', '--sleep', '3000'], 'FP 批：回填默认每天上限 2 万');
  assert.deepEqual(args('prune'), ['prune']);
  assert.deepEqual(
    args('readmodel'),
    ['readmodel', 'check', '--sample', '200', '--fix', '--tokens-limit', '50000'],
    'B5 批：每日抽样 200 对账 + 自动修复；GA-2：收尾顺带重建搜索 token（每轮 5 万行上限）',
  );
  assert.deepEqual(args('proxy-probe'), ['probe', '--proxy'], 'BB 批：探测命令与参数');
  assert.ok(!jobsFromEnv({ PROXY_PROBE_ENABLED: '0' }).some((j) => j.name === 'proxy-probe'), 'BB 批：PROXY_PROBE_ENABLED=0 可关闭');
});

test('DL/GA-2 align-snapshot：默认开、120 分钟间隔、首轮延迟 30 秒；env 可覆盖；显式可关', () => {
  const def = jobsFromEnv({}).find((j) => j.name === 'align-snapshot');
  assert.ok(def, '默认启用（ALIGN_SNAPSHOT_ENABLED !== 0）');
  assert.deepEqual(def.args, ['align-snapshot'], 'CLI 子命令 args');
  assert.equal(def.intervalMin, 120, 'GA-2：默认每 120 分钟（原 30）');
  assert.equal(def.initialDelaySec, 30, '首轮延迟 30 秒（空表兜底生成）');

  const custom = jobsFromEnv({
    ALIGN_SNAPSHOT_INTERVAL_MIN: '10',
    ALIGN_SNAPSHOT_INITIAL_DELAY_SEC: '5',
  }).find((j) => j.name === 'align-snapshot');
  assert.equal(custom.intervalMin, 10, '间隔 env 可调');
  assert.equal(custom.initialDelaySec, 5, '首轮延迟 env 可调');

  assert.ok(!jobsFromEnv({ ALIGN_SNAPSHOT_ENABLED: '0' }).some((j) => j.name === 'align-snapshot'), 'ALIGN_SNAPSHOT_ENABLED=0 可关闭');
  // 失败原因进健康条：syncRunModeFor 按命令名取 mode
  assert.equal(syncRunModeFor({ name: 'align-snapshot', args: ['align-snapshot'] }), 'align-snapshot', '任务 → sync_runs mode 映射');
});

test('GA-2 目录同步：已转手动（不进调度器），CLI 命令与「立即运行」入口保留（manualJobsFromEnv）', () => {
  const key = '0123456789ABCDEF0123456789ABCDEF';
  assert.ok(!jobsFromEnv({ STEAM_API_KEY: key }).some((j) => j.name === 'catalog'), 'catalog 不再进定时任务表（转手动）');
  assert.ok(!jobsFromEnv({}).some((j) => j.name === 'catalog'), '没有 key 同样不出现');
  // 手动清单：参数与调度器时代一致（sync catalog），可运行性由 STEAM_ENABLED / STEAM_API_KEY 决定
  const on = manualJobsFromEnv({ STEAM_API_KEY: key }).find((j) => j.name === 'catalog');
  assert.deepEqual(on.args, ['sync', 'catalog'], 'CLI 参数不变（被合并/转手动任务的命令与参数不删）');
  assert.equal(on.runnable, true, '配了 key 可手动运行');
  const noKey = manualJobsFromEnv({}).find((j) => j.name === 'catalog');
  assert.equal(noKey.runnable, false, '缺 Key 时按钮置灰');
  assert.match(noKey.reason, /STEAM_API_KEY/, '给出不可运行原因');
  assert.equal(manualJobsFromEnv({ STEAM_API_KEY: key, STEAM_ENABLED: '0' }).find((j) => j.name === 'catalog').runnable, false, 'STEAM_ENABLED=0 也不可运行');
});

test('Steam 账号同步任务：有 STEAM_API_KEY 才出现，间隔/首轮延迟/账号间隔可覆盖', () => {
  const key = '0123456789ABCDEF';
  const job = jobsFromEnv({ STEAM_API_KEY: key }).find((j) => j.name === 'steam-accounts');
  assert.ok(job, '配了 key 应有账号同步任务');
  assert.deepEqual(job.args, ['steam-accounts', '--sleep', '1000']);
  assert.equal(job.intervalMin, 1440, '默认每天同步一次绑定账号');
  assert.equal(job.initialDelaySec, 1500);

  assert.ok(!jobsFromEnv({}).some((j) => j.name === 'steam-accounts'), '没有 key 不该出现账号同步任务');
  assert.ok(
    !jobsFromEnv({ STEAM_API_KEY: key, STEAM_ENABLED: '0' }).some((j) => j.name === 'steam-accounts'),
    'STEAM_ENABLED=0 时关闭',
  );

  const custom = jobsFromEnv({
    STEAM_API_KEY: key,
    STEAM_ACCOUNTS_INTERVAL_MIN: '60',
    STEAM_ACCOUNTS_INITIAL_DELAY_SEC: '30',
    STEAM_ACCOUNTS_SLEEP_MS: '2000',
  }).find((j) => j.name === 'steam-accounts');
  assert.deepEqual(custom.args, ['steam-accounts', '--sleep', '2000']);
  assert.equal(custom.intervalMin, 60);
  assert.equal(custom.initialDelaySec, 30);
});

test('FJ steam-claim：已移出定时任务，steamClaimArgs 只在配置齐全时返回命令（后台手动按钮用）', () => {
  assert.ok(
    !jobsFromEnv({ STEAM_CLAIM_USERNAME: 'admin', STEAM_CLAIM_STEAM_ID: '76561198000000000' }).some((j) => j.name === 'steam-claim'),
    'FJ 批：steam-claim 不再出现在定时任务表',
  );
  assert.equal(steamClaimArgs({}), null, '未配置返回 null');
  assert.equal(steamClaimArgs({ STEAM_CLAIM_USERNAME: 'admin' }), null, '缺 SteamID 返回 null');
  assert.equal(steamClaimArgs({ STEAM_CLAIM_STEAM_ID: '76561198000000000' }), null, '缺用户名返回 null');
  assert.deepEqual(
    steamClaimArgs({ STEAM_CLAIM_USERNAME: 'admin', STEAM_CLAIM_STEAM_ID: '76561198000000000' }),
    ['steam-claim', 'admin', '76561198000000000'],
    '配置齐全返回 CLI 命令（trim 后）',
  );
});

test('重写名字：已合并进 backfill（不再单独定时），CLI 命令与参数保留可手动跑', () => {
  const jobs = jobsFromEnv({ STEAM_ENABLED: '1' });
  assert.ok(!jobs.some((j) => j.name === 'rename'), 'GA-2：rename 不再进定时任务表（并入 backfill 顺带写中文名）');
  // 被合并任务的 CLI 命令与参数不删：ops 域仍然注册 rename 命令，参数解析（--limit/--batch/--sleep）仍在
  const ops = readFileSync(new URL('../src/cli/ops.js', import.meta.url), 'utf8');
  assert.match(ops, /rename:\s*cmdRename/, 'CLI rename 命令仍注册（兼容「仍可手动跑」）');
  assert.match(ops, /async function cmdRename\(\)/, 'cmdRename 实现保留');
  assert.match(ops, /cmdRename\(\)\s*\{[\s\S]{0,400}?flag\('limit', '200000'\)/, 'CLI rename 的 --limit 参数解析保留（命令与参数不删）');
  // STEAM_ENABLED=0 时 Steam 重任务整体关闭
  const off = jobsFromEnv({ STEAM_ENABLED: '0' });
  assert.ok(!off.some((j) => j.name === 'steam-prices'));
  assert.ok(!off.some((j) => j.name === 'heat'));
  assert.ok(!off.some((j) => j.name === 'backfill'), 'backfill 也随 STEAM_ENABLED=0 关闭（合并后的中文名一起停）');
});

test('GA-2 价格报表：已转手动（不受提醒通道影响进调度器），manualJobsFromEnv 仍受通道/开关约束', () => {
  assert.ok(!jobsFromEnv({ ALERT_WEBHOOK_URL: 'https://example.com/hook' }).some((j) => j.name === 'report'), 'GA-2：report 不再进定时任务表');
  const withChannel = manualJobsFromEnv({ ALERT_WEBHOOK_URL: 'https://example.com/hook' }).find((j) => j.name === 'report');
  assert.ok(withChannel, '手动清单里有 report');
  assert.deepEqual(withChannel.args, ['report', 'price', '--hours', '24', '--notify'], 'CLI 参数与调度器时代一致');
  assert.equal(withChannel.runnable, true, '有提醒通道可手动运行');

  const noChannel = manualJobsFromEnv({}).find((j) => j.name === 'report');
  assert.equal(noChannel.runnable, false, '没有通道时不可运行（reason 提示）');
  assert.match(noChannel.reason, /提醒通道/, '原因：未配置提醒通道');

  const disabled = manualJobsFromEnv({ ALERT_WEBHOOK_URL: 'https://example.com/hook', REPORT_ENABLED: '0' }).find((j) => j.name === 'report');
  assert.equal(disabled.runnable, false, 'REPORT_ENABLED=0 可关闭');
  assert.equal(disabled.reason, 'REPORT_ENABLED=0');
});

test('GA-2 日志清理：已转手动（不进调度器），CLI 命令保留；prune 保留定时但改天级', () => {
  assert.ok(!jobsFromEnv({}).some((j) => j.name === 'logs'), 'logs 不再进定时任务表');
  const logs = manualJobsFromEnv({}).find((j) => j.name === 'logs');
  assert.deepEqual(logs.args, ['logs', 'prune', '--days', '7'], 'CLI 命令与参数不删（仍可手动跑）');
  assert.equal(logs.runnable, true, '默认可手动运行');
  assert.equal(manualJobsFromEnv({ LOGS_PRUNE_ENABLED: '0' }).find((j) => j.name === 'logs').runnable, false, 'LOGS_PRUNE_ENABLED=0 可关');
  // prune 例外：保留定时、周（10080）→ 天（1440）
  assert.equal(jobsFromEnv({}).find((j) => j.name === 'prune').intervalMin, 1440, 'GA-2：prune 每天一次');
  assert.ok(!jobsFromEnv({ PRUNE_ENABLED: '0' }).some((j) => j.name === 'prune'), 'PRUNE_ENABLED=0 仍可关闭');
});

test('GA-2 手动任务清单：catalog / logs / report / steam-claim 四项 + manualJobByName 取参', () => {
  const list = manualJobsFromEnv({ STEAM_API_KEY: '0123456789ABCDEF0123456789ABCDEF', STEAM_CLAIM_USERNAME: 'admin', STEAM_CLAIM_STEAM_ID: '76561198000000000' });
  assert.deepEqual(list.map((j) => j.name), ['catalog', 'logs', 'report', 'steam-claim'], '手动任务恰好 4 个（demo 手动组一致）');
  assert.ok(list.every((j) => typeof j.label === 'string' && j.label.length), '每个都有中文 label（前端直接渲染）');
  assert.deepEqual(list.find((j) => j.name === 'steam-claim').args, ['steam-claim', 'admin', '76561198000000000'], 'steam-claim 参数来自 steamClaimArgs');
  assert.equal(manualJobByName('logs', {}).name, 'logs', '按名取任务');
  assert.equal(manualJobByName('nope', {}), null, '未知任务返回 null（端点 404）');
});

test('没配任何提醒通道时 alerts 只做只读检查，不标记已通知', () => {
  assert.deepEqual(jobsFromEnv({}).find((j) => j.name === 'alerts').args, ['alerts']);
  assert.deepEqual(jobsFromEnv({ ALERT_WEBHOOK_URL: 'https://example.com/hook' }).find((j) => j.name === 'alerts').args, [
    'alerts',
    '--mark',
  ]);
  // 企业微信 / 邮件任一配好，也应该在检查后标记
  assert.deepEqual(jobsFromEnv({ WECOM_WEBHOOK_URL: 'https://qyapi.weixin.qq.com/x' }).find((j) => j.name === 'alerts').args, ['alerts', '--mark']);
  assert.deepEqual(
    jobsFromEnv({ SMTP_HOST: 'smtp.example.com', ALERT_EMAIL_TO: 'a@x.com' }).find((j) => j.name === 'alerts').args,
    ['alerts', '--mark'],
  );
});

test('环境变量能改间隔与首轮延迟', () => {
  const jobs = jobsFromEnv({ STEAM_PRICE_INTERVAL_MIN: '15', SONKWO_INITIAL_DELAY_SEC: '5' });
  assert.equal(jobs.find((j) => j.name === 'steam-prices').intervalMin, 15);
  assert.equal(jobs.find((j) => j.name === 'sonkwo').initialDelaySec, 5);
});

test('AB 批：steam-status 的 limit 与 initialDelaySec 读环境变量（Y 批设置项水合）', () => {
  const jobs = jobsFromEnv({ STEAM_STATUS_LIMIT: '8000', STEAM_STATUS_INITIAL_DELAY_SEC: '1800' });
  const job = jobs.find((j) => j.name === 'steam-status');
  assert.deepEqual(job.args, ['steam-status', '--limit', '8000', '--rate', '1500'], 'limit 从 env 读');
  assert.equal(job.initialDelaySec, 1800, 'initialDelaySec 从 env 读');
});

test('显式禁用或间隔为 0 的任务会被剔除', () => {
  const jobs = jobsFromEnv({
    ITAD_ENABLED: '0',
    STEAM_PRICE_INTERVAL_MIN: '0',
    STEAM_STATUS_INTERVAL_MIN: '0',
    GOG_ENABLED: '0',
    HUMBLE_ENABLED: '0',
    DISCOVER_ENABLED: '0',
    LOGS_PRUNE_ENABLED: '0',
    IMAGES_ENABLED: '0',
    READMODEL_ENABLED: '0',
    PROXY_PROBE_ENABLED: '0',
  });
  // GA-2：定时表只剩 19 个——剔除 itad / steam-prices / steam-status / gog / humble / discover / images /
  // readmodel / proxy-probe 后剩 9 个（无 STEAM_API_KEY 时 steam-accounts 本来就不出现；
  // logs 已转手动不在表内，LOGS_PRUNE_ENABLED 自然无影响）
  assert.deepEqual(jobs.map((j) => j.name), ['rating-backfill', 'backfill', 'sonkwo', 'steam-discovery', 'prune', 'heat', 'app-release-sync', 'align-snapshot', 'alerts']);
});

test('从未跑过的任务在 initialDelay 之后才算到点', () => {
  const jobs = jobsFromEnv({ STEAM_INITIAL_DELAY_SEC: '30', SONKWO_INITIAL_DELAY_SEC: '180', PROXY_PROBE_ENABLED: '0', ALIGN_SNAPSHOT_ENABLED: '0' });
  const startedMs = 1_000_000;
  const lastRunMs = new Map();

  assert.equal(dueJobs(jobs, { nowMs: startedMs, startedMs, lastRunMs }).length, 0);
  assert.equal(dueJobs(jobs, { nowMs: startedMs + 29_000, startedMs, lastRunMs }).length, 0);
  assert.deepEqual(
    dueJobs(jobs, { nowMs: startedMs + 31_000, startedMs, lastRunMs }).map((j) => j.name),
    ['steam-prices'],
  );
  assert.deepEqual(
    dueJobs(jobs, { nowMs: startedMs + 181_000, startedMs, lastRunMs }).map((j) => j.name),
    ['steam-prices', 'sonkwo'],
  );
});

test('跑过的任务按间隔再次到点', () => {
  const jobs = jobsFromEnv({});
  const startedMs = 0;
  const steam = jobs[0];
  const lastRunMs = new Map([['steam-prices', 1_000_000]]);

  assert.equal(dueJobs([steam], { nowMs: 1_000_000 + 59 * 60_000, startedMs, lastRunMs }).length, 0);
  assert.equal(dueJobs([steam], { nowMs: 1_000_000 + 1440 * 60_000, startedMs, lastRunMs }).length, 1);
});

test('唯一一个跑过的任务不影响其它任务的首次触发', () => {
  const jobs = jobsFromEnv({ SONKWO_INITIAL_DELAY_SEC: '60', ALIGN_SNAPSHOT_ENABLED: '0' });
  const startedMs = 0;
  const lastRunMs = new Map([['steam-prices', 500]]);
  const due = dueJobs(jobs, { nowMs: 60_000, startedMs, lastRunMs });
  assert.deepEqual(due.map((j) => j.name), ['sonkwo']);
});

test('describeSchedule 能生成可读描述', () => {
  const text = describeSchedule(jobsFromEnv({}));
  assert.match(text, /steam-prices 每 1440 分钟/);
  assert.match(text, /itad 每 1440 分钟/);
});

test('通用参数会透传给子任务（--db 不能丢）', () => {
  assert.deepEqual(
    forwardedArgs(['node', 'scheduler.js', '--db', 'pglite:./data/pgdata', '--level', 'debug']),
    ['--db', 'pglite:./data/pgdata', '--level', 'debug'],
  );
  assert.deepEqual(forwardedArgs(['node', 'scheduler.js', '--db']), [], '缺值时不透传');
  assert.deepEqual(forwardedArgs(['node', 'scheduler.js', '--db', '--level', 'info']), ['--level', 'info']);
  assert.deepEqual(forwardedArgs(['node', 'scheduler.js']), []);
});

test('熔断：连失败到阈值才打开，成功后立刻复位', () => {
  const t0 = 1_000_000;
  let state = { failures: 0, openUntil: null };

  state = recordJobResult(state, { code: 1, nowMs: t0 });
  assert.equal(state.failures, 1);
  assert.equal(isCircuited(state, t0), false, '一次失败不该熔断');

  state = recordJobResult(state, { code: 1, nowMs: t0 + 1000 });
  assert.equal(state.failures, 2);
  assert.equal(isCircuited(state, t0 + 1000), false);

  state = recordJobResult(state, { code: 1, nowMs: t0 + 2000 });
  assert.equal(state.failures, 3);
  assert.equal(state.opened, true);
  assert.equal(isCircuited(state, t0 + 3000), true, '达到阈值后应熔断');

  const success = recordJobResult(state, { code: 0, nowMs: t0 + 4000 });
  assert.equal(success.failures, 0);
  assert.equal(success.openUntil, null);
  assert.equal(isCircuited(success, t0 + 4000), false, '成功一次即复位');
});

test('熔断窗口到期后自动恢复', () => {
  const t0 = 1_000_000;
  const state = { failures: CIRCUIT.threshold, openUntil: t0 + CIRCUIT.cooldownMs };
  assert.equal(isCircuited(state, t0 + CIRCUIT.cooldownMs - 1), true);
  assert.equal(isCircuited(state, t0 + CIRCUIT.cooldownMs), false);
});

test('E4 日志 schema：jobFailedReason 稳定短码（75 软退出 / 真实原因 / 回退退出码）', () => {
  assert.equal(jobFailedReason(75, null), 'http_429_soft_exit');
  assert.equal(jobFailedReason(1, 'HTTP 502 Bad Gateway'), 'HTTP 502 Bad Gateway');
  assert.equal(jobFailedReason(1, null), 'exit_1', '取不到 sync_runs 原因时回退退出码');
  assert.equal(jobFailedReason(-1, null), 'exit_-1');
});

test('采集成功后自动重建曲线页：失败不触发、非采集任务不触发、可关闭', () => {
  assert.deepEqual(followUpArgs('sonkwo', 0, {}), ['chart']);
  assert.deepEqual(followUpArgs('gog', 0, {}), ['chart']);
  assert.deepEqual(followUpArgs('discover', 0, {}), ['chart']);
  assert.deepEqual(followUpArgs('rename', 0, {}), ['chart'], '重写名字后也要重建页面');
  assert.deepEqual(followUpArgs('backfill', 0, {}), ['chart'], '增量回填写入报价后也要重建页面');

  assert.equal(followUpArgs('sonkwo', 1, {}), null, '任务失败不该重建');
  assert.equal(followUpArgs('alerts', 0, {}), null, '提醒任务不重建');
  assert.equal(followUpArgs('sonkwo', 0, { CHART_ON_SYNC: '0' }), null, 'CHART_ON_SYNC=0 关闭');
});

test('状态文件：从未跑过的任务 nextRunAt 按首轮延迟计算，跑过的按间隔', () => {
  const jobs = [{ name: 'rename', intervalMin: 10080, initialDelaySec: 7200 }];
  const file = join(tmpdir(), `scheduler-status-${Date.now()}.json`);
  try {
    writeStatusFile(jobs, { lastRunMs: new Map(), health: new Map(), running: new Set(), file });
    const p1 = JSON.parse(readFileSync(file, 'utf8'));
    const now = Date.now();
    const first = new Date(p1.jobs[0].nextRunAt).getTime();
    assert.ok(Math.abs(first - (now + 7200_000)) < 60_000, '首轮应为 now + 7200s，而不是 now + 一周');

    const last = now - 1000;
    writeStatusFile(jobs, { lastRunMs: new Map([['rename', last]]), health: new Map(), running: new Set(), file });
    const p2 = JSON.parse(readFileSync(file, 'utf8'));
    const second = new Date(p2.jobs[0].nextRunAt).getTime();
    assert.ok(Math.abs(second - (last + 10080 * 60_000)) < 60_000, '跑过的按间隔计算');
  } finally {
    rmSync(file, { force: true });
  }
});

test('X 批：steam-status 归入重任务集合（与价格/热度/回填共用单槽，串行互斥）', () => {
  assert.ok(STEAM_HEAVY.has('steam-status'), 'steam-status 必须走重任务槽');
  assert.ok(STEAM_HEAVY.has('steam-prices'));
  assert.ok(STEAM_HEAVY.has('heat'));
  assert.ok(!STEAM_HEAVY.has('sonkwo'), '杉果仍是轻任务');
  assert.ok(!STEAM_HEAVY.has('alerts'), '提醒仍是轻任务');
});

test('X 批：重任务占用单槽期间轻任务照常派发（P0-1 回归）', () => {
  const key = '0123456789ABCDEF';
  const due = jobsFromEnv({ STEAM_API_KEY: key });
  const running = new Set(['steam-prices']);
  const plan = planTick({ due, heavySlot: 'steam-prices', running, lightMax: 20 });
  assert.equal(plan.heavy.length, 0, '重任务槽被占时不再排新的重任务');
  const lightNames = plan.light.map((j) => j.name);
  assert.ok(lightNames.includes('sonkwo'), 'steam-prices 跑 90 分钟期间 sonkwo 不被饿死');
  assert.ok(lightNames.includes('alerts'), 'alerts 不被饿死');
  assert.ok(lightNames.includes('steam-accounts'), 'steam-accounts 不被饿死');
  assert.ok(lightNames.includes('gog'), 'gog 不被饿死');
  assert.ok(plan.light.every((j) => !STEAM_HEAVY.has(j.name)), '轻任务列表不含重任务');
  assert.ok(!lightNames.includes('steam-prices'), '运行中的任务不重复派发');

  const plan2 = planTick({ due, heavySlot: null, running: new Set(), lightMax: 3 });
  assert.ok(plan2.heavy.some((j) => j.name === 'steam-prices'), '空槽时重任务可派发');
  assert.ok(plan2.heavy.some((j) => j.name === 'steam-status'), 'steam-status 走重任务槽');

  // 并行上限只约束轻任务：lightMax=1 时只发一个受上限的轻任务（prune/app-release-sync 等非重非轻不受上限；
  // FP 批：backup/logs 已移入 heavyMaint 槽，不再是轻任务——此处不传 heavyGroups 退化为旧行为验证）
  const plan3 = planTick({ due, heavySlot: 'heat', running: new Set(['heat']), lightMax: 1 });
  const lightJobs3 = plan3.light.filter((j) =>
    ['sonkwo', 'itad', 'gog', 'humble', 'discover', 'steam-accounts', 'alerts', 'images', 'images-backfill'].includes(j.name),
  );
  assert.equal(lightJobs3.length, 1, 'lightMax=1 只发一个受上限的轻任务');
  assert.equal(plan3.heavy.length, 0, 'heat 占槽时不排其它重任务');
});

test('X 批：重启后 lastRunMs 从 sync_runs 恢复，坏行跳过', () => {
  const map = lastRunMsFromRows([
    { mode: 'steam-prices', last: '2026-11-05T04:00:00Z' },
    { mode: 'steam-status', last: '2026-11-05T03:00:00Z' },
    { mode: 'sonkwo', last: null },
    { mode: 'heat', last: 'not-a-date' },
    { mode: 42, last: '2026-11-05T02:00:00Z' },
    { mode: '', last: '2026-11-05T02:00:00Z' },
  ]);
  assert.equal(map.get('steam-prices'), Date.parse('2026-11-05T04:00:00Z'));
  assert.equal(map.get('steam-status'), Date.parse('2026-11-05T03:00:00Z'));
  assert.equal(map.has('sonkwo'), false, 'null 视为没跑过，不恢复');
  assert.equal(map.has('heat'), false, '非法时间不恢复');
  assert.equal(map.has('42'), false, 'mode 必须是字符串');
  assert.equal(map.has(''), false, '空 mode 不恢复');

  // 恢复后按"最近一次 + 间隔"计时，而不是从头按首轮延迟
  const jobs = [{ name: 'steam-prices', intervalMin: 1440, initialDelaySec: 600 }];
  const due = dueJobs(jobs, { nowMs: Date.parse('2026-11-05T04:00:00Z') + 59 * 60_000, startedMs: 0, lastRunMs: map });
  assert.equal(due.length, 0, '恢复的任务没有到点不重跑');
  const due2 = dueJobs(jobs, { nowMs: Date.parse('2026-11-05T04:00:00Z') + 1440 * 60_000, startedMs: 0, lastRunMs: map });
  assert.equal(due2.length, 1, '到间隔后才重跑');
});

test('AC-4/FP：默认声明 2 万后每日预算超 24h 自动缩 steam-status；显式配置（env/设置页）不缩', () => {
  const b = steamDailyBudgetMinutes({});
  assert.ok(b.total > 0);
  assert.ok(b.total > 1440, 'FP 提速后默认声明值超预算（' + Math.round(b.total) + ' 分钟）——预算机制自动缩量保护串行槽');
  const events = [];
  const logger = { warn: (e, f) => events.push([e, f]) };

  // 未显式配置（默认值）：自动缩 steam-status 回预算内并告警
  const { jobs, budget, adjusted } = applySteamBudget(jobsFromEnv({}), {}, logger);
  assert.equal(adjusted, true, '默认值超预算 → 自动缩量');
  assert.ok(budget.total > 1440, '预算明细可供诊断');
  const status = jobs.find((j) => j.name === 'steam-status');
  const limitIdx = status.args.indexOf('--limit');
  const newLimit = Number(status.args[limitIdx + 1]);
  assert.ok(newLimit < STEAM_STATUS_LIMIT_DEFAULT, 'steam-status 被降频（' + newLimit + '）');
  const after = steamDailyBudgetMinutes({ STEAM_STATUS_LIMIT: String(newLimit) });
  assert.ok(after.total <= 1440, '调整后回到预算内（' + Math.round(after.total) + ' 分钟）');
  assert.ok(events.some(([e]) => e === 'scheduler.budget_exceeded'), '告警日志');

  // 显式配置（env/设置页保存过非默认值）：尊重配置不自动缩量（FP 验收 4：env 可配 3–5 万）
  const env4w = { STEAM_STATUS_LIMIT: '40000' };
  const r2 = applySteamBudget(jobsFromEnv(env4w), env4w, logger, null, { explicitSteamStatusLimit: true });
  assert.equal(r2.adjusted, false, '显式配置 4 万不被预算吞掉');
  const status2 = r2.jobs.find((j) => j.name === 'steam-status');
  assert.equal(status2.args[status2.args.indexOf('--limit') + 1], '40000', '显式配置的 limit 原样保留');

  // heat 每轮 150 款（默认 100，仍能靠缩 status 回预算）：超预算自动缩（others 自身仍在预算内，缩 status 可回预算）
  const env2 = { STEAM_HEAT_LIMIT: '150', STEAM_STATUS_RATE_MS: '1500' };
  const r3 = applySteamBudget(jobsFromEnv(env2), env2, logger);
  assert.equal(r3.adjusted, true);
  const status3 = r3.jobs.find((j) => j.name === 'steam-status');
  assert.ok(Number(status3.args[status3.args.indexOf('--limit') + 1]) < STEAM_STATUS_LIMIT_DEFAULT, '超预算仍自动缩 status');
  const after3 = steamDailyBudgetMinutes({ ...env2, STEAM_STATUS_LIMIT: status3.args[status3.args.indexOf('--limit') + 1] });
  assert.ok(after3.total <= 1440, '调整后回到预算内（' + Math.round(after3.total) + ' 分钟）');
});

test('B3：实测耗时优先——steamDailyBudgetMinutes 用 sync_runs 平均秒折算每日预算，缺样本回落理论值', () => {
  const env = {};
  const theo = steamDailyBudgetMinutes(env);
  assert.ok(theo.total > 0, '无实测时理论预算可用');
  // 实测：五个 mode 各给平均秒（steam-status 实测 300s/轮 vs 理论 5h，证明预算跟着实测走）
  // GA-2：explicit-backfill 已并入 rating-backfill（不单独计预算），实测表里也不该再有它
  const observed = new Map([
    ['steam-prices', 60],
    ['heat', 120],
    ['steam-status', 300],
    ['backfill', 600],
    ['rating-backfill', 30],
  ]);
  const obs = steamDailyBudgetMinutes(env, observed);
  assert.equal(obs.priceMin, 1, '价格：60s × 1 轮/天 = 1 分钟');
  assert.equal(obs.heatMin, 288, '热度：120s × 144 轮/天（FW 批默认 10 分钟间隔）= 288 分钟');
  assert.equal(obs.statusMin, 5, '状态：300s × 1 轮/天 = 5 分钟');
  assert.equal(obs.backfillDailyMin, 10, '回填：600s × 1 轮/天 = 10 分钟');
  assert.equal(obs.ratingBackfillDailyMin, 0.5, 'EF 分级回填：30s × 1 轮/天 = 0.5 分钟（GA-2 含 strict 分支）');
  assert.equal(obs.explicitBackfillDailyMin, undefined, 'GA-2：explicit-backfill 不再单独计预算（合并进 rating-backfill）');
  assert.equal(obs.total, 288 + 16.5, '总预算 = 实测之和（不再按理论常数）');
  // 缺样本回落理论：只有 heat 有实测，其余回落
  const partial = steamDailyBudgetMinutes(env, new Map([['heat', 0.1]]));
  assert.equal(partial.heatMin, (0.1 * (1440 / 10)) / 60, 'heat 用实测（0.1s × 144 轮/天）');
  assert.equal(partial.priceMin, theo.priceMin, '缺实测的 mode 回落理论值');
  // 非法实测值（0/负数/NaN）当没有样本
  const junk = steamDailyBudgetMinutes(env, new Map([['steam-prices', 0], ['heat', -5], ['steam-status', Number.NaN]]));
  assert.equal(junk.total, theo.total, '非法实测值全部回落理论值');
});

test('B3：applySteamBudget 预算来源实测——实测超预算同样触发缩量并标注 source', () => {
  const env = {};
  // 实测把总预算推过 24h：status 实测 30h/轮
  const observed = new Map([
    ['steam-prices', 60],
    ['heat', 120],
    ['steam-status', 30 * 3600],
    ['backfill', 600],
  ]);
  const events = [];
  const logger = { warn: (e, f) => events.push([e, f]) };
  const { jobs, budget, adjusted } = applySteamBudget(jobsFromEnv(env), env, logger, observed);
  assert.equal(adjusted, true, '实测超预算也要缩量');
  assert.ok(budget.total > 1440, '实测总预算超过 24h');
  assert.equal(events[0][1].source, 'observed', '告警标注预算来源=实测');
  const status = jobs.find((j) => j.name === 'steam-status');
  const limitIdx = status.args.indexOf('--limit');
  assert.ok(Number(status.args[limitIdx + 1]) < STEAM_STATUS_LIMIT_DEFAULT, 'steam-status 被降频（FP 默认声明 2 万，超预算仍缩）');
  // 显式配置不缩（FP：env/设置页配置优先于预算）
  const okExplicit = applySteamBudget(jobsFromEnv({ STEAM_STATUS_LIMIT: '40000' }), { STEAM_STATUS_LIMIT: '40000' }, logger, observed, { explicitSteamStatusLimit: true });
  assert.equal(okExplicit.adjusted, false, '显式配置 4 万不缩');
  // 实测全部在预算内时不动
  const ok = applySteamBudget(jobsFromEnv({}), {}, logger, new Map([
    ['steam-prices', 60],
    ['heat', 120],
    ['steam-status', 300],
    ['backfill', 600],
    ['rating-backfill', 30],
  ]));
  assert.equal(ok.adjusted, false, '实测预算内不调整');
});

test('B3：jobRuntimeEstimates 只覆盖五个 Steam 重任务，obsSec 来自实测、无实测为 null', () => {
  const jobs = jobsFromEnv({});
  const observed = new Map([['heat', 42]]);
  const est = jobRuntimeEstimates(jobs, {}, observed);
  // GA-2：explicit-backfill 不再定时 → 不再出现在任务卡估算里（并入 rating-backfill）
  assert.deepEqual([...est.keys()].sort(), ['backfill', 'heat', 'rating-backfill', 'steam-prices', 'steam-status'].sort(), '只给五个 Steam 重任务');
  const heat = est.get('heat');
  assert.equal(heat.obsSec, 42, '实测秒透传');
  assert.equal(heat.estSec, theoreticalRunSeconds({}).heat, '理论估算保留');
  assert.equal(est.get('steam-prices').obsSec, null, '无实测 obsSec=null（任务卡标注「理论」）');
  assert.ok(!est.has('catalog'), 'catalog 不在预算口径内');
  assert.ok(!est.has('explicit-backfill'), 'GA-2：explicit-backfill 不在预算口径内（已合并）');
});

test('B3：writeStatusFile 带 estimate 字段，前端任务卡显示实际/估算差（静态锁）', () => {
  const jobs = jobsFromEnv({});
  const estimates = jobRuntimeEstimates(jobs, {}, new Map([['heat', 42]]));
  const file = join(tmpdir(), `b3-status-${Date.now()}.json`);
  writeStatusFile(jobs, { lastRunMs: new Map(), health: new Map(), running: new Set(), estimates, file });
  const payload = JSON.parse(readFileSync(file, 'utf8'));
  const heat = payload.jobs.find((j) => j.name === 'heat');
  assert.deepEqual(heat.estimate, { estSec: theoreticalRunSeconds({}).heat, obsSec: 42 }, '状态文件带 estimate');
  const sonkwo = payload.jobs.find((j) => j.name === 'sonkwo');
  assert.equal(sonkwo.estimate, null, '非预算任务不带 estimate');
  // 前端接线（静态）：任务表显示「估算」与差值文案
  // GA-1（docs/SYNC-PAGE-REDESIGN.md）：任务组表搬到 components/sync/TaskGroupTable.vue（口径不变）
  const syncTable = readFileSync(new URL('../frontend/src/components/sync/TaskGroupTable.vue', import.meta.url), 'utf8');
  const syncUi = readFileSync(new URL('../frontend/src/composables/useSyncAdmin.js', import.meta.url), 'utf8');
  assert.match(syncTable, /估算 \{\{ fmtDur\(Math\.round\(\(s\.estimate\.obsSec \?\? s\.estimate\.estSec\) \* 1000\)\) \}\}\{\{ s\.estimate\.obsSec == null \? '（理论）' : '' \}\}/, '任务卡显示估算（无实测样本时标注「理论」）');
  assert.match(syncTable, /s\.estimate/, '子步骤行透传 estimate 字段');
  assert.match(syncUi, /estimate: j\.estimate \|\| null/, 'stepRow 透传 estimate（与状态文件同口径）');
});

test('AC-9/BL-1：回填候选新游戏优先 + 四态排除 + 默认每天 5000（静态断言）', () => {
  const cli = readFileSync(new URL('../src/cli.js', import.meta.url), 'utf8');
  // CO-5/B4-2 第十二轮：cmdBackfill 已随 cli 运维类域拆到 src/cli/ops.js，断言按新落点指向
  const cliOps = readFileSync(new URL('../src/cli/ops.js', import.meta.url), 'utf8');
  assert.match(cliOps, /listBackfillCandidates/, '回填候选走共享谓词 db.listBackfillCandidates');
  // CO-5/B4-2 第十轮：sync steamall 已随 cli 同步类域拆走——该排序 SQL 在 cli.js 归零、
  // 只存在于 src/store/cli-sync-repository.js（steamall 一处，防双实现）。
  assert.equal((cli.match(/order by g\.created_at desc nulls last, g\.id desc limit/g) || []).length, 0, 'cli.js 不再有 steamall 排序（已拆到 cli 同步域）');
  const cliSyncRepo = readFileSync(new URL('../src/store/cli-sync-repository.js', import.meta.url), 'utf8');
  assert.equal((cliSyncRepo.match(/order by g\.created_at desc nulls last, g\.id desc limit/g) || []).length, 1, '该排序只在 cli 同步域 repository（steamall 一处）');
  const pg = readFileSync(new URL('../src/store/pg.js', import.meta.url), 'utf8');
  assert.match(pg, /order by \(sq\.steam_appid is not null\) desc, sq\.attempts asc nulls last, g\.created_at desc nulls last, g\.id desc limit/, 'FP 批：429 队列优先，其余回填按收录时间倒序（谓词在 pg.js）');
  assert.match(pg, /coalesce\(g\.steam_status, ''\) not in \('free', 'coming_soon', 'region_locked', 'not_found', 'delisted', 'removed'\)/, 'BL-1：候选排除四态 + 下架/消失（2026-12-02）');
  assert.match(pg, /no_price/, 'BL 批：no_price 保留说明存在');
  const sched = readFileSync(new URL('../src/scheduler.js', import.meta.url), 'utf8');
  assert.match(sched, /STEAM_BACKFILL_LIMIT, 50000/, 'FP 批：回填默认上限 50000（env 可配）');
  assert.match(sched, /STEAM_BACKFILL_INTERVAL_MIN, 1440/, 'BL 批：回填默认每天一轮');
});

test('BL-2：429 软退出（exit 75）不计失败、不熔断；重排 1 小时/连续 3 次放弃/成功清零；dueJobs 支持重排到期', () => {
  let state = { failures: 2, openUntil: null };
  state = recordJobResult(state, { code: 75, nowMs: 1000 });
  assert.equal(state.failures, 2, 'partial 不增加 failures');
  assert.equal(state.opened, false, 'partial 不熔断');
  state = recordJobResult(state, { code: 1, nowMs: 2000 });
  assert.equal(state.failures, 3, '真失败照常累计');

  const t0 = Date.parse('2026-11-13T00:00:00Z');
  let retry = applyRetry({}, { job: 'backfill', code: 75, nowMs: t0 });
  assert.equal(Date.parse(retry.backfill.at), t0 + 3600_000, 'partial 后 1 小时重排');
  assert.equal(retry.backfill.streak, 1);
  retry = applyRetry(retry, { job: 'backfill', code: 75, nowMs: t0 });
  assert.equal(retry.backfill.streak, 2);
  retry = applyRetry(retry, { job: 'backfill', code: 75, nowMs: t0 });
  assert.equal(retry.backfill, undefined, '连续 3 次 partial 放弃重排，等正常日轮');
  retry = applyRetry({ backfill: { at: 'x', streak: 1 } }, { job: 'backfill', code: 0, nowMs: t0 });
  assert.equal(retry.backfill, undefined, '成功一次清零 retry/streak');

  const jobs = [{ name: 'backfill', intervalMin: 1440, initialDelaySec: 600 }];
  const lastRunMs = new Map([['backfill', t0]]);
  const retryState = { backfill: { at: new Date(t0 + 3600_000).toISOString() } };
  assert.equal(dueJobs(jobs, { nowMs: t0 + 59 * 60_000, startedMs: t0, lastRunMs, retry: retryState }).length, 0, '正常到期与重排都未到');
  assert.equal(dueJobs(jobs, { nowMs: t0 + 3600_000, startedMs: t0, lastRunMs, retry: retryState }).length, 1, '重排时间到了即 due（即使未到正常间隔）');
});

// FW-3（docs/SLOW-SYNC.md §1.3 决策 14、§3.1、§8 验收 2/3）：exit 76 = 403 收尾——partial、不熔断、不重排。
// 反向自检口径：把 recordJobResult 的 76 从软退出分支删掉 → failures 断言红；
// 把 applyRetry 的 76 分支删掉 → retry 条目断言红；outcomeFor 走回 failed → result 断言红。
test('FW-3：exit 76（403 收尾）——partial、failures 不增不熔断、不写重排（且删既有条目）、原因是 http_403_soft_exit', () => {
  assert.deepEqual(outcomeFor(76, null, false), { result: 'partial', error: 'HTTP 403 收尾（进度已保留，下一轮继续）' }, '76 → partial（不是 failed），文案说明进度已保留');
  assert.equal(outcomeFor(76, null, false).result, 'partial', '403 收尾不记 failed（不告警为失败）');
  assert.equal(jobFailedReason(76, null), 'http_403_soft_exit', 'job_partial 的 reason 稳定短码');
  assert.equal(jobFailureError(76, 'ignored'), 'HTTP 403 收尾（进度已保留，下一轮继续）', '76 固定文案，不受 sync_runs 原因影响');

  // 连续 5 次 76：failures 始终不变、不 openUntil（与 75 同款不熔断）
  let state = { failures: 2, openUntil: null };
  for (let i = 0; i < 5; i += 1) {
    state = recordJobResult(state, { code: 76, nowMs: 1000 + i });
    assert.equal(state.failures, 2, `第 ${i + 1} 次 76 不累计 failures`);
    assert.equal(state.openUntil, null, `第 ${i + 1} 次 76 不熔断`);
    assert.equal(state.opened, false);
  }
  // 对照：真失败照常累计并熔断（证明上面的「不变」不是因为阈值失效）
  const failed = recordJobResult({ failures: 2, openUntil: null }, { code: 1, nowMs: 2000 });
  assert.equal(failed.failures, 3);
  assert.equal(failed.opened, true, '真失败仍会熔断（反向自检）');

  // 76 不写重排：空状态 → 仍为空；已有条目 → 被删掉（不留 1 小时后的旧 at）
  const t0 = Date.parse('2026-11-26T00:00:00Z');
  assert.deepEqual(applyRetry({}, { job: 'heat', code: 76, nowMs: t0 }), {}, '76 不写 data/scheduler-retry.json 条目');
  assert.deepEqual(
    applyRetry({ heat: { at: new Date(t0 + 3600_000).toISOString(), streak: 1, reason: 'http_429' } }, { job: 'heat', code: 76, nowMs: t0 }),
    {},
    '76 会删掉既有 retry 条目（下一轮按正常间隔到期，不 1 小时后重排）',
  );
  // 75 语义不变（回归）：1 小时后重排
  assert.equal(Date.parse(applyRetry({}, { job: 'backfill', code: 75, nowMs: t0 }).backfill.at), t0 + 3600_000, '75 仍 1 小时后重排');
});

// FW-3（docs/SLOW-SYNC.md §1.3 决策 16、§3.5、§8 验收 6）：403 预警节流 + 恢复通知（纯函数锁住时序）。
test('FW-3：403 预警节流——连续 3 次发第 1 封；窗口内不重复；距上次 61 分钟后再 3 次才发第 2 封；恢复只发一次', () => {
  const windowMin = 60;
  const threshold = 3;
  let st = undefined;
  const step = (nowMs) => {
    const r = forbiddenAlertDecision(st, { nowMs, threshold, windowMin });
    st = r.state;
    return r.send;
  };
  const t0 = Date.parse('2026-11-26T00:00:00Z');
  assert.equal(step(t0), false, '第 1 次 403：不告警（连续 < 3）');
  assert.equal(step(t0 + 60_000), false, '第 2 次 403：不告警');
  assert.equal(step(t0 + 120_000), true, '第 3 次 403：发第 1 封');
  assert.equal(st.alerted, true, '记「曾告警」标记（恢复通知要用）');
  assert.equal(st.streak, 0, '发信后 streak 归零重新累计');
  assert.equal(step(t0 + 180_000), false, '第 4 次（60 分钟内）：不发第 2 封');
  assert.equal(step(t0 + 240_000), false, '第 5 次（仍在窗口内）：不发');
  // 距上次发信 61 分钟后再 3 次 403 → 第 2 封（窗口到期 + 重新累计到 3）
  assert.equal(step(t0 + 120_000 + 61 * 60_000), false, '窗口到期后第 1 次：streak 1 < 3');
  assert.equal(step(t0 + 120_000 + 62 * 60_000), false, '第 2 次：streak 2 < 3');
  assert.equal(step(t0 + 120_000 + 63 * 60_000), true, '第 3 次且窗口已过：发第 2 封');
  assert.equal(st.streak, 0);

  // 恢复：仅「曾发过预警」的任务才算恢复；发一次后状态清空 → 不再重复发
  assert.equal(shouldNotifyForbiddenRecovered(st), true, '发过预警 → 成功时发恢复通知');
  const cleared = undefined;
  assert.equal(shouldNotifyForbiddenRecovered(cleared), false, '清掉状态后不再发（只发一次）');
  assert.equal(shouldNotifyForbiddenRecovered({ streak: 2, alerted: false, alertedAt: null }), false, '没发过预警的任务成功不发恢复通知');
// 2026-12-08（所有者：403 预警邮件持续轰炸邮箱）：403 邮件告警总开关默认关——
// 关闭时只记日志 + 后台状态照常累计，不发失败邮件与恢复通知；.env 设 SYNC_FORBIDDEN_ALERT_EMAIL=1 才恢复。
test('2026-12-08：403 邮件告警默认静音（SYNC_FORBIDDEN_ALERT_EMAIL 缺省/0 不发信）', () => {
  assert.equal(forbiddenAlertMailEnabled({}), false, '缺省关');
  assert.equal(forbiddenAlertMailEnabled({ SYNC_FORBIDDEN_ALERT_EMAIL: '0' }), false, '显式 0 关');
  assert.equal(forbiddenAlertMailEnabled({ SYNC_FORBIDDEN_ALERT_EMAIL: '1' }), true, '显式 1 才恢复邮件');
  assert.equal(forbiddenAlertMailEnabled({ SYNC_FORBIDDEN_ALERT_EMAIL: 'true' }), false, '只认 1，避免误触');
});
});

test('AC-2：熔断手动重置——registerCircuitReset 注册钩子，resetCircuit 触发清零', () => {
  const state = { failures: 3, openUntil: Date.now() + 3600_000 };
  const off = registerCircuitReset((name) => {
    if (name !== 'heat') return false;
    state.failures = 0;
    state.openUntil = null;
    return true;
  });
  assert.equal(resetCircuit('unknown'), false, '没有对应钩子 = 未处理');
  assert.equal(resetCircuit('heat'), true, '命中钩子清零');
  assert.equal(state.failures, 0);
  assert.equal(state.openUntil, null);
  off();
  assert.equal(resetCircuit('heat'), false, '注销后不再处理');
});

// CO-1/A5（docs/DESIGN-AUDIT.md A5）：任务失败可见——失败原因取 sync_runs 真实原因，取不到回退退出码
test('CO-1/A5：任务 → sync_runs mode 映射（sync 系取第二个参数，其余取命令名）', () => {
  assert.equal(syncRunModeFor({ name: 'app-release-sync', args: ['app-sync'] }), 'app-sync', 'App Release 同步的 mode 是命令名 app-sync');
  assert.equal(syncRunModeFor({ name: 'steam-prices', args: ['sync', 'steam-prices', '--limit', '1'] }), 'steam-prices');
  assert.equal(syncRunModeFor({ name: 'sonkwo', args: ['sync', 'sonkwo'] }), 'sonkwo');
  assert.equal(syncRunModeFor({ name: 'heat', args: ['heat', '--limit', '1'] }), 'heat');
  assert.equal(syncRunModeFor({ name: 'steam-discovery', args: ['steam-discovery', '--pages', '100'] }), 'steam-discovery');
  assert.equal(syncRunModeFor({ name: 'proxy-probe', args: ['probe', '--proxy'] }), 'probe');
  assert.equal(syncRunModeFor({ name: 'chart', args: null }), 'chart', '缺 args 回退任务名');
});

test('CO-1/A5：失败原因取值——真实原因优先，缺失回退退出码，75 保持 partial 文案，成功为 null', () => {
  assert.equal(jobFailureError(0, 'x'), null, '成功不带原因');
  assert.equal(jobFailureError(1, 'data/skus.json 为空'), 'data/skus.json 为空', '优先 sync_runs 里的真实原因');
  assert.equal(jobFailureError(1, null), 'exit code 1', '取不到原因回退退出码');
  assert.equal(jobFailureError(-1, ''), 'exit code -1', '空串同样回退');
  assert.equal(jobFailureError(75, 'ignored'), 'HTTP 429 提前收尾（进度已保留，1 小时后重排）', '75 软退出不是失败（FW-3 起 403 走 76，75 只剩 429）');
});

// CH 批（docs/DISCOVERY-FOR-YOU.md §6）：steam-discovery 任务默认参数与 STEAM_HEAVY 互斥
test('CH/FW steam-discovery：默认 10 页/回退 10/30 分钟，归入 STEAM_HEAVY', () => {
  const jobs = jobsFromEnv({ STEAM_ENABLED: '1' });
  const job = jobs.find((j) => j.name === 'steam-discovery');
  assert.ok(job, 'steam-discovery 任务存在');
  assert.match(job.args.join(' '), /--pages 10/, 'FW：默认 10 页（原 100）');
  assert.match(job.args.join(' '), /--fallback 10/, 'FW：默认回退 10（原 100）');
  assert.equal(job.intervalMin, 30, 'FW：默认每 30 分钟一轮（原 1440）');
  assert.ok(STEAM_HEAVY.has('steam-discovery'), '与 Steam 重任务互斥串行');
});

// ============================================================ EU 批（docs/SCHEDULER-RESTART-RESILIENCE.md）
// EU-1 中断标记：停机时非零退出 = interrupted（不记 failed / 不发邮件 / 不进熔断）；
// EU-2 分批：steam-prices --batch 默认 5000 可覆盖；EU-4 停机跳过失败原因查询。
// 反向自检口径：删掉 completeJob 的「stopping && code !== 0」分支 → outcomeFor 断言红；
// 删掉「!stopping」跳过条件 → EU-4 静态锁红；删前端「被重启中断」文案 → 前端静态锁红。

test('EU-1：outcomeFor——停机中非零退出判 interrupted（不失败/不告警），停机瞬间成功仍算 ok', () => {
  assert.deepEqual(outcomeFor(143, null, true), { result: 'interrupted', error: '服务重启，任务被中断' }, 'SIGTERM 退出码 143 + 停机中 → interrupted');
  assert.deepEqual(outcomeFor(-1, null, true), { result: 'interrupted', error: '服务重启，任务被中断' }, '被 SIGKILL/信号杀 → interrupted');
  assert.deepEqual(outcomeFor(0, null, true), { result: 'ok', error: null }, '停机瞬间恰好正常退出不算中断');
  assert.deepEqual(outcomeFor(0, null, false), { result: 'ok', error: null }, '非停机成功照旧 ok');
  assert.deepEqual(outcomeFor(75, null, false), { result: 'partial', error: 'HTTP 429 提前收尾（进度已保留，1 小时后重排）' }, '75 软退出照旧 partial');
  assert.deepEqual(outcomeFor(1, 'data/skus.json 为空', false), { result: 'failed', error: 'data/skus.json 为空' }, '非停机失败照旧 failed（带真实原因）');
  assert.equal(outcomeFor(1, null, true).result, 'interrupted', '停机中即使有失败原因也不判 failed');
});

test('EU-2：steam-prices 分批参数——默认 --batch 5000，STEAM_PRICE_BATCH 可覆盖', () => {
  assert.deepEqual(
    jobsFromEnv({}).find((j) => j.name === 'steam-prices').args,
    ['sync', 'steam-prices', '--limit', '200000', '--batch', '5000'],
    '默认 limit 200000 + batch 5000（每轮只处理一批，批间断点）',
  );
  assert.deepEqual(
    jobsFromEnv({ STEAM_PRICE_BATCH: '2000', STEAM_PRICE_LIMIT: '100000' }).find((j) => j.name === 'steam-prices').args,
    ['sync', 'steam-prices', '--limit', '100000', '--batch', '2000'],
    'limit/batch 都可环境变量覆盖',
  );
});

test('EU 批静态锁：scheduler 停机语义 + 前端「被重启中断」显示（删任一即红）', () => {
  const sched = readFileSync(new URL('../src/scheduler.js', import.meta.url), 'utf8');
  // EU-1：interrupted 分支存在且不触发失败邮件/熔断
  assert.match(sched, /outcomeFor\(code, runReason, stopping\)/, 'completeJob 用 outcomeFor 判定（stopping 透传）');
  assert.match(sched, /outcome\.result === 'interrupted'/, 'interrupted 分支存在');
  assert.match(sched, /if \(outcome\.result === 'interrupted'\) return;/, 'interrupted 不进熔断计数（提前返回）');
  // EU-4：停机时跳过失败原因查询（消除 Cannot use a pool 噪音）
  assert.match(sched, /if \(!stopping && code !== 0 && code !== 75 && code !== 76\)/, '停机中不查 lastFailedSyncRun（75/76 软退出也不查，原因固定）');
  // EU-5：排空（drain）——停机时不再立即打断在跑任务，等其自然完成（默认 10 分钟可调），超时才 SIGTERM
  assert.match(sched, /SCHEDULER_DRAIN_TIMEOUT_MS/, '排空超时可用环境变量调整');
  assert.match(sched, /10 \* 60_000/, '排空超时默认 10 分钟');
  assert.match(sched, /drainTimeoutMs/, 'stop() 挂排空超时定时器');
  assert.match(sched, /scheduler\.drain_timeout/, '超时打断记日志（drain_timeout）');
  assert.match(sched, /wait for running jobs/, 'stop 日志标注排空语义');
  // EU-2：分批参数进任务表
  assert.match(sched, /STEAM_PRICE_BATCH/, 'steam-prices 分批可配置');
  // 前端三处显示「被重启中断」（任务组表子步骤行 / 健康条 / 同步记录）；GA-1 起任务组表在 components/sync/
  const syncTable = readFileSync(new URL('../frontend/src/components/sync/TaskGroupTable.vue', import.meta.url), 'utf8');
  assert.match(syncTable, /lastResult === 'interrupted'/, '任务表「上次结果」列支持 interrupted');
  assert.match(syncTable, /被重启中断/, '任务表显示「被重启中断」');
  const adminLogs = readFileSync(new URL('../frontend/src/pages/AdminLogs.vue', import.meta.url), 'utf8');
  assert.match(adminLogs, /j\.lastResult === 'interrupted'/, '健康条 jobState 支持 interrupted');
  assert.match(adminLogs, /interrupted: '被重启中断'/, '同步记录 status 映射支持 interrupted');
  // CLI 侧：SIGTERM 收尾接线（工厂 + 真实收尾函数；真信号行为在 cli-interrupt.test.js）
  const cli = readFileSync(new URL('../src/cli.js', import.meta.url), 'utf8');
  assert.match(cli, /installSigtermHandler\(\{/, 'CLI 用 cli-interrupt 工厂安装 SIGTERM 收尾');
  assert.match(cli, /getRun: \(\) => activeSyncRun/, '收尾目标是在跑的同步记录 activeSyncRun');
  assert.match(cli, /'interrupted'/, 'SIGTERM 把 sync_runs 记为 interrupted');
  assert.match(cli, /installSigtermHandler/, '退出码 143 由工厂保证（见 src/cli-interrupt.js）');
  const cliInterrupt = readFileSync(new URL('../src/cli-interrupt.js', import.meta.url), 'utf8');
  assert.match(cliInterrupt, /process\.once\('SIGTERM'/, '工厂注册 SIGTERM');
  assert.match(cliInterrupt, /process\.exit\(exitCode\)/, '收尾后按 exitCode（143）退出');
  // 数据层：重启残留 running 记录标 interrupted 而不是 failed
  const pg = readFileSync(new URL('../src/store/pg.js', import.meta.url), 'utf8');
  assert.match(pg, /status = 'interrupted', finished_at = now\(\)/, 'markStaleSyncRuns 标 interrupted');
});

// ============================================================ FJ 批（docs/SYNC-JOB-GROUPS.md）
// 同步服务合并为 12 个任务组：组行 + 展开子步骤；组只是调度层（组内到期子步骤串行），
// sync_runs 仍按子步骤原 mode 记录；steam-claim 移出定时改后台手动按钮。
// 反向自检口径：删掉 planTick 的 groupBusy 检查 → 组内串行断言红；删掉 JOB_GROUPS 某组 → 12 组断言红。

test('FJ/GA-2：12 个任务组——组名/顺序固定（组数不随任务精简变化），组内子步骤按优先级；扁平 jobs 带 group 字段', () => {
  const groups = jobGroupsFromEnv({});
  assert.equal(groups.length, 12, '固定 12 组（GA-2 任务 26→19，但组数不变：每组至少还剩 1 个子步骤）');
  assert.deepEqual(
    groups.map((g) => g.name),
    ['steam-prices', 'steam-meta', 'multi-platform', 'catalog-discovery', 'images', 'index', 'system', 'steam-accounts', 'heat', 'app-release', 'align-snapshot', 'proxy-alerts'],
    '组顺序固定（后台组行顺序）',
  );
  assert.equal(groups[0].label, 'Steam 价格', '组带中文 label');
  assert.deepEqual(
    groups.find((g) => g.name === 'steam-meta').steps.map((s) => s.name),
    ['steam-status', 'rating-backfill', 'backfill'],
    'GA-2：元数据组 3 步——rename/explicit-backfill 已并入 backfill/rating-backfill',
  );
  assert.deepEqual(
    groups.find((g) => g.name === 'system').steps.map((s) => s.name),
    ['prune'],
    'GA-2：系统维护组只剩 prune（logs 转手动，组仍保留）',
  );
  assert.deepEqual(
    groups.find((g) => g.name === 'images').steps.map((s) => s.name),
    ['images'],
    'GA-2：图片同步组只剩 images（images-backfill 已合并）',
  );
  assert.deepEqual(
    groups.find((g) => g.name === 'index').steps.map((s) => s.name),
    ['readmodel'],
    'GA-2：索引维护组只剩 readmodel（search-tokens-rebuild 已合并）',
  );
  assert.deepEqual(
    groups.find((g) => g.name === 'proxy-alerts').steps.map((s) => s.name),
    ['proxy-probe', 'alerts'],
    'GA-2：代理与提醒组 2 步（report 转手动，组仍保留）',
  );
  const jobs = jobsFromEnv({});
  assert.ok(jobs.every((j) => typeof j.group === 'string' && j.group), '每个 job 都带 group 字段');
  assert.equal(jobs.find((j) => j.name === 'backfill').group, 'steam-meta');
  assert.equal(jobs.find((j) => j.name === 'proxy-probe').group, 'proxy-alerts');
  assert.equal(jobs.find((j) => j.name === 'app-release-sync').group, 'app-release');
  // 空组保留：无 key 时 Steam 账号组 steps 为空但组仍在（后台固定显示 12 组）
  assert.equal(groups.find((g) => g.name === 'steam-accounts').steps.length, 0, '无 STEAM_API_KEY 时账号组无子步骤');
});

test('FJ：planTick 组内串行——同组多个到期子步骤只派发优先级最高的一个', () => {
  const jobs = jobsFromEnv({});
  const meta = jobs.filter((j) => j.group === 'steam-meta');
  assert.equal(meta.length, 3, 'GA-2：元数据组 3 步');
  const plan = planTick({ due: meta, heavySlot: null, running: new Set(), lightMax: 3, jobs });
  assert.equal(plan.heavy.length, 1, '同组 3 步同 tick 只发一个');
  assert.equal(plan.heavy[0].name, 'steam-status', '按组内优先级发 steam-status（未探测最优先）');

  // 组内已有子步骤在跑：该组本 tick 不派发任何子步骤（不并发抢 appdetails）
  const plan2 = planTick({ due: meta, heavySlot: null, running: new Set(['steam-status']), lightMax: 3, jobs });
  assert.equal(plan2.heavy.length, 0, 'steam-status 在跑时组内其它步骤不并发');
  assert.equal(plan2.light.length, 0);
});

test('FJ：多平台报价组——组内串行（轻任务也不并发同组）', () => {
  const jobs = jobsFromEnv({});
  const multi = jobs.filter((j) => j.group === 'multi-platform');
  assert.equal(multi.length, 4);
  const plan = planTick({ due: multi, heavySlot: null, running: new Set(), lightMax: 8, jobs });
  assert.equal(plan.light.length, 1, '组内 4 步同 tick 只发一个');
  assert.equal(plan.light[0].name, 'sonkwo', '按组内顺序发 sonkwo');
  const plan2 = planTick({ due: multi, heavySlot: null, running: new Set(['sonkwo']), lightMax: 8, jobs });
  assert.equal(plan2.light.length, 0, 'sonkwo 在跑时 itad/gog/humble 不并发');
});

test('FJ：不传 jobs 时 planTick 退化为旧行为（组约束不生效，跨组并行照旧）', () => {
  const due = jobsFromEnv({}).filter((j) => ['sonkwo', 'itad', 'gog', 'humble'].includes(j.name));
  const plan = planTick({ due, heavySlot: null, running: new Set(), lightMax: 8 });
  assert.equal(plan.light.length, 4, '无组信息时四个平台任务都可并行（旧行为兼容）');
});

test('FJ：组内串行不影响跨组并行——不同组的轻任务照常并发', () => {
  const jobs = jobsFromEnv({});
  const due = jobs.filter((j) => ['sonkwo', 'images', 'alerts'].includes(j.name));
  const plan = planTick({ due, heavySlot: null, running: new Set(), lightMax: 8, jobs });
  assert.equal(plan.light.length, 3, '三个不同组的轻任务可同 tick 并发');
});

test('FJ：writeStatusFile 输出 groups（12 组含 label 与子步骤状态），jobs 保留且行带 group', () => {
  const file = join(tmpdir(), `fj-status-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  const jobs = jobsFromEnv({});
  writeStatusFile(jobs, { lastRunMs: new Map(), health: new Map(), running: new Set(), groups: groupsFromJobs(jobs), file });
  try {
    const payload = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(payload.groups.length, 12, '状态文件含 12 组');
    const meta = payload.groups.find((g) => g.name === 'steam-meta');
    assert.equal(meta.label, 'Steam 元数据');
    assert.deepEqual(meta.steps.map((s) => s.name), ['steam-status', 'rating-backfill', 'backfill'], '组内子步骤状态（GA-2：3 步）');
    assert.ok(meta.steps[0].nextRunAt, '子步骤行含 nextRunAt');
    assert.equal(payload.jobs.find((j) => j.name === 'backfill').group, 'steam-meta', 'jobs 行带 group（兼容旧字段）');
    const sonkwo = payload.jobs.find((j) => j.name === 'sonkwo');
    assert.equal(sonkwo.intervalMin, 180, 'GA-2：子步骤间隔 60 → 180（组不引入新参数，只是继承任务值）');
  } finally {
    rmSync(file, { force: true });
  }
});

test('FJ：groupsFromJobs 空组保留（12 组固定，steps 可为空）', () => {
  const groups = groupsFromJobs(jobsFromEnv({ STEAM_API_KEY: '' }));
  assert.equal(groups.length, 12);
  assert.equal(groups.find((g) => g.name === 'steam-accounts').steps.length, 0, '无 key 时账号组空');
  assert.deepEqual(
    groups.find((g) => g.name === 'catalog-discovery').steps.map((s) => s.name),
    ['steam-discovery', 'discover'],
    '无 key 时目录组只剩 discovery/discover',
  );
});



