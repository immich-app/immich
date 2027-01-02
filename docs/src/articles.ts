import { getCollection } from 'astro:content';

export function getArticles() {
  return getCollection('docs', ({ data }) => import.meta.env.DEV || !data.draft);
}
