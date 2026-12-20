'use strict';
// I Need HQ — start with:  npm start   (see README.md and docs/SECURITY.md)
const { config, assertProductionConfig } = require('./config');
assertProductionConfig();
const { app } = require('./app');

const server = app.listen(config.PORT, process.env.HOST || '0.0.0.0', () => {
  console.log(`\n  I Need HQ → ${config.APP_URL}`);
  console.log(`  Create a host account at ${config.APP_URL}/  ·  Team app at ${config.APP_URL}/app`);
  console.log(`  Email: ${process.env.SMTP_HOST ? 'SMTP ' + process.env.SMTP_HOST : 'not configured — emails (and invite/reset links) print here'}`);
  console.log(`  Billing: ${config.BILLING_MODE}${config.PROD ? '' : '  ·  development mode'}\n`);
});
server.headersTimeout = 20000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
