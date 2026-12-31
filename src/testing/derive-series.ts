import { DerivedState } from '../derive/derived-state';
import { type DeriveResult, derive } from '../derive/derive';
import { FrameContext } from '../telemetry/frame-context';
import { loadSeries } from './fixtures';

export const SERIES_SESSION = '0f8b6a52-3c1d-4e0a-9b7f-2d5c8e1a4b60';

/**
 * Runs a frame series the way npm start does: FrameContext (resend check, contract details carried by revision),
 * then derive() with a fresh DerivedState. Returns every step's result and the fired kinds as `{ step, kind }`.
 */
export function runSeries(name: string): {
  results: DeriveResult[];
  fired: Array<{ step: number; kind: string }>;
  state: DerivedState;
} {
  const { frames } = loadSeries(name);
  const context = new FrameContext();
  const state = new DerivedState();
  context.reset(SERIES_SESSION);
  state.reset(SERIES_SESSION);
  const results = frames.map((frame) => {
    const verdict = context.observe(frame);
    return derive(state, { frame, ...(verdict.contract ? { contract: verdict.contract } : {}) });
  });
  const fired = results.flatMap((r, step) => r.changes.map((c) => ({ step, kind: c.kind })));
  return { results, fired, state };
}

/** The `change` blocks fired across the series, in order. */
export function firedChanges(name: string): Array<Record<string, unknown>> {
  return runSeries(name).results.flatMap((r) => r.changes.map((c) => c.change));
}
