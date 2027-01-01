import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import { type Options, parse } from "csv-parse";
import type { DirectoryFile } from "../directory.ts";
import type { TableName } from "../directory-store.ts";

const BATCH_ROWS = 10_000;

type Source = {
  days: number;
  url: string;
  csv: Options;
  /** Null leaves the row out. */
  read: (row: string[]) => (string | null)[] | null;
};

const HEADED: Options = { bom: true, from_line: 2, relax_column_count: true };

/** Each is one file for the whole world, offered for download. Nobody is asked about a single flight. */
const SOURCES: Record<TableName, Source> = {
  // Virtual Radar Server's public domain collection.
  airline: {
    days: 7,
    url: "https://raw.githubusercontent.com/vradarserver/standing-data/main/airlines/schema-01/airlines.csv",
    csv: HEADED,
    read: ([, name = "", icao = "", iata]) => (icao && name ? [icao, iata || null, name] : null),
  },
  // adsb.lol, ODbL.
  airport: {
    days: 7,
    url: "https://vrs-standing-data.adsb.lol/airports.csv.gz",
    csv: HEADED,
    // Routes name airports by the first column. It is the ICAO code, if the airport has one.
    read: ([code = "", name = "", , iata, city = "", , latitude = "", longitude = ""]) =>
      code && latitude && longitude ? [code, iata || null, name, city, latitude, longitude] : null,
  },
  route: {
    days: 1,
    url: "https://vrs-standing-data.adsb.lol/routes.csv.gz",
    csv: HEADED,
    // Its callsigns have no leading zeros.
    read: ([callsign = "", , , , stops = ""]) => (callsign && stops.includes("-") ? [callsign, stops] : null),
  },
  // Mictronics' database, ODC-By, as one file by tar1090-db. It also names private owners. We don't read those.
  aircraft: {
    days: 7,
    url: "https://github.com/wiedehopf/tar1090-db/raw/csv/aircraft.csv.gz",
    csv: { delimiter: ";", quote: false, relax_column_count: true },
    read: ([icao24 = "", registration, code, , type]) =>
      registration || type || code
        ? [icao24.toLowerCase(), registration || null, type || code || null]
        : null,
  },
};

export function createStandingData(
  options: { fetch?: typeof fetch } = {},
): readonly DirectoryFile<TableName>[] {
  const request: typeof fetch = options.fetch ?? ((...args) => fetch(...args));

  return (Object.keys(SOURCES) as TableName[]).map((name) => {
    const { days, url, csv, read } = SOURCES[name];
    return {
      name,
      days,
      async *rows(signal) {
        const response = await request(url, { signal });
        if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}`);
        const body = Readable.fromWeb(response.body as ReadableStream);
        const text = url.endsWith(".gz") ? body.compose(createGunzip()) : body;
        let batch: (string | null)[][] = [];
        for await (const row of text.compose(parse(csv))) {
          const kept = read(row);
          if (kept) batch.push(kept);
          if (batch.length < BATCH_ROWS) continue;
          yield batch;
          batch = [];
        }
        if (batch.length > 0) yield batch;
      },
    };
  });
}
