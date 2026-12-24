<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  BarController,
  LineElement,
  LineController,
  PointElement,
  Tooltip,
  Legend
} from 'chart.js';
import { Bar } from 'vue-chartjs';
import { useEnergyStore } from '../stores/energyStore';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  BarController,
  LineElement,
  LineController,
  PointElement,
  Tooltip,
  Legend
);

const store = useEnergyStore();

const analytics = computed(() => store.loadAnalytics || null);
const kpi = computed(() => analytics.value?.kpi || {
  totalIncidents: 0,
  overloads: 0,
  warningCount: 0,
  moderateCount: 0,
  criticalCount: 0,
  emergencyCount: 0,
  microBlackouts: 0,
  blackouts: 0,
  peakHouseW: 0,
  avgDurationSeconds: 0,
  shedActionsCount: 0
});

const liveLoads = computed(() => store.loadStatus?.loads || { indoorLoadW: 0, mainMeterTotalW: 0 });

const stateBadge = computed(() => {
  const st = store.loadStatus?.state;
  if (st === 'paused' || st === 'disabled') return { label: 'Pausa', cls: 'bg-slate-800 text-slate-300 border-slate-700' };
  if (st === 'dry_run') return { label: 'Dry-Run', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  return { label: 'Attivo', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
});

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

function fmtTs(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('it-IT', {
      timeZone: 'Europe/Rome',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch (_) {
    return String(ts);
  }
}

function fmtDelta(v) {
  const n = Number(v || 0);
  if (n > 0) return `+${n}`;
  return String(n);
}

const TIER_BADGE = {
  warning: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  moderate: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  emergency: 'bg-red-600/25 text-red-200 border-red-500/50'
};

const CAT_BADGE = {
  overload: { label: 'Sovraccarico', cls: 'bg-amber-500/15 text-amber-200 border-amber-500/30' },
  micro_blackout: { label: 'Micro-Blackout', cls: 'bg-cyan-500/15 text-cyan-200 border-cyan-500/30' },
  blackout: { label: 'Blackout', cls: 'bg-red-600/25 text-red-200 border-red-500/50' }
};

function recClass(level) {
  if (level === 'high') return 'border-rose-500/40 bg-rose-500/10 text-rose-200';
  if (level === 'medium') return 'border-amber-500/40 bg-amber-500/10 text-amber-200';
  return 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200';
}

// Grafico dual-view: Calendario Giornaliero (default) / Profilo Orario 24h con barre impilate senza doppioni
const chartMode = ref('daily');

const dailyProfile = computed(() => (
  Array.isArray(analytics.value?.dailyProfile) ? analytics.value.dailyProfile : []
));

const hourlyProfile = computed(() => (
  Array.isArray(analytics.value?.hourlyProfile) && analytics.value.hourlyProfile.length === 24
    ? analytics.value.hourlyProfile
    : Array.from({ length: 24 }, (_, hour) => ({ hour, incidents: 0, overloadsNormal: 0, overloadsCritical: 0, criticalOrHigher: 0, blackoutCount: 0, peakW: 0 }))
));

const hasChartData = computed(() => (
  dailyProfile.value.some((d) => d.incidents > 0 || d.blackoutCount > 0 || d.peakW > 0)
  || hourlyProfile.value.some((h) => h.incidents > 0 || h.blackoutCount > 0 || h.peakW > 0)
));

const profileChartData = computed(() => {
  const isDaily = chartMode.value === 'daily';
  const rows = isDaily ? dailyProfile.value : hourlyProfile.value;
  return {
    labels: isDaily
      ? rows.map((r) => r.label)
      : rows.map((r) => `${String(r.hour).padStart(2, '0')}:00`),
    datasets: [
      {
        type: 'bar',
        label: 'Warning / Moderati',
        data: rows.map((r) => Number(r.overloadsNormal || 0)),
        backgroundColor: 'rgba(245, 158, 11, 0.8)',
        borderRadius: 4,
        stack: 'events',
        yAxisID: 'y'
      },
      {
        type: 'bar',
        label: 'Critici / Emergenza',
        data: rows.map((r) => Number(r.overloadsCritical || 0)),
        backgroundColor: 'rgba(244, 63, 94, 0.85)',
        borderRadius: 4,
        stack: 'events',
        yAxisID: 'y'
      },
      {
        type: 'bar',
        label: 'Blackout / Micro',
        data: rows.map((r) => Number(r.blackoutCount || 0)),
        backgroundColor: 'rgba(6, 182, 212, 0.85)',
        borderRadius: 4,
        stack: 'events',
        yAxisID: 'y'
      },
      {
        type: 'line',
        label: 'Picco (W)',
        data: rows.map((r) => Number(r.peakW || 0)),
        borderColor: '#a78bfa',
        backgroundColor: 'rgba(167, 139, 250, 0.2)',
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.3,
        yAxisID: 'yW'
      }
    ]
  };
});

const profileChartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { labels: { color: '#cbd5e1', font: { size: 10 } } }
  },
  scales: {
    x: {
      stacked: true,
      ticks: {
        color: '#94a3b8',
        font: { size: 10 },
        maxTicksLimit: chartMode.value === 'daily' ? 15 : 24
      },
      grid: { color: 'rgba(51,65,85,0.2)' }
    },
    y: {
      stacked: true,
      position: 'left',
      beginAtZero: true,
      ticks: { color: '#94a3b8', font: { size: 10 }, precision: 0 },
      grid: { color: 'rgba(51,65,85,0.25)' }
    },
    yW: {
      position: 'right',
      beginAtZero: true,
      ticks: { color: '#c4b5fd', font: { size: 10 } },
      grid: { drawOnChartArea: false }
    }
  }
}));

const maxTopDeviceCount = computed(() => {
  const list = analytics.value?.topDevices || [];
  return Math.max(1, ...list.map((d) => Number(d.count || 0)));
});

// Form What-If
const whatIfForm = ref({
  indoorWarningW: 2800,
  indoorShedW: 3300,
  indoorCriticalShedW: 4000,
  indoorEmergencyShedW: 5300,
  moderatePersistSeconds: 45,
  persistSeconds: 15,
  emergencyPersistSeconds: 10
});
const showWhatIfDetails = ref(false);
const hasSyncedInitialConfig = ref(false);

function syncFormFromStatus() {
  const cfg = store.loadStatus?.config;
  if (!cfg) return;
  whatIfForm.value = {
    indoorWarningW: Number(cfg.indoorWarningW ?? 2800),
    indoorShedW: Number(cfg.indoorShedW ?? 3300),
    indoorCriticalShedW: Number(cfg.indoorCriticalShedW ?? 4000),
    indoorEmergencyShedW: Number(cfg.indoorEmergencyShedW ?? 5300),
    moderatePersistSeconds: Number(cfg.moderatePersistSeconds ?? 45),
    persistSeconds: Number(cfg.persistSeconds ?? 15),
    emergencyPersistSeconds: Number(cfg.emergencyPersistSeconds ?? 10)
  };
}

watch(() => store.loadStatus?.config, (cfg) => {
  if (cfg && !hasSyncedInitialConfig.value) {
    syncFormFromStatus();
    hasSyncedInitialConfig.value = true;
  }
}, { immediate: true });

async function handleRunWhatIf() {
  await store.runLoadWhatIf({ ...whatIfForm.value }, store.loadDays);
}

async function handleApplyWhatIf() {
  const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
    ? window.confirm('Vuoi applicare queste soglie Load Shedding in produzione su TiDB Cloud?')
    : false;
  if (!ok) return;
  const res = await store.applyLoadConfig({ ...whatIfForm.value });
  if (res?.success) {
    syncFormFromStatus();
  }
}

// Storico filtrabile (unisce loadIncidents + analytics.recentBlackouts deduplicati)
const filteredIncidents = computed(() => {
  const mapById = new Map();
  const seenKeys = new Set();
  const addItem = (item) => {
    if (!item || typeof item !== 'object') return;
    if (item.id && mapById.has(item.id)) return;
    const dedupKey = `${Math.round(Number(item.startedAt || 0) / 1000)}:${item.category || ''}`;
    if (seenKeys.has(dedupKey)) return;
    if (item.id) mapById.set(item.id, item);
    seenKeys.add(dedupKey);
    merged.push(item);
  };
  const merged = [];
  if (Array.isArray(store.loadIncidents)) {
    for (const inc of store.loadIncidents) addItem(inc);
  }
  if (Array.isArray(analytics.value?.recentBlackouts)) {
    for (const blk of analytics.value.recentBlackouts) addItem(blk);
  }
  return merged
    .sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0))
    .filter((inc) => {
      if (store.loadFilterCategory !== 'all' && inc.category !== store.loadFilterCategory) return false;
      if (store.loadFilterTier !== 'all' && inc.maxTier !== store.loadFilterTier) return false;
      return true;
    });
});

// Auto-refresh SSE con cleanup obbligatorio
const onSseRefresh = () => {
  store.loadLoadAnalytics({ force: true, silent: true });
};

onMounted(() => {
  if (!store.loadAnalytics) {
    store.loadLoadAnalytics({ force: false, silent: false });
  } else {
    syncFormFromStatus();
  }
  if (typeof window !== 'undefined' && window.sharedEventSource) {
    window.sharedEventSource.addEventListener('energy:load_incident', onSseRefresh);
    window.sharedEventSource.addEventListener('power:micro_outage', onSseRefresh);
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined' && window.sharedEventSource) {
    window.sharedEventSource.removeEventListener('energy:load_incident', onSseRefresh);
    window.sharedEventSource.removeEventListener('power:micro_outage', onSseRefresh);
  }
});
</script>

<template>
  <div class="space-y-5">
    <!-- 1. Header Live -->
    <div class="glass-card rounded-2xl p-5 border border-rose-500/25 flex items-center justify-between flex-wrap gap-4">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-2xl bg-rose-500/15 text-rose-400 border border-rose-500/30 flex items-center justify-center text-xl">
          <i class="fa-solid fa-bolt"></i>
        </div>
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <h3 class="text-base font-bold text-white tracking-tight">Analisi Carichi &amp; Blackout</h3>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold border" :class="stateBadge.cls">
              {{ stateBadge.label }}
            </span>
          </div>
          <p class="text-xs text-slate-400 mt-0.5">
            Casa: <strong class="text-amber-300 font-mono">{{ Math.round(liveLoads.indoorLoadW || 0) }} W</strong>
            · Contatore Generale: <strong class="text-cyan-300 font-mono">{{ Math.round(liveLoads.mainMeterTotalW || 0) }} W</strong>
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <div class="inline-flex rounded-xl bg-slate-950/80 border border-slate-800 p-1 text-xs">
          <button
            v-for="d in [7, 30, 60, 90]"
            :key="d"
            type="button"
            @click="store.setLoadDays(d)"
            class="px-2.5 py-1 rounded-lg font-bold transition-all"
            :class="store.loadDays === d ? 'bg-rose-500/25 text-rose-200 border border-rose-400/40' : 'text-slate-400 hover:text-white'"
          >
            {{ d }}g
          </button>
        </div>
        <button
          type="button"
          @click="store.loadLoadAnalytics({ force: true })"
          :disabled="store.loadLoading"
          class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition flex items-center gap-1.5"
        >
          <i class="fa-solid fa-rotate" :class="{ 'fa-spin': store.loadLoading }"></i>
          <span>Aggiorna</span>
        </button>
      </div>
    </div>

    <div v-if="store.loadError" class="rounded-xl p-3.5 bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
      <i class="fa-solid fa-triangle-exclamation mr-1.5"></i>{{ store.loadError }}
    </div>

    <!-- 2. Banner Incidente Attivo -->
    <div
      v-if="analytics?.activeIncident"
      class="rounded-2xl p-4 bg-red-600/20 border border-red-500/50 text-red-100 flex items-center justify-between flex-wrap gap-3 animate-pulse"
    >
      <div class="flex items-center gap-2.5">
        <i class="fa-solid fa-circle-exclamation text-red-300 text-lg"></i>
        <div>
          <div class="text-sm font-bold">Episodio di sovraccarico in corso ({{ analytics.activeIncident.maxTier }})</div>
          <div class="text-xs text-red-200/90">
            Picco Casa: <strong class="font-mono">{{ analytics.activeIncident.peakHouseW }} W</strong>
            · Picco Totale: <strong class="font-mono">{{ analytics.activeIncident.peakTotalW }} W</strong>
            · Durata: <strong class="font-mono">{{ fmtDuration(analytics.activeIncident.durationSeconds) }}</strong>
          </div>
        </div>
      </div>
    </div>

    <!-- 3. Griglia 6 KPI -->
    <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      <div class="glass-card rounded-2xl p-4 border border-slate-800">
        <div class="text-[11px] text-slate-400">Sovraccarichi Totali</div>
        <div class="text-2xl font-black text-white font-mono mt-1">{{ kpi.overloads }}</div>
        <div class="text-[10px] text-slate-400 mt-1 font-mono">
          W:{{ kpi.warningCount }} · M:{{ kpi.moderateCount }} · C:{{ kpi.criticalCount }} · E:{{ kpi.emergencyCount }}
        </div>
      </div>

      <div class="glass-card rounded-2xl p-4 border border-rose-500/25">
        <div class="text-[11px] text-slate-400">Critici + Emergenza</div>
        <div class="text-2xl font-black text-rose-300 font-mono mt-1">{{ kpi.criticalCount + kpi.emergencyCount }}</div>
        <div class="text-[10px] text-rose-300/80 mt-1">Fasce alte di carico</div>
      </div>

      <div class="glass-card rounded-2xl p-4 border border-cyan-500/25">
        <div class="text-[11px] text-slate-400">Blackout &amp; Micro</div>
        <div class="text-2xl font-black text-cyan-300 font-mono mt-1">{{ kpi.microBlackouts + kpi.blackouts }}</div>
        <div class="text-[10px] text-slate-400 mt-1 font-mono">
          Micro:{{ kpi.microBlackouts }} · Completi:{{ kpi.blackouts }}
        </div>
      </div>

      <div class="glass-card rounded-2xl p-4 border border-amber-500/25">
        <div class="text-[11px] text-slate-400">Picco Casa</div>
        <div class="text-2xl font-black text-amber-300 font-mono mt-1">{{ kpi.peakHouseW }} <span class="text-xs font-semibold">W</span></div>
        <div class="text-[10px] text-slate-400 mt-1">Massimo registrato</div>
      </div>

      <div class="glass-card rounded-2xl p-4 border border-slate-800">
        <div class="text-[11px] text-slate-400">Tagli Automatici</div>
        <div class="text-2xl font-black text-emerald-300 font-mono mt-1">{{ kpi.shedActionsCount }}</div>
        <div class="text-[10px] text-slate-400 mt-1">Interventi Load Shedding</div>
      </div>

      <div class="glass-card rounded-2xl p-4 border border-slate-800">
        <div class="text-[11px] text-slate-400">Durata Media</div>
        <div class="text-2xl font-black text-indigo-300 font-mono mt-1">{{ fmtDuration(kpi.avgDurationSeconds) }}</div>
        <div class="text-[10px] text-slate-400 mt-1">Per episodio</div>
      </div>
    </div>

    <!-- 4. Grafico Calendario Giornaliero / Profilo Orario 24h -->
    <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <h4 class="text-sm font-bold text-white flex items-center gap-2">
          <i class="fa-solid" :class="chartMode === 'daily' ? 'fa-calendar-days text-cyan-400' : 'fa-clock text-amber-400'"></i>
          {{ chartMode === 'daily' ? `Andamento Giornaliero (${store.loadDays}g)` : 'Profilo Orario Criticità (24h · Europe/Rome)' }}
        </h4>
        <div class="flex items-center gap-2 flex-wrap">
          <div class="inline-flex rounded-xl bg-slate-950/80 border border-slate-800 p-0.5 text-[11px]">
            <button
              type="button"
              @click="chartMode = 'daily'"
              class="px-2.5 py-1 rounded-lg font-bold transition-all"
              :class="chartMode === 'daily' ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40' : 'text-slate-400 hover:text-white'"
            >
              Calendario
            </button>
            <button
              type="button"
              @click="chartMode = 'hourly'"
              class="px-2.5 py-1 rounded-lg font-bold transition-all"
              :class="chartMode === 'hourly' ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40' : 'text-slate-400 hover:text-white'"
            >
              Orario 24h
            </button>
          </div>
          <span class="text-[11px] text-slate-400">Barre impilate: 1 evento = 1 blocco · Linea: picco W</span>
        </div>
      </div>
      <div v-if="hasChartData" class="h-64">
        <Bar :key="chartMode" :data="profileChartData" :options="profileChartOptions" />
      </div>
      <div v-else class="h-44 rounded-xl border border-dashed border-slate-700/80 bg-slate-950/40 flex flex-col items-center justify-center text-slate-400 text-xs gap-1.5">
        <i class="fa-solid fa-circle-check text-emerald-400 text-xl"></i>
        <span>Nessun episodio di sovraccarico o blackout negli ultimi {{ store.loadDays }} giorni.</span>
      </div>
    </div>

    <!-- 5. Combinazioni Killer & Top Dispositivi -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <h4 class="text-sm font-bold text-white flex items-center gap-2">
          <i class="fa-solid fa-fire text-rose-400"></i>
          Combinazioni Killer
        </h4>
        <div v-if="(analytics?.killerCombinations || []).length === 0" class="text-xs text-slate-400 py-4 text-center">
          Nessuna combinazione critica ricorrente nel periodo.
        </div>
        <div v-else class="space-y-2">
          <div
            v-for="combo in analytics.killerCombinations"
            :key="combo.key"
            class="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-3"
          >
            <div class="min-w-0">
              <div class="text-xs font-bold text-white truncate">{{ combo.key }}</div>
              <div class="text-[11px] text-slate-400 mt-0.5">
                Media: <span class="font-mono text-amber-300">{{ combo.avgPeakW }} W</span>
                · Max: <span class="font-mono text-rose-300">{{ combo.maxPeakW }} W</span>
              </div>
            </div>
            <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-500/20 text-rose-200 border border-rose-500/30 font-mono shrink-0">
              ×{{ combo.count }}
            </span>
          </div>
        </div>
      </div>

      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <h4 class="text-sm font-bold text-white flex items-center gap-2">
          <i class="fa-solid fa-plug-circle-bolt text-cyan-400"></i>
          Top Dispositivi nei Picchi
        </h4>
        <div v-if="(analytics?.topDevices || []).length === 0" class="text-xs text-slate-400 py-4 text-center">
          Nessun dispositivo coinvolto in episodi critici.
        </div>
        <div v-else class="space-y-2.5">
          <div v-for="dev in analytics.topDevices" :key="dev.id" class="space-y-1">
            <div class="flex items-center justify-between text-xs gap-2">
              <span class="font-semibold text-white truncate">{{ dev.name }}</span>
              <span class="text-[11px] text-slate-400 font-mono shrink-0">
                {{ dev.count }}x · picco {{ dev.peakW }} W · media {{ dev.avgW }} W
              </span>
            </div>
            <div class="h-2 rounded-full bg-slate-900 overflow-hidden">
              <div
                class="h-full rounded-full bg-gradient-to-r from-cyan-500 to-rose-500"
                :style="{ width: `${Math.max(8, Math.round((dev.count / maxTopDeviceCount) * 100))}%` }"
              ></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 6. Raccomandazioni Intelligenti -->
    <div v-if="(analytics?.recommendations || []).length > 0" class="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div
        v-for="(rec, idx) in analytics.recommendations"
        :key="idx"
        class="rounded-2xl p-4 border text-xs space-y-1"
        :class="recClass(rec.level)"
      >
        <div class="font-bold flex items-center gap-1.5">
          <i class="fa-solid fa-lightbulb"></i>
          <span>{{ rec.title }}</span>
        </div>
        <p class="opacity-90 leading-relaxed">{{ rec.detail }}</p>
      </div>
    </div>

    <!-- 7. Simulatore What-If Interattivo -->
    <div class="glass-card rounded-2xl p-5 border border-indigo-500/30 space-y-4">
      <div class="flex items-center justify-between flex-wrap gap-2 border-b border-slate-800 pb-3">
        <div>
          <h4 class="text-sm font-bold text-white flex items-center gap-2">
            <i class="fa-solid fa-flask text-indigo-400"></i>
            Simulatore What-If Soglie Load Shedding
          </h4>
          <p class="text-[11px] text-slate-400">Confronta le soglie attuali con una configurazione candidata sugli incidenti reali degli ultimi {{ store.loadDays }}g.</p>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
        <div>
          <label class="block text-[10px] text-slate-400 mb-1">Pre-allarme (W)</label>
          <input v-model.number="whatIfForm.indoorWarningW" type="number" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-1">Taglio 3kW (W)</label>
          <input v-model.number="whatIfForm.indoorShedW" type="number" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-1">Critica 3kW (W)</label>
          <input v-model.number="whatIfForm.indoorCriticalShedW" type="number" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-1">Emergenza 3kW (W)</label>
          <input v-model.number="whatIfForm.indoorEmergencyShedW" type="number" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-rose-700/60 text-rose-200 font-mono" />
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-1">Moderata (s)</label>
          <input v-model.number="whatIfForm.moderatePersistSeconds" type="number" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-1">Critica (s)</label>
          <input v-model.number="whatIfForm.persistSeconds" type="number" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-1">Emergenza (s)</label>
          <input v-model.number="whatIfForm.emergencyPersistSeconds" type="number" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-rose-700/60 text-rose-200 font-mono" />
        </div>
      </div>

      <div class="flex items-center flex-wrap gap-2">
        <button
          type="button"
          @click="handleRunWhatIf"
          :disabled="store.loadWhatIfLoading"
          class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition flex items-center gap-1.5"
        >
          <i class="fa-solid fa-play" :class="{ 'fa-spin': store.loadWhatIfLoading }"></i>
          <span>Simula su Storico Reale</span>
        </button>
        <button
          type="button"
          @click="syncFormFromStatus"
          class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold"
        >
          Ripristina Attuali
        </button>
        <button
          type="button"
          @click="handleApplyWhatIf"
          :disabled="store.loadConfigSaving"
          class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition ml-auto"
        >
          <i class="fa-solid fa-floppy-disk mr-1"></i>Applica Soglie in Produzione
        </button>
      </div>

      <div v-if="store.loadWhatIfResult" class="space-y-3 pt-2 border-t border-slate-800">
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs font-mono">
          <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <div class="text-[10px] text-slate-400">Warning</div>
            <div class="text-white font-bold">{{ store.loadWhatIfResult.base.warning }} → {{ store.loadWhatIfResult.candidate.warning }} <span class="text-amber-300">({{ fmtDelta(store.loadWhatIfResult.delta.warning) }})</span></div>
          </div>
          <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <div class="text-[10px] text-slate-400">Moderate</div>
            <div class="text-white font-bold">{{ store.loadWhatIfResult.base.moderate }} → {{ store.loadWhatIfResult.candidate.moderate }} <span class="text-orange-300">({{ fmtDelta(store.loadWhatIfResult.delta.moderate) }})</span></div>
          </div>
          <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <div class="text-[10px] text-slate-400">Critical</div>
            <div class="text-white font-bold">{{ store.loadWhatIfResult.base.critical }} → {{ store.loadWhatIfResult.candidate.critical }} <span class="text-rose-300">({{ fmtDelta(store.loadWhatIfResult.delta.critical) }})</span></div>
          </div>
          <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <div class="text-[10px] text-slate-400">Emergency</div>
            <div class="text-white font-bold">{{ store.loadWhatIfResult.base.emergency }} → {{ store.loadWhatIfResult.candidate.emergency }} <span class="text-red-300">({{ fmtDelta(store.loadWhatIfResult.delta.emergency) }})</span></div>
          </div>
          <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <div class="text-[10px] text-slate-400">Delta Tagli Stim.</div>
            <div class="text-emerald-300 font-bold">{{ fmtDelta(store.loadWhatIfResult.delta.estimatedShedsDelta) }}</div>
          </div>
          <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <div class="text-[10px] text-slate-400">Blackout Mitigati</div>
            <div class="text-cyan-300 font-bold">{{ fmtDelta(store.loadWhatIfResult.delta.mitigatedBlackouts) }}</div>
          </div>
        </div>

        <button
          v-if="(store.loadWhatIfResult.details || []).length > 0"
          type="button"
          @click="showWhatIfDetails = !showWhatIfDetails"
          class="text-xs text-indigo-300 hover:text-indigo-200 font-semibold"
        >
          {{ showWhatIfDetails ? 'Nascondi' : 'Mostra' }} dettaglio episodi simulati ({{ Math.min(20, store.loadWhatIfResult.details.length) }})
        </button>

        <div v-if="showWhatIfDetails" class="overflow-x-auto">
          <table class="w-full text-[11px] font-mono text-left text-slate-300">
            <thead class="text-slate-400 border-b border-slate-800">
              <tr>
                <th class="py-1.5 pr-3">Data</th>
                <th class="py-1.5 pr-3">Casa W</th>
                <th class="py-1.5 pr-3">Durata</th>
                <th class="py-1.5 pr-3">Fascia Base → Nuova</th>
                <th class="py-1.5">Taglio Base → Nuovo</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in (store.loadWhatIfResult.details || []).slice(0, 20)" :key="row.id" class="border-b border-slate-900">
                <td class="py-1.5 pr-3">{{ fmtTs(row.startedAt) }}</td>
                <td class="py-1.5 pr-3">{{ row.peakHouseW }} W</td>
                <td class="py-1.5 pr-3">{{ fmtDuration(row.durationSeconds) }}</td>
                <td class="py-1.5 pr-3">{{ row.baseTier }} → {{ row.candidateTier }}</td>
                <td class="py-1.5">{{ row.baseWouldShed ? 'Sì' : 'No' }} → {{ row.candidateWouldShed ? 'Sì' : 'No' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- 8. Storico Incidenti & Blackout -->
    <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
      <div class="flex items-center justify-between flex-wrap gap-3">
        <h4 class="text-sm font-bold text-white flex items-center gap-2">
          <i class="fa-solid fa-clock-rotate-left text-cyan-400"></i>
          Storico Incidenti &amp; Blackout
        </h4>
        <div class="flex items-center flex-wrap gap-2 text-xs">
          <select v-model="store.loadFilterCategory" class="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white">
            <option value="all">Tutte le categorie</option>
            <option value="overload">Sovraccarichi</option>
            <option value="micro_blackout">Micro-Blackout</option>
            <option value="blackout">Blackout Completi</option>
          </select>
          <select v-model="store.loadFilterTier" class="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white">
            <option value="all">Tutte le fasce</option>
            <option value="warning">Warning</option>
            <option value="moderate">Moderate</option>
            <option value="critical">Critical</option>
            <option value="emergency">Emergency</option>
          </select>
        </div>
      </div>

      <div v-if="filteredIncidents.length === 0" class="text-xs text-slate-400 py-6 text-center">
        Nessun incidente corrisponde ai filtri selezionati.
      </div>
      <div v-else class="space-y-2">
        <div
          v-for="inc in filteredIncidents"
          :key="inc.id"
          class="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2"
        >
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border" :class="CAT_BADGE[inc.category]?.cls || CAT_BADGE.overload.cls">
                {{ CAT_BADGE[inc.category]?.label || inc.category }}
              </span>
              <span v-if="inc.maxTier" class="px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase" :class="TIER_BADGE[inc.maxTier] || TIER_BADGE.warning">
                {{ inc.maxTier }}
              </span>
              <span class="text-xs font-mono text-slate-300">{{ fmtTs(inc.startedAt) }}</span>
            </div>
            <div class="text-xs font-mono text-slate-300">
              Durata: <strong>{{ inc.durationLabel || fmtDuration(inc.durationSeconds) }}</strong>
              · Casa: <strong class="text-amber-300">{{ inc.peakHouseW }} W</strong>
              · Tot: <strong class="text-cyan-300">{{ inc.peakTotalW }} W</strong>
            </div>
          </div>

          <div v-if="inc.probableCause" class="text-[11px] text-cyan-200/90">
            Causa probabile: {{ inc.probableCause }}
          </div>

          <div v-if="(inc.devices || inc.activeDevices || []).length > 0" class="flex items-center flex-wrap gap-1.5">
            <span
              v-for="dev in (inc.devices || inc.activeDevices)"
              :key="dev.id"
              class="px-2 py-0.5 rounded-full text-[10px] bg-slate-950 border border-slate-700 text-slate-200 font-mono"
            >
              {{ dev.name }} · {{ dev.peakW ?? dev.powerW ?? 0 }} W
            </span>
          </div>

          <div v-if="(inc.actions || []).length > 0" class="text-[11px] text-emerald-300 font-mono">
            Azioni: {{ inc.actions.map((a) => `${a.kind === 'shed' ? 'Taglio' : 'Wallbox'} ${a.deviceName || ''}`.trim()).join(' · ') }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
