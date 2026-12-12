# Phase 2B-0J 評価表（原文対応・追加完了作業 AC-02 で更新）

> 項目文は逐語原本（`phase-2b0j-instructions-verbatim.md` §50・§53・§42）から機械的に抽出した原文。前回（原文なし・推定項目名）の評価は `git` 履歴（コミット 2930ba8）に残し、本書で置き換えた。差分は `reviews/phase-2b-0j-completion-review-response.md` を参照。
> 判定: met / conditional_met / not_met / unverified / not_applicable。「met」は技術的な実施・確認の完了を意味し、Codex の独立確認が承認条件のものは conditional_met とした。

## 1. 完了チェックリスト 48 項目（§50）

| # | 項目（原文） | 判定 | 根拠 |
|---|---|---|---|
| 1 | 家主承認原文を保存した。 | met | `approvals/phase-2b-0j-approval-record.md`（§2 の逐語。追加完了作業で逐語原本 §2 と照合済み） |
| 2 | 本指示書全文を保存した。 | met | 逐語原本 `phase-2b0j-instructions-verbatim.md`（SHA-256 `cfe656f0…0884`）。従来の書き起こしは履歴として保持 |
| 3 | 指定基点を確認した。 | met | 基点 2aefdcf（作業開始時に確認。provenance-2b0j.json） |
| 4 | ローカル初期HEADを記録した。 | met | 初期ローカル HEAD・指定基点・リモート先端はいずれも 2aefdcf（review-response・provenance に記録） |
| 5 | 既存作業を保護した。 | met | 作業ツリーは clean、修正前の測定は別 worktree。破棄・強制 checkout・force push なし |
| 6 | Codex原票を取得・保全した、または未取得を明示した。 | met | 未取得を明示（`/workspace` が存在せず取得不能。記録: results §6、provenance-2b0j.json）。存在しない原票は作っていない |
| 7 | IR-H01を修正前に再現した。 | met | JA01 を修正前（2aefdcf）で実行して fail（独立再作成。Codex 原再現ではない） |
| 8 | IR-H01を修正後に解消した。 | conditional_met | JA01 pass（修正後）。承認上、技術的な最終確認は Codex の独立再レビューに委ねる |
| 9 | 終了記録を保全した。 | met | JA01・IJ02・IC01: 拒否時は終了記録を保持 |
| 10 | 操作履歴を保全した。 | met | JA01・HD01: 拒否時は全ストア不変、履歴を削除・書換えしない |
| 11 | 下書き本文を無断破棄していない。 | met | JA01: 拒否時 draftThere は終了済みのまま（本文を破棄していない）／全ストア不変 |
| 12 | 旧セッションの実行資格を復活させていない。 | met | JA01（revive が ok でない）・IJ02 |
| 13 | IR-H02を修正前に再現した。 | met | JB01・JB02 を修正前（2aefdcf）で実行して fail（独立再作成） |
| 14 | IR-H02を修正後に解消した。 | conditional_met | JB01・JB02 pass（修正後）。Codex の独立確認待ち |
| 15 | 復元時の生成・統合・保持行を一覧化した。 | met | `storage-restore-invariant-matrix.md`（現地・隔離の両経路。AC-05 で隔離経路の穴を追補） |
| 16 | 最終保存状態の検査を確認した。 | met | `finalStateProblem`（現地）・`verifySnapshot` の公開前検査（隔離）。JA01・JB01・JB02・JE01 |
| 17 | 行容量・総容量・処理予算を維持した。 | met | 上限数値は不変（16MiB／15.75MiB／256KiB／8MiB／128MiB、復元×6・出力×3）。GC01・GRC01・ID01・HM01 |
| 18 | 拒否時の原子性を確認した。 | met | JA01・JB01・JE01: 拒否時に全ストア・世代・採番値が不変 |
| 19 | 607バイトのカウンターキーを検証した。 | met | JC01（607 を含む 511/512/513/607/2000）。607 は上限として採用していない |
| 20 | 内部ID・内部キーの分類を整理した。 | met | `storage-counter-key-contract-proposal.md` §2 |
| 21 | カウンターキーの有界性と衝突防止を評価した。 | conditional_met | JC01・JC02 で技術的に確認。承認条件として Codex の独立確認が必要 |
| 22 | 個別契約案を作成した。 | conditional_met | 個別契約案を作成（`docSeq:`+元 ID＝元 ID＋固定 7 バイトは家主が条件付き承認済み。独立確認待ち） |
| 23 | 新規文書IDの256バイト契約を維持した。 | met | IB01（257 超は新規生成で拒否）・JD01 |
| 24 | 正当な既存文書IDを260バイトで一律拒否していない。 | met | IB01・JD01: 257/260/261/300/478 は受理 |
| 25 | 261バイト以上の互換範囲を分類した。 | met | `storage-legacy-document-id-compatibility.md` §2（A〜D）。479 以上の正式範囲は未確定（Codex 評価・家主判断） |
| 26 | 既存IDの無断変換を行っていない。 | met | JD01: 261/300/478 で ID は変更されない。切り詰め・変換・再採番なし |
| 27 | header.dbIdの回帰確認を行った。 | met | HB01・HV01・HC01・PB4 ほか既存 header.dbId 試験が全 pass |
| 28 | 実行世代・冪等性の回帰確認を行った。 | met | GE01〜GE03・HE01・HH01 ほか既存の世代・冪等性試験が全 pass |
| 29 | 現地・隔離復元の正常往復を確認した。 | met | JA01・JC01・JD01・JE01・PB6・IG01。ただし対象を失ったタグなし旧世代操作結果を含むバックアップの隔離復元は全体拒否（既知の残件 B 類。JE01） |
| 30 | 復元拒否後の正常利用を確認した。 | met | JA01・JB01・JE01: 拒否後に通常保存・出力が成立 |
| 31 | 既存141件を維持した。 | met | 既存 141 件を維持（削除・無効化なし） |
| 32 | 全件試験を最終ソースで完走した。 | met | 最終ソースで全体試験が完走（`chromium-2b0j-ac.json`） |
| 33 | PBT既定・追加・回帰を実施した。 | met | PB1〜PB6: 既定・追加シード（3001–3040・5001–5050・6001–6040）・回帰シード（1008・1011・1012） |
| 34 | 製品回帰303件を確認した。 | met | Vitest 240＋Playwright 51＋純ロジック 12＝303（最終ソースで再実行） |
| 35 | build・型検査・lint・差分検査を確認した。 | met | build・tsc・eslint・git diff --check（最終ソースで実行） |
| 36 | 性能の参考測定を行った。 | met | `performance-2b0j-ac.json`（14MiB・同一標本・1 回測定・閾値なし）。ピークメモリは参考測定 |
| 37 | 期待値変更の根拠を保存した。 | met | IB01（260 一律拒否→暫定 478）・EH07（ポート）。`reviews/phase-2b-0j-review-response.md` |
| 38 | 内部レビューを実施した。 | met | 内部レビュー A・B・C（独立レビューではない）。追加完了作業の再確認も review-response に記録 |
| 39 | 過去のGate・完了条件への影響を評価した。 | met | H-G・I-G は全て met 維持。J-G を追加 |
| 40 | I-G09・I-G10の原文照合と技術評価を区別した。 | conditional_met | I-G09・I-G10 は逐語原本に定義がなく（§41 は要約のみ）、原文照合は不能（unverified）。技術評価（試験・品質／証跡・文書）は別に met。両者を分離して記載 |
| 41 | 最終ソースと測定証跡の一致を確認した。 | met | 測定対象ソース SHA-256 が全実行・ZIP の記録と一致（`provenance-2b0j.json`） |
| 42 | 引き継ぎZIP・目録・ハッシュを整備した。 | met | `handoff/phase-2b0j-handoff.zip`・`MANIFEST-2b0j.json`・SHA-256 は MANIFEST と最終報告に記載 |
| 43 | Codex限定独立再レビュー依頼書を作成した。 | met | `codex-review-request-2b-0jr.md`（Phase 2B-0JR は未開始） |
| 44 | 変更許可範囲を維持した。 | met | 変更は `tools/prototype/phase-2b0/` と `docs/v0.2/` のみ |
| 45 | main・製品コード・依存関係を変更していない。 | met | main 未変更。製品コード・package.json・lockfile は無変更 |
| 46 | 専用ブランチのcommit・push結果を確認した。 | met | 最終 HEAD とリモート先端の一致を確認（最終報告） |
| 47 | 未確認事項・残存リスク・独自判断を明示した。 | met | `phase-2b0j-completion-results.md` §5・§6 |
| 48 | 正式採用・技術試作終了・Phase 2B-1を保留した。 | met | 正式採用・技術試作終了・Phase 2B-1 は保留。512 バイト条件の最終成立も宣言していない |

## 2. J-G01〜J-G10（§42）

| ID | 評価条件（原文） | 判定 | 根拠 |
|---|---|---|---|
| J-G01 | IR-H01の修正前再現と修正後解消 | met | JA01（修正前 fail→修正後 pass）。最終確認は Codex |
| J-G02 | IR-H02の修正前再現と修正後解消 | met | JB01・JB02（修正前 fail→修正後 pass）。最終確認は Codex |
| J-G03 | 復元後の最終保存状態の安全性検査 | met | JA01・JB01・JB02・JE01 |
| J-G04 | 終了記録・操作履歴・下書き本文の保全 | met | JA01・JE01・IJ02・IC01・IC02・HD01 |
| J-G05 | カウンターキーの有界性・衝突防止・個別契約案 | conditional_met | JC01・JC02 pass。個別契約は条件付き承認（独立確認待ち） |
| J-G06 | 正当な既存文書IDの互換性保全 | conditional_met | JD01・IB01 pass（261〜478 受理）。478 は暫定。479 以上の互換範囲は未確定（Codex 評価・家主判断） |
| J-G07 | 正常経路のバックアップ往復・拒否時の原子性 | met | JA01・JB01・JC01・JD01・JE01・IG01。ただし JE01 の既知残件（隔離復元の拒否）あり |
| J-G08 | 既存安全性・容量・世代契約の維持 | met | HD01・GE02・GC01・GRC01・ID01・IJ01・IJ02 |
| J-G09 | 全件試験・PBT・品質確認 | met | 全体・PBT・build・Vitest・Playwright・純ロジック・tsc・eslint（最終ソース）。PB6 は独立モデルではない |
| J-G10 | 証跡・承認・文書・引き継ぎ整合 | conditional_met | 証跡・文書・ZIP は整合。Codex 原票・I-G09/I-G10 原文・S-01〜S-03 は未入手 |
