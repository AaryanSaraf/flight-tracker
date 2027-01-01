import { type Spare, spareSchema } from "@flight-tracker/contracts";
import { get, put } from "@vercel/blob";

/** One picture outside the database, so visitors have something to see while that is down. */
export type SpareStore = {
  save(spare: Spare): Promise<void>;
  read(source: Spare["live"]["source"]): Promise<Spare | null>;
};

const SECONDS = 60;
const pathOf = (source: string) => `spare/${source}.json`;

/** Finds its store and its key in the environment, where Vercel puts them. */
export function createBlobSpareStore(): SpareStore {
  return {
    async save(spare) {
      await put(pathOf(spare.live.source), JSON.stringify(spare), {
        access: "private",
        allowOverwrite: true,
        contentType: "application/json",
        cacheControlMaxAge: SECONDS,
      });
    },
    async read(source) {
      const found = await get(pathOf(source), { access: "private" });
      if (found?.statusCode !== 200) return null;
      return spareSchema.parse(await new Response(found.stream).json());
    },
  };
}

/** On your own computer there is nowhere to keep one. */
export const noSpareStore: SpareStore = { save: async () => {}, read: async () => null };
