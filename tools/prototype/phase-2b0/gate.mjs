// 採用 Gate の集計（2B-0D CR-L01）。試験ランナーの実行成否とは別に、「採用条件を満たしたか」を条件ごとに判定する。
// 判定の規則: 条件に必要な試験がすべて pass → pass。1 つでも fail → fail。fail が無く unverified があれば unverified。
//   必要な試験が not_run または結果に存在しない → not_run。必要な試験がすべて not_applicable → not_applicable。
// 必須試験の未実行・未検証を合格にしない。結果 JSON に存在しない試験名を必須としている場合も失敗（未知の ID は fail）。
export const GATE = {
  1: { title: '安全な復元', conditions: [
    ['G1-1', '未公開 DB への一般書き込みの拒否', ['DH01a', 'DH01c', 'DH01d']],
    ['G1-2', '公開後の旧作成者の削除権の失効', ['DH01b', 'DH01c', 'DH01h']],
    ['G1-3', '後継世代の保護', ['DH01b']],
    ['G1-4', '期限切れ復元の拒否', ['GT1a', 'B2']],
    ['G1-5', '同名並行復元の安全性', ['GT1b', 'GT1c', 'DH01f', 'EH06']],
    ['G1-6', '取消・中断後のデータ保全', ['DH01c', 'DH01d', 'DH01e', 'DH01g', 'DM02', 'GT3c']],
    ['G1-7', '復元取消時の原子性', ['EH01a', 'EH01b', 'EH01c', 'EP01']],
    ['G1-8', '公開直前の取消', ['EH01c', 'EP01']],
    ['G1-9', 'コミットと戻り値の一致', ['EH01a', 'EH01b', 'EH01c', 'EP01']],
    ['G1-10', '物理 DB の世代分離（古い削除要求が後継 DB のデータを消さない）', ['EC01', 'EC01b', 'EC01r', 'EH06']],
    ['G1-11', '古い回収要求・不正 TTL の拒否', ['EC01', 'EC01b', 'EH06']],
    ['G1-12', '状態遷移の許可・拒否（重大な遷移の拒否）', ['ST1']],
    ['G1-13', '取消・競合・世代のプロパティ（P-10〜P-13）', ['PB2']],
    ['G1-14', 'F-G05: 退役した論理名の無断復活の防止・古い回収要求の世代固定（後継世代に届かない）', ['FC05', 'FC06']],
    ['G1-15', 'F-G06: 作成中断（claim 後・物理 DB 作成前）からの安全な回復と公開済みデータの保全', ['FC07', 'FC07b']],
    ['G1-16', 'G-G01: 内部物理名の分離（退役・現在・回収中の物理名を通常 DB として作れない。sweepGarbage が後継を消さない）', ['GN01', 'GN02']],
    ['G1-17', 'G-G02: 復元世代（新規隔離復元・既存 DB 復元の双方で旧操作の再送・再実行を拒否。S-01）', ['GE01', 'GE02', 'GE03']],
  ] },
  2: { title: '文書・履歴の保全', conditions: [
    ['G2-1', '全保存経路の参照整合性', ['DH03a', 'DH03b', 'DH03c', 'A2', 'GT2a']],
    ['G2-2', '検証済み復元入力の同一性', ['DH02a', 'DH02b', 'DH02d', 'DH02e', 'GT2b']],
    ['G2-3', '墓標・承認・固定参照の整合性', ['DM03', 'GT2b', 'A1']],
    ['G2-4', '操作 ID と世代の保全', ['GT2f', 'DM04']],
    ['G2-5', '安全整数と採番の保全', ['DH04a', 'DH04b', 'DH04c']],
    ['G2-6', '区切り文字入り操作 ID による承認履歴の往復', ['EH02']],
    ['G2-7', '下書き基底版の整合性', ['EH04a', 'EP01']],
    ['G2-8', '履歴参照規則（drafts・events・opResults・キャッシュ）', ['EH04b', 'EH04c']],
    ['G2-9', '承認済み再送仕様への適合', ['EH03', 'GT2f', 'DM04']],
    ['G2-10', '保存入力の確定（非同期処理中の入力変更に影響されない）', ['EC02']],
    ['G2-11', '参照整合性・複合キー・被参照版の削除禁止', ['EC03', 'EH04b']],
    ['G2-12', '採番系列の有効範囲（0・上限・枯渇後の保全）', ['EC04', 'DH04a', 'DH04b', 'DH04c']],
    ['G2-13', '横断プロパティ（P-01〜P-09・P-14・P-15）', ['PB1', 'PB2']],
    ['G2-14', 'F-G07: 旧版取り込みが新しい容量契約を満たし、移行後にバックアップ・復元できる', ['FC08']],
    ['G2-17', 'G-G08: 今回の不変条件の独立状態遷移モデル（復元世代・操作 ID・参照・保存値・名前空間）', ['PB3']],
    ['G2-16', 'G-G03: 担当者の参照整合性と保存値の往復同値（Infinity 等の拒否・全可搬ストアの往復）', ['GR01', 'GV01']],
    ['G2-15', 'F-G08: 補強した独立参照モデルによるプロパティ試験（追加シード 1001〜1100・回帰シード 1008/1011/1012）', ['PB1', 'PB2']],
  ] },
  3: { title: '容量・メモリ不足', conditions: [
    ['G3-1', '全復元入口の予算検査', ['DH02c', 'DH02e', 'EH05', 'GT3b']],
    ['G3-2', 'UTF-8 最大行制限', ['DM01a']],
    ['G3-3', '容量不足時の原子性', ['GT3a']],
    ['G3-4', '取消・失敗後の全ストア保全', ['DM02', 'GT3c']],
    ['G3-5', '日本語・絵文字を含む入力の境界', ['DM01a', 'DM01b']],
    ['G3-6', '試験結果の信頼性（未知 ID・0 件・件数の一致）', ['GT3d', 'DL01']],
    ['G3-7', '取消・失敗時の全ストア保全', ['EH01b', 'EH01c', 'EH04c']],
    ['G3-8', '試験 ID の一意性', ['EH07']],
    ['G3-9', 'Gate 必須証拠の網羅（必須試験の登録・依存不足の区別）', ['EH07', 'DL01']],
    ['G3-10', '保存・出力・復元の容量契約（保存できたレコードは復元できる）', ['EC05', 'EC05b']],
    ['G3-11', '予算の迂回排除（正の安全整数・上限・通常 API と測定経路の分離）', ['EH05', 'DH02c', 'DH02e', 'PB1']],
    ['G3-12', 'F-G01: 保存・復元総量契約（通常保存した状態を既定予算でバックアップ・復元できる）', ['FC01', 'FC02', 'EC05b']],
    ['G3-13', 'F-G02: 容量境界（上限直前は成功・超過は安全に拒否・拒否時は全ストア不変）', ['FC02', 'FC03']],
    ['G3-14', 'F-G03: 全書き込み経路・識別子・墓標の容量契約（迂回なし）', ['FC03', 'FC03b', 'EC05']],
    ['G3-15', 'F-G04: 予算統一（未指定は既定値・不正値の拒否・無制限経路なし）', ['FC04', 'EH05']],
    ['G3-16', 'G-G04: 完全削除を含む総量契約と段階的減量（通常上限超過状態からの運用復帰）', ['GC01', 'GC02']],
    ['G3-17', 'G-G05: 復旧契約の統合シナリオ（現地復元拒否 → 隔離復元 → 減量 → 通常保存 → 再出力・再復元）', ['GRC01']],
    ['G3-18', 'G-G06: 測定用封印が通常制約を迂回しない', ['GS01']],
    ['G3-19', 'G-G07: 追加安全性調査（F5 検査前コピー・F6 旧版長 ID の特性記録）。F6 の互換方式は未承認のため RESIDUAL R-6 で未達とする', ['GB01', 'GL01']],
  ] },
};
/** 採用判断前に残る、試験で証明していない事項（試験が存在しないため常に未検証/未実施。採用 Gate を「満たした」と読ませない）。 */
export const RESIDUAL = [
  ['R-1', 'Firefox・WebKit・Safari の実挙動（IndexedDB・クォータ・接続の扱い）', 'not_run'],
  ['R-2', 'iPhone 実機・Safari 7 日以上の長期保存', 'not_run'],
  ['R-3', 'ブラウザプロセスの強制終了・実際のディスク枯渇（ENOSPC）・電源断', 'not_run'],
  ['R-4', 'ブラウザ全体のメモリピークと実機のメモリ圧', 'not_run'],
  ['R-5', 'M2（同一オリジン移行）と旧版への実復帰（保留）', 'not_applicable'],
  // R-6（F6）は、2B-0H で家主が S-04（旧版由来の長い ID の互換保持）を承認したため、方式が確定した。成立は HL01（H-G06）で個別に判定する。
];
/** Phase 2B-0H 追加 Gate（指示書 §27）。既存の試作 Gate（GATE）とは別に評価する。必須試験が 1 つでも pass 以外なら、その Gate は met としない。 */
export const H_GATE = [
  ['H-G01', '名前確保: 通常作成と隔離作成の競合後も、コミット済みデータが正規論理名からアクセス可能。低水準 API は迂回に使えない', ['HN01', 'HN02', 'HX01', 'HX03', 'GN01', 'GN02']],
  ['H-G02', '操作世代: 旧操作・任意文字列・別 DB の操作を拒否し、正当な冪等再送を維持', ['HE01', 'HH01', 'GE01', 'GE02', 'GE03']],
  ['H-G03', '下書き: 終了済みセッションが復元・再接続後も復活しない', ['HD01']],
  ['H-G04', '共通保存契約: 全保存・取り込み・復元経路で主キー・参照・保存値の不変条件が成立', ['HR01', 'HV01', 'GR01', 'GV01']],
  ['H-G05', '容量と派生行: 成功した保存・復元が容量・レコード長契約を満たし、通常出力可能', ['HC01', 'HX02', 'GC01', 'GC02']],
  ['H-G06', '旧版互換: 旧版由来の長い ID を保持し、編集・参照・削除・バックアップ往復が可能', ['HL01', 'HI01', 'GL01']],
  ['H-G07', '復旧・処理予算: 隔離復元による復旧契約・封印の再検査・検査前コピーの排除', ['GRC01', 'GS01', 'GB01', 'HB01']],
  ['H-G08', 'バックアップ互換: 旧形式・新形式・DB 固有世代・不正 header の扱いが承認内容に一致', ['HB01', 'HV01', 'GE01']],
  ['H-G09', '回帰試験・PBT: 既存試験の安全条件を維持し、追加試験と PBT が成立', ['PB1', 'PB2', 'PB3', 'PB4']],
];
/** 必須条件が参照するが登録されていない試験 ID（設定の不整合。ランナーは起動前に拒否する）。 */
export const missingRequired = (registeredIds) => { const have = new Set(registeredIds); const out = new Set(); for (const g of Object.values(GATE)) for (const c of g.conditions) for (const i of c[2]) if (!have.has(i)) out.add(i); return [...out]; };
/** Phase 2B-0I の管理上の追加 Gate（I-G01〜I-G08 の試験で判定できる部分。I-G09・I-G10 は品質検査・文書整備を含むため手動評価）。製品仕様・正式採用条件の追加ではない（指示書 §41）。 */
export const I_GATE = [
  ['I-G01', '全 ID 項目の型・空値検査が成立（falsy・不正型の参照 ID を全入口と復元側で拒否）', ['IA01', 'IA02', 'IA03', 'PB5']],
  ['I-G02', '派生 ID の有界化と 512 バイト条件の技術的根拠（新規文書 ID 256・既存文書 ID の受理上限 260・evrestore 有界・最大長の往復）', ['IB01', 'IB02', 'IJ03', 'HI01']],
  ['I-G03', '終了記録・下書き・操作履歴の保全', ['IC01', 'IC02', 'HD01', 'GE02', 'PB4']],
  ['I-G04', 'バックアップ世代と実行世代の分離（header.epoch で枯渇しない・未来世代の偽履歴を拒否）', ['ID01', 'IJ01', 'IJ02', 'HV01']],
  ['I-G05', 'DB 識別子の別表記による迂回の防止', ['IE01', 'HE01', 'PB4']],
  ['I-G06', '旧世代操作履歴の安全性検査（形状・型・値）と正当な履歴の受理', ['IA02', 'GE02']],
  ['I-G07', '全書き込み入口の異常入力試験と拒否時不変性', ['IA01', 'IL01', 'PB5']],
  ['I-G08', '正常保存・取り込み・復元後のバックアップ往復', ['IG01', 'IA01', 'IB01', 'IC01']],
];
/** Phase 2B-0J の工程管理用 Gate（J-G01〜J-G08 の試験で判定できる部分。J-G09 全件・PBT・品質、J-G10 証跡・文書は手動評価）。正式採用 Gate の置き換えではない（指示書 §42）。 */
export const J_GATE = [
  ['J-G01', 'IR-H01 の解消（終了前バックアップの現地復元が矛盾状態を作らない）', ['JA01']],
  ['J-G02', 'IR-H02 の解消（統合後の行が 8MiB を超える復元を成功させない）', ['JB01', 'JB02']],
  ['J-G03', '復元後の最終保存状態の安全性検査', ['JA01', 'JB01', 'JB02']],
  ['J-G04', '終了記録・操作履歴・下書き本文の保全と旧セッションの資格の非復活', ['JA01', 'JE01', 'IJ02', 'IC01', 'IC02', 'HD01']],
  ['J-G05', 'カウンターキーの有界性・衝突防止・往復（採番値の枯渇は別）', ['JC01', 'JC02']],
  ['J-G06', '正当な既存文書 ID の互換性（新規 256 維持・260 で一律拒否しない）', ['JD01', 'IB01']],
  ['J-G07', '正常経路のバックアップ往復と拒否時の原子性', ['JA01', 'JB01', 'JC01', 'JD01', 'JE01', 'IG01']],
  ['J-G08', '既存の安全性・容量・世代契約の維持', ['HD01', 'GE02', 'GC01', 'GRC01', 'ID01', 'IJ01', 'IJ02']],
];
export function evaluateGate(results) {
  const by = new Map(results.map((r) => [r.id, r.status]));
  const verdict = (ids) => {
    const st = ids.map((i) => by.get(i) ?? 'unknown');
    if (st.includes('unknown') || st.includes('fail')) return 'fail'; // 結果に無い必須試験（unknown）も失敗
    if (st.includes('unverified')) return 'unverified';
    if (st.includes('not_run')) return 'not_run';
    if (st.includes('not_applicable')) return 'not_applicable'; // 必須試験が対象外なら、条件の証拠が欠けている（pass とは数えない）
    return st.every((x) => x === 'pass') ? 'pass' : 'fail';
  };
  const gates = {};
  for (const [n, g] of Object.entries(GATE)) {
    const conds = g.conditions.map(([id, title, req]) => ({ id, title, required: req, status: verdict(req), missing: req.filter((i) => !by.has(i)) }));
    gates[n] = { title: g.title, status: conds.every((c) => c.status === 'pass') ? 'pass' : conds.some((c) => c.status === 'fail') ? 'fail' : 'incomplete', conditions: conds };
  }
  const hStatus = (ids) => verdict(ids);
  const hGate = H_GATE.map(([id, title, req]) => ({ id, title, required: req, status: hStatus(req) === 'pass' ? 'met' : 'not_met', detail: hStatus(req) }));
  const iGate = I_GATE.map(([id, title, req]) => ({ id, title, required: req, status: hStatus(req) === 'pass' ? 'met' : 'not_met', detail: hStatus(req) }));
  const technical = Object.values(gates).every((g) => g.status === 'pass') ? 'met' : 'not_met';
  const residual = RESIDUAL.map(([id, title, status]) => ({ id, title, status }));
  return { phase2b0hGates: hGate, phase2b0iGates: iGate, phase2b0jGates: J_GATE.map(([id, title, req]) => ({ id, title, required: req, status: hStatus(req) === 'pass' ? 'met' : 'not_met', detail: hStatus(req) })), technicalGate: technical, adoptionGate: technical === 'met' && residual.every((x) => x.status === 'pass' || x.status === 'not_applicable') ? 'met' : 'not_met', gates, residual };
}
const fmt = (g) => Object.entries(g.gates).map(([n, x]) => `Gate ${n} ${x.title}: ${x.status}\n` + x.conditions.map((c) => `  ${c.id} ${c.status.padEnd(14)} ${c.title}${c.missing.length ? ' (結果に無い試験: ' + c.missing.join(',') + ')' : ''}`).join('\n')).join('\n') + `\n試験で扱う範囲の Gate: ${g.technicalGate} / 採用 Gate 全体: ${g.adoptionGate}（未検証・未実施の残存事項 ${g.residual.filter((x) => x.status !== 'pass' && x.status !== 'not_applicable').length} 件）`;
export { fmt as formatGate };
export const formatHGate = (g) => g.phase2b0hGates.map((x) => `  ${x.id} ${x.status.padEnd(7)} ${x.title}${x.detail !== 'pass' ? ' [' + x.detail + ']' : ''}`).join('\n');
// CLI: node gate.mjs [results.json] → 採用 Gate が未達なら終了コード 5（試験ランナーの終了コードとは独立）
if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import('node:fs'); const f = process.argv[2] ?? new URL('./results/chromium-2b0e.json', import.meta.url).pathname;
  const g = evaluateGate(JSON.parse(fs.readFileSync(f, 'utf8')).results); console.log(fmt(g)); process.exit(g.adoptionGate === 'met' ? 0 : 5);
}
export const formatIGate = (g) => g.phase2b0iGates.map((x) => `  ${x.id} ${x.status.padEnd(7)} ${x.title}${x.detail !== 'pass' ? ' [' + x.detail + ']' : ''}`).join('\n');

export const formatJGate = (g) => g.phase2b0jGates.map((x) => `  ${x.id} ${x.status.padEnd(7)} ${x.title}${x.detail !== 'pass' ? ' [' + x.detail + ']' : ''}`).join('\n');
