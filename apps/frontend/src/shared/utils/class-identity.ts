const CLASS_COLORS = 5;

/** A stable pick from 0..length-1, so a class keeps its colour between visits and pages. */
export function pickByKey(key: string, length: number) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = key.charCodeAt(i) + ((hash << 5) - hash);
  return Math.abs(hash) % length;
}

/** The class's colour as a CSS value, e.g. "var(--class-3)". */
export function classColor(classId: string) {
  return `var(--class-${pickByKey(classId, CLASS_COLORS) + 1})`;
}

/** "Basis Data A" -> "BA", "Statistika" -> "ST": first and last word, so sibling classes differ. */
export function classInitials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return (words[0] ?? "").slice(0, 2).toUpperCase();
  return `${words[0]?.[0] ?? ""}${words[words.length - 1]?.[0] ?? ""}`.toUpperCase();
}
