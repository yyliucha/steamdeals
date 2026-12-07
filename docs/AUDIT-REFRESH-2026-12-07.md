# 后台「操作后数据不刷新」全量排查清单（2026-12-07）

> **用途**：所有者要求「排查所有页面按钮事件是否有『操作后列表/统计不刷新、与库数据不同步』问题」，先记录成清单，**后续由客户端会话按本清单执行修复与验证**。
> **本批已修**：v2.34.4（HO）——①「分享链接」页显示「未知模块」（`nativeSections` 漏 `shares`）；②创建分享链接后「分享」列数字不刷新（`copyGameShareLink` 漏 `refreshGames()`）。
> **状态词**：✅ 已核实安全 / ⚠️ 待人工验证 / 🐞 确认缺口。

---

## 一、排查方法与判定标准

**判定标准（必须遵守，避免过度修复）**：一次写操作后，如果它**改变了用户当前屏幕上看到的列表行、计数、统计卡或状态标记**，就必须在操作成功后重新获取（前端 `refreshXxx()` 或响应回写本地状态）；纯单对象表单（设置/资料）、认证跳转（登录/退出/改密）、本地偏好（主题/标记）不需要刷新。

**前端扫描方式**（可复现）：

```powershell
# 1) 列出所有含写请求的函数（POST/PUT/DELETE）
#    在 frontend/src 下扫描 method:'POST' / json('POST') 等，回溯所在函数
# 2) 对每个函数提取函数体，检查是否有刷新调用：
#    refresh* / reload* / load*() / fetch*() / 响应回写（x.value = d.xxx）/ emit('created')
```

**后端扫描方式**：

```powershell
# 列出 src 下所有 req.method === 'POST'/'PUT'/'DELETE' 分支，
# 检查其函数体内是否调用了对应缓存失效：
#   invalidateAdminGamesCache()  → 后台游戏目录列表（GET /api/admin/games）
#   invalidateListCache()        → 前台列表（DX 批 45s 缓存）
#   invalidateSiteCache()        → /api/site（60s 缓存）
```

**三层缓存必须同时考虑**（否则「刷新」也拿旧数据）：

| 层 | 载体 | 失效方式 |
|---|---|---|
| 前端 | `Home.vue` searchCache（45s）、各页 `loading` 状态 | 操作后 `refreshXxx()` / `invalidateSearchCache()` |
| 后端进程 | `adminGamesCache`（后台列表）、`listCache`（前台列表）、`siteCache`（/api/site 60s）、图片负缓存 | 写路由内调对应 `invalidate*()` |
| 数据库 | — | 无需处理 |

---

## 二、本轮已核实的结论

### A. ✅ 已核实「操作后既有前端刷新、也有后端缓存失效」（无问题）

| 页面 | 按钮/操作 | 接口 | 前端刷新 | 后端失效 |
|---|---|---|---|---|
| 游戏目录 | 同步（单条） | `POST /api/admin/games/:appid/sync` | `refreshGames()`（AdminModules:368） | `invalidateAdminGamesCache`（admin-games.js:173） |
| 游戏目录 | 编辑保存 | `POST /api/games/:appid/description` + `/blocked` | `saveGame` 内 `refreshGames()` | games.js:450/434 |
| 游戏目录 | 禁用/启用 | `POST /api/games/:appid/blocked` | `toggleGame` 内 `refreshGames()` | games.js:434 |
| 游戏目录 | 删除（回收站） | `POST /api/games/:appid/deleted` | `deleteGame` 内 `refreshGames()` | games.js:421 |
| 游戏目录 | 批量操作 | `POST /api/admin/bulk` 等 | `runBulk(..., {refresh:refreshGames})` | admin-users.js:882 |
| 游戏目录 | 合并 | `POST /api/admin/games/merge` | `loadGames(1)` | admin-games.js:191 |
| 游戏目录 | **创建分享链接** | `POST /api/share/game/:appid` | `refreshGames()`（v2.34.4 修复） | 列表取 count 实时查询，无需失效 |
| 分享链接页 | 立即失效 | `POST /api/admin/shares/:id/revoke` | `revoke()` 内 `await load()`（ShareLinksPanel） | 同上（详情访问实时校验） |
| 访问记录 | 处置/封设备/撤销 | `/api/admin/reviews/act`、`/api/admin/bulk` | `afterDispose()`：本地过滤行 + `loadOverview()` 对齐计数 | 访问统计无进程缓存 |
| 回收站 | 恢复/彻底删除 | `/api/admin/games/deleted` 等 | 后端返回后刷新回收站列表 | 同 games 域 |

### B. ✅ 已核实「合理不需要刷新」（不是缺陷，客户端不需要动）

| 位置 | 函数 | 原因 |
|---|---|---|
| UserCreateDrawer | `submit()` | 成功后 `emit('created')`，由用户管理页接收并刷新列表 |
| AdminModules | `probeProxies()` | 探测结果由响应直接写回 `proxyHealth`（本身就是最新数据） |
| AdminModules | `restoreField()` | 响应整份 schema 由 `applySettingsSchema()` 回写（值/来源/修订号一起刷新） |
| AdminModules | `createBackupNow()` / `removeBackup()` | 响应携带最新 `backups` 列表并写回 |
| AdminModules | `submitGameSave()` | 自身不刷新，但唯一调用方 `saveGame()` 有 `refreshGames()` |
| VisitorsReview | `actRow()` / `banDeviceRow()` | 见 A（afterDispose） |
| ChangePasswordPage | `revokeOthers()` | 改密页无会话列表（会话列表在个人资料页） |
| Home / UserSections | `markAllRead()` / `markNoticesRead()` | 已读状态与计数是本地 ref/computed，操作后立即变 |
| Home | `persistTheme()` / `savePrefs()` / `saveWatch()`（列表内嵌） | 本地偏好/单条状态，随行内 ref 更新 |
| 认证类 | `onSubmit`（登录）/ `doLogout` / `doSwitchAccount` / `requestEmailCode` / `requestCode` / `sendEmailCode` / `confirmEmailChange` | 成功即跳转或倒计时，无列表语义 |

### C. ⚠️ 待人工验证清单（**客户端会话执行**；逐条在浏览器操作后观察「不手动刷新时列表/数字是否立即变化」）

> 验证手法：打开对应页面 → 执行操作 → **不点刷新** → 观察目标列表/统计卡；再看 Network 里操作后是否发起了新的 GET（有则不刷新是渲染问题，无则是代码缺口）。

| # | 页面 | 操作 | 需要观察的对象 | 可疑点 |
|---|---|---|---|---|
| C1 | 同步与回填 | 「立即运行」子任务 / 整组 / 手动任务 | 任务表格「上次运行/下次运行/状态/耗时」、顶部「运行中/需要关注/待补队列」卡 | `useSyncAdmin.js` 的 `runStep/runGroup/runManual/runFreshness/syncAppNow/stopCurrent/resetCircuit` 是否在结束后重拉任务表与统计 |
| C2 | 同步与回填 | 「停止」「重置熔断」 | 运行中任务状态 | 停止后轮询是否恢复/表格状态是否变 |
| C3 | 回收站 | 恢复 / 彻底删除 | 回收站列表 + 左侧「已删除」计数 | `AdminExtras.vue` 的 recycle 段操作后是否重拉 |
| C4 | 站点通知 | 新建/编辑/删除/置顶 | 通知列表 + 前台未读角标 | `loadAnnouncements()` 是否被调用；**前台 45s 列表缓存**是否失效（listCache） |
| C5 | 愿望单（全站） | 删除单条 / 批量删除 | 愿望单列表 + 统计 | `removeAdminWatch`/`batchDeleteWatches` 后是否重拉 |
| C6 | 到价提醒（全站） | 迁移（submitWatchMigrate）/ 推送（submitWatchPush） | 提醒列表 + 推送状态 | 推送是异步任务，成功后状态列是否更新 |
| C7 | 访问记录 | 白名单增/删、封设备/解封、临时封禁 | 白名单表、设备表、待审队列、顶部计数 | `VisitorsWhitelist` / `VisitorsBanDevice` / `VisitorsBanTemp` 的增删后是否重拉 |
| C8 | 申诉管理 | 提交处理结果 | 申诉列表状态、待处理数 | `AppealsAdmin.submitResolve` 后是否重拉 |
| C9 | 对齐审核（同步页折叠面板） | 确认 / 忽略 / 恢复、批量确认 | 对齐列表、待办组数（`alignSummary`）、侧栏「对齐审核 待办N组」 | `AlignAdmin` 的 `submitConfirm/submitBatchConfirm/submitBatchIgnore/ignoreGroup/pickGame/restoreIgnored` 后是否重拉 summary |
| C10 | 同步与回填 | 图片覆盖：清除缺图缓存 / 重同步缺图 | 图片覆盖看板数字与缺图列表 | `resetImageMiss`/`runImagesBackfill` 后是否重拉 `loadCoverage()`/`loadStats()` |
| C11 | 同步与回填 | 立即备份 / 删除备份 | 备份列表 | 已由响应回写 ✅，但要确认后端 `backups` 字段始终返回全量 |
| C12 | 用户管理 | 创建/删除/改角色/重置密码/解绑 | 用户列表与总数 | `UserCreateDrawer` 的 `emit('created')` 是否被父组件正确消费 |
| C13 | 个人资料 | 登录会话：撤销单个 / 全部、退出其它设备 | 会话列表 | `ProfilePage` 会话段操作后是否重拉 sessions |
| C14 | 设置页（系统设置） | 保存单项设置（非 SMTP） | 保存后立即刷新 `/api/site` 相关展示（站点名/adultDisplay） | `/api/site` 有 60s 缓存；注释称 afterHydrate 会失效，**需实测保存后是否立即生效** |
| C15 | 设置页 | 保存 SMTP、测试邮件 | 设置值/来源、发送状态 | SMTP 保存已 `invalidateSiteCache()`（admin-settings.js:137）✅，测试邮件只看提示 |
| C16 | 前台首页 | 标记感兴趣/不感兴趣、愿望单加/删、到价提醒设/撤 | 列表行状态、tab 计数 | 单行 ref 更新 ✅，但**列表缓存（45s）**是否导致重进页面后看到旧状态 |
| C17 | App 版本同步 | 「立即同步」 | App 版本卡（版本号/状态/错误） | `admin-sync` 的 app-sync 是否在完成后更新卡片（可能是异步任务，需要轮询） |
| C18 | 图片/版本等异步任务 | 任何「立即运行」类按钮 | 页面顶部「运行中」指示、任务最后运行时间 | 异步任务结束前端无感知（需轮询或 SSE）——**最大一类共性风险** |

### D. ⚠️ 后端缓存缺口候选（配合 C 项验证）

| # | 域 | 写路由 | 现状 | 需确认 |
|---|---|---|---|---|
| D1 | 站点设置 | 系统设置保存（settings 路由） | 注释称 `afterHydrate` 会失效 `siteCache`，本文件未直接出现 `invalidateSiteCache` 调用 | 保存后 `/api/site` 是否立刻反映新值（C14） |
| D2 | 站点通知 | `POST/PUT/DELETE /api/admin/announcements` | 未见 `invalidateListCache` | 前台通知缓存是否包含公告（45s 内是否看到旧公告） |
| D3 | 愿望单/提醒 | `/api/admin/watchlist*` | 无进程缓存（每次查库） | 前端刷新即可（C5/C6） |
| D4 | 访问记录 | `/api/admin/blacklist|whitelist|devices|reviews` | 无进程缓存 | 前端刷新即可（C7） |
| D5 | 对齐审核 | `/api/admin/align/*` | 无进程缓存 | 前端刷新即可（C9） |
| D6 | 图片统计 | `/api/admin/images/reset-miss` | 清负缓存（内存）+ 可能清 DB 记录 | 统计卡数字来源是否随之变（C10） |
| D7 | 用户管理 | `/api/admin/users`（创建/删除/改角色） | 未见失效用户相关缓存（若有用户计数缓存需补） | 是否存在用户计数缓存 |
| D8 | App 版本 | `/api/admin/app-sync` | 未见失效 app 版本缓存 | `adminGameStats`/版本卡数字是否即时 |

---

## 三、修复规范（客户端执行时照做）

1. **统一模式**：写操作成功后 `await refreshXxx()`（或响应回写本地列表），**并且**在后端对应写路由内调用 `invalidate*()`（游戏域必须 `invalidateAdminGamesCache()` + `invalidateListCache()`）。
2. **单条操作**用「响应回写本地行」优先（避免整表重拉闪烁）；**批量/删除**用整表重拉。
3. **异步任务**（同步/回填/备份/图片回填/推送）前端无法感知完成：要么轮询到任务结束再刷新，要么在任务卡片上提供「刷新」并让轮询兜底（推荐前者）。
4. **每个修复都必须加静态测试**（仿 `test/admin-console-ia.test.js:618` 的写法）：
   ```js
   const fn = src.slice(src.indexOf('async function xxx'));
   assert.match(fn.slice(0, 3000), /await refreshGames\(\)/, '操作后刷新列表');
   ```
5. **回归验收（必做）**：操作后不手动刷新，列表/数字立即变化；Network 里能看到操作后的新 GET；后端日志无 5xx。

## 四、本轮自动化扫描原始数据（供复核）

- 前端：`frontend/src` 下含写请求的函数共 **~100 处**；自动判「函数体内无刷新关键词」**23 处** → 人工核实后 **0 处真缺口**（1 处已修复：`copyGameShareLink`），其余为 A/B 类。
- 后端：`src` 下写路由 **105 个**，其中 **77 个** 40 行内未见 `invalidate*` 调用 —— 已按 C/D 分类，绝大多数为「不涉及列表缓存」的域（认证/设置/申诉/偏好）。**不能只看这个数字**，必须以 C 项人工验证为准。

## 五、给客户端会话的开工步骤

1. 读本文件第二节 C（18 项）与 D（8 项）；
2. 逐项在浏览器复现（不刷新看变化 + 看 Network）；
3. 把确认缺口按第三节规范修复，每条补静态测试；
4. 修完发版并在本节记录「C# → 已修复 v2.3x.y」。
