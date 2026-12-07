import React from 'react';
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
} from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface AssistantMarkdownProps {
  content: string;
}

function sanitizeHref(rawHref?: string): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return trimmed;
  }
  const transformed = defaultUrlTransform(trimmed);
  if (!transformed) return null;
  if (
    /^https?:\/\//i.test(transformed) ||
    /^mailto:/i.test(transformed)
  ) {
    return transformed;
  }
  return null;
}

const markdownComponents: Components = {
  h1: ({ children }) => (
    <h1 className="mt-3 first:mt-0 mb-1.5 font-display text-sm font-bold tracking-tight text-[#0B1742]">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-3 first:mt-0 mb-1.5 font-display text-[13px] font-bold tracking-tight text-[#0B1742]">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-2.5 first:mt-0 mb-1 font-display text-xs font-bold text-[#0F1F5C]">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-2 first:mt-0 mb-1 text-xs font-semibold text-[#0B1742]">
      {children}
    </h4>
  ),
  p: ({ children }) => (
    <p className="my-1.5 first:mt-0 last:mb-0 leading-relaxed text-slate-800">
      {children}
    </p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-[#0B1742]">{children}</strong>
  ),
  em: ({ children }) => (
    <em className="italic text-slate-700">{children}</em>
  ),
  ul: ({ children }) => (
    <ul className="my-1.5 first:mt-0 last:mb-0 list-disc space-y-1 pl-4 text-slate-800 [&>li>ul]:mt-1 [&>li>ol]:mt-1">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1.5 first:mt-0 last:mb-0 list-decimal space-y-1 pl-4 text-slate-800 [&>li>ul]:mt-1 [&>li>ol]:mt-1">
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="leading-relaxed [&>p]:my-0.5 [&>p:first-child]:mt-0 [&>p:last-child]:mb-0">
      {children}
    </li>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 rounded-r border-l-2 border-[#1D4ED8] bg-slate-50/90 py-1 pl-3 text-slate-700">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-2.5 border-slate-200" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full border-collapse text-left text-[11px]">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-slate-50 text-[#0B1742]">{children}</thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-slate-100 bg-white">{children}</tbody>
  ),
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children }) => (
    <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold whitespace-nowrap">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-2.5 py-1.5 align-top text-slate-700 tabular-nums">
      {children}
    </td>
  ),
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-lg bg-[#0B1742] p-2.5 font-mono text-[11px] leading-relaxed text-slate-100 [&>code]:rounded-none [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-inherit">
      {children}
    </pre>
  ),
  code: ({ children }) => (
    <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-[#0F1F5C]">
      {children}
    </code>
  ),
  a: ({ href, children }) => {
    const safeHref = sanitizeHref(href);
    if (!safeHref) {
      return <span className="font-medium text-slate-700">{children}</span>;
    }
    const isExternal = /^https?:\/\//i.test(safeHref);
    return (
      <a
        href={safeHref}
        target={isExternal ? '_blank' : undefined}
        rel={isExternal ? 'noopener noreferrer' : undefined}
        className="font-medium text-[#1D4ED8] underline decoration-blue-300 underline-offset-2 hover:text-[#0B1742]"
      >
        {children}
      </a>
    );
  },
};

export function AssistantMarkdown({ content }: AssistantMarkdownProps) {
  return (
    <div className="vectra-markdown break-words text-xs leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={defaultUrlTransform}
        components={markdownComponents}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
