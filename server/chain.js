'use strict';

/* ==================================================================== */
/* TIL v6 - tamper-evident audit chain                                  */
/*                                                                      */
/* Every audit row is hashed together with the hash of the row before   */
/* it, so changing or deleting any historical row breaks the chain from */
/* that point on. `/api/compliance/audit-verify` recomputes the whole    */
/* chain and names the first row that does not add up.                   */
/*                                                                      */
/* hash = sha256(prev_hash | seq | at | user_id | username |            */
/*               premises_id | action | detail | amount)                */
/*                                                                      */
/* This is what a tax authority or a franchisor actually wants to see:  */
/* proof the log was not rewritten, not just a log.                     */
/* ==================================================================== */

const crypto = require('crypto');

const GENESIS = 'GENESIS';

function payloadOf(prevHash, seq, r) {
  return [
    prevHash,
    seq,
    r.at || '',
    r.user_id == null ? '' : r.user_id,
    r.username || '',
    r.premises_id == null ? '' : r.premises_id,
    r.action || '',
    r.detail || '',
    r.amount == null ? '' : Number(r.amount)
  ].join('|');
}

function hashRow(prevHash, seq, r) {
  return crypto.createHash('sha256').update(payloadOf(prevHash, seq, r)).digest('hex');
}

/** Append one audit row, chained to the tail. */
async function append(db, row) {
  const tx = db.transaction(async () => {
    // Serialise chain appends across concurrent requests so seq/prev_hash never fork.
    await db.prepare('SELECT pg_advisory_xact_lock(?)').get(738201);
    const last = await db.prepare('SELECT seq, hash FROM audit_log ORDER BY id DESC LIMIT 1').get();
    const seq = last && last.seq ? Number(last.seq) + 1 : 1;
    const prev = last && last.hash ? last.hash : GENESIS;
    const hash = hashRow(prev, seq, row);

    await db.prepare(
      `INSERT INTO audit_log (at, user_id, username, premises_id, action, detail, amount, seq, prev_hash, hash)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(
      row.at, row.user_id == null ? null : row.user_id, row.username || null,
      row.premises_id == null ? null : row.premises_id,
      row.action, row.detail == null ? null : row.detail,
      row.amount == null ? null : row.amount,
      seq, prev, hash
    );
    return { seq, hash };
  });
  return await tx();
}

/**
 * Backfill the chain for rows written before v6 (seq/hash null).
 * Runs once at boot; idempotent because it only touches unchained rows.
 */
async function backfill(db) {
  const rows = await db.prepare('SELECT * FROM audit_log WHERE hash IS NULL ORDER BY id').all();
  if (!rows.length) return 0;

  const last = await db.prepare('SELECT seq, hash FROM audit_log WHERE hash IS NOT NULL ORDER BY id DESC LIMIT 1').get();
  let seq = last && last.seq ? Number(last.seq) : 0;
  let prev = last && last.hash ? last.hash : GENESIS;

  const upd = db.prepare('UPDATE audit_log SET seq = ?, prev_hash = ?, hash = ? WHERE id = ?');
  const tx = db.transaction(async () => {
    for (const r of rows) {
      seq += 1;
      const hash = hashRow(prev, seq, r);
      await upd.run(seq, prev, hash, r.id);
      prev = hash;
    }
  });
  await tx();
  return rows.length;
}

/**
 * Recompute the whole chain.
 * @returns {{ok:boolean, rows:number, chained:number, legacy:number,
 *            first_break:object|null, head:object|null, sealed:object|null}}
 */
async function verify(db, opts) {
  const o = opts || {};
  const limit = o.limit ? Math.max(1, Number(o.limit)) : null;

  const rows = await db.prepare(
    `SELECT id, at, user_id, username, premises_id, action, detail, amount, seq, prev_hash, hash
     FROM audit_log ORDER BY id`
  ).all();

  let prev = GENESIS;
  let seq = 0;
  let chained = 0;
  let legacy = 0;
  let firstBreak = null;
  let head = null;

  for (const r of rows) {
    if (r.hash == null) { legacy += 1; continue; }
    seq += 1;
    chained += 1;

    if (firstBreak) continue;

    const expect = hashRow(prev, seq, r);
    if (r.prev_hash !== prev) {
      firstBreak = {
        id: r.id, at: r.at, action: r.action, seq: r.seq,
        reason: 'prev_hash does not match the previous row',
        expected_prev: prev, found_prev: r.prev_hash
      };
    } else if (r.seq !== seq) {
      firstBreak = {
        id: r.id, at: r.at, action: r.action, seq: r.seq,
        reason: `sequence gap - expected ${seq}, found ${r.seq}`
      };
    } else if (expect !== r.hash) {
      firstBreak = {
        id: r.id, at: r.at, action: r.action, seq: r.seq,
        reason: 'row hash does not match its contents',
        expected_hash: expect, found_hash: r.hash
      };
    }

    prev = r.hash;
    head = { id: r.id, seq: r.seq, hash: r.hash, at: r.at };
  }

  const seal = await db.prepare('SELECT * FROM audit_seals ORDER BY id DESC LIMIT 1').get();
  /* A seal is intact when the exact row it signed is still present in the
     chain. New rows after a seal are normal; a missing or altered sealed row
     is not. */
  const sealIntact = !!(seal && rows.some((r) => r.hash === seal.hash));

  return {
    ok: !firstBreak,
    rows: rows.length,
    chained,
    legacy,
    first_break: firstBreak,
    head,
    sealed: seal || null,
    sealed_matches_head: !!(seal && head && seal.hash === head.hash),
    seal_intact: sealIntact,
    algorithm: 'sha256 chain, prev_hash + seq + row fields',
    checked_at: new Date().toISOString(),
    truncated: limit ? rows.length > limit : false
  };
}

/** Write a signed checkpoint of the current chain head. */
async function seal(db, user, note) {
  const v = await verify(db);
  const head = v.head;
  if (!head) return null;
  const info = await db.prepare(
    `INSERT INTO audit_seals (at, seq, hash, rows, note, by_user_id, by_name)
     VALUES (?,?,?,?,?,?,?)`
  ).run(new Date().toISOString(), head.seq, head.hash, v.chained,
    note || null, user ? user.id : null, user ? user.username : null);
  return await db.prepare('SELECT * FROM audit_seals WHERE id = ?').get(info.lastInsertRowid);
}

module.exports = { GENESIS, hashRow, append, backfill, verify, seal };
