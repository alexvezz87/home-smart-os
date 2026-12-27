const db = require('./db');
const googleHomeGraph = require('./google-homegraph');
const eventBus = require('./event-bus');
const eventLogger = require('./event-logger');

const DB_KEY = 'nessino-bridge-state';
const ANTI_LOOP_WINDOW_MS = 4000;
const DEFAULT_OFF_CORRECTIVE_DELAY_MS = 600;

const NESSINO_MASTER_ID = 'nessino-master';
const NESSINO_MASTER_VIRTUAL_NAME = 'Bridge Nessino Master';
const NESSINO_COLOR_ID = 'nessino-color';
const NESSINO_COLOR_VIRTUAL_NAME = 'Bridge Nessino Colore';

const NESSINO_BULBS = [
  { index: 0, id: 'nessino-bulb-1', name: 'Comodino Cinzia 1', virtualName: 'Bridge Nessino 1' },
  { index: 1, id: 'nessino-bulb-2', name: 'Comodino Cinzia 2', virtualName: 'Bridge Nessino 2' },
  { index: 2, id: 'nessino-bulb-3', name: 'Comodino Cinzia 3', virtualName: 'Bridge Nessino 3' },
  { index: 3, id: 'nessino-bulb-4', name: 'Comodino Cinzia 4', virtualName: 'Bridge Nessino 4' }
];

const NESSINO_RGB_PALETTE = [
  { name: 'Rosso', hex: '#ef4444', rgbInt: 15680580, hexNoHash: 'EF4444', googleColorName: 'red', colorCode: 5 },
  { name: 'Arancione', hex: '#f97316', rgbInt: 16347926, hexNoHash: 'F97316', googleColorName: 'orange', colorCode: 10 },
  { name: 'Ambra', hex: '#f59e0b', rgbInt: 16096779, hexNoHash: 'F59E0B', googleColorName: 'amber', colorCode: 15 },
  { name: 'Giallo', hex: '#eab308', rgbInt: 15381256, hexNoHash: 'EAB308', googleColorName: 'yellow', colorCode: 20 },
  { name: 'Verde', hex: '#22c55e', rgbInt: 2278750, hexNoHash: '22C55E', googleColorName: 'green', colorCode: 25 },
  { name: 'Turchese', hex: '#14b8a6', rgbInt: 1357990, hexNoHash: '14B8A6', googleColorName: 'turquoise', colorCode: 30 },
  { name: 'Ciano', hex: '#06b6d4', rgbInt: 439988, hexNoHash: '06B6D4', googleColorName: 'cyan', colorCode: 35 },
  { name: 'Blu', hex: '#2563eb', rgbInt: 2450411, hexNoHash: '2563EB', googleColorName: 'blue', colorCode: 40 },
  { name: 'Indaco', hex: '#6366f1', rgbInt: 6514417, hexNoHash: '6366F1', googleColorName: 'indigo', colorCode: 45 },
  { name: 'Viola', hex: '#8b5cf6', rgbInt: 9133558, hexNoHash: '8B5CF6', googleColorName: 'purple', colorCode: 50 },
  { name: 'Magenta', hex: '#d946ef', rgbInt: 14239471, hexNoHash: 'D946EF', googleColorName: 'magenta', colorCode: 55 },
  { name: 'Rosa', hex: '#ec4899', rgbInt: 15485081, hexNoHash: 'EC4899', googleColorName: 'pink', colorCode: 60 }
];

const NESSINO_WHITE_PRESETS = [
  { name: 'Notte', kelvin: 2200, hex: '#ffb366', colorCode: 65 },
  { name: 'Calda', kelvin: 2700, hex: '#ffd9a0', colorCode: 70 },
  { name: 'Naturale', kelvin: 4000, hex: '#fff4e0', colorCode: 75 },
  { name: 'Fredda', kelvin: 6500, hex: '#e0f2fe', colorCode: 80 }
];

const NESSINO_BRIGHTNESS_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

const BULB_BY_ID = new Map(NESSINO_BULBS.map((b) => [b.id, b]));
const BULB_IDS = new Set(NESSINO_BULBS.map((b) => b.id));

function parseHexToRgb(hex) {
  let clean = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    clean = clean.split('').map((ch) => ch + ch).join('');
  }
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16)
  };
}

function rgbIntToHex(rgbInt) {
  const n = Number(rgbInt);
  if (!Number.isFinite(n)) return null;
  const clamped = Math.max(0, Math.min(0xffffff, Math.round(n)));
  return `#${clamped.toString(16).padStart(6, '0')}`;
}

function snapHexToPalette(hex) {
  const rgb = parseHexToRgb(hex);
  if (!rgb) return NESSINO_RGB_PALETTE[2]; // Ambra fallback
  let best = NESSINO_RGB_PALETTE[0];
  let bestDist = Infinity;
  for (const entry of NESSINO_RGB_PALETTE) {
    const er = parseHexToRgb(entry.hex);
    const dr = rgb.r - er.r;
    const dg = rgb.g - er.g;
    const db = rgb.b - er.b;
    const dist = (dr * dr) + (dg * dg) + (db * db);
    if (dist < bestDist) {
      bestDist = dist;
      best = entry;
    }
  }
  return best;
}

function snapKelvinToPreset(kelvin) {
  const k = Number(kelvin);
  if (!Number.isFinite(k)) return NESSINO_WHITE_PRESETS[1]; // 2700K Calda fallback
  let best = NESSINO_WHITE_PRESETS[0];
  let bestDist = Infinity;
  for (const preset of NESSINO_WHITE_PRESETS) {
    const dist = Math.abs(k - preset.kelvin);
    if (dist < bestDist) {
      bestDist = dist;
      best = preset;
    }
  }
  return best;
}

function snapBrightnessToStep(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return 80;
  const clamped = Math.max(10, Math.min(100, n));
  let best = NESSINO_BRIGHTNESS_STEPS[0];
  let bestDist = Infinity;
  for (const step of NESSINO_BRIGHTNESS_STEPS) {
    const dist = Math.abs(clamped - step);
    if (dist < bestDist) {
      bestDist = dist;
      best = step;
    }
  }
  return best;
}

function generateGoogleHomeScripts(options = {}) {
  const realRoom = String(options.realRoom || 'Camera da letto').trim() || 'Camera da letto';
  const bridgeRoom = String(options.bridgeRoom || 'Bridge Home OS').trim() || 'Bridge Home OS';
  const realBulbs = NESSINO_BULBS.map((b) => `${b.name} - ${realRoom}`);
  const virtualBulbs = NESSINO_BULBS.map((b) => `${b.virtualName} - ${bridgeRoom}`);
  const virtualMaster = `${NESSINO_MASTER_VIRTUAL_NAME} - ${bridgeRoom}`;
  const virtualColor = `${NESSINO_COLOR_VIRTUAL_NAME} - ${bridgeRoom}`;

  const indentList = (items, spaces = 12) => {
    const pad = ' '.repeat(spaces);
    return items.map((it) => `${pad}- ${it}`).join('\n');
  };

  // 1. Power Sync (16 regole: 4 ON/OFF forward + 4 ON/OFF reverse)
  const powerRules = [];
  for (let i = 0; i < NESSINO_BULBS.length; i++) {
    const idx = i + 1;
    const real = realBulbs[i];
    const virt = virtualBulbs[i];
    for (const boolVal of [true, false]) {
      const label = boolVal ? 'ON' : 'OFF';
      powerRules.push(`    - starters:
        - type: device.state.OnOff
          device: ${virt}
          state: on
          is: ${boolVal}
      actions:
        - type: device.command.OnOff
          devices:
            - ${real}
          on: ${boolVal} # Forward ${idx} ${label}`);
    }
    for (const boolVal of [true, false]) {
      const label = boolVal ? 'ON' : 'OFF';
      powerRules.push(`    - starters:
        - type: device.state.OnOff
          device: ${real}
          state: on
          is: ${boolVal}
      actions:
        - type: device.command.OnOff
          devices:
            - ${virt}
          on: ${boolVal} # Reverse ${idx} ${label}`);
    }
  }
  const powerSyncYaml = `metadata:
  name: Nessino - Accensione e Sincronia
  description: Sincronia bidirezionale ON/OFF tra Bridge Home OS e i 4 bulbi IKEA Matter (Comodino Cinzia 1..4)
automations:
${powerRules.join('\n')}`;

  // 2. Colors & Whites (16 regole deterministiche via Brightness 5..80 su Bridge Nessino Colore)
  const colorRules = [];
  for (const c of NESSINO_RGB_PALETTE) {
    colorRules.push(`    - starters:
        - type: device.state.Brightness
          device: ${virtualColor}
          state: brightness
          is: ${c.colorCode}
      actions:
        - type: device.command.ColorAbsolute
          devices:
${indentList(realBulbs, 12)}
          color:
            name: ${c.googleColorName} # ${c.name}`);
  }
  for (const w of NESSINO_WHITE_PRESETS) {
    colorRules.push(`    - starters:
        - type: device.state.Brightness
          device: ${virtualColor}
          state: brightness
          is: ${w.colorCode}
      actions:
        - type: device.command.ColorAbsolute
          devices:
${indentList(realBulbs, 12)}
          color:
            temperature: ${w.kelvin}K # ${w.name}`);
  }
  const colorsAndWhitesYaml = `metadata:
  name: Nessino - Colori Multicolor e Bianchi
  description: Sincronia 12 colori (color.name) e 4 bianchi Kelvin via codice Brightness deterministico 5..80 su Bridge Nessino Colore
automations:
${colorRules.join('\n')}`;

  // 3. Brightness (10 regole: step 10..100)
  const briRules = [];
  for (const step of NESSINO_BRIGHTNESS_STEPS) {
    briRules.push(`    - starters:
        - type: device.state.Brightness
          device: ${virtualMaster}
          state: brightness
          is: ${step}
      actions:
        - type: device.command.BrightnessAbsolute
          devices:
${indentList(realBulbs, 12)}
          brightness: ${step}`);
  }
  const brightnessYaml = `metadata:
  name: Nessino - Luminosità
  description: Sincronia 10 step luminosità (10%-100%) da Bridge Nessino Master verso Comodino Cinzia 1..4
automations:
${briRules.join('\n')}`;

  return {
    powerSync: {
      id: 'powerSync',
      title: 'Nessino - Accensione e Sincronia',
      rulesCount: powerRules.length,
      yaml: powerSyncYaml
    },
    colorsAndWhites: {
      id: 'colorsAndWhites',
      title: 'Nessino - Colori Multicolor e Bianchi',
      rulesCount: colorRules.length,
      yaml: colorsAndWhitesYaml
    },
    brightness: {
      id: 'brightness',
      title: 'Nessino - Luminosità',
      rulesCount: briRules.length,
      yaml: brightnessYaml
    }
  };
}

class NessinoBridge {
  constructor(options = {}) {
    this._db = options.db || db;
    this._homeGraph = options.homeGraph || googleHomeGraph;
    this._eventBus = options.eventBus || eventBus;
    this._eventLogger = options.eventLogger || eventLogger;
    this._nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this._offCorrectiveDelayMs = Number.isFinite(Number(options.offCorrectiveDelayMs))
      ? Math.max(0, Number(options.offCorrectiveDelayMs))
      : DEFAULT_OFF_CORRECTIVE_DELAY_MS;

    this._pendingTimers = new Set();
    this._outboundSignatures = new Map();
    this._paused = false;

    this.state = {
      bulbsOn: [false, false, false, false],
      brightness: 80,
      colorMode: 'temperature',
      colorHex: '#ffd9a0',
      colorName: 'Calda',
      spectrumRgb: null,
      temperatureK: 2700,
      colorCode: 70,
      updatedAt: null
    };
  }

  _isActiveOn() {
    return this.state.bulbsOn.some(Boolean);
  }

  _activeBulbsCount() {
    return this.state.bulbsOn.filter(Boolean).length;
  }

  _markOutbound(deviceId, sig) {
    this._outboundSignatures.set(`${deviceId}:${sig}`, this._nowFn());
  }

  _isLoopEcho(deviceId, sig) {
    const key = `${deviceId}:${sig}`;
    const lastTs = this._outboundSignatures.get(key);
    if (lastTs === undefined) return false;
    const elapsed = this._nowFn() - lastTs;
    if (elapsed <= ANTI_LOOP_WINDOW_MS) {
      return true;
    }
    this._outboundSignatures.delete(key);
    return false;
  }

  _clearPendingTimers() {
    for (const timer of this._pendingTimers) {
      clearTimeout(timer);
    }
    this._pendingTimers.clear();
  }

  _scheduleTimer(fn, delayMs) {
    const timer = setTimeout(() => {
      this._pendingTimers.delete(timer);
      fn();
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    this._pendingTimers.add(timer);
    return timer;
  }

  async _persist() {
    this.state.updatedAt = new Date(this._nowFn()).toISOString();
    try {
      await this._db?.set?.(DB_KEY, {
        bulbsOn: [...this.state.bulbsOn],
        brightness: this.state.brightness,
        colorMode: this.state.colorMode,
        colorHex: this.state.colorHex,
        colorName: this.state.colorName,
        spectrumRgb: this.state.spectrumRgb,
        temperatureK: this.state.temperatureK,
        colorCode: this.state.colorCode,
        updatedAt: this.state.updatedAt
      }, false);
    } catch (_) {}
  }

  _emitSpatialUpdated(reason) {
    const payload = {
      source: 'nessino_bridge',
      pin: 1,
      chandelierId: 'nessino',
      reason,
      isOn: this._isActiveOn(),
      activeBulbs: this._activeBulbsCount(),
      brightness: this.state.brightness,
      colorHex: this.state.colorHex
    };
    try {
      if (typeof this._eventBus?.emit === 'function') {
        this._eventBus.emit('spatial:updated', payload);
      } else if (typeof this._eventBus?.publish === 'function') {
        this._eventBus.publish('spatial:updated', payload);
      }
    } catch (_) {}
  }

  _buildMasterGoogleState() {
    const isOn = this._isActiveOn();
    const color = this.state.colorMode === 'rgb' && Number.isFinite(Number(this.state.spectrumRgb))
      ? { spectrumRgb: Number(this.state.spectrumRgb) }
      : { temperatureK: Number(this.state.temperatureK || 2700) };
    return {
      on: isOn,
      online: true,
      brightness: this.state.brightness,
      color
    };
  }

  getGoogleQueryState(deviceId) {
    if (deviceId === NESSINO_MASTER_ID) {
      return this._buildMasterGoogleState();
    }
    if (deviceId === NESSINO_COLOR_ID) {
      return {
        on: this._isActiveOn(),
        online: true,
        brightness: this.state.colorCode
      };
    }
    const bulb = BULB_BY_ID.get(deviceId);
    if (!bulb) return null;
    return {
      on: Boolean(this.state.bulbsOn[bulb.index]),
      online: true
    };
  }

  _getBulbsList() {
    const bri = this.state.brightness;
    return NESSINO_BULBS.map((b) => {
      const isOn = Boolean(this.state.bulbsOn[b.index]);
      return {
        index: b.index,
        id: b.id,
        name: b.name,
        virtualName: b.virtualName,
        isOn,
        brightness: isOn ? bri : 0,
        supportsColor: true,
        supportsColorTemp: true,
        colorHex: this.state.colorHex
      };
    });
  }

  getState() {
    const bulbs = this._getBulbsList();
    const activeBulbs = bulbs.filter((b) => b.isOn).length;
    return {
      bulbs,
      activeBulbs,
      totalBulbs: 4,
      isOn: activeBulbs > 0,
      brightness: this.state.brightness,
      colorMode: this.state.colorMode,
      colorHex: this.state.colorHex,
      colorName: this.state.colorName,
      spectrumRgb: this.state.spectrumRgb,
      temperatureK: this.state.temperatureK,
      colorCode: this.state.colorCode,
      rgbPalette: NESSINO_RGB_PALETTE.map((c) => ({ ...c })),
      whitePresets: NESSINO_WHITE_PRESETS.map((w) => ({ ...w })),
      brightnessSteps: [...NESSINO_BRIGHTNESS_STEPS],
      homegraph: typeof this._homeGraph?.getStatus === 'function' ? this._homeGraph.getStatus() : { configured: false, ready: false },
      updatedAt: this.state.updatedAt
    };
  }

  async init() {
    this._paused = false;
    try {
      const saved = await this._db?.get?.(DB_KEY);
      if (saved && typeof saved === 'object') {
        if (Array.isArray(saved.bulbsOn) && saved.bulbsOn.length === 4) {
          this.state.bulbsOn = saved.bulbsOn.map(Boolean);
        }
        if (saved.brightness !== undefined && Number.isFinite(Number(saved.brightness))) {
          this.state.brightness = snapBrightnessToStep(saved.brightness);
        }
        if (saved.colorMode === 'rgb' || saved.colorMode === 'temperature') {
          this.state.colorMode = saved.colorMode;
        }
        if (typeof saved.colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(saved.colorHex)) {
          this.state.colorHex = saved.colorHex.toLowerCase();
        }
        if (typeof saved.colorName === 'string' && saved.colorName.trim()) {
          this.state.colorName = saved.colorName.trim();
        }
        if (saved.spectrumRgb !== undefined && saved.spectrumRgb !== null && Number.isFinite(Number(saved.spectrumRgb))) {
          this.state.spectrumRgb = Number(saved.spectrumRgb);
        }
        if (saved.temperatureK !== undefined && Number.isFinite(Number(saved.temperatureK))) {
          this.state.temperatureK = snapKelvinToPreset(saved.temperatureK).kelvin;
        }
        if (saved.colorCode !== undefined && Number.isFinite(Number(saved.colorCode))) {
          this.state.colorCode = Number(saved.colorCode);
        } else if (this.state.colorMode === 'rgb') {
          this.state.colorCode = snapHexToPalette(this.state.colorHex).colorCode;
        } else {
          this.state.colorCode = snapKelvinToPreset(this.state.temperatureK).colorCode;
        }
        if (typeof saved.updatedAt === 'string') {
          this.state.updatedAt = saved.updatedAt;
        }
      }
    } catch (_) {}
    return this.getState();
  }

  pause() {
    this._paused = true;
    this._clearPendingTimers();
  }

  stop() {
    this.pause();
  }

  async resume() {
    this._paused = false;
  }

  _isKnownDevice(deviceId) {
    return deviceId === NESSINO_MASTER_ID || deviceId === NESSINO_COLOR_ID || BULB_IDS.has(deviceId);
  }

  async setMode(mode = 'full', brightness) {
    const cleanMode = String(mode || 'full').trim().toLowerCase();
    let activeIndexes = [];
    if (cleanMode === 'off') activeIndexes = [];
    else if (cleanMode === 'eco1') activeIndexes = [0];
    else if (cleanMode === 'eco2') activeIndexes = [0, 2];
    else if (cleanMode === 'eco3') activeIndexes = [0, 1, 2];
    else activeIndexes = [0, 1, 2, 3];

    const hasBrightness = brightness !== undefined && brightness !== null && Number.isFinite(Number(brightness));
    const snappedBri = hasBrightness ? snapBrightnessToStep(brightness) : this.state.brightness;

    this.state.bulbsOn = [0, 1, 2, 3].map((i) => activeIndexes.includes(i));
    if (hasBrightness && cleanMode !== 'off') {
      this.state.brightness = snappedBri;
    }

    await this._persist();
    this._emitSpatialUpdated(`mode:${cleanMode}`);

    const activeCount = activeIndexes.length;
    const isPartialWithBrightness = hasBrightness && activeCount > 0 && activeCount < 4;

    if (isPartialWithBrightness) {
      const masterState = this._buildMasterGoogleState();
      this._markOutbound(NESSINO_MASTER_ID, `brightness:${this.state.brightness}`);
      this._markOutbound(NESSINO_MASTER_ID, `on:${masterState.on}`);
      const firstStates = { [NESSINO_MASTER_ID]: masterState };
      for (const idx of activeIndexes) {
        const b = NESSINO_BULBS[idx];
        firstStates[b.id] = { on: true, online: true };
        this._markOutbound(b.id, 'on:true');
      }
      await this._homeGraph?.reportState?.(firstStates);

      const offIndexes = [0, 1, 2, 3].filter((i) => !activeIndexes.includes(i));
      this._clearPendingTimers();
      if (!this._paused && offIndexes.length > 0) {
        this._scheduleTimer(() => {
          const corrective = {};
          for (const idx of offIndexes) {
            const b = NESSINO_BULBS[idx];
            corrective[b.id] = { on: false, online: true };
            this._markOutbound(b.id, 'on:false');
          }
          Promise.resolve(this._homeGraph?.reportState?.(corrective)).catch(() => {});
        }, this._offCorrectiveDelayMs);
      }
    } else {
      const states = {};
      for (const b of NESSINO_BULBS) {
        const isOn = Boolean(this.state.bulbsOn[b.index]);
        states[b.id] = { on: isOn, online: true };
        this._markOutbound(b.id, `on:${isOn}`);
      }
      const masterState = this._buildMasterGoogleState();
      states[NESSINO_MASTER_ID] = masterState;
      this._markOutbound(NESSINO_MASTER_ID, `on:${masterState.on}`);
      if (hasBrightness && cleanMode !== 'off') {
        this._markOutbound(NESSINO_MASTER_ID, `brightness:${this.state.brightness}`);
      }
      await this._homeGraph?.reportState?.(states);
    }

    this._eventLogger?.log?.('nessino', `💡 Nessino modalità "${cleanMode.toUpperCase()}" (${activeCount}/4 bulbi al ${cleanMode === 'off' ? 0 : this.state.brightness}%)`, {
      source: 'Nessino Bridge',
      mode: cleanMode,
      activeBulbs: activeCount
    });

    const fullState = this.getState();
    return {
      success: true,
      chandelierId: 'nessino',
      mode: cleanMode,
      ...fullState,
      brightness: cleanMode === 'off' ? 0 : this.state.brightness
    };
  }

  _resolveBulb(bulbNameOrId) {
    const raw = String(bulbNameOrId || '').trim().toLowerCase();
    if (!raw) return null;
    return NESSINO_BULBS.find((b) =>
      b.id.toLowerCase() === raw ||
      b.name.toLowerCase() === raw ||
      b.virtualName.toLowerCase() === raw ||
      `comodino cinzia ${b.index + 1}` === raw
    ) || null;
  }

  async toggleBulb(bulbNameOrId, targetState) {
    const bulb = this._resolveBulb(bulbNameOrId);
    if (!bulb) {
      throw new Error(`Lampadina "${bulbNameOrId}" non appartiene al gruppo Nessino.`);
    }
    const nextOn = typeof targetState === 'boolean' ? targetState : !this.state.bulbsOn[bulb.index];
    this.state.bulbsOn[bulb.index] = nextOn;
    await this._persist();
    this._emitSpatialUpdated(`bulb:${bulb.id}:${nextOn}`);

    const masterState = this._buildMasterGoogleState();
    this._markOutbound(bulb.id, `on:${nextOn}`);
    this._markOutbound(NESSINO_MASTER_ID, `on:${masterState.on}`);
    await this._homeGraph?.reportState?.({
      [bulb.id]: { on: nextOn, online: true },
      [NESSINO_MASTER_ID]: masterState
    });

    this._eventLogger?.log?.('nessino', `💡 ${bulb.name}: ${nextOn ? 'ACCESA' : 'SPENTA'} (${this._activeBulbsCount()}/4 accese)`, {
      source: 'Nessino Bridge',
      bulbId: bulb.id,
      isOn: nextOn
    });

    const full = this.getState();
    return {
      success: true,
      chandelierId: 'nessino',
      bulbName: bulb.name,
      bulbId: bulb.id,
      isOn: nextOn,
      chandelierOn: full.isOn,
      activeBulbs: full.activeBulbs,
      totalBulbs: full.totalBulbs,
      brightness: full.brightness,
      bulbs: full.bulbs
    };
  }

  async setBrightness(pct) {
    const snapped = snapBrightnessToStep(pct);
    this.state.brightness = snapped;
    const wasOff = !this._isActiveOn();
    if (wasOff) {
      this.state.bulbsOn = [true, true, true, true];
    }
    await this._persist();
    this._emitSpatialUpdated(`brightness:${snapped}`);

    const states = {};
    if (wasOff) {
      for (const b of NESSINO_BULBS) {
        states[b.id] = { on: true, online: true };
        this._markOutbound(b.id, 'on:true');
      }
    }
    const masterState = this._buildMasterGoogleState();
    states[NESSINO_MASTER_ID] = masterState;
    this._markOutbound(NESSINO_MASTER_ID, `brightness:${snapped}`);
    this._markOutbound(NESSINO_MASTER_ID, `on:${masterState.on}`);
    await this._homeGraph?.reportState?.(states);

    return { success: true, ...this.getState() };
  }

  async setColorHex(hex) {
    const entry = snapHexToPalette(hex);
    this.state.colorMode = 'rgb';
    this.state.colorHex = entry.hex.toLowerCase();
    this.state.colorName = entry.name;
    this.state.spectrumRgb = entry.rgbInt;
    this.state.colorCode = entry.colorCode;
    const wasOff = !this._isActiveOn();
    if (wasOff) {
      this.state.bulbsOn = [true, true, true, true];
    }
    await this._persist();
    this._emitSpatialUpdated(`color:${entry.hexNoHash}`);

    const states = {};
    if (wasOff) {
      for (const b of NESSINO_BULBS) {
        states[b.id] = { on: true, online: true };
        this._markOutbound(b.id, 'on:true');
      }
    }
    const masterState = this._buildMasterGoogleState();
    states[NESSINO_MASTER_ID] = {
      ...masterState,
      color: { spectrumRgb: entry.rgbInt }
    };
    states[NESSINO_COLOR_ID] = {
      on: true,
      online: true,
      brightness: entry.colorCode
    };
    this._markOutbound(NESSINO_MASTER_ID, `rgb:${entry.rgbInt}`);
    this._markOutbound(NESSINO_MASTER_ID, `on:${masterState.on}`);
    this._markOutbound(NESSINO_COLOR_ID, 'on:true');
    this._markOutbound(NESSINO_COLOR_ID, `brightness:${entry.colorCode}`);
    await this._homeGraph?.reportState?.(states);

    return { success: true, snapped: entry, hex: this.state.colorHex, ...this.getState() };
  }

  async setColorTemperature(kelvin) {
    const preset = snapKelvinToPreset(kelvin);
    this.state.colorMode = 'temperature';
    this.state.temperatureK = preset.kelvin;
    this.state.colorHex = preset.hex.toLowerCase();
    this.state.colorName = preset.name;
    this.state.spectrumRgb = null;
    this.state.colorCode = preset.colorCode;
    const wasOff = !this._isActiveOn();
    if (wasOff) {
      this.state.bulbsOn = [true, true, true, true];
    }
    await this._persist();
    this._emitSpatialUpdated(`temp:${preset.kelvin}`);

    const states = {};
    if (wasOff) {
      for (const b of NESSINO_BULBS) {
        states[b.id] = { on: true, online: true };
        this._markOutbound(b.id, 'on:true');
      }
    }
    const masterState = this._buildMasterGoogleState();
    states[NESSINO_MASTER_ID] = {
      ...masterState,
      color: { temperatureK: preset.kelvin }
    };
    states[NESSINO_COLOR_ID] = {
      on: true,
      online: true,
      brightness: preset.colorCode
    };
    this._markOutbound(NESSINO_MASTER_ID, `temp:${preset.kelvin}`);
    this._markOutbound(NESSINO_MASTER_ID, `on:${masterState.on}`);
    this._markOutbound(NESSINO_COLOR_ID, 'on:true');
    this._markOutbound(NESSINO_COLOR_ID, `brightness:${preset.colorCode}`);
    await this._homeGraph?.reportState?.(states);

    return { success: true, snapped: preset, hex: this.state.colorHex, ...this.getState() };
  }

  async handleGoogleExecute(deviceId, command, params = {}) {
    if (!this._isKnownDevice(deviceId)) {
      return { ids: [deviceId], status: 'ERROR', errorCode: 'deviceNotFound' };
    }

    if (deviceId === NESSINO_COLOR_ID) {
      if (command === 'action.devices.commands.OnOff') {
        const turnOn = Boolean(params.on);
        const sig = `on:${turnOn}`;
        if (this._isLoopEcho(deviceId, sig)) {
          return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
        }
        return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
      }
      if (command === 'action.devices.commands.BrightnessAbsolute') {
        const code = Number(params.brightness);
        const sig = `brightness:${code}`;
        if (this._isLoopEcho(deviceId, sig)) {
          return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
        }
        if (Number.isFinite(code)) {
          this.state.colorCode = code;
          await this._persist();
          this._emitSpatialUpdated(`google:${deviceId}:${sig}`);
        }
        return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
      }
      return { ids: [deviceId], status: 'ERROR', errorCode: 'functionNotSupported' };
    }

    if (command === 'action.devices.commands.OnOff') {
      const turnOn = Boolean(params.on);
      const sig = `on:${turnOn}`;
      if (this._isLoopEcho(deviceId, sig)) {
        return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
      }

      if (deviceId === NESSINO_MASTER_ID) {
        this.state.bulbsOn = [turnOn, turnOn, turnOn, turnOn];
      } else {
        const bulb = BULB_BY_ID.get(deviceId);
        this.state.bulbsOn[bulb.index] = turnOn;
      }

      await this._persist();
      this._emitSpatialUpdated(`google:${deviceId}:${sig}`);
      this._eventLogger?.log?.('nessino', `🗣️ Google Home → ${deviceId}: ${turnOn ? 'ON' : 'OFF'}`, {
        source: 'Google Nest',
        deviceId,
        on: turnOn
      });
      return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
    }

    if (deviceId !== NESSINO_MASTER_ID) {
      return { ids: [deviceId], status: 'ERROR', errorCode: 'functionNotSupported' };
    }

    if (command === 'action.devices.commands.BrightnessAbsolute') {
      const snapped = snapBrightnessToStep(params.brightness);
      const sig = `brightness:${snapped}`;
      if (this._isLoopEcho(deviceId, sig)) {
        return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
      }
      this.state.brightness = snapped;
      await this._persist();
      this._emitSpatialUpdated(`google:${deviceId}:${sig}`);
      this._eventLogger?.log?.('nessino', `🗣️ Google Home → Luminosità Nessino: ${snapped}%`, {
        source: 'Google Nest',
        deviceId,
        brightness: snapped
      });
      return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
    }

    if (command === 'action.devices.commands.ColorAbsolute') {
      const color = params.color || {};
      if (color.spectrumRGB !== undefined || color.spectrumRgb !== undefined) {
        const rawRgb = color.spectrumRGB !== undefined ? color.spectrumRGB : color.spectrumRgb;
        const entry = snapHexToPalette(rgbIntToHex(rawRgb) || '#f59e0b');
        const sig = `rgb:${entry.rgbInt}`;
        if (this._isLoopEcho(deviceId, sig)) {
          return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
        }
        this.state.colorMode = 'rgb';
        this.state.colorHex = entry.hex.toLowerCase();
        this.state.colorName = entry.name;
        this.state.spectrumRgb = entry.rgbInt;
        await this._persist();
        this._emitSpatialUpdated(`google:${deviceId}:${sig}`);
        this._eventLogger?.log?.('nessino', `🗣️ Google Home → Colore Nessino: ${entry.name} (${entry.hex})`, {
          source: 'Google Nest',
          deviceId,
          color: entry.name
        });
        return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
      }

      if (color.temperature !== undefined || color.temperatureK !== undefined) {
        const rawTemp = color.temperature !== undefined ? color.temperature : color.temperatureK;
        const preset = snapKelvinToPreset(rawTemp);
        const sig = `temp:${preset.kelvin}`;
        if (this._isLoopEcho(deviceId, sig)) {
          return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
        }
        this.state.colorMode = 'temperature';
        this.state.temperatureK = preset.kelvin;
        this.state.colorHex = preset.hex.toLowerCase();
        this.state.colorName = preset.name;
        this.state.spectrumRgb = null;
        await this._persist();
        this._emitSpatialUpdated(`google:${deviceId}:${sig}`);
        this._eventLogger?.log?.('nessino', `🗣️ Google Home → Temperatura Nessino: ${preset.name} (${preset.kelvin}K)`, {
          source: 'Google Nest',
          deviceId,
          temperatureK: preset.kelvin
        });
        return { ids: [deviceId], status: 'SUCCESS', states: this.getGoogleQueryState(deviceId) };
      }

      return { ids: [deviceId], status: 'ERROR', errorCode: 'protocolError' };
    }

    return { ids: [deviceId], status: 'ERROR', errorCode: 'functionNotSupported' };
  }
}

const nessinoBridge = new NessinoBridge();

module.exports = nessinoBridge;
module.exports.NessinoBridge = NessinoBridge;
module.exports.NESSINO_BULBS = NESSINO_BULBS;
module.exports.NESSINO_MASTER_ID = NESSINO_MASTER_ID;
module.exports.NESSINO_COLOR_ID = NESSINO_COLOR_ID;
module.exports.NESSINO_COLOR_VIRTUAL_NAME = NESSINO_COLOR_VIRTUAL_NAME;
module.exports.NESSINO_RGB_PALETTE = NESSINO_RGB_PALETTE;
module.exports.NESSINO_WHITE_PRESETS = NESSINO_WHITE_PRESETS;
module.exports.NESSINO_BRIGHTNESS_STEPS = NESSINO_BRIGHTNESS_STEPS;
module.exports.snapHexToPalette = snapHexToPalette;
module.exports.snapKelvinToPreset = snapKelvinToPreset;
module.exports.snapBrightnessToStep = snapBrightnessToStep;
module.exports.generateGoogleHomeScripts = generateGoogleHomeScripts;
module.exports.DB_KEY = DB_KEY;
module.exports.ANTI_LOOP_WINDOW_MS = ANTI_LOOP_WINDOW_MS;
