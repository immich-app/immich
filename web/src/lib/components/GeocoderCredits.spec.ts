import GeocoderCredits from '#lib/components/GeocoderCredits.svelte';
import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

test('shows a notice that a credit repeats', async () => {
  const notice = 'Contains public sector information licensed under the Open Government Licence v3.0.';
  await render(GeocoderCredits, {
    credits: [
      {
        id: 'ogl',
        text: 'Office for National Statistics',
        url: 'https://www.ons.gov.uk',
        licence: 'OGL v3.0',
        notices: [notice, notice],
      },
    ],
    label: 'place_data',
    showNotices: true,
  });

  await expect.poll(() => page.getByText(notice, { exact: true }).elements()).toHaveLength(2);
});
