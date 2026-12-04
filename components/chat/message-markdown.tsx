'use client';

import { isValidElement, memo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/utils';

interface MessageMarkdownProps {
  content: string;
}

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeHighlight];

function extractCodeLanguage(children: ReactNode): string | null {
  if (!isValidElement<{ className?: string }>(children)) return null;
  const className = children.props?.className || '';
  const match = className.match(/language-([\w-]+)/);
  return match ? match[1] : null;
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const language = extractCodeLanguage(children);

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const preEl = e.currentTarget.closest('[data-code-block]')?.querySelector('pre');
    const code = preEl?.textContent || '';
    try {
      await copyText(code);
      setCopied(true);
      toast.success('代码已复制');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('复制失败，请重试');
    }
  };

  return (
    <div
      data-code-block
      className="relative group my-2.5 overflow-hidden rounded-xl border border-border/70 bg-muted/40 dark:bg-card/80"
    >
      <div className="flex items-center justify-between border-b border-border/50 bg-muted/60 px-3 py-1.5 text-[11px] text-muted-foreground dark:bg-muted/30">
        <span className="font-mono uppercase tracking-wide">{language || 'text'}</span>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground focus-visible:opacity-100"
          onClick={handleCopy}
          aria-label="复制代码"
        >
          {copied ? (
            <>
              <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
              <span>已复制</span>
            </>
          ) : (
            <>
              <Copy className="size-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-[13px] font-mono leading-relaxed [&>code]:block [&>code]:bg-transparent [&>code]:p-0 [&>code]:rounded-none">
        {children}
      </pre>
    </div>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ children, className }) => {
    const hasLangOrHljs = Boolean(className && /(?:language-|hljs)/.test(className));
    return (
      <code
        className={cn(
          'text-[13px] font-mono',
          !hasLangOrHljs && 'bg-muted px-1.5 py-0.5 rounded-md',
          className
        )}
      >
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="overflow-x-auto my-2">
      <table className="w-full text-[15px] border-collapse border border-border/50 rounded-lg overflow-hidden">
        {children}
      </table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-border/50 bg-muted/50 px-3 py-1.5 text-left font-medium">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-border/50 px-3 py-1.5">{children}</td>
  ),
  a: ({ children, href }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline underline-offset-2 decoration-primary/30 hover:decoration-primary"
    >
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-primary/30 pl-3 my-2 text-muted-foreground italic text-[15px]">
      {children}
    </blockquote>
  ),
  ul: ({ children }) => (
    <ul className="list-disc list-inside my-1.5 space-y-0.5 text-[15px]">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal list-inside my-1.5 space-y-0.5 text-[15px]">{children}</ol>
  ),
  h1: ({ children }) => <h1 className="text-base font-semibold mt-4 mb-2">{children}</h1>,
  h2: ({ children }) => <h2 className="text-base font-semibold mt-3 mb-1.5">{children}</h2>,
  h3: ({ children }) => <h3 className="text-base font-medium mt-2 mb-1">{children}</h3>,
  p: ({ children }) => (
    <p className="leading-relaxed text-[15px] [&:not(:last-child)]:mb-1.5">{children}</p>
  ),
};

export const MessageMarkdown = memo(function MessageMarkdown({ content }: MessageMarkdownProps) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      components={MARKDOWN_COMPONENTS}
    >
      {content}
    </ReactMarkdown>
  );
});
