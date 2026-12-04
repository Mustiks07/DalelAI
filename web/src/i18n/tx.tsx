import { Fragment, type ReactNode } from "react";
import { t, type Key, type Lang } from "./index";

/**
 * Translate a key whose placeholders are filled with React nodes, so data inside a sentence
 * (a file name, a quoted part, an id) keeps its own markup, e.g. translate="no".
 */
export function tx(key: Key, nodes: Record<string, ReactNode>, lang?: Lang): ReactNode {
  const template = t(key, undefined, lang);
  const parts = template.split(/\{(\w+)\}/g);
  return parts.map((part, i) => <Fragment key={i}>{i % 2 ? (part in nodes ? nodes[part] : `{${part}}`) : part}</Fragment>);
}
