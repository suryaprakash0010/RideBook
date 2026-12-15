# RideBook — Complete Architecture, HLD, LLD, Pipelines, APIs & Operations Guide

> **RideBook** is a unified real-time **Ride-Hailing**, **On-Demand Courier Delivery**, **Hourly Rentals**, and **Hub-to-Hub Parcel Logistics** monorepo built with Node.js (ESM microservices), React + Vite + Tailwind CSS, PostgreSQL, MongoDB, Redis, Redpanda (Kafka), RabbitMQ, and Nginx.

---

## Table of Contents

1. [Monorepo Workspace Layout](#1-monorepo-workspace-layout)
2. [High-Level Design (HLD)](#2-high-level-design-hld)
3. [Low-Level Design (LLD)](#3-low-level-design-lld)
   - [3.1 Shared Core (`@ridebook/shared`)](#31-shared-core-ridebookshared)
   - [3.2 Microservice Internals](#32-microservice-internals)
   - [3.3 Finite State Machines (FSM)](#33-finite-state-machines-fsm)
   - [3.4 Database Schemas (PostgreSQL & MongoDB)](#34-database-schemas-postgresql--mongodb)
   - [3.5 Redis Keyspace & Data Structures](#35-redis-keyspace--data-structures)
   - [3.6 RabbitMQ Exchanges, Queues & Bindings](#36-rabbitmq-exchanges-queues--bindings)
   - [3.7 Kafka / Redpanda Topics](#37-kafka--redpanda-topics)
4. [End-to-End Pipelines](#4-end-to-end-pipelines)
   - [4.1 Order Booking, Outbox Relay & Auto-Dispatch](#41-order-booking-outbox-relay--auto-dispatch)
   - [4.2 Two-Stage Spatial Matching & Offer Timeout Loop](#42-two-stage-spatial-matching--offer-timeout-loop)
   - [4.3 Real-Time GPS Hot Path & Breadcrumb Cold Path](#43-real-time-gps-hot-path--breadcrumb-cold-path)
   - [4.4 CQRS Projection, Write-Through Cache & SSE/WS Fan-Out](#44-cqrs-projection-write-through-cache--ssews-fan-out)
   - [4.5 Payment & Saga Compensating Refund](#45-payment--saga-compensating-refund)
   - [4.6 Hub-to-Hub Parcel AWB Pipeline](#46-hub-to-hub-parcel-awb-pipeline)
   - [4.7 Priority Notifications, Off-Thread PDF Invoices & DLQ Replay](#47-priority-notifications-off-thread-pdf-invoices--dlq-replay)
5. [Complete API & WebSocket Reference](#5-complete-api--websocket-reference)
   - [5.1 Nginx Reverse Proxy (`:8080`)](#51-nginx-reverse-proxy-8080)
   - [5.2 API Gateway (`:4000`)](#52-api-gateway-4000)
   - [5.3 Order Service (`:4040`)](#53-order-service-4040)
   - [5.4 Dispatch Service (`:4030`)](#54-dispatch-service-4030)
   - [5.5 Location Service (`:4020`)](#55-location-service-4020)
   - [5.6 Tracking Service (`:4050`)](#56-tracking-service-4050)
   - [5.7 Notification Worker (`:4060`)](#57-notification-worker-4060)
   - [5.8 WebSocket Gateways (`:4011`, `:4012`)](#58-websocket-gateways-4011-4012)
6. [Frontend Applications & Features](#6-frontend-applications--features)
   - [6.1 Rider Portal (`@ridebook/rider-portal`)](#61-rider-portal-ridebookrider-portal)
   - [6.2 Driver Simulator (`@ridebook/driver-simulator`)](#62-driver-simulator-ridebookdriver-simulator)
   - [6.3 Ops Admin Dashboard (`@ridebook/ops-admin-dashboard`)](#63-ops-admin-dashboard-ridebookops-admin-dashboard)
7. [Tools & Technology Stack](#7-tools--technology-stack)
8. [System Design Concepts Implemented](#8-system-design-concepts-implemented)
9. [Docker Infrastructure, Environment & Running Guide](#9-docker-infrastructure-environment--running-guide)

---

## 1. Monorepo Workspace Layout

Managed via **npm workspaces** (`package.json` with Node.js `>=18.18.0`, `"type": "module"`):

```text
RideBook/
├── apps/
│   ├── rider-portal/             # React + Vite + Tailwind customer app (port 5177)
│   ├── driver-simulator/         # React + Vite + Tailwind driver partner app (port 5178)
│   └── ops-admin-dashboard/      # React + Vite + Tailwind live ops dashboard (port 5179)
├── services/
│   ├── api-gateway/              # Edge REST gateway, JWT auth, rate limit, circuit breakers (port 4000)
│   ├── ws-gateway/               # Horizontal Socket.IO cluster (ports 4011, 4012)
│   ├── location-service/         # Kafka GPS consumer, H3 surge, worker_threads geo, breadcrumbs (port 4020)
│   ├── dispatch-service/         # 2-stage H3/OSRM matching, Redis locks, 15s offer loop (port 4030)
│   ├── order-service/            # ACID orders, FSM, idempotency, saga refunds, outbox relay (port 4040)
│   ├── tracking-service/         # CQRS projector, SSE stream, parcel AWB pipeline (port 4050)
│   ├── notification-worker/      # Priority notifications, worker_threads PDF invoices, DLQ replay (port 4060)
│   └── invoices/                 # Generated invoice-<orderId>.pdf files
├── shared/                       # @ridebook/shared (config, auth, FSM, H3, Redis, PG, Mongo, Kafka, RMQ, metrics)
├── infra/
│   ├── docker-compose.yml        # Postgres, MongoDB, Redis, RabbitMQ, Redpanda, Console, Nginx
│   ├── nginx/nginx.conf          # Reverse proxy + sticky ip_hash WS load balancer (port 8080)
│   └── postgres/init.sql         # Relational DDL + demo seed accounts
├── .env / .env.example           # Local environment configuration
└── package.json                  # Workspace scripts (infra:*, dev:*, dev:services, dev:apps)
```

---

## 2. High-Level Design (HLD)

RideBook follows a **polyglot, event-driven microservices architecture** separating synchronous transactional writes, high-throughput telemetry streams, asynchronous background jobs, and real-time push fan-out.

```mermaid
flowchart TD
  subgraph Clients["Frontend Apps (Vite + React + Leaflet)"]
    RP["Rider Portal (:5177)"]
    DS["Driver Simulator (:5178)"]
    OPS["Ops Admin Dashboard (:5179)"]
  end

  NGINX["Nginx Edge Proxy (:8080)\n/api/* -> REST | /socket.io/ -> ip_hash WS"]

  RP -->|REST & WS| NGINX
  DS -->|REST & WS| NGINX
  OPS -->|REST & WS| NGINX

  subgraph Edge["Gateway Layer"]
    APIGW["API Gateway (:4000)\nJWT Auth, Redis Sliding Rate Limiter,\nOpossum Circuit Breakers, Ops Overview"]
    WS1["WS Gateway 1 (:4011)\nSocket.IO + Redis Adapter"]
    WS2["WS Gateway 2 (:4012)\nSocket.IO + Redis Adapter"]
  end

  NGINX -->|"/api/*"| APIGW
  NGINX -->|"/socket.io/ & /ws/ (ip_hash)"| WS1
  NGINX -->|"/socket.io/ & /ws/ (ip_hash)"| WS2

  subgraph Services["Domain Microservices"]
    ORD["Order Service (:4040)\nACID Tx, FSM, Outbox Relay, Saga"]
    DSP["Dispatch Service (:4030)\nH3 + GEOSEARCH + OSRM + Locks"]
    LOC["Location Service (:4020)\n3 Kafka CGs + GeoWorkerPool"]
    TRK["Tracking Service (:4050)\nCQRS Projector + SSE + Parcels"]
    NTF["Notification Worker (:4060)\nPriority Queue + PDF Worker + DLQ"]
  end

  APIGW -->|Circuit-Protected HTTP Proxy| ORD
  APIGW -->|Circuit-Protected HTTP Proxy| DSP
  APIGW -->|Circuit-Protected HTTP Proxy| LOC
  APIGW -->|Circuit-Protected HTTP Proxy| TRK
  APIGW -->|Circuit-Protected HTTP Proxy| NTF

  ORD -->|Auto-Dispatch HTTP| DSP
  DSP -->|Assign Driver HTTP| ORD

  subgraph Infra["Data & Messaging Backbone"]
    PG[("PostgreSQL (:5433)\nUsers, Drivers, Orders,\nOutbox, Idempotency, Ledger")]
    MONGO[("MongoDB (:27017)\nOrderTimelines, ParcelLedgers,\nTripBreadcrumbs")]
    REDIS[("Redis (:6379)\nGEO, H3 Surge, Locks, Cache,\nRate Limit, Pub/Sub")]
    KAFKA[("Redpanda / Kafka (:19092)\nrider-gps-pings, order-events,\ndead-letter-topic")]
    RMQ[("RabbitMQ (:5672)\nPriority, Topic, Delay TTL+DLX,\nDLQ")]
    OSRM["OSRM Public API\nDriving Route & ETA"]
  end

  ORD --> PG
  ORD -->|Outbox Relay| KAFKA
  ORD --> RMQ
  APIGW --> PG
  APIGW --> REDIS

  WS1 -->|GPS Pings| KAFKA
  WS2 -->|GPS Pings| KAFKA
  WS1 <-->|Adapter + ws:broadcast + ws:events| REDIS
  WS2 <-->|Adapter + ws:broadcast + ws:events| REDIS

  LOC <--> KAFKA
  LOC --> REDIS
  LOC --> MONGO

  DSP --> REDIS
  DSP --> RMQ
  DSP --> OSRM
  ORD --> OSRM

  TRK <--> KAFKA
  TRK --> MONGO
  TRK --> REDIS
  TRK <--> RMQ

  NTF <--> RMQ
```

### Architectural Separation of Concerns

| Plane | Responsibility | Primary Components |
| :--- | :--- | :--- |
| **Ingress / Edge** | Reverse proxy, sticky WebSockets, JWT verification, distributed rate limiting, circuit breaking | Nginx (`:8080`), API Gateway (`:4000`), WS Gateways (`:4011`, `:4012`) |
| **Command / Write (OLTP)** | ACID order state, optimistic locking, idempotency, payment ledger, outbox event persistence | Order Service (`:4040`), PostgreSQL (`:5433`) |
| **Spatial & Matching** | Driver GPS ingestion, fake-GPS anomaly filtering, H3 cell supply/demand surge, 2-stage driver matching | Location Service (`:4020`), Dispatch Service (`:4030`), Redis GEO/H3, OSRM |
| **Query / Read (CQRS)** | Denormalized timeline projections, SSE streams, AWB parcel audit ledgers, breadcrumb history | Tracking Service (`:4050`), MongoDB (`:27017`), Redis Write-Through Cache |
| **Async / Deferred Jobs** | 15s driver offer expiry, 10m unpaid order cancel, priority OTP/SOS alerts, PDF invoice generation, DLQ replay | RabbitMQ (`:5672`), Notification Worker (`:4060`) |

---

## 3. Low-Level Design (LLD)

### 3.1 Shared Core (`@ridebook/shared`)

All services import common infrastructure primitives from `shared/src/index.js`:

| Module | Exports & Responsibilities |
| :--- | :--- |
| `config.js` | Loads root `.env` via `dotenv`, exposes typed service ports, URLs, DB URIs, OSRM URL, H3 resolution (`8`), timing constants (`driverHeartbeatTtlSec=60`, `dispatchLockTtlSec=15`, `offerTimeoutMs=15000`, `unpaidCancelTimeoutMs=600000`, `breadcrumbFlushIntervalMs=30000`, `outboxPollIntervalMs=1000`), rate limit & circuit breaker settings. |
| `auth.js` | `hashPassword` (`scrypt` + 16-byte random hex salt), `verifyPassword` (supports `scrypt:...` with `crypto.timingSafeEqual` and `plain:...` for demo seed accounts), `signToken` / `verifyToken` (`jsonwebtoken`), `extractUserFromHeaders` (`x-user-id`, `x-user-role`, `x-user-email`). |
| `fsm.js` | Immutable `ORDER_STATES`, `ORDER_TRANSITIONS`, `PARCEL_STATES`, `PARCEL_TRANSITIONS`, and transition guards `canTransitionOrder`, `assertOrderTransition`, `assertParcelTransition` (throws `ConflictError` `409` on illegal state jumps). |
| `errors.js` | Structured error hierarchy (`AppError`, `ValidationError` 400, `UnauthorizedError` 401, `ForbiddenError` 403, `NotFoundError` 404, `ConflictError` 409, `TooManyRequestsError` 429) and Express `createErrorHandler` (auto-handles Zod `ZodError` and sets `Retry-After` on 429). |
| `h3.js` | Uber H3 wrappers (`getH3Cell`, `getNeighborCells` via `gridDisk`, `getH3Polygon`, `getH3Center`), `haversineKm`, and `getOsrmRoute` (calls OSRM `/route/v1/driving/...` with `AbortController` 2500ms timeout and automatic `1.28x` Haversine road-distance fallback at 28 km/h). |
| `redis.js` | `REDIS_KEYS` factory, `createRedisClient` (`ioredis` with retry backoff), `acquireDistributedLock` (`SET NX EX`), `releaseDistributedLock` (atomic Lua compare-and-delete script), `jitterTtl` (±15% randomization, min 5s), `cacheAside`, `writeThroughCache`. |
| `postgres.js` | `createPgPool` (`max: 15`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 5000`) and `withTransaction` (`BEGIN` / `COMMIT` / `ROLLBACK` wrapper). |
| `mongo.js` | `connectMongo` (`strictQuery: true`, `maxPoolSize: 10`, `serverSelectionTimeoutMS: 5000`) and `disconnectMongo`. |
| `kafka.js` | `KAFKA_TOPICS`, `createKafkaClient` (`kafkajs`), `ensureKafkaTopics` (creates topics with partitions & `waitForLeaders: true`), `sendToKafkaDLT`. |
| `rabbitmq.js` | `RMQ` topology constants, `connectRabbitMQ` (15-attempt retry loop, `prefetch(10)`), `setupRabbitTopology`, `publishPersistent` (`deliveryMode: 2`, `application/json`), `getDeathCount` (parses `x-death` headers). |
| `metrics.js` | Lightweight Prometheus v0.0.4 registry (`inc`, `setGauge`, HTTP Express latency/status middleware, `renderPrometheus`, `snapshotJson`). |
| `logger.js` | `pino` structured JSON logger with ISO timestamps, `service` name, and `pid`. |
| `shutdown.js` | `registerGracefulShutdown` listening to `SIGTERM` & `SIGINT` with a 10s unreffed force-exit watchdog. |

### 3.2 Microservice Internals

1. **`api-gateway` (`services/api-gateway`)**
   - Security & Middleware: `helmet`, `cors`, Prometheus `metrics.middleware`, optional `jwtMiddleware` (verifies Bearer JWT and sets `req.user`), `createSlidingWindowRateLimiter` (Redis Sorted Set sliding window; fails open on Redis error; skips `/health`, `/metrics`, and `*/stream`).
   - Local Routers: `/api/auth` (`authRoutes.js` with Zod validation), `/api/system/status` (concurrent 1.5s health + metrics fan-out across all 8 service instances + circuit breaker stats), `/api/ops/overview` (queries Redis `driver:heartbeat:*` + `driver:meta:*` + PostgreSQL `users`/`drivers`/`orders` filtered by city & timezone).
   - Circuit-Protected Proxies (`proxyBreaker.js`): Wraps `opossum` circuit breakers around `order-service`, `dispatch-service`, `location-service`, `tracking-service`, and `notification-worker`, injecting `X-User-Id`, `X-User-Role`, and `X-User-Email` headers via `http-proxy-middleware`. `/api/orders` enforces `requireAuth`.

2. **`ws-gateway` (`services/ws-gateway`)**
   - Horizontal cluster (`ws-gateway-1` on `4011`, `ws-gateway-2` on `4012`) using `@socket.io/redis-adapter`.
   - Subscribes to Redis Pub/Sub `ws:broadcast` channel to forward targeted room events (`driver:<id>`, `order:<id>`, `ops:live`) and stores the last 50 events per room in Redis list `ws:events:<room>` (10m TTL) for `/ws/sync` recovery.
   - Publishes incoming `driver:location` GPS pings directly to Kafka topic `rider-gps-pings` keyed by `driverId`.

3. **`order-service` (`services/order-service`)**
   - Layered design: `orderController.js` (Express + Zod) → `orderService.js` (business rules, OSRM fare calculation, H3 surge lookup, Saga compensation, RMQ publishing) → `orderRepository.js` (PostgreSQL transactions, `FOR UPDATE` idempotency check, optimistic locking `WHERE id = $1 AND status = $2 AND version = $3`, `outbox_events` & `payment_ledger` inserts).
   - Background workers: `OutboxRelayWorker` (`outboxRelay.js`) polling `outbox_events` every `1000ms` with `FOR UPDATE SKIP LOCKED`, plus RabbitMQ consumer on `order.unpaid.expired.q` for 10-minute unpaid order auto-cancellation.

4. **`dispatch-service` (`services/dispatch-service`)**
   - `DispatchEngine` (`dispatchEngine.js`) maintains in-memory `activeOffers` (`Map<orderId, Offer>`) and performs 2-stage matching (`H3 gridDisk` + `Redis GEOSEARCH` → `OSRM` ETA ranking), acquires `lock:driver:<id>` (`SET NX EX 15`), emits `driver:offer` over `ws:broadcast`, and publishes a 15s delayed message to `ridebook.delay.exchange`.
   - Consumes `dispatch.offer.expired.q` to automatically exclude timed-out drivers and re-dispatch to the next candidate.

5. **`location-service` (`services/location-service`)**
   - Runs a `GeoWorkerPool` (`workerPool.js`, 2–4 Node `worker_threads` running `workers/geoWorker.js`) to offload CPU-bound fake-GPS velocity detection (`>180 km/h` jump or `simulateSpoof`), exponential road-snapping (`alpha`), and H3 surge computation (`computeSurge`).
   - Operates **3 independent Kafka consumer groups**:
     - `location-hotpath-cg` (`rider-gps-pings`) → anomaly check, Redis GEO/H3/Heartbeat update, surge recalculation, Redis Pub/Sub `driver:location:update`, and 30s MongoDB `TripBreadcrumb` batch buffering (with Kafka DLT on poison pills).
     - `fraud-surge-cg` (`order-events`) → increments H3 cell `demand` on `ORDER_PLACED`, recomputes surge in `GeoWorkerPool`, emits `surge:update` to `ops:live`.
     - `live-ops-analytics-cg` (`rider-gps-pings` + `order-events`) → aggregates live message counts and unique active drivers for `/location/analytics`.

6. **`tracking-service` (`services/tracking-service`)**
   - Consumes Kafka `order-events` under `tracking-cqrs-cg`, projects idempotently (`stateVersion` monotonicity check) into MongoDB `OrderTimeline`, updates Redis via `writeThroughCache`, and pushes real-time updates to both SSE clients (`GET /tracking/orders/:id/stream`) and WebSocket rooms (`order:<id>`, `ops:live`).
   - Manages the Hub-to-Hub Parcel AWB lifecycle (`ParcelLedger` in MongoDB, `PARCEL_STATES` FSM validation, RabbitMQ `parcel.webhooks.q` producer & consumer, Redis `tracking:parcel:<awb>` cache).

7. **`notification-worker` (`services/notification-worker`)**
   - Consumes 3 RabbitMQ queues:
     - `notifications.priority.q` (`x-max-priority: 10`) for SOS/OTP/Order/Promo notifications (nacks `forceFail` messages to DLX).
     - `invoices.pdf.q` → offloads `pdfkit` PDF generation to `workers/pdfWorker.js` (`worker_threads`), saving `services/invoices/invoice-<orderId>.pdf`.
     - `ridebook.dlq` → captures dead-lettered messages with `x-death` metadata in memory (`dlqStore`) for admin inspection & replay (`POST /notifications/dlq/:id/replay`).

---

### 3.3 Finite State Machines (FSM)

#### Order Lifecycle FSM (`shared/src/fsm.js`)

```mermaid
stateDiagram-v2
  [*] --> PLACED
  [*] --> PAYMENT_PENDING: requirePrepayment=true
  PLACED --> PAYMENT_PENDING
  PLACED --> ACCEPTED
  PLACED --> CANCELLED
  PAYMENT_PENDING --> ACCEPTED
  PAYMENT_PENDING --> CANCELLED: User cancel or 10m timeout
  ACCEPTED --> PREPARING_OR_ENROUTE
  ACCEPTED --> CANCELLED
  PREPARING_OR_ENROUTE --> PICKED_UP
  PREPARING_OR_ENROUTE --> CANCELLED
  PICKED_UP --> DELIVERED
  PICKED_UP --> CANCELLED
  CANCELLED --> REFUNDED: If completed CHARGE exists (Saga)
  DELIVERED --> [*]
  REFUNDED --> [*]
```

#### Parcel Hub-to-Hub FSM (`shared/src/fsm.js`)

```mermaid
stateDiagram-v2
  [*] --> BOOKED
  BOOKED --> PICKED_UP
  BOOKED --> CANCELLED
  PICKED_UP --> ORIGIN_HUB
  ORIGIN_HUB --> IN_TRANSIT
  IN_TRANSIT --> DEST_HUB
  DEST_HUB --> OUT_FOR_DELIVERY
  OUT_FOR_DELIVERY --> DELIVERED
  OUT_FOR_DELIVERY --> DEST_HUB: Delivery failed / returned to hub
  DELIVERED --> [*]
  CANCELLED --> [*]
```

---

### 3.4 Database Schemas (PostgreSQL & MongoDB)

#### PostgreSQL (`infra/postgres/init.sql`)

```mermaid
erDiagram
  users ||--o| drivers : "is a (role=DRIVER)"
  users ||--o{ orders : "places (rider_id)"
  drivers ||--o{ orders : "fulfills (driver_id)"
  orders ||--o{ payment_ledger : "has entries"

  users {
    uuid id PK
    varchar email UK
    varchar password_hash
    varchar full_name
    varchar role "RIDER | DRIVER | ADMIN"
    varchar phone
    timestamptz created_at
  }

  drivers {
    uuid id PK, FK
    varchar vehicle_type "BIKE | AUTO | SEDAN | VAN"
    varchar vehicle_plate UK
    boolean is_online
    numeric rating
    int fraud_strikes
    timestamptz updated_at
  }

  orders {
    uuid id PK
    varchar order_type "RIDE | DELIVERY | PARCEL"
    uuid rider_id FK
    uuid driver_id FK
    varchar status "Order FSM state"
    int version "Optimistic lock"
    double pickup_lat
    double pickup_lng
    text pickup_address
    double dropoff_lat
    double dropoff_lng
    text dropoff_address
    varchar h3_pickup_cell
    numeric fare_amount
    numeric surge_multiplier
    varchar awb_number UK
    text cancel_reason
    timestamptz created_at
    timestamptz updated_at
  }

  idempotency_keys {
    varchar key PK
    uuid user_id
    varchar request_path
    int status_code
    jsonb response_body
    timestamptz created_at
  }

  payment_ledger {
    uuid id PK
    uuid order_id FK
    varchar entry_type "CHARGE | REFUND | PAYOUT"
    numeric amount
    varchar currency "INR"
    varchar provider_ref
    varchar status "PENDING | COMPLETED | FAILED"
    timestamptz created_at
  }

  outbox_events {
    uuid id PK
    varchar aggregate_type
    uuid aggregate_id
    varchar event_type
    varchar topic "default order-events"
    varchar partition_key
    jsonb payload
    varchar status "PENDING | PUBLISHED | FAILED"
    int retry_count
    timestamptz created_at
    timestamptz published_at
  }
```

#### MongoDB Collections (Mongoose)

| Collection | Service | Fields & Indexes |
| :--- | :--- | :--- |
| `order_timelines` | `tracking-service` | `orderId` (unique, indexed), `orderType`, `riderId`, `driverId`, `currentStatus`, `stateVersion`, `fareAmount`, `surgeMultiplier`, `awbNumber`, `pickup {lat,lng,address}`, `dropoff {lat,lng,address}`, `events [{status, stateVersion, timestamp, actorId, note}]`, `timestamps`. |
| `parcel_ledgers` | `tracking-service` | `awb` (unique, indexed), `orderId`, `senderName`, `recipientName`, `weightKg`, `originHub`, `destinationHub`, `currentStatus`, `stateVersion`, `scans [{status, hubCode, hubName, lat, lng, operatorId, remarks, scannedAt}]`, `timestamps`. |
| `trip_breadcrumbs` | `location-service` (write) / `tracking-service` (read) | `orderId` (indexed), `driverId` (indexed), `batchStart`, `batchEnd`, `points [{lat, lng, speedKmh, ts}]`. |

---

### 3.5 Redis Keyspace & Data Structures

| Key Pattern | Redis Type | TTL | Purpose |
| :--- | :--- | :--- | :--- |
| `drivers:geo` | Sorted Set (GEO) | Persistent | Spatial index of live driver `(lng, lat)` coordinates (`GEOADD` / `GEOSEARCH` / `ZREM`). |
| `driver:heartbeat:<id>` | String (`"1"`) | `60s` (`DRIVER_HEARTBEAT_TTL_SEC`) | Liveness probe refreshed on every valid GPS ping; removed on `driver:offline`. |
| `driver:meta:<id>` | Hash | `120s` | Stores `lat`, `lng`, `h3Cell`, `ts`, `speedKmh`, `vehicleType`, `activeOrderId`. |
| `h3:cell:<cell>:drivers` | Set | `120s` | Tracks distinct active drivers inside an H3 Resolution 8 hexagon for supply calculation. |
| `h3:surge:<cell>` | Hash | `300s` | Stores `h3Cell`, `demand`, `supply`, `multiplier`, `tier` (`NORMAL` / `ELEVATED` / `HIGH`), `updatedAt`. |
| `lock:driver:<id>` | String (UUID token) | `15s` (`DISPATCH_LOCK_TTL_SEC`) | Distributed mutex (`SET NX EX`) preventing double-dispatching the same driver concurrently. |
| `ratelimit:<keyId>` | Sorted Set | `windowMs` (`60000ms`) | Sliding-window request timestamps (`ZREMRANGEBYSCORE` + `ZADD` + `ZCARD`). |
| `tracking:order:<id>` | String (JSON) | `120s ± 15%` | Write-through & cache-aside store for `OrderTimeline` CQRS projections. |
| `tracking:parcel:<awb>` | String (JSON) | `300s ± 15%` | Write-through & cache-aside store for `ParcelLedger` AWB lookups. |
| `ws:events:<room>` | List (max 50) | `600s` | Recent WebSocket room events (`LPUSH` + `LTRIM 0 49`) for `/ws/sync` reconnect catch-up. |
| `ws:broadcast` | Pub/Sub Channel | N/A | Cross-service broadcast bus consumed by all `ws-gateway` replicas. |

---

### 3.6 RabbitMQ Exchanges, Queues & Bindings

Asserted idempotently in `shared/src/rabbitmq.js`:

| Exchange | Type | Queue | Routing Key(s) / Args | Consumer |
| :--- | :--- | :--- | :--- | :--- |
| `ridebook.direct` | `direct` | `notifications.priority.q` | `notify.otp`, `notify.sos`, `notify.order`, `notify.promo` (`x-max-priority: 10`, DLX → `ridebook.dlx`) | `notification-worker` |
| `ridebook.topic` | `topic` | `parcel.webhooks.q` | `parcel.scan.#` (DLX → `ridebook.dlx`) | `tracking-service` |
| `ridebook.topic` | `topic` | `invoices.pdf.q` | `invoice.generate` (DLX → `ridebook.dlx`) | `notification-worker` |
| `ridebook.fanout` | `fanout` | `ops.audit.q` | `""` | Ops audit topology |
| `ridebook.delay.exchange` | `direct` | `delay.offer.15s.q` | `delay.offer` (`x-message-ttl: 15000` → DLX `ridebook.direct` / `dispatch.offer.expired`) | *(TTL Delay Queue)* |
| `ridebook.direct` | `direct` | `dispatch.offer.expired.q` | `dispatch.offer.expired` (DLX → `ridebook.dlx`) | `dispatch-service` |
| `ridebook.delay.exchange` | `direct` | `delay.unpaid.10m.q` | `delay.unpaid` (`x-message-ttl: 600000` → DLX `ridebook.direct` / `order.unpaid.expired`) | *(TTL Delay Queue)* |
| `ridebook.direct` | `direct` | `order.unpaid.expired.q` | `order.unpaid.expired` (DLX → `ridebook.dlx`) | `order-service` |
| `ridebook.dlx` | `topic` | `ridebook.dlq` | `#` | `notification-worker` (`dlqStore`) |

---

### 3.7 Kafka / Redpanda Topics

| Topic | Partitions | Partition Key | Producer(s) | Consumer Group(s) |
| :--- | :---: | :--- | :--- | :--- |
| `rider-gps-pings` | `6` | `driverId` | `ws-gateway-1`, `ws-gateway-2` | `location-hotpath-cg`, `live-ops-analytics-cg` (`location-service`) |
| `order-events` | `6` | `orderId` | `order-service` (`OutboxRelayWorker`) | `tracking-cqrs-cg` (`tracking-service`), `fraud-surge-cg`, `live-ops-analytics-cg` (`location-service`) |
| `dead-letter-topic` | `3` | `originalKey` | `location-service`, `tracking-service` | Dead-letter sink for poison-pill Kafka records |

---

## 4. End-to-End Pipelines

### 4.1 Order Booking, Outbox Relay & Auto-Dispatch

```mermaid
sequenceDiagram
  actor Rider
  participant GW as API Gateway (:4000)
  participant ORD as Order Service (:4040)
  participant PG as PostgreSQL
  participant RELAY as OutboxRelayWorker
  participant KAFKA as Redpanda (order-events)
  participant DSP as Dispatch Service (:4030)

  Rider->>GW: POST /api/orders (JWT + Idempotency-Key)
  GW->>ORD: Proxy + X-User-Id/Role/Email
  ORD->>ORD: H3 pickup cell -> Redis surge + OSRM route -> Fare
  ORD->>PG: BEGIN TX: Check idempotency_keys FOR UPDATE
  ORD->>PG: INSERT orders + INSERT outbox_events + INSERT idempotency_keys
  ORD->>PG: COMMIT
  ORD--)DSP: POST /dispatch/match (if PLACED & autoDispatch)
  ORD-->>Rider: 201 Created {order, route, dispatchResult}

  loop Every 1000ms
    RELAY->>PG: SELECT ... FROM outbox_events WHERE status='PENDING' FOR UPDATE SKIP LOCKED
    RELAY->>KAFKA: Publish ORDER_PLACED (key=orderId)
    RELAY->>PG: UPDATE outbox_events SET status='PUBLISHED'
  end
```

### 4.2 Two-Stage Spatial Matching & Offer Timeout Loop

1. **Stage 1 (Spatial Filter):** `DispatchEngine.findRankedCandidates` computes the pickup H3 cell (`res 8`) and its `k=1` disk (`7` hexagons via `gridDisk`). It runs `GEOSEARCH drivers:geo FROMLONLAT ... BYRADIUS 10 km WITHDIST WITHCOORD ASC COUNT 15`, filters out excluded drivers, dead heartbeats (`driver:heartbeat:<id>`), and busy drivers (`activeOrderId != ''`), and sorts H3 disk neighbors first.
2. **Stage 2 (Road ETA Ranking):** Top 5 candidates are queried concurrently against OSRM (`/route/v1/driving`) with a 2s timeout (automatic Haversine fallback), then sorted by ascending `etaSec`.
3. **Atomic Lock & Offer:** Acquires `lock:driver:<id>` via `SET NX EX 15`. Stores the active offer in memory, publishes `driver:offer` to Redis `ws:broadcast` (room `driver:<id>`), and publishes a persistent message to `ridebook.delay.exchange` (`delay.offer`).
4. **Accept vs Decline/Timeout:**
   - **Accept:** Driver calls `POST /dispatch/offers/:orderId/accept` → releases lock via Lua script, sets `activeOrderId` in `driver:meta:<id>`, calls `POST /orders/:id/assign-driver` (`PLACED → ACCEPTED`).
   - **Decline / 15s Timeout:** Either `POST /dispatch/offers/:orderId/decline` or RabbitMQ TTL expiry (`delay.offer.15s.q` → `dispatch.offer.expired.q`) releases the lock, adds the driver to `excludedDrivers`, and recursively invokes `dispatchOrder` for the next candidate.

### 4.3 Real-Time GPS Hot Path & Breadcrumb Cold Path

1. Driver Simulator emits `driver:location` every `500ms` via Socket.IO to `ws-gateway`.
2. `ws-gateway` publishes the enriched GPS ping to Kafka `rider-gps-pings` partitioned by `driverId` (preserving per-driver ordering).
3. `location-service` (`location-hotpath-cg`) drops out-of-order timestamps (`timestamp < prevTs`), then dispatches `ANALYZE_GPS` to `GeoWorkerPool` (`worker_threads`):
   - **Fake-GPS Guard:** Flags `speedKmh > 180` (for non-simulator pings) or `simulateSpoof === true`, emits `fraud:alert` to `ops:live`, and drops the point before it pollutes `drivers:geo`.
   - **Road-Snapping Smoothing:** Applies exponential smoothing (`alpha = 0.35` for `<8m` drift, `0.85` otherwise, `1.0` for simulator).
4. Atomically executes a Redis `MULTI` pipeline updating `drivers:geo`, `driver:heartbeat:<id>` (`60s` TTL), `driver:meta:<id>` (`120s` TTL), and `h3:cell:<cell>:drivers` membership.
5. Offloads `COMPUTE_SURGE` to `GeoWorkerPool` (`ratio = demand / max(1, supply)`, `1.0x` up to `3.0x` in `0.05` steps: `NORMAL` / `ELEVATED` / `HIGH`) and updates `h3:surge:<cell>`.
6. Publishes `driver:location:update` to `ws:broadcast` for `order:<activeOrderId>` and `ops:live`.
7. **Cold Path:** If `activeOrderId` is present, appends the point to `breadcrumbBuffer`, which flushes every `30s` (`BREADCRUMB_FLUSH_INTERVAL_MS`) via `TripBreadcrumb.insertMany(..., { ordered: false })` to MongoDB.

### 4.4 CQRS Projection, Write-Through Cache & SSE/WS Fan-Out

1. `tracking-service` (`tracking-cqrs-cg`) consumes `order-events` from Redpanda.
2. Enforces monotonic projection (`if (existing && p.stateVersion <= existing.stateVersion) skip`).
3. Upserts `OrderTimeline` in MongoDB (`order_timelines`) appending `{status, stateVersion, timestamp, actorId, note}`.
4. Updates Redis `tracking:order:<orderId>` via `writeThroughCache` (`120s ± 15%` jitter).
5. Pushes `event: status` to active HTTP SSE subscribers (`/tracking/orders/:id/stream`) and publishes `order:status:update` to `ws:broadcast` (`order:<orderId>` and `ops:live`).

### 4.5 Payment & Saga Compensating Refund

- If `requirePrepayment: true`, orders start in `PAYMENT_PENDING` and `order-service` publishes to `ridebook.delay.exchange` (`delay.unpaid`, 10-minute TTL).
- `POST /orders/:id/pay` transitions `PAYMENT_PENDING → ACCEPTED` and records a `CHARGE` in `payment_ledger` atomically with an outbox event.
- `POST /orders/:id/cancel` (or 10-minute `order.unpaid.expired.q` consumer) calls `cancelOrderWithSaga`:
  1. Transitions order to `CANCELLED` and clears driver's `activeOrderId`.
  2. Checks `payment_ledger` for a `COMPLETED` `CHARGE`.
  3. If found, transitions `CANCELLED → REFUNDED`, inserts a compensating `REFUND` ledger row, emits an outbox event, and dispatches a priority-9 SMS notification (`Refund Initiated`).

### 4.6 Hub-to-Hub Parcel AWB Pipeline

1. `POST /tracking/parcels` creates a `ParcelLedger` document in MongoDB with generated AWB (`OMNI-YYYYMMDD-XXXX`) and initial `BOOKED` scan, then writes through to Redis `tracking:parcel:<awb>` (`300s ± 15%`).
2. `GET /tracking/parcels/:awb` serves instant Redis cache-aside reads (`X-Cache: HIT | MISS`).
3. `POST /tracking/parcels/:awb/scan` validates the `PARCEL_STATES` FSM transition and enqueues the scan (`202 Accepted`) to RabbitMQ `ridebook.topic` (`parcel.scan.event` → `parcel.webhooks.q`).
4. `tracking-service` consumes `parcel.webhooks.q`, appends the scan to MongoDB, refreshes Redis write-through cache, and broadcasts `parcel:scan:update` to `ops:live`.

### 4.7 Priority Notifications, Off-Thread PDF Invoices & DLQ Replay

- `POST /notifications/send` routes by priority (`1–10`) to `notify.sos` / `notify.otp` / `notify.order` / `notify.promo` inside `notifications.priority.q` (`x-max-priority: 10`), ensuring SOS/OTP messages preempt promos.
- When an order transitions to `DELIVERED`, `order-service` publishes `invoice.generate` to `ridebook.topic` (`invoices.pdf.q`). `notification-worker` generates `services/invoices/invoice-<orderId>.pdf` (with 5% GST breakdown) inside `workers/pdfWorker.js` (`worker_threads`).
- Any failed notification (`forceFail: true` or processing error) is nacked (`requeue=false`) → `ridebook.dlx` → `ridebook.dlq` → captured in `dlqStore` with `x-death` headers and replayable via `POST /notifications/dlq/:id/replay`.

---

## 5. Complete API & WebSocket Reference

> **Common Observability Endpoints:** Every backend service (`4000`, `4011`, `4012`, `4020`, `4030`, `4040`, `4050`, `4060`) exposes `GET /health`, `GET /metrics` (Prometheus text v0.0.4), and `GET /metrics/json` (`api-gateway` also exposes `/api/health` and `/api/metrics`).

### 5.1 Nginx Reverse Proxy (`:8080`)

| Path | Upstream | Notes |
| :--- | :--- | :--- |
| `GET /nginx-health` | Local Nginx | Returns `200 {"status":"ok","proxy":"nginx"}` |
| `ANY /api/*` | `host.docker.internal:4000` | Proxy buffering/cache disabled for SSE, `proxy_read_timeout 3600s` |
| `ANY /socket.io/*` | `ws_gateway_upstream` (`4011`, `4012`) | `ip_hash` sticky sessions, WebSocket `Upgrade` headers |
| `ANY /ws/*` | `ws_gateway_upstream` (`4011`, `4012`) | `ip_hash` sticky sessions for `/ws/sync` |

### 5.2 API Gateway (`:4000`)

Direct endpoints on `:4000` (and via Nginx at `http://localhost:8080/api/*`):

| Method & Path | Auth | Request / Query | Response |
| :--- | :---: | :--- | :--- |
| `GET /` | No | — | Service status metadata |
| `POST /api/auth/register` | No | `{ email, password, fullName, role?, phone?, vehicleType?, vehiclePlate? }` | `201` `{ token, user }` |
| `POST /api/auth/login` | No | `{ email, password }` | `200` `{ token, user }` |
| `GET /api/auth/me` | JWT | `Authorization: Bearer <token>` | `200` `{ user }` |
| `GET /api/system/status` | No | — | Health, latency, metrics & circuit breaker state for all 8 instances |
| `GET /api/ops/overview` | No | `?city=ALL\|Jaipur\|...&tz=Asia/Kolkata` | Live Redis online drivers, Rajasthan hub counts, PostgreSQL KPIs & last 50 orders |

Proxied prefixes (circuit-breaker protected):
- `/api/orders/*` (**JWT required**) → `order-service:4040/orders/*`
- `/api/dispatch/*` → `dispatch-service:4030/dispatch/*`
- `/api/location/*` → `location-service:4020/location/*`
- `/api/tracking/*` → `tracking-service:4050/tracking/*`
- `/api/notifications/*` → `notification-worker:4060/notifications/*`

Rate-limit headers returned on all non-health/metrics/stream requests: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Window-Ms`.

### 5.3 Order Service (`:4040`)

| Method & Path | Gateway Path | Body / Headers | Behavior & Response |
| :--- | :--- | :--- | :--- |
| `POST /orders` | `POST /api/orders` | `Idempotency-Key?`, `{ orderType, pickup:{lat,lng,address?}, dropoff:{lat,lng,address?}, requirePrepayment?, autoDispatch? }` | `201` `{ replayed, statusCode, order, route, dispatchResult }`, header `X-Idempotency-Replayed` |
| `GET /orders` | `GET /api/orders` | `X-User-Id`, `X-User-Role` | `200` `{ count, orders }` (ADMIN sees all 50 latest; Rider/Driver sees own) |
| `GET /orders/:id` | `GET /api/orders/:id` | — | `200` `{ order }` or `404` |
| `PATCH /orders/:id/transition` | `PATCH /api/orders/:id/transition` | `{ targetStatus, expectedVersion?, note? }` | FSM + optimistic lock transition (`409` on conflict or illegal state). Triggers PDF invoice if `DELIVERED`. |
| `POST /orders/:id/assign-driver` | `POST /api/orders/:id/assign-driver` | `{ driverId }` | Transitions `PLACED/PAYMENT_PENDING → ACCEPTED` and assigns driver |
| `POST /orders/:id/pay` | `POST /api/orders/:id/pay` | — | Mock payment confirmation (`PAYMENT_PENDING → ACCEPTED` + `CHARGE` ledger entry) |
| `POST /orders/:id/cancel` | `POST /api/orders/:id/cancel` | `{ reason? }` | Cancels order + triggers Saga refund (`CANCELLED → REFUNDED`) if `CHARGE` exists |

### 5.4 Dispatch Service (`:4030`)

| Method & Path | Gateway Path | Body | Response |
| :--- | :--- | :--- | :--- |
| `POST /dispatch/match` | `POST /api/dispatch/match` | `{ orderId, pickup:{lat,lng,address?}, dropoff:{lat,lng,address?}, fareAmount? }` | `200` `{ matched, driverId?, etaMin?, roadDistanceKm?, routeSource?, stage1Count, pickupCell, reason? }` |
| `POST /dispatch/offers/:orderId/accept` | `POST /api/dispatch/offers/:orderId/accept` | `{ driverId? }` (or `X-User-Id`) | Releases driver lock, sets `activeOrderId`, assigns driver on `order-service` |
| `POST /dispatch/offers/:orderId/decline` | `POST /api/dispatch/offers/:orderId/decline` | `{ driverId? }` (or `X-User-Id`) | Releases lock, excludes driver, auto-dispatches next candidate |
| `POST /dispatch/lock-test` | `POST /api/dispatch/lock-test` | `{ driverId?, ttlSec?, releaseImmediately? }` | `200` `{ acquired: true, token }` or `409` `{ acquired: false }` |

### 5.5 Location Service (`:4020`)

| Method & Path | Gateway Path | Query | Response |
| :--- | :--- | :--- | :--- |
| `GET /location/drivers/nearby` | `GET /api/location/drivers/nearby` | `?lat=25.5941&lng=85.1376&radiusKm=10` | `200` `{ center, radiusKm, count, drivers[] }` (heartbeat-verified) |
| `GET /location/surge` | `GET /api/location/surge` | — | `200` `{ count, cells[] }` (with H3 `center` & `polygon` boundary) |
| `GET /location/anomalies` | `GET /api/location/anomalies` | — | `200` `{ count, anomalies[] }` (up to 50 latest fake-GPS alerts) |
| `GET /location/analytics` | `GET /api/location/analytics` | — | `200` `{ gpsPingsProcessed, orderEventsProcessed, anomaliesDetected, activeDriversCount, lastUpdatedAt }` |

### 5.6 Tracking Service (`:4050`)

| Method & Path | Gateway Path | Body / Query | Response |
| :--- | :--- | :--- | :--- |
| `GET /tracking/orders/:id` | `GET /api/tracking/orders/:id` | — | `200` `{ cacheHit, timeline }` + `X-Cache: HIT\|MISS` |
| `GET /tracking/orders/:id/stream` | `GET /api/tracking/orders/:id/stream` | — | `text/event-stream` SSE (`event: status` + 15s `: ping` keepalive) |
| `GET /tracking/orders/:id/breadcrumbs` | `GET /api/tracking/orders/:id/breadcrumbs` | — | `200` `{ orderId, batchCount, pointCount, points[] }` |
| `POST /tracking/parcels` | `POST /api/tracking/parcels` | `{ senderName, recipientName, weightKg?, originHub?, originHubName?, originLat?, originLng?, destinationHub?, orderId? }` | `201` `{ awb, parcel }` (`OMNI-YYYYMMDD-XXXX`) |
| `GET /tracking/parcels` | `GET /api/tracking/parcels` | — | `200` `{ count, parcels[] }` (latest 30) |
| `GET /tracking/parcels/:awb` | `GET /api/tracking/parcels/:awb` | — | `200` `{ cacheHit, parcel }` + `X-Cache: HIT\|MISS` |
| `POST /tracking/parcels/:awb/scan` | `POST /api/tracking/parcels/:awb/scan` | `{ status, hubCode, hubName, lat, lng, operatorId?, remarks? }` | `202` `{ queued: true, awb, nextStatus }` |

### 5.7 Notification Worker (`:4060`)

| Method & Path | Gateway Path | Body | Response |
| :--- | :--- | :--- | :--- |
| `POST /notifications/send` | `POST /api/notifications/send` | `{ userId?, channel?, priority?(1-10), title, message, forceFail? }` | `202` `{ queued: true, routingKey, priority }` |
| `GET /notifications/recent` | `GET /api/notifications/recent` | — | `200` `{ count, items[] }` (latest 50) |
| `POST /notifications/dlq/simulate` | `POST /api/notifications/dlq/simulate` | `{ userId?, title?, message? }` | `202` `{ queued: true }` (publishes `forceFail: true` poison pill) |
| `GET /notifications/dlq` | `GET /api/notifications/dlq` | — | `200` `{ count, items[] }` |
| `POST /notifications/dlq/:id/replay` | `POST /api/notifications/dlq/:id/replay` | — | `200` `{ replayed: true, id, targetExchange, targetRoutingKey }` |
| `GET /notifications/invoices/:orderId` | `GET /api/notifications/invoices/:orderId` | — | `200` `application/pdf` stream (`invoice-<orderId>.pdf`) |

### 5.8 WebSocket Gateways (`:4011`, `:4012`)

- **HTTP Catch-Up Endpoint:** `GET /ws/sync?room=order:<id>&since=<epochMs>` → returns `{ room, instanceId, count, events[] }` from Redis list `ws:events:<room>`.
- **Client → Server Events:**
  - `driver:register` `{ driverId, vehicleType }` → joins `driver:<driverId>`.
  - `driver:location` `{ driverId, lat, lng, heading?, vehicleType?, activeOrderId?, timestamp?, simulateSpoof?, isSimulator? }` → publishes to Kafka `rider-gps-pings`.
  - `driver:offline` `{ driverId? }` → deletes Redis heartbeat/meta/GEO entry and broadcasts `driver:offline` to `ops:live`.
  - `order:subscribe` `{ orderId }` → joins `order:<orderId>`.
  - `ops:subscribe` → joins `ops:live`.
- **Server → Client Events:**
  - `ws:welcome` `{ instanceId, serverTime }`
  - `driver:offer` `{ orderId, driverId, pickup, dropoff, fareAmount, etaMin, roadDistanceKm, routeSource, expiresAt, _wsInstance }` (room `driver:<id>`)
  - `driver:location:update` `{ driverId, lat, lng, heading, speedKmh, h3Cell, vehicleType, activeOrderId, timestamp, _wsInstance }` (rooms `order:<id>`, `ops:live`)
  - `order:status:update` `{ orderId, currentStatus, stateVersion, driverId, events?, _wsInstance }` (rooms `order:<id>`, `ops:live`)
  - `driver:offline` `{ driverId, timestamp, _wsInstance }` (room `ops:live`)
  - `fraud:alert` `{ id, driverId, speedKmh, distanceKm, lat, lng, reason, detectedAt, _wsInstance }` (room `ops:live`)
  - `surge:update` `{ h3Cell, demand, supply, multiplier, tier, _wsInstance }` (room `ops:live`)
  - `parcel:scan:update` (room `ops:live`)

---

## 6. Frontend Applications & Features

All three apps use **React 18**, **Vite 5**, **Tailwind CSS 3**, **Leaflet 1.9**, **Socket.IO Client**, and **Lucide React**, and share the RideBook car brand mark (`public/logo.png` and `public/favicon.png`).

### 6.1 Rider Portal (`@ridebook/rider-portal`)
- **Ports:** `5177` (dev) / `5173` (preview).
- **Pages & Routing (`react-router-dom` v7):** `/` (`HomePage`), `/login` (`LoginPage`), `/signup` (`SignupPage`), `/activity` (`ActivityPage`), `/wallet` (`WalletPage`), `/account` (`AccountPage`), `/help` (`HelpPage`), `*` (`NotFoundPage`).
- **Core Features (`AppContext.jsx`, `HomePage.jsx`, `RideMap.jsx`, `Navbar.jsx`):**
  - **Service Modes:** `Ride` (`ORDER_TYPE = RIDE`), `Courier` (`ORDER_TYPE = DELIVERY`, Send/Receive mode + recipient), and `Rent` (Hourly Rental packages: `2 hrs · 20 km`, `4 hrs · 40 km`, `8 hrs · 80 km`).
  - **Rajasthan Preset Hubs & Interactive Map:** Jaipur, Ajmer, Bhilwara, Chittorgarh, Udaipur, Jodhpur; browser geolocation (`Current Location`), click-to-pin pickup/dropoff directly on Leaflet map, swap pickup/dropoff locations, clear inputs, and smooth `requestAnimationFrame` car interpolation (`520ms`).
  - **Dynamic Pricing & Promos:** 4 vehicle tiers (`RideBook Go`, `Premier`, `RideBook XL`, `Moto`), live H3 surge multiplier fetch from `/api/location/surge`, expandable fare breakdown (`baseFare`, `ratePerKm`, `distanceCharge`, `surgeExtra`, promo discount), and built-in promo catalog (`RIDEBOOK100`, `RIDE100`, `JAIPUR20`, `WELCOME50`) + custom promo code input.
  - **Real-Time Tracking & Resilience:** WebSocket `order:<id>` subscription (`order:status:update`, `driver:location:update`) paired with a `2.5s` fallback HTTP poll (`GET /api/orders/:id`), active order resume across page refreshes, toast alerts, notification bell drawer, and cookie consent banner.

### 6.2 Driver Simulator (`@ridebook/driver-simulator`)
- **Ports:** `5178` (dev) / `5174` (preview).
- **Core Features (`apps/driver-simulator/src/App.jsx`):**
  - **Auto-Authentication:** Automatically logs in or registers a `DRIVER` account via `/api/auth/*` and persists JWT + `driverId`.
  - **Hub Quick-Teleport & Online/Offline Control:** Instant teleport between the 6 Rajasthan hubs (`Jaipur`, `Ajmer`, `Bhilwara`, `Chittorgarh`, `Udaipur`, `Jodhpur`); toggling offline emits `driver:offline` to remove the driver from Redis dispatch immediately.
  - **500ms GPS Telemetry & Motion Simulation:** Streams `driver:location` every `500ms` over Socket.IO (`isSimulator: true`) and smoothly interpolates position & heading toward pickup (`EN_ROUTE`) and dropoff (`IN_PROGRESS`).
  - **15-Second Dispatch Offer Loop:** Receives live `driver:offer` events (with `3s` `/api/orders` fallback poll), displays a `200ms`-tick live 15-second countdown bar, and supports Accept (`POST /api/dispatch/offers/:id/accept`), Decline (`POST /api/dispatch/offers/:id/decline`), or automatic timeout expiry.
  - **Trip Workflow & Earnings Sync:** Progresses through `EN_ROUTE` → `ARRIVED` (`PREPARING_OR_ENROUTE`) → `IN_PROGRESS` (`PICKED_UP`) → `DELIVERED` (`PATCH /api/orders/:id/transition`), syncing today's INR earnings and recent completed trips from PostgreSQL.

### 6.3 Ops Admin Dashboard (`@ridebook/ops-admin-dashboard`)
- **Ports:** `5179` (dev) / `5175` (preview).
- **Core Features (`apps/ops-admin-dashboard/src/App.jsx`):**
  - **Live KPIs:** Online Drivers, Active Rides, Active Couriers, and Today's Revenue (INR), scoped by city filter (`ALL` or any of the 6 Rajasthan hubs) and browser timezone.
  - **Live Rajasthan Map:** Plots hub markers with online driver counts + live color-coded driver markers (green = available, blue = on active trip) updated via `ops:live` WebSocket events (`driver:location:update`, `driver:offline`, `order:status:update`) and `3s` `/api/ops/overview` polling.
  - **Live Dispatch Feed & Microservices Health Grid:** Displays the latest 50 orders with status badges and checks `/health` + round-trip latency across all 8 backend service ports (`4000`, `4011`, `4012`, `4020`, `4030`, `4040`, `4050`, `4060`).

---

## 7. Tools & Technology Stack

| Layer | Technology / Package | Version / Spec | Role |
| :--- | :--- | :--- | :--- |
| **Runtime** | Node.js (ESM) | `>=18.18.0` | Backend microservices & npm workspaces |
| **Web & Proxy** | Express | `^4.19.2` | REST APIs & SSE streaming |
| | `http-proxy-middleware` | `^3.0.0` | Gateway reverse-proxying |
| | `opossum` | `^8.1.4` | Downstream circuit breakers |
| | `helmet` / `cors` | `^7.1.0` / `^2.8.5` | Security headers & CORS |
| | Nginx (`nginx:1.27-alpine`) | `1.27` | Edge reverse proxy & `ip_hash` WS load balancer |
| **Real-Time** | `socket.io` & `socket.io-client` | `^4.7.5` | Bidirectional WebSockets |
| | `@socket.io/redis-adapter` | `^8.3.0` | Cross-instance WS room broadcasting |
| **Databases** | PostgreSQL (`postgres:16-alpine`) + `pg` | `16` / `^8.12.0` | OLTP ACID system of record |
| | MongoDB (`mongo:7`) + `mongoose` | `7` / `^8.5.1` | CQRS read store, parcel ledgers, GPS breadcrumbs |
| | Redis (`redis:7-alpine`) + `ioredis` | `7` / `^5.4.1` | GEO index, locks, rate limits, cache, Pub/Sub |
| **Messaging** | Redpanda (`v24.1.4`) + `kafkajs` | `v24.1.4` / `^2.2.4` | High-throughput partitioned event streaming |
| | Redpanda Console | `v2.5.2` | Kafka topic & consumer inspection UI (`:8081`) |
| | RabbitMQ (`3.13-management-alpine`) + `amqplib` | `3.13` / `^0.10.4` | Priority, Topic, Fanout, Delay TTL+DLX & DLQ |
| **Geospatial** | `h3-js` | `^4.1.0` | Uber H3 hexagonal cells (`res 8`) & `gridDisk` |
| | OSRM Driving API | `router.project-osrm.org` | Real road distance, ETA & polyline (with Haversine fallback) |
| **Security & Validation** | `jsonwebtoken` | `^9.0.2` | Stateless Bearer JWT (`sub`, `email`, `role`) |
| | `zod` | `^3.23.8` | Strict runtime schema validation |
| | `crypto.scryptSync` | Node built-in | Salted password hashing + timing-safe comparison |
| **Concurrency & Docs** | Node `worker_threads` | Node built-in | `GeoWorkerPool` (GPS/surge) & `pdfWorker` (PDFs) |
| | `pdfkit` | `^0.15.0` | Tax invoice PDF generation |
| **Observability** | `pino` | `^9.3.1` | Structured JSON logging |
| | Custom `metrics.js` | Prometheus v0.0.4 | HTTP latency, counters, gauges (`/metrics`, `/metrics/json`) |
| **Frontend** | React + React DOM | `^18.3.1` | SPA UI across all 3 portals |
| | Vite + `@vitejs/plugin-react` | `^5.3.4` / `^4.3.1` | Fast HMR dev server & production bundler |
| | Tailwind CSS + PostCSS + Autoprefixer | `^3.4.7` | Utility-first styling |
| | Leaflet | `^1.9.4` | OpenStreetMap interactive maps & custom markers |
| | `lucide-react` | `^1.92.0` | Vector UI icons |
| **Dev Orchestration** | `concurrently` | `^8.2.2` | Multi-service & multi-app dev runner |

---

## 8. System Design Concepts Implemented

1. **Transactional Outbox Pattern (`FOR UPDATE SKIP LOCKED`):** `order-service` writes order mutations and `outbox_events` in the same PostgreSQL ACID transaction, eliminating dual-write bugs between Postgres and Kafka; `OutboxRelayWorker` polls safely across concurrent workers with `SKIP LOCKED`.
2. **CQRS (Command Query Responsibility Segregation):** Writes go to normalized PostgreSQL (`order-service`), while reads project asynchronously via Kafka (`order-events`) into denormalized MongoDB `OrderTimeline` documents (`tracking-service`).
3. **Optimistic Concurrency Control (OCC):** Every order carries a `version` column; transitions execute `WHERE id = $1 AND status = $2 AND version = $3`, returning HTTP `409 Conflict` on concurrent races.
4. **Idempotency Keys:** `POST /orders` supports `Idempotency-Key` locked with `SELECT ... FOR UPDATE` inside the creation transaction, replaying identical responses (`X-Idempotency-Replayed: true`) on retries.
5. **Saga Compensation Pattern:** Cancelling a paid order triggers compensating business logic (`cancelOrderWithSaga`), reverting ledger funds (`REFUND`), transitioning `CANCELLED → REFUNDED`, and alerting the rider.
6. **Distributed Locking with Atomic Lua Release:** `acquireDistributedLock` (`SET key token NX EX 15`) prevents two orders from claiming one driver; `releaseDistributedLock` verifies ownership token via an atomic Redis Lua script before deleting.
7. **Sliding-Window Rate Limiting:** `api-gateway` uses Redis Sorted Sets (`ZREMRANGEBYSCORE` + `ZADD` + `ZCARD` + `PEXPIRE`) in an atomic `MULTI` pipeline with fail-open resilience.
8. **Circuit Breaker & Fast-Fail:** `opossum` circuit breakers (`errorThresholdPercentage: 60%`, `resetTimeout: 10s`, `volumeThreshold: 5`) protect the API Gateway from cascading downstream timeouts, failing fast with HTTP `503`.
9. **Cache-Aside & Write-Through with ±15% TTL Jitter:** Prevents thundering-herd cache stampedes (`jitterTtl` randomizes expiration by ±15%) while keeping CQRS & parcel reads sub-millisecond in Redis.
10. **Geospatial Indexing (`Redis GEO` + `Uber H3`):** Combines `GEOSEARCH` radius queries with H3 hexagonal `gridDisk(k=1)` proximity prioritization and H3-cell supply/demand surge multipliers (`1.0x–3.0x`).
11. **Road-Snapping & Fake-GPS Fraud Detection:** Filters stale out-of-order packets, detects physically impossible velocity jumps (`>180 km/h`), and dampens micro-GPS drift via exponential smoothing inside `worker_threads`.
12. **CPU Offloading via `worker_threads`:** Prevents Node.js event-loop blocking during GPS/surge math (`GeoWorkerPool`) and PDF invoice rendering (`pdfWorker`).
13. **Delay Queue Pattern (RabbitMQ TTL + DLX):** Implements non-blocking 15s driver offer expiry and 10m unpaid order cancellation using dead-letter routing instead of fragile in-memory timers.
14. **Priority Queuing & Dead-Letter Replay:** `notifications.priority.q` (`x-max-priority: 10`) prioritizes SOS/OTP over promos; failed messages route to `ridebook.dlq` and `dead-letter-topic` for inspection and one-click replay.
15. **Horizontal Sticky WebSockets + Missed-Event Catch-Up:** Two `ws-gateway` instances behind Nginx `ip_hash` share state via `@socket.io/redis-adapter`, Redis Pub/Sub (`ws:broadcast`), and a 50-event ring buffer (`ws:events:<room>`) queried via `/ws/sync`.
16. **Graceful Connection Draining:** Every service handles `SIGTERM`/`SIGINT` (`registerGracefulShutdown`) to drain HTTP/WS servers, flush MongoDB breadcrumb buffers, close Kafka/RabbitMQ/Redis/PG pools, and enforce a 10s safety timeout.

---

## 9. Docker Infrastructure, Environment & Running Guide

### 9.1 Docker Compose Services (`infra/docker-compose.yml`)

All containers share the `ridebook-net` bridge network with `restart: unless-stopped`, memory limits, and built-in healthchecks:

| Container | Image | Memory Limit | Host Ports | Notes |
| :--- | :--- | :---: | :--- | :--- |
| `ridebook-postgres` | `postgres:16-alpine` | `256m` | `5433:5432` | Auto-runs `infra/postgres/init.sql` into `postgres_data` volume |
| `ridebook-mongo` | `mongo:7` | `384m` | `27017:27017` | Persists to `mongo_data` volume |
| `ridebook-redis` | `redis:7-alpine` | `128m` | `6379:6379` | Append-only persistence, `96mb` maxmemory, `allkeys-lru` |
| `ridebook-rabbitmq` | `rabbitmq:3.13-management-alpine` | `384m` | `5672:5672`, `15672:15672` | Management UI at `http://localhost:15672` (`ridebook` / `ridebook_pass`) |
| `ridebook-redpanda` | `redpanda:v24.1.4` | `768m` | `19092:19092`, `18082:18082`, `9644:9644` | Kafka API on `localhost:19092` (512M single-SMP dev mode) |
| `ridebook-redpanda-console` | `console:v2.5.2` | `128m` | `8081:8080` | Kafka UI at `http://localhost:8081` |
| `ridebook-nginx` | `nginx:1.27-alpine` | `64m` | `8080:80` | Proxies to `host.docker.internal` ports `4000`, `4011`, `4012` |


### 9.2 Quick-Start Commands

```bash
# 1. Start Docker infrastructure (Postgres, MongoDB, Redis, RabbitMQ, Redpanda, Nginx)
npm run infra:up

# 2. Start all 8 backend service processes (with node --watch hot reload)
npm run dev:services

# 3. Start all 3 frontend Vite apps 
npm run dev:apps

# Or start backend services + frontend apps together:
npm run dev

# Infrastructure lifecycle helpers:
npm run infra:logs     # Tail container logs
npm run infra:down     # Stop containers
npm run infra:reset    # Stop containers and wipe volumes
```

### 9.3 Demo Seed Accounts (`infra/postgres/init.sql`)

| Role | Email | Password | Seeded Profile |
| :--- | :--- | :--- | :--- |
| `RIDER` | `rider@ridebook.io` | `password123` | Aarav Rider (`11111111-...`) |
| `DRIVER` | `driver@ridebook.io` | `password123` | Vikram Driver (`22222222-...`, `SEDAN`, `BR-01-OD-1001`, rating `4.92`) |
| `ADMIN` | `admin@ridebook.io` | `password123` | Meera OpsAdmin (`33333333-...`) |
