import { next } from './versions.mjs';

const tag = process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME;
const repo = 'https://github.com/immich-app/immich';
export const version = tag || 'Next';
export const origin = tag ? `https://docs.${tag}.archive.immich.app` : next;
export const releaseNotes = repo + '/releases' + (tag ? '/tag/' + tag : '');
export const source = (path) => `${repo}/blob/${process.env.GITHUB_SHA || tag || 'main'}/docs/${path}`;
