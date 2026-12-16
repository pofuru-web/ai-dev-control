# Codex 独立限定確認依頼書（Phase 2B-0KR）

**この文書は依頼書のみ。Phase 2B-0KR は未開始。Codex 独立確認は未実施。**

対象: Phase 2B-0K の成果（ブランチ `feature/phase2b-0k-legacy-recovery-closure`）。最終 HEAD・測定対象ソースのハッシュは最終報告と `phase-2b0k-results.md`・`tools/prototype/phase-2b0/results/provenance-2b0k.json` に記載。
比較基点: `a8a364b5de0877eaa6595bce5e1b25de618a4a67`（Phase 2B-0J 完了・追加完了作業後）。基準 main `d91e09776533605980c3feaa3da0bc85849ad3f7`（未変更）。旧試作（旧 API の出力の生成元）: `30fdf45ff2d92e3c298c0367bdb2ae6863a95c48`。

## 前提と位置づけ
- レビュー担当は原則 Codex、新規セッション。実装担当の内部レビュー（A: JR-01、B: JR-02、C: 試験・証跡・Git・承認範囲）は独立レビューではない。
- 読み取り専用（commit・push・修正・PR・tag・release・main 変更をしない）。出力はリポジトリ外。
- 範囲は JR-01・JR-02・JR-03 の修正と、その同種の穴に限る。新機能・新しい採用条件は要求しない。
- 正式採用・技術試作終了・Phase 2B-1・M2・履歴削除の判断は含まない（家主・開発管理の判断）。512 バイト条件の最終成立は宣言しない（確認結果の報告のみ求める）。
- Codex 2B-0JR の原票は `handoff/phase-2b0jr-independent-review.zip`（SHA-256 `b952aae7…5285`）に無加工で保全している。

## 家主承認の区分（原文: `approvals/phase-2b-0k-approval-record.md`）
Codex に**委ねる確認**:
1. JR-01: 履歴の保存資格と実行資格の分離（`lib/store.mjs` `verifySnapshotInner`）の独立確認。旧世代・タグなし・他 DB タグの履歴が、対象を失っても元の DB に依存せず復旧でき、実行資格（再送・再実行）を復活させないこと。
2. JR-02: 既存文書 ID の互換性（478 の上限撤廃）と、派生 ID の限定個別契約（リンク＋34・`evdel/`＋6・構造一致のみ）の有界性・衝突防止・参照整合・容量・往復安全性の独立確認。
3. 採番キー `'docSeq:'`+元 ID の正式承認の条件（607 非採用・固定 +7・安全整数・容量）が守られているか。
4. 承認範囲外の残存事項（作成操作 ID が 512 超の旧文書、長い承認操作 ID に由来する承認 ID）の評価と、必要な家主判断の整理。
Codex に判断を求めない事項: 正式採用、技術試作の終了、Phase 2B-1、M2、履歴削除機能。

## 読む順序
1. `phase-2b0k-instructions.md`（指示書の逐語）、`approvals/phase-2b-0k-approval-record.md`。
2. `reviews/phase-2b-0k-review-response.md`、`phase-2b0k-results.md`、`phase-2b0k-evaluation-delta.md`。
3. 契約: `storage-history-contract.md`・`storage-id-contract.md`・`storage-restore-invariant-matrix.md`・`storage-counter-key-contract-proposal.md`・`storage-legacy-document-id-compatibility.md`（各「Phase 2B-0K 更新」節）。
4. 実装: `tools/prototype/phase-2b0/lib/store.mjs`（`derivedIdLimit`・`verifySnapshotInner` の操作結果検査）。変更はこの 1 ファイルのみ（`backup.mjs` は無変更）。
5. 試験: `tests-2b0l.mjs`（KA01〜KA04・KB01・KB02。実在の旧 API 出力は `fixtures/legacy-30fdf45/`、生成は `fixtures/gen-legacy-2b0k.mjs`）。期待値を変更した試験は JE01・JD01（`tests-2b0k.mjs`）、IB01（`tests-2b0j.mjs`）、HI01（`tests-2b0i.mjs`）。
6. 証跡: `tools/prototype/phase-2b0/results/*2b0k*.json`、修正前の失敗: `results/pre-fix/2b0k-before-fix.json`。

## 重点確認事項
1. JR-01 の Codex 原反証（untagged op → 空への現地復元 → 出力 → 新規隔離復元）と、世代 1・2・4・7 の再現。自己復元の繰り返しが不要であること。
2. 保存資格の規則が広すぎないか: 形状・型・キー・fingerprint・結果の検査が全ケースで維持されているか。現在の DB・現在の世代のタグつき操作結果の対象検査（`opresult_target_missing`）と `future_generation` が維持されているか。ヘッダーに `dbId` が無い旧形式のタグつき ID の扱い。
3. 実行資格が復活しないこと（`invalid_op_id`・`foreign_operation`・`stale_operation`。現行世代の冪等再送）。
4. 8MiB 行・総容量・原子性（復元の拒否時に現在の DB が不変、隔離 DB が残らない）。
5. 外部ファイルの世代を実行世代にしていないこと（現地 +1・隔離 2）。保存形式・既存行の変換・`retired` 付与がないこと。
6. JR-02: 479〜513 バイトを含む文書 ID の保全（切り詰め・正規化・ハッシュ化・再採番なし）。派生 ID の例外が構造一致のものに限られ、他の ID（リンク・イベント・承認・下書き・操作結果）が 512 のままであること。新規 ID は 256 のまま。
7. 同種の穴: 承認 ID・操作結果 ID・終了記録・版の複合キー等、既存の長い ID から派生する他の ID の長さ（残存事項 1・2 の妥当性）。
8. 16MiB／15.75MiB／256KiB／8MiB／128MiB／方式 C／M2 保留の維持（数値契約の緩和なし）。
9. 期待値変更（JE01・JD01・IB01・HI01）の根拠が承認範囲内で、試験を弱めていないこと。
10. 試験・証跡・ZIP・ソースハッシュの整合。

## 求める出力
指摘は Critical／High／Medium／Low、再現手順、該当ファイル・行、推奨対応、承認済み契約との関係を付す。独立確認できなかった項目は「未確認」と明記する。


## 追加作業（限定追加完了指示書）後の追記
- 追加の確認対象: (a) 旧操作結果 ID・`ev_`・`ap_` の限定互換契約（`legacyOpIndex`・`derivedIdLimit`。旧生成規則との相互一致、衝突防止、実行資格を与えないこと、改訂の操作結果が形状検査のみである点の妥当性）、(b) 全種類の ID の調査表（`storage-legacy-id-generation-survey.md`）の網羅性・実測の再現（`fixtures/survey-2b0m.mjs`・`fixtures/gen-legacy-2b0m.mjs`）、(c) JR-01 の履歴判定の安全性（KC03）。
- 変更ファイル（追加分）: `lib/store.mjs`（唯一のソース変更）、`tests-2b0m.mjs`（KC01〜KC04）、`tests-2b0l.mjs`（KB01 の期待値）、`fixtures/legacy-30fdf45-2b0m/`。登録 159（pass 153／NA 6）。
- 未承認で残る事項（家主判断待ち。実装していない）: 下書き・終了記録のセッション ID（513 バイト以上）。Codex には評価のみ求める。
- 証跡: `results/*2b0k-add*.json`、`results/pre-fix/2b0k-add-before-fix.json`、`results/survey-2b0m.json`。

## 最終残件対応後の追記（旧セッション ID の限定互換。指示書 §9）
追加で次を独立に確認してください（新しい採用 Gate はありません）:
1. 旧セッション ID（drafts／endedDrafts）の限定互換と終了処理: `SESSION_RE` に一致しない ID の受理条件、世代つき形式の 513 バイト以上の拒否、タグ風の不正形式の扱い（旧形式として受理）の妥当性。
2. 終了済み下書きの復活防止: 終了前バックアップの現地復元の拒否（IR-H01）、`endDraft` が既存の下書きなしに新規終了記録を作らないこと、容量不足時の原子性。
3. 全 ID 種別の調査（`storage-legacy-id-generation-survey.md`）の網羅性。
4. 旧改訂の操作結果を形状検査のみで受理する妥当性。
5. `legacyOpIndex` の対応検査と容量・処理予算。
6. JR-01 の不正タグ・`header.dbId` なしの安全性（KC03）。
7. ここまでの全修正の独立した反証。
試験: `tests-2b0n.mjs`（KD01〜KD04）。修正前比較: `results/pre-fix/2b0k-sid-before-fix.json`。引き渡し ZIP: `handoff/phase-2b0k-session-id-handoff.zip`。
