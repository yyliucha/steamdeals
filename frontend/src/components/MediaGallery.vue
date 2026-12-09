<script setup>
// 2026-12-08（所有者要求：后台看图做成类似 Steam 的图册，可翻页切换）：
// 大图 + 左右箭头 + 计数 + 缩略图条；←/→ 键盘切换；点击大图看原图。
// 2026-12-10（所有者要求：点击后直接放大，不要跳浏览器/新窗口）：大图点击进入**页内全屏预览**——
// 全屏黑底 + 图片 contain + 左右切换 + 关闭按钮；Esc / 点背景关闭。全站（后台详情、分享页）共用本组件。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  images: { type: Array, default: () => [] },
  aspect: { type: String, default: '16 / 9' },
});

const idx = ref(0);
const count = computed(() => props.images.length);
const current = computed(() => props.images[idx.value] ?? null);
const canSwitch = computed(() => count.value > 1);
const zoomed = ref(false);

function go(delta) {
  if (!canSwitch.value) return;
  idx.value = (idx.value + delta + count.value) % count.value;
}
function select(i) {
  idx.value = i;
}
function openZoom() {
  if (current.value) zoomed.value = true;
}
function closeZoom() {
  zoomed.value = false;
}
function onKey(e) {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
  if (e.key === 'Escape' && zoomed.value) {
    e.preventDefault();
    closeZoom();
    return;
  }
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
    zoomed.value = false;
  },
);
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div v-if="count" class="mg">
    <div class="mg-stage" :style="{ aspectRatio: aspect }">
      <button v-if="current" type="button" class="mg-open" :title="`点击放大 ${idx + 1} / ${count}`" @click="openZoom">
        <img :src="current.full || current.thumb" :alt="current.alt || `截图 ${idx + 1}`" loading="lazy">
      </button>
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

    <!-- 2026-12-10：页内全屏放大（不跳浏览器/新窗口） -->
    <Teleport to="body">
      <div v-if="zoomed && current" class="mg-lightbox" @click.self="closeZoom">
        <img :src="current.full || current.thumb" :alt="current.alt || `截图 ${idx + 1}`">
        <button v-if="canSwitch" type="button" class="mg-lb-nav prev" aria-label="上一张" @click.stop.prevent="go(-1)">‹</button>
        <button v-if="canSwitch" type="button" class="mg-lb-nav next" aria-label="下一张" @click.stop.prevent="go(1)">›</button>
        <button type="button" class="mg-lb-close" aria-label="关闭" title="关闭（Esc）" @click.stop.prevent="closeZoom">✕</button>
        <span class="mg-lb-count">{{ idx + 1 }} / {{ count }}</span>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.mg{display:flex;flex-direction:column;gap:8px}
.mg-stage{position:relative;width:100%;border-radius:10px;overflow:hidden;background:#0b0f14;border:1px solid rgba(255,255,255,.08)}
.mg-open{display:block;width:100%;height:100%;padding:0;border:none;background:transparent;cursor:zoom-in}
.mg-open img{width:100%;height:100%;object-fit:cover;display:block}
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
/* 全屏放大层：fixed 覆盖整个视口（Teleport 到 body，避免被弹窗容器裁剪） */
.mg-lightbox{position:fixed;inset:0;z-index:3000;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;cursor:zoom-out}
.mg-lightbox img{max-width:min(96vw,1600px);max-height:92vh;object-fit:contain;border-radius:6px;box-shadow:0 20px 60px rgba(0,0,0,.6)}
.mg-lb-nav{position:absolute;top:50%;transform:translateY(-50%);width:48px;height:48px;border-radius:50%;border:none;cursor:pointer;
  background:rgba(255,255,255,.14);color:#fff;font-size:30px;line-height:1;display:flex;align-items:center;justify-content:center}
.mg-lb-nav:hover{background:rgba(255,255,255,.26)}
.mg-lb-nav.prev{left:18px}
.mg-lb-nav.next{right:18px}
.mg-lb-close{position:absolute;top:14px;right:16px;width:38px;height:38px;border-radius:50%;border:none;cursor:pointer;
  background:rgba(255,255,255,.14);color:#fff;font-size:18px;line-height:1}
.mg-lb-close:hover{background:rgba(255,255,255,.26)}
.mg-lb-count{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);padding:3px 12px;border-radius:999px;
  background:rgba(255,255,255,.12);color:#e8f1ff;font-size:13px}
@media (max-width:640px){
  .mg-nav{opacity:1;width:30px;height:30px;font-size:20px}
  .mg-thumb{width:76px;height:44px}
  .mg-lb-nav{width:38px;height:38px;font-size:24px}
  .mg-lb-nav.prev{left:8px}
  .mg-lb-nav.next{right:8px}
}
</style>
