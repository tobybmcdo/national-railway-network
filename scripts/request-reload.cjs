const { writeFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');

writeFileSync(join(__dirname, '..', '.railway-reload'), randomUUID());
