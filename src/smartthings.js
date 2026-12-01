const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const defaultDb = require('./db');

const SMARTTHINGS_API_BASE = 'https://api.smartthings.com';
const CONFIG_KEY = 'smartthings-config';
const DEFAULT_LOCAL_CONFIG_PATH = path.join(__dirname, '..', 'smartthings-config.json');
const DEFAULT_REDIRECT_URI = 'https://home.alexsoluzioniweb.it/api/smartthings/oauth/callback';
const OAUTH_SCOPES = 'r:devices:* x:devices:* w:devices:* r:locations:*';
const STATE_TTL_MS = 15 * 60 * 1000;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const DEFAULT_PREFERENCES = {
  cinemaSoundMode: 'surround',
  cinemaVolumePct: null,
  cinemaPictureMode: 'Filmmaker Mode',
  standardPictureMode: 'Standard',
  autoNightModeEnabled: true,
  autoNightStartHour: '22:30'
};

function clampInt(val, min, max) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function sanitizeError(err, secrets = []) {
  let msg = String(err?.message || err || 'Errore sconosciuto');
  for (const s of secrets) {
    if (s && typeof s === 'string' && s.length >= 6) {
      msg = msg.split(s).join('[REDACTED]');
    }
  }
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  msg = msg.replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]');
  return msg.slice(0, 220);
}

function parseCapabilities(device) {
  const comps = Array.isArray(device?.components) ? device.components : [];
  const caps = new Set();
  for (const c of comps) {
    const list = Array.isArray(c?.capabilities) ? c.capabilities : [];
    for (const cap of list) {
      if (cap?.id) caps.add(String(cap.id));
    }
  }
  return Array.from(caps);
}

function extractCategories(device) {
  const comps = Array.isArray(device?.components) ? device.components : [];
  const cats = new Set();
  for (const c of comps) {
    const list = Array.isArray(c?.categories) ? c.categories : [];
    for (const cat of list) {
      if (cat?.name) cats.add(String(cat.name));
    }
  }
  return Array.from(cats);
}

function resolveMatchedOption(requested, supported = []) {
  const reqStr = String(requested || '').trim();
  if (!reqStr) return null;
  if (!Array.isArray(supported) || supported.length === 0) return reqStr;
  const lower = reqStr.toLowerCase();
  const exact = supported.find((s) => String(s).toLowerCase() === lower);
  if (exact) return exact;
  const partial = supported.find((s) => String(s).toLowerCase().includes(lower) || lower.includes(String(s).toLowerCase()));
  return partial || null;
}

class SmartThingsManager {
  constructor(options = {}) {
    this._requestFn = typeof options.requestFn === 'function' ? options.requestFn : null;
    this._db = options.db || null;
    this._eventBus = options.eventBus || null;
    this._nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this._localConfigPath = options.localConfigPath !== undefined ? options.localConfigPath : DEFAULT_LOCAL_CONFIG_PATH;
    this._envOverrides = options.envOverrides || null;
    this.pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs)) ? Number(options.pollIntervalMs) : 30000;
    this.timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : 5000;
    this._pollTimer = null;
    this._refreshPromise = null;
    this._pendingStates = new Map();
    this._cinemaSnapshot = null;
    this._lastAutoNightDate = null;

    this.config = {
      clientId: '',
      clientSecret: '',
      redirectUri: DEFAULT_REDIRECT_URI,
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
      pat: '',
      tvDeviceId: '',
      soundbarDeviceId: '',
      preferences: { ...DEFAULT_PREFERENCES }
    };

    this.discoveredDevices = [];

    this.state = {
      configured: false,
      connected: false,
      authMode: 'none',
      patWarning: false,
      lastError: null,
      lastDiscoveryAt: null,
      tv: this._emptyTvState(),
      soundbar: this._emptySoundbarState()
    };

    this._applyEnvDefaults();
  }

  _emptyTvState() {
    return {
      configured: false,
      deviceId: null,
      name: 'Samsung TV',
      modelName: null,
      online: false,
      isOn: false,
      volumePct: null,
      muted: false,
      pictureMode: null,
      supportedPictureModes: [],
      pictureModeWritable: true,
      inputSource: null,
      supportedInputSources: [],
      soundMode: null,
      hdrFormat: null,
      capabilities: [],
      lastUpdatedAt: null
    };
  }

  _emptySoundbarState() {
    return {
      configured: false,
      deviceId: null,
      name: 'Samsung Soundbar HW-QS750F',
      modelName: 'HW-QS750F',
      online: false,
      isOn: false,
      volumePct: null,
      muted: false,
      soundMode: null,
      supportedSoundModes: ['standard', 'surround', 'game', 'adaptive sound'],
      inputSource: null,
      supportedInputSources: [],
      nightMode: null,
      voiceEnhancement: null,
      wooferLevel: null,
      capabilities: [],
      lastUpdatedAt: null
    };
  }

  get db() {
    return this._db || defaultDb;
  }

  get eventBus() {
    if (this._eventBus) return this._eventBus;
    try {
      return require('./event-bus');
    } catch (_) {
      return null;
    }
  }

  _env(key, fallback = '') {
    if (this._envOverrides && this._envOverrides[key] !== undefined) {
      return String(this._envOverrides[key] || '').trim();
    }
    return String(process.env[key] || fallback).trim();
  }

  _applyEnvDefaults() {
    const cid = this._env('SMARTTHINGS_CLIENT_ID');
    const csec = this._env('SMARTTHINGS_CLIENT_SECRET');
    const ruri = this._env('SMARTTHINGS_REDIRECT_URI');
    const pat = this._env('SMARTTHINGS_TOKEN');
    const tvId = this._env('SMARTTHINGS_TV_DEVICE_ID');
    const sbId = this._env('SMARTTHINGS_SOUNDBAR_DEVICE_ID');

    if (cid && !this.config.clientId) this.config.clientId = cid;
    if (csec && !this.config.clientSecret) this.config.clientSecret = csec;
    if (ruri) this.config.redirectUri = ruri;
    if (pat && !this.config.pat) this.config.pat = pat;
    if (tvId && !this.config.tvDeviceId) this.config.tvDeviceId = tvId;
    if (sbId && !this.config.soundbarDeviceId) this.config.soundbarDeviceId = sbId;
    this._syncAuthMeta();
  }

  _secretsList() {
    return [
      this.config.accessToken,
      this.config.refreshToken,
      this.config.clientSecret,
      this.config.pat
    ].filter(Boolean);
  }

  _getAuthMode() {
    if (this.config.refreshToken || this.config.accessToken) return 'oauth2';
    if (this.config.pat) return 'pat';
    return 'none';
  }

  _syncAuthMeta() {
    const mode = this._getAuthMode();
    this.state.authMode = mode;
    this.state.patWarning = mode === 'pat';
    this.state.configured = mode !== 'none' || Boolean(this.config.clientId && this.config.clientSecret);
    this.state.tv.configured = Boolean(this.config.tvDeviceId && mode !== 'none');
    this.state.soundbar.configured = Boolean(this.config.soundbarDeviceId && mode !== 'none');
  }

  async loadConfig() {
    try {
      const dbRef = this.db;
      if (dbRef && typeof dbRef.getSetting === 'function') {
        const saved = await dbRef.getSetting(CONFIG_KEY);
        if (saved && typeof saved === 'object') {
          this._hydrateConfigObject(saved, dbRef);
        }
      }
    } catch (_) {}

    if (this._localConfigPath && fs.existsSync(this._localConfigPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this._localConfigPath, 'utf8'));
        if (raw && typeof raw === 'object') {
          this._hydrateConfigObject(raw, null, true);
        }
      } catch (_) {}
    }

    this._applyEnvDefaults();
    this._syncAuthMeta();
  }

  _hydrateConfigObject(obj, dbRef = null, onlyIfEmpty = false) {
    const dec = (val) => {
      if (!val) return '';
      if (dbRef && typeof dbRef.decryptSecret === 'function') {
        try { return dbRef.decryptSecret(val) || ''; } catch (_) { return ''; }
      }
      return String(val);
    };

    const assignStr = (targetKey, val) => {
      if (!val) return;
      if (!onlyIfEmpty || !this.config[targetKey]) this.config[targetKey] = String(val).trim();
    };

    assignStr('clientId', obj.clientId);
    assignStr('clientSecret', obj.clientSecretEnc ? dec(obj.clientSecretEnc) : obj.clientSecret);
    assignStr('redirectUri', obj.redirectUri);
    assignStr('accessToken', obj.accessTokenEnc ? dec(obj.accessTokenEnc) : obj.accessToken);
    assignStr('refreshToken', obj.refreshTokenEnc ? dec(obj.refreshTokenEnc) : obj.refreshToken);
    assignStr('pat', obj.patEnc ? dec(obj.patEnc) : obj.pat);
    assignStr('tvDeviceId', obj.tvDeviceId);
    assignStr('soundbarDeviceId', obj.soundbarDeviceId);

    if (Number.isFinite(Number(obj.expiresAt)) && (!onlyIfEmpty || !this.config.expiresAt)) {
      this.config.expiresAt = Number(obj.expiresAt);
    }
    if (obj.preferences && typeof obj.preferences === 'object') {
      this.config.preferences = { ...DEFAULT_PREFERENCES, ...this.config.preferences, ...obj.preferences };
    }
    if (Array.isArray(obj.discoveredDevices) && this.discoveredDevices.length === 0) {
      this.discoveredDevices = obj.discoveredDevices;
    }
  }

  async persistConfig() {
    const dbRef = this.db;
    const enc = (val) => {
      if (!val) return '';
      if (dbRef && typeof dbRef.encryptSecret === 'function') {
        return dbRef.encryptSecret(val);
      }
      return val;
    };

    const dbPayload = {
      clientId: this.config.clientId || '',
      clientSecretEnc: this.config.clientSecret ? enc(this.config.clientSecret) : '',
      redirectUri: this.config.redirectUri || DEFAULT_REDIRECT_URI,
      accessTokenEnc: this.config.accessToken ? enc(this.config.accessToken) : '',
      refreshTokenEnc: this.config.refreshToken ? enc(this.config.refreshToken) : '',
      expiresAt: this.config.expiresAt || 0,
      patEnc: this.config.pat ? enc(this.config.pat) : '',
      tvDeviceId: this.config.tvDeviceId || '',
      soundbarDeviceId: this.config.soundbarDeviceId || '',
      preferences: { ...this.config.preferences },
      discoveredDevices: this.discoveredDevices,
      updatedAt: new Date(this._nowFn()).toISOString()
    };

    if (dbRef && typeof dbRef.saveSetting === 'function') {
      await dbRef.saveSetting(CONFIG_KEY, dbPayload, false).catch(() => {});
    }

    if (this._localConfigPath) {
      try {
        fs.writeFileSync(this._localConfigPath, JSON.stringify({
          clientId: this.config.clientId || '',
          clientSecret: this.config.clientSecret || '',
          redirectUri: this.config.redirectUri || DEFAULT_REDIRECT_URI,
          accessToken: this.config.accessToken || '',
          refreshToken: this.config.refreshToken || '',
          expiresAt: this.config.expiresAt || 0,
          pat: this.config.pat || '',
          tvDeviceId: this.config.tvDeviceId || '',
          soundbarDeviceId: this.config.soundbarDeviceId || '',
          preferences: { ...this.config.preferences },
          discoveredDevices: this.discoveredDevices
        }, null, 2), 'utf8');
      } catch (_) {}
    }
  }

  async saveConfig(patch = {}) {
    if (typeof patch.clientId === 'string') this.config.clientId = patch.clientId.trim();
    if (typeof patch.clientSecret === 'string' && patch.clientSecret.trim()) {
      this.config.clientSecret = patch.clientSecret.trim();
    }
    if (typeof patch.redirectUri === 'string' && patch.redirectUri.trim()) {
      this.config.redirectUri = patch.redirectUri.trim();
    }
    if (typeof patch.pat === 'string') this.config.pat = patch.pat.trim();
    if (typeof patch.tvDeviceId === 'string') this.config.tvDeviceId = patch.tvDeviceId.trim();
    if (typeof patch.soundbarDeviceId === 'string') this.config.soundbarDeviceId = patch.soundbarDeviceId.trim();
    if (patch.clearOAuth === true) {
      this.config.accessToken = '';
      this.config.refreshToken = '';
      this.config.expiresAt = 0;
    }

    if (patch.preferences && typeof patch.preferences === 'object') {
      this.updatePreferences(patch.preferences);
    } else {
      this.updatePreferences(patch);
    }

    this._syncAuthMeta();
    await this.persistConfig();

    if (this._getAuthMode() !== 'none') {
      await this.discoverDevices().catch(() => {});
      await this.refreshState().catch(() => {});
    }
    return this.getPublicStatus();
  }

  updatePreferences(patch = {}) {
    const p = this.config.preferences;
    if (typeof patch.cinemaSoundMode === 'string' && patch.cinemaSoundMode.trim()) {
      p.cinemaSoundMode = patch.cinemaSoundMode.trim().toLowerCase();
    }
    if (patch.cinemaVolumePct !== undefined) {
      p.cinemaVolumePct = patch.cinemaVolumePct === null || patch.cinemaVolumePct === ''
        ? null
        : clampInt(patch.cinemaVolumePct, 0, 100);
    }
    if (typeof patch.cinemaPictureMode === 'string' && patch.cinemaPictureMode.trim()) {
      p.cinemaPictureMode = patch.cinemaPictureMode.trim();
    }
    if (typeof patch.standardPictureMode === 'string' && patch.standardPictureMode.trim()) {
      p.standardPictureMode = patch.standardPictureMode.trim();
    }
    if (typeof patch.autoNightModeEnabled === 'boolean') {
      p.autoNightModeEnabled = patch.autoNightModeEnabled;
    }
    if (typeof patch.autoNightStartHour === 'string' && /^\d{1,2}:\d{2}$/.test(patch.autoNightStartHour.trim())) {
      p.autoNightStartHour = patch.autoNightStartHour.trim();
    }
  }

  _httpRequest(method, urlOrPath, { headers = {}, body = null } = {}) {
    const fullUrl = urlOrPath.startsWith('http') ? urlOrPath : `${SMARTTHINGS_API_BASE}${urlOrPath}`;
    if (this._requestFn) {
      return this._requestFn(method, fullUrl, { headers, body, timeoutMs: this.timeoutMs });
    }

    return new Promise((resolve, reject) => {
      const parsed = new URL(fullUrl);
      const isForm = typeof body === 'string';
      const payload = body == null ? null : (isForm ? body : JSON.stringify(body));

      const req = https.request({
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        timeout: this.timeoutMs,
        headers: {
          Accept: 'application/json',
          ...headers,
          ...(payload !== null ? {
            'Content-Type': headers['Content-Type'] || (isForm ? 'application/x-www-form-urlencoded' : 'application/json'),
            'Content-Length': Buffer.byteLength(payload)
          } : {})
        }
      }, (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          let data = {};
          if (raw.trim()) {
            try {
              data = JSON.parse(raw);
            } catch (_) {
              data = { raw };
            }
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const err = new Error(data?.error_description || data?.error?.message || `HTTP ${res.statusCode}`);
            err.statusCode = res.statusCode;
            err.responseBody = data;
            return reject(err);
          }
          return resolve(data);
        });
      });

      req.on('timeout', () => req.destroy(new Error(`Timeout SmartThings (${this.timeoutMs}ms)`)));
      req.on('error', (err) => reject(err));
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  _prunePendingStates() {
    const now = this._nowFn();
    for (const [k, ts] of this._pendingStates.entries()) {
      if (now - ts > STATE_TTL_MS) this._pendingStates.delete(k);
    }
  }

  getOAuthUrl(reqBaseUrl = '') {
    if (!this.config.clientId) {
      throw new Error('SMARTTHINGS_CLIENT_ID non configurato');
    }
    this._prunePendingStates();
    const state = crypto.randomBytes(16).toString('hex');
    this._pendingStates.set(state, this._nowFn());

    const redirectUri = this.config.redirectUri || (reqBaseUrl ? `${reqBaseUrl}/api/smartthings/oauth/callback` : DEFAULT_REDIRECT_URI);
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: OAUTH_SCOPES,
      state
    });
    return `${SMARTTHINGS_API_BASE}/oauth/authorize?${params.toString()}`;
  }

  async exchangeOAuthCode(code, state, redirectUriOverride = null) {
    if (!code) throw new Error('Codice autorizzazione OAuth2 mancante');
    this._prunePendingStates();
    if (!state || !this._pendingStates.has(state)) {
      throw new Error('Parametro state OAuth2 non valido o scaduto');
    }
    this._pendingStates.delete(state);

    if (!this.config.clientId || !this.config.clientSecret) {
      throw new Error('Credenziali client SmartThings OAuth2 mancanti');
    }

    const redirectUri = redirectUriOverride || this.config.redirectUri || DEFAULT_REDIRECT_URI;
    const basicAuth = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64');
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: String(code),
      redirect_uri: redirectUri
    }).toString();

    const tokenRes = await this._httpRequest('POST', '/oauth/token', {
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: form
    });

    const expiresInSec = Number(tokenRes?.expires_in || 86400);
    this.config.accessToken = String(tokenRes.access_token || '');
    this.config.refreshToken = String(tokenRes.refresh_token || this.config.refreshToken || '');
    this.config.expiresAt = this._nowFn() + expiresInSec * 1000;
    this.state.lastError = null;
    this._syncAuthMeta();
    await this.persistConfig();

    await this.discoverDevices().catch(() => {});
    await this.refreshState().catch(() => {});

    return {
      success: true,
      authMode: this.state.authMode,
      expiresAt: this.config.expiresAt,
      tvDeviceId: this.config.tvDeviceId || null,
      soundbarDeviceId: this.config.soundbarDeviceId || null
    };
  }

  async _refreshOAuthTokenSingleFlight() {
    if (this._refreshPromise) {
      return this._refreshPromise;
    }

    this._refreshPromise = (async () => {
      if (!this.config.refreshToken) {
        throw new Error('Refresh token SmartThings assente');
      }
      if (!this.config.clientId || !this.config.clientSecret) {
        throw new Error('Client ID / Secret SmartThings mancanti per refresh OAuth2');
      }

      const basicAuth = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64');
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.config.refreshToken
      }).toString();

      const tokenRes = await this._httpRequest('POST', '/oauth/token', {
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: form
      });

      const expiresInSec = Number(tokenRes?.expires_in || 86400);
      this.config.accessToken = String(tokenRes.access_token || '');
      if (tokenRes.refresh_token) {
        this.config.refreshToken = String(tokenRes.refresh_token);
      }
      this.config.expiresAt = this._nowFn() + expiresInSec * 1000;
      this.state.lastError = null;
      this._syncAuthMeta();
      await this.persistConfig();
      return this.config.accessToken;
    })();

    try {
      return await this._refreshPromise;
    } finally {
      this._refreshPromise = null;
    }
  }

  async _ensureValidToken(forceRefresh = false) {
    const mode = this._getAuthMode();
    if (mode === 'none') {
      const err = new Error('SmartThings non configurato');
      err.statusCode = 503;
      throw err;
    }
    if (mode === 'pat') {
      return this.config.pat;
    }

    const now = this._nowFn();
    const needsRefresh = forceRefresh ||
      !this.config.accessToken ||
      !this.config.expiresAt ||
      (this.config.expiresAt - now <= REFRESH_MARGIN_MS);

    if (needsRefresh && this.config.refreshToken) {
      return this._refreshOAuthTokenSingleFlight();
    }
    return this.config.accessToken;
  }

  async apiRequest(method, apiPath, body = null) {
    let token = await this._ensureValidToken(false);
    try {
      return await this._httpRequest(method, apiPath, {
        headers: { Authorization: `Bearer ${token}` },
        body
      });
    } catch (err) {
      if (Number(err?.statusCode) === 401 && this._getAuthMode() === 'oauth2' && this.config.refreshToken) {
        token = await this._ensureValidToken(true);
        return this._httpRequest(method, apiPath, {
          headers: { Authorization: `Bearer ${token}` },
          body
        });
      }
      throw err;
    }
  }

  async discoverDevices() {
    const res = await this.apiRequest('GET', '/v1/devices');
    const items = Array.isArray(res?.items) ? res.items : [];

    const mapped = items.map((d) => ({
      deviceId: d.deviceId,
      name: d.label || d.name || 'Dispositivo Samsung',
      rawName: d.name || '',
      modelNumber: d.ocf?.modelNumber || null,
      manufacturer: d.manufacturerName || d.ocf?.manufacturerName || null,
      categories: extractCategories(d),
      capabilities: parseCapabilities(d)
    }));

    this.discoveredDevices = mapped;
    this.state.lastDiscoveryAt = new Date(this._nowFn()).toISOString();

    if (!this.config.soundbarDeviceId) {
      const sb = mapped.find((d) =>
        /soundbar|qs750|hw-q|q-series/i.test(`${d.name} ${d.rawName} ${d.modelNumber || ''}`) ||
        d.categories.some((c) => /soundbar|networkaudio/i.test(c))
      );
      if (sb) this.config.soundbarDeviceId = sb.deviceId;
    }

    if (!this.config.tvDeviceId) {
      const tv = mapped.find((d) =>
        d.deviceId !== this.config.soundbarDeviceId && (
          d.categories.some((c) => /^television$/i.test(c)) ||
          d.capabilities.includes('samsungvd.pictureMode') ||
          d.capabilities.includes('custom.picturemode') ||
          d.capabilities.includes('tvChannel')
        )
      );
      if (tv) this.config.tvDeviceId = tv.deviceId;
    }

    const sbDev = mapped.find((d) => d.deviceId === this.config.soundbarDeviceId);
    if (sbDev) {
      this.state.soundbar.deviceId = sbDev.deviceId;
      this.state.soundbar.name = sbDev.name;
      this.state.soundbar.modelName = sbDev.modelNumber || this.state.soundbar.modelName;
      this.state.soundbar.capabilities = sbDev.capabilities;
    }

    const tvDev = mapped.find((d) => d.deviceId === this.config.tvDeviceId);
    if (tvDev) {
      this.state.tv.deviceId = tvDev.deviceId;
      this.state.tv.name = tvDev.name;
      this.state.tv.modelName = tvDev.modelNumber || this.state.tv.modelName;
      this.state.tv.capabilities = tvDev.capabilities;
    }

    this._syncAuthMeta();
    await this.persistConfig();
    return {
      devices: mapped,
      tvDeviceId: this.config.tvDeviceId || null,
      soundbarDeviceId: this.config.soundbarDeviceId || null
    };
  }

  _normalizeTvStatus(statusData = {}) {
    const main = statusData?.components?.main || {};
    const prev = this.state.tv;
    const swVal = main.switch?.switch?.value;
    const isOn = swVal !== undefined ? String(swVal).toLowerCase() === 'on' : prev.isOn;

    const picCap = main['custom.picturemode'] || main['samsungvd.pictureMode'] || {};
    const pictureMode = picCap.pictureMode?.value ?? prev.pictureMode;
    const supportedPictureModes = Array.isArray(picCap.supportedPictureModes?.value)
      ? picCap.supportedPictureModes.value
      : (Array.isArray(picCap.supportedPictureModesMap?.value)
        ? picCap.supportedPictureModesMap.value.map((x) => x.name || x.id).filter(Boolean)
        : prev.supportedPictureModes);

    const inputCap = main['samsungvd.mediaInputSource'] || main.mediaInputSource || {};
    const inputSource = inputCap.inputSource?.value ?? prev.inputSource;
    const supportedInputSources = Array.isArray(inputCap.supportedInputSources?.value)
      ? inputCap.supportedInputSources.value
      : (Array.isArray(inputCap.supportedInputSourcesMap?.value)
        ? inputCap.supportedInputSourcesMap.value.map((x) => x.id || x.name).filter(Boolean)
        : prev.supportedInputSources);

    const volVal = main.audioVolume?.volume?.value;
    const volumePct = Number.isFinite(Number(volVal)) ? clampInt(volVal, 0, 100) : prev.volumePct;
    const muteVal = main.audioMute?.mute?.value;
    const muted = muteVal !== undefined ? String(muteVal).toLowerCase() === 'muted' : prev.muted;

    return {
      ...prev,
      configured: Boolean(this.config.tvDeviceId),
      deviceId: this.config.tvDeviceId,
      online: true,
      isOn,
      volumePct,
      muted,
      pictureMode: pictureMode || null,
      supportedPictureModes: supportedPictureModes || [],
      inputSource: inputSource || null,
      supportedInputSources: supportedInputSources || [],
      soundMode: main['custom.soundmode']?.soundMode?.value || prev.soundMode,
      lastUpdatedAt: new Date(this._nowFn()).toISOString()
    };
  }

  _normalizeSoundbarStatus(statusData = {}) {
    const main = statusData?.components?.main || {};
    const prev = this.state.soundbar;
    const swVal = main.switch?.switch?.value;
    const isOn = swVal !== undefined ? String(swVal).toLowerCase() === 'on' : prev.isOn;

    const volVal = main.audioVolume?.volume?.value;
    const volumePct = Number.isFinite(Number(volVal)) ? clampInt(volVal, 0, 100) : prev.volumePct;
    const muteVal = main.audioMute?.mute?.value;
    const muted = muteVal !== undefined ? String(muteVal).toLowerCase() === 'muted' : prev.muted;

    const execPayload = main.execute?.data?.value?.payload || {};
    const smCap = main['samsungvd.audioSoundMode'] || main['custom.soundmode'] || main['samsungce.soundMode'] || {};
    const rawSoundMode =
      smCap.soundMode?.value ??
      execPayload['x.com.samsung.networkaudio.soundmode'] ??
      prev.soundMode;
    const supportedSoundModes = Array.isArray(smCap.supportedSoundModes?.value) && smCap.supportedSoundModes.value.length > 0
      ? smCap.supportedSoundModes.value
      : prev.supportedSoundModes;

    const inCap = main['samsungvd.audioInputSource'] || main.mediaInputSource || {};
    const inputSource = inCap.inputSource?.value ?? main['samsungvd.soundFrom']?.detailName?.value ?? prev.inputSource;
    const soundFrom = main['samsungvd.soundFrom']?.detailName?.value ?? prev.soundFrom ?? null;
    const supportedInputSources = Array.isArray(inCap.supportedInputSources?.value)
      ? inCap.supportedInputSources.value
      : prev.supportedInputSources;

    const rawNight = execPayload['x.com.samsung.networkaudio.nightmode'];
    const rawVoice = execPayload['x.com.samsung.networkaudio.voiceamplifier'];
    const rawWoofer = execPayload['x.com.samsung.networkaudio.woofer'];

    return {
      ...prev,
      configured: Boolean(this.config.soundbarDeviceId),
      deviceId: this.config.soundbarDeviceId,
      online: true,
      isOn,
      volumePct,
      muted,
      soundMode: rawSoundMode ? String(rawSoundMode).toLowerCase() : null,
      supportedSoundModes,
      inputSource: inputSource || null,
      soundFrom,
      supportedInputSources: supportedInputSources || [],
      nightMode: rawNight !== undefined ? Boolean(Number(rawNight)) : prev.nightMode,
      voiceEnhancement: rawVoice !== undefined ? Boolean(Number(rawVoice)) : prev.voiceEnhancement,
      wooferLevel: rawWoofer !== undefined && Number.isFinite(Number(rawWoofer)) ? Number(rawWoofer) : prev.wooferLevel,
      lastUpdatedAt: new Date(this._nowFn()).toISOString()
    };
  }

  _hasTvChanged(prev, next) {
    return (
      prev.online !== next.online ||
      prev.isOn !== next.isOn ||
      prev.pictureMode !== next.pictureMode ||
      prev.inputSource !== next.inputSource ||
      prev.volumePct !== next.volumePct ||
      prev.muted !== next.muted
    );
  }

  _hasSoundbarChanged(prev, next) {
    return (
      prev.online !== next.online ||
      prev.isOn !== next.isOn ||
      prev.soundMode !== next.soundMode ||
      prev.inputSource !== next.inputSource ||
      prev.nightMode !== next.nightMode ||
      prev.voiceEnhancement !== next.voiceEnhancement ||
      prev.wooferLevel !== next.wooferLevel ||
      prev.volumePct !== next.volumePct ||
      prev.muted !== next.muted
    );
  }

  async init() {
    this.stop();
    await this.loadConfig();
    if (this._getAuthMode() !== 'none') {
      if (!this.config.tvDeviceId || !this.config.soundbarDeviceId) {
        this.discoverDevices().catch(() => {});
      }
      this.refreshState().catch(() => {});
    }
    if (this.pollIntervalMs > 0) {
      this._pollTimer = setInterval(() => {
        this.refreshState().catch(() => {});
      }, this.pollIntervalMs);
      if (typeof this._pollTimer.unref === 'function') this._pollTimer.unref();
    }
  }

  stop() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  async refreshState() {
    this._syncAuthMeta();
    if (this._getAuthMode() === 'none') {
      this.state.connected = false;
      this.state.tv.online = false;
      this.state.soundbar.online = false;
      return this.getPublicStatus();
    }

    if (!this.config.tvDeviceId && !this.config.soundbarDeviceId) {
      await this.discoverDevices().catch(() => {});
    }

    const prevTv = { ...this.state.tv };
    const prevSb = { ...this.state.soundbar };

    const jobs = [];
    if (this.config.tvDeviceId) {
      jobs.push(
        this.apiRequest('GET', `/v1/devices/${this.config.tvDeviceId}/status`)
          .then((res) => ({ kind: 'tv', ok: true, res }))
          .catch((err) => ({ kind: 'tv', ok: false, err }))
      );
    }
    if (this.config.soundbarDeviceId) {
      jobs.push(
        this.apiRequest('GET', `/v1/devices/${this.config.soundbarDeviceId}/status`)
          .then((res) => ({ kind: 'soundbar', ok: true, res }))
          .catch((err) => ({ kind: 'soundbar', ok: false, err }))
      );
    }

    const results = await Promise.all(jobs);
    let anyOk = false;
    let firstErr = null;

    for (const r of results) {
      if (r.kind === 'tv') {
        if (r.ok) {
          anyOk = true;
          this.state.tv = this._normalizeTvStatus(r.res);
          if (this._hasTvChanged(prevTv, this.state.tv)) {
            this.eventBus?.publish?.('smartthings:tv_state_changed', this.getTvState());
          }
        } else {
          firstErr = firstErr || r.err;
          this.state.tv = { ...this.state.tv, online: false, lastUpdatedAt: new Date(this._nowFn()).toISOString() };
          if (prevTv.online) {
            this.eventBus?.publish?.('smartthings:tv_state_changed', this.getTvState());
          }
        }
      } else if (r.kind === 'soundbar') {
        if (r.ok) {
          anyOk = true;
          this.state.soundbar = this._normalizeSoundbarStatus(r.res);
          if (this._hasSoundbarChanged(prevSb, this.state.soundbar)) {
            this.eventBus?.publish?.('smartthings:soundbar_state_changed', this.getSoundbarState());
          }
        } else {
          firstErr = firstErr || r.err;
          this.state.soundbar = { ...this.state.soundbar, online: false, lastUpdatedAt: new Date(this._nowFn()).toISOString() };
          if (prevSb.online) {
            this.eventBus?.publish?.('smartthings:soundbar_state_changed', this.getSoundbarState());
          }
        }
      }
    }

    this.state.connected = anyOk || results.length === 0;
    this.state.lastError = firstErr && !anyOk ? sanitizeError(firstErr, this._secretsList()) : null;

    if (anyOk) {
      await this.checkEveningNightModeTick().catch(() => {});
    }

    return this.getPublicStatus();
  }

  getTvState() {
    return {
      ...this.state.tv,
      supportedPictureModes: [...(this.state.tv.supportedPictureModes || [])],
      supportedInputSources: [...(this.state.tv.supportedInputSources || [])],
      capabilities: [...(this.state.tv.capabilities || [])]
    };
  }

  getSoundbarState() {
    return {
      ...this.state.soundbar,
      supportedSoundModes: [...(this.state.soundbar.supportedSoundModes || [])],
      supportedInputSources: [...(this.state.soundbar.supportedInputSources || [])],
      capabilities: [...(this.state.soundbar.capabilities || [])]
    };
  }

  getPublicStatus() {
    this._syncAuthMeta();
    return {
      configured: this.state.configured,
      connected: this.state.connected,
      authMode: this.state.authMode,
      patWarning: this.state.patWarning,
      hasClientId: Boolean(this.config.clientId),
      hasClientSecret: Boolean(this.config.clientSecret),
      hasOAuthTokens: Boolean(this.config.refreshToken || this.config.accessToken),
      hasPat: Boolean(this.config.pat),
      redirectUri: this.config.redirectUri || DEFAULT_REDIRECT_URI,
      tokenExpiresAt: this.config.expiresAt || null,
      tvDeviceId: this.config.tvDeviceId || null,
      soundbarDeviceId: this.config.soundbarDeviceId || null,
      lastDiscoveryAt: this.state.lastDiscoveryAt,
      lastError: this.state.lastError,
      preferences: { ...this.config.preferences },
      discoveredDevices: this.discoveredDevices.map((d) => ({ ...d })),
      tv: this.getTvState(),
      soundbar: this.getSoundbarState()
    };
  }

  async _sendCommands(deviceId, commands) {
    if (!deviceId) {
      const err = new Error('Dispositivo SmartThings non configurato');
      err.statusCode = 503;
      throw err;
    }
    if (!Array.isArray(commands) || commands.length === 0) return { results: [] };
    try {
      return await this.apiRequest('POST', `/v1/devices/${deviceId}/commands`, { commands });
    } catch (err) {
      const wrapped = new Error(sanitizeError(err, this._secretsList()));
      wrapped.statusCode = Number(err?.statusCode) || 503;
      throw wrapped;
    }
  }

  _buildSoundModeCommand(requestedMode) {
    const caps = this.state.soundbar.capabilities || [];
    const matched = resolveMatchedOption(requestedMode, this.state.soundbar.supportedSoundModes) || String(requestedMode).trim().toLowerCase();
    if (caps.includes('samsungvd.audioSoundMode')) {
      return { component: 'main', capability: 'samsungvd.audioSoundMode', command: 'setSoundMode', arguments: [matched] };
    }
    if (caps.includes('custom.soundmode')) {
      return { component: 'main', capability: 'custom.soundmode', command: 'setSoundMode', arguments: [matched] };
    }
    if (caps.includes('samsungce.soundMode')) {
      return { component: 'main', capability: 'samsungce.soundMode', command: 'setSoundMode', arguments: [matched] };
    }
    return {
      component: 'main',
      capability: 'execute',
      command: 'execute',
      arguments: ['/sec/networkaudio/soundmode', { 'x.com.samsung.networkaudio.soundmode': matched }]
    };
  }

  _buildSoundbarInputCommand(requestedInput) {
    const caps = this.state.soundbar.capabilities || [];
    const matched = resolveMatchedOption(requestedInput, this.state.soundbar.supportedInputSources) || String(requestedInput).trim();
    if (caps.includes('samsungvd.audioInputSource')) {
      return { component: 'main', capability: 'samsungvd.audioInputSource', command: 'setInputSource', arguments: [matched] };
    }
    if (caps.includes('mediaInputSource')) {
      return { component: 'main', capability: 'mediaInputSource', command: 'setInputSource', arguments: [matched] };
    }
    return { component: 'main', capability: 'samsungvd.audioInputSource', command: 'setInputSource', arguments: [matched] };
  }

  async controlSoundbar(params = {}) {
    if (params.profile) {
      if (params.profile === 'cinema') return this.applySoundbarCinemaProfile();
      if (params.profile === 'night') return this.applyNightDialogueProfile({ enable: true });
      if (params.profile === 'standard') {
        return this.controlSoundbar({ soundMode: 'standard', nightMode: false, voiceEnhancement: false });
      }
    }

    if (!this.config.soundbarDeviceId || this._getAuthMode() === 'none') {
      const err = new Error('Soundbar SmartThings non configurata');
      err.statusCode = 503;
      throw err;
    }

    const commands = [];
    const prev = { ...this.state.soundbar };
    const next = { ...this.state.soundbar };

    if (typeof params.power === 'boolean') {
      commands.push({ component: 'main', capability: 'switch', command: params.power ? 'on' : 'off' });
      next.isOn = params.power;
    }
    if (params.volumePct !== undefined) {
      const vol = clampInt(params.volumePct, 0, 100);
      if (vol === null) {
        const err = new Error(`Volume non valido (0..100): ${params.volumePct}`);
        err.statusCode = 400;
        throw err;
      }
      commands.push({ component: 'main', capability: 'audioVolume', command: 'setVolume', arguments: [vol] });
      next.volumePct = vol;
    }
    if (typeof params.muted === 'boolean') {
      commands.push({ component: 'main', capability: 'audioMute', command: params.muted ? 'mute' : 'unmute' });
      next.muted = params.muted;
    }
    if (typeof params.soundMode === 'string' && params.soundMode.trim()) {
      const cmd = this._buildSoundModeCommand(params.soundMode);
      commands.push(cmd);
      next.soundMode = String(cmd.arguments[0]?.['x.com.samsung.networkaudio.soundmode'] || cmd.arguments[0]).toLowerCase();
    }
    if (typeof params.inputSource === 'string' && params.inputSource.trim()) {
      const cmd = this._buildSoundbarInputCommand(params.inputSource);
      commands.push(cmd);
      next.inputSource = String(cmd.arguments[0]);
    }
    if (typeof params.nightMode === 'boolean') {
      commands.push({
        component: 'main',
        capability: 'execute',
        command: 'execute',
        arguments: ['/sec/networkaudio/advancedaudio', { 'x.com.samsung.networkaudio.nightmode': params.nightMode ? 1 : 0 }]
      });
      next.nightMode = params.nightMode;
    }
    if (typeof params.voiceEnhancement === 'boolean') {
      commands.push({
        component: 'main',
        capability: 'execute',
        command: 'execute',
        arguments: ['/sec/networkaudio/advancedaudio', { 'x.com.samsung.networkaudio.voiceamplifier': params.voiceEnhancement ? 1 : 0 }]
      });
      next.voiceEnhancement = params.voiceEnhancement;
    }
    if (params.wooferLevel !== undefined && params.wooferLevel !== null) {
      const wl = clampInt(params.wooferLevel, -12, 6);
      if (wl === null) {
        const err = new Error(`Woofer level non valido (-12..6): ${params.wooferLevel}`);
        err.statusCode = 400;
        throw err;
      }
      commands.push({
        component: 'main',
        capability: 'execute',
        command: 'execute',
        arguments: ['/sec/networkaudio/woofer', { 'x.com.samsung.networkaudio.woofer': wl }]
      });
      next.wooferLevel = wl;
    }

    if (commands.length === 0) {
      const err = new Error('Nessun parametro valido per Soundbar SmartThings');
      err.statusCode = 400;
      throw err;
    }

    await this._sendCommands(this.config.soundbarDeviceId, commands);
    next.online = true;
    next.lastUpdatedAt = new Date(this._nowFn()).toISOString();
    this.state.soundbar = next;
    this.state.connected = true;

    if (this._hasSoundbarChanged(prev, next)) {
      this.eventBus?.publish?.('smartthings:soundbar_state_changed', this.getSoundbarState());
    }
    return { success: true, state: this.getSoundbarState() };
  }

  async controlTv(params = {}) {
    if (!this.config.tvDeviceId || this._getAuthMode() === 'none') {
      const err = new Error('Samsung TV SmartThings non configurata');
      err.statusCode = 503;
      throw err;
    }

    const commands = [];
    const prev = { ...this.state.tv };
    const next = { ...this.state.tv };
    const warnings = [];

    if (typeof params.power === 'boolean') {
      commands.push({ component: 'main', capability: 'switch', command: params.power ? 'on' : 'off' });
      next.isOn = params.power;
    }
    if (params.volumePct !== undefined) {
      const vol = clampInt(params.volumePct, 0, 100);
      if (vol === null) {
        const err = new Error(`Volume TV non valido (0..100): ${params.volumePct}`);
        err.statusCode = 400;
        throw err;
      }
      commands.push({ component: 'main', capability: 'audioVolume', command: 'setVolume', arguments: [vol] });
      next.volumePct = vol;
    }
    if (typeof params.muted === 'boolean') {
      commands.push({ component: 'main', capability: 'audioMute', command: params.muted ? 'mute' : 'unmute' });
      next.muted = params.muted;
    }
    if (typeof params.inputSource === 'string' && params.inputSource.trim()) {
      const caps = this.state.tv.capabilities || [];
      const capName = caps.includes('samsungvd.mediaInputSource')
        ? 'samsungvd.mediaInputSource'
        : (caps.includes('mediaInputSource') ? 'mediaInputSource' : 'samsungvd.mediaInputSource');
      const matchedIn = resolveMatchedOption(params.inputSource, this.state.tv.supportedInputSources) || params.inputSource.trim();
      commands.push({ component: 'main', capability: capName, command: 'setInputSource', arguments: [matchedIn] });
      next.inputSource = matchedIn;
    }

    let pictureCommand = null;
    if (typeof params.pictureMode === 'string' && params.pictureMode.trim()) {
      const caps = this.state.tv.capabilities || [];
      const capName = caps.includes('custom.picturemode')
        ? 'custom.picturemode'
        : (caps.includes('samsungvd.pictureMode') ? 'samsungvd.pictureMode' : 'custom.picturemode');
      const supported = this.state.tv.supportedPictureModes || [];
      let targetPic = resolveMatchedOption(params.pictureMode, supported);
      if (!targetPic && /filmmaker/i.test(params.pictureMode)) {
        targetPic = resolveMatchedOption('Movie', supported) || resolveMatchedOption('Film', supported);
      }
      targetPic = targetPic || params.pictureMode.trim();
      pictureCommand = { component: 'main', capability: capName, command: 'setPictureMode', arguments: [targetPic] };
    }

    if (commands.length === 0 && !pictureCommand) {
      const err = new Error('Nessun parametro valido per Samsung TV');
      err.statusCode = 400;
      throw err;
    }

    if (commands.length > 0) {
      await this._sendCommands(this.config.tvDeviceId, commands);
    }

    if (pictureCommand) {
      try {
        await this._sendCommands(this.config.tvDeviceId, [pictureCommand]);
        next.pictureMode = String(pictureCommand.arguments[0]);
        next.pictureModeWritable = true;
      } catch (err) {
        const sc = Number(err?.statusCode);
        if ([400, 403, 422].includes(sc)) {
          next.pictureModeWritable = false;
          warnings.push('Picture Mode non scrivibile su questo modello via SmartThings');
        } else {
          throw err;
        }
      }
    }

    next.online = true;
    next.lastUpdatedAt = new Date(this._nowFn()).toISOString();
    this.state.tv = next;
    this.state.connected = true;

    if (this._hasTvChanged(prev, next)) {
      this.eventBus?.publish?.('smartthings:tv_state_changed', this.getTvState());
    }
    return { success: true, state: this.getTvState(), ...(warnings.length ? { warnings } : {}) };
  }

  _getRomeMinutes(nowInput = null) {
    const d = nowInput ? new Date(nowInput) : new Date(this._nowFn());
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Rome',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(d);
      const get = (t) => parts.find((p) => p.type === t)?.value || '00';
      const hour = Number(get('hour')) % 24;
      const minute = Number(get('minute'));
      return {
        mins: hour * 60 + minute,
        dateKey: `${get('year')}-${get('month')}-${get('day')}`
      };
    } catch (_) {
      const h = d.getHours();
      const m = d.getMinutes();
      return { mins: h * 60 + m, dateKey: d.toISOString().slice(0, 10) };
    }
  }

  isEveningNightWindow(nowInput = null) {
    const startStr = this.config.preferences.autoNightStartHour || '22:30';
    const [hStr, mStr] = startStr.split(':');
    const startMins = (Number(hStr) || 22) * 60 + (Number(mStr) || 30);
    const { mins } = this._getRomeMinutes(nowInput);
    return mins >= startMins || mins < (6 * 60 + 30);
  }

  async applySoundbarCinemaProfile({ now = null } = {}) {
    if (!this.config.soundbarDeviceId || this._getAuthMode() === 'none') {
      return { applied: false, reason: 'not_configured' };
    }
    const nightWindow = this.config.preferences.autoNightModeEnabled && this.isEveningNightWindow(now);
    const patch = {
      soundMode: this.config.preferences.cinemaSoundMode || 'surround',
      nightMode: nightWindow,
      voiceEnhancement: nightWindow
    };
    const curInput = String(this.state.soundbar.inputSource || '').toLowerCase();
    if (curInput && ['bluetooth', 'bt', 'wifi', 'network'].includes(curInput)) {
      const supportedIn = this.state.soundbar.supportedInputSources || [];
      patch.inputSource =
        resolveMatchedOption('TV ARC', supportedIn) ||
        resolveMatchedOption('D.IN', supportedIn) ||
        resolveMatchedOption('digital', supportedIn) ||
        'D.IN';
    }
    if (this.config.preferences.cinemaVolumePct !== null && this.config.preferences.cinemaVolumePct !== undefined) {
      patch.volumePct = this.config.preferences.cinemaVolumePct;
    }
    const res = await this.controlSoundbar(patch);
    return { applied: true, nightWindow, state: res.state };
  }

  async applyNightDialogueProfile({ enable = true } = {}) {
    if (!this.config.soundbarDeviceId || this._getAuthMode() === 'none') {
      return { applied: false, reason: 'not_configured' };
    }
    const res = await this.controlSoundbar({
      nightMode: Boolean(enable),
      voiceEnhancement: Boolean(enable)
    });
    return { applied: true, enabled: Boolean(enable), state: res.state };
  }

  async checkEveningNightModeTick(nowInput = null) {
    if (!this.config.preferences.autoNightModeEnabled) return { triggered: false, reason: 'disabled' };
    if (!this.config.soundbarDeviceId || this._getAuthMode() === 'none') return { triggered: false, reason: 'not_configured' };
    if (!this.state.soundbar.online || !this.state.soundbar.isOn) return { triggered: false, reason: 'soundbar_off' };
    if (!this.isEveningNightWindow(nowInput)) return { triggered: false, reason: 'daytime' };

    const { dateKey } = this._getRomeMinutes(nowInput);
    if (this._lastAutoNightDate === dateKey || this.state.soundbar.nightMode === true) {
      return { triggered: false, reason: 'already_applied' };
    }

    this._lastAutoNightDate = dateKey;
    await this.applyNightDialogueProfile({ enable: true });
    return { triggered: true, dateKey };
  }

  async onCinemaEnter({ now = null } = {}) {
    if (this._getAuthMode() === 'none' || (!this.config.soundbarDeviceId && !this.config.tvDeviceId)) {
      return { applied: false, reason: 'not_configured' };
    }

    if (!this._cinemaSnapshot) {
      this._cinemaSnapshot = {
        tvPictureMode: this.state.tv.pictureMode || this.config.preferences.standardPictureMode || 'Standard',
        soundMode: this.state.soundbar.soundMode || 'standard',
        nightMode: this.state.soundbar.nightMode,
        voiceEnhancement: this.state.soundbar.voiceEnhancement,
        volumePct: this.state.soundbar.volumePct
      };
    }

    const out = { applied: true, soundbar: null, tv: null };
    if (this.config.soundbarDeviceId) {
      out.soundbar = await this.applySoundbarCinemaProfile({ now }).catch((err) => ({ applied: false, error: err.message }));
    }
    if (this.config.tvDeviceId) {
      out.tv = await this.controlTv({
        pictureMode: this.config.preferences.cinemaPictureMode || 'Filmmaker Mode'
      }).catch((err) => ({ success: false, error: err.message }));
    }
    return out;
  }

  async onCinemaExit({ now = null } = {}) {
    const snap = this._cinemaSnapshot;
    this._cinemaSnapshot = null;
    if (!snap || this._getAuthMode() === 'none') {
      return { restored: false, reason: snap ? 'not_configured' : 'no_snapshot' };
    }

    const out = { restored: true, soundbar: null, tv: null };
    if (this.config.tvDeviceId && snap.tvPictureMode) {
      out.tv = await this.controlTv({ pictureMode: snap.tvPictureMode }).catch(() => null);
    }
    if (this.config.soundbarDeviceId) {
      const keepNight = this.config.preferences.autoNightModeEnabled && this.isEveningNightWindow(now);
      const patch = { soundMode: snap.soundMode || 'standard' };
      if (!keepNight && typeof snap.nightMode === 'boolean') patch.nightMode = snap.nightMode;
      if (!keepNight && typeof snap.voiceEnhancement === 'boolean') patch.voiceEnhancement = snap.voiceEnhancement;
      out.soundbar = await this.controlSoundbar(patch).catch(() => null);
    }
    return out;
  }

  async coordinatedEntertainmentShutdown({ reason = 'manual', hueSyncBox = null, samsungSoundbar = null } = {}) {
    const actions = [];
    this._cinemaSnapshot = null;

    if (hueSyncBox && hueSyncBox.getState?.()?.syncActive) {
      await hueSyncBox.stopSync().catch(() => {});
      actions.push('syncbox_stopped');
    }

    if (this._getAuthMode() !== 'none') {
      if (this.config.tvDeviceId && (this.state.tv.isOn || !this.state.tv.online)) {
        await this.controlTv({ power: false }).catch(() => {});
        actions.push('tv_off');
      }
      if (this.config.soundbarDeviceId && (this.state.soundbar.isOn || !this.state.soundbar.online)) {
        await this.controlSoundbar({ power: false }).catch(() => {});
        actions.push('soundbar_off');
      }
    }

    if (samsungSoundbar && samsungSoundbar.getState?.()?.castingApp) {
      await samsungSoundbar.stopCast().catch(() => {});
      actions.push('soundbar_cast_stopped');
    }

    return { success: true, reason, actions };
  }
}

const instance = new SmartThingsManager();
instance.SmartThingsManager = SmartThingsManager;
module.exports = instance;
