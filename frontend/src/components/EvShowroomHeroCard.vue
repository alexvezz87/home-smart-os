<script setup>
import { computed, ref } from 'vue';
import { useFloorplanStore } from '../stores/floorplanStore';

const props = defineProps({
  variant: { type: String, default: 'bento' }
});

const carImageSrc = '/assets/volvo-ex30-plus-vapour-grey.jpg?v=1';
const isMobility = computed(() => props.variant === 'mobility');
const largeGaugeCircumference = 2 * Math.PI * 50;
const largeGaugeDashOffset = computed(() => {
  const pct = Math.max(0, Math.min(100, Number(evData.value.batteryPct) || 0));
  return +(largeGaugeCircumference * (1 - pct / 100)).toFixed(2);
});

const floorplanStore = useFloorplanStore();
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
  const v = (typeof window !== 'undefined' && window.homeData?.evClimate?.volvo) || {};
  const w = (typeof window !== 'undefined' && window.homeData?.evClimate?.wallbox) || {};
  const evPin = floorplanStore.pins.find((p) => p.category === 'ev') || {};
  const wbPin = floorplanStore.pins.find((p) => p.category === 'wallbox') || {};

  const batteryPct = evPin.batteryPct ?? v.batteryChargeLevel ?? v.batteryLevel ?? null;
  const rangeKm = evPin.rangeKm ?? v.electricRangeKm ?? v.rangeKm ?? null;
  const odometerKm = evPin.odometerKm ?? v.odometerKm ?? null;
  const isClimateOn = Boolean(evPin.isClimateOn ?? v.climatizationActive);
  const isCharging = Boolean(evPin.isCharging || wbPin.isCharging || w.isCharging);
  const cablePlugged = Boolean(evPin.cableConnected || wbPin.cablePlugged || w.isConnected || isCharging);
  const powerW = Number(wbPin.powerW ?? w.powerW ?? 0);
  const powerKw = +(powerW / 1000).toFixed(1);
  const maxAmps = Number(wbPin.maxAmps ?? w.currentLimitA ?? 16);

  return {
    batteryPct,
    rangeKm,
    odometerKm,
    isClimateOn,
    isCharging,
    cablePlugged,
    powerKw,
    maxAmps
  };
});

const statusPill = computed(() => {
  if (evData.value.isCharging) {
    return {
      text: `⚡ In carica · ${evData.value.powerKw} kW`,
      cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
    };
  }
  if (evData.value.cablePlugged) {
    return {
      text: '🔌 Cavo collegato',
      cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40'
    };
  }
  return {
    text: 'Power off · Scollegata',
    cls: 'bg-slate-800/90 text-slate-400 border-slate-700/70'
  };
});

const gaugeCircumference = 2 * Math.PI * 26;
const gaugeDashOffset = computed(() => {
  const pct = Math.max(0, Math.min(100, Number(evData.value.batteryPct) || 0));
  return +(gaugeCircumference * (1 - pct / 100)).toFixed(2);
});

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
    <div class="absolute -right-16 -top-16 w-72 h-72 rounded-full bg-cyan-500/5 blur-3xl pointer-events-none"></div>
    <div class="absolute left-1/3 -bottom-20 w-72 h-44 rounded-full bg-emerald-500/5 blur-3xl pointer-events-none"></div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center relative z-10">
      <!-- Colonna Sinistra: Identità, Griglia KPI 2x2 e Azioni Rapide -->
      <div class="lg:col-span-4 space-y-3.5">
        <div class="space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-400">GARAGE · ELECTRIC</div>
          <div class="flex flex-wrap items-center gap-2.5">
            <h2 class="text-2xl font-black tracking-tight text-white">VOLVO EX30</h2>
            <span
              class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold border"
              :class="statusPill.cls"
            >
              {{ statusPill.text }}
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

      <!-- Colonna Centrale: Palco Showroom Auto -->
      <div class="lg:col-span-5 flex items-center justify-center">
        <div
          class="relative w-full max-w-[440px] rounded-2xl overflow-hidden"
          :class="evData.isCharging ? 'shadow-[0_14px_34px_rgba(16,185,129,0.22)]' : ''"
        >
          <img
            :src="carImageSrc"
            alt="Volvo EX30 Plus Extended Range Vapour Grey"
            loading="lazy"
            class="w-full h-auto object-cover block scale-[1.03]"
            style="mask-image: radial-gradient(ellipse 90% 85% at 50% 52%, black 64%, transparent 100%); -webkit-mask-image: radial-gradient(ellipse 90% 85% at 50% 52%, black 64%, transparent 100%);"
          />
          <div
            v-if="evData.isCharging"
            class="pointer-events-none absolute inset-x-10 bottom-1.5 h-2.5 rounded-full bg-emerald-400/45 blur-md animate-pulse"
          ></div>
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
              :stroke="evData.isCharging ? '#10b981' : '#22d3ee'"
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
          class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-semibold border"
          :class="evData.isCharging
            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
            : (evData.cablePlugged ? 'bg-sky-500/15 text-sky-300 border-sky-500/35' : 'bg-slate-900/90 text-slate-400 border-slate-700/70')"
        >
          {{ evData.isCharging ? `⚡ ${evData.powerKw} kW in carica` : (evData.cablePlugged ? '🔌 Cavo collegato' : 'Pronta in box') }}
        </span>
      </div>
    </div>
  </div>

  <!-- MODALITA' COMPATTA HOME BENTO -->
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
            :stroke="evData.isCharging ? '#10b981' : '#22d3ee'"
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

    <!-- Corpo: Telemetria a sinistra + Showroom SVG 3/4 a destra -->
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
          class="relative w-full max-w-[260px] rounded-xl overflow-hidden"
          :class="evData.isCharging ? 'ring-1 ring-emerald-500/30 shadow-[0_8px_24px_rgba(16,185,129,0.22)]' : ''"
        >
          <img
            :src="carImageSrc"
            alt="Volvo EX30 Plus Extended Range Vapour Grey"
            loading="lazy"
            class="w-full h-auto object-cover block scale-[1.04]"
            style="mask-image: radial-gradient(ellipse 88% 84% at 50% 52%, black 62%, transparent 100%); -webkit-mask-image: radial-gradient(ellipse 88% 84% at 50% 52%, black 62%, transparent 100%);"
          />
          <div
            v-if="evData.isCharging"
            class="pointer-events-none absolute inset-x-6 bottom-1 h-2 rounded-full bg-emerald-400/40 blur-md animate-pulse"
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
