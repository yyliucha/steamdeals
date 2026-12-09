-- ============================================================================
-- SteamDeals 数据同步覆盖率审计（只读，2026-12-10）
--
-- 目的：排查「所有游戏还有哪些信息没同步好」——逐项统计缺失数量与占比。
-- 用法（三选一）：
--   ① 服务器 docker exec（推荐，免装工具）：
--        docker exec -it steamdeals node -e "const pg=require('pg');(async()=>{const c=new pg.Client({connectionString:process.env.DATABASE_URL});await c.connect();for(const sql of require('node:fs').readFileSync('/tmp/coverage.sql','utf8').split(';;').map(s=>s.trim()).filter(Boolean)){const r=await c.query(sql);console.log(JSON.stringify(r.rows));}await c.end();})()"
--      （先把本文件拷到容器 /tmp/coverage.sql：docker cp coverage.sql steamdeals:/tmp/coverage.sql）
--   ② 任意 psql / DBeaver / Navicat：直接整份执行（每段以 ;; 结尾，可逐条看）
--   ③ 后台「游戏目录 → 更多指标（10）」：部分口径已在前端展示，可先看粗略数字
--
-- 说明：全部只读 SELECT，不改数据。
-- ============================================================================

-- 1) 总量与整体状态分布
select steam_status, count(*)::int as n
  from games where not deleted
 group by 1 order by 2 desc;;

-- 2) 字段缺失总览（一行看全）
select
  count(*)::int                                                                       as total,
  count(*) filter (where steam_checked_at is null)::int                               as never_synced,
  count(*) filter (where description is null or description = '')::int                as miss_desc,
  count(*) filter (where header_image is null)::int                                   as miss_cover,
  count(*) filter (where screenshots is null)::int                                    as miss_screenshots,
  count(*) filter (where movies is null)::int                                         as miss_movies,
  count(*) filter (where name is null or name = '' or name !~ '[一-龥]')::int          as miss_cn_name,
  count(*) filter (where name_en is null or name_en = '')::int                        as miss_en_name,
  count(*) filter (where not adult_flag and not mature_flag and not explicit_flag)::int as miss_rating,
  count(*) filter (where release_date is null)::int                                   as miss_release_date,
  count(*) filter (where heat is null)::int                                           as miss_heat,
  count(*) filter (where not exists (select 1 from offers o where o.game_id = games.id))::int as no_offer
from games where not deleted;;

-- 3) 按「同步状态」看各字段缺失（重点：ok/free 应该补齐；coming_soon/锁区允许缺）
select coalesce(steam_status, '(未探测)') as status,
       count(*)::int as n,
       count(*) filter (where description is null or description = '')::int      as miss_desc,
       count(*) filter (where header_image is null)::int                         as miss_cover,
       count(*) filter (where screenshots is null)::int                          as miss_shots,
       count(*) filter (where movies is null)::int                               as miss_movies,
       count(*) filter (where name !~ '[一-龥]')::int                            as miss_cn
  from games where not deleted
 group by 1 order by 2 desc;;

-- 4) 从未同步的样本（steam_checked_at is null）——这批就是「还没同步」的主要来源
select steam_appid, name, name_en, created_at::date as created
  from games where not deleted and steam_checked_at is null
 order by created_at desc nulls last limit 30;;

-- 5) 状态正常（ok/free）但缺截图的样本——回填应优先补这些
select steam_appid, name, steam_status, steam_checked_at::date as checked,
       (select count(*) from offers o where o.game_id = games.id)::int as offers
  from games where not deleted and steam_status in ('ok','free') and screenshots is null
 order by (select count(*) from offers o where o.game_id = games.id) desc, heat desc nulls last
 limit 30;;

-- 6) 有报价却缺封面/缺描述的样本（有价优先补）
select steam_appid, name, steam_status,
       (description is null or description = '') as no_desc,
       (header_image is null) as no_cover
  from games where not deleted
   and (description is null or description = '' or header_image is null)
   and exists (select 1 from offers o where o.game_id = games.id)
 order by heat desc nulls last limit 30;;

-- 7) 待回填口径复核（与后台「待回填」数字对齐：缺描述 / 有价缺图）
select count(*)::int as backfill_pending
  from games
 where not deleted
   and (description is null or description = ''
        or (header_image is null and exists (select 1 from offers o where o.game_id = games.id)))
   and coalesce(steam_status, '') not in ('free','coming_soon','region_locked','not_found','delisted','removed');;

-- 8) 回填任务口径（含缺截图 ok+free，与 STEAM_BACKFILL 任务候选一致）
select count(*)::int as backfill_job_candidates
  from games
 where not deleted
   and (description is null or description = ''
        or (header_image is null and exists (select 1 from offers o where o.game_id = games.id))
        or (screenshots is null and steam_status in ('ok','free')))
   and coalesce(steam_status, '') not in ('free','coming_soon','region_locked','not_found','delisted','removed');;
