// Q3: validateBackup on hostile raw forms
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, canon } = window.proto; const o = {};
  const fix = async (lines, hdrOver = {}) => { // lines: raw rec lines
    const P = backup.PORTABLE; const counts = Object.fromEntries(P.map((s) => [s, 0])); for (const l of lines) { try { const j = JSON.parse(l.replace(/1e999/g, '1').replace(/-0\.0/g,'0')); if (j && j.store in counts) counts[j.store]++; } catch {} }
    const header = JSON.stringify({ type: 'header', format: 'adc-backup', formatVersion: 3, schemaVersion: 3, hashVersion: 1, stores: P, counts, changeSeq: 100, draftSeq: 100, ...hdrOver });
    const body = header + '\n' + lines.map((l) => l + '\n').join(''); return body + JSON.stringify({ type: 'footer', complete: true, counts, sha256: await canon.sha256Hex(body) }) + '\n'; };
  const proj = (v) => `{"type":"rec","store":"projects","value":{"id":"p","v":${v}}}`;
  const cases = { inf: proj('1e999'), negInf: proj('-1e999'), negzero: proj('-0'), negzero2: proj('-0.0'), unsafe: proj('9007199254740993'), safeMax: proj('9007199254740991'), exp9: proj('1e9'), exp9big: proj('1E+3'), dec: proj('0.5'), lone: proj('"\\ud800"'), loneLow: proj('"\\udc00"'), pair: proj('"\\ud83d\\ude00"'), loneKey: `{"type":"rec","store":"projects","value":{"id":"p","\\ud800":1}}`, nullLine: 'null', arrLine: '[]', numLine: '5', strLine: '"x"', arrValue: '{"type":"rec","store":"projects","value":[]}', strValue: '{"type":"rec","store":"projects","value":"x"}', dupKey: '{"type":"rec","store":"projects","value":{"id":"p","id":"q"}}', extraTop: '{"type":"rec","store":"projects","value":{"id":"p"},"extra":1}', protoKey: '{"type":"rec","store":"projects","value":{"id":"p","__proto__":{"x":1}}}', numId: '{"type":"rec","store":"projects","value":{"id":5}}', emptyId: '{"type":"rec","store":"projects","value":{"id":""}}', bigExp: proj('1e21'), float: proj('1.7976931348623157e308') };
  for (const [k, l] of Object.entries(cases)) { try { const t = await fix([l]); const v = await backup.validateBackup(t); o[k] = v.ok ? 'OK' : v.code + ':' + (typeof v.detail === 'string' ? v.detail : JSON.stringify(v.detail ?? '')).slice(0, 50); } catch (e) { o[k] = 'THROW ' + e.message; } }
  // exp9 canonical size growth
  return o; }); });
console.log(JSON.stringify(out, null, 1));
