# 踩坑库（PITFALLS）

> 只记**本项目真实踩过**的坑。动手前的触发场景先扫一眼，撞上了按「修法」做，修完按「验证」确认。
> 新增条目：编号顺延 `P-NN`，五栏必填（触发 / 症状 / 根因 / 修法 / 验证），关联到 [HANDOVER.md](HANDOVER.md) 的约束编号。

---

### P-01 UA 带自定义后缀 → Steam 搜索接口 403

- **触发**：改 `src/http.js` 的 `USER_AGENT`，或给它加任何标识性后缀（如 `steamdeals/0.2 (personal use)`）
- **症状**：`discovery.search status=403 {"success":false,"error":"access denied"}`；**同一 IP 下 `appdetails` 却 200**
- **根因**：`store.steampowered.com/api/search/results` 只认浏览器 UA，自定义后缀 = 自曝爬虫；`appdetails` 对 UA 不敏感
- **修法**：`USER_AGENT` 用纯浏览器 UA（`Mozilla/5.0 ... Chrome/124.0 Safari/537.36`），不带项目标识
- **验证**：容器内 undici + 代理请求 `search/results` → 200；`storesearch` / HTML `search/results` / `appdetails` 三个端点都能通
- **关联**：—

### P-02 App 发版必须「两条腿」（GitHub Release + put-app）

- **触发**：只发 GitHub Release（不传 put-app），或只走 put-app（不发 Release）
- **症状**：① 只发 Release → 线上 `data/app/latest.json` 可能还是旧文件；② 只走 put-app → `app-release-sync` 每 15 分钟用 GitHub 的 `latest.json` **覆盖回退**；③ 传完报 `latest_download`（rename 失败）
- **根因**：`app-release-sync` 从 GitHub 最新 Release 拉 `latest.json` 覆盖本地；而 put-app 传的文件属主是 `deploy`，容器内进程写不进 → `renameSync` 失败
- **修法**：① **两边都做**（Release 资产名必须精确 `latest.json`，不能用 `latest-x.y.z.json`）；② `data/app` 目录对容器可写（`chmod 777` 或同属主）
- **验证**：`/api/app/latest` 的 `version` 与 GitHub 最新 Release 一致；`app-release-sync` 日志出现 `same_version` 或 `synced`
- **关联**：—

### P-03 状态/口径变更 = 四步同行

- **触发**：改 `steam_status` 的判定/枚举（如加 `delisted`/`removed`）、改统计口径（如「待回填」的 `fills`）
- **症状**：① 改完数字不对；② 旧数据卡在旧状态，定时任务永远不重判（如 `not_found` 不会自己变 `ok`）；③ 后端改了但前端还显示不该显示的
- **根因**：只改了判定代码，没清洗存量、没改展示层；定时任务的候选是 `steam_status is null` 或特定态，**已有状态不会被重新判定**
- **修法**：四步缺一不可——① 判定代码 ② **存量清洗**（`POST /api/admin/games/reset-status` 重置为未探测）③ 展示层过滤（前台/后台口径分开）④ 清洗后**核对数字**
- **验证**：重置接口 `reset` 数符合预期；定时任务一轮内产出新状态；「更多指标」分布合理（`delisted` 接近报错的那批）
- **关联**：HANDOVER 约束 C4

### P-04 改实现必须同步改测试断言（否则 CI 红）

- **触发**：改枚举值、状态字符串、函数签名、SQL 片段、**前端调用路径（接口地址）**、**查询次数（拆两段查询）**
- **症状**：CI `npm test` 红；本地可能没发现（只跑了改动相关的测试文件，没跑 `scheduler` / `backfill` / `api` 这条链）
- **根因**：断言里写死了旧值（如 `not in ('free','coming_soon','region_locked','not_found')`）；CI 跑全量主链
- **修法**：改完 `grep -r "旧值|旧路径|counters\." test/` 把所有断言同步更新；**推送前跑改动相关的全部测试文件**（2026-12-02 一天内三次 CI 红都栽在这：`scheduler` 状态断言 / `source-sync` 路径断言 / `admin-cache` 查询次数断言）
- **验证**：本地这 4 个文件全绿后再 tag；CI 双绿
- **关联**：—

### P-05 put-app 的传输/挂载三坑

- **触发**：首次安装 put-app、或传完文件后 `app-release-sync` 失败
- **症状**：① 上传卡住（SSH 管道悬挂）；② `Permission denied (publickey)`；③ `mv: cannot stat ... Permission denied`
- **根因**：① `put-app.sh` 文件名校验失败时不读 stdin → 管道悬挂；② `ssh-keygen -N '""'` 让私钥真带密码 `""`（应 `-N ''`）；③ `/home/ubuntu` 是 750，`deploy` 无法穿越 → 需 `chmod o+x` 或 ACL
- **修法**：① 验证时用 `</dev/null`；② 生成 key 用 `-N ''`；③ `chmod o+x /home/ubuntu /home/ubuntu/steamdeals /home/ubuntu/steamdeals/data` + `chown -R deploy:deploy data/app`
- **验证**：`ssh -i <key> deploy@... "put-app test.apk"` 返回 `invalid filename`（通道通）；上传后 `/api/app/latest` 能读到新版本
- **关联**：P-02

### P-06 同版本 `deploy-scheduler` 不重建容器（内存态不清）

- **触发**：想清调度器内存态（熔断状态、缓存），用同版本 `deploy-scheduler vX.Y.Z`
- **症状**：容器显示 `Running`（没重建），熔断/缓存还在；「重置熔断」按钮对调度器无效（请求打到 app 容器）
- **根因**：`docker compose up -d` 发现镜像没变 → 不动容器；熔断状态在 scheduler 进程内存里，app 容器看不到
- **修法**：制造版本变化（先退一版再升回）强制 `Recreated`；或服务器上 `docker compose restart steamdeals-scheduler`（需 root）
- **验证**：`status` 里容器状态带 `Recreated` 或 `Up N seconds`（新启动）
- **关联**：—

