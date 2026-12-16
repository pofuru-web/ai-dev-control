# 復元時の生成・統合・保持行一覧と最終保存状態の検査（J-02・§30）

対象: `tools/prototype/phase-2b0/lib/backup.mjs` の `applyRestore`（現地復元）と `restoreIntoFresh`（隔離復元）。コミットされる最終保存状態に対して、どの行がどこで検査されるかを対応付ける。Phase 2B-0J で `finalStateProblem` を追加した（IR-H01・IR-H02）。

## 1. 現地復元（applyRestore）の行の出どころ

| 区分 | 対象ストア・行 | 生成・統合の処理 | 検査（時点） | 行容量 | 総容量 | 参照・整合 | 拒否時 | 試験 |
|---|---|---|---|---|---|---|---|---|
| 入力から直接保存 | 可搬 14 ストア全行（`projects` `agents` `tasks` `workSessions` `counters` `documents` `revisions` `links` `approvals` `templates` `drafts` `endedDrafts` `events` `opResults`） | `clear` → `put` | 入力の検証（`validateBackup`: 形状・ID・参照・履歴。トランザクション前）＋最終保存状態の検査（トランザクション内） | 入力検証＋最終検査 | 最終検査後の `portableBytes` | `verifySnapshot` | 全体を巻き戻す | 既存 H*/G* 全般・JA01 |
| 現在から保持 | `endedDrafts`（現在の全行） | 再 `put`（同一内容） | 最終検査（`draft_session_ended` 判定を含む） | 同上 | 同上 | 下書きと終了記録の併存は下書きが履歴の場合のみ | `ended_session_conflict` で全体拒否 | JA01・IC01・HD01 |
| 現在から保持 | `opResults`（バックアップに同じ操作 ID が無い行） | 再 `put`（行は変更しない） | 最終検査（形状・世代の判定） | 同上 | 同上 | 履歴は対象の存在を要求しない | 全体拒否 | IC02・GE02 |
| 統合 | `counters`（キーごとに max(現在値, ファイル値, 最大 docNo+1)） | 値が変わる行だけ `put`（ファイルの行の他のプロパティは保持） | **最終検査で実際の行長を判定**（統合で桁が増えても 8MiB を超えない） | `lineTooLarge`（出力と同じ関数・同じ JSON 形） | 同上 | `counter_behind`・`counter_invalid` | `record_too_large` | **JB01・JB02**・PB6 |
| 新規生成 | `events` の復元イベント `evrestore/<epoch>/<changeSeq>[/<n>]` | 衝突は番号の付け替え（n≤64。尽きたら `event_id_unavailable`） | 最終検査（ID 長 512 以内） | 同上 | 同上 | — | 全体拒否 | IB02・IJ03 |
| 世代更新 | `meta/state`（`epoch+1`・`managedRevision+1`・`changeSeq`・`draftSeq`・`lease`・`restore`） | `planSeqs`（枯渇なら `sequence_exhausted`）・`advance` | トランザクション内（リース・確認番号・世代） | — | — | 世代は header.epoch を採用しない | 全体拒否 | ID01・IJ02 |
| 無効化 | `ghSnapshots`（旧 GitHub キャッシュ） | `clear` | — | — | 対象外（可搬ストア外） | — | 同上 | HC01 |
| 無変更 | 上記以外のメタ（`dbId` 等） | — | — | — | — | 現地復元は dbId を維持（IJ02） | — | IJ02 |

最終保存状態の検査（`finalStateProblem`）は、上の全行を**同じトランザクション内で読み直して**、①全行の出力行長 ②`verifySnapshot`（新しい世代・この DB の識別子を基準）を適用する。検査とコミットの間に他の書き込みは入らない（IndexedDB の同一トランザクション。検査後の書き込みは `ghSnapshots` の消去だけで、可搬ストアには触れない）。入力ファイルの検証通過は、最終保存状態の安全性の証明とみなさない。

## 2. 隔離復元（restoreIntoFresh）

| 区分 | 行 | 処理 | 検査 | 試験 |
|---|---|---|---|---|
| 入力から直接保存 | 可搬 14 ストア全行 | `put`（統合・保持・生成なし） | 入力の検証＋書き込み後の**読み戻しのダイジェスト一致**（入力と最終保存状態が同一であることの証明） | B3・GT2c・IG01・JA01 の往復 |
| 世代・識別子 | `meta/state`（新しい `dbId`・世代 2） | 新規領域の初期値＋1 | 公開前に所有者トークン・lifecycle を確認 | IJ02 |

隔離復元は統合を行わないため、最終保存状態＝検証済みの入力である（行長・参照・履歴は入力検証で成立している）。新しい dbId では、バックアップ内のすべての ID が別 DB 由来（履歴）になるため、現地復元で問題になる下書きと終了記録の矛盾は、入力ファイル自身が矛盾していない限り生じない（矛盾していれば入力検証で拒否）。

## 3. 同種の検査漏れの確認（IR-H02 と同種）
- 通常書き込みの採番行: `createDoc` の採番行の書き込みが行長を検査しなかった（`os` 経由）。`osz` に変更（JC01: `'docSeq:'+ID` の行が 8MiB を超える ID で作成を拒否）。
- その他の派生行（`links`・`events`・`approvals`）は従来から `osz`。`opResults` の再 `put` は行を変更しない。
- 残る確認: 実ブラウザでの 14MiB 規模の処理時間（`performance-2b0j.json`）。

## 追加完了作業（AC-05）での追補: 隔離復元の最終保存状態の検査

- **発見**: `restoreIntoFresh`（隔離復元）には最終保存状態の検査が無かった。受理時の検証は `header.epoch` を基準とするが、公開後の DB は `epoch=2`・新しい dbId で検証される。対象を失ったタグなしの旧世代の操作結果（`o.epoch < header.epoch` かつ `o.epoch >= 2`）を含むバックアップは、隔離復元が成功を返した後に `verifyAll` が `opresult_target_missing` となり、出力した結果の検証も失敗した（IR-H01/H02 と同種。隔離経路の穴）。
- **修正**: 読み戻した全ポータブルストアに、公開前に `verifySnapshot(…, { epoch: 2, dbId: <公開する dbId> })` を適用し、違反は `final_state_invalid`（終了記録の衝突は `ended_session_conflict`）で全体拒否。隔離 DB は回収され、現在のどの DB も変わらない。安全性検査を弱めておらず、追加のみ。
- **分類結果（JE01）**: タグなし下書き・対象のある／履歴の操作結果・retired 印・他 DB タグの操作結果は、現地・隔離の両方で受理され、検証・出力・往復が成立。拒否されるのは「復元先の世代では履歴と扱えない、対象を失ったタグなしの旧世代の操作結果」のみ（現地・隔離とも）。同じ入力は十分に進んだ世代（新世代 ≥ 7）の DB への現地復元では受理される（一律拒否ではない）。
- **既知の残件（B 類）**: その DB の出力を新しい隔離 DB（世代 2）へ復元すると同じ理由で拒否される。世代を外部ファイルから採用する（世代の契約に反する）か、行へ印を付ける（行の書換え・行長増加。HR-05）以外に解消できないため、家主判断事項として整理（`phase-2b0j-completion-results.md`）。


## Phase 2B-0K 更新

| 不変条件 | 内容 | 試験 |
|---|---|---|
| IV-K01 | 旧世代・タグなし・他 DB タグの操作結果は、対象を失っていても保存資格（形状・型・キー・fingerprint・結果）だけで受理され、現地・隔離の両復元・出力・再検証・再隔離復元が成立する（実行資格は与えない） | KA01・KA02 |
| IV-K02 | 履歴行は復元で書き換えない（行の同一性）。不正な形状は検証・両復元で拒否し、現在の DB は不変 | KA02・KA04 |
| IV-K03 | 履歴は再送・再実行できない（`invalid_op_id`／`foreign_operation`／`stale_operation`）。照会は読み取り専用。現行世代の操作は冪等 | KA03 |
| IV-K04 | 既存の文書 ID（479〜513 バイトを含む）は保全され、派生 ID（リンク＋34・`evdel/`＋6）は限定契約で受理。構造が一致しない 513 バイト以上の ID は拒否。新規は 256 | KB01・KB02 |
