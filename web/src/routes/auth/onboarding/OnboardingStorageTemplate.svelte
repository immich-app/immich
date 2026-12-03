<script module lang="ts">
  let visited = false;

  const isFirstVisit = () => {
    const firstVisit = !visited;
    visited = true;
    return firstVisit;
  };
</script>

<script lang="ts">
  import StorageTemplateSettings from '#lib/components/admin-settings/StorageTemplateSettings.svelte';
  import FormatMessage from '#lib/elements/FormatMessage.svelte';

  const preselectDate = isFirstVisit();
  let settings = $state<ReturnType<typeof StorageTemplateSettings>>();

  export const save = async () => settings?.save();
</script>

<div class="flex flex-col gap-2">
  <p>
    <FormatMessage key="admin.storage_template_onboarding_description_v3" />
  </p>

  <StorageTemplateSettings bind:this={settings} minified duration={0} {preselectDate} />
</div>
