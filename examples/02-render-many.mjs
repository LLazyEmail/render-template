// Batch rendering with renderMany: collect mode keeps going past a broken job.
// Run: npm run build && node examples/02-render-many.mjs
import { renderMany } from '../dist/index.js';

const card = {
  id: 'card',
  parts: [{ id: 'title', render: (ctx) => `<h2>${ctx.props.title}</h2>` }],
  compose: (parts) => parts.title,
};

const broken = {
  id: 'broken',
  parts: [
    {
      id: 'title',
      render: () => {
        throw new Error('missing title data');
      },
    },
  ],
  compose: (parts) => parts.title,
};

const jobs = [
  { template: card, props: { title: 'First' } },
  { template: broken, props: {} },
  { template: card, props: { title: 'Third' } },
];

const results = renderMany(jobs, { onError: 'collect' });

for (const [index, result] of results.entries()) {
  const failed = result.parts.find((row) => row.status === 'error');
  const detail = failed ? ` failed: ${failed.id} (${failed.error.message})` : '';
  console.log(`job ${index + 1} [${result.templateId}] ok=${result.ok} html=${result.html}${detail}`);
}
console.log('rendered ok:', results.filter((result) => result.ok).length, 'of', results.length);
