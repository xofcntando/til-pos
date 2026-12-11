// Usage: node scripts/restore.js path/to/til-YYYY-MM-DD-HH-MM.db.gz   (stop the server first)
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const DB = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'til.db');
const src = process.argv[2]; if (!src) { console.error('Give a backup file'); process.exit(1); }
const buf = src.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(src)) : fs.readFileSync(src);
['-wal', '-shm'].forEach((x) => { try { fs.unlinkSync(DB + x); } catch (e) {} });
fs.writeFileSync(DB, buf); console.log('Restored to', DB);
