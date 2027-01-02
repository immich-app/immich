export enum ByteUnit {
  B = 'B',
  KB = 'KB',
  MB = 'MB',
  GB = 'GB',
  TB = 'TB',
  PB = 'PB',
  EB = 'EB',
}

const byteUnits = Object.values(ByteUnit);
const bytesPerUnit = byteUnits.map((_, index) => 1000 ** index);

export function getBytesWithUnit(bytes: number, maxPrecision = 1): [number, ByteUnit] {
  const magnitude = Math.max(
    0,
    bytesPerUnit.findLastIndex((size) => bytes >= size),
  );
  return [Number((bytes / bytesPerUnit[magnitude]).toFixed(maxPrecision)), byteUnits[magnitude]];
}

export function getByteUnitString(bytes: number, locale?: string, maxPrecision = 1): string {
  const [size, unit] = getBytesWithUnit(bytes, maxPrecision);
  return `${size.toLocaleString(locale)} ${unit}`;
}

export function convertToBytes(size: number, unit: ByteUnit): number {
  return Math.round(size * bytesPerUnit[byteUnits.indexOf(unit)]);
}

export function convertFromBytes(bytes: number, unit: ByteUnit): number {
  return bytes / bytesPerUnit[byteUnits.indexOf(unit)];
}
