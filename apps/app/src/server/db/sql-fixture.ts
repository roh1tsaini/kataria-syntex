function parseInlineValues(query: string): unknown[] {
  const valuesMatch = /\bvalues\s*\(/i.exec(query);
  if (!valuesMatch) throw new Error(`Missing insert values: ${query}`);
  const opening = valuesMatch.index + valuesMatch[0].lastIndexOf("(");
  const tokens: string[] = [];
  let token = "";
  let quoted = false;
  let nested = 0;
  for (let index = opening + 1; index < query.length; index++) {
    const character = query[index];
    if (character === undefined) break;
    if (quoted) {
      token += character;
      if (character === "\\" && index + 1 < query.length) {
        index++;
        token += query[index] ?? "";
      } else if (character === "'" && query[index + 1] === "'") {
        index++;
        token += "'";
      } else if (character === "'") {
        quoted = false;
      }
      continue;
    }
    if (character === "'") {
      quoted = true;
      token += character;
    } else if (character === "(") {
      nested++;
      token += character;
    } else if (character === ")") {
      if (nested === 0) {
        tokens.push(token.trim());
        break;
      }
      nested--;
      token += character;
    } else if (character === "," && nested === 0) {
      tokens.push(token.trim());
      token = "";
    } else {
      token += character;
    }
  }

  return tokens.map((value) => {
    if (value.toLowerCase() === "null") return null;
    if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
    if (value.startsWith("'") && value.endsWith("'"))
      return value
        .slice(1, -1)
        .replace(/''/g, "'")
        .replace(/\\([0bnrtZ\\"'])/g, (_match, character: string) => {
          const escapes: Record<string, string> = {
            "0": "\0",
            b: "\b",
            n: "\n",
            r: "\r",
            t: "\t",
            Z: "\x1a",
            "\\": "\\",
            '"': '"',
            "'": "'",
          };
          return escapes[character] ?? character;
        });
    return value;
  });
}

export function insertedRows(request: {
  query: string;
}): Record<string, unknown>[] {
  const columns = [
    ...(
      /^insert into `[^`]+` \(([\s\S]*?)\) values/i.exec(request.query)?.[1] ??
      ""
    ).matchAll(/`([^`]+)`/g),
  ].map((item) => item[1] ?? "");
  if (columns.length === 0) throw new Error("Missing insert columns");
  const opening = /\bvalues\s*\(/i.exec(request.query);
  if (!opening) throw new Error("Missing insert values");
  let start = opening.index + opening[0].lastIndexOf("(");
  const rows: Record<string, unknown>[] = [];
  while (request.query[start] === "(") {
    let quoted = false;
    let depth = 0;
    let end = start;
    for (; end < request.query.length; end++) {
      const char = request.query[end];
      if (quoted) {
        if (char === "\\") end++;
        else if (char === "'" && request.query[end + 1] === "'") end++;
        else if (char === "'") quoted = false;
      } else if (char === "'") quoted = true;
      else if (char === "(") depth++;
      else if (char === ")" && --depth === 0) break;
    }
    const values = parseInlineValues(
      "values " + request.query.slice(start, end + 1),
    );
    if (values.length !== columns.length) throw new Error("Invalid insert row");
    rows.push(
      Object.fromEntries(
        columns.map((column, index) => [column, values[index]]),
      ),
    );
    start = end + 1;
    while (/\s/.test(request.query[start] ?? "")) start++;
    if (request.query[start] !== ",") break;
    start++;
    while (/\s/.test(request.query[start] ?? "")) start++;
  }
  return rows;
}
