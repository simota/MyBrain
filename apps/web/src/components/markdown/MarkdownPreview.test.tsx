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
