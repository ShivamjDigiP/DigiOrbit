// Every list of people is A to Z by display name. Never by how much anyone did.
export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

export function sortPeople<T>(list: readonly T[], name: (p: T) => string = (p) => (p as { name: string }).name): T[] {
  return [...list].sort((a, b) => byName(name(a), name(b)));
}
