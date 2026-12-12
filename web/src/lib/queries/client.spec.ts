import { executeMutation, fetchFirstPage, queryClient } from '#lib/queries/client.ts';
import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
import { getPublicConfigQuery } from '#lib/queries/config-public.query.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { getDatabaseBackupsQuery } from '#lib/queries/database-backup.query.ts';
import { getAllPeoplePagesQuery } from '#lib/queries/person.query.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { deleteTagMutation } from '#lib/queries/tag.query.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { toastManager } from '@immich/ui';
import { QueryObserver, type QueryKey, type QueryObserverOptions } from '@tanstack/svelte-query';
import { noop } from 'lodash-es';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

const ONE_HOUR = 60 * 60 * 1000;

const preloadThenIdle = async <TQueryFnData, TData, TQueryKey extends QueryKey>(
  options: QueryObserverOptions<TQueryFnData, Error, TData, TQueryFnData, TQueryKey>,
) => {
  queryClient.removeQueries({ queryKey: options.queryKey, exact: true });
  await queryClient.query(options);
  const unsubscribe = new QueryObserver(queryClient, options).subscribe(noop);
  unsubscribe();

  vi.advanceTimersByTime(ONE_HOUR);

  return queryClient.getQueryData(options.queryKey);
};

describe('queryClient', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('keeps query after its observers unmount and the app idles', () => {
    test('admin config', async ({ data }) => {
      await expect(preloadThenIdle(getAdminConfigQuery())).resolves.toEqual(data.adminConfig);
    });

    test('public config', async ({ data }) => {
      await expect(preloadThenIdle(getPublicConfigQuery())).resolves.toEqual(data.publicConfig);
    });

    test('user config', async ({ data }) => {
      await expect(preloadThenIdle(getUserConfigQuery())).resolves.toEqual(data.userConfig);
    });

    test('server config', async ({ data }) => {
      await expect(preloadThenIdle(getServerConfigQuery())).resolves.toEqual(data.serverConfig);
    });
  });
});

describe('fetchFirstPage', () => {
  afterEach(() => {
    queryClient.clear();
  });

  test('refetches only the first of the cached pages', async ({ api }) => {
    const options = getAllPeoplePagesQuery({ withHidden: true });
    const page = { people: [], total: 0, hidden: 0, hasNextPage: true };
    queryClient.setQueryData(options.queryKey, { pages: [page, page], pageParams: [undefined, 2] });

    const { pages } = await fetchFirstPage(options);

    expect(pages).toHaveLength(1);
    expect(api.getAllPeople.calls).toHaveLength(1);
    expect(api.getAllPeople).not.toHaveBeenCalledWith({ params: expect.objectContaining({ page: 2 }) });
  });
});

describe('query errors', () => {
  test('shows the meta toast when a query fails', async ({ api, logger }) => {
    const danger = vi.spyOn(toastManager, 'danger');
    api.on({ listDatabaseBackups: () => ({ status: 500 }) });

    await expect(queryClient.fetchQuery(getDatabaseBackupsQuery())).rejects.toThrow();

    await vi.waitFor(() => expect(danger).toHaveBeenCalledWith('errors.failed_to_load_database_backups'));
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
  });
});

describe('executeMutation', () => {
  const confirm = { prompt: 'delete_tag_confirmation_prompt' };

  test('runs the mutation once the confirm is accepted', async ({ data, api, app, settle }) => {
    const tag = factory.tag();
    data.addTags(tag);
    const onSuccess = vi.fn<() => void>();

    const result = executeMutation(deleteTagMutation, [{ id: tag.id }], { confirm, onSuccess });
    await app.confirmButton.click();
    await result;
    await settle();

    expect(api.deleteTag).toHaveBeenCalledWith({ params: { id: tag.id } });
    expect(onSuccess).toHaveBeenCalled();
  });

  test('skips the mutation when the confirm is declined', async ({ data, api, app }) => {
    const tag = factory.tag();
    data.addTags(tag);
    const onSuccess = vi.fn<() => void>();

    const result = executeMutation(deleteTagMutation, [{ id: tag.id }], { confirm, onSuccess });
    await app.cancelButton.click();
    await result;

    expect(api.deleteTag).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
