export const quickStart = {
  slug: 'overview/quick-start',
  label: 'New installation',
  summary: 'Set up Immich with Docker Compose, upload your first photo and see it on your phone.',
  action: 'Get started',
  anchor: '#requirements',
  caution: 'A database backup only saves metadata. Back up your photos and videos separately.',
};

export const upgrade = {
  slug: 'install/upgrading',
  label: 'Upgrade Immich',
  action: 'Release notes',
  anchor: null,
  summary: 'Check the release notes for breaking changes before you upgrade an existing server.',
  caution: 'Upgrade your mobile apps before the server. Immich does not support downgrades.',
};

export const restore = {
  slug: 'administration/backup-and-restore',
  label: 'Restore a backup',
  action: 'Restore options',
  anchor: '#restoring-a-database-backup',
  summary: 'Recover your library with a database backup and the matching photos and videos.',
  caution: 'Restoring replaces the current database. Check the backup version and your files first.',
};

export const guides = [quickStart, upgrade, restore];
