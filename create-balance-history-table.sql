-- Create balance_history table for tracking balance over time
-- This table stores balance snapshots for the balance graph feature

-- Create the balance_history table
CREATE TABLE IF NOT EXISTS balance_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at timestamptz NOT NULL DEFAULT now(),
  balance numeric(24,8) NOT NULL,
  total_pnl numeric(24,8) DEFAULT 0,
  meta jsonb DEFAULT '{}'::jsonb
);

-- Create index for faster queries
CREATE INDEX IF NOT EXISTS idx_balance_history_created_at ON balance_history(created_at DESC);

-- Create function to get or calculate current balance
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
  
  -- If no balance history exists, start with $1000
  IF last_balance IS NULL THEN
    last_balance := 1000;
  END IF;
  
  -- Get total PnL from closed trades since last balance record
  SELECT COALESCE(SUM(pnl), 0) INTO total_trades_pnl
  FROM trades_log
  WHERE status = 'closed'
  AND (closed_at > (SELECT MAX(created_at) FROM balance_history) OR (SELECT MAX(created_at) FROM balance_history) IS NULL);
  
  RETURN last_balance + total_trades_pnl;
END;
$$ LANGUAGE plpgsql;

-- Insert initial balance snapshot ($1000 starting balance)
INSERT INTO balance_history (balance, total_pnl, meta)
VALUES (1000, 0, '{"note": "Initial balance"}'::jsonb)
ON CONFLICT DO NOTHING;

-- Show current balance
SELECT get_current_balance() as current_balance;

-- Show balance history
SELECT * FROM balance_history ORDER BY created_at DESC;

-- Success message
\echo '✅ balance_history table created successfully!'
\echo '✅ Initial $1000 balance inserted'
\echo '✅ get_current_balance() function created'






