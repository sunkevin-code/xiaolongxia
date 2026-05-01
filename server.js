const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');

const app = express();
const PORT = process.env.PORT || 3456;

// ─── Middleware ───────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ─── Health Check (must be before static files) ──────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    memory: `${(process.memoryUsage().rss / 1024 / 1024).toFixed(1)}MB`,
    node: process.version,
    arch: os.arch(),
    platform: os.platform(),
  });
});

app.use(express.static(path.join(__dirname, 'public')));

// ─── Request Logger ──────────────────────────────────────
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    if (req.path.startsWith('/api/')) {
      console.log(`[${req.method}] ${req.path} → ${res.statusCode} (${ms}ms)`);
    }
  });
  next();
});

// ─── Route Auto-loader ───────────────────────────────────
const routesDir = path.join(__dirname, 'routes');
if (fs.existsSync(routesDir)) {
  fs.readdirSync(routesDir)
    .filter(f => f.endsWith('.js'))
    .forEach(f => {
      const name = f.replace('.js', '');
      try {
        require(path.join(routesDir, f))(app);
        console.log(`  ✅ [route] ${name}`);
      } catch (e) {
        console.error(`  ❌ [route] ${name}: ${e.message}`);
      }
    });
}

// ─── Global Error Handler ────────────────────────────────
app.use((err, req, res, _next) => {
  console.error('[ERROR]', err.message);
  res.status(500).json({ error: err.message });
});

// ─── Start ───────────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🦞 小龙虾管理中心运行在 :${PORT}`);
  console.log(`   🌐 本机    http://localhost:${PORT}`);
  console.log(`   🏠 内网    http://${getLocalIP()}:${PORT}`);
});

function getLocalIP() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

// ─── Uncaught Handler ────────────────────────────────────
process.on('uncaughtException', (e) => console.error('[FATAL] uncaughtException:', e.message));
process.on('unhandledRejection', (e) => console.error('[FATAL] unhandledRejection:', e.message));
