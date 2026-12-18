<script setup>
import { computed, watch } from 'vue';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  BarController,
  LineElement,
  LineController,
  PointElement,
  Filler,
  Tooltip,
  Legend
} from 'chart.js';
import { Bar, Line } from 'vue-chartjs';
import { useEnergyStore } from '../stores/energyStore';
import { useAdminStore } from '../stores/adminStore';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  BarController,
  LineElement,
  LineController,
  PointElement,
  Filler,
  Tooltip,
  Legend
);

const store = useEnergyStore();
const adminStore = useAdminStore();

const isModOn = (id) => {
  const st = adminStore.homeSnapshot?.modules?.states;
  if (st && Object.prototype.hasOwnProperty.call(st, id)) return st[id] !== false;
  return (typeof window !== 'undefined' && typeof window.isModuleEnabled === 'function') ? window.isModuleEnabled(id) : true;
};

const hasAnyPlugs = computed(() => isModOn('meross_plugs') || isModOn('shelly_energy'));

const tabs = computed(() => {
  const list = [
    { id: 'overview', label: 'Panoramica Consumi', icon: 'fa-gauge-high', color: 'text-amber-400' }
  ];
  if (hasAnyPlugs.value || isModOn('abb_wallbox')) {
    list.push({ id: 'electricity', label: 'Elettricità & Storico', icon: 'fa-chart-column', color: 'text-cyan-400' });
  }
  if (isModOn('bosch_climate')) {
    list.push({ id: 'gas', label: 'Caldaia Gas Bosch', icon: 'fa-fire-flame-curved', color: 'text-rose-400' });
  }
  if (isModOn('abb_wallbox') || isModOn('volvo_ev')) {
    list.push({ id: 'ev', label: 'Ricarica EV & Risparmio', icon: 'fa-charging-station', color: 'text-emerald-400' });
  }
  if (hasAnyPlugs.value) {
    list.push({ id: 'plugs', label: 'Prese Smart', icon: 'fa-plug', color: 'text-cyan-400' });
  }
  if (isModOn('bosch_climate') || isModOn('haier_ac')) {
    list.push({ id: 'thermal', label: 'Analisi Termica', icon: 'fa-temperature-half', color: 'text-indigo-400' });
  }
  if (isModOn('dolomiti_bills')) {
    list.push({ id: 'bills', label: 'Scadenzario Extra', icon: 'fa-file-invoice-dollar', color: 'text-amber-300' });
  }
  return list;
});

watch(tabs, (nextTabs) => {
  if (nextTabs.length > 0 && !nextTabs.some((t) => t.id === store.activeTab)) {
    store.activeTab = nextTabs[0].id;
  }
}, { immediate: true });

const meterBarColor = computed(() => {
  const st = store.meterGuard.status;
  if (st === 'CRITICAL') return 'bg-rose-500';
  if (st === 'WARNING') return 'bg-amber-400';
  return 'bg-emerald-400';
});

const meterBadgeClass = computed(() => {
  const st = store.meterGuard.status;
  if (st === 'CRITICAL') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (st === 'WARNING') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
});

const evF3Rate = computed(() => (
  Number(store.tariff.allBands?.F3 ?? store.tariff.priceKwh ?? 0.21)
));

const evCost100Km = computed(() => (17 * evF3Rate.value).toFixed(2));

const wallboxPowerW = computed(() => Math.max(0, Math.round(Number(store.liveWallbox?.powerW) || 0)));

const wallboxPowerDisplay = computed(() => {
  const w = wallboxPowerW.value;
  return w >= 1000 ? `${(w / 1000).toFixed(2).replace('.', ',')} kW` : `${w} W`;
});

const totalMeterLoadW = computed(() => (
  Math.max(0, Math.round(Number(store.meterGuard?.currentW) || 0)) + wallboxPowerW.value
));

const totalMeterPct = computed(() => Math.min(100, Math.round((totalMeterLoadW.value / 6000) * 100)));

const wallboxSessionCostEur = computed(() => {
  const kwh = Number(store.liveWallbox?.sessionEnergyKwh) || 0;
  const rate = Number(store.tariff?.priceKwh) || 0.24;
  return +(kwh * rate).toFixed(2);
});

async function confirmStopWallbox() {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    const ok = window.confirm('Vuoi interrompere la ricarica della Volvo sulla Wallbox ABB?');
    if (!ok) return;
  }
  await store.controlWallbox('stop');
}

const ov = computed(() => store.unifiedOverview || null);
const ovWbActive = computed(() => store.overviewIncludeWallbox && isModOn('abb_wallbox'));
const ovGasCost = computed(() => (
  isModOn('bosch_climate')
    ? (Number(ov.value?.gas?.costEur ?? store.overviewStats.gasCostToday) || 0)
    : 0
));
const ovElecCost = computed(() => (
  hasAnyPlugs.value
    ? (Number(ov.value?.electricityHouse?.costEur ?? store.overviewStats.elecCostToday) || 0)
    : 0
));
const ovWbCost = computed(() => (
  ovWbActive.value ? (Number(ov.value?.wallbox?.costEur) || 0) : 0
));
const ovTotalCost = computed(() => +(ovGasCost.value + ovElecCost.value + ovWbCost.value).toFixed(2));
const ovMixPcts = computed(() => {
  const tot = ovTotalCost.value;
  if (tot <= 0) return { gas: 0, elec: 0, wb: 0 };
  const gas = isModOn('bosch_climate') ? Math.round((ovGasCost.value / tot) * 100) : 0;
  const wb = ovWbActive.value ? Math.round((ovWbCost.value / tot) * 100) : 0;
  const elec = hasAnyPlugs.value ? Math.max(0, 100 - gas - wb) : 0;
  return { gas, elec, wb };
});
const ovPeakTodayW = computed(() => (
  Number(store.energyAi?.todayMeasured?.peakW ?? ov.value?.electricityHouse?.peakW ?? 0)
));

const ovChartData = computed(() => {
  const ch = ov.value?.chart || { labels: [], gasEur: [], elecEur: [], wallboxEur: [] };
  const datasets = [];
  if (isModOn('bosch_climate')) {
    datasets.push({
      label: 'Gas (€)',
      data: ch.gasEur || [],
      backgroundColor: 'rgba(244, 63, 94, 0.8)',
      borderRadius: 4,
      stack: 'euro'
    });
  }
  if (hasAnyPlugs.value) {
    datasets.push({
      label: 'Luce Casa (€)',
      data: ch.elecEur || [],
      backgroundColor: 'rgba(34, 211, 238, 0.8)',
      borderRadius: 4,
      stack: 'euro'
    });
  }
  if (ovWbActive.value) {
    datasets.push({
      label: 'Wallbox EV (€)',
      data: ch.wallboxEur || [],
      backgroundColor: 'rgba(16, 185, 129, 0.85)',
      borderRadius: 4,
      stack: 'euro'
    });
  }
  return {
    labels: ch.labels || [],
    datasets
  };
});

const ovChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { labels: { color: '#cbd5e1', font: { size: 11 } } },
    tooltip: {
      callbacks: {
        label: (ctx) => `${ctx.dataset.label}: ${Number(ctx.parsed.y || 0).toFixed(2)} €`
      }
    }
  },
  scales: {
    x: {
      stacked: true,
      ticks: { color: '#94a3b8', font: { size: 10 }, maxTicksLimit: 16 },
      grid: { color: 'rgba(51, 65, 85, 0.25)' }
    },
    y: {
      stacked: true,
      beginAtZero: true,
      ticks: {
        color: '#94a3b8',
        font: { size: 10 },
        callback: (v) => `${v}€`
      },
      grid: { color: 'rgba(51, 65, 85, 0.35)' }
    }
  }
};

const boschChartData = computed(() => {
  const c = store.boschChartComputed;
  return {
    labels: c.labels,
    datasets: [
      {
        type: 'line',
        label: 'Temp. esterna media (°C)',
        data: c.tempData,
        borderColor: '#f8fafc',
        backgroundColor: 'rgba(248, 250, 252, 0.15)',
        borderWidth: 2,
        pointRadius: 2.5,
        tension: 0.3,
        yAxisID: 'yTemp',
        spanGaps: true,
        order: 0
      },
      {
        type: 'bar',
        label: `Riscaldamento (${c.unitSuffix})`,
        data: c.heatingData,
        backgroundColor: 'rgba(239, 68, 68, 0.8)',
        borderRadius: 4,
        stack: 'gas',
        yAxisID: 'y',
        order: 1
      },
      {
        type: 'bar',
        label: `Acqua calda (${c.unitSuffix})`,
        data: c.dhwData,
        backgroundColor: 'rgba(217, 70, 239, 0.8)',
        borderRadius: 4,
        stack: 'gas',
        yAxisID: 'y',
        order: 1
      }
    ]
  };
});

const boschChartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: {
      labels: { color: '#cbd5e1', font: { size: 11 } }
    }
  },
  scales: {
    x: {
      stacked: true,
      ticks: { color: '#94a3b8', font: { size: 10 } },
      grid: { color: 'rgba(51, 65, 85, 0.35)' }
    },
    y: {
      stacked: true,
      position: 'left',
      ticks: { color: '#94a3b8', font: { size: 10 } },
      grid: { color: 'rgba(51, 65, 85, 0.35)' }
    },
    yTemp: {
      position: 'right',
      ticks: { color: '#e2e8f0', font: { size: 10 } },
      grid: { drawOnChartArea: false }
    }
  }
}));

const thermalChartData = computed(() => {
  const pts = Array.isArray(store.thermalZonePoints) ? store.thermalZonePoints : [];
  const showAcSeries = Boolean(store.thermalZoneHasHaierAc) || pts.some((p) => p.acOn === true);
  const datasets = [
    {
      label: 'Temp Reale (°C)',
      data: pts.map((p) => p.tActual ?? p.temp ?? p.temperature ?? null),
      borderColor: '#38bdf8',
      backgroundColor: 'rgba(56, 189, 248, 0.12)',
      borderWidth: 2,
      pointRadius: 1.5,
      tension: 0.3,
      fill: true,
      yAxisID: 'y'
    },
    {
      label: 'Setpoint (°C)',
      data: pts.map((p) => p.tSet ?? p.setpoint ?? null),
      borderColor: '#fbbf24',
      borderDash: [4, 4],
      borderWidth: 1.8,
      pointRadius: 0,
      tension: 0.1,
      yAxisID: 'y'
    },
    {
      label: 'Valvola (%)',
      data: pts.map((p) => p.valvePos ?? p.valvePct ?? p.valve ?? null),
      borderColor: '#a855f7',
      borderWidth: 1.5,
      pointRadius: 0,
      tension: 0.2,
      yAxisID: 'yValve'
    }
  ];
  if (showAcSeries) {
    datasets.push(
      {
        label: '🔥 AC Riscaldamento (°C)',
        data: pts.map((p) => (p.acOn && p.acMode === 'heat' ? (p.acTargetTemp ?? p.tActual ?? null) : null)),
        borderColor: '#f97316',
        backgroundColor: 'rgba(249, 115, 22, 0.22)',
        fill: 'start',
        borderWidth: 2,
        pointRadius: 2,
        spanGaps: false,
        yAxisID: 'y'
      },
      {
        label: '❄️ AC Raffreddamento (°C)',
        data: pts.map((p) => (p.acOn && (p.acMode === 'cool' || p.acMode === 'dry') ? (p.acTargetTemp ?? p.tActual ?? null) : null)),
        borderColor: '#06b6d4',
        backgroundColor: 'rgba(6, 182, 212, 0.22)',
        fill: 'start',
        borderWidth: 2,
        pointRadius: 2,
        spanGaps: false,
        yAxisID: 'y'
      }
    );
  }
  return {
    labels: pts.map((p) => {
      if (p.label) return p.label;
      if (!p.ts) return '';
      try {
        const d = new Date(p.ts);
        return store.thermalDays <= 1
          ? d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
          : `${d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })} ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
      } catch {
        return '';
      }
    }),
    datasets
  };
});

const thermalChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { labels: { color: '#cbd5e1', font: { size: 11 } } }
  },
  scales: {
    x: {
      ticks: { color: '#94a3b8', font: { size: 10 }, maxTicksLimit: 10 },
      grid: { color: 'rgba(51, 65, 85, 0.35)' }
    },
    y: {
      position: 'left',
      ticks: { color: '#38bdf8', font: { size: 10 } },
      grid: { color: 'rgba(51, 65, 85, 0.35)' }
    },
    yValve: {
      position: 'right',
      min: 0,
      max: 100,
      ticks: { color: '#c084fc', font: { size: 10 } },
      grid: { drawOnChartArea: false }
    }
  }
};

const plugDailyChartData = computed(() => {
  const daily = Array.isArray(store.plugDetailModal.data?.daily)
    ? store.plugDetailModal.data.daily
    : [];
  return {
    labels: daily.map((d) => d.dateLabel || d.date || ''),
    datasets: [
      {
        label: 'Consumo (kWh)',
        data: daily.map((d) => Number(d.kwh ?? d.energyKwh ?? 0)),
        backgroundColor: 'rgba(34, 211, 238, 0.75)',
        borderRadius: 4
      }
    ]
  };
});

const plugDailyChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false }
  },
  scales: {
    x: { ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(51, 65, 85, 0.3)' } },
    y: { ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(51, 65, 85, 0.3)' } }
  }
};

const ELEC_PALETTE = [
  'rgba(34, 211, 238, 0.85)',
  'rgba(99, 102, 241, 0.85)',
  'rgba(16, 185, 129, 0.85)',
  'rgba(245, 158, 11, 0.85)',
  'rgba(244, 63, 94, 0.85)',
  'rgba(168, 85, 247, 0.85)',
  'rgba(59, 130, 246, 0.85)',
  'rgba(20, 184, 166, 0.85)',
  'rgba(249, 115, 22, 0.85)',
  'rgba(236, 72, 153, 0.85)',
  'rgba(132, 204, 22, 0.85)'
];

const electricityRatePerKwh = computed(() => {
  const k = store.electricityHistory?.kpis;
  if (k && Number(k.totalKwh) > 0 && Number(k.totalCostEur) > 0) {
    return Number(k.totalCostEur) / Number(k.totalKwh);
  }
  return Number(store.tariff?.priceKwh) || 0.24;
});

const electricityChartData = computed(() => {
  const eh = store.electricityHistory;
  const series = eh?.series;
  if (!series || !Array.isArray(series.labels)) return { labels: [], datasets: [] };

  const isEur = store.electricityUnit === 'eur';
  const rate = electricityRatePerKwh.value;
  const bands = store.tariff?.allBands || { F1: 0.25, F2: 0.24, F3: 0.21 };
  const datasets = [];

  if (store.electricityGroupBy === 'band') {
    const f1 = (series.byBand?.F1 || []).map((v) => (isEur ? +(v * (Number(bands.F1) || rate)).toFixed(3) : v));
    const f2 = (series.byBand?.F2 || []).map((v) => (isEur ? +(v * (Number(bands.F2) || rate)).toFixed(3) : v));
    const f3 = (series.byBand?.F3 || []).map((v) => (isEur ? +(v * (Number(bands.F3) || rate)).toFixed(3) : v));
    datasets.push(
      { type: 'bar', label: 'Fascia F1 (Punta)', data: f1, backgroundColor: 'rgba(244, 63, 94, 0.8)', stack: 'elec', borderRadius: 2 },
      { type: 'bar', label: 'Fascia F2 (Intermedia)', data: f2, backgroundColor: 'rgba(245, 158, 11, 0.8)', stack: 'elec', borderRadius: 2 },
      { type: 'bar', label: 'Fascia F3 (Economica)', data: f3, backgroundColor: 'rgba(16, 185, 129, 0.8)', stack: 'elec', borderRadius: 2 }
    );
  } else {
    const devs = Array.isArray(series.byDevice) ? series.byDevice : [];
    devs.forEach((d, idx) => {
      datasets.push({
        type: 'bar',
        label: d.name,
        data: (d.data || []).map((v) => (isEur ? +(v * rate).toFixed(3) : v)),
        backgroundColor: ELEC_PALETTE[idx % ELEC_PALETTE.length],
        stack: 'elec',
        borderRadius: 2
      });
    });
  }

  if (store.electricityIncludeWallbox && Array.isArray(series.wallboxSeries) && series.wallboxSeries.some((v) => v > 0)) {
    datasets.push({
      type: 'bar',
      label: 'Wallbox EV',
      data: series.wallboxSeries.map((v) => (isEur ? +(v * rate).toFixed(3) : v)),
      backgroundColor: 'rgba(52, 211, 153, 0.9)',
      stack: 'elec',
      borderRadius: 2
    });
  }

  if (store.electricityTimeframe === 'day' && Array.isArray(series.peakW) && series.peakW.some((v) => v > 0)) {
    datasets.push({
      type: 'line',
      label: 'Picco (W)',
      data: series.peakW,
      yAxisID: 'yPeak',
      borderColor: '#f59e0b',
      backgroundColor: 'rgba(245, 158, 11, 0.15)',
      borderWidth: 2,
      pointRadius: 2,
      tension: 0.3
    });
  }

  return { labels: series.labels, datasets };
});

const electricityChartOptions = computed(() => {
  const isDay = store.electricityTimeframe === 'day';
  const unit = store.electricityUnit === 'eur' ? '€' : 'kWh';
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        labels: { color: '#cbd5e1', boxWidth: 10, font: { size: 10 } }
      }
    },
    scales: {
      x: { stacked: true, ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(51, 65, 85, 0.3)' } },
      y: {
        stacked: true,
        title: { display: true, text: unit, color: '#94a3b8', font: { size: 10 } },
        ticks: { color: '#94a3b8', font: { size: 10 } },
        grid: { color: 'rgba(51, 65, 85, 0.3)' }
      },
      ...(isDay ? {
        yPeak: {
          position: 'right',
          title: { display: true, text: 'Picco W', color: '#f59e0b', font: { size: 10 } },
          ticks: { color: '#fbbf24', font: { size: 10 } },
          grid: { drawOnChartArea: false }
        }
      } : {})
    }
  };
});

const electricityProfileChartData = computed(() => {
  const hours = store.electricityHistory?.hourlyProfile?.hours || [];
  return {
    labels: hours.map((h) => `${String(h.hour).padStart(2, '0')}h`),
    datasets: [
      {
        label: 'Media (W)',
        data: hours.map((h) => h.avgW || 0),
        backgroundColor: hours.map((h) => (h.hour >= 1 && h.hour <= 5 ? 'rgba(99, 102, 241, 0.8)' : 'rgba(34, 211, 238, 0.8)')),
        borderRadius: 3
      }
    ]
  };
});

const electricityProfileChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false } },
  scales: {
    x: { ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(51, 65, 85, 0.25)' } },
    y: { ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(51, 65, 85, 0.25)' } }
  }
};

const boschUnitRatio = computed(() => {
  const c = store.boschChartComputed;
  return c.sumTotM3 > 0 ? (c.sumCostEur / c.sumTotM3) : c.defaultTariff;
});

const plugModalStats = computed(() => (
  store.plugDetailModal.data?.stats || store.plugDetailModal.data || {}
));

const billsTotalPendingEur = computed(() => (
  store.extraBills
    .filter((b) => b.status !== 'paid')
    .reduce((acc, b) => acc + (Number(b.amountEur ?? b.amount ?? 0) || 0), 0)
));

function billAmountEur(b) {
  return Number(b?.amountEur ?? b?.amount ?? 0) || 0;
}

function hasBillAmount(b) {
  return b?.amountEur !== undefined || b?.amount !== undefined;
}

function fmtIt(v, dec = 1) {
  return (Number(v) || 0).toLocaleString('it-IT', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec
  });
}

function feedbackClass(type) {
  if (type === 'error') return 'bg-rose-950/60 border-rose-500/40 text-rose-200';
  if (type === 'info') return 'bg-cyan-950/60 border-cyan-500/40 text-cyan-200';
  return 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200';
}

function billDueBadge(bill) {
  if (bill.status === 'paid') return { text: 'Pagata', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  if (!bill.dueDate) return { text: 'In attesa', cls: 'bg-slate-800 text-slate-300 border-slate-700' };
  const dueMs = Date.parse(`${bill.dueDate}T12:00:00Z`);
  if (!Number.isFinite(dueMs)) return { text: 'In attesa', cls: 'bg-slate-800 text-slate-300 border-slate-700' };
  const daysLeft = Math.ceil((dueMs - Date.now()) / 86400000);
  if (daysLeft <= 0) return { text: 'Scaduta', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
  if (daysLeft <= 3) return { text: `Tra ${daysLeft}g`, cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
  if (daysLeft <= 7) return { text: `Tra ${daysLeft}g`, cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  return { text: `Tra ${daysLeft}g`, cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
}

function activePlugLive(plug) {
  return typeof plug?.isOn === 'boolean' ? plug.isOn : Number(plug?.powerW) > 0;
}
</script>

<template>
  <div class="max-w-6xl mx-auto space-y-5 pb-10">
    <!-- Header Dark-Glass -->
    <div class="glass-card rounded-2xl p-4 sm:p-5 border border-slate-800 flex items-center justify-between flex-wrap gap-3">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
          <i class="fa-solid fa-bolt text-lg"></i>
        </div>
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <h2 class="text-base sm:text-lg font-bold text-white tracking-tight">Consumi &amp; Energy Intelligence</h2>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Live 100ms
            </span>
          </div>
          <p class="text-xs text-slate-400">Monitoraggio carichi 3 kW, Gas Bosch, Ricarica EV, Prese Smart (Meross &amp; Shelly) &amp; Analisi Termica</p>
        </div>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          :disabled="store.loading || store.busyActionKey === 'refresh-energy'"
          @click="store.refreshNow()"
          class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 flex items-center gap-1.5 disabled:opacity-60"
        >
          <i class="fa-solid fa-rotate" :class="{ 'fa-spin': store.loading || store.busyActionKey === 'refresh-energy' }"></i>
          <span>🔄 Aggiorna</span>
        </button>

        <button
          type="button"
          @click="store.toggleHeatmapOnHome()"
          class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-600/85 hover:bg-amber-500 text-white transition-all"
        >
          🔥 Vedi Heatmap sulla Piantina
        </button>
      </div>
    </div>

    <!-- Banner Feedback Inline -->
    <div
      v-if="store.actionFeedback"
      class="rounded-xl px-4 py-2.5 border text-xs flex items-center justify-between gap-3"
      :class="feedbackClass(store.actionFeedback.type)"
    >
      <span>{{ store.actionFeedback.message }}</span>
      <button type="button" @click="store.clearFeedback()" class="text-xs opacity-75 hover:opacity-100">✕</button>
    </div>

    <!-- Loading / Error iniziale -->
    <div
      v-if="store.loading && !store.energyAi"
      class="glass-card rounded-2xl p-6 border border-slate-800 text-center text-xs text-slate-400"
    >
      <i class="fa-solid fa-circle-notch fa-spin mr-2 text-amber-400"></i>Caricamento Energy Intelligence...
    </div>

    <div
      v-else-if="store.error && !store.energyAi"
      class="glass-card rounded-2xl p-6 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-3"
    >
      <span>{{ store.error }}</span>
      <button type="button" @click="store.renderView(false)" class="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold">
        Riprova
      </button>
    </div>

    <!-- Layout Duale: Accordion Mobile / Sidebar + Detail Pane Desktop -->
    <div v-else :class="store.isMobileView ? 'space-y-3' : 'flex items-start gap-5'">
      <!-- Desktop Sidebar -->
      <aside v-if="!store.isMobileView" class="w-64 lg:w-72 shrink-0 sticky top-4 glass-card rounded-2xl p-2.5 border border-slate-800 space-y-1">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          @click="store.selectTab(tab.id)"
          class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all text-left"
          :class="store.activeTab === tab.id
            ? 'bg-cyan-500/15 text-white border border-cyan-400/40'
            : 'text-slate-400 hover:text-white hover:bg-slate-900/70 border border-transparent'"
        >
          <i class="fa-solid w-4 text-center" :class="[tab.icon, tab.color]"></i>
          <span>{{ tab.label }}</span>
        </button>
      </aside>

      <!-- Main Detail Area (Desktop) o Accordion List (Mobile) -->
      <div :class="store.isMobileView ? 'space-y-3 w-full' : 'flex-1 min-w-0 space-y-4'" id="energy-service-pane">
        <template v-for="tab in tabs" :key="tab.id">
          <!-- Mobile Accordion Header -->
          <button
            v-if="store.isMobileView"
            type="button"
            @click="store.selectTab(tab.id)"
            class="w-full glass-card rounded-2xl px-4 py-3 border border-slate-800 flex items-center justify-between text-xs font-bold text-white"
          >
            <span class="flex items-center gap-2.5">
              <i class="fa-solid" :class="[tab.icon, tab.color]"></i>
              <span>{{ tab.label }}</span>
            </span>
            <i class="fa-solid text-slate-400" :class="store.activeTab === tab.id ? 'fa-chevron-up' : 'fa-chevron-down'"></i>
          </button>

          <!-- Contenuto Sezione Attiva -->
          <div v-if="store.activeTab === tab.id" class="space-y-5">
            <!-- 1. OVERVIEW (PANORAMICA CONSUMI UNIFICATA #275) -->
            <template v-if="tab.id === 'overview'">
              <!-- FASCIA 1 (HERO): Bilancio Energetico Unificato -->
              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-start justify-between flex-wrap gap-3 border-b border-slate-800 pb-3">
                  <div class="space-y-2">
                    <div class="flex items-center gap-2 flex-wrap">
                      <h3 class="text-base font-bold text-white">Bilancio Energetico Unificato</h3>
                      <span
                        v-if="store.overviewLoading"
                        class="text-[11px] text-cyan-400 animate-pulse"
                      >
                        <i class="fa-solid fa-circle-notch fa-spin mr-1"></i>Aggiornamento...
                      </span>
                    </div>
                    <div class="flex items-center gap-2 flex-wrap">
                      <div class="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5">
                        <button
                          v-for="p in [
                            { id: 'today', label: 'Oggi' },
                            { id: 'month', label: 'Mese' },
                            { id: 'year', label: 'Anno' }
                          ]"
                          :key="p.id"
                          type="button"
                          @click="store.setOverviewPeriod(p.id)"
                          :class="store.overviewPeriod === p.id
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : 'text-slate-400 border-transparent hover:text-white'"
                          class="px-3 py-1 rounded-lg text-xs font-semibold border transition"
                        >
                          {{ p.label }}
                        </button>
                      </div>
                      <button
                        v-if="isModOn('abb_wallbox')"
                        type="button"
                        @click="store.toggleOverviewWallbox()"
                        :class="store.overviewIncludeWallbox
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'"
                        class="px-3 py-1 rounded-lg text-xs font-semibold border transition inline-flex items-center gap-1.5"
                      >
                        <i class="fa-solid fa-charging-station"></i>
                        <span>Includi Wallbox EV</span>
                      </button>
                    </div>
                  </div>

                  <div class="text-right">
                    <span class="text-xs text-slate-400 block">
                      Spesa Totale {{ store.overviewPeriod === 'today' ? 'Oggi' : (store.overviewPeriod === 'month' ? 'Mese' : 'Anno') }}
                    </span>
                    <div class="flex items-center justify-end gap-2 mt-0.5">
                      <span class="text-2xl font-black text-emerald-400 font-mono">{{ ovTotalCost.toFixed(2) }} €</span>
                      <span
                        v-if="ov?.totals?.deltaPercent !== null && ov?.totals?.deltaPercent !== undefined"
                        class="px-2 py-0.5 rounded-full text-[11px] font-bold font-mono border"
                        :class="ov.totals.deltaPercent <= 0
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/30'"
                      >
                        {{ ov.totals.deltaPercent > 0 ? '+' : '' }}{{ ov.totals.deltaPercent }}%
                      </span>
                      <span
                        v-else
                        class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-slate-900 text-slate-500 border border-slate-800"
                      >
                        —
                      </span>
                    </div>
                  </div>
                </div>

                <div
                  v-if="store.overviewError"
                  class="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2"
                >
                  {{ store.overviewError }}
                </div>

                <!-- KPI Cliccabili -->
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    v-if="isModOn('bosch_climate')"
                    type="button"
                    @click="store.selectTab('gas')"
                    class="text-left bg-slate-900/80 hover:bg-slate-900 p-3.5 rounded-xl border border-slate-800 hover:border-rose-500/40 transition"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[11px] text-slate-400">Gas Metano</span>
                      <span
                        v-if="ov?.gas?.isFallbackDate"
                        class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-mono"
                      >
                        {{ ov.gas.dateLabel }}
                      </span>
                    </div>
                    <div class="text-lg font-bold text-rose-400 font-mono mt-0.5">
                      {{ Number(ov?.gas?.m3 ?? store.overviewStats.gasM3Today).toFixed(2) }} m³
                    </div>
                    <div class="text-xs text-slate-300 font-mono">{{ ovGasCost.toFixed(2) }} €</div>
                  </button>

                  <button
                    v-if="hasAnyPlugs"
                    type="button"
                    @click="store.selectTab('electricity')"
                    class="text-left bg-slate-900/80 hover:bg-slate-900 p-3.5 rounded-xl border border-slate-800 hover:border-cyan-500/40 transition"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[11px] text-slate-400">Elettricità Casa</span>
                      <span class="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px] font-bold">
                        {{ ov?.electricityHouse?.dominantBand || store.tariff.band }}
                      </span>
                    </div>
                    <div class="text-lg font-bold text-cyan-400 font-mono mt-0.5">
                      {{ Number(ov?.electricityHouse?.kwh ?? store.overviewStats.estElecKwh).toFixed(2) }} kWh
                    </div>
                    <div class="text-xs text-slate-300 font-mono">{{ ovElecCost.toFixed(2) }} €</div>
                  </button>

                  <button
                    v-if="ovWbActive"
                    type="button"
                    @click="store.selectTab('ev')"
                    class="text-left bg-slate-900/80 hover:bg-slate-900 p-3.5 rounded-xl border border-slate-800 hover:border-emerald-500/40 transition"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[11px] text-slate-400">Ricarica EV</span>
                      <span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono">
                        {{ ov?.wallbox?.sessionsCount || 0 }} sess.
                      </span>
                    </div>
                    <div class="text-lg font-bold text-emerald-400 font-mono mt-0.5">
                      {{ Number(ov?.wallbox?.kwh || 0).toFixed(2) }} kWh
                    </div>
                    <div class="text-xs text-slate-300 font-mono">{{ ovWbCost.toFixed(2) }} €</div>
                  </button>
                </div>

                <!-- Mix Spesa Proporzionale -->
                <div class="bg-slate-900/60 p-3 rounded-xl border border-slate-800/80">
                  <div class="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
                    <span>Mix Spesa</span>
                    <span class="font-mono">
                      <template v-if="isModOn('bosch_climate')">Gas {{ ovMixPcts.gas }}%</template>
                      <template v-if="isModOn('bosch_climate') && hasAnyPlugs"> · </template>
                      <template v-if="hasAnyPlugs">Luce {{ ovMixPcts.elec }}%</template>
                      <template v-if="ovWbActive"> · EV {{ ovMixPcts.wb }}%</template>
                    </span>
                  </div>
                  <div class="h-2.5 rounded-full bg-slate-800 overflow-hidden flex">
                    <div v-if="isModOn('bosch_climate')" class="bg-rose-500 h-full transition-all" :style="{ width: ovMixPcts.gas + '%' }"></div>
                    <div v-if="hasAnyPlugs" class="bg-cyan-400 h-full transition-all" :style="{ width: ovMixPcts.elec + '%' }"></div>
                    <div v-if="ovWbActive" class="bg-emerald-400 h-full transition-all" :style="{ width: ovMixPcts.wb + '%' }"></div>
                  </div>
                </div>

                <!-- Grafico Unificato in Euro -->
                <div v-if="ovChartData.labels.length > 0 && ovChartData.datasets.length > 0" class="pt-1">
                  <div class="flex items-center justify-between mb-2">
                    <span class="text-xs font-semibold text-slate-300">{{ ov?.chart?.subtitle || 'Andamento (€)' }}</span>
                  </div>
                  <div class="h-52 sm:h-60">
                    <Bar :data="ovChartData" :options="ovChartOptions" />
                  </div>
                </div>
              </div>

              <!-- FASCIA 2: Stato Live & Efficienza -->
              <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <!-- Guardia Contatore 3.0 kW -->
                <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
                  <div class="flex items-center justify-between">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">⚡ Guardia Contatore 3.0 kW</h4>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border" :class="meterBadgeClass">
                      {{ store.meterGuard.status }}
                    </span>
                  </div>
                  <div class="flex items-baseline justify-between">
                    <span class="text-2xl font-black text-white font-mono">{{ store.meterGuard.currentW }} W</span>
                    <span class="text-xs text-slate-400 font-mono">/ {{ store.meterGuard.limitW }} W ({{ store.meterGuard.loadPercent }}%)</span>
                  </div>
                  <div class="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                    <div class="h-full transition-all" :class="meterBarColor" :style="{ width: Math.min(100, store.meterGuard.loadPercent || 0) + '%' }"></div>
                  </div>
                  <div class="text-[11px] text-slate-400 flex items-center justify-between">
                    <span>Picco oggi</span>
                    <span class="font-mono text-slate-200 font-semibold">{{ ovPeakTodayW }} W</span>
                  </div>
                </div>

                <!-- Tariffa Oraria ARERA -->
                <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-2">
                  <div class="flex items-center justify-between">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🕒 Tariffa Oraria ARERA</h4>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                      {{ store.tariff.band }}
                    </span>
                  </div>
                  <div class="text-sm font-bold text-white">{{ store.tariff.label }} · {{ Number(store.tariff.priceKwh).toFixed(3) }} €/kWh</div>
                  <p class="text-xs text-emerald-300/90">{{ store.tariff.advice }}</p>
                </div>

                <!-- Efficienza & Risparmio -->
                <div v-if="hasAnyPlugs" class="glass-card rounded-2xl p-5 border border-slate-800 space-y-2.5">
                  <div class="flex items-center justify-between">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🌙 Efficienza &amp; Risparmio</h4>
                    <span class="text-xs font-mono text-amber-300">{{ store.vampireAnalysis.standbyWatts || 0 }} W</span>
                  </div>
                  <div class="grid grid-cols-2 gap-2 text-xs">
                    <div class="p-2 rounded-xl bg-slate-900/70 border border-slate-800">
                      <div class="text-[10px] text-slate-400">Baseload notturno</div>
                      <div class="font-mono font-bold text-cyan-300">{{ ov?.electricityHouse?.baseloadW ?? 0 }} W</div>
                      <div class="text-[10px] text-slate-400 font-mono">~{{ Number(ov?.electricityHouse?.baseloadAnnualEur || 0).toFixed(0) }} €/anno</div>
                    </div>
                    <div class="p-2 rounded-xl bg-slate-900/70 border border-slate-800">
                      <div class="text-[10px] text-slate-400">Risparmio F3</div>
                      <div class="font-mono font-bold text-emerald-300">+{{ Number(ov?.electricityHouse?.shiftToF3AnnualSavingsEur || 0).toFixed(2) }} €</div>
                      <div class="text-[10px] text-slate-400">stima /anno</div>
                    </div>
                  </div>
                  <div class="text-[11px] text-slate-400">
                    Standby Vampire: <strong class="text-amber-300 font-mono">~{{ Number(store.vampireAnalysis.annualWasteEur || 0).toFixed(2) }} €/anno</strong>
                  </div>
                  <div v-if="(store.vampireAnalysis.vampireDevices || []).length > 0" class="flex flex-wrap gap-1.5">
                    <span
                      v-for="(vd, idx) in store.vampireAnalysis.vampireDevices"
                      :key="idx"
                      class="px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-300"
                    >
                      {{ vd.name || vd }} <span v-if="vd.powerW" class="font-mono text-amber-300">{{ vd.powerW }}W</span>
                    </span>
                  </div>
                </div>
              </div>

              <!-- FASCIA 3: Operatività & Copertura -->
              <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <!-- Elettrodomestici Smart & Top 3 Carichi -->
                <div v-if="hasAnyPlugs" class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
                  <div class="flex items-center justify-between gap-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🧺 Elettrodomestici Smart &amp; Top 3 Carichi</h4>
                    <button
                      type="button"
                      @click="store.selectTab('plugs')"
                      class="text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold"
                    >
                      Prese Smart →
                    </button>
                  </div>

                  <div v-if="store.smartAppliances.length === 0 && !store.washerTracker" class="text-xs text-slate-500">
                    Nessun elettrodomestico attivo in questo momento.
                  </div>
                  <div v-else class="space-y-1.5 text-xs">
                    <div
                      v-if="store.washerTracker && !store.smartAppliances.some((a) => a.type === 'washer')"
                      class="p-2 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between"
                    >
                      <span class="text-slate-200 font-semibold">Lavatrice</span>
                      <span class="font-mono text-cyan-300">{{ store.washerTracker.state || store.washerTracker.status || 'Standby' }}</span>
                    </div>
                    <div
                      v-for="(app, idx) in store.smartAppliances"
                      :key="app.id || app.name || idx"
                      class="p-2 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-2"
                    >
                      <span class="text-slate-200 font-semibold truncate">{{ app.name }}</span>
                      <span
                        class="font-mono shrink-0"
                        :class="app.isRunning ? 'text-emerald-300 font-bold' : 'text-slate-400'"
                      >
                        {{ app.status || app.state || `${app.powerW || 0}W` }}{{ app.isRunning && app.powerW > 0 ? ` · ${Math.round(app.powerW)} W` : '' }}
                      </span>
                    </div>
                  </div>

                  <div v-if="(ov?.electricityHouse?.topDevices || []).length > 0" class="pt-2 border-t border-slate-800 space-y-1.5">
                    <div class="text-[11px] text-slate-400 font-semibold">Top 3 prese nel periodo</div>
                    <div
                      v-for="dev in ov.electricityHouse.topDevices"
                      :key="dev.deviceId"
                      class="flex items-center justify-between text-xs p-2 rounded-xl bg-slate-900/60 border border-slate-800/80"
                    >
                      <span class="text-slate-200 truncate">{{ dev.name }}</span>
                      <span class="font-mono text-cyan-300 shrink-0">{{ Number(dev.kwh || 0).toFixed(2) }} kWh ({{ dev.sharePercent }}%)</span>
                    </div>
                  </div>
                </div>

                <!-- Copertura Monitoraggio vs Bolletta / Ripartizione Fasce -->
                <div v-if="hasAnyPlugs" class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
                  <template v-if="store.overviewPeriod !== 'today' && ov?.crossCheck?.hasBillsData && isModOn('dolomiti_bills')">
                    <div class="flex items-center justify-between gap-2">
                      <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🧾 Copertura Monitoraggio vs Bolletta</h4>
                      <button
                        type="button"
                        @click="store.selectTab('electricity')"
                        class="text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold"
                      >
                        Dettaglio Elettricità →
                      </button>
                    </div>
                    <div class="text-xs text-slate-300 font-mono">
                      Bolletta {{ ov.crossCheck.billTotalKwh }} kWh − Wallbox {{ ov.crossCheck.wallboxKwh }} kWh = <strong class="text-white">{{ ov.crossCheck.realHouseKwh }} kWh</strong> Casa Reale
                    </div>
                    <div>
                      <div class="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                        <span>Copertura Monitoraggio</span>
                        <span class="font-mono text-emerald-300 font-bold">{{ ov.crossCheck.coveragePercent }}%</span>
                      </div>
                      <div class="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                        <div class="bg-emerald-400 h-full transition-all" :style="{ width: Math.min(100, ov.crossCheck.coveragePercent || 0) + '%' }"></div>
                      </div>
                      <div class="flex items-center justify-between text-[11px] text-slate-400 font-mono mt-1.5">
                        <span>Monitorate: {{ ov.crossCheck.monitoredHouseKwh }} kWh</span>
                        <span>Non monitorate: {{ ov.crossCheck.unmonitoredHouseKwh }} kWh</span>
                      </div>
                    </div>
                  </template>

                  <template v-else>
                    <div class="flex items-center justify-between gap-2">
                      <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🧾 Ripartizione Fasce F1 / F2 / F3</h4>
                      <button
                        type="button"
                        @click="store.selectTab('electricity')"
                        class="text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold"
                      >
                        Elettricità &amp; Storico →
                      </button>
                    </div>
                    <div class="space-y-2">
                      <div
                        v-for="band in [
                          { id: 'F1', label: 'F1 (Punta)', color: 'bg-rose-500', text: 'text-rose-300' },
                          { id: 'F2', label: 'F2 (Intermedia)', color: 'bg-amber-400', text: 'text-amber-300' },
                          { id: 'F3', label: 'F3 (Economica)', color: 'bg-emerald-400', text: 'text-emerald-300' }
                        ]"
                        :key="band.id"
                        class="space-y-1"
                      >
                        <div class="flex items-center justify-between text-xs">
                          <span :class="band.text" class="font-semibold">{{ band.label }}</span>
                          <span class="font-mono text-slate-300">
                            {{ Number(ov?.tariffBreakdown?.[band.id]?.kwh || 0).toFixed(2) }} kWh ({{ Number(ov?.tariffBreakdown?.[band.id]?.pct || 0) }}%)
                          </span>
                        </div>
                        <div class="h-2 rounded-full bg-slate-800 overflow-hidden">
                          <div class="h-full transition-all" :class="band.color" :style="{ width: Math.min(100, Number(ov?.tariffBreakdown?.[band.id]?.pct || 0)) + '%' }"></div>
                        </div>
                      </div>
                    </div>
                  </template>
                </div>
              </div>
            </template>

            <!-- 1b. ELETTRICITÀ & STORICO -->
            <template v-else-if="tab.id === 'electricity'">
              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <button
                      v-for="tf in [
                        { id: 'day', label: 'Giorno' },
                        { id: 'week', label: 'Settimana' },
                        { id: 'month', label: 'Mese' },
                        { id: 'year', label: 'Anno' },
                        { id: 'years', label: 'Anni' }
                      ]"
                      :key="tf.id"
                      type="button"
                      @click="store.setElectricityTimeframe(tf.id)"
                      :class="store.electricityTimeframe === tf.id
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'"
                      class="px-3 py-1.5 rounded-lg text-xs font-semibold border transition"
                    >
                      {{ tf.label }}
                    </button>
                  </div>

                  <div class="flex items-center gap-2 flex-wrap">
                    <div class="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5">
                      <button
                        type="button"
                        @click="store.setElectricityUnit('kwh')"
                        :class="store.electricityUnit === 'kwh' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                        class="px-2.5 py-1 rounded text-xs font-semibold"
                      >kWh</button>
                      <button
                        type="button"
                        @click="store.setElectricityUnit('eur')"
                        :class="store.electricityUnit === 'eur' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                        class="px-2.5 py-1 rounded text-xs font-semibold"
                      >€</button>
                    </div>

                    <div class="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5">
                      <button
                        type="button"
                        @click="store.setElectricityGroupBy('device')"
                        :class="store.electricityGroupBy === 'device' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                        class="px-2.5 py-1 rounded text-xs font-semibold"
                      >Per Dispositivo</button>
                      <button
                        type="button"
                        @click="store.setElectricityGroupBy('band')"
                        :class="store.electricityGroupBy === 'band' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                        class="px-2.5 py-1 rounded text-xs font-semibold"
                      >Per Fascia F1-F2-F3</button>
                    </div>

                    <button
                      type="button"
                      @click="store.toggleElectricityWallbox()"
                      :class="store.electricityIncludeWallbox
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'"
                      class="px-2.5 py-1 rounded-lg text-xs font-semibold border transition"
                    >
                      🚗 Includi Wallbox EV
                    </button>

                    <div v-if="store.electricityTimeframe !== 'years'" class="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1">
                      <button
                        type="button"
                        :disabled="!store.electricityHistory?.period?.prevDate"
                        @click="store.navigateElectricityPeriod(-1)"
                        class="text-slate-400 hover:text-white disabled:opacity-30 px-1"
                      ><i class="fa-solid fa-chevron-left text-xs"></i></button>
                      <span class="text-xs font-mono text-white min-w-[100px] text-center">{{ store.electricityHistory?.period?.label || '--' }}</span>
                      <button
                        type="button"
                        :disabled="!store.electricityHistory?.period?.canGoNext"
                        @click="store.navigateElectricityPeriod(1)"
                        class="text-slate-400 hover:text-white disabled:opacity-30 px-1"
                      ><i class="fa-solid fa-chevron-right text-xs"></i></button>
                    </div>
                  </div>
                </div>

                <!-- Badges stato sensori & archivio JSON -->
                <div class="flex items-center gap-2 flex-wrap text-[11px]">
                  <span class="px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">
                    Sensori attivi nel periodo: {{ store.electricityHistory?.kpis?.activeSensorsCount ?? 0 }}
                  </span>
                  <span
                    v-if="store.electricityHistory?.archiveInfo?.usedArchive"
                    class="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold"
                  >
                    📦 Include Archivio JSON ({{ store.electricityHistory.archiveInfo.archivedDaysCount }} gg oltre {{ store.electricityHistory.archiveInfo.retentionDays }}gg)
                  </span>
                  <span v-if="store.electricityLoading" class="text-slate-400">
                    <i class="fa-solid fa-spinner fa-spin mr-1"></i>Caricamento storico...
                  </span>
                  <span v-if="store.electricityError" class="text-rose-400">{{ store.electricityError }}</span>
                </div>

                <!-- Grafico Principale -->
                <div class="h-72 relative">
                  <Bar
                    v-if="electricityChartData.labels.length > 0"
                    :data="electricityChartData"
                    :options="electricityChartOptions"
                  />
                  <div v-else class="h-full flex items-center justify-center text-xs text-slate-500">
                    Nessun campione elettrico registrato per il periodo selezionato.
                  </div>
                </div>

                <!-- KPI Strip -->
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">Totale Periodo</div>
                    <div class="text-sm font-bold text-cyan-300 font-mono">{{ fmtIt(store.electricityHistory?.kpis?.totalKwh || 0, 2) }} kWh</div>
                    <div class="text-[11px] text-slate-400 font-mono">{{ fmtIt(store.electricityHistory?.kpis?.totalCostEur || 0, 2) }} €</div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">Media Giornaliera</div>
                    <div class="text-sm font-bold text-white font-mono">{{ fmtIt(store.electricityHistory?.kpis?.avgDailyKwh || 0, 2) }} kWh/g</div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">Picco Massima Potenza</div>
                    <div class="text-sm font-bold text-amber-300 font-mono">{{ store.electricityHistory?.kpis?.peakW || 0 }} W</div>
                    <div class="text-[10px] text-slate-500 font-mono truncate">{{ store.electricityHistory?.kpis?.peakAt || '--' }}</div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">Wallbox EV (Separata)</div>
                    <div class="text-sm font-bold text-emerald-300 font-mono">{{ fmtIt(store.electricityHistory?.kpis?.wallboxKwh || 0, 2) }} kWh</div>
                    <div class="text-[11px] text-slate-400 font-mono">{{ fmtIt(store.electricityHistory?.kpis?.wallboxCostEur || 0, 2) }} €</div>
                  </div>
                </div>
              </div>

              <!-- Picchi & Quiete (00-23) + Baseload Notturno -->
              <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div class="lg:col-span-2 glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
                  <div class="flex items-center justify-between flex-wrap gap-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">📊 Profilo Orario Medio "Picchi &amp; Quiete" (00–23)</h4>
                    <span class="text-[11px] text-slate-400 font-mono">
                      Picchi: {{ (store.electricityHistory?.hourlyProfile?.peakHours || []).map((h) => `${String(h).padStart(2, '0')}:00`).join(', ') || '--' }}
                    </span>
                  </div>
                  <div class="h-44 relative">
                    <Bar :data="electricityProfileChartData" :options="electricityProfileChartOptions" />
                  </div>
                </div>

                <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
                  <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🌙 Baseload Notturno (01:00–05:00)</h4>
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">Baseload Totale</div>
                    <div class="text-xl font-black text-white font-mono">{{ store.electricityHistory?.hourlyProfile?.baseload?.totalW || 0 }} W</div>
                    <div class="text-[11px] text-slate-400 font-mono">~{{ fmtIt(store.electricityHistory?.hourlyProfile?.baseload?.totalAnnualEur || 0, 2) }} €/anno</div>
                  </div>
                  <div class="p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/20">
                    <div class="text-[11px] text-cyan-300 font-semibold">❄️ Essenziale Always-ON (Frigo &amp; Critici)</div>
                    <div class="text-sm font-bold text-white font-mono">{{ store.electricityHistory?.hourlyProfile?.baseload?.essentialAlwaysOnW || 0 }} W</div>
                    <div class="text-[11px] text-slate-400 font-mono">~{{ fmtIt(store.electricityHistory?.hourlyProfile?.baseload?.essentialAnnualEur || 0, 2) }} €/anno</div>
                  </div>
                  <div class="p-3 rounded-xl bg-amber-950/30 border border-amber-500/20">
                    <div class="text-[11px] text-amber-300 font-semibold">🧛 Standby Comprimibile</div>
                    <div class="text-sm font-bold text-white font-mono">{{ store.electricityHistory?.hourlyProfile?.baseload?.compressibleStandbyW || 0 }} W</div>
                    <div class="text-[11px] text-slate-400 font-mono">~{{ fmtIt(store.electricityHistory?.hourlyProfile?.baseload?.compressibleAnnualEur || 0, 2) }} €/anno</div>
                  </div>
                </div>
              </div>

              <!-- Ripartizione F1/F2/F3 + Simulatore F3 & Classifica Dispositivi -->
              <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
                  <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">⚡ Ripartizione Fasce ARERA &amp; Simulatore F3</h4>
                  <div class="grid grid-cols-3 gap-2 text-center">
                    <div class="p-2.5 rounded-xl bg-rose-950/30 border border-rose-500/20">
                      <div class="text-[11px] text-rose-300 font-bold">F1 (Punta)</div>
                      <div class="text-sm font-bold text-white font-mono">{{ fmtIt(store.electricityHistory?.tariffBreakdown?.F1?.kwh || 0, 2) }} kWh</div>
                      <div class="text-[10px] text-slate-400">{{ store.electricityHistory?.tariffBreakdown?.F1?.pct || 0 }}%</div>
                    </div>
                    <div class="p-2.5 rounded-xl bg-amber-950/30 border border-amber-500/20">
                      <div class="text-[11px] text-amber-300 font-bold">F2 (Intermedia)</div>
                      <div class="text-sm font-bold text-white font-mono">{{ fmtIt(store.electricityHistory?.tariffBreakdown?.F2?.kwh || 0, 2) }} kWh</div>
                      <div class="text-[10px] text-slate-400">{{ store.electricityHistory?.tariffBreakdown?.F2?.pct || 0 }}%</div>
                    </div>
                    <div class="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/20">
                      <div class="text-[11px] text-emerald-300 font-bold">F3 (Economica)</div>
                      <div class="text-sm font-bold text-white font-mono">{{ fmtIt(store.electricityHistory?.tariffBreakdown?.F3?.kwh || 0, 2) }} kWh</div>
                      <div class="text-[10px] text-slate-400">{{ store.electricityHistory?.tariffBreakdown?.F3?.pct || 0 }}%</div>
                    </div>
                  </div>
                  <div class="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/30 text-xs space-y-1">
                    <div class="font-semibold text-emerald-300">
                      💡 Simulatore Risparmio "Sposta in F3":
                      <span class="font-mono text-white">~{{ fmtIt(store.electricityHistory?.tariffBreakdown?.shiftToF3AnnualSavingsEur || 0, 2) }} €/anno</span>
                    </div>
                    <p class="text-[11px] text-slate-400">
                      Calcolato esclusivamente sui carichi differibili (<strong>Lavatrice, Asciugatrice, Lavastoviglie</strong>:
                      {{ fmtIt(store.electricityHistory?.tariffBreakdown?.shiftableKwh || 0, 2) }} kWh in F1/F2 nel periodo).
                    </p>
                  </div>
                </div>

                <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3">
                  <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">🏆 Classifica Dispositivi nel Periodo</h4>
                  <div v-if="(store.electricityHistory?.topDevices || []).length === 0" class="text-xs text-slate-500">
                    Nessun dispositivo con consumi registrati nel periodo.
                  </div>
                  <div v-else class="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                    <div
                      v-for="dev in store.electricityHistory.topDevices"
                      :key="`${dev.source}-${dev.deviceId}`"
                      class="p-2 rounded-xl bg-slate-900/75 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                    >
                      <div class="min-w-0">
                        <div class="font-semibold text-white truncate">
                          {{ dev.name }}
                          <span v-if="dev.isAlwaysOn" class="ml-1 text-[10px] text-cyan-300">❄️ Always-ON</span>
                          <span v-if="dev.isWallbox" class="ml-1 text-[10px] text-emerald-300">🚗 EV</span>
                        </div>
                        <div class="text-[10px] text-slate-400">{{ dev.room || dev.source }} · Picco {{ dev.peakW }} W</div>
                      </div>
                      <div class="text-right font-mono shrink-0">
                        <div class="text-cyan-300 font-bold">{{ fmtIt(dev.kwh, 2) }} kWh ({{ dev.sharePercent }}%)</div>
                        <div class="text-[10px] text-slate-400">{{ fmtIt(dev.costEur, 2) }} €</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Controllo Incrociato Bolletta Dolomiti - Wallbox ABB = Casa Reale -->
              <div
                v-if="store.electricityHistory?.crossCheck"
                class="glass-card rounded-2xl p-5 border border-slate-800 space-y-3"
              >
                <div class="flex items-center justify-between flex-wrap gap-2">
                  <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    🧾 Controllo Incrociato: Bolletta Dolomiti − Wallbox ABB = Consumo Casa Reale
                  </h4>
                  <span
                    v-if="store.electricityHistory.crossCheck.isBimonthlySplit"
                    class="px-2 py-0.5 rounded-full text-[10px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-semibold"
                  >
                    Split bolletta bimestrale (50% / mese)
                  </span>
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">Bolletta Dolomiti</div>
                    <div class="text-sm font-bold text-white font-mono">{{ fmtIt(store.electricityHistory.crossCheck.billTotalKwh, 1) }} kWh</div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">− Wallbox ABB</div>
                    <div class="text-sm font-bold text-emerald-300 font-mono">{{ fmtIt(store.electricityHistory.crossCheck.wallboxKwh, 1) }} kWh</div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">= Casa Reale</div>
                    <div class="text-sm font-bold text-cyan-300 font-mono">{{ fmtIt(store.electricityHistory.crossCheck.realHouseKwh, 1) }} kWh</div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                    <div class="text-[11px] text-slate-400">Copertura Sensori</div>
                    <div class="text-sm font-bold text-amber-300 font-mono">{{ store.electricityHistory.crossCheck.coveragePercent }}%</div>
                  </div>
                </div>

                <div class="space-y-1.5">
                  <div class="h-3 rounded-full bg-slate-800 overflow-hidden flex">
                    <div
                      class="bg-cyan-400 h-full"
                      :style="{ width: store.electricityHistory.crossCheck.coveragePercent + '%' }"
                    ></div>
                    <div
                      class="bg-slate-600 h-full"
                      :style="{ width: Math.max(0, 100 - store.electricityHistory.crossCheck.coveragePercent) + '%' }"
                    ></div>
                  </div>
                  <div class="flex items-center justify-between text-[11px] text-slate-400 flex-wrap gap-2">
                    <span>Prese Monitorate: <strong class="text-cyan-300 font-mono">{{ fmtIt(store.electricityHistory.crossCheck.monitoredHouseKwh, 1) }} kWh</strong></span>
                    <span>Quota Non Monitorata: <strong class="text-slate-200 font-mono">{{ fmtIt(store.electricityHistory.crossCheck.unmonitoredHouseKwh, 1) }} kWh</strong></span>
                  </div>
                  <p class="text-[11px] text-slate-400">
                    Quota non monitorata tipica: {{ store.electricityHistory.crossCheck.unmonitoredHint }}.
                    <span v-if="!store.electricityHistory.crossCheck.hasBillsData" class="text-amber-300">
                      (Nessuna bolletta Dolomiti sincronizzata per i mesi del periodo.)
                    </span>
                  </p>
                </div>
              </div>
            </template>

            <!-- 2. BOSCH GAS -->
            <template v-else-if="tab.id === 'gas'">
              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <button
                      v-for="tf in [
                        { id: '3d', label: '3 Giorni' },
                        { id: 'month', label: 'Mese' },
                        { id: 'year', label: 'Anno' },
                        { id: 'years', label: 'Anni' }
                      ]"
                      :key="tf.id"
                      type="button"
                      @click="store.switchBoschTimeframe(tf.id)"
                      class="px-3 py-1 rounded-lg text-xs font-semibold border transition-all"
                      :class="store.boschTimeframe === tf.id
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/50'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'"
                    >
                      {{ tf.label }}
                    </button>
                  </div>

                  <div class="flex items-center gap-2 flex-wrap">
                    <div class="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 text-xs">
                      <button
                        type="button"
                        @click="store.switchBoschUnit('m3')"
                        class="px-2.5 py-1 rounded-md font-semibold"
                        :class="store.boschUnit === 'm3' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                      >m³</button>
                      <button
                        type="button"
                        @click="store.switchBoschUnit('eur')"
                        class="px-2.5 py-1 rounded-md font-semibold"
                        :class="store.boschUnit === 'eur' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                      >€</button>
                    </div>

                    <div class="flex items-center gap-1.5">
                      <button
                        type="button"
                        :disabled="!store.boschChartComputed.canPrev"
                        @click="store.stepBoschPeriod(-1)"
                        class="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 disabled:opacity-40"
                      >←</button>
                      <span class="text-xs font-mono text-white min-w-[90px] text-center">{{ store.boschChartComputed.periodTitle }}</span>
                      <button
                        type="button"
                        :disabled="!store.boschChartComputed.canNext"
                        @click="store.stepBoschPeriod(1)"
                        class="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 disabled:opacity-40"
                      >→</button>
                    </div>
                  </div>
                </div>

                <div class="h-64 relative">
                  <Bar
                    v-if="store.boschChartComputed.labels.length > 0"
                    :data="boschChartData"
                    :options="boschChartOptions"
                  />
                  <div v-else class="h-full flex items-center justify-center text-xs text-slate-500">
                    Nessun dato storico caldaia Bosch disponibile.
                  </div>
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-800">
                    <span class="text-[10px] text-slate-400 uppercase font-semibold">Totale consumata</span>
                    <div class="text-lg font-black text-white mt-0.5">
                      {{ store.boschChartComputed.isEur
                        ? `${fmtIt(store.boschChartComputed.sumCostEur, 2)} €`
                        : `${fmtIt(store.boschChartComputed.sumTotM3, 1)} m³` }}
                    </div>
                    <div class="text-xs font-mono text-emerald-400 mt-0.5">
                      {{ store.boschChartComputed.isEur
                        ? `${fmtIt(store.boschChartComputed.sumTotM3, 1)} m³`
                        : `~${fmtIt(store.boschChartComputed.sumCostEur, 2)} €` }}
                    </div>
                  </div>
                  <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-800">
                    <span class="text-[10px] text-slate-400 uppercase font-semibold">Riscaldamento</span>
                    <div class="text-lg font-black text-red-400 mt-0.5">
                      {{ store.boschChartComputed.isEur
                        ? `${fmtIt(store.boschChartComputed.sumChM3 * boschUnitRatio, 2)} €`
                        : `${fmtIt(store.boschChartComputed.sumChM3, 1)} m³` }}
                    </div>
                  </div>
                  <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-800">
                    <span class="text-[10px] text-slate-400 uppercase font-semibold">Acqua calda</span>
                    <div class="text-lg font-black text-fuchsia-400 mt-0.5">
                      {{ store.boschChartComputed.isEur
                        ? `${fmtIt(store.boschChartComputed.sumHwM3 * boschUnitRatio, 2)} €`
                        : `${fmtIt(store.boschChartComputed.sumHwM3, 1)} m³` }}
                    </div>
                  </div>
                  <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-800">
                    <span class="text-[10px] text-slate-400 uppercase font-semibold">Temp. esterna media</span>
                    <div class="text-lg font-black text-slate-100 mt-0.5">
                      {{ store.boschChartComputed.avgTemp !== null ? `${fmtIt(store.boschChartComputed.avgTemp, 1)} °C` : '-- °C' }}
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <!-- 3. EV CHARGING -->
            <template v-else-if="tab.id === 'ev'">
              <!-- Card Live Wallbox ABB Terra AC & Controllo Ricarica -->
              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3 border-b border-slate-800 pb-3">
                  <div>
                    <div class="flex items-center gap-2 flex-wrap">
                      <h3 class="text-base font-bold text-white flex items-center gap-2">
                        <i class="fa-solid fa-charging-station text-emerald-400"></i>
                        <span>Wallbox ABB Terra AC — Live &amp; Controllo</span>
                      </h3>
                      <span
                        class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                        :class="store.liveWallbox?.isCharging
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : store.liveWallbox?.isConnected
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : store.liveWallbox?.connected
                              ? 'bg-slate-800 text-slate-300 border-slate-700'
                              : 'bg-rose-500/15 text-rose-300 border-rose-500/30'"
                      >
                        {{ store.liveWallbox?.isCharging
                          ? '⚡ In Ricarica'
                          : store.liveWallbox?.isConnected
                            ? '🔌 Cavo Collegato'
                            : store.liveWallbox?.connected
                              ? '⚪ Disponibile'
                              : '⚠️ Offline' }}
                      </span>
                    </div>
                    <p class="text-xs text-slate-400 mt-0.5">
                      {{ store.liveWallbox?.connectorStatusLabel || 'Telemetria ChargerSync in tempo reale' }}
                    </p>
                  </div>

                  <div class="flex items-center gap-2 flex-wrap">
                    <span
                      v-if="store.liveVolvo?.batteryChargeLevel != null"
                      class="px-2.5 py-1 rounded-xl bg-slate-900/90 border border-slate-700 text-xs font-semibold text-slate-200 font-mono"
                    >
                      🔋 Volvo {{ store.liveVolvo.batteryChargeLevel }}% · {{ store.liveVolvo.electricRangeKm ?? '--' }} km
                      <template v-if="store.liveWallbox?.isCharging && store.liveVolvo?.estimatedChargingTimeMin != null">
                        · ~{{ store.liveVolvo.estimatedChargingTimeMin }} min
                      </template>
                    </span>
                    <button
                      type="button"
                      :disabled="store.evLoading"
                      @click="store.loadEvLiveStatus({ silent: false })"
                      class="px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold disabled:opacity-50"
                    >
                      <i class="fa-solid fa-rotate" :class="{ 'fa-spin': store.evLoading }"></i>
                    </button>
                  </div>
                </div>

                <!-- 4 KPI Live Wallbox -->
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-800">
                    <div class="text-[11px] text-slate-400">Potenza Live</div>
                    <div class="text-lg font-black font-mono" :class="store.liveWallbox?.isCharging ? 'text-emerald-400' : 'text-white'">
                      {{ wallboxPowerDisplay }}
                    </div>
                    <div class="text-[10px] text-slate-500 font-mono">{{ wallboxPowerW }} W</div>
                  </div>
                  <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-800">
                    <div class="text-[11px] text-slate-400">Corrente / Tensione</div>
                    <div class="text-lg font-black text-sky-300 font-mono">
                      {{ store.liveWallbox?.currentA ?? 0 }}A <span class="text-xs font-normal text-slate-400">/ {{ store.liveWallbox?.voltageV ?? 230 }}V</span>
                    </div>
                    <div class="text-[10px] text-slate-500 font-mono">Limite: {{ store.liveWallbox?.currentLimitA ?? 16 }}A</div>
                  </div>
                  <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-800">
                    <div class="text-[11px] text-slate-400">Energia Sessione</div>
                    <div class="text-lg font-black text-emerald-300 font-mono">{{ store.liveWallbox?.sessionEnergyKwh ?? 0 }} kWh</div>
                    <div class="text-[10px] text-slate-500 font-mono">~{{ wallboxSessionCostEur.toFixed(2) }} € ({{ store.tariff.band }})</div>
                  </div>
                  <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-800">
                    <div class="text-[11px] text-slate-400">Durata Sessione</div>
                    <div class="text-lg font-black text-white font-mono">{{ store.liveWallbox?.sessionDurationMin ?? 0 }} min</div>
                    <div class="text-[10px] text-slate-500 font-mono">{{ store.liveWallbox?.phases ?? 1 }}F · Max {{ store.liveWallbox?.ratedCurrentA ?? 16 }}A</div>
                  </div>
                </div>

                <!-- Carico Totale Contatore 6 kW (Casa + Wallbox) -->
                <div class="bg-slate-900/60 p-3 rounded-xl border border-slate-800 space-y-1.5">
                  <div class="flex items-center justify-between text-[11px] flex-wrap gap-2">
                    <span class="text-slate-300 font-semibold">Carico Contatore Totale (Casa + Wallbox)</span>
                    <span class="font-mono text-slate-300">
                      Casa {{ Math.round(store.meterGuard.currentW || 0) }} W + Wallbox {{ wallboxPowerW }} W =
                      <strong class="text-white">{{ totalMeterLoadW }} W</strong> / 6000 W ({{ totalMeterPct }}%)
                    </span>
                  </div>
                  <div class="h-2 rounded-full bg-slate-800 overflow-hidden flex">
                    <div class="bg-amber-400 h-full" :style="{ width: Math.min(100, Math.round(((Number(store.meterGuard.currentW) || 0) / 6000) * 100)) + '%' }"></div>
                    <div class="bg-emerald-400 h-full" :style="{ width: Math.min(100, Math.round((wallboxPowerW / 6000) * 100)) + '%' }"></div>
                  </div>
                </div>

                <!-- Controlli Rapidi Wallbox -->
                <div class="flex items-center justify-between flex-wrap gap-3 pt-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    <button
                      v-if="store.liveWallbox?.isCharging"
                      type="button"
                      :disabled="store.busyActionKey === 'wb:stop'"
                      @click="confirmStopWallbox()"
                      class="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-500/20 flex items-center gap-2 disabled:opacity-60 transition"
                    >
                      <i class="fa-solid" :class="store.busyActionKey === 'wb:stop' ? 'fa-spinner fa-spin' : 'fa-stop'"></i>
                      <span>Interrompi Ricarica</span>
                    </button>
                    <button
                      v-else-if="store.liveWallbox?.isConnected"
                      type="button"
                      :disabled="store.busyActionKey === 'wb:start'"
                      @click="store.controlWallbox('start')"
                      class="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-500/20 flex items-center gap-2 disabled:opacity-60 transition"
                    >
                      <i class="fa-solid" :class="store.busyActionKey === 'wb:start' ? 'fa-spinner fa-spin' : 'fa-play'"></i>
                      <span>Avvia Ricarica</span>
                    </button>

                    <button
                      type="button"
                      :disabled="store.busyActionKey === 'wb:toggle_load_balance'"
                      @click="store.controlWallbox('toggle_load_balance')"
                      :class="store.liveWallbox?.autoLoadBalance
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'"
                      class="px-3 py-2 rounded-xl text-xs font-semibold border transition disabled:opacity-50"
                    >
                      ⚖️ Load Balance: {{ store.liveWallbox?.autoLoadBalance ? 'ON' : 'OFF' }}
                    </button>
                  </div>

                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-[11px] text-slate-400 mr-1">Limite:</span>
                    <button
                      v-for="amp in [6, 10, 13, 16]"
                      :key="amp"
                      type="button"
                      :disabled="store.busyActionKey === 'wb:set_current'"
                      @click="store.controlWallbox('set_current', amp)"
                      :class="Number(store.liveWallbox?.currentLimitA) === amp
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'"
                      class="px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold border transition disabled:opacity-50"
                    >
                      {{ amp }}A
                    </button>
                  </div>
                </div>
              </div>

              <!-- Calcolatore Risparmio EV -->
              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3 border-b border-slate-800 pb-3">
                  <div>
                    <h3 class="text-base font-bold text-white">Ricarica Elettrica EV &amp; Calcolatore Risparmio</h3>
                    <p class="text-xs text-slate-400">Volvo EX30 Twin Motor Performance · Wallbox ABB Terra AC</p>
                  </div>
                  <span class="px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-bold">
                    Risparmio medio: ~72% vs Benzina
                  </span>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div class="bg-slate-900/80 p-4 rounded-xl border border-slate-800 space-y-1">
                    <span class="text-xs text-slate-400 font-medium">Costo 100 km (Ricarica Domestica)</span>
                    <div class="text-2xl font-black text-emerald-400">~{{ evCost100Km }} €</div>
                    <span class="text-[10px] text-slate-400 block font-mono">17 kWh/100km @ {{ evF3Rate.toFixed(3) }} €/kWh (F3)</span>
                  </div>
                  <div class="bg-slate-900/80 p-4 rounded-xl border border-slate-800 space-y-1">
                    <span class="text-xs text-slate-400 font-medium">Costo 100 km (Equivalente Benzina)</span>
                    <div class="text-2xl font-black text-rose-400">~12.80 €</div>
                    <span class="text-[10px] text-slate-400 block font-mono">7.0 L/100km @ 1.83 €/L</span>
                  </div>
                  <div class="bg-slate-900/80 p-4 rounded-xl border border-slate-800 space-y-1">
                    <span class="text-xs text-slate-400 font-medium">Risparmio Netto Stimato (15.000 km/anno)</span>
                    <div class="text-2xl font-black text-sky-300">~1.385 € / anno</div>
                    <span class="text-[10px] text-emerald-400 block font-semibold">Zero emissioni allo scarico</span>
                  </div>
                </div>
              </div>
            </template>

            <!-- 4. PRESE SMART (MEROSS & SHELLY) -->
            <template v-else-if="tab.id === 'plugs'">
              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <h3 class="text-base font-bold text-white">Prese Smart ({{ store.plugs.length }})</h3>
                    <p class="text-xs text-slate-400">Clicca su una presa per aprire lo storico consumi giornalieri</p>
                  </div>
                  <a
                    href="/api/energy/export-csv?timeframe=30d"
                    download
                    class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-cyan-600/90 hover:bg-cyan-500 text-white transition-all"
                  >
                    📥 Esporta CSV (30g)
                  </a>
                </div>

                <div v-if="store.plugs.length === 0" class="text-xs text-slate-500 py-6 text-center">
                  Nessuna presa smart rilevata.
                </div>
                <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div
                    v-for="p in store.plugs"
                    :key="p.uuid || p.id || p.name"
                    role="button"
                    tabindex="0"
                    @click="store.openPlugDetail(p.name, p.uuid || p.id, activePlugLive(p), p.provider !== 'shelly' && String(p.name || '').trim().toLowerCase() === 'presa cucina')"
                    @keydown.enter.self="store.openPlugDetail(p.name, p.uuid || p.id, activePlugLive(p), p.provider !== 'shelly' && String(p.name || '').trim().toLowerCase() === 'presa cucina')"
                    @keydown.space.self.prevent="store.openPlugDetail(p.name, p.uuid || p.id, activePlugLive(p), p.provider !== 'shelly' && String(p.name || '').trim().toLowerCase() === 'presa cucina')"
                    :class="[
                      'p-4 rounded-xl bg-slate-900/75 hover:bg-slate-800/80 border text-left space-y-2 transition-all cursor-pointer',
                      activePlugLive(p) ? 'border-emerald-500/30' : 'border-slate-800'
                    ]"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <div class="flex items-center gap-1.5">
                          <span class="text-xs font-bold text-white truncate">{{ p.name }}</span>
                          <span
                            class="px-1.5 py-0.5 rounded text-[9px] font-semibold border shrink-0"
                            :class="p.provider === 'shelly'
                              ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                              : 'bg-slate-800/90 text-slate-400 border-slate-700'"
                          >
                            {{ p.provider === 'shelly' ? 'Shelly' : 'Meross' }}
                          </span>
                        </div>
                        <span
                          v-if="p.isStandbyVampire"
                          class="inline-block mt-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30"
                        >
                          Standby
                        </span>
                        <span
                          v-else
                          class="inline-block mt-1 text-[10px]"
                          :class="activePlugLive(p) ? 'text-emerald-400/90' : 'text-slate-500'"
                        >
                          {{ activePlugLive(p) ? 'Accesa' : 'Spenta' }}
                        </span>
                      </div>
                      <span
                        v-if="(p.alwaysOn || p.powerCutProtected) && activePlugLive(p)"
                        class="px-2 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold shrink-0"
                        title="Presa protetta Always-ON (non spegnibile)"
                      >
                        🔒 Sempre ON
                      </span>
                      <button
                        v-else-if="p.alwaysOn || p.powerCutProtected"
                        type="button"
                        :disabled="store.busyActionKey === `plug:${p.uuid || p.id || p.name}`"
                        @click.stop="store.togglePlug(p, true)"
                        @keydown.stop
                        class="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold shrink-0 disabled:opacity-60"
                      >
                        Riaccendi ON
                      </button>
                      <button
                        v-else
                        type="button"
                        role="switch"
                        :aria-checked="activePlugLive(p)"
                        :aria-label="`${activePlugLive(p) ? 'Spegni' : 'Accendi'} ${p.name}`"
                        :title="activePlugLive(p) ? 'Clicca per spegnere' : 'Clicca per accendere'"
                        :disabled="store.busyActionKey === `plug:${p.uuid || p.id || p.name}`"
                        @click.stop="store.togglePlug(p)"
                        @keydown.stop
                        :class="[
                          'relative inline-flex items-center shrink-0 w-12 h-6 rounded-full transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-emerald-400/60 disabled:opacity-60',
                          activePlugLive(p)
                            ? 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.45)]'
                            : 'bg-slate-700/90 hover:bg-slate-600'
                        ]"
                      >
                        <span
                          class="absolute left-1.5 text-[9px] font-black tracking-tight text-white transition-opacity"
                          :class="activePlugLive(p) ? 'opacity-100' : 'opacity-0'"
                        >
                          ON
                        </span>
                        <span
                          class="absolute right-1.5 text-[9px] font-black tracking-tight text-slate-300 transition-opacity"
                          :class="activePlugLive(p) ? 'opacity-0' : 'opacity-100'"
                        >
                          OFF
                        </span>
                        <span
                          class="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white shadow-md transform transition-transform duration-200"
                          :class="activePlugLive(p) ? 'translate-x-7' : 'translate-x-1'"
                        >
                          <i
                            v-if="store.busyActionKey === `plug:${p.uuid || p.id || p.name}`"
                            class="fa-solid fa-circle-notch fa-spin text-[8px] text-slate-700"
                          ></i>
                        </span>
                      </button>
                    </div>
                    <div class="text-xl font-black font-mono text-cyan-300">{{ Number(p.powerW || 0).toFixed(1) }} W</div>
                    <div class="flex items-center justify-between text-[11px] font-mono text-slate-400">
                      <span>{{ p.voltageV || p.voltage || 230 }} V · {{ p.currentA ?? '--' }} A</span>
                      <span v-if="p.hourlyCostEur !== undefined">{{ Number(p.hourlyCostEur).toFixed(3) }} €/h</span>
                    </div>
                    <div
                      v-if="p.provider !== 'shelly' && String(p.name || '').trim().toLowerCase() === 'presa cucina'"
                      class="text-[10px] text-amber-300/90 pt-1 border-t border-slate-800"
                    >
                      ☕ Angolo Snack &amp; Colazione
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <!-- 5. ANALISI TERMICA -->
            <template v-else-if="tab.id === 'thermal'">
              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3">
                  <div class="flex items-center gap-2 flex-wrap">
                    <select
                      :value="store.thermalSelectedZone"
                      @change="store.selectThermalZone($event.target.value)"
                      class="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                    >
                      <option v-if="store.thermalZonesOptions.length === 0" value="zn1">Nessuna zona campionata</option>
                      <option v-for="z in store.thermalZonesOptions" :key="z.id" :value="z.id">{{ z.name }}</option>
                    </select>

                    <div class="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 text-xs">
                      <button
                        v-for="d in [
                          { val: 1, lbl: '24h' },
                          { val: 7, lbl: '7g' },
                          { val: 30, lbl: '30g' }
                        ]"
                        :key="d.val"
                        type="button"
                        @click="store.switchThermalDays(d.val)"
                        class="px-2.5 py-1 rounded-md font-semibold"
                        :class="store.thermalDays === d.val ? 'bg-indigo-600 text-white' : 'text-slate-400'"
                      >
                        {{ d.lbl }}
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    :disabled="store.busyActionKey === 'thermal-analyze'"
                    @click="store.runThermalAnalyzeNow()"
                    class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-60 flex items-center gap-1.5"
                  >
                    <i v-if="store.busyActionKey === 'thermal-analyze'" class="fa-solid fa-circle-notch fa-spin"></i>
                    <span>Analizza Ora</span>
                  </button>
                </div>

                <div
                  v-if="store.thermalReport?.aiSummary"
                  class="p-3 rounded-xl bg-indigo-950/30 border border-indigo-500/30 text-xs text-indigo-200 flex items-start gap-2"
                >
                  <i class="fa-solid fa-robot text-indigo-400 mt-0.5"></i>
                  <span>{{ store.thermalReport.aiSummary }}</span>
                </div>

                <div class="flex items-center justify-between text-[11px] text-slate-400 flex-wrap gap-2">
                  <span>Campioni ({{ store.thermalDays }}g): <strong class="text-white">{{ store.thermalReport?.sampleCount || 0 }}</strong></span>
                  <span>
                    Correlazione Gas Bosch:
                    <strong class="text-amber-300">{{ store.thermalReport?.gasCorrelation?.totalGasHeatingM3 ?? 0 }} m³</strong>
                    (valvole medie: {{ store.thermalReport?.gasCorrelation?.avgValveOpenWhenHeatingPct ?? '--' }}%)
                  </span>
                </div>

                <div class="h-64 relative">
                  <Line
                    v-if="store.thermalZonePoints.length > 0"
                    :data="thermalChartData"
                    :options="thermalChartOptions"
                  />
                  <div v-else class="h-full flex items-center justify-center text-xs text-slate-500">
                    Nessun punto termico disponibile per questa zona.
                  </div>
                </div>

                <div v-if="(store.thermalReport?.zones || []).length > 0" class="overflow-x-auto">
                  <table class="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr class="border-b border-slate-800 text-slate-400 text-[11px]">
                        <th class="py-2 pr-3">Stanza</th>
                        <th class="py-2 pr-3">Media °C</th>
                        <th class="py-2 pr-3">Sopra Target</th>
                        <th class="py-2 pr-3">Ore Valvola</th>
                        <th class="py-2 pr-3">Ore AC</th>
                        <th class="py-2 pr-3">Raffr. °C/h</th>
                        <th class="py-2 pr-3">Guadagno Passivo</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-800/60">
                      <tr
                        v-for="z in store.thermalReport.zones"
                        :key="z.zoneId"
                        @click="store.selectThermalZone(z.zoneId)"
                        class="cursor-pointer hover:bg-slate-900/70 transition-colors"
                        :class="z.zoneId === store.thermalSelectedZone ? 'bg-indigo-950/35' : ''"
                      >
                        <td class="py-2 pr-3 font-semibold text-white">{{ z.name }}</td>
                        <td class="py-2 pr-3 font-mono text-cyan-300">{{ z.avgTemp ?? '--' }}°C</td>
                        <td class="py-2 pr-3 font-mono">{{ z.aboveTargetPct ?? 0 }}%</td>
                        <td class="py-2 pr-3 font-mono">{{ z.valveOpenHours ?? 0 }}h</td>
                        <td class="py-2 pr-3 font-mono text-[10px]">
                          <template v-if="z.hasHaierAc">
                            <span v-if="(z.acHeatHours || 0) > 0" class="text-orange-300">🔥 {{ z.acHeatHours }}h</span>
                            <span v-if="(z.acCoolHours || 0) > 0" class="text-cyan-300 ml-1">❄️ {{ z.acCoolHours }}h</span>
                            <span v-if="!(z.acHeatHours > 0) && !(z.acCoolHours > 0)" class="text-slate-400">0h</span>
                          </template>
                          <span v-else class="text-slate-600">—</span>
                        </td>
                        <td class="py-2 pr-3 font-mono">{{ (z.coolingRatePerHour !== null && z.coolingRatePerHour !== undefined) ? z.coolingRatePerHour : '--' }}</td>
                        <td class="py-2 pr-3 font-mono text-emerald-400">{{ z.passiveGainHours > 0 ? `+${z.passiveGainHours}h` : '0h' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div v-if="(store.thermalReport?.recommendations || []).length > 0" class="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                  <div
                    v-for="(rec, rIdx) in store.thermalReport.recommendations"
                    :key="rIdx"
                    class="p-3 rounded-xl bg-slate-900/90 border border-emerald-500/30 space-y-1 text-xs"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-bold text-emerald-300">{{ rec.title || 'Suggerimento Risparmio' }}</span>
                      <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-mono text-[10px] shrink-0">
                        -{{ rec.estimatedSavedM3PerMonth ?? rec.estimatedSavingsM3 ?? 0 }} m³/mese
                      </span>
                    </div>
                    <p v-if="rec.detail || rec.message" class="text-[11px] text-slate-300 leading-relaxed">
                      {{ rec.detail || rec.message }}
                    </p>
                  </div>
                </div>
              </div>
            </template>

            <!-- 6. SCADENZARIO EXTRA & BOLLETTE DOLOMITI ENERGIA -->
            <template v-else-if="tab.id === 'bills'">
              <div v-if="isModOn('dolomiti_bills')" class="glass-card rounded-2xl p-5 border border-amber-500/25 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3 border-b border-slate-800 pb-3">
                  <div class="flex items-center gap-2.5">
                    <i class="fa-solid fa-file-invoice-dollar text-amber-400 text-lg"></i>
                    <div>
                      <h3 class="text-sm font-bold text-white">Bollette Dolomiti Energia (Google Drive)</h3>
                      <p class="text-[11px] text-slate-400">
                        Ultimo sync:
                        <strong class="text-slate-200">{{ store.dolomitiBills?.status?.lastSyncAt ? new Date(store.dolomitiBills.status.lastSyncAt).toLocaleString('it-IT') : 'Mai' }}</strong>
                        <span v-if="store.dolomitiBills?.status?.lastSyncError" class="text-rose-400 ml-2">· {{ store.dolomitiBills.status.lastSyncError }}</span>
                      </p>
                    </div>
                  </div>
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      :disabled="store.dolomitiSyncing"
                      @click="store.syncDolomitiBills(false)"
                      class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-60"
                    >
                      <i class="fa-solid mr-1.5" :class="store.dolomitiSyncing ? 'fa-circle-notch fa-spin' : 'fa-rotate'"></i>
                      <span>{{ store.dolomitiSyncing ? 'Sync in corso...' : 'Sincronizza da Drive' }}</span>
                    </button>
                    <button
                      type="button"
                      :disabled="store.dolomitiSyncing"
                      @click="store.syncDolomitiBills(true)"
                      class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition disabled:opacity-60"
                    >
                      Forza Ri-Sync
                    </button>
                  </div>
                </div>

                <div v-if="store.dolomitiLoading && !store.dolomitiBills" class="text-xs text-slate-400 py-3">
                  <i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-amber-400"></i>Caricamento bollette Dolomiti...
                </div>
                <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div class="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                    <div class="flex items-center justify-between">
                      <span class="font-bold text-amber-300">⚡ Luce ({{ store.dolomitiBills?.status?.electricityBillsCount ?? 0 }})</span>
                      <span class="font-mono text-slate-200">{{ fmtIt(store.dolomitiBills?.status?.electricityEurPerKwh ?? 0.22, 4) }} €/kWh</span>
                    </div>
                    <div class="text-[11px] text-slate-400 truncate">
                      {{ store.dolomitiBills?.status?.electricityOffer || 'Luce' }} · Ultima: {{ store.dolomitiBills?.status?.latestElectricityPeriod || '--' }}
                    </div>
                    <div class="space-y-1 pt-1 border-t border-slate-800/80">
                      <div
                        v-for="eb in (store.dolomitiBills?.electricityBills || []).slice(0, 4)"
                        :key="eb.id"
                        class="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span class="text-slate-300 truncate">{{ eb.periodLabel || eb.sourceFile }}</span>
                        <span class="font-mono text-amber-300 shrink-0">{{ eb.totalBollettaEur != null ? fmtIt(eb.totalBollettaEur, 2) + ' €' : '--' }}</span>
                      </div>
                    </div>
                  </div>

                  <div class="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                    <div class="flex items-center justify-between">
                      <span class="font-bold text-orange-300">🔥 Gas ({{ store.dolomitiBills?.status?.gasBillsCount ?? 0 }})</span>
                      <span class="font-mono text-slate-200">{{ fmtIt(store.dolomitiBills?.status?.gasEurPerSmc ?? 0.87, 4) }} €/Smc</span>
                    </div>
                    <div class="text-[11px] text-slate-400 truncate">
                      {{ store.dolomitiBills?.status?.gasOffer || 'Gas' }} · Ultima: {{ store.dolomitiBills?.status?.latestGasPeriod || '--' }}
                    </div>
                    <div class="space-y-1 pt-1 border-t border-slate-800/80">
                      <div
                        v-for="gb in (store.dolomitiBills?.gasBills || []).slice(0, 4)"
                        :key="gb.id"
                        class="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span class="text-slate-300 truncate">{{ gb.periodLabel || gb.sourceFile }}</span>
                        <span class="font-mono text-orange-300 shrink-0">{{ gb.totalBollettaEur != null ? fmtIt(gb.totalBollettaEur, 2) + ' €' : '--' }}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                <div class="flex items-center justify-between flex-wrap gap-3">
                  <div class="flex items-center gap-1.5">
                    <button
                      v-for="bf in [
                        { id: 'all', label: 'Tutte' },
                        { id: 'pending', label: 'Da Pagare' },
                        { id: 'paid', label: 'Pagate' }
                      ]"
                      :key="bf.id"
                      type="button"
                      @click="store.loadExtraBills(bf.id)"
                      class="px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all"
                      :class="store.extraBillsFilter === bf.id
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'"
                    >
                      {{ bf.label }}
                    </button>
                  </div>
                  <div class="text-xs font-mono text-amber-300">
                    Da pagare: {{ fmtIt(billsTotalPendingEur, 2) }} €
                  </div>
                </div>

                <div v-if="store.extraBills.length === 0" class="text-xs text-slate-500 py-6 text-center">
                  Nessuna bolletta extra trovata per questo filtro.
                </div>
                <div v-else class="space-y-2.5">
                  <div
                    v-for="b in store.extraBills"
                    :key="b.id"
                    class="p-3.5 rounded-xl bg-slate-900/75 border border-slate-800 flex items-center justify-between flex-wrap gap-3 text-xs"
                  >
                    <div class="space-y-0.5 min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-bold text-white">{{ b.provider || b.subject || 'Bolletta' }}</span>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border" :class="billDueBadge(b).cls">
                          {{ billDueBadge(b).text }}
                        </span>
                      </div>
                      <div class="text-[11px] text-slate-400">
                        <span v-if="hasBillAmount(b)" class="font-mono text-amber-300 mr-2">{{ fmtIt(billAmountEur(b), 2) }} €</span>
                        <span v-if="b.dueDate">Scadenza: {{ b.dueDate }}</span>
                        <span> · Intestato: <strong class="text-slate-200">{{ b.recipient || 'Casa' }}</strong></span>
                        <span v-if="b.billedUnits"> · {{ b.billedUnits }}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      :disabled="store.busyActionKey === `bill:${b.id}`"
                      @click="store.toggleExtraBillStatus(b.id, b.status === 'paid' ? 'pending' : 'paid')"
                      class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-60"
                      :class="b.status === 'paid'
                        ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'"
                    >
                      <i v-if="store.busyActionKey === `bill:${b.id}`" class="fa-solid fa-circle-notch fa-spin mr-1"></i>
                      <span>{{ b.status === 'paid' ? 'Segna da pagare' : 'Segna Pagata' }}</span>
                    </button>
                  </div>
                </div>
              </div>
            </template>
          </div>
        </template>
      </div>
    </div>

    <!-- Modale Dettaglio Presa Smart -->
    <div
      v-if="store.plugDetailModal.open"
      @click.self="store.closePlugDetail()"
      class="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div class="glass-card rounded-2xl border border-slate-700 max-w-2xl w-full p-5 space-y-4 shadow-2xl">
        <div class="flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 class="text-base font-bold text-white">{{ store.plugDetailModal.name }}</h3>
            <p class="text-[11px] text-slate-400">
              Stato relè: <strong :class="store.plugDetailModal.isOn ? 'text-emerald-400' : 'text-slate-300'">{{ store.plugDetailModal.isOn ? 'ACCESA' : 'SPENTA / STANDBY' }}</strong>
            </p>
          </div>

          <div class="flex items-center gap-2">
            <div class="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 text-xs">
              <button
                v-for="tf in ['7d', '14d', '30d']"
                :key="tf"
                type="button"
                @click="store.fetchPlugDetail(tf)"
                class="px-2.5 py-1 rounded-md font-semibold"
                :class="store.plugDetailModal.timeframe === tf ? 'bg-cyan-600 text-white' : 'text-slate-400'"
              >
                {{ tf.replace('d', 'g') }}
              </button>
            </div>
            <button type="button" @click="store.closePlugDetail()" class="text-slate-400 hover:text-white px-2 py-1">✕</button>
          </div>
        </div>

        <div v-if="store.plugDetailModal.loading" class="py-10 text-center text-xs text-slate-400">
          <i class="fa-solid fa-circle-notch fa-spin mr-2 text-cyan-400"></i>Caricamento storico presa...
        </div>

        <div v-else-if="store.plugDetailModal.error" class="p-4 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300">
          {{ store.plugDetailModal.error }}
        </div>

        <template v-else-if="store.plugDetailModal.data">
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
              <div class="text-[10px] text-slate-400">Oggi</div>
              <div class="font-mono font-bold text-cyan-300">{{ plugModalStats.todayKwh ?? '--' }} kWh</div>
            </div>
            <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
              <div class="text-[10px] text-slate-400">Ieri</div>
              <div class="font-mono font-bold text-slate-200">{{ plugModalStats.yesterdayKwh ?? '--' }} kWh</div>
            </div>
            <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
              <div class="text-[10px] text-slate-400">Periodo</div>
              <div class="font-mono font-bold text-emerald-300">{{ plugModalStats.periodKwh ?? '--' }} kWh</div>
              <div v-if="plugModalStats.periodCostEur !== undefined" class="text-[10px] font-mono text-emerald-400/90 mt-0.5">
                ~{{ fmtIt(plugModalStats.periodCostEur, 2) }} €
              </div>
            </div>
            <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
              <div class="text-[10px] text-slate-400">Tensione / Corrente</div>
              <div class="font-mono font-bold text-amber-300">
                {{ store.plugDetailModal.data.live?.voltageV || 230 }}V · {{ store.plugDetailModal.data.live?.currentA ?? '--' }}A
              </div>
              <div v-if="plugModalStats.peakDay" class="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                Picco: {{ plugModalStats.peakDay.kwh }} kWh ({{ plugModalStats.peakDay.date }})
              </div>
            </div>
          </div>

          <div class="h-52 relative">
            <Bar
              v-if="(store.plugDetailModal.data.daily || []).length > 0"
              :data="plugDailyChartData"
              :options="plugDailyChartOptions"
            />
            <div v-else class="h-full flex items-center justify-center text-xs text-slate-500">
              Nessun dato giornaliero nel periodo selezionato.
            </div>
          </div>

          <div
            v-if="store.plugDetailModal.isKitchen"
            class="p-3 rounded-xl bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-200"
          >
            ☕ <strong>Angolo Snack &amp; Colazione</strong>: piano a induzione su linea elettrica separata (forno monitorato su Spina Forno #56).
          </div>
        </template>

        <div class="flex justify-end pt-2 border-t border-slate-800">
          <button
            type="button"
            @click="store.closePlugDetail()"
            class="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.energy-tab-enter-active,
.energy-tab-leave-active {
  transition: opacity 0.15s ease;
}
.energy-tab-enter-from,
.energy-tab-leave-to {
  opacity: 0;
}
</style>
