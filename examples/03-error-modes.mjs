// Error handling: onError 'throw' (default) vs 'collect'.
// Run: npm run build && node examples/03-error-modes.mjs
import { RenderError, renderTemplate } from '../dist/index.js';

const digest = {
  id: 'digest',
  parts: [
    { id: 'ok', render: () => 'A' },
    {
      id: 'bad',
      render: () => {
        throw new Error('boom');
      },
    },
    { id: 'later', render: () => 'C' },
  ],
  compose: (parts) => parts.ok + parts.bad + parts.later,
};

const statuses = (rows) => rows.map((row) => `${row.id}=${row.status}`).join(', ');

try {
  renderTemplate(digest, {});
  console.log('throw: unexpectedly succeeded');
} catch (error) {
  if (!(error instanceof RenderError)) throw error;
  console.log('throw: RenderError at part', error.partId);
  console.log('throw: message', error.message);
  console.log('throw: trace', statuses(error.trace));
}

const collected = renderTemplate(digest, {}, { onError: 'collect' });
console.log('collect: ok', collected.ok);
console.log('collect: html', collected.html);
console.log('collect: trace', statuses(collected.parts));
