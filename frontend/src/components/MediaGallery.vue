<script setup>
// 2026-12-08（所有者要求：后台看图做成类似 Steam 的图册，可翻页切换）：
// 大图 + 左右箭头 + 计数 + 缩略图条；←/→ 键盘切换；点击大图看原图。
// 纯展示组件：images 由父组件预处理成 { thumb, full, alt }（URL 已过 /img/proxy）。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  images: { type: Array, default: () => [] },
  aspect: { type: String, default: '16 / 9' },
});

const idx = ref(0);
const count = computed(() => props.images.length);
const current = computed(() => props.images[idx.value] ?? null);
const canSwitch = computed(() => count.value > 1);

function go(delta) {
  if (!canSwitch.value) return;
  idx.value = (idx.value + delta + count.value) % count.value;
}
function select(i) {
  idx.value = i;
}
function onKey(e) {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    go(-1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    go(1);
  }
}

watch(
  () => props.images,
  () => {
    idx.value = 0;
  },
);
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div v-if="count" class="mg">
    <div class="mg-stage" :style="{ aspectRatio: aspect }">
      <a v-if="current" :href="current.full || current.thumb" target="_blank" rel="noopener" :title="`查看原图 ${idx + 1} / ${count}`">
        <img :src="current.full || current.thumb" :alt="current.alt || `截图 ${idx + 1}`" loading="lazy">
      </a>
      <button v-if="canSwitch" type="button" class="mg-nav prev" aria-label="上一张" @click.stop.prevent="go(-1)">‹</button>
      <button v-if="canSwitch" type="button" class="mg-nav next" aria-label="下一张" @click.stop.prevent="go(1)">›</button>
      <span class="mg-count">{{ idx + 1 }} / {{ count }}</span>
    </div>
    <div v-if="canSwitch" class="mg-thumbs">
      <button
        v-for="(s, i) in images"
        :key="s.key ?? i"
        type="button"
        class="mg-thumb"
        :class="{ on: i === idx }"
        :title="`截图 ${i + 1}`"
        @click="select(i)"
      >
        <img :src="s.thumb || s.full" :alt="`缩略图 ${i + 1}`" loading="lazy">
      </button>
    </div>
  </div>
</template>

<style scoped>
.mg{display:flex;flex-direction:column;gap:8px}
.mg-stage{position:relative;width:100%;border-radius:10px;overflow:hidden;background:#0b0f14;border:1px solid rgba(255,255,255,.08)}
.mg-stage > a{display:block;width:100%;height:100%}
.mg-stage img{width:100%;height:100%;object-fit:cover;display:block}
.mg-nav{position:absolute;top:50%;transform:translateY(-50%);width:34px;height:34px;border-radius:50%;border:none;cursor:pointer;
  background:rgba(0,0,0,.55);color:#fff;font-size:22px;line-height:1;display:flex;align-items:center;justify-content:center;
  opacity:0;transition:opacity .15s, background .15s}
.mg-stage:hover .mg-nav,.mg-nav:focus-visible{opacity:1}
.mg-nav:hover{background:rgba(0,0,0,.8)}
.mg-nav.prev{left:10px}
.mg-nav.next{right:10px}
.mg-count{position:absolute;right:10px;bottom:10px;padding:2px 8px;border-radius:999px;background:rgba(0,0,0,.6);color:#e8f1ff;font-size:12px}
.mg-thumbs{display:flex;gap:6px;overflow-x:auto;padding-bottom:2px;scrollbar-width:thin}
.mg-thumb{flex:0 0 auto;width:96px;height:54px;padding:0;border-radius:6px;overflow:hidden;cursor:pointer;
  border:2px solid transparent;background:#0b0f14;opacity:.65;transition:opacity .15s,border-color .15s}
.mg-thumb:hover{opacity:1}
.mg-thumb.on{border-color:var(--el-color-primary,#3b82f6);opacity:1}
.mg-thumb img{width:100%;height:100%;object-fit:cover;display:block}
@media (max-width:640px){
  .mg-nav{opacity:1;width:30px;height:30px;font-size:20px}
  .mg-thumb{width:76px;height:44px}
}
</style>
