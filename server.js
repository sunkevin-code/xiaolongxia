const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');

const app = express();
const PORT = process.env.PORT || 3456;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ─── Version Bump ─────────────────────────────────────────
function bumpVersion() {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  try {
    const now = new Date();
    const ts = now.getFullYear() +
      String(now.getMonth() + 1).padStart(2, '0') +
      String(now.getDate()).padStart(2, '0') +
      String(now.getHours()).padStart(2, '0') +
      String(now.getMinutes()).padStart(2, '0') +
      String(now.getSeconds()).padStart(2, '0');
    let html = fs.readFileSync(indexPath, 'utf-8');
    html = html.replace(/__APP_VERSION__/g, ts);
    html = html.replace(/(class="sidebar-footer">)v?[\dT]+/g, '$1v' + ts);
    html = html.replace(/(sidebar-footer">)v?/, '$1');
    fs.writeFileSync(indexPath, html);
    return ts;
  } catch (e) {
    return 'dev';
  }
}
const VERSION = bumpVersion();

// ─── Middleware ───────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ─── Version API ─────────────────────────────────────────
app.get('/api/version', (req, res) => {
  res.json({ version: VERSION, buildTime: new Date().toISOString(), uptime: Math.floor(process.uptime()) });
});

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
const server = app.listen(PORT, '0.0.0.0', () => {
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

// ─── Graceful Shutdown ──────────────────────────────────
function shutdown(signal) {
  console.log(`\n[${signal}] 关闭服务器...`);
  server.close(() => {
    console.log('✅ 服务器已关闭');
    process.exit(0);
  });
  setTimeout(() => {
    console.error('⚠️ 强制关闭');
    process.exit(1);
  }, 5000);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGUSR2', () => shutdown('SIGUSR2')); // 用于 nodemon 重启

// ─── Uncaught Handler ────────────────────────────────────
process.on('uncaughtException', (e) => {
  console.error('[FATAL] uncaughtException:', e.message);
  process.exit(1);
});
process.on('unhandledRejection', (e) => {
  console.error('[FATAL] unhandledRejection:', e.message);
});
