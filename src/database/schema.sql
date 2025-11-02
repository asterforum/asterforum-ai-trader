-- PostgreSQL Schema for Rolling Window Storage
-- Keeps only the latest 50 prompts and 50 trades

-- Extensions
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
  symbol text NOT NULL CHECK (symbol IN ('BTCUSDT','ETHUSDT','SOLUSDT','ASTERUSDT','BNBUSDT')),
  side text NOT NULL CHECK (side IN ('long','short')),
  leverage int,
  qty numeric(24,8),
  entry_price numeric(24,8),
  liquidation_price numeric(24,8),
  status text NOT NULL DEFAULT 'opened' CHECK (status IN ('opened','closed','canceled','rejected')),
  pnl numeric(24,8),
  rationale text,
  meta jsonb DEFAULT '{}'::jsonb,
  -- Additional fields for UI-ready trades table
  exit_price numeric(24,8),
  total_fees numeric(24,8) DEFAULT 0,
  closed_at timestamptz,
  -- TP/SL tracking columns
  take_profit numeric(24,8),
  stop_loss numeric(24,8),
  trailing_stop numeric(24,8),
  tpsl_notes text,
  tpsl_set_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_trades_log_created_at ON trades_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trades_log_status_created_at ON trades_log(status, created_at DESC);

-- Generic function to prune tables to last 50 rows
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

-- Generic function to prune trades_log to last 25 rows
CREATE OR REPLACE FUNCTION prune_trades_to_last_25() RETURNS void AS $$
BEGIN
  WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY created_at DESC) AS rn
    FROM trades_log
  )
  DELETE FROM trades_log t
  USING ranked r
  WHERE t.id = r.id AND r.rn > 25;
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

-- Trigger function for trades_log pruning (keep only 25)
CREATE OR REPLACE FUNCTION trg_trades_log_prune() RETURNS trigger AS $$
BEGIN
  PERFORM prune_trades_to_last_25();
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

-- UI-ready view for last 50 trades with computed columns
CREATE OR REPLACE VIEW last_50_trades_view AS
SELECT
  t.id,
  UPPER(t.side) AS side,
  REPLACE(t.symbol, 'USDT', '') AS coin,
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
  t.updated_at
FROM trades_log t
ORDER BY t.created_at DESC
LIMIT 50;

-- Balance history table for tracking balance over time
CREATE TABLE IF NOT EXISTS balance_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at timestamptz NOT NULL DEFAULT now(),
  balance numeric(24,8) NOT NULL,
  total_pnl numeric(24,8) DEFAULT 0,
  meta jsonb DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_balance_history_created_at ON balance_history(created_at DESC);

-- Function to get or calculate current balance
CREATE OR REPLACE FUNCTION get_current_balance() RETURNS numeric AS $$
DECLARE
  last_balance numeric;
  total_trades_pnl numeric;
BEGIN
  -- Get the latest balance from history
  SELECT balance INTO last_balance
  FROM balance_history
  ORDER BY created_at DESC
  LIMIT 1;
  
  -- If no balance history exists, start with $5000
  IF last_balance IS NULL THEN
    last_balance := 5000;
  END IF;
  
  -- Get total PnL from closed trades since last balance record
  SELECT COALESCE(SUM(pnl), 0) INTO total_trades_pnl
  FROM trades_log
  WHERE status = 'closed'
  AND (closed_at > (SELECT MAX(created_at) FROM balance_history) OR (SELECT MAX(created_at) FROM balance_history) IS NULL);
  
  RETURN last_balance + total_trades_pnl;
END;
$$ LANGUAGE plpgsql;

