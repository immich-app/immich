import { geocoder } from '@immich/native-core';

const [base, patch, output, scratch] = process.argv.slice(2);
geocoder.applyPatch(base, patch, output, { scratch, threads: false });
