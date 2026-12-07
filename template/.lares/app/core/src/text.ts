/** Normalizes file text: strips a UTF-8 BOM and converts CRLF/CR line endings to LF. */
export function normalizeText(text: string): string {
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return withoutBom.replace(/\r\n?/g, "\n");
}
