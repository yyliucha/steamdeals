#!/bin/bash
# SteamDeals「统一运维通道」安装脚本（**服务器上以 root 执行一次**）
#
# 所有者要求（2026-12-09）：把现有 SSH 通道（deploy 白名单 + put-app）**停掉、整合成一把新 key**，
# 一个入口 agent-ops.sh 转发旧命令 + 提供新增只读运维命令。
#
# 行为：
#   1) 自动发现现有 deploy / put-app 的分发脚本路径（从 deploy 的 authorized_keys 解析）；
#   2) 生成 /opt/steamdeals/agent-ops.sh：旧命令**原样转发**到旧脚本（行为不变），
#      新增 ops-log / sched-stop / sched-start / db-audit / sync-progress；
#   3) **备份并替换** /home/deploy/.ssh/authorized_keys：只保留新 key 一行
#      （旧 deploy/put-app key 全部移除，按所有者要求「停掉」）。
#
# 用法（服务器 root 下）：
#   bash install-agent-ops.sh '<新专用公钥>'
# 装好后客户端统一用一把 key：
#   ssh -i ~/.ssh/id_ed25519_agentops deploy@sd.yyliucha.cn "deploy v2.35.0"
#   ssh -i ~/.ssh/id_ed25519_agentops deploy@sd.yyliucha.cn "sync-progress"
set -euo pipefail

PUBKEY="${1:-}"
if [ -z "$PUBKEY" ]; then
  echo "用法: bash install-agent-ops.sh '<新专用 ssh 公钥>'" >&2
  exit 1
fi

AK=/home/deploy/.ssh/authorized_keys
LOG_ROOT="/home/ubuntu"
SVC="steamdeals-scheduler"

# ---- 1. 自动发现现有分发脚本 ----
DEPLOY_SH=""
PUTAPP_SH=""
if [ -f "$AK" ]; then
  while read -r line; do
    path="$(printf '%s' "$line" | sed -n 's/.*command="\([^"]*\)".*/\1/p')"
    [ -z "$path" ] && continue
    case "$path" in
      *put-app.sh) PUTAPP_SH="$path" ;;
      *) DEPLOY_SH="$path" ;;
    esac
  done < "$AK"
fi
if [ -z "$DEPLOY_SH" ]; then
  echo "WARN: 未在 authorized_keys 发现 deploy 分发脚本，旧命令转发将不可用（不影响新增命令）" >&2
fi
[ -n "$PUTAPP_SH" ] || PUTAPP_SH="/opt/steamdeals/put-app.sh"
echo "[1/4] 发现 deploy 脚本: ${DEPLOY_SH:-<无>}；put-app 脚本: $PUTAPP_SH"

# ---- 2. 生成 agent-ops.sh ----
cat > /opt/steamdeals/agent-ops.sh <<EOS
#!/bin/bash
# 由 install-agent-ops.sh 生成；唯一 SSH 入口。
# 旧命令（deploy/deploy-scheduler/rollback/status/version/check/logs/put-app/put-latest）原样转发；
# 新增 ops-log / sched-stop / sched-start / db-audit / sync-progress。
set -u
DEPLOY_SH="${DEPLOY_SH}"
PUTAPP_SH="${PUTAPP_SH}"
LOG_ROOT="$LOG_ROOT"
SVC="$SVC"

CMD="\${SSH_ORIGINAL_COMMAND:-}"
set -- \$CMD
SUB="\${1:-}"
shift || true

case "\$SUB" in
  deploy|deploy-scheduler|rollback|status|version|check|logs)
    if [ -n "\$DEPLOY_SH" ] && [ -x "\$DEPLOY_SH" ]; then
      exec "\$DEPLOY_SH"
    else
      echo "deploy 脚本不可用: \${DEPLOY_SH:-<未发现>}" >&2; exit 2
    fi
    ;;
  put-app|put-latest)
    exec "\$PUTAPP_SH"
    ;;

  ops-log)
    FILE="\${1:-}"
    N="\${2:-30}"
    case "\$FILE" in
      */*|*..*) echo "invalid filename: \${FILE:-<empty>}" >&2; exit 2 ;;
      *.log) ;;
      *) echo "invalid filename: \${FILE:-<empty>}（只允许 *.log）" >&2; exit 2 ;;
    esac
    case "\$N" in
      ''|*[!0-9]*) echo "invalid N: \$N" >&2; exit 2 ;;
    esac
    [ "\$N" -le 2000 ] || N=2000
    if [ -f "\$LOG_ROOT/\$FILE" ]; then
      tail -n "\$N" "\$LOG_ROOT/\$FILE"
    else
      echo "(no such log: \$LOG_ROOT/\$FILE)"
    fi
    ;;

  sched-stop)
    sudo docker stop "\$SVC"
    echo "scheduler stopped"
    ;;

  sched-start)
    sudo docker start "\$SVC"
    echo "scheduler started"
    ;;

  db-audit)
    SQL="\$1"
    [ -n "\$SQL" ] || { echo "usage: db-audit \"<SELECT>\"" >&2; exit 2; }
    T="\$(printf '%s' "\$SQL" | tr 'A-Z' 'a-z')"
    case "\$T" in
      select*|show*|explain*) ;;
      *) echo "denied: 仅允许 SELECT/SHOW/EXPLAIN" >&2; exit 3 ;;
    esac
    for kw in insert update delete drop alter create grant truncate copy into import; do
      if printf '%s' "\$T" | grep -qw "\$kw"; then
        echo "denied: SQL 含写操作关键字 \$(printf '%s' "\$kw" | tr 'a-z' 'A-Z')" >&2
        exit 3
      fi
    done
    sudo docker exec -i steamdeals node -e "const pg=require('pg');(async()=>{const c=new pg.Client({connectionString:process.env.DATABASE_URL});await c.connect();try{const r=await c.query(process.argv[1]);console.log(JSON.stringify(r.rows));}finally{await c.end();}})()" "\$SQL" \
      || echo "query failed"
    ;;

  sync-progress)
    echo "--- full-sync.log 尾部 ---"
    tail -n 15 "\$LOG_ROOT/full-sync.log" 2>/dev/null || echo "(no full-sync.log)"
    echo "--- 回填进度文件 ---"
    DATA_ROOT="\$(sudo docker inspect steamdeals --format '{{range .Mounts}}{{if eq .Destination "/app/data"}}{{.Source}}{{end}}{{end}}' 2>/dev/null || true)"
    if [ -n "\$DATA_ROOT" ] && [ -f "\$DATA_ROOT/backfill-progress.json" ]; then
      head -c 800 "\$DATA_ROOT/backfill-progress.json"; echo
    else
      echo "(no backfill progress file)"
    fi
    ;;

  *)
    echo "unknown: \$SUB" >&2
    echo "支持: deploy / deploy-scheduler / rollback / status / version / check / logs N / put-app / put-latest / ops-log / sched-stop / sched-start / db-audit / sync-progress" >&2
    exit 2
    ;;
esac
EOS
chmod 755 /opt/steamdeals/agent-ops.sh
echo "[2/4] 已生成 /opt/steamdeals/agent-ops.sh"

# ---- 3. 备份并替换 authorized_keys（停掉旧 key，只留新 key）----
mkdir -p /home/deploy/.ssh
[ -f "$AK" ] && cp -a "$AK" "$AK.bak-$(date +%Y%m%d%H%M%S)"
printf 'command="/opt/steamdeals/agent-ops.sh",no-port-forwarding,no-agent-forwarding,no-pty %s  # steamdeals-agent-ops\n' "$PUBKEY" > "$AK"
chown deploy:deploy "$AK"
chmod 600 "$AK"
echo "[3/4] 已替换 authorized_keys（旧 key 已停用，备份在 $AK.bak-*）"

# ---- 4. 自检 ----
echo "[4/4] 自检：命令入口与备份"
ls -l /opt/steamdeals/agent-ops.sh
ls -1 "$AK".bak-* 2>/dev/null | tail -1 || true

echo ""
echo "===== 安装完成 ====="
echo "旧通道已停用；今后统一使用新 key："
echo "  ssh -i ~/.ssh/id_ed25519_agentops deploy@sd.yyliucha.cn \"status\""
echo "  ssh -i ~/.ssh/id_ed25519_agentops deploy@sd.yyliucha.cn \"sync-progress\""
echo "回滚（如需恢复旧 key）：把 $AK.bak-* 覆盖回 $AK"

