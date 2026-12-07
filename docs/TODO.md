# 待办总览（未完成事项清单）

> 最后更新：2026-11-25（本批 FK/FM/FL/FO/FP/FQ/FR/FT/FU/FV 已发布 v2.30.0 / app-v2.25.1，移入 [DONE.md](DONE.md)；本清单只保留未完成条目）。
> 2026-11-25 晚补：FU 的 **gRPC 修正**（v2.30.0 用 OTLP HTTP 上报 4319 不成立，腾讯云要求 gRPC + token 走 Resource 属性）
> 已随 **v2.30.1** 发布，FU 条目整段移入 [DONE.md](DONE.md)。
> 2026-11-26 补：**v2.30.3**（后台「立即运行」四个按钮 cli.js 前缀修复）已发布，无待办条目新增。
> 2026-11-26 补：**v2.30.2**（CSP 严格档放行百度统计/RUM 脚本域名白名单，修复百度统计「未安装代码」）已发布，无待办条目新增。

> 接手会话先看本清单，再看 [REQUIREMENTS-INDEX.md](REQUIREMENTS-INDEX.md)（**需求批次总账**：全部批次的规格 + 状态 + 是否已有开发描述）、
> [DONE.md](DONE.md)（**已完成/已过时条目存档**）、[DELIVERY.md](DELIVERY.md)（流程/发版）与 [UI-FIXES.md](UI-FIXES.md)（界面缺陷细节）。
> **清单分工（2026-11-18 所有者新规）**：本清单**只放待办**；条目变为 `已发布 vX.Y.Z` 或 `已过时` 后**整段移入 [DONE.md](DONE.md)**
> （发布时由 `steamdeals-build` 会话移动；判定过时由需求会话移动），不再留在本清单。

> **【需求封板 · 2026-11-18 所有者（2026-11-18 晚口径修订）】**：**只接本清单（TODO）已立项的条目**——包括封板前已沟通、已建条目的新功能类（CW/CX/CY/CZ/DA/DC/DF 等）；**TODO 之外的新需求一律只记录、不排期、不建开发会话**，等所有者解封（规则见 [HANDOVER.md](HANDOVER.md) §11）。
> **状态词（唯一口径；本清单只出现未完成态）**：`待开发` / `依赖阻塞` / `开发中` / `已实现待发版` / `待质检` / `质检通过` / `质检打回` / `待排查` / `待决策`。
> `已发布 vX.Y.Z` 与 `已过时` 在发布/判定后移入 [DONE.md](DONE.md)，不在本清单出现。
> **每个待办条目必须有一行 `**状态：…**`**——本文件是开发、质检两个 skill 的**唯一事实来源（待办侧）**，靠这一行判断是否可开工、是否已交付。
> **README 进度**：排期与状态以本清单 + [DONE.md](DONE.md) 为准；README 只放一条指向本页的链接，**不再生成摘要**。

> **类型分类（2026-11-19 所有者确认）**：每个条目必须有一行 `**类型：** <emoji 类型>`：
> 🐞 缺陷（Bug）/ ✨ 功能（Feature）/ ⚙️ 调整（Refine，现有功能口径·交互·布局·文案）/ 🧹 技术债（重构·拆分·性能）/
> 🧪 测试基建（测试·CI·e2e·脚本）/ 📝 文档流程 / 🔬 调研（评估分析，无代码产出）。汇总表随增删维护。

## 类型汇总（2026-11-24）

| 类型 | 数量 | 编号 |
|---|---|---|
| 🐞 缺陷 | 9 | EO、ER、EU、EX、GC、GD、GE、GH、GI |
| ✨ 功能 | 0 | — |
| ⚙️ 调整 | 16 | EP / EV / EW / EY / FB / FD / FF / FG / FH / FW / GF / GG / GJ / GO / GP / GQ |
| 🧹 技术债 | 2 | EN、FC |
| 🧪 测试基建 | 0 | — |
| 📝 文档流程 | 0 | — |
| 🔬 调研 | 0 | — |
| 已过时 | 0 | — |

---

## EN. CSP 安全加固（Report-Only → 正式）

**状态：** 已发布 v2.28.10（2026-11-24；`src/server.js` 三档 CSP（正式/观察/关闭）+ per-request nonce 放行内联脚本，`src/settings.js` 开关，`test/csp.test.js` 11 条并注册 test:3；QA ✅ 放行；规格见 [CSP-HARDENING.md](CSP-HARDENING.md)）
**类型：** 🧹 技术债
**优先级：** 中 —— 安全排查三件套中唯一未落地项（信任门、ip-api 开关已做）
**依赖：** 无
**解锁：** 无
**规格**：[CSP-HARDENING.md](CSP-HARDENING.md)（所有者 2026-11-24 决策：切正式 + 按 Report-Only 日志收敛 allowlist）

- **现状（2026-11-20 代码核实）**：`src/` 下无任何 `Content-Security-Policy` 相关代码（grep 零命中），
  ROADMAP 三件套里 `x-forwarded-host` 信任门（steam-login.js）与 `VISITOR_GEO=0` 开关（visitors.js）已落地，只剩 CSP。
- **要点**：① 加 CSP 响应头，先 `Content-Security-Policy-Report-Only` 观察、再切正式；
  ② 注意 Element Plus 的 inline style，需要 `style-src 'unsafe-inline'` 或先审计再收紧；
  ③ 补测试锁住响应头存在 + 反向自检。
- **验收**：① 响应含 Report-Only 头且页面无 CSP 违规报错；② 切换正式后前后台功能正常；
  ③ `npm test`（分段）+ `frontend:build` + `scan` 全绿。

## EO. 首页工具栏 1100–1300px 挤成一行
**状态：** 已发布 v2.29.0（2026-11-24，31138c1；代码随 v2.28.10 镜像成像，发布记录归本版；QA docs/QA-EO.md 第 1 轮 ✅ 6/0/0/2；测试 test/frontend-toolbar.test.js 6/6 + frontend-mobile 13/13 + style-tokens 3/3 + serve 12/12 绿）
**类型：** 🐞 缺陷
**优先级：** 高（用户已反馈）
**依赖：** 无
**解锁：** 无
**规格**：[ROADMAP.md](ROADMAP.md)「体验与性能优化」#1

- **现象**：新增「全部发行」后，首页工具栏在 1100–1300px 宽度挤成一行（ROADMAP 记录，用户已反馈）。
- **根因（2026-11-24 排查）**：`frontend/src/styles/main.css`
  - 基础规则 `.toolbar .el-select{flex:0 0 132px}`（固定 132px）；
  - 2 列规则只在 `@media(max-width:1200px)`——**1201–1300px 之间无规则** → 6 个下拉 + 搜索框 + 18R/刷新按钮挤一行，下拉文字被压成「中…」；
  - 1100–1200 虽有 2 列规则，但 6 个下拉 + min-width 118px 在部分宽度仍拥挤。
- **修复方案**：把 2 列断点扩到 1360px（覆盖 1100–1300）；搜索框整行 + 下拉 2 列（`flex:1 1 calc(50% - 5px);min-width:118px`）；
  补 900/600 两档（ROADMAP 批次 2）；验收 1100/1200/1300 三档不溢出、下拉文字完整。
- **实现（2026-11-24）**：`frontend/src/styles/main.css` ①2 列断点 `@media(max-width:1200px)` → `1360px`（搜索整行 + 下拉 `flex:1 1 calc(50% - 5px);width:auto;min-width:118px`）；
  ②补 `@media(max-width:900px)`（平板）与 `600px`（小屏）两档；③修复根因：原末尾全局 `.toolbar .el-select{flex:0 0 132px;width:132px}` 包进 `@media(min-width:1361px)`，不再覆盖窄屏；
  ④`760px` 档的 45% 两列统一为 `calc(50% - 5px)`；420px 一列规则保持在最后（层叠顺序锁）。Home.vue 未改（纯 CSS 解决）。
- **验证（2026-11-24）**：headless Chrome（CDP）在 1100/1200/1300/900/1440 五档实测——1100/1200/1300/900 无横向溢出（`scrollWidth<=clientWidth`）、6 个下拉 3 行 2 列、`min-width 118` 生效、placeholder 文字完整不截断；
  1440 单行 6×132px；反向自检注入修复前全局 132px 规则后断言变红（1 行 6 列）。截图 `F:\dsh\eo-shots\home-{1100,1200,1300,900,1440}.png`（不入库）。
  测试：`test/frontend-toolbar.test.js`（6 条，含反向自检）已进主链 `test:3`；相关单测 frontend-mobile 13/13、style-tokens 3/3、serve 12/12 全绿。

## EP. 后台其余列表手机端卡片化

**状态：** 已发布 v2.29.0（2026-11-24；任务健康/价格变化/浏览排行/缺图 4 表 + 未归属账号 + 对齐审核两视图卡片化，断点统一 760，卡片按钮 ≥44px；测试 admin-console-mobile 10/10；QA ✅ 放行）
**类型：** ⚙️ 调整
**优先级：** 低
**依赖：** 无（纯前端改动；开工前查 ACTIVE-SESSIONS 确认与在跑会话文件面不重叠）
**解锁：** 无
**规格**：[ROADMAP.md](ROADMAP.md)「未排期想法」

- **范围**：游戏目录/访问记录已卡片化（v1.16.2）；其余后台表格目前靠「左右滑动查看更多」提示，按同款模式补卡片化。
- **验收**：窄屏（≤760px）下受影响表格以卡片呈现、操作可用；与既有卡片化页面视觉一致；
  `frontend:build` 绿 + 无 Vue 模板警告。

## EQ. 提醒通道：多收件人分组
**状态：已满足（2026-11-24 核实：CL 批已实现「按用户分组」——用户级提醒一人一封发到用户绑定邮箱，站点级走全通道；无需开发）**
**状态：待决策**
**类型：** ✨ 功能
**优先级：** 低
**依赖：** 无
**解锁：** 无
**规格**：[ROADMAP.md](ROADMAP.md)「未排期想法」（当前只有一句话：邮件模板美化已于 v2.0.0 完成，分组投递未做）

- **状态说明**：本条目按所有者 2026-11-20 指示立项；ROADMAP 仅有目标句、无范围与验收——
  派发前需先确认「收件人组怎么定义/管理、与现邮件通道（QQ 邮箱/企业微信 webhook）的关系」，再补规格。
- **范围提示**：QQ/微信官方机器人推送已评估不做（ROADMAP 2026-11-17），提醒继续走邮件 + 企业微信群机器人两条现成通道。

## ER. B4/cli 拆分遗留缺陷修复（3 项）

**状态：** 已发布 v2.28.10（2026-11-24；①listBackfillCandidates 传 q、②cmdPrune 裸库 ensure 表、③syncPrices 回归锁；新增 test/cli-ops.test.js 并注册 test:4；QA ✅ 放行）
**类型：** 🐞 缺陷
**优先级：** 中 —— 均为拆分引入/暴露的运行期错误，cli 路径才会踩到
**依赖：** 无（cli 域 #18/#19/#20 已拆完；与 B4 剩余 admin 域文件面不重叠）
**解锁：** 无
**规格**：本条目 + [B4-QUEUE.md](B4-QUEUE.md) 备注「遗留上报」（2026-11-20 14:43 轮收尾）

- **三项（拆分前即存在或拆分引入，逐字保留未修）**：
  ① `cli backfill` 传 store 给 `countBackfillCandidates`/`listBackfillCandidates`（签名是 q 函数）→ 运行报 `q is not a function`；
  ② `cli prune` 在未跑 `ensureEmailSchema`/`ensureSteamSchema` 的裸库报 `42P01`；
  ③ #18 拆分遗留断引用：`cmdBackfill` 价格回退分支调用 `syncPrices`，import 已随 #18 移出 → `ReferenceError`。
- **验收**：① backfill 命令真实跑通（或单测锁）；② 裸库 prune 不再 42P01（测试锁）；
  ③ backfill 价格回退分支可运行；④ 相关测试 + `npm test`（分段）+ `scan` 全绿。

## ES. 生产 pg_trgm 索引命中复核（EXPLAIN）
**状态：已排查通过（2026-11-24：pg_trgm 索引有效——A/B/C 三写法均走 Bitmap Index Scan；线上热查询 36–40ms；冷请求属冷缓存，无需重建）**
**类型：** 🔬 调研
**优先级：** 低
**依赖：** 无
**解锁：** 无
**规格**：[ROADMAP.md](ROADMAP.md)「体验与性能优化」段尾注

- **事项**：AU 批的 pg_trgm 索引已落地，ROADMAP 注明「生产侧待用 EXPLAIN 复核索引命中」。
- **动作**：部署侧对模糊搜索查询执行 EXPLAIN，确认走索引而非全表扫；结果回填本条目
  （命中 → 移 DONE；未命中 → 转缺陷条目）。
- **注意**：需服务器环境（本机无生产库），由部署/运维阶段执行，不改代码。

## EY. 我的愿望单合并 Steam 愿望单展示（Steam 行只读）

**类型：** ⚙️ 调整（前台愿望单：两层合并展示，操作仅限本站）
**状态：** 已发布 v2.29.0（2026-11-24；`listMergedWishlists` 合并视图 + `include=steam`，UserSections.vue 来源列/只读行，测试 wishlist-site-only 14/14；合并展示按新功能定档 → 本版大版本依据；QA ✅ 放行）
**优先级：** P2
**依赖：** EW（账号列已发布）
**解锁：** 无
**规格**：[MY-WISHLIST-MERGED.md](MY-WISHLIST-MERGED.md)

- **需求**：「我的愿望单」= 本站（user_wishlist）+ Steam 导入（steam_wishlist）合并展示；
  **Steam 行只读无操作按钮**；同一游戏两层都有 → 合并一行（来源「本站 + Steam」），移除只删本站；
  账号列沿用 EW；分页/搜索覆盖两层。
- **实现**：`GET /api/me/wishlist?include=steam`（UNION + 按 game_id 合并，返回 sources/site_wishlist_id/steam_accounts）；
  UserSections.vue 合并渲染 + 操作条件（仅 site）。
- **验收**：见规格 §4（空/仅 Steam/两层都有/分页搜索/越权；`npm test`（分段）+ `frontend:build` + `scan` 全绿）。

## FB. 待开发（⚙️ 调整）：后台顶栏——去重「返回网站」+ 版本徽标所有登录用户可见（含更新提示）

**类型：** ⚙️ 调整（后台顶栏）
**状态：** 已发布 v2.28.10（2026-11-24；顶栏删除「返回网站」按钮保留菜单项，版本徽标所有登录用户可见，/api/admin/version 改登录可读、force=1 仅管理员；QA ✅ 放行）
**优先级：** P2
**依赖：** 无
**解锁：** 无
**规格**：[CONSOLE-HEADER-FIX.md](CONSOLE-HEADER-FIX.md)

- **现状**：`Console.vue:47` 顶栏「返回网站」按钮 + `:57` 用户菜单「返回网站」→ 重复；
  版本徽标 `:46` 仅管理员（`role==='admin'`），普通用户看不到。
- **需求**：① 删顶栏「返回网站」按钮（保留菜单项）；② 版本徽标**所有登录用户可见**（当前版本 + 新版提示）；\n  ③ `/api/admin/version` 从 requireAdmin 改为登录用户可访问（未登录 401；force=1 仅管理员）；管理员行为不变。
- **验收**：见规格 §3（单入口、普通用户显示版本号、管理员完整、移动端正常、测试全绿）。

## FD. 已落地（⚙️ 调整）：部署稳定性——nginx upstream 跟随容器 IP（发版不再 502）

**类型：** ⚙️ 调整（服务器部署配置）
**状态：** 已落地（2026-11-24 服务器配置完成并验证：重建 app 后无需 restart nginx，域名 15s 内恢复 200）
**优先级：** P1 —— 每次发版后 502
**依赖：** 无
**解锁：** 无
**规格**：[NGINX-UPSTREAM-FIX.md](NGINX-UPSTREAM-FIX.md)

- **根因**：nginx upstream 写容器名 `steamdeals:8080`，启动时解析缓存旧 IP；app 重建后 IP 变 → 502。
- **方案 A**：nginx 加入 webnet + 配置 `resolver 127.0.0.11 valid=10s` + 变量 proxy_pass（自动跟随容器 IP）；
  备选：部署清单固定加 `docker restart nginx`。
- **验收**：重建 app 后域名自动恢复（或按清单操作后恢复）；DELIVERY 部署步骤更新；502 不再复现。

## FF. 待开发（⚙️ 调整）：游戏卡片英文名缺失保持占位（不影响布局）

**类型：** ⚙️ 调整（前台卡片布局）
**状态：** 已发布 v2.28.10（2026-11-24；英文名行始终渲染 + `.game-subtitle` 固定行高，移动端同 class，test/frontend-mobile.test.js 加锁；QA ✅ 放行）
**优先级：** P2
**依赖：** 无
**解锁：** 无
**规格**：[CARD-SUBTITLE-PLACEHOLDER.md](CARD-SUBTITLE-PLACEHOLDER.md)

- **现状**：`Home.vue:70` 英文名行 `v-if="game.name_en && game.name_en !== game.name"`——无英文名时整行消失 →
  卡片高度不一致/价格错位（如 Garry's Mod）。
- **方案**：始终渲染该行并固定高度（`min-height:1.4em`）；英文名缺失/与主名相同时显示空占位；
  移动端同样处理。
- **验收**：见规格 §3（两种卡片高度一致、位置对齐；有英文名显示不变；手机端一致；测试全绿）。

## FG. 待开发（⚙️ 调整）：移除 18R 查询入口（保留数据/同步能力）

**类型：** ⚙️ 调整（合规：大陆不展示 18R 查询）
**状态：** 已发布 v2.28.10（2026-11-24；站点 Home.vue/AdminModules.vue + App HomeScreen/SearchScreen 入口移除，测试 test/remove-18r-entry.test.js；QA ✅ 放行）
**优先级：** P1 —— 合规
**依赖：** 无（EF 已发布，本次为移除入口）
**解锁：** 无
**规格**：[REMOVE-18R-ENTRY.md](REMOVE-18R-ENTRY.md)

- **移除**：Web 前台 18R 按钮 + 移动端筛选抽屉 18R 项 + 年龄确认入口；App 首页/搜索 18R chip；
  后台游戏管理「内容分级」筛选。
- **保留**：`/api/games` 的 `adult`/`rating` 参数（兼容）、`adult_flag`/`mature_flag` 数据、`rating-backfill`
  回填任务、站点策略 `SITE_ADULT_DISPLAY`（默认 hide，国外部署可设 badge/show）。
- **验收**：见规格 §3（三端无入口；API 参数仍可用；默认 hide；测试全绿）。

## FH. 待开发（⚙️ 调整）：成人内容统计（只读数字）

**类型：** ⚙️ 调整（后台统计）
**状态：** 已发布 v2.28.10（2026-11-24；/api/admin/games/stats 加 ratingBackfilled/ratingPending，后台「同步与回填」页只读统计卡；QA ✅ 放行）
**优先级：** P2
**依赖：** FG（入口移除后统计替代）
**解锁：** 无
**规格**：[ADULT-STATS.md](ADULT-STATS.md)

- **需求**：后台统计卡片显示 adult_flag 总数 / mature_flag 总数 / 回填覆盖 / 最近回填时间——**只显示数字**，
  无成人内容列表（配合 FG）。
- **验收**：见规格 §2（数字与 API 一致；无内容列表；测试全绿）。

## GC. 待开发（🐞 缺陷）：设置「恢复默认」在保存过之后回落成刚保存的值（hydrateSettings 写 env 污染 readSettings）

**状态：** 待开发
**类型：** 🐞 缺陷
**优先级：** P2 —— 恢复默认看起来「没生效」（值不变、来源变「环境变量」）
**依赖：** 无
**解锁：** 无
**来源**：FY-2 质检报告 R1（`docs/QA-FY-2.md`「需知悉的风险」第 2 条）

- **现象**：同一进程内保存过某项，再点「恢复默认」→ 值回落成**刚保存的值**，来源徽标从「数据库」变「环境变量」。
- **根因**：`hydrateSettings` 把每个设置写进 `process.env`，而 `readSettings` 的优先级是 **DB → env → 默认**；
  清除 DB 记录后 env 里仍留着刚保存的值，于是读到 env（CQ 批既有语义，FY-2 未改后端）。
- **修法（QA 报告给 3 种，选其一）**：① `restore` 时同步清除/还原 env 副本；② `hydrateSettings` 只写「启动时读取的
  env 缓存」而不污染 `process.env`；③ `readSettings` 记录「本进程内 hydrate 过的 key」，restore 后对这些 key 跳过 env。
- **验收**：新增 `test/settings-restore.test.js`：保存 → 恢复默认 → 值回默认且来源为「默认」（不再回落刚保存值）；
  连续两次保存/恢复幂等；`pages` 侧来源徽标正确。

## GD. 待开发（🐞 缺陷）：App「我的 → 主题」切换深色完全不生效（2.25.1）

**状态：** 已发布 App v2.25.2（2026-11-30；App 仓库 `035cc69` 实现 + `dcd8ed5` 版本号；经 put-app 通道上传，未重建镜像）
**类型：** 🐞 缺陷（**涉及 App 仓库**：是）
**优先级：** P2 —— 主题切换点了完全没反应，用户无法切深色
**依赖：** 无
**解锁：** 无
**来源**：所有者 2026-11-27 反馈（手机 App 2.25.1，点「深色」完全没变，像没点一样）

- **已查链路（2026-11-27 监工，App 仓库 HEAD `ba0e1b1`）**：`MeScreen` 主题弹窗 → `vm.setTheme(mode)` →
  `store.setTheme`（DataStore `edit`）→ `SessionManager.session = store.data.stateIn` →
  `AppViewModel.themeMode = session.map{ it.theme }.stateIn` → `MainActivity.collectAsState` →
  `SteamDealsTheme(themeMode)`——**每一环都接上了**；色板是标准 `darkColorScheme`/`lightColorScheme`，
  UI 无硬编码颜色（仅品牌渐变 + 一处浅黄提示卡，不影响整体）。
- **最可能根因**：`setTheme` 在 `viewModelScope.launch` 里调 `store.setTheme`，**无 try-catch、无内存态兜底**——
  DataStore 写入若抛异常（多进程访问 `steamdeals_session`、IO 问题），协程静默失败 → `session` 不 emit →
  界面与选项高亮都不变，正好是「点了跟没点一样」。
- **修复方向**：① **内存态优先**——新增 `_themeOverride: MutableStateFlow<String?>`，
  `themeMode = combine(session.map{it.theme}, _themeOverride){ p,o -> o ?: p }`；`setTheme` 先置 `_themeOverride.value = mode`
  （界面立即变），再 `runCatching{ store.setTheme(mode) }`，成功后清 override；② `store.setTheme` 包 `runCatching` +
  失败日志，便于确认是否 DataStore 真失败。
- **验收**：点「深色」**界面立即变深**（不重启）；杀掉重开仍深色（持久化生效）；「跟随系统」跟随系统；
  游客与登录用户都生效；DataStore 写入失败时界面仍切换（仅重启后回退）。
- **备注**：本机模拟器 `steamdeals35` 冷启动卡在 `offline`（2026-11-27 23:00 放弃），真机/模拟器复现交给 App 开发会话。


## GE. 已实现待发版（🐞 缺陷）：定时任务偶发失败「sleep is not defined」——cli.js DB 重连路径漏 sleep 导入

**状态：** 已发布 v2.33.1（2026-11-30；修复 `src/cli.js` import + cli-ops 静态断言；app 12:05:47 / scheduler 12:05:59）
**类型：** 🐞 缺陷
**优先级：** P1 —— 线上 DB 抖动时任务直接失败 + 失败邮件告警（所有者 2026-11-30 报 `steam-discovery` 连续失败）
**来源**：所有者 2026-11-30 截图（邮件「[SteamDeals] 任务失败: steam-discovery」+ 后台「Deck 发现 · sleep is not defined · 熔断」）

- **根因**：`src/cli.js` 的 `withStore` DB 连接重试 catch 调 `await sleep(2000)`，但 **B4 #20 拆分 cli.js 时把 `http.js` 的 import 随运维域移出、漏了这一处** → 触发重连即 `ReferenceError: sleep is not defined`，任务退出码 1、记失败并熔断。该行自最初提交 `cfafec6` 就存在，只在 DB 连接失败时暴露，故长期未发现。
- **修复**：`src/cli.js` 补 `import { sleep } from './http.js'`；`test/cli-ops.test.js` 加静态断言「cli.js 调用 sleep 必须有导入/定义」（反例自检：删导入 → 断言变红）。
- **验证**：cli-ops 4/4、cli-dispatch 12/12、discovery 5/5、scheduler-slim 7/7；`vite build` ✓；`scan` 干净；反例自检通过。


## GF. 已实现待发版（⚙️ 调整）：去掉手机端自动跳转 /app——手机访问正常打开站点

**状态：** 已发布 v2.33.2（2026-11-30；app 14:07:05 / scheduler 14:07:18；手机 UA 首页实测 200 不跳）
**类型：** ⚙️ 调整
**优先级：** P1 —— 手机访问被强制跳下载页，无法正常浏览站点（所有者 2026-11-30 要求去掉）
**来源**：所有者 2026-11-30（截图 `/app` 下载页 + 「手机端访问，则正常打开，不要跳转这个页面了」）

- **改动**：删除 `frontend/index.html` 的兜底跳转（`screen.width <= 640` + `sessionStorage('mred')` + `location.replace('/app')`）；删除 `src/server.js` 的手机 302 跳转（`APP_MOBILE_REDIRECT_ENABLED` + `MOBILE_REDIRECT_EXEMPT` + `location: '/app'`）。`/app` 下载页保留可手动访问；`mobileHitSignal` 保留（日志/判断用），不再带跳转副作用。
- **测试**：`test/serve.test.js` 两个跳转用例改为「手机/微信/小米桌面 UA 一律 200 不跳」；`test/frontend-mobile.test.js` 的 CP 三件套改为静态锁「跳转不得回归」。
- **验证**：serve 12/12、frontend-mobile 13/13、csp 11/11、api.test 41/41；`vite build` ✓；`scan` 干净。


## GG. 已实现待发版（⚙️ 调整）：回填上限 20000 → 50000/天（加速清待回填）

**状态：** 已发布 v2.33.3（2026-11-30；app 14:49:08 / scheduler 14:49:20）
**类型：** ⚙️ 调整
**优先级：** P2 —— 待回填 98,210 款，按 2 万/天需约 5 天
**来源**：所有者 2026-11-30 反馈「还有很多数据待回填」+ 同意提速

- **改动**：`src/scheduler.js` 两处 `num(env.STEAM_BACKFILL_LIMIT, 20000)` → `50000`（调度 args + 预算口径）；`--sleep 3000` 不变（20 req/min，仍在闸门 30/min 内）。
- **效果**：单轮 500 批 × 3s ≈ 25 分钟；98,210 款约 2 天清完。
- **测试**：scheduler 52/52、scheduler-slim 7/7、sync-harden 22/22（默认值断言同步改 50000）。
- **前置**：代理恢复可用（所有者已删除到期的 43.129.196.229:8521，仅剩 steam-proxy:8888）。


## GH. 已实现待发版（🐞 缺陷）：ITAD 报价 255/255 全部 shape_mismatch（prices v3 无 title）

**状态：** 已发布 v2.33.5（2026-11-30；app 17:09:56 / scheduler 17:10:07）
**类型：** 🐞 缺陷
**优先级：** P2 —— ITAD 多平台报价从未成功入库（日志每轮 `total=255 shapeMismatch=255 inserted=0`）
**来源**：所有者 2026-11-30 提供的服务器日志（`ingest.shape_threshold` 告警）

- **根因**：`POST /games/prices/v3` 的响应不含 `title`（只有 `{id, historyLow, deals}`），而 `ingestOffers` 的 `rawOfferShapeIssue` 要求 `title` 非空 → 全部记 `shape_mismatch` 并跳过。
- **修复**：`src/cli/sync.js` 的 ITAD 任务在 search 阶段维护 `titles`（ITAD id → 游戏名），`src/adapters/itad.js` 的 `normalizeDeals` 增加 `titles` 回退（`game.title ?? titles.get(id) ?? null`）。
- **测试**：`test/adapters.test.js` 新增「prices v3 无 title 时用 titles 回退」；反例自检（去掉回退 → 断言变红）；adapters 7/7、source-sync 5/5、build ✓、scan 干净。


## GI. 已实现待发版（🐞 缺陷）：Deck 发现被 Steam 403——UA 带自定义后缀被反爬识别

**状态：** 已发布 v2.33.5（2026-11-30；app 17:09:56 / scheduler 17:10:07）
**类型：** 🐞 缺陷
**优先级：** P1 —— `steam-discovery` 每轮 403 软退出，Deck 发现/热度数据长期不动
**来源**：所有者 2026-11-30 发现 Deck 发现持续失败 + 服务器日志（`discovery.search status=403 access denied`）

- **根因**：`src/http.js` 的 `USER_AGENT` 带 `steamdeals/0.2 (personal use)` 后缀——`store.steampowered.com/api/search/results` 对**非浏览器 UA** 直接返回 403（`access denied`）；同 IP 下 `appdetails` 不受影响，纯浏览器 UA 时 `search/results` 也 200。
- **修复**：`USER_AGENT` 去掉自定义后缀，改为纯 Chrome UA（`Mozilla/5.0 ... Chrome/124.0 Safari/537.36`）。
- **证据链**：服务器容器内用 undici + WireGuard 代理实测——带后缀 403 / 纯 UA 200（三个端点：`storesearch` 200、HTML `search/results` 200、`appdetails` 200）。
- **验证**：discovery 5/5、adapters 7/7、forbidden-soft-exit 6/6；build ✓；scan 干净。


## GJ. 已实现待发版（⚙️ 调整）：回填进度做成进度条（概览「运行中」卡）

**状态：** 已发布 v2.33.6（2026-12-01；app 10:16:09 / scheduler 10:16:20）
**类型：** ⚙️ 调整
**优先级：** P3 —— 可读性改进（数字 → 进度条 + 数字）
**来源**：所有者 2026-11-30 截图建议「这里可以做成类似一个进度条的效果吗」

- **改动**：`SyncKpiBar.vue` 的「运行中」卡在原「已补 X / Y（Z%）· N 款/分钟」上方加细进度条（`role=progressbar` + `aria-valuenow`，宽度由 `progWidth` computed 给出并夹 0~100 防解析误差溢出）；`sync.css` 加 `.sync-kpi-progress-*`（4px 细条 + 渐变 + width 过渡）。
- **保留**：数字文案不变（进度条不替代可读值）；其余 3 张卡不动。
- **验证**：`sync-page-redesign.test.js` 新增 1 条静态锁（progressbar/aria/宽度夹取/数字保留/过渡动画），10/10 通过；反例自检（去掉 `role="progressbar"` → 断言变红）；`vite build` ✓；`scan` 干净。

### GJ 扩展（2026-11-30，所有者同意 P1）：统一进度协议覆盖三个大批量任务

- **新增协议模块** `src/progress.js`：`formatProgressLine` → `[progress] done=X total=Y unit=Z`，`parseProgress` 取最后一条并补百分比，`progressForMode` 按 mode 选解析器（backfill 优先专用、其余通用）。
- **三个任务上报**：`steam-status`（runSteamStatusRound 的 onProgress，每 100 款）、`rating-backfill`（runRatingBackfillRound 新增 onProgress，每批）、`images` 补缺图（backfillMissingHeaders 新增 onProgress，按张计）；`sync.js`/`ops.js` 在各自 onProgress 里输出进度行（保留原人类可读输出）。
- **后端**：`/api/admin/sync/status` 新增 `runningProgress`（progressForMode 解析子进程输出）。
- **前端**：概览卡优先用 `runningProgress`、回落 `backfillProgress`；单位随任务（款/张）；速度为 0 时不显示（避免「0 款/分钟」）。
- **测试**：新增 `test/progress.test.js`（4 条：格式/解析/除零/解析器选择），已加入 `test:1` 主链；progress 4/4、sync-page-redesign 10/10、backfill 8/8、image-coverage 11/11、scheduler 52/52、scheduler-slim 7/7；build ✓、scan 干净。


## GC（原归属：设置「恢复默认」回落成刚保存的值）

**状态：** 已发布 v2.33.7（2026-12-01；app 11:02:57 / scheduler 11:03:09）
**类型：** 🐞 缺陷
**优先级：** P2
**来源**：所有者 2026-12-01「待办的要做」

- **根因**：`hydrateSettings` 把库值写进 `process.env`，`readSettings` 回落顺序 DB → env → default；`restoreSettings` 只删库行不清 env → 读回旧值。
- **修复**：`restoreSettings` 对每个被恢复的普通键 `delete env[d.env]`（SMTP 独立通道不动）。
- **测试**：`settings.test.js` 新增「恢复默认后读回 default」；反例自检（去掉 delete env → 变红）；settings 23/23。
- **验证**：`vite build` ✓、`scan` 干净。


## GK. 已实现待发版（⚙️ 调整）：游戏目录「待回填」指标卡可点击筛选

**状态：** 已发布 v2.33.8（2026-12-01 13:17:18，只发 app）
**类型：** ⚙️ 调整
**优先级：** P2 —— 其它三张卡都能点，唯独「待回填」点了没反应
**来源**：所有者 2026-12-01 截图 + HAR（点击无请求）

- **根因**：`AdminModules.vue` 的「待回填」卡片只有数字，**没有 `@click`**（其它三张都有 `clickMetric`）；后端 `adminGamesWhereParts` 也没有对应的 `backfill` 筛选参数。
- **修复**：前端卡片补 `@click="clickMetric('backfillPending')"` + `role="button"` + `@keydown.enter`，`METRIC_TARGETS` 加 `backfillPending:{backfill:'pending'}`，`loadGames` query 带 `backfill`；后端 `adminGamesWhereParts` 加 `backfillParam`，`listAdminGames` 加 `backfillWhere`，复用 `backfillCandidateWhere({includeCooldown:false})`（与 stats 的 backfill_pending 同口径）。
- **测试**：`admin-games.test.js` 新增静态锁；反例自检（删 @click → 红）；admin-games 7/7、admin-games-split 4/5（1 条预存红，与本改动无关——server.js 零改动）。
- **验证**：`vite build` ✓、`scan` 干净。

## GL. 已实现待发版（✨ 功能）：游戏目录支持「单条同步」

**状态：** 已发布 v2.33.9（2026-12-01 14:04:17，只发 app）
**类型：** ✨ 功能
**优先级：** P2 —— 目录里逐款补数据，不必等整轮回填
**来源**：所有者 2026-12-01 截图要求「这里需要做一个单条同步的功能」

- **后端**：`POST /api/admin/games/:appid/sync` —— 按 AppID 重抓 `appdetails`（内容区 + 简中，走同一套 http/代理/超时），复用 `applySteamDetails` 写入（简介/价格/封面/DLC/分级），成功后失效游戏列表缓存。
- **前端**：桌面表格与移动卡片操作列都加「同步」按钮（行内 loading）；成功后 `ElMessage` 提示状态并刷新列表。
- **测试**：`admin-games.test.js` 新增静态锁（路由正则/`applySteamDetails` 复用/`contentRegion`/缓存失效/前端绑定）；反例自检（删按钮 → 红）；admin-games 8/8。
- **验证**：`vite build` ✓、`scan` 干净。


## GN. 已实现待发版（✨ 功能）：游戏目录批量同步（多选）

**状态：** 已实现待发版（2026-12-01；后端批量端点 + 前端批量动作）
**类型：** ✨ 功能
**优先级：** P2 —— 单条同步已有，批量补数据更省事
**来源**：所有者 2026-12-01「单个同步做了，可以在做一个批量同步，支持多选」

- **后端**：`POST /api/admin/games/sync-batch`（body `{appids:[...]}`，单次上限 50，串行逐条）——复用 `syncGameByAppid`（与单条同口径：内容区 appdetails → normalizeOfficial → applySteamDetails(price:null) → setGameDescription）。
- **前端**：批量操作条加「同步」（`gamesBulkActions`），`runBulk` 对 `action.sync` 特判走专用端点；完成提示「成功 X / Y（失败 N）」并刷新列表。
- **测试**：`admin-games.test.js` 静态锁（端点/上限/共用函数/串行/前端特判）；反例自检（改坏端点 → 红）；admin-games 9/9。


## GO. 已实现待发版（⚙️ 调整）：区分「下架」与「彻底消失」+ 数据清洗入口

**状态：** 已实现待发版（2026-12-01；PICS 判定 + 重置接口）
**类型：** ⚙️ 调整
**优先级：** P1 —— 「国区不可售」口径混了「锁区」和「下架」，前端要区分展示
**来源**：所有者 2026-12-01「要把不可售和下架区分开」「锁区正常显示，下架的不要」「数据要彻底清洗」

- **判定**：`applySteamDetails` 里官方判定 `not_found` → 查 PICS（`api.steamcmd.net`，backend `steamcmd`）——有数据 = `delisted`（补封面），无数据 = `removed`；PICS 失败保守保留 `not_found`。
- **清洗入口**：`POST /api/admin/games/reset-status`（默认 `not_found` + `region_locked`）→ `steam_status=null, steam_checked_at=null` → 定时任务按新口径重判（4,613 款，一轮几分钟）。
- **前端**：后台状态标签加「已下架 / 已消失」；**前端过滤留到 v2.33.14**（清洗完成、核对无误后再上，避免误伤）。
- **测试**：`admin-games.test.js` 11/11（含下架判定 + 重置接口两条）；`steam-status.test.js` 17/17。
- **验证**：PICS 抽样 6/6 覆盖；build ✓、scan 干净。


## GP. 已实现待发版（⚙️ 调整）：待回填去掉「无报价」+ 前台不显示下架

**状态：** 已实现待发版（2026-12-02）
**类型：** ⚙️ 调整
**优先级：** P1 —— 批量同步补完简介/封面后待回填不降，用户实际反馈
**来源**：所有者 2026-12-02「批量同步之后，提示同步成功，但是待回填总数没有减」→ 决策 A

- **待回填口径**：`backfillCandidateWhere` 去掉「无报价」（`not exists(offers)`）——只算「缺描述 / 有价缺图」；`excludeStates` 加 `delisted`/`removed`。
- **前台过滤**：`gameSearch` 排除 `delisted`/`removed`（锁区保留）。
- **测试**：`backfill.test.js` 新增口径锁 9/9；`api.test.js` 41/41；build ✓、scan 干净。
- **注**：需配合 v2.33.13 的「重置 not_found/region_locked → 定时任务重判」完成数据清洗后再观察数字。


## GQ. 已实现待发版（⚙️ 调整）：游戏目录分页提速 + 所有子步骤可「立即运行」

**状态：** 已实现待发版（2026-12-02）
**类型：** ⚙️ 调整
**优先级：** P1 —— 分页条数越多越慢（所有者实测）；分级回填等子步骤没有立即运行入口
**来源**：所有者 2026-12-02「切换分页条数越多越慢」+「这个后面怎么没有立即执行」

- **分页提速**：`listAdminGames` 的 5 个关联子查询 → 两段查询（页 id + 批量 GROUP BY 聚合）；`/api/admin/games` 加 `api.admin_games` 耗时日志。
- **立即运行通用化**：`POST /api/admin/sync/run-step`（按 jobsFromEnv 校验 + 默认参数）；前端 `RUNNABLE_STEP_MODES` 扩为全量调度任务（排除手动任务 catalog/logs/report/steam-claim）。
- **测试**：`admin-games.test.js` 13/13（新增 run-step 与两段查询两条静态锁）；`api.test.js` 41/41。


## GR. 已实现待发版（✨ 功能）：运行中任务日志弹窗 + 价格变化档位

**状态：** 已实现待发版（2026-12-02）
**类型：** ✨ 功能
**来源**：所有者 2026-12-02「运行中想点任务名看实时日志」+「价格变化做史低/平史低/超史低档位」

- **日志弹窗**：scheduler 子进程输出落 `data/logs/job-<name>.log`（每轮截断）；`GET /api/admin/sync/job-log` 读文件尾；前端点「运行中」卡的任务名 → 弹窗 2 秒轮询。
- **价格档位**：`topDrops/topRises` 加 `hist_low`（`daily_prices` 日聚合 min，排除当天）；前端 `priceTierOf` 判「超史低」（<）/「平史低」（=）并渲染徽标。
- **测试**：`admin-games.test.js` 15/15（新增日志弹窗 + 价格档位两条）。


## GS. 待排查（🐞 缺陷）：后台操作后列表/统计不刷新——全量排查清单（客户端执行）

**状态：** 待排查（2026-12-07，所有者：先记录，后续由客户端会话执行修复）
**类型：** 🐞 缺陷
**优先级：** P1（所有者实测：游戏目录点「分享」后「分享」列数字不更新；要求排查**所有**页面按钮事件）
**来源**：所有者 2026-12-07「列表上操作结束之后，列表数据不会刷新，与库里数据缺少及时响应」「排查现在所有的页面按钮事件，是否都有这个问题，这个你先记录一下，后续我要用客户端来做这个事情」
**规格**：[AUDIT-REFRESH-2026-12-07.md](AUDIT-REFRESH-2026-12-07.md)

- **已修（v2.34.4，HO）**：「分享链接」页「未知模块」（`nativeSections` 漏 `shares`）+ `copyGameShareLink` 漏 `refreshGames()`。
- **已核实安全**：游戏目录同步/编辑保存/禁用/删除/批量/合并、分享链接失效、访问记录处置、备份增删（审计文档 A 节）；合理不刷新项见 B 节。
- **待验证 18 项（C 节）+ 后端缓存候选 8 项（D 节）**：同步任务卡/停止/熔断、回收站、站点通知、全站愿望单/到价提醒、访问白名单/封设备/临时封禁、申诉处理、对齐审核、图片覆盖、用户管理、登录会话、设置保存（/api/site 60s 缓存）、前台标记、App 版本同步、异步任务轮询。
- **修复规范**：审计文档第三节——写操作成功后 `await refreshXxx()` + 后端 `invalidate*()`（游戏域必须 `invalidateAdminGamesCache()` + `invalidateListCache()`）+ 静态测试 + 回归验收。
