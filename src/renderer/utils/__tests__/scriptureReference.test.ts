import { expect, it } from "vitest";
import { parseScriptureInput } from "../scriptureReference";
import { standardBibleBooks } from "../bibleBooks";

const parse = (value: string) => parseScriptureInput(value, standardBibleBooks.map(([name]) => ({ name })));

it("advances a unique prefix through chapter and verse without punctuation", () => {
  expect(parse("Jo")).toBeNull();
  expect(parse("joh")).toMatchObject({ book: "John", step: "chapter" });
  expect(parse("joh 3 ")).toMatchObject({ book: "John", chapter: 3, step: "verse" });
  expect(parse("John 3 16")).toMatchObject({ verse: 16, end: 16 });
  expect(parse("John 3 16-")).toBeNull();
  expect(parse("John 3 16 text")).toBeNull();
});

it("accepts numbered and multi-word books, pasted ranges and all 66 names", () => {
  for (const [book] of standardBibleBooks) {
    expect(parse(book + " 1 1")).toMatchObject({ book, chapter: 1, verse: 1 });
  }
  expect(parse("1cor 13 4-7")).toMatchObject({ book: "1 Corinthians", chapter: 13, verse: 4, end: 7 });
  expect(parse("Song of Solomon 2:3–5")).toMatchObject({ book: "Song of Solomon", verse: 3, end: 5 });
});
