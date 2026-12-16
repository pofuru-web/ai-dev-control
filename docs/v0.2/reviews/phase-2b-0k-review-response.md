# Phase 2B-0K 対応記録（Codex 2B-0JR の JR-01・JR-02・JR-03 への実装側の対応）

> 本書は実装側の対応記録であり、独立レビューではない。Codex の原票は `handoff/phase-2b0jr-independent-review.zip`（SHA-256 `b952aae7…5285`、未加工）に保全している。承認は `approvals/phase-2b-0k-approval-record.md`。

| 指摘 | 重大度 | 対応 | 状態 |
|---|---|---|---|
| JR-01 タグなし旧世代の操作結果を含む正規バックアップを新しい隔離 DB へ復元できない | High | 履歴の保存資格と実行資格を分離（`verifySnapshotInner`）。保存形式・既存行は不変。外部ファイルの世代を実行世代にしない。繰り返しの自己復元に頼らない | 実装側の技術的確認済み（KA01〜KA04）。独立確認は未了 |
| JR-02 旧 API で作った 479〜513 バイトの文書 ID が `id_too_long` で拒否される | Medium | 478 の上限を撤廃（案 1）。リンク ID＋34・`evdel/`＋6 の限定契約（構造一致のみ）。新規 256・通常内部 ID 512 は維持 | 実装側の技術的確認済み（KB01・KB02）。独立確認は未了。承認範囲外の残存事項あり（`storage-legacy-document-id-compatibility.md`） |
| JR-03 文書の古い記述 | Low | 現行の契約文書を更新（原票・旧報告・承認原文は不変）。下表 | 完了 |

## 1. JR-01 の原因と修正

- **原因**: `verifySnapshotInner` は、世代が現在より古い（`o.epoch < epoch`）か他 DB タグの操作結果だけ対象の存在検査を省いていた。タグなしの旧形式の操作結果は、現在の世代以上だと対象が必要になり、現地復元で文書集合を空にして対象を失うと、出力したファイルを世代 2 の新規隔離 DB へ復元できなかった（`final_state_invalid`）。旧世代 2・4・7 の履歴は自己復元を 1・3・6 回繰り返さないと救えなかった。
- **修正（1 か所）**: `lib/store.mjs` `verifySnapshotInner` の対象存在検査の省略条件に、「`g<世代>.<UUID>.…` の形式でない操作 ID」と「ヘッダーに `dbId` が無いファイルのタグつき ID」を追加。これらは `opLookup` の `idTagProblem` が常に拒否し、結果の読み取りに到達しないため、実行の安全に影響しない。形状・型・キー・fingerprint・結果の検査は変更なし。
- **維持**: 保存形式・既存行・`retired` の付与なし（行は大きくならない。HR-05 の再発なし）、外部ファイル世代を採用しない、現在の DB・現在の世代のタグつき操作結果の対象検査と `future_generation`、行 8MiB・総容量・原子性。
- **確認**: KA01（実在の旧 API 出力 世代 1・2・4・7）、KA02（56 組合せ＋不正 10 種）、KA03、KA04。修正前（a8a364b）で 6 件とも失敗することを確認（`tools/prototype/phase-2b0/results/pre-fix/2b0k-before-fix.json`）。

## 2. JR-02 の原因と修正

- **原因**: `MAX_LEGACY_DOC_ID_BYTES = 478` による文書 ID の上限検査（派生のリンク ID を 512 以内に収めるための暫定実装）。
- **修正**: 上限検査を撤廃。派生 ID の検査を `derivedIdLimit` に置き換え、構造が一致するリンク ID（＋34）・`evdel/`（＋6）だけ元の文書 ID に対する固定増分を許す。他の ID は 512 のまま。
- **残存**: 作成操作 ID が 512 を超える旧データ（文書 ID がおよそ 514 バイト以上）と、長い承認操作 ID に由来する承認 ID の超過は、未承認の例外が要るため従来どおり拒否し家主判断へ保留。

## 3. 既存試験の期待値変更（試験を弱めたのではなく、承認された契約の変更に合わせた）

| 試験 | 旧期待 | 新期待 | 理由・承認根拠 |
|---|---|---|---|
| JE01（`tests-2b0k.mjs`）対象を失ったタグなしの旧世代の操作結果（検証） | `integrity` | `ok` | JR-01 の契約変更（履歴の保存資格と実行資格の分離）。Phase 2B-0K §2 |
| JE01 同（高世代ヘッダーの現地・隔離復元） | `final_state_invalid`（両経路） | `ok`（復元後の通常利用も成立） | 同上 |
| JE01 現地復元の出力を新規隔離復元 | `final_state_invalid` | `ok` | 同上（JR-01 そのもの） |
| JD01（`tests-2b0k.mjs`）479 バイト文書 ID | `integrity`・現在の DB 不変 | `ok`（受理） | JR-02 案 1。§2 |
| IB01（`tests-2b0j.mjs`）479・512 バイト文書 ID | `integrity` | `accepted`（受理） | 同上 |
| HI01（`tests-2b0i.mjs`）文書 ID だけを 512 超にした合成ファイルの拒否理由 | 文書・イベント・操作結果のすべて `id_too_long` | イベント・操作結果は `id_too_long`、文書は `integrity`（拒否は維持。派生 ID が元の ID と整合しないため） | 同上 |

期待値の変更は上記 4 試験のみ。いずれも変更箇所に【2B-0K で期待値を変更】と理由を記載。追加の試験は `tests-2b0l.mjs`（KA01〜KA04・KB01・KB02）。IR-H01・IR-H02（JA01・JB01・JB02）・JC01・JC02 は無変更で通過。

## 4. JR-03（文書の古い記述）の対応

| 古い記述 | 対応 |
|---|---|
| 原文未取得の記録 | 2B-0J の逐語原本（`phase-2b0j-instructions-verbatim.md`）を使用。未取得の原本（I-G09・I-G10・S-01〜03）は推定せず、技術確認を別記（`phase-2b0k-evaluation-delta.md`） |
| 試験の登録数 | 現行の登録数は `phase-2b0k-results.md` のカウント行 |
| 260・478 の旧基準 | `storage-id-contract.md`・`storage-legacy-document-id-compatibility.md` に 2B-0K 更新を追記（478 は撤廃） |
| docSeq の承認状態 | `storage-counter-key-contract-proposal.md` を正式承認へ更新 |
| JR-01・JR-02 の旧評価 | `phase-2b0k-evaluation-delta.md` |

過去の原本・旧報告・承認原文は編集していない。

## 5. 実装側の内部確認（独立レビューではない）
- A（JR-01）: 省略条件の追加は `opLookup` が常に拒否する ID に限る。形状検査・現在世代のタグつき ID の対象検査・`future_generation`・行サイズ・容量・原子性は不変。KA02 が全組合せと不正入力で確認。指摘なし。
- B（JR-02）: `derivedIdLimit` は構造一致のみ。非構造のリンク・イベント・承認・下書き・操作結果 ID は 512 のまま（KB02）。書き込み側（`reviseDoc`・`createDoc`・`deleteDocFull`）に派生 ID 長の検査はなく、行サイズと総容量で有界。指摘: 承認範囲外の残存事項 2 件（保留）。
- C（試験・証跡・Git・承認範囲）: 期待値変更 4 試験を明示、既存試験の削除・無効化なし、`backup.mjs`・`src/`・依存関係は無変更、main・2B-0J ブランチは無変更。指摘なし。

## 6. 限定追加作業（L-01〜L-10。追加承認 `approvals/phase-2b-0k-additional-approval-record.md`）

- **対象・基点**: 追加作業開始 `d5dcac37…`、修正前比較基点 `9d62b80f…`。変更したソースは `lib/store.mjs` のみ（`legacyOpIndex` の追加と `derivedIdLimit` の拡張）。`backup.mjs`・`src/`・保存形式は不変。
- **調査（L-02・L-03）**: `storage-legacy-id-generation-survey.md`。実測で現行が拒否する旧 ID は、承認された 3 種（操作結果・`ev_`・`ap_`）と、**未承認の 1 種（下書き・終了記録のセッション ID）**だった。後者は実装せず、家主判断へ回した。
- **実装（L-04）**: 操作結果は旧形式（世代つきでない）に限り、作成は結果 docId＝`doc_`＋X、承認系は結果 approvalId＝`ap_`＋X のときに行単独で受理（現地復元が履歴行を保持する一方でイベントを置換するため、対応イベントを要求すると文書集合を空へ置換した後の独立復旧が壊れることを試験 KC01 で確認したうえでの設計）。`ev_`・`ap_` は操作結果と kind・createdSeq・対象が相互一致するときだけ X＋3 まで。
- **期待値の変更**（追加）: KB01（`tests-2b0l.mjs`）607・2000 バイトの文書 ID: 旧期待＝拒否 → 新期待＝受理（追加承認）。他の既存試験の期待値は変更なし。
- **JR-01 の安全性（L-05）**: KC03。不正タグ・dbId 無し・自 DB を名乗る現在／未来世代・偽造形状を確認。**実装の変更は不要**（修正前の基点でも通過する回帰確認）。
- **新規試験**: KC01（旧世代出力の往復・独立復旧）、KC02（構造不一致の拒否 15 種・新規 256）、KC03（JR-01 安全性）、KC04（容量・8MiB）。修正前の失敗: `results/pre-fix/2b0k-add-before-fix.json`（KB01・KC01・KC02・KC04 が fail。KC03 は回帰確認のため pass）。
- **既存の失敗証跡・Codex 原票**は保全し上書きしていない（最終品質の出力名は `*-2b0k-add.json`）。

## 7. 最終残件対応（旧セッション ID の限定互換。承認 `approvals/phase-2b-0k-session-id-approval-record.md`）
- 変更: `derivedIdLimit`（drafts／endedDrafts の形式外 ID は有界で許容）、`endDraft`（513 バイト以上の早期拒否を世代つき形式に限定）。書き込み資格・保存形式・容量は不変。
- 期待値の変更: KB02 `draft_id`（形式外 `legacy-`+600）: 拒否 → 受理（承認根拠: 案 A）。拒否の意図は世代つき形式に一致する 513 バイト以上の拒否に置換して維持。他の試験は変更・削除・無効化なし。
- 試験 KD01〜KD04 と修正前比較（`results/pre-fix/2b0k-sid-before-fix.json`。基点 `378f1b9`、4 件とも fail）。
- 実装側の内部確認（A: 受理条件の過不足、B: 復活・原子性、C: 容量・処理予算）。独立レビューではない。内部レビュー B の観点: 終了前バックアップの現地復元は拒否（KD03）。
