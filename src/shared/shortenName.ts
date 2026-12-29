const NAME_MAX = 60

/** Cuts on a word boundary with an ellipsis; inside a word only when there is no boundary to use. */
export function shortenName(text: string): string {
  if (text.length <= NAME_MAX) return text
  const boundary = text.lastIndexOf(' ', NAME_MAX - 1)
  const kept = boundary > NAME_MAX / 2 ? text.slice(0, boundary) : text.slice(0, NAME_MAX - 1)
  return `${kept.replace(/[\s,;:.\-–—]+$/, '')}…`
}
