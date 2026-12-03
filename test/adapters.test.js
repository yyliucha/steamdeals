import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAppDetailsUrl, parseAppDetails, syncPrices, chunk, descriptor } from '../src/adapters/steam.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/steam-appdetails.json', import.meta.url), 'utf8'));

test('buildAppDetailsUrl 带上 appids / 区服 / 语言 / filters', () => {
  const url = new URL(buildAppDetailsUrl([730, 570], { region: 'cn', lang: 'schinese', filters: 'price_overview' }));
  assert.equal(url.origin + url.pathname, 'https://store.steampowered.com/api/appdetails');
  assert.equal(url.searchParams.get('appids'), '730,570');
  assert.equal(url.searchParams.get('cc'), 'cn');
  assert.equal(url.searchParams.get('l'), 'schinese');
  assert.equal(url.searchParams.get('filters'), 'price_overview');
});

test('parseAppDetails 把有价格的游戏解析成报价，免费/不存在记为 skipped', () => {
  const { offers, skipped } = parseAppDetails(fixture, { region: 'cn' });

  assert.equal(offers.length, 2);
  const cp = offers.find((o) => o.steamAppid === 1091500);
  assert.equal(cp.platformCode, 'steam');
  assert.equal(cp.platformProductId, '1091500');
  assert.equal(cp.priceCents, 14900);
  assert.equal(cp.originalCents, 29800);
  assert.equal(cp.discountPct, 50);
  assert.equal(cp.currency, 'CNY');
  assert.equal(cp.region, 'cn');
  assert.equal(cp.buyUrl, 'https://store.steampowered.com/app/1091500/');
  assert.equal(cp.inStock, true);

  const free = skipped.find((s) => s.appid === 730);
  assert.equal(free.reason, 'free');
  const missing = skipped.find((s) => s.appid === 999999);
  assert.equal(missing.reason, 'not_found_or_region_locked');
});

test('parseAppDetails 容忍空响应', () => {
  assert.deepEqual(parseAppDetails(null), { offers: [], skipped: [] });
});

test('chunk 按批切分且不丢尾巴', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test('syncPrices 走批量请求、去重、把失败项归入 skipped（无网络，靠注入 fetch）', async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    const ids = new URL(url).searchParams.get('appids').split(',');
    const body = Object.fromEntries(ids.map((id) => [id, fixture[id] ?? { success: false }]));
    const text = JSON.stringify(body);
    return {
      ok: true,
      status: 200,
      url,
      headers: { get: () => 'application/json' },
      text: async () => text,
    };
  };

  const result = await syncPrices({
    appids: [1091500, 1245620, 730, 999999, 1091500],
    fetchImpl: fakeFetch,
    batchSize: 30,
    rateLimitMs: 0,
  });

  assert.equal(calls.length, 1, '5 个 appid 应合成 1 次请求');
  assert.equal(result.requests, 1);
  assert.equal(result.offers.length, 2);
  assert.equal(result.skipped.length, 2);
  assert.ok(result.bytes > 0);
});

test('EI 批：描述符 getter 每次求值跟随 env（默认 cn/CNY；切 us/USD 后 URL 与报价跟随）', () => {
  const prevRegion = process.env.SITE_BASE_REGION;
  const prevCurrency = process.env.SITE_BASE_CURRENCY;
  try {
    delete process.env.SITE_BASE_REGION;
    delete process.env.SITE_BASE_CURRENCY;
    assert.equal(descriptor.defaultRegion, 'cn', '默认本位币区域 cn（国区报价是业务核心）');
    assert.equal(descriptor.currency, 'CNY', '默认本位币货币 CNY');
    const defaultUrl = new URL(buildAppDetailsUrl([730]));
    assert.equal(defaultUrl.searchParams.get('cc'), 'cn', 'buildAppDetailsUrl 默认 cc 跟随 baseRegion');

    // EI 验收②：切 site.baseRegion=us + baseCurrency=USD → 价格同步美区且 USD（env 即 settings 水合值）
    process.env.SITE_BASE_REGION = 'us';
    process.env.SITE_BASE_CURRENCY = 'usd';
    assert.equal(descriptor.defaultRegion, 'us', 'getter 热加载：区域切美区立即生效');
    assert.equal(descriptor.currency, 'USD', '货币归一化大写');
    const usUrl = new URL(buildAppDetailsUrl([730]));
    assert.equal(usUrl.searchParams.get('cc'), 'us', '切配置后 cc=us');
    const { offers } = parseAppDetails(fixture, {});
    assert.ok(offers.length > 0);
    assert.equal(offers[0].region, 'us', '解析默认 region 跟随 baseRegion');
    // 夹具响应里带的是 CNY（currency 以 Steam 响应为准，descriptor.currency 只作兜底）
    assert.equal(offers[0].currency, 'CNY', '响应自带 currency 优先');
  } finally {
    if (prevRegion === undefined) delete process.env.SITE_BASE_REGION; else process.env.SITE_BASE_REGION = prevRegion;
    if (prevCurrency === undefined) delete process.env.SITE_BASE_CURRENCY; else process.env.SITE_BASE_CURRENCY = prevCurrency;
  }
});

// 缺陷回归（2026-11-30）：ITAD `POST /games/prices/v3` 的响应**不含 title**（只有 id/historyLow/deals），
// 而 ingest 的结构校验要求 title 非空 → 线上 255/255 全部 shape_mismatch、inserted=0。
// 修复：search 阶段按 id 缓存名称，normalizeDeals 回退使用。
test('ITAD：prices v3 响应无 title 时用 titles 映射回退（shapeMismatch 回归）', async () => {
  const { normalizeDeals } = await import('../src/adapters/itad.js');
  const prices = [{
    id: 'uuid-1',
    deals: [{
      shop: { id: 61, name: 'Steam' },
      price: { amount: 9.99, currency: 'CNY' },
      regular: { amount: 19.99 },
      cut: 50,
      url: 'https://itad.link/uuid-1',
    }],
  }];
  const titles = new Map([['uuid-1', 'Portal 2']]);
  const { offers } = normalizeDeals(prices, { titles });
  assert.equal(offers.length, 1, '一条 deal 摊平成一条 offer');
  assert.equal(offers[0].title, 'Portal 2', 'title 从 search 阶段缓存回退（不再为 null）');
  assert.equal(offers[0].priceCents, 999, '价格转分正确');
});

// 2026-12-02（所有者要求）：后台游戏详情页加载官方截图/视频（Steam 商店同款）。
test('2026-12-02：官方截图/预告片——normalize 提取 + 写库 + 弹窗展示', async () => {
  const { readFileSync } = await import('node:fs');
  const meta = readFileSync('src/adapters/steam-meta.js', 'utf8');
  assert.match(meta, /screenshots: Array\.isArray\(data\.screenshots\)/, 'normalize 提取 screenshots');
  assert.match(meta, /movies: Array\.isArray\(data\.movies\)/, 'normalize 提取 movies');
  assert.match(meta, /path_thumbnail/, '截图缩略图 URL');
  assert.match(meta, /mp4\?\.max|mp4: m\.mp4\?\.max/, '视频 mp4 源');
  const pg = readFileSync('src/store/pg.js', 'utf8');
  assert.match(pg, /add column if not exists screenshots jsonb/, 'screenshots 列');
  assert.match(pg, /add column if not exists movies jsonb/, 'movies 列');
  assert.match(pg, /export async function setGameMedia/, 'setGameMedia 写库');
  const st = readFileSync('src/steam-status.js', 'utf8');
  assert.match(st, /db\.setGameMedia\(q, \{ steamAppid: appid/, 'applySteamDetails 写媒体');
  const dlg = readFileSync('frontend/src/components/GameDetailDialog.vue', 'utf8');
  assert.match(dlg, /gdd-shots/, '弹窗截图网格');
  assert.match(dlg, /gdd-movies/, '弹窗视频区');
  assert.match(dlg, /<video[\s\S]{0,80}controls/, '视频可播放');
});

// 2026-12-02（所有者反馈：截图直连打不开）：Steam CDN 国内浏览器不通 → 媒体一律走服务器代理。
test('2026-12-02：媒体代理 /img/proxy（白名单 + 前端 mediaUrl）', async () => {
  const { readFileSync } = await import('node:fs');
  const srv = readFileSync('src/server.js', 'utf8');
  assert.match(srv, /path === '\/img\/proxy'/, '媒体代理路由');
  assert.match(srv, /isAllowedSteamImageUrl\(target\)/, '白名单校验（.steamstatic.com）');
  assert.match(srv, /isVideo/, '视频不缓存只转发');
  const dlg = readFileSync('frontend/src/components/GameDetailDialog.vue', 'utf8');
  assert.match(dlg, /function mediaUrl\(u\)/, '前端 mediaUrl 函数');
  assert.match(dlg, /\/img\/proxy\?url=/, '媒体走代理');
  assert.match(dlg, /mediaUrl\(s\.thumb \|\| s\.full\)/, '截图走代理');
  assert.match(dlg, /mediaUrl\(m\.mp4\)/, '视频走代理');
});
