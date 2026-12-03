<script lang="ts">
  import { languageManager } from '#lib/managers/language-manager.svelte.ts';
  import { Button, Icon } from '@immich/ui';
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
  }

  let {
    title = undefined,
    icon = undefined,
    children,
    previousTitle,
    nextTitle,
    onSkip,
    disabled,
    onNext,
    onPrevious,
  }: Props = $props();
</script>

<div
  id="onboarding-card"
  class="flex w-full max-w-4xl flex-col gap-4 rounded-3xl border-2 border-gray-500 bg-gray-50 p-8 text-black dark:border-gray-700 dark:bg-immich-dark-gray dark:text-immich-dark-fg"
  in:fade={{ duration: 250 }}
>
  {#if title || icon}
    <div class="flex w-fit items-center justify-center gap-2">
      {#if icon}
        <Icon {icon} size="30" class="text-primary" />
      {/if}
      {#if title}
        <p class="text-xl font-medium text-primary">
          {title}
        </p>
      {/if}
    </div>
  {/if}
  {@render children?.()}

  <div class="flex pt-4">
    {#if previousTitle}
      <div class="flex w-full place-content-start">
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

    <div class="flex w-full place-content-end gap-2">
      {#if onSkip}
        <Button shape="round" color="secondary" {disabled} onclick={onSkip}>{$t('skip')}</Button>
      {/if}
      <Button
        shape="round"
        trailingIcon={nextTitle ? (languageManager.rtl ? mdiArrowLeft : mdiArrowRight) : mdiCheck}
        {disabled}
        onclick={onNext}
      >
        <span class="flex place-content-center place-items-center gap-2">
          {nextTitle ?? $t('done')}
        </span>
      </Button>
    </div>
  </div>
</div>
