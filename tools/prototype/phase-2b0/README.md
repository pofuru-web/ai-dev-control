# Phase 2B-0 保存基盤 技術試作（使い捨て・製品コードではない）

合成データのみ。実データ・既存ブラウザプロファイルには触れない（毎回、新しい一時コンテキスト）。製品の `src`・依存は変更しない。

## 構成
- `lib/canonical.mjs, strict-json.mjs` 正準化・厳密 JSON／`lib/approval.mjs` 承認の畳み込み／`lib/merge3.mjs` 再移行の比較／`lib/m2.mjs` 印
- `lib/store.mjs` IndexedDB 保存層（epoch・managedRevision・changeSeq・draftSeq・opResults・墓標）
- `lib/backup.mjs` NDJSON バックアップ・復元（リース・確認時の変更番号・隔離領域）／`lib/migrate.mjs` v0.1 取り込みと互換ファイル生成
- `page/index.html` 検証ページ（`window.proto`）、`run.mjs` ランナー、`tests-browser.mjs` ブラウザ試験、`tests/pure.test.mjs` 純粋ロジック試験
- `tests-gates.mjs` Phase 2B-0C の Gate 1〜3 試験（`GT1*` 復元、`GT2*` 文書・履歴・旧版入力・操作 ID、`GT3*` 容量・メモリ・取消・runner）
- `results/chromium.json`（前工程 2B-0）、`results/chromium-2b0c.json`（今回）、`results/pre-fix/`（修正前のコードに新試験を当てた結果）

## 実行（Chromium。ルートで実施）
```bash
npm run build   # 実 v0.1.0 の dist が必要（製品 src は v0.1 以降無変更）。V1〜V4・G1・G2 が使う
node --test tools/prototype/phase-2b0/tests/pure.test.mjs
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium node tools/prototype/phase-2b0/run.mjs          # 全試験
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium node tools/prototype/phase-2b0/run.mjs C1 L1    # ID 前方一致で絞る（結果は partial.json）
```
Phase 2B-0C では特権操作を使わない（容量試験は CDP のクォータ上書き `GT3a`。前工程の tmpfs 方式 `C1`、旧版領域へ書く `G2`、M2 系 `V1/V2/V4/F2` は not_run）。旧版の検証は、`run.mjs` が `src/lib` の旧版パーサを読み取り専用で一時領域へ変換してメモリ上で呼ぶ。終了コード: fail があれば 1、不明な試験名・0 件実行は 3、報告書の件数マーカーと不一致は 4。

## 他ブラウザ（未実施。家主の手動手順）
Firefox・WebKit・Safari・iPhone はこのコンテナでは実行していない。`page/index.html` は静的ファイルなので、ルートを静的サーバで配信し、そのブラウザで開いて DevTools から `await proto.h.mk('x')` などを呼ぶか、`run.mjs` の試験を移植する。**結果の貼り付けは合成データのみ**。未検証のブラウザは「対応」と書かない。

## Phase 2B-0D（保存基盤の不変条件）
- 設計記録: `docs/v0.2/storage-invariants.md`。試験: `tests-2b0d.mjs`（DH01〜DH04・DM01〜DM04・DL01）。結果: `results/chromium-2b0d.json`（前工程の `chromium-2b0c.json`・`chromium.json` と `results/pre-fix/` は保持）。
- 採用 Gate の集計: `node gate.mjs`（ランナーの成否とは別。未達なら終了コード 5）。ランナーは `pass / fail / unverified / not_run / not_applicable` を区別する。
- 隔離 DB は `lib/isolated.mjs` のライフサイクル（creating→verifying→ready／reclaiming）で管理。復元の入口は検証済みの封印された入力のみ受理し、予算の既定は 128MiB。
