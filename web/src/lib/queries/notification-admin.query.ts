import { asMutation } from '#lib/queries/client.ts';
import { sendTestAppriseAdmin, sendTestEmailAdmin } from '@immich/sdk';

export const sendTestEmailAdminMutation = () =>
  asMutation(sendTestEmailAdmin, { meta: { error: { toast: 'admin.notification_email_test_email_failed' } } });

export const sendTestAppriseAdminMutation = () =>
  asMutation(sendTestAppriseAdmin, { meta: { error: { toast: 'admin.notification_apprise_test_failed' } } });
