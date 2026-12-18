const fs = require('fs');
const path = require('path');
const db = require('./db');
const aiGateway = require('./ai-gateway');
const securitySystem = require('./security-system');
const hueLocal = require('./hue-local');
const googleFulfillment = require('./google-fulfillment');

function createToneWavBuffer(notes = [{ freq: 587.33, ms: 140 }, { freq: 880.0, ms: 220 }], sampleRate = 16000) {
  const totalSamples = notes.reduce((acc, n) => acc + Math.floor((sampleRate * n.ms) / 1000), 0);
  const dataSize = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (const note of notes) {
    const count = Math.floor((sampleRate * note.ms) / 1000);
    for (let i = 0; i < count; i++) {
      const env = Math.min(1, i / 160) * Math.min(1, (count - i) / 320);
      const sample = Math.sin((2 * Math.PI * note.freq * i) / sampleRate) * 0.25 * env;
      buf.writeInt16LE(Math.round(sample * 32767), offset);
      offset += 2;
    }
  }
  return buf;
}

class NestCaster {
  constructor(deps = {}) {
    this.db = deps.db || db;
    this.aiGateway = deps.aiGateway || aiGateway;
    this.securitySystem = deps.securitySystem || securitySystem;
    this.hueLocal = deps.hueLocal || hueLocal;
    this.googleFulfillment = deps.googleFulfillment || googleFulfillment;
    this.eventBus = deps.eventBus || require('./event-bus');
    this._nowFn = typeof deps.nowFn === 'function' ? deps.nowFn : () => Date.now();
    this.soundsDir = deps.soundsDir || path.join(__dirname, '..', 'public', 'sounds');
    this.welcomeLastAt = new Map();
    this.pendingWelcomeArrivals = new Map();
    this._roomQueues = new Map();
    this._speechGapFn = typeof deps.speechGapFn === 'function' ? deps.speechGapFn : null;
    this._spatialEngine = deps.spatialEngine || null;
    this._hueSyncBox = deps.hueSyncBox || null;
    this._iliadboxClient = deps.iliadboxClient || null;
    this.presenceAttached = false;
    this.cameraAttached = false;
    this._welcomeFlushTimer = null;
    this._lastDoorOpenedAt = 0;
    this._lastDoorMeta = null;

    this.config = {
      chimePreset: 'chime',
      followMeEnabled: true,
      respectBabySleep: true,
      welcomeAnnouncementsEnabled: true,
      welcomeRoom: 'Salone',
      welcomeChimePreset: 'welcome_chime',
      welcomeCooldownMs: 10 * 60 * 1000,
      welcomeRequireCamera: true,
      welcomeCameraRoom: 'Salone',
      welcomeRequirePeopleOnly: true,
      welcomeFallbackOnPrivacy: false,
      welcomePendingTtlMs: 15 * 60 * 1000,
      welcomeDualWindowMs: 2000,
      welcomeDoorWindowMs: 20000,
      welcomeRequireDoorAndCamera: true,
      welcomeDoorCameraWindowMs: 90000,
      welcomeDebugNotificationsEnabled: false,
      welcomeQuietHoursEnabled: true,
      welcomeActiveStartHour: 8,
      welcomeActiveEndHour: 20,
      welcomeTimeZone: 'Europe/Rome',
      personGenders: { alex: 'male', cinzia: 'female' },
      welcomeEnabledByPerson: { alex: true, cinzia: true },
      ttsEngine: 'gemini',
      voiceName: 'Aoede',
      voiceStyle: 'Parla in italiano con voce femminile calda, naturale, accogliente e sorridente, evitando toni robotici'
    };

    const isTestRun = process.env.NODE_ENV === 'test' || process.argv.some((a) => a.includes('test-guardrails'));
    if (!isTestRun) {
      this.ensureDefaultChimes();
      this._loadConfig().catch(() => {});
    }
  }

  async init() {
    this.ensureDefaultChimes();
    await this._loadConfig().catch(() => {});
    this._attachPresenceListener();
    this._attachCameraListener();
    this.warmupCommonPhrases().catch(() => {});
  }

  _estimateSpeechHoldMs(text = '', playChime = false) {
    if (this._speechGapFn) {
      return Math.max(0, Number(this._speechGapFn(text, playChime)) || 0);
    }
    const base = Math.min(9000, Math.max(2200, 1200 + String(text || '').length * 68));
    return base + (playChime ? 600 : 0);
  }

  async warmupCommonPhrases() {
    if (typeof this.aiGateway?.synthesizeSpeech !== 'function') return { warmed: 0 };
    const voiceName = this.config.voiceName || 'Aoede';
    const styleInstruction = this.config.voiceStyle || '';
    const phrases = [
      'Ricevuto, attivo il comfort termico e ti aggiorno tra un attimo.',
      'Ricevuto, abbasso o spengo le zone in eccesso e ti aggiorno subito.'
    ];
    let warmed = 0;
    for (const text of phrases) {
      try {
        await this.aiGateway.synthesizeSpeech({
          text,
          voiceName,
          styleInstruction,
          saveToFile: true,
          useCache: true
        });
        warmed += 1;
      } catch (_) {}
    }
    return { warmed };
  }

  _attachPresenceListener() {
    if (this.presenceAttached || !this.eventBus || typeof this.eventBus.on !== 'function') return;
    this.presenceAttached = true;
    this.eventBus.on('presence:changed', (evt) => {
      this.handlePresenceChanged(evt).catch(() => {});
    });
  }

  _attachCameraListener() {
    if (this.cameraAttached || !this.eventBus || typeof this.eventBus.on !== 'function') return;
    this.cameraAttached = true;
    this.eventBus.on('security:camera_motion', (evt) => {
      this.handleCameraMotion(evt).catch(() => {});
    });
  }

  isWelcomeWithinActiveHours(date = new Date(this._nowFn())) {
    if (!this.config.welcomeQuietHoursEnabled) return true;
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: this.config.welcomeTimeZone || 'Europe/Rome',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(date);
      const hourPart = parts.find((p) => p.type === 'hour')?.value;
      const hour = Number(hourPart) % 24;
      const startH = Number(this.config.welcomeActiveStartHour ?? 8);
      const endH = Number(this.config.welcomeActiveEndHour ?? 20);
      if (startH === endH) return true;
      if (startH < endH) {
        return hour >= startH && hour < endH;
      }
      return hour >= startH || hour < endH;
    } catch (_) {
      return true;
    }
  }

  buildCombinedWelcomeGreeting(peopleList = []) {
    const unique = [];
    const seen = new Set();
    for (const entry of Array.isArray(peopleList) ? peopleList : []) {
      const person = typeof entry === 'string' ? entry : entry?.person;
      const gender = typeof entry === 'object' ? entry?.gender : null;
      const clean = String(person || '').trim();
      const key = clean.toLowerCase();
      if (!clean || seen.has(key)) continue;
      seen.add(key);
      unique.push({
        person: clean,
        gender: gender === 'female' || gender === 'male' ? gender : this.resolvePersonGender(clean)
      });
    }
    if (unique.length === 0) return '';
    if (unique.length === 1) {
      return this.buildWelcomeGreeting(unique[0].person, unique[0].gender);
    }
    const allFemale = unique.every((p) => p.gender === 'female');
    const prefix = allFemale ? 'Bentornate a casa' : 'Bentornati a casa';
    const names = unique.map((p) => p.person);
    const formatted = names.length === 2
      ? `${names[0]} e ${names[1]}`
      : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
    return `${prefix} ${formatted}`;
  }

  _isWelcomeCameraInPrivacyMode() {
    const targetRoom = String(this.config.welcomeCameraRoom || 'Salone').trim().toLowerCase();
    const cams = Object.values(this.securitySystem?.cameras || {});
    const cam = cams.find((c) => {
      const r = String(c.room || '').trim().toLowerCase();
      const n = String(c.name || '').trim().toLowerCase();
      return r === targetRoom || n === targetRoom || r.includes(targetRoom) || n.includes(targetRoom);
    });
    if (!cam) return { found: false, camera: null, privacyMode: false };
    return { found: true, camera: cam, privacyMode: Boolean(cam.privacyMode) };
  }

  _normalizeWelcomeEnabledMap(raw = {}) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      const key = String(k || '').trim().toLowerCase();
      if (!key) continue;
      out[key] = Boolean(v);
    }
    return out;
  }

  _capitalizePersonLabel(name = '') {
    const clean = String(name || '').trim();
    if (!clean) return '';
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  isPersonWelcomeToggleEnabled(personName) {
    const key = String(personName || '').trim().toLowerCase();
    if (!key) return false;
    const map = this.config.welcomeEnabledByPerson;
    if (map && typeof map === 'object' && Object.prototype.hasOwnProperty.call(map, key)) {
      return map[key] !== false;
    }
    return true;
  }

  isWelcomeEnabledForPerson(personName) {
    return Boolean(this.config.welcomeAnnouncementsEnabled) && this.isPersonWelcomeToggleEnabled(personName);
  }

  _buildWelcomePeopleList() {
    const peopleMap = new Map();
    const addPerson = (rawName, source, explicitLabel = null) => {
      const key = String(rawName || '').trim().toLowerCase();
      if (!key || peopleMap.has(key)) return;
      const label = String(explicitLabel || '').trim() || this._capitalizePersonLabel(rawName);
      peopleMap.set(key, {
        key,
        label,
        enabled: this.isPersonWelcomeToggleEnabled(key),
        source
      });
    };

    for (const key of Object.keys(this.config.personGenders || {})) {
      addPerson(key, 'resident');
    }
    for (const key of Object.keys(this.config.welcomeEnabledByPerson || {})) {
      addPerson(key, 'resident');
    }

    try {
      const iliadbox = this._iliadboxClient || require('./iliadbox-client');
      const cfg = iliadbox && iliadbox.config ? iliadbox.config : {};
      if (Array.isArray(cfg.trustedGuests)) {
        for (const guest of cfg.trustedGuests) {
          if (guest && guest.name) {
            addPerson(guest.name, 'trusted_guest', guest.name);
          }
        }
      }
      if (Array.isArray(cfg.familyMembers)) {
        for (const member of cfg.familyMembers) {
          if (member && member.name) {
            addPerson(member.name, 'family_member', member.name);
          }
        }
      }
    } catch (_) {}

    return Array.from(peopleMap.values());
  }

  async _speakWelcomeForPeople(peopleList = []) {
    const eligible = (Array.isArray(peopleList) ? peopleList : [])
      .filter((entry) => this.isWelcomeEnabledForPerson(entry?.person || entry));
    if (eligible.length === 0) {
      return {
        skipped: true,
        reason: this.config.welcomeAnnouncementsEnabled ? 'person_disabled' : 'disabled'
      };
    }
    const greeting = this.buildCombinedWelcomeGreeting(eligible);
    if (!greeting) return { skipped: true, reason: 'empty_greeting' };
    const roomName = this.config.welcomeRoom || 'Salone';
    const chimePreset = this.config.welcomeChimePreset || 'welcome_chime';
    const now = this._nowFn();
    for (const entry of eligible) {
      const key = String(entry?.person || entry || '').trim().toLowerCase();
      if (key) this.welcomeLastAt.set(key, now);
    }
    try {
      const res = await this.speak(greeting, {
        roomName,
        followMe: false,
        playChime: true,
        chimePreset,
        lang: 'it'
      });
      return { announced: Boolean(res?.success), greeting, roomName, ...res };
    } catch (err) {
      console.warn(`⚠️ [NestCaster] Errore annuncio rientro "${greeting}":`, err.message);
      return { announced: false, greeting, roomName, error: err.message };
    }
  }

  resolvePersonGender(personName) {
    const key = String(personName || '').trim().toLowerCase();
    if (!key) return 'male';
    const mapped = this.config.personGenders?.[key];
    if (mapped === 'female' || mapped === 'male') return mapped;
    const maleEndingInA = new Set(['luca', 'andrea', 'mattia', 'nicola', 'elia', 'tobia', 'giona']);
    if (key.endsWith('a') && !maleEndingInA.has(key)) {
      return 'female';
    }
    return 'male';
  }

  buildWelcomeGreeting(personName, gender = null) {
    const cleanName = String(personName || '').trim() || 'casa';
    const resolvedGender = gender === 'female' || gender === 'male'
      ? gender
      : this.resolvePersonGender(cleanName);
    return resolvedGender === 'female'
      ? `Bentornata a casa ${cleanName}`
      : `Bentornato a casa ${cleanName}`;
  }

  _resolveChimeUrl(presetOverride = null) {
    this.ensureDefaultChimes();
    const preset = String(presetOverride || this.config.chimePreset || 'chime').trim();
    const file = fs.existsSync(path.join(this.soundsDir, preset))
      ? preset
      : fs.existsSync(path.join(this.soundsDir, `${preset}.wav`))
        ? `${preset}.wav`
        : fs.existsSync(path.join(this.soundsDir, `${preset}.mp3`))
          ? `${preset}.mp3`
          : 'chime.wav';

    if (typeof this.securitySystem._buildPublicMediaUrl === 'function') {
      return this.securitySystem._buildPublicMediaUrl(`/sounds/${file}`);
    }

    const appUrl = String(process.env.APP_URL || '').trim();
    if (/^https?:\/\//i.test(appUrl)) {
      return `${appUrl.replace(/\/+$/, '')}/sounds/${file}`;
    }

    const hostIp = typeof this.securitySystem.getLocalHostIp === 'function'
      ? this.securitySystem.getLocalHostIp()
      : '127.0.0.1';
    return `http://${hostIp}:${process.env.PORT || 3000}/sounds/${file}`;
  }

  _isDoorWindowActive(now = this._nowFn()) {
    const windowMs = Number(this.config.welcomeDoorWindowMs ?? 20000);
    return windowMs > 0 && this._lastDoorOpenedAt > 0 && (now - this._lastDoorOpenedAt <= windowMs);
  }

  _isDoorCameraWindowActive(now = this._nowFn()) {
    const windowMs = Number(this.config.welcomeDoorCameraWindowMs ?? 90000);
    return windowMs > 0 && this._lastDoorOpenedAt > 0 && (now - this._lastDoorOpenedAt <= windowMs);
  }

  _emitWelcomeDiagnostic({
    trigger,
    outcome,
    reason,
    person = null,
    people = null,
    greeting = null,
    roomName = null,
    cameraName = null,
    eventName = null,
    doorName = null,
    previous = null,
    status = null,
    details = ''
  } = {}) {
    if (!this.config.welcomeDebugNotificationsEnabled) return;
    this.eventBus?.publish?.('nest:welcome_diagnostic', {
      trigger,
      outcome,
      reason,
      person,
      people,
      greeting,
      roomName,
      cameraName,
      eventName,
      doorName,
      previous,
      status,
      details,
      timestamp: new Date(this._nowFn()).toISOString()
    });
  }

  _schedulePendingFlush({ trigger = 'camera', doorName = null, cameraName = null } = {}) {
    const dualWindow = Number(this.config.welcomeDualWindowMs ?? 2000);
    if (dualWindow <= 0) {
      return this.flushPendingWelcomeArrivals({ trigger, doorName, cameraName });
    }
    return new Promise((resolve) => {
      if (this._welcomeFlushTimer) {
        clearTimeout(this._welcomeFlushTimer);
      }
      this._welcomeFlushTimer = setTimeout(() => {
        this.flushPendingWelcomeArrivals({ trigger, doorName, cameraName })
          .then(resolve)
          .catch((err) => resolve({ announced: false, error: err.message }));
      }, dualWindow);
      if (typeof this._welcomeFlushTimer.unref === 'function') this._welcomeFlushTimer.unref();
    });
  }

  async handlePresenceChanged(evt = {}) {
    const payload = (evt && evt.data && typeof evt.data === 'object') ? evt.data : (evt || {});
    if (!payload.person || payload.person === 'Casa') {
      return { skipped: true, reason: 'not_resident_arrival' };
    }
    const key = String(payload.person).trim().toLowerCase();
    if (payload.status === 'away') {
      this.pendingWelcomeArrivals.delete(key);
      return { skipped: true, reason: 'status_away' };
    }
    if (!this.config.welcomeAnnouncementsEnabled) {
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'skipped',
        reason: 'disabled',
        person: payload.person,
        details: 'Annunci di benvenuto disabilitati.'
      });
      return { skipped: true, reason: 'disabled' };
    }
    if (payload.status !== 'home' || payload.previous !== 'away') {
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'skipped',
        reason: 'previous_not_away',
        person: payload.person,
        previous: payload.previous || 'unknown',
        status: payload.status || null,
        details: `Transizione ${payload.previous || 'unknown'} -> ${payload.status || 'unknown'} non valida per benvenuto.`
      });
      return { skipped: true, reason: 'previous_not_away' };
    }
    if (!this.isPersonWelcomeToggleEnabled(payload.person)) {
      this.pendingWelcomeArrivals.delete(key);
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'skipped',
        reason: 'person_disabled',
        person: payload.person,
        details: `Saluto individuale disabilitato per ${payload.person}.`
      });
      return { skipped: true, reason: 'person_disabled', person: payload.person };
    }
    if (!this.isWelcomeWithinActiveHours()) {
      this.pendingWelcomeArrivals.delete(key);
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'skipped',
        reason: 'quiet_hours',
        person: payload.person,
        details: 'Arrivo in fascia silenziosa.'
      });
      return { skipped: true, reason: 'quiet_hours' };
    }

    const now = this._nowFn();
    const cooldownMs = Number(this.config.welcomeCooldownMs || 10 * 60 * 1000);
    const lastAt = this.welcomeLastAt.get(key) || 0;
    if (now - lastAt < cooldownMs) {
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'skipped',
        reason: 'cooldown',
        person: payload.person,
        details: `Cooldown attivo (${Math.round((cooldownMs - (now - lastAt)) / 1000)}s residui).`
      });
      return { skipped: true, reason: 'cooldown' };
    }

    const gender = payload.gender || this.resolvePersonGender(payload.person);
    const ttlMs = Number(this.config.welcomePendingTtlMs || 15 * 60 * 1000);

    if (this._isDoorWindowActive(now)) {
      const doorName = this._lastDoorMeta?.name || "Porta d'Ingresso";
      this.pendingWelcomeArrivals.set(key, {
        person: payload.person,
        gender,
        arrivedAt: now,
        expiresAt: now + ttlMs
      });
      if (this.config.welcomeRequireDoorAndCamera === true) {
        this._emitWelcomeDiagnostic({
          trigger: 'wifi',
          outcome: 'queued',
          reason: 'door_armed_awaiting_camera',
          person: payload.person,
          doorName,
          details: `Porta "${doorName}" recente: arrivo in attesa rilevamento persona in Salone.`
        });
        return { queued: true, person: payload.person, waitingFor: 'camera_after_door', doorName };
      }
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'queued',
        reason: 'door_window_match',
        person: payload.person,
        doorName,
        details: `Finestra porta "${doorName}" attiva: saluto avviato su aggancio Wi-Fi.`
      });
      return this._schedulePendingFlush({ trigger: 'door', doorName });
    }

    const camState = this._isWelcomeCameraInPrivacyMode();

    if (this.config.welcomeRequireCamera !== false && camState.found) {
      if (camState.privacyMode) {
        if (!this.config.welcomeFallbackOnPrivacy) {
          this._emitWelcomeDiagnostic({
            trigger: 'wifi',
            outcome: 'skipped',
            reason: 'camera_privacy_mode',
            person: payload.person,
            cameraName: camState.camera?.name || this.config.welcomeCameraRoom || 'Salone',
            details: 'Telecamera Salone in Privacy Mode e fallback disabilitato.'
          });
          return { skipped: true, reason: 'camera_privacy_mode' };
        }
        const speakRes = await this._speakWelcomeForPeople([{ person: payload.person, gender }]);
        if (speakRes?.announced) {
          this._emitWelcomeDiagnostic({
            trigger: 'wifi',
            outcome: 'announced',
            reason: 'announced',
            person: payload.person,
            people: [payload.person],
            greeting: speakRes.greeting,
            roomName: speakRes.roomName
          });
        }
        return speakRes;
      }
      this.pendingWelcomeArrivals.set(key, {
        person: payload.person,
        gender,
        arrivedAt: now,
        expiresAt: now + ttlMs
      });
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'queued',
        reason: 'queued',
        person: payload.person,
        details: 'Arrivo Wi-Fi in coda, in attesa di porta Shelly o telecamera Salone.'
      });
      return { queued: true, person: payload.person, pendingCount: this.pendingWelcomeArrivals.size };
    }

    const speakRes = await this._speakWelcomeForPeople([{ person: payload.person, gender }]);
    if (speakRes?.announced) {
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'announced',
        reason: 'announced',
        person: payload.person,
        people: [payload.person],
        greeting: speakRes.greeting,
        roomName: speakRes.roomName
      });
    } else if (speakRes?.error) {
      this._emitWelcomeDiagnostic({
        trigger: 'wifi',
        outcome: 'error',
        reason: 'cast_error',
        person: payload.person,
        people: [payload.person],
        greeting: speakRes.greeting,
        roomName: speakRes.roomName,
        details: speakRes.error
      });
    }
    return speakRes;
  }

  async flushPendingWelcomeArrivals({ trigger = 'flush', doorName = null, cameraName = null } = {}) {
    if (this._welcomeFlushTimer) {
      clearTimeout(this._welcomeFlushTimer);
      this._welcomeFlushTimer = null;
    }
    if (!this.config.welcomeAnnouncementsEnabled) {
      this.pendingWelcomeArrivals.clear();
      this._emitWelcomeDiagnostic({
        trigger,
        outcome: 'skipped',
        reason: 'disabled',
        doorName,
        cameraName,
        details: 'Annunci di benvenuto disabilitati.'
      });
      return { skipped: true, reason: 'disabled' };
    }
    if (!this.isWelcomeWithinActiveHours()) {
      this.pendingWelcomeArrivals.clear();
      this._lastDoorOpenedAt = 0;
      this._lastDoorMeta = null;
      this._emitWelcomeDiagnostic({
        trigger,
        outcome: 'skipped',
        reason: 'quiet_hours',
        doorName,
        cameraName,
        details: 'Flush bloccato: fascia silenziosa attiva.'
      });
      return { skipped: true, reason: 'quiet_hours' };
    }
    const now = this._nowFn();
    for (const [k, item] of this.pendingWelcomeArrivals.entries()) {
      if (item.expiresAt <= now) {
        this.pendingWelcomeArrivals.delete(k);
      }
    }
    const people = Array.from(this.pendingWelcomeArrivals.values());
    this.pendingWelcomeArrivals.clear();
    if (people.length === 0) {
      this._emitWelcomeDiagnostic({
        trigger,
        outcome: 'skipped',
        reason: 'no_pending_arrivals',
        doorName,
        cameraName,
        details: 'Nessun arrivo Wi-Fi in coda.'
      });
      return { skipped: true, reason: 'no_pending_arrivals' };
    }
    const eligible = people.filter((p) => this.isPersonWelcomeToggleEnabled(p.person));
    if (eligible.length === 0) {
      this._emitWelcomeDiagnostic({
        trigger,
        outcome: 'skipped',
        reason: 'person_disabled',
        people: people.map((p) => p.person),
        doorName,
        cameraName,
        details: 'Tutte le persone in coda hanno il saluto individuale disabilitato.'
      });
      return { skipped: true, reason: 'person_disabled' };
    }

    this._lastDoorOpenedAt = 0;
    this._lastDoorMeta = null;

    const res = await this._speakWelcomeForPeople(eligible);
    if (res?.announced) {
      this._emitWelcomeDiagnostic({
        trigger,
        outcome: 'announced',
        reason: 'announced',
        people: eligible.map((p) => p.person),
        greeting: res.greeting,
        roomName: res.roomName,
        doorName,
        cameraName
      });
    } else if (res?.error) {
      this._emitWelcomeDiagnostic({
        trigger,
        outcome: 'error',
        reason: 'cast_error',
        people: eligible.map((p) => p.person),
        greeting: res.greeting,
        roomName: res.roomName,
        doorName,
        cameraName,
        details: res.error
      });
    }
    return res;
  }

  async handleDoorOpened(evt = {}) {
    const payload = (evt && evt.data && typeof evt.data === 'object') ? evt.data : (evt || {});
    const isCloseEvent = payload.isOpen === false;
    const requireDoorAndCamera = this.config.welcomeRequireDoorAndCamera === true;
    if (isCloseEvent && !requireDoorAndCamera) {
      return { skipped: true, reason: 'door_closed' };
    }
    const doorName = payload.name || "Porta d'Ingresso";
    if (!this.config.welcomeAnnouncementsEnabled) {
      this._emitWelcomeDiagnostic({
        trigger: 'door',
        outcome: 'skipped',
        reason: 'disabled',
        doorName,
        details: 'Annunci di benvenuto disabilitati.'
      });
      return { skipped: true, reason: 'disabled' };
    }
    if (!this.isWelcomeWithinActiveHours()) {
      this.pendingWelcomeArrivals.clear();
      this._lastDoorOpenedAt = 0;
      this._lastDoorMeta = null;
      this._emitWelcomeDiagnostic({
        trigger: 'door',
        outcome: 'skipped',
        reason: 'quiet_hours',
        doorName,
        details: 'Apertura porta in fascia silenziosa.'
      });
      return { skipped: true, reason: 'quiet_hours' };
    }

    const now = this._nowFn();
    this._lastDoorOpenedAt = now;
    this._lastDoorMeta = {
      id: payload.id || payload.doorId || 'porta_ingresso',
      name: doorName
    };

    for (const [k, item] of this.pendingWelcomeArrivals.entries()) {
      if (item.expiresAt <= now) {
        this.pendingWelcomeArrivals.delete(k);
      }
    }

    if (requireDoorAndCamera) {
      const camWindowMs = Number(this.config.welcomeDoorCameraWindowMs ?? 90000);
      this._emitWelcomeDiagnostic({
        trigger: 'door',
        outcome: 'queued',
        reason: isCloseEvent ? 'door_closed_armed_camera' : 'door_opened_armed_camera',
        doorName,
        details: `Porta "${doorName}" ${isCloseEvent ? 'chiusa' : 'aperta'}: finestra attiva (${Math.round(camWindowMs / 1000)}s) in attesa persona in Salone.`
      });
      return { armedDoorWindow: true, requireCameraAfterDoor: true, windowMs: camWindowMs };
    }

    if (this.pendingWelcomeArrivals.size > 0) {
      return this._schedulePendingFlush({ trigger: 'door', doorName });
    }

    const windowMs = Number(this.config.welcomeDoorWindowMs ?? 20000);
    this._emitWelcomeDiagnostic({
      trigger: 'door',
      outcome: 'queued',
      reason: 'door_window_opened',
      doorName,
      details: 'Porta aperta senza arrivi Wi-Fi in coda: finestra di ingresso attiva.'
    });
    return { armedDoorWindow: true, windowMs };
  }

  async handleCameraMotion(evt = {}) {
    const payload = (evt && evt.data && typeof evt.data === 'object') ? evt.data : (evt || {});
    const expectedRoom = String(this.config.welcomeCameraRoom || 'Salone').trim().toLowerCase();
    const evtTarget = String(payload.room || payload.cameraName || '').trim().toLowerCase();
    if (!evtTarget || (!evtTarget.includes(expectedRoom) && !expectedRoom.includes(evtTarget))) {
      return { skipped: true, reason: 'wrong_room' };
    }

    const cameraName = payload.cameraName || payload.room || 'Salone';
    if (!this.config.welcomeAnnouncementsEnabled) {
      this._emitWelcomeDiagnostic({
        trigger: 'camera',
        outcome: 'skipped',
        reason: 'disabled',
        cameraName,
        details: 'Annunci di benvenuto disabilitati.'
      });
      return { skipped: true, reason: 'disabled' };
    }
    if (!this.isWelcomeWithinActiveHours()) {
      this.pendingWelcomeArrivals.clear();
      this._emitWelcomeDiagnostic({
        trigger: 'camera',
        outcome: 'skipped',
        reason: 'quiet_hours',
        cameraName,
        details: 'Evento telecamera in fascia silenziosa.'
      });
      return { skipped: true, reason: 'quiet_hours' };
    }

    const camState = this._isWelcomeCameraInPrivacyMode();
    if (payload.privacyMode === true || camState.privacyMode === true) {
      this._emitWelcomeDiagnostic({
        trigger: 'camera',
        outcome: 'skipped',
        reason: 'camera_privacy_mode',
        cameraName,
        details: 'Telecamera Salone in Privacy Mode.'
      });
      return { skipped: true, reason: 'camera_privacy_mode' };
    }
    if (this.config.welcomeRequirePeopleOnly !== false) {
      if (payload.isPeople !== true && payload.eventName !== 'IsPeople') {
        this._emitWelcomeDiagnostic({
          trigger: 'camera',
          outcome: 'skipped',
          reason: 'not_person_event',
          cameraName,
          eventName: payload.eventName || 'IsMotion',
          details: `Evento ${payload.eventName || 'IsMotion'} ignorato (richiesto IsPeople).`
        });
        return { skipped: true, reason: 'not_person_event' };
      }
    }

    const now = this._nowFn();
    for (const [k, item] of this.pendingWelcomeArrivals.entries()) {
      if (item.expiresAt <= now) {
        this.pendingWelcomeArrivals.delete(k);
      }
    }
    if (this.pendingWelcomeArrivals.size === 0) {
      this._emitWelcomeDiagnostic({
        trigger: 'camera',
        outcome: 'skipped',
        reason: 'no_pending_arrivals',
        cameraName,
        eventName: payload.eventName || 'IsPeople',
        details: 'Rilevamento persona senza arrivi Wi-Fi in coda.'
      });
      return { skipped: true, reason: 'no_pending_arrivals' };
    }

    if (this.config.welcomeRequireDoorAndCamera === true && !this._isDoorCameraWindowActive(now)) {
      this._emitWelcomeDiagnostic({
        trigger: 'camera',
        outcome: 'skipped',
        reason: 'awaiting_door_event',
        cameraName,
        eventName: payload.eventName || 'IsPeople',
        details: 'Persona rilevata in Salone ma nessuna apertura/chiusura porta recente nella finestra attiva.'
      });
      return { skipped: true, reason: 'awaiting_door_event' };
    }

    return this._schedulePendingFlush({
      trigger: this.config.welcomeRequireDoorAndCamera === true ? 'camera_after_door' : 'camera',
      cameraName,
      doorName: this._lastDoorMeta?.name || null
    });
  }

  async _loadConfig() {
    if (!this.db || typeof this.db.get !== 'function') return;
    const saved = await this.db.get('nest-caster-config');
    if (saved && typeof saved === 'object') {
      Object.assign(this.config, saved);
    }
    this.config.welcomeEnabledByPerson = {
      alex: true,
      cinzia: true,
      ...this._normalizeWelcomeEnabledMap(this.config.welcomeEnabledByPerson)
    };
  }

  ensureDefaultChimes() {
    if (!fs.existsSync(this.soundsDir)) {
      fs.mkdirSync(this.soundsDir, { recursive: true });
    }

    const presets = {
      'chime.wav': createToneWavBuffer([{ freq: 587.33, ms: 130 }, { freq: 880.0, ms: 240 }]),
      'soft_bell.wav': createToneWavBuffer([{ freq: 523.25, ms: 160 }, { freq: 659.25, ms: 260 }]),
      'modern_reel.wav': createToneWavBuffer([{ freq: 587.33, ms: 90 }, { freq: 739.99, ms: 90 }, { freq: 880.0, ms: 210 }]),
      // Minimal valid silent/header MP3 fallback frame (MPEG1 Layer3 128kbps 44.1kHz)
      'chime.mp3': Buffer.from('fffb906400000000000000000000000000000000', 'hex')
    };

    for (const [name, buf] of Object.entries(presets)) {
      const target = path.join(this.soundsDir, name);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, buf);
      }
    }
  }

  listAvailableChimes() {
    this.ensureDefaultChimes();
    try {
      return fs.readdirSync(this.soundsDir).filter((f) => /\.(wav|mp3)$/i.test(f));
    } catch (_) {
      return ['chime.wav', 'chime.mp3', 'soft_bell.wav', 'modern_reel.wav'];
    }
  }

  saveCustomChime(filename, base64Data) {
    this.ensureDefaultChimes();
    const safeName = path.basename(String(filename || 'custom_chime.wav')).replace(/[^a-zA-Z0-9._-]/g, '_');
    const cleanB64 = String(base64Data || '').replace(/^data:audio\/[^;]+;base64,/, '');
    if (!cleanB64) throw new Error('Dati audio base64 mancanti');
    const target = path.join(this.soundsDir, safeName);
    fs.writeFileSync(target, Buffer.from(cleanB64, 'base64'));
    return safeName;
  }

  getConfig() {
    return {
      ...this.config,
      welcomeEnabledByPerson: { ...(this.config.welcomeEnabledByPerson || {}) },
      welcomePeople: this._buildWelcomePeopleList(),
      nestIps: this.securitySystem.getNestIps(),
      availableChimes: this.listAvailableChimes(),
      availableVoices: [
        { id: 'Aoede', label: 'Aoede — Femminile calda & naturale (stile Gemini)' },
        { id: 'Kore', label: 'Kore — Femminile chiara & equilibrata' },
        { id: 'Leda', label: 'Leda — Femminile giovane & leggera' },
        { id: 'Zephyr', label: 'Zephyr — Femminile brillante & amichevole' }
      ],
      pendingWelcomeArrivals: Array.from(this.pendingWelcomeArrivals.values()).map((x) => x.person),
      welcomeCameraPrivacyMode: this._isWelcomeCameraInPrivacyMode().privacyMode,
      welcomeWithinActiveHours: this.isWelcomeWithinActiveHours(),
      doorWindowActive: Boolean(this._isDoorWindowActive()),
      webhookUrl: '/api/google/fulfillment'
    };
  }

  async updateConfig(payload = {}) {
    if (payload.nestIps && typeof payload.nestIps === 'object') {
      await this.securitySystem.updateNestIps(payload.nestIps);
    }
    if (typeof payload.chimePreset === 'string' && payload.chimePreset.trim()) {
      this.config.chimePreset = payload.chimePreset.trim();
    }
    if (payload.followMeEnabled !== undefined) {
      this.config.followMeEnabled = Boolean(payload.followMeEnabled);
    }
    if (payload.respectBabySleep !== undefined) {
      this.config.respectBabySleep = Boolean(payload.respectBabySleep);
    }
    if (payload.welcomeAnnouncementsEnabled !== undefined) {
      this.config.welcomeAnnouncementsEnabled = Boolean(payload.welcomeAnnouncementsEnabled);
      if (this.config.welcomeAnnouncementsEnabled === false) {
        this.pendingWelcomeArrivals.clear();
      }
    }
    if (payload.welcomeEnabledByPerson && typeof payload.welcomeEnabledByPerson === 'object' && !Array.isArray(payload.welcomeEnabledByPerson)) {
      const normalized = this._normalizeWelcomeEnabledMap(payload.welcomeEnabledByPerson);
      this.config.welcomeEnabledByPerson = {
        ...(this.config.welcomeEnabledByPerson || {}),
        ...normalized
      };
      for (const [k, enabled] of Object.entries(normalized)) {
        if (enabled === false) {
          this.pendingWelcomeArrivals.delete(k);
        }
      }
    }
    if (typeof payload.welcomeRoom === 'string' && payload.welcomeRoom.trim()) {
      this.config.welcomeRoom = payload.welcomeRoom.trim();
    }
    if (typeof payload.welcomeChimePreset === 'string' && payload.welcomeChimePreset.trim()) {
      this.config.welcomeChimePreset = payload.welcomeChimePreset.trim();
    }
    if (payload.personGenders && typeof payload.personGenders === 'object') {
      this.config.personGenders = { ...(this.config.personGenders || {}), ...payload.personGenders };
    }
    if (payload.ttsEngine === 'gemini' || payload.ttsEngine === 'google_classic') {
      this.config.ttsEngine = payload.ttsEngine;
    }
    if (typeof payload.voiceName === 'string' && payload.voiceName.trim()) {
      const allowed = ['Aoede', 'Kore', 'Leda', 'Zephyr'];
      const trimmed = payload.voiceName.trim();
      this.config.voiceName = allowed.includes(trimmed) ? trimmed : trimmed;
    }
    if (typeof payload.voiceStyle === 'string') {
      this.config.voiceStyle = payload.voiceStyle.trim().slice(0, 220);
    }
    if (payload.welcomeRequireCamera !== undefined) {
      this.config.welcomeRequireCamera = Boolean(payload.welcomeRequireCamera);
    }
    if (typeof payload.welcomeCameraRoom === 'string' && payload.welcomeCameraRoom.trim()) {
      this.config.welcomeCameraRoom = payload.welcomeCameraRoom.trim();
    }
    if (payload.welcomeRequirePeopleOnly !== undefined) {
      this.config.welcomeRequirePeopleOnly = Boolean(payload.welcomeRequirePeopleOnly);
    }
    if (payload.welcomeFallbackOnPrivacy !== undefined) {
      this.config.welcomeFallbackOnPrivacy = Boolean(payload.welcomeFallbackOnPrivacy);
    }
    if (payload.welcomePendingTtlMs !== undefined && Number.isFinite(Number(payload.welcomePendingTtlMs))) {
      this.config.welcomePendingTtlMs = Math.max(60000, Math.min(3600000, Number(payload.welcomePendingTtlMs)));
    }
    if (payload.welcomeDualWindowMs !== undefined && Number.isFinite(Number(payload.welcomeDualWindowMs))) {
      this.config.welcomeDualWindowMs = Math.max(0, Math.min(10000, Number(payload.welcomeDualWindowMs)));
    }
    if (payload.welcomeDoorWindowMs !== undefined && Number.isFinite(Number(payload.welcomeDoorWindowMs))) {
      this.config.welcomeDoorWindowMs = Math.max(0, Math.min(120000, Math.round(Number(payload.welcomeDoorWindowMs))));
    }
    if (payload.welcomeRequireDoorAndCamera !== undefined) {
      this.config.welcomeRequireDoorAndCamera = Boolean(payload.welcomeRequireDoorAndCamera);
    }
    if (payload.welcomeDoorCameraWindowMs !== undefined && Number.isFinite(Number(payload.welcomeDoorCameraWindowMs))) {
      this.config.welcomeDoorCameraWindowMs = Math.max(10000, Math.min(300000, Math.round(Number(payload.welcomeDoorCameraWindowMs))));
    }
    if (payload.welcomeDebugNotificationsEnabled !== undefined) {
      this.config.welcomeDebugNotificationsEnabled = Boolean(payload.welcomeDebugNotificationsEnabled);
    }
    if (payload.welcomeQuietHoursEnabled !== undefined) {
      this.config.welcomeQuietHoursEnabled = Boolean(payload.welcomeQuietHoursEnabled);
    }
    if (payload.welcomeActiveStartHour !== undefined && Number.isFinite(Number(payload.welcomeActiveStartHour))) {
      this.config.welcomeActiveStartHour = Math.max(0, Math.min(23, Math.floor(Number(payload.welcomeActiveStartHour))));
    }
    if (payload.welcomeActiveEndHour !== undefined && Number.isFinite(Number(payload.welcomeActiveEndHour))) {
      this.config.welcomeActiveEndHour = Math.max(0, Math.min(23, Math.floor(Number(payload.welcomeActiveEndHour))));
    }
    if (payload.customChimeBase64) {
      const savedName = this.saveCustomChime(payload.customChimeName || 'custom_chime.wav', payload.customChimeBase64);
      this.config.chimePreset = savedName.replace(/\.(wav|mp3)$/i, '');
    }
    if (this.db && typeof this.db.set === 'function') {
      await this.db.set('nest-caster-config', this.config, false);
    }
    return this.getConfig();
  }

  _isBabyRoom(room = '') {
    const r = String(room || '').toLowerCase();
    return r.includes('cameretta') || r.includes('francesco');
  }

  resolveFollowMeTarget({ preferredRoom = null, respectBabySleep = true } = {}) {
    const protectBaby = respectBabySleep !== false;
    if (preferredRoom && (!protectBaby || !this._isBabyRoom(preferredRoom))) {
      return {
        targetRoom: preferredRoom,
        targetIp: this.securitySystem.resolveNestIp(preferredRoom),
        reason: 'preferred_room'
      };
    }

    const now = Date.now();
    const maxAgeMs = 15 * 60 * 1000;
    const candidates = [];

    // 1. Sensore Corridoio Hue (#40)
    const hueLast =
      this.hueLocal?.motionSensor?.motionChanged ||
      this.hueLocal?.motionSensor?.lastEventAt ||
      this.hueLocal?.motionSensor?.lastMotionAt ||
      this.hueLocal?.motionSensor?.lastUpdated;
    if (hueLast) {
      const ts = new Date(hueLast).getTime();
      if (Number.isFinite(ts) && now - ts <= maxAgeMs) {
        candidates.push({ room: 'Salone', ts, source: 'hue_corridor' });
      }
    }

    // 2. Telecamere (lastMotion negli ultimi 15 minuti)
    for (const cam of Object.values(this.securitySystem.cameras || {})) {
      const ts = cam.lastMotion ? new Date(cam.lastMotion).getTime() : NaN;
      if (Number.isFinite(ts) && now - ts <= maxAgeMs) {
        const room = cam.room || cam.name || 'Salone';
        if (!protectBaby || !this._isBabyRoom(room)) {
          candidates.push({ room, ts, source: `camera:${cam.id}` });
        }
      }
    }

    candidates.sort((a, b) => b.ts - a.ts);
    const chosen = candidates[0];
    const targetRoom = chosen ? chosen.room : 'Camera da letto';

    return {
      targetRoom,
      targetIp: this.securitySystem.resolveNestIp(targetRoom),
      reason: chosen ? chosen.source : 'fallback_default'
    };
  }

  async speak(text, {
    roomName = null,
    followMe = true,
    playChime = true,
    chimePreset = null,
    lang = 'it',
    ttsEngine = null,
    voiceName = null,
    styleInstruction = null
  } = {}) {
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      throw new Error('Testo da pronunciare mancante');
    }

    const guard = this.aiGateway.validateHardwareAction({ action: 'tts:announce', roomName, text: cleanText });
    if (guard && guard.allowed === false) {
      return { success: false, blocked: true, reason: guard.reason || 'Annuncio TTS bloccato dal guardrail.' };
    }

    const useFollowMe = followMe !== false && this.config.followMeEnabled;
    let { targetRoom, targetIp } = useFollowMe
      ? this.resolveFollowMeTarget({ preferredRoom: roomName, respectBabySleep: this.config.respectBabySleep })
      : {
          targetRoom: roomName || 'Camera da letto',
          targetIp: this.securitySystem.resolveNestIp(roomName || 'Camera da letto')
        };

    // Guardia Anti-Interruzione Film: se il target punta alla Soundbar durante TV/Cinema attivo, reindirizza su Nest Salone
    let cinemaGuardRedirected = false;
    const soundbarIp = String(process.env.SAMSUNG_SOUNDBAR_IP || '').trim();
    const isSoundbarTarget = Boolean(
      (soundbarIp && targetIp === soundbarIp) ||
      /soundbar|qs750/i.test(String(targetRoom || ''))
    );
    if (isSoundbarTarget) {
      let spEngine = this._spatialEngine;
      if (!spEngine) {
        try { spEngine = require('./spatial-engine'); } catch (_) { spEngine = null; }
      }
      let syncBox = this._hueSyncBox;
      if (!syncBox) {
        try { syncBox = require('./hue-sync-box'); } catch (_) { syncBox = null; }
      }
      let smartthings = null;
      try { smartthings = require('./smartthings'); } catch (_) { smartthings = null; }
      let samsungTvLocal = null;
      try { samsungTvLocal = require('./samsung-tv-local'); } catch (_) { samsungTvLocal = null; }
      const isCinemaOrTvActive =
        Boolean(spEngine?.lastTvState) ||
        Boolean(syncBox?.getState?.()?.syncActive) ||
        Boolean(smartthings?.getTvState?.()?.isOn) ||
        Boolean(samsungTvLocal?.getState?.()?.isOn);
      if (isCinemaOrTvActive) {
        targetRoom = 'Salone';
        targetIp = this.securitySystem.resolveNestIp('Salone');
        cinemaGuardRedirected = true;
      }
    }

    const chimeUrl = playChime ? this._resolveChimeUrl(chimePreset) : null;
    const activeEngine = ttsEngine || this.config.ttsEngine || 'gemini';
    const activeVoice = voiceName || this.config.voiceName || 'Aoede';
    const activeStyle = styleInstruction !== null && styleInstruction !== undefined
      ? String(styleInstruction)
      : (this.config.voiceStyle || '');

    const ssml = this.googleFulfillment.buildSsmlResponse(cleanText, { chimeUrl });
    const queueKey = String(targetIp || targetRoom || 'default');
    const prevQueue = this._roomQueues.get(queueKey) || Promise.resolve();

    let releaseTurn;
    const currentTurn = new Promise((resolve) => { releaseTurn = resolve; });
    this._roomQueues.set(queueKey, prevQueue.then(() => currentTurn, () => currentTurn));

    await prevQueue.catch(() => {});

    let castRes;
    try {
      castRes = await this.securitySystem.announceToNest(cleanText, {
        roomName: targetRoom,
        lang,
        skipGuardrail: true,
        chimeUrl,
        ttsEngine: activeEngine,
        voiceName: activeVoice,
        styleInstruction: activeStyle
      });
      const holdMs = this._estimateSpeechHoldMs(cleanText, Boolean(playChime));
      if (holdMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, holdMs));
      }
    } finally {
      releaseTurn();
      if (this._roomQueues.get(queueKey) === currentTurn) {
        this._roomQueues.delete(queueKey);
      }
    }

    if (castRes && castRes.blocked) {
      return { success: false, blocked: true, reason: castRes.reason };
    }

    return {
      success: true,
      targetRoom,
      targetIp,
      chimeUrl,
      ssml,
      text: cleanText,
      ttsEngine: castRes?.ttsEngine || activeEngine,
      voiceName: activeVoice,
      ...(cinemaGuardRedirected ? { cinemaGuardRedirected: true } : {})
    };
  }
}

const nestCaster = new NestCaster();
nestCaster.NestCaster = NestCaster;
module.exports = nestCaster;
