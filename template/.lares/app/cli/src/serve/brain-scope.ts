export function brainScope(input: string): string {
  const path = input.startsWith("\\\\?\\UNC\\")
    ? `\\\\${input.slice(8)}`
    : input.startsWith("\\\\?\\")
      ? input.slice(4)
      : input;
  let hash = 0xcbf29ce484222325n;
  for (const byte of Buffer.from(`lares-brain\0folder\0${path}`, "utf8")) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}
