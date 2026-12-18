const https = require('https');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mqtt = require('mqtt');
const db = require('./db');

const DYSON_CLOUD_HOST = 'appapi.cp.dyson.com';
const CONFIG_KEY = 'dyson-config';
const LOCAL_CONFIG_PATH = path.join(__dirname, '..', 'dyson-config.json');

function decryptLocalCredentials(b64) {
  const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1));
  const iv = Buffer.alloc(16, 0);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  let out = decipher.update(b64, 'base64', 'utf8');
  out += decipher.final('utf8');
  return JSON.parse(out);
}

function parseDysonTemp(raw) {
  if (raw === undefined || raw === null || raw === 'OFF' || raw === 'INIT') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return +((num / 10) - 273.15).toFixed(1);
}

function parseDysonInt(raw) {
  if (raw === undefined || raw === null || raw === 'OFF' || raw === 'INIT' || raw === 'NONE') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

class DysonPurifierClient {
  constructor() {
    this.config = {
      email: process.env.DYSON_EMAIL || '',
      token: process.env.DYSON_TOKEN || '',
      serial: process.env.DYSON_SERIAL || '',
      productType: process.env.DYSON_PRODUCT_TYPE || '527E',
      mqttPassword: process.env.DYSON_MQTT_PASSWORD || '',
      ip: process.env.DYSON_IP || '',
      name: 'Purificatore Dyson HP11'
    };
    this.pendingChallengeId = null;
    this.pendingEmail = null;
    this.mqttClient = null;
    this.state = {
      configured: false,
      mqttConnected: false,
      online: false,
      isOn: false,
      autoMode: false,
      nightMode: false,
      oscillation: false,
      oscillationAngle: null,
      airflowDirection: 'front',
      sleepTimerMin: 0,
      heatMode: false,
      speed: null,
      targetTempC: null,
      temperatureC: null,
      humidityPercent: null,
      pm25: null,
      pm10: null,
      voc: null,
      no2: null,
      filterLifePercent: null,
      airQualityLabel: 'N/D',
      serial: '',
      productType: '',
      ip: '',
      lastUpdatedAt: null,
      lastError: null
    };
    this.pollTimer = null;
    this._modulePaused = false;
    this._reconnecting = false;
    this._connectPromise = null;
    this.lastConnectAt = null;
    this.lastMessageAt = null;
    this.mqttStaleThresholdMs = 12 * 60 * 1000;
  }

  async init() {
    await this.loadConfig();
    this.state.configured = Boolean(this.config.serial && this.config.mqttPassword);
    this.state.serial = this.config.serial || '';
    this.state.productType = this.config.productType || '';
    this.state.ip = this.config.ip || '';

    if (this.state.configured) {
      await this.connectMqtt().catch(() => {});
    }
    this.startPolling();
  }

  async loadConfig() {
    try {
      const fromDb = await db.getSetting(CONFIG_KEY);
      if (fromDb && typeof fromDb === 'object') {
        if (fromDb.email) this.config.email = fromDb.email;
        if (fromDb.serial) this.config.serial = fromDb.serial;
        if (fromDb.productType) this.config.productType = fromDb.productType;
        if (fromDb.ip) this.config.ip = fromDb.ip;
        if (fromDb.name) this.config.name = fromDb.name;
        const token = fromDb.tokenEnc && typeof db.decryptSecret === 'function'
          ? db.decryptSecret(fromDb.tokenEnc)
          : (fromDb.token || '');
        const pwd = fromDb.mqttPasswordEnc && typeof db.decryptSecret === 'function'
          ? db.decryptSecret(fromDb.mqttPasswordEnc)
          : (fromDb.mqttPassword || '');
        if (token) this.config.token = token;
        if (pwd) this.config.mqttPassword = pwd;
      }
    } catch (_) {}

    if ((!this.config.serial || !this.config.mqttPassword) && fs.existsSync(LOCAL_CONFIG_PATH)) {
      try {
        const raw = JSON.parse(fs.readFileSync(LOCAL_CONFIG_PATH, 'utf8'));
        if (raw.email) this.config.email = raw.email;
        if (raw.token) this.config.token = raw.token;
        if (raw.ip) this.config.ip = raw.ip;
        const dev = Array.isArray(raw.devices) ? raw.devices[0] : raw;
        if (dev?.serial) this.config.serial = dev.serial;
        if (dev?.productType) this.config.productType = dev.productType;
        if (dev?.mqttPassword) this.config.mqttPassword = dev.mqttPassword;
        if (dev?.name) this.config.name = dev.name;
      } catch (_) {}
    }
  }

  async saveConfig(partial = {}) {
    Object.assign(this.config, partial);
    this.state.configured = Boolean(this.config.serial && this.config.mqttPassword);
    this.state.serial = this.config.serial || '';
    this.state.productType = this.config.productType || '';
    this.state.ip = this.config.ip || '';

    const dbPayload = {
      email: this.config.email,
      serial: this.config.serial,
      productType: this.config.productType,
      ip: this.config.ip,
      name: this.config.name,
      tokenEnc: this.config.token && typeof db.encryptSecret === 'function'
        ? db.encryptSecret(this.config.token)
        : this.config.token,
      mqttPasswordEnc: this.config.mqttPassword && typeof db.encryptSecret === 'function'
        ? db.encryptSecret(this.config.mqttPassword)
        : this.config.mqttPassword,
      updatedAt: new Date().toISOString()
    };

    try { await db.saveSetting(CONFIG_KEY, dbPayload); } catch (_) {}
    try {
      fs.writeFileSync(LOCAL_CONFIG_PATH, JSON.stringify(this.config, null, 2), 'utf8');
    } catch (_) {}

    if (this.state.configured) {
      await this.connectMqtt().catch(() => {});
    }
    return this.getStatus();
  }

  cloudRequest(method, apiPath, body = null, token = null) {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const headers = {
        'User-Agent': 'android client',
        Accept: 'application/json'
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(payload);
      }

      const req = https.request({
        hostname: DYSON_CLOUD_HOST,
        port: 443,
        path: apiPath,
        method,
        headers,
        timeout: 10000
      }, (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let data = null;
          try { data = raw ? JSON.parse(raw) : null; } catch (_) {}
          resolve({ status: res.statusCode, data, raw });
        });
      });

      req.on('timeout', () => req.destroy(new Error('Timeout MyDyson Cloud API')));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async startOtpAuth(email) {
    const cleanEmail = String(email || this.config.email || '').trim();
    if (!cleanEmail) throw new Error('Inserisci un indirizzo email MyDyson valido');

    const res = await this.cloudRequest(
      'POST',
      '/v3/userregistration/email/auth?country=IT&culture=it-IT',
      { email: cleanEmail }
    );
    if (res.status === 429) {
      throw new Error('Rate limit Cloudflare MyDyson (HTTP 429). Riprova tra qualche minuto.');
    }
    if (res.status !== 200 || !res.data?.challengeId) {
      throw new Error(res.data?.Message || `Errore invio OTP MyDyson (HTTP ${res.status})`);
    }
    this.pendingChallengeId = res.data.challengeId;
    this.pendingEmail = cleanEmail;
    return { ok: true, challengeId: this.pendingChallengeId, email: cleanEmail };
  }

  async verifyOtpAndProvision({ email, password, otpCode, challengeId }) {
    const useEmail = String(email || this.pendingEmail || this.config.email || '').trim();
    const useChallenge = challengeId || this.pendingChallengeId;
    if (!useEmail || !password || !otpCode || !useChallenge) {
      throw new Error('Parametri mancanti: email, password, otpCode e challengeId sono obbligatori');
    }

    const verify = await this.cloudRequest('POST', '/v3/userregistration/email/verify', {
      email: useEmail,
      password,
      challengeId: useChallenge,
      otpCode: String(otpCode).trim()
    });
    if (verify.status === 429) {
      throw new Error('Rate limit Cloudflare MyDyson (HTTP 429). Attendi qualche minuto e riprova.');
    }
    if (verify.status !== 200 || !verify.data?.token) {
      throw new Error(verify.data?.Message || `Verifica OTP fallita (HTTP ${verify.status})`);
    }

    const token = verify.data.token;
    const manifest = await this.cloudRequest('GET', '/v2/provisioningservice/manifest', null, token);
    if (manifest.status !== 200 || !Array.isArray(manifest.data)) {
      throw new Error(`Impossibile recuperare il manifest dispositivi (HTTP ${manifest.status})`);
    }

    const devices = manifest.data.map((d) => {
      let creds = null;
      try { if (d.localCredentials) creds = decryptLocalCredentials(d.localCredentials); } catch (_) {}
      return {
        serial: d.serial,
        name: d.name || 'Purificatore Dyson',
        productType: d.productType || d.type || '527E',
        mqttPassword: creds?.apPasswordHash || null
      };
    });

    const primary = devices[0];
    if (!primary || !primary.mqttPassword) {
      throw new Error('Nessun dispositivo Dyson con credenziali locali trovato nell\'account');
    }

    await this.saveConfig({
      email: useEmail,
      token,
      serial: primary.serial,
      productType: primary.productType,
      mqttPassword: primary.mqttPassword,
      name: primary.name
    });

    return { ok: true, devicesCount: devices.length, status: this.getStatus() };
  }

  async saveStickerConfig({ ssidOrSerial, productType, wifiPassword, ip } = {}) {
    const raw = String(ssidOrSerial || '').trim().toUpperCase();
    const pwd = String(wifiPassword || '').trim();
    if (!raw || !pwd) {
      throw new Error('Inserisci SSID/Seriale e Password Wi-Fi dell\'etichetta Dyson');
    }

    let serial = raw;
    let detectedType = String(productType || this.config.productType || '527E').trim().toUpperCase();

    const match = raw.match(/^DYSON-([0-9A-Z]{3}-[A-Z]{2}-[0-9A-Z]{8,})-([0-9]{3}[A-Z]?)$/);
    if (match) {
      serial = match[1];
      detectedType = match[2] === '455A' ? '455' : match[2];
    }

    const mqttPassword = crypto.createHash('sha512').update(pwd, 'utf8').digest('base64');
    const status = await this.saveConfig({
      serial,
      productType: detectedType,
      mqttPassword,
      ip: ip ? String(ip).trim() : this.config.ip
    });

    return { ok: true, status };
  }

  async discoverInLan() {
    const ifaces = os.networkInterfaces();
    let prefix = '192.168.1.';
    for (const name of Object.keys(ifaces)) {
      for (const i of ifaces[name]) {
        if (i.family === 'IPv4' && !i.internal && i.address.startsWith('192.168.')) {
          prefix = i.address.split('.').slice(0, 3).join('.') + '.';
        }
      }
    }

    const found = await Promise.all(
      Array.from({ length: 254 }, (_, idx) => new Promise((resolve) => {
        const ip = `${prefix}${idx + 1}`;
        const s = new net.Socket();
        s.setTimeout(350);
        s.on('connect', () => { s.destroy(); resolve(ip); });
        s.on('timeout', () => { s.destroy(); resolve(null); });
        s.on('error', () => { s.destroy(); resolve(null); });
        s.connect(1883, ip);
      }))
    );

    const ips = found.filter(Boolean);
    if (ips.length > 0 && !this.config.ip) {
      await this.saveConfig({ ip: ips[0] });
    }
    return ips;
  }

  async connectMqtt({ timeoutMs = 5000 } = {}) {
    if (this._modulePaused || !this.config.serial || !this.config.mqttPassword) return false;
    if (!this.config.ip) {
      await this.discoverInLan().catch(() => {});
    }
    if (!this.config.ip) {
      this.state.mqttConnected = false;
      this.state.lastError = 'IP locale Dyson non rilevato sulla porta 1883';
      return false;
    }

    if (this.mqttClient) {
      try { this.mqttClient.end(true); } catch (_) {}
      this.mqttClient = null;
    }

    return new Promise((resolve) => {
      let settled = false;
      const client = mqtt.connect(`mqtt://${this.config.ip}:1883`, {
        username: this.config.serial,
        password: this.config.mqttPassword,
        protocolVersion: 3,
        protocolId: 'MQIsdp',
        connectTimeout: timeoutMs,
        reconnectPeriod: 10000,
        keepalive: 15
      });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.state.mqttConnected = false;
        this.state.lastError = `Timeout connessione MQTT Dyson (${timeoutMs}ms)`;
        try { client.end(true); } catch (_) {}
        resolve(false);
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };

      this.mqttClient = client;
      const baseTopic = `${this.config.productType}/${this.config.serial}`;

      client.on('connect', () => {
        this.state.mqttConnected = true;
        this.state.online = true;
        this.state.lastError = null;
        this.lastConnectAt = Date.now();
        client.subscribe(`${baseTopic}/status/current`);
        this.requestCurrentState();
        finish(true);
      });

      client.on('message', (_topic, payloadBuf) => {
        this.lastMessageAt = Date.now();
        try {
          const msg = JSON.parse(payloadBuf.toString('utf8'));
          this.handleMqttMessage(msg);
        } catch (_) {}
      });

      client.on('error', (err) => {
        this.state.mqttConnected = false;
        this.state.lastError = err.message;
        finish(false);
      });

      client.on('close', () => {
        this.state.mqttConnected = false;
      });
    });
  }

  async ensureConnected({ timeoutMs = 4000 } = {}) {
    if (this.mqttClient && this.state.mqttConnected) return true;
    if (this._modulePaused || !this.config.serial || !this.config.mqttPassword) return false;
    if (this._connectPromise) return this._connectPromise;

    this._connectPromise = (async () => {
      try {
        return await this.connectMqtt({ timeoutMs });
      } finally {
        this._connectPromise = null;
      }
    })();
    return this._connectPromise;
  }

  _publishCommand(topic, payload) {
    const serialized = JSON.stringify(payload);
    if (this.mqttClient.publish.length >= 3) {
      return new Promise((resolve, reject) => {
        this.mqttClient.publish(topic, serialized, (err) => (err ? reject(err) : resolve()));
      });
    }
    this.mqttClient.publish(topic, serialized);
    return Promise.resolve();
  }

  disconnectMqtt() {
    if (this.mqttClient) {
      try { this.mqttClient.end(true); } catch (_) {}
      this.mqttClient = null;
    }
    this.state.mqttConnected = false;
  }

  async checkMqttHealth(nowMs = Date.now()) {
    if (this._modulePaused || !this.state.configured || !this.state.mqttConnected) {
      return { stale: false };
    }
    const refTs = this.lastMessageAt || this.lastConnectAt;
    if (refTs && (nowMs - refTs) > this.mqttStaleThresholdMs && !this._reconnecting) {
      console.warn(`⚠️ [Dyson MQTT] Connessione stale oltre ${Math.round(this.mqttStaleThresholdMs / 60000)}m (possibile half-open). Riavvio MQTT...`);
      this._reconnecting = true;
      try {
        this.disconnectMqtt();
        await this.connectMqtt().catch(() => false);
      } finally {
        this._reconnecting = false;
      }
      return { stale: true, reconnecting: true };
    }
    return { stale: false };
  }

  requestCurrentState() {
    if (!this.mqttClient || !this.state.mqttConnected) return;
    const topic = `${this.config.productType}/${this.config.serial}/command`;
    this.mqttClient.publish(topic, JSON.stringify({
      msg: 'REQUEST-CURRENT-STATE',
      time: new Date().toISOString()
    }));
  }

  handleMqttMessage(msg) {
    if (!msg) return;
    this.lastMessageAt = Date.now();
    const ps = msg['product-state'] || {};
    const data = msg.data || {};

    if (msg.msg === 'CURRENT-STATE' || msg.msg === 'STATE-CHANGE') {
      const val = (k) => Array.isArray(ps[k]) ? ps[k][1] : ps[k];
      const fpwr = val('fpwr') || val('fmod');
      if (fpwr !== undefined) this.state.isOn = fpwr === 'ON' || fpwr === 'FAN' || fpwr === 'AUTO';
      if (val('auto') !== undefined) this.state.autoMode = val('auto') === 'ON';
      if (val('nmod') !== undefined) this.state.nightMode = val('nmod') === 'ON';
      if (val('oson') !== undefined) this.state.oscillation = val('oson') === 'ON';
      if (val('hmod') !== undefined) this.state.heatMode = val('hmod') === 'HEAT';
      if (val('hmax') !== undefined) this.state.targetTempC = parseDysonTemp(val('hmax'));
      if (val('fdir') !== undefined) this.state.airflowDirection = val('fdir') === 'OFF' ? 'diffused' : 'front';

      const osalNum = parseDysonInt(val('osal'));
      const osauNum = parseDysonInt(val('osau'));
      if (osalNum !== null && osauNum !== null) {
        this.state.oscillationAngle = Math.max(0, Math.min(350, osauNum - osalNum));
      } else if (val('osal') !== undefined || val('osau') !== undefined) {
        this.state.oscillationAngle = null;
      }

      const sltm = val('sltm');
      if (sltm !== undefined) {
        this.state.sleepTimerMin = sltm === 'OFF' ? 0 : (parseDysonInt(sltm) ?? 0);
      }

      const fnsp = val('fnsp');
      if (fnsp !== undefined) {
        this.state.speed = fnsp === 'AUTO' ? 'AUTO' : parseDysonInt(fnsp);
      }

      const cflr = parseDysonInt(val('cflr'));
      const hflr = parseDysonInt(val('hflr'));
      if (cflr !== null || hflr !== null) {
        this.state.filterLifePercent = Math.min(...[cflr, hflr].filter((n) => n !== null));
      }
      this.state.online = true;
      this.state.lastUpdatedAt = new Date().toISOString();
    }

    if (msg.msg === 'ENVIRONMENTAL-CURRENT-SENSOR-DATA' || Object.keys(data).length > 0) {
      const t = parseDysonTemp(data.tact);
      const h = parseDysonInt(data.hact);
      const pm25 = parseDysonInt(data.pm25);
      const pm10 = parseDysonInt(data.pm10);
      const voc = parseDysonInt(data.va10);
      const no2 = parseDysonInt(data.noxl);

      if (t !== null) this.state.temperatureC = t;
      if (h !== null) this.state.humidityPercent = h;
      if (pm25 !== null) this.state.pm25 = pm25;
      if (pm10 !== null) this.state.pm10 = pm10;
      if (voc !== null) this.state.voc = voc;
      if (no2 !== null) this.state.no2 = no2;

      if (pm25 !== null) {
        this.state.airQualityLabel = pm25 <= 12 ? 'Ottima' : (pm25 <= 35 ? 'Buona' : (pm25 <= 55 ? 'Discreta' : 'Scarsa'));
      }
      this.state.lastUpdatedAt = new Date().toISOString();
    }
  }

  async sendControl(cmd = {}) {
    if (!this.mqttClient || !this.state.mqttConnected) {
      const ok = await this.ensureConnected({ timeoutMs: 4000 });
      if (!ok || !this.mqttClient) {
        throw new Error('Dyson non connesso in MQTT locale (verifica IP/credenziali in Amministrazione)');
      }
    }
    const data = {};
    if (typeof cmd.power === 'boolean') data.fpwr = cmd.power ? 'ON' : 'OFF';
    if (cmd.heatMode === true && cmd.power === undefined && !this.state.isOn) {
      data.fpwr = 'ON';
    }
    if (typeof cmd.auto === 'boolean') data.auto = cmd.auto ? 'ON' : 'OFF';
    if (typeof cmd.nightMode === 'boolean') data.nmod = cmd.nightMode ? 'ON' : 'OFF';
    if (typeof cmd.oscillation === 'boolean') data.oson = cmd.oscillation ? 'ON' : 'OFF';
    if (typeof cmd.heatMode === 'boolean') data.hmod = cmd.heatMode ? 'HEAT' : 'OFF';
    if (cmd.speed !== undefined) {
      data.fnsp = cmd.speed === 'AUTO' ? 'AUTO' : String(Math.max(1, Math.min(10, Number(cmd.speed)))).padStart(4, '0');
    }
    if (Number.isFinite(Number(cmd.targetTempC))) {
      const clampedT = Math.max(1, Math.min(37, Number(cmd.targetTempC)));
      const k = Math.round((clampedT + 273.15) * 10);
      data.hmax = String(k).padStart(4, '0');
    }
    if (cmd.airflowDirection === 'front' || cmd.airflowDirection === 'diffused') {
      data.fdir = cmd.airflowDirection === 'diffused' ? 'OFF' : 'ON';
    }

    let nearestAngle = null;
    if (cmd.oscillationAngle !== undefined && cmd.oscillationAngle !== null) {
      const reqAngle = Number(cmd.oscillationAngle);
      if (Number.isFinite(reqAngle)) {
        const angleMap = {
          45: ['0158', '0203'],
          90: ['0135', '0225'],
          180: ['0090', '0270'],
          350: ['0005', '0355']
        };
        const keys = [45, 90, 180, 350];
        nearestAngle = keys.reduce((best, k) => (Math.abs(k - reqAngle) < Math.abs(best - reqAngle) ? k : best), 90);
        const pair = angleMap[nearestAngle];
        data.oson = 'ON';
        data.osal = pair[0];
        data.osau = pair[1];
      }
    }

    let normalizedSleepMin = undefined;
    if (cmd.sleepTimerMin !== undefined) {
      if (cmd.sleepTimerMin === 0 || cmd.sleepTimerMin === 'OFF' || cmd.sleepTimerMin === null) {
        data.sltm = 'OFF';
        normalizedSleepMin = 0;
      } else if (Number.isFinite(Number(cmd.sleepTimerMin))) {
        normalizedSleepMin = Math.max(1, Math.min(540, Math.round(Number(cmd.sleepTimerMin))));
        data.sltm = String(normalizedSleepMin).padStart(4, '0');
      }
    }

    const topic = `${this.config.productType}/${this.config.serial}/command`;
    const payload = {
      msg: 'STATE-SET',
      time: new Date().toISOString(),
      'mode-reason': 'LAPP',
      data
    };

    try {
      await this._publishCommand(topic, payload);
    } catch (firstErr) {
      this.disconnectMqtt();
      const reconnected = await this.ensureConnected({ timeoutMs: 4000 });
      if (!reconnected || !this.mqttClient) {
        throw firstErr;
      }
      await this._publishCommand(topic, { ...payload, time: new Date().toISOString() });
    }

    if (typeof cmd.power === 'boolean') this.state.isOn = cmd.power;
    else if (data.fpwr === 'ON') this.state.isOn = true;
    if (typeof cmd.heatMode === 'boolean') this.state.heatMode = cmd.heatMode;
    if (typeof cmd.auto === 'boolean') this.state.autoMode = cmd.auto;
    if (typeof cmd.nightMode === 'boolean') this.state.nightMode = cmd.nightMode;
    if (typeof cmd.oscillation === 'boolean') this.state.oscillation = cmd.oscillation;
    if (nearestAngle !== null) {
      this.state.oscillation = true;
      this.state.oscillationAngle = nearestAngle;
    }
    if (cmd.speed !== undefined) {
      this.state.speed = cmd.speed === 'AUTO' ? 'AUTO' : Math.max(1, Math.min(10, Number(cmd.speed)));
    }
    if (Number.isFinite(Number(cmd.targetTempC))) {
      this.state.targetTempC = Math.max(1, Math.min(37, Number(cmd.targetTempC)));
    }
    if (cmd.airflowDirection === 'front' || cmd.airflowDirection === 'diffused') {
      this.state.airflowDirection = cmd.airflowDirection;
    }
    if (normalizedSleepMin !== undefined) {
      this.state.sleepTimerMin = normalizedSleepMin;
    }

    return { ok: true, sent: data, status: this.getStatus() };
  }

  startPolling() {
    if (this._modulePaused) return;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(async () => {
      if (this._modulePaused) return;
      const health = await this.checkMqttHealth().catch(() => ({ stale: false }));
      if (health?.reconnecting || this._reconnecting) return;
      if (this.state.mqttConnected) {
        this.requestCurrentState();
      } else if (this.state.configured) {
        this.connectMqtt().catch(() => {});
      }
    }, 60000);
    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  pause() {
    this._modulePaused = true;
    this.stopPolling();
    this.disconnectMqtt();
  }

  resume() {
    this._modulePaused = false;
    if (this.state.configured) {
      this.connectMqtt().catch(() => {});
    }
    this.startPolling();
  }

  async refreshStatus() {
    if (this.state.mqttConnected) {
      this.requestCurrentState();
    } else if (this.state.configured) {
      await this.connectMqtt().catch(() => {});
    }
    return this.getStatus();
  }

  getStatus() {
    return {
      ...this.state,
      lastMessageAt: this.lastMessageAt,
      emailConfigured: Boolean(this.config.email),
      pendingChallenge: Boolean(this.pendingChallengeId)
    };
  }
}

module.exports = new DysonPurifierClient();
module.exports.DysonPurifierClient = DysonPurifierClient;
