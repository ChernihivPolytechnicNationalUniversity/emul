#!/bin/sh
# What a change since $1 can break, as GitHub outputs. An unknown base means everything.
base=$1
echo "base=$base"
if ! files=$(git diff --name-only "$base" HEAD 2>/dev/null) || [ -z "$files" ]; then
  printf 'code=true\nsite=true\ncompilers=true\n'
  exit
fi
any() { echo "$files" | grep -qE "$1" && echo true || echo false; }
always='^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.github/|scripts/ci-)'
echo "code=$(echo "$files" | grep -qvE '\.md$|^docs/|^\.github/assets/|^LICENSE$' && echo true || echo false)"
echo "site=$(any "$always|^(site|src|shared|public)/|^nginx\.conf|^security-headers\.conf|^scripts/(docs|model-dates)")"
echo "compilers=$(any "$always|^(backend|firmware)/|^src/(project|mcu|net|debug)/|^tests/(compilers/|lib/(cubemx|nucleo-l476rg|esp8266|board-bench|debug-session|network-bench))")"
