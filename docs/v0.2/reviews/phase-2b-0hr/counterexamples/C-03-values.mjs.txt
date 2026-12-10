// Q3: value contract matrix via putEntity + roundtrip through export/validate/restore
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup } = window.proto; const o = { rej: {}, acc: {} }; const repo = await window.__mk(window.__u(), false);
  const circ = { a: 1 }; circ.self = circ; const sp = [1, , 3]; const ae = [1, 2]; ae.extra = 1; const sh = {}; const shared = { z: 1 }; const diamond = { a: shared, b: shared };
  const bad = { Infinity: Infinity, NaN: NaN, negzero: -0, undef: undefined, bigint: 10n, circ, sparse: sp, arrExtra: ae, date: new Date(0), map: new Map(), set: new Set(), loneV: 'a\ud800b', loneK: { ['k\udc00']: 1 }, unsafe: 9007199254740993, unsafe2: 2 ** 53, big: 1e21, big2: 1.5e300, fn: () => 1, sym: { s: Symbol('x') }, regex: /x/, typed: new Uint8Array(2), boxed: new String('x'), err: new Error('x'), nestedNegZero: { a: [{ b: -0 }] }, arrUndef: [undefined], protoNull: Object.create({ inherited: 1 }), symkey: { [Symbol('k')]: 1 } };
  for (const [k, v] of Object.entries(bad)) { try { const r = await repo.putEntity('projects', { id: 'p_' + k, name: 'x', v }); o.rej[k] = r.ok ? 'ACCEPTED' : r.code; } catch (e) { o.rej[k] = 'THROW:' + e.name; } }
  const good = { nul: null, dec: 0.1 + 0.2, neg: -1.5e-7, tiny: 5e-324, maxsafe: 9007199254740991, jp: 'こんにちは', emoji: '😀👨‍👩‍👧', esc: 'a"b\\c\n\t\u0000\u001f ', diamond, protoKey: JSON.parse('{"__proto__":{"x":1}}'), numKey: { 1: 'a', 2: 'b' }, empty: [], nestedEmpty: [{}, []], bool: [true, false], surrogatePair: '😀', bom: '﻿x', fffd: '�', exp: 1e-7, big: 123456789012345 };
  for (const [k, v] of Object.entries(good)) { const r = await repo.putEntity('projects', { id: 'g_' + k, name: 'x', v }); o.acc[k] = r.ok ? 'ok' : r.code; }
  const ex = await backup.exportBackup(repo.db); o.export = ex.ok; const val = await backup.validateBackup(ex.text); o.validate = [val.ok, val.code, JSON.stringify(val.detail ?? '').slice(0, 100)];
  // value round trip identity
  const rows = await new Promise((r) => { const q = repo.db.transaction('projects').objectStore('projects').getAll(); q.onsuccess = () => r(q.result); });
  const parsed = val.data?.projects ?? []; o.sameAfterParse = JSON.stringify([...rows].sort((a, b) => a.id < b.id ? -1 : 1)) === JSON.stringify([...parsed].sort((a, b) => a.id < b.id ? -1 : 1));
  const rr = await window.__restore(await window.__mk(window.__u(), false), ex.text); o.restoreOwn = [rr.ok, rr.code];
  return o; }); });
console.log(JSON.stringify(out, null, 1));
