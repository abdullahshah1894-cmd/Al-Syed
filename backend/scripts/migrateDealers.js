const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const { Pool } = require("pg");

const SQL = `
CREATE TABLE IF NOT EXISTS dealers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  phone TEXT,
  notes TEXT,
  opening_balance NUMERIC(14,2) DEFAULT 0,
  is_deleted BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE dealers ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS dealer_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dealer_id UUID NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('sale', 'payment', 'replace')),
  date DATE DEFAULT ((now() AT TIME ZONE 'Asia/Karachi')::date),
  invoice_number TEXT,
  items JSONB DEFAULT '[]',
  total NUMERIC(14,2) DEFAULT 0,
  paid NUMERIC(14,2) DEFAULT 0,
  notes TEXT,
  is_deleted BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE dealer_transactions ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS dealer_transactions_dealer_idx ON dealer_transactions (dealer_id);

-- RLS policies for service role
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'dealers' AND policyname = 'service_role_dealers'
  ) THEN
    CREATE POLICY service_role_dealers ON dealers FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'dealer_transactions' AND policyname = 'service_role_dealer_txs'
  ) THEN
    CREATE POLICY service_role_dealer_txs ON dealer_transactions FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
`;

module.exports = { SQL };

if (require.main === module) {
  const DB_URL = process.env.DATABASE_URL;
  if (!DB_URL) {
    console.error("Missing DATABASE_URL in environment");
    process.exit(1);
  }
  const pool = new Pool({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });

  (async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(SQL);
      await client.query("COMMIT");
      console.log("[Migrate] Dealers tables created successfully.");
    } catch (err) {
      await client.query("ROLLBACK");
      console.error("[Migrate Error]", err.message);
      process.exitCode = 1;
    } finally {
      client.release();
      await pool.end();
    }
  })();
}
