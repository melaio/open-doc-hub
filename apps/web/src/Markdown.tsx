// A Markdown cell as HTML (US-H1.6/AC3): react-markdown without rehype-raw and with skipHtml, so raw HTML (scripts
// included) never reaches the page; its default urlTransform drops javascript: and other unsafe link targets.
// US-H2.1: guides add remark plugins (heading ids, api: links) and components (in-app links); the sanitising stays.
// remark-gfm adds tables, task lists, strikethrough (`~~` only) and bare links.
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

const GFM: NonNullable<Options["remarkPlugins"]> = [[remarkGfm, { singleTilde: false }]];

export function Markdown({ text, remarkPlugins, components }: { text: string; remarkPlugins?: Options["remarkPlugins"]; components?: Components }) {
  return (
    <div className="markdown">
      <ReactMarkdown skipHtml remarkPlugins={[...GFM, ...(remarkPlugins ?? [])]} components={components}>{text}</ReactMarkdown>
    </div>
  );
}
