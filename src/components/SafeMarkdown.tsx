import React from 'react';

interface SafeMarkdownProps {
  content: string;
}

function renderInline(text: string): React.ReactNode[] {
  // Split by inline code `...` and bold **...** safely without HTML injection
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      return (
        <code
          key={idx}
          className="font-mono text-[12px] px-1.5 py-0.5 rounded bg-slate-800/90 text-sky-300 border border-slate-700/60"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

export function SafeMarkdown({ content }: SafeMarkdownProps) {
  const blocks = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-[13.5px] leading-relaxed text-slate-300">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const inner = block.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline > 0 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1) : inner;

          return (
            <div
              key={bIdx}
              className="rounded-md border border-slate-800 bg-[#090D14] overflow-hidden my-2"
            >
              {lang && (
                <div className="px-3 py-1 border-b border-slate-800/80 text-[11px] font-mono text-slate-400">
                  {lang}
                </div>
              )}
              <pre className="p-3 overflow-x-auto text-[12px] font-mono text-slate-200 leading-5">
                <code>{code}</code>
              </pre>
            </div>
          );
        }

        const lines = block.split('\n');
        const elements: React.ReactNode[] = [];
        let listBuffer: { ordered: boolean; items: string[] } | null = null;

        const flushList = (keyPrefix: string) => {
          if (!listBuffer) return;
          if (listBuffer.ordered) {
            elements.push(
              <ol key={`${keyPrefix}-ol`} className="list-decimal pl-5 space-y-1">
                {listBuffer.items.map((item, i) => (
                  <li key={i}>{renderInline(item)}</li>
                ))}
              </ol>,
            );
          } else {
            elements.push(
              <ul key={`${keyPrefix}-ul`} className="list-disc pl-5 space-y-1">
                {listBuffer.items.map((item, i) => (
                  <li key={i}>{renderInline(item)}</li>
                ))}
              </ul>,
            );
          }
          listBuffer = null;
        };

        lines.forEach((rawLine, lIdx) => {
          const line = rawLine.trimEnd();
          const trimmed = line.trim();

          if (!trimmed) {
            flushList(`${bIdx}-${lIdx}`);
            return;
          }

          if (trimmed.startsWith('### ')) {
            flushList(`${bIdx}-${lIdx}`);
            elements.push(
              <h4 key={`${bIdx}-${lIdx}`} className="text-sm font-semibold text-slate-100 pt-1">
                {renderInline(trimmed.slice(4))}
              </h4>,
            );
            return;
          }

          if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
            flushList(`${bIdx}-${lIdx}`);
            const text = trimmed.replace(/^#{1,3}\s+/, '');
            elements.push(
              <h3 key={`${bIdx}-${lIdx}`} className="text-sm font-semibold text-slate-100 pt-1">
                {renderInline(text)}
              </h3>,
            );
            return;
          }

          const ulMatch = trimmed.match(/^[-*]\s+(.*)$/);
          if (ulMatch) {
            if (listBuffer && listBuffer.ordered) {
              flushList(`${bIdx}-${lIdx}`);
            }
            if (!listBuffer) {
              listBuffer = { ordered: false, items: [] };
            }
            listBuffer.items.push(ulMatch[1]);
            return;
          }

          const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
          if (olMatch) {
            if (listBuffer && !listBuffer.ordered) {
              flushList(`${bIdx}-${lIdx}`);
            }
            if (!listBuffer) {
              listBuffer = { ordered: true, items: [] };
            }
            listBuffer.items.push(olMatch[1]);
            return;
          }

          flushList(`${bIdx}-${lIdx}`);
          elements.push(
            <p key={`${bIdx}-${lIdx}`}>{renderInline(trimmed)}</p>,
          );
        });

        flushList(`${bIdx}-end`);

        return (
          <React.Fragment key={bIdx}>
            {elements}
          </React.Fragment>
        );
      })}
    </div>
  );
}
