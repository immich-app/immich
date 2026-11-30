export const replaceById =
  <T extends { id: string }>(item: T) =>
  (items?: T[]) =>
    items?.map((existing) => (existing.id === item.id ? item : existing));

export const removeById =
  (id: string) =>
  <T extends { id: string }>(items?: T[]) =>
    items?.filter((item) => item.id !== id);

export const findOrFail =
  (id: string) =>
  <T extends { id: string }>(items: T[]) => {
    const item = items.find((item) => item.id === id);
    if (!item) {
      throw new Error(`Item ${id} not found`);
    }

    return item;
  };
