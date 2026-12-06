// 合成サンプル（実データではない）。開発文書に近い構造: 見出し・表・コードブロック・チェックリスト・入れ子・日本語・単一改行。
export const samples = {
  instruction: `# 開発指示書 #12: 画面の改修（合成）

## 1. 目的
一覧画面の表示を改善する。
単一の改行も、日本語の文書では改行として扱う。

## 2. 作業内容
- [ ] 検索欄を追加する
- [x] 既存の並び順を維持する
  - 入れ子の項目 1
  - 入れ子の項目 2
    - さらに深い項目

## 3. 受入条件
| 項目 | 条件 | 確認方法 |
|---|---|---|
| 表示 | 100 件で 1 秒未満 | 手動 |
| 検索 | 日本語で一致する | **自動** |

\`\`\`bash
npm run lint && npm test
\`\`\`

> 注意: 既存データは変更しない。
`,
  report: `# A. 作業対象\nブランチ: \`feature/x\`\n\n# B. 作業内容\n1. 設計を修正した\n2. テストを追加した\n   - Vitest 240 件\n\n| 区分 | 件数 |\n|---|---|\n| 実測 | 12 |\n| 推計 | 3 |\n\n- [x] lint\n- [ ] E2E（未実施）\n\n詳細は [設計書](https://example.com/design) を参照。\n`,
  review: `## 指摘\n\n### F-01 | High\n問題: 古いタブが保存できる。\n修正案: \`epoch\` を検査する。\n\n~~取り下げた指摘~~ と *斜体* と **強調**。\n\n---\n\n最終判定: 条件付き\n`,
  handover: `# 開発引き継ぎ書\n\n## 現在の状態\n- 完了: 2A-3\n- 次: 2B-0\n\n## 未解決\n| ID | 内容 |\n|---|---|\n| R-06 | 原票未取得 |\n\n\`\`\`json\n{"phase": "2A-3", "ok": true}\n\`\`\`\n`,
  unsupported: `脚注[^1] と 定義リスト\n用語\n: 定義\n\n[^1]: 脚注本文\n\n<details><summary>HTML</summary>中身</details>\n\n数式 $a^2+b^2=c^2$\n`,
};
// 攻撃・危険な入力。期待: 実行可能な要素・外部読み込み・危険な href が出力に現れないこと。
export const attacks = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<iframe src="https://evil.example"></iframe>',
  '<a href="javascript:alert(1)">x</a>',
  '[x](javascript:alert(1))',
  '[x](JaVaScRiPt:alert(1))',
  '[x](&#106;avascript:alert(1))',
  '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
  '[x](vbscript:msgbox(1))',
  '[x](//evil.example/path)',
  '[x](http://insecure.example)',
  '[x](https://user:pass@evil.example/)',
  '![img](https://evil.example/track.png)',
  '![img](x" onerror="alert(1))',
  '<svg onload=alert(1)>',
  '<style>@import url(https://evil.example/x.css)</style>',
  '<link rel="stylesheet" href="https://evil.example/x.css">',
  '<form action="https://evil.example"><input name=a></form>',
  '[x](https://example.com "title\\" onmouseover=alert(1)")',
  '`<script>alert(1)</script>`',
  '```\n<script>alert(1)</script>\n```',
  '| a |\n|---|\n| <img src=x onerror=alert(1)> |',
  '<https://evil.example>',
  'https://evil.example/auto-link',
];
