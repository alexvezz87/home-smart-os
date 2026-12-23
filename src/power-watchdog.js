const net = require('net');
const db = require('./db');
const logger = require('./logger');

const CONFIG_DB_KEY = 'power-watchdog-config';
const STATE_DB_KEY = 'power-watchdog-state';

const PROBE_INTERVAL_MS = 30 * 1000;
const FAST_PROBE_INTERVAL_MS = 10 * 1000;
const DEFAULT_HYSTERESIS_CHECKS = 3;
const DEFAULT_MICRO_OUTAGE_MIN_SECONDS = 15;
const DEFAULT_FRIDGE_ALERT_HOURS = 2;
const HOUSE_BREAKER_LIMIT_W = 3000;
const TOTAL_METER_LIMIT_W = 6000;
const MAX_HISTORY_ENTRIES = 60;

function isTestEnv() {
  return process.env.NODE_ENV === 'test' || process.argv.some((a) => String(a).includes('test-guardrails'));
}

function formatDurationItalian(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms || 0) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins} min`;
  return `${totalSec}s`;
}

class PowerOutageWatchdog {
  constructor(options = {}) {
    this.probeFn = options.probeFn || null;
    this.iliadboxClient = options.iliadboxClient || null;
    this.hueLocal = options.hueLocal || null;
    this.merossEnergy = options.merossEnergy || null;
    this.shellyEnergy = options.shellyEnergy || null;
    this.evClimateHub = options.evClimateHub || null;
    this.securitySystem = options.securitySystem || null;
    this.notifier = options.notifier || null;
    this.emailSender = options.emailSender || null;
    this.eventBus = options.eventBus || null;
    this.moduleRegistry = options.moduleRegistry || null;
    this.loadAnalytics = options.loadAnalytics || null;

    this.config = {
      enabled: true,
      hysteresisChecks: DEFAULT_HYSTERESIS_CHECKS,
      fridgeAlertHours: DEFAULT_FRIDGE_ALERT_HOURS,
      sendEmailOnOutage: true,
      sendEmailOnRestore: true
    };

    this.state = {
      status: 'online', // 'online' | 'outage'
      consecutiveFailures: 0,
      firstFailureAt: null,
      lastFailureType: null,
      outageStartedAt: null,
      outageType: null,
      lastKnownPowerW: 0,
      lastKnownWallboxW: 0,
      lastKnownVolvoCharging: false,
      lastActiveDevices: [],
      lastOnlineAt: null,
      lastRestoredAt: null,
      lastOutageDurationMs: null,
      lastProbe: null,
      history: []
    };

    this._probeTimer = null;
    this._fastProbeTimer = null;
    this._lastPersistSig = null;
    this._lastPersistAt = 0;
  }

  async init(deps = {}) {
    const keys = [
      'probeFn', 'iliadboxClient', 'hueLocal', 'merossEnergy', 'shellyEnergy',
      'evClimateHub', 'securitySystem', 'notifier', 'emailSender', 'eventBus',
      'moduleRegistry', 'loadAnalytics'
    ];
    for (const k of keys) {
      if (deps[k]) this[k] = deps[k];
    }

    try {
      const savedCfg = await db.get(CONFIG_DB_KEY);
      if (savedCfg && typeof savedCfg === 'object') {
        this.config = { ...this.config, ...savedCfg };
      }
    } catch (_) {}

    try {
      const savedState = await db.get(STATE_DB_KEY);
      if (savedState && typeof savedState === 'object') {
        this.state = {
          ...this.state,
          ...savedState,
          firstFailureAt: savedState.firstFailureAt ?? null,
          lastFailureType: savedState.lastFailureType ?? null,
          lastActiveDevices: Array.isArray(savedState.lastActiveDevices) ? savedState.lastActiveDevices.slice(0, 10) : [],
          history: Array.isArray(savedState.history) ? savedState.history.slice(0, MAX_HISTORY_ENTRIES) : []
        };
      }
    } catch (_) {}

    if (!isTestEnv()) {
      this.stop();
      this._probeTimer = setInterval(() => {
        if (this.config.enabled) {
          this.evaluateProbe().catch(() => {});
        }
      }, PROBE_INTERVAL_MS);
      if (typeof this._probeTimer.unref === 'function') this._probeTimer.unref();
    }
  }

  _startFastProbe() {
    if (isTestEnv() || this._fastProbeTimer) return;
    this._fastProbeTimer = setInterval(() => {
      if (this.config.enabled) {
        this.evaluateProbe().catch(() => {});
      }
    }, FAST_PROBE_INTERVAL_MS);
    if (typeof this._fastProbeTimer.unref === 'function') this._fastProbeTimer.unref();
  }

  _stopFastProbe() {
    if (this._fastProbeTimer) {
      clearInterval(this._fastProbeTimer);
      this._fastProbeTimer = null;
    }
  }

  stop() {
    if (this._probeTimer) clearInterval(this._probeTimer);
    this._probeTimer = null;
    this._stopFastProbe();
    this._lastPersistSig = null;
    this._lastPersistAt = 0;
  }

  pause() {
    this.stop();
  }

  _collectActiveDevicesSnapshot() {
    const list = [];
    try {
      const plugs = this.merossEnergy?.getStatus?.()?.plugs;
      if (Array.isArray(plugs)) {
        for (const p of plugs) {
          const w = Math.round(Number(p?.powerW || 0));
          if (p && p.isOn !== false && w >= 50) {
            list.push({ id: String(p.id || p.uuid || p.name), name: String(p.name || p.id || 'Presa Meross'), powerW: w, source: 'meross' });
          }
        }
      }
    } catch (_) {}

    try {
      const devices = this.shellyEnergy?.getStatus?.()?.devices;
      if (Array.isArray(devices)) {
        for (const d of devices) {
          const w = Math.round(Number(d?.powerW || 0));
          if (d && d.online !== false && d.isOn !== false && w >= 50) {
            list.push({ id: String(d.id || d.name), name: String(d.name || d.id || 'Shelly'), powerW: w, source: 'shelly' });
          }
        }
      }
    } catch (_) {}

    try {
      const wb = this.evClimateHub?.wallboxState || this.evClimateHub?.getUnifiedStatus?.()?.wallbox;
      const wbW = Math.round(Number(wb?.powerW || 0));
      if (wb && wbW >= 50) {
        list.push({ id: 'wallbox_abb', name: 'Wallbox ABB Terra AC', powerW: wbW, source: 'wallbox' });
      }
    } catch (_) {}

    return list.sort((a, b) => b.powerW - a.powerW).slice(0, 10);
  }

  _tcpPingHost(host, port = 80, timeoutMs = 2500) {
    return new Promise((resolve) => {
      if (!host) return resolve(false);
      let settled = false;
      const sock = new net.Socket();
      const done = (ok) => {
        if (settled) return;
        settled = true;
        try { sock.destroy(); } catch (_) {}
        resolve(ok);
      };
      sock.setTimeout(timeoutMs);
      sock.once('connect', () => done(true));
      sock.once('timeout', () => done(false));
      sock.once('error', () => done(false));
      try {
        sock.connect(Number(port) || 80, String(host));
      } catch (_) {
        done(false);
      }
    });
  }

  _parseHostPort(rawUrlOrHost, defaultPort = 80) {
    const raw = String(rawUrlOrHost || '').trim();
    if (!raw) return null;
    try {
      const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(raw);
      const u = new URL(hasScheme ? raw : `http://${raw}`);
      if (!u.hostname) return null;
      const fallbackPort = u.protocol === 'https:' ? 443 : (Number(defaultPort) || 80);
      const port = u.port ? Number(u.port) : fallbackPort;
      if (!Number.isFinite(port) || port <= 0) return null;
      return { host: u.hostname, port };
    } catch (_) {
      return null;
    }
  }

  _getModuleRegistry() {
    if (this.moduleRegistry) return this.moduleRegistry;
    try { return require('./module-registry'); } catch (_) { return null; }
  }

  async _collectProbeSnapshot(nowMs = Date.now()) {
    if (typeof this.probeFn === 'function') {
      return this.probeFn(nowMs);
    }

    const registry = this._getModuleRegistry();
    const isModOn = (id) => !registry || registry.isEnabled(id);

    // 1. Iliadbox (probe TCP diretto su host:port senza fallback stale da 150s)
    const iliadState = isModOn('iliadbox_presence') ? (this.iliadboxClient?.getPresenceState?.() || null) : null;
    const iliadboxConfigured = isModOn('iliadbox_presence') && Boolean(this.iliadboxClient?.appToken || iliadState?.configured || iliadState?.lastUpdated);
    let iliadboxReachable = false;
    if (iliadboxConfigured) {
      const parsedIliad = this._parseHostPort(this.iliadboxClient?.host, 80);
      if (parsedIliad) {
        iliadboxReachable = await this._tcpPingHost(parsedIliad.host, parsedIliad.port, 2000);
      } else {
        iliadboxReachable = iliadState?.connectionStatus === 'online'
          || iliadState?.connectionStatus === 'connected';
      }
    }

    // 2. Nodi 230V locali configurati (solo probe TCP attivi: Hue Bridge, Telecamere LAN; escluso Meross Cloud MQTT)
    let configuredLocalNodes = 0;
    let reachableLocalNodes = 0;
    const seenTargets = new Set();
    const probeNodes = [];

    const hueIp = isModOn('hue_lights') ? String(process.env.HUE_BRIDGE_IP || this.hueLocal?.bridgeIp || '').trim() : '';
    if (hueIp) {
      const hueKey = `hue:${hueIp}`;
      if (!seenTargets.has(hueKey)) {
        seenTargets.add(hueKey);
        configuredLocalNodes++;
        const hueOk = (await this._tcpPingHost(hueIp, 80, 2000))
          || (await this._tcpPingHost(hueIp, 443, 2000));
        if (hueOk) reachableLocalNodes++;
        probeNodes.push({ name: 'Hue Bridge', reachable: Boolean(hueOk) });
      }
    }

    const rawCams = isModOn('security_cameras') ? this.securitySystem?.cameras : null;
    let cams = [];
    if (rawCams instanceof Map) {
      cams = Array.from(rawCams.values());
    } else if (Array.isArray(rawCams)) {
      cams = rawCams;
    } else if (rawCams && typeof rawCams === 'object') {
      cams = Object.values(rawCams);
    }

    for (const cam of cams) {
      if (!cam || !cam.ip) continue;
      const camIp = String(cam.ip).trim();
      const camPort = Number(cam.rtspPort || 554);
      const targetKey = `${camIp}:${camPort}`;
      if (seenTargets.has(targetKey)) continue;
      seenTargets.add(targetKey);
      configuredLocalNodes++;
      const camOk = await this._tcpPingHost(camIp, camPort, 2000);
      if (camOk) reachableLocalNodes++;
      probeNodes.push({ name: cam.name || 'Camera', reachable: Boolean(camOk) });
    }

    // 3. Carichi elettrici e stato ricarica Volvo EX30 (Meross Cloud NON conta come nodo LAN)
    const merossStatus = this.merossEnergy?.getStatus?.() || null;
    const shellyPowerW = Number(this.shellyEnergy?.getTotalPowerW?.() || 0);
    const housePowerW = Number(merossStatus?.totalWatts ?? merossStatus?.totalPowerW ?? 0) + shellyPowerW;
    const wallboxPowerW = Number(this.evClimateHub?.wallboxState?.powerW || 0);
    const volvoChargingStatus = String(this.evClimateHub?.volvoState?.chargingStatus || '').toUpperCase();
    const volvoCharging = volvoChargingStatus === 'CHARGING';

    return {
      iliadboxConfigured,
      iliadboxReachable,
      configuredLocalNodes,
      reachableLocalNodes,
      probeNodes,
      housePowerW,
      wallboxPowerW,
      volvoCharging,
      volvoChargingStopped: this.state.lastKnownVolvoCharging && !volvoCharging
    };
  }

  async _persistState(nowMs = Date.now(), sig = null) {
    const resolvedSig = sig || `${this.state.status}:${this.state.consecutiveFailures}:${Array.isArray(this.state.history) ? this.state.history.length : 0}:${this.state.outageStartedAt || 0}`;
    this._lastPersistSig = resolvedSig;
    this._lastPersistAt = nowMs;
    await db.set(STATE_DB_KEY, this.state, false).catch(() => {});
  }

  async evaluateProbe({ probe = null, nowMs = Date.now(), persist = true } = {}) {
    if (!this.config.enabled) {
      return { skipped: true, reason: 'watchdog_disabled' };
    }
    const registry = this._getModuleRegistry();
    if (registry && !registry.isEnabled('iliadbox_presence')) {
      return { skipped: true, reason: 'module_disabled' };
    }

    const snap = probe || await this._collectProbeSnapshot(nowMs);
    const hasAnyTarget = Boolean(snap.iliadboxConfigured || Number(snap.configuredLocalNodes || 0) > 0);
    if (!hasAnyTarget) {
      return { skipped: true, reason: 'no_targets' };
    }

    const cfgLocal = Number(snap.configuredLocalNodes || 0);
    const reachLocal = Number(snap.reachableLocalNodes || 0);

    this.state.lastProbe = {
      at: nowMs,
      iliadboxConfigured: Boolean(snap.iliadboxConfigured),
      iliadboxReachable: Boolean(snap.iliadboxReachable),
      configuredLocalNodes: cfgLocal,
      reachableLocalNodes: reachLocal,
      nodes: Array.isArray(snap.probeNodes) ? snap.probeNodes : []
    };

    let isOutageSample = false;
    let candidateType = null;
    if (snap.iliadboxConfigured && snap.iliadboxReachable === true && cfgLocal >= 2 && reachLocal === 0) {
      isOutageSample = true;
      candidateType = 'POWER_OUTAGE_CONFIRMED';
    } else if ((!snap.iliadboxConfigured || snap.iliadboxReachable === false) && reachLocal === 0) {
      isOutageSample = true;
      candidateType = 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT';
    }

    let transitioned = null;
    let fridgeAlert = false;

    if (isOutageSample) {
      if (this.state.consecutiveFailures === 0) {
        this.state.firstFailureAt = nowMs;
      }
      this.state.lastFailureType = candidateType;
      this.state.consecutiveFailures += 1;
      if (this.state.consecutiveFailures === 1) {
        this._startFastProbe();
      }
      if (this.state.status === 'online' && this.state.consecutiveFailures >= Number(this.config.hysteresisChecks || DEFAULT_HYSTERESIS_CHECKS)) {
        this.state.status = 'outage';
        this.state.outageStartedAt = nowMs;
        this.state.outageType = candidateType;
        transitioned = 'outage';

        const notes = [];
        if (this.state.lastKnownPowerW >= 2800) {
          notes.push(`Possibile scatto quadro elettrico casa 3 kW (ultimo carico casa: ${Math.round(this.state.lastKnownPowerW)} W).`);
        } else if ((this.state.lastKnownPowerW + this.state.lastKnownWallboxW) >= 5600) {
          notes.push(`Possibile superamento soglia contatore 6 kW (casa + garage: ${Math.round(this.state.lastKnownPowerW + this.state.lastKnownWallboxW)} W).`);
        }
        if (this.state.lastKnownVolvoCharging && snap.volvoChargingStopped) {
          notes.push('Ricarica Volvo EX30 interrotta (conferma assenza rete in garage).');
        }

        const isConfirmed = candidateType === 'POWER_OUTAGE_CONFIRMED';
        const title = isConfirmed
          ? '⚡ Blackout Elettrico Confermato in Casa!'
          : '⚡ Casa Offline / Possibile Blackout';
        const msg = [
          isConfirmed
            ? 'Iliadbox attiva (UPS) ma tutti i nodi 230V locali non rispondono.'
            : 'Iliadbox e nodi locali non rispondono dalla VPS.',
          ...notes
        ].join('\n');

        if (this.eventBus && typeof this.eventBus.publish === 'function') {
          this.eventBus.publish('power:outage', {
            type: candidateType,
            startedAt: nowMs,
            lastKnownPowerW: this.state.lastKnownPowerW,
            lastKnownWallboxW: this.state.lastKnownWallboxW,
            notes
          });
        }

        let notifHandled = false;
        if (this.notifier && typeof this.notifier.send === 'function') {
          try {
            const notifRes = await this.notifier.send({
              level: 'critical',
              category: 'system',
              title,
              message: msg,
              dedupKey: 'power_watchdog:outage',
              cooldownMs: 60000,
              targetUrl: '/#admin',
              force: true,
              sendEmail: Boolean(this.config.sendEmailOnOutage),
              data: {
                outageType: candidateType,
                lastKnownPowerW: this.state.lastKnownPowerW,
                lastKnownWallboxW: this.state.lastKnownWallboxW
              }
            });
            if (notifRes && notifRes.skipped) {
              logger.warn(`PowerOutageWatchdog: notifier.send skipped outage (${notifRes.reason})`, {}, 'power-watchdog');
            } else {
              notifHandled = true;
            }
          } catch (err) {
            logger.warn(`PowerOutageWatchdog: notifier.send outage error: ${err.message}`, {}, 'power-watchdog');
          }
        }
        if (!notifHandled && this.config.sendEmailOnOutage && this.emailSender) {
          try {
            await this.emailSender.sendAlertEmail({
              level: 'critical',
              category: 'system',
              title,
              message: msg,
              details: {
                tipo: candidateType,
                caricoCasaW: Math.round(this.state.lastKnownPowerW),
                wallboxW: Math.round(this.state.lastKnownWallboxW)
              }
            });
          } catch (err) {
            logger.warn(`PowerOutageWatchdog: sendAlertEmail outage error: ${err.message}`, {}, 'power-watchdog');
          }
        }

        logger.warn(`PowerOutageWatchdog: ${candidateType}`, { lastKnownPowerW: this.state.lastKnownPowerW }, 'power-watchdog');
      }
    } else {
      this._stopFastProbe();
      const preOutageDevices = Array.isArray(this.state.lastActiveDevices) ? [...this.state.lastActiveDevices] : [];
      const preOutagePowerW = this.state.lastKnownPowerW;
      const preOutageWallboxW = this.state.lastKnownWallboxW;
      const prevPowerW = Number(snap.housePowerW);
      const prevWallboxW = Number(snap.wallboxPowerW);
      if (Number.isFinite(prevPowerW)) this.state.lastKnownPowerW = prevPowerW;
      if (Number.isFinite(prevWallboxW)) this.state.lastKnownWallboxW = prevWallboxW;
      if (snap.volvoCharging !== undefined) this.state.lastKnownVolvoCharging = Boolean(snap.volvoCharging);
      this.state.lastOnlineAt = nowMs;

      if (this.state.status === 'outage') {
        const startedAt = this.state.outageStartedAt || nowMs;
        const durationMs = Math.max(0, nowMs - startedAt);
        const fridgeThresholdMs = Number(this.config.fridgeAlertHours || DEFAULT_FRIDGE_ALERT_HOURS) * 3600 * 1000;
        fridgeAlert = durationMs >= fridgeThresholdMs;
        transitioned = 'restored';

        const durStr = formatDurationItalian(durationMs);
        const episode = {
          startedAt,
          restoredAt: nowMs,
          endedAt: nowMs,
          durationMs,
          durationLabel: durStr,
          type: this.state.outageType || 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT',
          isMicro: false,
          activeDevices: preOutageDevices,
          probableCause: this.state.outageType === 'POWER_OUTAGE_CONFIRMED'
            ? 'Interruzione tensione rete domestica (Iliadbox attiva)'
            : 'Casa offline / possibile blackout',
          lastKnownPowerW: preOutagePowerW
        };
        this.state.history.unshift(episode);
        this.state.history = this.state.history.slice(0, MAX_HISTORY_ENTRIES);

        this.state.status = 'online';
        this.state.consecutiveFailures = 0;
        this.state.firstFailureAt = null;
        this.state.lastFailureType = null;
        this.state.outageStartedAt = null;
        this.state.outageType = null;
        this.state.lastRestoredAt = nowMs;
        this.state.lastOutageDurationMs = durationMs;

        const title = '✅ Corrente / Connettività Casa Ripristinata';
        const msg = [
          `Casa tornata online dopo ${durStr}.`,
          fridgeAlert
            ? `⚠️ Interruzione >= ${this.config.fridgeAlertHours}h: controllare frigorifero e freezer al rientro.`
            : ''
        ].filter(Boolean).join('\n');

        if (this.eventBus && typeof this.eventBus.publish === 'function') {
          this.eventBus.publish('power:restored', {
            durationMs,
            durationLabel: durStr,
            fridgeAlert,
            restoredAt: nowMs
          });
        }

        if (this.loadAnalytics && typeof this.loadAnalytics.recordOutageEvent === 'function') {
          try {
            Promise.resolve(this.loadAnalytics.recordOutageEvent(episode, { isMicro: false })).catch(() => {});
          } catch (_) {}
        }

        let notifHandled = false;
        if (this.notifier && typeof this.notifier.send === 'function') {
          try {
            const notifRes = await this.notifier.send({
              level: fridgeAlert ? 'critical' : 'warning',
              category: 'system',
              title,
              message: msg,
              dedupKey: 'power_watchdog:restored',
              cooldownMs: 30000,
              targetUrl: '/#admin',
              force: true,
              sendEmail: Boolean(this.config.sendEmailOnRestore),
              data: { durationMs, fridgeAlert }
            });
            if (notifRes && notifRes.skipped) {
              logger.warn(`PowerOutageWatchdog: notifier.send skipped restored (${notifRes.reason})`, {}, 'power-watchdog');
            } else {
              notifHandled = true;
            }
          } catch (err) {
            logger.warn(`PowerOutageWatchdog: notifier.send restored error: ${err.message}`, {}, 'power-watchdog');
          }
        }
        if (!notifHandled && this.config.sendEmailOnRestore && this.emailSender) {
          try {
            await this.emailSender.sendAlertEmail({
              level: fridgeAlert ? 'critical' : 'warning',
              category: 'system',
              title,
              message: msg,
              details: { durata: durStr, avvisoFrigo: fridgeAlert ? 'SI' : 'NO' }
            });
          } catch (err) {
            logger.warn(`PowerOutageWatchdog: sendAlertEmail restored error: ${err.message}`, {}, 'power-watchdog');
          }
        }
      } else {
        if (this.state.consecutiveFailures > 0) {
          const startedAt = this.state.firstFailureAt || nowMs;
          const durationMs = Math.max(0, nowMs - startedAt);
          if (durationMs >= DEFAULT_MICRO_OUTAGE_MIN_SECONDS * 1000) {
            const activeDevices = preOutageDevices.length > 0 ? preOutageDevices : this._collectActiveDevicesSnapshot();
            const snapSumW = activeDevices.reduce((acc, d) => acc + (Number(d?.powerW) || 0), 0);
            const isBreakerTrip = snapSumW >= 3300
              || preOutagePowerW >= 3300
              || (preOutagePowerW + preOutageWallboxW) >= 5600
              || String(this.state.lastFailureType || '').includes('BREAKER_TRIP');
            const type = isBreakerTrip ? 'MICRO_OUTAGE_BREAKER_TRIP' : 'MICRO_OUTAGE';
            const probableCause = isBreakerTrip
              ? 'Probabile scatto magnetotermico / sovraccarico rapido'
              : (this.state.lastFailureType || 'Breve interruzione tensione o rete');
            const durStr = formatDurationItalian(durationMs);
            const episode = {
              startedAt,
              restoredAt: nowMs,
              endedAt: nowMs,
              durationMs,
              durationLabel: durStr,
              type,
              isMicro: true,
              activeDevices,
              probableCause,
              lastKnownPowerW: preOutagePowerW
            };
            this.state.history.unshift(episode);
            this.state.history = this.state.history.slice(0, MAX_HISTORY_ENTRIES);
            transitioned = 'micro_outage';

            if (this.eventBus && typeof this.eventBus.publish === 'function') {
              this.eventBus.publish('power:micro_outage', episode);
              this.eventBus.publish('power:restored', {
                ...episode,
                fridgeAlert: false
              });
            }

            if (this.notifier && typeof this.notifier.send === 'function') {
              try {
                await this.notifier.send({
                  level: 'warning',
                  category: 'system',
                  title: isBreakerTrip
                    ? `⚡ Micro-Blackout (probabile scatto): ${durStr}`
                    : `⚡ Micro-Blackout rilevato: ${durStr}`,
                  message: `${probableCause}. Ripristino in ${durStr}.`,
                  dedupKey: 'power_watchdog:micro_outage',
                  cooldownMs: 30000,
                  targetUrl: '/#energy',
                  sendEmail: false,
                  data: { outageType: type, durationMs, activeDevices }
                });
              } catch (err) {
                logger.warn(`PowerOutageWatchdog: notifier.send micro_outage error: ${err.message}`, {}, 'power-watchdog');
              }
            }

            if (this.loadAnalytics && typeof this.loadAnalytics.recordOutageEvent === 'function') {
              try {
                Promise.resolve(this.loadAnalytics.recordOutageEvent(episode, { isMicro: true })).catch(() => {});
              } catch (_) {}
            }
          }
        }
        this.state.consecutiveFailures = 0;
        this.state.firstFailureAt = null;
        this.state.lastFailureType = null;
      }

      this.state.lastActiveDevices = this._collectActiveDevicesSnapshot();
    }

    if (persist) {
      const sig = `${this.state.status}:${this.state.consecutiveFailures}:${Array.isArray(this.state.history) ? this.state.history.length : 0}:${this.state.outageStartedAt || 0}`;
      const shouldPersist = transitioned !== null
        || sig !== this._lastPersistSig
        || (nowMs - this._lastPersistAt) >= 15 * 60 * 1000;
      if (shouldPersist) {
        await this._persistState(nowMs, sig);
      }
    }

    return {
      status: this.state.status,
      isOutageSample,
      transitioned,
      fridgeAlert,
      consecutiveFailures: this.state.consecutiveFailures,
      outageType: this.state.outageType
    };
  }

  getStatus() {
    return {
      probeIntervalSeconds: Math.round(PROBE_INTERVAL_MS / 1000),
      config: { ...this.config },
      state: {
        ...this.state,
        history: Array.isArray(this.state.history) ? [...this.state.history] : []
      },
      limits: {
        houseBreakerW: HOUSE_BREAKER_LIMIT_W,
        totalMeterW: TOTAL_METER_LIMIT_W
      }
    };
  }

  async updateConfig(patch = {}) {
    if (patch.enabled !== undefined) this.config.enabled = Boolean(patch.enabled);
    if (patch.hysteresisChecks !== undefined && Number.isFinite(Number(patch.hysteresisChecks))) {
      this.config.hysteresisChecks = Math.max(1, Math.min(15, Math.round(Number(patch.hysteresisChecks))));
    }
    if (patch.fridgeAlertHours !== undefined && Number.isFinite(Number(patch.fridgeAlertHours))) {
      this.config.fridgeAlertHours = Math.max(0.5, Math.min(24, Number(patch.fridgeAlertHours)));
    }
    if (patch.sendEmailOnOutage !== undefined) this.config.sendEmailOnOutage = Boolean(patch.sendEmailOnOutage);
    if (patch.sendEmailOnRestore !== undefined) this.config.sendEmailOnRestore = Boolean(patch.sendEmailOnRestore);
    await db.set(CONFIG_DB_KEY, this.config, false).catch(() => {});
    return this.getStatus();
  }
}

const instance = new PowerOutageWatchdog();
instance.PowerOutageWatchdog = PowerOutageWatchdog;
module.exports = instance;
