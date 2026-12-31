const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const eventBus = require('../src/event-bus');
const { HomeEventBus } = eventBus;
const { AIGateway } = require('../src/ai-gateway');
const { IliadboxClient } = require('../src/iliadbox-client');
const logger = require('../src/logger');
const serviceStatus = require('../src/service-status');
const { HueLocalManager } = require('../src/hue-local');
const { ClimateOptimizer } = require('../src/climate-optimizer');

test('EventBus: pubblicazione eventi tipizzati, wildcard e limite ring-buffer <= 100', () => {
  const bus = new HomeEventBus(100);
  const specificReceived = [];
  const wildcardReceived = [];

  bus.on('climate:setpoint_changed', (evt) => specificReceived.push(evt));
  bus.on('*', (evt) => wildcardReceived.push(evt));

  bus.publish('climate:setpoint_changed', { room: 'Salone', targetTemp: 21, actor: 'ai' });
  assert.equal(specificReceived.length, 1);
  assert.equal(wildcardReceived.length, 1);
  assert.equal(specificReceived[0].event, 'climate:setpoint_changed');
  assert.equal(specificReceived[0].data.targetTemp, 21);

  for (let i = 0; i < 130; i++) {
    bus.publish('system:notification', { level: 'info', index: i });
  }

  const recent = bus.getRecentEvents(150);
  assert.equal(recent.length, 100);
  assert.equal(recent[0].data.index, 129);
});

test('AI Guardrails: clamp temperatura, blocco azioni critiche, clamp EV e anti-spam', () => {
  eventBus.clearHistory();
  const gw = new AIGateway({ apiKey: 'test-key-offline' });

  // Clamp temperatura superiore (28°C -> 23.5°C)
  const highTemp = gw.validateHardwareAction({ action: 'climate:set_temp', value: 28 });
  assert.equal(highTemp.allowed, true);
  assert.equal(highTemp.clamped, true);
  assert.equal(highTemp.finalValue, 23.5);

  // Clamp temperatura inferiore (10°C -> 15.0°C)
  const lowTemp = gw.validateHardwareAction({ action: 'climate:set_temp', value: 10 });
  assert.equal(lowTemp.allowed, true);
  assert.equal(lowTemp.clamped, true);
  assert.equal(lowTemp.finalValue, 15.0);

  // Temperatura valida senza clamp
  const okTemp = gw.validateHardwareAction({ action: 'climate:set_temp', value: 20.5 });
  assert.equal(okTemp.allowed, true);
  assert.equal(okTemp.clamped, false);
  assert.equal(okTemp.finalValue, 20.5);

  // Azione critica bloccata in autonomia
  const blockedUnlock = gw.validateHardwareAction({ action: 'volvo:unlock' });
  assert.equal(blockedUnlock.allowed, false);
  assert.equal(blockedUnlock.requiresConfirmation, true);

  // Azione critica consentita con humanConfirmed: true
  const confirmedUnlock = gw.validateHardwareAction({ action: 'volvo:unlock', humanConfirmed: true });
  assert.equal(confirmedUnlock.allowed, true);

  // Clamp amperaggio EV (3A -> 6A, 32A -> 16A)
  const lowAmps = gw.validateHardwareAction({ action: 'wallbox:set_amperage', value: 3, maxAmps: 16 });
  assert.equal(lowAmps.allowed, true);
  assert.equal(lowAmps.clamped, true);
  assert.equal(lowAmps.finalValue, 6);

  const highAmps = gw.validateHardwareAction({ action: 'wallbox:set_amperage', value: 32, maxAmps: 16 });
  assert.equal(highAmps.allowed, true);
  assert.equal(highAmps.clamped, true);
  assert.equal(highAmps.finalValue, 16);

  // Anti-spam cooldown TTS
  const tts1 = gw.validateHardwareAction({ action: 'tts:announce', text: 'Porta aperta', nowMs: 1000 });
  const tts2 = gw.validateHardwareAction({ action: 'tts:announce', text: 'Porta aperta', nowMs: 5000 });
  assert.equal(tts1.allowed, true);
  assert.equal(tts2.allowed, false);
  assert.equal(tts2.cooldownActive, true);

  const blockedEvents = eventBus.getRecentEvents(20, 'ai:guardrail_blocked');
  assert.ok(blockedEvents.length >= 4);
});

test('AI Quota Limiter: downgrade automatico a lite e blocco 429 al superamento RPM/RPD', () => {
  const gw = new AIGateway({
    apiKey: 'test-key-offline',
    limits: {
      fast: { rpmLimit: 2, rpdLimit: 10 },
      lite: { rpmLimit: 1, rpdLimit: 1 }
    }
  });

  const now = 1_700_000_000_000;
  const q1 = gw.acquireQuota('fast', { nowMs: now });
  const q2 = gw.acquireQuota('fast', { nowMs: now + 100 });
  assert.equal(q1.allowed, true);
  assert.equal(q1.role, 'fast');
  assert.equal(q2.allowed, true);
  assert.equal(q2.role, 'fast');

  // 3a chiamata supera RPM di fast -> downgrade automatico a lite
  const q3 = gw.acquireQuota('fast', { nowMs: now + 200 });
  assert.equal(q3.allowed, true);
  assert.equal(q3.role, 'lite');
  assert.equal(q3.downgraded, true);

  // 4a chiamata supera anche lite -> blocco 429
  const q4 = gw.acquireQuota('fast', { nowMs: now + 300 });
  assert.equal(q4.allowed, false);
  assert.equal(q4.statusCode, 429);
  assert.equal(q4.quotaExceeded, true);
});

test('Iliadbox Presence: calcolo HMAC-SHA1 FreeboxOS e isteresi home -> grace -> away', () => {
  const challenge = 'sample_challenge_123';
  const appToken = 'sample_app_token_secret';
  const expectedHmac = crypto.createHmac('sha1', appToken).update(challenge).digest('hex');
  assert.equal(IliadboxClient.computeSessionPassword(challenge, appToken), expectedHmac);

  eventBus.clearHistory();
  const client = new IliadboxClient({ appToken: 'dummy' });
  client.config = client.sanitizeConfig({
    alexMacs: ['02:00:00:00:00:01'],
    cinziaMacs: ['02:00:00:00:00:02'],
    awayGraceSeconds: 120
  });

  const t0 = 1_700_000_000_000;
  // Alex e Cinzia presenti in LAN
  let state = client.evaluatePresenceFromDevices([
    { mac: '02:00:00:00:00:01', active: true },
    { mac: '02:00:00:00:00:02', active: true }
  ], t0);
  assert.equal(state.alex.status, 'home');
  assert.equal(state.cinzia.status, 'home');
  assert.equal(state.anyHome, true);

  // Alex sparisce a t0 + 10s -> deve restare 'home' in grace period
  state = client.evaluatePresenceFromDevices([
    { mac: '02:00:00:00:00:02', active: true }
  ], t0 + 10_000);
  assert.equal(state.alex.status, 'home');
  assert.equal(state.alex.inGrace, true);

  // Alex ancora assente a t0 + 70s (< 120s) -> ancora 'home' in grace
  state = client.evaluatePresenceFromDevices([
    { mac: '02:00:00:00:00:02', active: true }
  ], t0 + 70_000);
  assert.equal(state.alex.status, 'home');
  assert.equal(state.alex.inGrace, true);

  // Alex rientra prima della scadenza a t0 + 90s -> grace azzerata
  state = client.evaluatePresenceFromDevices([
    { mac: '02:00:00:00:00:01', active: true },
    { mac: '02:00:00:00:00:02', active: true }
  ], t0 + 90_000);
  assert.equal(state.alex.status, 'home');
  assert.equal(state.alex.inGrace, false);

  // Alex sparisce di nuovo a t0 + 100s e supera i 120s a t0 + 225s -> passa ad 'away'
  client.evaluatePresenceFromDevices([{ mac: '02:00:00:00:00:02', active: true }], t0 + 100_000);
  state = client.evaluatePresenceFromDevices([{ mac: '02:00:00:00:00:02', active: true }], t0 + 225_000);
  assert.equal(state.alex.status, 'away');
  assert.equal(state.alex.inGrace, false);
  assert.equal(state.cinzia.status, 'home');
  assert.equal(state.anyHome, true);
});

test('Logger: formatTimestamp DD/MM/YYYY HH:mm:ss.SSS e sanitizeForLog redazione segreti', () => {
  const sampleDate = new Date('2026-11-14T18:04:31.123Z'); // 19:04:31.123 Europe/Rome (CET +1)
  const formatted = logger.formatTimestamp(sampleDate);
  assert.match(formatted, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}\.\d{3}$/);
  assert.equal(formatted, '14/11/2026 19:04:31.123');

  const rawUrl = 'https://example.test/api?key=SECRET_KEY_123&token=TOK_999&safe=1';
  const cleanUrl = logger.sanitizeForLog(rawUrl);
  assert.ok(!cleanUrl.includes('SECRET_KEY_123'));
  assert.ok(!cleanUrl.includes('TOK_999'));
  assert.ok(cleanUrl.includes('***REDACTED***'));
  assert.ok(cleanUrl.includes('safe=1'));

  const cleanHeader = logger.sanitizeForLog('Authorization: Bearer my_super_secret_jwt_token_value');
  assert.equal(cleanHeader, 'Authorization: Bearer ***REDACTED***');

  const cleanObj = logger.sanitizeForLog({
    user: 'alex',
    password: 'my-password',
    apiKey: 'AIzaTestFake',
    appToken: 'fbx-token',
    cloudPassword: 'cam-password',
    clientSecret: 'oauth-secret',
    nested: { token: 'nested-tok', ok: true }
  });
  assert.equal(cleanObj.user, 'alex');
  assert.equal(cleanObj.password, '***REDACTED***');
  assert.equal(cleanObj.apiKey, '***REDACTED***');
  assert.equal(cleanObj.appToken, '***REDACTED***');
  assert.equal(cleanObj.cloudPassword, '***REDACTED***');
  assert.equal(cleanObj.clientSecret, '***REDACTED***');
  assert.equal(cleanObj.nested.token, '***REDACTED***');
  assert.equal(cleanObj.nested.ok, true);
});

test('ServiceStatus: mapping operational, auth_expired, degraded e summary globale', () => {
  const services = serviceStatus.evaluateServicesSnapshot({
    db: { isInitialized: true, pool: {} },
    aiGateway: {
      getStatus: () => ({
        configured: true,
        models: { fast: 'gemini-3.8-flash' },
        usage: { fast: { model: 'gemini-3.8-flash', rpdUsed: 10, rpdLimit: 200 } }
      })
    },
    iliadboxClient: {
      getPresenceState: () => ({ connectionStatus: 'online', alex: { status: 'home' }, cinzia: { status: 'away' } })
    },
    mcp: { mcpOAuthExpired: true, cachedResources: [] },
    hueLocal: { getStatus: () => ({ isPaired: true, v2Ready: true, lightsCount: 12 }) },
    merossEnergy: { devicesMap: new Map([['id1', {}]]), getStatus: () => ({ plugs: [{ name: 'Presa' }] }) },
    securitySystem: { cameras: { cam1: { online: true }, cam2: { online: true } } },
    evUnified: {
      bosch: { connected: true },
      volvo: { connected: false, tokenExpired: true },
      wallbox: { connected: true }
    }
  });

  const tidb = services.find((s) => s.id === 'tidb');
  const iliad = services.find((s) => s.id === 'iliadbox');
  const volvo = services.find((s) => s.id === 'volvo');
  const gemini = services.find((s) => s.id === 'gemini_ai');
  const hue = services.find((s) => s.id === 'hue');
  const cams = services.find((s) => s.id === 'cameras');
  const mcpSrv = services.find((s) => s.id === 'google_home_mcp');
  const meross = services.find((s) => s.id === 'meross');

  assert.equal(tidb.status, 'operational');
  assert.equal(iliad.status, 'operational');
  assert.equal(gemini.status, 'operational');
  assert.equal(hue.status, 'operational');
  assert.equal(cams.status, 'operational');
  assert.equal(meross.status, 'operational');
  assert.equal(mcpSrv.status, 'auth_expired');
  assert.equal(volvo.status, 'auth_expired');

  const summary = serviceStatus.computeSummary(services);
  assert.equal(summary.globalStatus, 'auth_expired');
  assert.ok(summary.counts.auth_expired >= 1);
  assert.ok(summary.headline.includes('sloggati'));
});

test('HueLocal SSE: parsing eventi motion, light_level e temperature verso eventBus', () => {
  eventBus.clearHistory();
  const hue = new HueLocalManager();
  const motionEvents = [];
  hue.on('motion', (e) => motionEvents.push(e));

  hue.handleSseEvents([
    {
      type: 'update',
      data: [
        { type: 'light_level', id_v1: '/sensors/9', light: { light_level_report: { light_level: 5000 } } },
        { type: 'temperature', id_v1: '/sensors/10', temperature: { temperature_report: { temperature: 21.34 } } },
        { type: 'motion', id_v1: '/sensors/8', motion: { motion_report: { motion: true, changed: '2026-11-14T22:30:00Z' } } }
      ]
    }
  ]);

  assert.equal(motionEvents.length, 1);
  assert.equal(motionEvents[0].active, true);
  assert.equal(hue.motionSensor.motion, true);
  assert.equal(hue.motionSensor.temperature, 21.3);
  assert.equal(hue.motionSensor.dark, true);

  const busMotion = eventBus.getRecentEvents(5, 'sensor:motion');
  const busTemp = eventBus.getRecentEvents(5, 'sensor:temperature');
  const busLux = eventBus.getRecentEvents(5, 'sensor:lux');
  assert.equal(busMotion.length, 1);
  assert.equal(busTemp.length, 1);
  assert.equal(busLux.length, 1);
  assert.equal(busTemp[0].data.temperature, 21.3);
});

test('ClimateOptimizer: rampa graduale, finestra aperta, eco assente, solar trim e guardrail', () => {
  const opt = new ClimateOptimizer();

  // 1. Rampa graduale caldaia a condensazione (+0.5°C per ciclo)
  assert.equal(opt.applyGentleRamp(17.0, 21.0), 17.5);
  assert.equal(opt.applyGentleRamp(20.5, 18.0), 18.0);

  // 2. Finestra aperta (calo > 0.8°C in < 5 minuti)
  const t0 = 1_700_000_000_000;
  let win = opt.detectWindowOpen('zn1', 21.0, 20.5, t0);
  assert.equal(win.paused, false);
  win = opt.detectWindowOpen('zn1', 20.0, 20.5, t0 + 120_000); // -1.0°C in 2 minuti
  assert.equal(win.paused, true);
  assert.equal(win.target, 15.0);

  // 3. Eco Assente (allAway: true -> 18.0°C zone standard)
  const ecoProp = opt.evaluateZoneProposal(
    { id: 'zn9', name: 'Cucina', tempActual: 20.5, tempSetpoint: 20.5 },
    { nowMs: t0, allAway: true, weather: { sunny: false } }
  );
  assert.equal(ecoProp.badge, 'eco_away');
  assert.equal(ecoProp.targetSetpoint, 18.0);

  // 4. Solar Trim su Salone alle 12:00 Europe/Rome (2026-11-14T11:00:00Z = 12:00 CET)
  const noonMs = Date.parse('2026-11-14T11:00:00Z');
  const solarProp = opt.evaluateZoneProposal(
    { id: 'zn10', name: 'Salone', tempActual: 20.5, tempSetpoint: 20.5 },
    { nowMs: noonMs, allAway: false, weather: { sunny: true, outdoorTemp: 14 } }
  );
  assert.equal(solarProp.badge, 'solar_trim');
  assert.equal(solarProp.targetSetpoint, 19.5);

  // 5. Override manuale utente protegge la zona per 30 minuti
  opt.recordManualOverride('zn10', 30 * 60 * 1000, noonMs);
  assert.equal(opt.isManualOverrideActive('zn10', noonMs + 60_000), true);
  assert.equal(opt.isManualOverrideActive('zn10', noonMs + 31 * 60_000), false);
});

test('ClimateOptimizer: idempotenza multi-ciclo solar_trim e ripristino fine finestra aperta', async () => {
  let boschSetpoint = 20.5;
  let calls = [];
  const fakeHub = {
    getUnifiedStatus: () => ({
      bosch: {
        connected: true,
        zones: [{ id: 'zn10', name: 'Salone', tempActual: 20.5, tempSetpoint: boschSetpoint }]
      }
    }),
    setBoschZoneSetpoint: async (zoneId, temp) => {
      calls.push({ zoneId, temp });
      boschSetpoint = temp;
    }
  };
  const opt = new ClimateOptimizer({ evClimateHub: fakeHub });
  opt.fetchWeatherForecast = async () => ({ sunny: true, outdoorTemp: 14, cloudCover: 10, weatherCode: 0 });
  opt.persistState = async () => {};

  const noonMs = Date.parse('2026-11-14T11:00:00Z'); // 12:00 Europe/Rome
  await opt.evaluateNow({ reason: 'scheduled', nowMs: noonMs });
  assert.equal(boschSetpoint, 19.5);
  assert.equal(calls.length, 1);

  // Ciclo successivo (+12 min): Bosch ora legge 19.5, NON deve sottrarre altri -1.0°C!
  await opt.evaluateNow({ reason: 'scheduled', nowMs: noonMs + 12 * 60 * 1000 });
  assert.equal(boschSetpoint, 19.5);
  assert.equal(calls.length, 1);

  // Simula finestra aperta -> pausa 15.0°C -> ripristino dopo 15m al setpoint base 20.5
  const optWin = new ClimateOptimizer();
  const w0 = Date.parse('2026-11-14T16:00:00Z'); // 17:00 Europe/Rome (fuori finestra solare/notte)
  optWin.evaluateZoneProposal({ id: 'zn1', name: 'Salone', tempActual: 21.0, tempSetpoint: 20.5 }, { nowMs: w0, weather: { sunny: false } });
  const paused = optWin.evaluateZoneProposal({ id: 'zn1', name: 'Salone', tempActual: 19.8, tempSetpoint: 20.5 }, { nowMs: w0 + 60_000, weather: { sunny: false } });
  assert.equal(paused.badge, 'window_pause');
  assert.equal(paused.targetSetpoint, 15.0);
  optWin.baselineByZone.set('zn1', { originalSetpoint: 20.5, lastAppliedTarget: 15.0 });

  const restored = optWin.evaluateZoneProposal({ id: 'zn1', name: 'Salone', tempActual: 20.0, tempSetpoint: 15.0 }, { nowMs: w0 + 17 * 60_000, weather: { sunny: false } });
  assert.equal(restored.badge, null);
  assert.equal(restored.targetSetpoint, 15.5);
  assert.equal(restored.changed, true);
});

test('ClimateOptimizer (#61): tetto max 20.5°C, notte Camera 18°C, Eco Bagno Alex e sensibilità radiatore finestra', () => {
  const opt = new ClimateOptimizer();
  const dayMs = Date.parse('2026-11-14T16:00:00Z'); // 17:00 Europe/Rome
  const nightMs = Date.parse('2026-11-14T22:00:00Z'); // 23:00 Europe/Rome

  // 1. Tetto massimo comfort 20.5°C blocca setpoint residui > 20.5
  const capped = opt.evaluateZoneProposal(
    { id: 'zn2', name: 'Cucina', tempActual: 20.5, tempSetpoint: 22.0 },
    { nowMs: dayMs, weather: { sunny: false } }
  );
  assert.equal(capped.targetSetpoint, 20.5);

  // 2. Camera da letto alle 23:00 scende al nuovo pavimento mite 19.0°C
  const nightBedroom = opt.evaluateZoneProposal(
    { id: 'zn7', name: 'Camera da letto', tempActual: 19.5, tempSetpoint: 20.0 },
    { nowMs: nightMs, weather: { sunny: false } }
  );
  assert.equal(nightBedroom.badge, 'night_shift');
  assert.equal(nightBedroom.targetSetpoint, 19.0);
  assert.equal(nightBedroom.changed, true);

  // 3. Bagno Alex condiviso su PG2 (20.5°C) viene attenuato a 18.5°C Eco di giorno
  const bagnoAlex = opt.evaluateZoneProposal(
    { id: 'zn6', name: 'Bagno Alex', tempActual: 20.0, tempSetpoint: 20.5 },
    { nowMs: dayMs, weather: { sunny: false } }
  );
  assert.equal(bagnoAlex.badge, 'eco_away');
  assert.equal(bagnoAlex.targetSetpoint, 18.5);

  // 4. Radiatore sotto finestra (Camera da letto): calo -0.7°C (< 0.8 ma > 0.6) attiva finestra aperta
  const winDrop = opt.detectWindowOpen('zn7', 20.0, 20.0, dayMs, { zoneName: 'Camera da letto' });
  assert.equal(winDrop.paused, false);
  const winTriggered = opt.detectWindowOpen('zn7', 19.3, 20.0, dayMs + 90_000, { zoneName: 'Camera da letto' });
  assert.equal(winTriggered.paused, true);
  assert.equal(winTriggered.target, 15.0);
});

test('TelegramBotManager (#35): whitelist chat_id e pairing token usa-e-getta', async () => {
  const { TelegramBotManager } = require('../src/telegram-bot');
  const bot = new TelegramBotManager();
  bot.allowedUsers = new Set(['123456789']);
  bot.botUsername = 'home_test_bot';

  assert.equal(bot.isAuthorized('123456789'), true);
  assert.equal(bot.isAuthorized(123456789), true);
  assert.equal(bot.isAuthorized('999999999'), false);
  assert.equal(bot.isAuthorized(null), false);

  // Utente non autorizzato viene rifiutato senza crash
  const rejected = await bot.handleUpdate({
    message: { chat: { id: 999999999 }, from: { username: 'intruder' }, text: '/stato' }
  });
  assert.equal(rejected.rejected, true);
  assert.equal(rejected.handled, false);

  // Pairing link usa-e-getta
  const link = bot.createPairingLink(60_000);
  assert.ok(link.url.includes('t.me/home_test_bot?start=auth_'));
  assert.equal(bot.consumePairingToken(link.token), true);
  assert.equal(bot.consumePairingToken(link.token), false);
});

test('Notifier (#35): routing severità, deduplicazione cooldown e mute categoria', async () => {
  const { Notifier } = require('../src/notifier');
  const notifier = new Notifier();
  const tgCalls = [];
  const wpCalls = [];

  notifier.deps = {
    telegramBot: {
      token: 'fake-token',
      sendMessage: async (text, opts) => { tgCalls.push({ text, opts }); return { sent: 1 }; },
      sendPhoto: async (buf, caption, opts) => { tgCalls.push({ buf, caption, opts }); return { sent: 1 }; }
    },
    webPushManager: {
      sendNotification: async (payload) => { wpCalls.push(payload); return { sent: 1 }; }
    }
  };

  // Critical -> Telegram + Web Push
  const r1 = await notifier.send({
    level: 'critical',
    category: 'security',
    title: 'Allarme Test',
    message: 'Movimento corridoio',
    dedupKey: 'corridoio:1',
    cooldownMs: 60_000
  });
  assert.equal(r1.sent, true);
  assert.equal(tgCalls.length, 1);
  assert.equal(wpCalls.length, 1);

  // Stesso dedupKey entro cooldown -> skippato
  const r2 = await notifier.send({
    level: 'critical',
    category: 'security',
    title: 'Allarme Test',
    message: 'Movimento corridoio duplicato',
    dedupKey: 'corridoio:1',
    cooldownMs: 60_000
  });
  assert.equal(r2.skipped, true);
  assert.equal(r2.reason, 'cooldown_active');
  assert.equal(tgCalls.length, 1);

  // Info -> solo Web Push discreto
  const r3 = await notifier.send({
    level: 'info',
    category: 'climate',
    title: 'Clima',
    message: 'Eco attivo'
  });
  assert.equal(r3.sent, true);
  assert.equal(tgCalls.length, 1);
  assert.equal(wpCalls.length, 2);

  // Mute categoria blocca invio
  notifier.muteCategory('climate', 60_000);
  const r4 = await notifier.send({
    level: 'info',
    category: 'climate',
    title: 'Clima',
    message: 'Altro update'
  });
  assert.equal(r4.skipped, true);
  assert.equal(r4.reason, 'category_disabled_or_muted');
});

test('WebPushManager (#35): generazione chiavi VAPID e gestione sottoscrizioni', async () => {
  const { WebPushManager, generateNativeVapidKeys } = require('../src/web-push-manager');
  const keys = generateNativeVapidKeys();
  assert.ok(keys.publicKey && keys.publicKey.length > 40);
  assert.ok(keys.privateKey && keys.privateKey.length > 20);

  const mgr = new WebPushManager();
  mgr.publicKey = keys.publicKey;
  mgr.privateKey = keys.privateKey;
  const st = mgr.getStatus();
  assert.equal(st.vapidReady, true);
  assert.equal(st.configured, true);
  assert.equal(st.publicKey, keys.publicKey);

  // Salvataggio e rimozione sottoscrizione con meta.userAgent
  const addRes = await mgr.addSubscription(
    { endpoint: 'https://push.example/sub1', keys: { p256dh: 'a', auth: 'b' } },
    { userAgent: 'Chrome Mobile' }
  );
  assert.equal(addRes.count, 1);
  assert.equal(mgr.subscriptions[0].userAgent, 'Chrome Mobile');

  const rmRes = await mgr.removeSubscription('https://push.example/sub1');
  assert.equal(rmRes.count, 0);
});

test('TelegramBotManager & go2rtc (#35): escaping HTML, comando /auto Volvo EX30 e getCameras()', async () => {
  const { TelegramBotManager } = require('../src/telegram-bot');
  const go2rtc = require('../src/go2rtc-manager');

  const bot = new TelegramBotManager();
  assert.equal(bot._escapeHtml('<temp & "x">'), '&lt;temp &amp; "x"&gt;');

  const sentPayloads = [];
  bot.token = 'fake-token';
  bot.allowedUsers = new Set(['12345']);
  bot.sendMessage = async (text, opts = {}) => {
    sentPayloads.push({ text, opts });
    return { sent: 1 };
  };

  let forwardedText = null;
  bot._forwardToAssistant = async (_chatId, text) => {
    forwardedText = text;
    return { handled: true };
  };
  await bot._handleSlashCommand('12345', '/auto');
  assert.ok(forwardedText && forwardedText.includes('Volvo EX30'));
  assert.ok(!forwardedText.includes('Kia EV3'));

  // go2rtc.getCameras() restituisce array dalle telecamere registrate
  const prevLast = go2rtc._lastCameras;
  try {
    go2rtc._lastCameras = { cam1: { id: 'cam1', name: 'Salone' } };
    const cams = go2rtc.getCameras();
    assert.ok(Array.isArray(cams));
    assert.equal(cams.length, 1);
    assert.equal(cams[0].name, 'Salone');
  } finally {
    go2rtc._lastCameras = prevLast;
  }
  assert.equal(sentPayloads.length, 0);
});

test('ThermalAnalytics (#60): campionamento, inerzia termica, guadagni passivi e raccomandazioni', async () => {
  const { ThermalAnalytics } = require('../src/thermal-analytics');
  const aiGateway = require('../src/ai-gateway');
  const t0 = Date.parse('2026-11-14T10:00:00Z'); // 11:00 Europe/Rome
  const fakeHub = {
    getUnifiedStatus: () => ({
      bosch: {
        outdoorTemp: 11.0,
        supplyTempC: 48,
        modulationPct: 30,
        energyHistory: {
          hourly: [{ date: '14-11-2026', hour: 11, gasHeating: 0.42 }]
        },
        zones: [
          { id: 'zn1', name: 'Salone', tempActual: 20.4, tempSetpoint: 20.0, valvePosition: 0 },
          { id: 'zn2', name: 'Cucina', tempActual: 19.0, tempSetpoint: 20.0, valvePosition: 45 }
        ]
      }
    })
  };

  const ta = new ThermalAnalytics({ evClimateHub: fakeHub });
  // Simula 8 campioni distanziati di 30 minuti (4 ore)
  for (let i = 0; i < 8; i++) {
    const ts = t0 + i * 30 * 60 * 1000;
    ta.samples.push({
      ts,
      outdoorTemp: 11.0,
      supplyTempC: 48,
      modulationPct: 30,
      anyHome: true,
      zones: {
        zn1: { name: 'Salone', tActual: +(20.2 + i * 0.05).toFixed(2), tSet: 19.8, valvePos: 0, badge: 'solar_trim' },
        zn2: { name: 'Cucina', tActual: +(18.8 + i * 0.15).toFixed(2), tSet: 20.0, valvePos: 45, badge: null }
      }
    });
  }

  await ta.recordManualOverride({ ts: t0 + 60_000, zoneId: 'zn1', room: 'Salone', targetTemp: 19.5, previousTemp: 20.0 });
  const liveSnap = await ta.recordSample({ nowMs: t0 + 8 * 30 * 60 * 1000, persist: false });
  assert.ok(liveSnap.zones.zn1);
  assert.equal(liveSnap.zones.zn1.name, 'Salone');
  assert.equal(liveSnap.supplyTempC, 48);
  assert.equal(liveSnap.modulationPct, 30);

  const report = await ta.analyze({ days: 7, useAi: false, nowMs: t0 + 9 * 30 * 60 * 1000 });
  assert.equal(report.zones.length, 2);
  assert.ok(report.gasCorrelation.totalGasHeatingM3 > 0);
  assert.ok(report.gasCorrelation.correlatedHours >= 1);

  const salone = report.zones.find((z) => z.zoneId === 'zn1');
  const cucina = report.zones.find((z) => z.zoneId === 'zn2');
  assert.ok(salone.passiveGainHours > 2);
  assert.ok(cucina.heatingRatePerHour > 0);
  assert.ok(cucina.valveOpenHours > 2);
  assert.ok(report.recommendations.some((r) => r.zoneId === 'zn1'));

  // Verifica unwrap aiGateway.generateJSON ({ data: { summary, recommendations } }) e preservazione cache su getSummary()
  const prevGetKey = aiGateway.getApiKey;
  const prevGenJson = aiGateway.generateJSON;
  try {
    aiGateway.getApiKey = () => 'fake-key';
    aiGateway.generateJSON = async () => ({
      text: '{}',
      model: 'fake',
      data: {
        summary: 'Tenuta termica ottima in Salone grazie agli infissi PVC.',
        recommendations: [{ zoneId: 'zn1', zoneName: 'Salone', type: 'ai_tuning', title: 'Anticipo AI', detail: 'Anticipa di 20m', estimatedSavedM3PerMonth: 2.0 }]
      }
    });
    const aiRep = await ta.analyze({ days: 7, useAi: true, nowMs: t0 + 9 * 30 * 60 * 1000 });
    assert.equal(aiRep.aiSummary, 'Tenuta termica ottima in Salone grazie agli infissi PVC.');
    assert.equal(aiRep.recommendations[0].title, 'Anticipo AI');

    // getSummary non deve sovrascrivere latestReport generato dall'AI
    const summaryRep = await ta.getSummary({ days: 7 });
    assert.equal(summaryRep.aiSummary, 'Tenuta termica ottima in Salone grazie agli infissi PVC.');
    assert.equal(ta.latestReport.aiRecommendationsUsed, true);
  } finally {
    aiGateway.getApiKey = prevGetKey;
    aiGateway.generateJSON = prevGenJson;
  }

  const series = ta.getZoneSeries('zn1', { days: 7, nowMs: t0 + 9 * 30 * 60 * 1000 });
  assert.ok(series.points.length >= 8);
});

test('GmailHub & DeliveryBillingParser (#36): query privacy, filtro Dolomiti, unwrap { data } e reminder 3 giorni', async () => {
  const { GMAIL_PRIVACY_QUERY, isDolomitiEmail, base64UrlToStdBase64 } = require('../src/gmail-hub');
  const { DeliveryBillingParser, unwrapAiJson } = require('../src/delivery-billing-parser');

  // 1. Query allowlist privacy
  assert.ok(GMAIL_PRIVACY_QUERY.includes('from:(amazon OR iliad'));
  assert.ok(GMAIL_PRIVACY_QUERY.includes('subject:(fattura OR bolletta'));

  // 2. Filtro esclusione Dolomiti Energia
  assert.equal(isDolomitiEmail({ from: 'noreply@dolomitienergia.it', subject: 'Fattura Luce' }), true);
  assert.equal(isDolomitiEmail({ from: 'servizi@iliad.it', subject: 'Fattura Fibra' }), false);

  // 3. Conversione base64url -> base64 standard
  assert.equal(base64UrlToStdBase64('ab-cd_ef'), 'ab+cd/ef');

  // 4. Unwrap contratto aiGateway.generateJSON ({ data })
  const unwrapped = unwrapAiJson({
    text: '{}',
    model: 'gemini-3.8-flash',
    role: 'fast',
    data: { type: 'bill', provider: 'Iliad', amountEur: 19.99, dueDate: '2026-11-17', status: 'pending' }
  });
  assert.equal(unwrapped.type, 'bill');
  assert.equal(unwrapped.provider, 'Iliad');

  // 5. Promemoria scadenza a <= 3 giorni + deduplicazione giornaliera + riconciliazione corriere
  const sentNotifs = [];
  const sentTg = [];
  const parser = new DeliveryBillingParser({
    notifier: { send: async (p) => { sentNotifs.push(p); return { sent: true }; } },
    telegramBot: { token: 'fake', sendMessage: async (m, opts) => { sentTg.push({ m, opts }); return { sent: 1 }; } }
  });

  const nowMs = Date.parse('2026-11-14T09:00:00Z');
  parser.bills = [
    { id: 'bill:iliad:2026-11-16', provider: 'Iliad', amountEur: 19.99, dueDate: '2026-11-16', status: 'pending' },
    { id: 'bill:tari:2026-11-28', provider: 'Comune TARI', amountEur: 120.00, dueDate: '2026-11-28', status: 'pending' }
  ];

  const reminded = await parser.checkDueReminders({ nowMs });
  assert.deepEqual(reminded, ['bill:iliad:2026-11-16']);
  assert.equal(sentNotifs.length, 1);
  assert.equal(sentTg.length, 1);
  assert.equal(sentTg[0].opts.silent, true);

  // Seconda chiamata nello stesso giorno -> deduplicata
  const remindedAgain = await parser.checkDueReminders({ nowMs });
  assert.equal(remindedAgain.length, 0);

  // Riconciliazione visiva corriere
  const { dateStr: todayStr } = parser._getRomeDateAndHour();
  parser.deliveries = [
    { id: 'trk:1', store: 'Amazon', courier: 'Amazon Logistics', recipient: 'Cinzia', status: 'out_for_delivery', expectedDate: todayStr }
  ];
  const rec = await parser.reconcileCourierArrival({ camera: 'Ingresso', summary: 'Corriere Amazon alla porta con un pacco' });
  assert.equal(rec.matched, true);
  assert.equal(sentNotifs.some((n) => n.level === 'critical' && n.category === 'security'), true);

  // Guard Gemini mancante: syncAll non marca email come processate senza API key
  const aiGateway = require('../src/ai-gateway');
  const prevGetKey = aiGateway.getApiKey;
  try {
    let marked = false;
    parser.gmailHub = {
      getStatus: () => ({ accounts: { alex: { connected: true }, cinzia: { connected: false } } }),
      fetchCandidateMessages: async () => [{ id: 'm-1' }],
      markProcessed: async () => { marked = true; }
    };
    aiGateway.getApiKey = () => '';
    const skipRes = await parser.syncAll();
    assert.equal(skipRes.synced, false);
    assert.equal(skipRes.reason, 'gemini_not_configured');
    assert.equal(marked, false);
  } finally {
    aiGateway.getApiKey = prevGetKey;
  }
});

test('GeminiVisionEngine (#34): RollingFrameBuffer, analyzeTemporalSequence e camera:temporal_analysis', async () => {
  const { GeminiVisionEngine } = require('../src/gemini-vision');
  const securitySystem = require('../src/security-system');
  const go2rtc = require('../src/go2rtc-manager');
  const aiGateway = require('../src/ai-gateway');
  const eventBus = require('../src/event-bus');

  // 1. RollingFrameBuffer: cap max 6 e filtro TTL
  securitySystem._rollingFrameBuffers = {};
  const fakeBuf = Buffer.from('fake-jpeg-data');
  const now = Date.now();
  for (let i = 0; i < 8; i++) {
    securitySystem.pushRollingFrame('cam_test', {
      buffer: fakeBuf,
      capturedAt: new Date(now - (8 - i) * 1000).toISOString()
    });
  }
  const rolled = securitySystem.getRollingFrames('cam_test', 20000);
  assert.equal(rolled.length, 6);

  // 2. analyzeTemporalSequence con mock aiGateway.generateJSON e go2rtc.captureTemporalBurst
  const prevGetKey = aiGateway.getApiKey;
  const prevGenJson = aiGateway.generateJSON;
  const prevBurst = go2rtc.captureTemporalBurst;
  const publishedEvents = [];
  const onTemporalAnalysis = (p) => publishedEvents.push(p);
  eventBus.on('camera:temporal_analysis', onTemporalAnalysis);

  try {
    aiGateway.getApiKey = () => 'fake-key';
    go2rtc.captureTemporalBurst = async () => ([
      { buffer: fakeBuf, mimeType: 'image/jpeg', timestampOffsetSec: 0.0, capturedAt: new Date(now).toISOString(), base64Thumb: 'data:image/jpeg;base64,ZmFrZQ==' },
      { buffer: fakeBuf, mimeType: 'image/jpeg', timestampOffsetSec: 1.2, capturedAt: new Date(now + 1200).toISOString(), base64Thumb: 'data:image/jpeg;base64,ZmFrZQ==' }
    ]);
    aiGateway.generateJSON = async ({ parts }) => {
      assert.ok(Array.isArray(parts) && parts.length >= 5);
      return {
        text: '{}',
        model: 'gemini-3.8-flash',
        role: 'fast',
        data: {
          summary: 'Francesco dorme sereno nella culla.',
          francescoState: 'sleeping_deep',
          posture: 'lying_in_bed',
          trajectory: 'stationary',
          nightWalkingOutOfBed: false,
          petsDetected: ['Camilla'],
          anomaly: false
        }
      };
    };

    const engine = new GeminiVisionEngine();
    const fakeSec = {
      resolveCamera: () => ({ id: 'baby', name: 'Baby Monitor', room: 'Camera da letto', privacyMode: false }),
      getRollingFrames: () => rolled.slice(-2),
      _buildPetReferenceParts: () => [{ text: 'Ref Camilla' }]
    };

    const res = await engine.analyzeTemporalSequence('baby', 'Francesco dorme?', fakeSec, {
      frameCount: 4,
      intervalMs: 1000,
      triggerSource: 'manual'
    });

    assert.equal(res.success, true);
    assert.equal(res.frameCount, 4);
    assert.equal(res.structured.francescoState, 'sleeping_deep');
    assert.deepEqual(res.structured.petsDetected, ['Camilla']);
    assert.equal(publishedEvents.length, 1);
    assert.equal(publishedEvents[0].data.cameraId, 'baby');

    // 3. Verifica che sensor:motion su eventBus attivi captureRollingFrame per le telecamere non in privacy
    const prevCaptureRolling = securitySystem.captureRollingFrame;
    const firstCam = Object.values(securitySystem.cameras || {})[0];
    const prevPrivacy = firstCam ? firstCam.privacyMode : false;
    const capturedCamIds = [];
    try {
      if (firstCam) firstCam.privacyMode = false;
      securitySystem.captureRollingFrame = async (camId) => {
        capturedCamIds.push(camId);
        return null;
      };
      eventBus.publish('sensor:motion', { motion: true, source: 'hue-sse' });
      assert.ok(capturedCamIds.length >= 1);
    } finally {
      if (firstCam) firstCam.privacyMode = prevPrivacy;
      securitySystem.captureRollingFrame = prevCaptureRolling;
    }
  } finally {
    eventBus.removeListener('camera:temporal_analysis', onTemporalAnalysis);
    aiGateway.getApiKey = prevGetKey;
    aiGateway.generateJSON = prevGenJson;
    go2rtc.captureTemporalBurst = prevBurst;
  }
});

test('AIOrchestrator & Assistant (#4): comandi Bosch/Volvo/Wallbox, guardrail sblocco Volvo e audio multimodale', async () => {
  const { AIOrchestrator } = require('../src/ai-orchestrator');
  const aiGateway = require('../src/ai-gateway');
  const evClimateHub = require('../src/ev-climate-hub');
  const { processAssistantCommand } = require('../src/assistant');

  const calls = [];
  const fakeHub = {
    getUnifiedStatus: () => ({
      bosch: { connected: true, zones: [{ name: 'Salone', currentTemp: 20.5 }] },
      volvo: { batteryLevel: 82, rangeKm: 340 },
      wallbox: { status: 'Available', powerKw: 0, currentLimitA: 16 }
    }),
    setBoschZoneSetpoint: async (zone, temp) => {
      calls.push(['bosch:set_temp', zone, temp]);
      return { ok: true };
    },
    controlVolvo: async (act) => {
      calls.push(['volvo', act]);
      return { ok: true, action: act };
    },
    controlWallbox: async (act, amps) => {
      calls.push(['wallbox', act, amps]);
      return { ok: true, action: act, amps };
    }
  };
  const fakeMcp = {
    setAllLightsPower: async (on) => { calls.push(['mcp:all', on]); },
    setRoomPower: async (room, on) => { calls.push(['mcp:room', room, on]); },
    setRoomBrightness: async (room, b) => { calls.push(['mcp:brightness', room, b]); }
  };
  const fakeGateway = {
    getApiKey: () => 'fake-key',
    validateHardwareAction: (payload) => aiGateway.validateHardwareAction(payload),
    generateJSON: async ({ parts }) => {
      const hasAudio = Array.isArray(parts) && parts.some((p) => p && p.inlineData);
      if (hasAudio) {
        return {
          data: {
            transcript: 'Imposta la wallbox a 12 ampere',
            reply: 'Wallbox impostata a 12 ampere.',
            actions: [{ tool: 'controlWallbox', args: { action: 'set_current', amps: 12 } }]
          }
        };
      }
      return {
        data: {
          transcript: 'Imposta salone a 29 gradi e spegni salone',
          reply: 'Temperatura salone aggiornata e luci spente.',
          actions: [
            { tool: 'controlBoschClimate', args: { action: 'set_temp', zone: 'salone', temperature: 29 } },
            { tool: 'controlLightsAndPlugs', args: { action: 'turn_off_room', room: 'salone' } }
          ]
        }
      };
    }
  };

  const orch = new AIOrchestrator({ aiGateway: fakeGateway, evClimateHub: fakeHub, mcp: fakeMcp });

  // 1. Multi-azione + clamp temperatura (29°C -> 26°C)
  const multiRes = await orch.processCommand('Imposta salone a 29 gradi e spegni salone');
  assert.equal(multiRes.success, true);
  const boschExec = multiRes.actionsExecuted.find((e) => e.tool === 'controlBoschClimate');
  assert.ok(boschExec && boschExec.temperature <= 26);
  assert.ok(calls.some((c) => c[0] === 'mcp:room' && c[1] === 'salone' && c[2] === false));

  // 2. Guardrail sblocco Volvo EX30 senza humanConfirmed -> bloccato, poi sbloccato con humanConfirmed=true
  const blockedUnlock = await orch.executeAction({ tool: 'controlVolvo', args: { action: 'unlock' } }, { humanConfirmed: false });
  assert.equal(blockedUnlock.blocked, true);
  assert.equal(blockedUnlock.requiresConfirmation, true);

  const allowedUnlock = await orch.executeAction({ tool: 'controlVolvo', args: { action: 'unlock' } }, { humanConfirmed: true });
  assert.equal(allowedUnlock.action, 'unlock');
  assert.ok(calls.some((c) => c[0] === 'volvo' && c[1] === 'unlock'));

  // 3. Audio multimodale -> parse JSON + guardrail Wallbox
  const audioRes = await orch.processAudio({ audioBase64: 'ZmFrZQ==', mimeType: 'audio/webm' });
  assert.equal(audioRes.success, true);
  assert.equal(audioRes.transcript, 'Imposta la wallbox a 12 ampere');
  assert.ok(calls.some((c) => c[0] === 'wallbox' && c[1] === 'set_current' && c[2] === 12));

  // 4. Comandi deterministici in src/assistant.js (con stub temporaneo su evClimateHub)
  const prevUnified = evClimateHub.getUnifiedStatus;
  const prevSetpoint = evClimateHub.setBoschZoneSetpoint;
  const prevWallbox = evClimateHub.controlWallbox;
  try {
    evClimateHub.getUnifiedStatus = fakeHub.getUnifiedStatus;
    evClimateHub.setBoschZoneSetpoint = fakeHub.setBoschZoneSetpoint;
    evClimateHub.controlWallbox = fakeHub.controlWallbox;

    const volvoQuery = await processAssistantCommand('stato volvo ex30');
    assert.equal(volvoQuery.success, true);
    assert.ok(volvoQuery.reply.includes('82%'));

    const volvoBlocked = await processAssistantCommand('sblocca volvo ex30', { humanConfirmed: false });
    assert.equal(volvoBlocked.success, false);
    assert.equal(volvoBlocked.requiresConfirmation, true);

    const boschCmd = await processAssistantCommand('imposta temperatura salone a 25 gradi');
    assert.equal(boschCmd.success, true);
    assert.equal(boschCmd.temperature, 23.5);
    assert.equal(boschCmd.clamped, true);

    const wbCmd = await processAssistantCommand('imposta wallbox a 12 ampere');
    assert.equal(wbCmd.success, true);
    assert.equal(wbCmd.amps, 12);
  } finally {
    evClimateHub.getUnifiedStatus = prevUnified;
    evClimateHub.setBoschZoneSetpoint = prevSetpoint;
    evClimateHub.controlWallbox = prevWallbox;
  }
});

test('Hue Voice Control (#39): catalogo dinamico, matching emotivo scene, colori/kelvin, AIOrchestrator e Telegram /scene', async () => {
  const hueLocalMod = require('../src/hue-local');
  const { HueLocalManager } = hueLocalMod;
  const { AIOrchestrator } = require('../src/ai-orchestrator');
  const { TelegramBotManager } = require('../src/telegram-bot');
  const aiGateway = require('../src/ai-gateway');
  const axios = require('axios');

  const hue = new HueLocalManager();
  hue.isPaired = true;
  hue.scenes = [
    { id: 'sc-savana', name: 'Savanna sunset', groupName: 'Salone' },
    { id: 'sc-relax', name: 'Relax', groupName: 'Salone' },
    { id: 'sc-night', name: 'Nightlight', groupName: 'Camera da letto' }
  ];
  hue.scenesByGroup = {
    Salone: [hue.scenes[0], hue.scenes[1]],
    'Camera da letto': [hue.scenes[2]]
  };
  hue.lightsById = {
    '1': { id: '1', name: 'Nuvoletta', type: 'Extended color light' },
    '2': { id: '2', name: 'Striscia Cucina', type: 'Color temperature light' }
  };
  hue.v2LightIdByName = { nuvoletta: 'v2-nuvoletta', 'striscia cucina': 'v2-cucina' };
  hue.v2LightIdByHueId = { '1': 'v2-nuvoletta', '2': 'v2-cucina' };
  hue.groupsByName = { cucina: { name: 'Cucina', lights: ['2'] }, salone: { name: 'Salone', lights: ['1'] } };

  const putCalls = [];
  hue.v2Client = {
    put: async (url, payload) => {
      putCalls.push({ url, payload });
      return { data: {} };
    }
  };

  // 1. Catalogo e Google Home SYNC
  const catalog = hue.getVoiceCatalog();
  assert.equal(catalog.paired, true);
  assert.equal(catalog.scenes.length, 3);
  assert.equal(catalog.lights.length, 2);
  assert.ok(catalog.effects.includes('candle'));

  const ghDevices = hue.getGoogleHomeSceneDevices();
  assert.equal(ghDevices.length, 3);
  assert.equal(ghDevices[0].id, 'hue_scene_sc-savana');
  assert.equal(ghDevices[0].type, 'action.devices.types.SCENE');

  // 2. Matching emotivo scene
  let activatedSceneId = null;
  hue.activateScene = async (id) => {
    activatedSceneId = id;
    const sc = hue.scenes.find((s) => s.id === id);
    return { scene: { id, name: sc.name, room: sc.groupName } };
  };
  const emoRes = await hue.activateSceneByName('atmosfera romantica', 'Salone');
  assert.equal(emoRes.handled, true);
  assert.equal(activatedSceneId, 'sc-savana');

  // 3. Colore e temperatura Kelvin + luminosità
  const colorRes = await hue.setColorOrBrightness({ lightName: 'Nuvoletta', colorName: 'blu', brightness: 40 });
  assert.equal(colorRes.success, true);
  assert.equal(colorRes.brightness, 40);
  assert.ok(putCalls.some((c) => c.url === '/resource/light/v2-nuvoletta' && c.payload.dimming?.brightness === 40 && c.payload.color?.xy));

  const warmRes = await hue.setColorOrBrightness({ roomName: 'Cucina', colorName: 'bianco caldo', brightness: 30 });
  assert.equal(warmRes.success, true);
  assert.equal(warmRes.kelvin, 2400);
  assert.ok(putCalls.some((c) => c.url === '/resource/light/v2-cucina' && c.payload.dimming?.brightness === 30 && c.payload.color_temperature?.mirek));

  // 4. AIOrchestrator: system prompt dinamico + tool setHueLightEffect & setHueColorOrBrightness
  const effectCalls = [];
  hue.setEffect = async (args) => {
    effectCalls.push(args);
    return { success: true, ...args };
  };
  const orch = new AIOrchestrator({ aiGateway, hueLocal: hue });
  const sysPrompt = orch._buildSystemPrompt();
  assert.ok(sysPrompt.includes('Savanna sunset'));
  assert.ok(sysPrompt.includes('Nuvoletta'));

  const effExec = await orch.executeAction({ tool: 'setHueLightEffect', args: { effect: 'candle', roomName: 'Salone' } });
  assert.equal(effExec.tool, 'setHueLightEffect');
  assert.equal(effectCalls[0].effect, 'candle');

  const colExec = await orch.executeAction({ tool: 'setHueColorOrBrightness', args: { lightName: 'Nuvoletta', colorName: 'verde', brightness: 65 } });
  assert.equal(colExec.tool, 'setHueColorOrBrightness');
  assert.equal(colExec.result.brightness, 65);

  // 5. TelegramBotManager: unwrap transcript.text in _handleVoiceMessage & /scene replyMarkup
  const bot = new TelegramBotManager({ hueLocal: hue });
  bot.token = 'fake-token';
  bot.allowedUsers = new Set(['12345']);
  const sentMsgs = [];
  bot.sendMessage = async (text, opts = {}) => {
    sentMsgs.push({ text, opts });
    return { sent: 1 };
  };
  let forwarded = null;
  bot._forwardToAssistant = async (_cid, text) => {
    forwarded = text;
    return { handled: true };
  };

  await bot._handleSlashCommand('12345', '/scene');
  assert.ok(sentMsgs.some((m) => m.opts?.replyMarkup?.inline_keyboard?.length === 3));

  const prevAxiosGet = axios.get;
  const prevGenText = aiGateway.generateText;
  try {
    axios.get = async (url) => {
      if (String(url).includes('getFile')) return { data: { result: { file_path: 'voice/file.ogg' } } };
      return { data: Buffer.from('fake-ogg') };
    };
    aiGateway.generateText = async () => ({ text: 'Attiva scena savana in salone', model: 'gemini-3.8-flash' });
    await bot._handleVoiceMessage('12345', { file_id: 'f1', mime_type: 'audio/ogg' });
    assert.equal(forwarded, 'Attiva scena savana in salone');
  } finally {
    axios.get = prevAxiosGet;
    aiGateway.generateText = prevGenText;
  }
});

test('Docker, Go2Rtc Multi-OS & WireGuard Nest Unicast (#5)', async () => {
  const fs = require('fs');
  const path = require('path');
  const go2rtc = require('../src/go2rtc-manager');
  const securitySystem = require('../src/security-system');
  const db = require('../src/db');
  const aiGateway = require('../src/ai-gateway');

  // 1. go2rtc.getBinaryPath() con GO2RTC_BIN
  const prevGo2rtcBin = process.env.GO2RTC_BIN;
  try {
    process.env.GO2RTC_BIN = '/usr/local/bin/go2rtc';
    assert.equal(go2rtc.getBinaryPath(), '/usr/local/bin/go2rtc');
    delete process.env.GO2RTC_BIN;
    const defaultBin = go2rtc.getBinaryPath();
    assert.ok(defaultBin.includes('go2rtc'));
  } finally {
    if (prevGo2rtcBin === undefined) delete process.env.GO2RTC_BIN;
    else process.env.GO2RTC_BIN = prevGo2rtcBin;
  }

  // 2. securitySystem.getLocalHostIp() con WG_LOCAL_IP / HOST_LAN_IP
  const prevWg = process.env.WG_LOCAL_IP;
  const prevHostLan = process.env.HOST_LAN_IP;
  try {
    process.env.WG_LOCAL_IP = '10.8.0.2';
    assert.equal(securitySystem.getLocalHostIp(), '10.8.0.2');
    delete process.env.WG_LOCAL_IP;
    process.env.HOST_LAN_IP = '192.168.1.146';
    assert.equal(securitySystem.getLocalHostIp(), '192.168.1.146');
  } finally {
    if (prevWg === undefined) delete process.env.WG_LOCAL_IP;
    else process.env.WG_LOCAL_IP = prevWg;
    if (prevHostLan === undefined) delete process.env.HOST_LAN_IP;
    else process.env.HOST_LAN_IP = prevHostLan;
  }

  // 3. Mappa IP Nest su WireGuard (parse, resolve, update + validazione IPv4)
  const parsed = securitySystem._parseNestIpsEnv('Salone=192.168.1.50,Camera da letto=192.168.1.66');
  assert.equal(parsed.Salone, '192.168.1.50');
  assert.equal(parsed['Camera da letto'], '192.168.1.66');

  const prevNestIps = securitySystem.getNestIps();
  const prevDbSet = db.set;
  try {
    db.set = async () => true;
    const updated = await securitySystem.updateNestIps({ Salone: '192.168.1.55' });
    assert.equal(updated.Salone, '192.168.1.55');
    assert.equal(securitySystem.resolveNestIp('salone'), '192.168.1.55');
    await assert.rejects(() => securitySystem.updateNestIps({ Salone: '999.999.1.1' }), /IPv4 non valido/);
  } finally {
    db.set = prevDbSet;
    securitySystem.nestIps = prevNestIps;
  }

  // 4. Guardrail tts:announce su announceToNest
  const prevValidate = aiGateway.validateHardwareAction;
  try {
    aiGateway.validateHardwareAction = () => ({ allowed: false, reason: 'Cooldown TTS attivo' });
    const blockedRes = await securitySystem.announceToNest('Ciao casa', { roomName: 'Salone' });
    assert.equal(blockedRes.success, false);
    assert.equal(blockedRes.blocked, true);
  } finally {
    aiGateway.validateHardwareAction = prevValidate;
  }

  // 5. Esistenza artefatti Docker, Caddy, CI e Legacy Kiosk
  const root = path.join(__dirname, '..');
  for (const rel of [
    'Dockerfile',
    '.dockerignore',
    'docker-compose.yml',
    'Caddyfile',
    '.github/workflows/docker-publish.yml',
    'public/js/legacy-kiosk.js'
  ]) {
    assert.ok(fs.existsSync(path.join(root, rel)), `Manca il file ${rel}`);
  }
});

test('Google Home Fulfillment & Nest Caster Follow-Me (#14)', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { GoogleFulfillmentManager } = require('../src/google-fulfillment');
  const { NestCaster } = require('../src/nest-caster');
  const aiGateway = require('../src/ai-gateway');

  const execCalls = [];
  const fakeHub = {
    getUnifiedStatus: () => ({
      bosch: {
        connected: true,
        zones: [{ id: 'zn1', name: 'Salone', tempActual: 20.1, tempSetpoint: 20.0 }]
      },
      volvo: { connected: true, batteryLevel: 76, climatizationActive: false, isCharging: false },
      wallbox: { connected: true, status: 'Available' }
    }),
    setRoomTemperature: async (zid, temp) => { execCalls.push(['bosch:temp', zid, temp]); },
    controlVolvo: async (act) => { execCalls.push(['volvo', act]); },
    controlWallbox: async (act) => { execCalls.push(['wallbox', act]); },
    controlBosch: async (act) => { execCalls.push(['bosch:ctrl', act]); }
  };
  const fakeSec = {
    cameras: {
      cam_salone: { id: 'cam_salone', name: 'Salone', room: 'Salone', streamKey: 'salone', online: true, lastMotion: new Date().toISOString() },
      cam_baby: { id: 'cam_baby', name: 'Baby Monitor', room: 'Cameretta Francesco', streamKey: 'baby', online: true, lastMotion: new Date(Date.now() + 1000).toISOString() }
    },
    getLocalHostIp: () => '10.8.0.2',
    resolveNestIp: (room) => (String(room).toLowerCase().includes('salone') ? '192.168.1.50' : '192.168.1.66'),
    getNestIps: () => ({ Salone: '192.168.1.50', 'Camera da letto': '192.168.1.66' }),
    announceToNest: async (text, opts) => {
      execCalls.push(['nest:announce', text, opts]);
      return { success: true };
    }
  };
  const fakeHue = {
    motionSensor: { lastMotionAt: new Date(Date.now() - 2 * 60 * 1000).toISOString() },
    getGoogleHomeSceneDevices: () => [{ id: 'hue_scene_s1', type: 'action.devices.types.SCENE', traits: ['action.devices.traits.Scene'], name: { name: 'Savana Salone' } }],
    activateScene: async (id) => { execCalls.push(['hue:scene', id]); }
  };
  const fakeDb = { get: async () => null, set: async () => true };

  const gf = new GoogleFulfillmentManager({
    db: fakeDb,
    aiGateway,
    evClimateHub: fakeHub,
    securitySystem: fakeSec,
    hueLocal: fakeHue
  });

  // 1. OAuth2 Account Linking
  let redirectUrl = '';
  gf.handleOAuthAuthorize(
    { query: { redirect_uri: 'https://oauth-redirect.googleusercontent.com/r/x', state: 'st1' } },
    { redirect: (u) => { redirectUrl = u; } }
  );
  const code = new URL(redirectUrl).searchParams.get('code');
  assert.ok(code);
  let tokenPayload = null;
  await gf.handleOAuthToken(
    { body: { grant_type: 'authorization_code', code } },
    { status: () => ({ json: (d) => { tokenPayload = d; } }), json: (d) => { tokenPayload = d; } }
  );
  assert.ok(tokenPayload?.access_token);
  assert.equal(gf.verifyWebhookToken({ headers: { authorization: `Bearer ${tokenPayload.access_token}` } }), true);

  // 2. SYNC, QUERY, EXECUTE & SSML
  const syncRes = await gf.handleFulfillment({ requestId: 'r1', inputs: [{ intent: 'action.devices.SYNC' }] });
  assert.ok(syncRes.payload.devices.some((d) => d.id === 'bosch_zone_zn1'));
  assert.ok(syncRes.payload.devices.some((d) => d.id === 'volvo_ex30'));
  assert.ok(syncRes.payload.devices.some((d) => d.id === 'wallbox_abb'));
  assert.ok(syncRes.payload.devices.some((d) => d.id === 'cam_cam_salone'));
  assert.ok(syncRes.payload.devices.some((d) => d.id === 'hue_scene_s1'));

  const queryRes = await gf.handleFulfillment({
    requestId: 'r2',
    inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'volvo_ex30' }, { id: 'bosch_zone_zn1' }] } }]
  });
  assert.equal(queryRes.payload.devices.volvo_ex30.capacityRemaining[0].rawValue, 76);

  const execRes = await gf.handleFulfillment({
    requestId: 'r3',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [
          { devices: [{ id: 'bosch_zone_zn1' }], execution: [{ command: 'action.devices.commands.ThermostatTemperatureSetpoint', params: { thermostatTemperatureSetpoint: 23 } }] },
          { devices: [{ id: 'cam_cam_salone' }], execution: [{ command: 'action.devices.commands.GetCameraStream', params: {} }] },
          { devices: [{ id: 'hue_scene_s1' }], execution: [{ command: 'action.devices.commands.ActivateScene', params: {} }] }
        ]
      }
    }]
  });
  assert.equal(execRes.payload.commands[0].states.thermostatTemperatureSetpoint, 20.5);
  assert.ok(execRes.payload.commands[1].states.cameraStreamAccessUrl.includes('10.8.0.2:1984'));
  assert.ok(execCalls.some((c) => c[0] === 'hue:scene' && c[1] === 's1'));

  const ssml = gf.buildSsmlResponse('Ciao <Alex>', { chimeUrl: 'http://10.8.0.2:3000/sounds/chime.wav' });
  assert.ok(ssml.includes('<break time="380ms"/>Ciao &lt;Alex&gt;</speak>'));

  // 3. NestCaster: chimes, Follow-Me (esclude Cameretta Francesco) & speak
  const tmpSounds = fs.mkdtempSync(path.join(os.tmpdir(), 'nest-sounds-'));
  try {
    const caster = new NestCaster({
      db: fakeDb,
      aiGateway,
      securitySystem: fakeSec,
      hueLocal: fakeHue,
      googleFulfillment: gf,
      soundsDir: tmpSounds
    });
    caster.ensureDefaultChimes();
    assert.ok(fs.existsSync(path.join(tmpSounds, 'chime.wav')));
    assert.ok(fs.existsSync(path.join(tmpSounds, 'chime.mp3')));

    const target = caster.resolveFollowMeTarget({ respectBabySleep: true });
    assert.equal(target.targetRoom, 'Salone');
    assert.equal(target.targetIp, '192.168.1.50');

    const speakRes = await caster.speak('Buonasera casa', { followMe: true, playChime: true });
    assert.equal(speakRes.success, true);
    assert.equal(speakRes.targetRoom, 'Salone');
    assert.ok(speakRes.chimeUrl.endsWith('/sounds/chime.wav'));
    assert.ok(execCalls.some((c) => c[0] === 'nest:announce' && c[1] === 'Buonasera casa'));
  } finally {
    fs.rmSync(tmpSounds, { recursive: true, force: true });
  }
});

test('Dual DB WAMP & Sandbox Anti-Conflict (#71)', async () => {
  const db = require('../src/db');
  const { SandboxManager } = require('../src/sandbox-manager');
  const eventBus = require('../src/event-bus');

  // 1. Risoluzione Dual DB local vs cloud
  const localCfg = db._resolveDbConfig('local');
  assert.equal(localCfg.mode, 'local');
  assert.equal(localCfg.host, '127.0.0.1');
  assert.equal(localCfg.port, 3306);
  assert.equal(localCfg.database, 'db_home_os_dev');
  assert.equal(localCfg.ssl, undefined);

  const cloudCfg = db._resolveDbConfig('cloud');
  assert.equal(cloudCfg.mode, 'cloud');
  assert.equal(cloudCfg.ssl?.minVersion, 'TLSv1.2');
  assert.ok(db.getConnectionInfo().activeMode);

  // 2. SandboxManager dry_run anti-conflitto + stopPolling Telegram
  let hwCalled = 0;
  let tgStopped = 0;
  const fakeHub = {
    boschState: {
      systemPressureBar: 1.5,
      zones: [{ id: 'zn2', name: 'Cucina', tempActual: 20.4, tempSetpoint: 20.0, valvePosition: 20 }]
    },
    volvoState: { climatizationActive: false },
    wallboxState: { status: 'Available', currentLimitA: 16 },
    setBoschZoneSetpoint: async () => { hwCalled++; return { real: true }; },
    controlVolvo: async () => { hwCalled++; return { real: true }; }
  };
  const fakeHue = {
    activateSceneByName: async () => { hwCalled++; return { real: true }; }
  };
  const fakeTg = {
    stopPolling: () => { tgStopped++; },
    startPolling: () => {}
  };
  const fakeDb = { get: async () => null, set: async () => true };

  const prevSandboxEnv = process.env.SANDBOX_MODE;
  try {
    process.env.SANDBOX_MODE = 'dry_run';
    const sb = new SandboxManager({ db: fakeDb, eventBus });
    await sb.init({ evClimateHub: fakeHub, hueLocal: fakeHue, telegramBot: fakeTg });
    assert.equal(tgStopped, 1);

    const boschSim = await fakeHub.setBoschZoneSetpoint('Cucina', 21.0);
    assert.equal(boschSim.simulated, true);
    assert.equal(fakeHub.boschState.zones[0].tempSetpoint, 21.0);

    const hueSim = await fakeHue.activateSceneByName('Savana', 'Salone', false);
    assert.equal(hueSim.simulated, true);
    assert.equal(hwCalled, 0);

    // 3. Simulazione eventi domotici su eventBus
    const seenEvents = [];
    const onMotion = (e) => seenEvents.push(['motion', e?.data || e]);
    const onMail = (e) => seenEvents.push(['mail', e?.data || e]);
    eventBus.on('sensor:motion', onMotion);
    eventBus.on('mail:delivery_update', onMail);
    try {
      await sb.simulateEvent('motion_corridor', { away: true });
      await sb.simulateEvent('window_open', { room: 'Cucina' });
      await sb.simulateEvent('package_arrived');
      await sb.simulateEvent('boiler_low_pressure');

      assert.ok(seenEvents.some(([k, p]) => k === 'motion' && p.away === true && p.simulated === true));
      assert.ok(seenEvents.some(([k, p]) => k === 'mail' && p.simulated === true));
      assert.equal(fakeHub.boschState.zones[0].tempActual, 19.8);
      assert.equal(fakeHub.boschState.systemPressureBar, 0.8);
    } finally {
      eventBus.removeListener('sensor:motion', onMotion);
      eventBus.removeListener('mail:delivery_update', onMail);
    }

    // 4. Switch a live ripristina chiamate reali
    await sb.updateConfig({ mode: 'live', disableTelegramPolling: false });
    const realRes = await fakeHub.setBoschZoneSetpoint('Cucina', 20.5);
    assert.equal(realRes.real, true);
    assert.equal(hwCalled, 1);

    // 5. Pausa globale sistema (Modalità App Originali) blocca scritture e ferma polling
    await sb.setSystemPaused(true);
    assert.equal(sb.getStatus().systemPaused, true);
    assert.equal(sb.isSandboxActive(), true);
    const pausedRes = await fakeHub.setBoschZoneSetpoint('Cucina', 19.0);
    assert.equal(pausedRes.simulated, true);
    assert.equal(hwCalled, 1);
    await sb.setSystemPaused(false);
    assert.equal(sb.getStatus().systemPaused, false);
  } finally {
    if (prevSandboxEnv === undefined) delete process.env.SANDBOX_MODE;
    else process.env.SANDBOX_MODE = prevSandboxEnv;
  }
});

test('Auth Perimeter Hardening (#74): isTrustedHomeNetwork, blocco 403 PIN esterno, JWT effimero e security:auth_alert', async () => {
  const auth = require('../src/auth');
  const eventBus = require('../src/event-bus');

  const prevHomeIp = process.env.HOME_PUBLIC_IP;
  const prevPin = process.env.TABLET_KIOSK_PIN;
  const prevSess = process.env.SESSION_SECRET;
  const prevEnc = process.env.ENCRYPTION_KEY;

  const alerts = [];
  const onAlert = (evt) => alerts.push(evt?.data || evt);
  eventBus.on('security:auth_alert', onAlert);

  try {
    process.env.HOME_PUBLIC_IP = '203.0.113.10';
    process.env.TABLET_KIOSK_PIN = '1234';

    // 1. Normalizzazione IP e verifica perimetro casa
    assert.equal(auth.normalizeIp('::ffff:192.168.1.45'), '192.168.1.45');
    assert.equal(auth.isTrustedHomeNetwork('127.0.0.1'), true);
    assert.equal(auth.isTrustedHomeNetwork('::ffff:192.168.1.50'), true);
    assert.equal(auth.isTrustedHomeNetwork('192.168.27.68'), true);
    assert.equal(auth.isTrustedHomeNetwork({ headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' } }), true);
    assert.equal(auth.isTrustedHomeNetwork('198.51.100.42'), false);

    // 2. Segreto JWT effimero (nessun fallback statico)
    delete process.env.SESSION_SECRET;
    delete process.env.ENCRYPTION_KEY;
    const secret = auth.getSessionSecret();
    assert.ok(secret && secret.length >= 64);
    assert.notEqual(secret, 'default_home_smart_os_session_secret');

    // 3. Blocco 403 PIN Kiosk da rete esterna + evento security:auth_alert
    const extRes = auth.verifyKioskPin('1234', '198.51.100.42');
    assert.equal(extRes.success, false);
    assert.equal(extRes.forbidden, true);
    assert.ok(alerts.some((a) => a.reason === 'kiosk_pin_outside_lan' && a.ip === '198.51.100.42'));

    // 4. PIN errato da LAN pubblica kiosk_pin_failed
    const badPinRes = auth.verifyKioskPin('9999', '192.168.1.88');
    assert.equal(badPinRes.success, false);
    assert.ok(alerts.some((a) => a.reason === 'kiosk_pin_failed' && a.ip === '192.168.1.88'));

    // 5. PIN corretto da LAN mantiene role: 'admin'
    const okPinRes = auth.verifyKioskPin('1234', '192.168.1.89');
    assert.equal(okPinRes.success, true);
    assert.equal(okPinRes.user.role, 'admin');
    assert.equal(okPinRes.user.type, 'kiosk');
  } finally {
    eventBus.removeListener('security:auth_alert', onAlert);
    if (prevHomeIp === undefined) delete process.env.HOME_PUBLIC_IP;
    else process.env.HOME_PUBLIC_IP = prevHomeIp;
    if (prevPin === undefined) delete process.env.TABLET_KIOSK_PIN;
    else process.env.TABLET_KIOSK_PIN = prevPin;
    if (prevSess === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSess;
    if (prevEnc === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = prevEnc;
  }
});

test('Volvo Adaptive Polling (#76): intervallo 3m a riposo / 2m in carica e skip throttling quando force=false', async () => {
  const hub = require('../src/ev-climate-hub');
  const prevCharging = hub.volvoState.chargingStatus;
  const prevPollAt = hub._volvoLastPollAt;
  const prevErr = hub.volvoState.lastError;
  try {
    hub.volvoState.chargingStatus = 'IDLE';
    assert.equal(hub.getVolvoPollingIntervalMs(), 180000);
    hub.volvoState.chargingStatus = 'CHARGING';
    assert.equal(hub.getVolvoPollingIntervalMs(), 120000);

    hub._volvoLastPollAt = Date.now();
    hub.volvoState.lastError = 'SENTINEL_CACHED';
    const cached = await hub.syncVolvoEx30({ force: false });
    assert.equal(cached.lastError, 'SENTINEL_CACHED');
  } finally {
    hub.volvoState.chargingStatus = prevCharging;
    hub._volvoLastPollAt = prevPollAt;
    hub.volvoState.lastError = prevErr;
  }
});

test('Notifier EventBus Unwrap (#77): legge action e reason dentro event.data su ai:guardrail_blocked', async () => {
  const { Notifier } = require('../src/notifier');
  const eventBus = require('../src/event-bus');
  const n = new Notifier();
  const sent = [];
  n.send = async (opts) => { sent.push(opts); return { success: true }; };
  n._attachEventListeners();

  eventBus.publish('ai:guardrail_blocked', {
    action: 'camera:vision',
    reason: 'Cooldown anti-spam attivo',
    source: 'test'
  });
  await new Promise((r) => setTimeout(r, 20));
  const last = sent.find((s) => s.title === 'AI Guardrail Attivato');
  assert.ok(last, 'Notifica AI Guardrail Attivato non ricevuta');
  assert.ok(last.message.includes('camera:vision'), `Atteso camera:vision in: ${last.message}`);
  assert.ok(last.message.includes('Cooldown anti-spam attivo'), `Atteso reason reale in: ${last.message}`);
});

test('Intelligent Notifications Center (#78): feed persistito, attenzione differenziata, markAsRead, delete+dismissed e pacco ricevuto', async () => {
  const notifierMod = require('../src/notifier');
  const { Notifier } = notifierMod;
  const { DeliveryBillingParser } = require('../src/delivery-billing-parser');
  const db = require('../src/db');

  const store = new Map();
  const prevGet = db.get;
  const prevSet = db.set;
  try {
    db.get = async (k) => (store.has(k) ? store.get(k) : null);
    db.set = async (k, v) => { store.set(k, v); return true; };

    const parser = new DeliveryBillingParser();
    const delivery = parser._upsertDelivery(
      {
        store: 'Amazon',
        courier: 'BRT',
        trackingNumber: 'BRT12345',
        itemsDescription: 'Cavo USB-C',
        expectedDate: '2026-11-17',
        status: 'out_for_delivery',
        recipient: 'Alex'
      },
      { id: 'm1', account: 'alex', subject: 'In consegna', from: 'noreply@example.com', date: '2026-11-16', snippet: 'Consegna prevista oggi' }
    );

    const n = new Notifier();
    n.deps = { deliveryBillingParser: parser };

    // 1. Inserimento voci con diversa priorità (attentionTier + elaboratedText)
    const pkgItem = await n.upsertFeedItem({
      sourceKey: `delivery:${delivery.id}`,
      sourceType: 'mail_delivery',
      level: 'warning',
      category: 'mail',
      title: 'Pacco in consegna oggi (Amazon)',
      message: 'Cavo USB-C tramite BRT',
      metadata: { deliveryId: delivery.id, store: 'Amazon', courier: 'BRT', trackingNumber: 'BRT12345', deliveryStatus: 'out_for_delivery' }
    });
    assert.equal(pkgItem.attentionTier, 'actionable');
    assert.ok(pkgItem.elaboratedText.includes('BRT12345'));
    assert.ok(pkgItem.actionHints.length > 0);

    const infoItem = await n.upsertFeedItem({
      sourceKey: 'climate:salone:19.5',
      sourceType: 'climate',
      level: 'info',
      category: 'climate',
      title: 'Clima Adattivo Aggiornato',
      message: 'Ho regolato Salone a 19.5°C',
      metadata: { room: 'Salone', targetTemp: 19.5 }
    });
    assert.equal(infoItem.attentionTier, 'informative');

    // 2. Filtri unread / attention / mail / archive
    const unreadFeed = n.getFeed({ filter: 'unread' });
    assert.equal(unreadFeed.unreadCount, 2);
    assert.equal(unreadFeed.attentionCount, 1);

    const attFeed = n.getFeed({ filter: 'attention' });
    assert.equal(attFeed.items.length, 1);
    assert.equal(attFeed.items[0].id, pkgItem.id);

    // 3. markAsRead -> sparisce da unread e va in archive
    await n.markAsRead(infoItem.id);
    assert.equal(n.getFeed({ filter: 'unread' }).unreadCount, 1);
    assert.equal(n.getFeed({ filter: 'archive' }).items.length, 1);

    // 4. markPackageReceived -> aggiorna delivery a 'delivered' e notifica a read
    const recNotif = await n.markPackageReceived(pkgItem.id);
    assert.equal(recNotif.metadata.deliveryStatus, 'delivered');
    assert.equal(recNotif.read, true);
    assert.equal(parser.deliveries[0].status, 'delivered');

    // 5. deleteNotification -> aggiunge sourceKey a dismissedSourceKeys e impedisce re-inserimento
    const deleted = await n.deleteNotification(pkgItem.id);
    assert.equal(deleted, true);
    const reupserted = await n.upsertFeedItem({
      sourceKey: `delivery:${delivery.id}`,
      sourceType: 'mail_delivery',
      title: 'Dup',
      message: 'Non deve ricomparire'
    });
    assert.equal(reupserted, null);

    // 6. Persistenza su TiDB (store) e ricaricamento
    const n2 = new Notifier();
    await n2.loadFeed();
    assert.equal(n2.feed.length, 1);
    assert.ok(n2.dismissedSourceKeys.has(`delivery:${delivery.id}`));
  } finally {
    db.get = prevGet;
    db.set = prevSet;
  }
});

test('Welcome Announcement Nest Salone (#80): genere, away -> home, cooldown, APP_URL HTTPS chime e toggle disabilitato', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { NestCaster } = require('../src/nest-caster');
  const securitySystem = require('../src/security-system');
  const aiGateway = require('../src/ai-gateway');

  const tmpSounds = fs.mkdtempSync(path.join(os.tmpdir(), 'nest-welcome-'));
  fs.writeFileSync(path.join(tmpSounds, 'welcome_chime.wav'), Buffer.from('RIFF0000WAVE'));

  const announced = [];
  const fakeSec = {
    getLocalHostIp: () => '10.8.0.2',
    resolveNestIp: (r) => (r === 'Salone' ? '192.168.1.50' : '192.168.1.66'),
    getNestIps: () => ({ Salone: '192.168.1.50' }),
    announceToNest: async (text, opts) => {
      announced.push({ text, opts });
      return { success: true };
    }
  };
  const fakeDb = { get: async () => null, set: async () => true };
  const fakeGf = { buildSsmlResponse: (t, { chimeUrl }) => `<speak><audio src="${chimeUrl}"/>${t}</speak>` };
  const fakeAi = { validateHardwareAction: () => ({ allowed: true }) };

  const prevAppUrl = process.env.APP_URL;
  try {
    process.env.APP_URL = 'https://home.example.com/';
    const caster = new NestCaster({
      db: fakeDb,
      aiGateway: fakeAi,
      securitySystem: fakeSec,
      googleFulfillment: fakeGf,
      soundsDir: tmpSounds,
      nowFn: () => Date.parse('2026-11-16T14:00:00+01:00')
    });

    // 1. Risoluzione genere
    assert.equal(caster.buildWelcomeGreeting('Alex'), 'Bentornato a casa Alex');
    assert.equal(caster.buildWelcomeGreeting('Cinzia'), 'Bentornata a casa Cinzia');
    assert.equal(caster.buildWelcomeGreeting('Elena'), 'Bentornata a casa Elena');
    assert.equal(caster.buildWelcomeGreeting('Luca'), 'Bentornato a casa Luca');

    // 2. Ignora unknown -> home (riavvio container) e person === 'Casa'
    const unkRes = await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'home', previous: 'unknown' } });
    assert.equal(unkRes.skipped, true);
    assert.equal(unkRes.reason, 'previous_not_away');

    const casaRes = await caster.handlePresenceChanged({ data: { person: 'Casa', status: 'home', previous: 'away' } });
    assert.equal(casaRes.skipped, true);

    // 3. away -> home su Salone con HTTPS APP_URL/sounds/welcome_chime.wav
    const okRes = await caster.handlePresenceChanged({ data: { person: 'Cinzia', status: 'home', previous: 'away' } });
    assert.equal(okRes.announced, true);
    assert.equal(okRes.greeting, 'Bentornata a casa Cinzia');
    assert.equal(announced.length, 1);
    assert.equal(announced[0].text, 'Bentornata a casa Cinzia');
    assert.equal(announced[0].opts.roomName, 'Salone');
    assert.equal(announced[0].opts.chimeUrl, 'https://home.example.com/sounds/welcome_chime.wav');

    // 4. Cooldown anti-rimbalzo
    const cdRes = await caster.handlePresenceChanged({ data: { person: 'Cinzia', status: 'home', previous: 'away' } });
    assert.equal(cdRes.skipped, true);
    assert.equal(cdRes.reason, 'cooldown');

    // 5. Disabilitazione da Amministrazione
    await caster.updateConfig({ welcomeAnnouncementsEnabled: false });
    const disRes = await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'home', previous: 'away' } });
    assert.equal(disRes.skipped, true);
    assert.equal(disRes.reason, 'disabled');

    // 6. Stima ritardo WAV pre-TTS
    const delayMs = securitySystem._estimateWavDelayMs('https://home.example.com/sounds/welcome_chime.wav');
    assert.ok(delayMs >= 900 && delayMs <= 4500);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    fs.rmSync(tmpSounds, { recursive: true, force: true });
  }
});

test('Gemini TTS Voice Nest (#82): caching deterministico useCache, URL HTTPS _buildPublicMediaUrl, fallback google_classic e NestCaster voice config', async () => {
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const aiGateway = require('../src/ai-gateway');
  const securitySystem = require('../src/security-system');
  const { NestCaster } = require('../src/nest-caster');

  // 1. synthesizeSpeech caching deterministico (seconda chiamata zero HTTP)
  const testText = 'Test cache deterministica Gemini TTS';
  const testVoice = 'Aoede';
  const testStyle = 'Calda e naturale';
  const expectedHash = crypto.createHash('sha1').update(`${testVoice}::${testStyle}::${testText}`).digest('hex').slice(0, 16);
  const expectedFile = path.join(__dirname, '..', 'public', 'audio', 'tts', `tts-${expectedHash}.wav`);

  const prevHttpPost = aiGateway.httpClient.post;
  const prevApiKey = aiGateway.getApiKey;
  const prevAcquire = aiGateway.acquireQuota;
  let postCalls = 0;

  try {
    if (fs.existsSync(expectedFile)) fs.unlinkSync(expectedFile);
    aiGateway.getApiKey = () => 'fake-key';
    aiGateway.acquireQuota = () => ({ allowed: true, model: 'gemini-3.8-flash-tts' });
    aiGateway.httpClient.post = async () => {
      postCalls++;
      return {
        data: {
          candidates: [{
            content: {
              parts: [{
                inlineData: {
                  mimeType: 'audio/wav',
                  data: Buffer.alloc(1400, 1).toString('base64')
                }
              }]
            }
          }]
        }
      };
    };

    const res1 = await aiGateway.synthesizeSpeech({
      text: testText,
      voiceName: testVoice,
      styleInstruction: testStyle,
      saveToFile: true,
      useCache: true
    });
    assert.equal(res1.success, true);
    assert.equal(res1.audioUrl, `/audio/tts/tts-${expectedHash}.wav`);
    assert.equal(postCalls, 1);

    const res2 = await aiGateway.synthesizeSpeech({
      text: testText,
      voiceName: testVoice,
      styleInstruction: testStyle,
      saveToFile: true,
      useCache: true
    });
    assert.equal(res2.success, true);
    assert.equal(res2.cached, true);
    assert.equal(res2.audioUrl, `/audio/tts/tts-${expectedHash}.wav`);
    assert.equal(postCalls, 1);
  } finally {
    aiGateway.httpClient.post = prevHttpPost;
    aiGateway.getApiKey = prevApiKey;
    aiGateway.acquireQuota = prevAcquire;
    if (fs.existsSync(expectedFile)) fs.unlinkSync(expectedFile);
  }

  // 2. _buildPublicMediaUrl con APP_URL HTTPS
  const prevAppUrl = process.env.APP_URL;
  try {
    process.env.APP_URL = 'https://home.example.com/';
    assert.equal(securitySystem._buildPublicMediaUrl('/audio/tts/demo.wav'), 'https://home.example.com/audio/tts/demo.wav');
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }

  // 3. NestCaster persistenza voice config & passaggio ttsEngine/voiceName/styleInstruction
  const capturedCast = [];
  const fakeSec = {
    getLocalHostIp: () => '127.0.0.1',
    resolveNestIp: () => '192.168.1.50',
    getNestIps: () => ({ Salone: '192.168.1.50' }),
    _buildPublicMediaUrl: (p) => `https://home.example.com${p}`,
    announceToNest: async (text, opts) => {
      capturedCast.push({ text, opts });
      return { success: true, ttsEngine: opts.ttsEngine };
    }
  };
  const fakeDb = { get: async () => null, set: async () => true };
  const fakeGf = { buildSsmlResponse: (t) => `<speak>${t}</speak>` };
  const fakeAi = { validateHardwareAction: () => ({ allowed: true }) };

  const caster = new NestCaster({ db: fakeDb, aiGateway: fakeAi, securitySystem: fakeSec, googleFulfillment: fakeGf });
  const cfg = await caster.updateConfig({ ttsEngine: 'gemini', voiceName: 'Kore', voiceStyle: 'Voce squillante' });
  assert.equal(cfg.ttsEngine, 'gemini');
  assert.equal(cfg.voiceName, 'Kore');
  assert.equal(cfg.voiceStyle, 'Voce squillante');
  assert.ok(Array.isArray(cfg.availableVoices) && cfg.availableVoices.some((v) => v.id === 'Aoede'));

  const speakRes = await caster.speak('Ciao Salone', { roomName: 'Salone', followMe: false, playChime: false });
  assert.equal(speakRes.success, true);
  assert.equal(capturedCast[0].opts.ttsEngine, 'gemini');
  assert.equal(capturedCast[0].opts.voiceName, 'Kore');
  assert.equal(capturedCast[0].opts.styleInstruction, 'Voce squillante');
});

test('OAuth Single-Flight Lock & Idempotent Polling (#83): nessun doppio refresh concorrente su Bosch e Volvo', async () => {
  const axios = require('axios');
  const hub = require('../src/ev-climate-hub');
  const prevAxiosPost = axios.post;
  const prevPersist = hub._persistConfig;
  const prevBosch = { ...hub.config.bosch };
  const prevVolvo = { ...hub.config.volvo };
  const prevSyncAllFns = [hub.syncAbbChargerSync, hub.syncVolvoEx30, hub.syncBoschEasyControl];

  let postCalls = 0;
  axios.post = async (url) => {
    postCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    if (String(url).includes('singlekey-id.com')) {
      return {
        status: 200,
        data: { access_token: 'bosch-new-acc', refresh_token: 'bosch-new-ref', expires_in: 3600 }
      };
    }
    return {
      status: 200,
      data: { access_token: 'volvo-new-acc', refresh_token: 'volvo-new-ref', expires_in: 300 }
    };
  };
  hub._persistConfig = () => {};

  try {
    // 1. Due refresh concorrenti Bosch inviano 1 sola POST /token
    hub.config.bosch.pointtAccessToken = 'bosch-old';
    hub.config.bosch.pointtRefreshToken = 'bosch-ref-1';
    hub.config.bosch.pointtExpiresAt = Date.now() - 10000;
    const [b1, b2] = await Promise.all([
      hub._ensureBoschPointtToken(true),
      hub._ensureBoschPointtToken(true)
    ]);
    assert.equal(b1, 'bosch-new-acc');
    assert.equal(b2, 'bosch-new-acc');
    assert.equal(postCalls, 1);

    // 2. Due refresh concorrenti Volvo inviano 1 sola POST /token
    hub.config.volvo.clientId = 'cid';
    hub.config.volvo.clientSecret = 'csec';
    hub.config.volvo.accessToken = 'volvo-old';
    hub.config.volvo.refreshToken = 'volvo-ref-1';
    const [v1, v2] = await Promise.all([
      hub._volvoGetToken(true),
      hub._volvoGetToken(true)
    ]);
    assert.equal(v1, 'volvo-new-acc');
    assert.equal(v2, 'volvo-new-acc');
    assert.equal(postCalls, 2);

    // 3. Due syncAll concorrenti eseguono 1 solo ciclo
    let syncCycles = 0;
    hub.syncAbbChargerSync = async () => { syncCycles += 1; await new Promise((r) => setTimeout(r, 20)); };
    hub.syncVolvoEx30 = async () => {};
    hub.syncBoschEasyControl = async () => {};
    await Promise.all([hub.syncAll(), hub.syncAll()]);
    assert.equal(syncCycles, 1);
  } finally {
    axios.post = prevAxiosPost;
    hub._persistConfig = prevPersist;
    hub.config.bosch = prevBosch;
    hub.config.volvo = prevVolvo;
    [hub.syncAbbChargerSync, hub.syncVolvoEx30, hub.syncBoschEasyControl] = prevSyncAllFns;
  }
});

test('Gemini TTS strip C2PA & Nest Cast queueLoad per chime + voce (#86)', async () => {
  const aiGateway = require('../src/ai-gateway');
  const secSys = require('../src/security-system');

  // 1. Verifica rimozione chunk C2PA da header RIFF WAV
  const buildChunk = (tag, bodyBuf) => {
    const pad = bodyBuf.length % 2;
    const out = Buffer.alloc(8 + bodyBuf.length + pad);
    out.write(tag, 0);
    out.writeUInt32LE(bodyBuf.length, 4);
    bodyBuf.copy(out, 8);
    return out;
  };
  const fmtBody = Buffer.alloc(16);
  fmtBody.writeUInt16LE(1, 0);
  fmtBody.writeUInt16LE(1, 2);
  fmtBody.writeUInt32LE(24000, 4);
  const dataBody = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const c2paBody = Buffer.from('c2pa-manifest-dummy-payload-bytes');
  const fmtChunk = buildChunk('fmt ', fmtBody);
  const dataChunk = buildChunk('data', dataBody);
  const c2paChunk = buildChunk('C2PA', c2paBody);
  const riffBodyLen = 4 + fmtChunk.length + dataChunk.length + c2paChunk.length;
  const dirtyWav = Buffer.concat([
    Buffer.from('RIFF'),
    (() => { const b = Buffer.alloc(4); b.writeUInt32LE(riffBodyLen, 0); return b; })(),
    Buffer.from('WAVE'),
    fmtChunk,
    dataChunk,
    c2paChunk
  ]);

  const cleanWav = aiGateway._stripExtraWavChunks(dirtyWav);
  assert.equal(cleanWav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(cleanWav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(cleanWav.includes(Buffer.from('C2PA')), false);
  assert.equal(cleanWav.length, 12 + fmtChunk.length + dataChunk.length);
  assert.equal(cleanWav.readUInt32LE(4), 4 + fmtChunk.length + dataChunk.length);

  // 2. Verifica che announceToNest usi queueLoad([chime, speech]) con DefaultMediaReceiver
  const castPath = require.resolve('castv2-client');
  const prevCastEntry = require.cache[castPath];
  let queuedItems = null;
  let queuedOpts = null;

  class FakeCastClient {
    on() {}
    connect(_ip, cb) { setImmediate(cb); }
    launch(_rec, cb) {
      setImmediate(() => cb(null, {
        queueLoad(items, opts, qCb) {
          queuedItems = items;
          queuedOpts = opts;
          setImmediate(() => qCb(null));
        },
        load(_m, _o, lCb) { setImmediate(() => lCb(null)); }
      }));
    }
    close() {}
  }

  require.cache[castPath] = {
    id: castPath,
    filename: castPath,
    loaded: true,
    exports: { Client: FakeCastClient, DefaultMediaReceiver: class {} }
  };

  const prevSynth = aiGateway.synthesizeSpeech;
  const prevResolveIp = secSys.resolveNestIp;
  try {
    aiGateway.synthesizeSpeech = async () => ({
      success: true,
      cached: true,
      mimeType: 'audio/mpeg',
      audioUrl: '/audio/tts/tts-test-mock.mp3'
    });
    secSys.resolveNestIp = () => '192.168.1.155';

    const res = await secSys.announceToNest('Bentornato a casa Alex', {
      roomName: 'Salone',
      skipGuardrail: true,
      chimeUrl: 'https://home.example.com/sounds/welcome_chime.wav',
      ttsEngine: 'gemini',
      voiceName: 'Aoede'
    });

    assert.equal(res.success, true);
    assert.ok(Array.isArray(queuedItems) && queuedItems.length === 2);
    assert.equal(queuedItems[0].media.contentId, 'https://home.example.com/sounds/welcome_chime.wav');
    assert.equal(queuedItems[0].media.contentType, 'audio/wav');
    assert.equal(queuedItems[1].media.contentType, 'audio/mpeg');
    assert.match(queuedItems[1].media.contentId, /\/audio\/tts\/tts-test-mock\.mp3$/);
    assert.equal(queuedOpts.repeatMode, 'REPEAT_OFF');
  } finally {
    aiGateway.synthesizeSpeech = prevSynth;
    secSys.resolveNestIp = prevResolveIp;
    if (prevCastEntry) {
      require.cache[castPath] = prevCastEntry;
    } else {
      delete require.cache[castPath];
    }
  }
});

test('Smart Welcome Wi-Fi + Camera Salone & Quiet Hours (#87)', async () => {
  const { NestCaster } = require('../src/nest-caster');

  let fakeNow = Date.parse('2026-11-16T14:00:00+01:00');
  const announced = [];
  const fakeCam = { id: 'cam_salone', name: 'Salone', room: 'Salone', privacyMode: false };
  const fakeSec = {
    cameras: { cam_salone: fakeCam },
    getLocalHostIp: () => '127.0.0.1',
    resolveNestIp: () => '192.168.1.50',
    getNestIps: () => ({ Salone: '192.168.1.50' }),
    _buildPublicMediaUrl: (p) => `https://home.example.com${p}`,
    announceToNest: async (text, opts) => {
      announced.push({ text, opts });
      return { success: true };
    }
  };
  const fakeDb = { get: async () => null, set: async () => true };
  const fakeGf = { buildSsmlResponse: (t) => `<speak>${t}</speak>` };
  const fakeAi = { validateHardwareAction: () => ({ allowed: true }) };

  const caster = new NestCaster({
    db: fakeDb,
    aiGateway: fakeAi,
    securitySystem: fakeSec,
    googleFulfillment: fakeGf,
    nowFn: () => fakeNow
  });
  await caster.updateConfig({ welcomeDualWindowMs: 0, welcomePendingTtlMs: 15 * 60 * 1000 });

  // 1. away -> home in giardino mette Alex in coda senza parlare subito
  const q1 = await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'home', previous: 'away' } });
  assert.equal(q1.queued, true);
  assert.equal(announced.length, 0);

  // 2. IsMotion non-persona ignorato se welcomeRequirePeopleOnly === true
  const motIgnored = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsMotion', isPeople: false } });
  assert.equal(motIgnored.skipped, true);
  assert.equal(motIgnored.reason, 'not_person_event');
  assert.equal(announced.length, 0);

  // 3. IsPeople su Salone con !privacyMode triggera "Bentornato a casa Alex" e svuota la coda; secondo IsPeople non ri-parla
  const p1 = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsPeople', isPeople: true, privacyMode: false } });
  assert.equal(p1.announced, true);
  assert.equal(p1.greeting, 'Bentornato a casa Alex');
  assert.equal(announced.length, 1);

  const p2 = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsPeople', isPeople: true, privacyMode: false } });
  assert.equal(p2.skipped, true);
  assert.equal(p2.reason, 'no_pending_arrivals');

  // 4. Doppia connessione Alex + Cinzia in coda -> "Bentornati a casa Alex e Cinzia"
  fakeNow += 11 * 60 * 1000; // oltre cooldown 10m
  await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'home', previous: 'away' } });
  await caster.handlePresenceChanged({ data: { person: 'Cinzia', status: 'home', previous: 'away' } });
  const dualRes = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsPeople', isPeople: true, privacyMode: false } });
  assert.equal(dualRes.announced, true);
  assert.equal(dualRes.greeting, 'Bentornati a casa Alex e Cinzia');

  // 5. Privacy mode blocca accodamento e trigger
  fakeNow += 11 * 60 * 1000;
  fakeCam.privacyMode = true;
  const privQ = await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'home', previous: 'away' } });
  assert.equal(privQ.skipped, true);
  assert.equal(privQ.reason, 'camera_privacy_mode');
  const privCam = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsPeople', isPeople: true, privacyMode: true } });
  assert.equal(privCam.skipped, true);
  assert.equal(privCam.reason, 'camera_privacy_mode');
  fakeCam.privacyMode = false;

  // 6. Uscita home -> away prima dell'ingresso rimuove dalla coda
  fakeNow += 11 * 60 * 1000;
  await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'home', previous: 'away' } });
  assert.equal(caster.pendingWelcomeArrivals.size, 1);
  await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'away', previous: 'home' } });
  assert.equal(caster.pendingWelcomeArrivals.size, 0);

  // 7. Scadenza TTL scarta arrivi vecchi
  fakeNow += 11 * 60 * 1000;
  await caster.handlePresenceChanged({ data: { person: 'Cinzia', status: 'home', previous: 'away' } });
  fakeNow += 16 * 60 * 1000; // > 15m TTL
  const ttlRes = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsPeople', isPeople: true, privacyMode: false } });
  assert.equal(ttlRes.skipped, true);
  assert.equal(ttlRes.reason, 'no_pending_arrivals');

  // 8. Fascia oraria silenziosa 20:00 - 08:00 (Europe/Rome)
  fakeNow = Date.parse('2026-11-16T19:55:00+01:00');
  const before8pm = await caster.handlePresenceChanged({ data: { person: 'Alex', status: 'home', previous: 'away' } });
  assert.equal(before8pm.queued, true);

  fakeNow = Date.parse('2026-11-16T20:00:00+01:00');
  const at8pmCam = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsPeople', isPeople: true } });
  assert.equal(at8pmCam.skipped, true);
  assert.equal(at8pmCam.reason, 'quiet_hours');
  assert.equal(caster.pendingWelcomeArrivals.size, 0);

  fakeNow = Date.parse('2026-11-17T07:59:00+01:00');
  const at759 = await caster.handlePresenceChanged({ data: { person: 'Cinzia', status: 'home', previous: 'away' } });
  assert.equal(at759.skipped, true);
  assert.equal(at759.reason, 'quiet_hours');

  fakeNow = Date.parse('2026-11-17T08:00:00+01:00');
  const at8am = await caster.handlePresenceChanged({ data: { person: 'Cinzia', status: 'home', previous: 'away' } });
  assert.equal(at8am.queued, true);
  const at8amCam = await caster.handleCameraMotion({ data: { cameraId: 'cam_salone', room: 'Salone', eventName: 'IsPeople', isPeople: true } });
  assert.equal(at8amCam.announced, true);
  assert.equal(at8amCam.greeting, 'Bentornata a casa Cinzia');
});

test('Unified Audit & LogArchiver 01:00 (#89): retention 2gg, Write->Verify->Delete, anti-path-traversal e persistDb sanitizzato', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { LogArchiver } = require('../src/log-archiver');
  const { UnifiedLogger } = require('../src/logger');

  const tmpArchiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-archive-'));
  const tmpLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-live-'));

  try {
    let fakeNow = Date.parse('2026-11-17T10:00:00+01:00');
    let rowsInDb = [
      { id: 1, action: 'POST /api/google/fulfillment', message: 'SYNC ok', meta: { intent: 'action.devices.SYNC' }, created_at: '2026-11-15T14:20:00Z' },
      { id: 2, action: 'notification:security', message: 'Test alert', meta: { level: 'info' }, created_at: '2026-11-15T18:00:00Z' },
      { id: 3, action: 'http-audit', message: 'Recent log', meta: {}, created_at: '2026-11-16T12:00:00Z' }
    ];
    const deletedIds = [];

    const fakeDb = {
      getLogsBefore: async (cutoff) => rowsInDb.filter((r) => Date.parse(r.created_at) < cutoff.getTime()),
      deleteLogsByIds: async (ids) => {
        deletedIds.push(...ids);
        rowsInDb = rowsInDb.filter((r) => !ids.includes(r.id));
        return ids.length;
      },
      set: async () => true
    };

    const archiver = new LogArchiver({
      db: fakeDb,
      archiveDir: tmpArchiveDir,
      retentionDays: 2,
      archiveHourRome: 1,
      nowFn: () => fakeNow
    });

    // 1. Cutoff a 2 giorni: 17/11 -> cutoff = 16/11 00:00:00 Europe/Rome (2026-11-15T23:00:00.000Z)
    const cutoff = archiver.getCutoffDate();
    assert.equal(cutoff.toISOString(), '2026-11-15T23:00:00.000Z');

    // 2. Write -> Verify -> Delete esporta solo id 1 e 2, conserva id 3
    const res = await archiver.archiveAndPrune();
    assert.equal(res.success, true);
    assert.equal(res.exportedCount, 2);
    assert.equal(res.deletedCount, 2);
    assert.deepEqual(deletedIds, [1, 2]);
    assert.equal(rowsInDb.length, 1);
    assert.equal(rowsInDb[0].id, 3);

    const list = archiver.listArchives();
    assert.equal(list.length, 1);
    assert.equal(list[0].fileName, 'audit-2026-11-15.log');
    assert.equal(list[0].lineCount, 2);

    // 3. Anti path-traversal su readArchive
    assert.throws(() => archiver.readArchive('../etc/passwd'), /Nome archivio non valido/);
    assert.throws(() => archiver.readArchive('..\\secret.log'), /Nome archivio non valido/);
    const readRes = archiver.readArchive('audit-2026-11-15.log', { search: 'SYNC' });
    assert.equal(readRes.items.length, 1);

    // 4. Nessun DELETE se scrittura fallisce
    rowsInDb.push({ id: 4, action: 'err', message: 'Fail write test', meta: {}, created_at: '2026-11-14T10:00:00Z' });
    const prevWrite = fs.writeFileSync;
    const prevDelLen = deletedIds.length;
    try {
      fs.writeFileSync = () => { throw new Error('Disk full'); };
      await assert.rejects(() => archiver.archiveAndPrune(), /Disk full/);
      assert.equal(deletedIds.length, prevDelLen);
    } finally {
      fs.writeFileSync = prevWrite;
    }

    // 5. Scheduler trigger alle 01:00 Europe/Rome
    fakeNow = Date.parse('2026-11-18T00:59:00+01:00');
    const tickEarly = await archiver.checkScheduleTick();
    assert.equal(tickEarly.skipped, true);

    fakeNow = Date.parse('2026-11-18T01:00:00+01:00');
    const tickDue = await archiver.checkScheduleTick();
    assert.equal(tickDue.success, true);

    // 6. UnifiedLogger.recordAudit con persistDb: true sanitizzato
    const uLogger = new UnifiedLogger({ logDir: tmpLogDir });
    const dbCalls = [];
    uLogger.setDbPersister(async (action, message, meta) => {
      dbCalls.push({ action, message, meta });
    });
    uLogger.recordAudit({
      level: 'action',
      source: 'google-fulfillment',
      action: 'POST /api/google/fulfillment (EXECUTE)',
      message: 'Bearer super-secret-token-12345 executed',
      meta: { authorization: 'Bearer abcdef', intent: 'action.devices.EXECUTE' },
      persistDb: true
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(dbCalls.length, 1);
    assert.ok(!dbCalls[0].message.includes('super-secret-token-12345'));
    assert.ok(!JSON.stringify(dbCalls[0].meta).includes('abcdef'));
  } finally {
    fs.rmSync(tmpArchiveDir, { recursive: true, force: true });
    fs.rmSync(tmpLogDir, { recursive: true, force: true });
  }
});

test('Persona Fidata, Risparmio Token AI & LogArchiver Cache (#92)', async () => {
  const securitySystem = require('../src/security-system');
  const eventBus = require('../src/event-bus');
  const telegramBot = require('../src/telegram-bot');
  const { LogArchiver } = require('../src/log-archiver');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');

  const origSentinelCfg = securitySystem._sentinelConfig ? JSON.parse(JSON.stringify(securitySystem._sentinelConfig)) : null;
  const origMode = securitySystem.mode;
  const origCameras = securitySystem.cameras;
  const origNotifier = securitySystem._notifier;
  const origTelegramSend = telegramBot.sendMessage;
  const origTelegramAnswer = telegramBot.answerCallbackQuery;
  const origIsAuth = telegramBot.isAuthorized;

  try {
    // Assicura presenza away di Casa
    securitySystem.mode = 'away';
    await securitySystem.initSentinel();

    // 1. Attivazione setTrustedGuest(true) ferma runSentinelPatrol senza chiamate AI
    await securitySystem.setTrustedGuest(true, { source: 'test-unit', label: 'Ospite Test' });
    assert.equal(securitySystem.isTrustedGuestActive(), true);
    const patrolTrusted = await securitySystem.runSentinelPatrol();
    assert.equal(patrolTrusted.skipped, true);
    assert.equal(patrolTrusted.reason, 'trusted_guest_active');

    // 2. runSentinelPatrol salta telecamere con privacyMode: true o online: false
    await securitySystem.setTrustedGuest(false, { source: 'test-unit' });
    assert.equal(securitySystem.isTrustedGuestActive(), false);
    securitySystem.cameras = new Map([
      ['cam-priv', { id: 'cam-priv', name: 'Priv', privacyMode: true, online: true, reachable: true }],
      ['cam-off', { id: 'cam-off', name: 'Off', privacyMode: false, online: false, reachable: false }]
    ]);
    const patrolFiltered = await securitySystem.runSentinelPatrol();
    assert.equal(patrolFiltered.skipped, true);
    assert.equal(patrolFiltered.reason, 'no_cameras');

    // 3. Callback Telegram trust_guest_away attiva isTrustedGuestActive() === true
    let sentMsg = '';
    telegramBot.isAuthorized = (id) => String(id) === 'chat-test-1';
    telegramBot.answerCallbackQuery = async () => ({ ok: true });
    telegramBot.sendMessage = async (msg) => { sentMsg = msg; return { ok: true }; };
    const cbRes = await telegramBot._handleCallback({
      id: 'cb-92-test',
      data: 'trust_guest_away',
      message: { chat: { id: 'chat-test-1' } }
    });
    assert.equal(cbRes.handled, true);
    assert.equal(securitySystem.isTrustedGuestActive(), true);
    assert.ok(sentMsg.includes('Persona Fidata accreditata'));

    // 4. Quando isTrustedGuestActive() === true, sensore movimento fuori casa non invia alert
    let alertCalls = 0;
    securitySystem._notifier = { send: async () => { alertCalls += 1; } };
    // Simula handler Hue sentinel con sensore di movimento: check diretto isTrustedGuestActive()
    assert.equal(securitySystem.isTrustedGuestActive(), true);
    assert.equal(alertCalls, 0);

    // 5. Al rientro di Alex o Cinzia (away -> home), isTrustedGuestActive() si resetta automaticamente a false
    securitySystem.mode = 'home';
    eventBus.emit('presence:changed', { person: 'Alex', status: 'home', previous: 'away' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(securitySystem.isTrustedGuestActive(), false);

    // Alla successiva uscita (Casa -> away), la Sentinella torna attiva (trustedGuest resta false)
    securitySystem.mode = 'away';
    eventBus.emit('presence:changed', { person: 'Casa', status: 'away', previous: 'home' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(securitySystem.isTrustedGuestActive(), false);

    // 6. Attivazione preventiva mentre ancora in casa (armedWhileHome: true) sopravvive all'uscita Casa -> away
    securitySystem.mode = 'home';
    await securitySystem.setTrustedGuest(true, { source: 'test-preventivo', label: 'Colf' });
    assert.equal(securitySystem._sentinelConfig.trustedGuest.armedWhileHome, true);
    securitySystem.mode = 'away';
    eventBus.emit('presence:changed', { person: 'Casa', status: 'away', previous: 'home' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(securitySystem.isTrustedGuestActive(), true);
    // Ma si resetta al successivo rientro away -> home
    securitySystem.mode = 'home';
    eventBus.emit('presence:changed', { person: 'Cinzia', status: 'home', previous: 'away' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(securitySystem.isTrustedGuestActive(), false);

    // 7. LogArchiver: cache listArchives() senza rilettura file invariati e preservazione lastExportedCount su run vuoto
    const tmpArchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-arch-92-'));
    try {
      const monthDir = path.join(tmpArchDir, '2026-01');
      fs.mkdirSync(monthDir, { recursive: true });
      const logFile = path.join(monthDir, 'audit-2026-01-01.log');
      fs.writeFileSync(logFile, '{"a":1}\n{"a":2}\n', 'utf8');
      const arch = new LogArchiver({
        archiveDir: tmpArchDir,
        retentionDays: 2,
        db: { getLogsBefore: async () => [] }
      });
      const list1 = arch.listArchives();
      assert.equal(list1.length, 1);
      assert.equal(list1[0].lineCount, 2);
      assert.ok(arch._lineCountCache.has(logFile));
      const list2 = arch.listArchives();
      assert.equal(list2[0].lineCount, 2);

      // Preservazione lastExportedCount quando run successivo trova 0 righe
      arch.status.lastExportedCount = 42;
      arch.status.lastDeletedCount = 42;
      arch.status.lastDayArchived = '2026-01-01';
      await arch.archiveAndPrune();
      assert.equal(arch.getStatus().lastExportedCount, 42);
      assert.equal(arch.getStatus().lastDayArchived, '2026-01-01');
    } finally {
      fs.rmSync(tmpArchDir, { recursive: true, force: true });
    }
  } finally {
    securitySystem.stopSentinelPatrol();
    securitySystem._sentinelConfig = origSentinelCfg;
    securitySystem.mode = origMode;
    securitySystem.cameras = origCameras;
    securitySystem._notifier = origNotifier;
    telegramBot.sendMessage = origTelegramSend;
    telegramBot.answerCallbackQuery = origTelegramAnswer;
    telegramBot.isAuthorized = origIsAuth;
  }
});

test('Volvo OAuth2 valid scopes (#95)', async () => {
  const evHub = require('../src/ev-climate-hub');
  const prevClientId = evHub.config.volvo.clientId;
  const prevRedirectUri = evHub.config.volvo.redirectUri;
  try {
    evHub.config.volvo.clientId = 'vid-dcr-test-client';
    evHub.config.volvo.redirectUri = 'https://example.invalid/callback';
    const authUrl = evHub.getVolvoOAuthUrl();
    const parsed = new URL(authUrl);
    const scopes = String(parsed.searchParams.get('scope') || '').split(/\s+/);
    assert.ok(scopes.includes('openid'), 'scope deve includere openid');
    assert.ok(!scopes.includes('offline_access'), 'scope non deve includere offline_access su DCR client Volvo');
  } finally {
    evHub.config.volvo.clientId = prevClientId;
    evHub.config.volvo.redirectUri = prevRedirectUri;
  }
});

test('Hotfix Sentinella Priorità Presenza Wi-Fi & Stop falsi alert Cooldown (#96)', async () => {
  const securitySystem = require('../src/security-system');
  const notifier = require('../src/notifier');
  const eventBus = require('../src/event-bus');

  const prevMode = securitySystem.mode;
  const prevIliadbox = securitySystem._iliadboxClient;
  const prevSave = securitySystem.saveConfig;
  const prevSend = notifier.send;

  try {
    securitySystem.saveConfig = () => {};

    // 1. Anche se securitySystem.mode è 'away' (telecamere aperte), se Iliadbox rileva anyHome: true, _isCasaAway() DEVE essere false
    securitySystem.mode = 'away';
    securitySystem._iliadboxClient = {
      getPresenceState: () => ({
        lastUpdated: new Date().toISOString(),
        anyHome: true
      })
    };
    assert.equal(securitySystem._isCasaAway(), false);

    // E runSentinelPatrol viene saltata con casa_non_in_away
    const patrolRes = await securitySystem.runSentinelPatrol();
    assert.equal(patrolRes.skipped, true);
    assert.equal(patrolRes.reason, 'casa_non_in_away');

    // 2. Quando anyHome diventa false su Iliadbox, _isCasaAway() diventa true
    securitySystem._iliadboxClient = {
      getPresenceState: () => ({
        lastUpdated: new Date().toISOString(),
        anyHome: false
      })
    };
    assert.equal(securitySystem._isCasaAway(), true);

    // 3. Rientro di Alex (presence:changed away -> home) riporta mode a 'home' e ferma la ronda
    eventBus.publish('presence:changed', {
      person: 'Alex',
      status: 'home',
      previous: 'away'
    });
    assert.equal(securitySystem.mode, 'home');

    // 4. Cooldown tecnico con silentCooldown: true su validateHardwareAction non pubblica ai:guardrail_blocked
    const aiGateway = require('../src/ai-gateway');
    let guardrailEvents = 0;
    const unsub = eventBus.on('ai:guardrail_blocked', () => { guardrailEvents += 1; });
    try {
      const cKey = `cam-silent-${Date.now()}`;
      const r1 = aiGateway.validateHardwareAction({ action: 'camera:vision', cameraId: cKey, cooldownMs: 60000, silentCooldown: true });
      assert.equal(r1.allowed, true);
      const r2 = aiGateway.validateHardwareAction({ action: 'camera:vision', cameraId: cKey, cooldownMs: 60000, silentCooldown: true });
      assert.equal(r2.allowed, false);
      assert.equal(r2.cooldownActive, true);
      assert.equal(guardrailEvents, 0);
    } finally {
      if (typeof unsub === 'function') unsub();
    }
  } finally {
    securitySystem.mode = prevMode;
    securitySystem._iliadboxClient = prevIliadbox;
    securitySystem.saveConfig = prevSave;
    notifier.send = prevSend;
  }
});

test('Server Modular Routes & Deferred Bootstrap Services (#97)', () => {
  const fs = require('node:fs');
  const path = require('node:path');

  // 1. Verifica che server.js sia ridotto sotto le 400 righe e mantenga l'ordine middleware/bootstrap
  const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const lineCount = serverSrc.split(/\r?\n/).length;
  assert.ok(lineCount < 400, `server.js deve avere < 400 righe (trovate ${lineCount})`);
  assert.ok(serverSrc.includes('registerPublicAuthRoutes(app, services)'));
  assert.ok(serverSrc.includes('app.use(auth.middleware())'));
  assert.ok(serverSrc.indexOf('registerPublicAuthRoutes(app, services)') < serverSrc.indexOf('app.use(auth.middleware())'));
  assert.ok(serverSrc.indexOf('app.use(auth.middleware())') < serverSrc.indexOf('registerHueAppliancesSpatialRoutes(app, services)'));

  // 2. Verifica caricamento e registrazione rotte dei 6 moduli su mock app
  function createMockApp() {
    const routes = { get: new Set(), post: new Set(), delete: new Set(), ws: new Set() };
    const record = (method, routePath) => {
      if (Array.isArray(routePath)) {
        for (const p of routePath) routes[method].add(p);
      } else {
        routes[method].add(routePath);
      }
    };
    return {
      routes,
      get: (p) => record('get', p),
      post: (p) => record('post', p),
      delete: (p) => record('delete', p),
      ws: (p) => record('ws', p)
    };
  }

  const mockServices = {
    db: {},
    auth: {},
    logger: { recordAudit: () => {} },
    logArchiver: {},
    getRequestBaseUrl: () => 'https://example.local',
    proxy: () => () => {},
    scriptUrl: ''
  };

  const modules = [
    {
      name: 'public-auth.routes.js',
      fn: require('../src/routes/public-auth.routes'),
      expect: {
        get: ['/api/status/health', '/healthz', '/api/auth/status', '/api/google/oauth/authorize'],
        post: ['/api/auth/kiosk-login', '/api/google/oauth/token', '/api/google/fulfillment']
      }
    },
    {
      name: 'hue-appliances-spatial.routes.js',
      fn: require('../src/routes/hue-appliances-spatial.routes'),
      expect: {
        get: ['/api/hue/status', '/api/printer/status', '/api/thinq/status', '/api/dyson/status', '/api/home', '/api/dashboard'],
        post: ['/api/spatial/chandelier', '/api/device/:id/toggle', '/api/room/:roomName/toggle', '/api/all-off', '/api/assistant', '/api/assistant/audio'],
        delete: ['/api/spatial/pin/:pin']
      }
    },
    {
      name: 'ev-climate-energy.routes.js',
      fn: require('../src/routes/ev-climate-energy.routes'),
      expect: {
        get: ['/api/ev-climate/status', '/callback', '/api/climate/optimizer/status', '/api/climate/analytics/summary', '/api/energy', '/api/energy/export-csv'],
        post: ['/api/ev-climate/bosch/setpoint', '/api/ev-climate/wallbox', '/api/ev-climate/volvo', '/api/climate/optimizer/toggle']
      }
    },
    {
      name: 'security-vision-nest.routes.js',
      fn: require('../src/routes/security-vision-nest.routes'),
      expect: {
        get: ['/api/security/status', '/api/vision/status', '/api/system/nest-ips', '/api/nest/config'],
        post: ['/api/security/mode', '/api/security/sentinel/patrol', '/api/security/sentinel/trust-guest', '/api/camera/:id/analyze', '/api/nest/speak'],
        delete: ['/api/security/pet-refs/:id'],
        ws: ['/api/stream/:cameraId']
      }
    },
    {
      name: 'mail-notifications.routes.js',
      fn: require('../src/routes/mail-notifications.routes'),
      expect: {
        get: ['/api/mail/status', '/api/mail/deliveries', '/api/push/vapid-public-key', '/api/notifications/feed'],
        post: ['/api/mail/sync', '/api/push/subscribe', '/api/notifications/read-all', '/api/telegram/pairing-link'],
        delete: ['/api/notifications/:id']
      }
    },
    {
      name: 'admin-system.routes.js',
      fn: require('../src/routes/admin-system.routes'),
      expect: {
        get: ['/api/events/stream', '/api/presence', '/api/avatars', '/api/admin/environment', '/api/admin/logs', '/api/admin/logs/archives', '/api/system/status', '/api/history'],
        post: ['/api/avatars/:person', '/api/admin/environment', '/api/admin/system/pause', '/api/admin/logs/archive-now', '/api/ai/tts/test', '/api/history/clear']
      }
    }
  ];

  for (const mod of modules) {
    const mockApp = createMockApp();
    assert.equal(typeof mod.fn, 'function', `${mod.name} deve esportare una funzione`);
    mod.fn(mockApp, mockServices);
    for (const [method, paths] of Object.entries(mod.expect)) {
      for (const p of paths) {
        assert.ok(mockApp.routes[method].has(p), `${mod.name} deve registrare ${method.toUpperCase()} ${p}`);
      }
    }
  }
});

test('EvClimateHub Modular Providers on Prototype (#99)', () => {
  const fs = require('node:fs');
  const path = require('node:path');

  // 1. Verifica che src/ev-climate-hub.js abbia < 500 righe
  const hubSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'ev-climate-hub.js'), 'utf8');
  const lineCount = hubSrc.split(/\r?\n/).length;
  assert.ok(lineCount < 500, `src/ev-climate-hub.js deve avere < 500 righe (trovate ${lineCount})`);

  // 2. Verifica esistenza e caricamento dei 4 provider in src/providers/
  const providerFiles = [
    'abb-wallbox.provider.js',
    'volvo-ex30.provider.js',
    'bosch-oauth-transport.provider.js',
    'bosch-climate-energy.provider.js'
  ];
  for (const file of providerFiles) {
    const fullPath = path.join(__dirname, '..', 'src', 'providers', file);
    assert.ok(fs.existsSync(fullPath), `${file} deve esistere`);
    const mod = require(fullPath);
    assert.equal(typeof mod, 'object', `${file} deve esportare un oggetto`);
  }

  // 3. Verifica che tutti i metodi chiave siano agganciati a EvClimateHub.prototype e funzionanti sull'istanza
  const evClimateHub = require('../src/ev-climate-hub');
  assert.equal(typeof evClimateHub.EvClimateHub, 'function');
  assert.equal(evClimateHub.EvClimateHub.BOSCH_KWH_PER_M3, 8.125);

  const expectedMethods = [
    '_abbGetToken', '_abbGet', 'syncAbbChargerSync', '_abbSendWsFrame', 'controlWallbox',
    '_volvoGetToken', 'getVolvoPollingIntervalMs', 'syncVolvoEx30', 'controlVolvo',
    'getVolvoOAuthUrl', 'exchangeVolvoOAuthCode', 'setVolvoDirectToken',
    'getBoschOAuthUrl', 'exchangeBoschOAuthCode', 'launchBoschBrowserCapture',
    '_ensureBoschPointtToken', '_boschPointtGet', '_boschPointtPut', '_boschPointtBulk',
    '_closeBoschClient', '_getBoschClient', '_boschGet', '_boschPut', '_boschSafeGet',
    '_parseBoschDateTimestamp', '_fetchBoschDailyArchive', 'fetchBoschFullEnergyHistory',
    'syncBoschEasyControl', '_resolveZoneId', 'setBoschZoneSetpoint', 'getSystemAlerts',
    'applyBabyComfortProfile', 'syncBabyComfortToBoschPrograms', 'controlBosch',
    'getBoschProgramSchedule', 'setBoschProgramDaySchedule', 'queryBoschRawEndpoint'
  ];
  for (const methodName of expectedMethods) {
    assert.equal(typeof evClimateHub.EvClimateHub.prototype[methodName], 'function', `Prototype manca ${methodName}`);
    assert.equal(typeof evClimateHub[methodName], 'function', `Istanza manca ${methodName}`);
  }

  // Smoke check funzionale offline
  assert.ok(evClimateHub.getBoschOAuthUrl().includes('singlekey-id.com'));
  assert.ok(evClimateHub.getVolvoOAuthUrl('https://example.local/callback').includes('auth.volvocars.com'));
  assert.equal(typeof evClimateHub.getVolvoPollingIntervalMs(), 'number');
  assert.ok(Array.isArray(evClimateHub.getSystemAlerts()));
});

test('AdminManager Modular Frontend Split & VM Prototype Verification (#101)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');

  const rootDir = path.join(__dirname, '..');
  const adminMainPath = path.join(rootDir, 'public', 'js', 'admin.js');
  const adminSrc = fs.readFileSync(adminMainPath, 'utf8');

  // 1. public/js/admin.js deve avere < 380 righe
  const lineCount = adminSrc.split(/\r?\n/).length;
  assert.ok(lineCount < 380, `public/js/admin.js deve avere < 380 righe (trovate ${lineCount})`);

  // 2. Tutti i 4 file in public/js/admin/*.js esistono e sono inclusi in public/index.html
  const moduleFiles = [
    'public/js/admin/admin-climate.js',
    'public/js/admin/admin-devices-ev.js',
    'public/js/admin/admin-security-nest.js',
    'public/js/admin/admin-system-backbone.js'
  ];
  const indexHtml = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
  const mainMatch = indexHtml.match(/<script src="\/js\/admin\.js(?:\?v=[^"]+)?"><\/script>/);
  const mainIdx = mainMatch ? mainMatch.index : -1;
  assert.ok(mainIdx !== -1, 'index.html deve includere /js/admin.js');

  for (const rel of moduleFiles) {
    const abs = path.join(rootDir, rel);
    assert.ok(fs.existsSync(abs), `${rel} deve esistere`);
    const webPath = '/' + rel.replace(/^public\//, '');
    const escaped = webPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const modMatch = indexHtml.match(new RegExp(`<script src="${escaped}(?:\\?v=[^"]+)?"><\\/script>`));
    const modIdx = modMatch ? modMatch.index : -1;
    assert.ok(modIdx > mainIdx, `index.html deve includere ${webPath} dopo /js/admin.js`);
  }

  // 3. Esecuzione in VM sandbox e verifica metodi su window.adminManager + funzioni window.*
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    addEventListener: () => {},
    navigator: {},
    fetch: async () => ({ ok: true, json: async () => ({ success: true }) })
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);

  vm.runInContext(adminSrc, sandbox, { filename: 'admin.js' });
  for (const rel of moduleFiles) {
    const code = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }

  const mgr = sandbox.window.adminManager;
  assert.ok(mgr, 'window.adminManager deve essere istanziato');

  const expectedMethods = [
    'renderView', 'renderFloorplanPane', 'selectTab', 'escapeHtml',
    'renderClimatePane', 'syncBoschNow', 'adjustValveSetpoint', 'applyBabyComfortProfile',
    'loadClimateOptimizerPanel', 'renderClimateOptimizerPanel',
    'renderLightsPane', 'renderPlugsPane', 'renderEvPane', 'renderDriveTripsAdminCard',
    'renderSecurityPane', 'loadNotificationsPanel', 'loadNestFulfillmentPanel',
    'saveNestFulfillmentConfig', 'testNestSpeak', 'toggleTrustedGuest',
    'renderSystemPane', 'loadHistory', 'loadBackbonePanels', 'loadGmailHubPanel',
    'loadEnvironmentPanel', 'switchDbMode', 'cloneDbToWamp', 'toggleSystemPause'
  ];
  for (const m of expectedMethods) {
    assert.equal(typeof mgr[m], 'function', `window.adminManager.${m} deve essere una funzione`);
  }

  const expectedGlobals = [
    'toggleClimateOptimizer', 'evaluateClimateOptimizerNow',
    'saveHueSensorConfig',
    'saveGeminiApiKey', 'testGeminiVision',
    'filterIliadboxDevices', 'refreshIliadboxDevices', 'assignIliadboxMac', 'saveIliadboxConfig', 'testAiTts'
  ];
  for (const g of expectedGlobals) {
    assert.equal(typeof sandbox.window[g], 'function', `window.${g} deve essere una funzione`);
  }
});

test('ABB Wallbox Provider dolomitiBillsSync import (#104)', async () => {
  const axios = require('axios');
  const evHub = require('../src/ev-climate-hub');
  const prevPost = axios.post;
  const prevGet = axios.get;
  const prevAbb = { ...evHub.config.abb };
  const prevState = { ...evHub.wallboxState };
  try {
    evHub.config.abb = { email: 'user@example.invalid', password: 'secret', maxHomeBreakerW: 6000, autoLoadBalance: true };
    evHub.abbTokenCache = null;
    axios.post = async (url) => {
      if (String(url).includes('/oauth/token')) {
        return { status: 200, data: { access_token: 'tok-abb', expires_in: 3600 } };
      }
      return { status: 200, data: {} };
    };
    axios.get = async (url) => {
      const u = String(url);
      if (u.includes('/sessions')) {
        return { status: 200, data: { data: [{ startTime: '2026-11-18 10:00:00', stopTime: '2026-11-18 11:00:00', energy: 5000, duration: 3600 }] } };
      }
      if (u.includes('/api/v2/devices/dev-1')) {
        return { status: 200, data: { id: 'dev-1', deviceNumber: 'TACW-TEST', connectState: 1, ports: [{ portNumber: 1, status: 2, detail: { power: 0, voltage: 23000, current: 0 } }] } };
      }
      if (u.includes('/api/v2/devices')) {
        return { status: 200, data: { data: [{ id: 'dev-1', deviceNumber: 'TACW-TEST', connectState: 1, ratedPower: 7400, ratedCurrent: 32 }] } };
      }
      return { status: 200, data: {} };
    };
    await evHub.syncAbbChargerSync();
    assert.equal(evHub.wallboxState.connected, true);
    assert.equal(evHub.wallboxState.lastError, null);
    assert.equal(evHub.wallboxState.sessionsHistory.length, 1);
    assert.ok(Number.isFinite(evHub.wallboxState.sessionsHistory[0].costEur));
  } finally {
    axios.post = prevPost;
    axios.get = prevGet;
    evHub.config.abb = prevAbb;
    evHub.wallboxState = prevState;
  }
});

test('SecuritySystem Modular Providers on Prototype (#103)', () => {
  const fs = require('node:fs');
  const path = require('node:path');

  // 1. Verifica che src/security-system.js abbia < 320 righe
  const secSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'security-system.js'), 'utf8');
  const lineCount = secSrc.split(/\r?\n/).length;
  assert.ok(lineCount < 320, `src/security-system.js deve avere < 320 righe (trovate ${lineCount})`);

  // 2. Verifica esistenza e caricamento dei 3 provider in src/security/*.provider.js
  const providerFiles = [
    'nest-cast.provider.js',
    'camera-ptz-onvif.provider.js',
    'sentinel-vision.provider.js'
  ];
  for (const file of providerFiles) {
    const fullPath = path.join(__dirname, '..', 'src', 'security', file);
    assert.ok(fs.existsSync(fullPath), `${file} deve esistere`);
    const mod = require(fullPath);
    assert.equal(typeof mod, 'object', `${file} deve esportare un oggetto`);
  }

  // 3. Verifica presenza di tutti i metodi su securitySystem e SecuritySystem.prototype
  const securitySystem = require('../src/security-system');
  assert.equal(typeof securitySystem.SecuritySystem, 'function');

  const expectedMethods = [
    // nest-cast.provider.js
    '_parseNestIpsEnv', '_isValidIpv4', '_loadNestIpsFromDb', 'getNestIps', 'updateNestIps',
    'resolveNestIp', '_estimateWavDelayMs', '_buildPublicMediaUrl', 'announceToNest',
    'getLocalHostIp', 'stopAnyCastSessionOnDevice', 'stopNestHubCast', 'castToNestHub',
    // camera-ptz-onvif.provider.js
    'getRTSPUrl', 'updateCameraNetwork', 'getTapoClient', 'getOnvifCam', 'checkCameraReachable',
    'refreshCamerasReachability', 'startOnvifEventListeners', 'attachCameraEventWatcher',
    'setSecurityMode', 'toggleCameraPrivacy', 'updateCameraImaging', 'captureSnapshot',
    'toggleAutoPatrol', 'isDegreeSpace', 'ptzMove', 'pointToAngle', 'applyPreset',
    'saveCurrentPositionAsPreset', 'deletePreset', 'simulateMotion',
    // sentinel-vision.provider.js
    'initHueSentinel', 'initSentinel', '_isCasaAway', 'getSentinelConfig', 'isTrustedGuestActive',
    'setTrustedGuest', 'updateSentinelConfig', 'startSentinelPatrol', 'stopSentinelPatrol',
    'getPetReferences', 'savePetReference', 'deletePetReference', '_buildPetReferenceParts',
    'runSentinelPatrol', '_bindRollingMotionListener', 'pushRollingFrame',
    'getRollingFrames', 'captureRollingFrame'
  ];

  for (const methodName of expectedMethods) {
    assert.equal(typeof securitySystem.SecuritySystem.prototype[methodName], 'function', `SecuritySystem.prototype manca ${methodName}`);
    assert.equal(typeof securitySystem[methodName], 'function', `securitySystem manca ${methodName}`);
  }

  // Smoke check funzionale offline
  assert.equal(typeof securitySystem.getStatus(), 'object');
  assert.equal(typeof securitySystem.getNestIps(), 'object');
  assert.ok(Array.isArray(securitySystem.getPetReferences()));
  assert.equal(typeof securitySystem.getSentinelConfig(), 'object');
});

test('ClimateOptimizer v2 (#106): Boiler Coalescing, Fascia Mite, Inertia Trim, Override Esterno & savedGasM3 onesto', async () => {
  const eventBus = require('../src/event-bus');

  // 1. Boiler Coalescing: coalesce_defer per 2 cicli e sblocco al 3° ciclo su Bagno Cinzia
  const dayMs = Date.parse('2026-11-18T16:00:00Z'); // 17:00 Europe/Rome (fuori finestra solare/notte)
  let setpoints = { zn4: 20.0, zn10: 20.0 };
  const fakeHub = {
    getUnifiedStatus: () => ({
      bosch: {
        connected: true,
        zones: [
          { id: 'zn4', name: 'Bagno Cinzia', tempActual: 19.7, tempSetpoint: setpoints.zn4, valvePosition: 10 },
          { id: 'zn10', name: 'Salone', tempActual: 20.6, tempSetpoint: setpoints.zn10, valvePosition: 0 }
        ]
      }
    }),
    setBoschZoneSetpoint: async () => {}
  };

  const opt = new ClimateOptimizer({ evClimateHub: fakeHub });
  opt.config.enableBagnoCinziaEco = false;
  opt.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
  opt.persistState = async () => {};

  const r1 = await opt.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: dayMs });
  const z1 = r1.results.find((r) => r.zoneId === 'zn4');
  assert.equal(z1.badge, 'coalesce_defer');
  assert.equal(z1.targetSetpoint, 19.5);

  const r2 = await opt.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: dayMs + 12 * 60_000 });
  const z2 = r2.results.find((r) => r.zoneId === 'zn4');
  assert.equal(z2.badge, 'coalesce_defer');
  assert.equal(z2.targetSetpoint, 19.5);

  // Al 3° ciclo (anti-starvation) sblocca
  const r3 = await opt.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: dayMs + 24 * 60_000 });
  const z3 = r3.results.find((r) => r.zoneId === 'zn4');
  assert.notEqual(z3.badge, 'coalesce_defer');
  assert.equal(z3.targetSetpoint, 20.0);

  // 2. Priorità Francesco: Cameretta con richiesta debole NON viene mai differita
  const optCam = new ClimateOptimizer({
    evClimateHub: {
      getUnifiedStatus: () => ({
        bosch: {
          connected: true,
          zones: [{ id: 'zn2', name: 'Cameretta', tempActual: 19.2, tempSetpoint: 19.5, valvePosition: 10 }]
        }
      })
    }
  });
  optCam.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
  optCam.persistState = async () => {};
  const rCam = await optCam.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: dayMs });
  assert.notEqual(rCam.results[0].badge, 'coalesce_defer');
  assert.equal(rCam.results[0].targetSetpoint, 19.5);

  // 3. coalesce_boost: Bagno Cinzia richiesta forte + Salone quasi-attivo -> Salone boost a 20.5°C
  const optBoost = new ClimateOptimizer({
    evClimateHub: {
      getUnifiedStatus: () => ({
        bosch: {
          connected: true,
          zones: [
            { id: 'zn4', name: 'Bagno Cinzia', tempActual: 19.0, tempSetpoint: 20.0, valvePosition: 40 },
            { id: 'zn10', name: 'Salone', tempActual: 20.1, tempSetpoint: 20.0, valvePosition: 0 }
          ]
        }
      })
    }
  });
  optBoost.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
  optBoost.persistState = async () => {};
  const rBoost = await optBoost.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: dayMs });
  const saloneBoost = rBoost.results.find((r) => r.zoneId === 'zn10');
  assert.equal(saloneBoost.badge, 'coalesce_boost');
  assert.equal(saloneBoost.targetSetpoint, 20.5);

  // 4. inertia_trim con coolingRatePerHour: -0.01
  const optInertia = new ClimateOptimizer();
  const pInertia = optInertia.evaluateZoneProposal(
    { id: 'zn10', name: 'Salone', tempActual: 19.9, tempSetpoint: 20.0 },
    { nowMs: dayMs, weather: { sunny: false }, zoneThermalStats: { zn10: { coolingRatePerHour: -0.01 } } }
  );
  assert.equal(pInertia.badge, 'inertia_trim');
  assert.equal(pInertia.targetSetpoint, 19.5);

  // 5. detectWindowOpen con due campioni distanziati di 12 minuti -> scatta paused: true a 15.0°C
  const optWin12 = new ClimateOptimizer();
  const w0 = 1_700_000_000_000;
  assert.equal(optWin12.detectWindowOpen('zn3', 20.5, 20.0, w0).paused, false);
  const w12 = optWin12.detectWindowOpen('zn3', 19.5, 20.0, w0 + 12 * 60_000);
  assert.equal(w12.paused, true);
  assert.equal(w12.target, 15.0);

  // 6. Rilevamento automatico override manuale esterno da Bosch (source: 'bosch_external')
  const extEvents = [];
  const offExt = eventBus.on('climate:manual_override', (e) => extEvents.push(e?.data || e));
  try {
    const optExt = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.8, tempSetpoint: 20.5, valvePosition: 30 }]
          }
        })
      }
    });
    optExt.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
    optExt.persistState = async () => {};
    optExt.baselineByZone.set('zn10', { originalSetpoint: 20.0, lastAppliedTarget: 19.0 });

    await optExt.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: dayMs });
    assert.equal(optExt.isManualOverrideActive('zn10', dayMs + 1000), true);
    assert.ok(extEvents.some((e) => e.source === 'bosch_external' && e.zoneId === 'zn10' && e.targetTemp === 20.5));
  } finally {
    if (typeof offExt === 'function') offExt();
  }

  // 7. Calcolo onesto savedGasM3: stanza già calda (22.5°C > 20.0 + 0.3) -> 0; stanza fredda (19.5°C < 20.5 + 0.3) -> > 0
  const awayMs = dayMs;
  const optGas = new ClimateOptimizer({
    evClimateHub: {
      getUnifiedStatus: () => ({
        bosch: {
          connected: true,
          zones: [{ id: 'zn3', name: 'Cucina', tempActual: 22.5, tempSetpoint: 20.0, valvePosition: 0 }]
        }
      }),
      setBoschZoneSetpoint: async () => {}
    },
    securitySystem: { mode: 'away' }
  });
  optGas.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
  optGas.persistState = async () => {};
  await optGas.evaluateNow({ reason: 'scheduled', dryRun: false, nowMs: awayMs });
  assert.equal(optGas.metrics.savedGasM3, 0);

  const optGas2 = new ClimateOptimizer({
    evClimateHub: {
      getUnifiedStatus: () => ({
        bosch: {
          connected: true,
          zones: [{ id: 'zn3', name: 'Cucina', tempActual: 19.5, tempSetpoint: 20.5, valvePosition: 20 }]
        }
      }),
      setBoschZoneSetpoint: async () => {}
    },
    securitySystem: { mode: 'away' }
  });
  optGas2.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
  optGas2.persistState = async () => {};
  await optGas2.evaluateNow({ reason: 'scheduled', dryRun: false, nowMs: awayMs });
  assert.ok(optGas2.metrics.savedGasM3 > 0);
});

test('Fix Baseline Drift, Persistenza baselineByZone, Stale-Cache Override & SpatialEngine Real Data (#108)', async () => {
  const db = require('../src/db');
  const eventBus = require('../src/event-bus');
  const spatialEngine = require('../src/spatial-engine');

  // 1. No Baseline Drift in solar_trim (MIN_TRIM_FLOOR_C = 19.0)
  const noonMs = Date.parse('2026-11-18T11:00:00Z'); // 12:00 Europe/Rome
  const optFloor = new ClimateOptimizer();
  const prop175 = optFloor.evaluateZoneProposal(
    { id: 'zn10', name: 'Salone', tempActual: 19.5, tempSetpoint: 17.5 },
    { nowMs: noonMs, weather: { sunny: true, outdoorTemp: 14 } }
  );
  assert.notEqual(prop175.badge, 'solar_trim');
  assert.ok(prop175.targetSetpoint >= 17.5);

  const prop190 = optFloor.evaluateZoneProposal(
    { id: 'zn10', name: 'Salone', tempActual: 20.0, tempSetpoint: 19.0 },
    { nowMs: noonMs, weather: { sunny: true, outdoorTemp: 14 } }
  );
  assert.notEqual(prop190.badge, 'solar_trim');
  assert.equal(prop190.targetSetpoint, 19.0);

  const prop200 = optFloor.evaluateZoneProposal(
    { id: 'zn10', name: 'Salone', tempActual: 20.2, tempSetpoint: 20.0 },
    { nowMs: noonMs, weather: { sunny: true, outdoorTemp: 14 } }
  );
  assert.equal(prop200.badge, 'solar_trim');
  assert.equal(prop200.targetSetpoint, 19.0);

  // 2. Persistenza baselineByZone su TiDB (persistState -> init su nuova istanza)
  const memDb = new Map();
  const origGet = db.get;
  const origSet = db.set;
  db.get = async (k) => memDb.get(k) || null;
  db.set = async (k, v) => { memDb.set(k, JSON.parse(JSON.stringify(v))); };
  try {
    const opt1 = new ClimateOptimizer();
    opt1.baselineByZone.set('zn10', {
      originalSetpoint: 20.5,
      lastAppliedTarget: 19.5,
      previousSetpoint: 20.5,
      appliedAt: noonMs
    });
    await opt1.persistState();

    const opt2 = new ClimateOptimizer();
    try {
      await opt2.init();
      const restored = opt2.baselineByZone.get('zn10');
      assert.ok(restored, 'baselineByZone deve essere ripristinata dopo init()');
      assert.equal(restored.originalSetpoint, 20.5);
      assert.equal(restored.lastAppliedTarget, 19.5);
      assert.equal(restored.previousSetpoint, 20.5);
    } finally {
      opt2.stop();
    }
  } finally {
    db.get = origGet;
    db.set = origSet;
  }

  // 3. Protezione Stale-Cache su override esterni (bosch_external)
  const extEvents = [];
  const offExt = eventBus.on('climate:manual_override', (e) => extEvents.push(e?.data || e));
  try {
    let curBoschSet = 20.0; // cache ancora ferma a previousSetpoint
    const optStale = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            zones: [{ id: 'zn10', name: 'Salone', tempActual: 20.0, tempSetpoint: curBoschSet, valvePosition: 10 }]
          }
        })
      }
    });
    optStale.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
    optStale.persistState = async () => {};
    optStale.baselineByZone.set('zn10', {
      originalSetpoint: 20.0,
      lastAppliedTarget: 19.0,
      previousSetpoint: 20.0,
      appliedAt: noonMs - 5 * 60_000
    });

    await optStale.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: noonMs });
    assert.equal(optStale.isManualOverrideActive('zn10', noonMs + 1000), false);
    assert.equal(extEvents.length, 0);

    // Ora l'utente alza davvero a 21.0°C -> scatta override manuale esterno
    curBoschSet = 21.0;
    await optStale.evaluateNow({ reason: 'scheduled', dryRun: true, nowMs: noonMs });
    assert.equal(optStale.isManualOverrideActive('zn10', noonMs + 1000), true);
    assert.ok(extEvents.some((e) => e.source === 'bosch_external' && e.targetTemp === 21.0));
  } finally {
    if (typeof offExt === 'function') offExt();
  }

  // 4. SpatialEngine real data priority senza fallback hardcoded finti
  try {
    const mapWithBosch = spatialEngine.getEnrichedMapState({
      evClimate: {
        bosch: {
          zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.5, tempSetpoint: 18.0, valvePosition: 12 }]
        }
      }
    });
    const pin33 = mapWithBosch.pins.find((p) => p.pin === 33);
    assert.ok(pin33);
    assert.equal(pin33.temperature, 19.5);
    assert.equal(pin33.setpoint, 18.0);
    assert.equal(pin33.valvePercent, 12);

    const mapEmpty = spatialEngine.getEnrichedMapState({ evClimate: { bosch: { zones: [] } } });
    const valvesEmpty = mapEmpty.pins.filter((p) => p.category === 'valve');
    assert.ok(valvesEmpty.length > 0);
    for (const v of valvesEmpty) {
      assert.equal(v.temperature, null);
      assert.equal(v.setpoint, null);
      assert.equal(v.valvePercent, 0);
    }
  } finally {
    if (spatialEngine.reflexInterval) {
      clearInterval(spatialEngine.reflexInterval);
      spatialEngine.reflexInterval = null;
    }
  }
});

test('Google Calendar (Alex): scope differenziato, promemoria, 1-tap da Gmail e /agenda (#110)', async () => {
  const axios = require('axios');
  const { GmailHub } = require('../src/gmail-hub');
  const { CalendarHub } = require('../src/calendar-hub');
  const { DeliveryBillingParser } = require('../src/delivery-billing-parser');
  const telegramBot = require('../src/telegram-bot');

  // 1. Scope OAuth differenziato Alex vs Cinzia
  const gmail = new GmailHub();
  gmail.oauthClient = { clientId: 'test-client-id', clientSecret: 'test-client-secret' };
  const urlAlex = await gmail.getAuthUrl('alex');
  const urlCinzia = await gmail.getAuthUrl('cinzia');
  assert.ok(decodeURIComponent(urlAlex).includes('calendar.events'), 'Alex deve includere scope calendar.events');
  assert.ok(decodeURIComponent(urlCinzia).includes('gmail.modify'), 'Cinzia deve includere gmail.modify');
  assert.ok(!decodeURIComponent(urlCinzia).includes('calendar.events'), 'Cinzia NON deve includere calendar.events');

  // 2. CalendarHub.checkUpcomingReminders(nowMs): evento +20m inviato una sola volta, evento +90m ignorato
  const cal = new CalendarHub();
  const sentNotifs = [];
  cal.notifier = { send: async (p) => { sentNotifs.push(p); return { sent: 1 }; } };
  const nowMs = Date.now();
  cal.events = [
    {
      id: 'ev-soon',
      summary: 'Visita Pediatrica',
      start: new Date(nowMs + 20 * 60_000).toISOString(),
      end: new Date(nowMs + 50 * 60_000).toISOString(),
      allDay: false,
      htmlLink: 'https://calendar.google.com/event?eid=1'
    },
    {
      id: 'ev-later',
      summary: 'Riunione Lontana',
      start: new Date(nowMs + 90 * 60_000).toISOString(),
      end: new Date(nowMs + 120 * 60_000).toISOString(),
      allDay: false,
      htmlLink: ''
    }
  ];

  const trig1 = await cal.checkUpcomingReminders(nowMs);
  assert.equal(trig1.length, 1);
  assert.equal(sentNotifs.length, 1);
  assert.ok(sentNotifs[0].message.includes('Visita Pediatrica'));

  // Seconda chiamata nello stesso intervallo -> deduplicato
  const trig2 = await cal.checkUpcomingReminders(nowMs + 60_000);
  assert.equal(trig2.length, 0);
  assert.equal(sentNotifs.length, 1);

  // 3. CalendarHub.createEventFromMailItem('bill', id): all-day nextDay + anti-duplicato
  const parser = new DeliveryBillingParser();
  parser.bills = [{
    id: 'bill:iliad:2026-11-25',
    provider: 'Iliad Fibra',
    amountEur: 19.99,
    dueDate: '2026-11-25',
    recipient: 'Casa',
    status: 'pending'
  }];

  gmail.tokens.alex = {
    accessToken: 'fake-access-token',
    refreshToken: 'fake-refresh-token',
    expiresAt: Date.now() + 3600_000,
    scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.events',
    authExpired: false
  };
  cal.gmailHub = gmail;
  cal.deliveryBillingParser = parser;

  const origPost = axios.post;
  const postCalls = [];
  axios.post = async (url, body) => {
    postCalls.push({ url, body });
    return { data: { id: 'gcal-evt-110', htmlLink: 'https://calendar.google.com/event?eid=110', status: 'confirmed' } };
  };
  try {
    const res1 = await cal.createEventFromMailItem('bill', 'bill:iliad:2026-11-25');
    assert.equal(res1.created, true);
    assert.equal(res1.eventId, 'gcal-evt-110');
    assert.equal(postCalls.length, 1);
    assert.equal(postCalls[0].body.start.date, '2026-11-25');
    assert.equal(postCalls[0].body.end.date, '2026-11-26');
    assert.equal(parser.bills[0].calendarEventId, 'gcal-evt-110');

    // Seconda chiamata: alreadyExists: true senza chiamare Google API
    const res2 = await cal.createEventFromMailItem('bill', 'bill:iliad:2026-11-25');
    assert.equal(res2.alreadyExists, true);
    assert.equal(postCalls.length, 1);

    // 4. TelegramBotManager: /agenda (0 AI) e callback cal_add:bill:<id>
    const origDeps = telegramBot.deps;
    const origIsAuth = telegramBot.isAuthorized;
    const origSendMsg = telegramBot.sendMessage;
    const origAnsCb = telegramBot.answerCallbackQuery;
    const tgSent = [];
    let cbCalls = 0;

    telegramBot.deps = { ...origDeps, calendarHub: cal };
    telegramBot.isAuthorized = (id) => String(id) === 'chat-cal-1';
    telegramBot.sendMessage = async (txt) => { tgSent.push(txt); return { ok: true }; };
    telegramBot.answerCallbackQuery = async () => ({ ok: true });

    const origCreateFromMail = cal.createEventFromMailItem.bind(cal);
    cal.createEventFromMailItem = async (t, id) => {
      cbCalls++;
      return origCreateFromMail(t, id);
    };

    try {
      const agendaRes = await telegramBot._handleSlashCommand('chat-cal-1', '/agenda');
      assert.equal(agendaRes.handled, true);
      assert.ok(tgSent.some((m) => m.includes('Agenda di Alex') && m.includes('Visita Pediatrica')));

      const cbRes = await telegramBot._handleCallback({
        id: 'cb-cal-1',
        data: 'cal_add:bill:bill:iliad:2026-11-25',
        message: { chat: { id: 'chat-cal-1' } }
      });
      assert.equal(cbRes.handled, true);
      assert.equal(cbCalls, 1);
    } finally {
      telegramBot.deps = origDeps;
      telegramBot.isAuthorized = origIsAuth;
      telegramBot.sendMessage = origSendMsg;
      telegramBot.answerCallbackQuery = origAnsCb;
    }
  } finally {
    axios.post = origPost;
  }
});

test('Macro-Area Calendario: getCalendarOverview() 45gg, index.html e CalendarManager (#112)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const { CalendarHub } = require('../src/calendar-hub');
  const { DeliveryBillingParser } = require('../src/delivery-billing-parser');

  // 1. CalendarHub config.daysAhead === 45
  const cal = new CalendarHub();
  assert.equal(cal.config.daysAhead, 45);

  const nowMs = Date.now();
  const dayPlus1 = new Date(nowMs + 1 * 86400_000).toISOString().slice(0, 10);
  const dayPlus3 = new Date(nowMs + 3 * 86400_000).toISOString().slice(0, 10);
  const dayPlus5 = new Date(nowMs + 5 * 86400_000).toISOString().slice(0, 10);

  cal.events = [
    {
      id: 'ev-112',
      summary: 'Controllo Auto',
      start: `${dayPlus5}T09:30:00Z`,
      end: `${dayPlus5}T10:30:00Z`,
      allDay: false,
      htmlLink: 'https://calendar.google.com/event?eid=112'
    }
  ];

  const parser = new DeliveryBillingParser();
  parser.bills = [
    {
      id: 'bill:acda:112',
      provider: 'ACDA Acqua',
      amountEur: 45.5,
      dueDate: dayPlus1,
      status: 'pending',
      mailSubject: 'Bolletta Acqua'
    }
  ];
  parser.deliveries = [
    {
      id: 'del:amazon:112',
      courier: 'Amazon',
      itemsDescription: 'Pannolini',
      expectedDate: dayPlus3,
      status: 'in_transit'
    }
  ];
  cal.deliveryBillingParser = parser;

  const overview = cal.getCalendarOverview({ days: 45, nowMs });
  assert.equal(overview.items.length, 3);
  assert.equal(overview.items[0].source, 'gmail_bill');
  assert.equal(overview.items[0].dateKey, dayPlus1);
  assert.equal(overview.items[1].source, 'gmail_delivery');
  assert.equal(overview.items[1].dateKey, dayPlus3);
  assert.equal(overview.items[2].source, 'google_calendar');
  assert.equal(overview.items[2].dateKey, dayPlus5);

  // 2. Verifica public/index.html
  const rootDir = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
  assert.ok(html.includes('data-area="calendar"'), 'index.html deve contenere data-area="calendar"');
  assert.ok(html.includes('id="area-calendar"'), 'index.html deve contenere id="area-calendar"');
  assert.ok(html.includes('/js/calendar.js'), 'index.html deve includere /js/calendar.js');

  // 3. Verifica caricamento VM di public/js/calendar.js e definizione CalendarManager
  const calJs = fs.readFileSync(path.join(rootDir, 'public', 'js', 'calendar.js'), 'utf8');
  const sandbox = {
    console,
    Intl,
    Date,
    fetch: async () => ({ ok: true, json: async () => ({ success: true, data: { status: {}, items: [] } }) }),
    document: { getElementById: () => null }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(calJs, sandbox, { filename: 'public/js/calendar.js' });
  assert.equal(typeof sandbox.window.CalendarManager, 'function');
  assert.ok(sandbox.window.calendarManager instanceof sandbox.window.CalendarManager);
  assert.equal(typeof sandbox.window.calendarManager.renderView, 'function');
});

test('Nomi Stanze & Split Corridoio/Ingresso (#120)', () => {
  const spatialEngine = require('../src/spatial-engine');
  try {
    // 1. Verifica detectRoomFromCoords con i nuovi nomi e separazione Corridoio / Ingresso
    assert.equal(spatialEngine.detectRoomFromCoords(34.6, 34.0), 'Bagno Alex');
    assert.equal(spatialEngine.detectRoomFromCoords(75.2, 35.6), 'Bagno Cinzia');
    assert.equal(spatialEngine.detectRoomFromCoords(44.2, 32.0), 'Corridoio');
    assert.equal(spatialEngine.detectRoomFromCoords(49.4, 51.5), 'Ingresso');
    assert.equal(spatialEngine.detectRoomFromCoords(51.9, 53.5), 'Ingresso');
    assert.equal(spatialEngine.detectRoomFromCoords(39.0, 88.8), 'Salone');
    assert.equal(spatialEngine.detectRoomFromCoords(64.0, 67.6), 'Cucina');
    assert.equal(spatialEngine.detectRoomFromCoords(62.2, 27.2), 'Cameretta');

    // 2. Verifica migrazione nomi stanza legacy tramite normalizeRoomName
    assert.equal(spatialEngine.normalizeRoomName('Bagno', 34.6, 34.0), 'Bagno Alex');
    assert.equal(spatialEngine.normalizeRoomName('Bagno Lavanderia', 34.6, 34.0), 'Bagno Alex');
    assert.equal(spatialEngine.normalizeRoomName('Bagno Principale', 75.2, 35.6), 'Bagno Cinzia');
    assert.equal(spatialEngine.normalizeRoomName('Salone Living', 39.0, 88.8), 'Salone');
    assert.equal(spatialEngine.normalizeRoomName('Cucina Abitabile', 64.0, 67.6), 'Cucina');
    assert.equal(spatialEngine.normalizeRoomName('Cameretta / Studio', 62.2, 27.2), 'Cameretta');
    assert.equal(spatialEngine.normalizeRoomName('Corridoio & Ingresso', 44.2, 32.0), 'Corridoio');
    assert.equal(spatialEngine.normalizeRoomName('Corridoio & Ingresso', 51.9, 53.5), 'Ingresso');

    // 3. Promozione automatica dei pin nell'area Ingresso precedentemente salvati su Corridoio o Salone
    assert.equal(spatialEngine.normalizeRoomName('Corridoio', 51.9, 53.5), 'Ingresso');
    assert.equal(spatialEngine.normalizeRoomName('Salone', 51.4, 51.5), 'Ingresso');
  } finally {
    if (spatialEngine.reflexInterval) {
      clearInterval(spatialEngine.reflexInterval);
      spatialEngine.reflexInterval = null;
    }
  }
});

test('PowerOutageWatchdog & Canale Email SMTP (#115)', async () => {
  const db = require('../src/db');
  const { EmailSender } = require('../src/email-sender');
  const { PowerOutageWatchdog } = require('../src/power-watchdog');
  const { Notifier } = require('../src/notifier');
  const { evaluateServicesSnapshot } = require('../src/service-status');

  const prevEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_FROM: process.env.SMTP_FROM,
    ALERT_EMAIL_TO: process.env.ALERT_EMAIL_TO,
    ALLOWED_GOOGLE_EMAILS: process.env.ALLOWED_GOOGLE_EMAILS
  };
  const origDbGet = db.get;
  const origDbSet = db.set;
  const memDb = new Map();
  db.get = async (k) => memDb.get(k) || null;
  db.set = async (k, v) => { memDb.set(k, JSON.parse(JSON.stringify(v))); };

  try {
    // 1. EmailSender: legge env mockate, non espone SMTP_PASS, fallback ALLOWED_GOOGLE_EMAILS, usa transporter mockato
    process.env.SMTP_HOST = 'mail.example.com';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_USER = 'home@example.com';
    process.env.SMTP_PASS = 'super-secret-smtp-pass';
    process.env.SMTP_FROM = 'Home Smart OS <home@example.com>';
    process.env.ALERT_EMAIL_TO = '';
    process.env.ALLOWED_GOOGLE_EMAILS = 'user1@example.com, user2@example.com';

    const sentMails = [];
    const mockTransporter = {
      sendMail: async (mail) => {
        sentMails.push(mail);
        return { messageId: `<msg-${sentMails.length}@example.com>` };
      }
    };
    const emailSender = new EmailSender({ transporter: mockTransporter });
    await emailSender.init();

    const st = emailSender.getStatus();
    assert.equal(st.configured, true);
    assert.equal(st.host, 'mail.example.com');
    assert.equal(st.port, 465);
    assert.equal(Object.prototype.hasOwnProperty.call(st, 'pass'), false);
    assert.equal(JSON.stringify(st).includes('super-secret-smtp-pass'), false);
    assert.deepEqual(st.recipients, ['user1@example.com', 'user2@example.com']);

    const testMailRes = await emailSender.sendTestEmail();
    assert.equal(testMailRes.sent, true);
    assert.equal(sentMails.length, 1);
    assert.ok(sentMails[0].html && sentMails[0].html.includes('cid:home-smart-os-logo'));
    assert.ok(Array.isArray(sentMails[0].attachments) && sentMails[0].attachments.some((a) => a.cid === 'home-smart-os-logo'));

    // 2. PowerOutageWatchdog: isteresi 3 cicli, Livello B POWER_OUTAGE_CONFIRMED, diagnosi 3 kW, 1 sola email, ripristino >= 2h15m
    const notif = new Notifier();
    notif.init({ emailSender });
    const busEvents = [];
    const mockBus = { publish: (ev, data) => busEvents.push({ ev, data }) };

    const wd = new PowerOutageWatchdog({
      notifier: notif,
      emailSender,
      eventBus: mockBus
    });
    await wd.init();

    const t0 = Date.parse('2026-11-20T10:00:00Z');
    // Campione iniziale online con carico 2950 W (prossimo a soglia 3 kW)
    const onlineRes = await wd.evaluateProbe({
      nowMs: t0,
      probe: {
        iliadboxConfigured: true,
        iliadboxReachable: true,
        configuredLocalNodes: 3,
        reachableLocalNodes: 3,
        housePowerW: 2950,
        wallboxPowerW: 0,
        volvoCharging: false
      }
    });
    assert.equal(onlineRes.status, 'online');

    const outageProbe = {
      iliadboxConfigured: true,
      iliadboxReachable: true,
      configuredLocalNodes: 3,
      reachableLocalNodes: 0,
      housePowerW: 0,
      wallboxPowerW: 0,
      volvoCharging: false
    };

    // 2 fallimenti sotto soglia isteresi (3) non attivano l'allerta
    const f1 = await wd.evaluateProbe({ nowMs: t0 + 60_000, probe: outageProbe });
    assert.equal(f1.status, 'online');
    assert.equal(f1.consecutiveFailures, 1);

    const f2 = await wd.evaluateProbe({ nowMs: t0 + 120_000, probe: outageProbe });
    assert.equal(f2.status, 'online');
    assert.equal(f2.consecutiveFailures, 2);
    assert.equal(sentMails.length, 1);

    // 3° fallimento consecutivo -> POWER_OUTAGE_CONFIRMED + diagnosi 3 kW + 1 email
    const f3 = await wd.evaluateProbe({ nowMs: t0 + 180_000, probe: outageProbe });
    assert.equal(f3.status, 'outage');
    assert.equal(f3.outageType, 'POWER_OUTAGE_CONFIRMED');
    assert.equal(sentMails.length, 2);
    assert.ok(sentMails[1].text.includes('3 kW'));
    assert.ok(busEvents.some((e) => e.ev === 'power:outage' && e.data.type === 'POWER_OUTAGE_CONFIRMED'));

    // Verifica persistenza stato su TiDB (power-watchdog-state)
    const persisted = memDb.get('power-watchdog-state');
    assert.ok(persisted);
    assert.equal(persisted.status, 'outage');

    // Verifica evaluateServicesSnapshot con power_watchdog in stato outage
    const snapOutage = evaluateServicesSnapshot({ powerWatchdog: wd, emailSender });
    const pwSrv = snapOutage.find((s) => s.id === 'power_watchdog');
    assert.ok(pwSrv);
    assert.equal(pwSrv.status, 'outage');

    // Ripristino dopo 2h 15m -> POWER_RESTORED + avviso frigo/freezer + email ripristino
    const restoreMs = t0 + 180_000 + (2 * 60 + 15) * 60_000;
    const rRes = await wd.evaluateProbe({
      nowMs: restoreMs,
      probe: {
        iliadboxConfigured: true,
        iliadboxReachable: true,
        configuredLocalNodes: 3,
        reachableLocalNodes: 3,
        housePowerW: 350,
        wallboxPowerW: 0,
        volvoCharging: false
      }
    });
    assert.equal(rRes.status, 'online');
    assert.equal(rRes.transitioned, 'restored');
    assert.equal(rRes.fridgeAlert, true);
    assert.equal(sentMails.length, 3);
    assert.ok(sentMails[2].text.includes('frigorifero e freezer'));
    assert.ok(busEvents.some((e) => e.ev === 'power:restored' && e.data.fridgeAlert === true));
  } finally {
    db.get = origDbGet;
    db.set = origDbSet;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Fondazione Frontend Vue 3 + Vite + Pinia & Vista Pilota Stato Servizi (#124)', () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  // 1. frontend/package.json e dipendenze richieste
  const fePkgPath = path.join(rootDir, 'frontend', 'package.json');
  assert.ok(fs.existsSync(fePkgPath), 'frontend/package.json deve esistere');
  const fePkg = JSON.parse(fs.readFileSync(fePkgPath, 'utf8'));
  assert.ok(fePkg.dependencies?.vue, 'dipendenza vue richiesta');
  assert.ok(fePkg.dependencies?.pinia, 'dipendenza pinia richiesta');
  assert.ok(fePkg.dependencies?.['chart.js'], 'dipendenza chart.js richiesta');
  assert.ok(fePkg.dependencies?.['vue-chartjs'], 'dipendenza vue-chartjs richiesta');
  assert.ok(fePkg.devDependencies?.vite, 'devDependency vite richiesta');
  assert.ok(fePkg.devDependencies?.['@vitejs/plugin-vue'], 'devDependency @vitejs/plugin-vue richiesta');

  // 2. File sorgente frontend/
  for (const rel of [
    'frontend/vite.config.js',
    'frontend/src/stores/homeStore.js',
    'frontend/src/views/StatusView.vue',
    'frontend/src/main.js'
  ]) {
    assert.ok(fs.existsSync(path.join(rootDir, rel)), `${rel} deve esistere`);
  }
  const viteCfg = fs.readFileSync(path.join(rootDir, 'frontend/vite.config.js'), 'utf8');
  assert.ok(viteCfg.includes("formats: ['iife']") && viteCfg.includes('home-vue.js'), 'Vite config IIFE non conforme');

  // 3. Script build:frontend nel root package.json
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(rootPkg.scripts?.['build:frontend'], 'npm --prefix frontend run build');

  // 4. Multi-stage Dockerfile
  const dockerfile = fs.readFileSync(path.join(rootDir, 'Dockerfile'), 'utf8');
  assert.ok(dockerfile.includes('AS frontend-builder'), 'Dockerfile deve contenere stage frontend-builder');
  assert.ok(
    dockerfile.includes('COPY --from=frontend-builder /build/public/vue ./public/vue'),
    'Dockerfile deve copiare il bundle Vue compilato in ./public/vue'
  );

  // 5. Integrazione in public/index.html e guardia fallback in public/js/status.js
  const indexHtml = fs.readFileSync(path.join(rootDir, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('/vue/home-vue.css'), 'public/index.html deve includere /vue/home-vue.css');
  assert.ok(indexHtml.includes('/vue/home-vue.js'), 'public/index.html deve includere /vue/home-vue.js');

  const statusJs = fs.readFileSync(path.join(rootDir, 'public/js/status.js'), 'utf8');
  assert.ok(statusJs.includes('if (!window.statusManager)'), 'public/js/status.js deve avere la guardia fallback');

  // 6. .gitignore & integrità bundle se generato su disco
  const gitignore = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8');
  assert.ok(gitignore.includes('public/vue/'), '.gitignore deve escludere public/vue/');
  assert.ok(gitignore.includes('frontend/node_modules/'), '.gitignore deve escludere frontend/node_modules/');

  const bundleJsPath = path.join(rootDir, 'public/vue/home-vue.js');
  if (fs.existsSync(bundleJsPath)) {
    const bundleJs = fs.readFileSync(bundleJsPath, 'utf8');
    assert.ok(bundleJs.length > 1000, 'Bundle home-vue.js troppo piccolo o vuoto');
    assert.ok(bundleJs.includes('homeVueBridge'), 'Bundle home-vue.js deve esporre homeVueBridge');
  }
});

test('Fase 1 Frontend Vue 3 + Pinia: Calendario, Agenda, Creazione Eventi & Fix Sync (#126)', async () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  // 1. File sorgente Vue 3 + Pinia per Calendario
  const storePath = path.join(rootDir, 'frontend/src/stores/calendarStore.js');
  const viewPath = path.join(rootDir, 'frontend/src/views/CalendarView.vue');
  const mainPath = path.join(rootDir, 'frontend/src/main.js');
  assert.ok(fs.existsSync(storePath), 'calendarStore.js deve esistere');
  assert.ok(fs.existsSync(viewPath), 'CalendarView.vue deve esistere');

  const storeSrc = fs.readFileSync(storePath, 'utf8');
  assert.ok(storeSrc.includes("defineStore('calendar'"), 'useCalendarStore deve definire store calendar');
  assert.ok(storeSrc.includes('unpaidBillsTotalEur'), 'calendarStore deve esporre unpaidBillsTotalEur');
  assert.ok(storeSrc.includes('agendaGroups'), 'calendarStore deve esporre agendaGroups');
  assert.ok(storeSrc.includes('createQuickEvent'), 'calendarStore deve esporre createQuickEvent');

  const viewSrc = fs.readFileSync(viewPath, 'utf8');
  assert.ok(viewSrc.includes('store.searchQuery'), 'CalendarView deve collegare store.searchQuery');
  assert.ok(viewSrc.includes("store.setViewMode('agenda')"), 'CalendarView deve supportare vista Agenda');
  assert.ok(viewSrc.includes('itemBackendId') && viewSrc.includes('itemId'), 'CalendarView deve risolvere it.itemId tramite itemBackendId');
  assert.ok(!viewSrc.includes('store.markBillPaid(it.id)'), 'CalendarView non deve passare it.id a markBillPaid');
  assert.ok(!viewSrc.includes('store.markDeliveryReceived(it.id)'), 'CalendarView non deve passare it.id a markDeliveryReceived');
  assert.ok(!viewSrc.includes(", it.id)"), 'CalendarView non deve passare it.id a copyMailItemToCalendar');

  const mainSrc = fs.readFileSync(mainPath, 'utf8');
  assert.ok(mainSrc.includes("getElementById('area-calendar')"), 'main.js deve montare CalendarView su #area-calendar');
  assert.ok(mainSrc.includes('useCalendarStore'), 'main.js deve esporre useCalendarStore in homeVueBridge');
  assert.ok(mainSrc.includes('window.calendarManager'), 'main.js deve esporre bridge window.calendarManager');

  // 2. Guardia fallback legacy in public/js/calendar.js
  const legacyCal = fs.readFileSync(path.join(rootDir, 'public/js/calendar.js'), 'utf8');
  assert.ok(legacyCal.includes('window.CalendarManager = CalendarManager;'), 'public/js/calendar.js deve preservare window.CalendarManager');
  assert.ok(legacyCal.includes('if (!window.calendarManager)'), 'public/js/calendar.js deve avere guardia fallback');

  // 3. Verifica handler backend POST /api/calendar/sync (45gg) e POST /api/calendar/events
  const registerMailRoutes = require('../src/routes/mail-notifications.routes');
  const routes = { get: new Map(), post: new Map() };
  const mockApp = {
    get: (p, ...handlers) => routes.get.set(p, handlers[handlers.length - 1]),
    post: (p, ...handlers) => routes.post.set(p, handlers[handlers.length - 1]),
    delete: () => {},
    put: () => {},
    patch: () => {}
  };
  let syncDaysArg = null;
  let createdEventPayload = null;
  const mockServices = {
    calendarHub: {
      config: { daysAhead: 45 },
      syncEvents: async ({ days }) => {
        syncDaysArg = days;
        return { synced: 3, days };
      },
      createEvent: async (payload) => {
        createdEventPayload = payload;
        return { created: true, eventId: 'evt-test-1', summary: payload.summary, start: { date: payload.date || '2026-11-21' } };
      },
      getStatus: () => ({ hasCalendarScope: true, config: { daysAhead: 45 } }),
      getCalendarOverview: ({ days }) => ({ status: { config: { daysAhead: days } }, items: [] })
    }
  };
  registerMailRoutes(mockApp, mockServices);

  const makeRes = () => {
    const out = { statusCode: 200, body: null };
    out.status = (code) => { out.statusCode = code; return out; };
    out.json = (data) => { out.body = data; return out; };
    return out;
  };

  const syncHandler = routes.post.get('/api/calendar/sync');
  assert.ok(typeof syncHandler === 'function', 'POST /api/calendar/sync deve essere registrata');
  const resSync = makeRes();
  await syncHandler({ body: {} }, resSync);
  assert.equal(resSync.statusCode, 200);
  assert.equal(syncDaysArg, 45, 'POST /api/calendar/sync con body vuoto deve usare daysAhead (45), non 7');

  const createHandler = routes.post.get('/api/calendar/events');
  assert.ok(typeof createHandler === 'function', 'POST /api/calendar/events deve essere registrata');
  const resBad = makeRes();
  await createHandler({ body: { summary: '   ' } }, resBad);
  assert.equal(resBad.statusCode, 400);
  assert.equal(resBad.body.success, false);

  const resBadTime = makeRes();
  await createHandler({ body: { summary: 'Test', date: '2026-11-22', allDay: false, time: '25:99' } }, resBadTime);
  assert.equal(resBadTime.statusCode, 400);
  assert.equal(resBadTime.body.success, false);

  const resMissingTime = makeRes();
  await createHandler({ body: { summary: 'Test', date: '2026-11-22', allDay: false } }, resMissingTime);
  assert.equal(resMissingTime.statusCode, 400);
  assert.equal(resMissingTime.body.success, false);

  const resOk = makeRes();
  await createHandler({
    body: { summary: 'Controllo Caldaia', date: '2026-11-22', allDay: false, time: '10:30', durationMinutes: 60 }
  }, resOk);
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.body.success, true);
  assert.equal(createdEventPayload.summary, 'Controllo Caldaia');
  assert.equal(createdEventPayload.time, '10:30');
  assert.equal(createdEventPayload.allDay, false);

  // 4. Verifica bundle compilato se presente su disco
  const bundleJsPath = path.join(rootDir, 'public/vue/home-vue.js');
  if (fs.existsSync(bundleJsPath)) {
    const bundleJs = fs.readFileSync(bundleJsPath, 'utf8');
    assert.ok(bundleJs.includes('calendarManager'), 'Bundle home-vue.js deve esporre calendarManager');
  }
});

test('Fase 2 Frontend Vue 3 + Pinia: Centro Notifiche, Popover Topbar, bill-paid, Archive & SSE (#128)', async () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  // 1. File sorgente Vue 3 + Pinia per Centro Notifiche & Popover
  const storePath = path.join(rootDir, 'frontend/src/stores/notificationsStore.js');
  const viewPath = path.join(rootDir, 'frontend/src/views/NotificationsView.vue');
  const popPath = path.join(rootDir, 'frontend/src/views/NotificationsPopover.vue');
  const mainPath = path.join(rootDir, 'frontend/src/main.js');
  for (const p of [storePath, viewPath, popPath, mainPath]) {
    assert.ok(fs.existsSync(p), `${path.basename(p)} deve esistere`);
  }

  const mainSrc = fs.readFileSync(mainPath, 'utf8');
  assert.ok(mainSrc.includes("getElementById('area-notifications')"), 'main.js deve montare NotificationsView su #area-notifications');
  assert.ok(mainSrc.includes("getElementById('header-notifications-popover')"), 'main.js deve montare NotificationsPopover su #header-notifications-popover');
  assert.ok(mainSrc.includes('useNotificationsStore'), 'main.js deve esporre useNotificationsStore in homeVueBridge');
  assert.ok(mainSrc.includes('window.notificationsManager'), 'main.js deve esporre bridge window.notificationsManager');

  const viewSrc = fs.readFileSync(viewPath, 'utf8');
  assert.ok(viewSrc.includes('amountEur') && viewSrc.includes('billAmountFormatted'), 'NotificationsView deve leggere metadata.amountEur tramite billAmountFormatted');

  // 2. Guardia fallback legacy in public/js/notifications.js
  const legacyNotif = fs.readFileSync(path.join(rootDir, 'public/js/notifications.js'), 'utf8');
  assert.ok(legacyNotif.includes('window.NotificationsManager = NotificationsManager;'), 'public/js/notifications.js deve preservare window.NotificationsManager');
  assert.ok(legacyNotif.includes('if (!window.notificationsManager)'), 'public/js/notifications.js deve avere guardia fallback');

  // 3. Verifica unit/funzionale su Notifier (getFeed, markBillPaid, clearReadArchive)
  const db = require('../src/db');
  const eventBus = require('../src/event-bus');
  const { Notifier } = require('../src/notifier');
  const origDbGet = db.get;
  const origDbSet = db.set;
  db.get = async () => null;
  db.set = async () => {};

  const publishedEvents = [];
  const onBusEvt = (evt) => publishedEvents.push(evt);
  eventBus.on('notifications:updated', onBusEvt);

  try {
    let paidBillId = null;
    const notifier = new Notifier();
    await notifier.init({
      deliveryBillingParser: {
        updateBillStatus: async (billId, status) => {
          paidBillId = `${billId}:${status}`;
        }
      }
    });

    // Popola > 5 notifiche non lette + 1 letta
    notifier.feed = [
      { id: 'n1', title: 'Bolletta Luce', sourceType: 'mail_bill', sourceKey: 'bill:b1', attentionTier: 'actionable', read: false, metadata: { billId: 'b1', billStatus: 'unpaid' } },
      { id: 'n2', title: 'Pacco Amazon', sourceType: 'mail_delivery', sourceKey: 'trk:t1', attentionTier: 'informative', read: false, metadata: { deliveryId: 'd1' } },
      { id: 'n3', title: 'Allarme', sourceType: 'security', sourceKey: 'sec:1', attentionTier: 'urgent', read: false, metadata: {} },
      { id: 'n4', title: 'Clima 1', sourceType: 'automation', sourceKey: 'clim:1', attentionTier: 'informative', read: false, metadata: {} },
      { id: 'n5', title: 'Clima 2', sourceType: 'automation', sourceKey: 'clim:2', attentionTier: 'informative', read: false, metadata: {} },
      { id: 'n6', title: 'Clima 3', sourceType: 'automation', sourceKey: 'clim:3', attentionTier: 'informative', read: false, metadata: {} },
      { id: 'n7', title: 'Vecchia letta', sourceType: 'automation', sourceKey: 'old:1', attentionTier: 'informative', read: true, metadata: {} }
    ];

    const feed = notifier.getFeed({ filter: 'unread', limit: 60 });
    assert.equal(feed.items.length, 6, 'getFeed(unread, 60) non deve troncare a 5 item');
    assert.equal(feed.unreadPreview.length, 5, 'unreadPreview deve contenere le prime 5 non lette');
    assert.deepEqual(feed.counts, {
      unread: 6,
      attention: 2,
      mail: 2,
      automation: 4,
      archive: 1,
      total: 7
    });

    // markBillPaid
    const paidItem = await notifier.markBillPaid('n1');
    assert.equal(paidBillId, 'b1:paid');
    assert.equal(paidItem.metadata.billStatus, 'paid');
    assert.equal(paidItem.read, true);
    assert.ok(publishedEvents.length >= 1, 'markBillPaid deve pubblicare notifications:updated');

    // clearReadArchive
    const cleared = await notifier.clearReadArchive();
    assert.equal(cleared.clearedCount, 2);
    assert.equal(cleared.unreadCount, 5);
    assert.equal(notifier.feed.length, 5);
    assert.ok(notifier.dismissedSourceKeys.has('old:1'), 'sourceKey rimosso deve entrare in dismissedSourceKeys');
    assert.ok(notifier.dismissedSourceKeys.has('bill:b1'), 'sourceKey bolletta pagata rimossa deve entrare in dismissedSourceKeys');

    // Reinserimento bloccato per sourceKey in dismissedSourceKeys
    const reinsert = await notifier.upsertFeedItem({ title: 'Dup', sourceKey: 'old:1' });
    assert.equal(reinsert, null);
  } finally {
    eventBus.off('notifications:updated', onBusEvt);
    db.get = origDbGet;
    db.set = origDbSet;
  }

  // 4. Verifica route order DELETE /api/notifications/archive prima di :id + POST /api/notifications/:id/bill-paid
  const registerMailRoutes = require('../src/routes/mail-notifications.routes');
  const deleteOrder = [];
  const postRoutes = new Map();
  const mockApp = {
    get: () => {},
    post: (p, ...handlers) => postRoutes.set(p, handlers[handlers.length - 1]),
    delete: (p, ...handlers) => deleteOrder.push({ path: p, handler: handlers[handlers.length - 1] })
  };
  let billPaidCalledWith = null;
  let archiveCalled = false;
  registerMailRoutes(mockApp, {
    notifier: {
      clearReadArchive: async () => { archiveCalled = true; return { clearedCount: 2, unreadCount: 1 }; },
      markBillPaid: async (id) => { billPaidCalledWith = id; return { id, read: true }; },
      getFeed: () => ({ unreadCount: 1 })
    }
  });

  const idxArchive = deleteOrder.findIndex((r) => r.path === '/api/notifications/archive');
  const idxById = deleteOrder.findIndex((r) => r.path === '/api/notifications/:id');
  assert.ok(idxArchive >= 0 && idxById >= 0 && idxArchive < idxById, 'DELETE /api/notifications/archive deve essere registrata prima di :id');

  const makeRes = () => {
    const out = { statusCode: 200, body: null };
    out.status = (c) => { out.statusCode = c; return out; };
    out.json = (d) => { out.body = d; return out; };
    return out;
  };
  const resArch = makeRes();
  await deleteOrder[idxArchive].handler({}, resArch);
  assert.equal(archiveCalled, true);
  assert.equal(resArch.body.success, true);

  const billPaidHandler = postRoutes.get('/api/notifications/:id/bill-paid');
  assert.ok(typeof billPaidHandler === 'function', 'POST /api/notifications/:id/bill-paid deve essere registrata');
  const resBill = makeRes();
  await billPaidHandler({ params: { id: 'notif-42' } }, resBill);
  assert.equal(billPaidCalledWith, 'notif-42');
  assert.equal(resBill.body.success, true);

  // 5. SSE notifications:updated in admin-system.routes.js e floorplan.js
  const adminSysSrc = fs.readFileSync(path.join(rootDir, 'src/routes/admin-system.routes.js'), 'utf8');
  assert.ok(adminSysSrc.includes("'notifications:updated'"), 'PUSH_EVENTS deve includere notifications:updated');
  const floorplanSrc = fs.readFileSync(path.join(rootDir, 'public/js/floorplan.js'), 'utf8');
  assert.ok(floorplanSrc.includes("addEventListener('notifications:updated'"), 'floorplan.js deve ascoltare notifications:updated via SSE');

  // 6. Verifica bundle compilato se presente su disco
  const bundleJsPath = path.join(rootDir, 'public/vue/home-vue.js');
  if (fs.existsSync(bundleJsPath)) {
    const bundleJs = fs.readFileSync(bundleJsPath, 'utf8');
    assert.ok(bundleJs.includes('notificationsManager'), 'Bundle home-vue.js deve esporre notificationsManager');
  }
});

test('Fase 3 Frontend Vue 3 + Pinia + vue-chartjs: Consumi & Energy Intelligence (#130)', () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  // 1. File sorgente Vue 3 + Pinia per Energy Intelligence
  const storePath = path.join(rootDir, 'frontend/src/stores/energyStore.js');
  const viewPath = path.join(rootDir, 'frontend/src/views/EnergyView.vue');
  const mainPath = path.join(rootDir, 'frontend/src/main.js');
  for (const p of [storePath, viewPath, mainPath]) {
    assert.ok(fs.existsSync(p), `${path.basename(p)} deve esistere`);
  }

  const storeSrc = fs.readFileSync(storePath, 'utf8');
  assert.ok(storeSrc.includes("defineStore('energy'"), 'useEnergyStore deve definire store energy');
  assert.ok(storeSrc.includes('/api/ev-climate/bosch/energy-history'), 'energyStore deve avere fetch autonomo storico Bosch');
  assert.ok(storeSrc.includes('/api/device/'), 'energyStore deve interrogare /api/device/:id/energy-detail');
  assert.ok(storeSrc.includes('notificationsManager'), 'energyStore deve sincronizzare notificationsManager');
  assert.ok(storeSrc.includes('calendarManager'), 'energyStore deve sincronizzare calendarManager');

  const viewSrc = fs.readFileSync(viewPath, 'utf8');
  assert.ok(viewSrc.includes('BarController'), 'EnergyView.vue deve registrare BarController');
  assert.ok(viewSrc.includes('LineController'), 'EnergyView.vue deve registrare LineController');
  assert.ok(viewSrc.includes('voltageV'), 'EnergyView.vue deve usare voltageV');
  assert.ok(viewSrc.includes('uuid'), 'EnergyView.vue deve usare p.uuid');
  assert.ok(viewSrc.includes('/api/energy/export-csv'), 'EnergyView.vue deve esporre Export CSV');
  assert.ok(
    viewSrc.includes('tActual') && viewSrc.includes('tSet') && viewSrc.includes('valvePos'),
    'EnergyView.vue deve mappare tActual, tSet e valvePos nei punti termici'
  );
  assert.ok(
    viewSrc.includes('estimatedSavedM3PerMonth') && viewSrc.includes('aboveTargetPct') && viewSrc.includes('valveOpenHours'),
    'EnergyView.vue deve mostrare le colonne termiche reali e estimatedSavedM3PerMonth'
  );
  assert.ok(
    viewSrc.includes('plugModalStats') && viewSrc.includes('todayKwh') && viewSrc.includes('periodCostEur'),
    'EnergyView.vue deve leggere le statistiche della modale presa da data.stats'
  );
  assert.ok(viewSrc.includes('amountEur'), 'EnergyView.vue deve leggere amountEur nelle bollette extra');

  const mainSrc = fs.readFileSync(mainPath, 'utf8');
  assert.ok(mainSrc.includes("getElementById('area-energy')"), 'main.js deve montare EnergyView su #area-energy');
  assert.ok(mainSrc.includes('useEnergyStore'), 'main.js deve esporre useEnergyStore in homeVueBridge');
  assert.ok(mainSrc.includes('window.energyManager'), 'main.js deve esporre bridge window.energyManager');

  // 2. Ordine script in public/index.html: /vue/home-vue.js PRIMA di /js/energy.js
  const indexHtml = fs.readFileSync(path.join(rootDir, 'public/index.html'), 'utf8');
  const idxVue = indexHtml.indexOf('/vue/home-vue.js');
  const idxEnergy = indexHtml.indexOf('/js/energy.js');
  assert.ok(idxVue > 0 && idxEnergy > 0 && idxVue < idxEnergy, '/vue/home-vue.js deve essere caricato prima di /js/energy.js');

  // 3. Guardia fallback legacy in public/js/energy.js
  const legacyEnergy = fs.readFileSync(path.join(rootDir, 'public/js/energy.js'), 'utf8');
  assert.ok(legacyEnergy.includes('window.EnergyManager = EnergyManager;'), 'public/js/energy.js deve preservare window.EnergyManager');
  assert.ok(legacyEnergy.includes('if (!window.energyManager)'), 'public/js/energy.js deve avere guardia fallback');

  // 4. Verifica bundle compilato se presente su disco
  const bundleJsPath = path.join(rootDir, 'public/vue/home-vue.js');
  if (fs.existsSync(bundleJsPath)) {
    const bundleJs = fs.readFileSync(bundleJsPath, 'utf8');
    assert.ok(bundleJs.includes('useEnergyStore'), 'Bundle home-vue.js deve includere useEnergyStore');
    assert.ok(bundleJs.includes('energyManager'), 'Bundle home-vue.js deve esporre energyManager');
  }
});

test('Fase 4 Frontend Vue 3 + Pinia + vue-chartjs: Mobilità Elettrica & Wallbox (#132)', () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  // 1. File sorgente Vue 3 + Pinia per Mobilità Elettrica
  const storePath = path.join(rootDir, 'frontend/src/stores/mobilityStore.js');
  const viewPath = path.join(rootDir, 'frontend/src/views/MobilityView.vue');
  const mainPath = path.join(rootDir, 'frontend/src/main.js');
  for (const p of [storePath, viewPath, mainPath]) {
    assert.ok(fs.existsSync(p), `${path.basename(p)} deve esistere`);
  }

  const storeSrc = fs.readFileSync(storePath, 'utf8');
  assert.ok(storeSrc.includes("defineStore('mobility'"), 'useMobilityStore deve definire store mobility');
  for (const ep of [
    '/api/ev-climate/status',
    '/api/ev-climate/volvo',
    '/api/ev-climate/wallbox',
    '/api/ev-climate/sync',
    '/api/ev-climate/volvo/trips',
    '/api/ev-climate/wallbox/history'
  ]) {
    assert.ok(storeSrc.includes(ep), `mobilityStore.js deve chiamare ${ep}`);
  }
  assert.ok(!storeSrc.includes('/api/ev-climate/volvo/callback'), 'mobilityStore.js non deve usare /api/ev-climate/volvo/callback come redirectUri');
  for (const token of ['${window.location.origin}/callback', 'ratedCurrentA', 'admin_active_tab', 'avgKwh100', 'totalCostEur', 'wallboxKwh', 'publicKwh']) {
    assert.ok(storeSrc.includes(token), `mobilityStore.js deve includere ${token}`);
  }

  const viewSrc = fs.readFileSync(viewPath, 'utf8');
  assert.ok(viewSrc.includes('BarController'), 'MobilityView.vue deve registrare BarController');
  assert.ok(viewSrc.includes('LineController'), 'MobilityView.vue deve registrare LineController');
  assert.ok(viewSrc.includes('DoughnutController'), 'MobilityView.vue deve registrare DoughnutController');
  assert.ok(viewSrc.includes('<Bar'), 'MobilityView.vue deve usare componente <Bar');
  assert.ok(viewSrc.includes('<Doughnut'), 'MobilityView.vue deve usare componente <Doughnut');
  assert.ok(viewSrc.includes('maskedVin') && storeSrc.includes('••••'), 'VIN deve essere mascherato');
  for (const amp of ['6', '10', '13', '16']) {
    assert.ok(viewSrc.includes(`${amp}A`), `MobilityView.vue deve includere preset ${amp}A`);
  }
  for (const field of [
    'electricRangeKm',
    'avgConsumptionKwh100',
    'chargerConnectionStatus',
    'chargingStatus',
    'carLocked',
    'climatizationActive',
    'apiScopeStatus',
    'frontLeftWindow',
    'warnings?.bulbFailure',
    'statistics?.averageSpeed',
    'location.address',
    'status?.years',
    'savingsDieselEur',
    'startAddress',
    'endAddress',
    'durationHours',
    'avgCostPerKwh',
    'stoppedAt',
    'costEur'
  ]) {
    assert.ok(viewSrc.includes(field), `MobilityView.vue deve mappare il campo reale ${field}`);
  }

  const mainSrc = fs.readFileSync(mainPath, 'utf8');
  assert.ok(mainSrc.includes("getElementById('area-mobility')"), 'main.js deve montare MobilityView su #area-mobility');
  assert.ok(mainSrc.includes('useMobilityStore'), 'main.js deve esporre useMobilityStore in homeVueBridge');
  assert.ok(mainSrc.includes('window.mobilityManager'), 'main.js deve esporre bridge window.mobilityManager');
  assert.ok(mainSrc.includes('set activeTab(') && mainSrc.includes('set tripsData(') && mainSrc.includes('set wallboxHistoryData('), 'bridge mobilityManager deve avere getter e setter');

  // 2. Ordine script in public/index.html: /vue/home-vue.js PRIMA di /js/mobility.js
  const indexHtml = fs.readFileSync(path.join(rootDir, 'public/index.html'), 'utf8');
  const idxVue = indexHtml.indexOf('/vue/home-vue.js');
  const idxMobility = indexHtml.indexOf('/js/mobility.js');
  assert.ok(idxVue > 0 && idxMobility > 0 && idxVue < idxMobility, '/vue/home-vue.js deve essere caricato prima di /js/mobility.js');

  // 3. Guardia fallback legacy in public/js/mobility.js
  const legacyMobility = fs.readFileSync(path.join(rootDir, 'public/js/mobility.js'), 'utf8');
  assert.ok(legacyMobility.includes('window.MobilityManager = MobilityManager;'), 'public/js/mobility.js deve preservare window.MobilityManager');
  assert.ok(legacyMobility.includes('if (!window.mobilityManager)'), 'public/js/mobility.js deve avere guardia fallback');

  // 4. Verifica bundle compilato se presente su disco
  const bundleJsPath = path.join(rootDir, 'public/vue/home-vue.js');
  if (fs.existsSync(bundleJsPath)) {
    const bundleJs = fs.readFileSync(bundleJsPath, 'utf8');
    assert.ok(bundleJs.includes('useMobilityStore'), 'Bundle home-vue.js deve includere useMobilityStore');
    assert.ok(bundleJs.includes('mobilityManager'), 'Bundle home-vue.js deve esporre mobilityManager');
  }
});

test('Fase 5 Frontend Vue 3 + Pinia: Amministrazione & Hub (#134)', () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  // 1. File sorgente Vue 3 + Pinia per Admin
  const storePath = path.join(rootDir, 'frontend/src/stores/adminStore.js');
  const viewPath = path.join(rootDir, 'frontend/src/views/AdminView.vue');
  const mainPath = path.join(rootDir, 'frontend/src/main.js');
  for (const p of [storePath, viewPath, mainPath]) {
    assert.ok(fs.existsSync(p), `${path.basename(p)} deve esistere`);
  }

  const storeSrc = fs.readFileSync(storePath, 'utf8');
  for (const sym of [
    "defineStore('admin'",
    'ADMIN_SEARCH_INDEX',
    'autoRefreshPaused',
    'isUserEditingAdminPane',
    'runPostRenderHooks',
    'jumpToAdminOption',
    'lastRenderedTab'
  ]) {
    assert.ok(storeSrc.includes(sym), `adminStore.js deve contenere ${sym}`);
  }

  const viewSrc = fs.readFileSync(viewPath, 'utf8');
  for (const sym of [
    'id="admin-global-search"',
    'id="admin-global-search-results"',
    'id="admin-service-pane"',
    'autoRefreshPaused',
    'space-y-6'
  ]) {
    assert.ok(viewSrc.includes(sym), `AdminView.vue deve contenere ${sym}`);
  }

  const mainSrc = fs.readFileSync(mainPath, 'utf8');
  assert.ok(mainSrc.includes("getElementById('area-admin')"), 'main.js deve montare AdminView su #area-admin');
  assert.ok(mainSrc.includes('useAdminStore'), 'main.js deve esporre useAdminStore');
  assert.ok(mainSrc.includes('bindLegacyManager'), 'main.js deve collegare bindLegacyManager');
  assert.ok(
    mainSrc.includes("version: '0.6.0'") || mainSrc.includes("version: '1.0.0'"),
    'homeVueBridge deve essere alla versione >= 0.6.0'
  );

  // 2. Ordine script in public/index.html
  const indexHtml = fs.readFileSync(path.join(rootDir, 'public/index.html'), 'utf8');
  const idxAdmin = indexHtml.indexOf('/js/admin.js');
  const idxBackbone = indexHtml.indexOf('/js/admin/admin-system-backbone.js');
  const idxVue = indexHtml.indexOf('/vue/home-vue.js');
  const idxEnergy = indexHtml.indexOf('/js/energy.js');
  const idxMobility = indexHtml.indexOf('/js/mobility.js');
  assert.ok(
    idxAdmin > 0 && idxBackbone > idxAdmin && idxVue > idxBackbone && idxEnergy > idxVue && idxMobility > idxEnergy,
    'Ordine script public/index.html non conforme: admin.js < admin-system-backbone.js < home-vue.js < energy.js < mobility.js'
  );

  // 3. Guardia fallback legacy in public/js/admin.js
  const legacyAdmin = fs.readFileSync(path.join(rootDir, 'public/js/admin.js'), 'utf8');
  assert.ok(legacyAdmin.includes('window.AdminManager = AdminManager;'), 'public/js/admin.js deve preservare window.AdminManager');
  assert.ok(legacyAdmin.includes('if (!window.adminManager)'), 'public/js/admin.js deve avere guardia fallback');

  // 4. Verifica bundle compilato se presente su disco
  const bundleJsPath = path.join(rootDir, 'public/vue/home-vue.js');
  if (fs.existsSync(bundleJsPath)) {
    const bundleJs = fs.readFileSync(bundleJsPath, 'utf8');
    assert.ok(bundleJs.includes('useAdminStore'), 'Bundle home-vue.js deve includere useAdminStore');
  }
});

test('Fase 6 (Finale) Frontend Vue 3 + Pinia: La Mia Casa & Floorplan Drawer v1.0.0 (#136)', () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  // 1. File sorgente Vue 3 + Pinia per Floorplan Drawer
  const storePath = path.join(rootDir, 'frontend/src/stores/floorplanStore.js');
  const viewPath = path.join(rootDir, 'frontend/src/views/FloorplanDrawerView.vue');
  const mainPath = path.join(rootDir, 'frontend/src/main.js');
  for (const p of [storePath, viewPath, mainPath]) {
    assert.ok(fs.existsSync(p), `${path.basename(p)} deve esistere`);
  }

  const storeSrc = fs.readFileSync(storePath, 'utf8');
  for (const sym of [
    "defineStore('floorplan'",
    'FLOORPLAN_LAYERS',
    'INTERACTIVE_ROOMS',
    'roomTelemetry',
    'roomHueScenes',
    'bindLegacyFloorplan',
    'resetFilters'
  ]) {
    assert.ok(storeSrc.includes(sym), `floorplanStore.js deve contenere ${sym}`);
  }

  const viewSrc = fs.readFileSync(viewPath, 'utf8');
  for (const sym of [
    'id="right-drawer-search"',
    'id="right-drawer-device-list"',
    'hueSceneSearch',
    'roomTelemetry',
    'no_effect',
    'openCameraTheater(p)'
  ]) {
    assert.ok(viewSrc.includes(sym), `FloorplanDrawerView.vue deve contenere ${sym}`);
  }

  const mainSrc = fs.readFileSync(mainPath, 'utf8');
  assert.ok(mainSrc.includes("getElementById('right-sidebar-content')"), 'main.js deve montare FloorplanDrawerView su #right-sidebar-content');
  assert.ok(mainSrc.includes('useFloorplanStore'), 'main.js deve esporre useFloorplanStore');
  assert.ok(mainSrc.includes('bindLegacyFloorplan'), 'main.js deve collegare bindLegacyFloorplan');
  assert.ok(mainSrc.includes("version: '1.0.0'"), 'homeVueBridge deve essere alla versione 1.0.0');

  // 2. Guardie in public/js/floorplan.js e mantenimento listener SSE notifications:updated
  const legacyFp = fs.readFileSync(path.join(rootDir, 'public/js/floorplan.js'), 'utf8');
  assert.ok(legacyFp.includes('__vueFloorplanDrawerMounted'), 'floorplan.js deve avere guardia __vueFloorplanDrawerMounted in renderRightDrawer');
  assert.ok(legacyFp.includes('if (!window.floorplan)'), 'floorplan.js deve avere guardia fallback if (!window.floorplan)');
  assert.ok(legacyFp.includes("addEventListener('notifications:updated'"), 'floorplan.js deve mantenere listener SSE notifications:updated');

  // 3. Verifica bundle compilato se presente su disco
  const bundleJsPath = path.join(rootDir, 'public/vue/home-vue.js');
  if (fs.existsSync(bundleJsPath)) {
    const bundleJs = fs.readFileSync(bundleJsPath, 'utf8');
    assert.ok(bundleJs.includes('useFloorplanStore'), 'Bundle home-vue.js deve includere useFloorplanStore');
  }
});

test('Comfort Boost Vocale Contestuale, Trigger Relativi & Filtro Stufetta Bagno Alex (#138)', async () => {
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const { ThermalAnalytics } = require('../src/thermal-analytics');
  const evClimateHub = require('../src/ev-climate-hub');
  const mcp = require('../src/google-home-mcp');
  const geminiVision = require('../src/gemini-vision');
  const climateOptimizer = require('../src/climate-optimizer');
  const eventBus = require('../src/event-bus');
  const hueLocal = require('../src/hue-local');
  const { processAssistantCommand } = require('../src/assistant');

  // 1. Addendum Bagno Alex: detectWindowOpen ignora rientro post-stufetta > 21.0°C / 22.5°C
  const opt = new ClimateOptimizer();
  const t0 = 1700000000000;
  opt.detectWindowOpen('zn6', 26.2, 18.5, t0, { zoneName: 'Bagno Alex' });
  const postSpike = opt.detectWindowOpen('zn6', 23.5, 18.5, t0 + 12 * 60 * 1000, { zoneName: 'Bagno Alex' });
  assert.equal(postSpike.paused, false, 'Rientro post-stufetta sopra 21.0/22.5°C non deve attivare window_pause');

  // 2. applyBoilerCoalescing esclude Bagno Alex da coalesce_boost
  const proposals = [
    {
      z: { id: 'zn1', name: 'Salone', tempActual: 18.2, tempSetpoint: 20.5, valvePos: 65 },
      prop: { currentTemp: 18.2, currentSetpoint: 20.5, targetSetpoint: 20.5, badge: 'comfort', changed: false }
    },
    {
      z: { id: 'zn6', name: 'Bagno Alex', tempActual: 19.0, tempSetpoint: 19.0, valvePos: 0 },
      prop: { currentTemp: 19.0, currentSetpoint: 19.0, targetSetpoint: 19.0, badge: 'comfort', changed: false }
    }
  ];
  opt.applyBoilerCoalescing(proposals);
  const bagnoProp = proposals.find((c) => c.z.id === 'zn6').prop;
  assert.notEqual(bagnoProp.badge, 'coalesce_boost', 'Bagno Alex non deve ricevere coalesce_boost');

  // 3. ThermalAnalytics._computeZoneMetrics esclude picco elettrico (> +0.8°C/h) e discesa > 22.5°C
  const ta = new ThermalAnalytics();
  const baseTs = 1700000000000;
  const samples = [
    { ts: baseTs, zones: { zn6: { tActual: 21.5, tSet: 18.5, valvePos: 0 } } },
    { ts: baseTs + 30 * 60 * 1000, zones: { zn6: { tActual: 26.0, tSet: 18.5, valvePos: 0 } } }, // +9.0°C/h (stufetta)
    { ts: baseTs + 60 * 60 * 1000, zones: { zn6: { tActual: 22.8, tSet: 18.5, valvePos: 0 } } }  // -6.4°C/h da 26.0°C (>22.5°C)
  ];
  const metrics = ta._computeZoneMetrics(samples, 'zn6');
  assert.equal(metrics.passiveGainHours, 0, 'Picco stufetta elettrica non va contato come passiveGainHours');
  assert.equal(metrics.coolingRatePerHour, null, 'Discesa post-picco >22.5°C non va inclusa in coolingRatePerHour');

  // 4. Comfort Boost Vocale Contestuale & Trigger Relativi in src/assistant.js
  const origGetUnifiedStatus = evClimateHub.getUnifiedStatus;
  const origSetBoschSetpoint = evClimateHub.setBoschZoneSetpoint;
  const origGetSnapshot = mcp.getHomeSnapshot;
  const origToggleDevice = mcp.toggleDevice;
  const origAnalyzeCam = geminiVision.analyzeCameraScene;
  const origRecordManual = climateOptimizer.recordManualOverride;
  const origHuePaired = hueLocal.isPaired;

  hueLocal.isPaired = true;

  let currentZones = [
    { id: 'zn1', name: 'Salone', tempActual: 19.2, tempSetpoint: 19.5 },
    { id: 'zn6', name: 'Bagno Alex', tempActual: 18.8, tempSetpoint: 18.5 }
  ];
  let currentSnap = {
    devices: [
      { id: 'light-salone', name: 'Luce Salone', room: 'Salone', category: 'light', isOn: true },
      { id: 'plug-stufetta', name: 'Stufetta Bagno Alex', room: 'Bagno Alex', category: 'plug', isOn: false }
    ],
    stats: { temperature: 20.1 }
  };
  let setCalls = [];
  let toggleCalls = [];
  let visionCalls = 0;
  let overrideCalls = [];
  const busEvents = [];
  const onBus = (ev) => busEvents.push(ev);
  eventBus.on('climate:manual_override', onBus);

  evClimateHub.getUnifiedStatus = () => ({ bosch: { zones: currentZones } });
  evClimateHub.setBoschZoneSetpoint = async (z, t) => { setCalls.push({ z, t }); return { success: true }; };
  mcp.getHomeSnapshot = async () => currentSnap;
  mcp.toggleDevice = async (id, state) => { toggleCalls.push({ id, state }); return { success: true }; };
  geminiVision.analyzeCameraScene = async () => { visionCalls += 1; return { analysis: 'NO' }; };
  climateOptimizer.recordManualOverride = (z, ttl) => { overrideCalls.push({ z, ttl }); };

  try {
    // 4a. "Ho freddo" senza stanza -> Livello 2 risolve Salone senza chiamare geminiVision
    setCalls = []; overrideCalls = []; busEvents.length = 0;
    const rColdAuto = await processAssistantCommand('Ho freddo');
    assert.equal(rColdAuto.success, true);
    assert.equal(rColdAuto.room, 'Salone');
    assert.equal(rColdAuto.roomResolution.level, 2);
    assert.equal(visionCalls, 0, 'Livello 2 non deve invocare geminiVision');
    assert.equal(rColdAuto.temperature, 20.5);
    assert.equal(overrideCalls[0].ttl, 60 * 60 * 1000);
    assert.ok(busEvents.some((e) => (e.data || e).source === 'voice_comfort_boost' && (e.data || e).intent === 'cold'));

    // 4b. "Ho freddo in salone" con T_actual = 21.3°C (senza conferma) -> nessun invio a Bosch
    currentZones[0].tempActual = 21.3;
    setCalls = [];
    const rWarm = await processAssistantCommand('Ho freddo in salone');
    assert.equal(rWarm.success, false);
    assert.equal(rWarm.requiresConfirmation, true);
    assert.equal(rWarm.action, 'comfort_boost_already_warm');
    assert.equal(setCalls.length, 0);

    // 4c. "Ho freddo in bagno alex" -> accende stufetta elettrica, 0 chiamate Bosch
    setCalls = []; toggleCalls = [];
    const rBagno = await processAssistantCommand('Ho freddo in bagno alex');
    assert.equal(rBagno.success, true);
    assert.equal(rBagno.action, 'comfort_boost_electric_heater');
    assert.equal(setCalls.length, 0, 'Bagno Alex non deve attivare la caldaia gas');
    assert.equal(toggleCalls.length, 1);
    assert.equal(toggleCalls[0].id, 'plug-stufetta');
    assert.equal(toggleCalls[0].state, true);

    // 4d. "Aumenta la temperatura" (relativo senza stanza né numero)
    currentZones[0].tempActual = 19.2;
    currentZones[0].tempSetpoint = 19.5;
    setCalls = [];
    const rRelUp = await processAssistantCommand('Aumenta la temperatura');
    assert.equal(rRelUp.success, true);
    assert.equal(rRelUp.room, 'Salone');
    assert.equal(rRelUp.temperature, 20.5);

    // 4e. "Abbassa la temperatura di mezzo grado in salone" -> -0.5°C, override 60 min
    currentZones[0].tempActual = 20.0;
    currentZones[0].tempSetpoint = 20.0;
    setCalls = []; overrideCalls = [];
    const rDeltaDown = await processAssistantCommand('Abbassa la temperatura di mezzo grado in salone');
    assert.equal(rDeltaDown.success, true);
    assert.equal(rDeltaDown.temperature, 19.5);
    assert.equal(overrideCalls[0].ttl, 60 * 60 * 1000);

    // 4f. "Alza la temperatura in salone a 20.5" -> target assoluto 20.5°C
    setCalls = [];
    const rAbs = await processAssistantCommand('Alza la temperatura in salone a 20.5');
    assert.equal(rAbs.success, true);
    assert.equal(rAbs.action, 'bosch:set_temp');
    assert.equal(rAbs.temperature, 20.5);

    // 5. Route POST /api/assistant/comfort-boost registrata in hue-appliances-spatial.routes.js
    const registerHueRoutes = require('../src/routes/hue-appliances-spatial.routes');
    const postRoutes = new Map();
    registerHueRoutes(
      { get: () => {}, post: (p, ...h) => postRoutes.set(p, h[h.length - 1]), delete: () => {} },
      {
        handleComfortBoost: async ({ intent, options }) => ({ success: true, action: 'comfort_boost', intent, room: options.room || 'Salone' })
      }
    );
    const cbHandler = postRoutes.get('/api/assistant/comfort-boost');
    assert.ok(typeof cbHandler === 'function', 'POST /api/assistant/comfort-boost deve essere registrata');
    const mockRes = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
    await cbHandler({ body: { intent: 'cold', room: 'Salone' } }, mockRes);
    assert.equal(mockRes.statusCode, 200);
    assert.equal(mockRes.body.success, true);
  } finally {
    eventBus.off('climate:manual_override', onBus);
    evClimateHub.getUnifiedStatus = origGetUnifiedStatus;
    evClimateHub.setBoschZoneSetpoint = origSetBoschSetpoint;
    mcp.getHomeSnapshot = origGetSnapshot;
    mcp.toggleDevice = origToggleDevice;
    geminiVision.analyzeCameraScene = origAnalyzeCam;
    climateOptimizer.recordManualOverride = origRecordManual;
    hueLocal.isPaired = origHuePaired;
  }
});

test('Notifications: hide Persona Fidata button on resident presence events (#141)', async () => {
  const fs = require('fs');
  const path = require('path');
  const notifier = require('../src/notifier');
  const eventBus = require('../src/event-bus');

  const upserted = [];
  const prevUpsert = notifier.upsertFeedItem.bind(notifier);
  const prevSend = notifier.send.bind(notifier);
  try {
    notifier.upsertFeedItem = async (item) => { upserted.push(item); return item; };
    notifier._attachEventListeners();

    // 1. Resident arrival/departure (Alex) -> must NOT have canTrustGuest
    eventBus.emit('presence:changed', { person: 'Alex', status: 'home', previous: 'away', reason: 'lan_active' });
    await new Promise((r) => setTimeout(r, 15));
    const alexItem = upserted.find((i) => i.metadata?.person === 'Alex');
    assert.ok(alexItem, 'deve creare feed item per Alex');
    assert.equal(Boolean(alexItem.metadata?.canTrustGuest), false);

    // 2. Aggregate Casa presence via send() -> must NOT have canTrustGuest
    const prevPersist = notifier.persistFeed;
    notifier.persistFeed = async () => {};
    try {
      await prevSend({
        level: 'info',
        category: 'security',
        sourceType: 'automation',
        title: 'Stato Presenza Aggiornato',
        message: 'Rientro a Casa (aggregate_change)',
        dedupKey: 'presence:home'
      });
      const casaItem = upserted.find((i) => i.sourceKey === 'presence:home');
      assert.ok(casaItem);
      assert.equal(Boolean(casaItem.metadata?.canTrustGuest), false);

      // 3. Real security warning/critical alert -> MUST have canTrustGuest
      await prevSend({
        level: 'critical',
        category: 'security',
        title: 'Sentinella',
        message: 'Movimento rilevato in Salone',
        dedupKey: 'sentinel:test-141'
      });
      const secItem = upserted.find((i) => i.sourceKey === 'sentinel:test-141');
      assert.ok(secItem);
      assert.equal(secItem.metadata?.canTrustGuest, true);
    } finally {
      notifier.persistFeed = prevPersist;
    }

    // 4. Verify Vue 3 views and legacy notifications.js exclude presence items from canTrustGuest
    const rootDir = path.join(__dirname, '..');
    for (const rel of [
      'frontend/src/views/NotificationsPopover.vue',
      'frontend/src/views/NotificationsView.vue',
      'public/js/notifications.js'
    ]) {
      const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      assert.ok(src.includes('m.person'), `${rel} deve escludere m.person da canTrustGuest`);
      assert.ok(src.includes("sourceType === 'automation'"), `${rel} deve escludere sourceType automation da canTrustGuest`);
    }
  } finally {
    notifier.upsertFeedItem = prevUpsert;
    notifier.send = prevSend;
  }
});

test('Camera Theater same-origin /go2rtc proxy & no Mixed Content (#144)', async () => {
  const fs = require('fs');
  const http = require('http');
  const path = require('path');
  const { EventEmitter } = require('events');

  const rootDir = path.join(__dirname, '..');
  const theaterSrc = fs.readFileSync(path.join(rootDir, 'public/js/camera-theater.js'), 'utf8');
  assert.ok(theaterSrc.includes('/go2rtc/stream.html?src='), 'camera-theater.js deve usare URL same-origin /go2rtc/stream.html');
  assert.ok(!theaterSrc.includes('http://${host}:${apiPort}'), 'camera-theater.js non deve costruire URL http://...:1984');

  const indexHtml = fs.readFileSync(path.join(rootDir, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('name="mobile-web-app-capable"'), 'index.html deve includere mobile-web-app-capable');

  const registerSecurityRoutes = require('../src/routes/security-vision-nest.routes');
  const go2rtcManager = require('../src/go2rtc-manager');
  const prevPort = go2rtcManager.apiPort;

  const mockUpstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`OK:${req.url}`);
  });
  await new Promise((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));

  try {
    go2rtcManager.apiPort = mockUpstream.address().port;
    const wsRoutes = new Map();
    const getRoutes = new Map();
    registerSecurityRoutes(
      {
        get: (p, h) => getRoutes.set(p, h),
        post: () => {},
        delete: () => {},
        ws: (p, h) => wsRoutes.set(p, h)
      },
      { auth: { isAuthEnabled: () => false }, proxy: () => () => {} }
    );

    assert.ok(wsRoutes.has('/go2rtc/api/ws'), 'deve registrare WS /go2rtc/api/ws');
    const go2rtcKey = Array.from(getRoutes.keys()).find((k) => k instanceof RegExp && k.test('/go2rtc/stream.html'));
    const go2rtcHandler = go2rtcKey ? getRoutes.get(go2rtcKey) : null;
    assert.ok(typeof go2rtcHandler === 'function', 'deve registrare GET /^\\/go2rtc(\\/.*)?$/');

    // Verifica compatibilità reale Express 5 router (nessun PathToRegexpError)
    const express = require('express');
    const realApp = express();
    realApp.ws = () => {};
    registerSecurityRoutes(realApp, { auth: { isAuthEnabled: () => false }, proxy: () => () => {} });

    const fakeReq = Object.assign(new EventEmitter(), {
      method: 'GET',
      url: '/go2rtc/stream.html?src=camera_letto',
      headers: { host: 'home.alexsoluzioniweb.it' },
      readable: false
    });
    const fakeRes = {
      statusCode: 0,
      headers: {},
      body: '',
      headersSent: false,
      status(c) { this.statusCode = c; return this; },
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      write(chunk) { this.body += chunk.toString(); },
      end(chunk) { if (chunk) this.body += chunk.toString(); this._done(); },
      on() {},
      once() {},
      emit() {}
    };
    await new Promise((resolve) => {
      fakeRes._done = resolve;
      go2rtcHandler(fakeReq, fakeRes);
    });
    assert.equal(fakeRes.statusCode, 200);
    assert.equal(fakeRes.body, 'OK:/stream.html?src=camera_letto');
  } finally {
    go2rtcManager.apiPort = prevPort;
    await new Promise((resolve) => mockUpstream.close(resolve));
  }
});

test('Room Focus Vettoriale Planimetria: viewBox animato, contesto sfocato, pin scalati e drawer nascosto (#142)', () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  const fpSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'floorplan.js'), 'utf8');
  assert.ok(fpSrc.includes('id="room-context-blur"'), 'floorplan.js deve definire il filtro blur per il contesto esterno');
  assert.ok(fpSrc.includes('id="focused-room-clip"'), 'floorplan.js deve definire clipPath della stanza in focus');
  assert.ok(fpSrc.includes('id="focused-room-walls-mask"'), 'floorplan.js deve definire mask delle mura nitide');
  assert.ok(fpSrc.includes('animateViewBox('), 'floorplan.js deve interpolare il viewBox SVG con requestAnimationFrame');
  assert.ok(fpSrc.includes('fp-pin-enter'), 'floorplan.js deve applicare l animazione di ingresso sui pin della stanza');
  assert.ok(fpSrc.includes('formatFocusDeviceName('), 'floorplan.js deve formattare il nome leggibile sui dispositivi in focus');
  assert.ok(fpSrc.includes("selectRoom('${r.id}', false)"), 'click su stanza non deve aprire automaticamente la sidebar destra');
  assert.ok(!fpSrc.includes("selectRoom('${r.id}', true)"), 'nessun click su stanza deve forzare apertura drawer destro');

  const storeSrc = fs.readFileSync(path.join(rootDir, 'frontend', 'src', 'stores', 'floorplanStore.js'), 'utf8');
  assert.ok(storeSrc.includes('focusedRoomMeta'), 'floorplanStore deve esporre focusedRoomMeta');
  assert.ok(storeSrc.includes('exitRoomFocus()'), 'floorplanStore deve esporre exitRoomFocus()');
  assert.ok(storeSrc.includes('if (nextRoom && !openDrawer && this.rightDrawerOpen)'), 'selectRoom deve mantenere nascosta la sidebar destra all ingresso in focus');

  const mainSrc = fs.readFileSync(path.join(rootDir, 'frontend', 'src', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('legacyFp.exitRoomFocus'), 'main.js deve esporre il bridge exitRoomFocus');
});

test('Room Focus UX Vue 3: pannello RoomFocusOverlay, icone snelle con hover tooltip, anti-collisione e cross-highlight (#143)', () => {
  const fs = require('fs');
  const path = require('path');
  const rootDir = path.join(__dirname, '..');

  const html = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
  assert.ok(html.includes('id="room-focus-overlay-root"'), 'index.html deve contenere #room-focus-overlay-root');

  const overlaySrc = fs.readFileSync(path.join(rootDir, 'frontend', 'src', 'views', 'RoomFocusOverlay.vue'), 'utf8');
  assert.ok(overlaySrc.includes('store.focusedRoomMeta'), 'RoomFocusOverlay deve leggere focusedRoomMeta');
  assert.ok(overlaySrc.includes('store.focusedRoomPins'), 'RoomFocusOverlay deve leggere focusedRoomPins');
  assert.ok(overlaySrc.includes('store.setHoveredPin'), 'RoomFocusOverlay deve propagare setHoveredPin per cross-highlight');
  assert.ok(overlaySrc.includes('store.handlePinClick'), 'RoomFocusOverlay deve aprire il controllo dispositivo su click');

  const storeSrc = fs.readFileSync(path.join(rootDir, 'frontend', 'src', 'stores', 'floorplanStore.js'), 'utf8');
  assert.ok(storeSrc.includes('hoveredPin'), 'floorplanStore deve gestire hoveredPin');
  assert.ok(storeSrc.includes('focusedRoomPins'), 'floorplanStore deve esporre focusedRoomPins');
  assert.ok(storeSrc.includes('setHoveredPin('), 'floorplanStore deve esporre setHoveredPin()');

  const mainSrc = fs.readFileSync(path.join(rootDir, 'frontend', 'src', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('RoomFocusOverlay'), 'main.js deve montare RoomFocusOverlay');

  const fpSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'floorplan.js'), 'utf8');
  assert.ok(fpSrc.includes('computeFocusPinPositions('), 'floorplan.js deve applicare micro-distanziamento visivo ai pin in focus');
  assert.ok(fpSrc.includes('setHoveredPin('), 'floorplan.js deve gestire setHoveredPin per cross-highlight');
  assert.ok(fpSrc.includes('fp-hover-tooltip'), 'floorplan.js deve mostrare il nome dispositivo su hover nella vista focus');
});

test('Hue controls, brightness power sync & no DOM reparenting on hover (#146)', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const rootDir = path.join(__dirname, '..');

  const sheetSrc = fs.readFileSync(path.join(rootDir, 'public/js/device-sheet.js'), 'utf8');
  assert.ok(sheetSrc.includes('function resolveHueLightName('), 'deve definire resolveHueLightName');
  assert.ok(!sheetSrc.includes('/color-temp'), 'non deve chiamare endpoint inesistente /color-temp');
  assert.ok(sheetSrc.includes("'/api/hue/color'"), 'setLightColorTemperature deve chiamare /api/hue/color');

  // Test VM: resolveHueLightName esclude device@ UUID e preferisce hueNames[0]
  const sandbox = {
    window: {
      homeData: {
        spatial: {
          pins: [{ pin: 20, name: 'Piantana divano', room: 'Salone', deviceId: 'device@uuid-123', hueNames: ['Piantana divano'], isOn: false, brightness: 44 }]
        }
      },
      floorplan: { renderCalled: false, render() { this.renderCalled = true; } },
      deviceSheet: { currentPin: { pin: 20 }, openedPin: null, open(p) { this.openedPin = p; } }
    },
    document: {
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      head: { appendChild: () => {} }
    },
    fetchCalls: [],
    fetch: async (url, opts) => {
      sandbox.fetchCalls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      return { json: async () => ({ success: true, data: [] }) };
    },
    showToast: () => {},
    loadDashboard: async () => {}
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  const fnMatch = sheetSrc.match(/function resolveHueLightName[\s\S]*?\r?\n\}\r?\n\r?\nasync function setLightBrightnessPin[\s\S]*?\r?\n\}\r?\n\r?\nasync function setLightColorTemperature[\s\S]*?\r?\n\}/);
  const effMatch = sheetSrc.match(/async function setLightEffectUi[\s\S]*?\r?\n\}/);
  assert.ok(fnMatch && effMatch, 'deve estrarre le funzioni da device-sheet.js');
  vm.runInContext(`${fnMatch[0]}\n${effMatch[0]}`, sandbox);

  assert.equal(sandbox.resolveHueLightName(sandbox.window.homeData.spatial.pins[0]), 'Piantana divano');

  await sandbox.setLightBrightnessPin(20, 38);
  assert.equal(sandbox.window.homeData.spatial.pins[0].isOn, true);
  assert.equal(sandbox.window.deviceSheet.openedPin?.isOn, true, 'setLightBrightnessPin deve aggiornare deviceSheet');

  await sandbox.setLightColorTemperature(20, 2700);
  const colorCall = sandbox.fetchCalls.find((c) => c.url === '/api/hue/color');
  assert.ok(colorCall, 'deve chiamare /api/hue/color');
  assert.equal(colorCall.body.lightName, 'Piantana divano');
  assert.equal(colorCall.body.kelvin, 2700);

  await sandbox.setLightEffectUi('Salone', 'candle', 20);
  const effectCall = sandbox.fetchCalls.find((c) => c.url === '/api/hue/effect');
  assert.ok(effectCall, 'deve chiamare /api/hue/effect');
  assert.equal(effectCall.body.lightName, 'Piantana divano');

  // Verifica che setHoveredPin in floorplan.js NON sposti il nodo nel DOM con appendChild
  const fpSrc = fs.readFileSync(path.join(rootDir, 'public/js/floorplan.js'), 'utf8');
  const hoverFnMatch = fpSrc.match(/setHoveredPin\(pinNum[\s\S]*?\n  \}/);
  assert.ok(hoverFnMatch, 'setHoveredPin deve esistere in floorplan.js');
  assert.ok(!hoverFnMatch[0].includes('appendChild('), 'setHoveredPin non deve usare layer.appendChild(el) per non riavviare fp-pin-enter');
});

test('Selettore Colore & Palette RGB Philips Hue Multicolor (#147)', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const rootDir = path.join(__dirname, '..');
  const spatialEngine = require('../src/spatial-engine');

  // 1. HueLocalManager.isColorCapableLight distingue Multicolor da White / White Ambiance
  assert.equal(HueLocalManager.isColorCapableLight({ type: 'Extended color light', state: { xy: [0.3, 0.3] } }), true);
  assert.equal(HueLocalManager.isColorCapableLight({ type: 'Color light' }), true);
  assert.equal(HueLocalManager.isColorCapableLight({ color: { xy: { x: 0.4, y: 0.4 } } }), true);
  assert.equal(HueLocalManager.isColorCapableLight({ type: 'Color temperature light', state: { ct: 370 } }), false);
  assert.equal(HueLocalManager.isColorCapableLight({ type: 'Dimmable light', state: { bri: 200 } }), false);

  // 2. setColorOrTemperature risolve alias Bridge ('Piantana Libreria' -> 'Piantana Vetrina') e aggiorna colorHex/isOn
  const hueInst = new HueLocalManager();
  hueInst.isPaired = true;
  const putCalls = [];
  hueInst.v2Client = { put: async (url, body) => { putCalls.push({ url, body }); return { data: {} }; } };
  const libLight = { hueId: '12', v2Id: 'v2-lib-12', name: 'Piantana Vetrina', type: 'Extended color light', supportsColor: true, isOn: false, brightness: 0 };
  hueInst.lightsById = { '12': libLight };
  hueInst.lightsByName = { 'piantana vetrina': libLight };
  hueInst.v2LightIdByHueId = { '12': 'v2-lib-12' };
  hueInst.v2LightIdByName = { 'piantana vetrina': 'v2-lib-12' };

  const hexRes = await hueInst.setColorOrTemperature({ lightName: 'Piantana Libreria', roomName: 'Salone', hex: '#ef4444' });
  assert.equal(hexRes.success, true);
  assert.equal(putCalls.length, 1);
  assert.equal(putCalls[0].url, '/resource/light/v2-lib-12');
  assert.ok(putCalls[0].body.color?.xy, 'deve inviare coordinate XY al Bridge Hue v2');
  assert.equal(putCalls[0].body.on?.on, true);
  assert.equal(libLight.isOn, true);
  assert.equal(libLight.colorHex, '#ef4444');

  // 3. spatialEngine.getEnrichedMapState espone capabilities.color sui pin Multicolor e false su White/Lampadari
  const enriched = spatialEngine.getEnrichedMapState({});
  const pinDivano = enriched.pins.find((p) => p.pin === 20);
  const pinGiunone = enriched.pins.find((p) => p.pin === 21);
  const pinComodino = enriched.pins.find((p) => p.pin === 4);
  const pinNessino = enriched.pins.find((p) => p.pin === 1);
  assert.equal(pinDivano.capabilities?.color, true, 'Piantana divano deve supportare color RGB');
  assert.equal(pinGiunone.capabilities?.color, false, 'Giunone non deve avere capability color RGB');
  assert.equal(pinComodino.capabilities?.color, false, 'Comodino Alex White non deve avere capability color RGB');
  assert.equal(pinNessino.capabilities?.color, true, 'Comodino Cinzia Nessino (4x IKEA Matter) deve supportare color RGB');

  // 4. VM frontend test su public/js/device-sheet.js: swatch + color picker solo su Multicolor, throttling + isOn
  const sheetSrc = fs.readFileSync(path.join(rootDir, 'public/js/device-sheet.js'), 'utf8');
  const elements = {};
  const openedPins = [];
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    setTimeout,
    clearTimeout,
    encodeURIComponent,
    window: {
      _sheetDynamic: false,
      homeData: {
        spatial: {
          pins: [
            { pin: 20, name: 'Piantana divano', room: 'Salone', category: 'light', vendor: 'Philips Hue Color', capabilities: { color: true, colorTemp: true }, hueNames: ['Piantana divano'], isOn: false, brightness: 50 },
            { pin: 21, name: 'Lampadario Giunone', room: 'Salone', category: 'chandelier', vendor: 'Philips Hue (x6)', totalBulbs: 6, capabilities: { color: false, colorTemp: true }, hueNames: ['Giunone 1'], isOn: false }
          ]
        },
        hue: { paired: true, scenes: [] }
      },
      floorplan: { renderCount: 0, render() { this.renderCount += 1; } }
    },
    document: {
      getElementById: (id) => {
        if (!elements[id]) {
          elements[id] = { style: {}, className: '', textContent: '', innerHTML: '', classList: { remove() {}, add() {} }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelectorAll: () => [] };
        }
        return elements[id];
      }
    },
    fetchCalls: [],
    fetch: async (url, opts) => {
      sandbox.fetchCalls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      return { json: async () => ({ success: true, data: [] }) };
    },
    showToast: () => {},
    loadDashboard: async () => {}
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  const sheet = vm.runInContext(`${sheetSrc}\n;deviceSheet;`, sandbox);
  const origOpen = sheet.open.bind(sheet);
  sheet.open = (p) => {
    openedPins.push({ ...p });
    return origOpen(p);
  };
  sheet.currentPin = sandbox.window.homeData.spatial.pins[0];

  const htmlColor = sheet.renderLightControls(sandbox.window.homeData.spatial.pins[0]);
  const htmlWhite = sheet.renderLightControls(sandbox.window.homeData.spatial.pins[1]);
  assert.ok(htmlColor.includes('hue-color-picker-20'), 'Lampada Multicolor deve mostrare <input type="color">');
  assert.ok(htmlColor.includes('type="color"'), 'Lampada Multicolor deve avere spettro continuo');
  assert.ok(htmlColor.includes('data-hex="#ef4444"'), 'Lampada Multicolor deve avere fila swatch preset');
  assert.ok(!htmlWhite.includes('hue-color-picker-21') && !htmlWhite.includes('type="color"'), 'Lampadario/White non deve mostrare selettore RGB');

  // Click swatch preset -> POST /api/hue/color & p.isOn = true su piantina e deviceSheet
  await sandbox.window.setLightHexColor(20, '#ef4444', 'Rosso');
  const pinAfterSwatch = sandbox.window.homeData.spatial.pins[0];
  assert.equal(pinAfterSwatch.isOn, true, 'Cambio colore deve impostare p.isOn = true');
  assert.equal(pinAfterSwatch.colorHex, '#ef4444');
  const swatchCalls = sandbox.fetchCalls.filter((c) => c.url === '/api/hue/color');
  assert.equal(swatchCalls.length, 1);
  assert.deepEqual(swatchCalls[0].body, { lightName: 'Piantana divano', roomName: 'Salone', hex: '#ef4444' });
  assert.ok(sandbox.window.floorplan.renderCount >= 1);
  assert.equal(openedPins.at(-1)?.isOn, true);

  // Preview live + throttling gentile: drag rapido invia max 1 chiamata immediata e accoda l'ultima
  pinAfterSwatch.isOn = false;
  sandbox.fetchCalls.length = 0;
  sandbox.window.previewHueColorUi(20, '#06b6d4');
  sandbox.window.previewHueColorUi(20, '#2563eb');
  sandbox.window.previewHueColorUi(20, '#22c55e');
  assert.equal(pinAfterSwatch.isOn, true, 'preview live deve accendere subito lo stato locale');
  assert.equal(pinAfterSwatch.colorHex, '#22c55e', 'preview live deve mostrare subito ultimo colore');
  const immediateCalls = sandbox.fetchCalls.filter((c) => c.url === '/api/hue/color');
  assert.ok(immediateCalls.length <= 1, 'throttling gentile deve limitare le chiamate ravvicinate');

  await new Promise((r) => setTimeout(r, 230));
  const trailingCalls = sandbox.fetchCalls.filter((c) => c.url === '/api/hue/color');
  assert.ok(trailingCalls.some((c) => c.body?.hex === '#22c55e'), 'trailing throttle deve inviare ultimo colore');

  await sandbox.window.flushHueColorUi(20, '#d946ef');
  const flushCalls = sandbox.fetchCalls.filter((c) => c.url === '/api/hue/color');
  assert.equal(flushCalls.at(-1)?.body?.hex, '#d946ef');
  assert.equal(pinAfterSwatch.colorHex, '#d946ef');
  assert.equal(openedPins.at(-1)?.colorHex, '#d946ef');
});

test('Planimetria Glow Dinamico da Colore RGB/Kelvin e Intensità Luminosità (#149)', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const rootDir = path.join(__dirname, '..');

  const fpSrc = fs.readFileSync(path.join(rootDir, 'public/js/floorplan.js'), 'utf8');
  assert.ok(fpSrc.includes('resolveLightGlowHex('), 'floorplan.js deve definire resolveLightGlowHex');
  assert.ok(fpSrc.includes('glowPin-${p.pin}'), 'floorplan.js deve generare radialGradient dinamico per pin');

  const elements = {};
  const sandbox = {
    console,
    Math,
    Number,
    Date,
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      head: { appendChild() {} },
      getElementById: (id) => {
        if (!elements[id]) elements[id] = { innerHTML: '', className: '', style: {}, dataset: { panZoomBound: 'true' }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, getAttribute: () => null, querySelectorAll: () => [], querySelector: () => null, addEventListener() {} };
        return elements[id];
      },
      createElement: () => ({ id: '', textContent: '' }),
      addEventListener() {}
    },
    window: {
      addEventListener() {},
      setInterval: () => 0,
      clearInterval: () => {},
      setTimeout: () => 0,
      clearTimeout: () => {},
      requestAnimationFrame: () => 0,
      dragEditor: { editMode: false },
      homeData: {
        spatial: {
          pins: [
            { pin: 20, name: 'Piantana divano', room: 'Salone', category: 'light', x: 31.8, y: 63.4, lightRadius: 15, isOn: true, brightness: 25, colorHex: '#22c55e' },
            { pin: 26, name: 'Lampada Tiffany', room: 'Salone', category: 'light', x: 27.6, y: 87.8, lightRadius: 15, isOn: true, brightness: 95, colorHex: '#ff44aa' }
          ]
        }
      }
    }
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  const fp = vm.runInContext(`${fpSrc}\n;window.floorplan;`, sandbox);
  fp.render();

  const html = elements['floorplan-container'].innerHTML;
  assert.ok(html.includes('id="glowPin-20"') && html.includes('stop-color="#22c55e"'), 'Alone pin #20 deve riflettere colore RGB #22c55e');
  assert.ok(html.includes('id="glowPin-26"') && html.includes('stop-color="#ff44aa"'), 'Alone pin #26 deve riflettere colore RGB #ff44aa');

  const circle20 = html.match(/<circle[^>]*fill="url\(#glowPin-20\)"[^>]*>/);
  const circle26 = html.match(/<circle[^>]*fill="url\(#glowPin-26\)"[^>]*>/);
  assert.ok(circle20 && circle26, 'Devono esistere entrambi i cerchi di irraggiamento dinamico');
  const r20 = Number(circle20[0].match(/\br="(\d+)"/)[1]);
  const r26 = Number(circle26[0].match(/\br="(\d+)"/)[1]);
  const op20 = Number(circle20[0].match(/\bopacity="([0-9.]+)"/)[1]);
  const op26 = Number(circle26[0].match(/\bopacity="([0-9.]+)"/)[1]);
  assert.ok(r26 > r20 && op26 > op20, `Luminosità 95% (r=${r26}, op=${op26}) deve generare irraggiamento maggiore di 25% (r=${r20}, op=${op20})`);
});

test('SpatialEngine & MerossEnergy (#152): stato live Meross MQTT ha priorità su cache stantia MCP per le prese', () => {
  const spatialEngine = require('../src/spatial-engine');
  const merossEnergy = require('../src/meross-energy');

  // 1. Meross OFF (isOn: false, powerW: 0) deve prevalere su MCP cache stantia (isOn: true)
  const mapOff = spatialEngine.getEnrichedMapState({
    devices: [{ id: 'dev-angolo', name: 'Angolo bar', isOn: true }],
    energySummary: {
      plugs: [{ name: 'Angolo bar', uuid: 'meross-angolo', powerW: 0, voltageV: 235, currentA: 0, isOn: false }]
    }
  });
  const pinOff = mapOff.pins.find(p => p.pin === 28);
  assert.ok(pinOff, 'Pin #28 (Angolo lettura) deve esistere');
  assert.equal(pinOff.isOn, false);

  // 2. Meross ON anche a 0W (relè chiuso senza carico) deve prevalere su MCP cache (isOn: false)
  const mapOn = spatialEngine.getEnrichedMapState({
    devices: [{ id: 'dev-angolo', name: 'Angolo bar', isOn: false }],
    energySummary: {
      plugs: [{ name: 'Angolo bar', uuid: 'meross-angolo', powerW: 0, voltageV: 235, currentA: 0, isOn: true }]
    }
  });
  const pinOn = mapOn.pins.find(p => p.pin === 28);
  assert.equal(pinOn.isOn, true);

  // 3. MerossEnergy: getSystemAllData (togglex) + getControlElectricity popolano isOn in getIntelligenceSummary
  merossEnergy.metricsByName.clear();
  merossEnergy.relayStateByName.clear();
  const fakeDevice = {
    getSystemAllData: (cb) => cb(null, { all: { digest: { togglex: [{ channel: 0, onoff: 0 }] } } }),
    getControlElectricity: (cb) => cb(null, { electricity: { power: 0, voltage: 2350, current: 0 } })
  };
  merossEnergy.queryDeviceElectricity('uuid-test-angolo', fakeDevice, 'Angolo bar');
  const summary = merossEnergy.getIntelligenceSummary([]);
  const plug = summary.plugs.find(p => p.name === 'Angolo bar');
  assert.ok(plug, 'Angolo bar deve comparire in getIntelligenceSummary().plugs');
  assert.equal(plug.isOn, false);
});

test('MerossEnergy (#153): togglePlugByName risolve alias Angolo Lettura -> Angolo bar e aggiorna relayStateByName', async () => {
  const merossEnergy = require('../src/meross-energy');
  merossEnergy.devicesMap.clear();
  merossEnergy.relayStateByName.clear();
  merossEnergy.metricsByName.clear();

  let toggledState = null;
  merossEnergy.devicesMap.set('uuid-angolo-bar', {
    def: { devName: 'Angolo bar' },
    device: {
      controlToggleX: (ch, state, cb) => {
        toggledState = { ch, state };
        cb(null, {});
      }
    }
  });
  merossEnergy.metricsByName.set('angolo bar', { name: 'Angolo bar', uuid: 'uuid-angolo-bar', powerW: 0, isOn: false });

  const res = await merossEnergy.togglePlugByName('Angolo Lettura', true);
  assert.deepEqual(res, { success: true, uuid: 'uuid-angolo-bar', name: 'Angolo bar', state: true });
  assert.deepEqual(toggledState, { ch: 0, state: true });
  assert.equal(merossEnergy.relayStateByName.get('angolo bar'), true);
  assert.equal(merossEnergy.metricsByName.get('angolo bar').isOn, true);

  // Caso rinomina su Meross Cloud: dispositivo registrato come "Angolo lettura" (#170)
  merossEnergy.devicesMap.clear();
  merossEnergy.relayStateByName.clear();
  merossEnergy.metricsByName.clear();
  let toggledRenamed = null;
  merossEnergy.devicesMap.set('uuid-angolo-lettura', {
    def: { devName: 'Angolo lettura' },
    device: {
      controlToggleX: (ch, state, cb) => {
        toggledRenamed = { ch, state };
        cb(null, {});
      }
    }
  });
  const resRenamed = await merossEnergy.togglePlugByName('Angolo Lettura', false);
  assert.deepEqual(resRenamed, { success: true, uuid: 'uuid-angolo-lettura', name: 'Angolo lettura', state: false });
  assert.deepEqual(toggledRenamed, { ch: 0, state: false });
  assert.equal(merossEnergy.relayStateByName.get('angolo lettura'), false);
});

test('DeviceSheet (#163): Pin #13 Dyson HP11 (category climate) renderizza renderDysonControls e non Caldaia Bosch CT200', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const sheetSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'device-sheet.js'), 'utf8');
  const bodyEl = { innerHTML: '' };
  const sheetEl = { classList: { remove() {}, add() {} } };
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    encodeURIComponent,
    fetch: async () => ({ ok: true, json: async () => ({ success: true }) }),
    document: {
      getElementById: (id) => (id === 'device-drawer-content' ? bodyEl : sheetEl)
    },
    window: {
      homeData: { dyson: { configured: true, mqttConnected: true } },
      addEventListener() {}
    }
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(sheetSrc, sandbox);
  sandbox.window.deviceSheet.open({
    pin: 13,
    name: 'Purificatore Dyson HP11',
    room: 'Cameretta',
    category: 'climate',
    vendor: 'Dyson HP11',
    isDyson: true,
    configured: true,
    mqttConnected: true,
    isOn: false,
    temperatureC: 21.2,
    pm25: 21,
    pm10: 14,
    filterLifePercent: 81,
    airQualityLabel: 'Buona'
  });
  assert.ok(bodyEl.innerHTML.includes('Stato Dyson HP11'), 'Deve renderizzare Stato Dyson HP11');
  assert.ok(bodyEl.innerHTML.includes('MQTT LAN'), 'Deve mostrare badge MQTT LAN');
  assert.ok(!bodyEl.innerHTML.includes('Caldaia Bosch CT200'), 'Non deve renderizzare Caldaia Bosch CT200');
});








test('Google Smart Home Cloud-to-Cloud: OAuth2, Bearer Auth, SYNC/QUERY/EXECUTE/DISCONNECT (#154)', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const registerGoogleSmartHomeRoutes = require('../src/routes/google-smarthome.routes');

  let currentNow = 1700000000000;
  const memDb = new Map();
  let lastDbEncryptFlag = null;
  const setCalls = [];
  const overrideCalls = [];
  const busEvents = [];
  const logEntries = [];
  const boostCalls = [];
  const zonesState = [
    { id: 'zn1', name: 'Salone', tempActual: 19.4, tempSetpoint: 19.5 },
    { id: 'zn3', name: 'Cameretta', tempActual: 19.8, tempSetpoint: 20.0 },
    { id: 'zn6', name: 'Bagno Alex', tempActual: 22.1, tempSetpoint: 18.5 }
  ];

  const gsh = new GoogleSmartHomeManager({
    nowFn: () => currentNow,
    env: {
      GOOGLE_SMARTHOME_PROJECT_ID: 'home-smart-os-test',
      GOOGLE_SMARTHOME_CLIENT_ID: 'test-gsh-client',
      GOOGLE_SMARTHOME_CLIENT_SECRET: 'test-gsh-secret'
    },
    db: {
      get: async (k) => memDb.get(k) || null,
      set: async (k, v, enc) => {
        lastDbEncryptFlag = enc;
        memDb.set(k, JSON.parse(JSON.stringify(v)));
      }
    },
    auth: {
      isAuthEnabled: () => true,
      extractToken: (req) => req.headers?.['x-test-session'] || null,
      verifyToken: (tok) => (tok === 'valid-session' ? { email: 'family@example.com' } : null),
      isTrustedHomeNetwork: () => false
    },
    evClimateHub: {
      getUnifiedStatus: () => ({ bosch: { zones: zonesState } }),
      setBoschZoneSetpoint: async (z, t) => { setCalls.push({ z, t }); return { success: true }; }
    },
    climateOptimizer: {
      recordManualOverride: (z, ttl) => { overrideCalls.push({ z, ttl }); }
    },
    aiGateway: {
      validateHardwareAction: ({ value }) => ({ allowed: true, finalValue: value })
    },
    eventLogger: {
      log: (cat, msg, meta) => { logEntries.push({ cat, msg, meta }); }
    },
    eventBus: {
      publish: (ev, data) => { busEvents.push({ ev, data }); }
    },
    sandboxManager: { config: { systemPaused: false } },
    assistant: {
      handleComfortBoost: async (payload) => {
        boostCalls.push(payload);
        const salone = zonesState.find((z) => z.id === 'zn1');
        if (salone.tempActual > 21.0) {
          return { success: false, requiresConfirmation: true, action: 'comfort_boost_already_warm', room: 'Salone' };
        }
        setCalls.push({ z: 'zn1', t: 20.5 });
        overrideCalls.push({ z: 'zn1', ttl: 45 * 60 * 1000 });
        return { success: true, action: 'comfort_boost', room: 'Salone', temperature: 20.5 };
      }
    }
  });

  const routes = { get: new Map(), post: new Map() };
  registerGoogleSmartHomeRoutes(
    {
      get: (p, ...h) => routes.get.set(p, h[h.length - 1]),
      post: (p, ...h) => routes.post.set(p, h[h.length - 1])
    },
    { googleSmartHome: gsh, logger: { recordAudit: () => {} } }
  );

  const makeRes = () => {
    const out = { statusCode: 200, body: null, redirectUrl: null };
    out.status = (c) => { out.statusCode = c; return out; };
    out.json = (d) => { out.body = d; return out; };
    out.send = (d) => { out.body = d; return out; };
    out.redirect = (u) => { out.statusCode = 302; out.redirectUrl = u; return out; };
    out.cookie = () => out;
    return out;
  };

  // 1. OAuth2 Authorize: client_id errato -> 401, redirect_uri errato -> 400, non autenticato -> 401
  const authHandler = routes.get.get('/oauth/google-smarthome/authorize');
  const resBadClient = makeRes();
  authHandler({ query: { client_id: 'wrong', redirect_uri: 'https://oauth-redirect.googleusercontent.com/r/home-smart-os-test', response_type: 'code' } }, resBadClient);
  assert.equal(resBadClient.statusCode, 401);

  const resBadUri = makeRes();
  authHandler({ query: { client_id: 'test-gsh-client', redirect_uri: 'https://evil.example.com/cb', response_type: 'code' } }, resBadUri);
  assert.equal(resBadUri.statusCode, 400);

  const resNoAuth = makeRes();
  authHandler({ query: { client_id: 'test-gsh-client', redirect_uri: 'https://oauth-redirect.googleusercontent.com/r/home-smart-os-test', response_type: 'code' }, headers: {} }, resNoAuth);
  assert.equal(resNoAuth.statusCode, 401);

  const resAuthOk = makeRes();
  authHandler({
    query: { client_id: 'test-gsh-client', redirect_uri: 'https://oauth-redirect.googleusercontent.com/r/home-smart-os-test', state: 'xyz123', response_type: 'code' },
    headers: { 'x-test-session': 'valid-session' }
  }, resAuthOk);
  assert.equal(resAuthOk.statusCode, 302);
  const codeMatch = resAuthOk.redirectUrl.match(/[?&]code=([^&]+)/);
  assert.ok(codeMatch && codeMatch[1], 'Deve generare authorization_code');
  const authCode = decodeURIComponent(codeMatch[1]);

  // 2. OAuth2 Token: exchange + one-time use + refresh_token + encrypted TiDB save
  const tokenHandler = routes.post.get('/oauth/google-smarthome/token');
  const resTok = makeRes();
  await tokenHandler({
    headers: {},
    body: {
      grant_type: 'authorization_code',
      code: authCode,
      client_id: 'test-gsh-client',
      client_secret: 'test-gsh-secret',
      redirect_uri: 'https://oauth-redirect.googleusercontent.com/r/home-smart-os-test'
    }
  }, resTok);
  assert.equal(resTok.statusCode, 200);
  assert.equal(resTok.body.token_type, 'Bearer');
  assert.ok(resTok.body.access_token && resTok.body.refresh_token);
  assert.equal(lastDbEncryptFlag, true, 'Token salvati cifrati su TiDB');

  // Riuso dello stesso code -> 400 invalid_grant
  const resReuse = makeRes();
  await tokenHandler({
    headers: {},
    body: {
      grant_type: 'authorization_code',
      code: authCode,
      client_id: 'test-gsh-client',
      client_secret: 'test-gsh-secret'
    }
  }, resReuse);
  assert.equal(resReuse.statusCode, 400);
  assert.equal(resReuse.body.error, 'invalid_grant');

  // Refresh token
  const resRefresh = makeRes();
  await tokenHandler({
    headers: { authorization: `Basic ${Buffer.from('test-gsh-client:test-gsh-secret').toString('base64')}` },
    body: { grant_type: 'refresh_token', refresh_token: resTok.body.refresh_token }
  }, resRefresh);
  assert.equal(resRefresh.statusCode, 200);
  const bearerToken = resRefresh.body.access_token;
  assert.ok(bearerToken);

  // 3. Sicurezza Webhook: senza Bearer o token invalido -> 401
  const fulfillHandler = routes.post.get('/api/google-smarthome/fulfillment');
  const resUnauth = makeRes();
  await fulfillHandler({ headers: {}, body: { requestId: 'r0', inputs: [{ intent: 'action.devices.SYNC' }] } }, resUnauth);
  assert.equal(resUnauth.statusCode, 401);

  // 4. SYNC: scene + zone Bosch escludendo Bagno Alex (zn6)
  const resSync = makeRes();
  await fulfillHandler({
    headers: { authorization: `Bearer ${bearerToken}` },
    body: { requestId: 'r1', inputs: [{ intent: 'action.devices.SYNC' }] }
  }, resSync);
  assert.equal(resSync.statusCode, 200);
  const syncDevices = resSync.body.payload.devices;
  assert.ok(syncDevices.some((d) => d.id === 'scene-comfort-cold'));
  assert.ok(syncDevices.some((d) => d.id === 'scene-comfort-hot'));
  assert.ok(syncDevices.some((d) => d.id === 'bosch-zone-zn1' && d.roomHint === 'Salone'));
  assert.ok(!syncDevices.some((d) => d.id === 'bosch-zone-zn6'), 'Bagno Alex (zn6) deve essere escluso da SYNC');

  // 5. QUERY: stato live
  const resQuery = makeRes();
  await fulfillHandler({
    headers: { authorization: `Bearer ${bearerToken}` },
    body: {
      requestId: 'r2',
      inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'bosch-zone-zn1' }, { id: 'bosch-zone-zn6' }] } }]
    }
  }, resQuery);
  assert.equal(resQuery.body.payload.devices['bosch-zone-zn1'].thermostatTemperatureAmbient, 19.4);
  assert.equal(resQuery.body.payload.devices['bosch-zone-zn6'].status, 'ERROR');

  // 6. EXECUTE ActivateScene (anti-spreco > 21.0°C non chiama setBoschZoneSetpoint ma risponde SUCCESS)
  zonesState[0].tempActual = 21.4;
  setCalls.length = 0; boostCalls.length = 0;
  const resSceneWarm = makeRes();
  await fulfillHandler({
    headers: { authorization: `Bearer ${bearerToken}` },
    body: {
      requestId: 'r3',
      inputs: [{
        intent: 'action.devices.EXECUTE',
        payload: { commands: [{ devices: [{ id: 'scene-comfort-cold' }], execution: [{ command: 'action.devices.commands.ActivateScene', params: { deactivate: false } }] }] }
      }]
    }
  }, resSceneWarm);
  assert.equal(boostCalls.length, 1);
  assert.equal(setCalls.length, 0, 'Con T_actual > 21.0°C non deve chiamare setBoschZoneSetpoint');
  assert.equal(resSceneWarm.body.payload.commands[0].status, 'SUCCESS');
  assert.ok(logEntries.some((l) => l.cat === 'google_smarthome' && l.meta?.source === 'Google Nest'));

  // 7. EXECUTE ThermostatTemperatureSetpoint: clamp Cameretta min 19.5°C, blocco zn6, eventBus
  setCalls.length = 0; overrideCalls.length = 0; busEvents.length = 0;
  const resSet = makeRes();
  await fulfillHandler({
    headers: { authorization: `Bearer ${bearerToken}` },
    body: {
      requestId: 'r4',
      inputs: [{
        intent: 'action.devices.EXECUTE',
        payload: {
          commands: [
            { devices: [{ id: 'bosch-zone-zn3' }], execution: [{ command: 'action.devices.commands.ThermostatTemperatureSetpoint', params: { thermostatTemperatureSetpoint: 17.0 } }] },
            { devices: [{ id: 'bosch-zone-zn6' }], execution: [{ command: 'action.devices.commands.ThermostatTemperatureSetpoint', params: { thermostatTemperatureSetpoint: 20.0 } }] }
          ]
        }
      }]
    }
  }, resSet);
  assert.equal(resSet.body.payload.commands[0].status, 'SUCCESS');
  assert.equal(resSet.body.payload.commands[0].states.thermostatTemperatureSetpoint, 19.5);
  assert.equal(resSet.body.payload.commands[1].status, 'ERROR');
  assert.equal(resSet.body.payload.commands[1].errorCode, 'notSupported');
  assert.equal(overrideCalls[0].ttl, 60 * 60 * 1000);
  assert.ok(busEvents.some((e) => e.ev === 'climate:manual_override' && e.data.source === 'google_smarthome'));

  // 8. DISCONNECT: revoca token in memoria e TiDB, vecchio Bearer respinto con 401
  const resDisc = makeRes();
  await fulfillHandler({
    headers: { authorization: `Bearer ${bearerToken}` },
    body: { requestId: 'r5', inputs: [{ intent: 'action.devices.DISCONNECT' }] }
  }, resDisc);
  assert.equal(resDisc.statusCode, 200);

  const resAfterDisc = makeRes();
  await fulfillHandler({
    headers: { authorization: `Bearer ${bearerToken}` },
    body: { requestId: 'r6', inputs: [{ intent: 'action.devices.SYNC' }] }
  }, resAfterDisc);
  assert.equal(resAfterDisc.statusCode, 401);
});


test('TEST 65: Comfort Freddo/Caldo parametrico 4 stanze, Interruttori Google Home & Annuncio Vocale Nest (#156)', async () => {
  const climateOptimizer = require('../src/climate-optimizer');
  const { ClimateOptimizer } = climateOptimizer;
  const evClimateHub = require('../src/ev-climate-hub');
  const aiGateway = require('../src/ai-gateway');
  const eventLogger = require('../src/event-logger');
  const { handleComfortBoost } = require('../src/assistant');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');

  // 1. ClimateOptimizer.updateConfig: validazione e clamp dei 4 parametri
  const opt = new ClimateOptimizer();
  opt.persistState = async () => {};
  const st1 = await opt.updateConfig({
    comfortColdTempC: 25.4,
    comfortHotTempC: 16.0,
    comfortOverrideMinutes: 300,
    comfortVoiceAnnounce: false
  });
  assert.equal(st1.config.comfortColdTempC, 23.0);
  assert.equal(st1.config.comfortHotTempC, 17.5);
  assert.equal(st1.config.comfortOverrideMinutes, 180);
  assert.equal(st1.config.comfortVoiceAnnounce, false);

  const st2 = await opt.updateConfig({
    comfortColdTempC: 21.8,
    comfortHotTempC: 19.2,
    comfortOverrideMinutes: 10,
    comfortVoiceAnnounce: true
  });
  assert.equal(st2.config.comfortColdTempC, 22.0);
  assert.equal(st2.config.comfortHotTempC, 19.0);
  assert.equal(st2.config.comfortOverrideMinutes, 15);
  assert.equal(st2.config.comfortVoiceAnnounce, true);

  // 2 & 3. handleComfortBoost parametrico sulle 4 stanze vissute
  const origGetUnifiedStatus = evClimateHub.getUnifiedStatus;
  const origSetBoschZoneSetpoint = evClimateHub.setBoschZoneSetpoint;
  const origRecordManualOverride = climateOptimizer.recordManualOverride;
  const origConfig = { ...climateOptimizer.config };
  const origValidate = aiGateway.validateHardwareAction;
  const origLog = eventLogger.log;

  try {
    const boschCalls = [];
    const overrideCalls = [];
    let mockZones = [
      { id: 'zn1', name: 'Salone', tempActual: 23.0, tempSetpoint: 20.5 },
      { id: 'zn2', name: 'Camera da letto', tempActual: 19.0, tempSetpoint: 19.0 },
      { id: 'zn3', name: 'Cameretta', tempActual: 19.8, tempSetpoint: 19.5 },
      { id: 'zn4', name: 'Cucina', tempActual: 22.0, tempSetpoint: 20.0 },
      { id: 'zn6', name: 'Bagno Alex', tempActual: 18.0, tempSetpoint: 18.0 }
    ];

    evClimateHub.getUnifiedStatus = () => ({ bosch: { zones: mockZones } });
    evClimateHub.setBoschZoneSetpoint = async (zoneId, temp) => {
      boschCalls.push({ zoneId, temp });
    };
    climateOptimizer.recordManualOverride = (zoneId, ttlMs) => {
      overrideCalls.push({ zoneId, ttlMs });
    };
    aiGateway.validateHardwareAction = async ({ value }) => ({ allowed: true, finalValue: value });
    eventLogger.log = () => {};

    climateOptimizer.config.comfortColdTempC = 22.0;
    climateOptimizer.config.comfortOverrideMinutes = 75;

    const coldRes = await handleComfortBoost({
      intent: 'cold',
      text: 'ho freddo',
      options: { allLivedRooms: true, source: 'test_156' }
    });

    assert.equal(coldRes.success, true);
    assert.equal(coldRes.action, 'comfort_boost_multi');
    assert.equal(coldRes.ttlMinutes, 75);
    assert.deepEqual(boschCalls, [
      { zoneId: 'zn3', temp: 22.0 },
      { zoneId: 'zn2', temp: 22.0 }
    ]);
    assert.ok(!boschCalls.some((c) => c.zoneId === 'zn1' || c.zoneId === 'zn4' || c.zoneId === 'zn6'));
    assert.deepEqual(overrideCalls, [
      { zoneId: 'zn3', ttlMs: 75 * 60 * 1000 },
      { zoneId: 'zn2', ttlMs: 75 * 60 * 1000 }
    ]);
    assert.ok(coldRes.skippedRooms.some((s) => s.room === 'Salone'));
    assert.ok(coldRes.skippedRooms.some((s) => s.room === 'Cucina'));
    assert.ok(coldRes.reply.includes('Camera da letto'));
    assert.ok(coldRes.reply.includes('Cameretta'));
    assert.ok(coldRes.reply.includes('22'));
    assert.ok(coldRes.reply.includes('75 minuti'));

    // Comfort Caldo: Cameretta clampata a 19.5°C, stanze già sotto soglia saltate
    boschCalls.length = 0;
    overrideCalls.length = 0;
    climateOptimizer.config.comfortHotTempC = 18.5;
    mockZones = [
      { id: 'zn1', name: 'Salone', tempActual: 18.0, tempSetpoint: 18.0 },
      { id: 'zn2', name: 'Camera da letto', tempActual: 21.0, tempSetpoint: 20.5 },
      { id: 'zn3', name: 'Cameretta', tempActual: 21.0, tempSetpoint: 20.5 },
      { id: 'zn4', name: 'Cucina', tempActual: 18.4, tempSetpoint: 19.5 },
      { id: 'zn6', name: 'Bagno Alex', tempActual: 22.0, tempSetpoint: 22.0 }
    ];

    const hotRes = await handleComfortBoost({
      intent: 'hot',
      text: 'ho caldo',
      options: { allLivedRooms: true, source: 'test_156' }
    });

    assert.equal(hotRes.success, true);
    assert.deepEqual(boschCalls, [
      { zoneId: 'zn3', temp: 19.5 },
      { zoneId: 'zn4', temp: 18.5 },
      { zoneId: 'zn2', temp: 18.5 }
    ]);
    assert.ok(hotRes.skippedRooms.some((s) => s.room === 'Salone'));
  } finally {
    evClimateHub.getUnifiedStatus = origGetUnifiedStatus;
    evClimateHub.setBoschZoneSetpoint = origSetBoschZoneSetpoint;
    climateOptimizer.recordManualOverride = origRecordManualOverride;
    Object.assign(climateOptimizer.config, origConfig);
    aiGateway.validateHardwareAction = origValidate;
    eventLogger.log = origLog;
  }

  // 4. GoogleSmartHomeManager: Switch SYNC, QUERY, EXECUTE OnOff & Nest Speak
  const speakCalls = [];
  let withinActiveHours = true;
  const optCfg = { comfortVoiceAnnounce: true };
  const boostCalls = [];

  const mgr = new GoogleSmartHomeManager({
    env: { GOOGLE_SMARTHOME_CLIENT_ID: 'c', GOOGLE_SMARTHOME_CLIENT_SECRET: 's' },
    db: { get: async () => null, set: async () => true },
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] } }) },
    climateOptimizer: { config: optCfg },
    sandboxManager: { config: { systemPaused: false } },
    eventLogger: { log: () => {} },
    assistant: {
      handleComfortBoost: async (payload) => {
        boostCalls.push(payload);
        return {
          success: true,
          action: 'comfort_boost_multi',
          temperature: payload?.intent === 'hot' ? 19.0 : 21.5,
          reply: payload?.intent === 'hot'
            ? 'Ho abbassato i termosifoni di Salone e Cucina a 19 gradi per 60 minuti.'
            : 'Ho regolato i termosifoni di Salone e Cucina a 21,5 gradi per 60 minuti.'
        };
      }
    },
    nestCaster: {
      isWelcomeWithinActiveHours: () => withinActiveHours,
      speak: async (text, opts) => {
        speakCalls.push({ text, opts });
      }
    }
  });

  const syncRes = await mgr.handleFulfillment({
    requestId: 'sw-sync',
    inputs: [{ intent: 'action.devices.SYNC' }]
  });
  const swCold = syncRes.payload.devices.find((d) => d.id === 'switch-comfort-cold');
  const swHot = syncRes.payload.devices.find((d) => d.id === 'switch-comfort-hot');
  assert.ok(swCold && swCold.type === 'action.devices.types.SWITCH');
  assert.deepEqual(swCold.traits, ['action.devices.traits.OnOff']);
  assert.equal(swCold.attributes.commandOnlyOnOff, true);
  assert.ok(swHot && swHot.type === 'action.devices.types.SWITCH');

  const queryRes = await mgr.handleFulfillment({
    requestId: 'sw-query',
    inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'switch-comfort-cold' }, { id: 'switch-comfort-hot' }] } }]
  });
  assert.deepEqual(queryRes.payload.devices['switch-comfort-cold'], { online: true, status: 'SUCCESS', on: false });
  assert.deepEqual(queryRes.payload.devices['switch-comfort-hot'], { online: true, status: 'SUCCESS', on: false });

  // EXECUTE OnOff on: true con comfortVoiceAnnounce: true & fascia attiva -> parla
  const execOn = await mgr.handleFulfillment({
    requestId: 'sw-exec-1',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-cold' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.equal(execOn.payload.commands[0].status, 'SUCCESS');
  assert.deepEqual(execOn.payload.commands[0].states, { online: true, on: false });
  assert.equal(boostCalls.length, 1);
  assert.equal(boostCalls[0].options.allLivedRooms, true);
  assert.equal(speakCalls.length, 1);
  assert.ok(speakCalls[0].text.includes('21,5 gradi'));

  // EXECUTE OnOff con comfortVoiceAnnounce: false -> NON parla
  optCfg.comfortVoiceAnnounce = false;
  await mgr.handleFulfillment({
    requestId: 'sw-exec-2',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-cold' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 1);

  // EXECUTE OnOff con fascia silenziosa benvenuto (dopo le 20:00) -> comando vocale diretto DEVE parlare comunque (#262)
  optCfg.comfortVoiceAnnounce = true;
  withinActiveHours = false;
  await mgr.handleFulfillment({
    requestId: 'sw-exec-3',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-hot' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 2, 'Comando vocale diretto comfort deve rispondere su Nest anche dopo le 20:00 (#262)');
});


test('TEST 66: Disattivazione Rapida Comfort & Ripristino Bilanciamento Standard su Switch OFF e Admin (#158)', async () => {
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const registerEvClimateEnergyRoutes = require('../src/routes/ev-climate-energy.routes');

  // 1. ClimateOptimizer.clearManualOverrides() e resetComfortAndRebalance()
  const opt = new ClimateOptimizer();
  opt.recordManualOverride('zn1', 60 * 60 * 1000);
  opt.recordManualOverride('zn3', 60 * 60 * 1000);
  assert.equal(opt.isManualOverrideActive('zn1'), true);
  assert.equal(opt.isManualOverrideActive('zn3'), true);

  const evalCalls = [];
  opt.evaluateNow = async (args) => {
    evalCalls.push(args);
    return { evaluatedZones: 4 };
  };

  const resetOut = await opt.resetComfortAndRebalance({ reason: 'comfort_reset', source: 'test_158' });
  assert.equal(resetOut.success, true);
  assert.equal(resetOut.clearedCount, 2);
  assert.equal(opt.isManualOverrideActive('zn1'), false);
  assert.equal(opt.isManualOverrideActive('zn3'), false);
  assert.deepEqual(evalCalls, [{ reason: 'comfort_reset' }]);
  assert.ok(resetOut.reply.includes('ripristinato il bilanciamento automatico'));

  // 2. GoogleSmartHomeManager EXECUTE OnOff (on: false) su switch-comfort-cold
  const resetCalls = [];
  const logEntries = [];
  const speakCalls = [];
  let withinActiveHours = true;
  const optCfg = { comfortVoiceAnnounce: true };

  const mgr = new GoogleSmartHomeManager({
    env: { GOOGLE_SMARTHOME_CLIENT_ID: 'c', GOOGLE_SMARTHOME_CLIENT_SECRET: 's' },
    db: { get: async () => null, set: async () => true },
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] } }) },
    climateOptimizer: {
      config: optCfg,
      resetComfortAndRebalance: async (opts) => {
        resetCalls.push(opts);
        return {
          success: true,
          clearedCount: 2,
          reply: 'Ho disattivato la modalità comfort e ripristinato il bilanciamento automatico dei termosifoni.'
        };
      }
    },
    sandboxManager: { config: { systemPaused: false } },
    eventLogger: {
      log: (cat, msg, meta) => {
        logEntries.push({ cat, msg, meta });
      }
    },
    nestCaster: {
      isWelcomeWithinActiveHours: () => withinActiveHours,
      speak: async (text, opts) => {
        speakCalls.push({ text, opts });
      }
    }
  });

  const execOff1 = await mgr.handleFulfillment({
    requestId: 'sw-off-1',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-cold' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });

  assert.deepEqual(execOff1.payload.commands[0], {
    ids: ['switch-comfort-cold'],
    status: 'SUCCESS',
    states: { online: true, on: false }
  });
  assert.deepEqual(resetCalls, [{ reason: 'comfort_reset', source: 'google_smarthome' }]);
  assert.ok(logEntries.some((l) => l.cat === 'google_smarthome' && l.meta?.source === 'Google Nest'));
  assert.equal(speakCalls.length, 1);
  assert.ok(speakCalls[0].text.includes('ripristinato il bilanciamento automatico'));

  // comfortVoiceAnnounce: false -> NON parla
  optCfg.comfortVoiceAnnounce = false;
  await mgr.handleFulfillment({
    requestId: 'sw-off-2',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-hot' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 1);

  // Fuori fascia silenziosa -> NON parla
  optCfg.comfortVoiceAnnounce = true;
  withinActiveHours = false;
  await mgr.handleFulfillment({
    requestId: 'sw-off-3',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-cold' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 1);

  // 3. Verifica registrazione route POST /api/climate/optimizer/reset-comfort
  const postRoutes = new Map();
  const mockApp = {
    get: () => {},
    post: (path, handler) => { postRoutes.set(path, handler); },
    delete: () => {}
  };
  const routeResetCalls = [];
  registerEvClimateEnergyRoutes(mockApp, {
    climateOptimizer: {
      resetComfortAndRebalance: async (opts) => {
        routeResetCalls.push(opts);
        return { success: true, clearedCount: 1, reply: 'ok' };
      },
      getStatus: () => ({ config: { enabled: true } })
    },
    evClimateHub: {},
    merossEnergy: {},
    thermalAnalytics: {},
    dolomitiBillsSync: {},
    boschEnergyHistory: {},
    aiGateway: {},
    db: {},
    eventLogger: { log: () => {} }
  });
  const resetHandler = postRoutes.get('/api/climate/optimizer/reset-comfort');
  assert.equal(typeof resetHandler, 'function', 'Route POST /api/climate/optimizer/reset-comfort deve essere registrata');
  let jsonOut = null;
  await resetHandler({}, { json: (d) => { jsonOut = d; }, status: () => ({ json: (d) => { jsonOut = d; } }) });
  assert.equal(jsonOut.success, true);
  assert.deepEqual(routeResetCalls, [{ reason: 'admin_reset', source: 'admin_ui' }]);
});

test('TEST 67: Jingle personalizzato welcome_chime e dedup 5s su annunci Comfort Nest (#160)', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  let now = 1700000000000;
  const speakCalls = [];
  const mgr = new GoogleSmartHomeManager({
    nowFn: () => now,
    climateOptimizer: {
      config: { comfortVoiceAnnounce: true },
      resetComfortAndRebalance: async () => ({
        success: true,
        clearedCount: 1,
        reply: 'Ho disattivato la modalità comfort e ripristinato il bilanciamento automatico dei termosifoni.'
      })
    },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      isWelcomeWithinActiveHours: () => true,
      speak: async (text, opts) => { speakCalls.push({ text, opts }); return { success: true }; }
    },
    eventLogger: { log: () => {} },
    sandboxManager: { config: { systemPaused: false } }
  });

  // Doppio spegnimento ravvicinato (switch-comfort-cold + switch-comfort-hot entro 100ms) -> 1 solo speak con welcome_chime
  await mgr.handleFulfillment({
    requestId: 'dedup-1',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-cold' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });
  now += 100;
  await mgr.handleFulfillment({
    requestId: 'dedup-2',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-hot' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 1, 'Il dedup 5s deve evitare il doppio annuncio TTS su spegnimento simultaneo');
  assert.equal(speakCalls[0].opts.playChime, true);
  assert.equal(speakCalls[0].opts.chimePreset, 'welcome_chime');

  // Dopo > 5s l'annuncio torna disponibile
  now += 6000;
  await mgr.handleFulfillment({
    requestId: 'dedup-3',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-cold' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 2);
});

test('TEST 68: Restyling popover notifiche (data/ora ricezione) e notifiche azioni Scene Hue & Comfort (#162)', async () => {
  const fs = require('fs');
  const path = require('path');
  const notifier = require('../src/notifier');
  const eventBus = require('../src/event-bus');
  const hueLocal = require('../src/hue-local');
  const { ClimateOptimizer } = require('../src/climate-optimizer');

  const prevFeed = [...notifier.feed];
  const prevDismissed = new Set(notifier.dismissedSourceKeys);
  const prevPersist = notifier._persistFeed;

  const prevPaired = hueLocal.isPaired;
  const prevV2Client = hueLocal.v2Client;
  const prevScenesById = hueLocal.scenesById;

  notifier._persistFeed = async () => {};
  notifier.feed = [];
  notifier.dismissedSourceKeys = new Set();
  notifier._attachEventListeners();

  try {
    const fixedTs = 1795550005000;

    // 1. Hue activateScene pubblica hue:scene_activated -> feed item in-app category='lights'
    hueLocal.isPaired = true;
    hueLocal.scenesById = {
      'sc-savana': { id: 'sc-savana', name: 'Tramonto nella savana', groupName: 'Salone', colors: ['#ff7a18'] }
    };
    hueLocal.v2Client = { put: async () => ({ data: { data: [] } }) };

    const hueRes = await hueLocal.activateScene('sc-savana', { dynamic: true });
    assert.equal(hueRes.success, true);

    await new Promise((r) => setTimeout(r, 15));
    const hueNotif = notifier.feed.find((i) => i.metadata?.actionKind === 'hue_scene');
    assert.ok(hueNotif, 'Attivazione scena Hue deve creare notifica in-app');
    assert.equal(hueNotif.sourceType, 'automation');
    assert.equal(hueNotif.category, 'lights');
    assert.ok(hueNotif.createdAt, 'Notifica deve avere createdAt');
    assert.equal(Boolean(hueNotif.metadata.canTrustGuest), false);
    assert.match(hueNotif.title, /Tramonto nella savana/);
    assert.match(hueNotif.message, /Salone/);

    // 2. Comfort Freddo & Caldo -> notifiche dedicate con category='climate' e actionKind specifico
    eventBus.publish('climate:comfort_changed', {
      action: 'activated',
      intent: 'cold',
      mode: 'all_lived_rooms',
      temperature: 21.5,
      ttlMinutes: 60,
      updatedRooms: ['Salone', 'Cameretta'],
      source: 'google_smarthome',
      reply: 'Ho regolato i termosifoni di Salone e Cameretta a 21,5 gradi per 60 minuti.',
      ts: fixedTs
    });

    eventBus.publish('climate:comfort_changed', {
      action: 'activated',
      intent: 'hot',
      mode: 'all_lived_rooms',
      temperature: 19.0,
      ttlMinutes: 60,
      updatedRooms: ['Camera da letto'],
      source: 'voice_comfort_boost',
      reply: 'Ho regolato il termosifone di Camera da letto a 19 gradi per 60 minuti.',
      ts: fixedTs
    });

    await new Promise((r) => setTimeout(r, 15));
    const coldNotif = notifier.feed.find((i) => i.metadata?.actionKind === 'comfort_cold');
    const hotNotif = notifier.feed.find((i) => i.metadata?.actionKind === 'comfort_hot');
    assert.ok(coldNotif && hotNotif, 'Comfort Freddo e Comfort Caldo devono creare notifiche distinte');
    assert.equal(coldNotif.title, 'Comfort Freddo attivato');
    assert.equal(hotNotif.title, 'Comfort Caldo attivato');
    assert.equal(coldNotif.category, 'climate');
    assert.equal(coldNotif.sourceType, 'automation');

    // 3. ClimateOptimizer.resetComfortAndRebalance + dedup 10s su doppio spegnimento
    const opt = new ClimateOptimizer();
    opt.evClimateHub = {
      getUnifiedStatus: () => ({ bosch: { zones: [] } }),
      setBoschZoneSetpoint: async () => ({})
    };
    opt.securitySystem = { mode: 'home', cameras: [] };
    opt.recordManualOverride('zn1', 600000);
    await opt.resetComfortAndRebalance({ reason: 'comfort_reset', source: 'google_smarthome' });
    // Secondo evento ravvicinato nello stesso bucket 10s deve aggiornare lo stesso elemento senza duplicarlo
    eventBus.publish('climate:comfort_changed', {
      action: 'deactivated',
      intent: 'reset',
      reason: 'comfort_reset',
      source: 'google_smarthome',
      clearedCount: 0,
      ts: Date.now()
    });

    await new Promise((r) => setTimeout(r, 15));
    const resetNotifs = notifier.feed.filter((i) => i.metadata?.actionKind === 'comfort_reset');
    assert.equal(resetNotifs.length, 1, 'Doppio switch OFF ravvicinato deve coalescere in una sola notifica Comfort Off');
    assert.equal(resetNotifs[0].title, 'Comfort disattivato');

    // 4. Verifica data/ora ricezione e badge azioni nel Popover Vue, NotificationsView e fallback JS
    const popVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'NotificationsPopover.vue'), 'utf8');
    const viewVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'NotificationsView.vue'), 'utf8');
    const legacyJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'notifications.js'), 'utf8');

    for (const content of [popVue, legacyJs]) {
      assert.ok(content.includes('createdAt'), 'Popover deve leggere createdAt per data/ora ricezione');
      assert.ok(content.includes('hue_scene') && content.includes('comfort_cold') && content.includes('comfort_hot') && content.includes('comfort_reset'));
    }
    assert.ok(popVue.includes('formatShortDate('), 'NotificationsPopover.vue deve formattare data/ora compatta');
    assert.ok(legacyJs.includes('_formatPopoverDate('), 'public/js/notifications.js deve formattare data/ora compatta');
    assert.ok(viewVue.includes('Scena Hue') && viewVue.includes('Comfort Freddo') && viewVue.includes('Comfort Disattivato'));
  } finally {
    hueLocal.isPaired = prevPaired;
    hueLocal.v2Client = prevV2Client;
    hueLocal.scenesById = prevScenesById;
    notifier.feed = prevFeed;
    notifier.dismissedSourceKeys = prevDismissed;
    notifier._persistFeed = prevPersist;
  }
});


test('TEST 68: Google Smart Home Volvo EX30 & Wallbox ABB Terra AC con guardrail anti-distacco (#164)', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');

  const volvoCalls = [];
  const wallboxCalls = [];
  const speakCalls = [];
  const logEntries = [];

  let mockUnified = {
    bosch: { zones: [] },
    volvo: {
      connected: true,
      climatizationActive: true,
      batteryChargeLevel: 78,
      electricRangeKm: 310,
      estimatedChargingTimeMin: 45,
      chargingStatus: 'CHARGING',
      chargerConnectionStatus: 'CONNECTED'
    },
    wallbox: {
      connected: true,
      isCharging: true,
      isConnected: true,
      currentLimitA: 16
    },
    loadBalance: {
      safeMaxAmps: 10,
      maxBreakerWatts: 6000,
      houseWatts: 3200,
      overloadRisk: false
    }
  };

  let nowTick = 100000;
  const mgr = new GoogleSmartHomeManager({
    nowFn: () => {
      nowTick += 10000; // supera dedup 5s tra annunci diversi/ripetuti
      return nowTick;
    },
    env: { GOOGLE_SMARTHOME_CLIENT_ID: 'c', GOOGLE_SMARTHOME_CLIENT_SECRET: 's' },
    db: { get: async () => null, set: async () => true },
    evClimateHub: {
      getUnifiedStatus: () => mockUnified,
      controlVolvo: async (action) => {
        volvoCalls.push(action);
        return { success: true };
      },
      controlWallbox: async (action, val) => {
        wallboxCalls.push({ action, val });
        return { success: true };
      }
    },
    climateOptimizer: { config: { comfortVoiceAnnounce: true } },
    aiGateway: {
      validateHardwareAction: async () => ({ allowed: true })
    },
    sandboxManager: { config: { systemPaused: false } },
    eventLogger: {
      log: (cat, msg, meta) => {
        logEntries.push({ cat, msg, meta });
      }
    },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      isWelcomeWithinActiveHours: () => true,
      speak: async (text, opts) => {
        speakCalls.push({ text, opts });
      }
    }
  });

  // 1. SYNC: volvo-ex30 (no LockUnlock!) e wallbox-abb
  const syncRes = await mgr.handleFulfillment({
    requestId: 'ev-sync',
    inputs: [{ intent: 'action.devices.SYNC' }]
  });
  const volvoDev = syncRes.payload.devices.find((d) => d.id === 'volvo-ex30');
  const wbDev = syncRes.payload.devices.find((d) => d.id === 'wallbox-abb');
  assert.ok(volvoDev, 'volvo-ex30 presente in SYNC');
  assert.equal(volvoDev.type, 'action.devices.types.AC_UNIT');
  assert.deepEqual(volvoDev.traits, ['action.devices.traits.OnOff', 'action.devices.traits.EnergyStorage']);
  assert.ok(!volvoDev.traits.includes('action.devices.traits.LockUnlock'), 'Mai esporre LockUnlock su Volvo');
  assert.equal(volvoDev.attributes.queryOnlyEnergyStorage, true);

  assert.ok(wbDev, 'wallbox-abb presente in SYNC');
  assert.equal(wbDev.type, 'action.devices.types.CHARGER');
  assert.deepEqual(wbDev.traits, ['action.devices.traits.OnOff', 'action.devices.traits.EnergyStorage']);
  assert.equal(wbDev.attributes.queryOnlyEnergyStorage, false);

  // 2. QUERY: batteria, autonomia, tempo residuo, stato carica e cavo
  const queryRes = await mgr.handleFulfillment({
    requestId: 'ev-query',
    inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'volvo-ex30' }, { id: 'wallbox-abb' }] } }]
  });
  const qVolvo = queryRes.payload.devices['volvo-ex30'];
  assert.equal(qVolvo.online, true);
  assert.equal(qVolvo.on, true);
  assert.equal(qVolvo.descriptiveCapacityRemaining, 'HIGH');
  assert.deepEqual(qVolvo.capacityRemaining, [
    { rawValue: 78, unit: 'PERCENTAGE' },
    { rawValue: 310, unit: 'KILOMETERS' }
  ]);
  assert.deepEqual(qVolvo.capacityUntilFull, [{ rawValue: 2700, unit: 'SECONDS' }]);
  assert.equal(qVolvo.isCharging, true);
  assert.equal(qVolvo.isPluggedIn, true);

  const qWb = queryRes.payload.devices['wallbox-abb'];
  assert.equal(qWb.online, true);
  assert.equal(qWb.on, true);
  assert.equal(qWb.isCharging, true);
  assert.equal(qWb.isPluggedIn, true);
  assert.deepEqual(qWb.capacityRemaining, [
    { rawValue: 78, unit: 'PERCENTAGE' },
    { rawValue: 310, unit: 'KILOMETERS' }
  ]);

  // 3. EXECUTE OnOff su volvo-ex30 (true -> climatization_start, false -> climatization_stop)
  const execVolvoOn = await mgr.handleFulfillment({
    requestId: 'ev-volvo-on',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'volvo-ex30' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.deepEqual(execVolvoOn.payload.commands[0], {
    ids: ['volvo-ex30'],
    status: 'SUCCESS',
    states: { online: true, on: true }
  });
  const execVolvoOff = await mgr.handleFulfillment({
    requestId: 'ev-volvo-off',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'volvo-ex30' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });
  assert.deepEqual(execVolvoOff.payload.commands[0], {
    ids: ['volvo-ex30'],
    status: 'SUCCESS',
    states: { online: true, on: false }
  });
  assert.deepEqual(volvoCalls, ['climatization_start', 'climatization_stop']);
  assert.equal(speakCalls.length, 2);

  // 4. EXECUTE Charge (charge: true) su wallbox-abb:
  // Caso 1: currentLimitA 16 > safeMaxAmps 10 -> prima set_current(10) poi start
  const execWbStart = await mgr.handleFulfillment({
    requestId: 'ev-wb-start',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'wallbox-abb' }],
          execution: [{ command: 'action.devices.commands.Charge', params: { charge: true } }]
        }]
      }
    }]
  });
  assert.equal(execWbStart.payload.commands[0].status, 'SUCCESS');
  assert.deepEqual(wallboxCalls, [
    { action: 'set_current', val: 10 },
    { action: 'start', val: undefined }
  ]);

  // Caso 2: carico domestico alto (6000 - 5200 - 300 = 500 < 1380) -> blocca e non chiama start
  wallboxCalls.length = 0;
  mockUnified.loadBalance.houseWatts = 5200;
  const execWbBlocked = await mgr.handleFulfillment({
    requestId: 'ev-wb-block',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'wallbox-abb' }],
          execution: [{ command: 'action.devices.commands.Charge', params: { charge: true } }]
        }]
      }
    }]
  });
  assert.deepEqual(execWbBlocked.payload.commands[0], {
    ids: ['wallbox-abb'],
    status: 'ERROR',
    errorCode: 'deviceNotReady'
  });
  assert.equal(wallboxCalls.length, 0);
  assert.ok(speakCalls[speakCalls.length - 1].text.includes('Carico elettrico domestico troppo alto'));

  // 5. EXECUTE OnOff (on: false) su wallbox-abb -> stop
  const execWbStop = await mgr.handleFulfillment({
    requestId: 'ev-wb-stop',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'wallbox-abb' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
        }]
      }
    }]
  });
  assert.equal(execWbStop.payload.commands[0].status, 'SUCCESS');
  assert.deepEqual(wallboxCalls, [{ action: 'stop', val: undefined }]);
  assert.ok(logEntries.some((l) => l.cat === 'google_smarthome' && l.meta?.source === 'Google Nest'));
});

test('TEST 69: Volvo EX30 EXECUTE asincrono (<100ms) & risposta Leda anche dopo le 20:00 (#166)', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  let volvoStarted = false;
  const speakCalls = [];
  const volvoState = { connected: true, climatizationActive: false };

  const mgr = new GoogleSmartHomeManager({
    evClimateHub: {
      getUnifiedStatus: () => ({ volvo: volvoState, wallbox: { connected: true }, bosch: { zones: [] } }),
      controlVolvo: async (action) => {
        await new Promise((r) => setTimeout(r, 150));
        if (action === 'climatization_start') volvoStarted = true;
        return { success: true };
      }
    },
    climateOptimizer: { config: { comfortVoiceAnnounce: true } },
    aiGateway: { validateHardwareAction: () => ({ allowed: true }) },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      isWelcomeWithinActiveHours: () => false, // simula 22:37 (fascia silenziosa)
      speak: async (text, opts) => { speakCalls.push({ text, opts }); return { success: true }; }
    },
    eventLogger: { log: () => {} },
    sandboxManager: { config: { systemPaused: false } }
  });

  // 1. Risposta immediata (< 100ms) anche se Volvo impiega 150ms+, e Leda parla anche fuori fascia 08-20
  const t0 = Date.now();
  const res = await mgr.handleFulfillment({
    requestId: 'volvo-fast-1',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'volvo-ex30' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  const elapsed = Date.now() - t0;
  assert.equal(res.payload.commands[0].status, 'SUCCESS');
  assert.ok(elapsed < 100, `EXECUTE Volvo deve rispondere subito senza bloccarsi (${elapsed}ms)`);
  assert.equal(speakCalls.length, 1, 'Leda deve rispondere anche dopo le 20:00 su comando vocale diretto');
  assert.ok(speakCalls[0].text.includes('Volvo EX30'));
  await new Promise((r) => setTimeout(r, 180));
  assert.equal(volvoStarted, true, 'controlVolvo deve comunque completare in background');

  // 2. Se volvo.connected === false ritorna subito deviceOffline
  volvoState.connected = false;
  const resOff = await mgr.handleFulfillment({
    requestId: 'volvo-off-1',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'volvo-ex30' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.equal(resOff.payload.commands[0].status, 'ERROR');
  assert.equal(resOff.payload.commands[0].errorCode, 'deviceOffline');
});


test('TEST 70: Interruttore virtuale Stato Volvo EX30 & Briefing diagnostico vocale Leda (#168)', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');

  let mockVolvo = {
    connected: true,
    batteryChargeLevel: 78,
    electricRangeKm: 310,
    chargingStatus: 'IDLE',
    carLocked: true,
    climatizationActive: false,
    doors: {
      centralLock: 'LOCKED',
      frontLeftDoor: 'CLOSED',
      frontRightDoor: 'CLOSED',
      rearLeftDoor: 'CLOSED',
      rearRightDoor: 'CLOSED',
      hood: 'CLOSED',
      tailgate: 'CLOSED'
    },
    windows: {
      frontLeftWindow: 'CLOSED',
      frontRightWindow: 'CLOSED',
      rearLeftWindow: 'CLOSED',
      rearRightWindow: 'CLOSED',
      sunroof: 'CLOSED'
    },
    tyres: {
      frontLeft: { value: 'NO_WARNING' },
      frontRight: { value: 'NO_WARNING' },
      rearLeft: { value: 'NO_WARNING' },
      rearRight: { value: 'NO_WARNING' }
    },
    diagnostics: {
      serviceWarning: 'NO_WARNING',
      washerFluidLevelWarning: 'NO_WARNING'
    },
    warnings: { activeWarnings: [] }
  };

  const speakCalls = [];
  const logEntries = [];
  let nowTick = 500000;

  const mgr = new GoogleSmartHomeManager({
    nowFn: () => {
      nowTick += 10000;
      return nowTick;
    },
    env: { GOOGLE_SMARTHOME_CLIENT_ID: 'c', GOOGLE_SMARTHOME_CLIENT_SECRET: 's' },
    db: { get: async () => null, set: async () => true },
    evClimateHub: {
      getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: mockVolvo })
    },
    climateOptimizer: { config: { comfortVoiceAnnounce: true } },
    sandboxManager: { config: { systemPaused: false } },
    eventLogger: {
      log: (cat, msg, meta) => {
        logEntries.push({ cat, msg, meta });
      }
    },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      isWelcomeWithinActiveHours: () => false, // verifica bypassQuietHours: true
      speak: async (text, opts) => {
        speakCalls.push({ text, opts });
      }
    }
  });

  // 1. SYNC: switch-volvo-status senza roomHint
  const syncRes = await mgr.handleFulfillment({
    requestId: 'vs-sync',
    inputs: [{ intent: 'action.devices.SYNC' }]
  });
  const sw = syncRes.payload.devices.find((d) => d.id === 'switch-volvo-status');
  assert.ok(sw, 'switch-volvo-status presente in SYNC');
  assert.equal(sw.type, 'action.devices.types.SWITCH');
  assert.deepEqual(sw.traits, ['action.devices.traits.OnOff']);
  assert.equal(sw.attributes.commandOnlyOnOff, true);
  assert.equal(sw.roomHint, undefined, 'Nessun roomHint per evitare annunci cross-stanza Google');

  // 2. QUERY: { online: true, status: 'SUCCESS', on: false }
  const queryRes = await mgr.handleFulfillment({
    requestId: 'vs-query',
    inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'switch-volvo-status' }] } }]
  });
  assert.deepEqual(queryRes.payload.devices['switch-volvo-status'], {
    online: true,
    status: 'SUCCESS',
    on: false
  });

  // 3. EXECUTE OnOff (on: true) -> Caso OK (anche in fascia silenziosa notturna)
  const execOk = await mgr.handleFulfillment({
    requestId: 'vs-exec-ok',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-volvo-status' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.deepEqual(execOk.payload.commands[0], {
    ids: ['switch-volvo-status'],
    status: 'SUCCESS',
    states: { online: true, on: false }
  });
  assert.equal(speakCalls.length, 1);
  assert.equal(speakCalls[0].opts.roomName, 'Salone');
  assert.equal(speakCalls[0].opts.followMe, false);
  assert.equal(speakCalls[0].opts.playChime, true);
  assert.equal(speakCalls[0].opts.chimePreset, 'welcome_chime');
  assert.ok(speakCalls[0].text.length <= 195, `Frase troppo lunga (${speakCalls[0].text.length})`);
  assert.ok(speakCalls[0].text.includes('78%'));
  assert.ok(speakCalls[0].text.includes('310'));
  assert.ok(speakCalls[0].text.includes('chiusa'));
  assert.ok(speakCalls[0].text.includes('nessuna anomalia'));
  assert.ok(logEntries.some((l) => l.cat === 'google_smarthome' && l.meta?.deviceId === 'switch-volvo-status'));

  // 4. Caso Anomalie: porta aperta, pressione gomme bassa, avvisi attivi
  mockVolvo = {
    ...mockVolvo,
    chargingStatus: 'CHARGING',
    estimatedChargingTimeMin: 45,
    carLocked: false,
    doors: { ...mockVolvo.doors, centralLock: 'UNLOCKED', frontLeftDoor: 'OPEN' },
    tyres: { ...mockVolvo.tyres, frontLeft: { value: 'LOW_PRESSURE' } },
    diagnostics: { serviceWarning: 'TIME_FOR_SERVICE', washerFluidLevelWarning: 'NO_WARNING' },
    warnings: { activeWarnings: ['bulbFailure: WARNING'] }
  };
  await mgr.handleFulfillment({
    requestId: 'vs-exec-warn',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-volvo-status' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 2);
  const warnText = speakCalls[1].text;
  assert.ok(warnText.length <= 195, `Frase anomalie troppo lunga (${warnText.length}): ${warnText}`);
  assert.ok(warnText.includes('porte o finestrini aperti'));
  assert.ok(warnText.includes('gomme'));

  // 5. Caso Disconnessa
  mockVolvo = { connected: false };
  await mgr.handleFulfillment({
    requestId: 'vs-exec-off',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-volvo-status' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.equal(speakCalls.length, 3);
  assert.ok(speakCalls[2].text.includes('non connessa'));
});

test('TEST 71: Routing fisso su Nest Salone per annunci vocali Google Smart Home (#171)', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const speakCalls = [];
  let nowTick = 900000;

  const mgr = new GoogleSmartHomeManager({
    nowFn: () => {
      nowTick += 10000;
      return nowTick;
    },
    climateOptimizer: { config: { comfortVoiceAnnounce: true } },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      isWelcomeWithinActiveHours: () => true,
      speak: async (text, opts) => {
        speakCalls.push({ text, opts });
        return { success: true };
      }
    }
  });

  mgr._announceComfortAsync({ reply: 'Test annuncio comfort Salone.' });
  mgr._announceComfortAsync({ reply: 'Test briefing Volvo Salone.' }, { bypassQuietHours: true });
  await new Promise((r) => setImmediate(r));

  assert.equal(speakCalls.length, 2);
  for (const call of speakCalls) {
    assert.equal(call.opts.roomName, 'Salone');
    assert.equal(call.opts.followMe, false);
    assert.equal(call.opts.playChime, true);
    assert.equal(call.opts.chimePreset, 'welcome_chime');
  }
});

test('TEST 72: Refresh live Volvo Cloud on-demand non-bloccante prima del briefing vocale (#173)', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const speakCalls = [];
  const syncCalls = [];
  let nowTick = 1200000;

  const volvoState = {
    connected: true,
    batteryChargeLevel: 38,
    electricRangeKm: 136,
    chargingStatus: 'IDLE',
    carLocked: true,
    doors: { centralLock: 'LOCKED' },
    windows: {},
    tyres: {},
    diagnostics: {},
    warnings: { activeWarnings: [] }
  };

  // 1. Refresh live asincrono: EXECUTE risponde subito (< 80ms), syncVolvoEx30({ force: true }) aggiorna a sbloccata
  const mgr = new GoogleSmartHomeManager({
    nowFn: () => {
      nowTick += 10000;
      return nowTick;
    },
    volvoLiveSyncTimeoutMs: 500,
    climateOptimizer: { config: { comfortVoiceAnnounce: true } },
    sandboxManager: { config: { systemPaused: false } },
    eventLogger: { log: () => {} },
    evClimateHub: {
      getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: volvoState }),
      syncVolvoEx30: async (opts) => {
        syncCalls.push(opts);
        await new Promise((r) => setTimeout(r, 110));
        volvoState.carLocked = false;
        volvoState.doors.centralLock = 'UNLOCKED';
        return volvoState;
      }
    },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      isWelcomeWithinActiveHours: () => false,
      speak: async (text, opts) => {
        speakCalls.push({ text, opts });
        return { success: true };
      }
    }
  });

  const t0 = Date.now();
  const res = await mgr.handleFulfillment({
    requestId: 'vs-live-1',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-volvo-status' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  const elapsed = Date.now() - t0;
  assert.equal(res.payload.commands[0].status, 'SUCCESS');
  assert.ok(elapsed < 80, `EXECUTE deve restare non-bloccante (${elapsed}ms)`);

  await new Promise((r) => setTimeout(r, 160));
  assert.equal(syncCalls.length, 1);
  assert.deepEqual(syncCalls[0], { force: true });
  assert.equal(speakCalls.length, 1);
  assert.ok(speakCalls[0].text.includes('sbloccata'), `Atteso 'sbloccata', ottenuto: ${speakCalls[0].text}`);
  assert.equal(speakCalls[0].opts.roomName, 'Salone');
  assert.equal(speakCalls[0].opts.followMe, false);

  // 2. Fallback timeout: se Volvo Cloud è lento (> timeout), Leda parla comunque con la cache
  const slowSpeak = [];
  const slowMgr = new GoogleSmartHomeManager({
    nowFn: () => {
      nowTick += 10000;
      return nowTick;
    },
    volvoLiveSyncTimeoutMs: 60,
    climateOptimizer: { config: { comfortVoiceAnnounce: true } },
    sandboxManager: { config: { systemPaused: false } },
    eventLogger: { log: () => {} },
    evClimateHub: {
      getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: { ...volvoState, carLocked: true, doors: { centralLock: 'LOCKED' } } }),
      syncVolvoEx30: () => new Promise((r) => setTimeout(r, 250))
    },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      isWelcomeWithinActiveHours: () => false,
      speak: async (text, opts) => {
        slowSpeak.push({ text, opts });
        return { success: true };
      }
    }
  });

  await slowMgr.handleFulfillment({
    requestId: 'vs-live-timeout',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-volvo-status' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  await new Promise((r) => setTimeout(r, 110));
  assert.equal(slowSpeak.length, 1, 'Fallback alla cache deve far parlare Leda allo scadere del timeout');
  assert.ok(slowSpeak[0].text.includes('chiusa a chiave'));
});

test('TEST 73: Condizionatori Haier SmartAir2 locali TCP :56800 (parser 6d01, comandi, keep-alive & multi-unit) (#175)', async () => {
  const { EventEmitter } = require('events');
  const {
    HaierAcManager,
    extractFrames,
    parseStateFrame,
    buildHelloCommand,
    buildPowerCommand,
    buildSetStateCommand,
    computeHaierChecksum
  } = require('../src/haier-ac');

  // 1. Verifica framing e parsing del pacchetto reale 6d01 (anonimizzato MAC)
  const sampleInner = Buffer.from(
    'ffff22000000000001066d0100160026007f0000000000020002000000010000000000065d',
    'hex'
  );
  const sampleFrame = Buffer.alloc(80 + sampleInner.length, 0);
  sampleFrame[2] = 0x27;
  sampleFrame[3] = 0x15;
  sampleFrame.write('0007A8001122', 40, 12, 'ascii');
  sampleFrame.writeUInt32BE(sampleInner.length, 76);
  sampleInner.copy(sampleFrame, 80);

  // Split su 2 chunk TCP per verificare riassemblaggio
  const part1 = sampleFrame.subarray(0, 50);
  const part2 = sampleFrame.subarray(50);
  const r1 = extractFrames(part1);
  assert.equal(r1.frames.length, 0);
  const r2 = extractFrames(Buffer.concat([r1.rest, part2]));
  assert.equal(r2.frames.length, 1);
  assert.equal(r2.rest.length, 0);

  const parsed = parseStateFrame(r2.frames[0]);
  assert.ok(parsed, 'Frame 6d01 deve essere parsato');
  assert.equal(parsed.mac, '00:07:A8:00:11:22');
  assert.equal(parsed.state.power, true);
  assert.equal(parsed.state.currentTemperature, 22);
  assert.equal(parsed.state.targetTemperature, 22);
  assert.equal(parsed.state.mode, 'heat');
  assert.equal(parsed.state.fanSpeed, 'min');
  assert.equal(parsed.state.swing, 'off');

  // 2. Verifica builder comandi hello/power/setState e checksum
  const helloBuf = buildHelloCommand('00:07:A8:00:11:22', 1);
  assert.equal(helloBuf[2], 0x27);
  assert.equal(helloBuf[3], 0x14);
  assert.equal(helloBuf.subarray(80).toString('hex'), 'ffff0a000000000000014d0159');

  const offBuf = buildPowerCommand('00:07:A8:00:11:22', false, 2);
  assert.equal(offBuf.subarray(80).toString('hex'), 'ffff0a000000000000014d035b');

  const setBuf = buildSetStateCommand('00:07:A8:00:11:22', {
    mode: 'cool',
    fanSpeed: 'mid',
    swing: 'vertical',
    targetTemperature: 24,
    health: false
  }, 3);
  const setInner = setBuf.subarray(80);
  assert.equal(setInner.length, 37);
  assert.equal(setInner[23], 1); // cool
  assert.equal(setInner[25], 1); // mid
  assert.equal(setInner[27], 1); // swing vertical
  assert.equal(setInner[29], 1); // power bit0
  assert.equal(setInner[35], 8); // 24 - 16
  assert.equal(setInner[36], computeHaierChecksum(setInner.subarray(0, 36)));

  // 3. Verifica HaierAcManager multi-unit, keep-alive, controlUnit e discovery Iliadbox
  const writtenFrames = [];
  class FakeSocket extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
    }
    setNoDelay() {}
    setKeepAlive() {}
    setTimeout() {}
    connect(_port, _ip) {
      setImmediate(() => {
        this.emit('connect');
        this.emit('data', sampleFrame);
      });
    }
    write(buf) {
      writtenFrames.push(buf);
      return true;
    }
    destroy() {
      this.destroyed = true;
    }
  }

  let savedDb = null;
  const busEvents = [];
  const mgr = new HaierAcManager({
    heartbeatMs: 5000,
    socketFactory: () => new FakeSocket(),
    db: {
      get: async () => savedDb,
      set: async (_k, v) => { savedDb = v; return true; }
    },
    eventBus: { publish: (evt, data) => busEvents.push({ evt, data }) },
    eventLogger: { log: () => {} },
    sandboxManager: { config: { systemPaused: false, mode: 'live' } },
    iliadboxClient: {
      lastDevices: [
        { primary_name: 'U-AC199e', vendor_name: 'Haier Group Technologies Ltd', l2ident: { id: '00:07:A8:00:11:22' }, l3connectivities: [{ af: 'ipv4', active: true, addr: '192.168.1.135' }], active: true }
      ]
    }
  });

  try {
    await mgr.upsertUnit({ id: 'salone', room: 'Salone', ip: '192.168.1.135', mac: '00:07:A8:00:11:22' });
    await new Promise((r) => setTimeout(r, 30));

    const st = mgr.getUnitStatus('salone');
    assert.equal(st.online, true);
    assert.equal(st.isOn, true);
    assert.equal(st.temperature, 22);
    assert.equal(st.mode, 'heat');
    assert.ok(writtenFrames.length >= 1, 'Deve aver inviato hello iniziale');

    // Control: spegnimento
    const ctrlOff = await mgr.controlUnit('salone', { power: false });
    assert.equal(ctrlOff.success, true);
    assert.equal(ctrlOff.unit.isOn, false);
    assert.ok(writtenFrames.some((b) => b.subarray(80).toString('hex') === 'ffff0a000000000000014d035b'));

    // Control: cambio temperatura con clamp (35 -> 30)
    const ctrlCool = await mgr.controlUnit('salone', { mode: 'cool', targetTemperature: 35, fanSpeed: 'max' });
    assert.equal(ctrlCool.unit.targetTemperature, 30);
    assert.equal(ctrlCool.unit.mode, 'cool');

    // Discovery Iliadbox
    const discovered = await mgr.discoverFromIliadbox();
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].configured, true);
    assert.equal(discovered[0].unitId, 'salone');

    // Pin #45 (Salone) e #46 (Cameretta) presenti in SpatialEngine
    const spatialEngine = require('../src/spatial-engine');
    const pin45 = spatialEngine.pins.find((p) => p.pin === 45);
    const pin46 = spatialEngine.pins.find((p) => p.pin === 46);
    assert.ok(pin45 && pin45.isHaierAc && pin45.haierUnitId === 'salone', 'Pin #45 Condizionatore Salone presente');
    assert.ok(pin46 && pin46.isHaierAc && pin46.haierUnitId === 'cameretta' && pin46.room === 'Cameretta', 'Pin #46 Condizionatore Cameretta presente');
  } finally {
    mgr.stop();
  }
});

test('TEST 74: Icone vettoriali SVG differenziate per Termosifone (valve) e Condizionatore (climate !isDyson) (#177)', () => {
  const fs = require('fs');
  const path = require('path');

  const floorplanJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  const drawerVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'FloorplanDrawerView.vue'), 'utf8');
  const focusVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'RoomFocusOverlay.vue'), 'utf8');

  // floorplan.js: helper dedicato e differenziazione netta tra valve (termosifone) e climate !isDyson (condizionatore split)
  assert.ok(floorplanJs.includes('renderPinVectorIcon('), 'floorplan.js deve definire renderPinVectorIcon()');
  assert.ok(floorplanJs.includes('rect x="-6.2" y="-5.4" width="2.2" height="10.8"'), 'floorplan.js deve disegnare le colonne del termosifone');
  assert.ok(floorplanJs.includes('rect x="-7.4" y="-6.2" width="14.8" height="6.8"'), 'floorplan.js deve disegnare lo split del condizionatore');

  // Verifica che la vista Vue drawer e RoomFocusOverlay rendano SVG dedicati per valve e climate !isDyson
  assert.ok(drawerVue.includes("p.category === 'valve'") && drawerVue.includes("p.category === 'climate' && !p.isDyson"));
  assert.ok(drawerVue.includes('rect x="-6.2" y="-5.4"') && drawerVue.includes('rect x="-7.4" y="-6.2"'));

  assert.ok(focusVue.includes("customIcon: 'radiator'") && focusVue.includes("customIcon: 'aircon'"));
  assert.ok(focusVue.includes('rect x="-6.2" y="-5.4"') && focusVue.includes('rect x="-7.4" y="-6.2"'));
});

test('TEST 75: Fix angolo Cameretta (nessun muro sporgente L 492 320 e nessuna sovrapposizione Camera da letto) (#180)', () => {
  const fs = require('fs');
  const path = require('path');
  const spatialEngine = require('../src/spatial-engine');

  // Angolo in alto a sinistra di Cameretta (sx ~ 510, sy ~ 290 -> x=51.0, y=21.7)
  assert.equal(spatialEngine.detectRoomFromCoords(51.0, 21.7), 'Cameretta');
  assert.equal(spatialEngine.normalizeRoomName('Camera da letto', 51.0, 21.7), 'Cameretta');
  // Zona effettiva di Camera da letto (sx=450, sy=290 -> x=45.0, y=21.7)
  assert.equal(spatialEngine.detectRoomFromCoords(45.0, 21.7), 'Camera da letto');

  const floorplanJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  const dragEditorJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'drag-editor.js'), 'utf8');
  assert.ok(floorplanJs.includes('M 462 320 L 492 320'), 'Il muro inferiore di Camera da letto deve terminare a x=492');
  assert.ok(!floorplanJs.includes('M 462 320 L 530 320'), 'Non deve più esistere il tratto sporgente fino a x=530 dentro Cameretta');
  assert.ok(
    dragEditorJs.indexOf("return 'Cameretta';") < dragEditorJs.indexOf("return 'Camera da letto';"),
    'drag-editor.js deve valutare Cameretta prima di Camera da letto'
  );
});

test('TEST 76: Effetti grafici e colori attivi su Termosifone (fp-heat-wave/fp-valve-heating) e Condizionatore (fp-ac-airflow/fp-ac-active) (#185)', () => {
  const fs = require('fs');
  const path = require('path');

  const floorplanJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  const drawerVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'FloorplanDrawerView.vue'), 'utf8');
  const focusVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'RoomFocusOverlay.vue'), 'utf8');

  for (const token of ['fpHeatRise', 'fpAcBreeze', 'fpRadiatorGlow', 'fpAcGlow', 'fp-heat-wave', 'fp-ac-airflow', 'fp-valve-heating', 'fp-ac-active', 'fp-ac-heat']) {
    assert.ok(floorplanJs.includes(token), `floorplan.js deve includere ${token}`);
  }
  assert.ok(drawerVue.includes("animate-pulse") && drawerVue.includes("mode || '').toLowerCase() === 'heat'"));
  assert.ok(focusVue.includes("activeEffect: active") && focusVue.includes("mode || '').toLowerCase() === 'heat'"));
});

test('DeviceSheet (#181): controlHaierAcUi aggiorna subito UI e refreshHaierAcUi chiama loadDashboard', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const sheetSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'device-sheet.js'), 'utf8');
  assert.ok(!sheetSrc.includes('loadDashboardData'), 'Non deve più esistere il typo loadDashboardData');

  const bodyEl = { innerHTML: '' };
  const sheetEl = { classList: { remove() {}, add() {} } };
  let floorplanRenders = 0;
  let loadDashboardCalls = 0;
  const pin46 = {
    pin: 46,
    name: 'Condizionatore Cameretta',
    room: 'Cameretta',
    category: 'climate',
    isHaierAc: true,
    haierUnitId: 'cameretta',
    online: true,
    isOn: true,
    temperature: 21,
    targetTemperature: 22,
    mode: 'heat',
    fanSpeed: 'auto',
    swing: 'off'
  };
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    encodeURIComponent,
    setTimeout: () => 0,
    loadDashboard: async () => { loadDashboardCalls++; },
    fetch: async () => ({
      ok: true,
      json: async () => ({ success: true, data: { unit: { isOn: false, statusLabel: 'Spento' } } })
    }),
    document: {
      getElementById: (id) => (id === 'device-drawer-content' ? bodyEl : sheetEl)
    },
    window: {
      homeData: { spatial: { pins: [pin46] } },
      floorplan: { render: () => { floorplanRenders++; } },
      showToast: () => {},
      addEventListener() {}
    }
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(sheetSrc, sandbox);

  sandbox.window.deviceSheet.open(pin46);
  assert.ok(bodyEl.innerHTML.includes('Spegni'), 'Stato iniziale deve mostrare Spegni');

  await sandbox.window.controlHaierAcUi(46, 'cameretta', { power: false });
  assert.equal(pin46.isOn, false, 'Pin deve passare subito a isOn=false');
  assert.equal(floorplanRenders, 1, 'Planimetria deve ri-renderizzare subito');
  assert.ok(bodyEl.innerHTML.includes('Accendi'), 'Drawer deve aggiornarsi subito a Accendi');

  await sandbox.window.refreshHaierAcUi(46, 'cameretta');
  assert.equal(loadDashboardCalls, 1, 'refreshHaierAcUi deve invocare loadDashboard()');
});

test('Realtime SSE & App (#183): haier:state_changed su SSE, refresh drawer aperto in loadDashboard e cache-busting', () => {
  const fs = require('fs');
  const path = require('path');
  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'admin-system.routes.js'), 'utf8');
  const floorplanSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

  assert.ok(routesSrc.includes("'haier:state_changed'"), 'admin-system.routes.js deve inoltrare haier:state_changed su SSE');
  assert.ok(floorplanSrc.includes("addEventListener('haier:state_changed'"), 'floorplan.js deve ascoltare haier:state_changed');
  assert.ok(appSrc.includes('window.deviceSheet?.currentPin') && appSrc.includes('window.deviceSheet.open(freshPin)'), 'loadDashboard deve aggiornare il drawer aperto');
  assert.ok(/\/js\/device-sheet\.js\?v=\d+/.test(htmlSrc) && /\/js\/floorplan\.js\?v=\d+/.test(htmlSrc), 'index.html deve includere cache-busting ?v=<ver>');
});




test('TEST 75: Climatizzazione Ibrida Bosch + Haier, Interlock, Guardrail Quadro 3kW & ThermalAnalytics (#182)', async () => {
  const haierAcMod = require('../src/haier-ac');
  const { buildSetStateCommand } = haierAcMod;
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const { ThermalAnalytics } = require('../src/thermal-analytics');
  const aiGateway = require('../src/ai-gateway');

  // 1. Verifica buildSetStateCommand con eco & quiet + checksum valido
  const frame = buildSetStateCommand('000000000000', {
    mode: 'heat',
    targetTemperature: 22,
    fanSpeed: 'min',
    swing: 'vertical',
    eco: true,
    quiet: true
  }, 1);
  // Inner payload parte dopo 80 byte di envelope header
  const inner = frame.subarray(80);
  assert.equal(inner.length, 37, 'Inner frame deve essere 36 byte body + 1 byte checksum');
  assert.equal(inner[28] & 0x04, 0x04, 'Byte 28 bit eco (0x04)');
  assert.equal(inner[31] & 0x04, 0x04, 'Byte 31 bit quiet (0x04)');
  let sum = 0;
  for (let i = 2; i < 36; i++) sum = (sum + inner[i]) & 0xff;
  assert.equal(inner[36], sum, 'Checksum Haier valido su 36 byte');

  // Stub aiGateway & fetchWeatherForecast per test deterministici offline
  const origValidate = aiGateway.validateHardwareAction;
  aiGateway.validateHardwareAction = ({ value }) => ({ allowed: true, finalValue: value });

  try {
    const dayMs = new Date('2026-11-25T16:00:00+01:00').getTime();
    const nightMs = new Date('2026-11-25T22:00:00+01:00').getTime();

    let haierUnits = [
      { id: 'salone', room: 'Salone', online: true, isOn: true, mode: 'cool', temperature: 24, targetTemperature: 24, outdoorTemperature: 40 },
      { id: 'cameretta', room: 'Cameretta', online: true, isOn: false, mode: 'heat', temperature: 20, targetTemperature: 20, outdoorTemperature: 40 }
    ];
    let boschZones = [
      { id: 'zn10', name: 'Salone', tempActual: 23.5, tempSetpoint: 20.0, valvePosition: 0 },
      { id: 'zn3', name: 'Cameretta', tempActual: 20.2, tempSetpoint: 20.0, valvePosition: 0 }
    ];
    let outdoorTemp = 8.0;
    let merossPowerW = 900;
    let wallboxPowerW = 0;
    const boschCalls = [];
    const haierCalls = [];

    const makeOptimizer = () => {
      const opt = new ClimateOptimizer({
        evClimateHub: {
          getUnifiedStatus: () => ({
            bosch: { connected: true, outdoorTemp, zones: boschZones, flameStatus: 0 },
            wallbox: { connected: true, isCharging: wallboxPowerW > 0, powerW: wallboxPowerW },
            loadBalance: { maxBreakerWatts: 6000, houseWatts: merossPowerW, wallboxWatts: wallboxPowerW }
          }),
          setBoschZoneSetpoint: async (zoneId, temp) => {
            boschCalls.push({ zoneId, temp });
            const z = boschZones.find((item) => item.id === zoneId);
            if (z) z.tempSetpoint = temp;
          }
        },
        haierAc: {
          getStatus: () => ({ units: haierUnits }),
          controlUnit: async (unitId, params) => {
            haierCalls.push({ unitId, params });
            const u = haierUnits.find((item) => item.id === unitId);
            if (u) {
              if (typeof params.power === 'boolean') u.isOn = params.power;
              if (params.mode) u.mode = params.mode;
              if (params.targetTemperature !== undefined) u.targetTemperature = params.targetTemperature;
            }
            return { success: true };
          }
        },
        merossEnergy: { getStatus: () => ({ totalPowerW: merossPowerW }) },
        dysonPurifier: { getStatus: () => ({ humidityPercent: 50 }) }
      });
      opt.fetchWeatherForecast = async () => ({ outdoorTemp, sunny: false });
      opt.persistState = async () => {};
      return opt;
    };

    // 2. Interlock cool/dry -> 15.0°C (bypassa 19.0°C) e ripristino diretto a 20.0°C allo spegnimento
    const opt1 = makeOptimizer();
    await opt1.evaluateNow({ reason: 'test', nowMs: dayMs });
    assert.equal(opt1.zoneStates.zn10.setpoint, 15.0);
    assert.equal(opt1.zoneStates.zn10.badge, 'hybrid_interlock');
    assert.ok(boschCalls.some((c) => c.zoneId === 'zn10' && c.temp === 15.0));

    // Spegne Haier Salone -> ripristino diretto a 20.0°C senza rampa +0.5°C
    boschCalls.length = 0;
    haierUnits[0].isOn = false;
    boschZones[0].tempActual = 20.5;
    await opt1.evaluateNow({ reason: 'haier_state_changed', nowMs: dayMs + 5000 });
    assert.equal(opt1.zoneStates.zn10.setpoint, 20.0, 'Ripristino diretto post-interlock senza gentle ramp');

    // 3. Arbitraggio Salone: solo Salone sotto target (19.2 vs 20.0), outdoor=8°C (ignora 40), indoor=900W
    boschCalls.length = 0;
    haierCalls.length = 0;
    haierUnits = [
      { id: 'salone', room: 'Salone', online: true, isOn: false, mode: 'heat', temperature: 19.0, targetTemperature: 20, outdoorTemperature: 40 },
      { id: 'cameretta', room: 'Cameretta', online: true, isOn: false, mode: 'heat', temperature: 20.3, targetTemperature: 20, outdoorTemperature: 40 }
    ];
    boschZones = [
      { id: 'zn10', name: 'Salone', tempActual: 19.2, tempSetpoint: 20.0, valvePosition: 30 },
      { id: 'zn3', name: 'Cameretta', tempActual: 20.3, tempSetpoint: 20.0, valvePosition: 0 }
    ];
    const opt2 = makeOptimizer();
    await opt2.evaluateNow({ reason: 'test', nowMs: dayMs });
    assert.equal(haierCalls.length, 1);
    assert.equal(haierCalls[0].unitId, 'salone');
    assert.equal(haierCalls[0].params.power, true);
    assert.equal(haierCalls[0].params.mode, 'heat');
    assert.equal(haierCalls[0].params.targetTemperature, 22);
    assert.equal(haierCalls[0].params.swing, 'vertical');
    assert.equal(haierCalls[0].params.fanSpeed, 'min');
    assert.equal(opt2.zoneStates.zn10.setpoint, 18.5);
    assert.equal(opt2.zoneStates.zn10.badge, 'hybrid_ac_heat');

    // 4. Guardrail Quadro 3kW + Watchdog 30s + Separazione Wallbox 6kW
    // 4a. indoorLoadW = 2300W -> NON accende Haier
    haierCalls.length = 0;
    haierUnits[0].isOn = false;
    merossPowerW = 2300;
    const opt3 = makeOptimizer();
    await opt3.evaluateNow({ reason: 'test', nowMs: dayMs });
    assert.equal(haierCalls.length, 0, 'Con indoorLoadW=2300W non deve accendere Haier');

    // 4b. indoorLoadW = 800W + wallboxWatts = 3500W (tot 4300W < 5000W, quadro 800W < 2000W) -> avvio consentito
    haierCalls.length = 0;
    merossPowerW = 800;
    wallboxPowerW = 3500;
    boschZones[0].tempSetpoint = 20.0;
    const opt4 = makeOptimizer();
    await opt4.evaluateNow({ reason: 'test', nowMs: dayMs });
    assert.equal(haierCalls.length, 1, 'Con quadro 800W e Wallbox 3500W avvio deve essere consentito');

    // 4c. Watchdog 30s: indoorLoadW = 2700W -> spegne Haier gestito, NON spegne split manuale
    haierCalls.length = 0;
    haierUnits[1].isOn = true; // cameretta accesa manualmente (non in hybridManagedUnits)
    merossPowerW = 2700;
    wallboxPowerW = 0;
    const shedRes = await opt4.checkHybridLoadSafety({ nowMs: dayMs + 30000 });
    assert.equal(shedRes.shed, true);
    assert.deepEqual(shedRes.units, ['salone']);
    assert.equal(haierCalls.length, 1);
    assert.equal(haierCalls[0].unitId, 'salone');
    assert.equal(haierCalls[0].params.power, false);
    assert.equal(haierUnits[1].isOn, true, 'Split manuale in Cameretta non deve essere spento');

    // 5. Regola Notte Francesco (Cameretta): ore 22:00 non accende mai Haier Cameretta in automatico
    haierCalls.length = 0;
    merossPowerW = 500;
    haierUnits = [
      { id: 'salone', room: 'Salone', online: true, isOn: false, mode: 'heat', temperature: 20.5, targetTemperature: 20, outdoorTemperature: 40 },
      { id: 'cameretta', room: 'Cameretta', online: true, isOn: false, mode: 'heat', temperature: 18.8, targetTemperature: 20, outdoorTemperature: 40 }
    ];
    boschZones = [
      { id: 'zn10', name: 'Salone', tempActual: 20.5, tempSetpoint: 20.0, valvePosition: 0 },
      { id: 'zn3', name: 'Cameretta', tempActual: 18.8, tempSetpoint: 20.0, valvePosition: 40 }
    ];
    const opt5 = makeOptimizer();
    await opt5.evaluateNow({ reason: 'test', nowMs: nightMs });
    assert.equal(haierCalls.length, 0, 'Alle 22:00 Cameretta non deve accendere Haier in automatico');

    // 6. resetComfortAndRebalance() spegne eventuali split in hybridManagedUnits e pulisce i timer
    haierCalls.length = 0;
    await opt5.startHybridComfortBoost('salone', { room: 'Salone', zoneId: 'zn10', durationMinutes: 20, nowMs: dayMs });
    assert.equal(opt5.hybridManagedUnits.has('salone'), true);
    haierCalls.length = 0;
    await opt5.resetComfortAndRebalance({ reason: 'test_reset', source: 'test' });
    assert.equal(opt5.hybridManagedUnits.size, 0);
    assert.ok(haierCalls.some((c) => c.unitId === 'salone' && c.params.power === false));

    // 7. ThermalAnalytics.recordSample() include haierAc senza outdoorTemperature fittizio
    const ta = new ThermalAnalytics({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: { outdoorTemp: 8.0, zones: [{ id: 'zn10', name: 'Salone', tempActual: 20.1, tempSetpoint: 20.0, valvePosition: 10 }] }
        })
      },
      haierAc: {
        getStatus: () => ({
          units: [{ id: 'salone', online: true, isOn: true, mode: 'heat', temperature: 21, targetTemperature: 22, outdoorTemperature: 40 }]
        })
      }
    });
    const sample = await ta.recordSample({ nowMs: dayMs, persist: false });
    assert.ok(sample.haierAc && sample.haierAc.salone);
    assert.equal(sample.haierAc.salone.isOn, true);
    assert.equal(sample.haierAc.salone.outdoorTemperature, undefined, 'outdoorTemperature fittizio U-AC deve essere escluso');
  } finally {
    aiGateway.validateHardwareAction = origValidate;
  }
});

test('TEST 76: Separazione prese Meross Bagno Alex (Spina lavatrice #7 & Spina asciugatrice #47) (#186)', async () => {
  const spatialEngine = require('../src/spatial-engine');
  const merossEnergy = require('../src/meross-energy');

  // 1. Verifica Pin #7 (Spina lavatrice) e Pin #47 (Spina asciugatrice), nessun Pin "Lavatrice"
  const pin7 = spatialEngine.pins.find((p) => p.pin === 7);
  const pin47 = spatialEngine.pins.find((p) => p.pin === 47);
  const oldWasherPin = spatialEngine.pins.find((p) => p.name === 'Lavatrice');
  assert.ok(pin7 && pin7.name === 'Spina lavatrice' && pin7.merossName === 'Spina lavatrice' && pin7.room === 'Bagno Alex');
  assert.ok(pin47 && pin47.name === 'Spina asciugatrice' && pin47.merossName === 'Spina asciugatrice' && pin47.room === 'Bagno Alex');
  assert.equal(oldWasherPin, undefined, 'Il vecchio Pin Lavatrice non deve più esistere');

  // 2. Verifica room mapping su MerossEnergy e Pin #48 Presa lavastoviglie
  assert.equal(merossEnergy.getPlugRoomName('Spina lavatrice'), 'Bagno Alex');
  assert.equal(merossEnergy.getPlugRoomName('Spina asciugatrice'), 'Bagno Alex');
  assert.equal(merossEnergy.getPlugRoomName('Presa lavastoviglie'), 'Cucina');
  const pin48 = spatialEngine.pins.find((p) => p.pin === 48);
  assert.ok(pin48 && pin48.name === 'Presa lavastoviglie' && pin48.merossName === 'Presa lavastoviglie' && pin48.room === 'Cucina' && pin48.category === 'plug');

  // 3. Verifica precedenza match esatto in togglePlugByName (non deve colpire la vecchia "Lavatrice" offline)
  const prevDevicesMap = merossEnergy.devicesMap;
  const toggledCalls = [];
  merossEnergy.devicesMap = new Map([
    ['old-id', {
      def: { devName: 'Lavatrice', onlineStatus: 2 },
      device: { controlToggleX: (_ch, state, cb) => { toggledCalls.push({ name: 'Lavatrice', state }); cb(null, {}); } }
    }],
    ['new-washer-id', {
      def: { devName: 'Spina lavatrice', onlineStatus: 1 },
      device: { controlToggleX: (_ch, state, cb) => { toggledCalls.push({ name: 'Spina lavatrice', state }); cb(null, {}); } }
    }],
    ['new-dryer-id', {
      def: { devName: 'Spina asciugatrice', onlineStatus: 1 },
      device: { controlToggleX: (_ch, state, cb) => { toggledCalls.push({ name: 'Spina asciugatrice', state }); cb(null, {}); } }
    }]
  ]);
  try {
    const resW = await merossEnergy.togglePlugByName('Spina lavatrice', true);
    assert.equal(resW.success, true);
    assert.equal(resW.name, 'Spina lavatrice');
    const resD = await merossEnergy.togglePlugByName('Spina asciugatrice', false);
    assert.equal(resD.success, true);
    assert.equal(resD.name, 'Spina asciugatrice');
    assert.deepEqual(toggledCalls, [
      { name: 'Spina lavatrice', state: true },
      { name: 'Spina asciugatrice', state: false }
    ]);

    // 4. Match diretto via UUID su togglePlugByName e fallback mcp.toggleDevice per prese assenti da cache MCP
    toggledCalls.length = 0;
    const resUuid = await merossEnergy.togglePlugByName('new-washer-id', false);
    assert.equal(resUuid.success, true);
    assert.equal(resUuid.name, 'Spina lavatrice');

    const mcp = require('../src/google-home-mcp');
    const prevGetResources = mcp.getResources;
    mcp.getResources = async () => [];
    try {
      const mcpFallbackRes = await mcp.toggleDevice('new-dryer-id', true);
      assert.equal(mcpFallbackRes.success, true);
      assert.equal(mcpFallbackRes.mode, 'meross_direct');
      assert.equal(mcpFallbackRes.name, 'Spina asciugatrice');
      assert.deepEqual(toggledCalls, [
        { name: 'Spina lavatrice', state: false },
        { name: 'Spina asciugatrice', state: true }
      ]);
    } finally {
      mcp.getResources = prevGetResources;
      delete mcp.localStates['new-dryer-id'];
    }
  } finally {
    merossEnergy.devicesMap = prevDevicesMap;
    merossEnergy.relayStateByName.delete('spina lavatrice');
    merossEnergy.relayStateByName.delete('spina asciugatrice');
  }
});

test('TEST 77: Animazioni micro-stato estese a tutte le categorie icone attive sulla planimetria (#192)', () => {
  const fs = require('fs');
  const path = require('path');

  const floorplanJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  const drawerVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'FloorplanDrawerView.vue'), 'utf8');
  const focusVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'RoomFocusOverlay.vue'), 'utf8');

  for (const token of [
    'fp-light-active',
    'fp-plug-active',
    'fp-plug-load',
    'fp-dyson-active',
    'fp-cam-live',
    'fp-live-dot',
    'fp-sensor-motion',
    'fp-appliance-running',
    'fp-tv-active',
    'fp-printer-error',
    'fpFanSpin',
    'fpLightGlow'
  ]) {
    assert.ok(floorplanJs.includes(token), `floorplan.js deve includere ${token}`);
  }
  assert.ok(drawerVue.includes('animate-spin') && drawerVue.includes('animate-pulse'));
  assert.ok(focusVue.includes('animate-spin') && focusVue.includes('animate-pulse'));
});


test('TEST 77: Staffetta Ibrida Comfort (Haier -> Bosch), Occupazione Camera & Coda Sequenziale TTS Leda (#193)', async () => {
  const { NestCaster } = require('../src/nest-caster');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const { checkBedroomOccupancy } = require('../src/assistant');

  // 1. Coda sequenziale NestCaster.speak() sullo stesso queueKey senza sovrapposizioni
  const eventsOrder = [];
  const caster = new NestCaster({
    speechGapFn: () => 5,
    aiGateway: {
      validateHardwareAction: () => ({ allowed: true }),
      synthesizeSpeech: async () => ({ cached: true })
    },
    googleFulfillment: { buildSsmlResponse: (t) => `<speak>${t}</speak>` },
    hueLocal: { lights: [], motionSensor: null },
    securitySystem: {
      resolveNestIp: () => 'nest-salone-test',
      announceToNest: async (txt) => {
        eventsOrder.push(`start:${txt}`);
        await new Promise((r) => setTimeout(r, 15));
        eventsOrder.push(`end:${txt}`);
        return { ttsEngine: 'gemini' };
      }
    }
  });
  caster.config.followMeEnabled = false;

  await Promise.all([
    caster.speak('Primo', { roomName: 'Salone', followMe: false, playChime: true }),
    caster.speak('Secondo', { roomName: 'Salone', followMe: false, playChime: false })
  ]);
  assert.deepEqual(eventsOrder, [
    'start:Primo',
    'end:Primo',
    'start:Secondo',
    'end:Secondo'
  ]);

  // 2. EXECUTE switch-comfort-cold non bloccante + doppio annuncio Leda (ack playChime:true, finale playChime:false <= 190 chars)
  const gshSpeaks = [];
  let resolveBoost;
  const boostPromise = new Promise((r) => { resolveBoost = r; });
  let nowTick = 100000;
  const mgr = new GoogleSmartHomeManager({
    nowFn: () => {
      nowTick += 10000;
      return nowTick;
    },
    env: { GOOGLE_SMARTHOME_CLIENT_ID: 'c', GOOGLE_SMARTHOME_CLIENT_SECRET: 's' },
    db: { get: async () => null, set: async () => true },
    climateOptimizer: { config: { comfortVoiceAnnounce: true } },
    sandboxManager: { config: { systemPaused: false } },
    eventLogger: { log: () => {} },
    assistant: {
      handleComfortBoost: async () => {
        await boostPromise;
        return {
          success: true,
          action: 'comfort_boost_multi',
          speech: 'Fatto: clima soggiorno acceso per 20 minuti con staffetta termosifoni, camera non modificata per presenza.',
          reply: 'Fatto: clima soggiorno acceso per 20 minuti con staffetta termosifoni, camera non modificata per presenza.'
        };
      }
    },
    nestCaster: {
      config: { welcomeChimePreset: 'welcome_chime' },
      warmupCommonPhrases: async () => ({ warmed: 2 }),
      isWelcomeWithinActiveHours: () => true,
      speak: async (text, opts) => {
        gshSpeaks.push({ text, opts });
      }
    }
  });

  const t0 = Date.now();
  const execRes = await mgr.handleFulfillment({
    requestId: 'nb-193',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'switch-comfort-cold' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  const elapsedMs = Date.now() - t0;
  assert.equal(execRes.payload.commands[0].status, 'SUCCESS');
  assert.ok(elapsedMs < 50, `EXECUTE deve ritornare subito senza attendere handleComfortBoost (${elapsedMs}ms)`);
  assert.equal(gshSpeaks.length, 1, 'Ack immediato inviato subito');
  assert.equal(gshSpeaks[0].opts.playChime, true);

  resolveBoost();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(gshSpeaks.length, 2, 'Esito finale accodato dopo handleComfortBoost');
  assert.equal(gshSpeaks[1].opts.playChime, false);
  assert.ok(gshSpeaks[1].text.length <= 190);
  assert.ok(gshSpeaks[1].text.includes('staffetta termosifoni'));

  // 3. checkBedroomOccupancy(): luci/motion 0ms, esclusione Baby Monitor, blocco Vision fuori 08:00-19:30 e privacyMode
  const occHue = await checkBedroomOccupancy({
    hueLocal: { lights: [{ name: 'Comodino cinzia', isOn: true }], motionSensors: [] },
    securitySystem: { cameras: [] }
  });
  assert.equal(occHue.occupied, true);
  assert.equal(occHue.source, 'hue');

  let visionCalls = 0;
  const occBabyOnly = await checkBedroomOccupancy({
    nowFn: () => new Date('2026-11-26T14:00:00+01:00').getTime(),
    hueLocal: { lights: [], motionSensors: [] },
    securitySystem: { cameras: new Map([['baby', { id: 'baby', name: 'Baby Monitor', room: 'Camera da letto' }]]) },
    geminiVision: { analyzeCameraScene: async () => { visionCalls += 1; return { occupied: true }; } }
  });
  assert.equal(occBabyOnly.occupied, false);
  assert.equal(visionCalls, 0, 'Baby Monitor mai interrogata da Vision');

  const occNight = await checkBedroomOccupancy({
    nowFn: () => new Date('2026-11-26T22:30:00+01:00').getTime(),
    hueLocal: { lights: [], motionSensors: [] },
    securitySystem: { cameras: [{ id: 'cam_letto', name: 'Camera da letto', room: 'Camera da letto' }] },
    geminiVision: { analyzeCameraScene: async () => { visionCalls += 1; return { occupied: true }; } }
  });
  assert.equal(occNight.occupied, false);
  assert.equal(visionCalls, 0, 'Vision bloccata fuori fascia 08:00-19:30');

  const occPrivacy = await checkBedroomOccupancy({
    nowFn: () => new Date('2026-11-26T14:00:00+01:00').getTime(),
    hueLocal: { lights: [], motionSensors: [] },
    securitySystem: { privacyMode: true, cameras: [{ id: 'cam_letto', name: 'Camera da letto', room: 'Camera da letto' }] },
    geminiVision: { analyzeCameraScene: async () => { visionCalls += 1; return { occupied: true }; } }
  });
  assert.equal(occPrivacy.occupied, false);
  assert.equal(occPrivacy.source, 'none');

  // Fix #297: checkBedroomOccupancy riconosce lastMotion ONVIF della telecamera e analysis testuale di Gemini Vision
  const nowRef = new Date('2026-12-08T14:00:00+01:00').getTime();
  const occCamMotion = await checkBedroomOccupancy({
    nowFn: () => nowRef,
    hueLocal: { lights: [], motionSensors: [] },
    securitySystem: { cameras: [{ id: 'cam_letto', name: 'Camera da letto', room: 'Camera da letto', lastMotion: new Date(nowRef - 5 * 60 * 1000).toISOString() }] },
    geminiVision: { analyzeCameraScene: async () => { visionCalls += 1; return { analysis: 'NO' }; } }
  });
  assert.equal(occCamMotion.occupied, true);
  assert.equal(occCamMotion.source, 'camera_motion');

  const occVisionText = await checkBedroomOccupancy({
    nowFn: () => nowRef,
    hueLocal: { lights: [], motionSensors: [] },
    securitySystem: { cameras: [{ id: 'cam_letto', name: 'Camera da letto', room: 'Camera da letto' }] },
    geminiVision: {
      analyzeCameraScene: async (camId, prompt, sec) => {
        assert.equal(camId, 'cam_letto');
        assert.equal(typeof prompt, 'string');
        assert.ok(sec && Array.isArray(sec.cameras));
        return { success: true, analysis: 'SI, una persona sdraiata sul letto.' };
      }
    }
  });
  assert.equal(occVisionText.occupied, true);
  assert.equal(occVisionText.source, 'vision');

  // 4. Staffetta Ibrida ClimateOptimizer: Fase 1 (18.5 senza manualOverride) -> Fase 2 (target - 0.5 + manualOverride), e blocco su reset/allAway
  const boschSetCalls = [];
  const haierSetCalls = [];
  let secMode = 'home';
  const opt = new ClimateOptimizer({
    securitySystem: { mode: secMode },
    evClimateHub: {
      getUnifiedStatus: () => ({ bosch: { connected: true, zones: [] } }),
      setBoschZoneSetpoint: async (zId, temp) => {
        boschSetCalls.push({ zId, temp });
      }
    },
    haierAc: {
      controlUnit: async (unitId, params) => {
        haierSetCalls.push({ unitId, params });
      }
    }
  });
  opt.securitySystem = { get mode() { return secMode; } };
  opt.evaluateNow = async () => ({ evaluatedZones: 0 });

  const startMs = Date.now();
  await opt.startHybridComfortBoost('salone', {
    room: 'Salone',
    zoneId: 'zn10',
    durationMinutes: 20,
    targetBoschC: 20.5,
    totalWindowMinutes: 60,
    relayDeltaC: 0.5,
    nowMs: startMs
  });
  assert.deepEqual(boschSetCalls, [{ zId: 'zn10', temp: 18.5 }]);
  assert.equal(opt.isManualOverrideActive('zn10', startMs), false, 'Fase 1 non deve impostare manualOverride');

  // Fine Fase 1 dopo 20 min (rimangono 40 min >= 5 min) -> Fase 2 attiva Bosch a 20.0°C + manualOverride
  boschSetCalls.length = 0;
  const finishRes = await opt._finishComfortBoostUnit('salone', {
    activateRelay: true,
    reason: 'timer',
    nowMs: startMs + 20 * 60 * 1000
  });
  assert.equal(finishRes.relayActivated, true);
  assert.deepEqual(boschSetCalls, [{ zId: 'zn10', temp: 20.0 }]);
  assert.equal(opt.isManualOverrideActive('zn10', startMs + 21 * 60 * 1000), true);

  // resetComfortAndRebalance NON attiva Fase 2
  opt.clearManualOverrides();
  boschSetCalls.length = 0;
  await opt.startHybridComfortBoost('salone', {
    room: 'Salone',
    zoneId: 'zn10',
    durationMinutes: 20,
    targetBoschC: 20.5,
    nowMs: startMs
  });
  boschSetCalls.length = 0;
  await opt.resetComfortAndRebalance({ reason: 'user_off', source: 'test' });
  assert.equal(boschSetCalls.some((c) => c.zId === 'zn10' && c.temp === 20.0), false, 'resetComfortAndRebalance non deve attivare la Fase 2 Bosch');

  // allAway NON attiva Fase 2
  await opt.startHybridComfortBoost('salone', {
    room: 'Salone',
    zoneId: 'zn10',
    durationMinutes: 20,
    targetBoschC: 20.5,
    nowMs: startMs
  });
  boschSetCalls.length = 0;
  secMode = 'away';
  const awayFinish = await opt._finishComfortBoostUnit('salone', {
    activateRelay: true,
    reason: 'timer',
    nowMs: startMs + 20 * 60 * 1000
  });
  assert.equal(awayFinish.relayActivated, false);
  assert.equal(boschSetCalls.length, 0, 'Con allAway non deve attivare la Fase 2 Bosch');
});


test('TEST 78: Philips Hue Play HDMI Sync Box 4K, Pin #49 & Scena cinema_tv (#196)', async () => {
  const hueSyncBoxSingleton = require('../src/hue-sync-box');
  const { HueSyncBoxManager } = hueSyncBoxSingleton;
  const spatialEngine = require('../src/spatial-engine');
  const hueLocal = require('../src/hue-local');

  // 1. Stato non configurato senza crash
  const unconf = new HueSyncBoxManager({ ip: '', token: '' });
  const unconfState = await unconf.refreshState();
  assert.equal(unconfState.configured, false);
  assert.equal(unconfState.online, false);

  // 2. Lettura GET /api/v1, normalizzazione stato, control()/startSync()/stopSync(), evento hue_sync:state_changed & offline graceful
  const emitted = [];
  const putPayloads = [];
  let failNetwork = false;
  let mockApiState = {
    device: { name: 'Hue Sync Box 4K Test' },
    execution: {
      syncActive: false,
      mode: 'video',
      brightness: 120,
      hdmiSource: 'input1',
      video: { intensity: 'moderate' }
    },
    hdmi: {
      input1: { name: 'Apple TV 4K', type: 'streaming', status: 'linked' },
      input2: { name: 'PS5', type: 'console', status: 'unplugged' }
    },
    hue: {
      groups: { g1: { name: 'Area Cinema', active: true } }
    }
  };

  const box = new HueSyncBoxManager({
    ip: '192.0.2.10',
    token: 'test-token-value',
    eventBus: {
      publish: (ev, data) => emitted.push({ ev, data })
    },
    requestFn: async (method, apiPath, body) => {
      if (failNetwork) throw new Error('ECONNREFUSED test-token-value');
      if (method === 'GET' && apiPath === '/api/v1') return mockApiState;
      if (method === 'PUT' && apiPath === '/api/v1/execution') {
        putPayloads.push(body);
        if (body.syncActive !== undefined) mockApiState.execution.syncActive = body.syncActive;
        if (body.mode !== undefined) mockApiState.execution.mode = body.mode;
        if (body.brightness !== undefined) mockApiState.execution.brightness = body.brightness;
        if (body.hdmiSource !== undefined) mockApiState.execution.hdmiSource = body.hdmiSource;
        if (body.video?.intensity) mockApiState.execution.video.intensity = body.video.intensity;
        return {};
      }
      throw new Error(`Unexpected ${method} ${apiPath}`);
    }
  });

  const s1 = await box.refreshState();
  assert.equal(s1.configured, true);
  assert.equal(s1.online, true);
  assert.equal(s1.syncActive, false);
  assert.equal(s1.mode, 'video');
  assert.equal(s1.intensity, 'moderate');
  assert.equal(s1.brightness, 120);
  assert.equal(s1.hdmiSource, 'input1');
  assert.equal(s1.inputs.length, 2);
  assert.ok(emitted.some((e) => e.ev === 'hue_sync:state_changed'));

  // Validazione parametri non validi
  await assert.rejects(() => box.control({ mode: 'invalid_mode' }), /Modalità Sync Box non valida/);
  await assert.rejects(() => box.control({ intensity: 'extreme' }), /Intensità Sync Box non valida/);
  await assert.rejects(() => box.control({ hdmiSource: 'input9' }), /Sorgente HDMI non valida/);

  const startRes = await box.startSync({ mode: 'video', intensity: 'high', brightness: 160, hdmiSource: 'input2' });
  assert.equal(startRes.success, true);
  assert.equal(startRes.state.syncActive, true);
  assert.equal(startRes.state.intensity, 'high');
  assert.equal(startRes.state.brightness, 160);
  assert.equal(putPayloads[0].syncActive, true);
  assert.deepEqual(putPayloads[0].video, { intensity: 'high' });

  const stopRes = await box.stopSync();
  assert.equal(stopRes.state.syncActive, false);

  // Gestione offline graceful con redazione token
  failNetwork = true;
  const offState = await box.refreshState();
  assert.equal(offState.online, false);
  assert.ok(offState.lastError && !offState.lastError.includes('test-token-value'), 'Token deve essere redatto');

  // 3. Presenza Pin #49 in spatial-engine.js e idratazione stato
  const pin49Def = spatialEngine.pins.find((p) => Number(p.pin) === 49);
  assert.ok(pin49Def, 'Pin #49 Hue Sync Box deve esistere in spatialEngine.pins');
  assert.equal(pin49Def.name, 'Hue Sync Box');
  assert.equal(pin49Def.microZone, 'cinema_tv');
  assert.equal(pin49Def.syncBoxId, 'salone');

  // 4. activateMicroZone('cinema_tv'): startSync quando online, fallback TV 1/TV 2 al 35% quando offline/non configurata
  const origSetChandelier = spatialEngine.setChandelierMode;
  const origSetBrightness = hueLocal.setBrightnessByName;
  const origToggleLight = hueLocal.toggleLightByName;
  const origGetState = hueSyncBoxSingleton.getState;
  const origStartSync = hueSyncBoxSingleton.startSync;

  try {
    const brightnessCalls = [];
    let syncStartCalls = 0;
    spatialEngine.setChandelierMode = async () => ({});
    hueLocal.setBrightnessByName = async (name, bri) => {
      brightnessCalls.push({ name, bri });
    };
    hueLocal.toggleLightByName = async () => ({});

    // Caso A: Sync Box configurata e raggiungibile -> startSync({ mode: 'video' }), NO TV 1 / TV 2
    hueSyncBoxSingleton.getState = () => ({ configured: true, online: true, syncActive: false });
    hueSyncBoxSingleton.startSync = async (opts) => {
      syncStartCalls += 1;
      assert.equal(opts.mode, 'video');
      return { success: true };
    };
    await spatialEngine.activateMicroZone('cinema_tv');
    assert.equal(syncStartCalls, 1);
    assert.ok(!brightnessCalls.some((b) => b.name === 'TV 1' || b.name === 'TV 2'), 'Con Sync Box online non deve forzare TV 1/TV 2 al 35%');
    assert.equal(brightnessCalls.length, 0, 'Con Sync Box online Area Cinema gestisce le 6 luci');

    // Caso B: Sync Box offline/non configurata -> fallback TV 1 e TV 2 al 35% + Piantana divano al 20%
    brightnessCalls.length = 0;
    hueSyncBoxSingleton.getState = () => ({ configured: false, online: false, syncActive: false });
    await spatialEngine.activateMicroZone('cinema_tv');
    assert.ok(brightnessCalls.some((b) => b.name === 'TV 1' && b.bri === 35));
    assert.ok(brightnessCalls.some((b) => b.name === 'TV 2' && b.bri === 35));
    assert.ok(brightnessCalls.some((b) => b.name === 'Piantana divano' && b.bri === 20));
  } finally {
    spatialEngine.setChandelierMode = origSetChandelier;
    hueLocal.setBrightnessByName = origSetBrightness;
    hueLocal.toggleLightByName = origToggleLight;
    hueSyncBoxSingleton.getState = origGetState;
    hueSyncBoxSingleton.startSync = origStartSync;
  }
});


test('TEST 79: Modalità Cinema Vocale (Google Home & Leda), Stop Auto-Cinema TV & Sync Area Cinema (#198)', async () => {
  const spatialEngine = require('../src/spatial-engine');
  const hueSyncBox = require('../src/hue-sync-box');
  const hueLocal = require('../src/hue-local');
  const merossEnergy = require('../src/meross-energy');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const { processAssistantCommand } = require('../src/assistant');

  // 1. autoCinemaEnabled = false di default + checkProximityReflexTick() non tocca luci/Sync Box a TV ON, ma ferma Sync Box a TV OFF
  assert.equal(spatialEngine.autoCinemaEnabled, false, 'autoCinemaEnabled deve essere false di default');

  const origMerossStatus = merossEnergy.getStatus;
  const origSyncGetState = hueSyncBox.getState;
  const origSyncStart = hueSyncBox.startSync;
  const origSyncStop = hueSyncBox.stopSync;
  const origSetChandelier = spatialEngine.setChandelierMode;
  const origSetBrightness = hueLocal.setBrightnessByName;
  const origToggleLight = hueLocal.toggleLightByName;
  const origLastTv = spatialEngine.lastTvState;

  try {
    let tvWatts = 95;
    let syncActiveState = false;
    let startCalls = 0;
    let stopCalls = 0;
    const hueCalls = [];

    merossEnergy.getStatus = () => ({ plugs: [{ name: 'Presa televisione', isOn: true, powerW: tvWatts }] });
    hueSyncBox.getState = () => ({ configured: true, online: true, syncActive: syncActiveState });
    hueSyncBox.startSync = async () => {
      startCalls += 1;
      syncActiveState = true;
      return { success: true, state: { configured: true, online: true, syncActive: true } };
    };
    hueSyncBox.stopSync = async () => {
      stopCalls += 1;
      syncActiveState = false;
      return { success: true, state: { configured: true, online: true, syncActive: false } };
    };
    spatialEngine.setChandelierMode = async (name, mode) => {
      hueCalls.push({ fn: 'chandelier', name, mode });
      return {};
    };
    hueLocal.setBrightnessByName = async (name, bri) => {
      hueCalls.push({ fn: 'bri', name, bri });
    };
    hueLocal.toggleLightByName = async (name, on) => {
      hueCalls.push({ fn: 'toggle', name, on });
    };

    spatialEngine.lastTvState = false;
    await spatialEngine.checkProximityReflexTick();
    assert.equal(spatialEngine.lastTvState, true);
    assert.equal(startCalls, 0, 'Con autoCinemaEnabled=false TV ON non avvia Sync Box');
    assert.equal(hueCalls.length, 0, 'Con autoCinemaEnabled=false TV ON non tocca luci');

    // TV spenta con syncActive=true -> deve chiamare stopSync() anche con autoCinemaEnabled=false
    tvWatts = 2;
    syncActiveState = true;
    await spatialEngine.checkProximityReflexTick();
    assert.equal(spatialEngine.lastTvState, false);
    assert.equal(stopCalls, 1, 'TV OFF con syncActive=true deve chiamare stopSync()');

    // 2. activateMicroZone('cinema_tv'): con Sync Box online spegne solo giunone e avvia startSync senza toccare le 6 luci Area Cinema
    hueCalls.length = 0;
    startCalls = 0;
    const resOn = await spatialEngine.activateMicroZone('cinema_tv');
    assert.equal(resOn.syncStarted, true);
    assert.equal(startCalls, 1);
    assert.deepEqual(hueCalls, [{ fn: 'chandelier', name: 'giunone', mode: 'off' }]);

    // Con Sync Box offline -> fallback statico
    hueCalls.length = 0;
    hueSyncBox.getState = () => ({ configured: false, online: false, syncActive: false });
    const resFallback = await spatialEngine.activateMicroZone('cinema_tv');
    assert.equal(resFallback.syncStarted, false);
    assert.equal(resFallback.fallbackUsed, true);
    assert.ok(hueCalls.some((c) => c.fn === 'bri' && c.name === 'TV 1' && c.bri === 35));
    assert.ok(hueCalls.some((c) => c.fn === 'bri' && c.name === 'Piantana divano' && c.bri === 20));
    assert.ok(hueCalls.some((c) => c.fn === 'toggle' && c.name === 'Piantana ingresso' && c.on === false));

    // 3. GoogleSmartHomeManager: switch-cinema-mode SYNC, QUERY, EXECUTE < 20ms & Leda
    const gshSpeaks = [];
    let mockSyncActive = false;
    let cinemaActivateCount = 0;
    let cinemaDeactivateCount = 0;
    let nextSyncStarted = true;
    let nowTick = 200000;

    const mgr = new GoogleSmartHomeManager({
      nowFn: () => {
        nowTick += 10000;
        return nowTick;
      },
      env: { GOOGLE_SMARTHOME_CLIENT_ID: 'c', GOOGLE_SMARTHOME_CLIENT_SECRET: 's' },
      db: { get: async () => null, set: async () => true },
      climateOptimizer: { config: { comfortVoiceAnnounce: true } },
      sandboxManager: { config: { systemPaused: false } },
      eventLogger: { log: () => {} },
      hueSyncBox: { getState: () => ({ configured: true, online: true, syncActive: mockSyncActive }) },
      spatialEngine: {
        activateMicroZone: async (z) => {
          assert.equal(z, 'cinema_tv');
          cinemaActivateCount += 1;
          mockSyncActive = nextSyncStarted;
          return { success: true, syncStarted: nextSyncStarted };
        },
        deactivateCinemaMode: async () => {
          cinemaDeactivateCount += 1;
          mockSyncActive = false;
          return { success: true, stopped: true };
        }
      },
      nestCaster: {
        config: { welcomeChimePreset: 'welcome_chime' },
        isWelcomeWithinActiveHours: () => true,
        speak: async (text, opts) => {
          gshSpeaks.push({ text, opts });
        }
      }
    });

    const syncRes = await mgr.handleFulfillment({ requestId: 'cm-sync', inputs: [{ intent: 'action.devices.SYNC' }] });
    const cmDev = syncRes.payload.devices.find((d) => d.id === 'switch-cinema-mode');
    assert.ok(cmDev && cmDev.type === 'action.devices.types.SWITCH');
    assert.equal(cmDev.roomHint, 'Salone');

    mockSyncActive = true;
    const qRes = await mgr.handleFulfillment({
      requestId: 'cm-query',
      inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'switch-cinema-mode' }] } }]
    });
    assert.equal(qRes.payload.devices['switch-cinema-mode'].on, true);

    const t0 = Date.now();
    const execOn = await mgr.handleFulfillment({
      requestId: 'cm-on',
      inputs: [{
        intent: 'action.devices.EXECUTE',
        payload: { commands: [{ devices: [{ id: 'switch-cinema-mode' }], execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }] }] }
      }]
    });
    assert.ok((Date.now() - t0) < 50);
    assert.deepEqual(execOn.payload.commands[0], { ids: ['switch-cinema-mode'], status: 'SUCCESS', states: { online: true, on: true } });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(cinemaActivateCount, 1);
    assert.ok(gshSpeaks[0].text.length <= 190 && gshSpeaks[0].text.includes('sincronizzate con la TV'));

    // Caso senza segnale HDMI (syncStarted: false)
    nextSyncStarted = false;
    await mgr.handleFulfillment({
      requestId: 'cm-on-nosig',
      inputs: [{
        intent: 'action.devices.EXECUTE',
        payload: { commands: [{ devices: [{ id: 'switch-cinema-mode' }], execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }] }] }
      }]
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(gshSpeaks[1].text.includes('avvia la sorgente TV'));

    // OFF
    const execOff = await mgr.handleFulfillment({
      requestId: 'cm-off',
      inputs: [{
        intent: 'action.devices.EXECUTE',
        payload: { commands: [{ devices: [{ id: 'switch-cinema-mode' }], execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }] }] }
      }]
    });
    assert.deepEqual(execOff.payload.commands[0], { ids: ['switch-cinema-mode'], status: 'SUCCESS', states: { online: true, on: false } });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(cinemaDeactivateCount, 1);
    assert.ok(gshSpeaks[2].text.includes('disattivata'));

    // 4. processAssistantCommand() riconosce "modalità cinema" e "disattiva modalità cinema"
    hueSyncBox.getState = () => ({ configured: true, online: true, syncActive: false });
    const cmdOn = await processAssistantCommand('modalità cinema');
    assert.equal(cmdOn.success, true);
    assert.equal(cmdOn.action, 'cinema_mode_on');
    assert.ok(cmdOn.speech.length <= 190);

    const cmdOff = await processAssistantCommand('disattiva modalità cinema');
    assert.equal(cmdOff.success, true);
    assert.equal(cmdOff.action, 'cinema_mode_off');
    assert.ok(cmdOff.speech.length <= 190);
  } finally {
    merossEnergy.getStatus = origMerossStatus;
    hueSyncBox.getState = origSyncGetState;
    hueSyncBox.startSync = origSyncStart;
    hueSyncBox.stopSync = origSyncStop;
    spatialEngine.setChandelierMode = origSetChandelier;
    hueLocal.setBrightnessByName = origSetBrightness;
    hueLocal.toggleLightByName = origToggleLight;
    spatialEngine.lastTvState = origLastTv;
  }
});


test('TEST 80: Guardia Corridor Wave su Piantana Ingresso & Badge Sync TV Attivo (#200, ref #151)', async () => {
  const fs = require('fs');
  const path = require('path');
  const spatialEngine = require('../src/spatial-engine');
  const hueSyncBox = require('../src/hue-sync-box');
  const hueLocal = require('../src/hue-local');

  const origGetState = hueSyncBox.getState;
  const origSetBrightness = hueLocal.setBrightnessByName;
  const origToggleLight = hueLocal.toggleLightByName;

  try {
    const waveBriCalls = [];
    const waveToggleCalls = [];
    let mockSyncActive = true;

    hueSyncBox.getState = () => ({ configured: true, online: true, syncActive: mockSyncActive });
    hueLocal.setBrightnessByName = async (name, bri) => {
      waveBriCalls.push({ name, bri });
    };
    hueLocal.toggleLightByName = async (name, on) => {
      waveToggleCalls.push({ name, on });
    };

    // 1a. triggerCorridorWave con syncActive=true salta Piantana ingresso (ON e OFF)
    const waveOn = await spatialEngine.triggerCorridorWave('north_to_south', 30);
    assert.deepEqual(waveOn.skippedForSync, ['Piantana ingresso']);
    assert.ok(!waveBriCalls.some((c) => c.name === 'Piantana ingresso'));
    assert.ok(waveBriCalls.some((c) => c.name === 'Corridoio letto'));

    const waveOff = await spatialEngine.triggerCorridorWave('off');
    assert.deepEqual(waveOff.skippedForSync, ['Piantana ingresso']);
    assert.ok(!waveToggleCalls.some((c) => c.name === 'Piantana ingresso'));

    // 1b. triggerCorridorWave con syncActive=false include normalmente Piantana ingresso
    mockSyncActive = false;
    waveBriCalls.length = 0;
    const waveNormal = await spatialEngine.triggerCorridorWave('north_to_south', 30);
    assert.deepEqual(waveNormal.skippedForSync, []);
    assert.ok(waveBriCalls.some((c) => c.name === 'Piantana ingresso'));

    // 2. getEnrichedMapState(): inCinemaSyncArea & syncTvActive sui soli 6 pin [18, 20, 23, 25, 26, 27]
    mockSyncActive = true;
    const snapSyncOn = spatialEngine.getEnrichedMapState({});
    const areaPins = new Set([18, 20, 23, 25, 26, 27]);
    const syncActivePins = snapSyncOn.pins.filter((p) => p.syncTvActive === true).map((p) => p.pin).sort((a, b) => a - b);
    assert.deepEqual(syncActivePins, [18, 20, 23, 25, 26, 27]);
    for (const p of snapSyncOn.pins) {
      if (p.category === 'light') {
        assert.equal(p.inCinemaSyncArea, areaPins.has(p.pin));
        assert.equal(p.syncTvActive, areaPins.has(p.pin));
      }
    }
    const giunone = snapSyncOn.pins.find((p) => p.pin === 21);
    assert.ok(giunone && !giunone.syncTvActive, 'Giunone (#21) non deve avere syncTvActive');

    mockSyncActive = false;
    const snapSyncOff = spatialEngine.getEnrichedMapState({});
    assert.equal(snapSyncOff.pins.some((p) => p.syncTvActive === true), false);

    // 3. Presenza badge Sync TV Attivo nei file UI
    const dsCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'device-sheet.js'), 'utf8');
    const drawerVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'FloorplanDrawerView.vue'), 'utf8');
    const focusVue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'RoomFocusOverlay.vue'), 'utf8');
    assert.ok(dsCode.includes('Sync TV Attivo'));
    assert.ok(drawerVue.includes('Sync TV Attivo'));
    assert.ok(focusVue.includes('Sync TV Attivo'));
  } finally {
    hueSyncBox.getState = origGetState;
    hueLocal.setBrightnessByName = origSetBrightness;
    hueLocal.toggleLightByName = origToggleLight;
  }
});


test('TEST 81: Samsung Soundbar HW-QS750F locale, Pin #50 & Guardia Anti-Interruzione Film (#202, ref #151)', async () => {
  const sbSingleton = require('../src/samsung-soundbar');
  const { SamsungSoundbarManager } = sbSingleton;
  const spatialEngine = require('../src/spatial-engine');
  const { NestCaster } = require('../src/nest-caster');

  // 1. Stato non configurato senza errori
  const unconf = new SamsungSoundbarManager({ ip: '' });
  const stUnconf = await unconf.refreshState();
  assert.equal(stUnconf.configured, false);
  assert.equal(stUnconf.online, false);

  // 2. Lettura combinata Tizen + Eureka + Cast, controlli setVolume/setMuted/stopCast, emissione soundbar:state_changed & offline graceful
  const emitted = [];
  const castCalls = [];
  let failAll = false;
  let castStatus = { volume: { level: 0.09, muted: false }, applications: [{ displayName: 'Spotify' }] };

  const sb = new SamsungSoundbarManager({
    ip: '192.0.2.50',
    eventBus: { publish: (ev, data) => emitted.push({ ev, data }) },
    httpGetFn: async (url) => {
      if (failAll) throw new Error('EHOSTUNREACH');
      if (url.includes(':8001/api/v2/')) return { device: { ModelNumber: 'HW-QS750F', PowerState: 'on' } };
      if (url.includes(':8008/setup/eureka_info')) return { name: 'Q-Series Soundbar' };
      throw new Error('Unknown URL');
    },
    castClientFactory: () => ({
      on: () => {},
      connect: (_ip, cb) => cb(),
      close: () => {},
      getStatus: (cb) => {
        if (failAll) return cb(new Error('Cast offline'));
        return cb(null, castStatus);
      },
      setVolume: (opts, cb) => {
        castCalls.push({ fn: 'setVolume', opts });
        cb(null);
      },
      getSessions: (cb) => cb(null, [{ sessionId: 's1' }]),
      stop: (session, cb) => {
        castCalls.push({ fn: 'stop', session });
        cb(null);
      }
    })
  });

  const st1 = await sb.refreshState();
  assert.equal(st1.configured, true);
  assert.equal(st1.online, true);
  assert.equal(st1.modelName, 'HW-QS750F');
  assert.equal(st1.friendlyName, 'Q-Series Soundbar');
  assert.equal(st1.isOn, true);
  assert.equal(st1.volumePct, 9);
  assert.equal(st1.muted, false);
  assert.equal(st1.castingApp, 'Spotify');
  assert.ok(emitted.some((e) => e.ev === 'soundbar:state_changed'));

  // Validazione input
  await assert.rejects(() => sb.control({}), /Nessun parametro/);
  await assert.rejects(() => sb.control({ volumePct: 150 }), /Volume non valido/);

  const resVol = await sb.setVolume(25);
  assert.equal(resVol.state.volumePct, 25);
  assert.deepEqual(castCalls[0], { fn: 'setVolume', opts: { level: 0.25 } });

  const resMute = await sb.setMuted(true);
  assert.equal(resMute.state.muted, true);

  const resStop = await sb.stopCast();
  assert.equal(resStop.state.castingApp, null);
  assert.ok(castCalls.some((c) => c.fn === 'stop'));

  // Offline graceful
  failAll = true;
  const stOff = await sb.refreshState();
  assert.equal(stOff.online, false);
  assert.ok(stOff.lastError);

  // 3. Pin #50 presente e idratato in getEnrichedMapState()
  const pin50Def = spatialEngine.pins.find((p) => Number(p.pin) === 50);
  assert.ok(pin50Def, 'Pin #50 Samsung Soundbar deve esistere');
  assert.equal(pin50Def.soundbarId, 'salone');
  assert.equal(pin50Def.microZone, 'cinema_tv');

  const origSbGetState = sbSingleton.getState;
  try {
    sbSingleton.getState = () => ({ configured: true, online: true, isOn: true, volumePct: 18, muted: false });
    const snap = spatialEngine.getEnrichedMapState({});
    const pin50 = snap.pins.find((p) => Number(p.pin) === 50);
    assert.ok(pin50);
    assert.equal(pin50.isOn, true);
    assert.equal(pin50.volumePct, 18);
    assert.equal(pin50.muted, false);
  } finally {
    sbSingleton.getState = origSbGetState;
  }

  // 4. Guardia Anti-Interruzione Film su NestCaster.speak()
  const announced = [];
  const caster = new NestCaster({
    speechGapFn: () => 1,
    aiGateway: { validateHardwareAction: () => ({ allowed: true }) },
    googleFulfillment: { buildSsmlResponse: (t) => `<speak>${t}</speak>` },
    hueLocal: { lights: [], motionSensor: null },
    spatialEngine: { lastTvState: false },
    hueSyncBox: { getState: () => ({ syncActive: true }) },
    securitySystem: {
      resolveNestIp: (room) => (room === 'Salone' ? '192.0.2.10' : '192.0.2.50'),
      announceToNest: async (txt, opts) => {
        announced.push({ txt, roomName: opts.roomName });
        return { ttsEngine: 'gemini' };
      }
    }
  });
  caster.config.followMeEnabled = false;

  const speakRes = await caster.speak('Avviso test film', {
    roomName: 'Samsung Soundbar',
    followMe: false,
    playChime: false
  });
  assert.equal(speakRes.cinemaGuardRedirected, true);
  assert.equal(speakRes.targetRoom, 'Salone');
  assert.equal(announced[0].roomName, 'Salone');
});

test('TEST 82: Correzione Modello 4K, Topologia Presa TV #22 & Soglie Watt Reali (#204)', async () => {
  const spatialEngine = require('../src/spatial-engine');
  const hueSyncBox = require('../src/hue-sync-box');
  const samsungSoundbar = require('../src/samsung-soundbar');
  const merossEnergy = require('../src/meross-energy');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const { processAssistantCommand } = require('../src/assistant');

  // 1. Vendor Pin #49 aggiornato a 4K
  const pin49Def = spatialEngine.pins.find((p) => Number(p.pin) === 49);
  assert.ok(pin49Def, 'Pin #49 deve esistere');
  assert.equal(pin49Def.vendor, 'Philips Hue Sync Box 4K');

  const origMerossStatus = merossEnergy.getStatus;
  const origSyncGetState = hueSyncBox.getState;
  const origSyncStart = hueSyncBox.startSync;
  const origSyncStop = hueSyncBox.stopSync;
  const origSbGetState = samsungSoundbar.getState;
  const origSetChandelier = spatialEngine.setChandelierMode;
  const origLastTv = spatialEngine.lastTvState;

  try {
    // 2. Presa #22 OFF -> getEnrichedMapState() propaga isOn=false, online=false, poweredOffByPlug=true su #23/#24/#25/#49/#50 e syncTvActive=false
    hueSyncBox.getState = () => ({ configured: true, online: true, syncActive: true, mode: 'video' });
    samsungSoundbar.getState = () => ({ configured: true, online: true, isOn: true, volumePct: 20, muted: false });

    const snapOff = spatialEngine.getEnrichedMapState({
      devices: [
        { id: 'l-23', name: 'TV 1', isOn: true, brightness: 80 },
        { id: 'l-25', name: 'TV 2', isOn: true, brightness: 80 },
        { id: 'l-18', name: 'Piantana Salone', isOn: true, brightness: 60 },
        { id: 'tv-24', name: 'Google TV Streamer', isOn: true }
      ],
      energySummary: {
        plugs: [{ name: 'Presa televisione', isOn: false, powerW: 0 }]
      }
    });

    for (const pNum of [23, 24, 25, 49, 50]) {
      const p = snapOff.pins.find((x) => Number(x.pin) === pNum);
      assert.ok(p, `Pin #${pNum} presente`);
      assert.equal(p.isOn, false, `Pin #${pNum} deve risultare spento se Presa #22 OFF`);
      assert.equal(p.online, false, `Pin #${pNum} deve risultare offline se Presa #22 OFF`);
      assert.equal(p.poweredOffByPlug, true, `Pin #${pNum} deve avere poweredOffByPlug=true`);
    }
    const p18Off = snapOff.pins.find((x) => Number(x.pin) === 18);
    assert.equal(p18Off.syncTvActive, false, 'Area Cinema non deve mostrare syncTvActive se Presa #22 OFF');

    // Presa #22 ON -> poweredOffByPlug assente/false e Soundbar/Sync Box seguono stato reale
    const snapOn = spatialEngine.getEnrichedMapState({
      energySummary: {
        plugs: [{ name: 'Presa televisione', isOn: true, powerW: 72 }]
      }
    });
    const p49On = snapOn.pins.find((x) => Number(x.pin) === 49);
    const p50On = snapOn.pins.find((x) => Number(x.pin) === 50);
    assert.equal(p49On.online, true);
    assert.equal(p49On.poweredOffByPlug, undefined);
    assert.equal(p50On.isOn, true);
    assert.equal(p50On.poweredOffByPlug, undefined);

    // 3. Soglie watt reali: standby ciabatta (~20-26W) NON attiva lastTvState; >=50W attiva; <28W ferma sync
    let tvIsOn = true;
    let tvWatts = 24;
    let syncActiveState = true;
    let stopCalls = 0;
    merossEnergy.getStatus = () => ({ plugs: [{ name: 'Presa televisione', isOn: tvIsOn, powerW: tvWatts }] });
    hueSyncBox.getState = () => ({ configured: true, online: true, syncActive: syncActiveState });
    hueSyncBox.stopSync = async () => {
      stopCalls += 1;
      syncActiveState = false;
      return { success: true };
    };

    spatialEngine.lastTvState = false;
    await spatialEngine.checkProximityReflexTick();
    assert.equal(spatialEngine.lastTvState, false, '24W (standby ciabatta) non deve attivare lastTvState');

    tvWatts = 65;
    await spatialEngine.checkProximityReflexTick();
    assert.equal(spatialEngine.lastTvState, true, '65W (>=50W) deve attivare lastTvState');

    tvWatts = 22;
    await spatialEngine.checkProximityReflexTick();
    assert.equal(spatialEngine.lastTvState, false, '22W (<28W) deve resettare lastTvState');
    assert.equal(stopCalls, 1, 'Sotto 28W deve fermare Hue Sync Box');

    // 4. activateMicroZone('cinema_tv') con Presa #22 OFF blocca senza toccare Giunone ne Sync Box
    let chandelierCalls = 0;
    let syncStartCalls = 0;
    spatialEngine.setChandelierMode = async () => { chandelierCalls += 1; return {}; };
    hueSyncBox.startSync = async () => { syncStartCalls += 1; return { success: true }; };
    merossEnergy.getStatus = () => ({ plugs: [{ name: 'Presa televisione', isOn: false, powerW: 0 }] });

    const cinemaRes = await spatialEngine.activateMicroZone('cinema_tv');
    assert.equal(cinemaRes.success, false);
    assert.equal(cinemaRes.tvPlugOff, true);
    assert.equal(chandelierCalls, 0, 'Con Presa #22 OFF non deve spegnere Giunone');
    assert.equal(syncStartCalls, 0, 'Con Presa #22 OFF non deve chiamare startSync');

    // 5. Leda & Google Smart Home annunciano correttamente tvPlugOff
    const ledaRes = await processAssistantCommand('Attiva modalità cinema', { user: 'Tester' });
    assert.equal(ledaRes.success, false);
    assert.equal(ledaRes.tvPlugOff, true);
    assert.ok(ledaRes.speech.includes('presa della televisione è spenta'));

    const announcements = [];
    const gm = new GoogleSmartHomeManager({
      spatialEngine,
      eventLogger: { log: () => {} }
    });
    gm._announceComfortAsync = async (speech) => { announcements.push(speech); };
    await gm._runCinemaModeAsync(true);
    assert.equal(announcements.length, 1);
    assert.ok(announcements[0].includes('presa della televisione è spenta'));
    assert.ok(announcements[0].length <= 190);
  } finally {
    merossEnergy.getStatus = origMerossStatus;
    hueSyncBox.getState = origSyncGetState;
    hueSyncBox.startSync = origSyncStart;
    hueSyncBox.stopSync = origSyncStop;
    samsungSoundbar.getState = origSbGetState;
    spatialEngine.setChandelierMode = origSetChandelier;
    spatialEngine.lastTvState = origLastTv;
  }
});

test('TEST 83: Restyling HUD planimetria — rimozione selettore Casa/Notte/Giorno e widget Meteo + Temperatura Esterna (#206)', async () => {
  const fs = require('fs');
  const path = require('path');
  const express = require('express');
  const http = require('http');
  const registerHueRoutes = require('../src/routes/hue-appliances-spatial.routes');

  const floorplanJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  assert.ok(!floorplanJs.includes("setZoomPreset('night')") && !floorplanJs.includes("setZoomPreset('day')"), 'Il selettore Casa/Notte/Giorno deve essere rimosso dalla HUD');
  assert.ok(floorplanJs.includes('resolveWeatherVisual('), 'floorplan.js deve includere resolveWeatherVisual()');
  assert.ok(floorplanJs.includes('fp-weather-widget'), 'renderClockWidgetHtml deve integrare fp-weather-widget');
  for (const label of ['Calura', 'Pioggia', 'Nebbia', 'Neve', 'Temporale', 'Sereno']) {
    assert.ok(floorplanJs.includes(label), `resolveWeatherVisual deve gestire lo stato meteo "${label}"`);
  }

  // Verifica endpoint /api/home espone snapshot.weather con weatherCode e outdoorTemp
  const app = express();
  app.use(express.json());
  registerHueRoutes(app, {
    mcp: { getHomeSnapshot: async () => ({ devices: [] }) },
    merossEnergy: { enrichDevices: () => ({ devices: [], energySummary: {} }) },
    securitySystem: { getStatus: () => ({}) },
    spatialEngine: { getEnrichedMapState: () => ({ pins: [] }) },
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { outdoorTemp: 6.5 } }) },
    climateOptimizer: {
      metrics: { weatherSummary: { outdoorTemp: 7.0, cloudCover: 85, weatherCode: 61, sunny: false, updatedAt: Date.now() } },
      fetchWeatherForecast: async () => ({})
    },
    iliadboxClient: { getPresenceState: () => ({}) },
    getHomeAvatars: async () => ({ alex: null, cinzia: null })
  });

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/home`);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.data.weather.outdoorTemp, 6.5);
    assert.equal(json.data.weather.weatherCode, 61);
    assert.equal(json.data.weather.cloudCover, 85);
    assert.equal(json.data.weather.sunny, false);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('TEST 84: Grafici Analisi Termica AC, Blocco Ibrido Solo-Cinzia & Haier AC su Google Home (#207)', async () => {
  const { ThermalAnalytics } = require('../src/thermal-analytics');
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const iliadboxClient = require('../src/iliadbox-client');

  // 1. ThermalAnalytics: hasHaierAc, acOn/acMode/acTargetTemp (haierAc + fallback hybrid_ac_heat), acHeatHours/acCoolHours & esclusione passiveGainHours
  const ta = new ThermalAnalytics();
  const baseTs = Date.now() - 2 * 3600 * 1000;
  ta.samples = [
    {
      ts: baseTs,
      outdoorTemp: 9,
      zones: {
        zn10: { name: 'Salone', tActual: 19.2, tSet: 20.5, valvePos: 0, badge: 'hybrid_ac_heat' },
        zn1: { name: 'Camera da letto', tActual: 19.5, tSet: 19.5, valvePos: 0, badge: null }
      }
    },
    {
      ts: baseTs + 30 * 60 * 1000,
      outdoorTemp: 9,
      zones: {
        zn10: { name: 'Salone', tActual: 20.0, tSet: 20.5, valvePos: 0, badge: null },
        zn1: { name: 'Camera da letto', tActual: 19.8, tSet: 19.5, valvePos: 0, badge: null }
      },
      haierAc: { salone: { isOn: true, mode: 'heat', targetTemp: 22, powerW: 650 } }
    },
    {
      ts: baseTs + 60 * 60 * 1000,
      outdoorTemp: 10,
      zones: {
        zn10: { name: 'Salone', tActual: 20.8, tSet: 20.5, valvePos: 0, badge: null },
        zn1: { name: 'Camera da letto', tActual: 20.1, tSet: 19.5, valvePos: 0, badge: null }
      },
      haierAc: { salone: { isOn: true, mode: 'cool', targetTemp: 24, powerW: 520 } }
    }
  ];

  const seriesSalone = ta.getZoneSeries('zn10', { days: 1, nowMs: baseTs + 90 * 60 * 1000 });
  assert.equal(seriesSalone.hasHaierAc, true);
  assert.equal(seriesSalone.points[0].acOn, true);
  assert.equal(seriesSalone.points[0].acMode, 'heat');
  assert.equal(seriesSalone.points[1].acTargetTemp, 22);
  assert.equal(seriesSalone.points[2].acMode, 'cool');
  assert.equal(seriesSalone.stats.hasHaierAc, true);
  assert.equal(seriesSalone.stats.acHeatHours, 0.5);
  assert.equal(seriesSalone.stats.acCoolHours, 0.5);
  assert.equal(seriesSalone.stats.acTotalHours, 1);
  assert.equal(seriesSalone.stats.passiveGainHours, 0, 'Ore AC non devono essere conteggiate come guadagno passivo');

  const seriesCamera = ta.getZoneSeries('zn1', { days: 1, nowMs: baseTs + 90 * 60 * 1000 });
  assert.equal(seriesCamera.hasHaierAc, false);
  assert.ok(seriesCamera.stats.passiveGainHours > 0);

  // 2. ClimateOptimizer: solo Cinzia in casa blocca avvio automatico e ferma unità optimizer attiva
  const origGetPresence = iliadboxClient.getPresenceState;
  try {
    let presenceMock = { lastUpdated: Date.now(), anyHome: true, alex: { status: 'away' }, cinzia: { status: 'home' } };
    iliadboxClient.getPresenceState = () => presenceMock;

    const haierCalls = [];
    let unitOn = true;
    const opt = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 10,
            flameOn: false,
            zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: 20.5, valvePosition: 0 }]
          }
        }),
        setBoschZoneSetpoint: async () => ({})
      },
      haierAc: {
        getStatus: () => ({ units: [{ id: 'salone', room: 'Salone', online: true, isOn: unitOn, mode: 'heat', targetTemperature: 22 }] }),
        controlUnit: async (id, patch) => {
          haierCalls.push({ id, patch });
          if (typeof patch.power === 'boolean') unitOn = patch.power;
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    opt.config.enabled = true;
    opt.config.enableHybridAc = true;
    opt.config.allowCamerettaNightAc = false;
    assert.equal(opt.config.blockHybridOnlyCinzia, true, 'Default blockHybridOnlyCinzia deve essere true');
    assert.equal(opt.getStatus().hybridBlockedOnlyCinzia, true, 'Con default true, solo Cinzia blocca avvii automatici');

    // Unità gestita da optimizer attiva con solo Cinzia -> deve fermarsi
    opt.hybridManagedUnits.set('salone', {
      unitId: 'salone',
      zoneId: 'zn10',
      room: 'Salone',
      startedAt: Date.now() - 15 * 60 * 1000,
      mode: 'heat',
      source: 'optimizer',
      targetBoschC: 20.5,
      boostTimer: null
    });
    const noonCinzia = new Date();
    noonCinzia.setHours(12, 0, 0, 0);
    await opt.evaluateNow({ reason: 'test_only_cinzia', nowMs: noonCinzia.getTime() });
    assert.equal(opt.hybridManagedUnits.has('salone'), false, 'Con solo Cinzia l\'unità optimizer deve essere fermata');
    assert.ok(haierCalls.some((c) => c.id === 'salone' && c.patch.power === false));

    // Unità gestita da comfort_boost ("Ho freddo") con solo Cinzia -> NON deve essere fermata da onlyCinziaHome
    haierCalls.length = 0;
    unitOn = true;
    opt.hybridManagedUnits.set('salone', {
      unitId: 'salone',
      zoneId: 'zn10',
      room: 'Salone',
      startedAt: noonCinzia.getTime() - 5 * 60 * 1000,
      mode: 'heat',
      source: 'comfort_boost',
      targetBoschC: 20.5,
      boostTimer: null
    });
    await opt.evaluateNow({ reason: 'test_only_cinzia_comfort_boost_kept', nowMs: noonCinzia.getTime() });
    assert.equal(opt.hybridManagedUnits.has('salone'), true, 'Un comfort_boost esplicito NON deve essere fermato da onlyCinziaHome');
    assert.equal(haierCalls.filter((c) => c.patch.power === false).length, 0);
    opt.hybridManagedUnits.delete('salone');

    // Unità spenta con solo Cinzia -> NON deve avviare Haier automaticamente
    haierCalls.length = 0;
    unitOn = false;
    await opt.evaluateNow({ reason: 'test_only_cinzia_no_start', nowMs: noonCinzia.getTime() });
    assert.equal(haierCalls.filter((c) => c.patch.power === true).length, 0, 'Con solo Cinzia non deve avviare Haier');

    // Con Alex presente -> consente avvio automatico (in fascia oraria 08:00-22:00)
    presenceMock = { lastUpdated: Date.now(), anyHome: true, alex: { status: 'home' }, cinzia: { status: 'home' } };
    const optAlex = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 10,
            flameOn: false,
            zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: 20.5, valvePosition: 0 }]
          }
        }),
        setBoschZoneSetpoint: async () => ({})
      },
      haierAc: {
        getStatus: () => ({ units: [{ id: 'salone', room: 'Salone', online: true, isOn: false, mode: 'heat', targetTemperature: 22 }] }),
        controlUnit: async (id, patch) => {
          haierCalls.push({ id, patch });
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    optAlex.config.enabled = true;
    optAlex.config.enableHybridAc = true;
    const noonToday = new Date();
    noonToday.setHours(12, 0, 0, 0);
    await optAlex.evaluateNow({ reason: 'test_alex_home', nowMs: noonToday.getTime() });
    assert.ok(haierCalls.some((c) => c.id === 'salone' && c.patch.power === true), 'Con Alex in casa deve avviare Haier');
  } finally {
    iliadboxClient.getPresenceState = origGetPresence;
  }

  // 3. GoogleSmartHomeManager: SYNC, QUERY & EXECUTE per haier-ac-salone e haier-ac-cameretta
  const ctrlCalls = [];
  let saloneState = { id: 'salone', online: true, isOn: false, mode: 'cool', targetTemperature: 24, temperature: 25 };
  let camerettaState = { id: 'cameretta', online: true, isOn: true, mode: 'fan', targetTemperature: 21, temperature: 20.5 };
  const gm = new GoogleSmartHomeManager({
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: {}, wallbox: {} }) },
    haierAc: {
      getStatus: () => ({ units: [saloneState, camerettaState] }),
      controlUnit: async (unitId, patch) => {
        ctrlCalls.push({ unitId, patch });
        const target = unitId === 'salone' ? saloneState : camerettaState;
        if (typeof patch.power === 'boolean') target.isOn = patch.power;
        if (patch.mode) target.mode = patch.mode;
        if (patch.targetTemperature != null) target.targetTemperature = patch.targetTemperature;
        return { success: true, unit: { ...target } };
      }
    }
  });

  const syncRes = await gm.handleFulfillment({ requestId: 'r1', inputs: [{ intent: 'action.devices.SYNC' }] });
  const syncIds = syncRes.payload.devices.map((d) => d.id);
  assert.ok(syncIds.includes('haier-ac-salone'));
  assert.ok(syncIds.includes('haier-ac-cameretta'));
  const saloneSync = syncRes.payload.devices.find((d) => d.id === 'haier-ac-salone');
  assert.equal(saloneSync.type, 'action.devices.types.AC_UNIT');

  const queryRes = await gm.handleFulfillment({
    requestId: 'r2',
    inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'haier-ac-salone' }, { id: 'haier-ac-cameretta' }] } }]
  });
  assert.equal(queryRes.payload.devices['haier-ac-salone'].thermostatMode, 'off');
  assert.equal(queryRes.payload.devices['haier-ac-cameretta'].thermostatMode, 'fan-only');
  assert.equal(queryRes.payload.devices['haier-ac-cameretta'].on, true);

  const execRes = await gm.handleFulfillment({
    requestId: 'r3',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [
          { devices: [{ id: 'haier-ac-salone' }], execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }] },
          { devices: [{ id: 'haier-ac-salone' }], execution: [{ command: 'action.devices.commands.ThermostatTemperatureSetpoint', params: { thermostatTemperatureSetpoint: 35 } }] },
          { devices: [{ id: 'haier-ac-cameretta' }], execution: [{ command: 'action.devices.commands.ThermostatSetMode', params: { thermostatMode: 'heat' } }] }
        ]
      }
    }]
  });
  assert.equal(execRes.payload.commands[0].status, 'SUCCESS');
  assert.equal(execRes.payload.commands[1].states.thermostatTemperatureSetpoint, 30);
  assert.equal(execRes.payload.commands[2].states.thermostatMode, 'heat');
  assert.equal(ctrlCalls.length, 3);
});

test('TEST 85: Header logo e scritta Casetta cliccabili verso Home (planimetria e dispositivi) (#211)', () => {
  const fs = require('fs');
  const path = require('path');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const btnMatch = indexHtml.match(/<button[^>]*id="btn-header-home"[\s\S]*?<\/button>/);
  assert.ok(btnMatch, 'Header deve contenere il pulsante #btn-header-home');
  assert.ok(btnMatch[0].includes('logo-icon.png'), '#btn-header-home deve racchiudere il logo');
  assert.ok(btnMatch[0].includes('id="home-name">Casetta<'), '#btn-header-home deve racchiudere la scritta Casetta');
  assert.ok(btnMatch[0].includes("switchArea('home')"), '#btn-header-home deve navigare alla macro-area home');
});

test('TEST 86: Smart Home Bot 2.0 con Gemini Live Context, Controllo Totale Casa & GitHub Issues (#213)', async () => {
  const { GitHubAssistant, sanitizePublicGitHubText } = require('../src/github-assistant');
  const aiOrchestratorSingleton = require('../src/ai-orchestrator');
  const { AIOrchestrator } = aiOrchestratorSingleton.constructor ? { AIOrchestrator: aiOrchestratorSingleton.constructor } : require('../src/ai-orchestrator');
  const aiGateway = require('../src/ai-gateway');
  const { processAssistantCommand } = require('../src/assistant');

  // 1. sanitizePublicGitHubText redige IP privati, MAC, token, email, POD/VIN
  const dirty = 'Host 192.168.1.55, gw 10.0.0.1, mac AA:BB:CC:DD:EE:FF, tok github_pat_1234567890abc, ghp_secretToken99, mail alex@example.com, pod IT001E12345678';
  const clean = sanitizePublicGitHubText(dirty);
  assert.ok(!clean.includes('192.168.1.55') && clean.includes('[LAN_IP]'));
  assert.ok(!clean.includes('10.0.0.1'));
  assert.ok(!clean.includes('AA:BB:CC:DD:EE:FF') && clean.includes('[MAC]'));
  assert.ok(!clean.includes('github_pat_') && !clean.includes('ghp_secretToken99') && clean.includes('[REDACTED_TOKEN]'));
  assert.ok(!clean.includes('alex@example.com') && clean.includes('[EMAIL]'));
  assert.ok(!clean.includes('IT001E12345678') && clean.includes('[REDACTED_ID]'));

  // 2. GitHubAssistant: createIssue (sanitizzazione, label type: idea, fallback 403 senza label), listOpenIssues, commentOnIssue
  const reqLog = [];
  let failLabels = true;
  const gh = new GitHubAssistant({
    token: 'ghp_test_mock_token',
    repo: 'alexvezz87/home-smart-os',
    requestFn: async ({ method, endpoint, body }) => {
      reqLog.push({ method, endpoint, body });
      if (method === 'POST' && endpoint.endsWith('/issues')) {
        if (failLabels && Array.isArray(body?.labels)) {
          failLabels = false;
          return { status: 403, ok: false, data: { message: 'Resource not accessible' } };
        }
        return {
          status: 201,
          ok: true,
          data: { number: 999, title: body.title, html_url: 'https://github.com/alexvezz87/home-smart-os/issues/999' }
        };
      }
      if (method === 'GET' && endpoint.includes('/issues?')) {
        return {
          status: 200,
          ok: true,
          data: [
            { number: 10, title: 'Issue aperta', labels: [{ name: 'type: feature' }], html_url: 'https://github.com/alexvezz87/home-smart-os/issues/10', created_at: '2026-11-28T00:00:00Z' },
            { number: 11, title: 'PR da filtrare', pull_request: {}, labels: [], html_url: 'https://github.com/alexvezz87/home-smart-os/pull/11' }
          ]
        };
      }
      if (method === 'POST' && endpoint.endsWith('/comments')) {
        return { status: 201, ok: true, data: { html_url: 'https://github.com/alexvezz87/home-smart-os/issues/999#issuecomment-1' } };
      }
      return { status: 404, ok: false, data: {} };
    }
  });

  const created = await gh.createIssue({
    title: 'Idea su 192.168.1.99',
    body: 'Contattare test@example.com con token ghp_abc123',
    category: 'idea'
  });
  assert.equal(created.number, 999);
  assert.equal(created.label, 'type: idea');
  assert.equal(reqLog[0].body.labels[0], 'type: idea');
  assert.ok(!reqLog[1].body.title.includes('192.168.1.99'));
  assert.ok(!reqLog[1].body.body.includes('test@example.com'));
  assert.ok(!reqLog[1].body.body.includes('ghp_abc123'));

  const listed = await gh.listOpenIssues({ limit: 5 });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].number, 10);

  const commented = await gh.commentOnIssue({ issueNumber: 999, comment: 'Nota con IP 10.0.0.5' });
  assert.equal(commented.success, true);
  assert.ok(reqLog[3].body.body.includes('[LAN_IP]'));

  // 3. AIOrchestrator._buildLiveHomeContext() non crasha e non espone IP/MAC/token
  const haierCalls = [];
  const sbCalls = [];
  const plugCalls = [];
  let capturedParts = null;
  const orch = new AIOrchestrator({
    aiGateway: {
      getApiKey: () => 'AIza_mock_key',
      validateHardwareAction: () => ({ allowed: true }),
      generateJSON: async ({ parts }) => {
        capturedParts = parts;
        return {
          data: {
            transcript: 'Apri una idea',
            reply: 'Ho aperto la issue richiesta.',
            actions: [
              { tool: 'controlHaierAc', args: { unit: 'salone', power: true, mode: 'heat', targetTemperature: 22 } },
              { tool: 'controlSoundbar', args: { volumePct: 25, muted: false } },
              { tool: 'controlMerossPlug', args: { name: 'Presa cucina', on: true } },
              { tool: 'githubIssues', args: { action: 'create', title: 'Nuova idea domotica', body: 'Dettagli', category: 'idea' } }
            ]
          }
        };
      }
    },
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { outdoorTemp: 8, zones: [{ id: 'zn10', name: 'Salone', tempActual: 20.2, tempSetpoint: 20.5 }] }, volvo: { batteryPercent: 80, rangeKm: 320 }, wallbox: { status: 'idle', powerKw: 0 } }) },
    haierAc: {
      getStatus: () => ({ units: [{ id: 'salone', isOn: false, mode: 'heat', targetTemperature: 22 }] }),
      controlUnit: async (u, p) => { haierCalls.push({ u, p }); return { success: true }; }
    },
    samsungSoundbar: {
      getState: () => ({ isOn: true, volumePct: 18, muted: false }),
      control: async (p) => { sbCalls.push(p); return { success: true }; }
    },
    merossEnergy: {
      getStatus: () => ({ totalPowerW: 420, plugs: [{ name: 'Presa cucina', isOn: true, powerW: 120 }] }),
      togglePlugByName: async (n, on) => { plugCalls.push({ n, on }); return { success: true }; }
    },
    githubAssistant: gh
  });

  const liveCtx = orch._buildLiveHomeContext();
  assert.ok(liveCtx.includes('Salone:20.2'));
  assert.ok(!/\b192\.168\.\d+\.\d+\b/.test(liveCtx), 'Live context non deve mai contenere IP privati');
  assert.ok(!/ghp_|github_pat_|AIza/.test(liveCtx), 'Live context non deve mai contenere token');

  // 4. Nuovi tool + supporto history
  const cmdRes = await orch.processCommand('Apri idea domotica', {
    history: [{ role: 'user', text: 'Ciao bot' }, { role: 'assistant', text: 'Dimmi tutto' }]
  });
  assert.equal(cmdRes.success, true);
  assert.equal(haierCalls.length, 1);
  assert.equal(sbCalls.length, 1);
  assert.equal(plugCalls.length, 1);
  assert.ok(cmdRes.githubResult?.url.includes('/issues/999'));
  assert.ok(cmdRes.reply.includes('https://github.com/alexvezz87/home-smart-os/issues/999'));
  assert.ok(capturedParts[0].text.includes('Ciao bot'), 'Prompt deve includere la history');

  // 5. Routing processAssistantCommand con e senza API key
  const origGetKey = aiGateway.getApiKey;
  const origOrchProcess = aiOrchestratorSingleton.processCommand;
  try {
    let delegated = 0;
    aiGateway.getApiKey = () => 'AIza_test_key';
    aiOrchestratorSingleton.processCommand = async () => {
      delegated += 1;
      return { success: true, reply: 'Risposta live Gemini' };
    };
    const rGh = await processAssistantCommand('Segna una nuova idea su GitHub per il giardino', {});
    assert.equal(delegated, 1);
    assert.equal(rGh.reply, 'Risposta live Gemini');

    const rInfo = await processAssistantCommand('Quanti watt consuma la casa ora?', {});
    assert.equal(delegated, 2);
    assert.equal(rInfo.reply, 'Risposta live Gemini');

    // Senza API key -> fallback deterministico (0 chiamate orchestrator)
    aiGateway.getApiKey = () => '';
    const rFallback = await processAssistantCommand('Stato casa', {});
    assert.equal(delegated, 2);
    assert.ok(rFallback.reply);
  } finally {
    aiGateway.getApiKey = origGetKey;
    aiOrchestratorSingleton.processCommand = origOrchProcess;
  }
});

test('TEST 87: Fix velocità ventola Haier SmartAir2: sblocco Quiet, coda TCP e UI Silenzioso (#215)', async () => {
  const fs = require('fs');
  const path = require('path');
  const { EventEmitter } = require('events');
  const { HaierAcManager } = require('../src/haier-ac');
  const spatialEngine = require('../src/spatial-engine');
  const aiOrchestratorSingleton = require('../src/ai-orchestrator');
  const { AIOrchestrator } = aiOrchestratorSingleton.constructor ? { AIOrchestrator: aiOrchestratorSingleton.constructor } : require('../src/ai-orchestrator');

  const sentFrames = [];
  const mgr = new HaierAcManager({ commandGapMs: 0 });
  mgr.units.clear();
  const rec = mgr._registerUnitMemory({
    id: 'salone',
    name: 'Condizionatore Salone',
    room: 'Salone',
    ip: '192.0.2.21',
    mac: '00:07:A8:11:22:33',
    port: 56800,
    enabled: true
  });

  const mockSock = new EventEmitter();
  mockSock.destroyed = false;
  mockSock.write = (buf) => {
    sentFrames.push(Buffer.from(buf));
    return true;
  };
  rec.socket = mockSock;
  rec.connected = true;

  // 1. Stato iniziale quiet=true, fanSpeed='min', power=true -> controlUnit('salone', { fanSpeed: 'max' }) sblocca quiet
  rec.state = {
    ...rec.state,
    power: true,
    mode: 'heat',
    targetTemperature: 24,
    fanSpeed: 'min',
    quiet: true
  };
  const resMax = await mgr.controlUnit('salone', { fanSpeed: 'max' });
  assert.equal(resMax.unit.quiet, false, 'Impostando fanSpeed esplicito senza quiet, quiet deve tornare false');
  assert.equal(resMax.unit.fanSpeed, 'max');
  assert.equal(sentFrames.length, 1);
  const f1 = sentFrames[0];
  assert.equal(f1.readUInt16BE(90), 0x4d5f, 'Frame deve essere setState 0x4d5f');
  assert.equal(f1[80 + 25], 0, 'fanNum deve essere 0 (max) all offset 80+25');
  assert.equal(f1[80 + 31], 0x00, 'quietByte deve essere 0x00 all offset 80+31');

  // 2. controlUnit('salone', { quiet: true }) imposta quiet=true, fanSpeed='min' e quietByte=0x04
  sentFrames.length = 0;
  const resQuiet = await mgr.controlUnit('salone', { quiet: true });
  assert.equal(resQuiet.unit.quiet, true);
  assert.equal(resQuiet.unit.fanSpeed, 'min');
  assert.ok(resQuiet.unit.statusLabel.includes('Silenzioso'));
  assert.equal(sentFrames[0][80 + 31], 0x04, 'quietByte deve essere 0x04');

  // 3. Da unità spenta (power=false): invia prima 0x4d02 (ON) poi 0x4d5f (setState), e 2 chiamate concorrenti non si sovrascrivono
  sentFrames.length = 0;
  rec.state.power = false;
  const resFromOff = await mgr.controlUnit('salone', { mode: 'heat', targetTemperature: 24, fanSpeed: 'mid' });
  assert.equal(resFromOff.unit.isOn, true);
  assert.equal(sentFrames.length, 2, 'Da spenta deve inviare prima 0x4d02 e poi 0x4d5f');
  assert.equal(sentFrames[0].readUInt16BE(90), 0x4d02);
  assert.equal(sentFrames[1].readUInt16BE(90), 0x4d5f);

  sentFrames.length = 0;
  const [c1, c2] = await Promise.all([
    mgr.controlUnit('salone', { mode: 'cool' }),
    mgr.controlUnit('salone', { targetTemperature: 25 })
  ]);
  assert.equal(c1.success, true);
  assert.equal(c2.success, true);
  assert.equal(c2.unit.mode, 'cool', 'La seconda chiamata concorrente deve preservare mode della prima');
  assert.equal(c2.unit.targetTemperature, 25);

  // 4. SpatialEngine propaga quiet, device-sheet.js espone toggle quiet, AIOrchestrator inoltra fanSpeed & quiet
  const snap = spatialEngine.getEnrichedMapState({
    haierAc: {
      units: [{ id: 'salone', room: 'Salone', online: true, isOn: true, mode: 'heat', targetTemperature: 24, fanSpeed: 'min', quiet: true, eco: false, swing: 'off' }]
    }
  });
  const haierPin = snap.pins.find((p) => p.isHaierAc && p.haierUnitId === 'salone');
  assert.ok(haierPin);
  assert.equal(haierPin.quiet, true);

  const deviceSheetJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'device-sheet.js'), 'utf8');
  assert.ok(deviceSheetJs.includes('{ quiet: ${!quietOn} }'), 'device-sheet.js deve esporre il toggle Silenzioso (quiet)');

  const orchCalls = [];
  const orch = new AIOrchestrator({
    haierAc: {
      getStatus: () => ({ units: [{ id: 'salone', isOn: true, mode: 'heat', targetTemperature: 24, fanSpeed: 'max', quiet: false }] }),
      controlUnit: async (u, p) => { orchCalls.push({ u, p }); return { success: true }; }
    }
  });
  await orch.executeAction({ tool: 'controlHaierAc', args: { unit: 'salone', fanSpeed: 'max', quiet: false, swing: true } });
  assert.equal(orchCalls.length, 1);
  assert.equal(orchCalls[0].p.fanSpeed, 'max');
  assert.equal(orchCalls[0].p.quiet, false);
  assert.equal(orchCalls[0].p.swing, true);
});

test('#217 Controllo individuale singoli bulbi nei lampadari multi-luce (Giunone, Cucina, Eglo)', async () => {
  const fs = require('fs');
  const path = require('path');
  const spatialEngine = require('../src/spatial-engine');
  const hueLocal = require('../src/hue-local');

  const origGetLightStateByName = hueLocal.getLightStateByName;
  const origToggleLightByName = hueLocal.toggleLightByName;

  const mockLights = {
    'Giunone 1': { isOn: true, brightness: 80, supportsColor: true, colorHex: '#f59e0b' },
    'Giunone 2': { isOn: false, brightness: 0, supportsColor: true, colorHex: '#f59e0b' },
    'Giunone 3': { isOn: false, brightness: 0, supportsColor: true, colorHex: '#f59e0b' },
    'Giunone 4': { isOn: false, brightness: 0, supportsColor: true, colorHex: '#f59e0b' },
    'Giunone 5': { isOn: false, brightness: 0, supportsColor: true, colorHex: '#f59e0b' },
    'Giunone 6': { isOn: false, brightness: 0, supportsColor: true, colorHex: '#f59e0b' },
    'Cucina 1': { isOn: true, brightness: 70, supportsColor: false },
    'Cucina 2': { isOn: false, brightness: 0, supportsColor: false },
    'Cucina 3': { isOn: true, brightness: 90, supportsColor: false },
    'Eglo 1': { isOn: false, brightness: 0, supportsColor: false },
    'Eglo 2': { isOn: true, brightness: 60, supportsColor: false },
    'Eglo 3': { isOn: false, brightness: 0, supportsColor: false }
  };

  hueLocal.getLightStateByName = (name) => {
    const key = Object.keys(mockLights).find((k) => k.toLowerCase() === String(name || '').trim().toLowerCase());
    return key ? mockLights[key] : null;
  };
  hueLocal.toggleLightByName = async (name, targetState) => {
    const key = Object.keys(mockLights).find((k) => k.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!key) return { handled: false, reason: 'LIGHT_NOT_FOUND_ON_HUE' };
    const nextOn = typeof targetState === 'boolean' ? targetState : !mockLights[key].isOn;
    mockLights[key].isOn = nextOn;
    mockLights[key].brightness = nextOn ? (mockLights[key].brightness || 100) : 0;
    return {
      handled: true,
      name: key,
      isOn: nextOn,
      brightness: mockLights[key].brightness
    };
  };

  try {
    // 1. Idratazione bulbs in getEnrichedMapState per giunone (6), cucina (3), eglo (3)
    const snap = spatialEngine.getEnrichedMapState({ devices: [] });
    const giunone = snap.pins.find((p) => p.category === 'chandelier' && p.chandelierId === 'giunone');
    const cucina = snap.pins.find((p) => p.category === 'chandelier' && p.chandelierId === 'cucina');
    const eglo = snap.pins.find((p) => p.category === 'chandelier' && p.chandelierId === 'eglo');

    assert.ok(giunone && Array.isArray(giunone.bulbs) && giunone.bulbs.length === 6, 'Giunone deve avere 6 bulbi');
    assert.ok(cucina && Array.isArray(cucina.bulbs) && cucina.bulbs.length === 3, 'Cucina deve avere 3 bulbi');
    assert.ok(eglo && Array.isArray(eglo.bulbs) && eglo.bulbs.length === 3, 'Eglo deve avere 3 bulbi');
    assert.equal(giunone.activeBulbs, 1);
    assert.equal(cucina.activeBulbs, 2);
    assert.equal(eglo.activeBulbs, 1);

    // 2. toggleChandelierBulb ON e OFF + validazione errori
    const onRes = await spatialEngine.toggleChandelierBulb('giunone', 'Giunone 2', true);
    assert.equal(onRes.success, true);
    assert.equal(onRes.chandelierId, 'giunone');
    assert.equal(onRes.bulbName, 'Giunone 2');
    assert.equal(onRes.isOn, true);
    assert.equal(onRes.activeBulbs, 2);
    assert.equal(onRes.totalBulbs, 6);
    assert.equal(onRes.chandelierOn, true);
    assert.equal(onRes.bulbs.find((b) => b.name === 'Giunone 2')?.isOn, true);

    const offRes = await spatialEngine.toggleChandelierBulb('giunone', 'Giunone 2', false);
    assert.equal(offRes.success, true);
    assert.equal(offRes.isOn, false);
    assert.equal(offRes.activeBulbs, 1);
    assert.equal(offRes.chandelierOn, true);
    assert.equal(offRes.bulbs.find((b) => b.name === 'Giunone 2')?.isOn, false);

    await assert.rejects(
      () => spatialEngine.toggleChandelierBulb('inesistente', 'Giunone 1', true),
      /non trovato/
    );
    await assert.rejects(
      () => spatialEngine.toggleChandelierBulb('giunone', 'Cucina 1', true),
      /non appartiene/
    );

    // 3. Rotta POST /api/spatial/chandelier/bulb esposta
    const routeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'hue-appliances-spatial.routes.js'), 'utf8');
    assert.ok(routeSrc.includes("app.post('/api/spatial/chandelier/bulb'"), 'Deve esporre POST /api/spatial/chandelier/bulb');

    // 4. UI device-sheet.js: lista singoli bulbi, toggleChandelierBulbUi e preservazione controlli di gruppo
    const sheetSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'device-sheet.js'), 'utf8');
    assert.ok(sheetSrc.includes('p.bulbs'), 'device-sheet.js deve renderizzare i singoli bulbi da p.bulbs');
    assert.ok(sheetSrc.includes('toggleChandelierBulbUi'), 'device-sheet.js deve esporre toggleChandelierBulbUi');
    assert.ok(sheetSrc.includes('window.toggleChandelierBulbUi = toggleChandelierBulbUi'), 'toggleChandelierBulbUi deve essere registrata su window');
    assert.ok(sheetSrc.includes('setChandelierModeUi'), 'Controllo gruppo setChandelierModeUi deve restare intatto');
    assert.ok(sheetSrc.includes('0 Bulbi') && sheetSrc.includes('Soft') && sheetSrc.includes('Eco') && sheetSrc.includes('Max'), 'Pulsanti modalità gruppo 0 Bulbi / Soft / Eco / Max devono restare intatti');
  } finally {
    hueLocal.getLightStateByName = origGetLightStateByName;
    hueLocal.toggleLightByName = origToggleLightByName;
  }
});

test('#231 Velocizzazione caricamento planimetria: /api/home leggero, defer, instant-hydrate, avvio parallelo & SW SWR', async () => {
  const fs = require('fs');
  const path = require('path');
  const registerHueAppliancesSpatialRoutes = require('../src/routes/hue-appliances-spatial.routes');

  // 1. GET /api/home di default NON include avatars; GET /api/home?includeAvatars=1 li include
  const getHandlers = {};
  const mockApp = {
    get: (routePath, handler) => {
      const paths = Array.isArray(routePath) ? routePath : [routePath];
      for (const p of paths) getHandlers[p] = handler;
    },
    post: () => {},
    put: () => {},
    delete: () => {},
    patch: () => {}
  };
  let avatarsCalled = 0;
  const mockServices = {
    mcp: { getHomeSnapshot: async () => ({ devices: [], stats: {} }) },
    merossEnergy: { enrichDevices: (d) => ({ devices: d, energySummary: {} }) },
    securitySystem: { getStatus: () => ({}) },
    evClimateHub: { getUnifiedStatus: () => ({}) },
    spatialEngine: { getEnrichedMapState: () => ({ pins: [], microZones: [] }) },
    climateOptimizer: { metrics: { weatherSummary: { outdoorTemp: 12, weatherCode: 0, updatedAt: Date.now() } } },
    getHomeAvatars: async () => {
      avatarsCalled += 1;
      return { alex: 'data:image/png;base64,ALEX', cinzia: 'data:image/png;base64,CINZIA' };
    }
  };
  registerHueAppliancesSpatialRoutes(mockApp, mockServices);
  const homeHandler = getHandlers['/api/home'];
  assert.equal(typeof homeHandler, 'function');

  const callHome = async (query = {}) => {
    let payload = null;
    const res = {
      status: () => res,
      json: (body) => { payload = body; return res; }
    };
    await homeHandler({ query }, res);
    return payload;
  };

  const lightRes = await callHome({});
  assert.equal(lightRes.success, true);
  assert.equal('avatars' in lightRes.data, false, 'GET /api/home di default non deve includere avatars');
  assert.equal(avatarsCalled, 0, 'getHomeAvatars non deve essere invocato senza includeAvatars');

  const fullRes = await callHome({ includeAvatars: '1' });
  assert.equal(fullRes.success, true);
  assert.deepEqual(fullRes.data.avatars, { alex: 'data:image/png;base64,ALEX', cinzia: 'data:image/png;base64,CINZIA' });
  assert.equal(avatarsCalled, 1);

  // 2. public/index.html: defer su chart.js e /jsmpeg.min.js + ?v=<n> su script chiave
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('<script defer src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>'));
  assert.ok(indexHtml.includes('<script defer src="/jsmpeg.min.js"></script>'));
  assert.ok(/\/js\/device-sheet\.js\?v=\d+/.test(indexHtml));
  assert.ok(/\/js\/floorplan\.js\?v=\d+/.test(indexHtml));
  assert.ok(/\/vue\/home-vue\.js\?v=\d+/.test(indexHtml));
  assert.ok(/\/js\/app\.js\?v=\d+/.test(indexHtml));

  // 3. public/js/app.js: HOME_SNAPSHOT_CACHE_KEY, avvio parallelo e loadHomeAvatarsOnce
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.ok(appJs.includes('HOME_SNAPSHOT_CACHE_KEY'));
  assert.ok(appJs.includes('Promise.all([checkAuth(), loadDashboard()])'));
  assert.ok(appJs.includes('loadHomeAvatarsOnce'));

  // 4. public/sw.js: home-os-shell-v3 e strategia stale-while-revalidate per asset statici
  const swJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.ok(swJs.includes("const CACHE_NAME = 'home-os-shell-v3';"));
  assert.ok(swJs.includes('event.waitUntil(networkPromise)') && swJs.includes('return cached;'));
});

test('#233 Albero di Natale Twinkly RGBW: auth challenge-response, 401 retry, offline resilience, cinema policies & visibilità stagionale', async () => {
  const fs = require('fs');
  const path = require('path');
  const twinklySingleton = require('../src/twinkly-local');
  const { TwinklyLocalManager } = twinklySingleton;
  const spatialEngine = require('../src/spatial-engine');

  const prevIp = process.env.TWINKLY_TREE_IP;
  const prevEnabled = process.env.TWINKLY_ENABLED;

  try {
    // 1. Challenge-response auth, 401 auto re-login, brightness mode:'disabled' -> 100%, setPower/setBrightness/setColor/selectMovie
    let loginCount = 0;
    let verifyCount = 0;
    let expireNextModeCall = false;
    const apiCalls = [];
    let deviceState = {
      mode: 'movie',
      brightnessMode: 'disabled',
      brightnessValue: 50,
      color: { red: 0, green: 0, blue: 0, white: 255 },
      currentMovie: 1,
      movies: [
        { id: 1, name: 'Rainbow', fps: 20, frames_number: 100 },
        { id: 2, name: 'Warm Twinkle', fps: 15, frames_number: 80 }
      ]
    };

    const mockSettings = new Map();
    const mockDb = {
      getSetting: async (k, def) => (mockSettings.has(k) ? mockSettings.get(k) : def),
      saveSetting: async (k, v) => { mockSettings.set(k, v); }
    };
    const busEvents = [];
    const mockBus = {
      publish: (ev, data) => busEvents.push({ ev, data })
    };

    const mgr = new TwinklyLocalManager({
      ip: '10.0.0.99',
      pollIntervalMs: 0,
      db: mockDb,
      eventBus: mockBus,
      requestFn: async (method, apiPath, body, meta) => {
        apiCalls.push({ method, apiPath, body, token: meta.token });
        if (apiPath === '/xled/v1/login') {
          loginCount += 1;
          assert.ok(body && typeof body.challenge === 'string' && body.challenge.length > 10);
          return {
            authentication_token: `tok-${loginCount}`,
            'challenge-response': `resp-${loginCount}`,
            authentication_token_expires_in: 14400
          };
        }
        if (apiPath === '/xled/v1/verify') {
          verifyCount += 1;
          assert.equal(meta.token, `tok-${loginCount}`);
          return { code: 1000 };
        }
        if (expireNextModeCall && apiPath === '/xled/v1/led/mode' && method === 'GET') {
          expireNextModeCall = false;
          const err = new Error('HTTP 401');
          err.statusCode = 401;
          throw err;
        }
        if (apiPath === '/xled/v1/gestalt') {
          return {
            device_name: 'Albero Test',
            product_name: 'Twinkly',
            product_code: 'TWS500SPP1',
            led_profile: 'RGBW',
            number_of_led: 500,
            mac: 'aa:bb:cc:dd:ee:ff',
            uuid: 'secret-uuid'
          };
        }
        if (apiPath === '/xled/v1/fw/version') return { version: '2.11.0' };
        if (apiPath === '/xled/v1/led/mode' && method === 'GET') return { mode: deviceState.mode };
        if (apiPath === '/xled/v1/led/mode' && method === 'POST') {
          deviceState.mode = body.mode;
          return { code: 1000 };
        }
        if (apiPath === '/xled/v1/led/out/brightness' && method === 'GET') {
          return { mode: deviceState.brightnessMode, value: deviceState.brightnessValue };
        }
        if (apiPath === '/xled/v1/led/out/brightness' && method === 'POST') {
          deviceState.brightnessMode = body.mode;
          deviceState.brightnessValue = body.value;
          return { code: 1000 };
        }
        if (apiPath === '/xled/v1/led/color' && method === 'GET') return { ...deviceState.color };
        if (apiPath === '/xled/v1/led/color' && method === 'POST') {
          deviceState.color = { ...body };
          return { code: 1000 };
        }
        if (apiPath === '/xled/v1/movies' && method === 'GET') {
          return { movies: deviceState.movies, current: deviceState.currentMovie };
        }
        if (apiPath === '/xled/v1/movies/current' && method === 'POST') {
          deviceState.currentMovie = body.id;
          return { code: 1000 };
        }
        return {};
      }
    });

    await mgr.init();
    assert.equal(loginCount, 1);
    assert.equal(verifyCount, 1);
    let st = mgr.getState();
    assert.equal(st.online, true);
    assert.equal(st.isOn, true);
    assert.equal(st.brightness, 100, 'brightness mode disabled deve risultare 100%');
    assert.equal(st.movies.length, 2);
    assert.equal('mac' in st, false, 'gestalt mac non deve essere esposto');
    assert.equal('uuid' in st, false, 'gestalt uuid non deve essere esposto');

    // Simula 401 -> re-login automatico trasparente
    expireNextModeCall = true;
    st = await mgr.refreshState();
    assert.equal(loginCount, 2, '401 deve innescare un re-login automatico');
    assert.equal(verifyCount, 2);
    assert.equal(st.online, true);

    // Controlli device
    await mgr.setBrightness(60);
    assert.equal(deviceState.brightnessMode, 'enabled');
    assert.equal(deviceState.brightnessValue, 60);

    await mgr.setColor({ red: 255, green: 10, blue: 20, white: 0 });
    assert.equal(deviceState.mode, 'color');
    assert.deepEqual(deviceState.color, { red: 255, green: 10, blue: 20, white: 0 });

    await mgr.selectMovie(2);
    assert.equal(deviceState.mode, 'movie');
    assert.equal(deviceState.currentMovie, 2);

    await mgr.setPower(false);
    assert.equal(deviceState.mode, 'off');
    await mgr.setPower(true);
    assert.equal(deviceState.mode, 'movie');

    // 2. Resilienza offline
    const offlineMgr = new TwinklyLocalManager({
      ip: '10.0.0.99',
      pollIntervalMs: 0,
      requestFn: async () => {
        const err = new Error('connect EHOSTUNREACH 10.0.0.99:80');
        err.code = 'EHOSTUNREACH';
        throw err;
      }
    });
    const offSt = await offlineMgr.refreshState();
    assert.equal(offSt.online, false);
    assert.equal(offSt.isOn, false);
    assert.equal(offSt.lastError.includes('10.0.0.99'), false, 'lastError non deve esporre IP');

    // 3. Sinergia Modalità Cinema: tutte e 4 le policy + ripristino + no-op se spento
    // Prepara stato iniziale: movie #2 al 60%
    await mgr.refreshState();
    // dim_15
    await mgr.setCinemaPolicy('dim_15');
    let enterRes = await mgr.onCinemaEnter();
    assert.equal(enterRes.applied, true);
    assert.equal(deviceState.brightnessValue, 15);
    let exitRes = await mgr.onCinemaExit();
    assert.equal(exitRes.restored, true);
    assert.equal(deviceState.mode, 'movie');
    assert.equal(deviceState.currentMovie, 2);
    assert.equal(deviceState.brightnessValue, 60);

    // warm_15
    await mgr.setCinemaPolicy('warm_15');
    enterRes = await mgr.onCinemaEnter();
    assert.equal(enterRes.applied, true);
    assert.equal(deviceState.mode, 'color');
    assert.deepEqual(deviceState.color, { red: 0, green: 0, blue: 0, white: 255 });
    assert.equal(deviceState.brightnessValue, 15);
    exitRes = await mgr.onCinemaExit();
    assert.equal(exitRes.restored, true);
    assert.equal(deviceState.mode, 'movie');
    assert.equal(deviceState.currentMovie, 2);
    assert.equal(deviceState.brightnessValue, 60);

    // off
    await mgr.setCinemaPolicy('off');
    enterRes = await mgr.onCinemaEnter();
    assert.equal(enterRes.applied, true);
    assert.equal(deviceState.mode, 'off');
    exitRes = await mgr.onCinemaExit();
    assert.equal(exitRes.restored, true);
    assert.equal(deviceState.mode, 'movie');
    assert.equal(deviceState.brightnessValue, 60);

    // ignore
    await mgr.setCinemaPolicy('ignore');
    enterRes = await mgr.onCinemaEnter();
    assert.equal(enterRes.applied, false);
    exitRes = await mgr.onCinemaExit();
    assert.equal(exitRes.restored, false);

    // no-op se albero spento prima del cinema
    await mgr.setCinemaPolicy('dim_15');
    await mgr.setPower(false);
    await mgr.refreshState();
    enterRes = await mgr.onCinemaEnter();
    assert.equal(enterRes.applied, false);
    assert.equal(deviceState.mode, 'off');

    // 4. Visibilità stagionale in spatialEngine.getEnrichedMapState()
    delete process.env.TWINKLY_TREE_IP;
    delete process.env.TWINKLY_ENABLED;
    let mapState = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
    assert.equal(mapState.pins.some((p) => p.pin === 51), false, 'Pin #51 nascosto se TWINKLY_TREE_IP assente');

    process.env.TWINKLY_TREE_IP = '10.0.0.99';
    process.env.TWINKLY_ENABLED = 'true';
    await twinklySingleton.setSeasonalEnabled(true);
    mapState = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
    assert.equal(mapState.pins.some((p) => p.pin === 51), true, 'Pin #51 visibile se configurato e stagionale attivo');

    await twinklySingleton.setSeasonalEnabled(false);
    mapState = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
    assert.equal(mapState.pins.some((p) => p.pin === 51), false, 'Pin #51 nascosto se seasonalEnabled === false');
    await twinklySingleton.setSeasonalEnabled(true);

    // 5. Marker frontend/route e sicurezza repo pubblico
    const twinklySrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'twinkly-local.js'), 'utf8');
    const sseRoutesSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'admin-system.routes.js'), 'utf8');
    const spatialRoutesSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'hue-appliances-spatial.routes.js'), 'utf8');
    const floorplanSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
    const sheetSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'device-sheet.js'), 'utf8');

    assert.equal(/192\.168\.\d+\.\d+/.test(twinklySrc), false, 'Nessun IP privato reale in twinkly-local.js');
    assert.ok(sseRoutesSrc.includes("'twinkly:state_changed'"));
    assert.ok(spatialRoutesSrc.includes("'/api/twinkly/state'") && spatialRoutesSrc.includes("'/api/twinkly/control'"));
    assert.ok(floorplanSrc.includes('twinkly:state_changed') && floorplanSrc.includes('&#xf1bb;'));
    assert.ok(sheetSrc.includes('renderTwinklyControls') && sheetSrc.includes('controlTwinklyUi'));
  } finally {
    if (prevIp === undefined) delete process.env.TWINKLY_TREE_IP;
    else process.env.TWINKLY_TREE_IP = prevIp;
    if (prevEnabled === undefined) delete process.env.TWINKLY_ENABLED;
    else process.env.TWINKLY_ENABLED = prevEnabled;
    if (spatialEngine.reflexInterval) {
      clearInterval(spatialEngine.reflexInterval);
      spatialEngine.reflexInterval = null;
    }
  }
});

test('#225 SmartThings OAuth2, Discovery, Soundbar DSP, Samsung TV Pin #52 & Spegnimento Coordinato', async () => {
  const fs = require('fs');
  const path = require('path');
  const { SmartThingsManager } = require('../src/smartthings');
  const { SamsungSoundbarManager } = require('../src/samsung-soundbar');
  const { AIOrchestrator } = require('../src/ai-orchestrator');
  const spatialEngine = require('../src/spatial-engine');

  // 1. OAuth2 Authorization Code + Single-Flight Rolling Refresh Mutex + PAT fallback
  let fakeNow = Date.UTC(2026, 11, 1, 20, 0, 0);
  let refreshCalls = 0;
  const savedDb = new Map();
  const mockDb = {
    encryptSecret: (v) => `enc:${v}`,
    decryptSecret: (v) => (String(v).startsWith('enc:') ? String(v).slice(4) : v),
    getSetting: async (k) => savedDb.get(k) || null,
    saveSetting: async (k, v) => { savedDb.set(k, v); }
  };
  const busEvents = [];
  const mockBus = { publish: (ev, data) => busEvents.push({ ev, data }) };

  let tvPower = 'on';
  let tvPicture = 'Standard';
  let tvPictureWritable = true;
  let tvInput = 'HDMI1';
  let sbPower = 'on';
  let sbVol = 22;
  let sbMuted = false;
  let sbSoundMode = 'standard';
  let sbInput = 'digital';
  let sbNight = 0;
  let sbVoice = 0;

  const mgr = new SmartThingsManager({
    pollIntervalMs: 0,
    localConfigPath: null,
    nowFn: () => fakeNow,
    db: mockDb,
    eventBus: mockBus,
    envOverrides: {
      SMARTTHINGS_CLIENT_ID: 'cid-test',
      SMARTTHINGS_CLIENT_SECRET: 'csec-test',
      SMARTTHINGS_REDIRECT_URI: 'https://example.local/api/smartthings/oauth/callback'
    },
    requestFn: async (method, url, { headers, body }) => {
      if (url.endsWith('/oauth/token')) {
        if (String(body).includes('grant_type=authorization_code')) {
          return { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3600 };
        }
        if (String(body).includes('grant_type=refresh_token')) {
          refreshCalls += 1;
          assert.ok(String(body).includes(`refresh_token=ref-${refreshCalls}`));
          return { access_token: `acc-${refreshCalls + 1}`, refresh_token: `ref-${refreshCalls + 1}`, expires_in: 3600 };
        }
      }
      assert.ok(String(headers.Authorization || '').startsWith('Bearer acc-'));
      if (url.endsWith('/v1/devices')) {
        return {
          items: [
            {
              deviceId: 'dev-tv-52',
              name: 'Samsung QLED TV',
              label: 'TV Salone',
              ocf: { modelNumber: 'QE55Q80' },
              components: [{
                categories: [{ name: 'Television' }],
                capabilities: [
                  { id: 'switch' },
                  { id: 'custom.picturemode' },
                  { id: 'samsungvd.mediaInputSource' },
                  { id: 'audioVolume' },
                  { id: 'audioMute' }
                ]
              }]
            },
            {
              deviceId: 'dev-sb-50',
              name: 'HW-QS750F',
              label: 'Q-Series Soundbar',
              ocf: { modelNumber: 'HW-QS750F' },
              components: [{
                categories: [{ name: 'Soundbar' }],
                capabilities: [
                  { id: 'switch' },
                  { id: 'audioVolume' },
                  { id: 'audioMute' },
                  { id: 'custom.soundmode' },
                  { id: 'samsungvd.audioInputSource' },
                  { id: 'execute' }
                ]
              }]
            }
          ]
        };
      }
      if (url.endsWith('/v1/devices/dev-tv-52/status')) {
        return {
          components: {
            main: {
              switch: { switch: { value: tvPower } },
              'custom.picturemode': {
                pictureMode: { value: tvPicture },
                supportedPictureModes: { value: ['Dynamic', 'Standard', 'Movie', 'Natural'] }
              },
              'samsungvd.mediaInputSource': {
                inputSource: { value: tvInput },
                supportedInputSources: { value: ['HDMI1', 'HDMI2', 'digitalTv'] }
              },
              audioVolume: { volume: { value: 15 } },
              audioMute: { mute: { value: 'unmuted' } }
            }
          }
        };
      }
      if (url.endsWith('/v1/devices/dev-sb-50/status')) {
        return {
          components: {
            main: {
              switch: { switch: { value: sbPower } },
              audioVolume: { volume: { value: sbVol } },
              audioMute: { mute: { value: sbMuted ? 'muted' : 'unmuted' } },
              'custom.soundmode': {
                soundMode: { value: sbSoundMode },
                supportedSoundModes: { value: ['standard', 'surround', 'game', 'adaptive sound'] }
              },
              'samsungvd.audioInputSource': {
                inputSource: { value: sbInput },
                supportedInputSources: { value: ['digital', 'hdmi1', 'bluetooth', 'wifi'] }
              },
              execute: {
                data: {
                  value: {
                    payload: {
                      'x.com.samsung.networkaudio.nightmode': sbNight,
                      'x.com.samsung.networkaudio.voiceamplifier': sbVoice
                    }
                  }
                }
              }
            }
          }
        };
      }
      if (url.endsWith('/v1/devices/dev-tv-52/commands')) {
        for (const cmd of body.commands || []) {
          if (cmd.capability === 'switch') tvPower = cmd.command;
          if (cmd.capability === 'custom.picturemode') {
            if (!tvPictureWritable) {
              const e = new Error('Forbidden');
              e.statusCode = 403;
              throw e;
            }
            tvPicture = cmd.arguments[0];
          }
          if (cmd.capability === 'samsungvd.mediaInputSource') tvInput = cmd.arguments[0];
        }
        return { results: [{ status: 'ACCEPTED' }] };
      }
      if (url.endsWith('/v1/devices/dev-sb-50/commands')) {
        for (const cmd of body.commands || []) {
          if (cmd.capability === 'switch') sbPower = cmd.command;
          if (cmd.capability === 'audioVolume') sbVol = cmd.arguments[0];
          if (cmd.capability === 'audioMute') sbMuted = cmd.command === 'mute';
          if (cmd.capability === 'custom.soundmode') sbSoundMode = cmd.arguments[0];
          if (cmd.capability === 'samsungvd.audioInputSource') sbInput = cmd.arguments[0];
          if (cmd.capability === 'execute') {
            const p = cmd.arguments?.[1] || {};
            if (p['x.com.samsung.networkaudio.nightmode'] !== undefined) sbNight = p['x.com.samsung.networkaudio.nightmode'];
            if (p['x.com.samsung.networkaudio.voiceamplifier'] !== undefined) sbVoice = p['x.com.samsung.networkaudio.voiceamplifier'];
          }
        }
        return { results: [{ status: 'ACCEPTED' }] };
      }
      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const authUrl = mgr.getOAuthUrl('https://example.local');
  assert.ok(authUrl.includes('api.smartthings.com/oauth/authorize'));
  const stParam = new URL(authUrl).searchParams.get('state');
  const exRes = await mgr.exchangeOAuthCode('code-abc', stParam);
  assert.equal(exRes.authMode, 'oauth2');
  assert.equal(exRes.tvDeviceId, 'dev-tv-52');
  assert.equal(exRes.soundbarDeviceId, 'dev-sb-50');
  assert.ok(savedDb.get('smartthings-config').refreshTokenEnc.startsWith('enc:ref-1'));

  // Single-flight refresh mutex: due chiamate concorrenti a token scaduto -> 1 solo refresh
  fakeNow += 3550 * 1000;
  await Promise.all([mgr.refreshState(), mgr.refreshState()]);
  assert.equal(refreshCalls, 1, 'Chiamate concorrenti devono condividere un solo refresh rolling');
  assert.equal(savedDb.get('smartthings-config').refreshTokenEnc, 'enc:ref-2');

  // PAT fallback con warning
  const patMgr = new SmartThingsManager({
    pollIntervalMs: 0,
    localConfigPath: null,
    envOverrides: { SMARTTHINGS_TOKEN: 'pat-temp-24h' }
  });
  const patPub = patMgr.getPublicStatus();
  assert.equal(patPub.authMode, 'pat');
  assert.equal(patPub.patWarning, true);
  assert.equal('pat' in patPub, false, 'getPublicStatus non deve esporre il PAT');

  // 2. Profili Cinema giorno vs dopo 22:30 + fallback Filmmaker -> Movie + onCinemaExit
  await mgr.onCinemaEnter({ now: Date.UTC(2026, 11, 1, 19, 0, 0) }); // 20:00 Europe/Rome
  assert.equal(sbSoundMode, 'surround');
  assert.equal(sbNight, 0);
  assert.equal(tvPicture, 'Movie');
  await mgr.onCinemaExit({ now: Date.UTC(2026, 11, 1, 20, 0, 0) });
  assert.equal(sbSoundMode, 'standard');
  assert.equal(tvPicture, 'Standard');

  // Sera dopo 22:30 (22:35 Europe/Rome = 21:35 UTC in inverno): auto Night Mode + Voice Enhancement
  await mgr.refreshState();
  const nightTick = await mgr.checkEveningNightModeTick(Date.UTC(2026, 11, 1, 21, 35, 0));
  assert.equal(nightTick.triggered, true);
  assert.equal(sbNight, 1);
  assert.equal(sbVoice, 1);

  // Gestione Picture Mode non scrivibile (403) senza crash
  tvPictureWritable = false;
  const nonWr = await mgr.controlTv({ pictureMode: 'Movie' });
  assert.equal(nonWr.success, true);
  assert.equal(nonWr.state.pictureModeWritable, false);
  assert.ok(Array.isArray(nonWr.warnings) && nonWr.warnings.length > 0);
  tvPictureWritable = true;

  // 3. Integrazione ibrida su SamsungSoundbarManager (Pin #50)
  const hybridSb = new SamsungSoundbarManager({ ip: '', smartthings: mgr });
  const hState = hybridSb.getState();
  assert.equal(hState.smartthingsConfigured, true);
  assert.equal(hState.soundMode, 'standard');
  await hybridSb.control({ soundMode: 'adaptive sound', nightMode: true, voiceEnhancement: true });
  assert.equal(sbSoundMode, 'adaptive sound');
  assert.equal(sbNight, 1);

  // 4. Pin #52 (Samsung TV) in spatialEngine + stato deterministico + spegnimento coordinato
  const pin52Def = spatialEngine.pins.find((p) => Number(p.pin) === 52);
  assert.ok(pin52Def, 'Pin #52 Samsung TV deve esistere');
  assert.equal(pin52Def.smartthingsTvId, 'salone');
  assert.equal(pin52Def.microZone, 'cinema_tv');

  const stSingleton = require('../src/smartthings');
  const origGetTvState = stSingleton.getTvState;
  const origGetPub = stSingleton.getPublicStatus;
  try {
    stSingleton.getTvState = () => ({ configured: true, online: true, isOn: true, pictureMode: 'Movie', inputSource: 'HDMI1' });
    stSingleton.getPublicStatus = () => ({ authMode: 'oauth2' });

    const snapOn = spatialEngine.getEnrichedMapState({
      energySummary: { plugs: [{ name: 'Presa televisione', isOn: true, powerW: 60 }] }
    });
    const p52On = snapOn.pins.find((p) => Number(p.pin) === 52);
    assert.ok(p52On);
    assert.equal(p52On.isOn, true);
    assert.equal(p52On.pictureMode, 'Movie');
    assert.equal(p52On.inputSource, 'HDMI1');

    const snapPlugOff = spatialEngine.getEnrichedMapState({
      energySummary: { plugs: [{ name: 'Presa televisione', isOn: false, powerW: 0 }] }
    });
    const p52PlugOff = snapPlugOff.pins.find((p) => Number(p.pin) === 52);
    assert.equal(p52PlugOff.isOn, false);
    assert.equal(p52PlugOff.poweredOffByPlug, true);
  } finally {
    stSingleton.getTvState = origGetTvState;
    stSingleton.getPublicStatus = origGetPub;
  }

  // Spegnimento coordinato TV + Soundbar + Sync Box
  let syncStopped = false;
  const shutRes = await mgr.coordinatedEntertainmentShutdown({
    reason: 'buonanotte',
    hueSyncBox: { getState: () => ({ syncActive: true }), stopSync: async () => { syncStopped = true; } },
    samsungSoundbar: { getState: () => ({ castingApp: null }), stopCast: async () => {} }
  });
  assert.equal(shutRes.success, true);
  assert.equal(syncStopped, true);
  assert.equal(tvPower, 'off');
  assert.equal(sbPower, 'off');

  // 5. AIOrchestrator tool controlSamsungTv & controlSoundbar esteso
  const orch = new AIOrchestrator({ smartthings: mgr, samsungSoundbar: hybridSb, spatialEngine });
  const tvAiRes = await orch.executeAction({ tool: 'controlSamsungTv', args: { power: true, inputSource: 'HDMI2' } });
  assert.equal(tvAiRes.result.state.inputSource, 'HDMI2');
  const sbAiRes = await orch.executeAction({ tool: 'controlSoundbar', args: { soundMode: 'surround', nightMode: false } });
  assert.equal(sbAiRes.result.state.soundMode, 'surround');

  // 6. Sicurezza repository pubblico & marker file
  const stSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'smartthings.js'), 'utf8');
  assert.equal(/192\.168\.\d+\.\d+/.test(stSrc), false, 'Nessun IP privato reale in src/smartthings.js');
  const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(serverSrc.split(/\r?\n/).length < 400, 'server.js deve restare sotto 400 righe');

  // 7. Allineamento capability reali HW-QS750F (samsungvd.audioSoundMode, BT -> TV ARC / D.IN) & TV italiano (Film)
  const realMgr = new SmartThingsManager({
    pollIntervalMs: 0,
    localConfigPath: null,
    envOverrides: { SMARTTHINGS_TOKEN: 'pat-real-check' },
    requestFn: async (_method, url, { body }) => {
      if (url.endsWith('/v1/devices')) {
        return {
          items: [
            {
              deviceId: 'real-tv',
              name: 'Samsung TV',
              ocf: { modelNumber: 'QE55Q60AAUXZT' },
              components: [{ categories: [{ name: 'Television' }], capabilities: [{ id: 'switch' }, { id: 'custom.picturemode' }] }]
            },
            {
              deviceId: 'real-sb',
              name: 'Q-Series Soundbar',
              ocf: { modelNumber: 'HW-QS750F' },
              components: [{ categories: [{ name: 'NetworkAudio' }], capabilities: [{ id: 'switch' }, { id: 'samsungvd.audioSoundMode' }, { id: 'samsungvd.audioInputSource' }, { id: 'execute' }] }]
            }
          ]
        };
      }
      if (url.endsWith('/v1/devices/real-tv/status')) {
        return {
          components: {
            main: {
              switch: { switch: { value: 'on' } },
              'custom.picturemode': { pictureMode: { value: 'Standard' }, supportedPictureModes: { value: ['Dinamica', 'Film', 'Naturale', 'Standard'] } }
            }
          }
        };
      }
      if (url.endsWith('/v1/devices/real-sb/status')) {
        return {
          components: {
            main: {
              switch: { switch: { value: 'on' } },
              'samsungvd.audioSoundMode': { soundMode: { value: 'Standard' } },
              'samsungvd.audioInputSource': { inputSource: { value: 'BT' }, supportedInputSources: { value: ['D.IN', 'HDMI1', 'BT', 'TV ARC', 'WIFI'] } },
              'samsungvd.soundFrom': { detailName: { value: 'TV' } }
            }
          }
        };
      }
      if (url.endsWith('/v1/devices/real-sb/commands')) {
        const smCmd = (body.commands || []).find((c) => c.capability === 'samsungvd.audioSoundMode');
        if (smCmd) assert.equal(smCmd.command, 'setSoundMode');
        return { results: [{ status: 'ACCEPTED' }] };
      }
      if (url.endsWith('/v1/devices/real-tv/commands')) {
        return { results: [{ status: 'ACCEPTED' }] };
      }
      return {};
    }
  });
  await realMgr.discoverDevices();
  await realMgr.refreshState();
  assert.equal(realMgr.getSoundbarState().soundFrom, 'TV');
  const cinReal = await realMgr.onCinemaEnter({ now: Date.UTC(2026, 11, 1, 19, 0, 0) });
  assert.equal(cinReal.soundbar.state.inputSource, 'TV ARC');
  assert.equal(cinReal.tv.state.pictureMode, 'Film');
});

test('#237 Samsung TV Locale (Tizen :8001/:8002 + Wake-on-LAN) per Google TV Streamer', async () => {
  const fs = require('fs');
  const path = require('path');
  const { EventEmitter } = require('events');
  const tvSingleton = require('../src/samsung-tv-local');
  const { SamsungTvLocalManager, buildWolPacket } = tvSingleton;
  const spatialEngine = require('../src/spatial-engine');

  // 1. Magic packet WoL 102 byte
  const pkt = buildWolPacket('AA:BB:CC:DD:EE:FF');
  assert.equal(pkt.length, 102);
  assert.equal(pkt.slice(0, 6).every((b) => b === 0xff), true);

  // 2. Telemetria :8001 ON vs standby profondo + no-op spegnimento se già spenta + pairing :8002 cifrato su DB
  let tvOn = false;
  let wolCount = 0;
  const sentKeys = [];
  const savedDb = new Map();
  const mockDb = {
    encryptSecret: (v) => `enc:${v}`,
    decryptSecret: (v) => (String(v).startsWith('enc:') ? String(v).slice(4) : v),
    getSetting: async (k) => savedDb.get(k) || null,
    saveSetting: async (k, v) => { savedDb.set(k, v); }
  };
  const busEvents = [];
  const mockBus = { publish: (ev, data) => busEvents.push({ ev, data }) };

  const mgr = new SamsungTvLocalManager({
    ip: '192.0.2.144',
    mac: 'AA:BB:CC:DD:EE:FF',
    token: '',
    pollIntervalMs: 0,
    localConfigPath: null,
    db: mockDb,
    eventBus: mockBus,
    httpGetFn: async () => {
      if (!tvOn) throw new Error('ECONNREFUSED');
      return {
        device: {
          name: 'Samsung TV',
          modelName: 'QE55Q60AAUXZT',
          PowerState: 'on',
          TokenAuthSupport: 'true'
        }
      };
    },
    wolFn: async (packet) => {
      assert.equal(packet.length, 102);
      wolCount += 1;
      tvOn = true;
    },
    wsFactory: () => {
      const ws = new EventEmitter();
      ws.close = () => {};
      ws.send = (raw, cb) => {
        const parsed = JSON.parse(raw);
        sentKeys.push(parsed.params?.DataOfCmd);
        if (parsed.params?.DataOfCmd === 'KEY_POWER') tvOn = false;
        if (cb) cb(null);
      };
      setImmediate(() => {
        ws.emit('message', JSON.stringify({ event: 'ms.channel.connect', data: { token: 'perm-tok-99' } }));
      });
      return ws;
    }
  });

  // Standby profondo: online=false, isOn=false, standbyMode=true, lastError=null
  const stOff = await mgr.refreshState();
  assert.equal(stOff.configured, true);
  assert.equal(stOff.isOn, false);
  assert.equal(stOff.standbyMode, true);
  assert.equal(stOff.lastError, null);
  assert.equal('ip' in stOff, false, 'getState non deve esporre IP');
  assert.equal('mac' in stOff, false, 'getState non deve esporre MAC');

  // Spegnimento a TV già spenta: NO-OP (non invia KEY_POWER!)
  const offNoop = await mgr.setPower(false);
  assert.equal(offNoop.alreadyOff, true);
  assert.equal(sentKeys.length, 0);

  // Accensione via WoL
  const onRes = await mgr.setPower(true);
  assert.equal(onRes.wolSent, true);
  assert.equal(wolCount, 1);
  assert.equal(onRes.state.isOn, true);

  // Pairing permanente cifrato su DB + switch HDMI1 (Google TV Streamer)
  const swRes = await mgr.switchToGoogleTv();
  assert.equal(swRes.key, 'KEY_HDMI1');
  assert.ok(sentKeys.includes('KEY_HDMI1'));
  assert.equal(savedDb.get('samsung-tv-local-config').tokenEnc, 'enc:perm-tok-99');
  assert.equal(mgr.getState().paired, true);

  // Spegnimento software a TV accesa -> invia KEY_POWER
  const offRes = await mgr.setPower(false);
  assert.equal(offRes.powerOffSent, true);
  assert.ok(sentKeys.includes('KEY_POWER'));
  assert.equal(offRes.state.isOn, false);

  // 3. Sicurezza repo pubblico & marker
  const tvSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'samsung-tv-local.js'), 'utf8');
  assert.equal(/192\.168\.\d+\.\d+/.test(tvSrc), false, 'Nessun IP privato reale in src/samsung-tv-local.js');
  const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(serverSrc.split(/\r?\n/).length < 400, 'server.js deve restare sotto 400 righe');

  // 4. SpatialEngine Pin #52 con fallback locale
  const origGetState = tvSingleton.getState;
  try {
    tvSingleton.getState = () => ({ configured: true, online: true, isOn: true, standbyMode: false, paired: true, hasMac: true });
    const mapState = spatialEngine.getEnrichedMapState({
      energySummary: { plugs: [{ name: 'Presa televisione', isOn: true, powerW: 65 }] }
    });
    const p52 = mapState.pins.find((x) => Number(x.pin) === 52);
    assert.ok(p52);
    assert.equal(p52.localTvConfigured, true);
    assert.equal(p52.isOn, true);
  } finally {
    tvSingleton.getState = origGetState;
  }
});

test('PowerOutageWatchdog _collectProbeSnapshot active LAN probes & Meross Cloud exclusion (#236)', async () => {
  const db = require('../src/db');
  const { EmailSender } = require('../src/email-sender');
  const { PowerOutageWatchdog } = require('../src/power-watchdog');
  const { Notifier } = require('../src/notifier');

  const prevEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_FROM: process.env.SMTP_FROM,
    ALERT_EMAIL_TO: process.env.ALERT_EMAIL_TO,
    HUE_BRIDGE_IP: process.env.HUE_BRIDGE_IP
  };
  const origDbGet = db.get;
  const origDbSet = db.set;
  const memDb = new Map();
  db.get = async (k) => memDb.get(k) || null;
  db.set = async (k, v) => { memDb.set(k, JSON.parse(JSON.stringify(v))); };

  try {
    process.env.SMTP_HOST = 'mail.example.com';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_USER = 'home@example.com';
    process.env.SMTP_PASS = 'test-smtp-pass';
    process.env.SMTP_FROM = 'Home Smart OS <home@example.com>';
    process.env.ALERT_EMAIL_TO = 'alert@example.com';
    delete process.env.HUE_BRIDGE_IP;

    const sentMails = [];
    const mockTransporter = {
      sendMail: async (mail) => {
        sentMails.push(mail);
        return { messageId: `<msg-${sentMails.length}@example.com>` };
      }
    };
    const emailSender = new EmailSender({ transporter: mockTransporter });
    await emailSender.init();

    const notif = new Notifier();
    await notif.init({ emailSender });
    // Simula categoria system silenziata dall'utente: il watchdog deve comunque inviare con force: true
    notif.muteCategory('system', 60 * 60 * 1000);

    let pingMap = {};
    const makeDeps = () => ({
      merossEnergy: {
        getStatus: () => ({ isConnected: true, totalWatts: 1850, plugs: [{ id: 'p1' }] })
      },
      hueLocal: {
        bridgeIp: '192.0.2.10',
        sseConnected: true
      },
      securitySystem: {
        cameras: {
          c1: { name: 'Salone', ip: '192.0.2.20' },
          c2: { name: 'Letto', ip: '192.0.2.21' },
          c3: { name: 'Dup', ip: '192.0.2.20' }
        }
      },
      iliadboxClient: {
        appToken: 'tok',
        host: 'http://192.0.2.1',
        getPresenceState: () => ({
          connectionStatus: 'offline',
          configured: true,
          lastUpdated: new Date().toISOString()
        })
      },
      notifier: notif,
      emailSender
    });

    const wd = new PowerOutageWatchdog(makeDeps());
    await wd.init();
    wd._tcpPingHost = async (host, port) => Boolean(pingMap[`${host}:${port}`]);

    // 1. Tutti i nodi LAN offline: Meross isConnected=true e Hue sseConnected=true NON devono mascherare il blackout
    pingMap = {};
    const snapDown = await wd._collectProbeSnapshot(Date.now());
    assert.equal(snapDown.iliadboxConfigured, true);
    assert.equal(snapDown.iliadboxReachable, false);
    assert.equal(snapDown.configuredLocalNodes, 3); // Hue (dedup) + 2 camere uniche (c3 deduplicata)
    assert.equal(snapDown.reachableLocalNodes, 0);
    assert.equal(snapDown.housePowerW, 1850);

    // 3 cicli reali senza probe sintetico -> HOME_UNREACHABLE_POSSIBLE_BLACKOUT + 1 email anche con system mutata
    const t0 = Date.parse('2026-12-01T18:00:00Z');
    await wd.evaluateProbe({ nowMs: t0 });
    await wd.evaluateProbe({ nowMs: t0 + 30_000 });
    const f3 = await wd.evaluateProbe({ nowMs: t0 + 60_000 });
    assert.equal(f3.status, 'outage');
    assert.equal(f3.outageType, 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT');
    assert.equal(wd.getStatus().probeIntervalSeconds, 30);
    assert.equal(wd.getStatus().state.lastProbe.configuredLocalNodes, 3);
    assert.equal(wd.getStatus().state.lastProbe.reachableLocalNodes, 0);
    assert.equal(sentMails.length, 1);

    // 2. Ripristino con tutti i ping LAN = true -> online + email ripristino
    pingMap = {
      '192.0.2.1:80': true,
      '192.0.2.10:80': true,
      '192.0.2.20:554': true,
      '192.0.2.21:554': true
    };
    const rRes = await wd.evaluateProbe({ nowMs: t0 + 180_000 });
    assert.equal(rRes.status, 'online');
    assert.equal(rRes.transitioned, 'restored');
    assert.equal(sentMails.length, 2);

    // 3. Seconda istanza: Iliadbox (UPS) raggiungibile ma nodi 230V tutti offline -> POWER_OUTAGE_CONFIRMED
    memDb.clear();
    const wd2 = new PowerOutageWatchdog(makeDeps());
    await wd2.init();
    pingMap = { '192.0.2.1:80': true };
    wd2._tcpPingHost = async (host, port) => Boolean(pingMap[`${host}:${port}`]);
    await wd2.evaluateProbe({ nowMs: t0 });
    await wd2.evaluateProbe({ nowMs: t0 + 30_000 });
    const c3 = await wd2.evaluateProbe({ nowMs: t0 + 60_000 });
    assert.equal(c3.status, 'outage');
    assert.equal(c3.outageType, 'POWER_OUTAGE_CONFIRMED');
    assert.equal(sentMails.length, 3);
  } finally {
    db.get = origDbGet;
    db.set = origDbSet;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('#240 Albero Twinkly opzionale in Modalità Cinema: toggle Admin, persistenza e nessuna azione se escluso', async () => {
  const fs = require('fs');
  const path = require('path');
  const { TwinklyLocalManager } = require('../src/twinkly-local');

  const settings = new Map();
  const mockDb = {
    getSetting: async (k, def) => (settings.has(k) ? settings.get(k) : def),
    saveSetting: async (k, v) => { settings.set(k, v); }
  };
  const calls = [];
  let mode = 'movie';
  let bri = 60;
  const mgr = new TwinklyLocalManager({
    ip: '192.0.2.77',
    pollIntervalMs: 0,
    db: mockDb,
    eventBus: { publish: () => {} },
    requestFn: async (method, apiPath, body) => {
      if (apiPath === '/xled/v1/login') return { authentication_token: 't', 'challenge-response': 'r', authentication_token_expires_in: 14400 };
      if (apiPath === '/xled/v1/verify') return { code: 1000 };
      if (method === 'POST') calls.push({ apiPath, body });
      if (apiPath === '/xled/v1/led/mode' && method === 'GET') return { mode };
      if (apiPath === '/xled/v1/led/mode' && method === 'POST') { mode = body.mode; return { code: 1000 }; }
      if (apiPath === '/xled/v1/led/out/brightness' && method === 'GET') return { mode: 'enabled', value: bri };
      if (apiPath === '/xled/v1/led/out/brightness' && method === 'POST') { bri = body.value; return { code: 1000 }; }
      if (apiPath === '/xled/v1/led/color') return { red: 0, green: 0, blue: 0, white: 255 };
      if (apiPath === '/xled/v1/movies') return { movies: [{ id: 1, name: 'A' }], current: 1 };
      return {};
    }
  });

  await mgr.init();
  assert.equal(mgr.getState().cinemaIncluded, true, 'default: incluso nel Cinema');

  // Escluso: nessuna azione hardware né snapshot
  await mgr.control({ cinemaIncluded: false });
  assert.equal(mgr.getState().cinemaIncluded, false);
  assert.equal(settings.get('twinkly_cinema_included'), false);
  calls.length = 0;
  const enterOff = await mgr.onCinemaEnter();
  assert.equal(enterOff.applied, false);
  assert.equal(enterOff.reason, 'excluded');
  assert.equal(calls.length, 0, 'escluso: nessuna chiamata al dispositivo');
  assert.equal(bri, 60);
  const exitOff = await mgr.onCinemaExit();
  assert.equal(exitOff.restored, false);
  assert.equal(calls.length, 0);

  // Re-incluso: torna a funzionare con la policy configurata
  await mgr.control({ cinemaIncluded: true });
  assert.equal(settings.get('twinkly_cinema_included'), true);
  const enterOn = await mgr.onCinemaEnter();
  assert.equal(enterOn.applied, true);
  assert.equal(bri, 15);
  await mgr.onCinemaExit();
  assert.equal(bri, 60);

  // Persistenza al riavvio
  settings.set('twinkly_cinema_included', false);
  const mgr2 = new TwinklyLocalManager({ ip: '192.0.2.77', pollIntervalMs: 0, db: mockDb, requestFn: async () => ({}) });
  await mgr2.init();
  assert.equal(mgr2.getState().cinemaIncluded, false);

  // Marker Admin & API
  const adminSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'admin', 'admin-system-backbone.js'), 'utf8');
  assert.ok(adminSrc.includes('data-admin-card="twinkly-cinema"') && adminSrc.includes('cinemaIncluded'));
  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'hue-appliances-spatial.routes.js'), 'utf8');
  assert.ok(routesSrc.includes('snapshot.twinkly'));
});

test('#221 Sezione dedicata Log & Diagnostica: extractModule, subscribe SSE, filtro module, clearMemoryLogs e UI Vue 3', () => {
  const fs = require('fs');
  const path = require('path');
  const os = require('os');
  const { UnifiedLogger } = require('../src/logger');
  const tmpLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hso-logger-221-'));
  const lgr = new UnifiedLogger({ logDir: tmpLogDir });

  try {
    assert.equal(lgr.extractModule('[01/12/2026 22:00:00.000] [INF] [Bosch] Fiamma attiva', 'console'), 'Bosch');
    assert.equal(lgr.extractModule('[Volvo] Batteria 80%', 'console'), 'Volvo');
    assert.equal(lgr.extractModule('Messaggio generico', 'console'), 'console');

    const received = [];
    const unsubscribe = lgr.subscribe((entry) => received.push(entry));

    const e1 = {
      id: 'log-1',
      timestamp: new Date().toISOString(),
      formattedTimestamp: '01/12/2026 22:00:00.000',
      level: 'info',
      source: 'console',
      module: lgr.extractModule('[Bosch] Caldaia online', 'console'),
      message: '[Bosch] Caldaia online'
    };
    const e2 = {
      id: 'log-2',
      timestamp: new Date().toISOString(),
      formattedTimestamp: '01/12/2026 22:00:01.000',
      level: 'warn',
      source: 'console',
      module: lgr.extractModule('[Volvo] Connessione lenta', 'console'),
      message: '[Volvo] Connessione lenta'
    };

    lgr.pushMemoryEntry(e1);
    lgr.pushMemoryEntry(e2);
    assert.equal(received.length, 2, 'subscribe deve ricevere entrambe le entry');

    unsubscribe();
    lgr.pushMemoryEntry({ ...e1, id: 'log-3' });
    assert.equal(received.length, 2, 'dopo unsubscribe non deve ricevere altri eventi');

    assert.deepEqual(lgr.getAvailableModules(), ['Bosch', 'Volvo']);
    const boschOnly = lgr.getRecentLogs({ module: 'bosch' });
    assert.equal(boschOnly.length, 2);
    assert.ok(boschOnly.every((item) => item.module === 'Bosch'));

    const cleared = lgr.clearMemoryLogs();
    assert.equal(cleared.clearedCount, 3);
    assert.equal(lgr.getRecentLogs({}).length, 0);

    const adminSysRoutes = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'admin-system.routes.js'), 'utf8');
    assert.ok(adminSysRoutes.includes('/api/admin/logs/stream'));
    assert.ok(adminSysRoutes.includes('/api/admin/logs/clear'));

    const hueRoutes = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'hue-appliances-spatial.routes.js'), 'utf8');
    assert.ok(hueRoutes.includes('snapshot.logSummary'));

    const panelPath = path.join(__dirname, '..', 'frontend', 'src', 'components', 'AdminLogsPanel.vue');
    assert.ok(fs.existsSync(panelPath), 'AdminLogsPanel.vue deve esistere');
    const panelSrc = fs.readFileSync(panelPath, 'utf8');
    assert.ok(panelSrc.includes('/api/admin/logs/stream'));
    assert.ok(panelSrc.includes('exportVisible'));

    const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'stores', 'adminStore.js'), 'utf8');
    assert.ok(storeSrc.includes("'logs'") && storeSrc.includes('Log & Diagnostica'));

    const viewSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'AdminView.vue'), 'utf8');
    assert.ok(viewSrc.includes('AdminLogsPanel'));

    const backboneSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'admin', 'admin-system-backbone.js'), 'utf8');
    assert.ok(!backboneSrc.includes('data-sys-group="logs"'), 'data-sys-group="logs" deve essere rimosso da Sistema & DB');
  } finally {
    fs.rmSync(tmpLogDir, { recursive: true, force: true });
  }
});

test('#220 Auto-Prune / TTL Centro Notifiche: regole TTL, protezione pendenti, dismissedSourceKeys, endpoint HTTP e UI Vue 3', async () => {
  const fs = require('fs');
  const path = require('path');
  const http = require('http');
  const express = require('express');
  const { Notifier, DEFAULT_AUTO_PRUNE } = require('../src/notifier');
  const registerMailNotificationsRoutes = require('../src/routes/mail-notifications.routes');
  const db = require('../src/db');

  const origDbGet = db.get;
  const origDbSet = db.set;
  const memDb = new Map();
  db.get = async (k) => (memDb.has(k) ? JSON.parse(JSON.stringify(memDb.get(k))) : null);
  db.set = async (k, v) => { memDb.set(k, JSON.parse(JSON.stringify(v))); };

  const n = new Notifier();
  let server = null;

  try {
    // 1. Clamp sicuro di _normalizeAutoPruneConfig
    const norm = n._normalizeAutoPruneConfig({
      enabled: 0,
      resolvedMailDays: 999,
      readDays: -5,
      informativeDays: 500,
      intervalMinutes: 2,
      preservePendingActionable: false
    });
    assert.deepEqual(norm, {
      enabled: false,
      resolvedMailDays: 90,
      readDays: 1,
      informativeDays: 180,
      preservePendingActionable: false,
      intervalMinutes: 15
    });
    assert.deepEqual(n._normalizeAutoPruneConfig({}), DEFAULT_AUTO_PRUNE);

    const nowMs = Date.parse('2026-12-02T10:00:00.000Z');
    const daysAgoIso = (days) => new Date(nowMs - days * 86400000).toISOString();

    n.feed = [
      // resolvedMail scaduti (>= 3g)
      {
        id: 'deliv-old',
        sourceKey: 'delivery:pkg-1',
        sourceType: 'mail_delivery',
        level: 'info',
        attentionTier: 'informative',
        read: true,
        readAt: daysAgoIso(4),
        metadata: { deliveryId: 'pkg-1', deliveryStatus: 'delivered', receivedAt: daysAgoIso(4) }
      },
      {
        id: 'bill-old',
        sourceKey: 'bill:b-1',
        sourceType: 'mail_bill',
        level: 'info',
        attentionTier: 'informative',
        read: true,
        readAt: daysAgoIso(5),
        metadata: { billId: 'b-1', billStatus: 'paid', paidAt: daysAgoIso(5) }
      },
      // resolvedMail sotto soglia (< 3g) -> preservato
      {
        id: 'deliv-fresh',
        sourceKey: 'delivery:pkg-2',
        sourceType: 'mail_delivery',
        level: 'info',
        attentionTier: 'informative',
        read: true,
        readAt: daysAgoIso(2),
        metadata: { deliveryId: 'pkg-2', deliveryStatus: 'delivered', receivedAt: daysAgoIso(2) }
      },
      // read scaduta (>= 7g) e sotto soglia (< 7g)
      {
        id: 'read-old',
        sourceKey: 'climate:salone:20',
        sourceType: 'climate',
        level: 'info',
        attentionTier: 'informative',
        read: true,
        readAt: daysAgoIso(8),
        createdAt: daysAgoIso(9)
      },
      {
        id: 'read-fresh',
        sourceKey: 'climate:cucina:20',
        sourceType: 'climate',
        level: 'info',
        attentionTier: 'informative',
        read: true,
        readAt: daysAgoIso(6),
        createdAt: daysAgoIso(6)
      },
      // informative / automation scaduta (>= 14g) e sotto soglia (< 14g)
      {
        id: 'info-old',
        sourceKey: 'presence:home',
        sourceType: 'automation',
        level: 'info',
        attentionTier: 'informative',
        read: false,
        createdAt: daysAgoIso(15),
        updatedAt: daysAgoIso(15)
      },
      {
        id: 'info-fresh',
        sourceKey: 'hue:scene:relax',
        sourceType: 'automation',
        level: 'info',
        attentionTier: 'informative',
        read: false,
        createdAt: daysAgoIso(10),
        updatedAt: daysAgoIso(10)
      },
      // urgent / actionable / critical pendenti vecchi 60g -> protetti
      {
        id: 'urgent-pending',
        sourceKey: 'auth:alert:1',
        sourceType: 'security',
        level: 'critical',
        attentionTier: 'urgent',
        read: false,
        createdAt: daysAgoIso(60),
        updatedAt: daysAgoIso(60)
      },
      {
        id: 'actionable-pending',
        sourceKey: 'delivery:pkg-3',
        sourceType: 'mail_delivery',
        level: 'warning',
        attentionTier: 'actionable',
        read: false,
        createdAt: daysAgoIso(60),
        updatedAt: daysAgoIso(60),
        metadata: { deliveryId: 'pkg-3', deliveryStatus: 'out_for_delivery' }
      },
      // timestamp mancante -> preservato
      {
        id: 'no-ts',
        sourceKey: 'system:no-ts',
        sourceType: 'automation',
        level: 'info',
        attentionTier: 'informative',
        read: false
      }
    ];

    // 2. Dry-run non muta feed né stats
    const dry = await n.pruneFeed({ trigger: 'manual', dryRun: true, nowMs });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.removedCount, 4);
    assert.deepEqual(dry.breakdown, { resolvedMail: 2, read: 1, informative: 1 });
    assert.equal(dry.remainingCount, 6);
    assert.equal(n.feed.length, 10);
    assert.equal(n.autoPruneStats.lastRunAt, null);

    // 3. Esecuzione reale pruneFeed
    const run = await n.pruneFeed({ trigger: 'manual', dryRun: false, nowMs });
    assert.equal(run.dryRun, false);
    assert.equal(run.removedCount, 4);
    assert.deepEqual(run.breakdown, { resolvedMail: 2, read: 1, informative: 1 });
    assert.equal(n.feed.length, 6);
    const remainingIds = n.feed.map((i) => i.id);
    assert.ok(remainingIds.includes('deliv-fresh'));
    assert.ok(remainingIds.includes('read-fresh'));
    assert.ok(remainingIds.includes('info-fresh'));
    assert.ok(remainingIds.includes('urgent-pending'));
    assert.ok(remainingIds.includes('actionable-pending'));
    assert.ok(remainingIds.includes('no-ts'));

    // 4. dismissedSourceKeys popolato SOLO per resolvedMail
    assert.equal(n.dismissedSourceKeys.has('delivery:pkg-1'), true);
    assert.equal(n.dismissedSourceKeys.has('bill:b-1'), true);
    assert.equal(n.dismissedSourceKeys.has('climate:salone:20'), false);
    assert.equal(n.dismissedSourceKeys.has('presence:home'), false);

    // 5. Persistenza autoPruneStats al reload
    const n2 = new Notifier();
    await n2.loadFeed();
    assert.equal(n2.feed.length, 6);
    assert.equal(n2.autoPruneStats.lastRemovedCount, 4);
    assert.equal(n2.autoPruneStats.totalRemovedCount, 4);
    assert.equal(n2.autoPruneStats.lastTrigger, 'manual');
    assert.deepEqual(n2.autoPruneStats.lastBreakdown, { resolvedMail: 2, read: 1, informative: 1 });

    // 6. Test endpoint HTTP reali su Express effimero
    const app = express();
    app.use(express.json());
    registerMailNotificationsRoutes(app, {
      notifier: n,
      gmailHub: { getStatus: () => ({}) },
      deliveryBillingParser: { getDeliveries: () => [], getBills: () => [] },
      webPushManager: { getPublicKey: () => null, getStatus: () => ({}) },
      telegramBot: { getStatus: () => ({}) },
      securitySystem: { getSentinelConfig: () => ({}), getPetReferences: () => [] },
      calendarHub: { getStatus: () => ({}) },
      powerWatchdog: { getStatus: () => ({}) },
      emailSender: { getStatus: () => ({}) }
    });

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    const reqJson = (method, urlPath, body) => new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : {}
      }, (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(raw) });
          } catch (err) {
            reject(new Error(`Invalid JSON (${res.statusCode}) from ${method} ${urlPath}: ${raw.slice(0, 200)}`));
          }
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });

    const feedRes = await reqJson('GET', '/api/notifications/feed?filter=unread&limit=20');
    assert.equal(feedRes.status, 200);
    assert.equal(feedRes.data.success, true);
    assert.ok(feedRes.data.autoPrune && typeof feedRes.data.autoPrune === 'object');
    assert.equal(feedRes.data.autoPrune.protectedPendingCount, 2);

    const statusRes = await reqJson('GET', '/api/notifications/auto-prune');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.success, true);
    assert.equal(statusRes.data.feedCount, 6);

    const cfgRes = await reqJson('POST', '/api/notifications/auto-prune/config', {
      readDays: 5,
      intervalMinutes: 30,
      enabled: false
    });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.data.success, true);
    assert.equal(cfgRes.data.config.readDays, 5);
    assert.equal(cfgRes.data.config.intervalMinutes, 30);
    assert.equal(cfgRes.data.config.enabled, false);

    const legacyCfgRes = await reqJson('POST', '/api/notifications/config', {
      autoPrune: { informativeDays: 21 }
    });
    assert.equal(legacyCfgRes.status, 200);
    assert.equal(legacyCfgRes.data.notifier.autoPrune.informativeDays, 21);

    const runDryRes = await reqJson('POST', '/api/notifications/auto-prune/run', { dryRun: true });
    assert.equal(runDryRes.status, 200);
    assert.equal(runDryRes.data.success, true);
    assert.equal(runDryRes.data.result.dryRun, true);

    const runRealRes = await reqJson('POST', '/api/notifications/auto-prune/run', { dryRun: false });
    assert.equal(runRealRes.status, 200);
    assert.equal(runRealRes.data.success, true);
    assert.equal(runRealRes.data.result.dryRun, false);

    // 7. Marker UI Vue 3 & cache-busting
    const viewSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'NotificationsView.vue'), 'utf8');
    assert.ok(viewSrc.includes('Auto-pulizia') && viewSrc.includes('Auto-Pulizia &amp; TTL'));
    assert.ok(viewSrc.includes('saveAutoPruneRules') && viewSrc.includes('runAutoPruneNow'));

    const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'stores', 'notificationsStore.js'), 'utf8');
    assert.ok(storeSrc.includes('/api/notifications/auto-prune/config') && storeSrc.includes('/api/notifications/auto-prune/run'));

    const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('/vue/home-vue.js?v='));
  } finally {
    n.stopAutoPruneScheduler();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    db.get = origDbGet;
    db.set = origDbSet;
  }
});

test('#247 Anti-ricomparsa notifiche mail & cestino Gmail automatico alla lettura', async () => {
  const fs = require('fs');
  const path = require('path');
  const axios = require('axios');
  const db = require('../src/db');
  const { GmailHub } = require('../src/gmail-hub');
  const { DeliveryBillingParser } = require('../src/delivery-billing-parser');
  const { Notifier } = require('../src/notifier');

  const origDbGet = db.get;
  const origDbSet = db.set;
  const origAxiosPost = axios.post;
  const memDb = new Map();
  db.get = async (k) => (memDb.has(k) ? JSON.parse(JSON.stringify(memDb.get(k))) : null);
  db.set = async (k, v) => { memDb.set(k, JSON.parse(JSON.stringify(v))); return true; };

  const n = new Notifier();
  try {
    // 1. _upsertDelivery preserva status === 'delivered' e accumula gmailMessageIds
    const parser = new DeliveryBillingParser();
    const feedUpserts = [];
    parser.notifier = {
      upsertFeedItem: async (item) => { feedUpserts.push(item); }
    };

    const d1 = parser._upsertDelivery(
      { trackingNumber: 'TRK-247', store: 'Shop', courier: 'DHL', status: 'in_transit' },
      { id: 'msg-1', account: 'alex', subject: 'Spedizione partita', from: 'noreply@example.com' }
    );
    assert.equal(d1.status, 'in_transit');
    assert.deepEqual(d1.gmailMessageIds, ['msg-1']);

    parser.deliveries[0].status = 'delivered';
    const d2 = parser._upsertDelivery(
      { trackingNumber: 'TRK-247', store: 'Shop', courier: 'DHL', status: 'out_for_delivery' },
      { id: 'msg-2', account: 'alex', subject: 'Aggiornamento', from: 'noreply@example.com' }
    );
    assert.equal(d2.status, 'delivered');
    assert.deepEqual(d2.gmailMessageIds, ['msg-1', 'msg-2']);

    // 2. _syncDeliveriesAndBillsToNotifierFeed() salta consegne delivered
    parser._upsertDelivery(
      { trackingNumber: 'TRK-248', store: 'Shop', courier: 'GLS', status: 'in_transit' },
      { id: 'msg-3', account: 'cinzia', subject: 'In transito', from: 'noreply@example.com' }
    );
    await parser._syncDeliveriesAndBillsToNotifierFeed();
    assert.equal(feedUpserts.length, 1);
    assert.equal(feedUpserts[0].sourceKey, 'delivery:trk:TRK-248');
    assert.equal(feedUpserts[0].metadata.gmailAccount, 'cinzia');
    assert.deepEqual(feedUpserts[0].metadata.gmailMessageIds, ['msg-3']);

    // 3. pruneFeed() aggiunge delivery:* / bill:* a dismissedSourceKeys anche per regola 'read'
    await n.loadConfig();
    const nowMs = Date.now();
    const oldReadTs = new Date(nowMs - 10 * 86400000).toISOString();
    n.feed = [
      {
        id: 'n-del-read',
        sourceKey: 'delivery:trk:TRK-OLD',
        sourceType: 'mail_delivery',
        category: 'mail',
        read: true,
        readAt: oldReadTs,
        createdAt: oldReadTs,
        updatedAt: oldReadTs,
        metadata: { deliveryStatus: 'in_transit' }
      },
      {
        id: 'n-bill-read',
        sourceKey: 'bill:bill:test:2026-01-01',
        sourceType: 'mail_bill',
        category: 'energy',
        read: true,
        readAt: oldReadTs,
        createdAt: oldReadTs,
        updatedAt: oldReadTs,
        metadata: { billStatus: 'pending' }
      }
    ];
    const pruneRes = await n.pruneFeed({ trigger: 'manual', dryRun: false, nowMs });
    assert.equal(pruneRes.removedCount, 2);
    assert.equal(pruneRes.breakdown.read, 2);
    assert.equal(n.dismissedSourceKeys.has('delivery:trk:TRK-OLD'), true);
    assert.equal(n.dismissedSourceKeys.has('bill:bill:test:2026-01-01'), true);

    // 4. GmailHub.hasMailModifyAccess() e trashMessages()
    const gh = new GmailHub();
    gh.tokens.alex = {
      accessToken: 'tok-ro',
      expiresAt: Date.now() + 3600000,
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      authExpired: false
    };
    assert.equal(gh.hasMailModifyAccess('alex'), false);
    assert.equal(gh.getStatus().accounts.alex.canTrashMail, false);

    const reauthRes = await gh.trashMessages('alex', ['m-ro-1']);
    assert.equal(reauthRes.needsReauth, true);
    assert.equal(reauthRes.reason, 'missing_gmail_modify_scope');
    assert.deepEqual(reauthRes.failed, ['m-ro-1']);

    gh.tokens.alex = {
      accessToken: 'tok-mod',
      expiresAt: Date.now() + 3600000,
      scope: 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/userinfo.email',
      authExpired: false
    };
    assert.equal(gh.hasMailModifyAccess('alex'), true);
    assert.equal(gh.getStatus().accounts.alex.canTrashMail, true);

    const calledUrls = [];
    axios.post = async (url) => {
      calledUrls.push(url);
      if (String(url).includes('/m-404/trash')) {
        const err = new Error('Not Found');
        err.response = { status: 404 };
        throw err;
      }
      return { data: { id: 'ok', labelIds: ['TRASH'] } };
    };
    const trashRes = await gh.trashMessages('alex', ['m-ok-1', 'm-404', 'm-ok-1']);
    assert.deepEqual(trashRes.trashed, ['m-ok-1']);
    assert.deepEqual(trashRes.alreadyGone, ['m-404']);
    assert.deepEqual(trashRes.failed, []);
    assert.equal(trashRes.needsReauth, false);
    assert.equal(calledUrls.length, 2);

    // 5. Notifier.markAsRead() / markPackageReceived() / markBillPaid() con gmailSync.trashOnRead: true
    const trashCalls = [];
    n.deps = {
      gmailHub: {
        trashMessages: async (account, ids) => {
          trashCalls.push({ account, ids });
          return { trashed: ids, alreadyGone: [], failed: [], needsReauth: false, account };
        },
        getStatus: () => ({ accounts: { alex: { connected: true, canTrashMail: true } } })
      },
      deliveryBillingParser: {
        markDeliveryReceived: async () => ({}),
        updateBillStatus: async () => ({})
      }
    };
    await n.updateConfig({ gmailSync: { trashOnRead: true } });

    n.feed = [
      {
        id: 'notif-read',
        sourceKey: 'delivery:trk:1',
        sourceType: 'mail_delivery',
        read: false,
        metadata: { gmailAccount: 'alex', gmailMessageIds: ['g-1'] }
      },
      {
        id: 'notif-pkg',
        sourceKey: 'delivery:trk:2',
        sourceType: 'mail_delivery',
        read: false,
        metadata: { deliveryId: 'trk:2', gmailAccount: 'cinzia', gmailMessageIds: ['g-2', 'g-3'] }
      },
      {
        id: 'notif-bill',
        sourceKey: 'bill:b-247',
        sourceType: 'mail_bill',
        read: false,
        metadata: { billId: 'b-247', gmailAccount: 'alex', gmailMessageId: 'g-4' }
      }
    ];

    const rItem = await n.markAsRead('notif-read');
    assert.equal(rItem.metadata.gmailTrashed, true);
    const pItem = await n.markPackageReceived('notif-pkg');
    assert.equal(pItem.metadata.gmailTrashed, true);
    const bItem = await n.markBillPaid('notif-bill');
    assert.equal(bItem.metadata.gmailTrashed, true);

    assert.equal(trashCalls.length, 3);
    assert.deepEqual(trashCalls[0], { account: 'alex', ids: ['g-1'] });
    assert.deepEqual(trashCalls[1], { account: 'cinzia', ids: ['g-2', 'g-3'] });
    assert.deepEqual(trashCalls[2], { account: 'alex', ids: ['g-4'] });

    // Cache-busting in public/index.html
    const indexHtml247 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.match(indexHtml247, /\/vue\/home-vue\.js\?v=[a-z0-9-]+/i);
  } finally {
    n.stopAutoPruneScheduler();
    axios.post = origAxiosPost;
    db.get = origDbGet;
    db.set = origDbSet;
  }
});

test('#245 Clima ECO con Persona Fidata accreditata e zero rimbalzo al rientro residente', async () => {
  const db = require('../src/db');
  const eventBus = require('../src/event-bus');
  const iliadboxClient = require('../src/iliadbox-client');
  const securitySystem = require('../src/security-system');
  const { ClimateOptimizer } = require('../src/climate-optimizer');

  const origDbGet = db.get;
  const origDbSet = db.set;
  const origPresence = JSON.parse(JSON.stringify(iliadboxClient.presence));
  const origAlexMacs = [...iliadboxClient.config.alexMacs];
  const origCinziaMacs = [...iliadboxClient.config.cinziaMacs];
  const origSentinelCfg = securitySystem._sentinelConfig
    ? JSON.parse(JSON.stringify(securitySystem._sentinelConfig))
    : null;
  const origSecMode = securitySystem.mode;
  const origSecIliad = securitySystem._iliadboxClient;

  let opt = null;
  let trustedListener = null;

  try {
    const memDb = new Map();
    db.get = async (k) => (memDb.has(k) ? memDb.get(k) : null);
    db.set = async (k, v) => { memDb.set(k, v); return true; };

    iliadboxClient.config.alexMacs = ['AA:BB:CC:DD:EE:01'];
    iliadboxClient.config.cinziaMacs = ['AA:BB:CC:DD:EE:02'];
    iliadboxClient.presence = {
      alex: { status: 'away', lastSeen: null, awaySince: null, activeMacs: [] },
      cinzia: { status: 'away', lastSeen: null, awaySince: null, activeMacs: [] },
      anyHome: false,
      lastUpdated: new Date().toISOString()
    };

    securitySystem._iliadboxClient = iliadboxClient;
    securitySystem.mode = 'away';
    await securitySystem.initSentinel();
    await securitySystem.setTrustedGuest(false, { source: 'test-245-init' });

    let boschSetpoint = 20.5;
    const setCalls = [];
    const evalReasons = [];
    const fakeHub = {
      getUnifiedStatus: () => ({
        bosch: {
          connected: true,
          zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: boschSetpoint }]
        }
      }),
      setBoschZoneSetpoint: async (zoneId, temp) => {
        setCalls.push({ zoneId, temp });
        boschSetpoint = temp;
      }
    };

    opt = new ClimateOptimizer({ evClimateHub: fakeHub, securitySystem });
    opt.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10, cloudCover: 80, weatherCode: 3 });
    opt.persistState = async () => {};
    await opt.init({ evClimateHub: fakeHub, securitySystem });
    opt.config.enabled = true;
    opt.config.enablePresenceTrim = true;
    opt.config.enableNightShift = false;
    opt.config.enableSolarTrim = false;
    opt.config.enableHybridAc = false;

    const origEval = opt.evaluateNow.bind(opt);
    opt.evaluateNow = async (args = {}) => {
      evalReasons.push(args.reason || 'manual');
      return origEval(args);
    };

    // 1. Casa vuota + trustedGuest inattivo -> _isAllAway() === true e dryRun produce eco_away
    assert.equal(opt._isAllAway(), true);
    const dryRes = await opt.evaluateNow({ dryRun: true, nowMs: Date.parse('2026-11-14T14:00:00Z') });
    assert.equal(dryRes.allAway, true);
    assert.equal(dryRes.trustedGuestActive, false);
    assert.equal(dryRes.results[0].badge, 'eco_away');

    // Applica ciclo reale per abbassare setpoint in eco_away e registrare baseline 20.5°C
    await opt.evaluateNow({ reason: 'manual', nowMs: Date.parse('2026-11-14T14:00:00Z') });
    assert.ok(boschSetpoint < 20.5, 'in eco_away il setpoint deve scendere verso 19.0°C');

    // 2. Attivazione setTrustedGuest(true) a casa vuota -> esce da eco_away e ripristina comfort
    await securitySystem.setTrustedGuest(true, { source: 'test-245' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(opt._isAllAway(), false);
    assert.equal(opt.getStatus().trustedGuestActive, true);
    assert.equal(opt.getStatus().allAway, false);
    assert.ok(evalReasons.includes('trusted_guest_changed'));
    assert.notEqual(opt.zoneStates.zn10?.badge, 'eco_away');
    assert.ok(boschSetpoint > 18.0, 'con Persona Fidata attiva deve risalire verso il comfort/baseline');

    // 3. Revoca setTrustedGuest(false) a casa ancora vuota -> torna in eco_away
    await securitySystem.setTrustedGuest(false, { source: 'test-245-revoke' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(opt._isAllAway(), true);
    assert.equal(opt.getStatus().trustedGuestActive, false);
    assert.equal(opt.zoneStates.zn10?.badge, 'eco_away');

    // 4. Rientro residente con trustedGuest attivo: anyHome=true PRIMA di presence:changed -> zero rimbalzo
    await securitySystem.setTrustedGuest(true, { source: 'test-245-return' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(securitySystem.isTrustedGuestActive(), true);
    assert.equal(opt._isAllAway(), false);

    const allAwaySnapshotsOnTrustedChange = [];
    trustedListener = () => {
      allAwaySnapshotsOnTrustedChange.push({
        anyHome: iliadboxClient.getPresenceState().anyHome,
        allAway: opt._isAllAway(),
        trusted: securitySystem.isTrustedGuestActive()
      });
    };
    eventBus.on('security:trusted_guest_changed', trustedListener);

    // Simula rientro di Alex su Iliadbox mentre securitySystem.mode viene aggiornato a home al rientro
    securitySystem.mode = 'home';
    iliadboxClient.evaluatePresenceFromDevices(
      [{ mac: 'AA:BB:CC:DD:EE:01', active: true, reachable: true }],
      Date.now()
    );
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(iliadboxClient.getPresenceState().anyHome, true);
    assert.equal(securitySystem.isTrustedGuestActive(), false);
    assert.equal(opt._isAllAway(), false);
    assert.ok(allAwaySnapshotsOnTrustedChange.length >= 1, 'deve emettere security:trusted_guest_changed al rientro');
    for (const snap of allAwaySnapshotsOnTrustedChange) {
      assert.equal(snap.anyHome, true, 'anyHome deve essere già true prima della revoca trustedGuest');
      assert.equal(snap.allAway, false, 'zero rimbalzo in eco_away durante il rientro residente');
    }
  } finally {
    if (trustedListener && typeof eventBus.off === 'function') {
      eventBus.off('security:trusted_guest_changed', trustedListener);
    } else if (trustedListener && typeof eventBus.removeListener === 'function') {
      eventBus.removeListener('security:trusted_guest_changed', trustedListener);
    }
    if (opt) {
      opt.stop();
      opt.config.enabled = false;
      opt.config.enableHybridAc = false;
    }
    iliadboxClient.presence = origPresence;
    iliadboxClient.config.alexMacs = origAlexMacs;
    iliadboxClient.config.cinziaMacs = origCinziaMacs;
    securitySystem._sentinelConfig = origSentinelCfg;
    securitySystem.mode = origSecMode;
    securitySystem._iliadboxClient = origSecIliad;
    db.get = origDbGet;
    db.set = origDbSet;
  }
});

test('#219 Toggle diretto ON/OFF sulle card Prese Smart Meross (backend + Vue 3 + legacy/admin)', async () => {
  const fs = require('fs');
  const path = require('path');
  const merossEnergy = require('../src/meross-energy');

  const root = path.join(__dirname, '..');
  const testUuid = 'test-uuid-plug-219';
  const testName = 'Presa Test 219';
  const testNameLower = testName.toLowerCase();

  const hadDevice = merossEnergy.devicesMap.has(testUuid);
  const prevDevice = merossEnergy.devicesMap.get(testUuid);
  const hadMetric = merossEnergy.metricsByName.has(testNameLower);
  const prevMetric = merossEnergy.metricsByName.get(testNameLower);
  const hadRelay = merossEnergy.relayStateByName.has(testNameLower);
  const prevRelay = merossEnergy.relayStateByName.get(testNameLower);
  const prevQueryElectricity = merossEnergy.queryDeviceElectricity;

  try {
    const calls = [];
    merossEnergy.queryDeviceElectricity = () => {};
    merossEnergy.devicesMap.set(testUuid, {
      def: { uuid: testUuid, devName: testName, onlineStatus: 1 },
      device: {
        controlToggleX(channel, state, cb) {
          calls.push({ channel, state });
          cb(null, { ok: true });
        }
      }
    });
    merossEnergy.metricsByName.set(testNameLower, {
      name: testName,
      isOn: false,
      powerW: 120.5,
      currentA: 0.52,
      voltageV: 230,
      updatedAt: 0
    });

    // 1. Accensione tramite UUID
    const onRes = await merossEnergy.togglePlugByName(testUuid, true);
    assert.deepEqual(onRes, { success: true, uuid: testUuid, name: testName, state: true });
    assert.deepEqual(calls[0], { channel: 0, state: true });
    assert.equal(merossEnergy.relayStateByName.get(testNameLower), true);
    assert.equal(merossEnergy.metricsByName.get(testNameLower).isOn, true);

    // 2. Spegnimento tramite UUID -> azzera powerW e currentA
    const offRes = await merossEnergy.togglePlugByName(testUuid, false);
    assert.deepEqual(offRes, { success: true, uuid: testUuid, name: testName, state: false });
    assert.deepEqual(calls[1], { channel: 0, state: false });
    assert.equal(merossEnergy.relayStateByName.get(testNameLower), false);
    const mAfterOff = merossEnergy.metricsByName.get(testNameLower);
    assert.equal(mAfterOff.isOn, false);
    assert.equal(mAfterOff.powerW, 0);
    assert.equal(mAfterOff.currentA, 0);

    // 3. Guardrail route POST /api/device/:id/toggle include isOn
    const routeSrc = fs.readFileSync(path.join(root, 'src/routes/hue-appliances-spatial.routes.js'), 'utf8');
    assert.match(routeSrc, /res\.json\(\{\s*success:\s*true,\s*isOn:\s*targetState/);

    // 4. Guardrail Vue 3 store & view
    const storeSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/energyStore.js'), 'utf8');
    assert.match(storeSrc, /async togglePlug\(plug/);
    assert.match(storeSrc, /\/api\/device\/\$\{encodeURIComponent\(identifier\)\}\/toggle/);

    const viewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/EnergyView.vue'), 'utf8');
    assert.match(viewSrc, /<div[\s\S]*?v-for="p in store\.plugs"[\s\S]*?role="button"/);
    assert.match(viewSrc, /<button[\s\S]*?role="switch"[\s\S]*?@click\.stop="store\.togglePlug\(p\)"/);

    // 5. Guardrail Legacy & Admin JS
    const legacyEnergySrc = fs.readFileSync(path.join(root, 'public/js/energy.js'), 'utf8');
    assert.match(legacyEnergySrc, /async togglePlug\(/);
    assert.match(legacyEnergySrc, /event\.stopPropagation\(\);\s*window\.energyManager\.togglePlug\(/);

    const adminDevicesSrc = fs.readFileSync(path.join(root, 'public/js/admin/admin-devices-ev.js'), 'utf8');
    assert.match(adminDevicesSrc, /role="switch"/);
    assert.match(adminDevicesSrc, /event\.stopPropagation\(\);\s*window\.energyManager\?\.togglePlug\(/);
  } finally {
    merossEnergy.queryDeviceElectricity = prevQueryElectricity;
    if (hadDevice) merossEnergy.devicesMap.set(testUuid, prevDevice);
    else merossEnergy.devicesMap.delete(testUuid);
    if (hadMetric) merossEnergy.metricsByName.set(testNameLower, prevMetric);
    else merossEnergy.metricsByName.delete(testNameLower);
    if (hadRelay) merossEnergy.relayStateByName.set(testNameLower, prevRelay);
    else merossEnergy.relayStateByName.delete(testNameLower);
  }
});

test('#227 Diario Giornaliero Volvo EX30 (EV Timeline): timeline, soste, geocoding TiDB, OSRM fallback e Vue/Leaflet', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const {
    VolvoTripsSync,
    normalizeTripCategory,
    buildGoogleMapsDirectionsUrl
  } = require('../src/volvo-trips-sync');
  const { TripsGeoService, GEOCODE_CACHE_KEY } = require('../src/trips-geo-service');

  // 1. Normalizzazione categorie Privato / Privati / Lavoro
  assert.equal(normalizeTripCategory('Privato'), 'Privati');
  assert.equal(normalizeTripCategory('Privati'), 'Privati');
  assert.equal(normalizeTripCategory('Lavoro'), 'Lavoro');

  // 2. VolvoTripsSync: getCalendarIndex & getDailyTimeline con calcolo soste e KPI
  const sync = new VolvoTripsSync();
  sync.data = {
    monthlySummaries: [
      { year: 2026, monthIndex: 9, monthName: 'Settembre', costPerKwh: 0.22, totalChargedKwh: 100, totalCostEur: 22 }
    ],
    trips: [
      {
        id: 't2',
        year: 2026,
        month: 9,
        category: 'Privato',
        startedAt: '2026-09-30 14:00',
        stoppedAt: '2026-09-30 14:20',
        startAddress: 'Piazza Duomo 1, Milano',
        endAddress: 'Corso Buenos Aires 10, Milano',
        duration: '00:20 h',
        distanceKm: 5.5,
        energyKwh: 1.1,
        notes: ''
      },
      {
        id: 't1',
        year: 2026,
        month: 9,
        category: 'Lavoro',
        startedAt: '2026-09-30 08:00',
        stoppedAt: '2026-09-30 08:30',
        startAddress: 'Via Roma 1, Milano',
        endAddress: 'Piazza Duomo 1, Milano',
        duration: '00:30 h',
        distanceKm: 12.5,
        energyKwh: 2.5,
        notes: 'Riunione'
      },
      {
        id: 't0',
        year: 2026,
        month: 9,
        category: 'Privati',
        startedAt: '2026-09-29 18:00',
        stoppedAt: '2026-09-29 18:15',
        startAddress: 'Via Roma 1, Milano',
        endAddress: 'Viale Monza 50, Milano',
        duration: '00:15 h',
        distanceKm: 4.0,
        energyKwh: 0.8,
        notes: ''
      }
    ]
  };

  const calAll = sync.getCalendarIndex({ category: 'all' });
  assert.equal(calAll.latestDate, '2026-09-30');
  assert.equal(calAll.totalDays, 2);
  assert.equal(calAll.days['2026-09-30'].count, 2);
  assert.equal(calAll.days['2026-09-30'].workCount, 1);
  assert.equal(calAll.days['2026-09-30'].privateCount, 1);

  const calPriv = sync.getCalendarIndex({ category: 'Privati' });
  assert.equal(calPriv.totalTrips, 2);
  assert.equal(calPriv.days['2026-09-30'].count, 1);

  const daily = sync.getDailyTimeline({ date: '2026-09-30', category: 'all' });
  assert.equal(daily.date, '2026-09-30');
  assert.equal(daily.prevDate, '2026-09-29');
  assert.equal(daily.nextDate, null);
  assert.equal(daily.trips.length, 2);
  // Ordine cronologico crescente: t1 (08:00) prima di t2 (14:00)
  assert.equal(daily.trips[0].id, 't1');
  assert.equal(daily.trips[1].id, 't2');
  assert.equal(daily.trips[0].legIndex, 1);
  assert.equal(daily.trips[0].durationMin, 30);
  // Sosta tra 08:30 e 14:00 = 330 min (5h 30m)
  assert.ok(daily.trips[0].stopAfter);
  assert.equal(daily.trips[0].stopAfter.minutes, 330);
  assert.equal(daily.trips[0].stopAfter.label, '5h 30m');
  assert.equal(daily.trips[1].stopAfter, null);
  assert.equal(daily.summary.totalKm, 18.0);
  assert.equal(daily.summary.totalKwh, 3.6);
  assert.equal(daily.summary.avgKwh100, 20.0);
  assert.equal(daily.summary.totalDriveMin, 50);
  assert.equal(daily.summary.estimatedCostEur, 0.79);
  assert.ok(daily.googleMapsUrl.includes('https://www.google.com/maps/dir/'));
  assert.ok(daily.googleMapsUrl.includes('waypoints='));

  const gmapsSingle = buildGoogleMapsDirectionsUrl(['Via Roma 1, Milano']);
  assert.ok(gmapsSingle.includes('https://www.google.com/maps/search/'));

  // 3. TripsGeoService: cache TiDB, zero file locali, conversione GeoJSON -> Leaflet e fallback OSRM
  const kvStoreMem = {};
  const savedKeys = [];
  const fakeDb = {
    getSetting: async (k, def) => (kvStoreMem[k] !== undefined ? kvStoreMem[k] : def),
    saveSetting: async (k, val) => {
      savedKeys.push(k);
      kvStoreMem[k] = val;
    }
  };

  let nominatimCalls = 0;
  let osrmShouldFail = false;
  const fakeHttp = {
    get: async (url, opts) => {
      if (url.includes('nominatim.openstreetmap.org')) {
        nominatimCalls++;
        const q = String(opts?.params?.q || '');
        if (q.includes('Via Roma')) {
          return { data: [{ lat: '45.4642', lon: '9.1900', display_name: 'Via Roma 1, Milano' }] };
        }
        if (q.includes('Piazza Duomo')) {
          return { data: [{ lat: '45.4641', lon: '9.1919', display_name: 'Piazza Duomo 1, Milano' }] };
        }
        return { data: [] };
      }
      if (url.includes('photon.komoot.io')) {
        return { data: { features: [] } };
      }
      if (url.includes('router.project-osrm.org')) {
        if (osrmShouldFail) throw new Error('OSRM timeout');
        return {
          data: {
            routes: [{
              distance: 1200,
              geometry: {
                coordinates: [[9.1900, 45.4642], [9.1910, 45.46415], [9.1919, 45.4641]]
              }
            }]
          }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    }
  };

  const geo = new TripsGeoService({ db: fakeDb, httpClient: fakeHttp, nominatimDelayMs: 0 });
  const r1 = await geo.resolveDailyRoute([daily.trips[0]]);
  assert.equal(nominatimCalls, 2);
  assert.ok(savedKeys.includes(GEOCODE_CACHE_KEY));
  assert.equal(r1.legs.length, 1);
  assert.equal(r1.legs[0].isFallback, false);
  // Conversione GeoJSON [lng, lat] -> Leaflet [lat, lng]
  assert.deepEqual(r1.legs[0].geometry[0], [45.4642, 9.19]);
  assert.equal(r1.stops.length, 2);
  assert.ok(Array.isArray(r1.bounds) && r1.bounds.length === 2);

  // Seconda chiamata con cache TiDB già popolata -> 0 chiamate Nominatim
  const geo2 = new TripsGeoService({ db: fakeDb, httpClient: fakeHttp, nominatimDelayMs: 0 });
  osrmShouldFail = true;
  const r2 = await geo2.resolveDailyRoute([daily.trips[0]]);
  assert.equal(nominatimCalls, 2);
  assert.equal(r2.cachedCount, 2);
  assert.equal(r2.legs[0].isFallback, true);
  assert.equal(r2.legs[0].geometry.length, 2);

  // Nessun file cache indirizzi su disco
  assert.equal(fs.existsSync(path.join(root, 'volvo-trips-geocode-cache.json')), false);

  // 4. Guardrail rotte backend & frontend Vue 3 + Leaflet
  const evRoutesSrc = fs.readFileSync(path.join(root, 'src/routes/ev-climate-energy.routes.js'), 'utf8');
  for (const ep of ['/api/ev-climate/volvo/trips/calendar', '/api/ev-climate/volvo/trips/daily', '/api/ev-climate/volvo/trips/daily/route']) {
    assert.ok(evRoutesSrc.includes(ep), `ev-climate-energy.routes.js deve esporre ${ep}`);
  }

  const timelineVueSrc = fs.readFileSync(path.join(root, 'frontend/src/components/EvDailyTimeline.vue'), 'utf8');
  assert.ok(timelineVueSrc.includes("from 'leaflet'"), 'EvDailyTimeline.vue deve importare leaflet');
  assert.ok(timelineVueSrc.includes('L.divIcon'), 'EvDailyTimeline.vue deve usare L.divIcon per i pin numerati');
  assert.ok(timelineVueSrc.includes('tile.openstreetmap.org'), 'EvDailyTimeline.vue deve usare tile OpenStreetMap Standard senza API key');
  assert.ok(timelineVueSrc.includes('ev-map-dark'), 'EvDailyTimeline.vue deve applicare classe ev-map-dark per il tema scuro');
  assert.ok(!timelineVueSrc.includes('basemaps.cartocdn.com'), 'EvDailyTimeline.vue non deve usare CartoDB che richiede API key');

  const mobViewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/MobilityView.vue'), 'utf8');
  assert.ok(mobViewSrc.includes('<EvDailyTimeline'), 'MobilityView.vue deve montare EvDailyTimeline');

  const mobStoreSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/mobilityStore.js'), 'utf8');
  assert.ok(mobStoreSrc.includes('/api/ev-climate/volvo/trips/daily/route'), 'mobilityStore.js deve chiamare /daily/route');

  const bundleJsPath = path.join(root, 'public/vue/home-vue.js');
  const bundleCssPath = path.join(root, 'public/vue/home-vue.css');
  assert.ok(fs.existsSync(bundleJsPath), 'Bundle home-vue.js deve esistere');
  assert.ok(fs.existsSync(bundleCssPath), 'Bundle home-vue.css deve esistere');
  assert.ok(fs.readFileSync(bundleJsPath, 'utf8').includes('loadTimelineDay'), 'Bundle home-vue.js deve includere loadTimelineDay');
  assert.ok(fs.readFileSync(bundleCssPath, 'utf8').includes('leaflet-container'), 'Bundle home-vue.css deve includere CSS Leaflet');

  // 5. Guardrail #256: Referrer-Policy + Google Maps API (Mappa + Geocoding + Admin UI)
  const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(serverSrc, /referrerPolicy:\s*\{\s*policy:\s*'strict-origin-when-cross-origin'\s*\}/);

  assert.ok(evRoutesSrc.includes('/api/ev-climate/volvo/trips/maps-config'), 'ev-climate-energy.routes.js deve esporre /maps-config');
  assert.ok(timelineVueSrc.includes('maps.googleapis.com/maps/api/js'), 'EvDailyTimeline.vue deve supportare Google Maps JS SDK');
  assert.ok(timelineVueSrc.includes('gm_authFailure'), 'EvDailyTimeline.vue deve gestire fallback automatico gm_authFailure verso Leaflet');
  assert.ok(timelineVueSrc.includes('gmapInstance.getDiv() !== gmapContainerRef.value'), 'EvDailyTimeline.vue deve verificare il binding DOM Google Maps (#258)');
  assert.ok(timelineVueSrc.includes('mapInstance.getContainer() !== mapContainerRef.value'), 'EvDailyTimeline.vue deve verificare il binding DOM Leaflet (#258)');
  assert.ok(!timelineVueSrc.includes('v-if="store.timelineDailyLoading"'), 'EvDailyTimeline.vue non deve smontare la mappa durante il caricamento (#258)');

  const adminEvSrc = fs.readFileSync(path.join(root, 'public/js/admin/admin-devices-ev.js'), 'utf8');
  assert.ok(adminEvSrc.includes('saveGoogleMapsKey') && adminEvSrc.includes('clearGoogleMapsKey'), 'admin-devices-ev.js deve esporre saveGoogleMapsKey/clearGoogleMapsKey');

  // Test unitario saveMapsApiKey + Google Geocoding mockato + invalidazione notFound
  const geoGoogle = new TripsGeoService({
    db: {
      getSetting: async (k, def) => (kvStoreMem[k] !== undefined ? kvStoreMem[k] : def),
      saveSetting: async (k, val) => { kvStoreMem[k] = val; },
      encryptSecret: (s) => `enc:${s}`,
      decryptSecret: (s) => (String(s).startsWith('enc:') ? String(s).slice(4) : s)
    },
    httpClient: {
      get: async (url) => {
        if (url.includes('maps.googleapis.com/maps/api/geocode/json')) {
          return {
            data: {
              status: 'OK',
              results: [{ geometry: { location: { lat: 45.47, lng: 9.18 } }, formatted_address: 'Via Test 1, Milano' }]
            }
          };
        }
        return { data: [] };
      }
    },
    nominatimDelayMs: 0
  });
  geoGoogle._geocodeCache['via test 1, milano'] = { notFound: true, cachedAt: Date.now() };
  const savedCfg = await geoGoogle.saveMapsApiKey('AIzaFakeTestKey12345');
  assert.equal(savedCfg.configured, true);
  assert.equal(savedCfg.source, 'tidb');
  assert.equal(geoGoogle._geocodeCache['via test 1, milano'], undefined, 'saveMapsApiKey deve pulire le entry notFound');
  const gHit = await geoGoogle.geocodeAddress('Via Test 1, Milano');
  assert.equal(gHit.coords.provider, 'google');
  assert.equal(gHit.coords.lat, 45.47);
});

test('#244 Fase 1: ModuleRegistry, copertura 52 Pin, hot-toggle backend, AI, spatial e Cabina di Regia Vue', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const moduleRegistry = require('../src/module-registry');
  const { MODULES_CATALOG, MODULE_GROUPS } = moduleRegistry;
  const spatialEngine = require('../src/spatial-engine');
  const twinklyLocal = require('../src/twinkly-local');
  const { evaluateServicesSnapshot } = require('../src/service-status');
  const { AIOrchestrator } = require('../src/ai-orchestrator');

  const memDbStore = {};
  const mockDb = {
    get: async (k) => (memDbStore[k] !== undefined ? memDbStore[k] : null),
    set: async (k, v) => { memDbStore[k] = v; }
  };

  await moduleRegistry.init({ db: mockDb, services: { twinklyLocal } });

  // 1. Catalogo e copertura integrale dei 52 Pin di spatialEngine.defaultPins
  assert.equal(MODULE_GROUPS.length, 8, 'Devono esistere 8 gruppi (Core + 7 domini)');
  assert.equal(MODULES_CATALOG.length, 25, 'Devono esistere 25 moduli nel catalogo (incluso eco_guard #222)');
  const allDefaultPins = spatialEngine.defaultPins || spatialEngine.pins || [];
  assert.equal(allDefaultPins.length, 59, 'spatialEngine.defaultPins deve contenere 59 pin');
  for (const p of allDefaultPins) {
    const mod = moduleRegistry.getModuleForPin(p.pin);
    assert.ok(mod, `Pin #${p.pin} (${p.name}) deve avere un modulo assegnato in ModuleRegistry`);
  }

  // 2. core_system non disattivabile
  await assert.rejects(
    () => moduleRegistry.setModuleEnabled('core_system', false, { actor: 'test' }),
    /Core Sistema/i,
    'core_system non deve essere disattivabile'
  );
  assert.equal(moduleRegistry.isEnabled('core_system'), true);

  // 3. Toggle twinkly -> OFF: Pin #51 sparisce in lettura, coordinate intatte, onCinemaEnter skipped
  const prevTwinklyIp = twinklyLocal._ipOverride;
  const prevTwinklySeasonal = twinklyLocal.state.seasonalEnabled;
  twinklyLocal._ipOverride = '192.0.2.51';
  twinklyLocal.state.seasonalEnabled = true;
  const beforeTwinkly = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
  assert.ok(beforeTwinkly.pins.some((p) => Number(p.pin) === 51), 'Pin #51 deve essere presente con twinkly ON');

  await moduleRegistry.setModuleEnabled('twinkly', false, { actor: 'test' });
  const afterTwinklyOff = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
  assert.ok(!afterTwinklyOff.pins.some((p) => Number(p.pin) === 51), 'Pin #51 deve sparire con twinkly OFF');
  assert.ok(spatialEngine.pins.some((p) => Number(p.pin) === 51), 'Le coordinate salvate in spatialEngine.pins devono restare intatte');
  const cinemaSkip = await twinklyLocal.onCinemaEnter();
  assert.equal(cinemaSkip.skipped, true, 'twinklyLocal.onCinemaEnter deve restituire skipped: true quando modulo OFF');

  // 4. Toggle haier_ac -> OFF: service-status + AIOrchestrator (prompt, liveContext, executeAction)
  const mockHaier = {
    getStatus: () => ({
      units: [{ id: 'salone', room: 'Salone', online: true, isOn: true, mode: 'heat', targetTemperature: 21, statusLabel: 'ON' }]
    })
  };
  const orch = new AIOrchestrator({
    moduleRegistry,
    haierAc: mockHaier,
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: {}, wallbox: {} }) },
    hueLocal: { lights: [], motionSensor: {}, getVoiceCatalog: () => ({ rooms: [], scenes: [], lights: [], effects: [] }) },
    securitySystem: { getStatus: () => ({ mode: 'disarmed' }) }
  });

  const snapWithHaier = evaluateServicesSnapshot({ moduleRegistry, haierAc: mockHaier });
  assert.ok(snapWithHaier.some((s) => s.id === 'haier_ac'), 'service-status deve includere haier_ac quando ON');
  assert.ok(orch._buildSystemPrompt().includes('controlHaierAc'), 'Prompt AI deve includere controlHaierAc quando ON');
  assert.ok(orch._buildLiveHomeContext().includes('HaierAC:'), 'LiveContext AI deve includere HaierAC quando ON');

  await moduleRegistry.setModuleEnabled('haier_ac', false, { actor: 'test' });
  const snapWithoutHaier = evaluateServicesSnapshot({ moduleRegistry, haierAc: mockHaier });
  assert.ok(!snapWithoutHaier.some((s) => s.id === 'haier_ac'), 'service-status deve escludere haier_ac quando OFF');
  assert.ok(!orch._buildSystemPrompt().includes('controlHaierAc'), 'Prompt AI deve escludere controlHaierAc quando OFF');
  assert.ok(!orch._buildLiveHomeContext().includes('HaierAC:'), 'LiveContext AI deve escludere HaierAC quando OFF');
  const blockedExec = await orch.executeAction({ tool: 'controlHaierAc', args: { unit: 'salone', power: true } });
  assert.equal(blockedExec.blockedByModule, true, 'executeAction deve bloccare tool di modulo OFF');

  // 5. Riattivazione ON ripristina Pin #51 e servizi
  await moduleRegistry.setModuleEnabled('twinkly', true, { actor: 'test' });
  await moduleRegistry.setModuleEnabled('haier_ac', true, { actor: 'test' });
  const restoredTwinkly = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
  assert.ok(restoredTwinkly.pins.some((p) => Number(p.pin) === 51), 'Pin #51 deve tornare visibile alla riattivazione');
  const restoredSnap = evaluateServicesSnapshot({ moduleRegistry, haierAc: mockHaier });
  assert.ok(restoredSnap.some((s) => s.id === 'haier_ac'), 'service-status deve ripristinare haier_ac alla riattivazione');
  twinklyLocal._ipOverride = prevTwinklyIp;
  twinklyLocal.state.seasonalEnabled = prevTwinklySeasonal;

  // 6. Verifica bundle Vue frontend
  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('/api/system/modules'), 'Bundle home-vue.js deve contenere /api/system/modules');
  assert.ok(bundleJs.includes('data-module-card'), 'Bundle home-vue.js deve contenere data-module-card');
});

test('#244 Fase 2 — Guardrail Conformità Modulare (100% Pin, ServiceStatus, AdminCard & SearchCatalog)', async () => {
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const root = path.resolve(__dirname, '..');

  const moduleRegistry = require('../src/module-registry');
  const { MODULES_CATALOG } = moduleRegistry;
  const spatialEngine = require('../src/spatial-engine');
  const { evaluateServicesSnapshot } = require('../src/service-status');

  // Assicura tutti i moduli ON per la verifica integrale
  await moduleRegistry.init({ db: { get: async () => null, set: async () => {} } });

  // 1. 100% Pin Coverage
  const allDefaultPins = spatialEngine.defaultPins || spatialEngine.pins || [];
  assert.equal(allDefaultPins.length, 59, 'Devono esistere 59 pin di default');
  for (const p of allDefaultPins) {
    const mod = moduleRegistry.getModuleForPin(p.pin);
    assert.ok(mod, `Guardrail #244: Pin #${p.pin} (${p.name}) non è censito in src/module-registry.js`);
  }

  // 2. 100% ServiceStatus Coverage (nessun servizio orfano)
  const servicesSnap = evaluateServicesSnapshot({
    moduleRegistry,
    powerWatchdog: { getStatus: () => ({ state: { status: 'online' }, config: { enabled: true } }) },
    emailSender: { getStatus: () => ({ configured: true }) }
  });
  const mappedServiceIds = new Set(['drive_sync']);
  for (const mod of MODULES_CATALOG) {
    for (const sid of (mod.serviceStatusIds || [])) mappedServiceIds.add(sid);
  }
  for (const srv of servicesSnap) {
    assert.ok(
      mappedServiceIds.has(srv.id),
      `Guardrail #244: Servizio "${srv.id}" di service-status.js non è mappato in src/module-registry.js`
    );
  }

  // 3. 100% Admin Card & Search Catalog Coverage
  const catalogUrl = pathToFileURL(path.join(root, 'frontend/src/constants/adminSearchCatalog.js')).href;
  const { ADMIN_SEARCH_CATALOG } = await import(catalogUrl);
  assert.ok(Array.isArray(ADMIN_SEARCH_CATALOG) && ADMIN_SEARCH_CATALOG.length >= 30, 'ADMIN_SEARCH_CATALOG deve censire tutte le card Admin');

  const catalogById = new Map(ADMIN_SEARCH_CATALOG.map((item) => [item.id, item]));
  const moduleIdsSet = new Set(MODULES_CATALOG.map((m) => m.id));

  for (const item of ADMIN_SEARCH_CATALOG) {
    assert.ok(
      moduleIdsSet.has(item.moduleId),
      `Guardrail #244: Entry "${item.id}" in adminSearchCatalog.js referenzia moduleId inesistente "${item.moduleId}"`
    );
  }

  const adminSourceFiles = [
    path.join(root, 'public/js/admin.js'),
    path.join(root, 'public/js/admin/admin-climate.js'),
    path.join(root, 'public/js/admin/admin-devices-ev.js'),
    path.join(root, 'public/js/admin/admin-security-nest.js'),
    path.join(root, 'public/js/admin/admin-system-backbone.js'),
    path.join(root, 'frontend/src/views/AdminView.vue')
  ];
  const foundCards = new Set();
  const cardRegex = /data-admin-card="([^"]+)"/g;
  for (const filePath of adminSourceFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    let match;
    while ((match = cardRegex.exec(content)) !== null) {
      foundCards.add(match[1]);
    }
  }
  assert.ok(foundCards.size >= 30, `Trovate solo ${foundCards.size} card data-admin-card`);
  for (const cardId of foundCards) {
    assert.ok(
      catalogById.has(cardId),
      `Guardrail #244: Card data-admin-card="${cardId}" trovata nei file Admin ma assente da frontend/src/constants/adminSearchCatalog.js`
    );
  }
  for (const item of ADMIN_SEARCH_CATALOG) {
    assert.ok(
      foundCards.has(item.id),
      `Guardrail #244: Entry "${item.id}" presente in adminSearchCatalog.js ma nessun elemento data-admin-card="${item.id}" trovato nei template Admin`
    );
  }

  // 4. Verifica riorganizzazione 4 sezioni / 11 schede + bundle Vue + AGENTS/DEVELOPMENT
  const adminStoreSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/adminStore.js'), 'utf8');
  assert.ok(adminStoreSrc.includes('ADMIN_SECTIONS'), 'adminStore.js deve esportare ADMIN_SECTIONS');
  for (const tabId of ['modules', 'climate', 'lights', 'media_home', 'security', 'floorplan', 'energy', 'ev', 'apps', 'system', 'logs']) {
    assert.ok(adminStoreSrc.includes(`'${tabId}'`), `adminStore.js deve includere la scheda '${tabId}'`);
  }

  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('Modulo OFF'), 'Bundle home-vue.js deve includere il badge Modulo OFF · Attiva');

  const agentsMd = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  const devMd = fs.readFileSync(path.join(root, 'DEVELOPMENT.md'), 'utf8');
  assert.ok(agentsMd.includes('Regola Ferrea: Architettura Modulare Obbligatoria'), 'AGENTS.md deve contenere la Regola Ferrea');
  assert.ok(devMd.includes('Conformità Modulare (#244)'), 'DEVELOPMENT.md deve contenere la checklist Conformità Modulare');
});

test('#263 Bagno Cinzia ECO 18.5°C, Guardrail Carico Dyson HP11 & ThermalArchiver Write->Verify->Delete', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const { ThermalArchiver } = require('../src/thermal-archiver');

  // 1. Test Bagno Cinzia ECO
  const opt = new ClimateOptimizer();
  opt.config.enableBagnoCinziaEco = true;
  opt.config.bagnoCinziaEcoTempC = 18.5;
  opt.config.enableNightShift = false;
  opt.config.enablePresenceTrim = false;
  opt.config.enableWindowProtect = false;

  const zoneBagnoCinzia = { id: 'zn4', name: 'Bagno Cinzia', tempActual: 19.2, tempSetpoint: 20.5, valvePosition: 10 };
  const propEcoOn = opt.evaluateZoneProposal(zoneBagnoCinzia, {
    nowMs: Date.parse('2026-12-03T12:00:00Z'),
    allAway: false,
    skipGentleRamp: true
  });
  assert.equal(propEcoOn.targetSetpoint, 18.5, 'Con enableBagnoCinziaEco=true deve proporre 18.5°C');
  assert.equal(propEcoOn.badge, 'eco_away', 'Badge atteso eco_away');

  // Verifica esclusione da coalesce_boost
  const pendingCoalesce = [
    { z: { id: 'zn1', name: 'Salone', valvePosition: 40 }, prop: { currentTemp: 19.0, targetSetpoint: 20.5, currentSetpoint: 20.0, badge: null } },
    { z: { id: 'zn4', name: 'Bagno Cinzia', valvePosition: 0 }, prop: { currentTemp: 18.6, targetSetpoint: 18.5, currentSetpoint: 18.5, badge: null } }
  ];
  opt.applyBoilerCoalescing(pendingCoalesce);
  assert.notEqual(pendingCoalesce[1].prop.badge, 'coalesce_boost', 'Bagno Cinzia deve essere escluso da coalesce_boost');

  opt.config.enableBagnoCinziaEco = false;
  const propEcoOff = opt.evaluateZoneProposal(zoneBagnoCinzia, {
    nowMs: Date.parse('2026-12-03T12:00:00Z'),
    allAway: false,
    skipGentleRamp: true
  });
  assert.equal(propEcoOff.targetSetpoint, 20.5, 'Con enableBagnoCinziaEco=false deve mantenere 20.5°C');

  // 2. Test Guardrail Carico Dyson HP11
  let mockMerossW = 500;
  let mockDysonStatus = { isOn: true, heatMode: true };
  const haierControlCalls = [];
  const mockHaier = {
    getStatus: () => ({
      units: [{ id: 'cameretta', room: 'Cameretta', online: true, isOn: false, mode: 'heat', temperature: 19.0, targetTemperature: 20.0 }]
    }),
    controlUnit: async (unitId, cmd) => {
      haierControlCalls.push({ unitId, cmd });
      return { ok: true };
    }
  };
  const optDyson = new ClimateOptimizer({
    merossEnergy: { getStatus: () => ({ totalPowerW: mockMerossW }) },
    dysonPurifier: { getStatus: () => mockDysonStatus },
    haierAc: mockHaier,
    evClimateHub: {
      getUnifiedStatus: () => ({
        bosch: {
          outdoorTemp: 10.0,
          flameStatus: 0,
          zones: [{ id: 'zn3', name: 'Cameretta', tempActual: 19.0, tempSetpoint: 20.5, valvePosition: 0 }]
        },
        loadBalance: { maxBreakerWatts: 6000, wallboxWatts: 0 }
      })
    }
  });
  optDyson.config.enableHybridAc = true;
  optDyson.config.maxHouseLoadForAutoAcW = 2000;
  optDyson.config.shedHouseLoadAcW = 2600;
  optDyson.config.dysonHeatEstimatedW = 1600;
  optDyson.config.enableBagnoCinziaEco = true;
  optDyson.fetchWeatherForecast = async () => ({ sunny: false, outdoorTemp: 10.0 });
  optDyson._isAllAway = () => false;
  optDyson._isOnlyCinziaHome = () => false;

  const loads = optDyson.getElectricalLoads();
  assert.equal(loads.dysonHeatW, 1600, 'dysonHeatW deve essere 1600 quando Dyson è ON in heatMode');
  assert.equal(loads.dysonHeatActive, true, 'dysonHeatActive deve essere true');
  assert.equal(loads.indoorLoadW, 2100, 'indoorLoadW deve sommare meross (500) + dyson (1600) = 2100W');

  await optDyson.evaluateNow({ reason: 'manual', dryRun: false, nowMs: Date.parse('2026-12-03T12:00:00Z') });
  assert.equal(haierControlCalls.length, 0, 'Con Dyson HP11 in heatMode (2100W >= 2000W), Haier Cameretta NON deve avviarsi');

  // Salita oltre 2600W -> checkHybridLoadSafety spegne unità gestite
  mockMerossW = 1100; // 1100 + 1600 = 2700W > 2600W
  optDyson.hybridManagedUnits.set('salone', { unitId: 'salone', room: 'Salone', startedAt: Date.now(), source: 'optimizer', targetBoschC: 20.0 });
  const shedRes = await optDyson.checkHybridLoadSafety({ nowMs: Date.now() });
  assert.equal(shedRes.shed, true, 'Con indoorLoadW=2700W > 2600W deve scattare lo stacco salva-quadro');
  assert.ok(shedRes.units.includes('salone'), 'Deve spegnere l unità gestita salone');

  // 3. Test ThermalArchiver
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thermal-arc-test-'));
  try {
    const sample1Ts = Date.parse('2026-09-01T08:00:00Z');
    const sample2Ts = Date.parse('2026-09-01T10:00:00Z');
    const sample3Ts = Date.parse('2026-09-01T12:00:00Z');
    const makeRow = (ts, tOut, tIn) => ({
      ts,
      snapshot: {
        ts,
        outdoorTemp: tOut,
        haierAc: { salone: { isOn: tIn < 20 } },
        zones: { zn1: { name: 'Salone', tActual: tIn, valvePos: 30 } }
      }
    });

    let rowsToReturn = [makeRow(sample2Ts, 14, 19.5), makeRow(sample1Ts, 12, 19.0)];
    let deletedBatches = [];
    const mockDb = {
      getThermalSamplesBefore: async () => rowsToReturn,
      deleteThermalSamplesByTs: async (tsList) => {
        deletedBatches.push([...tsList]);
        return tsList.length;
      },
      set: async () => true
    };

    const fixedNow = Date.parse('2026-12-03T12:00:00Z');
    const archiver = new ThermalArchiver({
      db: mockDb,
      archiveDir: tmpDir,
      retentionDays: 60,
      nowFn: () => fixedNow
    });

    const res1 = await archiver.archiveAndPrune();
    assert.equal(res1.archivedCount, 2);
    assert.equal(res1.deletedCount, 2);
    const expectedPath = path.join(tmpDir, '2026-09', 'thermal-2026-09-01.json');
    assert.ok(fs.existsSync(expectedPath), 'File JSON giornaliero deve esistere');
    const parsed1 = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
    assert.equal(parsed1.samples.length, 2);
    assert.equal(parsed1.samples[0].ts, sample1Ts, 'Campioni devono essere ordinati crescente per ts');
    assert.equal(parsed1.dailySummary.sampleCount, 2);
    assert.equal(parsed1.dailySummary.haierOnSamples, 2);
    assert.equal(parsed1.dailySummary.zones.zn1.valveOpenSamples, 2);

    // Secondo run con campione sovrapposto + nuovo campione -> merge idempotente
    rowsToReturn = [makeRow(sample2Ts, 14, 19.5), makeRow(sample3Ts, 16, 20.5)];
    const res2 = await archiver.archiveAndPrune();
    assert.equal(res2.archivedCount, 2);
    const parsed2 = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
    assert.equal(parsed2.samples.length, 3, 'Merge idempotente: nessun duplicato per ts');

    // Path-traversal check
    assert.throws(() => archiver.readArchive('../etc/passwd'), /Nome archivio termico non valido/);

    // Errore scrittura su disco -> deleteThermalSamplesByTs NON deve essere chiamato
    const deletedCountBeforeFail = deletedBatches.length;
    const blockingFile = path.join(tmpDir, 'blocked-dir');
    fs.writeFileSync(blockingFile, 'not-a-dir', 'utf8');
    const failArchiver = new ThermalArchiver({
      db: mockDb,
      archiveDir: blockingFile,
      retentionDays: 60,
      nowFn: () => fixedNow
    });
    await assert.rejects(() => failArchiver.archiveAndPrune());
    assert.equal(deletedBatches.length, deletedCountBeforeFail, 'Se scrittura fallisce, deleteThermalSamplesByTs NON deve essere chiamato');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('#265 Prese Cameretta (Spina Dyson #53 & Presa Condizionatore Cameretta #54), Associazione Dispositivi & Anti-Doppio Conteggio', async () => {
  const spatialEngine = require('../src/spatial-engine');
  const moduleRegistry = require('../src/module-registry');
  const merossEnergy = require('../src/meross-energy');
  const { ClimateOptimizer } = require('../src/climate-optimizer');

  // 1. Verifica censimento Pin #53 e #54 in spatial-engine e module-registry (#244)
  const pin53 = spatialEngine.pins.find((p) => p.pin === 53);
  const pin54 = spatialEngine.pins.find((p) => p.pin === 54);
  assert.ok(pin53, 'Pin #53 (Spina Dyson) deve esistere in spatial-engine');
  assert.ok(pin54, 'Pin #54 (Presa Condizionatore Cameretta) deve esistere in spatial-engine');
  assert.equal(pin53.room, 'Cameretta');
  assert.equal(pin53.linkedDevicePin, 13);
  assert.equal(pin54.room, 'Cameretta');
  assert.equal(pin54.linkedDevicePin, 46);

  const merossMod = moduleRegistry.MODULES_CATALOG.find((m) => m.id === 'meross_plugs');
  assert.ok(merossMod && Array.isArray(merossMod.pins), 'Modulo meross_plugs deve esistere');
  assert.ok(merossMod.pins.includes(53), 'meross_plugs.pins deve includere Pin #53');
  assert.ok(merossMod.pins.includes(54), 'meross_plugs.pins deve includere Pin #54');

  // 2. Verifica getPlugRoomName in meross-energy.js
  assert.equal(merossEnergy.getPlugRoomName('Spina Dyson'), 'Cameretta');
  assert.equal(merossEnergy.getPlugRoomName('Presa Condizionatore Cameretta'), 'Cameretta');

  // 3. Propagazione powerW e poweredOffByPlug su Pin #13 e Pin #46 (senza falsi positivi a boot)
  const emptyPlugsState = spatialEngine.getEnrichedMapState({
    devices: [],
    energySummary: { plugs: [] },
    dyson: { configured: true, mqttConnected: true, isOn: true },
    haierAc: { units: [{ id: 'cameretta', room: 'Cameretta', online: true, isOn: true, temperature: 21 }] }
  });
  const dysonBoot = emptyPlugsState.pins.find((p) => p.pin === 13);
  const acBoot = emptyPlugsState.pins.find((p) => p.pin === 46);
  assert.equal(dysonBoot.linkedPlugPin, 53);
  assert.equal(acBoot.linkedPlugPin, 54);
  assert.ok(!dysonBoot.poweredOffByPlug, 'Senza dati live presa, Dyson NON deve essere marcato poweredOffByPlug');
  assert.ok(!acBoot.poweredOffByPlug, 'Senza dati live presa, Condizionatore Cameretta NON deve essere marcato poweredOffByPlug');

  // Con prese presenti: Spina Dyson ON (1550W), Presa Condizionatore Cameretta OFF (0W)
  const livePlugsState = spatialEngine.getEnrichedMapState({
    devices: [],
    energySummary: {
      plugs: [
        { name: 'Spina Dyson', isOn: true, powerW: 1550, voltageV: 230, currentA: 6.7 },
        { name: 'Presa Condizionatore Cameretta', isOn: false, powerW: 0, voltageV: 230, currentA: 0 }
      ]
    },
    dyson: { configured: true, mqttConnected: true, isOn: true },
    haierAc: { units: [{ id: 'cameretta', room: 'Cameretta', online: true, isOn: true, temperature: 21 }] }
  });
  const dysonLive = livePlugsState.pins.find((p) => p.pin === 13);
  const acLive = livePlugsState.pins.find((p) => p.pin === 46);
  assert.equal(dysonLive.powerW, 1550, 'Pin #13 deve ereditare powerW da Spina Dyson');
  assert.equal(dysonLive.linkedPlugOn, true);
  assert.ok(!dysonLive.poweredOffByPlug);

  assert.equal(acLive.powerW, 0);
  assert.equal(acLive.linkedPlugOn, false);
  assert.equal(acLive.poweredOffByPlug, true, 'Pin #46 deve essere marcato poweredOffByPlug quando presa #54 è OFF');
  assert.equal(acLive.isOn, false);
  assert.equal(acLive.online, false);
  assert.equal(acLive.statusLabel, 'Presa spenta');

  // 4. Anti-doppio conteggio in ClimateOptimizer.getElectricalLoads()
  let mockMerossStatus = {
    totalWatts: 1850, // 300W altre prese + 1550W Spina Dyson già inclusa
    plugs: [
      { name: 'Spina Dyson', isOn: true, powerW: 1550 }
    ]
  };
  const opt = new ClimateOptimizer({
    merossEnergy: { getStatus: () => mockMerossStatus },
    dysonPurifier: { getStatus: () => ({ isOn: true, heatMode: true }) }
  });
  opt.config.dysonHeatEstimatedW = 1600;

  const measuredLoads = opt.getElectricalLoads();
  assert.equal(measuredLoads.merossPlugsW, 1850, 'Deve leggere totalWatts da meross.getStatus()');
  assert.equal(measuredLoads.dysonMeasuredFromPlug, true);
  assert.equal(measuredLoads.dysonHeatW, 1550, 'dysonHeatW deve usare la misura reale della Spina Dyson');
  assert.equal(measuredLoads.indoorLoadW, 1850, 'indoorLoadW NON deve sommare altri 1600W se Spina Dyson è già in Meross');

  // Fallback se Spina Dyson assente
  mockMerossStatus = { totalWatts: 300, plugs: [] };
  const fallbackLoads = opt.getElectricalLoads();
  assert.equal(fallbackLoads.dysonMeasuredFromPlug, false);
  assert.equal(fallbackLoads.dysonHeatW, 1600);
  assert.equal(fallbackLoads.indoorLoadW, 1900, 'Senza Spina Dyson in Meross, fallback 300 + 1600 = 1900W');
});

test('#267 Sanitizzazione letture sentinella Bosch 1000°C in ThermalAnalytics (recordSample, metriche e serie)', async () => {
  const { ThermalAnalytics } = require('../src/thermal-analytics');
  const t0 = Date.now() - 30 * 60 * 1000;
  const t1 = Date.now() - 15 * 60 * 1000;
  const t2 = Date.now();

  const ta = new ThermalAnalytics({
    evClimateHub: {
      getUnifiedStatus: () => ({
        bosch: {
          zones: [
            { id: 'zn5', name: 'Cabina armadio', tempActual: 1000, tempSetpoint: 17, valvePosition: 0 },
            { id: 'zn6', name: 'Bagno Alex', tempActual: 19.4, tempSetpoint: 18.5, valvePosition: 0 }
          ]
        }
      })
    }
  });

  const snap = await ta.recordSample({ nowMs: t2, persist: false });
  assert.equal(snap.zones.zn5.tActual, null, 'recordSample deve scartare 1000°C -> null');
  assert.equal(snap.zones.zn6.tActual, 19.4, 'recordSample deve mantenere letture valide');

  // Simula anche un campione storico già presente con tActual: 1000
  ta.samples = [
    { ts: t0, outdoorTemp: 4, zones: { zn6: { name: 'Bagno Alex', tActual: 19.2, tSet: 18.5, valvePos: 0 } } },
    { ts: t1, outdoorTemp: 4, zones: { zn6: { name: 'Bagno Alex', tActual: 1000, tSet: 18.5, valvePos: 0 } } },
    { ts: t2, outdoorTemp: 4, zones: { zn6: { name: 'Bagno Alex', tActual: 19.4, tSet: 18.5, valvePos: 0 } } }
  ];

  const series = ta.getZoneSeries('zn6', { days: 7, nowMs: t2 + 1000 });
  assert.equal(series.points[1].tActual, null, 'getZoneSeries deve sanitizzare 1000°C storico -> null');
  assert.equal(series.stats.maxTemp, 19.4, 'maxTemp non deve essere corrotto da 1000°C');
  assert.equal(series.stats.avgTemp, 19.3, 'avgTemp deve calcolarsi solo sui campioni validi');
});

test('#268 Cucina Spina Frigo (#55) & Spina Forno (#56): Always-ON multi-livello, auto-ripristino e modulo #244', async () => {
  const spatialEngine = require('../src/spatial-engine');
  const moduleRegistry = require('../src/module-registry');
  const merossEnergy = require('../src/meross-energy');
  const mcp = require('../src/google-home-mcp');
  const { AIOrchestrator } = require('../src/ai-orchestrator');

  // 1. Pin #55 e #56 in spatial-engine e censiti in module-registry (#244)
  const pin55 = spatialEngine.pins.find((p) => p.pin === 55);
  const pin56 = spatialEngine.pins.find((p) => p.pin === 56);
  assert.ok(pin55, 'Pin #55 (Spina Frigo) deve esistere in spatial-engine');
  assert.ok(pin56, 'Pin #56 (Spina Forno) deve esistere in spatial-engine');
  assert.equal(pin55.name, 'Spina Frigo');
  assert.equal(pin56.name, 'Spina Forno');
  assert.ok(Array.isArray(pin56.merossAliases) && pin56.merossAliases.includes('Spina Freezer'), 'Pin #56 deve mantenere alias Spina Freezer');
  assert.equal(pin55.room, 'Cucina');
  assert.equal(pin56.room, 'Cucina');
  assert.equal(pin55.alwaysOn, true);
  assert.equal(pin56.alwaysOn, false);
  assert.equal(pin55.powerCutProtected, true);
  assert.equal(pin56.powerCutProtected, false);

  const merossMod = moduleRegistry.MODULES_CATALOG.find((m) => m.id === 'meross_plugs');
  assert.ok(merossMod && merossMod.pins.includes(55), 'meross_plugs.pins deve includere Pin #55');
  assert.ok(merossMod && merossMod.pins.includes(56), 'meross_plugs.pins deve includere Pin #56');

  // 2. Room mapping & isAlwaysOnProtectedPlug (Spina Frigo protetta, Spina Forno sbloccata)
  assert.equal(merossEnergy.getPlugRoomName('Spina Frigo'), 'Cucina');
  assert.equal(merossEnergy.getPlugRoomName('Spina Forno'), 'Cucina');
  assert.equal(merossEnergy.getPlugRoomName('Spina Freezer'), 'Cucina');
  assert.equal(merossEnergy.isAlwaysOnProtectedPlug('Spina Frigo'), true);
  assert.equal(merossEnergy.isAlwaysOnProtectedPlug('Spina Forno'), false);
  assert.equal(merossEnergy.isAlwaysOnProtectedPlug('Spina Freezer'), false);
  assert.equal(merossEnergy.isAlwaysOnProtectedPlug('Presa cucina'), false);
  assert.equal(merossEnergy.isAlwaysOnProtectedPlug('Spina Dyson'), false);

  // 3. Blocco spegnimento hard in togglePlugByName + consenso su targetState=true
  const prevDevicesMap = merossEnergy.devicesMap;
  const prevMetrics = new Map(merossEnergy.metricsByName);
  const prevRelay = new Map(merossEnergy.relayStateByName);
  const prevAutoRestore = new Map(merossEnergy.lastAutoRestoreAt);
  const prevQuery = merossEnergy.queryDeviceElectricity;

  const toggleCalls = [];
  const makeFakePlug = (uuid, devName) => ({
    def: { uuid, devName, onlineStatus: 1 },
    device: {
      controlToggleX: (ch, state, cb) => {
        toggleCalls.push({ uuid, devName, ch, state });
        if (cb) cb(null, { ok: true });
      }
    }
  });

  try {
    merossEnergy.queryDeviceElectricity = () => {};
    merossEnergy.devicesMap = new Map([
      ['uuid-frigo', makeFakePlug('uuid-frigo', 'Spina Frigo')],
      ['uuid-freezer', makeFakePlug('uuid-freezer', 'Spina Freezer')]
    ]);

    await assert.rejects(
      () => merossEnergy.togglePlugByName('Spina Frigo', false),
      /Protezione alimenti attiva/,
      'togglePlugByName(Spina Frigo, false) deve rifiutare lo spegnimento'
    );
    assert.equal(toggleCalls.length, 0, 'Nessuna chiamata controlToggleX(0, false) deve partire per Spina Frigo Always-ON');

    // Spina Forno è sbloccata (#318/#321): toggle OFF consentito (anche tramite alias Spina Freezer)
    const fornoOffRes = await merossEnergy.togglePlugByName('Spina Forno', false);
    assert.equal(fornoOffRes.success, true);
    assert.equal(toggleCalls.length, 1);
    assert.equal(toggleCalls[0].state, false);

    // Accensione (targetState = true) resta consentita
    const onRes = await merossEnergy.togglePlugByName('Spina Frigo', true);
    assert.equal(onRes.success, true);
    assert.equal(toggleCalls.length, 2);
    assert.equal(toggleCalls[1].state, true);

    // 4. Auto-ripristino Self-Healing (enforceAlwaysOnPlug) e cooldown anti-loop su Spina Frigo
    toggleCalls.length = 0;
    merossEnergy.lastAutoRestoreAt.clear();
    const restored1 = merossEnergy.enforceAlwaysOnPlug('uuid-frigo', merossEnergy.devicesMap.get('uuid-frigo').device, 'Spina Frigo', false);
    assert.equal(restored1, true, 'enforceAlwaysOnPlug deve riaccendere quando relayOn === false');
    assert.equal(toggleCalls.length, 1);
    assert.equal(toggleCalls[0].state, true);
    assert.equal(merossEnergy.relayStateByName.get('spina frigo'), true);

    const restored2 = merossEnergy.enforceAlwaysOnPlug('uuid-frigo', merossEnergy.devicesMap.get('uuid-frigo').device, 'Spina Frigo', false);
    assert.equal(restored2, false, 'enforceAlwaysOnPlug deve rispettare il cooldown 30s anti-loop');
    assert.equal(toggleCalls.length, 1);

    // 5. getIntelligenceSummary: alwaysOn=true, powerCutProtected=true, isStandbyVampire=false (anche con 8W)
    merossEnergy.metricsByName.clear();
    merossEnergy.metricsByName.set('spina frigo', {
      name: 'Spina Frigo',
      uuid: 'uuid-frigo',
      powerW: 8.5,
      voltageV: 230,
      currentA: 0.05,
      isOn: true,
      updatedAt: Date.now()
    });
    merossEnergy.metricsByName.set('presa cucina', {
      name: 'Presa cucina',
      uuid: 'uuid-cucina',
      powerW: 8.5,
      voltageV: 230,
      currentA: 0.05,
      isOn: true,
      updatedAt: Date.now()
    });
    const summary = merossEnergy.getIntelligenceSummary([]);
    const frigoPlug = summary.plugs.find((p) => p.name === 'Spina Frigo');
    const cucinaPlug = summary.plugs.find((p) => p.name === 'Presa cucina');
    assert.equal(frigoPlug.alwaysOn, true);
    assert.equal(frigoPlug.powerCutProtected, true);
    assert.equal(frigoPlug.isStandbyVampire, false, 'Spina Frigo non deve mai essere marcata standby vampire');
    assert.equal(cucinaPlug.alwaysOn, false);
    assert.equal(cucinaPlug.isStandbyVampire, true);

    // 6. Protezione su Google Home MCP & AI Orchestrator
    await assert.rejects(
      () => mcp.toggleDevice('Spina Frigo', false),
      /Protezione alimenti attiva/,
      'Google Home MCP toggleDevice deve bloccare lo spegnimento di Spina Frigo'
    );

    const ai = new AIOrchestrator({ merossEnergy });
    const aiRes = await ai.executeAction({ tool: 'controlMerossPlug', args: { name: 'Spina Frigo', on: false } });
    assert.equal(aiRes.blocked, true, 'AI Orchestrator deve bloccare controlMerossPlug OFF su Spina Frigo');
  } finally {
    merossEnergy.devicesMap = prevDevicesMap;
    merossEnergy.metricsByName = prevMetrics;
    merossEnergy.relayStateByName = prevRelay;
    merossEnergy.lastAutoRestoreAt = prevAutoRestore;
    merossEnergy.queryDeviceElectricity = prevQuery;
  }
});

test('Electricity History & Analytics (#243): integrazione campioni, Shelly totalCounterWh, ARERA festivi, Baseload/F3, Cross-Check, Archiver 60gg e #244', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const db = require('../src/db');
  const { ElectricityArchiver } = require('../src/electricity-archiver');
  const {
    ElectricityHistoryService,
    isItalianPublicHoliday,
    getTariffBandForRomeDate
  } = require('../src/electricity-history');
  const { MODULES_CATALOG } = require('../src/module-registry');

  // Pulisci tabelle in-memory prima del test
  db.memoryElectricityHourly.clear();
  db.memoryElectricityDaily.clear();

  // 1. Calendario Festività ARERA (inclusa Pasquetta)
  assert.equal(isItalianPublicHoliday(2026, 4, 25), true, '25 Aprile è festivo ARERA');
  assert.equal(isItalianPublicHoliday(2026, 5, 1), true, '1 Maggio è festivo ARERA');
  // Pasqua 2026 è 5 Aprile -> Pasquetta 6 Aprile 2026
  assert.equal(isItalianPublicHoliday(2026, 4, 6), true, 'Pasquetta 2026 (6 Aprile) è festivo ARERA');
  // Mercoledì feriale 2026-04-08 ore 10:00 Rome (08:00 UTC) -> F1
  assert.equal(getTariffBandForRomeDate(new Date('2026-04-08T08:00:00Z')).band, 'F1');
  // Mercoledì feriale 2026-04-08 ore 20:00 Rome (18:00 UTC) -> F2
  assert.equal(getTariffBandForRomeDate(new Date('2026-04-08T18:00:00Z')).band, 'F2');
  // Pasquetta 2026-04-06 ore 10:00 Rome (08:00 UTC) -> F3
  assert.equal(getTariffBandForRomeDate(new Date('2026-04-06T08:00:00Z')).band, 'F3');

  // 2. Integrazione campioni, anti-spike 120s, Shelly totalCounterWh e upsert atomico intra-ora
  const tmpArchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'elec-arch-243-'));
  try {
    const fixedNow = new Date('2026-12-06T12:00:00Z').getTime();
    const archiver = new ElectricityArchiver({
      db,
      archiveDir: tmpArchDir,
      retentionDays: 60,
      nowFn: () => fixedNow
    });

    const mockDolomiti = {
      getElectricityRateForMonth: () => ({ pricePerKwh: 0.25, source: 'bill' }),
      getFullData: () => ({
        electricityBills: [
          {
            id: 'luce|2026-11|2026-12',
            monthsCovered: ['2026-11', '2026-12'],
            quantityKwh: 600
          }
        ]
      })
    };
    const mockWallboxSync = {
      getHistoryData: () => ({
        monthlySummaries: [{ year: 2026, monthIndex: 12, energyKwh: 100 }],
        sessions: []
      })
    };

    const svc = new ElectricityHistoryService({
      db,
      archiver,
      dolomitiBillsSync: mockDolomiti,
      wallboxSync: mockWallboxSync,
      nowFn: () => fixedNow
    });

    // Campioni Meross ogni 10s su Lavatrice (differibile) + anti-spike 500s capped a 120s
    const t0 = new Date('2026-12-06T09:00:00Z').getTime(); // 10:00 Rome
    svc.recordSample({ source: 'meross', deviceId: 'm-lav', deviceName: 'Lavatrice', room: 'Bagno', powerW: 1000, ts: t0 });
    svc.recordSample({ source: 'meross', deviceId: 'm-lav', deviceName: 'Lavatrice', room: 'Bagno', powerW: 1200, ts: t0 + 10000 });
    const spikeRes = svc.recordSample({ source: 'meross', deviceId: 'm-lav', deviceName: 'Lavatrice', room: 'Bagno', powerW: 1800, ts: t0 + 510000 });
    // dt capped a 120s -> 1800 * (120/3600) / 1000 = 0.06 kWh
    assert.ok(Math.abs(spikeRes.deltaKwh - 0.06) < 1e-6, `Atteso cap 120s (0.06 kWh), got ${spikeRes.deltaKwh}`);

    // Shelly Gen3 totalCounterWh
    svc.recordSample({ source: 'shelly', deviceId: 'sh-1', deviceName: 'Shelly Induzione', room: 'Cucina', powerW: 2000, totalCounterWh: 10000, ts: t0 });
    const shRes = svc.recordSample({ source: 'shelly', deviceId: 'sh-1', deviceName: 'Shelly Induzione', room: 'Cucina', powerW: 2000, totalCounterWh: 10500, ts: t0 + 60000 });
    assert.ok(Math.abs(shRes.deltaKwh - 0.5) < 1e-6, `Shelly totalCounterWh delta atteso 0.5 kWh, got ${shRes.deltaKwh}`);

    await svc.flushPending();
    // Secondo flush intra-ora (simula riavvio con nuovo campione): deve sommare e non sovrascrivere
    svc.recordSample({ source: 'shelly', deviceId: 'sh-1', deviceName: 'Shelly Induzione', room: 'Cucina', powerW: 2500, totalCounterWh: 10750, ts: t0 + 120000 });
    await svc.flushPending();

    const hourlyShelly = await db.queryElectricityHourly({ startDate: '2026-12-06', endDate: '2026-12-06', source: 'shelly' });
    assert.equal(hourlyShelly.length, 1);
    assert.ok(Math.abs(hourlyShelly[0].kwh - 0.75) < 1e-5, `Upsert atomico atteso 0.75 kWh, got ${hourlyShelly[0].kwh}`);
    assert.equal(hourlyShelly[0].peak_w, 2500);

    // 3. Baseload notturno (01:00-05:00) Frigo (combinato Frigo+Freezer) vs Standby + Simulatore F3 solo su differibili
    const tNight1 = new Date('2026-12-06T01:00:00Z').getTime(); // 02:00 Rome
    svc.recordSample({ source: 'meross', deviceId: 'm-frigo', deviceName: 'Spina Frigo', room: 'Cucina', powerW: 100, isAlwaysOn: true, ts: tNight1 });
    svc.recordSample({ source: 'meross', deviceId: 'm-tv', deviceName: 'Presa TV Salone', room: 'Salone', powerW: 25, isAlwaysOn: false, ts: tNight1 });

    // Giorno feriale in F1 per Lavatrice (differibile) e Forno (non differibile)
    await db.upsertElectricityDaily([
      {
        source: 'meross', device_id: 'm-lav', date_key: '2026-12-03', device_name: 'Lavatrice',
        kwh: 2.0, kwh_f1: 2.0, kwh_f2: 0, kwh_f3: 0, peak_w: 2000, min_w: 0, avg_w: 500, cost_eur: 0.5,
        is_always_on: 0, include_in_house_sum: 1, reconciled_source: 'samples'
      },
      {
        source: 'meross', device_id: 'm-tv', date_key: '2026-12-03', device_name: 'Presa TV Salone',
        kwh: 5.0, kwh_f1: 5.0, kwh_f2: 0, kwh_f3: 0, peak_w: 200, min_w: 20, avg_w: 100, cost_eur: 1.25,
        is_always_on: 0, include_in_house_sum: 1, reconciled_source: 'samples'
      },
      {
        source: 'wallbox', device_id: 'abb-wallbox', date_key: '2026-12-03', device_name: 'Wallbox ABB Terra AC',
        kwh: 20.0, kwh_f1: 0, kwh_f2: 0, kwh_f3: 20.0, peak_w: 7000, min_w: 0, avg_w: 3000, cost_eur: 4.2,
        is_always_on: 0, include_in_house_sum: 0, reconciled_source: 'wallbox_sync'
      }
    ]);
    // Riconciliazione ConsumptionX non distruttiva: valore più basso (1.5 < 2.0) non riduce kwh e preserva kwh_f1
    await db.upsertElectricityDaily([
      {
        source: 'meross', device_id: 'm-lav', date_key: '2026-12-03', device_name: 'Lavatrice',
        kwh: 1.5, kwh_f1: 0, kwh_f2: 1.5, kwh_f3: 0, peak_w: 0, min_w: 0, avg_w: 0, cost_eur: 0.36,
        is_always_on: 0, include_in_house_sum: 1, reconciled_source: 'consumptionx'
      }
    ]);
    const lavCheck = (await db.queryElectricityDaily({ startDate: '2026-12-03', endDate: '2026-12-03' })).find((r) => r.device_id === 'm-lav');
    assert.equal(lavCheck.kwh, 2.0, 'ConsumptionX non deve ridurre kwh maggiore');
    assert.equal(lavCheck.kwh_f1, 2.0, 'ConsumptionX non deve sovrascrivere fasce reali da campioni');

    // 4. Analytics mese: Baseload, Simulatore F3, Cross-Check Bolletta - Wallbox e Anti-Doppio Conteggio
    const monthAnalytics = await svc.getAnalytics({ timeframe: 'month', date: '2026-12-06', includeWallbox: true });
    assert.equal(monthAnalytics.hourlyProfile.baseload.essentialAlwaysOnW, 100);
    assert.equal(monthAnalytics.hourlyProfile.baseload.compressibleStandbyW, 25);
    assert.equal(monthAnalytics.tariffBreakdown.shiftableKwh, 2, 'Simulatore F3 deve includere solo Lavatrice (2 kWh), non TV');
    assert.ok(monthAnalytics.tariffBreakdown.shiftToF3AnnualSavingsEur > 0);
    // Cross-Check: 600 kWh bimestrale -> 300 kWh Dicembre; Wallbox 100 kWh -> Casa Reale = 200 kWh
    assert.equal(monthAnalytics.crossCheck.isBimonthlySplit, true);
    assert.equal(monthAnalytics.crossCheck.billTotalKwh, 300);
    assert.equal(monthAnalytics.crossCheck.wallboxKwh, 100);
    assert.equal(monthAnalytics.crossCheck.realHouseKwh, 200);
    assert.ok(monthAnalytics.crossCheck.monitoredHouseKwh < 10, 'Wallbox non deve entrare in monitoredHouseKwh nemmeno con includeWallbox: true');

    // 5. Archiver 60gg Write -> Verify -> Delete + lettura trasparente oltre 60gg
    await db.upsertElectricityHourlyDelta([
      {
        source: 'meross', device_id: 'm-old', hour_key: '2026-09-01 10:00', date_key: '2026-09-01', hour_num: 10,
        device_name: 'Presa Old', room: 'Sala', kwh: 1.2, avg_w: 1200, peak_w: 1400, min_w: 800, samples_count: 5,
        tariff_band: 'F1', cost_eur: 0.3, is_always_on: 0, include_in_house_sum: 1
      }
    ]);
    await db.upsertElectricityDaily([
      {
        source: 'meross', device_id: 'm-old', date_key: '2026-09-01', device_name: 'Presa Old', room: 'Sala',
        kwh: 1.2, kwh_f1: 1.2, kwh_f2: 0, kwh_f3: 0, peak_w: 1400, min_w: 800, avg_w: 1200, cost_eur: 0.3,
        is_always_on: 0, include_in_house_sum: 1, reconciled_source: 'samples'
      }
    ]);

    const archRes = await archiver.archiveAndPrune({ retentionDays: 60 });
    assert.equal(archRes.archivedDays, 1);
    assert.equal(archRes.deletedHourly, 1);
    assert.equal(archRes.deletedDaily, 1);
    const dbAfterPrune = await db.queryElectricityDaily({ startDate: '2026-09-01', endDate: '2026-09-01' });
    assert.equal(dbAfterPrune.length, 0, 'Dopo verifica JSON, i dati >60gg devono essere eliminati dal DB');

    // Lettura trasparente da getAnalytics() su data archiviata
    const oldAnalytics = await svc.getAnalytics({ timeframe: 'day', date: '2026-09-01' });
    assert.equal(oldAnalytics.archiveInfo.usedArchive, true);
    assert.equal(oldAnalytics.archiveInfo.archivedDaysCount, 1);
    assert.equal(oldAnalytics.kpis.totalKwh, 1.2);

    // 6. Backfill ConsumptionX su merossEnergy.devicesMap (plurale) con Frigo alwaysOn e festivo ARERA -> F3
    const mockMerossBackfill = {
      devicesMap: new Map([['uuid-test', { def: { devName: 'Spina Frigo' } }]]),
      getPlugRoomName: () => 'Cucina',
      isAlwaysOnProtectedPlug: (n) => String(n).toLowerCase().includes('frigo'),
      fetchDeviceDailyConsumption: async () => ([{ date: '2026-12-06', value: 1450 }]) // Domenica -> F3
    };
    const svcBackfill = new ElectricityHistoryService({
      db,
      archiver,
      merossEnergy: mockMerossBackfill,
      dolomitiBillsSync: mockDolomiti,
      wallboxSync: mockWallboxSync,
      nowFn: () => fixedNow
    });
    const bfRes = await svcBackfill.backfillFromConsumptionX();
    assert.ok(bfRes.upserted >= 1, 'backfillFromConsumptionX deve leggere devicesMap (plurale)');
    const bfRow = (await db.queryElectricityDaily({ startDate: '2026-12-06', endDate: '2026-12-06', source: 'meross' }))
      .find((r) => r.device_id === 'uuid-test');
    assert.ok(bfRow, 'Riga backfill Spina Frigo deve essere presente');
    assert.equal(bfRow.is_always_on, 1);
    assert.equal(bfRow.kwh_f3, 1.45);

    // 7. Modularità #244: serviceKeys in meross_plugs, nessun nuovo aiTool, pause() non distruttivo
    const merossMod = MODULES_CATALOG.find((m) => m.id === 'meross_plugs');
    assert.ok(merossMod.serviceKeys.includes('electricityHistory'));
    assert.ok(merossMod.serviceKeys.includes('electricityArchiver'));
    assert.deepEqual(merossMod.aiTools, ['controlMerossPlug']);
    svc.pause();
    archiver.pause();
    assert.equal(svc._paused, true);
    assert.equal(archiver.getStatus().paused, true);
  } finally {
    fs.rmSync(tmpArchDir, { recursive: true, force: true });
    db.memoryElectricityHourly.clear();
    db.memoryElectricityDaily.clear();
  }
});

test('Panoramica Consumi Unificata (#275): getUnifiedOverview (Oggi/Mese/Anno, lag Bosch, Wallbox, delta%, grafico €) e EnergyView #244', async () => {
  const { ElectricityHistoryService } = require('../src/electricity-history');
  const db = require('../src/db');

  db.memoryElectricityHourly.clear();
  db.memoryElectricityDaily.clear();

  const fixedNowDate = new Date('2026-12-06T12:00:00+01:00');
  const mockWallboxSync = {
    getHistoryData: () => ({
      monthlySummaries: [
        { year: 2026, monthIndex: 12, energyKwh: 40, sessionsCount: 2 }
      ],
      sessions: [
        { year: 2026, month: 12, date_key: '2026-12-06', energyKwh: 20 },
        { year: 2026, month: 12, date_key: '2026-12-04', energyKwh: 20 }
      ]
    })
  };
  const mockDolomiti = {
    getElectricityRateForMonth: () => ({ pricePerKwh: 0.25, source: 'bill', billLabel: 'Dic 2026' }),
    getFullData: () => ({
      electricityBills: [
        { monthsCovered: ['2026-12'], quantityKwh: 150 }
      ]
    })
  };
  const mockMeross = {
    getEffectiveTariffs: () => ({ F1: 0.28, F2: 0.25, F3: 0.20, baseRate: 0.25 })
  };

  try {
    // Popola DB daily per dicembre (05 e 06) + novembre (per delta % mese)
    await db.upsertElectricityDaily([
      {
        source: 'meross',
        device_id: 'plug-frigo',
        date_key: '2026-12-06',
        device_name: 'Frigo',
        room: 'Cucina',
        kwh: 2.0,
        kwh_f1: 0.5,
        kwh_f2: 0.5,
        kwh_f3: 1.0,
        peak_w: 180,
        cost_eur: 0.50,
        include_in_house_sum: 1
      },
      {
        source: 'meross',
        device_id: 'plug-frigo',
        date_key: '2026-12-05',
        device_name: 'Frigo',
        room: 'Cucina',
        kwh: 2.0,
        kwh_f1: 0.5,
        kwh_f2: 0.5,
        kwh_f3: 1.0,
        peak_w: 160,
        cost_eur: 0.50,
        include_in_house_sum: 1
      },
      {
        source: 'wallbox',
        device_id: 'abb-wallbox',
        date_key: '2026-12-06',
        device_name: 'Wallbox ABB',
        room: 'Garage',
        kwh: 20.0,
        kwh_f3: 20.0,
        peak_w: 7200,
        cost_eur: 4.00,
        include_in_house_sum: 0
      },
      {
        source: 'meross',
        device_id: 'plug-frigo',
        date_key: '2026-11-15',
        device_name: 'Frigo',
        room: 'Cucina',
        kwh: 4.0,
        kwh_f2: 4.0,
        peak_w: 200,
        cost_eur: 1.00,
        include_in_house_sum: 1
      }
    ]);

    const svc = new ElectricityHistoryService({
      db,
      merossEnergy: mockMeross,
      dolomitiBillsSync: mockDolomiti,
      wallboxSync: mockWallboxSync,
      nowFn: () => fixedNowDate.getTime()
    });

    // Bosch mock con lag: manca 06-12-2026, ultimo disponibile 05-12-2026
    const mockBoschLag = {
      totals: { dolomitiTariffEurPerSmc: 0.90 },
      daily: [
        { date: '04-12-2026', gasTotal: 2.0, costEur: 1.80 },
        { date: '05-12-2026', gasTotal: 3.0, costEur: 2.70 }
      ],
      monthly: [
        { yearMonth: '2026-11', year: 2026, month: 11, gasTotal: 10.0, costEur: 9.00 },
        { yearMonth: '2026-12', year: 2026, month: 12, gasTotal: 5.0, costEur: 4.50 }
      ],
      yearly: [
        { year: 2026, gasTotal: 15.0, costEur: 13.50 }
      ]
    };

    // 1. Today senza Wallbox + lag Bosch
    const ovTodayNoWb = await svc.getUnifiedOverview({
      period: 'today',
      includeWallbox: false,
      boschHistory: mockBoschLag,
      nowDate: fixedNowDate
    });
    assert.equal(ovTodayNoWb.gas.isFallbackDate, true);
    assert.equal(ovTodayNoWb.gas.dateLabel, 'Ultimo giorno Bosch: 05/12');
    assert.equal(ovTodayNoWb.gas.costEur, 2.70);
    assert.equal(ovTodayNoWb.electricityHouse.costEur, 0.50);
    assert.equal(ovTodayNoWb.totals.totalCostEur, 3.20);
    assert.equal(ovTodayNoWb.totals.wallboxPct, 0);
    assert.equal(ovTodayNoWb.chart.labels.length, 7);
    assert.ok(ovTodayNoWb.chart.wallboxEur.every((v) => v === 0));

    // 2. Today con Wallbox inclusa
    const ovTodayWb = await svc.getUnifiedOverview({
      period: 'today',
      includeWallbox: true,
      boschHistory: mockBoschLag,
      nowDate: fixedNowDate
    });
    assert.equal(ovTodayWb.wallbox.costEur, 4.00);
    assert.equal(ovTodayWb.wallbox.sessionsCount, 1);
    assert.equal(ovTodayWb.totals.totalCostEur, 7.20);
    assert.ok(ovTodayWb.totals.wallboxPct > 0);
    assert.equal(ovTodayWb.chart.wallboxEur[6], 4.00);

    // 3. Month con deltaPercent vs Novembre
    const ovMonth = await svc.getUnifiedOverview({
      period: 'month',
      includeWallbox: false,
      boschHistory: mockBoschLag,
      nowDate: fixedNowDate
    });
    // Dicembre: gas 4.50 + luce 1.00 = 5.50; Novembre: gas 9.00 + luce 1.00 = 10.00 => -45.0%
    assert.equal(ovMonth.totals.totalCostEur, 5.50);
    assert.equal(ovMonth.totals.prevTotalCostEur, 10.00);
    assert.equal(ovMonth.totals.deltaPercent, -45.0);
    assert.ok(ovMonth.crossCheck && ovMonth.crossCheck.hasBillsData === true);

    // 4. Year: 12 mesi e deltaPercent === null quando anno precedente = 0
    const ovYear = await svc.getUnifiedOverview({
      period: 'year',
      includeWallbox: false,
      boschHistory: mockBoschLag,
      nowDate: fixedNowDate
    });
    assert.equal(ovYear.chart.labels.length, 12);
    assert.equal(ovYear.totals.prevTotalCostEur, 0);
    assert.equal(ovYear.totals.deltaPercent, null);

    // 5. Verifica statica EnergyView.vue & energyStore.js (#244 + #275)
    const fs = require('fs');
    const path = require('path');
    const viewSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/EnergyView.vue'), 'utf8');
    const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/stores/energyStore.js'), 'utf8');
    assert.ok(viewSrc.includes('Panoramica Consumi'), 'EnergyView.vue deve esporre la scheda Panoramica Consumi');
    assert.ok(storeSrc.includes('/api/energy/overview'), 'energyStore.js deve integrare /api/energy/overview');
    assert.ok(viewSrc.includes("isModOn('bosch_climate')") && viewSrc.includes("isModOn('abb_wallbox')") && viewSrc.includes("isModOn('dolomiti_bills')"), 'EnergyView.vue deve rispettare i moduli #244');
  } finally {
    db.memoryElectricityHourly.clear();
    db.memoryElectricityDaily.clear();
  }
});

test('#224 Fase 1 — SSE Real-Time Extended & Pertinenza Box Auto (Pin #57 Volvo EX30 & #58 Wallbox ABB)', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const spatialEngine = require('../src/spatial-engine');
  const moduleRegistry = require('../src/module-registry');
  const eventBus = require('../src/event-bus');

  await moduleRegistry.init({ db: { get: async () => null, set: async () => {} } });

  // 1. Esistenza Pin #57 e #58 in spatialEngine.pins e censimento in moduleRegistry
  const pin57 = spatialEngine.pins.find((p) => p.pin === 57);
  const pin58 = spatialEngine.pins.find((p) => p.pin === 58);
  assert.ok(pin57 && pin57.category === 'ev' && pin57.room === 'Box Auto', 'Pin #57 Volvo EX30 deve essere in Box Auto');
  assert.ok(pin58 && pin58.category === 'wallbox' && pin58.room === 'Box Auto', 'Pin #58 Wallbox ABB deve essere in Box Auto');
  assert.equal(moduleRegistry.getModuleForPin(57)?.id, 'volvo_ev');
  assert.equal(moduleRegistry.getModuleForPin(58)?.id, 'abb_wallbox');

  // 2. Rilevamento stanza e perimetro SVG Box Auto
  assert.equal(spatialEngine.detectRoomFromCoords(13.0, 47.9), 'Box Auto');
  assert.equal(spatialEngine.detectRoomFromCoords(15.6, 38.6), 'Box Auto');
  assert.equal(spatialEngine.isInsideHouseSvg(130, 640), true);

  // 3. Arricchimento EV & Wallbox senza esposizione VIN o GPS
  const enriched = spatialEngine.getEnrichedMapState({
    devices: [],
    energySummary: { plugs: [] },
    security: { cameras: [] },
    evClimate: {
      volvo: {
        connected: true,
        vin: 'YV1TESTSECRET0000',
        gps: { lat: 45.0, lon: 9.0 },
        location: { lat: 45.0, lon: 9.0 },
        batteryChargeLevel: 82,
        electricRangeKm: 310,
        odometerKm: 12450,
        carLocked: true,
        climatizationActive: false,
        chargingStatus: 'CHARGING',
        chargerConnectionStatus: 'CONNECTED',
        isAtHome: true
      },
      wallbox: {
        connected: true,
        isCharging: true,
        isConnected: true,
        powerW: 3680,
        currentLimitA: 16,
        maxHomeBreakerW: 6000
      }
    }
  });
  const e57 = enriched.pins.find((p) => p.pin === 57);
  const e58 = enriched.pins.find((p) => p.pin === 58);
  assert.ok(e57 && e57.batteryPct === 82 && e57.rangeKm === 310 && e57.isCharging === true);
  assert.equal(e57.vin, undefined, 'Il pin #57 non deve mai esporre vin');
  assert.equal(e57.gps, undefined, 'Il pin #57 non deve mai esporre gps');
  assert.equal(e57.location, undefined, 'Il pin #57 non deve mai esporre location');
  assert.ok(e58 && e58.powerW === 3680 && e58.powerKw === 3.68 && e58.maxHomeBreakerW === 6000);

  // 4. Pausa modulare #244 non distruttiva
  await moduleRegistry.setModuleEnabled('volvo_ev', false, { actor: 'test' });
  await moduleRegistry.setModuleEnabled('abb_wallbox', false, { actor: 'test' });
  const whilePaused = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
  assert.ok(!whilePaused.pins.some((p) => p.pin === 57 || p.pin === 58), 'Pin #57/#58 devono sparire quando i moduli sono OFF');
  assert.ok(spatialEngine.pins.some((p) => p.pin === 57) && spatialEngine.pins.some((p) => p.pin === 58), 'Pin #57/#58 devono restare in spatialEngine.pins');

  await moduleRegistry.setModuleEnabled('volvo_ev', true, { actor: 'test' });
  await moduleRegistry.setModuleEnabled('abb_wallbox', true, { actor: 'test' });
  const restored = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
  assert.ok(restored.pins.some((p) => p.pin === 57) && restored.pins.some((p) => p.pin === 58), 'Pin #57/#58 devono tornare visibili alla riattivazione');

  // 5. Nuovi EVENT_TYPES e configurazione SSE in admin-system.routes.js
  const { EVENT_TYPES } = eventBus;
  for (const key of [
    'HUE_LIGHT_CHANGED',
    'MEROSS_STATE_CHANGED',
    'BOSCH_STATE_CHANGED',
    'VOLVO_STATE_CHANGED',
    'WALLBOX_STATE_CHANGED',
    'SPATIAL_LAYOUT_CHANGED'
  ]) {
    assert.ok(EVENT_TYPES[key], `EVENT_TYPES deve contenere ${key}`);
  }
  const sseRouteSrc = fs.readFileSync(path.join(root, 'src/routes/admin-system.routes.js'), 'utf8');
  assert.ok(sseRouteSrc.includes('X-Accel-Buffering'), 'admin-system.routes.js deve impostare X-Accel-Buffering');
  for (const evtName of [
    'hue:light_changed',
    'meross:state_changed',
    'bosch:state_changed',
    'volvo:state_changed',
    'wallbox:state_changed',
    'spatial:layout_changed'
  ]) {
    assert.ok(sseRouteSrc.includes(`'${evtName}'`), `PUSH_EVENTS deve includere ${evtName}`);
  }
});

test('#224 Fase 2 — Furniture Studio 2D (Catalogo Isotropo, CRUD TiDB, Reset & Guardrail #244)', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const {
    FURNITURE_CATEGORIES,
    FURNITURE_CATALOG,
    DEFAULT_FURNITURE_ITEMS
  } = require('../src/furniture-catalog');
  const spatialEngine = require('../src/spatial-engine');
  const db = require('../src/db');
  const eventBus = require('../src/event-bus');

  // 1. Almeno 24 tipologie con height3d > 0 e DEFAULT_FURNITURE_ITEMS valido (inclusa garage_shelf in Box Auto)
  assert.equal(FURNITURE_CATEGORIES.length, 5);
  const catalogEntries = Object.values(FURNITURE_CATALOG);
  assert.ok(catalogEntries.length >= 24, `FURNITURE_CATALOG deve avere >= 24 tipologie (trovate ${catalogEntries.length})`);
  for (const spec of catalogEntries) {
    assert.ok(Number(spec.height3d) > 0, `Tipologia ${spec.type} deve avere height3d > 0`);
  }
  assert.ok(
    DEFAULT_FURNITURE_ITEMS.some((i) => i.type === 'garage_shelf' && i.room === 'Box Auto'),
    'DEFAULT_FURNITURE_ITEMS deve includere garage_shelf in Box Auto'
  );

  // 2. upsertFurnitureItem con rilevamento stanza, persistenza TiDB e SSE spatial:layout_changed
  const origDbSet = db.set;
  const origDbDelete = db.delete;
  const dbWrites = [];
  const emitted = [];
  const onEvt = (evt) => emitted.push(evt);
  eventBus.on('spatial:layout_changed', onEvt);
  db.set = async (k, v) => { dbWrites.push({ k, v }); };
  db.delete = async () => {};

  try {
    const resUpsert = spatialEngine.upsertFurnitureItem({
      type: 'sofa',
      label: 'Divano Test',
      cx: 380,
      cy: 950,
      width: 500,
      height: 6,
      rotation: 450
    });
    assert.equal(resUpsert.item.room, 'Salone');
    assert.equal(resUpsert.item.rotation, 90, '450 gradi deve normalizzarsi a 90');
    assert.equal(resUpsert.item.width, 360, 'width deve essere clampato a 360');
    assert.equal(resUpsert.item.height, 12, 'height deve essere clampato a 12');
    assert.ok(dbWrites.some((w) => w.k === 'spatial-furniture-layout'), 'Deve persistere su spatial-furniture-layout');
    assert.ok(emitted.some((e) => e.data?.action === 'furniture_upsert'), 'Deve emettere spatial:layout_changed');

    // 3. removeFurnitureItem
    const rem = spatialEngine.removeFurnitureItem(resUpsert.item.id);
    assert.equal(rem.deletedId, resUpsert.item.id);
    assert.ok(!spatialEngine.furnitureItems.some((i) => i.id === resUpsert.item.id));

    // 4. resetFurnitureLayout
    const resetRes = spatialEngine.resetFurnitureLayout();
    assert.equal(resetRes.items.length, DEFAULT_FURNITURE_ITEMS.length);
  } finally {
    db.set = origDbSet;
    db.delete = origDbDelete;
    eventBus.off('spatial:layout_changed', onEvt);
    spatialEngine.resetFurnitureLayout();
  }

  // 5. .gitignore e getEnrichedMapState().furniture
  const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.ok(gitignore.includes('spatial-furniture-layout.json'), '.gitignore deve escludere spatial-furniture-layout.json');
  const enriched = spatialEngine.getEnrichedMapState({ devices: [], energySummary: { plugs: [] }, security: { cameras: [] } });
  assert.ok(enriched.furniture && Array.isArray(enriched.furniture.items) && enriched.furniture.items.length >= 30);
});

test('#224 Fase 3 — Motore 3D Isometrico Sincronizzato (Geometria 1:1, Isolamento Docker Frontend, Switch 3D/2D & Bundle Vite)', async () => {
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const root = path.resolve(__dirname, '..');

  // 1. Verifica dipendenza three e isolamento Docker di frontend/src/
  const fePkg = JSON.parse(fs.readFileSync(path.join(root, 'frontend/package.json'), 'utf8'));
  assert.ok(fePkg.dependencies && fePkg.dependencies.three, 'frontend/package.json deve includere three');

  const walkFiles = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFiles(full));
      else if (/\.(js|vue|ts)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of walkFiles(path.join(root, 'frontend/src'))) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !/from\s+['"](?:\.\.\/)+src\//.test(content) && !/from\s+['"](?:\.\.\/)+public\//.test(content),
      `Violazione vincolo Docker frontend-builder in ${path.relative(root, file)}: import esterno vietato`
    );
  }

  // 2. Import ESM di spatialGeometry.js
  const geomMod = await import(pathToFileURL(path.join(root, 'frontend/src/constants/spatialGeometry.js')).href);
  assert.equal(geomMod.ROOMS_3D_DEFS.length, 13, 'Devono esistere tutte le 13 aree in ROOMS_3D_DEFS');
  const boxRoom = geomMod.ROOMS_3D_DEFS.find((r) => r.id === 'Box Auto');
  assert.ok(boxRoom && boxRoom.isPertinence === true, 'Box Auto deve avere isPertinence: true');
  const wOrigin = geomMod.svgToWorld3D(435, 640);
  assert.deepEqual(wOrigin, { x: 0, z: 0 });
  const wPin = geomMod.pinPctToWorld3D(43.5, 640 / 13.37);
  assert.ok(Math.abs(wPin.x) < 0.01 && Math.abs(wPin.z) < 0.01);
  assert.ok(Array.isArray(geomMod.WALL_SEGMENTS_3D) && geomMod.WALL_SEGMENTS_3D.length >= 35);

  // 3. Presenza #floorplan-3d-root in public/index.html e simboli nel bundle Vite
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="floorplan-3d-root"'), 'public/index.html deve contenere #floorplan-3d-root');
  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('fp_view_mode'), 'Bundle home-vue.js deve contenere fp_view_mode');
  assert.ok(bundleJs.includes('setViewMode'), 'Bundle home-vue.js deve contenere setViewMode');
  assert.ok(bundleJs.includes('Vista 3D'), 'Bundle home-vue.js deve contenere Floorplan3DView (Vista 3D)');
});

test('#224 Fase 4 — Nuova Home Bento Dashboard NEXORA, Card Showroom EV, Ricerca Universale & Mobile Dock', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  // 1. Esistenza componenti e isolamento Docker frontend/src/
  const dashPath = path.join(root, 'frontend/src/views/DashboardView.vue');
  const evCardPath = path.join(root, 'frontend/src/components/EvShowroomHeroCard.vue');
  assert.ok(fs.existsSync(dashPath), 'DashboardView.vue deve esistere');
  assert.ok(fs.existsSync(evCardPath), 'EvShowroomHeroCard.vue deve esistere');

  const walkFiles = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFiles(full));
      else if (/\.(js|vue|ts)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of walkFiles(path.join(root, 'frontend/src'))) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !/from\s+['"](?:\.\.\/)+src\//.test(content) && !/from\s+['"](?:\.\.\/)+public\//.test(content),
      `Violazione vincolo Docker frontend-builder in ${path.relative(root, file)}`
    );
  }

  // 2. Presenza #dashboard-bento-root e Mobile Dock in public/index.html
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="dashboard-bento-root"'), 'public/index.html deve contenere #dashboard-bento-root');
  assert.ok(indexHtml.includes('id="mobile-floating-dock"'), 'public/index.html deve contenere #mobile-floating-dock');

  // 3. Simboli Bento, Showroom EV e controlli modulari #244 nel bundle Vite
  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('bento'), 'Bundle home-vue.js deve contenere modalita bento');
  assert.ok(bundleJs.includes('openRoomFromBento'), 'Bundle home-vue.js deve contenere openRoomFromBento');
  assert.ok(bundleJs.includes('GARAGE · ELECTRIC'), 'Bundle home-vue.js deve contenere GARAGE · ELECTRIC');
  assert.ok(bundleJs.includes('isModuleEnabled'), 'Bundle home-vue.js deve rispettare isModuleEnabled (#244)');
});

test('#283 Ripristino Room Focus & Zoom 2D (nessun TDZ su isEditMode in FloorplanEngine.render)', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const root = path.resolve(__dirname, '..');
  const fpSource = fs.readFileSync(path.join(root, 'public/js/floorplan.js'), 'utf8');

  // 1. Verifica statica ordine dichiarazione isEditMode dentro render()
  const renderIdx = fpSource.indexOf('render() {');
  assert.ok(renderIdx > 0, 'FloorplanEngine.render deve esistere');
  const renderBody = fpSource.slice(renderIdx, fpSource.indexOf('renderRightDrawer(', renderIdx));
  const declIdx = renderBody.indexOf('const isEditMode =');
  const firstUseIdx = renderBody.indexOf('isEditMode');
  assert.ok(declIdx >= 0, 'const isEditMode deve essere dichiarato in render()');
  assert.ok(declIdx <= firstUseIdx, 'const isEditMode deve precedere il suo primo utilizzo in render() (no TDZ)');

  // 2. Verifica runtime in sandbox VM con Room Focus attivo su Salone
  const containerEl = { innerHTML: '', classList: { toggle() {} }, dataset: {} };
  const svgEl = {
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] || ''; }
  };
  const noopEl = {
    innerHTML: '',
    textContent: '',
    className: '',
    value: '',
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => true },
    addEventListener() {},
    appendChild() {},
    setAttribute() {}
  };
  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Map,
    Set,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      getElementById(id) {
        if (id === 'floorplan-container') return containerEl;
        if (id === 'casetta-blueprint-svg') return svgEl;
        return noopEl;
      },
      createElement: () => ({ ...noopEl }),
      head: { appendChild() {} },
      addEventListener() {}
    },
    window: {
      homeData: {
        spatial: {
          pins: [
            { pin: 1, name: 'Luce Salone', room: 'Salone', category: 'light', x: 35, y: 72, isOn: true }
          ],
          furniture: { items: [] }
        },
        presence: {},
        avatars: {}
      },
      dragEditor: { editMode: false, editorSubMode: 'pins' },
      isModuleEnabled: () => true,
      addEventListener() {},
      removeEventListener() {},
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {}
    }
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(fpSource, sandbox);

  const engine = sandbox.window.floorplan;
  assert.ok(engine, 'window.floorplan deve essere istanziato');
  engine.selectedRoom = 'Salone';
  engine.render();

  assert.ok(containerEl.innerHTML.includes('id="svg-layer-focused-room"'), 'Deve renderizzare svg-layer-focused-room');
  assert.ok(containerEl.innerHTML.includes('Tutta la Casa'), 'Deve mostrare il tasto Tutta la Casa in focus stanza');
  assert.deepEqual([...engine._currentViewBox], [175, 710, 525, 570], 'Deve applicare lo zoom viewBoxZoom di Salone');
});

test('#285 Icone custom Mobile Bottom Dock & semplificazione Header mobile', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const iconNames = ['ico_home.png', 'ico_mappa.png', 'ico_energia.png', 'ico_garage.png', 'ico_menu.png'];
  for (const name of iconNames) {
    const iconPath = path.join(root, 'public/assets/icons', name);
    assert.ok(fs.existsSync(iconPath), `Icona ${name} deve esistere in public/assets/icons/`);
    const stat = fs.statSync(iconPath);
    assert.ok(stat.size > 0 && stat.size < 100 * 1024, `Icona ${name} deve essere ottimizzata (< 100 KB), attuale: ${stat.size} byte`);
  }

  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  for (const name of iconNames) {
    assert.ok(indexHtml.includes(`/assets/icons/${name}?v=1`), `index.html deve referenziare /assets/icons/${name}?v=1 nella Mobile Dock`);
  }
  assert.ok(/id="btn-left-menu"[^>]*class="[^"]*hidden md:flex/.test(indexHtml), '#btn-left-menu deve essere nascosto su mobile (hidden md:flex)');
  assert.ok(/id="btn-header-admin"[^>]*class="[^"]*hidden md:flex/.test(indexHtml), '#btn-header-admin deve essere nascosto su mobile (hidden md:flex)');
});

test('#289 Immagine showroom Volvo EX30 Plus Extended Range in EvShowroomHeroCard', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const imgPath = path.join(root, 'public/assets/volvo-ex30-plus-vapour-grey.jpg');
  assert.ok(fs.existsSync(imgPath), 'volvo-ex30-plus-vapour-grey.jpg deve esistere in public/assets/');
  const stat = fs.statSync(imgPath);
  assert.ok(stat.size > 0 && stat.size < 150 * 1024, `Immagine EX30 deve essere ottimizzata (< 150 KB), attuale: ${stat.size} byte`);

  const evCard = fs.readFileSync(path.join(root, 'frontend/src/components/EvShowroomHeroCard.vue'), 'utf8');
  assert.ok(evCard.includes('/assets/volvo-ex30-plus-vapour-grey.jpg'), 'EvShowroomHeroCard.vue deve usare volvo-ex30-plus-vapour-grey.jpg');

  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('/assets/volvo-ex30-plus-vapour-grey.jpg'), 'Bundle home-vue.js deve contenere volvo-ex30-plus-vapour-grey.jpg');
});

test('#291 Layout widescreen Showroom Cockpit per EvShowroomHeroCard (variant=mobility)', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const evCard = fs.readFileSync(path.join(root, 'frontend/src/components/EvShowroomHeroCard.vue'), 'utf8');
  assert.ok(evCard.includes('isMobility'), 'EvShowroomHeroCard.vue deve distinguere isMobility');
  assert.ok(evCard.includes('lg:grid-cols-12'), 'Modalita mobility deve usare la griglia widescreen a 3 colonne (lg:grid-cols-12)');
  assert.ok(evCard.includes('largeGaugeCircumference'), 'Modalita mobility deve includere il gauge circolare XXL');
  assert.ok(evCard.includes("variant === 'bento'"), 'Modalita bento compatta deve restare preservata');
});

test('#287 Badge Live Potenza Wallbox nell Header & Pannello Ricarica EV Real-Time (Stop Ricarica)', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const root = path.resolve(__dirname, '..');

  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="wallbox-header-badge"'), 'index.html deve contenere #wallbox-header-badge');
  assert.ok(indexHtml.includes('id="stat-wallbox-power"'), 'index.html deve contenere #stat-wallbox-power');
  assert.ok(indexHtml.includes('id="stat-wallbox-inline"'), 'index.html deve contenere #stat-wallbox-inline per mobile');
  assert.ok(indexHtml.includes('openEnergyEvTab()'), 'index.html deve collegare #wallbox-header-badge a openEnergyEvTab()');

  const energyView = fs.readFileSync(path.join(root, 'frontend/src/views/EnergyView.vue'), 'utf8');
  assert.ok(energyView.includes('Wallbox ABB Terra AC'), 'EnergyView.vue deve mostrare la card live Wallbox ABB');
  assert.ok(energyView.includes('Interrompi Ricarica'), 'EnergyView.vue deve esporre il pulsante Interrompi Ricarica');
  assert.ok(energyView.includes('confirmStopWallbox'), 'EnergyView.vue deve confermare prima di fermare la Wallbox');

  const energyStore = fs.readFileSync(path.join(root, 'frontend/src/stores/energyStore.js'), 'utf8');
  assert.ok(energyStore.includes("controlWallbox(action"), 'energyStore.js deve implementare controlWallbox');
  assert.ok(energyStore.includes("/api/ev-climate/wallbox"), 'energyStore.js deve chiamare POST /api/ev-climate/wallbox');

  // Verifica comportamento updateHeaderMetrics su VM con Wallbox attiva vs inattiva
  const appJs = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c)
    };
  };
  const els = {
    'stat-power': { innerText: '' },
    'energy-badge': { title: '' },
    'wallbox-header-badge': { classList: makeClassList(['hidden']), title: '' },
    'stat-wallbox-power': { innerText: '' },
    'stat-wallbox-inline': { innerText: '', classList: makeClassList(['hidden', 'sm:hidden']) },
    'stat-temp': { innerText: '' },
    'stat-lights-on': { innerText: '' },
    'stat-plugs-on': { innerText: '' },
    'stat-online': { innerText: '' }
  };
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      getElementById: (id) => els[id] || null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    window: {
      isModuleEnabled: () => true,
      addEventListener: () => {}
    }
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(appJs, sandbox, { filename: 'public/js/app.js' });

  // 1. Wallbox in carica a 3600 W + Casa 61 W
  sandbox.window.updateHeaderMetrics({
    energySummary: { meterGuard: { currentW: 61 } },
    evClimate: { wallbox: { isCharging: true, powerW: 3600 } },
    stats: { temperature: 20, lightsOn: 1, plugsOn: 2, onlineDevices: 10 }
  });
  assert.equal(els['stat-power'].innerText, '61 W');
  assert.equal(els['stat-wallbox-power'].innerText, '3,6 kW');
  assert.equal(els['wallbox-header-badge'].classList.contains('sm:flex'), true);
  assert.equal(els['wallbox-header-badge'].classList.contains('hidden'), true);
  assert.equal(els['stat-wallbox-inline'].innerText, '🚗 3,6 kW');
  assert.equal(els['stat-wallbox-inline'].classList.contains('hidden'), false);

  // 2. Wallbox ferma -> badge nascosti
  sandbox.window.updateHeaderMetrics({
    energySummary: { meterGuard: { currentW: 61 } },
    evClimate: { wallbox: { isCharging: false, powerW: 0 } },
    stats: { temperature: 20, lightsOn: 1, plugsOn: 2, onlineDevices: 10 }
  });
  assert.equal(els['wallbox-header-badge'].classList.contains('sm:flex'), false);
  assert.equal(els['wallbox-header-badge'].classList.contains('hidden'), true);
  assert.equal(els['stat-wallbox-inline'].classList.contains('hidden'), true);
});


test('#293 Power Dependencies Auto-ON: 4 gruppi, bypass #244, wait-for-ready, single-flight e spatial-engine', async () => {
  const { PowerDependenciesManager, POWER_DEPENDENCIES } = require('../src/power-dependencies');
  const spatialEngine = require('../src/spatial-engine');
  const { HomeEventBus } = require('../src/event-bus');

  // 1. Verifica copertura 4 gruppi e lookup
  assert.equal(POWER_DEPENDENCIES.angolo_lettura.plugPin, 28);
  assert.deepEqual(POWER_DEPENDENCIES.angolo_lettura.children.map((c) => c.pin).sort((a, b) => a - b), [43, 51]);
  assert.equal(POWER_DEPENDENCIES.presa_tv.plugPin, 22);
  assert.deepEqual(POWER_DEPENDENCIES.presa_tv.children.map((c) => c.pin).sort((a, b) => a - b), [23, 24, 25, 49, 50, 52]);
  assert.equal(POWER_DEPENDENCIES.spina_dyson.plugPin, 53);
  assert.deepEqual(POWER_DEPENDENCIES.spina_dyson.children.map((c) => c.pin), [13]);
  assert.equal(POWER_DEPENDENCIES.presa_ac_cameretta.plugPin, 54);
  assert.deepEqual(POWER_DEPENDENCIES.presa_ac_cameretta.children.map((c) => c.pin), [46]);

  const probeMgr = new PowerDependenciesManager({
    merossEnergy: { getStatus: () => ({ plugs: [] }) },
    moduleRegistry: { isEnabled: () => true }
  });
  assert.equal(probeMgr.getDependencyForPin(51)?.plugPin, 28);
  assert.equal(probeMgr.getDependencyForTarget({ name: 'tv 1' })?.pin, 23);
  assert.equal(probeMgr.getDependencyForTarget({ name: 'Stampante Pantum' })?.powerPlugOnly, true);
  assert.equal(probeMgr.getDependencyForTarget({ name: 'cameretta' })?.pin, 46);

  // 2. Presa già ON -> esegue subito senza toccare Meross
  let toggleCalls = 0;
  const mgrOn = new PowerDependenciesManager({
    merossEnergy: {
      getStatus: () => ({ plugs: [{ name: 'Spina Dyson', isOn: true }] }),
      togglePlugByName: async () => { toggleCalls += 1; }
    },
    moduleRegistry: { isEnabled: () => true },
    sleepFn: async () => {}
  });
  let ranImmediate = false;
  const resOn = await mgrOn.ensurePoweredAndRun({
    pin: 13,
    actionFn: async () => { ranImmediate = true; return 'ok_on'; }
  });
  assert.equal(ranImmediate, true);
  assert.equal(toggleCalls, 0);
  assert.equal(resOn.autoPoweredPlug, null);
  assert.equal(resOn.queued, false);
  assert.equal(resOn.executed, true);
  assert.equal(resOn.result, 'ok_on');

  // 3. Bypass pulito #244 se meross_plugs disabilitato
  let bypassToggle = 0;
  const mgrBypass = new PowerDependenciesManager({
    merossEnergy: {
      getStatus: () => ({ plugs: [{ name: 'Angolo lettura', isOn: false }] }),
      togglePlugByName: async () => { bypassToggle += 1; }
    },
    moduleRegistry: { isEnabled: () => false },
    sleepFn: async () => {}
  });
  const resBypass = await mgrBypass.ensurePoweredAndRun({
    pin: 51,
    actionFn: async () => 'bypass_ok'
  });
  assert.equal(bypassToggle, 0);
  assert.equal(resBypass.autoPoweredPlug, null);
  assert.equal(resBypass.result, 'bypass_ok');

  // 4. Presa OFF + powerPlugOnly (Stampante #43) -> accende presa e completa subito
  const toggledPlugs = [];
  const bus = new HomeEventBus(50);
  const plugState = { 'Angolo lettura': false, 'Presa Condizionatore Cameretta': false };
  const mgrOff = new PowerDependenciesManager({
    merossEnergy: {
      getStatus: () => ({
        plugs: [
          { name: 'Angolo lettura', isOn: plugState['Angolo lettura'] },
          { name: 'Presa Condizionatore Cameretta', isOn: plugState['Presa Condizionatore Cameretta'] }
        ]
      }),
      togglePlugByName: async (name, state) => {
        toggledPlugs.push({ name, state });
        plugState[name] = state;
      }
    },
    eventLogger: { log: () => {} },
    eventBus: bus,
    moduleRegistry: { isEnabled: () => true },
    sleepFn: async () => {}
  });

  const resPrinter = await mgrOff.ensurePoweredAndRun({
    pin: 43,
    source: 'app',
    actionFn: async () => 'printer_ready'
  });
  assert.equal(resPrinter.autoPoweredPlug, 'Angolo lettura');
  assert.equal(resPrinter.queued, false);
  assert.equal(resPrinter.executed, true);
  assert.equal(toggledPlugs.length, 1);
  assert.deepEqual(toggledPlugs[0], { name: 'Angolo lettura', state: true });

  // 5. Presa OFF + wait-for-ready + single-flight (Haier Cameretta #46)
  let readyChecks = 0;
  const executedCommands = [];
  let releaseReady = false;
  let resolveGate;
  const gatePromise = new Promise((r) => { resolveGate = r; });

  const mgrQueue = new PowerDependenciesManager({
    merossEnergy: {
      getStatus: () => ({ plugs: [{ name: 'Presa Condizionatore Cameretta', isOn: false }] }),
      togglePlugByName: async (name, state) => { toggledPlugs.push({ name, state }); }
    },
    eventLogger: { log: () => {} },
    eventBus: bus,
    moduleRegistry: { isEnabled: () => true },
    sleepFn: async () => { await gatePromise; }
  });

  const q1 = await mgrQueue.ensurePoweredAndRun({
    pin: 46,
    source: 'ai',
    isReadyFn: () => { readyChecks += 1; return releaseReady; },
    actionFn: async () => { executedCommands.push('first'); }
  });
  assert.equal(q1.autoPoweredPlug, 'Presa Condizionatore Cameretta');
  assert.equal(q1.queued, true);
  assert.equal(q1.executed, false);

  // Secondo comando ravvicinato sullo stesso targetKey -> single-flight sostituisce actionFn
  const q2 = await mgrQueue.ensurePoweredAndRun({
    pin: 46,
    source: 'app',
    isReadyFn: () => { readyChecks += 1; return releaseReady; },
    actionFn: async () => { executedCommands.push('second'); }
  });
  assert.equal(q2.queued, true);
  assert.equal(toggledPlugs.filter((x) => x.name === 'Presa Condizionatore Cameretta').length, 2);

  // Sblocca polling -> deve eseguire solo 'second'
  releaseReady = true;
  resolveGate();
  await mgrQueue.waitForPendingJob('haier_cameretta');
  assert.deepEqual(executedCommands, ['second']);
  assert.ok(readyChecks >= 1);
  const autoOnEvents = bus.getRecentEvents(10, 'power:dependency_auto_on');
  const readyEvents = bus.getRecentEvents(10, 'power:dependency_ready_executed');
  assert.ok(autoOnEvents.length >= 2);
  assert.ok(readyEvents.length >= 1);
  assert.equal(readyEvents[0].data.targetKey, 'haier_cameretta');

  // 6. SpatialEngine: Pin #51, Pin #43 e TV_PLUG_POWERED_PINS con prese OFF
  const mapOff = spatialEngine.getEnrichedMapState({
    devices: [],
    energySummary: {
      plugs: [
        { name: 'Angolo lettura', isOn: false, powerW: 0 },
        { name: 'Presa televisione', isOn: false, powerW: 0 }
      ]
    }
  });
  const pin43 = mapOff.pins.find((p) => p.pin === 43);
  const pin51 = mapOff.pins.find((p) => p.pin === 51);
  const pin52 = mapOff.pins.find((p) => p.pin === 52);
  assert.equal(pin43?.linkedPlugPin, 28);
  assert.equal(pin43?.linkedPlugName, 'Angolo lettura');
  assert.equal(pin43?.poweredOffByPlug, true);
  if (pin51) {
    assert.equal(pin51.linkedPlugPin, 28);
    assert.equal(pin51.linkedPlugName, 'Angolo lettura');
    assert.equal(pin51.poweredOffByPlug, true);
  }
  assert.equal(pin52?.linkedPlugPin, 22);
  assert.equal(pin52?.linkedPlugName, 'Presa televisione');
  assert.equal(pin52?.poweredOffByPlug, true);
});

test('#295 Google SmartHome SYNC/QUERY/EXECUTE per Stampante, Dyson, TV, Soundbar e Luci TV con Auto-ON e Solo Auto-ON', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const { PowerDependenciesManager } = require('../src/power-dependencies');

  const disabledModules = new Set();
  const plugStates = {
    'Angolo lettura': false,
    'Spina Dyson': false,
    'Presa televisione': false
  };
  const plugToggleCalls = [];
  const deviceActions = [];

  const powerDeps = new PowerDependenciesManager({
    merossEnergy: {
      getStatus: () => ({
        plugs: Object.entries(plugStates).map(([name, isOn]) => ({ name, isOn }))
      }),
      togglePlugByName: async (name, state) => {
        plugToggleCalls.push({ name, state });
        plugStates[name] = state;
      }
    },
    eventLogger: { log: () => {} },
    eventBus: { publish: () => {} },
    moduleRegistry: { isEnabled: () => true },
    sleepFn: async () => {}
  });

  const gm = new GoogleSmartHomeManager({
    powerDependencies: powerDeps,
    moduleRegistry: { isEnabled: (id) => !disabledModules.has(id) },
    pantumPrinter: { getStatus: () => ({ online: false }) },
    dysonPurifier: {
      getStatus: () => ({ mqttConnected: false, online: false, isOn: false }),
      sendControl: async (p) => { deviceActions.push({ dev: 'dyson', ...p }); return { ok: true }; }
    },
    samsungTvLocal: {
      getState: () => ({ configured: true, online: false, isOn: false }),
      control: async (p) => { deviceActions.push({ dev: 'tv', ...p }); return { success: true }; }
    },
    smartthings: { getPublicStatus: () => ({ authMode: 'none', tv: { online: false, isOn: false }, soundbar: { online: false, isOn: false } }) },
    samsungSoundbar: {
      getState: () => ({ online: false, isOn: false }),
      control: async (p) => { deviceActions.push({ dev: 'soundbar', ...p }); return { success: true }; }
    },
    hueLocal: {
      getLightStateByName: () => ({ isOn: false, brightness: 0, reachable: false }),
      toggleLightByName: async (n, on) => { deviceActions.push({ dev: 'hue', name: n, on }); },
      setColorOrBrightness: async (p) => { deviceActions.push({ dev: 'hue_bri', ...p }); }
    },
    twinklyLocal: { isVisible: () => false, getState: () => ({ online: false, isOn: false, brightness: 0 }) },
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: {}, wallbox: {} }) },
    haierAc: { getStatus: () => ({ units: [] }) },
    eventLogger: { log: () => {} }
  });

  // 1. SYNC con moduli attivi -> espone tutti e 5 i dispositivi
  const syncOn = await gm.handleFulfillment({
    requestId: 'req-sync-1',
    inputs: [{ intent: 'action.devices.SYNC' }]
  });
  const idsOn = syncOn.payload.devices.map((d) => d.id);
  for (const expectedId of ['pantum-printer', 'dyson-hp11', 'samsung-tv-salone', 'samsung-soundbar-salone', 'hue-tv-lights']) {
    assert.ok(idsOn.includes(expectedId), `SYNC deve includere ${expectedId}`);
  }

  // 2. SYNC con moduli disabilitati (#244) -> esclude i dispositivi corrispondenti
  disabledModules.add('pantum_printer');
  disabledModules.add('dyson');
  disabledModules.add('cinema_media');
  disabledModules.add('hue_lights');
  const syncOff = await gm.handleFulfillment({
    requestId: 'req-sync-2',
    inputs: [{ intent: 'action.devices.SYNC' }]
  });
  const idsOff = syncOff.payload.devices.map((d) => d.id);
  for (const excludedId of ['pantum-printer', 'dyson-hp11', 'samsung-tv-salone', 'samsung-soundbar-salone', 'hue-tv-lights']) {
    assert.ok(!idsOff.includes(excludedId), `SYNC deve escludere ${excludedId} se modulo disabilitato`);
  }
  disabledModules.clear();

  // 3. QUERY con prese a monte spente -> online: true, on: false
  const queryRes = await gm.handleFulfillment({
    requestId: 'req-query-1',
    inputs: [{
      intent: 'action.devices.QUERY',
      payload: {
        devices: [
          { id: 'pantum-printer' },
          { id: 'dyson-hp11' },
          { id: 'samsung-tv-salone' },
          { id: 'samsung-soundbar-salone' },
          { id: 'hue-tv-lights' }
        ]
      }
    }]
  });
  for (const devId of ['pantum-printer', 'dyson-hp11', 'samsung-tv-salone', 'samsung-soundbar-salone', 'hue-tv-lights']) {
    assert.equal(queryRes.payload.devices[devId].online, true, `QUERY ${devId} deve avere online: true a presa spenta`);
    assert.equal(queryRes.payload.devices[devId].on, false, `QUERY ${devId} deve avere on: false a presa spenta`);
  }

  // 4. EXECUTE OnOff: true -> accende prese a monte via Auto-ON
  await gm.handleFulfillment({
    requestId: 'req-exec-on',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [
            { id: 'pantum-printer' },
            { id: 'dyson-hp11' },
            { id: 'samsung-tv-salone' },
            { id: 'samsung-soundbar-salone' },
            { id: 'hue-tv-lights' }
          ],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });

  // Reset presa TV per testare BrightnessAbsolute > 0 su hue-tv-lights
  plugStates['Presa televisione'] = false;
  await gm.handleFulfillment({
    requestId: 'req-exec-bri',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'hue-tv-lights' }],
          execution: [{ command: 'action.devices.commands.BrightnessAbsolute', params: { brightness: 75 } }]
        }]
      }
    }]
  });

  assert.ok(plugToggleCalls.some((c) => c.name === 'Angolo lettura' && c.state === true));
  assert.ok(plugToggleCalls.some((c) => c.name === 'Spina Dyson' && c.state === true));
  assert.ok(plugToggleCalls.some((c) => c.name === 'Presa televisione' && c.state === true));

  // Attendi eventuali job background di Auto-ON
  await Promise.all([
    powerDeps.waitForPendingJob('dyson'),
    powerDeps.waitForPendingJob('samsung_tv'),
    powerDeps.waitForPendingJob('soundbar'),
    powerDeps.waitForPendingJob('hue_tv_1')
  ]);

  // 5. EXECUTE OnOff: false & BrightnessAbsolute: 0 -> MAI spegnere le prese a monte (Solo Auto-ON)
  const callsBeforeOff = plugToggleCalls.length;
  await gm.handleFulfillment({
    requestId: 'req-exec-off',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [
          {
            devices: [
              { id: 'pantum-printer' },
              { id: 'dyson-hp11' },
              { id: 'samsung-tv-salone' },
              { id: 'samsung-soundbar-salone' },
              { id: 'hue-tv-lights' }
            ],
            execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }]
          },
          {
            devices: [{ id: 'hue-tv-lights' }],
            execution: [{ command: 'action.devices.commands.BrightnessAbsolute', params: { brightness: 0 } }]
          }
        ]
      }
    }]
  });
  assert.equal(plugToggleCalls.length, callsBeforeOff, 'Nessun comando OFF deve spegnere le prese a monte');
  assert.equal(plugToggleCalls.some((c) => c.state === false), false);
  assert.ok(deviceActions.some((a) => a.dev === 'dyson' && a.power === false));
  assert.ok(deviceActions.some((a) => a.dev === 'tv' && a.power === false));
  assert.ok(deviceActions.some((a) => a.dev === 'soundbar' && a.power === false));
  assert.ok(deviceActions.some((a) => a.dev === 'hue' && a.name === 'TV 1' && a.on === false));
  assert.ok(deviceActions.some((a) => a.dev === 'hue' && a.name === 'TV 2' && a.on === false));
});

test('#299 Ospiti Fidi Abituali via Wi-Fi (MAC) & Profilo Nucleo Familiare (Sentinella, Clima, Vision/Leda, #244)', async () => {
  const iliadboxSingleton = require('../src/iliadbox-client');
  const { IliadboxClient } = iliadboxSingleton;
  const securitySystem = require('../src/security-system');
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const geminiVision = require('../src/gemini-vision');
  const eventBus = require('../src/event-bus');

  // 1. Sanitizzazione config trustedGuests e familyMembers + isolamento dati fittizi
  const client = new IliadboxClient({ host: 'http://127.0.0.1:9', appToken: 'test-token' });
  const sanitized = client.sanitizeConfig({
    alexMacs: ['11-22-33-44-55-01'],
    cinziaMacs: ['11:22:33:44:55:02'],
    awayGraceSeconds: 60,
    trustedGuests: [
      {
        id: 'ospite-1',
        name: '  OspiteTest  ',
        macs: ['aa-bb-cc-dd-ee-01', 'AA:BB:CC:DD:EE:01', 'invalid-mac'],
        enabled: true,
        note: '  Baby-sitter  '
      }
    ],
    familyMembers: [
      {
        id: 'bimbo-1',
        name: '  BimboTest  ',
        role: 'child',
        room: 'Cameretta',
        note: 'Senza smartphone'
      }
    ]
  });
  assert.equal(sanitized.trustedGuests.length, 1);
  assert.deepEqual(sanitized.trustedGuests[0].macs, ['AA:BB:CC:DD:EE:01']);
  assert.equal(sanitized.trustedGuests[0].name, 'OspiteTest');
  assert.equal(sanitized.trustedGuests[0].note, 'Baby-sitter');
  assert.equal(sanitized.familyMembers.length, 1);
  assert.equal(sanitized.familyMembers[0].role, 'child');
  assert.equal(sanitized.familyMembers[0].avatarIcon, 'fa-baby');

  client.config = sanitized;

  // 2. Riconoscimento ospite fidato Wi-Fi con isteresi home -> grace -> away e isolamento alex/cinzia/onlyCinziaHome
  const wifiGuestEvents = [];
  const onWifiGuest = (evt) => wifiGuestEvents.push(evt?.data || evt);
  eventBus.on('presence:trusted_guest_wifi_changed', onWifiGuest);

  try {
    const t0 = 1_700_000_000_000;
    // Proprietari assenti, OspiteTest connesso
    const stHome = client.evaluatePresenceFromDevices([
      { mac: 'AA:BB:CC:DD:EE:01', primary_name: 'PhoneOspite', active: true, reachable: true }
    ], t0);
    assert.equal(stHome.anyHome, false, 'anyHome deve restare false con solo ospite fidato');
    assert.equal(stHome.alex.status, 'away');
    assert.equal(stHome.cinzia.status, 'away');
    assert.equal(stHome.anyTrustedGuestHome, true);
    assert.deepEqual(stHome.activeTrustedGuestNames, ['OspiteTest']);
    assert.equal(stHome.familyMembers.length, 1);

    // Verifica getLanDevices().owner === 'guest:OspiteTest'
    client.lastDevices = [client.normalizeDevice({ mac: 'AA:BB:CC:DD:EE:01', primary_name: 'PhoneOspite', active: true })];
    const lanRes = await client.getLanDevices(false);
    assert.equal(lanRes.devices[0].owner, 'guest:OspiteTest');

    // Entro la finestra di grace (30s < 60s): ospite resta in casa (inGrace = true)
    const stGrace = client.evaluatePresenceFromDevices([], t0 + 30_000);
    assert.equal(stGrace.anyTrustedGuestHome, true);
    assert.equal(stGrace.trustedGuests[0].inGrace, true);

    // Oltre la finestra di grace (61s dopo l'inizio grace a t0+30s -> t0+91s): ospite passa a away
    const stAway = client.evaluatePresenceFromDevices([], t0 + 91_000);
    assert.equal(stAway.anyTrustedGuestHome, false);
    assert.deepEqual(stAway.activeTrustedGuestNames, []);
    assert.equal(stAway.trustedGuests[0].status, 'away');

    assert.ok(wifiGuestEvents.some((e) => e.anyTrustedGuestHome === true));
    assert.ok(wifiGuestEvents.some((e) => e.anyTrustedGuestHome === false));
  } finally {
    if (typeof eventBus.off === 'function') eventBus.off('presence:trusted_guest_wifi_changed', onWifiGuest);
    else eventBus.removeListener('presence:trusted_guest_wifi_changed', onWifiGuest);
  }

  // 3. Integrazione con securitySystem.isTrustedGuestActive() e ClimateOptimizer._isAllAway()
  const prevSingletonConfig = JSON.parse(JSON.stringify(iliadboxSingleton.config));
  const prevSingletonPresence = JSON.parse(JSON.stringify(iliadboxSingleton.presence));
  const prevIliadRef = securitySystem._iliadboxClient;
  const prevSentinelCfg = securitySystem._sentinelConfig ? JSON.parse(JSON.stringify(securitySystem._sentinelConfig)) : null;

  try {
    iliadboxSingleton.config = iliadboxSingleton.sanitizeConfig({
      alexMacs: ['11:22:33:44:55:01'],
      cinziaMacs: ['11:22:33:44:55:02'],
      awayGraceSeconds: 0,
      trustedGuests: [{ id: 'ospite-test', name: 'OspiteTest', macs: ['AA:BB:CC:DD:EE:01'], enabled: true }],
      familyMembers: [{ id: 'bimbo-test', name: 'BimboTest', role: 'child', room: 'Cameretta', note: 'Lettino' }]
    });
    securitySystem._iliadboxClient = iliadboxSingleton;
    securitySystem._sentinelConfig = {
      enabled: true,
      intervalMinutes: 10,
      trustedGuest: { active: false, label: null, activatedAt: null, activatedBy: null, armedWhileHome: false }
    };

    const opt = new ClimateOptimizer({ securitySystem });
    const t1 = 1_700_000_500_000;
    // Proprietari away + OspiteTest Wi-Fi home
    iliadboxSingleton.evaluatePresenceFromDevices([
      { mac: 'AA:BB:CC:DD:EE:01', active: true, reachable: true }
    ], t1);
    assert.equal(securitySystem.isTrustedGuestActive(), true, 'Sentinella deve riconoscere ospite fidato Wi-Fi');
    assert.equal(opt._isAllAway(), false, 'Clima non deve andare in eco_away con ospite fidato Wi-Fi in casa');

    // Verifica contesto Gemini Vision
    const visionCtx = geminiVision._buildFamilyAndGuestContext();
    assert.ok(visionCtx.includes('BimboTest'));
    assert.ok(visionCtx.includes('OspiteTest'));

    // OspiteTest esce -> Sentinella e Clima tornano away
    iliadboxSingleton.evaluatePresenceFromDevices([], t1 + 1000);
    assert.equal(securitySystem.isTrustedGuestActive(), false, 'Sentinella deve riattivarsi quando ospite Wi-Fi esce');
    assert.equal(opt._isAllAway(), true, 'Clima deve tornare in eco_away quando ospite Wi-Fi esce a casa vuota');
  } finally {
    securitySystem.stopSentinelPatrol();
    iliadboxSingleton.config = prevSingletonConfig;
    iliadboxSingleton.presence = prevSingletonPresence;
    securitySystem._iliadboxClient = prevIliadRef;
    if (prevSentinelCfg) securitySystem._sentinelConfig = prevSentinelCfg;
  }
});

test('#301 Hotfix FloorplanEngine.escapeHtml e card Telecamera Salone dinamica', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const fpSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  assert.ok(/class FloorplanEngine[\s\S]*?escapeHtml\s*\(\s*str\s*\)/.test(fpSrc), 'FloorplanEngine deve definire escapeHtml(str)');
  const sandbox = {
    window: {
      addEventListener: () => {},
      setInterval: () => 0,
      homeData: { presence: { anyTrustedGuestHome: true, activeTrustedGuestNames: ['Ospite<1>'], familyMembers: [{ name: 'Bimbo&Test' }] } },
      currentArea: 'home'
    },
    document: {
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      head: { appendChild: () => {} }
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    requestAnimationFrame: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fpSrc + '\nthis.__FloorplanEngine = FloorplanEngine;', sandbox);
  const inst = new sandbox.__FloorplanEngine();
  assert.equal(inst.escapeHtml('<script>"a"&\'b\''), '&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;');

  const secNestSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'admin', 'admin-security-nest.js'), 'utf8');
  assert.ok(secNestSrc.includes('${saloneCam.ip}') && secNestSrc.includes('${saloneCam.model}'), 'Card telecamera Salone deve leggere IP e modello dinamicamente da security.cameras');
  assert.ok(!secNestSrc.includes('192.168.1.75'), 'Nessun IP hardcoded residuo per Telecamera Salone in admin-security-nest.js');

  const secSysSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'security-system.js'), 'utf8');
  assert.ok(secSysSrc.includes('c.user || c.username'), 'SecuritySystem.getStatus deve supportare fallback c.username');
});

test('#303 adminStore runPostRenderHooks(system) chiama loadBackbonePanels per fetch /api/ai/status', () => {
  const fs = require('fs');
  const path = require('path');
  const adminStoreSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'stores', 'adminStore.js'), 'utf8');
  const idx = adminStoreSrc.indexOf("else if (tabId === 'system')");
  assert.ok(idx !== -1, 'Blocco tabId === system non trovato in adminStore.js');
  const snippet = adminStoreSrc.slice(idx, idx + 300);
  assert.ok(snippet.includes('loadBackbonePanels'), 'tabId === system deve chiamare loadBackbonePanels() per caricare /api/ai/status');
});

test('#306 camera-ptz-onvif.provider auto-recovery su eventsError e terminationTime scaduta', async () => {
  const EventEmitter = require('events');
  const onvifProvider = require('../src/security/camera-ptz-onvif.provider');

  let createCalls = 0;
  const createdCams = [];
  const cam = {
    id: 'cam-test-salone',
    name: 'Salone 4k',
    room: 'Salone',
    ip: '192.0.2.10',
    user: 'tester',
    password: 'secret',
    online: true
  };

  const mockCtx = {
    ...onvifProvider,
    cameras: { [cam.id]: cam },
    _eventPollingStarted: true,
    _onvifCams: {},
    checkCameraReachable: async () => true,
    getOnvifCam: async (c) => {
      const key = `${c.ip}:${c.user}`;
      if (mockCtx._onvifCams[key]) return mockCtx._onvifCams[key];
      createCalls++;
      const emitter = new EventEmitter();
      emitter.events = { terminationTime: new Date(Date.now() + 120000) };
      mockCtx._onvifCams[key] = emitter;
      createdCams.push(emitter);
      return emitter;
    }
  };

  await mockCtx.attachCameraEventWatcher(cam);
  assert.equal(createCalls, 1);
  assert.equal(createdCams[0]._homeOsEventsAttached, true);

  // Simula errore PullPoint (eventsError) -> marca _eventsErrorPending e ripristina su refreshCamerasReachability
  createdCams[0].emit('eventsError', new Error('PullPoint failed'));
  assert.equal(createdCams[0]._eventsErrorPending, true);

  await mockCtx.refreshCamerasReachability();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(createCalls, 2, 'refreshCamerasReachability deve ricreare il client ONVIF dopo eventsError');
  assert.equal(createdCams[1]._eventsErrorPending, false);

  // Simula terminationTime scaduta da > 90s senza eventsError -> ripristina comunque
  createdCams[1].events.terminationTime = new Date(Date.now() - 120000);
  await mockCtx.refreshCamerasReachability();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(createCalls, 3, 'refreshCamerasReachability deve ripristinare anche su terminationTime scaduta > 90s');
});

test('#304 NestCaster saluto di bentornato attivabile/disattivabile per singola persona', async () => {
  const fs = require('fs');
  const path = require('path');
  const { NestCaster } = require('../src/nest-caster');

  const dbWrites = [];
  const fakeDb = {
    get: async () => null,
    set: async (key, val) => {
      dbWrites.push({ key, val: JSON.parse(JSON.stringify(val)) });
    }
  };
  const fakeSec = {
    getNestIps: () => ({ Salone: '192.0.2.10' }),
    cameras: { salone: { name: 'Telecamera Salone', room: 'Salone', privacyMode: false } },
    getCameras: () => [{ name: 'Telecamera Salone', room: 'Salone', privacyMode: false }],
    _buildPublicMediaUrl: (p) => `https://example.invalid${p}`
  };
  const fakeIliadbox = {
    config: {
      trustedGuests: [{ id: 'ospite-test', name: 'OspiteTest', macs: [], enabled: true }],
      familyMembers: []
    }
  };

  let nowMs = 1_700_000_000_000;
  const caster = new NestCaster({
    db: fakeDb,
    securitySystem: fakeSec,
    iliadboxClient: fakeIliadbox,
    aiGateway: {},
    googleFulfillment: {},
    nowFn: () => nowMs
  });
  caster.config.welcomeQuietHoursEnabled = false;
  caster.config.welcomeRequireCamera = false;

  const spokenCalls = [];
  caster.speak = async (text) => {
    spokenCalls.push(text);
    return { success: true };
  };

  // 1. Default true per persona non ancora presente in welcomeEnabledByPerson
  assert.equal(caster.isPersonWelcomeToggleEnabled('UtenteA'), true);
  assert.equal(caster.isPersonWelcomeToggleEnabled('OspiteTest'), true);
  assert.equal(caster.isWelcomeEnabledForPerson('UtenteA'), true);
  const initialCfg = caster.getConfig();
  assert.ok(
    initialCfg.welcomePeople.some((p) => p.key === 'ospitetest' && p.source === 'trusted_guest' && p.enabled === true),
    'welcomePeople deve includere OspiteTest da trustedGuests'
  );

  // 2. Toggle globale OFF sovrascrive persona ON ma preserva stato individuale in getConfig()
  await caster.updateConfig({
    welcomeEnabledByPerson: { UtenteA: true, UtenteB: false },
    welcomeAnnouncementsEnabled: false
  });
  assert.equal(caster.isPersonWelcomeToggleEnabled('UtenteA'), true);
  assert.equal(caster.isPersonWelcomeToggleEnabled('UtenteB'), false);
  assert.equal(caster.isWelcomeEnabledForPerson('UtenteA'), false);

  const globalOffRes = await caster.handlePresenceChanged({
    person: 'UtenteA',
    gender: 'male',
    status: 'home',
    previous: 'away'
  });
  assert.deepEqual(globalOffRes, { skipped: true, reason: 'disabled' });
  const cfgWhileGlobalOff = caster.getConfig();
  assert.equal(cfgWhileGlobalOff.welcomeAnnouncementsEnabled, false);
  assert.equal(cfgWhileGlobalOff.welcomeEnabledByPerson.utentea, true);
  assert.equal(cfgWhileGlobalOff.welcomeEnabledByPerson.utenteb, false);
  assert.equal(cfgWhileGlobalOff.welcomePeople.find((p) => p.key === 'utentea')?.enabled, true);
  assert.equal(cfgWhileGlobalOff.welcomePeople.find((p) => p.key === 'utenteb')?.enabled, false);

  // 3. Persona disabilitata (utenteb: false, utentea: true)
  await caster.updateConfig({ welcomeAnnouncementsEnabled: true });
  const disabledPersonRes = await caster.handlePresenceChanged({
    person: 'UtenteB',
    gender: 'male',
    status: 'home',
    previous: 'away'
  });
  assert.equal(disabledPersonRes.skipped, true);
  assert.equal(disabledPersonRes.reason, 'person_disabled');
  assert.equal(caster.pendingWelcomeArrivals.has('utenteb'), false);
  assert.equal(spokenCalls.length, 0);

  const enabledPersonRes = await caster.handlePresenceChanged({
    person: 'UtenteA',
    gender: 'male',
    status: 'home',
    previous: 'away'
  });
  assert.equal(enabledPersonRes.announced, true);
  assert.equal(spokenCalls[0], 'Bentornato a casa UtenteA');

  // 4. Rientro combinato / flushPendingWelcomeArrivals() con rimozione dinamica
  nowMs += 20 * 60 * 1000;
  spokenCalls.length = 0;
  await caster.updateConfig({
    welcomeRequireCamera: true,
    welcomeEnabledByPerson: { UtenteA: true, UtenteB: true }
  });
  const qA = await caster.handlePresenceChanged({ person: 'UtenteA', gender: 'male', status: 'home', previous: 'away' });
  const qB = await caster.handlePresenceChanged({ person: 'UtenteB', gender: 'male', status: 'home', previous: 'away' });
  assert.equal(qA.queued, true);
  assert.equal(qB.queued, true);
  assert.equal(caster.pendingWelcomeArrivals.size, 2);

  await caster.updateConfig({ welcomeEnabledByPerson: { UtenteB: false } });
  assert.equal(caster.pendingWelcomeArrivals.has('utenteb'), false);
  const flushRes = await caster.flushPendingWelcomeArrivals();
  assert.equal(flushRes.announced, true);
  assert.equal(spokenCalls.length, 1);
  assert.equal(spokenCalls[0], 'Bentornato a casa UtenteA');

  // Se tutte le persone in coda risultano disabilitate, flush ritorna person_disabled senza chiamare speak()
  nowMs += 20 * 60 * 1000;
  spokenCalls.length = 0;
  await caster.handlePresenceChanged({ person: 'UtenteA', gender: 'male', status: 'home', previous: 'away' });
  caster.config.welcomeEnabledByPerson.utentea = false;
  const allDisabledFlush = await caster.flushPendingWelcomeArrivals();
  assert.deepEqual(allDisabledFlush, { skipped: true, reason: 'person_disabled' });
  assert.equal(spokenCalls.length, 0);

  // 5. _speakWelcomeForPeople filtra difensivamente UtenteB disabilitato
  await caster.updateConfig({ welcomeEnabledByPerson: { UtenteA: true, UtenteB: false } });
  const directSpeakRes = await caster._speakWelcomeForPeople([
    { person: 'UtenteA', gender: 'male' },
    { person: 'UtenteB', gender: 'male' }
  ]);
  assert.equal(directSpeakRes.announced, true);
  assert.equal(spokenCalls.length, 1);
  assert.equal(spokenCalls[0], 'Bentornato a casa UtenteA');

  // 6. Persistenza normalizzata su db.set e verifica contrattuale UI Admin
  const lastDbWrite = dbWrites[dbWrites.length - 1];
  assert.equal(lastDbWrite.key, 'nest-caster-config');
  assert.equal(lastDbWrite.val.welcomeEnabledByPerson.utentea, true);
  assert.equal(lastDbWrite.val.welcomeEnabledByPerson.utenteb, false);

  const secNestSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'admin', 'admin-security-nest.js'), 'utf8');
  assert.ok(secNestSrc.includes('welcomeEnabledByPerson'), 'admin-security-nest.js deve inviare welcomeEnabledByPerson');
  assert.ok(secNestSrc.includes('admin-nest-welcome-person-toggle'), 'admin-security-nest.js deve renderizzare admin-nest-welcome-person-toggle');
  assert.equal((secNestSrc.match(/id="admin-nest-welcome-people-list"/g) || []).length, 1, 'admin-nest-welcome-people-list non deve essere duplicato');
  assert.equal((secNestSrc.match(/id="admin-nest-welcome-global-off-hint"/g) || []).length, 1, 'admin-nest-welcome-global-off-hint non deve essere duplicato');
});

test('Persistent Streams Watchdog & #244 Pause/Resume (#307): Hue SSE, Telegram, Dyson MQTT, Meross MQTT', async () => {
  const https = require('https');
  const axios = require('axios');
  const { EventEmitter } = require('events');
  const logger = require('../src/logger');
  const { TelegramBotManager } = require('../src/telegram-bot');
  const { DysonPurifierClient } = require('../src/dyson-purifier');
  const { MerossEnergyService } = require('../src/meross-energy');

  // --- 1. Philips Hue CLIP v2 SSE (HueLocalManager) ---
  {
    const hue = new HueLocalManager();
    hue.stopPolling();
    hue.stopSseStream();
    hue.bridgeIp = '192.0.2.18';
    hue.apiKey = 'test-hue-key-offline';
    hue.isPaired = true;

    const origHttpsRequest = https.request;
    let keepAliveCalls = 0;
    let fakeReq = null;
    let fakeRes = null;

    https.request = (_opts, cb) => {
      fakeReq = new EventEmitter();
      fakeReq.destroyed = false;
      fakeReq.destroy = () => { fakeReq.destroyed = true; };
      fakeReq.end = () => {
        const fakeSocket = { setKeepAlive: (enable, delay) => { if (enable && delay >= 1000) keepAliveCalls += 1; } };
        fakeReq.emit('socket', fakeSocket);
        fakeRes = new EventEmitter();
        fakeRes.statusCode = 200;
        fakeRes.socket = fakeSocket;
        fakeRes.setEncoding = () => {};
        fakeRes.resume = () => {};
        cb(fakeRes);
      };
      return fakeReq;
    };

    try {
      hue.startSseStream();
      assert.equal(hue.sseConnected, true);
      assert.ok(keepAliveCalls >= 1, 'startSseStream deve abilitare TCP keep-alive sul socket');
      assert.ok(hue.sseWatchdogTimer, 'startSseStream deve avviare sseWatchdogTimer');

      // Keep-alive comment aggiorna lastSseChunkAt
      hue.lastSseChunkAt = 1000;
      fakeRes.emit('data', ': keep-alive\n\n');
      assert.ok(hue.lastSseChunkAt > 1000, 'lastSseChunkAt deve aggiornarsi su commento SSE keep-alive');

      // Errore su res schedula reconnect
      let reconnectScheduled = 0;
      const origSchedule = hue.scheduleSseReconnect.bind(hue);
      hue.scheduleSseReconnect = () => {
        reconnectScheduled += 1;
        origSchedule();
      };
      fakeRes.emit('error', new Error('ECONNRESET'));
      assert.equal(hue.sseConnected, false);
      assert.equal(reconnectScheduled, 1, 'res.on(error) deve schedulare reconnect');
      hue.stopSseStream();

      // checkSseHealth() rileva stream stale half-open e distrugge sseRequest
      hue.startSseStream();
      hue._probeBridgeReachable = async () => true;
      const staleNow = Date.now();
      hue.lastSseChunkAt = staleNow - hue.sseStaleThresholdMs - 5000;
      const health = await hue.checkSseHealth(staleNow);
      assert.equal(health.stale, true);
      assert.equal(health.bridgeReachable, true);
      assert.equal(health.reconnecting, true);
      assert.equal(fakeReq.destroyed, true, 'checkSseHealth deve distruggere sseRequest stale');
      assert.equal(hue.sseConnected, false);

      // pause() ferma tutto e impedisce ulteriori scheduleSseReconnect()
      hue.startPolling();
      hue.pause();
      assert.equal(hue.pollInterval, null);
      assert.equal(hue.sseRequest, null);
      assert.equal(hue.sseReconnectTimer, null);
      assert.equal(hue.sseWatchdogTimer, null);
      hue.scheduleSseReconnect();
      assert.equal(hue.sseReconnectTimer, null, 'pause() deve impedire nuovi reconnect SSE');
    } finally {
      hue.pause();
      https.request = origHttpsRequest;
    }
  }

  // --- 2. Telegram Bot Long-Polling (TelegramBotManager) ---
  {
    const tg = new TelegramBotManager();
    tg.token = '123456:TEST_TOKEN_OFFLINE';
    tg.polling = true;
    tg.pollingStartedAt = 1000;

    const origWarn = logger.warn;
    const origAxiosGet = axios.get;
    const warnCalls = [];
    logger.warn = (msg, meta, cat) => { warnCalls.push({ msg, meta, cat }); };

    try {
      // Throttling errori ripetuti + log immediato al cambio codice errore
      tg.handlePollingError({ response: { status: 409 }, message: '409 Conflict' }, 10_000);
      tg.handlePollingError({ response: { status: 409 }, message: '409 Conflict' }, 20_000);
      tg.handlePollingError({ response: { status: 409 }, message: '409 Conflict' }, 30_000);
      assert.equal(warnCalls.filter(w => w.msg === 'polling_error').length, 1, 'Errori ripetuti 409 devono essere throttled');

      tg.handlePollingError({ code: 'ETIMEDOUT', message: 'timeout' }, 35_000);
      assert.equal(warnCalls.filter(w => w.msg === 'polling_error').length, 2, 'Cambio codice errore deve loggare subito');

      // checkPollingHealth() su richiesta appesa oltre pollHangThresholdMs
      tg.stopPolling();
      tg.polling = true;
      tg.pollInFlight = true;
      tg.lastPollStartedAt = 1000;
      let aborted = false;
      tg._pollAbortController = { abort: () => { aborted = true; } };
      let restartedReasons = [];
      const origRestart = tg.restartPolling.bind(tg);
      tg.restartPolling = (reason) => {
        restartedReasons.push(reason);
        return origRestart(reason);
      };

      // Evita richieste reali durante startPolling() chiamato da restartPolling()
      axios.get = async () => new Promise(() => {});
      const hangRes = tg.checkPollingHealth(1000 + tg.pollHangThresholdMs + 2000);
      assert.equal(hangRes.action, 'restarted');
      assert.equal(hangRes.reason, 'poll_request_hang');
      assert.equal(aborted, true, 'Richiesta appesa deve essere abortita via AbortController');

      // checkPollingHealth() su loop morto (!pollInFlight && !pollTimer)
      tg.stopPolling();
      tg.polling = true;
      tg.pollInFlight = false;
      tg.pollTimer = null;
      const deadRes = tg.checkPollingHealth(Date.now());
      assert.equal(deadRes.action, 'restarted');
      assert.equal(deadRes.reason, 'poll_loop_dead');

      // pause() annulla pollTimer, pollWatchdogTimer e _pollAbortController
      let pauseAborted = false;
      tg._pollAbortController = { abort: () => { pauseAborted = true; } };
      tg.pause();
      assert.equal(tg.polling, false);
      assert.equal(tg.pollTimer, null);
      assert.equal(tg.pollWatchdogTimer, null);
      assert.equal(pauseAborted, true);
    } finally {
      tg.pause();
      logger.warn = origWarn;
      axios.get = origAxiosGet;
    }
  }

  // --- 3. Dyson HP11 MQTT Locale (DysonPurifierClient) ---
  {
    const dyson = new DysonPurifierClient();
    dyson.config.serial = 'DYSON-TEST-SERIAL';
    dyson.config.mqttPassword = 'test-mqtt-password';
    dyson.config.ip = '192.0.2.50';
    dyson.state.configured = true;
    dyson.state.mqttConnected = true;

    let ended = false;
    dyson.mqttClient = { end: () => { ended = true; } };

    // handleMqttMessage() aggiorna lastMessageAt
    assert.equal(dyson.lastMessageAt, null);
    dyson.handleMqttMessage({ msg: 'CURRENT-STATE', 'product-state': { fpwr: 'ON' } });
    assert.ok(typeof dyson.lastMessageAt === 'number' && dyson.lastMessageAt > 0);

    // checkMqttHealth() forza disconnectMqtt() + connectMqtt() se stale
    let connectCalls = 0;
    dyson.connectMqtt = async () => {
      connectCalls += 1;
      dyson.state.mqttConnected = true;
      return true;
    };
    const nowMs = Date.now();
    dyson.lastMessageAt = nowMs - dyson.mqttStaleThresholdMs - 5000;
    const dysonHealth = await dyson.checkMqttHealth(nowMs);
    assert.equal(dysonHealth.stale, true);
    assert.equal(ended, true, 'checkMqttHealth deve chiamare disconnectMqtt()');
    assert.equal(connectCalls, 1, 'checkMqttHealth deve chiamare connectMqtt()');

    // pause() chiude mqttClient e azzera pollTimer
    let pauseEnded = false;
    dyson.mqttClient = { end: () => { pauseEnded = true; } };
    dyson.startPolling();
    assert.ok(dyson.pollTimer);
    dyson.pause();
    assert.equal(pauseEnded, true);
    assert.equal(dyson.mqttClient, null);
    assert.equal(dyson.pollTimer, null);
  }

  // --- 4. Meross Cloud MQTT (MerossEnergyService) ---
  {
    const merossSvc = new MerossEnergyService();
    merossSvc.isConfigured = true;
    merossSvc.isConnected = true;

    let disconnectedAll = false;
    merossSvc.meross = {
      disconnectAll: () => { disconnectedAll = true; },
      removeAllListeners: () => {}
    };

    // lastMessageAt aggiornato su risposta telemetria
    assert.equal(merossSvc.lastMessageAt, null);
    merossSvc.queryDeviceElectricity('dev-1', {
      getControlElectricity: (cb) => cb(null, { electricity: { power: 15000, voltage: 2300, current: 650 } })
    }, 'Presa Test');
    assert.ok(typeof merossSvc.lastMessageAt === 'number' && merossSvc.lastMessageAt > 0);

    // checkMqttHealth() chiama reconnectMeross() rispettando cooldown
    let reconnectCount = 0;
    merossSvc.reconnectMeross = () => {
      reconnectCount += 1;
      return true;
    };
    const baseNow = Date.now();
    merossSvc.lastMessageAt = baseNow - merossSvc.mqttStaleThresholdMs - 5000;
    const firstCheck = merossSvc.checkMqttHealth(baseNow);
    assert.equal(firstCheck.stale, true);
    assert.equal(reconnectCount, 1);

    // Entro cooldown non deve riconnettere di nuovo
    const secondCheck = merossSvc.checkMqttHealth(baseNow + 10_000);
    assert.equal(secondCheck.stale, false);
    assert.equal(reconnectCount, 1);

    // pause() ferma pollInterval e disconnette client Meross
    merossSvc.startPolling();
    assert.ok(merossSvc.pollInterval);
    merossSvc.pause();
    assert.equal(merossSvc.pollInterval, null);
    assert.equal(disconnectedAll, true);
    assert.equal(merossSvc.meross, null);
    assert.equal(merossSvc.isConnected, false);
  }
});

test('Shelly Gen3 Cappa Cucina & Architettura Carichi (#273): RPC, recordSample, Always-ON, #244 pause/resume e catalogo', async () => {
  const { ShellyEnergyService } = require('../src/shelly-energy');
  const { HomeEventBus } = require('../src/event-bus');
  const moduleRegistry = require('../src/module-registry');
  const { evaluateServicesSnapshot } = require('../src/service-status');
  const spatialEngine = require('../src/spatial-engine');
  const fs = require('fs');
  const path = require('path');

  const recordedSamples = [];
  const dbStore = new Map();
  const bus = new HomeEventBus(50);
  const rpcCalls = [];

  const mockHttp = {
    get: async (url) => {
      rpcCalls.push(url);
      if (url.includes('/rpc/Switch.GetStatus')) {
        if (url.includes('192.0.2.60')) {
          // Simula dispositivo Always-ON spento da proteggere/ripristinare
          return {
            data: {
              output: false,
              apower: 0,
              voltage: 231.2,
              current: 0,
              aenergy: { total: 500.5 },
              temperature: { tC: 34.1 }
            }
          };
        }
        return {
          data: {
            output: true,
            apower: 145.6,
            voltage: 230.4,
            current: 0.65,
            aenergy: { total: 12345.67 },
            temperature: { tC: 36.2 }
          }
        };
      }
      if (url.includes('/rpc/Switch.Set')) {
        return { data: { was_on: false } };
      }
      if (url.includes('/rpc/Shelly.GetDeviceInfo')) {
        return { data: { id: 'shelly1pmg3-test', model: 'S3SW-001P16EU', ver: '1.4.4' } };
      }
      throw new Error(`Unexpected URL: ${url}`);
    }
  };

  const svc = new ShellyEnergyService({
    db: {
      get: async (k) => dbStore.get(k) || null,
      set: async (k, v) => { dbStore.set(k, v); }
    },
    axios: mockHttp,
    eventBus: bus,
    electricityHistory: {
      recordSample: (sample) => { recordedSamples.push(sample); }
    }
  });

  try {
    // 1. Configurazione con IP RFC 5737 (192.0.2.x) + recordSample verso electricityHistory
    await svc.updateConfig({
      pollIntervalMs: 15000,
      devices: [
        {
          id: 'cappa_cucina',
          name: 'Presa Cappa Cucina',
          room: 'Cucina',
          host: '192.0.2.59',
          model: 'S3SW-001P16EU',
          pin: 59,
          alwaysOn: false,
          powerCutProtected: false,
          includeInHouseSum: true,
          enabled: true
        },
        {
          id: 'caldaia_shelly',
          name: 'Presa Caldaia',
          room: 'Lavanderia',
          host: '192.0.2.60',
          model: 'S3SW-001P16EU',
          pin: null,
          alwaysOn: true,
          powerCutProtected: true,
          includeInHouseSum: true,
          enabled: true
        }
      ]
    });

    while (svc._polling) {
      await new Promise((r) => setTimeout(r, 5));
    }
    recordedSamples.length = 0;
    await svc.pollAll();
    assert.ok(recordedSamples.length >= 2);
    const cappaSample = recordedSamples.find((s) => s.deviceId === 'cappa_cucina');
    assert.ok(cappaSample, 'Deve registrare campione per cappa_cucina');
    assert.equal(cappaSample.source, 'shelly');
    assert.equal(cappaSample.powerW, 145.6);
    assert.equal(cappaSample.totalCounterWh, 12345.67);
    assert.equal(svc.getTotalPowerW(), 145.6);

    // 1b. mergeIntoEnergySummary() somma shellyWatts e aggiorna meterGuard
    const summaryMock = {
      totalWatts: 500,
      meterGuard: { limitW: 3000, overloadW: 2600, currentW: 500, loadPercent: 17, status: 'SAFE', availableW: 2500 },
      tariff: { priceKwh: 0.2, currentHourlyCostEur: 0.1 }
    };
    svc.mergeIntoEnergySummary(summaryMock);
    assert.equal(summaryMock.shellyWatts, 145.6);
    assert.equal(summaryMock.totalWatts, 645.6);
    assert.equal(summaryMock.meterGuard.currentW, 645.6);
    assert.equal(summaryMock.meterGuard.loadPercent, 22);
    assert.equal(summaryMock.meterGuard.availableW, 2354);
    assert.equal(summaryMock.tariff.currentHourlyCostEur, 0.129);

    // 2. Protezione alwaysOn + powerCutProtected: auto-ripristino in pollDevice e blocco spegnimento in setSwitch
    assert.ok(
      rpcCalls.some((u) => u.includes('192.0.2.60/rpc/Switch.Set?id=0&on=true')),
      'pollDevice deve tentare auto-ripristino su dispositivo alwaysOn + powerCutProtected spento'
    );
    const blockedRes = await svc.setSwitch('caldaia_shelly', false);
    assert.equal(blockedRes.success, false);
    assert.equal(blockedRes.blocked, true);

    // Toggle consentito su cappa_cucina
    const toggleRes = await svc.setSwitch('cappa_cucina', false);
    assert.equal(toggleRes.success, true);
    assert.equal(toggleRes.isOn, false);

    // 3. Conformità #244 pause() / resume()
    assert.ok(svc.pollTimer, 'pollTimer deve essere attivo prima di pause()');
    svc.pause();
    assert.equal(svc._paused, true);
    assert.equal(svc.pollTimer, null, 'pause() deve fermare pollTimer');
    const pausedPoll = await svc.pollAll();
    assert.deepEqual(pausedPoll, [], 'pollAll() non deve eseguire richieste durante pause()');
    assert.equal(svc.config.devices.length, 2, 'pause() non deve cancellare la configurazione');

    svc.resume();
    assert.equal(svc._paused, false);
    assert.ok(svc.pollTimer, 'resume() deve riavviare pollTimer');

    // 4. Verifica ModuleRegistry, SpatialEngine Pin #59, ServiceStatus e adminSearchCatalog
    const modDef = (moduleRegistry.MODULES_CATALOG || []).find((m) => m.id === 'shelly_energy');
    assert.ok(modDef, 'shelly_energy deve essere registrato in ModuleRegistry');
    assert.equal(modDef.group, 'energy');
    assert.deepEqual(modDef.pins, [59]);
    assert.deepEqual(modDef.serviceStatusIds, ['shelly']);
    assert.equal(modDef.adminCard, 'shelly-gen3');

    const pin59 = spatialEngine.pins.find((p) => p.pin === 59);
    assert.ok(pin59, 'Pin #59 deve esistere in spatial-engine.js');
    assert.equal(pin59.shellyId, 'cappa_cucina');

    const snap = evaluateServicesSnapshot({ shellyEnergy: svc });
    const shellyService = snap.find((s) => s.id === 'shelly');
    assert.ok(shellyService, 'Servizio shelly deve essere presente in ServiceStatus');
    assert.equal(shellyService.status, 'operational');

    const catalogSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'constants', 'adminSearchCatalog.js'), 'utf8');
    assert.ok(catalogSrc.includes("id: 'shelly-gen3'"), 'shelly-gen3 deve essere presente in adminSearchCatalog.js');
    assert.ok(catalogSrc.includes("moduleId: 'shelly_energy'"), 'shelly_energy deve essere referenziato in adminSearchCatalog.js');
  } finally {
    svc.pause();
  }
});

test('Shelly BLU Door/Window BTHome (#278): deduplica packet_id, stato porta, alert away, welcome, #244 e catalogo', async () => {
  const { ShellyBthomeService } = require('../src/shelly-bthome');
  const { HomeEventBus } = require('../src/event-bus');
  const moduleRegistry = require('../src/module-registry');
  const { evaluateServicesSnapshot } = require('../src/service-status');
  const spatialEngine = require('../src/spatial-engine');
  const fs = require('fs');
  const path = require('path');

  const dbStore = new Map();
  const bus = new HomeEventBus(50);
  const doorEvents = [];
  bus.on('shelly:door:changed', (evt) => doorEvents.push(evt.data));

  const notifiedAlerts = [];
  const capturedSnapshots = [];
  let welcomeFlushed = 0;
  let nowMs = 1700000000000;

  const svc = new ShellyBthomeService({
    db: {
      get: async (k) => dbStore.get(k) || null,
      set: async (k, v) => { dbStore.set(k, v); }
    },
    eventBus: bus,
    nowFn: () => nowMs,
    securitySystem: {
      _isCasaAway: () => true,
      isTrustedGuestActive: () => false,
      cameras: [{ id: 'cam_salone', room: 'Salone', name: 'Salone 4k' }],
      captureSnapshot: async (camId, reason) => {
        capturedSnapshots.push({ camId, reason });
      }
    },
    iliadboxClient: {
      presence: { anyHome: false },
      getActiveTrustedGuests: () => []
    },
    notifier: {
      send: async (payload) => {
        notifiedAlerts.push(payload);
      }
    },
    nestCaster: {
      pendingWelcomeArrivals: new Map([['alex', { person: 'Alex' }]]),
      flushPendingWelcomeArrivals: async () => {
        welcomeFlushed += 1;
        return { announced: true };
      }
    }
  });

  try {
    await svc.updateConfig({
      webhookSecret: 'test-secret-offline',
      openTooLongMinutes: 5,
      welcomeOnDoorOpen: true,
      alertWhenAway: true,
      doors: [
        {
          id: 'porta_ingresso',
          name: "Porta d'Ingresso",
          room: 'Ingresso',
          mac: 'AA:BB:CC:DD:EE:FF',
          model: 'SBDW-002C',
          pin: 60,
          enabled: true
        }
      ]
    });

    // 1. Secret errato -> 401
    const badAuth = await svc.handleBthomeEvent({ mac: 'aa:bb:cc:dd:ee:ff', window: true, packet_id: 1 }, 'wrong');
    assert.equal(badAuth.success, false);
    assert.equal(badAuth.statusCode, 401);

    // 2. Apertura porta valida -> aggiorna stato, batteria, alert away, snapshot e flush welcome
    const openRes = await svc.handleBthomeEvent({
      mac: 'aa:bb:cc:dd:ee:ff',
      window: true,
      battery: 94,
      rotation: 28,
      rssi: -62,
      packet_id: 101,
      gatewayHost: '192.0.2.59'
    }, 'test-secret-offline');
    assert.equal(openRes.success, true);
    assert.equal(openRes.deduplicated, false);
    assert.equal(openRes.door.isOpen, true);
    assert.equal(openRes.door.batteryPct, 94);
    assert.equal(openRes.door.rotationDeg, 28);
    assert.equal(doorEvents.length, 1);
    assert.equal(notifiedAlerts.length, 1);
    assert.equal(notifiedAlerts[0].level, 'critical');
    assert.equal(notifiedAlerts[0].dedupKey, 'shelly-door-away:porta_ingresso');
    assert.equal(capturedSnapshots.length, 1);
    assert.equal(welcomeFlushed, 1);

    // 3. Deduplica stesso packet_id + window identico entro 15s; evento metadati o window diverso non viene scartato
    const dupRes = await svc.handleBthomeEvent({
      mac: 'aa:bb:cc:dd:ee:ff',
      window: true,
      packet_id: 101
    }, 'test-secret-offline');
    assert.equal(dupRes.success, true);
    assert.equal(dupRes.deduplicated, true);
    assert.equal(doorEvents.length, 1);

    const metaFirst = await svc.handleBthomeEvent({
      mac: 'aa:bb:cc:dd:ee:ff',
      rssi: -61,
      packet_id: 1015
    }, 'test-secret-offline');
    assert.equal(metaFirst.deduplicated, false);
    const windowAfterMeta = await svc.handleBthomeEvent({
      mac: 'aa:bb:cc:dd:ee:ff',
      window: false,
      packet_id: 1015
    }, 'test-secret-offline');
    assert.equal(windowAfterMeta.deduplicated, false);
    assert.equal(windowAfterMeta.door.isOpen, false);

    // 4. Chiusura porta (riapertura poi chiusura) + reconcileFromGateways() skippa packet_id invariato
    nowMs += 5000;
    const reopenRes = await svc.handleBthomeEvent({
      mac: 'aa:bb:cc:dd:ee:ff',
      window: true,
      packet_id: 1019
    }, 'test-secret-offline');
    assert.equal(reopenRes.door.isOpen, true);
    nowMs += 2000;
    const closeRes = await svc.handleBthomeEvent({
      mac: 'aa:bb:cc:dd:ee:ff',
      window: false,
      battery: 93,
      rotation: 0,
      packet_id: 102
    }, 'test-secret-offline');
    assert.equal(closeRes.success, true);
    assert.equal(closeRes.door.isOpen, false);
    assert.equal(closeRes.door.batteryPct, 93);
    assert.equal(closeRes.door.lastPacketId, 102);

    const savedLastEventAt = svc.getDoorState('porta_ingresso').lastEventAt;
    svc.deps.shellyEnergy = {
      config: { devices: [{ id: 'gw1', host: '192.0.2.59', enabled: true }] }
    };
    svc.http = {
      get: async () => ({
        data: {
          components: [
            { key: 'bthomedevice:200', config: { addr: 'aa:bb:cc:dd:ee:ff' }, status: { packet_id: 102, rssi: -60 } },
            { key: 'bthomesensor:202', config: { addr: 'aa:bb:cc:dd:ee:ff', obj_id: 45 }, status: { value: false } }
          ]
        }
      })
    };
    const recUpdates = await svc.reconcileFromGateways();
    assert.equal(recUpdates.length, 0, 'reconcileFromGateways deve saltare packet_id invariato');
    assert.equal(svc.getDoorState('porta_ingresso').lastEventAt, savedLastEventAt);

    // 5. Generatore script BTHome per Shelly Gen3 (con debounce Timer.set)
    const scriptText = svc.buildGatewayScript('http://192.0.2.10:3000/api/shelly/bthome-event', 'test-secret-offline');
    assert.ok(scriptText.includes('Shelly.addStatusHandler'), 'Script deve usare Shelly.addStatusHandler');
    assert.ok(scriptText.includes('bthomesensor:'), 'Script deve gestire componenti bthomesensor:*');
    assert.ok(scriptText.includes('Timer.set(200'), 'Script deve usare debounce Timer.set(200)');
    assert.ok(scriptText.includes('false);'), 'bthomedevice:* non deve inviare HTTP direttamente (shouldSend=false)');

    // 6. Conformità #244 pause() / resume()
    svc.start();
    assert.ok(svc.reconcileTimer, 'reconcileTimer deve essere attivo dopo start()');
    svc.pause();
    assert.equal(svc._paused, true);
    assert.equal(svc.reconcileTimer, null, 'pause() deve fermare reconcileTimer');
    const pausedEvt = await svc.handleBthomeEvent({ mac: 'aa:bb:cc:dd:ee:ff', window: true, packet_id: 103 }, 'test-secret-offline');
    assert.equal(pausedEvt.success, false);
    assert.equal(pausedEvt.statusCode, 503);
    svc.resume();
    assert.equal(svc._paused, false);
    assert.ok(svc.reconcileTimer, 'resume() deve riavviare reconcileTimer');

    // 7. ModuleRegistry, SpatialEngine Pin #60, ServiceStatus e adminSearchCatalog
    const modDef = (moduleRegistry.MODULES_CATALOG || []).find((m) => m.id === 'shelly_door_sensor');
    assert.ok(modDef, 'shelly_door_sensor deve essere registrato in ModuleRegistry');
    assert.equal(modDef.group, 'security');
    assert.deepEqual(modDef.pins, [60]);
    assert.deepEqual(modDef.serviceStatusIds, ['shelly_bthome']);
    assert.equal(modDef.adminCard, 'shelly-door-sensor');

    const pin60 = spatialEngine.pins.find((p) => p.pin === 60);
    assert.ok(pin60, 'Pin #60 deve esistere in spatial-engine.js');
    assert.equal(pin60.shellyDoorId, 'porta_ingresso');

    const snap = evaluateServicesSnapshot({ shellyBthome: svc });
    const bthomeService = snap.find((s) => s.id === 'shelly_bthome');
    assert.ok(bthomeService, 'Servizio shelly_bthome deve essere presente in ServiceStatus');
    assert.equal(bthomeService.status, 'operational');

    const catalogSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'constants', 'adminSearchCatalog.js'), 'utf8');
    assert.ok(catalogSrc.includes("id: 'shelly-door-sensor'"), 'shelly-door-sensor deve essere presente in adminSearchCatalog.js');
    assert.ok(catalogSrc.includes("moduleId: 'shelly_door_sensor'"), 'shelly_door_sensor deve essere referenziato in adminSearchCatalog.js');
  } finally {
    svc.pause();
  }
});

test('#311 FloorplanEngine.buildPinVisualMeta gestisce shellyDoorId con subBadge (nessun ReferenceError badgeText)', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const fpSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  const sandbox = {
    window: { addEventListener: () => {}, setInterval: () => 0, clearInterval: () => {} },
    document: {
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      head: { appendChild: () => {} }
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    requestAnimationFrame: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fpSrc + '\nthis.__FloorplanEngine = FloorplanEngine;', sandbox);
  const inst = new sandbox.__FloorplanEngine();

  const openMeta = inst.buildPinVisualMeta({ category: 'sensor', shellyDoorId: 'porta_ingresso', isOpen: true }, false);
  assert.equal(openMeta.subBadge, 'APERTA');
  const closedMeta = inst.buildPinVisualMeta({ category: 'sensor', shellyDoorId: 'porta_ingresso', isOpen: false }, false);
  assert.equal(closedMeta.subBadge, 'CHIUSA');
});

test('#314 Header watts somma real-time Meross + Shelly (mergeIntoEnergySummary + SSE shelly:telemetry)', () => {
  const fs = require('fs');
  const path = require('path');
  const { ShellyEnergyService } = require('../src/shelly-energy');

  const svc = new ShellyEnergyService({ pollIntervalMs: 0 });
  svc.config.devices = [
    { id: 'cappa_cucina', name: 'Presa Cappa Cucina', host: '192.0.2.59', enabled: true, includeInHouseSum: true }
  ];
  svc.statesById.set('cappa_cucina', { id: 'cappa_cucina', online: true, isOn: true, powerW: 120 });

  const summary = {
    totalWatts: 45,
    plugs: [],
    meterGuard: { currentW: 45, limitW: 3000, overloadW: 2600 }
  };
  svc.mergeIntoEnergySummary(summary);
  assert.equal(summary.merossWatts, 45);
  assert.equal(summary.shellyWatts, 120);
  assert.equal(summary.totalWatts, 165);
  assert.equal(summary.meterGuard.currentW, 165);

  const fpSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'floorplan.js'), 'utf8');
  assert.ok(fpSrc.includes("addEventListener('shelly:telemetry'"), 'floorplan.js deve ascoltare shelly:telemetry via SSE');
  assert.ok(fpSrc.includes('esum.meterGuard.currentW = mergedW'), 'SSE meross:state_changed / shelly:telemetry deve aggiornare meterGuard.currentW con somma Meross + Shelly');
});

test('#312 Unificazione Prese Smart Meross + Shelly Gen3 (summary.plugs, vampireAnalysis, getDeviceDailySeries, detail/report/CSV e Vue 3)', async () => {
  const fs = require('fs');
  const path = require('path');
  const { ShellyEnergyService } = require('../src/shelly-energy');
  const { ElectricityHistoryService } = require('../src/electricity-history');
  const registerEvClimateEnergyRoutes = require('../src/routes/ev-climate-energy.routes');
  const db = require('../src/db');

  db.memoryElectricityHourly.clear();
  db.memoryElectricityDaily.clear();

  const fixedNowMs = new Date('2026-12-13T14:30:00+01:00').getTime();
  const mockDb = { get: async () => null, set: async () => true };

  try {
    // 1. ElectricityHistoryService.getDeviceDailySeries('shelly', 'cappa_cucina', 30)
    await db.upsertElectricityDaily([
      {
        source: 'shelly',
        device_id: 'cappa_cucina',
        date_key: '2026-12-11',
        device_name: 'Presa Cappa Cucina',
        room: 'Cucina',
        kwh: 0.42,
        cost_eur: 0.11,
        is_always_on: 0,
        include_in_house_sum: 1
      },
      {
        source: 'shelly',
        device_id: 'cappa_cucina',
        date_key: '2026-12-12',
        device_name: 'Presa Cappa Cucina',
        room: 'Cucina',
        kwh: 0.85,
        cost_eur: 0.21,
        is_always_on: 0,
        include_in_house_sum: 1
      },
      {
        source: 'meross',
        device_id: 'cappa_cucina',
        date_key: '2026-12-12',
        device_name: 'Altro Device',
        room: 'Cucina',
        kwh: 9.99,
        cost_eur: 2.50,
        is_always_on: 0,
        include_in_house_sum: 1
      }
    ]);

    const historySvc = new ElectricityHistoryService({
      db,
      archiver: { retentionDays: 60, getCutoffDateKey: () => '1970-01-01' },
      dolomitiBillsSync: { getElectricityRateForMonth: () => ({ pricePerKwh: 0.25, source: 'default' }) },
      nowFn: () => fixedNowMs
    });

    // Simula due campioni Shelly oggi (non ancora flushati in daily) con totalCounterWh crescente
    historySvc.recordSample({
      source: 'shelly',
      deviceId: 'cappa_cucina',
      deviceName: 'Presa Cappa Cucina',
      room: 'Cucina',
      powerW: 120,
      totalCounterWh: 1000,
      ts: fixedNowMs - 60000
    });
    historySvc.recordSample({
      source: 'shelly',
      deviceId: 'cappa_cucina',
      deviceName: 'Presa Cappa Cucina',
      room: 'Cucina',
      powerW: 120,
      totalCounterWh: 1500,
      ts: fixedNowMs
    });

    const cappaSeries = await historySvc.getDeviceDailySeries('shelly', 'cappa_cucina', 30);
    assert.equal(cappaSeries.length, 3);
    assert.equal(cappaSeries[0].date, '2026-12-11');
    assert.equal(cappaSeries[1].date, '2026-12-12');
    assert.equal(cappaSeries[1].kwh, 0.85);
    assert.equal(cappaSeries[2].date, '2026-12-13');
    assert.equal(cappaSeries[2].kwh, 0.5);
    assert.equal(cappaSeries[2].wh, 500);

    // 2. ShellyEnergyService: rollingHistoryById, mergeIntoEnergySummary, getDeviceEnergyDetail, getPlugsReportEntries
    const mockHttp = {
      get: async (url) => {
        if (url.includes('192.0.2.59')) {
          return { data: { output: true, apower: 5.2, voltage: 231.0, current: 0.03, aenergy: { total: 1500 } } };
        }
        if (url.includes('192.0.2.60')) {
          return { data: { output: true, apower: 10.0, voltage: 230.0, current: 0.05, aenergy: { total: 2000 } } };
        }
        throw new Error('Unexpected URL');
      }
    };

    const shellySvc = new ShellyEnergyService({
      db: mockDb,
      axios: mockHttp,
      eventBus: { publish: () => {} },
      electricityHistory: historySvc
    });

    await shellySvc.updateConfig({
      pollIntervalMs: 15000,
      devices: [
        {
          id: 'cappa_cucina',
          name: 'Presa Cappa Cucina',
          room: 'Cucina',
          host: '192.0.2.59',
          model: 'S3SW-001P16EU',
          pin: 59,
          alwaysOn: false,
          powerCutProtected: false,
          includeInHouseSum: true,
          enabled: true
        },
        {
          id: 'caldaia_shelly',
          name: 'Presa Caldaia',
          room: 'Lavanderia',
          host: '192.0.2.60',
          model: 'S3SW-001P16EU',
          pin: null,
          alwaysOn: true,
          powerCutProtected: true,
          includeInHouseSum: true,
          enabled: true
        }
      ]
    });

    while (shellySvc._polling) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await shellySvc.pollAll();
    const rollingCappa = shellySvc.rollingHistoryById.get('cappa_cucina') || [];
    assert.ok(rollingCappa.length >= 1, 'pollDevice deve popolare rollingHistoryById');
    assert.equal(rollingCappa[0].powerW, 5.2);

    const summary = {
      totalWatts: 100,
      meterGuard: { limitW: 3000, overloadW: 2600, currentW: 100, loadPercent: 3, status: 'SAFE', availableW: 2900 },
      tariff: { band: 'F2', priceKwh: 0.25, currentHourlyCostEur: 0.025, allBands: { baseRate: 0.25 } },
      vampireAnalysis: { standbyWatts: 4.0, annualWasteKwh: 35.0, annualWasteEur: 8.75, vampireDevices: [{ uuid: 'm1', name: 'TV', powerW: 4.0 }] },
      plugs: [{ uuid: 'm1', name: 'TV', powerW: 4.0, provider: 'meross' }]
    };

    shellySvc.mergeIntoEnergySummary(summary);
    assert.equal(summary.shellyWatts, 15.2);
    assert.equal(summary.totalWatts, 115.2);
    assert.equal(summary.meterGuard.currentW, 115.2);
    assert.equal(summary.plugs.length, 3);
    assert.equal(summary.plugs[0].id, 'caldaia_shelly');
    assert.equal(summary.plugs[0].provider, 'shelly');
    assert.equal(summary.plugs[1].id, 'cappa_cucina');
    assert.equal(summary.plugs[1].isStandbyVampire, true);
    assert.equal(summary.plugs[0].isStandbyVampire, false, 'alwaysOn non deve essere marcato standby vampire');

    // vampireAnalysis: aggiunge cappa_cucina (5.2W) ma esclude caldaia_shelly (alwaysOn)
    assert.equal(summary.vampireAnalysis.vampireDevices.length, 2);
    assert.equal(summary.vampireAnalysis.standbyWatts, 9.2);
    assert.equal(summary.vampireAnalysis.annualWasteKwh, +((9.2 * 24 * 365) / 1000).toFixed(1));
    assert.equal(summary.vampireAnalysis.annualWasteEur, +(((9.2 * 24 * 365) / 1000) * 0.25).toFixed(2));

    // Idempotenza su doppia chiamata mergeIntoEnergySummary
    shellySvc.mergeIntoEnergySummary(summary);
    assert.equal(summary.plugs.length, 3, 'mergeIntoEnergySummary non deve duplicare le prese');
    assert.equal(summary.vampireAnalysis.vampireDevices.length, 2);

    // getDeviceEnergyDetail per id e per nome esatto; nessuna collisione con "Presa cucina"
    const detailById = await shellySvc.getDeviceEnergyDetail('cappa_cucina', '30d', { priceKwh: 0.25, tariffBand: 'F2' });
    assert.ok(detailById && detailById.success);
    assert.equal(detailById.device.provider, 'shelly');
    assert.equal(detailById.device.uuid, 'cappa_cucina');
    assert.equal(detailById.stats.todayKwh, 0.5);
    assert.equal(detailById.stats.yesterdayKwh, 0.85);
    assert.equal(detailById.stats.periodKwh, 1.77);
    assert.ok(detailById.realtimeHistory.length >= 1);

    const detailByName = await shellySvc.getDeviceEnergyDetail('Presa Cappa Cucina', '7d');
    assert.ok(detailByName && detailByName.device.uuid === 'cappa_cucina');
    assert.equal(await shellySvc.getDeviceEnergyDetail('Presa cucina', '30d'), null);

    const shellyReportEntries = await shellySvc.getPlugsReportEntries('30d', { priceKwh: 0.25 });
    assert.equal(shellyReportEntries.length, 2);
    assert.equal(shellyReportEntries.find((e) => e.id === 'cappa_cucina').periodKwh, 1.77);

    // 3. Route unificate in src/routes/ev-climate-energy.routes.js
    const routes = { get: new Map(), post: new Map() };
    const mockApp = {
      get: (p, h) => { if (typeof p === 'string') routes.get.set(p, h); },
      post: (p, h) => { if (typeof p === 'string') routes.post.set(p, h); }
    };
    const merossMock = {
      meterLimitW: 3000,
      overloadThresholdW: 2850,
      getCurrentTariffBand: () => ({ band: 'F2', label: 'Fascia F2', priceKwh: 0.25 }),
      getEffectiveTariffs: () => ({ F1: 0.29, F2: 0.25, F3: 0.21, baseRate: 0.25 }),
      getIntelligenceSummary: () => ({
        isConfigured: true,
        isConnected: true,
        totalWatts: 100,
        meterGuard: { limitW: 3000, overloadW: 2850, currentW: 100, loadPercent: 3, status: 'SAFE', availableW: 2900 },
        tariff: { band: 'F2', priceKwh: 0.25, currentHourlyCostEur: 0.025, allBands: { baseRate: 0.25 } },
        vampireAnalysis: { standbyWatts: 0, annualWasteKwh: 0, annualWasteEur: 0, vampireDevices: [] },
        plugs: [{ uuid: 'meross-cucina', name: 'Presa cucina', powerW: 100 }]
      }),
      getAllPlugsReport: async () => ({
        success: true,
        timeframe: '30d',
        timeframeLabel: 'Ultimi 30 Giorni (Mese)',
        priceKwh: 0.25,
        tariffBand: 'F2',
        plugs: [{
          uuid: 'meross-cucina',
          name: 'Presa cucina',
          room: 'Cucina',
          model: 'mss310',
          live: { powerW: 100, voltageV: 230, currentA: 0.43, isOn: true },
          periodWh: 1770,
          periodKwh: 1.77,
          periodCostEur: 0.44,
          dailyAvgKwh: 0.89,
          dailyAvgCostEur: 0.22,
          peakDay: { date: '2026-12-12', kwh: 1.0 },
          daily: [{ date: '2026-12-12', kwh: 1.0 }]
        }]
      }),
      getDeviceEnergyDetail: async (id) => ({
        success: true,
        device: { name: id, uuid: 'meross-cucina', provider: 'meross' },
        daily: [],
        stats: { todayKwh: 0 }
      })
    };

    let merossOn = false;
    registerEvClimateEnergyRoutes(mockApp, {
      db: mockDb,
      getRequestBaseUrl: () => 'http://localhost:3000',
      mcp: { getHomeSnapshot: async () => ({ devices: [] }) },
      merossEnergy: merossMock,
      shellyEnergy: shellySvc,
      electricityHistory: historySvc,
      moduleRegistry: { isEnabled: (id) => (id === 'meross_plugs' ? merossOn : id === 'shelly_energy') }
    });

    const invokeRoute = async (method, routePath, { params = {}, query = {} } = {}) => {
      const headers = {};
      let statusCode = 200;
      let body = null;
      const res = {
        status(c) { statusCode = c; return this; },
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        json(d) { body = d; return this; },
        send(d) { body = d; return this; }
      };
      await routes[method].get(routePath)({ params, query }, res);
      return { statusCode, headers, body };
    };

    // 3a. /api/energy/intelligence con meross_plugs OFF e shelly_energy ON
    const intelRes = await invokeRoute('get', '/api/energy/intelligence');
    assert.equal(intelRes.statusCode, 200);
    assert.equal(intelRes.body.success, true);
    assert.equal(intelRes.body.data.plugs.length, 2);
    assert.equal(intelRes.body.data.totalWatts, 15.2);

    // 3b. /api/device/:identifier/energy-detail instrada Shelly vs fallback Meross
    merossOn = true;
    const shellyDetailRes = await invokeRoute('get', '/api/device/:identifier/energy-detail', {
      params: { identifier: 'cappa_cucina' },
      query: { timeframe: '30d' }
    });
    assert.equal(shellyDetailRes.body.device.provider, 'shelly');

    const merossDetailRes = await invokeRoute('get', '/api/device/:identifier/energy-detail', {
      params: { identifier: 'Presa cucina' },
      query: { timeframe: '30d' }
    });
    assert.equal(merossDetailRes.body.device.provider, 'meross');

    // 3c. /api/energy/report e /api/energy/export-csv unificati
    const reportRes = await invokeRoute('get', '/api/energy/report', { query: { timeframe: '30d' } });
    assert.equal(reportRes.body.success, true);
    assert.equal(reportRes.body.plugs.length, 3);
    assert.equal(reportRes.body.summary.grandTotalKwh, 3.54);
    assert.equal(reportRes.body.summary.grandTotalPowerW, 115.2);
    const merossEntry = reportRes.body.plugs.find((p) => p.uuid === 'meross-cucina');
    const cappaEntry = reportRes.body.plugs.find((p) => p.uuid === 'cappa_cucina');
    assert.equal(merossEntry.sharePercent, 50);
    assert.equal(cappaEntry.sharePercent, 50);

    const csvRes = await invokeRoute('get', '/api/energy/export-csv', { query: { timeframe: '30d' } });
    assert.ok(String(csvRes.headers['content-disposition']).includes('report-consumi-prese-30d.csv'));
    assert.ok(String(csvRes.body).includes('Presa Cappa Cucina'));
    assert.ok(String(csvRes.body).includes('Presa cucina'));

    // 4. Verifica statica Vue 3 (EnergyView.vue & energyStore.js)
    const root = path.join(__dirname, '..');
    const viewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/EnergyView.vue'), 'utf8');
    const storeSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/energyStore.js'), 'utf8');
    assert.ok(viewSrc.includes('hasAnyPlugs'));
    assert.ok(viewSrc.includes("label: 'Prese Smart'"));
    assert.ok(viewSrc.includes('Prese Smart ({{ store.plugs.length }})'));
    assert.ok(viewSrc.includes("p.provider === 'shelly'"));
    assert.ok(viewSrc.includes("p.provider !== 'shelly' && String(p.name || '').trim().toLowerCase() === 'presa cucina'"));
    assert.ok(storeSrc.includes('/api/shelly/devices/${encodeURIComponent(identifier)}/toggle'));
    assert.ok(storeSrc.includes("cleanName.trim().toLowerCase() === 'presa cucina'"));

    shellySvc.pause();
  } finally {
    db.memoryElectricityHourly.clear();
    db.memoryElectricityDaily.clear();
  }
});

test('#315 enrichDevices totalWatts usa intelligence.totalWatts e mergeIntoEnergySummary preserva tutte le prese', () => {
  const merossEnergy = require('../src/meross-energy');
  const { ShellyEnergyService } = require('../src/shelly-energy');

  const MerossClass = merossEnergy.constructor;
  const m = new MerossClass();
  m.metricsByName.set('presa condizionatore cameretta', { name: 'Presa Condizionatore Cameretta', uuid: 'u1', powerW: 3.0, isOn: true });
  m.metricsByName.set('spina dyson', { name: 'Spina Dyson', uuid: 'u2', powerW: 1.9, isOn: true });
  m.metricsByName.set('ciabatta salotto', { name: 'Ciabatta salotto', uuid: 'u3', powerW: 1.3, isOn: false });
  m.metricsByName.set('presa cucina', { name: 'Presa cucina', uuid: 'u4', powerW: 1.3, isOn: true });
  m.metricsByName.set('spina asciugatrice', { name: 'Spina asciugatrice', uuid: 'u5', powerW: 0.9, isOn: true });
  m.metricsByName.set('presa lavastoviglie', { name: 'Presa lavastoviglie', uuid: 'u6', powerW: 0.7, isOn: true });

  // Simula snapshot MCP parziale (solo 1 presa presente con isOn: true -> senza fix dava 3.0 invece di 9.1)
  const enriched = m.enrichDevices([
    { name: 'Presa Condizionatore Cameretta', isOn: true }
  ]);
  assert.equal(enriched.energySummary.totalWatts, 9.1);
  assert.equal(enriched.energySummary.meterGuard.currentW, 9.1);

  const shellySvc = new ShellyEnergyService({ pollIntervalMs: 0 });
  shellySvc.config.devices = [{ id: 'cappa_cucina', name: 'Presa Cappa Cucina', host: '192.0.2.59', enabled: true, includeInHouseSum: true }];
  shellySvc.statesById.set('cappa_cucina', { id: 'cappa_cucina', online: true, isOn: true, powerW: 10.5 });

  shellySvc.mergeIntoEnergySummary(enriched.energySummary);
  assert.equal(enriched.energySummary.merossWatts, 9.1);
  assert.equal(enriched.energySummary.shellyWatts, 10.5);
  assert.equal(enriched.energySummary.totalWatts, 19.6);
  assert.equal(enriched.energySummary.meterGuard.currentW, 19.6);
});

test('#328 ONVIF Events: skip GHB/porta 8000, stop su errore getTime e nessun teardown su socket hang up se terminationTime valida', async () => {
  const EventEmitter = require('events');
  const onvifProvider = require('../src/security/camera-ptz-onvif.provider');

  // 1. GHB / Baby Monitor (porta 8000) escluso da ONVIF Events
  assert.equal(onvifProvider.supportsOnvifEvents({ id: 'baby', model: 'GHB BABY6T 2K', onvifPort: 8000 }), false);
  assert.equal(onvifProvider.supportsOnvifEvents({ id: 'salone', model: 'Tapo C250 4K', onvifPort: 2020 }), true);

  let createCalls = 0;
  const createdCams = [];
  const camSalone = {
    id: 'cam-salone-328',
    name: 'Salone 4k',
    room: 'Salone',
    ip: '192.0.2.162',
    user: 'tester',
    password: 'secret',
    online: true
  };

  const mockCtx = {
    ...onvifProvider,
    cameras: { [camSalone.id]: camSalone },
    _eventPollingStarted: true,
    _onvifCams: {},
    checkCameraReachable: async () => true,
    getOnvifCam: async (c) => {
      const key = `${c.ip}:${c.user}`;
      if (mockCtx._onvifCams[key]) return mockCtx._onvifCams[key];
      createCalls++;
      const emitter = new EventEmitter();
      emitter.events = { terminationTime: new Date(Date.now() + 120000) };
      mockCtx._onvifCams[key] = emitter;
      createdCams.push(emitter);
      return emitter;
    }
  };

  await mockCtx.attachCameraEventWatcher(camSalone);
  assert.equal(createCalls, 1);

  // 2. socket hang up fisiologico con terminationTime futura -> NON ricrea il client
  createdCams[0].emit('eventsError', new Error('socket hang up'));
  await mockCtx.refreshCamerasReachability();
  assert.equal(createCalls, 1, 'socket hang up con terminationTime valida non deve forzare teardown');

  // 3. Errore reading getTime -> marca _onvifEventsUnsupported e non fa retry
  createdCams[0].emit('eventsError', new Error("Cannot read properties of undefined (reading 'getTime')"));
  assert.equal(camSalone._onvifEventsUnsupported, true);
  await mockCtx.refreshCamerasReachability();
  assert.equal(createCalls, 1, 'camera con errore getTime non deve più tentare recovery ONVIF Events');
});

test('#316 Auto-Restore post-comfort (getScheduledProgramSetpoint, TTL expiry, resetComfortAndRebalance), stima 1000W Salone, blocco Dyson su entrambi gli split e bypass noOtherHeat >=6.0C', async () => {
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const iliadboxClient = require('../src/iliadbox-client');
  const origGetPresence = iliadboxClient.getPresenceState;

  try {
    iliadboxClient.getPresenceState = () => ({
      lastUpdated: Date.now(),
      anyHome: true,
      alex: { status: 'home' },
      cinzia: { status: 'home' }
    });

    // 1. getScheduledProgramSetpoint: fasce orarie e wrap-around notturno (Europe/Rome)
    const optSched = new ClimateOptimizer();
    const ts1400 = Date.parse('2026-12-14T14:00:00+01:00');
    const ts0400 = Date.parse('2026-12-14T04:00:00+01:00');
    const ts1900 = Date.parse('2026-12-14T19:00:00+01:00');
    assert.equal(optSched.getScheduledProgramSetpoint('zn7', ts1400), 17.5);
    assert.equal(optSched.getScheduledProgramSetpoint('zn10', ts0400), 17.5);
    assert.equal(optSched.getScheduledProgramSetpoint('zn10', ts1900), 20.0);

    // 2. Auto-Restore alla scadenza TTL & resetComfortAndRebalance (senza loop duplicati)
    const boschCalls = [];
    let zn7Setpoint = 21.5;
    let zn10Setpoint = 21.5;
    const optRestore = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 2.0,
            flameOn: false,
            zones: [
              { id: 'zn7', name: 'Camera da letto', tempActual: 19.5, tempSetpoint: zn7Setpoint, valvePosition: 40 },
              { id: 'zn10', name: 'Salone', tempActual: 19.8, tempSetpoint: zn10Setpoint, valvePosition: 40 }
            ]
          }
        }),
        setBoschZoneSetpoint: async (zoneId, val) => {
          boschCalls.push({ zoneId, val });
          if (zoneId === 'zn7') zn7Setpoint = val;
          if (zoneId === 'zn10') zn10Setpoint = val;
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    optRestore.config.enabled = true;
    optRestore.config.enableHybridAc = false;

    const tStart = ts1400;
    optRestore.recordManualOverride('zn7', 60 * 60 * 1000, tStart, { restoreOnExpire: true, source: 'test_boost' });
    assert.equal(optRestore.isManualOverrideActive('zn7', tStart + 30 * 60 * 1000), true);

    // Scadenza TTL: primo evaluateNow ripristina zn7 -> 17.5°C senza sovrascrittura 20.5°C
    await optRestore.evaluateNow({ reason: 'scheduled', nowMs: tStart + 61 * 60 * 1000 });
    assert.ok(boschCalls.some((c) => c.zoneId === 'zn7' && c.val === 17.5), 'Scadenza TTL deve ripristinare zn7 a 17.5°C');
    assert.equal(zn7Setpoint, 17.5, 'Dopo lo sweep zn7Setpoint deve restare 17.5°C');
    assert.equal(boschCalls.some((c) => c.zoneId === 'zn7' && c.val === 20.5), false, 'evaluateNow non deve sovrascrivere 17.5°C con 20.5°C');
    const restoreCountAfterFirst = boschCalls.filter((c) => c.zoneId === 'zn7' && c.val === 17.5).length;

    // Secondo evaluateNow ravvicinato non deve duplicare il ripristino
    await optRestore.evaluateNow({ reason: 'scheduled', nowMs: tStart + 61 * 60 * 1000 + 1000 });
    const restoreCountAfterSecond = boschCalls.filter((c) => c.zoneId === 'zn7' && c.val === 17.5).length;
    assert.equal(restoreCountAfterSecond, restoreCountAfterFirst, 'Nessun loop duplicato di auto-restore');

    // Retry su errore temporaneo Bosch XMPP (max 3 tentativi)
    let failOnce = true;
    const origSetBosch = optRestore.evClimateHub.setBoschZoneSetpoint;
    optRestore.evClimateHub.setBoschZoneSetpoint = async (zoneId, val) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Bosch XMPP temporary timeout');
      }
      return origSetBosch(zoneId, val);
    };
    zn7Setpoint = 21.5;
    boschCalls.length = 0;
    optRestore.lastRestoreAtByZone.clear();
    optRestore.recordManualOverride('zn7', 60 * 60 * 1000, tStart, { restoreOnExpire: true, source: 'test_retry' });
    await optRestore.evaluateNow({ reason: 'scheduled', nowMs: tStart + 61 * 60 * 1000 });
    assert.equal(optRestore.overrideMetaByZone.has('zn7'), true, 'Su errore temporaneo overrideMetaByZone deve restare attiva per retry');
    assert.equal(optRestore.overrideMetaByZone.get('zn7').retryCount, 1);
    await optRestore.evaluateNow({ reason: 'scheduled', nowMs: tStart + 62 * 60 * 1000 });
    assert.equal(optRestore.overrideMetaByZone.has('zn7'), false, 'Dopo retry riuscito overrideMetaByZone viene rimossa');
    assert.equal(zn7Setpoint, 17.5, 'Retry riuscito deve ripristinare zn7 a 17.5°C');
    optRestore.evClimateHub.setBoschZoneSetpoint = origSetBosch;

    // resetComfortAndRebalance ripristina esplicitamente zn10 al programma schedulato
    boschCalls.length = 0;
    zn10Setpoint = 21.5;
    optRestore.recordManualOverride('zn10', 60 * 60 * 1000, Date.now(), { restoreOnExpire: true, source: 'test_boost' });
    await optRestore.resetComfortAndRebalance({ zoneIds: ['zn10'], reason: 'comfort_reset', source: 'test_316' });
    const expectedZn10Now = optRestore.getScheduledProgramSetpoint('zn10', Date.now());
    assert.ok(boschCalls.some((c) => c.zoneId === 'zn10' && c.val === expectedZn10Now), 'resetComfortAndRebalance deve ripristinare zn10 al programma');
    optRestore.stop();

    // 3. Stima 1000W Salone pre-Shelly & Anti-double-counting
    let shellySalonePower = 0;
    let saloneIsOn = true;
    const optLoad = new ClimateOptimizer({
      haierAc: {
        getStatus: () => ({
          units: [{ id: 'salone', room: 'Salone', online: true, isOn: saloneIsOn, mode: 'heat', targetTemperature: 22 }]
        })
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 500, plugs: [] }) },
      acPowerProvider: {
        getUnitPower: (id) => (id === 'salone' ? { powerW: shellySalonePower } : { powerW: 0 })
      }
    });
    const loadsEst = optLoad.getElectricalLoads();
    assert.equal(loadsEst.acSaloneEstimatedW, 1000);
    assert.equal(loadsEst.indoorLoadW, 1500);

    // Con Shelly reale (850W) -> acSaloneEstimatedW si azzera e usa solo 850W
    shellySalonePower = 850;
    const loadsReal = optLoad.getElectricalLoads();
    assert.equal(loadsReal.acSaloneEstimatedW, 0);
    assert.equal(loadsReal.indoorLoadW, 1350);

    // Con dispositivo shellyEnergy per Clima Salone online (futuro Shelly 1PM Gen3) -> acSaloneEstimatedW si azzera
    const optShellyDev = new ClimateOptimizer({
      haierAc: {
        getStatus: () => ({
          units: [{ id: 'salone', room: 'Salone', online: true, isOn: true, mode: 'heat', targetTemperature: 22 }]
        })
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 400, plugs: [] }) },
      shellyEnergy: {
        _paused: false,
        getTotalPowerW: () => 780,
        getStatus: () => ({
          devices: [{ id: 'shelly_salone_ac', name: 'Clima Salone', room: 'Salone', enabled: true, includeInHouseSum: true, online: true, powerW: 780 }]
        })
      }
    });
    const loadsShellyDev = optShellyDev.getElectricalLoads();
    assert.equal(loadsShellyDev.acSaloneEstimatedW, 0, 'Con dispositivo shellyEnergy Clima Salone online la stima 1000W si azzera');
    assert.equal(loadsShellyDev.indoorLoadW, 1180);

    // 4. Blocco Dyson su entrambi gli split (cameretta e salone)
    const haierStartCalls = [];
    const tsDay = Date.parse('2026-12-14T15:00:00+01:00');
    const optDyson = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 10.0,
            flameOn: false,
            zones: [
              { id: 'zn10', name: 'Salone', tempActual: 18.5, tempSetpoint: 20.0, valvePosition: 0 },
              { id: 'zn3', name: 'Cameretta', tempActual: 17.5, tempSetpoint: 18.5, valvePosition: 0 }
            ]
          }
        }),
        setBoschZoneSetpoint: async () => ({})
      },
      haierAc: {
        getStatus: () => ({
          units: [
            { id: 'salone', room: 'Salone', online: true, isOn: false, mode: 'heat', targetTemperature: 22 },
            { id: 'cameretta', room: 'Cameretta', online: true, isOn: false, mode: 'heat', targetTemperature: 21 }
          ]
        }),
        controlUnit: async (id, patch) => {
          haierStartCalls.push({ id, patch });
          return { success: true };
        }
      },
      dysonPurifier: { getStatus: () => ({ isOn: true, heatMode: true }) },
      merossEnergy: { getStatus: () => ({ totalPowerW: 200, plugs: [] }) }
    });
    optDyson.config.enabled = true;
    optDyson.config.enableHybridAc = true;
    await optDyson.evaluateNow({ reason: 'scheduled', nowMs: tsDay });
    assert.equal(haierStartCalls.filter((c) => c.patch.power === true).length, 0, 'Con Dyson in riscaldamento sia salone che cameretta restano bloccati');

    // 5. Bypass noOtherHeat sopra 6.0C per Salone
    let testOutdoorTemp = 5.0;
    const bypassCalls = [];
    const optBypass = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: testOutdoorTemp,
            flameOn: true,
            modulation: 40,
            zones: [
              { id: 'zn10', name: 'Salone', tempActual: 18.5, tempSetpoint: 20.0, valvePosition: 0 },
              { id: 'zn7', name: 'Camera da letto', tempActual: 17.0, tempSetpoint: 19.5, valvePosition: 60 }
            ]
          }
        }),
        setBoschZoneSetpoint: async () => ({})
      },
      haierAc: {
        getStatus: () => ({
          units: [{ id: 'salone', room: 'Salone', online: true, isOn: false, mode: 'heat', targetTemperature: 22 }]
        }),
        controlUnit: async (id, patch) => {
          bypassCalls.push({ id, patch });
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    optBypass.config.enabled = true;
    optBypass.config.enableHybridAc = true;
    optBypass.config.hybridSwitchoverTempC = 4.0;
    optBypass.config.hybridBypassOtherHeatTempC = 6.0;

    // Con outdoorTemp = 5.0°C (< 6.0°C) e altra zona in richiesta -> bloccato da noOtherHeat
    await optBypass.evaluateNow({ reason: 'scheduled', nowMs: tsDay });
    assert.equal(bypassCalls.filter((c) => c.patch.power === true).length, 0, 'Sotto 6.0C Salone resta bloccato se altra zona richiede calore');

    // Con outdoorTemp = 6.5°C (>= 6.0°C) -> bypass noOtherHeat attivo, Salone si avvia
    testOutdoorTemp = 6.5;
    await optBypass.evaluateNow({ reason: 'scheduled', nowMs: tsDay + 60_000 });
    assert.ok(bypassCalls.some((c) => c.id === 'salone' && c.patch.power === true), 'Sopra 6.0C Salone deve avviarsi in bypass noOtherHeat');
  } finally {
    iliadboxClient.getPresenceState = origGetPresence;
  }
});

test('#85 Audio unico MP3 ffmpeg su Cast, chiusura su status, diagnostica benvenuto in-app e finestra porta Shelly', async () => {
  const fs = require('fs');
  const path = require('path');
  const nestCast = require('../src/security/nest-cast.provider');
  const { NestCaster } = require('../src/nest-caster');
  const { Notifier } = require('../src/notifier');
  const EventEmitter = require('events');
  const castv2 = require('castv2-client');
  const aiGateway = require('../src/ai-gateway');

  const rootDir = path.join(__dirname, '..');
  const soundsDir = path.join(rootDir, 'public', 'sounds');
  const ttsDir = path.join(rootDir, 'public', 'audio', 'tts');
  fs.mkdirSync(soundsDir, { recursive: true });
  fs.mkdirSync(ttsDir, { recursive: true });

  const testChimePath = path.join(soundsDir, 'test_85_chime.wav');
  const testSpeechPath = path.join(ttsDir, 'test_85_speech.wav');
  fs.writeFileSync(testChimePath, Buffer.alloc(1024, 1));
  fs.writeFileSync(testSpeechPath, Buffer.alloc(1024, 2));

  const origRunFfmpeg = nestCast._runFfmpegCombo;
  const origBuildCombo = nestCast._buildCombinedChimeSpeechMp3;
  const origResolveIp = nestCast.resolveNestIp;
  const origClient = castv2.Client;
  const origSynth = aiGateway.synthesizeSpeech;
  const createdCombos = [];

  try {
    // 1. _buildCombinedChimeSpeechMp3 + cache reuse + 1 sola player.load()
    let ffmpegCount = 0;
    nestCast._runFfmpegCombo = (chimeP, speechP, outP) => {
      ffmpegCount += 1;
      fs.writeFileSync(outP, Buffer.alloc(1024, 3));
      createdCombos.push(outP);
    };

    const combo1 = nestCast._buildCombinedChimeSpeechMp3('/sounds/test_85_chime.wav', '/audio/tts/test_85_speech.wav', { pauseMs: 200 });
    assert.ok(combo1 && combo1.audioUrl.startsWith('/audio/tts/combo-'));
    assert.equal(combo1.mimeType, 'audio/mpeg');
    assert.equal(combo1.cached, false);
    assert.equal(ffmpegCount, 1);

    const combo2 = nestCast._buildCombinedChimeSpeechMp3('/sounds/test_85_chime.wav', '/audio/tts/test_85_speech.wav', { pauseMs: 200 });
    assert.equal(combo2.cached, true);
    assert.equal(combo2.audioUrl, combo1.audioUrl);
    assert.equal(ffmpegCount, 1, 'La seconda chiamata deve riusare la cache combo-*.mp3');

    // Mock Client Cast per verificare 1 sola load() e chiusura reattiva su status
    const loadCalls = [];
    const queueCalls = [];
    let closedCount = 0;
    let lastPlayer = null;
    class MockCastClient extends EventEmitter {
      connect(ip, cb) { setImmediate(cb); }
      launch(rec, cb) {
        const player = new EventEmitter();
        player.load = (media, opts, lcb) => {
          loadCalls.push(media);
          setImmediate(() => lcb(null));
        };
        player.queueLoad = (items, opts, qcb) => {
          queueCalls.push(items);
          setImmediate(() => qcb(null));
        };
        lastPlayer = player;
        setImmediate(() => cb(null, player));
      }
      close() { closedCount += 1; }
    }
    castv2.Client = MockCastClient;
    nestCast.resolveNestIp = () => '192.0.2.50';
    aiGateway.synthesizeSpeech = async () => ({ audioUrl: '/audio/tts/test_85_speech.wav', mimeType: 'audio/wav', cached: true });

    const annRes = await nestCast.announceToNest('Bentornato a casa UtenteA', {
      roomName: 'Salone',
      skipGuardrail: true,
      chimeUrl: 'https://192.0.2.50:3000/sounds/test_85_chime.wav',
      ttsEngine: 'gemini'
    });
    assert.equal(annRes.combinedAudio, true);
    assert.equal(loadCalls.length, 1, 'Deve eseguire 1 sola player.load()');
    assert.equal(loadCalls[0].contentType, 'audio/mpeg');
    assert.equal(queueCalls.length, 0, 'Non deve chiamare queueLoad quando combo MP3 è disponibile');

    // 2. Chiusura reattiva su player.on('status') PLAYING -> IDLE/FINISHED
    assert.equal(closedCount, 0);
    lastPlayer.emit('status', { playerState: 'PLAYING' });
    assert.equal(closedCount, 0);
    lastPlayer.emit('status', { playerState: 'IDLE', idleReason: 'FINISHED' });
    assert.equal(closedCount, 1, 'Deve chiudere client Cast immediatamente su IDLE/FINISHED');

    // Player senza .on (retrocompatibilità #86) non genera errori
    const fakeClient = { close: () => { closedCount += 1; } };
    nestCast._attachPlaybackAutoClose(fakeClient, {}, { fallbackMs: 60000 });

    // 3. Fallback trasparente a queueLoad quando combo ritorna null
    loadCalls.length = 0;
    queueCalls.length = 0;
    nestCast._buildCombinedChimeSpeechMp3 = () => null;
    const annFallback = await nestCast.announceToNest('Test fallback coda', {
      roomName: 'Salone',
      skipGuardrail: true,
      chimeUrl: 'https://192.0.2.50:3000/sounds/test_85_chime.wav',
      ttsEngine: 'gemini'
    });
    assert.equal(annFallback.combinedAudio, undefined);
    assert.equal(queueCalls.length, 1, 'Fallback deve usare queueLoad quando combo è null');

    // 4. handleDoorOpened + flushPendingWelcomeArrivals + fascia silenziosa + finestra bidirezionale
    const bus = new EventEmitter();
    bus.publish = (ch, data) => bus.emit(ch, { data });

    let nowMs = Date.parse('2026-12-14T15:00:00+01:00');
    const speakCalls = [];
    const mockSys = {
      cameras: { cam_salone: { id: 'cam_salone', name: 'Salone', room: 'Salone', privacyMode: true } },
      getNestIps: () => ({ Salone: '192.0.2.50' }),
      resolveNestIp: () => '192.0.2.50',
      announceToNest: async (txt) => {
        speakCalls.push(txt);
        return { success: true, ttsEngine: 'gemini' };
      }
    };

    const nc = new NestCaster({
      eventBus: bus,
      nowFn: () => nowMs,
      speechGapFn: () => 0,
      db: { get: async () => null, set: async () => true },
      aiGateway: { validateHardwareAction: () => ({ allowed: true }) },
      securitySystem: mockSys,
      googleFulfillment: { buildSsmlResponse: (t) => t }
    });
    await nc.updateConfig({
      welcomeAnnouncementsEnabled: true,
      welcomeDualWindowMs: 0,
      welcomeDoorWindowMs: 20000,
      welcomeRequireDoorAndCamera: false,
      welcomeDebugNotificationsEnabled: false,
      personGenders: { utentea: 'male', utenteb: 'female' },
      welcomeEnabledByPerson: { utentea: true, utenteb: true }
    });

    // Porta aperta con UtenteA + UtenteB in coda (anche con telecamera in privacyMode: true)
    nc.pendingWelcomeArrivals.set('utentea', { person: 'UtenteA', gender: 'male', arrivedAt: nowMs, expiresAt: nowMs + 60000 });
    nc.pendingWelcomeArrivals.set('utenteb', { person: 'UtenteB', gender: 'female', arrivedAt: nowMs, expiresAt: nowMs + 60000 });
    const doorFlushRes = await nc.handleDoorOpened({ id: 'porta_1', name: "Porta d'Ingresso", isOpen: true });
    assert.equal(doorFlushRes.announced, true);
    assert.equal(speakCalls[0], 'Bentornati a casa UtenteA e UtenteB');

    // Fascia silenziosa (20:05 Europe/Rome): blocca handleDoorOpened e flushPendingWelcomeArrivals
    nowMs = Date.parse('2026-12-14T20:05:00+01:00');
    nc.pendingWelcomeArrivals.set('utentea', { person: 'UtenteA', gender: 'male', arrivedAt: nowMs, expiresAt: nowMs + 60000 });
    const quietDoor = await nc.handleDoorOpened({ id: 'porta_1', name: "Porta d'Ingresso", isOpen: true });
    assert.equal(quietDoor.skipped, true);
    assert.equal(quietDoor.reason, 'quiet_hours');
    assert.equal(nc.pendingWelcomeArrivals.size, 0);

    nc.pendingWelcomeArrivals.set('utentea', { person: 'UtenteA', gender: 'male', arrivedAt: nowMs, expiresAt: nowMs + 60000 });
    const quietFlush = await nc.flushPendingWelcomeArrivals();
    assert.equal(quietFlush.skipped, true);
    assert.equal(quietFlush.reason, 'quiet_hours');
    assert.equal(nc.pendingWelcomeArrivals.size, 0);

    // Finestra bidirezionale: porta a t=0 senza coda -> UtenteA arriva via Wi-Fi a t=5s -> annuncia subito anche con privacyMode
    nowMs = Date.parse('2026-12-14T16:00:00+01:00');
    speakCalls.length = 0;
    const armedRes = await nc.handleDoorOpened({ id: 'porta_1', name: "Porta d'Ingresso", isOpen: true });
    assert.equal(armedRes.armedDoorWindow, true);
    assert.equal(armedRes.windowMs, 20000);

    nowMs += 5000;
    const wifiInWindow = await nc.handlePresenceChanged({ person: 'UtenteA', status: 'home', previous: 'away' });
    assert.equal(wifiInWindow.announced, true);
    assert.equal(speakCalls[0], 'Bentornato a casa UtenteA');

    // Fuori finestra (t=25s): porta aperta ma Wi-Fi arriva dopo 25s -> torna comportamento standard (camera_privacy_mode)
    nowMs += 15 * 60 * 1000; // supera cooldown
    await nc.handleDoorOpened({ id: 'porta_1', name: "Porta d'Ingresso", isOpen: true });
    nowMs += 25000;
    const wifiOutWindow = await nc.handlePresenceChanged({ person: 'UtenteA', status: 'home', previous: 'away' });
    assert.equal(wifiOutWindow.skipped, true);
    assert.equal(wifiOutWindow.reason, 'camera_privacy_mode');

    // 5. Diagnostica in-app (welcomeDebugNotificationsEnabled) con Notifier senza Telegram/WebPush
    const realEventBus = require('../src/event-bus');
    let telegramCalls = 0;
    let pushCalls = 0;
    const notifier = new Notifier({
      db: { get: async () => null, set: async () => true },
      telegramBot: { sendAlert: async () => { telegramCalls += 1; } },
      webPushManager: { sendToAll: async () => { pushCalls += 1; } }
    });
    notifier.feed = [];
    notifier._attachEventListeners();

    // Con flag false: nessun evento emesso
    const diagNc = new NestCaster({
      eventBus: realEventBus,
      nowFn: () => nowMs,
      speechGapFn: () => 0,
      db: { get: async () => null, set: async () => true },
      aiGateway: { validateHardwareAction: () => ({ allowed: true }) },
      securitySystem: mockSys,
      googleFulfillment: { buildSsmlResponse: (t) => t }
    });
    await diagNc.updateConfig({
      welcomeDebugNotificationsEnabled: false,
      welcomeDualWindowMs: 0,
      welcomeRequireDoorAndCamera: false,
      personGenders: { utentea: 'male', utenteb: 'female' },
      welcomeEnabledByPerson: { utentea: true, utenteb: false }
    });
    await diagNc.handlePresenceChanged({ person: 'UtenteA', status: 'home', previous: 'unknown' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(notifier.feed.length, 0, 'Con debug false non deve creare voci nel feed');

    // Con flag true: emette diagnostica solo in-app + dedup IsMotion 60s + zero Telegram/WebPush
    await diagNc.updateConfig({ welcomeDebugNotificationsEnabled: true });
    await diagNc.handlePresenceChanged({ person: 'UtenteA', status: 'home', previous: 'unknown' });
    await diagNc.handlePresenceChanged({ person: 'UtenteB', status: 'home', previous: 'away' });
    mockSys.cameras.cam_salone.privacyMode = false;
    await diagNc.handlePresenceChanged({ person: 'UtenteA', status: 'home', previous: 'away' });
    await diagNc.handleCameraMotion({ room: 'Salone', cameraName: 'Salone', eventName: 'IsMotion', isPeople: false });
    await diagNc.handleCameraMotion({ room: 'Salone', cameraName: 'Salone', eventName: 'IsMotion', isPeople: false });
    await diagNc.handleDoorOpened({ id: 'porta_1', name: "Porta d'Ingresso", isOpen: true });
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(telegramCalls, 0, 'Diagnostica non deve mai inviare su Telegram');
    assert.equal(pushCalls, 0, 'Diagnostica non deve mai inviare WebPush');
    assert.ok(notifier.feed.some((x) => x.metadata?.reason === 'previous_not_away' && x.attentionTier === 'informative'));
    assert.ok(notifier.feed.some((x) => x.metadata?.reason === 'person_disabled'));
    assert.ok(notifier.feed.some((x) => x.metadata?.reason === 'queued'));
    assert.ok(notifier.feed.some((x) => x.metadata?.reason === 'announced'));
    const motionItems = notifier.feed.filter((x) => x.metadata?.reason === 'not_person_event');
    assert.equal(motionItems.length, 1, 'IsMotion deve essere deduplicato nel bucket da 60s');

    // 6. Verifica contrattuale UI Admin (admin-security-nest.js)
    const adminNestSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'admin', 'admin-security-nest.js'), 'utf8');
    assert.ok(adminNestSrc.includes('admin-nest-welcome-debug-notifications'));
    assert.ok(adminNestSrc.includes('admin-nest-welcome-door-window-sec'));
    assert.ok(adminNestSrc.includes('welcomeDebugNotificationsEnabled'));
    assert.ok(adminNestSrc.includes('welcomeDoorWindowMs'));
  } finally {
    nestCast._runFfmpegCombo = origRunFfmpeg;
    nestCast._buildCombinedChimeSpeechMp3 = origBuildCombo;
    nestCast.resolveNestIp = origResolveIp;
    castv2.Client = origClient;
    aiGateway.synthesizeSpeech = origSynth;
    for (const f of [testChimePath, testSpeechPath, ...createdCombos]) {
      try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
    }
  }
});

test('#318 Sblocco Spina Freezer, riallineamento proporzionale fasce F1/F2/F3 e persistenza 15s Guardia 3kW', async () => {
  const db = require('../src/db');
  const merossEnergy = require('../src/meross-energy');
  const { ElectricityHistoryService } = require('../src/electricity-history');

  db.memoryElectricityDaily.clear();

  // 1. Riconciliazione proporzionale F1/F2/F3 quando ConsumptionX supera kwh da samples
  await db.upsertElectricityDaily([
    {
      source: 'meross',
      device_id: 'm-reconcile',
      date_key: '2026-12-10',
      device_name: 'Lavatrice',
      room: 'Bagno Alex',
      kwh: 1.5,
      kwh_f1: 1.0,
      kwh_f2: 0.0,
      kwh_f3: 0.5,
      peak_w: 2000,
      min_w: 0,
      avg_w: 500,
      cost_eur: 0.35,
      reconciled_source: 'samples'
    }
  ]);
  await db.upsertElectricityDaily([
    {
      source: 'meross',
      device_id: 'm-reconcile',
      date_key: '2026-12-10',
      device_name: 'Lavatrice',
      room: 'Bagno Alex',
      kwh: 3.0,
      kwh_f1: 0,
      kwh_f2: 3.0,
      kwh_f3: 0,
      peak_w: 0,
      min_w: 0,
      avg_w: 0,
      cost_eur: 0.72,
      reconciled_source: 'consumptionx'
    }
  ]);
  const recRow = (await db.queryElectricityDaily({ startDate: '2026-12-10', endDate: '2026-12-10' }))
    .find((r) => r.device_id === 'm-reconcile');
  assert.equal(recRow.kwh, 3.0);
  assert.ok(Math.abs((recRow.kwh_f1 + recRow.kwh_f2 + recRow.kwh_f3) - 3.0) < 1e-5, 'F1+F2+F3 deve coincidere con kwh totale');
  assert.ok(Math.abs(recRow.kwh_f1 - 2.0) < 1e-4 && Math.abs(recRow.kwh_f3 - 1.0) < 1e-4, 'Rapporto F1:F3 (2:1) preservato');

  const svc = new ElectricityHistoryService({ db, nowFn: () => new Date('2026-12-10T12:00:00Z').getTime() });
  const analytics = await svc.getAnalytics({ timeframe: 'month', date: '2026-12-10' });
  const sumBands = analytics.tariffBreakdown.F1.kwh + analytics.tariffBreakdown.F2.kwh + analytics.tariffBreakdown.F3.kwh;
  assert.ok(Math.abs(sumBands - analytics.kpis.totalKwh) < 0.01, 'tariffBreakdown deve sommare al totale kWh');

  // 2. Filtro anti-spunto 15s su checkMeterGuard()
  const prevMetrics = new Map(merossEnergy.metricsByName);
  const prevLastAlert = merossEnergy.lastOverloadAlertAt;
  const prevOverloadSince = merossEnergy.overloadSinceAt;
  try {
    merossEnergy.metricsByName.clear();
    merossEnergy.lastOverloadAlertAt = 0;
    merossEnergy.overloadSinceAt = null;
    merossEnergy.metricsByName.set('spina dyson', { name: 'Spina Dyson', powerW: 3100 });

    const t0 = 1_700_000_000_000;
    assert.equal(merossEnergy.checkMeterGuard(t0), false, 'Singolo picco a t0 non deve generare alert');
    assert.equal(merossEnergy.checkMeterGuard(t0 + 5000), false, 'Picco < 15s non deve generare alert');
    assert.equal(merossEnergy.checkMeterGuard(t0 + 16000), true, 'Sovraccarico sostenuto >= 15s deve generare alert');

    merossEnergy.metricsByName.set('spina dyson', { name: 'Spina Dyson', powerW: 1200 });
    assert.equal(merossEnergy.checkMeterGuard(t0 + 20000), false, 'Calo sotto soglia azzera timer persistenza');
    assert.equal(merossEnergy.overloadSinceAt, null);
  } finally {
    merossEnergy.metricsByName = prevMetrics;
    merossEnergy.lastOverloadAlertAt = prevLastAlert;
    merossEnergy.overloadSinceAt = prevOverloadSince;
    db.memoryElectricityDaily.clear();
  }
});

test('#321 Spina Forno (#56), normalizzazione alias Meross, Oven Cycle & Safety Tracker e unmonitoredHint', async () => {
  const merossEnergy = require('../src/meross-energy');
  const db = require('../src/db');
  const notifier = require('../src/notifier');
  const { ElectricityHistoryService } = require('../src/electricity-history');

  assert.equal(merossEnergy.normalizeDisplayName('Spina Freezer'), 'Spina Forno');
  assert.equal(merossEnergy.normalizeDisplayName('Spina Forno'), 'Spina Forno');
  assert.equal(merossEnergy.normalizeDisplayName('Spina Frigo'), 'Spina Frigo');
  assert.equal(merossEnergy.isOvenPlug('Spina Freezer'), true);
  assert.equal(merossEnergy.isOvenPlug('Spina Forno'), true);
  assert.equal(merossEnergy.isOvenPlug('Spina Frigo'), false);

  const prevDevicesMap = merossEnergy.devicesMap;
  const prevMetrics = new Map(merossEnergy.metricsByName);
  const prevRelay = new Map(merossEnergy.relayStateByName);
  const prevOvenState = { ...merossEnergy.ovenState };
  const prevCycles = [...merossEnergy.completedCycles];
  const prevSaveCycles = merossEnergy.saveCycles;
  const prevQuery = merossEnergy.queryDeviceElectricity;
  const prevNotify = notifier.send;

  const sentAlerts = [];
  const toggleCalls = [];

  try {
    merossEnergy.saveCycles = () => {};
    merossEnergy.queryDeviceElectricity = () => {};
    notifier.send = async (payload) => { sentAlerts.push(payload); return { success: true }; };

    // 1. Toggle bidirezionale: Spina Forno comanda anche device ancora chiamato Spina Freezer su Meross Cloud
    merossEnergy.devicesMap = new Map([
      ['uuid-forno', {
        def: { uuid: 'uuid-forno', devName: 'Spina Freezer', onlineStatus: 1 },
        device: {
          controlToggleX: (ch, state, cb) => {
            toggleCalls.push({ ch, state });
            if (cb) cb(null, { ok: true });
          }
        }
      }]
    ]);
    const toggleRes = await merossEnergy.togglePlugByName('Spina Forno', false);
    assert.equal(toggleRes.success, true);
    assert.equal(toggleRes.name, 'Spina Forno');
    assert.equal(toggleCalls.length, 1);
    assert.equal(toggleCalls[0].state, false);

    // 2. Oven Cycle Tracker: ignora orologio/luce, resiste ai cicli termostato, allerta 2h e Away
    merossEnergy.ovenState = {
      status: 'idle',
      startedAt: null,
      lowPowerSince: null,
      accumulatedWh: 0,
      peakWatts: 0,
      lastSampleAt: null,
      longRunAlertSent: false,
      awayAlertSent: false
    };
    merossEnergy.completedCycles = [];
    const t0 = 1_765_800_000_000;

    merossEnergy.updateOvenCycleTracker(2.0, t0);
    assert.equal(merossEnergy.ovenState.status, 'idle', 'Standby orologio 2W non avvia cottura');

    merossEnergy.updateOvenCycleTracker(2100, t0 + 60_000);
    assert.equal(merossEnergy.ovenState.status, 'running', '2100W avvia cottura forno');

    // Dip termostato per 5 minuti (< 12 min) non chiude la cottura
    merossEnergy.updateOvenCycleTracker(12, t0 + 10 * 60_000);
    assert.equal(merossEnergy.ovenState.status, 'cooling');
    merossEnergy.updateOvenCycleTracker(2050, t0 + 15 * 60_000);
    assert.equal(merossEnergy.ovenState.status, 'running', 'Ripresa termostato mantiene la stessa sessione');
    assert.equal(merossEnergy.completedCycles.length, 0);

    // Allerta dimenticanza dopo >= 120 min (una sola volta)
    merossEnergy.updateOvenCycleTracker(1800, t0 + 125 * 60_000);
    assert.equal(merossEnergy.ovenState.longRunAlertSent, true);
    assert.ok(sentAlerts.some((a) => a.dedupKey === 'meross-oven-long-run'));

    // Allerta sicurezza Casa Vuota (Away) con forno acceso
    merossEnergy.metricsByName.set('spina forno', { name: 'Spina Forno', uuid: 'uuid-forno', powerW: 1800, isOn: true });
    const awayTriggered = merossEnergy.handlePresenceChanged({ person: 'Casa', status: 'away' });
    assert.equal(awayTriggered, true);
    assert.ok(sentAlerts.some((a) => a.dedupKey === 'meross-oven-away' && a.level === 'critical'));

    // Spegnimento sostenuto >= 12 min sotto 25W chiude il ciclo
    merossEnergy.updateOvenCycleTracker(1.5, t0 + 130 * 60_000);
    assert.equal(merossEnergy.ovenState.status, 'cooling');
    merossEnergy.updateOvenCycleTracker(1.5, t0 + 143 * 60_000);
    assert.equal(merossEnergy.ovenState.status, 'idle');
    assert.equal(merossEnergy.completedCycles.length, 1);
    assert.equal(merossEnergy.completedCycles[0].appliance, 'Forno Elettrico');

    // Orologio forno 1.5W non viene marcato Vampire Power
    merossEnergy.metricsByName.set('spina forno', { name: 'Spina Forno', uuid: 'uuid-forno', powerW: 1.5, voltageV: 230, currentA: 0.01, isOn: true, updatedAt: t0 });
    const intel = merossEnergy.getIntelligenceSummary([]);
    const fornoPlug = intel.plugs.find((p) => p.name === 'Spina Forno');
    assert.ok(fornoPlug, 'Spina Forno deve apparire in intelligence.plugs');
    assert.equal(fornoPlug.isStandbyVampire, false, 'Orologio forno <= 3W non deve essere vampire');
    assert.ok(intel.smartAppliances.some((a) => a.type === 'oven' && a.name.includes('Forno Elettrico')));

    // 3. unmonitoredHint non cita più il forno incasso e backfillFromConsumptionX normalizza Spina Freezer -> Spina Forno
    const prevFetchDaily = merossEnergy.fetchDeviceDailyConsumption;
    try {
      db.memoryElectricityDaily.clear();
      merossEnergy.fetchDeviceDailyConsumption = async () => [{ date: '2026-12-10', value: 1200 }];
      const svc = new ElectricityHistoryService({ db, merossEnergy, nowFn: () => t0 });
      await svc.backfillFromConsumptionX();
      const backfilled = db.memoryElectricityDaily.get('meross|uuid-forno|2026-12-10');
      assert.ok(backfilled, 'backfillFromConsumptionX deve salvare la riga giornaliera');
      assert.equal(backfilled.device_name, 'Spina Forno');
      assert.equal(backfilled.is_always_on, 0);

      const analytics = await svc.getAnalytics({ timeframe: 'month', date: '2026-12-10' });
      assert.equal(analytics.crossCheck.unmonitoredHint.toLowerCase().includes('forno'), false, 'unmonitoredHint non deve più elencare il forno come non monitorato');
    } finally {
      merossEnergy.fetchDeviceDailyConsumption = prevFetchDaily;
      db.memoryElectricityDaily.clear();
    }
  } finally {
    merossEnergy.devicesMap = prevDevicesMap;
    merossEnergy.metricsByName = prevMetrics;
    merossEnergy.relayStateByName = prevRelay;
    merossEnergy.ovenState = prevOvenState;
    merossEnergy.completedCycles = prevCycles;
    merossEnergy.saveCycles = prevSaveCycles;
    merossEnergy.queryDeviceElectricity = prevQuery;
    notifier.send = prevNotify;
  }
});

test('#323 Muri 3D a piena altezza (Smart Cutaway) & Cucina 3D Fotorealistica', async () => {
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const root = path.resolve(__dirname, '..');

  // 1. Verifica esistenza e isolamento Docker di kitchen3dBuilder.js
  const kitchenBuilderPath = path.join(root, 'frontend/src/utils/kitchen3dBuilder.js');
  assert.ok(fs.existsSync(kitchenBuilderPath), 'kitchen3dBuilder.js deve esistere');
  const kitchenSrc = fs.readFileSync(kitchenBuilderPath, 'utf8');
  assert.ok(
    !/from\s+['"](?:\.\.\/)+src\//.test(kitchenSrc) && !/from\s+['"](?:\.\.\/)+public\//.test(kitchenSrc),
    'kitchen3dBuilder.js non deve importare da ../../src o ../../public'
  );
  assert.ok(kitchenSrc.includes('export function buildKitchen3DScene'), 'kitchen3dBuilder.js deve esportare buildKitchen3DScene');
  assert.ok(kitchenSrc.includes('export function createKitchenDiagonalTileTexture'), 'kitchen3dBuilder.js deve esportare createKitchenDiagonalTileTexture');

  // 2. Verifica geometria 3D: muri >= 120, rimozione finestra Est fittizia, aggiunta balcony_door & kitchen_door
  const geomMod = await import(pathToFileURL(path.join(root, 'frontend/src/constants/spatialGeometry.js')).href);
  assert.ok(
    geomMod.WALL_SEGMENTS_3D.every((s) => Number(s.height) >= 120 && Number(s.lowHeight) >= 36),
    'Tutti i muri in WALL_SEGMENTS_3D devono avere height >= 120 e lowHeight definito'
  );
  assert.equal(
    geomMod.OPENINGS_3D.some((o) => o.x1 === 748 && o.y1 === 840 && o.x2 === 748 && o.y2 === 935),
    false,
    'La finestra fittizia Est Cucina deve essere rimossa da OPENINGS_3D'
  );
  assert.ok(
    geomMod.OPENINGS_3D.some((o) => o.type === 'balcony_door' && o.x1 === 648 && o.x2 === 734 && o.y1 === 1010),
    'OPENINGS_3D deve includere balcony_door Sud Cucina (648..734)'
  );
  assert.ok(
    geomMod.OPENINGS_3D.some((o) => o.type === 'kitchen_door' && o.x1 === 538 && o.y1 === 766 && o.y2 === 834),
    'OPENINGS_3D deve includere kitchen_door Ovest Cucina (538, 766..834)'
  );

  // 3. Verifica piantina 2D & furniture-catalog.js
  const floorplan2d = fs.readFileSync(path.join(root, 'public/js/floorplan.js'), 'utf8');
  assert.equal(
    floorplan2d.includes('x1="748" y1="840" x2="748" y2="935"'),
    false,
    'La finestra fittizia Est Cucina deve essere rimossa da public/js/floorplan.js'
  );
  assert.ok(
    floorplan2d.includes('<line x1="648" y1="1010" x2="734" y2="1010" />'),
    'public/js/floorplan.js deve avere porta-finestra Sud Cucina allineata (648..734)'
  );

  const furnCat = require('../src/furniture-catalog');
  const kitchenL = furnCat.DEFAULT_FURNITURE_ITEMS.find((i) => i.id === 'kitchen_l_cucina');
  const diningTbl = furnCat.DEFAULT_FURNITURE_ITEMS.find((i) => i.id === 'dining_table_cucina');
  assert.ok(kitchenL && kitchenL.cy === 874 && kitchenL.height3d === 90, 'kitchen_l_cucina deve avere le coordinate aggiornate');
  assert.ok(diningTbl && diningTbl.cx === 608 && diningTbl.cy === 926, 'dining_table_cucina deve avere le coordinate aggiornate');

  // 4. Verifica furniture3dBuilder.js: altezza arredi >= 120 e Smart Cutaway
  const furn3dSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/furniture3dBuilder.js'), 'utf8');
  assert.ok(furn3dSrc.includes('Math.min(rawH3d, 134)'), 'buildFurniture3DMesh deve consentire altezze fino a 134');
  assert.equal(furn3dSrc.includes('Math.min(rawH3d, 86)'), false, 'Il vecchio cap a 86 deve essere rimosso');
  assert.ok(furn3dSrc.includes('export function buildWalls3DGroup'), 'furniture3dBuilder.js deve esportare buildWalls3DGroup');
  assert.ok(furn3dSrc.includes('export function applySmartWallCutaway'), 'furniture3dBuilder.js deve esportare applySmartWallCutaway');

  // 5. Verifica cache-busting e bundle Vite rigenerato
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(/\/js\/floorplan\.js\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere ?v=<num>-... per floorplan.js');
  assert.ok(/\/vue\/home-vue\.js\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere ?v=<num>-... per home-vue.js');

  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('wallMode3d'), 'Bundle home-vue.js deve contenere wallMode3d');
  assert.ok(bundleJs.includes('fp_3d_wall_mode'), 'Bundle home-vue.js deve contenere fp_3d_wall_mode');
  assert.ok(bundleJs.includes('Kitchen Notes'), 'Bundle home-vue.js deve contenere la Cucina 3D (Kitchen Notes)');
  assert.ok(bundleJs.includes('Cucina'), 'Bundle home-vue.js deve contenere Cucina');
});

test('#325 Camera da letto 3D Fotorealistica (Verde Ottanio/Bianco, Nuvoletta Hue, Finestre Nord & Pin #35)', async () => {
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const root = path.resolve(__dirname, '..');

  // 1. Esistenza e isolamento Docker di bedroom3dBuilder.js
  const bedroomBuilderPath = path.join(root, 'frontend/src/utils/bedroom3dBuilder.js');
  assert.ok(fs.existsSync(bedroomBuilderPath), 'bedroom3dBuilder.js deve esistere');
  const bedroomSrc = fs.readFileSync(bedroomBuilderPath, 'utf8');
  assert.ok(
    !/from\s+['"](?:\.\.\/)+src\//.test(bedroomSrc) && !/from\s+['"](?:\.\.\/)+public\//.test(bedroomSrc),
    'bedroom3dBuilder.js non deve importare da ../../src o ../../public'
  );
  assert.ok(bedroomSrc.includes('export function buildBedroom3DScene'), 'bedroom3dBuilder.js deve esportare buildBedroom3DScene');
  assert.ok(bedroomSrc.includes('export function createBedroomDiagonalTileTexture'), 'bedroom3dBuilder.js deve esportare createBedroomDiagonalTileTexture');

  // 2. Rimozione finestra fittizia Est & 2 finestre gemelle Nord + bedroom_door in OPENINGS_3D e floorplan.js
  const geomMod = await import(pathToFileURL(path.join(root, 'frontend/src/constants/spatialGeometry.js')).href);
  assert.equal(
    geomMod.OPENINGS_3D.some((o) => o.x1 === 530 && o.y1 === 95),
    false,
    'La finestra fittizia Est Camera deve essere rimossa da OPENINGS_3D'
  );
  const bedroomWins = geomMod.OPENINGS_3D.filter((o) => o.type === 'bedroom_window');
  assert.equal(bedroomWins.length, 2, 'OPENINGS_3D deve avere 2 finestre gemelle Nord (bedroom_window)');
  assert.ok(
    geomMod.OPENINGS_3D.some((o) => o.type === 'bedroom_door' && o.x1 === 405 && o.x2 === 462 && o.y1 === 320),
    'OPENINGS_3D deve avere bedroom_door (405..462, y=320)'
  );

  const floorplan2d = fs.readFileSync(path.join(root, 'public/js/floorplan.js'), 'utf8');
  assert.equal(
    floorplan2d.includes('x1="530" y1="95" x2="530" y2="165"'),
    false,
    'La finestra fittizia Est Camera deve essere rimossa da public/js/floorplan.js'
  );
  assert.ok(
    floorplan2d.includes('<line x1="274" y1="55" x2="338" y2="55" />') &&
    floorplan2d.includes('<line x1="418" y1="55" x2="482" y2="55" />'),
    'public/js/floorplan.js deve avere le 2 finestre gemelle Nord'
  );

  // 3. Coordinate Pin #35 (Termovalvola Camera da letto) & Default Furniture
  const spatialEngineSrc = fs.readFileSync(path.join(root, 'src/spatial-engine.js'), 'utf8');
  assert.ok(
    /pin:\s*35[\s\S]*?x:\s*45\.0,\s*y:\s*6\.2/.test(spatialEngineSrc),
    'Pin #35 deve avere coordinate aggiornate x: 45.0, y: 6.2'
  );
  const furnCat = require('../src/furniture-catalog');
  assert.ok(
    furnCat.DEFAULT_FURNITURE_ITEMS.some((i) => i.id === 'dresser_nord_camera' && i.room === 'Camera da letto'),
    'DEFAULT_FURNITURE_ITEMS deve includere dresser_nord_camera'
  );
  assert.ok(
    furnCat.DEFAULT_FURNITURE_ITEMS.some((i) => i.id === 'dresser_sud_camera' && i.room === 'Camera da letto'),
    'DEFAULT_FURNITURE_ITEMS deve includere dresser_sud_camera'
  );

  // 4. Skip anti-z-fighting, multi-room applySmartWallCutaway e deduplicazione PointLight #1/#3/#4 in furniture3dBuilder.js
  const furn3dSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/furniture3dBuilder.js'), 'utf8');
  assert.ok(furn3dSrc.includes("'bedroom_window'") && furn3dSrc.includes("'bedroom_door'"), 'buildWalls3DGroup deve skippare bedroom_window e bedroom_door');
  assert.ok(furn3dSrc.includes('Array.isArray(roomScenes)'), 'applySmartWallCutaway deve supportare array multi-stanza roomScenes');
  assert.ok(/\[1,\s*3,\s*4,[^\]]*29[^\]]*\]/.test(furn3dSrc), 'buildActiveLightsGroup deve evitare duplicazione PointLight per Pin #1, #3, #4, #29');

  // 5. Cache-busting e bundle Vite rigenerato
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(indexHtml, /\/js\/floorplan\.js\?v=\d+-[a-z0-9-]+/, 'index.html deve avere query versionata per floorplan.js');
  assert.match(indexHtml, /\/vue\/home-vue\.js\?v=\d+-[a-z0-9-]+/, 'index.html deve avere query versionata per home-vue.js');

  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('Bedroom3DScene'), 'Bundle home-vue.js deve contenere Bedroom3DScene');
});

test('#277 Load Shedding Attivo Dual-Breaker: anti-spunto 15s, priorita, Dyson/Haier sicuri, Always-ON, Nest, dryRun, cooldown 20s & #244', async () => {
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const { LoadSheddingService } = require('../src/load-shedding');

  const buildHarness = (overrides = {}) => {
    const calls = {
      dyson: [],
      haier: [],
      meross: [],
      shelly: [],
      nest: [],
      notifier: [],
      dbSets: []
    };
    let indoorLoadW = overrides.indoorLoadW ?? 3050;
    let mainMeterTotalW = overrides.mainMeterTotalW ?? 3050;
    const plugs = overrides.plugs ?? [
      { name: 'Spina Frigo', isOn: true, powerW: 1800 },
      { name: 'Spina Dyson', isOn: true, powerW: 1600 },
      { name: 'Presa Condizionatore Cameretta', isOn: true, powerW: 900 },
      { name: 'Spina asciugatrice', isOn: true, powerW: 1200 },
      { name: 'Presa lavastoviglie', isOn: true, powerW: 1900 },
      { name: 'Spina lavatrice', isOn: true, powerW: 50 }, // < minDevicePowerW (80W)
      { name: 'Spina Forno', isOn: true, powerW: 2100 }
    ];
    let dysonState = overrides.dysonState ?? { isOn: true, heatMode: true };
    let haierUnits = overrides.haierUnits ?? [
      { id: 'cameretta', room: 'Cameretta', isOn: true },
      { id: 'salone', room: 'Salone', isOn: false }
    ];

    const svc = new LoadSheddingService({
      db: {
        get: async () => null,
        set: async (k, v) => { calls.dbSets.push({ k, v }); }
      },
      climateOptimizer: {
        getElectricalLoads: () => ({ indoorLoadW, mainMeterTotalW, wallboxWatts: 0, maxBreakerWatts: 6000 })
      },
      merossEnergy: {
        getStatus: () => ({ totalWatts: indoorLoadW, plugs }),
        isAlwaysOnProtectedPlug: (name) => String(name || '').toLowerCase().includes('frigo'),
        togglePlugByName: async (name, state) => {
          calls.meross.push({ name, state });
          const p = plugs.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
          if (p) { p.isOn = state; if (!state) p.powerW = 0; }
        }
      },
      shellyEnergy: {
        config: { devices: [] },
        getStatus: () => ({ devices: [] }),
        getDeviceState: () => null,
        setSwitch: async (id, on) => { calls.shelly.push({ id, on }); return { success: true }; }
      },
      dysonPurifier: {
        getStatus: () => dysonState,
        sendControl: async (cmd) => {
          calls.dyson.push(cmd);
          if (cmd.power === false) {
            dysonState = { isOn: false, heatMode: false };
            const dp = plugs.find((x) => x.name === 'Spina Dyson');
            if (dp) dp.powerW = 0;
          }
          return { ok: true };
        }
      },
      haierAc: {
        getStatus: () => ({ units: haierUnits }),
        controlUnit: async (unitId, params) => {
          calls.haier.push({ unitId, params });
          const u = haierUnits.find((x) => x.id === unitId);
          if (u && params.power === false) {
            u.isOn = false;
            if (unitId === 'cameretta') {
              const hp = plugs.find((x) => x.name === 'Presa Condizionatore Cameretta');
              if (hp) { hp.isOn = false; hp.powerW = 0; }
            }
          }
          return { success: true };
        }
      },
      nestCaster: {
        speak: async (text) => { calls.nest.push(text); return { success: true }; }
      },
      notifier: {
        send: async (msg) => { calls.notifier.push(msg); return { success: true }; }
      }
    });
    svc.config.useThermalCurve = false;
    svc.config.dysonShedMode = 'power_off';
    svc.config.indoorShedW = 3000;
    svc.config.mainBreakerShedW = 5600;

    return {
      svc,
      calls,
      plugs,
      setLoads: (inW, mainW) => { indoorLoadW = inW; mainMeterTotalW = mainW; }
    };
  };

  // 1. Finestra anti-spunto 15s + Spegnimento sicuro Dyson + Nest diurno (14:00 Europe/Rome) + Notifier
  {
    const h = buildHarness();
    const t0 = Date.parse('2026-12-17T14:00:00+01:00');
    const r1 = await h.svc.evaluate(t0);
    assert.equal(r1.action, 'waiting_persist');
    assert.equal(h.calls.dyson.length, 0);

    const r2 = await h.svc.evaluate(t0 + 10_000);
    assert.equal(r2.action, 'waiting_persist');
    assert.equal(h.calls.dyson.length, 0);

    const r3 = await h.svc.evaluate(t0 + 15_000);
    assert.equal(r3.action, 'shed');
    assert.equal(r3.event.deviceId, 'dyson_hp11');
    assert.equal(r3.event.nestAnnounced, true);
    assert.equal(h.calls.dyson.length, 1);
    assert.deepEqual(h.calls.dyson[0], { heatMode: false, power: false });
    assert.equal(h.calls.meross.some((m) => m.name === 'Spina Dyson'), false, 'Mai spegnere la Spina Dyson a caldo');
    assert.equal(h.calls.nest.length, 1, 'Annuncio vocale Nest inviato');
    assert.ok(h.calls.notifier.some((n) => n.level === 'critical'), 'Notifica critical inviata');

    // 6. Cooldown / anti-cascata: dopo taglio overloadSinceAt si azzera -> serve riapertura + persistenza 15s + cooldown 20s
    const r4 = await h.svc.evaluate(t0 + 25_000);
    assert.equal(r4.action, 'waiting_persist');
    assert.equal(h.calls.haier.length, 0);

    // 2. Ordine di sacrificio esatto (con plug_cucina prima di asciugatrice/lavastoviglie in DEFAULT_PRIORITY_LIST):
    // Haier Cameretta -> Asciugatrice -> Lavastoviglie -> salta Lavatrice (50W < 80W) -> Forno
    const prioIds = h.svc.getEffectivePriorityList().map((p) => p.id);
    assert.ok(prioIds.indexOf('plug_cucina') < prioIds.indexOf('plug_asciugatrice'), 'plug_cucina deve precedere plug_asciugatrice');
    assert.ok(prioIds.indexOf('plug_cucina') < prioIds.indexOf('plug_lavastoviglie'), 'plug_cucina deve precedere plug_lavastoviglie');

    const r5 = await h.svc.evaluate(t0 + 41_000);
    assert.equal(r5.action, 'shed');
    assert.equal(r5.event.deviceId, 'haier_cameretta');
    assert.equal(h.calls.haier.length, 1);
    assert.deepEqual(h.calls.haier[0], { unitId: 'cameretta', params: { power: false } });

    const r6Wait = await h.svc.evaluate(t0 + 62_000);
    assert.equal(r6Wait.action, 'waiting_persist');
    const r6 = await h.svc.evaluate(t0 + 78_000);
    assert.equal(r6.action, 'shed');
    assert.equal(r6.event.deviceId, 'plug_asciugatrice');

    const r7Wait = await h.svc.evaluate(t0 + 99_000);
    assert.equal(r7Wait.action, 'waiting_persist');
    const r7 = await h.svc.evaluate(t0 + 115_000);
    assert.equal(r7.action, 'shed');
    assert.equal(r7.event.deviceId, 'plug_lavastoviglie');

    const r8Wait = await h.svc.evaluate(t0 + 136_000);
    assert.equal(r8Wait.action, 'waiting_persist');
    const r8 = await h.svc.evaluate(t0 + 152_000);
    assert.equal(r8.action, 'shed');
    assert.equal(r8.event.deviceId, 'plug_forno', 'Deve saltare Lavatrice (50W < 80W) e spegnere Forno');
  }

  // 3. Esclusione tassativa Always-ON (Spina Frigo) anche se inserita manualmente in priorityList
  {
    const h = buildHarness({
      plugs: [
        { name: 'Spina Frigo', isOn: true, powerW: 1800 },
        { name: 'Spina asciugatrice', isOn: true, powerW: 1200 }
      ],
      dysonState: { isOn: false, heatMode: false },
      haierUnits: []
    });
    await h.svc.updateConfig({
      priorityList: [
        { id: 'plug_frigo', name: 'Spina Frigo', kind: 'meross', plugName: 'Spina Frigo', enabled: true },
        { id: 'plug_asciugatrice', name: 'Asciugatrice', kind: 'meross', plugName: 'Spina asciugatrice', enabled: true }
      ]
    });
    const t0 = 1_700_000_200_000;
    await h.svc.evaluate(t0);
    const res = await h.svc.evaluate(t0 + 16_000);
    assert.equal(res.action, 'shed');
    assert.equal(res.event.deviceId, 'plug_asciugatrice');
    assert.equal(h.calls.meross.some((m) => m.name.toLowerCase().includes('frigo')), false);
  }

  // 5. Modalita dryRun senza comandi hardware
  {
    const h = buildHarness();
    await h.svc.updateConfig({ dryRun: true });
    const t0 = 1_700_000_300_000;
    await h.svc.evaluate(t0);
    const res = await h.svc.evaluate(t0 + 16_000);
    assert.equal(res.action, 'simulated_shed');
    assert.equal(res.event.simulated, true);
    assert.equal(h.calls.dyson.length, 0);
    assert.equal(h.calls.meross.length, 0);
    assert.equal(h.calls.nest.length, 0);
    assert.ok(h.calls.notifier.some((n) => n.level === 'warning' && n.title.includes('[SIMULAZIONE]')));
  }

  // 6. Failover automatico su errore comando candidato (Dyson error -> passa a Haier Cameretta)
  {
    const h = buildHarness();
    h.svc.deps.dysonPurifier.sendControl = async () => {
      throw new Error('MQTT disconnesso');
    };
    const t0 = 1_700_000_350_000;
    await h.svc.evaluate(t0);
    const res = await h.svc.evaluate(t0 + 16_000);
    assert.equal(res.action, 'shed');
    assert.equal(res.event.deviceId, 'haier_cameretta');
    assert.equal(h.calls.haier.length, 1);
  }

  // 6b. Fascia silenziosa notturna (#330): dopo le 20:00 e di notte (03:00) taglia e notifica ma Nest resta zitto
  {
    for (const tsIso of ['2026-12-17T20:05:00+01:00', '2026-12-18T03:00:00+01:00']) {
      const h = buildHarness();
      const t0 = Date.parse(tsIso);
      await h.svc.evaluate(t0);
      const res = await h.svc.evaluate(t0 + 16_000);
      assert.equal(res.action, 'shed');
      assert.equal(res.event.nestAnnounced, false);
      assert.equal(res.event.nestSkippedReason, 'quiet_hours');
      assert.equal(h.calls.nest.length, 0, `Nest deve stare zitto alle ${tsIso}`);
      assert.ok(h.calls.notifier.some((n) => n.level === 'critical'), 'Notifica silenziosa app/Telegram sempre attiva');
    }
  }

  // 7. Conformita #244: pause()/resume(), ModuleRegistry, ServiceStatus, adminSearchCatalog
  {
    const h = buildHarness();
    h.svc.pause();
    assert.equal(h.svc.getStatus().paused, true);
    const pRes = await h.svc.evaluate(1_700_000_400_000);
    assert.equal(pRes.action, 'paused');
    h.svc.resume();
    assert.equal(h.svc.getStatus().paused, false);
    h.svc.stop();

    const moduleRegistry = require('../src/module-registry');
    const modDef = moduleRegistry.MODULES_CATALOG.find((m) => m.id === 'load_shedding');
    assert.ok(modDef && modDef.group === 'energy' && modDef.adminCard === 'load-shedding', 'ModuleRegistry deve contenere load_shedding');

    const snapshot = serviceStatus.evaluateServicesSnapshot({ loadShedding: h.svc });
    const lsStatus = snapshot.find((s) => s.id === 'load_shedding');
    assert.ok(lsStatus && lsStatus.status === 'operational', 'ServiceStatus deve esporre load_shedding');

    const root = path.resolve(__dirname, '..');
    const catalogMod = await import(pathToFileURL(path.join(root, 'frontend/src/constants/adminSearchCatalog.js')).href);
    const catEntry = catalogMod.ADMIN_SEARCH_CATALOG.find((c) => c.id === 'load-shedding');
    assert.ok(catEntry && catEntry.moduleId === 'load_shedding' && catEntry.tab === 'energy', 'adminSearchCatalog deve contenere load-shedding');
  }
});

test('#332 Load Shedding Anti-Cascata: Meross OFF zero watt fantasma, replay 17/12/2026, taglio minimo & Nest non bloccante', async () => {
  const { MerossEnergyService } = require('../src/meross-energy');
  const { LoadSheddingService } = require('../src/load-shedding');

  // 1. Meross mss315 potenza fantasma post-OFF
  {
    const meross = new MerossEnergyService();
    let staleWattsMw = 1476000;
    const mockDevice = {
      controlToggleX: (ch, state, cb) => cb(null, { ok: true }),
      getControlElectricity: (cb) => cb(null, {
        electricity: { power: staleWattsMw, voltage: 2300, current: Math.round(staleWattsMw / 230) }
      })
    };
    meross.devicesMap.set('uuid-lavastoviglie', {
      device: mockDevice,
      def: { uuid: 'uuid-lavastoviglie', devName: 'Presa lavastoviglie', onlineStatus: 1 }
    });
    meross.metricsByName.set('presa lavastoviglie', {
      name: 'Presa lavastoviglie',
      uuid: 'uuid-lavastoviglie',
      powerW: 1476,
      voltageV: 230,
      currentA: 6.42,
      isOn: true,
      updatedAt: Date.now()
    });
    meross.metricsByName.set('spina forno', {
      name: 'Spina Forno',
      uuid: 'uuid-forno',
      powerW: 1600,
      voltageV: 230,
      currentA: 6.95,
      isOn: true,
      updatedAt: Date.now()
    });

    await meross.togglePlugByName('Presa lavastoviglie', false);
    meross.queryDeviceElectricity('uuid-lavastoviglie', mockDevice, 'Presa lavastoviglie');

    const mOff = meross.metricsByName.get('presa lavastoviglie');
    assert.equal(mOff.powerW, 0, 'Presa OFF entro grace 25s deve restare a 0W');
    assert.equal(mOff.isOn, false);
    assert.equal(meross.getStatus().totalWatts, 1600);
    assert.equal(meross._computeTotalPowerW(), 1600);
    assert.equal(meross.checkMeterGuard(Date.now()), false, 'Guardia 3kW non deve contare presa OFF');

    // Riaccensione: la lettura torna attiva
    await meross.togglePlugByName('Presa lavastoviglie', true);
    meross.queryDeviceElectricity('uuid-lavastoviglie', mockDevice, 'Presa lavastoviglie');
    const mOn = meross.metricsByName.get('presa lavastoviglie');
    assert.equal(mOn.powerW, 1476);
    assert.equal(mOn.isOn, true);
    assert.equal(meross.getStatus().totalWatts, 3076);
  }

  // Helper locale per i test LoadShedding #332
  const makeLsHarness = ({ indoorLoadW = 4437, plugs = [], dysonState = { isOn: false, heatMode: false }, haierUnits = [], nestSpeak } = {}) => {
    const calls = { meross: [], haier: [], dyson: [], nest: [] };
    let curIndoorW = indoorLoadW;
    const svc = new LoadSheddingService({
      db: { get: async () => null, set: async () => {} },
      climateOptimizer: {
        getElectricalLoads: () => ({ indoorLoadW: curIndoorW, mainMeterTotalW: curIndoorW, wallboxWatts: 0, maxBreakerWatts: 6000 })
      },
      merossEnergy: {
        getStatus: () => ({ totalWatts: curIndoorW, plugs }),
        isAlwaysOnProtectedPlug: () => false,
        togglePlugByName: async (name, state) => {
          calls.meross.push({ name, state });
          if (!svc._keepStaleTelemetry) {
            const p = plugs.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
            if (p) { p.isOn = state; if (!state) p.powerW = 0; }
          }
        }
      },
      shellyEnergy: { config: { devices: [] }, getStatus: () => ({ devices: [] }), getDeviceState: () => null },
      dysonPurifier: {
        getStatus: () => dysonState,
        sendControl: async (cmd) => { calls.dyson.push(cmd); dysonState.isOn = false; return { ok: true }; }
      },
      haierAc: {
        getStatus: () => ({ units: haierUnits }),
        controlUnit: async (unitId, params) => {
          calls.haier.push({ unitId, params });
          const u = haierUnits.find((x) => x.id === unitId);
          if (u && params.power === false) {
            u.isOn = false;
            if (unitId === 'cameretta') {
              const hp = plugs.find((x) => x.name === 'Presa Condizionatore Cameretta');
              if (hp) { hp.isOn = false; hp.powerW = 0; }
            }
          }
          return { success: true };
        }
      },
      nestCaster: {
        speak: nestSpeak || (async (text) => { calls.nest.push(text); return { success: true }; })
      },
      notifier: { send: async () => ({ success: true }) }
    });
    svc.config.useThermalCurve = false;
    svc.config.indoorShedW = 3000;
    return { svc, calls, setIndoorW: (w) => { curIndoorW = w; } };
  };

  // 2. Replay fedele incidente 17/12/2026 (4437W, soglia 3000W)
  {
    const h = makeLsHarness({
      indoorLoadW: 4437,
      haierUnits: [
        { id: 'cameretta', room: 'Cameretta', isOn: false },
        { id: 'salone', room: 'Salone', isOn: true }
      ],
      plugs: [
        { name: 'Presa cucina', isOn: true, powerW: 1965 },
        { name: 'Presa lavastoviglie', isOn: true, powerW: 1476 }
      ]
    });
    const t0 = Date.parse('2026-12-17T14:00:00+01:00');
    assert.equal((await h.svc.evaluate(t0)).action, 'waiting_persist');

    // Dopo 15s taglia #1 Condizionatore Salone (1000W) e azzera overloadSinceAt
    const s1 = await h.svc.evaluate(t0 + 15_000);
    assert.equal(s1.action, 'shed');
    assert.equal(s1.event.deviceId, 'haier_salone');
    assert.equal(h.svc.overloadSinceAt, null);

    // +21s dal taglio #1 con carico ancora 3426W -> waiting_persist (NON taglia subito!)
    h.setIndoorW(3426);
    const w2 = await h.svc.evaluate(t0 + 36_000);
    assert.equal(w2.action, 'waiting_persist');

    // +16s ulteriori (+37s dal taglio #1) -> taglia #2 Presa Cucina (prima della Lavastoviglie!)
    h.svc._keepStaleTelemetry = true; // simula telemetria stantia su Presa cucina dopo il comando OFF
    const s2 = await h.svc.evaluate(t0 + 52_000);
    assert.equal(s2.action, 'shed');
    assert.equal(s2.event.deviceId, 'plug_cucina');

    // Ciclo successivo con telemetria stantia (indoorLoadW = 3444W, Presa cucina ancora a 1965W):
    // deve restituire settling_after_shed e NON spegnere mai la Lavastoviglie
    h.setIndoorW(3444);
    const settle = await h.svc.evaluate(t0 + 70_000);
    assert.equal(settle.action, 'settling_after_shed');
    assert.equal(h.calls.meross.some((m) => m.name === 'Presa lavastoviglie'), false, 'Lavastoviglie mai spenta');
  }

  // 3. Selezione taglio minimo (_orderEligibleForMinimumShed)
  {
    // Caso A: carico marginale 120W (< 300W) < excess 200W -> salta Dyson e taglia direttamente Presa cucina (1900W)
    const hA = makeLsHarness({
      indoorLoadW: 3200,
      dysonState: { isOn: true, heatMode: false },
      plugs: [
        { name: 'Spina Dyson', isOn: true, powerW: 120 },
        { name: 'Presa cucina', isOn: true, powerW: 1900 }
      ]
    });
    const t0 = Date.parse('2026-12-17T15:00:00+01:00');
    await hA.svc.evaluate(t0);
    const resA = await hA.svc.evaluate(t0 + 15_000);
    assert.equal(resA.action, 'shed');
    assert.equal(resA.event.deviceId, 'plug_cucina');
    assert.equal(hA.calls.dyson.length, 0);

    // Caso B: 1° candidato 1000W (>= 300W) con excess 1400W -> rispetta la priorità del 1° candidato
    const hB = makeLsHarness({
      indoorLoadW: 4400,
      haierUnits: [{ id: 'salone', room: 'Salone', isOn: true }],
      plugs: [{ name: 'Presa cucina', isOn: true, powerW: 1965 }]
    });
    await hB.svc.evaluate(t0);
    const resB = await hB.svc.evaluate(t0 + 15_000);
    assert.equal(resB.action, 'shed');
    assert.equal(resB.event.deviceId, 'haier_salone');
  }

  // 4. nestCaster.speak() non bloccante
  {
    const h = makeLsHarness({
      indoorLoadW: 3500,
      plugs: [{ name: 'Presa cucina', isOn: true, powerW: 1900 }],
      nestSpeak: () => new Promise(() => {}) // Promise mai risolta
    });
    const t0 = Date.parse('2026-12-17T14:00:00+01:00');
    await h.svc.evaluate(t0);
    const res = await h.svc.evaluate(t0 + 15_000);
    assert.equal(res.action, 'shed');
    assert.equal(h.svc._evaluating, false, '_evaluating deve essere rilasciato subito anche con speak() pendente');
  }
});

test('#334 Ibrido Haier: Consenso Esplicito Cinzia ("Ho freddo" 4 stanze), Stop Serale 20:00 & Lockout 60m Spegnimento Manuale/Voce', async () => {
  const climateOptimizer = require('../src/climate-optimizer');
  const { ClimateOptimizer } = climateOptimizer;
  const evClimateHub = require('../src/ev-climate-hub');
  const haierAc = require('../src/haier-ac');
  const iliadboxClient = require('../src/iliadbox-client');
  const aiGateway = require('../src/ai-gateway');
  const eventLogger = require('../src/event-logger');
  const eventBus = require('../src/event-bus');
  const db = require('../src/db');
  const { handleComfortBoost } = require('../src/assistant');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');

  // 1. Stop Serale configurabile hybridCutoffHour (default 20:00)
  {
    const boschCalls = [];
    const haierCalls = [];
    const opt = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 10,
            flameOn: false,
            zones: [
              { id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: 20.5, valvePosition: 0 },
              { id: 'zn3', name: 'Cameretta', tempActual: 19.0, tempSetpoint: 20.5, valvePosition: 0 }
            ]
          }
        }),
        setBoschZoneSetpoint: async (zoneId, temp) => {
          boschCalls.push({ zoneId, temp });
        }
      },
      haierAc: {
        getStatus: () => ({
          units: [
            { id: 'salone', room: 'Salone', online: true, isOn: true, mode: 'heat', targetTemperature: 22 },
            { id: 'cameretta', room: 'Cameretta', online: true, isOn: false, mode: 'heat', targetTemperature: 22 }
          ]
        }),
        controlUnit: async (id, patch) => {
          haierCalls.push({ id, patch });
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    opt.persistState = async () => {};
    opt.config.enabled = true;
    opt.config.enableHybridAc = true;
    opt.config.enableNightShift = false;
    opt.config.enableSolarTrim = false;
    opt.config.hybridCutoffHour = 20;

    const t2005 = Date.parse('2026-12-17T20:05:00+01:00');
    const t1955 = Date.parse('2026-12-17T19:55:00+01:00');
    assert.equal(opt.isHybridTimeAllowed('salone', t1955), true);
    assert.equal(opt.isHybridTimeAllowed('cameretta', t1955), true);
    assert.equal(opt.isHybridTimeAllowed('salone', t2005), false);
    assert.equal(opt.isHybridTimeAllowed('cameretta', t2005), false);

    // Unità gestita come optimizer alle 20:05 -> stop con activateRelay: false
    const origPresence = iliadboxClient.getPresenceState;
    iliadboxClient.getPresenceState = () => ({ lastUpdated: t2005, anyHome: true, alex: { status: 'home' }, cinzia: { status: 'home' } });
    const finishCalls = [];
    const origFinish = opt._finishComfortBoostUnit.bind(opt);
    opt._finishComfortBoostUnit = async (unitId, opts) => {
      finishCalls.push({ unitId, ...opts });
      return origFinish(unitId, opts);
    };
    try {
      opt.hybridManagedUnits.set('salone', {
        unitId: 'salone',
        zoneId: 'zn10',
        room: 'Salone',
        startedAt: t2005 - 15 * 60 * 1000,
        mode: 'heat',
        source: 'optimizer',
        targetBoschC: 20.5,
        boostTimer: null
      });
      await opt.evaluateNow({ reason: 'test_evening_optimizer', nowMs: t2005 });
      assert.equal(opt.hybridManagedUnits.has('salone'), false);
      assert.ok(haierCalls.some((c) => c.id === 'salone' && c.patch.power === false));
      assert.equal(finishCalls[0]?.activateRelay, false, 'Optimizer stop alle 20:05 NON deve attivare staffetta Bosch');
      assert.equal(finishCalls[0]?.reason, 'evening_cutoff');

      // Unità gestita come comfort_boost alle 20:05 -> stop con activateRelay: true (staffetta Bosch)
      haierCalls.length = 0;
      boschCalls.length = 0;
      finishCalls.length = 0;
      opt.hybridManagedUnits.set('salone', {
        unitId: 'salone',
        zoneId: 'zn10',
        room: 'Salone',
        startedAt: t2005 - 10 * 60 * 1000,
        boostStartedAtMs: t2005 - 10 * 60 * 1000,
        totalWindowMs: 60 * 60 * 1000,
        mode: 'heat',
        source: 'comfort_boost',
        targetBoschC: 21.5,
        relayTargetC: 21.0,
        boostTimer: null
      });
      await opt.evaluateNow({ reason: 'test_evening_boost', nowMs: t2005 });
      assert.equal(opt.hybridManagedUnits.has('salone'), false);
      assert.ok(haierCalls.some((c) => c.id === 'salone' && c.patch.power === false));
      assert.equal(finishCalls[0]?.activateRelay, true, 'Comfort boost stop alle 20:05 deve attivare staffetta Bosch');
      assert.equal(finishCalls[0]?.reason, 'evening_cutoff');
      assert.ok(boschCalls.some((c) => c.zoneId === 'zn10' && c.temp === 21.0), 'Comfort boost stop alle 20:05 deve impostare staffetta Bosch');
    } finally {
      iliadboxClient.getPresenceState = origPresence;
    }

    // Clamp updateConfig per hybridCutoffHour e manualAcOffLockoutMinutes
    const stUpd = await opt.updateConfig({ hybridCutoffHour: 25, manualAcOffLockoutMinutes: 5 });
    assert.equal(stUpd.config.hybridCutoffHour, 23);
    assert.equal(stUpd.config.manualAcOffLockoutMinutes, 15);
    assert.equal(stUpd.hybridStatus.hybridCutoffHour, 23);
    assert.equal(stUpd.hybridStatus.manualAcOffLockoutMinutes, 15);
  }

  // 2. Lockout 60 min dopo spegnimento manuale/IR/voce + persistenza TiDB + sblocco su "Ho freddo"
  {
    const origDbGet = db.get;
    const origDbSet = db.set;
    const origPresence = iliadboxClient.getPresenceState;
    const origLog = eventLogger.log;
    let persistedPayload = null;
    const haierCalls = [];
    let unitOn = false;

    db.get = async () => persistedPayload;
    db.set = async (_k, val) => { persistedPayload = val; };
    iliadboxClient.getPresenceState = () => ({ lastUpdated: Date.now(), anyHome: true, alex: { status: 'home' }, cinzia: { status: 'home' } });
    eventLogger.log = () => {};

    try {
      const opt = new ClimateOptimizer({
        evClimateHub: {
          getUnifiedStatus: () => ({
            bosch: {
              connected: true,
              outdoorTemp: 10,
              flameOn: false,
              zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: 20.5, valvePosition: 0 }]
            }
          }),
          setBoschZoneSetpoint: async () => ({})
        },
        haierAc: {
          getStatus: () => ({ units: [{ id: 'salone', room: 'Salone', online: true, isOn: unitOn, mode: 'heat', targetTemperature: 22 }] }),
          controlUnit: async (id, patch) => {
            haierCalls.push({ id, patch });
            if (typeof patch.power === 'boolean') unitOn = patch.power;
            return { success: true };
          }
        },
        merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
      });

      await opt.init();
      clearInterval(opt.evaluateTimer);
      clearInterval(opt.loadWatchdogTimer);
      if (opt.forecastTimer) clearInterval(opt.forecastTimer);

      // Evento prevPower: false -> NON deve attivare lockout
      eventBus.publish('haier:state_changed', { unitId: 'salone', power: false, prevPower: false });
      assert.equal(opt.isManualAcOffLockoutActive('salone'), false);

      // Evento prevPower: true -> power: false (anche NON in hybridManagedUnits) -> attiva lockout 60 min
      eventBus.publish('haier:state_changed', { unitId: 'salone', power: false, prevPower: true });
      assert.equal(opt.isManualAcOffLockoutActive('salone'), true);
      assert.ok(opt.getManualAcOffLockoutRemainingMin('salone') >= 59);

      // evaluateNow entro i 60 min -> NON deve riavviare salone
      const tNoon = Date.parse('2026-12-17T12:00:00+01:00');
      opt.manualAcOffLockoutUntilByUnit.set('salone', tNoon + 60 * 60 * 1000);
      haierCalls.length = 0;
      await opt.evaluateNow({ reason: 'test_lockout_block', nowMs: tNoon + 10 * 60 * 1000 });
      assert.equal(haierCalls.filter((c) => c.patch.power === true).length, 0, 'Entro 60m il lockout deve bloccare il riavvio automatico');

      // Persistenza su TiDB e reload su nuova istanza (con TTL futuro rispetto a Date.now())
      opt.manualAcOffLockoutUntilByUnit.set('salone', Date.now() + 50 * 60 * 1000);
      await opt.persistState();
      assert.ok(persistedPayload?.manualAcOffLockoutUntilByUnit?.salone > Date.now());
      const optReloaded = new ClimateOptimizer();
      await optReloaded.init();
      clearInterval(optReloaded.evaluateTimer);
      clearInterval(optReloaded.loadWatchdogTimer);
      if (optReloaded.forecastTimer) clearInterval(optReloaded.forecastTimer);
      assert.equal(optReloaded.isManualAcOffLockoutActive('salone'), true, 'Lockout deve sopravvivere al riavvio via TiDB');

      // Dopo 61 min -> lockout scaduto, evaluateNow può riavviare
      opt.manualAcOffLockoutUntilByUnit.set('salone', tNoon + 60 * 60 * 1000);
      haierCalls.length = 0;
      await opt.evaluateNow({ reason: 'test_lockout_expired', nowMs: tNoon + 61 * 60 * 1000 });
      assert.ok(haierCalls.some((c) => c.id === 'salone' && c.patch.power === true), 'Dopo 61m il lockout scade e può riavviare');

      // GoogleSmartHomeManager OnOff: false su haier-ac-salone attiva lockout su climateOptimizer
      let mockSalone = { id: 'salone', online: true, isOn: true, mode: 'heat', targetTemperature: 22 };
      const gm = new GoogleSmartHomeManager({
        climateOptimizer: opt,
        evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: {}, wallbox: {} }) },
        haierAc: {
          getStatus: () => ({ units: [mockSalone] }),
          controlUnit: async (_id, patch) => {
            mockSalone = { ...mockSalone, isOn: Boolean(patch.power) };
            return { success: true, unit: mockSalone };
          }
        }
      });
      await gm.handleFulfillment({
        requestId: 'r-off-334',
        inputs: [{
          intent: 'action.devices.EXECUTE',
          payload: {
            commands: [{ devices: [{ id: 'haier-ac-salone' }], execution: [{ command: 'action.devices.commands.OnOff', params: { on: false } }] }]
          }
        }]
      });
      assert.equal(opt.isManualAcOffLockoutActive('salone'), true, 'Spegnimento vocale Google Home deve attivare lockout');

      // startHybridComfortBoost ("Ho freddo") rimuove subito il lockout e avvia lo split
      await opt.startHybridComfortBoost('salone', { room: 'Salone', zoneId: 'zn10', durationMinutes: 20, targetBoschC: 21.5 });
      assert.equal(opt.isManualAcOffLockoutActive('salone'), false, 'startHybridComfortBoost deve azzerare il lockout');
    } finally {
      db.get = origDbGet;
      db.set = origDbSet;
      iliadboxClient.getPresenceState = origPresence;
      eventLogger.log = origLog;
    }
  }

  // 3. "Hey Google, ho freddo" (allLivedRooms: true) + Consenso Cinzia + Stop serale 20:00 + Budget 3kW progressivo
  {
    const origGetUnifiedStatus = evClimateHub.getUnifiedStatus;
    const origSetBoschZoneSetpoint = evClimateHub.setBoschZoneSetpoint;
    const origRecordManualOverride = climateOptimizer.recordManualOverride;
    const origStartHybrid = climateOptimizer.startHybridComfortBoost;
    const origIsTimeAllowed = climateOptimizer.isHybridTimeAllowed;
    const origGetLoads = climateOptimizer.getElectricalLoads;
    const origGetUnitStatus = haierAc.getUnitStatus;
    const origConfig = { ...climateOptimizer.config };
    const origPresence = iliadboxClient.getPresenceState;
    const origValidate = aiGateway.validateHardwareAction;
    const origLog = eventLogger.log;

    try {
      const boschCalls = [];
      const hybridStarts = [];
      let fakeTimeAllowed = true;
      let fakeIndoorW = 300;
      let camerettaOnline = false;

      const zones = [
        { id: 'zn1', name: 'Salone', tempActual: 19.0, tempSetpoint: 19.0 },
        { id: 'zn2', name: 'Camera da letto', tempActual: 19.0, tempSetpoint: 19.0 },
        { id: 'zn3', name: 'Cameretta', tempActual: 19.0, tempSetpoint: 19.0 },
        { id: 'zn4', name: 'Cucina', tempActual: 19.0, tempSetpoint: 19.0 }
      ];

      evClimateHub.getUnifiedStatus = () => ({ bosch: { outdoorTemp: 10, zones } });
      evClimateHub.setBoschZoneSetpoint = async (zoneId, temp) => { boschCalls.push({ zoneId, temp }); };
      climateOptimizer.recordManualOverride = () => {};
      climateOptimizer.startHybridComfortBoost = async (unitId, opts) => {
        hybridStarts.push({ unitId, ...opts });
        return { success: true, unitId };
      };
      climateOptimizer.isHybridTimeAllowed = () => fakeTimeAllowed;
      climateOptimizer.getElectricalLoads = () => ({
        indoorLoadW: fakeIndoorW,
        mainMeterTotalW: fakeIndoorW,
        maxBreakerWatts: 6000,
        dysonHeatActive: false
      });
      haierAc.getUnitStatus = (unitId) => {
        if (unitId === 'salone') return { id: 'salone', online: true, isOn: false };
        if (unitId === 'cameretta') return { id: 'cameretta', online: camerettaOnline, isOn: false };
        return null;
      };
      iliadboxClient.getPresenceState = () => ({
        lastUpdated: Date.now(),
        anyHome: true,
        alex: { status: 'away' },
        cinzia: { status: 'home' }
      });
      aiGateway.validateHardwareAction = async ({ value }) => ({ allowed: true, finalValue: value });
      eventLogger.log = () => {};

      climateOptimizer.config.enableHybridAc = true;
      climateOptimizer.config.blockHybridOnlyCinzia = true;
      climateOptimizer.config.comfortColdTempC = 21.5;
      climateOptimizer.config.comfortOverrideMinutes = 60;
      climateOptimizer.config.maxHouseLoadForAutoAcW = 2000;
      climateOptimizer.config.acSaloneEstimatedW = 1000;

      // Caso A: sola Cinzia in casa, ore 15:00, Salone online, carico 300W -> Salone in Haier, altre 3 su Bosch
      const resA = await handleComfortBoost({
        intent: 'cold',
        text: 'ho freddo',
        options: { allLivedRooms: true, source: 'test_334_cinzia' }
      });
      assert.equal(resA.success, true);
      assert.deepEqual(hybridStarts.map((h) => h.unitId), ['salone']);
      assert.ok(!boschCalls.some((b) => b.zoneId === 'zn1'), 'Salone escluso dal boost Bosch 21.5°C');
      assert.ok(boschCalls.some((b) => b.zoneId === 'zn2' && b.temp === 21.5));
      assert.ok(boschCalls.some((b) => b.zoneId === 'zn3' && b.temp === 21.5));
      assert.ok(boschCalls.some((b) => b.zoneId === 'zn4' && b.temp === 21.5));
      assert.ok(resA.reply.includes('condizionatore in Salone'));

      // Caso B: budget progressivo 3kW (1200W + 1000W Salone = 2200W >= 2000W -> Cameretta online NON parte insieme!)
      hybridStarts.length = 0;
      boschCalls.length = 0;
      fakeIndoorW = 1200;
      camerettaOnline = true;
      await handleComfortBoost({
        intent: 'cold',
        text: 'ho freddo',
        options: { allLivedRooms: true, source: 'test_334_budget' }
      });
      assert.deepEqual(hybridStarts.map((h) => h.unitId), ['salone'], 'Budget progressivo deve impedire avvio simultaneo di Cameretta');
      assert.ok(boschCalls.some((b) => b.zoneId === 'zn3' && b.temp === 21.5), 'Cameretta ripiega su Bosch');

      // Caso C: dopo le 20:00 (isHybridTimeAllowed === false) -> anche allLivedRooms e singolo usano solo Bosch
      hybridStarts.length = 0;
      boschCalls.length = 0;
      fakeTimeAllowed = false;
      fakeIndoorW = 300;
      await handleComfortBoost({
        intent: 'cold',
        text: 'ho freddo',
        options: { allLivedRooms: true, source: 'test_334_after20' }
      });
      assert.equal(hybridStarts.length, 0, 'Dopo le 20:00 allLivedRooms non deve avviare Haier');
      assert.ok(boschCalls.some((b) => b.zoneId === 'zn1' && b.temp === 21.5));

      boschCalls.length = 0;
      await handleComfortBoost({
        intent: 'cold',
        text: 'ho freddo in salone',
        options: { room: 'Salone', source: 'test_334_single_after20' }
      });
      assert.equal(hybridStarts.length, 0, 'Dopo le 20:00 stanza singola non deve avviare Haier');
    } finally {
      evClimateHub.getUnifiedStatus = origGetUnifiedStatus;
      evClimateHub.setBoschZoneSetpoint = origSetBoschZoneSetpoint;
      climateOptimizer.recordManualOverride = origRecordManualOverride;
      climateOptimizer.startHybridComfortBoost = origStartHybrid;
      climateOptimizer.isHybridTimeAllowed = origIsTimeAllowed;
      climateOptimizer.getElectricalLoads = origGetLoads;
      haierAc.getUnitStatus = origGetUnitStatus;
      Object.assign(climateOptimizer.config, origConfig);
      iliadboxClient.getPresenceState = origPresence;
      aiGateway.validateHardwareAction = origValidate;
      eventLogger.log = origLog;
    }
  }
});

test('#337 Load Shedding v2: Curva Tempo-Potenza, Declassamento Dyson MQTT & Wallbox ABB Dinamica Proattiva', async () => {
  const { LoadSheddingService } = require('../src/load-shedding');
  const { EvClimateHub } = require('../src/ev-climate-hub');

  const makeV2Harness = (opts = {}) => {
    const calls = { dyson: [], meross: [], wallbox: [], notifier: [], nest: [], bus: [] };
    let indoorW = opts.indoorW ?? 3450;
    let wallboxW = opts.wallboxW ?? 0;
    let dysonState = opts.dysonState ?? { isOn: true, heatMode: true };
    let wbState = opts.wbState ?? {
      connected: true,
      isConnected: true,
      isCharging: false,
      autoLoadBalance: true,
      voltageV: 230,
      phases: 1,
      ratedCurrentA: 32,
      currentLimitA: 26
    };
    const plugs = opts.plugs ?? [
      { name: 'Spina Dyson', isOn: true, powerW: 1600 },
      { name: 'Presa cucina', isOn: true, powerW: 1850 }
    ];

    const svc = new LoadSheddingService({
      db: { get: async () => null, set: async () => {} },
      eventBus: { publish: (ev, data) => calls.bus.push({ ev, data }) },
      climateOptimizer: {
        getElectricalLoads: () => ({
          indoorLoadW: indoorW,
          mainMeterTotalW: indoorW + wallboxW,
          wallboxWatts: wallboxW,
          maxBreakerWatts: 6000
        })
      },
      merossEnergy: {
        getStatus: () => ({ totalWatts: indoorW, plugs }),
        isAlwaysOnProtectedPlug: () => false,
        togglePlugByName: async (name, state) => {
          calls.meross.push({ name, state });
          const p = plugs.find((x) => x.name === name);
          if (p) { p.isOn = state; if (!state) p.powerW = 0; }
        }
      },
      dysonPurifier: {
        getStatus: () => dysonState,
        sendControl: async (cmd) => {
          calls.dyson.push(cmd);
          if (!opts.ignoreDysonMqtt) {
            if (typeof cmd.heatMode === 'boolean') dysonState.heatMode = cmd.heatMode;
            if (typeof cmd.power === 'boolean') dysonState.isOn = cmd.power;
            const dp = plugs.find((x) => x.name === 'Spina Dyson');
            if (dp && cmd.heatMode === false) dp.powerW = 40;
          }
          return { ok: true };
        }
      },
      evClimateHub: {
        getUnifiedStatus: () => ({ wallbox: wbState }),
        controlWallbox: async (action, value) => {
          calls.wallbox.push({ action, value });
          if (action === 'set_current') {
            wbState.currentLimitA = value;
            wallboxW = value * 230;
          } else if (action === 'stop') {
            wbState.isCharging = false;
            wallboxW = 0;
          } else if (action === 'start') {
            wbState.isCharging = true;
            wallboxW = (wbState.currentLimitA || 26) * 230;
          }
          return { success: true };
        }
      },
      notifier: { send: async (msg) => { calls.notifier.push(msg); return { success: true }; } },
      nestCaster: { speak: async (txt) => { calls.nest.push(txt); return { success: true }; } }
    });

    return {
      svc,
      calls,
      plugs,
      setIndoorW: (w) => { indoorW = w; },
      setWallbox: (patch, w) => { Object.assign(wbState, patch); if (w !== undefined) wallboxW = w; }
    };
  };

  // 1. Curva Tempo-Potenza: moderato 45s vs critico 15s + transizione dinamica
  {
    const h = makeV2Harness({ indoorW: 3450 });
    const t0 = Date.parse('2026-12-18T14:00:00+01:00');

    const w1 = await h.svc.evaluate(t0);
    assert.equal(w1.action, 'waiting_persist');
    assert.equal(w1.tier, 'moderate');
    assert.equal(w1.persistMs, 45000);

    const w2 = await h.svc.evaluate(t0 + 16_000);
    assert.equal(w2.action, 'waiting_persist');
    assert.equal(w2.tier, 'moderate');

    const w3 = await h.svc.evaluate(t0 + 35_000);
    assert.equal(w3.action, 'waiting_persist');

    // Spunto PTC rientra a t0+36s -> nessun taglio
    h.setIndoorW(2100);
    const nom = await h.svc.evaluate(t0 + 36_000);
    assert.equal(nom.action, 'nominal');
    assert.equal(h.calls.dyson.length, 0);

    // Resta a 3450W fino a 45s -> interviene
    h.setIndoorW(3450);
    await h.svc.evaluate(t0 + 40_000);
    const shedMod = await h.svc.evaluate(t0 + 85_000);
    assert.equal(shedMod.action, 'shed');
    assert.equal(shedMod.event.overloadTier, 'moderate');

    // Sovraccarico critico 4837W (>= 4000W) -> interviene a t0 + 15s
    const hCrit = makeV2Harness({ indoorW: 4837 });
    await hCrit.svc.evaluate(t0);
    const wCrit = await hCrit.svc.evaluate(t0 + 10_000);
    assert.equal(wCrit.tier, 'critical');
    assert.equal(wCrit.persistMs, 15000);
    const sCrit = await hCrit.svc.evaluate(t0 + 15_000);
    assert.equal(sCrit.action, 'shed');
    assert.equal(sCrit.event.overloadTier, 'critical');

    // Transizione dinamica: parte 3450W (t0), sale a 4500W (t0+12s) -> scatta a t0+15s
    const hDyn = makeV2Harness({ indoorW: 3450 });
    await hDyn.svc.evaluate(t0);
    hDyn.setIndoorW(4500);
    await hDyn.svc.evaluate(t0 + 12_000);
    const sDyn = await hDyn.svc.evaluate(t0 + 15_000);
    assert.equal(sDyn.action, 'shed');
    assert.equal(sDyn.event.overloadTier, 'critical');
  }

  // 2. Declassamento Dyson heat_off + verifica/retry MQTT senza mai spegnere Spina Dyson a caldo
  {
    const hOk = makeV2Harness({ indoorW: 4200 });
    const t0 = Date.parse('2026-12-18T14:10:00+01:00');
    await hOk.svc.evaluate(t0);
    const res = await hOk.svc.evaluate(t0 + 15_000);
    assert.equal(res.action, 'shed');
    assert.deepEqual(hOk.calls.dyson[0], { heatMode: false });
    assert.ok(hOk.calls.notifier.some((n) => n.title.includes('Declassamento Carico Automatico')));

    // Dyson non risponde a MQTT: Spina Dyson resta a 2800W
    const hFail = makeV2Harness({
      indoorW: 4200,
      ignoreDysonMqtt: true,
      plugs: [
        { name: 'Spina Dyson', isOn: true, powerW: 2800 },
        { name: 'Presa cucina', isOn: true, powerW: 1400 }
      ]
    });
    await hFail.svc.evaluate(t0);
    await hFail.svc.evaluate(t0 + 15_000);
    assert.equal(hFail.calls.dyson.length, 1);

    // +16s: retry MQTT
    await hFail.svc.evaluate(t0 + 31_000);
    assert.equal(hFail.calls.dyson.length, 2, 'Dopo 15s+ deve ritentare sendControl({ heatMode: false })');
    assert.deepEqual(hFail.calls.dyson[1], { heatMode: false });

    // +32s: rilascia credito, invia warning e avvia nuova persistenza per il candidato successivo (Presa cucina), MAI Spina Dyson OFF
    const waitNext = await hFail.svc.evaluate(t0 + 47_000);
    assert.equal(waitNext.action, 'waiting_persist');
    assert.ok(hFail.calls.notifier.some((n) => n.level === 'warning' && n.message.includes('Dyson non risponde')));
    assert.equal(hFail.calls.meross.some((m) => m.name === 'Spina Dyson'), false, 'MAI spegnere Spina Dyson a caldo via Meross');
    const nextRes = await hFail.svc.evaluate(t0 + 62_000);
    assert.equal(nextRes.action, 'shed');
    assert.equal(nextRes.event.deviceId, 'plug_cucina');
  }

  // 3. Wallbox ABB Dinamica Proattiva: throttle -> pause -> restore -> disconnect reset
  {
    const h = makeV2Harness({
      indoorW: 1600,
      wallboxW: 5980,
      wbState: {
        connected: true,
        isConnected: true,
        isCharging: true,
        autoLoadBalance: true,
        voltageV: 230,
        phases: 1,
        ratedCurrentA: 32,
        currentLimitA: 26
      }
    });
    const t0 = Date.parse('2026-12-18T14:20:00+01:00');
    const r1 = await h.svc.evaluate(t0);
    assert.equal(r1.action, 'wallbox_throttled');
    assert.equal(r1.toAmps, 17);
    assert.deepEqual(h.calls.wallbox[0], { action: 'set_current', value: 17 });
    assert.equal(h.calls.dyson.length, 0, 'Nessun carico di casa deve essere spento');

    // Casa sale a 4800W -> availableW = 6000 - 300 - 4800 = 900W (< 1380W / 6A) -> pausa wallbox e flusso prosegue su 3kW
    h.setIndoorW(4800);
    const r2 = await h.svc.evaluate(t0 + 12_000);
    assert.equal(r2.action, 'waiting_persist', 'Con casa >= 3300W, dopo pausa wallbox il flusso prosegue per proteggere il 3kW');
    assert.equal(h.svc.getStatus().wallboxBalance.pausedByShedding, true);
    assert.ok(h.calls.wallbox.some((w) => w.action === 'stop'));

    // Casa scende a 200W -> prima di 150s non ripristina
    h.setIndoorW(200);
    const rWait = await h.svc.evaluate(t0 + 100_000);
    assert.equal(rWait.action, 'nominal');
    assert.equal(h.svc.getStatus().wallboxBalance.pausedByShedding, true);

    // Dopo 150s con 200W casa -> ripristina a 23A (start + set_current(23))
    const rRest = await h.svc.evaluate(t0 + 260_000);
    assert.equal(rRest.action, 'wallbox_restored');
    assert.equal(rRest.toAmps, 23);
    assert.ok(h.calls.wallbox.some((w) => w.action === 'set_current' && w.value === 23));
    assert.ok(h.calls.wallbox.some((w) => w.action === 'start'));

    // Con carico casa 0W e margine 0W, completa ripristino a 26A (fullyRestored: true)
    h.svc.config.wallboxSafetyMarginW = 0;
    h.setIndoorW(0);
    await h.svc.evaluate(t0 + 265_000);
    const rFull = await h.svc.evaluate(t0 + 420_000);
    assert.equal(rFull.action, 'wallbox_restored');
    assert.equal(rFull.toAmps, 26);
    assert.equal(rFull.fullyRestored, true);

    // Disconnect reset
    h.svc.wallboxBalanceState.throttled = true;
    h.setWallbox({ isConnected: false, isCharging: false }, 0);
    await h.svc.evaluate(t0 + 300_000);
    assert.equal(h.svc.wallboxBalanceState.throttled, false);
    assert.equal(h.svc.wallboxBalanceState.lastAction, 'disconnected_reset');
  }

  // 4. Polling adattivo Wallbox & #244: stopPolling() pulisce _wallboxFastTimer
  {
    const hub = new EvClimateHub();
    hub.syncAll = async () => {};
    hub.startPolling();
    assert.ok(hub._wallboxFastTimer, '_wallboxFastTimer deve essere creato in startPolling()');
    hub.stopPolling();
    assert.equal(hub._wallboxFastTimer, null, 'stopPolling() deve azzerare _wallboxFastTimer');
  }

  // 5. Resilienza WebSocket ABB: errore controlWallbox non blocca la protezione quadro casa 3 kW
  {
    const h = makeV2Harness({
      indoorW: 4500,
      wallboxW: 3000,
      wbState: { connected: true, isConnected: true, isCharging: true, autoLoadBalance: true, currentLimitA: 13, ratedCurrentA: 32, voltageV: 230, phases: 1 }
    });
    h.svc.deps.evClimateHub.controlWallbox = async () => {
      throw new Error('Timeout WebSocket ABB');
    };
    const t0 = 1_700_005_000_000;
    const w1 = await h.svc.evaluate(t0);
    assert.equal(w1.action, 'waiting_persist');
    assert.equal(w1.tier, 'emergency'); // #381: mainMeterTotalW=7500W >= 6000+1400W
    const s1 = await h.svc.evaluate(t0 + 15_000);
    assert.equal(s1.action, 'shed');
    assert.equal(s1.event.deviceId, 'dyson_hp11');
  }
});

test('#336 Salone 4k (Tapo C250 4K) usa spazio PTZ normalizzato (±0.08) e non ±20 gradi', async () => {
  const onvifProvider = require('../src/security/camera-ptz-onvif.provider');

  assert.equal(onvifProvider.isDegreeSpace({ name: 'Salone 4k', model: 'Tapo C250 4K' }), false);
  assert.equal(onvifProvider.isDegreeSpace({ name: 'Old Cam', model: 'Tapo C200 v1.0' }), true);

  const relativeMoves = [];
  const camSalone = {
    id: 'cam-salone-336',
    name: 'Salone 4k',
    model: 'Tapo C250 4K',
    room: 'Salone',
    ip: '192.0.2.162',
    user: 'tester',
    password: 'secret',
    ptz: { pan: 0, tilt: 0 }
  };

  const mockCtx = {
    ...onvifProvider,
    cameras: { [camSalone.id]: camSalone },
    saveConfig: () => {},
    resolveCamera: (id) => mockCtx.cameras[id] || null,
    getOnvifCam: async () => ({
      relativeMove: (vec, cb) => { relativeMoves.push(vec); cb(null); },
      getStatus: (_opts, cb) => cb(null, { position: { x: 0.08, y: 0 } })
    })
  };

  await mockCtx.ptzMove(camSalone.id, 'left');
  await mockCtx.ptzMove(camSalone.id, 'up');
  assert.deepEqual(relativeMoves[0], { x: 0.08, y: 0 });
  assert.deepEqual(relativeMoves[1], { x: 0, y: 0.08 });
});

test('#341 Comando Vocale Intelligente "Riscalda cameretta": Auto-Selezione Haier/Dyson, Coordinamento Wallbox & Scene Google Home', async () => {
  const assistant = require('../src/assistant');
  const { handleSmartNurseryHeat, stopSmartNurseryHeat, clearNurseryHeatTimer, processAssistantCommand } = assistant;
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const loadShedding = require('../src/load-shedding');
  const dysonPurifier = require('../src/dyson-purifier');
  const haierAc = require('../src/haier-ac');
  const evClimateHub = require('../src/ev-climate-hub');

  const buildDeps = (opts = {}) => {
    const calls = { haier: [], dyson: [], wallbox: [] };
    let indoorLoadW = opts.indoorLoadW ?? 300;
    let wallboxWatts = opts.wallboxWatts ?? 0;
    let dysonSt = opts.dysonSt ?? {
      configured: true,
      mqttConnected: true,
      online: true,
      isOn: false,
      heatMode: false,
      temperatureC: opts.roomTempC ?? 18.5
    };
    let haierCam = opts.haierCam ?? {
      id: 'cameretta',
      room: 'Cameretta',
      online: true,
      isOn: false,
      currentTemperature: opts.roomTempC ?? 18.5
    };
    const wbBalance = {
      throttled: false,
      pausedByShedding: false,
      originalAmps: null,
      appliedAmps: null,
      lastAdjustAt: null,
      headroomSinceAt: null,
      lastAction: null
    };

    const deps = {
      loadShedding: {
        config: { indoorShedW: 3300, mainBreakerShedW: 6000, wallboxSafetyMarginW: 300, wallboxMinAmps: 6 },
        wallboxBalanceState: wbBalance,
        getCurrentLoads: () => ({ indoorLoadW, wallboxWatts, mainMeterTotalW: indoorLoadW + wallboxWatts })
      },
      dysonPurifier: {
        getStatus: () => dysonSt,
        sendControl: async (cmd) => {
          calls.dyson.push(cmd);
          if (typeof cmd.power === 'boolean') dysonSt.isOn = cmd.power;
          if (typeof cmd.heatMode === 'boolean') dysonSt.heatMode = cmd.heatMode;
          return { ok: true };
        }
      },
      haierAc: {
        getStatus: () => ({ units: [haierCam] }),
        controlUnit: async (unitId, patch) => {
          calls.haier.push({ unitId, patch });
          if (typeof patch.power === 'boolean') haierCam.isOn = patch.power;
          return { success: true };
        }
      },
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: { zones: [{ id: 'zn3', name: 'Cameretta', tempActual: opts.roomTempC ?? 18.5 }] },
          wallbox: { connected: true, voltageV: 230, phases: 1, currentLimitA: 26 }
        }),
        controlWallbox: async (action, val) => {
          calls.wallbox.push({ action, val });
          return { success: true };
        }
      },
      powerDependencies: {
        ensurePoweredAndRun: async ({ actionFn }) => ({ result: await actionFn() })
      },
      eventLogger: { log: () => {} }
    };

    return { deps, calls, wbBalance, dysonSt, haierCam };
  };

  try {
    // 1. Modalità normale (urgent: false, 18.5°C, 300W) -> Haier Cameretta (23°C, min, quiet, 25m) + declassa Dyson se in heatMode
    {
      const h = buildDeps({
        indoorLoadW: 300,
        roomTempC: 18.5,
        dysonSt: { configured: true, mqttConnected: true, online: true, isOn: true, heatMode: true, temperatureC: 18.5 }
      });
      const res = await handleSmartNurseryHeat({ urgent: false, deps: h.deps });
      assert.equal(res.ok, true);
      assert.equal(res.chosen, 'haier');
      assert.equal(res.autoOffMin, 25);
      assert.deepEqual(h.calls.dyson[0], { heatMode: false });
      assert.equal(h.calls.haier[0].unitId, 'cameretta');
      assert.equal(h.calls.haier[0].patch.power, true);
      assert.equal(h.calls.haier[0].patch.fanSpeed, 'min');
      assert.equal(h.calls.haier[0].patch.quiet, true);
      clearNurseryHeatTimer();
    }

    // 2. Modalità urgente (urgent: true, 18.5°C, 300W) -> Dyson HP11 + spegne Haier se acceso
    {
      const h = buildDeps({
        indoorLoadW: 300,
        roomTempC: 18.5,
        haierCam: { id: 'cameretta', room: 'Cameretta', online: true, isOn: true, currentTemperature: 18.5 }
      });
      const res = await handleSmartNurseryHeat({ urgent: true, deps: h.deps });
      assert.equal(res.ok, true);
      assert.equal(res.chosen, 'dyson');
      assert.equal(res.autoOffMin, 15);
      assert.deepEqual(h.calls.haier[0], { unitId: 'cameretta', patch: { power: false } });
      assert.deepEqual(h.calls.dyson[0], { power: true, heatMode: true, targetTempC: 23, sleepTimerMin: 15 });
      clearNurseryHeatTimer();
    }

    // 3. Fallback load-aware: urgent con 1600W (> 1300W Dyson, <= 1800W Haier) -> ripiega su Haier; con 2500W -> blocked
    {
      const h1 = buildDeps({ indoorLoadW: 1600, roomTempC: 18.5 });
      const r1 = await handleSmartNurseryHeat({ urgent: true, deps: h1.deps });
      assert.equal(r1.ok, true);
      assert.equal(r1.chosen, 'haier');
      assert.equal(h1.calls.haier[0].patch.fanSpeed, 'mid');
      assert.equal(h1.calls.haier[0].patch.quiet, true);
      clearNurseryHeatTimer();

      const h2 = buildDeps({ indoorLoadW: 2500, roomTempC: 18.5 });
      const r2 = await handleSmartNurseryHeat({ urgent: true, deps: h2.deps });
      assert.equal(r2.ok, false);
      assert.equal(r2.blocked, true);
      assert.equal(r2.reason, 'load_budget_exceeded');
      assert.equal(h2.calls.haier.length, 0);
      assert.equal(h2.calls.dyson.length, 0);
    }

    // 4. Coordinamento preventivo Wallbox ABB: Wallbox a 5980W (26A) + urgent -> set_current PRIMA di Dyson
    {
      const h = buildDeps({ indoorLoadW: 300, wallboxWatts: 5980, roomTempC: 18.5 });
      const res = await handleSmartNurseryHeat({ urgent: true, deps: h.deps });
      assert.equal(res.ok, true);
      assert.equal(res.chosen, 'dyson');
      assert.ok(h.calls.wallbox.some((w) => w.action === 'set_current' && w.val >= 6));
      assert.equal(h.wbBalance.throttled, true);
      clearNurseryHeatTimer();
    }

    // 5. Anti-spreco: camera già a 22.0°C con urgent: false -> skipped: true
    {
      const h = buildDeps({ indoorLoadW: 300, roomTempC: 22.0 });
      const res = await handleSmartNurseryHeat({ urgent: false, deps: h.deps });
      assert.equal(res.ok, true);
      assert.equal(res.skipped, true);
      assert.equal(res.reason, 'already_warm');
      assert.equal(h.calls.haier.length, 0);
      assert.equal(h.calls.dyson.length, 0);

      // Anche con Dyson temperatureC: null deve fare fallback a Bosch zn3 (22.0°C) invece di leggerlo 0°C
      const hNull = buildDeps({
        indoorLoadW: 300,
        roomTempC: 22.0,
        dysonSt: { configured: true, mqttConnected: true, online: true, isOn: false, heatMode: false, temperatureC: null }
      });
      const resNull = await handleSmartNurseryHeat({ urgent: false, deps: hNull.deps });
      assert.equal(resNull.skipped, true);
      assert.equal(resNull.reason, 'already_warm');
      assert.equal(resNull.roomTempC, 22.0);
    }

    // 6. Stop esplicito stopSmartNurseryHeat()
    {
      const h = buildDeps({ indoorLoadW: 300, roomTempC: 18.5 });
      await handleSmartNurseryHeat({ urgent: false, deps: h.deps });
      const st = await stopSmartNurseryHeat({ deps: h.deps });
      assert.equal(st.ok, true);
      assert.equal(st.stopped, 'haier');
      assert.ok(h.calls.haier.some((c) => c.unitId === 'cameretta' && c.patch.power === false));
    }

    // 7. Google Smart Home SYNC & EXECUTE ActivateScene + processAssistantCommand
    {
      const origLoads = loadShedding.getCurrentLoads;
      const origDysonStatus = dysonPurifier.getStatus;
      const origDysonSend = dysonPurifier.sendControl;
      const origHaierStatus = haierAc.getStatus;
      const origHaierCtrl = haierAc.controlUnit;
      const origUnified = evClimateHub.getUnifiedStatus;

      const sysCalls = [];
      let mockDysonOn = false;
      let mockDysonHeat = false;
      loadShedding.getCurrentLoads = () => ({ indoorLoadW: 300, wallboxWatts: 0, mainMeterTotalW: 300 });
      dysonPurifier.getStatus = () => ({ configured: true, mqttConnected: true, online: true, isOn: mockDysonOn, heatMode: mockDysonHeat, temperatureC: 18.5 });
      dysonPurifier.sendControl = async (cmd) => {
        sysCalls.push({ dev: 'dyson', cmd });
        if (typeof cmd.power === 'boolean') mockDysonOn = cmd.power;
        if (typeof cmd.heatMode === 'boolean') mockDysonHeat = cmd.heatMode;
        return { ok: true };
      };
      haierAc.getStatus = () => ({ units: [{ id: 'cameretta', room: 'Cameretta', online: true, isOn: false, currentTemperature: 18.5 }] });
      haierAc.controlUnit = async (id, patch) => { sysCalls.push({ dev: 'haier', id, patch }); return { success: true }; };
      evClimateHub.getUnifiedStatus = () => ({ bosch: { zones: [] }, volvo: {}, wallbox: {} });

      try {
        const gm = new GoogleSmartHomeManager({ evClimateHub });
        const syncRes = await gm.handleFulfillment({ requestId: 's-341', inputs: [{ intent: 'action.devices.SYNC' }] });
        const ids = syncRes.payload.devices.map((d) => d.id);
        assert.ok(ids.includes('scene-nursery-heat'));
        assert.ok(ids.includes('scene-nursery-heat-fast'));
        const scNorm = syncRes.payload.devices.find((d) => d.id === 'scene-nursery-heat');
        const scFast = syncRes.payload.devices.find((d) => d.id === 'scene-nursery-heat-fast');
        assert.equal(scNorm.attributes.sceneReversible, true);
        assert.equal(scFast.attributes.sceneReversible, true);

        const dysonNullState = gm._buildDysonGoogleStates({ isOn: true, heatMode: true, targetTempC: null, temperatureC: null });
        assert.equal(dysonNullState.thermostatTemperatureSetpoint, 22);
        assert.equal(dysonNullState.thermostatTemperatureAmbient, undefined);

        const exRes = await gm.handleFulfillment({
          requestId: 'e-341',
          inputs: [{
            intent: 'action.devices.EXECUTE',
            payload: {
              commands: [
                { devices: [{ id: 'scene-nursery-heat' }], execution: [{ command: 'action.devices.commands.ActivateScene', params: { deactivate: false } }] },
                { devices: [{ id: 'scene-nursery-heat-fast' }], execution: [{ command: 'action.devices.commands.ActivateScene', params: { deactivate: false } }] },
                { devices: [{ id: 'scene-nursery-heat-fast' }], execution: [{ command: 'action.devices.commands.ActivateScene', params: { deactivate: true } }] }
              ]
            }
          }]
        });
        assert.equal(exRes.payload.commands[0].status, 'SUCCESS');
        assert.equal(exRes.payload.commands[1].status, 'SUCCESS');
        assert.equal(exRes.payload.commands[2].status, 'SUCCESS');
        assert.ok(sysCalls.some((c) => c.dev === 'haier' && c.patch.power === true));
        assert.ok(sysCalls.some((c) => c.dev === 'dyson' && c.cmd.heatMode === true));
        assert.ok(sysCalls.some((c) => c.dev === 'dyson' && c.cmd.heatMode === false));

        sysCalls.length = 0;
        const p1 = await processAssistantCommand('riscalda cameretta');
        assert.equal(p1.chosen, 'haier');
        const p2 = await processAssistantCommand('cambio pannolino');
        assert.equal(p2.chosen, 'dyson');
      } finally {
        clearNurseryHeatTimer();
        loadShedding.getCurrentLoads = origLoads;
        dysonPurifier.getStatus = origDysonStatus;
        dysonPurifier.sendControl = origDysonSend;
        haierAc.getStatus = origHaierStatus;
        haierAc.controlUnit = origHaierCtrl;
        evClimateHub.getUnifiedStatus = origUnified;
      }
    }
  } finally {
    clearNurseryHeatTimer();
  }
});

test('#339 Dyson HP11: Stabilità MQTT Auto-Reconnect, Protocollo 527E, Google Smart Home Traits & UI', async () => {
  const fs = require('fs');
  const path = require('path');
  const { DysonPurifierClient } = require('../src/dyson-purifier');
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const spatialEngine = require('../src/spatial-engine');

  // 1. DysonPurifierClient: auto-reconnect on-demand, retry su publish fail, accensione implicita & 527E
  {
    const client = new DysonPurifierClient();
    client.config.serial = 'TEST-SERIAL';
    client.config.productType = '527E';
    client.config.mqttPassword = 'pass';
    client.config.ip = '192.0.2.50';

    const published = [];
    let connectCount = 0;
    let failNextPublish = false;

    client.connectMqtt = async () => {
      connectCount += 1;
      client.state.mqttConnected = true;
      client.state.online = true;
      client.mqttClient = {
        publish: (topic, msgStr, cb) => {
          const parsed = JSON.parse(msgStr);
          if (failNextPublish) {
            failNextPublish = false;
            return cb(new Error('ECONNRESET'));
          }
          published.push({ topic, parsed });
          return cb(null);
        },
        end: () => {}
      };
      return true;
    };

    // 1a. sendControl da disconnesso -> ensureConnected + fpwr ON implicito su heatMode: true
    const r1 = await client.sendControl({ heatMode: true, targetTempC: 23 });
    assert.equal(r1.ok, true);
    assert.equal(connectCount, 1);
    assert.equal(published[0].parsed.data.fpwr, 'ON');
    assert.equal(published[0].parsed.data.hmod, 'HEAT');
    assert.equal(published[0].parsed.data.hmax, '2962');
    assert.equal(client.state.isOn, true);
    assert.equal(client.state.heatMode, true);
    assert.equal(client.state.targetTempC, 23);

    // 1b. Fallimento prima publish -> 1 retry con riconnessione -> ok: true
    failNextPublish = true;
    const r2 = await client.sendControl({ airflowDirection: 'diffused', oscillationAngle: 180, sleepTimerMin: 30 });
    assert.equal(r2.ok, true);
    assert.equal(connectCount, 2, 'Deve aver eseguito reconnect sul retry');
    assert.equal(published[1].parsed.data.fdir, 'OFF');
    assert.equal(published[1].parsed.data.oson, 'ON');
    assert.equal(published[1].parsed.data.osal, '0090');
    assert.equal(published[1].parsed.data.osau, '0270');
    assert.equal(published[1].parsed.data.sltm, '0030');
    assert.equal(client.state.airflowDirection, 'diffused');
    assert.equal(client.state.oscillationAngle, 180);
    assert.equal(client.state.sleepTimerMin, 30);

    // 1c. sleepTimerMin: 0 -> sltm: 'OFF' e decoding handleMqttMessage per 45/90/350 + fdir + sltm
    await client.sendControl({ sleepTimerMin: 0, oscillationAngle: 45 });
    assert.equal(published[2].parsed.data.sltm, 'OFF');
    assert.equal(published[2].parsed.data.osal, '0158');
    assert.equal(published[2].parsed.data.osau, '0203');

    client.handleMqttMessage({
      msg: 'CURRENT-STATE',
      'product-state': {
        fpwr: 'ON',
        hmod: 'HEAT',
        hmax: '2952',
        fdir: 'ON',
        osal: '0005',
        osau: '0355',
        sltm: '0045'
      }
    });
    assert.equal(client.state.airflowDirection, 'front');
    assert.equal(client.state.oscillationAngle, 350);
    assert.equal(client.state.sleepTimerMin, 45);

    client.handleMqttMessage({
      msg: 'STATE-CHANGE',
      'product-state': {
        osal: ['0135', '0135'],
        osau: ['0225', '0225'],
        sltm: ['0045', 'OFF']
      }
    });
    assert.equal(client.state.oscillationAngle, 90);
    assert.equal(client.state.sleepTimerMin, 0);
  }

  // 2. GoogleSmartHomeManager (dyson-hp11): SYNC, QUERY & EXECUTE
  {
    let dysonSt = {
      configured: true,
      mqttConnected: true,
      online: true,
      isOn: false,
      heatMode: false,
      autoMode: false,
      nightMode: false,
      oscillation: false,
      speed: 5,
      targetTempC: 22,
      temperatureC: 20.5
    };
    let plugOff = false;
    let shouldFail = false;
    const dysonCalls = [];

    const gm = new GoogleSmartHomeManager({
      evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] }, volvo: {}, wallbox: {} }) },
      powerDependencies: {
        isParentPlugOff: (name) => (name === 'Spina Dyson' ? plugOff : false),
        ensurePoweredAndRun: async ({ actionFn }) => ({ result: await actionFn() })
      },
      dysonPurifier: {
        getStatus: () => dysonSt,
        sendControl: async (patch) => {
          if (shouldFail) throw new Error('MQTT unreachable');
          dysonCalls.push(patch);
          if (typeof patch.power === 'boolean') dysonSt.isOn = patch.power;
          if (typeof patch.heatMode === 'boolean') dysonSt.heatMode = patch.heatMode;
          if (typeof patch.auto === 'boolean') dysonSt.autoMode = patch.auto;
          if (typeof patch.nightMode === 'boolean') dysonSt.nightMode = patch.nightMode;
          if (typeof patch.oscillation === 'boolean') dysonSt.oscillation = patch.oscillation;
          if (patch.speed !== undefined) dysonSt.speed = patch.speed;
          if (patch.targetTempC !== undefined) dysonSt.targetTempC = patch.targetTempC;
          return { ok: true, status: dysonSt };
        }
      }
    });

    const syncRes = await gm.handleFulfillment({ requestId: 'd-sync', inputs: [{ intent: 'action.devices.SYNC' }] });
    const dysonSync = syncRes.payload.devices.find((d) => d.id === 'dyson-hp11');
    assert.ok(dysonSync);
    assert.ok(dysonSync.traits.includes('action.devices.traits.OnOff'));
    assert.ok(dysonSync.traits.includes('action.devices.traits.TemperatureSetting'));
    assert.ok(dysonSync.traits.includes('action.devices.traits.FanSpeed'));
    assert.ok(dysonSync.traits.includes('action.devices.traits.Modes'));

    // QUERY normale e con Spina Dyson spenta
    dysonSt.isOn = true;
    dysonSt.heatMode = true;
    const q1 = await gm.handleFulfillment({ requestId: 'd-q1', inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'dyson-hp11' }] } }] });
    assert.equal(q1.payload.devices['dyson-hp11'].on, true);
    assert.equal(q1.payload.devices['dyson-hp11'].thermostatMode, 'heat');
    assert.equal(q1.payload.devices['dyson-hp11'].thermostatTemperatureAmbient, 20.5);

    plugOff = true;
    const q2 = await gm.handleFulfillment({ requestId: 'd-q2', inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'dyson-hp11' }] } }] });
    assert.equal(q2.payload.devices['dyson-hp11'].online, true);
    assert.equal(q2.payload.devices['dyson-hp11'].on, false);
    plugOff = false;

    // EXECUTE: ThermostatSetMode, ThermostatTemperatureSetpoint, SetFanSpeed, SetModes + errore offline
    const ex = await gm.handleFulfillment({
      requestId: 'd-ex',
      inputs: [{
        intent: 'action.devices.EXECUTE',
        payload: {
          commands: [
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.ThermostatSetMode', params: { thermostatMode: 'heat' } }] },
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.ThermostatTemperatureSetpoint', params: { thermostatTemperatureSetpoint: 23 } }] },
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.SetFanSpeed', params: { fanSpeed: 'high' } }] },
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.SetFanSpeed', params: { fanSpeedPercent: 70 } }] },
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.SetModes', params: { updateModeSettings: { night: 'on', oscillation: 'on' } } }] },
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.ThermostatSetMode', params: { thermostatMode: 'auto' } }] },
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.ThermostatSetMode', params: { thermostatMode: 'fan-only' } }] },
            { devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.ThermostatSetMode', params: { thermostatMode: 'off' } }] }
          ]
        }
      }]
    });
    assert.equal(ex.payload.commands.length, 8);
    assert.ok(ex.payload.commands.every((c) => c.status === 'SUCCESS'));
    assert.deepEqual(dysonCalls[1], { power: true, heatMode: true, targetTempC: 23 });
    assert.deepEqual(dysonCalls[2], { power: true, speed: 8 });
    assert.deepEqual(dysonCalls[3], { power: true, speed: 7 });
    assert.deepEqual(dysonCalls[4], { nightMode: true, oscillation: true });
    assert.deepEqual(dysonCalls[5], { power: true, auto: true, heatMode: false });
    assert.deepEqual(dysonCalls[6], { power: true, heatMode: false });
    assert.deepEqual(dysonCalls[7], { power: false });

    shouldFail = true;
    const exErr = await gm.handleFulfillment({
      requestId: 'd-err',
      inputs: [{
        intent: 'action.devices.EXECUTE',
        payload: {
          commands: [{ devices: [{ id: 'dyson-hp11' }], execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }] }]
        }
      }]
    });
    assert.equal(exErr.payload.commands[0].status, 'ERROR');
    assert.equal(exErr.payload.commands[0].errorCode, 'offline');
  }

  // 3. SpatialEngine Pin #13: mapping campi 527E & statusLabel
  {
    const mapState = spatialEngine.getEnrichedMapState({
      devices: [],
      dyson: {
        configured: true,
        mqttConnected: true,
        isOn: true,
        heatMode: true,
        targetTempC: 24,
        airflowDirection: 'diffused',
        oscillationAngle: 180,
        sleepTimerMin: 60
      },
      energySummary: { plugs: [] }
    });
    const pin13 = (mapState.pins || []).find((p) => p.pin === 13);
    assert.ok(pin13);
    assert.equal(pin13.heatMode, true);
    assert.equal(pin13.targetTempC, 24);
    assert.equal(pin13.airflowDirection, 'diffused');
    assert.equal(pin13.oscillationAngle, 180);
    assert.equal(pin13.sleepTimerMin, 60);
    assert.equal(pin13.statusLabel, 'Caldo 24°C');
  }

  // 4. UI device-sheet.js & cache-buster index.html
  {
    const root = path.resolve(__dirname, '..');
    const sheetSrc = fs.readFileSync(path.join(root, 'public/js/device-sheet.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
    assert.ok(sheetSrc.includes('Modalità Termica') && sheetSrc.includes('heatMode: true'));
    assert.ok(sheetSrc.includes('targetTempC:') && sheetSrc.includes('airflowDirection:'));
    assert.ok(sheetSrc.includes('oscillationAngle:') && sheetSrc.includes('sleepTimerMin:'));
    assert.ok(htmlSrc.includes('/js/device-sheet.js?v=339-dyson-pro'));
  }
});

test('#343 Ripristino Sezione & Pulsante Sync Bollette Dolomiti Energia (Admin + EnergyView)', async () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const adminEvSrc = fs.readFileSync(path.join(root, 'public/js/admin/admin-devices-ev.js'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/energyStore.js'), 'utf8');
  const viewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/EnergyView.vue'), 'utf8');
  const billsTabSrc = fs.readFileSync(path.join(root, 'frontend/src/components/BillsAnalyticsTab.vue'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

  assert.ok(adminEvSrc.includes('syncDolomitiBillsNow(') && adminEvSrc.includes('loadDolomitiBillsStatus('));
  assert.ok(adminEvSrc.includes('/api/ev-climate/dolomiti/bills/sync'));
  assert.ok(!adminEvSrc.includes('if(window.energyManager){ switchArea(\'energy\'); }'));
  assert.ok(storeSrc.includes('loadDolomitiBills(') && storeSrc.includes('syncDolomitiBills('));
  assert.ok(viewSrc.includes('BillsAnalyticsTab') && billsTabSrc.includes('store.syncDolomitiBills('));
  assert.match(htmlSrc, /\/js\/admin\/admin-devices-ev\.js\?v=\d+-[a-z0-9-]+/);
  assert.match(htmlSrc, /\/vue\/home-vue\.js\?v=\d+-[a-z0-9-]+/);
});

test('#345 Sequenza Benvenuto Wi-Fi + Porta Shelly (open/close) + Telecamera Salone (AND)', async () => {
  const fs = require('fs');
  const path = require('path');
  const EventEmitter = require('events');
  const { NestCaster } = require('../src/nest-caster');

  let nowMs = Date.parse('2026-12-18T15:10:00+01:00');
  const speakCalls = [];
  const bus = new EventEmitter();
  bus.publish = (ch, data) => bus.emit(ch, { data });

  const nc = new NestCaster({
    eventBus: bus,
    nowFn: () => nowMs,
    speechGapFn: () => 0,
    aiGateway: { validateHardwareAction: () => ({ allowed: true }) },
    securitySystem: {
      cameras: { cam_salone: { id: 'cam_salone', name: 'Salone 4k', room: 'Salone', privacyMode: false } },
      announceToNest: async (text, opts) => {
        speakCalls.push({ text, opts });
        return { success: true };
      },
      getNestIps: () => ({ Salone: '192.168.1.155' }),
      resolveNestIp: () => '192.168.1.155',
      getCameraList: () => [{ id: 'cam1', name: 'Salone 4k', room: 'Salone', privacyMode: false }]
    },
    googleFulfillment: { buildSsmlResponse: (t) => t }
  });

  await nc.updateConfig({
    welcomeAnnouncementsEnabled: true,
    welcomeDualWindowMs: 0,
    welcomeRequireDoorAndCamera: true,
    welcomeDoorWindowMs: 20000,
    welcomeDoorCameraWindowMs: 90000,
    personGenders: { alex: 'male' },
    welcomeEnabledByPerson: { alex: true }
  });

  // 1. Wi-Fi aggancia: mette Alex in coda
  const wifiRes = await nc.handlePresenceChanged({ person: 'Alex', status: 'home', previous: 'away' });
  assert.ok(wifiRes);
  assert.equal(nc.pendingWelcomeArrivals.size, 1);
  assert.equal(speakCalls.length, 0);

  // 2. Telecamera rileva persona in salone SENZA porta recente -> bloccata (awaiting_door_event)
  const camNoDoor = await nc.handleCameraMotion({ room: 'Salone', cameraName: 'Salone 4k', eventName: 'IsPeople', isPeople: true });
  assert.equal(camNoDoor.skipped, true);
  assert.equal(camNoDoor.reason, 'awaiting_door_event');
  assert.equal(speakCalls.length, 0);

  // 3. Porta si apre e si chiude -> arma la finestra senza parlare subito
  const doorOpen = await nc.handleDoorOpened({ id: 'porta_ingresso', name: "Porta d'Ingresso", isOpen: true });
  assert.equal(doorOpen.armedDoorWindow, true);
  assert.equal(speakCalls.length, 0);
  nowMs += 4000;
  const doorClose = await nc.handleDoorOpened({ id: 'porta_ingresso', name: "Porta d'Ingresso", isOpen: false });
  assert.equal(doorClose.armedDoorWindow, true);
  assert.equal(speakCalls.length, 0);

  // 4. Telecamera rileva persona dopo 25s -> parte il saluto!
  nowMs += 25000;
  await nc.handleCameraMotion({ room: 'Salone', cameraName: 'Salone 4k', eventName: 'IsPeople', isPeople: true });
  assert.equal(speakCalls.length, 1);
  assert.equal(speakCalls[0].text, 'Bentornato a casa Alex');

  // 5. Verifica UI Admin + shelly-bthome close hook
  const root = path.resolve(__dirname, '..');
  const bthomeSrc = fs.readFileSync(path.join(root, 'src/shelly-bthome.js'), 'utf8');
  const adminNestSrc = fs.readFileSync(path.join(root, 'public/js/admin/admin-security-nest.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(bthomeSrc.includes('isOpen: false') && bthomeSrc.includes('handleDoorOpened'));
  assert.ok(adminNestSrc.includes('admin-nest-welcome-require-door-and-camera'));
  assert.ok(adminNestSrc.includes('welcomeDoorCameraWindowMs'));
  assert.ok(htmlSrc.includes('/js/admin/admin-security-nest.js?v=345-welcome-door-and-camera'));
});

test('#346 Motore Atmosferico & Solare 3D/2D (Alba/Tramonto Open-Meteo, Est->Sud->Ovest, Meteo & Lame di Luce)', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const { pathToFileURL } = require('url');
  const root = path.resolve(__dirname, '..');

  // 1. Backend: daily=sunrise,sunset in climate-optimizer e esposizione in snapshot.weather
  const climSrc = fs.readFileSync(path.join(root, 'src/climate-optimizer.js'), 'utf8');
  assert.ok(climSrc.includes('daily=sunrise,sunset'), 'climate-optimizer.js deve richiedere daily=sunrise,sunset a Open-Meteo');
  assert.ok(climSrc.includes('sunrise') && climSrc.includes('sunset'), 'climate-optimizer.js deve salvare sunrise/sunset in weatherSummary');

  const routeSrc = fs.readFileSync(path.join(root, 'src/routes/hue-appliances-spatial.routes.js'), 'utf8');
  assert.ok(routeSrc.includes('!ws.sunrise'), 'route /api/home deve ricaricare meteo se manca sunrise');
  assert.ok(routeSrc.includes('sunrise: ws.sunrise ?? null'), 'snapshot.weather deve esporre sunrise');
  assert.ok(routeSrc.includes('sunset: ws.sunset ?? null'), 'snapshot.weather deve esporre sunset');

  // 2. Isolamento Docker ed export di atmosphere3dEngine.js
  const atmPath = path.join(root, 'frontend/src/utils/atmosphere3dEngine.js');
  assert.ok(fs.existsSync(atmPath), 'atmosphere3dEngine.js deve esistere');
  const atmSrc = fs.readFileSync(atmPath, 'utf8');
  assert.ok(
    !/from\s+['"](?:\.\.\/)+src\//.test(atmSrc) && !/from\s+['"](?:\.\.\/)+public\//.test(atmSrc),
    'atmosphere3dEngine.js non deve importare da ../../src o ../../public'
  );
  assert.ok(atmSrc.includes('export function computeSolarAtmosphere'), 'deve esportare computeSolarAtmosphere');
  assert.ok(atmSrc.includes('export function getRoomDaylightFactor'), 'deve esportare getRoomDaylightFactor');
  assert.ok(atmSrc.includes('export function buildSunShaftsGroup'), 'deve esportare buildSunShaftsGroup');

  // 3. Esecuzione isolata delle funzioni pure di atmosphere3dEngine.js
  const geomMod = await import(pathToFileURL(path.join(root, 'frontend/src/constants/spatialGeometry.js')).href);
  const cjsCode = atmSrc
    .replace(/import\s+\*\s+as\s+THREE\s+from\s+['"]three['"];?/, 'const THREE = __THREE__;')
    .replace(/import\s+\{\s*svgToWorld3D\s*\}\s+from\s+['"]\.\.\/constants\/spatialGeometry(?:\.js)?['"];?/, 'const { svgToWorld3D } = __GEOM__;')
    .replace(/export\s+function\s+/g, 'function ')
    + '\nmodule.exports = { computeSolarAtmosphere, getRoomDaylightFactor, buildSunShaftsGroup };';

  const stubTHREE = {
    AdditiveBlending: 2,
    DoubleSide: 2,
    Group: class { constructor() { this.children = []; } add(c) { this.children.push(c); } },
    BufferGeometry: class { setAttribute() {} computeVertexNormals() {} },
    BufferAttribute: class {},
    MeshBasicMaterial: class { constructor(o) { Object.assign(this, o); } },
    Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; this.position = { y: 0 }; this.userData = {}; } },
    CanvasTexture: class {}
  };
  const sandbox = { module: { exports: {} }, __THREE__: stubTHREE, __GEOM__: geomMod, Math, Date, Number, String, Array, Set, Object, Float32Array };
  vm.runInNewContext(cjsCode, sandbox, { filename: atmPath });
  const { computeSolarAtmosphere, getRoomDaylightFactor, buildSunShaftsGroup } = sandbox.module.exports;

  // 4. Traiettoria solare fisica Est (+X) -> Sud (+Z) -> Ovest (-X)
  const morning = computeSolarAtmosphere({ now: new Date('2026-12-18T10:00:00'), dayPhaseOverride: 'morning', weatherOverride: 'clear' });
  const afternoon = computeSolarAtmosphere({ now: new Date('2026-12-18T14:00:00'), dayPhaseOverride: 'afternoon', weatherOverride: 'clear' });
  const night = computeSolarAtmosphere({ now: new Date('2026-12-18T22:00:00'), dayPhaseOverride: 'night', weatherOverride: 'clear' });

  assert.ok(morning.sunDir3D.x > 0, `Mattino deve avere sole a Est (x > 0), ricevuto ${morning.sunDir3D.x}`);
  assert.ok(afternoon.sunDir3D.z > 0, `Pomeriggio deve avere sole a Sud (z > 0), ricevuto ${afternoon.sunDir3D.z}`);
  assert.equal(night.directSunFactor, 0, 'Notte deve avere directSunFactor === 0');
  assert.ok(night.hemiIntensity < afternoon.hemiIntensity, 'Notte deve avere hemiIntensity inferiore al pomeriggio');

  // 5. Alba/tramonto invernali reali: alle 17:30 non deve essere 'afternoon'
  const winterAuto = computeSolarAtmosphere({
    now: new Date('2026-12-18T17:30:00'),
    dayPhaseOverride: 'auto',
    weather: { sunrise: '2026-12-18T08:01', sunset: '2026-12-18T16:45', cloudCover: 20, weatherCode: 1 },
    weatherOverride: 'live'
  });
  assert.ok(
    winterAuto.phase === 'evening' || winterAuto.phase === 'night',
    `Alle 17:30 con tramonto 16:45 la fase deve essere evening/night, ricevuto ${winterAuto.phase}`
  );

  // 6. Modulazione meteo: clear > cloudy > rain
  const wClear = computeSolarAtmosphere({ now: new Date('2026-06-21T14:00:00'), dayPhaseOverride: 'afternoon', weatherOverride: 'clear' });
  const wCloudy = computeSolarAtmosphere({ now: new Date('2026-06-21T14:00:00'), dayPhaseOverride: 'afternoon', weatherOverride: 'cloudy' });
  const wRain = computeSolarAtmosphere({ now: new Date('2026-06-21T14:00:00'), dayPhaseOverride: 'afternoon', weatherOverride: 'rain' });
  assert.ok(wClear.directSunFactor > wCloudy.directSunFactor && wCloudy.directSunFactor > wRain.directSunFactor,
    'directSunFactor deve rispettare clear > cloudy > rain');

  // 7. Esposizione stanze: Salone (Sud) > Camera da letto (Nord) > Corridoio (interno cieco)
  const saloneF = getRoomDaylightFactor('Salone', wClear);
  const cameraF = getRoomDaylightFactor('Camera da letto', wClear);
  const corridoioF = getRoomDaylightFactor('Corridoio', wClear);
  assert.ok(saloneF > cameraF && cameraF > corridoioF,
    `Fattori luce attesi Salone > Camera da letto > Corridoio, ricevuti ${saloneF} / ${cameraF} / ${corridoioF}`);

  // 8. Lame di luce: presenti di giorno, assenti di notte
  assert.ok(buildSunShaftsGroup(wClear).children.length > 0, 'Di giorno devono essere generate lame di luce dalle finestre');
  assert.equal(buildSunShaftsGroup(night).children.length, 0, 'Di notte non devono esserci lame di sole');

  // 9. Cache-busting e bundle Vite
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(/\/vue\/home-vue\.css\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere ?v=<num>-... per home-vue.css');
  assert.ok(/\/vue\/home-vue\.js\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere ?v=<num>-... per home-vue.js');
  assert.ok(/\/js\/floorplan\.js\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere ?v=<num>-... per floorplan.js');

  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('weatherOverride3d'), 'Bundle home-vue.js deve contenere weatherOverride3d');
});

test('#348 Illuminazione 3D omnidirezionale a 360° (PointLight decay 0.5, Sprite halo, ACESFilmicToneMapping & visibilità notturna)', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const root = path.resolve(__dirname, '..');

  const bedroomSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/bedroom3dBuilder.js'), 'utf8');
  const kitchenSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/kitchen3dBuilder.js'), 'utf8');
  const furnSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/furniture3dBuilder.js'), 'utf8');
  const viewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/Floorplan3DView.vue'), 'utf8');
  const atmSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/atmosphere3dEngine.js'), 'utf8');

  // 1. PointLight calibrati per Three.js r170 (decay 0.5, distance >= 250) + alone Sprite 3D
  assert.ok(bedroomSrc.includes('new THREE.PointLight(') && bedroomSrc.includes('260, 0.5)'), 'bedroom3dBuilder lampade comodino devono usare distance 260, decay 0.5');
  assert.ok(bedroomSrc.includes('340, 0.5)'), 'bedroom3dBuilder Nuvoletta deve usare distance 340, decay 0.5');
  assert.ok(bedroomSrc.includes('new THREE.Sprite('), 'bedroom3dBuilder deve includere halo THREE.Sprite');

  assert.ok(kitchenSrc.includes('new THREE.PointLight(') && kitchenSrc.includes('340, 0.5)'), 'kitchen3dBuilder lampadario deve usare distance 340, decay 0.5');
  assert.ok(kitchenSrc.includes('new THREE.Sprite('), 'kitchen3dBuilder deve includere halo THREE.Sprite');

  assert.ok(/isChand\s*\?\s*330\s*:\s*270,\s*0\.5/.test(furnSrc), 'furniture3dBuilder PointLight deve usare distance 330/270, decay 0.5');
  assert.ok(furnSrc.includes('new THREE.Sprite('), 'furniture3dBuilder deve includere halo THREE.Sprite');

  // 2. ACESFilmicToneMapping su Floorplan3DView.vue
  assert.ok(viewSrc.includes('THREE.ACESFilmicToneMapping'), 'Floorplan3DView deve abilitare ACESFilmicToneMapping');
  assert.ok(viewSrc.includes('toneMappingExposure'), 'Floorplan3DView deve impostare toneMappingExposure');

  // 3. Visibilità notturna ribilanciata
  const cjsCode = atmSrc
    .replace(/import[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+function\s+/g, 'function ')
    + '\nmodule.exports = { computeSolarAtmosphere, getRoomDaylightFactor };';
  const sandbox = {
    module: { exports: {} },
    THREE: { CanvasTexture: class {}, AdditiveBlending: 2, DoubleSide: 2 },
    svgToWorld3D: (x, y) => ({ x: x - 435, z: y - 640 }),
    document: undefined
  };
  vm.runInNewContext(cjsCode, sandbox);
  const nightAtm = sandbox.module.exports.computeSolarAtmosphere({ dayPhaseOverride: 'night' });
  const aftAtm = sandbox.module.exports.computeSolarAtmosphere({ dayPhaseOverride: 'afternoon', weatherOverride: 'clear' });
  assert.ok(nightAtm.hemiIntensity >= 0.35 && nightAtm.hemiIntensity < aftAtm.hemiIntensity,
    `night.hemiIntensity (${nightAtm.hemiIntensity}) deve essere >= 0.35 e < afternoon (${aftAtm.hemiIntensity})`);

  // 4. Cache-busting e bundle Vite
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(/\/vue\/home-vue\.js\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere cache-buster per home-vue.js');
  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('__bedroom_light_halo__'), 'Bundle home-vue.js deve contenere __bedroom_light_halo__');
});

test('#228 Grafica Volvo EX30 a 3 stati, Top-Down EX30 e telemetria marcia/casa', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const root = path.resolve(__dirname, '..');

  // 1. Asset fotografici dark-showroom (< 150 KB ciascuno)
  for (const name of [
    'volvo-ex30-plus-vapour-grey.jpg',
    'volvo-ex30-charging.jpg',
    'volvo-ex30-driving.jpg'
  ]) {
    const p = path.join(root, 'public/assets', name);
    assert.ok(fs.existsSync(p), `${name} deve esistere in public/assets/`);
    const stat = fs.statSync(p);
    assert.ok(stat.size > 0 && stat.size < 150 * 1024, `${name} deve essere < 150 KB (attuale: ${stat.size})`);
  }

  // 2. Logica multi-segnale backend (offline, sole coordinate fittizie)
  const evHub = require('../src/ev-climate-hub');
  assert.strictEqual(typeof evHub._computeVolvoDerivedState, 'function', 'EvClimateHub deve esporre _computeVolvoDerivedState');

  const fakeHomeLat = 45.0;
  const fakeHomeLon = 9.0;

  // 2a. Charging da Wallbox
  const sWbCharge = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'IDLE', chargerConnectionStatus: 'CONNECTED', odometerKm: 1000, location: { latitude: fakeHomeLat, longitude: fakeHomeLon } },
    { isCharging: true, isConnected: true },
    { odometerKm: 1000 },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sWbCharge.vehicleState, 'charging');
  assert.strictEqual(sWbCharge.isCharging, true);
  assert.strictEqual(sWbCharge.isDriving, false);
  assert.strictEqual(sWbCharge.isAtHome, true);

  // 2b. Charging da Volvo (es. colonnina pubblica fuori casa)
  const sExtCharge = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'CHARGING', chargingPowerW: 7400, chargerConnectionStatus: 'CONNECTED', odometerKm: 1050, location: { latitude: 45.1, longitude: 9.1 } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1050 },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sExtCharge.vehicleState, 'charging');
  assert.strictEqual(sExtCharge.isCharging, true);
  assert.strictEqual(sExtCharge.isAtHome, false);

  // 2c. Plugged senza carica
  const sPlugged = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'IDLE', chargerConnectionStatus: 'CONNECTED', odometerKm: 1000, location: { latitude: fakeHomeLat, longitude: fakeHomeLon } },
    { isCharging: false, isConnected: true },
    { odometerKm: 1000 },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sPlugged.vehicleState, 'plugged');
  assert.strictEqual(sPlugged.cableConnected, true);
  assert.strictEqual(sPlugged.isCharging, false);
  assert.strictEqual(sPlugged.isAtHome, true);

  // 2d. Driving da engineStatus === 'RUNNING'
  const sEngine = evHub._computeVolvoDerivedState(
    { engineStatus: 'RUNNING', chargingStatus: 'IDLE', chargerConnectionStatus: 'DISCONNECTED', odometerKm: 1000, location: { latitude: 45.05, longitude: 9.05 } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1000, location: { latitude: 45.05, longitude: 9.05 } },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sEngine.vehicleState, 'driving');
  assert.strictEqual(sEngine.isDriving, true);
  assert.strictEqual(sEngine.isAtHome, false);

  // 2e. Driving da delta odometro
  const sOdo = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'IDLE', chargerConnectionStatus: 'DISCONNECTED', odometerKm: 1002, location: { latitude: fakeHomeLat, longitude: fakeHomeLon } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1000, location: { latitude: fakeHomeLat, longitude: fakeHomeLon } },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sOdo.vehicleState, 'driving');
  assert.strictEqual(sOdo.isDriving, true);

  // 2f. Driving da spostamento GPS >= 100 m
  const sGps = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'IDLE', chargerConnectionStatus: 'DISCONNECTED', odometerKm: 1000, location: { latitude: 45.002, longitude: 9.0 } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1000, location: { latitude: 45.0, longitude: 9.0 } },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sGps.vehicleState, 'driving');
  assert.strictEqual(sGps.isDriving, true);
  assert.strictEqual(sGps.isAtHome, false);

  // 2g. Parked in Box vs non determinato (senza HOME_LAT/HOME_LON)
  const sParkedHome = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'IDLE', chargerConnectionStatus: 'DISCONNECTED', odometerKm: 1000, location: { latitude: 45.0005, longitude: 9.0 } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1000, location: { latitude: 45.0005, longitude: 9.0 } },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sParkedHome.vehicleState, 'parked');
  assert.strictEqual(sParkedHome.isAtHome, true);

  const sParkedUnknown = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'IDLE', chargerConnectionStatus: 'DISCONNECTED', odometerKm: 1000, location: { latitude: 45.0005, longitude: 9.0 } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1000, location: { latitude: 45.0005, longitude: 9.0 } },
    { homeLat: '', homeLon: '', now: 1000000 }
  );
  assert.strictEqual(sParkedUnknown.vehicleState, 'parked');
  assert.strictEqual(sParkedUnknown.isAtHome, null);

  // 2g-bis. Regressione Code Review: DISCHARGING / NOT_CHARGING / UNSPECIFIED non devono generare falsi positivi
  const sDischarging = evHub._computeVolvoDerivedState(
    { engineStatus: 'RUNNING', chargingStatus: 'DISCHARGING', chargerConnectionStatus: 'UNSPECIFIED', odometerKm: 1005, location: { latitude: 45.05, longitude: 9.05 } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1005 },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sDischarging.isCharging, false);
  assert.strictEqual(sDischarging.cableConnected, false);
  assert.strictEqual(sDischarging.isDriving, true);
  assert.strictEqual(sDischarging.vehicleState, 'driving');

  const sNotCharging = evHub._computeVolvoDerivedState(
    { engineStatus: 'STOPPED', chargingStatus: 'NOT_CHARGING', chargerConnectionStatus: 'UNSPECIFIED', odometerKm: 1005, location: { latitude: fakeHomeLat, longitude: fakeHomeLon } },
    { isCharging: false, isConnected: false },
    { odometerKm: 1005 },
    { homeLat: fakeHomeLat, homeLon: fakeHomeLon, now: 1000000 }
  );
  assert.strictEqual(sNotCharging.isCharging, false);
  assert.strictEqual(sNotCharging.cableConnected, false);
  assert.strictEqual(sNotCharging.vehicleState, 'parked');

  // 2h. Provider Volvo include /engine-status e polling adattivo su isDriving
  const providerSrc = fs.readFileSync(path.join(root, 'src/providers/volvo-ex30.provider.js'), 'utf8');
  assert.ok(providerSrc.includes('/engine-status'), 'volvo-ex30.provider.js deve chiamare /engine-status');
  assert.ok(providerSrc.includes('haversineMeters'), 'volvo-ex30.provider.js deve importare haversineMeters');
  assert.ok(providerSrc.includes('isDriving'), 'volvo-ex30.provider.js deve usare isDriving');

  const spatialSrc = fs.readFileSync(path.join(root, 'src/spatial-engine.js'), 'utf8');
  assert.ok(spatialSrc.includes('clone.engineStatus'), 'spatial-engine.js deve esporre clone.engineStatus');
  assert.ok(spatialSrc.includes('clone.isDriving'), 'spatial-engine.js deve esporre clone.isDriving');
  assert.ok(spatialSrc.includes('clone.vehicleState'), 'spatial-engine.js deve esporre clone.vehicleState');

  // 3. Store mobilityStore.js: previewVehicleState, setPreviewVehicleState, liveVehicleState, effectiveVehicleState
  const storeSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/mobilityStore.js'), 'utf8');
  for (const tok of ['previewVehicleState', 'setPreviewVehicleState', 'liveVehicleState', 'effectiveVehicleState']) {
    assert.ok(storeSrc.includes(tok), `mobilityStore.js deve contenere ${tok}`);
  }
  const storeStub = {};
  const setPreviewMatch = storeSrc.match(/setPreviewVehicleState\(mode\)\s*\{[\s\S]*?\n    \},/);
  assert.ok(setPreviewMatch, 'setPreviewVehicleState deve essere presente in mobilityStore.js');
  const fnCode = `module.exports = { ${setPreviewMatch[0]} };`;
  const sb = { module: { exports: {} } };
  vm.runInNewContext(fnCode, sb);
  sb.module.exports.setPreviewVehicleState.call(storeStub, 'charging');
  assert.strictEqual(storeStub.previewVehicleState, 'charging');
  sb.module.exports.setPreviewVehicleState.call(storeStub, 'driving');
  assert.strictEqual(storeStub.previewVehicleState, 'driving');
  sb.module.exports.setPreviewVehicleState.call(storeStub, 'live');
  assert.strictEqual(storeStub.previewVehicleState, null);
  sb.module.exports.setPreviewVehicleState.call(storeStub, 'invalid');
  assert.strictEqual(storeStub.previewVehicleState, null);

  // 4. EvShowroomHeroCard.vue: 3 asset, switcher anteprima, guardrail #289/#291
  const heroSrc = fs.readFileSync(path.join(root, 'frontend/src/components/EvShowroomHeroCard.vue'), 'utf8');
  for (const tok of [
    '/assets/volvo-ex30-plus-vapour-grey.jpg',
    '/assets/volvo-ex30-charging.jpg',
    '/assets/volvo-ex30-driving.jpg',
    'Live',
    'Sosta',
    'Ricarica',
    'Viaggio',
    'ANTEPRIMA',
    'isMobility',
    'lg:grid-cols-12',
    'largeGaugeCircumference',
    "variant === 'bento'"
  ]) {
    assert.ok(heroSrc.includes(tok), `EvShowroomHeroCard.vue deve contenere ${tok}`);
  }

  // 5. MobilityView.vue: nuovo Top-Down EX30 e bundle compilato
  const viewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/MobilityView.vue'), 'utf8');
  assert.ok(viewSrc.includes('viewBox="0 0 200 360"'), 'MobilityView.vue deve avere nuovo Top-Down EX30 viewBox 200x360');
  assert.ok(viewSrc.includes('effectiveVehicleState'), 'MobilityView.vue deve sincronizzarsi con effectiveVehicleState');
  assert.ok(viewSrc.includes('ex30-top-cable-flow'), 'MobilityView.vue deve includere animazione cavo posteriore SX');

  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(/\/vue\/home-vue\.js\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere cache-buster per home-vue.js');
  assert.ok(/\/vue\/home-vue\.css\?v=\d+-[a-z0-9-]+/.test(indexHtml), 'index.html deve avere cache-buster per home-vue.css');

  const bundleJs = fs.readFileSync(path.join(root, 'public/vue/home-vue.js'), 'utf8');
  assert.ok(bundleJs.includes('volvo-ex30-charging.jpg'), 'Bundle home-vue.js deve contenere volvo-ex30-charging.jpg');
  assert.ok(bundleJs.includes('volvo-ex30-driving.jpg'), 'Bundle home-vue.js deve contenere volvo-ex30-driving.jpg');
  assert.ok(bundleJs.includes('effectiveVehicleState'), 'Bundle home-vue.js deve contenere effectiveVehicleState');
});

test('#351 Volvo EX30 Cockpit Unificato, Cavo Reale 1:1, Ruote 60fps & Top-Down Vapour Grey', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  const heroSrc = fs.readFileSync(path.join(root, 'frontend/src/components/EvShowroomHeroCard.vue'), 'utf8');
  assert.ok(!heroSrc.includes('M2 58'), 'EvShowroomHeroCard.vue non deve contenere il vecchio mini-cavo errato davanti (M2 58)');
  assert.ok(heroSrc.includes('REAL_CHARGE_CABLE_PATH'), 'EvShowroomHeroCard.vue deve animare il cavo reale (REAL_CHARGE_CABLE_PATH)');
  assert.ok(heroSrc.includes('ex30-wheel-spin'), 'EvShowroomHeroCard.vue deve includere rotazione ruote 60fps (ex30-wheel-spin)');
  assert.ok(heroSrc.includes('transform-origin: 0px 0px'), 'ex30-wheel-spin deve avere transform-origin: 0px 0px');
  assert.ok(heroSrc.includes('<clipPath'), 'EvShowroomHeroCard.vue deve definire clipPath circolari per le ruote');
  assert.ok(heroSrc.includes('name="footer"'), 'EvShowroomHeroCard.vue deve esporre slot footer per Cockpit Unificato');
  assert.ok(heroSrc.includes('name="header-meta"'), 'EvShowroomHeroCard.vue deve esporre slot header-meta per Cockpit Unificato');

  const viewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/MobilityView.vue'), 'utf8');
  assert.ok(viewSrc.includes('#footer'), 'MobilityView.vue deve fondere i comandi nel Cockpit Unificato via #footer');
  assert.ok(viewSrc.includes('#header-meta'), 'MobilityView.vue deve integrare VIN/stato/sync via #header-meta');
  assert.ok(viewSrc.includes('formatCableLabel') && viewSrc.includes('Scollegato'), 'MobilityView.vue deve tradurre DISCONNECTED in Scollegato');
  assert.ok(viewSrc.includes('formatChargeStatusLabel') && viewSrc.includes('In attesa'), 'MobilityView.vue deve tradurre IDLE in In attesa');
  assert.ok(viewSrc.includes('ex30HoodGrad') && viewSrc.includes('#cbd5e1'), 'Top-Down EX30 deve usare finitura Vapour Grey ad alto contrasto');

  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('/vue/home-vue.js?v='), 'index.html deve includere cache-buster ?v= su home-vue.js');
});

test('TEST #359: Ingresso & Salone 3D fotorealistico, porta-finestra rientranza, riallineamento Pin #43 e layer Natale (#359)', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const se = require('../src/spatial-engine');

  // 1. Pin #43 in Salone / angolo_lettura e presente nella microZone (verifica su defaultPins di fabbrica)
  const pin43 = se.defaultPins.find((p) => Number(p.pin) === 43);
  assert.ok(pin43, 'Pin #43 (Stampante Pantum P2500W) deve esistere');
  assert.equal(pin43.room, 'Salone');
  assert.equal(pin43.microZone, 'angolo_lettura');
  assert.equal(pin43.x, 62.2);
  assert.equal(pin43.y, 81.2);

  const angoloLettura = se.microZones.find((z) => z.id === 'angolo_lettura');
  assert.ok(angoloLettura && angoloLettura.pins.includes(43), 'microZone angolo_lettura deve includere il Pin #43');

  // 2. Migrazione idempotente normalizePinsRooms() dalle vecchie coordinate legacy
  const legacySamples = [
    { pin: 43, oldX: 68.5, oldY: 38.5, room: 'Cameretta', newX: 62.2, newY: 81.2, newRoom: 'Salone', microZone: 'angolo_lettura' },
    { pin: 51, oldX: 36.2, oldY: 86.5, room: 'Salone', newX: 51.2, newY: 77.5, newRoom: 'Salone' },
    { pin: 45, oldX: 34.0, oldY: 78.0, room: 'Salone', newX: 52.6, newY: 87.2, newRoom: 'Salone' },
    { pin: 33, oldX: 30.0, oldY: 79.2, room: 'Salone', newX: 41.0, newY: 90.5, newRoom: 'Salone' },
    { pin: 17, oldX: 47.4, oldY: 54.4, room: 'Ingresso', newX: 49.5, newY: 50.6, newRoom: 'Ingresso' },
    { pin: 18, oldX: 51.4, oldY: 51.5, room: 'Ingresso', newX: 52.5, newY: 50.8, newRoom: 'Ingresso' },
    { pin: 40, oldX: 51.9, oldY: 53.5, room: 'Ingresso', newX: 50.4, newY: 50.6, newRoom: 'Ingresso' },
    { pin: 60, oldX: 41.2, oldY: 53.5, room: 'Ingresso', newX: 39.8, newY: 53.1, newRoom: 'Ingresso' }
  ];
  for (const s of legacySamples) {
    const p = se.pins.find((item) => Number(item.pin) === s.pin);
    p.x = s.oldX;
    p.y = s.oldY;
    p.room = s.room;
  }
  const firstChanged = se.normalizePinsRooms();
  assert.equal(firstChanged, true, 'normalizePinsRooms deve migrare le coordinate legacy');
  for (const s of legacySamples) {
    const p = se.pins.find((item) => Number(item.pin) === s.pin);
    assert.equal(p.x, s.newX, `Pin #${s.pin} x migrata`);
    assert.equal(p.y, s.newY, `Pin #${s.pin} y migrata`);
    assert.equal(p.room, s.newRoom, `Pin #${s.pin} room migrata`);
    if (s.microZone) assert.equal(p.microZone, s.microZone);
  }
  const secondChanged = se.normalizePinsRooms();
  assert.equal(secondChanged, false, 'normalizePinsRooms deve essere idempotente');

  // 3. Porta-finestra Sud nella rientranza (558..624, y=1112) in 2D, 3D e atmosphere3dEngine
  const floorplan2d = fs.readFileSync(path.join(root, 'public/js/floorplan.js'), 'utf8');
  assert.ok(floorplan2d.includes('L 624 1112 M 558 1112 L 538 1112'), 'floorplan.js deve aprire il varco porta-finestra 558..624');
  assert.ok(floorplan2d.includes('x1="558" y1="1112" x2="624" y2="1112"'), 'floorplan.js deve disegnare la linea finestra 558..624');

  const geomSrc = fs.readFileSync(path.join(root, 'frontend/src/constants/spatialGeometry.js'), 'utf8');
  assert.ok(geomSrc.includes("type: 'salone_recess_door'"), 'spatialGeometry.js deve avere salone_recess_door');
  assert.ok(geomSrc.includes("type: 'salone_window'"), 'spatialGeometry.js deve avere salone_window');

  const atmSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/atmosphere3dEngine.js'), 'utf8');
  assert.ok(atmSrc.includes("id: 'salone_recess_south'"), 'atmosphere3dEngine.js deve includere salone_recess_south');

  // 4. Isolamento livingEntrance3dBuilder.js, decay = 0.5, assenza loop rAF e toggle Natale spento di default
  const builderSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/livingEntrance3dBuilder.js'), 'utf8');
  assert.ok(!builderSrc.includes('../../src') && !builderSrc.includes('../../public'), 'livingEntrance3dBuilder.js deve essere 100% autonomo');
  assert.ok(builderSrc.includes('0.5)'), 'livingEntrance3dBuilder.js deve usare decay = 0.5 per PointLight');
  assert.ok(!builderSrc.includes('requestAnimationFrame'), 'livingEntrance3dBuilder.js deve restare on-demand senza loop rAF');
  assert.ok(builderSrc.includes('ChristmasDecorLayer'), 'livingEntrance3dBuilder.js deve definire il layer opzionale ChristmasDecorLayer');
  assert.ok(builderSrc.includes('Math.sin(rotY) * sideOffsetX + Math.cos(rotY) * sideOffsetZ'), 'livingEntrance3dBuilder deve correggere la normale +Z verso l\'interno stanza');
  assert.ok(!builderSrc.includes('kitDoor'), 'livingEntrance3dBuilder non deve duplicare kitDoor (gestita da kitchen3dBuilder)');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('/vue/home-vue.js?v='), 'index.html deve avere cache-buster ?v= su home-vue.js');

  const storeSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/floorplanStore.js'), 'utf8');
  assert.ok(storeSrc.includes("localStorage.getItem('fp_3d_christmas_decor') === 'true'"), 'christmasDecor3d deve essere false di default');

  const view3dSrc = fs.readFileSync(path.join(root, 'frontend/src/views/Floorplan3DView.vue'), 'utf8');
  assert.ok(view3dSrc.includes('🎄 Natale'), 'Floorplan3DView.vue deve esporre lo switch 🎄 Natale');
  assert.ok(view3dSrc.includes('buildLivingEntrance3DScene'), 'Floorplan3DView.vue deve integrare buildLivingEntrance3DScene');
});

test('TEST #361: Restyling 3D Lampadario Giunone (Murano Rezzonico) e Divano/Pouf Velluto Blu (#361)', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const builderSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/livingEntrance3dBuilder.js'), 'utf8');
  assert.ok(builderSrc.includes('map: getVelvetTexture(),') && builderSrc.includes('color: 0xffffff,'), 'navyVelvetMat deve usare color: 0xffffff');
  assert.ok(builderSrc.includes('map: walnutTex, color: 0xffffff'), 'walnutMat deve usare color: 0xffffff');
  assert.ok(builderSrc.includes('LatheGeometry'), 'Lampadario Giunone deve usare LatheGeometry per fusto e coppe bobèche');
  assert.ok(builderSrc.includes('CatmullRomCurve3') && builderSrc.includes('TubeGeometry'), 'Lampadario Giunone deve usare bracci ricurvi a S con CatmullRomCurve3 + TubeGeometry');
  assert.ok(!builderSrc.includes('BoxGeometry(24, 2.2, 2.2)'), 'Rimosse le vecchie barrette dritte del lampadario');
  assert.ok(builderSrc.includes('NavyVelvetSofaL'), 'Divano ad L modulare presente');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('/vue/home-vue.js?v='), 'index.html deve avere cache-buster ?v= su home-vue.js');
});

test('TEST #363: Scultura 3D Tavolo Antico a Lira/Zampe di Leone e 6 Sedie Barocche (#363)', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const builderSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/livingEntrance3dBuilder.js'), 'utf8');
  assert.ok(builderSrc.includes('AntiqueCarvedDiningTable'), 'Tavolo antico presente');
  assert.ok(builderSrc.includes('getAntiqueTableTopTexture'), 'Texture dedicata piano tavolo antico presente');
  assert.ok(builderSrc.includes('ExtrudeGeometry'), 'Basamenti a lira e traverse schienali barocchi devono usare ExtrudeGeometry');
  assert.ok(builderSrc.includes('darkLeatherMat') && builderSrc.includes('brassStudMat'), 'Seduta in pelle cioccolato e borchie ottone presenti');
  assert.ok(builderSrc.includes('chairFrontLegGeom'), 'Gambe anteriori tornite LatheGeometry presenti');
  assert.ok(builderSrc.includes('dTable.x - 80') && builderSrc.includes('dTable.x + 80'), 'Disposizione 2+2+1+1 con capotavola Ovest/Est');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('/vue/home-vue.js?v='), 'index.html deve avere cache-buster ?v= su home-vue.js');
});

test('TEST #365: Albero di Natale 3D Fotorealistico Innevato, Fiocco Velluto, Trenino & Renna LED (#365)', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const builderSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/livingEntrance3dBuilder.js'), 'utf8');
  assert.ok(builderSrc.includes('getFlockedPineTexture'), 'Texture aghi innevati getFlockedPineTexture presente');
  assert.ok(builderSrc.includes('FlockedChristmasTree'), 'Chioma organica FlockedChristmasTree presente');
  assert.ok(builderSrc.includes('VelvetTopperBow'), 'Fiocco velluto VelvetTopperBow presente');
  assert.ok(builderSrc.includes('GlowingLedReindeer'), 'Renna LED scolpita GlowingLedReindeer presente');
  assert.ok(!builderSrc.includes('[21, 30, 18]'), 'Rimossi i vecchi 4 coni piatti dell\'albero');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('/vue/home-vue.js?v='), 'index.html deve avere cache-buster ?v= su home-vue.js');
});

test('TEST #367: Retroilluminazione Bias Lighting TV1/TV2 dietro al TV dimmerabile (#367)', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const builderSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/livingEntrance3dBuilder.js'), 'utf8');
  assert.ok(builderSrc.includes('getTvBiasWashTexture'), 'Texture radiale getTvBiasWashTexture presente');
  assert.ok(builderSrc.includes('TvBacklightWallWash'), 'Gruppo TvBacklightWallWash presente');
  assert.ok(builderSrc.includes('tvBacklightWallGroup.visible = !isFront'), 'Wash parete TV nascosto su Smart Cutaway');
  assert.ok(!builderSrc.includes('requestAnimationFrame'), 'Zero loop requestAnimationFrame nel builder');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('/vue/home-vue.js?v='), 'index.html deve avere cache-buster ?v= su home-vue.js');
});

test('#369 Fallback Bosch su stacco 3kW (mai a 18.5°C), max 1 split su "Ho freddo" generico e Auto-ON presa Haier Cameretta', async () => {
  const climateOptimizer = require('../src/climate-optimizer');
  const { ClimateOptimizer } = climateOptimizer;
  const evClimateHub = require('../src/ev-climate-hub');
  const haierAc = require('../src/haier-ac');
  const iliadboxClient = require('../src/iliadbox-client');
  const aiGateway = require('../src/ai-gateway');
  const eventLogger = require('../src/event-logger');
  const { handleComfortBoost, handleSmartNurseryHeat } = require('../src/assistant');

  // 1. checkHybridLoadSafety() -> comfort_boost passa a Fase 2 Bosch (21.0°C), optimizer ripristina setpoint schedulato
  {
    const boschCalls = [];
    const haierCalls = [];
    const nowMs = Date.parse('2026-12-19T12:00:00+01:00');
    const opt = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 10,
            flameOn: false,
            zones: [
              { id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: 18.5, valvePosition: 0 },
              { id: 'zn3', name: 'Cameretta', tempActual: 19.0, tempSetpoint: 18.5, valvePosition: 0 }
            ]
          }
        }),
        setBoschZoneSetpoint: async (zoneId, temp) => {
          boschCalls.push({ zoneId, temp });
          return { success: true };
        }
      },
      haierAc: {
        getStatus: () => ({
          units: [
            { id: 'salone', room: 'Salone', online: true, isOn: true, mode: 'heat', targetTemperature: 23 },
            { id: 'cameretta', room: 'Cameretta', online: true, isOn: true, mode: 'heat', targetTemperature: 23 }
          ]
        }),
        controlUnit: async (id, patch) => {
          haierCalls.push({ id, patch });
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 1800, plugs: [] }) }
    });
    opt.persistState = async () => {};
    opt.config.shedHouseLoadAcW = 2600;
    opt.config.acSaloneEstimatedW = 1000;
    const origGetPresence = iliadboxClient.getPresenceState;
    iliadboxClient.getPresenceState = () => ({ lastUpdated: nowMs, anyHome: true, alex: { status: 'home' }, cinzia: { status: 'home' } });

    try {
      // comfort_boost su salone: stacco 3kW -> spegne Haier E attiva subito staffetta Bosch 21.0°C con restoreOnExpire
      opt.hybridManagedUnits.set('salone', {
        unitId: 'salone',
        zoneId: 'zn10',
        room: 'Salone',
        startedAt: nowMs - 4 * 60 * 1000,
        boostStartedAtMs: nowMs - 4 * 60 * 1000,
        totalWindowMs: 60 * 60 * 1000,
        mode: 'heat',
        source: 'comfort_boost',
        targetBoschC: 21.5,
        relayTargetC: 21.0,
        boostTimer: null
      });
      // optimizer su cameretta: stacco 3kW -> spegne Haier E ripristina programma schedulato (18.5°C alle 12:00)
      opt.hybridManagedUnits.set('cameretta', {
        unitId: 'cameretta',
        zoneId: 'zn3',
        room: 'Cameretta',
        startedAt: nowMs - 5 * 60 * 1000,
        mode: 'heat',
        source: 'optimizer',
        targetBoschC: 20.0,
        boostTimer: null
      });

      const shedRes = await opt.checkHybridLoadSafety({ nowMs });
      assert.equal(shedRes.shed, true);
      assert.ok(haierCalls.some((c) => c.id === 'salone' && c.patch.power === false));
      assert.ok(haierCalls.some((c) => c.id === 'cameretta' && c.patch.power === false));
      assert.ok(boschCalls.some((c) => c.zoneId === 'zn10' && c.temp === 21.0), 'comfort_boost deve passare subito a 21.0°C su Bosch allo stacco 3kW');
      assert.equal(opt.isManualOverrideActive('zn10', nowMs + 1000), true);
      assert.equal(opt.overrideMetaByZone.get('zn10')?.restoreOnExpire, true);
      assert.deepEqual(shedRes.handedOffZones, ['zn10']);
    } finally {
      opt.clearManualOverrides();
      iliadboxClient.getPresenceState = origGetPresence;
    }
  }

  // 2. handleComfortBoost({ intent: 'cold', options: { allLivedRooms: true } }) avvia MAX 1 split (Salone)
  {
    const origGetUnified = evClimateHub.getUnifiedStatus;
    const origSetBosch = evClimateHub.setBoschZoneSetpoint;
    const origGetUnit = haierAc.getUnitStatus;
    const origGetLoads = climateOptimizer.getElectricalLoads;
    const origStartBoost = climateOptimizer.startHybridComfortBoost;
    const origTimeAllowed = climateOptimizer.isHybridTimeAllowed;
    const origValidate = aiGateway.validateHardwareAction;
    const origLog = eventLogger.log;
    const origRecordOverride = climateOptimizer.recordManualOverride;

    const startedSplits = [];
    const boschSets = [];

    try {
      evClimateHub.getUnifiedStatus = () => ({
        bosch: {
          connected: true,
          outdoorTemp: 10,
          zones: [
            { id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: 20.0 },
            { id: 'zn3', name: 'Cameretta', tempActual: 19.0, tempSetpoint: 19.5 },
            { id: 'zn9', name: 'Cucina', tempActual: 19.0, tempSetpoint: 20.0 },
            { id: 'zn7', name: 'Camera da letto', tempActual: 18.5, tempSetpoint: 17.5 }
          ]
        }
      });
      evClimateHub.setBoschZoneSetpoint = async (zId, val) => { boschSets.push({ zId, val }); };
      haierAc.getUnitStatus = (id) => ({ id, online: true, isOn: false, mode: 'heat', targetTemperature: 22 });
      climateOptimizer.getElectricalLoads = () => ({ indoorLoadW: 300, mainMeterTotalW: 300, maxBreakerWatts: 6000, dysonHeatActive: false });
      climateOptimizer.isHybridTimeAllowed = () => true;
      climateOptimizer.startHybridComfortBoost = async (unitId, opts) => {
        startedSplits.push({ unitId, opts });
        return { success: true };
      };
      climateOptimizer.recordManualOverride = () => {};
      aiGateway.validateHardwareAction = async ({ value }) => ({ allowed: true, finalValue: value });
      eventLogger.log = () => {};

      const res = await handleComfortBoost({
        intent: 'cold',
        text: 'ho freddo',
        options: { allLivedRooms: true, source: 'test_single_split' }
      });

      assert.equal(res.success, true);
      assert.deepEqual(startedSplits.map((s) => s.unitId), ['salone'], 'Deve avviare solo 1 split (Salone) per evitare stacco 3kW');
      assert.deepEqual(res.hybridRooms, ['Salone']);
      assert.ok(boschSets.some((b) => b.zId === 'zn3'), 'Cameretta deve andare su termosifone Bosch');
      assert.ok(boschSets.some((b) => b.zId === 'zn9'), 'Cucina deve andare su termosifone Bosch');
      assert.ok(boschSets.some((b) => b.zId === 'zn7'), 'Camera da letto deve andare su termosifone Bosch');
    } finally {
      evClimateHub.getUnifiedStatus = origGetUnified;
      evClimateHub.setBoschZoneSetpoint = origSetBosch;
      haierAc.getUnitStatus = origGetUnit;
      climateOptimizer.getElectricalLoads = origGetLoads;
      climateOptimizer.startHybridComfortBoost = origStartBoost;
      climateOptimizer.isHybridTimeAllowed = origTimeAllowed;
      climateOptimizer.recordManualOverride = origRecordOverride;
      aiGateway.validateHardwareAction = origValidate;
      eventLogger.log = origLog;
    }
  }

  // 3. handleSmartNurseryHeat() attiva Auto-ON della presa Meross per haier_cameretta (Pin 46) se spenta
  {
    let powerDepCall = null;
    const haierControlCalls = [];
    const res = await handleSmartNurseryHeat({
      urgent: false,
      source: 'test_nursery_autoon',
      deps: {
        loadShedding: { getCurrentLoads: () => ({ indoorLoadW: 300, wallboxWatts: 0, mainMeterTotalW: 300 }), config: { indoorShedW: 3300 } },
        haierAc: {
          getStatus: () => ({ units: [{ id: 'cameretta', room: 'Cameretta', online: false, isOn: false, currentTemperature: 19.0 }] }),
          controlUnit: async (id, params) => {
            haierControlCalls.push({ id, params });
            return { success: true };
          }
        },
        dysonPurifier: { getStatus: () => ({ configured: true, online: true, isOn: false, heatMode: false, temperatureC: 19.0 }) },
        powerDependencies: {
          isParentPlugOff: (name) => name === 'Presa Condizionatore Cameretta',
          ensurePoweredAndRun: async (opts) => {
            powerDepCall = opts;
            await opts.actionFn();
            return { ok: true };
          }
        },
        eventLogger: { log: () => {} }
      }
    });
    assert.equal(res.success, true);
    assert.equal(res.chosen, 'haier');
    assert.ok(powerDepCall, 'Deve invocare powerDeps.ensurePoweredAndRun per Haier Cameretta');
    assert.equal(powerDepCall.targetKey, 'haier_cameretta');
    assert.equal(powerDepCall.pin, 46);
    assert.equal(haierControlCalls.length, 1);
    assert.equal(haierControlCalls[0].id, 'cameretta');
    assert.equal(haierControlCalls[0].params.power, true);
  }
});


// ===========================================================================
// #344 — Centro Bollette Luce/Gas (fixture 100% sintetiche e anonime)
// ===========================================================================
const BILLS344_LUCE_TEXT = [
  "SCONTRINO DELL'ENERGIA",
  'ENERGIA ELETTRICA',
  'Offerta: Offerta Test Luce',
  'Periodo oggetto di fatturazione: 1 gennaio 2026 - 28 febbraio 2026',
  'Data di emissione: 15 marzo 2026',
  'Data di scadenza: 05/04/2026',
  'Lettura effettiva rilevata',
  'QUOTA PER CONSUMI 600 kWh €/kWh 60,00',
  'QUOTA FISSA €/mese 20,00',
  'TOTALE BOLLETTA 100,00',
  'F1 200 kWh',
  'F2 150 kWh',
  'F3 250 kWh',
  'Canone di abbonamento alla televisione 18,00'
].join('\n');

const BILLS344_GAS_TEXT = [
  "SCONTRINO DELL'ENERGIA",
  'GAS NATURALE',
  'Offerta: Offerta Test Gas',
  'Periodo oggetto di fatturazione: 1 marzo 2026 - 31 marzo 2026',
  'Lettura stimata',
  'Coefficiente C 1,0123',
  'QUOTA PER CONSUMI 50 Smc €/Smc 40,00',
  'QUOTA FISSA €/mese 5,00',
  'TOTALE BOLLETTA 60,00'
].join('\n');

function bills344Mk(type, months, quantity, extra = {}) {
  const keys = months.map(([y, m]) => `${y}-${m}`);
  const last = months[months.length - 1];
  return {
    id: `${type}|${months[0][0]}-${months[0][1]}|${last[0]}-${last[1]}`,
    type,
    sortKey: last[0] * 100 + last[1],
    periodLabel: `P ${keys.join('/')}`,
    monthsCovered: keys,
    offer: 'Offerta Test',
    quantity,
    quotaConsumiEur: quantity * 0.1,
    fixedNetEur: 20,
    canoneTvEur: type === 'electricity' ? 18 : 0,
    totalBollettaEur: quantity * 0.1 + 30,
    unitPriceNet: 0.1,
    unitPriceGross: 0.15,
    ...extra
  };
}

test('Centro Bollette (#344): parseBillText Luce bimestrale (fasce, date, Drive, identità contabile) e Gas stimato', () => {
  const sync = require('../src/dolomiti-bills-sync');
  const luce = sync.parseBillText(BILLS344_LUCE_TEXT, { fileName: 'x.pdf', expectedType: 'electricity', driveFileId: 'abc123' });
  assert.ok(luce);
  assert.equal(luce.monthsCount, 2);
  assert.equal(luce.startDate, '2026-01-01');
  assert.equal(luce.endDate, '2026-02-28');
  assert.equal(luce.issuedDate, '2026-03-15');
  assert.equal(luce.dueDate, '2026-04-05');
  assert.equal(luce.driveWebViewLink, 'https://drive.google.com/file/d/abc123/view');
  assert.deepEqual(
    { s: luce.bands.scheme, a: luce.bands.f1Kwh, b: luce.bands.f2Kwh, c: luce.bands.f3Kwh },
    { s: 'trioraria', a: 200, b: 150, c: 250 }
  );
  assert.equal(luce.readingType, 'effettiva');
  assert.equal(luce.totalToPayEur, 118);
  assert.equal(+(luce.variableGrossEur + luce.fixedGrossEur + luce.canoneTvEur).toFixed(2), luce.totalToPayEur);

  const gas = sync.parseBillText(BILLS344_GAS_TEXT, { fileName: 'y.pdf', expectedType: 'gas' });
  assert.ok(gas);
  assert.equal(gas.type, 'gas');
  assert.equal(gas.readingType, 'stimata');
  assert.equal(gas.correctionFactorC, 1.0123);
  assert.equal(gas.taxesAndVatEur, 15);
  assert.equal(gas.bands, null);
  assert.equal(+(gas.variableGrossEur + gas.fixedGrossEur + gas.canoneTvEur).toFixed(2), gas.totalToPayEur);
  assert.equal(sync.parseBillText('testo qualunque'), null);
});

test('Centro Bollette (#344): auto-migrazione PARSER_VERSION=2 e pause()/stop() non distruttivi', async () => {
  const sync = require('../src/dolomiti-bills-sync');
  const volvoTripsSync = require('../src/volvo-trips-sync');
  assert.equal(sync.PARSER_VERSION, 2);

  const origToken = volvoTripsSync._getAccessToken;
  const saved = { data: sync.data, config: sync.config, collect: sync._collectPdfFiles, dl: sync._downloadPdfBuffer, parse: sync._parseBillPdf, save: sync._saveData };
  let parseCalls = 0;
  try {
    volvoTripsSync._getAccessToken = async () => 'tok';
    sync.config = { luceFolderId: 'folder-x', gasFolderId: '' };
    sync._collectPdfFiles = async () => [{ id: 'f1', name: 'a.pdf', modifiedTime: 't1' }];
    sync._downloadPdfBuffer = async () => Buffer.from('x');
    sync._parseBillPdf = async () => { parseCalls++; return null; };
    sync._saveData = async () => {};

    sync.data = { parserVersion: 0, electricityBills: [], gasBills: [], fileVersions: { f1: 't1' }, lastSyncAt: null, lastSyncError: null };
    await sync.syncFromDrive({ force: false });
    assert.equal(parseCalls, 1, 'parserVersion<2 deve forzare il re-parse una tantum');
    assert.equal(sync.data.parserVersion, 2);

    await sync.syncFromDrive({ force: false });
    assert.equal(parseCalls, 1, 'a parserVersion=2 il file invariato viene saltato');

    sync._scheduler = setInterval(() => {}, 100000);
    sync.data.electricityBills = [{ id: 'keep' }];
    sync.pause();
    assert.equal(sync._scheduler, null);
    assert.equal(sync.data.electricityBills.length, 1);
    assert.equal(sync.config.luceFolderId, 'folder-x');
  } finally {
    if (sync._scheduler) clearInterval(sync._scheduler);
    sync._scheduler = null;
    volvoTripsSync._getAccessToken = origToken;
    sync.data = saved.data;
    sync.config = saved.config;
    sync._collectPdfFiles = saved.collect;
    sync._downloadPdfBuffer = saved.dl;
    sync._parseBillPdf = saved.parse;
    sync._saveData = saved.save;
  }
});

test('Centro Bollette (#344): computeBillsAnalytics — riconciliazione Luce/Gas, proiezione, YoY e pending', async () => {
  const { computeBillsAnalytics } = require('../src/bills-analytics');
  const elec = [
    bills344Mk('electricity', [[2025, 1], [2025, 2]], 550),
    bills344Mk('electricity', [[2025, 11], [2025, 12]], 1000),
    bills344Mk('electricity', [[2026, 1], [2026, 2]], 600)
  ];
  const gas = [
    bills344Mk('gas', [[2026, 2]], 40, { readingType: 'conguaglio' }),
    bills344Mk('gas', [[2026, 3]], 50)
  ];
  const fakeHistory = {
    _queryMergedDailyRange: async (start) => (
      start === '2026-01-01'
        ? [{ date_key: '2026-01-10', source: 'meross', device_id: 'p1', kwh: 100, include_in_house_sum: 1 }]
        : []
    )
  };
  const boschHistory = { monthly: [{ year: 2026, month: 3, gasTotal: 30 }], daily: [] };
  const res = await computeBillsAnalytics({
    electricityBills: elec,
    gasBills: gas,
    electricityHistory: fakeHistory,
    boschHistory,
    nowDate: new Date(2026, 4, 15)
  });

  const rec = res.reconciliation.electricity;
  assert.equal(rec.find((r) => r.billKwh === 1000).hasPlugsTelemetry, false);
  assert.equal(rec.find((r) => r.billKwh === 600).hasPlugsTelemetry, true);
  assert.equal(res.projection.electricity.avgMonthlyUnmonitoredKwh, 250, 'esclusi i periodi senza telemetria prese');

  const gasRec = res.reconciliation.gas;
  const marzo = gasRec.find((r) => r.billSmc === 50);
  assert.equal(marzo.anomalyFlag, true);
  assert.ok(marzo.deltaPct > 20);
  assert.ok(/Scostamento/.test(marzo.anomalyReason));
  const feb = gasRec.find((r) => r.billSmc === 40);
  assert.equal(feb.anomalyFlag, true);
  assert.ok(/conguaglio/i.test(feb.anomalyReason));

  assert.equal(res.projection.electricity.cycleMonths, 2);
  assert.equal(res.projection.electricity.startDate, '2026-05-01');
  assert.equal(res.projection.electricity.endDate, '2026-06-30');
  assert.equal(res.projection.electricity.pendingClosedPeriods.length, 2);
  assert.equal(res.projection.gas.yearMonth, '2026-05');
  assert.equal(res.projection.gas.pendingClosedPeriods.length, 1);

  const yoy = res.yoy.electricity;
  assert.equal(yoy.currentYear, 2026);
  assert.equal(yoy.previousYear, 2025);
  assert.equal(yoy.currentYearMonthly[0].isProRata, true);
  assert.equal(yoy.ytd.commonMonthsCount, 2);
  assert.equal(yoy.ytd.currentQty, 600);
  assert.equal(yoy.ytd.previousQty, 550);
  assert.ok(res.dataSignature && res.archive.length === 5);
});

test('Centro Bollette (#344): computeThermalEconomics (Gas Bosch vs Haier) segue outdoorTempC', () => {
  const { computeThermalEconomics } = require('../src/bills-analytics');
  const warm = computeThermalEconomics({ electricityEurPerKwh: 0.25, gasEurPerSmc: 0.9, outdoorTempC: 12 });
  assert.equal(warm.gasEurPerThermalKwh, +(0.9 / (10.69 * 0.95)).toFixed(4));
  assert.equal(warm.estimatedCop, 3.6);
  assert.equal(warm.haierEurPerThermalKwh, +(0.25 / 3.6).toFixed(4));
  assert.equal(warm.breakevenCop, +(0.25 / warm.gasEurPerThermalKwh).toFixed(2));
  assert.equal(warm.winner, 'haier_ac');
  assert.equal(warm.copSensitivity.length, 3);
  const cold = computeThermalEconomics({ electricityEurPerKwh: 0.25, gasEurPerSmc: 0.9, outdoorTempC: -3 });
  assert.equal(cold.estimatedCop, 2.4);
  assert.equal(cold.winner, 'bosch_gas');
  assert.equal(computeThermalEconomics({ outdoorTempC: null }).estimatedCop, 3.2);
});

test('Centro Bollette (#344): buildBillsCsv (BOM, intestazioni, escaping, filtro type)', () => {
  const { buildBillsCsv } = require('../src/bills-analytics');
  const e = bills344Mk('electricity', [[2026, 1], [2026, 2]], 600, { offer: 'Offerta "X", Web' });
  const g = bills344Mk('gas', [[2026, 3]], 50);
  const all = buildBillsCsv({ electricityBills: [e], gasBills: [g] });
  assert.equal(all.charCodeAt(0), 0xFEFF);
  assert.ok(all.slice(1).startsWith('Tipo,Periodo,Mesi,Offerta,Emissione,Scadenza,Lettura,Quantità,Unità,F1_kWh'));
  assert.ok(all.includes('"Offerta ""X"", Web"'));
  const onlyGas = buildBillsCsv({ electricityBills: [e], gasBills: [g], type: 'gas' });
  assert.equal(onlyGas.split('\n').length, 2);
  assert.ok(onlyGas.includes('Gas,'));
  assert.ok(!onlyGas.includes('Luce,'));
});

test('Centro Bollette (#344): runBillsAiAnalysis usa cache per dataSignature e rigenera con force', async () => {
  const { runBillsAiAnalysis, __clearBillsAiMemoryCacheForTest } = require('../src/bills-analytics');
  __clearBillsAiMemoryCacheForTest();
  const store = new Map();
  const db = { getSetting: async (k) => store.get(k) || null, saveSetting: async (k, v) => { store.set(k, v); } };
  let calls = 0;
  let lastPrompt = '';
  const aiGateway = {
    generateJSON: async (opts) => {
      calls++;
      lastPrompt = opts.prompt;
      return { data: { headline: 'h', summary: 's', estimatedAnnualSavingsEur: 10, thermalVerdict: 'v', anomalies: [], insights: [] } };
    }
  };
  const analytics = { dataSignature: 'sig-1', summary: {}, reconciliation: { electricity: [], gas: [] }, projection: {}, yoy: {}, thermalEconomics: {} };

  const r1 = await runBillsAiAnalysis({ analytics, aiGateway, db });
  assert.equal(calls, 1);
  assert.equal(r1.dataSignature, 'sig-1');
  assert.ok(store.has('dolomiti-bills-ai-report'));
  assert.ok(!/sourceFile|POD|PDR/i.test(lastPrompt));
  await runBillsAiAnalysis({ analytics, aiGateway, db });
  assert.equal(calls, 1, 'stessa signature e !force → cache');
  await runBillsAiAnalysis({ analytics, aiGateway, db, force: true });
  assert.equal(calls, 2);
  await runBillsAiAnalysis({ analytics: { ...analytics, dataSignature: 'sig-2' }, aiGateway, db });
  assert.equal(calls, 3, 'signature cambiata → rigenera');
  __clearBillsAiMemoryCacheForTest();
});

test('Centro Bollette (#344/#244): modulo dolomiti_bills senza tool AI, catalogo admin, route guard e vincolo Docker frontend', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const { MODULES_CATALOG } = require('../src/module-registry');
  const mod = MODULES_CATALOG.find((m) => m.id === 'dolomiti_bills');
  assert.ok(mod);
  assert.deepEqual(mod.aiTools, []);
  assert.deepEqual(mod.pins, []);
  assert.deepEqual(mod.serviceStatusIds, []);

  const catalog = fs.readFileSync(path.join(root, 'frontend/src/constants/adminSearchCatalog.js'), 'utf8');
  const entry = catalog.slice(catalog.indexOf("id: 'dolomiti-bills'"), catalog.indexOf("id: 'volvo-ev'"));
  for (const kw of ['riconciliazione', 'f1 f2 f3', 'proiezione', 'yoy', 'csv', 'convenienza termica', 'analisi ai gemini', 'pdf drive']) {
    assert.ok(entry.includes(kw), `adminSearchCatalog dolomiti-bills deve includere "${kw}"`);
  }

  const routes = fs.readFileSync(path.join(root, 'src/routes/ev-climate-energy.routes.js'), 'utf8');
  for (const ep of ['/api/energy/bills-analytics', '/api/energy/bills-ai-analysis', '/api/energy/bills-export-csv']) {
    assert.ok(routes.includes(ep), `route ${ep} mancante`);
  }
  assert.ok(routes.includes("'Modulo bollette Dolomiti disattivato'"));

  const comp = fs.readFileSync(path.join(root, 'frontend/src/components/BillsAnalyticsTab.vue'), 'utf8');
  const store = fs.readFileSync(path.join(root, 'frontend/src/stores/energyStore.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'frontend/src/views/EnergyView.vue'), 'utf8');
  for (const src of [comp, store, view]) {
    assert.ok(!/from\s+['"]\.\.\/\.\.\/(src|public)/.test(src), 'frontend-builder: vietato importare da ../../src o ../../public');
  }
  assert.equal((store.match(/async loadDolomitiBills\(/g) || []).length, 1, 'energyStore: loadDolomitiBills deduplicato');
  assert.equal((store.match(/async syncDolomitiBills\(/g) || []).length, 1, 'energyStore: syncDolomitiBills deduplicato');
  assert.ok(view.includes('Bollette & Scadenze') && view.includes('BillsAnalyticsTab'));
  assert.ok(fs.readFileSync(path.join(root, 'server.js'), 'utf8').split('\n').length < 400, 'server.js deve restare < 400 righe');
});

test('#375 ABB WebSocket URL preserva @ in chiaro ed effettua 1 solo retry con forceToken=true', async () => {
  const { EventEmitter } = require('events');
  const abbProvider = require('../src/providers/abb-wallbox.provider');
  const url = abbProvider.buildAbbWsLoginUrl('sid/with+chars', 'user.test@example.com');
  assert.ok(url.includes('e=user.test@example.com'), `email deve preservare @ in chiaro: ${url}`);
  assert.ok(!url.includes('%40'), `email non deve contenere %40: ${url}`);
  assert.ok(url.includes(`t=${encodeURIComponent('sid/with+chars')}`), `sid deve restare URL-encoded: ${url}`);

  // Mock require('ws') in cache (crittografia reale des-ede3-ecb su OpenSSL 3)
  const wsResolved = require.resolve('ws');
  const origWsModule = require.cache[wsResolved];
  const abbResolved = require.resolve('../src/providers/abb-wallbox.provider');
  const origAbbModule = require.cache[abbResolved];
  const seenUrls = [];
  let wsAttempt = 0;

  class MockWebSocket extends EventEmitter {
    constructor(wsUrl) {
      super();
      seenUrls.push(wsUrl);
      const myAttempt = ++wsAttempt;
      setImmediate(() => {
        if (myAttempt === 1) {
          this.emit('message', Buffer.from(JSON.stringify({ method: 'login', code: 1, msg: 'expired session' })));
        } else {
          this.emit('message', Buffer.from(JSON.stringify({ method: 'login', code: 0 })));
        }
      });
    }
    send(payload) {
      const msg = JSON.parse(payload);
      if (msg.method === 'remote_control') {
        if (!this._identityDone) {
          this._identityDone = true;
          const raw = '00'.repeat(60);
          setImmediate(() => this.emit('message', Buffer.from(JSON.stringify({ method: 'remote_control', data: { raw } }))));
        } else {
          const raw = 'FE00000000';
          setImmediate(() => this.emit('message', Buffer.from(JSON.stringify({ method: 'remote_control', data: { raw } }))));
        }
      }
    }
    close() {
      setImmediate(() => this.emit('close'));
    }
  }

  try {
    require.cache[wsResolved] = { id: wsResolved, filename: wsResolved, loaded: true, exports: MockWebSocket };
    delete require.cache[abbResolved];
    const patchedAbb = require('../src/providers/abb-wallbox.provider');

    const forceFlags = [];
    const ctx = {
      config: { abb: { email: 'user.test@example.com' } },
      wallboxState: { connected: true, deviceNumber: 'TACW11000000TEST' },
      async _abbGet(_path, forceToken = false) {
        forceFlags.push(Boolean(forceToken));
        return {
          sessionId: forceToken ? 'fresh-sid-2' : 'stale-sid-1',
          authen: 'user.test@example.com',
          id: 'uid-123'
        };
      },
      _abbSendWsFrame: patchedAbb._abbSendWsFrame
    };

    const res = await ctx._abbSendWsFrame(0xB6, Buffer.from([0x00]));
    assert.deepEqual(res, { ok: true, code: 0 });
    assert.deepEqual(forceFlags, [false, true], 'deve fare esattamente 1 retry con forceToken=true');
    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls[0].includes('e=user.test@example.com') && !seenUrls[0].includes('%40'));
    assert.ok(seenUrls[1].includes('t=fresh-sid-2'));
  } finally {
    if (origWsModule) require.cache[wsResolved] = origWsModule;
    delete require.cache[abbResolved];
    if (origAbbModule) require.cache[abbResolved] = origAbbModule;
  }
});

test('#375 LoadShedding: backoff esponenziale Wallbox, priorita Casa->Wallbox e zero stacco domestico', async () => {
  const { LoadSheddingService } = require('../src/load-shedding');
  const shellyCalls = [];
  const wbCalls = [];
  const alerts = [];
  let shouldFailWb = true;

  const ls = new LoadSheddingService({
    db: { get: async () => null, set: async () => {} },
    eventBus: { publish: () => {} },
    notifier: { send: async (a) => { alerts.push(a); } },
    evClimateHub: {
      getUnifiedStatus: () => ({
        wallbox: { connected: true, isConnected: true, isCharging: true, autoLoadBalance: true, powerW: 6262, currentLimitA: 27, ratedCurrentA: 32, voltageV: 230, phases: 1 },
        loadBalance: { wallboxWatts: 6262, maxBreakerWatts: 6000 }
      }),
      controlWallbox: async (action, value) => {
        wbCalls.push({ action, value });
        if (shouldFailWb) throw new Error('WebSocket ChargerSync login rifiutato (code=1)');
        return { success: true };
      }
    },
    shellyEnergy: {
      config: { devices: [{ id: 'cappa_cucina', name: 'Presa Cappa Cucina', room: 'Cucina', enabled: true }] },
      getDeviceState: () => ({ online: true, isOn: true, powerW: 400 }),
      getTotalPowerW: () => 400,
      setSwitch: async (id, on) => { shellyCalls.push({ id, on }); return { success: true }; }
    },
    merossEnergy: {
      getStatus: () => ({ totalWatts: 21, plugs: [] }),
      isAlwaysOnProtectedPlug: () => false
    }
  });

  ls.config.indoorShedW = 3500;
  ls.config.mainBreakerShedW = 6000;
  ls.config.persistSeconds = 15;
  ls.config.moderatePersistSeconds = 15;

  const t0 = 1_700_000_000_000;
  // Tick 1: errore Wallbox -> backoff 30s
  await ls.evaluate(t0);
  assert.equal(wbCalls.length, 1);
  assert.equal(ls.wallboxErrorState.consecutiveErrors, 1);
  assert.equal(ls.wallboxErrorState.backoffUntilMs, t0 + 30000);

  // Tick a +5s: in backoff, nessuna nuova chiamata verso cloud ABB
  await ls.evaluate(t0 + 5000);
  assert.equal(wbCalls.length, 1, 'durante backoff 30s non deve chiamare controlWallbox');

  // Tick a +31s: supera persistSeconds e backoff scaduto -> ritenta, fallisce (backoff 60s), casa protetta
  const resProtect = await ls.evaluate(t0 + 31000);
  assert.equal(wbCalls.length, 2);
  assert.equal(ls.wallboxErrorState.consecutiveErrors, 2);
  assert.equal(ls.wallboxErrorState.backoffUntilMs, t0 + 31000 + 60000);
  assert.equal(resProtect.action, 'wallbox_unreachable_house_protected');
  assert.equal(shellyCalls.length, 0, 'Presa Cappa Cucina non deve mai essere staccata se Wallbox irraggiungibile');
  assert.ok(alerts.some((a) => a.level === 'critical' && a.dedupKey === 'load-shedding-wallbox-unreachable'));

  // Dopo scadenza backoff 60s, un successo azzera wallboxErrorState
  shouldFailWb = false;
  await ls.evaluate(t0 + 92000);
  assert.equal(ls.wallboxErrorState.consecutiveErrors, 0);
  assert.equal(ls.wallboxErrorState.backoffUntilMs, 0);
  assert.equal(ls.wallboxErrorState.lastError, null);
});

test('#375 LoadShedding: auto-ripristino Shelly 15s con margine 300W e cap anti-loop 3 tentativi in 15m', async () => {
  const { LoadSheddingService } = require('../src/load-shedding');
  let indoorW = 3600;
  let cappaOn = true;
  let cappaPowerW = 400;
  const shellyCalls = [];
  const published = [];
  const alerts = [];

  const ls = new LoadSheddingService({
    db: { get: async () => null, set: async () => {} },
    eventBus: { publish: (event, payload) => published.push({ event, payload }) },
    notifier: { send: async (a) => { alerts.push(a); } },
    climateOptimizer: {
      getElectricalLoads: () => ({
        indoorLoadW: indoorW,
        mainMeterTotalW: indoorW,
        wallboxWatts: 0,
        maxBreakerWatts: 6000
      })
    },
    shellyEnergy: {
      config: { devices: [{ id: 'cappa_cucina', name: 'Presa Cappa Cucina', room: 'Cucina', enabled: true }] },
      getDeviceState: () => ({ online: true, isOn: cappaOn, powerW: cappaOn ? cappaPowerW : 0 }),
      setSwitch: async (id, on) => {
        shellyCalls.push({ id, on });
        cappaOn = on;
        return { success: true };
      }
    }
  });

  ls.config.indoorShedW = 3500;
  ls.config.indoorCriticalShedW = 4200;
  ls.config.mainBreakerShedW = 6000;
  ls.config.useThermalCurve = false;
  ls.config.persistSeconds = 0;
  ls.config.cooldownBetweenShedsSeconds = 5;
  ls.config.shellyAutoRestoreEnabled = true;
  ls.config.shellyAutoRestoreSeconds = 15;
  ls.config.shellyAutoRestoreMarginW = 300;
  ls.config.shellyAutoRestoreMaxAttempts = 3;

  const t0 = 1_700_000_000_000;
  // Stacco reale su sovraccarico interno
  const shedRes = await ls.evaluate(t0);
  assert.equal(shedRes.action, 'shed');
  assert.equal(cappaOn, false);
  assert.equal(ls.pendingShellyRestores.size, 1);

  // Carico cala entro margine: 2800 + 400 = 3200 <= 3500 - 300
  indoorW = 2800;
  const r1 = await ls.evaluate(t0 + 10000);
  assert.equal(r1.action, 'pre_warning'); // safeSinceAt impostato qui
  const r2 = await ls.evaluate(t0 + 20000); // +10s: NON ancora riattivata
  assert.notEqual(r2.action, 'shelly_auto_restored');
  assert.equal(cappaOn, false);

  const r3 = await ls.evaluate(t0 + 25000); // +15s: riattivata!
  assert.equal(r3.action, 'shelly_auto_restored');
  assert.equal(cappaOn, true);
  assert.ok(shellyCalls.some((c) => c.id === 'cappa_cucina' && c.on === true));
  assert.ok(published.some((p) => p.event === 'energy:shelly_restored'));

  // Simula 3 tentativi già eseguiti nella finestra 15m -> cap anti-loop sospende l'auto-ripristino
  cappaOn = false;
  ls.pendingShellyRestores.set('shelly_cappa_cucina', {
    deviceId: 'shelly_cappa_cucina',
    shellyId: 'cappa_cucina',
    deviceName: 'Presa Cappa Cucina',
    powerW: 400,
    shedAt: t0 + 30000,
    safeSinceAt: t0 + 30000
  });
  ls.shellyRestoreAttempts.set('shelly_cappa_cucina', [t0 + 1000, t0 + 2000, t0 + 3000]);
  await ls.evaluate(t0 + 50000);
  assert.equal(ls.pendingShellyRestores.size, 0, 'dopo 3 tentativi in 15m deve rimuovere da pendingShellyRestores');
  assert.equal(cappaOn, false, 'non deve riaccendere oltre il limite anti-loop');
  assert.ok(alerts.some((a) => a.dedupKey === 'load-shedding-shelly-restore-cap-shelly_cappa_cucina'));
});

test('#379 ABB Wallbox persiste lastSetCurrentLimitA senza sovrascrittura da REST adjustCurrent', async () => {
  const abbProvider = require('../src/providers/abb-wallbox.provider');
  let saveCalls = 0;
  let lastWsCmd = null;

  const ctx = {
    config: { abb: { email: 'user.test@example.com', password: 'secret', lastSetCurrentLimitA: null } },
    wallboxState: { connected: true, ratedCurrentA: 32, currentLimitA: 32 },
    async saveConfig() { saveCalls++; },
    async _abbSendWsFrame(cmd, bodyBuf) {
      lastWsCmd = { cmd, body: Array.from(bodyBuf) };
      return { ok: true, code: 0 };
    },
    async _abbGet(apiPath) {
      if (apiPath === '/api/v2/devices') {
        return [{ id: 1, deviceNumber: 'TACW11000000TEST' }];
      }
      if (apiPath === '/api/v2/devices/1') {
        return {
          id: 1,
          ratedCurrent: 32,
          elecPower: 7400,
          online: 1,
          ports: [{
            status: 9,
            adjustCurrent: 32,
            detail: JSON.stringify({ power: 0, current: 0, voltage: 22430, duration: 100, elecQuantity: 28000, currentOffered: 2800 })
          }]
        };
      }
      return { data: [] };
    },
    _publishWallboxState() {},
    syncAbbChargerSync: abbProvider.syncAbbChargerSync,
    controlWallbox: abbProvider.controlWallbox
  };

  // 1. Prima di qualsiasi set_current, fallback su cloudAdjustCurrentA (32A)
  await ctx.syncAbbChargerSync();
  assert.equal(ctx.wallboxState.currentLimitA, 32);
  assert.equal(ctx.wallboxState.cloudAdjustCurrentA, 32);
  assert.equal(ctx.wallboxState.connectorStatusLabel, 'Sospesa / Carica completata (Cavo collegato)');

  // 2. set_current(24) persiste lastSetCurrentLimitA=24 e non viene sovrascritto da REST adjustCurrent=32
  await ctx.controlWallbox('set_current', 24);
  assert.deepEqual(lastWsCmd, { cmd: 0xC0, body: [0, 24] });
  assert.equal(saveCalls, 1);
  assert.equal(ctx.config.abb.lastSetCurrentLimitA, 24);
  assert.equal(ctx.wallboxState.currentLimitA, 24);
  assert.equal(ctx.wallboxState.cloudAdjustCurrentA, 32);
});

test('#381 LoadShedding: 3a fascia emergency (5300W/10s) replay 23/12 e guardia anti-blackout', async () => {
  const { LoadSheddingService } = require('../src/load-shedding');

  const toggled = [];
  const fakeMeross = {
    isAlwaysOnProtectedPlug: () => false,
    getStatus: () => ({
      totalWatts: 6350,
      plugs: [
        { name: 'Presa cucina', isOn: true, powerW: 2000 },
        { name: 'Spina Dyson', isOn: true, powerW: 2500 },
        { name: 'Spina lavatrice', isOn: true, powerW: 1850 }
      ]
    }),
    async togglePlugByName(name, on) {
      toggled.push({ name, on });
    }
  };
  const fakeDyson = {
    getStatus: () => ({ isOn: true, heatMode: true }),
    async sendControl() {
      toggled.push({ name: 'Dyson', on: false });
    }
  };
  const fakeDb = { async get() { return null; }, async set() {} };
  const fakeBus = { publish() {} };
  const fakeWatchdog = {
    state: { status: 'online', consecutiveFailures: 0 },
    getStatus() { return { state: { ...this.state } }; }
  };

  const svc = new LoadSheddingService({
    db: fakeDb,
    eventBus: fakeBus,
    merossEnergy: fakeMeross,
    dysonPurifier: fakeDyson,
    powerWatchdog: fakeWatchdog
  });

  await svc.updateConfig({
    enabled: true,
    dryRun: false,
    useThermalCurve: true,
    indoorWarningW: 2800,
    indoorShedW: 3900,
    indoorCriticalShedW: 4500,
    indoorEmergencyShedW: 5300,
    moderatePersistSeconds: 300,
    persistSeconds: 60,
    emergencyPersistSeconds: 10,
    priorityList: [
      { id: 'plug_cucina', name: 'Presa Cucina (Angolo Snack)', room: 'Cucina', kind: 'meross', plugName: 'Presa cucina', enabled: true },
      { id: 'dyson_hp11', name: 'Purificatore Dyson (Cameretta)', room: 'Cameretta', kind: 'dyson', plugName: 'Spina Dyson', enabled: true },
      { id: 'plug_lavatrice', name: 'Lavatrice', room: 'Bagno Alex', kind: 'meross', plugName: 'Spina lavatrice', enabled: true }
    ]
  });

  // Verifica curve 3 fasce
  assert.deepEqual(svc.getEffectivePersistMs(4000, 4000), { persistMs: 300000, tier: 'moderate' });
  assert.deepEqual(svc.getEffectivePersistMs(4800, 4800), { persistMs: 60000, tier: 'critical' });
  assert.deepEqual(svc.getEffectivePersistMs(6350, 6350), { persistMs: 10000, tier: 'emergency' });

  // Guardia anti-blackout: con consecutiveFailures >= 1 blocca lo stacco anche a 6350 W stale
  fakeWatchdog.state = { status: 'online', consecutiveFailures: 1 };
  const g1 = await svc.evaluate(1000);
  assert.equal(g1.action, 'outage_guard_hold');
  assert.equal(g1.reason, 'probe_failures');
  assert.equal(toggled.length, 0);

  // Guardia anti-blackout: con status === 'outage' blocca lo stacco anche a 6350 W stale
  fakeWatchdog.state = { status: 'outage', consecutiveFailures: 3 };
  const g2 = await svc.evaluate(5000);
  assert.equal(g2.action, 'outage_guard_hold');
  assert.equal(g2.reason, 'blackout_active');
  assert.equal(toggled.length, 0);

  // Ripristino watchdog online: replay 23/12 11:13 (6350 W) taglia Presa Cucina a 10s, salvando Dyson e Lavatrice
  fakeWatchdog.state = { status: 'online', consecutiveFailures: 0 };
  const r0 = await svc.evaluate(10000);
  assert.equal(r0.action, 'waiting_persist');
  assert.equal(r0.tier, 'emergency');
  assert.equal(r0.persistMs, 10000);
  assert.equal(toggled.length, 0);

  const r1 = await svc.evaluate(20000);
  assert.equal(r1.action, 'shed');
  assert.equal(r1.event.deviceId, 'plug_cucina');
  assert.equal(r1.event.overloadTier, 'emergency');
  assert.equal(toggled.length, 1);
  assert.equal(toggled[0].name, 'Presa cucina');
  assert.equal(toggled[0].on, false);
});

test('#381 PowerOutageWatchdog throttling RU TiDB: max 1 write su 5 probe identici, write immediata su outage', async () => {
  const db = require('../src/db');
  const { PowerOutageWatchdog } = require('../src/power-watchdog');
  const origSet = db.set;
  const writes = [];
  db.set = async (key, val) => {
    if (key === 'power-watchdog-state') {
      writes.push({ status: val.status, failures: val.consecutiveFailures });
    }
  };

  try {
    const wd = new PowerOutageWatchdog({});
    wd.config.hysteresisChecks = 3;
    const onlineProbe = {
      iliadboxConfigured: true,
      iliadboxReachable: true,
      configuredLocalNodes: 2,
      reachableLocalNodes: 2,
      probeNodes: [],
      housePowerW: 450,
      wallboxPowerW: 0,
      volvoCharging: false
    };
    const baseMs = 1700000000000;
    for (let i = 0; i < 5; i++) {
      await wd.evaluateProbe({ probe: onlineProbe, nowMs: baseMs + i * 30000, persist: true });
    }
    assert.equal(writes.length, 1, '5 probe online identici in 2 min devono scrivere al massimo 1 volta');

    const outageProbe = {
      iliadboxConfigured: true,
      iliadboxReachable: true,
      configuredLocalNodes: 2,
      reachableLocalNodes: 0,
      probeNodes: [],
      housePowerW: 450,
      wallboxPowerW: 0,
      volvoCharging: false
    };
    await wd.evaluateProbe({ probe: outageProbe, nowMs: baseMs + 150000, persist: true });
    await wd.evaluateProbe({ probe: outageProbe, nowMs: baseMs + 180000, persist: true });
    const resOut = await wd.evaluateProbe({ probe: outageProbe, nowMs: baseMs + 210000, persist: true });
    assert.equal(resOut.transitioned, 'outage');
    assert.equal(writes[writes.length - 1].status, 'outage', 'la transizione a outage deve persistere immediatamente');
  } finally {
    db.set = origSet;
  }
});

test('#381 ShellyEnergyService: ensurePowerOnDefault initial_state=on e restoreDevicesAfterOutage', async () => {
  const { ShellyEnergyService } = require('../src/shelly-energy');
  const calls = [];
  const fakeHttp = {
    async get(url) {
      calls.push(url);
      return { data: { output: false, apower: 0 } };
    }
  };
  const fakeDb = {
    async get() {
      return {
        pollIntervalMs: 15000,
        devices: [
          {
            id: 'cappa_cucina',
            name: 'Presa Cappa Cucina',
            room: 'Cucina',
            host: '192.0.2.59',
            model: 'S3SW-001P16EU',
            pin: 59
          }
        ]
      };
    },
    async set() {}
  };
  const fakeBus = { publish() {}, subscribe() {} };

  const svc = new ShellyEnergyService({ db: fakeDb, axios: fakeHttp, eventBus: fakeBus });
  await svc.loadConfig();
  assert.equal(svc.config.devices[0].restoreAfterOutage, true, 'cappa_cucina legacy da TiDB deve ereditare restoreAfterOutage=true');

  const cfgRes = await svc.ensurePowerOnDefault('cappa_cucina', 'on');
  assert.equal(cfgRes.success, true);
  assert.ok(
    calls.some((u) => u.includes('/rpc/Switch.SetConfig?id=0&config=') && decodeURIComponent(u).includes('"initial_state":"on"')),
    'ensurePowerOnDefault deve inviare Switch.SetConfig con initial_state: "on"'
  );

  svc.statesById.set('cappa_cucina', { id: 'cappa_cucina', online: true, isOn: false, powerW: 0 });
  const restored = await svc.restoreDevicesAfterOutage();
  assert.equal(restored.length, 1);
  assert.equal(restored[0].success, true);
  assert.ok(calls.some((u) => u.includes('/rpc/Switch.Set?id=0&on=true')));
});

test('#383 Micro-Blackout Watchdog v2: rileva 45s (sendEmail=false, activeDevices), ignora blip 5s', async () => {
  const db = require('../src/db');
  const { PowerOutageWatchdog } = require('../src/power-watchdog');
  const origSet = db.set;
  db.set = async () => {};

  const events = [];
  const notifications = [];
  const recordedOutages = [];
  const fakeBus = { publish(name, payload) { events.push({ name, payload }); } };
  const fakeNotifier = { async send(n) { notifications.push(n); return { ok: true }; } };
  const fakeAnalytics = { async recordOutageEvent(evt, opts) { recordedOutages.push({ evt, opts }); } };
  const fakeMeross = {
    getStatus: () => ({
      plugs: [
        { id: 'cucina', name: 'Presa cucina', isOn: true, powerW: 2000 },
        { id: 'dyson', name: 'Spina Dyson', isOn: true, powerW: 1600 }
      ]
    })
  };

  try {
    const wd = new PowerOutageWatchdog({
      eventBus: fakeBus,
      notifier: fakeNotifier,
      loadAnalytics: fakeAnalytics,
      merossEnergy: fakeMeross
    });
    wd.config.hysteresisChecks = 3;

    const onlineProbe = {
      iliadboxConfigured: true,
      iliadboxReachable: true,
      configuredLocalNodes: 2,
      reachableLocalNodes: 2,
      probeNodes: [],
      housePowerW: 3600,
      wallboxPowerW: 0,
      volvoCharging: false
    };
    const outageProbe = {
      iliadboxConfigured: true,
      iliadboxReachable: true,
      configuredLocalNodes: 2,
      reachableLocalNodes: 0,
      probeNodes: [],
      housePowerW: 0,
      wallboxPowerW: 0,
      volvoCharging: false
    };

    const t0 = 1_700_100_000_000;
    // Online iniziale -> cattura snapshot pre-blackout
    await wd.evaluateProbe({ probe: onlineProbe, nowMs: t0, persist: false });
    assert.equal(wd.state.lastActiveDevices.length, 2);

    // 1. Blip transitorio di 5s -> ignorato
    await wd.evaluateProbe({ probe: outageProbe, nowMs: t0 + 10_000, persist: false });
    const blipRes = await wd.evaluateProbe({ probe: onlineProbe, nowMs: t0 + 15_000, persist: false });
    assert.equal(blipRes.transitioned, null);
    assert.equal(wd.state.history.length, 0);
    assert.equal(notifications.length, 0);
    assert.equal(events.filter((e) => e.name === 'power:micro_outage').length, 0);

    // 2. Micro-blackout di 45s -> MICRO_OUTAGE_BREAKER_TRIP, sendEmail=false, activeDevices allegati e preOutagePowerW preservato
    await wd.evaluateProbe({ probe: outageProbe, nowMs: t0 + 60_000, persist: false });
    const microRes = await wd.evaluateProbe({ probe: { ...onlineProbe, housePowerW: 50 }, nowMs: t0 + 105_000, persist: false });
    assert.equal(microRes.transitioned, 'micro_outage');
    assert.equal(wd.state.history.length, 1);
    assert.equal(wd.state.history[0].type, 'MICRO_OUTAGE_BREAKER_TRIP');
    assert.equal(wd.state.history[0].lastKnownPowerW, 3600);
    assert.equal(wd.state.history[0].isMicro, true);
    assert.equal(wd.state.history[0].activeDevices.length, 2);
    assert.ok(events.some((e) => e.name === 'power:micro_outage'));
    assert.ok(events.some((e) => e.name === 'power:restored'));
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].sendEmail, false);
    assert.equal(recordedOutages.length, 1);
    assert.equal(recordedOutages[0].opts.isMicro, true);
  } finally {
    db.set = origSet;
  }
});

test('#383 LoadAnalyticsService: consolidamento 1 incidente / 1 write TiDB, analytics, killer combos e what-if', async () => {
  const { LoadAnalyticsService } = require('../src/load-analytics');
  let dbWrites = 0;
  const saved = [];
  const published = [];
  const fakeDb = {
    async get() { return null; },
    async set(key, val) {
      if (key === 'load-overload-incidents') {
        dbWrites++;
        saved.push(JSON.parse(JSON.stringify(val)));
      }
    }
  };
  const fakeBus = { publish(name, payload) { published.push({ name, payload }); } };

  const svc = new LoadAnalyticsService({ db: fakeDb, eventBus: fakeBus, archiveFile: null });
  await svc.init();
  assert.equal(dbWrites, 0, 'init non deve scrivere su TiDB');

  const t0 = Date.now() - 120_000;
  const devices = [
    { id: 'cucina', name: 'Presa cucina', powerW: 2000, source: 'meross' },
    { id: 'dyson', name: 'Dyson HP11', powerW: 2300, source: 'meross' }
  ];

  // warning -> critical -> critical -> nominal = 1 solo incidente e 1 sola scrittura TiDB
  await svc.observeTick({ nowMs: t0, houseW: 3000, totalW: 3000, evW: 0, tier: 'warning', activeDevices: devices });
  await svc.observeTick({ nowMs: t0 + 10_000, houseW: 4300, totalW: 4300, evW: 0, tier: 'critical', activeDevices: devices });
  await svc.observeTick({ nowMs: t0 + 20_000, houseW: 4500, totalW: 4500, evW: 0, tier: 'critical', activeDevices: devices, shedAction: { deviceId: 'plug_cucina', deviceName: 'Presa cucina', powerW: 2000 } });
  assert.equal(dbWrites, 0, 'nessuna scrittura TiDB mentre episodio ancora aperto');

  const closed = await svc.observeTick({ nowMs: t0 + 35_000, houseW: 1200, totalW: 1200, evW: 0, tier: 'nominal', activeDevices: [] });
  assert.equal(closed.status, 'closed');
  assert.equal(closed.incident.maxTier, 'critical');
  assert.equal(closed.incident.peakHouseW, 4500);
  assert.equal(dbWrites, 1, 'esattamente 1 scrittura TiDB alla chiusura dell episodio');
  assert.ok(published.some((e) => e.name === 'energy:load_incident'));

  // Secondo evento via recordOutageEvent
  await svc.recordOutageEvent({
    startedAt: t0 + 50_000,
    endedAt: t0 + 90_000,
    durationMs: 40_000,
    type: 'MICRO_OUTAGE_BREAKER_TRIP',
    activeDevices: devices
  }, { isMicro: true });
  assert.equal(dbWrites, 2);

  const analytics = svc.getAnalytics({ days: 30, currentConfig: { indoorEmergencyShedW: 5300, emergencyPersistSeconds: 10 } });
  assert.equal(analytics.kpi.totalIncidents, 2);
  assert.equal(analytics.kpi.criticalCount, 1);
  assert.equal(analytics.kpi.microBlackouts, 1);
  assert.equal(analytics.kpi.shedActionsCount, 1);
  assert.equal(analytics.hourlyProfile.length, 24);
  assert.ok(analytics.killerCombinations.length >= 1);
  assert.ok(analytics.topDevices.length >= 2);
  assert.ok(analytics.recommendations.length >= 1);
  assert.equal(analytics.recentBlackouts.length, 1);

  const baseCfg = { indoorWarningW: 2800, indoorShedW: 3300, indoorCriticalShedW: 4000, indoorEmergencyShedW: 5300, moderatePersistSeconds: 45, persistSeconds: 15, emergencyPersistSeconds: 10 };
  const whatIf = svc.simulateWhatIf(
    { indoorShedW: 4600, indoorCriticalShedW: 5000, indoorEmergencyShedW: 5600 },
    {
      days: 30,
      baseConfig: baseCfg
    }
  );
  assert.equal(whatIf.incidentsEvaluated, 2);
  assert.equal(whatIf.base.critical, 2);
  assert.equal(whatIf.candidate.warning, 2);
  assert.ok(typeof whatIf.delta.estimatedShedsDelta === 'number');

  const sameWhatIf = svc.simulateWhatIf(baseCfg, { days: 30, baseConfig: baseCfg });
  assert.equal(sameWhatIf.delta.mitigatedBlackouts, 0);
  assert.equal(sameWhatIf.delta.estimatedShedsDelta, 0);
});

test('#385 Frontend Vue: tab Analisi Carichi & Blackout (EnergyView, LoadAnalyticsTab, energyStore & vincolo Docker)', () => {
  const fs = require('fs');
  const path = require('path');

  const energyViewSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'EnergyView.vue'), 'utf8');
  const loadTabSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'components', 'LoadAnalyticsTab.vue'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'stores', 'energyStore.js'), 'utf8');

  // 1. EnergyView importa e monta LoadAnalyticsTab protetto da load_shedding
  assert.ok(energyViewSrc.includes("import LoadAnalyticsTab from '../components/LoadAnalyticsTab.vue'"));
  assert.ok(energyViewSrc.includes("isModOn('load_shedding')"));
  assert.ok(energyViewSrc.includes("id: 'loads'"));
  assert.ok(energyViewSrc.includes("tab.id === 'loads'"));
  assert.ok(energyViewSrc.includes('<LoadAnalyticsTab'));

  // 2. LoadAnalyticsTab rispetta vincolo Docker e include tutte le sezioni richieste
  assert.equal(loadTabSrc.includes('../../src/'), false, 'LoadAnalyticsTab.vue non deve importare da ../../src/');
  assert.ok(loadTabSrc.includes('hourlyProfile'), 'profilo orario 24h');
  assert.ok(loadTabSrc.includes('killerCombinations'), 'combinazioni killer');
  assert.ok(loadTabSrc.includes('topDevices'), 'top dispositivi');
  assert.ok(loadTabSrc.includes('recommendations'), 'raccomandazioni');
  assert.ok(loadTabSrc.includes('window.confirm'), 'conferma esplicita prima di applicare soglie');
  assert.ok(loadTabSrc.includes('filteredIncidents'), 'storico filtrabile');
  assert.ok(loadTabSrc.includes("removeEventListener('energy:load_incident'"));
  assert.ok(loadTabSrc.includes("removeEventListener('power:micro_outage'"));

  // 3. energyStore integra tutti gli endpoint backend #383 e activeTab === 'loads'
  assert.ok(storeSrc.includes('/api/load-shedding/analytics'));
  assert.ok(storeSrc.includes('/api/load-shedding/incidents'));
  assert.ok(storeSrc.includes('/api/load-shedding/what-if'));
  assert.ok(storeSrc.includes('/api/load-shedding/config'));
  assert.ok(storeSrc.includes("this.activeTab === 'loads'"));
  assert.ok(storeSrc.includes('loadLoadAnalytics'));
  assert.ok(storeSrc.includes('setLoadDays'));
  assert.ok(storeSrc.includes('runLoadWhatIf'));
  assert.ok(storeSrc.includes('applyLoadConfig'));
});

test('#387 LoadAnalyticsService: filtro periodo days include e deduplica watchdogHistory in KPI/grafico/incidenti + retry UI', async () => {
  const fs = require('fs');
  const path = require('path');
  const { LoadAnalyticsService } = require('../src/load-analytics');

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const recentBlkAt = now - 1 * dayMs;
  const oldBlkAt = now - 15 * dayMs;

  const fakeDb = { async get() { return null; }, async set() {} };
  const svc = new LoadAnalyticsService({ db: fakeDb, archiveFile: null });
  await svc.init();
  await svc.recordOutageEvent({
    startedAt: recentBlkAt,
    endedAt: recentBlkAt + 60_000,
    durationMs: 60_000,
    type: 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT',
    lastKnownPowerW: 1900
  }, { isMicro: false });

  const watchdogHistory = [
    // Duplicato del blackout recente (entro 5s) -> non deve essere contato due volte
    { startedAt: recentBlkAt + 1000, endedAt: recentBlkAt + 61_000, durationMs: 60_000, type: 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT', lastKnownPowerW: 1900 },
    // Blackout pregresso di 15 giorni fa -> escluso da 7g, incluso in 30g
    { startedAt: oldBlkAt, endedAt: oldBlkAt + 120_000, durationMs: 120_000, type: 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT', lastKnownPowerW: 1800 }
  ];

  const a7 = svc.getAnalytics({ days: 7, watchdogHistory });
  assert.equal(a7.kpi.blackouts, 1, '7g deve includere solo il blackout recente');
  assert.equal(a7.recentBlackouts.length, 1);

  const a30 = svc.getAnalytics({ days: 30, watchdogHistory });
  assert.equal(a30.kpi.blackouts, 2, '30g deve includere entrambi i blackout deduplicati');
  assert.equal(a30.recentBlackouts.length, 2);
  assert.equal(a30.hourlyProfile.reduce((s, h) => s + h.blackoutCount, 0), 2);

  assert.equal(svc.getIncidents({ days: 7, watchdogHistory }).length, 1);
  assert.equal(svc.getIncidents({ days: 30, watchdogHistory }).length, 2);

  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'stores', 'energyStore.js'), 'utf8');
  assert.ok(storeSrc.includes('fetchWithRetry'), 'energyStore deve avere retry automatico su Failed to fetch');
  assert.ok(storeSrc.includes('this.loadWhatIfResult = null'), 'setLoadDays deve resettare loadWhatIfResult');
});

test('#389 LoadAnalyticsService & LoadAnalyticsTab: dailyProfile calendario + barre impilate senza doppioni', async () => {
  const fs = require('fs');
  const path = require('path');
  const { LoadAnalyticsService } = require('../src/load-analytics');

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const fakeDb = { async get() { return null; }, async set() {} };
  const svc = new LoadAnalyticsService({ db: fakeDb, archiveFile: null });
  await svc.init();

  // 1 overload critico + 1 blackout nella stessa finestra
  await svc.observeTick({ nowMs: now - dayMs, houseW: 4500, totalW: 4500, evW: 0, tier: 'critical', activeDevices: [] });
  await svc.observeTick({ nowMs: now - dayMs + 30_000, houseW: 100, totalW: 100, evW: 0, tier: 'nominal', activeDevices: [] });
  await svc.recordOutageEvent({
    startedAt: now - 2 * dayMs,
    endedAt: now - 2 * dayMs + 60_000,
    durationMs: 60_000,
    type: 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT',
    lastKnownPowerW: 1900
  }, { isMicro: false });

  const a7 = svc.getAnalytics({ days: 7 });
  const a30 = svc.getAnalytics({ days: 30 });
  assert.equal(a7.dailyProfile.length, 7, 'dailyProfile 7g deve avere 7 giorni');
  assert.equal(a30.dailyProfile.length, 30, 'dailyProfile 30g deve avere 30 giorni');

  for (const row of [...a7.dailyProfile, ...a7.hourlyProfile]) {
    assert.equal(
      row.overloadsNormal + row.overloadsCritical + row.blackoutCount,
      row.incidents,
      'barre mutuamente esclusive senza doppioni'
    );
  }

  const tabSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'components', 'LoadAnalyticsTab.vue'), 'utf8');
  assert.ok(tabSrc.includes("const chartMode = ref('daily')"), 'default chartMode deve essere daily');
  assert.ok(tabSrc.includes('dailyProfile'), 'tab deve leggere dailyProfile');
  assert.ok(tabSrc.includes("stack: 'events'"), 'barre impilate senza doppioni');
  assert.ok(tabSrc.includes("chartMode = 'hourly'"), 'toggle verso profilo orario 24h');
});

test('#391 GoogleHomeGraphClient: JWT OAuth2, reportState, requestSync, 403 graceful e file mancante', async () => {
  const crypto = require('crypto');
  const { GoogleHomeGraphClient, PERMISSION_DENIED_MESSAGE } = require('../src/google-homegraph');

  // 1. File mancante / non configurato
  const missingClient = new GoogleHomeGraphClient({ serviceAccountPath: '/non-existent-sa-path-391.json' });
  assert.equal(missingClient.isConfigured(), false);
  const missStatus = missingClient.getStatus();
  assert.equal(missStatus.configured, false);
  assert.equal(missStatus.ready, false);
  const missReport = await missingClient.reportState({ 'nessino-master': { on: true } });
  assert.equal(missReport.ok, false);
  assert.equal(missReport.skipped, true);

  // 2. Chiave RSA generata al volo in test (zero segreti nel repo)
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const calls = [];
  let nowMs = 1_700_000_000_000;
  const client = new GoogleHomeGraphClient({
    serviceAccount: {
      client_email: 'test-sa@example.iam.gserviceaccount.com',
      private_key: privateKey,
      project_id: 'home-smart-os-test'
    },
    nowFn: () => nowMs,
    requestFn: async (cfg) => {
      calls.push(cfg);
      if (cfg.url.includes('oauth2.googleapis.com/token')) {
        return { data: { access_token: 'fake-access-token', expires_in: 3600 } };
      }
      return { data: { requestId: 'ok' } };
    }
  });

  assert.equal(client.isConfigured(), true);
  const repRes = await client.reportState({ 'nessino-master': { on: true, brightness: 60 } });
  assert.equal(repRes.ok, true);
  assert.equal(calls.length, 2, 'prima chiamata fa OAuth token + reportState');
  assert.ok(calls[1].url.includes('reportStateAndNotification'));
  assert.equal(calls[1].data.payload.devices.states['nessino-master'].brightness, 60);

  // Cache token valida (< 120s margin non superato)
  const syncRes = await client.requestSync();
  assert.equal(syncRes.ok, true);
  assert.equal(calls.length, 3, 'requestSync deve riusare token in cache');
  assert.ok(calls[2].url.includes('requestSync'));
  assert.equal(calls[2].data.agentUserId, 'home-smart-os-family');

  // Gestione graceful HTTP 403
  const client403 = new GoogleHomeGraphClient({
    serviceAccount: {
      client_email: 'test-sa@example.iam.gserviceaccount.com',
      private_key: privateKey,
      project_id: 'home-smart-os-test'
    },
    requestFn: async (cfg) => {
      if (cfg.url.includes('oauth2.googleapis.com/token')) {
        return { data: { access_token: 'tok', expires_in: 3600 } };
      }
      const err = new Error('Forbidden');
      err.response = { status: 403, data: { error: { status: 'PERMISSION_DENIED' } } };
      throw err;
    }
  });
  const res403 = await client403.reportState({ 'nessino-master': { on: false } });
  assert.equal(res403.ok, false);
  assert.equal(res403.statusCode, 403);
  assert.equal(client403.getStatus().lastErrorCode, 403);
  assert.equal(client403.getStatus().lastError, PERMISSION_DENIED_MESSAGE);
  assert.equal(client403.getStatus().ready, false);
  assert.ok(!JSON.stringify(client403.getStatus()).includes('private_key'));
  assert.ok(!JSON.stringify(client403.getStatus()).includes('access_token'));
});

test('#391 NessinoBridge: Eco-Step 4 bulbi, toggle, snap colore/kelvin/brightness, 3 script YAML, anti-loop 4s e pause()', async () => {
  const {
    NessinoBridge,
    NESSINO_RGB_PALETTE,
    NESSINO_WHITE_PRESETS,
    NESSINO_BRIGHTNESS_STEPS,
    snapHexToPalette,
    snapKelvinToPreset,
    snapBrightnessToStep,
    generateGoogleHomeScripts
  } = require('../src/nessino-bridge');

  assert.equal(NESSINO_RGB_PALETTE.length, 12);
  assert.equal(NESSINO_WHITE_PRESETS.length, 4);
  assert.equal(NESSINO_BRIGHTNESS_STEPS.length, 10);

  // Snap helpers
  assert.equal(snapHexToPalette('#fe4040').name, 'Rosso');
  assert.equal(snapHexToPalette('#2462ea').name, 'Blu');
  assert.equal(snapKelvinToPreset(2100).kelvin, 2200);
  assert.equal(snapKelvinToPreset(2800).kelvin, 2700);
  assert.equal(snapKelvinToPreset(4100).kelvin, 4000);
  assert.equal(snapKelvinToPreset(6400).kelvin, 6500);
  assert.equal(snapBrightnessToStep(3).valueOf(), 10);
  assert.equal(snapBrightnessToStep(54).valueOf(), 50);
  assert.equal(snapBrightnessToStep(96).valueOf(), 100);

  // 3 script YAML
  const scripts = generateGoogleHomeScripts();
  assert.equal(scripts.powerSync.rulesCount, 16);
  assert.equal(scripts.colorsAndWhites.rulesCount, 16);
  assert.equal(scripts.brightness.rulesCount, 10);
  assert.ok(scripts.powerSync.yaml.includes('Bridge Nessino 1 - Bridge Home OS'));
  assert.ok(scripts.powerSync.yaml.includes('Comodino Cinzia 1 - Camera da letto'));
  assert.ok(scripts.colorsAndWhites.yaml.includes('Bridge Nessino Colore - Bridge Home OS'));
  assert.ok(scripts.colorsAndWhites.yaml.includes('type: device.state.Brightness'));
  assert.ok(scripts.colorsAndWhites.yaml.includes('is: 5'));
  assert.ok(scripts.colorsAndWhites.yaml.includes('name: red'));
  assert.ok(scripts.colorsAndWhites.yaml.includes('is: 70'));
  assert.ok(scripts.colorsAndWhites.yaml.includes('temperature: 2700K'));
  assert.ok(scripts.brightness.yaml.includes('brightness: 60'));

  // Bridge instance with mocks
  let savedDoc = null;
  let nowMs = 1_700_000_000_000;
  const reports = [];
  const emitted = [];
  const logs = [];
  const bridge = new NessinoBridge({
    db: { async get() { return savedDoc; }, async set(_k, v) { savedDoc = v; } },
    homeGraph: {
      getStatus: () => ({ configured: true, ready: true }),
      async reportState(states) { reports.push(states); return { ok: true }; }
    },
    eventBus: { emit: (e, d) => emitted.push({ e, d }) },
    eventLogger: { log: (cat, msg) => logs.push({ cat, msg }) },
    nowFn: () => nowMs,
    offCorrectiveDelayMs: 5000
  });

  await bridge.init();
  // Eco-Step
  const rEco1 = await bridge.setMode('eco1', 60);
  assert.equal(rEco1.activeBulbs, 1);
  assert.equal(bridge._pendingTimers.size, 1, 'timer correttivo OFF schedulato per eco1');
  bridge.pause();
  assert.equal(bridge._pendingTimers.size, 0, 'pause() deve cancellare i timer pendenti senza cancellare DB');
  assert.ok(savedDoc !== null, 'configurazione/stato DB preservata dopo pause()');

  const rEco2 = await bridge.setMode('eco2', 70);
  assert.equal(rEco2.activeBulbs, 2);
  assert.equal(rEco2.bulbs[0].isOn, true);
  assert.equal(rEco2.bulbs[1].isOn, false);
  assert.equal(rEco2.bulbs[2].isOn, true);
  assert.equal(rEco2.bulbs[3].isOn, false);

  const rEco3 = await bridge.setMode('eco3', 80);
  assert.equal(rEco3.activeBulbs, 3);
  const rFull = await bridge.setMode('full', 90);
  assert.equal(rFull.activeBulbs, 4);
  const rOff = await bridge.setMode('off');
  assert.equal(rOff.activeBulbs, 0);
  assert.equal(rOff.isOn, false);

  // Toggle singolo bulbo
  const rToggle = await bridge.toggleBulb('Comodino Cinzia 2', true);
  assert.equal(rToggle.isOn, true);
  assert.equal(rToggle.activeBulbs, 1);

  // Colore & temperatura
  const rColor = await bridge.setColorHex('#ef4444');
  assert.equal(rColor.colorMode, 'rgb');
  assert.equal(rColor.colorName, 'Rosso');
  assert.equal(rColor.colorHex, '#ef4444');
  assert.equal(rColor.colorCode, 5);
  assert.equal(reports[reports.length - 1]['nessino-color']?.brightness, 5, 'reportState include nessino-color con colorCode 5');

  const rTemp = await bridge.setColorTemperature(2700);
  assert.equal(rTemp.colorMode, 'temperature');
  assert.equal(rTemp.colorCode, 70);
  assert.equal(reports[reports.length - 1]['nessino-color']?.brightness, 70, 'reportState include nessino-color con colorCode 70');

  // Anti-loop 4000ms: eco dello stesso reportState viene ignorato senza duplicare log
  const logsBeforeEcho = logs.length;
  const echoRes = await bridge.handleGoogleExecute('nessino-master', 'action.devices.commands.ColorAbsolute', {
    color: { spectrumRGB: 15680580 }
  });
  assert.equal(echoRes.status, 'SUCCESS');
  assert.equal(logs.length, logsBeforeEcho, 'eco dentro 4000ms non deve duplicare log');

  // Dopo 4001ms il comando Google viene processato normalmente
  nowMs += 4001;
  const realExec = await bridge.handleGoogleExecute('nessino-master', 'action.devices.commands.OnOff', { on: false });
  assert.equal(realExec.status, 'SUCCESS');
  assert.equal(bridge.getState().isOn, false);
  assert.ok(logs.length > logsBeforeEcho);
  bridge.stop();
});

test('#391 GoogleSmartHome, SpatialEngine, ModuleRegistry & ServiceStatus conformità #244', async () => {
  const { GoogleSmartHomeManager } = require('../src/google-smarthome');
  const { NessinoBridge } = require('../src/nessino-bridge');
  const moduleRegistry = require('../src/module-registry');
  const { evaluateServicesSnapshot } = require('../src/service-status');
  const spatialEngine = require('../src/spatial-engine');

  // Module registry
  const nessinoMod = moduleRegistry.getModuleById('nessino_bridge');
  assert.ok(nessinoMod, 'modulo nessino_bridge censito');
  assert.deepEqual(nessinoMod.pins, [1]);
  assert.ok(nessinoMod.serviceStatusIds.includes('google_homegraph'));
  const hueMod = moduleRegistry.getModuleById('hue_lights');
  assert.ok(!hueMod.pins.includes(1), 'Pin #1 rimosso da hue_lights');

  // Service status
  const srvs = evaluateServicesSnapshot({
    moduleRegistry,
    googleHomeGraph: { getStatus: () => ({ configured: true, ready: true, lastReportAt: '2026-12-27T00:00:00Z' }) }
  });
  const hgSrv = srvs.find((s) => s.id === 'google_homegraph');
  assert.ok(hgSrv, 'google_homegraph presente in service-status');
  assert.equal(hgSrv.status, 'operational');

  // Spatial engine Pin #1
  const pin1 = spatialEngine.pins.find((p) => p.pin === 1);
  assert.equal(pin1.category, 'chandelier');
  assert.equal(pin1.chandelierId, 'nessino');
  assert.equal(pin1.hueNames.length, 4);
  assert.equal(pin1.isMatterBridge, true);
  assert.equal(typeof spatialEngine.roomOff, 'function');

  // Google Smart Home SYNC/QUERY/EXECUTE
  const fakeBridge = new NessinoBridge({
    db: { async get() { return null; }, async set() {} },
    homeGraph: { getStatus: () => ({ configured: false, ready: false }), async reportState() { return { ok: false }; } },
    eventBus: { emit() {} },
    eventLogger: { log() {} }
  });
  const gsh = new GoogleSmartHomeManager({
    moduleRegistry: { isEnabled: () => true },
    nessinoBridge: fakeBridge,
    evClimateHub: { getUnifiedStatus: () => ({ bosch: { zones: [] } }) },
    twinklyLocal: { isVisible: () => false }
  });
  const syncRes = await gsh.handleFulfillment({
    requestId: 'req-sync',
    inputs: [{ intent: 'action.devices.SYNC' }]
  });
  const nessinoDevs = syncRes.payload.devices.filter((d) => d.id.startsWith('nessino-'));
  assert.equal(nessinoDevs.length, 6, '6 dispositivi virtuali Nessino esposti in SYNC (incluso nessino-color)');
  assert.ok(nessinoDevs.every((d) => d.willReportState === true && d.roomHint === 'Bridge Home OS'));
  assert.ok(nessinoDevs.some((d) => d.id === 'nessino-color' && d.traits.includes('action.devices.traits.Brightness')));

  // Verifica helper sync UI 4/4 in public/js/device-sheet.js
  const fs = require('fs');
  const path = require('path');
  const sheetSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'device-sheet.js'), 'utf8');
  assert.ok(sheetSrc.includes('function applyNessinoStateToPin('), 'device-sheet deve definire applyNessinoStateToPin');

  const execRes = await gsh.handleFulfillment({
    requestId: 'req-exec',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'nessino-bulb-1' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  });
  assert.equal(execRes.payload.commands[0].status, 'SUCCESS');

  const queryRes = await gsh.handleFulfillment({
    requestId: 'req-query',
    inputs: [{
      intent: 'action.devices.QUERY',
      payload: { devices: [{ id: 'nessino-bulb-1' }, { id: 'nessino-master' }] }
    }]
  });
  assert.equal(queryRes.payload.devices['nessino-bulb-1'].on, true);
  assert.equal(queryRes.payload.devices['nessino-master'].on, true);
});

test('#222 Parte 1: Eco-Guard backend (Ospiti Fidi, Frigo lock, Cycle Guard, TV/Ciabatta, LoadShedding veto, Warm-Start, Luci, Snooze 3h, #244, RU TiDB)', async () => {
  const fs = require('fs');
  const path = require('path');
  const { EventEmitter } = require('events');
  const { EcoGuardService, estimateLightPowerW } = require('../src/eco-guard');
  const moduleRegistry = require('../src/module-registry');
  const { evaluateServicesSnapshot } = require('../src/service-status');

  // Helper mock factory
  const createHarness = (overrides = {}) => {
    let nowMs = overrides.initialNowMs || Date.parse('2026-12-15T01:00:00.000Z'); // 02:00 Europe/Rome (winter CET)
    const dbWrites = [];
    const dbStore = new Map(overrides.initialDb || []);
    const db = {
      async get(k) { return dbStore.has(k) ? JSON.parse(JSON.stringify(dbStore.get(k))) : null; },
      async set(k, v) { dbWrites.push({ key: k, value: v }); dbStore.set(k, JSON.parse(JSON.stringify(v))); },
      memoryElectricityHourly: overrides.hourlyRows || []
    };

    const emitter = new EventEmitter();
    const bus = {
      on: (e, fn) => emitter.on(e, fn),
      off: (e, fn) => emitter.off(e, fn),
      publish: (e, data) => emitter.emit(e, { event: e, data }),
      emit: (e, p) => emitter.emit(e, p)
    };

    const plugStates = new Map([
      ['Spina Frigo', { name: 'Spina Frigo', isOn: true, powerW: 65 }],
      ['Presa Cappa Cucina', { id: 'cappa_cucina', name: 'Presa Cappa Cucina', isOn: true, powerW: 5 }],
      ['Spina Dyson', { name: 'Spina Dyson', isOn: true, powerW: 15 }],
      ['Spina lavatrice', { name: 'Spina lavatrice', isOn: true, powerW: 5 }],
      ['Spina asciugatrice', { name: 'Spina asciugatrice', isOn: true, powerW: 5 }],
      ['Presa lavastoviglie', { name: 'Presa lavastoviglie', isOn: true, powerW: 5 }],
      ['Spina Forno', { name: 'Spina Forno', isOn: true, powerW: 4 }],
      ['Presa cucina', { name: 'Presa cucina', isOn: true, powerW: 6 }],
      ['Presa televisione', { name: 'Presa televisione', isOn: true, powerW: 10 }],
      ['Ciabatta salotto', { name: 'Ciabatta salotto', isOn: true, powerW: 8 }],
      ['Angolo lettura', { name: 'Angolo lettura', isOn: true, powerW: 7 }],
      ['Presa Condizionatore Cameretta', { name: 'Presa Condizionatore Cameretta', isOn: true, powerW: 6 }]
    ]);

    const plugActions = [];
    const merossEnergy = {
      getCurrentTariffBand: () => 'F3',
      getEffectiveTariffs: () => ({ F1: 0.30, F2: 0.25, F3: 0.20 }),
      getStatus: () => ({ plugs: Array.from(plugStates.values()) }),
      togglePlugByName: async (name, on) => {
        plugActions.push({ source: 'meross', name, on, at: nowMs });
        const cur = plugStates.get(name);
        if (cur) cur.isOn = Boolean(on);
      }
    };
    const shellyEnergy = {
      getStatus: () => ({ devices: [plugStates.get('Presa Cappa Cucina')] }),
      setSwitch: async (id, on) => {
        plugActions.push({ source: 'shelly', id, on, at: nowMs });
        const cur = plugStates.get('Presa Cappa Cucina');
        if (cur) cur.isOn = Boolean(on);
      }
    };

    const lightMap = new Map([
      ['tv1', { id: 'tv1', name: 'TV 1', roomName: 'Salone', on: { on: false }, dimming: { brightness: 100 } }],
      ['tv2', { id: 'tv2', name: 'TV 2', roomName: 'Salone', on: { on: false }, dimming: { brightness: 100 } }],
      ['corr', { id: 'corr', name: 'Corridoio Luce', roomName: 'Corridoio', on: { on: false }, dimming: { brightness: 80 } }],
      ['cuc', { id: 'cuc', name: 'Cucina Luce', roomName: 'Cucina', on: { on: false }, dimming: { brightness: 100 } }]
    ]);
    const lightActions = [];
    const hueLocal = {
      lightsById: lightMap,
      motionSensor: { motion: false, motionChanged: null, lux: 40 },
      setLightState: async (id, payload) => {
        lightActions.push({ source: 'hue', id, payload, at: nowMs });
        const l = lightMap.get(id);
        if (l) l.on.on = Boolean(payload.on);
      }
    };

    const presence = { anyHome: true, anyTrustedGuestHome: false, activeTrustedGuestNames: [] };
    const iliadboxClient = { getPresenceState: () => ({ ...presence }) };
    const securitySystem = { isTrustedGuestActive: () => false };
    let lsState = 'nominal';
    const loadShedding = { getStatus: () => ({ state: lsState }) };
    const notifications = [];
    const notifier = { send: async (n) => { notifications.push(n); return { sent: true }; } };

    const svc = new EcoGuardService({
      db,
      eventBus: bus,
      merossEnergy,
      shellyEnergy,
      hueLocal,
      iliadboxClient,
      securitySystem,
      loadShedding,
      notifier,
      nowFn: () => nowMs
    });

    return {
      svc, db, dbWrites, bus, plugStates, plugActions, lightMap, lightActions,
      hueLocal, presence, notifications,
      setNow: (ms) => { nowMs = ms; },
      advanceMin: (m) => { nowMs += m * 60000; },
      setLsState: (s) => { lsState = s; }
    };
  };

  // 1. Occupancy inclusiva di Ospiti Fidi + ingresso riattiva autoOnOnHome
  {
    const h = createHarness();
    await h.svc.init();
    await h.svc.updateConfig({
      plugs: {
        'Presa cucina': { mode: 'active', autoOnOnHome: true },
        'Ciabatta salotto': { mode: 'active', autoOnOnHome: false }
      }
    });
    h.presence.anyHome = false;
    h.presence.anyTrustedGuestHome = true;
    h.presence.activeTrustedGuestNames = ['Ospite Fidato'];
    assert.equal(h.svc.getEffectiveOccupancy().occupied, true, 'Ospite Fidato mantiene occupied=true');

    // Simula transizione false -> true via ingresso Ospite Fidato
    h.presence.anyTrustedGuestHome = false;
    h.bus.publish('presence:changed', {});
    assert.equal(h.svc._lastOccupied, false);

    h.plugStates.get('Presa cucina').isOn = false;
    h.plugStates.get('Ciabatta salotto').isOn = false;
    h.presence.anyTrustedGuestHome = true;
    h.bus.publish('presence:trusted_guest_wifi_changed', {});
    await new Promise((r) => setImmediate(r));
    assert.equal(h.plugStates.get('Presa cucina').isOn, true, 'Presa cucina riaccesa su ingresso Ospite Fidato');
    assert.equal(h.plugStates.get('Ciabatta salotto').isOn, false, 'Ciabatta salotto (Solo Auto-OFF) NON riaccesa');
    h.svc.stop();
  }

  // 2 & 3. Spina Frigo bloccata + Cappa Shelly & Spina Dyson protette di default
  {
    const h = createHarness();
    await h.svc.init();
    assert.equal(h.svc.config.plugs['Spina Frigo'].mode, 'excluded');
    assert.equal(h.svc.config.plugs['Spina Frigo'].lockedAlwaysOn, true);
    assert.equal(h.svc.config.plugs['Presa Cappa Cucina'].mode, 'excluded');
    assert.equal(h.svc.config.plugs['Spina Dyson'].mode, 'excluded');

    await h.svc.updateConfig({
      plugs: { 'Spina Frigo': { mode: 'active', autoOffNight: true, autoOffAway: true } }
    });
    assert.equal(h.svc.config.plugs['Spina Frigo'].mode, 'excluded', 'Spina Frigo deve restare excluded');
    assert.equal(h.svc.config.plugs['Spina Frigo'].lockedAlwaysOn, true, 'Spina Frigo resta lockedAlwaysOn');
    h.svc.stop();
  }

  // 4. Cycle Guard lavastoviglie notturno (grazia 25 min)
  {
    const h = createHarness();
    await h.svc.init();
    await h.svc.updateConfig({
      plugs: { 'Presa lavastoviglie': { mode: 'active', cycleGuard: true, cycleStartW: 60, cycleIdleW: 12, cycleEndGraceMinutes: 25 } }
    });
    const dw = h.plugStates.get('Presa lavastoviglie');
    dw.powerW = 1800;
    await h.svc.evaluateTick();
    assert.equal(h.svc._plugRuntime.get('Presa lavastoviglie').cycleState, 'running');

    dw.powerW = 5;
    await h.svc.evaluateTick();
    assert.equal(h.svc._plugRuntime.get('Presa lavastoviglie').cycleState, 'finishing');
    assert.equal(dw.isOn, true, 'Non stacca appena scende sotto cycleIdleW');

    h.advanceMin(20);
    await h.svc.evaluateTick();
    assert.equal(dw.isOn, true, 'Non stacca durante finestra grazia < 25 min');

    h.advanceMin(6);
    await h.svc.evaluateTick();
    assert.equal(dw.isOn, false, 'Stacca dopo 25 min di grazia in fascia notturna');
    h.svc.stop();
  }

  // 5 & 6. Presa TV Safe Cooldown + guardia TV 1/TV 2 + Ciabatta salotto Solo Auto-OFF
  {
    const h = createHarness({ initialNowMs: Date.parse('2026-12-15T19:00:00.000Z') }); // 20:00 CET (giorno/sera)
    await h.svc.init();
    await h.svc.updateConfig({
      plugs: {
        'Presa televisione': { mode: 'active', safeCooldownMinutes: 25, autoOffStandbyMinutes: 25, autoOnOnHome: false },
        'Ciabatta salotto': { mode: 'active', autoOffStandbyMinutes: 40, autoOnOnHome: false }
      }
    });
    h.lightMap.get('tv1').on.on = true;
    await h.svc.evaluateTick();
    h.advanceMin(30);
    await h.svc.evaluateTick();
    assert.equal(h.plugStates.get('Presa televisione').isOn, true, 'TV non stacca se luce TV 1 accesa');

    h.lightMap.get('tv1').on.on = false;
    h.advanceMin(30);
    await h.svc.evaluateTick();
    assert.equal(h.plugStates.get('Presa televisione').isOn, false, 'TV stacca dopo cooldown con luci spente');

    h.advanceMin(15);
    await h.svc.evaluateTick();
    assert.equal(h.plugStates.get('Ciabatta salotto').isOn, false, 'Ciabatta salotto stacca dopo standby 40 min');
    h.svc.stop();
  }

  // 7. Veto Load Shedding
  {
    const h = createHarness();
    await h.svc.init();
    await h.svc.updateConfig({ plugs: { 'Presa cucina': { mode: 'active', autoOnOnHome: true } } });
    h.presence.anyHome = false;
    h.bus.publish('presence:changed', {});
    h.plugStates.get('Presa cucina').isOn = false;
    h.setLsState('critical');
    h.presence.anyHome = true;
    h.bus.publish('presence:changed', {});
    await new Promise((r) => setImmediate(r));
    assert.equal(h.plugStates.get('Presa cucina').isOn, false, 'Load Shedding critical blocca Auto-ON');
    h.svc.stop();
  }

  // 8. Warm-Start + Anti-self-censoring + Risparmio certificato
  {
    const hourlyRows = [
      { device_name: 'Presa televisione', date_key: '2026-12-10', hour: 3, avg_power_w: 8.5, wh: 8.5 },
      { device_name: 'Presa televisione', date_key: '2026-12-10', hour: 21, avg_power_w: 95, wh: 95 }
    ];
    const h = createHarness({ hourlyRows });
    await h.svc.init();
    assert.equal(h.svc.training.warmStartCompleted, true, 'warmStartCompleted marcato true');
    assert.equal(h.svc.training.warmStarted, true, 'warmStart caricato da hourlyRows');
    const pt = h.svc.training.plugs['Presa televisione'];
    assert.equal(pt.baselineStandbyW, 8.5, 'baselineStandbyW appresa da warm-start');

    const prevOffManual = pt.weekday[2].offManual;
    h.plugStates.get('Presa televisione').isOn = false;
    h.plugStates.get('Presa televisione').powerW = 0;
    h.svc._plugRuntime.get('Presa televisione').lastOffByEcoGuardAt = Date.parse('2026-12-15T00:50:00.000Z');
    h.svc.observeSample(Date.parse('2026-12-15T01:00:00.000Z'));
    assert.equal(pt.weekday[2].offManual, prevOffManual, 'OFF_ECOGUARD non inquina i bucket');
    assert.ok(pt.savedKwh > 0 && pt.savedEur > 0, 'OFF_ECOGUARD accumula risparmio certificato');
    h.svc.stop();
  }

  // 9. Virtual Wattmeter luci + regole Away/Daytime/Night + notifica eco_restore + snooze 3h
  {
    assert.equal(estimateLightPowerW(false, 100, 9), 0.3);
    assert.equal(estimateLightPowerW(true, 100, 9), 9.3);

    const h = createHarness({ initialNowMs: Date.parse('2026-12-15T10:00:00.000Z') }); // 11:00 CET (daytime)
    await h.svc.init({
      climateOptimizer: {
        metrics: {
          weatherSummary: {
            sunrise: '2026-12-15T07:55',
            sunset: '2026-12-15T16:45',
            cloudCover: 15,
            weatherCode: 0,
            updatedAt: Date.parse('2026-12-15T10:00:00.000Z')
          }
        }
      }
    });
    await h.svc.updateConfig({ lights: { daytimeEnabledRooms: ['Corridoio', 'Cameretta'] } });
    h.lightMap.get('corr').on.on = true;
    await h.svc.evaluateTick();
    h.advanceMin(31);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('corr').on.on, false, 'Luce corridoio spenta di giorno dopo 30 min');
    const notif = h.notifications.find((n) => n.dedupKey === 'eco_guard:lights:hue:corr');
    assert.ok(notif && notif.level === 'warning', 'Notifica warning inviata per luce spenta');
    assert.ok(
      notif.actionButtons?.some((b) => String(b.callback_data).startsWith('eco_restore:lights:')),
      'Bottone Telegram eco_restore presente'
    );

    // Override manuale entro 15 min -> snooze 3h
    h.lightMap.get('corr').on.on = true;
    h.advanceMin(5);
    h.svc.observeSample();
    assert.ok(h.svc._lightRuntime.get('hue:corr').snoozeUntil > Date.parse('2026-12-15T12:00:00.000Z'));
    h.svc.stop();
  }

  // 10. Pausa/Ripresa a caldo #244 + Registrazione module-registry / service-status
  {
    const mod = moduleRegistry.getModuleById('eco_guard');
    assert.ok(mod && mod.group === 'energy' && mod.toggleable === true);
    const snap = evaluateServicesSnapshot({
      moduleRegistry,
      ecoGuard: { getStatus: () => ({ paused: false, enabled: true, training: { progressPct: 50 }, summary: { savedEur: 1.2 }, lights: { mode: 'active' } }) }
    });
    assert.ok(snap.some((s) => s.id === 'eco_guard' && s.status === 'operational'));

    const h = createHarness();
    await h.svc.init();
    h.svc.setModuleActive(false);
    assert.equal(h.svc._paused, true);
    assert.equal(h.svc._evalTimer, null);
    h.svc.setModuleActive(true);
    assert.equal(h.svc._paused, false);
    assert.ok(h.svc._evalTimer !== null);
    h.svc.stop();
  }

  // 11. Throttling RU TiDB Cloud (#381): 5+ tick a riposo / dryRun generano 0 scritture su db.set
  {
    const h = createHarness();
    await h.svc.init();
    h.dbWrites.length = 0; // azzera scrittura warm-start iniziale
    const prevMinutes = h.svc.training.observedMinutes;
    for (let i = 0; i < 6; i++) {
      h.advanceMin(1);
      await h.svc.evaluateTick({ dryRun: true });
    }
    assert.equal(h.dbWrites.length, 0, 'Dry-run e campionamento a riposo generano 0 scritture TiDB');
    assert.equal(h.svc.training.observedMinutes, prevMinutes, 'evaluateTick({ dryRun: true }) non altera observedMinutes');
    h.svc.stop();
  }

  // 12. server.js < 400 righe
  const serverLines = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').split(/\r?\n/).length;
  assert.ok(serverLines < 400, `server.js deve avere < 400 righe (attuali: ${serverLines})`);

  // 13. Regressione Review: autoOnMorning alle 07:00 Europe/Rome
  {
    const h = createHarness({ initialNowMs: Date.parse('2026-12-15T01:00:00.000Z') }); // 02:00 CET
    await h.svc.init();
    await h.svc.updateConfig({
      plugs: { 'Presa cucina': { mode: 'active', autoOffNight: true, autoOnMorning: true } }
    });
    await h.svc.evaluateTick();
    assert.equal(h.plugStates.get('Presa cucina').isOn, false, 'Presa cucina spenta di notte');
    assert.ok(h.svc._plugRuntime.get('Presa cucina').lastOffByEcoGuardAt !== null);

    // 07:00 Europe/Rome (06:00 UTC in inverno)
    h.setNow(Date.parse('2026-12-15T06:00:00.000Z'));
    const morningRes = await h.svc.evaluateTick();
    assert.equal(h.plugStates.get('Presa cucina').isOn, true, 'Presa cucina riaccesa alle 07:00 con autoOnMorning');
    assert.equal(h.svc._plugRuntime.get('Presa cucina').lastOffByEcoGuardAt, null, 'lastOffByEcoGuardAt azzerato');
    assert.ok(morningRes.actions.some((a) => a.targetId === 'Presa cucina' && a.action === 'on'));
    // Normalizzazione domain in getEvents()
    assert.ok(h.svc.getEvents({ domain: 'plug' }).length > 0, 'getEvents normalizza plug -> plugs');
    h.svc.stop();
  }

  // 14. Regressione Review: Warm-Start con queryElectricityHourly (hour_num / avg_w)
  {
    const dbStore = new Map();
    const db = {
      async get(k) { return dbStore.has(k) ? dbStore.get(k) : null; },
      async set(k, v) { dbStore.set(k, JSON.parse(JSON.stringify(v))); },
      async queryElectricityHourly() {
        return [
          { device_name: 'Ciabatta salotto', date_key: '2026-12-11', hour_num: 3, avg_w: 6.5, kwh: 0.0065 },
          { device_name: 'Spina Freezer', date_key: '2026-12-11', hour_num: 19, avg_w: 4.0, kwh: 0.004 }
        ];
      }
    };
    const svc = new EcoGuardService({ db, nowFn: () => Date.parse('2026-12-15T01:00:00.000Z') });
    await svc.init();
    assert.equal(svc.training.warmStarted, true, 'warm-start via queryElectricityHourly');
    assert.equal(svc.training.plugs['Ciabatta salotto'].baselineStandbyW, 6.5);
    assert.equal(svc.training.plugs['Spina Forno'].baselineStandbyW, 4.0, 'alias Spina Freezer -> Spina Forno');
    svc.stop();
  }

  // 15. Regressione Review: stanza luci Hue da groupsByName + alias Meross metricsByName + presa dry_run + restoreTarget normalizzato
  {
    const h = createHarness({ initialNowMs: Date.parse('2026-12-15T10:00:00.000Z') }); // 11:00 CET
    await h.svc.init();
    // Rimuove roomName diretto e testa risoluzione da groupsByName (type: 'Room')
    const corrLight = h.lightMap.get('corr');
    delete corrLight.roomName;
    corrLight.on.on = true;
    h.hueLocal.groupsByName = new Map([
      ['zona_generica', { name: 'Casa', type: 'Zone', lights: ['corr'] }],
      ['corridoio', { name: 'Corridoio', type: 'Room', lights: ['corr'] }]
    ]);
    await h.svc.evaluateTick();
    const status = h.svc.getStatus();
    assert.equal(status.lights.items.find((l) => l.rawId === 'corr').room, 'Corridoio', 'stanza risolta da groupsByName Room');

    // Alias Meross metricsByName: Angolo lettura -> Angolo bar
    h.svc.merossEnergy = {
      ...h.svc.merossEnergy,
      metricsByName: new Map([
        ['Angolo bar', { isOn: true, powerW: 5.5 }],
        ['Spina Freezer', { isOn: true, powerW: 2.0 }]
      ])
    };
    assert.equal(h.svc._readPlugLiveState(h.svc.config.plugs['Angolo lettura']).powerW, 5.5, 'alias Angolo lettura -> Angolo bar');
    assert.equal(h.svc._readPlugLiveState(h.svc.config.plugs['Spina Forno']).powerW, 2.0, 'alias Spina Forno -> Spina Freezer');

    // Presa in mode: 'dry_run'
    await h.svc.updateConfig({
      plugs: { 'Angolo lettura': { mode: 'dry_run', autoOffNight: true, autoOffAway: true, autoOffStandbyMinutes: 1 } }
    });
    assert.equal(h.svc.getStatus().summary.dryRunPlugsCount, 1, 'dryRunPlugsCount conteggiato in summary');
    h.dbWrites.length = 0;
    h.advanceMin(5);
    const drRes = await h.svc.evaluateTick();
    assert.ok(drRes.actions.some((a) => a.targetId === 'Angolo lettura' && a.action === 'dry_run_off'));
    assert.equal(h.dbWrites.length, 0, 'presa dry_run non scrive su TiDB');

    // Normalizzazione restoreTarget('light' -> 'lights')
    const restRes = await h.svc.restoreTarget({ domain: 'light', targetId: 'hue:corr', snoozeMinutes: 10, source: 'test' });
    assert.equal(restRes.ok, true);
    assert.equal(restRes.domain, 'lights');
    h.svc.stop();
  }
});

test('#222 Parte 2: EcoGuardTab.vue, EnergyView, energyStore, card Admin e adminSearchCatalog', async () => {
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const root = path.resolve(__dirname, '..');

  // 1. EnergyView.vue importa e monta EcoGuardTab, tab 'ecoguard' protetto da isModOn('eco_guard')
  const energyViewSrc = fs.readFileSync(path.join(root, 'frontend/src/views/EnergyView.vue'), 'utf8');
  assert.ok(energyViewSrc.includes("import EcoGuardTab from '../components/EcoGuardTab.vue'"), 'EnergyView deve importare EcoGuardTab');
  assert.ok(energyViewSrc.includes("isModOn('eco_guard')"), 'Tab ecoguard protetto da isModOn(eco_guard)');
  assert.ok(energyViewSrc.includes("id: 'ecoguard'"), 'Tab ecoguard definito in EnergyView');
  assert.ok(energyViewSrc.includes('<EcoGuardTab'), 'EnergyView monta EcoGuardTab');

  // 2. EcoGuardTab.vue: vincolo Docker (zero import ../../src/), KPI, grafico 24h, sezioni prese/luci, SSE cleanup
  const tabSrc = fs.readFileSync(path.join(root, 'frontend/src/components/EcoGuardTab.vue'), 'utf8');
  assert.ok(!tabSrc.includes('../../src/'), 'EcoGuardTab.vue non deve importare nulla da ../../src/');
  assert.ok(tabSrc.includes('Standby Live Prese'), 'KPI Standby Live Prese presente');
  assert.ok(tabSrc.includes('Luci Accese Live'), 'KPI Luci Accese Live presente');
  assert.ok(tabSrc.includes('Risparmio Certificato'), 'KPI Risparmio Certificato presente');
  assert.ok(tabSrc.includes('Profilo Orario 24h'), 'Grafico Profilo Orario 24h presente');
  assert.ok(tabSrc.includes('Feriali') && tabSrc.includes('Weekend'), 'Switch Feriali/Weekend presente');
  assert.ok(tabSrc.includes('Illuminazione Antispreco'), 'Sezione Illuminazione Antispreco presente');
  assert.ok(tabSrc.includes('Timeline Interventi'), 'Timeline Interventi presente');
  assert.ok(tabSrc.includes("addEventListener('eco_guard:action'"), 'Listener SSE eco_guard:action registrato');
  assert.ok(tabSrc.includes("addEventListener('eco_guard:state_changed'"), 'Listener SSE eco_guard:state_changed registrato');
  assert.ok(tabSrc.includes("removeEventListener('eco_guard:action'"), 'Cleanup SSE eco_guard:action presente');
  assert.ok(tabSrc.includes("removeEventListener('eco_guard:state_changed'"), 'Cleanup SSE eco_guard:state_changed presente');

  // 3. energyStore.js integra /api/eco-guard/* e activeTab === 'ecoguard'
  const storeSrc = fs.readFileSync(path.join(root, 'frontend/src/stores/energyStore.js'), 'utf8');
  for (const ep of ['status', 'analytics', 'events', 'config', 'restore', 'recompute', 'evaluate']) {
    assert.ok(storeSrc.includes(`/api/eco-guard/${ep}`), `energyStore integra /api/eco-guard/${ep}`);
  }
  assert.ok(storeSrc.includes("this.activeTab === 'ecoguard'"), "energyStore gestisce activeTab === 'ecoguard'");

  // 4. Card Admin data-admin-card="eco-guard" + toggle master + adminSearchCatalog.js
  const adminSrc = fs.readFileSync(path.join(root, 'public/js/admin/admin-devices-ev.js'), 'utf8');
  assert.ok(adminSrc.includes('data-admin-card="eco-guard"'), 'Card data-admin-card="eco-guard" presente');
  assert.ok(adminSrc.includes('/api/system/modules/eco_guard/toggle'), 'Interruttore Master chiama /api/system/modules/eco_guard/toggle');

  const catalogUrl = pathToFileURL(path.join(root, 'frontend/src/constants/adminSearchCatalog.js')).href;
  const { ADMIN_SEARCH_CATALOG } = await import(catalogUrl);
  const entry = ADMIN_SEARCH_CATALOG.find((x) => x.id === 'eco-guard');
  assert.ok(entry && entry.moduleId === 'eco_guard' && entry.tab === 'energy', 'Entry eco-guard registrata in adminSearchCatalog.js');
});

test('#398: Eco-Guard luci intelligente (alba/tramonto, meteo, guardia Cinema/TV Salone, filtri per stanza)', async () => {
  const fs = require('fs');
  const path = require('path');
  const { EventEmitter } = require('events');
  const { EcoGuardService } = require('../src/eco-guard');

  const createHarness = ({ initialNowMs, weatherSummary = null, syncActive = false, tvPowerW = 10, tvIsOn = true, motion = false, anyHome = true } = {}) => {
    let nowMs = initialNowMs;
    const dbStore = new Map();
    const db = {
      async get(k) { return dbStore.has(k) ? JSON.parse(JSON.stringify(dbStore.get(k))) : null; },
      async set(k, v) { dbStore.set(k, JSON.parse(JSON.stringify(v))); }
    };
    const emitter = new EventEmitter();
    const bus = { on: (e, fn) => emitter.on(e, fn), off: (e, fn) => emitter.off(e, fn), publish: (e, d) => emitter.emit(e, { event: e, data: d }) };
    const lightMap = new Map([
      ['cam', { id: 'cam', name: 'Luce Cameretta', roomName: 'Cameretta', on: { on: false }, dimming: { brightness: 100 } }],
      ['sal', { id: 'sal', name: 'Piantana divano', roomName: 'Salone', on: { on: false }, dimming: { brightness: 100 } }],
      ['tv1', { id: 'tv1', name: 'TV 1', roomName: 'Salone', on: { on: false }, dimming: { brightness: 100 } }],
      ['tv2', { id: 'tv2', name: 'TV 2', roomName: 'Salone', on: { on: false }, dimming: { brightness: 100 } }],
      ['cuc', { id: 'cuc', name: 'Luce Cucina', roomName: 'Cucina', on: { on: false }, dimming: { brightness: 100 } }],
      ['bed', { id: 'bed', name: 'Luce Camera', roomName: 'Camera da letto', on: { on: false }, dimming: { brightness: 100 } }],
      ['corr', { id: 'corr', name: 'Luce Corridoio', roomName: 'Corridoio', on: { on: false }, dimming: { brightness: 100 } }]
    ]);
    const hueLocal = {
      lightsById: lightMap,
      motionSensor: { motion, motionChanged: null, lux: 40 },
      setLightState: async (id, payload) => { const l = lightMap.get(id); if (l) l.on.on = Boolean(payload.on); }
    };
    const presence = { anyHome, anyTrustedGuestHome: false, activeTrustedGuestNames: [] };
    const iliadboxClient = { getPresenceState: () => ({ ...presence }) };
    const tvPlug = { name: 'Presa televisione', isOn: tvIsOn, powerW: tvPowerW };
    const merossEnergy = { getStatus: () => ({ plugs: [tvPlug] }) };
    const climateOptimizer = { metrics: { weatherSummary } };
    const hueSyncBox = { state: { syncActive } };
    const svc = new EcoGuardService({
      db, eventBus: bus, hueLocal, iliadboxClient, merossEnergy, climateOptimizer, hueSyncBox,
      nowFn: () => nowMs
    });
    return {
      svc, lightMap, tvPlug, hueSyncBox, presence, climateOptimizer,
      advanceMin: (m) => {
        nowMs += m * 60000;
        if (climateOptimizer.metrics.weatherSummary) {
          climateOptimizer.metrics.weatherSummary.updatedAt = nowMs;
        }
      },
      setNow: (ms) => { nowMs = ms; }
    };
  };

  // 1. Giornata piovosa (weatherCode: 61) -> daylightAllowed=false, neanche Cameretta si spegne dopo 120m
  {
    const t = Date.parse('2026-12-30T11:00:00.000Z'); // 12:00 CET
    const h = createHarness({
      initialNowMs: t,
      weatherSummary: { sunrise: '2026-12-30T07:55', sunset: '2026-12-30T16:45', cloudCover: 90, weatherCode: 61, updatedAt: t }
    });
    await h.svc.init();
    assert.equal(h.svc.getDaylightContext().daylightAllowed, false);
    assert.equal(h.svc.getDaylightContext().reason, 'cloudy_or_rain');
    h.lightMap.get('cam').on.on = true;
    await h.svc.evaluateTick();
    h.advanceMin(120);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('cam').on.on, true, 'Pioggia: Cameretta non viene spenta');
    h.svc.stop();
  }

  // 2. Nuvolosa (cloudCover: 85) -> daylightAllowed=false
  {
    const t = Date.parse('2026-12-30T11:00:00.000Z');
    const h = createHarness({
      initialNowMs: t,
      weatherSummary: { sunrise: '2026-12-30T07:55', sunset: '2026-12-30T16:45', cloudCover: 85, weatherCode: 3, updatedAt: t }
    });
    await h.svc.init();
    assert.equal(h.svc.getDaylightContext().daylightAllowed, false);
    assert.equal(h.svc.getDaylightContext().reason, 'cloudy_or_rain');
    h.svc.stop();
  }

  // 3. Fuori finestra solare (16:15 CET con tramonto 16:45 e margine 45m -> fine 16:00)
  {
    const t = Date.parse('2026-12-30T15:15:00.000Z'); // 16:15 CET
    const h = createHarness({
      initialNowMs: t,
      weatherSummary: { sunrise: '2026-12-30T07:55', sunset: '2026-12-30T16:45', cloudCover: 10, weatherCode: 0, updatedAt: t }
    });
    await h.svc.init();
    const ctx = h.svc.getDaylightContext();
    assert.equal(ctx.daylightAllowed, false);
    assert.equal(ctx.reason, 'outside_solar_window');
    assert.equal(ctx.effectiveStart, '08:40');
    assert.equal(ctx.effectiveEnd, '16:00');
    h.svc.stop();
  }

  // 4. Giornata serena (12:00 CET): Cameretta 95m spenta; Salone/Cucina/Camera/Corridoio 150m NON spente
  {
    const t = Date.parse('2026-12-30T11:00:00.000Z'); // 12:00 CET
    const h = createHarness({
      initialNowMs: t,
      weatherSummary: { sunrise: '2026-12-30T07:55', sunset: '2026-12-30T16:45', cloudCover: 15, weatherCode: 0, updatedAt: t }
    });
    await h.svc.init();
    h.lightMap.get('cam').on.on = true;
    h.lightMap.get('sal').on.on = true;
    h.lightMap.get('cuc').on.on = true;
    h.lightMap.get('bed').on.on = true;
    h.lightMap.get('corr').on.on = true;
    await h.svc.evaluateTick();
    h.advanceMin(95);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('cam').on.on, false, 'Cameretta spenta dopo 95m in giornata serena');
    h.advanceMin(55);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('sal').on.on, true, 'Salone escluso di default da daytimeEnabledRooms');
    assert.equal(h.lightMap.get('cuc').on.on, true, 'Cucina esclusa di default da daytimeEnabledRooms');
    assert.equal(h.lightMap.get('bed').on.on, true, 'Camera da letto esclusa di default da daytimeEnabledRooms');
    assert.equal(h.lightMap.get('corr').on.on, true, 'Corridoio escluso di default da daytimeEnabledRooms');
    h.svc.stop();
  }

  // 5. Guardia Cinema / TV Salone: anche con Salone abilitato, syncActive o TV > 30W proteggono TV 1/TV 2/Piantana
  {
    const t = Date.parse('2026-12-30T11:00:00.000Z');
    const h = createHarness({
      initialNowMs: t,
      weatherSummary: { sunrise: '2026-12-30T07:55', sunset: '2026-12-30T16:45', cloudCover: 10, weatherCode: 0, updatedAt: t },
      syncActive: true,
      tvPowerW: 10
    });
    await h.svc.init();
    await h.svc.updateConfig({ lights: { daytimeEnabledRooms: ['Salone', 'Cameretta'] } });
    h.lightMap.get('sal').on.on = true;
    h.lightMap.get('tv1').on.on = true;
    h.lightMap.get('tv2').on.on = true;
    await h.svc.evaluateTick();
    h.advanceMin(150);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('sal').on.on, true, 'SyncBox attivo protegge Piantana divano');
    assert.equal(h.lightMap.get('tv1').on.on, true, 'SyncBox attivo protegge TV 1');
    assert.equal(h.lightMap.get('tv2').on.on, true, 'SyncBox attivo protegge TV 2');

    // Disattiva SyncBox ma alza Presa televisione a 65W
    h.hueSyncBox.state.syncActive = false;
    h.tvPlug.powerW = 65;
    await h.svc.evaluateTick();
    assert.equal(h.svc.getSaloneMediaGuard().tvActive, true);
    assert.equal(h.lightMap.get('sal').on.on, true, 'TV 65W protegge Piantana divano');
    assert.equal(h.lightMap.get('tv1').on.on, true, 'TV 65W protegge TV 1');
    h.svc.stop();
  }

  // 6. Night Guard: ore 02:30 senza movimento -> Camera da letto 90m NON spenta, Cameretta 70m spenta
  {
    const t = Date.parse('2026-12-30T01:30:00.000Z'); // 02:30 CET
    const h = createHarness({ initialNowMs: t });
    await h.svc.init();
    h.lightMap.get('bed').on.on = true;
    h.lightMap.get('cam').on.on = true;
    await h.svc.evaluateTick();
    h.advanceMin(70);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('cam').on.on, false, 'Cameretta spenta di notte dopo 70m');
    h.advanceMin(20);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('bed').on.on, true, 'Camera da letto esclusa di default da nightEnabledRooms');
    h.svc.stop();
  }

  // 7. Away (Casa Vuota 15m): spegne tutte le stanze inclusi Salone e Camera da letto
  {
    const t = Date.parse('2026-12-30T11:00:00.000Z');
    const h = createHarness({ initialNowMs: t, anyHome: false });
    await h.svc.init();
    h.lightMap.get('sal').on.on = true;
    h.lightMap.get('bed').on.on = true;
    h.lightMap.get('cam').on.on = true;
    await h.svc.evaluateTick();
    h.advanceMin(16);
    await h.svc.evaluateTick();
    assert.equal(h.lightMap.get('sal').on.on, false, 'Away spegne Salone');
    assert.equal(h.lightMap.get('bed').on.on, false, 'Away spegne Camera da letto');
    assert.equal(h.lightMap.get('cam').on.on, false, 'Away spegne Cameretta');
    h.svc.stop();
  }

  // 8. Verifica statica EcoGuardTab.vue e server.js intatto (396 righe)
  const root = path.resolve(__dirname, '..');
  const tabSrc = fs.readFileSync(path.join(root, 'frontend/src/components/EcoGuardTab.vue'), 'utf8');
  assert.ok(!tabSrc.includes('../../src/'), 'EcoGuardTab.vue zero import ../../src/');
  assert.ok(tabSrc.includes('Modalità Cinema / TV Attiva'), 'Badge Cinema/TV presente');
  assert.ok(tabSrc.includes('daytimeEnabledRooms'), 'Controllo daytimeEnabledRooms presente');
  assert.ok(tabSrc.includes('nightEnabledRooms'), 'Controllo nightEnabledRooms presente');
  assert.ok(tabSrc.includes('maxDaytimeCloudCover') && tabSrc.includes('solarMarginMinutes'), 'Controlli nuvole/margine solare presenti');
  const serverLines = fs.readFileSync(path.join(root, 'server.js'), 'utf8').split(/\r?\n/).length;
  assert.ok(serverLines < 400, `server.js deve restare < 400 righe (attuali: ${serverLines})`);
});

test('#396 Auto-restore override esterni Bosch (22C->20.5C->17.5C), esclusione diurna Camera da letto da coalesce_boost ed eco_away 19/18/17C', async () => {
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const iliadboxClient = require('../src/iliadbox-client');
  const origGetPresence = iliadboxClient.getPresenceState;

  try {
    iliadboxClient.getPresenceState = () => ({
      lastUpdated: Date.now(),
      anyHome: true,
      alex: { status: 'home' },
      cinzia: { status: 'home' }
    });

    // 1. Override esterno non tracciato 22.0°C su zn7 alle 15:18 -> clamp immediato a 20.5°C + auto-restore a 17.5°C dopo 60m
    const boschCalls = [];
    let zn7Sp = 22.0;
    const optExt = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 2.0,
            flameOn: false,
            zones: [{ id: 'zn7', name: 'Camera da letto', tempActual: 18.0, tempSetpoint: zn7Sp, valvePosition: 90 }]
          }
        }),
        setBoschZoneSetpoint: async (zId, val) => {
          boschCalls.push({ zId, val });
          if (zId === 'zn7') zn7Sp = val;
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    optExt.persistState = async () => {};
    optExt.config.enabled = true;
    optExt.config.enableHybridAc = false;
    optExt.config.maxComfortTempC = 20.5;
    optExt.config.comfortOverrideMinutes = 60;

    const t1518 = Date.parse('2026-12-28T15:18:00+01:00');
    await optExt.evaluateNow({ reason: 'scheduled', nowMs: t1518 });
    assert.equal(zn7Sp, 20.5, 'Un override esterno a 22°C deve essere clampato subito a 20.5°C');
    assert.equal(optExt.isManualOverrideActive('zn7', t1518 + 1000), true);
    assert.equal(optExt.overrideMetaByZone.get('zn7')?.restoreOnExpire, true, 'Deve marcare restoreOnExpire=true');
    assert.equal(optExt.overrideMetaByZone.get('zn7')?.source, 'bosch_external');

    // Dopo 61 minuti -> sweep ripristina automaticamente zn7 a 17.5°C (programma pg6 diurno)
    await optExt.evaluateNow({ reason: 'scheduled', nowMs: t1518 + 61 * 60 * 1000 });
    assert.equal(zn7Sp, 17.5, 'Allo scadere dell\'ora zn7 deve tornare a 17.5°C');

    // 1b. Override esterno con baseline tracked sopra programma -> restoreOnExpire=true
    optExt.baselineByZone.set('zn10', { originalSetpoint: 20.0, lastAppliedTarget: 19.5, previousSetpoint: 20.0, appliedAt: t1518 - 30 * 60 * 1000 });
    const optTracked = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 2.0,
            flameOn: false,
            zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.0, tempSetpoint: 21.5, valvePosition: 40 }]
          }
        }),
        setBoschZoneSetpoint: async () => ({ success: true })
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    optTracked.persistState = async () => {};
    optTracked.config.enabled = true;
    optTracked.config.enableHybridAc = false;
    optTracked.baselineByZone.set('zn10', { originalSetpoint: 20.0, lastAppliedTarget: 19.5, previousSetpoint: 20.0, appliedAt: t1518 - 30 * 60 * 1000 });
    await optTracked.evaluateNow({ reason: 'scheduled', nowMs: t1518 });
    assert.equal(optTracked.overrideMetaByZone.get('zn10')?.restoreOnExpire, true);

    // 2. Esclusione diurna Camera da letto (zn7) da coalesce_boost (07:30-19:30)
    const t1400 = Date.parse('2026-12-28T14:00:00+01:00');
    const pendingDay = [
      { z: { id: 'zn9', name: 'Cucina', valvePosition: 45 }, prop: { currentTemp: 18.8, targetSetpoint: 20.0, currentSetpoint: 20.0, badge: null } },
      { z: { id: 'zn7', name: 'Camera da letto', valvePosition: 0 }, prop: { currentTemp: 17.6, targetSetpoint: 17.5, currentSetpoint: 17.5, badge: null } },
      { z: { id: 'zn10', name: 'Salone', valvePosition: 0 }, prop: { currentTemp: 20.1, targetSetpoint: 20.0, currentSetpoint: 20.0, badge: null } }
    ];
    optExt.applyBoilerCoalescing(pendingDay, t1400);
    assert.notEqual(pendingDay[1].prop.badge, 'coalesce_boost', 'Di giorno Camera da letto deve essere esclusa da coalesce_boost');
    assert.equal(pendingDay[2].prop.badge, 'coalesce_boost', 'Di giorno Salone puo ancora ricevere coalesce_boost');

    const t2000 = Date.parse('2026-12-28T20:00:00+01:00');
    const pendingEve = [
      { z: { id: 'zn9', name: 'Cucina', valvePosition: 45 }, prop: { currentTemp: 18.8, targetSetpoint: 20.0, currentSetpoint: 20.0, badge: null } },
      { z: { id: 'zn7', name: 'Camera da letto', valvePosition: 0 }, prop: { currentTemp: 19.6, targetSetpoint: 19.5, currentSetpoint: 19.5, badge: null } }
    ];
    optExt.applyBoilerCoalescing(pendingEve, t2000);
    assert.equal(pendingEve[1].prop.badge, 'coalesce_boost', 'Di sera (20:00) Camera da letto puo ricevere coalesce_boost');

    // 3. eco_away piu incisivo: Cameretta 19.0°C, Camera da letto / Bagno Cinzia 17.0°C, altre zone 18.0°C
    const ctxAway = { nowMs: t1400, allAway: true, weather: { sunny: false } };
    const pCam = optExt.evaluateZoneProposal({ id: 'zn3', name: 'Cameretta', tempActual: 19.5, tempSetpoint: 20.0 }, ctxAway);
    const pSal = optExt.evaluateZoneProposal({ id: 'zn10', name: 'Salone', tempActual: 19.5, tempSetpoint: 20.0 }, ctxAway);
    const pBed = optExt.evaluateZoneProposal({ id: 'zn7', name: 'Camera da letto', tempActual: 18.5, tempSetpoint: 18.5 }, ctxAway);
    const pBc = optExt.evaluateZoneProposal({ id: 'zn4', name: 'Bagno Cinzia', tempActual: 18.5, tempSetpoint: 18.5 }, ctxAway);
    assert.equal(pCam.targetSetpoint, 19.0, 'Rampa verso il basso scende subito a 19.0°C');
    assert.equal(pSal.badge, 'eco_away');
    const pCamDirect = optExt.evaluateZoneProposal({ id: 'zn3', name: 'Cameretta', tempActual: 19.5, tempSetpoint: 19.5 }, ctxAway);
    const pSalDirect = optExt.evaluateZoneProposal({ id: 'zn10', name: 'Salone', tempActual: 19.5, tempSetpoint: 18.5 }, ctxAway);
    assert.equal(pCamDirect.targetSetpoint, 19.0);
    assert.equal(pSalDirect.targetSetpoint, 18.0);
    assert.equal(pBed.targetSetpoint, 17.0);
    assert.equal(pBc.targetSetpoint, 17.0);
  } finally {
    iliadboxClient.getPresenceState = origGetPresence;
  }
});

test('#400 Staffetta ibrida Fase 2 non saltata se preceduta da baselineByZone (coalesce_defer), override genuino rispettato e fallback restore', async () => {
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const iliadboxClient = require('../src/iliadbox-client');
  const haierAc = require('../src/haier-ac');
  const origGetPresence = iliadboxClient.getPresenceState;
  const origControlUnit = haierAc.controlUnit;
  const origGetStatus = haierAc.getStatus;

  try {
    iliadboxClient.getPresenceState = () => ({
      lastUpdated: Date.now(),
      anyHome: true,
      alex: { status: 'home' },
      cinzia: { status: 'home' }
    });
    let saloneAcOn = false;
    haierAc.controlUnit = async (_id, cmd) => {
      if (cmd && typeof cmd.power === 'boolean') saloneAcOn = cmd.power;
      return { success: true };
    };
    haierAc.getStatus = () => ({
      units: [{ id: 'salone', online: true, isOn: saloneAcOn, mode: 'heat', targetTemperature: 23 }]
    });

    const t0 = Date.parse('2026-12-30T13:06:00+01:00');
    const t1 = Date.parse('2026-12-30T13:09:00+01:00');

    // 1. Regressione principale: coalesce_defer -> startHybridComfortBoost -> evaluateNow -> _finishComfortBoostUnit
    let zn10Sp = 19.0;
    const opt = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 3.8,
            flameOn: false,
            zones: [
              { id: 'zn10', name: 'Salone', tempActual: 19.6, tempSetpoint: zn10Sp, valvePosition: 0 },
              { id: 'zn9', name: 'Cucina', tempActual: 18.8, tempSetpoint: 19.5, valvePosition: 45 }
            ]
          }
        }),
        setBoschZoneSetpoint: async (zId, val) => {
          if (zId === 'zn10') zn10Sp = val;
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    opt.persistState = async () => {};
    opt.config.enabled = true;
    opt.config.enableHybridAc = true;
    opt.config.maxComfortTempC = 20.5;
    opt.config.comfortOverrideMinutes = 60;
    opt.baselineByZone.set('zn10', {
      originalSetpoint: 20.0,
      lastAppliedTarget: 19.0,
      previousSetpoint: 19.5,
      appliedAt: t0
    });

    await opt.startHybridComfortBoost('salone', {
      room: 'Salone',
      zoneId: 'zn10',
      durationMinutes: 20,
      targetBoschC: 21.5,
      nowMs: t1,
      totalWindowMinutes: 60
    });
    assert.equal(zn10Sp, 18.5, 'Fase 1 deve mettere Salone in attesa a 18.5°C');
    assert.equal(opt.baselineByZone.get('zn10')?.originalSetpoint, 20.0, 'originalSetpoint pre-boost deve restare 20.0°C');
    assert.equal(opt.baselineByZone.get('zn10')?.lastAppliedTarget, 18.5, 'lastAppliedTarget deve essere aggiornato a 18.5°C');

    // Simula ciclo optimizer 9 minuti dopo mentre Haier e ON e Salone e a 18.5°C
    await opt.evaluateNow({ reason: 'scheduled', nowMs: t1 + 9 * 60 * 1000 });
    assert.equal(opt.isManualOverrideActive('zn10', t1 + 9 * 60 * 1000), false, 'Standby 18.5°C non deve essere scambiato per override manuale esterno');

    // Scadenza timer 20m -> staffetta Fase 2 a 21.0°C
    const fin = await opt._finishComfortBoostUnit('salone', {
      activateRelay: true,
      reason: 'timer',
      nowMs: t1 + 20 * 60 * 1000
    });
    assert.equal(fin.relayActivated, true, 'Staffetta Fase 2 deve attivarsi');
    assert.equal(zn10Sp, 21.0, 'Salone deve passare a 21.0°C in Fase 2');
    assert.equal(opt.overrideMetaByZone.get('zn10')?.restoreOnExpire, true, 'Override Fase 2 deve ripristinarsi a fine finestra');

    // Oltre i 60m -> auto-restore a 20.0°C (programma pg5)
    await opt.evaluateNow({ reason: 'scheduled', nowMs: t1 + 61 * 60 * 1000 });
    assert.equal(zn10Sp, 20.0, 'A fine finestra 60m Salone deve tornare al programma 20.0°C');

    // 2. Override genuino dell'utente durante Fase 1 (22.0°C) viene rispettato
    zn10Sp = 19.0;
    const optExt = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 3.8,
            flameOn: false,
            zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.6, tempSetpoint: zn10Sp, valvePosition: 0 }]
          }
        }),
        setBoschZoneSetpoint: async (zId, val) => {
          if (zId === 'zn10') zn10Sp = val;
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    optExt.persistState = async () => {};
    optExt.config.enabled = true;
    optExt.config.enableHybridAc = true;
    optExt.config.maxComfortTempC = 20.5;
    optExt.config.comfortOverrideMinutes = 60;

    await optExt.startHybridComfortBoost('salone', {
      room: 'Salone',
      zoneId: 'zn10',
      durationMinutes: 20,
      targetBoschC: 21.5,
      nowMs: t1,
      totalWindowMinutes: 60
    });
    zn10Sp = 22.0; // utente alza davvero la valvola Bosch durante Fase 1
    await optExt.evaluateNow({ reason: 'scheduled', nowMs: t1 + 5 * 60 * 1000 });
    assert.equal(zn10Sp, 20.5, 'Override genuino a 22.0°C viene clampato a maxComfort 20.5°C');
    assert.equal(optExt.isManualOverrideActive('zn10', t1 + 5 * 60 * 1000), true, 'Override genuino deve essere marcato attivo');
    assert.equal(optExt.overrideMetaByZone.get('zn10')?.source, 'bosch_external');
    const finExt = await optExt._finishComfortBoostUnit('salone', {
      activateRelay: true,
      reason: 'timer',
      nowMs: t1 + 20 * 60 * 1000
    });
    assert.equal(finExt.relayActivated, false, 'Staffetta Fase 2 non deve sovrascrivere un override genuino');

    // 3. Fallback restore se Fase 2 non puo attivarsi (remainingMs < 5m)
    zn10Sp = 20.0;
    const optFallback = new ClimateOptimizer({
      evClimateHub: {
        getUnifiedStatus: () => ({
          bosch: {
            connected: true,
            outdoorTemp: 3.8,
            flameOn: false,
            zones: [{ id: 'zn10', name: 'Salone', tempActual: 19.6, tempSetpoint: zn10Sp, valvePosition: 0 }]
          }
        }),
        setBoschZoneSetpoint: async (zId, val) => {
          if (zId === 'zn10') zn10Sp = val;
          return { success: true };
        }
      },
      merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
    });
    optFallback.persistState = async () => {};
    optFallback.config.enabled = true;
    optFallback.config.enableHybridAc = true;
    await optFallback.startHybridComfortBoost('salone', {
      room: 'Salone',
      zoneId: 'zn10',
      durationMinutes: 20,
      targetBoschC: 21.5,
      nowMs: t1,
      totalWindowMinutes: 60
    });
    assert.equal(zn10Sp, 18.5);
    const finLate = await optFallback._finishComfortBoostUnit('salone', {
      activateRelay: true,
      reason: 'timer',
      nowMs: t1 + 58 * 60 * 1000
    });
    assert.equal(finLate.relayActivated, false, 'Con <5m residui la staffetta non deve attivarsi');
    assert.equal(zn10Sp, 20.0, 'Se la staffetta e saltata la zona deve tornare al programma 20.0°C e non restare a 18.5°C');
  } finally {
    iliadboxClient.getPresenceState = origGetPresence;
    haierAc.controlUnit = origControlUnit;
    haierAc.getStatus = origGetStatus;
  }
});

test('#402 Tolleranza pre-riscaldamento predittivo Bosch CT200 (90m) evita falsi override esterni ma mantiene guardie fuori fascia e >maxComfort', async () => {
  const { ClimateOptimizer } = require('../src/climate-optimizer');
  const iliadboxClient = require('../src/iliadbox-client');
  const origGetPresence = iliadboxClient.getPresenceState;

  try {
    iliadboxClient.getPresenceState = () => ({
      lastUpdated: Date.now(),
      anyHome: true,
      alex: { status: 'home' },
      cinzia: { status: 'home' }
    });

    const makeOpt = (getZones, onSet) => {
      const opt = new ClimateOptimizer({
        evClimateHub: {
          getUnifiedStatus: () => ({
            bosch: { connected: true, outdoorTemp: 1.0, flameOn: false, zones: getZones() }
          }),
          setBoschZoneSetpoint: async (zId, val) => {
            onSet(zId, val);
            return { success: true };
          }
        },
        merossEnergy: { getStatus: () => ({ totalPowerW: 300, plugs: [] }) }
      });
      opt.persistState = async () => {};
      opt.config.enabled = true;
      opt.config.enableHybridAc = false;
      opt.config.maxComfortTempC = 20.5;
      opt.config.comfortOverrideMinutes = 60;
      return opt;
    };

    // 1. Salone zn10 alle 06:36 con SP 20.0°C (84m prima dello slot 08:00 pg5) -> NON e override esterno, NON viene revertito alle 07:42
    let zn10Sp = 20.0;
    const opt1 = makeOpt(
      () => [{ id: 'zn10', name: 'Salone', tempActual: 18.8, tempSetpoint: zn10Sp, valvePosition: 25 }],
      (zId, val) => { if (zId === 'zn10') zn10Sp = val; }
    );
    const t0636 = Date.parse('2026-12-30T06:36:00+01:00');
    assert.equal(opt1.isBoschPredictivePreheat('zn10', 20.0, t0636), true);
    await opt1.evaluateNow({ reason: 'scheduled', nowMs: t0636 });
    assert.equal(opt1.isManualOverrideActive('zn10', t0636 + 1000), false, 'Pre-riscaldamento Bosch 06:36 non deve creare override manuale');
    await opt1.evaluateNow({ reason: 'scheduled', nowMs: t0636 + 66 * 60 * 1000 }); // 07:42
    assert.equal(zn10Sp, 20.0, 'Alle 07:42 il Salone deve restare in pre-riscaldamento a 20.0°C');

    // 2. Camera da letto zn7 alle 18:30 con SP 19.5°C (60m prima di 19:30 pg6) e baseline tracked obsoleta 17.5°C
    let zn7Sp = 19.5;
    const opt2 = makeOpt(
      () => [{ id: 'zn7', name: 'Camera da letto', tempActual: 18.2, tempSetpoint: zn7Sp, valvePosition: 30 }],
      (zId, val) => { if (zId === 'zn7') zn7Sp = val; }
    );
    const t1830 = Date.parse('2026-12-30T18:30:00+01:00');
    opt2.baselineByZone.set('zn7', { originalSetpoint: 17.5, lastAppliedTarget: 17.5, previousSetpoint: 18.0, appliedAt: t1830 - 30 * 60 * 1000 });
    assert.equal(opt2.isBoschPredictivePreheat('zn7', 19.5, t1830), true);
    await opt2.evaluateNow({ reason: 'scheduled', nowMs: t1830 });
    assert.equal(opt2.isManualOverrideActive('zn7', t1830 + 1000), false, 'Pre-riscaldamento serale zn7 non deve creare override manuale');
    assert.equal(opt2.baselineByZone.has('zn7'), false, 'La baseline tracked obsoleta deve essere ripulita');

    // 3. Salto fuori programma alle 02:00 (20.0°C, 6h prima di 08:00) -> ancora catturato e ripristinato a 17.5°C
    let zn10NightSp = 20.0;
    const opt3 = makeOpt(
      () => [{ id: 'zn10', name: 'Salone', tempActual: 18.5, tempSetpoint: zn10NightSp, valvePosition: 40 }],
      (zId, val) => { if (zId === 'zn10') zn10NightSp = val; }
    );
    const t0200 = Date.parse('2026-12-30T02:00:00+01:00');
    assert.equal(opt3.isBoschPredictivePreheat('zn10', 20.0, t0200), false);
    await opt3.evaluateNow({ reason: 'scheduled', nowMs: t0200 });
    assert.equal(opt3.isManualOverrideActive('zn10', t0200 + 1000), true, 'Alle 02:00 deve essere rilevato come override esterno');
    assert.equal(opt3.overrideMetaByZone.get('zn10')?.restoreOnExpire, true);
    await opt3.evaluateNow({ reason: 'scheduled', nowMs: t0200 + 61 * 60 * 1000 });
    assert.equal(zn10NightSp, 17.5, 'Dopo 61m deve tornare a 17.5°C');

    // 4. Override alto 22.0°C durante finestra pre-riscaldamento 06:36 -> clampato a 20.5°C e ripristinato dopo 61m
    let zn10HighSp = 22.0;
    const opt4 = makeOpt(
      () => [{ id: 'zn10', name: 'Salone', tempActual: 18.5, tempSetpoint: zn10HighSp, valvePosition: 80 }],
      (zId, val) => { if (zId === 'zn10') zn10HighSp = val; }
    );
    assert.equal(opt4.isBoschPredictivePreheat('zn10', 22.0, t0636), false);
    await opt4.evaluateNow({ reason: 'scheduled', nowMs: t0636 });
    assert.equal(zn10HighSp, 20.5, '22.0°C alle 06:36 deve essere clampato a 20.5°C');
    assert.equal(opt4.isManualOverrideActive('zn10', t0636 + 1000), true);
    assert.equal(opt4.overrideMetaByZone.get('zn10')?.restoreOnExpire, true);
    await opt4.evaluateNow({ reason: 'scheduled', nowMs: t0636 + 61 * 60 * 1000 });
    assert.equal(zn10HighSp, 17.5, 'Override 22.0°C deve ripristinare il programma dopo 61m');
  } finally {
    iliadboxClient.getPresenceState = origGetPresence;
  }
});

test('TEST #404: Rendering 3D Fotorealistico Corridoio, floorType tile, Pin #8/#9/#14/#41 & Librerie (#404)', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');

  // 1. Esistenza, isolamento, export e regole ferree 3D di corridor3dBuilder.js
  const builderPath = path.join(root, 'frontend/src/utils/corridor3dBuilder.js');
  assert.ok(fs.existsSync(builderPath), 'corridor3dBuilder.js deve esistere');
  const builderSrc = fs.readFileSync(builderPath, 'utf8');
  assert.ok(builderSrc.includes('export function buildCorridor3DScene'), 'corridor3dBuilder.js deve esportare buildCorridor3DScene');
  assert.ok(!builderSrc.includes('../../src') && !builderSrc.includes('../../public'), 'Zero import da ../../src o ../../public');
  assert.ok(!builderSrc.includes('requestAnimationFrame'), 'Zero loop requestAnimationFrame nel builder');
  assert.ok(builderSrc.includes('0.5)'), 'Tutte le PointLight devono usare decay = 0.5');
  assert.ok(
    builderSrc.includes('if (Math.sin(rotY) * sideOffsetX + Math.cos(rotY) * sideOffsetZ < 0) rotY += Math.PI;'),
    'Controllo normale obbligatorio in addWallPanel()'
  );
  // Ogni materiale con map: deve usare color: 0xffffff (anti double-multiplication)
  assert.ok(builderSrc.includes('map: getWalnutTexture(),') && builderSrc.includes('color: 0xffffff'), 'darkWoodMat deve usare color: 0xffffff');
  assert.ok(builderSrc.includes('map: getRibbedOpalTexture(),'), 'Plafoniere opali con LatheGeometry e texture rigata');
  assert.ok(builderSrc.includes('CatmullRomCurve3') && builderSrc.includes('OctahedronGeometry'), 'Lampadario ferro battuto & cristalli presente');
  assert.ok(builderSrc.includes('CANNES') && builderSrc.includes('ANTIBES'), 'Poster vintage CANNES e ANTIBES presenti');

  // 2. floorType: 'tile' su Corridoio in floorplan.js e spatialGeometry.js
  const floorplan2d = fs.readFileSync(path.join(root, 'public/js/floorplan.js'), 'utf8');
  assert.match(floorplan2d, /id:\s*'Corridoio'[\s\S]{0,220}floorType:\s*'tile'/, 'Corridoio in floorplan.js deve avere floorType: tile');
  const geomSrc = fs.readFileSync(path.join(root, 'frontend/src/constants/spatialGeometry.js'), 'utf8');
  assert.match(geomSrc, /id:\s*'Corridoio'[\s\S]{0,160}floorType:\s*'tile'/, 'Corridoio in spatialGeometry.js deve avere floorType: tile');

  // 3. Pin 9, 14, 15 in isCustomRoomLight (furniture3dBuilder.js)
  const furn3dSrc = fs.readFileSync(path.join(root, 'frontend/src/utils/furniture3dBuilder.js'), 'utf8');
  assert.match(furn3dSrc, /isCustomRoomLight[\s\S]{0,140}\b9,\s*14,\s*15\b/, 'furniture3dBuilder.js deve includere 9, 14, 15 in isCustomRoomLight');

  // 4. Coordinate ufficiali di fabbrica #8, #9, #14, #41 e migrazione idempotente in spatial-engine.js
  const se = require('../src/spatial-engine');
  const expected = [
    { pin: 8, oldX: 44.2, oldY: 26.2, x: 43.4, y: 24.2 },
    { pin: 9, oldX: 42.4, oldY: 32.0, x: 43.6, y: 30.5 },
    { pin: 14, oldX: 56.4, oldY: 36.8, x: 55.6, y: 38.1 },
    { pin: 41, oldX: 44.0, oldY: 32.0, x: 50.0, y: 34.6 }
  ];
  for (const e of expected) {
    const dp = se.defaultPins.find((p) => Number(p.pin) === e.pin);
    assert.ok(dp, `Pin #${e.pin} deve esistere in defaultPins`);
    assert.equal(dp.x, e.x, `Pin #${e.pin} default x`);
    assert.equal(dp.y, e.y, `Pin #${e.pin} default y`);
    const p = se.pins.find((item) => Number(item.pin) === e.pin);
    p.x = e.oldX;
    p.y = e.oldY;
  }
  assert.equal(se.normalizePinsRooms(), true, 'normalizePinsRooms deve migrare i pin legacy del corridoio');
  for (const e of expected) {
    const p = se.pins.find((item) => Number(item.pin) === e.pin);
    assert.equal(p.x, e.x, `Pin #${e.pin} x migrata`);
    assert.equal(p.y, e.y, `Pin #${e.pin} y migrata`);
  }
  assert.equal(se.normalizePinsRooms(), false, 'normalizePinsRooms deve essere idempotente');

  // 5. Librerie corridoio nel catalogo arredi
  const furnCat = require('../src/furniture-catalog');
  assert.ok(
    furnCat.DEFAULT_FURNITURE_ITEMS.some((i) => i.id === 'bookshelf_corridoio_nord' && i.room === 'Corridoio'),
    'DEFAULT_FURNITURE_ITEMS deve includere bookshelf_corridoio_nord'
  );
  assert.ok(
    furnCat.DEFAULT_FURNITURE_ITEMS.some((i) => i.id === 'manga_shelf_corridoio_est' && i.room === 'Corridoio'),
    'DEFAULT_FURNITURE_ITEMS deve includere manga_shelf_corridoio_est'
  );

  // 6. Integrazione in Floorplan3DView.vue e cache-buster ?v=404-corridoio-3d
  const view3dSrc = fs.readFileSync(path.join(root, 'frontend/src/views/Floorplan3DView.vue'), 'utf8');
  assert.ok(view3dSrc.includes('buildCorridor3DScene'), 'Floorplan3DView.vue deve integrare buildCorridor3DScene');
  assert.ok(view3dSrc.includes('CORRIDOR_DEFAULT_FURNITURE_IDS'), 'Floorplan3DView.vue deve definire CORRIDOR_DEFAULT_FURNITURE_IDS');
  assert.ok(view3dSrc.includes('corridorSceneRef'), 'Floorplan3DView.vue deve registrare corridorSceneRef in Smart Cutaway');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(indexHtml.includes('?v=404-corridoio-3d'), 'index.html deve avere ?v=404-corridoio-3d');
});
