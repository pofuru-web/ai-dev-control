# Phase 2B-0HR 指摘事項（対象 HEAD 2eead15a654e32c557aa4956d85ac4fc4475b424）

凡例: **RUN**=隔離コピー（Chromium・合成データ）で実行して再現／**TRACED**=コードからの確認のみ。反証コードとログは `counterexamples/`（A-*=名前・世代・履歴・下書き担当、C-*=値・ID・容量・復元担当）。リポジトリは未変更。指摘は修正していない。

## High（1 件）
### H-1 `saveDraft` が falsy な非 null の `docId`（`''`・`0`・`false`）を受理し、直後から全バックアップが復元不能になる（RUN: C-14）
- 対象: `lib/store.mjs` `saveDraft`（`if (docId) … else if (baseRevNo != null)`）／`verifySnapshot` の下書き検査（`d.docId == null` 分岐）
- 関連契約: 通常保存に成功した状態は、検証・出力・検証・復元・再出力が通ること（H-G04・H-G05、完了条件 #16〜#18・#23）。0GR の「通常保存できるが復元できない主キー／参照」と同じクラス。
- 再現: `repo.saveDraft({sessionId, docId:'' | 0 | false, title, body})` → `ok`。`verifyAll` は `draft_doc_missing`、`exportBackup` は ok だが、その出力の `validateBackup` が `integrity`、現地復元も `integrity`。
- 期待: `bad_input`（または null 正規化）で拒否。実測: 上記。`null`/`undefined` は正常。
- 影響: 通常の 1 回の保存で、以後の全バックアップが復元できない（データは DB 内に残るが、バックアップ契約が破綻）。
- 推奨: `docId` は `null`/未指定または空でない文字列に限定。`title`・`body` の型検査も追加。回帰試験を追加。工程: 試作の最小修正（A: 技術試作の終了前）。

## Medium（6 件）
### M-1 512 バイト上限が、復元された長い `docId` から派生する ID を覆わず、「出力できるが自身の復元が拒否される」状態を作れる（RUN: C-01・C-01b）
- 対象: `store.mjs` `MAX_DERIVED_ID_BYTES`／`DERIVED_ID_KEYS`、`reviseDoc` のリンク ID `${docId}:${revNo}:${i}`、`deleteDocFull` の `'evdel/' + docId`。
- 再現: `docId` が 507〜512 バイトの復元ファイルは検証を通る（513 は拒否）。その DB で `deleteDocFull` を実行すると `evdel/<docId>` が 513 バイト以上になり、自身の出力が `id_too_long` で検証失敗（507 以上）。`reviseDoc` でリンクを作ると 509 以上で同様。
- 追加承認の条件（「派生 ID によって出力不能な状態を作らない」）に**反する**。アプリ自身が生成する ID は問題ない（最大約 245 バイト。C-06 で 300〜200,000 バイトの互換 ID を含む全ライフサイクルが成立）。トリガーは「507〜512 バイトの `docId` を含む外部ファイル」のみ。安全側に停止（復元は DB 不変）。
- 推奨: `documents.id` を 256 バイトで制限、または派生 ID ごとに自身の式で上限を適用。

### M-2 `evrestore/…` 衝突回避の `+` 連結が 512 バイトを超え得る（RUN: C-02）
- 対象: `lib/backup.mjs` `applyRestore`（`while (events.get(eid)) eid += '+'`）。
- 再現: `evrestore/2/101`、`evrestore/2/101+`… を含む有効な復元ファイルを復元すると、新しい復元イベント ID が 513 バイト以上になり、そのアプリ出力が `id_too_long` で検証できない。
- 推奨: 有界な採番（例: 連番）に変更するか、衝突時は復元を拒否。

### M-3 終了前のバックアップを現地復元すると、現在の終了記録が失われ、下書きは保存も終了もできない行として残る（RUN: A-06）
- 対象: `backup.mjs`（終了記録は、バックアップに同 ID の下書き本体が無い場合のみ保全）。関連: INV-H04「現在の終了記録は復元で失わない」、S-06。
- 再現: 下書き D を保存→出力→`endDraft(D)`→出力を現地復元。`drafts` に D が復活し `endedDrafts` は空。`saveDraft(D)`・`endDraft(D)` はいずれも `stale_session`（保存は塞がれるが、終了の事実が消え、行を API で除去できない）。新規隔離復元でも同様（`foreign_session`）。
- 評価: 書き込みの復活は防がれている（S-06 の主旨は維持）が、内容の復活と「終了済み」の事実の消失があり、保全契約（INV-H04・§15 の「終了履歴の保全」）に反する。
- 推奨: 終了記録は常に保持し、バックアップ側の同 ID の下書き行は復元で取り込まない（または取り込んで終了済みとして扱う）。

### M-4 細工したファイルの `header.epoch` で世代の空間を使い切り、以後の復元を永続的に不能にできる（RUN: A-07）
- 対象: `backup.mjs`（`header.epoch` は正の安全整数であることだけ検査）、`planSeqs`／`canAdvance`。
- 再現: 出力の `header.epoch` を `MAX_SAFE_INTEGER - 1` にしてフッターを再計算し現地復元 → 成功し epoch が上限になる。以後、現地復元・その DB の出力の隔離復元ともに `sequence_exhausted`。通常書き込みは可。
- 影響: ダイジェストは自己計算で真正性を担保しないため、壊れた/細工されたファイル 1 つで復元不能になる。S-03（枯渇時の安全停止）は守られているが、枯渇を外部入力で誘発できる。
- 推奨: 復元ごとの epoch 増分に上限、または現在値＋小さな余裕を超える `header.epoch` を拒否。

### M-5 大文字小文字違いの dbId で、終了済みセッションの保存ガードを回避できる（RUN: A-04）
- 対象: `store.mjs` の ID 正規表現（`i` フラグ）と、終了記録の完全一致検索。
- 再現: `s1.<dbId>.x` を保存→終了→小文字は `session_ended`。dbId を大文字にした同一セッション ID は保存でき、生きた下書きが生じる。
- 影響: S-06 の「終了済みを復活させない」が、ID の別名で回避される（意図的な ID 構築が必要）。操作 ID でも同様の別名が作れるが、派生 ID の衝突で二重適用は起きない。ただし拒否コードが `0`（`run()` が数値 `e.code` を優先。A-05）。
- 推奨: dbId は小文字の正規形のみ受理（`i` フラグ除去・`=== st.dbId`）。`run()` は文字列の `e.name` を優先。

### M-6 `opResults` 行の形状を検査せず、旧世代の行は対象の存在確認も免除されるため、捏造した履歴を取り込め、検証が例外を投げ得る（RUN: A-07）
- 対象: `store.mjs` `verifySnapshot`（旧世代＝現在 epoch より前の行、または `retired:true` の行は対象確認を免除。形状検査なし）。
- 再現: `kind:'doc.create'`・存在しない `docId`・`epoch:1`、`header.epoch=5` の行が検証・復元を通り、`opResult()` が「作成された」と答える。`kind:{a:1}`・`fingerprint:7`・`result:'str'` の旧世代の行も受理。`kind:5`（現行世代の行）では `validateBackup` が `TypeError` を投げる。
- 評価: 今回の承認（「旧世代の履歴の保存値・参照・容量の安全性検査は維持」）のうち、**値・キー・サイズは検査されている**（免除は対象存在確認のみ）が、「履歴として正当な削除済み対象への参照」と「単なる不正参照」を区別していない（免除が過広）。形状検査と例外安全性が欠ける。再実行はされない（epoch が常に現在より前）。
- 推奨: 行の形状検査（kind は既知集合、fingerprint は文字列、result はオブジェクトと必須項目）、墓標つきの削除済み対象は許容・それ以外は拒否、`verifySnapshot` の try/catch。

## Low
- L-1（RUN: A-01）中止された upgrade（`onCreated` 後に例外）で `abandonPlain` が走らず、幻の通常確保が残る。後続の隔離作成は `target_exists`。TTL 超過時の `reclaimStale` が退役の印を書き `openDb` が `NameRetired` になり得る。
- L-2（TRACED）`claimedAt` を再 open で更新しないため、古い確保の回収が新しい opener と競合し得る（40 通りの交錯では再現せず。A-03）。`reclaimStale` は呼び出し側が `now`・`ttlMs` を渡せる。
- L-3（RUN: A-02）低水準 `catalog.claim`／`claimPlain` は `adc-catalog` を拒否しない（公開入口は全て拒否。`store.run` は公開。A-11: 公開の `openDb(隔離の論理名)` が未公開の隔離 DB の生のハンドルを返し、`store.run` で lifecycle を書き換えられる＝同一オリジンの API 誤用）。
- L-4（TRACED）カタログ接続はブラウザの強制クローズ後に再接続しない。
- L-5（RUN: A-09）履歴・終了記録を削除する API が無く、履歴で現地復元が容量超過になり得る（`restoreIntoFresh` が逃げ道）。
- L-6（RUN: C-08）現地復元は 16MiB で判定し（15.75MiB の書き込み上限ではない）、復元イベント約 100 バイト分で境界のファイルが現地復元できない（隔離復元は可）。
- L-7（RUN: C-11・C-13）`importV01` は重複主キーを拒否せず最後の行が勝つ（`counts` は 2 件のまま）。実旧版パーサは重複を拒否する。
- L-8（RUN: C-07・C-10）`templates.id`・`counters.key` は復元で無制限、`projects`/`agents`/`tasks`/`workSessions` の ID は 8MiB 行まで（S-04 の互換どおり）。文書の「バックアップ経由で新規の長い ID を作れない」は過大な表現。
- L-9（RUN: C-05b）約 1,900 階層以上の入れ子で `code:0` や `RangeError`（`{ok:false}` 契約の破れ。状態は壊れない）。
- L-10（RUN: C-03・C-04）継承プロパティ・シンボルキーは暗黙に落ち（`symbol_key` 検査は到達不能）、`createDoc(null)` は例外、バックアップ行の余分なトップレベルキーは無視される。
- L-11（TRACED）`testOnly`・`measurement` が通常の export（本実装前に分離が必要）。
- L-12（TRACED）257〜512 バイトの復元済み下書き ID は `saveDraft`/`endDraft` が `id_too_long` で拒否するため終了できない。
- L-13 実測の独立測定は 1 回のみ。他ブラウザ・実機は未実施。
