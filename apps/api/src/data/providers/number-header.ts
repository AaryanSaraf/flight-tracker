/** Null when the header is missing or isn't a number. */
export function numberHeader(response: Response, name: string): number | null {
  const text = response.headers.get(name)?.trim();
  const value = text ? Number(text) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}
