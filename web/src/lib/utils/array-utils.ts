export const replaceById =
  <T extends { id: string }>(item: T) =>
  (items?: T[]) =>
    items?.map((existing) => (existing.id === item.id ? item : existing));

export const removeById =
  (id: string) =>
  <T extends { id: string }>(items?: T[]) =>
    items?.filter((item) => item.id !== id);
