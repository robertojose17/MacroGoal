export const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function actorAllowed(actors: string[] | null, id: string) {
  return uuid(id) && (actors === null || actors.includes(id.toLowerCase()));
}

