const fs = require('fs');
const path = require('path');
const os = require('os');
const HOME = os.homedir();
const MAIN_CONFIG = path.join(HOME, '.openclaw/openclaw.json');
const MODELS_FILE = path.join(HOME, '.openclaw/agents/main/agent/models.json');

function readConfig() {
  try { return JSON.parse(fs.readFileSync(MAIN_CONFIG, 'utf-8')); }
  catch (e) {
    try { return JSON.parse(fs.readFileSync(MODELS_FILE, 'utf-8')); }
    catch (e2) { return {}; }
  }
}

function getSystemInfo() {
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    uptime: Math.floor(os.uptime()),
    nodeVersion: process.version,
    cpus: os.cpus().length,
    memory: { total: os.totalmem(), free: os.freemem() },
    loadAvg: os.loadavg(),
  };
}

module.exports = function (app) {
  app.get('/api/config', (req, res) => {
    try { res.json(readConfig()); }
    catch (e) { res.json({}); }
  });

  app.put('/api/config/models', (req, res) => {
    try {
      const { mode, providers } = req.body;
      if (mode !== 'merge') return res.status(400).json({ error: 'mode must be merge' });

      const existing = readConfig();
      if (!existing.models) existing.models = {};
      if (!existing.models.providers) existing.models.providers = {};

      // Merge providers
      Object.entries(providers || {}).forEach(([key, val]) => {
        existing.models.providers[key] = val;
      });

      fs.writeFileSync(MAIN_CONFIG, JSON.stringify(existing, null, 2));
      try { fs.writeFileSync(MODELS_FILE, JSON.stringify(existing.models, null, 2)); } catch (_) {}

      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/system', (req, res) => {
    try { res.json(getSystemInfo()); }
    catch (e) { res.json({ hostname: '?', platform: '?', arch: '?', uptime: 0, nodeVersion: process.version, cpus: 0, memory: { total: 0, free: 0 }, loadAvg: [] }); }
  });
};
