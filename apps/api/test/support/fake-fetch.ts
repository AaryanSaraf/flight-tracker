import { readFileSync } from "node:fs";

type Call = { url: string; init: RequestInit | undefined };

/** Stands in for the internet: answers each request with the next response, and remembers what was asked. */
export function fakeFetch(...answers: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const answer = answers.shift();
    if (!answer) throw new Error(`Nothing prepared for ${url}`);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

/** A real response, recorded earlier. See the README beside the files. */
export function recorded(file: string, headers: Record<string, string> = {}): Response {
  const body = readFileSync(new URL(`../fixtures/providers/${file}`, import.meta.url));
  return new Response(body, { headers });
}
