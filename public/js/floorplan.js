/**
 * Home Smart OS - Digital Twin Floorplan Engine (2D Interactive Vector Floorplan)
 * Gestisce il rendering SVG 1:1, stili Luxury/CAD/Light, Pan & Zoom multi-device,
 * glow luci in tempo reale, radar telecamere, badge telemetria e layer heatmap energetica.
 */

// Fasi della giornata (modello estensibile per illuminazione piantina & automazioni future)
const DAY_PHASES = {
  morning: {
    id: 'morning',
    label: 'Mattino',
    hoursRange: '06:00–12:00',
    icon: 'fa-sun',
    ambientLightLevel: 1.0,
    viewportBg: 'radial-gradient(circle at 28% 12%, rgba(125,211,252,0.28) 0%, rgba(15,35,64,0.96) 58%, #09172e 100%)',
    parquetFill: '#1e3554',
    parquetLine: 'rgba(186,230,253,0.08)',
    tileFill: '#243c5e',
    tileLine: 'rgba(186,230,253,0.12)',
    deckFill: '#122640',
    sunlightColor: '#bae6fd',
    sunlightOpacity: 0.44,
    ambientWash: 'rgba(186,230,253,0.09)',
    glowMultiplier: 0.65,
    badgeCls: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
    handAccent: '#38bdf8',
    clockBorder: 'border-sky-400/40'
  },
  afternoon: {
    id: 'afternoon',
    label: 'Pomeriggio',
    hoursRange: '12:00–18:00',
    icon: 'fa-cloud-sun',
    ambientLightLevel: 0.85,
    viewportBg: 'radial-gradient(circle at 75% 82%, rgba(251,191,36,0.22) 0%, rgba(17,29,52,0.96) 56%, #0b1426 100%)',
    parquetFill: '#1a2c47',
    parquetLine: 'rgba(253,230,138,0.06)',
    tileFill: '#1e324f',
    tileLine: 'rgba(253,230,138,0.10)',
    deckFill: '#101d33',
    sunlightColor: '#fde68a',
    sunlightOpacity: 0.36,
    ambientWash: 'rgba(254,240,138,0.07)',
    glowMultiplier: 0.78,
    badgeCls: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    handAccent: '#fbbf24',
    clockBorder: 'border-amber-400/40'
  },
  evening: {
    id: 'evening',
    label: 'Sera',
    hoursRange: '18:00–22:00',
    icon: 'fa-cloud-moon',
    ambientLightLevel: 0.45,
    viewportBg: 'radial-gradient(circle at 60% 25%, rgba(139,92,246,0.16) 0%, rgba(12,18,38,0.98) 55%, #060b19 100%)',
    parquetFill: '#10192e',
    parquetLine: 'rgba(167,139,250,0.04)',
    tileFill: '#141f36',
    tileLine: 'rgba(148,163,184,0.08)',
    deckFill: '#070d1c',
    sunlightColor: '#a78bfa',
    sunlightOpacity: 0.16,
    ambientWash: 'rgba(99,102,241,0.06)',
    glowMultiplier: 1.0,
    badgeCls: 'bg-purple-500/20 text-purple-200 border-purple-400/40',
    handAccent: '#c084fc',
    clockBorder: 'border-purple-400/40'
  },
  night: {
    id: 'night',
    label: 'Notte',
    hoursRange: '22:00–06:00',
    icon: 'fa-moon',
    ambientLightLevel: 0.15,
    viewportBg: 'radial-gradient(circle at 50% 0%, rgba(15,23,42,0.85) 0%, #020617 70%, #01030d 100%)',
    parquetFill: '#070b15',
    parquetLine: 'rgba(255,255,255,0.025)',
    tileFill: '#0a101e',
    tileLine: 'rgba(148,163,184,0.05)',
    deckFill: '#02040a',
    sunlightColor: '#1e3a8a',
    sunlightOpacity: 0.06,
    ambientWash: 'rgba(2,6,23,0.30)',
    glowMultiplier: 1.25,
    badgeCls: 'bg-indigo-950/90 text-indigo-200 border-indigo-400/40',
    handAccent: '#22d3ee',
    clockBorder: 'border-indigo-400/40'
  }
};
if (typeof window !== 'undefined') window.HOME_DAY_PHASES = DAY_PHASES;

// Geometria architettonica vettoriale delle stanze (viewBox 0 0 1000 1300)
const ARCHITECTURAL_ROOMS = [
  {
    id: 'Camera da letto',
    shortLabel: 'Camera',
    label: 'CAMERA DA LETTO',
    subLabel: 'Zona Notte Padronale · 16.5 m²',
    icon: 'fa-bed',
    floorType: 'parquet',
    path: 'M 240 55 L 530 55 L 530 252 L 492 252 L 492 320 L 240 320 Z',
    labelX: 392,
    labelY: 112,
    viewBoxZoom: '175 0 420 375',
    interactive: true
  },
  {
    id: 'Balcone Nord',
    label: 'BALCONE NORD',
    subLabel: 'Loggia & C.T. · 6.2 m²',
    icon: 'fa-seedling',
    floorType: 'deck',
    path: 'M 530 55 L 735 55 L 735 252 L 530 252 Z',
    labelX: 635,
    labelY: 115,
    viewBoxZoom: '480 20 300 280',
    interactive: false
  },
  {
    id: 'Bagno Alex',
    shortLabel: 'Bagno Alex',
    label: 'BAGNO ALEX',
    subLabel: 'Lavanderia & Doccia · 5.4 m²',
    icon: 'fa-soap',
    floorType: 'tile',
    path: 'M 240 320 L 390 320 L 390 492 L 240 492 Z',
    labelX: 315,
    labelY: 395,
    viewBoxZoom: '185 268 260 276',
    interactive: true
  },
  {
    id: 'Cameretta',
    shortLabel: 'Cameretta',
    label: 'CAMERETTA',
    subLabel: 'Camera & Studio · 12.8 m²',
    icon: 'fa-laptop-code',
    floorType: 'parquet',
    path: 'M 492 252 L 735 252 L 735 455 L 492 455 Z',
    labelX: 615,
    labelY: 432,
    viewBoxZoom: '428 195 370 318',
    interactive: true
  },
  {
    id: 'Bagno Cinzia',
    shortLabel: 'Bagno Cinzia',
    label: 'BAGNO CINZIA',
    subLabel: 'Vasca & Doppio Lavabo · 6.0 m²',
    icon: 'fa-bath',
    floorType: 'tile',
    path: 'M 600 455 L 815 455 L 815 592 L 600 592 Z',
    labelX: 702,
    labelY: 525,
    viewBoxZoom: '540 398 335 252',
    interactive: true
  },
  {
    id: 'Ripostiglio',
    label: 'RIP.',
    subLabel: '2.4 m²',
    icon: 'fa-boxes-stacked',
    floorType: 'tile',
    path: 'M 452 518 L 538 518 L 538 665 L 452 665 Z',
    labelX: 495,
    labelY: 595,
    viewBoxZoom: '380 470 220 250',
    interactive: false
  },
  {
    id: 'Cabina armadio',
    shortLabel: 'Cabina',
    label: 'CABINA ARMADIO',
    subLabel: 'Walk-in Closet · 9.2 m²',
    icon: 'fa-shirt',
    floorType: 'parquet',
    path: 'M 538 592 L 815 592 L 815 758 L 538 758 Z',
    labelX: 676,
    labelY: 675,
    viewBoxZoom: '475 535 402 280',
    interactive: true
  },
  {
    id: 'Corridoio',
    shortLabel: 'Corridoio',
    label: 'CORRIDOIO',
    subLabel: 'Disimpegno Zona Notte · 7.0 m²',
    icon: 'fa-route',
    floorType: 'parquet',
    path: 'M 390 320 L 492 320 L 492 455 L 600 455 L 600 592 L 538 592 L 538 518 L 452 518 L 452 665 L 390 665 Z',
    labelX: 442,
    labelY: 390,
    viewBoxZoom: '320 265 350 455',
    interactive: true
  },
  {
    id: 'Ingresso',
    shortLabel: 'Ingresso',
    label: 'INGRESSO',
    subLabel: 'Porta Blindata & Accoglienza · 4.5 m²',
    icon: 'fa-door-open',
    floorType: 'tile',
    path: 'M 390 665 L 538 665 L 538 768 L 390 768 Z',
    labelX: 464,
    labelY: 742,
    viewBoxZoom: '335 615 258 205',
    interactive: true
  },
  {
    id: 'Salone',
    shortLabel: 'Salone',
    label: 'SALONE',
    subLabel: 'Divano, Cinema TV & Libreria · 28.5 m²',
    icon: 'fa-couch',
    floorType: 'tile',
    path: 'M 235 768 L 538 768 L 538 1010 L 640 1010 L 640 1112 L 538 1112 L 538 1222 L 235 1222 Z',
    labelX: 386,
    labelY: 1085,
    viewBoxZoom: '175 710 525 570',
    interactive: true
  },
  {
    id: 'Cucina',
    shortLabel: 'Cucina',
    label: 'CUCINA',
    subLabel: 'Isola Cottura & Pranzo · 13.4 m²',
    icon: 'fa-utensils',
    floorType: 'tile',
    path: 'M 538 758 L 748 758 L 748 1010 L 538 1010 Z',
    labelX: 642,
    labelY: 830,
    viewBoxZoom: '475 700 336 368',
    interactive: true
  },
  {
    id: 'Box Auto',
    shortLabel: 'Box Auto',
    label: 'BOX AUTO',
    subLabel: 'Pertinenza Garage · 15.0 m²',
    icon: 'fa-warehouse',
    floorType: 'garage',
    path: 'M 55 500 L 205 500 L 205 755 L 55 755 Z',
    labelX: 130,
    labelY: 572,
    viewBoxZoom: '20 460 225 340',
    interactive: true,
    isPertinence: true
  },
  {
    id: 'Balcone Sud',
    label: 'BALCONE SUD',
    subLabel: 'Terrazzo Giorno · 8.0 m²',
    icon: 'fa-sun',
    floorType: 'deck',
    path: 'M 640 1010 L 748 1010 L 748 1222 L 538 1222 L 538 1112 L 640 1112 Z',
    labelX: 644,
    labelY: 1172,
    viewBoxZoom: '500 970 290 290',
    interactive: false
  }
];

class FloorplanEngine {
  escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  _scheduleRealtimeRender(updatedPin = null) {
    try {
      window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
    } catch (_) {}
    if (window.currentArea === 'home' && !this._rafRenderPending) {
      this._rafRenderPending = true;
      const raf = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (fn) => setTimeout(fn, 16);
      raf(() => {
        this._rafRenderPending = false;
        this.render();
      });
    }
    if (updatedPin) {
      const drawer = document.getElementById('device-drawer');
      if (drawer && !drawer.classList.contains('hidden') && Number(window.deviceSheet?.currentPin?.pin) === Number(updatedPin.pin)) {
        window.deviceSheet.open(updatedPin);
      }
    }
  }

  initRealtimeSse() {
    if (this._sseSource || typeof EventSource === 'undefined') return;
    try {
      window.sseConnected = false;
      const es = new EventSource('/api/events/stream');
      this._sseSource = es;
      window.sharedEventSource = es;

      es.addEventListener('connected', () => {
        window.sseConnected = true;
      });
      es.addEventListener('open', () => {
        window.sseConnected = true;
      });
      es.addEventListener('error', () => {
        window.sseConnected = false;
      });

      const updateSensorPin = (patch) => {
        const pins = window.homeData?.spatial?.pins;
        if (!Array.isArray(pins)) return;
        const sensorPin = pins.find((x) => (x.category === 'sensor' && !x.shellyDoorId) || x.pin === 8);
        if (!sensorPin) return;
        Object.assign(sensorPin, patch);
        this.render();
      };

      es.addEventListener('sensor:motion', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          updateSensorPin({ motion: Boolean(msg.data?.active) });
        } catch (_) {}
      });
      es.addEventListener('sensor:temperature', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.data?.temperature !== undefined) {
            updateSensorPin({ temperature: msg.data.temperature });
          }
        } catch (_) {}
      });
      es.addEventListener('sensor:lux', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.data?.lux !== undefined) {
            updateSensorPin({ lux: msg.data.lux, dark: msg.data.dark });
          }
        } catch (_) {}
      });
      es.addEventListener('shelly:door:changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const doorPin = pins.find((p) => p.shellyDoorId && p.shellyDoorId === d.id);
          if (!doorPin) return;
          doorPin.isOpen = Boolean(d.isOpen);
          doorPin.isOn = Boolean(d.isOpen);
          doorPin.online = true;
          doorPin.statusLabel = doorPin.isOpen ? 'Porta Aperta' : 'Porta Chiusa';
          if (d.batteryPct !== undefined) doorPin.batteryPct = d.batteryPct;
          if (d.rotationDeg !== undefined) doorPin.rotationDeg = d.rotationDeg;
          if (d.ts) doorPin.lastEventAt = d.ts;
          this.render();
        } catch (_) {}
      });
      es.addEventListener('notifications:updated', () => {
        window.notificationsManager?.refreshBadgeAndFeed(true);
      });
      es.addEventListener('haier:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const pin = pins.find((p) => p.isHaierAc && (p.haierUnitId === d.unitId || p.room?.toLowerCase() === d.room?.toLowerCase()));
          if (!pin) return;
          if (typeof d.power === 'boolean') pin.isOn = d.power;
          if (d.currentTemperature != null) pin.temperature = d.currentTemperature;
          if (d.targetTemperature != null) pin.targetTemperature = d.targetTemperature;
          if (d.mode) pin.mode = d.mode;
          if (d.fanSpeed) pin.fanSpeed = d.fanSpeed;
          if (d.swing) pin.swing = d.swing;
          pin.online = true;
          this.render();
          const drawer = document.getElementById('device-drawer');
          if (drawer && !drawer.classList.contains('hidden') && Number(window.deviceSheet?.currentPin?.pin) === Number(pin.pin)) {
            window.deviceSheet.open(pin);
          }
        } catch (_) {}
      });
      es.addEventListener('hue_sync:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const pin = pins.find((p) => Boolean(p.syncBoxId));
          if (pin) {
            pin.syncBox = d;
            pin.isOn = Boolean(d.syncActive);
            pin.online = Boolean(d.online);
          }
          for (const lp of pins) {
            if (lp.inCinemaSyncArea) {
              lp.syncTvActive = Boolean(d.syncActive);
            }
          }
          this.render();
          window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
          const drawer = document.getElementById('device-drawer');
          const openPinNum = Number(window.deviceSheet?.currentPin?.pin);
          const openPin = pins.find((x) => Number(x.pin) === openPinNum);
          if (drawer && !drawer.classList.contains('hidden') && openPin && (openPin.syncBoxId || openPin.inCinemaSyncArea)) {
            window.deviceSheet.open(openPin);
          }
        } catch (_) {}
      });
      es.addEventListener('soundbar:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const pin = pins.find((p) => Boolean(p.soundbarId));
          if (!pin) return;
          pin.soundbar = d;
          pin.isOn = Boolean(d.isOn);
          pin.online = Boolean(d.online);
          pin.volumePct = d.volumePct ?? null;
          pin.muted = Boolean(d.muted);
          this.render();
          window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
          const drawer = document.getElementById('device-drawer');
          if (drawer && !drawer.classList.contains('hidden') && Number(window.deviceSheet?.currentPin?.pin) === Number(pin.pin)) {
            window.deviceSheet.open(pin);
          }
        } catch (_) {}
      });
      es.addEventListener('samsung_tv:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const pin = pins.find((p) => Boolean(p.smartthingsTvId));
          if (!pin) return;
          pin.tv = { ...(pin.tv || {}), ...d, localConfigured: Boolean(d.configured) };
          pin.localTvConfigured = Boolean(d.configured);
          pin.localTvPaired = Boolean(d.paired);
          pin.isOn = Boolean(d.isOn);
          pin.online = Boolean(d.online || d.standbyMode);
          this.render();
          window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
          const drawer = document.getElementById('device-drawer');
          if (drawer && !drawer.classList.contains('hidden') && Number(window.deviceSheet?.currentPin?.pin) === Number(pin.pin)) {
            window.deviceSheet.open(pin);
          }
        } catch (_) {}
      });
      es.addEventListener('smartthings:tv_state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const pin = pins.find((p) => Boolean(p.smartthingsTvId));
          if (!pin) return;
          pin.tv = d;
          pin.isOn = Boolean(d.isOn);
          pin.online = Boolean(d.online);
          pin.pictureMode = d.pictureMode || null;
          pin.inputSource = d.inputSource || null;
          this.render();
          window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
          const drawer = document.getElementById('device-drawer');
          if (drawer && !drawer.classList.contains('hidden') && Number(window.deviceSheet?.currentPin?.pin) === Number(pin.pin)) {
            window.deviceSheet.open(pin);
          }
        } catch (_) {}
      });
      es.addEventListener('smartthings:soundbar_state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const pin = pins.find((p) => Boolean(p.soundbarId));
          if (!pin) return;
          pin.soundbar = { ...(pin.soundbar || {}), ...d, smartthingsConfigured: true };
          if (d.soundMode !== undefined) pin.soundbar.soundMode = d.soundMode;
          if (d.nightMode !== undefined) pin.soundbar.nightMode = d.nightMode;
          if (d.voiceEnhancement !== undefined) pin.soundbar.voiceEnhancement = d.voiceEnhancement;
          this.render();
          window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
          const drawer = document.getElementById('device-drawer');
          if (drawer && !drawer.classList.contains('hidden') && Number(window.deviceSheet?.currentPin?.pin) === Number(pin.pin)) {
            window.deviceSheet.open(pin);
          }
        } catch (_) {}
      });
      es.addEventListener('twinkly:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const pin = pins.find((p) => Boolean(p.twinklyId));
          if (!pin) return;
          pin.twinkly = d;
          pin.online = Boolean(d.online);
          pin.isOn = Boolean(d.online && d.isOn);
          pin.brightness = d.brightness ?? 0;
          pin.colorHex = d.colorHex || '#10b981';
          this.render();
          window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
          const drawer = document.getElementById('device-drawer');
          if (drawer && !drawer.classList.contains('hidden') && Number(window.deviceSheet?.currentPin?.pin) === Number(pin.pin)) {
            window.deviceSheet.open(pin);
          }
        } catch (_) {}
      });

      es.addEventListener('hue:light_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const pins = window.homeData?.spatial?.pins;
          if (!Array.isArray(pins)) return;
          const dName = String(d.name || '').toLowerCase();
          let touched = null;
          for (const p of pins) {
            if (p.category === 'light') {
              const names = Array.isArray(p.hueNames) ? p.hueNames.map((n) => String(n).toLowerCase()) : [];
              if ((dName && (names.includes(dName) || String(p.name || '').toLowerCase() === dName)) || (d.lightId && String(p.deviceId) === String(d.lightId))) {
                if (typeof d.isOn === 'boolean') p.isOn = d.isOn;
                if (d.brightness != null) p.brightness = d.brightness;
                if (d.colorHex) p.colorHex = d.colorHex;
                if (d.kelvin != null) p.kelvin = d.kelvin;
                touched = p;
              }
            } else if (p.category === 'chandelier' && Array.isArray(p.bulbs) && dName) {
              const bulb = p.bulbs.find((b) => String(b.name || '').toLowerCase() === dName);
              if (bulb) {
                if (typeof d.isOn === 'boolean') bulb.isOn = d.isOn;
                if (d.brightness != null) bulb.brightness = d.brightness;
                if (d.colorHex) bulb.colorHex = d.colorHex;
                p.isOn = p.bulbs.some((b) => b.isOn);
                touched = p;
              }
            }
          }
          if (touched) this._scheduleRealtimeRender(touched);
        } catch (_) {}
      });

      es.addEventListener('meross:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          const dName = String(d.name || '').toLowerCase();
          const plugs = window.homeData?.energySummary?.plugs;
          if (Array.isArray(plugs)) {
            const plug = plugs.find((pl) => (d.uuid && pl.uuid === d.uuid) || (dName && String(pl.name || '').toLowerCase() === dName));
            if (plug) {
              if (typeof d.isOn === 'boolean') plug.isOn = d.isOn;
              if (d.powerW != null) plug.powerW = d.powerW;
              if (d.voltageV != null) plug.voltageV = d.voltageV;
              if (d.currentA != null) plug.currentA = d.currentA;
            }
          }
          if (d.totalPowerW != null && window.homeData?.energySummary) {
            const esum = window.homeData.energySummary;
            const merossW = Number(d.totalPowerW) || 0;
            const shellyW = Number(esum.shellyWatts ?? window.homeData?.shelly?.totalPowerW ?? 0) || 0;
            const mergedW = +(merossW + shellyW).toFixed(1);
            esum.merossWatts = +merossW.toFixed(1);
            esum.totalWatts = mergedW;
            esum.totalPowerW = mergedW;
            if (esum.meterGuard) esum.meterGuard.currentW = mergedW;
            if (window.homeData?.stats) window.homeData.stats.totalPowerW = mergedW;
          }
          const pins = window.homeData?.spatial?.pins;
          let touched = null;
          if (Array.isArray(pins)) {
            const pin = pins.find((p) => p.category === 'plug' && ((d.uuid && p.uuid === d.uuid) || (dName && (String(p.merossName || '').toLowerCase() === dName || String(p.name || '').toLowerCase() === dName))));
            if (pin) {
              if (typeof d.isOn === 'boolean') pin.isOn = d.isOn;
              if (d.powerW != null) pin.powerW = d.powerW;
              if (d.voltageV != null) pin.voltageV = d.voltageV;
              if (d.currentA != null) pin.currentA = d.currentA;
              touched = pin;
            }
          }
          window.updateHeaderMetrics?.(window.homeData);
          this._scheduleRealtimeRender(touched);
        } catch (_) {}
      });

      es.addEventListener('shelly:telemetry', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          if (window.homeData?.shelly) {
            if (d.totalPowerW != null) window.homeData.shelly.totalPowerW = d.totalPowerW;
            const sDev = (window.homeData.shelly.devices || []).find((x) => x.id === d.deviceId);
            if (sDev) {
              if (typeof d.isOn === 'boolean') sDev.isOn = d.isOn;
              if (typeof d.online === 'boolean') sDev.online = d.online;
              if (d.powerW != null) sDev.powerW = d.powerW;
            }
          }
          if (window.homeData?.energySummary) {
            const esum = window.homeData.energySummary;
            const plug = (esum.plugs || []).find((p) => p.id === d.deviceId || p.uuid === d.deviceId);
            if (plug) {
              if (typeof d.isOn === 'boolean') plug.isOn = d.isOn;
              if (typeof d.online === 'boolean') plug.online = d.online;
              if (d.powerW != null) plug.powerW = d.powerW;
            }
            const shellyW = Number(d.totalPowerW ?? esum.shellyWatts ?? 0) || 0;
            const merossW = Number(esum.merossWatts ?? Math.max(0, (Number(esum.totalWatts || 0) - Number(esum.shellyWatts || 0)))) || 0;
            const mergedW = +(merossW + shellyW).toFixed(1);
            esum.shellyWatts = +shellyW.toFixed(1);
            esum.totalWatts = mergedW;
            esum.totalPowerW = mergedW;
            if (esum.meterGuard) esum.meterGuard.currentW = mergedW;
            if (window.homeData?.stats) window.homeData.stats.totalPowerW = mergedW;
          }
          const pins = window.homeData?.spatial?.pins;
          let touched = null;
          if (Array.isArray(pins)) {
            const pin = pins.find((p) => p.shellyId === d.deviceId || (d.pin != null && p.pin === d.pin));
            if (pin) {
              if (typeof d.isOn === 'boolean') pin.isOn = d.isOn;
              if (typeof d.online === 'boolean') pin.online = d.online;
              if (d.powerW != null) pin.powerW = d.powerW;
              touched = pin;
            }
          }
          window.updateHeaderMetrics?.(window.homeData);
          this._scheduleRealtimeRender(touched);
        } catch (_) {}
      });

      es.addEventListener('bosch:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          if (window.homeData?.evClimate?.bosch) {
            if (d.outdoorTemp !== undefined) window.homeData.evClimate.bosch.outdoorTemp = d.outdoorTemp;
            if (d.flameStatus !== undefined) window.homeData.evClimate.bosch.flameActive = Boolean(d.flameStatus);
            if (Array.isArray(d.zones)) window.homeData.evClimate.bosch.zones = d.zones;
          }
          const pins = window.homeData?.spatial?.pins;
          let touchedValve = null;
          if (Array.isArray(pins) && Array.isArray(d.zones)) {
            for (const p of pins) {
              if (p.category === 'valve') {
                const z = d.zones.find((item) =>
                  (p.zoneId && (item.id === p.zoneId || `zn_${item.id}` === p.zoneId || item.id === String(p.zoneId).replace('zn_', ''))) ||
                  (p.boschName && item.name && item.name.toLowerCase().includes(p.boschName.toLowerCase()))
                );
                if (z) {
                  if (z.tempActual != null) p.temperature = +Number(z.tempActual).toFixed(1);
                  if (z.tempSetpoint != null) p.setpoint = +Number(z.tempSetpoint).toFixed(1);
                  if (z.valvePosition != null) p.valvePercent = Number(z.valvePosition);
                  p.isHeating = (p.valvePercent || 0) > 15;
                  p.isOn = (p.valvePercent || 0) > 0;
                  touchedValve = p;
                }
              }
            }
          }
          this._scheduleRealtimeRender(touchedValve);
        } catch (_) {}
      });

      es.addEventListener('volvo:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          if (window.homeData?.evClimate?.volvo) {
            const v = window.homeData.evClimate.volvo;
            v.connected = Boolean(d.connected);
            if (d.batteryPct !== undefined) v.batteryChargeLevel = d.batteryPct;
            if (d.rangeKm !== undefined) v.electricRangeKm = d.rangeKm;
            if (d.odometerKm !== undefined) v.odometerKm = d.odometerKm;
            if (d.isLocked !== undefined) v.carLocked = d.isLocked;
            if (d.isClimateOn !== undefined) v.climatizationActive = Boolean(d.isClimateOn);
            if (d.chargingStatus !== undefined) v.chargingStatus = d.chargingStatus;
            if (d.isAtHome !== undefined) v.isAtHome = Boolean(d.isAtHome);
          }
          const pins = window.homeData?.spatial?.pins;
          const evPin = Array.isArray(pins) ? pins.find((p) => p.category === 'ev') : null;
          if (evPin) {
            evPin.online = Boolean(d.connected || d.batteryPct != null);
            if (d.batteryPct !== undefined) evPin.batteryPct = d.batteryPct;
            if (d.rangeKm !== undefined) evPin.rangeKm = d.rangeKm;
            if (d.odometerKm !== undefined) evPin.odometerKm = d.odometerKm;
            if (d.isLocked !== undefined) evPin.isLocked = d.isLocked;
            if (d.isClimateOn !== undefined) evPin.isClimateOn = Boolean(d.isClimateOn);
            if (d.isCharging !== undefined) evPin.isCharging = Boolean(d.isCharging);
            if (d.cableConnected !== undefined) evPin.cableConnected = Boolean(d.cableConnected);
            if (d.isAtHome !== undefined) evPin.isAtHome = Boolean(d.isAtHome);
            evPin.isOn = Boolean(evPin.isCharging || evPin.isClimateOn);
          }
          this._scheduleRealtimeRender(evPin);
        } catch (_) {}
      });

      es.addEventListener('wallbox:state_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data;
          if (!d) return;
          if (window.homeData?.evClimate?.wallbox) {
            const w = window.homeData.evClimate.wallbox;
            w.connected = Boolean(d.connected);
            w.isCharging = Boolean(d.isCharging);
            w.cablePlugged = Boolean(d.cablePlugged);
            if (d.powerW !== undefined) w.powerW = d.powerW;
            if (d.maxAmps !== undefined) w.currentLimitA = d.maxAmps;
            if (d.maxHomeBreakerW !== undefined) w.maxHomeBreakerW = d.maxHomeBreakerW;
          }
          const pins = window.homeData?.spatial?.pins;
          const wbPin = Array.isArray(pins) ? pins.find((p) => p.category === 'wallbox') : null;
          if (wbPin) {
            wbPin.online = Boolean(d.connected);
            wbPin.isCharging = Boolean(d.isCharging);
            wbPin.cablePlugged = Boolean(d.cablePlugged);
            wbPin.powerW = Math.round(Number(d.powerW) || 0);
            wbPin.powerKw = +(wbPin.powerW / 1000).toFixed(2);
            if (d.maxAmps !== undefined) wbPin.maxAmps = d.maxAmps;
            if (d.maxHomeBreakerW !== undefined) wbPin.maxHomeBreakerW = d.maxHomeBreakerW;
            wbPin.isOn = Boolean(wbPin.isCharging);
          }
          window.updateHeaderMetrics?.(window.homeData);
          this._scheduleRealtimeRender(wbPin);
        } catch (_) {}
      });

      es.addEventListener('presence:changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg?.data && window.homeData) {
            window.homeData.presence = { ...(window.homeData.presence || {}), ...msg.data };
          }
          this._scheduleRealtimeRender();
        } catch (_) {}
      });
      es.addEventListener('presence:trusted_guest_wifi_changed', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg?.data && window.homeData) {
            window.homeData.presence = {
              ...(window.homeData.presence || {}),
              anyTrustedGuestHome: Boolean(msg.data.anyTrustedGuestHome),
              activeTrustedGuestNames: Array.isArray(msg.data.activeTrustedGuestNames) ? msg.data.activeTrustedGuestNames : []
            };
          }
          this._scheduleRealtimeRender();
        } catch (_) {}
      });

      es.addEventListener('modules:changed', () => {
        window.loadDashboard?.();
      });

      es.addEventListener('spatial:layout_changed', () => {
        window.loadDashboard?.();
      });
    } catch (_) {}
  }

  constructor() {
    this.selectedPin = 21;
    this.selectedRoom = null; // null = "Tutta la Casa" (nessuna stanza isolata)
    this.activeLayer = 'all'; // 'all' | 'lights' | 'plugs' | 'valves' | 'cameras' | 'speakers'
    this.bgStyle = 'luxury'; // 'luxury' | 'cad' | 'light'
    this.showProximity = true;
    this.showFurniture = true;
    this.heatMapActive = false;
    this.zoomPreset = 'all'; // 'all' | 'night' | 'day'
    this.statusFilter = 'all'; // 'all' | 'active' | 'offline'
    this.rightDrawerOpen = false;
    this.rightDrawerTab = 'devices'; // 'devices' | 'hue'
    this.searchQuery = '';

    // Philips Hue LAN Scenes & Dynamic Effects
    this.hueDynamicMode = false;
    this.loadHueScenes();
    this.initRealtimeSse();

    // Pan & Zoom manuale di precisione (con pinch-to-zoom touchpad e pan protetto)
    this.panX = 0;
    this.panY = 0;
    this.scale = 1;
    this.isPanning = false;
    this.hasDragged = false;
    this.startPan = { x: 0, y: 0 };
    this.startClient = { x: 0, y: 0 };
    this.touchStartDist = 0;
    this._windowListenersBound = false;

    // Fase del giorno & orologio live
    const savedOverride = localStorage.getItem('fp_day_phase_override') || 'auto';
    this.dayPhaseOverride = ['auto', 'morning', 'afternoon', 'evening', 'night'].includes(savedOverride) ? savedOverride : 'auto';
    this._lastAutoDayPhase = this.getAutoDayPhase();
    this._clockTimer = null;
    this._currentViewBox = [35, 30, 800, 1215];
    this._viewBoxAnimId = null;
    this._lastFocusedRoom = null;
    this._escBound = false;
    this.ensureRoomFocusStyles();
    this.ensureEscListener();
    this.startClockLoop();
  }

  ensureRoomFocusStyles() {
    if (typeof document === 'undefined' || document.getElementById('fp-room-focus-styles')) return;
    const style = document.createElement('style');
    style.id = 'fp-room-focus-styles';
    style.textContent = `
      @keyframes fpPinPop {
        0% { opacity: 0; transform: scale(0.72); }
        100% { opacity: 1; transform: scale(1); }
      }
      @keyframes fpHudSlideDown {
        0% { opacity: 0; transform: translateY(-8px) scale(0.98); }
        100% { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes fpContextFade {
        0% { opacity: 0.85; }
        100% { opacity: 0.22; }
      }
      .fp-pin-enter {
        transform-box: fill-box;
        transform-origin: center;
        animation: fpPinPop 0.34s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .fp-hud-enter {
        animation: fpHudSlideDown 0.28s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .fp-context-fade {
        animation: fpContextFade 0.38s ease-out both;
      }
      .spatial-pin-item.fp-focused-pin:hover .fp-pin-card,
      .spatial-pin-item.fp-focused-pin.fp-pin-hovered .fp-pin-card {
        filter: brightness(1.2) drop-shadow(0 0 7px rgba(34, 211, 238, 0.7));
        stroke: #22d3ee;
      }
      .fp-hover-ring {
        opacity: 0;
        transition: opacity 0.16s ease;
        pointer-events: none;
      }
      .spatial-pin-item:hover .fp-hover-ring,
      .spatial-pin-item.fp-pin-hovered .fp-hover-ring {
        opacity: 1;
      }
      .fp-hover-tooltip {
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.16s ease, transform 0.16s ease;
        transform: translateY(3px);
      }
      .spatial-pin-item:hover .fp-hover-tooltip,
      .spatial-pin-item.fp-pin-hovered .fp-hover-tooltip {
        opacity: 1;
        transform: translateY(0px);
      }
      @keyframes fpHeatRise {
        0% { opacity: 0.25; transform: translateY(1.2px); }
        50% { opacity: 0.95; transform: translateY(-1.2px); }
        100% { opacity: 0.25; transform: translateY(1.2px); }
      }
      @keyframes fpAcBreeze {
        0% { opacity: 0.35; transform: translateY(-1px); }
        50% { opacity: 1; transform: translateY(1.5px); }
        100% { opacity: 0.35; transform: translateY(-1px); }
      }
      @keyframes fpRadiatorGlow {
        0%, 100% { filter: drop-shadow(0 0 3px rgba(249, 115, 22, 0.5)); }
        50% { filter: drop-shadow(0 0 7px rgba(251, 146, 60, 0.88)); }
      }
      @keyframes fpAcGlow {
        0%, 100% { filter: drop-shadow(0 0 3px rgba(56, 189, 248, 0.5)); }
        50% { filter: drop-shadow(0 0 7px rgba(56, 189, 248, 0.9)); }
      }
      .fp-heat-wave {
        animation: fpHeatRise 1.9s ease-in-out infinite;
      }
      .fp-ac-airflow {
        animation: fpAcBreeze 1.7s ease-in-out infinite;
      }
      .fp-valve-heating .fp-pin-card {
        animation: fpRadiatorGlow 2.4s ease-in-out infinite;
      }
      .fp-ac-active .fp-pin-card {
        animation: fpAcGlow 2.4s ease-in-out infinite;
      }
      .fp-ac-active.fp-ac-heat .fp-pin-card {
        animation: fpRadiatorGlow 2.4s ease-in-out infinite;
      }
      @keyframes fpLightGlow {
        0%, 100% { filter: drop-shadow(0 0 3px rgba(250, 204, 21, 0.42)); }
        50% { filter: drop-shadow(0 0 7px rgba(250, 204, 21, 0.85)); }
      }
      @keyframes fpPlugGlow {
        0%, 100% { filter: drop-shadow(0 0 3px rgba(56, 189, 248, 0.35)); }
        50% { filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.78)); }
      }
      @keyframes fpEmeraldGlow {
        0%, 100% { filter: drop-shadow(0 0 3px rgba(16, 185, 129, 0.42)); }
        50% { filter: drop-shadow(0 0 7px rgba(52, 211, 153, 0.88)); }
      }
      @keyframes fpCamGlow {
        0%, 100% { filter: drop-shadow(0 0 2px rgba(217, 70, 239, 0.32)); }
        50% { filter: drop-shadow(0 0 6px rgba(232, 121, 249, 0.72)); }
      }
      @keyframes fpPurpleGlow {
        0%, 100% { filter: drop-shadow(0 0 3px rgba(168, 85, 247, 0.42)); }
        50% { filter: drop-shadow(0 0 7px rgba(192, 132, 252, 0.85)); }
      }
      @keyframes fpAlertGlow {
        0%, 100% { filter: drop-shadow(0 0 3px rgba(244, 63, 94, 0.45)); }
        50% { filter: drop-shadow(0 0 8px rgba(251, 113, 133, 0.95)); }
      }
      @keyframes fpSoftPulse {
        0%, 100% { opacity: 0.88; transform: scale(1); }
        50% { opacity: 1; transform: scale(1.07); }
      }
      @keyframes fpFanSpin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
      @keyframes fpLiveDotPulse {
        0%, 100% { opacity: 0.35; transform: scale(0.85); }
        50% { opacity: 1; transform: scale(1.18); }
      }
      .fp-pin-icon {
        transform-box: fill-box;
        transform-origin: center;
      }
      .fp-light-active .fp-pin-card {
        animation: fpLightGlow 2.8s ease-in-out infinite;
      }
      .fp-light-active .fp-pin-icon {
        animation: fpSoftPulse 2.8s ease-in-out infinite;
      }
      .fp-plug-active .fp-pin-card {
        animation: fpPlugGlow 2.6s ease-in-out infinite;
      }
      .fp-plug-load .fp-pin-icon {
        animation: fpSoftPulse 1.8s ease-in-out infinite;
      }
      .fp-dyson-active .fp-pin-card,
      .fp-appliance-running .fp-pin-card,
      .fp-sensor-motion .fp-pin-card {
        animation: fpEmeraldGlow 2.3s ease-in-out infinite;
      }
      .fp-dyson-active .fp-pin-icon,
      .fp-appliance-spin .fp-pin-icon {
        animation: fpFanSpin 3.2s linear infinite;
      }
      .fp-appliance-running .fp-pin-icon,
      .fp-sensor-motion .fp-pin-icon {
        animation: fpSoftPulse 1.6s ease-in-out infinite;
      }
      .fp-cam-live .fp-pin-card {
        animation: fpCamGlow 3.2s ease-in-out infinite;
      }
      .fp-live-dot {
        transform-box: fill-box;
        transform-origin: center;
        animation: fpLiveDotPulse 1.6s ease-in-out infinite;
      }
      .fp-tv-active .fp-pin-card {
        animation: fpPurpleGlow 2.8s ease-in-out infinite;
      }
      .fp-printer-error .fp-pin-card {
        animation: fpAlertGlow 1.5s ease-in-out infinite;
      }
    `;
    document.head?.appendChild(style);
  }

  /**
   * Applica un micro-distanziamento puramente visivo sui pin della stanza in focus
   * quando sono troppo vicini tra loro, senza modificare p.x / p.y salvati.
   */
  computeFocusPinPositions(roomPins = [], minDist = 26, maxShift = 14) {
    const posMap = new Map();
    const nodes = roomPins.map(p => {
      const ox = +(p.x * 10).toFixed(1);
      const oy = +(p.y * 13.37).toFixed(1);
      return { pin: p.pin, ox, oy, x: ox, y: oy };
    });

    for (let iter = 0; iter < 6; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          if (dist < 0.01) {
            dx = 1;
            dy = 0.5;
            dist = Math.hypot(dx, dy);
          }
          if (dist < minDist) {
            const push = (minDist - dist) * 0.35;
            const ux = (dx / dist) * push;
            const uy = (dy / dist) * push;
            a.x -= ux;
            a.y -= uy;
            b.x += ux;
            b.y += uy;
          }
        }
      }
      for (const n of nodes) {
        const sdx = n.x - n.ox;
        const sdy = n.y - n.oy;
        const shift = Math.hypot(sdx, sdy);
        if (shift > maxShift) {
          const scale = maxShift / shift;
          n.x = n.ox + sdx * scale;
          n.y = n.oy + sdy * scale;
        }
      }
    }

    for (const n of nodes) {
      posMap.set(n.pin, { x: +n.x.toFixed(1), y: +n.y.toFixed(1) });
    }
    return posMap;
  }

  /**
   * Cross-highlighting bidirezionale tra lista Vue e icone SVG senza ri-renderizzare il DOM.
   */
  setHoveredPin(pinNum, fromStore = false) {
    const targetPin = (pinNum !== null && pinNum !== undefined) ? Number(pinNum) : null;
    if (typeof document !== 'undefined') {
      const layer = document.getElementById('svg-layer-pins');
      if (layer) {
        layer.querySelectorAll('.fp-pin-hovered').forEach(el => el.classList.remove('fp-pin-hovered'));
        if (targetPin !== null) {
          const el = document.getElementById(`spatial-pin-group-${targetPin}`);
          if (el) {
            el.classList.add('fp-pin-hovered');
          }
        }
      }
    }
    if (!fromStore && typeof window !== 'undefined') {
      window.homeVueBridge?.floorplanStore?.setHoveredPin?.(targetPin, true);
    }
  }

  ensureEscListener() {
    if (typeof window === 'undefined' || this._escBound) return;
    this._escBound = true;
    window.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !this.selectedRoom) return;
      const devDrawer = document.getElementById('device-drawer');
      if (devDrawer && !devDrawer.classList.contains('hidden')) return;
      this.selectRoom(null, false);
    });
  }

  parseViewBox(vbStr) {
    const parts = String(vbStr || '').trim().split(/\s+/).map(Number);
    return (parts.length === 4 && parts.every(Number.isFinite)) ? parts : [150, 30, 680, 1215];
  }

  animateViewBox(svgEl, fromVb, toVb, duration = 420) {
    if (!svgEl) return;
    if (this._viewBoxAnimId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._viewBoxAnimId);
      this._viewBoxAnimId = null;
    }
    const start = Array.isArray(fromVb) && fromVb.length === 4 ? [...fromVb] : [...toVb];
    const target = Array.isArray(toVb) && toVb.length === 4 ? [...toVb] : [150, 30, 680, 1215];
    const unchanged = start.every((val, i) => Math.abs(val - target[i]) < 0.2);

    if (unchanged || duration <= 0 || typeof requestAnimationFrame !== 'function') {
      this._currentViewBox = [...target];
      svgEl.setAttribute('viewBox', target.join(' '));
      return;
    }

    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (now) => {
      const elapsed = (now || Date.now()) - startTime;
      const progress = Math.min(1, Math.max(0, elapsed / duration));
      const eased = 1 - Math.pow(1 - progress, 3);
      const interpolated = start.map((s, idx) => +(s + (target[idx] - s) * eased).toFixed(2));
      this._currentViewBox = interpolated;
      svgEl.setAttribute('viewBox', interpolated.join(' '));
      if (progress < 1) {
        this._viewBoxAnimId = requestAnimationFrame(tick);
      } else {
        this._viewBoxAnimId = null;
        this._currentViewBox = [...target];
        svgEl.setAttribute('viewBox', target.join(' '));
      }
    };
    this._viewBoxAnimId = requestAnimationFrame(tick);
  }

  getAutoDayPhase(date = new Date()) {
    const parseIsoMin = (str) => {
      if (typeof str !== 'string') return null;
      const m = str.match(/T(\d{2}):(\d{2})/);
      if (!m) return null;
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
      return hh * 60 + mm;
    };
    const w = (typeof window !== 'undefined' && window.homeData?.weather) ? window.homeData.weather : null;
    const srMin = parseIsoMin(w?.sunrise);
    const ssMin = parseIsoMin(w?.sunset);
    if (srMin !== null && ssMin !== null && ssMin > srMin) {
      const nowMin = date.getHours() * 60 + date.getMinutes();
      const solarNoon = (srMin + ssMin) / 2;
      if (nowMin < srMin - 35 || nowMin > ssMin + 50) return 'night';
      if (nowMin < solarNoon) return 'morning';
      if (nowMin < ssMin - 45) return 'afternoon';
      return 'evening';
    }
    const h = date.getHours();
    if (h >= 6 && h < 12) return 'morning';
    if (h >= 12 && h < 18) return 'afternoon';
    if (h >= 18 && h < 22) return 'evening';
    return 'night';
  }

  getActiveDayPhase(date = new Date()) {
    const key = this.dayPhaseOverride === 'auto' ? this.getAutoDayPhase(date) : this.dayPhaseOverride;
    const base = DAY_PHASES[key] || DAY_PHASES.night;
    return { ...base, isAuto: this.dayPhaseOverride === 'auto', mode: this.dayPhaseOverride };
  }

  setDayPhaseOverride(mode) {
    if (!['auto', 'morning', 'afternoon', 'evening', 'night'].includes(mode)) return;
    this.dayPhaseOverride = mode;
    localStorage.setItem('fp_day_phase_override', mode);
    const activePhase = this.getActiveDayPhase();
    this.syncHeaderDayPhaseIcon(activePhase);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('home:dayphase-changed', {
        detail: { mode, phase: activePhase }
      }));
    }
    this.render();
  }

  cycleDayPhase() {
    const order = ['auto', 'morning', 'afternoon', 'evening', 'night'];
    const next = order[(order.indexOf(this.dayPhaseOverride) + 1) % order.length];
    this.setDayPhaseOverride(next);
    if (typeof showToast === 'function') {
      const active = this.getActiveDayPhase();
      showToast(
        next === 'auto'
          ? `🕒 Vista giornata: Automatica (${active.label})`
          : `🌤️ Anteprima vista: ${active.label} (${active.hoursRange})`,
        'info'
      );
    }
  }

  syncHeaderDayPhaseIcon(dayPhase = this.getActiveDayPhase()) {
    const btn = document.getElementById('btn-header-dayphase');
    const icon = document.getElementById('header-dayphase-icon');
    if (icon) {
      icon.className = `fa-solid ${dayPhase.icon} text-sm`;
    }
    if (btn) {
      const colorMap = {
        morning: 'text-sky-300 border-sky-400/40 bg-sky-950/50 hover:bg-sky-900/50',
        afternoon: 'text-amber-300 border-amber-400/40 bg-amber-950/50 hover:bg-amber-900/50',
        evening: 'text-purple-300 border-purple-400/40 bg-purple-950/50 hover:bg-purple-900/50',
        night: 'text-cyan-300 border-indigo-400/40 bg-indigo-950/70 hover:bg-indigo-900/60'
      };
      const cls = colorMap[dayPhase.id] || 'text-amber-300 border-slate-700/60 bg-slate-800/80 hover:bg-slate-700/80';
      btn.className = `h-9 w-9 rounded-xl border flex items-center justify-center transition-all active:scale-95 ${cls}`;
      btn.title = dayPhase.isAuto
        ? `Fascia giornata: ${dayPhase.label} (Auto) — Clicca per cambiare anteprima`
        : `Anteprima manuale: ${dayPhase.label} — Clicca per cambiare o tornare su Auto`;
    }
  }

  startClockLoop() {
    if (this._clockTimer || typeof window === 'undefined') return;
    this.syncHeaderDayPhaseIcon();
    window.addEventListener('DOMContentLoaded', () => this.syncHeaderDayPhaseIcon(), { once: true });
    this._clockTimer = window.setInterval(() => this.updateClockDom(), 1000);
  }

  updateClockDom() {
    const now = new Date();
    const hh = now.getHours();
    const mm = now.getMinutes();
    const ss = now.getSeconds();

    const elTime = document.getElementById('fp-clock-time');
    if (elTime) {
      elTime.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
    const elSecTxt = document.getElementById('fp-clock-sec-text');
    if (elSecTxt) {
      elSecTxt.textContent = `:${String(ss).padStart(2, '0')}`;
    }
    const elDate = document.getElementById('fp-clock-date');
    if (elDate) {
      const DAYS = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
      const MONTHS = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
      elDate.textContent = `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
    }

    const secDeg = ss * 6;
    const minDeg = mm * 6 + ss * 0.1;
    const hourDeg = ((hh % 12) * 30) + (mm * 0.5);

    const hHand = document.getElementById('fp-clock-hour');
    const mHand = document.getElementById('fp-clock-min');
    const sHand = document.getElementById('fp-clock-sec');
    if (hHand) hHand.setAttribute('transform', `rotate(${hourDeg.toFixed(1)} 20 20)`);
    if (mHand) mHand.setAttribute('transform', `rotate(${minDeg.toFixed(1)} 20 20)`);
    if (sHand) sHand.setAttribute('transform', `rotate(${secDeg.toFixed(1)} 20 20)`);

    this.syncHeaderDayPhaseIcon(this.getActiveDayPhase(now));

    const autoNow = this.getAutoDayPhase(now);
    if (autoNow !== this._lastAutoDayPhase) {
      this._lastAutoDayPhase = autoNow;
      if (this.dayPhaseOverride === 'auto') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('home:dayphase-changed', {
            detail: { mode: 'auto', phase: this.getActiveDayPhase(now) }
          }));
        }
        const areaHome = document.getElementById('area-home');
        if (areaHome && !areaHome.classList.contains('hidden')) {
          this.render();
        }
      }
    }
  }

  resolveWeatherVisual(weather = {}, dayPhaseId = 'afternoon') {
    const rawTemp = weather?.outdoorTemp ?? window.homeData?.evClimate?.bosch?.outdoorTemp ?? null;
    const tempNum = rawTemp !== null && rawTemp !== undefined && Number.isFinite(Number(rawTemp))
      ? Number(rawTemp)
      : null;
    const code = weather?.weatherCode !== null && weather?.weatherCode !== undefined && Number.isFinite(Number(weather.weatherCode))
      ? Number(weather.weatherCode)
      : null;
    const isNight = dayPhaseId === 'night' || dayPhaseId === 'evening';

    let icon = 'fa-cloud';
    let iconColor = 'text-slate-300';
    let label = 'Meteo';

    if (tempNum !== null && tempNum >= 29.5 && (code === null || code <= 2)) {
      icon = 'fa-temperature-high';
      iconColor = 'text-orange-400';
      label = 'Calura';
    } else if (code !== null) {
      if (code === 0 || code === 1) {
        icon = isNight ? 'fa-moon' : 'fa-sun';
        iconColor = isNight ? 'text-indigo-300' : 'text-amber-300';
        label = 'Sereno';
      } else if (code === 2) {
        icon = isNight ? 'fa-cloud-moon' : 'fa-cloud-sun';
        iconColor = isNight ? 'text-sky-300' : 'text-amber-200';
        label = 'Variabile';
      } else if (code === 3) {
        icon = 'fa-cloud';
        iconColor = 'text-slate-300';
        label = 'Nuvoloso';
      } else if (code === 45 || code === 48) {
        icon = 'fa-smog';
        iconColor = 'text-slate-300';
        label = 'Nebbia';
      } else if (code >= 51 && code <= 57) {
        icon = 'fa-cloud-rain';
        iconColor = 'text-sky-300';
        label = 'Pioviggine';
      } else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
        icon = 'fa-cloud-showers-heavy';
        iconColor = 'text-sky-400';
        label = 'Pioggia';
      } else if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
        icon = 'fa-snowflake';
        iconColor = 'text-cyan-200';
        label = 'Neve';
      } else if (code >= 95 && code <= 99) {
        icon = 'fa-cloud-bolt';
        iconColor = 'text-amber-400';
        label = 'Temporale';
      }
    } else if (weather?.sunny === true) {
      icon = isNight ? 'fa-moon' : 'fa-sun';
      iconColor = isNight ? 'text-indigo-300' : 'text-amber-300';
      label = 'Sereno';
    } else if (weather?.sunny === false) {
      icon = 'fa-cloud';
      iconColor = 'text-slate-300';
      label = 'Nuvoloso';
    } else {
      icon = 'fa-temperature-half';
      iconColor = 'text-cyan-300';
      label = 'Esterno';
    }

    let tempColor = 'text-slate-100';
    if (tempNum !== null) {
      if (tempNum <= 5) tempColor = 'text-cyan-300';
      else if (tempNum <= 15) tempColor = 'text-sky-200';
      else if (tempNum <= 25) tempColor = 'text-emerald-200';
      else tempColor = 'text-orange-300';
    }

    const tempStr = tempNum !== null ? `${tempNum.toFixed(1)}°` : '--°';
    const cloudTxt = weather?.cloudCover != null ? ` · Nuvolosità ${Math.round(Number(weather.cloudCover))}%` : '';
    const tooltip = `Esterno: ${tempStr}C · ${label}${cloudTxt}`;
    return { icon, iconColor, label, tempStr, tempColor, tooltip };
  }

  renderClockWidgetHtml(dayPhase) {
    const now = new Date();
    const hh = now.getHours();
    const mm = now.getMinutes();
    const ss = now.getSeconds();
    const DAYS = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
    const MONTHS = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
    const dateStr = `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
    const timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const secStr = `:${String(ss).padStart(2, '0')}`;
    const secDeg = ss * 6;
    const minDeg = mm * 6 + ss * 0.1;
    const hourDeg = ((hh % 12) * 30) + (mm * 0.5);

    const ticks = Array.from({ length: 12 }, (_, i) => {
      const major = i % 3 === 0;
      return `<line x1="20" y1="${major ? 3.5 : 4.5}" x2="20" y2="${major ? 6.5 : 6}" stroke="${major ? '#94a3b8' : '#475569'}" stroke-width="${major ? 1.4 : 1}" transform="rotate(${i * 30} 20 20)" />`;
    }).join('');

    const wv = this.resolveWeatherVisual(window.homeData?.weather || {}, dayPhase?.id);

    return `
      <div class="inline-flex items-center gap-2.5 rounded-2xl bg-slate-900/85 backdrop-blur-md px-2.5 py-1.5 border ${dayPhase.clockBorder} shadow-lg">
        <!-- Quadrante Orologio Analogico Live -->
        <svg viewBox="0 0 40 40" class="w-9 h-9 shrink-0" aria-hidden="true">
          <circle cx="20" cy="20" r="18" fill="rgba(2,6,23,0.9)" stroke="${dayPhase.handAccent}" stroke-opacity="0.45" stroke-width="1.3" />
          ${ticks}
          <line id="fp-clock-hour" x1="20" y1="20" x2="20" y2="11" stroke="#f8fafc" stroke-width="2" stroke-linecap="round" transform="rotate(${hourDeg.toFixed(1)} 20 20)" />
          <line id="fp-clock-min" x1="20" y1="20" x2="20" y2="7.5" stroke="#cbd5e1" stroke-width="1.5" stroke-linecap="round" transform="rotate(${minDeg.toFixed(1)} 20 20)" />
          <line id="fp-clock-sec" x1="20" y1="22" x2="20" y2="6.5" stroke="${dayPhase.handAccent}" stroke-width="1" stroke-linecap="round" transform="rotate(${secDeg.toFixed(1)} 20 20)" />
          <circle cx="20" cy="20" r="1.8" fill="${dayPhase.handAccent}" />
        </svg>

        <!-- Orario Digitale + Data -->
        <div class="leading-tight">
          <div class="flex items-baseline gap-0.5 font-mono">
            <span id="fp-clock-time" class="text-sm sm:text-base font-black text-white tracking-tight">${timeStr}</span>
            <span id="fp-clock-sec-text" class="text-[10px] text-slate-400 font-semibold">${secStr}</span>
          </div>
          <div id="fp-clock-date" class="text-[10px] text-slate-400 font-medium">${dateStr}</div>
        </div>

        <div class="w-px h-7 bg-slate-700/70 shrink-0" aria-hidden="true"></div>

        <!-- Infografica Meteo & Temperatura Esterna -->
        <div id="fp-weather-widget" class="flex items-center gap-2 pr-0.5 leading-tight" title="${this.escapeSvgText(wv.tooltip)}">
          <div class="w-7 h-7 rounded-xl bg-slate-950/75 border border-slate-700/60 flex items-center justify-center shrink-0">
            <i class="fa-solid ${wv.icon} ${wv.iconColor} text-sm"></i>
          </div>
          <div>
            <div class="text-xs sm:text-sm font-black font-mono ${wv.tempColor} tracking-tight">${wv.tempStr}<span class="text-[10px] font-bold text-slate-400 ml-0.5">C</span></div>
            <div class="text-[10px] text-slate-400 font-medium">${wv.label}</div>
          </div>
        </div>
      </div>
    `;
  }

  setLayer(layer) {
    this.activeLayer = layer;
    this.render();
  }

  async loadHueScenes() {
    try {
      const res = await fetch('/api/hue/scenes');
      const json = await res.json();
      if (json.success) {
        window.hueScenesData = json.data;
        this.render();
      }
    } catch (_) {}
  }

  toggleHueDynamicMode() {
    this.hueDynamicMode = !this.hueDynamicMode;
    this.render();
  }

  async activateHueScene(sceneId) {
    try {
      const res = await fetch(`/api/hue/scenes/${encodeURIComponent(sceneId)}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dynamic: this.hueDynamicMode })
      });
      const json = await res.json();
      if (json.success) {
        if (typeof showToast === 'function') {
          showToast(`✨ Scena "${json.data?.scene?.name || 'Hue'}" attivata${this.hueDynamicMode ? ' (Dinamica)' : ''}!`, 'success');
        }
        if (typeof loadDashboard === 'function') await loadDashboard();
      } else {
        if (typeof showToast === 'function') showToast('Errore scena: ' + (json.error || 'Errore'), 'error');
      }
    } catch (e) {
      if (typeof showToast === 'function') showToast('Errore scena: ' + e.message, 'error');
    }
  }

  async setHueEffect(roomName, effect) {
    try {
      const res = await fetch('/api/hue/effect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomName: roomName || 'Salone', effect })
      });
      const json = await res.json();
      if (json.success) {
        const msg = effect === 'no_effect' ? 'Effetti speciali disattivati' : `Effetto "${effect}" attivato`;
        if (typeof showToast === 'function') showToast(`🕯️ ${msg}`, 'info');
        if (typeof loadDashboard === 'function') await loadDashboard();
      } else {
        if (typeof showToast === 'function') showToast('Errore effetto: ' + (json.error || 'Errore'), 'error');
      }
    } catch (e) {
      if (typeof showToast === 'function') showToast('Errore effetto: ' + e.message, 'error');
    }
  }

  getHueScenesForCurrentRoom() {
    const data = window.hueScenesData;
    if (!data || !data.byRoom) return [];
    if (!this.selectedRoom) {
      return (data.all || []).slice(0, 10);
    }
    const rNorm = this.selectedRoom.toLowerCase();
    let targetGroup = null;
    if (rNorm.includes('salone')) targetGroup = 'Salone';
    else if (rNorm.includes('letto')) targetGroup = 'Camera da letto';
    else if (rNorm.includes('studio') || rNorm.includes('cameretta')) targetGroup = 'Studio';
    else if (rNorm.includes('cucina')) targetGroup = 'Cucina';
    else if (rNorm.includes('ingresso')) targetGroup = data.byRoom['Ingresso'] ? 'Ingresso' : (data.byRoom['Salone'] ? 'Salone' : 'Corridoio');
    else if (rNorm.includes('corridoio')) targetGroup = 'Corridoio';

    if (targetGroup && data.byRoom[targetGroup]) {
      return data.byRoom[targetGroup];
    }
    for (const [k, list] of Object.entries(data.byRoom)) {
      if (k.toLowerCase().includes(rNorm) || rNorm.includes(k.toLowerCase())) {
        return list;
      }
    }
    return (data.all || []).slice(0, 8);
  }

  isPinInLayer(p, layer) {
    if (!layer || layer === 'all') return true;
    if (layer === 'lights') return p.category === 'light' || p.category === 'chandelier';
    if (layer === 'plugs') return p.category === 'plug' || p.category === 'appliance';
    if (layer === 'speakers') return p.category === 'speaker' || p.category === 'tv';
    if (layer === 'cameras') return p.category === 'camera';
    if (layer === 'valves') return p.category === 'valve';
    return true;
  }

  setBgStyle(style) {
    this.bgStyle = style;
    this.render();
  }

  setZoomPreset(preset) {
    this.zoomPreset = preset || 'all';
    this.selectedRoom = null;
    this.panX = 0;
    this.panY = 0;
    this.scale = 1;
    this.render();
  }

  setStatusFilter(status) {
    this.statusFilter = status || 'all';
    this.render();
  }

  setRightDrawerTab(tab) {
    this.rightDrawerTab = tab || 'devices';
    this.renderRightDrawer();
  }

  setSearchQuery(q) {
    this.searchQuery = (q || '').trim();
    this.renderRightDrawer(true);
  }

  toggleRightDrawer(forceState) {
    const rsb = document.getElementById('right-sidebar');
    if (!rsb) return;
    const isClosed = rsb.classList.contains('translate-x-full');
    const open = typeof forceState === 'boolean' ? forceState : isClosed;
    this.rightDrawerOpen = open;
    if (open) {
      document.getElementById('left-sidebar')?.classList.add('-translate-x-full');
      this.renderRightDrawer();
      rsb.classList.remove('translate-x-full');
    } else {
      rsb.classList.add('translate-x-full');
    }
    if (typeof window.updateSidebarBackdrop === 'function') window.updateSidebarBackdrop();
  }

  isPinActive(p) {
    if (p.category === 'valve') return Boolean(p.isHeating || (p.valvePercent || 0) > 15);
    if (p.category === 'camera') return !p.privacyMode;
    return Boolean(p.isOn || (Number(p.powerW) || 0) > 5);
  }

  isPinOffline(p) {
    return p.online === false || p.status === 'offline' || p.available === false;
  }

  syncLeftSidebarControls() {
    const styles = ['luxury', 'cad', 'light'];
    styles.forEach(s => {
      const btn = document.getElementById(`sb-style-${s}`);
      if (!btn) return;
      if (this.bgStyle === s) {
        const activeCls = s === 'cad' ? 'bg-cyan-600 text-white' : (s === 'light' ? 'bg-slate-200 text-slate-900' : 'bg-indigo-600 text-white');
        btn.className = `py-1.5 rounded-lg text-[11px] font-bold transition-all ${activeCls}`;
      } else {
        btn.className = 'py-1.5 rounded-lg text-[11px] font-bold text-slate-400 hover:text-white transition-all';
      }
    });

    const hmBadge = document.getElementById('sb-state-heatmap');
    if (hmBadge) {
      hmBadge.textContent = this.heatMapActive ? 'ON' : 'OFF';
      hmBadge.className = `text-[10px] font-mono px-1.5 py-0.5 rounded ${this.heatMapActive ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-400'}`;
    }

    const fnBadge = document.getElementById('sb-state-furniture');
    if (fnBadge) {
      fnBadge.textContent = this.showFurniture ? 'ON' : 'OFF';
      fnBadge.className = `text-[10px] font-mono px-1.5 py-0.5 rounded ${this.showFurniture ? 'bg-indigo-500/20 text-indigo-300' : 'bg-slate-800 text-slate-400'}`;
    }
  }

  toggleProximity() {
    this.showProximity = !this.showProximity;
    this.render();
  }

  toggleFurniture() {
    this.showFurniture = !this.showFurniture;
    this.render();
  }

  toggleHeatmap() {
    this.heatMapActive = !this.heatMapActive;
    if (typeof showToast === 'function') {
      showToast(this.heatMapActive ? '🔥 Heatmap Energetica Attiva' : '❄️ Heatmap Energetica Disattivata', 'info');
    }
    this.render();
  }

  zoomIn() {
    this.scale = Math.min(3.2, +(this.scale * 1.2).toFixed(2));
    this.applyTransform(true);
  }

  zoomOut() {
    this.scale = Math.max(0.85, +(this.scale / 1.2).toFixed(2));
    if (this.scale <= 1.05) {
      this.scale = 1;
      this.panX = 0;
      this.panY = 0;
    }
    this.applyTransform(true);
  }

  resetZoom() {
    this.panX = 0;
    this.panY = 0;
    this.scale = 1;
    this.zoomPreset = 'all';
    this.selectedRoom = null;
    this.applyTransform(true);
    this.render();
  }

  /**
   * Entra in modalità focus vettoriale per la stanza selezionata o torna alla vista casa.
   * Mantiene la sidebar destra nascosta di default per dare pieno spazio alla stanza.
   */
  selectRoom(roomName, openDrawer = false) {
    if (openDrawer && this.hasDragged) {
      this.hasDragged = false;
      return;
    }
    if (window.dragEditor?.editMode) return;
    const nextRoom = roomName || null;
    this.selectedRoom = nextRoom;
    this.panX = 0;
    this.panY = 0;
    this.scale = 1;
    if (nextRoom && !openDrawer && this.rightDrawerOpen) {
      this.toggleRightDrawer(false);
    } else if (openDrawer && nextRoom) {
      this.rightDrawerTab = 'devices';
      this.toggleRightDrawer(true);
    }
    this.render();
  }

  exitRoomFocus() {
    this.selectRoom(null, false);
  }

  // Alias per retrocompatibilità
  zoomToRoom(roomName) {
    this.selectRoom(roomName);
  }

  escapeSvgText(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  formatFocusDeviceName(p) {
    const clean = String(p?.name || `Pin #${p?.pin || ''}`)
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/^Termovalvola\s+/i, 'Valvola ')
      .replace(/^Purificatore\s+/i, '')
      .replace(/^Stampante\s+/i, '')
      .trim();
    return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean;
  }

  computeRoomTelemetrySummary(roomId, pins = []) {
    const roomPins = pins.filter(p => p.room === roomId);
    const activeLights = roomPins.filter(p => (p.category === 'light' || p.category === 'chandelier') && p.isOn).length;
    const totalLights = roomPins.filter(p => p.category === 'light' || p.category === 'chandelier').length;
    const roomWatts = roomPins.reduce((acc, p) => {
      if (p.linkedPlugPin && roomPins.some(rp => rp.pin === p.linkedPlugPin)) return acc;
      return acc + (Number(p.powerW) || 0);
    }, 0);
    const valveTemps = roomPins
      .filter(p => p.category === 'valve' && typeof p.temperature === 'number' && !Number.isNaN(p.temperature))
      .map(p => p.temperature);
    const fallbackTemps = roomPins
      .filter(p => typeof (p.temperature ?? p.temperatureC) === 'number' && !Number.isNaN(p.temperature ?? p.temperatureC))
      .map(p => p.temperature ?? p.temperatureC);
    const tempList = valveTemps.length > 0 ? valveTemps : fallbackTemps;
    const roomTemp = tempList.length > 0
      ? +(tempList.reduce((a, b) => a + b, 0) / tempList.length).toFixed(1)
      : null;
    return { roomPins, activeLights, totalLights, roomWatts, roomTemp };
  }

  isBoxAutoVisible(pins = []) {
    const isModOn = typeof window.isModuleEnabled === 'function' ? window.isModuleEnabled : () => true;
    const list = Array.isArray(pins) ? pins : (window.homeData?.spatial?.pins || []);
    return isModOn('volvo_ev') || isModOn('abb_wallbox') || list.some((p) => p.room === 'Box Auto');
  }

  getVisibleRooms(pins = []) {
    const showBox = this.isBoxAutoVisible(pins);
    return ARCHITECTURAL_ROOMS.filter((r) => r.id !== 'Box Auto' || showBox);
  }

  buildRoomFloorFill(r, isCad, isLight, isSelected = false) {
    if (isCad) return isSelected ? 'rgba(14, 165, 233, 0.28)' : 'rgba(15, 23, 42, 0.85)';
    if (r.floorType === 'garage') {
      if (isLight) return isSelected ? '#94a3b8' : '#cbd5e1';
      return isSelected ? '#1e293b' : '#111827';
    }
    if (isLight) {
      return r.floorType === 'parquet' ? 'url(#floorParquetLight)' : (r.floorType === 'tile' ? 'url(#floorTileLight)' : 'url(#floorDeck)');
    }
    return r.floorType === 'parquet' ? 'url(#floorParquet)' : (r.floorType === 'tile' ? 'url(#floorTile)' : 'url(#floorDeck)');
  }

  updateCursorState() {
    const container = document.getElementById('floorplan-touch-viewport');
    if (!container) return;
    if (window.dragEditor?.editMode) {
      container.style.cursor = 'default';
      return;
    }
    if (this.scale > 1.05) {
      container.style.cursor = this.isPanning ? 'grabbing' : 'grab';
    } else {
      container.style.cursor = 'default';
    }
  }

  applyTransform(smooth = true) {
    const layer = document.getElementById('floorplan-panzoom-layer');
    if (layer) {
      layer.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
      layer.style.transformOrigin = 'center center';
      layer.style.transition = smooth ? 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)' : 'none';
    }
    this.updateCursorState();
  }

  initPanZoomListeners() {
    const container = document.getElementById('floorplan-touch-viewport');
    if (!container || container.dataset.panZoomBound === 'true') return;
    container.dataset.panZoomBound = 'true';

    // 1. Gestione rotellina & pinch-to-zoom touchpad senza zoom dell'intera pagina
    container.addEventListener('wheel', (e) => {
      // Se e.ctrlKey è true: pinch-to-zoom con due dita sul touchpad (o Ctrl + rotellina mouse)
      if (e.ctrlKey) {
        e.preventDefault(); // BLOCCA il full-window zoom del browser!
        const factor = e.deltaY < 0 ? 1.06 : 0.94;
        this.scale = Math.max(0.85, Math.min(3.2, +(this.scale * factor).toFixed(2)));
        if (this.scale <= 1.05) {
          this.panX = 0;
          this.panY = 0;
        }
        this.applyTransform(false);
        return;
      }

      // Se la piantina è ingrandita (scale > 1.05), la rotellina sposta verticalmente la piantina
      if (this.scale > 1.05) {
        e.preventDefault();
        this.panY -= e.deltaY * 0.8;
        const maxPanY = (this.scale - 1) * 850;
        const maxPanX = (this.scale - 1) * 500;
        this.panY = Math.max(-maxPanY, Math.min(maxPanY, this.panY));
        this.panX = Math.max(-maxPanX, Math.min(maxPanX, this.panX));
        this.applyTransform(false);
        return;
      }

      // Se e.ctrlKey è false e scale <= 1.05: normale scorrimento verticale della pagina
      // NON chiamare preventDefault() -> la pagina web scorre fluidamente!
    }, { passive: false });

    // 2. Drag con il mouse quando ingrandita (scale > 1.05)
    container.addEventListener('mousedown', (e) => {
      if (window.dragEditor?.editMode || e.target.closest('.spatial-pin-item')) return;
      if (this.scale > 1.05) {
        this.isPanning = true;
        this.hasDragged = false;
        this.startPan = { x: e.clientX - this.panX, y: e.clientY - this.panY };
        this.startClient = { x: e.clientX, y: e.clientY };
        this.updateCursorState();
      }
    });

    if (!this._windowListenersBound) {
      this._windowListenersBound = true;

      window.addEventListener('mousemove', (e) => {
        if (!this.isPanning) return;
        if (Math.hypot(e.clientX - this.startClient.x, e.clientY - this.startClient.y) > 4) {
          this.hasDragged = true;
        }
        this.panX = e.clientX - this.startPan.x;
        this.panY = e.clientY - this.startPan.y;
        const maxPanY = (this.scale - 1) * 850;
        const maxPanX = (this.scale - 1) * 500;
        this.panY = Math.max(-maxPanY, Math.min(maxPanY, this.panY));
        this.panX = Math.max(-maxPanX, Math.min(maxPanX, this.panX));
        this.applyTransform(false);
      });

      window.addEventListener('mouseup', () => {
        if (this.isPanning) {
          this.isPanning = false;
          this.updateCursorState();
          this.applyTransform(true);
        }
      });
    }

    // 3. Supporto touch mobile/tablet
    container.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length === 2) {
        this.touchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
      }
    }, { passive: true });

    container.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches.length === 2 && this.touchStartDist > 0) {
        e.preventDefault();
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const factor = dist / this.touchStartDist;
        this.scale = Math.max(0.85, Math.min(3.2, +(this.scale * (factor > 1 ? 1.03 : 0.97)).toFixed(2)));
        this.touchStartDist = dist;
        this.applyTransform(false);
      }
    }, { passive: false });

    container.addEventListener('touchend', () => {
      this.touchStartDist = 0;
      if (this.scale <= 1.05) {
        this.panX = 0;
        this.panY = 0;
        this.applyTransform(true);
      }
    });
  }

  renderFurnitureItemSvg(item, { strokeCol, fillSoft, fillAccent, isFurnEdit, selectedId }) {
    const w = Math.max(12, Number(item.width) || 40);
    const h = Math.max(12, Number(item.height) || 40);
    const hw = +(w / 2).toFixed(1);
    const hh = +(h / 2).toFixed(1);
    const isSel = isFurnEdit && selectedId === item.id;
    let body = '';

    switch (item.type) {
      case 'double_bed':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="6" fill="${fillAccent}" stroke-width="2" />
          <rect x="${-hw}" y="${-hh}" width="${Math.min(16, w * 0.12)}" height="${h}" rx="3" fill="${strokeCol}" opacity="0.4" />
          <rect x="${-hw + 18}" y="${-hh + 10}" width="${Math.max(14, w * 0.18)}" height="${Math.max(18, h * 0.36)}" rx="5" fill="${fillSoft}" />
          <rect x="${-hw + 18}" y="${hh - 10 - Math.max(18, h * 0.36)}" width="${Math.max(14, w * 0.18)}" height="${Math.max(18, h * 0.36)}" rx="5" fill="${fillSoft}" />
          <line x1="${-hw + w * 0.4}" y1="${-hh + 2}" x2="${-hw + w * 0.4}" y2="${hh - 2}" stroke-dasharray="4 3" />
        `;
        break;
      case 'single_bed':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="5" fill="${fillAccent}" />
          <rect x="${-hw + 6}" y="${-hh + 6}" width="${Math.max(14, w - 12)}" height="${Math.min(24, h * 0.22)}" rx="4" fill="${fillSoft}" />
        `;
        break;
      case 'nightstand':
        body = `<rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillAccent}" />`;
        break;
      case 'wardrobe':
      case 'walkin_rack':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="3" fill="${fillAccent}" />
          ${w >= h
            ? `<line x1="${-hw + 4}" y1="0" x2="${hw - 4}" y2="0" stroke-dasharray="3 3" />`
            : `<line x1="0" y1="${-hh + 4}" x2="0" y2="${hh - 4}" stroke-dasharray="3 3" />`}
        `;
        break;
      case 'desk_l': {
        const armW = Math.round(w * 0.36);
        const armH = Math.round(h * 0.56);
        body = `<path d="M ${-hw} ${-hh} L ${hw} ${-hh} L ${hw} ${-hh + armH} L ${-hw + armW} ${-hh + armH} L ${-hw + armW} ${hh} L ${-hw} ${hh} Z" fill="${fillAccent}" />`;
        break;
      }
      case 'sofa_l': {
        const arm = Math.round(Math.min(w, h) * 0.3);
        body = `<path d="M ${-hw} ${-hh} L ${hw} ${-hh} L ${hw} ${-hh + arm} L ${-hw + arm} ${-hh + arm} L ${-hw + arm} ${hh} L ${-hw} ${hh} Z" fill="${fillAccent}" stroke-width="2" />`;
        break;
      }
      case 'sofa':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="8" fill="${fillAccent}" stroke-width="1.8" />
          <line x1="${-hw + 6}" y1="${-hh + 10}" x2="${hw - 6}" y2="${-hh + 10}" stroke-dasharray="3 3" opacity="0.6" />
        `;
        break;
      case 'rug':
        body = `<rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="8" fill="${fillSoft}" stroke-dasharray="4 4" />`;
        break;
      case 'tv_unit':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillAccent}" stroke-width="2" />
          <line x1="${hw - 2}" y1="${-hh + 14}" x2="${hw - 2}" y2="${hh - 14}" stroke="#a855f7" stroke-width="4" />
        `;
        break;
      case 'round_pouf':
      case 'dining_table_round':
      case 'outdoor_table':
        body = `<circle cx="0" cy="0" r="${Math.min(hw, hh)}" fill="${fillAccent}" />`;
        break;
      case 'kitchen_l': {
        const topH = Math.round(h * 0.19);
        const sideW = Math.round(w * 0.23);
        body = `<path d="M ${-hw} ${-hh} L ${hw} ${-hh} L ${hw} ${hh} L ${hw - sideW} ${hh} L ${hw - sideW} ${-hh + topH} L ${-hw} ${-hh + topH} Z" fill="${fillAccent}" stroke-width="1.8" />`;
        break;
      }
      case 'stove_unit':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillSoft}" />
          <circle cx="${-hw * 0.4}" cy="${-hh * 0.4}" r="5.5" />
          <circle cx="${hw * 0.4}" cy="${-hh * 0.4}" r="5.5" />
          <circle cx="${-hw * 0.4}" cy="${hh * 0.4}" r="5.5" />
          <circle cx="${hw * 0.4}" cy="${hh * 0.4}" r="5.5" />
        `;
        break;
      case 'sink_unit':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillAccent}" />
          <rect x="${-hw + 5}" y="${-hh + 5}" width="${w - 10}" height="${h - 10}" rx="3" fill="${fillSoft}" />
        `;
        break;
      case 'shower':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillAccent}" />
          <line x1="${-hw}" y1="${-hh}" x2="${hw}" y2="${hh}" stroke-opacity="0.4" />
          <line x1="${hw}" y1="${-hh}" x2="${-hw}" y2="${hh}" stroke-opacity="0.4" />
        `;
        break;
      case 'bathtub':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="10" fill="${fillAccent}" />
          <rect x="${-hw + 8}" y="${-hh + 10}" width="${w - 16}" height="${h - 20}" rx="18" fill="${fillSoft}" />
        `;
        break;
      case 'vanity_double':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillAccent}" />
          <circle cx="${-hw * 0.45}" cy="0" r="${Math.min(10, hh * 0.65)}" />
          <circle cx="${hw * 0.45}" cy="0" r="${Math.min(10, hh * 0.65)}" />
        `;
        break;
      case 'vanity_single':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillSoft}" />
          <ellipse cx="0" cy="0" rx="${Math.max(6, hw * 0.55)}" ry="${Math.max(8, hh * 0.58)}" />
        `;
        break;
      case 'washer_dryer':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="6" fill="${fillAccent}" stroke-width="1.8" />
          <circle cx="0" cy="0" r="${Math.min(hw, hh) * 0.62}" fill="none" stroke-dasharray="4 2" />
        `;
        break;
      case 'garage_shelf':
      case 'workbench':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="2" fill="${fillAccent}" />
          <line x1="${-hw}" y1="${-hh * 0.35}" x2="${hw}" y2="${-hh * 0.35}" stroke-dasharray="3 2" />
          <line x1="${-hw}" y1="${hh * 0.35}" x2="${hw}" y2="${hh * 0.35}" stroke-dasharray="3 2" />
        `;
        break;
      case 'planter':
        body = `<rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="rgba(16, 185, 129, 0.25)" stroke="#10b981" />`;
        break;
      case 'boiler_cabinet':
      case 'custom_box':
        body = `
          <rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="4" fill="${fillAccent}" stroke-width="1.8" />
          <text x="0" y="4" text-anchor="middle" fill="${strokeCol}" font-size="10" font-weight="bold" stroke="none">${this.escapeSvgText((item.label || '').slice(0, 12))}</text>
        `;
        break;
      default:
        body = `<rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx="6" fill="${fillAccent}" />`;
        break;
    }

    const interactiveAttrs = isFurnEdit
      ? `class="cursor-move" pointer-events="all" onmousedown="window.dragEditor.startFurnitureDrag('${item.id}', event)" ontouchstart="window.dragEditor.startFurnitureDrag('${item.id}', event)" onclick="window.dragEditor.selectFurniture('${item.id}', event)"`
      : '';
    const selRect = isSel
      ? `<rect x="${-hw - 4}" y="${-hh - 4}" width="${w + 8}" height="${h + 8}" rx="6" fill="none" stroke="#22d3ee" stroke-width="2" stroke-dasharray="5 3" />`
      : '';

    return `
      <g id="spatial-furn-group-${item.id}" data-furn-id="${item.id}" transform="translate(${item.cx}, ${item.cy}) rotate(${item.rotation || 0})" ${interactiveAttrs}>
        ${selRect}
        ${body}
      </g>
    `;
  }

  buildVectorFurniture(isCad, isLight, pins = []) {
    const strokeCol = isCad ? '#38bdf8' : isLight ? '#64748b' : '#94a3b8';
    const fillSoft = isCad ? 'rgba(14, 116, 144, 0.18)' : isLight ? 'rgba(226, 232, 240, 0.7)' : 'rgba(15, 23, 42, 0.55)';
    const fillAccent = isCad ? 'rgba(56, 189, 248, 0.22)' : isLight ? 'rgba(203, 213, 225, 0.85)' : 'rgba(30, 41, 59, 0.75)';
    const op = isCad ? '0.65' : '0.85';
    const showBoxAuto = this.isBoxAutoVisible(pins);
    const isFurnEdit = Boolean(window.dragEditor?.editMode && window.dragEditor?.editorSubMode === 'furniture');
    const selectedId = window.dragEditor?.selectedFurnitureId || null;

    const evPin = Array.isArray(pins) ? pins.find((p) => p.category === 'ev') : null;
    const carPresent = !evPin || evPin.isAtHome !== false || evPin.cableConnected || evPin.isCharging;
    const isCharging = Boolean(evPin && evPin.isCharging);
    const boxAutoSvg = showBoxAuto ? `
        <!-- Pertinenza Box Auto (Stallo & Telemetria Dinamica #57/#58) -->
        <rect x="86" y="550" width="88" height="176" rx="6" fill="none" stroke="${strokeCol}" stroke-dasharray="6 5" opacity="0.45" />
        <rect x="146" y="504" width="20" height="12" rx="2.5" fill="#0f172a" stroke="${isCharging ? '#10b981' : '#38bdf8'}" stroke-width="1.6" />
        ${carPresent ? `
          <g>
            <rect x="92" y="558" width="76" height="160" rx="18" fill="${isLight ? '#334155' : '#1e293b'}" stroke="${isCharging ? '#10b981' : '#38bdf8'}" stroke-width="1.8" />
            <rect x="100" y="582" width="60" height="24" rx="6" fill="rgba(56, 189, 248, 0.25)" stroke="${strokeCol}" stroke-width="1" />
            <rect x="102" y="610" width="56" height="62" rx="8" fill="rgba(15, 23, 42, 0.85)" stroke="#64748b" stroke-width="1" />
            <rect x="104" y="676" width="52" height="18" rx="5" fill="rgba(56, 189, 248, 0.2)" stroke="${strokeCol}" stroke-width="1" />
            <line x1="97" y1="564" x2="110" y2="564" stroke="#e0f2fe" stroke-width="2.2" />
            <line x1="150" y1="564" x2="163" y2="564" stroke="#e0f2fe" stroke-width="2.2" />
          </g>
          ${isCharging ? `
            <path d="M 156 516 C 166 535, 162 552, 152 566" fill="none" stroke="#10b981" stroke-width="2.6" stroke-dasharray="5 3">
              <animate attributeName="stroke-dashoffset" from="16" to="0" dur="1.1s" repeatCount="indefinite" />
            </path>
          ` : ''}
        ` : `
          <text x="130" y="642" text-anchor="middle" fill="${strokeCol}" font-size="9" font-weight="bold" stroke="none" opacity="0.7">AUTO FUORI BOX</text>
        `}
    ` : '';

    const items = (window.homeData?.spatial?.furniture?.items || [])
      .filter((item) => item.room !== 'Box Auto' || showBoxAuto)
      .slice()
      .sort((a, b) => (a.zOrder ?? 1) - (b.zOrder ?? 1));

    const dynamicFurnitureSvg = items.map((item) => this.renderFurnitureItemSvg(item, {
      strokeCol,
      fillSoft,
      fillAccent,
      isFurnEdit,
      selectedId
    })).join('');

    return `
      <g opacity="${op}" pointer-events="${isFurnEdit ? 'auto' : 'none'}" stroke="${strokeCol}" stroke-width="1.5" fill="${fillSoft}">
        ${dynamicFurnitureSvg}
        <g pointer-events="none">${boxAutoSvg}</g>
      </g>
    `;
  }

  buildWallsAndOpenings(isCad, isLight, showBoxAuto = true) {
    const wallStroke = isCad ? '#38bdf8' : isLight ? '#0f172a' : '#f8fafc';
    const wallFill = isCad ? '#0ea5e9' : isLight ? '#334155' : '#cbd5e1';
    const doorCol = isCad ? '#22d3ee' : isLight ? '#d97706' : '#fbbf24';
    const winCol = '#38bdf8';

    return `
      <g pointer-events="none">
        <g stroke="${wallStroke}" stroke-width="7" stroke-linecap="square" fill="none" opacity="0.92">
          <path d="M 240 55 L 735 55 L 735 455" />
          <path d="M 240 55 L 240 492" />
          <path d="M 530 55 L 530 252" />
          <path d="M 240 320 L 405 320 M 462 320 L 492 320" />
          <path d="M 492 252 L 605 252 M 685 252 L 735 252" />
          <path d="M 492 252 L 492 455" />
          <path d="M 492 455 L 510 455 M 558 455 L 750 455 M 800 455 L 815 455" />
          <path d="M 240 492 L 390 492" />
          <path d="M 390 320 L 390 355 M 390 405 L 390 680 M 390 738 L 390 768" />
          <path d="M 815 455 L 815 758 L 538 758" />
          <path d="M 600 455 L 600 485 M 600 535 L 600 592 L 815 592" />
          <path d="M 452 518 L 472 518 M 516 518 L 538 518 L 538 665 L 452 665 L 452 518" />
          <path d="M 538 665 L 538 758" />
          <path d="M 235 768 L 390 768" />
          <path d="M 235 768 L 235 1222 L 748 1222 L 748 758" />
          <path d="M 538 835 L 538 1010 L 648 1010 M 734 1010 L 748 1010" />
          <path d="M 640 1010 L 640 1112 L 624 1112 M 558 1112 L 538 1112 L 538 1222" />
        </g>
        <g stroke="${wallFill}" stroke-width="4" stroke-linecap="square" fill="none">
          <path d="M 240 55 L 735 55 L 735 455 L 815 455 L 815 758 L 748 758 L 748 1222 L 235 1222 L 235 768 L 390 768 L 390 492 L 240 492 Z" />
        </g>
        ${showBoxAuto ? `
          <g stroke="${wallStroke}" stroke-width="6.5" stroke-linecap="square" fill="none" opacity="0.92">
            <path d="M 55 500 L 205 500 L 205 755 L 188 755 M 72 755 L 55 755 Z" />
          </g>
          <g stroke="${wallFill}" stroke-width="3.5" stroke-linecap="square" fill="none">
            <path d="M 55 500 L 205 500 L 205 755 L 188 755 M 72 755 L 55 755 Z" />
          </g>
          <line x1="72" y1="755" x2="188" y2="755" stroke="${doorCol}" stroke-width="3.5" stroke-dasharray="8 5" />
          <path d="M 118 776 L 130 764 L 142 776 M 130 764 L 130 786" stroke="${doorCol}" stroke-width="1.6" fill="none" opacity="0.85" />
          <text x="130" y="490" text-anchor="middle" fill="${wallFill}" font-size="8.5" font-weight="bold" letter-spacing="1" opacity="0.75">PERTINENZA · BOX AUTO</text>
        ` : ''}
        <g stroke="${winCol}" stroke-width="5" opacity="0.95">
          <line x1="274" y1="55" x2="338" y2="55" />
          <line x1="418" y1="55" x2="482" y2="55" />
          <line x1="605" y1="252" x2="685" y2="252" />
          <line x1="750" y1="455" x2="800" y2="455" />
          <line x1="648" y1="1010" x2="734" y2="1010" />
          <line x1="335" y1="1222" x2="485" y2="1222" />
          <line x1="558" y1="1112" x2="624" y2="1112" />
        </g>
        <g stroke="${doorCol}" stroke-width="1.8" fill="none" opacity="0.85">
          <line x1="462" y1="320" x2="462" y2="265" stroke-width="2.5" />
          <path d="M 462 265 A 57 57 0 0 0 405 320" stroke-dasharray="4 3" />
          <line x1="390" y1="355" x2="342" y2="355" stroke-width="2.5" />
          <path d="M 342 355 A 48 48 0 0 0 390 405" stroke-dasharray="4 3" />
          <line x1="510" y1="455" x2="510" y2="408" stroke-width="2.5" />
          <path d="M 510 408 A 47 47 0 0 1 558 455" stroke-dasharray="4 3" />
          <line x1="600" y1="485" x2="648" y2="485" stroke-width="2.5" />
          <path d="M 648 485 A 48 48 0 0 1 600 535" stroke-dasharray="4 3" />
          <line x1="544" y1="592" x2="544" y2="642" stroke-width="2.5" />
          <path d="M 544 642 A 50 50 0 0 0 594 592" stroke-dasharray="4 3" />
          <line x1="390" y1="680" x2="445" y2="695" stroke="#22d3ee" stroke-width="3.5" />
          <path d="M 445 695 A 58 58 0 0 1 390 738" stroke="#22d3ee" stroke-dasharray="4 3" />
          <line x1="538" y1="766" x2="594" y2="766" stroke-width="2.5" />
          <path d="M 594 766 A 68 68 0 0 1 538 834" stroke-dasharray="4 3" />
        </g>
      </g>
    `;
  }

  buildPinVisualMeta(p, isSelected) {
    let fill = '#0f172a';
    let stroke = '#334155';
    let iconColor = '#94a3b8';
    let iconGlyph = '&#xf108;';
    let subBadge = '';

    if (p.category === 'chandelier') {
      iconGlyph = '&#xe2ca;';
      if (p.isOn) {
        iconColor = '#f59e0b';
        fill = '#451a03';
        stroke = isSelected ? '#22d3ee' : '#f59e0b';
        subBadge = `${p.activeBulbs || 0}/${p.totalBulbs || 0}💡`;
      } else {
        iconColor = '#64748b';
        stroke = isSelected ? '#22d3ee' : '#334155';
      }
    } else if (p.category === 'light' && p.twinklyId) {
      iconGlyph = '&#xf1bb;';
      if (!p.online) {
        iconColor = '#64748b';
        fill = '#0f172a';
        stroke = isSelected ? '#22d3ee' : '#334155';
        subBadge = 'OFFLINE';
      } else if (p.isOn) {
        const activeHex = /^#[0-9a-f]{6}$/i.test(String(p.colorHex || '')) ? p.colorHex : '#10b981';
        iconColor = activeHex;
        fill = '#064e3b';
        stroke = isSelected ? '#22d3ee' : activeHex;
        subBadge = p.brightness !== undefined ? `${p.brightness}%` : 'ON';
      } else {
        iconColor = '#64748b';
        fill = '#0f172a';
        stroke = isSelected ? '#22d3ee' : '#334155';
        subBadge = 'OFF';
      }
    } else if (p.category === 'light') {
      iconGlyph = '&#xf0eb;';
      if (p.isOn) {
        const activeHueHex = /^#[0-9a-f]{6}$/i.test(String(p.colorHex || '')) ? p.colorHex : null;
        iconColor = activeHueHex || '#fde047';
        fill = '#422006';
        stroke = isSelected ? '#22d3ee' : (activeHueHex || '#facc15');
        subBadge = p.brightness ? `${p.brightness}%` : 'ON';
      } else {
        iconColor = '#64748b';
        stroke = isSelected ? '#22d3ee' : '#334155';
      }
    } else if (p.category === 'plug') {
      iconGlyph = '&#xf1e6;';
      const power = Number(p.powerW) || 0;
      if (power > 15) {
        iconColor = '#38bdf8';
        fill = '#082f49';
        stroke = isSelected ? '#22d3ee' : '#38bdf8';
        subBadge = `${Math.round(power)}W`;
      } else if (p.isOn) {
        iconColor = '#38bdf8';
        stroke = isSelected ? '#22d3ee' : '#0284c7';
        subBadge = power > 0 ? `${Math.round(power)}W` : 'ON';
      } else {
        iconColor = '#475569';
        stroke = isSelected ? '#22d3ee' : '#334155';
      }
    } else if (p.category === 'valve') {
      iconGlyph = '&#xf769;';
      const isHeating = Boolean(p.isHeating || (Number(p.valvePercent) > 15));
      if (isHeating) {
        iconColor = '#fb923c';
        fill = '#431407';
        stroke = isSelected ? '#22d3ee' : '#f97316';
      } else {
        stroke = isSelected ? '#22d3ee' : '#334155';
      }
      const optIcon = p.optBadge === 'solar_trim' ? '☀️'
        : (p.optBadge === 'eco_away' ? '🍃'
          : (p.optBadge === 'night_shift' ? '🌙'
            : (p.optBadge === 'window_pause' ? '🪟' : '')));
      if (p.optBadge === 'window_pause') stroke = isSelected ? '#22d3ee' : '#06b6d4';
      const baseBadge = (p.temperature && p.setpoint) ? `${p.temperature}°/${p.setpoint}°` : `${p.setpoint || p.temperature || 20.5}°`;
      subBadge = optIcon ? `${optIcon}${baseBadge}` : baseBadge;
    } else if (p.category === 'camera') {
      if (p.privacyMode) {
        iconGlyph = '&#xf070;';
        iconColor = '#64748b';
        fill = '#1e293b';
        stroke = isSelected ? '#22d3ee' : '#475569';
        subBadge = 'PRIV';
      } else {
        iconGlyph = '&#xf03d;';
        iconColor = '#d946ef';
        fill = '#3b0764';
        stroke = isSelected ? '#22d3ee' : '#e879f9';
        subBadge = 'LIVE';
      }
    } else if (p.category === 'speaker') {
      iconGlyph = '&#xf028;';
      iconColor = '#eab308';
      fill = '#1e293b';
      stroke = isSelected ? '#22d3ee' : '#ca8a04';
      subBadge = 'Nest';
    } else if (p.category === 'tv') {
      iconGlyph = p.soundbarId ? '&#xf028;' : '&#xf26c;';
      iconColor = '#a855f7';
      fill = '#2e1065';
      stroke = isSelected ? '#22d3ee' : '#c084fc';
      if (p.soundbarId) {
        subBadge = p.muted ? 'MUTO' : (p.volumePct != null ? `${p.volumePct}%` : (p.isOn ? 'ON' : 'STBY'));
      } else if (p.smartthingsTvId) {
        subBadge = p.isOn ? (p.inputSource ? String(p.inputSource).slice(0, 5).toUpperCase() : 'ON') : 'OFF';
      } else {
        subBadge = p.syncBoxId
          ? (p.isOn ? (p.syncBox?.mode ? String(p.syncBox.mode).toUpperCase().slice(0, 4) : 'SYNC') : 'SYNC')
          : 'TV';
      }
    } else if (p.category === 'sensor' && p.shellyDoorId) {
      iconGlyph = p.isOpen ? '&#xf52b;' : '&#xf52a;';
      if (p.isOpen) {
        iconColor = '#fbbf24';
        fill = '#78350f';
        stroke = isSelected ? '#22d3ee' : '#f59e0b';
      } else {
        iconColor = '#34d399';
        fill = '#064e3b';
        stroke = isSelected ? '#22d3ee' : '#10b981';
      }
      subBadge = p.isOpen ? 'APERTA' : 'CHIUSA';
    } else if (p.category === 'sensor') {
      iconGlyph = '&#xf09e;';
      if (p.motion) {
        iconColor = '#34d399';
        fill = '#065f46';
        stroke = isSelected ? '#22d3ee' : '#10b981';
        subBadge = 'MOV';
      } else {
        iconColor = '#10b981';
        fill = '#064e3b';
        stroke = isSelected ? '#22d3ee' : '#34d399';
        if (p.temperature) subBadge = `${p.temperature}°`;
      }
    } else if (p.category === 'climate') {
      if (p.isDyson) {
        iconGlyph = '&#xf863;';
        if (p.isOn) {
          iconColor = '#34d399';
          fill = '#064e3b';
          stroke = isSelected ? '#22d3ee' : '#10b981';
          subBadge = p.temperatureC !== null && p.temperatureC !== undefined ? `${p.temperatureC}°` : 'ON';
        } else {
          iconColor = '#64748b';
          stroke = isSelected ? '#22d3ee' : '#334155';
          subBadge = p.temperatureC !== null && p.temperatureC !== undefined ? `${p.temperatureC}°` : 'OFF';
        }
      } else {
        if (p.isOn) {
          const isHeatMode = String(p.mode || '').toLowerCase() === 'heat';
          iconColor = isHeatMode ? '#fb923c' : '#38bdf8';
          fill = isHeatMode ? '#431407' : '#082f49';
          stroke = isSelected ? '#22d3ee' : (isHeatMode ? '#f97316' : '#0ea5e9');
          subBadge = p.targetTemperature != null ? `${p.targetTemperature}°` : 'ON';
        } else {
          iconColor = '#64748b';
          stroke = isSelected ? '#22d3ee' : '#334155';
          subBadge = p.temperature != null ? `${p.temperature}°` : 'OFF';
        }
      }
    } else if (p.category === 'appliance') {
      iconGlyph = p.thinqRole === 'dryer' ? '&#xf72e;' : '&#xf2e7;';
      if (p.isRunning) {
        iconColor = '#34d399';
        fill = '#064e3b';
        stroke = isSelected ? '#22d3ee' : '#10b981';
        subBadge = p.remainFormatted || 'ON';
      } else if (p.online) {
        iconColor = '#38bdf8';
        fill = '#082f49';
        stroke = isSelected ? '#22d3ee' : '#0284c7';
        subBadge = p.statusCode === 'END' ? 'FINE' : 'ON';
      } else {
        iconColor = '#64748b';
        stroke = isSelected ? '#22d3ee' : '#334155';
        subBadge = 'OFF';
      }
    } else if (p.category === 'ev') {
      iconGlyph = '&#xf5e4;';
      if (p.isCharging) {
        iconColor = '#34d399';
        fill = '#064e3b';
        stroke = isSelected ? '#22d3ee' : '#10b981';
      } else if (p.isClimateOn) {
        iconColor = '#38bdf8';
        fill = '#0c4a6e';
        stroke = isSelected ? '#22d3ee' : '#0ea5e9';
      } else if (p.online) {
        iconColor = '#22d3ee';
        fill = '#0f172a';
        stroke = isSelected ? '#22d3ee' : '#0891b2';
      } else {
        iconColor = '#64748b';
        stroke = isSelected ? '#22d3ee' : '#334155';
      }
      subBadge = p.batteryPct != null ? `${p.batteryPct}%` : 'EV';
    } else if (p.category === 'wallbox') {
      iconGlyph = '&#xf5e7;';
      if (p.isCharging) {
        iconColor = '#34d399';
        fill = '#064e3b';
        stroke = isSelected ? '#22d3ee' : '#10b981';
        subBadge = `${p.powerKw || 0}kW`;
      } else if (p.cablePlugged) {
        iconColor = '#38bdf8';
        fill = '#0c4a6e';
        stroke = isSelected ? '#22d3ee' : '#0ea5e9';
        subBadge = `${p.maxAmps || 16}A`;
      } else if (p.online) {
        iconColor = '#94a3b8';
        fill = '#0f172a';
        stroke = isSelected ? '#22d3ee' : '#475569';
        subBadge = `${p.maxAmps || 16}A`;
      } else {
        iconColor = '#64748b';
        stroke = isSelected ? '#22d3ee' : '#334155';
        subBadge = 'OFF';
      }
    } else if (p.category === 'printer') {
      iconGlyph = '&#xf02f;';
      if (p.online) {
        iconColor = p.statusCode === 'error' ? '#f43f5e' : '#34d399';
        fill = p.statusCode === 'error' ? '#4c0519' : '#064e3b';
        stroke = isSelected ? '#22d3ee' : (p.statusCode === 'error' ? '#fb7185' : '#10b981');
        subBadge = typeof p.tonerPercent === 'number' ? `${p.tonerPercent}%` : 'ON';
      } else {
        iconColor = '#64748b';
        stroke = isSelected ? '#22d3ee' : '#334155';
        subBadge = 'OFF';
      }
    }

    return { fill, stroke, iconColor, iconGlyph, subBadge };
  }

  renderPinVectorIcon(p, iconColor, iconGlyph, isRoomFocused) {
    const scaleAttr = isRoomFocused ? 'transform="scale(0.92)"' : '';
    if (p.category === 'chandelier') {
      return `
        <g class="fp-pin-icon" ${scaleAttr} fill="none" stroke="${iconColor}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">
          <line x1="0" y1="-7.5" x2="0" y2="-3.5" />
          <path d="M -6.5 1.5 Q -6.5 -3.5 0 -3.5 Q 6.5 -3.5 6.5 1.5" />
          <line x1="0" y1="-3.5" x2="0" y2="2" />
          <circle cx="-6.5" cy="3.5" r="2" fill="${p.isOn ? iconColor : 'none'}" />
          <circle cx="0" cy="4.2" r="2" fill="${p.isOn ? iconColor : 'none'}" />
          <circle cx="6.5" cy="3.5" r="2" fill="${p.isOn ? iconColor : 'none'}" />
        </g>
      `;
    }
    if (p.category === 'valve') {
      const isHeating = Boolean(p.isHeating || (Number(p.valvePercent) > 15));
      const ribFill = isHeating ? iconColor : 'none';
      const ribFillOpacity = isHeating ? '0.34' : '0';
      return `
        <g ${scaleAttr} fill="none" stroke="${iconColor}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
          ${isHeating ? `
            <g class="fp-heat-wave" stroke="#fdba74" stroke-width="1.05" opacity="0.9">
              <path d="M -4.2 -6.5 Q -5 -7.8 -4.2 -9.1" />
              <path d="M -0.2 -6.5 Q -1 -7.8 -0.2 -9.1" />
              <path d="M 3.8 -6.5 Q 3 -7.8 3.8 -9.1" />
            </g>
          ` : ''}
          <line x1="-6.8" y1="-3.8" x2="5.6" y2="-3.8" />
          <line x1="-6.8" y1="3.8" x2="5.6" y2="3.8" />
          <rect x="-6.2" y="-5.4" width="2.2" height="10.8" rx="1" fill="${ribFill}" fill-opacity="${ribFillOpacity}" />
          <rect x="-2.9" y="-5.4" width="2.2" height="10.8" rx="1" fill="${ribFill}" fill-opacity="${ribFillOpacity}" />
          <rect x="0.4" y="-5.4" width="2.2" height="10.8" rx="1" fill="${ribFill}" fill-opacity="${ribFillOpacity}" />
          <rect x="3.7" y="-5.4" width="2.2" height="10.8" rx="1" fill="${ribFill}" fill-opacity="${ribFillOpacity}" />
          <line x1="5.9" y1="-3.6" x2="7.1" y2="-3.6" />
          <circle cx="7.7" cy="-3.6" r="1.05" fill="${isHeating ? iconColor : 'none'}" />
        </g>
      `;
    }
    if (p.category === 'climate' && !p.isDyson) {
      return `
        <g ${scaleAttr} fill="none" stroke="${iconColor}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
          <rect x="-7.4" y="-6.2" width="14.8" height="6.8" rx="1.7" fill="${p.isOn ? iconColor : 'none'}" fill-opacity="${p.isOn ? '0.2' : '0'}" />
          <line x1="-5.2" y1="-1.5" x2="5.2" y2="-1.5" />
          <circle cx="4.8" cy="-4.1" r="0.85" fill="${p.isOn ? iconColor : 'none'}" stroke="none" />
          <g class="${p.isOn ? 'fp-ac-airflow' : ''}" stroke-width="${p.isOn ? '1.35' : '1.15'}" opacity="${p.isOn ? '1' : '0.65'}">
            <path d="M -4.2 2.4 Q -5 4.4 -3.8 6.2" />
            <line x1="0" y1="2.3" x2="0" y2="6.4" />
            <path d="M 4.2 2.4 Q 5 4.4 3.8 6.2" />
          </g>
        </g>
      `;
    }
    return `
      <text x="0" y="1" text-anchor="middle" dominant-baseline="central"
            class="fp-pin-icon"
            fill="${iconColor}"
            font-family="'Font Awesome 6 Free', 'FontAwesome', sans-serif"
            font-weight="900"
            font-size="${isRoomFocused ? '12' : '12.5'}">${iconGlyph}</text>
      ${p.category === 'camera' && !p.privacyMode ? '<circle cx="-8.5" cy="-8.5" r="2" fill="#f43f5e" class="fp-live-dot" />' : ''}
    `;
  }

  resolveLightGlowHex(p) {
    const rawHex = String(p?.colorHex || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(rawHex)) return rawHex.toLowerCase();
    if (p?.twinklyId) return '#10b981';
    if (p?.pin === 23 || p?.pin === 25) return '#a855f7';
    if (p?.pin === 3) return '#38bdf8';
    return '#f59e0b';
  }

  mixHexWithWhite(hex, amount = 0.32) {
    const clean = String(hex || '#f59e0b').replace('#', '').trim();
    if (!/^[0-9a-f]{6}$/i.test(clean)) return '#fef08a';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const mix = (c) => Math.round(Math.min(255, Math.max(0, c + (255 - c) * amount)));
    return '#' + [mix(r), mix(g), mix(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  buildDaylightOverlaySvg(dayPhase) {
    return `
      <g id="svg-layer-daylight" pointer-events="none">
        <path d="M 240 55 L 735 55 L 735 455 L 815 455 L 815 758 L 748 758 L 748 1222 L 235 1222 L 235 768 L 390 768 L 390 492 L 240 492 Z"
              fill="${dayPhase.ambientWash}" />
        <ellipse cx="395" cy="115" rx="125" ry="95" fill="url(#daylightBeam)" />
        <ellipse cx="470" cy="135" rx="75" ry="65" fill="url(#daylightBeam)" />
        <ellipse cx="645" cy="315" rx="110" ry="85" fill="url(#daylightBeam)" />
        <ellipse cx="775" cy="510" rx="68" ry="65" fill="url(#daylightBeam)" />
        <ellipse cx="665" cy="895" rx="125" ry="105" fill="url(#daylightBeam)" />
        <ellipse cx="678" cy="1075" rx="85" ry="70" fill="url(#daylightBeam)" />
        <ellipse cx="410" cy="1135" rx="135" ry="105" fill="url(#daylightBeam)" />
      </g>
    `;
  }

  render() {
    const container = document.getElementById('floorplan-container');
    if (!container) return;

    this.ensureRoomFocusStyles();
    this.ensureEscListener();

    const spatial = window.homeData?.spatial || { pins: [], microZones: [], autoCinemaEnabled: true };
    const pins = spatial.pins || [];
    const activePin = pins.find(p => p.pin === this.selectedPin) || pins[0];
    const isCad = this.bgStyle === 'cad';
    const isLight = this.bgStyle === 'light';
    const dayPhase = this.getActiveDayPhase();
    const useDayPhase = !isCad && !isLight;

    const focusedRoomObj = this.selectedRoom
      ? ARCHITECTURAL_ROOMS.find(r => r.id === this.selectedRoom) || null
      : null;
    const isRoomFocused = Boolean(focusedRoomObj);
    const nextFocusedId = focusedRoomObj ? focusedRoomObj.id : null;
    const isNewFocusTransition = this._lastFocusedRoom !== nextFocusedId;
    this._lastFocusedRoom = nextFocusedId;

    // Target viewBox (stanza singola ingrandita oppure casa/preset)
    const baseViewBoxStr = this.zoomPreset === 'night'
      ? '150 30 680 620'
      : (this.zoomPreset === 'day' ? '150 640 680 610' : '35 30 800 1215');
    const targetViewBoxStr = focusedRoomObj ? focusedRoomObj.viewBoxZoom : baseViewBoxStr;
    const targetVb = this.parseViewBox(targetViewBoxStr);
    const [, , , targetVh] = targetVb;
    const focusPinScale = +Math.max(0.48, Math.min(0.86, targetVh / 470)).toFixed(2);
    const initialViewBoxStr = (Array.isArray(this._currentViewBox) && this._currentViewBox.length === 4)
      ? this._currentViewBox.join(' ')
      : targetViewBoxStr;

    // Radar cone per le telecamere Tapo
    const buildRadarCone = (cx, cy, baseAngleDeg, panDeg, radius = 215, spreadDeg = 62) => {
      const totalDeg = baseAngleDeg + (Number(panDeg) || 0);
      const startRad = ((totalDeg - spreadDeg / 2) * Math.PI) / 180;
      const endRad = ((totalDeg + spreadDeg / 2) * Math.PI) / 180;
      const x1 = +(cx + radius * Math.cos(startRad)).toFixed(1);
      const y1 = +(cy + radius * Math.sin(startRad)).toFixed(1);
      const x2 = +(cx + radius * Math.cos(endRad)).toFixed(1);
      const y2 = +(cy + radius * Math.sin(endRad)).toFixed(1);
      return `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 0 1 ${x2} ${y2} Z`;
    };

    const cam6 = pins.find(p => p.pin === 6) || { x: 39.2, y: 20.6, pan: 0, privacyMode: false, room: 'Camera da letto' };
    const cam17 = pins.find(p => p.pin === 17) || { x: 47.4, y: 54.4, pan: 0, privacyMode: false, room: 'Ingresso' };
    const cam42 = pins.find(p => p.pin === 42) || { x: 31.0, y: 19.5, pan: 0, privacyMode: false, room: 'Camera da letto' };
    const camCones = [
      { cam: cam6, path: buildRadarCone(+(cam6.x * 10).toFixed(1), +(cam6.y * 13.37).toFixed(1), -65, -(cam6.pan || 0), 205, 62) },
      { cam: cam17, path: buildRadarCone(+(cam17.x * 10).toFixed(1), +(cam17.y * 13.37).toFixed(1), 135, cam17.pan || 0, 245, 64) },
      { cam: cam42, path: buildRadarCone(+(cam42.x * 10).toFixed(1), +(cam42.y * 13.37).toFixed(1), 75, cam42.pan || 0, 140, 60) }
    ];
    const radarConesSvg = camCones
      .filter(({ cam }) => !cam.privacyMode && (!isRoomFocused || cam.room === focusedRoomObj.id))
      .map(({ path }) => `<path d="${path}" fill="url(#radarConeGrad)" pointer-events="none"/>`)
      .join('');

    const visiblePinsScope = isRoomFocused
      ? pins.filter(p => p.room === focusedRoomObj.id)
      : pins;
    const focusPositions = isRoomFocused
      ? this.computeFocusPinPositions(visiblePinsScope, Math.max(18, Math.round(28 * focusPinScale)), 14)
      : null;

    // Proximity Lines
    let proximitySvg = '';
    if (this.showProximity && activePin && Array.isArray(activePin.nearbyPins) && (!isRoomFocused || activePin.room === focusedRoomObj.id)) {
      const ax = +(activePin.x * 10).toFixed(1);
      const ay = +(activePin.y * 13.37).toFixed(1);
      proximitySvg = activePin.nearbyPins.map(nbNum => {
        const nb = visiblePinsScope.find(p => p.pin === nbNum);
        if (!nb) return '';
        const nx = +(nb.x * 10).toFixed(1);
        const ny = +(nb.y * 13.37).toFixed(1);
        return `
          <line x1="${ax}" y1="${ay}" x2="${nx}" y2="${ny}"
                stroke="#22d3ee" stroke-width="2.5" stroke-dasharray="6 5" opacity="0.85" pointer-events="none" />
          <circle cx="${nx}" cy="${ny}" r="22" fill="none" stroke="#22d3ee" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.7" pointer-events="none"/>
        `;
      }).join('');
    }

    // Glow luci accese (visibili solo nel layer 'all' o 'lights'), modulati da colore reale, luminosità e fascia oraria (#149)
    const showGlows = this.activeLayer === 'all' || this.activeLayer === 'lights';
    const glowMult = useDayPhase ? dayPhase.glowMultiplier : 1;
    const lightGlowDefs = [];
    const lightGlowsSvg = showGlows ? visiblePinsScope
      .filter(p => (p.category === 'light' || p.category === 'chandelier') && p.isOn)
      .map(p => {
        const focusPt = focusPositions ? focusPositions.get(p.pin) : null;
        const cx = focusPt ? focusPt.x : +(p.x * 10).toFixed(1);
        const cy = focusPt ? focusPt.y : +(p.y * 13.37).toFixed(1);
        const rawBri = p.brightness !== undefined && p.brightness !== null ? Number(p.brightness) : 80;
        const clampedBri = Math.max(1, Math.min(100, Number.isFinite(rawBri) ? rawBri : 80));
        const ratio = clampedBri / 100;
        const bulbRatio = p.category === 'chandelier' ? Math.max(0.4, (p.activeBulbs || 1) / (p.totalBulbs || 1)) : 1;
        const radiusScale = 0.34 + 0.78 * Math.pow(ratio, 0.75);
        const r = Math.round((p.lightRadius || 14) * 9.2 * radiusScale * bulbRatio * (0.85 + 0.15 * glowMult));
        const glowOpacity = Math.min(0.98, Math.max(0.14, (0.12 + 0.86 * ratio) * glowMult)).toFixed(2);
        const glowHex = this.resolveLightGlowHex(p);
        const coreHex = this.mixHexWithWhite(glowHex, 0.32);
        const gradId = `glowPin-${p.pin}`;
        lightGlowDefs.push(`
          <radialGradient id="${gradId}" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="${coreHex}" stop-opacity="0.90"/>
            <stop offset="42%" stop-color="${glowHex}" stop-opacity="0.46"/>
            <stop offset="100%" stop-color="${glowHex}" stop-opacity="0"/>
          </radialGradient>
        `);
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${gradId})" opacity="${glowOpacity}" pointer-events="none"/>`;
      }).join('') : '';
    const lightGlowGradientsSvg = lightGlowDefs.join('');

    // Heatmap Energetica
    let heatmapSvg = '';
    if (this.heatMapActive) {
      heatmapSvg = visiblePinsScope.filter(p => (Number(p.powerW) || 0) > 0).map(p => {
        const cx = +(p.x * 10).toFixed(1);
        const cy = +(p.y * 13.37).toFixed(1);
        const w = Number(p.powerW) || 0;
        const r = Math.min(220, Math.max(45, Math.round(35 + Math.sqrt(w) * 3.8)));
        const grad = w > 1000 ? 'url(#heatHeavy)' : w > 100 ? 'url(#heatMedium)' : 'url(#heatLow)';
        const op = Math.min(0.9, 0.45 + (w / 3000) * 0.45);
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${grad}" opacity="${op.toFixed(2)}" pointer-events="none" />`;
      }).join('');
    }

    const showBoxAuto = this.isBoxAutoVisible(pins);
    const visibleRooms = this.getVisibleRooms(pins);
    const furnitureSvg = this.showFurniture ? this.buildVectorFurniture(isCad, isLight, pins) : '';
    const wallsSvg = this.buildWallsAndOpenings(isCad, isLight, showBoxAuto);
    const daylightSvg = useDayPhase ? this.buildDaylightOverlaySvg(dayPhase) : '';

    const isEditMode = Boolean(window.dragEditor?.editMode);

    // Layer Architettonico: Contesto Sfocato + Stanza Focus oppure Casa Intera
    let blueprintBodySvg = '';
    if (isRoomFocused) {
      const contextRoomsPaths = visibleRooms
        .filter(r => r.id !== focusedRoomObj.id)
        .map(r => `
          <path d="${r.path}"
                fill="${this.buildRoomFloorFill(r, isCad, isLight, false)}"
                stroke="rgba(148, 163, 184, 0.2)"
                stroke-width="1.5" />
        `).join('');

      blueprintBodySvg = `
        <!-- Sfondo cliccabile fuori stanza per tornare a Tutta la Casa -->
        <rect x="-200" y="-200" width="1400" height="1700" fill="transparent" class="cursor-pointer"
              onclick="window.floorplan.selectRoom(null, false)">
          <title>Clicca fuori dalla stanza per tornare alla planimetria completa</title>
        </rect>

        <!-- Stanze limitrofe sfocate per continuità spaziale -->
        <g id="svg-layer-context-blur"
           filter="url(#room-context-blur)"
           opacity="0.22"
           pointer-events="none"
           class="${isNewFocusTransition ? 'fp-context-fade' : ''}">
          ${contextRoomsPaths}
          ${furnitureSvg}
          ${wallsSvg}
        </g>

        <!-- Stanza in Focus (nitida e ridisegnata in scala vettoriale) -->
        <g id="svg-layer-focused-room">
          <path d="${focusedRoomObj.path}"
                fill="none"
                stroke="rgba(34, 211, 238, 0.35)"
                stroke-width="10"
                stroke-linejoin="round"
                style="filter: drop-shadow(0 0 18px rgba(34, 211, 238, 0.24));"
                pointer-events="none" />
          <path d="${focusedRoomObj.path}"
                fill="${this.buildRoomFloorFill(focusedRoomObj, isCad, isLight, true)}"
                stroke="#22d3ee"
                stroke-width="2" />

          <g clip-path="url(#focused-room-clip)" pointer-events="${isEditMode && window.dragEditor?.editorSubMode === 'furniture' ? 'auto' : 'none'}">
            ${radarConesSvg}
            ${furnitureSvg}
            ${daylightSvg}
            <g id="svg-layer-proximity">${proximitySvg}</g>
            <g id="svg-layer-glows">${lightGlowsSvg}</g>
            <g id="svg-layer-heatmap">${heatmapSvg}</g>
          </g>

          <g mask="url(#focused-room-walls-mask)" pointer-events="none">
            ${wallsSvg}
          </g>
        </g>
      `;
    } else {
      const roomsSvg = visibleRooms.map(r => {
        const { roomPins, activeLights, totalLights, roomWatts, roomTemp } = this.computeRoomTelemetrySummary(r.id, pins);
        const fillPattern = this.buildRoomFloorFill(r, isCad, isLight, false);
        const labelColor = isLight ? '#0f172a' : '#f8fafc';
        const subColor = isLight ? '#475569' : '#94a3b8';

        return `
          <g class="${r.interactive ? 'cursor-pointer group' : ''} transition-opacity duration-300"
             onclick="${r.interactive ? `window.floorplan.selectRoom('${r.id}', false)` : ''}">
            <path d="${r.path}"
                  fill="${fillPattern}"
                  stroke="rgba(148, 163, 184, 0.22)"
                  stroke-width="1.5"
                  class="transition-all duration-300 ${r.interactive ? 'hover:brightness-125' : ''}" />

            <!-- Badge Etichetta Stanza -->
            <g transform="translate(${r.labelX}, ${r.labelY})" pointer-events="none">
              ${(() => {
                const infoParts = [];
                if (roomTemp !== null) infoParts.push(`🌡️ ${roomTemp.toFixed(1)}°C`);
                if (totalLights > 0) infoParts.push(`💡 ${activeLights}/${totalLights}`);
                if (roomWatts > 0) infoParts.push(`⚡ ${roomWatts.toFixed(0)}W`);
                if (infoParts.length === 0 && roomPins.length > 0) infoParts.push(`${roomPins.length} disp.`);
                const hasSubLine = r.interactive && infoParts.length > 0;
                const boxW = Math.max(118, r.label.length * 8.4 + 24, infoParts.join(' · ').length * 6.8 + 20);
                return `
                  <rect x="${-Math.round(boxW / 2)}" y="-22" width="${Math.round(boxW)}" height="${hasSubLine ? '44' : '28'}" rx="8"
                        fill="${isLight ? 'rgba(255, 255, 255, 0.88)' : 'rgba(2, 6, 23, 0.82)'}"
                        stroke="rgba(148, 163, 184, 0.3)"
                        stroke-width="1" />
                  <text x="0" y="-4" text-anchor="middle" fill="${labelColor}" font-size="11.5" font-weight="900" font-family="Inter, sans-serif" letter-spacing="0.5">
                    ${r.label}
                  </text>
                  ${hasSubLine ? `
                    <text x="0" y="13" text-anchor="middle" fill="${roomTemp !== null ? (isLight ? '#0284c7' : '#fbbf24') : subColor}" font-size="9.5" font-weight="700" font-family="monospace">
                      ${infoParts.join(' · ')}
                    </text>
                  ` : ''}
                `;
              })()}
            </g>
          </g>
        `;
      }).join('');

      blueprintBodySvg = `
        <g id="svg-layer-rooms">${roomsSvg}</g>
        ${radarConesSvg}
        ${furnitureSvg}
        ${daylightSvg}
        ${wallsSvg}
        <g id="svg-layer-proximity">${proximitySvg}</g>
        <g id="svg-layer-glows">${lightGlowsSvg}</g>
        <g id="svg-layer-heatmap">${heatmapSvg}</g>
      `;
    }

    // Rendering Pin Dispositivi (ordinati mettendo quello selezionato sopra gli altri)
    const hoveredStorePin = isRoomFocused ? window.homeVueBridge?.floorplanStore?.hoveredPin : null;
    const renderPinsList = [...visiblePinsScope].sort((a, b) => {
      if (hoveredStorePin && a.pin === hoveredStorePin) return 1;
      if (hoveredStorePin && b.pin === hoveredStorePin) return -1;
      if (activePin && a.pin === activePin.pin) return 1;
      if (activePin && b.pin === activePin.pin) return -1;
      return a.pin - b.pin;
    });

    const pinsSvg = renderPinsList.map((p, idx) => {
      const focusPt = focusPositions ? focusPositions.get(p.pin) : null;
      const cx = focusPt ? focusPt.x : +(p.x * 10).toFixed(1);
      const cy = focusPt ? focusPt.y : +(p.y * 13.37).toFixed(1);
      const isSelected = Boolean(activePin && activePin.pin === p.pin);
      const isHovered = Boolean(isRoomFocused && hoveredStorePin === p.pin);
      const { fill, stroke, iconColor, iconGlyph, subBadge } = this.buildPinVisualMeta(p, isSelected);

      const isPinInActiveLayer = this.isPinInLayer(p, this.activeLayer);
      const isPinInStatus = this.statusFilter === 'all'
        || (this.statusFilter === 'active' && this.isPinActive(p))
        || (this.statusFilter === 'offline' && this.isPinOffline(p));
      const isPinMatched = isPinInActiveLayer && isPinInStatus;
      const pinOpacity = isPinMatched ? '1' : (isRoomFocused ? '0.22' : '0.10');
      const pointerEvents = isPinMatched ? 'auto' : 'none';

      const pinScaleAttr = isRoomFocused ? ` scale(${focusPinScale})` : '';
      const enterClass = (isRoomFocused && isNewFocusTransition) ? 'fp-pin-enter' : '';
      const enterStyle = (isRoomFocused && isNewFocusTransition) ? `animation-delay: ${Math.min(idx * 35, 280)}ms;` : '';

      const boxHalf = isRoomFocused ? 12 : 13;
      const boxSize = boxHalf * 2;
      const boxRx = isRoomFocused ? 6.5 : 7;
      const ringHalf = boxHalf + 3;
      const badgeWidth = subBadge ? Math.max(26, subBadge.length * (isRoomFocused ? 5.2 : 5.8) + 7) : 0;
      const halfW = +(badgeWidth / 2).toFixed(1);

      const baseFocusName = isRoomFocused ? this.escapeSvgText(this.formatFocusDeviceName(p)) : '';
      const focusName = baseFocusName ? (p.syncTvActive ? `${baseFocusName} · Sync TV Attivo` : baseFocusName) : '';
      const tipW = focusName ? Math.max(46, +(focusName.length * 4.8 + 12).toFixed(1)) : 0;
      const tipHalfW = +(tipW / 2).toFixed(1);

      const isValveHeating = p.category === 'valve' && Boolean(p.isHeating || (Number(p.valvePercent) > 15));
      const isAcActive = p.category === 'climate' && !p.isDyson && Boolean(p.isOn);
      const isAcHeat = isAcActive && String(p.mode || '').toLowerCase() === 'heat';
      const isLightActive = (p.category === 'light' || p.category === 'chandelier') && Boolean(p.isOn);
      const plugPower = Number(p.powerW) || 0;
      const isPlugActive = p.category === 'plug' && (Boolean(p.isOn) || plugPower > 15);
      const isPlugLoad = p.category === 'plug' && plugPower > 15;
      const isDysonActive = p.category === 'climate' && Boolean(p.isDyson) && Boolean(p.isOn);
      const isCamLive = p.category === 'camera' && !p.privacyMode;
      const isSensorMotion = p.category === 'sensor' && Boolean(p.motion);
      const isApplianceRunning = p.category === 'appliance' && Boolean(p.isRunning);
      const isApplianceSpin = isApplianceRunning && p.thinqRole === 'dryer';
      const isTvActive = p.category === 'tv' && Boolean(p.isOn);
      const isPrinterErr = p.category === 'printer' && p.online && p.statusCode === 'error';
      const activeStateCls = [
        isValveHeating ? 'fp-valve-heating' : '',
        isAcActive ? (isAcHeat ? 'fp-ac-active fp-ac-heat' : 'fp-ac-active') : '',
        isLightActive ? 'fp-light-active' : '',
        isPlugActive ? 'fp-plug-active' : '',
        isPlugLoad ? 'fp-plug-load' : '',
        isDysonActive ? 'fp-dyson-active' : '',
        isCamLive ? 'fp-cam-live' : '',
        isSensorMotion ? 'fp-sensor-motion' : '',
        isApplianceRunning ? 'fp-appliance-running' : '',
        isApplianceSpin ? 'fp-appliance-spin' : '',
        isTvActive ? 'fp-tv-active' : '',
        isPrinterErr ? 'fp-printer-error' : ''
      ].filter(Boolean).join(' ');

      return `
        <g id="spatial-pin-group-${p.pin}"
           data-pin="${p.pin}"
           transform="translate(${cx}, ${cy})${pinScaleAttr}"
           opacity="${pinOpacity}"
           pointer-events="${pointerEvents}"
           class="spatial-pin-item ${activeStateCls} ${isRoomFocused ? 'fp-focused-pin' : ''} ${isHovered ? 'fp-pin-hovered' : ''} transition-opacity duration-300 ${isEditMode ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}"
           onmouseenter="${isRoomFocused ? `window.floorplan.setHoveredPin(${p.pin})` : ''}"
           onmouseleave="${isRoomFocused ? `window.floorplan.setHoveredPin(null)` : ''}"
           onmousedown="${isEditMode ? `window.dragEditor.startDrag(${p.pin}, event)` : ''}"
           ontouchstart="${isEditMode ? `window.dragEditor.startDrag(${p.pin}, event)` : ''}"
           onclick="window.floorplan.handlePinClick(${p.pin}, event)"
           ondblclick="window.floorplan.quickTogglePin(${p.pin}, event)">
          ${!isRoomFocused ? `<title>#${p.pin} ${this.escapeSvgText(p.name)} (${this.escapeSvgText(p.room)}) — Click: Controlli · Doppio Click: ON/OFF</title>` : ''}

          <g class="${enterClass}" style="${enterStyle}">
            ${isRoomFocused ? `<rect x="-18" y="-18" width="36" height="${subBadge ? 44 : 36}" rx="9" fill="transparent" />` : ''}

            <!-- Anello Selezione Cyan -->
            ${isSelected ? `<rect x="-${ringHalf}" y="-${ringHalf}" width="${ringHalf * 2}" height="${ringHalf * 2}" rx="9" ry="9" fill="none" stroke="#22d3ee" stroke-width="2.2" opacity="0.95"/>` : ''}

            <!-- Anello Cross-Highlight Hover (Lista <-> Mappa) -->
            ${isRoomFocused ? `<rect x="-${ringHalf}" y="-${ringHalf}" width="${ringHalf * 2}" height="${ringHalf * 2}" rx="9" ry="9" fill="none" stroke="#38bdf8" stroke-width="2" class="fp-hover-ring" />` : ''}

            <!-- Anello Tratteggiato Edit Mode Ambra -->
            ${isEditMode ? `<rect x="-${ringHalf}" y="-${ringHalf}" width="${ringHalf * 2}" height="${ringHalf * 2}" rx="9" ry="9" fill="none" stroke="#f59e0b" stroke-width="1.8" stroke-dasharray="3 3" opacity="0.9"/>` : ''}

            <!-- Squircle Dispositivo -->
            <rect x="-${boxHalf}" y="-${boxHalf}" width="${boxSize}" height="${boxSize}" rx="${boxRx}" ry="${boxRx}"
                  fill="${fill}" stroke="${stroke}" stroke-width="${isSelected ? 2.2 : 1.5}"
                  class="fp-pin-card transition-all duration-200" />

            <!-- Icona Vettoriale Specifica -->
            ${this.renderPinVectorIcon(p, iconColor, iconGlyph, isRoomFocused)}

            <!-- Micro-Badge Numero Pin in alto a destra -->
            <g transform="translate(9.5, -9.5)">
              <circle cx="0" cy="0" r="${isRoomFocused ? '4.5' : '5'}" fill="#020617" stroke="${stroke}" stroke-width="0.8" opacity="0.95"/>
              <text x="0" y="2" text-anchor="middle" fill="#94a3b8" font-size="${isRoomFocused ? '6.2' : '6.5'}" font-weight="900" font-family="monospace">${p.pin}</text>
            </g>

            ${isRoomFocused ? `
              <!-- Tooltip Nome Dispositivo visibile SOLO su Hover / Cross-Highlight -->
              <g transform="translate(0, -21)" class="fp-hover-tooltip">
                <rect x="-${tipHalfW}" y="-7" width="${tipW}" height="14" rx="4.5" fill="rgba(2, 6, 23, 0.96)" stroke="#22d3ee" stroke-width="0.9"/>
                <text x="0" y="2.6" text-anchor="middle" fill="#f8fafc" font-size="7.6" font-weight="700" font-family="Inter, sans-serif">${focusName}</text>
              </g>
              ${subBadge ? `
                <g transform="translate(0, 17)">
                  <rect x="-${halfW}" y="-5" width="${badgeWidth.toFixed(1)}" height="10" rx="3.2" fill="rgba(2, 6, 23, 0.94)" stroke="${stroke}" stroke-width="0.75"/>
                  <text x="0" y="2.2" text-anchor="middle" fill="#e2e8f0" font-size="6.8" font-weight="bold" font-family="monospace">${subBadge}</text>
                </g>
              ` : ''}
            ` : `
              <!-- Micro-Badge Dati Inferiore -->
              ${subBadge ? `
                <g transform="translate(0, 18.5)">
                  <rect x="-${halfW}" y="-6" width="${badgeWidth.toFixed(1)}" height="12" rx="3.5" fill="rgba(2, 6, 23, 0.94)" stroke="${stroke}" stroke-width="0.8"/>
                  <text x="0" y="2.5" text-anchor="middle" fill="#f8fafc" font-size="7.5" font-weight="bold" font-family="monospace">${subBadge}</text>
                </g>
              ` : ''}
            `}
          </g>
        </g>
      `;
    }).join('');

    // Definizione dei 6 Layer Domotici
    const LAYERS = [
      { id: 'all', label: 'Tutti', icon: 'fa-layer-group' },
      { id: 'lights', label: 'Luci', icon: 'fa-lightbulb' },
      { id: 'plugs', label: 'Prese', icon: 'fa-plug' },
      { id: 'valves', label: 'Termovalvole', icon: 'fa-temperature-arrow-up' },
      { id: 'cameras', label: 'Camere', icon: 'fa-video' },
      { id: 'speakers', label: 'Nest & AV', icon: 'fa-volume-high' }
    ];

    // Canvas-First Minimal HUD (Planimetria Full-Width + Room Focus HUD snello)
    container.innerHTML = `
      <div class="relative w-full flex flex-col gap-2">
        <!-- Su mobile (< sm): barra esterna sopra la piantina. Su sm+: HUD flottante in alto -->
        <div class="sm:absolute sm:top-2.5 sm:left-2.5 sm:right-2.5 sm:z-20 flex flex-wrap items-start justify-between gap-1.5 sm:gap-2 sm:pointer-events-none">

          <!-- Sinistra HUD: Switch Bento/3D/2D + Tasto rapido Tutta la Casa (se focus) + Chip Layer Rapidi -->
          <div class="pointer-events-auto flex flex-wrap items-center gap-1.5">
            <div class="flex items-center gap-0.5 bg-slate-900/85 backdrop-blur-md p-0.5 rounded-xl border border-slate-700/60 shadow-lg">
              <button type="button" onclick="window.floorplan?.setViewMode?.('bento')" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white hover:bg-slate-800 transition-all">🎛️ Bento</button>
              <button type="button" onclick="window.floorplan?.setViewMode?.('3d')" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white hover:bg-slate-800 transition-all">🧊 Vista 3D</button>
              <button type="button" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 transition-all">📐 Piantina 2D</button>
            </div>
            ${focusedRoomObj ? `
              <button type="button"
                      onclick="window.floorplan.selectRoom(null, false)"
                      class="${isNewFocusTransition ? 'fp-hud-enter ' : ''}px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-100 text-[11px] font-bold flex items-center gap-1.5 backdrop-blur-md transition-all active:scale-95 border border-cyan-400/50 shadow-lg"
                      title="Torna alla planimetria completa (ESC)">
                <i class="fa-solid fa-arrow-left text-cyan-300"></i>
                <span>Tutta la Casa</span>
              </button>
            ` : ''}

            ${LAYERS.map(l => {
              const isActive = this.activeLayer === l.id;
              const count = l.id === 'all'
                ? visiblePinsScope.length
                : visiblePinsScope.filter(p => this.isPinInLayer(p, l.id)).length;
              return `
                <button onclick="window.floorplan.setLayer('${l.id}')"
                        class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold flex items-center gap-1.5 backdrop-blur-md transition-all active:scale-95 border ${isActive ? 'bg-indigo-600/95 text-white border-cyan-400/60 shadow-lg shadow-indigo-600/25' : 'bg-slate-900/75 border-slate-700/60 text-slate-300 hover:text-white hover:bg-slate-800/85'}">
                  <i class="fa-solid ${l.icon} text-[11px]"></i>
                  <span class="hidden sm:inline">${l.label}</span>
                  <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono ${isActive ? 'bg-indigo-950/70 text-cyan-200' : 'bg-slate-800/90 text-slate-400'}">${count}</span>
                </button>
              `;
            }).join('')}

            ${this.statusFilter !== 'all' ? `
              <button onclick="window.floorplan.setStatusFilter('all')"
                      class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 backdrop-blur-md flex items-center gap-1.5 transition-all active:scale-95"
                      title="Rimuovi filtro stato">
                <i class="fa-solid fa-filter text-amber-300"></i>
                <span>${this.statusFilter === 'active' ? 'Solo Attivi' : 'Offline'}</span>
                <i class="fa-solid fa-xmark text-[10px] ml-0.5"></i>
              </button>
            ` : ''}
          </div>

          <!-- Destra HUD: Avatar + Zoom + Quadrante Orologio (nascosto su mobile in Room Focus per dare spazio alla stanza) -->
          <div class="${isRoomFocused ? 'hidden sm:flex' : 'flex'} pointer-events-auto flex-wrap sm:flex-col items-center sm:items-end gap-1.5 sm:gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <!-- Avatar Circolari Presenza -->
              <div class="inline-flex items-center gap-1.5 rounded-xl bg-slate-900/80 backdrop-blur-md px-2 py-1 border border-cyan-500/25 shadow-lg">
                ${[
                  { key: 'alex', label: 'Alex', initial: 'A', ringHome: 'ring-emerald-400 shadow-[0_0_10px_rgba(16,185,129,0.5)]' },
                  { key: 'cinzia', label: 'Cinzia', initial: 'C', ringHome: 'ring-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.5)]' }
                ].map(p => {
                  const st = window.homeData?.presence?.[p.key] || {};
                  const isHome = st.status === 'home';
                  const avatarUrl = window.homeData?.avatars?.[p.key] || null;
                  const lastSeenStr = st.lastSeen ? new Date(st.lastSeen).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '';
                  const statusTxt = isHome ? 'In casa' : (st.status === 'away' ? `Fuori casa${lastSeenStr ? ` (visto ${lastSeenStr})` : ''}` : 'Stato non rilevato');
                  return `
                    <button type="button"
                            onclick="if(typeof showToast==='function') showToast('${isHome ? '🟢' : '⚫'} ${p.label}: ${statusTxt}', '${isHome ? 'success' : 'info'}')"
                            title="${p.label}: ${statusTxt}"
                            class="relative w-7 h-7 sm:w-8 sm:h-8 rounded-full transition-all active:scale-95 ${isHome ? `ring-2 ${p.ringHome}` : 'ring-1 ring-slate-600 grayscale opacity-55'} bg-slate-800 flex items-center justify-center overflow-visible">
                      <span class="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                        ${avatarUrl
                          ? `<img src="${avatarUrl}" alt="${p.label}" class="w-full h-full object-cover" />`
                          : `<span class="text-[11px] font-black ${isHome ? 'text-cyan-200' : 'text-slate-400'}">${p.initial}</span>`
                        }
                      </span>
                      <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-slate-950 ${isHome ? 'bg-emerald-400' : 'bg-slate-500'}"></span>
                    </button>
                  `;
                }).join('')}
                ${window.homeData?.presence?.anyTrustedGuestHome ? `
                  <span class="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/20 border border-amber-400/40 text-amber-200"
                        title="Ospite fidato Wi-Fi in casa">
                    🤝 ${this.escapeHtml((window.homeData.presence.activeTrustedGuestNames || []).join(', ') || 'Ospite')}
                  </span>
                ` : ''}
                ${Array.isArray(window.homeData?.presence?.familyMembers) && window.homeData.presence.familyMembers.length > 0 ? `
                  <span class="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-sky-500/15 border border-sky-400/30 text-sky-200"
                        title="${this.escapeHtml(window.homeData.presence.familyMembers.map((m) => m.name).join(', '))}">
                    👶 ${this.escapeHtml(window.homeData.presence.familyMembers.map((m) => m.name).join(', '))}
                  </span>
                ` : ''}
              </div>
            </div>

            <!-- Quadrante Orologio Live + Infografica Meteo & Temperatura Esterna -->
            ${this.renderClockWidgetHtml(dayPhase)}
          </div>
        </div>

        <div id="floorplan-touch-viewport"
             class="relative w-full ${isRoomFocused ? 'h-[44vh] min-h-[290px] sm:h-[calc(100vh-76px)] sm:min-h-[540px]' : 'h-[calc(100vh-185px)] sm:h-[calc(100vh-76px)] min-h-[480px] sm:min-h-[540px]'} rounded-2xl sm:rounded-3xl overflow-hidden border border-slate-800/90 bg-slate-950 shadow-2xl flex items-center justify-center select-none cursor-default transition-all duration-500"
             style="${useDayPhase ? `background: ${dayPhase.viewportBg};` : ''}">

        <!-- Live Drag HUD se in modalità modifica -->
        <div id="drag-pin-live-hud" class="hidden absolute top-14 left-4 right-4 z-20 p-2.5 rounded-xl bg-slate-900/90 border border-amber-500/50 text-xs text-amber-200 text-center shadow-lg backdrop-blur-md"></div>
        <div id="furniture-studio-hud" class="hidden absolute top-3 left-3 right-3 z-30 pointer-events-none"></div>

        <!-- Controlli Zoom & Modifica 2D Flottanti (In basso a destra) -->
        <div class="absolute bottom-3 right-3 z-20 flex items-center gap-1 bg-slate-900/80 backdrop-blur-md p-1 rounded-2xl border border-slate-700/60 shadow-xl">
          <button onclick="window.dragEditor?.toggleEditMode?.()" class="px-2.5 h-8 rounded-xl ${isEditMode ? 'bg-amber-500 text-slate-950 font-bold' : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200'} flex items-center gap-1.5 text-[11px] transition-all active:scale-95" title="Modifica Pin e Arredi 2D">
            <i class="fa-solid fa-pen-ruler text-xs"></i>
            <span class="hidden sm:inline">${isEditMode ? 'Chiudi 2D' : 'Modifica 2D'}</span>
          </button>
          <button onclick="window.floorplan.zoomIn()" class="w-8 h-8 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center transition-all active:scale-95" title="Ingrandisci Piantina">
            <i class="fa-solid fa-plus text-xs"></i>
          </button>
          <button onclick="window.floorplan.zoomOut()" class="w-8 h-8 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center transition-all active:scale-95" title="Rimpicciolisci Piantina">
            <i class="fa-solid fa-minus text-xs"></i>
          </button>
          <button onclick="window.floorplan.resetZoom()" class="w-8 h-8 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center transition-all active:scale-95" title="Centra Vista">
            <i class="fa-solid fa-compress text-xs"></i>
          </button>
        </div>

        <div id="floorplan-panzoom-layer" class="w-full h-full flex items-center justify-center p-2 sm:p-4">
          <svg id="casetta-blueprint-svg"
               viewBox="${initialViewBoxStr}"
               class="w-full h-full max-h-full"
               style="filter: drop-shadow(0 20px 30px rgba(0,0,0,0.7));">

            <defs>
              <!-- Filtro sfocatura stanze limitrofe in Room Focus Mode -->
              <filter id="room-context-blur" x="-15%" y="-15%" width="130%" height="130%">
                <feGaussianBlur stdDeviation="4.5" />
              </filter>

              ${focusedRoomObj ? `
                <clipPath id="focused-room-clip">
                  <path d="${focusedRoomObj.path}" />
                </clipPath>
                <mask id="focused-room-walls-mask">
                  <rect x="-100" y="-100" width="1200" height="1500" fill="black" />
                  <path d="${focusedRoomObj.path}" fill="white" stroke="white" stroke-width="22" stroke-linejoin="round" />
                </mask>
              ` : ''}

              <!-- Texture Pavimento Luxury Parquet (modulato per fascia oraria) -->
              <pattern id="floorParquet" width="30" height="30" patternUnits="userSpaceOnUse">
                <rect width="30" height="30" fill="${useDayPhase ? dayPhase.parquetFill : '#0b1120'}"/>
                <line x1="0" y1="0" x2="30" y2="0" stroke="${useDayPhase ? dayPhase.parquetLine : 'rgba(255,255,255,0.03)'}" stroke-width="1"/>
                <line x1="15" y1="0" x2="15" y2="30" stroke="${useDayPhase ? dayPhase.parquetLine : 'rgba(255,255,255,0.03)'}" stroke-width="1"/>
                <line x1="0" y1="15" x2="30" y2="15" stroke="${useDayPhase ? dayPhase.parquetLine : 'rgba(255,255,255,0.03)'}" stroke-width="1"/>
              </pattern>
              <!-- Texture Parquet Chiaro -->
              <pattern id="floorParquetLight" width="30" height="30" patternUnits="userSpaceOnUse">
                <rect width="30" height="30" fill="#f8fafc"/>
                <line x1="0" y1="0" x2="30" y2="0" stroke="rgba(0,0,0,0.05)" stroke-width="1"/>
                <line x1="15" y1="0" x2="15" y2="30" stroke="rgba(0,0,0,0.05)" stroke-width="1"/>
              </pattern>
              <!-- Texture Piastrelle Bagno (modulato per fascia oraria) -->
              <pattern id="floorTile" width="22" height="22" patternUnits="userSpaceOnUse">
                <rect width="22" height="22" fill="${useDayPhase ? dayPhase.tileFill : '#0f172a'}"/>
                <rect width="21" height="21" fill="none" stroke="${useDayPhase ? dayPhase.tileLine : 'rgba(148,163,184,0.08)'}" stroke-width="1"/>
              </pattern>
              <pattern id="floorTileLight" width="22" height="22" patternUnits="userSpaceOnUse">
                <rect width="22" height="22" fill="#f1f5f9"/>
                <rect width="21" height="21" fill="none" stroke="rgba(100,116,139,0.15)" stroke-width="1"/>
              </pattern>
              <!-- Texture Balconi (modulato per fascia oraria) -->
              <pattern id="floorDeck" width="16" height="40" patternUnits="userSpaceOnUse">
                <rect width="16" height="40" fill="${useDayPhase ? dayPhase.deckFill : '#030712'}"/>
                <line x1="16" y1="0" x2="16" y2="40" stroke="rgba(255,255,255,0.08)" stroke-width="1.5"/>
              </pattern>

              <!-- Luce Naturale dalle Finestre (Mattino / Pomeriggio / Sera / Notte) -->
              <radialGradient id="daylightBeam" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="${dayPhase.sunlightColor}" stop-opacity="${dayPhase.sunlightOpacity}"/>
                <stop offset="55%" stop-color="${dayPhase.sunlightColor}" stop-opacity="${+(dayPhase.sunlightOpacity * 0.42).toFixed(2)}"/>
                <stop offset="100%" stop-color="${dayPhase.sunlightColor}" stop-opacity="0"/>
              </radialGradient>

              <!-- Gradienti Glow Luce Calda, Fredda e Cinema -->
              <radialGradient id="glowWarm" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#fef08a" stop-opacity="0.85"/>
                <stop offset="40%" stop-color="#f59e0b" stop-opacity="0.45"/>
                <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="glowSky" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.8"/>
                <stop offset="50%" stop-color="#0284c7" stop-opacity="0.35"/>
                <stop offset="100%" stop-color="#0284c7" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="glowPurple" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#c084fc" stop-opacity="0.85"/>
                <stop offset="45%" stop-color="#a855f7" stop-opacity="0.45"/>
                <stop offset="100%" stop-color="#a855f7" stop-opacity="0"/>
              </radialGradient>
              ${lightGlowGradientsSvg}

              <!-- Gradienti Heatmap Energetica -->
              <radialGradient id="heatHeavy" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#ef4444" stop-opacity="0.85"/>
                <stop offset="50%" stop-color="#dc2626" stop-opacity="0.45"/>
                <stop offset="100%" stop-color="#ef4444" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="heatMedium" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.8"/>
                <stop offset="50%" stop-color="#d97706" stop-opacity="0.4"/>
                <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="heatLow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.75"/>
                <stop offset="50%" stop-color="#0284c7" stop-opacity="0.35"/>
                <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0"/>
              </radialGradient>

              <!-- Cono Radar Telecamere -->
              <radialGradient id="radarConeGrad" cx="0%" cy="50%" r="100%">
                <stop offset="0%" stop-color="#d946ef" stop-opacity="0.38"/>
                <stop offset="60%" stop-color="#c026d3" stop-opacity="0.16"/>
                <stop offset="100%" stop-color="#a21caf" stop-opacity="0"/>
              </radialGradient>
            </defs>

            ${blueprintBodySvg}

            <!-- Layer 7: Pin dei Dispositivi Interattivi -->
            <g id="svg-layer-pins" pointer-events="${isEditMode && window.dragEditor?.editorSubMode === 'furniture' ? 'none' : 'auto'}" opacity="${isEditMode && window.dragEditor?.editorSubMode === 'furniture' ? '0.35' : '1'}">${pinsSvg}</g>

          </svg>
        </div>
      </div>
      </div>
    `;

    const svgEl = document.getElementById('casetta-blueprint-svg');
    this.animateViewBox(svgEl, this._currentViewBox, targetVb, isNewFocusTransition ? 420 : 0);
    this.initPanZoomListeners();
    this.applyTransform();
    this.syncLeftSidebarControls();
    this.renderRightDrawer();
    this.updateClockDom();
    window.dragEditor?.renderFurnitureStudioHud?.();
  }

  renderRightDrawer(onlyUpdateList = false) {
    if (typeof window !== 'undefined' && window.__vueFloorplanDrawerMounted) {
      window.homeVueBridge?.floorplanStore?.syncFromHomeData?.();
      return;
    }
    const drawerContent = document.getElementById('right-sidebar-content');
    if (!drawerContent) return;

    const spatial = window.homeData?.spatial || { pins: [] };
    const pins = spatial.pins || [];

    const LAYERS = [
      { id: 'all', label: 'Tutti', icon: 'fa-layer-group' },
      { id: 'lights', label: 'Luci', icon: 'fa-lightbulb' },
      { id: 'plugs', label: 'Prese', icon: 'fa-plug' },
      { id: 'valves', label: 'Clima', icon: 'fa-temperature-arrow-up' },
      { id: 'cameras', label: 'Camere', icon: 'fa-video' },
      { id: 'speakers', label: 'AV', icon: 'fa-volume-high' }
    ];

    const activeLayerObj = LAYERS.find(l => l.id === this.activeLayer) || LAYERS[0];
    const activeLayerLabel = activeLayerObj.label;
    const roomLabelDisplay = this.selectedRoom || 'Tutta la Casa';
    const roomHueScenes = this.getHueScenesForCurrentRoom();

    const q = (this.searchQuery || '').toLowerCase();
    const filteredPins = pins.filter(p => {
      const matchRoom = !this.selectedRoom || p.room === this.selectedRoom;
      const matchLayer = this.isPinInLayer(p, this.activeLayer);
      const matchStatus = this.statusFilter === 'all'
        || (this.statusFilter === 'active' && this.isPinActive(p))
        || (this.statusFilter === 'offline' && this.isPinOffline(p));
      const matchQuery = !q || (p.name || '').toLowerCase().includes(q) || (p.room || '').toLowerCase().includes(q);
      return matchRoom && matchLayer && matchStatus && matchQuery;
    });

    const activeCount = pins.filter(p => this.isPinActive(p)).length;
    const offlineCount = pins.filter(p => this.isPinOffline(p)).length;

    const renderDeviceCardsHtml = () => {
      if (filteredPins.length === 0) {
        return `
          <div class="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
            <div class="w-10 h-10 rounded-full bg-indigo-500/10 text-indigo-400 flex items-center justify-center mx-auto text-lg">
              <i class="fa-solid fa-filter"></i>
            </div>
            <div class="text-xs font-semibold text-slate-300">Nessun dispositivo trovato</div>
            <div class="text-[11px] text-slate-400">Nessun risultato per i filtri attivi in <strong>${roomLabelDisplay}</strong>.</div>
            <button onclick="window.floorplan.setLayer('all'); window.floorplan.setStatusFilter('all'); window.floorplan.selectRoom(null);" class="mt-2 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-all">
              Reimposta Filtri
            </button>
          </div>
        `;
      }

      return filteredPins.map(p => {
        const isLight = p.category === 'light' || p.category === 'chandelier';
        const isPlug = p.category === 'plug';
        const isValve = p.category === 'valve';
        const isCam = p.category === 'camera';

        if (isValve) {
          const isHeating = p.isHeating || p.valvePercent > 15;
          return `
            <div class="p-3 rounded-xl bg-slate-900/70 border ${isHeating ? 'border-orange-500/40 bg-orange-950/15' : 'border-slate-800'} hover:border-orange-500/60 transition-all cursor-pointer space-y-2 shadow-sm"
                 onclick="window.floorplan.handlePinClick(${p.pin}, event)">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2.5 overflow-hidden">
                  <div class="w-8 h-8 rounded-lg ${isHeating ? 'bg-orange-500/20 text-orange-400' : 'bg-slate-800 text-slate-400'} flex items-center justify-center shrink-0">
                    <svg class="w-4 h-4" viewBox="-10 -10 20 20" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">
                      <line x1="-6.8" y1="-3.8" x2="5.6" y2="-3.8" />
                      <line x1="-6.8" y1="3.8" x2="5.6" y2="3.8" />
                      <rect x="-6.2" y="-5.4" width="2.2" height="10.8" rx="1" />
                      <rect x="-2.9" y="-5.4" width="2.2" height="10.8" rx="1" />
                      <rect x="0.4" y="-5.4" width="2.2" height="10.8" rx="1" />
                      <rect x="3.7" y="-5.4" width="2.2" height="10.8" rx="1" />
                      <circle cx="7.7" cy="-3.6" r="1.05" />
                    </svg>
                  </div>
                  <div class="truncate">
                    <div class="text-xs font-bold text-white truncate">${p.name}</div>
                    <div class="text-[10px] text-slate-400 truncate">${p.room} · <strong class="text-white">${p.temperature || 20.5}°C</strong></div>
                  </div>
                </div>
                <div class="flex items-center gap-1 shrink-0" onclick="event.stopPropagation()">
                  <button onclick="window.adjustValveSetpoint(${p.pin}, -0.5)" class="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center justify-center border border-slate-700"><i class="fa-solid fa-minus text-[10px]"></i></button>
                  <span class="font-mono text-xs font-bold text-amber-300 min-w-[38px] text-center">${(p.setpoint || 20.5).toFixed(1)}°</span>
                  <button onclick="window.adjustValveSetpoint(${p.pin}, 0.5)" class="w-7 h-7 rounded-lg bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs flex items-center justify-center"><i class="fa-solid fa-plus text-[10px]"></i></button>
                </div>
              </div>
            </div>
          `;
        }

        if (isLight) {
          return `
            <div class="p-3 rounded-xl bg-slate-900/70 border ${p.isOn ? 'border-amber-500/30 bg-amber-950/10' : 'border-slate-800'} hover:border-indigo-500/50 transition-all flex items-center justify-between gap-2 cursor-pointer shadow-sm"
                 onclick="window.floorplan.handlePinClick(${p.pin}, event)">
              <div class="flex items-center gap-2.5 overflow-hidden">
                <div class="w-8 h-8 rounded-lg ${p.isOn ? 'bg-amber-500/20 text-amber-400' : 'bg-slate-800 text-slate-400'} flex items-center justify-center shrink-0">
                  ${p.category === 'chandelier' ? `
                    <svg class="w-4 h-4" viewBox="-10 -10 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                      <line x1="0" y1="-8" x2="0" y2="-3.5" />
                      <path d="M -6.5 1.5 Q -6.5 -3.5 0 -3.5 Q 6.5 -3.5 6.5 1.5" />
                      <line x1="0" y1="-3.5" x2="0" y2="2" />
                      <circle cx="-6.5" cy="3.8" r="2" fill="${p.isOn ? 'currentColor' : 'none'}" />
                      <circle cx="0" cy="4.5" r="2" fill="${p.isOn ? 'currentColor' : 'none'}" />
                      <circle cx="6.5" cy="3.8" r="2" fill="${p.isOn ? 'currentColor' : 'none'}" />
                    </svg>
                  ` : `<i class="fa-solid fa-lightbulb text-amber-300 text-xs"></i>`}
                </div>
                <div class="truncate">
                  <div class="text-xs font-bold text-white truncate">${p.name}</div>
                  <div class="text-[10px] text-slate-400 truncate">${p.room} ${p.isOn ? `· <strong class="text-amber-300">${p.brightness || 80}%</strong>` : '· Spenta'}</div>
                </div>
              </div>
              <button type="button" onclick="event.stopPropagation(); window.floorplan.quickTogglePin(${p.pin}, event)"
                      class="px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all shrink-0 active:scale-95 ${p.isOn ? 'bg-amber-500 text-slate-950 hover:bg-amber-400' : 'bg-slate-800 text-slate-400 hover:text-white'}">
                ${p.isOn ? 'ON' : 'OFF'}
              </button>
            </div>
          `;
        }

        if (isPlug) {
          const w = Number(p.powerW) || 0;
          return `
            <div class="p-3 rounded-xl bg-slate-900/70 border ${p.isOn ? 'border-sky-500/30 bg-sky-950/10' : 'border-slate-800'} hover:border-indigo-500/50 transition-all flex items-center justify-between gap-2 cursor-pointer shadow-sm"
                 onclick="window.floorplan.handlePinClick(${p.pin}, event)">
              <div class="flex items-center gap-2.5 overflow-hidden">
                <div class="w-8 h-8 rounded-lg ${p.isOn ? 'bg-sky-500/20 text-sky-400' : 'bg-slate-800 text-slate-400'} flex items-center justify-center shrink-0">
                  <i class="fa-solid fa-plug text-xs"></i>
                </div>
                <div class="truncate">
                  <div class="text-xs font-bold text-white truncate">${p.name}</div>
                  <div class="text-[10px] text-slate-400 truncate">${p.room} ${w > 0 ? `· <strong class="text-sky-300">${w.toFixed(0)}W</strong>` : '· 0W'}</div>
                </div>
              </div>
              <button type="button" onclick="event.stopPropagation(); window.floorplan.quickTogglePin(${p.pin}, event)"
                      class="px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all shrink-0 active:scale-95 ${p.isOn ? 'bg-sky-500 text-slate-950 hover:bg-sky-400' : 'bg-slate-800 text-slate-400 hover:text-white'}">
                ${p.isOn ? 'ON' : 'OFF'}
              </button>
            </div>
          `;
        }

        if (isCam) {
          const camId = p.cameraId || (p.name.includes('Salone') ? 'salone' : (p.name.includes('Baby') || p.name.includes('Francesco') ? 'baby' : 'letto'));
          const isBaby = p.name.includes('Baby') || p.name.includes('Francesco');
          return `
            <div class="p-3 rounded-xl bg-slate-900/70 border border-slate-800 hover:border-purple-500/50 transition-all flex items-center justify-between gap-2 cursor-pointer shadow-sm"
                 onclick="window.cameraTheater.open('${camId}')">
              <div class="flex items-center gap-2.5 overflow-hidden">
                <div class="w-8 h-8 rounded-lg ${isBaby ? 'bg-pink-500/20 text-pink-400' : 'bg-purple-500/20 text-purple-400'} flex items-center justify-center shrink-0">
                  <i class="fa-solid ${isBaby ? 'fa-baby' : 'fa-video'} text-xs"></i>
                </div>
                <div class="truncate">
                  <div class="text-xs font-bold text-white truncate">${p.name}</div>
                  <div class="text-[10px] text-slate-400 truncate">${p.room} · <strong class="text-emerald-400">${isBaby ? '2K Live' : 'WebRTC Live'}</strong></div>
                </div>
              </div>
              <button onclick="event.stopPropagation(); window.cameraTheater.open('${camId}')" class="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-[10px] shrink-0">Teatro</button>
            </div>
          `;
        }

        const isAc = p.category === 'climate' && !p.isDyson;
        const icon = p.category === 'speaker' ? 'fa-volume-high text-yellow-400' :
                     p.category === 'tv' ? 'fa-tv text-purple-400' :
                     p.category === 'climate' && p.isDyson ? 'fa-fan text-emerald-400' :
                     p.category === 'ev' ? 'fa-car-side text-cyan-400' :
                     p.category === 'wallbox' ? 'fa-charging-station text-emerald-400' :
                     p.category === 'sensor' ? 'fa-temperature-half text-sky-400' : 'fa-microchip text-slate-400';

        return `
          <div class="p-3 rounded-xl bg-slate-900/70 border border-slate-800 hover:border-indigo-500/50 transition-all flex items-center justify-between gap-2 cursor-pointer shadow-sm"
               onclick="window.floorplan.handlePinClick(${p.pin}, event)">
            <div class="flex items-center gap-2.5 overflow-hidden">
              <div class="w-8 h-8 rounded-lg ${isAc ? (p.isOn ? 'bg-sky-500/20 text-sky-300' : 'bg-slate-800 text-slate-400') : 'bg-slate-800'} flex items-center justify-center shrink-0">
                ${isAc ? `
                  <svg class="w-4 h-4" viewBox="-10 -10 20 20" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="-7.4" y="-6.2" width="14.8" height="6.8" rx="1.7" />
                    <line x1="-5.2" y1="-1.5" x2="5.2" y2="-1.5" />
                    <path d="M -4.2 2.4 Q -5 4.4 -3.8 6.2" />
                    <line x1="0" y1="2.3" x2="0" y2="6.4" />
                    <path d="M 4.2 2.4 Q 5 4.4 3.8 6.2" />
                  </svg>
                ` : `<i class="fa-solid ${icon} text-xs"></i>`}
              </div>
              <div class="truncate">
                <div class="text-xs font-bold text-white truncate">${p.name}</div>
                <div class="text-[10px] text-slate-400 truncate">${p.room} ${p.temperature ? `· ${p.temperature}°C` : ''}</div>
              </div>
            </div>
            <span class="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-400 shrink-0">${p.category || 'Dispositivo'}</span>
          </div>
        `;
      }).join('');
    };

    if (onlyUpdateList) {
      const listEl = document.getElementById('right-drawer-device-list');
      if (listEl) listEl.innerHTML = renderDeviceCardsHtml();
      return;
    }

    drawerContent.innerHTML = `
      <div class="flex flex-col h-full space-y-4">
        <!-- Header Sidebar Destra -->
        <div class="flex items-center justify-between border-b border-slate-800/80 pb-3 shrink-0">
          <div>
            <h3 class="text-sm font-bold text-white flex items-center gap-2">
              <i class="fa-solid fa-sliders text-indigo-400"></i>
              <span>Filtri &amp; Dispositivi</span>
            </h3>
            <p class="text-[10px] text-slate-400">${roomLabelDisplay} · ${activeLayerLabel}</p>
          </div>
          <button type="button" onclick="window.floorplan.toggleRightDrawer(false)" class="w-8 h-8 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors">
            <i class="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <!-- Filtri Combinabili (Senza Scroll Orizzontale) -->
        <div class="space-y-3 shrink-0">
          <!-- Filtro Stato -->
          <div class="space-y-1.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Stato Dispositivi</div>
            <div class="grid grid-cols-3 gap-1.5">
              <button onclick="window.floorplan.setStatusFilter('all')" class="py-1.5 px-2 rounded-xl text-[11px] font-semibold border transition-all ${this.statusFilter === 'all' ? 'bg-indigo-600 text-white border-indigo-500' : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'}">Tutti (${pins.length})</button>
              <button onclick="window.floorplan.setStatusFilter('active')" class="py-1.5 px-2 rounded-xl text-[11px] font-semibold border transition-all ${this.statusFilter === 'active' ? 'bg-emerald-600 text-white border-emerald-500' : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'}">Attivi (${activeCount})</button>
              <button onclick="window.floorplan.setStatusFilter('offline')" class="py-1.5 px-2 rounded-xl text-[11px] font-semibold border transition-all ${this.statusFilter === 'offline' ? 'bg-rose-600 text-white border-rose-500' : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'}">Offline (${offlineCount})</button>
            </div>
          </div>

          <!-- Filtro Stanza (Griglia compatta, zero scroll orizzontale) -->
          <div class="space-y-1.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Stanza</div>
            <div class="flex flex-wrap gap-1.5">
              <button onclick="window.floorplan.selectRoom(null)" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${!this.selectedRoom ? 'bg-indigo-600 text-white' : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'}">
                <i class="fa-solid fa-house-chimney mr-1"></i>Tutta la Casa
              </button>
              ${this.getVisibleRooms().filter(r => r.interactive).map(r => `
                <button onclick="window.floorplan.selectRoom('${r.id}')" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${this.selectedRoom === r.id ? 'bg-indigo-600 text-white ring-1 ring-cyan-400' : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'}">
                  <i class="fa-solid ${r.icon} mr-1"></i>${r.shortLabel || r.id}
                </button>
              `).join('')}
            </div>
          </div>
        </div>

        <!-- Tab Switcher: Dispositivi vs Atmosfere Hue -->
        <div class="grid grid-cols-2 gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-800 shrink-0">
          <button onclick="window.floorplan.setRightDrawerTab('devices')" class="py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${this.rightDrawerTab === 'devices' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'}">
            <i class="fa-solid fa-microchip"></i>
            <span>Dispositivi (${filteredPins.length})</span>
          </button>
          <button onclick="window.floorplan.setRightDrawerTab('hue')" class="py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${this.rightDrawerTab === 'hue' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'}">
            <i class="fa-solid fa-palette"></i>
            <span>Atmosfere Hue</span>
          </button>
        </div>

        <!-- Contenuto Tab Attiva -->
        ${this.rightDrawerTab === 'devices' ? `
          <div class="flex-1 flex flex-col min-h-0 space-y-2.5">
            <div class="relative shrink-0">
              <i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-xs"></i>
              <input type="text" id="right-drawer-search" value="${this.searchQuery || ''}" oninput="window.floorplan.setSearchQuery(this.value)"
                     placeholder="Cerca dispositivo o stanza..."
                     class="w-full bg-slate-900 text-slate-100 placeholder-slate-500 pl-8 pr-3 py-2 rounded-xl border border-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-xs" />
            </div>

            <div id="right-drawer-device-list" class="flex-1 overflow-y-auto space-y-2 pr-1">
              ${renderDeviceCardsHtml()}
            </div>

            ${this.selectedRoom ? `
              <div class="pt-2.5 border-t border-slate-800 flex items-center justify-between shrink-0">
                <span class="text-[11px] text-slate-400">Stanza: <strong class="text-white">${roomLabelDisplay}</strong></span>
                <button onclick="window.roomOff('${this.selectedRoom}')" class="px-3 py-1.5 rounded-xl bg-rose-950/50 hover:bg-rose-900/60 text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors">
                  <i class="fa-solid fa-power-off mr-1.5"></i>Spegni ${roomLabelDisplay}
                </button>
              </div>
            ` : ''}
          </div>
        ` : `
          <div class="flex-1 overflow-y-auto space-y-4 pr-1">
            <div class="flex items-center justify-between bg-slate-900/80 p-3 rounded-xl border border-slate-800">
              <div>
                <div class="text-xs font-bold text-white">Modalità Dinamica Hue</div>
                <div class="text-[10px] text-slate-400">Target: ${roomLabelDisplay}</div>
              </div>
              <button onclick="window.floorplan.toggleHueDynamicMode()" class="px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all ${this.hueDynamicMode ? 'bg-amber-500 text-slate-950 border-amber-400' : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'}">
                <i class="fa-solid fa-wand-magic-sparkles mr-1"></i>${this.hueDynamicMode ? 'ON' : 'OFF'}
              </button>
            </div>

            <div class="space-y-1.5">
              <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Effetti Firmware</div>
              <div class="grid grid-cols-5 gap-1.5 text-[10px] font-semibold text-center">
                <button onclick="window.floorplan.setHueEffect('${this.selectedRoom || 'Salone'}', 'candle')" class="py-2 rounded-xl bg-amber-950/40 hover:bg-amber-900/50 border border-amber-500/30 text-amber-200">🕯️<br>Candela</button>
                <button onclick="window.floorplan.setHueEffect('${this.selectedRoom || 'Salone'}', 'fire')" class="py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-200">🔥<br>Fuoco</button>
                <button onclick="window.floorplan.setHueEffect('${this.selectedRoom || 'Salone'}', 'prism')" class="py-2 rounded-xl bg-indigo-950/40 hover:bg-indigo-900/50 border border-indigo-500/30 text-indigo-200">🌈<br>Prisma</button>
                <button onclick="window.floorplan.setHueEffect('${this.selectedRoom || 'Salone'}', 'sparkle')" class="py-2 rounded-xl bg-sky-950/40 hover:bg-sky-900/50 border border-sky-500/30 text-sky-200">✨<br>Brillio</button>
                <button onclick="window.floorplan.setHueEffect('${this.selectedRoom || 'Salone'}', 'no_effect')" class="py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300">⏹️<br>Stop</button>
              </div>
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <span>Scene Salvate</span>
                <span class="font-mono">${roomHueScenes.length}</span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${roomHueScenes.length === 0 ? `<div class="text-[11px] text-slate-500 py-2">Nessuna scena disponibile</div>` : ''}
                ${roomHueScenes.map(s => {
                  const bgGrad = s.colors && s.colors.length > 1 ? `linear-gradient(135deg, ${s.colors.join(', ')})` : (s.colors?.[0] || '#f59e0b');
                  return `
                    <button onclick="window.floorplan.activateHueScene('${s.id}')"
                            class="px-3 py-1.5 rounded-xl text-[11px] font-bold text-white shadow-md active:scale-95 transition-all border border-white/10 hover:border-white/30"
                            style="background: ${bgGrad};">
                      <span class="drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">${s.name}</span>
                    </button>
                  `;
                }).join('')}
                ${window.homeData?.presence?.anyTrustedGuestHome ? `
                  <span class="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/20 border border-amber-400/40 text-amber-200"
                        title="Ospite fidato Wi-Fi in casa">
                    🤝 ${this.escapeHtml((window.homeData.presence.activeTrustedGuestNames || []).join(', ') || 'Ospite')}
                  </span>
                ` : ''}
                ${Array.isArray(window.homeData?.presence?.familyMembers) && window.homeData.presence.familyMembers.length > 0 ? `
                  <span class="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-sky-500/15 border border-sky-400/30 text-sky-200"
                        title="${this.escapeHtml(window.homeData.presence.familyMembers.map((m) => m.name).join(', '))}">
                    👶 ${this.escapeHtml(window.homeData.presence.familyMembers.map((m) => m.name).join(', '))}
                  </span>
                ` : ''}
              </div>
            </div>
          </div>
        `}
      </div>
    `;
  }

  handlePinClick(pinNum, evt) {
    if (window.dragEditor?.editMode) return;
    if (this.hasDragged) {
      this.hasDragged = false;
      return;
    }
    if (evt) evt.stopPropagation();
    this.selectedPin = pinNum;
    const pins = window.homeData?.spatial?.pins || [];
    const p = pins.find(item => item.pin === Number(pinNum));
    if (p) {
      // Se telecamera, apri direttamente il Maxi-Player Modal Teatro
      if (p.category === 'camera' && window.cameraTheater) {
        window.cameraTheater.open(p);
        return;
      }
      if (window.deviceSheet) {
        window.deviceSheet.open(p);
      }
    }
  }

  quickTogglePin(pinNum, evt) {
    if (window.dragEditor?.editMode) return;
    if (this.hasDragged) {
      this.hasDragged = false;
      return;
    }
    if (evt) evt.stopPropagation();
    const pins = window.homeData?.spatial?.pins || [];
    const p = pins.find(item => item.pin === Number(pinNum));
    if (!p) return;
    const nextState = !p.isOn;
    if (p.category === 'plug' && window.togglePlugPin) {
      window.togglePlugPin(pinNum, nextState);
    } else if (window.toggleLightPin) {
      window.toggleLightPin(pinNum, nextState);
    }
  }
}

window.FloorplanEngine = FloorplanEngine;
if (!window.floorplan) {
  window.floorplan = new FloorplanEngine();
}


