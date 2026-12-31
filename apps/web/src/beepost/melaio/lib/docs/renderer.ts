// What the copied frozen.ts draws a block it can't edit with: its source as text. Melaio's renderer.ts renders it instead;
// in the hub the Preview does.
export function render(source: string): { html: string } {
  const pre = document.createElement("pre");
  pre.className = "frozen__source";
  pre.textContent = source.trimEnd();
  return { html: pre.outerHTML };
}
