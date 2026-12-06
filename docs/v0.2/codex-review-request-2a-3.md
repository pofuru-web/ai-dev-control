# Codex 独立レビュー指示書（Phase 2A-3 修正後）

用途: Codex に、Phase 2A-3 の設計修正を独立にレビューさせる。**以下の枠内を一括コピーして使う**。本書の作成は Codex の起動や外部サービスの呼び出しを意味しない（実行は開発管理担当・家主が行う）。

````text
# AI Dev Control v0.2 — Phase 2A-3 設計修正 独立レビュー依頼（Codex）

## 0. あなたの役割と制約
- あなたは設計・実装の担当ではない、独立したレビュー担当です。**読み取り専用**で作業してください。ファイルの変更、コミット、push、PR 作成、タグ、Release、Netlify の操作、依存パッケージの追加・更新はしないでください。
- 対象リポジトリ: pofuru-web/ai-dev-control
- 対象ブランチ: feature/phase2a-3-design-finalization
- 対象 HEAD: （レビュー依頼時に開発管理担当が記入。報告の A に記載された終了 HEAD の SHA）
- 比較の基準: feature/phase2a-2-detailed-design（c538d90b62d355596057adfedc1a8291def265f5）、main（d91e09776533605980c3feaa3da0bc85849ad3f7）
- 実行環境で確認できなかった項目を「確認済み」と書かないでください。推測で指摘を作らず、根拠（ファイルと行、または実行結果）を添えてください。
- 前回までの指摘の原票（R-01〜R-07 の個別の指摘文）がある場合は、**本依頼とあわせて提示された原票を優先**してください。

## 1. 読むもの（優先順）
1. docs/v0.2/review-response-matrix.md（全指摘の対応表。特に R-06・R-07 が「原票未取得・未対応」である点）
2. docs/v0.2/migration-state-machine.md（F-05: 移行・復帰・再移行・M2）
3. docs/v0.2/backup-spec.md（F-19・R-01・R-03: バックアップ・復元）
4. docs/v0.2/transactions.md（F-01・F-02・F-04・F-13・R-04・R-05）
5. docs/v0.2/approval-and-hash-spec.md と docs/v0.2/hash-vectors.json（R-02・F-12）
6. docs/v0.2/markdown-comparison.md と tools/verification/markdown-compare/
7. docs/v0.2/phase-2b0-plan.md、docs/v0.2/existing-test-migration.md、docs/v0.2/approvals-list.md、docs/v0.2/technical-verification.md（10 章）
8. tools/verification/run.mjs、page-lib.mjs、hash-vectors.mjs と results/
9. v0.1 の実コード（src/lib/storage.ts の saveLocal、loadLocal、restoreAfterBadWrite、src/state/AppState.tsx、tests/）

## 2. 重点的に確認してほしいこと
### 2.1 データ消失・移行（最優先）
- M2（adc:local:v1:prev への schemaVersion:3 の印）が、無改修の v0.1 の**すべての本体書き込み経路**で書き込みを拒否することを、コードから確認してください（restoreAfterBadWrite、バックアップ復元、新規開始、移行 v1→v2 の経路を含む）。拒否されない経路があれば指摘してください。
- 移行の状態遷移（S0〜S9）と中断の復旧表（4.1）に、データを失う遷移、冪等でない遷移、2 つのストア（localStorage と IndexedDB）の食い違いで誤った方向に進む遷移がないか。S4 の TOCTOU 対策（印の設置後の本体の再読み）で十分か。
- 復帰（R-a／R-b）と再移行の規則（管理データの取り込み、参照される削除対象は archivedAt で残す）が、v0.2 の文書・改訂版・リンク・承認履歴を無断で変更・削除しないことを保証できているか。R-b の書き戻しが v0.1 の検証（isLocalData）を通る前提は妥当か。
### 2.2 復元・バックアップ
- 復元の確認から実行までの間の別タブの保存が失われないか（confirmedSeq と changeSeq の照合）。epoch の加算との役割分担に穴がないか。
- 「既存文書があるとき旧形式 JSON の全置換を拒否」で、文書を失う経路が残っていないか（文書がない領域への取り込み、全文書を削除した後の取り込み、別の経路）。
- 完全バックアップ（NDJSON、footer、全体ダイジェスト、解凍後の上限）の検査で、切り詰め・改ざん・解凍爆弾・低メモリでの復元が書き込み前に拒否されるか。「一貫した読み取りスナップショット」の記述が IndexedDB の仕様（トランザクションの自動コミット）と矛盾していないか。
### 2.3 競合制御・トランザクション
- epoch・managedRevision・changeSeq の役割分担と、検査の抜け（特に managedRevision を検査しない文書保存が、管理データの削除と競合する場合の参照整合性）。
- トランザクション内で非同期処理を待たない制約の記述と、操作別一覧（4 章）の整合。リース（ハートビート、トークンの再確認）の記述に、古い処理が書き込める経路がないか。
- 下書き（編集セッション ID）の競合・孤立・機密の扱い。
### 2.4 承認とハッシュ
- 「承認が固定する情報」の範囲は十分か（承認後に意味が変わる情報が、同じ改訂版のまま変更できてしまう経路がないか）。リンクを改訂版の一部とした設計（後から追加不可）の副作用。
- 正準化の定義が再現可能か。hash-vectors.json の 14 件を、独自に別言語で再計算して一致を確認してください（正準 JSON の SHA-256）。孤立サロゲート・NFC/NFD・数値・キー順（コードポイント順）の扱いに曖昧さが残っていないか。
- 現在有効な承認の判定（revokesApprovalId、createdSeq）と同時操作の記述に穴がないか。
### 2.5 Markdown 比較・検証ツール・テスト
- tools/verification/markdown-compare の判定（実際のタグのみ検査）が妥当か、見落としている攻撃がないか。結論（B 強化設定の推奨）が測定結果から導かれているか。B を実行するには依存が必要なため、リポジトリ外の作業領域で npm install --ignore-scripts react react-dom react-markdown remark-gfm の後に実行してください（リポジトリの package.json は変更しない）。
- run.mjs の改善（開始シグナル未確認は無効、全ストアの整合性、commit/abort の対照、終了コード）が意図どおりか。可能なら Chromium で `node tools/verification/run.mjs --only special,crash` を実行し、独立の測定値として報告してください（元の測定値・2A-3 の再実行値と区別すること）。
- existing-test-migration.md の「18 行 / 58 行」の再集計と、27 件の e2e の分類が正しいか。
### 2.6 文書間の整合・正直さ
- 文書間の矛盾（ID、ストア名、章番号、数値）。「推奨」が「決定済み」に読める箇所。測定・推計・未確認の区別が曖昧な箇所。
- review-response-matrix.md の「解消」の判定が過大でないか（特に High の扱い）。

## 3. 報告の形式（日本語）
- 指摘の一覧: `ID | 重大度（High/Medium/Low）| 場所 | 問題 | 具体的な修正案 | 根拠（コマンド結果・ファイル行）`。High はデータ消失・セキュリティ・誤った意思決定につながるもの。
- 「確認して問題なかった点」（確認方法つき）と「確認できなかった点（理由）」を分けてください。
- 前回の指摘の再評価（解消／一部／未解消）を、ID ごとに。
- 新しい機能の提案は不要です。
````

## 使い方の注意
- 対象 HEAD の SHA は、Phase 2A-3 の報告（E. Git・成果物状態）の「終了 HEAD」を記入する。
- Codex の原票（R-01〜R-07）を一緒に渡すと、`review-response-matrix.md` の R-06・R-07 を解消できる。
