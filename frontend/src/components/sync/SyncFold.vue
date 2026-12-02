<script setup>
// GA-1（docs/SYNC-PAGE-REDESIGN.md §3-3）：折叠区容器。
// 标题行整行可点开合；收起时标题行右侧仍显示关键摘要（summary 由调用方给，已含数字）。
import { ref } from 'vue';

const props = defineProps({
  title: { type: String, required: true },
  summary: { type: String, default: '' },
  /** 初始是否展开（默认收起——页面上主区是任务表）。 */
  defaultOpen: { type: Boolean, default: false },
  /** 懒加载（默认 false）：true 时只在展开后才渲染内容（用于对齐审核这类重型子页，避免首屏拉数据/SSR 指令报错）。 */
  lazy: { type: Boolean, default: false },
});

const open = ref(props.defaultOpen);
function toggle() {
  open.value = !open.value;
}
defineExpose({ open, expand: () => { open.value = true; } });
</script>

<template>
  <section class="sync-fold" :class="{ open }">
    <button type="button" class="sync-fold-head" :aria-expanded="open" @click="toggle">
      <span class="sync-caret" :class="{ on: open }">▸</span>
      <h2>{{ title }}</h2>
      <span class="sync-fold-sum">{{ summary }}</span>
    </button>
    <div v-if="!lazy || open" v-show="open" class="sync-fold-body">
      <slot />
    </div>
  </section>
</template>
