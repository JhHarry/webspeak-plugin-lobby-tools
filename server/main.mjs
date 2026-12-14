import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const MAX_OPS = 3000;
const MAX_OP_BYTES = 64 * 1024;
const MAX_SNAPSHOT_BYTES = 3 * 1024 * 1024;
const BACKGROUNDS = new Set(['none', 'grid', 'solid']);
const DRAW_OPS = new Set(['stroke', 'line', 'arrow', 'rect', 'circle', 'text', 'erase']);
const CONTROL_OPS = new Set(['bg', 'undo', 'clear']);

/** Activate one backend process. No browser-provided identity is trusted. */
export default async function activate({ dataDir, signal, log }) {
  fs.mkdirSync(dataDir, { recursive: true });
  // State is isolated by the host-authenticated scope key.
  const scopes = new Map();
  let stopped = false;

  const stateFile = (scopeKey) => {
    const digest = createHash('sha1').update(scopeKey).digest('hex');
    return path.join(dataDir, `state-${digest}.json`);
  };

  const reportError = (message, error) => {
    log?.error?.(`[tactical-board] ${message}: ${error?.message || error}`);
  };

  function publicTeams(state) {
    return state.group
      ? state.group.teams.map((team) => ({ name: team.name, ids: team.ids.slice() }))
      : null;
  }

  function normalizeTeams(input) {
    if (!Array.isArray(input) || input.length < 2 || input.length > 4) {
      const error = new Error('Two to four teams are required');
      error.status = 400;
      throw error;
    }
    const seen = new Set();
    let total = 0;
    const teams = input.map((ids) => {
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 32) {
        const error = new Error('Each team must contain one to 32 members');
        error.status = 400;
        throw error;
      }
      total += ids.length;
      return ids.map((id) => {
        if (typeof id !== 'string' || id.length < 1 || id.length > 128 || seen.has(id)) {
          const error = new Error('Member ids must be unique strings of at most 128 characters');
          error.status = 400;
          throw error;
        }
        seen.add(id);
        return id;
      });
    });
    if (total > 64) {
      const error = new Error('A group cannot contain more than 64 members');
      error.status = 400;
      throw error;
    }
    return teams;
  }

  function makeGroup(teamIds, version) {
    const byId = Object.create(null);
    const teams = teamIds.map((ids, index) => {
      for (const id of ids) byId[id] = index;
      return { name: ['red', 'blue', 'yellow', 'green'][index], ids: ids.slice() };
    });
    return { version, teams, byId };
  }

  // Board identity is derived exclusively from the authenticated scope and member id.
  function boardKey(scopeKey, participantId, state) {
    if (!state.group) return `${scopeKey}/shared`;
    const teamIndex = state.group.byId[participantId];
    return Number.isInteger(teamIndex) ? `${scopeKey}/team-${teamIndex}` : null;
  }

  function loadBoard(key, saved = {}) {
    return {
      key,
      ops: Array.isArray(saved.ops) ? saved.ops.slice(-MAX_OPS) : [],
      bg: BACKGROUNDS.has(saved.bg) ? saved.bg : 'none',
      version: Number.isSafeInteger(saved.version) && saved.version >= 0 ? saved.version : 0
    };
  }

  function getBoard(state, key) {
    if (!state.boards.has(key)) state.boards.set(key, loadBoard(key));
    return state.boards.get(key);
  }

  function flush(state) {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    try {
      const file = stateFile(state.key);
      const temporary = `${file}.${process.pid}.tmp`;
      const boards = {};
      for (const [key, board] of state.boards) {
        boards[key] = { ops: board.ops, bg: board.bg, version: board.version };
      }
      const shared = state.boards.get(`${state.key}/shared`);
      const payload = JSON.stringify({
        // Keep the old top-level shared-board fields for backward-compatible reads.
        ops: shared?.ops || [],
        bg: shared?.bg || 'none',
        version: shared?.version || 0,
        group: state.group,
        groupVersion: state.groupVersion,
        boards
      });
      fs.writeFileSync(temporary, payload, 'utf8');
      fs.renameSync(temporary, file);
      state.dirty = false;
    } catch (error) {
      reportError('failed to persist state', error);
    }
  }

  function scheduleFlush(state) {
    state.dirty = true;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => flush(state), 1000);
    state.timer.unref?.();
  }

  function getState(scopeKey) {
    if (scopes.has(scopeKey)) return scopes.get(scopeKey);
    const state = {
      key: scopeKey,
      group: null,
      groupVersion: 0,
      boards: new Map(),
      sse: new Set(),
      timer: null,
      dirty: false
    };
    try {
      const saved = JSON.parse(fs.readFileSync(stateFile(scopeKey), 'utf8'));
      if (saved.boards && typeof saved.boards === 'object' && !Array.isArray(saved.boards)) {
        for (const [key, board] of Object.entries(saved.boards)) {
          const suffix = key.startsWith(scopeKey) ? key.slice(scopeKey.length) : '';
          if (suffix === '/shared' || /^\/team-[0-3]$/.test(suffix)) {
            state.boards.set(key, loadBoard(key, board));
          }
        }
      }
      const sharedKey = `${scopeKey}/shared`;
      if (!state.boards.has(sharedKey)) {
        // v1.0 state files contain the shared board at the top level and no group.
        state.boards.set(sharedKey, loadBoard(sharedKey, saved));
      }
      if (Number.isSafeInteger(saved.groupVersion) && saved.groupVersion >= 0) {
        state.groupVersion = saved.groupVersion;
      }
      if (saved.group && Array.isArray(saved.group.teams)) {
        try {
          const ids = normalizeTeams(saved.group.teams.map((team) => team?.ids));
          const version = Number.isSafeInteger(saved.group.version) && saved.group.version >= 0
            ? saved.group.version
            : state.groupVersion;
          state.group = makeGroup(ids, version);
          state.groupVersion = Math.max(state.groupVersion, version);
        } catch {
          reportError('ignored invalid persisted group', new Error('Invalid group data'));
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') reportError('failed to load state', error);
    }
    scopes.set(scopeKey, state);
    return state;
  }

  function writeEvent(client, message) {
    try {
      client.res.write(`data: ${JSON.stringify(message)}\n\n`);
    } catch {
      return false;
    }
    return true;
  }

  function broadcastBoard(state, board, message) {
    for (const client of [...state.sse]) {
      if (client.boardKey !== board.key) continue;
      if (!writeEvent(client, message)) {
        state.sse.delete(client);
        client.res.destroy();
      }
    }
  }

  function broadcastGroup(state, message) {
    for (const client of [...state.sse]) {
      if (!writeEvent(client, message)) {
        state.sse.delete(client);
        client.res.destroy();
      }
    }
  }

  function rebindEventStreams(state) {
    for (const client of state.sse) {
      client.boardKey = boardKey(state.key, client.participantId, state);
    }
  }

  // One heartbeat timer keeps proxies from closing otherwise idle SSE streams.
  const heartbeat = setInterval(() => {
    for (const state of scopes.values()) {
      for (const client of [...state.sse]) {
        try {
          client.res.write(': keepalive\n\n');
        } catch {
          state.sse.delete(client);
          client.res.destroy();
        }
      }
    }
  }, 25000);
  heartbeat.unref?.();

  function sendJson(res, status, value, onEnd) {
    if (res.writableEnded) return;
    const payload = JSON.stringify(value);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    });
    res.end(payload, onEnd);
  }

  function readBody(req, res, limit) {
    return new Promise((resolve, reject) => {
      let size = 0;
      let settled = false;
      const chunks = [];
      const cleanup = () => {
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('aborted', onAborted);
        req.off('error', onError);
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const onData = (chunk) => {
        size += chunk.length;
        if (size > limit) {
          const error = new Error('Payload too large');
          error.status = 413;
          error.responded = true;
          fail(error);
          // Finish the 413 response before destroying the oversized request.
          sendJson(res, 413, { error: error.message }, () => req.destroy());
          return;
        }
        chunks.push(chunk);
      };
      const onEnd = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(Buffer.concat(chunks).toString('utf8'));
      };
      const onAborted = () => {
        const error = new Error('Request aborted');
        error.status = 400;
        fail(error);
      };
      const onError = (error) => fail(error);
      req.on('data', onData);
      req.once('end', onEnd);
      req.once('aborted', onAborted);
      req.once('error', onError);
    });
  }

  async function readJson(req, res, limit) {
    const text = await readBody(req, res, limit);
    try {
      const value = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('JSON object expected');
      }
      return value;
    } catch {
      const error = new Error('Invalid JSON');
      error.status = 400;
      throw error;
    }
  }

  function sourceId(webspeak) {
    // appId identifies this opening of the plugin; it is supplied by the host.
    const source = webspeak.appId || webspeak.self?.id || 'anonymous';
    return createHash('sha1').update(String(source)).digest('hex').slice(0, 16);
  }

  function openEventStream(req, res, state, board, sid, participantId) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff'
    });
    res.flushHeaders?.();
    const client = { res, boardKey: board.key, participantId };
    state.sse.add(client);
    const cleanup = () => state.sse.delete(client);
    req.once('aborted', cleanup);
    res.once('close', cleanup);
    res.write(`data: ${JSON.stringify({ op: 'ready', sid })}\n\n`);
  }

  function applyOperation(state, board, input, sid) {
    const operation = { ...input };
    // Echo suppression and versions are always assigned by the backend.
    delete operation.sid;
    delete operation.version;
    operation.id = typeof operation.id === 'string' && operation.id.length <= 128
      ? operation.id
      : randomUUID();

    if (operation.op === 'bg') {
      if (!BACKGROUNDS.has(operation.value)) {
        const error = new Error('Invalid background');
        error.status = 400;
        throw error;
      }
      board.bg = operation.value;
    } else if (operation.op === 'undo') {
      // Global undo always removes the latest visible drawing operation.
      board.ops.pop();
    } else if (operation.op === 'clear') {
      board.ops = [];
    } else {
      // 只接受前端定义的绘图类型，拒绝任意结构
      if (operation.op !== 'stroke' && operation.op !== 'text') {
        const error = new Error('Unsupported operation');
        error.status = 400;
        throw error;
      }
      if (Array.isArray(operation.points) && operation.points.length > 2000) {
        const error = new Error('Too many points');
        error.status = 413;
        throw error;
      }
      const size = JSON.stringify(operation).length;
      if (board.bytes === undefined) {
        board.bytes = board.ops.reduce((n, o) => n + JSON.stringify(o).length, 0);
      }
      board.bytes += size;
      board.ops.push(operation);
      while ((board.ops.length > MAX_OPS || board.bytes > 8 * 1024 * 1024) && board.ops.length) {
        const dropped = board.ops.shift();
        board.bytes -= JSON.stringify(dropped).length;
      }
    }

    board.version += 1;
    scheduleFlush(state);
    const message = { ...operation, sid, version: board.version };
    broadcastBoard(state, board, message);
    return message;
  }

  async function handle(req, res) {
    try {
      if (stopped) {
        sendJson(res, 503, { error: 'Plugin stopping' });
        return;
      }
      const webspeak = req.webspeak;
      const scopeKey = webspeak?.scope?.key;
      const participantId = webspeak?.self?.id;
      if (typeof scopeKey !== 'string' || !scopeKey
        || typeof participantId !== 'string' || !participantId || participantId.length > 128) {
        sendJson(res, 403, { error: 'Authenticated member and scope required' });
        return;
      }
      const state = getState(scopeKey);
      const sid = sourceId(webspeak);
      const pathname = String(req.url || '/').split('?')[0];
      const currentMyTeam = () => state.group && Number.isInteger(state.group.byId[participantId])
        ? state.group.byId[participantId]
        : null;
      const groupInfo = () => ({
        teams: publicTeams(state), version: state.groupVersion, myTeam: currentMyTeam()
      });
      const requestBoard = () => {
        const key = boardKey(scopeKey, participantId, state);
        if (!key) {
          sendJson(res, 403, { error: 'Not assigned to a team', code: 'NOT_IN_TEAM' });
          return null;
        }
        return getBoard(state, key);
      };

      // Group metadata is readable even by an excluded member; board data is not.
      if (pathname === '/group' && req.method === 'GET') {
        sendJson(res, 200, groupInfo());
        return;
      }

      if (pathname === '/group' && req.method === 'POST') {
        const input = await readJson(req, res, MAX_OP_BYTES);
        const teams = normalizeTeams(input.teams);
        state.groupVersion += 1;
        state.group = makeGroup(teams, state.groupVersion);
        scheduleFlush(state);
        const message = { op: 'group', teams: publicTeams(state), version: state.groupVersion };
        broadcastGroup(state, message);
        rebindEventStreams(state);
        sendJson(res, 200, { ok: true, ...groupInfo() });
        return;
      }

      if (pathname === '/ungroup' && req.method === 'POST') {
        state.groupVersion += 1;
        state.group = null;
        scheduleFlush(state);
        const message = { op: 'group', teams: null, version: state.groupVersion };
        broadcastGroup(state, message);
        rebindEventStreams(state);
        sendJson(res, 200, { ok: true, ...groupInfo() });
        return;
      }

      if (pathname === '/state' && req.method === 'GET') {
        const board = requestBoard();
        if (!board) return;
        sendJson(res, 200, {
          ops: board.ops,
          bg: board.bg,
          version: board.version,
          group: state.group ? { version: state.group.version, teams: publicTeams(state) } : null,
          groupVersion: state.groupVersion,
          myTeam: currentMyTeam()
        });
        return;
      }

      if (pathname === '/events' && req.method === 'GET') {
        const board = requestBoard();
        if (!board) return;
        openEventStream(req, res, state, board, sid, participantId);
        return;
      }

      if (pathname === '/op' && req.method === 'POST') {
        const board = requestBoard();
        if (!board) return;
        const operation = await readJson(req, res, MAX_OP_BYTES);
        if (typeof operation.op !== 'string'
          || (!DRAW_OPS.has(operation.op) && !CONTROL_OPS.has(operation.op))) {
          sendJson(res, 400, { error: 'Unsupported operation' });
          return;
        }
        const message = applyOperation(state, board, operation, sid);
        sendJson(res, 200, { ok: true, sid, version: message.version });
        return;
      }

      if (pathname === '/snapshot' && req.method === 'POST') {
        const board = requestBoard();
        if (!board) return;
        const input = await readJson(req, res, MAX_SNAPSHOT_BYTES);
        const match = typeof input.png === 'string'
          ? /^data:image\/png;base64,([a-zA-Z0-9+/=\r\n]+)$/.exec(input.png)
          : null;
        if (!match) {
          sendJson(res, 400, { error: 'A PNG data URL is required' });
          return;
        }
        const bytes = Buffer.from(match[1], 'base64');
        const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        if (bytes.length < 8 || !bytes.subarray(0, 8).equals(signature)) {
          sendJson(res, 400, { error: 'Invalid PNG data' });
          return;
        }
        const snapName = 'snapshot-' + createHash('sha1').update(board.key).digest('hex').slice(0, 16) + '.png';
        fs.writeFileSync(path.join(dataDir, snapName), bytes);
        board.ops = [];
        board.version += 1;
        scheduleFlush(state);
        broadcastBoard(state, board, {
          op: 'clear', id: randomUUID(), snapshot: true, sid, version: board.version
        });
        sendJson(res, 200, { ok: true, sid, version: board.version });
        return;
      }

      if (['/state', '/events', '/op', '/snapshot', '/group', '/ungroup'].includes(pathname)) {
        sendJson(res, 405, { error: 'Method not allowed' });
      } else {
        sendJson(res, 404, { error: 'Not found' });
      }
    } catch (error) {
      if (!error.responded && !res.writableEnded) {
        sendJson(res, error.status || 500, {
          error: error.status ? error.message : 'Internal error'
        });
      }
      if (!error.status) reportError('request failed', error);
    }
  }

  async function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    for (const state of scopes.values()) {
      if (state.timer) clearTimeout(state.timer);
      for (const client of state.sse) client.res.end();
      state.sse.clear();
      // Flush every loaded scope on shutdown, including a pending debounce.
      flush(state);
    }
  }

  if (signal?.aborted) {
    await stop();
  } else {
    signal?.addEventListener('abort', () => { void stop(); }, { once: true });
  }

  return { handle, stop };
}
