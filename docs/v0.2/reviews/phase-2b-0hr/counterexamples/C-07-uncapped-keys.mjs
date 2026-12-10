// Q1/Q5: PK length of stores NOT in DERIVED_ID_KEYS and not in the 4 legacy kinds: templates.id, counters.key, plus the 4 legacy kinds via backup (new long ids creatable by restore)
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup } = window.proto; const o = {}; const L = (n) => 'x'.repeat(n);
  const t = async (name, data) => { const text = await window.__forge(data); const v = await backup.validateBackup(text); return v.ok ? 'ACCEPTED' : v.code + ':' + JSON.stringify(v.detail ?? '').slice(0, 60); };
  o.templates_5000 = await t('t', { templates: [{ id: L(5000), body: 'x' }] });
  o.counters_5000_nonDocSeq = await t('c', { counters: [{ key: L(5000), value: 1 }] });
  o.projects_5000 = await t('p', { projects: [{ id: L(5000), name: 'x' }] });
  o.endedDrafts_513 = await t('e', { endedDrafts: [{ id: L(513) }] }); o.endedDrafts_512 = await t('e', { endedDrafts: [{ id: L(512) }] });
  o.opResults_513 = await t('o', { opResults: [{ opId: L(513), kind: 'x', fingerprint: 'f', epoch: 1, result: {}, createdSeq: 1 }] });
  o.drafts_513 = await t('d', { drafts: [{ id: L(513), docId: null, baseRevNo: null, title: '', body: '', updatedSeq: 1 }] });
  o.events_513 = await t('ev', { events: [{ id: L(513), createdSeq: 1, kind: 'x', entityId: null }] });
  // multibyte: 171 * 'あ' = 513 bytes ; 170*3+2=512
  o.events_mb513 = await t('ev', { events: [{ id: 'あ'.repeat(171), createdSeq: 1, kind: 'x', entityId: null }] }); o.events_mb512 = await t('ev', { events: [{ id: 'あ'.repeat(170) + 'xx', createdSeq: 1, kind: 'x', entityId: null }] });
  o.events_emoji = await t('ev', { events: [{ id: '😀'.repeat(129), createdSeq: 1, kind: 'x', entityId: null }] }); // 516 bytes
  return o; }); });
console.log(JSON.stringify(out, null, 1));
