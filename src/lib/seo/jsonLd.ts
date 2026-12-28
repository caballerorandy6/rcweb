/**
 * Serializes structured data for a `<script type="application/ld+json">` block.
 *
 * `JSON.stringify` leaves `<` as is, so a string holding `</script>` would
 * close the block and the rest would be parsed as HTML. Some of this data is
 * written by third parties (Google reviews). Escaping `<` as `\u003c` keeps
 * the JSON identical once parsed and gives the HTML parser nothing to act on.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
