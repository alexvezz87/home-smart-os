<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useAdminStore } from '../stores/adminStore';

const store = useAdminStore();

const source = ref('all');
const level = ref('all');
const selectedModule = ref('all');
const search = ref('');

const loading = ref(false);
const errorMsg = ref('');
const logs = ref([]);
const availableModules = ref([]);
const archiveStatus = ref(null);
const archives = ref([]);
const selectedArchive = ref('');

const isPaused = ref(false);
const autoScroll = ref(false);
const pausedQueue = ref([]);
const sseState = ref('connecting'); // 'connected' | 'connecting' | 'disconnected' | 'historic'
const expandedMetaIds = ref(new Set());
const copiedId = ref(null);

const feedRef = ref(null);
let eventSource = null;
let searchDebounceTimer = null;

function extractModuleClient(message, fallbackSource = 'system') {
  let text = String(message || '').trim();
  const ignoredRe = /^(?:\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}\.\d{3}\]|\[(?:INF|WRN|ERR|ACT)\]|\[#\d+\])\s*/i;
  while (ignoredRe.test(text)) {
    text = text.replace(ignoredRe, '').trim();
  }
  const match = text.match(/^\[([^\]]+)\]/);
  if (match && match[1]) {
    const candidate = match[1].trim();
    if (candidate) return candidate;
  }
  return String(fallbackSource || 'system').trim() || 'system';
}

function mergeModules(list) {
  if (!Array.isArray(list) || list.length === 0) return;
  const set = new Set(availableModules.value);
  for (const mod of list) {
    const clean = String(mod || '').trim();
    if (clean) set.add(clean);
  }
  availableModules.value = Array.from(set).sort((a, b) => a.localeCompare(b, 'it', { sensitivity: 'base' }));
}

function ensureLogSummary() {
  if (!store.homeSnapshot || typeof store.homeSnapshot !== 'object') {
    store.homeSnapshot = {};
  }
  if (!store.homeSnapshot.logSummary || typeof store.homeSnapshot.logSummary !== 'object') {
    store.homeSnapshot.logSummary = { errorCount: 0, memoryCount: 0 };
  }
}

function syncSidebarLogSummaryFromStatus(status) {
  if (!status || typeof status !== 'object') return;
  ensureLogSummary();
  store.homeSnapshot.logSummary = {
    errorCount: Number(status.errorCount || 0),
    memoryCount: Number(status.memoryCount || 0)
  };
}

function incrementSidebarSummaryForEntry(entry) {
  ensureLogSummary();
  const prev = store.homeSnapshot.logSummary;
  const isWarnOrErr = entry?.level === 'error' || entry?.level === 'warn';
  store.homeSnapshot.logSummary = {
    memoryCount: Math.min(500, Number(prev.memoryCount || 0) + 1),
    errorCount: Number(prev.errorCount || 0) + (isWarnOrErr ? 1 : 0)
  };
}

const filteredLogs = computed(() => {
  const q = search.value.trim().toLowerCase();
  const mod = selectedModule.value;
  const lvl = level.value;

  return logs.value.filter((entry) => {
    if (lvl !== 'all' && entry.level !== lvl) return false;
    const entryMod = entry.module || extractModuleClient(entry.message, entry.source);
    if (mod !== 'all' && entryMod.toLowerCase() !== mod.toLowerCase()) return false;
    if (q) {
      const hay = `${entry.message || ''} ${entry.action || ''} ${entry.source || ''} ${entryMod}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

const visibleWarnErrorCount = computed(() => (
  filteredLogs.value.filter((e) => e.level === 'error' || e.level === 'warn').length
));

const archiveStatusText = computed(() => {
  const st = archiveStatus.value;
  if (!st) return 'Backup 01:00 · Retention DB: 2 giorni';
  const hour = String(st.archiveHourRome ?? 1).padStart(2, '0');
  const retention = st.retentionDays ?? 2;
  const lastRun = st.lastRunAt ? new Date(st.lastRunAt).toLocaleString('it-IT') : 'mai eseguita';
  return `Backup ${hour}:00 · Retention DB: ${retention} giorni · Ultima archiviazione: ${lastRun}`;
});

const sseBadge = computed(() => {
  if (source.value !== 'all') {
    return { label: 'Storico', cls: 'bg-slate-800 text-slate-300 border-slate-700', dot: 'bg-slate-400' };
  }
  if (isPaused.value) {
    return { label: 'In Pausa', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35', dot: 'bg-amber-400' };
  }
  if (sseState.value === 'connected') {
    return { label: 'Live SSE', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35', dot: 'bg-emerald-400 animate-pulse' };
  }
  if (sseState.value === 'connecting') {
    return { label: 'Connessione...', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35', dot: 'bg-cyan-400 animate-pulse' };
  }
  return { label: 'Disconnesso', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35', dot: 'bg-rose-400' };
});

function closeSse() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function scrollFeedToTop() {
  if (!autoScroll.value || !feedRef.value) return;
  nextTick(() => {
    if (feedRef.value) {
      feedRef.value.scrollTop = 0;
    }
  });
}

function openSse() {
  closeSse();
  if (source.value !== 'all' || typeof EventSource === 'undefined') {
    sseState.value = 'historic';
    return;
  }

  sseState.value = 'connecting';
  eventSource = new EventSource('/api/admin/logs/stream');

  eventSource.addEventListener('connected', (evt) => {
    sseState.value = 'connected';
    try {
      const payload = JSON.parse(evt.data || '{}');
      if (Array.isArray(payload.modules)) mergeModules(payload.modules);
      if (payload.status) syncSidebarLogSummaryFromStatus(payload.status);
    } catch (_) {}
  });

  eventSource.addEventListener('log', (evt) => {
    sseState.value = 'connected';
    try {
      const entry = JSON.parse(evt.data || '{}');
      if (!entry || !entry.id) return;
      if (!entry.module) {
        entry.module = extractModuleClient(entry.message, entry.source);
      }
      mergeModules([entry.module]);
      incrementSidebarSummaryForEntry(entry);

      if (isPaused.value) {
        pausedQueue.value.unshift(entry);
        if (pausedQueue.value.length > 500) pausedQueue.value.length = 500;
        return;
      }

      if (!logs.value.some((l) => l.id === entry.id)) {
        logs.value.unshift(entry);
        if (logs.value.length > 500) logs.value.length = 500;
        scrollFeedToTop();
      }
    } catch (_) {}
  });

  eventSource.onerror = () => {
    sseState.value = 'disconnected';
  };
}

async function fetchLogs() {
  loading.value = true;
  errorMsg.value = '';
  try {
    if (source.value === 'archive') {
      const arcRes = await fetch('/api/admin/logs/archives').then((r) => r.json());
      if (!arcRes.success) throw new Error(arcRes.error || 'Errore lista archivi');
      archives.value = arcRes.archives || [];
      if (arcRes.status) archiveStatus.value = arcRes.status;

      if (!selectedArchive.value || !archives.value.some((a) => a.fileName === selectedArchive.value)) {
        selectedArchive.value = archives.value[0]?.fileName || '';
      }

      if (selectedArchive.value) {
        const qs = new URLSearchParams({
          level: level.value,
          module: selectedModule.value,
          search: search.value.trim(),
          limit: '300'
        }).toString();
        const detail = await fetch(`/api/admin/logs/archives/${encodeURIComponent(selectedArchive.value)}?${qs}`).then((r) => r.json());
        if (!detail.success) throw new Error(detail.error || 'Errore lettura archivio');
        const items = (detail.items || []).map((it) => ({
          ...it,
          module: it.module || extractModuleClient(it.message, it.source || 'archive')
        }));
        logs.value = items;
        mergeModules(items.map((it) => it.module));
      } else {
        logs.value = [];
      }
    } else {
      const qs = new URLSearchParams({
        source: source.value,
        level: source.value === 'all' ? 'all' : level.value,
        module: source.value === 'all' ? 'all' : selectedModule.value,
        search: source.value === 'all' ? '' : search.value.trim(),
        limit: source.value === 'all' ? '300' : '150'
      }).toString();
      const res = await fetch(`/api/admin/logs?${qs}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Errore caricamento log');

      const items = (json.items || []).map((it) => ({
        ...it,
        module: it.module || extractModuleClient(it.message, it.source)
      }));
      logs.value = items;
      if (Array.isArray(json.modules)) mergeModules(json.modules);
      mergeModules(items.map((it) => it.module));
      if (json.archiveStatus) archiveStatus.value = json.archiveStatus;
      if (json.status) syncSidebarLogSummaryFromStatus(json.status);
    }
  } catch (err) {
    errorMsg.value = err.message || 'Impossibile caricare il registro eventi';
  } finally {
    loading.value = false;
  }
}

function togglePause() {
  if (!isPaused.value) {
    isPaused.value = true;
    return;
  }
  resumeLiveTail();
}

function resumeLiveTail() {
  isPaused.value = false;
  if (pausedQueue.value.length > 0) {
    const existingIds = new Set(logs.value.map((l) => l.id));
    const toAdd = pausedQueue.value.filter((l) => !existingIds.has(l.id));
    logs.value = [...toAdd, ...logs.value].slice(0, 500);
    pausedQueue.value = [];
    scrollFeedToTop();
  }
}

function filterByModule(mod) {
  if (!mod) return;
  selectedModule.value = selectedModule.value === mod ? 'all' : mod;
}

function toggleMeta(id) {
  const next = new Set(expandedMetaIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedMetaIds.value = next;
}

async function copyRow(entry) {
  const ts = entry.formattedTimestamp || entry.timestamp || '';
  const lvl = String(entry.level || 'info').toUpperCase();
  const mod = entry.module || entry.source || 'system';
  const metaStr = entry.meta ? ` ${JSON.stringify(entry.meta)}` : '';
  const line = `[${ts}] [${lvl}] [${mod}] ${entry.message || ''}${metaStr}`;
  try {
    await navigator.clipboard.writeText(line);
    copiedId.value = entry.id;
    setTimeout(() => {
      if (copiedId.value === entry.id) copiedId.value = null;
    }, 1500);
  } catch (_) {
    window.showToast?.('Impossibile copiare negli appunti', 'warning');
  }
}

function formatExportTimestamp() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

function exportVisible(format = 'log') {
  const rows = filteredLogs.value;
  if (rows.length === 0) {
    window.showToast?.('Nessun log visibile da esportare', 'warning');
    return;
  }

  let content = '';
  let mime = 'text/plain;charset=utf-8';
  const ext = format === 'json' ? 'json' : 'log';

  if (format === 'json') {
    content = JSON.stringify(rows, null, 2);
    mime = 'application/json;charset=utf-8';
  } else {
    content = rows.map((it) => {
      const ts = it.formattedTimestamp || it.timestamp || '';
      const lvl = String(it.level || 'info').toUpperCase();
      const mod = it.module || it.source || 'system';
      const meta = it.meta ? ` ${JSON.stringify(it.meta)}` : '';
      return `[${ts}] [${lvl}] [${mod}] ${it.message || ''}${meta}`;
    }).join('\n') + '\n';
  }

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `home-smart-os-logs-${formatExportTimestamp()}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  window.showToast?.(`Esportati ${rows.length} log (.${ext})`, 'success');
}

function downloadLogArchive(ext = 'log') {
  if (!selectedArchive.value) {
    window.showToast?.('Seleziona prima un file archivio', 'warning');
    return;
  }
  window.open(`/api/admin/logs/archives/${encodeURIComponent(selectedArchive.value)}?download=1&ext=${encodeURIComponent(ext)}`, '_blank');
}

async function runLogArchiveNow() {
  try {
    window.showToast?.('Archiviazione e pulizia log in corso...', 'info');
    const res = await fetch('/api/admin/logs/archive-now', { method: 'POST' });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || 'Errore archiviazione');
    const d = json.data || {};
    if (json.status) archiveStatus.value = json.status;
    window.showToast?.(`Archiviati ${d.exportedCount || 0} log, eliminati ${d.deletedCount || 0} record da DB`, 'success');
    await fetchLogs();
  } catch (err) {
    window.showToast?.(`Errore archiviazione: ${err.message}`, 'error');
  }
}

async function clearMemoryBuffer() {
  const ok = window.confirm('Svuotare il buffer dei log in RAM? I log salvati su Database TiDB e gli archivi giornalieri su disco resteranno intatti.');
  if (!ok) return;
  try {
    const res = await fetch('/api/admin/logs/clear', { method: 'POST' });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || 'Errore svuotamento buffer');
    logs.value = [];
    pausedQueue.value = [];
    if (json.status) syncSidebarLogSummaryFromStatus(json.status);
    else {
      ensureLogSummary();
      store.homeSnapshot.logSummary = { errorCount: 0, memoryCount: 0 };
    }
    window.showToast?.(`Buffer RAM svuotato (${json.clearedCount || 0} voci rimosse)`, 'success');
  } catch (err) {
    window.showToast?.(`Errore svuotamento buffer: ${err.message}`, 'error');
  }
}

function levelBadgeClass(lvl) {
  if (lvl === 'error') return 'bg-rose-500/20 text-rose-300 border-rose-500/35';
  if (lvl === 'warn') return 'bg-amber-500/20 text-amber-300 border-amber-500/35';
  if (lvl === 'action') return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/35';
  return 'bg-slate-800 text-slate-300 border-slate-700';
}

watch(source, async (newSrc) => {
  pausedQueue.value = [];
  isPaused.value = false;
  await fetchLogs();
  if (newSrc === 'all') {
    openSse();
  } else {
    closeSse();
    sseState.value = 'historic';
  }
});

watch([level, selectedModule, selectedArchive], () => {
  if (source.value !== 'all') {
    fetchLogs();
  }
});

watch(search, () => {
  if (source.value === 'all') return;
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    fetchLogs();
  }, 260);
});

onMounted(async () => {
  await fetchLogs();
  if (source.value === 'all') {
    openSse();
  }
});

onBeforeUnmount(() => {
  closeSse();
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
});
</script>

<template>
  <div class="glass-card rounded-2xl p-4 sm:p-5 border border-purple-500/25 space-y-4">
    <!-- Header & Status -->
    <div class="flex items-start justify-between flex-wrap gap-3 border-b border-slate-800 pb-3.5">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-2xl bg-purple-500/15 text-purple-400 border border-purple-500/30 flex items-center justify-center text-xl shadow-lg shadow-purple-500/10 shrink-0">
          <i class="fa-solid fa-terminal"></i>
        </div>
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <h3 class="text-base font-bold text-white tracking-tight">Log &amp; Diagnostica</h3>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center gap-1.5" :class="sseBadge.cls">
              <span class="w-1.5 h-1.5 rounded-full" :class="sseBadge.dot"></span>
              {{ sseBadge.label }}
            </span>
          </div>
          <p class="text-[11px] text-slate-400 font-mono mt-0.5">{{ archiveStatusText }}</p>
        </div>
      </div>

      <!-- Contatori rapidi -->
      <div class="flex items-center gap-2 flex-wrap text-[11px]">
        <span class="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 font-mono">
          {{ filteredLogs.length }} visibili
        </span>
        <span
          class="px-2.5 py-1 rounded-xl border font-mono font-semibold"
          :class="visibleWarnErrorCount > 0 ? 'bg-rose-500/15 text-rose-300 border-rose-500/30' : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'"
        >
          {{ visibleWarnErrorCount }} Warn/Err
        </span>
      </div>
    </div>

    <!-- Controlli & Filtri -->
    <div class="flex flex-wrap items-center gap-2">
      <select
        v-model="source"
        aria-label="Sorgente log"
        class="px-2.5 py-1.5 rounded-xl text-xs bg-slate-950 border border-slate-700 text-slate-200 focus:outline-none focus:border-purple-400"
      >
        <option value="all">Live (RAM)</option>
        <option value="db">Database TiDB (Ultimi 2gg)</option>
        <option value="archive">Archivio Giornaliero (.log)</option>
      </select>

      <select
        v-model="level"
        aria-label="Livello log"
        class="px-2.5 py-1.5 rounded-xl text-xs bg-slate-950 border border-slate-700 text-slate-200 focus:outline-none focus:border-purple-400"
      >
        <option value="all">Tutti i livelli</option>
        <option value="info">Info</option>
        <option value="action">Azioni</option>
        <option value="warn">Warning</option>
        <option value="error">Errori</option>
      </select>

      <select
        v-model="selectedModule"
        aria-label="Filtro modulo"
        class="px-2.5 py-1.5 rounded-xl text-xs bg-slate-950 border border-slate-700 text-slate-200 focus:outline-none focus:border-purple-400 max-w-[180px]"
      >
        <option value="all">Tutti i moduli</option>
        <option v-for="mod in availableModules" :key="mod" :value="mod">{{ mod }}</option>
      </select>

      <div class="relative flex-1 min-w-[180px]">
        <i class="fa-solid fa-magnifying-glass text-[11px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
        <input
          v-model="search"
          type="text"
          placeholder="Cerca messaggio, azione o modulo..."
          @keyup.enter="fetchLogs()"
          class="w-full pl-8 pr-7 py-1.5 rounded-xl text-xs bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-purple-400"
        />
        <button
          v-if="search"
          type="button"
          @click="search = ''"
          class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs"
          title="Pulisci ricerca"
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <!-- Controlli Live Tail -->
      <template v-if="source === 'all'">
        <button
          type="button"
          @click="togglePause()"
          class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-all inline-flex items-center gap-1.5"
          :class="isPaused
            ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 hover:bg-amber-500/30'
            : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/25'"
        >
          <i class="fa-solid" :class="isPaused ? 'fa-play' : 'fa-pause'"></i>
          <span>{{ isPaused ? 'Riprendi' : 'Pausa' }}</span>
          <span v-if="isPaused && pausedQueue.length > 0" class="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-400/25 text-amber-100 font-mono">
            +{{ pausedQueue.length }}
          </span>
        </button>

        <button
          type="button"
          @click="autoScroll = !autoScroll"
          class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-all inline-flex items-center gap-1.5"
          :class="autoScroll
            ? 'bg-purple-500/20 text-purple-200 border-purple-400/50'
            : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'"
          title="Scorri automaticamente in cima ai nuovi eventi"
        >
          <i class="fa-solid fa-arrow-up-short-wide"></i>
          <span>Auto-scroll</span>
        </button>
      </template>

      <button
        type="button"
        @click="fetchLogs()"
        class="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 inline-flex items-center gap-1.5"
        title="Ricarica log"
      >
        <i class="fa-solid fa-rotate" :class="{ 'fa-spin': loading }"></i>
        <span>Aggiorna</span>
      </button>
    </div>

    <!-- Barra Archivio Giornaliero (solo modalità archive) -->
    <div v-if="source === 'archive'" class="flex items-center gap-2 flex-wrap p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs">
      <span class="text-[11px] text-slate-400 font-semibold">File archivio:</span>
      <select
        v-model="selectedArchive"
        class="px-2.5 py-1.5 rounded-lg text-xs bg-slate-900 border border-slate-700 text-slate-200 focus:outline-none focus:border-purple-400"
      >
        <option v-if="archives.length === 0" value="">Nessun archivio disponibile</option>
        <option v-for="a in archives" :key="a.fileName" :value="a.fileName">
          {{ a.fileName }} ({{ Math.max(1, Math.round((a.sizeBytes || 0) / 1024)) }} KB · {{ a.lineCount }} righe)
        </option>
      </select>
      <button
        type="button"
        @click="downloadLogArchive('log')"
        class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30"
      >
        📥 Scarica .log
      </button>
      <button
        type="button"
        @click="downloadLogArchive('txt')"
        class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
      >
        📄 Scarica .txt
      </button>
    </div>

    <!-- Barra Azioni & Esportazione -->
    <div class="flex items-center justify-between flex-wrap gap-2 pt-1">
      <div class="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          @click="exportVisible('log')"
          class="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 inline-flex items-center gap-1.5"
        >
          <i class="fa-solid fa-file-arrow-down text-cyan-400"></i>
          <span>Esporta Vista (.log)</span>
        </button>
        <button
          type="button"
          @click="exportVisible('json')"
          class="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 inline-flex items-center gap-1.5"
        >
          <i class="fa-solid fa-file-code text-emerald-400"></i>
          <span>Esporta Vista (.json)</span>
        </button>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          @click="runLogArchiveNow()"
          class="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 inline-flex items-center gap-1.5"
        >
          <i class="fa-solid fa-box-archive"></i>
          <span>Archivia Ora</span>
        </button>
        <button
          type="button"
          @click="clearMemoryBuffer()"
          class="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 inline-flex items-center gap-1.5 active:scale-95"
        >
          <i class="fa-solid fa-trash-can"></i>
          <span>Svuota Buffer RAM</span>
        </button>
      </div>
    </div>

    <!-- Banner pausa con nuovi eventi accodati -->
    <div
      v-if="source === 'all' && isPaused && pausedQueue.length > 0"
      class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200"
    >
      <span>Live tail in pausa: <strong>{{ pausedQueue.length }}</strong> nuovi eventi in coda.</span>
      <button
        type="button"
        @click="resumeLiveTail()"
        class="px-2.5 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/35 text-amber-100 font-bold"
      >
        Riprendi e mostra
      </button>
    </div>

    <!-- Feed Log -->
    <div ref="feedRef" class="space-y-2 max-h-[560px] overflow-y-auto pr-1">
      <div v-if="loading && logs.length === 0" class="flex items-center justify-center py-10 text-slate-500 text-xs">
        <i class="fa-solid fa-circle-notch fa-spin mr-2"></i>Caricamento registro eventi...
      </div>

      <div v-else-if="errorMsg" class="text-center py-8 text-rose-400 text-xs">
        {{ errorMsg }}
      </div>

      <div v-else-if="filteredLogs.length === 0" class="text-center py-10 text-slate-500 text-xs">
        <i class="fa-solid fa-inbox text-lg mb-2 block"></i>
        Nessun evento trovato con i filtri correnti.
      </div>

      <div
        v-for="entry in filteredLogs"
        :key="entry.id"
        class="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80 hover:border-slate-700/80 transition-colors space-y-1.5 text-xs"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center flex-wrap gap-1.5">
              <span class="text-[10.5px] text-slate-400 font-mono shrink-0">
                {{ entry.formattedTimestamp || (entry.timestamp ? new Date(entry.timestamp).toLocaleString('it-IT') : '') }}
              </span>
              <span class="px-2 py-0.5 rounded-full text-[9px] font-bold border uppercase shrink-0 font-mono" :class="levelBadgeClass(entry.level)">
                {{ entry.level || 'info' }}
              </span>
              <button
                type="button"
                @click="filterByModule(entry.module || entry.source)"
                class="px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-colors shrink-0"
                :class="selectedModule === (entry.module || entry.source)
                  ? 'bg-purple-500/25 text-purple-200 border-purple-400/50'
                  : 'bg-slate-800/90 text-cyan-300 border-slate-700 hover:border-purple-400/50'"
                title="Filtra per questo modulo"
              >
                {{ entry.module || entry.source || 'system' }}
              </button>
              <span v-if="entry.action && entry.action !== entry.module" class="text-[10px] text-slate-500 font-mono">
                {{ entry.action }}
              </span>
            </div>

            <div class="text-slate-200 font-medium break-words leading-relaxed">
              {{ entry.message }}
            </div>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <button
              v-if="entry.meta && Object.keys(entry.meta).length > 0"
              type="button"
              @click="toggleMeta(entry.id)"
              class="px-2 py-1 rounded-lg text-[10px] font-mono bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
              title="Mostra/nascondi dettagli meta JSON"
            >
              {{ expandedMetaIds.has(entry.id) ? '− JSON' : '+ JSON' }}
            </button>
            <button
              type="button"
              @click="copyRow(entry)"
              class="px-2 py-1 rounded-lg text-[10px] bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
              title="Copia riga"
            >
              <i class="fa-solid" :class="copiedId === entry.id ? 'fa-check text-emerald-400' : 'fa-copy'"></i>
            </button>
          </div>
        </div>

        <pre
          v-if="entry.meta && expandedMetaIds.has(entry.id)"
          class="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[10.5px] font-mono text-slate-300 overflow-x-auto"
        >{{ JSON.stringify(entry.meta, null, 2) }}</pre>
      </div>
    </div>
  </div>
</template>
