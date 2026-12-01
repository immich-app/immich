<script lang="ts">
  import empty1Url from '#lib/assets/empty-1.svg';

  interface Props {
    onClick?: undefined | ((event: MouseEvent) => unknown);
    href?: string;
    text: string;
    fullWidth?: boolean;
    src?: string;
    title?: string;
    class?: string;
  }

  let {
    onClick = undefined,
    href = undefined,
    text,
    fullWidth = false,
    src = empty1Url,
    title,
    class: className,
  }: Props = $props();

  let width = $derived(fullWidth ? 'w-full' : 'w-1/2');

  const hoverClasses = $derived(
    href || onClick
      ? `border dark:border-immich-dark-gray hover:bg-immich-primary/5 dark:hover:bg-immich-dark-primary/25`
      : '',
  );

  const element = $derived(href ? 'a' : onClick ? 'button' : 'div');
  const elementProps = $derived({
    ...(href && { href }),
    ...(onClick && { onclick: onClick }),
  });
</script>

<svelte:element
  this={element}
  {...elementProps}
  class="{width} {className} flex flex-col place-content-center place-items-center rounded-3xl bg-gray-50 p-5 dark:bg-immich-dark-gray {hoverClasses}"
>
  <img {src} alt="" width="500" draggable="false" />

  {#if title}
    <h2 class="my-4 text-xl font-medium">{title}</h2>
  {/if}
  <p class="text-immich-text-gray-500 text-center font-light dark:text-immich-dark-fg">{text}</p>
</svelte:element>
