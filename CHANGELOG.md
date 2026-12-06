# Changelog

形式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) を参考にしています。各項目の確認区分は次のとおりです。**独立確認**=Claude Code が Git・GitHub API 等で確認、**家主報告**=家主が本番環境等で確認して報告（Claude Code は未実行）、**未確認**=確認されていない。

## [Unreleased]
v0.2 の設計中です（実装は未着手）。設計案は `docs/v0.2/` を参照してください。

## [0.1.0] - 2026-12-06
AI Dev Control の最初の正式版（個人利用向け MVP）。

### 機能
- プロジェクト・タスク（6 状態カンバン）・AI エージェント（7 種別・複数役割）の管理、作業時間の手入力と集計、承認管理（承認は明示操作のみ。承認対象の内容を変更すると取り消し）。
- GitHub の読み取り専用同期（許可された公開リポジトリの Issue・Pull Request・Commit 各最新 30 件。GET のみ）。同期応答は Netlify の CDN で約 60 秒キャッシュ。
- JSON バックアップ・復元（検証つき、旧形式の移行）、複数タブの保存競合対策（他タブの保存を検知して古いタブの保存を拒否）。データはブラウザの localStorage にのみ保存。

### セキュリティ
- 開発用依存 `cross-spawn` を 7.0.6 → 7.1.2 に更新（既知の重大な脆弱性の修正。開発用のみ）。
- 許可リストによる同期対象の制限、非公開リポジトリの拒否、トークンはサーバー側のみ、10 秒のタイムアウト。

### リリース実績
| 項目 | 内容 | 区分 |
|---|---|---|
| 対象コミット | `d91e09776533605980c3feaa3da0bc85849ad3f7`（PR #1 のマージコミット） | 独立確認 |
| 統合方式 | マージコミット（親は `802c221` と `f79addb`）。リリース候補の内容と main の内容は一致（木構造が同一） | 独立確認 |
| タグ | `v0.1.0`（注釈付き。タグオブジェクト `65c81e60802ec6fc56b12915981d40e429bf2384`、参照先 `d91e097…`） | 独立確認 |
| GitHub Release | 公開済み（Draft・Prerelease ともに false、Latest）。公開日時 2026-12-06 07:04:35 UTC、Release ID 470968315。本文は、P0-4B で作成した最終版と一致（空行を除く） | 独立確認（公開状態）。「公開完了」は家主の報告とも一致 |
| 正式リリース日 | 2026-12-06 | 家主の報告（Release の公開日時と一致） |
| Netlify 本番デプロイ | 本番ブランチ `main`、公開コミット `d91e097`、Deploy ID `6b14d17d77b40047d5b66519`、全工程 Complete、Function 1 件 | 家主報告（管理画面の確認。独立には未確認） |
| 本番受入確認 | 7 項目すべて合格（ダッシュボード表示、プロジェクト・タスクの維持、エージェントの維持、作業時間・承認状態の維持、GitHub 手動同期、JSON バックアップのダウンロード、画面操作） | 家主報告 |
| 自動テスト | Vitest 240 件・Playwright 51 件が成功、型検査・lint・ビルド成功。`npm audit`: 本番依存 0 件、開発用 moderate 7 件（保留） | 独立確認（P0-4A で main のコミットに対して実行） |

### 既知の制約・未確認
- 複数タブの完全な同時保存の排他は未対応。公開 Function の無料枠消費リスク（個人利用の範囲で受容）。開発用 moderate 7 件は保留。
- **未確認**: Netlify のビルドで実際に使われた Node.js のバージョン（管理画面は 24.x、`.nvmrc` は 22）、本番デプロイ後のクレジット残量（デプロイ前 209.9/300 から約 194.9 と**推定**、実測ではない）、CDN キャッシュの一部項目（Function 実行の省略・期限後の更新・403 以外のエラーの非キャッシュ・リポジトリ間の混在・許可リスト変更後の旧キャッシュ）、Chromium 以外のブラウザ・スマートフォン実機・Windows での動作。

詳細: [Release v0.1.0](https://github.com/pofuru-web/ai-dev-control/releases/tag/v0.1.0)、`docs/release-notes-v0.1.md`、`docs/release-checklist.md`。

[Unreleased]: https://github.com/pofuru-web/ai-dev-control/compare/v0.1.0...main
[0.1.0]: https://github.com/pofuru-web/ai-dev-control/releases/tag/v0.1.0
