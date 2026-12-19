import { describe, expect, it } from 'vitest';
import {
  createContext,
  describeError,
  hasSlot,
  okTrace,
  publish,
  renderMany,
  renderTemplate,
  RenderError,
  skippedTrace,
  slot,
  type PartTrace,
  type RenderContext,
  type RenderJob,
  type RenderOptions,
  type SlotValue,
  type Template,
} from '../src';

type Props = { name: string };

/** Banner part with a fallback: missing slot -> default, explicit slot -> slot value. */
const page: Template<Props> = {
  id: 'page',
  parts: [
    {
      id: 'banner',
      render: (ctx) => (hasSlot(ctx, 'banner') ? `<p>${slot(ctx, 'banner')}</p>` : '<p>default banner</p>'),
    },
    { id: 'body', render: (ctx) => `<p>${ctx.props.name}</p>` },
  ],
  compose: (r, ctx) => `${r.banner ?? ''}${r.body ?? ''}${slot(ctx, 'tail')}`,
};

function failing(id: string, message = 'boom'): Template<Props> {
  return {
    id,
    parts: [
      { id: 'a', render: () => 'A' },
      {
        id: 'bad',
        render: () => {
          throw new Error(message);
        },
      },
      { id: 'later', render: () => 'L' },
    ],
    compose: (r) => `${r.a ?? ''}${r.bad ?? ''}${r.later ?? ''}`,
  };
}

function echo(id: string): Template<Props> {
  return {
    id,
    parts: [{ id: 'p', render: (ctx) => `${id}:${ctx.props.name}:${slot(ctx, 's')}` }],
    compose: (r) => r.p ?? '',
  };
}

function capture(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected function to throw');
}

describe('createContext', () => {
  it('keeps templateId and props by reference', () => {
    const props = { name: 'Ada' };
    const ctx = createContext('page', props, undefined);

    expect(ctx.templateId).toBe('page');
    expect(ctx.props).toBe(props);
  });

  it('uses an empty frozen slots object when slots are undefined', () => {
    const ctx = createContext('page', { name: 'Ada' }, undefined);

    expect(ctx.slots).toEqual({});
    expect(Object.isFrozen(ctx.slots)).toBe(true);
    expect(hasSlot(ctx, 'anything')).toBe(false);
  });

  it('copies slots so later edits to the caller object are not visible', () => {
    const slots: Record<string, SlotValue<Props>> = { banner: 'first' };
    const ctx = createContext('page', { name: 'Ada' }, slots);

    slots.banner = 'second';
    slots.extra = 'added later';

    expect(slot(ctx, 'banner')).toBe('first');
    expect(hasSlot(ctx, 'extra')).toBe(false);
  });

  it('freezes the slots copy but not the context object itself', () => {
    const ctx = createContext('page', { name: 'Ada' }, { a: 'A' });

    expect(Object.isFrozen(ctx.slots)).toBe(true);
    expect(Object.isFrozen(ctx)).toBe(false);
    expect(() => {
      (ctx.slots as Record<string, SlotValue<Props>>).a = 'B';
    }).toThrow(TypeError);
  });

  it('copies only own enumerable slots, not inherited ones', () => {
    const slots = Object.create({ inherited: 'I' }) as Record<string, SlotValue<Props>>;
    slots.own = 'O';
    const ctx = createContext('page', { name: 'Ada' }, slots);

    expect(Object.keys(ctx.slots)).toEqual(['own']);
    expect(hasSlot(ctx, 'inherited')).toBe(false);
    expect(slot(ctx, 'inherited')).toBe('');
  });

  it('keeps function slots as functions', () => {
    const fn: SlotValue<Props> = (ctx) => ctx.props.name;
    const ctx = createContext('page', { name: 'Ada' }, { greeting: fn });

    expect(ctx.slots.greeting).toBe(fn);
    expect(slot(ctx, 'greeting')).toBe('Ada');
  });

  it('preserves undefined and null props as given', () => {
    expect(createContext<Props | undefined>('p', undefined, undefined).props).toBeUndefined();
    expect(createContext<Props | null>('p', null, undefined).props).toBeNull();
  });
});

describe('slot fallback and override behavior', () => {
  it('uses the part default when the slot is missing', () => {
    const result = renderTemplate(page, { name: 'Ada' });

    expect(result.ok).toBe(true);
    expect(result.html).toBe('<p>default banner</p><p>Ada</p>');
    expect(result.parts.map((p) => p.status)).toEqual(['ok', 'ok']);
  });

  it('lets a string slot override the default', () => {
    const result = renderTemplate(page, { name: 'Ada' }, { slots: { banner: 'Sale!' } });

    expect(result.html).toBe('<p>Sale!</p><p>Ada</p>');
  });

  it('treats an explicit empty string as an override, not as missing', () => {
    const result = renderTemplate(page, { name: 'Ada' }, { slots: { banner: '' } });

    expect(result.html).toBe('<p></p><p>Ada</p>');
    expect(result.parts[0]?.html).toBe('<p></p>');
  });

  it('evaluates a dynamic function slot against the render context', () => {
    const result = renderTemplate(
      page,
      { name: 'Ada' },
      { slots: { banner: (ctx) => `${ctx.templateId}/${ctx.props.name}` } },
    );

    expect(result.html).toBe('<p>page/Ada</p><p>Ada</p>');
  });

  it('lets a function slot read another slot from the same context', () => {
    const result = renderTemplate(
      page,
      { name: 'Ada' },
      { slots: { banner: (ctx) => `from ${slot(ctx, 'source')}`, source: 'source slot' } },
    );

    expect(result.html).toBe('<p>from source slot</p><p>Ada</p>');
  });

  it('turns null or undefined returned by a function slot into an empty string', () => {
    const nil = renderTemplate(page, { name: 'Ada' }, { slots: { banner: () => null } });
    const undef = renderTemplate(page, { name: 'Ada' }, { slots: { banner: () => undefined } });

    expect(nil.html).toBe('<p></p><p>Ada</p>');
    expect(undef.html).toBe('<p></p><p>Ada</p>');
  });

  it('reads slots from compose as well as from parts', () => {
    const result = renderTemplate(page, { name: 'Ada' }, { slots: { tail: '<footer>end</footer>' } });

    expect(result.html).toBe('<p>default banner</p><p>Ada</p><footer>end</footer>');
  });

  it('applies caller-side defaults merged under overrides', () => {
    const defaults: Record<string, SlotValue<Props>> = { banner: 'Default' };
    const overrides: Record<string, SlotValue<Props>> = { banner: 'Override' };

    expect(renderTemplate(page, { name: 'Ada' }, { slots: { ...defaults } }).html).toBe(
      '<p>Default</p><p>Ada</p>',
    );
    expect(
      renderTemplate(page, { name: 'Ada' }, { slots: { ...defaults, ...overrides } }).html,
    ).toBe('<p>Override</p><p>Ada</p>');
  });

  it('does not share slots between separate render calls', () => {
    const withSlot = renderTemplate(page, { name: 'Ada' }, { slots: { banner: 'Only once' } });
    const without = renderTemplate(page, { name: 'Ada' });

    expect(withSlot.html).toBe('<p>Only once</p><p>Ada</p>');
    expect(without.html).toBe('<p>default banner</p><p>Ada</p>');
  });

  it('reports a throwing function slot as a failure of the part that read it', () => {
    const slots = {
      banner: () => {
        throw new Error('slot boom');
      },
    };

    const error = capture(() => renderTemplate(page, { name: 'Ada' }, { slots })) as RenderError;
    expect(error).toBeInstanceOf(RenderError);
    expect(error.partId).toBe('banner');
    expect(error.cause).toBeInstanceOf(Error);
    expect((error.cause as Error).message).toBe('slot boom');
    expect(error.trace.map((t) => [t.id, t.status])).toEqual([
      ['banner', 'error'],
      ['body', 'skipped'],
    ]);

    const collected = renderTemplate(page, { name: 'Ada' }, { slots, onError: 'collect' });
    expect(collected.ok).toBe(false);
    expect(collected.html).toBe('<p>Ada</p>');
    expect(collected.parts[0]?.error).toEqual({ name: 'Error', message: 'slot boom' });
  });

  it('reports an invalid slot read from compose as a compose failure', () => {
    const options: RenderOptions<Props> = { slots: { tail: 5 as unknown as string } };

    const error = capture(() => renderTemplate(page, { name: 'Ada' }, options)) as RenderError;
    expect(error).toBeInstanceOf(RenderError);
    expect(error.partId).toBe('compose');
    expect(error.message).toContain('slot "tail" is number');
    expect((error.cause as RenderError).partId).toBe('tail');

    const collected = renderTemplate(
      page,
      { name: 'Ada' },
      { ...options, onError: 'collect' },
    );
    expect(collected.ok).toBe(false);
    expect(collected.html).toBe('');
    expect(collected.composeError).toEqual({ name: 'RenderError', message: 'slot "tail" is number' });
    expect(collected.parts.every((p) => p.status === 'ok')).toBe(true);
  });

  it('describes a null slot value as null', () => {
    const ctx = createContext<Props>('page', { name: 'Ada' }, { n: null as unknown as string });

    expect(() => slot(ctx, 'n')).toThrow(/slot "n" is null/);
  });

  it('attaches the slot id, template id and an empty trace to slot errors', () => {
    const ctx: RenderContext<Props> = createContext('page', { name: 'Ada' }, {
      bad: (() => 1) as unknown as SlotValue<Props>,
    });

    const error = capture(() => slot(ctx, 'bad')) as RenderError;
    expect(error).toBeInstanceOf(RenderError);
    expect(error.templateId).toBe('page');
    expect(error.partId).toBe('bad');
    expect(error.trace).toEqual([]);
    expect('cause' in error).toBe(false);
  });
});

describe('error modes for diagnostics', () => {
  it('defaults to throw when options or onError are omitted', () => {
    expect(() => renderTemplate(failing('f'), { name: 'Ada' })).toThrow(RenderError);
    expect(() => renderTemplate(failing('f'), { name: 'Ada' }, {})).toThrow(RenderError);
    expect(() =>
      renderTemplate(failing('f'), { name: 'Ada' }, { onError: 'throw' }),
    ).toThrow(RenderError);
  });

  it('behaves like collect for any onError value other than "throw"', () => {
    const result = renderTemplate(
      failing('f'),
      { name: 'Ada' },
      { onError: 'collect-later' as unknown as 'collect' },
    );

    expect(result.ok).toBe(false);
    expect(result.html).toBe('AL');
  });

  it('always throws validation errors, even in collect mode', () => {
    const invalid: Template<Props> = { id: '', parts: [], compose: () => '' };

    for (const onError of ['throw', 'collect'] as const) {
      const error = capture(() => renderTemplate(invalid, { name: 'Ada' }, { onError })) as RenderError;
      expect(error).toBeInstanceOf(RenderError);
      expect(error.partId).toBe('template');
      expect(error.trace).toEqual([]);
    }
  });

  it('returns partial HTML in collect mode, so callers must check ok', () => {
    const result = renderTemplate(failing('f'), { name: 'Ada' }, { onError: 'collect' });

    expect(result.ok).toBe(false);
    expect(result.html).toBe('AL');
    expect(result.composeError).toBeUndefined();
  });

  it('records a non-string part return as a TypeError in the trace', () => {
    const template: Template<Props> = {
      id: 'n',
      parts: [{ id: 'num', render: () => 7 as unknown as string }],
      compose: (r) => r.num ?? '',
    };

    const result = renderTemplate(template, { name: 'Ada' }, { onError: 'collect' });

    expect(result.parts[0]?.status).toBe('error');
    expect(result.parts[0]?.error?.name).toBe('TypeError');
    expect(result.parts[0]?.error?.message).toContain('returned number');
  });
});

describe('trace inspection helpers', () => {
  it('builds ok, empty and skipped rows', () => {
    expect(okTrace('a', 'abc', 2)).toEqual({ id: 'a', status: 'ok', html: 'abc', chars: 3, ms: 2 });
    expect(okTrace('b', '', 0)).toEqual({ id: 'b', status: 'empty', html: '', chars: 0, ms: 0 });
    expect(skippedTrace('c')).toEqual({ id: 'c', status: 'skipped', html: '', chars: 0, ms: 0 });
  });

  it('describes Error and non-Error throws', () => {
    expect(describeError(new RangeError('range'))).toEqual({ name: 'RangeError', message: 'range' });
    expect(describeError('text')).toEqual({ name: 'Error', message: 'text' });
    expect(describeError(42)).toEqual({ name: 'Error', message: '42' });
    expect(describeError(undefined)).toEqual({ name: 'Error', message: 'undefined' });
  });

  it('freezes rows and error objects in place when publishing', () => {
    const rows: PartTrace[] = [
      okTrace('a', 'A', 0),
      { id: 'b', status: 'error', html: '', chars: 0, ms: 0, error: { name: 'Error', message: 'x' } },
    ];

    const published = publish(rows);

    expect(published).toBe(rows);
    expect(Object.isFrozen(published)).toBe(true);
    expect(published.every((row) => Object.isFrozen(row))).toBe(true);
    expect(Object.isFrozen(published[1]?.error)).toBe(true);
  });

  it('freezes the parts array of a result but not the result object', () => {
    const result = renderTemplate(page, { name: 'Ada' });

    expect(Object.isFrozen(result.parts)).toBe(true);
    expect(Object.isFrozen(result)).toBe(false);
  });

  it('exposes a trace that a small formatter can render', () => {
    const formatTrace = (parts: readonly PartTrace[]): string =>
      parts
        .map((p) => {
          const detail = p.error ? ` ${p.error.name}: ${p.error.message}` : ` ${p.chars} chars, ${p.ms} ms`;
          return `[${p.status}] ${p.id}${detail}`;
        })
        .join('\n');

    const collected = renderTemplate(failing('f', 'nope'), { name: 'Ada' }, { onError: 'collect' });
    expect(formatTrace(collected.parts)).toBe(
      '[ok] a 1 chars, ' +
        `${collected.parts[0]?.ms} ms\n` +
        '[error] bad Error: nope\n' +
        '[ok] later 1 chars, ' +
        `${collected.parts[2]?.ms} ms`,
    );

    const error = capture(() => renderTemplate(failing('f', 'nope'), { name: 'Ada' })) as RenderError;
    expect(formatTrace(error.trace).split('\n').map((line) => line.split(' ')[0] + ' ' + line.split(' ')[1])).toEqual([
      '[ok] a',
      '[error] bad',
      '[skipped] later',
    ]);
  });
});

describe('RenderError', () => {
  it('is an Error subclass with name RenderError', () => {
    const error = new RenderError('m', { templateId: 't', partId: 'p', trace: [] });

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(RenderError);
    expect(error.name).toBe('RenderError');
    expect(error.message).toBe('m');
    expect(String(error)).toBe('RenderError: m');
  });

  it('stores templateId, partId and trace', () => {
    const trace: PartTrace[] = [okTrace('a', 'A', 0)];
    const error = new RenderError('m', { templateId: 'tpl', partId: 'part', trace });

    expect(error.templateId).toBe('tpl');
    expect(error.partId).toBe('part');
    expect(error.trace).toBe(trace);
  });

  it('has a stack that mentions RenderError', () => {
    const error = new RenderError('stack message', { templateId: 't', partId: 'p', trace: [] });

    expect(typeof error.stack).toBe('string');
    expect(error.stack).toContain('RenderError: stack message');
  });

  it('sets cause only when one is provided, including non-Error causes', () => {
    const without = new RenderError('m', { templateId: 't', partId: 'p', trace: [] });
    expect('cause' in without).toBe(false);
    expect(without.cause).toBeUndefined();

    const root = new Error('root');
    const withError = new RenderError('m', { templateId: 't', partId: 'p', trace: [], cause: root });
    expect(withError.cause).toBe(root);

    const withString = new RenderError('m', { templateId: 't', partId: 'p', trace: [], cause: 'text' });
    expect(withString.cause).toBe('text');

    const explicitUndefined = new RenderError('m', {
      templateId: 't',
      partId: 'p',
      trace: [],
      cause: undefined,
    });
    expect('cause' in explicitUndefined).toBe(false);
  });

  it('carries the original thrown value as cause for part and compose failures', () => {
    const partError = capture(() => renderTemplate(failing('f', 'part cause'), { name: 'Ada' })) as RenderError;
    expect(partError.cause).toBeInstanceOf(Error);
    expect((partError.cause as Error).message).toBe('part cause');

    const composeTemplate: Template<Props> = {
      id: 'c',
      parts: [],
      compose: () => {
        throw new RangeError('compose cause');
      },
    };
    const composeError = capture(() => renderTemplate(composeTemplate, { name: 'Ada' })) as RenderError;
    expect(composeError.partId).toBe('compose');
    expect(composeError.cause).toBeInstanceOf(RangeError);
  });

  it('keeps a non-Error thrown value as cause', () => {
    const template: Template<Props> = {
      id: 's',
      parts: [
        {
          id: 'a',
          render: () => {
            throw 'string failure';
          },
        },
      ],
      compose: () => '',
    };

    const error = capture(() => renderTemplate(template, { name: 'Ada' })) as RenderError;
    expect(error.cause).toBe('string failure');
    expect(error.message).toContain('string failure');
  });

  it('serializes only enumerable own properties with JSON.stringify', () => {
    const error = capture(() => renderTemplate(failing('f', 'hidden'), { name: 'Ada' })) as RenderError;
    const json = JSON.parse(JSON.stringify(error)) as Record<string, unknown>;

    expect(Object.keys(json).sort()).toEqual(['name', 'partId', 'templateId', 'trace']);
    expect(json.name).toBe('RenderError');
    expect(json.templateId).toBe('f');
    expect(json.partId).toBe('bad');
    expect(json.message).toBeUndefined();
    expect(json.stack).toBeUndefined();
    expect(json.cause).toBeUndefined();
    expect((json.trace as PartTrace[]).map((t) => t.status)).toEqual(['ok', 'error', 'skipped']);
  });

  it('can be serialized fully with an explicit serializer', () => {
    const serializeError = (error: RenderError): string =>
      JSON.stringify({
        name: error.name,
        message: error.message,
        templateId: error.templateId,
        partId: error.partId,
        trace: error.trace,
        cause: error.cause instanceof Error ? error.cause.message : error.cause,
      });

    const error = capture(() => renderTemplate(failing('f', 'visible'), { name: 'Ada' })) as RenderError;
    const json = JSON.parse(serializeError(error)) as Record<string, unknown>;

    expect(json.message).toBe('template "f" failed at part "bad": visible');
    expect(json.cause).toBe('visible');
    expect(json.partId).toBe('bad');
  });

  it('exposes its custom fields through object spread', () => {
    const error = new RenderError('m', { templateId: 't', partId: 'p', trace: [] });

    expect({ ...error }).toEqual({ templateId: 't', partId: 'p', trace: [], name: 'RenderError' });
  });
});

describe('renderMany batching', () => {
  it('returns results in job order', () => {
    const jobs: RenderJob<Props>[] = [
      { template: echo('one'), props: { name: '1' } },
      { template: echo('two'), props: { name: '2' } },
      { template: echo('three'), props: { name: '3' } },
    ];

    expect(renderMany(jobs).map((r) => r.html)).toEqual(['one:1:', 'two:2:', 'three:3:']);
  });

  it('keeps each job isolated: slots apply only to their own job', () => {
    const jobs: RenderJob<Props>[] = [
      { template: echo('one'), props: { name: '1' }, slots: { s: 'S1' } },
      { template: echo('two'), props: { name: '2' } },
      { template: echo('three'), props: { name: '3' }, slots: { s: 'S3' } },
    ];

    expect(renderMany(jobs).map((r) => r.html)).toEqual(['one:1:S1', 'two:2:', 'three:3:S3']);
  });

  it('gives the same result for a job whether or not a neighbour fails', () => {
    const alone = renderMany(
      [
        { template: echo('one'), props: { name: '1' }, slots: { s: 'S1' } },
        { template: echo('three'), props: { name: '3' } },
      ],
      { onError: 'collect' },
    );
    const withFailure = renderMany(
      [
        { template: echo('one'), props: { name: '1' }, slots: { s: 'S1' } },
        { template: failing('bad') },
        { template: echo('three'), props: { name: '3' } },
      ],
      { onError: 'collect' },
    );

    expect(withFailure[0]).toEqual(alone[0]);
    expect(withFailure[2]).toEqual(alone[1]);
    expect(withFailure[1]?.ok).toBe(false);
  });

  it('records failures at their original index in collect mode', () => {
    const results = renderMany(
      [
        { template: failing('first-bad') },
        { template: echo('ok'), props: { name: 'x' } },
        { template: failing('second-bad') },
      ],
      { onError: 'collect' },
    );

    expect(results.map((r) => [r.templateId, r.ok])).toEqual([
      ['first-bad', false],
      ['ok', true],
      ['second-bad', false],
    ]);
    expect(results[1]?.html).toBe('ok:x:');
  });

  it('stops at the first failing job in throw mode and skips later jobs', () => {
    let laterRuns = 0;
    const later: Template<Props> = {
      id: 'later',
      parts: [
        {
          id: 'p',
          render: () => {
            laterRuns += 1;
            return 'L';
          },
        },
      ],
      compose: (r) => r.p ?? '',
    };

    const error = capture(() =>
      renderMany([
        { template: echo('ok'), props: { name: 'x' } },
        { template: failing('bad') },
        { template: failing('also-bad') },
        { template: later },
      ]),
    ) as RenderError;

    expect(error).toBeInstanceOf(RenderError);
    expect(error.templateId).toBe('bad');
    expect(laterRuns).toBe(0);
  });

  it('applies the batch error mode to every job, with per-job slots', () => {
    const jobs: RenderJob<Props>[] = [
      { template: failing('bad') },
      { template: echo('ok'), props: { name: 'x' }, slots: { s: 'slot' } },
    ];

    const collected = renderMany(jobs, { onError: 'collect' });
    expect(collected.map((r) => r.ok)).toEqual([false, true]);
    expect(collected[1]?.html).toBe('ok:x:slot');

    expect(() => renderMany(jobs, { onError: 'throw' })).toThrow(RenderError);
    expect(() => renderMany(jobs, {})).toThrow(RenderError);
  });

  it('collects slot errors from one job without affecting others', () => {
    const results = renderMany(
      [
        { template: echo('bad-slot'), props: { name: 'x' }, slots: { s: 3 as unknown as string } },
        { template: echo('fine'), props: { name: 'y' }, slots: { s: 'S' } },
      ],
      { onError: 'collect' },
    );

    expect(results[0]?.ok).toBe(false);
    expect(results[0]?.parts[0]?.error).toEqual({ name: 'RenderError', message: 'slot "s" is number' });
    expect(results[1]?.ok).toBe(true);
    expect(results[1]?.html).toBe('fine:y:S');
  });

  it('collects compose failures as composeError entries', () => {
    const brokenCompose: Template<Props> = {
      id: 'compose-bad',
      parts: [{ id: 'p', render: () => 'P' }],
      compose: () => {
        throw new Error('compose broke');
      },
    };

    const results = renderMany(
      [{ template: brokenCompose }, { template: echo('ok'), props: { name: 'z' } }],
      { onError: 'collect' },
    );

    expect(results[0]?.ok).toBe(false);
    expect(results[0]?.composeError).toEqual({ name: 'Error', message: 'compose broke' });
    expect(results[1]?.html).toBe('ok:z:');
  });

  it('does not mutate the jobs array or job objects', () => {
    const jobs: RenderJob<Props>[] = Object.freeze([
      Object.freeze({ template: echo('one'), props: Object.freeze({ name: '1' }) }),
    ]) as RenderJob<Props>[];
    const before = JSON.stringify(jobs.map((j) => ({ id: j.template.id, props: j.props })));

    renderMany(jobs, Object.freeze({ onError: 'collect' as const }));

    expect(JSON.stringify(jobs.map((j) => ({ id: j.template.id, props: j.props })))).toBe(before);
    expect(jobs).toHaveLength(1);
  });

  it('returns a new array for each batch call', () => {
    const jobs: RenderJob<Props>[] = [{ template: echo('one'), props: { name: '1' } }];

    const a = renderMany(jobs);
    const b = renderMany(jobs);

    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });
});
