# Phase 2B-0I 評価表

凡例: 達成 / 条件付き達成 / 未達 / 未検証 / 対象外。根拠は `phase-2b0i-results.md` と `tools/prototype/phase-2b0/results/*-2b0i.json`。

| 区分 | 項目 | 評価 | 根拠 |
| --- | --- | --- | --- |
| 修正 | I-H01 世代枯渇・未来世代履歴 | 達成 | ID01, IC02, I-G04 |
| 修正 | I-M01 ID の型・空値 | 達成 | IA01〜IA03, I-G01 |
| 修正 | I-M02 派生 ID の有界化 | 達成 | IB01, IB02, I-G02 |
| 修正 | I-M03 終了記録の保全 | 達成 | IC01, IC02, I-G03 |
| 修正 | I-M04 DB 識別子の別表記 | 達成 | IE01, I-G05 |
| 修正 | I-M05 旧世代履歴の検査 | 達成 | IA02, I-G06 |
| 修正 | I-M06 全入口の異常入力 | 達成 | IA01, PB5, I-G07 |
| 評価 | I-L01〜I-L13 | 条件付き達成 | 修正 4 件・後続 9 件（結果 §6） |
| Gate | H-G01〜H-G09 | 達成 | 全 met |
| Gate | I-G01〜I-G08 | 達成 | 全 met |
| Gate | 採用 Gate 1〜3 | 達成 | pass（緩和なし） |
| 試験 | 全件 132 pass / 0 fail | 達成 | chromium-2b0i.json |
| 試験 | PBT 追加・回帰シード | 達成 | pbt-*-seeds-2b0i.json |
| 試験 | 修正前後の比較 | 達成 | pre-fix/2b0i-*.json |
| 品質 | Vitest・純ロジック・Playwright・build・tsc・eslint | 達成 | quality-2b0i.json |
| 互換 | 旧版長 ID の維持 | 達成 | IG01 |
| 互換 | バックアップ header への dbId 追加 | 条件付き達成 | オーナー確認が必要（HB01） |
| 容量 | 16MiB・128MiB 予算・方式 C | 達成 | capacity-2b0i.json |
| 設計 | 履歴・終了記録の削除 | 対象外 | 設計 issue へ（未実装） |
| 独立性 | Codex 独立再レビュー | 未検証 | 2B-0IR で実施予定 |
| 範囲 | 製品 src・依存・設定の不変 | 達成 | 差分なし |
| 禁止 | M2・PR・tag・main・Netlify・Phase 2B-1・採用決定 | 達成（実施せず） | — |
| 資料 | 承認記録・指示書・契約・無効入力表・レビュー応答・Codex 依頼書 | 達成 | docs/v0.2 |
| 資料 | 2B-0HR 反例の harness | 未検証 | 未入手（結果 §7） |
| 引継 | ハンドオフ ZIP | 達成 | docs/v0.2/handoff/ |

54 項目の完了チェックリストは上表に統合した（不足分は最終報告 C で個別に列挙する）。

> **更新（2026-12-11）**: 完了条件 54 項目の個別評価（達成 41／条件付き達成 13）・Gate・S/P 再評価・30 問/12 問への回答は `phase-2b0i-completion-results.md` に移した。上の約 25 行の集約表は初回報告時点のもので、判定の差分は同書 §4 に記載。
