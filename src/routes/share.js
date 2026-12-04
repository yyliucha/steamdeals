// 2026-12-04（所有者要求：分享链接可设置失效时间 / 立即失效）：token 制分享路由。
//   POST /api/share/game/:appid       登录用户创建（body.expiresInHours 可选，默认 30 天）→ {token,url,expiresAt}
//   GET  /api/share/:token            公开读取（无需登录；撤销/过期 → 410）
//   GET  /api/admin/shares            后台列表（含状态）
//   POST /api/admin/shares/:id/revoke 后台立即失效
// 旧的无 token 链接 /share/game/:appid 已移除（前端路由删除）——上线后全部失效。
import { randomBytes } from 'node:crypto';

const DEFAULT_TTL_HOURS = 30 * 24;

export async function handleShare(ctx) {
  const { path, req, res, url, q, logger, json, readBody, requireAdmin, user } = ctx;

  // ---- 创建分享链接（登录用户）----
  const createMatch = path.match(/^\/api\/share\/game\/(\d+)$/);
  if (createMatch && req.method === 'POST') {
    if (!requireAdmin()) return true;
    const appid = Number(createMatch[1]);
    let body = {};
    try {
      body = (await readBody(req)) ?? {};
    } catch {
      body = {};
    }
    const hours = Number(body?.expiresInHours) > 0 ? Math.min(Number(body.expiresInHours), 24 * 365) : DEFAULT_TTL_HOURS;
    const token = randomBytes(16).toString('hex');
    const r = await q(
      `insert into share_links (token, game_id, created_by, expires_at)
       select $1, g.id, $2, now() + ($3 || ' hours')::interval
         from games g where g.steam_appid = $4 and not g.deleted
       returning id, token, expires_at`,
      [token, user?.id ?? null, String(hours), appid],
    );
    const row = r.rows[0];
    if (!row) {
      json(res, 404, { error: '游戏不存在' });
      return true;
    }
    logger?.info('share.created', { appid, token, hours, by: user?.username ?? null });
    json(res, 201, { token: row.token, expiresAt: row.expires_at, url: `/share/${row.token}` });
    return true;
  }

  // ---- 公开读取（无需登录；token 32 位 hex）----
  const readMatch = path.match(/^\/api\/share\/([a-f0-9]{32})$/);
  if (readMatch && req.method === 'GET') {
    const token = readMatch[1];
    const r = await q(
      `select s.token, s.expires_at, s.revoked_at, s.game_id, g.steam_appid, g.name
         from share_links s join games g on g.id = s.game_id
        where s.token = $1`,
      [token],
    );
    const row = r.rows[0];
    if (!row) {
      json(res, 404, { error: '分享链接不存在' });
      return true;
    }
    if (row.revoked_at) {
      json(res, 410, { error: '分享链接已失效' });
      return true;
    }
    if (row.expires_at && new Date(row.expires_at) <= new Date()) {
      json(res, 410, { error: '分享链接已过期' });
      return true;
    }
    // 复用公开详情口径（成人策略系统设置，region 与本位币区域一致）
    const db = await import('../store/pg.js');
    const game = await db.gameDetail(q, {
      steamAppid: Number(row.steam_appid),
      region: process.env.SITE_BASE_REGION ?? 'cn',
      adult: 'show',
    });
    if (!game) {
      json(res, 404, { error: '游戏不存在或已下架' });
      return true;
    }
    const offers = await db.regionOffers(q, { steamAppid: Number(row.steam_appid) });
    logger?.info('share.read', { token, appid: row.steam_appid });
    json(res, 200, {
      game,
      offers,
      expiresAt: row.expires_at,
      // 媒体走服务器代理（前端拼 URL 用），这里只给原始 CDN 地址
      screenshots: game.screenshots ?? [],
      movies: game.movies ?? [],
    });
    return true;
  }

  // ---- 后台列表（含状态：有效/已撤销/已过期）----
  if (path === '/api/admin/shares' && req.method === 'GET') {
    if (!requireAdmin()) return true;
    const r = await q(
      `select s.id, s.token, s.created_at, s.expires_at, s.revoked_at,
              g.steam_appid, coalesce(nullif(g.name, ''), g.name_en, 'appid:' || g.steam_appid) as name
         from share_links s join games g on g.id = s.game_id
        order by s.id desc limit 200`,
    );
    json(res, 200, { shares: r.rows });
    return true;
  }

  // ---- 后台立即失效 ----
  const revokeMatch = path.match(/^\/api\/admin\/shares\/(\d+)\/revoke$/);
  if (revokeMatch && req.method === 'POST') {
    if (!requireAdmin()) return true;
    const r = await q('update share_links set revoked_at = now() where id = $1 and revoked_at is null', [Number(revokeMatch[1])]);
    logger?.info('share.revoked', { id: Number(revokeMatch[1]), revoked: r.rowCount, by: user?.username ?? null });
    json(res, 200, { ok: true, revoked: r.rowCount });
    return true;
  }

  return false;
}

