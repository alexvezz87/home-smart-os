/**
 * Route protette per dispositivi Shelly Gen3 (RPC HTTP locale).
 */
module.exports = function registerShellyRoutes(app, services) {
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
};
