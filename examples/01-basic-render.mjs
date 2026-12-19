// Basic template render: two parts plus a compose step.
// Run: npm run build && node examples/01-basic-render.mjs
import { renderTemplate } from '../dist/index.js';

const welcome = {
  id: 'welcome',
  parts: [
    { id: 'greeting', render: (ctx) => `<h1>Hello, ${ctx.props.name}</h1>` },
    { id: 'body', render: () => '<p>Welcome aboard.</p>' },
  ],
  compose: (parts) => parts.greeting + parts.body,
};

const result = renderTemplate(welcome, { name: 'Ada' });

console.log('ok:', result.ok);
console.log('html:', result.html);
for (const row of result.parts) {
  console.log(`part ${row.id}: ${row.status} (${row.chars} chars)`);
}
