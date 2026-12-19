<script setup>
import { computed, onMounted } from 'vue';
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
import { Bar, Line } from 'vue-chartjs';
import { useEnergyStore } from '../stores/energyStore';

ChartJS.register(
  CategoryScale, LinearScale, BarElement, BarController,
  LineElement, LineController, PointElement, Tooltip, Legend
);

const store = useEnergyStore();
const a = computed(() => store.billsAnalytics);
const monthly = computed(() => store.billsNormalizeMonthly);
const yoyMode = computed({ get: () => store.billsYoyMode || 'eur', set: (v) => { store.billsYoyMode = v; } });

onMounted(() => {
  if (!store.billsAnalytics) store.loadBillsAnalytics({ force: false, silent: false });
});

function fmt(v, dec = 2) {
  return (Number(v) || 0).toLocaleString('it-IT', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function fmtDate(d) {
  if (!d) return '--';
  const [y, m, day] = String(d).split('-');
  return `${day}/${m}/${y}`;
}
const READING_LABEL = {
  effettiva: 'Effettiva', autolettura: 'Autolettura', stimata: 'Stimata', conguaglio: 'Conguaglio', unknown: '—'
};
function readingBadge(rt) {
  if (rt === 'stimata' || rt === 'conguaglio') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  return 'bg-slate-800 text-slate-300 border-slate-700';
}

const axisOpts = {
  ticks: { color: '#94a3b8', font: { size: 10 } },
  grid: { color: 'rgba(51, 65, 85, 0.25)' }
};
const baseOptions = (stacked = false) => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { labels: { color: '#cbd5e1', font: { size: 10 } } } },
  scales: { x: { ...axisOpts, stacked }, y: { ...axisOpts, stacked } }
});

// Riconciliazione Luce
const elecRecon = computed(() => a.value?.reconciliation?.electricity || []);
const elecReconChart = computed(() => {
  const rows = elecRecon.value;
  const k = (r, key) => (monthly.value ? r.normalizedMonthly[key] : r[key]);
  return {
    labels: rows.map((r) => r.periodLabel),
    datasets: [
      { label: 'Wallbox ABB', data: rows.map((r) => k(r, 'wallboxKwh')), backgroundColor: 'rgba(16,185,129,0.8)', stack: 's' },
      { label: 'Prese Meross & Shelly', data: rows.map((r) => k(r, 'plugsKwh')), backgroundColor: 'rgba(14,165,233,0.8)', stack: 's' },
      { label: 'Non Monitorato', data: rows.map((r) => k(r, 'unmonitoredKwh')), backgroundColor: 'rgba(100,116,139,0.7)', stack: 's' }
    ]
  };
});

// Riconciliazione Gas
const gasRecon = computed(() => a.value?.reconciliation?.gas || []);
const gasReconChart = computed(() => {
  const rows = gasRecon.value;
  return {
    labels: rows.map((r) => r.periodLabel),
    datasets: [
      { label: 'Bolletta (Smc)', data: rows.map((r) => (monthly.value ? r.normalizedMonthly.billSmc : r.billSmc)), backgroundColor: 'rgba(249,115,22,0.8)' },
      { label: 'Bosch CT200 (m³)', data: rows.map((r) => (monthly.value ? r.normalizedMonthly.boschM3 : r.boschM3)), backgroundColor: 'rgba(244,63,94,0.7)' }
    ]
  };
});

// Scomposizione costi
function costChart(series) {
  const m = monthly.value;
  return {
    labels: series.map((s) => s.shortLabel),
    datasets: [
      { label: 'Variabile Lorda', data: series.map((s) => (m ? s.variableGrossMonthlyEur : s.variableGrossEur)), backgroundColor: 'rgba(245,158,11,0.85)', stack: 'c' },
      { label: 'Fissi Lordi', data: series.map((s) => (m ? s.fixedGrossMonthlyEur : s.fixedGrossEur)), backgroundColor: 'rgba(99,102,241,0.85)', stack: 'c' },
      { label: 'Canone TV', data: series.map((s) => (m ? s.canoneTvMonthlyEur : s.canoneTvEur)), backgroundColor: 'rgba(168,85,247,0.85)', stack: 'c' }
    ]
  };
}
const elecCostSeries = computed(() => a.value?.costBreakdown?.electricity || []);
const gasCostSeries = computed(() => a.value?.costBreakdown?.gas || []);
const elecCostChart = computed(() => costChart(elecCostSeries.value));
const gasCostChart = computed(() => costChart(gasCostSeries.value));
const costOptions = (series) => ({
  ...baseOptions(true),
  plugins: {
    legend: { labels: { color: '#cbd5e1', font: { size: 10 } } },
    tooltip: {
      callbacks: {
        afterBody: (items) => {
          const s = series.value[items[0]?.dataIndex];
          if (!s) return '';
          return [
            `Consumi netti: ${fmt(s.quotaConsumiEur)} €`,
            `Fissi netti: ${fmt(s.fixedNetEur)} €`,
            `Imposte/IVA: ${fmt(s.taxesAndVatEur)} €`,
            `Totale da pagare: ${fmt(s.totalToPayEur)} €`
          ];
        }
      }
    }
  }
});

function priceChart(items) {
  return {
    labels: items.map((i) => i.periodLabel),
    datasets: [
      { label: 'Netto', data: items.map((i) => i.unitPriceNet), borderColor: '#38bdf8', backgroundColor: '#38bdf8', tension: 0.25 },
      { label: 'Lordo', data: items.map((i) => i.unitPriceGross), borderColor: '#f59e0b', backgroundColor: '#f59e0b', tension: 0.25 }
    ]
  };
}
const elecPriceChart = computed(() => priceChart(a.value?.priceTrend?.electricity || []));
const gasPriceChart = computed(() => priceChart(a.value?.priceTrend?.gas || []));

// YoY
function yoyChart(y) {
  if (!y) return { labels: [], datasets: [] };
  const key = yoyMode.value === 'eur' ? 'eur' : 'qty';
  return {
    labels: y.labels,
    datasets: [
      { label: String(y.currentYear || 'Anno corrente'), data: y.currentYearMonthly.map((x) => (x ? x[key] : null)), backgroundColor: 'rgba(245,158,11,0.85)' },
      { label: String(y.previousYear || 'Anno precedente'), data: y.previousYearMonthly.map((x) => (x ? x[key] : null)), backgroundColor: 'rgba(100,116,139,0.7)' }
    ]
  };
}
const elecYoy = computed(() => yoyChart(a.value?.yoy?.electricity));
const gasYoy = computed(() => yoyChart(a.value?.yoy?.gas));
const hasProRata = (y) => (y?.currentYearMonthly || []).concat(y?.previousYearMonthly || []).some((x) => x?.isProRata);

// Archivio
const archiveRows = computed(() => {
  let rows = (a.value?.archive || []).slice();
  if (store.billsArchiveFilter !== 'all') rows = rows.filter((r) => r.type === store.billsArchiveFilter);
  const { key, dir } = store.billsArchiveSort;
  rows.sort((x, y) => {
    const vx = x[key] ?? ''; const vy = y[key] ?? '';
    const c = typeof vx === 'number' && typeof vy === 'number' ? vx - vy : String(vx).localeCompare(String(vy));
    return dir === 'asc' ? c : -c;
  });
  return rows;
});
function sortBy(key) {
  const cur = store.billsArchiveSort;
  store.billsArchiveSort = { key, dir: cur.key === key && cur.dir === 'desc' ? 'asc' : 'desc' };
}

const thermal = computed(() => a.value?.thermalEconomics);
const ai = computed(() => a.value?.aiReport);
const sync = computed(() => a.value?.syncStatus || store.dolomitiBills?.status || {});
const projE = computed(() => a.value?.projection?.electricity);
const projG = computed(() => a.value?.projection?.gas);
const ytdE = computed(() => a.value?.yoy?.electricity?.ytd);
const ytdG = computed(() => a.value?.yoy?.gas?.ytd);
function pctText(v) {
  return v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${fmt(v, 1)}%`;
}
const sevClass = (s) => (s === 'warning'
  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
  : s === 'opportunity'
    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
    : 'border-slate-700 bg-slate-900/70 text-slate-200');
</script>

<template>
  <div class="space-y-4">
    <!-- Header -->
    <div class="glass-card rounded-2xl p-5 border border-amber-500/25 space-y-3">
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div class="flex items-center gap-2.5">
          <i class="fa-solid fa-file-invoice-dollar text-amber-400 text-lg"></i>
          <div>
            <h3 class="text-sm font-bold text-white">Centro Bollette Luce &amp; Gas</h3>
            <p class="text-[11px] text-slate-400">
              Ultimo sync:
              <strong class="text-slate-200">{{ sync.lastSyncAt ? new Date(sync.lastSyncAt).toLocaleString('it-IT') : 'Mai' }}</strong>
              <span v-if="sync.lastSyncError" class="text-rose-400 ml-2">· {{ sync.lastSyncError }}</span>
            </p>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <div class="flex rounded-xl overflow-hidden border border-slate-700 text-xs">
            <button type="button" class="px-2.5 py-1.5 font-semibold" :class="!monthly ? 'bg-amber-500/25 text-amber-200' : 'bg-slate-900 text-slate-400'" @click="store.billsNormalizeMonthly = false">Per Bolletta</button>
            <button type="button" class="px-2.5 py-1.5 font-semibold" :class="monthly ? 'bg-amber-500/25 text-amber-200' : 'bg-slate-900 text-slate-400'" @click="store.billsNormalizeMonthly = true">Media Mensile</button>
          </div>
          <button type="button" :disabled="store.dolomitiSyncing" @click="store.syncDolomitiBills(false)" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-60">
            <i class="fa-solid mr-1.5" :class="store.dolomitiSyncing ? 'fa-circle-notch fa-spin' : 'fa-rotate'"></i>{{ store.dolomitiSyncing ? 'Sync in corso...' : 'Sincronizza da Drive' }}
          </button>
          <button type="button" :disabled="store.dolomitiSyncing" @click="store.syncDolomitiBills(true)" class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold disabled:opacity-60">Forza Ri-Sync</button>
          <a href="/api/energy/bills-export-csv" class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold"><i class="fa-solid fa-file-csv mr-1"></i>Esporta CSV</a>
        </div>
      </div>
      <div v-if="store.billsAnalyticsError" class="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">{{ store.billsAnalyticsError }}</div>
    </div>

    <div v-if="store.billsAnalyticsLoading && !a" class="text-xs text-slate-400 p-3">
      <i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-amber-400"></i>Caricamento analisi bollette...
    </div>

    <template v-if="a">
      <!-- KPI -->
      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <div class="glass-card rounded-2xl p-4 border border-slate-800 space-y-2">
          <div class="text-[11px] text-slate-400">⚡ Prossima Bolletta Luce · {{ projE?.cycleLabel }}</div>
          <div class="text-xl font-black text-amber-300 font-mono">{{ fmt(projE?.projectedTotalEur) }} €</div>
          <div class="text-[11px] text-slate-400 font-mono">{{ fmt(projE?.minEur, 0) }}–{{ fmt(projE?.maxEur, 0) }} € · ~{{ fmt(projE?.projectedKwh, 0) }} kWh</div>
          <div class="h-2 rounded-full bg-slate-800 overflow-hidden"><div class="h-full bg-amber-400" :style="{ width: (projE?.progressPct || 0) + '%' }"></div></div>
          <div class="text-[10px] text-slate-500">{{ projE?.note }}</div>
          <span v-if="projE?.pendingClosedPeriods?.length" class="inline-block px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30">{{ projE.pendingClosedPeriods.length }} period{{ projE.pendingClosedPeriods.length === 1 ? 'o' : 'i' }} in attesa PDF</span>
        </div>
        <div class="glass-card rounded-2xl p-4 border border-slate-800 space-y-2">
          <div class="text-[11px] text-slate-400">🔥 Prossima Bolletta Gas · {{ projG?.cycleLabel }}</div>
          <div class="text-xl font-black text-orange-300 font-mono">{{ fmt(projG?.projectedTotalEur) }} €</div>
          <div class="text-[11px] text-slate-400 font-mono">Bosch {{ fmt(projG?.boschMtdM3) }} m³ → ~{{ fmt(projG?.projectedSmc, 0) }} Smc</div>
          <div class="h-2 rounded-full bg-slate-800 overflow-hidden"><div class="h-full bg-orange-400" :style="{ width: (projG?.progressPct || 0) + '%' }"></div></div>
          <span v-if="projG?.pendingClosedPeriods?.length" class="inline-block px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30">{{ projG.pendingClosedPeriods.length }} period{{ projG.pendingClosedPeriods.length === 1 ? 'o' : 'i' }} in attesa PDF</span>
        </div>
        <div class="glass-card rounded-2xl p-4 border border-slate-800 space-y-1.5 text-xs">
          <div class="text-[11px] text-slate-400">📈 Trend YoY (YTD mesi omogenei)</div>
          <div class="flex justify-between"><span class="text-slate-300">Luce</span><span class="font-mono text-amber-300">{{ pctText(ytdE?.deltaQtyPct) }} kWh · {{ pctText(ytdE?.deltaEurPct) }} €</span></div>
          <div class="flex justify-between"><span class="text-slate-300">Gas</span><span class="font-mono text-orange-300">{{ pctText(ytdG?.deltaQtyPct) }} Smc · {{ pctText(ytdG?.deltaEurPct) }} €</span></div>
        </div>
        <div class="glass-card rounded-2xl p-4 border border-slate-800 space-y-1.5 text-xs">
          <div class="text-[11px] text-slate-400">🌡️ Convenienza Termica Gas vs Haier</div>
          <div class="flex justify-between font-mono"><span class="text-slate-300">Gas</span><span class="text-orange-300">{{ fmt(thermal?.gasEurPerThermalKwh, 4) }} €/kWh<sub>t</sub></span></div>
          <div class="flex justify-between font-mono"><span class="text-slate-300">Haier (COP {{ thermal?.estimatedCop }})</span><span class="text-cyan-300">{{ fmt(thermal?.haierEurPerThermalKwh, 4) }} €/kWh<sub>t</sub></span></div>
          <div class="text-[11px] text-slate-400">COP di pareggio: <strong class="text-white">{{ thermal?.breakevenCop ?? '—' }}</strong></div>
          <div class="text-[11px] font-semibold" :class="thermal?.winner === 'haier_ac' ? 'text-cyan-300' : thermal?.winner === 'bosch_gas' ? 'text-orange-300' : 'text-slate-300'">{{ thermal?.summaryLabel }}</div>
        </div>
      </div>

      <!-- Riconciliazione Luce -->
      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">⚡ Riconciliazione Luce: Bolletta vs Dispositivi (kWh)</h4>
        <div v-if="elecRecon.length" class="h-60"><Bar :data="elecReconChart" :options="baseOptions(true)" /></div>
        <div v-else class="text-xs text-slate-500">Nessuna bolletta luce sincronizzata.</div>
        <div class="flex flex-wrap gap-2 text-[10px]">
          <span v-for="r in elecRecon" :key="r.id" class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
            {{ r.periodLabel }}
            <span v-if="!r.hasPlugsTelemetry" class="ml-1 px-1.5 rounded bg-amber-500/15 text-amber-300">Telemetria prese non attiva</span>
            <span v-if="r.billBands" class="ml-1 font-mono text-slate-400">F1 {{ r.billBands.f1Kwh ?? '–' }}/F2 {{ r.billBands.f2Kwh ?? '–' }}/F3 {{ r.billBands.f3Kwh ?? '–' }}<template v-if="r.measuredBands"> · misurate {{ r.measuredBands.f1Kwh }}/{{ r.measuredBands.f2Kwh }}/{{ r.measuredBands.f3Kwh }}</template></span>
          </span>
        </div>
      </div>

      <!-- Riconciliazione Gas -->
      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🔥 Riconciliazione Gas: Smc Bolletta vs m³ Bosch CT200</h4>
        <div v-if="gasRecon.length" class="h-60"><Bar :data="gasReconChart" :options="baseOptions(false)" /></div>
        <div v-else class="text-xs text-slate-500">Nessuna bolletta gas sincronizzata.</div>
        <div class="flex flex-wrap gap-2 text-[10px]">
          <span v-for="r in gasRecon" :key="r.id" class="px-2 py-1 rounded-lg border" :class="r.anomalyFlag ? 'bg-amber-500/10 border-amber-500/40 text-amber-200' : 'bg-slate-900 border-slate-800 text-slate-300'">
            {{ r.periodLabel }} · {{ READING_LABEL[r.readingType] }}
            <span v-if="r.correctionFactorC"> · C {{ r.correctionFactorC }}</span>
            <span v-if="r.anomalyReason"> · ⚠ {{ r.anomalyReason }}</span>
          </span>
        </div>
      </div>

      <!-- Scomposizione costi -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">⚡ Scomposizione Costi Luce (€{{ monthly ? '/mese' : '' }})</h4>
          <div class="h-56"><Bar :data="elecCostChart" :options="costOptions(elecCostSeries ? { value: elecCostSeries } : { value: [] })" /></div>
          <h4 class="text-[11px] text-slate-400">Prezzo unitario €/kWh</h4>
          <div class="h-40"><Line :data="elecPriceChart" :options="baseOptions(false)" /></div>
        </div>
        <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🔥 Scomposizione Costi Gas (€{{ monthly ? '/mese' : '' }})</h4>
          <div class="h-56"><Bar :data="gasCostChart" :options="costOptions({ value: gasCostSeries })" /></div>
          <h4 class="text-[11px] text-slate-400">Prezzo unitario €/Smc</h4>
          <div class="h-40"><Line :data="gasPriceChart" :options="baseOptions(false)" /></div>
        </div>
      </div>

      <!-- YoY -->
      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">📅 Confronto Anno su Anno</h4>
          <div class="flex rounded-xl overflow-hidden border border-slate-700 text-xs">
            <button type="button" class="px-2.5 py-1" :class="yoyMode === 'eur' ? 'bg-amber-500/25 text-amber-200' : 'bg-slate-900 text-slate-400'" @click="yoyMode = 'eur'">€</button>
            <button type="button" class="px-2.5 py-1" :class="yoyMode === 'qty' ? 'bg-amber-500/25 text-amber-200' : 'bg-slate-900 text-slate-400'" @click="yoyMode = 'qty'">Unità</button>
          </div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <div class="text-[11px] text-slate-400 mb-1">Luce <span v-if="hasProRata(a.yoy.electricity)" class="ml-1 px-1.5 rounded bg-slate-800 text-slate-300">pro-rata</span></div>
            <div class="h-48"><Bar :data="elecYoy" :options="baseOptions(false)" /></div>
          </div>
          <div>
            <div class="text-[11px] text-slate-400 mb-1">Gas <span v-if="hasProRata(a.yoy.gas)" class="ml-1 px-1.5 rounded bg-slate-800 text-slate-300">pro-rata</span></div>
            <div class="h-48"><Bar :data="gasYoy" :options="baseOptions(false)" /></div>
          </div>
        </div>
      </div>

      <!-- Archivio -->
      <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🗂️ Archivio Bollette Ufficiali</h4>
          <div class="flex gap-1.5">
            <button v-for="f in [{id:'all',l:'Tutte'},{id:'electricity',l:'Luce'},{id:'gas',l:'Gas'}]" :key="f.id" type="button" class="px-2.5 py-1 rounded-lg text-xs border" :class="store.billsArchiveFilter === f.id ? 'bg-amber-500/20 text-amber-200 border-amber-400/50' : 'bg-slate-900 text-slate-400 border-slate-800'" @click="store.billsArchiveFilter = f.id">{{ f.l }}</button>
          </div>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-[11px] text-left">
            <thead class="text-slate-400">
              <tr>
                <th class="p-1.5 cursor-pointer" @click="sortBy('sortKey')">Periodo</th>
                <th class="p-1.5">Cad.</th>
                <th class="p-1.5">Offerta</th>
                <th class="p-1.5">Emissione/Scad.</th>
                <th class="p-1.5">Lettura</th>
                <th class="p-1.5 cursor-pointer" @click="sortBy('quantity')">Qtà</th>
                <th class="p-1.5">Fissa</th>
                <th class="p-1.5">Variab.</th>
                <th class="p-1.5">TV</th>
                <th class="p-1.5 cursor-pointer" @click="sortBy('totalToPayEur')">Totale</th>
                <th class="p-1.5">€/u</th>
                <th class="p-1.5">PDF</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="b in archiveRows" :key="b.id" class="border-t border-slate-800 text-slate-200">
                <td class="p-1.5">{{ b.type === 'gas' ? '🔥' : '⚡' }} {{ b.periodLabel }}</td>
                <td class="p-1.5"><span class="px-1.5 rounded bg-slate-800">{{ b.monthsCount }}m</span></td>
                <td class="p-1.5 max-w-[140px] truncate">{{ b.offer }}</td>
                <td class="p-1.5 font-mono">{{ fmtDate(b.issuedDate) }} / {{ fmtDate(b.dueDate) }}</td>
                <td class="p-1.5"><span class="px-1.5 py-0.5 rounded border" :class="readingBadge(b.readingType)">{{ READING_LABEL[b.readingType] }}</span></td>
                <td class="p-1.5 font-mono">{{ fmt(b.quantity, 0) }} {{ b.unit }}</td>
                <td class="p-1.5 font-mono">{{ fmt(b.fixedGrossEur) }}</td>
                <td class="p-1.5 font-mono">{{ fmt(b.variableGrossEur) }}</td>
                <td class="p-1.5 font-mono">{{ fmt(b.canoneTvEur) }}</td>
                <td class="p-1.5 font-mono font-bold text-amber-300">{{ fmt(b.totalToPayEur) }} €</td>
                <td class="p-1.5 font-mono">{{ fmt(b.unitPriceGross, 4) }}</td>
                <td class="p-1.5">
                  <a v-if="b.driveWebViewLink" :href="b.driveWebViewLink" target="_blank" rel="noopener noreferrer" class="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300">PDF Drive</a>
                  <span v-else class="text-slate-600">—</span>
                </td>
              </tr>
              <tr v-if="!archiveRows.length"><td colspan="12" class="p-3 text-center text-slate-500">Nessuna bolletta.</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- AI -->
      <div class="glass-card rounded-2xl p-5 border border-indigo-500/25 space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">✨ Analisi AI Bollette (Gemini)</h4>
            <p class="text-[11px] text-slate-400">
              <template v-if="ai">Ultimo report: {{ new Date(ai.generatedAt).toLocaleString('it-IT') }}</template>
              <template v-else>Nessun report generato.</template>
              <span v-if="a.aiReportStale" class="ml-2 px-1.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">Nuovi dati disponibili</span>
            </p>
          </div>
          <button type="button" :disabled="store.billsAiLoading" @click="store.runBillsAiAnalysis({ force: true })" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-60">
            <i class="fa-solid mr-1.5" :class="store.billsAiLoading ? 'fa-circle-notch fa-spin' : 'fa-wand-magic-sparkles'"></i>Analizza con Gemini
          </button>
        </div>
        <template v-if="ai">
          <div class="text-sm font-bold text-white">{{ ai.headline }}</div>
          <p class="text-xs text-slate-300">{{ ai.summary }}</p>
          <p v-if="ai.thermalVerdict" class="text-xs text-cyan-300">🌡️ {{ ai.thermalVerdict }}</p>
          <div v-if="ai.estimatedAnnualSavingsEur" class="text-xs text-emerald-300 font-mono">Risparmio stimato: ~{{ fmt(ai.estimatedAnnualSavingsEur, 0) }} €/anno</div>
          <ul v-if="ai.anomalies?.length" class="text-xs text-amber-200 list-disc pl-5"><li v-for="(an, i) in ai.anomalies" :key="i">{{ an }}</li></ul>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
            <div v-for="(ins, i) in ai.insights" :key="i" class="p-3 rounded-xl border text-xs space-y-1" :class="sevClass(ins.severity)">
              <div class="flex justify-between gap-2"><strong>{{ ins.title }}</strong><span v-if="ins.estimatedSavingsEurPerYear" class="font-mono shrink-0">-{{ fmt(ins.estimatedSavingsEurPerYear, 0) }} €/anno</span></div>
              <p class="text-[11px] opacity-90">{{ ins.detail }}</p>
            </div>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
