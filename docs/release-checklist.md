# v0.1 リリースチェックリスト

凡例: `[x]` = Claude Code が実行して確認（コマンドと結果を記載）または家主が実環境で確認・承認（「家主報告」「家主承認」と明記）／ `[ ]` = 未実施または未確認。**すべてが `[x]` になるまで「正式リリース済み」とは記載しません。**

確認対象: ブランチ `feature/v0.1-release-finalization`（基準 `07f65cb` ＋ 文書のみの更新。アプリケーションコード・依存・テストは `07f65cb` と同一）。自動検証は P0-1 で再実行（Phase 1F 時点は 240/51、Phase 1E 時点は 219/48）。

## A. 自動検証（P0-1 で再実行）
- [x] `npm run typecheck` — 成功（exit 0）
- [x] `npm run lint` — 成功（exit 0）
- [x] `npm test` — Vitest 12 ファイル / **240 件成功・0 件失敗**（基準 219 + 追加 21）
- [x] `npm run build` — 成功（JS 291.42 kB）
- [x] `npm run test:e2e` — Playwright **51 件成功・0 件失敗**（基準 48 + 追加 3。GitHub 通信はモック）
- [x] 既存テストの削除・無効化・条件緩和なし — 既存のテストファイルは Phase 1E で変更なし（追加は新規ファイル2つのみ。`git diff --numstat 04711ac -- tests` に既存ファイルの変更なし）
- [x] 追加テストが修正を検出すること — M-1/M-2/M-3/M-5 の各修正を一時的に無効化すると該当テストが失敗することを確認（その後元に戻し 219/219）
- [x] ビルド成果物の秘密情報検査 — `dist` に `ghp_` / `github_pat_` / `gho_` / `GITHUB_TOKEN` / `Authorization` / `Bearer` なし。`api.github.com` の文字列もなし（ブラウザは GitHub を直接呼ばない）
- [x] 履歴全体の秘密情報検査 — トークン・秘密鍵のパターン 0 件。追跡されている `.env*` は `.env.example`（トークン空欄）のみ
- [x] `npm audit`（P0-1A で修正後に再実行）— **7 件（moderate 7・critical 0）。`--omit=dev` は 0 件**。修正前（P0-1 時点）は 8 件（moderate 7・critical 1）。**新規の脆弱性は 0 件**（解消: `cross-spawn` のみ）。
  - **P0-1A の修正**: `cross-spawn` 7.0.6 → **7.1.2**。`package-lock.json` の 1 エントリ（version / resolved / integrity。3 行）のみの更新で、`package.json` は変更なし。`eslint` 10.15.0 が要求する `^7.0.6` の範囲内（同一メジャー・overrides 不使用）。`npm update cross-spawn --package-lock-only --ignore-scripts` で実施。`npm audit fix` / `--force` は未使用。
  - 識別番号（npm audit の出力）: GHSA-ghv9-86vm-4v8m（critical。影響 ≥7.0.0 <7.1.0。7.1.0 で修正）、GHSA-m6qr-m48x-3xhh（high。≥7.0.4 <7.1.0。7.1.0 で修正）、GHSA-w3gc-668g-rf8f（high、CVSS 8.1。≥7.0.0 <7.1.1。**7.1.1 で修正**）。したがって安全な最小版は 7.1.1、7.1.2 はそれ以降の 7.x の最新。CVE 番号は検索結果に表示された値（CVE-2026-137199 / -137198 / -137197）で、GitHub の公式ページを直接読めなかった（このセッションでは `gh api /advisories` が使えない）ため**未検証の二次情報**。
  - 依存経路: `eslint@10.15.0` → `cross-spawn`（開発用のみ。他に依存元なし）。
  - Windows 限定の根拠: ① アドバイザリの題名がいずれも「on Windows」（npm audit の出力）。② 配布物（7.0.6・7.1.2）の `lib/parse.js` を読み、`process.platform === 'win32'` でない場合は処理を行わずそのまま返すことを確認（コード確認）。macOS・Linux は該当しない。
  - 本番への混入: なし。`--omit=dev` は 0 件、ビルド成果物 `dist` に `cross-spawn` / `child_process` の文字列なし、修正前後でビルド成果物の JS は同一（`index-D-z9Ku7Z.js`）。Netlify Function はアプリのソースのみをバンドルし、`cross-spawn` を参照しない（`grep` で確認）。リポジトリに CI 設定（`.github`）はなく、`npm run build` / `npm test` は eslint を経由しない。eslint が `cross-spawn` を使うのは `--inspect-config`（`npx` の起動）と `--env-info` のみで、`npm run lint`（`eslint .`）では使われない（コード確認）。
  - 7.1.2 の確認: 7.1.1 → 7.1.2 は `lib/parse.js` の Windows のバッチファイル処理 1 か所のみの変更。依存・ファイル構成は同じで、install 時スクリプトやネットワーク処理はなし（配布物の差分確認）。7.1.0 / 7.1.1 / 7.1.2 は 2026-11-28〜29 の公開で新しいリリース。7.1.1 に関する二次情報（未確認）に「Windows での問題が残る」との記述があり、完全な修正かは検証していない。
  - moderate 7 件（`minimatch` と、`typescript-eslint` 経由の推移的依存）は従来どおり**保留**（開発用）。アドバイザリが 3 件に増えている（GHSA-g3hv-75wg-m249、GHSA-c859-jr93-m5j4、GHSA-3924-r96c-gp9w）が、重大度は moderate のまま。
- [x] GitHub への書き込み経路がないこと — 上流呼び出しは `fetchSnapshot.ts` の GET 1 箇所のみ（`grep` で確認）、Function は GET 以外を 405（テストと追加確認で HEAD/OPTIONS/POST も 405）

## B. 実環境（Netlify）の確認
- [x]（家主報告）Phase 1A: 実 API 同期（Issue 1 / PR 1 / Commit 3、rateLimit 60/56）
- [x]（家主報告）Phase 1B: 受入 8 項目合格（コミット 81129ec）
- [x]（家主報告）Phase 1C: 受入 7 項目合格（コミット f596c5a）。同時刻の保存の排他は対象外
- [x]（家主報告）Phase 1E: 受入 8 項目合格（コミット 0824ec9。旧バックアップの保存、デプロイ成功・Node 22、既存データ維持、GitHub 同期、プロジェクト移動禁止、リポジトリ変更の確認、削除確認、不正バックアップの拒否）。**任意の破損データ試験と、完全に同時刻の保存の排他試験は含まない**
- [x]（家主報告・家主承認）Phase 1F: 「最終動作確認 7 項目すべて OK。正式リリース準備に進もう。」（7 項目の内訳はこの記録では未受領。コミット 07f65cb）
- [x]（家主報告）CDN キャッシュ（2026-11-27、本番へ curl）: 初回 miss・stored、2・3 回目 hit、TTL 約 60 秒、`Netlify-Vary: query=repo`、`test=789` 付きでも HIT、fetchedAt と API 残量が一致。**同日最初の確認では miss が続いた（原因は未解明）。** 再実装・durable・撤回は不要と家主が判断（家主承認）
- [x]（家主報告）許可外 `facebook/react` への連続 GET: 403・no-store・miss（not_allowed）
- [ ] CDN キャッシュの**未確認項目**（docs/netlify-cache-verification.md 0-2）: #3 ヒット時の Function 実行省略、#6 期限（約 60 秒）後の更新、#7 のうち 403 以外のエラー（400/405/404/429/5xx）、#8 リポジトリ間の混在、#10 画面での連続同期と説明文、#11 許可リスト変更後の旧キャッシュ（いずれも**確認済みとは記録しない**）
- [x]（家主報告）最新の GitHub 同期（2026-12-05、家主のブラウザ）: 同期済み、API 残量 56/60、Issue 1 件（クローズ表示）、PR 1 件（マージ済み表示）、Commit 3 件
- [x]（家主報告）Netlify 管理画面（2026-11-27 時点・現在値ではない）: Free plan、月間 300 credits、使用 90.1 / 残り 209.9、Production deploys 6 回 = 90 credits、Web requests 230 件（1 credit 未満）、Functions compute 0.01 GB-Hrs 未満、Bandwidth 0.1 credits、クレジットカード未登録、「超過料金なし」と表示（docs/netlify-cache-verification.md 5-1）
- [ ] 管理画面で未確認の項目: 超過時の実際の動作、無料で使えるアクセス制限・レート制限の可否、本番ブランチの現在の設定、月間クレジットのリセット日、プレビュー/ブランチデプロイのクレジット消費
- [ ] Issue/PR 番号の入力例・説明の表示を実環境で確認（Phase 1F の 7 項目に含まれるかは未確認）
- [ ] リリース対象コミット（マージ後の main）を Netlify にデプロイして主要操作を再確認
- [ ] `ALLOWED_REPOS` を本番の意図どおりに設定（未設定時は `pofuru-web/ai-dev-lab-public` のみ）
- [ ] `GITHUB_TOKEN` を使うかどうかの判断（使う場合は別途動作確認。現状は未検証）
- [x]（家主報告）Netlify のビルド Node 22（Phase 1E 受入で確認。`.nvmrc`）
- [ ] スマホ実機・Chromium 以外のブラウザでの確認（未実施）

## C. レビュー指摘（docs/review-v0.1.md）
- [x] High: 0 件。Medium: M-1・M-2・M-3・M-5 は Phase 1E で修正済み（自動テスト済み、実環境は未確認）
- [x] **M-4（公開 Function）の軽減策**: CDN キャッシュは実環境でヒットを確認（家主報告。上記の未確認項目を除く）
- [ ] **M-4 の残存リスクの受け入れ（家主の承認が必要）**: キャッシュはアクセス制限ではなく、**公開 Function への大量アクセスによる無料枠（月 300 credits）の消費・サイト停止の可能性は残る**。さらに、(a) 大文字小文字の違いなど別の URL でキャッシュを回避できる、(b) 許可リスト変更後に最大約 60 秒旧キャッシュが返り得る、(c) 管理画面の値は 2026-11-27 時点の一部で大量アクセス時の消費は見積もれない。これらを既知の制約として受け入れるか、アクセス制限（要プラン確認、新たな有料サービスは導入しない）を別途検討するかを家主が決定
- [x] 回帰テスト（Vitest 166 / Playwright 29 以上）を再実行 — 219 / 48 成功
- [x] Low のうち確認ダイアログ、破損データの控え、Node 指定は修正済み
- [ ] 残りの Low（ErrorBoundary、CSP ヘッダー、モーダルの操作性、控えのダウンロード画面など）を既知の制約として受け入れるか決定

## D. ドキュメント
- [x] README.md、docs/user-guide.md、docs/release-notes-v0.1.md、docs/release-checklist.md、docs/review-v0.1.md、docs/function-protection-options.md を整備・更新（Phase 1E）
- [x] 設計書と実装の不一致（キャッシュヘッダー、ETag、旧データモデルの断り書き、mvp-scope）を修正
- [x] P0-1 で実環境確認結果を反映（docs/netlify-cache-verification.md、release-notes、release-procedure、review、test-plan ほか。確認済み・承認済み・未確認・未実施を区別）
- [ ] 家主による文書レビュー

## E. 承認・リリース手続き（家主の承認後にのみ実施）
- [ ] 家主の承認
- [ ] PR 作成（未作成。手順案: docs/release-procedure.md）
- [ ] main へのマージ（未実施）
- [ ] Netlify の本番ブランチを main に戻す（手順案: docs/release-procedure.md。実際の現在設定は未確認）
- [ ] リリースタグ作成（未作成。手順案あり）
- [ ] 正式リリースの宣言

## F. 正式リリースに必要な残作業（P0-1 時点。いずれも家主の承認後に実施）
1. **残存リスクの承認**: M-4（上記）、同時刻の保存の排他は保証できないこと、残りの Low（ErrorBoundary、CSP ヘッダー、モーダルの操作性、控えのダウンロード画面など）、Phase 1E の 5 項目の推奨方針（docs/data-model.md。最終承認待ち）。
   - **開発管理側の推奨（P0-1A で受領。家主の最終承認ではない）**: M-4 は個人利用の範囲で受容／CDN キャッシュは現行実装を維持／キャッシュの未確認項目は既知の制約として記録／複数タブの完全な排他制御は v0.2 で再検討／CSP・ErrorBoundary・モーダルの操作性は v0.2 で対応／moderate 7 件は従来どおり保留／Phase 1E の設計判断 5 項目は承認推奨。**いずれも家主の承認待ち**。
1a. **依存（ロックファイル）の更新の確認**: P0-1A で `cross-spawn` を 7.0.6 → 7.1.2 に更新（開発用・`package-lock.json` のみ）。内容は上記 A 節。家主が確認し、取り込みを承認する。
2. **未確認項目の扱い**: 上の「CDN キャッシュの未確認項目」「管理画面で未確認の項目」を、確認するか、既知の制約として受け入れるかを決める。
3. **デプロイ予算の確認**: Production deploy 1 回あたり約 15 credits（推定。90 ÷ 6）。統合・本番ブランチ切り替え・タグ付けのたびにデプロイが走ると残り（2026-11-27 時点で 209.9）を消費するため、手順中のデプロイ回数を最小にする（docs/release-procedure.md 0 章）。
4. **PR 作成**（ベース main、比較は最終ブランチ。**未作成**）。
5. **main へのマージ**（**未実施**。main は初期コミット 802c221 のまま）。
6. **Netlify の本番ブランチを main に変更**（**未実施**。現在の設定は未確認。設定変更は家主）。
7. **本番での最終確認**: 既存のブラウザ内データの維持、GitHub 手動同期、バックアップのダウンロード。
8. **リリースタグ `v0.1.0` と GitHub Release の作成**（**未作成**）。
9. 上記がすべて完了して初めて「正式リリース済み」と記載する。

## G. 運用前の注意（家主向け）
- [ ] 初回利用前に「データ管理」でバックアップを取得
- [ ] 複数タブで使わない運用の周知（同時刻保存の制約）
