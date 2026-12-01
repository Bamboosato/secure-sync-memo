import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MarkdownPreview } from './MarkdownPreview';

it('does not render automatic image or HTML requests and keeps explicit HTTPS links', () => {
  const markup = renderToStaticMarkup(
    <MarkdownPreview content={'![fixture](https://img.example.test/pixel)\n\n<img src="https://img.example.test/html">\n\n[Open](https://link.example.test/)'} />,
  );
  expect(markup).not.toMatch(/<(?:img|iframe|script|video|audio|source)\b/i);
  expect(markup).toContain('href="https://link.example.test/"');
  expect(markup).toContain('rel="noopener noreferrer"');
});
