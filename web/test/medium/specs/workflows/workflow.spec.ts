import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import type { Locator } from '@playwright/test';

const getLineCount = (locator: Locator) =>
  locator.evaluate((element) => element.clientHeight / Number(getComputedStyle(element).lineHeight.replace('px', '')));

test.describe('workflow editor', () => {
  test('shows the workflow as styled json', async ({ page, data }) => {
    const workflow = factory.workflow({ name: 'Favorites' });
    data.addWorkflows(workflow);
    await page.goto(Route.viewWorkflow(workflow));

    await page.getByRole('button', { name: 'JSON', exact: true }).click();

    await expect(page.locator('.cm-content')).toContainText('"name": "Favorites"');
    await expect(page.locator('.cm-editor')).toHaveCSS('display', 'flex');
    await expect(page.locator('.jse-status-bar')).toBeVisible();
  });

  const albums = [
    { albumName: 'Wedding', nameLines: 1, descriptionLines: 2 },
    {
      albumName: 'Summer road trip through Norway, Sweden and Finland with the whole family',
      nameLines: 2,
      descriptionLines: 1,
    },
  ];

  for (const { albumName, nameLines, descriptionLines } of albums) {
    test(`fits a long description under a ${nameLines} line album name`, async ({ page, data, app }) => {
      const description = 'Photos from the ceremony, the dinner and the party. '.repeat(5).trim();
      const album = factory.album({ albumName, description });
      data.addAlbums(album);
      const method = factory.pluginMethod({
        schema: { type: 'object', properties: { albumId: { type: 'string', uiHint: { type: 'AlbumId' } } } },
      });
      data.addPluginMethods(method);
      const workflow = factory.workflow({ steps: [{ method: method.key, config: { albumId: album.id } }] });
      data.addWorkflows(workflow);
      await page.goto(Route.viewWorkflow(workflow));

      await app.workflow.editStepButton.click();

      const name = app.workflow.albumText(albumName);
      await expect.poll(() => getLineCount(name)).toBe(nameLines);
      await expect.poll(() => getLineCount(app.workflow.albumText(description))).toBe(descriptionLines);
      expect(await name.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    });
  }
});

test.describe('deleting a workflow', () => {
  test('skips the unsaved changes prompt', async ({ page, data, api, app }) => {
    const workflow = factory.workflow({ name: 'Favorites' });
    data.addWorkflows(workflow);
    await page.goto(Route.viewWorkflow(workflow));

    await app.workflow.nameInput.fill('Renamed');
    await page.getByRole('button', { name: 'delete', exact: true }).click();
    await app.dialogButton('confirm').click();

    await expect(page).toHaveURL(Route.workflows());
    await expect(app.dialog).toHaveCount(0);
    expect(api.deleteWorkflow).toHaveBeenCalledWith({ params: { id: workflow.id } });
  });
});
