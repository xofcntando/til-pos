'use strict';

const crypto = require('crypto');

// Business timezone. All reporting "days" are calculated in this zone.
const TZ = process.env.BIZ_TZ || 'Africa/Harare';

function nowISO() {
  return new Date().toISOString();
}

/** YYYY-MM-DD in the business timezone */
function bizDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(d);
}

/** 0-23 hour in the business timezone */
function bizHour(d = new Date()) {
  const h = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', hour12: false
  }).format(d);
  return parseInt(h, 10) % 24;
}

function bizClock(d = new Date()) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).format(d);
}

function makeSalt() {
  return crypto.randomBytes(16).toString('hex');
}

function hashSecret(secret, salt) {
  return crypto.scryptSync(String(secret), salt, 64).toString('hex');
}

function verifySecret(secret, salt, expectedHex) {
  try {
    const a = Buffer.from(hashSecret(secret, salt), 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (e) {
    return false;
  }
}

function uid(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

function parseCookies(header = '') {
  const out = {};
  String(header).split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
    }
  });
  return out;
}

function money(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

module.exports = {
  TZ, nowISO, bizDate, bizHour, bizClock,
  makeSalt, hashSecret, verifySecret, uid, parseCookies, money
};
