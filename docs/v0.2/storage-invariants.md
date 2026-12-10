# 保存基盤の不変条件・保存経路・安全機構（Phase 2B-0D）

試作（`tools/prototype/phase-2b0/`）が強制する不変条件の一覧。製品仕様ではなく、2B-0D 時点の試作の設計記録。コード上の強制箇所は `ファイル:関数` で示す。

## 1. 不変条件一覧（INV-01〜10）

| ID | 不変条件 | 強制箇所 | トランザクション境界 | 違反時の挙動 | 回帰試験 | 独立反証試験 |
|---|---|---|---|---|---|---|
| INV-01 | 隔離 DB は ready になるまで一般の保存処理から使えない（creating→verifying→ready／reclaiming。failed は予約値で未使用） | `store.mjs:guard`（lifecycle）、`backup.mjs:restoreIntoFresh`、`isolated.mjs` | データ書き込み（creating→verifying）、読み戻し、公開（verifying→ready）は別トランザクション。公開は最終状態の確定と同一トランザクション | `not_published`。export も `not_published`。公開前の領域は回収対象 | DH01a・c | DH01d（実タブ強制クローズ）、DH01g |
| INV-02 | 削除権は作成者トークン一致かつ未公開の間のみ。公開後は作成者も削除不可。古い処理は後継世代を削除できない | `isolated.mjs:reclaim`（lifecycle と token をトランザクション内で検査し `reclaiming` を永続化してから物理削除） | 論理的な隔離（meta の書き込み）→ 物理削除（deleteDatabase）。この 2 つは原子的ではないため順序固定 | `published`／`not_owner`／`not_expired` で拒否。blocked は削除成功と扱わず `reclaiming` のまま | DH01b・e | DH01c・g |
| INV-03 | 検証した入力と書き込む入力は同一 | `backup.mjs`: 封印（`SEALED` WeakMap＋deep-freeze）、`acceptInput`、読み戻しダイジェスト `contentDigest` | 検証（トランザクション外）→ 書き込み → 読み戻し → 公開 | `unvalidated_input`／`readback_mismatch` | DH02a | DH02b |
| INV-04 | プロジェクト・タスク・WorkSession・文書・版・リンク・承認・墓標の参照が常に整合 | `Repo.putEntity`/`deleteEntity`/`createDoc` 等が同一トランザクション内で検査。`verifySnapshot`（保存後検査・復元検査）は補助 | 検査と書き込みは同一の readwrite トランザクション（事後検査に依存しない） | `task_move_referenced_by_*`、`task_project_mismatch` など。全ストア不変 | DH03a、A2 | DH03b（実行順序を固定した並行） |
| INV-05 | epoch・managedRevision・changeSeq・draftSeq・文書番号は安全整数の範囲で単調。範囲外へ加算しない | `store.mjs`: `canAdvance`/`advance`/guard の `seqs`、`backup.mjs:planSeqs` | 加算は常にトランザクション内。復元は計画（planSeqs）が null なら書き込み前に拒否 | `sequence_exhausted`／`bad_seq` | DH04a | DH04b（並行・再試行・API 入力） |
| INV-06 | 操作 ID は種別・入力指紋・世代と結び付く。照会は新規書き込みを起こさない | `store.mjs:opLookup`/`fpOf`、`Repo.opResult` | 照会は readonly。再送は同一トランザクション内で記録を参照 | `op_conflict`、`stale_epoch` | GT2f、DM04 | DM04 |
| INV-07 | 拒否・取消・容量不足・例外で意図しない部分更新を残さない | 単一 readwrite トランザクション＋`run` の abort | 失敗時は tx.abort。意図的な状態変更（リースの取得）は別トランザクションで明示 | 全ストア＋meta が不変（許容は lease・restore のみ） | GT3a、DM02 | GT3c |
| INV-08 | すべての復元入口で容量・最大行・形式・メモリ予算が有効 | `backup.mjs:acceptInput`、`validateBackupBytes`（復号前にバイト数）、`lineTooLarge`（UTF-8 バイト） | 検査は入口（書き込み前） | `over_budget`、`too_large`、`line_too_large`、`invalid_utf8` | DH02c、GT3b | DM01a |
| INV-09 | 版・承認イベント・固定参照・墓標は許可された遷移以外を拒否 | `verifySnapshot`（墓標の形・承認の畳み込み・対象版・順序・リンクの作成順）、`deleteDocFull`（被参照版の削除拒否） | 保存時は同一トランザクション、復元時は検証 | `integrity`（詳細コード）、`referenced_by_links` | GT2b、A1 | DM03 |
| INV-10 | 方式 C: 旧版と新版の保存領域を分離。ファイルは時点スナップショット。旧版領域へ書かない | `migrate.mjs`（スナップショット ID・差分停止・メモリ上の旧パーサ）。本フェーズの R-b は互換ファイル生成のみ | 取り込みは 1 トランザクション | `needs_remigration`、`target_not_empty`、`legacy_invalid` | G1、GT2d・e | GT2e |

## 2. 保存経路一覧と安全検査の対応

凡例: ◯=検査あり、－=該当なし。

| 経路 | 公開状態（lifecycle） | 世代・epoch | 復元/リース | 採番上限 | 参照整合 | 予算・入力 |
|---|---|---|---|---|---|---|
| `Repo.putEntity`/`deleteEntity` | ◯ guard | ◯ | ◯（restore_in_progress） | ◯ changeSeq・managedRevision | ◯ 同一 tx | － |
| `Repo.createDoc` | ◯ | ◯ | ◯ | ◯ changeSeq・docSeq | ◯ | 入力: strictKeys・opId |
| `Repo.reviseDoc` | ◯ | ◯ | ◯ | ◯ | ◯（リンク先） | ◯ revNo は正の安全整数 |
| `Repo.approve`/`revoke` | ◯ | ◯ | ◯ | ◯ | ◯（版・ハッシュ） | ◯ |
| `Repo.saveDraft`/`endDraft` | ◯（draft も拒否） | ◯ | －（下書きは復元中も可） | ◯ draftSeq | ◯ 文書の存在 | － |
| `Repo.deleteDocFull` | ◯ | ◯ | ◯ | ◯ changeSeq・draftSeq | ◯（被参照は常に拒否） | ◯ 確認番号必須 |
| `migrate.importV01` | ◯ guard | ◯ | ◯ | ◯ | 旧版の実パーサ（メモリ上） | 入力検証 |
| `backup.applyRestore` | ◯（自前検査） | ◯ | ◯（リース・確認番号） | ◯ planSeqs | ◯ 検証済み入力のみ | ◯ acceptInput |
| `backup.restoreIntoFresh` | 作成→公開の状態機械 | 新 DB は epoch 1 | － | ◯ 領域作成前に planSeqs | ◯ 検証済み入力のみ | ◯ acceptInput＋読み戻し |
| `backup.exportBackup`（読み取り） | ◯（未公開は拒否） | － | － | － | － | ◯ 推定サイズ×係数 |
| `acquireRestoreLease` | ◯ | ◯ | ◯ | － | － | － |
| `releaseRestoreLease`（トークン一致のみ） | － | － | ◯ | － | － | － |
| `store.run`/`openDb`/`deleteDb`（低水準） | **検査なし** | | | | | 試作の部品。製品では公開しない（残存リスク） |

棚卸しの結果（2B-0D 時点）: `Repo`・`migrate`・`backup` の公開関数から、上表の検査を迂回する経路は見つけていない。ただし低水準の `store.run`（任意ストアへ書ける）は、試作ではテスト用に公開されている。製品実装では `Repo` 以外を公開しないこと。

## 3. 隔離 DB のライフサイクル

```
 createIsolated ──> creating ──(データ書き込み tx)──> verifying ──(読み戻し一致・公開 tx)──> ready
                      │                                  │                                     │
                      └──────────── 失敗/取消/終了 ───────┴──> reclaiming ──> (物理削除: deleted / blocked / error)
```
- 作成者だけが creating→verifying→ready を進められる（`createdBy` トークンと lifecycle をトランザクション内で確認）。
- `reclaiming` は論理的な隔離。物理削除（`deleteDatabase`）は別 DB の状態更新と原子的でないため、必ず先に書く。blocked のときも一般書き込みと公開は拒否され続け、他の接続が閉じた後に削除が完了する。
- 所有者が終了した領域は `reclaimStale`（`createdAt` から TTL 経過後のみ。ready は対象外）で回収する。
- 試験: 模擬（`crashAt` による接続終了）と実操作（ページの強制クローズ）を区別。ブラウザプロセスの強制終了は未実施。

## 4. 復元入力・検証・書き込みの境界

1. 入力（文字列・バイト列・封印済み結果）→ `acceptInput`（予算・形式）。バイト列は復号前に UTF-8 バイト数×係数で判定。
2. 検証（`validateBackup`）: 行単位の厳密 JSON、ヘッダ・フッタ・件数・ダイジェスト、`verifySnapshot` の意味検査、行の連番がヘッダの高水位以下。成功時のみ封印（deep-freeze して WeakMap に登録）。
3. 書き込み: 封印済みの内容そのものを書く。既存 DB への置換は 1 トランザクション（リース・確認番号・epoch・採番上限を再検査）。隔離領域は書き込み後に全ストアを読み戻し、検証した入力のダイジェストと一致することを確認してから公開。
4. 予算の既定値は 128MiB（呼び出し側が `budgetBytes` を明示しない限り適用）。予算は有限の正の数のみ有効。`Infinity`・`NaN`・0・負数・非数値は `invalid_budget` で拒否する（比較が常に偽になる迂回を防ぐ。2B-0E DR2-M02）。復元の入口に「無制限」は無い（計測などは `Number.MAX_SAFE_INTEGER` のような有限値を明示）。`validateBackup` 等の検証専用 API は、**未指定のときだけ**無制限。

## 5. 参照整合性規則（試作が強制する範囲）

- タスク → プロジェクトが存在すること。タスクの所属変更は、そのタスクを参照する文書（削除済みを除く）・WorkSession が無い場合のみ。自動移動・履歴の書き換えはしない。
- WorkSession → プロジェクト・担当者・（あれば）タスクが存在し、タスクの所属プロジェクトと一致すること。
- 文書 → プロジェクト・（あれば）タスク（所属一致）・担当者。参照されるものの削除は拒否。
- 版 → 文書と同一の所属。版番号は 1.. の連続で `currentRevisionNo` 以下。リンクは版の一部（版と同じ作成連番）で、リンク先は自分より古い版。
- 承認イベント → 対象版が存在しハッシュ一致、作成連番は対象版より後。取り消しは同じ版の未取り消し承認を指す。
- 墓標 → 版ごとの {revNo, hashVersion, contentHash, createdSeq}、連番は増加、生きた版が残らない。被参照版の完全削除は仕様未確定のため試作では常に拒否。

## 6. 採番・世代・操作 ID の仕様追補

- 上限: `Number.MAX_SAFE_INTEGER`。値は MAX に**達してよい**が、MAX を超える加算は拒否（`sequence_exhausted`）。入力値の検査（`isSeq`）と加算後の検査（`canAdvance`）の両方を行う。
- 復元後の changeSeq／draftSeq = max(現在値, ヘッダ, 行の最大値) + 1。計算できない（上限）場合は書き込み前に拒否。番号は巻き戻さない・リセットしない・循環しない。
- **枯渇時の復旧方針（未実装・要承認）**: 枯渇した保存領域は書き込み不能のまま（読み取りと書き出しは可能）。復旧は、書き出し→新しい保存領域（新しい番号系列）へ復元する方式を想定するが、保存形式（BigInt 化・番号系列の世代）の変更を伴うため 2B-0D の承認範囲外。
- 操作 ID（2B-0E・S-01 の解釈）: 再送の照合の**前**に、公開状態（`not_published`）・世代（`stale_epoch`）・復元リースを guard で確認する。そのうえで、同一入力・同一種別なら記録済み結果を返す（書き込みなし。`replayed:true`）。記録が指す対象（文書・承認）が既に無ければ `replay_target_missing` で拒否し、古い成功を返さない。過去の結果の照会は読み取り専用の別 API（`opResult(opId)`）で、guard の対象外。**注意**: S-01 の原文は未取得で、追補の文言（「世代・公開状態・対象状態を照合の前に確認」「照会は読み取り専用の別 API」）から実装した解釈。家主・開発管理の確認が必要。
- 採番の枯渇検査（`sequence_exhausted`）は、再送の照合の後に行う（枯渇後でも記録済み結果の再送は返せるため）。
- 破壊操作（完全削除）は確認番号 {epoch, changeSeq, draftSeq} を必須とし、確認後に保存・下書き更新があれば `changed_since_confirmation`。

## 7. 取消とコミットの境界（2B-0E・DR2-H01/M01）

- **トランザクション内で外部の非同期処理を待たない**（IndexedDB は待機中に自動コミットする）。入力検証・ハッシュ・予算は書き込み前に完了する。試験用フックのうち、トランザクション内で呼ぶもの（`afterPuts`・`beforeCommit`）は**同期関数に限る**（非同期関数は `hook_async_forbidden` で書き込み前に拒否）。トランザクション外のフック（`afterCreate`・`beforePublish`）は非同期可。
- `run()` は、`fn` の完了前にトランザクションがコミットした場合を `committed_before_completion`（`partial:true`）として報告し、`ok:true` を返さない。
- **取消可能な境界**: 最後の取消検査（トランザクション内の `beforeCommit` 直後）まで。その後〜`oncomplete` までに起きた取消は検査されず、コミットされて `ok:true` になる（結果とコミットは一致する）。取消は (1) 書き込み開始前、(2) トランザクション開始待ち（待機中は開始直後に検査）、(3) 書き込み途中（同期フック内）、(4) コミット直前（`beforeCommit`。トランザクション内の最後の検査）で効く。成立した取消は `abort` でトランザクション全体を破棄し、`cancelled` を返す。許可される管理情報の変更はリース・復元状態のみ。
- **コミット後の取消は巻き戻さない**。結果は `ok:true`（コミット済み）。取消結果・コミット結果・API 戻り値は常に一致する（P-12）。
- 隔離復元の公開（verifying→ready）のトランザクション内でも、取消・トークン・lifecycle を再検査する。公開前の取消は公開されず、未公開のまま回収される（`beforePublish` での取消を含む）。公開後の取消は公開を取り消さない。既存の公開済み DB には影響しない。
- 回収・削除の待機: 先行する `deleteDatabase` が他の接続のため保留中だと、後続の `open`・`deleteDatabase` は同じ待ち行列で完了しない。`reclaim`・`deleteDb` は期限（既定 1.5 秒）で `blocked` を返し、遅れて開いた接続は閉じる。blocked は削除成功ではなく、論理的には回収対象のまま。**前提**: 保留した削除要求自体は取り消せず、接続が閉じた時点で同名 DB を消す。後継 DB が守られるのは、後続の `open` が同じ待ち行列の後ろに並ぶことと、`reclaim` が `createdBy` トークンと未公開の lifecycle をトランザクション内で確認することによる（`deleteDb` 単体は名前だけで削除する低水準 API なので、`reclaim` 以外から呼ばない）。`reclaimStale` は有限の `ttlMs`・`now` を必須とする（NaN は `invalid_ttl`）。`reclaim` の open 失敗は、DB なし（`missing`）とその他の失敗（`open_failed`）を区別する。

## 8. 下書き・履歴・キャッシュの参照規則（2B-0E・DR2-M04）

| 参照 | 規則 | 種別 |
|---|---|---|
| `drafts.docId = null` | `baseRevNo` も `null`（新規の下書き） | 有効な初期状態 |
| `drafts.docId = 文書` | 文書が存在し（削除済みでない）、`baseRevNo` は 1..`currentRevisionNo` の既存の版 | 実体が必須 |
| `endedDrafts` | 履歴。参照先の存在は要求しない（文書の完全削除後も残る） | 履歴 |
| `events.entityId` | 文書・承認の履歴イベント。対象が存在するか、完全削除の墓標がある | 履歴（墓標で説明可能なこと） |
| `opResults.result` の文書・承認 | 対象が存在するか、完全削除の墓標がある（`opresult_target_missing`） | 履歴（再送時は対象の存在を再確認） |
| `ghSnapshots` | 可搬バックアップの対象外。復元の成功時のみクリア、失敗・取消では変更しない | キャッシュ |

- イベント ID の名前空間: 承認・取消のイベント（= 承認 ID）は `ap_<opId>`、管理イベントは `ev_<opId>`（`evdel/<docId>`・`evrestore/<epoch>/<changeSeq>` は完全削除・復元の管理イベント）。接頭辞で名前空間が分かれ、同一の操作 ID は種別（kind）と指紋に結び付くため衝突しない。操作 ID は利用者の文字列で任意の区切り文字を含み得る。そのため検証は ID の文字列連結（`docId#revNo` など）ではなく **JSON の複合キー**（`JSON.stringify([a, b])`）で照合し、`ap_`/`ev_` の接頭辞の後ろは不透明な文字列として扱う（DR2-H02。正常に生成した承認履歴が `approval_orphan` で拒否された原因は連結キーの曖昧さ）。
- リースの `gen`: 安全性に必要なのは「トークンの一致と期限」で、`gen` は運用上の連番。実装は `meta.leaseGen`（解除・復元をまたぐ）から採番し、単調増加を試験する（EH06）。文書と実装の差は、本節の定義（連番は安全性の根拠にしない）で解消した。仕様変更を要する場合は家主に確認する。

## 9. 統合指示書（2B-0E 統合）による追補

- **世代の分離**: 物理名は世代ごとに一意で再利用しない（論理名→物理名は `adc-catalog`）。古い削除要求は後継に届かない。blocked は成功ではない。詳細は [`storage-contracts.md`](./storage-contracts.md) §3。
- **入力凍結**: 公開書き込み API は、最初の非同期境界の前に入力を `structuredClone`＋深い凍結で複製する（バイト列は `slice`）。呼び出し後の変更・非同期中の変更は保存内容に影響しない（EC02）。
- **容量契約**: レコード行（JSON エスケープ込み UTF-8）≤ 8MiB を保存時に強制。保存できたデータは同じ上限で復元できる（EC05/05b）。
- **予算**: 正の安全整数かつ 128MiB 以下のみ。測定経路は試験専用（EH05・PB1）。
- **採番の範囲**: 正整数系列は 0 を拒否、`changeSeq` は 0 可。`docSeq` が不正なバックアップは検証で拒否（EC04）。
- **参照・複合キー**: 区切り文字・日本語・絵文字を含む ID でも複合キーは単射（JSON 配列キー）。参照中の担当者・タスクは削除不可（EC03）。被参照版・承認済み文書の完全削除は拒否（上書きフラグなし、文書全体削除経由も拒否、同一トランザクション内で再確認）。

## 10. Phase 2B-0F による追補

- **容量（INV-11）**: 公開 API で保存に成功した状態の総量は `MAX_TOTAL_BYTES`（16MiB）以下で、既定の予算・総量上限のもとで出力・検証・隔離復元できる。データを増やす書き込みは同一トランザクション内の総量検査を通る。詳細は [`storage-capacity-contract.md`](./storage-capacity-contract.md)。
- **識別子（INV-12）**: `opId`・セッション ID・管理データの ID は UTF-8 で 256 バイト以下。墓標を含む文書ヘッダもレコード上限（8MiB）を超えない（超えるなら完全削除を拒否）。
- **予算（INV-13）**: 未指定は既定値、無制限の通常経路はない。旧版取り込み・互換出力も同じ規則。
- **退役名（INV-14）**: 回収で対応を外した論理名は退役の印を残し、`openDb` が通常 DB として作り直さない。作成できるのは正規の後継作成（`createIsolated`）のみ。
- **回収の世代固定（INV-15）**: `reclaimStale` は観測した物理名と現在の世代が一致するときだけ回収する。対応表だけが残った状態は、所有者トークンまたは期限切れの確認で、物理 DB が無いことを確かめたうえで対応を外す（公開済みデータには触れない）。

## 11. Phase 2B-0G 横断確認用の不変条件（INV-G01〜G10）
既存の INV-01〜INV-10 は置換しない。対応は `storage-api-invariant-matrix.md` 末尾。名前空間は `storage-namespace-contract.md`、世代と操作 ID は `storage-operation-generation-contract.md`、参照・保存値は `storage-value-and-reference-contract.md`、減量・復旧は `storage-recovery-contract.md`。

## 12. Phase 2B-0H による追補（INV-H01〜H08。詳細は [`storage-safety-boundary.md`](./storage-safety-boundary.md)）

- **INV-H01（名前確保の排他）**: 通常 open と隔離作成は、同じカタログの原子的な確保（`claimPlain` / `claim`）を物理 DB の作成前に通す。確保失敗は既存 DB を変更しない。確保だけで何も作らなかった場合は `unclaim`（退役・garbage を残さない）。
- **INV-H02（低水準の自己検査）**: `openPhysical` は確保済みの物理名のみ、`deleteDb` は garbage の物理名のみ。公開 API から再公開しない。
- **INV-H03（DB 固有の操作世代）**: 全操作入口は `g<epoch>.<dbId>.<識別>` 形式のみ受理し、DB 固有 ID・世代をトランザクション内で検査する。記録の有無・再接続・別 DB・同じ数値 epoch で迂回できない。INV-06 を強化する。
- **INV-H04（セッションの拘束）**: 下書きセッション ID は `s<epoch>.<dbId>.<識別>`。復元前・別 DB のセッションは書き込めない。現在の終了記録は復元で失わない。
- **INV-H05（保存値の同値性）**: 値は複製に対して検査（配列の追加プロパティ・孤立サロゲート・`-0`・安全整数超を含む）。復元入口・旧版取り込みにも同じ検査。header の `epoch` は 1 以上の安全整数。
- **INV-H06（独立した参照検査）**: 旧版取り込みは旧版パーサの結果を信頼せず、`verifySnapshot` を適用する。保存・取り込み・復元が同じ参照規則を共有する。
- **INV-H07（派生行を作らない復元）**: 復元は既存行を書き換えない。8MiB ちょうどの行が復元後に出力不能にならない。復元で追加する行は復元イベントのみで、総量を同一トランザクションで検査。
- **INV-H08（互換 ID）**: 既存の長い ID（旧版由来）は記録の存在を条件に編集可。新規 ID は 256 バイト以下のまま。互換扱いはレコード長・総量・予算・値・参照の検査を免除しない。
