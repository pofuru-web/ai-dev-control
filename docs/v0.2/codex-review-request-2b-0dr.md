# Codex 相互独立レビュー依頼: Phase 2B-0DR

依頼元: 開発管理（ChatGPT）経由で家主。対象: Phase 2B-0D の試作（保存基盤の不変条件・データ保全集中修正）。
レビューは **相互独立** に行うこと。実装担当（Claude Code）の自己レビューとサブエージェントレビューの結論に依存せず、反証を自分で作ること。

## 対象
- リポジトリ `pofuru-web/ai-dev-control`、ブランチ `feature/phase2b-0d-storage-integrity`（終了コミットは最終報告に記載）。基点: `feature/phase2b-0c-storage-validation` @ `19eda1eb837f13a70ba5531fbdfd38f968ad4ec8`。
- 試作: `tools/prototype/phase-2b0/`（`lib/store.mjs`・`backup.mjs`・`isolated.mjs`・`migrate.mjs`、`gate.mjs`、`run.mjs`、`tests-2b0d.mjs`）。
- 設計: `docs/v0.2/storage-invariants.md`、結果: `docs/v0.2/phase-2b0d-results.md`、対応表: `docs/v0.2/reviews/phase-2b-0cr-codex-review.md`。

## 依頼する確認（重点）
1. CR-H01〜H04・CR-M01〜M04・CR-L01 の各指摘が、**同じ反証条件で**解消しているか（修正前 `19eda1e` との比較）。
2. 不変条件 INV-01〜10 を迂回できる経路が残っていないか。特に: 隔離 DB の公開・回収の競合、封印した検証結果の改変・偽造（共有参照、非同期検証中のバイト列の変更）、予算を通らない入口、安全整数（counters・docNo・epoch・managedRevision・opResults/events の連番）、参照整合性（agents・projects・tombstone を含む削除経路）、`verifySnapshot` の誤拒否（アプリ自身の export を拒否しないこと）。
3. 試験の妥当性: 空振りの試験、取りこぼしている順序、コメントで潰れたコード、期待値の誤り。`gate.mjs` の条件と試験の対応が実際の証拠になっているか。
4. 文書の過大表現（試験で裏付けのない主張）。「条件付き合格」「採用 Gate 未達」の扱いが適切か。

## 再現手順
```bash
npm ci
PW_CHROMIUM_PATH=/path/to/chromium node tools/prototype/phase-2b0/run.mjs        # 全件（63 件）。結果は results/chromium-2b0d.json
node tools/prototype/phase-2b0/gate.mjs                                           # 採用 Gate の集計（未達なら終了コード 5）
```
修正前との比較: `git worktree add --detach /tmp/prefix 19eda1e` に `tests-2b0d.mjs`・`gate.mjs`・`run.mjs`・`page/index.html` を複写し、`lib/backup.mjs` の隔離領域作成直後に `await hooks.afterCreate?.({ name: newName });` だけを追加して `run.mjs D` を実行（結果は `results/pre-fix/2b0d-before-fix.json`）。

## 制約・注意（実装担当の自己申告。確認対象）
- 合成データ・Chromium のみ。Firefox・WebKit・Safari・iPhone・ブラウザプロセスの強制終了・実 ENOSPC・電源断は**未実施**。
- 被参照版の完全削除は仕様未確定のため拒否に倒した。枯渇後の復旧方針は文書のみ。
- 低水準 `store.run`（任意ストアへ書ける）は試作で公開している（製品では非公開にする想定）。
- 修正前の失敗のうち新 API の欠落による例外は、元の不具合の再現として数えていない（結果文書 §2）。
- 共通開発ルールの原本は参照できなかった。

## 期待する出力
指摘は High/Medium/Low、再現手順・反証コード・測定 JSON を添付し、Gate 1〜3 を条件ごとに 合格/不合格/未検証/未実施/対象外 で判定すること。保存方式の採用判断は家主が行う。
