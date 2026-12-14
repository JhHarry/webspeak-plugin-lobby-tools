#!/usr/bin/env node
/**
 * 后端冒烟测试：分组前共用画板、分组后队伍隔离、局外人 403。
 * 使用真实 HTTP 请求 + 测试桩注入 req.webspeak。
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import activate from '../server/main.mjs';

const SCOPE = '127.0.0.1:9987';
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ' :: ' + detail}`);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-smoke-'));
const ac = new AbortController();
const plugin = await activate({
  dataDir,
  config: {},
  publicConfig: {},
  events: new EventEmitter(),
  signal: ac.signal,
  log: () => {}
});

// 每个成员一个身份；测试桩模拟宿主已认证的 req.webspeak
const identities = {
  A: 'user-a', B: 'user-b', C: 'user-c'
};
const server = http.createServer((req, res) => {
  const who = req.headers['x-test-user'];
  if (identities[who]) {
    req.webspeak = {
      apiVersion: 2, appId: 'smoke',
      self: { id: identities[who], nickname: who },
      connection: { target: SCOPE, channelId: '1' },
      scope: { type: 'server', key: SCOPE }
    };
  }
  plugin.handle(req, res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

function call(who, method, route, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, method, path: route,
      headers: {
        'content-type': 'application/json',
        'x-test-user': who,
        ...(data ? { 'content-length': Buffer.byteLength(data) } : {})
      }
    }, res => {
      let buf = '';
      res.on('data', c => (buf += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch {}
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const stroke = (tag) => ({ op: 'stroke', id: tag, tool: 'pen', points: [{ x: 0.5, y: 0.5 }], color: '#ff4757', size: 2 });

// 1. 未分组：共用板
await call('A', 'POST', '/op', stroke('a1'));
let s = await call('B', 'GET', '/state');
check('未分组：A 的笔迹对 B 可见', s.status === 200 && (s.json.ops || []).some(o => o.id === 'a1'));

// 2. 分组：A 红队，B 蓝队
let g = await call('A', 'POST', '/group', { teams: [[identities.A], [identities.B]] });
check('POST /group 成功', g.status === 200, JSON.stringify(g.json));

// 3. A 写红队，B 看不到
await call('A', 'POST', '/op', stroke('red1'));
const aState = await call('A', 'GET', '/state');
const bState = await call('B', 'GET', '/state');
check('红队板包含 red1', aState.status === 200 && (aState.json.ops || []).some(o => o.id === 'red1'));
check('蓝队板看不到 red1', bState.status === 200 && !(bState.json.ops || []).some(o => o.id === 'red1'));
check('两队共用板笔迹已隔离', !(bState.json.ops || []).some(o => o.id === 'a1'));

// 4. 局外人 403
const cState = await call('C', 'GET', '/state');
check('局外人 /state → 403', cState.status === 403, String(cState.status));
const cOp = await call('C', 'POST', '/op', stroke('c1'));
check('局外人 /op → 403', cOp.status === 403, String(cOp.status));

// 5. 解除分组 → 回共用板
const u = await call('A', 'POST', '/ungroup', {});
check('POST /ungroup 成功', u.status === 200, JSON.stringify(u.json));
const shared = await call('B', 'GET', '/state');
check('解除分组后回到共用板', shared.status === 200 && (shared.json.ops || []).some(o => o.id === 'a1'));

// 6. 重新分组 → 红队笔迹仍在
await call('A', 'POST', '/group', { teams: [[identities.A], [identities.B]] });
const back = await call('A', 'GET', '/state');
check('重新分组后红队笔迹保留', back.status === 200 && (back.json.ops || []).some(o => o.id === 'red1'));

// 7. 非法操作被拒
const bad = await call('A', 'POST', '/op', { op: 'evil', payload: 'x' });
check('未知 op 被拒', bad.status === 400, String(bad.status));

ac.abort();
await plugin.stop?.();
server.close();
fs.rmSync(dataDir, { recursive: true, force: true });

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
