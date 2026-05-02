const fs = require('fs');
const path = require('path');
const os = require('os');
const HOME = os.homedir();
const SESSION_DIR = path.join(HOME, '.openclaw/agents/main/sessions');

// ─── JSONL 解析 ──────────────────────────────────────────
function parseJsonl(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    return content.trim().split('\n')
      .map(line => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

// ─── 文本提取 ────────────────────────────────────────────
function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter(c => c && c.type === 'text').map(c => c.text || '').join(' ');
  }
  return '';
}

// ─── 计算会话数据 ────────────────────────────────────────
function calcSessionData(entries) {
  let msgCount = 0, inputChars = 0, outputChars = 0, inputTokens = 0, outputTokens = 0, cacheRead = 0;
  let model = 'unknown', firstTime = null, lastTime = null;
  let toolCalls = 0;
  const toolUsage = {};
  const hourlyMsgs = Array(24).fill(0);

  entries.forEach(e => {
    if (e.type !== 'message') return;
    const msg = e.message || {};
    const role = msg.role || '';
    const content = msg.content || [];

    // 提取文本
    const text = extractText(content);

    // 按角色统计
    if (role === 'user') {
      inputChars += text.length;
    } else if (role === 'assistant') {
      outputChars += text.length;
    }

    // 统计消息数（只计 user 和 assistant）
    if (role === 'user' || role === 'assistant') {
      msgCount++;
    }

    // 时间
    if (e.timestamp) {
      const t = new Date(e.timestamp).getTime();
      if (!isNaN(t)) {
        if (!firstTime || t < firstTime) firstTime = t;
        if (!lastTime || t > lastTime) lastTime = t;
        // 小时分布
        const h = new Date(e.timestamp).getHours();
        if (h >= 0 && h < 24) hourlyMsgs[h]++;
      }
    }

    // tokens
    const usage = msg.usage || {};
    if (usage.input) inputTokens += usage.input;
    if (usage.output) outputTokens += usage.output;
    if (usage.cacheRead) cacheRead += usage.cacheRead;

    // tool calls
    if (Array.isArray(content)) {
      content.forEach(c => {
        if (c && (c.type === 'toolCall' || c.type === 'tool_call')) {
          toolCalls++;
          const name = c.name || c.function?.name || 'unknown';
          toolUsage[name] = (toolUsage[name] || 0) + 1;
        }
      });
    }

    // model
    if (msg.model || msg.provider) {
      model = msg.provider + '/' + msg.model;
    }
  });

  const duration = firstTime && lastTime ? Math.round((lastTime - firstTime) / 1000) : 0;
  const totalTokens = inputTokens + outputTokens + cacheRead;

  return {
    msgCount,
    inputChars,
    outputChars,
    inputTokens,
    outputTokens,
    cacheRead,
    totalTokens,
    model,
    firstTime,
    lastTime,
    duration,
    toolCalls,
    toolUsage,
    hourlyMsgs,
  };
}

// ─── 主统计 ──────────────────────────────────────────────
function loadStats() {
  try {
    if (!fs.existsSync(SESSION_DIR)) return null;

    const files = fs.readdirSync(SESSION_DIR).filter(f => f.endsWith('.jsonl'));

    let totalSessions = 0, totalMessages = 0, totalInputChars = 0, totalOutputChars = 0;
    let totalInputTokens = 0, totalOutputTokens = 0, totalCacheRead = 0;
    let totalToolCalls = 0;
    const dailyMap = {};
    const allToolUsage = {};
    let sessionModels = [];
    const recentSessions = [];

    files.forEach(file => {
      const entries = parseJsonl(path.join(SESSION_DIR, file));
      if (entries.length < 2) return;

      const data = calcSessionData(entries);
      totalSessions++;
      totalMessages += data.msgCount;
      totalInputChars += data.inputChars;
      totalOutputChars += data.outputChars;
      totalInputTokens += data.inputTokens;
      totalOutputTokens += data.outputTokens;
      totalCacheRead += data.cacheRead;
      totalToolCalls += data.toolCalls;

      // 工具使用汇总
      Object.entries(data.toolUsage).forEach(([k, v]) => {
        allToolUsage[k] = (allToolUsage[k] || 0) + v;
      });

      // 模型
      if (data.model && data.model !== 'unknown' && !sessionModels.includes(data.model)) {
        sessionModels.push(data.model);
      }

      // 日统计
      if (data.firstTime) {
        const day = new Date(data.firstTime).toISOString().substring(0, 10);
        if (!dailyMap[day]) dailyMap[day] = { msgs: 0, inputChars: 0, outputChars: 0, inputTokens: 0, outputTokens: 0 };
        dailyMap[day].msgs += data.msgCount;
        dailyMap[day].inputChars += data.inputChars;
        dailyMap[day].outputChars += data.outputChars;
        dailyMap[day].inputTokens += data.inputTokens;
        dailyMap[day].outputTokens += data.outputTokens;
      }

      // 最近会话
      recentSessions.push({
        file,
        time: data.lastTime ? new Date(data.lastTime).toISOString() : null,
        msgs: data.msgCount,
        inChars: data.inputChars,
        outChars: data.outputChars,
        inTokens: data.inputTokens,
        outTokens: data.outputTokens,
        model: data.model,
        duration: data.duration,
        toolCalls: data.toolCalls,
      });
    });

    // 排序：最新的在最前
    recentSessions.sort((a, b) => new Date(b.time || 0) - new Date(a.time || 0));

    // 日统计数组
    const daily = Object.entries(dailyMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([date, data]) => ({ date, ...data }));

    const totalTokens = totalInputTokens + totalOutputTokens + totalCacheRead;
    // 按 deepseek-chat 价格估算：输入 ¥2/1M tokens，输出 ¥8/1M tokens
    const costInput = (totalInputTokens / 1000000) * 2;
    const costOutput = (totalOutputTokens / 1000000) * 8;
    const estimatedCostCNY = (costInput + costOutput).toFixed(4);

    // 热门工具排序
    const topTools = Object.entries(allToolUsage)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([name, count]) => ({ name, count }));

    return {
      sessions: totalSessions,
      messages: totalMessages,
      inputChars: totalInputChars,
      outputChars: totalOutputChars,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      cacheRead: totalCacheRead,
      totalTokens,
      estimatedCostCNY,
      toolCalls: totalToolCalls,
      topTools,
      models: sessionModels,
      daily,
      recentSessions: recentSessions.slice(0, 10),
    };
  } catch (e) {
    return { error: e.message };
  }
}

module.exports = function (app) {
  app.get('/api/stats', (req, res) => {
    const stats = loadStats();
    if (stats) res.json(stats);
    else res.json({
      sessions: 0, messages: 0, inputChars: 0, outputChars: 0,
      inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostCNY: '0.00',
      toolCalls: 0, topTools: [], models: [], daily: [], recentSessions: [],
    });
  });
};
