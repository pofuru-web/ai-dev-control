# Phase 2B-0G レビュー対応表

## 前工程（2B-0FR 独立レビュー）の指摘
| ID | 指摘 | 対応 | 試験 | 状態 |
|---|---|---|---|---|
| FR-H01 | 退役物理名の再作成と sweepGarbage によるデータ消失 | 内部名前空間の分離（openDb/createIsolated/reclaim が内部名を拒否） | GN01 GN02 PB3 | 解消（修正前再現あり） |
| FR-H02 | 復元後に旧操作が replayed:true／実行前バックアップ復元後に再実行 | 新実行世代・履歴保持・世代つき ID | GE01-03 PB2 PB3 | 解消 |
| FR-H03 担当者 | 参照中の担当者を削除できる | 保存・削除・検証に共通規則 | GR01 PB3 | 解消 |
| FR-H03 保存値 | Infinity が null に変わる | valueProblem（保存・復元・取り込み） | GV01 PB3 | 解消 |
| F1 | deleteDocFull の総量検査なし | 変更後実測で判定 | GC02 | 解消（正味増加は再現されず。規則適用） |
| F2 | 予約領域の枯渇 | 契約として現地復元の拒否＋隔離復元＋減量の復旧経路 | GRC01 | 契約どおり成立（予約は有限: 残存 B） |
| F3 | 測定用封印が通常復元を通る | 全封印を通常入口で再検査 | GS01 | 解消 |
| F4 | 減量の拒否 | B/A 規則 | GC01 | 解消 |
| F5 | 検査前コピー | 複製・Blob の前に検査 | GB01 | 解消（実メモリ保証ではない） |
| F6 | 旧版長 ID | 調査・特性記録のみ。互換方式は未承認 | GL01 | **未解決（家主の承認待ち）** |
| F7 | レコード長検査の範囲 | 調査: 新規 ID は 256B 上限で派生レコードは余裕内。取り込み ID は F6 に依存 | — | 調査完了・F6 に連動 |

## 内部レビュー（実装者と同一セッション。正式な独立レビューではない）
担当 A（名前空間・世代・原子性）・担当 B/C（参照・保存値・封印・容量・Gate）。
| 指摘 | 重大度 | 対応 |
|---|---|---|
| 現地復元で保持した旧結果が verifySnapshot に落ちる | High | 修正: retired 印で履歴を除外、バックアップに無い結果のみ印。GE02 で再出力・再検証 |
| 復元入口で 1e999・-0・丸め整数を検査していない | High | 修正: validateBackup・importV01 に valueProblem、安全整数超を拒否。GV01 |
| freezeInput の検査と複製のずれ（getter） | Medium | 修正: 複製してから検査 |
| 新規隔離復元の世代が元 epoch と結びつかない・未来の世代 ID | Medium | 修正: header.epoch（任意）を追加し、世代タグは不一致を全て拒否 |
| reclaim* が内部名を受ける | Medium | 修正 |
| openDb の creatorToken 経由 | Low | 修正（無効化） |
| 通常封印が測定モード中に作られた場合 | Low-Med | 修正: 全封印を再検査。GS01 |
| verifySnapshot の revision author・主キー・draft/ended 重複 | Medium | 修正 |
| GC02 の tight が実行されない | Medium-High | 修正: tight を先に実行し縮小成功を必須化 |
| GV01 の網羅（reviseDoc・approve・リンク等） | Medium | 一部対応（復元入口の値検査を追加）。reviseDoc・approve への値試験は残存 C |
| openPhysical / deleteDb が lib で未保護 | Medium | 未修正: 内部 API。製品ビルドでの非公開化は設計課題（B/C） |
| endedDrafts が復元で置換される（終了済みセッションの復活） | Low | 未修正 残存 C |
| 同値操作（A=B）の拒否 | Low | 仕様どおり（保守的） |
| importV01 の参照検査（assignee）が旧版パーサ依存 | Medium | 未修正 残存 C（F6 と同じ取り込み設計課題） |
| PB3 の網羅（容量・封印・復元側の値） | Low | 残存 C |
