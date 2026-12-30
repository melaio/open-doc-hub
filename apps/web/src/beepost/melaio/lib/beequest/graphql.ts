// GraphQL request bodies. Schema-aware parsing and diagnostics belong to the editor;
// operation discovery here also works while a document is being typed.

/** Operation names in document order; an anonymous operation has an empty name. */
export function graphqlOperations(query: string): string[] {
  const tokens = (query.match(/#[^\r\n]*|"""(?:\\"""|[^])*?"""|"(?:\\[\s\S]|[^"\\])*"|[_A-Za-z][_0-9A-Za-z]*|[^\s,\uFEFF]/g) ?? [])
    .filter((t) => !t.startsWith("#"));
  const names: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const head = tokens[i++];
    const operation = head === "query" || head === "mutation" || head === "subscription";
    if (head === "{") names.push("");
    else if (operation) {
      const name = tokens[i] ?? "";
      names.push(/^[_A-Za-z][_0-9A-Za-z]*$/.test(name) ? tokens[i++] : "");
    } else if (head !== "fragment") break;
    // Default input objects and directive arguments are not selection sets.
    if (head !== "{") {
      let parens = 0;
      while (i < tokens.length) {
        const t = tokens[i++];
        if (t === "(") parens++;
        else if (t === ")") parens--;
        else if (t === "{" && parens === 0) break;
      }
    }
    let depth = 1;
    while (i < tokens.length && depth) {
      const t = tokens[i++];
      if (t === "{") depth++;
      else if (t === "}") depth--;
    }
  }
  return names;
}

/** Keep operation selection explicit when a document contains several operations. */
export function graphqlOperation(query: string, selected?: string): string | undefined {
  const names = graphqlOperations(query);
  if (names.length > 1 && names.some((n) => !n)) throw new Error("Name every operation when the GraphQL document contains several operations.");
  if (selected && names.filter((n) => n === selected).length !== 1) throw new Error(`GraphQL operation “${selected}” is missing or duplicated. Choose an operation from the current query.`);
  if (names.length > 1 && !selected) throw new Error("Choose the GraphQL operation to send.");
  return selected || undefined;
}

/** Fill JSON strings before encoding them, so quotes and newlines in values stay valid JSON.
 * Outside a string, a template may supply a number, boolean, object or another JSON value. */
export function graphqlVariables(template: string, fill: (text: string) => string, deferMissing = false): Record<string, unknown> {
  // Before a script runs, unresolved typed values need a valid JSON preview.
  // Actual sends use the strict default and resolve the original template again.
  const source = template.trim() || "{}";
  if (deferMissing && /^\{\{[^{}]+\}\}$/.test(source) && fill(source) === source) return {};
  let value: unknown;
  try {
    const text = source.replace(/"(?:\\[\s\S]|[^"\\])*"|\{\{[^{}]+\}\}/g, (token) => {
      if (token.startsWith('"')) return JSON.stringify(fill(JSON.parse(token)));
      const filled = fill(token);
      return deferMissing && filled === token ? JSON.stringify(token) : filled;
    });
    value = JSON.parse(text);
  } catch {
    throw new Error("GraphQL variables must be valid JSON after filling {{variables}}.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GraphQL variables must be a JSON object.");
  return value as Record<string, unknown>;
}

/** Build the HTTP envelope without flattening the separately saved editors.
 * Variables may still contain templates when generating request code. */
export function graphqlEnvelope(query: string, variables: string, selected?: string): string {
  if (!query.trim()) throw new Error("Write a GraphQL query before sending.");
  const operationName = graphqlOperation(query, selected);
  return `{"query":${JSON.stringify(query)},"variables":${variables.trim() || "{}"}${operationName ? `,"operationName":${JSON.stringify(operationName)}` : ""}}`;
}
