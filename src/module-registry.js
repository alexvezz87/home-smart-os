const db = require('./db');
const logger = require('./logger');
const eventBus = require('./event-bus');

const DB_KEY = 'system-modules-state';

const MODULE_GROUPS = [
  { id: 'core', name: 'Core Sistema', icon: 'fa-microchip' },
  { id: 'climate', name: 'Clima & Aria', icon: 'fa-temperature-half' },
  { id: 'lights', name: 'Luci & Scenari', icon: 'fa-lightbulb' },
  { id: 'media_home', name: 'TV, Media & Casa', icon: 'fa-tv' },
  { id: 'energy', name: 'Energia', icon: 'fa-bolt-lightning' },
  { id: 'ev', name: 'Mobilità EV', icon: 'fa-car-side' },
  { id: 'security', name: 'Sicurezza & Presenza', icon: 'fa-shield-halved' },
  { id: 'apps', name: 'Apps', icon: 'fa-cubes' }
];

const MODULES_CATALOG = [
  {
    id: 'core_system',
    name: 'Core Sistema & AI Gateway',
    description: 'Database TiDB Cloud, EventBus, Audit Logger, Gemini AI, Web Push e GitHub Issues.',
    icon: 'fa-microchip',
    group: 'core',
    tier: 'core',
    toggleable: false,
    pins: [],
    serviceStatusIds: ['tidb', 'eventbus_logger', 'gemini_ai', 'web_push'],
    aiTools: ['githubIssues'],
    serviceKeys: [],
    adminTab: 'system',
    adminCard: 'sys-tidb'
  },
  {
    id: 'bosch_climate',
    name: 'Clima & Valvole Bosch CT200',
    description: 'Caldaia Bosch EasyControl, 9 termovalvole di zona, Climate Optimizer e Analytics.',
    icon: 'fa-fire-flame-curved',
    group: 'climate',
    tier: 'ecosystem',
    toggleable: true,
    pins: [33, 34, 35, 36, 37, 38, 39, 40, 41],
    serviceStatusIds: ['bosch'],
    aiTools: ['controlBoschClimate', 'triggerComfortBoost'],
    serviceKeys: ['climateOptimizer', 'thermalAnalytics'],
    adminTab: 'climate',
    adminCard: 'bosch-climate'
  },
  {
    id: 'haier_ac',
    name: 'Condizionatori Haier SmartAir2',
    description: 'Split Haier Salone e Cameretta su TCP locale :56800 con staffetta termica ibrida.',
    icon: 'fa-snowflake',
    group: 'climate',
    tier: 'seasonal',
    toggleable: true,
    pins: [45, 46],
    serviceStatusIds: ['haier_ac'],
    aiTools: ['controlHaierAc'],
    serviceKeys: ['haierAc'],
    adminTab: 'climate',
    adminCard: 'haier-ac'
  },
  {
    id: 'dyson',
    name: 'Purificatore Dyson HP11',
    description: 'Monitoraggio PM2.5/PM10, ventilazione e purificazione aria Salone.',
    icon: 'fa-wind',
    group: 'climate',
    tier: 'device',
    toggleable: true,
    pins: [13],
    serviceStatusIds: ['dyson'],
    aiTools: ['controlDyson'],
    serviceKeys: ['dysonPurifier'],
    adminTab: 'climate',
    adminCard: 'dyson-hp11'
  },
  {
    id: 'hue_lights',
    name: 'Luci Philips Hue & Sensori',
    description: 'Bridge Hue LAN CLIP v2, 16 punti luce, scene dinamiche, effetti e sensore corridoio.',
    icon: 'fa-lightbulb',
    group: 'lights',
    tier: 'ecosystem',
    toggleable: true,
    pins: [3, 4, 8, 9, 10, 12, 14, 15, 18, 20, 21, 23, 25, 26, 27, 29],
    serviceStatusIds: ['hue'],
    aiTools: ['activateHueScene', 'setHueLightEffect', 'setHueColorOrBrightness'],
    serviceKeys: ['hueLocal'],
    adminTab: 'lights',
    adminCard: 'hue-bridge'
  },
  {
    id: 'nessino_bridge',
    name: 'Lampada Nessino (4x IKEA Matter)',
    description: 'Gruppo 4 bulbi IKEA KAJPLATS Matter-over-Thread su Comodino Cinzia via Google HomeGraph & Script Editor.',
    icon: 'fa-lightbulb',
    group: 'lights',
    tier: 'device',
    toggleable: true,
    pins: [1],
    serviceStatusIds: ['google_homegraph'],
    aiTools: [],
    serviceKeys: ['nessinoBridge'],
    adminTab: 'lights',
    adminCard: 'nessino-bridge'
  },
  {
    id: 'twinkly',
    name: 'Albero Twinkly RGBW',
    description: 'Luci decorative stagionali Twinkly con animazioni e sincronizzazione opzionale Cinema.',
    icon: 'fa-tree',
    group: 'lights',
    tier: 'seasonal',
    toggleable: true,
    pins: [51],
    serviceStatusIds: [],
    aiTools: [],
    serviceKeys: ['twinklyLocal'],
    adminTab: 'lights',
    adminCard: 'twinkly-cinema'
  },
  {
    id: 'cinema_media',
    name: 'Cinema, TV & Soundbar',
    description: 'Samsung TV Tizen/SmartThings, Soundbar HW-QS750F, Hue Play Sync Box 4K e scena Cinema.',
    icon: 'fa-film',
    group: 'media_home',
    tier: 'ecosystem',
    toggleable: true,
    pins: [24, 49, 50, 52],
    serviceStatusIds: ['smartthings', 'samsung_tv_local'],
    aiTools: ['controlCinemaAndSyncBox', 'controlSoundbar', 'controlSamsungTv'],
    serviceKeys: ['hueSyncBox', 'samsungSoundbar', 'samsungTvLocal', 'smartthings'],
    adminTab: 'media_home',
    adminCard: 'smartthings-tv'
  },
  {
    id: 'nest_speakers',
    name: 'Speaker Google Nest & TTS',
    description: 'Altoparlanti Google Home/Nest, annunci vocali Leda TTS e follow-me audio.',
    icon: 'fa-volume-high',
    group: 'media_home',
    tier: 'ecosystem',
    toggleable: true,
    pins: [2, 5, 11, 16, 30],
    serviceStatusIds: ['google_home_mcp'],
    aiTools: ['speakOnNest'],
    serviceKeys: ['nestCaster'],
    adminTab: 'security',
    adminCard: 'nest-cast'
  },
  {
    id: 'lg_thinq',
    name: 'Elettrodomestici LG ThinQ',
    description: 'Stato e telemetria Lavastoviglie e Asciugatrice LG ThinQ Connect.',
    icon: 'fa-soap',
    group: 'media_home',
    tier: 'device',
    toggleable: true,
    pins: [31, 44],
    serviceStatusIds: ['lg_thinq'],
    aiTools: [],
    serviceKeys: ['lgThinq'],
    adminTab: 'media_home',
    adminCard: 'lg-thinq'
  },
  {
    id: 'pantum_printer',
    name: 'Stampante Pantum P2500W',
    description: 'Monitoraggio LAN IPP :631 stato online e livello toner stampante.',
    icon: 'fa-print',
    group: 'media_home',
    tier: 'device',
    toggleable: true,
    pins: [43],
    serviceStatusIds: ['pantum'],
    aiTools: [],
    serviceKeys: ['pantumPrinter'],
    adminTab: 'media_home',
    adminCard: 'pantum-printer'
  },
  {
    id: 'meross_plugs',
    name: 'Prese Smart Meross & Consumi',
    description: '11 prese smart Meross Cloud, telemetria Watt live e protezione carichi 3kW.',
    icon: 'fa-plug-circle-bolt',
    group: 'energy',
    tier: 'ecosystem',
    toggleable: true,
    pins: [7, 19, 22, 28, 32, 47, 48, 53, 54, 55, 56],
    serviceStatusIds: ['meross'],
    aiTools: ['controlMerossPlug'],
    serviceKeys: ['merossEnergy', 'electricityHistory', 'electricityArchiver'],
    adminTab: 'energy',
    adminCard: 'meross-plugs'
  },
  {
    id: 'shelly_energy',
    name: 'Shelly Gen3 (RPC LAN)',
    description: 'Dispositivi Shelly Gen3 in LAN locale (es. Presa Cappa Cucina), telemetria Watt/Wh e controllo switch.',
    icon: 'fa-bolt',
    group: 'energy',
    tier: 'ecosystem',
    toggleable: true,
    pins: [59],
    serviceStatusIds: ['shelly'],
    aiTools: [],
    serviceKeys: ['shellyEnergy'],
    adminTab: 'energy',
    adminCard: 'shelly-gen3'
  },
  {
    id: 'dolomiti_bills',
    name: 'Bollette Dolomiti Energia',
    description: 'Sincronizzazione Google Drive fatture luce/gas e analisi costi energetici.',
    icon: 'fa-file-invoice-dollar',
    group: 'energy',
    tier: 'ecosystem',
    toggleable: true,
    pins: [],
    serviceStatusIds: [],
    aiTools: [],
    serviceKeys: ['dolomitiBillsSync'],
    adminTab: 'energy',
    adminCard: 'dolomiti-bills'
  },
  {
    id: 'load_shedding',
    name: 'Load Shedding Dual-Breaker (3kW / 6kW)',
    description: 'Controllo attivo carichi elettrici e taglio automatico anti-distacco su quadro casa 3 kW e contatore 6 kW.',
    icon: 'fa-shield-bolt',
    group: 'energy',
    tier: 'ecosystem',
    toggleable: true,
    pins: [],
    serviceStatusIds: ['load_shedding'],
    aiTools: [],
    serviceKeys: ['loadShedding'],
    adminTab: 'energy',
    adminCard: 'load-shedding'
  },
  {
    id: 'eco_guard',
    name: 'Eco-Guard & Antispreco',
    description: 'Motore antispreco prese smart (training 14gg + cycle guard) e spegnimento luci dimenticate Hue/Nessino/Twinkly.',
    icon: 'fa-leaf',
    group: 'energy',
    tier: 'ecosystem',
    toggleable: true,
    pins: [],
    serviceStatusIds: ['eco_guard'],
    aiTools: [],
    serviceKeys: ['ecoGuard'],
    adminTab: 'energy',
    adminCard: 'eco-guard'
  },
  {
    id: 'volvo_ev',
    name: 'Volvo EX30 Connected',
    description: 'Telemetria SoC, autonomia, climatizzazione remota, diario viaggi, mappa EV e presenza spaziale in Box Auto (Pin #57).',
    icon: 'fa-car-side',
    group: 'ev',
    tier: 'ecosystem',
    toggleable: true,
    pins: [57],
    serviceStatusIds: ['volvo'],
    aiTools: ['controlVolvo'],
    serviceKeys: ['volvoTripsSync'],
    adminTab: 'ev',
    adminCard: 'volvo-ev'
  },
  {
    id: 'abb_wallbox',
    name: 'ABB Wallbox Terra AC',
    description: 'Controllo ricarica domestica, modulazione ampere, load balancing, storico sessioni e presenza spaziale in Box Auto (Pin #58).',
    icon: 'fa-charging-station',
    group: 'ev',
    tier: 'ecosystem',
    toggleable: true,
    pins: [58],
    serviceStatusIds: ['wallbox'],
    aiTools: ['controlWallbox'],
    serviceKeys: ['wallboxSync'],
    adminTab: 'ev',
    adminCard: 'abb-wallbox'
  },
  {
    id: 'security_cameras',
    name: 'Telecamere Tapo & Vision AI',
    description: 'Flussi RTSP/WebRTC go2rtc (Salone & Letto), analisi Gemini Vision e Sentinella.',
    icon: 'fa-video',
    group: 'security',
    tier: 'ecosystem',
    toggleable: true,
    pins: [6, 17],
    serviceStatusIds: ['cameras'],
    aiTools: ['analyzeCameraScene'],
    serviceKeys: [],
    adminTab: 'security',
    adminCard: 'security-cameras'
  },
  {
    id: 'baby_monitor',
    name: 'Baby Monitor GHB',
    description: 'Monitoraggio camera dedicata Cameretta (Pin #42) e streaming dedicato.',
    icon: 'fa-baby',
    group: 'security',
    tier: 'seasonal',
    toggleable: true,
    pins: [42],
    serviceStatusIds: [],
    aiTools: [],
    serviceKeys: [],
    adminTab: 'security',
    adminCard: 'baby-monitor'
  },
  {
    id: 'iliadbox_presence',
    name: 'Presenza Wi-Fi Iliadbox & Watchdog',
    description: 'Rilevamento presenza Alex/Cinzia/Ospite Fidato su router Iliadbox e Watchdog Blackout.',
    icon: 'fa-wifi',
    group: 'security',
    tier: 'ecosystem',
    toggleable: true,
    pins: [],
    serviceStatusIds: ['iliadbox', 'power_watchdog'],
    aiTools: [],
    serviceKeys: ['iliadboxClient'],
    adminTab: 'security',
    adminCard: 'iliadbox-presence'
  },
  {
    id: 'shelly_door_sensor',
    name: "Sensore Porta d'Ingresso (Shelly BLU)",
    description: 'Sensore magnetico Shelly BLU Door/Window via BTHome, alert away, watchdog porta aperta e benvenuto immediato.',
    icon: 'fa-door-open',
    group: 'security',
    tier: 'device',
    toggleable: true,
    pins: [60],
    serviceStatusIds: ['shelly_bthome'],
    aiTools: [],
    serviceKeys: ['shellyBthome'],
    adminTab: 'security',
    adminCard: 'shelly-door-sensor'
  },
  {
    id: 'calendar_hub',
    name: 'Calendario Famiglia',
    description: 'Agenda Google Calendar condivisa, reminder consegne e vista Calendario.',
    icon: 'fa-calendar-days',
    group: 'apps',
    tier: 'ecosystem',
    toggleable: true,
    pins: [],
    serviceStatusIds: [],
    aiTools: [],
    serviceKeys: ['calendarHub'],
    adminTab: 'apps',
    adminCard: 'calendar-hub'
  },
  {
    id: 'gmail_hub',
    name: 'Hub Posta & Consegne (Gmail)',
    description: 'Scansione Gmail Alex & Cinzia per tracking spedizioni, bollette e notifiche.',
    icon: 'fa-envelope-open-text',
    group: 'apps',
    tier: 'ecosystem',
    toggleable: true,
    pins: [],
    serviceStatusIds: ['gmail_hub'],
    aiTools: [],
    serviceKeys: ['gmailHub'],
    adminTab: 'apps',
    adminCard: 'gmail-hub'
  },
  {
    id: 'telegram_bot',
    name: 'Telegram Bot Hub',
    description: 'Bot Telegram interattivo per comandi remoti, snapshot e notifiche push.',
    icon: 'fa-paper-plane',
    group: 'apps',
    tier: 'ecosystem',
    toggleable: true,
    pins: [],
    serviceStatusIds: ['telegram_bot'],
    aiTools: [],
    serviceKeys: ['telegramBot'],
    adminTab: 'apps',
    adminCard: 'telegram-bot'
  }
];

class ModuleRegistry {
  constructor() {
    this.db = db;
    this.eventBus = eventBus;
    this.services = null;
    this.initialized = false;
    this.states = {};
    this._catalogById = new Map();
    this._pinToModule = new Map();
    this._serviceStatusToModule = new Map();
    this._toolToModule = new Map();
    this._buildDefaultsAndIndexes();
  }

  _buildDefaultsAndIndexes() {
    this.states = {};
    this._catalogById.clear();
    this._pinToModule.clear();
    this._serviceStatusToModule.clear();
    this._toolToModule.clear();

    for (const mod of MODULES_CATALOG) {
      this.states[mod.id] = true;
      this._catalogById.set(mod.id, mod);

      for (const pin of (mod.pins || [])) {
        this._pinToModule.set(Number(pin), mod);
      }
      for (const srvId of (mod.serviceStatusIds || [])) {
        this._serviceStatusToModule.set(String(srvId), mod);
      }
      for (const tool of (mod.aiTools || [])) {
        this._toolToModule.set(String(tool), mod);
      }
    }
  }

  async init({ db: dbRef, eventBus: busRef, services } = {}) {
    if (dbRef) this.db = dbRef;
    if (busRef) this.eventBus = busRef;
    if (services) this.services = services;

    let saved = null;
    try {
      saved = await this.db?.get?.(DB_KEY);
    } catch (_) {
      saved = null;
    }

    const nextStates = {};
    for (const mod of MODULES_CATALOG) {
      if (mod.toggleable === false || mod.id === 'core_system') {
        nextStates[mod.id] = true;
      } else if (saved && typeof saved === 'object' && Object.prototype.hasOwnProperty.call(saved, mod.id)) {
        nextStates[mod.id] = saved[mod.id] !== false;
      } else {
        nextStates[mod.id] = true;
      }
    }
    this.states = nextStates;
    this.initialized = true;
    return this.getPublicSnapshot();
  }

  isEnabled(moduleId) {
    if (!moduleId || moduleId === 'core_system') return true;
    const mod = this._catalogById.get(moduleId);
    if (mod && mod.toggleable === false) return true;
    return this.states[moduleId] !== false;
  }

  getModuleById(moduleId) {
    return this._catalogById.get(moduleId) || null;
  }

  getModuleForPin(pinNumber) {
    return this._pinToModule.get(Number(pinNumber)) || null;
  }

  isPinEnabled(pinNumber) {
    const mod = this.getModuleForPin(pinNumber);
    if (!mod) return true;
    return this.isEnabled(mod.id);
  }

  isServiceStatusEnabled(serviceStatusId) {
    const id = String(serviceStatusId || '');
    if (id === 'drive_sync') {
      return this.isEnabled('volvo_ev') || this.isEnabled('abb_wallbox') || this.isEnabled('dolomiti_bills');
    }
    const mod = this._serviceStatusToModule.get(id);
    if (!mod) return true;
    return this.isEnabled(mod.id);
  }

  getModuleForAiTool(toolName) {
    const name = String(toolName || '');
    if (name === 'controlLightsAndPlugs' || name === 'controlSpatialZone') {
      if (!this.isEnabled('hue_lights') && !this.isEnabled('meross_plugs')) {
        return this._catalogById.get('hue_lights') || null;
      }
      return this.isEnabled('hue_lights')
        ? (this._catalogById.get('hue_lights') || null)
        : (this._catalogById.get('meross_plugs') || null);
    }
    return this._toolToModule.get(name) || null;
  }

  isAiToolEnabled(toolName) {
    const name = String(toolName || '');
    if (name === 'controlLightsAndPlugs' || name === 'controlSpatialZone') {
      return this.isEnabled('hue_lights') || this.isEnabled('meross_plugs');
    }
    const mod = this._toolToModule.get(name);
    if (!mod) return true;
    return this.isEnabled(mod.id);
  }

  async _applyServiceLifecycle(moduleId, enabled) {
    const mod = this._catalogById.get(moduleId);
    if (!mod || !Array.isArray(mod.serviceKeys) || !this.services) return;

    for (const key of mod.serviceKeys) {
      const svc = this.services[key];
      if (!svc) continue;
      try {
        if (enabled) {
          if (typeof svc.setModuleActive === 'function') {
            await svc.setModuleActive(true);
          } else {
            svc._modulePaused = false;
            if (typeof svc.resume === 'function') {
              await svc.resume();
            } else if (typeof svc.init === 'function') {
              await svc.init();
            }
          }
        } else {
          if (typeof svc.setModuleActive === 'function') {
            await svc.setModuleActive(false);
          } else if (typeof svc.pause === 'function') {
            await svc.pause();
          } else if (typeof svc.stopPolling === 'function') {
            svc._modulePaused = true;
            await svc.stopPolling();
          } else if (typeof svc.stop === 'function') {
            svc._modulePaused = true;
            await svc.stop();
          } else {
            svc._modulePaused = true;
          }
        }
      } catch (err) {
        console.warn(`⚠️ [ModuleRegistry] Lifecycle ${moduleId}.${key} (${enabled ? 'ON' : 'OFF'}):`, err.message);
      }
    }

    if (['bosch_climate', 'volvo_ev', 'abb_wallbox'].includes(moduleId) && this.services?.evClimateHub) {
      const anyEvClimateOn = this.isEnabled('bosch_climate') || this.isEnabled('volvo_ev') || this.isEnabled('abb_wallbox');
      if (anyEvClimateOn) {
        this.services.evClimateHub.startPolling?.();
      } else {
        this.services.evClimateHub.stopPolling?.();
      }
    }
  }

  async setModuleEnabled(moduleId, enabled, { actor = 'Admin' } = {}) {
    const mod = this._catalogById.get(moduleId);
    if (!mod) {
      const err = new Error(`Modulo '${moduleId}' non trovato.`);
      err.statusCode = 404;
      throw err;
    }
    if (mod.toggleable === false || mod.id === 'core_system') {
      const err = new Error('Il modulo Core Sistema non può essere disattivato.');
      err.statusCode = 400;
      throw err;
    }

    const next = Boolean(enabled);
    this.states[moduleId] = next;

    try {
      await this.db?.set?.(DB_KEY, { ...this.states }, false);
    } catch (err) {
      console.warn('⚠️ [ModuleRegistry] Errore salvataggio stato su DB:', err.message);
    }

    try {
      await this._applyServiceLifecycle(moduleId, next);
    } catch (_) {}

    logger.recordAudit({
      level: 'action',
      source: 'ModuleRegistry',
      action: 'modules:changed',
      message: `Modulo ${mod.name} (${moduleId}) impostato su ${next ? 'ON' : 'OFF'} da ${actor}`,
      meta: { moduleId, enabled: next, actor },
      persistDb: true
    });

    const payload = {
      moduleId,
      enabled: next,
      actor,
      states: { ...this.states },
      source: 'ModuleRegistry'
    };
    if (typeof this.eventBus?.publish === 'function') {
      this.eventBus.publish('modules:changed', payload);
    } else if (typeof this.eventBus?.emit === 'function') {
      this.eventBus.emit('modules:changed', payload);
    }

    return this.getPublicSnapshot();
  }

  getPublicSnapshot() {
    return {
      states: { ...this.states },
      groups: MODULE_GROUPS.map((g) => ({ ...g })),
      modules: MODULES_CATALOG.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        icon: m.icon,
        group: m.group,
        tier: m.tier,
        toggleable: m.toggleable,
        pins: [...m.pins],
        pinsCount: m.pins.length,
        serviceStatusIds: [...m.serviceStatusIds],
        aiTools: [...m.aiTools],
        adminTab: m.adminTab,
        adminCard: m.adminCard || null,
        enabled: this.isEnabled(m.id)
      }))
    };
  }
}

const moduleRegistry = new ModuleRegistry();

module.exports = moduleRegistry;
module.exports.ModuleRegistry = ModuleRegistry;
module.exports.MODULE_GROUPS = MODULE_GROUPS;
module.exports.MODULES_CATALOG = MODULES_CATALOG;
module.exports.DB_KEY = DB_KEY;
