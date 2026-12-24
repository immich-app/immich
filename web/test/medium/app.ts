import { Route } from '#lib/route.ts';
import type { MockData } from '#test/common/data.ts';
import type { AssetResponseDto, IntegrityReport } from '@immich/sdk';
import { expect, type Page } from '@playwright/test';
import { DateTime } from 'luxon';

type Asset = Pick<AssetResponseDto, 'id'>;

export type Rect = { top: number; left: number; width: number; height: number };

export const createApp = (page: Page, data: MockData) => {
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const labelled = (name: string) => page.getByLabel(name, { exact: true });

  const loginEmailInput = labelled('email');
  const loginPasswordInput = labelled('password');
  const loginSubmitButton = button('to_login');

  const viewer = createViewer(page);
  const card = (link: { key: string }) => page.locator(`a[href="${Route.viewSharedLink(link)}"]`);
  const memoryRoot = page.getByTestId('memory-viewer');
  const memoryGallery = page.getByTestId('memory-gallery');
  const dialog = page.getByRole('dialog');
  const sidebar = page.getByTestId('sidebar-parent');
  const controlBarBackButton = page.getByTestId('control-bar').getByLabel('Close');
  const accountButton = page.getByRole('button').and(page.getByTitle(/\(.+@.+\)$/));
  const purchasePanel = dialog.filter({
    has: page.getByRole('heading', { name: 'purchase_panel_title', exact: true }),
  });

  return {
    dialog,
    linkTo: (href: string) => page.locator(`a[href="${href}"]`),
    dialogButton: (name: string) => dialog.getByRole('button', { name, exact: true }),
    dialogCheckbox: (name: string) => dialog.getByLabel(name, { exact: true }),
    toast: (text: string | RegExp) => page.getByText(text),
    text: (text: string | RegExp) => page.getByText(text, { exact: true }),
    undoButton: page.getByRole('button', { name: 'undo', exact: true }),

    commandPalette: {
      open: () => page.keyboard.press('Control+k'),
      search: (query: string) => dialog.getByRole('textbox').fill(query),
      item: (title: string) => dialog.getByRole('button').filter({ has: page.getByText(title, { exact: true }) }),
      pressEnterOn: async (title: string) => {
        const titles = await dialog.getByRole('button').or(dialog.getByRole('link')).allInnerTexts();
        const index = titles.findIndex((text) => text.split('\n', 1)[0] === title);
        for (let step = 0; step < index; step++) {
          await page.keyboard.press('ArrowDown');
        }
        await page.keyboard.press('Enter');
      },
    },

    errorPage: {
      title: page.getByRole('heading', { name: 'error_title' }),
    },

    maintenanceMode: {
      title: page.getByRole('heading', { name: 'maintenance_title', exact: true }),
      restoreTask: page.getByText('maintenance_task_restore', { exact: true }),
    },
    admin: {
      maintenance: {
        checkAllButton: button('admin.maintenance_integrity_check_all'),
        reportCount: (report: IntegrityReport) =>
          page
            .getByTestId('statistic-card')
            .filter({ hasText: `admin.maintenance_integrity_${report}` })
            .getByTestId('statistic-value'),
      },
      integrityReport: {
        downloadCsvButton: button('admin.download_csv'),
        rowMenuButton: (path: string) =>
          page.getByRole('row').filter({ hasText: path }).getByRole('button', { name: 'open', exact: true }),
        downloadMenuItem: page.getByRole('menuitem', { name: 'download', exact: true }),
      },
      users: {
        createUserLink: page.getByRole('link', { name: 'create_user', exact: true }),
        restoreButton: button('restore'),
        editButton: button('edit'),
        deleteButton: button('delete'),
        resetPasswordButton: button('reset_password'),
        resetPinCodeButton: button('reset_pin_code'),
        form: {
          emailInput: labelled('email'),
          passwordInput: labelled('password'),
          confirmPasswordInput: labelled('confirm_password'),
          nameInput: labelled('name'),
          adminSwitch: labelled('admin.admin_user'),
          createButton: button('create'),
          saveButton: button('save'),
        },
      },
    },

    albums: {
      createAlbumButton: button('create_album'),
      card: (album: { id: string }) => page.getByRole('main').locator(`a[href="${Route.viewAlbum(album)}"]`),
    },

    workflows: {
      emptyPlaceholder: page.getByText('create_first_workflow', { exact: true }),
      openLogs: async () => {
        await button('open').first().click();
        await page.getByRole('menuitem', { name: 'check_logs', exact: true }).click();
      },
      logs: {
        run: (date: string) => dialog.getByRole('cell', { name: date, exact: true }),
        loadingRow: dialog.getByText('...', { exact: true }),
      },
    },

    settings: {
      openSection: async (title: string) => {
        const toggle = page.getByRole('button', { name: new RegExp(`^${title}`) });
        if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
          await toggle.click();
        }
      },
      apiKeys: {
        name: (name: string) => page.getByRole('cell', { name, exact: true }),
      },
      purchase: {
        productKeyInput: page.getByPlaceholder(/^IMCL-/),
        activateButton: button('purchase_button_activate'),
        removeKeyButton: button('purchase_button_remove_key'),
        title: (title: string) => page.getByText(title, { exact: true }),
      },
    },

    library: {
      deleteButton: button('delete').filter({ hasText: 'delete' }),
      rowDeleteButton: (text: string) =>
        page.getByRole('row').filter({ hasText: text }).getByRole('button', { name: 'delete', exact: true }),
    },

    tags: {
      child: (name: string) => page.getByRole('main').getByRole('link', { name, exact: true }),
    },

    folders: createFolders(page),

    workflow: {
      nameInput: labelled('name'),
    },

    album: {
      backButton: controlBarBackButton,
      summary: page.getByTestId('album-details'),
      selectPhotosButton: button('select_photos'),
      mapButton: labelled('map'),
      slideshowButton: labelled('slideshow'),
      mapDialog: page.getByRole('dialog'),
      mapMarkers: page.getByRole('dialog').locator('.maplibregl-marker'),
      optionsMenuButton: labelled('album_options'),
      optionsMenuItem: page.getByRole('menuitem', { name: 'options', exact: true }),
      userRoleSelect: (role: string) => page.getByRole('dialog').getByText(role, { exact: true }),
      removeUserOption: page.getByRole('option', { name: 'remove_user', exact: true }),
      option: (name: string) => page.getByRole('option', { name, exact: true }),
      orderSelect: dialog.getByRole('button', { name: 'display_order', exact: true }),
      activitySwitch: dialog.getByRole('switch', { name: 'comments_and_likes', exact: true }),
      removeUserConfirmButton: page
        .getByRole('dialog')
        .filter({ hasText: 'album_remove_user' })
        .getByRole('button', { name: 'remove_user', exact: true }),
      activity: {
        commentsButton: page.getByRole('button', { name: 'activity', exact: true }),
      },
    },

    map: {
      markers: page.locator('.maplibregl-marker'),
    },

    memories: {
      card: () => page.getByTestId('memory-card'),
      cover: (index: number) => page.getByTestId('memory-card').nth(index).getByRole('img'),
      filtersButton: labelled('filters'),
      onlyFavoritesSwitch: dialog.getByRole('switch', { name: 'only_favorites' }),
      showUpcomingSwitch: dialog.getByRole('switch', { name: 'memories_show_upcoming' }),
      saveFiltersButton: dialog.getByRole('button', { name: 'save', exact: true }),
    },

    person: {
      editNameButton: page.getByTitle('edit_name', { exact: true }),
      nameInput: page.getByPlaceholder('name_or_nickname'),
      doneButton: page.getByRole('button', { name: 'done', exact: true }),
      mergeDialog: (name: string) => page.getByRole('dialog').getByText(`merge_people - ${name}`, { exact: true }),
      menuButton: button('open'),
      menuItem: (name: string) => page.getByRole('menuitem', { name, exact: true }),
      asset: (asset: Asset) => page.locator(`[data-thumbnail-focus-container][data-asset="${asset.id}"]`),
      thumbnail: (name: string) => page.getByRole('img', { name, exact: true }),
      dialogThumbnail: (name: string) => dialog.getByRole('img', { name, exact: true }),
      face: (name: string) => page.getByRole('button').filter({ has: page.getByText(name, { exact: true }) }),
      swapMergeDirectionButton: button('swap_merge_direction'),
      backButton: controlBarBackButton,
    },

    people: {
      searchInput: page.getByPlaceholder('search_people'),
      thumbnail: (name: string) => page.getByRole('main').getByRole('img', { name, exact: true }),
    },

    memory: {
      root: memoryRoot,
      closeButton: memoryRoot.getByLabel('close', { exact: true }),
      nextButton: memoryRoot.getByLabel('next_memory', { exact: true }),
      previousButton: memoryRoot.getByLabel('previous_memory', { exact: true }),
      nextMemoryCard: memoryRoot.getByRole('link').filter({ hasText: 'up_next' }),
      previousMemoryCard: memoryRoot.getByRole('link').filter({ hasText: 'previous' }),
      photo: memoryRoot.locator('.main-view img'),
      progressSteps: memoryRoot.getByRole('link', { name: 'view', exact: true }),
      favoriteButton: memoryRoot.getByRole('button', { name: 'favorite', exact: true }),
      unfavoriteButton: memoryRoot.getByRole('button', { name: 'unfavorite', exact: true }),
      viewInTimelineLink: memoryRoot.getByRole('link', { name: 'view_in_timeline', exact: true }),
      place: (name: string) => memoryRoot.getByText(name),
      removeMemory: async () => {
        await memoryRoot.getByRole('button', { name: 'menu', exact: true }).click();
        await page.getByRole('menuitem', { name: 'remove_memory', exact: true }).click();
      },
      removePhoto: async () => {
        await memoryRoot.getByRole('button', { name: 'menu', exact: true }).click();
        await page.getByRole('menuitem', { name: 'remove_photo_from_memory', exact: true }).click();
      },
      currentMemoryId: () => /\/memories\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1],
      gallery: {
        root: memoryGallery,
        thumbnail: (asset: Asset) =>
          memoryGallery.locator(`[data-thumbnail-focus-container][data-asset="${asset.id}"]`),
        open: async (asset: Asset) => {
          await expect(memoryRoot).toBeVisible();
          const showGallery = labelled('show_gallery');
          if (await showGallery.isVisible()) {
            await showGallery.click();
          }
          await expect(memoryGallery).toBeInViewport();
          await memoryGallery.locator(`[data-thumbnail-focus-container][data-asset="${asset.id}"]`).click();
          await expect(viewer.root).toBeVisible();
        },
      },
      currentAssetId: () => {
        const url = new URL(page.url());
        return /\/memories\/[^/]+\/photos\/([^/]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('assetId');
      },
    },

    sharedLink: {
      passwordInput: page.getByPlaceholder('Password'),
      submitButton: button('submit'),
      showPasswordButton: labelled('show_password'),
      hidePasswordButton: labelled('hide_password'),
      downloadButton: labelled('download'),
      removeFromSharedLinkButton: labelled('remove_from_shared_link'),
      notFoundHeading: page.getByRole('heading', { name: /errors\.page_not_found/ }),
      homeLink: page.locator('a[href="/"]'),
      heading: (name: string) => page.getByRole('heading', { name }),
      confirmRemove: () => button('remove').click(),
      card,
      deleteButton: labelled('delete_link'),
      cover: (link: { key: string }) => card(link).getByTestId('album-image'),
      brokenCover: (link: { key: string }) => card(link).getByTestId('broken-asset'),
      form: {
        showMetadataSwitch: page.getByRole('dialog').getByLabel('show_metadata', { exact: true }),
        allowDownloadSwitch: page.getByRole('dialog').getByLabel('allow_public_user_to_download', { exact: true }),
      },
    },

    partners: {
      link: (partner: { id: string }) => page.locator(`a[href="${Route.viewPartner(partner)}"]`),
      backButton: controlBarBackButton,
    },

    sidebar: {
      photosLink: link('photos'),
      favoritesLink: link('favorites'),
      archiveLink: link('archive'),
      trashLink: link('trash'),
      purchaseInfo: {
        buyButton: sidebar.getByRole('button', { name: 'purchase_button_buy_immich' }),
        panel: purchasePanel,
        neverShowAgainButton: purchasePanel.getByRole('button', { name: 'purchase_button_never_show_again' }),
        remindMeButton: purchasePanel.getByRole('button', { name: 'purchase_button_reminder' }),
      },
    },

    navbar: {
      logoLink: link('Immich logo'),
      searchInput: labelled('search_your_photos'),
      avatar: accountButton,
      avatarImage: accountButton.getByRole('img'),
      editAvatarButton: button('edit_avatar'),
      openAvatarEditor: async () => {
        await accountButton.click();
        await button('edit_avatar').click();
      },
      signOut: async () => {
        await accountButton.click();
        await link('sign_out').click();
      },
    },

    login: {
      oauthButton: button(data.publicConfig.oauth.buttonText),
      passkeyButton: button('login_with_passkey'),
      emailInput: loginEmailInput,
      passwordInput: loginPasswordInput,
      submitButton: loginSubmitButton,
      signIn: async ({ email, password }: { email: string; password: string }) => {
        await loginEmailInput.fill(email);
        await loginPasswordInput.fill(password);
        await loginSubmitButton.click();
      },
    },

    search: {
      backButton: controlBarBackButton,
    },

    userPicker: {
      searchInput: dialog.getByPlaceholder('search', { exact: true }),
      user: (name: string) => dialog.getByText(name, { exact: true }),
      addButton: dialog.getByRole('button', { name: 'add', exact: true }),
    },

    timeline: createTimeline(page, data),

    trash: {
      emptyTrashButton: button('empty_trash'),
      restoreAllButton: button('restore_all'),
    },

    largeFiles: {
      thumbnails: page.locator('[data-asset]'),
      thumbnail: (asset: { id: string }) => page.locator(`[data-asset="${asset.id}"]`),
    },
    duplicates: {
      viewButton: button('view'),
    },
    geolocation: {
      allButton: button('all'),
      noGpsButton: button('no_gps'),
      selectedLocation: page.getByText('selected_gps_location', { exact: true }).locator('..'),
      chooseOnMapButton: button('location_picker_choose_on_map'),
      applyButton: button('apply_count'),
      unselectAllButton: button('unselect_all'),
      gpsBadge: (asset: Asset) => page.locator(`[data-asset-id="${asset.id}"]`).getByText('gps', { exact: true }),
      locationPicker: createLocationPicker(page),
    },

    viewer,
  };
};

export type App = ReturnType<typeof createApp>;

const createLocationPicker = (page: Page) => ({
  latitudeInput: page.getByRole('dialog').getByLabel('latitude', { exact: true }),
  longitudeInput: page.getByRole('dialog').getByLabel('longitude', { exact: true }),
  confirmButton: page.getByRole('dialog').getByRole('button', { name: 'confirm', exact: true }),
  searchInput: page.getByRole('dialog').getByPlaceholder('search_places'),
  place: (label: string) => page.getByRole('dialog').getByRole('button', { name: label, exact: true }),
});

const createTimeline = (page: Page, data: MockData) => {
  const grid = page.locator('#asset-grid');
  const thumbnails = page.locator('[data-thumbnail-focus-container]');
  const thumbnail = (asset: Asset) => page.locator(`[data-thumbnail-focus-container][data-asset="${asset.id}"]`);
  const currentScrollTop = () => grid.evaluate((element) => element.scrollTop);
  const menuItem = async (name: string) => {
    await page.getByLabel('menu', { exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };

  const alignedWith = (asset: Asset, edge: 'top' | 'bottom') =>
    expect(async () => {
      const box = (await thumbnail(asset).boundingBox())!;
      const gridBox = (await grid.boundingBox())!;
      if (edge === 'top') {
        expect(box.y).toBeCloseTo(gridBox.y, 0);
      } else {
        expect(box.y + box.height).toBeCloseTo(gridBox.y + gridBox.height, 0);
      }
    }).toPass();

  return {
    grid,
    thumbnails,
    thumbnail,
    thumbnailImage: (asset: Asset) => thumbnail(asset).locator('img').first(),
    selected: page.locator('[data-thumbnail-focus-container][data-selected]'),
    addPhotosButton: page.getByLabel('add_photos', { exact: true }),
    albumPicker: {
      title: page.getByRole('dialog').getByText('add_to_album_item_count', { exact: true }),
      selectAlbumsTitle: page.getByRole('dialog').getByText('select_albums', { exact: true }),
    },
    selectionCandidates: thumbnails.getByTestId('selection-candidate'),
    selectionBar: {
      addToAlbumButton: page.getByLabel('add_to_album', { exact: true }),
      favoriteButton: page.getByLabel('to_favorite', { exact: true }),
      unfavoriteButton: page.getByLabel('remove_from_favorites', { exact: true }),
      unarchiveButton: page.getByLabel('unarchive', { exact: true }),
      restoreButton: page.getByRole('button', { name: 'restore', exact: true }),
      selectAllButton: page.getByLabel('select_all', { exact: true }),
      permanentlyDeleteButton: page.getByLabel('permanently_delete', { exact: true }),
      // TODO: wire the app translations into the @immich/ui ControlBar so this can target the `close` key
      closeButton: page.getByTestId('control-bar').getByLabel('Close'),

      menuButton: page.getByLabel('menu', { exact: true }),
      menuItem: (name: string) => page.getByRole('menuitem', { name, exact: true }),

      archive: () => menuItem('to_archive'),
      unarchive: () => menuItem('unarchive'),
      trash: () => menuItem('delete'),
      permanentlyDelete: () => menuItem('permanently_delete'),
      changeDate: () => menuItem('change_date'),
      changeDescription: () => menuItem('change_description'),
      changeLocation: () => menuItem('change_location'),
      download: () => menuItem('download'),
      linkLivePhoto: () => menuItem('link_motion_video'),
      unlinkLivePhoto: () => menuItem('unlink_motion_video'),
      stack: () => menuItem('stack'),
      unstack: () => menuItem('unstack'),

      moveOffLockedFolder: async () => {
        await page.getByRole('button', { name: 'move_off_locked_folder', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'move', exact: true }).click();
      },

      moveToLockedFolder: async () => {
        await menuItem('move_to_locked_folder');
        await page.getByRole('dialog').getByRole('button', { name: 'move', exact: true }).click();
      },

      openRemoveFromAlbum: async () => {
        await page.getByLabel('menu', { exact: true }).click();
        await page.getByRole('menuitem', { name: 'remove_from_album', exact: true }).click();
      },
      removeFromAlbum: async () => {
        await menuItem('remove_from_album');
        await page.getByRole('dialog').getByRole('button', { name: 'confirm', exact: true }).click();
      },
    },
    changeDate: {
      dateInput: page.getByLabel('date_and_time', { exact: true }),
      timezoneInput: page.getByLabel('timezone', { exact: true }),
      clearTimezoneButton: page.getByRole('dialog').getByRole('button', { name: 'clear_value', exact: true }),
      offsetSwitch: page.getByTestId('edit-by-offset-switch'),
      daysInput: page.getByPlaceholder('days', { exact: true }),
      hoursInput: page.getByPlaceholder('hours', { exact: true }),
      minutesInput: page.getByPlaceholder('minutes', { exact: true }),
      confirmButton: page.getByRole('button', { name: 'confirm', exact: true }),
    },
    changeDescription: {
      input: page.getByRole('dialog').getByLabel('description', { exact: true }),
      saveButton: page.getByRole('dialog').getByRole('button', { name: 'save', exact: true }),
    },
    changeLocation: createLocationPicker(page),
    disabledSelection: (asset: Asset) => thumbnail(asset).and(page.locator('[data-selected][data-disabled]')),
    favoriteIcon: (asset: Asset) => thumbnail(asset).getByTestId('favorite-icon'),
    thumbhash: (asset: Asset) => thumbnail(asset).getByTestId('thumbhash'),
    brokenImage: (asset: Asset) => thumbnail(asset).getByText('error_loading_image', { exact: true }),
    archiveIcon: (asset: Asset) => thumbnail(asset).getByTestId('archive-icon'),
    stackIcon: (asset: Asset) => thumbnail(asset).getByTestId('stack-icon'),
    scrubber: (yearMonth: string) => page.locator(`[data-segment-year-month="${yearMonth}"]`),

    select: async (asset: Asset) => {
      await thumbnail(asset).hover();
      await thumbnail(asset).getByRole('checkbox').click();
    },

    selectDay: async (asset: AssetResponseDto) => {
      const title = DateTime.fromISO(asset.fileCreatedAt, { zone: 'utc' }).toLocaleString(
        DateTime.DATE_MED_WITH_WEEKDAY,
        { locale: 'en-US' },
      );
      const day = page.getByTestId('timeline-day').filter({ has: page.getByTitle(title) });
      await day.hover();
      await day.getByTestId('select-day').click();
    },

    goToDate: async (asset: AssetResponseDto) => {
      await grid.hover();
      await page.keyboard.press('g');
      const value = DateTime.fromISO(asset.fileCreatedAt, { zone: 'utc' }).toFormat('MMddyyyy,hh:mm:ss.SSSa');
      await page.getByLabel('date_and_time', { exact: true }).pressSequentially(value);
      await page.getByRole('button', { name: 'confirm', exact: true }).click();
    },

    currentScrollTop,

    scrollTop: async () => {
      await expect.poll(currentScrollTop).toBeGreaterThan(0);
      return currentScrollTop();
    },

    renderedMonths: async () => {
      const ids = await thumbnails.evaluateAll((elements) =>
        elements
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          })
          .map((element) => (element as HTMLElement).dataset.asset ?? ''),
      );
      return ids.map((id) => {
        const date = DateTime.fromISO(data.getAsset(id)!.fileCreatedAt, { zone: 'utc' });
        return `${date.year}-${date.month}`;
      });
    },

    position: async (asset: Asset) => {
      const box = (await thumbnail(asset).boundingBox())!;
      return { x: Math.round(box.x), y: Math.round(box.y) };
    },

    expectAtTop: (asset: Asset) => alignedWith(asset, 'top'),
    expectAtBottom: (asset: Asset) => alignedWith(asset, 'bottom'),
  };
};

const createFolders = (page: Page) => {
  const content = page.locator('section', { has: page.locator('[data-thumbnail-focus-container]') }).last();
  const currentScrollTop = () => content.evaluate((element) => element.scrollTop);

  return {
    currentScrollTop,

    scrollTop: async () => {
      await expect.poll(currentScrollTop).toBeGreaterThan(0);
      return currentScrollTop();
    },
  };
};

const createViewer = (page: Page) => {
  const root = page.locator('#immich-asset-viewer');
  const content = page.getByTestId('viewer-content');
  const detailPanel = page.getByTestId('detail-panel');
  const stack = page.getByTestId('stack-slideshow');
  const ocrImage = content
    .getByTestId(/^(thumbnail|preview|original)$/)
    .filter({ visible: true })
    .first();

  const moreMenuItem = async (name: string) => {
    await page.getByLabel('more', { exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };

  const moreMenuItemWithKeyboard = async (name: string) => {
    await page.getByLabel('more', { exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).hover();
    await page.keyboard.press('Enter');
  };

  const media = (asset: Asset) =>
    content
      .locator(`img[src*="/assets/${asset.id}/thumbnail"], video[poster*="/assets/${asset.id}/thumbnail"]`)
      .first();

  return {
    root,
    content,
    detailPanel,
    stack,
    nextButton: page.getByLabel('view_next_asset', { exact: true }),
    previousButton: page.getByLabel('view_previous_asset', { exact: true }),
    shareButton: page.getByLabel('share', { exact: true }),
    deleteButton: page.getByLabel('delete', { exact: true }),
    permanentlyDeleteButton: page.getByLabel('permanently_delete', { exact: true }),
    backButton: page.getByLabel('go_back', { exact: true }),
    favoriteButton: page.getByRole('button', { name: 'to_favorite', exact: true }),
    unfavoriteButton: page.getByRole('button', { name: 'unfavorite', exact: true }),
    infoButton: page.getByLabel('info', { exact: true }),
    moreButton: page.getByLabel('more', { exact: true }),
    menuItem: (name: string) => page.getByRole('menuitem', { name, exact: true }),
    exitSlideshowButton: page.getByLabel('exit_slideshow', { exact: true }),
    slideshowPlayPauseButton: page
      .getByRole('navigation')
      .filter({ has: page.getByLabel('exit_slideshow', { exact: true }) })
      .getByRole('button', { name: /^(play|pause)$/ }),
    slideshowNextButton: page.getByLabel('next', { exact: true }),
    description: page.getByPlaceholder('add_a_description'),
    rating: page.getByTestId('star-container'),
    editDateButton: page.getByTestId('detail-panel-edit-date-button'),
    editLocationButton: page.getByTitle('edit_location'),
    addLocationButton: page.getByTitle('add_location'),
    ratingStar: (count: number) =>
      page
        .getByTestId('star-container')
        .getByTestId('star')
        .nth(count - 1),
    changeDate: {
      dateInput: page.getByLabel('date_and_time', { exact: true }),
      timezoneInput: page.getByRole('combobox', { name: 'timezone' }),
      confirmButton: page.getByRole('dialog').getByRole('button', { name: 'confirm', exact: true }),
    },
    changeLocation: createLocationPicker(page),
    navbarActions: page.getByTestId('asset-viewer-navbar-actions'),
    tags: page.getByTestId('detail-panel-tags').getByRole('link'),
    editPeopleButton: page.getByLabel('edit_people', { exact: true }),
    editPeopleHeading: page.getByText('edit_faces', { exact: true }),
    editPeopleBackButton: page.getByLabel('back', { exact: true }),
    deleteFaceButton: page.getByLabel('delete_face', { exact: true }),
    selectNewFaceButton: page.getByLabel('select_new_face', { exact: true }),
    createNewPersonButton: page.getByLabel('create_new_person', { exact: true }),
    searchExistingPersonButton: page.getByLabel('search_for_existing_person', { exact: true }),
    facePickerSearch: page.getByPlaceholder('name_or_nickname'),
    facePickerPerson: (name: string) => page.getByRole('button').filter({ has: page.getByText(name, { exact: true }) }),
    editFacesDoneButton: page.getByRole('button', { name: 'done', exact: true }),
    tag: (value: string) => page.getByTestId('detail-panel-tags').getByRole('link', { name: value, exact: true }),
    addTagButton: page.getByTestId('detail-panel-tags').getByRole('button', { name: 'add_tag', exact: true }),
    removeTagButton: page.getByTestId('detail-panel-tags').getByRole('button', { name: 'remove_tag', exact: true }),
    tagAssets: {
      input: page.getByRole('dialog').getByLabel('tag', { exact: true }),
      submitButton: page.getByRole('dialog').getByRole('button', { name: 'save_tags', exact: true }),
      pick: async (value: string) => {
        await page.getByRole('dialog').getByLabel('tag', { exact: true }).fill(value);
        await page.getByRole('dialog').getByLabel('tag', { exact: true }).press('Enter');
      },
    },
    media,
    video: content.locator('video'),
    isVideoPaused: () => content.locator('video').evaluate((element: HTMLVideoElement) => element.paused),
    image: (quality: 'thumbnail' | 'preview' | 'original') => content.getByTestId(quality).filter({ visible: true }),
    stackThumbnail: (asset: Asset) => stack.locator(`[data-asset="${asset.id}"]`),
    stackAssets: stack.locator('[data-asset]'),
    stackBrokenAssets: stack.getByTestId('broken-asset'),
    brokenAsset: content.getByTestId('broken-asset').first(),

    ocr: {
      button: page.getByLabel('text_recognition', { exact: true }),
      boxes: content.getByTestId('ocr-box'),
      panoramaBoxes: root.locator('[id^="psv-marker-box_"]'),
      image: ocrImage,
      imageTransform: () =>
        ocrImage.evaluate((element) => getComputedStyle(element.closest('[style*="transform"]') ?? element).transform),
    },

    faceEditor: createFaceEditor(page),

    editor: {
      openButton: page.getByRole('button', { name: 'editor', exact: true }),
      rotateRightButton: page.getByLabel('editor_rotate_right', { exact: true }),
      saveButton: root.getByRole('button', { name: 'save', exact: true }),
      resetButton: root.getByRole('button', { name: 'editor_reset_all_changes', exact: true }),
      closeButton: root.getByRole('button', { name: 'close', exact: true }),
    },

    profilePicture: {
      saveButton: page.getByRole('dialog').getByRole('button', { name: 'save', exact: true }),
      cancelButton: page.getByRole('dialog').getByRole('button', { name: 'cancel', exact: true }),
    },

    activity: {
      likeButton: root.getByRole('button', { name: 'like', exact: true, pressed: false }),
      likedButton: root.getByRole('button', { name: 'like', exact: true, pressed: true }),
      commentsButton: root.getByRole('button', { name: 'activity', exact: true }),
      commentInput: page.getByPlaceholder('say_something'),
    },

    waitForAsset: (asset: Asset) => expect(media(asset)).toBeVisible(),

    openSlideshow: () => moreMenuItem('slideshow'),
    download: () => moreMenuItem('download'),
    removeFromAlbum: () => moreMenuItem('remove_from_album'),
    viewInTimeline: () => moreMenuItem('view_in_timeline'),
    viewSimilar: () => moreMenuItem('view_similar_photos'),
    viewInTimelineWithKeyboard: () => moreMenuItemWithKeyboard('view_in_timeline'),
    archive: () => moreMenuItem('to_archive'),
    unarchive: () => moreMenuItem('unarchive'),
    unstack: () => moreMenuItem('unstack'),
    setStackPrimary: () => moreMenuItem('set_stack_primary_asset'),
    removeFromStack: () => moreMenuItem('viewer_remove_from_stack'),
    keepThisDeleteOthers: async () => {
      await moreMenuItem('keep_this_delete_others');
      await page.getByRole('dialog').getByRole('button', { name: 'delete_others', exact: true }).click();
    },
    restore: () => moreMenuItem('restore'),
    setFeaturedPhoto: () => moreMenuItem('set_as_featured_photo'),
    personThumbnail: (name: string) => detailPanel.getByRole('img', { name, exact: true }),
    searchLink: (name: string) => detailPanel.getByRole('link', { name, exact: true }),
    albumLink: (album: { id: string }) => detailPanel.locator(`a[href="${Route.viewAlbum(album)}"]`),
    setProfilePicture: () => moreMenuItem('set_as_profile_picture'),
    runJob: (name: string) => moreMenuItem(name),

    moveToLockedFolder: async () => {
      await moreMenuItem('move_to_locked_folder');
      await page.getByRole('dialog').getByRole('button', { name: 'move', exact: true }).click();
    },

    moveOffLockedFolder: async () => {
      await moreMenuItem('move_off_locked_folder');
      await page.getByRole('dialog').getByRole('button', { name: 'move', exact: true }).click();
    },

    permanentlyDeleteWithShortcut: async () => {
      await page.keyboard.press('Shift+Delete');
      await page.getByRole('dialog').getByRole('button', { name: 'delete', exact: true }).click();
    },

    permanentlyDelete: async () => {
      await page.getByLabel('permanently_delete', { exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'delete', exact: true }).click();
    },

    openDetailPanel: async () => {
      await expect(root).toBeVisible();
      if (!(await detailPanel.isVisible())) {
        await page.keyboard.press('i');
      }
      await expect(detailPanel).toBeVisible();
    },
  };
};

const createFaceEditor = (page: Page) => {
  const selector = page.getByTestId('face-selector');
  const canvas = page.getByTestId('face-editor');
  const data = page.getByTestId('face-editor-data');

  const boxRect = async (): Promise<Rect> => {
    await expect(data).toHaveAttribute('data-face-left', /^-?\d+/);
    await expect(data).toHaveAttribute('data-face-top', /^-?\d+/);
    await expect(data).toHaveAttribute('data-face-width', /^[1-9]/);
    await expect(data).toHaveAttribute('data-face-height', /^[1-9]/);
    const canvasBox = (await canvas.boundingBox())!;
    return {
      top: canvasBox.y + Number(await data.getAttribute('data-face-top')),
      left: canvasBox.x + Number(await data.getAttribute('data-face-left')),
      width: Number(await data.getAttribute('data-face-width')),
      height: Number(await data.getAttribute('data-face-height')),
    };
  };

  const selectorRect = async (): Promise<Rect> => {
    const box = (await selector.boundingBox())!;
    return { top: box.y, left: box.x, width: box.width, height: box.height };
  };

  return {
    selector,
    canvas,
    search: selector.getByPlaceholder('search_people'),
    confirmButton: page.getByRole('button', { name: 'confirm', exact: true }),
    cancelButton: page.getByRole('button', { name: 'cancel', exact: true }),
    person: (name: string) => selector.getByText(name),
    createPersonButton: selector.getByRole('button', { name: 'create_person', exact: true }),
    newPersonNameInput: page.getByRole('dialog').getByLabel('name', { exact: true }),
    tagFaceButton: page.getByRole('dialog').getByRole('button', { name: 'tag_face', exact: true }),
    boxRect,
    selectorRect,

    open: async () => {
      await page.getByLabel('tag_people', { exact: true }).click();
      await expect(selector).toBeVisible();
      await page.waitForFunction(
        () => {
          const element = document.querySelector('[data-testid="face-selector"]');
          return (
            element !== null &&
            element.getAnimations({ subtree: false }).every((animation) => animation.playState === 'finished')
          );
        },
        undefined,
        { timeout: 1000, polling: 50 },
      );
    },

    overlapArea: async () => {
      const a = await boxRect();
      const b = await selectorRect();
      const overlapX = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
      const overlapY = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
      return overlapX * overlapY;
    },

    dragBox: async (deltaX: number, deltaY: number) => {
      const box = await boxRect();
      const centerX = box.left + box.width / 2;
      const centerY = box.top + box.height / 2;
      await page.mouse.move(centerX, centerY);
      await page.mouse.down();
      await page.mouse.move(centerX + deltaX, centerY + deltaY, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(300);
    },
  };
};
