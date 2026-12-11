# 保存基盤の安全境界（Phase 2B-0H）

対象: `tools/prototype/phase-2b0/lib/`（試作。製品コードではない）。2B-0GR の重大指摘（HR-01〜HR-10、指示書 §6）に対し、個別修正ではなく
「すべての保存経路に共通の不変条件を、迂回しにくい構造で強制する」ための契約を定める。名前確保・操作世代・下書きセッション・保存値と参照・旧版 ID 互換・
バックアップ互換・隔離復旧の各契約を、重複文書を増やさずここに統合する（容量は [`storage-capacity-contract.md`](./storage-capacity-contract.md)、
API ごとの対応は [`storage-api-invariant-matrix.md`](./storage-api-invariant-matrix.md) の「2B-0H」節）。

## 0. 保証範囲

- 保証するのは「正規の保存基盤 API（`store.mjs`・`backup.mjs`・`migrate.mjs`・`isolated.mjs` の公開関数）とその内部処理」を通る経路のみ。
- ブラウザ開発者ツールや同一オリジン上の任意の JavaScript が `indexedDB` を直接操作することは防げない（保証範囲外）。
- ES モジュールは import の到達性を隠せない。したがって「内部専用」と名付けるだけでは安全としない。低水準関数は**自身が**カタログの記録を検査して拒否する（§2）。

## 1. 書き込み経路の棚卸しと強制点

| 経路 | 入力の確定 | DB・世代の拘束 | 名前・所有権 | 保存状態の検査 | コミット前の最終判定 |
|---|---|---|---|---|---|
| `putEntity` / `deleteEntity` | `freezeInput`（複製→検査） | `guard`（epoch）・managedRevision | 論理名は `openDb` で確保済み | 参照（プロジェクト・担当者・タスク）、新規 ID 長（既存の長い ID の更新のみ互換） | `overCapacity`（変更後の実測総量） |
| `createDoc` / `reviseDoc` / `approve` / `revoke` | 同上＋操作 ID 形式 | 操作 ID の DB 固有 ID と世代（`idTagProblem`）を書き込みと同じトランザクションで検査 | 同上 | リンク・作成者・版連番・承認畳み込み | `overCapacity`・レコード長 |
| `saveDraft` / `endDraft` | 同上＋セッション ID 形式 | セッション ID の DB 固有 ID と世代、終了記録（endedDrafts） | 同上 | 基底版の実在 | `overCapacity` |
| `deleteDocFull` | 確認番号 | epoch・changeSeq・draftSeq | 同上 | 被参照・承認の拒否、墓標の長さ | `overCapacity`（減量のみ許可規則） |
| `importV01`（旧版取り込み） | 厳密 JSON・旧版パーサ | `guard` | 同上 | **新側の独立検査**（`verifySnapshot`）、保存値、レコード長 | 総量（`writeLimit`） |
| `applyRestore`（現地復元） | `validateBackup`（値・主キー・参照・epoch 形式） | リース・確認番号・epoch・新しい世代の確立 | 同上 | 封印の再検査（総量・予算） | 復元イベント追加後の総量 |
| `restoreIntoFresh`（隔離復元） | 同上 | **新しい DB 固有 ID**・新しい世代 | 名前確保（§2）→作成→検証→公開 | 読み戻しのダイジェスト一致 | 公開は最終状態と同一トランザクション |
| `reclaim*` / `sweepGarbage` | — | 観測した物理名の固定 | 所有者トークン・期限・回収待ちの記録 | — | — |

強制点が重なるのは意図的である（多層）。新しい書き込み経路を追加する場合は、この表の各列に対応する検査を満たすこと。

## 2. 名前確保と所有権（HR-01・HR-08）

**状態遷移（カタログ `names`）**: `なし` →(`claimPlain`)→ `plain{physical=論理名}`、`なし` →(`claim`)→ `isolated{physical=<論理名>~<UUID>}`、
`isolated` →(`release`)→ `退役{physical=null}`＋`garbage`。`unclaim` は「確保しただけで何も作らなかった」場合の取り下げ（退役の印も garbage も残さない）。

- 通常 open（`openDb`）と隔離作成（`createIsolated`）は**同じカタログの単一トランザクションによる確保**を先に通す。確保の前に物理 DB を作らない。
  どちらの確保が先でも、後続は `target_exists`（隔離作成）または隔離領域として開く（通常 open。公開前は書き込めない）。コミット済みデータが論理名から見えなくなる経路が無い。
- カタログの記録が無い既存の通常 DB（旧環境で作られたもの）は、隔離作成が確保の**後に** `indexedDB.databases()` で存在を確認して拒否し、確保だけを取り下げる。
- 退役済みの論理名は通常 open では作り直せない（`NameRetired`）。隔離作成・隔離復元は、退役済みの論理名を「後継」として確保できる（`storage-invariants.md` の記述と同じ）。内部物理名（`<論理名>~<UUID>`）は、通常 open・隔離作成の論理名には使えない。
- 論理名は空でない文字列でなければならず、カタログ自身の物理名 `adc-catalog` は使えない（`InvalidName` / `invalid_name`。通常 open で開くとカタログ DB に `garbage` 行を書けてしまい、低水準 API の保護を迂回できるため）。**接頭辞 `adc-` 全体は禁止しない**（追加完了指示書 §5: 既存の有効な論理名・DB・バックアップへのアクセスを失わせる互換変更は未承認。内部名前空間の保護は `~<UUID>` 形の判定で行う）。製品 `src/` は IndexedDB を使っておらず、`adc-` 接頭辞の IndexedDB 名は製品に存在しない。
- 何も作らずに失敗した通常 open は、自分が数えた open 数（`opens`）だけを取り下げる（`abandonPlain`）。他の open が同じ確保を使っている間は外さず、全員が失敗したときだけ確保を削除する（退役の印・garbage は残さない）。何も作らずに失敗した隔離作成は確保を取り下げる（退役させない）。
- **低水準関数**（`physical.mjs` の `openPhysical`・`deleteDb`）は `store.mjs`・`backup.mjs` から再公開しない。さらに自身が検査する: `openPhysical` は物理名がカタログに「現在の対応」として
  確保されていること、`deleteDb` は物理名が **garbage（回収待ち）** に記録されていること（生きている通常 DB・公開済み隔離領域は削除できない）。
- 同じバックアップから作った複数の隔離 DB は、それぞれ別の論理名・物理名・DB 固有 ID を持つ。

## 3. DB 固有の操作世代（HR-02・S-05。S-01 の完全化）

- DB 固有 ID `dbId`（UUID）を DB 作成時に一度だけ発行し、`meta.state` に保持する（現地復元では不変、隔離復元では新規発行）。`epoch`（実行世代）は復元のたびに進む。
- **操作 ID の形式**: `g<epoch>.<dbId>.<識別部分>`（`Repo.newOpId(suffix?)`。識別部分の既定は UUID）。全 4 つの操作入口（createDoc・reviseDoc・approve・revoke）は、この形式の ID だけを受け付ける。
- 受付はトランザクション内（`guard` の後・`opLookup`）で: 形式不正 → `invalid_op_id`、別 DB → `foreign_operation`、世代が現在と異なる（過去・未来とも）→ `stale_operation`。
  **操作記録の有無に依らない**。再接続（新しい `Repo`）でも旧 ID は有効にならない。
- 派生 ID（文書 `doc_…`・イベント `ev_…`・承認 `ap_…`）は操作 ID の「識別部分」から作る。識別部分が同じ操作を別の世代で再実行しようとしても主キー衝突で拒否される。
- 同一 DB・同一世代の冪等再送は維持（`replayed:true`）。同じ ID で入力・種別が違えば `op_conflict`。過去結果の照会 `Repo.opResult` は読み取り専用。
- **操作履歴（承認済みの履歴保全契約を維持）**: 現地復元は、復元前の操作結果行を、バックアップに同じ操作 ID が無い限り**行を書き換えずに**そのまま残す（旧方式の `retired` 印付けは廃止。HR-05）。残した行は旧世代の記録で、照会（`opResult`）はでき、再送は `stale_operation` で拒否され、再実行されない。旧世代の行は、対象が復元で無くなっていても整合性検査（`verifySnapshot`）の対象外（現在の epoch より前の世代、または旧形式の `retired:true`）。履歴を残すと総量が超える復元は、履歴を切り捨てず復元全体を拒否する（`capacity_exceeded`）。新規隔離復元は新しい DB なので、元の DB の履歴は持ち込まない（バックアップが含む行だけ。旧 ID は `foreign_operation`）。旧ファイルの `retired:true` 行は読み取りのみ可能。
- 世代 epoch・採番の枯渇は `sequence_exhausted` で安全に停止する（S-03。変更なし）。

## 4. 下書きセッション（HR-03・S-06）

- セッション ID の形式は `s<epoch>.<dbId>.<識別部分>`（`Repo.newSessionId(suffix?)`）。`saveDraft`・`endDraft` は、書き込みと同じトランザクションで形式・DB 固有 ID・世代を検査し、
  `invalid_session_id` / `foreign_session` / `stale_session` で拒否する。主キーは空でない文字列（数値 ID は `bad_input`）。
- 現地復元は新しい世代を確立するので、**復元前に発行されたセッションはすべて stale**（終了前バックアップを戻しても、再接続しても、終了済みセッションで書けない）。
  さらに現在の終了記録（endedDrafts）は復元で失わない（バックアップ側に同じ ID の下書き本体がある場合を除く。その場合も世代拘束で書き込めない）。
- 新規隔離復元は別の DB 固有 ID なので、元のセッションは `foreign_session`。復元された下書きの**内容**は参照でき、再編集は `newSessionId()` による新規セッション（同じ文書・基底版）で行う。
- 終了記録と操作履歴の整合・`draft_session_ended`（draft と endedDrafts の重複）は `verifySnapshot` が検査する。

## 5. 保存値・主キー・参照（HR-04・HR-06・S-08）

- **入力検査の順序**（全値受付入口）: ① 最初の非同期境界の前に `structuredClone` で複製（複製不能は `bad_input`）→ ② **複製に対して** `valueProblem` で検査 → ③ deep freeze → ④ 以後は凍結済みの複製だけを参照。
  検査前に値が消える変換（JSON 化）をしない。
- 拒否: 非有限数・`-0`・`undefined`・BigInt・関数・Symbol（値・キー）・非 plain オブジェクト・疎配列・**配列の添字以外の追加プロパティ**・循環・安全整数を超える整数・**孤立サロゲート（値・キー）**。
  正当な null・有限小数・正常な Unicode・JSON エスケープは維持。Unicode 正規化・切り詰め・丸めはしない。
- 復元入口（`validateBackup`）・旧版取り込み（`importV01`）にも同じ `valueProblem` を適用する。header の `epoch` が存在する場合は 1 以上の安全整数でなければ `invalid_epoch`。
- 主キー: 全可搬ストアで空でない文字列。保存側（`saveDraft` の数値 ID など）でも受理しない。
- 参照: `verifySnapshot` が単一の検査源。通常保存（`putEntity` の参照・文書作成）、**旧版取り込み（旧版パーサの結果を信頼せず独立に適用）**、復元の検証が同じ規則を共有する。
  旧版パーサの注入（`importV01(…, { legacy })`）は、不正な出力を返しても独立検査で拒否される（HR01）。

## 6. 派生レコードとコミット前検査（HR-05）

- 復元は既存の行を書き換えない（`retired` 印の付加を廃止）。復元が追加する行は復元イベント `evrestore/<epoch>/<changeSeq>` のみで、追加後の総量を同一トランザクション内で検査して超過なら全体を巻き戻す。
- 8MiB ちょうどの操作結果行を含むバックアップは、復元後も同じ行のまま通常出力でき、再復元できる（HC01）。
- 派生行の長さ: 墓標（`deleteDocFull`）はレコード長を検査して拒否する。長い互換 ID に由来する派生行（counters のキー・イベント・承認 ID）は、いずれも ID を含む版・文書行より小さい。

## 7. 旧版由来の長い ID（S-04）

- 旧版パーサが受理して取り込まれた既存の 256 バイト超の ID は、保持する（変更・切り詰め・再採番しない）。編集（`putEntity`）は「**同じ ID の記録が既に存在する場合**」に限り長さ制限を免除する（判定は書き込みと同じトランザクション）。
  削除・参照・出力・復元・再出力は通常どおり。
- 新規の ID（記録が無い ID）は 256 バイト制限のまま（`id_too_long`）。操作 ID・セッション ID は全体が 256 バイト以下。互換扱いは新規 ID 生成の迂回に使えない。
- 免除しないもの: 保存値の検査・主キーの型・参照整合性・8MiB のレコード長・16MiB の総量・128MiB の処理予算。上限超過の取り込みは原子的に拒否する。新たな互換 ID 長の上限は設けていない（設けるなら家主の承認が必要）。

## 8. バックアップ互換契約（S-07）

| 項目 | 規則 |
|---|---|
| 形式識別 | header `format:'adc-backup'`・`formatVersion:3`・`schemaVersion:3`・`hashVersion:1`（変更なし） |
| `epoch`（任意・加算的） | 欠落可（旧ファイル）。存在する場合は 1 以上の安全整数。文字列・負数・小数・範囲外・null は `invalid_epoch` で拒否 |
| DB 固有 ID | **バックアップに含めない・持ち込まない**。復元（隔離）は新しい `dbId` を発行。現地復元は復元先の `dbId` を維持 |
| 復元後の世代 | 現地: `max(現在 epoch, header.epoch, バックアップ行・保全行の epoch の最大) + 1`。隔離: `max(header.epoch ?? 1, 行の epoch の最大) + 1` |
| 操作履歴 | 現地復元: バックアップ内の行に置換したうえで、復元前の行のうち同じ操作 ID がバックアップに無いものを無変更で保全する（履歴の保全）。隔離復元: バックアップ内の行のみ。各行の `epoch` は 1 以上の安全整数（`seq_invalid`。旧形式の `retired:true` 行は免除）。 |
| digest の対象 | header から最終レコード行までの文字列（footer を除く）の SHA-256。不一致は `digest_mismatch` |
| 非対応の拒否理由 | 未知のバージョン・未知のストア・件数不一致・不正値（`unsupported_value`）・参照不整合（`integrity`）・予算超過・総量超過 |
| 旧試作との互換 | 2B-0D〜2B-0G が出力したファイルは読み取れる（`epoch` 欠落・`retired` 付き行を含む）。2B-0H 以降のファイルを過去の未採用試作が完全に読めることは要求しない |
| R-b | v0.1 互換ファイルの生成・検証のみ（変更なし）。旧版への実適用はしない |

## 9. 隔離復旧契約（F2。変更なし・再確認）

現地復元が容量超過で拒否された場合: 既存 DB を保全 → 同じバックアップを新規隔離 DB へ復元 → 正当な減量操作を段階的に実行（A<B のみ許可）→ 通常上限以下へ復帰 → 通常保存 →
再出力 → 再復元。2B-0H の世代・セッション・互換 ID・派生行規則の適用後も `GRC01` で成立を確認する。予約領域（256KiB）は有限のまま。
測定モードで作る状態と通常 API で到達できる状態を区別する（試験の説明に明記）。

## 10. 未検証・限界

- 同一オリジンの任意 JavaScript による `indexedDB` の直接操作は防げない。
- 容量計測は全件走査（O(総量)）。性能は本実装前の設計課題。測定専用機能（`testOnly`・`measurement`）の製品ビルドからの除外も同様。
- 操作 ID の識別部分は呼び出し側が決められる（既定は UUID）。識別部分の一意性は呼び出し側の責務で、再利用は主キー衝突で拒否されるが、製品側の発行方式は未決。
- 処理予算は実メモリの保証ではない。Firefox・WebKit・実機・電源断・実ディスク枯渇は未検証。

## ID の種類と長さ規則（追加完了指示書 §6）

| 種類 | 規則 |
|---|---|
| 新規生成 ID（通常保存で作る projects・agents・tasks・workSessions・templates・操作 ID・セッション ID） | 256 バイト以下（`id_too_long`）。維持。 |
| 旧版由来の互換 ID（旧版パーサ経由で取り込んだ projects・agents・tasks・workSessions の主キー） | 長さを制限せず保持（S-04）。既存レコードの編集・参照・削除は可能。新規作成は不可。レコード 8MiB・総量 16MiB の契約内。 |
| 既存 ID の参照（`projectId` 等） | 参照先が存在すればよい（長さは参照先の規則）。 |
| バックアップから復元する互換 ID | 旧版由来の種類（上記）は長さを制限しない。それ以外の主キーは次の行。 |
| 内部生成 ID（documents・approvals・events・links・drafts・endedDrafts・opResults） | **復元でも 512 バイト以下**（`id_too_long`／検証 `integrity`）。内部生成の最大は操作 ID 256 バイトから派生する約 300 バイトなので、正規の出力は必ず通る。通常保存で拒否される長い新規 ID を、バックアップ経由で作れない。 |
| 派生レコードに含まれる ID（links・events・opResults・approvals の行） | 行長を書き込み前に検査（`osz`。超過は `record_too_large` で全体を破棄）。長い互換 ID が派生行で倍増しても出力不能な行を作らない。 |

この規則は新たな互換制限ではない（正規の出力にこの長さを超える内部生成 ID は存在しない）。旧版由来 ID の長さは引き続き制限しない。

## Phase 2B-0I による更新

- ID は空でない文字列だけを受理（`isId` / `isOptId`）。新規の通常 ID は 256 バイト、`documents.id` は 256、内部派生 ID は 512 バイトまで。旧版 4 種の既存長 ID は維持（詳細は `storage-id-contract.md`）。
- 現地復元の新 epoch は `現在 + 1`、隔離復元は `2`。`header.epoch` と行の epoch は履歴としてのみ扱い、この DB の dbId を名乗る未来世代の履歴は `future_generation` で拒否（`storage-history-contract.md`）。
- 現地復元は現在の終了記録を常に保持する。下書きと終了記録の併存は、下書きが履歴の場合のみ。
- 全書き込み入口の異常入力は `storage-invalid-input-matrix.md` に一覧。
- 容量契約（16MiB・128MiB 予算・方式 C）は変更なし。

## Phase 2B-0J 更新

- **復元の最終保存状態検査**（`finalStateProblem`）: 現地復元の統合後、コミット前に同一トランザクションで全ポータブルストアを読み直し、(1) 各行の出力行が 8MiB 以内、(2) 履歴を含む検証（`verifySnapshot`、新 epoch・現行 dbId 基準）が通ることを確認する。違反は全体拒否（`record_too_large` / `ended_session_conflict` / `final_state_invalid`）で、現在の DB は不変。
- 不変条件: 復元または保存に成功した DB は、出力して再検証できる。安全に全体拒否することは許容する。
- 詳細は `storage-restore-invariant-matrix.md`。
