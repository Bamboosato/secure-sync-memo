import { Fragment, type ReactNode, useId } from 'react';
import { Check, Copy } from 'lucide-react';
import { parseInlineTokens, parseMarkdownBlocks } from '../lib/markdown';

interface MarkdownPreviewProps {
  content: string;
  interactiveChecklist?: boolean;
  onToggleChecklistLine?: (lineIndex: number) => void;
}

function renderInline(text: string): ReactNode[] {
  return parseInlineTokens(text).map((token, idx) => {
    switch (token.type) {
      case 'code':
        return <code key={idx}>{token.value}</code>;
      case 'del':
        return <del key={idx}>{token.value}</del>;
      case 'strong':
        return <strong key={idx}>{token.value}</strong>;
      case 'em':
        return <em key={idx}>{token.value}</em>;
      case 'link':
        return (
          <a key={idx} href={token.href} target="_blank" rel="noopener noreferrer">
            {token.label}
          </a>
        );
      default:
        return <Fragment key={idx}>{token.value}</Fragment>;
    }
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const rawId = useId();
  const codeId = `code-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <div className={`md-code-block copyable ${lang ? 'has-lang' : 'no-lang'}`}>
      <div className="md-code-toolbar">
        {lang && <span className="md-code-lang">{lang}</span>}
        <span className="copy">
          <button
            type="button"
            className="copy-button"
            {...({ command: '--copy', commandfor: codeId } as Record<string, string>)}
            aria-label={lang ? `${lang} コードをコピー` : 'コードをコピー'}
            title="コードをコピー"
          >
            <Copy size={14} aria-hidden="true" className="copy-icon-default" />
            <Check size={14} aria-hidden="true" className="copy-icon-done" />
          </button>
          <span className="copy-tip" role="status"></span>
        </span>
      </div>
      <pre tabIndex={0}>
        <code id={codeId}>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownPreview({
  content,
  interactiveChecklist = false,
  onToggleChecklistLine,
}: MarkdownPreviewProps) {
  if (!content.trim()) {
    return (
      <div className="markdown-preview">
        <p className="hint">本文はまだありません。</p>
      </div>
    );
  }

  const blocks = parseMarkdownBlocks(content);

  return (
    <div className="markdown-preview">
      {blocks.map((block, key) => {
        switch (block.type) {
          case 'code':
            return <CodeBlock key={key} lang={block.lang} code={block.code} />;

          case 'heading': {
            const inner = renderInline(block.text);
            if (block.level === 1) return <h1 key={key}>{inner}</h1>;
            if (block.level === 2) return <h2 key={key}>{inner}</h2>;
            if (block.level === 3) return <h3 key={key}>{inner}</h3>;
            return <h4 key={key}>{inner}</h4>;
          }

          case 'hr':
            return <hr key={key} className="md-hr" />;

          case 'blockquote':
            return (
              <blockquote key={key}>
                {block.lines.map((q, idx) => (
                  <Fragment key={idx}>
                    {renderInline(q)}
                    {idx < block.lines.length - 1 ? <br /> : null}
                  </Fragment>
                ))}
              </blockquote>
            );

          case 'checklist':
            return (
              <ul key={key} className="md-checklist">
                {block.items.map((item) => (
                  <li
                    key={item.lineIndex}
                    className={`md-checklist-item ${item.checked ? 'checked' : ''}`}
                  >
                    <label className="md-checklist-label">
                      <input
                        type="checkbox"
                        className="md-checklist-checkbox"
                        checked={item.checked}
                        disabled={!interactiveChecklist}
                        onChange={() => onToggleChecklistLine?.(item.lineIndex)}
                      />
                      <span className="md-checklist-text">{renderInline(item.text)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            );

          case 'ul':
            return (
              <ul key={key}>
                {block.items.map((item, idx) => (
                  <li key={idx}>{renderInline(item)}</li>
                ))}
              </ul>
            );

          case 'ol':
            return (
              <ol key={key} start={block.start}>
                {block.items.map((item, idx) => (
                  <li key={idx}>{renderInline(item)}</li>
                ))}
              </ol>
            );

          case 'table':
            return (
              <div
                key={key}
                tabIndex={0}
                role="region"
                aria-label="表"
                className="md-table-wrapper"
              >
                <table className="md-table">
                  <thead>
                    <tr>
                      {block.headers.map((header, colIdx) => {
                        const align = block.alignments[colIdx];
                        return (
                          <th
                            key={colIdx}
                            scope="col"
                            style={align ? { textAlign: align } : undefined}
                          >
                            {renderInline(header)}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIdx) => (
                      <tr key={rowIdx}>
                        {row.map((cell, colIdx) => {
                          const align = block.alignments[colIdx];
                          return (
                            <td
                              key={colIdx}
                              data-label={block.headers[colIdx] ?? ''}
                              style={align ? { textAlign: align } : undefined}
                            >
                              {renderInline(cell)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case 'paragraph':
            return (
              <p key={key}>
                {block.lines.map((p, idx) => (
                  <Fragment key={idx}>
                    {renderInline(p)}
                    {idx < block.lines.length - 1 ? <br /> : null}
                  </Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
