import de from '#i18n/de.json';
import en from '#i18n/en.json';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { QueueName } from '@immich/sdk';
import { addMessages, locale, waitLocale } from 'svelte-i18n';
import { get } from 'svelte/store';
import { expect } from 'vitest';
import Page from './+page.svelte';
import { load } from './+page.ts';

const thumbnails = 'Admin.thumbnail_generation_job';
const metadata = 'Admin.metadata_extraction_job';

const beforeNextRefresh = { timeout: 1000 };

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});

test('lists the queues with their counts and paused state', async ({ data, render, settle, app }) => {
  data.addQueues([
    factory.queue({ name: QueueName.ThumbnailGeneration, statistics: { active: 3, waiting: 4, delayed: 1 } }),
    factory.queue({ name: QueueName.MetadataExtraction, isPaused: true, statistics: { waiting: 7 } }),
  ]);

  await render(Page, load);
  await settle();

  await expect.element(app.admin.queues.count(thumbnails, 3), beforeNextRefresh).toBeVisible();
  await expect.element(app.admin.queues.count(thumbnails, 5), beforeNextRefresh).toBeVisible();
  await expect.element(app.admin.queues.pausedBadge(thumbnails), beforeNextRefresh).not.toBeInTheDocument();
  await expect.element(app.admin.queues.pauseButton(thumbnails), beforeNextRefresh).toBeVisible();

  await expect.element(app.admin.queues.count(metadata, 7), beforeNextRefresh).toBeVisible();
  await expect.element(app.admin.queues.pausedBadge(metadata), beforeNextRefresh).toBeVisible();
  await expect.element(app.admin.queues.resumeButton(metadata), beforeNextRefresh).toBeVisible();
});

test('pausing a queue from its card shows it paused', async ({ data, render, settle, api, app }) => {
  data.addQueues(factory.queue({ name: QueueName.ThumbnailGeneration, statistics: { active: 1, waiting: 2 } }));
  await render(Page, load);
  await settle();

  await app.admin.queues.pauseButton(thumbnails).click();
  await settle();

  expect(api.runQueueCommandLegacy).toHaveBeenCalledWith({
    params: { name: QueueName.ThumbnailGeneration },
    body: { command: 'pause', force: false },
  });
  await expect.element(app.admin.queues.pausedBadge(thumbnails), beforeNextRefresh).toBeVisible();
  await expect.element(app.admin.queues.resumeButton(thumbnails), beforeNextRefresh).toBeVisible();
});

test('resuming a queue from its card shows it running', async ({ data, render, settle, api, app }) => {
  data.addQueues(factory.queue({ name: QueueName.ThumbnailGeneration, isPaused: true, statistics: { waiting: 2 } }));
  await render(Page, load);
  await settle();

  await app.admin.queues.resumeButton(thumbnails).click();
  await settle();

  expect(api.runQueueCommandLegacy).toHaveBeenCalledWith({
    params: { name: QueueName.ThumbnailGeneration },
    body: { command: 'resume', force: false },
  });
  await expect.element(app.admin.queues.pausedBadge(thumbnails), beforeNextRefresh).not.toBeInTheDocument();
  await expect.element(app.admin.queues.pauseButton(thumbnails), beforeNextRefresh).toBeVisible();
});

test('clearing a queue from its card empties its waiting jobs', async ({ data, render, settle, api, app }) => {
  data.addQueues(factory.queue({ name: QueueName.ThumbnailGeneration, statistics: { active: 1, waiting: 6 } }));
  await render(Page, load);
  await settle();

  await app.admin.queues.clearButton(thumbnails).click();
  await settle();

  expect(api.runQueueCommandLegacy).toHaveBeenCalledWith({
    params: { name: QueueName.ThumbnailGeneration },
    body: { command: 'empty', force: false },
  });
  await expect.element(app.admin.queues.count(thumbnails, 6), beforeNextRefresh).not.toBeInTheDocument();
  await expect.element(app.admin.queues.clearButton(thumbnails), beforeNextRefresh).not.toBeInTheDocument();
});

test('resetting all faces asks for confirmation first', async ({ data, render, settle, api, app }) => {
  data.userConfig.machineLearning.enabled = true;
  data.addQueues(factory.queue({ name: QueueName.FaceDetection }));
  await render(Page, load);
  await settle();

  await app.admin.queues.resetButton('Admin.face_detection').click();
  await expect.element(app.admin.queues.reprocessAllFacesMessage).toBeVisible();
  await app.cancelButton.click();
  await settle();

  expect(api.runQueueCommandLegacy).not.toHaveBeenCalled();

  await app.admin.queues.resetButton('Admin.face_detection').click();
  await app.confirmButton.click();
  await settle();

  expect(api.runQueueCommandLegacy).toHaveBeenCalledWith({
    params: { name: QueueName.FaceDetection },
    body: { command: 'start', force: true },
  });
});

test('resume paused jobs resumes every paused queue', async ({ data, render, settle, api, app }) => {
  data.addQueues([
    factory.queue({ name: QueueName.ThumbnailGeneration, isPaused: true, statistics: { waiting: 1 } }),
    factory.queue({ name: QueueName.MetadataExtraction, isPaused: true, statistics: { waiting: 1 } }),
    factory.queue({ name: QueueName.VideoConversion, statistics: { waiting: 1 } }),
  ]);
  await render(Page, load);
  await settle();

  await app.admin.queues.resumePausedButton.click();
  await settle();

  expect(api.runQueueCommandLegacy.calls).toHaveLength(2);
  expect(api.runQueueCommandLegacy).toHaveBeenCalledWith({
    params: { name: QueueName.ThumbnailGeneration },
    body: { command: 'resume', force: false },
  });
  expect(api.runQueueCommandLegacy).toHaveBeenCalledWith({
    params: { name: QueueName.MetadataExtraction },
    body: { command: 'resume', force: false },
  });
  await expect.element(app.admin.queues.anyPausedBadge, beforeNextRefresh).not.toBeInTheDocument();
  await expect.element(app.admin.queues.resumePausedButton, beforeNextRefresh).not.toBeInTheDocument();
});

test('refreshes the queues every three seconds', async ({ data, render, settle, app }) => {
  data.addQueues(factory.queue({ name: QueueName.ThumbnailGeneration, statistics: { active: 1, waiting: 2 } }));
  await render(Page, load);
  await settle();
  await expect.element(app.admin.queues.count(thumbnails, 2), beforeNextRefresh).toBeVisible();

  data.addQueues(factory.queue({ name: QueueName.ThumbnailGeneration, statistics: { active: 1, waiting: 9 } }));
  vi.advanceTimersByTime(2999);
  await settle();
  await expect.element(app.admin.queues.count(thumbnails, 2), beforeNextRefresh).toBeVisible();

  vi.advanceTimersByTime(1);
  await settle();
  await expect.element(app.admin.queues.count(thumbnails, 9), beforeNextRefresh).toBeVisible();
});

test('formats large failed and delayed counts without turning into NaN', async ({ data, render, settle, app }) => {
  const previousLocale = get(locale);
  addMessages('en', {
    admin: {
      jobs_failed: en.admin.jobs_failed,
      jobs_delayed: en.admin.jobs_delayed,
    },
  });
  await locale.set('en');
  await waitLocale('en');

  try {
    data.addQueues([
      factory.queue({ name: QueueName.ThumbnailGeneration, statistics: { failed: 1234, delayed: 5678 } }),
      factory.queue({ name: QueueName.MetadataExtraction, statistics: { failed: 42, delayed: 7 } }),
    ]);

    await render(Page, load);
    await settle();

    const thumbnailCard = app.admin.queues.card(thumbnails);
    await expect.element(thumbnailCard.getByText('1,234 failed', { exact: true }), beforeNextRefresh).toBeVisible();
    await expect.element(thumbnailCard.getByText('5,678 delayed', { exact: true }), beforeNextRefresh).toBeVisible();

    const metadataCard = app.admin.queues.card(metadata);
    await expect.element(metadataCard.getByText('42 failed', { exact: true }), beforeNextRefresh).toBeVisible();
    await expect.element(metadataCard.getByText('7 delayed', { exact: true }), beforeNextRefresh).toBeVisible();
  } finally {
    await locale.set(previousLocale);
    await waitLocale();
  }
});

test('formats large failed and delayed counts with the locale separator', async ({ data, render, settle, app }) => {
  // The count must be formatted by the message's locale, not pre-formatted into a string first.
  const previousLocale = get(locale);
  addMessages('de', {
    admin: {
      jobs_failed: de.admin.jobs_failed,
      jobs_delayed: de.admin.jobs_delayed,
    },
  });
  await locale.set('de');
  await waitLocale('de');

  try {
    data.addQueues(factory.queue({ name: QueueName.ThumbnailGeneration, statistics: { failed: 1234, delayed: 5678 } }));

    await render(Page, load);
    await settle();

    const thumbnailCard = app.admin.queues.card(thumbnails);
    await expect
      .element(thumbnailCard.getByText('1.234 fehlgeschlagen', { exact: true }), beforeNextRefresh)
      .toBeVisible();
    await expect.element(thumbnailCard.getByText('5.678 verzögert', { exact: true }), beforeNextRefresh).toBeVisible();
  } finally {
    await locale.set(previousLocale);
    await waitLocale();
  }
});
