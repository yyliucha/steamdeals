<script setup>
// 2026-12-02（所有者确认 demo v2）：同步页重设计——左侧任务组导航。
// 一屏看完所有组（12 定时 + 手动），点选切换右侧详情，避免纵向堆叠后一直往下拖。
import { computed } from 'vue';

const props = defineProps({
  groups: { type: Array, default: () => [] },
  selected: { type: String, default: '' },
  busy: { type: Boolean, default: false },
});
const emit = defineEmits(['select']);

const rows = computed(() =>
  (props.groups || []).map((g) => {
    const steps = g.steps || [];
    const running = steps.some((s) => s.running);
    const failed = steps.some((s) => s.lastResult === 'failed');
    const partial = steps.some((s) => s.lastResult === 'partial');
    return {
      name: g.name,
      label: g.label || g.name,
      steps: steps.length,
      running,
      failed,
      partial,
      tone: running ? 'run' : failed ? 'danger' : partial ? 'warn' : 'ok',
    };
  }),
);
</script>

<template>
  <nav class="sync-nav" aria-label="任务组">
    <h2>任务组（{{ rows.length }}）</h2>
    <button
      v-for="r in rows"
      :key="r.name"
      type="button"
      class="sync-nav-row"
      :class="{ on: selected === r.name }"
      :data-group="r.name"
      :aria-current="selected === r.name ? 'true' : undefined"
      @click="emit('select', r.name)"
    >
      <span class="sync-nav-dot" :class="`dot-${r.tone}`"></span>
      <span class="sync-nav-name">{{ r.label }}</span>
      <span class="sync-nav-meta">{{ r.steps }} 步</span>
      <span v-if="r.running" class="sync-nav-badge b-run">运行中</span>
      <span v-else-if="r.failed" class="sync-nav-badge b-danger">异常</span>
      <span v-else-if="r.partial" class="sync-nav-badge b-warn">部分</span>
      <span v-else class="sync-nav-badge b-ok">正常</span>
    </button>
    <p v-if="!rows.length" class="sync-nav-empty muted">暂无任务组</p>
  </nav>
</template>
