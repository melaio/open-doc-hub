// US-H6.1/AC5: a comment's Markdown as HTML: raw HTML dropped (../../Markdown), links that pass on no ranking and no
// opener (spec H6 NFR "Safe text"), and an image as its alt text, since comments have no images. US-H6.5: a mention,
// stored as a user id, as that user's current name, put in once the Markdown is read: a name is text, never a link or bold.
import { MENTION } from "@beepost-hub/format";
import { useMemo } from "react";
import type { Components, Options } from "react-markdown";
import { Markdown } from "../../Markdown";
import type { MdNode } from "../markdown";

const components: Components = {
  a: ({ href, title, children }) => <a href={href} title={title} rel="nofollow noopener">{children}</a>,
  img: ({ alt }) => <>{alt}</>,
};

/** Mention number n while the Markdown is read: private-use characters, which mean nothing to it. */
const slot = (n: number): string => `\uE000${n}\uE001`;
const SLOT = /\uE000(\d+)\uE001/g;

/** The remark plugin that puts the names in their slots. */
function mentionNames(names: string[]) {
  const fill = (text: string): string => text.replace(SLOT, (all, n: string) => names[Number(n)] ?? all);
  const walk = (node: MdNode): void => {
    if (node.value) node.value = fill(node.value);
    if (node.alt) node.alt = fill(node.alt);
    node.children?.forEach(walk);
  };
  return () => walk;
}

export function CommentText({ text, mentions = [] }: { text: string; mentions?: { id: string; name: string }[] }) {
  const { marked, plugins } = useMemo(() => {
    const names: string[] = [];
    const nameOf = (id: string) => (mentions.find((m) => m.id === id)?.name ?? "unknown user").replace(/\s+/g, " ");
    const marked = text.replace(MENTION, (_, id: string) => `@${slot(names.push(nameOf(id)) - 1)}`);
    const plugins: Options["remarkPlugins"] = [mentionNames(names)];
    return { marked, plugins };
  }, [text, mentions]);
  return <Markdown text={marked} remarkPlugins={plugins} components={components} />;
}
