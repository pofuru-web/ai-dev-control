# Phase 2B-0K 結果（旧履歴復旧・既存 ID 互換性の限定収束修正）

> 実装担当による技術的確認。独立確認ではない（独立確認は Codex 2B-0KR。依頼書のみ作成）。正式採用・技術試作終了・Phase 2B-1 は決めていない。

## 1. 結論
- JR-01（High）・JR-02（Medium）は、実装側の技術的確認として**修正済み**。独立確認が済むまで「解消」とは書かない（解消候補）。
- 変更したソースは `tools/prototype/phase-2b0/lib/store.mjs` の 1 ファイルのみ（`backup.mjs`・保存形式・既存行・製品コード `src/` は無変更）。
- 全件ランナー（追加作業後）: 登録 159（既存 149＋2B-0K 6＋追加作業 4）／pass 153／fail 0／unverified 0／not_run 0／not_applicable 6。
<!--counts:pass=157 fail=0 unverified=0 not_run=0 not_applicable=6 total=163-->
- PBT 追加シード（3001〜3040・5001〜5050・6001〜6040）各 6/6、回帰シード（1008・1011・1012）6/6。製品回帰: Vitest 240＋Playwright 51＋純ロジック 12＝303 pass。eslint 0／tsc 0／build 0／`git diff --check` 0。すべて最終ソース（ソースハッシュ `0a68a05f…69ce`、測定時 HEAD `173cd4e`）で実行。以降は文書・証跡のみの変更。

## 2. K-01〜K-07
| 項目 | 状態 |
|---|---|
| K-01 Codex 原票・指示書・承認の保全 | 完了（原票 ZIP は無加工、SHA-256 一致、秘密情報なし） |
| K-02 JR-01 | 完了（修正前の再現 → 修正 → 修正後 pass） |
| K-03 JR-02 | 完了（承認範囲内。範囲外は保留として明記） |
| K-04 docSeq 正式反映 | 完了（`storage-counter-key-contract-proposal.md`） |
| K-05 回帰・最終品質 | 完了 |
| K-06 評価差分 | 完了（`phase-2b0k-evaluation-delta.md`） |
| K-07 成果物・ZIP・依頼書 | 完了（`handoff/phase-2b0k-handoff.zip`、`codex-review-request-2b-0kr.md`） |

## 3. 修正前後の比較
| 試験 | 修正前（a8a364b） | 修正後 |
|---|---|---|
| KA01 旧世代 1・2・4・7 の独立復旧（実在の旧 API 出力） | fail（`final_state_invalid`） | pass |
| KA02 履歴の保存資格の全組合せ（56＋不正 10） | fail | pass |
| KA03 実行資格を復活させない | fail | pass |
| KA04 8MiB 境界・総容量 | fail | pass |
| KB01 既存文書 ID 20〜513 バイト（旧 API 出力）の往復 | fail（479 以上 `integrity`） | pass |
| KB02 派生 ID 例外の限定・新規 256・容量 | fail | pass |
証跡: `tools/prototype/phase-2b0/results/pre-fix/2b0k-before-fix.json`。Codex の原反証（untagged op → 空への現地復元 → 出力 → 新規隔離復元）と同じ連鎖を KA01 が旧試作 30fdf45 の正規 API 出力で再現している（Codex 原本の実行ではない）。

## 4. 期待値を変更した試験（理由と承認根拠は `reviews/phase-2b-0k-review-response.md` §3）
JE01・JD01（`tests-2b0k.mjs`）、IB01（`tests-2b0j.mjs`）、HI01（`tests-2b0i.mjs`）。他の既存試験は無変更で通過。試験の削除・無効化なし。

## 5. 同種の穴の調査（§15）と残存事項
- 操作結果・イベント・承認・下書き・終了記録・版の複合キー・リンク・`evdel/` の ID を調査。文書 ID 479〜513 バイトの旧 API の通常利用では、派生 ID は 512 以内（リンク・`evdel/` は承認済みの限定契約）。
- **残存（承認範囲外・家主判断まで保留・現状維持の拒否）**: (1) 作成操作 ID が 512 を超える旧文書（文書 ID がおよそ 514 バイト以上。607・2000 を実測）、(2) 長い承認操作 ID に由来する承認 ID の超過。いずれも未承認の ID 例外が必要。
- 履歴の規則 (e)「ヘッダーに `dbId` が無い旧形式ファイルのタグつき ID」を履歴として扱う点は、保存資格と実行資格の分離の延長（実行は常に拒否）。独立確認の対象。

## 6. 性能（参考値・新しい閾値なし）
14MiB 級（2B-0J → 2B-0K）: 出力 196→227ms／検証 320→346ms／現地復元 527→487ms／隔離復元 681→602ms。差は測定誤差の範囲。ピークメモリ（RSS）は未測定（JS ヒープの前後のみ）。`results/performance-2b0k.json`。

## 7. 完了チェック（§29 の 10 項目）
| # | 判定 | 根拠 |
|---|---|---|
| 1 | met | 原票 ZIP・指示書・承認の保全 |
| 2 | met | 修正前の再現（pre-fix JSON） |
| 3 | conditional_met | KA01 技術確認。独立確認待ち |
| 4 | conditional_met | KA03。独立確認待ち |
| 5 | met | KB01（実在の旧 API 出力）の修正前失敗 |
| 6 | conditional_met | KB01・KB02。独立確認待ち。承認範囲外は保留 |
| 7 | met | docSeq 正式承認の反映・JC01・JC02 |
| 8 | met | 容量・世代・原子性の既存試験は無変更で通過 |
| 9 | conditional_met | 項目 29・J-G07 は conditional_met。最終品質は実施済み |
| 10 | conditional_met | 成果物・Git・引き継ぎは整合。独立確認待ち |

## 8. 成果物
`phase-2b0k-instructions.md`・`approvals/phase-2b-0k-approval-record.md`・本書・`phase-2b0k-progress.md`・`phase-2b0k-evaluation-delta.md`・`reviews/phase-2b-0k-review-response.md`・`codex-review-request-2b-0kr.md`・契約文書 5 点の更新・`handoff/phase-2b0k-handoff.zip`・`handoff/MANIFEST-2b0k.json`・`tools/prototype/phase-2b0/results/*2b0k*.json`・`fixtures/legacy-30fdf45/`。


---

# 追加作業（限定追加完了指示書 L-01〜L-10。追加承認 `approvals/phase-2b-0k-additional-approval-record.md`）

> 上のカウント行（登録 159）が追加作業後の最終値。以下は追加作業の結果。独立確認ではない。

## 9. 結論
- JR-02 の残件（旧操作結果 ID・`ev_`＋元操作 ID・`ap_`＋元操作 ID）は、旧生成規則との相互一致を条件とする限定互換契約で実装・試験した。文書 ID 607・2000 バイトの旧文書、操作 ID が 513〜2000 バイトの旧データが、検証・両復元・往復・文書集合を空へ置換した後の独立復旧で成立する。JR-02 は**解消候補**にできるが、下記の未承認の 1 種（セッション ID）が残るため、**部分解消候補のまま**とするのが正確（家主判断待ち）。
- JR-01 の履歴判定の安全性を再確認した（実装変更なし）。
- 変更したソース: `lib/store.mjs` のみ。保存形式・既存行・`backup.mjs`・`src/` は不変。

## 10. 最終品質（最終ソース。測定時 HEAD `5ed639a`、ソースハッシュ `e1cecb81…4cc2`）
全件ランナー 153 pass／6 NA／0 fail／0 unverified／0 not_run（`results/chromium-2b0k-add.json`）。PBT 追加シード・回帰シード、Vitest・Playwright・純ロジック・build・tsc・eslint・`git diff --check` は `results/quality-2b0k-add.json`。既存の `*-2b0k.json`（追加作業前）は上書きしていない。14MiB 級の参考測定: 出力 206ms／検証 403ms／現地復元 527ms／隔離復元 467ms（`results/performance-2b0k-add.json`。大きな劣化なし。ピークメモリ未測定）。

## 11. 修正前の比較
`results/pre-fix/2b0k-add-before-fix.json`（基点 `9d62b80`）: KB01・KC01・KC02・KC04 が fail、KC03 は pass（JR-01 の安全性の回帰確認で、基点でも成立していた）。

## 12. 期待値の変更（追加分）
KB01（`tests-2b0l.mjs`）の 607・2000 バイトの文書 ID: 拒否 → 受理（追加承認）。他の既存試験の期待値は変更なし。

## 13. D: 家主判断が必要な事項（L-07）
**下書き・終了記録のセッション ID（513 バイト以上の旧データ）**: 旧試作 2B-0b〜0E では長さ無制限。現行は 512 で拒否。承認された 3 種に含まれず導出規則を持たないため実装していない。案 (A) 旧版由来の互換 ID として上限検査を外す（行・容量が有界、実行資格なし）／(B) 現状維持。詳細は `storage-legacy-id-generation-survey.md` §5。

---
# 最終残件対応（旧セッション ID の限定互換性。指示書 `phase-2b0k-session-id-instructions.md`・承認 `approvals/phase-2b-0k-session-id-approval-record.md`）

> 上のカウント行（登録 163）が最終値。内部確認であり独立確認ではない。

## 14. 実装
`lib/store.mjs` のみ変更。(1) `derivedIdLimit`: drafts／endedDrafts で `SESSION_RE` に一致しない ID は `max(512, 実バイト長)`（行 8MiB・総容量で有界）。(2) `endDraft`: 513 バイト以上の早期拒否を世代つき形式に限定。存在しない 257 バイト以上の ID は従来どおり `id_too_long`（既存の下書きが必要）。`saveDraft`・`deleteDocFull`・`backup.mjs`・保存形式・`src/` は不変。

## 15. 試験
`tests-2b0n.mjs`（KD01〜KD04）。入力は 30fdf45 の正規 API の無加工出力（`fixtures/legacy-30fdf45-2b0n`、55 件、生成 `fixtures/gen-legacy-2b0n.mjs`。256/257/511/512/513/607/1000/2000・日本語・区切り文字・タグ風 `s1.not-a-uuid.`）。KD01 検証・現地／隔離復元・保全・再出力・3 往復、KD02 既存の長い下書きの終了・再保存拒否・旧 ID の新規保存拒否・存在しない ID の新規終了拒否・世代つき形式 >512 の拒否、KD03 終了前バックアップの現地復元の拒否（IR-H01）と完全削除に伴う下書き終了、KD04 総容量・8MiB・偽造・容量不足の終了。

## 16. 修正前の比較
`results/pre-fix/2b0k-sid-before-fix.json`（基点 `378f1b9`）: KD01〜KD04 すべて fail（513 バイト以上は検証・終了とも拒否）。修正後は全 pass。

## 17. 期待値の変更
KB02 の `draft_id`（`tests-2b0l.mjs`）: 形式外の `legacy-`+600 の拒否 → 受理（案 A）。同じ試験の拒否の意図は、世代つき形式に一致する 513 バイト以上の拒否へ置換して維持。他は変更なし。

## 18. 最終品質（最終ソース。実装コミット `28a8d8e`、ソースハッシュ `415b85e0…cafef`）
全件ランナー 157 pass／6 NA／0 fail／0 unverified／0 not_run（登録 163。`results/chromium-2b0k-sid.json`）。PBT 追加シード 3001–3040・5001–5050・6001–6040 と回帰シード 1008・1011・1012 は各 6/6 pass。Vitest 240、Playwright 51、純ロジック 12、build、tsc、eslint、`git diff --check` すべて成功。詳細 `results/quality-2b0k-sid.json`・`provenance-2b0k-sid.json`・`performance-2b0k-sid.json`。測定後にソース・試験の変更なし。
