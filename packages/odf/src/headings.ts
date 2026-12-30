// The headings of a page, for its title (rules 3.1 and 3.2 of standard/odf/v1.md) and for link fragments (rule 6.4).

export interface Heading { depth: number; text: string }

/** A heading's text without emphasis and code marks; links and images keep their text (rule 3.2). */
function plain(markdown: string): string {
  // Code and escaped characters are put aside, so that the marks in them stay.
  const kept: string[] = [];
  const keep = (text: string): string => `\0${kept.push(text) - 1}\0`;
  let text = markdown
    .replace(/\0/g, "")
    .replace(/\\([!-/:-@[-`{-~])|(?<!`)(`+)(?!`)(.+?)(?<!`)\2(?!`)/g, (_, escaped?: string, _ticks?: string, code?: string) =>
      keep(escaped ?? code!.trim()))
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/\[([^\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/g, "$1")
    .replace(/<([a-z][a-z0-9+.-]*:[^\s<>]*)>/gi, "$1");
  // Twice, for emphasis inside emphasis.
  for (let i = 0; i < 2; i++) {
    text = text
      .replace(/(\*{1,3})(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, "$2");
  }
  return text.replace(/\0(\d+)\0/g, (_, i: string) => kept[Number(i)]!).replace(/\s+/g, " ").trim();
}

/** The `#` headings of a page's body that have a text, in order, outside fenced code. */
export function headingsOf(body: string): Heading[] {
  const headings: Heading[] = [];
  let fence: string | undefined;
  for (const line of body.split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== undefined) {
      if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !mark[2]!.trim()) fence = undefined;
      continue;
    }
    if (mark && !(mark[1]![0] === "`" && mark[2]!.includes("`"))) {
      fence = mark[1]!;
      continue;
    }
    const heading = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line);
    if (!heading) continue;
    const text = plain(heading[2]!.trim().replace(/(^|[ \t])#+$/, ""));
    if (text) headings.push({ depth: heading[1]!.length, text });
  }
  return headings;
}
