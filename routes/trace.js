const fs = require('fs');
const path = require('path');
const os = require('os');
const HOME = os.homedir();
const SESSION_DIR = path.join(HOME, '.openclaw/agents/main/sessions');

// ─── Risk Map ────────────────────────────────────────────
const RISK_MAP = {
  exec: 10, ssh: 10, npm: 8, install: 8, uninstall: 8,
  write: 7, edit: 6, delete: 8, curl: 5, web_fetch: 4,
  web_search: 2, read: 3, message: 3, memory_: 2, session: 3,
  process: 1, browser: 7, nodes: 6, clawhub: 5,
};
const DEFAULT_RISK = 3;

function getRisk(name) {
  for (const [key, val] of Object.entries(RISK_MAP)) {
    if (name.indexOf(key) === 0) return val;
  }
  return DEFAULT_RISK;
}

function riskLevel(score) {
  if (score >= 8) return 'critical';
  if (score >= 5) return 'high';
  if (score >= 3) return 'medium';
  return 'low';
}

// ─── Tool Permissions ────────────────────────────────────
const PERMISSION_MAP = [
  { name: 'Shell执行', icon: '🔴', level: 'root-equivalent', desc: '任意系统命令执行', match: 'exec' },
  { name: '文件修改', icon: '🟡', level: 'write', desc: '读写编辑文件', match: ['write', 'edit'] },
  { name: '文件读取', icon: '🟢', level: 'read', desc: '读取文件内容', match: 'read' },
  { name: '网络访问', icon: '🟡', level: 'network', desc: 'HTTP外部访问', match: ['curl', 'web_fetch'] },
  { name: '搜索', icon: '🟢', level: 'safe', desc: 'Web搜索', match: 'web_search' },
  { name: '安装', icon: '🔴', level: 'install', desc: '包或模块安装', match: ['npm', 'install', 'clawhub'] },
  { name: '通信', icon: '🟡', level: 'msg', desc: '发送消息', match: 'message' },
  { name: '浏览器', icon: '🟡', level: 'browser', desc: '浏览器控制', match: 'browser' },
  { name: '记忆', icon: '🟢', level: 'memory', desc: '读写记忆文件', match: 'memory_' },
];

function buildPermissions(tools) {
  return PERMISSION_MAP.filter(p => {
    const matches = Array.isArray(p.match) ? p.match : [p.match];
    return matches.some(m => tools[m]);
  }).map(p => ({ name: p.name, icon: p.icon, level: p.level, desc: p.desc }));
}

// ─── Message/Tool Extraction ─────────────────────────────
function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(c => {
      if (c.type === 'text') return c.text || '';
      if (c.type === 'toolCall' || c.type === 'tool_call') return '';
      return '';
    }).join(' ');
  }
  return '';
}

function extractFilePaths(text) {
  const files = [];
  const matches = text.match(/\/[a-zA-Z0-9_\-\/]+\.[a-zA-Z]+/g);
  if (matches) {
    matches.forEach(fp => {
      if (fp.length > 5 && fp.length < 200) {
        const norm = fp.startsWith(HOME) ? '~' + fp.slice(HOME.length) : fp;
        files.push(`📄 ${norm}`);
      }
    });
  }
  return files;
}

// ─── Session Processing ──────────────────────────────────
function processSessionFile(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.trim().split('\n').filter(Boolean);
    const msgs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    if (msgs.length < 2) return null;

    const meta = msgs[0];
    const startTime = meta.timestamp || msgs[1]?.timestamp || null;
    const cwd = meta.cwd || HOME;

    const timeline = [];
    const tools = {};
    const files = {};
    let model = 'deepseek-chat';
    let totalRisk = 0;
    let toolCallCount = 0;

    msgs.forEach((m, idx) => {
      if (idx === 0) return;
      const msg = m.message || m;
      const { role = 'user', content } = msg;
      const time = m.timestamp || null;
      const text = extractTextFromContent(content);

      if (m.model || msg.model) model = m.model || msg.model;

      // Extract tool calls
      if (Array.isArray(content)) {
        content.forEach(c => {
          if (c.type === 'toolCall' || c.type === 'tool_call') {
            const toolName = c.name || c.function?.name || 'unknown';
            toolCallCount++;
            tools[toolName] = (tools[toolName] || 0) + 1;

            const args = c.arguments || c.function?.arguments || {};
            const filePath = args.path || args.file_path || args.dest || '';
            if (filePath) files[normalizePath(filePath)] = true;

            timeline.push({
              type: 'tool', name: toolName, time,
              detail: args.command || args.path || args.url || args.query || '',
              risk: getRisk(toolName),
            });
          }
        });
      }

      // Track file mentions in text
      extractFilePaths(text).forEach(fp => files[fp] = true);

      if (role === 'user') {
        timeline.push({ type: 'user', time, detail: text.substring(0, 120) });
      } else if (role === 'assistant' && text.length > 10) {
        timeline.push({ type: 'llm', time, detail: text.substring(0, 120) });
      }
    });

    // Calculate metrics
    const toolNames = Object.keys(tools);
    const totalRiskScore = toolNames.reduce((s, t) => s + getRisk(t) * (tools[t] || 1), 0);
    const avgRisk = toolNames.length ? Math.round(totalRiskScore / toolNames.length) : 0;

    // Build tasks from timeline
    const tasks = buildTasks(timeline);

    return {
      id: path.basename(filePath).replace('.jsonl', '').substring(0, 8),
      start: startTime,
      messages: msgs.length - 1,
      model,
      toolCount: toolCallCount,
      tools: toolNames,
      toolCounts: tools,
      files: Object.keys(files).slice(0, 15),
      risk: riskLevel(avgRisk),
      riskScore: avgRisk,
      permissions: buildPermissions(tools),
      timeline: timeline.slice(0, 50),
      tasks: tasks.slice(0, 20),
      cwd,
    };
  } catch (_) {
    return null;
  }
}

function normalizePath(fp) {
  if (fp.includes(HOME)) return '~' + fp.slice(HOME.length);
  return fp;
}

function buildTasks(timeline) {
  const tasks = [];
  let current = null;

  timeline.forEach(ev => {
    if (ev.type === 'tool') {
      if (!current) {
        current = { name: ev.name, steps: [ev], tools: {}, risk: ev.risk || 0 };
        current.tools[ev.name] = 1;
      } else {
        current.steps.push(ev);
        current.tools[ev.name] = (current.tools[ev.name] || 0) + 1;
        if ((ev.risk || 0) > current.risk) current.risk = ev.risk || 0;
      }
      if (current.steps.length >= 10) { tasks.push(current); current = null; }
    } else if (ev.type === 'user' && current) {
      tasks.push(current);
      current = null;
    }
  });
  if (current) tasks.push(current);
  return tasks;
}

// ─── Route ───────────────────────────────────────────────
module.exports = function (app) {
  app.get('/api/agent/trace', (req, res) => {
    try {
      const allFiles = fs.existsSync(SESSION_DIR)
        ? fs.readdirSync(SESSION_DIR).filter(f => f.endsWith('.jsonl')).sort().reverse().slice(0, 5)
        : [];

      const sessions = allFiles
        .map(f => processSessionFile(path.join(SESSION_DIR, f)))
        .filter(Boolean)
        .sort((a, b) => new Date(b.start || 0) - new Date(a.start || 0));

      res.json({ sessions, count: sessions.length });
    } catch (e) {
      res.json({ sessions: [], count: 0, error: e.message });
    }
  });
};
