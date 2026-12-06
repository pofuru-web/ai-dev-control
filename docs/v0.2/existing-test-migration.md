# v0.2 既存テストの移行対応表と非同期化の影響（Phase 2A-3）

状態: **調査結果（実測）と設計案**。既存テストの削除・無効化・弱体化は行わない。製品コード・既存テストは変更していない。
基準: Vitest 240 件、Playwright 51 件、型検査、lint、本番ビルド（`test-plan.md`）。

## 1. 「約 58 行」と「18 行」の差の調査（実測。2026-12-06、`tests/e2e`）
| 区分（e2e のみ） | 行数／件数 | 抽出条件 |
|---|---|---|
| **localStorage を直接参照する行** | **18** | `grep -n localStorage tests/e2e/*.ts`（app 4、hardening 9、helpers 3、phase1f 1、release-fixes 1、smoke 0）。（Codex の原票は未取得のため、一致の確認はできていない。指示書の記述に「18 行」とある） |
| `adc:` キーを含む行 | 35 | `grep -n 'adc:'`。直接参照と重なる。両条件の和集合は 37 行 |
| 間接ヘルパー | `seedOnce(` 呼び出し 17、`snapshotKeys` 12、`stored(` 20 | `tests/e2e/helpers.ts`、`release-fixes.spec.ts` のヘルパー経由 |
| 障害注入・保存内容の検査 | 10 | `setItem|__failSave|Storage.prototype` を含む行 |
| 保存を参照する e2e のテスト | **27／46 件**（`playwright test --list` は 51 件。`test(` の行は 46 で、差の 5 件は `release-fixes.spec.ts` の 6 ケースのパラメータ化ループで生成される（46 + 5 = 51。独立レビューが確認）。保存依存の「27」は `test(` ブロック数で、ループを展開した実際のテスト数は 32 件） | `test(` ブロック内で上記のいずれかに該当 |

- 2A-2 の「58 行」は、**今回の抽出条件では再現できなかった**。直接参照 18 + 間接（seedOnce 17 + snapshotKeys 12 + …）のような**重複を含む合算**だった可能性があるが、**原因は特定できていない**。今後は上の 4 区分を分けて数える（58 を根拠にした見積もりは使わない）。
- 影響の大きさは、行数ではなく「**テスト 27 件が保存の方式に依存する**」で見る。

## 2. 区分ごとの移行方針（アサーション単位は 4 章）
| 区分 | 現状 | v0.2（IndexedDB）での扱い |
|---|---|---|
| 直接参照（18 行） | `localStorage.getItem('adc:local:v1')` を読んで内容・不変性（バイト単位）を検査 | **テスト用の薄いヘルパー**（`readStore()`: IndexedDB を読み、v0.1 と同じ形に直して返す）に置き換え、**同じ内容・同じ不変性の検査を維持**。バイト一致の検査（「読み取り専用で書かれない」）は、`meta.changeSeq` の不変＋全ストアのダイジェストの一致で**同等以上**に表現 |
| シード（`seedOnce`、17） | 起動前に localStorage へ生の文字列を入れる | 旧形式（`adc:local:v1`）のシードは**移行のテストとしてそのまま残す**（移行の入力になる）。v0.2 の通常のテストは IndexedDB へのシード用ヘルパーを使う |
| スナップショット（`snapshotKeys` 12、`adc:snapshot:v1:*`） | localStorage のキーの有無を検査 | `ghSnapshots` ストアの有無を検査する同等のヘルパー。キャッシュ削除・遅延結果の破棄の規則は維持 |
| 障害注入（10 行。`setItem` の失敗、`__failSave`） | `localStorage.setItem` を例外にする | IndexedDB 側の失敗注入（`IDBObjectStore.put` の例外／`QuotaExceededError`）に置き換え。「保存失敗で入力・画面を保持」「何も半端に反映されない」「復旧後の再試行」の検査を維持 |
| 破損データ（`{broken`）・未来のスキーマ | localStorage の生の値を検査 | **旧形式の破損・未来のスキーマは、移行の入力として残す**（旧データを触らないことを検査）。v0.2 の IndexedDB の破損・未来の `schemaVersion` は新規テスト |
| 複数タブ（`hardening.spec.ts`） | `storage` イベント／リビジョンの競合 | `epoch`・`managedRevision` の検査に置き換え（`transactions.md`）。**「古いタブは保存できない」「再読み込みで復帰」の検査を維持**し、`storage` イベント非依存の経路（BroadcastChannel なしでも拒否される）を追加 |

## 3. `app.run()` の 12 箇所と、それ以外の非同期の影響（調査）
`src/pages` の `app.run(`: Agents 3、Tasks 4（作成・更新、状態変更、承認、削除）、Projects 2、Sessions 3 の計 **12 箇所**（`grep` で確認。指示書の記述と同じ数）。

| 項目 | 現状（同期） | 非同期化の影響と対策 |
|---|---|---|
| `run(op): Result` | `op` を最新の `dataRef` に適用し、`saveLocal` を同期実行して `{ok}` を即時に返す。呼び出し側は直後に `r.ok` で画面を閉じる | `Promise<Result>` になり、12 箇所すべてで `await` が必要。**保存の完了前に画面を閉じない**（保存中の表示、二重クリックの無効化）。成功時の閉じる・エラー時の入力保持の挙動は同じにする |
| 連続操作の順序 | 同期なので自然に直列 | リポジトリ層の**書き込みキュー**でタブ内の順序を保つ。`managedRevision` の更新も、直前の結果を待って次の操作に使う |
| `dataRef` と画面の状態 | 保存成功の直後に `setData` | コミット（`oncomplete`）後に更新。書き込み中の読み取りは「書き込み前のスナップショット」 |
| 起動時の読み込み（`boot`: `loadLocal` を同期実行） | 初回の描画前に完了 | 非同期の初期化。**読み込み中は書き込み禁止の `loading` 画面**（`transactions.md` 3 章）。既存の「破損」「読み取り専用」「移行失敗」の画面は、同じ分岐を非同期の結果で出す |
| `storage` イベントによる古いタブの検知（`AppState.tsx`） | 他タブの保存で即座に編集停止 | BroadcastChannel は**通知の補助**として使うが、**正しさは `epoch`/`managedRevision` の検査**（通知が届かなくても保存は拒否される） |
| `syncProject`（GitHub 同期。すでに非同期） | スナップショットを `kv`（localStorage）に保存 | `ghSnapshots` への書き込み（トランザクション）に置き換え。遅延結果の破棄規則（`stillWanted`）を維持 |
| `crypto.randomUUID()`・ID 生成 | 同期 | 変更なし |
| 書き込み可否の試験（`AppState.tsx` の `window.localStorage.setItem(t,'1')`） | localStorage の利用可否を判定 | IndexedDB の `open` と、v0.2 の `meta.writable` の確認に置き換え。旧データの移行元としての localStorage の利用可否も別に確認 |

## 4. 既存アサーションの対応表（保存に依存する 27 件の e2e）
区分: A=直接参照のヘルパー置換、B=シード維持（移行入力）、C=障害注入の置換、D=複数タブの検査の置換、E=スナップショットのヘルパー置換、F=変更なし（保存方式に依存しない部分のみ）。「維持する検査」は、**弱めずにそのまま残す**内容。

| 既存テスト（spec: 概要） | 区分 | 維持する検査 |
|---|---|---|
| app: save failure（エラーと案内、半端に反映されない、復旧後） | C | 失敗時のエラー表示・案内、データが半端に反映されない、復旧後の保存成功 |
| app: newer schemaVersion（読み取り専用、上書きしない） | B + A | 読み取り専用表示、保存値が変わらない |
| app: corrupt data（復元/新規まで編集不可） | B + A | 編集ブロック、破損の生データが残る |
| hardening: repository change removes old cache | E | 古いキャッシュを表示しない |
| hardening: project deleted during sync | E | 遅延結果が保存されない |
| hardening: repository changed during sync | E | 古いリポジトリの結果の破棄 |
| hardening: restoring a backup purges mismatched cache | E | 復元でキャッシュ消去 |
| hardening: multiple roles/kinds/links editing | A | リンクの保持 |
| hardening: second tab stopped when another saves | D | 古いタブの編集停止と復帰 |
| hardening: stale tab cannot overwrite without storage event | D | `storage` イベントなしでも上書き不能 |
| hardening: old data shown migrated, untouched until first save | B + A | 初回保存まで旧データ不変、保存で移行コピー |
| hardening: migration failure untouched, editing blocked | B + A | 旧データ無変更、編集ブロック、生データの取得 |
| hardening: unknown newer schema read-only untouched | B + A | 同上 |
| phase1f: leaving them empty links nothing | A | 空欄でリンクなし |
| release-fixes: backup with ${label} rejected, data unchanged（パラメータ化） | B + A | 不正バックアップの拒否と既存データ不変 |
| release-fixes: stored data with problems warned, untouched | B + A | 警告・一覧・無変更・バックアップ誘導 |
| release-fixes: no warning for consistent data | B | 警告なし |
| release-fixes: blocked with a reason; sessions untouched | B + A | 理由表示、作業時間不変 |
| release-fixes: task without work sessions can be moved | B + A | 移動の成功 |
| release-fixes: warns with count, cancel changes nothing, confirm clears | B + A + E | 確認ダイアログの挙動 |
| release-fixes: case-only change keeps links | B + A | リンク保持 |
| release-fixes: project without links needs no confirmation | B + A | 確認不要 |
| release-fixes: agent cancel keeps / confirm deletes & unassigns | B + A | 削除の確認・参照の解除（v0.2 では「アーカイブ」へ変わる箇所は**新旧の挙動の差を新規テストで明示し、旧挙動の検査は旧形式のテストとして残す**） |
| release-fixes: agent with work sessions cannot be deleted | B | 削除不可 |
| release-fixes: work session cancel keeps / confirm deletes | B + A | 同上 |
| release-fixes: corrupt original copied before replace | B + A | 退避コピー |
| release-fixes: if copy cannot be kept, corrupt original NOT overwritten | B + C | 上書きしない |

- 残り 19 件（保存に依存しない e2e）と Vitest（`storage.test.ts`・`migration.test.ts` など）は、v0.1 の関数（`saveLocal`・`loadLocal`・`migrations`）が**移行の入力として残る**ため、そのまま維持する。v0.2 では、これらを**旧形式の読み取り・移行の専用モジュール**として残し、新しいリポジトリ層のテストを**追加**する（置き換えない）。
- 追加が必要な `fake-indexeddb`（Vitest 用）は**依存の追加なので家主の承認事項**。承認されない場合の代替: Playwright（実ブラウザの IndexedDB）で保存層のテストを行う（実行は遅いが依存は増えない）。2B-1a の前に決める。

## 5. 未確認
この調査は**静的な読解と `grep`** による。テストの実行による保存依存の確認（ヘルパーを差し替えた状態での 51 件の通過）は、2B-1a で行う（**未実施**）。
