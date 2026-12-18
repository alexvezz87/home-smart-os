<script setup>
import { computed, ref } from 'vue';
import { useFloorplanStore } from '../stores/floorplanStore';
import { useMobilityStore } from '../stores/mobilityStore';

const props = defineProps({
  variant: { type: String, default: 'bento' }
});

const CAR_IMAGES = {
  parked: '/assets/volvo-ex30-plus-vapour-grey.jpg?v=228',
  charging: '/assets/volvo-ex30-charging.jpg?v=228',
  plugged: '/assets/volvo-ex30-charging.jpg?v=228',
  driving: '/assets/volvo-ex30-driving.jpg?v=228'
};

const PREVIEW_OPTIONS = [
  { id: 'live', label: 'Live' },
  { id: 'parked', label: 'Sosta' },
  { id: 'charging', label: 'Ricarica' },
  { id: 'driving', label: 'Viaggio' }
];

const isMobility = computed(() => props.variant === 'mobility');
const largeGaugeCircumference = 2 * Math.PI * 50;
const largeGaugeDashOffset = computed(() => {
  const pct = Math.max(0, Math.min(100, Number(evData.value.batteryPct) || 0));
  return +(largeGaugeCircumference * (1 - pct / 100)).toFixed(2);
});

const floorplanStore = useFloorplanStore();
const mobilityStore = useMobilityStore();
const busyAction = ref(null);

const isModOn = (id) => (
  typeof window !== 'undefined' && typeof window.isModuleEnabled === 'function'
    ? window.isModuleEnabled(id)
    : true
);

const volvoOn = computed(() => {
  void floorplanStore.homeReactiveTick;
  return isModOn('volvo_ev');
});

const wallboxOn = computed(() => {
  void floorplanStore.homeReactiveTick;
  return isModOn('abb_wallbox');
});

const evData = computed(() => {
  void floorplanStore.homeReactiveTick;
  const winV = (typeof window !== 'undefined' && window.homeData?.evClimate?.volvo) || {};
  const winW = (typeof window !== 'undefined' && window.homeData?.evClimate?.wallbox) || {};
  const v = { ...winV, ...(mobilityStore.volvo || {}) };
  const w = { ...winW, ...(mobilityStore.wallbox || {}) };
  const evPin = floorplanStore.pins.find((p) => p.category === 'ev') || {};
  const wbPin = floorplanStore.pins.find((p) => p.category === 'wallbox') || {};

  const batteryPct = evPin.batteryPct ?? v.batteryChargeLevel ?? v.batteryLevel ?? null;
  const rangeKm = evPin.rangeKm ?? v.electricRangeKm ?? v.rangeKm ?? null;
  const odometerKm = evPin.odometerKm ?? v.odometerKm ?? null;
  const isClimateOn = Boolean(evPin.isClimateOn ?? v.climatizationActive);
  const chargingUpper = String(v.chargingStatus || '').toUpperCase();
  const connUpper = String(v.chargerConnectionStatus || '').toUpperCase();
  const isCharging = Boolean(
    evPin.isCharging ||
    wbPin.isCharging ||
    w.isCharging ||
    chargingUpper === 'CHARGING' ||
    (chargingUpper.includes('CHARGING') && !chargingUpper.includes('DISCHARGING') && !chargingUpper.includes('NOT_CHARGING'))
  );
  const cablePlugged = Boolean(
    evPin.cableConnected ||
    wbPin.cablePlugged ||
    w.isConnected ||
    isCharging ||
    (connUpper.includes('CONNECT') && !connUpper.includes('DISCONNECT'))
  );
  const isDriving = Boolean(
    !isCharging &&
    !cablePlugged &&
    (evPin.isDriving || v.isDriving || String(v.engineStatus || '').toUpperCase() === 'RUNNING')
  );
  const isAtHome = typeof v.isAtHome === 'boolean'
    ? v.isAtHome
    : (typeof evPin.isAtHome === 'boolean' ? evPin.isAtHome : null);

  const powerW = Number(wbPin.powerW ?? w.powerW ?? 0) || Number(v.chargingPowerW ?? 0);
  const powerKw = +(powerW / 1000).toFixed(1);
  const maxAmps = Number(wbPin.maxAmps ?? w.currentLimitA ?? 16);

  const liveState = isCharging
    ? 'charging'
    : (isDriving
        ? 'driving'
        : (cablePlugged
            ? 'plugged'
            : (['charging', 'plugged', 'driving', 'parked'].includes(v.vehicleState)
                ? v.vehicleState
                : 'parked')));

  return {
    batteryPct,
    rangeKm,
    odometerKm,
    isClimateOn,
    isCharging,
    cablePlugged,
    isDriving,
    isAtHome,
    powerKw,
    maxAmps,
    liveState
  };
});

const displayState = computed(() => (
  isMobility.value && mobilityStore.previewVehicleState
    ? mobilityStore.previewVehicleState
    : evData.value.liveState
));

const isPreviewActive = computed(() => isMobility.value && mobilityStore.previewVehicleState !== null);

const activeCarImageSrc = computed(() => CAR_IMAGES[displayState.value] || CAR_IMAGES.parked);

const activeCarAlt = computed(() => {
  if (displayState.value === 'charging' || displayState.value === 'plugged') {
    return 'Volvo EX30 Plus Extended Range in ricarica';
  }
  if (displayState.value === 'driving') {
    return 'Volvo EX30 Plus Extended Range in viaggio';
  }
  return 'Volvo EX30 Plus Extended Range Vapour Grey';
});

const statusPill = computed(() => {
  const st = displayState.value;
  if (st === 'charging') {
    return {
      text: evData.value.powerKw > 0 ? `⚡ In carica · ${evData.value.powerKw} kW` : '⚡ In carica',
      cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
    };
  }
  if (st === 'plugged') {
    return {
      text: '🔌 Cavo collegato · In attesa',
      cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
    };
  }
  if (st === 'driving') {
    return {
      text: '🛣️ In viaggio',
      cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40'
    };
  }
  if (evData.value.isAtHome === true) {
    return {
      text: '🅿️ In sosta · In Box',
      cls: 'bg-slate-800/90 text-slate-300 border-slate-700/70'
    };
  }
  if (evData.value.isAtHome === false) {
    return {
      text: '🅿️ In sosta · Fuori casa',
      cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35'
    };
  }
  return {
    text: '🅿️ In sosta',
    cls: 'bg-slate-800/90 text-slate-300 border-slate-700/70'
  };
});

const showroomFrameClass = computed(() => {
  const st = displayState.value;
  if (st === 'charging') return 'shadow-[0_14px_38px_rgba(16,185,129,0.28)]';
  if (st === 'plugged') return 'shadow-[0_12px_30px_rgba(34,211,238,0.18)]';
  if (st === 'driving') return 'shadow-[0_14px_38px_rgba(99,102,241,0.26)]';
  if (evData.value.isClimateOn) return 'shadow-[0_12px_30px_rgba(56,189,248,0.16)]';
  return '';
});

const gaugeCircumference = 2 * Math.PI * 26;
const gaugeDashOffset = computed(() => {
  const pct = Math.max(0, Math.min(100, Number(evData.value.batteryPct) || 0));
  return +(gaugeCircumference * (1 - pct / 100)).toFixed(2);
});

const gaugeStrokeColor = computed(() => {
  if (displayState.value === 'charging') return '#10b981';
  if (displayState.value === 'driving') return '#818cf8';
  return '#22d3ee';
});

function selectPreview(mode) {
  mobilityStore.setPreviewVehicleState(mode);
}

function isPreviewOptionActive(mode) {
  if (mode === 'live') return mobilityStore.previewVehicleState === null;
  return mobilityStore.previewVehicleState === mode;
}

async function runVolvoClimate() {
  if (busyAction.value) return;
  busyAction.value = 'climate';
  try {
    const action = evData.value.isClimateOn ? 'climate_stop' : 'climate_start';
    const res = await fetch('/api/ev-climate/volvo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    window.showToast?.(`Volvo EX30: clima ${evData.value.isClimateOn ? 'arrestato' : 'avviato'}`, 'success');
    await window.loadDashboard?.();
  } catch (e) {
    window.showToast?.('Errore clima Volvo: ' + e.message, 'error');
  } finally {
    busyAction.value = null;
  }
}

async function runWallboxCharge() {
  if (busyAction.value) return;
  busyAction.value = 'charge';
  try {
    const action = evData.value.isCharging ? 'stop' : 'start';
    const res = await fetch('/api/ev-climate/wallbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    window.showToast?.(`Wallbox ABB: ${evData.value.isCharging ? 'ricarica arrestata' : 'ricarica avviata'}`, 'success');
    await window.loadDashboard?.();
  } catch (e) {
    window.showToast?.('Errore Wallbox: ' + e.message, 'error');
  } finally {
    busyAction.value = null;
  }
}

function openMobility() {
  window.switchArea?.('mobility');
}
</script>

<template>
  <!-- MODALITA' WIDESCREEN SHOWROOM COCKPIT (Stato & Diagnostica) -->
  <div
    v-if="isMobility"
    class="rounded-3xl bg-gradient-to-br from-[#0b1120] via-[#0c1428] to-[#090f1d] border border-slate-800/90 shadow-2xl p-5 md:p-6 relative overflow-hidden"
  >
    <div
      class="absolute -right-16 -top-16 w-72 h-72 rounded-full blur-3xl pointer-events-none transition-colors duration-700"
      :class="displayState === 'driving' ? 'bg-indigo-500/10' : 'bg-cyan-500/5'"
    ></div>
    <div
      class="absolute left-1/3 -bottom-20 w-72 h-44 rounded-full blur-3xl pointer-events-none transition-colors duration-700"
      :class="displayState === 'charging' ? 'bg-emerald-500/12' : (displayState === 'driving' ? 'bg-cyan-500/8' : 'bg-emerald-500/5')"
    ></div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center relative z-10">
      <!-- Colonna Sinistra: Identità, Griglia KPI 2x2 e Azioni Rapide -->
      <div class="lg:col-span-4 space-y-3.5">
        <div class="space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-400">GARAGE · ELECTRIC</div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-2xl font-black tracking-tight text-white">VOLVO EX30</h2>
            <span
              class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold border transition-colors"
              :class="statusPill.cls"
            >
              {{ statusPill.text }}
            </span>
            <span
              v-if="isPreviewActive"
              class="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40"
            >
              ANTEPRIMA
            </span>
          </div>
          <div class="text-xs text-slate-400">Plus Extended Range · Vapour Grey</div>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div v-if="volvoOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2">
            <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Autonomia</div>
            <div class="text-base font-black font-mono text-white">
              {{ evData.rangeKm != null ? `${evData.rangeKm} km` : '--' }}
            </div>
          </div>
          <div v-if="volvoOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2">
            <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Odometro</div>
            <div class="text-sm font-bold font-mono text-slate-200">
              {{ evData.odometerKm != null ? `${Number(evData.odometerKm).toLocaleString('it-IT')} km` : '--' }}
            </div>
          </div>
          <div v-if="wallboxOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2">
            <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Wallbox ABB</div>
            <div class="text-sm font-bold font-mono text-emerald-300">
              {{ evData.isCharging ? `${evData.powerKw} kW · ${evData.maxAmps} A` : `${evData.maxAmps} A max` }}
            </div>
          </div>
          <div v-if="volvoOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2">
            <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Climatizzazione</div>
            <div class="text-sm font-bold" :class="evData.isClimateOn ? 'text-sky-300' : 'text-slate-300'">
              {{ evData.isClimateOn ? 'Attiva' : 'Inattiva' }}
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            v-if="volvoOn"
            type="button"
            :disabled="busyAction === 'climate'"
            @click="runVolvoClimate"
            class="px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all"
            :class="evData.isClimateOn
              ? 'bg-sky-600/30 border-sky-400/60 text-sky-200'
              : 'bg-slate-900/90 border-slate-700/80 text-slate-200 hover:border-sky-400/50 hover:text-white'"
          >
            ❄️ {{ evData.isClimateOn ? 'Clima ON' : 'Clima Auto' }}
          </button>
          <button
            v-if="wallboxOn"
            type="button"
            :disabled="busyAction === 'charge'"
            @click="runWallboxCharge"
            class="px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all"
            :class="evData.isCharging
              ? 'bg-rose-600/30 border-rose-400/60 text-rose-200 hover:bg-rose-600/40'
              : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-200 hover:bg-emerald-600/30'"
          >
            ⚡ {{ evData.isCharging ? 'Ferma Carica' : 'Avvia Carica' }}
          </button>
        </div>
      </div>

      <!-- Colonna Centrale: Palco Showroom Auto a 3 Stati + Switcher Anteprima -->
      <div class="lg:col-span-5 flex flex-col items-center justify-center gap-2.5">
        <div
          class="relative w-full max-w-[440px] aspect-[16/9] rounded-2xl overflow-hidden transition-shadow duration-500"
          :class="showroomFrameClass"
        >
          <Transition name="ex30-fade" mode="out-in">
            <img
              :key="activeCarImageSrc"
              :src="activeCarImageSrc"
              :alt="activeCarAlt"
              loading="lazy"
              class="w-full h-full object-cover block scale-[1.03]"
              style="mask-image: radial-gradient(ellipse 90% 85% at 50% 52%, black 64%, transparent 100%); -webkit-mask-image: radial-gradient(ellipse 90% 85% at 50% 52%, black 64%, transparent 100%);"
            />
          </Transition>

          <!-- Overlay Stato: In carica -->
          <template v-if="displayState === 'charging'">
            <div class="pointer-events-none absolute inset-x-10 bottom-1.5 h-3 rounded-full bg-emerald-400/50 blur-md ex30-charge-pulse"></div>
            <svg class="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 w-16 h-20 opacity-85" viewBox="0 0 64 80" aria-hidden="true">
              <path d="M2 58 C24 58, 30 34, 62 34" fill="none" stroke="#10b981" stroke-width="2" stroke-opacity="0.35" stroke-linecap="round" />
              <path d="M2 58 C24 58, 30 34, 62 34" fill="none" stroke="#34d399" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="10 18" class="ex30-energy-flow" />
            </svg>
          </template>

          <!-- Overlay Stato: Cavo collegato (statico) -->
          <div
            v-else-if="displayState === 'plugged'"
            class="pointer-events-none absolute inset-x-12 bottom-1.5 h-2 rounded-full bg-cyan-400/35 blur-md"
          ></div>

          <!-- Overlay Stato: In viaggio -->
          <template v-else-if="displayState === 'driving'">
            <div class="pointer-events-none absolute inset-x-12 bottom-1.5 h-2.5 rounded-full bg-indigo-400/40 blur-md"></div>
            <svg class="pointer-events-none absolute inset-0 w-full h-full opacity-55" viewBox="0 0 440 248" preserveAspectRatio="none" aria-hidden="true">
              <line x1="12" y1="68" x2="96" y2="68" stroke="url(#ex30StreakGrad)" stroke-width="1.5" stroke-linecap="round" class="ex30-streak ex30-streak-1" />
              <line x1="0" y1="118" x2="72" y2="118" stroke="url(#ex30StreakGrad)" stroke-width="1.2" stroke-linecap="round" class="ex30-streak ex30-streak-2" />
              <line x1="340" y1="92" x2="432" y2="92" stroke="url(#ex30StreakGrad)" stroke-width="1.4" stroke-linecap="round" class="ex30-streak ex30-streak-3" />
              <defs>
                <linearGradient id="ex30StreakGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stop-color="#818cf8" stop-opacity="0" />
                  <stop offset="65%" stop-color="#22d3ee" stop-opacity="0.7" />
                  <stop offset="100%" stop-color="#e0f2fe" stop-opacity="0" />
                </linearGradient>
              </defs>
            </svg>
          </template>

          <!-- Overlay Stato: In sosta con clima attivo -->
          <div
            v-else-if="evData.isClimateOn"
            class="pointer-events-none absolute inset-x-14 bottom-1.5 h-2 rounded-full bg-sky-400/30 blur-md"
          ></div>
        </div>

        <!-- Barra Pillole Anteprima Stati (solo Mobility) -->
        <div
          class="inline-flex items-center gap-0.5 rounded-full bg-slate-900/85 p-0.5 border border-slate-800/90"
          role="group"
          aria-label="Anteprima stato Volvo EX30"
        >
          <button
            v-for="opt in PREVIEW_OPTIONS"
            :key="opt.id"
            type="button"
            @click="selectPreview(opt.id)"
            class="px-2.5 py-1 rounded-full text-[10px] font-semibold transition-all cursor-pointer"
            :class="isPreviewOptionActive(opt.id)
              ? (opt.id === 'live'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'bg-amber-500/20 text-amber-200 border border-amber-500/40')
              : 'text-slate-400 hover:text-slate-200 border border-transparent'"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- Colonna Destra: Gauge Circolare XXL Batteria -->
      <div v-if="volvoOn" class="lg:col-span-3 flex flex-col items-center justify-center gap-2.5">
        <div class="relative w-32 h-32 flex items-center justify-center">
          <svg class="w-32 h-32 -rotate-90" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(51, 65, 85, 0.55)" stroke-width="8" />
            <circle
              cx="60"
              cy="60"
              r="50"
              fill="none"
              :stroke="gaugeStrokeColor"
              stroke-width="8"
              stroke-linecap="round"
              :stroke-dasharray="largeGaugeCircumference"
              :stroke-dashoffset="largeGaugeDashOffset"
              class="transition-all duration-500"
            />
          </svg>
          <div class="absolute inset-0 flex flex-col items-center justify-center">
            <span class="text-2xl font-black font-mono text-white">
              {{ evData.batteryPct != null ? `${evData.batteryPct}%` : '--' }}
            </span>
            <span class="text-[9px] uppercase tracking-[0.18em] text-slate-400 font-bold">BATTERY</span>
          </div>
        </div>

        <span
          class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-semibold border transition-colors"
          :class="statusPill.cls"
        >
          {{ statusPill.text }}
        </span>
      </div>
    </div>
  </div>

  <!-- MODALITA' COMPATTA HOME BENTO (sempre LIVE) -->
  <div
    v-else
    class="rounded-2xl bg-[#0b1120]/95 border border-slate-800/90 shadow-xl p-4 flex flex-col justify-between gap-3 relative overflow-hidden"
  >
    <div class="absolute -right-10 -bottom-10 w-44 h-44 rounded-full bg-cyan-500/5 blur-2xl pointer-events-none"></div>

    <!-- Header -->
    <div class="flex items-start justify-between gap-3 relative z-10">
      <div class="space-y-1">
        <div class="text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-400">GARAGE · ELECTRIC</div>
        <div class="text-lg font-black tracking-tight text-white">VOLVO EX30</div>
        <span
          class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border"
          :class="statusPill.cls"
        >
          {{ statusPill.text }}
        </span>
      </div>

      <!-- Gauge Circolare SVG Batteria -->
      <div v-if="volvoOn" class="relative w-16 h-16 shrink-0 flex items-center justify-center">
        <svg class="w-16 h-16 -rotate-90" viewBox="0 0 64 64">
          <circle cx="32" cy="32" r="26" fill="none" stroke="rgba(51, 65, 85, 0.55)" stroke-width="5" />
          <circle
            cx="32"
            cy="32"
            r="26"
            fill="none"
            :stroke="gaugeStrokeColor"
            stroke-width="5"
            stroke-linecap="round"
            :stroke-dasharray="gaugeCircumference"
            :stroke-dashoffset="gaugeDashOffset"
            class="transition-all duration-500"
          />
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center">
          <span class="text-xs font-black font-mono text-white">
            {{ evData.batteryPct != null ? `${evData.batteryPct}%` : '--' }}
          </span>
          <span class="text-[7.5px] uppercase tracking-wider text-slate-400 font-bold">BATTERY</span>
        </div>
      </div>
    </div>

    <!-- Corpo: Telemetria a sinistra + Showroom 3/4 a destra -->
    <div class="grid grid-cols-12 items-center gap-2 relative z-10">
      <div class="col-span-5 space-y-2 text-xs">
        <div v-if="volvoOn">
          <div class="text-[10px] text-slate-400">Autonomia</div>
          <div class="text-sm font-bold font-mono text-white">
            {{ evData.rangeKm != null ? `${evData.rangeKm} km` : '--' }}
          </div>
        </div>
        <div v-if="volvoOn">
          <div class="text-[10px] text-slate-400">Odometro</div>
          <div class="text-xs font-semibold font-mono text-slate-300">
            {{ evData.odometerKm != null ? `${Number(evData.odometerKm).toLocaleString('it-IT')} km` : '--' }}
          </div>
        </div>
        <div v-if="wallboxOn">
          <div class="text-[10px] text-slate-400">Wallbox ABB</div>
          <div class="text-xs font-semibold font-mono text-emerald-300">{{ evData.maxAmps }} A max</div>
        </div>
      </div>

      <div class="col-span-7 flex flex-col items-center justify-center relative">
        <div
          class="relative w-full max-w-[260px] aspect-[16/9] rounded-xl overflow-hidden"
          :class="displayState === 'charging' ? 'ring-1 ring-emerald-500/30 shadow-[0_8px_24px_rgba(16,185,129,0.22)]' : (displayState === 'driving' ? 'ring-1 ring-indigo-500/30 shadow-[0_8px_24px_rgba(99,102,241,0.22)]' : '')"
        >
          <Transition name="ex30-fade" mode="out-in">
            <img
              :key="activeCarImageSrc"
              :src="activeCarImageSrc"
              :alt="activeCarAlt"
              loading="lazy"
              class="w-full h-full object-cover block scale-[1.04]"
              style="mask-image: radial-gradient(ellipse 88% 84% at 50% 52%, black 62%, transparent 100%); -webkit-mask-image: radial-gradient(ellipse 88% 84% at 50% 52%, black 62%, transparent 100%);"
            />
          </Transition>
          <div
            v-if="displayState === 'charging'"
            class="pointer-events-none absolute inset-x-6 bottom-1 h-2 rounded-full bg-emerald-400/45 blur-md ex30-charge-pulse"
          ></div>
          <div
            v-else-if="displayState === 'plugged'"
            class="pointer-events-none absolute inset-x-8 bottom-1 h-1.5 rounded-full bg-cyan-400/35 blur-md"
          ></div>
          <div
            v-else-if="displayState === 'driving'"
            class="pointer-events-none absolute inset-x-6 bottom-1 h-2 rounded-full bg-indigo-400/35 blur-md"
          ></div>
        </div>
      </div>
    </div>

    <!-- Azioni Rapide + Link -->
    <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80 relative z-10">
      <div class="flex items-center gap-1.5">
        <button
          v-if="volvoOn"
          type="button"
          :disabled="busyAction === 'climate'"
          @click="runVolvoClimate"
          class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all"
          :class="evData.isClimateOn
            ? 'bg-sky-600/30 border-sky-400/60 text-sky-200'
            : 'bg-slate-900 border-slate-700/80 text-slate-300 hover:text-white'"
        >
          ❄️ {{ evData.isClimateOn ? 'Clima ON' : 'Clima Auto' }}
        </button>
        <button
          v-if="wallboxOn"
          type="button"
          :disabled="busyAction === 'charge'"
          @click="runWallboxCharge"
          class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all"
          :class="evData.isCharging
            ? 'bg-rose-600/30 border-rose-400/60 text-rose-200'
            : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-200 hover:bg-emerald-600/30'"
        >
          ⚡ {{ evData.isCharging ? 'Ferma Carica' : 'Avvia Carica' }}
        </button>
      </div>

      <button
        v-if="variant === 'bento'"
        type="button"
        @click="openMobility"
        class="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 transition-colors"
      >
        Controlli veicolo &amp; Wallbox →
      </button>
    </div>
  </div>
</template>

<style scoped>
.ex30-fade-enter-active,
.ex30-fade-leave-active {
  transition: opacity 0.28s ease;
}
.ex30-fade-enter-from,
.ex30-fade-leave-to {
  opacity: 0;
}

@keyframes ex30ChargePulse {
  0%, 100% { opacity: 0.45; transform: scaleX(0.96); }
  50% { opacity: 0.9; transform: scaleX(1.04); }
}

@keyframes ex30EnergyFlow {
  0% { stroke-dashoffset: 56; }
  100% { stroke-dashoffset: 0; }
}

@keyframes ex30StreakMove {
  0% { transform: translateX(-18px); opacity: 0; }
  35% { opacity: 0.75; }
  100% { transform: translateX(36px); opacity: 0; }
}

.ex30-charge-pulse {
  animation: ex30ChargePulse 2.4s ease-in-out infinite;
}

.ex30-energy-flow {
  animation: ex30EnergyFlow 1.4s linear infinite;
}

.ex30-streak-1 {
  animation: ex30StreakMove 1.8s ease-in-out infinite;
}

.ex30-streak-2 {
  animation: ex30StreakMove 2.2s ease-in-out 0.6s infinite;
}

.ex30-streak-3 {
  animation: ex30StreakMove 1.9s ease-in-out 0.3s infinite;
}

@media (prefers-reduced-motion: reduce) {
  .ex30-fade-enter-active,
  .ex30-fade-leave-active {
    transition: none;
  }
  .ex30-charge-pulse,
  .ex30-energy-flow,
  .ex30-streak-1,
  .ex30-streak-2,
  .ex30-streak-3 {
    animation: none;
  }
}
</style>
