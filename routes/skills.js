const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const HOME = os.homedir();
const CLAWHUB = path.join(HOME, '.local/lib/nodejs/node-v22.22.2-linux-arm64/bin/clawhub');

const SKILL_DIRS = {
  workspace: path.join(HOME, '.openclaw/workspace/skills'),
  builtin: path.join(HOME, '.local/share/pnpm/global/5/.pnpm/openclaw@2026.3.8_@emnapi+core@1.10.0_@emnapi+runtime@1.10.0_@napi-rs+canvas@0.1.100_@t_da10d126819de4b213b6df8422d90591/node_modules/openclaw/skills'),
  qqbot: path.join(HOME, '.openclaw/extensions/openclaw-qqbot/skills'),
  agents: path.join(HOME, '.agents/skills'),
};

function safeExec(cmd, t = 10000) {
  return new Promise(r => exec(cmd, { timeout: t }, (e, stdout, stderr) => {
    r({ err: e ? e.message : null, stdout: (stdout || '').toString(), stderr: (stderr || '').toString() });
  }));
}

function readDir(dir) {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter(f => fs.statSync(path.join(dir, f)).isDirectory())
      .map(f => ({ slug: f, name: f, desc: '', version: '0.1' }));
  } catch { return []; }
}

module.exports = function (app) {
  app.get('/api/skills', (req, res) => {
    res.json({
      workspace: readDir(SKILL_DIRS.workspace),
      builtin: readDir(SKILL_DIRS.builtin),
      qqbot: readDir(SKILL_DIRS.qqbot),
      agents: readDir(SKILL_DIRS.agents),
    });
  });

  app.get('/api/skills/detail/:name', (req, res) => {
    const { name } = req.params;
    for (const [source, dir] of Object.entries(SKILL_DIRS)) {
      const d = path.join(dir, name);
      const skillMd = path.join(d, 'SKILL.md');
      if (fs.existsSync(d) && fs.existsSync(skillMd)) {
        try {
          return res.json({ content: fs.readFileSync(skillMd, 'utf-8'), source, meta: { slug: name, version: '0.1' } });
        } catch (e) { return res.status(500).json({ error: e.message }); }
      }
    }
    res.status(404).json({ error: 'not found' });
  });

  app.get('/api/skills/search', async (req, res) => {
    const q = (req.query.q || '').trim();
    if (!q) return res.json({ results: [] });

    const r = await safeExec(`${CLAWHUB} search "${q.replace(/"/g, '\\"')}"`);
    const installed = {};
    readDir(SKILL_DIRS.workspace).forEach(s => installed[s.slug] = true);

    if (r.stdout) {
      const results = [];
      const re = /^(\S+)\s+(.+?)\s+\(([\d.]+)\)$/;
      r.stdout.split('\n').forEach(line => {
        const m = line.match(re);
        if (m) results.push({ slug: m[1], name: m[1], description: m[2].trim(), score: parseFloat(m[3]), installed: !!installed[m[1]] });
      });
      return res.json({ results: results.slice(0, 30) });
    }
    res.json({ results: [] });
  });

  app.get('/api/skills/browse', async (req, res) => {
    const r = await safeExec(`${CLAWHUB} explore --json`);
    const installed = {};
    readDir(SKILL_DIRS.workspace).forEach(s => installed[s.slug] = true);

    let items = [];
    try {
      const p = JSON.parse(r.stdout);
      items = Array.isArray(p) ? p : (p.items || []);
    } catch { try { items = JSON.parse(r.stdout.replace(/^[^{[]+/, '')).items || []; } catch {} }

    const results = items.slice(0, 30).map(s => ({
      slug: s.slug || s.name,
      name: s.name || s.slug,
      version: s.version || '',
      description: s.description || '',
      installed: !!installed[s.slug || s.name],
    }));
    res.json({ results });
  });

  app.post('/api/skills/install', async (req, res) => {
    const { slug } = req.body;
    if (!slug) return res.status(400).json({ error: 'slug required' });

    const sanitized = slug.replace(/[^a-z0-9-]/gi, '');
    const r = await safeExec(`${CLAWHUB} install ${sanitized}`, 30000);
    const success = !r.err || r.stdout.includes('installed') || r.stdout.includes('done');
    res.json({ success, error: r.err });
  });

  app.post('/api/skills/uninstall', (req, res) => {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });

    const d = path.join(SKILL_DIRS.workspace, name);
    if (fs.existsSync(d)) {
      fs.rmSync(d, { recursive: true, force: true });
      res.json({ success: true });
    } else {
      res.json({ success: false, error: 'not found' });
    }
  });
};
