// 业务设置：数据库是事实源，进程启动时水合回 process.env。
//
// 为什么是"水合"而不是把所有读取点改成 config 对象：
//   scheduler / notify / proxy / adapters 都直接读 process.env，这些逻辑已经被测试覆盖；
//   把 DB 值写回 env 可以让它们零改动地继续工作，同时用户侧不再需要改 .env。
//
// 优先级：数据库 > 环境变量 > 代码默认值。
// 这样老部署的 .env 仍能作为首次导入/兜底，新部署在 /setup 或控制台写库后立即以库为准。
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { parseProxy } from './proxy.js';
import {
  EMAIL_SCHEMA,
  decryptSecret,
  encryptSecret,
  loadSecretKey,
  normalizeEmail,
} from './email-auth.js';

export const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return 'unknown';
  }
})();

export const SETUP_COMPLETED_KEY = 'setup.completed_at';
export const SETUP_BY_KEY = 'setup.completed_by';
export const SETTINGS_REVISION_KEY = 'settings.revision';

export const GOG_REGION_CODES = ['cn', 'hk', 'tw', 'us', 'jp', 'ru', 'tr', 'ar'];
export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error'];
// EN 批（docs/CSP-HARDENING.md）：CSP 三档——默认正式拦截（所有者 2026-11-24 决策），
// report-only 只作观察/收敛期用，off 供紧急回滚。
export const CSP_MODES = ['enforce', 'report-only', 'off'];

// FV 批（docs/HEAD-FOOT-INJECTION.md §4）：head/foot 注入单段上限（UTF-8 字节），
// 校验层（validateSetting）与服务端注入层（server.js 的 injectSpaHtml）共用同一常量，防两层口径漂移。
export const HEAD_FOOT_INJECTION_MAX_BYTES = 20 * 1024;

// ---------------------------------------------------------------- CQ 批（docs/SETTINGS-IA.md §2.6）
// 渲染 meta：section（卡/折叠组 id）/ tier（primary 常用 | advanced 进折叠）/ sum（折叠标题行摘要模板，{v}=当前值）。
// 只加展示元数据，不改任何 key / 默认值 / env / 语义。
const SETTINGS_META = {
  // 数据源与采集——按平台卡片（全局/Steam/杉果/ITAD/GOG+Humble/发现与热度）
  'sources.steam.enabled': { section: 'steam', tier: 'primary' },
  'sources.steam.priceIntervalMin': { section: 'steam', tier: 'primary' },
  'sources.steam.apiKey': { section: 'steam', tier: 'primary' },
  'sources.steam.initialDelaySec': { section: 'global', tier: 'primary', sum: 'Steam 首轮 {v} 秒' },
  'steamStatus.rateMs': { section: 'steam', tier: 'advanced', sum: '状态判定 {v}ms' },
  'steamStatus.limit': { section: 'steam', tier: 'advanced', sum: '状态判定 {v} 条' },
  'steamStatus.intervalMin': { section: 'steam', tier: 'advanced', sum: '每 {v} 分' },
  'steamStatus.initialDelaySec': { section: 'steam', tier: 'advanced', sum: '首轮 {v} 秒' },
  'sources.sonkwo.enabled': { section: 'sonkwo', tier: 'primary' },
  'sources.sonkwo.intervalMin': { section: 'sonkwo', tier: 'primary' },
  'sources.discover.enabled': { section: 'sonkwo', tier: 'primary' },
  'sources.sonkwo.limit': { section: 'sonkwo', tier: 'advanced', sum: '每轮 {v} 条' },
  'sources.sonkwo.initialDelaySec': { section: 'global', tier: 'primary', sum: '杉果首轮 {v} 秒' },
  'sources.discover.intervalMin': { section: 'sonkwo', tier: 'advanced', sum: 'SKU 发现 {v} 分' },
  'sources.discover.initialDelaySec': { section: 'global', tier: 'primary', sum: '发现首轮 {v} 秒' },
  'sources.itad.enabled': { section: 'itad', tier: 'primary' },
  'sources.itad.apiKey': { section: 'itad', tier: 'primary' },
  'sources.itad.intervalMin': { section: 'itad', tier: 'primary' },
  'sources.itad.limit': { section: 'itad', tier: 'advanced', sum: '每轮 {v} 条' },
  'sources.itad.initialDelaySec': { section: 'global', tier: 'primary', sum: 'ITAD 首轮 {v} 秒' },
  'sources.gog.enabled': { section: 'gog-humble', tier: 'primary' },
  'sources.gog.intervalMin': { section: 'gog-humble', tier: 'primary' },
  'sources.gog.limit': { section: 'gog-humble', tier: 'primary' },
  'sources.gog.initialDelaySec': { section: 'global', tier: 'primary', sum: 'GOG 首轮 {v} 秒' },
  'sources.gog.regions': { section: 'gog-humble', tier: 'advanced', sum: 'GOG 区服 {v}' },
  'sources.humble.enabled': { section: 'gog-humble', tier: 'primary' },
  'sources.humble.intervalMin': { section: 'gog-humble', tier: 'primary' },
  'sources.humble.limit': { section: 'gog-humble', tier: 'primary' },
  'sources.humble.initialDelaySec': { section: 'global', tier: 'primary', sum: 'Humble 首轮 {v} 秒' },
  'discovery.pages': { section: 'discovery', tier: 'primary' },
  'discovery.fallbackLimit': { section: 'discovery', tier: 'primary' },
  'discovery.intervalMin': { section: 'discovery', tier: 'primary' },
  // FW 批（docs/SLOW-SYNC.md §4/§5）：热度低频参数与 discovery 同卡「发现与热度」。
  // 三项进折叠（tier=advanced）——该卡已有 3 项常用，CQ 批「每卡常用 ≤3 项」由 test/settings.test.js 锁死。
  'heat.limit': { section: 'discovery', tier: 'advanced', sum: '热度每轮 {v} 款' },
  'heat.intervalMin': { section: 'discovery', tier: 'advanced', sum: '热度每 {v} 分' },
  'heat.initialDelaySec': { section: 'discovery', tier: 'advanced', sum: '热度首轮 {v} 秒' },
  // EI 批（docs/STEAM-SYNC-STATUS-AND-RATING.md §11）：同步区域卡（内容 vs 本位币两套口径）
  'sync.contentRegion': { section: 'sync-region', tier: 'primary' },
  'site.baseRegion': { section: 'sync-region', tier: 'primary' },
  'site.baseCurrency': { section: 'sync-region', tier: 'primary' },
  // 站点与内容——常用 4 项 + 推荐与评分折叠
  'site.adultDisplay': { section: 'site', tier: 'primary' },
  'site.publicUrl': { section: 'site', tier: 'primary' },
  // FV 批（docs/HEAD-FOOT-INJECTION.md §2）：head/foot 注入——站点与内容卡常用区（text 多行）
  'site.headInjection': { section: 'site', tier: 'primary' },
  'site.footInjection': { section: 'site', tier: 'primary' },
  'app.mobileRedirectEnabled': { section: 'site', tier: 'primary' },
  'app.syncIntervalMin': { section: 'schedule', tier: 'advanced', sum: 'App 版本同步 {v} 分' },
  // FY-1（docs/SETTINGS-REDESIGN.md §2）：时区原属「高级」组、但展示在「站点与内容」卡（跨组 keys）；
  // 重划为「对象」组后必须只归一组（否则会被两张卡重复渲染），故 group 归 site，并删掉「时区与显示」重复分区。
  'system.timezone': { section: 'site', tier: 'primary' },
  'app.deviceRateMax': { section: 'recommend', tier: 'primary' },
  'app.deviceRateWindowSec': { section: 'recommend', tier: 'primary' },
  'personal.tasteWeight': { section: 'recommend', tier: 'advanced', sum: '口味权重 {v}' },
  'personal.scoreDiscountWeight': { section: 'recommend', tier: 'advanced', sum: '折扣 {v}' },
  'personal.scoreReviewWeight': { section: 'recommend', tier: 'advanced', sum: '好评 {v}' },
  'personal.scoreHeatWeight': { section: 'recommend', tier: 'advanced', sum: '热度 {v}' },
  'personal.behaviorLogEnabled': { section: 'recommend', tier: 'primary' },
  // 高级——4 个折叠组
  'system.circuitThreshold': { section: 'schedule', tier: 'advanced' },
  'system.circuitCooldownMin': { section: 'schedule', tier: 'advanced', sum: '熔断 {v} 分' },
  'system.chartOnSync': { section: 'schedule', tier: 'advanced' },
  'system.backupEnabled': { section: 'schedule', tier: 'advanced', sum: '手动备份 {v}' },
  // FW 批（docs/SLOW-SYNC.md §5）：403/429 切代理 + 全站速率闸门——进「调度与熔断」卡折叠区。
  // 该卡现有 5 项全部在折叠里，本批 5 项若放常用区 = 5 项 > CQ 的「每卡常用 ≤3」上限，故全进折叠。
  'sync.rotateOn403': { section: 'schedule', tier: 'advanced', sum: '403 切代理 {v}' },
  'sync.rotateOn429': { section: 'schedule', tier: 'advanced', sum: '429 切代理 {v}' },
  'sync.rateGatePerMin': { section: 'schedule', tier: 'advanced', sum: '闸门 {v}/分' },
  'sync.rotateMaxPerRequest': { section: 'schedule', tier: 'advanced', sum: '每请求 {v} 条' },
  'sync.rateMaxWaitMs': { section: 'schedule', tier: 'advanced', sum: '闸门等待 {v}ms' },
  // FW-3（docs/SLOW-SYNC.md §1.3 决策 16、§5）：403 预警节流两项——与上面 5 项同区（调度与熔断折叠区）。
  'sync.forbiddenAlertThreshold': { section: 'schedule', tier: 'advanced', sum: '403 预警 {v} 次' },
  'sync.forbiddenAlertWindowMin': { section: 'schedule', tier: 'advanced', sum: '预警间隔 {v} 分' },
  'system.backupIntervalMin': { section: 'backup', tier: 'advanced', sum: '间隔 {v}' },
  'system.backupInitialDelaySec': { section: 'backup', tier: 'advanced', sum: '轮延迟 {v}' },
  'system.logsPruneEnabled': { section: 'backup', tier: 'advanced', sum: '清理 {v}' },
  'system.logsPruneDays': { section: 'backup', tier: 'advanced', sum: '保留 {v} 天' },
  'system.logLevel': { section: 'backup', tier: 'advanced', sum: '{v}' },
  'images.enabled': { section: 'cache', tier: 'advanced', sum: '缓存 {v}' },
  'images.intervalMin': { section: 'cache', tier: 'advanced', sum: '补图 {v}' },
  'images.initialDelaySec': { section: 'cache', tier: 'advanced', sum: '首轮 {v}' },
  'images.limit': { section: 'cache', tier: 'advanced', sum: '每轮 {v}' },
  'images.sleepMs': { section: 'cache', tier: 'advanced' },
  'images.maxBytes': { section: 'cache', tier: 'advanced' },
};

/**
 * CQ 批：分区（卡/折叠组）注册表——每个 group 下的渲染顺序、标题、图标与固定 keys。
 * keys 显式列出（可跨 group 引用，如 site 常用里的 system.timezone）；未列 keys 的分区由 SETTINGS_META.section 推导。
 */
export const SETTINGS_SECTIONS = [
  { group: 'sources', id: 'global', title: '全局', icon: '⚙️', hint: '各源首轮延迟', compact: 2 },
  { group: 'sources', id: 'steam', title: 'Steam', icon: '🎮', foldTitle: '高级' },
  { group: 'sources', id: 'sonkwo', title: '杉果', icon: '🛒', foldTitle: '高级' },
  { group: 'sources', id: 'itad', title: 'ITAD', icon: '🔗', foldTitle: '高级' },
  { group: 'sources', id: 'gog-humble', title: 'GOG / Humble', icon: '🕹️', hint: '两个平台', compact: 3, foldTitle: '高级' },
  { group: 'sources', id: 'discovery', title: '发现与热度', icon: '📈', hint: 'steam-discovery', foldTitle: '高级设置' },
  // EI 批（docs/STEAM-SYNC-STATUS-AND-RATING.md §11）：跨组 keys（site.baseRegion/baseCurrency 属 site 组，
  // 但展示归「同步区域」卡）——与 system.timezone 进「站点与内容」卡同款机制。
  { group: 'sources', id: 'sync-region', title: '同步区域', icon: '🌍', hint: '内容统一美国 · 价格本位币', keys: ['sync.contentRegion', 'site.baseRegion', 'site.baseCurrency'] },
  { group: 'site', id: 'site', title: '站点与内容', icon: '🌐', keys: ['site.adultDisplay', 'site.publicUrl', 'app.mobileRedirectEnabled', 'system.timezone', 'site.headInjection', 'site.footInjection'] },
  { group: 'site', id: 'recommend', title: '推荐与评分', icon: '⭐', foldTitle: '推荐与评分' },
  // FY-1（docs/SETTINGS-REDESIGN.md §2）：原「高级」拆成两个对象组——
  // 调度与熔断卡 → schedule（同步与调度）；备份与日志 + 缓存与图片卡 → ops（运维与存储）。
  // 「时区与显示」卡删除：system.timezone 已在上面「站点与内容」卡的 keys 里（同一 key 不再跨两组重复渲染）。
  { group: 'schedule', id: 'schedule', title: '调度与熔断', icon: '🔧', foldTitle: '调度与熔断' },
  { group: 'ops', id: 'backup', title: '备份与日志', icon: '🗄️', foldTitle: '备份与日志' },
  { group: 'ops', id: 'cache', title: '缓存与图片', icon: '🖼️', foldTitle: '缓存与图片' },
];

// CQ 批：分组内其余（alerts/access/network）保持平铺，分区回退到分组本身。
// FY-1（docs/SETTINGS-REDESIGN.md §2）：auth + security 合并为 access（账号与安全），仍是平铺组。
export const PLAIN_GROUPS = new Set(['alerts', 'access', 'network']);

const def = (key, env, group, label, type, defaultValue, extra = {}) => ({
  key,
  env,
  group,
  label,
  type,
  default: defaultValue,
  secret: type === 'secret',
  // CQ 批：渲染 meta（SETTINGS_META 只加展示信息；不设的项 section=null 走平铺）
  section: SETTINGS_META[key]?.section ?? null,
  tier: SETTINGS_META[key]?.tier ?? 'primary',
  sum: SETTINGS_META[key]?.sum ?? null,
  ...extra,
});

/**
 * 45 项业务设置。env 字段是旧变量名，用于首次导入与兜底。
 * store: 'smtp' 的项落到已有的 smtp_settings 表，其余落 app_settings。
 */
export const SETTINGS = [
  // ---- 数据源 ----
  def('sources.steam.enabled', 'STEAM_ENABLED', 'sources', 'Steam', 'bool', true, { help: 'Steam 官方商店价格（国内网络可能不可达）。' }),
  def('sources.sonkwo.enabled', 'SONKWO_ENABLED', 'sources', '杉果', 'bool', true, { help: '杉果（境内可直连）。' }),
  def('sources.itad.enabled', 'ITAD_ENABLED', 'sources', 'ITAD 聚合', 'bool', true, { help: '需要 ITAD API Key；不填 Key 时该源会自动跳过。' }),
  def('sources.gog.enabled', 'GOG_ENABLED', 'sources', 'GOG', 'bool', true),
  def('sources.humble.enabled', 'HUMBLE_ENABLED', 'sources', 'Humble', 'bool', true),
  def('sources.discover.enabled', 'DISCOVER_ENABLED', 'sources', '杉果 SKU 自动发现', 'bool', false, { advanced: true }),

  def('sources.steam.priceIntervalMin', 'STEAM_PRICE_INTERVAL_MIN', 'sources', 'Steam 价格刷新间隔（分钟）', 'int', 1440, {
    min: 0,
    max: 10080,
    help: '定时刷新系统中已有 Steam 报价的游戏。建议 1440 分钟（每天一次）；间隔越短，请求越多，也更容易遇到 Steam 429。设为 0 可关闭。',
  }),
  def('sources.sonkwo.intervalMin', 'SONKWO_INTERVAL_MIN', 'sources', '杉果间隔（分钟）', 'int', 60, { min: 0, max: 10080 }),
  def('sources.itad.intervalMin', 'ITAD_INTERVAL_MIN', 'sources', 'ITAD 间隔（分钟）', 'int', 1440, { min: 0, max: 10080 }),
  def('sources.gog.intervalMin', 'GOG_INTERVAL_MIN', 'sources', 'GOG 间隔（分钟）', 'int', 720, { min: 0, max: 10080 }),
  def('sources.humble.intervalMin', 'HUMBLE_INTERVAL_MIN', 'sources', 'Humble 间隔（分钟）', 'int', 720, { min: 0, max: 10080 }),
  // CC 批（docs/SOURCE-SYNC-COVERAGE.md §3.4）：四源每轮处理条数（调大可加速覆盖，注意单轮时长）
  def('sources.itad.limit', 'SOURCES_ITAD_LIMIT', 'sources', 'ITAD 每轮条数', 'int', 50, { min: 1, max: 1000, help: 'ITAD 每轮候选数（搜索约 1s/条）。' }),
  def('sources.gog.limit', 'SOURCES_GOG_LIMIT', 'sources', 'GOG 每轮条数', 'int', 50, { min: 1, max: 1000, help: 'GOG 每轮候选数（约 1.2–1.5s/条）。' }),
  def('sources.humble.limit', 'SOURCES_HUMBLE_LIMIT', 'sources', 'Humble 每轮条数', 'int', 50, { min: 1, max: 1000, help: 'Humble 每轮候选数（约 1.5s/条）。' }),
  def('sources.sonkwo.limit', 'SOURCES_SONKWO_LIMIT', 'sources', '杉果每轮条数', 'int', 0, { min: 0, max: 10000, help: '杉果每轮 SKU 数（0 = 全部 SKU）。' }),
  def('sources.discover.intervalMin', 'DISCOVER_INTERVAL_MIN', 'sources', 'SKU 发现间隔（分钟）', 'int', 720, { min: 0, max: 10080, advanced: true }),

  // ---- 站点与内容分级（docs/STEAM-SYNC-STATUS-AND-RATING.md §5.2）----
  def('site.adultDisplay', 'SITE_ADULT_DISPLAY', 'site', '成人内容展示策略', 'enum', 'hide', {
    options: ['hide', 'badge', 'show'],
    help: '按 Steam 平台标签派生的站点标记（非法律定性）：hide=前台不展示（默认，后台始终可见）/ badge=展示并带「成人内容」角标 / show=正常展示。',
  }),
  // CB 批（docs/PRICE-REPORT-EMAIL.md §3.4）：邮件/后台生成的站内链接基准地址（CLI 场景拿不到 req）
  def('site.publicUrl', 'SITE_PUBLIC_URL', 'site', '站点公开地址', 'string', 'https://sd.yyliucha.cn', {
    help: '价格报表邮件里的站内链接（首页/搜索/CTA）以它为准；留空回退默认值。',
  }),
  // FV 批（docs/HEAD-FOOT-INJECTION.md §2）：站点 head/foot 注入——原样 HTML（RUM/统计脚本），
  // 后台设置页自动渲染（text 多行输入框）；保存即热加载，无需改代码发版。
  def('site.headInjection', 'SITE_HEAD_INJECTION', 'site', 'Head 注入（</head> 前）', 'text', '', {
    help: '原样 HTML 注入到 </head> 前，仅填可信代码（如 RUM/统计脚本）；最长 20KB。保存后刷新页面即生效，无需发版。',
  }),
  def('site.footInjection', 'SITE_FOOT_INJECTION', 'site', 'Foot 注入（</body> 前）', 'text', '', {
    help: '原样 HTML 注入到 </body> 前，仅填可信代码；最长 20KB。保存后刷新页面即生效，无需发版。',
  }),
  // CA-5（docs/APP-NATIVE.md §5）：手机浏览器前台跳转 /app（默认关闭，等原生 App（CG）发布后开启）
  def('app.mobileRedirectEnabled', 'APP_MOBILE_REDIRECT_ENABLED', 'site', '手机浏览器前台跳转 /app', 'bool', false, {
    help: '开启后手机浏览器访问前台页面（/ 等）跳转到 App 下载页；/console、/login、/register、/app、/banned、/appeal、/setup、/change-password 与 /api/* 豁免。',
  }),
  // CO-3/C2（docs/DESIGN-AUDIT.md C2）：/api/app/* 设备维度限流——X-Device-Id 为键，
  // 每个设备独立窗口，超限 429（不封禁）；豁免封禁/黑名单的设计取舍不变。
  def('app.deviceRateMax', 'APP_DEVICE_RATE_MAX', 'site', 'App 设备限流（次/窗口）', 'int', 300, {
    min: 10,
    max: 100000,
    advanced: true,
    help: '同一设备（X-Device-Id）在窗口内允许的 /api/app/* 请求数；超限返回 429 并记审计日志，不封禁设备。正常使用无感（全局 IP 限流 150 次/分钟更严）。',
  }),
  def('app.deviceRateWindowSec', 'APP_DEVICE_RATE_WINDOW_SEC', 'site', 'App 设备限流窗口（秒）', 'int', 60, {
    min: 10,
    max: 3600,
    advanced: true,
    help: '设备限流的滑动窗口长度；配合「App 设备限流（次/窗口）」使用。',
  }),
  // DR 批（docs/APP-INSTANT-UPDATE.md §3.1）：App Release 同步间隔 60→15 分钟可配（DB 热加载，
  // env APP_RELEASE_SYNC_INTERVAL_MIN 兜底；保存后调度器约 15 秒内重建任务表生效）。
  // 语义上属调度间隔，进「调度与熔断」折叠组（不挤占「站点与内容」常用 4 项，CQ 契约不变）。
  def('app.syncIntervalMin', 'APP_RELEASE_SYNC_INTERVAL_MIN', 'schedule', 'App 版本同步间隔（分钟）', 'int', 15, {
    min: 1,
    max: 10080,
    help: '站点同步 GitHub Release（App 最新版）的轮询间隔；发版后想立即可更新，可在「游戏管理 → 同步与回填」的 App 版本卡点「立即同步」。',
  }),
  def('steamStatus.rateMs', 'STEAM_STATUS_RATE_MS', 'sources', 'Steam 状态判定限速（毫秒）', 'int', 1500, {
    min: 0,
    max: 30000,
    advanced: true,
    help: 'steam-status 任务逐 appid 请求的间隔；与热度/回填共用 Steam 200 次/5 分钟配额。',
  }),
  def('steamStatus.limit', 'STEAM_STATUS_LIMIT', 'sources', 'Steam 状态判定每轮上限', 'int', 20000, {
    min: 1000,
    max: 200000,
    advanced: true,
    help: 'steam-status 每轮最多尝试多少款（每款平均 2 次请求；FP 批从 6000 提到 20000 ≈ 20 万目录 10 天一轮，可配 3–5 万加速）；steam_checked_at 续跑游标，下轮继续。注意：库里已保存过的值会覆盖此默认，改默认需同步改「系统设置」。',
  }),
  def('steamStatus.intervalMin', 'STEAM_STATUS_INTERVAL_MIN', 'sources', 'Steam 状态判定间隔（分钟）', 'int', 1440, {
    min: 0,
    max: 10080,
    advanced: true,
    help: '每天重判一次（X 批：原每周 10080 分钟）；0 可关闭定时任务（手工 node src/cli.js steam-status 仍可用）。',
  }),
  def('steamStatus.initialDelaySec', 'STEAM_STATUS_INITIAL_DELAY_SEC', 'sources', 'Steam 状态判定首轮延迟（秒）', 'int', 600, {
    min: 0,
    max: 86400,
    advanced: true,
    help: '应用启动并完成初始化后，等待多久开始第一次自动状态判定（原 Y 批，AB 批补设置项；其余任务均有同款键）。',
  }),

  def('sources.steam.initialDelaySec', 'STEAM_INITIAL_DELAY_SEC', 'sources', 'Steam 价格首轮延迟（秒）', 'int', 600, {
    min: 0,
    max: 86400,
    advanced: true,
    help: '应用启动并完成初始化后，等待多久开始第一次自动价格刷新；之后按 Steam 价格刷新间隔执行。',
  }),
  def('sources.sonkwo.initialDelaySec', 'SONKWO_INITIAL_DELAY_SEC', 'sources', '杉果首轮延迟（秒）', 'int', 180, { min: 0, max: 86400, advanced: true }),
  def('sources.itad.initialDelaySec', 'ITAD_INITIAL_DELAY_SEC', 'sources', 'ITAD 首轮延迟（秒）', 'int', 300, { min: 0, max: 86400, advanced: true }),
  def('sources.gog.initialDelaySec', 'GOG_INITIAL_DELAY_SEC', 'sources', 'GOG 首轮延迟（秒）', 'int', 600, { min: 0, max: 86400, advanced: true }),
  def('sources.humble.initialDelaySec', 'HUMBLE_INITIAL_DELAY_SEC', 'sources', 'Humble 首轮延迟（秒）', 'int', 720, { min: 0, max: 86400, advanced: true }),
  def('sources.discover.initialDelaySec', 'DISCOVER_INITIAL_DELAY_SEC', 'sources', 'SKU 发现首轮延迟（秒）', 'int', 900, { min: 0, max: 86400, advanced: true }),
  def('alerts.initialDelaySec', 'ALERTS_INITIAL_DELAY_SEC', 'alerts', '提醒检查首轮延迟（秒）', 'int', 420, { min: 0, max: 86400, advanced: true }),

  // ---- Key 与区服 ----
  def('sources.itad.apiKey', 'ITAD_API_KEY', 'sources', 'ITAD API Key', 'secret', '', {
    help: '在 https://isthereanydeal.com/apps/my/ 申请。留空则 ITAD 源跳过。',
  }),
  def('sources.steam.apiKey', 'STEAM_API_KEY', 'sources', 'Steam Web API Key', 'secret', '', {
    help: '用于 Steam 游戏库同步；采集价格不依赖它。',
  }),
  def('sources.gog.regions', 'GOG_REGIONS', 'sources', 'GOG 区服', 'string', 'cn', {
    help: `逗号分隔：${GOG_REGION_CODES.join(', ')}`,
  }),
  // ---- EI 批（docs/STEAM-SYNC-STATUS-AND-RATING.md §11）：同步双区域配置 ----
  // 内容链路统一美区拿全量；价格链路本位币区域。保存后：价格下一轮同步生效、前台默认 region 立即生效。
  def('sync.contentRegion', 'SYNC_CONTENT_REGION', 'sources', '内容采集区域', 'string', 'us', {
    help: '元数据/状态/分级/发现等内容采集的 Steam cc 区域（默认 us：国区商店隐藏成人/锁区内容，美区才能拿全量）。价格采集不受此项影响。',
  }),
  def('site.baseRegion', 'SITE_BASE_REGION', 'site', '本位币区域', 'string', 'cn', {
    help: '价格同步区域与前台查询默认 region（默认 cn：国区报价是业务核心）。切换即切换比价口径（offers 已有 region/currency 维度，不改表结构）。',
  }),
  def('site.baseCurrency', 'SITE_BASE_CURRENCY', 'site', '本位币货币', 'string', 'CNY', {
    help: '展示/入库货币，随本位币区域映射（默认 CNY；切美区时建议 USD）。',
  }),

  // ---- 提醒 ----
  def('alerts.enabled', 'ALERTS_ENABLED', 'alerts', '启用降价提醒', 'bool', true),
  def('alerts.intervalMin', 'ALERTS_INTERVAL_MIN', 'alerts', '提醒检查间隔（分钟）', 'int', 360, { min: 0, max: 10080 }),
  def('alerts.webhookUrl', 'ALERT_WEBHOOK_URL', 'alerts', '通用 Webhook', 'secret', '', {
    help: 'POST 一个 JSON，包含 text 与 alerts 数组。',
  }),
  def('alerts.wecomUrl', 'WECOM_WEBHOOK_URL', 'alerts', '企业微信群机器人', 'secret', '', {
    help: '群设置 → 添加机器人 → 复制 webhook 地址。',
  }),
  def('alerts.emailTo', 'ALERT_EMAIL_TO', 'alerts', '邮件收件人', 'string', '', {
    help: '多个收件人用逗号分隔；不填则邮件通道不启用。',
  }),
  def('alerts.smtp.host', 'SMTP_HOST', 'alerts', 'SMTP 主机', 'string', '', { store: 'smtp', column: 'host', help: '如 smtp.qq.com。' }),
  def('alerts.smtp.port', 'SMTP_PORT', 'alerts', 'SMTP 端口', 'int', 465, { min: 1, max: 65535, store: 'smtp', column: 'port' }),
  def('alerts.smtp.secure', 'SMTP_SECURE', 'alerts', 'SMTP 加密', 'bool', true, { store: 'smtp', column: 'secure', help: '465 用 SSL；587 用 STARTTLS（关闭此项）。' }),
  def('alerts.smtp.user', 'SMTP_USER', 'alerts', 'SMTP 账号', 'string', '', { store: 'smtp', column: 'username' }),
  def('alerts.smtp.pass', 'SMTP_PASS', 'alerts', 'SMTP 授权码', 'secret', '', { store: 'smtp', column: 'password_enc', help: 'QQ/163 使用授权码，不是登录密码。' }),
  def('alerts.smtp.from', 'SMTP_FROM', 'alerts', '发件人', 'string', '', { store: 'smtp', column: 'from_addr', help: '留空则使用 SMTP 账号。' }),
  def('alerts.appealEmail', 'APPEAL_EMAIL', 'alerts', '申诉邮箱', 'string', '', {
    help: '封禁页/申诉页展示的邮箱。留空则依次回退到：邮件收件人 → 发件人 → SMTP 账号。',
  }),
  // CO-1/A5（docs/DESIGN-AUDIT.md A5）：任务失败邮件告警——默认关闭，不新增 SMTP 依赖（复用提醒邮件的 SMTP 配置）
  def('alerts.jobFailureEmail', 'ALERTS_JOB_FAILURE_EMAIL', 'alerts', '任务失败邮件告警', 'bool', false, {
    help: '调度任务失败时向告警收件人发信（收件人回退链：申诉邮箱 → 邮件收件人 → 发件人 → SMTP 账号）；需已配置 SMTP，否则失败只记录不发信。',
  }),
  // CO-4/E4（docs/LOGGING-SCHEMA.md §4）：入库聚合告警阈值——单轮 shape_mismatch / offer_failed
  // 达到 max(最少条数, ⌈总数×占比%⌉) 时记 error 级聚合事件（ingest.shape_threshold / ingest.failure_threshold）
  def('alerts.ingestAlertMin', 'ALERTS_INGEST_ALERT_MIN', 'alerts', '入库告警最少条数', 'int', 5, {
    min: 1,
    max: 100000,
    help: '单轮入库失败/字段缺失达到该条数且占比达标时触发聚合告警日志。',
  }),
  def('alerts.ingestAlertPct', 'ALERTS_INGEST_ALERT_PCT', 'alerts', '入库告警占比（%）', 'int', 50, {
    min: 1,
    max: 100,
    help: '单轮入库失败/字段缺失占本轮总数的百分比线（与「最少条数」同时满足才告警）。',
  }),

  // ---- 账号与登录（AK-3，docs/AUTH-REDESIGN.md §4.6）----
  def('auth.registrationEnabled', 'AUTH_REGISTRATION_ENABLED', 'access', '开放用户注册', 'bool', true, {
    help: '关闭后注册接口返回 403；SMTP 未配置时注册同样不可用（503）。',
  }),
  // BK 批（docs/SESSION-MANAGEMENT.md §3.7）：会话空闲超时与 IP/UA 绑定
  def('auth.sessionIdleDays', 'AUTH_SESSION_IDLE_DAYS', 'access', '会话空闲失效天数（0=关闭）', 'int', 7, {
    min: 0,
    max: 90,
    help: '登录会话空闲超过该天数后失效（下次请求时判定，行删除交给 prune）；0 表示不限制空闲。',
  }),
  def('auth.sessionBindIp', 'AUTH_SESSION_BIND_IP', 'access', '会话 IP 变化告警（/24、/64 前缀；2026-12-09 起只告警不踢会话）', 'bool', true, {
    help: 'IP 网段变化（IPv4 /24、IPv6 /64 之外）时会话失效，防会话被盗用；关闭后不再校验 IP。',
  }),
  def('auth.sessionBindUa', 'AUTH_SESSION_BIND_UA', 'access', '会话绑定浏览器（家族+主版本）', 'bool', true, {
    help: '浏览器家族或主版本变化时会话失效；小版本升级不影响。',
  }),

  // ---- 安全与限流（BR 批，docs/BAN-AND-SECURITY-FIXES.md §11.3）----
  def('security.rateLimit.pageMax', 'RATE_LIMIT_PAGE_MAX', 'access', '页面请求限流（次/分钟）', 'int', 120, {
    min: 1,
    max: 10000,
    help: '页面桶窗口上限（默认 120）：正常浏览翻页不被误封；封禁期内的页面 GET 不再累计升级计数。',
  }),
  def('security.rateLimit.apiMax', 'RATE_LIMIT_API_MAX', 'access', 'API 请求限流（次/分钟）', 'int', 150, {
    min: 1,
    max: 10000,
    help: 'API 独立桶窗口上限（默认 150）：脚本/纯接口高频仍会被拦，且封禁期内的升级计数只累计 API 请求。',
  }),

  // ---- 自动封禁策略（CF 批，docs/ADMIN-UX-SECURITY.md §3）----
  def('security.autoBan.mode', 'SECURITY_AUTOBAN_MODE', 'access', '自动封禁模式', 'enum', 'strict', {
    options: ['strict', 'off', 'legacy'],
    help: 'strict=只按硬规则自动临时封（漏洞路径/凭据爆破/极端频率/异常 UA），普通超频只 429；off=只 429 + 人工审核；legacy=旧三振（回退用）。',
  }),
  def('security.autoBan.pathDistinctMax', 'SECURITY_AUTOBAN_PATH_MAX', 'access', '漏洞路径：不同签名数（次/窗口）', 'int', 3, {
    min: 1,
    max: 100,
    help: '窗口内命中不同扫描器签名路径的数量达到该值即自动临时封。',
  }),
  def('security.autoBan.pathWindowSec', 'SECURITY_AUTOBAN_PATH_WINDOW', 'access', '漏洞路径窗口（秒）', 'int', 600, { min: 60, max: 86400 }),
  def('security.autoBan.credentialIpMax', 'SECURITY_AUTOBAN_CRED_MAX', 'access', '登录失败/IP（次/15 分钟）', 'int', 50, {
    min: 5,
    max: 1000,
    help: '同 IP 15 分钟登录失败达到该值即自动临时封；20 次起仍只返回 429，账号 5 次锁 15 分钟不变。',
  }),
  def('security.autoBan.extremeMultiplier', 'SECURITY_AUTOBAN_EXTREME_MULT', 'access', '极端频率倍数', 'int', 5, { min: 2, max: 100 }),
  def('security.autoBan.extremeWindows', 'SECURITY_AUTOBAN_EXTREME_WINDOWS', 'access', '极端频率连续窗口数', 'int', 2, { min: 1, max: 10 }),
  def('security.autoBan.uaPatterns', 'SECURITY_AUTOBAN_UA_PATTERNS', 'access', '异常 UA 名单（逗号/换行分隔）', 'string', 'sqlmap,nikto,masscan,zgrab,nuclei,wpscan,gobuster,dirbuster,metasploit,acunetix,nessus', {
    help: 'UA 命中名单关键词视为异常 UA，同 IP 10 分钟 ≥2 次自动临时封。',
  }),
  def('security.autoBan.banLadderMin', 'SECURITY_AUTOBAN_LADDER', 'access', '封禁阶梯（分钟，逗号分隔）', 'string', '10,60,1440', {
    help: '同一天第 1/2/3 次自动封禁时长，第 3 次起封顶 1 天；跨天重置；永不自动永久。',
  }),

  // ---- CSP 安全策略（EN 批，docs/CSP-HARDENING.md）----
  // 为什么做成业务设置而不是部署期 env：这是运行期策略开关，切观察/回滚不该重新部署；
  // 保存后 hydrateSettings 写回 SECURITY_CSP_MODE，下一次请求即生效（与 RATE_LIMIT_* 同一机制）。
  // 所有者 2026-11-24 决策：默认直接发正式 Content-Security-Policy；report-only 仅观察期可用。
  def('security.csp.mode', 'SECURITY_CSP_MODE', 'access', 'CSP 安全策略模式', 'enum', 'enforce', {
    options: CSP_MODES,
    help: 'enforce=正式拦截（默认）；report-only=只报告不拦截（观察/收敛期用，违规仍在浏览器控制台与 csp.violation 日志）；off=不发 CSP 头（紧急回滚）。',
  }),

  // ---- Deck 认证 + 好评率 + 个性化推荐（CH 批，docs/DISCOVERY-FOR-YOU.md §5）----
  // FW 批（docs/SLOW-SYNC.md §1.1/§5）：慢慢同步——discovery 每轮 10 页、30 分钟一轮（页游标只进不退）；
  // 名称回退 100 → 10/轮（一次 403 也不会整轮白跑，游标在 app_meta）。
  def('discovery.pages', 'STEAM_DISCOVERY_PAGES', 'sources', 'Steam 发现每轮翻页数', 'int', 10, { min: 1, max: 1000, help: '每页 50 款，10 页 ≈ 500 款/轮；配合页游标只进不退，翻到尽头才从第 1 页重来。' }),
  def('discovery.fallbackLimit', 'STEAM_DISCOVERY_FALLBACK_LIMIT', 'sources', '发现名称回退条数', 'int', 10, { min: 1, max: 2000, advanced: true }),
  def('discovery.intervalMin', 'STEAM_DISCOVERY_INTERVAL_MIN', 'sources', 'Steam 发现间隔（分钟）', 'int', 30, { min: 10, max: 10080 }),
  // FW 批（docs/SLOW-SYNC.md §1.1/§6.1）：热度回填低频化——每轮 100 款、10 分钟一轮（首轮延迟仍 3600 秒）。
  // 20 万目录按 100 款/10 分钟 ≈ 1.44 万/天 ≈ 14 天播种完；稳态候选阈值 30 天（cli-ops-repository），
  // 每天只需 ≈6,533 款。轮内保持 1.7s/款突发（≈2.8 分钟），轮间静默 ≈7 分钟。
  def('heat.limit', 'STEAM_HEAT_LIMIT', 'sources', '热度回填每轮条数', 'int', 100, {
    min: 1,
    max: 200000,
    help: '每轮热度回填的游戏数（逐 appid 请求，约 1.7s/款）。100 款 ≈ 2.8 分钟/轮，20 万目录约 14 天播种一轮。',
  }),
  def('heat.intervalMin', 'STEAM_HEAT_INTERVAL_MIN', 'sources', '热度回填间隔（分钟）', 'int', 10, {
    min: 1,
    max: 1440,
    help: '每轮间隔；10 分钟一轮 ≈ 1.44 万款/天。稳态只回填过期 30 天且有报价的条目（约 6,533 款/天）。',
  }),
  def('heat.initialDelaySec', 'STEAM_HEAT_INITIAL_DELAY_SEC', 'sources', '热度首轮延迟（秒）', 'int', 3600, { min: 0, max: 86400, advanced: true }),
  def('personal.tasteWeight', 'PERSONAL_TASTE_WEIGHT', 'site', '推荐口味权重（0–100）', 'int', 50, { min: 0, max: 100, help: '「为你推荐」口味相似 vs 综合评分的混合比例。' }),
  def('personal.scoreDiscountWeight', 'PERSONAL_SCORE_DISCOUNT_W', 'site', '综合分折扣权重', 'int', 40, { min: 0, max: 100, advanced: true }),
  def('personal.scoreReviewWeight', 'PERSONAL_SCORE_REVIEW_W', 'site', '综合分好评权重', 'int', 35, { min: 0, max: 100, advanced: true }),
  def('personal.scoreHeatWeight', 'PERSONAL_SCORE_HEAT_W', 'site', '综合分热度权重', 'int', 25, { min: 0, max: 100, advanced: true }),
  def('personal.behaviorLogEnabled', 'PERSONAL_BEHAVIOR_LOG_ENABLED', 'site', '行为学习记录开关', 'bool', true, { help: '关闭后行为上报直接 202 丢弃、不落库；搜索词仅本人画像使用。' }),

  // ---- 网络 ----
  def('network.steamProxy', 'STEAM_PROXY', 'network', 'Steam 专用代理', 'secret', '', {
    help: '只作用于 Steam 域名。可配多条（换行分隔、按顺序尝试、最多 10 条），仅支持 http/https。',
  }),
  def('network.httpsProxy', 'HTTPS_PROXY', 'network', '通用出网代理', 'secret', '', {
    help: '作用于其余所有主机；受 NO_PROXY 排除。仅支持 http/https。',
  }),
  def('network.noProxy', 'NO_PROXY', 'network', '代理排除列表', 'string', '', {
    help: '逗号分隔，如 sonkwo.hk,sonkwo.cn。',
  }),
  // EK 批（docs/APP-RELEASE-SYNC-PROXY.md）：App Release 同步专用代理——只作用于 GitHub 资产下载
  // （latest.json / APK / sha256），不复用 network.httpsProxy（避免波及 itad/gog/humble/images 等出站）。
  def('network.appSyncProxy', 'APP_RELEASE_SYNC_PROXY', 'network', 'App 同步专用代理', 'secret', '', {
    help: '只作用于 GitHub Release 资产下载（latest.json/APK/sha256）；留空直连。仅支持 http/https。',
  }),
  // FK 批（docs/APP-SYNC-COS.md，所有者 2026-11-24 选方案 B）：服务器直连 GitHub Release 资产会被中断
  // （curl 56），改从腾讯云 COS 同步同一套资产；GitHub Release 保留为备用通道。三项都在「网络与代理」
  // 平铺组内（PLAIN_GROUPS，schema 驱动自动渲染，无需前端改动）。
  def('network.appSyncSource', 'APP_RELEASE_SYNC_SOURCE', 'network', 'App 同步源', 'enum', 'github', {
    options: ['github', 'cos'],
    help: 'github=GitHub Release（默认）；cos=腾讯云 COS（国内服务器可直连，建议国内部署选它）。发版后 App 更新检查读的就是这里的产物。',
  }),
  def('network.appSyncCosBase', 'APP_RELEASE_SYNC_COS_BASE', 'network', 'App 同步 COS 目录', 'string', '', {
    help: 'COS 桶访问域名 + 目录，如 https://<bucket>.cos.<region>.myqcloud.com/steamdeals-app；末尾斜杠自动去掉。同步源选 cos 时必填。',
  }),
  def('network.appSyncFallbackGithub', 'APP_RELEASE_SYNC_FALLBACK', 'network', 'COS 源失败回退 GitHub', 'bool', true, {
    help: '同步源选 cos 且拉取失败时，自动改走 GitHub Release 一次（日志 app.release_fallback）。国内直连 GitHub 资产不稳定，仅作兜底。',
  }),

  // ---- 高级 ----
  def('system.circuitThreshold', 'CIRCUIT_THRESHOLD', 'schedule', '熔断阈值（连续失败次数）', 'int', 3, { min: 1, max: 100 }),
  def('system.circuitCooldownMin', 'CIRCUIT_COOLDOWN_MIN', 'schedule', '熔断暂停（分钟）', 'int', 360, { min: 1, max: 10080 }),
  // FW 批（docs/SLOW-SYNC.md §1.2 决策 7~12、§5）：403/429 切代理与全站速率闸门。
  // 放「调度与熔断」卡折叠区（与 system.circuitThreshold 同区）；全部可回滚到 AM-1 行为。
  def('sync.rotateOn403', 'SYNC_ROTATE_ON_403', 'schedule', 'Steam 403 切换代理', 'bool', true, {
    help: '撞 403 时按代理记冷却（60s/5min/30min）并换下一条可用代理，全池被拒才写全局冷却。关闭 = 退回 AM-1 行为（同一个出口等冷却再试）。',
  }),
  def('sync.rotateOn429', 'SYNC_ROTATE_ON_429', 'schedule', 'Steam 429 切换代理', 'bool', true, {
    help: '撞 429 时同样换下一条代理（Retry-After 只记到该代理），但全站总预算不变（见下方速率闸门）。关闭 = 退回 AM-1 行为。',
  }),
  def('sync.rateGatePerMin', 'SYNC_RATE_GATE_PER_MIN', 'schedule', '全站速率闸门（次/分钟）', 'int', 30, {
    min: 1,
    max: 40,
    help: 'Steam 全部业务请求共用这一份预算（含代理重试），切 IP 不增加总请求量：Steam 硬上限 200 次/5 分钟 = 40/分钟，默认 30 留 25% 余量。调大更容易撞 429。',
  }),
  def('sync.rotateMaxPerRequest', 'SYNC_ROTATE_MAX_PER_REQUEST', 'schedule', '每请求最多试几条代理', 'int', 3, {
    min: 1,
    max: 10,
    help: '一个逻辑请求因 403/429 最多换几条代理（默认 3），避免一条链路把整个代理池跑一遍；代理连不上的失败不受此限。',
  }),
  def('sync.rateMaxWaitMs', 'SYNC_RATE_MAX_WAIT_MS', 'schedule', '闸门等待上限（毫秒）', 'int', 300000, {
    min: 0,
    max: 3600000,
    help: '等速率闸门 token 的累计等待上限（默认 300000 = 5 分钟）；超过则本轮中断（COOLDOWN_ABORT → exit 75 + interrupted，不继续占槽）。',
  }),
  // FW-3（docs/SLOW-SYNC.md §1.3 决策 16、§5）：403 预警节流——连续 ≥ 阈值次且距上次发信 ≥ 窗口分钟
  // 才发 1 封（复用任务失败邮件通道/收件人回退链）；任务成功且曾预警 → 发 1 封恢复通知。
  // 放「调度与熔断」折叠区（与上面 5 项同区）。
  def('sync.forbiddenAlertThreshold', 'SYNC_FORBIDDEN_ALERT_THRESHOLD', 'schedule', '403 预警连续次数阈值', 'int', 3, {
    min: 1,
    max: 50,
    help: '同一任务连续软退出（403 收尾）达到该次数才发预警邮件（默认 3）；单次 403 是风控常态，不刷屏。',
  }),
  def('sync.forbiddenAlertWindowMin', 'SYNC_FORBIDDEN_ALERT_WINDOW_MIN', 'schedule', '403 预警最小间隔（分钟）', 'int', 60, {
    min: 10,
    max: 1440,
    help: '同一任务两次 403 预警之间的最小间隔（默认 60 分钟）；窗口内即使继续 403 也不重复发信，任务恢复后发 1 封恢复通知。',
  }),
  def('system.chartOnSync', 'CHART_ON_SYNC', 'schedule', '采集后生成静态页', 'bool', false, {
    help: '内置 Web 服务直接读数据库，默认不需要静态页；使用 nginx 托管 out/ 时才开启。',
  }),
  // FR 批（docs/BACKUP-AS-FEATURE.md §2.3）：语义改为「允许后台手动备份」，默认 false——
  // backup 已移出调度任务（不再定时自动跑），此开关只控制后台「统计 → 图片与备份」的
  // 「立即备份」按钮与 POST /api/admin/backup 接口（false → 按钮禁用 + 403「备份功能已关闭」）。
  def('system.backupEnabled', 'BACKUP_ENABLED', 'schedule', '允许后台手动备份', 'bool', false, {
    help: '开启后后台「统计 → 图片与备份」可手动创建备份；备份不再定时自动执行。关闭时「立即备份」按钮禁用。',
  }),
  def('system.backupIntervalMin', 'BACKUP_INTERVAL_MIN', 'ops', '备份间隔（分钟）', 'int', 1440, { min: 0, max: 10080, advanced: true }),
  def('system.backupInitialDelaySec', 'BACKUP_INITIAL_DELAY_SEC', 'ops', '备份首轮延迟（秒）', 'int', 3600, { min: 0, max: 86400, advanced: true }),
  def('system.logsPruneEnabled', 'LOGS_PRUNE_ENABLED', 'ops', '定期清理日志', 'bool', true, { advanced: true }),
  def('system.logsPruneDays', 'LOGS_PRUNE_DAYS', 'ops', '日志保留天数', 'int', 7, { min: 1, max: 365, advanced: true }),
  def('system.logLevel', 'LOG_LEVEL', 'ops', '日志级别', 'enum', 'info', { options: LOG_LEVELS }),
  def('system.timezone', 'TZ', 'site', '时区', 'string', 'Asia/Shanghai', {
    help: 'IANA 时区名（如 Asia/Shanghai）：决定数据库按天聚合（current_date/date_trunc）、日志时间与页面时间显示。保存后新数据库连接约 30 秒内生效，重启服务保证全部生效。',
  }),

  // ---- 封面图本地缓存（下载一次后由本机磁盘提供）----
  def('images.enabled', 'IMAGES_ENABLED', 'ops', '启用封面图补缓存', 'bool', true, { advanced: true, help: '定时把游戏封面下载到 data/images，之后不再依赖 Steam CDN。' }),
  def('images.intervalMin', 'IMAGES_INTERVAL_MIN', 'ops', '补图间隔（分钟）', 'int', 240, { min: 0, max: 10080, advanced: true }),
  def('images.initialDelaySec', 'IMAGES_INITIAL_DELAY_SEC', 'ops', '补图首轮延迟（秒）', 'int', 1200, { min: 0, max: 86400, advanced: true }),
  def('images.limit', 'IMAGES_LIMIT', 'ops', '每轮补图数量', 'int', 500, { min: 1, max: 5000, advanced: true, help: 'BC 批：默认 500，单轮约 20–25 分钟；生产已保存旧值时在设置页改。' }),
  def('images.sleepMs', 'IMAGES_SLEEP_MS', 'ops', '每张图间隔（毫秒）', 'int', 300, { min: 0, max: 60000, advanced: true }),
  def('images.maxBytes', 'IMAGES_MAX_BYTES', 'ops', '封面图缓存总量上限（字节，0=不限）', 'int', 0, { min: 0, max: 100 * 1024 * 1024 * 1024, advanced: true, help: '缓存超过该值后按最旧文件清理（D2 批）；0 表示不限制。生产约 3200 张图 ≈ 90MB，可设 5GB 量级。' }),
];

export const SETTING_MAP = new Map(SETTINGS.map((d) => [d.key, d]));

// FY-1（docs/SETTINGS-REDESIGN.md §2/§3.2）：分组重划为 7 个「对象」组（只改展示归属，不改 key / 默认值 / 语义）。
// 组顺序 = 后台左导航顺序（demo：数据源 / 站点与外观 / 账号与安全 / 提醒与通知 / 网络与代理 / 同步与调度 / 运维与存储）。
// icon 是左导航图标（纯展示，随 schema 下发）；项数由前端按 group 统计（不含「邮件服务」页维护的 8 项）。
export const GROUPS = [
  { id: 'sources', title: '数据源', icon: '📡', description: '各采集平台的开关、间隔、API Key 与区服。' },
  { id: 'site', title: '站点与外观', icon: '🌐', description: '前台展示策略、时区与站点外观配置。' },
  { id: 'access', title: '账号与安全', icon: '🔐', description: '登录与注册开关、会话策略、限流与自动封禁阈值。' },
  { id: 'alerts', title: '提醒与通知', icon: '🔔', description: '提醒开关与间隔、Webhook / 企业微信；邮件配置在「邮件服务」页。' },
  { id: 'network', title: '网络与代理', icon: '🛰️', description: '国内服务器访问 Steam 通常需要代理；只支持 http/https。' },
  { id: 'schedule', title: '同步与调度', icon: '⏱️', description: '任务间隔、熔断、403/429 切换代理与预警。' },
  { id: 'ops', title: '运维与存储', icon: '🗄️', description: '备份、日志保留与封面图缓存。' },
];

const ENV_ALIASES = {
  'network.steamProxy': ['STEAM_PROXY', 'steam_proxy'],
  'network.httpsProxy': ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy'],
  'network.noProxy': ['NO_PROXY', 'no_proxy'],
};

export const PUBLIC_GROUPS = GROUPS;

export function publicFields() {
  return SETTINGS.map((d) => ({
    key: d.key,
    env: d.env,
    group: d.group,
    label: d.label,
    type: d.type,
    default: d.default,
    secret: Boolean(d.secret),
    advanced: Boolean(d.advanced),
    // CQ 批（docs/SETTINGS-IA.md §2.6）：渲染 meta 随 schema 下发
    section: d.section ?? null,
    tier: d.tier ?? 'primary',
    sum: d.sum ?? null,
    min: d.min,
    max: d.max,
    options: d.options,
    help: d.help,
  }));
}

// ---------------------------------------------------------------- 基础工具

export function resetSettingsCache() {
  completedCache = { value: null, at: 0 };
}

let completedCache = { value: null, at: 0 };

export function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function secretKeyFor({ env = process.env, secretKey = null } = {}) {
  return secretKey ?? loadSecretKey({ env });
}

function envRawValue(d, env) {
  const names = ENV_ALIASES[d.key] ?? [d.env];
  for (const name of names) {
    const value = env?.[name];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

export function parseEnvValue(d, raw) {
  if (raw == null) return { ok: true, value: d.default };
  if (d.type === 'bool') {
    const v = String(raw).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return { ok: true, value: true };
    if (['0', 'false', 'no', 'off', ''].includes(v)) return { ok: true, value: false };
    return { ok: false, error: `${d.label} 需要布尔值（1/0）` };
  }
  if (d.type === 'int') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return { ok: false, error: `${d.label} 需要数字` };
    return { ok: true, value: Math.trunc(n) };
  }
  return { ok: true, value: String(raw) };
}

export function valueToEnv(value) {
  if (value === true) return '1';
  if (value === false) return '0';
  if (value == null) return '';
  return String(value);
}

function isHttpUrl(value) {
  try {
    const u = new URL(String(value).includes('://') ? String(value) : `http://${value}`);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 校验并归一化单个设置值。返回 { ok, value, error }。 */
export function validateSetting(d, input) {
  if (d.type === 'bool') {
    if (typeof input !== 'boolean') return { ok: false, error: `${d.label} 需要 true/false` };
    return { ok: true, value: input };
  }
  if (d.type === 'int') {
    const n = typeof input === 'number' ? input : Number(input);
    if (!Number.isInteger(n)) return { ok: false, error: `${d.label} 需要整数` };
    if (d.min != null && n < d.min) return { ok: false, error: `${d.label} 不能小于 ${d.min}` };
    if (d.max != null && n > d.max) return { ok: false, error: `${d.label} 不能大于 ${d.max}` };
    return { ok: true, value: n };
  }
  if (d.type === 'enum') {
    const value = String(input ?? '');
    if (!d.options?.includes(value)) return { ok: false, error: `${d.label} 只能是 ${d.options?.join(' / ')}` };
    return { ok: true, value };
  }
  // string / secret / text（FV 批：text = 多行 HTML 注入，上限按 UTF-8 字节 20KB 而非 4096 字符）
  if (input == null) return { ok: false, error: `${d.label} 不能为 null` };
  let value = String(input).trim();
  if (d.type === 'secret') {
    // 密钥不 trim 内部空格，但两端空白没有意义
    value = String(input).trim();
    if (value.length > 4096) return { ok: false, error: `${d.label} 过长` };
  } else if (d.type === 'text') {
    if (Buffer.byteLength(value, 'utf8') > HEAD_FOOT_INJECTION_MAX_BYTES) {
      return { ok: false, error: `${d.label} 超过 20KB 上限` };
    }
  } else if (value.length > 4096) {
    return { ok: false, error: `${d.label} 过长` };
  }

  if (d.key === 'sources.gog.regions' && value) {
    const regions = value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!regions.length) return { ok: false, error: 'GOG 区服不能为空' };
    const bad = regions.find((r) => !GOG_REGION_CODES.includes(r));
    if (bad) return { ok: false, error: `GOG 不支持区服 ${bad}（可选：${GOG_REGION_CODES.join(', ')}）` };
    value = [...new Set(regions)].join(',');
  }
  if (d.key === 'alerts.emailTo' && value) {
    const list = value.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = list.find((e) => !normalizeEmail(e));
    if (bad) return { ok: false, error: `邮箱格式不正确：${bad}` };
    value = [...new Set(list.map((e) => e.toLowerCase()))].join(',');
  }
  if (['alerts.webhookUrl', 'alerts.wecomUrl'].includes(d.key) && value && !isHttpUrl(value)) {
    return { ok: false, error: `${d.label} 需要 http/https URL` };
  }
  // AM-1（docs/PROXY-POOL.md §3.1）：Steam 专用代理改多行多条——换行/逗号分隔 → 去空 →
  // 逐条校验（报行号）→ 去重 → 1–10 条；老单行配置 = 1 条，完全兼容。
  if (d.key === 'network.steamProxy') {
    if (value) {
      const lines = String(value).split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
      const badIdx = lines.findIndex((line) => !parseProxy(line));
      if (badIdx >= 0) return { ok: false, error: `第 ${badIdx + 1} 行不是合法的 http/https 代理（不支持 socks5）` };
      if (lines.length > 10) return { ok: false, error: 'Steam 代理池最多 10 条' };
      value = [...new Set(lines.map((line) => parseProxy(line)))].join('\n');
    }
  }
  if (d.key === 'network.httpsProxy' && value && !isHttpUrl(value)) {
    return { ok: false, error: `${d.label} 需要 http/https 代理地址（不支持 socks5）` };
  }
  // EK 批（docs/APP-RELEASE-SYNC-PROXY.md §5）：仅 http/https（沿用 parseProxy 校验语义），
  // 合法值归一化（去尾部斜杠等），非法按未配置处理入口侧、这里直接拒绝。
  if (d.key === 'network.appSyncProxy' && value) {
    const normalized = parseProxy(value);
    if (!normalized) return { ok: false, error: `${d.label} 需要 http/https 代理地址（不支持 socks5）` };
    value = normalized;
  }
  // FK 批（docs/APP-SYNC-COS.md）：COS 目录必须带协议（不自动补 http——COS 域名一律 https），
  // 去掉末尾斜杠便于 `${base}/latest.json` 拼接；带查询串/锚点会拼进资产 URL，直接拒绝。
  if (d.key === 'network.appSyncCosBase' && value) {
    if (!/^https?:\/\//i.test(value)) return { ok: false, error: `${d.label} 需要以 http:// 或 https:// 开头的地址` };
    try {
      const u = new URL(value);
      if (u.search || u.hash) return { ok: false, error: `${d.label} 不能带查询串或锚点` };
    } catch {
      return { ok: false, error: `${d.label} 不是合法的 URL` };
    }
    value = value.replace(/\/+$/, '');
  }
  if (d.key === 'sources.itad.apiKey' && value && value.length < 8) {
    return { ok: false, error: 'ITAD API Key 看起来过短' };
  }
  // EI 批（docs/STEAM-SYNC-STATUS-AND-RATING.md §11）：区域/货币码归一化——区域两字母小写、
  // 货币三字母大写，防「CN / Usd」这类手输值把请求 URL 或 offers.currency 写脏。
  if (['sync.contentRegion', 'site.baseRegion'].includes(d.key) && value) {
    if (!/^[a-z]{2}$/i.test(value)) return { ok: false, error: `${d.label} 需要 2 位 Steam 区域码（如 us / cn / hk）` };
    value = value.toLowerCase();
  }
  if (d.key === 'site.baseCurrency' && value) {
    if (!/^[A-Za-z]{3}$/.test(value)) return { ok: false, error: `${d.label} 需要 3 位 ISO 货币码（如 CNY / USD）` };
    value = value.toUpperCase();
  }
  if (d.key === 'sources.steam.apiKey' && value && value.length < 10) {
    return { ok: false, error: 'Steam Web API Key 看起来过短' };
  }
  if (d.key === 'alerts.smtp.host' && value && /\s/.test(value)) {
    return { ok: false, error: 'SMTP 主机不能包含空格' };
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------- 建表

export const SETTINGS_SCHEMA = `
create table if not exists app_settings (
  key text primary key,
  value jsonb,
  secret_enc text,
  updated_at timestamptz not null default now(),
  updated_by text
);
create table if not exists app_meta (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);
`;

export async function ensureSettingsSchema(store) {
  await store.exec(SETTINGS_SCHEMA);
}

async function hasTable(q, name) {
  try {
    const r = await q('select to_regclass($1) is not null as ok', [`public.${name}`]);
    return r.rows[0]?.ok === true;
  } catch {
    return false;
  }
}

async function ensureSmtpSchema(store) {
  if (!(await hasTable((sql, p) => store.query(sql, p), 'users'))) return false;
  await store.exec(EMAIL_SCHEMA);
  return true;
}

// ---------------------------------------------------------------- 读取 / 写入

function sourceValueFromRow(row, d, secretKey) {
  if (!row) return null;
  if (d.secret) {
    if (!row.secret_enc) return { value: '', source: 'database', decryptError: false };
    try {
      return { value: decryptSecret(row.secret_enc, secretKey) ?? '', source: 'database', decryptError: false };
    } catch {
      return { value: '', source: 'database', decryptError: true };
    }
  }
  return { value: row.value ?? d.default, source: 'database' };
}

async function readSmtpRow(q) {
  try {
    const r = await q('select host, port, secure, username, password_enc, from_addr, enabled from smtp_settings where id = 1');
    return r.rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function readSettings(q, { env = process.env, secretKey = null } = {}) {
  const key = secretKeyFor({ env, secretKey });
  let rows = [];
  try {
    const r = await q('select key, value, secret_enc from app_settings');
    rows = r.rows;
  } catch {
    rows = [];
  }
  const stored = new Map(rows.map((r) => [r.key, r]));
  const smtpRow = await readSmtpRow(q);

  const values = {};
  const sources = {};
  const decryptErrors = [];

  for (const d of SETTINGS) {
    if (d.store === 'smtp') {
      if (smtpRow) {
        const map = {
          'alerts.smtp.host': smtpRow.host ?? '',
          'alerts.smtp.port': Number(smtpRow.port ?? 465),
          'alerts.smtp.secure': smtpRow.secure !== false,
          'alerts.smtp.user': smtpRow.username ?? '',
          'alerts.smtp.pass': '',
          'alerts.smtp.from': smtpRow.from_addr ?? '',
        };
        if (d.key === 'alerts.smtp.pass') {
          try {
            map[d.key] = decryptSecret(smtpRow.password_enc, key) ?? '';
          } catch {
            map[d.key] = '';
            decryptErrors.push(d.key);
          }
        }
        values[d.key] = map[d.key];
        sources[d.key] = 'database';
      } else {
        const raw = envRawValue(d, env);
        if (raw != null) {
          const parsed = parseEnvValue(d, raw);
          values[d.key] = parsed.ok ? parsed.value : d.default;
          sources[d.key] = 'env';
        } else {
          values[d.key] = d.default;
          sources[d.key] = 'default';
        }
      }
      continue;
    }

    const row = stored.get(d.key);
    if (row) {
      const got = sourceValueFromRow(row, d, key);
      values[d.key] = got.value;
      sources[d.key] = got.source;
      if (got.decryptError) decryptErrors.push(d.key);
      continue;
    }

    const raw = envRawValue(d, env);
    if (raw != null) {
      const parsed = parseEnvValue(d, raw);
      values[d.key] = parsed.ok ? parsed.value : d.default;
      sources[d.key] = 'env';
    } else {
      values[d.key] = d.default;
      sources[d.key] = 'default';
    }
  }

  // SMTP 是否真正启用：有 host 且 enabled 不为 false
  const smtp = smtpRow
    ? {
        source: 'database',
        enabled: smtpRow.enabled !== false && Boolean(smtpRow.host),
        host: String(smtpRow.host ?? ''),
        port: Number(smtpRow.port ?? 465),
        secure: smtpRow.secure !== false,
        user: String(smtpRow.username ?? ''),
        pass: values['alerts.smtp.pass'] ?? '',
        from: String(smtpRow.from_addr ?? '').trim() || String(smtpRow.username ?? '').trim(),
      }
    : {
        source: 'env',
        enabled: Boolean(String(env.SMTP_HOST ?? '').trim()),
        host: String(env.SMTP_HOST ?? '').trim(),
        port: Number(env.SMTP_PORT ?? 465),
        secure: String(env.SMTP_SECURE ?? '1') !== '0',
        user: String(env.SMTP_USER ?? ''),
        pass: String(env.SMTP_PASS ?? ''),
        from: String(env.SMTP_FROM ?? '').trim() || String(env.SMTP_USER ?? '').trim(),
      };

  return { values, sources, smtp, decryptErrors, secretKey: key };
}

export async function getPublicSettings(q, opts = {}) {
  const read = await readSettings(q, opts);
  const values = {};
  const secrets = {};
  for (const d of SETTINGS) {
    if (d.secret) {
      values[d.key] = '';
      secrets[d.key] = { hasValue: Boolean(read.values[d.key]), source: read.sources[d.key] };
    } else {
      values[d.key] = read.values[d.key];
    }
  }
  // CQ 批：isDefault——当前值是否等于默认（只看非默认过滤的依据；类型敏感比较）
  const isDefault = {};
  for (const d of SETTINGS) {
    if (d.secret) {
      isDefault[d.key] = !Boolean(read.values[d.key]);
    } else {
      isDefault[d.key] = isDefaultValue(d, read.values[d.key]);
    }
  }
  return {
    version: VERSION,
    groups: GROUPS,
    fields: publicFields(),
    values,
    secrets,
    sources: read.sources,
    revision: await getRevision(q),
    setup: await setupInfo(q),
    // CQ 批：分区注册表 + 平铺分组（前端按它渲染卡片/折叠）
    sections: SETTINGS_SECTIONS,
    plainGroups: [...PLAIN_GROUPS],
    isDefault,
  };
}

/** CQ 批：值是否等于默认（int/enum/bool/string 统一比较；null/undefined 视作默认）。 */
export function isDefaultValue(d, value) {
  const cur = value == null ? d.default : value;
  if (d.type === 'int') return Number(cur) === Number(d.default);
  if (d.type === 'bool') return Boolean(cur) === Boolean(d.default);
  return String(cur) === String(d.default);
}

/**
 * CQ 批（docs/SETTINGS-IA.md §2.5）：恢复默认——删除指定 key 的库覆盖行，
 * 值与来源回落 env→default；修订号 +1（15 秒热加载照常生效）。返回 { restored, revision }。
 */
export async function restoreSettings(q, keys, { updatedBy = null, env = process.env } = {}) {
  const known = [...new Set((keys ?? []).filter((k) => SETTING_MAP.has(k)))];
  if (!known.length) return { restored: 0, revision: await getRevision(q) };
  await q('delete from app_settings where key = any($1::text[])', [known]);
  // GC（2026-12-01，线上实测缺陷）：hydrateSettings 会把库里的值写进 process.env，
  // readSettings 的回落顺序是 DB → env → default。删了库行但 env 里还留着上次水合进去的旧值，
  // 「恢复默认」就会读回「刚保存的值」而不是 default。这里同步清掉这些键的 env 覆盖，
  // 让来源真正回落到 default（SMTP 走 applySmtpEnv 的独立通道，不在此处理）。
  for (const k of known) {
    const d = SETTING_MAP.get(k);
    if (d?.env && d.store !== 'smtp') delete env[d.env];
  }
  await bumpRevision(q, updatedBy);
  return { restored: known.length, revision: await getRevision(q) };
}

async function upsertSetting(q, d, { plain, encrypted, updatedBy, clear = false }) {
  if (clear) {
    await q(
      `insert into app_settings (key, value, secret_enc, updated_at, updated_by)
       values ($1, null, null, now(), $2)
       on conflict (key) do update set value = null, secret_enc = null, updated_at = now(), updated_by = excluded.updated_by`,
      [d.key, updatedBy],
    );
    return;
  }
  if (d.secret) {
    await q(
      `insert into app_settings (key, value, secret_enc, updated_at, updated_by)
       values ($1, null, $2, now(), $3)
       on conflict (key) do update set value = null, secret_enc = excluded.secret_enc, updated_at = now(), updated_by = excluded.updated_by`,
      [d.key, encrypted, updatedBy],
    );
    return;
  }
  await q(
    `insert into app_settings (key, value, secret_enc, updated_at, updated_by)
     values ($1, $2::jsonb, null, now(), $3)
     on conflict (key) do update set value = excluded.value, secret_enc = null, updated_at = now(), updated_by = excluded.updated_by`,
    [d.key, JSON.stringify(plain), updatedBy],
  );
}

async function upsertSmtp(q, next, { updatedBy, pass, keepPass }) {
  let passwordEnc = keepPass ?? null;
  if (pass === null) passwordEnc = null;
  else if (typeof pass === 'string' && pass !== '') passwordEnc = encryptSecret(pass, next.secretKey);
  await q(
    `insert into smtp_settings (id, host, port, secure, username, password_enc, from_addr, enabled, updated_at)
     values (1, $1, $2, $3, $4, $5, $6, $7, now())
     on conflict (id) do update set
       host = excluded.host, port = excluded.port, secure = excluded.secure,
       username = excluded.username,
       password_enc = excluded.password_enc,
       from_addr = excluded.from_addr, enabled = excluded.enabled, updated_at = now()`,
    [next.host, next.port, next.secure, next.user, passwordEnc, next.from, next.enabled],
  );
  void updatedBy;
}

function smtpNextFromPatch(existing, read, patch, secretKey) {
  const next = {
    host: String(patch['alerts.smtp.host'] ?? existing?.host ?? read.values['alerts.smtp.host'] ?? '').trim(),
    port: Number(patch['alerts.smtp.port'] ?? existing?.port ?? read.values['alerts.smtp.port'] ?? 465),
    secure: patch['alerts.smtp.secure'] ?? (existing ? existing.secure !== false : read.values['alerts.smtp.secure'] !== false),
    user: String(patch['alerts.smtp.user'] ?? existing?.username ?? read.values['alerts.smtp.user'] ?? '').trim(),
    from: String(patch['alerts.smtp.from'] ?? existing?.from_addr ?? read.values['alerts.smtp.from'] ?? '').trim(),
    secretKey,
  };
  if (next.host && !next.user && !next.from) {
    // 允许只有 host（极少见），但 smtpConfig 会判定未配置；这里不强行报错
  }
  next.enabled = Boolean(next.host);
  return next;
}

export async function saveSettings(q, patch, { updatedBy = null, env = process.env, secretKey = null } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw Object.assign(new Error('settings 必须是对象'), { status: 400 });
  }
  const key = secretKeyFor({ env, secretKey });
  const read = await readSettings(q, { env, secretKey: key });
  let changed = false;
  const changedKeys = [];

  for (const [name, raw] of Object.entries(patch)) {
    const d = SETTING_MAP.get(name);
    if (!d) throw Object.assign(new Error(`未知设置项：${name}`), { status: 400 });
    if (d.store === 'smtp') continue;
    if (raw === undefined) continue;

    if (d.secret) {
      if (raw === '' || raw == null) {
        // 空字符串表示"保持原值"，null 表示显式清除
        if (raw === null) {
          await upsertSetting(q, d, { clear: true, updatedBy });
          changed = true;
          changedKeys.push(name);
        }
        continue;
      }
      const v = validateSetting(d, raw);
      if (!v.ok) throw Object.assign(new Error(v.error), { status: 400 });
      await upsertSetting(q, d, { encrypted: encryptSecret(v.value, key), updatedBy });
      changed = true;
      changedKeys.push(name);
      continue;
    }

    if (raw === null) throw Object.assign(new Error(`${d.label} 不能为 null`), { status: 400 });
    const v = validateSetting(d, raw);
    if (!v.ok) throw Object.assign(new Error(v.error), { status: 400 });
    await upsertSetting(q, d, { plain: v.value, updatedBy });
    changed = true;
    changedKeys.push(name);
  }

  const smtpPatch = {};
  for (const [name, raw] of Object.entries(patch)) {
    const d = SETTING_MAP.get(name);
    if (d?.store === 'smtp' && raw !== undefined) smtpPatch[name] = raw;
  }
  if (Object.keys(smtpPatch).length) {
    const existing = await readSmtpRow(q);
    const next = smtpNextFromPatch(existing, read, smtpPatch, key);
    // 端口/主机组合校验
    const portCheck = validateSetting(SETTING_MAP.get('alerts.smtp.port'), next.port);
    if (!portCheck.ok) throw Object.assign(new Error(portCheck.error), { status: 400 });
    if (next.host && /\s/.test(next.host)) throw Object.assign(new Error('SMTP 主机不能包含空格'), { status: 400 });
    if (next.host && !next.user && !next.from) {
      throw Object.assign(new Error('启用 SMTP 时至少填写账号或发件人'), { status: 400 });
    }
    const pass = smtpPatch['alerts.smtp.pass'];
    const keepPass = existing?.password_enc ?? null;
    await upsertSmtp(q, next, { updatedBy, pass, keepPass });
    changed = true;
    changedKeys.push(...Object.keys(smtpPatch));
  }

  if (changed) await bumpRevision(q, updatedBy);
  return { changed, keys: [...new Set(changedKeys)], revision: await getRevision(q) };
}

export async function bumpRevision(q, updatedBy = null) {
  await q(
    `insert into app_meta (key, value, updated_at) values ($1, '1', now())
     on conflict (key) do update set value = (coalesce(app_meta.value, '0')::int + 1)::text, updated_at = now()`,
    [SETTINGS_REVISION_KEY],
  );
  void updatedBy;
}

export async function getRevision(q) {
  try {
    const r = await q('select value from app_meta where key = $1', [SETTINGS_REVISION_KEY]);
    return Number(r.rows[0]?.value ?? 0) || 0;
  } catch {
    return 0;
  }
}

export async function setupInfo(q) {
  try {
    const r = await q('select key, value from app_meta where key in ($1, $2)', [SETUP_COMPLETED_KEY, SETUP_BY_KEY]);
    const map = new Map(r.rows.map((x) => [x.key, x.value]));
    return {
      completed: Boolean(map.get(SETUP_COMPLETED_KEY)),
      completedAt: map.get(SETUP_COMPLETED_KEY) ?? null,
      completedBy: map.get(SETUP_BY_KEY) ?? null,
    };
  } catch {
    return { completed: false, completedAt: null, completedBy: null };
  }
}

export async function isSetupComplete(q, { fresh = false, ttlMs = 2000 } = {}) {
  if (!fresh && completedCache.value !== null && Date.now() - completedCache.at < ttlMs) {
    return completedCache.value;
  }
  const info = await setupInfo(q);
  completedCache = { value: info.completed, at: Date.now() };
  return info.completed;
}

export async function markSetupComplete(q, { by = null } = {}) {
  const at = new Date().toISOString();
  await q(
    `insert into app_meta (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [SETUP_COMPLETED_KEY, at],
  );
  if (by) {
    await q(
      `insert into app_meta (key, value, updated_at) values ($1, $2, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [SETUP_BY_KEY, String(by)],
    );
  }
  await bumpRevision(q, by);
  return at;
}

export async function countAdmins(q) {
  try {
    const r = await q("select count(*)::int as n from users where role = 'admin'");
    return Number(r.rows[0]?.n ?? 0) || 0;
  } catch {
    return 0;
  }
}

export async function hasAdmin(q) {
  return (await countAdmins(q)) > 0;
}

// ---------------------------------------------------------------- env 导入 / 水合

/** 把当前环境变量里显式给出的旧配置导入数据库（只填空缺，不覆盖已有库值）。 */
export async function seedSettingsFromEnv(q, { env = process.env, secretKey = null, updatedBy = 'env-import' } = {}) {
  const key = secretKeyFor({ env, secretKey });
  const read = await readSettings(q, { env, secretKey: key });
  const patch = {};

  for (const d of SETTINGS) {
    if (d.store === 'smtp') continue;
    if (read.sources[d.key] === 'database') continue;
    const raw = envRawValue(d, env);
    if (raw == null) continue;
    const parsed = parseEnvValue(d, raw);
    if (!parsed.ok) continue;
    if (d.secret && parsed.value === '') continue;
    patch[d.key] = parsed.value;
  }

  const smtpRow = await readSmtpRow(q);
  if (!smtpRow) {
    const smtpHost = String(env.SMTP_HOST ?? '').trim();
    if (smtpHost) {
      patch['alerts.smtp.host'] = smtpHost;
      patch['alerts.smtp.port'] = Number(env.SMTP_PORT ?? 465);
      patch['alerts.smtp.secure'] = String(env.SMTP_SECURE ?? '1') !== '0';
      patch['alerts.smtp.user'] = String(env.SMTP_USER ?? '');
      patch['alerts.smtp.from'] = String(env.SMTP_FROM ?? '');
      if (String(env.SMTP_PASS ?? '') !== '') patch['alerts.smtp.pass'] = String(env.SMTP_PASS);
    }
  }

  if (!Object.keys(patch).length) return 0;
  const result = await saveSettings(q, patch, { updatedBy, env, secretKey: key });
  return result.keys.length;
}

function applySmtpEnv(env, read) {
  const smtp = read.smtp;
  if (!smtp.enabled) {
    env.SMTP_HOST = '';
    env.SMTP_PORT = String(smtp.port ?? 465);
    env.SMTP_SECURE = smtp.secure === false ? '0' : '1';
    env.SMTP_USER = '';
    env.SMTP_PASS = '';
    env.SMTP_FROM = '';
    return;
  }
  env.SMTP_HOST = smtp.host;
  env.SMTP_PORT = String(smtp.port);
  env.SMTP_SECURE = smtp.secure ? '1' : '0';
  env.SMTP_USER = smtp.user;
  env.SMTP_PASS = smtp.pass;
  env.SMTP_FROM = smtp.from;
}

/** 把库里的设置写回 process.env，让现有模块无需改读取逻辑。 */
export async function hydrateSettings({ store, logger = null, env = process.env, secretKey = null } = {}) {
  const q = (sql, p) => store.query(sql, p);
  const read = await readSettings(q, { env, secretKey });
  for (const d of SETTINGS) {
    if (d.store === 'smtp') continue;
    env[d.env] = valueToEnv(read.values[d.key]);
  }
  applySmtpEnv(env, read);
  // 子进程继承同一个密钥，避免各自生成 data/secret.key
  if (!env.SECRET_KEY || String(env.SECRET_KEY).length < 16) env.SECRET_KEY = read.secretKey;
  if (logger?.setLevel && LOG_LEVELS.includes(String(env.LOG_LEVEL ?? ''))) {
    logger.setLevel(String(env.LOG_LEVEL));
  }
  if (read.decryptErrors.length) {
    logger?.warn('settings.decrypt_failed', {
      keys: read.decryptErrors,
      hint: 'SECRET_KEY 可能已变化；请到控制台重新填写对应密钥',
    });
  }
  return read;
}

// ---------------------------------------------------------------- FW 批（docs/SLOW-SYNC.md §5）
// 升级迁移：settings 表的已存值优先于代码默认值（DB > env > 默认）——线上保存过旧默认值的话，
// 光改默认值不生效。这里把「等于旧默认值」的行一次性改成新默认，用 app_meta 标记保证只生效一次。
export const SLOW_SYNC_MIGRATED_KEY = 'slow_sync.migrated_v1';

// [key, 旧默认, 新默认]——只迁移「值恰好等于旧默认」的行；用户显式改过的值不动。
export const SLOW_SYNC_DEFAULT_MIGRATIONS = [
  ['discovery.pages', 100, 10],
  ['discovery.fallbackLimit', 100, 10],
  ['discovery.intervalMin', 1440, 30],
];

/**
 * 慢同步一次迁移（幂等：app_meta.slow_sync.migrated_v1 存在即跳过）。
 * 返回 { migrated: 是否本次执行, keys: 实际改动的 key }；由 initializeSettings 在启动链路调用，
 * 不放请求路径（每进程启动一次的开销 = 1 次 app_meta 读）。
 */
export async function migrateSlowSyncDefaults(q, { logger = null } = {}) {
  const done = await q('select value from app_meta where key = $1', [SLOW_SYNC_MIGRATED_KEY]);
  if (done.rows.length) return { migrated: false, keys: [] };
  const keys = [];
  for (const [key, oldValue, newValue] of SLOW_SYNC_DEFAULT_MIGRATIONS) {
    const r = await q(
      `update app_settings set value = to_jsonb($2::int), updated_at = now(), updated_by = 'migration:slow_sync'
        where key = $1 and value = to_jsonb($3::int)`,
      [key, newValue, oldValue],
    );
    if ((r.rowCount ?? 0) > 0) keys.push(key);
  }
  await q(
    `insert into app_meta (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [SLOW_SYNC_MIGRATED_KEY, new Date().toISOString()],
  );
  if (keys.length) {
    await bumpRevision(q, 'migration:slow_sync');
    logger?.info('settings.slow_sync_migrated', { keys, to: { 'discovery.pages': 10, 'discovery.fallbackLimit': 10, 'discovery.intervalMin': 30 } });
  }
  return { migrated: true, keys };
}

/**
 * 进程启动初始化：
 *   1. 建设置表
 *   2. 老部署如果已有管理员，自动导入 env 并标记初始化完成（不能把老用户拦到 /setup）
 *   3. 新部署保持未完成，交给 /setup
 *   4. 水合 env
 */
export async function initializeSettings({ store, logger = null, env = process.env, secretKey = null } = {}) {
  await ensureSettingsSchema(store);
  const usersReady = await hasTable((sql, p) => store.query(sql, p), 'users');
  if (usersReady) await ensureSmtpSchema(store);

  const q = (sql, p) => store.query(sql, p);
  // FW 批：启动链路跑一次慢同步迁移（在 env 导入/水合之前——同一次启动内新默认值即生效；幂等标记只生效一次）。
  await migrateSlowSyncDefaults(q, { logger });
  const completed = await isSetupComplete(q, { fresh: true });
  const admins = usersReady ? await countAdmins(q) : 0;
  let migrated = false;
  let imported = 0;

  if (!completed && admins > 0) {
    imported = await seedSettingsFromEnv(q, { env, secretKey, updatedBy: 'migration' });
    await markSetupComplete(q, { by: 'migration:existing_admin' });
    migrated = true;
    logger?.info('settings.setup_migrated', { admins, imported, reason: 'existing_admin' });
  } else if (!completed) {
    imported = await seedSettingsFromEnv(q, { env, secretKey, updatedBy: 'env-import' });
    if (imported) logger?.info('settings.env_imported', { imported });
  }

  const read = await hydrateSettings({ store, logger, env, secretKey });
  const info = await setupInfo(q);
  return {
    completed: info.completed,
    migrated,
    imported,
    admins,
    values: read.values,
    sources: read.sources,
  };
}

/** 给测试/运维用：当前设置摘要，密钥打码。 */
export async function describeSettings(q, opts = {}) {
  const read = await readSettings(q, opts);
  return SETTINGS.map((d) => ({
    key: d.key,
    env: d.env,
    value: d.secret ? (read.values[d.key] ? '***' : '') : read.values[d.key],
    source: read.sources[d.key],
  }));
}

export { EMAIL_SCHEMA };

