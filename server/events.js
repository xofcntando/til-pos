'use strict';

/* ==================================================================== */
/* TIL v6 - live event bus + Server-Sent Events hub                     */
/*                                                                      */
/* Everything that happens on the floor (a sale, a kitchen bump, a      */
/* shift closing, a risk alert, a device heartbeat) is published here.  */
/* The back office, the kitchen board and the till subscribe over SSE   */
/* so nobody has to poll any more.                                      */
/*                                                                      */
/* Isolation is enforced at the hub, not the client: a subscriber is    */
/* pinned to its own premises (managers, operators, kitchen) and only   */
/* admins receive the cross-premises firehose.                          */
/* ==================================================================== */

const MAX_BUFFER = 200;

function createHub() {
  /** @type {Set<{id:number,res:any,premisesId:number|null,role:string,topics:Set<string>}>} */
  const clients = new Set();
  let nextId = 1;
  const buffer = []; // last N events, replayed to a new subscriber

  function remember(evt) {
    buffer.push(evt);
    if (buffer.length > MAX_BUFFER) buffer.shift();
  }

  function maySee(client, evt) {
    if (client.role === 'admin') return true;
    if (evt.premises_id == null) return true;
    return Number(evt.premises_id) === Number(client.premisesId);
  }

  function wantsTopic(client, evt) {
    if (!client.topics.size) return true;
    if (client.topics.has('*')) return true;
    return client.topics.has(evt.topic);
  }

  function write(client, evt) {
    try {
      client.res.write(`id: ${evt.seq}\nevent: ${evt.topic}\ndata: ${JSON.stringify(evt)}\n\n`);
    } catch (e) {
      /* the socket died between checks - the close handler cleans up */
    }
  }

  let seq = 0;

  /**
   * Publish an event.
   * @param {string} topic  sale | kitchen | shift | risk | device | stock | price | notice
   * @param {object} payload
   * @param {object} [opts] { premises_id, actor, amount, ref }
   */
  function emit(topic, payload, opts) {
    const o = opts || {};
    seq += 1;
    const evt = {
      seq,
      topic,
      at: new Date().toISOString(),
      premises_id: o.premises_id == null ? null : Number(o.premises_id),
      actor: o.actor || null,
      amount: o.amount == null ? null : Number(o.amount),
      ref: o.ref || null,
      data: payload || {}
    };
    remember(evt);
    for (const c of clients) {
      if (!maySee(c, evt)) continue;
      if (!wantsTopic(c, evt)) continue;
      write(c, evt);
    }
    return evt;
  }

  /** Register an SSE response. Returns the client handle (or null). */
  function subscribe(req, res, user, topics) {
    const client = {
      id: nextId++,
      res,
      role: user.role,
      premisesId: user.role === 'admin' ? null : Number(user.premises_id),
      topics: new Set(topics || [])
    };

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 4000\n\n');
    res.write(`event: hello\ndata: ${JSON.stringify({
      ok: true, at: new Date().toISOString(), premises_id: client.premisesId, role: client.role
    })}\n\n`);

    // Replay the tail of the buffer so a freshly opened board is not empty.
    for (const evt of buffer) {
      if (!maySee(client, evt)) continue;
      if (!wantsTopic(client, evt)) continue;
      write(client, evt);
    }

    clients.add(client);

    const keepAlive = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (e) { /* ignore */ }
    }, 25000);
    if (keepAlive.unref) keepAlive.unref();

    const done = () => {
      clearInterval(keepAlive);
      clients.delete(client);
      try { res.end(); } catch (e) { /* ignore */ }
    };
    req.on('close', done);
    req.on('error', done);
    res.on('error', done);

    return client;
  }

  function stats() {
    const byRole = {};
    for (const c of clients) byRole[c.role] = (byRole[c.role] || 0) + 1;
    return { clients: clients.size, by_role: byRole, buffered: buffer.length, seq };
  }

  function recent(limit, user) {
    const n = Math.max(1, Math.min(MAX_BUFFER, Number(limit) || 30));
    const out = [];
    for (let i = buffer.length - 1; i >= 0 && out.length < n; i--) {
      const evt = buffer[i];
      if (user && user.role !== 'admin' && evt.premises_id != null &&
          Number(evt.premises_id) !== Number(user.premises_id)) continue;
      out.push(evt);
    }
    return out.reverse();
  }

  return { emit, subscribe, stats, recent };
}

module.exports = { createHub };
