const http = require('http');
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const defaultDb = require('./db');

const CONFIG_KEY = 'samsung-tv-local-config';
const DEFAULT_LOCAL_CONFIG_PATH = path.join(__dirname, '..', 'samsung-tv-config.json');
const APP_NAME_B64 = Buffer.from('Home Smart OS').toString('base64');

const SAFE_KEYS = new Set([
  'KEY_POWER',
  'KEY_POWEROFF',
  'KEY_HDMI1',
  'KEY_HDMI2',
  'KEY_HDMI3',
  'KEY_SOURCE',
  'KEY_VOLUP',
  'KEY_VOLDOWN',
  'KEY_MUTE',
  'KEY_HOME',
  'KEY_RETURN',
  'KEY_UP',
  'KEY_DOWN',
  'KEY_LEFT',
  'KEY_RIGHT',
  'KEY_ENTER'
]);

function normalizeMac(mac) {
  const clean = String(mac || '').trim().toUpperCase().replace(/-/g, ':');
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(clean) ? clean : '';
}

function buildWolPacket(mac) {
  const clean = normalizeMac(mac);
  if (!clean) throw new Error('MAC address Samsung TV non valido');
  const macBuf = Buffer.from(clean.split(':').map((h) => parseInt(h, 16)));
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i += 1) {
    macBuf.copy(packet, 6 + i * 6);
  }
  return packet;
}

function sanitizeError(err, secrets = []) {
  let msg = String(err?.message || err || 'Errore sconosciuto');
  for (const s of secrets) {
    if (s && typeof s === 'string' && s.length >= 4) {
      msg = msg.split(s).join('[REDACTED]');
    }
  }
  return msg.slice(0, 200);
}

class SamsungTvLocalManager {
  constructor(options = {}) {
    this._ipOverride = options.ip !== undefined ? options.ip : undefined;
    this._macOverride = options.mac !== undefined ? options.mac : undefined;
    this._tokenOverride = options.token !== undefined ? options.token : undefined;
    this._httpGetFn = typeof options.httpGetFn === 'function' ? options.httpGetFn : null;
    this._wsFactory = typeof options.wsFactory === 'function' ? options.wsFactory : null;
    this._wolFn = typeof options.wolFn === 'function' ? options.wolFn : null;
    this._db = options.db || null;
    this._eventBus = options.eventBus || null;
    this._localConfigPath = options.localConfigPath !== undefined ? options.localConfigPath : DEFAULT_LOCAL_CONFIG_PATH;
    this.pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs)) ? Number(options.pollIntervalMs) : 20000;
    this.timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : 2000;
    this.wsTimeoutMs = Number.isFinite(Number(options.wsTimeoutMs)) ? Number(options.wsTimeoutMs) : 6000;
    this._pollTimer = null;

    this._token = this._resolveInitialToken();
    const ip = this._getIp();
    const mac = this._getMac();

    this.state = {
      configured: Boolean(ip),
      online: false,
      isOn: false,
      powerState: ip ? 'standby' : null,
      standbyMode: Boolean(ip),
      paired: Boolean(this._token),
      hasMac: Boolean(mac),
      name: 'Samsung TV',
      modelName: null,
      tokenAuthSupport: true,
      roleLabel: 'Display Google TV Streamer (HDMI1)',
      lastUpdatedAt: null,
      lastError: null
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

  _getIp() {
    return String(this._ipOverride !== undefined ? this._ipOverride : (process.env.SAMSUNG_TV_IP || '')).trim();
  }

  _getMac() {
    const raw = this._macOverride !== undefined ? this._macOverride : (process.env.SAMSUNG_TV_MAC || '');
    return normalizeMac(raw);
  }

  _resolveInitialToken() {
    if (this._tokenOverride !== undefined) return String(this._tokenOverride || '').trim();
    return String(process.env.SAMSUNG_TV_TOKEN || '').trim();
  }

  _secretsList() {
    return [this._getIp(), this._getMac(), this._token].filter(Boolean);
  }

  async loadConfig() {
    if (this._tokenOverride !== undefined) return;
    try {
      const dbRef = this.db;
      if (dbRef && typeof dbRef.getSetting === 'function') {
        const saved = await dbRef.getSetting(CONFIG_KEY);
        if (saved && typeof saved === 'object') {
          const dec = saved.tokenEnc && typeof dbRef.decryptSecret === 'function'
            ? dbRef.decryptSecret(saved.tokenEnc)
            : (saved.token || '');
          if (dec) this._token = String(dec).trim();
        }
      }
    } catch (_) {}

    if (!this._token && this._localConfigPath && fs.existsSync(this._localConfigPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this._localConfigPath, 'utf8'));
        if (raw?.token) this._token = String(raw.token).trim();
      } catch (_) {}
    }

    if (!this._token && process.env.SAMSUNG_TV_TOKEN) {
      this._token = String(process.env.SAMSUNG_TV_TOKEN).trim();
    }
    this.state.paired = Boolean(this._token);
  }

  async _persistToken(token) {
    const clean = String(token || '').trim();
    if (!clean) return;
    this._token = clean;
    this.state.paired = true;

    try {
      const dbRef = this.db;
      if (dbRef && typeof dbRef.saveSetting === 'function') {
        const tokenEnc = typeof dbRef.encryptSecret === 'function' ? dbRef.encryptSecret(clean) : clean;
        await dbRef.saveSetting(CONFIG_KEY, { tokenEnc, updatedAt: new Date().toISOString() }, false).catch(() => {});
      }
    } catch (_) {}

    if (this._localConfigPath) {
      try {
        fs.writeFileSync(this._localConfigPath, JSON.stringify({ token: clean, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
      } catch (_) {}
    }
  }

  _httpGetJson(url) {
    if (this._httpGetFn) {
      return this._httpGetFn(url, { timeoutMs: this.timeoutMs });
    }
    return new Promise((resolve, reject) => {
      const req = http.get(url, { timeout: this.timeoutMs }, (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`HTTP ${res.statusCode}`));
          }
          try {
            return resolve(JSON.parse(raw || '{}'));
          } catch (_) {
            return reject(new Error('Risposta JSON non valida dalla Samsung TV'));
          }
        });
      });
      req.on('timeout', () => req.destroy(new Error(`Timeout Tizen (${this.timeoutMs}ms)`)));
      req.on('error', (err) => reject(err));
    });
  }

  _hasStateChanged(prev, next) {
    return (
      prev.configured !== next.configured ||
      prev.online !== next.online ||
      prev.isOn !== next.isOn ||
      prev.powerState !== next.powerState ||
      prev.paired !== next.paired
    );
  }

  async init() {
    this.stop();
    await this.loadConfig();
    this.refreshState().catch(() => {});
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
    const ip = this._getIp();
    const mac = this._getMac();
    if (!ip) {
      this.state = {
        ...this.state,
        configured: false,
        online: false,
        isOn: false,
        powerState: null,
        standbyMode: false,
        hasMac: Boolean(mac),
        paired: Boolean(this._token),
        lastError: null
      };
      return this.getState();
    }

    const prev = { ...this.state };
    try {
      const data = await this._httpGetJson(`http://${ip}:8001/api/v2/`);
      const dev = data?.device || {};
      const powerState = typeof dev.PowerState === 'string' ? dev.PowerState.toLowerCase() : 'on';
      const isOn = powerState === 'on';
      const next = {
        ...this.state,
        configured: true,
        online: true,
        isOn,
        powerState,
        standbyMode: !isOn,
        paired: Boolean(this._token),
        hasMac: Boolean(mac),
        name: dev.name || data?.name || this.state.name || 'Samsung TV',
        modelName: dev.modelName || dev.ModelNumber || this.state.modelName,
        tokenAuthSupport: dev.TokenAuthSupport !== 'false',
        lastUpdatedAt: new Date().toISOString(),
        lastError: null
      };
      this.state = next;
      if (this._hasStateChanged(prev, next)) {
        this.eventBus?.publish?.('samsung_tv:state_changed', this.getState());
      }
    } catch (_) {
      // In standby profondo la Samsung TV chiude la porta :8001 (comportamento normale Tizen)
      const next = {
        ...this.state,
        configured: true,
        online: false,
        isOn: false,
        powerState: 'standby',
        standbyMode: true,
        paired: Boolean(this._token),
        hasMac: Boolean(mac),
        lastUpdatedAt: new Date().toISOString(),
        lastError: null
      };
      this.state = next;
      if (this._hasStateChanged(prev, next)) {
        this.eventBus?.publish?.('samsung_tv:state_changed', this.getState());
      }
    }
    return this.getState();
  }

  getState() {
    return { ...this.state };
  }

  async wakeOnLan() {
    const mac = this._getMac();
    const ip = this._getIp();
    if (!mac) {
      const err = new Error('MAC address Samsung TV non configurato (SAMSUNG_TV_MAC)');
      err.statusCode = 503;
      throw err;
    }

    const packet = buildWolPacket(mac);
    if (this._wolFn) {
      await this._wolFn(packet, { mac, ip });
      return { success: true, wolSent: true };
    }

    const targets = ['255.255.255.255'];
    const parts = ip.split('.');
    if (parts.length === 4) {
      targets.push(`${parts[0]}.${parts[1]}.${parts[2]}.255`);
    }

    await new Promise((resolve, reject) => {
      const socket = dgram.createSocket('udp4');
      socket.once('error', (err) => {
        try { socket.close(); } catch (_) {}
        reject(err);
      });
      socket.bind(() => {
        try {
          socket.setBroadcast(true);
          let pending = targets.length;
          for (const target of targets) {
            socket.send(packet, 0, packet.length, 9, target, (err) => {
              pending -= 1;
              if (err && pending === 0) {
                try { socket.close(); } catch (_) {}
                return reject(err);
              }
              if (pending <= 0) {
                try { socket.close(); } catch (_) {}
                resolve();
              }
            });
          }
        } catch (err) {
          try { socket.close(); } catch (_) {}
          reject(err);
        }
      });
    });

    return { success: true, wolSent: true };
  }

  _createWebSocket(url) {
    if (this._wsFactory) return this._wsFactory(url);
    const WebSocket = require('ws');
    return new WebSocket(url, { rejectUnauthorized: false });
  }

  async _openTizenWs({ key = null, pairOnly = false, timeoutMs = null } = {}) {
    const ip = this._getIp();
    if (!ip) {
      const err = new Error('Samsung TV locale non configurata (SAMSUNG_TV_IP)');
      err.statusCode = 503;
      throw err;
    }

    const tokenParam = this._token ? `&token=${encodeURIComponent(this._token)}` : '';
    const url = `wss://${ip}:8002/api/v2/channels/samsung.remote.control?name=${APP_NAME_B64}${tokenParam}`;
    const waitMs = timeoutMs || (pairOnly ? 15000 : this.wsTimeoutMs);

    return new Promise((resolve, reject) => {
      let ws = null;
      let settled = false;
      const done = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ws && typeof ws.close === 'function') {
          try { ws.close(); } catch (_) {}
        }
        if (err) reject(err);
        else resolve(val);
      };

      const timer = setTimeout(() => {
        const err = new Error(`Timeout WebSocket Samsung TV (${waitMs}ms)`);
        err.statusCode = 504;
        done(err);
      }, waitMs);
      if (typeof timer.unref === 'function') timer.unref();

      try {
        ws = this._createWebSocket(url);
      } catch (err) {
        const wrapped = new Error(sanitizeError(err, this._secretsList()));
        wrapped.statusCode = 503;
        return done(wrapped);
      }

      ws.on('error', (err) => {
        const wrapped = new Error(sanitizeError(err, this._secretsList()));
        wrapped.statusCode = 503;
        done(wrapped);
      });

      ws.on('message', async (raw) => {
        let msg = {};
        try {
          msg = JSON.parse(String(raw || '{}'));
        } catch (_) {
          return;
        }
        if (msg.event === 'ms.channel.unauthorized') {
          const err = new Error('Autorizza Home Smart OS sul popup della Samsung TV e riprova');
          err.statusCode = 403;
          return done(err);
        }
        if (msg.event === 'ms.channel.connect') {
          const newToken = msg.data?.token ? String(msg.data.token).trim() : '';
          if (newToken && newToken !== this._token) {
            await this._persistToken(newToken);
          }
          if (pairOnly || !key) {
            return done(null, { connected: true, paired: Boolean(this._token) });
          }
          ws.send(JSON.stringify({
            method: 'ms.remote.control',
            params: {
              Cmd: 'Click',
              DataOfCmd: key,
              Option: 'false',
              TypeOfRemote: 'SendRemoteKey'
            }
          }), (sendErr) => {
            if (sendErr) {
              const wrapped = new Error(sanitizeError(sendErr, this._secretsList()));
              wrapped.statusCode = 503;
              return done(wrapped);
            }
            setTimeout(() => done(null, { sent: true, key, paired: Boolean(this._token) }), 150);
          });
        }
      });
    });
  }

  async pair() {
    const st = await this.refreshState();
    if (!st.configured) {
      const err = new Error('Samsung TV locale non configurata (SAMSUNG_TV_IP)');
      err.statusCode = 503;
      throw err;
    }
    if (!st.isOn) {
      const err = new Error('Accendi prima la Samsung TV per confermare il popup di abbinamento');
      err.statusCode = 409;
      throw err;
    }
    const res = await this._openTizenWs({ pairOnly: true, timeoutMs: 15000 });
    return { success: true, ...res, state: this.getState() };
  }

  async sendKey(key) {
    const cleanKey = String(key || '').trim().toUpperCase();
    if (!SAFE_KEYS.has(cleanKey)) {
      const err = new Error(`Tasto telecomando non supportato: ${key}`);
      err.statusCode = 400;
      throw err;
    }
    const res = await this._openTizenWs({ key: cleanKey });
    return { success: true, ...res, state: this.getState() };
  }

  async setPower(on) {
    const targetOn = Boolean(on);
    const current = await this.refreshState();
    if (!current.configured) {
      const err = new Error('Samsung TV locale non configurata (SAMSUNG_TV_IP)');
      err.statusCode = 503;
      throw err;
    }

    if (targetOn) {
      if (current.isOn) {
        return { success: true, alreadyOn: true, state: this.getState() };
      }
      await this.wakeOnLan();
      const prev = { ...this.state };
      this.state = {
        ...this.state,
        online: true,
        isOn: true,
        powerState: 'on',
        standbyMode: false,
        lastUpdatedAt: new Date().toISOString()
      };
      if (this._hasStateChanged(prev, this.state)) {
        this.eventBus?.publish?.('samsung_tv:state_changed', this.getState());
      }
      return { success: true, wolSent: true, state: this.getState() };
    }

    // MAI inviare KEY_POWER se la TV è già spenta in standby
    if (!current.isOn) {
      return { success: true, alreadyOff: true, state: this.getState() };
    }

    await this.sendKey('KEY_POWER');
    const prev = { ...this.state };
    this.state = {
      ...this.state,
      online: false,
      isOn: false,
      powerState: 'standby',
      standbyMode: true,
      lastUpdatedAt: new Date().toISOString()
    };
    if (this._hasStateChanged(prev, this.state)) {
      this.eventBus?.publish?.('samsung_tv:state_changed', this.getState());
    }
    return { success: true, powerOffSent: true, state: this.getState() };
  }

  async switchToGoogleTv() {
    const current = await this.refreshState();
    if (!current.configured) {
      const err = new Error('Samsung TV locale non configurata (SAMSUNG_TV_IP)');
      err.statusCode = 503;
      throw err;
    }
    if (!current.isOn) {
      await this.wakeOnLan();
      return { success: true, wolSent: true, key: 'KEY_HDMI1', state: this.getState() };
    }
    return this.sendKey('KEY_HDMI1');
  }

  async control(payload = {}) {
    const { power, key, switchToGoogleTv, pair } = payload || {};
    if (pair === true) return this.pair();
    if (switchToGoogleTv === true) return this.switchToGoogleTv();
    if (typeof power === 'boolean') return this.setPower(power);
    if (typeof key === 'string' && key.trim()) return this.sendKey(key);

    const err = new Error('Nessun parametro di controllo valido per Samsung TV locale');
    err.statusCode = 400;
    throw err;
  }
}

const instance = new SamsungTvLocalManager();
instance.SamsungTvLocalManager = SamsungTvLocalManager;
instance.SAFE_KEYS = SAFE_KEYS;
instance.buildWolPacket = buildWolPacket;
module.exports = instance;
