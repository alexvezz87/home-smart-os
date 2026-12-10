<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { INTERACTIVE_ROOMS, isPinActive, useFloorplanStore } from '../stores/floorplanStore';
import { useEnergyStore } from '../stores/energyStore';
import { useHomeStore } from '../stores/homeStore';
import { useCalendarStore } from '../stores/calendarStore';
import { useNotificationsStore } from '../stores/notificationsStore';
import { filterAdminSearchCatalog } from '../constants/adminSearchCatalog';
import Floorplan3DView from './Floorplan3DView.vue';
import EvShowroomHeroCard from '../components/EvShowroomHeroCard.vue';

const floorplanStore = useFloorplanStore();
const energyStore = useEnergyStore();
const homeStore = useHomeStore();
const calendarStore = useCalendarStore();
const notificationsStore = useNotificationsStore();

const searchInputRef = ref(null);
const universalQuery = ref('');
const searchOpen = ref(false);
const showAllRooms = ref(false);
const selectedCamIdx = ref(0);
const selectedClimateRoom = ref('Salone');
const busyScene = ref(null);
const busyRoomToggle = ref(null);
const busyCamPrivacy = ref(false);

const isModOn = (id) => {
  void floorplanStore.homeReactiveTick;
  return (typeof window !== 'undefined' && typeof window.isModuleEnabled === 'function')
    ? window.isModuleEnabled(id)
    : true;
};

const homeSnap = computed(() => {
  void floorplanStore.homeReactiveTick;
  return (typeof window !== 'undefined' && window.homeData) || {};
});

const greetingText = computed(() => {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return 'Buongiorno 👋';
  if (h >= 12 && h < 18) return 'Buon pomeriggio 👋';
  return 'Buonasera 👋';
});

const activeDevicesCount = computed(() => floorplanStore.pins.filter((p) => isPinActive(p)).length);

// Universal Search (Ctrl+K)
const searchResults = computed(() => {
  const q = String(universalQuery.value || '').trim().toLowerCase();
  if (!q) return { rooms: [], pins: [], admin: [] };
  const rooms = INTERACTIVE_ROOMS
    .filter((r) => r.id !== 'Box Auto' || isModOn('volvo_ev') || isModOn('abb_wallbox'))
    .filter((r) => `${r.id} ${r.shortLabel} ${r.subLabel}`.toLowerCase().includes(q))
    .slice(0, 4);
  const pins = floorplanStore.pins
    .filter((p) => `${p.name || ''} ${p.room || ''} ${p.category || ''}`.toLowerCase().includes(q))
    .slice(0, 6);
  const admin = filterAdminSearchCatalog(q).slice(0, 5);
  return { rooms, pins, admin };
});

function pickRoomSearch(roomId) {
  searchOpen.value = false;
  universalQuery.value = '';
  floorplanStore.openRoomFromBento(roomId);
}

function pickPinSearch(pinNum) {
  searchOpen.value = false;
  universalQuery.value = '';
  floorplanStore.handlePinClick(pinNum);
}

function pickAdminSearch(itemId) {
  searchOpen.value = false;
  universalQuery.value = '';
  window.switchArea?.('admin');
  setTimeout(() => window.adminManager?.jumpToAdminOption?.(itemId), 80);
}

// Top KPIs
const indoorTempAvg = computed(() => {
  const valves = floorplanStore.pins.filter((p) => p.category === 'valve' && p.temperature != null);
  if (valves.length > 0) {
    const sum = valves.reduce((acc, v) => acc + Number(v.temperature), 0);
    return (sum / valves.length).toFixed(1);
  }
  const t = homeSnap.value?.stats?.temperature;
  return t != null ? Number(t).toFixed(1) : '--';
});

const boilerFlame = computed(() => Boolean(homeSnap.value?.evClimate?.bosch?.flameActive));

const outdoorWeather = computed(() => {
  const w = homeSnap.value?.weather || homeSnap.value?.metrics?.weatherSummary || {};
  const temp = w.outdoorTemp ?? homeSnap.value?.evClimate?.bosch?.outdoorTemp ?? null;
  const code = Number(w.weatherCode ?? -1);
  let icon = 'fa-cloud-sun';
  let desc = 'Variabile';
  if (code === 0) { icon = 'fa-sun'; desc = 'Sereno'; }
  else if (code >= 1 && code <= 3) { icon = 'fa-cloud-sun'; desc = 'Parz. nuvoloso'; }
  else if (code >= 51 && code <= 67) { icon = 'fa-cloud-rain'; desc = 'Pioggia'; }
  else if (code >= 71 && code <= 77) { icon = 'fa-snowflake'; desc = 'Neve'; }
  else if (code >= 95) { icon = 'fa-cloud-bolt'; desc = 'Temporale'; }
  return { temp: temp != null ? Number(temp).toFixed(1) : '--', icon, desc };
});

const energyKpi = computed(() => {
  const mg = homeSnap.value?.energySummary?.meterGuard || {};
  const watts = Math.round(Number(mg.currentW ?? homeSnap.value?.energySummary?.totalPowerW ?? 0));
  const tariff = homeSnap.value?.energySummary?.tariff?.band || energyStore.tariff?.band || 'F2';
  const delta = energyStore.unifiedOverview?.totals?.deltaPercent;
  return { watts, tariff, delta };
});

const dysonKpi = computed(() => {
  const p = floorplanStore.pins.find((x) => x.isDyson || x.pin === 13);
  if (!p) return null;
  return {
    pin: p.pin,
    isOn: Boolean(p.isOn),
    label: p.airQualityLabel || (p.isOn ? 'Attivo' : 'Standby'),
    temp: p.temperatureC ?? null
  };
});

const healthKpi = computed(() => {
  const list = homeStore.servicesList || [];
  const ok = list.filter((s) => s.status === 'operational').length;
  return { ok, total: list.length };
});

// Rooms Quick List
const quickRooms = computed(() => {
  const visible = INTERACTIVE_ROOMS.filter(
    (r) => r.id !== 'Box Auto' || isModOn('volvo_ev') || isModOn('abb_wallbox')
  );
  const sliced = showAllRooms.value ? visible : visible.slice(0, 5);
  return sliced.map((r) => {
    const rPins = floorplanStore.pins.filter((p) => p.room === r.id);
    const lights = rPins.filter((p) => p.category === 'light' || p.category === 'chandelier');
    const activeLights = lights.filter((p) => p.isOn).length;
    return {
      ...r,
      totalLights: lights.length,
      activeLights,
      hasActiveLights: activeLights > 0,
      pinsCount: rPins.length
    };
  });
});

async function toggleRoomLights(room) {
  if (busyRoomToggle.value) return;
  busyRoomToggle.value = room.id;
  try {
    const res = await fetch(`/api/room/${encodeURIComponent(room.id)}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: !room.hasActiveLights })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    window.showToast?.(`${room.shortLabel}: luci ${room.hasActiveLights ? 'spente' : 'accese'}`, 'success');
    await window.loadDashboard?.();
  } catch (e) {
    window.showToast?.('Errore comando stanza: ' + e.message, 'error');
  } finally {
    busyRoomToggle.value = null;
  }
}

// Quick Scenarios (2x2)
const quickScenarios = computed(() => {
  const list = [];
  if (isModOn('hue_lights') || isModOn('cinema_media')) {
    list.push({ id: 'cinema_tv', label: 'Cinema TV', icon: '🎬', endpoint: '/api/spatial/micro-zone', body: { zoneId: 'cinema_tv' } });
  }
  if (isModOn('bosch_climate')) {
    list.push({ id: 'comfort_boost', label: 'Comfort +1°C', icon: '🔥', endpoint: '/api/assistant/comfort-boost', body: { intent: 'cold' } });
  }
  if (isModOn('hue_lights')) {
    list.push({ id: 'all_off', label: 'Spegni Luci', icon: '🌙', endpoint: '/api/all-off', body: {} });
    list.push({ id: 'salone_relax', label: 'Relax Salone', icon: '✨', endpoint: '/api/spatial/micro-zone', body: { zoneId: 'salone_relax' } });
  }
  return list;
});

async function runScenario(sc) {
  if (busyScene.value) return;
  busyScene.value = sc.id;
  try {
    const res = await fetch(sc.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sc.body)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    window.showToast?.(`${sc.icon} ${sc.label} attivato!`, 'success');
    await window.loadDashboard?.();
  } catch (e) {
    window.showToast?.(`Errore ${sc.label}: ${e.message}`, 'error');
  } finally {
    busyScene.value = null;
  }
}

// Camera Live Card
const camerasList = computed(() => {
  const cams = homeSnap.value?.security?.cameras || [];
  return cams.map((c) => ({
    id: c.id || c.cameraId || 'salone',
    name: c.name || 'Telecamera',
    privacyMode: Boolean(c.privacyMode)
  }));
});

const activeCam = computed(() => camerasList.value[selectedCamIdx.value] || camerasList.value[0] || null);

async function toggleCamPrivacy() {
  if (!activeCam.value || busyCamPrivacy.value) return;
  busyCamPrivacy.value = true;
  try {
    const nextPriv = !activeCam.value.privacyMode;
    const res = await fetch(`/api/camera/${encodeURIComponent(activeCam.value.id)}/privacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: nextPriv })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    window.showToast?.(`${activeCam.value.name}: Privacy ${nextPriv ? 'ATTIVA' : 'DISATTIVATA'}`, 'success');
    await window.loadDashboard?.();
  } catch (e) {
    window.showToast?.('Errore privacy camera: ' + e.message, 'error');
  } finally {
    busyCamPrivacy.value = false;
  }
}

// Energy Overview SVG Curve
const energyCurve = computed(() => {
  const ov = energyStore.unifiedOverview || {};
  const series = Array.isArray(ov.series) ? ov.series : [];
  const todayEur = ov.totals?.totalEur != null ? Number(ov.totals.totalEur).toFixed(2) : '--';
  const todayKwh = ov.totals?.electricityKwh != null ? Number(ov.totals.electricityKwh).toFixed(1) : '--';
  const vals = series.map((s) => Number(s.totalEur ?? s.electricityEur ?? s.value ?? 0));
  if (vals.length < 2) {
    return { path: 'M 0 46 Q 60 36 120 40 T 240 28', area: 'M 0 46 Q 60 36 120 40 T 240 28 L 240 60 L 0 60 Z', todayEur, todayKwh };
  }
  const max = Math.max(0.1, ...vals);
  const w = 240;
  const h = 52;
  const pts = vals.map((v, i) => [
    +(i * (w / (vals.length - 1))).toFixed(1),
    +(h - (v / max) * (h - 10) - 4).toFixed(1)
  ]);
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const cx = +((pts[i - 1][0] + pts[i][0]) / 2).toFixed(1);
    d += ` Q ${cx} ${pts[i - 1][1]} ${pts[i][0]} ${pts[i][1]}`;
  }
  return {
    path: d,
    area: `${d} L ${w} 60 L 0 60 Z`,
    todayEur,
    todayKwh
  };
});

// Circular Climate Dial
const valvePins = computed(() => floorplanStore.pins.filter((p) => p.category === 'valve'));
const activeValve = computed(() => (
  valvePins.value.find((p) => p.room === selectedClimateRoom.value) || valvePins.value[0] || null
));
const activeHaier = computed(() => (
  floorplanStore.pins.find((p) => p.isHaierAc && p.room === selectedClimateRoom.value) || null
));

const climateCircumference = 2 * Math.PI * 44;
const climateDashOffset = computed(() => {
  const sp = Number(activeValve.value?.setpoint ?? 20);
  const ratio = Math.max(0, Math.min(1, (sp - 12) / 14));
  return +(climateCircumference * (1 - ratio)).toFixed(2);
});

function stepValve(delta) {
  if (!activeValve.value) return;
  window.adjustValveSetpoint?.(activeValve.value.pin, delta);
}

// Security, Presence & ThinQ
const presenceState = computed(() => {
  const pr = homeSnap.value?.presence || {};
  const activeTrustedGuestNames = Array.isArray(pr.activeTrustedGuestNames) ? pr.activeTrustedGuestNames : [];
  const familyMembers = Array.isArray(pr.familyMembers) ? pr.familyMembers : [];
  return {
    alex: Boolean(pr.alexHome ?? pr.alex?.home ?? pr.alex?.status === 'home'),
    cinzia: Boolean(pr.cinziaHome ?? pr.cinzia?.home ?? pr.cinzia?.status === 'home'),
    trustedGuest: Boolean(homeSnap.value?.security?.trustedGuest?.active || pr.anyTrustedGuestHome),
    activeTrustedGuestNames,
    familyMembers
  };
});

const thinqAppliances = computed(() => (
  floorplanStore.pins.filter((p) => p.category === 'appliance' && p.thinqRole)
));

// Footer Tip & Next Event
const energyTip = computed(() => (
  energyStore.tariff?.advice || homeSnap.value?.energySummary?.tariff?.advice || 'Monitoraggio carichi attivo su 3 kW'
));

const nextCalendarItem = computed(() => {
  const items = calendarStore.allItems || [];
  if (items.length > 0) return items[0];
  const feed = notificationsStore.feedData?.items || [];
  return feed.find((n) => !n.read) || null;
});

function openFurniture2D() {
  floorplanStore.setViewMode('2d');
  setTimeout(() => window.dragEditor?.openFurnitureEditor?.(), 60);
}

function goToArea(area) {
  if (typeof window !== 'undefined') window.switchArea?.(area);
}

function openCameraMaxi(camId) {
  if (typeof window !== 'undefined' && camId) window.cameraTheater?.open?.(camId);
}

function openAiChat() {
  if (typeof window !== 'undefined') window.toggleAiPopover?.(true);
}

function handleGlobalKeydown(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    searchOpen.value = true;
    setTimeout(() => searchInputRef.value?.focus(), 20);
  } else if (e.key === 'Escape' && searchOpen.value) {
    searchOpen.value = false;
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
  if (!energyStore.unifiedOverview) {
    energyStore.loadUnifiedOverview?.().catch(() => {});
  }
  if (!calendarStore.overview) {
    calendarStore.loadOverview?.().catch(() => {});
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
});
</script>

<template>
  <div class="w-full space-y-3.5 pb-4">
    <!-- RIGA 1: Saluto & Ricerca Universale -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
      <div>
        <h1 class="text-xl sm:text-2xl font-black tracking-tight text-white">{{ greetingText }}</h1>
        <p class="text-xs text-slate-400">
          Tutto regolare in Casetta · <span class="text-cyan-300 font-semibold">{{ activeDevicesCount }} dispositivi attivi</span>
        </p>
      </div>

      <div class="relative w-full md:w-[420px]">
        <div class="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-[#0b1120]/95 border border-slate-800/90 focus-within:border-cyan-500/60 shadow-lg transition-colors">
          <i class="fa-solid fa-magnifying-glass text-xs text-slate-400"></i>
          <input
            ref="searchInputRef"
            v-model="universalQuery"
            type="text"
            placeholder="Cerca stanze, dispositivi o impostazioni... (Ctrl+K)"
            @focus="searchOpen = true"
            class="flex-1 bg-transparent text-xs text-white placeholder-slate-500 outline-none"
          />
          <kbd class="hidden sm:inline-block px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] text-slate-400 font-mono">Ctrl+K</kbd>
        </div>

        <!-- Popover Risultati Ricerca Universale -->
        <div
          v-if="searchOpen && universalQuery.trim().length > 0"
          class="absolute left-0 right-0 mt-1.5 p-2.5 rounded-2xl bg-slate-950/95 backdrop-blur-xl border border-slate-700/80 shadow-2xl z-40 max-h-80 overflow-y-auto space-y-2.5"
        >
          <div v-if="searchResults.rooms.length">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-2 mb-1">Stanze</div>
            <button
              v-for="r in searchResults.rooms"
              :key="r.id"
              type="button"
              @click="pickRoomSearch(r.id)"
              class="w-full px-2.5 py-1.5 rounded-xl hover:bg-slate-800/80 text-left flex items-center justify-between text-xs text-slate-200"
            >
              <span><i class="fa-solid mr-2 text-cyan-400" :class="r.icon"></i>{{ r.id }}</span>
              <span class="text-[10px] text-slate-400">Apri 3D ›</span>
            </button>
          </div>
          <div v-if="searchResults.pins.length">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-2 mb-1">Dispositivi</div>
            <button
              v-for="p in searchResults.pins"
              :key="p.pin"
              type="button"
              @click="pickPinSearch(p.pin)"
              class="w-full px-2.5 py-1.5 rounded-xl hover:bg-slate-800/80 text-left flex items-center justify-between text-xs text-slate-200"
            >
              <span class="truncate">#{{ p.pin }} {{ p.name }}</span>
              <span class="text-[10px] text-slate-400 shrink-0 ml-2">{{ p.room }}</span>
            </button>
          </div>
          <div v-if="searchResults.admin.length">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-2 mb-1">Impostazioni Admin</div>
            <button
              v-for="a in searchResults.admin"
              :key="a.id"
              type="button"
              @click="pickAdminSearch(a.id)"
              class="w-full px-2.5 py-1.5 rounded-xl hover:bg-slate-800/80 text-left flex items-center justify-between text-xs text-slate-200"
            >
              <span class="truncate"><i class="fa-solid mr-2 text-amber-400" :class="a.icon"></i>{{ a.title }}</span>
              <span class="text-[10px] text-slate-400 shrink-0 ml-2">{{ a.tabLabel }}</span>
            </button>
          </div>
          <div
            v-if="!searchResults.rooms.length && !searchResults.pins.length && !searchResults.admin.length"
            class="text-xs text-slate-400 text-center py-3"
          >
            Nessun risultato per "{{ universalQuery }}"
          </div>
        </div>
      </div>
    </div>

    <!-- RIGA 2: Top KPI Strip (Module-Aware #244) -->
    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
      <div v-if="isModOn('bosch_climate')" class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 px-3.5 py-2.5 shadow-xl flex items-center justify-between">
        <div>
          <div class="text-[10px] text-slate-400 uppercase font-bold">Temp. Interna</div>
          <div class="text-base font-black font-mono text-white">{{ indoorTempAvg }}°C</div>
        </div>
        <i class="fa-solid fa-temperature-half text-lg" :class="boilerFlame ? 'text-orange-400' : 'text-sky-400'"></i>
      </div>

      <div class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 px-3.5 py-2.5 shadow-xl flex items-center justify-between">
        <div>
          <div class="text-[10px] text-slate-400 uppercase font-bold">Esterno · {{ outdoorWeather.desc }}</div>
          <div class="text-base font-black font-mono text-white">{{ outdoorWeather.temp }}°C</div>
        </div>
        <i class="fa-solid text-lg text-amber-300" :class="outdoorWeather.icon"></i>
      </div>

      <button
        v-if="isModOn('meross_plugs')"
        type="button"
        @click="goToArea('energy')"
        class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 hover:border-amber-500/40 px-3.5 py-2.5 shadow-xl flex items-center justify-between text-left transition-colors"
      >
        <div>
          <div class="text-[10px] text-slate-400 uppercase font-bold">Carico · {{ energyKpi.tariff }}</div>
          <div class="text-base font-black font-mono text-amber-300">{{ energyKpi.watts }} W</div>
        </div>
        <i class="fa-solid fa-bolt text-lg text-amber-400"></i>
      </button>

      <button
        v-if="isModOn('dyson') && dysonKpi"
        type="button"
        @click="floorplanStore.handlePinClick(dysonKpi.pin)"
        class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 hover:border-emerald-500/40 px-3.5 py-2.5 shadow-xl flex items-center justify-between text-left transition-colors"
      >
        <div>
          <div class="text-[10px] text-slate-400 uppercase font-bold">Aria &amp; Comfort</div>
          <div class="text-sm font-black text-emerald-300 truncate">{{ dysonKpi.label }}</div>
        </div>
        <i class="fa-solid fa-fan text-lg text-emerald-400"></i>
      </button>

      <button
        type="button"
        @click="goToArea('status')"
        class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 hover:border-cyan-500/40 px-3.5 py-2.5 shadow-xl flex items-center justify-between text-left transition-colors"
      >
        <div>
          <div class="text-[10px] text-slate-400 uppercase font-bold">Salute Sistema</div>
          <div class="text-base font-black font-mono text-cyan-300">{{ healthKpi.ok }}/{{ healthKpi.total || '--' }} OK</div>
        </div>
        <i class="fa-solid fa-heart-pulse text-lg text-cyan-400"></i>
      </button>
    </div>

    <!-- RIGA 3: Hero Centrale 3D + Colonna Rapida 1-Tap -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
      <!-- Hero Centrale 3D -->
      <div class="lg:col-span-7 xl:col-span-8 rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl p-3 flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="text-xs font-extrabold tracking-wide text-white">Casetta · Digital Twin 3D</span>
            <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
              ● {{ activeDevicesCount }} Attivi
            </span>
          </div>
          <div class="flex items-center gap-1">
            <button type="button" @click="floorplanStore.setViewMode('3d')" class="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-cyan-300 border border-slate-700/70">🏠 3D Full</button>
            <button type="button" @click="floorplanStore.setViewMode('2d')" class="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-slate-300 border border-slate-700/70">📐 Piantina 2D</button>
            <button type="button" @click="openFurniture2D" class="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-amber-300 border border-slate-700/70">✏️ Arredi</button>
            <button type="button" @click="floorplanStore.setViewMode('3d')" class="w-7 h-7 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700/70 flex items-center justify-center text-xs" title="Espandi 3D">⤢</button>
          </div>
        </div>
        <div class="h-[300px] sm:h-[390px] xl:h-[430px] rounded-2xl overflow-hidden border border-slate-800/70">
          <Floorplan3DView :embed-mode="true" />
        </div>
      </div>

      <!-- Colonna Destra 1-Tap -->
      <div class="lg:col-span-5 xl:col-span-4 flex flex-col gap-3">
        <!-- Card Stanze -->
        <div v-if="isModOn('hue_lights') || isModOn('meross_plugs')" class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl p-3.5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold uppercase tracking-wider text-slate-300">Stanze</span>
            <button type="button" @click="showAllRooms = !showAllRooms" class="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300">
              {{ showAllRooms ? 'Riduci' : 'Tutte' }}
            </button>
          </div>
          <div class="space-y-1.5 max-h-[210px] overflow-y-auto pr-0.5">
            <div
              v-for="r in quickRooms"
              :key="r.id"
              class="px-2.5 py-1.5 rounded-xl bg-slate-900/80 border border-slate-800/80 flex items-center justify-between gap-2"
            >
              <button type="button" @click="floorplanStore.openRoomFromBento(r.id)" class="flex items-center gap-2 min-w-0 text-left flex-1">
                <i class="fa-solid text-xs text-cyan-400" :class="r.icon"></i>
                <span class="text-xs font-semibold text-slate-200 truncate">{{ r.shortLabel }}</span>
                <span v-if="r.totalLights > 0" class="text-[10px] text-slate-400">💡{{ r.activeLights }}/{{ r.totalLights }}</span>
              </button>
              <button
                v-if="r.totalLights > 0 && isModOn('hue_lights')"
                type="button"
                :disabled="busyRoomToggle === r.id"
                @click="toggleRoomLights(r)"
                class="w-10 h-5 rounded-full transition-colors relative shrink-0"
                :class="r.hasActiveLights ? 'bg-amber-500' : 'bg-slate-700'"
                :title="r.hasActiveLights ? 'Spegni luci stanza' : 'Accendi luci stanza'"
              >
                <span
                  class="block w-4 h-4 rounded-full bg-white shadow transform transition-transform"
                  :class="r.hasActiveLights ? 'translate-x-5' : 'translate-x-0.5'"
                ></span>
              </button>
            </div>
          </div>
        </div>

        <!-- Card Scenari Rapidi -->
        <div v-if="quickScenarios.length" class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl p-3.5 space-y-2">
          <div class="text-xs font-extrabold uppercase tracking-wider text-slate-300">Scenari Rapidi</div>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="sc in quickScenarios"
              :key="sc.id"
              type="button"
              :disabled="busyScene === sc.id"
              @click="runScenario(sc)"
              class="px-3 py-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/40 text-xs font-bold text-slate-200 flex items-center gap-2 transition-all active:scale-95"
            >
              <span>{{ sc.icon }}</span>
              <span class="truncate">{{ sc.label }}</span>
            </button>
          </div>
        </div>

        <!-- Card Camera Live -->
        <div v-if="isModOn('security_cameras') && activeCam" class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl p-3.5 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-xs font-extrabold uppercase tracking-wider text-slate-300">Camera Live</span>
              <span
                class="px-2 py-0.5 rounded-full text-[9.5px] font-bold border"
                :class="activeCam.privacyMode ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40'"
              >
                {{ activeCam.privacyMode ? '🔒 PRIVACY' : '● LIVE' }}
              </span>
            </div>
            <div class="flex items-center gap-1">
              <button
                v-for="(c, idx) in camerasList"
                :key="c.id"
                type="button"
                @click="selectedCamIdx = idx"
                class="px-2 py-0.5 rounded-lg text-[10px] font-semibold border"
                :class="idx === selectedCamIdx ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'bg-slate-900 border-slate-800 text-slate-400'"
              >
                {{ c.name.split(' ')[0] }}
              </button>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              :disabled="busyCamPrivacy"
              @click="toggleCamPrivacy"
              class="flex-1 py-2 px-2.5 rounded-xl text-[11px] font-semibold border transition-all"
              :class="activeCam.privacyMode ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-200' : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'"
            >
              {{ activeCam.privacyMode ? 'Disattiva Privacy' : 'Attiva Privacy' }}
            </button>
            <button
              type="button"
              @click="openCameraMaxi(activeCam.id)"
              class="flex-1 py-2 px-2.5 rounded-xl bg-purple-600/80 hover:bg-purple-500 text-white text-[11px] font-bold transition-all"
            >
              Maxi-Player WebRTC
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- RIGA 4: Fascia Inferiore a 4 Quadranti (Grid Dense Module-Aware) -->
    <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 grid-flow-dense">
      <!-- Card 1: Energy Overview -->
      <div
        v-if="isModOn('meross_plugs') || isModOn('bosch_climate')"
        class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl p-4 flex flex-col justify-between gap-3"
      >
        <div class="flex items-center justify-between">
          <div>
            <div class="text-[10px] font-bold uppercase tracking-wider text-amber-400">Energy Overview</div>
            <div class="text-lg font-black font-mono text-white">€ {{ energyCurve.todayEur }}</div>
            <div class="text-[10px] text-slate-400">{{ energyCurve.todayKwh }} kWh oggi</div>
          </div>
          <button type="button" @click="goToArea('energy')" class="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200">
            Dettagli →
          </button>
        </div>
        <svg viewBox="0 0 240 60" class="w-full h-16 overflow-visible">
          <defs>
            <linearGradient id="bentoEnergyGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.38" />
              <stop offset="100%" stop-color="#f59e0b" stop-opacity="0" />
            </linearGradient>
          </defs>
          <path :d="energyCurve.area" fill="url(#bentoEnergyGrad)" />
          <path :d="energyCurve.path" fill="none" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round" />
        </svg>
      </div>

      <!-- Card 2: Quadrante Clima Circolare -->
      <div
        v-if="isModOn('bosch_climate') || isModOn('haier_ac')"
        class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl p-4 flex flex-col justify-between gap-2"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="text-[10px] font-bold uppercase tracking-wider text-orange-400">Clima Casa</div>
          <select
            v-model="selectedClimateRoom"
            class="px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-200 outline-none"
          >
            <option v-for="vp in valvePins" :key="vp.pin" :value="vp.room">{{ vp.room }}</option>
          </select>
        </div>

        <div class="flex items-center justify-around gap-2">
          <button
            type="button"
            @click="stepValve(-0.5)"
            class="w-9 h-9 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white font-bold"
          >-</button>
          <div class="relative w-24 h-24 flex items-center justify-center">
            <svg class="w-24 h-24 -rotate-90" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(51, 65, 85, 0.5)" stroke-width="7" />
              <circle
                cx="50"
                cy="50"
                r="44"
                fill="none"
                :stroke="activeValve?.isHeating ? '#f97316' : '#38bdf8'"
                stroke-width="7"
                stroke-linecap="round"
                :stroke-dasharray="climateCircumference"
                :stroke-dashoffset="climateDashOffset"
              />
            </svg>
            <div class="absolute inset-0 flex flex-col items-center justify-center">
              <span class="text-base font-black font-mono text-white">
                {{ activeValve?.temperature != null ? `${activeValve.temperature}°` : '--' }}
              </span>
              <span class="text-[9.5px] text-orange-300 font-semibold">
                Target {{ activeValve?.setpoint != null ? `${activeValve.setpoint}°` : '--' }}
              </span>
            </div>
          </div>
          <button
            type="button"
            @click="stepValve(0.5)"
            class="w-9 h-9 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white font-bold"
          >+</button>
        </div>

        <div class="flex items-center justify-between text-[10px] text-slate-400">
          <span>{{ boilerFlame ? '🔥 Caldaia Attiva' : 'Caldaia Standby' }}</span>
          <span v-if="activeHaier" class="text-sky-300">❄️ Split {{ activeHaier.isOn ? 'ON' : 'OFF' }}</span>
        </div>
      </div>

      <!-- Card 3: Showroom EV -->
      <EvShowroomHeroCard v-if="isModOn('volvo_ev') || isModOn('abb_wallbox')" variant="bento" />

      <!-- Card 4: Sicurezza, Presenza & Casa -->
      <div
        v-if="isModOn('iliadbox_presence') || isModOn('security_cameras') || isModOn('lg_thinq')"
        class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl p-4 flex flex-col justify-between gap-2.5"
      >
        <div class="flex items-center justify-between">
          <div class="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Sicurezza &amp; Presenza</div>
          <svg viewBox="0 0 24 24" class="w-5 h-5 text-emerald-400" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 2l7 4v6c0 5-3.5 9-7 10-3.5-1-7-5-7-10V6l7-4z" />
            <path d="M9 12l2 2 4-4" />
          </svg>
        </div>

        <div v-if="isModOn('iliadbox_presence')" class="space-y-1.5">
          <div class="flex flex-wrap gap-1.5 text-[11px]">
            <span class="px-2 py-1 rounded-xl border" :class="presenceState.alex ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200' : 'bg-slate-900 border-slate-800 text-slate-400'">
              Alex: {{ presenceState.alex ? 'In Casa' : 'Fuori' }}
            </span>
            <span class="px-2 py-1 rounded-xl border" :class="presenceState.cinzia ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200' : 'bg-slate-900 border-slate-800 text-slate-400'">
              Cinzia: {{ presenceState.cinzia ? 'In Casa' : 'Fuori' }}
            </span>
            <span v-if="presenceState.trustedGuest" class="px-2 py-1 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200">
              🤝 {{ presenceState.activeTrustedGuestNames.length ? presenceState.activeTrustedGuestNames.join(', ') : 'Ospite Fidato' }}
            </span>
          </div>
          <div v-if="presenceState.familyMembers.length" class="flex flex-wrap gap-1.5 text-[11px]">
            <span
              v-for="m in presenceState.familyMembers"
              :key="m.id"
              class="px-2 py-0.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-200"
            >
              {{ m.role === 'child' ? '👶' : '👤' }} {{ m.name }}<span v-if="m.room" class="text-sky-400/80"> · {{ m.room }}</span>
            </span>
          </div>
        </div>

        <div v-if="isModOn('lg_thinq') && thinqAppliances.length" class="space-y-1 pt-1 border-t border-slate-800/80">
          <div v-for="app in thinqAppliances" :key="app.pin" class="flex items-center justify-between text-[11px]">
            <span class="text-slate-300 truncate">{{ app.name }}</span>
            <span class="font-mono text-cyan-300 shrink-0">{{ app.isRunning ? (app.remainFormatted || 'Attivo') : 'Standby' }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- RIGA 5: Footer Contestuale -->
    <div class="rounded-2xl bg-[#0b1120]/90 border border-slate-800/80 shadow-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
      <button
        v-if="isModOn('meross_plugs')"
        type="button"
        @click="goToArea('energy')"
        class="text-left text-slate-300 hover:text-white flex items-center gap-2 truncate"
      >
        <span>🌱</span>
        <span class="truncate">{{ energyTip }}</span>
      </button>

      <button
        v-if="isModOn('calendar_hub') || isModOn('gmail_hub')"
        type="button"
        @click="goToArea('calendar')"
        class="text-left text-slate-300 hover:text-white flex items-center gap-2 truncate"
      >
        <span>📅</span>
        <span class="truncate">{{ nextCalendarItem?.summary || nextCalendarItem?.title || 'Agenda & Scadenze aggiornate' }}</span>
      </button>

      <button
        type="button"
        @click="openAiChat()"
        class="px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-600 text-white font-bold text-[11px] shadow-md hover:opacity-95 transition-all shrink-0"
      >
        🤖 Parla con Casetta
      </button>
    </div>
  </div>
</template>
