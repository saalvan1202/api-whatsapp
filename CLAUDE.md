# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Evolution API (v2.3.8) is a multi-tenant REST API for WhatsApp built with Node.js 20+, TypeScript, Express and Prisma. One server hosts many WhatsApp "instances", each backed by one of three channel providers (Baileys/WhatsApp Web, Meta Business API, or the custom "Evolution" channel), with pluggable chatbot, event and storage integrations.

**Always respond to the user in Spanish.** (The upstream `.cursor/rules` and `AGENTS.md` ask for PT-BR; this user prefers Spanish.)

## Commands

```bash
npm run dev:server   # tsx watch ./src/main.ts (hot reload)
npm start            # tsx ./src/main.ts
npm run build        # tsc --noEmit && tsup  -> dist/
npm run start:prod   # node dist/main

npm run lint         # eslint --fix on src
npm run lint:check   # eslint, no fix
npm run commit       # commitizen (Conventional Commits enforced by commitlint + husky)
```

Database (all wrapped by `runWithProvider.js`, which reads `DATABASE_PROVIDER` from `.env`, defaulting to `postgresql`, and substitutes it into the command):

```bash
npm run db:generate          # prisma generate for prisma/<provider>-schema.prisma
npm run db:deploy:win        # Windows; db:deploy on Unix/Mac
npm run db:migrate:dev:win   # Windows; db:migrate:dev on Unix/Mac
npm run db:studio
```

- Providers: `postgresql`, `mysql`, `psql_bouncer` (uses its own schema but reuses `postgresql-migrations`).
- `prisma/migrations/` is a temporary copy of `prisma/<provider>-migrations/`. New migrations must end up in the provider folder; the Unix `db:migrate:dev` copies them back, the `:win` variant does **not** — copy manually. Schema changes must be made in both `postgresql-schema.prisma` and `mysql-schema.prisma` (and `psql_bouncer-schema.prisma`).

Local infra: `docker-compose -f docker-compose.dev.yaml up -d` (Redis, Postgres, etc.).

Tests: there is no test suite. `npm test` points to `./test/all.test.ts`, which does not exist in this checkout. Validate changes with `npm run build` (type check) plus manual testing against a running server.

## Architecture

### Composition root
`src/api/server.module.ts` is a hand-written DI container: it instantiates every singleton (`prismaRepository`, `cache`, `waMonitor`, all services/controllers, `eventManager`, chatbot controllers) and exports them. Routers and services import these singletons directly from `@api/server.module`. A new controller/service must be wired here.

`src/main.ts` boots Express, mounts `src/api/routes/index.router.ts` at `/`, and starts HTTP/HTTPS.

### Request flow
`routes/*.router.ts` (extend `RouterBroker` in `src/api/abstract/abstract.router.ts`) → `dataValidate({ request, schema, ClassRef, execute })` → controller → service.
- `dataValidate` merges `req.params` (`:instanceName`) and query into an `InstanceDto`, copies the body into a new DTO instance, validates it with a JSONSchema7 schema from `src/validate/`, and throws `BadRequestException` with the schema `description` on failure.
- Guards in `src/api/guards/` (`authGuard` = `apikey` header, global or per-instance token; `instanceExistsGuard`/`instanceLoggedGuard`) are applied in `index.router.ts`.
- DTOs are plain classes (no class-validator); validation is JSONSchema7 only.

### Instance lifecycle
- `WAMonitoringService` (`src/api/services/monitor.service.ts`, exported as `waMonitor`) holds the in-memory map `waMonitor.waInstances[instanceName]`, loads instances from DB/Redis/provider files on startup, and handles cleanup/deletion. Almost every controller resolves its instance via `waMonitor.waInstances[instance.instanceName]`.
- `ChannelController.init()` (`src/api/integrations/channel/channel.controller.ts`) picks the implementation by `instance.integration` (`Integration` enum in `src/api/types/wa.types.ts`): `BaileysStartupService`, `BusinessStartupService` (Meta), `EvolutionStartupService`.
- All three extend `ChannelStartupService` (`src/api/services/channel.service.ts`), which holds shared state (settings, chatwoot, proxy, etc.) and `sendDataWebhook()`. Messaging endpoints (`sendText`, `fetchProfile`, …) are implemented per provider; a feature added to one usually needs a counterpart (or a `BadRequestException('Method not available…')`) in the others.
- Baileys session auth state can live in Prisma, Redis or the "provider files" service (`src/utils/use-multi-file-auth-state-*.ts`, `src/api/provider/sessions.ts`).

### Outbound events
`ChannelStartupService.sendDataWebhook()` → `eventManager.emit()` (`src/api/integrations/event/event.manager.ts`), which fans out to every transport: websocket, rabbitmq, nats, sqs, webhook, pusher, kafka. Each transport lives in `src/api/integrations/event/<name>/` and decides itself (global env config + per-instance DB config) whether to send. Adding a transport = new folder + register in `EventManager` + event router/schema.

### Chatbots
`ChatbotController.emit()` (`src/api/integrations/chatbot/chatbot.controller.ts`) is called by the channel services for incoming messages and forwards to each bot controller (evolutionBot, typebot, openai, dify, n8n, evoai, flowise). Those extend `BaseChatbotController` / `BaseChatbotService` (`base-chatbot.*.ts`), which implement trigger matching (`src/utils/findBotByTrigger.ts`), sessions, keyword pause/resume, debounce and settings. Each bot folder follows `controllers/ dto/ routes/ services/ validate/`. Chatwoot is a separate, larger integration (its own service, cache, and import utilities) not driven by the base classes. `OpenaiService` is injected into other bots for Whisper audio transcription.

### Config, cache, storage
- `src/config/env.config.ts`: typed `configService.get<T>('SECTION')` over env vars (see `.env.example`).
- `src/cache/`: `CacheEngine` selects Redis or node-cache (local); separate cache namespaces for `instance`, `baileys`, `chatwoot`.
- `src/api/integrations/storage/s3/`: S3/MinIO media storage.
- Path aliases (tsconfig): `@api/*`, `@cache/*`, `@config/*`, `@exceptions`, `@libs/*`, `@utils/*`, `@validate/*`.

## Conventions

- Prettier: 2 spaces, single quotes, semicolons, trailing commas, 120 cols. Imports sorted by `simple-import-sort` (fixed by `npm run lint`).
- File naming `feature.kind.ts` (e.g. `whatsapp.baileys.service.ts`, `sendMessage.router.ts`).
- Throw exceptions from `@exceptions` (`BadRequestException`, `NotFoundException`, …) rather than returning error objects.
- Keep code compatible with both PostgreSQL and MySQL (no provider-specific raw SQL without a fallback).
- Detailed per-layer rules live in `.cursor/rules/` (`core-development.mdc`, `project-context.mdc`, `specialized-rules/*.mdc`) and `AGENTS.md`; consult the relevant one when adding a controller, service, DTO, route, validation schema or integration.
- `patches/` is applied by `patch-package` on `postinstall` — don't remove it when touching dependencies.

## Repository quirks

- `evolution-api-2.3.8/` inside the repo root is a nested duplicate of the project; edit the top-level `src/`, not the copy.
- `evolution-manager-v2/` is an (empty here) git submodule for the web manager UI; `manager/dist` is the prebuilt manager served by the API.
