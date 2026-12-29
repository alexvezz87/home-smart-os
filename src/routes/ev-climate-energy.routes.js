const path = require('path');
const fs = require('fs');
const tripsGeoService = require('../trips-geo-service');
const {
  computeBillsAnalytics,
  buildBillsCsv,
  getCachedBillsAiAnalysis,
  runBillsAiAnalysis
} = require('../bills-analytics');

/**
 * Route protette per Garage EV (Wallbox ABB Terra AC + Volvo EX30),
 * Caldaia Bosch CT200, Ottimizzatore/Analisi Termica, Dolomiti Energia,
 * Callback OAuth Volvo (/callback) ed Energia Meross (/api/energy*, /api/device/:identifier/energy-detail).
 */
module.exports = function registerEvClimateEnergyRoutes(app, services) {
  const { db, getRequestBaseUrl } = services;

  // 1a-bis. API Garage EV (ABB Terra AC Wallbox + Volvo EX30) & Caldaia Bosch EasyControl (CT200)
  app.get('/api/ev-climate/status', async (req, res) => {
    try {
      const snapshot = await services.mcp.getHomeSnapshot().catch(() => null);
      res.json({ success: true, data: services.evClimateHub.getUnifiedStatus(snapshot) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/config', async (req, res) => {
    try {
      const saved = await services.evClimateHub.saveConfig(req.body || {});
      res.json({ success: true, ...saved });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/wallbox', async (req, res) => {
    try {
      const { action, value } = req.body;
      const result = await services.evClimateHub.controlWallbox(action, value);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/volvo', async (req, res) => {
    try {
      const { action, value } = req.body;
      const result = await services.evClimateHub.controlVolvo(action, value);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/volvo/oauth-url', (req, res) => {
    try {
      const redirectUri = req.query.redirectUri || process.env.VOLVO_REDIRECT_URI || `${getRequestBaseUrl(req)}/callback`;
      const url = services.evClimateHub.getVolvoOAuthUrl(redirectUri);
      res.json({ success: true, url, redirectUri });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/volvo/oauth-callback', async (req, res) => {
    try {
      const { code, callbackUrl, redirectUri } = req.body || {};
      const resolvedRedirect = redirectUri || process.env.VOLVO_REDIRECT_URI || `${getRequestBaseUrl(req)}/callback`;
      const result = await services.evClimateHub.exchangeVolvoOAuthCode(code || callbackUrl, resolvedRedirect);
      const snapshot = await services.mcp.getHomeSnapshot().catch(() => null);
      res.json({
        success: true,
        ...result,
        data: services.evClimateHub.getUnifiedStatus(snapshot)
      });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Endpoint per Access Token Diretto dal Portale Volvo Developer (Strada B)
  app.post('/api/ev-climate/volvo/direct-token', async (req, res) => {
    try {
      const { accessToken, refreshToken } = req.body || {};
      const result = await services.evClimateHub.setVolvoDirectToken(accessToken, refreshToken);
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Storico Viaggi & Consumi Volvo da Google Drive (sync giornaliero + manuale)
  app.get('/api/ev-climate/volvo/trips', (req, res) => {
    try {
      const { year, month, search, limit } = req.query || {};
      res.json({ success: true, data: services.volvoTripsSync.getHistory({ year, month, search, limit }) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/volvo/trips/calendar', (req, res) => {
    try {
      const { category } = req.query || {};
      res.json({ success: true, data: services.volvoTripsSync.getCalendarIndex({ category }) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/volvo/trips/daily', (req, res) => {
    try {
      const { date, category } = req.query || {};
      res.json({ success: true, data: services.volvoTripsSync.getDailyTimeline({ date, category }) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/volvo/trips/daily/route', async (req, res) => {
    try {
      const { date, category } = req.query || {};
      const data = await services.volvoTripsSync.getDailyRoute({ date, category });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/volvo/trips/maps-config', async (req, res) => {
    try {
      const data = await tripsGeoService.getMapsConfig({ includeKey: true });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/volvo/trips/maps-config', async (req, res) => {
    try {
      const { apiKey, clear } = req.body || {};
      const data = await tripsGeoService.saveMapsApiKey(clear ? '' : apiKey);
      res.json({ success: true, data });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/volvo/trips/drive-oauth', async (req, res) => {
    try {
      const { folder } = req.query || {};
      const url = await services.volvoTripsSync.getDriveOAuthUrl(req, folder || null);
      res.json({ success: true, url });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/volvo/trips/folder', async (req, res) => {
    try {
      const { folder } = req.body || {};
      const result = await services.volvoTripsSync.setFolder(folder);
      res.json({ success: true, ...result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/volvo/trips/config', async (req, res) => {
    try {
      const { folder, clientId, clientSecret } = req.body || {};
      const status = await services.volvoTripsSync.saveSetup({ folder, clientId, clientSecret });
      res.json({ success: true, status });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/volvo/trips/import', async (req, res) => {
    try {
      const { files } = req.body || {};
      const result = await services.volvoTripsSync.importUploadedFiles(files);
      res.json({ success: true, ...result, data: services.volvoTripsSync.getHistory(req.query || {}) });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/volvo/trips/sync', async (req, res) => {
    try {
      const { force } = req.body || {};
      const result = await services.volvoTripsSync.syncFromDrive({ force: Boolean(force) });
      res.json({ success: true, ...result, data: services.volvoTripsSync.getHistory(req.query || {}) });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Storico Consumi Wallbox ABB Terra AC (Google Drive PDF sync)
  app.get('/api/ev-climate/wallbox/history', async (req, res) => {
    try {
      const { year = 'all', month = 'all', limit = 60 } = req.query;
      res.json({ success: true, data: services.wallboxSync.getHistoryData({ year, month, limit }) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/wallbox/history/config', async (req, res) => {
    try {
      const { folder } = req.body || {};
      const folderId = await services.wallboxSync.setFolder(folder);
      res.json({ success: true, folderId, status: services.wallboxSync.getStatus() });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/wallbox/history/sync', async (req, res) => {
    try {
      const { force } = req.body || {};
      const result = await services.wallboxSync.syncFromDrive({ force: Boolean(force) });
      res.json({ success: true, ...result, data: services.wallboxSync.getHistoryData(req.query || {}) });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Bollette Dolomiti Energia Luce & Gas (Google Drive PDF sync)
  app.get('/api/ev-climate/dolomiti/bills', async (req, res) => {
    try {
      res.json({ success: true, data: services.dolomitiBillsSync.getFullData() });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/dolomiti/bills/sync', async (req, res) => {
    try {
      const { force } = req.body || {};
      const result = await services.dolomitiBillsSync.syncFromDrive({ force: Boolean(force) });
      res.json({ success: true, ...result, data: services.dolomitiBillsSync.getFullData() });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Centro Bollette & Analisi Ufficiale Luce/Gas (#344)
  const buildBillsAnalyticsPayload = async () => {
    const billsData = services.dolomitiBillsSync?.getFullData?.() || { electricityBills: [], gasBills: [] };
    let boschHistory = services.evClimateHub?.getUnifiedStatus?.()?.bosch?.energyHistory || null;
    if ((!boschHistory || !Array.isArray(boschHistory.monthly) || boschHistory.monthly.length === 0)
      && services.evClimateHub && typeof services.evClimateHub.fetchBoschFullEnergyHistory === 'function') {
      boschHistory = await services.evClimateHub.fetchBoschFullEnergyHistory(false).catch(() => boschHistory || {});
    }
    const thermalReport = (services.thermalAnalytics && typeof services.thermalAnalytics.getSummary === 'function')
      ? await services.thermalAnalytics.getSummary({ days: 7 }).catch(() => null)
      : null;
    const aiReport = await getCachedBillsAiAnalysis(db);
    const analytics = await computeBillsAnalytics({
      electricityBills: billsData.electricityBills || [],
      gasBills: billsData.gasBills || [],
      electricityHistory: services.electricityHistory || null,
      wallboxSync: services.wallboxSync || null,
      boschHistory: boschHistory || {},
      thermalAnalytics: thermalReport,
      merossEnergy: services.merossEnergy || null,
      evClimateHub: services.evClimateHub || null,
      aiReport
    });
    return { analytics, thermalReport, billsData };
  };

  app.get('/api/energy/bills-analytics', async (req, res) => {
    if (!isModEnabled('dolomiti_bills')) {
      return res.status(503).json({ success: false, error: 'Modulo bollette Dolomiti disattivato' });
    }
    try {
      const { analytics, billsData } = await buildBillsAnalyticsPayload();
      res.json({
        success: true,
        data: {
          ...analytics,
          syncStatus: billsData.status || services.dolomitiBillsSync?.getStatus?.() || null
        }
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/energy/bills-ai-analysis', async (req, res) => {
    if (!isModEnabled('dolomiti_bills')) {
      return res.status(503).json({ success: false, error: 'Modulo bollette Dolomiti disattivato' });
    }
    try {
      const { force } = req.body || {};
      const { analytics, thermalReport } = await buildBillsAnalyticsPayload();
      const aiReport = await runBillsAiAnalysis({
        analytics,
        thermalReport,
        aiGateway: services.aiGateway || null,
        db,
        force: Boolean(force)
      });
      res.json({ success: true, data: aiReport });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/energy/bills-export-csv', async (req, res) => {
    if (!isModEnabled('dolomiti_bills')) {
      return res.status(503).json({ success: false, error: 'Modulo bollette Dolomiti disattivato' });
    }
    try {
      const type = String(req.query.type || 'all');
      const billsData = services.dolomitiBillsSync?.getFullData?.() || { electricityBills: [], gasBills: [] };
      const csv = buildBillsCsv({
        electricityBills: billsData.electricityBills || [],
        gasBills: billsData.gasBills || [],
        type
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="bollette-dolomiti-luce-gas.csv"');
      res.send(csv);
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Endpoint per OAuth Redirect Volvo ID (dinamico tra produzione HTTPS e localhost)
  app.get('/callback', async (req, res) => {
    const { code, error, error_description } = req.query;
    const baseUrl = getRequestBaseUrl(req);
    const homeUrl = `${baseUrl}/?cat=VOLVO_EX30`;

    if (error) {
      return res.status(400).send(`<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <title>Errore Autenticazione Volvo ID</title>
  <style>
    body { background: #0f172a; color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }
    .card { background: #1e293b; border: 1px solid #ef4444; border-radius: 16px; padding: 32px 24px; max-width: 450px; }
    h2 { color: #ef4444; margin-top: 0; font-size: 20px; }
    p { color: #94a3b8; font-size: 14px; margin-bottom: 24px; }
    .btn { display: inline-block; background: #2563eb; color: white; text-decoration: none; padding: 10px 20px; border-radius: 8px; font-weight: 600; font-size: 13px; }
  </style>
</head>
<body>
  <div class="card">
    <h2>❌ Errore Autenticazione Volvo ID</h2>
    <p><strong>${error}</strong>: ${error_description || 'Autorizzazione negata'}</p>
    <a href="${homeUrl}" class="btn">Torna a Casetta OS</a>
  </div>
</body>
</html>`);
    }

    if (!code) {
      return res.redirect(homeUrl);
    }

    try {
      const redirectUri = process.env.VOLVO_REDIRECT_URI || `${baseUrl}/callback`;
      await services.evClimateHub.exchangeVolvoOAuthCode(code, redirectUri);
      services.eventLogger.log('volvo_ex30', '🎉 [Volvo EX30] Connessione completata con successo tramite 1-Click Callback');

      res.send(`<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <title>Volvo EX30 Connessa!</title>
  <style>
    body {
      background: #0b1120;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      text-align: center;
    }
    .card {
      background: #1e293b;
      border: 1px solid #10b981;
      border-radius: 16px;
      padding: 36px 28px;
      max-width: 450px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
    }
    .icon { font-size: 50px; margin-bottom: 12px; }
    h2 { margin: 0 0 10px; color: #10b981; font-size: 22px; font-weight: 800; }
    p { color: #94a3b8; font-size: 14px; line-height: 1.5; margin: 0 0 20px; }
    .btn {
      display: inline-block;
      background: #2563eb;
      color: white;
      text-decoration: none;
      padding: 10px 22px;
      border-radius: 8px;
      font-weight: 600;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🚗⚡</div>
    <h2>Volvo EX30 Connessa!</h2>
    <p>Token OAuth2 scambiato con successo e telemetria veicolo sincronizzata.<br>Questa finestra si chiuderà automaticamente...</p>
    <a href="${homeUrl}" class="btn">Torna alla Dashboard</a>
  </div>
  <script>
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({ type: 'VOLVO_AUTH_SUCCESS' }, '*');
        setTimeout(() => window.close(), 1200);
      } else {
        setTimeout(() => {
          window.location.href = '${homeUrl}';
        }, 1500);
      }
    } catch (_) {
      setTimeout(() => {
        window.location.href = '${homeUrl}';
      }, 1500);
    }
  </script>
</body>
</html>`);
    } catch (err) {
      res.status(500).send(`<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <title>Errore Scambio Token</title>
  <style>
    body { background: #0f172a; color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }
    .card { background: #1e293b; border: 1px solid #ef4444; border-radius: 16px; padding: 32px 24px; max-width: 480px; }
    h2 { color: #ef4444; margin-top: 0; }
    p { color: #94a3b8; font-size: 14px; margin-bottom: 24px; word-break: break-word; }
    .btn { display: inline-block; background: #2563eb; color: white; text-decoration: none; padding: 10px 20px; border-radius: 8px; font-weight: 600; font-size: 13px; }
  </style>
</head>
<body>
  <div class="card">
    <h2>❌ Errore Scambio Token</h2>
    <p>${err.message}</p>
    <a href="${homeUrl}" class="btn">Torna a Casetta OS</a>
  </div>
</body>
</html>`);
    }
  });

  app.post('/api/ev-climate/bosch', async (req, res) => {
    try {
      const { action, value, zoneId, pin } = req.body;
      const result = await services.evClimateHub.controlBosch(action, value, { zoneId, pin });
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/bosch/setpoint', async (req, res) => {
    try {
      const { zoneId, temperature, pin, mode } = req.body || {};
      const result = await services.evClimateHub.setBoschZoneSetpoint(zoneId, temperature, { pin, mode });
      if (services.climateOptimizer) {
        services.climateOptimizer.recordManualOverride(result?.zoneId || zoneId);
      }
      if (services.eventBus) {
        const parsedTarget = Number(temperature);
        services.eventBus.publish('climate:manual_override', {
          zoneId: result?.zoneId || zoneId,
          room: result?.zoneName || result?.name || zoneId,
          targetTemp: Number.isFinite(parsedTarget) ? parsedTarget : null,
          previousTemp: typeof result?.previousTemp === 'number' ? result.previousTemp : null,
          ts: Date.now()
        });
      }
      const snapshot = await services.mcp.getHomeSnapshot().catch(() => null);
      res.json({
        success: true,
        ...result,
        data: services.evClimateHub.getUnifiedStatus(snapshot)
      });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Ottimizzatore Termico Adattivo (Issue #33)
  app.get('/api/climate/optimizer/status', (req, res) => {
    res.json({
      success: true,
      data: services.climateOptimizer ? services.climateOptimizer.getStatus() : null
    });
  });

  app.post('/api/climate/optimizer/toggle', async (req, res) => {
    try {
      const data = await services.climateOptimizer.updateConfig(req.body || {});
      res.json({ success: true, data });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/climate/optimizer/evaluate-now', async (req, res) => {
    try {
      const dryRun = Boolean(req.body?.dryRun);
      const evalRes = await services.climateOptimizer.evaluateNow({ reason: 'manual_api', dryRun });
      res.json({
        success: true,
        data: {
          evaluation: evalRes,
          status: services.climateOptimizer.getStatus()
        }
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/climate/optimizer/reset-comfort', async (req, res) => {
    try {
      const result = await services.climateOptimizer.resetComfortAndRebalance({
        reason: 'admin_reset',
        source: 'admin_ui'
      });
      res.json({ success: true, result, data: services.climateOptimizer.getStatus() });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Analisi Storica Termica per Stanza (Thermal Learning Loop #60)
  app.get('/api/climate/analytics/summary', async (req, res) => {
    try {
      const days = Number(req.query.days || 7);
      const data = await services.thermalAnalytics.getSummary({ days });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/climate/analytics/zone/:zoneId', (req, res) => {
    try {
      const days = Number(req.query.days || 7);
      const data = services.thermalAnalytics.getZoneSeries(req.params.zoneId, { days });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/climate/analytics/analyze-now', async (req, res) => {
    try {
      const days = Number(req.body?.days || 7);
      const data = await services.thermalAnalytics.analyze({ days, useAi: true });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/bosch/baby-comfort-profile', async (req, res) => {
    try {
      const result = await services.evClimateHub.applyBabyComfortProfile(req.body || {});
      const snapshot = await services.mcp.getHomeSnapshot().catch(() => null);
      res.json({
        success: true,
        ...result,
        data: services.evClimateHub.getUnifiedStatus(snapshot)
      });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/bosch/sync-programs', async (req, res) => {
    try {
      const result = await services.evClimateHub.syncBabyComfortToBoschPrograms();
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/alerts', (req, res) => {
    try {
      const alerts = services.evClimateHub.getSystemAlerts();
      res.json({ success: true, alerts });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/ev-climate/bosch/program/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const result = await services.evClimateHub.getBoschProgramSchedule(id);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/bosch/program/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const { day, switchPoints } = req.body || {};
      const result = await services.evClimateHub.setBoschProgramDaySchedule(id, day, switchPoints);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/bosch/raw', async (req, res) => {
    try {
      const { endpoint, method, payload } = req.body || {};
      const result = await services.evClimateHub.queryBoschRawEndpoint(endpoint, method, payload);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/bosch/browser-capture', async (req, res) => {
    try {
      const result = await services.evClimateHub.launchBoschBrowserCapture();
      const snapshot = await services.mcp.getHomeSnapshot().catch(() => null);
      res.json({
        success: true,
        ...result,
        data: services.evClimateHub.getUnifiedStatus(snapshot)
      });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/ev-climate/sync', async (req, res) => {
    try {
      await services.evClimateHub.syncAll({ forceVolvo: true });
      const snapshot = await services.mcp.getHomeSnapshot().catch(() => null);
      res.json({ success: true, data: services.evClimateHub.getUnifiedStatus(snapshot) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Storico Consumi ed Analisi Energetiche Elaborate (Google Drive: Volvo EX30, Wallbox ABB, Dolomiti Energia)
  app.get('/api/ev-climate/analytics/history', async (req, res) => {
    try {
      const analyticsPath = path.resolve(__dirname, '../../data/historical-energy-analytics.json');
      if (fs.existsSync(analyticsPath)) {
        const data = JSON.parse(fs.readFileSync(analyticsPath, 'utf8'));
        return res.json({ success: true, data });
      }
      const dbData = await db.getHistory('historical-energy-analytics');
      if (dbData) {
        return res.json({ success: true, data: dbData });
      }
      res.status(404).json({ success: false, error: 'Dati storici non ancora generati' });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Storico Completo Consumi Gas Caldaia Bosch CT200 (PointT Cloud API + Archivio Persistente)
  app.get('/api/ev-climate/bosch/energy-history', async (req, res) => {
    try {
      const history = await services.evClimateHub.fetchBoschFullEnergyHistory(Boolean(req.query.force));
      res.json({ success: true, data: history });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  const isModEnabled = (id) => !services.moduleRegistry || services.moduleRegistry.isEnabled(id);

  const buildEmptyIntelligenceSummary = () => {
    const tariff = services.merossEnergy?.getCurrentTariffBand?.() || {
      band: 'F2',
      label: 'Fascia F2 (Intermedia Sera/Sabato)',
      priceKwh: 0.25,
      color: 'amber',
      source: 'default'
    };
    const allBands = services.merossEnergy?.getEffectiveTariffs?.() || {
      F1: 0.29,
      F2: 0.25,
      F3: 0.21,
      baseRate: 0.25,
      source: 'default'
    };
    const meterLimitW = Number(services.merossEnergy?.meterLimitW) || 3000;
    const overloadW = Number(services.merossEnergy?.overloadThresholdW) || 2850;
    return {
      isConfigured: false,
      isConnected: false,
      lastMessageAt: null,
      totalWatts: 0,
      meterGuard: {
        limitW: meterLimitW,
        overloadW,
        currentW: 0,
        loadPercent: 0,
        status: 'SAFE',
        availableW: meterLimitW
      },
      tariff: {
        ...tariff,
        allBands,
        currentHourlyCostEur: 0,
        advice: ''
      },
      vampireAnalysis: {
        standbyWatts: 0,
        annualWasteKwh: 0,
        annualWasteEur: 0,
        vampireDevices: []
      },
      plugs: [],
      washerTracker: null,
      smartAppliances: [],
      todayMeasured: null
    };
  };

  const buildUnifiedPlugsReport = async (timeframe = '30d') => {
    const merossEnabled = isModEnabled('meross_plugs');
    const shellyEnabled = isModEnabled('shelly_energy');
    const tariff = services.merossEnergy?.getCurrentTariffBand?.() || {
      band: 'F2',
      priceKwh: 0.25
    };
    const defaultPriceKwh = Number(tariff.priceKwh) || 0.25;

    let baseReport = null;
    if (merossEnabled && services.merossEnergy && typeof services.merossEnergy.getAllPlugsReport === 'function') {
      baseReport = await services.merossEnergy.getAllPlugsReport(timeframe);
    }
    if (!baseReport || typeof baseReport !== 'object') {
      baseReport = {
        success: true,
        timeframe,
        timeframeLabel: services.merossEnergy?.getTimeframeLabel?.(timeframe) || 'Ultimi 30 Giorni (Mese)',
        availableTimeframes: [
          { id: 'today', label: 'Oggi' },
          { id: '7d', label: '7 Giorni' },
          { id: '14d', label: '14 Giorni' },
          { id: '30d', label: '30 Giorni' },
          { id: 'all', label: 'Tutto' }
        ],
        priceKwh: defaultPriceKwh,
        tariffBand: tariff.band || 'F2',
        summary: {
          grandTotalKwh: 0,
          grandTotalWh: 0,
          grandTotalCostEur: 0,
          grandTotalPowerW: 0,
          dailyAverageKwh: 0,
          dailyAverageCostEur: 0,
          daysCount: 0,
          topConsumer: null,
          topVampire: null
        },
        plugs: [],
        comparisonChart: { labels: [], dates: [], datasets: [] }
      };
    }

    const priceKwh = Number(baseReport.priceKwh) || defaultPriceKwh;
    const rawPlugs = (Array.isArray(baseReport.plugs) ? baseReport.plugs : []).map((p) => ({
      ...p,
      provider: p.provider || 'meross'
    }));

    if (shellyEnabled && services.shellyEnergy && typeof services.shellyEnergy.getPlugsReportEntries === 'function') {
      const shellyEntries = await services.shellyEnergy.getPlugsReportEntries(timeframe, { priceKwh });
      const existingIds = new Set(rawPlugs.map((p) => p?.uuid || p?.id).filter(Boolean));
      for (const entry of shellyEntries) {
        const entryId = entry?.uuid || entry?.id;
        if (entryId && !existingIds.has(entryId)) {
          rawPlugs.push(entry);
          existingIds.add(entryId);
        }
      }
    }

    rawPlugs.sort((a, b) => (Number(b.periodKwh) || 0) - (Number(a.periodKwh) || 0));

    const grandTotalWh = rawPlugs.reduce((acc, p) => acc + (Number(p.periodWh) || 0), 0);
    const grandTotalKwh = +(grandTotalWh / 1000).toFixed(2);
    const grandTotalCostEur = +(grandTotalKwh * priceKwh).toFixed(2);
    const grandTotalPowerW = +(rawPlugs.reduce((acc, p) => acc + (Number(p.live?.powerW) || 0), 0)).toFixed(1);
    const maxPeriodKwh = rawPlugs.length > 0 ? Math.max(...rawPlugs.map((p) => Number(p.periodKwh) || 0)) : 1;

    for (const p of rawPlugs) {
      const kwh = Number(p.periodKwh) || 0;
      p.sharePercent = grandTotalKwh > 0 ? Math.round((kwh / grandTotalKwh) * 100) : 0;
      p.barRelativePercent = maxPeriodKwh > 0 ? Math.round((kwh / maxPeriodKwh) * 100) : 0;
    }

    const dateSet = new Set();
    for (const p of rawPlugs) {
      for (const d of (Array.isArray(p.daily) ? p.daily : [])) {
        if (d?.date) dateSet.add(d.date);
      }
    }
    const allDates = Array.from(dateSet).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
    const chartLabels = allDates.map((dt) => {
      const parts = dt.split('-');
      return `${parts[2]}/${parts[1]}`;
    });
    const palette = [
      'rgba(99, 102, 241, 0.85)',
      'rgba(14, 165, 233, 0.85)',
      'rgba(245, 158, 11, 0.85)',
      'rgba(16, 185, 129, 0.85)',
      'rgba(236, 72, 153, 0.85)',
      'rgba(168, 85, 247, 0.85)'
    ];
    const chartDatasets = rawPlugs.map((p, idx) => {
      const dayMap = new Map((Array.isArray(p.daily) ? p.daily : []).map((d) => [d.date, d.kwh]));
      return {
        label: p.name,
        data: allDates.map((dt) => dayMap.get(dt) || 0),
        backgroundColor: palette[idx % palette.length],
        borderRadius: 4
      };
    });

    const daysCount = allDates.length || 1;
    const topConsumer = rawPlugs[0] || null;
    const topVampire = [...rawPlugs].sort((a, b) => (Number(b.live?.powerW) || 0) - (Number(a.live?.powerW) || 0))[0] || null;

    return {
      ...baseReport,
      success: true,
      timeframe,
      priceKwh,
      summary: {
        grandTotalKwh,
        grandTotalWh,
        grandTotalCostEur,
        grandTotalPowerW,
        dailyAverageKwh: +(grandTotalKwh / daysCount).toFixed(2),
        dailyAverageCostEur: +((grandTotalKwh / daysCount) * priceKwh).toFixed(2),
        daysCount: allDates.length,
        topConsumer: topConsumer ? { name: topConsumer.name, kwh: topConsumer.periodKwh, sharePercent: topConsumer.sharePercent } : null,
        topVampire: topVampire ? { name: topVampire.name, powerW: topVampire.live?.powerW || 0 } : null
      },
      plugs: rawPlugs,
      comparisonChart: {
        labels: chartLabels,
        dates: allDates,
        datasets: chartDatasets
      }
    };
  };

  // 1b. Dati energetici live Meross & Energy Intelligence
  app.get('/api/energy', (req, res) => {
    res.json({ success: true, data: services.merossEnergy.getStatus() });
  });

  app.get('/api/energy/intelligence', async (req, res) => {
    try {
      const merossEnabled = isModEnabled('meross_plugs');
      const shellyEnabled = isModEnabled('shelly_energy');
      const snapshot = merossEnabled
        ? await services.mcp.getHomeSnapshot().catch(() => ({ devices: [] }))
        : { devices: [] };
      const summary = (merossEnabled && services.merossEnergy)
        ? services.merossEnergy.getIntelligenceSummary(snapshot.devices || [])
        : buildEmptyIntelligenceSummary();
      if (shellyEnabled && services.shellyEnergy) {
        services.shellyEnergy.mergeIntoEnergySummary?.(summary);
        summary.shellyStatus = services.shellyEnergy.getStatus?.() || null;
      }
      if (services.electricityHistory && typeof services.electricityHistory.getTodaySummary === 'function') {
        summary.todayMeasured = await services.electricityHistory.getTodaySummary().catch(() => summary.todayMeasured || null);
      }
      res.json({ success: true, data: summary });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/energy/overview', async (req, res) => {
    try {
      const eh = services.electricityHistory || require('../electricity-history');
      const rawPeriod = String(req.query.period || 'today');
      const period = ['today', 'month', 'year'].includes(rawPeriod) ? rawPeriod : 'today';
      const includeWallbox = req.query.includeWallbox === '1' || req.query.includeWallbox === 'true';

      let boschHistory = services.evClimateHub?.getUnifiedStatus?.()?.bosch?.energyHistory || null;
      if ((!boschHistory || !Array.isArray(boschHistory.daily) || boschHistory.daily.length === 0)
        && services.evClimateHub && typeof services.evClimateHub.fetchBoschFullEnergyHistory === 'function') {
        boschHistory = await services.evClimateHub.fetchBoschFullEnergyHistory(false).catch(() => ({}));
      }

      const data = await eh.getUnifiedOverview({
        period,
        includeWallbox,
        boschHistory: boschHistory || {}
      });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/energy/electricity/history', async (req, res) => {
    try {
      const eh = services.electricityHistory || require('../electricity-history');
      const timeframe = String(req.query.timeframe || 'day');
      const date = req.query.date ? String(req.query.date) : null;
      const includeWallbox = req.query.includeWallbox === '1' || req.query.includeWallbox === 'true';
      const data = await eh.getAnalytics({ timeframe, date, includeWallbox });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/energy/electricity/backfill', async (req, res) => {
    try {
      const eh = services.electricityHistory || require('../electricity-history');
      const merossRes = await eh.backfillFromConsumptionX();
      const wallboxRes = await eh.backfillFromWallboxSync();
      res.json({ success: true, merossRes, wallboxRes });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 1c. Report completo aggregato consumi di tutte le prese smart (Meross + Shelly Gen3) con filtro temporale
  app.get('/api/energy/report', async (req, res) => {
    try {
      const timeframe = req.query.timeframe || '30d';
      const report = await buildUnifiedPlugsReport(timeframe);
      res.json(report);
    } catch (error) {
      console.error('[API /api/energy/report Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 1d. Esportazione CSV consumi per Excel / Fogli
  app.get('/api/energy/export-csv', async (req, res) => {
    try {
      const timeframe = req.query.timeframe || '30d';
      const report = await buildUnifiedPlugsReport(timeframe);

      let csv = `Dispositivo,Stanza,Modello,Potenza_Live_W,Tensione_V,Corrente_A,Consumo_${timeframe}_kWh,Costo_Stimato_EUR,Media_Giornaliera_kWh,Media_Giornaliera_EUR,Quota_Percentuale,Giorno_Picco_Data,Giorno_Picco_kWh\n`;
      for (const p of report.plugs) {
        csv += `"${p.name}","${p.room}","${p.model}",${p.live.powerW},${p.live.voltageV},${p.live.currentA},${p.periodKwh},${p.periodCostEur},${p.dailyAvgKwh},${p.dailyAvgCostEur},"${p.sharePercent}%","${p.peakDay?.date || ''}",${p.peakDay?.kwh || 0}\n`;
      }
      csv += `\n"TOTALE GENERALE","Casetta","--",${report.summary.grandTotalPowerW},--,--,${report.summary.grandTotalKwh},${report.summary.grandTotalCostEur},${report.summary.dailyAverageKwh},${report.summary.dailyAverageCostEur},"100%","--",--\n`;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="report-consumi-prese-${timeframe}.csv"`);
      res.send('\uFEFF' + csv);
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 1e. Dettaglio presa con storico e telemetria per grafici (Shelly Gen3 + Meross)
  app.get('/api/device/:identifier/energy-detail', async (req, res) => {
    try {
      const { identifier } = req.params;
      const timeframe = req.query.timeframe || '30d';
      const shellyEnabled = isModEnabled('shelly_energy');
      if (shellyEnabled && services.shellyEnergy && typeof services.shellyEnergy.getDeviceEnergyDetail === 'function') {
        const tariff = services.merossEnergy?.getCurrentTariffBand?.() || { priceKwh: 0.25, band: 'F2' };
        const shellyDetail = await services.shellyEnergy.getDeviceEnergyDetail(identifier, timeframe, {
          priceKwh: Number(tariff.priceKwh) || 0.25,
          tariffBand: tariff.band || 'F2'
        });
        if (shellyDetail) {
          return res.json(shellyDetail);
        }
      }
      const detail = await services.merossEnergy.getDeviceEnergyDetail(identifier, timeframe);
      res.json(detail);
    } catch (error) {
      console.error('[API /api/device/energy-detail Error]:', error.message);
      res.status(404).json({ success: false, error: error.message });
    }
  });

  // 1f. Load Shedding Attivo Dual-Breaker (#277)
  app.get('/api/load-shedding/status', (req, res) => {
    if (!services.loadShedding) {
      return res.status(503).json({ success: false, error: 'LoadSheddingService non inizializzato' });
    }
    res.json({ success: true, data: services.loadShedding.getStatus() });
  });

  app.post('/api/load-shedding/config', async (req, res) => {
    try {
      if (!services.loadShedding) {
        return res.status(503).json({ success: false, error: 'LoadSheddingService non inizializzato' });
      }
      const data = await services.loadShedding.updateConfig(req.body || {});
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/load-shedding/simulate', async (req, res) => {
    try {
      if (!services.loadShedding) {
        return res.status(503).json({ success: false, error: 'LoadSheddingService non inizializzato' });
      }
      const result = await services.loadShedding.testShedDryRun();
      res.json({ success: true, result, data: services.loadShedding.getStatus() });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/load-shedding/analytics', (req, res) => {
    if (!services.loadShedding) {
      return res.status(503).json({ success: false, error: 'LoadSheddingService non inizializzato' });
    }
    try {
      const days = req.query.days ? Number(req.query.days) : 30;
      const data = services.loadShedding.getAnalytics({ days });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/load-shedding/incidents', (req, res) => {
    if (!services.loadShedding) {
      return res.status(503).json({ success: false, error: 'LoadSheddingService non inizializzato' });
    }
    try {
      const data = services.loadShedding.getIncidents({
        days: req.query.days ? Number(req.query.days) : 30,
        tier: req.query.tier || null,
        category: req.query.category || null,
        limit: req.query.limit ? Number(req.query.limit) : 100
      });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/load-shedding/what-if', (req, res) => {
    if (!services.loadShedding) {
      return res.status(503).json({ success: false, error: 'LoadSheddingService non inizializzato' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const candidateConfig = body.config && typeof body.config === 'object' ? body.config : body;
      const days = body.days ? Number(body.days) : 30;
      const data = services.loadShedding.simulateWhatIf(candidateConfig, { days });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Eco-Guard & Antispreco (#222)
  app.get('/api/eco-guard/status', (req, res) => {
    if (!services.ecoGuard) {
      return res.status(503).json({ success: false, error: 'EcoGuardService non inizializzato' });
    }
    try {
      res.json({ success: true, data: services.ecoGuard.getStatus() });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/eco-guard/analytics', (req, res) => {
    if (!services.ecoGuard) {
      return res.status(503).json({ success: false, error: 'EcoGuardService non inizializzato' });
    }
    try {
      const days = req.query.days ? Number(req.query.days) : 30;
      const plug = req.query.plug ? String(req.query.plug) : null;
      res.json({ success: true, data: services.ecoGuard.getAnalytics({ days, plug }) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/eco-guard/events', (req, res) => {
    if (!services.ecoGuard) {
      return res.status(503).json({ success: false, error: 'EcoGuardService non inizializzato' });
    }
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const domain = req.query.domain ? String(req.query.domain) : 'all';
      res.json({ success: true, data: services.ecoGuard.getEvents({ limit, domain }) });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/eco-guard/config', async (req, res) => {
    if (!services.ecoGuard) {
      return res.status(503).json({ success: false, error: 'EcoGuardService non inizializzato' });
    }
    try {
      const data = await services.ecoGuard.updateConfig(req.body || {});
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/eco-guard/restore', async (req, res) => {
    if (!services.ecoGuard) {
      return res.status(503).json({ success: false, error: 'EcoGuardService non inizializzato' });
    }
    try {
      const { domain, targetId, snoozeMinutes } = req.body || {};
      const data = await services.ecoGuard.restoreTarget({
        domain,
        targetId,
        snoozeMinutes: snoozeMinutes !== undefined ? Number(snoozeMinutes) : 180,
        source: req.user?.email || 'app'
      });
      res.json({ success: Boolean(data.ok), data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/eco-guard/recompute', (req, res) => {
    if (!services.ecoGuard) {
      return res.status(503).json({ success: false, error: 'EcoGuardService non inizializzato' });
    }
    try {
      const data = services.ecoGuard.recomputeTraining();
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/eco-guard/evaluate', async (req, res) => {
    if (!services.ecoGuard) {
      return res.status(503).json({ success: false, error: 'EcoGuardService non inizializzato' });
    }
    try {
      const dryRun = Boolean(req.body?.dryRun);
      const data = await services.ecoGuard.evaluateTick({ dryRun });
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });
};
