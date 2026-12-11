/** Long texts are cut into windows at paragraph boundaries, never truncated (taken over from the consultation pipeline). */

/**
 * Split a long text into windows at paragraph boundaries. Every window is
 * fully processed — nothing is dropped or summarized; cross-window
 * duplicates are folded by the matcher like any cross-submission repeat.
 */
export function chunkText(text: string, maxChars = 20_000): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let current = "";
  for (const para of text.split(/\n{2,}/)) {
    let piece = para;
    // A single paragraph longer than the window is hard-split as a last resort.
    while (piece.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      chunks.push(piece.slice(0, maxChars));
      piece = piece.slice(maxChars);
    }
    if (current && current.length + piece.length + 2 > maxChars) {
      chunks.push(current);
      current = piece;
    } else {
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
