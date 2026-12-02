// 2026-12-02（所有者要求「点击运行中任务看实时日志」）：任务运行日志的路径契约。
// scheduler 子进程输出写进 data/logs/job-<name>.log，app 的 /api/admin/sync/job-log 读同一个文件
// （两个容器共享 data 挂载）。抽成独立模块避免 app 侧 import scheduler.js（后者带 main 副作用）。
import { join } from 'node:path';

/** 任务运行日志文件路径；name 里的非安全字符替换为下划线。 */
export function jobLogPath(name) {
  return join(process.env.JOB_LOG_DIR ?? 'data/logs', `job-${String(name).replace(/[^\w.-]/g, '_')}.log`);
}
