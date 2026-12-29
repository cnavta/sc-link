import type { Logger } from '../logging/logger';
import type { StatusCounters } from '../logging/status-line';
import type { StateChange, TelemetryClient } from './telemetry-client';
import type { TelemetryState } from './telemetry-state';

/**
 * Telemetry observability (technical-architecture 5.1, 5.4): one line per real state change, never one per
 * retry attempt and never one per frame at `info`; counters for the status line. Passphrase values never
 * reach this module (the logger also scrubs them).
 */
export const STATE_HINTS: Record<TelemetryState, string> = {
  connecting: 'Connecting to Star Citizen telemetry.',
  streaming: 'Telemetry streaming.',
  waiting_for_game:
    'Star Citizen telemetry is unavailable: the game is not running, Game Telemetry is off in the game options, ' +
    'or the game has no telemetry passphrase yet. Retrying with backoff.',
  auth_failed:
    'Telemetry passphrase rejected: check SC_TELEMETRY_PASSPHRASE against the Game Telemetry Passphrase in the ' +
    'game options (it changes when regenerated). Retrying every 30 s.',
  throttled: 'Telemetry throttled after failed passphrase attempts. Waiting before retrying.',
  stalled: 'No telemetry frame within SC_TELEMETRY_STALL_MS. Reconnecting.',
  stopped: 'Telemetry stopped.',
};

export function attachTelemetryLogging(client: TelemetryClient, logger: Logger, counters: StatusCounters): void {
  // The last state reported at info/error. Retry attempts (-> connecting) and a return to the same failure
  // state are reported at debug only, so an outage logs once, not once per attempt.
  let lastReported: TelemetryState | null = null;

  client.on('state', (change: StateChange) => {
    const fields = {
      telemetry: {
        state: change.to,
        from: change.from,
        ...(change.reason !== undefined ? { reason: change.reason } : {}),
        ...(change.codeName !== undefined ? { code: change.codeName } : {}),
        ...(change.waitMs !== undefined ? { retryInMs: change.waitMs } : {}),
        ...(change.to === 'streaming' && client.linkSessionId ? { linkSessionId: client.linkSessionId } : {}),
      },
    };
    const isRetryAttempt = change.to === 'connecting' && change.from !== null;
    if (isRetryAttempt || change.to === lastReported) {
      logger.debug(fields, `telemetry state ${change.to}`);
      return;
    }
    lastReported = change.to;
    const msg = `telemetry state ${change.to}: ${STATE_HINTS[change.to]}`;
    if (change.to === 'auth_failed') logger.error(fields, msg);
    else logger.info(fields, msg);
  });

  client.on('frame', (event) => {
    counters.frames += 1;
    counters.eventsSeen += event.frame.events?.events?.length ?? 0;
    logger.debug({ telemetry: { sequence: event.sequence, linkSessionId: event.linkSessionId } }, 'telemetry frame');
  });

  client.on('resend', (event) => {
    counters.frames += 1;
    counters.droppedAsResend += event.droppedEvents;
    logger.debug(
      { telemetry: { sequence: event.sequence, linkSessionId: event.linkSessionId, droppedEvents: event.droppedEvents } },
      'telemetry resend dropped',
    );
  });
}
