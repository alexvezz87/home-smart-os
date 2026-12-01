const http = require('http');

function defaultCastClientFactory() {
  const { Client } = require('castv2-client');
  return new Client();
}

function sanitizeError(err) {
  return String(err?.message || err || 'Errore sconosciuto').slice(0, 200);
}

class SamsungSoundbarManager {
  constructor(options = {}) {
    this._ipOverride = options.ip !== undefined ? options.ip : undefined;
    this._httpGetFn = typeof options.httpGetFn === 'function' ? options.httpGetFn : null;
    this._castClientFactory = typeof options.castClientFactory === 'function'
      ? options.castClientFactory
      : defaultCastClientFactory;
    this._eventBus = options.eventBus || null;
    this._smartthings = options.smartthings !== undefined ? options.smartthings : undefined;
    this.pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs)) ? Number(options.pollIntervalMs) : 30000;
    this.timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : 3000;
    this._pollTimer = null;

    const ip = this._getIp();
    this.state = {
      configured: Boolean(ip),
      online: false,
      modelName: 'HW-QS750F',
      friendlyName: 'Q-Series Soundbar',
      powerState: null,
      isOn: false,
      volumePct: null,
      muted: false,
      castingApp: null,
      lastUpdatedAt: null,
      lastError: null
    };
  }

  get eventBus() {
    if (this._eventBus) return this._eventBus;
    try {
      return require('./event-bus');
    } catch (_) {
      return null;
    }
  }

  _getIp() {
    return String(this._ipOverride !== undefined ? this._ipOverride : (process.env.SAMSUNG_SOUNDBAR_IP || '')).trim();
  }

  _httpGetJson(url) {
    if (this._httpGetFn) {
      return this._httpGetFn(url, { timeoutMs: this.timeoutMs });
    }
    return new Promise((resolve, reject) => {
      const req = http.get(url, { timeout: this.timeoutMs }, (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`HTTP ${res.statusCode}`));
          }
          try {
            return resolve(JSON.parse(raw || '{}'));
          } catch (_) {
            return reject(new Error('Risposta JSON non valida'));
          }
        });
      });
      req.on('timeout', () => req.destroy(new Error(`Timeout HTTP (${this.timeoutMs}ms)`)));
      req.on('error', (err) => reject(err));
    });
  }

  _withCastClient(fn) {
    const ip = this._getIp();
    return new Promise((resolve, reject) => {
      let client = null;
      let settled = false;
      const done = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (client) {
          try { client.close(); } catch (_) {}
        }
        if (err) reject(err);
        else resolve(val);
      };

      const timer = setTimeout(() => {
        done(new Error(`Timeout Cast (${this.timeoutMs}ms)`));
      }, this.timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      try {
        client = this._castClientFactory();
        if (typeof client.on === 'function') {
          client.on('error', (err) => done(err));
        }
        client.connect(ip, () => {
          Promise.resolve(fn(client))
            .then((res) => done(null, res))
            .catch((err) => done(err));
        });
      } catch (err) {
        done(err);
      }
    });
  }

  _getCastStatus() {
    return this._withCastClient((client) => new Promise((resolve, reject) => {
      client.getStatus((err, status) => {
        if (err) return reject(err);
        return resolve(status || {});
      });
    }));
  }

  _hasStateChanged(prev, next) {
    if (!prev || !next) return false;
    return (
      prev.online !== next.online ||
      prev.isOn !== next.isOn ||
      prev.volumePct !== next.volumePct ||
      prev.muted !== next.muted ||
      prev.castingApp !== next.castingApp
    );
  }

  async init() {
    this.stop();
    this.refreshState().catch(() => {});
    this._pollTimer = setInterval(() => {
      this.refreshState().catch(() => {});
    }, this.pollIntervalMs);
    if (typeof this._pollTimer.unref === 'function') {
      this._pollTimer.unref();
    }
  }

  stop() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  async refreshState() {
    const ip = this._getIp();
    if (!ip) {
      this.state = {
        ...this.state,
        configured: false,
        online: false,
        lastError: null
      };
      return this.getState();
    }

    const prev = { ...this.state };
    const [tizenRes, eurekaRes, castRes] = await Promise.allSettled([
      this._httpGetJson(`http://${ip}:8001/api/v2/`),
      this._httpGetJson(`http://${ip}:8008/setup/eureka_info`),
      this._getCastStatus()
    ]);

    const anyOk =
      tizenRes.status === 'fulfilled' ||
      eurekaRes.status === 'fulfilled' ||
      castRes.status === 'fulfilled';

    if (!anyOk) {
      const firstErr = tizenRes.reason || eurekaRes.reason || castRes.reason;
      const next = {
        ...this.state,
        configured: true,
        online: false,
        lastUpdatedAt: new Date().toISOString(),
        lastError: sanitizeError(firstErr)
      };
      this.state = next;
      if (prev.online !== false) {
        this.eventBus?.publish?.('soundbar:state_changed', this.getState());
      }
      return this.getState();
    }

    const tizen = tizenRes.status === 'fulfilled' ? (tizenRes.value || {}) : {};
    const eureka = eurekaRes.status === 'fulfilled' ? (eurekaRes.value || {}) : {};
    const cast = castRes.status === 'fulfilled' ? (castRes.value || {}) : {};

    const dev = tizen.device || {};
    const powerState = typeof dev.PowerState === 'string'
      ? dev.PowerState.toLowerCase()
      : (this.state.powerState || null);
    const isOn = powerState ? powerState === 'on' : Boolean(this.state.isOn);

    const volLevel = cast.volume?.level;
    const volumePct = Number.isFinite(Number(volLevel))
      ? Math.max(0, Math.min(100, Math.round(Number(volLevel) * 100)))
      : this.state.volumePct;
    const muted = cast.volume?.muted !== undefined
      ? Boolean(cast.volume.muted)
      : Boolean(this.state.muted);
    const castingApp = castRes.status === 'fulfilled'
      ? (cast.applications?.[0]?.displayName || null)
      : this.state.castingApp;

    const next = {
      configured: true,
      online: true,
      modelName: dev.ModelNumber || this.state.modelName || 'HW-QS750F',
      friendlyName: eureka.name || this.state.friendlyName || 'Q-Series Soundbar',
      powerState,
      isOn,
      volumePct,
      muted,
      castingApp,
      lastUpdatedAt: new Date().toISOString(),
      lastError: null
    };
    this.state = next;
    if (this._hasStateChanged(prev, next)) {
      this.eventBus?.publish?.('soundbar:state_changed', this.getState());
    }
    return this.getState();
  }

  get smartthings() {
    if (this._smartthings !== undefined) return this._smartthings;
    try {
      return require('./smartthings');
    } catch (_) {
      return null;
    }
  }

  getState() {
    const base = { ...this.state };
    const stMgr = this.smartthings;
    if (!stMgr || typeof stMgr.getPublicStatus !== 'function') return base;
    try {
      const stPub = stMgr.getPublicStatus();
      const stSb = stPub?.soundbar || {};
      const stConfigured = Boolean(stSb.configured && stPub.authMode && stPub.authMode !== 'none');
      if (!stConfigured && !base.configured) return base;
      const merged = {
        ...base,
        smartthingsConfigured: stConfigured,
        smartthingsConnected: Boolean(stPub.connected && stSb.online),
        soundMode: stSb.soundMode || base.soundMode || null,
        supportedSoundModes: Array.isArray(stSb.supportedSoundModes) ? stSb.supportedSoundModes : [],
        inputSource: stSb.inputSource || base.inputSource || null,
        supportedInputSources: Array.isArray(stSb.supportedInputSources) ? stSb.supportedInputSources : [],
        nightMode: stSb.nightMode !== undefined ? stSb.nightMode : null,
        voiceEnhancement: stSb.voiceEnhancement !== undefined ? stSb.voiceEnhancement : null,
        wooferLevel: stSb.wooferLevel !== undefined ? stSb.wooferLevel : null,
        autoNightModeEnabled: Boolean(stPub.preferences?.autoNightModeEnabled),
        cinemaSoundMode: stPub.preferences?.cinemaSoundMode || 'surround',
        cinemaVolumePct: stPub.preferences?.cinemaVolumePct ?? null,
        capabilities: Array.isArray(stSb.capabilities) ? stSb.capabilities : []
      };
      if (!base.online && stSb.online) {
        merged.online = true;
        merged.isOn = Boolean(stSb.isOn);
        if (stSb.volumePct != null) merged.volumePct = stSb.volumePct;
        if (stSb.muted !== undefined) merged.muted = Boolean(stSb.muted);
      }
      return merged;
    } catch (_) {
      return base;
    }
  }

  async control(payload = {}) {
    const {
      volumePct, muted, stopCast,
      power, soundMode, inputSource, nightMode, voiceEnhancement, wooferLevel, profile,
      cinemaSoundMode, cinemaVolumePct, autoNightModeEnabled
    } = payload || {};

    const ip = this._getIp();
    const hasVol = volumePct !== undefined;
    const hasMuted = muted !== undefined;
    const hasStop = stopCast === true;
    const hasCastParams = hasVol || hasMuted || hasStop;

    const stPatch = {};
    if (typeof power === 'boolean') stPatch.power = power;
    if (typeof soundMode === 'string' && soundMode.trim()) stPatch.soundMode = soundMode.trim();
    if (typeof inputSource === 'string' && inputSource.trim()) stPatch.inputSource = inputSource.trim();
    if (typeof nightMode === 'boolean') stPatch.nightMode = nightMode;
    if (typeof voiceEnhancement === 'boolean') stPatch.voiceEnhancement = voiceEnhancement;
    if (wooferLevel !== undefined && wooferLevel !== null) stPatch.wooferLevel = Number(wooferLevel);
    if (typeof profile === 'string' && profile.trim()) stPatch.profile = profile.trim();
    const hasStParams = Object.keys(stPatch).length > 0;

    const prefPatch = {};
    if (typeof cinemaSoundMode === 'string' && cinemaSoundMode.trim()) prefPatch.cinemaSoundMode = cinemaSoundMode.trim();
    if (cinemaVolumePct !== undefined) prefPatch.cinemaVolumePct = cinemaVolumePct;
    if (typeof autoNightModeEnabled === 'boolean') prefPatch.autoNightModeEnabled = autoNightModeEnabled;
    const hasPrefParams = Object.keys(prefPatch).length > 0;

    if (!hasCastParams && !hasStParams && !hasPrefParams) {
      const err = new Error('Nessun parametro di controllo valido specificato');
      err.statusCode = 400;
      throw err;
    }

    let cleanVol = null;
    if (hasVol) {
      const n = Number(volumePct);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        const err = new Error(`Volume non valido (0..100): ${volumePct}`);
        err.statusCode = 400;
        throw err;
      }
      cleanVol = Math.round(n);
    }

    if (hasMuted && typeof muted !== 'boolean') {
      const err = new Error('Parametro muted deve essere booleano');
      err.statusCode = 400;
      throw err;
    }

    const stMgr = this.smartthings;
    const stReady = Boolean(stMgr?.getPublicStatus?.()?.soundbar?.configured);

    if (!ip && !stReady) {
      const err = new Error('Samsung Soundbar non configurata');
      err.statusCode = 503;
      throw err;
    }

    if (hasPrefParams && stMgr && typeof stMgr.saveConfig === 'function') {
      await stMgr.saveConfig({ preferences: prefPatch });
    }

    let castHandled = false;
    let castErr = null;
    if (hasCastParams && ip) {
      try {
        await this._withCastClient(async (client) => {
          if (cleanVol !== null) {
            await new Promise((resolve, reject) => {
              client.setVolume({ level: cleanVol / 100 }, (err) => (err ? reject(err) : resolve()));
            });
          }
          if (hasMuted) {
            await new Promise((resolve, reject) => {
              client.setVolume({ muted: Boolean(muted) }, (err) => (err ? reject(err) : resolve()));
            });
          }
          if (hasStop) {
            await new Promise((resolve) => {
              client.getSessions((err, sessions) => {
                if (err || !Array.isArray(sessions) || sessions.length === 0) return resolve();
                const session = sessions[0];
                if (typeof client.stop === 'function') {
                  client.stop(session, () => resolve());
                } else {
                  resolve();
                }
              });
            });
          }
        });
        castHandled = true;
      } catch (err) {
        castErr = err;
      }
    }

    if (castErr && (!stReady || hasStop || (!hasVol && !hasMuted))) {
      const wrapped = new Error(sanitizeError(castErr));
      wrapped.statusCode = 503;
      throw wrapped;
    }

    if (hasStParams || (!castHandled && (hasVol || hasMuted) && stReady)) {
      if (!stReady) {
        const err = new Error('Controlli DSP avanzati disponibili solo con SmartThings configurato');
        err.statusCode = 503;
        throw err;
      }
      const stPayload = { ...stPatch };
      if (!castHandled && cleanVol !== null) stPayload.volumePct = cleanVol;
      if (!castHandled && hasMuted) stPayload.muted = Boolean(muted);
      await stMgr.controlSoundbar(stPayload);
    }

    if (castHandled) {
      const prev = { ...this.state };
      const next = {
        ...this.state,
        configured: true,
        online: true,
        ...(cleanVol !== null ? { volumePct: cleanVol } : {}),
        ...(hasMuted ? { muted: Boolean(muted) } : {}),
        ...(hasStop ? { castingApp: null } : {}),
        lastUpdatedAt: new Date().toISOString(),
        lastError: null
      };
      this.state = next;
      if (this._hasStateChanged(prev, next)) {
        this.eventBus?.publish?.('soundbar:state_changed', this.getState());
      }
    }

    return { success: true, state: this.getState() };
  }

  async setVolume(volumePct) {
    return this.control({ volumePct });
  }

  async setMuted(muted) {
    return this.control({ muted: Boolean(muted) });
  }

  async stopCast() {
    return this.control({ stopCast: true });
  }
}

const instance = new SamsungSoundbarManager();
instance.SamsungSoundbarManager = SamsungSoundbarManager;
module.exports = instance;
