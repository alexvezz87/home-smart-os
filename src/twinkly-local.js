const http = require('http');
const crypto = require('crypto');

const CINEMA_POLICIES = Object.freeze({
  DIM_15: 'dim_15',
  WARM_15: 'warm_15',
  OFF: 'off',
  IGNORE: 'ignore'
});

const VALID_CINEMA_POLICIES = new Set(Object.values(CINEMA_POLICIES));
const VALID_MODES = new Set(['off', 'movie', 'playlist', 'color', 'rt', 'demo', 'effect']);

function clampInt(val, min, max, fallback = min) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeError(err, ip = '', token = '') {
  let msg = String(err?.message || err || 'Errore sconosciuto');
  if (ip) msg = msg.split(String(ip)).join('[HOST]');
  if (token) msg = msg.split(String(token)).join('[REDACTED]');
  return msg.slice(0, 200);
}

function rgbwToHex(color = {}) {
  const r = clampInt(color.red, 0, 255, 0);
  const g = clampInt(color.green, 0, 255, 0);
  const b = clampInt(color.blue, 0, 255, 0);
  const w = clampInt(color.white, 0, 255, 0);

  if (r === 0 && g === 0 && b === 0 && w === 0) return '#10b981';

  // Blend warm white channel (~2700K) into RGB for floorplan glow preview
  const outR = Math.min(255, r + w);
  const outG = Math.min(255, g + Math.round(w * 0.9));
  const outB = Math.min(255, b + Math.round(w * 0.7));

  return '#' + [outR, outG, outB].map((v) => v.toString(16).padStart(2, '0')).join('');
}

class TwinklyLocalManager {
  constructor(options = {}) {
    this._ipOverride = options.ip !== undefined ? options.ip : undefined;
    this._requestFn = typeof options.requestFn === 'function' ? options.requestFn : null;
    this._eventBus = options.eventBus || null;
    this._db = options.db || null;
    this.pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs)) ? Number(options.pollIntervalMs) : 30000;
    this.timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : 2500;

    this._pollTimer = null;
    this._authToken = null;
    this._tokenExpiresAt = 0;
    this._authPromise = null;
    this._gestaltLoaded = false;
    this._lastActiveMode = 'movie';
    this._cinemaSnapshot = null;

    const ip = this._getIp();
    const envEnabled = this._isEnvEnabled();

    this.state = {
      configured: Boolean(ip),
      envEnabled,
      seasonalEnabled: true,
      cinemaIncluded: true,
      cinemaPolicy: CINEMA_POLICIES.DIM_15,
      online: false,
      isOn: false,
      mode: 'off',
      brightness: 100,
      color: { red: 0, green: 0, blue: 0, white: 255 },
      colorHex: '#10b981',
      activeMovieId: null,
      movies: [],
      deviceName: 'Albero di Natale',
      productName: 'Twinkly Strings 500 RGBW',
      productCode: 'TWS500SPP1',
      ledProfile: 'RGBW',
      numberOfLed: 500,
      fwVersion: null,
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

  get db() {
    if (this._db) return this._db;
    try {
      return require('./db');
    } catch (_) {
      return null;
    }
  }

  _getIp() {
    return String(this._ipOverride !== undefined ? this._ipOverride : (process.env.TWINKLY_TREE_IP || '')).trim();
  }

  _isEnvEnabled() {
    const raw = String(process.env.TWINKLY_ENABLED ?? '').trim().toLowerCase();
    return !(raw === 'false' || raw === '0');
  }

  isVisible() {
    const configured = Boolean(this._getIp());
    const envEnabled = this._isEnvEnabled();
    return Boolean(configured && envEnabled && this.state.seasonalEnabled);
  }

  _emitStateChanged() {
    const bus = this.eventBus;
    if (!bus) return;
    const snapshot = this.getState();
    if (typeof bus.publish === 'function') {
      bus.publish('twinkly:state_changed', snapshot);
    } else if (typeof bus.emit === 'function') {
      bus.emit('twinkly:state_changed', snapshot);
    }
  }

  _hasRelevantStateChanged(prev, next) {
    return (
      prev.online !== next.online ||
      prev.isOn !== next.isOn ||
      prev.mode !== next.mode ||
      prev.brightness !== next.brightness ||
      prev.activeMovieId !== next.activeMovieId ||
      prev.colorHex !== next.colorHex ||
      prev.cinemaPolicy !== next.cinemaPolicy ||
      prev.cinemaIncluded !== next.cinemaIncluded ||
      prev.seasonalEnabled !== next.seasonalEnabled
    );
  }

  async init() {
    try {
      const savedPolicy = await this.db?.getSetting?.('twinkly_cinema_policy', CINEMA_POLICIES.DIM_15);
      if (savedPolicy && VALID_CINEMA_POLICIES.has(String(savedPolicy))) {
        this.state.cinemaPolicy = String(savedPolicy);
      }
      const savedSeasonal = await this.db?.getSetting?.('twinkly_seasonal_enabled', true);
      if (savedSeasonal !== null && savedSeasonal !== undefined) {
        this.state.seasonalEnabled = !(savedSeasonal === false || savedSeasonal === 'false' || savedSeasonal === 0 || savedSeasonal === '0');
      }
      const savedIncluded = await this.db?.getSetting?.('twinkly_cinema_included', true);
      if (savedIncluded !== null && savedIncluded !== undefined) {
        this.state.cinemaIncluded = !(savedIncluded === false || savedIncluded === 'false' || savedIncluded === 0 || savedIncluded === '0');
      }
    } catch (_) {}

    if (this._pollTimer) clearInterval(this._pollTimer);
    if (this.pollIntervalMs > 0) {
      this._pollTimer = setInterval(() => {
        this.refreshState().catch(() => {});
      }, this.pollIntervalMs);
      if (typeof this._pollTimer.unref === 'function') {
        this._pollTimer.unref();
      }
    }

    if (this._getIp() && this._isEnvEnabled()) {
      await this.refreshState().catch(() => {});
    }
  }

  stop() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  _httpRequest(method, apiPath, body = null, { token = null } = {}) {
    const ip = this._getIp();
    if (!ip) {
      return Promise.reject(new Error('Twinkly non configurato'));
    }

    if (this._requestFn) {
      return this._requestFn(method, apiPath, body, { ip, token, timeoutMs: this.timeoutMs });
    }

    return new Promise((resolve, reject) => {
      const payload = body !== null && body !== undefined ? JSON.stringify(body) : null;
      const headers = {
        Accept: 'application/json',
        ...(token ? { 'X-Auth-Token': token } : {}),
        ...(payload ? {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        } : {})
      };

      const req = http.request({
        hostname: ip,
        port: 80,
        path: apiPath,
        method,
        timeout: this.timeoutMs,
        headers
      }, (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const err = new Error(`HTTP ${res.statusCode}`);
            err.statusCode = res.statusCode;
            return reject(err);
          }
          if (!raw.trim()) return resolve({});
          try {
            return resolve(JSON.parse(raw));
          } catch (_) {
            return reject(new Error('Risposta JSON non valida da Twinkly'));
          }
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error(`Timeout connessione Twinkly (${this.timeoutMs}ms)`));
      });
      req.on('error', (err) => reject(err));
      if (payload) req.write(payload);
      req.end();
    });
  }

  async _ensureAuthenticated(force = false) {
    if (!force && this._authToken && Date.now() < this._tokenExpiresAt - 60000) {
      return this._authToken;
    }

    if (this._authPromise) {
      return this._authPromise;
    }

    this._authPromise = (async () => {
      const challenge = crypto.randomBytes(32).toString('base64');
      const loginRes = await this._httpRequest('POST', '/xled/v1/login', { challenge });
      const token = loginRes?.authentication_token;
      const challengeResponse = loginRes?.['challenge-response'];
      const expiresIn = Number(loginRes?.authentication_token_expires_in) || 14400;

      if (!token) {
        throw new Error('Autenticazione Twinkly fallita: token mancante');
      }

      await this._httpRequest(
        'POST',
        '/xled/v1/verify',
        { 'challenge-response': challengeResponse },
        { token }
      );

      this._authToken = token;
      this._tokenExpiresAt = Date.now() + expiresIn * 1000;
      return token;
    })().finally(() => {
      this._authPromise = null;
    });

    return this._authPromise;
  }

  async _apiRequest(method, apiPath, body = null) {
    let token = await this._ensureAuthenticated(false);
    try {
      return await this._httpRequest(method, apiPath, body, { token });
    } catch (err) {
      const isUnauthorized = err?.statusCode === 401 || /\b401\b/.test(String(err?.message || ''));
      if (!isUnauthorized) throw err;

      this._authToken = null;
      this._tokenExpiresAt = 0;
      token = await this._ensureAuthenticated(true);
      return await this._httpRequest(method, apiPath, body, { token });
    }
  }

  async refreshState(forceGestalt = false) {
    const ip = this._getIp();
    const envEnabled = this._isEnvEnabled();

    if (!ip || !envEnabled) {
      this.state = {
        ...this.state,
        configured: Boolean(ip),
        envEnabled,
        online: false,
        isOn: false,
        lastError: null
      };
      return this.getState();
    }

    const prev = { ...this.state };
    try {
      let deviceName = this.state.deviceName;
      let productName = this.state.productName;
      let productCode = this.state.productCode;
      let ledProfile = this.state.ledProfile;
      let numberOfLed = this.state.numberOfLed;
      let fwVersion = this.state.fwVersion;

      if (!this._gestaltLoaded || forceGestalt) {
        const gestalt = await this._apiRequest('GET', '/xled/v1/gestalt');
        if (gestalt && typeof gestalt === 'object') {
          deviceName = gestalt.device_name || deviceName;
          productName = gestalt.product_name || productName;
          productCode = gestalt.product_code || productCode;
          ledProfile = gestalt.led_profile || ledProfile;
          if (gestalt.number_of_led !== undefined) {
            numberOfLed = Number(gestalt.number_of_led) || numberOfLed;
          }
        }
        const fw = await this._apiRequest('GET', '/xled/v1/fw/version').catch(() => null);
        if (fw?.version) fwVersion = String(fw.version);
        this._gestaltLoaded = true;
      }

      const modeRes = await this._apiRequest('GET', '/xled/v1/led/mode');
      const mode = String(modeRes?.mode || 'off').toLowerCase();
      const isOn = mode !== 'off';
      if (isOn) this._lastActiveMode = mode;

      const briRes = await this._apiRequest('GET', '/xled/v1/led/out/brightness');
      const brightness = briRes?.mode === 'disabled'
        ? 100
        : clampInt(briRes?.value, 0, 100, 100);

      const colorRes = await this._apiRequest('GET', '/xled/v1/led/color').catch(() => null);
      const color = colorRes && typeof colorRes === 'object'
        ? {
            red: clampInt(colorRes.red, 0, 255, 0),
            green: clampInt(colorRes.green, 0, 255, 0),
            blue: clampInt(colorRes.blue, 0, 255, 0),
            white: clampInt(colorRes.white, 0, 255, 0)
          }
        : { ...this.state.color };
      const colorHex = rgbwToHex(color);

      const moviesRes = await this._apiRequest('GET', '/xled/v1/movies').catch(() => null);
      const movies = Array.isArray(moviesRes?.movies)
        ? moviesRes.movies.map((m) => ({
            id: Number(m.id),
            name: String(m.name || `Effetto ${m.id}`),
            fps: Number(m.fps) || 0,
            frames: Number(m.frames_number ?? m.frames ?? 0)
          }))
        : this.state.movies;

      const activeMovieId = moviesRes?.current !== undefined
        ? Number(moviesRes.current)
        : (modeRes?.id !== undefined ? Number(modeRes.id) : this.state.activeMovieId);

      this.state = {
        ...this.state,
        configured: true,
        envEnabled: true,
        online: true,
        isOn,
        mode,
        brightness,
        color,
        colorHex,
        activeMovieId,
        movies,
        deviceName,
        productName,
        productCode,
        ledProfile,
        numberOfLed,
        fwVersion,
        lastUpdatedAt: new Date().toISOString(),
        lastError: null
      };

      if (this._hasRelevantStateChanged(prev, this.state)) {
        this._emitStateChanged();
      }
    } catch (err) {
      this.state = {
        ...this.state,
        configured: true,
        envEnabled: true,
        online: false,
        isOn: false,
        lastError: sanitizeError(err, ip, this._authToken),
        lastUpdatedAt: new Date().toISOString()
      };
      if (this._hasRelevantStateChanged(prev, this.state)) {
        this._emitStateChanged();
      }
    }

    return this.getState();
  }

  getState() {
    const configured = Boolean(this._getIp());
    const envEnabled = this._isEnvEnabled();
    return {
      ...this.state,
      configured,
      envEnabled,
      visible: Boolean(configured && envEnabled && this.state.seasonalEnabled),
      color: { ...this.state.color },
      movies: Array.isArray(this.state.movies) ? this.state.movies.map((m) => ({ ...m })) : []
    };
  }

  async setPower(on) {
    const turnOn = Boolean(on);
    const targetMode = turnOn ? (this._lastActiveMode && this._lastActiveMode !== 'off' ? this._lastActiveMode : 'movie') : 'off';
    await this._apiRequest('POST', '/xled/v1/led/mode', { mode: targetMode });
    this.state.isOn = turnOn;
    this.state.mode = targetMode;
    return this.getState();
  }

  async setBrightness(pct) {
    const val = clampInt(pct, 0, 100, 100);
    if (val === 0) {
      return this.setPower(false);
    }
    await this._apiRequest('POST', '/xled/v1/led/out/brightness', {
      mode: 'enabled',
      type: 'A',
      value: val
    });
    this.state.brightness = val;
    return this.getState();
  }

  async setColor({ red = 0, green = 0, blue = 0, white = 0 } = {}) {
    const color = {
      red: clampInt(red, 0, 255, 0),
      green: clampInt(green, 0, 255, 0),
      blue: clampInt(blue, 0, 255, 0),
      white: clampInt(white, 0, 255, 0)
    };
    await this._apiRequest('POST', '/xled/v1/led/color', color);
    await this._apiRequest('POST', '/xled/v1/led/mode', { mode: 'color' });
    this._lastActiveMode = 'color';
    this.state.color = color;
    this.state.colorHex = rgbwToHex(color);
    this.state.mode = 'color';
    this.state.isOn = true;
    return this.getState();
  }

  async selectMovie(id) {
    const movieId = Number(id);
    if (!Number.isFinite(movieId)) {
      const err = new Error('ID effetto Twinkly non valido');
      err.statusCode = 400;
      throw err;
    }
    await this._apiRequest('POST', '/xled/v1/movies/current', { id: movieId });
    await this._apiRequest('POST', '/xled/v1/led/mode', { mode: 'movie' });
    this._lastActiveMode = 'movie';
    this.state.activeMovieId = movieId;
    this.state.mode = 'movie';
    this.state.isOn = true;
    return this.getState();
  }

  async setMode(mode) {
    const normalized = String(mode || '').toLowerCase();
    if (!VALID_MODES.has(normalized)) {
      const err = new Error(`Modalità Twinkly non valida: ${mode}`);
      err.statusCode = 400;
      throw err;
    }
    await this._apiRequest('POST', '/xled/v1/led/mode', { mode: normalized });
    if (normalized !== 'off') {
      this._lastActiveMode = normalized;
    }
    this.state.mode = normalized;
    this.state.isOn = normalized !== 'off';
    return this.getState();
  }

  async setCinemaPolicy(policy) {
    const normalized = String(policy || '').toLowerCase();
    if (!VALID_CINEMA_POLICIES.has(normalized)) {
      const err = new Error(`Policy cinema Twinkly non valida: ${policy}`);
      err.statusCode = 400;
      throw err;
    }
    const prev = { ...this.state };
    this.state.cinemaPolicy = normalized;
    try {
      await this.db?.saveSetting?.('twinkly_cinema_policy', normalized);
    } catch (_) {}
    if (this._hasRelevantStateChanged(prev, this.state)) {
      this._emitStateChanged();
    }
    return this.getState();
  }

  async setSeasonalEnabled(enabled) {
    const val = Boolean(enabled);
    const prev = { ...this.state };
    this.state.seasonalEnabled = val;
    try {
      await this.db?.saveSetting?.('twinkly_seasonal_enabled', val);
    } catch (_) {}
    if (this._hasRelevantStateChanged(prev, this.state)) {
      this._emitStateChanged();
    }
    return this.getState();
  }

  async setCinemaIncluded(included) {
    const val = !(included === false || included === 'false' || included === 0 || included === '0');
    const prev = { ...this.state };
    this.state.cinemaIncluded = val;
    if (!val) this._cinemaSnapshot = null;
    try {
      await this.db?.saveSetting?.('twinkly_cinema_included', val);
    } catch (_) {}
    if (this._hasRelevantStateChanged(prev, this.state)) {
      this._emitStateChanged();
    }
    return this.getState();
  }

  async control(payload = {}) {
    const { on, isOn, mode, brightness, color, movieId, cinemaPolicy, seasonalEnabled, cinemaIncluded } = payload || {};
    let hardwareTouched = false;

    if (cinemaIncluded !== undefined) {
      await this.setCinemaIncluded(cinemaIncluded);
    }
    if (cinemaPolicy !== undefined) {
      await this.setCinemaPolicy(cinemaPolicy);
    }
    if (seasonalEnabled !== undefined) {
      await this.setSeasonalEnabled(seasonalEnabled);
    }

    const hasHardwareCmd = (
      movieId !== undefined ||
      color !== undefined ||
      mode !== undefined ||
      on !== undefined ||
      isOn !== undefined ||
      brightness !== undefined
    );

    if (hasHardwareCmd) {
      const ip = this._getIp();
      if (!ip || !this._isEnvEnabled()) {
        const err = new Error('Albero Twinkly non configurato');
        err.statusCode = 503;
        throw err;
      }

      try {
        if (movieId !== undefined) {
          await this.selectMovie(movieId);
          hardwareTouched = true;
        }
        if (color !== undefined && typeof color === 'object') {
          await this.setColor(color);
          hardwareTouched = true;
        }
        if (mode !== undefined && movieId === undefined && color === undefined) {
          await this.setMode(mode);
          hardwareTouched = true;
        }
        if (on !== undefined || isOn !== undefined) {
          await this.setPower(Boolean(on ?? isOn));
          hardwareTouched = true;
        }
        if (brightness !== undefined) {
          await this.setBrightness(brightness);
          hardwareTouched = true;
        }
      } catch (err) {
        if (!err.statusCode) err.statusCode = 503;
        err.message = sanitizeError(err, ip, this._authToken);
        throw err;
      }
    }

    if (hardwareTouched) {
      await this.refreshState();
    }

    return this.getState();
  }

  async onCinemaEnter() {
    const moduleRegistry = require('./module-registry');
    if (!moduleRegistry.isEnabled('twinkly')) {
      return { skipped: true, reason: 'module_disabled' };
    }
    if (this.state.cinemaIncluded === false) {
      return { applied: false, reason: 'excluded' };
    }
    if (!this.isVisible() || !this.state.online || !this.state.isOn || this.state.cinemaPolicy === CINEMA_POLICIES.IGNORE) {
      return { applied: false, reason: 'skipped' };
    }

    if (!this._cinemaSnapshot) {
      this._cinemaSnapshot = {
        mode: this.state.mode,
        brightness: this.state.brightness,
        activeMovieId: this.state.activeMovieId,
        color: { ...this.state.color }
      };
    }

    const policy = this.state.cinemaPolicy;
    if (policy === CINEMA_POLICIES.DIM_15) {
      await this.setBrightness(15);
    } else if (policy === CINEMA_POLICIES.WARM_15) {
      await this.setColor({ red: 0, green: 0, blue: 0, white: 255 });
      await this.setBrightness(15);
    } else if (policy === CINEMA_POLICIES.OFF) {
      await this.setPower(false);
    }

    await this.refreshState();
    return { applied: true, policy };
  }

  async onCinemaExit() {
    const moduleRegistry = require('./module-registry');
    if (!moduleRegistry.isEnabled('twinkly')) {
      return { skipped: true, reason: 'module_disabled' };
    }
    if (this.state.cinemaIncluded === false) {
      this._cinemaSnapshot = null;
      return { restored: false, reason: 'excluded' };
    }
    if (!this._cinemaSnapshot) {
      return { restored: false };
    }

    const snap = this._cinemaSnapshot;
    if (snap.mode === 'movie' && snap.activeMovieId !== null && snap.activeMovieId !== undefined) {
      await this.selectMovie(snap.activeMovieId);
    } else if (snap.mode === 'color' && snap.color) {
      await this.setColor(snap.color);
    } else if (snap.mode) {
      await this.setMode(snap.mode);
    }

    if (Number.isFinite(Number(snap.brightness)) && Number(snap.brightness) > 0) {
      await this.setBrightness(snap.brightness);
    }

    this._cinemaSnapshot = null;
    await this.refreshState();
    return { restored: true, snapshot: snap };
  }
}

const instance = new TwinklyLocalManager();
instance.TwinklyLocalManager = TwinklyLocalManager;
instance.CINEMA_POLICIES = CINEMA_POLICIES;
module.exports = instance;
