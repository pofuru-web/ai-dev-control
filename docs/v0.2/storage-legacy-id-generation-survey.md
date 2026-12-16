# 過去の正規 API が生成した ID の全種類調査（Phase 2B-0K 追加・L-02）

> 実装担当による調査。独立確認ではない。根拠は git 履歴の実コード（`tools/prototype/phase-2b0/lib/store.mjs` の各版）と、旧試作 30fdf45 の正規 API で生成したバックアップの現行検証での実測（`tools/prototype/phase-2b0/fixtures/survey-2b0m.mjs` → `results/survey-2b0m.json`、`fixtures/gen-legacy-2b0m.mjs` → `fixtures/legacy-30fdf45-2b0m/`）。推定で埋めていない（未確認は明記）。

## 1. 世代ごとの入力長の制限（git 履歴）
| 世代 | コミット | 操作 ID・セッション ID・新規エンティティ ID |
|---|---|---|
| 2B-0b〜0E | 599aedf〜30fdf45 | **長さ無制限**（`'doc_'+opId`・`'ev_'+opId`・`'ap_'+opId` もそのまま） |
| 2B-0F〜0G | 5d97dff〜9b0af26 | 256 バイト（`idTooLong`。文書 ID は最大 260） |
| 2B-0H 以降 | 41c6a74〜 | 256 バイト。文書 ID は `'doc_'+sfxOf(opId)`（最大 220）。操作 ID・セッション ID は世代つき形式 |
旧エンティティ（projects・agents・tasks・workSessions・templates）の既存 ID は S-04 により長さ無制限の互換 ID。

## 2. ID 種類ごとの生成規則・関連・現行の扱い
| ID | 生成規則（2B-0b〜0E。0F 以降は入力が 256 以内） | 保存先・関連 | 現行の検査と結果（実測） |
|---|---|---|---|
| 文書 ID | `'doc_'+opId` | documents.id。結果 docId・版・リンク・イベント entityId が参照 | 上限検査なし（2B-0K で 478 撤廃）。型・形式・参照整合・行・容量。新規は 256 |
| 版（複合キー） | `[docId, revNo]` | revisions | 文書 ID に従う（独立した長さ検査なし）。実測 OK |
| リンク ID | `${docId}:${revNo}:${i}` | links | 限定契約済み（＋34）。実測 OK |
| 完全削除イベント | `'evdel/'+docId`（30fdf45 以降） | events | 限定契約済み（＋6）。実測 OK |
| 採番キー | `'docSeq:'+projectId` | counters | 正式承認済み（＋7、512 条件の対象外）。実測 OK |
| **操作結果 ID** | 操作 ID そのもの | opResults.opId。結果の docId／approvalId、fingerprint | **今回の限定契約（下記）**。旧実測: 513 以上は 512 超で拒否だった |
| **操作イベント ID** | `'ev_'+opId`（作成・改訂・承認・承認取消の各操作で 1 件） | events。kind は `doc.<操作>`、createdSeq は結果と同じ、entityId は文書 ID | **今回の限定契約**。旧実測: opId が 510 バイト以上で拒否 |
| **承認 ID** | `'ap_'+opId`（承認・承認取消。取消は revokesApprovalId で元の承認を参照） | approvals。結果の approvalId と一致 | **今回の限定契約**。旧実測: opId が 510 バイト以上で拒否 |
| 下書き・終了記録のセッション ID | 呼び出し側が指定した文字列（無制限だった） | drafts.id・endedDrafts.id | **限定互換（案 A・家主承認）**: 世代つき形式（`SESSION_RE`）に一致しない旧セッション ID は 513 バイト以上でも保全（§5）。旧実測: 513 バイト以上は拒否だった |
| プロジェクト・エージェント・タスク・作業セッション・テンプレート | 呼び出し側が指定した文字列 | 各ストア主キー | 長さ制限なし（S-04）。実測 OK（`docUnderLongProject` 含む） |
| 復元イベント | `'evrestore/'+epoch+'/'+changeSeq`（現行の復元が生成。旧世代には存在しない） | events | 固定増分。旧世代の ID には関係なし |
| 墓標 | 文書行の内部 | documents | 文書 ID を再利用（別 ID を作らない） |

## 3. 実測（30fdf45 の正規 API・現行検証。ID 長 L = 100〜2000）
- L ≤ 512: すべて受理。
- L ≥ 513: 旧実測（2B-0K 最終報告時点）では approvals・events・opResults・drafts・endedDrafts が 512 超で拒否。**今回の修正後は、拒否が drafts・endedDrafts（セッション ID）だけになった**（`results/survey-2b0m.json`）。

## 4. 今回の限定互換契約（家主追加承認）との一致検証（旧生成規則）
| 項目 | 旧生成規則（コード上の根拠） | 実測（30fdf45 出力）での一致 |
|---|---|---|
| 作成 | 文書 ID＝`'doc_'+X`、結果 docId＝文書 ID、イベント `ev_X`（kind `doc.create`、entityId＝文書 ID、createdSeq＝結果） | chain513〜2000: 一致 |
| 改訂 | イベント `ev_X`（kind `doc.revise`、entityId＝文書 ID） | 一致（shortdoc を含む） |
| 承認・承認取消 | 承認 ID＝`'ap_'+X`＝結果 approvalId、イベント `ev_X`（entityId＝承認の docId、createdSeq 一致、承認の kind＝`approve`/`revoke`） | 一致 |
実装（`lib/store.mjs` `legacyOpIndex`・`derivedIdLimit`）は接頭辞や長さだけで判定しない。
- 操作結果: 世代つき操作 ID（`g<epoch>.<dbId>.…`）には例外なし（512）。旧形式の ID は形状検査を通過し、作成なら結果 docId＝`'doc_'+X`、承認・承認取消なら結果 approvalId＝`'ap_'+X` のときだけ。**改訂は X と他項目の対応が無い**（旧規則で X は呼び出し側の任意文字列）ため形状検査のみ。長さは行サイズ・総容量が有界（上限検査の撤廃ではなく、実行資格を持たない旧形式の履歴行に限る）。現地復元は履歴行を（対応するイベントが無くても）保持するため、行単独で判定する（旧世代の文書集合を空へ置換しても独立復旧できる）。
- `ev_X`: X の操作結果が存在し、kind・createdSeq・対象（entityId／承認の docId）が相互一致。長さは X＋3 バイトまで。`ap_X`: 結果の approvalId と一致、createdSeq・kind 一致。X＋3 まで。
- 衝突防止: 主キー規則は従来どおり（`ConstraintError` は全行不変で拒否）。接頭辞が異なるため `ev_`・`ap_`・`evdel/`・`evrestore/`・`doc_` は互いに衝突しない。
- 参照整合: 既存の `verifySnapshot` 検査（承認の畳み込み・イベントの entityId・版・リンク）は不変。
- 実行資格の拒否: `opLookup` の `idTagProblem` が旧形式 ID を `invalid_op_id` で拒否。256 バイトを超える ID は書き込み入口の `id_too_long` が先に拒否（いずれも書き込まない）。
- 履歴保全: 行・ID は無変換（切り詰め・正規化・ハッシュ化・再採番なし）。
- 容量・往復: KC01（往復・文書集合を空へ置換した後の独立復旧）・KC04（総容量・8MiB）。

## 5. 旧セッション ID の限定互換（Phase 2B-0K 最終残件。家主承認 案 A。承認記録 `approvals/phase-2b-0k-session-id-approval-record.md`）
**下書き・終了記録のセッション ID（drafts.id・endedDrafts.id）**: 旧試作 2B-0b〜0E では呼び出し側が指定する任意の長さの文字列だった。契約:
- 受理: 世代つきセッション ID の形式（`s<世代>.<UUID>.<接尾辞>`）に**一致しない**文字列は、512 バイトを超えても（型・形式・参照整合・行 8MiB・総容量・処理予算の既存契約の範囲で）保全する。タグ風でも UUID 不正などで形式に一致しないものは旧形式として扱う（≤512 での現行の挙動と同じ）。
- 拒否のまま: 世代つき形式に一致する ID の 513 バイト以上（新規生成の形式として不正）。新規セッション ID は 256、通常の内部 ID は 512。
- 書き込み資格は与えない: `saveDraft` は旧 ID（形式外）・256 バイト超を `invalid_session_id`／`id_too_long` で拒否。終了済みの下書きは復活しない（IR-H01）。
- 終了処理: `endDraft` は、既存の下書き行がある旧 ID に限り、513 バイト以上でも終了できる（ID 不変・下書き削除と終了記録保存は同一トランザクション・容量検査つき）。存在しない長い ID の新規終了記録は `id_too_long` で拒否（257 バイト以上は既存の下書きを要する）。完全削除に伴う下書き終了は従来どおり同一トランザクション。
- 他の ID 種別には広げない。試験: `tests-2b0n.mjs`（KD01〜KD04）。
その他の ID（文書・版・リンク・`evdel/`・`docSeq:`・各エンティティ・`evrestore/`）に追加の例外は不要。
