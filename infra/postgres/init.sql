-- ====================================================================
-- OmniDispatch PostgreSQL Initialization Script
-- Auto-executed on first container startup
-- ====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users Table
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('RIDER', 'DRIVER', 'ADMIN')),
  phone VARCHAR(30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 2. Drivers Table
CREATE TABLE IF NOT EXISTS drivers (
  id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type VARCHAR(20) NOT NULL DEFAULT 'SEDAN' CHECK (vehicle_type IN ('BIKE', 'AUTO', 'SEDAN', 'VAN')),
  vehicle_plate VARCHAR(32) UNIQUE NOT NULL,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  rating NUMERIC(3, 2) NOT NULL DEFAULT 4.85,
  fraud_strikes INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_drivers_online ON drivers(is_online);

-- 3. Orders Table (Strict FSM + Optimistic Locking via `version`)
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_type VARCHAR(20) NOT NULL CHECK (order_type IN ('RIDE', 'DELIVERY', 'PARCEL')),
  rider_id UUID NOT NULL REFERENCES users(id),
  driver_id UUID REFERENCES drivers(id),
  status VARCHAR(30) NOT NULL DEFAULT 'PLACED' CHECK (
    status IN (
      'PLACED',
      'PAYMENT_PENDING',
      'ACCEPTED',
      'PREPARING_OR_ENROUTE',
      'PICKED_UP',
      'DELIVERED',
      'CANCELLED',
      'REFUNDED'
    )
  ),
  version INT NOT NULL DEFAULT 1,
  pickup_lat DOUBLE PRECISION NOT NULL,
  pickup_lng DOUBLE PRECISION NOT NULL,
  pickup_address TEXT NOT NULL DEFAULT '',
  dropoff_lat DOUBLE PRECISION NOT NULL,
  dropoff_lng DOUBLE PRECISION NOT NULL,
  dropoff_address TEXT NOT NULL DEFAULT '',
  h3_pickup_cell VARCHAR(20),
  fare_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  surge_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.00,
  awb_number VARCHAR(32) UNIQUE,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_rider ON orders(rider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_driver ON orders(driver_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

-- 4. Idempotency Keys Table
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key VARCHAR(128) PRIMARY KEY,
  user_id UUID NOT NULL,
  request_path VARCHAR(255) NOT NULL,
  status_code INT NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);

-- 5. Payment Ledger (Double-entry style audit)
CREATE TABLE IF NOT EXISTS payment_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  entry_type VARCHAR(20) NOT NULL CHECK (entry_type IN ('CHARGE', 'REFUND', 'PAYOUT')),
  amount NUMERIC(10, 2) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  provider_ref VARCHAR(128) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_ledger_order ON payment_ledger(order_id);

-- 6. Transactional Outbox Table
CREATE TABLE IF NOT EXISTS outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type VARCHAR(50) NOT NULL,
  aggregate_id UUID NOT NULL,
  event_type VARCHAR(80) NOT NULL,
  topic VARCHAR(80) NOT NULL DEFAULT 'order-events',
  partition_key VARCHAR(128) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PUBLISHED', 'FAILED')),
  retry_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events(status, created_at) WHERE status = 'PENDING';

-- 7. Seed Default Demo Accounts (Password for all demo accounts: "password123")
-- SHA-256 salted format handled by shared/src/auth.js ("demo_salt:...")
INSERT INTO users (id, email, password_hash, full_name, role, phone)
VALUES
  ('11111111-1111-1111-1111-111111111111', 'rider@omnidispatch.io', 'plain:password123', 'Aarav Rider', 'RIDER', '+91-9800000001'),
  ('22222222-2222-2222-2222-222222222222', 'driver@omnidispatch.io', 'plain:password123', 'Vikram Driver', 'DRIVER', '+91-9800000002'),
  ('33333333-3333-3333-3333-333333333333', 'admin@omnidispatch.io', 'plain:password123', 'Meera OpsAdmin', 'ADMIN', '+91-9800000003')
ON CONFLICT (email) DO NOTHING;

INSERT INTO drivers (id, vehicle_type, vehicle_plate, is_online, rating)
VALUES
  ('22222222-2222-2222-2222-222222222222', 'SEDAN', 'BR-01-OD-1001', TRUE, 4.92)
ON CONFLICT (id) DO NOTHING;
