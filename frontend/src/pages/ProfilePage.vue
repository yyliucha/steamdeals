<template>
  <div class="profile-wrap" :class="{ 'm-console': isMobile }">
    <!-- EZ 批（docs/PROFILE-PAGE-SLIM.md）：3 个 Tab（基本信息 / Steam 账号 / 偏好与统计），
         与 demo docs/design/profile-tab-demo.html 对齐；所有 Tab 共用同一表单状态；
         保存/取消固定在底部；全部按钮用 el-button（无原生 button 默认样式）。 -->
    <el-tabs v-model="activeTab" class="profile-tabs">
      <!-- Tab 1：基本信息 -->
      <el-tab-pane label="基本信息" name="basic">
        <div class="profile-body">
          <p class="hint tab-note">带 <span class="req">*</span> 为必填 · 管理员昵称/简介可空</p>
          <div class="avatar-row">
            <div class="avatar-box" @click="pickFile">
              <img v-if="avatarImgUrl" :src="avatarImgUrl" alt="头像" />
              <span v-else class="avatar-letter">{{ initial }}</span>
              <span class="avatar-edit">✎</span>
            </div>
            <div class="avatar-side">
              <div class="avatar-actions">
                <el-button size="small" @click="pickFile">更换头像</el-button>
                <el-button size="small" :disabled="!avatarSource" @click="removeAvatar">移除</el-button>
              </div>
              <p class="hint">JPG/PNG/WebP ≤512KB，客户端自动裁剪 256×256</p>
              <p class="hint">未上传时显示昵称首字母（英文大写）或第一个汉字 + 品牌色</p>
              <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="hidden-input" @change="onFilePicked" />
            </div>
          </div>
          <div class="grid2">
            <div class="field">
              <label>昵称<span class="req" v-if="!isAdmin">*</span></label>
              <el-input v-model="form.displayName" :maxlength="20" placeholder="2–20 个字符" />
              <div class="hint">2–20 个字符{{ isAdmin ? '（管理员可留空）' : '' }}</div>
            </div>
            <div class="field">
              <label>邮箱<span class="req">*</span></label>
              <div class="ro-input">
                <span>{{ me?.email || '未绑定' }}</span>
                <el-tag v-if="me?.email" :type="me?.emailVerified ? 'success' : 'warning'" size="small" class="tag-gap">{{ me?.emailVerified ? '已验证' : '未验证' }}</el-tag>
                <el-button v-if="me?.email" size="small" class="mail-op" @click="openEmailDialog">更换邮箱</el-button>
              </div>
              <div class="hint">验证码发到新邮箱 · 每天最多更换 1 次</div>
            </div>
            <div class="field">
              <label>用户名（登录名）</label>
              <div class="ro-input muted">{{ me?.username }}</div>
              <div class="hint">不可修改</div>
            </div>
            <div class="field">
              <label>角色 / 注册时间</label>
              <div class="ro-input muted">{{ roleLabel }} · {{ fmtDateTime(me?.createdAt) }}</div>
              <div class="hint">角色由所有者分配</div>
            </div>
          </div>
          <div class="field bio-field">
            <label>个人简介<span class="req" v-if="!isAdmin">*</span></label>
            <!-- DU 批：placeholder 必须是动态绑定——静态属性里写 {{ }} 会原样显示源码（2026-11-19 缺陷） -->
            <el-input v-model="form.bio" type="textarea" :rows="3" :maxlength="200" show-word-limit :placeholder="`介绍一下自己（${isAdmin ? '可选' : '1–200 字'}）`" />
          </div>
        </div>
      </el-tab-pane>

      <!-- Tab 2：Steam 账号（绑定管理 + 游戏库统计合并：每账号一行；底部绑定新账号） -->
      <el-tab-pane label="Steam 账号" name="steam">
        <div class="profile-body">
          <p class="hint tab-note">共 {{ accounts.length }} 个账号 · 已拥有合计 <b>{{ stats.ownedTotal }}</b> · 愿望单合计 <b>{{ stats.wishlistTotal }}</b> · 仅本人可见</p>
          <div class="steam-list">
            <div v-for="a in accounts" :key="a.steamId" class="steam-row">
              <span class="sav">{{ (a.name || 'S').slice(0, 1).toUpperCase() }}</span>
              <div class="name">
                <div class="nm-line">
                  <b>{{ a.name }}</b>
                  <span v-if="a.isDefault" class="def">默认</span>
                </div>
                <div class="id">SteamID {{ a.steamId.slice(0, 8) }}…{{ a.steamId.slice(-4) }} · 绑定于 {{ fmtDay(a.boundAt) }}</div>
                <div class="row-stats">
                  <span>已拥有<b>{{ a.owned }}</b></span>
                  <span>愿望单<b>{{ a.wishlist }}</b></span>
                  <span v-if="!isMobile">最近同步<b class="sync">{{ fmtDateTime(a.lastSyncedAt) }}</b></span>
                </div>
              </div>
              <div class="ops">
                <el-button size="small" @click="openDialog(a, 'library')">查看已拥有</el-button>
                <el-button size="small" @click="openDialog(a, 'wishlist')">查看愿望单</el-button>
                <!-- FE 批（docs/PROFILE-STEAM-ACTIONS.md）：每账号同步按钮（普通用户本人可用）——
                     点同步 → 202 后台任务 → 每 2s 轮询 sync-status（最长 60s）→ 刷新统计并提示；
                     无 API Key 由后端 400 拒绝，前端映射为明确提示（不报 500）。 -->
                <el-button size="small" type="primary" plain :loading="syncing(a, 'library')" @click="syncAccount(a, 'library')">{{ syncing(a, 'library') ? '同步中…' : '同步游戏库' }}</el-button>
                <el-button size="small" type="primary" plain :loading="syncing(a, 'wishlist')" @click="syncAccount(a, 'wishlist')">{{ syncing(a, 'wishlist') ? '同步中…' : '同步愿望单' }}</el-button>
                <!-- 2026-12-14（所有者：同步提示 key 过期，个人资料页要有改 Key 入口） -->
                <el-button size="small" :type="a.apiKeySet ? 'info' : 'warning'" plain @click="editApiKey(a)">{{ a.apiKeySet ? '修改 Key' : '配置 Key' }}</el-button>
                <el-button size="small" :disabled="a.isDefault" @click="setDefault(a)">{{ a.isDefault ? '已设为默认' : '设为默认' }}</el-button>
                <el-button size="small" type="danger" plain @click="unbind(a)">解绑</el-button>
              </div>
            </div>
            <el-empty v-if="!accounts.length" description="还没有绑定 Steam 账号" :image-size="56" />
          </div>
          <p class="hint pad">解绑只停止后续检测，历史「曾拥有」记录保留。已拥有游戏的展示以当前绑定账号为准。</p>
          <div class="bind-row">
            <el-button @click="bindNew">＋ 绑定新的 Steam 账号</el-button>
          </div>
        </div>
      </el-tab-pane>
      <!-- 2026-12-14（所有者：个人资料页 Steam 账号加改 Key 入口；与后台 AdminExtras 同口径） -->
      <el-dialog v-model="apiKeyDialog.visible" :title="`API Key：${apiKeyDialog.row?.name || apiKeyDialog.row?.steamId || ''}`" width="min(480px, 92vw)">
        <p class="muted">用于该账号同步游戏库/愿望单（在 steamcommunity.com/dev/apikey 注册）。Key 只存密文、不回显；留空保存 = 清除。</p>
        <el-input v-model="apiKeyDialog.value" type="password" show-password placeholder="输入该账号的 API Key（留空保存=清除）" @keyup.enter="saveApiKey(false)" />
        <template #footer>
          <el-button v-if="apiKeyDialog.row?.apiKeySet" type="danger" plain @click="saveApiKey(true)">清除 Key</el-button>
          <el-button type="primary" :loading="apiKeySaving" @click="saveApiKey(false)">保存</el-button>
        </template>
      </el-dialog>

      <!-- Tab 3：偏好与统计（主题 + 邮件开关 + 三项统计） -->
      <el-tab-pane label="偏好与统计" name="prefs">
        <div class="profile-body">
          <div class="grid2">
            <div class="field">
              <label>主题</label>
              <el-select v-model="form.theme" style="width: 100%">
                <el-option label="跟随系统" value="system" />
                <el-option label="深色" value="dark" />
                <el-option label="浅色" value="light" />
              </el-select>
            </div>
            <div class="field">
              <label>到价提醒邮件</label>
              <div class="switch-row">
                <el-switch v-model="form.emailAlerts" />
                <span>{{ form.emailAlerts ? '开启' : '关闭' }}</span>
              </div>
              <div class="hint">降价时发邮件提醒</div>
            </div>
          </div>
          <!-- DQ：统计只留三项卡片；已拥有/愿望单合计在 Steam 账号 Tab 说明行 -->
          <div class="stats3">
            <div class="stat3"><div class="k">本站愿望单</div><div class="v">{{ stats.siteWishlist }}</div></div>
            <div class="stat3"><div class="k">到价提醒</div><div class="v">{{ stats.alerts }}</div></div>
            <div class="stat3"><div class="k">史低命中</div><div class="v">{{ stats.histLowHits }}</div></div>
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 固定底部保存条（所有 Tab 共用；Web 与手机端都固定） -->
    <div class="profile-foot">
      <el-button @click="reset">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存修改</el-button>
    </div>

    <!-- 查看已拥有/愿望单弹窗（Web=对话框） -->
    <el-dialog
      v-model="dialog.open"
      :title="`${dialog.name} · 游戏库`"
      width="720px"
      :close-on-click-modal="false"
      class="lib-dialog"
    >
      <div class="d-tag">SteamID {{ dialog.steamId }} · 仅本人可见</div>
      <el-tabs v-model="dialog.tab" class="d-tabs" @tab-change="switchTab">
        <el-tab-pane :label="`已拥有 ${dialog.owned}`" name="library" />
        <el-tab-pane :label="`愿望单 ${dialog.wishlist}`" name="wishlist" />
      </el-tabs>
      <div class="d-toolbar">
        <el-input v-model="dialog.q" clearable placeholder="🔍 搜索游戏名 / AppID" @keyup.enter="loadItems(1)" @clear="loadItems(1)" />
        <el-button @click="loadItems(1)">搜索</el-button>
      </div>
      <div v-loading="dialog.loading" class="d-list">
        <div v-for="g in dialog.items" :key="g.appid" class="grow">
          <img v-if="g.appid && !g.coverFailed" :src="`/img/steam/${g.appid}/capsule_sm_120`" class="gcover" alt="" @error="g.coverFailed = true" />
          <CoverPlaceholder v-else-if="g.appid" :name="g.name" size="sm" />
          <div class="gname">
            {{ g.name || ('appid:' + g.appid) }}
            <div class="en">{{ g.name_en || ' ' }}</div>
          </div>
          <div class="gp">
            {{ money(g.current_low) }}
            <s v-if="g.hist_low != null">史低 {{ money(g.hist_low) }}</s>
          </div>
        </div>
        <el-empty v-if="!dialog.loading && !dialog.items.length" description="没有符合条件的游戏" :image-size="56" />
      </div>
      <div class="d-foot">
        <span>共 {{ dialog.total }} 款 · 第 {{ dialog.page }}/{{ Math.max(1, dialog.pages) }} 页</span>
        <el-pagination
          small
          layout="prev, pager, next"
          :total="dialog.total"
          :page-size="dialog.pageSize"
          :current-page="dialog.page"
          @current-change="loadItems"
        />
      </div>
    </el-dialog>
    <!-- 更换登录邮箱（CZ，docs/EMAIL-CHANGE.md；对齐 design/email-change-2026-11-18.html） -->
    <el-dialog
      v-model="emailDialog.open"
      title="更换登录邮箱"
      width="520px"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      class="mail-dialog"
      @closed="clearEmailTimer"
    >
      <div class="mail-step">
        <span class="mdot">1</span>验证新邮箱 <span class="msep">——</span>
        <span class="mdot" :class="{ off: emailDialog.step < 2 }">2</span>确认完成
      </div>
      <div class="mail-warn">更换成功后，<b>所有设备会退出登录</b>，需要用新邮箱重新登录；旧邮箱会收到安全通知。</div>
      <div class="mail-field">
        <label>当前邮箱</label>
        <div class="mail-box ro">{{ me?.email || '—' }}</div>
      </div>
      <div class="mail-field">
        <label>新邮箱</label>
        <div class="mail-line">
          <el-input v-model="emailDialog.newEmail" placeholder="new-mail@example.com" :disabled="emailDialog.sending || emailDialog.verifying" @keyup.enter="sendEmailCode" />
          <el-button :disabled="emailDialog.sending || emailDialog.verifying || emailDialog.countdown > 0" @click="sendEmailCode">
            {{ emailDialog.sending ? '发送中…' : '发送验证码' }}
          </el-button>
        </div>
        <div class="hint">验证码发送后 10 分钟内有效；每天最多更换 1 次</div>
      </div>
      <div class="mail-field">
        <label>验证码</label>
        <div class="mail-line">
          <el-input
            v-model="emailDialog.code"
            maxlength="6"
            placeholder="6 位验证码"
            :disabled="emailDialog.sending || emailDialog.verifying"
            @input="emailDialog.code = String(emailDialog.code || '').replace(/\D/g, '').slice(0, 6)"
            @keyup.enter="confirmEmailChange"
          />
          <el-button v-if="emailDialog.sentTo" :disabled="emailDialog.sending || emailDialog.verifying || emailDialog.countdown > 0" @click="sendEmailCode">
            重新发送（{{ emailDialog.countdown }}s）
          </el-button>
        </div>
        <div v-if="emailDialog.sentTo" class="hint">已发送到 {{ emailDialog.sentTo }}，5 次尝试机会</div>
      </div>
      <div v-if="emailDialog.error" class="mail-error">{{ emailDialog.error }}</div>
      <template #footer>
        <el-button :disabled="emailDialog.verifying" @click="closeEmailDialog">取消</el-button>
        <el-button type="primary" :loading="emailDialog.verifying" @click="confirmEmailChange">确认更换</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
// CX 批（docs/USER-PROFILE-EDIT.md §3）：个人资料页（管理员与普通用户同一套页面，只改自己）。
// 结构对齐 docs/design/profile-web-2026-11-18.html（上半部）+ my-profile-web-2026-11-18.html（下半部 + 弹窗）。
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { fmtDateTime, fmtDay } from '../utils/siteTime.js';
import { formatMoney } from '../utils/money.js';
import { avatarInitial } from '../utils/avatar.js';
import CoverPlaceholder from '../components/CoverPlaceholder.vue';
import { registerUnsavedSource } from '../composables/useUnsavedGuard.js';
import { markSessionLoggedOut } from '../composables/useSessionHeartbeat.js';
import { openLogin } from '../utils/login-entry.js';

const emit = defineEmits(['profile-updated']);

const mobileQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
const isMobile = ref(Boolean(mobileQuery && mobileQuery.matches));
function onMobileChange(e) {
  isMobile.value = e.matches;
}
if (mobileQuery) {
  if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onMobileChange);
  else mobileQuery.addListener(onMobileChange);
}
onBeforeUnmount(() => {
  if (mobileQuery) {
    if (mobileQuery.removeEventListener) mobileQuery.removeEventListener('change', onMobileChange);
    else mobileQuery.removeListener(onMobileChange);
  }
});

const me = ref(null);
const prefs = ref(null);
const accounts = ref([]);
const stats = reactive({ ownedTotal: 0, wishlistTotal: 0, siteWishlist: 0, alerts: 0, histLowHits: 0 });
const form = reactive({ displayName: '', bio: '', theme: 'system', emailAlerts: true });
const saving = ref(false);
const fileInput = ref(null);
const dirty = ref(false);
// EZ 批：三个 Tab 共用同一表单状态，默认「基本信息」（与 demo 一致）
const activeTab = ref('basic');

const isAdmin = computed(() => me.value?.role === 'admin');
const initial = computed(() => avatarInitial(me.value?.displayName || me.value?.username, 'S'));
const avatarSource = computed(() => me.value?.avatarSource ?? null);
// DQ（docs/PROFILE-UI-2026-11-19.md §4）：头像只有 custom 走 /api/avatar/:id（带 cache-bust）；null → 首字回退
const avatarImgUrl = computed(() => (avatarSource.value === 'custom' ? `/api/avatar/${me.value.id}?v=${encodeURIComponent(me.value.avatarUpdatedAt || '0')}` : null));
const roleLabel = computed(() => (isAdmin.value ? '管理员' : '普通用户'));
const money = (cents) => formatMoney(cents, 'CNY');

async function loadMe() {
  const res = await fetch('/api/me', { credentials: 'same-origin' });
  const data = await res.json();
  me.value = data.user;
  prefs.value = data.prefs;
  if (!dirty.value) {
    form.displayName = data.user?.displayName ?? '';
    form.bio = data.user?.bio ?? '';
    form.theme = data.prefs?.theme || 'system';
    form.emailAlerts = data.prefs?.email_alerts !== false;
  }
  return data;
}

async function loadLibrary() {
  const res = await fetch('/api/me/library', { credentials: 'same-origin' });
  if (!res.ok) return;
  const data = await res.json();
  accounts.value = data.accounts || [];
  Object.assign(stats, data.stats || {});
}

// 2026-12-14（所有者：同步提示 key 过期，个人资料页 Steam 账号加改 Key 入口；
// PATCH /api/steam/accounts/:steamId 本人可用，与后台 AdminExtras 同口径）
const apiKeyDialog = reactive({ visible: false, row: null, value: '' });
const apiKeySaving = ref(false);
function editApiKey(a) {
  apiKeyDialog.visible = true;
  apiKeyDialog.row = a;
  apiKeyDialog.value = '';
}
async function saveApiKey(clear) {
  const row = apiKeyDialog.row;
  if (!row) return;
  apiKeySaving.value = true;
  try {
    const res = await fetch(`/api/steam/accounts/${encodeURIComponent(row.steamId)}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(clear ? { clearApiKey: true } : { apiKey: apiKeyDialog.value.trim() }),
    });
    if (!res.ok) throw new Error('save failed');
    apiKeyDialog.visible = false;
    ElMessage.success(clear ? 'API Key 已清除' : 'API Key 已保存（密文存储，不回显）');
    await loadLibrary();
  } catch (e) {
    ElMessage.error('保存失败，请重试');
  } finally {
    apiKeySaving.value = false;
  }
}

async function load() {
  await Promise.all([loadMe(), loadLibrary()]);
}

function markDirty() {
  dirty.value = true;
}

async function save() {
  saving.value = true;
  try {
    const res = await fetch('/api/me/profile', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        displayName: form.displayName.trim(),
        bio: form.bio.trim(),
        theme: form.theme === 'system' ? null : form.theme,
        emailAlerts: Boolean(form.emailAlerts),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    dirty.value = false;
    ElMessage.success('资料已保存');
    await load();
    emit('profile-updated');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

function reset() {
  dirty.value = false;
  load();
}

function pickFile() {
  fileInput.value?.click();
}

async function onFilePicked(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const dataUrl = await cropToSquare(file, 256);
    if (dataUrl.length > 512 * 1024) throw new Error('裁剪后的头像仍超过 512KB，请换一张图');
    const res = await fetch('/api/me/avatar', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataUrl }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    ElMessage.success('头像已更新');
    dirty.value = false;
    await load();
    emit('profile-updated');
  } catch (e) {
    ElMessage.error(e.message || '头像上传失败');
  }
}

// 客户端裁剪：cover 居中裁成正方形 → 缩放 256×256 → 导出（PNG/WebP 保留透明度，其余 JPEG）
function cropToSquare(file, size) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - side) / 2;
        const sy = (img.naturalHeight - side) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        const isPngLike = /png|gif/i.test(file.type);
        const mime = isPngLike ? 'image/png' : /webp/i.test(file.type) ? 'image/webp' : 'image/jpeg';
        resolve(canvas.toDataURL(mime, 0.9));
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法读取这张图片'));
    };
    img.src = url;
  });
}

async function removeAvatar() {
  try {
    await ElMessageBox.confirm('移除当前头像？之后将显示昵称首字母/第一个汉字 + 品牌色。', '移除头像', { type: 'warning' });
    const res = await fetch('/api/me/avatar', { method: 'DELETE', credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    ElMessage.success('头像已移除');
    await load();
    emit('profile-updated');
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || '移除失败');
  }
}

async function setDefault(a) {
  try {
    const res = await fetch(`/api/steam/accounts/${encodeURIComponent(a.steamId)}/default`, { method: 'POST', credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    ElMessage.success(`已将「${a.name}」设为默认账号`);
    await load();
    emit('profile-updated');
  } catch (e) {
    ElMessage.error(e.message || '设置失败');
  }
}

async function unbind(a) {
  try {
    await ElMessageBox.confirm(
      `解绑「${a.name}」？该账号的游戏库与愿望单数据会被删除，愿望单自动提醒一并清理；历史「曾拥有」记录保留。`,
      '确认解绑',
      { type: 'warning', confirmButtonText: '解绑', confirmButtonClass: 'el-button--danger' },
    );
    const res = await fetch(`/api/steam/accounts/${encodeURIComponent(a.steamId)}`, { method: 'DELETE', credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    ElMessage.success('已解绑');
    await load();
    emit('profile-updated');
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || '解绑失败');
  }
}

function bindNew() {
  // 绑定流程在 Steam 完成，成功后回跳本页（back=profile）
  window.location.href = '/api/auth/steam/start?back=profile';
}

// ---- FE 批（docs/PROFILE-STEAM-ACTIONS.md §2）：每账号「同步游戏库 / 同步愿望单」----
// 触发 POST .../sync（EM 已异步：202 {accepted} 后台任务）→ 每 2s 轮询 sync-status（最长 60s）
// → 完成后刷新统计（loadLibrary）并提示结果；无 API Key 后端 400，映射为明确提示（不报 500）。
// 接口权限保持 requireUser + requireAccountOwner（普通用户本人可用，他人账号 404/403）。
const syncPolling = reactive({}); // `${steamId}:${kind}` -> true（同步中）
function syncing(a, kind) {
  return Boolean(syncPolling[`${a.steamId}:${kind}`]);
}
function applySyncResult(st, kind) {
  const r = st?.lastResult;
  if (!r) {
    ElMessage.info('还没有同步记录');
    return;
  }
  if (!r.ok) {
    ElMessage.error(`同步失败：${r.error || '未知原因'}（可重新点击同步重试）`);
    return;
  }
  const isLib = kind === 'library' || r.kind === 'library';
  if (isLib) ElMessage.success(`已同步 ${r.total || 0} 款游戏（差集清理 ${r.deleted || 0} 条${r.typeUnknown > 0 ? `，类型未知 ${r.typeUnknown} 款已尝试补全` : ''}）`);
  else ElMessage.success(`已同步 ${r.total || 0} 个愿望单（新增提醒 ${r.watches || 0}，目录未命中 ${r.skipped || 0}）`);
}
function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function pollSync(a, kind) {
  const started = Date.now();
  while (Date.now() - started < 60000) {
    await sleepMs(2000);
    try {
      const stRes = await fetch(`/api/steam/accounts/${encodeURIComponent(a.steamId)}/sync-status`, { credentials: 'same-origin' });
      const st = await stRes.json().catch(() => ({}));
      if (!stRes.ok) throw new Error(st.error || `HTTP ${stRes.status}`);
      if (st.status !== 'running') {
        applySyncResult(st, kind);
        await loadLibrary(); // 完成后刷新账号统计（已拥有/愿望单/最近同步）
        return;
      }
    } catch (e) {
      ElMessage.error(e.message || '同步状态查询失败');
      return;
    }
  }
  ElMessage.warning('同步仍在后台进行中，稍后刷新页面查看结果');
  await loadLibrary();
}
async function syncAccount(a, kind) {
  const key = `${a.steamId}:${kind}`;
  if (syncing(a, kind)) return;
  try {
    const res = await fetch(`/api/steam/accounts/${encodeURIComponent(a.steamId)}/${kind}/sync`, { method: 'POST', credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // 无 API Key 的明确提示（后端 400「该账号未配置 API Key，请先在后台填写」→ 规格文案）
      if (String(data.error || '').includes('未配置 API Key')) throw new Error('该账号缺少 API Key，请先配置');
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    if (data.accepted) {
      syncPolling[key] = true;
      ElMessage.info('已开始后台同步…');
      await pollSync(a, kind);
    } else {
      const stRes = await fetch(`/api/steam/accounts/${encodeURIComponent(a.steamId)}/sync-status`, { credentials: 'same-origin' });
      const st = await stRes.json().catch(() => ({}));
      if (!stRes.ok) throw new Error(st.error || `HTTP ${stRes.status}`);
      applySyncResult(st, kind);
      await loadLibrary();
    }
  } catch (e) {
    ElMessage.error(e.message || '同步失败');
  } finally {
    syncPolling[key] = false;
  }
}

// ---- 更换登录邮箱（CZ，docs/EMAIL-CHANGE.md §3） ----
// 两步：① 新邮箱 + 发验证码（10 分钟有效、每天最多 1 次）→ ② 验证码通过才提示占用（409）；
// 成功 → 服务端已删全部会话（含当前）→ 整页跳登录页，提示「用新邮箱重新登录」。
const emailDialog = reactive({
  open: false,
  step: 1,
  newEmail: '',
  code: '',
  sentTo: '',
  sending: false,
  verifying: false,
  countdown: 0,
  error: '',
});
let emailCountdownTimer = null;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clearEmailTimer() {
  if (emailCountdownTimer) {
    clearInterval(emailCountdownTimer);
    emailCountdownTimer = null;
  }
}

function openEmailDialog() {
  Object.assign(emailDialog, {
    open: true,
    step: 1,
    newEmail: '',
    code: '',
    sentTo: '',
    sending: false,
    verifying: false,
    countdown: 0,
    error: '',
  });
  clearEmailTimer();
}

function closeEmailDialog() {
  emailDialog.open = false;
  clearEmailTimer();
}

function startEmailCountdown() {
  emailDialog.countdown = 60;
  clearEmailTimer();
  emailCountdownTimer = setInterval(() => {
    emailDialog.countdown -= 1;
    if (emailDialog.countdown <= 0) clearEmailTimer();
  }, 1000);
}

async function sendEmailCode() {
  const newEmail = emailDialog.newEmail.trim();
  if (!EMAIL_RE.test(newEmail)) {
    emailDialog.error = '邮箱格式不正确';
    return;
  }
  emailDialog.sending = true;
  emailDialog.error = '';
  try {
    const res = await fetch('/api/me/email/request', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newEmail }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    emailDialog.sentTo = newEmail;
    startEmailCountdown();
  } catch (e) {
    emailDialog.error = e.message || '发送失败';
  } finally {
    emailDialog.sending = false;
  }
}

async function confirmEmailChange() {
  const newEmail = emailDialog.newEmail.trim();
  const code = String(emailDialog.code || '').trim();
  if (!EMAIL_RE.test(newEmail)) {
    emailDialog.error = '邮箱格式不正确';
    return;
  }
  if (!/^\d{6}$/.test(code)) {
    emailDialog.error = '请输入 6 位验证码';
    return;
  }
  emailDialog.verifying = true;
  emailDialog.error = '';
  try {
    const res = await fetch('/api/me/email/verify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newEmail, code }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    // 成功：会话已被服务端删除——标记主动下线（心跳不误判），整页跳登录并提示
    emailDialog.step = 2;
    markSessionLoggedOut();
    closeEmailDialog();
    openLogin({ reason: 'email-changed', next: '/' });
  } catch (e) {
    emailDialog.error = e.message || '更换失败';
  } finally {
    emailDialog.verifying = false;
  }
}

// ---- 查看已拥有/愿望单弹窗 ----
const dialog = reactive({ open: false, steamId: '', name: '', owned: 0, wishlist: 0, tab: 'library', q: '', items: [], total: 0, page: 1, pageSize: 10, pages: 1, loading: false });

async function openDialog(a, tab) {
  dialog.steamId = a.steamId;
  dialog.name = a.name;
  dialog.owned = a.owned;
  dialog.wishlist = a.wishlist;
  dialog.tab = tab;
  dialog.q = '';
  dialog.open = true;
  await loadItems(1);
}

async function switchTab() {
  dialog.q = '';
  await loadItems(1);
}

async function loadItems(page) {
  dialog.loading = true;
  try {
    const res = await fetch(
      `/api/steam/accounts/${encodeURIComponent(dialog.steamId)}/${dialog.tab}?page=${page || 1}&pageSize=${dialog.pageSize}&q=${encodeURIComponent(dialog.q.trim())}`,
      { credentials: 'same-origin' },
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const list = dialog.tab === 'library' ? data.games : data.items;
    dialog.items = list || [];
    dialog.total = data.total ?? 0;
    dialog.page = data.page ?? 1;
    dialog.pageSize = data.pageSize ?? 10;
    dialog.pages = Math.max(1, Math.ceil(dialog.total / dialog.pageSize));
  } catch (e) {
    ElMessage.error(e.message || '加载失败');
  } finally {
    dialog.loading = false;
  }
}

// 未保存修改守卫：切菜单/离开路由时提示
const unregister = registerUnsavedSource({
  id: 'profile',
  label: '个人资料',
  isDirty: () => dirty.value,
  save,
  discard: () => {
    dirty.value = false;
    load();
  },
});
onBeforeUnmount(() => {
  unregister();
  clearEmailTimer();
});

onMounted(load);
</script>

<style scoped>
.profile-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--space-14);
  min-width: 0;
  padding-bottom: var(--space-24);
}
.profile-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-12);
}
.avatar-row {
  display: flex;
  gap: var(--space-16);
  align-items: flex-start;
  padding-bottom: var(--space-12);
  border-bottom: 1px dashed var(--border);
}
.avatar-box {
  width: 84px;
  height: 84px;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--brand), #3e4fd8);
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 30px;
  font-weight: 700;
  color: #fff;
  border: 2px solid var(--border-2);
  cursor: pointer;
  overflow: hidden;
}
.avatar-box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.avatar-edit {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--panel);
}
.avatar-side {
  flex: 1;
  min-width: 0;
}
.avatar-actions {
  display: flex;
  gap: var(--space-8);
  align-items: center;
}
.hidden-input {
  display: none;
}
.grid2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-12);
}
.field label {
  display: block;
  font-size: var(--font-12);
  color: var(--fg-muted);
  margin-bottom: var(--space-6);
}
.req {
  color: var(--danger);
}
.hint {
  color: var(--fg-subtle);
  font-size: var(--font-11);
  margin-top: var(--space-4);
}
.hint.pad {
  padding-top: var(--space-8);
  margin-top: 0;
}
.ro-input {
  background: var(--panel-2);
  border: 1px solid var(--border-2);
  border-radius: var(--radius-9);
  padding: 8px 11px;
  color: var(--fg);
  font-size: var(--font-13);
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: var(--space-8);
}
.ro-input.muted {
  color: var(--fg-subtle);
}
.bio-field {
  margin-top: var(--space-2);
}
/* EZ 批：Tab 内首行说明（必填提示 / Steam 账号合计），demo 无标题行、说明行顶格 */
.tab-note {
  margin: 0;
}
.tab-note b {
  color: var(--fg);
}
.profile-tabs :deep(.el-tabs__content) {
  padding-top: var(--space-10);
}
.steam-list {
  display: flex;
  flex-direction: column;
}
.steam-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 0;
  border-top: 1px dashed var(--border);
}
.steam-row:first-of-type {
  border-top: 0;
  padding-top: 0;
}
.sav {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-9);
  background: linear-gradient(135deg, var(--brand), #3e4fd8);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: var(--font-13);
  font-weight: 700;
  flex: none;
}
.steam-row .name {
  flex: 1;
  min-width: 0;
}
.nm-line {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.nm-line b {
  font-size: var(--font-13);
  font-weight: 600;
}
.steam-row .id {
  color: var(--fg-subtle);
  font-size: var(--font-11);
}
/* EZ 批：每账号一行的游戏库统计（已拥有/愿望单/最近同步），与 demo 一致 */
.row-stats {
  display: flex;
  gap: var(--space-16);
  margin-top: 6px;
  font-size: var(--font-11);
  color: var(--fg-subtle);
}
.row-stats b {
  font-size: var(--font-13);
  color: var(--fg);
  margin-left: 4px;
}
.row-stats b.sync {
  font-size: var(--font-12);
  font-weight: 500;
}
.def {
  font-size: var(--font-10);
  color: var(--success);
  border: 1px solid var(--border);
  background: var(--panel-2);
  border-radius: var(--radius-pill);
  padding: 0 7px;
}
.steam-row .ops {
  display: flex;
  gap: var(--space-8);
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  flex: none;
}
.bind-row {
  padding-top: var(--space-8);
}
.switch-row {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  font-size: var(--font-13);
  min-height: 34px;
}
/* DQ 决策 4（EZ 批延续）：统计三项卡片（本站愿望单/到价提醒/史低命中）；已拥有/愿望单合计在 Steam 账号 Tab 说明行 */
.stats3 {
  display: flex;
  gap: var(--space-10);
}
.stat3 {
  flex: 1 1 0;
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-12);
  padding: var(--space-12);
}
.stat3 .k {
  font-size: var(--font-12);
  color: var(--fg-subtle);
}
.stat3 .v {
  font-size: var(--font-20);
  font-weight: 800;
  margin-top: var(--space-4);
}
/* EZ 批：保存/取消固定底部（所有 Tab 共用；Web 与手机端一致，demo 的 foot-bar/p-save） */
.profile-foot {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  justify-content: flex-end;
  gap: var(--space-10);
  padding: var(--space-10) 0 var(--space-4);
  background: linear-gradient(180deg, transparent, var(--bg) 45%);
}
/* 弹窗 */
.d-tag {
  color: var(--fg-subtle);
  font-size: var(--font-11);
  margin-bottom: var(--space-4);
}
.d-toolbar {
  display: flex;
  gap: var(--space-8);
  padding: var(--space-10) 0;
}
.d-toolbar .el-input {
  flex: 1;
}
.d-list {
  min-height: 180px;
  max-height: 46vh;
  overflow: auto;
}
.grow {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 2px;
  border-top: 1px solid var(--border);
}
.gcover {
  width: 56px;
  height: 26px;
  border-radius: var(--radius-6);
  background: var(--panel-2);
  object-fit: cover;
  flex: none;
}
.gname {
  flex: 1;
  min-width: 0;
  font-size: var(--font-13);
}
.gname .en {
  color: var(--fg-subtle);
  font-size: var(--font-11);
}
.gp {
  font-size: var(--font-12);
  color: var(--brand);
  white-space: nowrap;
}
.gp s {
  color: var(--fg-subtle);
  margin-left: 6px;
}
.d-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: var(--space-10);
  color: var(--fg-subtle);
  font-size: var(--font-11);
  gap: var(--space-10);
  flex-wrap: wrap;
}
/* 更换登录邮箱对话框（CZ，对齐 demo：步骤指示 + 警告条 + 当前邮箱只读 + 新邮箱/验证码两行） */
.mail-op {
  margin-left: auto;
}
.mail-step {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  font-size: var(--font-12);
  color: var(--fg-subtle);
  margin-bottom: var(--space-12);
}
.mail-step .mdot {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  font-size: var(--font-11);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.mail-step .mdot.off {
  background: var(--panel-3, #26334f);
  color: var(--fg-muted);
}
.mail-step .msep {
  color: var(--fg-subtle);
}
.mail-warn {
  background: var(--warn-bg, #2a2113);
  border: 1px solid var(--warn-border, #5a4520);
  color: var(--warn-fg, #ffe3b8);
  border-radius: var(--radius-9);
  padding: var(--space-8) var(--space-10);
  font-size: var(--font-12);
  margin-bottom: var(--space-12);
}
.mail-field {
  margin-bottom: var(--space-12);
}
.mail-field label {
  display: block;
  font-size: var(--font-12);
  color: var(--fg-muted);
  margin-bottom: var(--space-6);
}
.mail-line {
  display: flex;
  gap: var(--space-8);
}
.mail-line .el-input {
  flex: 1;
}
.mail-box {
  background: var(--panel-2);
  border: 1px solid var(--border-2);
  border-radius: var(--radius-9);
  padding: 8px 11px;
  font-size: var(--font-13);
  min-height: 34px;
  display: flex;
  align-items: center;
}
.mail-box.ro {
  color: var(--fg-subtle);
  background: var(--panel-2);
}
.mail-error {
  color: var(--danger);
  font-size: var(--font-12);
  margin-top: var(--space-4);
}
/* 移动端（demo：单列、卡片吸底保存条、Tab 横向滚动） */
@media (max-width: 768px) {
  .grid2 {
    grid-template-columns: 1fr;
  }
  .avatar-box {
    width: 76px;
    height: 76px;
    font-size: 26px;
  }
  /* EZ 批：手机端 Tab 横向滚动（m-shell 已提供，这里兜底独立使用场景） */
  .profile-tabs :deep(.el-tabs__nav-wrap) {
    overflow-x: auto;
    scrollbar-width: none;
  }
  .profile-tabs :deep(.el-tabs__nav-wrap::-webkit-scrollbar) {
    display: none;
  }
  .profile-foot {
    padding: var(--space-10) 0 var(--space-4);
    background: linear-gradient(180deg, transparent, var(--bg));
  }
  .steam-row {
    flex-wrap: wrap;
  }
  /* FE 批（docs/PROFILE-STEAM-ACTIONS.md §2.3）：手机端同步按钮并入操作区——
     六个按钮排 2×N 网格（2 列），触摸目标 ≥44px；覆盖 el-button 相邻默认 margin-left。 */
  .steam-row .ops {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-8);
  }
  .steam-row .ops .el-button {
    margin-left: 0;
    min-height: 44px;
    width: 100%;
  }
  .stats3 {
    flex-direction: column;
  }
}
</style>
