<script lang="ts">
  import { languageManager } from '#lib/managers/language-manager.svelte.ts';
  import { Badge, Button, Icon } from '@immich/ui';
  import { mdiArrowLeft, mdiArrowRight, mdiCheck } from '@mdi/js';
  import type { Snippet } from 'svelte';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  interface Props {
    title?: string | undefined;
    icon?: string | undefined;
    children?: Snippet;
    previousTitle?: string | undefined;
    nextTitle?: string | undefined;
    onNext?: () => void;
    onPrevious?: () => void;
    onSkip?: () => void;
    disabled: boolean;
    nextDisabled?: boolean;
    placeNames?: boolean;
    upgrade?: boolean;
    saveFailed?: boolean;
    notice?: Snippet;
  }

  let {
    title = undefined,
    icon = undefined,
    children,
    previousTitle,
    nextTitle,
    onSkip,
    disabled,
    nextDisabled = false,
    placeNames = false,
    upgrade = false,
    saveFailed = false,
    notice,
    onNext,
    onPrevious,
  }: Props = $props();
</script>

<div
  id="onboarding-card"
  class="flex w-full flex-col rounded-3xl border-2 border-gray-500 bg-gray-50 text-black dark:border-gray-700 dark:bg-immich-dark-gray dark:text-immich-dark-fg {placeNames
    ? 'max-h-full gap-3.5 overflow-auto px-6'
    : 'max-w-4xl gap-4 p-8'}"
  class:py-5={placeNames && !upgrade}
  class:py-4={upgrade}
  in:fade={{ duration: 250 }}
>
  {#if title || icon}
    <div class="flex w-fit items-center justify-center gap-2 {placeNames ? '-mb-2.5' : ''}">
      {#if icon}
        <Icon {icon} size="30" class="text-primary" />
      {/if}
      {#if title}
        <h1 class="text-xl font-medium text-primary">
          {title}
        </h1>
        {#if upgrade}<Badge size="tiny" class="px-1.5 py-0 text-[11px]/[15px]" shape="round">
            {$t('admin.geocoder_new_badge')}
          </Badge>{/if}
      {/if}
    </div>
  {/if}
  {@render children?.()}

  <div
    class="flex items-center gap-x-3"
    class:pt-4={!placeNames}
    class:flex-wrap={saveFailed || !!notice}
    class:gap-y-2={saveFailed || !!notice}
  >
    {#if placeNames && disabled}<span class="text-sm" role="status">{$t('admin.geocoder_saving')}</span>{/if}
    {#if previousTitle}
      <div class="flex">
        <Button
          shape="round"
          leadingIcon={languageManager.rtl ? mdiArrowRight : mdiArrowLeft}
          class="flex place-content-center gap-2"
          {disabled}
          onclick={onPrevious}
        >
          <p>{previousTitle}</p>
        </Button>
      </div>
    {/if}
    <!-- Between the buttons and no taller than them, so a failed save or the step's notice leaves the card its height;
         above them where they leave it no room. A failed save covers the notice. -->
    {#if saveFailed || notice}
      <div class="grid min-w-0 flex-1 max-[759px]:order-first max-[759px]:basis-full">
        {#if notice}
          <div class="col-start-1 row-start-1 grid" class:invisible={saveFailed} aria-hidden={saveFailed}>
            {@render notice()}
          </div>
        {/if}
        {#if saveFailed}
          <p role="alert" class="col-start-1 row-start-1 rounded-xl bg-danger-50 px-3 py-1 text-[13px]/4">
            <strong>{$t('admin.geocoder_save_failed')}</strong>
            {$t('admin.geocoder_save_retry')}
          </p>
        {/if}
      </div>
    {/if}

    <!-- The buttons keep their own width, so a narrow row breaks a line between them rather than in a label. -->
    <div class="ms-auto flex gap-2">
      {#if onSkip}
        <Button shape="round" color="secondary" {disabled} onclick={onSkip}>{$t('skip')}</Button>
      {/if}
      <Button
        shape="round"
        trailingIcon={nextTitle ? (languageManager.rtl ? mdiArrowLeft : mdiArrowRight) : mdiCheck}
        disabled={disabled || nextDisabled}
        onclick={onNext}
      >
        <span class="flex place-content-center place-items-center gap-2">
          {nextTitle ?? $t('done')}
        </span>
      </Button>
    </div>
  </div>
</div>
