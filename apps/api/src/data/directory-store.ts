import { z } from "zod";
import type { Database } from "./database.ts";
import type { Directory, DirectoryFile } from "./directory.ts";

/** What each downloaded row holds, in this order. */
const COLUMNS = {
  airline: ["icao text", "iata text", "name text"],
  airport: [
    "icao text",
    "iata text",
    "name text",
    "city text",
    "latitude double precision",
    "longitude double precision",
  ],
  // Postgres can't take apart a list of lists, so the stops arrive as one text: EGLL-KJFK.
  route: ["callsign text", "stops text"],
  aircraft: ["icao24 text", "registration text", "type text"],
} as const;

export type TableName = keyof typeof COLUMNS;

export type DirectoryStore = Directory & {
  /** When this table was last replaced, in Unix milliseconds. */
  importedAt(name: TableName): Promise<number | null>;
  /** Replaces the whole table. Until it is complete, everyone keeps seeing the old one. */
  replace(file: DirectoryFile<TableName>, signal: AbortSignal): Promise<number>;
};

const nullable = z.string().nullable();
const airlineRow = z.object({ icao: z.string(), iata: nullable, name: z.string() });
const airportRow = airlineRow.extend({ city: z.string(), latitude: z.number(), longitude: z.number() });
const routeRow = z.object({ callsign: z.string(), stops: z.array(z.string()) });
const aircraftRow = z.object({ registration: nullable, type: nullable });

/** Throws if a file shrinks to less than this share of the last one: that is a broken download, not news. */
const SMALLEST_SHARE = 0.5;

export function createDirectoryStore(
  database: Pick<Database, "query" | "transaction" | "migrate">,
): DirectoryStore {
  let ready: Promise<void> | undefined;
  /** The tables are prepared on first use, so the API can start while the database is still down. */
  async function prepare() {
    ready ??= database.migrate();
    try {
      await ready;
    } catch (error) {
      ready = undefined;
      throw error;
    }
  }
  async function query(text: string, values: unknown[]) {
    await prepare();
    return database.query(text, values);
  }

  async function lastImport(name: TableName) {
    const [row] = await query("select finished_at, rows from directory_import where name = $1", [name]);
    return row && z.object({ finished_at: z.date(), rows: z.number() }).parse(row);
  }

  return {
    ready: async () => (await lastImport("route")) !== undefined,
    importedAt: async (name) => (await lastImport(name))?.finished_at.getTime() ?? null,

    async airlines(codes) {
      const rows = await query("select icao, iata, name from airline where icao = any($1)", [codes]);
      return rows.map((row) => airlineRow.parse(row));
    },
    async airports(codes) {
      const rows = await query(
        "select icao, iata, name, city, latitude, longitude from airport where icao = any($1)",
        [codes],
      );
      return rows.map((row) => airportRow.parse(row));
    },
    async routes(callsigns) {
      const rows = await query("select callsign, stops from route where callsign = any($1)", [callsigns]);
      return new Map(rows.map((row) => routeRow.parse(row)).map(({ callsign, stops }) => [callsign, stops]));
    },
    async aircraft(icao24) {
      const [row] = await query("select registration, type from aircraft where icao24 = $1", [icao24]);
      return row ? aircraftRow.parse(row) : null;
    },

    async replace({ name, rows }, signal) {
      const before = (await lastImport(name))?.rows ?? 0;
      const columns = COLUMNS[name];
      const values = columns.map((column) => {
        const [title] = column.split(" ");
        return title === "stops" ? "string_to_array(stops, '-')" : title;
      });
      const types = columns.map((column, i) => `$${i + 1}::${column.slice(column.indexOf(" ") + 1)}[]`);
      const titles = columns.map((column) => column.split(" ")[0]);
      let count = 0;
      await database.transaction(async (run) => {
        await run(`create table ${name}_next (like ${name} including all)`);
        for await (const batch of rows(signal)) {
          const added = await run(
            `with added as (
               insert into ${name}_next select ${values.join(", ")}
               from unnest(${types.join(", ")}) as row (${titles.join(", ")})
               on conflict do nothing returning 1
             ) select count(*)::integer as count from added`,
            columns.map((_, i) => batch.map((row) => row[i] ?? null)),
          );
          count += z.object({ count: z.number() }).parse(added[0]).count;
        }
        signal.throwIfAborted();
        if (count === 0 || count < before * SMALLEST_SHARE)
          throw new Error(`The new ${name} file has ${count} rows, and the last one had ${before}`);
        await run(`drop table ${name}`);
        await run(`alter table ${name}_next rename to ${name}`);
        await run(
          `insert into directory_import (name, finished_at, rows) values ($1, now(), $2)
           on conflict (name) do update set finished_at = excluded.finished_at, rows = excluded.rows`,
          [name, count],
        );
      });
      return count;
    },
  };
}
