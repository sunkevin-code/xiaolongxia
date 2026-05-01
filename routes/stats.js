const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const HOME = os.homedir();
const SESSION_DIR = path.join(HOME, '.openclaw/agents/main/sessions');

function safeExec(cmd, t = 15000) {
  return new Promise(r => exec(cmd, { timeout: t }, (e, stdout, stderr) => {
    r({ err: e ? e.message : null, stdout: (stdout || '').toString(), stderr: (stderr || '').toString() });
  }));
}

function loadSessions() {
  try {
    if (!fs.existsSync(SESSION_DIR)) return [];
    return fs.readdirSync(SESSION_DIR)
      .filter(f => f.endsWith('.jsonl'))
      .map(f => {
        try {
          const content = fs.readFileSync(path.join(SESSION_DIR, f), 'utf-8');
          const lines = content.trim().split('\n').filter(Boolean);
          const msgs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
          return { file: f, date: f.substring(0, 10), msgs };
        } catch { return null; }
      })
      .filter(Boolean);
  } catch { return []; }
}

function calcStats(sessions) {
  let totalMessages = 0, totalInput = 0, totalOutput = 0;
  const dailyMap = {};

  sessions.forEach(({ date, msgs }) => {
    const count = msgs.length;
    totalMessages += count;

    if (!dailyMap[date]) dailyMap[date] = { msgs: 0, input: 0, output: 0 };

    msgs.forEach(m => {
      const msg = m.message || m;
      const role = msg.role || 'user';
      const content = msg.content || '';
      const text = typeof content === 'string' ? content : '';
      const len = text.length;

      if (role === 'user') { totalInput += len; dailyMap[date].input += len; }
      else if (role === 'assistant') { totalOutput += len; dailyMap[date].output += len; }

      dailyMap[date].msgs++;
    });
  });

  const totalTokens = Math.round((totalInput + totalOutput) * 0.25);
  const costCNY = (totalTokens / 1000000 * 4).toFixed(2);
  const totalSessions = sessions.length;

  const keys = Object.keys(dailyMap).sort();
  const daily = keys.slice(-14).map(k => ({
    date: k,
    msgs: dailyMap[k].msgs,
    input: dailyMap[k].input,
    output: dailyMap[k].output,
  }));

  return { sessions: totalSessions, messages: totalMessages, inputChars: totalInput, outputChars: totalOutput, totalTokens, estimatedCostCNY: costCNY, daily };
}

module.exports = function (app) {
  app.get('/api/stats', (req, res) => {
    try {
      const sessions = loadSessions();
      res.json(calcStats(sessions));
    } catch {
      res.json({ sessions: 0, messages: 0, inputChars: 0, outputChars: 0, totalTokens: 0, estimatedCostCNY: '0.00', daily: [] });
    }
  });
};
