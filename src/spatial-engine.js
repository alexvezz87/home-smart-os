const fs = require('fs');
const path = require('path');
const hueLocal = require('./hue-local');
const merossEnergy = require('./meross-energy');
const securitySystem = require('./security-system');
const eventLogger = require('./event-logger');
const db = require('./db');
const climateOptimizer = require('./climate-optimizer');
const hueSyncBox = require('./hue-sync-box');
const samsungSoundbar = require('./samsung-soundbar');
const twinklyLocal = require('./twinkly-local');
const smartthings = require('./smartthings');
const samsungTvLocal = require('./samsung-tv-local');
const moduleRegistry = require('./module-registry');
const nessinoBridge = require('./nessino-bridge');
const {
  FURNITURE_CATEGORIES,
  FURNITURE_CATALOG,
  DEFAULT_FURNITURE_ITEMS,
  validateAndNormalizeFurnitureItem
} = require('./furniture-catalog');

let eventBus = null;
try {
  eventBus = require('./event-bus');
} catch (_) {}

const CUSTOM_LAYOUT_FILE = path.join(__dirname, '..', 'spatial-custom-layout.json');
const CUSTOM_FURNITURE_FILE = path.join(__dirname, '..', 'spatial-furniture-layout.json');
const AREA_CINEMA_PINS = new Set([18, 20, 23, 25, 26, 27]);
const TV_PLUG_POWERED_PINS = new Set([23, 24, 25, 49, 50, 52]);

/**
 * Motore di Domotica Spaziale & Prossimità (Digital Twin 1:1 - 32 Nodi Reali)
 * Basato su planimetria.png e Lista dispositivi.txt
 */
class SpatialEngine {
  constructor() {
    this.autoCinemaEnabled = false;
    this.lastTvState = false;
    this.reflexInterval = null;
    this.nightTrailEnabled = true;
    this.nightTrailActive = false;
    this.nightTrailOffTimer = null;

    if (typeof hueLocal.on === 'function') {
      hueLocal.on('motion', (evt) => {
        this.handleNightCorridorMotion(evt).catch(() => {});
      });
    }

    // Definizione completa dei 32 nodi fisici sulla planimetria (coordinate % x, y su planimetria.png)
    this.pins = [
      // === CAMERA DA LETTO (Nord-Ovest) ===
      {
        pin: 1,
        name: 'Comodino Cinzia',
        room: 'Camera da letto',
        microZone: 'lato_cinzia',
        category: 'chandelier',
        chandelierId: 'nessino',
        matterBridgeId: 'nessino',
        isMatterBridge: true,
        vendor: 'Artemide Nessino · 4x IKEA Matter',
        supportsColor: true,
        supportsColorTemp: true,
        hueNames: ['Comodino Cinzia 1', 'Comodino Cinzia 2', 'Comodino Cinzia 3', 'Comodino Cinzia 4'],
        x: 27.6,
        y: 7.4,
        lightRadius: 14,
        lightColor: '#fde047',
        nearbyPins: [2, 3, 4]
      },
      {
        pin: 2,
        name: 'Nest Hub Camera da letto',
        room: 'Camera da letto',
        microZone: 'lato_cinzia',
        category: 'speaker',
        subType: 'display',
        vendor: 'Google Nest Hub',
        googleName: 'Nest Hub Camera da letto',
        x: 33.4,
        y: 7.4,
        nearbyPins: [1, 3, 6]
      },
      {
        pin: 3,
        name: 'Nuvoletta',
        room: 'Camera da letto',
        microZone: 'camera_centro',
        category: 'light',
        vendor: 'Philips Hue Color',
        supportsColor: true,
        hueNames: ['Nuvoletta'],
        x: 40.5,
        y: 13.8,
        lightRadius: 20,
        lightColor: '#38bdf8',
        nearbyPins: [1, 2, 4, 6]
      },
      {
        pin: 4,
        name: 'Comodino Alex',
        room: 'Camera da letto',
        microZone: 'lato_alex',
        category: 'light',
        vendor: 'Philips Hue',
        hueNames: ['Comodino alex'],
        x: 27.6,
        y: 20.6,
        lightRadius: 11,
        lightColor: '#fde047',
        nearbyPins: [6, 3, 1]
      },
      {
        pin: 6,
        name: 'Telecamera Camera da letto',
        room: 'Camera da letto',
        microZone: 'lato_alex',
        category: 'camera',
        cameraId: 'letto',
        vendor: 'TP-Link Tapo C200',
        x: 39.2,
        y: 20.6,
        baseHeadingDeg: -65, // Guarda verso Nord/Centro Camera
        nearbyPins: [1, 2, 3, 4, 8]
      },

      // === BAGNO ALEX (Centro-Ovest) ===
      {
        pin: 7,
        name: 'Spina lavatrice',
        room: 'Bagno Alex',
        microZone: 'lavanderia',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Spina lavatrice',
        x: 34.6,
        y: 34.0,
        nearbyPins: [47, 44, 37, 9, 8]
      },

      // === CORRIDOIO (Spina Dorsale Centrale) ===
      {
        pin: 8,
        name: 'Sensore corridoio',
        room: 'Corridoio',
        microZone: 'corridoio_nord',
        category: 'sensor',
        vendor: 'Philips Hue Motion & Temp',
        googleName: 'Sensore corridoio',
        x: 43.4,
        y: 24.2,
        nearbyPins: [9, 6, 10, 14]
      },
      {
        pin: 9,
        name: 'Corridoio letto',
        room: 'Corridoio',
        microZone: 'corridoio_trail',
        category: 'light',
        vendor: 'Philips Hue',
        hueNames: ['Corridoio letto'],
        x: 43.6,
        y: 30.5,
        lightRadius: 11,
        lightColor: '#fef08a',
        nearbyPins: [8, 7, 14, 15]
      },

      // === CAMERETTA (Nord-Est) ===
      {
        pin: 10,
        name: 'Piantana studio',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'light',
        vendor: 'Philips Hue Color',
        supportsColor: true,
        hueNames: ['Piantana studio'],
        x: 54.6,
        y: 21.4,
        lightRadius: 13,
        lightColor: '#fbbf24',
        nearbyPins: [11, 12, 8]
      },
      {
        pin: 11,
        name: 'Nest Cameretta',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'speaker',
        vendor: 'Google Nest Mini',
        googleName: 'Nest Cameretta',
        x: 60.4,
        y: 21.4,
        nearbyPins: [10, 12]
      },
      {
        pin: 12,
        name: 'Lampadario Eglo (3 Luci)',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'chandelier',
        chandelierId: 'eglo',
        vendor: 'Philips Hue (x3)',
        hueNames: ['Eglo 1', 'Eglo 2', 'Eglo 3'],
        x: 62.2,
        y: 27.2,
        lightRadius: 22,
        lightColor: '#fde047',
        nearbyPins: [10, 11, 13, 14]
      },
      {
        pin: 13,
        name: 'Purificatore Dyson HP11',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'climate',
        vendor: 'Dyson HP11',
        googleName: 'Purificatore',
        x: 69.2,
        y: 31.4,
        nearbyPins: [12, 14, 53]
      },

      // === CORRIDOIO CENTRALE & SUD ===
      {
        pin: 14,
        name: 'Corridoio studio',
        room: 'Corridoio',
        microZone: 'corridoio_trail',
        category: 'light',
        vendor: 'Philips Hue',
        hueNames: ['Corridoio studio'],
        x: 55.6,
        y: 38.1,
        lightRadius: 11,
        lightColor: '#fef08a',
        nearbyPins: [9, 12, 13, 15]
      },
      {
        pin: 15,
        name: 'Corridoio salone',
        room: 'Corridoio',
        microZone: 'corridoio_trail',
        category: 'light',
        vendor: 'Philips Hue',
        hueNames: ['Corridoio salone'],
        x: 42.1,
        y: 44.6,
        lightRadius: 11,
        lightColor: '#fef08a',
        nearbyPins: [9, 14, 16, 17, 18]
      },

      // === INGRESSO ===
      {
        pin: 16,
        name: 'Nest salone',
        room: 'Ingresso',
        microZone: 'ingresso',
        category: 'speaker',
        vendor: 'Google Nest Mini',
        googleName: 'Nest salone',
        x: 46.6,
        y: 50.8,
        nearbyPins: [15, 17, 18]
      },
      {
        pin: 17,
        name: 'Telecamera Salone',
        room: 'Ingresso',
        microZone: 'ingresso',
        category: 'camera',
        cameraId: 'salone',
        vendor: 'TP-Link Tapo C200',
        x: 49.5,
        y: 50.6,
        baseHeadingDeg: 175, // Guarda verso il Salone Sud
        nearbyPins: [16, 18, 19, 20, 21, 22, 27, 28]
      },
      {
        pin: 18,
        name: 'Piantana ingresso',
        room: 'Ingresso',
        microZone: 'ingresso',
        category: 'light',
        vendor: 'Philips Hue Color',
        supportsColor: true,
        hueNames: ['Piantana ingresso'],
        x: 52.5,
        y: 50.8,
        lightRadius: 13,
        lightColor: '#f59e0b',
        nearbyPins: [15, 16, 17, 22]
      },

      // === SALONE: MICRO-ZONA DIVANO & CENTRO ===
      {
        pin: 19,
        name: 'Ciabatta salotto',
        room: 'Salone',
        microZone: 'isola_divano',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Ciabatta salotto',
        x: 27.4,
        y: 59.2,
        nearbyPins: [20, 21, 17]
      },
      {
        pin: 20,
        name: 'Piantana divano',
        room: 'Salone',
        microZone: 'isola_divano',
        category: 'light',
        vendor: 'Philips Hue Color',
        supportsColor: true,
        hueNames: ['Piantana divano'],
        x: 25.4,
        y: 58.7,
        lightRadius: 15,
        lightColor: '#fb923c',
        nearbyPins: [19, 21, 26]
      },
      {
        pin: 21,
        name: 'Lampadario Giunone (6 Luci)',
        room: 'Salone',
        microZone: 'salone_centro',
        category: 'chandelier',
        chandelierId: 'giunone',
        vendor: 'Philips Hue (x6)',
        hueNames: ['Giunone 1', 'Giunone 2', 'Giunone 3', 'Giunone 4', 'Giunone 5', 'Giunone 6'],
        x: 38.6,
        y: 72.2,
        lightRadius: 28,
        lightColor: '#fde047',
        nearbyPins: [19, 20, 22, 23, 24, 25, 26, 27, 28]
      },

      // === SALONE: MICRO-ZONA PARETE TV & CINEMA ===
      {
        pin: 22,
        name: 'Presa televisione',
        room: 'Salone',
        microZone: 'cinema_tv',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Presa televisione',
        x: 51.8,
        y: 64.2,
        nearbyPins: [23, 24, 25, 21]
      },
      {
        pin: 23,
        name: 'TV 1 (Retroilluminazione Nord)',
        room: 'Salone',
        microZone: 'cinema_tv',
        category: 'light',
        vendor: 'Philips Hue Play/TV',
        supportsColor: true,
        hueNames: ['TV 1'],
        x: 52.4,
        y: 66.8,
        lightRadius: 12,
        lightColor: '#a855f7',
        nearbyPins: [22, 24, 25, 21]
      },
      {
        pin: 24,
        name: 'Google TV Streamer',
        room: 'Salone',
        microZone: 'cinema_tv',
        category: 'tv',
        vendor: 'Google TV',
        googleName: 'Google TV',
        x: 51.2,
        y: 71.2,
        nearbyPins: [22, 23, 25, 21]
      },
      {
        pin: 25,
        name: 'TV 2 (Retroilluminazione Sud)',
        room: 'Salone',
        microZone: 'cinema_tv',
        category: 'light',
        vendor: 'Philips Hue Play/TV',
        supportsColor: true,
        hueNames: ['TV 2'],
        x: 52.4,
        y: 71.8,
        lightRadius: 12,
        lightColor: '#a855f7',
        nearbyPins: [24, 23, 22, 28]
      },

      // === SALONE: ANGOLO TIFFANY & MICRO-ZONA LETTURA ===
      {
        pin: 26,
        name: 'Lampada Tiffany',
        room: 'Salone',
        microZone: 'isola_divano',
        category: 'light',
        vendor: 'Philips Hue Color',
        supportsColor: true,
        hueNames: ['Lampada Tiffany'],
        x: 25.8,
        y: 86.4,
        lightRadius: 14,
        lightColor: '#f59e0b',
        nearbyPins: [33, 20, 21]
      },
      {
        pin: 27,
        name: 'Piantana Libreria',
        room: 'Salone',
        microZone: 'angolo_lettura',
        category: 'light',
        vendor: 'Philips Hue Color',
        supportsColor: true,
        hueNames: ['Piantana Libreria', 'Piantana Vetrina'],
        x: 60.6,
        y: 82.0,
        lightRadius: 14,
        lightColor: '#fbbf24',
        nearbyPins: [28, 43, 51, 21]
      },
      {
        pin: 28,
        name: 'Angolo lettura (Presa)',
        room: 'Salone',
        microZone: 'angolo_lettura',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Angolo lettura',
        merossAliases: ['Angolo bar'],
        googleName: 'Angolo Lettura',
        x: 55.2,
        y: 76.4,
        nearbyPins: [27, 43, 51, 25]
      },

      // === CUCINA (Sud-Est) ===
      {
        pin: 29,
        name: 'Lampadario Cucina (3 Luci)',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'chandelier',
        chandelierId: 'cucina',
        vendor: 'Philips Hue (x3)',
        hueNames: ['Cucina 1', 'Cucina 2', 'Cucina 3'],
        x: 64.0,
        y: 67.6,
        lightRadius: 21,
        lightColor: '#fef08a',
        nearbyPins: [30, 31, 32]
      },
      {
        pin: 30,
        name: 'Nest Cucina',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'speaker',
        vendor: 'Google Nest Mini',
        googleName: 'Nest Cucina',
        x: 57.6,
        y: 72.8,
        nearbyPins: [29, 28, 32]
      },
      {
        pin: 31,
        name: 'Lavastoviglie LG ThinQ',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'appliance',
        vendor: 'LG ThinQ',
        thinqRole: 'dishwasher',
        googleName: 'Lavastoviglie',
        x: 71.2,
        y: 61.8,
        nearbyPins: [29, 32]
      },
      {
        pin: 32,
        name: 'Presa cucina',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Presa cucina',
        appliancesSummary: 'Angolo snack & colazione (tostapane, bollitore, microonde, friggitrice ad aria)',
        appliancesList: ['Tostapane', 'Bollitore elettrico', 'Forno a microonde', 'Friggitrice ad aria'],
        x: 71.6,
        y: 70.4,
        nearbyPins: [29, 31, 30]
      },

      // === TERMOVALVOLE CALORIFERI BOSCH EASYCONTROL CT200 (9 ZONE REALI) ===
      {
        pin: 33,
        name: 'Termovalvola Salone',
        room: 'Salone',
        microZone: 'salone_centro',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Salone',
        zoneId: 'zn10',
        x: 41.0,
        y: 90.5,
        nearbyPins: [45, 26, 21]
      },
      {
        pin: 34,
        name: 'Termovalvola Cucina',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Cucina',
        zoneId: 'zn9',
        x: 73.2,
        y: 64.0,
        nearbyPins: [31, 32, 29]
      },
      {
        pin: 35,
        name: 'Termovalvola Camera da letto',
        room: 'Camera da letto',
        microZone: 'lato_alex',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Camera da letto',
        zoneId: 'zn7',
        x: 45.0,
        y: 6.2,
        nearbyPins: [4, 6, 1]
      },
      {
        pin: 36,
        name: 'Termovalvola Cameretta',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Cameretta',
        zoneId: 'zn3',
        x: 68.4,
        y: 22.0,
        nearbyPins: [10, 11, 12]
      },
      {
        pin: 37,
        name: 'Termovalvola Bagno Alex',
        room: 'Bagno Alex',
        microZone: 'lavanderia',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Bagno Alex',
        zoneId: 'zn6',
        x: 26.2,
        y: 34.4,
        nearbyPins: [7, 8]
      },
      {
        pin: 38,
        name: 'Termovalvola Bagno Cinzia',
        room: 'Bagno Cinzia',
        microZone: 'bagno_doccia',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Bagno Cinzia',
        zoneId: 'zn4',
        x: 78.2,
        y: 44.0,
        nearbyPins: [17]
      },
      {
        pin: 39,
        name: 'Termovalvola Cabina armadio',
        room: 'Cabina armadio',
        microZone: 'guardaroba',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Cabina armadio',
        zoneId: 'zn5',
        x: 68.0,
        y: 53.0,
        nearbyPins: [15]
      },
      {
        pin: 40,
        name: 'Termovalvola Ingresso',
        room: 'Ingresso',
        microZone: 'ingresso',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Ingresso',
        zoneId: 'zn8',
        x: 50.4,
        y: 50.6,
        nearbyPins: [17, 18, 16]
      },
      {
        pin: 41,
        name: 'Termovalvola Corridoio 2',
        room: 'Corridoio',
        microZone: 'corridoio_notte',
        category: 'valve',
        vendor: 'Bosch Radiator Thermostat',
        boschName: 'Corridoio 2',
        zoneId: 'zn2',
        x: 50.0,
        y: 34.6,
        nearbyPins: [14, 13]
      },
      {
        pin: 42,
        name: 'Baby Monitor',
        room: 'Camera da letto',
        microZone: 'culla_francesco',
        category: 'camera',
        cameraId: 'baby',
        vendor: 'GHB BABY6T 2K',
        x: 30.5,
        y: 18.5,
        baseHeadingDeg: -90,
        nearbyPins: [1, 2, 3, 6]
      },
      {
        pin: 43,
        name: 'Stampante Pantum P2500W',
        room: 'Salone',
        microZone: 'angolo_lettura',
        category: 'printer',
        vendor: 'Pantum',
        x: 62.2,
        y: 81.2,
        nearbyPins: [27, 28, 51]
      },
      {
        pin: 44,
        name: 'Asciugatrice LG ThinQ',
        room: 'Bagno Alex',
        microZone: 'bagno_relax',
        category: 'appliance',
        vendor: 'LG ThinQ',
        thinqRole: 'dryer',
        googleName: 'Asciugatrice',
        x: 34.5,
        y: 55.0,
        nearbyPins: [9, 10]
      },
      {
        pin: 45,
        name: 'Condizionatore Salone',
        room: 'Salone',
        microZone: 'salone_centro',
        category: 'climate',
        isHaierAc: true,
        haierUnitId: 'salone',
        vendor: 'Haier SmartAir2',
        x: 52.6,
        y: 87.2,
        nearbyPins: [27, 33, 21]
      },
      {
        pin: 46,
        name: 'Condizionatore Cameretta',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'climate',
        isHaierAc: true,
        haierUnitId: 'cameretta',
        vendor: 'Haier SmartAir2',
        x: 64.0,
        y: 26.5,
        nearbyPins: [36, 10, 11, 12, 54]
      },
      {
        pin: 47,
        name: 'Spina asciugatrice',
        room: 'Bagno Alex',
        microZone: 'lavanderia',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Spina asciugatrice',
        x: 30.8,
        y: 34.0,
        nearbyPins: [7, 44, 37, 9, 8]
      },
      {
        pin: 48,
        name: 'Presa lavastoviglie',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Presa lavastoviglie',
        x: 68.0,
        y: 61.8,
        nearbyPins: [31, 32, 29, 34]
      },
      {
        pin: 49,
        name: 'Hue Sync Box',
        room: 'Salone',
        microZone: 'cinema_tv',
        category: 'tv',
        vendor: 'Philips Hue Sync Box 4K',
        syncBoxId: 'salone',
        x: 52.2,
        y: 70.0,
        nearbyPins: [22, 23, 24, 25]
      },
      {
        pin: 50,
        name: 'Samsung Soundbar',
        room: 'Salone',
        microZone: 'cinema_tv',
        category: 'tv',
        vendor: 'Samsung HW-QS750F 5.1.2',
        soundbarId: 'salone',
        x: 50.4,
        y: 68.5,
        nearbyPins: [22, 23, 24, 25, 49]
      },
      {
        pin: 51,
        name: 'Albero di Natale',
        room: 'Salone',
        microZone: 'salone_centro',
        category: 'light',
        vendor: 'Twinkly Strings 500 RGBW',
        twinklyId: 'albero_natale',
        supportsColor: true,
        x: 51.2,
        y: 77.5,
        lightRadius: 18,
        lightColor: '#10b981',
        nearbyPins: [28, 27, 43, 25, 21]
      },
      {
        pin: 52,
        name: 'Samsung TV',
        room: 'Salone',
        microZone: 'cinema_tv',
        category: 'tv',
        vendor: 'Samsung Smart TV (SmartThings)',
        smartthingsTvId: 'salone',
        x: 51.8,
        y: 68.5,
        nearbyPins: [22, 23, 24, 25, 49, 50]
      },
      {
        pin: 53,
        name: 'Spina Dyson',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Spina Dyson',
        linkedDevicePin: 13,
        x: 71.8,
        y: 34.0,
        nearbyPins: [13, 12, 14, 36]
      },
      {
        pin: 54,
        name: 'Presa Condizionatore Cameretta',
        room: 'Cameretta',
        microZone: 'studio_focus',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Presa Condizionatore Cameretta',
        linkedDevicePin: 46,
        x: 67.2,
        y: 26.5,
        nearbyPins: [46, 36, 10, 11, 12]
      },
      {
        pin: 55,
        name: 'Spina Frigo',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Spina Frigo',
        alwaysOn: true,
        powerCutProtected: true,
        description: 'Frigorifero e freezer combinati in cucina (presa protetta Sempre ON)',
        x: 64.5,
        y: 66.5,
        nearbyPins: [56, 32, 31, 48, 29]
      },
      {
        pin: 56,
        name: 'Spina Forno',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'plug',
        vendor: 'Meross Smart Plug',
        merossName: 'Spina Forno',
        merossAliases: ['Spina Freezer'],
        googleName: 'Spina Forno',
        alwaysOn: false,
        powerCutProtected: false,
        description: 'Forno elettrico da incasso in cucina (controllabile da remoto, escluso da Always-ON)',
        x: 64.5,
        y: 71.5,
        nearbyPins: [55, 32, 31, 48, 29]
      },
      {
        pin: 57,
        name: 'Volvo EX30',
        room: 'Box Auto',
        microZone: 'box_auto',
        category: 'ev',
        vendor: 'Volvo Cars',
        x: 13.0,
        y: 47.9,
        nearbyPins: [58]
      },
      {
        pin: 58,
        name: 'ABB Wallbox Terra AC',
        room: 'Box Auto',
        microZone: 'box_auto',
        category: 'wallbox',
        vendor: 'ABB E-mobility',
        x: 15.6,
        y: 38.6,
        nearbyPins: [57]
      },
      {
        pin: 59,
        name: 'Presa Cappa Cucina',
        room: 'Cucina',
        microZone: 'cucina_operativa',
        category: 'plug',
        vendor: 'Shelly 1PM Gen3',
        shellyId: 'cappa_cucina',
        x: 61.0,
        y: 63.5,
        nearbyPins: [29, 31, 32, 55]
      },
      {
        pin: 60,
        name: "Porta d'Ingresso",
        room: 'Ingresso',
        microZone: 'ingresso',
        category: 'sensor',
        vendor: 'Shelly BLU Door/Window',
        shellyDoorId: 'porta_ingresso',
        x: 39.8,
        y: 53.1,
        nearbyPins: [16, 17, 18]
      }
    ];

    this.microZones = [
      {
        id: 'cinema_tv',
        name: '🎬 Cinema & Ambilight TV',
        room: 'Salone',
        pins: [22, 23, 24, 25, 20, 26, 21, 49, 50, 52],
        description: 'Accende TV 1 (#23) e TV 2 (#25) al 35%, spegne i riflessi del Lampadario Giunone (#21) e imposta Divano (#20) e Tiffany (#26) al 20%.'
      },
      {
        id: 'angolo_lettura',
        name: '📖 Isola Angolo Lettura',
        room: 'Salone',
        pins: [27, 28, 43, 21],
        description: 'Attiva la Presa Angolo Lettura (#28) e la Piantana Libreria (#27) all\'85%, spegnendo le luci forti centrali.'
      },
      {
        id: 'isola_divano',
        name: '🛋️ Isola Divano & Relax',
        room: 'Salone',
        pins: [19, 20, 26, 21],
        description: 'Accende Ciabatta Salotto (#19), Piantana Divano (#20) al 75%, Lampada Tiffany (#26) al 65% e Giunone in Eco-2.'
      },
      {
        id: 'lato_cinzia',
        name: '🛏️ Notte: Solo Lato Cinzia (#1)',
        room: 'Camera da letto',
        pins: [1, 2, 3, 4],
        description: 'Accende solo il Comodino Cinzia (#1) al 25% soffuso e spegne Nuvoletta (#3) e Comodino Alex (#4).'
      },
      {
        id: 'lato_alex',
        name: '🛏️ Notte: Solo Lato Alex (#4)',
        room: 'Camera da letto',
        pins: [4, 5, 3, 1],
        description: 'Accende solo il Comodino Alex (#4) al 25% soffuso e spegne Nuvoletta (#3) e Comodino Cinzia (#1).'
      },
      {
        id: 'studio_focus',
        name: '💻 Smart Working Cameretta',
        room: 'Cameretta',
        pins: [10, 11, 12, 13],
        description: 'Accende Piantana Studio (#10) al 100% e Lampadario Eglo (#12) al 90% per massima concentrazione.'
      }
    ];

    this.hiddenPins = [];
    this.defaultPins = JSON.parse(JSON.stringify(this.pins));
    this.furnitureItems = JSON.parse(JSON.stringify(DEFAULT_FURNITURE_ITEMS));
    this.loadCustomLayout();
    this.loadCustomFurniture();
    this.initDbCustomLayout();
    this.initDbCustomFurniture();
    this.startProximityReflexLoop();
  }

  /**
   * Verifica se una coordinata SVG (x: 0..1000, y: 0..1300) cade dentro il perimetro delle stanze della casa
   */
  isInsideHouseSvg(svgX, svgY, margin = 14) {
    const x = Number(svgX);
    const y = Number(svgY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
    const boxes = [
      [240, 55, 530, 320],   // Camera da letto
      [530, 55, 735, 252],   // Balcone Nord
      [240, 320, 390, 492],  // Bagno Alex
      [492, 252, 735, 455],  // Cameretta
      [600, 455, 815, 592],  // Bagno Cinzia
      [452, 518, 538, 665],  // Ripostiglio
      [538, 592, 815, 758],  // Cabina armadio
      [390, 320, 492, 665],  // Corridoio verticale
      [492, 455, 600, 592],  // Corridoio snodo
      [492, 592, 538, 665],  // Corridoio sud
      [390, 665, 538, 768],  // Ingresso
      [235, 768, 538, 1222], // Salone
      [538, 1010, 640, 1112],// Salone estensione
      [538, 758, 748, 1010], // Cucina
      [538, 1010, 748, 1222], // Balcone Sud
      [55, 500, 205, 755]    // Pertinenza Box Auto
    ];
    return boxes.some(([x1, y1, x2, y2]) => (
      x >= x1 - margin && x <= x2 + margin && y >= y1 - margin && y <= y2 + margin
    ));
  }

  /**
   * Individua pin ridondanti (singole lampadine di lampadari, duplicati, eliminati o fuori perimetro)
   */
  isRedundantOrOutsidePin(p) {
    if (!p) return false;
    if (this.hiddenPins.includes(Number(p.pin))) return true;
    const name = String(p.name || '').trim();
    if (/^(Giunone|Eglo|Cucina)\s+\d+$/i.test(name)) return true;
    if (p.category === 'other' && /^(Hue Bridge|Salone|TV 1|TV 2|Asciugatrice|Computer)$/i.test(name)) return true;
    if (typeof p.x === 'number' && typeof p.y === 'number') {
      if (!this.isInsideHouseSvg(p.x * 10, p.y * 13.37)) return true;
    }
    return false;
  }

  /**
   * Normalizza i nomi stanza legacy e separa Corridoio / Ingresso in base alle coordinate.
   */
  normalizeRoomName(roomName, xPct = null, yPct = null) {
    const raw = String(roomName || '').trim();
    const lower = raw.toLowerCase();
    const ROOM_MIGRATION_MAP = {
      'bagno': 'Bagno Alex',
      'bagno lavanderia': 'Bagno Alex',
      'bagno principale': 'Bagno Cinzia',
      'salone living': 'Salone',
      'cucina abitabile': 'Cucina',
      'cameretta / studio': 'Cameretta',
      'cameretta/studio': 'Cameretta'
    };

    const hasCoords = xPct !== null && yPct !== null && Number.isFinite(Number(xPct)) && Number.isFinite(Number(yPct));
    const coordRoom = hasCoords ? this.detectRoomFromCoords(Number(xPct), Number(yPct)) : null;

    let normalized = ROOM_MIGRATION_MAP[lower] || raw;
    if (lower === 'corridoio & ingresso') {
      normalized = coordRoom || 'Corridoio';
    }
    if (coordRoom === 'Ingresso' && (!normalized || normalized === 'Corridoio' || normalized === 'Salone' || lower === 'corridoio & ingresso')) {
      normalized = 'Ingresso';
    }
    if (coordRoom === 'Cameretta' && normalized === 'Camera da letto') {
      normalized = 'Cameretta';
    }
    return normalized;
  }

  /**
   * Migra in memoria i nomi stanza e le coordinate legacy di fabbrica di tutti i pin caricati, restituendo true se modificati.
   */
  normalizePinsRooms() {
    const LEGACY_PIN_COORDS_MIGRATION = [
      { pin: 8, oldX: 44.2, oldY: 26.2, x: 43.4, y: 24.2, room: 'Corridoio' },
      { pin: 9, oldX: 42.4, oldY: 32.0, x: 43.6, y: 30.5, room: 'Corridoio' },
      { pin: 14, oldX: 56.4, oldY: 36.8, x: 55.6, y: 38.1, room: 'Corridoio' },
      { pin: 41, oldX: 44.0, oldY: 32.0, x: 50.0, y: 34.6, room: 'Corridoio' },
      { pin: 16, oldX: 43.2, oldY: 51.5, x: 46.6, y: 50.8, room: 'Ingresso' },
      { pin: 17, oldX: 47.4, oldY: 54.4, x: 49.5, y: 50.6, room: 'Ingresso' },
      { pin: 40, oldX: 51.9, oldY: 53.5, x: 50.4, y: 50.6, room: 'Ingresso' },
      { pin: 18, oldX: 51.4, oldY: 51.5, x: 52.5, y: 50.8, room: 'Ingresso' },
      { pin: 60, oldX: 41.2, oldY: 53.5, x: 39.8, y: 53.1, room: 'Ingresso' },
      { pin: 20, oldX: 31.8, oldY: 63.4, x: 25.4, y: 58.7, room: 'Salone' },
      { pin: 19, oldX: 27.2, oldY: 59.8, x: 27.4, y: 59.2, room: 'Salone' },
      { pin: 22, oldX: 50.4, oldY: 63.4, x: 51.8, y: 64.2, room: 'Salone' },
      { pin: 23, oldX: 50.4, oldY: 67.2, x: 52.4, y: 66.8, room: 'Salone' },
      { pin: 52, oldX: 50.4, oldY: 69.0, x: 51.8, y: 68.5, room: 'Salone' },
      { pin: 50, oldX: 53.4, oldY: 71.0, x: 50.4, y: 68.5, room: 'Salone' },
      { pin: 49, oldX: 47.4, oldY: 71.0, x: 52.2, y: 70.0, room: 'Salone' },
      { pin: 24, oldX: 50.4, oldY: 71.0, x: 51.2, y: 71.2, room: 'Salone' },
      { pin: 25, oldX: 50.4, oldY: 74.8, x: 52.4, y: 71.8, room: 'Salone' },
      { pin: 51, oldX: 36.2, oldY: 86.5, x: 51.2, y: 77.5, room: 'Salone' },
      { pin: 28, oldX: 55.6, oldY: 78.2, x: 55.2, y: 76.4, room: 'Salone' },
      { pin: 43, oldX: 68.5, oldY: 38.5, x: 62.2, y: 81.2, room: 'Salone', microZone: 'angolo_lettura' },
      { pin: 27, oldX: 61.2, oldY: 79.8, x: 60.6, y: 82.0, room: 'Salone' },
      { pin: 45, oldX: 34.0, oldY: 78.0, x: 52.6, y: 87.2, room: 'Salone' },
      { pin: 33, oldX: 30.0, oldY: 79.2, x: 41.0, y: 90.5, room: 'Salone' },
      { pin: 26, oldX: 27.6, oldY: 87.8, x: 25.8, y: 86.4, room: 'Salone' }
    ];

    let changed = false;
    for (const p of this.pins) {
      const m = LEGACY_PIN_COORDS_MIGRATION.find((entry) => entry.pin === Number(p.pin));
      if (m && Math.abs(Number(p.x) - m.oldX) < 0.35 && Math.abs(Number(p.y) - m.oldY) < 0.35) {
        p.x = m.x;
        p.y = m.y;
        p.room = m.room;
        if (m.microZone) p.microZone = m.microZone;
        changed = true;
      }
      const nextRoom = this.normalizeRoomName(p.room, p.x, p.y);
      if (nextRoom && nextRoom !== p.room) {
        p.room = nextRoom;
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Costruisce la mappa serializzabile dei pin correnti per persistenza file/TiDB.
   */
  buildCustomLayoutMap() {
    const map = { __hiddenPins: this.hiddenPins };
    for (const p of this.pins) {
      map[p.pin] = {
        pin: p.pin,
        name: p.name,
        category: p.category,
        x: p.x,
        y: p.y,
        room: p.room,
        nearbyPins: p.nearbyPins
      };
    }
    return map;
  }

  /**
   * Sincronizza posizioni e stanze salvate su TiDB Cloud (db_home_os)
   */
  async initDbCustomLayout() {
    try {
      const saved = await db.get('spatial-custom-layout');
      if (saved && typeof saved === 'object') {
        if (Array.isArray(saved.__hiddenPins)) {
          this.hiddenPins = Array.from(new Set([...this.hiddenPins, ...saved.__hiddenPins.map(Number)]));
        }
        for (const [key, custom] of Object.entries(saved)) {
          if (key === '__hiddenPins') continue;
          const pinNum = Number(key);
          if (this.hiddenPins.includes(pinNum)) continue;
          let p = this.pins.find(item => item.pin === pinNum);
          if (p && custom) {
            if (typeof custom.x === 'number') p.x = custom.x;
            if (typeof custom.y === 'number') p.y = custom.y;
            if (custom.room) p.room = custom.room;
            if (Array.isArray(custom.nearbyPins)) p.nearbyPins = custom.nearbyPins;
          } else if (!p && custom && custom.name && !this.isRedundantOrOutsidePin(custom)) {
            this.pins.push({
              pin: pinNum,
              name: custom.name,
              category: custom.category || 'other',
              x: custom.x || 50,
              y: custom.y || 50,
              room: custom.room || 'Salone',
              nearbyPins: custom.nearbyPins || []
            });
          }
        }
      }
      const changed = this.normalizePinsRooms();
      if (changed && db.isInitialized && db.pool) {
        db.set('spatial-custom-layout', this.buildCustomLayoutMap(), false).catch(() => {});
      }
    } catch (_) {}
  }

  /**
   * Carica posizioni e stanze personalizzate salvate dall'utente tramite Drag & Drop
   */
  loadCustomLayout() {
    try {
      if (fs.existsSync(CUSTOM_LAYOUT_FILE)) {
        const saved = JSON.parse(fs.readFileSync(CUSTOM_LAYOUT_FILE, 'utf8'));
        if (saved && typeof saved === 'object') {
          if (Array.isArray(saved.__hiddenPins)) {
            this.hiddenPins = Array.from(new Set([...this.hiddenPins, ...saved.__hiddenPins.map(Number)]));
          }
          for (const p of this.pins) {
            const custom = saved[p.pin];
            if (custom) {
              if (typeof custom.x === 'number') p.x = custom.x;
              if (typeof custom.y === 'number') p.y = custom.y;
              if (custom.room) p.room = custom.room;
              if (Array.isArray(custom.nearbyPins)) p.nearbyPins = custom.nearbyPins;
            }
          }
        }
      }
      this.normalizePinsRooms();
    } catch (e) {
      console.warn('[SpatialEngine] Impossibile caricare spatial-custom-layout.json:', e.message);
    }
  }

  saveCustomLayout() {
    try {
      const map = this.buildCustomLayoutMap();
      fs.writeFileSync(CUSTOM_LAYOUT_FILE, JSON.stringify(map, null, 2), 'utf8');
      try {
        Promise.resolve(db.set('spatial-custom-layout', map, false)).catch(() => {});
      } catch (_) {}
    } catch (e) {
      console.warn('[SpatialEngine] Errore salvataggio layout:', e.message);
    }
  }

  async initDbCustomFurniture() {
    try {
      const saved = await db.get('spatial-furniture-layout');
      if (saved && Array.isArray(saved.items) && saved.items.length > 0) {
        const normalized = [];
        for (const raw of saved.items) {
          try {
            const item = validateAndNormalizeFurnitureItem(raw, (cx, cy) => this.detectRoomFromSvgPoint(cx, cy));
            if (item.id) normalized.push(item);
          } catch (_) {}
        }
        if (normalized.length > 0) {
          this.furnitureItems = normalized;
        }
      }
    } catch (_) {}
  }

  loadCustomFurniture() {
    try {
      if (fs.existsSync(CUSTOM_FURNITURE_FILE)) {
        const saved = JSON.parse(fs.readFileSync(CUSTOM_FURNITURE_FILE, 'utf8'));
        const list = Array.isArray(saved) ? saved : saved?.items;
        if (Array.isArray(list) && list.length > 0) {
          const normalized = [];
          for (const raw of list) {
            try {
              const item = validateAndNormalizeFurnitureItem(raw, (cx, cy) => this.detectRoomFromSvgPoint(cx, cy));
              if (item.id) normalized.push(item);
            } catch (_) {}
          }
          if (normalized.length > 0) {
            this.furnitureItems = normalized;
          }
        }
      }
    } catch (e) {
      console.warn('[SpatialEngine] Impossibile caricare spatial-furniture-layout.json:', e.message);
    }
  }

  saveCustomFurniture() {
    try {
      const payload = { items: this.furnitureItems };
      fs.writeFileSync(CUSTOM_FURNITURE_FILE, JSON.stringify(payload, null, 2), 'utf8');
      try {
        Promise.resolve(db.set('spatial-furniture-layout', payload, false)).catch(() => {});
      } catch (_) {}
    } catch (e) {
      console.warn('[SpatialEngine] Errore salvataggio arredi:', e.message);
    }
  }

  getFurnitureState() {
    return {
      items: this.furnitureItems,
      catalog: FURNITURE_CATALOG,
      categories: FURNITURE_CATEGORIES
    };
  }

  upsertFurnitureItem(payload = {}) {
    const item = validateAndNormalizeFurnitureItem(payload, (cx, cy) => this.detectRoomFromSvgPoint(cx, cy));
    if (!item.id) {
      item.id = `furn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    }
    const idx = this.furnitureItems.findIndex((f) => f.id === item.id);
    if (idx >= 0) {
      this.furnitureItems[idx] = item;
    } else {
      this.furnitureItems.push(item);
    }
    this.saveCustomFurniture();
    eventLogger.log('spatial_furniture', `🛋️ Arredo "${item.label}" (${item.type}) salvato in ${item.room}`);
    try {
      eventBus?.publish?.('spatial:layout_changed', { source: 'spatial-engine', action: 'furniture_upsert', id: item.id });
    } catch (_) {}
    return { item, items: this.furnitureItems };
  }

  removeFurnitureItem(id) {
    const targetId = String(id || '').trim();
    const idx = this.furnitureItems.findIndex((f) => f.id === targetId);
    if (idx < 0) {
      throw new Error(`Arredo "${targetId}" non trovato`);
    }
    const [removed] = this.furnitureItems.splice(idx, 1);
    this.saveCustomFurniture();
    eventLogger.log('spatial_furniture', `🗑️ Arredo "${removed.label}" rimosso dalla planimetria`);
    try {
      eventBus?.publish?.('spatial:layout_changed', { source: 'spatial-engine', action: 'furniture_remove', id: targetId });
    } catch (_) {}
    return { deletedId: targetId, items: this.furnitureItems };
  }

  resetFurnitureLayout() {
    this.furnitureItems = JSON.parse(JSON.stringify(DEFAULT_FURNITURE_ITEMS));
    try {
      if (fs.existsSync(CUSTOM_FURNITURE_FILE)) {
        fs.unlinkSync(CUSTOM_FURNITURE_FILE);
      }
    } catch (_) {}
    try {
      Promise.resolve(db.delete('spatial-furniture-layout')).catch(() => {});
    } catch (_) {}
    eventLogger.log('spatial_furniture', '🔄 Ripristinati arredi originali di fabbrica sulla planimetria 2D.');
    try {
      eventBus?.publish?.('spatial:layout_changed', { source: 'spatial-engine', action: 'furniture_reset', id: null });
    } catch (_) {}
    return { items: this.furnitureItems };
  }

  /**
   * Determina in quale stanza architettonica cade una coordinata SVG isotropa (0..1000, 0..1300)
   */
  detectRoomFromSvgPoint(sx, sy) {
    const x = Number(sx);
    const y = Number(sy);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

    if (x >= 55 && x <= 205 && y >= 500 && y <= 755) return 'Box Auto';
    if (x >= 492 && x <= 735 && y >= 252 && y <= 455) return 'Cameretta';
    if (x >= 240 && x <= 530 && y >= 55 && y <= 320) return 'Camera da letto';
    if (x > 530 && x <= 735 && y >= 55 && y < 252) return 'Balcone Nord';
    if (x >= 240 && x <= 390 && y > 320 && y <= 492) return 'Bagno Alex';
    if (x >= 600 && x <= 815 && y > 455 && y <= 592) return 'Bagno Cinzia';
    if (x >= 452 && x <= 538 && y >= 518 && y <= 665) return 'Ripostiglio';
    if (x >= 538 && x <= 815 && y > 592 && y <= 758) return 'Cabina armadio';
    if (
      (x >= 235 && x <= 538 && y >= 768 && y <= 1222) ||
      (x > 538 && x <= 640 && y >= 1010 && y <= 1112)
    ) {
      return 'Salone';
    }
    if (x > 538 && x <= 748 && y >= 758 && y <= 1010) return 'Cucina';
    if (
      (x > 640 && x <= 748 && y > 1010 && y <= 1222) ||
      (x >= 538 && x <= 748 && y > 1112 && y <= 1222)
    ) {
      return 'Balcone Sud';
    }
    if (x >= 390 && x <= 538 && y > 665 && y <= 768) return 'Ingresso';
    if (x >= 385 && x <= 600 && y >= 320 && y <= 665) return 'Corridoio';
    return null;
  }

  /**
   * Determina in quale stanza architettonica cade la coordinata (x%, y%)
   * (ViewBox SVG: xSvg = x * 10, ySvg = y * 13.37)
   */
  detectRoomFromCoords(xPct, yPct) {
    return this.detectRoomFromSvgPoint(Number(xPct) * 10, Number(yPct) * 13.37);
  }

  /**
   * Ricalcola dinamicamente i dispositivi vicini (nearbyPins) in base alla distanza euclidea
   * e alla co-presenza nella stessa stanza dopo uno spostamento Drag & Drop.
   */
  recalculateProximityGraph() {
    for (const p of this.pins) {
      const scored = this.pins
        .filter(other => other.pin !== p.pin)
        .map(other => {
          const dist = Math.hypot(p.x - other.x, p.y - other.y);
          const effectiveDist = other.room === p.room ? dist * 0.65 : dist * 1.25;
          return { pin: other.pin, dist, effectiveDist, sameRoom: other.room === p.room };
        })
        .filter(item => item.sameRoom || item.dist <= 16.5)
        .sort((a, b) => a.effectiveDist - b.effectiveDist)
        .slice(0, 5);

      if (scored.length > 0) {
        p.nearbyPins = scored.map(s => s.pin);
      }
    }
  }

  /**
   * Rimuove/nasconde definitivamente un pin dalla planimetria e dal layout salvato
   */
  removePin(pinNum) {
    const num = Number(pinNum);
    const idx = this.pins.findIndex(item => item.pin === num);
    const name = idx >= 0 ? this.pins[idx].name : `Pin #${num}`;
    if (idx >= 0) {
      this.pins.splice(idx, 1);
    }
    if (!this.hiddenPins.includes(num)) {
      this.hiddenPins.push(num);
    }
    this.recalculateProximityGraph();
    this.saveCustomLayout();
    eventLogger.log('spatial_remove', `🗑️ Dispositivo #${num} (${name}) rimosso dalla planimetria`);
    try {
      eventBus?.publish?.('spatial:layout_changed', { source: 'spatial-engine', action: 'remove', pin: num });
    } catch (_) {}
    return { success: true, deleted: true, pin: num, name };
  }

  /**
   * Sposta un dispositivo (Drag & Drop sulla planimetria) e aggiorna automaticamente stanza e vicini.
   * Se rilasciato fuori dal perimetro della casa, equivale al cestino e rimuove il pin.
   */
  movePin(pinNum, xPct, yPct, clientDetectedRoom = null) {
    let p = this.pins.find(item => item.pin === Number(pinNum));
    if (!p && typeof pinNum === 'string') {
      p = this.pins.find(item => item.name === pinNum || item.googleName === pinNum || item.merossName === pinNum);
    }

    // Se un pin esistente viene trascinato fuori dal perimetro della casa -> Cestino
    if (p && !this.isInsideHouseSvg(Number(xPct) * 10, Number(yPct) * 13.37)) {
      return this.removePin(p.pin);
    }
    
    // Se è un nuovo dispositivo dal cassetto "non collocati"
    if (!p) {
      const nextPin = this.pins.reduce((max, item) => Math.max(max, item.pin || 0), 0) + 1;
      const initialRoom = clientDetectedRoom || this.detectRoomFromCoords(Number(xPct), Number(yPct)) || 'Salone';
      p = {
        pin: nextPin,
        name: String(pinNum),
        room: initialRoom,
        category: 'other',
        x: Math.max(4, Math.min(92, +Number(xPct).toFixed(1))),
        y: Math.max(4, Math.min(95, +Number(yPct).toFixed(1))),
        nearbyPins: []
      };
      this.pins.push(p);
    }

    const newX = Math.max(4, Math.min(92, +Number(xPct).toFixed(1)));
    const newY = Math.max(4, Math.min(95, +Number(yPct).toFixed(1)));
    const oldRoom = p.room;

    const autoRoom = clientDetectedRoom || this.detectRoomFromCoords(newX, newY) || oldRoom;

    p.x = newX;
    p.y = newY;
    p.room = autoRoom;

    this.recalculateProximityGraph();
    this.saveCustomLayout();

    try {
      eventBus?.publish?.('spatial:layout_changed', { source: 'spatial-engine', action: 'move', pin: p.pin });
    } catch (_) {}

    const roomChanged = oldRoom !== autoRoom;
    if (roomChanged) {
      eventLogger.log(
        'spatial_move',
        `📦 Dispositivo #${p.pin} (${p.name}) spostato da "${oldRoom}" a "${autoRoom}" (${newX}%, ${newY}%)`
      );
    } else {
      eventLogger.log(
        'spatial_move',
        `📐 Posizione #${p.pin} (${p.name}) aggiornata in "${autoRoom}" (${newX}%, ${newY}%)`
      );
    }

    return {
      success: true,
      pin: p.pin,
      name: p.name,
      x: p.x,
      y: p.y,
      oldRoom,
      newRoom: p.room,
      roomChanged,
      nearbyPins: p.nearbyPins
    };
  }

  /**
   * Ripristina le posizioni e le stanze originali di fabbrica
   */
  resetCustomLayout() {
    this.pins = JSON.parse(JSON.stringify(this.defaultPins));
    try {
      if (fs.existsSync(CUSTOM_LAYOUT_FILE)) {
        fs.unlinkSync(CUSTOM_LAYOUT_FILE);
      }
    } catch (_) {}
    try {
      db.delete('spatial-custom-layout').catch(() => {});
    } catch (_) {}
    eventLogger.log('spatial_move', '🔄 Ripristinate posizioni e stanze originali sulla planimetria 2D.');
    try {
      eventBus?.publish?.('spatial:layout_changed', { source: 'spatial-engine', action: 'reset', pin: null });
    } catch (_) {}
    return { success: true, pinsCount: this.pins.length };
  }

  /**
   * Avvia il monitoraggio automatico di prossimità (es. Presa TV #22 -> Luci Ambilight #23/#25 vs Lampadario #21)
   */
  async checkProximityReflexTick() {
    try {
      const cinemaModOn = moduleRegistry.isEnabled('cinema_media');
      const twinklyModOn = moduleRegistry.isEnabled('twinkly');
      if (!cinemaModOn) return;

      const status = merossEnergy.getStatus();
      const tvPlug = (status.plugs || []).find(p => p.name.toLowerCase().includes('televisione'));
      const localTv = typeof samsungTvLocal?.getState === 'function' ? samsungTvLocal.getState() : null;
      const hasLocalTvOnline = Boolean(localTv && localTv.configured && localTv.online);
      const stTv = typeof smartthings?.getTvState === 'function' ? smartthings.getTvState() : null;
      const hasDeterministicTv = Boolean(stTv && stTv.configured && stTv.online);

      if (!tvPlug && !hasLocalTvOnline && !hasDeterministicTv) return;

      const isPlugOff = Boolean(tvPlug && tvPlug.isOn === false);
      const isTvActive = isPlugOff
        ? false
        : (hasLocalTvOnline
          ? Boolean(localTv.isOn)
          : (hasDeterministicTv ? Boolean(stTv.isOn) : (Boolean(tvPlug?.isOn) && Number(tvPlug.powerW) >= 50)));
      const isTvInactive = isPlugOff
        ? true
        : (hasLocalTvOnline
          ? !localTv.isOn
          : (hasDeterministicTv ? !stTv.isOn : (!tvPlug?.isOn || Number(tvPlug.powerW) < 28)));
      const powerLabel = hasLocalTvOnline
        ? `Tizen LAN ${localTv.isOn ? 'ON' : 'Standby'}`
        : (hasDeterministicTv
          ? `SmartThings ${stTv.isOn ? 'ON' : 'OFF'}${stTv.inputSource ? ` · ${stTv.inputSource}` : ''}`
          : `${tvPlug?.powerW ?? 0}W`);

      if (isTvActive && !this.lastTvState) {
        this.lastTvState = true;
        if (this.autoCinemaEnabled === true) {
          eventLogger.log('proximity_reflex', `🎬 [Prossimità #22→#23/#25] Rilevata accensione TV (${powerLabel}): attivazione automatica Bias Lighting TV 1 & TV 2 e anti-riflesso Giunone!`);
          await this.activateMicroZone('cinema_tv');
        }
      } else if (this.lastTvState && isTvInactive) {
        this.lastTvState = false;
        const wasSyncActive = hueSyncBox.getState()?.syncActive === true;
        if (wasSyncActive) {
          await hueSyncBox.stopSync().catch(() => {});
          eventLogger.log('proximity_reflex', `📺 [Prossimità #22] TV spenta (${powerLabel}): arresto automatico sincronizzazione Hue Sync Box.`);
        }
        if (this.autoCinemaEnabled === true && moduleRegistry.isEnabled('hue_lights')) {
          eventLogger.log('proximity_reflex', `📺 [Prossimità #22→#23/#25] TV spenta (${powerLabel}): spegnimento automatico retroilluminazione TV 1 (#23) e TV 2 (#25).`);
          await hueLocal.toggleLightByName('TV 1', false);
          await hueLocal.toggleLightByName('TV 2', false);
        }
        if (wasSyncActive || this.autoCinemaEnabled === true) {
          if (twinklyModOn) await twinklyLocal.onCinemaExit().catch(() => {});
          await smartthings.onCinemaExit().catch(() => {});
        }
      }
    } catch (_) {}
  }

  startProximityReflexLoop() {
    if (this.reflexInterval) clearInterval(this.reflexInterval);
    this.reflexInterval = setInterval(() => {
      this.checkProximityReflexTick().catch(() => {});
    }, 10000);
    if (typeof this.reflexInterval.unref === 'function') this.reflexInterval.unref();
  }

  /**
   * Restituisce lo stato live arricchito di tutti i 32 Pin della planimetria
   */
  getEnrichedMapState(homeSnapshot = {}) {
    const devices = homeSnapshot.devices || [];
    const plugs = homeSnapshot.energySummary?.plugs || [];
    const cameras = homeSnapshot.security?.cameras || [];
    const tvPlug = plugs.find(pl => String(pl.name || '').toLowerCase().includes('televisione'));
    const isTvPlugOff = Boolean(tvPlug && tvPlug.isOn === false);
    const angoloLetturaPlug = plugs.find(pl => {
      const n = String(pl.name || '').toLowerCase();
      return n.includes('angolo lettura') || n.includes('angolo bar');
    });
    const dysonPlug = plugs.find(pl => String(pl.name || '').toLowerCase().includes('dyson'));
    const camerettaAcPlug = plugs.find(pl => {
      const n = String(pl.name || '').toLowerCase();
      return n.includes('condizionatore') && n.includes('cameretta');
    });
    const applyLinkedPlugState = (clone, plug, plugPin, plugName) => {
      clone.linkedPlugPin = plugPin;
      clone.linkedPlugName = plugName;
      if (!plug) return;
      clone.powerW = Number(plug.powerW) || 0;
      clone.voltageV = plug.voltageV ?? 230;
      clone.currentA = plug.currentA ?? 0;
      clone.linkedPlugOn = Boolean(plug.isOn);
      if (plug.isOn === false) {
        clone.poweredOffByPlug = true;
        clone.isOn = false;
        clone.online = false;
        clone.statusLabel = 'Presa spenta';
      }
    };

    const enrichedPins = this.pins
      .filter(p => moduleRegistry.isPinEnabled(p.pin) && !this.isRedundantOrOutsidePin(p) && (!p.twinklyId || twinklyLocal.isVisible()))
      .map(p => {
      const clone = { ...p };
      if (Array.isArray(clone.nearbyPins)) {
        clone.nearbyPins = clone.nearbyPins.filter(np => moduleRegistry.isPinEnabled(np));
      }

      if (p.twinklyId) {
        const tw = twinklyLocal.getState();
        clone.twinkly = tw;
        clone.online = Boolean(tw.online);
        clone.isOn = Boolean(tw.online && tw.isOn);
        clone.brightness = tw.brightness ?? 0;
        clone.colorHex = tw.colorHex || '#10b981';
        clone.supportsColor = true;
        clone.capabilities = { color: true, colorTemp: false, whiteChannel: true };
        clone.deviceId = 'twinkly-christmas-tree';
      } else if (p.category === 'light') {
        const hueSt = hueLocal.getLightStateByName(p.hueNames[0]);
        const devMatch = devices.find(d => p.hueNames.some(hn => d.name.toLowerCase() === hn.toLowerCase()));
        clone.isOn = hueSt ? hueSt.isOn : Boolean(devMatch?.isOn);
        clone.brightness = hueSt ? hueSt.brightness : (devMatch?.brightness || (clone.isOn ? 80 : 0));
        clone.deviceId = devMatch?.id || null;
        const supportsColor = hueSt
          ? Boolean(hueSt.supportsColor ?? hueSt.capabilities?.color)
          : Boolean(p.supportsColor ?? p.capabilities?.color ?? /\bcolor\b|\bplay\b/i.test(p.vendor || ''));
        const supportsColorTemp = hueSt
          ? Boolean(hueSt.supportsColorTemp ?? hueSt.capabilities?.colorTemp ?? true)
          : Boolean(p.supportsColorTemp ?? true);
        clone.supportsColor = supportsColor;
        clone.capabilities = { color: supportsColor, colorTemp: supportsColorTemp };
        if (hueSt?.colorHex) clone.colorHex = hueSt.colorHex;
        if (hueSt?.colormode) clone.colormode = hueSt.colormode;
        const syncActive = Boolean(hueSyncBox.getState()?.syncActive);
        clone.inCinemaSyncArea = AREA_CINEMA_PINS.has(p.pin);
        clone.syncTvActive = clone.inCinemaSyncArea && syncActive;
      } else if (p.category === 'chandelier' && p.matterBridgeId === 'nessino') {
        const nSt = nessinoBridge.getState();
        clone.bulbs = nSt.bulbs;
        clone.totalBulbs = 4;
        clone.activeBulbs = nSt.activeBulbs;
        clone.isOn = nSt.isOn;
        clone.brightness = nSt.brightness;
        clone.colorHex = nSt.colorHex;
        clone.colorMode = nSt.colorMode;
        clone.colorName = nSt.colorName;
        clone.temperatureK = nSt.temperatureK;
        clone.supportsColor = true;
        clone.supportsColorTemp = true;
        clone.capabilities = { color: true, colorTemp: true };
        clone.rgbPalette = nSt.rgbPalette;
        clone.whitePresets = nSt.whitePresets;
        clone.homegraphReady = Boolean(nSt.homegraph?.ready);
      } else if (p.category === 'chandelier') {
        const bulbs = p.hueNames.map(bName => {
          const hSt = hueLocal.getLightStateByName(bName);
          const dMatch = devices.find(d => d.name.toLowerCase() === bName.toLowerCase());
          const isOn = hSt ? hSt.isOn : Boolean(dMatch?.isOn);
          const brightness = hSt ? hSt.brightness : (dMatch?.brightness || (isOn ? 80 : 0));
          return {
            name: bName,
            id: dMatch?.id || bName,
            isOn,
            brightness,
            supportsColor: Boolean(hSt?.supportsColor ?? hSt?.capabilities?.color),
            colorHex: hSt?.colorHex || null
          };
        });
        const onBulbs = bulbs.filter(b => b.isOn);
        clone.bulbs = bulbs;
        clone.totalBulbs = bulbs.length;
        clone.activeBulbs = onBulbs.length;
        clone.isOn = onBulbs.length > 0;
        clone.brightness = onBulbs.length > 0
          ? Math.round(onBulbs.reduce((s, b) => s + b.brightness, 0) / onBulbs.length)
          : 0;
        const anyBulbColor = bulbs.some(b => b.supportsColor) || Boolean(p.supportsColor ?? p.capabilities?.color);
        clone.supportsColor = anyBulbColor;
        clone.capabilities = { color: anyBulbColor, colorTemp: true };
        const activeColorHex = bulbs.find(b => b.isOn && b.colorHex)?.colorHex || bulbs.find(b => b.colorHex)?.colorHex || null;
        if (activeColorHex) clone.colorHex = activeColorHex;
      } else if (p.category === 'plug' && p.shellyId) {
        let shellySvc = null;
        try { shellySvc = require('./shelly-energy'); } catch (_) {}
        const sState = shellySvc?.getDeviceState?.(p.shellyId) || null;
        clone.shellyId = p.shellyId;
        clone.online = Boolean(sState?.online);
        clone.isOn = Boolean(sState?.isOn);
        clone.powerW = sState?.online ? (sState.powerW || 0) : 0;
        clone.voltageV = sState?.voltageV ?? 230;
        clone.currentA = sState?.currentA ?? 0;
        clone.totalCounterWh = sState?.totalCounterWh ?? null;
        clone.temperatureC = sState?.temperatureC ?? null;
        clone.deviceId = p.shellyId;
        clone.alwaysOn = Boolean(p.alwaysOn || sState?.alwaysOn);
        clone.powerCutProtected = Boolean(p.powerCutProtected || sState?.powerCutProtected);
      } else if (p.category === 'plug') {
        const mPlug = plugs.find(pl => {
          const n = pl.name.toLowerCase();
          return (p.merossName && n === p.merossName.toLowerCase()) ||
            (Array.isArray(p.merossAliases) && p.merossAliases.some(a => a.toLowerCase() === n)) ||
            (p.googleName && n === p.googleName.toLowerCase()) ||
            n === p.name.toLowerCase();
        });
        const dMatch = devices.find(d => {
          const dn = String(d.name || '').toLowerCase();
          return dn === p.name.toLowerCase() ||
            (p.merossName && dn === p.merossName.toLowerCase()) ||
            (Array.isArray(p.merossAliases) && p.merossAliases.some(a => a.toLowerCase() === dn)) ||
            (p.googleName && dn === p.googleName.toLowerCase());
        });
        clone.powerW = mPlug ? mPlug.powerW : (dMatch?.energy?.powerW || 0);
        clone.voltageV = mPlug ? mPlug.voltageV : (dMatch?.energy?.voltageV || 230);
        clone.currentA = mPlug ? mPlug.currentA : (dMatch?.energy?.currentA || 0);
        clone.isOn = mPlug
          ? (typeof mPlug.isOn === 'boolean' ? mPlug.isOn : (clone.powerW > 0.5))
          : (dMatch ? Boolean(dMatch.isOn) : (clone.powerW > 0.5));
        clone.deviceId = dMatch?.id || (mPlug ? mPlug.uuid : p.name);
        clone.merossId = mPlug ? mPlug.name : (p.merossName || p.name);
        clone.alwaysOn = Boolean(p.alwaysOn || mPlug?.alwaysOn);
        clone.powerCutProtected = Boolean(p.powerCutProtected || mPlug?.powerCutProtected);
      } else if (p.category === 'camera') {
        const cam = cameras.find(c => c.id === p.cameraId) || {};
        clone.privacyMode = Boolean(cam.privacyMode);
        clone.isOn = !clone.privacyMode;
        clone.pan = cam.ptz?.pan || 0;
        clone.tilt = cam.ptz?.tilt || 0;
        clone.patrolActive = Boolean(cam.patrolActive);
      } else if (p.syncBoxId) {
        const syncState = hueSyncBox.getState();
        clone.syncBox = syncState;
        clone.isOn = Boolean(syncState?.syncActive);
        clone.online = Boolean(syncState?.online);
      } else if (p.soundbarId) {
        const sbState = samsungSoundbar.getState();
        clone.soundbar = sbState;
        clone.isOn = Boolean(sbState?.isOn);
        clone.online = Boolean(sbState?.online);
        clone.volumePct = sbState?.volumePct ?? null;
        clone.muted = Boolean(sbState?.muted);
      } else if (p.smartthingsTvId) {
        const localTv = typeof samsungTvLocal?.getState === 'function' ? samsungTvLocal.getState() : {};
        const stTv = typeof smartthings?.getTvState === 'function' ? smartthings.getTvState() : null;
        const stPub = typeof smartthings?.getPublicStatus === 'function' ? smartthings.getPublicStatus() : null;
        const stConfigured = Boolean(stTv?.configured && stPub?.authMode && stPub.authMode !== 'none');
        const stConnected = Boolean(stTv?.online);
        clone.localTvConfigured = Boolean(localTv.configured);
        clone.localTvPaired = Boolean(localTv.paired);
        clone.hasMac = Boolean(localTv.hasMac);
        clone.smartthingsConfigured = stConfigured;
        clone.smartthingsConnected = stConnected;
        clone.isOn = Boolean(localTv.isOn || (stConnected && stTv?.isOn));
        clone.online = Boolean(localTv.configured ? (localTv.online || localTv.standbyMode) : stTv?.online);
        clone.pictureMode = stTv?.pictureMode || null;
        clone.inputSource = stTv?.inputSource || (localTv.configured ? 'HDMI1' : null);
        clone.tv = {
          ...(stTv || {}),
          ...localTv,
          isOn: clone.isOn,
          online: clone.online,
          localConfigured: Boolean(localTv.configured),
          smartthingsConnected: stConnected,
          pictureMode: clone.pictureMode,
          inputSource: clone.inputSource
        };
      } else if (p.category === 'valve') {
        const bosch = homeSnapshot.evClimate?.bosch || {};
        const rawZones = bosch.zones;
        let zData = null;
        if (Array.isArray(rawZones)) {
          zData = rawZones.find(z =>
            (p.zoneId && (z.id === p.zoneId || `zn_${z.id}` === p.zoneId || z.id === p.zoneId.replace('zn_', ''))) ||
            (p.boschName && z.name && z.name.toLowerCase().includes(p.boschName.toLowerCase())) ||
            (p.name && z.name && p.name.toLowerCase().includes(z.name.toLowerCase()))
          );
        } else if (rawZones && typeof rawZones === 'object') {
          zData = rawZones[p.zoneId] || rawZones[p.boschName] || null;
        }

        const zTemp = zData?.tempActual ?? zData?.temperature;
        const zSet = zData?.tempSetpoint ?? zData?.setpoint;
        const zValve = zData?.valvePosition ?? zData?.valvePercent;
        const zBatt = zData?.valve?.battery ?? zData?.batteryPercent;

        clone.temperature = zTemp != null ? +Number(zTemp).toFixed(1) : null;
        clone.setpoint = zSet != null ? +Number(zSet).toFixed(1) : null;
        clone.valvePercent = zValve !== undefined && zValve !== null ? Number(zValve) : 0;
        clone.isHeating = clone.valvePercent > 15;
        clone.isOn = clone.valvePercent > 0;
        clone.batteryPercent = zBatt ?? null;
        clone.deviceId = zData?.valve?.id || `bosch_trv_${p.pin}`;
        clone.zoneId = zData?.id || p.zoneId;
        const opt = climateOptimizer.getZoneOptimization(clone.zoneId, p.boschName || p.name);
        if (opt) {
          clone.optBadge = opt.badge || null;
          clone.optReason = opt.reason || null;
          clone.optOriginalSetpoint = opt.originalSetpoint ?? null;
          clone.optTargetSetpoint = opt.setpoint ?? null;
        }
      } else if (p.category === 'printer') {
        const pr = homeSnapshot.printer || {};
        clone.online = Boolean(pr.online);
        clone.isOn = Boolean(pr.online);
        clone.statusCode = pr.statusCode || 'offline';
        clone.statusLabel = pr.statusLabel || 'Offline';
        clone.tonerPercent = pr.tonerPercent !== undefined ? pr.tonerPercent : null;
        clone.printerIp = pr.ip || '';
        clone.webUrl = pr.webUrl || null;
        clone.makeAndModel = pr.makeAndModel || 'Pantum P2500W';
        clone.stateReasons = pr.stateReasons || [];
        clone.uptimeSeconds = pr.uptimeSeconds || null;
      } else if (p.category === 'appliance' && p.thinqRole) {
        const thinq = homeSnapshot.thinq || {};
        const dev = p.thinqRole === 'dishwasher' ? thinq.dishwasher : thinq.dryer;
        if (dev) {
          clone.online = Boolean(dev.online);
          clone.isRunning = Boolean(dev.isRunning);
          clone.isOn = Boolean(dev.online || dev.isRunning);
          clone.statusCode = dev.statusCode || 'POWER_OFF';
          clone.statusLabel = dev.statusLabel || 'Spenta / Standby';
          clone.course = dev.course || null;
          clone.courseLabel = dev.courseLabel || null;
          clone.remainMinutes = dev.remainMinutes ?? null;
          clone.remainFormatted = dev.remainFormatted || null;
          clone.totalMinutes = dev.totalMinutes ?? null;
          clone.doorState = dev.doorState || null;
          clone.rinseRefill = Boolean(dev.rinseRefill);
          clone.remoteControlEnabled = Boolean(dev.remoteControlEnabled);
          clone.modelName = dev.modelName || '';
          clone.thinqDeviceId = dev.deviceId || null;
        } else {
          clone.online = false;
          clone.isRunning = false;
          clone.isOn = false;
          clone.statusLabel = 'Non collegata';
        }
      } else if (p.category === 'climate' && p.isHaierAc) {
        const haierList = Array.isArray(homeSnapshot.haierAc?.units) ? homeSnapshot.haierAc.units : [];
        const unit = haierList.find((u) => u.id === p.haierUnitId || u.room?.toLowerCase() === p.room?.toLowerCase()) || null;
        clone.isHaierAc = true;
        clone.haierUnitId = p.haierUnitId || unit?.id || 'salone';
        clone.configured = Boolean(unit);
        clone.online = Boolean(unit?.online);
        clone.isOn = Boolean(unit?.isOn);
        clone.temperature = unit?.temperature ?? null;
        clone.targetTemperature = unit?.targetTemperature ?? 22;
        clone.mode = unit?.mode || 'cool';
        clone.fanSpeed = unit?.fanSpeed || 'auto';
        clone.swing = unit?.swing || 'off';
        clone.quiet = Boolean(unit?.quiet);
        clone.eco = Boolean(unit?.eco);
        clone.health = Boolean(unit?.health);
        clone.ip = unit?.ip || null;
        clone.lastSeen = unit?.lastSeen || null;
        clone.statusLabel = unit ? unit.statusLabel : 'Non configurato';
        if (p.pin === 46) {
          applyLinkedPlugState(clone, camerettaAcPlug, 54, 'Presa Condizionatore Cameretta');
        }
      } else if (p.pin === 13 && p.vendor === 'Dyson HP11') {
        const dyson = homeSnapshot.dyson || {};
        const dMatch = devices.find(d =>
          (p.googleName && d.name.toLowerCase().includes(p.googleName.toLowerCase())) ||
          d.name.toLowerCase().includes('purificatore')
        );
        clone.isDyson = true;
        clone.configured = Boolean(dyson.configured);
        clone.mqttConnected = Boolean(dyson.mqttConnected);
        clone.online = Boolean(dyson.mqttConnected || dMatch);
        clone.isOn = dyson.mqttConnected ? Boolean(dyson.isOn) : Boolean(dMatch?.isOn);
        clone.autoMode = Boolean(dyson.autoMode);
        clone.nightMode = Boolean(dyson.nightMode);
        clone.oscillation = Boolean(dyson.oscillation);
        clone.heatMode = Boolean(dyson.heatMode);
        clone.speed = dyson.speed ?? null;
        clone.targetTempC = dyson.targetTempC ?? null;
        clone.airflowDirection = dyson.airflowDirection || 'front';
        clone.oscillationAngle = dyson.oscillationAngle ?? null;
        clone.sleepTimerMin = dyson.sleepTimerMin ?? 0;
        clone.temperatureC = dyson.temperatureC ?? null;
        clone.humidityPercent = dyson.humidityPercent ?? null;
        clone.pm25 = dyson.pm25 ?? null;
        clone.pm10 = dyson.pm10 ?? null;
        clone.voc = dyson.voc ?? null;
        clone.no2 = dyson.no2 ?? null;
        clone.filterLifePercent = dyson.filterLifePercent ?? null;
        clone.airQualityLabel = dyson.airQualityLabel || 'N/D';
        clone.deviceId = dMatch?.id || null;
        clone.statusLabel = (dyson.mqttConnected || clone.isOn)
          ? (clone.isOn
            ? (clone.heatMode
              ? `Caldo ${clone.targetTempC || 22}°C`
              : (clone.autoMode
                ? 'Auto'
                : (clone.nightMode
                  ? 'Notte'
                  : `Purificazione · Vel. ${clone.speed || 'ON'}`)))
            : 'Standby')
          : 'Standby';
        applyLinkedPlugState(clone, dysonPlug, 53, 'Spina Dyson');
      } else if (p.category === 'sensor' && p.shellyDoorId) {
        let bthomeSvc = null;
        try { bthomeSvc = require('./shelly-bthome'); } catch (_) {}
        const doorSt = bthomeSvc?.getDoorState?.(p.shellyDoorId) || null;
        clone.shellyDoorId = p.shellyDoorId;
        clone.isOpen = Boolean(doorSt?.isOpen);
        clone.batteryPct = doorSt?.batteryPct ?? null;
        clone.rotationDeg = doorSt?.rotationDeg ?? null;
        clone.rssi = doorSt?.rssi ?? null;
        clone.gatewayHost = doorSt?.gatewayHost || null;
        clone.lastEventAt = doorSt?.lastEventAt || null;
        clone.lastOpenedAt = doorSt?.lastOpenedAt || null;
        clone.lastClosedAt = doorSt?.lastClosedAt || null;
        clone.online = Boolean(doorSt?.lastEventAt);
        clone.isOn = clone.isOpen;
        clone.statusLabel = clone.isOpen ? 'Porta Aperta' : 'Porta Chiusa';
      } else if (p.category === 'sensor') {
        const dMatch = devices.find(d => d.category === 'sensor');
        const hueS = hueLocal.motionSensor || {};
        clone.temperature = hueS.temperature ?? dMatch?.extra?.temperature ?? homeSnapshot.stats?.temperature ?? 20.9;
        clone.motion = hueS.motion !== undefined ? Boolean(hueS.motion) : Boolean(dMatch?.extra?.motion);
        clone.lux = hueS.lux ?? null;
        clone.dark = hueS.dark ?? null;
        clone.sensitivity = hueS.sensitivity ?? 2;
        clone.enabled = hueS.enabled !== false;
        clone.sseConnected = Boolean(hueLocal.sseConnected);
        clone.nightTrailEnabled = this.nightTrailEnabled;
        clone.isOn = true;
      } else if (p.category === 'ev') {
        const volvo = homeSnapshot.evClimate?.volvo || {};
        const rawPct = volvo.batteryChargeLevel ?? volvo.batteryLevel ?? volvo.batteryPct ?? null;
        const rawRange = volvo.electricRangeKm ?? volvo.rangeKm ?? null;
        const rawConn = volvo.chargerConnectionStatus ?? volvo.chargingConnectionStatus ?? '';
        const rawCharging = volvo.chargingStatus ?? volvo.chargingSystemStatus ?? '';
        const rawLock = volvo.carLocked ?? volvo.isLocked;
        clone.online = Boolean(volvo.connected || rawPct != null);
        clone.batteryPct = rawPct !== null && rawPct !== undefined ? Number(rawPct) : null;
        clone.rangeKm = rawRange !== null && rawRange !== undefined ? Number(rawRange) : null;
        clone.odometerKm = volvo.odometerKm !== null && volvo.odometerKm !== undefined ? Number(volvo.odometerKm) : null;
        clone.isLocked = typeof rawLock === 'boolean'
          ? rawLock
          : (volvo.lockStatus
              ? String(volvo.lockStatus).toUpperCase().includes('LOCK') &&
                !String(volvo.lockStatus).toUpperCase().includes('UNLOCK')
              : null);
        clone.isClimateOn = Boolean(
          volvo.isClimateOn ||
            volvo.climatizationActive ||
            volvo.climatizationStatus === 'ON'
        );
        clone.cableConnected = Boolean(
          volvo.cableConnected ||
            (rawConn && String(rawConn).toUpperCase().includes('CONNECT') && !String(rawConn).toUpperCase().includes('DISCONNECT'))
        );
        const rawChargingUpper = String(rawCharging).toUpperCase();
        clone.isCharging = Boolean(
          volvo.isCharging ||
            rawChargingUpper === 'CHARGING' ||
            (rawChargingUpper.includes('CHARGING') && !rawChargingUpper.includes('DISCHARGING') && !rawChargingUpper.includes('NOT_CHARGING'))
        );
        clone.engineStatus = volvo.engineStatus || null;
        clone.isDriving = Boolean(volvo.isDriving);
        clone.vehicleState = volvo.vehicleState || (clone.isCharging ? 'charging' : (clone.isDriving ? 'driving' : (clone.cableConnected ? 'plugged' : 'parked')));
        clone.isAtHome = typeof volvo.isAtHome === 'boolean' ? volvo.isAtHome : true;
        clone.isOn = Boolean(clone.isCharging || clone.isClimateOn);
        clone.statusLabel = clone.isCharging
          ? 'In carica'
          : (clone.isDriving
              ? 'In viaggio'
              : (clone.cableConnected
                  ? 'Cavo collegato'
                  : (clone.isClimateOn ? 'Clima attivo' : (clone.isAtHome ? 'In Box' : 'Fuori casa'))));
      } else if (p.category === 'wallbox') {
        const wb = homeSnapshot.evClimate?.wallbox || {};
        clone.online = Boolean(wb.connected);
        clone.isCharging = Boolean(wb.isCharging);
        clone.cablePlugged = Boolean(wb.cablePlugged || wb.isConnected || wb.isCharging);
        clone.powerW = Math.round(Number(wb.powerW) || 0);
        clone.powerKw = +(clone.powerW / 1000).toFixed(2);
        clone.maxAmps = Number(wb.maxAmps || wb.currentLimitA || 16);
        clone.maxHomeBreakerW = Number(wb.maxHomeBreakerW || 6000);
        clone.isOn = Boolean(wb.isCharging);
        clone.statusLabel = clone.isCharging
          ? `${clone.powerKw} kW`
          : (clone.cablePlugged ? 'Cavo collegato' : 'Pronta');
      } else {
        const dMatch = devices.find(d =>
          (p.googleName && d.name.toLowerCase().includes(p.googleName.toLowerCase())) ||
          d.name.toLowerCase().includes(p.name.toLowerCase())
        );
        clone.isOn = Boolean(dMatch?.isOn);
        clone.statusLabel = dMatch?.extra?.phase || dMatch?.extra?.fanState || (clone.isOn ? 'Attivo' : 'Pronto');
        clone.deviceId = dMatch?.id || null;
      }

      if (TV_PLUG_POWERED_PINS.has(clone.pin)) {
        clone.linkedPlugPin = clone.linkedPlugPin || 22;
        clone.linkedPlugName = clone.linkedPlugName || 'Presa televisione';
        if (tvPlug) {
          clone.linkedPlugOn = Boolean(tvPlug.isOn);
        }
      }

      if (clone.pin === 51 || clone.pin === 43) {
        applyLinkedPlugState(clone, angoloLetturaPlug, 28, 'Angolo lettura');
      }

      if (isTvPlugOff) {
        if (TV_PLUG_POWERED_PINS.has(clone.pin)) {
          clone.isOn = false;
          clone.online = false;
          clone.poweredOffByPlug = true;
          clone.statusLabel = 'Presa spenta';
          if (clone.category === 'light') clone.brightness = 0;
          if (clone.syncBoxId) clone.syncBox = { ...(clone.syncBox || {}), online: false, syncActive: false };
          if (clone.soundbarId) clone.soundbar = { ...(clone.soundbar || {}), online: false, isOn: false, powerState: 'off' };
          if (clone.smartthingsTvId) clone.tv = { ...(clone.tv || {}), online: false, isOn: false };
        }
        if (AREA_CINEMA_PINS.has(clone.pin)) {
          clone.syncTvActive = false;
        }
      }

      return clone;
    });

    const filteredMicroZones = (this.microZones || [])
      .map(z => {
        const activeZonePins = Array.isArray(z.pins)
          ? z.pins.filter(pinNum => moduleRegistry.isPinEnabled(pinNum))
          : [];
        return { ...z, pins: activeZonePins };
      })
      .filter(z => z.pins.length > 0);

    return {
      pins: enrichedPins,
      microZones: filteredMicroZones,
      autoCinemaEnabled: this.autoCinemaEnabled,
      furniture: this.getFurnitureState()
    };
  }

  /**
   * Controlla i 3 Lampadari Multi-Bulbo (#21 Giunone 6x, #12 Eglo 3x, #29 Cucina 3x) con modalità Eco-Step
   */
  async setChandelierMode(chandelierId, mode = 'full', brightness = 85) {
    if (chandelierId === 'nessino') {
      return nessinoBridge.setMode(mode, brightness);
    }
    const chPin = this.pins.find(p => p.category === 'chandelier' && p.chandelierId === chandelierId);
    if (!chPin) throw new Error(`Lampadario "${chandelierId}" non trovato.`);

    const names = chPin.hueNames;
    const bri = Math.max(5, Math.min(100, Number(brightness || 85)));
    let activeIndexes = [];

    if (mode === 'off') {
      activeIndexes = [];
    } else if (chandelierId === 'giunone') {
      if (mode === 'eco2') activeIndexes = [0, 3];          // Giunone 1 e 4 (2 su 6)
      else if (mode === 'eco3') activeIndexes = [0, 2, 4];  // Giunone 1, 3, 5 (3 su 6)
      else if (mode === 'eco4') activeIndexes = [0, 1, 3, 4]; // 4 su 6
      else activeIndexes = [0, 1, 2, 3, 4, 5];              // Tutte e 6
    } else {
      // Eglo (3 luci) o Cucina (3 luci)
      if (mode === 'eco1') activeIndexes = [0];             // 1 su 3
      else if (mode === 'eco2') activeIndexes = [0, 1];     // 2 su 3
      else activeIndexes = [0, 1, 2];                       // Tutte e 3
    }

    for (let i = 0; i < names.length; i++) {
      const shouldBeOn = activeIndexes.includes(i);
      if (shouldBeOn) {
        await hueLocal.setBrightnessByName(names[i], bri);
      } else {
        await hueLocal.toggleLightByName(names[i], false);
      }
    }

    eventLogger.log('chandelier', `🕯️ ${chPin.name} impostato su modalità "${mode.toUpperCase()}" (${activeIndexes.length}/${names.length} lampadine attive al ${bri}%)`);
    return {
      success: true,
      chandelierId,
      mode,
      activeBulbs: activeIndexes.length,
      totalBulbs: names.length,
      brightness: mode === 'off' ? 0 : bri
    };
  }

  /**
   * Accende o spegne una singola lampadina di un lampadario multi-bulbo
   */
  async toggleChandelierBulb(chandelierId, bulbName, targetState, deps = {}) {
    if (chandelierId === 'nessino') {
      return nessinoBridge.toggleBulb(bulbName, targetState);
    }
    const chPin = this.pins.find(p => p.category === 'chandelier' && p.chandelierId === chandelierId);
    if (!chPin) throw new Error(`Lampadario "${chandelierId}" non trovato.`);

    const needle = String(bulbName || '').trim().toLowerCase();
    const canonicalName = (chPin.hueNames || []).find(n => n.toLowerCase() === needle);
    if (!canonicalName) {
      throw new Error(`Lampadina "${bulbName}" non appartiene al lampadario "${chandelierId}".`);
    }

    const currentOn = Boolean(hueLocal.getLightStateByName(canonicalName)?.isOn);
    const nextOn = typeof targetState === 'boolean' ? targetState : !currentOn;

    const hRes = await hueLocal.toggleLightByName(canonicalName, nextOn);
    let handled = Boolean(hRes?.handled);
    if (!handled && deps.mcp && typeof deps.mcp.toggleDevice === 'function') {
      const mcpRes = await deps.mcp.toggleDevice(canonicalName, nextOn);
      if (mcpRes && mcpRes.success !== false) {
        handled = true;
      }
    }
    if (!handled) {
      throw new Error(`Impossibile controllare la lampadina "${canonicalName}" (${hRes?.reason || 'dispositivo non disponibile'}).`);
    }

    const bulbs = (chPin.hueNames || []).map((name) => {
      const hSt = hueLocal.getLightStateByName(name);
      const isTarget = name === canonicalName;
      const isOn = isTarget ? nextOn : Boolean(hSt?.isOn);
      const rawBri = Number(hSt?.brightness ?? (isTarget ? hRes?.brightness : 0) ?? 0);
      const brightness = isOn ? (rawBri > 0 ? rawBri : 100) : 0;
      return {
        name,
        id: name,
        isOn,
        brightness,
        supportsColor: Boolean(hSt?.supportsColor ?? hSt?.capabilities?.color),
        colorHex: hSt?.colorHex || null
      };
    });

    const onBulbs = bulbs.filter(b => b.isOn);
    const activeBulbs = onBulbs.length;
    const totalBulbs = bulbs.length;
    const chandelierOn = activeBulbs > 0;
    const brightness = activeBulbs > 0
      ? Math.round(onBulbs.reduce((s, b) => s + b.brightness, 0) / activeBulbs)
      : 0;

    eventLogger.log('chandelier', `💡 ${chPin.name} · ${canonicalName}: ${nextOn ? 'ACCESA' : 'SPENTA'} (${activeBulbs}/${totalBulbs} accese)`);
    return {
      success: true,
      chandelierId,
      bulbName: canonicalName,
      isOn: nextOn,
      activeBulbs,
      totalBulbs,
      chandelierOn,
      brightness,
      bulbs
    };
  }

  async deactivateCinemaMode() {
    let stopped = false;
    if (moduleRegistry.isEnabled('cinema_media')) {
      if (hueSyncBox.getState()?.configured) {
        try {
          await hueSyncBox.stopSync();
          stopped = true;
        } catch (_) {
          stopped = false;
        }
      }
      await smartthings.onCinemaExit().catch(() => {});
    }
    if (moduleRegistry.isEnabled('twinkly')) {
      await twinklyLocal.onCinemaExit().catch(() => {});
    }
    return { success: true, stopped };
  }

  async shutdownEntertainmentArea(reason = 'manual') {
    if (!moduleRegistry.isEnabled('cinema_media')) {
      return { success: false, skipped: true, reason: 'module_disabled', actions: [] };
    }
    const localActions = [];
    const localTv = typeof samsungTvLocal?.getState === 'function' ? samsungTvLocal.getState() : null;
    if (localTv && localTv.configured && localTv.isOn) {
      const offRes = await samsungTvLocal.setPower(false).catch(() => null);
      if (offRes?.powerOffSent) localActions.push('tv_local_off');
    }
    const res = await smartthings.coordinatedEntertainmentShutdown({
      reason,
      hueSyncBox,
      samsungSoundbar
    });
    const actions = Array.from(new Set([...(res?.actions || []), ...localActions]));
    if (moduleRegistry.isEnabled('twinkly')) {
      await twinklyLocal.onCinemaExit().catch(() => {});
    }
    eventLogger.log('cinema_tv', `🌙 Spegnimento coordinato Area Cinema (${reason}): ${actions.join(', ') || 'nessuna azione necessaria'}`);
    return { ...res, actions };
  }

  /**
   * Attiva una Micro-Zona Funzionale di Prossimità
   */
  async activateMicroZone(zoneId) {
    switch (zoneId) {
      case 'cinema_tv': {
        const energyStatus = merossEnergy.getStatus();
        const tvPlug = (energyStatus?.plugs || []).find(p => String(p.name || '').toLowerCase().includes('televisione'));
        if (tvPlug && tvPlug.isOn === false) {
          eventLogger.log('cinema_tv', 'Modalità Cinema bloccata: Presa televisione (#22) spenta');
          return { success: false, zoneId: 'cinema_tv', tvPlugOff: true, syncStarted: false, fallbackUsed: false };
        }

        // Spegne sempre il lampadario centrale #21 Giunone
        if (moduleRegistry.isEnabled('hue_lights')) {
          await this.setChandelierMode('giunone', 'off');
        }
        if (moduleRegistry.isEnabled('twinkly')) {
          await twinklyLocal.onCinemaEnter().catch(() => {});
        }
        const cinemaModOn = moduleRegistry.isEnabled('cinema_media');
        const smartthingsCinema = cinemaModOn
          ? await smartthings.onCinemaEnter().catch(() => ({ applied: false }))
          : { applied: false, skipped: true };

        let syncStarted = false;
        if (cinemaModOn) {
          const curSyncState = hueSyncBox.getState();
          if (curSyncState?.configured === true) {
            try {
              const syncRes = await hueSyncBox.startSync({ mode: 'video' });
              syncStarted = syncRes?.state ? Boolean(syncRes.state.syncActive) : true;
            } catch (_) {
              syncStarted = false;
            }
          }
        }
        if (!syncStarted && moduleRegistry.isEnabled('hue_lights')) {
          await hueLocal.setBrightnessByName('TV 1', 35);
          await hueLocal.setBrightnessByName('TV 2', 35);
          await hueLocal.setBrightnessByName('Piantana divano', 20);
          await hueLocal.setBrightnessByName('Lampada Tiffany', 20);
          await hueLocal.toggleLightByName('Piantana ingresso', false);
        }
        return {
          success: true,
          zoneId: 'cinema_tv',
          syncStarted,
          fallbackUsed: !syncStarted,
          smartthingsCinema,
          syncState: cinemaModOn ? hueSyncBox.getState() : null
        };
      }

      case 'angolo_lettura':
        await merossEnergy.togglePlugByName('Angolo lettura', true).catch(() => {});
        await hueLocal.setBrightnessByName('Piantana Libreria', 85);
        await this.setChandelierMode('giunone', 'off');
        await hueLocal.setBrightnessByName('Lampada Tiffany', 35);
        break;

      case 'isola_divano':
        await merossEnergy.togglePlugByName('Ciabatta salotto', true).catch(() => {});
        await hueLocal.setBrightnessByName('Piantana divano', 75);
        await hueLocal.setBrightnessByName('Lampada Tiffany', 65);
        await this.setChandelierMode('giunone', 'eco2', 45);
        break;

      case 'lato_cinzia':
        if (moduleRegistry.isEnabled('nessino_bridge')) {
          await nessinoBridge.setMode('eco1', 30);
        }
        await hueLocal.toggleLightByName('Nuvoletta', false);
        await hueLocal.toggleLightByName('Comodino alex', false);
        break;

      case 'lato_alex':
        await hueLocal.setBrightnessByName('Comodino alex', 25);
        await hueLocal.toggleLightByName('Nuvoletta', false);
        if (moduleRegistry.isEnabled('nessino_bridge')) {
          await nessinoBridge.setMode('off');
        }
        break;

      case 'studio_focus':
        await hueLocal.setBrightnessByName('Piantana studio', 100);
        await this.setChandelierMode('eglo', 'full', 90);
        break;

      default:
        throw new Error(`Micro-zona "${zoneId}" non riconosciuta.`);
    }

    const z = this.microZones.find(m => m.id === zoneId);
    eventLogger.log('micro_zone', `✨ Attivata Micro-Zona Spaziale: ${z ? z.name : zoneId}`);
    return { success: true, zoneId, zone: z };
  }

  async roomOff(roomName) {
    const clean = String(roomName || '').trim().toLowerCase();
    if (clean === 'camera da letto' && moduleRegistry.isEnabled('nessino_bridge')) {
      await nessinoBridge.setMode('off');
    }
    return { success: true, room: roomName };
  }

  /**
   * Scia Luminosa Direzionale nel Corridoio ("Follow-Me Wave" #9 <-> #14 <-> #15 <-> #18)
   */
  async triggerCorridorWave(direction = 'north_to_south', brightness = 30) {
    const sequenceNorthToSouth = ['Corridoio letto', 'Corridoio studio', 'Corridoio salone', 'Piantana ingresso'];
    let ordered = direction === 'south_to_north' ? [...sequenceNorthToSouth].reverse() : [...sequenceNorthToSouth];
    const syncActive = Boolean(hueSyncBox.getState()?.syncActive);
    const skippedForSync = [];
    if (syncActive) {
      ordered = ordered.filter((name) => {
        if (name === 'Piantana ingresso') {
          skippedForSync.push(name);
          return false;
        }
        return true;
      });
    }
    const syncNote = skippedForSync.length > 0 ? ' (esclusa Piantana ingresso: Sync TV attivo)' : '';

    if (direction === 'off') {
      for (const name of ordered) {
        await hueLocal.toggleLightByName(name, false);
        await new Promise(r => setTimeout(r, 300));
      }
      eventLogger.log('wave_trail', `🌑 Scia Luminosa Corridoio (#9-#14-#15-#18) spenta in sequenza.${syncNote}`);
      return { success: true, direction: 'off', sequence: ordered, skippedForSync };
    }

    const bri = Math.max(5, Math.min(100, Number(brightness || 30)));
    for (const name of ordered) {
      await hueLocal.setBrightnessByName(name, bri);
      await new Promise(r => setTimeout(r, 450));
    }

    eventLogger.log('wave_trail', `🌊 Scia Luminosa Direzionale (${direction === 'north_to_south' ? 'Notte #8 → Giorno #18' : 'Giorno #18 → Notte #8'}) attivata al ${bri}%${syncNote}`);
    return { success: true, direction, sequence: ordered, skippedForSync };
  }

  /**
   * Ruota la telecamera Tapo più vicina per inquadrare esattamente le coordinate (x, y) di un Pin (#1..#32)
   */
  async lookAtPin(targetPinNum) {
    const target = this.pins.find(p => p.pin === Number(targetPinNum));
    if (!target) throw new Error(`Pin #${targetPinNum} non trovato.`);

    // Scegli la telecamera competente (#6 per Camera da letto / Corridoio Nord, #17 per Salone / Ingresso / Cucina)
    const camPinNum = (target.room === 'Camera da letto' || target.pin === 8) ? 6 : 17;
    const camPin = this.pins.find(p => p.pin === camPinNum);

    const dx = target.x - camPin.x;
    const dy = target.y - camPin.y;
    const angleRad = Math.atan2(dy, dx);
    const angleDeg = Math.round((angleRad * 180) / Math.PI);

    // Calcola pan relativo rispetto all'orientamento base della telecamera
    let relativePan = angleDeg - (camPin.baseHeadingDeg || 0);
    while (relativePan > 180) relativePan -= 360;
    while (relativePan < -180) relativePan += 360;

    await securitySystem.pointCameraToAngle(camPin.cameraId, relativePan);
    eventLogger.log('camera_lock', `🎯 [Target-Lock] Telecamera #${camPin.pin} (${camPin.name}) ruotata verso Pin #${target.pin} (${target.name})`);

    return {
      success: true,
      cameraPin: camPin.pin,
      cameraId: camPin.cameraId,
      targetPin: target.pin,
      targetName: target.name,
      angleDeg: relativePan
    };
  }

  /**
   * Verifica se l'orario ricade nella finestra notturna (23:00 - 06:30 Europe/Rome).
   */
  isNightWindow(date = new Date()) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Rome',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(date);
      const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
      const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
      const mins = hour * 60 + minute;
      return mins >= (23 * 60) || mins <= (6 * 60 + 30);
    } catch (_) {
      const h = date.getHours();
      const m = date.getMinutes();
      const mins = h * 60 + m;
      return mins >= (23 * 60) || mins <= (6 * 60 + 30);
    }
  }

  getNightTrailConfig() {
    return {
      nightTrailEnabled: this.nightTrailEnabled,
      nightTrailActive: this.nightTrailActive
    };
  }

  setNightTrailConfig({ enabled } = {}) {
    if (enabled !== undefined) {
      this.nightTrailEnabled = Boolean(enabled);
    }
    return this.getNightTrailConfig();
  }

  /**
   * Scia Luminosa Notturna "Antiriflesso" (5-10% ambra 2000K) attivata da SSE Hue Motion.
   */
  async handleNightCorridorMotion(evt = {}) {
    if (!moduleRegistry.isEnabled('hue_lights')) return { triggered: false, reason: 'module_disabled' };
    if (!this.nightTrailEnabled) return { triggered: false, reason: 'disabled' };

    const corridorLights = ['Corridoio letto', 'Corridoio studio', 'Corridoio salone'];

    if (evt.active) {
      if (this.nightTrailOffTimer) {
        clearTimeout(this.nightTrailOffTimer);
        this.nightTrailOffTimer = null;
      }

      if (!this.isNightWindow(evt.now ? new Date(evt.now) : new Date())) {
        return { triggered: false, reason: 'daytime' };
      }

      // Verifica buio reale dal sensore crepuscolare Hue (nessuna attivazione se c'è già luce)
      const isDark = evt.dark === true || (evt.lux !== null && evt.lux !== undefined && evt.lux < 15);
      if (!isDark) {
        return { triggered: false, reason: 'not_dark' };
      }

      // Compatibilità progressiva #34/#35: evita accensione se Vision segnala solo pet mentre si dorme
      if (eventBus && typeof eventBus.getRecentEvents === 'function') {
        const recentAlerts = eventBus.getRecentEvents(5, 'camera:vision_alert');
        const fiveMinAgo = Date.now() - 5 * 60 * 1000;
        const petOnly = recentAlerts.some((a) =>
          new Date(a.timestamp).getTime() >= fiveMinAgo && a.data?.petOnly === true
        );
        if (petOnly) {
          return { triggered: false, reason: 'pet_only_sleeping' };
        }
      }

      this.nightTrailActive = true;
      for (const name of corridorLights) {
        await hueLocal.setColorAndTemp({ lightName: name, kelvin: 2000, brightness: 8 }).catch(() => {});
      }
      eventLogger.log('night_trail', '🌙 Scia Luminosa Notturna Antiriflesso (8% 2000K) attivata in Corridoio');
      return { triggered: true, mode: 'on', brightness: 8, kelvin: 2000 };
    }

    // Spegnimento morbido dopo 75s dall'evento motion: false
    if (this.nightTrailActive) {
      if (this.nightTrailOffTimer) clearTimeout(this.nightTrailOffTimer);
      this.nightTrailOffTimer = setTimeout(async () => {
        this.nightTrailOffTimer = null;
        this.nightTrailActive = false;
        for (const name of corridorLights) {
          await hueLocal.toggleLightByName(name, false).catch(() => {});
        }
        eventLogger.log('night_trail', '🌑 Scia Luminosa Notturna Corridoio spenta automaticamente');
      }, 75000);
      if (typeof this.nightTrailOffTimer.unref === 'function') {
        this.nightTrailOffTimer.unref();
      }
      return { triggered: true, mode: 'scheduled_off', delayMs: 75000 };
    }

    return { triggered: false, reason: 'idle' };
  }
}

module.exports = new SpatialEngine();
