/**
 * Route per dispositivi Shelly Gen3 (RPC HTTP locale) e BTHome Door/Window.
 */
function registerShellyWebhookRoute(app, services) {
  app.post('/api/shelly/bthome-event', async (req, res) => {
    try {
      if (!services.shellyBthome) {
        return res.status(503).json({ success: false, error: 'Servizio Shelly BTHome non inizializzato' });
      }
      const authToken = req.get('X-Shelly-Secret') || req.body?.secret || '';
      const result = await services.shellyBthome.handleBthomeEvent(req.body || {}, authToken);
      if (!result.success) {
        return res.status(result.statusCode || 400).json(result);
      }
      res.json(result);
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });
}

function registerShellyRoutes(app, services) {
  app.get('/api/shelly/status', (req, res) => {
    try {
      const data = services.shellyEnergy?.getStatus?.() || {
        paused: false,
        initialized: false,
        pollIntervalMs: 15000,
        configuredCount: 0,
        onlineCount: 0,
        totalPowerW: 0,
        devices: []
      };
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/shelly/config', async (req, res) => {
    try {
      if (!services.shellyEnergy) {
        return res.status(503).json({ success: false, error: 'Servizio Shelly non inizializzato' });
      }
      const data = await services.shellyEnergy.updateConfig(req.body || {});
      res.json({ success: true, data });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/shelly/devices/:id/toggle', async (req, res) => {
    try {
      if (!services.shellyEnergy) {
        return res.status(503).json({ success: false, error: 'Servizio Shelly non inizializzato' });
      }
      const { on, force = false } = req.body || {};
      const result = await services.shellyEnergy.setSwitch(req.params.id, Boolean(on), { force: Boolean(force) });
      if (!result.success) {
        return res.status(result.blocked ? 403 : 400).json(result);
      }
      res.json(result);
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/shelly/test', async (req, res) => {
    try {
      if (!services.shellyEnergy) {
        return res.status(503).json({ success: false, error: 'Servizio Shelly non inizializzato' });
      }
      const { host } = req.body || {};
      const result = await services.shellyEnergy.testDevice(host);
      if (!result.success) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/shelly/bthome/status', (req, res) => {
    try {
      const data = services.shellyBthome?.getStatus?.() || {
        paused: false,
        initialized: false,
        webhookSecretConfigured: false,
        openTooLongMinutes: 5,
        welcomeOnDoorOpen: true,
        alertWhenAway: true,
        configuredCount: 0,
        withTelemetryCount: 0,
        doors: []
      };
      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/shelly/bthome/config', async (req, res) => {
    try {
      if (!services.shellyBthome) {
        return res.status(503).json({ success: false, error: 'Servizio Shelly BTHome non inizializzato' });
      }
      const data = await services.shellyBthome.updateConfig(req.body || {});
      res.json({ success: true, data });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.get('/api/shelly/bthome/script', (req, res) => {
    try {
      if (!services.shellyBthome) {
        return res.status(503).json({ success: false, error: 'Servizio Shelly BTHome non inizializzato' });
      }
      const baseUrl = typeof services.getRequestBaseUrl === 'function'
        ? services.getRequestBaseUrl(req)
        : `${req.protocol}://${req.get('host')}`;
      const webhookUrl = `${String(baseUrl || '').replace(/\/+$/, '')}/api/shelly/bthome-event`;
      const script = services.shellyBthome.buildGatewayScript(webhookUrl);
      res.json({ success: true, webhookUrl, script });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });
}

module.exports = registerShellyRoutes;
module.exports.registerShellyWebhookRoute = registerShellyWebhookRoute;
