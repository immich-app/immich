const maxNapiJsonUint32 = 0xff_ff_ff_ff;

export function asNativeGeocoderJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, member: unknown) => {
    if (typeof member === 'number' && Number.isSafeInteger(member) && member > maxNapiJsonUint32) {
      return BigInt(member);
    }
    return member;
  });
}
