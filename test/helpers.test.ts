import { describe, expect, it } from 'vitest';
import {
  assertTemplate,
  createContext,
  defineTemplate,
  describeError,
  finish,
  hasSlot,
  normalizeHtml,
  okTrace,
  publish,
  renderMany,
  skippedTrace,
  slot,
  RenderError,
  type PartTrace,
  type RenderContext,
  type Template,
} from '../src';

interface Props {
  name: string;
}

const card: Template<Props> = {
  id: 'card',
  parts: [{ id: 'title', render: (ctx) => `<h2>${ctx.props.name}</h2>` }],
  compose: (r) => `<section>${r.title ?? ''}</section>`,
};

describe('public export surface',
  () => {
    it('re-exports every helper from the package root',
      async () => {
        const api = await import('../src');
        for (const name of [
          'renderTemplate',
          'renderMany',
          'finish',
          'assertTemplate',
          'createContext',
          'defineTemplate',
          'normalizeHtml',
          'okTrace',
          'skippedTrace',
          'describeError',
          'publish',
          'hasSlot',
          'slot',
        ]) {
          expect(typeof (api as Record<string, unknown>)[name], name).toBe('function');
        }
      },
    );
  },
);

describe('createContext', () => {
  it('keeps the template id and props and defaults slots to an empty frozen object', () => {
    const props = { name: 'Ada' };
    const ctx = createContext('card', props, undefined);

    expect(ctx.templateId).toBe('card');
    expect(ctx.props).toBe(props);
    expect(ctx.slots).toEqual({});
    expect(Object.isFrozen(ctx.slots)).toBe(true);
  });

  it('copies the caller slots so later caller edits are not visible', () => {
    const slots: Record<string, string> = { footer: 'F' };
    const ctx = createContext('card', { name: 'Ada' }, slots);
    slots.footer = 'CHANGED';
    slots.extra = 'NEW';

    expect(ctx.slots).toEqual({ footer: 'F' });
    expect(hasSlot(ctx, 'extra')).toBe(false);
    expect(Object.isFrozen(ctx.slots)).toBe(true);
  });
});

describe('normalizeHtml', () => {
  it('returns strings unchanged, including an empty string', () => {
    expect(normalizeHtml('a', '<p>x</p>')).toBe('<p>x</p>');
    expect(normalizeHtml('a', '')).toBe('');
  });

  it('turns null and undefined into an empty string', () => {
    expect(normalizeHtml('a', null)).toBe('');
    expect(normalizeHtml('a', undefined)).toBe('');
  });

  it('throws a TypeError naming the part and the returned type for other values', () => {
    expect(() => normalizeHtml('a', 42)).toThrow(TypeError);
    expect(() => normalizeHtml('a', 42)).toThrow('part "a" returned number, expected a string');
    expect(() => normalizeHtml('b', Promise.resolve('x'))).toThrow(
      'part "b" returned object, expected a string',
    );
    expect(() => normalizeHtml('c', false)).toThrow(/returned boolean/);
  });
});

describe('assertTemplate', () => {
  it('accepts a valid template and a template with no parts', () => {
    expect(() => assertTemplate(card)).not.toThrow();
    expect(() => assertTemplate({ id: 'empty', parts: [], compose: () => '' })).not.toThrow();
  });

  it('throws RenderError with partId "template" for invalid templates', () => {
    const cases: Array<[Template<Props>, RegExp]> = [
      [{ ...card, id: '' }, /template id is empty/],
      [{ ...card, parts: [{ id: '', render: () => '' }] }, /empty part id/],
      [{ ...card, parts: [{ id: 'compose', render: () => '' }] }, /"compose" is reserved/],
      [
        {
          ...card,
          parts: [
            { id: 'a', render: () => '' },
            { id: 'a', render: () => '' },
          ],
        },
        /duplicate part id "a"/,
      ],
      [{ ...card, compose: undefined as unknown as Template<Props>['compose'] }, /missing compose/],
    ];

    for (const [template, message] of cases) {
      try {
        assertTemplate(template);
        throw new Error('expected assertTemplate to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(RenderError);
        expect((error as RenderError).message).toMatch(message);
        expect((error as RenderError).partId).toBe('template');
        expect((error as RenderError).trace).toEqual([]);
      }
    }
  });

  it('does not copy or freeze the template it checks', () => {
    const parts = [{ id: 'a', render: () => 'A' }];
    const template: Template<Props> = { id: 'plain', parts, compose: () => '' };

    assertTemplate(template);

    expect(Object.isFrozen(template)).toBe(false);
    expect(template.parts).toBe(parts);
  });
});

describe('defineTemplate', () => {
  it('returns a new object that keeps id, part functions, and compose', () => {
    const defined = defineTemplate(card);

    expect(defined).not.toBe(card);
    expect(defined.id).toBe('card');
    expect(defined.parts[0]?.render).toBe(card.parts[0]?.render);
    expect(defined.compose).toBe(card.compose);
    expect(defined.parts).not.toBe(card.parts);
  });
});

describe('slot', () => {
  const ctx: RenderContext<Props> = createContext('card', { name: 'Ada' }, {
    nullFn: () => null,
    sameCtx: (seen) => `${seen.templateId}:${seen.props.name}`,
    boom: () => {
      throw new Error('slot failed');
    },
  });

  it('turns a function slot returning null into an empty string', () => {
    expect(slot(ctx, 'nullFn')).toBe('');
  });

  it('calls a function slot with the same context', () => {
    expect(slot(ctx, 'sameCtx')).toBe('card:Ada');
  });

  it('lets an error thrown by a function slot propagate unchanged', () => {
    expect(() => slot(ctx, 'boom')).toThrow('slot failed');
  });

  it('reports invalid static slots as RenderError with the slot id as partId', () => {
    const bad = createContext('card', { name: 'Ada' }, { n: 3 as unknown as string });
    try {
      slot(bad, 'n');
      throw new Error('expected slot to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(RenderError);
      expect((error as RenderError).templateId).toBe('card');
      expect((error as RenderError).partId).toBe('n');
    }
  });
});

describe('trace helpers', () => {
  it('okTrace marks non-empty HTML as ok and empty HTML as empty', () => {
    expect(okTrace('a', 'abcd', 3)).toEqual({
      id: 'a',
      status: 'ok',
      html: 'abcd',
      chars: 4,
      ms: 3,
    });
    expect(okTrace('b', '', 1)).toEqual({ id: 'b', status: 'empty', html: '', chars: 0, ms: 1 });
  });

  it('skippedTrace builds a zeroed skipped row', () => {
    expect(skippedTrace('later')).toEqual({
      id: 'later',
      status: 'skipped',
      html: '',
      chars: 0,
      ms: 0,
    });
  });

  it('describeError keeps the name of Error instances and stringifies other throws', () => {
    expect(describeError(new TypeError('bad type'))).toEqual({
      name: 'TypeError',
      message: 'bad type',
    });
    expect(describeError('plain string')).toEqual({ name: 'Error', message: 'plain string' });
    expect(describeError(7)).toEqual({ name: 'Error', message: '7' });
    expect(describeError(undefined)).toEqual({ name: 'Error', message: 'undefined' });
  });

  it('publish freezes the array, every row, and every error object in place', () => {
    const rows: PartTrace[] = [
      okTrace('a', 'A', 0),
      { id: 'b', status: 'error', html: '', chars: 0, ms: 0, error: { name: 'Error', message: 'x' } },
      skippedTrace('c'),
    ];

    const published = publish(rows);

    expect(published).toBe(rows);
    expect(Object.isFrozen(published)).toBe(true);
    for (const row of published) expect(Object.isFrozen(row)).toBe(true);
    expect(Object.isFrozen(published[1]?.error)).toBe(true);
    expect(() => (rows as PartTrace[]).push(okTrace('d', 'D', 0))).toThrow(TypeError);
  });
});

describe('finish', () => {
  it('composes the rendered parts and publishes a frozen trace', () => {
    const ctx = createContext('card', { name: 'Ada' }, undefined);
    const trace = [okTrace('title', '<h2>Ada</h2>', 0)];

    const result = finish(card, ctx, { title: '<h2>Ada</h2>' }, trace, true, 'throw');

    expect(result).toEqual({
      templateId: 'card',
      ok: true,
      html: '<section><h2>Ada</h2></section>',
      parts: [okTrace('title', '<h2>Ada</h2>', 0)],
    });
    expect(Object.isFrozen(result.parts)).toBe(true);
  });

  it('passes the ok flag through when compose succeeds in collect mode', () => {
    const ctx = createContext('card', { name: 'Ada' }, undefined);
    const result = finish(card, ctx, {}, [okTrace('title', '', 0)], false, 'collect');

    expect(result.ok).toBe(false);
    expect(result.html).toBe('<section></section>');
  });

  it('hands the context to compose', () => {
    const ctx = createContext('card', { name: 'Ada' }, { note: 'NOTE' });
    const withCtx: Template<Props> = {
      ...card,
      compose: (_r, c) => `${c.templateId}:${c.props.name}:${slot(c, 'note')}`,
    };

    expect(finish(withCtx, ctx, {}, [], true, 'throw').html).toBe('card:Ada:NOTE');
  });

  it('records a compose failure in collect mode', () => {
    const ctx = createContext('card', { name: 'Ada' }, undefined);
    const failing: Template<Props> = {
      ...card,
      compose: () => {
        throw new RangeError('compose broke');
      },
    };

    const result = finish(failing, ctx, {}, [okTrace('title', 'T', 0)], true, 'collect');

    expect(result.ok).toBe(false);
    expect(result.html).toBe('');
    expect(result.composeError).toEqual({ name: 'RangeError', message: 'compose broke' });
    expect(result.parts.map((row) => row.id)).toEqual(['title']);
  });

  it('records a non-string compose return as a compose failure in collect mode', () => {
    const ctx = createContext('card', { name: 'Ada' }, undefined);
    const bad: Template<Props> = { ...card, compose: () => 42 as unknown as string };

    const result = finish(bad, ctx, {}, [], true, 'collect');

    expect(result.composeError).toEqual({
      name: 'TypeError',
      message: 'compose returned number, expected a string',
    });
  });

  it('throws RenderError at part "compose" in throw mode, with the published trace', () => {
    const ctx = createContext('card', { name: 'Ada' }, undefined);
    const cause = new Error('compose broke');
    const failing: Template<Props> = {
      ...card,
      compose: () => {
        throw cause;
      },
    };

    try {
      finish(failing, ctx, {}, [okTrace('title', 'T', 0)], true, 'throw');
      throw new Error('expected finish to throw');
    } catch (error) {
      const err = error as RenderError;
      expect(err).toBeInstanceOf(RenderError);
      expect(err.templateId).toBe('card');
      expect(err.partId).toBe('compose');
      expect(err.message).toBe('template "card" failed at part "compose": compose broke');
      expect(err.cause).toBe(cause);
      expect(err.trace.map((row) => row.id)).toEqual(['title']);
      expect(Object.isFrozen(err.trace)).toBe(true);
    }
  });
});

describe('renderMany', () => {
  it('honours an explicit throw option and stops at the first failing job', () => {
    let later = 0;
    const bad = defineTemplate<Props>({
      id: 'bad',
      parts: [
        {
          id: 'x',
          render: () => {
            throw new Error('x');
          },
        },
      ],
      compose: (r) => r.x ?? '',
    });
    const ok = defineTemplate<Props>({
      ...card,
      parts: [
        {
          id: 'title',
          render: () => {
            later += 1;
            return 'T';
          },
        },
      ],
    });

    expect(() => renderMany([{ template: bad }, { template: ok }], { onError: 'throw' })).toThrow(
      RenderError,
    );
    expect(later).toBe(0);
  });

  it('evaluates function slots per job in result order', () => {
    const t = defineTemplate<Props>({
      id: 'greet',
      parts: [{ id: 's', render: (ctx) => slot(ctx, 'who') }],
      compose: (r) => r.s ?? '',
    });

    const results = renderMany<Props>([
      { template: t, props: { name: 'Ada' }, slots: { who: (ctx) => ctx.props.name } },
      { template: t, props: { name: 'Bob' }, slots: { who: (ctx) => ctx.props.name.toUpperCase() } },
    ]);

    expect(results.map((r) => r.html)).toEqual(['Ada', 'BOB']);
  });
});
