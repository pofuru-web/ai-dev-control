# 承認ハッシュのテストベクトルを、Node の参照実装とは別言語（Python 標準ライブラリのみ）で検査する。
# 検査内容: (1) canonical 文字列の SHA-256 が sha256 と一致、(2) canonical を Python の json で
# 再直列化（キーはコードポイント順・空白なし・ensure_ascii=False）しても同一。
# 制約: 入力からの正準化の再実装ではなく、出力側（canonical → ハッシュ・直列化規則）の再現性の確認。
# 使い方: python3 -I tools/verification/hash-vectors-check.py docs/v0.2/hash-vectors.json （不一致があれば終了コード 1）
import hashlib
import json
import sys

d = json.load(open(sys.argv[1], encoding='utf-8'))
bad = []
for v in d['vectors']:
    if hashlib.sha256(v['canonical'].encode('utf-8')).hexdigest() != v['sha256']:
        bad.append(v['name'] + ': sha256')
    again = json.dumps(json.loads(v['canonical']), sort_keys=True, separators=(',', ':'), ensure_ascii=False)
    if again != v['canonical']:
        bad.append(v['name'] + ': canonical')
def reject_duplicates(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError('duplicate JSON key')
        obj[key] = value
    return obj


lexical = [v for v in d['rejected'] if v['name'] == 'duplicate-json-key']
if len(lexical) != 1:
    bad.append('duplicate-json-key: fixture count')
for v in lexical:
    try:
        json.loads(v['rawJson'], object_pairs_hook=reject_duplicates)
    except ValueError as exc:
        if str(exc) != 'duplicate JSON key':
            bad.append(v['name'] + ': unexpected rejection reason')
    else:
        bad.append(v['name'] + ': duplicate key accepted')

print(len(d['vectors']), 'vectors;', 'mismatches:', bad)
sys.exit(1 if bad else 0)
