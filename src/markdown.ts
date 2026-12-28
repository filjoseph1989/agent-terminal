// Rendered view of Markdown files in the editor panel: sanitized HTML, local images
// loaded through Tauri's asset protocol, and links routed by the app.
import { convertFileSrc } from "@tauri-apps/api/core";
import DOMPurify from "dompurify";
import { marked } from "marked";

import { resolvePath } from "./paths";

export const MARKDOWN_FILE = /\.(md|markdown|mdx)$/i;

/** Where a link in rendered Markdown points. */
export type LinkTarget =
  | { kind: "web"; url: string }
  | { kind: "anchor"; id: string }
  | { kind: "file"; path: string };

const WEB_LINK = /^(https?:|mailto:)/i;
const ANY_SCHEME = /^[a-z][a-z\d+.-]*:/i;
/** Prefix for heading ids, so they can't clash with the app's own element ids. */
const HEADING_ID_PREFIX = "md-";

/** Where `href`, written in a Markdown file in folder `dir`, points; `null` if nowhere useful. */
export function linkTarget(href: string, dir: string): LinkTarget | null {
  if (WEB_LINK.test(href)) return { kind: "web", url: href };
  try {
    if (href.startsWith("#"))
      return { kind: "anchor", id: decodeURIComponent(href.slice(1)) };
    if (ANY_SCHEME.test(href)) return null;
    const path = decodeURIComponent(href.replace(/[?#].*$/, ""));
    return path ? { kind: "file", path: resolvePath(dir, path) } : null;
  } catch {
    return null; // Malformed %-escape.
  }
}

/** GitHub-style heading anchor: `## Steps to reproduce` → `steps-to-reproduce`. */
export function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** The heading element for an in-page link to `id`, if any. */
export function findHeading(root: ParentNode, id: string): Element | null {
  return root.querySelector(`[id="${CSS.escape(HEADING_ID_PREFIX + id)}"]`);
}

/** Renders `text` (a Markdown file in folder `dir`) into safe DOM nodes. */
export function renderMarkdown(text: string, dir: string): DocumentFragment {
  const html = marked.parse(text, { async: false, gfm: true });
  // Null only where DOMPurify can't run (no DOM); show nothing rather than unsafe HTML.
  const fragment =
    DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true }) ??
    document.createDocumentFragment();
  for (const img of fragment.querySelectorAll("img")) {
    const target = linkTarget(img.getAttribute("src") ?? "", dir);
    if (target?.kind === "file") img.src = convertFileSrc(target.path);
  }
  for (const heading of fragment.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    heading.id = HEADING_ID_PREFIX + slug(heading.textContent);
  }
  return fragment;
}
