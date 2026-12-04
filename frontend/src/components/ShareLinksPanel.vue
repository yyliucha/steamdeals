<script setup>
// 2026-12-04（所有者要求：分享链接可设置失效时间/立即失效）：后台分享链接管理。
// 列表展示 token/创建时间/过期时间/状态；「失效」= 立即撤销（同同步任务的「立即运行」语义）。
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';

const rows = ref([]);
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    const r = await fetch('/api/admin/shares', { credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    rows.value = Array.isArray(d?.shares) ? d.shares : [];
  } catch {
    rows.value = [];
  } finally {
    loading.value = false;
  }
}

async function revoke(row) {
  try {
    const r = await fetch(`/api/admin/shares/${row.id}/revoke`, { method: 'POST', credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.error || `失效失败（HTTP ${r.status}）`);
    ElMessage.success('已失效');
    await load();
  } catch (e) {
    ElMessage.error(e?.message || String(e));
  }
}

function stateOf(row) {
  if (row.revoked_at) return '已失效';
  if (row.expires_at && new Date(row.expires_at) <= new Date()) return '已过期';
  return '有效';
}
function stateTone(row) {
  const s = stateOf(row);
  return s === '有效' ? 'success' : s === '已过期' ? 'warning' : 'danger';
}
function fmt(s) {
  return s ? new Date(s).toLocaleString('zh-CN', { hour12: false }) : '永久';
}
function urlOf(row) {
  return `${location.origin}/share/${row.token}`;
}

onMounted(load);
</script>

<template>
  <div class="module-card share-links-card">
    <div class="card-heading">
      <div>
        <h3>分享链接</h3>
        <p>token 制：可设置有效期，也可立即失效；旧的无 token 链接已全部失效。</p>
      </div>
      <el-button size="small" :loading="loading" @click="load">刷新</el-button>
    </div>
    <el-table :data="rows" size="small" stripe>
      <el-table-column label="游戏" prop="name" min-width="200" show-overflow-tooltip />
      <el-table-column label="创建" width="160">
        <template #default="{ row }">{{ fmt(row.created_at) }}</template>
      </el-table-column>
      <el-table-column label="过期" width="160">
        <template #default="{ row }">{{ fmt(row.expires_at) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag :type="stateTone(row)" size="small">{{ stateOf(row) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="链接" min-width="260" show-overflow-tooltip>
        <template #default="{ row }">
          <a :href="urlOf(row)" target="_blank" rel="noopener">{{ urlOf(row) }}</a>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="90">
        <template #default="{ row }">
          <el-button link type="danger" :disabled="!!row.revoked_at" @click="revoke(row)">失效</el-button>
        </template>
      </el-table-column>
    </el-table>
    <p v-if="!loading && !rows.length" class="muted" style="padding: 12px 0">还没有分享链接。</p>
  </div>
</template>
