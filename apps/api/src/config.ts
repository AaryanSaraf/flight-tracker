import { z } from "zod";

const schema = z
  .object({
    HOST: z.string().default("127.0.0.1"),
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    // The folder of the built page, apps/web/out. Without it the API serves only data, as in development.
    WEB_ROOT: z.string().default(""),
    DATABASE_URL: z.url().default("postgres://flight:flight@127.0.0.1:5439/flight_tracker"),
    // Simulated unless asked otherwise, so a test or a forgotten terminal can't spend real credits.
    POSITION_PROVIDER: z.enum(["simulated", "opensky", "adsblol"]).default("simulated"),
    OPENSKY_CLIENT_ID: z.string().default(""),
    OPENSKY_CLIENT_SECRET: z.string().default(""),
    // The rest is set on Vercel only. The first one says that this is running there.
    VERCEL: z.string().default(""),
    /** Proves that the daily schedule is asking, and not a visitor. */
    CRON_SECRET: z.string().default(""),
    /** Where the spare picture is kept. Without it there is none. */
    BLOB_STORE_ID: z.string().default(""),
  })
  .superRefine((env, context) => {
    if (env.POSITION_PROVIDER !== "opensky") return;
    for (const name of ["OPENSKY_CLIENT_ID", "OPENSKY_CLIENT_SECRET"] as const) {
      if (!env[name]) context.addIssue({ code: "custom", path: [name], message: "Needed to use OpenSky" });
    }
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
