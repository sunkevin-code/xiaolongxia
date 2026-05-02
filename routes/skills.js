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
      .map(f => {
        const fullPath = path.join(dir, f);
        const disabled = !fs.existsSync(path.join(fullPath, 'SKILL.md'));
        const skillMdPath = disabled
          ? path.join(fullPath, 'SKILL.md.disabled')
          : path.join(fullPath, 'SKILL.md');
        let desc = '';
        let summary = '';
        if (fs.existsSync(skillMdPath)) {
          try {
            const content = fs.readFileSync(skillMdPath, 'utf-8');
            // 取前两行非空、非标题行作为简述
            const lines = content.split('\n');
            for (const l of lines) {
              const t = l.trim();
              if (t && !t.startsWith('#') && !t.startsWith('---')) {
                if (!desc) { desc = t.substring(0, 80); continue; }
                if (!summary && t.length > 10) { summary = t.substring(0, 60); break; }
              }
            }
          } catch (_) {}
        }
        return {
          slug: f,
          name: f,
          desc: desc,
          summary: summary,
          version: '0.1',
          disabled: disabled,
          disabledFile: disabled ? 'SKILL.md.disabled' : null,
        };
      });
  } catch { return []; }
}


// ─── 安全风险扫描 ──────────────────────────────────────
const RISK_RULES = [
  { keyword: 'exec',      risk: 10, level: 'critical', name: 'Shell执行' },
  { keyword: 'ssh',       risk: 10, level: 'critical', name: 'SSH访问' },
  { keyword: 'rm -rf',    risk: 10, level: 'critical', name: '危险删除' },
  { keyword: 'sudo',      risk: 9,  level: 'critical', name: '特权执行' },
  { keyword: 'write',     risk: 7,  level: 'high',     name: '文件写入' },
  { keyword: 'edit',      risk: 7,  level: 'high',     name: '文件编辑' },
  { keyword: 'delete',    risk: 8,  level: 'critical', name: '文件删除' },
  { keyword: 'curl',      risk: 5,  level: 'medium',   name: 'HTTP请求' },
  { keyword: 'web_fetch', risk: 4,  level: 'medium',   name: 'Web抓取' },
  { keyword: 'browser',   risk: 7,  level: 'high',     name: '浏览器控制' },
  { keyword: 'npm',       risk: 6,  level: 'high',     name: '包安装' },
  { keyword: 'install',   risk: 6,  level: 'high',     name: '应用安装' },
  { keyword: 'message',   risk: 3,  level: 'low',      name: '消息发送' },
  { keyword: 'process',   risk: 2,  level: 'low',      name: '进程管理' },
  { keyword: 'memory_',   risk: 2,  level: 'low',      name: '记忆读写' },
];

function scanSkillRisk(name, mdContent) {
  const combined = (name + ' ' + mdContent).toLowerCase();
  const findings = [];
  let totalScore = 0;

  RISK_RULES.forEach(rule => {
    if (combined.includes(rule.keyword)) {
      findings.push({ name: rule.name, score: rule.risk, level: rule.level });
      totalScore += rule.risk;
    }
  });

  // 计算风险等级
  let overallRisk = 'safe';
  if (totalScore >= 15) overallRisk = 'critical';
  else if (totalScore >= 10) overallRisk = 'high';
  else if (totalScore >= 5) overallRisk = 'medium';
  else if (totalScore >= 2) overallRisk = 'low';

  return {
    name,
    riskScore: totalScore,
    riskLevel: overallRisk,
    findings,
    disabled: false,
  };
}

function scanAllSkills() {
  const results = [];
  const dirs = [
    { label: 'workspace', path: SKILL_DIRS.workspace },
    { label: 'builtin', path: SKILL_DIRS.builtin },
    { label: 'qqbot', path: SKILL_DIRS.qqbot },
    { label: 'agents', path: SKILL_DIRS.agents },
  ];

  dirs.forEach(({ label, path: dirPath }) => {
    if (!fs.existsSync(dirPath)) return;
    fs.readdirSync(dirPath).forEach(name => {
      const skillDir = path.join(dirPath, name);
      if (!fs.statSync(skillDir).isDirectory()) return;
      const skillMd = path.join(skillDir, 'SKILL.md');
      let mdContent = '';
      if (fs.existsSync(skillMd)) {
        try { mdContent = fs.readFileSync(skillMd, 'utf-8'); } catch (_) {}
      }
      const scan = scanSkillRisk(name, mdContent);
      scan.disabled = !fs.existsSync(skillMd);
      scan.source = label;
      scan.skillMdExists = fs.existsSync(skillMd);
      results.push(scan);
    });
  });

  results.sort((a, b) => b.riskScore - a.riskScore);
  return {
    total: results.length,
    critical: results.filter(r => r.riskLevel === 'critical').length,
    high: results.filter(r => r.riskLevel === 'high').length,
    medium: results.filter(r => r.riskLevel === 'medium').length,
    low: results.filter(r => r.riskLevel === 'low').length,
    safe: results.filter(r => r.riskLevel === 'safe').length,
    disabled: results.filter(r => r.disabled).length,
    skills: results,
  };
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
      name: s.displayName || s.name || s.slug,
      version: s.version || (s.tags && s.tags.latest) || '',
      description: s.summary || s.description || '',
      installed: !!installed[s.slug || s.name],
    }));
    res.json({ results });
  });

  app.get('/api/skills/scan', (req, res) => {
    res.json(scanAllSkills());
  });

  app.post('/api/skills/scan/toggle', (req, res) => {
    try {
      const { name, enable } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'name required' });

      const dirs = [
        SKILL_DIRS.workspace,
        SKILL_DIRS.agents,
      ];

      let foundDir = null;
      for (const d of dirs) {
        const sd = path.join(d, name);
        if (fs.existsSync(sd) && fs.statSync(sd).isDirectory()) { foundDir = sd; break; }
      }
      if (!foundDir) return res.status(404).json({ success: false, error: 'not found' });

      const skillMd = path.join(foundDir, 'SKILL.md');
      const disabledMd = path.join(foundDir, 'SKILL.md.disabled');

      if (enable) {
        if (fs.existsSync(disabledMd)) {
          fs.renameSync(disabledMd, skillMd);
          return res.json({ success: true, action: 'enabled', name });
        }
        return res.json({ success: true, action: 'already_enabled', name });
      } else {
        if (fs.existsSync(skillMd)) {
          fs.renameSync(skillMd, disabledMd);
          return res.json({ success: true, action: 'disabled', name });
        }
        return res.json({ success: true, action: 'already_disabled', name });
      }
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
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
