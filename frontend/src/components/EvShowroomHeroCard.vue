<script setup>
import { computed, ref } from 'vue';
import { useFloorplanStore } from '../stores/floorplanStore';
import { useMobilityStore } from '../stores/mobilityStore';

const props = defineProps({
  variant: { type: String, default: 'bento' }
});

const CAR_IMAGES = {
  parked: '/assets/volvo-ex30-plus-vapour-grey.jpg?v=351',
  charging: '/assets/volvo-ex30-charging.jpg?v=351',
  plugged: '/assets/volvo-ex30-charging.jpg?v=351',
  driving: '/assets/volvo-ex30-driving.jpg?v=351'
};

// Coordinate pixel-perfect su viewBox="0 0 720 405"
const REAL_CHARGE_CABLE_PATH = 'M 0 360 C 120 356, 210 354, 265 349 C 309 345, 331 324, 344 268 C 353 232, 360 205, 379 194';
const CHARGE_PORT = { cx: 401, cy: 182, r: 12 };
const DRIVING_WHEELS = [
  { id: 'rear', cx: 202, cy: 275, r: 31.5 },
  { id: 'front', cx: 517, cy: 275, r: 31.5 }
];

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
  const targetPct = v.targetBatteryChargeLevel ?? null;
  const rangeKm = evPin.rangeKm ?? v.electricRangeKm ?? v.rangeKm ?? null;
  const odometerKm = evPin.odometerKm ?? v.odometerKm ?? null;
  const avgConsumption = v.avgConsumptionKwh100 ?? null;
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
    targetPct,
    rangeKm,
    odometerKm,
    avgConsumption,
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

const gaugeChip = computed(() => {
  if (displayState.value === 'charging') {
    return {
      text: evData.value.powerKw > 0 ? `⚡ ${evData.value.powerKw} kW live` : '⚡ Ricarica attiva',
      cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
    };
  }
  if (evData.value.targetPct != null) {
    return {
      text: `Target ${evData.value.targetPct}%`,
      cls: 'bg-slate-900/90 text-amber-300 border-amber-500/30'
    };
  }
  return {
    text: evData.value.rangeKm != null ? `${evData.value.rangeKm} km` : 'Standby',
    cls: 'bg-slate-900/90 text-slate-300 border-slate-700/70'
  };
});

const showroomFrameClass = computed(() => {
  const st = displayState.value;
  if (st === 'charging') return 'shadow-[0_14px_38px_rgba(16,185,129,0.26)]';
  if (st === 'plugged') return 'shadow-[0_12px_30px_rgba(34,211,238,0.18)]';
  if (st === 'driving') return 'shadow-[0_14px_38px_rgba(99,102,241,0.24)]';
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

const maskStyle = 'mask-image: radial-gradient(ellipse 92% 88% at 50% 52%, black 66%, transparent 100%); -webkit-mask-image: radial-gradient(ellipse 92% 88% at 50% 52%, black 66%, transparent 100%);';
const compactMaskStyle = 'mask-image: radial-gradient(ellipse 90% 86% at 50% 52%, black 64%, transparent 100%); -webkit-mask-image: radial-gradient(ellipse 90% 86% at 50% 52%, black 64%, transparent 100%);';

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
  <!-- MODALITA' COCKPIT UNIFICATO WIDESCREEN (Stato & Diagnostica) -->
  <div
    v-if="isMobility"
    class="rounded-3xl bg-gradient-to-br from-[#0b1120] via-[#0c1428] to-[#090f1d] border border-slate-800/90 shadow-2xl p-5 md:p-6 relative overflow-hidden space-y-5"
  >
    <div
      class="absolute -right-16 -top-16 w-72 h-72 rounded-full blur-3xl pointer-events-none transition-colors duration-700"
      :class="displayState === 'driving' ? 'bg-indigo-500/12' : 'bg-cyan-500/6'"
    ></div>
    <div
      class="absolute left-1/3 -bottom-20 w-80 h-48 rounded-full blur-3xl pointer-events-none transition-colors duration-700"
      :class="displayState === 'charging' ? 'bg-emerald-500/12' : (displayState === 'driving' ? 'bg-cyan-500/8' : 'bg-emerald-500/4')"
    ></div>

    <!-- Header Unificato -->
    <div class="flex flex-wrap items-center justify-between gap-3 relative z-10">
      <div class="flex flex-wrap items-center gap-2.5">
        <div>
          <div class="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-400">GARAGE · ELECTRIC</div>
          <div class="flex flex-wrap items-center gap-2 mt-0.5">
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
          <div class="text-xs text-slate-400 mt-0.5">Plus Extended Range · Vapour Grey</div>
        </div>
      </div>

      <div v-if="$slots['header-meta']" class="flex flex-wrap items-center justify-end gap-2">
        <slot name="header-meta" />
      </div>
    </div>

    <!-- Corpo Principale 3 Colonne -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center relative z-10">
      <!-- Colonna Sinistra: KPI 2x2 Puliti -->
      <div class="lg:col-span-3 grid grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-2.5">
        <div v-if="volvoOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2.5">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Autonomia</div>
          <div class="text-base font-black font-mono text-white">
            {{ evData.rangeKm != null ? `${evData.rangeKm} km` : '--' }}
          </div>
        </div>
        <div v-if="volvoOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2.5">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Odometro</div>
          <div class="text-sm font-bold font-mono text-slate-200">
            {{ evData.odometerKm != null ? `${Number(evData.odometerKm).toLocaleString('it-IT')} km` : '--' }}
          </div>
        </div>
        <div v-if="volvoOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2.5">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Consumo</div>
          <div class="text-sm font-bold font-mono text-sky-300">
            {{ evData.avgConsumption != null ? `${evData.avgConsumption}` : '--' }}
            <span v-if="evData.avgConsumption != null" class="text-[10px] font-normal text-slate-400">kWh/100</span>
          </div>
        </div>
        <div v-if="wallboxOn" class="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3 py-2.5">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Wallbox ABB</div>
          <div class="text-sm font-bold font-mono text-emerald-300">
            {{ evData.isCharging ? `${evData.powerKw} kW · ${evData.maxAmps} A` : `${evData.maxAmps} A max` }}
          </div>
        </div>
      </div>

      <!-- Colonna Centrale: Palco Showroom Auto Protagonista + Switcher -->
      <div class="lg:col-span-6 flex flex-col items-center justify-center gap-3">
        <div
          class="relative w-full max-w-[540px] aspect-[16/9] rounded-2xl overflow-hidden transition-shadow duration-500"
          :class="showroomFrameClass"
        >
          <Transition name="ex30-fade" mode="out-in">
            <div
              :key="displayState"
              class="relative w-full h-full scale-[1.03]"
              :class="displayState === 'driving' ? 'ex30-stage-drive' : ''"
              :style="maskStyle"
            >
              <!-- Foto base -->
              <img
                :src="activeCarImageSrc"
                :alt="activeCarAlt"
                loading="lazy"
                class="w-full h-full object-cover block"
                :class="displayState === 'driving' ? 'ex30-drive-bounce' : ''"
              />

              <!-- Overlay 1:1 Ricarica / Cavo collegato (tracciato sul cavo nero REALE) -->
              <svg
                v-if="displayState === 'charging' || displayState === 'plugged'"
                viewBox="0 0 720 405"
                class="pointer-events-none absolute inset-0 w-full h-full"
                aria-hidden="true"
              >
                <defs>
                  <radialGradient id="ex30PortGlowGrad" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#34d399" stop-opacity="0.95" />
                    <stop offset="45%" stop-color="#10b981" stop-opacity="0.45" />
                    <stop offset="100%" stop-color="#10b981" stop-opacity="0" />
                  </radialGradient>
                  <radialGradient id="ex30PlugGlowGrad" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.7" />
                    <stop offset="100%" stop-color="#22d3ee" stop-opacity="0" />
                  </radialGradient>
                  <filter id="ex30GlowFilter" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="2.8" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                <!-- Sottile scia di base sul cavo reale -->
                <path
                  :d="REAL_CHARGE_CABLE_PATH"
                  fill="none"
                  :stroke="displayState === 'charging' ? '#10b981' : '#22d3ee'"
                  :stroke-width="displayState === 'charging' ? 4.2 : 2.6"
                  :stroke-opacity="displayState === 'charging' ? 0.36 : 0.25"
                  stroke-linecap="round"
                />

                <!-- Impulsi energia animati che scorrono DAL BORDO SX ALLO SPORTELLO POSTERIORE SX -->
                <template v-if="displayState === 'charging'">
                  <path
                    :d="REAL_CHARGE_CABLE_PATH"
                    fill="none"
                    stroke="#6ee7b7"
                    stroke-width="3.2"
                    stroke-linecap="round"
                    stroke-dasharray="28 52"
                    filter="url(#ex30GlowFilter)"
                    class="ex30-cable-flow"
                  />
                  <path
                    :d="REAL_CHARGE_CABLE_PATH"
                    fill="none"
                    stroke="#ecfdf5"
                    stroke-width="1.6"
                    stroke-linecap="round"
                    stroke-dasharray="10 70"
                    class="ex30-cable-flow-fast"
                  />
                  <circle
                    :cx="CHARGE_PORT.cx"
                    :cy="CHARGE_PORT.cy"
                    :r="CHARGE_PORT.r * 2.1"
                    fill="url(#ex30PortGlowGrad)"
                    class="ex30-port-pulse"
                  />
                  <circle
                    :cx="CHARGE_PORT.cx"
                    :cy="CHARGE_PORT.cy"
                    :r="CHARGE_PORT.r"
                    fill="none"
                    stroke="#6ee7b7"
                    stroke-width="2"
                    class="ex30-port-pulse"
                  />
                </template>
                <template v-else>
                  <circle
                    :cx="CHARGE_PORT.cx"
                    :cy="CHARGE_PORT.cy"
                    :r="CHARGE_PORT.r * 1.6"
                    fill="url(#ex30PlugGlowGrad)"
                  />
                </template>
              </svg>

              <!-- Overlay 1:1 In Viaggio 60fps: Ruote reali rotanti + strada + fari + scie -->
              <svg
                v-else-if="displayState === 'driving'"
                viewBox="0 0 720 405"
                class="pointer-events-none absolute inset-0 w-full h-full"
                aria-hidden="true"
              >
                <defs>
                  <clipPath
                    v-for="w in DRIVING_WHEELS"
                    :id="`ex30-clip-mob-${w.id}`"
                    :key="`clip-${w.id}`"
                  >
                    <circle :cx="w.cx" :cy="w.cy" :r="w.r" />
                  </clipPath>
                  <linearGradient id="ex30HeadlightBeam" x1="0%" y1="50%" x2="100%" y2="50%">
                    <stop offset="0%" stop-color="#f0f9ff" stop-opacity="0.58" />
                    <stop offset="35%" stop-color="#bae6fd" stop-opacity="0.24" />
                    <stop offset="100%" stop-color="#38bdf8" stop-opacity="0" />
                  </linearGradient>
                  <linearGradient id="ex30TaillightTrail" x1="100%" y1="50%" x2="0%" y2="50%">
                    <stop offset="0%" stop-color="#f43f5e" stop-opacity="0.55" />
                    <stop offset="100%" stop-color="#f43f5e" stop-opacity="0" />
                  </linearGradient>
                </defs>

                <!-- Fascio fari anteriore Martello di Thor -->
                <polygon
                  points="594,218 720,192 720,308 594,230"
                  fill="url(#ex30HeadlightBeam)"
                  class="ex30-beam-breath"
                />

                <!-- Scia rossa soffusa fanale posteriore -->
                <line
                  x1="132"
                  y1="200"
                  x2="0"
                  y2="200"
                  stroke="url(#ex30TaillightTrail)"
                  stroke-width="12"
                  stroke-linecap="round"
                  opacity="0.45"
                />

                <!-- Scie aerodinamiche continue verso sinistra -->
                <line x1="0" y1="112" x2="720" y2="112" stroke="#38bdf8" stroke-width="1.2" stroke-opacity="0.32" stroke-dasharray="48 132" class="ex30-wind-slow" />
                <line x1="0" y1="142" x2="720" y2="142" stroke="#818cf8" stroke-width="1.4" stroke-opacity="0.38" stroke-dasharray="64 116" class="ex30-wind-fast" />
                <line x1="0" y1="176" x2="140" y2="176" stroke="#22d3ee" stroke-width="1.3" stroke-opacity="0.42" stroke-dasharray="28 52" class="ex30-wind-fast" />

                <!-- Strada in scorrimento continuo da destra a sinistra -->
                <line x1="0" y1="316.5" x2="720" y2="316.5" stroke="#94a3b8" stroke-width="1.8" stroke-opacity="0.55" stroke-dasharray="56 64" class="ex30-road-fast" />
                <line x1="0" y1="322" x2="720" y2="322" stroke="#38bdf8" stroke-width="1" stroke-opacity="0.28" stroke-dasharray="32 88" class="ex30-road-slow" />

                <!-- Ruote fotografiche reali in rotazione oraria 60fps -->
                <g class="ex30-drive-bounce">
                  <g
                    v-for="w in DRIVING_WHEELS"
                    :key="`spin-mob-${w.id}`"
                    :transform="`translate(${w.cx}, ${w.cy})`"
                  >
                    <g class="ex30-wheel-spin">
                      <g :transform="`translate(${-w.cx}, ${-w.cy})`">
                        <image
                          :href="CAR_IMAGES.driving"
                          x="0"
                          y="0"
                          width="720"
                          height="405"
                          :clip-path="`url(#ex30-clip-mob-${w.id})`"
                        />
                      </g>
                    </g>
                    <!-- Leggero highlight di rotazione sul cerchio -->
                    <circle
                      :cx="0"
                      :cy="0"
                      :r="w.r - 1"
                      fill="none"
                      stroke="#cbd5e1"
                      stroke-width="1.2"
                      stroke-opacity="0.22"
                    />
                  </g>
                </g>
              </svg>

              <!-- Alone clima in sosta -->
              <div
                v-else-if="evData.isClimateOn"
                class="pointer-events-none absolute inset-x-16 bottom-3 h-3 rounded-full bg-sky-400/30 blur-md"
              ></div>
            </div>
          </Transition>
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
            class="px-3 py-1 rounded-full text-[10px] font-semibold transition-all cursor-pointer"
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

      <!-- Colonna Destra: Gauge Circolare XXL Batteria + Un Solo Chip -->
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
          :class="gaugeChip.cls"
        >
          {{ gaugeChip.text }}
        </span>
      </div>
    </div>

    <!-- Footer Integrato (Barra batteria, Dock comandi remoti, Feedback, OAuth) -->
    <div v-if="$slots.footer" class="relative z-10 pt-4 border-t border-slate-800/80 space-y-3">
      <slot name="footer" />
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

    <!-- Corpo: Telemetria a sinistra + Showroom 3/4 o Laterale 60fps a destra -->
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
            <div :key="displayState" class="relative w-full h-full scale-[1.04]" :style="compactMaskStyle">
              <img
                :src="activeCarImageSrc"
                :alt="activeCarAlt"
                loading="lazy"
                class="w-full h-full object-cover block"
                :class="displayState === 'driving' ? 'ex30-drive-bounce' : ''"
              />

              <!-- Overlay 1:1 Cavo Reale in Ricarica -->
              <svg
                v-if="displayState === 'charging' || displayState === 'plugged'"
                viewBox="0 0 720 405"
                class="pointer-events-none absolute inset-0 w-full h-full"
                aria-hidden="true"
              >
                <path
                  :d="REAL_CHARGE_CABLE_PATH"
                  fill="none"
                  :stroke="displayState === 'charging' ? '#10b981' : '#22d3ee'"
                  stroke-width="5"
                  stroke-opacity="0.35"
                  stroke-linecap="round"
                />
                <path
                  v-if="displayState === 'charging'"
                  :d="REAL_CHARGE_CABLE_PATH"
                  fill="none"
                  stroke="#6ee7b7"
                  stroke-width="4"
                  stroke-linecap="round"
                  stroke-dasharray="30 50"
                  class="ex30-cable-flow"
                />
              </svg>

              <!-- Overlay 1:1 Ruote 60fps in Viaggio -->
              <svg
                v-else-if="displayState === 'driving'"
                viewBox="0 0 720 405"
                class="pointer-events-none absolute inset-0 w-full h-full"
                aria-hidden="true"
              >
                <defs>
                  <clipPath
                    v-for="w in DRIVING_WHEELS"
                    :id="`ex30-clip-bento-${w.id}`"
                    :key="`clip-b-${w.id}`"
                  >
                    <circle :cx="w.cx" :cy="w.cy" :r="w.r" />
                  </clipPath>
                </defs>
                <line x1="0" y1="316.5" x2="720" y2="316.5" stroke="#94a3b8" stroke-width="2.2" stroke-opacity="0.55" stroke-dasharray="56 64" class="ex30-road-fast" />
                <g class="ex30-drive-bounce">
                  <g
                    v-for="w in DRIVING_WHEELS"
                    :key="`spin-bento-${w.id}`"
                    :transform="`translate(${w.cx}, ${w.cy})`"
                  >
                    <g class="ex30-wheel-spin">
                      <g :transform="`translate(${-w.cx}, ${-w.cy})`">
                        <image
                          :href="CAR_IMAGES.driving"
                          x="0"
                          y="0"
                          width="720"
                          height="405"
                          :clip-path="`url(#ex30-clip-bento-${w.id})`"
                        />
                      </g>
                    </g>
                  </g>
                </g>
              </svg>
            </div>
          </Transition>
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

/* Flusso energia sul cavo reale (da bordo sinistro -> sportello posteriore SX) */
@keyframes ex30CableFlow {
  0% { stroke-dashoffset: 80; }
  100% { stroke-dashoffset: 0; }
}

@keyframes ex30PortPulse {
  0%, 100% { opacity: 0.48; }
  50% { opacity: 1; }
}

/* Ruote fotografiche reali in rotazione oraria 60fps */
@keyframes ex30WheelSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* Strada & vento che scorrono verso sinistra (marcia verso destra) */
@keyframes ex30RoadScroll {
  0% { stroke-dashoffset: 0; }
  100% { stroke-dashoffset: 120; }
}

@keyframes ex30WindScroll {
  0% { stroke-dashoffset: 0; }
  100% { stroke-dashoffset: 180; }
}

@keyframes ex30DriveBounce {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-1.2px); }
}

@keyframes ex30BeamBreath {
  0%, 100% { opacity: 0.72; }
  50% { opacity: 0.96; }
}

.ex30-cable-flow {
  animation: ex30CableFlow 1.25s linear infinite;
}

.ex30-cable-flow-fast {
  animation: ex30CableFlow 0.85s linear infinite;
}

.ex30-port-pulse {
  animation: ex30PortPulse 1.9s ease-in-out infinite;
}

.ex30-wheel-spin {
  animation: ex30WheelSpin 0.42s linear infinite;
  transform-box: view-box;
  transform-origin: 0px 0px;
}

.ex30-road-fast {
  animation: ex30RoadScroll 0.34s linear infinite;
}

.ex30-road-slow {
  animation: ex30RoadScroll 0.56s linear infinite;
}

.ex30-wind-fast {
  animation: ex30WindScroll 0.7s linear infinite;
}

.ex30-wind-slow {
  animation: ex30WindScroll 1.25s linear infinite;
}

.ex30-drive-bounce {
  animation: ex30DriveBounce 0.48s ease-in-out infinite;
}

.ex30-beam-breath {
  animation: ex30BeamBreath 2.2s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .ex30-fade-enter-active,
  .ex30-fade-leave-active {
    transition: none;
  }
  .ex30-cable-flow,
  .ex30-cable-flow-fast,
  .ex30-port-pulse,
  .ex30-wheel-spin,
  .ex30-road-fast,
  .ex30-road-slow,
  .ex30-wind-fast,
  .ex30-wind-slow,
  .ex30-drive-bounce,
  .ex30-beam-breath {
    animation: none;
  }
}
</style>
