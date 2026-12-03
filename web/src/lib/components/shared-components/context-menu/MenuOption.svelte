<script lang="ts">
  import { optionClickCallbackStore, selectedIdStore } from '#lib/stores/context-menu.store.ts';
  import {
    Icon,
    shortcutLabel as computeShortcutLabel,
    navigateTo,
    shortcuts,
    type IconLike,
    type Shortcut,
  } from '@immich/ui';

  interface ButtonProps {
    onClick: (event: KeyboardEvent | MouseEvent) => void;
  }
  interface LinkProps {
    onClick?: (event: KeyboardEvent | MouseEvent) => void;
    href: string;
  }

  type Props = (ButtonProps | LinkProps) & {
    text: string;
    subtitle?: string;
    icon?: IconLike;
    activeColor?: string;
    textColor?: string;
    disabled?: boolean;
    shortcut?: Shortcut | null;
    shortcutLabel?: string;
  };

  let {
    text,
    subtitle = '',
    icon,
    activeColor = 'bg-slate-300',
    textColor = 'text-immich-fg dark:text-immich-dark-bg',
    disabled = false,
    shortcut = null,
    shortcutLabel = '',
    ...rest
  }: Props = $props();

  const id = $props.id();
  const isActive = $derived($selectedIdStore === id);

  const handleClick = (event: MouseEvent) => {
    if (disabled) {
      return;
    }

    // eslint-disable-next-line unicorn/no-optional-chaining-on-undeclared-variable
    $optionClickCallbackStore?.();
    rest.onClick?.(event);
  };

  const computedShortcutLabel = $derived(shortcutLabel || (shortcut ? computeShortcutLabel(shortcut) : ''));

  const handleShortcut = (event: KeyboardEvent & { currentTarget: Window | HTMLElement }) => {
    if (disabled) {
      return;
    }

    if ('href' in rest) {
      rest.onClick?.(event);
      void navigateTo(rest.href);
    } else {
      rest.onClick(event);
    }
  };
</script>

<svelte:window {@attach shortcuts(shortcut && !disabled ? [{ shortcut, onShortcut: handleShortcut }] : [])} />

{#snippet content()}
  {#if icon}
    <Icon {icon} aria-hidden size="18" />
  {/if}
  <div class="w-full">
    <div class="flex justify-between">
      {text}
      {#if computedShortcutLabel}
        <span class="ps-4 text-gray-500">
          {computedShortcutLabel}
        </span>
      {/if}
    </div>
    {#if subtitle}
      <p class="text-xs text-gray-500">
        {subtitle}
      </p>
    {/if}
  </div>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_mouse_events_have_key_events -->
{#if 'href' in rest}
  <li
    {id}
    onmouseover={() => ($selectedIdStore = id)}
    onmouseleave={() => ($selectedIdStore = undefined)}
    class={isActive && !disabled ? activeColor : 'bg-slate-100'}
  >
    <a
      href={disabled ? undefined : rest.href}
      onclick={handleClick}
      class={[
        'w-full p-4 text-start text-sm font-medium',
        textColor,
        'flex items-center gap-2 border-gray-200 focus:ring-2 focus:outline-none focus:ring-inset',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
      ]}
      aria-disabled={disabled ? 'true' : undefined}
      role="menuitem"
    >
      {@render content()}
    </a>
  </li>
{:else}
  <li
    {id}
    onclick={handleClick}
    onmouseover={() => ($selectedIdStore = id)}
    onmouseleave={() => ($selectedIdStore = undefined)}
    class={[
      'w-full p-4 text-start text-sm font-medium',
      textColor,
      'flex items-center gap-2 border-gray-200 focus:ring-2 focus:outline-none focus:ring-inset',
      disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
      isActive && !disabled ? activeColor : 'bg-slate-100',
    ]}
    aria-disabled={disabled ? 'true' : undefined}
    role="menuitem"
  >
    {@render content()}
  </li>
{/if}
