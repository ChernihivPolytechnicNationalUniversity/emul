FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable && apk add --no-cache git
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/shared/package.json backend/shared/
COPY backend/api/package.json backend/api/
COPY backend/worker/package.json backend/worker/
COPY site/package.json site/
RUN pnpm install --frozen-lockfile
COPY . .
# The editor's symbol index per chip, and the debugger's ST sources and peripheral register maps,
# from the same pinned ST sources the worker compiles against.
RUN sh backend/worker/toolchain/stage-st.sh /tmp/st && pnpm symbols /tmp/st public/symbols \
  && pnpm st-sources /tmp/st public/st && pnpm peripherals /tmp/st public/peripherals && rm -rf /tmp/st
RUN pnpm build && pnpm --filter emul-site build

FROM alpine:3.21
RUN apk add --no-cache nginx nginx-mod-http-brotli
COPY nginx.conf /etc/nginx/nginx.conf
COPY security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/site/dist /usr/share/nginx/html/docs
USER nginx
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
