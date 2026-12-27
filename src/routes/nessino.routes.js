const { generateGoogleHomeScripts } = require('../nessino-bridge');

/**
 * Route protette per la lampada Artemide Nessino (4x IKEA KAJPLATS Matter-over-Thread)
 * tramite Google HomeGraph & Script Editor.
 */
module.exports = function registerNessinoRoutes(app, services) {
  const getBridge = () => services.nessinoBridge || require('../nessino-bridge');
  const getHomeGraph = () => services.googleHomeGraph || require('../google-homegraph');

  app.get('/api/nessino/status', (req, res) => {
    try {
      const state = getBridge().getState();
      res.json({ success: true, data: state });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get('/api/nessino/scripts', (req, res) => {
    try {
      const realRoom = req.query?.realRoom ? String(req.query.realRoom) : undefined;
      const bridgeRoom = req.query?.bridgeRoom ? String(req.query.bridgeRoom) : undefined;
      const scripts = generateGoogleHomeScripts({ realRoom, bridgeRoom });
      res.json({
        success: true,
        data: {
          scripts,
          instructions: [
            '1. Clicca "Sincronizza dispositivi Google Home" per far comparire i 5 dispositivi virtuali nella stanza "Bridge Home OS".',
            '2. Apri Google Home for Web (home.google.com) -> Automazioni -> Script Editor.',
            '3. Crea 3 nuove automazioni e incolla ciascuno dei 3 script YAML qui sotto, poi salva e attiva.'
          ]
        }
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/nessino/color', async (req, res) => {
    try {
      const bridge = getBridge();
      const { hex, kelvin, brightness } = req.body || {};
      let result = null;

      if (hex !== undefined && hex !== null && String(hex).trim() !== '') {
        result = await bridge.setColorHex(hex);
      } else if (kelvin !== undefined && kelvin !== null && Number.isFinite(Number(kelvin))) {
        result = await bridge.setColorTemperature(Number(kelvin));
      }

      if (brightness !== undefined && brightness !== null && Number.isFinite(Number(brightness))) {
        result = await bridge.setBrightness(Number(brightness));
      }

      if (!result) {
        return res.status(400).json({
          success: false,
          error: 'Specifica almeno uno tra hex, kelvin o brightness.'
        });
      }

      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/nessino/sync', async (req, res) => {
    try {
      const hg = getHomeGraph();
      const result = await hg.requestSync();
      if (!result.ok) {
        return res.status(result.statusCode === 403 ? 403 : 400).json({
          success: false,
          error: result.error || 'Sincronizzazione HomeGraph non riuscita.',
          statusCode: result.statusCode || null,
          homegraph: hg.getStatus()
        });
      }
      res.json({
        success: true,
        data: result,
        homegraph: hg.getStatus()
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });
};
