import { loadFixture, withSequence } from '../testing/fixtures';
import { FrameContext } from './frame-context';

function ctx(): FrameContext {
  const c = new FrameContext();
  c.reset('session-1');
  return c;
}

describe('FrameContext', () => {
  it('accepts increasing sequences', () => {
    const c = ctx();
    expect(c.observe(withSequence(loadFixture('in-menu'), 1)).resend).toBe(false);
    expect(c.observe(withSequence(loadFixture('in-menu'), 2)).resend).toBe(false);
    expect(c.observe(withSequence(loadFixture('in-menu'), 5)).resend).toBe(false);
  });

  it('treats a repeated or lower sequence as a resend and counts its events', () => {
    const c = ctx();
    c.observe(withSequence(loadFixture('event-two'), 10));
    expect(c.observe(withSequence(loadFixture('event-two'), 10))).toMatchObject({ resend: true, droppedEvents: 2 });
    expect(c.observe(withSequence(loadFixture('event-actor-dead'), 9))).toMatchObject({ resend: true, droppedEvents: 1 });
    expect(c.observe(withSequence(loadFixture('in-menu'), 8))).toMatchObject({ resend: true, droppedEvents: 0 });
    expect(c.observe(withSequence(loadFixture('event-actor-dead'), 11))).toMatchObject({ resend: false, droppedEvents: 0 });
  });

  it('compares uint64 sequences above 2^53 exactly', () => {
    const c = ctx();
    const big = 2n ** 53n + 1n;
    c.observe(withSequence(loadFixture('in-menu'), big));
    // big + 1 and big are the same IEEE double; as BigInt they differ.
    expect(c.observe(withSequence(loadFixture('in-menu'), big + 1n)).resend).toBe(false);
    expect(c.observe(withSequence(loadFixture('in-menu'), big + 1n)).resend).toBe(true);
    expect(c.observe(withSequence(loadFixture('in-menu'), big)).resend).toBe(true);
  });

  it('keeps contract details across frames that carry only the revision', () => {
    const c = ctx();
    const first = c.observe(withSequence(loadFixture('on-foot-contract'), 1));
    expect(first.contract?.revision).toBe(3);
    expect(first.contract?.details?.title).toBe('Fixture Delivery');
    const second = c.observe(withSequence(loadFixture('on-foot-contract-no-details'), 2));
    expect(second.contract).toEqual(first.contract);
  });

  it('replaces the details on a new revision', () => {
    const c = ctx();
    c.observe(withSequence(loadFixture('on-foot-contract'), 1));
    const next = c.observe(withSequence(loadFixture('contract-new-revision'), 2));
    expect(next.contract?.revision).toBe(4);
    expect(next.contract?.details?.currentObjective).toEqual({ text: 'Return to the giver' });
  });

  it('holds a new revision without details until its details arrive', () => {
    const c = ctx();
    c.observe(withSequence(loadFixture('on-foot-contract'), 1));
    const bumped = loadFixture('on-foot-contract-no-details');
    bumped.actor!.state!.trackedContract = { revision: 9 };
    expect(c.observe(withSequence(bumped, 2)).contract).toEqual({ revision: 9 });
  });

  it('clears the contract when the frame has no tracked contract or no actor', () => {
    const c = ctx();
    c.observe(withSequence(loadFixture('on-foot-contract'), 1));
    expect(c.observe(withSequence(loadFixture('seated-vehicle'), 2)).contract).toBeUndefined();
    c.observe(withSequence(loadFixture('on-foot-contract'), 3));
    expect(c.observe(withSequence(loadFixture('in-menu'), 4)).contract).toBeUndefined();
  });

  it('does not let a resend change the contract', () => {
    const c = ctx();
    c.observe(withSequence(loadFixture('on-foot-contract'), 5));
    const verdict = c.observe(withSequence(loadFixture('in-menu'), 5));
    expect(verdict.resend).toBe(true);
    expect(verdict.contract?.revision).toBe(3);
  });

  it('reset() starts a new session: sequence and contract cleared (P-4)', () => {
    const c = ctx();
    c.observe(withSequence(loadFixture('on-foot-contract'), 500));
    c.reset('session-2');
    expect(c.linkSessionId).toBe('session-2');
    const after = c.observe(withSequence(loadFixture('on-foot-contract-no-details'), 1));
    expect(after.resend).toBe(false);
    expect(after.contract).toEqual({ revision: 3 });
  });

  it('ignores a missing or malformed sequence without throwing', () => {
    const c = ctx();
    const noHeader = loadFixture('in-menu');
    delete noHeader.header;
    expect(c.observe(noHeader).resend).toBe(false);
    expect(c.observe({ ...loadFixture('in-menu'), header: { sequence: 'x' } }).resend).toBe(false);
  });

  it('holds a constant number of values however many frames pass', () => {
    const c = ctx();
    const frame = loadFixture('on-foot-contract');
    c.observe(withSequence(frame, 1));
    const size = c.size;
    for (let i = 2; i < 5000; i += 1) c.observe(withSequence(frame, i));
    expect(c.size).toBe(size);
    expect(size).toBe(3);
  });
});
