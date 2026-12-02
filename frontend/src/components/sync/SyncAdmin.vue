<script setup>
// GA-1（docs/SYNC-PAGE-REDESIGN.md §2.2 / §3）：同步与回填页——页面壳。
//
// 自上而下（与 demo design/sync-page-redesign-2026-11-27.html 一致）：
//   概览 4 卡（SyncKpiBar）
//   任务组表（主区，TaskGroupTable；告警收进表头、手动任务组在末尾）
//   折叠「数据质量」（SyncQualityPanel：分级统计 + 数据时效 + 429 队列）
//   折叠「工具」（SyncToolsPanel：初始化全量同步 + App 版本）
//
// 这一层只做三件事：① 挂载即拉一次 + 8 秒轮询（页面不可见时跳过）；② 概览卡跳转
// （「需要关注」滚到最近失败组并展开、「429 队列 / 今日待补」打开数据质量折叠）；
// ③ 离开页面清瞬态（已提交标记、定时器）。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { useSyncAdmin } from '../../composables/useSyncAdmin.js';
import './sync.css';
import SyncKpiBar from './SyncKpiBar.vue';
import AlignAdmin from '../AlignAdmin.vue';
import TaskGroupTable from './TaskGroupTable.vue';
import TaskGroupNav from './TaskGroupNav.vue';
import SyncFold from './SyncFold.vue';
import SyncQualityPanel from './SyncQualityPanel.vue';
import SyncToolsPanel from './SyncToolsPanel.vue';

const {
  state,
  kpi,
  groups,
  failedGroups,
  qualitySummary,
  toolsSummary,
  refreshAll,
  loadStatus,
  resetSyncUi,
} = useSyncAdmin();

const groupTable = ref(null);
// 2026-12-02（demo v2）：左侧导航选中的组（默认第一个，避免右侧空白）。
const selectedGroup = ref('');
// 2026-12-02（demo v3）：底部三张卡的二级面板 + 关键数字
const qualityDialog = ref(false);
const toolsDialog = ref(false);
const alignDialog = ref(false);
const ratingPending = computed(() => Number(state.gamesStats?.ratingPending) || 0);
const priceStale = computed(() => Number(state.freshness?.prices?.d7) || 0);
const queue429 = computed(() => Number(state.queue429?.count) || 0);
const appVersion = computed(() => state.appCard?.latest?.version || '—');
const appCardError = computed(() => Boolean(state.appCard?.lastError));
const appSyncLabel = computed(() => (state.appCard?.syncing ? '同步中' : appCardError.value ? '同步异常' : '已同步'));
// 数据回来时默认选中第一个组（避免右侧空白）
watch(groups, (list) => { if (!selectedGroup.value && list?.length) selectedGroup.value = list[0].name; }, { immediate: true });
const qualityFold = ref(null);
const toolsFold = ref(null);

/** 概览卡跳转：fail → 滚到最近失败组并展开；queue/today → 打开数据质量；run → 提示当前任务。 */
async function onJump(kind) {
  if (kind === 'run') {
    if (kpi.value.running) {
      ElMessage.info(`运行中任务：${kpi.value.runningLabel}${kpi.value.runningElapsedMin != null ? `（已跑 ${kpi.value.runningElapsedMin} 分钟）` : ''}`);
    } else {
      ElMessage.info('当前没有运行中的任务');
    }
    return;
  }
  if (kind === 'fail') {
    const first = failedGroups.value[0];
    if (!first) {
      ElMessage.success('没有失败的任务组');
      return;
    }
    groupTable.value?.expandGroup?.(first.name);
    await nextTick();
    document.querySelector(`.sync-row[data-group="${first.name}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    ElMessage.info(`已定位到「${first.label}」`);
    return;
  }
  // queue / today：数字都在「数据质量」卡里，直接打开二级面板（2026-12-02 demo v3）
  qualityDialog.value = true;
}

/** 8 秒轮询（页面不可见时跳过，切回前台立即补一次）。 */
let timer = null;
function poll() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  loadStatus();
}
function onVisibility() {
  if (document.visibilityState === 'visible') loadStatus();
}

onMounted(() => {
  refreshAll();
  timer = setInterval(poll, 8000);
  document.addEventListener('visibilitychange', onVisibility);
  // 2026-12-02 ④：对齐审核折叠的待办数（有活时不用展开就能看到；失败静默退化为空摘要）
  fetch('/api/admin/align?page=1&pageSize=1', { credentials: 'same-origin' })
    .then((r) => r.json())
    .then((d) => { alignPending.value = Number(d?.total) || 0; })
    .catch(() => {});
});
onBeforeUnmount(() => {
  if (timer) { clearInterval(timer); timer = null; }
  document.removeEventListener('visibilitychange', onVisibility);
  resetSyncUi();
});

// 2026-12-02（所有者要求）：点「运行中」卡的任务名 → 弹窗看实时日志（读 scheduler 写的 job-<name>.log）。
// 2026-12-02 ④：对齐审核折叠摘要显示待办数（有活时不用展开就能看到；查不到时退化为静态文案）
const alignPending = ref(null);
const alignSummary = computed(() => (alignPending.value > 0 ? `待办 ${alignPending.value} 组` : ''));
const jobLog = ref({ visible: false, name: '', output: '' });
let jobLogTimer = null;
async function refreshJobLog() {
  if (!jobLog.value.name) return;
  try {
    const r = await fetch(`/api/admin/sync/job-log?name=${encodeURIComponent(jobLog.value.name)}&lines=300`, { credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    jobLog.value.output = d?.exists ? (d.output || '（本轮暂无输出）') : '（该任务本轮暂无日志文件；可能还没开始）';
  } catch (e) {
    jobLog.value.output = `拉取日志失败：${e?.message || e}`;
  }
}
function openJobLog(name) {
  if (!name) return;
  jobLog.value = { visible: true, name, output: '加载中…' };
  refreshJobLog();
  clearInterval(jobLogTimer);
  jobLogTimer = setInterval(refreshJobLog, 2000);
}
function closeJobLog() {
  clearInterval(jobLogTimer); jobLogTimer = null;
}
defineExpose({ qualityFold, toolsFold });
</script>

<template>
  <div class="sync-page">
    <SyncKpiBar :kpi="kpi" @jump="onJump" @open-job-log="openJobLog" />
    <!-- 2026-12-02（demo v2）：左导航 + 右详情，一屏看完所有任务组 -->
    <div class="sync-main">
      <TaskGroupNav :groups="groups" :selected="selectedGroup" @select="selectedGroup = $event" />
      <div class="sync-detail">
        <TaskGroupTable ref="groupTable" :only-group="selectedGroup" />
      </div>
    </div>
    <!-- 2026-12-02（demo v3）：底部三张卡——数据质量 / 工具 / 对齐审核；点卡片开二级面板 -->
    <div class="sync-bottom">
      <button type="button" class="sync-tile" @click="qualityDialog = true">
        <span class="sync-tile-head"><span class="sync-tile-ico">📊</span><span class="sync-tile-title">数据质量</span><span class="sync-tile-badge" :class="ratingPending > 0 ? 'b-warn' : 'b-ok'">待回填 {{ ratingPending.toLocaleString('zh-CN') }}</span></span>
        <span class="sync-tile-kpis">
          <span class="tk"><b class="tone-warn">{{ ratingPending.toLocaleString('zh-CN') }}</b><i>分级未回填</i></span>
          <span class="tk"><b>{{ priceStale.toLocaleString('zh-CN') }}</b><i>价格超 7 天</i></span>
          <span class="tk"><b :class="queue429 > 0 ? 'tone-warn' : 'tone-ok'">{{ queue429 }}</b><i>429 队列</i></span>
        </span>
        <span class="sync-tile-foot"><span class="hint">{{ qualitySummary }}</span><span class="sync-tile-link">查看明细 →</span></span>
      </button>
      <button type="button" class="sync-tile" @click="toolsDialog = true">
        <span class="sync-tile-head"><span class="sync-tile-ico">🧰</span><span class="sync-tile-title">工具</span><span class="sync-tile-badge" :class="appCardError ? 'b-danger' : 'b-ok'">{{ appVersion }}</span></span>
        <span class="sync-tile-kpis">
          <span class="tk"><b>{{ appVersion }}</b><i>App 版本</i></span>
          <span class="tk"><b :class="appCardError ? 'tone-danger' : 'tone-ok'">{{ appSyncLabel }}</b><i>最新安装包</i></span>
        </span>
        <span class="sync-tile-foot"><span class="hint">{{ toolsSummary }}</span><span class="sync-tile-link">打开工具 →</span></span>
      </button>
      <button type="button" class="sync-tile" @click="alignDialog = true">
        <span class="sync-tile-head"><span class="sync-tile-ico">🧩</span><span class="sync-tile-title">对齐审核</span><span class="sync-tile-badge" :class="alignPending > 0 ? 'b-warn' : 'b-ok'">待办 {{ alignPending ?? 0 }} 组</span></span>
        <span class="sync-tile-kpis">
          <span class="tk"><b :class="alignPending > 0 ? 'tone-warn' : 'tone-ok'">{{ alignPending ?? 0 }}</b><i>待对齐组</i></span>
        </span>
        <span class="sync-tile-foot"><span class="hint">新 SKU 会在杉果同步后进入队列</span><span class="sync-tile-link">进入审核 →</span></span>
      </button>
    </div>
    <el-dialog v-model="qualityDialog" title="数据质量" width="min(1100px, 94vw)"><SyncQualityPanel /></el-dialog>
    <el-dialog v-model="toolsDialog" title="工具" width="min(1100px, 94vw)"><SyncToolsPanel /></el-dialog>
    <el-dialog v-model="alignDialog" title="对齐审核" width="min(1200px, 96vw)"><AlignAdmin v-if="alignDialog" /></el-dialog>
    <!-- 2026-12-02：运行中任务的实时日志弹窗（点「运行中」卡的任务名打开，2 秒轮询） -->
    <el-dialog v-model="jobLog.visible" :title="`运行日志 · ${jobLog.name}`" width="min(920px, 94vw)" @close="closeJobLog">
      <pre class="sync-joblog">{{ jobLog.output || '加载中…' }}</pre>
    </el-dialog>
  </div>
</template>







