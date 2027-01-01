import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssistantMarkdown } from '../components/research/AssistantMarkdown';

test('an image in an answer is a link that loads nothing by itself', () => {
  const html = renderToStaticMarkup(createElement(AssistantMarkdown, { content: 'See ![the plot](https://evil.example/log?q=secret) here.' }));
  assert.ok(!html.includes('<img'));
  assert.match(html, /<a href="https:\/\/evil\.example[^>]*>the plot<\/a>/);
});
