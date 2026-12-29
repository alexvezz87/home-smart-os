require('dotenv').config();
const logger = require('./src/logger');
const logArchiver = require('./src/log-archiver');
logger.initConsoleInterceptor();

const http = require('http');
const https = require('https');
const net = require('net');
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const db = require('./src/db');
const auth = require('./src/auth');

const registerPublicAuthRoutes = require('./src/routes/public-auth.routes');
const registerGoogleSmartHomeRoutes = require('./src/routes/google-smarthome.routes');
const registerHueAppliancesSpatialRoutes = require('./src/routes/hue-appliances-spatial.routes');
const registerEvClimateEnergyRoutes = require('./src/routes/ev-climate-energy.routes');
const registerSecurityVisionNestRoutes = require('./src/routes/security-vision-nest.routes');
const registerMailNotificationsRoutes = require('./src/routes/mail-notifications.routes');
const registerAdminSystemRoutes = require('./src/routes/admin-system.routes');
const registerShellyRoutes = require('./src/routes/shelly');
const registerNessinoRoutes = require('./src/routes/nessino.routes');

// Protezione globale contro eccezioni o rejection non gestite in driver terzi o websocket
process.on('uncaughtException', (err) => {
  const msg = err?.message || String(err);
  console.error('⚠️ [Process uncaughtException]:', msg, err?.stack || '');
  logger.recordAudit({ level: 'error', source: 'process', action: 'uncaughtException', message: msg });
  try { db.addLog('system_error', `uncaughtException: ${msg}`, { stack: logger.sanitizeForLog(err?.stack || '') }).catch(() => {}); } catch (_) {}
});
process.on('unhandledRejection', (reason) => {
  const msg = reason?.message || String(reason);
  console.error('⚠️ [Process unhandledRejection]:', msg);
  logger.recordAudit({ level: 'error', source: 'process', action: 'unhandledRejection', message: msg });
  try { db.addLog('system_error', `unhandledRejection: ${msg}`).catch(() => {}); } catch (_) {}
});

const app = express();
app.set('trust proxy', 1);
const httpServer = http.createServer(app);
const { proxy, scriptUrl } = require('rtsp-relay')(app, httpServer);
const PORT = process.env.PORT || 3000;

function getRequestBaseUrl(req) {
  const rawProto = req?.get?.('x-forwarded-proto') || req?.protocol || 'https';
  const proto = String(rawProto).split(',')[0].trim() || 'https';
  const host = req?.get?.('host');
  if (host) return `${proto}://${host}`;
  return (process.env.APP_URL || 'https://home.alexsoluzioniweb.it').replace(/\/+$/, '');
}

// Oggetto condiviso passato ai router modulari: i moduli di dominio restano null fino al bootstrap() post-TiDB
const services = {
  db,
  auth,
  logger,
  logArchiver,
  getRequestBaseUrl,
  proxy,
  scriptUrl,
  mcp: null,
  processAssistantCommand: null,
  handleComfortBoost: null,
  resolveUserRoom: null,
  aiOrchestrator: null,
  googleFulfillment: null,
  googleSmartHome: null,
  nestCaster: null,
  sandboxManager: null,
  eventLogger: null,
  merossEnergy: null, shellyEnergy: null, shellyBthome: null,
  securitySystem: null,
  hueLocal: null, hueSyncBox: null, samsungSoundbar: null, samsungTvLocal: null, smartthings: null, twinklyLocal: null, nessinoBridge: null, googleHomeGraph: null,
  spatialEngine: null, evClimateHub: null, geminiVision: null, pantumPrinter: null,
  lgThinq: null, dysonPurifier: null, haierAc: null, volvoTripsSync: null, wallboxSync: null,
  webPushManager: null,
  telegramBot: null,
  notifier: null,
  dolomitiBillsSync: null,
  eventBus: null,
  iliadboxClient: null,
  aiGateway: null,
  serviceStatus: null,
  climateOptimizer: null,
  thermalAnalytics: null,
  gmailHub: null,
  deliveryBillingParser: null,
  calendarHub: null,
  emailSender: null,
  powerWatchdog: null, loadShedding: null, ecoGuard: null,
  moduleRegistry: null
};

// Carica certificati SSL per HTTPS (necessario per callback OAuth2 Volvo ID su https://localhost:3000/callback)
let httpsServer = null;
const keyPath = path.join(__dirname, 'bin', 'localhost.key');
const certPath = path.join(__dirname, 'bin', 'localhost.crt');

if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
  try {
    const sslOptions = {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    };
    httpsServer = https.createServer(sslOptions, app);
    console.log('[HTTPS Setup] Certificato SSL per localhost caricato con successo.');
  } catch (err) {
    console.warn('[HTTPS Setup] Errore caricamento certificati SSL:', err.message);
  }
}

// Pulizia preventiva processi ffmpeg orfani su Windows all'avvio
try {
  if (process.platform === 'win32') {
    require('child_process').execSync('taskkill /f /im ffmpeg.exe 2>nul || exit 0', { stdio: 'ignore' });
  }
} catch (_) {}

// Header di sicurezza HTTP con Helmet (con CSP permissivo per WebRTC/RTSP relay e SVG)
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(cors());
app.use(cookieParser());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// 1. Rotte pubbliche (Healthcheck, Auth, OAuth callbacks, Google Fulfillment, Shelly BTHome webhook)
registerPublicAuthRoutes(app, services);
registerGoogleSmartHomeRoutes(app, services);
registerShellyRoutes.registerShellyWebhookRoute(app, services);

// 2. Protezione obbligatoria per tutte le altre API (/api/*)
app.use(auth.middleware());

// 3. Middleware Audit HTTP per richieste mutanti ed errori >= 400
const AUDIT_IGNORED_GET_PATHS = new Set([
  '/api/events/recent',
  '/api/system/status',
  '/api/admin/logs',
  '/api/history'
]);

app.use('/api', (req, res, next) => {
  const startMs = Date.now();
  res.on('finish', () => {
    const statusCode = res.statusCode || 200;
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    const cleanPath = (req.originalUrl || req.url || '').split('?')[0];

    if (!isMutating && statusCode < 400) return;
    if (!isMutating && AUDIT_IGNORED_GET_PATHS.has(cleanPath) && statusCode < 400) return;
    if (isMutating && AUDIT_IGNORED_GET_PATHS.has(cleanPath) && statusCode < 400) return;

    const durationMs = Date.now() - startMs;
    const actor = req.user?.email || req.user?.type || 'API';
    const level = statusCode >= 500 ? 'error' : (statusCode >= 400 ? 'warn' : 'action');
    const bodySummary = isMutating && req.body && Object.keys(req.body).length > 0
      ? logger.sanitizeForLog(req.body)
      : null;

    logger.recordAudit({
      level,
      source: 'http-audit',
      action: `${req.method} ${cleanPath}`,
      message: `${req.method} ${cleanPath} -> ${statusCode} (${durationMs}ms) [${actor}]`,
      meta: { method: req.method, path: cleanPath, statusCode, durationMs, actor, bodySummary },
      persistDb: true
    });
  });
  next();
});

// 4. Rotte protette per dominio
registerHueAppliancesSpatialRoutes(app, services);
registerEvClimateEnergyRoutes(app, services);
registerSecurityVisionNestRoutes(app, services);
registerMailNotificationsRoutes(app, services);
registerAdminSystemRoutes(app, services);
registerShellyRoutes(app, services);
registerNessinoRoutes(app, services);

// Avvio server con supporto WebSocket e Multiplexing Dual HTTP/HTTPS su singola porta
const tcpServer = net.createServer((socket) => {
  socket.on('error', () => {});
  socket.once('data', (buffer) => {
    socket.pause();
    socket.unshift(buffer);
    if (buffer[0] === 0x16 && httpsServer) {
      httpsServer.emit('connection', socket);
    } else {
      httpServer.emit('connection', socket);
    }
    process.nextTick(() => socket.resume());
  });
});

async function bootstrap() {
  console.log('🔄 [Bootstrap] Inizializzazione storage TiDB Cloud (db_home_os)...');
  await db.initDb();

  // Caricamento dei moduli di dominio ORA che i file JSON/cache sono garantiti da TiDB
  services.eventBus = require('./src/event-bus');
  services.moduleRegistry = require('./src/module-registry');
  services.aiGateway = require('./src/ai-gateway');
  services.iliadboxClient = require('./src/iliadbox-client');
  services.serviceStatus = require('./src/service-status');
  services.climateOptimizer = require('./src/climate-optimizer');
  services.thermalAnalytics = require('./src/thermal-analytics');
  services.mcp = require('./src/google-home-mcp');
  ({
    processAssistantCommand: services.processAssistantCommand,
    handleComfortBoost: services.handleComfortBoost,
    resolveUserRoom: services.resolveUserRoom
  } = require('./src/assistant'));
  services.aiOrchestrator = require('./src/ai-orchestrator');
  services.googleFulfillment = require('./src/google-fulfillment');
  services.googleSmartHome = require('./src/google-smarthome');
  services.googleSmartHome.init?.().catch((err) => {
    console.warn('[Google Smart Home] Avviso init token:', err.message);
  });
  services.nestCaster = require('./src/nest-caster');
  services.sandboxManager = require('./src/sandbox-manager');
  services.eventLogger = require('./src/event-logger');
  services.merossEnergy = require('./src/meross-energy');
  services.shellyEnergy = require('./src/shelly-energy'); services.shellyBthome = require('./src/shelly-bthome');
  services.electricityArchiver = require('./src/electricity-archiver');
  services.electricityHistory = require('./src/electricity-history');
  services.securitySystem = require('./src/security-system');
  services.hueLocal = require('./src/hue-local');
  services.googleHomeGraph = require('./src/google-homegraph'); services.nessinoBridge = require('./src/nessino-bridge');
  services.spatialEngine = require('./src/spatial-engine');
  services.evClimateHub = require('./src/ev-climate-hub');
  services.geminiVision = require('./src/gemini-vision');
  services.pantumPrinter = require('./src/pantum-printer');
  services.lgThinq = require('./src/lg-thinq');
  services.dysonPurifier = require('./src/dyson-purifier');
  services.haierAc = require('./src/haier-ac');
  services.hueSyncBox = require('./src/hue-sync-box');
  services.samsungSoundbar = require('./src/samsung-soundbar');
  services.samsungTvLocal = require('./src/samsung-tv-local');
  services.smartthings = require('./src/smartthings');
  services.twinklyLocal = require('./src/twinkly-local');
  services.volvoTripsSync = require('./src/volvo-trips-sync');
  services.wallboxSync = require('./src/wallbox-sync');
  services.dolomitiBillsSync = require('./src/dolomiti-bills-sync');
  services.webPushManager = require('./src/web-push-manager');
  services.telegramBot = require('./src/telegram-bot');
  services.notifier = require('./src/notifier');
  services.gmailHub = require('./src/gmail-hub');
  services.deliveryBillingParser = require('./src/delivery-billing-parser');
  services.calendarHub = require('./src/calendar-hub');
  services.emailSender = require('./src/email-sender');
  services.powerWatchdog = require('./src/power-watchdog');
  services.loadShedding = require('./src/load-shedding'); services.ecoGuard = require('./src/eco-guard');

  logger.setDbPersister((action, message, meta) => db.addLog(action, message, meta));
  logArchiver.startScheduler();

  // Bridge EventBus -> Logger & EventLogger per tracciamento eventi chiave
  const BRIDGED_EVENTS = new Set([
    'presence:changed',
    'ai:guardrail_blocked',
    'camera:vision_alert',
    'climate:setpoint_changed',
    'system:notification',
    'security:auth_alert',
    'alert:triggered',
    'power:outage',
    'power:restored'
  ]);
  services.eventBus.on('*', (evt) => {
    if (!evt || !BRIDGED_EVENTS.has(evt.event)) return;
    const level = evt.event === 'ai:guardrail_blocked' || evt.event === 'security:auth_alert' ? 'warn' : 'action';
    logger.recordAudit({
      level,
      source: evt.source || 'eventBus',
      action: evt.event,
      message: `${evt.event}: ${JSON.stringify(logger.sanitizeForLog(evt.data))}`,
      persistDb: true
    });
  });

  await services.moduleRegistry.init({ db, eventBus: services.eventBus, services });
  const modOn = (id) => services.moduleRegistry.isEnabled(id);
  const bgInit = (enabled, fn, label) => {
    if (!enabled) return;
    try {
      const p = fn();
      if (p && typeof p.catch === 'function') p.catch((err) => console.warn(`⚠️ [${label}] Init background:`, err.message));
    } catch (err) { console.warn(`⚠️ [${label}] Init:`, err.message); }
  };

  // Inizializza servizi hardware e telemetria (rispettando i Feature Toggle di ModuleRegistry)
  bgInit(true, () => services.aiGateway.init(), 'AIGateway');
  bgInit(modOn('iliadbox_presence'), () => services.iliadboxClient.init(), 'Iliadbox');
  bgInit(modOn('haier_ac'), () => services.haierAc.init(), 'Haier AC');
  bgInit(modOn('cinema_media'), () => services.hueSyncBox.init(), 'Hue Sync Box');
  bgInit(modOn('cinema_media'), () => services.samsungSoundbar.init(), 'Samsung Soundbar');
  bgInit(modOn('cinema_media'), () => services.samsungTvLocal.init(), 'Samsung TV Local');
  bgInit(modOn('cinema_media'), () => services.smartthings.init(), 'SmartThings');
  bgInit(modOn('twinkly'), () => services.twinklyLocal.init(), 'Twinkly');
  bgInit(modOn('nessino_bridge'), () => services.nessinoBridge.init(), 'NessinoBridge');
  services.serviceStatus.init({ ...services, db }).catch((err) => console.warn('⚠️ [ServiceStatus] Init background:', err.message));
  if (modOn('meross_plugs')) services.merossEnergy.init();
  bgInit(modOn('shelly_energy'), () => services.shellyEnergy.init(), 'ShellyEnergy');
  bgInit(modOn('shelly_door_sensor'), () => services.shellyBthome.init(services), 'ShellyBthome');
  if (modOn('hue_lights')) services.hueLocal.init();
  services.securitySystem.initHueSentinel(services.hueLocal, services.iliadboxClient);
  bgInit(true, () => services.webPushManager.init(), 'WebPush');
  bgInit(modOn('telegram_bot'), () => services.telegramBot.init({ go2rtc: require('./src/go2rtc-manager'), notifier: services.notifier, calendarHub: services.calendarHub, ecoGuard: services.ecoGuard }), 'Telegram');
  services.sandboxManager.init({
    evClimateHub: services.evClimateHub, hueLocal: services.hueLocal, merossEnergy: services.merossEnergy,
    securitySystem: services.securitySystem, telegramBot: services.telegramBot, climateOptimizer: services.climateOptimizer,
    thermalAnalytics: services.thermalAnalytics, iliadboxClient: services.iliadboxClient,
    gmailHub: services.gmailHub, go2rtc: require('./src/go2rtc-manager')
  }).catch((err) => console.warn('⚠️ [Sandbox] Init background:', err.message));
  services.notifier.init({
    telegramBot: services.telegramBot, webPushManager: services.webPushManager, deliveryBillingParser: services.deliveryBillingParser,
    securitySystem: services.securitySystem, emailSender: services.emailSender, gmailHub: services.gmailHub
  }).catch((err) => console.warn('⚠️ [Notifier] Init background:', err.message));
  bgInit(modOn('nest_speakers'), () => services.nestCaster.init(), 'NestCaster');
  services.securitySystem.initSentinel({ notifier: services.notifier, iliadboxClient: services.iliadboxClient }).catch((err) => console.warn('⚠️ [Sentinel] Init background:', err.message));
  bgInit(modOn('gmail_hub'), () => services.gmailHub.init(), 'GmailHub');
  services.deliveryBillingParser.init({ gmailHub: services.gmailHub, notifier: services.notifier, telegramBot: services.telegramBot }).catch((err) => console.warn('⚠️ [MailParser] Init background:', err.message));
  bgInit(modOn('calendar_hub'), () => services.calendarHub.init({ gmailHub: services.gmailHub, deliveryBillingParser: services.deliveryBillingParser, notifier: services.notifier }), 'CalendarHub');
  bgInit(true, () => services.emailSender.init(), 'EmailSender');
  services.powerWatchdog.init({
    iliadboxClient: services.iliadboxClient, hueLocal: services.hueLocal, merossEnergy: services.merossEnergy, shellyEnergy: services.shellyEnergy,
    evClimateHub: services.evClimateHub, securitySystem: services.securitySystem, notifier: services.notifier,
    emailSender: services.emailSender, eventBus: services.eventBus, moduleRegistry: services.moduleRegistry
  }).catch((err) => console.warn('⚠️ [PowerWatchdog] Init background:', err.message));
  bgInit(modOn('pantum_printer'), () => services.pantumPrinter.init(), 'Pantum');
  bgInit(modOn('lg_thinq'), () => services.lgThinq.init(), 'LG ThinQ');
  bgInit(modOn('dyson'), () => services.dysonPurifier.init(), 'Dyson HP11');
  bgInit(modOn('dolomiti_bills'), () => services.dolomitiBillsSync.init(), 'Dolomiti Bollette');
  bgInit(modOn('volvo_ev'), () => services.volvoTripsSync.init(), 'Volvo Drive');
  bgInit(modOn('abb_wallbox'), () => services.wallboxSync.init(), 'Wallbox Drive');
  if (modOn('bosch_climate') || modOn('volvo_ev') || modOn('abb_wallbox')) services.evClimateHub.startPolling();
  bgInit(modOn('bosch_climate'), () => services.climateOptimizer.init({
    evClimateHub: services.evClimateHub, securitySystem: services.securitySystem, thermalAnalytics: services.thermalAnalytics,
    haierAc: services.haierAc, merossEnergy: services.merossEnergy, dysonPurifier: services.dysonPurifier, dolomitiBillsSync: services.dolomitiBillsSync
  }), 'ClimateOptimizer');
  bgInit(modOn('bosch_climate'), () => services.thermalAnalytics.init({
    evClimateHub: services.evClimateHub, climateOptimizer: services.climateOptimizer, haierAc: services.haierAc
  }), 'ThermalAnalytics');
  bgInit(modOn('meross_plugs') || modOn('abb_wallbox'), () => services.electricityHistory.init({
    db,
    archiver: services.electricityArchiver,
    merossEnergy: services.merossEnergy,
    dolomitiBillsSync: services.dolomitiBillsSync,
    wallboxSync: services.wallboxSync
  }), 'ElectricityHistory');
  bgInit(modOn('load_shedding'), () => services.loadShedding.init(services), 'LoadShedding');
  bgInit(modOn('eco_guard'), () => services.ecoGuard.init(services), 'EcoGuard');

  // Avvia il server TCP solo a bootstrap completato con successo
  tcpServer.listen(PORT, () => {
    console.log(`=======================================================\n🏠 Casetta Smart OS: Google Home + go2rtc + ONVIF + Meross\n🚀 In esecuzione su: http://localhost:${PORT}`);
    if (httpsServer) console.log(`🔒 Multiplexing HTTPS attivo su: https://localhost:${PORT}`);
    console.log(`=======================================================`);
    services.eventLogger.log('system', 'Server Casetta Smart OS avviato con successo (Dual HTTP/HTTPS Multiplexing)', { source: 'Sistema' });
  });
}

bootstrap().catch((err) => {
  console.error('❌ [Fatal Bootstrap Error]:', err.message);
  process.exit(1);
});

let _shuttingDown = false;
async function gracefulShutdown(signal) {
  if (_shuttingDown) return;
  _shuttingDown = true;
  console.log(`\n🛑 [Shutdown] Ricevuto ${signal}, flush dati pendenti e chiusura DB...`);
  try {
    if (services.electricityHistory && typeof services.electricityHistory.flushPending === 'function') {
      await services.electricityHistory.flushPending();
    }
  } catch (err) {
    console.warn('[Shutdown] Errore flushPending:', err.message);
  }
  try {
    if (typeof db.close === 'function') await db.close();
  } catch (_) {}
  process.exit(0);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
