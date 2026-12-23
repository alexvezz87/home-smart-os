const axios = require('axios');
const db = require('./db');
const eventBus = require('./event-bus');

const CONFIG_DB_KEY = 'shelly-bthome-config';
const STATE_DB_KEY = 'shelly-bthome-state';
const DEDUP_TTL_MS = 15000;
const RECONCILE_INTERVAL_MS = 60 * 1000;
const RPC_TIMEOUT_MS = 4000;

function normalizeMac(mac) {
  return String(mac || '').trim().toLowerCase().replace(/\s+/g, '');
}

function createDefaultConfig() {
  return {
    webhookSecret: '',
    openTooLongMinutes: 5,
    welcomeOnDoorOpen: true,
    alertWhenAway: true,
    doors: [
      {
        id: 'porta_ingresso',
        name: "Porta d'Ingresso",
        room: 'Ingresso',
        mac: '',
        model: 'SBDW-002C',
        pin: 60,
        enabled: true
      }
    ]
  };
}

function normalizeDoor(door = {}, idx = 0) {
  const id = String(door.id || `door_${idx + 1}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const pinNum = door.pin !== undefined && door.pin !== null && door.pin !== '' ? Number(door.pin) : null;
  return {
    id,
    name: String(door.name || id).trim(),
    room: String(door.room || 'Ingresso').trim(),
    mac: normalizeMac(door.mac),
    model: String(door.model || 'SBDW-002C').trim(),
    pin: Number.isFinite(pinNum) ? pinNum : null,
    enabled: door.enabled !== false
  };
}

class ShellyBthomeService {
  constructor(options = {}) {
    this.db = options.db || db;
    this.http = options.axios || axios;
    this.eventBus = options.eventBus || eventBus;
    this._nowFn = options.nowFn || (() => Date.now());

    this.deps = {
      shellyEnergy: options.shellyEnergy || null,
      securitySystem: options.securitySystem || null,
      iliadboxClient: options.iliadboxClient || null,
      nestCaster: options.nestCaster || null,
      notifier: options.notifier || null
    };

    this.config = createDefaultConfig();
    this.doorStates = new Map();
    this._seenPackets = new Map();
    this._openTimers = new Map();
    this.reconcileTimer = null;
    this._paused = false;
    this._initialized = false;
    this._lastPersistDoorSig = null;
    this._lastPersistAt = 0;
  }

  _resolveDep(key, modulePath) {
    if (this.deps[key]) return this.deps[key];
    try {
      this.deps[key] = require(modulePath);
    } catch (_) {}
    return this.deps[key];
  }

  async loadConfigAndState() {
    try {
      const savedCfg = await this.db.get(CONFIG_DB_KEY);
      if (savedCfg && typeof savedCfg === 'object') {
        const openMins = Number(savedCfg.openTooLongMinutes);
        const doors = Array.isArray(savedCfg.doors) && savedCfg.doors.length > 0
          ? savedCfg.doors.map((d, i) => normalizeDoor(d, i))
          : createDefaultConfig().doors;
        this.config = {
          webhookSecret: String(savedCfg.webhookSecret || ''),
          openTooLongMinutes: Number.isFinite(openMins) && openMins >= 0 ? openMins : 5,
          welcomeOnDoorOpen: savedCfg.welcomeOnDoorOpen !== false,
          alertWhenAway: savedCfg.alertWhenAway !== false,
          doors
        };
      }
    } catch (err) {
      console.warn('🚪 [Shelly BTHome] Errore caricamento config da TiDB:', err.message);
    }

    try {
      const savedState = await this.db.get(STATE_DB_KEY);
      if (savedState && typeof savedState === 'object') {
        for (const [id, st] of Object.entries(savedState)) {
          if (st && typeof st === 'object') {
            this.doorStates.set(id, st);
          }
        }
      }
    } catch (_) {}

    return this.config;
  }

  async updateConfig(nextConfig = {}) {
    const openMins = nextConfig.openTooLongMinutes !== undefined
      ? Number(nextConfig.openTooLongMinutes)
      : this.config.openTooLongMinutes;

    const doors = Array.isArray(nextConfig.doors) && nextConfig.doors.length > 0
      ? nextConfig.doors.map((d, i) => normalizeDoor(d, i))
      : this.config.doors;

    this.config = {
      webhookSecret: nextConfig.webhookSecret !== undefined
        ? String(nextConfig.webhookSecret || '').trim()
        : this.config.webhookSecret,
      openTooLongMinutes: Number.isFinite(openMins) && openMins >= 0 ? openMins : 5,
      welcomeOnDoorOpen: nextConfig.welcomeOnDoorOpen !== undefined
        ? Boolean(nextConfig.welcomeOnDoorOpen)
        : this.config.welcomeOnDoorOpen,
      alertWhenAway: nextConfig.alertWhenAway !== undefined
        ? Boolean(nextConfig.alertWhenAway)
        : this.config.alertWhenAway,
      doors
    };

    await this.db.set(CONFIG_DB_KEY, this.config, false).catch((err) => {
      console.warn('🚪 [Shelly BTHome] Errore salvataggio config su TiDB:', err.message);
    });

    return this.getStatus();
  }

  async init(deps = {}) {
    this.deps = { ...this.deps, ...deps };
    if (this._paused) return this.getStatus();
    await this.loadConfigAndState();
    if (this._paused) return this.getStatus();
    this._initialized = true;
    this.start();
    return this.getStatus();
  }

  start() {
    if (this._paused) return;
    this.stop();
    this.reconcileTimer = setInterval(() => {
      this.reconcileFromGateways().catch(() => {});
    }, RECONCILE_INTERVAL_MS);
    if (typeof this.reconcileTimer.unref === 'function') {
      this.reconcileTimer.unref();
    }
  }

  stop() {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    this._clearAllOpenTimers();
  }

  pause() {
    this._paused = true;
    this.stop();
  }

  resume() {
    this._paused = false;
    this.start();
  }

  _clearAllOpenTimers() {
    for (const timer of this._openTimers.values()) {
      clearTimeout(timer);
    }
    this._openTimers.clear();
  }

  _clearOpenTimer(doorId) {
    const existing = this._openTimers.get(doorId);
    if (existing) {
      clearTimeout(existing);
      this._openTimers.delete(doorId);
    }
  }

  _scheduleOpenTooLongTimer(door) {
    this._clearOpenTimer(door.id);
    if (this._paused) return;
    const mins = Number(this.config.openTooLongMinutes || 0);
    if (!Number.isFinite(mins) || mins <= 0) return;

    const timer = setTimeout(() => {
      this._openTimers.delete(door.id);
      if (this._paused) return;
      const current = this.doorStates.get(door.id);
      if (!current || !current.isOpen) return;

      const notifier = this._resolveDep('notifier', './notifier');
      const msg = `⚠️ ${door.name} (${door.room}) lasciata aperta da oltre ${mins} minuti.`;
      const notifPayload = {
        level: 'warning',
        category: 'security',
        title: 'Porta Aperta',
        message: msg,
        dedupKey: `shelly-door-open:${door.id}`
      };
      if (typeof notifier?.send === 'function') {
        notifier.send(notifPayload).catch(() => {});
      } else if (typeof notifier?.notify === 'function') {
        notifier.notify({ ...notifPayload, severity: 'warning', sourceKey: notifPayload.dedupKey }).catch(() => {});
      } else {
        console.warn(`🚪 [Shelly BTHome] ${msg}`);
      }
    }, mins * 60 * 1000);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this._openTimers.set(door.id, timer);
  }

  _pruneSeenPackets(nowMs) {
    for (const [k, exp] of this._seenPackets.entries()) {
      if (exp <= nowMs) this._seenPackets.delete(k);
    }
  }

  _persistStateSnapshot() {
    const nowMs = this._nowFn();
    const sig = Array.from(this.doorStates.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, st]) => `${id}:${Boolean(st?.isOpen)}:${st?.batteryPct ?? ''}`)
      .join('|');
    if (sig === this._lastPersistDoorSig && (nowMs - this._lastPersistAt) < 15 * 60 * 1000) {
      return;
    }
    this._lastPersistDoorSig = sig;
    this._lastPersistAt = nowMs;
    const snapshot = {};
    for (const [id, st] of this.doorStates.entries()) {
      snapshot[id] = st;
    }
    this.db.set(STATE_DB_KEY, snapshot, false).catch(() => {});
  }

  _isHouseAwayWithoutTrustedGuest() {
    const securitySystem = this._resolveDep('securitySystem', './security-system');
    const iliadboxClient = this._resolveDep('iliadboxClient', './iliadbox-client');

    const trustedGuestActive = Boolean(securitySystem?.isTrustedGuestActive?.())
      || (Array.isArray(iliadboxClient?.getActiveTrustedGuests?.()) && iliadboxClient.getActiveTrustedGuests().length > 0);
    if (trustedGuestActive) return false;

    if (typeof securitySystem?._isCasaAway === 'function') {
      return Boolean(securitySystem._isCasaAway());
    }
    if (iliadboxClient?.presence && typeof iliadboxClient.presence.anyHome === 'boolean') {
      return !iliadboxClient.presence.anyHome;
    }
    return securitySystem?.mode === 'away';
  }

  async _handleDoorOpenedAutomations(door, state) {
    if (this.config.alertWhenAway !== false && this._isHouseAwayWithoutTrustedGuest()) {
      const securitySystem = this._resolveDep('securitySystem', './security-system');
      const notifier = this._resolveDep('notifier', './notifier');

      const alertMsg = `🚨 ALLARME PORTA: ${door.name} (${door.room}) aperta mentre la casa è in modalità Fuori Casa!`;
      const alertPayload = {
        level: 'critical',
        category: 'security',
        title: `Apertura ${door.name}`,
        message: alertMsg,
        force: true,
        dedupKey: `shelly-door-away:${door.id}`
      };
      if (typeof notifier?.send === 'function') {
        await notifier.send(alertPayload).catch(() => {});
      } else if (typeof notifier?.notify === 'function') {
        await notifier.notify({ ...alertPayload, severity: 'critical', sourceKey: alertPayload.dedupKey }).catch(() => {});
      }

      if (typeof securitySystem?.captureSnapshot === 'function') {
        const cams = Array.isArray(securitySystem.cameras) ? securitySystem.cameras : [];
        const saloneCam = cams.find((c) => /salone|ingresso/i.test(String(c.room || c.name || ''))) || cams[0];
        if (saloneCam?.id) {
          securitySystem.captureSnapshot(saloneCam.id, `Apertura ${door.name} (Away)`).catch(() => {});
        }
      }

      this.eventBus?.publish?.('security:door_opened_away', {
        source: 'shelly-bthome',
        doorId: door.id,
        name: door.name,
        room: door.room,
        ts: state.lastEventAt
      });
    }

    if (this.config.welcomeOnDoorOpen !== false) {
      const nestCaster = this._resolveDep('nestCaster', './nest-caster');
      if (typeof nestCaster?.handleDoorOpened === 'function') {
        nestCaster.handleDoorOpened({
          id: door.id,
          name: door.name,
          room: door.room,
          isOpen: true,
          ts: state.lastEventAt
        }).catch(() => {});
      } else if (nestCaster?.pendingWelcomeArrivals?.size > 0 && typeof nestCaster.flushPendingWelcomeArrivals === 'function') {
        nestCaster.flushPendingWelcomeArrivals().catch(() => {});
      }
    }
  }

  async handleBthomeEvent(payload = {}, authToken = '') {
    if (this._paused) {
      return { success: false, statusCode: 503, error: 'Modulo Shelly BTHome in pausa' };
    }

    const expectedSecret = String(this.config.webhookSecret || process.env.SHELLY_WEBHOOK_SECRET || '').trim();
    const providedSecret = String(authToken || payload?.secret || '').trim();
    if (expectedSecret && providedSecret !== expectedSecret) {
      return { success: false, statusCode: 401, error: 'Webhook secret non valido' };
    }

    const normMac = normalizeMac(payload?.mac);
    const door = (this.config.doors || []).find((d) => {
      if (d.enabled === false) return false;
      if (d.mac && normMac && normalizeMac(d.mac) === normMac) return true;
      if (payload?.doorId && d.id === payload.doorId) return true;
      if (!d.mac && !payload?.doorId && (this.config.doors || []).length === 1) return true;
      return false;
    });

    if (!door) {
      return { success: false, statusCode: 404, error: 'Sensore porta non associato o disabilitato' };
    }

    const nowMs = this._nowFn();
    this._pruneSeenPackets(nowMs);

    const hasWindow = payload?.window !== undefined || payload?.open !== undefined;
    if (payload?.packet_id !== undefined && payload?.packet_id !== null) {
      const winKey = hasWindow ? String(Boolean(payload?.window ?? payload?.open)) : 'meta';
      const dedupKey = `${normMac || door.id}:${payload.packet_id}:${winKey}`;
      const seenExp = this._seenPackets.get(dedupKey);
      if (seenExp && seenExp > nowMs) {
        return { success: true, deduplicated: true, doorId: door.id };
      }
      this._seenPackets.set(dedupKey, nowMs + DEDUP_TTL_MS);
    }

    const prev = this.doorStates.get(door.id) || null;
    const isOpen = payload?.window !== undefined
      ? Boolean(payload.window)
      : (payload?.open !== undefined ? Boolean(payload.open) : Boolean(prev?.isOpen));

    const batteryPct = payload?.battery !== undefined && payload?.battery !== null && Number.isFinite(Number(payload.battery))
      ? Number(payload.battery)
      : (prev?.batteryPct ?? null);

    const rotationDeg = payload?.rotation !== undefined && payload?.rotation !== null && Number.isFinite(Number(payload.rotation))
      ? Number(payload.rotation)
      : (prev?.rotationDeg ?? null);

    const rssi = payload?.rssi !== undefined && payload?.rssi !== null && Number.isFinite(Number(payload.rssi))
      ? Number(payload.rssi)
      : (prev?.rssi ?? null);

    const gatewayHost = payload?.gatewayHost || payload?.gateway || prev?.gatewayHost || null;
    const eventTsNum = payload?.ts !== undefined && payload?.ts !== null && Number.isFinite(Number(payload.ts)) && Number(payload.ts) > 0
      ? Number(payload.ts)
      : nowMs;
    const nowIso = new Date(eventTsNum).toISOString();
    const wasOpen = prev ? Boolean(prev.isOpen) : null;

    const nextState = {
      id: door.id,
      name: door.name,
      room: door.room,
      pin: door.pin,
      mac: normMac || door.mac || prev?.mac || '',
      isOpen,
      batteryPct,
      rotationDeg,
      rssi,
      gatewayHost,
      lastPacketId: payload?.packet_id ?? prev?.lastPacketId ?? null,
      lastEventAt: nowIso,
      lastOpenedAt: (isOpen && wasOpen !== true) ? nowIso : (prev?.lastOpenedAt || null),
      lastClosedAt: (!isOpen && wasOpen === true) ? nowIso : (prev?.lastClosedAt || null)
    };

    this.doorStates.set(door.id, nextState);
    this._persistStateSnapshot();

    if (isOpen) {
      this._scheduleOpenTooLongTimer(door);
    } else {
      this._clearOpenTimer(door.id);
    }

    const transitioned = wasOpen !== isOpen;
    if (transitioned || !prev) {
      this.eventBus?.publish?.('shelly:door:changed', {
        id: door.id,
        name: door.name,
        room: door.room,
        pin: door.pin,
        isOpen,
        batteryPct,
        rotationDeg,
        ts: nowIso
      });
    }

    if (isOpen && wasOpen !== true) {
      await this._handleDoorOpenedAutomations(door, nextState);
    } else if (!isOpen && wasOpen === true && this.config.welcomeOnDoorOpen !== false) {
      const nestCaster = this._resolveDep('nestCaster', './nest-caster');
      if (typeof nestCaster?.handleDoorOpened === 'function') {
        nestCaster.handleDoorOpened({
          id: door.id,
          name: door.name,
          room: door.room,
          isOpen: false,
          ts: nextState.lastEventAt
        }).catch(() => {});
      }
    }

    return { success: true, deduplicated: false, door: nextState };
  }

  async reconcileFromGateways() {
    if (this._paused) return [];
    const shellyEnergy = this._resolveDep('shellyEnergy', './shelly-energy');
    const gateways = (shellyEnergy?.config?.devices || []).filter((d) => d.enabled !== false && d.host);
    const updates = [];

    for (const gw of gateways) {
      if (this._paused) return updates;
      try {
        const res = await this.http.get(
          `http://${gw.host}/rpc/Shelly.GetComponents?include=["config","status"]`,
          { timeout: RPC_TIMEOUT_MS }
        );
        if (this._paused) return updates;
        const components = Array.isArray(res?.data?.components) ? res.data.components : [];
        const bthomeDevices = components.filter((c) => String(c.key || '').startsWith('bthomedevice:'));
        const bthomeSensors = components.filter((c) => String(c.key || '').startsWith('bthomesensor:'));

        for (const dev of bthomeDevices) {
          const mac = normalizeMac(dev.config?.addr);
          if (!mac) continue;
          const devSensors = bthomeSensors.filter((s) => s.config?.addr && normalizeMac(s.config.addr) === mac);
          const windowSensor = devSensors.find((s) => s.config?.obj_id === 45);
          const batterySensor = devSensors.find((s) => s.config?.obj_id === 1);
          const rotationSensor = devSensors.find((s) => s.config?.obj_id === 63);

          const doorCfg = (this.config.doors || []).find((d) => d.enabled !== false && normalizeMac(d.mac) === mac);
          const prev = doorCfg ? this.doorStates.get(doorCfg.id) : null;
          const devPacketId = dev.status?.packet_id ?? null;
          const windowVal = windowSensor?.status?.value;
          const sameWindow = windowVal === undefined || (prev && Boolean(windowVal) === Boolean(prev.isOpen));
          if (prev && devPacketId !== null && prev.lastPacketId === devPacketId && sameWindow) {
            continue;
          }

          const payload = {
            mac,
            gatewayHost: gw.host,
            rssi: dev.status?.rssi ?? null,
            packet_id: devPacketId,
            ts: dev.status?.last_updated_ts ? Number(dev.status.last_updated_ts) * 1000 : undefined,
            ...(windowVal !== undefined ? { window: Boolean(windowVal) } : {}),
            ...(batterySensor?.status?.value !== undefined ? { battery: Number(batterySensor.status.value) } : {}),
            ...(rotationSensor?.status?.value !== undefined ? { rotation: Number(rotationSensor.status.value) } : {})
          };
          const out = await this.handleBthomeEvent(payload, this.config.webhookSecret);
          updates.push(out);
        }
      } catch (_) {}
    }
    return updates;
  }

  buildGatewayScript(webhookUrl = '', secret = '') {
    const targetUrl = String(webhookUrl || 'http://HOME_SMART_OS_HOST:3000/api/shelly/bthome-event').trim();
    const cleanSecret = String(secret || this.config.webhookSecret || '').trim();

    return [
      '// Shelly Gen3 BTHome Door/Window Forwarder (fw 2.1.1+)',
      `var WEBHOOK_URL = ${JSON.stringify(targetUrl)};`,
      `var WEBHOOK_SECRET = ${JSON.stringify(cleanSecret)};`,
      'var stateByAddr = {};',
      'var timersByAddr = {};',
      '',
      'function flushDoorEvent(addr) {',
      '  if (!addr || !stateByAddr[addr]) return;',
      '  Shelly.call("HTTP.Request", {',
      '    method: "POST",',
      '    url: WEBHOOK_URL,',
      '    headers: { "Content-Type": "application/json", "X-Shelly-Secret": WEBHOOK_SECRET },',
      '    body: JSON.stringify(stateByAddr[addr])',
      '  });',
      '}',
      '',
      'function queueDoorEvent(addr, patch, shouldSend) {',
      '  if (!addr) return;',
      '  var key = String(addr).toLowerCase();',
      '  if (!stateByAddr[key]) stateByAddr[key] = { mac: key };',
      '  for (var k in patch) {',
      '    if (patch.hasOwnProperty(k)) stateByAddr[key][k] = patch[k];',
      '  }',
      '  if (!shouldSend) return;',
      '  if (timersByAddr[key]) Timer.clear(timersByAddr[key]);',
      '  timersByAddr[key] = Timer.set(200, false, function () {',
      '    timersByAddr[key] = null;',
      '    flushDoorEvent(key);',
      '  });',
      '}',
      '',
      '// Primario: componenti BTHome nativi su Shelly Gen3 (bthomedevice:* / bthomesensor:*)',
      'Shelly.addStatusHandler(function (ev) {',
      '  if (!ev || !ev.component) return;',
      '  if (ev.component.indexOf("bthomesensor:") === 0 && ev.delta && ev.delta.value !== undefined) {',
      '    Shelly.call("BTHomeSensor.GetConfig", { id: ev.id }, function (cfg) {',
      '      if (!cfg || !cfg.addr) return;',
      '      var patch = {};',
      '      if (cfg.obj_id === 45) patch.window = Boolean(ev.delta.value);',
      '      else if (cfg.obj_id === 1) patch.battery = Number(ev.delta.value);',
      '      else if (cfg.obj_id === 63) patch.rotation = Number(ev.delta.value);',
      '      else return;',
      '      queueDoorEvent(cfg.addr, patch, true);',
      '    });',
      '  } else if (ev.component.indexOf("bthomedevice:") === 0 && ev.delta && ev.delta.packet_id !== undefined) {',
      '    Shelly.call("BTHomeDevice.GetConfig", { id: ev.id }, function (cfg) {',
      '      if (!cfg || !cfg.addr) return;',
      '      queueDoorEvent(cfg.addr, { packet_id: ev.delta.packet_id, rssi: ev.delta.rssi }, false);',
      '    });',
      '  }',
      '});'
    ].join('\n');
  }

  getDoorState(id) {
    return this.doorStates.get(id) || null;
  }

  getStatus() {
    const doors = (this.config.doors || []).map((d) => {
      const st = this.doorStates.get(d.id) || null;
      return {
        ...d,
        configured: Boolean(normalizeMac(d.mac)),
        isOpen: Boolean(st?.isOpen),
        batteryPct: st?.batteryPct ?? null,
        rotationDeg: st?.rotationDeg ?? null,
        rssi: st?.rssi ?? null,
        gatewayHost: st?.gatewayHost || null,
        lastEventAt: st?.lastEventAt || null,
        lastOpenedAt: st?.lastOpenedAt || null,
        lastClosedAt: st?.lastClosedAt || null
      };
    });

    const configuredCount = doors.filter((d) => d.enabled !== false && d.configured).length;
    const withTelemetryCount = doors.filter((d) => Boolean(d.lastEventAt)).length;

    return {
      paused: this._paused,
      initialized: this._initialized,
      webhookSecretConfigured: Boolean(this.config.webhookSecret || process.env.SHELLY_WEBHOOK_SECRET),
      openTooLongMinutes: this.config.openTooLongMinutes,
      welcomeOnDoorOpen: this.config.welcomeOnDoorOpen,
      alertWhenAway: this.config.alertWhenAway,
      configuredCount,
      withTelemetryCount,
      doors
    };
  }
}

module.exports = new ShellyBthomeService();
module.exports.ShellyBthomeService = ShellyBthomeService;
