import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RenderError,
  hasSlot,
  renderMany,
  renderTemplate,
  slot,
  type ErrorMode,
  type PartFailure,
  type PartTrace,
  type RenderContext,
  type RenderResult,
  type SlotValue,
  type Template,
} from '../src';

// The portable fixture format is documented in docs/slots-and-diagnostics.md.
type Props = { name?: string };

interface PartFixture {
  id: string;
  behavior: string;
  text?: string;
  slot?: string;
}

type TraceFixture = Omit<PartTrace, 'ms'>;

interface ResultFixture {
  templateId: string;
  ok: boolean;
  html: string;
  parts: TraceFixture[];
  composeError?: PartFailure;
}

interface ErrorFixture {
  name: string;
  message: string;
  templateId: string;
  partId: string;
  cause: PartFailure | null;
  trace: TraceFixture[];
}

type SlotFixture = string | { behavior: string };

interface CaseFixture {
  name: string;
  onError?: ErrorMode;
  props?: Props;
  slots?: Record<string, SlotFixture>;
  parts: PartFixture[];
  compose?: string;
  expected?: ResultFixture;
  expectedError?: ErrorFixture;
}

interface SlotCaseFixture {
  name: string;
  slots: Record<string, SlotFixture>;
  id: string;
  expected: { has: boolean; value: string };
}

interface BatchFixture {
  name: string;
  onError?: ErrorMode;
  jobs: string[];
  calls: string[];
  expectedJobs?: number[];
  expectedErrorJob?: number;
}

interface Fixture {
  formatVersion: number;
  cases: CaseFixture[];
  slotCases: SlotCaseFixture[];
  batches: BatchFixture[];
}

// JSON.parse preserves own "__proto__" keys as ordinary data properties.
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/pipeline-contract.json', import.meta.url), 'utf8'),
) as Fixture;

function lookup<T>(registry: Map<string, T>, name: string, kind: string): T {
  const value = registry.get(name);
  if (value === undefined) throw new Error(`unknown fixture ${kind}: ${name}`);
  return value;
}

const slotBehaviors = new Map<string, () => SlotValue<Props>>([
  ['context', () => (ctx) => `${ctx.templateId}:${ctx.props.name ?? ''}`],
  ['return-null', () => () => null],
  ['return-undefined', () => () => undefined],
  ['return-number', () => (() => 42) as unknown as SlotValue<Props>],
  ['invalid-null', () => null as unknown as SlotValue<Props>],
  ['invalid-number', () => 42 as unknown as SlotValue<Props>],
  [
    'throw-error',
    () => () => {
      throw new Error('slot failed');
    },
  ],
]);

const partBehaviors = new Map<string, (part: PartFixture, ctx: RenderContext<Props>) => unknown>([
  ['text', (part) => part.text],
  ['read-slot', (part, ctx) => slot(ctx, part.slot ?? '')],
  [
    'slot-or-fallback',
    (part, ctx) => (hasSlot(ctx, part.slot ?? '') ? slot(ctx, part.slot ?? '') : 'fallback'),
  ],
  ['props', (_part, ctx) => ctx.props.name ?? 'absent'],
  ['null', () => null],
  ['undefined', () => undefined],
  ['number', () => 42],
  ['object', () => ({ html: 'not a string' })],
  [
    'throw-error',
    () => {
      throw new Error('boom');
    },
  ],
  [
    'throw-string',
    () => {
      throw 'plain failure';
    },
  ],
]);

const composeBehaviors = new Map<
  string,
  (rendered: Readonly<Record<string, string>>, ctx: RenderContext<Props>) => unknown
>([
  ['join', (rendered) => Object.values(rendered).join('|')],
  ['keyed', (rendered) => JSON.stringify(Object.entries(rendered))],
  ['read-banner', (_rendered, ctx) => slot(ctx, 'banner')],
  [
    'throw-error',
    () => {
      throw new Error('compose failed');
    },
  ],
  ['number', () => 42],
]);

function makeSlots(input: CaseFixture['slots']): Record<string, SlotValue<Props>> | undefined {
  if (input === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(input).map(([id, value]) => [
      id,
      typeof value === 'string' ? value : lookup(slotBehaviors, value.behavior, 'slot behavior')(),
    ]),
  );
}

function makeTemplate(input: CaseFixture, calls: string[], prefix = ''): Template<Props> {
  // Resolve unknown behaviors before rendering so a bad fixture cannot be
  // mistaken for an expected rendering error.
  const compose = lookup(composeBehaviors, input.compose ?? 'join', 'compose behavior');
  const template: Template<Props> = {
    id: 'contract',
    parts: input.parts.map((part) => {
      const behavior = lookup(partBehaviors, part.behavior, 'part behavior');
      return {
        id: part.id,
        render(ctx: RenderContext<Props>) {
          calls.push(`${prefix}${part.id}`);
          return behavior(part, ctx) as string | null | undefined;
        },
      };
    }),
    compose: (rendered, ctx) => compose(rendered, ctx) as string,
  };
  return template;
}

function normalizeTrace(trace: readonly PartTrace[]): TraceFixture[] {
  return trace.map(({ ms, ...row }) => {
    expect(Number.isFinite(ms)).toBe(true);
    expect(ms).toBeGreaterThanOrEqual(0);
    return row;
  });
}

function normalizeResult(result: RenderResult): ResultFixture {
  return { ...result, parts: normalizeTrace(result.parts) };
}

function describeCause(error: Error): PartFailure | null {
  if (!('cause' in error)) return null;
  const cause = error.cause;
  if (cause instanceof Error) return { name: cause.name, message: cause.message };
  return { name: 'Error', message: String(cause) };
}

function normalizeError(error: unknown): ErrorFixture {
  expect(error).toBeInstanceOf(RenderError);
  if (!(error instanceof RenderError)) throw error;
  return {
    name: error.name,
    message: error.message,
    templateId: error.templateId,
    partId: error.partId,
    cause: describeCause(error),
    trace: normalizeTrace(error.trace),
  };
}

function capture(run: () => RenderResult | RenderResult[]): unknown {
  try {
    const value = run();
    return Array.isArray(value) ? value.map(normalizeResult) : normalizeResult(value);
  } catch (error) {
    // Preserve unexpected errors so fixture typos and test bugs remain visible.
    if (!(error instanceof RenderError)) throw error;
    return normalizeError(error);
  }
}

function expectedOf(input: CaseFixture): ResultFixture | ErrorFixture {
  const expected = input.expected ?? input.expectedError;
  if (expected === undefined) throw new Error(`fixture "${input.name}" has no expected outcome`);
  return expected;
}

function expectedCalls(input: CaseFixture, prefix = ''): string[] {
  const rows = input.expected?.parts ?? input.expectedError?.trace ?? [];
  return rows.filter((row) => row.status !== 'skipped').map((row) => `${prefix}${row.id}`);
}

const casesByName = new Map(fixture.cases.map((input) => [input.name, input]));

function jobOf(input: CaseFixture, template: Template<Props>) {
  const slots = makeSlots(input.slots);
  return {
    template,
    props: input.props ?? {},
    ...(slots === undefined ? {} : { slots }),
  };
}

describe('shared pipeline contract fixtures', () => {
  it('uses a supported format and uniquely named, complete cases', () => {
    expect(fixture.formatVersion).toBe(1);
    expect(fixture.cases.length).toBeGreaterThan(0);
    for (const group of [fixture.cases, fixture.slotCases, fixture.batches]) {
      expect(group.length).toBeGreaterThan(0);
      expect(new Set(group.map((entry) => entry.name)).size).toBe(group.length);
    }
    for (const input of fixture.cases) {
      expect(
        Number(input.expected !== undefined) + Number(input.expectedError !== undefined),
        input.name,
      ).toBe(1);
      for (const part of input.parts) {
        expect(partBehaviors.has(part.behavior), `${input.name}: ${part.behavior}`).toBe(true);
      }
      expect(composeBehaviors.has(input.compose ?? 'join'), input.name).toBe(true);
    }
    for (const input of [...fixture.cases, ...fixture.slotCases]) {
      for (const value of Object.values(input.slots ?? {})) {
        if (typeof value !== 'string') {
          expect(slotBehaviors.has(value.behavior), `${input.name}: ${value.behavior}`).toBe(true);
        }
      }
    }
  });

  it.each(fixture.cases)('renderTemplate: $name', (input: CaseFixture) => {
    const calls: string[] = [];
    const job = jobOf(input, makeTemplate(input, calls));
    const options = {
      ...(input.onError === undefined ? {} : { onError: input.onError }),
      ...(job.slots === undefined ? {} : { slots: job.slots }),
    };
    expect(capture(() => renderTemplate(job.template, job.props, options))).toStrictEqual(
      expectedOf(input),
    );
    expect(calls).toEqual(expectedCalls(input));
  });

  it.each(fixture.cases)('renderMany: $name', (input: CaseFixture) => {
    const calls: string[] = [];
    const job = jobOf(input, makeTemplate(input, calls));
    const options = input.onError === undefined ? undefined : { onError: input.onError };
    const expected = input.expected !== undefined ? [input.expected] : expectedOf(input);
    expect(capture(() => renderMany([job], options))).toStrictEqual(expected);
    expect(calls).toEqual(expectedCalls(input));
  });

  it.each(fixture.slotCases)('slot and hasSlot: $name', (input: SlotCaseFixture) => {
    let observed: { has: boolean; value: string } | undefined;
    const template: Template<Props> = {
      id: 'contract',
      parts: [],
      compose(_rendered, ctx) {
        observed = { has: hasSlot(ctx, input.id), value: slot(ctx, input.id) };
        return '';
      },
    };
    const slots = makeSlots(input.slots);
    const rendered = renderTemplate(template, {}, slots === undefined ? {} : { slots });
    expect(rendered.ok).toBe(true);
    expect(observed).toStrictEqual(input.expected);
  });

  it.each(fixture.batches)('batch: $name', (input: BatchFixture) => {
    const calls: string[] = [];
    const entries = input.jobs.map((name) => lookup(casesByName, name, 'case'));
    const jobs = entries.map((entry, index) =>
      jobOf(entry, makeTemplate(entry, calls, `${index}:`)),
    );
    const options = input.onError === undefined ? undefined : { onError: input.onError };
    let expected: unknown;
    if (input.expectedErrorJob !== undefined) {
      const entry = entries[input.expectedErrorJob];
      if (entry?.expectedError === undefined) throw new Error(`invalid error job in ${input.name}`);
      expected = entry.expectedError;
    } else {
      expected = (input.expectedJobs ?? []).map((index) => {
        const entry = entries[index];
        if (entry?.expected === undefined) throw new Error(`invalid result job in ${input.name}`);
        return entry.expected;
      });
    }
    expect(capture(() => renderMany(jobs, options))).toStrictEqual(expected);
    expect(calls).toEqual(input.calls);
  });
});
