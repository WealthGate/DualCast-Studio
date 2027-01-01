export type ScriptureStep = "book" | "chapter" | "verse";

const normalize = (value: string) => value.toLowerCase().replace(/[.\s]/g, "");

export function parseScriptureInput(value: string, books: readonly { name: string }[]) {
  // Match trailing numbers only after a book name, preserving "1 John" and
  // multi-word names. A space or a colon starts the verse.
  const parts = /^(.*?[^\d\s])(?:\s*(\d+)(?:[:\s]+(\d*)(?:\s*[-–]\s*(\d+))?)?)?$/u.exec(value.trim());
  if (!parts) return null;
  const name = normalize(parts[1]);
  if (!name) return null;
  const matches = books.filter(book => normalize(book.name).startsWith(name));
  const book = matches.find(book => normalize(book.name) === name) ?? (matches.length === 1 ? matches[0] : undefined);
  if (!book) return null;
  const chapter = parts[2] ? Number(parts[2]) : undefined;
  const verse = parts[3] ? Number(parts[3]) : undefined;
  const end = parts[4] ? Number(parts[4]) : verse;
  const step: ScriptureStep = chapter !== undefined && (parts[3] !== undefined || /\s$/.test(value)) ? "verse" : "chapter";
  return { book: book.name, chapter, verse, end, step };
}
