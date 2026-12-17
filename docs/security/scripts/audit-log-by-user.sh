#!/usr/bin/env bash
# 管理画面の本番の監査ログ（[AUDIT][REQUEST]）から、指定した users.id ごとの操作を数える（読み取りだけ）。
# 特権アクセスの四半期ごとの見直し（Notion「既存機能の点検の手順」）で使う。
#
#   docs/security/scripts/audit-log-by-user.sh --users 12,34,56 [--days 90]
#
# 出力（タブ区切り）:
#   summary <user_id> <件数> <最後のリクエスト（UTC）>
#   path    <user_id> <件数> <メソッド> <パス>      … 件数の多い順。業務外の閲覧がないかを見るのに使う
#
# - ロググループ /aws/lambda/mngV*-prod は 150 本を超えるので、Logs Insights の上限（1 回 50 本）に合わせて分けて流す
# - 監査ログの保存期間は 180 日。それより前は出ない
# - 結果に個人の名前・メールアドレスは出ない（パスに顧客の ID が入る）。結果は Slack・Jira に生で貼らず、
#   件数と判断だけを「点検・見直しの記録」に書く
set -euo pipefail

USERS=""
DAYS=90
while [ $# -gt 0 ]; do
  case "$1" in
    --users) USERS="$2"; shift 2 ;;
    --days) DAYS="$2"; shift 2 ;;
    *) echo "不明な引数: $1" >&2; exit 1 ;;
  esac
done
if ! [[ "$USERS" =~ ^[0-9]+(,[0-9]+)*$ ]]; then
  echo "--users に users.id をカンマ区切りで渡す（例: --users 12,34）" >&2
  exit 1
fi

REGION=ap-northeast-1
END=$(date +%s)
START=$(( END - DAYS * 86400 ))
QUERY="filter message = \"[AUDIT][REQUEST]\" and user_id in [${USERS}]
| stats count(*) as n, max(@timestamp) as last_at by user_id, method, path
| limit 10000"

GROUPS_FILE=$(mktemp)
ROWS_FILE=$(mktemp)
trap 'rm -f "$GROUPS_FILE" "$ROWS_FILE"' EXIT

aws logs describe-log-groups --region "$REGION" --log-group-name-prefix /aws/lambda/mngV \
  --query 'logGroups[].logGroupName' --output text | tr '\t' '\n' | grep -- '-prod$' > "$GROUPS_FILE"
echo "ロググループ $(wc -l < "$GROUPS_FILE" | tr -d ' ') 本・過去 ${DAYS} 日を見る" >&2

split -l 50 "$GROUPS_FILE" "${GROUPS_FILE}.part."
for part in "${GROUPS_FILE}".part.*; do
  # shellcheck disable=SC2046
  qid=$(aws logs start-query --region "$REGION" --start-time "$START" --end-time "$END" \
    --log-group-names $(cat "$part") --query-string "$QUERY" --query queryId --output text)
  for _ in $(seq 1 90); do
    res=$(aws logs get-query-results --region "$REGION" --query-id "$qid")
    status=$(echo "$res" | jq -r .status)
    case "$status" in
      Complete) break ;;
      Failed|Cancelled|Timeout) echo "問い合わせが ${status} で止まった" >&2; exit 1 ;;
    esac
    sleep 2
  done
  [ "$status" = Complete ] || { echo "3 分待っても終わらなかった" >&2; exit 1; }
  echo "$res" | jq -r '.results[] | (map({(.field): .value}) | add) | [.user_id, .n, .last_at, .method, .path] | @tsv' >> "$ROWS_FILE"
  rm -f "$part"
done

# ロググループの分け方をまたいで、user_id ごとにまとめる
awk -F'\t' '
  { n[$1] += $2; if ($3 > last[$1]) last[$1] = $3; key = $1 "\t" $4 "\t" $5; p[key] += $2 }
  END {
    for (u in n) print "summary\t" u "\t" n[u] "\t" last[u]
    for (k in p) { split(k, a, "\t"); print "path\t" a[1] "\t" p[k] "\t" a[2] "\t" a[3] }
  }' "$ROWS_FILE" | sort -t$'\t' -k1,1r -k2,2n -k3,3nr
