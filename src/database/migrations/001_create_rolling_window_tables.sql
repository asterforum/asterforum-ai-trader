-- Rolling Window Storage Migration
-- Creates tables for storing last 50 prompts and trades with automatic pruning

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- prompts_log table - keeps the last 50 LLM exchanges
CREATE TABLE IF NOT EXISTS prompts_log (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at timestamptz NOT NULL DEFAULT now(),
  model text NOT NULL,
  prompt_text text NOT NULL,
  response_text text NOT NULL,
  meta jsonb DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_prompts_log_created_at ON prompts_log(created_at DESC);

-- trades_log table - keeps the last 50 trades (executed positions)
CREATE TABLE IF NOT EXISTS trades_log (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  symbol text NOT NULL CHECK (symbol IN ('BTCUSDT','ETHUSDT','SOLUSDT','ASTERUSDT','XRPUSDT')),
  side text NOT NULL CHECK (side IN ('long','short')),
  leverage int,
  qty numeric(24,8),
  entry_price numeric(24,8),
  stop_loss numeric(24,8),
  take_profit numeric(24,8),
  liquidation_price numeric(24,8),
  status text NOT NULL DEFAULT 'opened' CHECK (status IN ('opened','closed','canceled','rejected')),
  pnl numeric(24,8),
  rationale text,
  meta jsonb DEFAULT '{}'::jsonb,
  -- Additional fields for UI-ready data
  exit_price numeric(24,8),
  total_fees numeric(24,8) DEFAULT 0,
  closed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_trades_log_created_at ON trades_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trades_log_status_created_at ON trades_log(status, created_at DESC);

-- Generic pruning function
CREATE OR REPLACE FUNCTION prune_to_last_50(table_name text) RETURNS void AS $$
BEGIN
  EXECUTE format($fmt$
    WITH ranked AS (
      SELECT id, ROW_NUMBER() OVER (ORDER BY created_at DESC) AS rn
      FROM %I
    )
    DELETE FROM %I t
    USING ranked r
    WHERE t.id = r.id AND r.rn > 50;
  $fmt$, table_name, table_name);
END;
$$ LANGUAGE plpgsql;

-- Trigger function for prompts_log pruning
CREATE OR REPLACE FUNCTION trg_prompts_log_prune() RETURNS trigger AS $$
BEGIN
  PERFORM prune_to_last_50('prompts_log');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prompts_log_after_insert ON prompts_log;
CREATE TRIGGER trg_prompts_log_after_insert
AFTER INSERT ON prompts_log
FOR EACH STATEMENT EXECUTE FUNCTION trg_prompts_log_prune();

-- Trigger function for trades_log pruning
CREATE OR REPLACE FUNCTION trg_trades_log_prune() RETURNS trigger AS $$
BEGIN
  PERFORM prune_to_last_50('trades_log');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_trades_log_after_insert ON trades_log;
CREATE TRIGGER trg_trades_log_after_insert
AFTER INSERT ON trades_log
FOR EACH STATEMENT EXECUTE FUNCTION trg_trades_log_prune();

-- Update trigger to maintain updated_at
CREATE OR REPLACE FUNCTION trg_set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_trades_log_set_updated ON trades_log;
CREATE TRIGGER trg_trades_log_set_updated
BEFORE UPDATE ON trades_log
FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

-- UI-ready view for last 50 trades
CREATE OR REPLACE VIEW last_50_trades_view AS
SELECT
  t.id,
  UPPER(t.side) AS side,
  t.symbol AS coin,
  t.entry_price,
  t.exit_price,
  t.qty AS quantity,
  -- Holding time as interval (open → close, or open → now() if still open)
  age(COALESCE(t.closed_at, now()), t.created_at) AS holding_time,
  (t.qty * t.entry_price) AS notional_entry,
  CASE
    WHEN t.exit_price IS NOT NULL THEN (t.qty * t.exit_price)
    ELSE NULL
  END AS notional_exit,
  t.total_fees,
  t.pnl AS net_pnl,
  t.created_at,
  t.updated_at,
  t.status,
  t.rationale
FROM trades_log t
ORDER BY t.created_at DESC
LIMIT 50;

