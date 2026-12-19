import { describe, expect, it } from 'vitest';
import {
  createContext,
  defineTemplate,
  hasSlot,
  renderMany,
  renderTemplate,
  RenderError,
  slot,
  type RenderJob,
  type RenderOptions,
  type Template,
  type TemplatePart,
} from '../src';

type Props = Record<string, unknown>;

/** Build a template whose compose joins every part in definition order with "|". */
function joined(parts: readonly TemplatePart<Props>[], id = 'demo'): Template<Props> {
  return {
    id,
    parts,
    compose: (rendered) => parts.map((part) => rendered[part.id] ?? '').join('|'),
  };
}

describe('defineTemplate edge cases', () => {
  it('freezes the template, its parts array, and each copied part', () => {
    const defined = defineTemplate(joined([{ id: 'a', render: () => 'A' }]));

    expect(Object.isFrozen(defined)).toBe(true);
    expect(Object.isFrozen(defined.parts)).toBe(true);
    expect(Object.isFrozen(defined.parts[0])).toBe(true);
  });

  it('copies part objects, so replacing render on the caller copy has no effect', () => {
    const original = { id: 'a', render: () => 'original' };
    const defined = defineTemplate(joined([original]));

    original.render = () => 'changed';

    expect(renderTemplate(defined, {}).html).toBe('original');
  });

  it('accepts whitespace-only template and part ids (only the empty string is rejected)', () => {
    const defined = defineTemplate({
      id: ' ',
      parts: [{ id: ' ', render: () => 'w' }],
      compose: (rendered) => rendered[' '] ?? '',
    });

    expect(renderTemplate(defined, {}).html).toBe('w');
  });

  it('treats part ids as case-sensitive, so "A" and "a" are not duplicates', () => {
    const defined = defineTemplate(
      joined([
        { id: 'A', render: () => 'upper' },
        { id: 'a', render: () => 'lower' },
      ]),
    );

    expect(renderTemplate(defined, {}).html).toBe('upper|lower');
  });

  it('accepts prototype-named part ids such as constructor and __proto__', () => {
    const defined = defineTemplate(
      joined([
        { id: 'constructor', render: () => 'C' },
        { id: '__proto__', render: () => 'P' },
      ]),
    );

    expect(defined.parts.map((part) => part.id)).toEqual(['constructor', '__proto__']);
  });

  it('rejects duplicate part ids even when they are far apart in the list', () => {
    const parts: TemplatePart<Props>[] = [
      { id: 'first', render: () => '' },
      ...Array.from({ length: 50 }, (_, i) => ({ id: 'p' + i, render: () => '' })),
      { id: 'first', render: () => '' },
    ];

    expect(() => defineTemplate(joined(parts))).toThrow('duplicate part id "first"');
  });

  it('reports validation failures with partId "template" and an empty trace', () => {
    try {
      defineTemplate({ id: '', parts: [], compose: () => '' });
      throw new Error('expected defineTemplate to throw');
    } catch (error) {
      const err = error as RenderError;
      expect(err).toBeInstanceOf(RenderError);
      expect(err.name).toBe('RenderError');
      expect(err.partId).toBe('template');
      expect(err.trace).toEqual([]);
      expect(err.cause).toBeUndefined();
    }
  });
});

describe('part ids that collide with Object.prototype keys', () => {
  it('passes the HTML of a part named "__proto__" to compose', () => {
    const template = joined([{ id: '__proto__', render: () => '<b>proto</b>' }]);

    const result = renderTemplate(template, {});

    expect(result.html).toBe('<b>proto</b>');
    expect(result.parts[0]?.html).toBe('<b>proto</b>');
  });

  it('stores "__proto__" as an own key of the rendered map without changing its prototype', () => {
    let seen: { own: boolean; protoIsObjectPrototype: boolean; keys: string[] } | undefined;
    const template: Template<Props> = {
      id: 'proto',
      parts: [
        { id: '__proto__', render: () => 'P' },
        { id: 'a', render: () => 'A' },
      ],
      compose: (rendered) => {
        seen = {
          own: Object.hasOwn(rendered, '__proto__'),
          protoIsObjectPrototype: Object.getPrototypeOf(rendered) === Object.prototype,
          keys: Object.keys(rendered),
        };
        return (rendered['__proto__'] ?? '') + (rendered.a ?? '');
      },
    };

    expect(renderTemplate(template, {}).html).toBe('PA');
    expect(seen).toEqual({ own: true, protoIsObjectPrototype: false, keys: ['__proto__', 'a'] });
  });

  it('gives compose an empty string for a failed "__proto__" part in collect mode', () => {
    const template = joined([
      {
        id: '__proto__',
        render: () => {
          throw new Error('nope');
        },
      },
      { id: 'a', render: () => 'A' },
    ]);

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(result.ok).toBe(false);
    expect(result.html).toBe('|A');
  });

  it('keeps other prototype-named part ids readable by compose', () => {
    const ids = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', 'prototype'];
    const template = joined(ids.map((id) => ({ id, render: () => id.toUpperCase() })));

    expect(renderTemplate(template, {}).html).toBe(ids.map((id) => id.toUpperCase()).join('|'));
  });
});

describe('slot resolution edge cases', () => {
  const reader = (name: string) =>
    joined([{ id: 'read', render: (ctx) => slot(ctx, name) + ':' + String(hasSlot(ctx, name)) }]);

  it('reads a slot named "__proto__" defined as an own property', () => {
    const slots = JSON.parse('{"__proto__":"PROTO"}') as Record<string, string>;

    expect(renderTemplate(reader('__proto__'), {}, { slots }).html).toBe('PROTO:true');
  });

  it('does not treat inherited properties as slots', () => {
    const slots = Object.create({ inherited: 'I' }) as Record<string, string>;

    expect(renderTemplate(reader('inherited'), {}, { slots }).html).toBe(':false');
  });

  it('treats prototype-named slots that were never passed as missing', () => {
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      expect(renderTemplate(reader(name), {}, { slots: {} }).html).toBe(':false');
    }
  });

  it('does not see slots added to the caller object after the context was created', () => {
    const slots: Record<string, string> = { a: 'A' };
    const ctx = createContext('demo', {}, slots);

    slots.b = 'B';

    expect(slot(ctx, 'a')).toBe('A');
    expect(hasSlot(ctx, 'b')).toBe(false);
  });

  it('rejects a function slot that returns a Promise and names the slot as partId', () => {
    const asyncSlot = (async () => 'later') as unknown as () => string;

    try {
      renderTemplate(reader('late'), {}, { slots: { late: asyncSlot } });
      throw new Error('expected renderTemplate to throw');
    } catch (error) {
      const err = error as RenderError;
      expect(err).toBeInstanceOf(RenderError);
      expect(err.partId).toBe('read');
      expect(err.message).toContain('slot "late" returned object');
    }
  });

  it('normalizes null and undefined returned by a function slot to ""', () => {
    expect(renderTemplate(reader('n'), {}, { slots: { n: () => null } }).html).toBe(':true');
    expect(renderTemplate(reader('u'), {}, { slots: { u: () => undefined } }).html).toBe(':true');
  });

  it('describes non-string static slot values by type, including null', () => {
    const cases: Array<[unknown, string]> = [
      [null, 'null'],
      [5, 'number'],
      [true, 'boolean'],
      [{}, 'object'],
    ];
    for (const [value, label] of cases) {
      expect(() => renderTemplate(reader('x'), {}, { slots: { x: value as string } })).toThrow(
        'slot "x" is ' + label,
      );
    }
  });

  it('records a throwing slot function as a failure of the part that read it', () => {
    const template = reader('boom');
    const slots = {
      boom: () => {
        throw new Error('slot boom');
      },
    };

    try {
      renderTemplate(template, {}, { slots });
      throw new Error('expected renderTemplate to throw');
    } catch (error) {
      const err = error as RenderError;
      expect(err.partId).toBe('read');
      expect(err.trace[0]?.error).toEqual({ name: 'Error', message: 'slot boom' });
    }

    const collected = renderTemplate(template, {}, { slots, onError: 'collect' });
    expect(collected.ok).toBe(false);
    expect(collected.parts[0]?.status).toBe('error');
  });

  it('passes the same frozen context to a function slot that the part received', () => {
    let sameContext = false;
    let frozen = false;
    const template = joined([
      {
        id: 'read',
        render: (ctx) =>
          slot(ctx, 'fn') + '|' + ctx.templateId,
      },
    ]);
    const slots = {
      fn: (ctx: { templateId: string; slots: unknown }) => {
        sameContext = ctx.templateId === 'demo';
        frozen = Object.isFrozen(ctx.slots);
        return 'FN';
      },
    };

    expect(renderTemplate(template, {}, { slots }).html).toBe('FN|demo');
    expect(sameContext).toBe(true);
    expect(frozen).toBe(true);
  });
});

describe('trace states', () => {
  it('marks parts that return null, undefined, or "" as "empty"', () => {
    const template = joined([
      { id: 'n', render: () => null },
      { id: 'u', render: () => undefined },
      { id: 'e', render: () => '' },
      { id: 'space', render: () => ' ' },
    ]);

    const result = renderTemplate(template, {});

    expect(result.parts.map((row) => row.status)).toEqual(['empty', 'empty', 'empty', 'ok']);
    expect(result.parts.map((row) => row.chars)).toEqual([0, 0, 0, 1]);
  });

  it('freezes the published trace array, every row, and every error object', () => {
    const template = joined([
      {
        id: 'bad',
        render: () => {
          throw new Error('x');
        },
      },
      { id: 'good', render: () => 'G' },
    ]);

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(Object.isFrozen(result.parts)).toBe(true);
    for (const row of result.parts) expect(Object.isFrozen(row)).toBe(true);
    expect(Object.isFrozen(result.parts[0]?.error)).toBe(true);
  });

  it('freezes the trace attached to a thrown RenderError, including skipped rows', () => {
    const template = joined([
      { id: 'a', render: () => 'A' },
      {
        id: 'b',
        render: () => {
          throw new Error('x');
        },
      },
      { id: 'c', render: () => 'C' },
    ]);

    try {
      renderTemplate(template, {});
      throw new Error('expected renderTemplate to throw');
    } catch (error) {
      const err = error as RenderError;
      expect(Object.isFrozen(err.trace)).toBe(true);
      expect(err.trace.map((row) => row.status)).toEqual(['ok', 'error', 'skipped']);
      expect(err.trace[2]).toEqual({ id: 'c', status: 'skipped', html: '', chars: 0, ms: 0 });
      expect(() => (err.trace as unknown as unknown[]).push('x')).toThrow(TypeError);
    }
  });

  it('returns an empty trace for a template with no parts', () => {
    const result = renderTemplate({ id: 'none', parts: [], compose: () => 'only compose' }, {});

    expect(result).toMatchObject({ ok: true, html: 'only compose', parts: [] });
  });

  it('reports non-negative durations on every attempted row', () => {
    const template = joined([
      { id: 'a', render: () => 'A' },
      {
        id: 'b',
        render: () => {
          throw new Error('x');
        },
      },
    ]);

    const result = renderTemplate(template, {}, { onError: 'collect' });

    for (const row of result.parts) {
      expect(row.ms).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(row.ms)).toBe(true);
    }
  });
});

describe('non-Error throws', () => {
  const cases: Array<[string, unknown, string]> = [
    ['string', 'plain string', 'plain string'],
    ['number', 42, '42'],
    ['null', null, 'null'],
    ['undefined', undefined, 'undefined'],
    ['symbol', Symbol('sym'), 'Symbol(sym)'],
    ['object', { code: 1 }, '[object Object]'],
  ];

  it.each(cases)('describes a thrown %s as name "Error"', (_label, thrown, message) => {
    const template = joined([
      {
        id: 'bad',
        render: () => {
          throw thrown;
        },
      },
    ]);

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(result.parts[0]?.error).toEqual({ name: 'Error', message });
  });

  it('keeps the original thrown value as the RenderError cause', () => {
    const thrown = { code: 'CUSTOM' };
    const template = joined([
      {
        id: 'bad',
        render: () => {
          throw thrown;
        },
      },
    ]);

    try {
      renderTemplate(template, {});
      throw new Error('expected renderTemplate to throw');
    } catch (error) {
      const err = error as RenderError;
      expect(err).toBeInstanceOf(RenderError);
      expect(err.cause).toBe(thrown);
    }
  });

  it('keeps a custom error name from Error subclasses', () => {
    class SlotMissing extends Error {
      override name = 'SlotMissing';
    }
    const template = joined([
      {
        id: 'bad',
        render: () => {
          throw new SlotMissing('missing');
        },
      },
    ]);

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(result.parts[0]?.error).toEqual({ name: 'SlotMissing', message: 'missing' });
  });

  it('describes a non-Error throw from compose in collect mode', () => {
    const template: Template<Props> = {
      id: 'demo',
      parts: [],
      compose: () => {
        throw 'compose string';
      },
    };

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(result.composeError).toEqual({ name: 'Error', message: 'compose string' });
  });

  it('treats a part that returns a Promise as a TypeError failure', () => {
    const template = joined([
      { id: 'async', render: (async () => 'later') as unknown as () => string },
    ]);

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(result.parts[0]?.error).toEqual({
      name: 'TypeError',
      message: 'part "async" returned object, expected a string',
    });
  });
});

describe('error modes', () => {
  const partFails = joined([
    { id: 'a', render: () => 'A' },
    {
      id: 'b',
      render: () => {
        throw new Error('part b');
      },
    },
    { id: 'c', render: () => 'C' },
  ]);

  it('collects every failing part, not only the first', () => {
    const template = joined([
      {
        id: 'a',
        render: () => {
          throw new Error('a failed');
        },
      },
      { id: 'b', render: () => 'B' },
      {
        id: 'c',
        render: () => {
          throw new Error('c failed');
        },
      },
    ]);

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(result.ok).toBe(false);
    expect(result.html).toBe('|B|');
    expect(result.parts.map((row) => row.error?.message)).toEqual(['a failed', undefined, 'c failed']);
  });

  it('still runs compose in collect mode after part failures and can report both', () => {
    const template: Template<Props> = {
      ...partFails,
      compose: () => {
        throw new Error('compose failed');
      },
    };

    const result = renderTemplate(template, {}, { onError: 'collect' });

    expect(result.ok).toBe(false);
    expect(result.html).toBe('');
    expect(result.composeError?.message).toBe('compose failed');
    expect(result.parts.map((row) => row.status)).toEqual(['ok', 'error', 'ok']);
  });

  it('throws at the first failing part in throw mode and never reaches compose', () => {
    let composed = false;
    const template: Template<Props> = {
      ...partFails,
      compose: () => {
        composed = true;
        return '';
      },
    };

    expect(() => renderTemplate(template, {}, { onError: 'throw' })).toThrow(
      'template "demo" failed at part "b": part b',
    );
    expect(composed).toBe(false);
  });

  it('does not add composeError to a successful result', () => {
    const result = renderTemplate(joined([{ id: 'a', render: () => 'A' }]), {}, { onError: 'collect' });

    expect('composeError' in result).toBe(false);
    expect(result.ok).toBe(true);
  });

  it('reports a non-string compose return as a TypeError compose failure', () => {
    const template = { id: 'demo', parts: [], compose: () => undefined } as unknown as Template<Props>;

    try {
      renderTemplate(template, {});
      throw new Error('expected renderTemplate to throw');
    } catch (error) {
      const err = error as RenderError;
      expect(err.partId).toBe('compose');
      expect((err.cause as Error).name).toBe('TypeError');
      expect(err.message).toContain('compose returned undefined, expected a string');
    }
  });
});

describe('renderMany edge cases', () => {
  const echo = defineTemplate(
    joined([{ id: 'label', render: (ctx) => String(ctx.props.label ?? '') + '/' + slot(ctx, 'tag') }]),
  );
  const broken = defineTemplate(
    joined(
      [
        {
          id: 'bad',
          render: () => {
            throw new Error('broken job');
          },
        },
      ],
      'broken',
    ),
  );

  it('renders a large batch in input order', () => {
    const jobs: RenderJob<Props>[] = Array.from({ length: 5000 }, (_, i) => ({
      template: echo,
      props: { label: 'L' + i },
      slots: { tag: 'T' + i },
    }));

    const results = renderMany(jobs);

    expect(results).toHaveLength(5000);
    expect(results[0]?.html).toBe('L0/T0');
    expect(results[4999]?.html).toBe('L4999/T4999');
    expect(results.every((result, i) => result.html === 'L' + i + '/T' + i)).toBe(true);
  });

  it('does not mutate frozen jobs, slots, or batch options', () => {
    const slots = Object.freeze({ tag: 'frozen' });
    const jobs = Object.freeze([
      Object.freeze({ template: echo, props: Object.freeze({ label: 'one' }), slots }),
      Object.freeze({ template: broken }),
    ]);
    const options = Object.freeze({ onError: 'collect' as const });
    const snapshot = JSON.stringify(jobs);

    const results = renderMany(jobs, options);

    expect(results.map((result) => result.ok)).toEqual([true, false]);
    expect(results[0]?.html).toBe('one/frozen');
    expect(JSON.stringify(jobs)).toBe(snapshot);
  });

  it('stops at the first invalid template in throw mode and skips later jobs', () => {
    let later = 0;
    const invalid = { id: '', parts: [], compose: () => '' } as Template<Props>;
    const laterJob: RenderJob<Props> = {
      template: joined([
        {
          id: 'later',
          render: () => {
            later += 1;
            return '';
          },
        },
      ]),
    };

    expect(() => renderMany([{ template: invalid }, laterJob])).toThrow('template id is empty');
    expect(later).toBe(0);
  });

  it('does not let one job see another job slots', () => {
    const results = renderMany([
      { template: echo, props: { label: 'with' }, slots: { tag: 'own' } },
      { template: echo, props: { label: 'without' } },
    ]);

    expect(results.map((result) => result.html)).toEqual(['with/own', 'without/']);
  });

  it('keeps a null props value as-is instead of replacing it with {}', () => {
    let seen: unknown = 'unset';
    const template = joined([
      {
        id: 'p',
        render: (ctx) => {
          seen = ctx.props;
          return '';
        },
      },
    ]);

    renderMany([{ template, props: null as unknown as Props }]);

    expect(seen).toBeNull();
  });

  it('returns a fresh array and fresh result objects on every call', () => {
    const jobs: RenderJob<Props>[] = [{ template: echo, props: { label: 'x' } }];

    const first = renderMany(jobs);
    const second = renderMany(jobs);

    expect(first).not.toBe(second);
    expect(first[0]).not.toBe(second[0]);
    expect(first).toEqual(second);
  });
});

describe('input immutability for renderTemplate', () => {
  it('does not mutate frozen props, slots, or options', () => {
    const props = Object.freeze({ label: 'L' });
    const slots = Object.freeze({ tag: 'T' });
    const options: RenderOptions<Props> = Object.freeze({ onError: 'collect', slots });
    const template = defineTemplate(
      joined([{ id: 'a', render: (ctx) => String(ctx.props.label) + slot(ctx, 'tag') }]),
    );

    const result = renderTemplate(template, props, options);

    expect(result.html).toBe('LT');
    expect(props).toEqual({ label: 'L' });
    expect(slots).toEqual({ tag: 'T' });
    expect(options).toEqual({ onError: 'collect', slots });
  });

  it('renders a template that was not defined with defineTemplate and leaves it untouched', () => {
    const parts = [{ id: 'a', render: () => 'A' }];
    const template = joined(parts);

    renderTemplate(template, {});
    parts.push({ id: 'b', render: () => 'B' });

    expect(template.parts).toHaveLength(2);
    expect(Object.isFrozen(template)).toBe(false);
  });
});
