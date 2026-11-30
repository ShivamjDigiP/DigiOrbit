// "u/<id>/rest" belongs to that person; anything else to "local" (single-user mode, or shared keys like sessions).
export function splitKey(key: string): { user: string; rest: string } {
  const m = /^u\/([^/]+)\/(.+)$/.exec(key);
  return m ? { user: m[1], rest: m[2] } : { user: "local", rest: key };
}
