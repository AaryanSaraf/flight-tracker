import { z } from "zod";

/** Everything the web app and the API must agree on lives in this package. */

export const statusSchema = z.object({
  database: z.enum(["up", "down"]),
  polling: z.object({
    creditsPerDay: z.number().int().positive(),
    creditsPerPoll: z.number().int().positive(),
    /** Seconds between upstream polls if someone watches all day. The same for 1 viewer or 1,000,000. */
    secondsBetweenPolls: z.number().positive(),
  }),
});

export type Status = z.infer<typeof statusSchema>;
