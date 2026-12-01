import { getHeatmapRange } from '#lib';
import { asMutation, queryClient } from '#lib/queries/client.ts';
import {
  CalendarHeatmapType,
  createUserAdmin,
  deleteUserAdmin,
  getUserCalendarHeatmapAdmin,
  getUserPreferencesAdmin,
  getUserSessionsAdmin,
  getUserStatisticsAdmin,
  restoreUserAdmin,
  searchUsersAdmin,
  updateUserAdmin,
  type UserAdminResponseDto,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

// Settings provided by this server fork. Keep them local to Web admin queries.
type UserAdminSettings = {
  uploadRoot?: string | null;
  excludeFromMl?: boolean;
};

type UserAdminUpdateRequest = Parameters<typeof updateUserAdmin>[0] & { userAdminUpdateDto: UserAdminSettings };

const findOrFail = (users: UserAdminResponseDto[], id: string) => {
  const user = users.find((user) => user.id === id);
  if (!user) {
    throw new Error(`User ${id} not found`);
  }
  return user;
};

export const searchUsersAdminQuery = ({ withDeleted = false }: { withDeleted?: boolean } = {}) =>
  queryOptions({
    queryKey: ['user-admin'],
    queryFn: ({ signal }) => searchUsersAdmin({ withDeleted: true }, { signal }),
    select: (users) => (withDeleted ? users : users.filter((user) => !user.deletedAt)),
  });

export const getUserAdminQuery = (id: string) =>
  queryOptions({
    ...searchUsersAdminQuery({ withDeleted: true }),
    select: (users): UserAdminResponseDto & UserAdminSettings => {
      const user = findOrFail(users, id);
      return {
        ...user,
        uploadRoot: 'uploadRoot' in user && typeof user.uploadRoot === 'string' ? user.uploadRoot : null,
        excludeFromMl: 'excludeFromMl' in user && user.excludeFromMl === true,
      };
    },
  });

export const getUserPreferencesAdminQuery = (id: string) =>
  queryOptions({
    queryKey: ['user-admin', id, 'preferences'],
    queryFn: ({ signal }) => getUserPreferencesAdmin({ id }, { signal }),
    staleTime: 0,
  });

export const getUserStatisticsAdminQuery = (id: string) =>
  queryOptions({
    queryKey: ['user-admin', id, 'statistics'],
    queryFn: ({ signal }) => getUserStatisticsAdmin({ id }, { signal }),
    staleTime: 0,
  });

export const getUserSessionsAdminQuery = (id: string) =>
  queryOptions({
    queryKey: ['user-admin', id, 'sessions'],
    queryFn: ({ signal }) => getUserSessionsAdmin({ id }, { signal }),
    staleTime: 0,
  });

export const getUserCalendarHeatmapAdminQuery = (id: string) =>
  queryOptions({
    queryKey: ['user-admin', id, 'heatmap'],
    queryFn: ({ signal }) =>
      getUserCalendarHeatmapAdmin({ ...getHeatmapRange(), id, $type: CalendarHeatmapType.Upload }, { signal }),
    staleTime: 0,
  });

export const createUserAdminMutation = () =>
  asMutation(createUserAdmin, {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: searchUsersAdminQuery().queryKey, exact: true }),
    meta: { error: { toast: 'errors.unable_to_create_user' } },
  });

export const updateUserAdminMutation = () =>
  asMutation<[UserAdminUpdateRequest, options?: Parameters<typeof updateUserAdmin>[1]], UserAdminResponseDto>(
    updateUserAdmin,
    { onSuccess: onUpdateSuccess, meta: { success: { toast: true } } },
  );

export const deleteUserAdminMutation = () =>
  asMutation(deleteUserAdmin, {
    onSuccess: onUpdateSuccess,
    meta: { success: { toast: true }, error: { toast: 'errors.unable_to_delete_user' } },
  });

export const restoreUserAdminMutation = () =>
  asMutation(restoreUserAdmin, {
    onSuccess: onUpdateSuccess,
    meta: { success: { toast: true }, error: { toast: 'errors.unable_to_restore_user' } },
  });

const onUpdateSuccess = (user: UserAdminResponseDto) =>
  queryClient.setQueryData(searchUsersAdminQuery().queryKey, (users) =>
    users?.map((item) => (item.id === user.id ? user : item)),
  );
