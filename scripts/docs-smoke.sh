#!/bin/sh
base=${1:-http://localhost:8080}
fail=0
check() {
  code=$(curl -s -o /dev/null -w '%{http_code}' "$base$1")
  if [ "$code" != "$2" ]; then echo "FAIL $1: $code, expected $2"; fail=1; else echo "ok   $1 $code"; fi
}
check / 200
check /index.html 301
check /robots.txt 200
check /llms.txt 200
check /docs 301
check /docs/ 200
check /docs/zh-cn/ 200
check /docs/parts/ics/ne555/ 200
check /docs/zh-cn/parts/ics/ne555/ 200
check /docs/parts/ics/ne555 301
check /docs/sitemap-index.xml 200
check /docs/llms.txt 200
check /docs/llms-full.txt 200
check /docs/no-such-page/ 404
check /docs/zh-cn/no-such-page/ 404
check /no-such-file.txt 404
curl -s "$base/docs/no-such-page/" | grep -q 'name="robots" content="noindex"' || { echo "FAIL docs 404 page is not the docs one"; fail=1; }
exit $fail
