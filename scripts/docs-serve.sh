#!/bin/sh
# The built docs behind the production nginx configuration, on http://localhost:8080.
set -e
html="${RUNNER_TEMP:-$(mktemp -d)}/html"
mkdir -p "$html"
cp -r site/dist "$html/docs"
cp public/robots.txt public/llms.txt "$html/"
echo app > "$html/index.html"
echo missing > "$html/404.html"
docker run -d --name web -p 8080:8080 -v "$PWD/nginx.conf:/etc/nginx/nginx.conf:ro" -v "$PWD/security-headers.conf:/etc/nginx/security-headers.conf:ro" -v "$html:/usr/share/nginx/html:ro" alpine:3.21 sh -c "apk add --no-cache nginx nginx-mod-http-brotli >/dev/null && nginx -g 'daemon off;'"
for _ in $(seq 60); do
  if curl -sf -o /dev/null http://localhost:8080/; then exit 0; fi
  sleep 1
done
exit 1
