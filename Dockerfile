# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app
RUN corepack enable

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY admin/package.json ./admin/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY etc ./etc
COPY flows ./flows
COPY conversation-skills ./conversation-skills
COPY admin ./admin
RUN pnpm run build:server && pnpm --filter convo-admin build

FROM base AS api-prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY admin/package.json ./admin/package.json
RUN pnpm install --prod --frozen-lockfile

FROM base AS api-runtime
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=api-prod-deps /app/package.json ./package.json
COPY --from=api-prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/flows ./flows
COPY --from=build /app/conversation-skills ./conversation-skills
COPY --from=build /app/etc ./etc
EXPOSE 3000
CMD ["node", "dist/src/server.js"]

FROM api-runtime AS init-runtime
CMD ["node", "dist/src/db/create-tables.js"]

FROM nginx:1.27-alpine AS admin-static
COPY docker/nginx/admin.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/admin/dist /usr/share/nginx/html
