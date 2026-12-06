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

## Phase 2A-3 での追加・改善
| ファイル・変更 | 内容 |
|---|---|
| `run.mjs`（改善） | 開始シグナル未確認の試行は無効＝失敗、4 ストアの整合性、commit/abort の対照試験、`failures` を終了コードに反映、容量上限の適用確認（`limitApplied`）と原子性の分離、`reproduce` の記録。`--only special,crash` で特殊試験のみ実行 |
| `page-lib.mjs`（改善） | `idbBigWrite(name, count, mode)`（`commit`/`abort`/`crash`）、`idbBigState`（全ストアの件数・参照整合性） |
| `hash-vectors.mjs` | 承認ハッシュの正準化の参照実装と 14 件のテストベクトル（`--write` / `--check docs/v0.2/hash-vectors.json`） |
| `hash-vectors-check.py` | 上記ベクトルを Python 標準ライブラリで検査（`python3 -I tools/verification/hash-vectors-check.py docs/v0.2/hash-vectors.json`） |
| `markdown-compare/` | Markdown 表示方式 A/B/C の比較ハーネスと、自作レンダラーの試作（`limited-md.mjs`）。B を測るには、**リポジトリ外**で `npm install --ignore-scripts react react-dom react-markdown remark-gfm` の後に実行（リポジトリの依存は変更しない） |
| `results/special-crash-2026-12-06-rerun.json`、`results/markdown-compare-2026-12-06.json`、`results/markdown-deps-2026-12-06.json`（B の依存 100 件・audit 0 件の記録） | 2A-3 の実行結果（2A-2 の結果ファイルは変更していない） |

- Chromium の場所が既定と違う環境では `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium` を指定する。
- タブを閉じる試験は**電源断・強制終了への耐性の証明ではない**。

## 2A-4 の終了状態

`BENCH_PROFILE_DIR` を指定した場合も、その下の新しい作業プロファイルだけを使用する。
終了コードは 0 が実行済み全件合格、1 が失敗または無効な指定・0件、2 が失敗なしで未検証項目あり。`--only` は `sizes,special,crash` の組み合わせ。`special` 内の容量試験は上限の反映と `QuotaExceededError` の両方を確認できなければ未検証。タブ閉鎖試験は開始検知、タブ終了、4ストアの値・参照、明示 commit／abort の対照を記録する。
