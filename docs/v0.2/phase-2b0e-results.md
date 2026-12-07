# Phase 2B-0E 結果（2 つの Codex 独立レビューへの対応・保存基盤の契約修正）

<!--counts:pass=80 fail=0 unverified=0 not_run=0 not_applicable=6 total=86-->

測定 JSON: [`results/chromium-2b0e.json`](../../tools/prototype/phase-2b0/results/chromium-2b0e.json)（Chromium・合成データ・一時プロファイルのみ）。修正前の比較: [`results/pre-fix/2b0e-before-fix.json`](../../tools/prototype/phase-2b0/results/pre-fix/2b0e-before-fix.json)。対応表（2 つのレビュー）: [reviews/phase-2b-0e-codex-reviews-response.md](reviews/phase-2b-0e-codex-reviews-response.md)。設計記録: [storage-invariants.md](storage-invariants.md)（§6〜§8）。

## 0. 作業の記録

- 初期環境の HEAD: 作業開始時の記録は 2B-0D 終了後の `b0101ec2918eacaaa0e711579925396dd25b1a72`（指定基点と一致）。実際の開始 HEAD も同じ。終了 HEAD は最終報告に記載（commit・push は作業ブランチ `feature/phase2b-0e-storage-contracts` のみ）。
- **未取得の資料**: 2B-0E 承認済み開発指示書（既存）・別系統レビュー原票「貼り付けたMarkdown(8).md」・承認済み S-01 の原文・共通開発ルールの原本。追加指示書の記述だけから実装した。S-01 は解釈（要確認）。
- 方式 C 維持・M2 保留・B0R-06 未解決。製品 src・旧版・実データ・依存・main には触れていない。

## 1. 件数の読み方

- 試験 86 件: pass 80・fail 0・unverified 0・not_run 0・not_applicable 6（M2 試験 V1・V2・V4・F2、置換済みの C1・G2。前工程と同じ理由）。pass は「ランナー上の試験の合格」で、採用 Gate の合格ではない。
- 内訳: 前工程から引き継いだ 63 件（57 pass・6 not_applicable）＋ 2B-0E の新規 12 件（EH01a・EH01b・EH01c・EH02・EH03・EH04a・EH04b・EH04c・EH05・EH06・EH07・EP01）。
- 既存試験の変更（弱体化ではなく仕様追随・記録）: ①GT2f（旧: 復元後の再送が記録を返す → 新: S-01 の解釈により `stale_epoch` を返し、結果は `opResult` で照会）。②`validateBackup` 系は、明示した `Infinity` を `invalid_budget` とするため、既存試験は有限値を明示（B3）。③`tests-2b0d.mjs` の `SETUP` を export 化（新規試験が再利用）、トランザクション内フックを同期化（DR2-H01）。④G1・GT2d・GT2e に旧版パーサの有無の検査（`requireLegacy`）を追加。削除した試験・緩めた合格条件はない。
- 待機: 取消境界の順序制御は固定時間ではなく、先行トランザクションの保持（`__blocker`）とフックへの到達で行った。ただし固定時間の待機が残る: EH01b に `setTimeout(0)` が 4 か所（待機中のトランザクションがキューに入ったことの確認）、EH06 に 100ms が 1 か所（保留中の削除の後ろで後継が完了しないことの否定の確認。遅い環境では偽の合格になり得る。残存）。EH07 は子プロセスで `run.mjs` を実行し、その副産物は `results/partial.json`（全件実行の証拠ではない。コミット対象から外した）。

### 1.1 統合指示書（2026-12-07）での追加分（11 件）

EC01・EC01b・EC01r・EC02・EC03・EC04・EC05・EC05b・ST1・PB1・PB2（すべて pass）。検証した修正前（`b0101ec`）との比較は [`results/pre-fix/2b0e-integrated-before-fix.json`](../../tools/prototype/phase-2b0/results/pre-fix/2b0e-integrated-before-fix.json)（過去の正式測定 JSON は変更していない）。

| 指摘 | 修正前の再現 | 修正後 |
|---|---|---|
| DR-H01 世代分離 | 公開 API では後継消失を再現できず（API 不在ではなく機構の差）。素の IndexedDB での機構は EC01r で実証。Codex 原票の再現条件は未取得 | EC01/EC01b/EH06/ST1/PB2 pass |
| DR-H02 入力凍結 | 再現（links が空で保存・hash_mismatch・往復失敗） | EC02 pass |
| DR-H03 複合キー・参照 | 再現（区切り文字 ID で approval_orphan） | EC03 pass |
| DR-H04 系列範囲 | 再現（docSeq=0 を受理） | EC04 pass |
| DR-H05 容量契約 | 再現（8MiB ASCII が保存・出力でき、検証で line_too_large） | EC05/05b pass |
| 予算の迂回 | 再現（上限なし・非整数） | EH05・PB1 pass |

- プロパティ試験: P-03/04/05/09 は PB1（100 シード × 100 操作 = 10000 操作、独立した単純モデル）、P-01/02/06〜15 は PB2（Chromium、20 シード × 50 操作 = 1000 操作、独立した参照モデル）。失敗は 0。PB2 の初回の不一致 2 件はモデル側の誤り（承認履歴のある文書の完全削除、ghSnapshots・meta の比較範囲）で、製品側の欠陥ではなかった。`REGRESSION_SEEDS` は空。固定 1 シードではなくシード列を実行している。
- 状態遷移試験 ST1: 未作成・creating・verifying・ready・reclaiming（blocked）・pending-reclaim・deleted・restoring・lease-expired・exhausted の各状態と操作の組み合わせを pass。
- Gate: 新規条件 G1-10〜13・G2-10〜13・G3-10・11 は pass。採用 Gate 全体は not_met のまま。
- 旧版取り込み・互換ファイル出力にも 128MiB の上限（`over_budget`）を追加。
- 公開 API と低水準 API の分離: [`storage-contracts.md`](./storage-contracts.md)。

## 2. DR2-H01（最優先）の報告

| 項目 | 結果 |
|---|---|
| 修正前の部分コミット再現（2B-0D 終了 HEAD） | **再現**。EH01a: `afterPuts` で外部待機→後続の読み取り完了→取消、の結果は `ok:true`・`epoch` 不変（取消が成立しても成功を返す）。`run()` 単体でも、書き込み後に外部待機を挟むと一部だけコミット（px のみ保存）されたまま `ok:true`。EH01b も beforeCommit 境界の取消が効かず `ok:true`・events が変化。EH01c は公開直前の取消でも ready・ok:true |
| 修正後の取消試験 | EH01a・b・c・EP01 すべて pass（開始前／開始待ち／書き込み途中／コミット直前／コミット後／異常終了／リース失効との競合／通常保存との競合。既存 DB 復元と隔離復元の両経路） |
| トランザクション内の外部待機 | **なし**（現行コード）。検証・ハッシュ・予算はトランザクション前。トランザクション内フックは同期のみ（非同期は書き込み前に `hook_async_forbidden`）。`run()` は早期コミットを `committed_before_completion` で**事後に報告**するだけで巻き戻せない。このため、反例の操作順は applyRestore 上では書き込み前の拒否で防がれ、部分コミットの検出は `run()` 単体の人工ケースで確認した。将来の回帰への耐性を示すものではない |
| 取消可能な境界 | 最後の取消検査（`beforeCommit` 直後。トランザクション内）まで。その後〜`oncomplete` の間の取消は検査されず、コミットされて `ok:true`（結果とコミットは一致）。隔離復元は公開トランザクション内でも取消を再検査（storage-invariants.md §7） |
| コミット結果と API 戻り値 | 一致。取消成立 → `cancelled`・書き込みなし。コミット後の取消 → `ok:true`・巻き戻さない（EH01b `afterCommit`、EP01 の P-12 検査） |
| 全ストアの比較 | 取消成立の全ケースで、全ストアの前後が一致。許容した管理情報は lease・restore（コミットした場合のみ epoch 等も許容）のみ。感度は修正前の差分（`events` の変化）で確認 |

## 3. Gate 1〜3 の個別判定（`gate.mjs` の集計と一致）

「試験で扱う範囲の Gate」はすべて pass（met）。**採用 Gate 全体は not_met**（§5）。

### Gate 1: 安全な復元
| 条件 | 判定 | 根拠 |
|---|---|---|
| 既存 9 条件（G1-1〜G1-6 ほか。2B-0D から維持） | 合格 | 2B-0D と同じ試験を再実行（DH01a〜h・GT1a〜c・EH06 を追加） |
| 復元取消時の原子性（G1-7） | 合格 | EH01a・b・c、EP01 |
| 公開直前の取消（G1-8） | 合格 | EH01c（beforePublish の取消は未公開・回収済み）、EP01 |
| コミットと戻り値の一致（G1-9） | 合格 | EH01a・b・c、EP01 |

### Gate 2: 文書・履歴の保全
| 条件 | 判定 | 根拠 |
|---|---|---|
| 既存 5 条件（G2-1〜G2-5） | 合格 | 2B-0D と同じ試験の再実行 |
| 区切り文字入り操作 ID による承認履歴の往復（G2-6） | 合格 | EH02（保存→改訂→承認→取消→再承認→出力→検証→隔離復元→読み戻し。10 種の ID） |
| 下書き基底版の整合性（G2-7） | 合格 | EH04a（999・null 文書＋基底・基底なし・0・NaN・存在しない文書）、EP01 |
| 履歴参照規則（G2-8） | 合格 | EH04b（偽造 6 種の拒否・墓標付き履歴の往復）、EH04c（ghSnapshots） |
| 承認済み再送仕様への適合（G2-9） | 合格（**解釈に基づく**） | EH03、GT2f、DM04。S-01 原文は未取得 |

### Gate 3: 容量・メモリ不足
| 条件 | 判定 | 根拠 |
|---|---|---|
| 既存 6 条件（G3-1〜G3-6） | 合格 | 2B-0D と同じ試験の再実行（G3-1 に EH05 を追加） |
| 取消・失敗時の全ストア保全（G3-7） | 合格 | EH01b・EH01c・EH04c |
| 試験 ID の一意性（G3-8） | 合格 | EH07（重複 ID はランナーが終了コード 3 で拒否） |
| Gate 必須証拠の網羅（G3-9） | 合格 | EH07（必須試験の不在検出、依存不足は unverified＋理由）、DL01 |

メモリ係数（export 3・import 6）は変更なし。

## 4. 計画 14 項目の更新判定

2B-0D の判定から変更なし（1 未検証、2 対象外、3 未検証、4 未実施、5 未検証、6 条件付き合格（取消境界を追加）、7 条件付き合格、8 未検証、9 条件付き合格（下書き・履歴の参照規則を追加）、10 未検証、11 条件付き合格、12 未検証、13 対象外、14 未実施）。

## 5. 採用判断の材料

- **採用 Gate 全体: not_met**（`gate.mjs` は終了コード 5）。Firefox・WebKit・Safari・iPhone・実 ENOSPC・電源断・ブラウザ強制終了・Safari 長期保存は未実施。
- 2B-0E の追加で、DR2-H01〜L01 は合成データ・Chromium の範囲で解消し、修正前後の比較で意味上の再現を確認した。正式採用・本実装・本番公開は未承認。

## 6. 残存リスク・要確認

| 区分 | 内容 |
|---|---|
| 要確認（仕様） | S-01 の解釈（追加指示書の文言から実装）。リース gen は運用上の連番と整理（安全性はトークンと期限）。被参照版の完全削除は拒否のまま。枯渇後の復旧方針は文書のみ |
| 試験の限界 | 取消境界の順序制御は §1 に記した固定待機を含む。EP01 の取消後の検査は理由コード `cancelled` まで確認するが、`deleteDocFull` は操作に含まない。EH01b のリース失効との競合は失効が先に勝つ順序のみ（取消が先に勝つ順序は EH01b の他のケースで確認）。G1-7 と G1-9 は同じ試験群に依存し、独立した証拠ではない。P-01〜P-10 の既存基盤は見つからず、P-11〜P-15 を新設。削除・回収の期限（1.5 秒）は試作値 |
| 未実施 | 上記の他ブラウザ・実機・障害（段階別の内訳は 2B-0D §7 と同じ） |
| 本実装の前 | 低水準 `store.run` の非公開化、TTL 回収の運用、復元後の `repo.load()` |

## 7. 自己レビュー・サブエージェントレビュー

（レビュー結果は最終報告で追記する。Codex ではない）

**内部レビュー（別サブエージェント・読み取り専用・Codex ではない）の指摘 8 件と対応**

- 修正済み: ①`applyRestore`・`deleteDocFull` の確認番号を最初の非同期境界の前に凍結（High）。②`endDraft` に型・行サイズ検査（Medium の一部）。⑤`openDb` が対応表で解決した物理名は回収済みなら再作成しない（`create:false`）。
- 未対応（残存・区分 B/C）: ②の残り（承認 `opId` の長さ・`deleteDocFull` の墓標行の上限検査は未実装）、③書き込み側に総量・行数の上限がなく、既定の復元予算（128MiB÷6）を超えるバックアップを出力できる（容量契約は行単位のみ。総量の契約は正式採用前に要設計・区分 B）、④`exportBackup`/`validateBackup` の予算未指定は無制限（通常 API の迂回余地・区分 B）、⑥`reclaimStale` に物理名の固定がない、⑦`createdSeq` 等の 0 許容・`byDocRev` の revNo 上限 1e9、⑧`createDoc` の不正入力が例外になる箇所。いずれも合成データの試験では未再現で、本実装前に修正と試験が必要。
- 再実行: 全試験 86 件 fail 0。

**未取得の原本**: 第 2 Codex レビュー原票・承認済み 2B-0E 開発指示書の原本・S-01 の原文・2B-0DR 原票・共通開発ルールの原本。捏造せず、承認記録と統合指示書の記述から実装した。
