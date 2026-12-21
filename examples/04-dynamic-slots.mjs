// Slots: static strings, dynamic function slots, and missing slots.
// Run: npm run build && node examples/04-dynamic-slots.mjs
import { defineTemplate, hasSlot, renderTemplate, slot } from '../dist/index.js';

const card = defineTemplate({
  id: 'card',
  parts: [
    { id: 'title', render: (ctx) => `<h2>${ctx.props.title}</h2>` },
    {
      id: 'footer',
      render: (ctx) => (hasSlot(ctx, 'footer') ? `<footer>${slot(ctx, 'footer')}</footer>` : ''),
    },
  ],
  compose: (parts) => parts.title + parts.footer,
});

const dynamic = renderTemplate(
  card,
  { title: 'Hi' },
  { slots: { footer: (ctx) => `by ${ctx.templateId} for ${ctx.props.title}` } },
);
console.log('function slot:', dynamic.html);

const fixed = renderTemplate(card, { title: 'Hi' }, { slots: { footer: 'static text' } });
console.log('string slot:', fixed.html);

const missing = renderTemplate(card, { title: 'Hi' });
const footer = missing.parts.find((row) => row.id === 'footer');
console.log('no slot:', missing.html, `(footer status: ${footer.status})`);
