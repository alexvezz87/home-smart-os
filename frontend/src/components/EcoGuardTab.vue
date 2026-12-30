<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  BarController,
  Tooltip,
  Legend
} from 'chart.js';
import { Bar } from 'vue-chartjs';
import { useEnergyStore } from '../stores/energyStore';

ChartJS.register(CategoryScale, LinearScale, BarElement, BarController, Tooltip, Legend);

const store = useEnergyStore();

const editingPlugId = ref(null);
const plugDraft = ref({});
const profileDayType = ref('weekday');
const newProtectedLight = ref('');

const status = computed(() => store.ecoGuardStatus || null);
const analytics = computed(() => store.ecoGuardAnalytics || null);
const training = computed(() => status.value?.training || {
  daysObserved: 0,
  trainingDays: 14,
  progressPct: 0,
  warmStarted: false
});
const summary = computed(() => status.value?.summary || {
  savedKwh: 0,
  savedEur: 0,
  activePlugsCount: 0,
  dryRunPlugsCount: 0,
  learningPlugsCount: 0,
  excludedPlugsCount: 0,
  lightsOnCount: 0,
  lightsTotalW: 0,
  lightsTodayKwh: 0,
  lightsMonthKwh: 0,
  lightsMonthCostEur: 0
});
const occupancy = computed(() => status.value?.occupancy || {});
const plugs = computed(() => (Array.isArray(status.value?.plugs) ? status.value.plugs : []));
const lightsInfo = computed(() => status.value?.lights || { mode: 'active', totalW: 0, onCount: 0, items: [] });
const activeOrSnoozedLights = computed(() => (
  (Array.isArray(lightsInfo.value?.items) ? lightsInfo.value.items : [])
    .filter((l) => l.isOn || l.snoozeUntil)
));
const lightsCfg = computed(() => status.value?.config?.lights || {
  mode: 'active',
  awayEnabled: true,
  awayDelayMinutes: 15,
  daytimeEnabled: true,
  daytimeWindow: { start: '09:00', end: '17:30' },
  useLuxFilter: true,
  minDaytimeLux: 15,
  daytimeThresholdsMinutes: {},
  nightEnabled: true,
  nightWindow: { start: '01:30', end: '06:30' },
  nightMaxMinutes: 45,
  protectedLights: []
});

const moduleBadge = computed(() => {
  if (!status.value || status.value.paused || !status.value.enabled) {
    return { label: 'Pausa', cls: 'bg-slate-800 text-slate-300 border-slate-700' };
  }
  if (summary.value.activePlugsCount > 0) {
    return { label: 'Attivo', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  }
  if (summary.value.dryRunPlugsCount > 0) {
    return { label: 'Dry-Run', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  }
  return { label: 'Training', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
});

const totalAnnualWaste = computed(() => {
  let kwh = 0;
  let eur = 0;
  for (const p of plugs.value) {
    if (!p.lockedAlwaysOn) {
      kwh += Number(p.annualWasteKwh || 0);
      eur += Number(p.annualWasteEur || 0);
    }
  }
  return { kwh: kwh.toFixed(1), eur: eur.toFixed(2) };
});

const totalStandbyLiveW = computed(() => (
  plugs.value
    .filter((p) => !p.lockedAlwaysOn && p.isOn && Number(p.powerW) <= Number(p.standbyMaxW || 12))
    .reduce((acc, p) => acc + Number(p.powerW || 0), 0)
    .toFixed(1)
));

const totalOverrides = computed(() => (
  plugs.value.reduce((acc, p) => acc + Number(p.overrideCount || 0), 0)
));

const filteredEvents = computed(() => {
  const f = store.ecoGuardDomainFilter;
  const list = Array.isArray(store.ecoGuardEvents) ? store.ecoGuardEvents : [];
  if (f === 'plug') return list.filter((e) => e.domain === 'plugs' || e.domain === 'plug');
  if (f === 'light') return list.filter((e) => e.domain === 'lights' || e.domain === 'light');
  return list;
});

const topRecommendations = computed(() => (
  (Array.isArray(analytics.value?.recommendations) ? analytics.value.recommendations : [])
    .filter((r) => !r.lockedAlwaysOn && r.annualWasteEur > 0)
    .sort((a, b) => b.annualWasteEur - a.annualWasteEur)
    .slice(0, 6)
));

const roomBreakdown = computed(() => {
  const monthKwh = analytics.value?.lightsByRoom?.monthKwh || {};
  const monthCost = analytics.value?.lightsByRoom?.monthCostEur || {};
  return Object.keys(monthKwh)
    .map((room) => ({
      room,
      kwh: Number(monthKwh[room] || 0).toFixed(3),
      eur: Number(monthCost[room] || 0).toFixed(2)
    }))
    .sort((a, b) => Number(b.kwh) - Number(a.kwh));
});

const profileChartData = computed(() => {
  const p = analytics.value?.profile24h?.[profileDayType.value] || [];
  const labels = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
  const active = labels.map((_, h) => Number(p[h]?.active || 0));
  const standby = labels.map((_, h) => Number(p[h]?.standby || 0));
  const offManual = labels.map((_, h) => Number(p[h]?.offManual || 0));
  return {
    labels,
    datasets: [
      { label: 'Attivo', data: active, backgroundColor: 'rgba(16, 185, 129, 0.75)', stack: 's1' },
      { label: 'Standby sprecato', data: standby, backgroundColor: 'rgba(245, 158, 11, 0.8)', stack: 's1' },
      { label: 'Spenta manuale', data: offManual, backgroundColor: 'rgba(100, 116, 139, 0.45)', stack: 's1' }
    ]
  };
});

const profileChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { labels: { color: '#cbd5e1', font: { size: 11 } } },
    tooltip: { mode: 'index', intersect: false }
  },
  scales: {
    x: { stacked: true, ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(148,163,184,0.08)' } },
    y: { stacked: true, ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(148,163,184,0.1)' } }
  }
};

function roiBadge(level) {
  if (level === 'high') return { label: 'Alta', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
  if (level === 'medium') return { label: 'Media', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  return { label: 'Trascurabile', cls: 'bg-slate-800 text-slate-400 border-slate-700' };
}

function fmtTs(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('it-IT', {
      timeZone: 'Europe/Rome',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch (_) {
    return String(ts);
  }
}

async function selectPlugForChart(plugId) {
  store.ecoGuardSelectedPlug = store.ecoGuardSelectedPlug === plugId ? null : plugId;
  await store.loadEcoGuard({ plug: store.ecoGuardSelectedPlug, force: true, silent: true });
}

function startEditPlug(p) {
  if (editingPlugId.value === p.id) {
    editingPlugId.value = null;
    return;
  }
  editingPlugId.value = p.id;
  plugDraft.value = {
    standbyMaxW: p.standbyMaxW ?? 12,
    safeCooldownMinutes: p.safeCooldownMinutes ?? 0,
    autoOffStandbyMinutes: p.autoOffStandbyMinutes ?? 0,
    autoOffNight: Boolean(p.autoOffNight),
    autoOffAway: Boolean(p.autoOffAway),
    autoOnMorning: Boolean(p.autoOnMorning),
    autoOnOnHome: Boolean(p.autoOnOnHome)
  };
}

async function savePlugDraft(plugId) {
  await store.updateEcoGuardConfig({ plugs: { [plugId]: { ...plugDraft.value } } });
  editingPlugId.value = null;
}

async function setPlugMode(plugId, mode) {
  await store.updateEcoGuardConfig({ plugs: { [plugId]: { mode } } });
}

async function setLightsMode(mode) {
  await store.updateEcoGuardConfig({ lights: { mode } });
}

async function updateLightsRule(patch) {
  await store.updateEcoGuardConfig({ lights: patch });
}

const daylightInfo = computed(() => lightsInfo.value?.daylight || null);
const saloneMediaGuard = computed(() => lightsInfo.value?.saloneMediaGuard || {
  cinemaActive: false,
  tvActive: false,
  tvPowerW: 0,
  thresholdW: 30,
  active: false
});

const daylightBadge = computed(() => {
  const d = daylightInfo.value;
  if (!d) return { label: 'Finestra fissa', cls: 'bg-slate-800 text-slate-300 border-slate-700' };
  if (d.daylightAllowed) return { label: 'Luce naturale OK', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  if (d.reason === 'cloudy_or_rain') return { label: 'Sospeso: giornata nuvolosa/piovosa', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  if (d.reason === 'low_lux') return { label: 'Luce ambiente bassa', cls: 'bg-slate-800 text-amber-200 border-slate-700' };
  return { label: 'Fuori fascia solare', cls: 'bg-slate-800 text-slate-300 border-slate-700' };
});

const ALL_NIGHT_ROOMS = ['Cameretta', 'Cucina', 'Camera da letto', 'Salone', 'Corridoio'];

function isRoomEnabledInList(room, list) {
  if (!Array.isArray(list)) return false;
  const key = String(room || '').trim().toLowerCase();
  return list.some((r) => String(r || '').trim().toLowerCase() === key);
}

async function toggleDaytimeRoom(room, checked) {
  const current = Array.isArray(lightsCfg.value.daytimeEnabledRooms) ? [...lightsCfg.value.daytimeEnabledRooms] : [];
  const key = String(room || '').trim().toLowerCase();
  const next = checked
    ? (isRoomEnabledInList(room, current) ? current : [...current, room])
    : current.filter((r) => String(r || '').trim().toLowerCase() !== key);
  await store.updateEcoGuardConfig({ lights: { daytimeEnabledRooms: next } });
}

async function toggleNightRoom(room, checked) {
  const current = Array.isArray(lightsCfg.value.nightEnabledRooms) ? [...lightsCfg.value.nightEnabledRooms] : [];
  const key = String(room || '').trim().toLowerCase();
  const next = checked
    ? (isRoomEnabledInList(room, current) ? current : [...current, room])
    : current.filter((r) => String(r || '').trim().toLowerCase() !== key);
  await store.updateEcoGuardConfig({ lights: { nightEnabledRooms: next } });
}

async function updateRoomDaytimeThreshold(room, value) {
  const mins = Math.max(5, Number(value) || 30);
  await store.updateEcoGuardConfig({ lights: { daytimeThresholdsMinutes: { [room]: mins } } });
}

async function addProtectedLight() {
  const val = String(newProtectedLight.value || '').trim();
  if (!val) return;
  const current = Array.isArray(lightsCfg.value.protectedLights) ? lightsCfg.value.protectedLights : [];
  if (!current.includes(val)) {
    await store.updateEcoGuardConfig({ lights: { protectedLights: [...current, val] } });
  }
  newProtectedLight.value = '';
}

async function removeProtectedLight(name) {
  const current = Array.isArray(lightsCfg.value.protectedLights) ? lightsCfg.value.protectedLights : [];
  await store.updateEcoGuardConfig({ lights: { protectedLights: current.filter((x) => x !== name) } });
}

function onEcoGuardSse() {
  store.loadEcoGuard({ force: true, silent: true });
}

onMounted(() => {
  store.loadEcoGuard({ force: false, silent: Boolean(store.ecoGuardStatus) });
  if (typeof window !== 'undefined' && window.sharedEventSource) {
    window.sharedEventSource.addEventListener('eco_guard:action', onEcoGuardSse);
    window.sharedEventSource.addEventListener('eco_guard:state_changed', onEcoGuardSse);
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined' && window.sharedEventSource) {
    window.sharedEventSource.removeEventListener('eco_guard:action', onEcoGuardSse);
    window.sharedEventSource.removeEventListener('eco_guard:state_changed', onEcoGuardSse);
  }
});
</script>

<template>
  <div class="space-y-5">
    <!-- Header Live -->
    <div class="glass-card rounded-2xl p-5 border border-emerald-500/25 space-y-4">
      <div class="flex items-start justify-between flex-wrap gap-3">
        <div class="flex items-center gap-3">
          <div class="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-xl">
            <i class="fa-solid fa-leaf"></i>
          </div>
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-base font-bold text-white">Eco-Guard &amp; Antispreco</h3>
              <span class="px-2 py-0.5 rounded-full text-[11px] font-bold border" :class="moduleBadge.cls">{{ moduleBadge.label }}</span>
              <span v-if="training.warmStarted" class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                <i class="fa-solid fa-database mr-1"></i>Warm-Start TiDB
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-0.5">
              Training Prese: <strong class="text-slate-200">giorno {{ training.daysObserved }} / {{ training.trainingDays }}</strong> ({{ training.progressPct }}%)
              <span v-if="occupancy.anyTrustedGuestHome" class="ml-2 text-cyan-300">· Ospite Fidato presente</span>
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <div class="flex items-center bg-slate-900 rounded-xl p-1 border border-slate-800 text-[11px]">
            <span class="px-2 text-slate-400 font-semibold">Luci:</span>
            <button v-for="m in [{ id: 'active', label: 'Attivo' }, { id: 'dry_run', label: 'Dry-Run' }, { id: 'paused', label: 'Pausa' }]" :key="m.id" type="button" @click="setLightsMode(m.id)" class="px-2.5 py-1 rounded-lg font-bold transition" :class="lightsCfg.mode === m.id ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'">
              {{ m.label }}
            </button>
          </div>
          <button type="button" @click="store.loadEcoGuard({ force: true })" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold">
            <i class="fa-solid fa-rotate mr-1"></i>Aggiorna
          </button>
          <button type="button" @click="store.recomputeEcoGuardTraining()" class="px-3 py-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/30 text-xs font-semibold">
            <i class="fa-solid fa-chart-line mr-1"></i>Ricalcola Profili
          </button>
          <button type="button" :disabled="store.ecoGuardSimulating" @click="store.runEcoGuardDryRun()" class="px-3 py-1.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 text-amber-200 border border-amber-500/30 text-xs font-semibold disabled:opacity-50">
            <i class="fa-solid fa-flask mr-1"></i>Simula Dry-Run
          </button>
        </div>
      </div>

      <!-- Barra avanzamento Training -->
      <div class="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-slate-800">
        <div class="bg-gradient-to-r from-cyan-500 to-emerald-400 h-full transition-all duration-500" :style="{ width: `${training.progressPct || 0}%` }"></div>
      </div>

      <div v-if="store.ecoGuardError" class="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs">
        <i class="fa-solid fa-triangle-exclamation mr-1"></i>{{ store.ecoGuardError }}
      </div>
    </div>

    <!-- Griglia 4 KPI -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="glass-card rounded-2xl p-4 border border-slate-800">
        <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Standby Live Prese</div>
        <div class="text-2xl font-bold text-amber-300 mt-1">{{ totalStandbyLiveW }} <span class="text-sm font-normal text-slate-400">W</span></div>
        <div class="text-[11px] text-slate-400 mt-1">Spreco annuo stimato: €{{ totalAnnualWaste.eur }} ({{ totalAnnualWaste.kwh }} kWh)</div>
      </div>
      <div class="glass-card rounded-2xl p-4 border border-slate-800">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Luci Accese Live</span>
          <span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px] font-bold uppercase">Stimato</span>
        </div>
        <div class="text-2xl font-bold text-cyan-300 mt-1">{{ summary.lightsTotalW }} <span class="text-sm font-normal text-slate-400">W ({{ summary.lightsOnCount }})</span></div>
        <div class="text-[11px] text-slate-400 mt-1">Mese: {{ summary.lightsMonthKwh }} kWh · €{{ summary.lightsMonthCostEur }}</div>
      </div>
      <div class="glass-card rounded-2xl p-4 border border-slate-800">
        <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Risparmio Certificato</div>
        <div class="text-2xl font-bold text-emerald-400 mt-1">€{{ Number(summary.savedEur || 0).toFixed(2) }}</div>
        <div class="text-[11px] text-slate-400 mt-1">{{ Number(summary.savedKwh || 0).toFixed(3) }} kWh risparmiati</div>
      </div>
      <div class="glass-card rounded-2xl p-4 border border-slate-800">
        <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Affidabilità &amp; Interventi</div>
        <div class="text-2xl font-bold text-white mt-1">{{ filteredEvents.length }}</div>
        <div class="text-[11px] text-slate-400 mt-1">Override manuali: {{ totalOverrides }} · Attive: {{ summary.activePlugsCount }}</div>
      </div>
    </div>

    <!-- Sezione 1: Prese Smart & Training -->
    <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <h4 class="text-sm font-bold text-white"><i class="fa-solid fa-plug text-cyan-400 mr-2"></i>Prese Smart &amp; Training (12)</h4>
        <span class="text-[11px] text-slate-400">Clicca una riga per filtrare il profilo 24h</span>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead>
            <tr class="text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
              <th class="py-2 pr-2">Presa</th>
              <th class="py-2 px-2">Watt</th>
              <th class="py-2 px-2">Standby Base</th>
              <th class="py-2 px-2">ROI</th>
              <th class="py-2 px-2">Modalità</th>
              <th class="py-2 pl-2 text-right">Azioni</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800/70">
            <template v-for="p in plugs" :key="p.id">
              <tr class="hover:bg-slate-900/50 cursor-pointer" :class="store.ecoGuardSelectedPlug === p.id ? 'bg-emerald-500/10' : ''" @click="selectPlugForChart(p.id)">
                <td class="py-2.5 pr-2 font-semibold text-white">
                  {{ p.name }}
                  <span v-if="p.lockedAlwaysOn" class="ml-1.5 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[9px] font-bold">Bloccata</span>
                  <span v-else-if="p.profile === 'protected'" class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">Protetta</span>
                  <span v-else-if="p.cycleGuard" class="ml-1.5 px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[9px] font-bold">Ciclo: {{ p.cycleState }}</span>
                  <span v-if="p.snoozeUntil" class="ml-1.5 px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[9px] font-bold">Snooze</span>
                </td>
                <td class="py-2.5 px-2 font-mono text-slate-200">{{ Number(p.powerW || 0).toFixed(1) }} W</td>
                <td class="py-2.5 px-2 font-mono text-slate-400">{{ Number(p.baselineStandbyW || 0).toFixed(1) }} W</td>
                <td class="py-2.5 px-2">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border" :class="roiBadge(p.roiLevel).cls">{{ roiBadge(p.roiLevel).label }}</span>
                </td>
                <td class="py-2.5 px-2" @click.stop>
                  <select :disabled="p.lockedAlwaysOn" :value="p.mode" @change="setPlugMode(p.id, $event.target.value)" class="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-white disabled:opacity-50">
                    <option value="excluded">Esclusa</option>
                    <option value="learning">Training</option>
                    <option value="dry_run">Dry-Run</option>
                    <option value="active">Attiva</option>
                  </select>
                </td>
                <td class="py-2.5 pl-2 text-right space-x-1 whitespace-nowrap" @click.stop>
                  <button v-if="!p.lockedAlwaysOn" type="button" @click="startEditPlug(p)" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px]">
                    <i class="fa-solid fa-sliders"></i>
                  </button>
                  <button v-if="!p.lockedAlwaysOn" type="button" @click="store.restoreEcoGuardTarget({ domain: 'plugs', targetId: p.id, snoozeMinutes: 180 })" class="px-2 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                    Riaccendi
                  </button>
                </td>
              </tr>
              <tr v-if="editingPlugId === p.id" class="bg-slate-900/70">
                <td colspan="6" class="p-3" @click.stop>
                  <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                    <label class="space-y-1">
                      <span class="text-slate-400">Standby max (W)</span>
                      <input type="number" step="0.5" v-model.number="plugDraft.standbyMaxW" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="text-slate-400">Cooldown (min)</span>
                      <input type="number" v-model.number="plugDraft.safeCooldownMinutes" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white" />
                    </label>
                    <label class="flex items-center gap-2 text-slate-300"><input type="checkbox" v-model="plugDraft.autoOffNight" />Auto-OFF Notte</label>
                    <label class="flex items-center gap-2 text-slate-300"><input type="checkbox" v-model="plugDraft.autoOffAway" />Auto-OFF Away</label>
                    <label class="flex items-center gap-2 text-slate-300"><input type="checkbox" v-model="plugDraft.autoOnMorning" />Auto-ON Mattina</label>
                    <label class="flex items-center gap-2 text-slate-300"><input type="checkbox" v-model="plugDraft.autoOnOnHome" />Auto-ON Rientro</label>
                    <div class="col-span-2 flex justify-end gap-2">
                      <button type="button" @click="editingPlugId = null" class="px-3 py-1 rounded-lg bg-slate-800 text-slate-300">Annulla</button>
                      <button type="button" @click="savePlugDraft(p.id)" class="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold">Salva</button>
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <!-- Grafico 24h Feriali vs Weekend -->
      <div class="pt-3 border-t border-slate-800 space-y-2">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="text-xs font-bold text-slate-200">
            Profilo Orario 24h — <span class="text-emerald-400">{{ store.ecoGuardSelectedPlug || 'Totale Casa' }}</span>
          </div>
          <div class="flex items-center gap-1 bg-slate-900 rounded-lg p-0.5 border border-slate-800 text-[11px]">
            <button type="button" @click="profileDayType = 'weekday'" class="px-2.5 py-1 rounded font-semibold" :class="profileDayType === 'weekday' ? 'bg-cyan-600 text-white' : 'text-slate-400'">Feriali</button>
            <button type="button" @click="profileDayType = 'weekend'" class="px-2.5 py-1 rounded font-semibold" :class="profileDayType === 'weekend' ? 'bg-cyan-600 text-white' : 'text-slate-400'">Weekend / Festivi</button>
          </div>
        </div>
        <div class="h-56">
          <Bar :data="profileChartData" :options="profileChartOptions" />
        </div>
      </div>
    </div>

    <!-- Sezione 2: Illuminazione Antispreco -->
    <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <h4 class="text-sm font-bold text-white"><i class="fa-solid fa-lightbulb text-amber-400 mr-2"></i>Illuminazione Antispreco</h4>
        <span class="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-bold">Valori Stimati (Virtual Wattmeter)</span>
      </div>

      <!-- Barra di Stato Live: Alba/Tramonto/Meteo + Guardia Cinema/TV Salone -->
      <div class="flex flex-wrap items-center gap-2 text-[11px]">
        <div class="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/80 border border-slate-800">
          <i class="fa-solid fa-sun text-amber-400"></i>
          <template v-if="daylightInfo?.sunrise && daylightInfo?.sunset">
            <span class="text-slate-300">Alba <strong class="text-white">{{ daylightInfo.sunrise }}</strong> · Tramonto <strong class="text-white">{{ daylightInfo.sunset }}</strong></span>
            <span class="text-slate-500">|</span>
            <span class="text-slate-400">Finestra: <strong class="text-slate-200">{{ daylightInfo.effectiveStart }}–{{ daylightInfo.effectiveEnd }}</strong></span>
          </template>
          <span v-else class="text-slate-400">Finestra: <strong class="text-slate-200">{{ daylightInfo?.effectiveStart || lightsCfg.daytimeWindow?.start }}–{{ daylightInfo?.effectiveEnd || lightsCfg.daytimeWindow?.end }}</strong></span>
          <span v-if="daylightInfo?.cloudCover !== null && daylightInfo?.cloudCover !== undefined" class="text-slate-400">· Nuvole <strong class="text-slate-200">{{ daylightInfo.cloudCover }}%</strong></span>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border" :class="daylightBadge.cls">{{ daylightBadge.label }}</span>
        </div>

        <div v-if="saloneMediaGuard.active" class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-500/15 border border-purple-500/35 text-purple-200 font-semibold">
          <span>🎬 Modalità Cinema / TV Attiva (Salone protetto)</span>
          <span class="text-[10px] text-purple-300/90">
            <template v-if="saloneMediaGuard.cinemaActive && saloneMediaGuard.tvActive">Cinema · TV {{ saloneMediaGuard.tvPowerW }}W</template>
            <template v-else-if="saloneMediaGuard.cinemaActive">Cinema</template>
            <template v-else>TV {{ saloneMediaGuard.tvPowerW }}W</template>
          </span>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div class="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
          <div class="flex items-center justify-between">
            <span class="font-bold text-white">Casa Vuota (Away)</span>
            <input type="checkbox" :checked="lightsCfg.awayEnabled" @change="updateLightsRule({ awayEnabled: $event.target.checked })" />
          </div>
          <label class="flex items-center gap-2 text-slate-400">
            Attesa (min):
            <input type="number" class="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-white" :value="lightsCfg.awayDelayMinutes" @change="updateLightsRule({ awayDelayMinutes: Number($event.target.value) })" />
          </label>
          <p class="text-[10px] text-slate-500">Guardia attiva: Ospiti Fidi + sensore movimento corridoio. Spegne tutte le stanze.</p>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
          <div class="flex items-center justify-between">
            <span class="font-bold text-white">Dimenticate di Giorno</span>
            <input type="checkbox" :checked="lightsCfg.daytimeEnabled" @change="updateLightsRule({ daytimeEnabled: $event.target.checked })" />
          </div>
          <label class="flex items-center gap-2 text-slate-300 text-[11px]">
            <input type="checkbox" :checked="lightsCfg.useSolarWeatherFilter !== false" @change="updateLightsRule({ useSolarWeatherFilter: $event.target.checked })" />
            Usa Alba/Tramonto + Meteo reale
          </label>
          <div class="grid grid-cols-2 gap-2 text-[11px] text-slate-400">
            <label class="flex flex-col gap-0.5">
              <span>Nuvole max (%)</span>
              <input type="number" min="0" max="100" class="w-full bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-white font-mono" :value="lightsCfg.maxDaytimeCloudCover ?? 70" @change="updateLightsRule({ maxDaytimeCloudCover: Number($event.target.value) })" />
            </label>
            <label class="flex flex-col gap-0.5">
              <span>Margine solare (min)</span>
              <input type="number" min="0" max="180" class="w-full bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-white font-mono" :value="lightsCfg.solarMarginMinutes ?? 45" @change="updateLightsRule({ solarMarginMinutes: Number($event.target.value) })" />
            </label>
          </div>
          <label class="flex items-center gap-2 text-slate-300 text-[11px]">
            <input type="checkbox" :checked="lightsCfg.useLuxFilter" @change="updateLightsRule({ useLuxFilter: $event.target.checked })" />
            Filtro lux corridoio (≥ {{ lightsCfg.minDaytimeLux }} lux)
          </label>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
          <div class="flex items-center justify-between">
            <span class="font-bold text-white">Dimenticate di Notte</span>
            <input type="checkbox" :checked="lightsCfg.nightEnabled" @change="updateLightsRule({ nightEnabled: $event.target.checked })" />
          </div>
          <div class="text-[11px] text-slate-400">Fascia: {{ lightsCfg.nightWindow?.start }} – {{ lightsCfg.nightWindow?.end }}</div>
          <label class="flex items-center gap-2 text-slate-400">
            Max ON (min):
            <input type="number" class="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-white" :value="lightsCfg.nightMaxMinutes ?? 60" @change="updateLightsRule({ nightMaxMinutes: Number($event.target.value) })" />
          </label>
          <div class="pt-1 space-y-1">
            <div class="text-[10px] text-slate-400 font-semibold">Stanze attive di notte:</div>
            <div class="flex flex-wrap gap-1.5">
              <label v-for="room in ALL_NIGHT_ROOMS" :key="room" class="flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] cursor-pointer transition" :class="isRoomEnabledInList(room, lightsCfg.nightEnabledRooms) ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200 font-semibold' : 'bg-slate-950/60 border-slate-800 text-slate-500'">
                <input type="checkbox" class="accent-indigo-500" :checked="isRoomEnabledInList(room, lightsCfg.nightEnabledRooms)" @change="toggleNightRoom(room, $event.target.checked)" />
                <span>{{ room }}</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      <!-- Soglie & attivazione diurna per stanza -->
      <div class="space-y-1.5">
        <div class="text-[11px] font-semibold text-slate-400">Regola Diurna per Stanza (spunta per abilitare · minuti max ON)</div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
          <div v-for="(mins, room) in lightsCfg.daytimeThresholdsMinutes" :key="room" class="p-2 rounded-lg border space-y-1 transition" :class="isRoomEnabledInList(room, lightsCfg.daytimeEnabledRooms) ? 'bg-emerald-500/10 border-emerald-500/35' : 'bg-slate-900/40 border-slate-800 opacity-60'">
            <label class="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" class="accent-emerald-500" :checked="isRoomEnabledInList(room, lightsCfg.daytimeEnabledRooms)" @change="toggleDaytimeRoom(room, $event.target.checked)" />
              <span class="truncate" :class="isRoomEnabledInList(room, lightsCfg.daytimeEnabledRooms) ? 'text-white font-semibold' : 'text-slate-400'">{{ room }}</span>
            </label>
            <input type="number" class="w-full bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-white font-mono" :value="mins" @change="updateRoomDaytimeThreshold(room, $event.target.value)" />
          </div>
        </div>
      </div>

      <!-- Luci attualmente accese o in snooze -->
      <div v-if="activeOrSnoozedLights.length > 0" class="pt-2 border-t border-slate-800 space-y-2 text-xs">
        <div class="font-bold text-slate-300">Luci Accese / In Snooze ({{ activeOrSnoozedLights.length }})</div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          <div v-for="l in activeOrSnoozedLights" :key="l.targetId" class="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="font-semibold text-white truncate">
                {{ l.name }}
                <span v-if="l.snoozeUntil" class="ml-1 px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[9px] font-bold">Snooze</span>
              </div>
              <div class="text-[10px] text-slate-400 truncate">{{ l.room }} · {{ l.isOn ? `${l.onMinutes || 0} min ON` : 'Spenta' }}</div>
            </div>
            <div class="font-mono text-[11px] text-amber-300 shrink-0">{{ Number(l.estimatedW || 0).toFixed(1) }} W</div>
          </div>
        </div>
      </div>

      <!-- Luci protette & Consumi per stanza -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800 text-xs">
        <div class="space-y-2">
          <div class="font-bold text-slate-300">Luci Protette (escluse da auto-OFF)</div>
          <div class="flex gap-2">
            <input v-model="newProtectedLight" type="text" placeholder="Nome o ID luce..." class="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-white" />
            <button type="button" @click="addProtectedLight" class="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold">Aggiungi</button>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <span v-for="pl in lightsCfg.protectedLights" :key="pl" class="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-200 text-[11px]">
              {{ pl }} <button type="button" @click="removeProtectedLight(pl)" class="ml-1 text-rose-400">×</button>
            </span>
            <span v-if="!lightsCfg.protectedLights?.length" class="text-slate-500 text-[11px]">Nessuna luce protetta.</span>
          </div>
        </div>
        <div class="space-y-2">
          <div class="font-bold text-slate-300">Consumi Mese per Stanza (Stimati)</div>
          <div class="space-y-1">
            <div v-for="r in roomBreakdown" :key="r.room" class="flex justify-between text-[11px] bg-slate-900/50 rounded px-2.5 py-1">
              <span class="text-slate-300">{{ r.room }}</span>
              <span class="font-mono text-amber-300">{{ r.kwh }} kWh · €{{ r.eur }}</span>
            </div>
            <div v-if="roomBreakdown.length === 0" class="text-slate-500 text-[11px]">In attesa campioni Wattmeter.</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Sezione 3: Raccomandazioni ROI & Timeline Interventi -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <h4 class="text-sm font-bold text-white"><i class="fa-solid fa-sparkles text-emerald-400 mr-2"></i>Raccomandazioni ROI</h4>
        <div v-for="rec in topRecommendations" :key="rec.id" class="p-3 rounded-xl bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-2 text-xs">
          <div>
            <div class="font-bold text-white">{{ rec.name }}</div>
            <div class="text-[11px] text-slate-400">Standby: {{ rec.baselineStandbyW }}W · Confidenza: {{ rec.confidencePct }}%</div>
          </div>
          <div class="text-right">
            <div class="font-mono font-bold text-emerald-400">€{{ rec.annualWasteEur.toFixed(2) }}/anno</div>
            <span class="px-1.5 py-0.5 rounded-full text-[9px] font-bold border" :class="roiBadge(rec.roiLevel).cls">{{ roiBadge(rec.roiLevel).label }}</span>
          </div>
        </div>
        <div v-if="topRecommendations.length === 0" class="text-xs text-slate-500">Nessuna raccomandazione disponibile (training in corso).</div>
      </div>

      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <h4 class="text-sm font-bold text-white"><i class="fa-solid fa-clock-rotate-left text-cyan-400 mr-2"></i>Timeline Interventi</h4>
          <div class="flex items-center gap-1 bg-slate-900 rounded-lg p-0.5 border border-slate-800 text-[10px]">
            <button v-for="df in [{ id: 'all', label: 'Tutti' }, { id: 'plug', label: 'Prese' }, { id: 'light', label: 'Luci' }]" :key="df.id" type="button" @click="store.ecoGuardDomainFilter = df.id" class="px-2 py-0.5 rounded font-bold" :class="store.ecoGuardDomainFilter === df.id ? 'bg-emerald-600 text-white' : 'text-slate-400'">
              {{ df.label }}
            </button>
          </div>
        </div>
        <div class="space-y-2 max-h-72 overflow-y-auto pr-1">
          <div v-for="ev in filteredEvents" :key="ev.id" class="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-2 text-xs">
            <div class="min-w-0">
              <div class="font-semibold text-white truncate">{{ ev.targetName || ev.targetId }} <span class="text-[10px] text-slate-400 font-normal">· {{ fmtTs(ev.timestamp) }}</span></div>
              <div class="text-[11px] text-slate-400 truncate">{{ ev.reason }}</div>
            </div>
            <button v-if="ev.action === 'off' && ev.targetId" type="button" @click="store.restoreEcoGuardTarget({ domain: ev.domain, targetId: ev.targetId, snoozeMinutes: 180 })" class="px-2 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold shrink-0">
              Riaccendi ora
            </button>
          </div>
          <div v-if="filteredEvents.length === 0" class="text-xs text-slate-500">Nessun intervento registrato.</div>
        </div>
      </div>
    </div>
  </div>
</template>
