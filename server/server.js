'use strict';
// I Need HQ — start with:  npm start   (see README.md and docs/SECURITY.md)
const { config, assertProductionConfig } = require('./config');
assertProductionConfig();
const { app, store } = require('./app');

const server = app.listen(config.PORT, process.env.HOST || '0.0.0.0', () => {
  console.log(`\n  I Need HQ → ${config.APP_URL}`);
  console.log(`  Create a host account at ${config.APP_URL}/  ·  Team app at ${config.APP_URL}/app`);
  console.log(`  Email: ${process.env.SMTP_HOST ? 'SMTP ' + process.env.SMTP_HOST : 'not configured — emails (and invite/reset links) print here'}`);
  console.log(`  Billing: ${config.BILLING_MODE}${config.PROD ? '' : '  ·  development mode'}\n`);
});
server.headersTimeout = 20000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
// Save any pending changes first, then stop taking requests; don't wait forever on idle keep-alive connections.
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
  store.flush();
  server.close(() => process.exit(0)); server.closeIdleConnections?.();
  setTimeout(() => { store.flush(); process.exit(0); }, 5000).unref();
});
