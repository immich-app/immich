<script lang="ts">
  import { cleanClass } from '#lib';

  interface Props {
    text: string;
    class?: string;
  }

  let { text, class: className }: Props = $props();
</script>

<span
  class={cleanClass('invisible col-start-1 row-start-1 before:content-[attr(data-text)]', className)}
  data-text={text}
  aria-hidden="true"
></span>
