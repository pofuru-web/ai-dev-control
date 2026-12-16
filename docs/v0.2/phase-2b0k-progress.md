# Phase 2B-0K 進捗（セッション移行用）

指示書: `phase-2b0k-instructions.md`（逐語。SHA-256 `6d0dcf8e382544d8e72a47dd8bd80086b59f36bdc813c6bdc5894d2002efe29d`）／承認原文: `approvals/phase-2b-0k-approval-record.md`（SHA-256 `1bc584f96fb9bd0e4da509f1d6b2947e4b1486467e9e254987e4ca454bc3476f`）。
ブランチ `feature/phase2b-0k-legacy-recovery-closure`。指定作業基点 `a8a364b5de0877eaa6595bce5e1b25de618a4a67`。基準 main `d91e09776533605980c3feaa3da0bc85849ad3f7`。旧正規 API の比較基点 `30fdf45`（完全 SHA は下記）。

## 開始時の記録
- 初期環境 HEAD: `d91e09776533605980c3feaa3da0bc85849ad3f7`（新しい環境の既定 checkout は main 相当）。
- 作業開始 HEAD: `a8a364b5de0877eaa6595bce5e1b25de618a4a67`（指定基点から専用ブランチを作成）。リモートの 2B-0J 完了ブランチ先端も同じ。作業ツリーは clean、既存変更なし。
- 環境: Node v22.23.5、Chromium `/opt/pw-browsers/chromium`、`npm ci`（既存 lockfile のみ。依存の追加・更新なし）。
- Codex 原票は origin の `docs/phase2b-0jr-review-artifacts`（コミット 95ead08）にあり、`docs/v0.2/handoff/` に取り出した（内容は改変しない）。

| 項目 | 状態 | メモ |
|---|---|---|
| K-01 原票の保全 | 完了 | ZIP SHA-256 `b952aae7…5285` 一致、58 エントリ、パス逸脱なし、機密情報の検出なし。隔離展開 |
| 指示書・承認原文の保存 | 完了 | 上記 |
| K-02 JR-01 の原因確認 | 完了 | |
| JR-01 修正・試験 | 未着手 | |
| K-03 JR-02 の原因確認 | 完了 | |
| JR-02 修正・試験 | 未着手 | |
| K-04 docSeq 正式反映 | 完了 | |
| K-05 回帰・最終品質 | 完了 | |
| K-06 評価差分（29・J-G07 ほか） | 完了 | |
| K-07 成果物・ZIP・依頼書 | 完了 | |


## 限定追加完了作業（L-01〜L-10）
- 開始基点 `d5dcac37ef696ad9e0ea9bc54c5f78165bb1948c`（リモート先端と一致を確認）、修正前比較基点 `9d62b80fd29d1a8ea69677c82ffe08784fb25297`、main `d91e097…` 不変。
- 指示書 `phase-2b0k-additional-instructions.md` と承認原文はコミット済み。
- L-02 調査・L-03 検証・L-04 実装・L-05 JR-01 安全性・L-06 試験（KC01〜KC04）・L-07（セッション ID の報告）・L-08 最終品質・L-09 文書・L-10 Git: 完了（結果は `phase-2b0k-results.md` の追加作業の節）。

## 最終残件対応（旧セッション ID の限定互換性）
- 初期環境 HEAD `d91e097…`（main）／指定の作業基点・修正前比較基点 `378f1b9…`／実作業開始 HEAD `34e2cb3`（指示書・承認の保存のみ。ソースは基点と同一）／ソース・試験の実装コミット `28a8d8e`／終了 HEAD は最終報告に記載。
- 完了: ソース 2 箇所、`tests-2b0n.mjs`（KD01〜KD04）、期待値変更 1 件（KB02）、修正前比較、契約文書、評価差分、レビュー対応、0KR 依頼の追記。
- 残り: 最終品質の記録（全件ランナー・PBT・各検査）、ハンドオフ ZIP、最終報告。0KR・512 条件の最終確定・技術試作の終了・IndexedDB 正式採用・Phase 2B-1 は着手しない。
