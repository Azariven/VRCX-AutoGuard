<script setup>
import { computed, onMounted, ref } from 'vue';
import {
  initAutoGuardStore, setAutoGuardEnabled, setAutoGuardPreviewOnly, setAutoGuardRule,
  addAutoGuardWhitelist, removeAutoGuardWhitelist, importAutoGuardWhitelistJson, exportAutoGuardWhitelistJson,
  recordAutoGuardPendingFriend, dismissAutoGuardPendingFriend, setAutoGuardFriendReviewSettings, useAutoGuardDashboardState
} from '../../autoguard/dashboardStore.js';

const state = useAutoGuardDashboardState();
const whitelistInput = ref('');
const whitelistSearch = ref('');
const whitelistImportText = ref('');
const whitelistExportText = ref('');
const whitelistMessage = ref('');
const filteredWhitelist = computed(() => {
  const query = whitelistSearch.value.trim().toLowerCase();
  return state.whitelist.filter(userId => !query || userId.toLowerCase().includes(query));
});
const recentEvents = computed(() => [...state.events].slice(-100).reverse());
const statusText = computed(() => state.enabled ? '防護已啟用' : '防護已停用');
const pipelineLabel = computed(() => ({ connected: 'VRCX 正常事件流程已連線', paused: 'VRCX 流程暫停', disposed: 'VRCX 流程已停止' }[state.vrcxPipelineStatus] || '等待 VRCX 正常事件流程'));
const eventLabel = event => ({
  blocked: '封鎖成功', error: '封鎖失敗', scanned: '已掃描', preview: '預覽命中（未封鎖）',
  'no-match': '未命中規則', 'pending-approval': '待你確認白名單',
  'awaiting-profile': '等待個人檔案', 'anomaly-rescan': '異常重掃',
  'world-entered': '已切換房間', 'roster-synced': '房間名單已同步',
  'player-joined': '玩家進房', 'player-left': '玩家離房',
  'player-join-skipped': '玩家事件未納入掃描',
  'roster-player-skipped': '名單缺少有效 User ID',
  'profile-fetch-error': '個人檔案取得失敗',
  'scan-error': '掃描失敗，可重試',
  'match-not-confirmed': '第二次資料未確認命中',
  'match-disabled': '命中但防護執行已停用',
  'room-cleared': 'VRCX 已清空目前房間',
  'player-join-ignored': '忽略不屬於目前房間的進房事件',
  'pipeline-dispatch-error': 'VRCX 流程事件轉交失敗',
  'whitelisted-skipped': '白名單略過自動掃描',
  'friend-review-action-skipped': '白名單略過好友審核處理'
}[event.action] || event.action || '事件');
const eventClass = event => event.action === 'blocked' ? 'success' : event.action === 'error' ? 'danger' : 'muted';
const formatTime = value => value ? new Date(value).toLocaleString() : '';
const onToggleEnabled = event => setAutoGuardEnabled(!!event.currentTarget?.checked);
const onTogglePreviewOnly = event => setAutoGuardPreviewOnly(!!event.currentTarget?.checked);
const onToggleRule = (domain, event) => setAutoGuardRule(domain, !!event.currentTarget?.checked);
const onToggleReview = event => setAutoGuardFriendReviewSettings({ autoBlockEnabled: !!event.currentTarget?.checked });
const onAddWhitelistManually = async () => {
  const userId = whitelistInput.value.trim();
  const added = await addAutoGuardWhitelist(userId);
  whitelistMessage.value = added ? '已加入白名單。' : 'User ID 格式不正確，請確認完整 usr_ UUID。';
  if (added) whitelistInput.value = '';
};
const onImportWhitelist = async () => {
  try {
    const result = await importAutoGuardWhitelistJson(whitelistImportText.value);
    whitelistMessage.value = `匯入完成：新增 ${result.imported} 筆，目前共 ${result.total} 筆。`;
    whitelistImportText.value = '';
  } catch (error) {
    whitelistMessage.value = `匯入失敗：${String(error?.message || error)}`;
  }
};
const onExportWhitelist = () => {
  whitelistExportText.value = exportAutoGuardWhitelistJson();
  whitelistMessage.value = '已產生 JSON；可複製下方內容保存。';
};
const onInviteSlotChange = event => {
  const value = event.currentTarget?.value ?? '';
  setAutoGuardFriendReviewSettings({ inviteMessageSlot: value === '' ? null : Math.max(0, Math.min(10, Number(value))) });
};
onMounted(() => { void initAutoGuardStore(); });
</script>

<template>
  <section class="autoguard">
    <header class="autoguard__header">
      <div><h2>AutoGuard 防護中心</h2><p>以目前所在世界為掃描核心；不掃描不在房間內的好友</p></div>
      <label class="toggle"><input type="checkbox" :checked="state.enabled" @change="onToggleEnabled"><span>{{ statusText }}</span></label>
    </header>
    <section class="autoguard__pipeline" :class="'pipeline--' + state.vrcxPipelineStatus">
      <div>
        <strong>{{ pipelineLabel }}</strong>
        <p>{{ state.vrcxPipelineReason }}</p>
        <small>{{ state.vrcxPipelineSource || 'VRCX 原生協調器' }}<span v-if="state.vrcxPipelineLastEventAt"> · {{ formatTime(state.vrcxPipelineLastEventAt) }}</span></small>
      </div>
    </section>
    <div class="autoguard__stats">
      <article><strong>{{ state.scannedCount }}</strong><span>掃描次數</span></article>
      <article><strong>{{ state.blockedCount }}</strong><span>封鎖成功</span></article>
      <article><strong>{{ state.failedCount }}</strong><span>封鎖失敗</span></article>
    </div>
    <section class="autoguard__rules">
      <h3>目前房間掃描狀態</h3>
      <div class="autoguard__room-stats">
        <article><strong>{{ state.trackedPlayers }}</strong><span>追蹤中的玩家</span></article>
        <article><strong>{{ state.scannedPlayers }}</strong><span>已掃描玩家</span></article>
        <article><strong>{{ state.pendingProfiles }}</strong><span>等待個人檔案</span></article>
        <article><strong>{{ state.inFlightScans }}</strong><span>掃描處理中</span></article>
      </div>
      <p class="empty">目前房間：{{ state.roomLocation || '尚未收到房間事件' }}</p>
      <p class="empty">最後事件：{{ state.roomLastEventAt ? formatTime(state.roomLastEventAt) : '尚無房間事件' }}</p>
    </section>
    <section class="autoguard__rules">
      <h3>防護執行模式</h3>
      <label class="rule">
        <span>預覽模式（只記錄命中，不送出封鎖）<small>預設開啟；關閉後才會依啟用規則送出封鎖請求</small></span>
        <input type="checkbox" :checked="state.previewOnly" @change="onTogglePreviewOnly">
      </label>
    </section>
    <section class="autoguard__rules">
      <h3>自動封鎖規則</h3>
      <label v-for="domain in ['hexed.cc', 'oversee.lol']" :key="domain" class="rule">
        <span><code>{{ domain }}</code><small>Bio 或 Bio Links 命中時封鎖</small></span>
        <input type="checkbox" :checked="state.rules[domain]" @change="onToggleRule(domain, $event)">
      </label>
    </section>
    <section class="autoguard__rules">
      <h3>新好友逾時審核</h3>
      <p>新增好友滿 30 分鐘提醒；提醒後再給你 5 分鐘確認。自動封鎖預設關閉。</p>
      <label class="rule"><span>啟用逾時自動封鎖（需先設定邀請訊息範本）</span>
        <input type="checkbox"  :checked="Boolean(state.friendReviewSettings?.autoBlockEnabled)"
          @change="onToggleReview">
      </label>
      <label class="rule"><span>邀請訊息範本 Slot（0–10）<small>請先在 VRCX 邀請訊息設定中建立指定警告文字，再填入對應 Slot</small></span>
        <input type="number" min="0" max="10" :value="state.friendReviewSettings?.inviteMessageSlot ?? ''"
          @change="onInviteSlotChange">
      </label>
      <p class="empty">若無法取得目前房間，或邀請訊息傳送失敗，系統不得假裝已通知；不會在未送出通知時執行封鎖。</p>
    </section>
    <section class="autoguard__activity">
      <h3>新好友｜待你檢查並決定是否加入白名單 <small>{{ state.pendingFriends.length }}</small></h3>
      <p v-if="!state.pendingFriends.length" class="empty">目前沒有待審核的新好友。</p>
      <ol v-else><li v-for="item in state.pendingFriends" :key="item.userId">
        <div><strong>{{ item.displayName || item.userId }}</strong><span>{{ item.userId }} · 新增來源：{{ item.source === 'unknown' ? '未知' : item.source }}</span><time>{{ formatTime(item.timestamp) }}</time></div>
        <div class="actions"><button @click="addAutoGuardWhitelist(item.userId)">確認是我手動新增（加入白名單）</button><button class="remove" @click="dismissAutoGuardPendingFriend(item.userId)">暫不加入</button></div>
      </li></ol>
    </section>
    <section class="autoguard__activity">
      <h3>安全候選｜等待手動加入白名單 <small>{{ state.pendingApprovals.length }}</small></h3>
      <p v-if="!state.pendingApprovals.length" class="empty">目前沒有待確認的安全候選。</p>
      <ol v-else><li v-for="item in state.pendingApprovals" :key="item.userId">
        <div><strong>{{ item.displayName || item.userId }}</strong><span>{{ item.userId }}</span><time>{{ formatTime(item.timestamp) }}</time></div>
        <button @click="addAutoGuardWhitelist(item.userId)">確認安全並加入</button>
      </li></ol>
    </section>
    <section class="autoguard__activity whitelist-manager">
      <h3>白名單管理 <small>{{ state.whitelist.length }} 位</small></h3>
      <p class="empty">正式白名單完全豁免自動掃描與封鎖；待審核候選仍會正常掃描，需由你手動確認後才會加入。</p>
      <div class="whitelist-add">
        <input v-model.trim="whitelistInput" type="text" placeholder="輸入完整 VRChat User ID（usr_...）" @keydown.enter.prevent="onAddWhitelistManually">
        <button @click="onAddWhitelistManually">直接新增</button>
      </div>
      <div class="whitelist-add">
        <input v-model.trim="whitelistSearch" type="search" placeholder="搜尋白名單 User ID">
        <span class="empty">顯示 {{ filteredWhitelist.length }} / {{ state.whitelist.length }}</span>
      </div>
      <p v-if="whitelistMessage" class="empty">{{ whitelistMessage }}</p>
      <p v-if="!filteredWhitelist.length" class="empty">{{ state.whitelist.length ? '沒有符合的 User ID。' : '尚未加入白名單。' }}</p>
      <ol v-else><li v-for="userId in filteredWhitelist" :key="userId">
        <strong>{{ userId }}</strong><button class="remove" @click="removeAutoGuardWhitelist(userId)">移除</button>
      </li></ol>
      <details class="whitelist-transfer">
        <summary>JSON 匯入／匯出</summary>
        <textarea v-model="whitelistImportText" rows="4" placeholder='貼上 JSON 陣列，例如 ["usr_..."]，或 {"whitelist":["usr_..."]}'></textarea>
        <div class="actions">
          <button @click="onImportWhitelist" :disabled="!whitelistImportText.trim()">匯入並合併</button>
          <button @click="onExportWhitelist">產生匯出 JSON</button>
        </div>
        <textarea v-if="whitelistExportText" :value="whitelistExportText" rows="5" readonly aria-label="白名單匯出 JSON"></textarea>
      </details>
    </section>
    <section class="autoguard__activity">
      <h3>最近活動 <small>最多保留 200 筆</small></h3>
      <p v-if="!recentEvents.length" class="empty">尚無事件紀錄。</p>
      <ol v-else><li v-for="event in recentEvents" :key="event.id">
        <div><strong>{{ event.displayName || event.userId || '未知使用者' }}</strong>
          <span>{{ event.matchedDomains?.join(', ') || event.reason || event.error || '' }}</span><time>{{ formatTime(event.timestamp) }}</time></div>
        <b :class="'tag--' + eventClass(event)">{{ eventLabel(event) }}</b>
      </li></ol>
    </section>
  </section>
</template>

<style scoped>
.autoguard{display:grid;gap:18px;padding:24px;max-width:1100px;color:var(--foreground)}
.autoguard__pipeline{border:1px solid var(--border);border-radius:12px;padding:14px 16px;background:var(--card);display:flex;align-items:center;gap:10px}
.autoguard__pipeline strong{font-size:.95rem}.autoguard__pipeline p{margin-top:4px}.autoguard__pipeline small{display:block;margin-top:5px;opacity:.65}
.pipeline--connected{border-left:4px solid #16a34a}.pipeline--paused{border-left:4px solid #d97706}.pipeline--waiting{border-left:4px solid var(--border)}
.autoguard__header{display:flex;align-items:center;justify-content:space-between;gap:16px}
h2,h3,p{margin:0}h2{font-size:1.4rem}h3{font-size:1rem;margin-bottom:12px}
.autoguard__header p,.empty{opacity:.7;margin-top:5px}
.autoguard__stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.autoguard__stats article,.autoguard__rules,.autoguard__activity{border:1px solid var(--border);border-radius:12px;padding:16px}
.autoguard__stats article,.autoguard__room-stats article{display:grid;gap:5px}.autoguard__stats strong,.autoguard__room-stats strong{font-size:1.7rem}.autoguard__stats span,.autoguard__room-stats span,.rule small{font-size:.85rem;opacity:.7}.autoguard__room-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:12px}.autoguard__room-stats article{border:1px solid var(--border);border-radius:10px;padding:12px}
.toggle,.rule{display:flex;align-items:center;gap:10px}.toggle{font-weight:600}
.rule{justify-content:space-between;padding:12px 0;border-top:1px solid var(--border)}.rule span{display:grid;gap:5px}.rule input,.toggle input{width:18px;height:18px}
.autoguard__activity ol{list-style:none;padding:0;margin:0}
.autoguard__activity li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-top:1px solid var(--border)}
.autoguard__activity li div{display:grid;gap:4px;min-width:0}.autoguard__activity li span,.autoguard__activity time{font-size:.85rem;opacity:.7;overflow-wrap:anywhere}
.autoguard__activity h3 small{font-size:.8rem;opacity:.6;font-weight:400;margin-left:8px}
.autoguard .actions{display:flex;gap:8px;flex-wrap:wrap}.autoguard button{border:1px solid var(--border);border-radius:8px;padding:7px 10px;background:transparent;color:inherit;cursor:pointer}
.autoguard .remove{opacity:.7}.whitelist-add{display:flex;gap:8px;align-items:center;margin:10px 0}.whitelist-add input,.whitelist-transfer textarea{width:100%;min-width:0;border:1px solid var(--border);border-radius:8px;padding:9px;background:var(--card);color:inherit}.whitelist-transfer{margin-top:12px;border-top:1px solid var(--border);padding-top:12px}.whitelist-transfer summary{cursor:pointer;font-weight:600}.whitelist-transfer textarea{display:block;margin:10px 0;resize:vertical}.whitelist-transfer button:disabled{opacity:.4;cursor:not-allowed}.tag--success{color:#16834a}.tag--danger{color:#c43d3d}.tag--muted{opacity:.7}
@media(max-width:800px){.autoguard__room-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.whitelist-add{align-items:stretch;flex-direction:column}.autoguard__header{align-items:flex-start;flex-direction:column}.autoguard__stats{grid-template-columns:1fr}.autoguard__room-stats{grid-template-columns:1fr}.autoguard__activity li{align-items:flex-start;flex-direction:column}}
</style>
