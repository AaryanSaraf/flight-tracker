import pg from "pg";

export type Database = {
  ping(): Promise<boolean>;
  close(): Promise<void>;
};

export function createDatabase(url: string): Database {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 2_000,
    query_timeout: 2_000,
  });
  // An idle connection can drop at any time. Without a listener, that would crash the process.
  pool.on("error", () => {});

  return {
    async ping() {
      try {
        await pool.query("select 1");
        return true;
      } catch {
        return false;
      }
    },
    close: () => pool.end(),
  };
}
