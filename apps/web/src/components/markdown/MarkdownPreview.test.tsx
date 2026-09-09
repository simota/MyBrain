import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { MarkdownPreview } from './MarkdownPreview';

describe('MarkdownPreview code blocks', () => {
  afterEach(cleanup);

  test('renders fenced code blocks with a normalized language label', () => {
    render(<MarkdownPreview body={'```TSX\nconst answer = 42;\n```'} />);

    const codeBlock = screen.getByText('const answer = 42;').closest('pre');
    expect(codeBlock).toHaveClass('markdown-code-block');
    expect(codeBlock).toHaveAttribute('data-language', 'tsx');
    expect(within(codeBlock as HTMLElement).getByText('tsx')).toHaveClass('markdown-code-language');
  });

  test('keeps multi-line code text in a single preformatted block', () => {
    render(<MarkdownPreview body={'```js\nconst values = [1, 2];\nconsole.log(values);\n```'} />);

    const code = screen.getByText(/const values/);
    expect(code.tagName).toBe('CODE');
    expect(code.textContent).toBe('const values = [1, 2];\nconsole.log(values);');
  });

  test('renders an unclosed code fence without dropping the code content', () => {
    render(<MarkdownPreview body={'```ts\nconst pending = true;'} />);

    expect(screen.getByText('const pending = true;')).toBeInTheDocument();
  });
});

describe('MarkdownPreview link safety', () => {
  afterEach(cleanup);
  test('renders HTML samples as inert text inside and outside fences', () => {
    const source = '<script src="app.js"></script>\n<img/src=x/onerror=alert(1)>\n<svg/onload=alert(1)>';
    const { container } = render(<MarkdownPreview body={`\`\`\`html\n${source}\n\`\`\`\n\n${source}`} />);
    expect(container.querySelector('script, img, svg, iframe')).toBeNull();
    expect(container.querySelector('code')?.textContent).toBe(source);
  });
  test('does not emit active data URLs', () => {
    render(<MarkdownPreview body={'[x](data:text/html,test)'} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  test('renders a plain http link as an anchor', () => {
    render(<MarkdownPreview body={'[docs](https://example.com)'} />);
    expect(screen.getByRole('link', { name: 'docs' })).toHaveAttribute('href', 'https://example.com');
  });

  test('does not emit an anchor for a javascript: url', () => {
    render(<MarkdownPreview body={'[x](javascript:alert(1))'} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  test('does not emit an anchor for a javascript: url with embedded control chars', () => {
    // Browsers ignore the tab when resolving the scheme, so this must be treated as blocked.
    render(<MarkdownPreview body={'[x](java\tscript:alert(1))'} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  test('does not emit an anchor for a vbscript: url', () => {
    render(<MarkdownPreview body={'[x](vbscript:msgbox(1))'} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
