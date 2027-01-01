import AddUsersModal from '#lib/modals/AddUsersModal.svelte';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

test('offers the users that are not excluded', async ({ data, api, app }) => {
  const [bob, carol] = [factory.user({ name: 'Bob Smith' }), factory.user({ name: 'Carol White' })];
  data.addUsers([bob, carol]);

  await render(AddUsersModal, { excludedUserIds: [carol.id], onAddUsers: vi.fn(), onClose: vi.fn() });

  await expect.element(app.userPicker.user('Bob Smith')).toBeVisible();
  await expect.element(app.userPicker.user('Carol White')).not.toBeInTheDocument();
  expect(api.searchUsers.calls).toHaveLength(1);
});
