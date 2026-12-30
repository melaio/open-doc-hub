/** US-H6.5: an @mention in a comment's Markdown: `@[<user id>]`. The id is kept, so it is shown with the user's current name. */
export const MENTION = /@\[([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\]/g;

/** The ids of the users a comment mentions, each once. */
export const mentionedIn = (markdown: string): string[] => [...new Set([...markdown.matchAll(MENTION)].map((m) => m[1]!))];
