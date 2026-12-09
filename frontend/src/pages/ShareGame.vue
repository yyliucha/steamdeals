<script setup>
// 2026-12-04（所有者要求）：免登录分享页——后台/前台「生成分享链接」打开的页面。
// 只读：游戏基本信息 + 价格 + 官方截图/预告片（媒体走 /img/proxy 服务器代理）。
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import MediaGallery from '../components/MediaGallery.vue';

const route = useRoute();
// 2026-12-04（所有者要求：链接可失效）：改为 token 制（32 位 hex），旧的无 token 链接已失效。
const token = computed(() => String(route.params.token ?? '').replace(/[^a-f0-9]/g, ''));
const loading = ref(true);
const error = ref('');
const game = ref(null);
const screenshots = computed(() => (Array.isArray(game.value?.screenshots) ? game.value.screenshots : []));
const movies = computed(() => (Array.isArray(game.value?.movies) ? game.value.movies : []));

function mediaUrl(u) {
  return u ? `/img/proxy?url=${encodeURIComponent(u)}` : '';
}
// 2026-12-10（所有者要求：点击直接放大、不跳浏览器）：截图走 MediaGallery 图册（页内全屏预览）
const galleryImages = computed(() =>
  screenshots.value.map((s, i) => ({
    key: i,
    thumb: mediaUrl(s.thumb || s.full),
    full: mediaUrl(s.full || s.thumb),
    alt: `截图 ${i + 1}`,
  })),
);
function money(cents, currency = 'CNY') {
  if (cents == null) return '—';
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency, minimumFractionDigits: 0 }).format(cents / 100);
}
function dateTime(s) {
  if (!s) return '—';
  return new Date(s).toLocaleString('zh-CN', { hour12: false });
}
async function copyLink() {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    ElMessage.success('链接已复制');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    ElMessage.success('链接已复制');
  }
}

onMounted(async () => {
  if (!token.value) {
    error.value = '分享链接无效';
    loading.value = false;
    return;
  }
  try {
    const r = await fetch(`/api/share/${token.value}`, { credentials: 'same-origin' });
    if (!r.ok) {
      error.value = r.status === 404 ? '游戏不存在或已下架' : `加载失败（HTTP ${r.status}）`;
      return;
    }
    const d = await r.json();
    game.value = d.game ?? null;
    if (!game.value) error.value = '游戏不存在或已下架';
  } catch (e) {
    error.value = `加载失败：${e?.message || e}`;
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="share-page">
    <header class="share-top">
      <a class="share-brand" href="/">SteamDeals</a>
      <span class="share-tag">分享链接 · 免登录查看</span>
    </header>

    <main v-if="!loading && !error && game" class="share-main">
      <div class="share-card">
        <div class="share-cover" :style="{ backgroundImage: game.header_image ? `url(${mediaUrl(game.header_image)})` : undefined }">
          <span v-if="!game.header_image">{{ game.name?.slice(0, 1) }}</span>
        </div>
        <div class="share-body">
          <h1>{{ game.name }}<span v-if="game.name_en && game.name_en !== game.name" class="share-sub">{{ game.name_en }}</span></h1>
          <p class="share-meta">AppID {{ game.steam_appid }} · {{ game.app_type || 'game' }} · {{ game.release_date || '发售日期未知' }}</p>
          <div class="share-flags">
            <span v-if="game.adult_flag" class="share-badge b-adult">成人</span>
            <span v-if="game.is_free" class="share-badge b-free">免费</span>
            <span v-if="game.steam_status === 'coming_soon'" class="share-badge b-soon">未发售</span>
            <span v-if="game.steam_status === 'region_locked'" class="share-badge b-lock">锁区</span>
          </div>
          <div class="share-price">
            <div><span class="lbl">当前最低</span><strong>{{ money(game.current_low) }}</strong></div>
            <div><span class="lbl">史低</span><s>{{ money(game.hist_low) }}</s></div>
            <div><span class="lbl">折扣</span>{{ game.discount ? `-${game.discount}%` : '—' }}</div>
          </div>
          <p class="share-desc">{{ game.description || '暂无简介。' }}</p>
          <div class="share-actions">
            <button type="button" class="share-btn primary" @click="copyLink">复制分享链接</button>
            <a class="share-btn" :href="`https://store.steampowered.com/app/${game.steam_appid}/`" target="_blank" rel="noopener">在 Steam 商店查看 ↗</a>
            <a class="share-btn" href="/">打开 SteamDeals 看更多 →</a>
          </div>
        </div>
      </div>

      <div v-if="movies.length || screenshots.length" class="share-media">
        <h2>官方截图与预告片</h2>
        <div v-if="movies.length" class="share-movies">
          <video v-for="(m, i) in movies" :key="`m${i}`" controls preload="none" :poster="m.thumb ? mediaUrl(m.thumb) : undefined">
            <source v-if="m.mp4" :src="mediaUrl(m.mp4)" type="video/mp4">
            <source v-if="m.webm" :src="mediaUrl(m.webm)" type="video/webm">
          </video>
        </div>
        <!-- 2026-12-10：图册（点击页内放大，不跳浏览器） -->
        <MediaGallery v-if="galleryImages.length" :images="galleryImages" />
      </div>
    </main>

    <div v-else-if="loading" class="share-state">加载中…</div>
    <div v-else class="share-state">{{ error }}</div>

    <footer class="share-foot">
      <span>SteamDeals · 个人游戏比价</span>
      <span>数据来自站内已同步的 Steam 数据，价格以商店为准</span>
    </footer>
  </div>
</template>

<style scoped>
.share-page{min-height:100vh;background:#0d1117;color:#c9d6e3;font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif}
.share-top{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid #25303d}
.share-brand{color:#e8f1ff;font-weight:700;text-decoration:none;font-size:16px}
.share-tag{color:#7d8fa3;font-size:12px}
.share-main{max-width:980px;margin:0 auto;padding:20px}
.share-card{display:flex;gap:18px;background:#161b22;border:1px solid #25303d;border-radius:12px;overflow:hidden}
.share-cover{width:300px;min-height:140px;flex:none;background:linear-gradient(135deg,#1d2a3a,#12202e);background-size:cover;background-position:center;display:grid;place-items:center;font-size:40px;font-weight:700;color:#35506e}
.share-body{flex:1;padding:16px 18px;min-width:0}
.share-body h1{font-size:20px;margin:0 0 4px;color:#e8f1ff}
.share-sub{display:block;font-size:12px;color:#7d8fa3;font-weight:400;margin-top:2px}
.share-meta{color:#7d8fa3;font-size:12px;margin:0 0 8px}
.share-flags{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.share-badge{font-size:11px;padding:0 8px;border-radius:999px;border:1px solid}
.b-adult{color:#ef4444;border-color:rgba(239,68,68,.5)}
.b-free{color:#22c55e;border-color:rgba(34,197,94,.5)}
.b-soon{color:#f59e0b;border-color:rgba(245,158,11,.5)}
.b-lock{color:#38bdf8;border-color:rgba(56,189,248,.5)}
.share-price{display:flex;gap:22px;background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.25);border-radius:8px;padding:8px 12px;margin-bottom:10px}
.share-price > div{display:flex;flex-direction:column;gap:2px}
.share-price .lbl{color:#7d8fa3;font-size:11px}
.share-price strong{color:#e8f1ff;font-size:16px}
.share-desc{color:#a9b8c9;font-size:13px;margin:0 0 12px;white-space:pre-wrap;max-height:120px;overflow:auto}
.share-actions{display:flex;gap:8px;flex-wrap:wrap}
.share-btn{display:inline-block;padding:6px 14px;border-radius:8px;border:1px solid #25303d;background:transparent;color:#c9d6e3;font-size:13px;text-decoration:none;cursor:pointer}
.share-btn:hover{border-color:#3b82f6;color:#fff}
.share-btn.primary{background:rgba(59,130,246,.18);border-color:#3b82f6;color:#dbeafe}
.share-media{max-width:980px;margin:18px auto 0;padding:0 20px}
.share-media h2{font-size:15px;margin:0 0 10px}
.share-movies{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-bottom:12px}
.share-movies video{width:100%;border-radius:10px;background:#000;aspect-ratio:16/9}
.share-shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.share-shots a{display:block;border-radius:10px;overflow:hidden;border:1px solid #25303d}
.share-shots img{width:100%;height:112px;object-fit:cover;display:block}
.share-state{max-width:640px;margin:60px auto;text-align:center;color:#7d8fa3}
.share-foot{max-width:980px;margin:30px auto 20px;padding:0 20px;display:flex;justify-content:space-between;color:#7d8fa3;font-size:12px;border-top:1px solid #25303d;padding-top:12px}
@media (max-width:720px){.share-card{flex-direction:column}.share-cover{width:auto;height:150px}.share-movies{grid-template-columns:1fr}}
</style>


