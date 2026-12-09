// AG 批（docs/ADMIN-PLATFORM-LINKS.md）：后台单游戏平台链接接口。
// 验收要点：链接只返回 http(s)（javascript: 过滤）、按平台排序、同平台多区服都在、
// 列表带 link_count、非管理员 403、无此游戏 404。
import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store/index.js';
import * as db from '../src/store/pg.js';
import { startApiServer } from '../src/server.js';

process.env.CAPTCHA_ENABLED = '0';

async function setup() {
  const store = await openStore('pglite:', {});
  await db.migrate(store);
  const q = (sql, p) => store.query(sql, p);
  await q("insert into platforms (code, name, kind) values ('steam','Steam 国区','official'),('sonkwo','杉果','authorized_reseller') on conflict do nothing");
  await db.createUser(q, { username: 'admin', password: 'admin123456', role: 'admin' });
  await db.createUser(q, { username: 'alice', password: 'alice123456', role: 'user' });
  const g1 = (await q("insert into games (steam_appid, name, is_free) values (7001,'链接测试',false) returning id")).rows[0].id;
  const g2 = (await q("insert into games (steam_appid, name, is_free) values (7002,'无链接',false) returning id")).rows[0].id;
  const g3 = (await q("insert into games (steam_appid, name, is_free) values (7003,'脏数据',false) returning id")).rows[0].id;
  const offer = async (gameId, platform, region, buyUrl, price = 1000) => {
    await q(
      'insert into offers (game_id, platform_code, product_type, region, currency, price_cents, original_cents, discount_pct, in_stock, buy_url, last_seen_at) values ($1,$2,$3,$4,$5,$6,$6,0,true,$7,now())',
      [gameId, platform, platform === 'steam' ? 'official_direct' : 'authorized_direct', region, 'CNY', price, buyUrl],
    );
  };
  // g1：steam cn + steam us（同平台两区服）+ sonkwo（不同平台）
  await offer(g1, 'steam', 'cn', 'https://store.steampowered.com/app/7001/');
  await offer(g1, 'steam', 'us', 'https://store.steampowered.com/app/7001/?cc=us');
  await offer(g1, 'sonkwo', 'cn', 'https://www.sonkwo.hk/sku/7001');
  // g3：脏链接（javascript: 不应出现）
  await offer(g3, 'steam', 'cn', 'javascript:alert(1)');
  const srv = await startApiServer({ query: q, port: 0, host: '127.0.0.1' });
  return { store, q, srv, base: `http://127.0.0.1:${srv.port}`, g1, g2, g3 };
}

const login = async (base, username, password) => {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
};

test('AG：链接接口只返回 http(s) 且按平台排序，同平台多区服都在', async () => {
  const { store, q, srv, base, g1 } = await setup();
  try {
    const cookie = await login(base, 'admin', 'admin123456');
    const res = await fetch(`${base}/api/admin/games/${g1}/links`, { headers: { cookie } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.game.name, '链接测试');
    assert.equal(body.links.length, 3);
    const urls = body.links.map((l) => l.buy_url);
    assert.ok(urls.every((u) => /^https?:\/\//.test(u)), '只允许 http/https');
    assert.deepEqual(body.links.map((l) => l.platform_name), ['Steam 国区', 'Steam 国区', '杉果'], '按平台名排序');
    assert.deepEqual(body.links.map((l) => l.region), ['cn', 'us', 'cn'], '同平台两个区服都在');
  } finally {
    await srv.close();
    await store.close();
  }
});

test('AG：列表带 link_count；脏链接（javascript:）不计入也不出现在抽屉', async () => {
  const { store, srv, base, g1, g2, g3 } = await setup();
  try {
    const cookie = await login(base, 'admin', 'admin123456');
    const list = await (await fetch(`${base}/api/admin/games?page=1&pageSize=20`, { headers: { cookie } })).json();
    const byId = new Map(list.games.map((g) => [g.id, g.link_count]));
    assert.equal(byId.get(g1), 3, '3 条合法链接');
    assert.equal(byId.get(g2), 0, '无链接为 0');
    assert.equal(byId.get(g3), 0, 'javascript: 不算链接');
    const links = await (await fetch(`${base}/api/admin/games/${g3}/links`, { headers: { cookie } })).json();
    assert.equal(links.links.length, 0, '脏数据不出现在抽屉');
  } finally {
    await srv.close();
    await store.close();
  }
});

test('AG：权限——匿名 401、普通用户 403；不存在的游戏 404', async () => {
  const { store, srv, base, g1 } = await setup();
  try {
    const anon = await fetch(`${base}/api/admin/games/${g1}/links`);
    assert.equal(anon.status, 401);
    const alice = await login(base, 'alice', 'alice123456');
    const forbidden = await fetch(`${base}/api/admin/games/${g1}/links`, { headers: { cookie: alice } });
    assert.equal(forbidden.status, 403);
    const cookie = await login(base, 'admin', 'admin123456');
    const missing = await fetch(`${base}/api/admin/games/999999/links`, { headers: { cookie } });
    assert.equal(missing.status, 404);
  } finally {
    await srv.close();
    await store.close();
  }
});

// ---------------------------------------------------------------- DV 批（docs/ITAD-SOURCE-FILTER.md §2 方案 A）

async function setupSourceFilter() {
  const store = await openStore('pglite:', {});
  await db.migrate(store);
  const q = (sql, p) => store.query(sql, p);
  await q("insert into platforms (code, name, kind) values ('steam','Steam 国区','official') on conflict do nothing");
  await db.createUser(q, { username: 'admin', password: 'admin123456', role: 'admin' });
  const addGame = async (appid, name) =>
    Number((await q('insert into games (steam_appid, name, is_free) values ($1,$2,false) returning id', [appid, name])).rows[0].id);
  const g1 = await addGame(8001, '有 Steam 报价');
  const g2 = await addGame(8002, '有报价且有 ITAD 匹配');
  const g3 = await addGame(8003, '无报价仅 ITAD 匹配');
  const offer = async (gameId) => {
    await q(
      "insert into offers (game_id, platform_code, product_type, region, currency, price_cents, original_cents, discount_pct, in_stock, last_seen_at) values ($1,'steam','official_direct','cn','CNY',1000,1000,0,true,now())",
      [gameId],
    );
  };
  await offer(g1);
  await offer(g2);
  // ITAD 来源标记：g2（有报价）+ g3（无报价）——来源筛选与报价存在性无关
  await q("insert into game_source_sync (game_id, platform_code, status) values ($1,'itad','matched')", [g2]);
  await q("insert into game_source_sync (game_id, platform_code, status) values ($1,'itad','matched')", [g3]);
  const srv = await startApiServer({ query: q, port: 0, host: '127.0.0.1', adminCacheTtlMs: 100 });
  return { store, q, srv, base: `http://127.0.0.1:${srv.port}`, g1, g2, g3 };
}

test('DV：platform=itad 走来源判定（game_source_sync matched），不再查不存在的 itad 报价', async () => {
  const { store, q, srv, base, g1, g2, g3 } = await setupSourceFilter();
  try {
    const cookie = await login(base, 'admin', 'admin123456');
    const itad = await (await fetch(`${base}/api/admin/games?page=1&pageSize=20&platform=itad`, { headers: { cookie } })).json();
    // 反向自检：改回「offers.platform_code=itad」旧语义 → total 恒为 0，本断言变红（规格 §1 根因）
    const sqlMarked = (await q("select count(*)::int as n from game_source_sync where platform_code = 'itad' and status = 'matched'")).rows[0].n;
    assert.equal(itad.total, sqlMarked, '数量与库内 ITAD matched 标记一致——验收①');
    assert.equal(itad.total, 2);
    const ids = new Set(itad.games.map((g) => g.id));
    assert.ok(ids.has(g2) && ids.has(g3), 'g2（有报价）与 g3（无报价）都在来源筛选下出现');
    assert.ok(!ids.has(g1), '没有 ITAD 标记的游戏不出现');
  } finally {
    await srv.close();
    await store.close();
  }
});

test('DV：其它平台筛选行为不变（仍按 offers.platform_code）', async () => {
  const { store, srv, base, g1, g2, g3 } = await setupSourceFilter();
  try {
    const cookie = await login(base, 'admin', 'admin123456');
    const steam = await (await fetch(`${base}/api/admin/games?page=1&pageSize=20&platform=steam`, { headers: { cookie } })).json();
    assert.equal(steam.total, 2, 'steam 筛选 = 有 steam 报价的游戏（g1/g2）');
    const ids = new Set(steam.games.map((g) => g.id));
    assert.ok(ids.has(g1) && ids.has(g2));
    assert.ok(!ids.has(g3), 'g3 无 steam 报价不出现——与改动前一致（验收②）');
    const all = await (await fetch(`${base}/api/admin/games?page=1&pageSize=20`, { headers: { cookie } })).json();
    assert.equal(all.total, 3, '不带 platform 不受影响');
  } finally {
    await srv.close();
    await store.close();
  }
});

test('DV：ITAD 采集新匹配一批游戏后，刷新即可在「ITAD（来源）」下看到（验收③）', async () => {
  const { store, q, srv, base } = await setupSourceFilter();
  try {
    const cookie = await login(base, 'admin', 'admin123456');
    const before = await (await fetch(`${base}/api/admin/games?page=1&pageSize=20&platform=itad`, { headers: { cookie } })).json();
    assert.equal(before.total, 2);
    // 模拟新一批采集匹配：g1 新增 itad matched 标记
    const g1row = (await q('select id from games where steam_appid = 8001')).rows[0];
    await q("insert into game_source_sync (game_id, platform_code, status) values ($1,'itad','matched')", [g1row.id]);
    // 列表有短缓存（B2 批，本测试注入 100ms）：等缓存过期后刷新即见新标记
    await new Promise((r) => setTimeout(r, 250));
    const after = await (await fetch(`${base}/api/admin/games?page=1&pageSize=20&platform=itad`, { headers: { cookie } })).json();
    assert.equal(after.total, 3, '新标记立即可见（无缓存脏读）');
    const ids = new Set(after.games.map((g) => g.id));
    assert.ok(ids.has(g1row.id));
  } finally {
    await srv.close();
    await store.close();
  }
});

// GJ 后续（2026-12-01 所有者要求）：「待回填」指标卡可点击筛选。
// 口径必须与 stats 的 backfill_pending 一致（共用 backfillCandidateWhere({includeCooldown:false})）。
test('待回填卡片可点筛：前端绑定 + 后端 whereParts 复用候选谓词', async () => {
  const { readFileSync } = await import('node:fs');
  const vue = readFileSync('frontend/src/pages/AdminModules.vue', 'utf8');
  assert.match(vue, /@click="clickMetric\('backfillPending'\)"/, '「待回填」卡片绑定 clickMetric');
  assert.match(vue, /backfillPending:\{backfill:'pending'\}/, 'METRIC_TARGETS 有 backfillPending → backfill=pending');
  assert.match(vue, /backfill:gameBackfill\.value/, 'loadGames 的 query 带上 backfill 参数');
  const { adminGamesWhereParts } = await import('../src/store/admin-games-repository.js');
  const w = adminGamesWhereParts({ backfillParam: 'pending' });
  assert.ok(w.backfillWhere.includes('backfill_skip_until'), '待回填谓词含「跳过中」排除（与 stats 同口径）');
  assert.ok(w.backfillWhere.includes('backfill_candidate_where') || w.backfillWhere.length > 10, '谓词非空');
  assert.equal(adminGamesWhereParts({}).backfillWhere, '', '不传参数时不加条件');
  assert.equal(adminGamesWhereParts({ backfillParam: 'xx' }).backfillWhere, '', '非法值忽略');
});

// 2026-12-01 所有者要求：游戏目录单条同步（逐款补数据）。
// 锁四件事：路由存在（POST /api/admin/games/:appid/sync）、复用 applySteamDetails + contentRegion、
// 前端按钮绑定 syncOneGame、成功后刷新列表。
test('单条同步：路由 + 复用 applySteamDetails + 前端按钮', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/routes/admin-games.js', 'utf8');
  assert.match(src, /\/\^\\\/api\\\/admin\\\/games\\\/\(\\d\+\)\\\/sync\$/, '单条同步路由正则存在');
  assert.match(src, /POST.*req\.method === 'POST'|req\.method === 'POST'/, 'POST 方法校验');
  assert.match(src, /applySteamDetails\(q, \{/, '复用 steam-status 的 applySteamDetails');
  assert.match(src, /cnEntry: entry/, '传入国区 appdetails 条目');
  assert.match(src, /const region = contentRegion\(\)/, '只用内容区（us）——所有游戏都能查（含国区不可售）');
  assert.match(src, /normalizeOfficial\(appid, entry\.data\)/, '归一化 meta（分级/封面/简介/DLC）');
  assert.match(src, /price: null/, '不写报价（内容区货币价不进国区 offer）');
  assert.match(src, /db\.setGameDescription\(q, \{ steamAppid: appid, description: meta\.description, overwrite: false \}\)/, '简介只在为空时填');
  assert.match(src, /invalidateAdminGamesCache\(\)/, '同步后失效列表缓存');
  const vue = readFileSync('frontend/src/pages/AdminModules.vue', 'utf8');
  assert.match(vue, /async function syncOneGame\(row\)/, '前端有 syncOneGame');
  assert.match(vue, /@click\.stop="syncOneGame\(row\)"/, '操作列按钮绑定 syncOneGame');
  assert.match(vue, /\/api\/admin\/games\/\$\{row\.steam_appid\}\/sync/, '请求单条同步接口');
});


// 2026-12-01 所有者要求：批量同步（多选）。锁：专用端点 + 上限 + 前端批量动作 + runBulk 特判。
test('批量同步：专用端点（上限 50）+ 前端批量动作与特判', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/routes/admin-games.js', 'utf8');
  assert.match(src, /path === '\/api\/admin\/games\/sync-batch'/, '批量同步端点存在');
  assert.match(src, /appids\.length > 50/, '单次上限 50');
  assert.match(src, /const syncGameByAppid = async \(appid, region\)/, '单条/批量共用 syncGameByAppid');
  assert.match(src, /for \(const appid of appids\)/, '串行逐条处理');
  const vue = readFileSync('frontend/src/pages/AdminModules.vue', 'utf8');
  assert.match(vue, /key:'sync',label:'同步',target:'games',action:'sync'/, '批量动作条有「同步」');
  assert.match(vue, /if\(action\.action==='sync'\)return syncGamesBatch/, 'runBulk 特判走专用逻辑');
  assert.match(vue, /\/api\/admin\/games\/sync-batch/, '前端调批量端点');
  assert.match(vue, /批量同步完成：成功/, '完成提示成功/失败数');
});

// 2026-12-01 所有者要求：区分「下架」与「彻底消失」——
// 官方判定 not_found 时用 PICS 镜像（api.steamcmd.net）再查：有数据=delisted（顺手补封面），无数据=removed。
test('下架判定：not_found 时用 PICS 区分 delisted / removed（并补封面）', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/steam-status.js', 'utf8');
  assert.match(src, /if \(status === 'not_found'\)/, 'not_found 分支存在');
  assert.match(src, /backend: 'steamcmd'/, '走 PICS 镜像再查一次');
  assert.match(src, /status = 'delisted'/, 'PICS 有数据 = 已下架');
  assert.match(src, /status = 'removed'/, 'PICS 也无 = 彻底消失');
  assert.match(src, /db\.fillHeaderImage\(q, \{ steamAppid: appid, url: String\(picsItem\.headerImage\) \}\)/, '顺带用 PICS 封面补图');
  assert.match(src, /steam\.status\.pics_failed/, 'PICS 失败保守保留 not_found（下轮重判）');
});

// 重置接口（数据清洗入口）：把 not_found/region_locked 重置为未探测，让定时任务按新口径重判。
test('重置接口：POST /api/admin/games/reset-status（默认 not_found + region_locked）', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/routes/admin-games.js', 'utf8');
  assert.match(src, /path === '\/api\/admin\/games\/reset-status'/, '重置接口存在');
  assert.match(src, /\['not_found', 'region_locked'\]/, '默认重置两类旧口径状态');
  assert.match(src, /update games set steam_status = null, steam_checked_at = null where steam_status = any/, 'SQL 置空并清检查时间');
  assert.match(src, /api\.game_reset_status/, '有审计日志');
});

// 2026-12-02：所有子步骤「立即运行」（通用 run-step 端点）+ 游戏目录分页优化（两段查询）。
test('立即运行：通用 run-step（按 jobsFromEnv 校验）+ 前端全量可运行列表', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/routes/admin-sync.js', 'utf8');
  assert.match(src, /path === '\/api\/admin\/sync\/run-step'/, '通用 run-step 端点存在');
  assert.match(src, /const jobs = jobsFromEnv\(process\.env\)/, '按 jobsFromEnv 校验任务名');
  assert.match(src, /const mode = syncRunModeFor\(\{ name, args: job\.args \}\)/, '用任务默认参数');
  const fe = readFileSync('frontend/src/composables/useSyncAdmin.js', 'utf8');
  assert.match(fe, /'rating-backfill'/, '分级回填可立即运行');
  assert.match(fe, /'images'/, '图片同步可立即运行');
  assert.match(fe, /'steam-discovery'/, 'Deck 发现可立即运行');
  assert.match(fe, /\/api\/admin\/sync\/run-step/, '前端统一调通用端点');
});

test('分页优化：两段查询（先取页 id 再批量聚合，去掉逐行子查询）', async () => {
  const { readFileSync } = await import('node:fs');
  const repo = readFileSync('src/store/admin-games-repository.js', 'utf8');
  assert.match(repo, /select g\.id from games g /, '第一段只取 id');
  assert.match(repo, /group by o\.game_id/, '第二段一次聚合');
  assert.match(repo, /where o\.game_id = any\(\$1::int\[\]\)/, '聚合按页 id 批量');
  assert.ok(!/\(select count\(\*\) from offers o where o\.game_id = g\.id\) as offer_count/.test(repo), '旧关联子查询已移除');
  assert.ok(!/\(select min\(o\.price_cents\) from offers o where o\.game_id = g\.id/.test(repo), '旧价格子查询已移除');
});

// 2026-12-02 所有者要求：点「运行中」卡的任务名 → 弹窗看实时日志。
test('运行中任务日志弹窗：scheduler 写文件 + job-log 路由 + 点任务名打开', async () => {
  const { readFileSync } = await import('node:fs');
  const sched = readFileSync('src/scheduler.js', 'utf8');
  assert.match(sched, /createWriteStream\(logFile/, 'scheduler 把子进程输出写进日志文件');
  assert.match(sched, /child\.stdout\?\.pipe\(jobLog\)/, 'stdout 接日志文件');
  assert.match(sched, /child\.stderr\?\.pipe\(jobLog\)/, 'stderr 接日志文件');
  const src = readFileSync('src/routes/admin-sync.js', 'utf8');
  assert.match(src, /path === '\/api\/admin\/sync\/job-log'/, 'job-log 路由存在');
  assert.match(src, /jobLogPath\(name\)/, '按任务名读日志文件');
  const kpi = readFileSync('frontend/src/components/sync/SyncKpiBar.vue', 'utf8');
  assert.match(kpi, /@click\.stop="\$emit\('open-job-log', kpi\.runningName\)"/, '任务名可点击');
  const admin = readFileSync('frontend/src/components/sync/SyncAdmin.vue', 'utf8');
  assert.match(admin, /@open-job-log="openJobLog"/, 'SyncAdmin 接收事件');
  assert.match(admin, /\/api\/admin\/sync\/job-log\?name=/, '弹窗轮询 job-log');
});

// 2026-12-02 所有者要求：价格变化按档位标「超史低 / 平史低」——现价 vs 历史最低（后端 hist_low）。
test('价格档位：后端 hist_low + 前端 priceTierOf', async () => {
  const { readFileSync } = await import('node:fs');
  const pg = readFileSync('src/store/pg.js', 'utf8');
  assert.match(pg, /as hist_low/, 'topDrops/topRises 带 hist_low');
  assert.match(pg, /and dp\.day < current_date/, '历史最低排除当天（防全部判成平史低）');
  const vue = readFileSync('frontend/src/pages/AdminModules.vue', 'utf8');
  assert.match(vue, /function priceTierOf\(row\)/, '前端档位函数');
  assert.match(vue, /超史低/, '超史低标签');
  assert.match(vue, /平史低/, '平史低标签');
  assert.match(vue, /PRICE_TIER_BIG_DROP/, '三档阈值（超史低=低于历史最低 10% 以上）');
  assert.match(vue, /史低<\/el-tag>/, '史低（小幅破新低）标签');
});


// 2026-12-03（所有者要求「数据要完全正确」）：重置 explicit_flag（历史误标全 true → 色情筛选=成人）。
test('2026-12-03：reset-explicit 接口存在且只重置 explicit_flag', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/routes/admin-games.js', 'utf8');
  assert.match(src, /path === '\/api\/admin\/games\/reset-explicit'/, '重置接口');
  assert.match(src, /update games set explicit_flag = false where explicit_flag/, '只把 true 重置为 false');
  assert.match(src, /api\.game_reset_explicit/, '审计日志');
});

// 2026-12-04（所有者要求：分享链接可设置失效时间/立即失效）：token 制 + 过期 + 撤销；旧链接全部失效。
test('2026-12-04：分享链接 token 制——创建/公开读/撤销/旧链接失效', async () => {
  const { readFileSync } = await import('node:fs');
  const share = readFileSync('src/routes/share.js', 'utf8');
  assert.match(share, /share_links/, 'share_links 表');
  assert.match(share, /randomBytes\(16\)/, '生成随机 token');
  assert.match(share, /revoked_at/, '撤销字段');
  assert.match(share, /expires_at/, '过期字段');
  assert.match(share, /410/, '失效/过期返回 410');
  const pg = readFileSync('src/store/pg.js', 'utf8');
  assert.match(pg, /create table if not exists share_links/, '表 DDL');
  const router = readFileSync('frontend/src/router/index.js', 'utf8');
  assert.match(router, /path: '\/share\/:token'/, 'token 分享页路由');
  assert.ok(!/path: '\/share\/game\/:appid'/.test(router), '旧的无 token 路由已删（存量链接失效）');
  const panel = readFileSync('frontend/src/components/ShareLinksPanel.vue', 'utf8');
  assert.match(panel, /admin\/shares/, '后台列表接口');
  assert.match(panel, /revoke/, '立即失效按钮');
});


// 2026-12-08（所有者要求：后台查看图片做成 Steam 风格图册，可翻页）：截图区改用 MediaGallery 组件；
// 顺带修复详情弹窗「分享」按钮仍在生成已失效的旧无 token 链接（v2.34.1 改 token 制后漏改）。
test('2026-12-08：详情弹窗截图走图册组件 + 分享按钮创建 token 链接', async () => {
  const { readFileSync } = await import('node:fs');
  const gdd = readFileSync('frontend/src/components/GameDetailDialog.vue', 'utf8');
  assert.match(gdd, /import MediaGallery from '\.\/MediaGallery\.vue'/, '引入图册组件');
  assert.match(gdd, /<MediaGallery v-if="galleryImages\.length" :images="galleryImages"/, '截图区渲染图册');
  assert.ok(!gdd.includes('class="gdd-shots"'), '旧截图网格已移除');
  assert.match(gdd, /\/api\/share\/game\/\$\{appid\.value\}/, '分享按钮改为 POST /api/share/game/:appid 换取 token');
  const gal = readFileSync('frontend/src/components/MediaGallery.vue', 'utf8');
  assert.match(gal, /mg-nav prev/, '左箭头');
  assert.match(gal, /mg-nav next/, '右箭头');
  assert.match(gal, /mg-thumbs/, '缩略图条');
  assert.match(gal, /mg-count/, '计数');
  assert.match(gal, /ArrowLeft/, '键盘 ←/→ 切换');
  // 2026-12-10（所有者要求：点击直接放大，不跳浏览器/新窗口）
  assert.match(gal, /mg-lightbox/, '页内全屏放大层');
  assert.match(gal, /Teleport to="body"/, '放大层挂到 body（避免被弹窗裁剪）');
  assert.ok(!gal.includes('target="_blank"'), '图册不再开新窗口');
  assert.match(gal, /openZoom/, '点击大图进入放大');
  const share = readFileSync('frontend/src/pages/ShareGame.vue', 'utf8');
  assert.match(share, /<MediaGallery v-if="galleryImages.length"/, '分享页截图同样走图册（页内放大）');
});

// 2026-12-10（所有者反馈：同步 2077 提示「服务器错误」）：单条同步的 Steam 请求失败必须给可读原因（502），
// 不能落到顶层 500「服务器错误」；大响应的超时放宽到 45s。
test('2026-12-10：单条同步失败返回 502 + 可读错误（不再 500 服务器错误）', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/routes/admin-games.js', 'utf8');
  assert.ok(src.includes('api.game_sync_failed'), '失败记 api.game_sync_failed 日志');
  assert.ok(src.includes('json(res, 502, { error: `同步失败：${msg'), '502 + 同步失败原因');
  assert.ok(src.includes('timeoutMs: 45000'), 'appdetails 超时放宽到 45s');
});


