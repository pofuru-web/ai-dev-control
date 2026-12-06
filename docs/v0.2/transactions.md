# v0.2 ストア・インデックス・操作別トランザクション一覧（Phase 2A-3）

状態: **提案（家主の承認待ち。保存方式 D-01 は未承認。本書の「確定」「規則」は提案の記述）**。対象指摘: F-01、F-02、F-04、F-10、F-11、F-13、R-04、R-05。製品コードは未実装。
IndexedDB は**外部キー制約を持たない**。参照整合性の検査は、**関連する書き込みと同じトランザクション内**で行う。

## 1. ストア構成（提案）
| ストア | keyPath | インデックス | 内容 |
|---|---|---|---|
| `meta` | `key` | — | 単一行のキー群（2 章）: `epoch`, `managedRevision`, `changeSeq`, `draftSeq`, `schemaVersion`, `writable`, `migration`, `lease`, `restore` |
| `projects` `agents` `tasks` `workSessions` | `id` | `projects`: —／`tasks`: `byProject`／`workSessions`: `byTask` `byProject`／`agents`: — | v0.1 の形を維持し、参照を保つため管理レコードに `archivedAt` を追加 |
| `counters` | `key` | — | **採番の高水位**: `docSeq:<projectId>`。`Project` からは分離（古い `Project` の編集で巻き戻らない） |
| `documents` | `id` | `byProjectNo`（[projectId, docNo]、unique）, `byTask`, `byProjectType`, `byUpdated` | 本文を持たない文書ヘッダー（`DevDocument`） |
| `revisions` | `[docId, revNo]` | `byDocCreated`, `byCreatedSeq`（unique） | 改訂版（本文・ハッシュ・Git 情報・`createdSeq`・`opId`）。**追加のみ** |
| `links` | `id` | `byTarget`（[targetDocId, targetRevNo]）, `bySource`（[docId, revNo]） | 改訂版に属する版固定リンク。**改訂版と同じトランザクションで作成**し、追加のみ |
| `approvals` | `id` | `byDocRev`（[docId, revNo]）, `byCreatedSeq` | 承認・取り消しイベント。追加のみ |
| `templates` | `id` | — | 利用者テンプレート（版つき） |
| `drafts` | `id`（編集セッション ID） | `byDoc` | 下書き（5 章） |
| `draftSessions` | `id` | — | 編集セッションの終了記録。環境固有、世代変更時に回収 |
| `ghSnapshots` | `projectId` | — | v0.1 のスナップショット（取り込み済みの置き換え。キャッシュ） |
| `events` | `id` | `byCreatedSeq` | **監査記録**（5 章）。本文を含まない |
| `operationReceipts` | `opId` | — | 確定した操作、入力指紋、確定結果。可搬 |
| `legacyArchive` | `id` | — | 移行時に退避した旧データの生の文字列（`migration-state-machine.md`） |

## 2. 変更番号・世代・採番（`meta`）
| キー | 役割 | 加算する時 | 検査する時 |
|---|---|---|---|
| `epoch`（世代番号） | **大きな状態の切り替え**を、古いタブから守る（F-01） | 移行の完了、復元、復帰、書き込み停止・再開、スキーマ移行 | **ユーザー操作の書き込みトランザクション**が、操作の受付時に固定した `epoch` と一致を確認。不一致なら拒否し「再読み込み」を促す（正しさの根拠。BroadcastChannel は通知の補助） |
| `managedRevision` | v0.1 の管理データ（プロジェクト・担当者・タスク・作業時間）の**全体の楽観的排他**（F-02。v0.1 の `LocalData.revision` に対応） | 管理データを書き込むトランザクションごとに +1 | 管理データを書くトランザクションが、タブの `managedRevision` と一致を確認（不一致なら拒否 = 古いタブの上書き防止）。文書の保存では検査しない |
| `changeSeq`（DB 全体の変更番号） | **ユーザーデータを変える**書き込みの通し番号（R-01: 復元の直前変更の検出。F-10: 作成順の連番） | **ユーザーデータのストア**（`projects` `agents` `tasks` `workSessions` `counters` `documents` `revisions` `links` `approvals` `templates` `events` `operationReceipts` `legacyArchive`）を書くトランザクションで +1（同じトランザクション内で、`createdSeq` として新規行に刻む）。**加算しない**: `drafts`、`ghSnapshots`（キャッシュ）、`meta` の `lease`/`restore`/`writable`（状態管理） | 通常の保存では検査しない。復元・移行・完全削除・書き出しの整合確認のように「確認した時点から変わっていないこと」が必要な操作だけ検査 |
| `draftSeq`（下書きの変更番号） | 下書きの変更の通し番号。**復元が下書きを黙って消さないため**（S-01） | `drafts` を書くトランザクションで +1 | 復元・移行が `drafts` を置き換える場合に、確認時の値と一致を検査（`backup-spec.md` 4 章）。通常の保存では検査しない |
| `writable` / `migration` / `lease` / `restore` | 移行・復元の状態と、長時間処理の排他（リース） | 状態遷移ごと | 通常保存・下書き・キャッシュが `writable` と有効な復元フラグを検査。制御操作は下記の専用条件 |

- `epoch` の検査と `managedRevision` の検査は**別物**: 前者は「世代が変わった後の古いタブ」、後者は「同じ世代での管理データの競合」。
- 文書の改訂版は**文書単位**の楽観的排他（`expectedLatestRevNo`）。文書の保存が互いに衝突しないようにするため、`managedRevision` は使わない。

## 3. 共通の流れと制約
1. **開始前**（トランザクションの外）: 入力の検証、ハッシュ（`crypto.subtle`）の計算、`opId`（UUID）の生成、下書きの退避。ここで**非同期処理を終える**。
2. **トランザクション**（`readwrite`、対象ストアだけを列挙）: `meta` を読む → `writable`・`epoch` を検査 → 対象の検査（4 章の各行）→ 書き込み → 操作表に応じて変更番号を更新。**中では IndexedDB のリクエスト以外を `await` しない**（`crypto.subtle`、`fetch`、`setTimeout`、他のストレージの待機をはさむと自動コミットされて `TransactionInactiveError`）。長い一覧の走査は、同じトランザクション内でカーソルまたは `getAll` のイベント連鎖で行う。
3. **コミット成功の判定**: **`tx.oncomplete` が呼ばれて初めて「保存済み」**とする（個々のリクエストの `onsuccess` は成功ではない）。UI の「保存しました」・下書きの破棄・画面の更新は `oncomplete` の後。
4. **abort の処理**: 検査の不一致は自前で `tx.abort()`（理由コードを返す）。`onabort` / `onerror` では、`tx.error.name` で分類: `QuotaExceededError`（容量不足）、`ConstraintError`（一意制約違反＝競合）、`AbortError`、`TransactionInactiveError`（実装の不具合）、`VersionError`/`InvalidStateError`（接続が閉じられた＝再読み込み）。**失敗したトランザクションは何も書かない**ので、旧データの読み戻し・書き戻しはしない（v0.1 の `restoreAfterBadWrite` に相当する処理は不要）。
5. **結果不明（コミット中のタブ終了など）**: 永続的なユーザーコマンドは生成した `opId` と入力指紋を再試行用の下書き等に保持する。再試行では同一 ID を使い、変更と同じトランザクションで `operationReceipts` に確定結果を追加する。既存 ID が同じ指紋なら記録済み結果を返す。異なる指紋を拒否する。復元・世代切替後には古い操作を再送せず、保存済みの結果を確認する。自動退避・キャッシュ・リース更新は専用のキーと比較条件で冪等化する。
6. **初期読み込み中**: 画面は `loading` 状態で、**書き込み操作をすべて無効化**する。DB を開く → `meta` の読み取り → `schemaVersion`・`writable`・`migration` の確認 → 全体の読み込み、のすべてが終わるまで入力を受け付けない（エディタだけは、読み込み前でも貼り付けを受けて下書きに保持する）。DB を開けない場合は、読み取り専用の失敗画面（旧データは無傷）。
7. **`versionchange` / `blocked`**: 他のタブが新しいスキーマで開こうとしたら、このタブは接続を閉じて「再読み込み」を促す。自分が更新するときに他のタブが閉じない場合は `blocked` を表示して待つ（強制しない）。
8. **保存失敗時の入力保持**: エディタの内容は**常に画面に残し**、同時に下書きに退避（4 章）。保存の失敗・競合・容量不足で、内容を消さない。

## 4. 操作別トランザクション一覧
注: 全操作に `meta`、O の操作に `operationReceipts` を含める。「書くストア」列に加え、**検査のために読むストアもトランザクションのスコープに含める**（例: 文書の作成では `projects`・`tasks`・`agents`、削除では `documents`・`links`）。`events`・`approvals` の `byCreatedSeq` は**非 unique**（同じトランザクションで複数の行を同じ `createdSeq` で書けるように。`revisions.byCreatedSeq` も 1 トランザクション 1 版のため unique を維持するが、`links` は含めない）。
略記: E = `epoch` 検査、W = `writable` 検査、M = `managedRevision` 検査（+1）、S = `changeSeq` +1（**ユーザーデータのストアを書く操作**。下書き・GitHub キャッシュ・リース／復元中の状態は S の対象外。2 章）、D = `draftSeq` +1、O = `opId` の重複確認。

| 操作 | 書くストア（readwrite） | 検査（同じトランザクション内） | 失敗時 |
|---|---|---|---|
| 文書の新規作成（Rev 1） | `documents`, `revisions`, `links`, `counters`, `events`, `drafts`, `draftSessions` | E W S O。下書きを変更した場合 D。プロジェクト・タスク・担当者の存在と一致（R1・R2）。`counters.docSeq:<projectId>` の現在値を `docNo` に割り当て、その +1 を保存（一意制約 `byProjectNo` で重複を二重に防ぐ）。リンクの対象の存在・種別の組み合わせ・R6（対象の `createdSeq` < 新しい版の `createdSeq`） | 全体を中止。入力・下書きを保持 |
| 改訂版の保存（Rev N+1） | `documents`, `revisions`, `links`, `events`, `drafts`, `draftSessions` | E W S O。下書きを変更した場合 D。`expectedLatestRevNo === documents.currentRevisionNo`（不一致なら「新しい版が既にあります」。入力は保持し、差分を見て保存し直す）。`revNo = current + 1`。**事前に計算済みのハッシュ**と本文の整合（長さ・`hashVersion`）。版の正準入力全体、管理参照、リンク両端と順序を同じトランザクションで検査。基にした版のリンクを編集の初期値にする | 同上 |
| 承認（approve） | `approvals`, `events` | E W S O。対象の改訂版が存在し、**`contentHash` が保存値と一致**（再計算は事前）。有効な承認が既に無い。文書が墓標・アーカイブでない | 同上。「すでに承認済み／版が変わった」を表示 |
| 承認の取り消し（revoke） | `approvals`, `events` | E W S O。`revokesApprovalId` が同じ改訂版の未取り消しの approve | 同上 |
| 文書のメタ情報（タイトルの複製・機密フラグ・アーカイブ） | `documents`, `events` | E W S O。`documents.version` の一致。**改訂版は変更しない**（タイトルの複製は現行版から再導出） | 同上 |
| プロジェクト・タスク・担当者・作業時間の追加・編集 | 対応ストア, `events` | E W **M** S O。全履歴版・墓標・作業時間からの参照を検査。既存の版と矛盾するタスク所属変更を拒否 | 全体を中止。画面は最新を読み直して再入力 |
| 担当者の削除 | `agents`（アーカイブ化）, `events` | E W M S O。作業時間または文書から参照されている場合は削除せず `archivedAt` | 同上 |
| プロジェクト・タスクの削除 | 対応ストア, `events` | E W M S O。**文書から参照されている場合は拒否**（アーカイブを案内）。作業時間・タスクの参照も維持 | 同上 |
| 文書の完全削除（例外操作） | `documents`（墓標に）, `revisions`, `links`（起点側）, `approvals`（検査のみ）, `drafts`, `draftSessions`, `events` | E W S D O + **確認時の `changeSeq/draftSeq` が現在と一致**（確認から変更されたら中止）。承認済み・被参照の文書は既定で拒否。本文・改訂版・起点のリンクを削除し、墓標（`docNo`、種別、版ごとのハッシュ情報と作成連番）と承認イベントと `events` を残す。`counters` は戻さない（高水位） | 全体を中止 |
| 下書きの保存・破棄 | `drafts`, `draftSessions` | E W。停止中・復元フラグ有効中は永続化せず画面で保持。**D**（`draftSeq` +1）。S は加算しない | 失敗しても画面の内容は保持（メモリ）。警告を表示 |
| テンプレートの追加・変更・削除 | `templates`, `events` | E W S O。**既存の文書は変更しない**（文書は作成時の内容を持つ。`templateRef` は由来の記録のみ） | 全体を中止 |
| GitHub 同期の取り込み | `ghSnapshots`（読むだけ: `projects`） | E W。プロジェクトの存在とリポジトリの一致（v0.1 の遅延結果の破棄規則を維持）。S は加算しない（キャッシュ） | 破棄 |
| 移行のコピー（S4） | 対象管理ストア, `legacyArchive`, `meta` | `migration-state-machine.md` | 何も書かれない |
| 復元（確認後の置き換え） | 可搬ストア、`ghSnapshots`、`draftSessions`、制御用の `meta` キー。移行情報と `legacyArchive` を保持 | `backup-spec.md` | 何も書かれない |
| 整合性検査 | なし（読み取り専用） | 警告のみ。自動修正・自動削除はしない | — |

### 4.1 リース・復元フラグ（N-04）

- 全長時間操作は共通の `adc-exclusive` を使う。Web Locks の有無にかかわらず、IDB の `meta` に `lease={owner,token,expiresAt}` を保存する。取得は既存の期限をトランザクションで検査してから行い、新しい一意トークンを発行する。初期値は30秒、更新は10秒ごと。失効済みリースの延長は拒否。
- 復元所有者が `restore={owner,token,startedAt}` を設定する。変更番号には含めない。書き込みコミットの前段で、同じ readwrite トランザクション内の `meta` から、両レコードの所有者・トークン一致と期限内を検査する。長い処理をトランザクション中に待たず、必要な検査・書き込みを IDB リクエストの連鎖で行う。
- フラグが有効な間は通常保存・下書き・キャッシュを拒否する。入力はメモリに保持し、古いキャッシュ結果は破棄する。設定前にコミットしたデータや下書きは変更番号の差で復元を止める。凍結中も永続化を許可しない。
- 復元が abort した場合は別のトランザクションで自分のフラグ・リースだけを解除する。成功時はデータ変更と一緒にフラグを解除する。タブ終了・更新失敗時は起動時または次の操作で、失効済みであることを同じトランザクションで検査して回収する。後継の所有者・トークンが異なれば古い所有者の解除は何もしない。古い操作の続行を拒否し、復元の退避・確認からやり直す。

## 5. 下書き（R-04）と監査記録（F-11）
### 5.1 下書き
- キーは**編集セッション ID**（エディタを開くたびに UUID）。同じ文書を 2 つのタブで開いても別の下書きになり、互いを上書きしない。
- 内容: `{ id, docId?, baseRevNo, title, body, links, updatedAt, editorTabId }`。`baseRevNo` は「編集を始めた版」。保存コマンド受付時にセッション内の世代を固定し、デバウンスを取り消す。版のコミットと同じトランザクションで対象下書きを消し、セッション世代を終了として記録する。遅延した書き込みは同じトランザクション内で終了世代を確認し拒否する。再編集は新しいセッション ID を使う。終了記録は旧コールバックが残らない世代切替まで `draftSessions` に保持する。新世代で取り込んだ下書きの再開には新しいセッション ID を割り当てる。
- 自動退避: 入力から約 1 秒後（デバウンス）に `drafts` へ書く。書けない場合（容量不足など）は画面の内容を保持して警告。
- 競合（保存時に `current != baseRevNo`）: 下書きを**削除せず**、「新しい版 N があります。差分を確認して新しい版として保存／下書きのまま残す」を提示。
- 孤立した下書き（タブを閉じて残ったもの）: 起動時に「未保存の下書き（日時・文書名）」として一覧し、復元・破棄を選ばせる（自動で本文を改訂版にしない）。件数・サイズの上限あり（超えたら古いものから確認を求める。無断で消さない）。
- **機密**: 下書きは元の文書の機密フラグを引き継ぐ。完全バックアップ（復旧用）には含め、機密除外の書き出し・引き継ぎ書には含めない（`backup-spec.md`）。

### 5.2 採番の高水位と監査記録（F-11）
- `counters.docSeq:<projectId>` は**減らさない**（削除・復元でも）。開始値は 1、意味は「次に割り当てる番号」。復元後は `max(現在値, ファイルの次値, 取り込む墓標を含む最大 docNo + 1)`。復元でプロジェクトが消えても現環境のカウンタは ID ごとに保持する。採番と版の作成は同じトランザクション。別プロファイルではファイル時点の高水位が起点となる。
- `events`: `{ id, createdSeq, createdAt, kind, entityType, entityId, summary }`。`kind` は `doc.create` `doc.revise` `doc.approve` `doc.revoke` `doc.archive` `doc.delete` `entity.delete` `migration.*` `restore.*` など。**本文を含めない**。タイトルは記録しない（`summary` に ID・番号・種別・版数のみ）。**完全バックアップに含める**。復元すると、復元後の `events` は「バックアップ時点の記録 + 復元の記録」になる（復元前の記録は復元で上書きされるため、復元直前の完全バックアップの取得を必須にしている）。

## 6. 参照整合性の規則（R1〜R10 の提案）
`document-data-model.md` 4.2 を正とする。2A-3 での変更: R3 は墓標を除外、R6 は時計でなく `createdSeq`、R7 は `revokesApprovalId` の参照関係で判定、`links` は改訂版と同時作成（追加のみ）、文書単位の循環は禁止しない。循環探索（履歴画面・引き継ぎ書の依存の辿り）は、**訪問済み集合と深さ・件数の上限**を持つ（文書単位では修正ループで循環し得るため）。

## 7. 非同期化の影響（F-04・13 章の整理は `existing-test-migration.md`）
`AppState.run()` の 12 呼び出しはすべて同期（localStorage）→ 非同期（IndexedDB）に変わる。同期の `run()` を前提にした箇所の影響（連続操作の順序保証、`await` 前の状態参照、二重クリックの重複実行）の整理は `existing-test-migration.md` 3 章。リポジトリ層は**書き込みキュー**（タブ内で 1 件ずつ直列実行）を持ち、タブ内の操作順を保つ。

すべての採番・世代・変更番号を安全な整数に制限する。次値を保持できない更新は書き込み前に拒否する。復元ではローカル・ファイルの最大値に対して必要な加算の余裕を `clear` 前に検査し、過去の番号を再利用しない。

## 追補（Q-05, Phase 2B-0a）: 下書きの終了・遅延自動保存・操作結果の確認・入力検査
- **文書の完全削除は、その文書に属する下書きセッションを同じトランザクションで終了させる**。終了したセッション ID は `endedDrafts` に残し、**遅延して届いた自動保存は `session_ended` で拒否**する（削除後の下書き復活の防止）。試作 `M1`: 削除後の自動保存（文書 ID あり・なし）が拒否され、下書きは 0 件。
- **操作結果の確認**: すべての書き込み操作は `opId` を持ち、結果を `opResults` に同じトランザクションで保存する。応答を失った場合は `opId` で結果を確認でき、同じ `opId` の再実行は二重作成せず `replayed` を返す（`S2`、`M1`）。コミット成功の判断は `tx.oncomplete` のみ。
- **入力検査**: 疎な配列、未知のキー、孤立サロゲート、不正な列挙値、Map・Date・シンボルなどは**書き込みの前**（トランザクションの外、ハッシュ計算の段階）で拒否し、全ストアは不変（`S2`）。
