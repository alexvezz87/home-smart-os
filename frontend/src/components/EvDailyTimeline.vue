<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useMobilityStore } from '../stores/mobilityStore';

const store = useMobilityStore();

const mapContainerRef = ref(null);
const mapDarkTheme = ref(true);
const calendarPopoverOpen = ref(false);
const calendarPopoverRef = ref(null);
const calMonthYear = ref({ year: new Date().getFullYear(), month: new Date().getMonth() });

let mapInstance = null;
let legsLayerGroup = null;
let stopsLayerGroup = null;
let resizeObserver = null;
const polylineByTripId = new Map();

const IT_WEEKDAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
const IT_WEEKDAYS_MON = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const IT_MONTHS_FULL = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'
];
const IT_MONTHS_SHORT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

const daily = computed(() => store.timelineDaily || null);
const summary = computed(() => daily.value?.summary || {});
const trips = computed(() => (Array.isArray(daily.value?.trips) ? daily.value.trips : []));
const routeData = computed(() => store.timelineRoute || null);
const googleMapsHref = computed(() => store.safeUrl(daily.value?.googleMapsUrl));
const calendarDaysMap = computed(() => store.timelineCalendar?.days || {});

const formattedDateLabel = computed(() => {
  const dateStr = store.timelineDate || daily.value?.date;
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 'Nessun giorno';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = IT_WEEKDAYS_SHORT[dt.getUTCDay()];
  const mon = IT_MONTHS_SHORT[m - 1];
  return `${wd} ${d} ${mon} ${y}`;
});

const calendarMonthLabel = computed(() => (
  `${IT_MONTHS_FULL[calMonthYear.value.month]} ${calMonthYear.value.year}`
));

const calendarGridCells = computed(() => {
  const { year, month } = calMonthYear.value;
  const firstDay = new Date(Date.UTC(year, month, 1));
  const startDow = (firstDay.getUTCDay() + 6) % 7; // 0 = Lun .. 6 = Dom
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  const cells = [];
  for (let i = 0; i < startDow; i++) {
    cells.push({ empty: true, key: `empty-${i}` });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const dateKey = `${year}-${mm}-${dd}`;
    const info = calendarDaysMap.value[dateKey] || null;
    cells.push({
      empty: false,
      key: dateKey,
      day,
      dateKey,
      info,
      isSelected: store.timelineDate === dateKey
    });
  }
  return cells;
});

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtNum(v, dec = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '--';
  return Number(v).toLocaleString('it-IT', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

function syncCalMonthToSelected() {
  const dateStr = store.timelineDate || daily.value?.date;
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m] = dateStr.split('-').map(Number);
    calMonthYear.value = { year: y, month: m - 1 };
  }
}

function toggleCalendarPopover() {
  if (!calendarPopoverOpen.value) {
    syncCalMonthToSelected();
  }
  calendarPopoverOpen.value = !calendarPopoverOpen.value;
}

function stepCalendarMonth(delta) {
  let m = calMonthYear.value.month + delta;
  let y = calMonthYear.value.year;
  if (m < 0) {
    m = 11;
    y -= 1;
  } else if (m > 11) {
    m = 0;
    y += 1;
  }
  calMonthYear.value = { year: y, month: m };
}

function selectCalendarDate(dateKey) {
  calendarPopoverOpen.value = false;
  store.loadTimelineDay(dateKey);
}

function handleDocumentClick(ev) {
  if (!calendarPopoverOpen.value) return;
  if (calendarPopoverRef.value && !calendarPopoverRef.value.contains(ev.target)) {
    calendarPopoverOpen.value = false;
  }
}

function initLeafletMap() {
  if (mapInstance || !mapContainerRef.value) return;
  mapInstance = L.map(mapContainerRef.value, {
    center: [45.4642, 9.19],
    zoom: 11,
    zoomControl: true,
    attributionControl: true
  });

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(mapInstance);

  legsLayerGroup = L.layerGroup().addTo(mapInstance);
  stopsLayerGroup = L.layerGroup().addTo(mapInstance);

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      mapInstance?.invalidateSize();
    });
    resizeObserver.observe(mapContainerRef.value);
  }
}

function renderRouteOnMap() {
  if (!mapInstance || !legsLayerGroup || !stopsLayerGroup) return;
  legsLayerGroup.clearLayers();
  stopsLayerGroup.clearLayers();
  polylineByTripId.clear();

  const data = routeData.value;
  if (!data || (!Array.isArray(data.legs) && !Array.isArray(data.stops))) return;

  for (const leg of (data.legs || [])) {
    const geom = Array.isArray(leg.geometry) ? leg.geometry : [];
    if (geom.length < 2) continue;

    const poly = L.polyline(geom, {
      color: leg.color || '#38bdf8',
      weight: 4,
      opacity: 0.85,
      dashArray: leg.isFallback ? '6 6' : null,
      lineJoin: 'round',
      lineCap: 'round'
    });

    const popupHtml = `
      <div class="text-xs space-y-1 min-w-[180px]">
        <div class="font-bold text-white flex items-center justify-between gap-2">
          <span>Tratta #${escapeHtml(leg.legIndex)}</span>
          <span class="font-mono text-sky-300">${escapeHtml(leg.startTime)} → ${escapeHtml(leg.endTime)}</span>
        </div>
        <div class="text-slate-300">${escapeHtml(leg.startAddress)}</div>
        <div class="text-slate-400 text-[11px]">→ ${escapeHtml(leg.endAddress)}</div>
        <div class="pt-1 border-t border-slate-700/70 flex items-center justify-between text-[11px] text-emerald-300 font-semibold">
          <span>${fmtNum(leg.distanceKm, 1)} km</span>
          <span>${fmtNum(leg.energyKwh, 2)} kWh</span>
        </div>
      </div>
    `;
    poly.bindPopup(popupHtml);
    poly.on('click', () => {
      store.selectTimelineLeg(leg.tripId);
    });
    poly.addTo(legsLayerGroup);
    polylineByTripId.set(leg.tripId, { poly, leg });
  }

  for (const st of (data.stops || [])) {
    if (!Number.isFinite(Number(st.lat)) || !Number.isFinite(Number(st.lng))) continue;
    const icon = L.divIcon({
      className: 'ev-pin-wrapper',
      html: `<div class="ev-pin-marker">${escapeHtml(st.stopNumber)}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });
    const marker = L.marker([Number(st.lat), Number(st.lng)], { icon });
    marker.bindPopup(`
      <div class="text-xs space-y-1 max-w-[230px]">
        <div class="font-bold text-white">Tappa #${escapeHtml(st.stopNumber)}</div>
        <div class="text-slate-200 leading-snug">${escapeHtml(st.address)}</div>
        ${st.stopLabel ? `<div class="text-[11px] text-sky-300 font-mono">${escapeHtml(st.stopLabel)}</div>` : ''}
      </div>
    `);
    marker.addTo(stopsLayerGroup);
  }

  applyLegHighlightAndBounds();
}

function applyLegHighlightAndBounds() {
  if (!mapInstance) return;
  const selectedId = store.selectedLegId;

  for (const [tripId, entry] of polylineByTripId.entries()) {
    const isSelected = selectedId && tripId === selectedId;
    entry.poly.setStyle({
      weight: isSelected ? 6 : 4,
      opacity: selectedId ? (isSelected ? 1 : 0.25) : 0.85
    });
    if (isSelected) {
      entry.poly.bringToFront();
    }
  }

  if (selectedId && polylineByTripId.has(selectedId)) {
    const bounds = polylineByTripId.get(selectedId).poly.getBounds();
    if (bounds && bounds.isValid()) {
      mapInstance.fitBounds(bounds, { padding: [45, 45], maxZoom: 15, animate: true });
      return;
    }
  }

  const dayBounds = routeData.value?.bounds;
  if (Array.isArray(dayBounds) && dayBounds.length === 2) {
    mapInstance.fitBounds(dayBounds, { padding: [36, 36], maxZoom: 14, animate: true });
  }
}

function resetMapZoom() {
  if (store.selectedLegId) {
    store.selectTimelineLeg(store.selectedLegId);
  } else {
    applyLegHighlightAndBounds();
  }
}

watch(
  () => store.tripsViewMode,
  async (mode) => {
    if (mode === 'timeline') {
      await nextTick();
      if (!mapInstance && mapContainerRef.value) {
        initLeafletMap();
      }
      mapInstance?.invalidateSize();
      renderRouteOnMap();
    }
  }
);

watch(routeData, async () => {
  await nextTick();
  if (!mapInstance && mapContainerRef.value) {
    initLeafletMap();
  }
  mapInstance?.invalidateSize();
  renderRouteOnMap();
});

watch(() => store.selectedLegId, () => {
  applyLegHighlightAndBounds();
});

watch(() => store.timelineDate, () => {
  syncCalMonthToSelected();
});

onMounted(async () => {
  document.addEventListener('click', handleDocumentClick);
  syncCalMonthToSelected();
  if (store.tripsViewMode === 'timeline') {
    await nextTick();
    initLeafletMap();
    renderRouteOnMap();
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick);
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (mapInstance) {
    mapInstance.remove();
    mapInstance = null;
  }
  legsLayerGroup = null;
  stopsLayerGroup = null;
  polylineByTripId.clear();
});
</script>

<template>
  <div class="glass-panel rounded-3xl p-4 md:p-5 border border-slate-700/60 space-y-4">
    <!-- Barra Superiore EV Timeline -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2.5 flex-wrap">
        <div class="flex items-center gap-2">
          <div class="w-8 h-8 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/30 flex items-center justify-center text-sm shrink-0">
            <i class="fa-solid fa-route"></i>
          </div>
          <div>
            <h3 class="text-sm font-bold text-white leading-tight">Diario Spostamenti (EV Timeline)</h3>
            <p class="text-[11px] text-slate-400">Tappe giornaliere, soste e mappa itinerario interattiva</p>
          </div>
        </div>

        <!-- Switch Diario & Mappa / Lista completa -->
        <div class="inline-flex rounded-xl bg-slate-900/90 p-0.5 border border-slate-800">
          <button
            type="button"
            @click="store.setTripsViewMode('timeline')"
            class="px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5"
            :class="store.tripsViewMode === 'timeline' ? 'bg-sky-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'"
          >
            <i class="fa-solid fa-map-location-dot"></i>
            <span>Diario &amp; Mappa</span>
          </button>
          <button
            type="button"
            @click="store.setTripsViewMode('list')"
            class="px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5"
            :class="store.tripsViewMode === 'list' ? 'bg-sky-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'"
          >
            <i class="fa-solid fa-list-ul"></i>
            <span>Lista completa ({{ (store.tripsData?.tripsCount ?? store.timelineCalendar?.totalTrips ?? 0).toLocaleString('it-IT') }})</span>
          </button>
        </div>
      </div>

      <!-- Controlli Giorno, Categoria e Google Maps (solo in modalità timeline) -->
      <div v-if="store.tripsViewMode === 'timeline'" class="flex flex-wrap items-center gap-2">
        <!-- Navigatore Giorno + Mini Calendario Popover -->
        <div ref="calendarPopoverRef" class="relative flex items-center bg-slate-900/90 border border-slate-800 rounded-xl p-0.5">
          <button
            type="button"
            :disabled="!daily?.prevDate || store.timelineDailyLoading"
            @click="store.stepTimelineDay(-1)"
            title="Giorno precedente con viaggi"
            class="w-7 h-7 rounded-lg flex items-center justify-center text-xs text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-all"
          >
            <i class="fa-solid fa-chevron-left"></i>
          </button>
          <button
            type="button"
            @click.stop="toggleCalendarPopover"
            class="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-100 hover:bg-slate-800 transition-all flex items-center gap-1.5"
          >
            <i class="fa-regular fa-calendar text-sky-400"></i>
            <span>{{ formattedDateLabel }}</span>
          </button>
          <button
            type="button"
            :disabled="!daily?.nextDate || store.timelineDailyLoading"
            @click="store.stepTimelineDay(1)"
            title="Giorno successivo con viaggi"
            class="w-7 h-7 rounded-lg flex items-center justify-center text-xs text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-all"
          >
            <i class="fa-solid fa-chevron-right"></i>
          </button>

          <!-- Popover Mini-Calendario Mensile -->
          <div
            v-if="calendarPopoverOpen"
            class="absolute right-0 sm:left-0 top-full mt-2 z-50 w-72 rounded-2xl bg-slate-950/95 backdrop-blur-xl border border-slate-700/80 shadow-2xl p-3 space-y-2.5"
          >
            <div class="flex items-center justify-between">
              <button
                type="button"
                @click="stepCalendarMonth(-1)"
                class="w-7 h-7 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs flex items-center justify-center"
              >
                <i class="fa-solid fa-chevron-left"></i>
              </button>
              <span class="text-xs font-bold text-white">{{ calendarMonthLabel }}</span>
              <button
                type="button"
                @click="stepCalendarMonth(1)"
                class="w-7 h-7 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs flex items-center justify-center"
              >
                <i class="fa-solid fa-chevron-right"></i>
              </button>
            </div>

            <div class="grid grid-cols-7 gap-1 text-center text-[10px] text-slate-500 font-semibold">
              <span v-for="wd in IT_WEEKDAYS_MON" :key="wd">{{ wd }}</span>
            </div>

            <div class="grid grid-cols-7 gap-1">
              <template v-for="cell in calendarGridCells" :key="cell.key">
                <div v-if="cell.empty" class="h-8"></div>
                <button
                  v-else
                  type="button"
                  @click="selectCalendarDate(cell.dateKey)"
                  class="h-8 rounded-lg text-[11px] flex flex-col items-center justify-center transition-all relative"
                  :class="cell.isSelected
                    ? 'bg-sky-500 text-slate-950 font-bold shadow-sm'
                    : cell.info
                      ? 'bg-slate-800/80 hover:bg-slate-700 text-slate-100 font-semibold'
                      : 'text-slate-600 hover:bg-slate-900/60'"
                  :title="cell.info ? `${cell.info.count} tratte • ${cell.info.km} km` : 'Nessun viaggio'"
                >
                  <span>{{ cell.day }}</span>
                  <span v-if="cell.info" class="flex items-center gap-0.5 mt-0.5">
                    <span v-if="cell.info.workCount > 0" class="w-1.5 h-1.5 rounded-full" :class="cell.isSelected ? 'bg-slate-950' : 'bg-sky-400'"></span>
                    <span v-if="cell.info.privateCount > 0" class="w-1.5 h-1.5 rounded-full" :class="cell.isSelected ? 'bg-slate-950' : 'bg-emerald-400'"></span>
                  </span>
                </button>
              </template>
            </div>

            <div class="flex items-center justify-between pt-1 border-t border-slate-800 text-[10px] text-slate-400">
              <span class="flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-sky-400"></span> Lavoro</span>
              <span class="flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> Privati</span>
              <button
                v-if="store.timelineCalendar?.latestDate"
                type="button"
                @click="selectCalendarDate(store.timelineCalendar.latestDate)"
                class="text-sky-400 hover:text-sky-300 font-semibold"
              >
                Ultimo giorno
              </button>
            </div>
          </div>
        </div>

        <!-- Filtro Categoria -->
        <div class="inline-flex rounded-xl bg-slate-900/90 p-0.5 border border-slate-800">
          <button
            v-for="cat in [{ id: 'all', lbl: 'Tutti' }, { id: 'Lavoro', lbl: 'Lavoro' }, { id: 'Privati', lbl: 'Privati' }]"
            :key="cat.id"
            type="button"
            @click="store.setTimelineCategory(cat.id)"
            class="px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all"
            :class="store.timelineCategory === cat.id ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'"
          >
            {{ cat.lbl }}
          </button>
        </div>

        <!-- Pulsante Apri in Google Maps -->
        <a
          v-if="googleMapsHref"
          :href="googleMapsHref"
          target="_blank"
          rel="noopener noreferrer"
          class="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600/90 hover:bg-emerald-500 text-white transition-all flex items-center gap-1.5"
        >
          <i class="fa-solid fa-diamond-turn-right"></i>
          <span class="hidden sm:inline">Apri in Google Maps</span>
          <span class="sm:hidden">Maps</span>
        </a>
      </div>
    </div>

    <!-- Contenuto Diario & Mappa -->
    <template v-if="store.tripsViewMode === 'timeline'">
      <!-- 5 Card KPI Giornalieri -->
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div class="rounded-2xl p-3 bg-slate-900/75 border border-slate-800">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Km Giorno</div>
          <div class="text-lg font-black text-white mt-0.5 tabular-nums">{{ fmtNum(summary.totalKm ?? 0, 1) }} km</div>
          <div class="text-[11px] text-slate-400">{{ summary.tripsCount ?? 0 }} tratte</div>
        </div>
        <div class="rounded-2xl p-3 bg-slate-900/75 border border-slate-800">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Energia</div>
          <div class="text-lg font-black text-sky-300 mt-0.5 tabular-nums">{{ fmtNum(summary.totalKwh ?? 0, 2) }} kWh</div>
          <div class="text-[11px] text-slate-400">Batteria consumata</div>
        </div>
        <div class="rounded-2xl p-3 bg-slate-900/75 border border-slate-800">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Consumo Medio</div>
          <div class="text-lg font-black text-amber-300 mt-0.5 tabular-nums">
            {{ summary.avgKwh100 != null ? fmtNum(summary.avgKwh100, 1) : '--' }}
            <span class="text-[11px] font-semibold text-slate-400">kWh/100</span>
          </div>
          <div class="text-[11px] text-slate-400">Media giornaliera</div>
        </div>
        <div class="rounded-2xl p-3 bg-slate-900/75 border border-slate-800">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Tempo Guida</div>
          <div class="text-lg font-black text-white mt-0.5 tabular-nums">{{ summary.totalDriveLabel || '0 min' }}</div>
          <div class="text-[11px] text-slate-400">Soste: {{ summary.totalStopLabel || '0 min' }}</div>
        </div>
        <div class="rounded-2xl p-3 bg-slate-900/75 border border-slate-800 col-span-2 sm:col-span-1">
          <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Costo Stimato</div>
          <div class="text-lg font-black text-emerald-300 mt-0.5 tabular-nums">{{ fmtNum(summary.estimatedCostEur ?? 0, 2) }} €</div>
          <div class="text-[11px] text-slate-400">{{ summary.costPerKwhUsed ? `${fmtNum(summary.costPerKwhUsed, 2)} €/kWh` : 'Tariffa media' }}</div>
        </div>
      </div>

      <!-- Loading giornata -->
      <div v-if="store.timelineDailyLoading" class="py-10 text-center text-xs text-slate-400">
        <i class="fa-solid fa-spinner fa-spin mr-1.5 text-sky-400"></i>Caricamento diario spostamenti...
      </div>

      <!-- Empty State -->
      <div v-else-if="trips.length === 0" class="rounded-2xl bg-slate-900/60 border border-slate-800 py-10 px-4 text-center space-y-2">
        <div class="text-slate-300 text-xs font-semibold">
          <i class="fa-solid fa-calendar-xmark text-slate-500 mr-1.5"></i>
          Nessuno spostamento registrato per {{ formattedDateLabel }}<span v-if="store.timelineCategory !== 'all'"> ({{ store.timelineCategory }})</span>.
        </div>
        <div v-if="daily?.prevDate || daily?.nextDate" class="flex items-center justify-center gap-2 pt-1">
          <button
            v-if="daily?.prevDate"
            type="button"
            @click="store.stepTimelineDay(-1)"
            class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            ← Giorno precedente ({{ daily.prevDate }})
          </button>
          <button
            v-if="daily?.nextDate"
            type="button"
            @click="store.stepTimelineDay(1)"
            class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            Giorno successivo ({{ daily.nextDate }}) →
          </button>
        </div>
      </div>

      <!-- Split Timeline (Sinistra) + Mappa Dark Leaflet (Destra) -->
      <div v-else class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <!-- Timeline Cronologica Verticale -->
        <div class="lg:col-span-5 lg:max-h-[540px] lg:overflow-y-auto pr-1 space-y-1">
          <template v-for="t in trips" :key="t.id">
            <div
              role="button"
              tabindex="0"
              @click="store.selectTimelineLeg(t.id)"
              @keydown.enter.self="store.selectTimelineLeg(t.id)"
              @keydown.space.self.prevent="store.selectTimelineLeg(t.id)"
              class="rounded-2xl p-3.5 border transition-all cursor-pointer space-y-2"
              :class="store.selectedLegId === t.id
                ? 'bg-slate-800/90 border-sky-400/70 shadow-lg shadow-sky-500/10'
                : 'bg-slate-900/75 border-slate-800 hover:border-slate-700 hover:bg-slate-900'"
            >
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <div class="flex items-center gap-2">
                  <span
                    class="w-6 h-6 rounded-full text-[11px] font-black text-slate-950 flex items-center justify-center shrink-0"
                    :style="{ backgroundColor: t.color || '#38bdf8' }"
                  >
                    {{ t.legIndex }}
                  </span>
                  <span class="font-mono text-xs font-bold text-slate-100">{{ t.startTime }} → {{ t.endTime }}</span>
                  <span class="text-[11px] text-slate-400">• {{ t.durationLabel }}</span>
                </div>
                <div class="flex items-center gap-1.5">
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                    :class="t.normalizedCategory === 'Lavoro'
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'"
                  >
                    {{ t.normalizedCategory }}
                  </span>
                  <a
                    v-if="store.safeUrl(t.googleMapsLegUrl)"
                    :href="store.safeUrl(t.googleMapsLegUrl)"
                    target="_blank"
                    rel="noopener noreferrer"
                    @click.stop
                    title="Apri tratta su Google Maps"
                    class="w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center text-[10px] border border-slate-700"
                  >
                    <i class="fa-solid fa-up-right-from-square"></i>
                  </a>
                </div>
              </div>

              <div class="space-y-1 text-xs">
                <div class="flex items-start gap-2 text-slate-200">
                  <i class="fa-regular fa-circle-dot text-emerald-400 mt-0.5 text-[11px] shrink-0"></i>
                  <span class="leading-snug">{{ t.startAddress || '--' }}</span>
                </div>
                <div class="flex items-start gap-2 text-slate-300">
                  <i class="fa-solid fa-location-dot text-rose-400 mt-0.5 text-[11px] shrink-0"></i>
                  <span class="leading-snug">{{ t.endAddress || '--' }}</span>
                </div>
              </div>

              <div v-if="t.notes" class="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-500/20 rounded-lg px-2 py-1">
                {{ t.notes }}
              </div>

              <div class="flex items-center justify-between pt-1.5 border-t border-slate-800/80 text-[11px] tabular-nums">
                <span class="font-bold text-white">{{ fmtNum(t.distanceKm, 1) }} km</span>
                <span class="font-semibold text-sky-300">{{ fmtNum(t.energyKwh, 2) }} kWh</span>
                <span class="text-slate-400">{{ t.avgKwh100 != null ? `${fmtNum(t.avgKwh100, 1)} /100` : '--' }}</span>
                <span class="font-semibold text-emerald-300">{{ fmtNum(t.estimatedCostEur, 2) }} €</span>
              </div>
            </div>

            <!-- Connettore Sosta tra una tratta e la successiva -->
            <div v-if="t.stopAfter" class="flex items-center gap-2 pl-6 py-1.5 text-[11px] text-slate-400">
              <div class="w-0.5 h-5 bg-slate-700 rounded-full"></div>
              <span class="px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-300 flex items-center gap-1.5">
                <i class="fa-solid fa-square-parking text-indigo-400 text-[10px]"></i>
                <span>Sosta • <strong class="text-white">{{ t.stopAfter.label }}</strong></span>
              </span>
            </div>
          </template>
        </div>

        <!-- Mappa Dark Interattiva Leaflet -->
        <div class="lg:col-span-7 relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-950 min-h-[360px] lg:min-h-[540px]">
          <div ref="mapContainerRef" class="w-full h-full min-h-[360px] lg:min-h-[540px]" :class="{ 'ev-map-dark': mapDarkTheme }"></div>

          <!-- Controlli Overlay Tema & Centra -->
          <div class="absolute top-3 right-3 z-[400] flex items-center gap-2">
            <button
              type="button"
              @click="mapDarkTheme = !mapDarkTheme"
              :title="mapDarkTheme ? 'Passa a mappa chiara' : 'Passa a mappa scura'"
              class="px-2.5 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-100 border border-slate-700/80 text-[11px] font-semibold shadow-lg backdrop-blur-md flex items-center gap-1.5"
            >
              <i class="fa-solid" :class="mapDarkTheme ? 'fa-sun text-amber-400' : 'fa-moon text-indigo-300'"></i>
              <span>{{ mapDarkTheme ? 'Chiara' : 'Scura' }}</span>
            </button>
            <button
              type="button"
              @click="resetMapZoom"
              class="px-2.5 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-100 border border-slate-700/80 text-[11px] font-semibold shadow-lg backdrop-blur-md flex items-center gap-1.5"
            >
              <i class="fa-solid fa-expand text-sky-400"></i>
              <span>{{ store.selectedLegId ? 'Mostra tutto' : 'Centra' }}</span>
            </button>
          </div>

          <!-- Spinner Loading Geocoding/Routing -->
          <div
            v-if="store.timelineRouteLoading"
            class="absolute inset-0 z-[450] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center"
          >
            <div class="px-4 py-2.5 rounded-2xl bg-slate-900/95 border border-sky-500/40 text-xs text-sky-200 font-semibold shadow-xl flex items-center gap-2">
              <i class="fa-solid fa-spinner fa-spin text-sky-400"></i>
              <span>Geocoding e calcolo percorso...</span>
            </div>
          </div>

          <!-- Avviso Indirizzi Non Trovati -->
          <div
            v-if="!store.timelineRouteLoading && (routeData?.missingAddresses?.length > 0 || store.timelineRouteError)"
            class="absolute bottom-3 left-3 right-3 z-[400] px-3 py-2 rounded-xl bg-amber-950/85 border border-amber-500/40 text-[11px] text-amber-200 backdrop-blur-md flex items-center justify-between gap-2"
          >
            <span>
              <i class="fa-solid fa-circle-info mr-1.5 text-amber-400"></i>
              <template v-if="store.timelineRouteError">{{ store.timelineRouteError }}</template>
              <template v-else>{{ routeData.missingAddresses.length }} indirizz{{ routeData.missingAddresses.length === 1 ? 'o non risolto' : 'i non risolti' }} su OSM; usa "Apri in Google Maps" per la vista completa.</template>
            </span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style>
.leaflet-container {
  background: #020617 !important;
  font-family: inherit;
}
.ev-map-dark .leaflet-tile-pane {
  filter: invert(100%) hue-rotate(180deg) brightness(92%) contrast(92%) saturate(85%);
}
.leaflet-control-zoom a {
  background-color: rgba(15, 23, 42, 0.92) !important;
  color: #e2e8f0 !important;
  border-color: rgba(51, 65, 85, 0.8) !important;
}
.leaflet-control-zoom a:hover {
  background-color: rgba(30, 41, 59, 0.98) !important;
  color: #38bdf8 !important;
}
.leaflet-popup-content-wrapper,
.leaflet-popup-tip {
  background: rgba(15, 23, 42, 0.96) !important;
  color: #f1f5f9 !important;
  border: 1px solid rgba(56, 189, 248, 0.35);
  box-shadow: 0 10px 25px rgba(2, 6, 23, 0.75);
}
.leaflet-popup-close-button {
  color: #94a3b8 !important;
}
.ev-pin-wrapper {
  background: transparent;
  border: none;
}
.ev-pin-marker {
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  background: #0f172a;
  color: #f8fafc;
  border: 2.5px solid #38bdf8;
  box-shadow: 0 4px 12px rgba(2, 6, 23, 0.85);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 800;
}
</style>
