---
name: steamdeals-app-build
description: SteamDeals App（F:\dsh\steamdeals-app，yyliucha/steamdeals-app）的发版技能：收到所有者「发 app-vX.Y.Z」指令后加载执行——版本号必须单调递增（versionCode = major*10000+minor*100+patch，覆盖安装不倒退）、构建 APK（gradlew assembleRelease，同 keystore 签名，密钥不入库）、生成 latest.json 作为 Release 资产（CJ 契约：versionCode 无法从 tag 推算，站点 app-release-sync 从资产读）、打 annotated tag 推 tag、建 GitHub Release（APK/sha256/latest.json 三资产）、**双上传到腾讯云 COS（FK 批：站点换源后从 COS 同步，GitHub 保留为备用）**、验证站点 /api/app/latest 返回新版本、模拟器覆盖安装自测、按 §6 汇报；不擅自发版、不碰服务器；与 steamdeals-build 联动（双仓库条目站点构建时同步发 App）。
---

# App 发版（SteamDeals / steamdeals-app）

> **路径基准**：App 仓库 `F:\dsh\steamdeals-app`（origin = github.com/yyliucha/steamdeals-app，公开）；站点仓库 `F:\dsh\gameprice`。
> **技能维护**：本文件随站点仓库提交；改动后执行 `pwsh F:\dsh\gameprice-skills\sync.ps1` 同步镜像仓库
> （junction 与「不维护第二份副本」的完整说明见 `steamdeals-requirements` SKILL.md 头部）。
>
> **分工**：站点发版用 `steamdeals-build`；**本技能只负责 App 仓库的 tag / Release / 站点同步验证**。
> 提交身份一律 `yyliucha <jacksunyx@outlook.com>`（见 `F:\dsh\git-identity-map.md`）。

> **发版两条腿（2026-11-30 事故后硬规则）**：GitHub Release **和** put-app 上传**两边都要做**——只发 Release，线上 `data/app` 可能还是旧文件；只走 put-app，`app-release-sync` 会每 15 分钟用 GitHub 的旧版覆盖它。
>
> **上传安装包（2026-11-27 起，推荐）**：服务器装好 `put-app` 通道后，用
> `bash scripts/upload-app.sh <apk> frontend/public/app/latest.json` 把 APK 与 latest.json 直接传到站点
> `/app/data/app`，**无需重建站点镜像**（通道说明见 `steamdeals-release` §2.5）。

## 0. 触发与前置

- **触发词**：所有者说「**发 app-vX.Y.Z**」（或「发 App」= 用当前 main 的版本号自动发）。
  只有明确收到该指令才动手——日常开发只提交推 main，不建 Release。
  （**2026-11-27 区分**：站点构建已改为「`质检通过` 即可由开发/监工自动触发」，但 **App 构建仍需所有者点名**——
  App `versionCode` 与站点版本不同步，且 App 依赖站点先发布。）
- **前置**：App 仓库 main 已含本批全部 App 改动并推送；版本号已按 §1 递增（`app/build.gradle.kts`）。
- 与 `steamdeals-build` 联动：站点构建会话发现本批条目标注「**涉及 App 仓库**：是」时，
  会**同步调用本技能**发对应 App 版本（见站点 build 技能 §3.8）。

## 1. 版本号规则（必须单调递增）

- `app/build.gradle.kts`：`versionCode = major*10000 + minor*100 + patch`、`versionName = "X.Y.Z"`。
- **覆盖安装约束**：新 versionCode 必须 > 已发布 tag 对应 versionCode（旧 TWA 21800、app-v2.19.0 = 21900、
  app-v2.20.0 = 22000 …），永不倒退、永不重复。
- tag 命名 `app-vX.Y.Z`（与站点 `vX.Y.Z` 区分；只打 annotated tag）。
- 「发 App」自动推算：直接发当前 main 里的 versionCode/versionName（发版前核对它大于已发布 tag 的 versionCode）。

## 2. 联动规则（与 steamdeals-build / steamdeals-dev）
- **依赖站点 API 的发布顺序（2026-11-25 所有者要求）**：App 构建前必须确认「App 依赖的站点接口/字段已在生产可用」；
  若站点版本尚未发布 → **先通知/等待站点发版**，再发 App；严禁 App 先于站点发布。
- App 与站点同批需求的联调版本号记录在 latest.json/发布说明（如依赖站点 v2.30.0）。


- **双仓库条目**：TODO 条目带「**涉及 App 仓库**：是」的（如 CX/DA/CZ/DC），站点构建时本技能被同步调用，
  两版一起汇报（站点 vX.Y.Z + app-vX.Y.Z）。
- **依赖顺序**：App 依赖站点新接口的（如 DA 的 `/api/games` 筛选参数）→ 先发站点版并部署，再发 App；
  App 不依赖站点的（如 DC 纯 App 端）→ 可独立发。
- **dev 侧**：双仓库条目完工时，dev 汇报必须注明「站点提交 <哈希> + App 提交 <哈希>；构建需双发」。

## 3. 发版流程（按序）

1. **环境**：`cd F:\dsh\steamdeals-app` → `git -c http.sslBackend=openssl pull --rebase origin main`；
   确认 JDK 17 + Android SDK（`F:\Android\sdk`）可用、keystore 路径与 App 仓库构建脚本一致（密钥不入库）。
2. **构建**：`.\gradlew.bat assembleRelease`（同 keystore 签名；产物 `app/build/outputs/apk/release/app-release.apk`）。
3. **产物**：计算 APK 的 SHA-256（`Get-FileHash -Algorithm SHA256`）。
4. **latest.json**（**必须作为 Release 资产**，CJ 契约：versionCode 无法从 tag 推算）：
   `{ version, versionCode, minVersionCode, notes[], size, sha256, releasedAt }`——`minVersionCode` 保持 21600 不变，
   notes 写清本批 App 改动。
5. **打 tag 推 tag**：`git tag -a app-vX.Y.Z -m "SteamDeals App vX.Y.Z：<摘要>"` → 推送。
6. **建 Release**：`gh release create app-vX.Y.Z <apk> <sha256 文件> <latest.json> --title "SteamDeals App X.Y.Z" --notes "<摘要>"`；
   三资产缺一不可（站点 `app-release-sync` 从 Release 资产读 versionCode 与下载链接）。

7.1 **三资产自托管分发（默认方案，2026-11-25 所有者定）**：App 安装包**不走 COS/GitHub 直连**，由站点自己托管。
   **发版时必须完成（强制，缺一即未发完）**：
   ① **更新 `latest.json`**（根目录，本次 v2.25.1 漏更的教训）：`version`=x.y.z、`versionCode`=x.yy.zz、
      `minVersionCode` 不变、`sha256`（apk 的 SHA256 小写）、`size`（字节）、`notes`（本批 App 改动）、
      `releasedAt`、`apkPath`=`/app/steamdeals-<x.y.z>.apk`；并与 `.apk.sha256` 文件保持一致；
   ② 产物三件套放 App 仓库根目录：`steamdeals-<x.y.z>.apk`、`steamdeals-<x.y.z>.apk.sha256`、`latest.json`；
   ③ **分发清单**（发版汇报里给出绝对路径 + 目标目录）：所有者把三件套上传到站点服务器
      `/home/ubuntu/steamdeals/data/app/`（scp/WinSCP 均可）；站点直接服务 `/api/app/latest` 与 `/app/dl/<apk>`；
   ④ 上传后验证：`curl -s https://sd.yyliucha.cn/api/app/latest` 返回新 versionCode；`curl -sI .../app/dl/<apk>` 200。
   **GitHub Release 照建**（备用通道/审计用）；**COS 上传为可选**（仅当所有者明确要切换 cos 源时才执行，见 §7 模板）。

7. （可选）**COS 上传（FK 批，docs/APP-SYNC-COS.md）**——仅当所有者要求切换 cos 源时执行：站点服务器直连 GitHub 资产会被中断（curl 56），生产同步源
   已可切到腾讯云 COS——GitHub Release 照建（备用通道），**同一套三资产必须同步上传 COS**，否则切源后站点
   拉不到新版。凭证只配在所有者本机（coscli 配置文件），**不入库、不写明文到命令/日志**：

   ```powershell
   # 一次性配置（所有者本机执行；SecretId/SecretKey 由所有者提供，不提交到仓库）
   coscli config add -b <bucket> -r <region> -i <SecretId> -k <SecretKey>

   # 桶目录必须与站点设置 network.appSyncCosBase 完全对应：
   #   https://<bucket>.cos.<region>.myqcloud.com/steamdeals-app   →  cos://<bucket>/steamdeals-app
   $COS = 'cos://<bucket>/steamdeals-app'
   # 顺序不可反：先传 APK + sha256，最后传 latest.json——latest.json 一上线站点就会去拉同名 APK
   coscli cp .\steamdeals-X.Y.Z.apk        "$COS/steamdeals-X.Y.Z.apk"
   coscli cp .\steamdeals-X.Y.Z.apk.sha256 "$COS/steamdeals-X.Y.Z.apk.sha256"
   coscli cp .\latest.json                 "$COS/latest.json"
   ```

   - 前置：COS 桶/目录为**公有读私有写**（站点 `source=cos` 匿名 GET latest.json/APK；不要发临时签名 URL）；
   - 上传后本机只读核对：`curl.exe -s "https://<bucket>.cos.<region>.myqcloud.com/steamdeals-app/latest.json"`
     —— 返回的 `version`/`versionCode` 必须与本次 APK 一致；
   - 没配 coscli / 拿不到密钥时**不得跳过**：在汇报里写「COS 上传未做（原因）」，并提示所有者补传或改用
     `source=github` + 代理（站点 EK 批 `network.appSyncProxy`）。
8. **站点同步验证（DR 批：发版后即刻可更新，docs/APP-INSTANT-UPDATE.md §3.3）**：Release 建好后
   **提示所有者**「打开后台 → 游戏管理 → 同步与回填 → App 版本卡点『立即同步』」——点完数十秒内
   手机打开 App（或「我的 → 检查更新」）即可看到更新提示；不点则 15 分钟自动同步（站点
   `app.syncIntervalMin` 默认 15 分钟）+ 手机 1h 节流兜底。也可站点仓库 `node src/cli.js app-sync --force`；
   然后在汇报里给出本机只读核对命令：`curl -s https://sd.yyliucha.cn/api/app/latest`
   （或本地起站点 `GET /api/app/latest`），确认返回新 versionCode。
9. **自测**：模拟器（steamdeals35）安装新 APK 覆盖安装成功、版本号显示正确。

## 4. 验证与验收

- tag 已推送且指向本次构建提交；Release 含 **APK / sha256 / latest.json 三资产**；
- **COS 目录同名三资产齐全且 latest.json 的 version 指向本次 APK**（`curl` 只读核对；桶为公有读）；
- latest.json 的 versionCode/version/minVersionCode 与 APK 一致；
- 站点 `/api/app/latest`（app-sync 后）返回新 versionCode；`/app/dl/<file>` 可下载；
- 模拟器覆盖安装 + 启动正常；旧版本下次检查会看到更新提示（minVersionCode 逻辑由 App 内置）。

## 5. 纪律

- 只收指令才发；不碰服务器/生产数据（部署由部署人员执行）；身份 yyliucha；Release 资产齐全才算发完；
- COS 上传凭证只存在所有者本机 coscli 配置里——命令模板只写 `<bucket>/<region>` 占位，**禁止把 SecretId/SecretKey
  写进仓库、README、报告或提交信息**。

## 6. 汇报格式

```
📦 App 版本：app-vX.Y.Z（versionCode NNNNN；站点联动版本 vX.Y.Z 如有）
🔖 tag：app-vX.Y.Z 已推送（<短哈希>）；Release 已建，三资产齐全
📤 分发：三件套路径已给出（所有者上传 data/app/）／已上传并验证（/api/app/latest + /app/dl 200）
✅ 验证：模拟器覆盖安装 OK；站点 /api/app/latest = 新 versionCode（后台「立即同步」后）
🔎 核对：curl -s https://sd.yyliucha.cn/api/app/latest（本机只读，发版后即刻可更新）
🖥 服务器：站点版本待部署（如本批依赖站点接口）
⚠️ 未纳入：<App 仓库未推送的提交 / 未发原因>
```
