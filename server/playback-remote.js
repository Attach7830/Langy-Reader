import { randomUUID } from 'node:crypto';
import { RequestError } from './books.js';

// Keep one outstanding receive request per open player. A command is delivered
// once, never queued for later playback, and only succeeds after the player
// reports the result. Restarting Langy leaves no playback sessions on disk.
export function registerPlaybackRemote(app, { accounts, demo, library, waitMs = 20_000, ackMs = 5_000 }) {
  const sessions = new Map();
  const base = '/api/playback';
  const token = value => typeof value === 'string' && /^[a-f0-9]{32}$/u.test(value);
  app.use(base, (req, _res, next) => {
    if (demo || !accounts.enabled || !req.visitor?.authenticated || !req.visitor.userId || req.visitor.safeMode) {
      throw new RequestError(403, 'Sign in to use remote playback.');
    }
    next();
  });
  function snapshot(player) {
    const { id, title, device, duration, position, paused, rate, stamp } = player;
    const elapsed = paused ? 0 : (Date.now() - stamp) / 1000 * rate;
    return { id, title, device, paused, duration, position: Math.min(duration, position + elapsed) };
  }
  function state(player, body) {
    const { position, duration, paused, rate, sequence } = body;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position) || position < 0 ||
        typeof paused !== 'boolean' || !Number.isFinite(rate) || rate <= 0 || rate > 16 ||
        !Number.isSafeInteger(sequence) || sequence < 0) throw new RequestError(422, 'Invalid playback state.');
    if (sequence > (player.sequence ?? -1)) {
      Object.assign(player, { position, duration, paused, rate, sequence, stamp: Date.now() });
    }
  }
  function remove(owner, group, player) {
    clearTimeout(player.expiry);
    player.wait?.();
    player.pending?.finish(false);
    group.delete(player.id);
    if (!group.size) sessions.delete(owner);
  }
  app.get(base, (req, res) => {
    const group = sessions.get(req.visitor.userId);
    res.json({ players: [...(group?.values() || [])].filter(p => p.wait || p.pending).map(snapshot) });
  });
  app.post(base + '/listen', (req, res) => {
    const owner = req.visitor.userId;
    const { id, secret, bookId, device, ack } = req.body || {};
    if (!token(id) || !token(secret) || typeof bookId !== 'string' || bookId.length > 160 ||
        !['phone', 'computer', 'tablet'].includes(device)) throw new RequestError(422, 'Invalid playback session.');
    const group = sessions.get(owner) || new Map();
    let player = group.get(id);
    if (!player) {
      if (group.size >= 8) throw new RequestError(429, 'Too many open players.');
      const book = library.getBook(bookId, req.visitor);
      player = { id, secret, bookId, device, title: book.title };
    }
    if (player.secret !== secret || player.bookId !== bookId) throw new RequestError(409, 'Playback session changed.');
    state(player, req.body);
    group.set(id, player);
    sessions.set(owner, group);
    clearTimeout(player.expiry);
    player.expiry = setTimeout(() => remove(owner, group, player), waitMs + 12_000).unref();
    if (player.pending && ack?.id === player.pending.id) player.pending.finish(ack.ok === true);
    player.wait?.();
    const timer = setTimeout(() => send(), waitMs).unref();
    function release() {
      clearTimeout(timer);
      if (player.wait === send) player.wait = null;
    }
    function send(command) {
      release();
      if (!res.destroyed) res.json({ command: command || null });
    }
    player.wait = send;
    res.once('close', release);
  });
  for (const action of ['state', 'leave']) {
    app.post(base + '/' + action, (req, res) => {
      const owner = req.visitor.userId, group = sessions.get(owner);
      const player = group?.get(req.body?.id);
      if (player && req.body.secret === player.secret) {
        if (action === 'leave') remove(owner, group, player);
        else state(player, req.body);
      }
      res.sendStatus(204);
    });
  }
  app.post(base + '/control', (req, res) => {
    const { id, action } = req.body || {};
    if (!token(id) || !['play', 'pause', 'rewind', 'forward'].includes(action)) {
      throw new RequestError(422, 'Invalid playback command.');
    }
    const player = sessions.get(req.visitor.userId)?.get(id);
    if (!player?.wait || player.pending) throw new RequestError(409, 'Player unavailable.');
    const command = { id: randomUUID(), action };
    const timer = setTimeout(() => finish(false), ackMs).unref();
    function finish(ok) {
      clearTimeout(timer);
      player.pending = null;
      if (!res.destroyed) res.json({ ok, player: snapshot(player) });
    }
    player.pending = { id: command.id, finish };
    player.wait(command);
  });
}
