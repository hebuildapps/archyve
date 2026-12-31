import assert from 'node:assert/strict';
import test from 'node:test';
import { PaperRequestSchema } from '@archyve/shared';

const request = (trigger?: string) => PaperRequestSchema.safeParse({
  url: 'https://arxiv.org/abs/1706.03762',
  source: 'unknown',
  trigger,
  timestamp: new Date().toISOString(),
});

test('a lookup is never rejected because of where it was started', () => {
  for (const trigger of ['search_bar', 'extension', 'url_prepend', 'shortcut']) {
    assert.equal(request(trigger).data?.trigger, trigger);
  }
  assert.equal(request('added_later').data?.trigger, 'url_prepend');
  assert.equal(request().success, true);
});
