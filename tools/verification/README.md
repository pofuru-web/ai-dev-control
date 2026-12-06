# 技術検証用スクリプト（Phase 2A-2）

v0.2 の保存方式を比較するための、容量・性能・排他・障害の検証。**アプリ本体とは分離**されており、アプリのビルド・型検査・テスト（Vitest）の対象外です（lint のみ共通）。結果と考察は `docs/v0.2/technical-verification.md`。

- **合成データのみ**を使います。利用者の実データは使いません。実行は、**使い捨てのブラウザプロフィール**（空のディレクトリ）と専用のオリジンで行われます。
- 依存パッケージの追加はありません（既存の `@playwright/test` を使用）。

## 実行
```bash
npm ci
# 全規模（小・中・大 × 本文 3 条件）+ 特殊検証（排他・Web Locks・BroadcastChannel・クラッシュ・容量）
PW_CHROMIUM_PATH=/path/to/chromium BENCH_PROFILE_DIR=/path/to/empty-dir \
  node tools/verification/run.mjs --out results/my-run.json

# 実ディスク容量とクラッシュ試験のみ
node tools/verification/run.mjs --only sizes,crash --out results/my-sizes.json

# 一部の規模・本文だけ
node tools/verification/run.mjs --scenarios S,M --bodies 2000,8000 --skip-special
```
- `PW_CHROMIUM_PATH` を省略すると Playwright の既定のブラウザ（`npx playwright install chromium` が必要）。
- `BENCH_PROFILE_DIR` を省略すると、OS の一時ディレクトリに新しいプロフィールを作ります。**自分の通常のブラウザのプロフィールは指定しないでください。**
- 大規模 × 24,000 文字は、メモリ・時間のため既定でスキップします（`run.mjs` の `SKIP_LONG_L`）。
- Firefox・WebKit で試すには、`run.mjs` の `chromium` を `firefox` / `webkit` に置き換えます（CDP による容量の強制は Chromium のみ。容量不足の検証は手動で確認してください）。

## ファイル
| ファイル | 内容 |
|---|---|
| `run.mjs` | 起動・測定の制御（Node） |
| `page-lib.mjs` | ブラウザ側の測定ライブラリ（合成データ生成、IndexedDB・localStorage の操作） |
| `bench.html` | 上記を読み込むページ |
| `results/*.json` | 実行結果（`sandbox-2026-12-06.json`: 全規模・特殊検証、`sizes-crash-2026-12-06.json`: 実ディスク容量・クラッシュ試験） |
