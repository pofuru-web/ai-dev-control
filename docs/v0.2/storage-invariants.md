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
4. 予算の既定値は 128MiB（呼び出し側が `budgetBytes` を明示しない限り適用）。無制限は `Infinity` の明示が必要。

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
- 操作 ID: 同一入力・同一種別の再送は、**世代（epoch）や公開状態を問わず**記録済み結果を返す（書き込みなし。`replayed:true`）。照合は guard より前に行うため、復元後・文書削除後でも古い記録が返る。これは「世代に結び付く」ものではなく、2B-0D は現行仕様の挙動として試験している（GT2f・DM04）。異なる入力・種別は `op_conflict`、旧世代からの新規書き込みは `stale_epoch`。**仕様判断が必要**: 旧世代・削除後の再送を `stale_epoch` 等にするか（選択肢 A: 記録の世代を比較して拒否／B: 現行維持し結果に記録世代を付ける）。影響: A は復元後の再送が使えなくなる、B は呼び出し側が記録世代を見る必要がある。家主の判断待ち。
- 破壊操作（完全削除）は確認番号 {epoch, changeSeq, draftSeq} を必須とし、確認後に保存・下書き更新があれば `changed_since_confirmation`。
