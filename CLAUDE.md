# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Evolution API Lite (v2.x): a REST API for WhatsApp connectivity, a stripped-down fork of Evolution API. It keeps only connectivity (Baileys / WhatsApp Web, Meta Cloud API, and a generic "Evolution" channel) plus event delivery. It leaves out the chatbot integrations (Typebot, Chatwoot, OpenAI…) and audio conversion. TypeScript + Express + Prisma.

## Commands

```bash
npm run dev:server      # dev server with respawn (ts-node-dev + tsconfig-paths)
npm run start           # run once from source
npm run build           # tsc --noEmit (type check) then tsup -> dist/
npm run start:prod      # node dist/main
npm run lint            # eslint --fix on src
npm run lint:check      # what CI runs (with db:generate + build)

npm run db:generate     # prisma generate for the active provider
npm run db:deploy       # apply migrations (use db:deploy:win on Windows)
npm run db:migrate:dev  # create a new migration (db:migrate:dev:win on Windows)
npm run db:studio
```

- There is no test suite: `npm run test` points to `test/all.test.ts`, which does not exist. Check changes with `lint:check` and `build`.
- `db:*` scripts go through `runWithProvider.js`, which reads `DATABASE_PROVIDER` from `.env` (`postgresql` or `mysql`, default `postgresql`) and puts it in place of the `DATABASE_PROVIDER` token. Each provider has its own schema (`prisma/<provider>-schema.prisma`) and migrations folder (`prisma/<provider>-migrations/`). `prisma/migrations/` is a temporary copy. A schema change has to be made in **both** provider schemas, with migrations for each.
- Runtime config is all env vars (see `.env.example`), parsed in `src/config/env.config.ts` and read with `configService.get<Type>('SECTION')`.
- Docker: the image runs `Docker/scripts/deploy_database.sh`, then `start:prod`. `docker-compose.yaml` / `Docker/*` hold the supporting services (postgres, mysql, redis, rabbitmq, minio).

## Code style

Prettier: single quotes, semicolons, trailing commas, 120 columns. ESLint enforces `simple-import-sort` and `no-unused-vars`. Use the path aliases from `tsconfig.json` (`@api/*`, `@config/*`, `@utils/*`, `@validate/*`, `@cache/*`, `@exceptions`) instead of long relative imports. TS runs with `strict: false`.

## Architecture

**Bootstrap** (`src/main.ts`): Sentry instrumentation is imported first, then Prisma connects, the Express middleware and the root router (`src/api/routes/index.router.ts`) are registered, the global error handler returns `{status, error, response:{message}}` (and can POST errors to `WEBHOOK_EVENTS_ERRORS_WEBHOOK`), `eventManager.init(server)` runs, and `waMonitor.loadInstance()` reconnects the stored instances.

**Manual DI** (`src/api/server.module.ts`): every service and controller is a module-level singleton created here (`waMonitor`, `prismaRepository`, `cache`, `baileysCache`, the controllers, `eventManager`). Routers and guards import these singletons directly. There is no DI framework.

**Request flow**: router → guards → `RouterBroker.dataValidate` → controller → per-instance channel service.
- Routers extend `RouterBroker` (`src/api/abstract/abstract.router.ts`). `routerPath('sendText')` produces `/sendText/:instanceName`. `dataValidate` merges params, query and body into an `InstanceDto` plus a DTO instance, checks it against a JSON Schema from `src/validate/*.schema.ts` (re-exported by `validate.schema.ts`), then calls `execute`.
- Guards (`src/api/guards`): `instanceExistsGuard`, `instanceLoggedGuard`, then `authGuard.apikey`. The `apikey` header must match either the global `AUTHENTICATION_API_KEY` or that instance's token in the DB.
- Controllers are thin. They look up `waMonitor.waInstances[instanceName]` and call methods on that channel service.

**Instances and channels**: `WAMonitoringService` (`src/api/services/monitor.service.ts`) holds the in-memory map `waInstances` of instance name → channel service. It loads instances at startup from Redis, the DB, or the session provider, and handles cleanup/removal. `ChannelController.init` (`src/api/integrations/channel/channel.controller.ts`) picks the implementation by `integration`:
- `WHATSAPP-BAILEYS` → `BaileysStartupService` (`integrations/channel/whatsapp/whatsapp.baileys.service.ts`, the largest and most important file; uses the `EvolutionAPI/Baileys` fork from GitHub)
- `WHATSAPP-BUSINESS` → `BusinessStartupService` (Meta Cloud API; requires a token)
- `EVOLUTION` → `EvolutionStartupService`

All three extend `ChannelStartupService` (`src/api/services/channel.service.ts`), which holds the shared logic: settings, proxy, webhook dispatch (`sendDataWebhook`), and fetching contacts, messages and chats from Prisma.

**Baileys auth state** (`defineAuthState`): the first enabled option wins. (1) The external session provider (`PROVIDER_ENABLED`, `src/api/provider/sessions.ts`). (2) Redis (`CACHE_REDIS_ENABLED` + `CACHE_REDIS_SAVE_INSTANCES`). (3) Prisma `Session` table (`DATABASE_SAVE_DATA_INSTANCE`). The implementations are in `src/utils/use-multi-file-auth-state-*.ts`.

**Events**: channel services emit through `sendDataWebhook`. `EventManager` (`integrations/event/event.manager.ts`) fans each event out to webhook, websocket (socket.io), RabbitMQ, SQS and Pusher. Each one is enabled through env vars and/or per-instance config stored in the DB. Event names are in `src/config/event.config.ts` and `event.schema.ts`.

**Cache**: `CacheEngine` (`src/cache`) uses Redis or a local node-cache depending on env. There are two separate namespaces: `instance` and `baileys`.

**Other**: i18n strings live in `src/utils/translations/{en,es,pt-BR}.json`. S3/Minio media storage is in `integrations/storage/s3`. `src/clear-db.ts` is a standalone DB cleanup script.
